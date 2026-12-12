import assert from 'assert'
import path from 'path'
import dotenv from 'dotenv'
import express from 'express'
import fs from 'fs'

// Load environment variables before any service initialization
dotenv.config({ path: path.resolve(__dirname, '../../.env') })
if (!process.env.SUPABASE_URL) {
  process.env.SUPABASE_URL = 'https://fake-mock-supabase.supabase.co'
}
if (!process.env.SUPABASE_SERVICE_ROLE_KEY) {
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'mock-service-role-key-for-testing-only'
}

import {
  AgentShieldScanner,
  ScannerFinding,
  ScanReport
} from '../services/agent-shield-scanner.service'
import { authMiddleware } from '../middleware/auth.middleware'
import { observabilityService } from '../services/observability.service'
import { runScheduledShieldScan, getLastScheduledReport } from '../jobs/agent-shield-scheduled'

async function runTests() {
  console.log('🛡️ Starting AgentShield Security Scanner Test Suite...\n')
  let passed = 0
  let total = 0

  async function test(name: string, fn: () => void | Promise<void>) {
    total++
    try {
      await fn()
      console.log(`  ✅ PASS: ${name}`)
      passed++
    } catch (err: any) {
      console.error(`  ❌ FAIL: ${name}`)
      console.error(`     Error: ${err.message}\n`)
    }
  }

  // =========================================================================
  // TEST 1: Route Auth Scanner detects unauthenticated routes
  // =========================================================================
  await test('Item 1: Route Auth Scanner flags unauthenticated routes as critical', async () => {
    const scanner = new AgentShieldScanner()
    const testApp = express()
    testApp.get('/api/public/data', (req, res) => res.json({ ok: true })) // Violation!
    testApp.get('/health', (req, res) => res.json({ ok: true })) // Allowlisted

    const findings = await scanner.scanRouteAuth(testApp)
    assert.strictEqual(findings.length, 1, 'Must produce exactly 1 finding for unauthenticated route')
    assert.strictEqual(findings[0].scanner, 'route_auth')
    assert.strictEqual(findings[0].severity, 'critical')
    assert.ok(findings[0].title.includes('/api/public/data'))
    assert.ok(findings[0].remediation.includes('authMiddleware'))
  })

  // =========================================================================
  // TEST 2: Route Auth Scanner passes for protected or allowlisted routes
  // =========================================================================
  await test('Item 2: Route Auth Scanner produces 0 findings when all routes are protected or allowlisted', async () => {
    const scanner = new AgentShieldScanner()
    const testApp = express()
    testApp.get('/api/health', (req, res) => res.json({ ok: true })) // Allowlisted
    testApp.get('/api/secure-info', authMiddleware, (req, res) => res.json({ ok: true })) // Protected

    const findings = await scanner.scanRouteAuth(testApp)
    assert.strictEqual(findings.length, 0, 'Must produce 0 findings for compliant routes')
  })

  // =========================================================================
  // TEST 3: Hardcoded Secrets Scanner identifies secrets and fallbacks
  // =========================================================================
  await test('Item 3: Hardcoded Secrets Scanner detects secrets and respects safe defaults', async () => {
    // Create a temporary scratch folder with test files
    const scratchDir = path.resolve(__dirname, '../temp_shield_test_secrets')
    fs.mkdirSync(scratchDir, { recursive: true })

    try {
      // File 1: Has dangerous API key and hardcoded fallback
      const leakFilePath = path.join(scratchDir, 'leaky.ts')
      fs.writeFileSync(
        leakFilePath,
        `
        const apiKey = "sk-abcdef123456789012345678"
        const dbPass = 'password = "superSecretPassword123!"'
        const safeUrl = process.env.API_URL || 'http://localhost:8080'
        const dangerousFallback = process.env.JWT_SECRET || 'really-dangerous-hardcoded-secret-key'
        `,
        'utf-8'
      )

      const testScanner = new AgentShieldScanner({
        basePath: scratchDir,
        safeDefaults: ['http://localhost', 'changeme', 'placeholder'],
      })

      const findings = await testScanner.scanHardcodedSecrets()
      assert.ok(findings.length >= 2, `Expected at least 2 findings, got ${findings.length}`)

      const skFinding = findings.find(f => f.description.includes('sk-'))
      assert.ok(skFinding, 'Must detect sk- API key')
      assert.strictEqual(skFinding?.severity, 'critical')

      const fallbackFinding = findings.find(f => f.title.includes('Hardcoded fallback'))
      assert.ok(fallbackFinding, 'Must detect dangerous hardcoded fallback')
      assert.strictEqual(fallbackFinding?.severity, 'high')

      // Ensure safeUrl (http://localhost) was NOT flagged
      const safeFinding = findings.find(f => f.description.includes('http://localhost:8080'))
      assert.strictEqual(safeFinding, undefined, 'Safe defaults must not be flagged')
    } finally {
      // Clean up scratch dir
      fs.rmSync(scratchDir, { recursive: true, force: true })
    }
  })

  // =========================================================================
  // TEST 4: Tool Permissions Scanner catches over-broad grants
  // =========================================================================
  await test('Item 4: Tool Permissions Scanner catches unauthorized tool grants and privilege escalation', async () => {
    const scratchDir = path.resolve(__dirname, '../temp_shield_test_tools')
    const agentsDir = path.join(scratchDir, 'agents')
    fs.mkdirSync(agentsDir, { recursive: true })

    try {
      // Create a rogue writer agent granting shell_execute (critical privilege escalation!)
      const rogueWriterFile = path.join(agentsDir, 'writer.agent.ts')
      fs.writeFileSync(
        rogueWriterFile,
        `
        export const writerTools = {
          available_tools: ['text_generation', 'web_search', 'shell_execute']
        }
        `,
        'utf-8'
      )

      // Create a compliant code agent with allowed tools
      const validCodeFile = path.join(agentsDir, 'code.agent.ts')
      fs.writeFileSync(
        validCodeFile,
        `
        export const codeTools = {
          available_tools: ['shell_execute', 'file_write', 'file_read', 'apply_file_diff']
        }
        `,
        'utf-8'
      )

      const testScanner = new AgentShieldScanner({
        basePath: scratchDir,
        roleToolMapping: {
          writer: ['text_generation', 'web_search'],
          code: ['shell_execute', 'file_write', 'file_read', 'apply_file_diff'],
        },
      })

      const findings = await testScanner.scanToolPermissions()

      // The rogue writer has shell_execute which is critical
      const writerViolation = findings.find(f => f.title.includes('writer → shell_execute'))
      assert.ok(writerViolation, 'Must flag writer with shell_execute')
      assert.strictEqual(writerViolation?.severity, 'critical', 'shell_execute on writer must be critical')

      // The valid code agent should have 0 violations
      const codeViolations = findings.filter(f => f.title.includes('code →'))
      assert.strictEqual(codeViolations.length, 0, 'Valid code agent should have 0 violations')
    } finally {
      fs.rmSync(scratchDir, { recursive: true, force: true })
    }
  })

  // =========================================================================
  // TEST 5: MCP Server Config Scanner catches excessive trust
  // =========================================================================
  await test('Item 5: MCP Trust Scanner detects allow_all, wildcard permissions, and missing auth', async () => {
    const scratchDir = path.resolve(__dirname, '../temp_shield_test_mcp')
    fs.mkdirSync(scratchDir, { recursive: true })

    try {
      const mcpConfigFile = path.join(scratchDir, 'mcp-server-config.json')
      fs.writeFileSync(
        mcpConfigFile,
        `{
          "serverName": "filesystem-mcp",
          "allow_all": true,
          "permissions": ["*"],
          "authentication": "none"
        }`,
        'utf-8'
      )

      const testScanner = new AgentShieldScanner({
        basePath: scratchDir,
      })

      const findings = await testScanner.scanMcpServerConfig()
      assert.ok(findings.length >= 3, `Expected at least 3 findings, got ${findings.length}`)

      const allowAllFinding = findings.find(f => f.title.includes('allow_all'))
      assert.ok(allowAllFinding, 'Must detect allow_all')
      assert.strictEqual(allowAllFinding?.severity, 'critical')

      const wildcardFinding = findings.find(f => f.title.includes('Wildcard'))
      assert.ok(wildcardFinding, 'Must detect wildcard permissions')
      assert.strictEqual(wildcardFinding?.severity, 'critical')

      const authFinding = findings.find(f => f.title.includes('auth disabled'))
      assert.ok(authFinding, 'Must detect disabled auth')
      assert.strictEqual(authFinding?.severity, 'high')
    } finally {
      fs.rmSync(scratchDir, { recursive: true, force: true })
    }
  })

  // =========================================================================
  // TEST 6: Destructive Hooks Scanner differentiates gated vs un-gated
  // =========================================================================
  await test('Item 6: Destructive Hooks Scanner catches un-gated drops/deletes and requires gates', async () => {
    const scratchDir = path.resolve(__dirname, '../temp_shield_test_hooks')
    const routesDir = path.join(scratchDir, 'routes')
    fs.mkdirSync(routesDir, { recursive: true })

    try {
      // File 1: Un-gated destructive webhook
      const ungatedHookFile = path.join(routesDir, 'webhooks-danger.ts')
      fs.writeFileSync(
        ungatedHookFile,
        `
        router.post('/purge-tenant', async (req, res) => {
          await db.query('DELETE FROM tenants WHERE id = $1', [req.body.id])
          res.json({ success: true })
        })
        `,
        'utf-8'
      )

      // File 2: Gated destructive automation
      const gatedHookFile = path.join(routesDir, 'automation-clean.ts')
      fs.writeFileSync(
        gatedHookFile,
        `
        router.post('/cleanup', async (req, res) => {
          const approved = await checkApprovalGate(req.body.token)
          if (!approved) return res.status(403).json({ error: 'unauthorized' })
          await db.query('DELETE FROM temporary_logs WHERE expired = true')
          res.json({ success: true })
        })
        `,
        'utf-8'
      )

      const testScanner = new AgentShieldScanner({
        basePath: scratchDir,
      })

      const findings = await testScanner.scanDestructiveHooks()
      assert.ok(findings.length >= 2, `Expected at least 2 findings, got ${findings.length}`)

      const ungated = findings.find(f => f.file?.includes('webhooks-danger.ts'))
      assert.ok(ungated, 'Must flag un-gated webhook')
      assert.strictEqual(ungated?.severity, 'high', 'Un-gated destructive action must be high')

      const gated = findings.find(f => f.file?.includes('automation-clean.ts'))
      assert.ok(gated, 'Must flag gated webhook for manual verification')
      assert.strictEqual(gated?.severity, 'medium', 'Gated destructive action must be medium')
    } finally {
      fs.rmSync(scratchDir, { recursive: true, force: true })
    }
  })

  // =========================================================================
  // TEST 7: Observability Integration & Transparency
  // =========================================================================
  await test('Item 7: Findings surface into Observability System and Scanner Config is transparent', async () => {
    const scanner = new AgentShieldScanner()
    const config = scanner.getConfig()

    // Transparency check: configuration must expose all rules and patterns
    assert.ok(Array.isArray(config.scanners), 'Scanners must be exposed')
    assert.ok(Array.isArray(config.secretPatterns), 'Secret patterns must be exposed')
    assert.ok(Array.isArray(config.safeDefaults), 'Safe defaults must be exposed')
    assert.ok(typeof config.roleToolMapping === 'object', 'Role tool mapping must be exposed')

    // Observability integration check
    const mockReport: ScanReport = {
      runId: `test_shield_obs_${Date.now()}`,
      timestamp: new Date().toISOString(),
      durationMs: 42,
      scanners: ['route_auth', 'hardcoded_secrets'],
      totalFindings: 1,
      findingsBySeverity: { critical: 1 },
      findings: [
        {
          id: 'test_find_1',
          scanner: 'route_auth',
          severity: 'critical',
          title: 'Synthetic Route Auth Violation',
          description: 'Simulated violation for testing',
          remediation: 'Add authMiddleware',
          timestamp: new Date().toISOString(),
        },
      ],
      passed: false,
    }

    scanner.reportToObservability(mockReport)

    // Verify findings are readable from observability service
    const obsFindings = observabilityService.listFindings(50)
    const matching = obsFindings.find(f => f.message.includes('Synthetic Route Auth Violation'))
    assert.ok(matching, 'Finding must appear in observability service feed')
    assert.strictEqual(matching?.severity, 'critical')
    assert.strictEqual(matching?.details?.scanner, 'route_auth')
  })

  // =========================================================================
  // TEST 8: Scheduled Scanner runs and detects drift
  // =========================================================================
  await test('Item 8: Scheduled Scanner executes and records last report', async () => {
    const report = await runScheduledShieldScan()
    assert.ok(report, 'Scheduled scan must return a ScanReport')
    assert.ok(report.runId.startsWith('shield_run_'))

    const recorded = getLastScheduledReport()
    assert.strictEqual(recorded?.runId, report.runId, 'getLastScheduledReport must match completed scan')
  })

  // =========================================================================
  // TEST 9: Chatbolt Backend App route audit with AgentShield routes
  // =========================================================================
  await test('Item 9: Chatbolt Backend App passes route auth audit with AgentShield routes mounted and protected', async () => {
    process.env.NODE_ENV = 'test'
    process.env.PORT = '0'
    const appModule = await import('../index')
    const app = appModule.default

    const scanner = new AgentShieldScanner()
    const findings = await scanner.scanRouteAuth(app)

    if (findings.length > 0) {
      console.log('    ⚠️ Violations detected in app:')
      findings.forEach(f => console.log(`       ${f.title}`))
    }

    assert.strictEqual(findings.length, 0, 'Actual application must have 0 route auth violations')

    // Check that AgentShield routes are strictly protected
    const router = (app as any)._router
    const allRoutes = (await import('../guards/route-auth-guard')).auditExpressRoutes(app)
    const shieldRoutes = allRoutes.routes.filter(r => r.path.includes('/security/shield'))
    assert.ok(shieldRoutes.length >= 4, `Expected at least 4 shield routes mounted, found ${shieldRoutes.length}`)

    for (const r of shieldRoutes) {
      assert.strictEqual(r.isProtected, true, `Shield route [${r.method}] ${r.path} must be protected with authMiddleware`)
    }
    console.log(`       - Verified ${shieldRoutes.length} AgentShield route endpoints are strictly protected with authMiddleware.`)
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
  console.error('Fatal error running AgentShield Scanner tests:', err)
  process.exit(1)
})

