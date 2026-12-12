import fs from 'fs'
import path from 'path'
import { Express } from 'express'
import { auditExpressRoutes, GuardAuditResult } from '../guards/route-auth-guard'
import { observabilityService, FindingSeverity } from './observability.service'
import { logger } from './logger.service'

// ─────────────────────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────────────────────

export type ScannerName =
  | 'route_auth'
  | 'hardcoded_secrets'
  | 'tool_permissions'
  | 'mcp_trust'
  | 'destructive_hooks'

export interface ScannerFinding {
  id: string
  scanner: ScannerName
  severity: 'critical' | 'high' | 'medium' | 'low' | 'info'
  title: string
  description: string
  file?: string
  line?: number
  remediation: string
  timestamp: string
}

export interface ScannerConfig {
  scanners: ScannerName[]
  basePath: string
  secretPatterns: RegExp[]
  safeDefaults: string[]
  roleToolMapping: Record<string, string[]>
  mcpTrustConfig: { maxPermissions: number; requireAuth: boolean }
  destructivePatterns: string[]
}

export interface ScanReport {
  runId: string
  timestamp: string
  durationMs: number
  scanners: ScannerName[]
  totalFindings: number
  findingsBySeverity: Record<string, number>
  findings: ScannerFinding[]
  passed: boolean
}

// ─────────────────────────────────────────────────────────────────────────────
// Role → Allowed Tools mapping
// ─────────────────────────────────────────────────────────────────────────────

const ROLE_TOOL_LIMITS: Record<string, string[]> = {
  writer: ['text_generation', 'grammar_check', 'content_format', 'web_search', 'agent_brain_langgraph'],
  researcher: ['web_search', 'scrape_url', 'search_api', 'agent_brain_langgraph'],
  code: [
    'shell_execute', 'file_write', 'file_read', 'sandbox_execute',
    'apply_file_diff', 'semantic_code_search', 'agent_brain_langgraph',
    'tdd_red_sandbox', 'tdd_green_sandbox', 'fresh_context_reviewer',
    'go_sandbox_verifier', 'cross_session_memory',
    'node_sandbox', 'python_sandbox'
  ],
  planner: ['task_decompose', 'agent_delegate', 'web_search', 'agent_brain_langgraph'],
  security: ['vulnerability_scan', 'dependency_audit', 'shell_execute', 'file_read', 'agent_brain_langgraph'],
  validator: ['file_read', 'shell_execute', 'test_runner', 'agent_brain_langgraph'],
  email: ['send_email', 'read_email', 'agent_brain_langgraph'],
  'email-sender': ['send_email', 'read_email', 'agent_brain_langgraph'],
  scraper: ['scrape_url', 'web_search', 'file_write', 'agent_brain_langgraph'],
  browser: ['web_search', 'scrape_url', 'screenshot', 'agent_brain_langgraph'],
  'data-processor': ['file_read', 'file_write', 'data_transform', 'agent_brain_langgraph'],
  'database-architect': ['sql_execute', 'schema_inspect', 'file_read', 'agent_brain_langgraph'],
  spreadsheet: ['sheet_read', 'sheet_write', 'file_read', 'agent_brain_langgraph'],
  slide: ['slide_create', 'slide_edit', 'file_read', 'agent_brain_langgraph'],
  gmail: ['send_email', 'read_email', 'search_email', 'agent_brain_langgraph'],
  outlook: ['send_email', 'read_email', 'search_email', 'agent_brain_langgraph'],
  'outlook-calendar': ['calendar_read', 'calendar_write', 'agent_brain_langgraph'],
  calendar: ['calendar_read', 'calendar_write', 'agent_brain_langgraph'],
  messaging: ['send_message', 'read_messages', 'agent_brain_langgraph'],
  slack: ['send_message', 'read_messages', 'search_messages', 'agent_brain_langgraph'],
  'cloud-storage': ['file_upload', 'file_download', 'file_list', 'agent_brain_langgraph'],
  drive: ['file_upload', 'file_download', 'file_list', 'file_read', 'agent_brain_langgraph'],
  notion: ['page_read', 'page_write', 'database_query', 'agent_brain_langgraph'],
  'team-lead': [
    'agent_delegate', 'task_decompose', 'web_search', 'agent_brain_langgraph',
    'delegate_task', 'query_team_memory', 'save_team_memory', 'request_human_guidance',
    'reassign_failed_subtask', 'synthesize_final_report'
  ],
  reporter: ['file_read', 'data_transform', 'text_generation', 'agent_brain_langgraph'],
  recovery: ['file_read', 'shell_execute', 'agent_delegate', 'agent_brain_langgraph'],
  'api-caller': ['http_request', 'web_search', 'agent_brain_langgraph'],
  seo: ['web_search', 'scrape_url', 'text_generation', 'agent_brain_langgraph'],
  cro: ['web_search', 'scrape_url', 'text_generation', 'agent_brain_langgraph'],
  social: ['web_search', 'text_generation', 'agent_brain_langgraph'],
  multimedia: ['file_read', 'file_write', 'media_process', 'agent_brain_langgraph'],
  webhook: ['http_request', 'agent_brain_langgraph'],
  enrichment: ['web_search', 'search_api', 'agent_brain_langgraph'],
  linear: ['http_request', 'agent_brain_langgraph'],
  github: ['shell_execute', 'file_read', 'file_write', 'http_request', 'agent_brain_langgraph'],
  hubspot: ['http_request', 'agent_brain_langgraph'],
  stripe: ['http_request', 'agent_brain_langgraph'],
  legal: ['file_read', 'text_generation', 'web_search', 'agent_brain_langgraph'],
  meeting: ['calendar_read', 'calendar_write', 'send_email', 'agent_brain_langgraph'],
  'smart-contract': ['shell_execute', 'file_read', 'file_write', 'agent_brain_langgraph'],
  cloudops: ['shell_execute', 'http_request', 'file_read', 'agent_brain_langgraph'],
  'ci-cd': ['shell_execute', 'file_read', 'file_write', 'http_request', 'agent_brain_langgraph'],
}

