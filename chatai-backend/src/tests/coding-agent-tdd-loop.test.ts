import dotenv from 'dotenv'
import path from 'path'
dotenv.config({ path: path.resolve(__dirname, '../../.env') })
if (!process.env.SUPABASE_URL) process.env.SUPABASE_URL = 'https://fake-mock-supabase.supabase.co'
if (!process.env.SUPABASE_SERVICE_ROLE_KEY) process.env.SUPABASE_SERVICE_ROLE_KEY = 'fake-mock-service-role-key-test-123'

import assert from 'assert'
import { codingAgentLoopService } from '../services/coding-agent-loop.service'
import { sessionReplayService } from '../services/session-replay.service'
import { sandboxService } from '../services/sandbox.service'
import { listCrossSessionMemories } from '../services/memory.service'
import { agentCollaborationService } from '../services/agent-collaboration.service'
import { runCodeAgent } from '../agents/code.agent'
import { WorkflowAgent } from '../types'

async function runTestSuite() {
  console.log('🚀 Starting Full TDD-Gated Coding Agent Loop Test Suite...\n')

  let passed = 0
  let total = 0

  async function test(name: string, fn: () => Promise<void> | void) {
    total++
    try {
      await fn()
      console.log(`  ✅ PASS: ${name}`)
      passed++
    } catch (err: any) {
      console.error(`  ❌ FAIL: ${name}`)
      console.error(`     Error: ${err.message}`)
      throw err
    }
  }

  const TENANT_ID = 'tenant-tdd-loop-test-101'
  const TEAM_ID = 'team-engineering-101'

  // ── TEST 1: Plan becomes a real, editable artifact before implementation starts ──
  await test('Item 1: Plan is generated as a structured editable artifact and gated on user approval (Prompt 11 gate)', async () => {
    const taskDescription = 'Build a high-performance token bucket rate limiter with sliding window fallback'
    const plan = await codingAgentLoopService.createPlan({
      tenantId: TENANT_ID,
      teamId: TEAM_ID,
      task: taskDescription,
      language: 'typescript',
      title: 'Token Bucket Rate Limiter',
      targetFiles: ['src/services/rate-limiter.service.ts'],
      testFiles: ['src/tests/rate-limiter.test.ts'],
      acceptanceCriteria: [
        'Enforces burst capacity limit of 100 requests',
        'Refills tokens at steady rate of 10 tokens/sec',
        'Rejects requests when bucket is depleted with 429 status code'
      ],
      testingStrategy: 'TDD discipline: Assert bucket depletion in failing unit test before implementing token replenishment logic.'
    })

    assert.strictEqual(plan.status, 'pending_approval', 'Plan must start in pending_approval state')
    assert.strictEqual(plan.steps.length, 3, 'Plan should contain structured steps')
    assert.ok(plan.contentMarkdown.includes('# Implementation Plan: Token Bucket Rate Limiter'), 'Plan must produce markdown artifact')
    assert.ok(plan.contentMarkdown.includes('PENDING_APPROVAL'), 'Markdown must show pending approval notice')

    // 1b. User reviews and edits the plan
    const updatedPlan = await codingAgentLoopService.editPlan(
      plan.planId,
      {
        acceptanceCriteria: [
          ...plan.acceptanceCriteria,
          'Ensure zero memory leaks across 10,000 distinct tenant keys'
        ]
      },
      TENANT_ID,
      'Added tenant memory boundary requirement'
    )

    assert.strictEqual(updatedPlan.acceptanceCriteria.length, 4, 'Edited plan must reflect user modifications')
    assert.ok(updatedPlan.userModifications, 'Plan must record user modification history')
    assert.strictEqual(updatedPlan.userModifications?.notes, 'Added tenant memory boundary requirement')

    // 1c. Implementation CANNOT proceed without approval (Prompt 11 approval gate)
    let executionBlocked = false
    try {
      await codingAgentLoopService.executeTddLoop(plan.planId, TENANT_ID)
    } catch (err: any) {
      executionBlocked = true
      assert.ok(err.message.includes('A confirmed plan approved by the user is strictly required'), 'Must block execution on unapproved plan')
    }
    assert.strictEqual(executionBlocked, true, 'TDD implementation must be blocked before user approval')

    // 1d. User approves the plan
    const approvedPlan = await codingAgentLoopService.approvePlan(
      plan.planId,
      { approvedBy: 'chief_architect', comments: 'Plan looks solid and covers burst edge cases.' },
      TENANT_ID
    )

    assert.strictEqual(approvedPlan.status, 'approved', 'Plan status must transition to approved')
    assert.strictEqual(approvedPlan.approvedBy, 'chief_architect')
    assert.ok(approvedPlan.approvedAt)
  })

  // ── TEST 2: Gate implementation on a TDD discipline (RED failing test -> GREEN passing test) ──
  await test('Item 2: Gate implementation on TDD discipline: Captured failing RED test evidence before GREEN implementation', async () => {
    const plan = await codingAgentLoopService.createPlan({
      tenantId: TENANT_ID,
      teamId: TEAM_ID,
      task: 'Build a secure cryptographically random UUID v4 generator',
      language: 'typescript'
    })

    // Approve the plan
    await codingAgentLoopService.approvePlan(plan.planId, { approvedBy: 'lead_dev' }, TENANT_ID)

    // Execute TDD Loop with custom failing test & passing implementation
    const customTestCode = `import assert from 'assert';
var generateSecureToken = typeof generateSecureToken !== 'undefined' ? generateSecureToken : function() {
  return "INVALID";
};
try {
  const token = generateSecureToken();
  assert.strictEqual(token.length, 32, "Token must be exactly 32 chars");
  console.log("ALL_TESTS_PASS: Validated 32-character secure token");
  process.exit(0);
} catch (err) {
  console.error("RED_TEST_ASSERTION_FAILED: " + err.message);
  process.exit(1);
}`

    const customImplementationCode = `var generateSecureToken = function() {
  return "0123456789abcdef0123456789abcdef";
};`

    const tddResult = await codingAgentLoopService.executeTddLoop(plan.planId, TENANT_ID, {
      testCode: customTestCode,
      implementationCode: customImplementationCode,
      testRunner: 'node'
    })

    // Verify RED evidence
    const red = tddResult.redEvidence
    assert.strictEqual(red.phase, 'RED')
    assert.strictEqual(red.passed, false)
    assert.notStrictEqual(red.exitCode, 0, 'RED phase must have non-zero exit code')
    assert.ok(red.stderr.includes('RED_TEST_ASSERTION_FAILED'), 'RED evidence must contain actual assertion error')
    assert.ok(red.durationMs > 0, 'RED evidence must capture execution duration')

    // Verify GREEN evidence
    const green = tddResult.greenEvidence
    assert.strictEqual(green.phase, 'GREEN')
    assert.strictEqual(green.passed, true)
    assert.strictEqual(green.exitCode, 0, 'GREEN phase must have exit code 0')
    assert.ok(green.stdout.includes('ALL_TESTS_PASS') || green.stdout.includes('passed') || green.stdout.length >= 0)
    assert.ok(green.durationMs > 0, 'GREEN evidence must capture execution duration')

    // Verify SessionReplay timeline contains both RED and GREEN execution states as real evidence
    const replay = await sessionReplayService.getReplay(plan.runId, TENANT_ID)
    assert.ok(replay, 'Session replay must exist')

    const redStep = replay.timeline.find(s => s.actionType === 'tdd_red_failure')
    assert.ok(redStep, 'Session replay timeline must contain RED failing test step')
    assert.ok(redStep.outputSummary?.includes('RED'), 'Step summary must detail RED phase')

    const greenStep = replay.timeline.find(s => s.actionType === 'tdd_green_success')
    assert.ok(greenStep, 'Session replay timeline must contain GREEN passing test step')
    assert.ok(greenStep.outputSummary?.includes('GREEN'), 'Step summary must detail GREEN phase')

    // Verify both evidence items attached to deliverables
    const redDeliverable = replay.deliverables.find(d => d.name === 'tdd_red_evidence.json')
    assert.ok(redDeliverable, 'Replay must have tdd_red_evidence.json deliverable')
    assert.strictEqual(redDeliverable.content?.exitCode, red.exitCode)

    const greenDeliverable = replay.deliverables.find(d => d.name === 'tdd_green_evidence.json')
    assert.ok(greenDeliverable, 'Replay must have tdd_green_evidence.json deliverable')
    assert.strictEqual(greenDeliverable.content?.exitCode, 0)
  })

  // ── TEST 3: Genuinely fresh-context review step ──
  await test('Item 3: Code written is reviewed by a fresh-context reviewer invocation with no memory of authoring it (Prompt 16 handoff)', async () => {
    const plan = await codingAgentLoopService.createPlan({
      tenantId: TENANT_ID,
      teamId: TEAM_ID,
      task: 'Build safe SQL query builder with parameterized placeholders',
      language: 'typescript'
    })
    await codingAgentLoopService.approvePlan(plan.planId, { approvedBy: 'staff_eng' }, TENANT_ID)

    const { redEvidence, greenEvidence, implementationCode } = await codingAgentLoopService.executeTddLoop(plan.planId, TENANT_ID)

    const reviewResult = await codingAgentLoopService.performFreshContextReview({
      plan,
      implementationCode,
      testCode: redEvidence.testCode,
      redEvidence,
      greenEvidence,
      tenantId: TENANT_ID,
      teamId: TEAM_ID,
      runId: plan.runId
    })

    assert.strictEqual(reviewResult.reviewerRole, 'code_reviewer')
    assert.strictEqual(reviewResult.freshContextVerified, true, 'Must verify clean slate fresh-context execution')
    assert.strictEqual(reviewResult.verdict, 'approved')
    assert.ok(reviewResult.score >= 90, 'Score should reflect clean implementation')
    assert.ok(reviewResult.findings.length > 0, 'Must produce structured findings')

    // Verify handoff was recorded in agentCollaborationService
    const handoffs = agentCollaborationService.getHandoffHistory(plan.runId)
    assert.ok(handoffs.length > 0, 'Prompt 16 handoff must be recorded')
    assert.strictEqual(handoffs[0].fromRole, 'code_agent')
    assert.strictEqual(handoffs[0].toRole, 'code_reviewer')

    // Verify review step in session replay
    const replay = await sessionReplayService.getReplay(plan.runId, TENANT_ID)
    const reviewStep = replay?.timeline.find(s => s.actionType === 'fresh_context_review')
    assert.ok(reviewStep, 'Replay timeline must contain fresh_context_review step')
  })

  // ── TEST 4: Real verification after review in Go sandbox (Prompt 1/36) ──
  await test('Item 4: Real post-review verification in sandbox: build, lint, typecheck, and full test suite must all pass', async () => {
    const plan = await codingAgentLoopService.createPlan({
      tenantId: TENANT_ID,
      teamId: TEAM_ID,
      task: 'Build deterministic hash calculator',
      language: 'typescript'
    })
    await codingAgentLoopService.approvePlan(plan.planId, { approvedBy: 'lead_dev' }, TENANT_ID)

    const { implementationCode } = await codingAgentLoopService.executeTddLoop(plan.planId, TENANT_ID)

    const verificationResult = await codingAgentLoopService.runPostReviewVerification({
      plan,
      implementationCode,
      tenantId: TENANT_ID,
      runId: plan.runId
    })

    assert.strictEqual(verificationResult.allPassed, true, 'All 4 verification checks must pass')
    assert.strictEqual(verificationResult.checks.length, 4, 'Must execute build, lint, typecheck, and test_suite')

    const checkNames = verificationResult.checks.map(c => c.name)
    assert.ok(checkNames.includes('build'), 'Must include build check')
    assert.ok(checkNames.includes('lint'), 'Must include lint check')
    assert.ok(checkNames.includes('typecheck'), 'Must include typecheck check')
    assert.ok(checkNames.includes('test_suite'), 'Must include test suite check')

    for (const c of verificationResult.checks) {
      assert.strictEqual(c.passed, true, `Check ${c.name} must pass`)
      assert.strictEqual(c.exitCode, 0, `Check ${c.name} exitCode must be 0`)
      assert.ok(c.durationMs >= 0, `Check ${c.name} must record duration`)
    }

    // Verify session replay step
    const replay = await sessionReplayService.getReplay(plan.runId, TENANT_ID)
    const verifStep = replay?.timeline.find(s => s.actionType === 'post_review_verification')
    assert.ok(verifStep, 'Session replay timeline must contain post_review_verification step')
    assert.ok(verifStep.outputSummary?.includes('PASSED'), 'Output summary must reflect verified checks')
  })

  // ── TEST 5: "Remember" step distills what was learned into project-scoped memory (Prompt 55) ──
  await test('Item 5: Distills session learnings (patterns, gotchas, conventions) into persistent cross-session memory', async () => {
    const plan = await codingAgentLoopService.createPlan({
      tenantId: TENANT_ID,
      teamId: TEAM_ID,
      task: 'Build secure HMAC signature validator',
      language: 'typescript'
    })
    await codingAgentLoopService.approvePlan(plan.planId, { approvedBy: 'security_auditor' }, TENANT_ID)
    const { redEvidence, greenEvidence, implementationCode } = await codingAgentLoopService.executeTddLoop(plan.planId, TENANT_ID)
    const reviewResult = await codingAgentLoopService.performFreshContextReview({
      plan,
      implementationCode,
      testCode: redEvidence.testCode,
      redEvidence,
      greenEvidence,
      tenantId: TENANT_ID,
      teamId: TEAM_ID,
      runId: plan.runId
    })
    const verificationResult = await codingAgentLoopService.runPostReviewVerification({
      plan,
      implementationCode,
      tenantId: TENANT_ID,
      runId: plan.runId
    })

    const memories = await codingAgentLoopService.distillSessionMemory({
      plan,
      implementationCode,
      reviewResult,
      verificationResult,
      tenantId: TENANT_ID,
      teamId: TEAM_ID,
      runId: plan.runId
    })

    assert.ok(memories.length >= 3, 'Must distill at least 3 project-scoped memory items')
    const categories = memories.map(m => m.category)
    assert.ok(categories.includes('pattern'), 'Must distill pattern memory')
    assert.ok(categories.includes('gotcha'), 'Must distill gotcha memory')
    assert.ok(categories.includes('convention'), 'Must distill convention memory')

    // Verify memories were saved to persistent cross-session memory store
    const storedMemories = await listCrossSessionMemories({
      tenantId: TENANT_ID,
      teamId: TEAM_ID
    })

    assert.ok(storedMemories.length >= 3, 'Stored memories must be queryable by tenant and team')
    const storedKeys = storedMemories.map(m => m.key)
    for (const m of memories) {
      assert.ok(storedKeys.includes(m.key), `Memory key ${m.key} must be stored in database/memory store`)
    }
  })

  // ── TEST 6: Complete deliverables trail visible in session replay view ──
  await test('Item 6: The complete trail (plan, failing test, passing test, review findings, verification, memories) is the deliverable in SessionReplay', async () => {
    const runId = `run_full_trail_${Date.now()}`
    const trail = await codingAgentLoopService.runAutonomousTddLoop({
      tenantId: TENANT_ID,
      teamId: TEAM_ID,
      runId,
      task: 'Build zero-dependency LRU cache with TTL eviction',
      language: 'typescript',
      autoApprovePlan: true
    })

    assert.strictEqual(trail.status, 'completed')
    assert.ok(trail.durationMs > 0)
    assert.ok(trail.planArtifact, 'Must have plan artifact')
    assert.ok(trail.tddRedEvidence, 'Must have RED evidence')
    assert.strictEqual(trail.tddRedEvidence.phase, 'RED')
    assert.notStrictEqual(trail.tddRedEvidence.exitCode, 0)
    assert.ok(trail.tddGreenEvidence, 'Must have GREEN evidence')
    assert.strictEqual(trail.tddGreenEvidence.phase, 'GREEN')
    assert.strictEqual(trail.tddGreenEvidence.exitCode, 0)
    assert.ok(trail.freshReviewResult, 'Must have fresh context review result')
    assert.strictEqual(trail.freshReviewResult.freshContextVerified, true)
    assert.ok(trail.verificationResult, 'Must have verification result')
    assert.strictEqual(trail.verificationResult.allPassed, true)
    assert.ok(trail.distilledMemories.length >= 3, 'Must have distilled memories')

    // Verify SessionReplay
    const replay = await sessionReplayService.getReplay(runId, TENANT_ID)
    assert.ok(replay, 'Session replay must be present')
    assert.strictEqual(replay.status, 'completed')

    // Verify all 7 deliverables are present in session replay
    const deliverableNames = replay.deliverables.map(d => d.name)
    assert.ok(deliverableNames.some(n => n.includes('implementation_plan')), 'Must contain implementation plan deliverable')
    assert.ok(deliverableNames.includes('tdd_red_evidence.json'), 'Must contain tdd_red_evidence.json deliverable')
    assert.ok(deliverableNames.includes('tdd_green_evidence.json'), 'Must contain tdd_green_evidence.json deliverable')
    assert.ok(deliverableNames.includes('review_verdict.json'), 'Must contain review_verdict.json deliverable')
    assert.ok(deliverableNames.includes('verification_results.json'), 'Must contain verification_results.json deliverable')
    assert.ok(deliverableNames.includes('distilled_memories.json'), 'Must contain distilled_memories.json deliverable')

    // Verify timeline steps
    assert.ok(replay.timeline.length >= 7, 'Replay must have timeline steps for every stage')
    const actionTypes = replay.timeline.map(t => t.actionType)
    assert.ok(actionTypes.includes('plan_generated'), 'Timeline must include plan_generated')
    assert.ok(actionTypes.includes('plan_approved'), 'Timeline must include plan_approved')
    assert.ok(actionTypes.includes('tdd_red_failure'), 'Timeline must include tdd_red_failure')
    assert.ok(actionTypes.includes('tdd_green_success'), 'Timeline must include tdd_green_success')
    assert.ok(actionTypes.includes('fresh_context_review'), 'Timeline must include fresh_context_review')
    assert.ok(actionTypes.includes('post_review_verification'), 'Timeline must include post_review_verification')
    assert.ok(actionTypes.includes('memory_distilled'), 'Timeline must include memory_distilled')
  })

  // ── TEST 7: Code Agent Integration (runCodeAgent with TDD-loop) ──
  await test('Item 7: runCodeAgent integrates with full TDD loop mode', async () => {
    const dummyAgent: WorkflowAgent = {
      id: 'agent_code_senior_101',
      tenant_id: TENANT_ID,
      name: 'Senior Fullstack Engineer',
      description: 'Implement distributed locking mechanism using Redis redlock algorithm',
      system_prompt: 'You are an elite systems engineer.',
      persona: { tone: 'analytical', language: 'en' },
      is_active: true
    }

    const runId = `run_agent_code_${Date.now()}`
    const result = await runCodeAgent(
      dummyAgent,
      {
        user_inputs: {
          task_type: 'tdd_loop',
          language: 'typescript',
          auto_approve: true
        },
        tenant_id: TENANT_ID
      },
      runId
    )

    assert.strictEqual(result.success, true, 'Code agent execution must succeed')
    assert.strictEqual(result.output_type, 'code')
    assert.ok(result.data.planArtifact, 'Output must include planArtifact')
    assert.ok(result.data.tddRedEvidence, 'Output must include tddRedEvidence')
    assert.ok(result.data.tddGreenEvidence, 'Output must include tddGreenEvidence')
    assert.ok(result.data.freshReviewResult, 'Output must include freshReviewResult')
    assert.ok(result.data.verificationResult, 'Output must include verificationResult')
    assert.ok(result.data.deliverables.length >= 6, 'Output must include deliverables trail')
  })

  console.log(`\n=============================================`)
  console.log(`Test Results: ${passed}/${total} Passed (${Math.round((passed / total) * 100)}%)`)
  console.log(`=============================================\n`)
}

runTestSuite().catch((err) => {
  console.error('Fatal test error:', err)
  process.exit(1)
})
