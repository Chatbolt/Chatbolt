import assert from 'assert'
import path from 'path'
import dotenv from 'dotenv'

// Load environment variables before any service initialization
dotenv.config({ path: path.resolve(__dirname, '../../.env') })
if (!process.env.SUPABASE_URL) {
  process.env.SUPABASE_URL = 'https://fake-mock-supabase.supabase.co'
}
if (!process.env.SUPABASE_SERVICE_ROLE_KEY) {
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'mock-service-role-key-for-testing-only'
}

import { toolHooksService } from '../services/tool-hooks.service'
import { sandboxService } from '../services/sandbox.service'
import { observabilityService } from '../services/observability.service'

async function runTests() {
  console.log('⚡ Starting Tool Hooks Deterministic Enforcement Test Suite...\n')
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

  const runId = `test_run_hooks_${Date.now()}`

  // =========================================================================
  // TEST 1: Pre-Tool Hook blocks hardcoded secrets before write
  // =========================================================================
  await test('Item 1: Pre-Tool Hook blocks hardcoded API key before write', async () => {
    const res = await toolHooksService.executePreToolHook({
      runId,
      toolName: 'file_write',
      toolType: 'file_write',
      filePath: 'src/config/secret.ts',
      fileContent: 'export const token = "sk-abcdef12345678901234567890abcdef";',
    })

    assert.strictEqual(res.passed, false, 'Action must be blocked')
    assert.strictEqual(res.decision, 'block', 'Decision must be block')
    assert.ok(res.reason?.includes('Suspected secret detected'), `Expected secret detected reason, got: ${res.reason}`)
    assert.ok(res.remediation?.includes('environment variables'), 'Must offer vault/env remediation')
  })

  // =========================================================================
  // TEST 2: Pre-Tool Hook allows benign code and mock tokens
  // =========================================================================
  await test('Item 2: Pre-Tool Hook allows benign code and safe mock placeholders', async () => {
    const res = await toolHooksService.executePreToolHook({
      runId,
      toolName: 'file_write',
      toolType: 'file_write',
      filePath: 'src/mock.ts',
      fileContent: 'const token = "mock-token-sk-1234567890"; const url = "http://localhost:3000";',
    })

    assert.strictEqual(res.passed, true, 'Action must be allowed')
    assert.strictEqual(res.decision, 'allow', 'Decision must be allow')
  })

  // =========================================================================
  // TEST 3: Pre-Tool Hook flags destructive shell command for mandatory approval
  // =========================================================================
  await test('Item 3: Pre-Tool Hook flags rm -rf and git push --force for mandatory approval', async () => {
    const res1 = await toolHooksService.executePreToolHook({
      runId,
      toolName: 'shell_command',
      toolType: 'shell_command',
      command: 'rm -rf /app/data',
    })

    assert.strictEqual(res1.passed, false, 'Action must not pass automatically')
    assert.strictEqual(res1.decision, 'require_approval', 'Decision must be require_approval')
    assert.ok(res1.reason?.includes('Mandatory approval required'), `Expected approval reason, got: ${res1.reason}`)

    const res2 = await toolHooksService.executePreToolHook({
      runId,
      toolName: 'shell_command',
      toolType: 'shell_command',
      command: 'git push origin main --force',
    })
    assert.strictEqual(res2.decision, 'require_approval', 'git force push must require approval')
  })

  // =========================================================================
  // TEST 4: Pre-Tool Hook allows benign commands
  // =========================================================================
  await test('Item 4: Pre-Tool Hook allows standard commands (git status, npm test)', async () => {
    const res = await toolHooksService.executePreToolHook({
      runId,
      toolName: 'shell_command',
      toolType: 'shell_command',
      command: 'git status && npm test',
    })

    assert.strictEqual(res.passed, true, 'Benign command must be allowed')
    assert.strictEqual(res.decision, 'allow', 'Decision must be allow')
  })

  // =========================================================================
  // TEST 5: Post-Tool Hook detects syntax errors & normalizes whitespace
  // =========================================================================
  await test('Item 5: Post-Tool Hook detects malformed JSON, syntax invariants, and cleans whitespace', async () => {
    // 5a. Malformed JSON
    const resJson = await toolHooksService.executePostToolHook({
      runId,
      toolName: 'file_write',
      toolType: 'file_write',
      filePath: 'config.json',
      fileContent: '{"key": "value", }', // Trailing comma / invalid JSON
    }, { success: true })

    assert.strictEqual(resJson.decision, 'warn', 'Malformed JSON must trigger warn decision')
    assert.ok(resJson.warnings.length > 0, 'Must contain warnings')

    // 5b. Unbalanced brackets in code
    const resBrackets = await toolHooksService.executePostToolHook({
      runId,
      toolName: 'file_write',
      toolType: 'file_write',
      filePath: 'component.tsx',
      fileContent: 'export function Component() { return (<div>Hello; }', // Missing closing )
    }, { success: true })

    assert.strictEqual(resBrackets.decision, 'warn', 'Unbalanced bracket must trigger warn')

    // 5c. Whitespace cleanup
    const resWhitespace = await toolHooksService.executePostToolHook({
      runId,
      toolName: 'file_write',
      toolType: 'file_write',
      filePath: 'clean.ts',
      fileContent: 'const a = 1;   \nconst b = 2;\t\t\n',
    }, { success: true })

    assert.ok(resWhitespace.modifiedContent, 'Must produce modified content')
    assert.ok(!resWhitespace.modifiedContent.includes('   \n'), 'Trailing spaces must be removed')
    assert.ok(!resWhitespace.modifiedContent.includes('\t\t\n'), 'Trailing tabs must be removed')
  })

  // =========================================================================
  // TEST 6: Observability Integration (Prompt 22)
  // =========================================================================
  await test('Item 6: Hook triggers surface into Observability System as logs and findings', async () => {
    const obsRunId = `obs_hook_test_${Date.now()}`

    // Trigger blocked hook
    await toolHooksService.executePreToolHook({
      runId: obsRunId,
      toolName: 'file_write',
      toolType: 'file_write',
      filePath: 'secret.ts',
      fileContent: 'const secret = "sk-9999999999999999999999999999";',
    })

    // Check findings feed
    const findings = observabilityService.listFindings(20)
    const hookFinding = findings.find(f => f.message.includes('secrets_prevention'))
    assert.ok(hookFinding, 'Hook block must surface as an Observability finding')
    assert.strictEqual(hookFinding?.severity, 'critical', 'Blocked secret must have critical severity')
    assert.strictEqual(hookFinding?.details?.hookName, 'secrets_prevention')
  })

  // =========================================================================
  // TEST 7: SandboxService rejects execution when hook blocks
  // =========================================================================
  await test('Item 7: SandboxService rejects code execution when Pre-Tool Hook blocks secret', async () => {
    const dangerousCode = 'const key = "sk-0000000000000000000000000000"; console.log(key);'
    const result = await sandboxService.runNode(dangerousCode, `sb_test_${Date.now()}`)

    assert.strictEqual(result.success, false, 'Sandbox execution must fail')
    assert.strictEqual(result.exitCode, 403, 'Exit code must be 403 Forbidden')
    assert.ok(result.stderr.includes('Blocked by security hook'), `Expected hook error in stderr, got: ${result.stderr}`)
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
  console.error('Fatal error running Tool Hooks tests:', err)
  process.exit(1)
})