/** Roles allowed to have shell_execute capability */
const SHELL_EXECUTE_ALLOWED_ROLES = new Set([
  'code', 'security', 'validator', 'recovery', 'github', 'smart-contract', 'cloudops', 'ci-cd'
])

// ─────────────────────────────────────────────────────────────────────────────
// Default secret detection patterns
// ─────────────────────────────────────────────────────────────────────────────

const DEFAULT_SECRET_PATTERNS: RegExp[] = [
  /sk-[a-zA-Z0-9]{20,}/,
  /ghp_[a-zA-Z0-9]{36}/,
  /xoxb-[a-zA-Z0-9-]{24,}/,
  /gho_[a-zA-Z0-9]{36}/,
  /glpat-[a-zA-Z0-9-_]{20,}/,
  /(?:password|passwd|pwd)\s*[=:]\s*['"][^'"]{4,}['"]/i,
  /(?:secret|api_key|apikey|access_token)\s*[=:]\s*['"][^'"]{8,}['"]/i,
  /process\.env\.\w+\s*\|\|\s*['"](?!http:\/\/localhost|https?:\/\/127\.0\.0\.1|changeme|test|placeholder|your-|TODO|CHANGEME|xxx)[^'"]{8,}['"]/,
]

const DEFAULT_SAFE_DEFAULTS = [
  'http://localhost',
  'https://localhost',
  'http://127.0.0.1',
  'https://127.0.0.1',
  'changeme', 'test', 'placeholder', 'your-',
  'TODO', 'CHANGEME', 'xxx', 'example',
  'fake-mock', 'dummy', 'mock-token', 'mock',
]

const DEFAULT_DESTRUCTIVE_PATTERNS = [
  'DROP ', 'TRUNCATE ', 'DELETE FROM',
  'rm -rf', 'rmdir /s',
  '.delete(', '.destroy(', '.drop(',
  'bulk_delete', 'purge(', 'removeAll(',
  'deleteMany(', 'destroyAll(',
]

// ─────────────────────────────────────────────────────────────────────────────
// Utility helpers
// ─────────────────────────────────────────────────────────────────────────────

function genId(): string {
  return `shield_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`
}

function findFilesRecursive(dir: string, filter: (name: string) => boolean): string[] {
  const results: string[] = []
  if (!fs.existsSync(dir)) return results

  try {
    const entries = fs.readdirSync(dir, { withFileTypes: true })
    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        if (entry.name === 'node_modules' || entry.name === '.git' || entry.name === 'dist') continue
        results.push(...findFilesRecursive(fullPath, filter))
      } else if (entry.isFile() && filter(entry.name)) {
        results.push(fullPath)
      }
    }
  } catch {
    // Permission denied or other fs error — skip silently
  }
  return results
}

