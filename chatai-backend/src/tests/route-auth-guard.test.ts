import assert from 'assert'
import express from 'express'
import { auditExpressRoutes, assertAllRoutesAuthenticated, REVIEWED_PUBLIC_ALLOWLIST } from '../guards/route-auth-guard'
import { authMiddleware } from '../middleware/auth.middleware'

async function runTests() {
  console.log('🛡️ Starting Route Authentication Systemic Guard Test Suite...\n')
  let passed = 0
  let total = 0

  function test(name: string, fn: () => void | Promise<void>) {
    total++
    return (async () => {
      try {
        await fn()
        console.log(`  ✅ PASS: ${name}`)
        passed++
      } catch (err: any) {
        console.error(`  ❌ FAIL: ${name}`)
        console.error(`     Error: ${err.message}\n`)
      }
    })()
  }

  // =========================================================================
  // TEST 1: Synthetic test verifying the guard catches unauthenticated routes
  // =========================================================================
  await test('Item 1: Guard catches a deliberately unauthenticated route on root app', () => {
    const testApp = express()
    testApp.get('/api/health', (req, res) => res.json({ status: 'ok' })) // Allowlisted
    testApp.get('/api/secret-data', (req, res) => res.json({ data: 123 })) // Violator!

    const result = auditExpressRoutes(testApp)
    assert.strictEqual(result.passed, false, 'Guard must fail when unauthenticated route is present')
    assert.strictEqual(result.violations.length, 1, 'Must detect exactly 1 violation')
    assert.strictEqual(result.violations[0].path, '/api/secret-data')
    assert.strictEqual(result.violations[0].method, 'GET')
  })

  // =========================================================================
  // TEST 2: Guard catches unauthenticated route inside a mounted sub-router
  // (Simulating the exact mounting bug that occurred with personal-agent!)
  // =========================================================================
  await test('Item 2: Guard catches unauthenticated sub-router without authMiddleware (reproduced bug)', () => {
    const testApp = express()
    const vulnerableRouter = express.Router()
    // Sub-routes declared without authMiddleware:
    vulnerableRouter.get('/', (req, res) => res.json({ profile: 'aria' }))
    vulnerableRouter.get('/memories', (req, res) => res.json({ memories: [] }))

    // Vulnerable mounting without authMiddleware:
    testApp.use('/api/personal-agent', vulnerableRouter)

    const result = auditExpressRoutes(testApp)
    assert.strictEqual(result.passed, false, 'Guard must catch unauthenticated sub-router')
    assert.strictEqual(result.violations.length, 2, 'Must detect both unauthenticated sub-routes')
    assert.strictEqual(result.violations[0].path, '/api/personal-agent')
    assert.strictEqual(result.violations[1].path, '/api/personal-agent/memories')

    // Verify assertAllRoutesAuthenticated throws descriptive error
    assert.throws(
      () => assertAllRoutesAuthenticated(testApp),
      /CRITICAL SECURITY GUARD VIOLATION/i,
      'Must throw critical security guard exception'
    )
  })

  // =========================================================================
  // TEST 3: Guard passes when sub-router has authMiddleware at mount level
  // =========================================================================
  await test('Item 3: Guard passes when sub-router is mounted with authMiddleware', () => {
    const testApp = express()
    const secureRouter = express.Router()
    secureRouter.get('/', (req, res) => res.json({ profile: 'aria' }))
    secureRouter.get('/memories', (req, res) => res.json({ memories: [] }))

    // Secure mounting with authMiddleware
    testApp.use('/api/personal-agent', authMiddleware, secureRouter)

    const result = auditExpressRoutes(testApp)
    assert.strictEqual(result.passed, true, 'Guard must pass when mounted with authMiddleware')
    assert.strictEqual(result.violations.length, 0, 'Must have zero violations')
    assert.strictEqual(result.protectedCount, 2, 'Both routes must be marked protected')
  })

  // =========================================================================
  // TEST 4: Guard passes when sub-router uses router.use(authMiddleware)
  // =========================================================================
  await test('Item 4: Guard passes when sub-router has router.use(authMiddleware)', () => {
    const testApp = express()
    const secureRouter = express.Router()
    secureRouter.use(authMiddleware)
    secureRouter.get('/', (req, res) => res.json({ profile: 'aria' }))
    secureRouter.get('/chat', (req, res) => res.json({ reply: 'hi' }))

    testApp.use('/api/personal-agent', secureRouter)

    const result = auditExpressRoutes(testApp)
    assert.strictEqual(result.passed, true, 'Guard must pass when router has router.use(authMiddleware)')
    assert.strictEqual(result.violations.length, 0, 'Must have zero violations')
    assert.strictEqual(result.protectedCount, 2)
  })

  // =========================================================================
  // TEST 5: Guard passes for public allowlisted routes without authMiddleware
  // =========================================================================
  await test('Item 5: Guard correctly recognizes reviewed public allowlisted routes', () => {
    const testApp = express()
    testApp.get('/api/health', (req, res) => res.json({ status: 'ok' }))
    testApp.get('/health', (req, res) => res.json({ status: 'ok' }))
    testApp.post('/auth/login', (req, res) => res.json({ token: 'jwt' }))
    testApp.post('/billing/webhook', (req, res) => res.json({ received: true }))

    const result = auditExpressRoutes(testApp)
    assert.strictEqual(result.passed, true, 'Allowlisted routes must pass')
    assert.strictEqual(result.violations.length, 0)
    assert.strictEqual(result.allowlistedCount, 4)
  })

  // =========================================================================
  // TEST 6: Audit the actual Chatbolt backend application instance!
  // =========================================================================
  await test('Item 6: Actual Chatbolt Backend App passes route authentication audit', async () => {
    process.env.NODE_ENV = 'test'
    process.env.PORT = '0'
    const appModule = await import('../index')
    const app = appModule.default

    const result = auditExpressRoutes(app)
    console.log(`\n    📊 Actual App Audit Summary:`)
    console.log(`       - Total mounted routes: ${result.totalRoutes}`)
    console.log(`       - Protected routes:     ${result.protectedCount}`)
    console.log(`       - Public allowlisted:   ${result.allowlistedCount}`)
    console.log(`       - Violations:           ${result.violations.length}`)

    if (result.violations.length > 0) {
      console.log(`    ⚠️ Violations:`)
      result.violations.forEach(v => console.log(`       [${v.method}] ${v.path}`))
    }

    assert.strictEqual(result.violations.length, 0, `All routes must be protected or allowlisted, found violations: ${JSON.stringify(result.violations.map(v => `${v.method} ${v.path}`))}`)
    assert.strictEqual(result.passed, true, 'Actual application must pass route auth audit')

    // Also assert that every route under /api/personal-agent and /personal-agent is strictly protected
    const personalAgentRoutes = result.routes.filter(r => r.path.includes('personal-agent'))
    assert.ok(personalAgentRoutes.length > 0, 'personal-agent routes must be registered')
    for (const paRoute of personalAgentRoutes) {
      assert.strictEqual(paRoute.isProtected, true, `personal-agent route ${paRoute.method} ${paRoute.path} must be protected with authMiddleware`)
    }
    console.log(`       - Verified ${personalAgentRoutes.length} personal-agent route endpoints are strictly protected.`)
  })

  console.log(`\n=============================================`)
  console.log(`Test Results: ${passed}/${total} Passed (${Math.round((passed / total) * 100)}%)`)
  console.log(`=============================================\n`)

  if (passed !== total) {
    process.exit(1)
  }
  process.exit(0)
}

runTests().catch(err => {
  console.error('Fatal error running RouteAuthGuard tests:', err)
  process.exit(1)
})
