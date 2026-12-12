import { Express } from 'express'
import { logger } from '../services/logger.service'

export interface RouteEntry {
  method: string
  path: string
  middlewares: string[]
  isProtected: boolean
  isAllowlisted: boolean
}

export interface GuardAuditResult {
  passed: boolean
  totalRoutes: number
  protectedCount: number
  allowlistedCount: number
  violations: RouteEntry[]
  routes: RouteEntry[]
}

/**
 * Reviewed Allowlist of genuinely public endpoints.
 * Every single entry here must be vetted, documented, and approved.
 * ANY route not on this allowlist and lacking authMiddleware will fail the build immediately.
 */
export const REVIEWED_PUBLIC_ALLOWLIST: Record<string, string[]> = {
  'GET': [
    '/health',
    '/api/health',
    '/api/public/replays/:token',
    '/public/replays/:token',
    '/api/shares/:token',
    '/widget.js',
    '/widget/:agentId',
    '/widget/config/:agentId'
  ],
  'POST': [
    '/auth/login',
    '/auth/signup',
    '/auth/refresh',
    '/auth/verify-email',
    '/auth/reset-password',
    '/auth/request-reset',
    '/billing/webhook',            // Signed by Stripe webhook secret
    '/chat/widget/:agentId/stream' // Protected via apiKeyMiddleware
  ]
}

function cleanRegexPath(regexp: RegExp, keys: any[] = []): string {
  if (!regexp || !regexp.source) return ''
  let src = regexp.source

  if (src === '^\\/?(?=\\/|$)' || src === '^\\/?$') return ''

  // Replace param capture groups with :paramName
  if (keys && keys.length > 0) {
    keys.forEach(k => {
      src = src.replace(/\(\?:\/([^/]+?)\)/, `/:${k.name}`)
      src = src.replace(/\(\?:\\\/([^/]+?)\)/, `/:${k.name}`)
      src = src.replace(/\(\?<[^>]+>[^)]+\)/, `:${k.name}`)
      src = src.replace(/\([^)]+\)/, `:${k.name}`)
    })
  }

  // Remove common express regex prefixes and suffixes
  src = src
    .replace(/^\^\\?\/?/, '/')
    .replace(/\\\/\?\(\?=\\\/\|\$\)/g, '')
    .replace(/\/\?\(\?=\/\|\$\)/g, '')
    .replace(/\\\/\?\$?/g, '')
    .replace(/\/\?\$?/g, '')
    .replace(/\(\?=\\\/\|\$\)/g, '')
    .replace(/\(\?=\/\|\$\)/g, '')
    .replace(/\$\/?$/g, '')
    .replace(/\\([/.?*+^$[\]\\(){}|-])/g, '$1') // unescape

  if (!src.startsWith('/')) src = '/' + src
  src = src.replace(/\/+/g, '/')
  return src === '/' ? '' : src
}

function joinPaths(prefix: string, sub: string): string {
  const p = (prefix + (sub.startsWith('/') ? sub : '/' + sub)).replace(/\/+/g, '/')
  return p.length > 1 && p.endsWith('/') ? p.slice(0, -1) : p
}

function isPathAllowlisted(method: string, routePath: string): boolean {
  const allowedForMethod = REVIEWED_PUBLIC_ALLOWLIST[method.toUpperCase()] || []
  const normPath = routePath.length > 1 && routePath.endsWith('/') ? routePath.slice(0, -1) : routePath

  return allowedForMethod.some(allowed => {
    const normAllowed = allowed.length > 1 && allowed.endsWith('/') ? allowed.slice(0, -1) : allowed
    if (normPath === normAllowed) return true

    // Check parameterized path matching: /api/shares/:token matches /api/shares/xyz
    const regexPattern = '^' + normAllowed.replace(/:[a-zA-Z0-9_]+/g, '[^/]+') + '$'
    return new RegExp(regexPattern).test(normPath)
  })
}

/**
 * Recursively scans Express router layers and enumerates all mounted endpoints.
 */