// ─────────────────────────────────────────────────────────────────────────────
// AgentShieldScanner
// ─────────────────────────────────────────────────────────────────────────────

export class AgentShieldScanner {
  private config: ScannerConfig
  private lastReport?: ScanReport

  constructor(config?: Partial<ScannerConfig>) {
    this.config = {
      scanners: config?.scanners || ['route_auth', 'hardcoded_secrets', 'tool_permissions', 'mcp_trust', 'destructive_hooks'],
      basePath: config?.basePath || path.resolve(__dirname, '..'),
      secretPatterns: config?.secretPatterns || DEFAULT_SECRET_PATTERNS,
      safeDefaults: config?.safeDefaults || DEFAULT_SAFE_DEFAULTS,
      roleToolMapping: config?.roleToolMapping || ROLE_TOOL_LIMITS,
      mcpTrustConfig: config?.mcpTrustConfig || { maxPermissions: 10, requireAuth: true },
      destructivePatterns: config?.destructivePatterns || DEFAULT_DESTRUCTIVE_PATTERNS,
    }
  }

  // ─────────────────────────────────────────────────────────────────────────
  // Full scan orchestrator
  // ─────────────────────────────────────────────────────────────────────────

  async runFullScan(app?: Express): Promise<ScanReport> {
    const startTime = Date.now()
    const runId = `shield_run_${Date.now()}`
    const allFindings: ScannerFinding[] = []

    logger.info(`[AgentShield] Starting full security scan (scanners: ${this.config.scanners.join(', ')})`)

    for (const scanner of this.config.scanners) {
      try {
        let findings: ScannerFinding[] = []
        switch (scanner) {
          case 'route_auth':
            if (app) findings = await this.scanRouteAuth(app)
            else logger.warn('[AgentShield] Skipping route_auth scanner — no Express app provided')
            break
          case 'hardcoded_secrets':
            findings = await this.scanHardcodedSecrets()
            break
          case 'tool_permissions':
            findings = await this.scanToolPermissions()
            break
          case 'mcp_trust':
            findings = await this.scanMcpServerConfig()
            break
          case 'destructive_hooks':
            findings = await this.scanDestructiveHooks()
            break
        }
        allFindings.push(...findings)
      } catch (err: any) {
        logger.error(`[AgentShield] Scanner '${scanner}' failed: ${err.message}`)
        allFindings.push({
          id: genId(),
          scanner,
          severity: 'medium',
          title: `Scanner '${scanner}' execution error`,
          description: `Scanner failed with error: ${err.message}`,
          remediation: 'Investigate scanner failure and fix configuration.',
          timestamp: new Date().toISOString(),
        })
      }
    }

    const findingsBySeverity: Record<string, number> = {}
    for (const f of allFindings) {
      findingsBySeverity[f.severity] = (findingsBySeverity[f.severity] || 0) + 1
    }

    const report: ScanReport = {
      runId,
      timestamp: new Date().toISOString(),
      durationMs: Date.now() - startTime,
      scanners: this.config.scanners,
      totalFindings: allFindings.length,
      findingsBySeverity,
      findings: allFindings,
      passed: !allFindings.some(f => f.severity === 'critical' || f.severity === 'high'),
    }

    this.lastReport = report

    logger.info(
      `[AgentShield] Scan complete in ${report.durationMs}ms — ` +
      `${report.totalFindings} findings (${findingsBySeverity.critical || 0} critical, ` +
      `${findingsBySeverity.high || 0} high, ${findingsBySeverity.medium || 0} medium). ` +
      `Result: ${report.passed ? 'PASSED ✅' : 'FAILED ❌'}`
    )

    return report
  }

  // ─────────────────────────────────────────────────────────────────────────
  // Scanner 1: Route Auth
  // ─────────────────────────────────────────────────────────────────────────

  async scanRouteAuth(app: Express): Promise<ScannerFinding[]> {
    const findings: ScannerFinding[] = []
    const result: GuardAuditResult = auditExpressRoutes(app)

    for (const violation of result.violations) {
      findings.push({
        id: genId(),
        scanner: 'route_auth',
        severity: 'critical',
        title: `Unauthenticated route: [${violation.method}] ${violation.path}`,
        description:
          `Route [${violation.method}] ${violation.path} lacks authMiddleware and is not on the reviewed public allowlist. ` +
          `Middlewares present: ${violation.middlewares.join(', ') || 'none'}.`,
        remediation:
          'Mount with authMiddleware (e.g., app.use(path, authMiddleware, router)) or, if genuinely public, ' +
          'obtain security review and add to REVIEWED_PUBLIC_ALLOWLIST in src/guards/route-auth-guard.ts.',
        timestamp: new Date().toISOString(),
      })
    }

    logger.info(`[AgentShield:route_auth] Scanned ${result.totalRoutes} routes, ${findings.length} violations`)
    return findings
  }

  // ─────────────────────────────────────────────────────────────────────────
  // Scanner 2: Hardcoded Secrets
  // ─────────────────────────────────────────────────────────────────────────

  async scanHardcodedSecrets(): Promise<ScannerFinding[]> {
    const findings: ScannerFinding[] = []
    const basePath = this.config.basePath

    const envFiles = findFilesRecursive(path.resolve(basePath, '..'), (name) =>
      name.startsWith('.env') || name === '.env'
    ).filter(f => !f.includes('node_modules'))

    const configFiles = findFilesRecursive(basePath, (name) =>
      name.endsWith('.config.ts') || name.endsWith('.config.js') ||
      name.startsWith('docker-compose')
    )

    const sourceFiles = findFilesRecursive(basePath, (name) =>
      (name.endsWith('.ts') || name.endsWith('.js')) &&
      !name.endsWith('.d.ts') && !name.endsWith('.test.ts') &&
      !name.endsWith('.spec.ts')
    )

    for (const envFile of envFiles) {
      try {
        const content = fs.readFileSync(envFile, 'utf-8')
        const lines = content.split('\n')
        for (let i = 0; i < lines.length; i++) {
          const line = lines[i].trim()
          if (!line || line.startsWith('#')) continue

          const match = line.match(/^([A-Z_][A-Z0-9_]*)=(.+)$/)
          if (!match) continue
          const [, key, value] = match
          const cleanValue = value.replace(/^['"]|['"]$/g, '').trim()

          if (this.isSafeDefault(cleanValue)) continue
          if (cleanValue.length < 8) continue

          const looksLikeSecret =
            /^[A-Za-z0-9+/=_-]{20,}$/.test(cleanValue) ||
            key.toLowerCase().includes('secret') ||
            key.toLowerCase().includes('password') ||
            key.toLowerCase().includes('token') ||
            key.toLowerCase().includes('api_key')

          if (looksLikeSecret) {
            findings.push({
              id: genId(),
              scanner: 'hardcoded_secrets',
              severity: 'high',
              title: `Potential secret in env file: ${key}`,
              description: `Key '${key}' in ${path.basename(envFile)} contains a value that appears to be a real secret (length: ${cleanValue.length}). Env files with real secrets risk being committed to version control.`,
              file: envFile,
              line: i + 1,
              remediation: 'Use a secrets manager or ensure this env file is in .gitignore. Never commit real secrets.',
              timestamp: new Date().toISOString(),
            })
          }
        }
      } catch { /* unreadable file */ }
    }

    const allCodeFiles = [...configFiles, ...sourceFiles]
    for (const filePath of allCodeFiles) {
      try {
        const content = fs.readFileSync(filePath, 'utf-8')
        const lines = content.split('\n')

        for (let i = 0; i < lines.length; i++) {
          const line = lines[i]
          for (const pattern of this.config.secretPatterns) {
            const match = line.match(pattern)
            if (match) {
              const matchedText = match[0]
              if (this.isSafeDefault(matchedText)) continue

              const isEnvFallback = /process\.env\.\w+\s*\|\|/.test(line)
              findings.push({
                id: genId(),
                scanner: 'hardcoded_secrets',
                severity: isEnvFallback ? 'high' : 'critical',
                title: isEnvFallback
                  ? `Hardcoded fallback in source: ${path.basename(filePath)}:${i + 1}`
                  : `Hardcoded secret in source: ${path.basename(filePath)}:${i + 1}`,
                description:
                  `Found potential secret pattern at line ${i + 1}: "${matchedText.substring(0, 40)}${matchedText.length > 40 ? '...' : ''}". ` +
                  (isEnvFallback
                    ? 'Environment variable has a hardcoded fallback that may contain a real secret.'
                    : 'Direct hardcoded secret in source code.'),
                file: filePath,
                line: i + 1,
                remediation: isEnvFallback
                  ? 'Remove the fallback value or replace with a safe placeholder. Require env var at startup instead.'
                  : 'Move this secret to environment variables or a secrets manager.',
                timestamp: new Date().toISOString(),
              })
              break
            }
          }
        }
      } catch { /* unreadable file */ }
    }

    logger.info(`[AgentShield:hardcoded_secrets] Scanned ${allCodeFiles.length + envFiles.length} files, ${findings.length} findings`)
    return findings
  }

  // ─────────────────────────────────────────────────────────────────────────
  // Scanner 3: Agent Tool Permissions
  // ─────────────────────────────────────────────────────────────────────────

  async scanToolPermissions(): Promise<ScannerFinding[]> {
    const findings: ScannerFinding[] = []
    const agentsDir = path.join(this.config.basePath, 'agents')

    if (!fs.existsSync(agentsDir)) {
      logger.warn(`[AgentShield:tool_permissions] Agents directory not found: ${agentsDir}`)
      return findings
    }

    const agentFiles = fs.readdirSync(agentsDir).filter(f => f.endsWith('.agent.ts'))

    for (const fileName of agentFiles) {
      const filePath = path.join(agentsDir, fileName)
      try {
        const content = fs.readFileSync(filePath, 'utf-8')
        const roleName = fileName.replace('.agent.ts', '')

        const declaredTools: Set<string> = new Set()

        const toolArrayMatches = content.matchAll(/available_tools\s*[:=]\s*\[([^\]]*)\]/gs)
        for (const tam of toolArrayMatches) {
          const arrayContent = tam[1]
          const toolNames = arrayContent.matchAll(/['"]([^'"]+)['"]/g)
          for (const tn of toolNames) {
            declaredTools.add(tn[1])
          }
        }

        const namedToolMatches = content.matchAll(/\{\s*name:\s*['"]([^'"]+)['"]/g)
        for (const ntm of namedToolMatches) {
          declaredTools.add(ntm[1])
        }

        if (declaredTools.size === 0) continue

        const allowedTools = this.config.roleToolMapping[roleName]

        if (!allowedTools) {
          findings.push({
            id: genId(),
            scanner: 'tool_permissions',
            severity: 'info',
            title: `Unknown agent role: ${roleName}`,
            description: `Agent '${roleName}' has ${declaredTools.size} tool(s) declared but no role-tool mapping defined. Review recommended.`,
            file: filePath,
            remediation: 'Add this role to the roleToolMapping in the scanner configuration.',
            timestamp: new Date().toISOString(),
          })
          continue
        }

        for (const tool of declaredTools) {
          if (!allowedTools.includes(tool)) {
            const isShellExecute = tool === 'shell_execute'
            const isShellAllowed = SHELL_EXECUTE_ALLOWED_ROLES.has(roleName)

            findings.push({
              id: genId(),
              scanner: 'tool_permissions',
              severity: isShellExecute && !isShellAllowed ? 'critical' : 'high',
              title: `Over-broad tool grant: ${roleName} → ${tool}`,
              description:
                `Agent '${roleName}' has '${tool}' in its tool grants, but this tool is not in the allowed list for the '${roleName}' role. ` +
                (isShellExecute && !isShellAllowed
                  ? 'shell_execute on a non-privileged role is a critical privilege escalation risk.'
                  : 'Tool grants should follow the principle of least privilege.'),
              file: filePath,
              remediation: `Remove '${tool}' from the agent's available_tools or update the role-tool mapping if this grant is intentional and reviewed.`,
              timestamp: new Date().toISOString(),
            })
          }
        }
      } catch { /* unreadable file */ }
    }

    logger.info(`[AgentShield:tool_permissions] Scanned ${agentFiles.length} agent files, ${findings.length} findings`)
    return findings
  }

  // ─────────────────────────────────────────────────────────────────────────
  // Scanner 4: MCP Server Config
  // ─────────────────────────────────────────────────────────────────────────

  async scanMcpServerConfig(): Promise<ScannerFinding[]> {
    const findings: ScannerFinding[] = []
    const basePath = this.config.basePath

    const mcpFiles = findFilesRecursive(basePath, (name) =>
      name.toLowerCase().includes('mcp') ||
      name.toLowerCase().includes('server-config') ||
      name.toLowerCase().includes('tool-config') ||
      name.toLowerCase().includes('server.config')
    )

    const extraPaths = [
      path.join(basePath, '..', 'mcp.json'),
      path.join(basePath, '..', 'mcp-config.json'),
      path.join(basePath, '..', '.mcp'),
    ]
    for (const ep of extraPaths) {
      if (fs.existsSync(ep)) {
        const stat = fs.statSync(ep)
        if (stat.isFile()) mcpFiles.push(ep)
        else if (stat.isDirectory()) {
          mcpFiles.push(...findFilesRecursive(ep, () => true))
        }
      }
    }

    for (const filePath of mcpFiles) {
      try {
        const content = fs.readFileSync(filePath, 'utf-8')
        const lines = content.split('\n')

        for (let i = 0; i < lines.length; i++) {
          const line = lines[i]

          if (/["']?allow[_]?all["']?\s*[:=]\s*true/i.test(line)) {
            findings.push({
              id: genId(),
              scanner: 'mcp_trust',
              severity: 'critical',
              title: `MCP allow_all enabled: ${path.basename(filePath)}:${i + 1}`,
              description: `MCP configuration has allow_all set to true, granting unrestricted access to all tools and resources.`,
              file: filePath,
              line: i + 1,
              remediation: 'Remove allow_all and explicitly list only the permissions required.',
              timestamp: new Date().toISOString(),
            })
          }

          if (/["']?permissions["']?\s*[:=]\s*\[?\s*["']?\*["']?\s*\]?/i.test(line)) {
            findings.push({
              id: genId(),
              scanner: 'mcp_trust',
              severity: 'critical',
              title: `Wildcard MCP permissions: ${path.basename(filePath)}:${i + 1}`,
              description: `MCP configuration uses wildcard '*' permissions, granting access to all capabilities.`,
              file: filePath,
              line: i + 1,
              remediation: 'Replace wildcard with explicit, scoped permission list.',
              timestamp: new Date().toISOString(),
            })
          }

          if (/["']?(?:auth|authentication)["']?\s*[:=]\s*(?:false|none|null|undefined|["']none["'])/i.test(line)) {
            findings.push({
              id: genId(),
              scanner: 'mcp_trust',
              severity: 'high',
              title: `MCP auth disabled: ${path.basename(filePath)}:${i + 1}`,
              description: `MCP server configuration has authentication explicitly disabled or set to none.`,
              file: filePath,
              line: i + 1,
              remediation: 'Enable authentication for the MCP server. Require API key or token-based auth.',
              timestamp: new Date().toISOString(),
            })
          }
        }
      } catch { /* unreadable file */ }
    }

    const sourceFiles = findFilesRecursive(basePath, (name) =>
      (name.endsWith('.ts') || name.endsWith('.js')) &&
      !name.endsWith('.d.ts') && !name.endsWith('.test.ts')
    )

    for (const filePath of sourceFiles) {
      try {
        const content = fs.readFileSync(filePath, 'utf-8')
        if (!content.includes('mcp') && !content.includes('MCP')) continue

        const lines = content.split('\n')
        for (let i = 0; i < lines.length; i++) {
          const line = lines[i]
          if (/allow[_]?all\s*[:=]\s*true/i.test(line) && /mcp/i.test(content.substring(Math.max(0, content.indexOf(line) - 500), content.indexOf(line) + 500))) {
            findings.push({
              id: genId(),
              scanner: 'mcp_trust',
              severity: 'critical',
              title: `MCP allow_all in source: ${path.basename(filePath)}:${i + 1}`,
              description: `Source code sets allow_all to true in MCP-related context.`,
              file: filePath,
              line: i + 1,
              remediation: 'Restrict MCP permissions to only required capabilities.',
              timestamp: new Date().toISOString(),
            })
          }
        }
      } catch { /* unreadable file */ }
    }

    logger.info(`[AgentShield:mcp_trust] Scanned ${mcpFiles.length + sourceFiles.length} files, ${findings.length} findings`)
    return findings
  }

  // ─────────────────────────────────────────────────────────────────────────
  // Scanner 5: Destructive Hooks / Automations
  // ─────────────────────────────────────────────────────────────────────────

  async scanDestructiveHooks(): Promise<ScannerFinding[]> {
    const findings: ScannerFinding[] = []
    const basePath = this.config.basePath

    const targetFiles: string[] = []

    const routesDir = path.join(basePath, 'routes')
    if (fs.existsSync(routesDir)) {
      const routeFiles = fs.readdirSync(routesDir).filter(f =>
        f.includes('webhook') || f.includes('automation') || f.includes('hook') || f.includes('cron')
      )
      targetFiles.push(...routeFiles.map(f => path.join(routesDir, f)))
    }

    const jobsDir = path.join(basePath, 'jobs')
    if (fs.existsSync(jobsDir)) {
      const jobFiles = fs.readdirSync(jobsDir).filter(f => f.endsWith('.ts') || f.endsWith('.js'))
      targetFiles.push(...jobFiles.map(f => path.join(jobsDir, f)))
    }

    for (const filePath of targetFiles) {
      try {
        const content = fs.readFileSync(filePath, 'utf-8')
        const lines = content.split('\n')

        for (let i = 0; i < lines.length; i++) {
          const line = lines[i]

          for (const pattern of this.config.destructivePatterns) {
            if (line.toLowerCase().includes(pattern.toLowerCase())) {
              const windowStart = Math.max(0, i - 20)
              const precedingLines = lines.slice(windowStart, i).join('\n').toLowerCase()
              const hasApprovalGate = /approval|confirm|review|authorize|gate|require_approval|approved|authorization/.test(precedingLines)

              if (!hasApprovalGate) {
                findings.push({
                  id: genId(),
                  scanner: 'destructive_hooks',
                  severity: 'high',
                  title: `Destructive operation without approval gate: ${path.basename(filePath)}:${i + 1}`,
                  description:
                    `Found destructive pattern '${pattern.trim()}' at line ${i + 1} without a preceding approval/confirmation gate within 20 lines.`,
                  file: filePath,
                  line: i + 1,
                  remediation: 'Add an approval gate or confirmation check before this destructive operation.',
                  timestamp: new Date().toISOString(),
                })
              } else {
                findings.push({
                  id: genId(),
                  scanner: 'destructive_hooks',
                  severity: 'medium',
                  title: `Destructive operation with unverified gate: ${path.basename(filePath)}:${i + 1}`,
                  description:
                    `Found destructive pattern '${pattern.trim()}' at line ${i + 1}. An approval gate pattern was detected nearby but should be manually verified for effectiveness.`,
                  file: filePath,
                  line: i + 1,
                  remediation: 'Verify the approval gate is enforced and cannot be bypassed.',
                  timestamp: new Date().toISOString(),
                })
              }
              break
            }
          }
        }
      } catch { /* unreadable file */ }
    }

    logger.info(`[AgentShield:destructive_hooks] Scanned ${targetFiles.length} files, ${findings.length} findings`)
    return findings
  }

  // ─────────────────────────────────────────────────────────────────────────
  // Observability Integration
  // ─────────────────────────────────────────────────────────────────────────

  reportToObservability(report: ScanReport): void {
    try {
      const run = observabilityService.startRun({
        runId: report.runId,
        tenantId: 'system',
        agentRole: 'security_scanner',
        missionGoal: `AgentShield security scan (${report.scanners.join(', ')})`,
        metadata: {
          scanners: report.scanners,
          totalFindings: report.totalFindings,
          passed: report.passed,
        },
      })

      for (const finding of report.findings) {
        observabilityService.addFinding({
          runId: run.id,
          type: 'security_scan' as any,
          severity: finding.severity as FindingSeverity,
          message: `[${finding.scanner}] ${finding.title}`,
          details: {
            scanner: finding.scanner,
            description: finding.description,
            file: finding.file,
            line: finding.line,
            remediation: finding.remediation,
            findingId: finding.id,
          },
        })
      }

      observabilityService.endRun(run.id, {
        status: report.passed ? 'completed' : 'failed',
      })

      logger.info(`[AgentShield] Reported ${report.totalFindings} findings to observability system (runId: ${run.id})`)
    } catch (err: any) {
      logger.error(`[AgentShield] Failed to report to observability: ${err.message}`)
    }
  }

  // ─────────────────────────────────────────────────────────────────────────
  // Query APIs
  // ─────────────────────────────────────────────────────────────────────────

  getLastReport(): ScanReport | undefined {
    return this.lastReport
  }

  getConfig(): ScannerConfig {
    return { ...this.config }
  }

  // ─────────────────────────────────────────────────────────────────────────
  // Private helpers
  // ─────────────────────────────────────────────────────────────────────────

  private isSafeDefault(value: string): boolean {
    const lower = value.toLowerCase()
    return this.config.safeDefaults.some(safe => lower.includes(safe.toLowerCase()))
  }
}

export const agentShieldScanner = new AgentShieldScanner()