function scanLayers(
  stack: any[],
  basePath = '',
  parentMiddlewares: string[] = []
): RouteEntry[] {
  const entries: RouteEntry[] = []

  // Pre-collect top-level middlewares inside this stack
  const stackTopMiddlewares: string[] = []
  for (const layer of stack) {
    if (!layer.route && layer.name !== 'router' && layer.name !== 'bound dispatch' && layer.name !== '<anonymous>') {
      const fnName = layer.handle?.name || layer.name
      if (fnName) stackTopMiddlewares.push(fnName)
    }
  }

  const effectiveMiddlewares = [...parentMiddlewares, ...stackTopMiddlewares]

  for (let i = 0; i < stack.length; i++) {
    const layer = stack[i]

    // Case 1: Terminal Route attached to this layer
    if (layer.route) {
      const routeSubPath = layer.route.path
      const fullPath = joinPaths(basePath, typeof routeSubPath === 'string' ? routeSubPath : cleanRegexPath(layer.route.regexp, layer.route.keys))
      const routeMiddlewares = (layer.route.stack || []).map((s: any) => s.handle?.name || s.name || '<anonymous>')
      const combinedMiddlewares = [...effectiveMiddlewares, ...routeMiddlewares]

      const isProtected = combinedMiddlewares.includes('authMiddleware') || combinedMiddlewares.includes('apiKeyMiddleware')

      for (const methodKey of Object.keys(layer.route.methods || {})) {
        const method = methodKey.toUpperCase()
        entries.push({
          method,
          path: fullPath,
          middlewares: combinedMiddlewares,
          isProtected,
          isAllowlisted: isPathAllowlisted(method, fullPath)
        })
      }
    }
    // Case 2: Sub-Router mounted via app.use(...) or router.use(...)
    else if (layer.name === 'router' && layer.handle && Array.isArray(layer.handle.stack)) {
      const mountPrefix = cleanRegexPath(layer.regexp, layer.keys)
      const currentPath = joinPaths(basePath, mountPrefix)

      // Look back for any prefix-scoped middlewares mounted with app.use(prefix, mw, router)
      const mountScopedMiddlewares: string[] = []
      if (i > 0) {
        for (let j = i - 1; j >= 0; j--) {
          const prev = stack[j]
          if (prev.regexp && prev.regexp.source === layer.regexp.source && !prev.route && prev.name !== 'router') {
            const mwName = prev.handle?.name || prev.name
            if (mwName && mwName !== '<anonymous>') mountScopedMiddlewares.push(mwName)
          } else {
            break
          }
        }
      }

      const nestedEntries = scanLayers(
        layer.handle.stack,
        currentPath,
        [...effectiveMiddlewares, ...mountScopedMiddlewares]
      )
      entries.push(...nestedEntries)
    }
  }

  return entries
}

/**
 * Audits all mounted routes in an Express application and checks authentication compliance.
 */
export function auditExpressRoutes(app: Express): GuardAuditResult {
  const router = (app as any)._router
  if (!router || !router.stack) {
    throw new Error('Express app router stack is not initialized. Ensure routes are registered before auditing.')
  }

  const allRoutes = scanLayers(router.stack)

  // Deduplicate entries by method + path
  const seen = new Set<string>()
  const uniqueRoutes: RouteEntry[] = []

  for (const r of allRoutes) {
    const key = `${r.method}:${r.path}`
    if (!seen.has(key)) {
      seen.add(key)
      uniqueRoutes.push(r)
    }
  }

  const violations = uniqueRoutes.filter(r => !r.isProtected && !r.isAllowlisted)

  return {
    passed: violations.length === 0,
    totalRoutes: uniqueRoutes.length,
    protectedCount: uniqueRoutes.filter(r => r.isProtected).length,
    allowlistedCount: uniqueRoutes.filter(r => r.isAllowlisted).length,
    violations,
    routes: uniqueRoutes
  }
}

/**
 * Assertion function that fails fast and throws if any unauthenticated route is found.
 */
export function assertAllRoutesAuthenticated(app: Express): void {
  const result = auditExpressRoutes(app)
  if (!result.passed) {
    const report = result.violations.map(v => `  ❌ [${v.method}] ${v.path} (Middlewares: ${v.middlewares.join(', ') || 'none'})`).join('\n')
    const errorMsg = [
      `========================================================================`,
      `🚨 CRITICAL SECURITY GUARD VIOLATION: Unauthenticated routes detected!`,
      `========================================================================`,
      `Found ${result.violations.length} route(s) lacking authMiddleware outside reviewed public allowlist:`,
      report,
      ``,
      `Remediation required:`,
      `1. If this route is private: Mount with 'authMiddleware' or add 'router.use(authMiddleware)'.`,
      `2. If this route is genuinely public (e.g. login/health): Obtain security review and explicitly add to REVIEWED_PUBLIC_ALLOWLIST in src/guards/route-auth-guard.ts.`,
      `========================================================================`
    ].join('\n')

    logger.error(errorMsg)
    throw new Error(errorMsg)
  }

  logger.info(`🛡️ [RouteAuthGuard] Verified ${result.totalRoutes} mounted routes: ${result.protectedCount} protected, ${result.allowlistedCount} reviewed public endpoints. 0 violations.`)
}
