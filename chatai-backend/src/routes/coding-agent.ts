import { Router, Request, Response } from 'express'
import { authMiddleware } from '../middleware/auth.middleware'
import { codingAgentLoopService } from '../services/coding-agent-loop.service'
import { sessionReplayService } from '../services/session-replay.service'
import { logger } from '../services/logger.service'

const router = Router()

// Strict authentication enforcement for all coding-agent endpoints
router.use(authMiddleware)

function getStrictTenantId(req: Request, res: Response): string | null {
  const tenantId = (req as any).tenantId || (req as any).tenant?.id || (req as any).user?.tenant?.id || (req as any).user?.tenant_id
  if (!tenantId || typeof tenantId !== 'string' || tenantId.trim() === '') {
    res.status(401).json({ success: false, error: 'Tenant membership required' })
    return null
  }
  return tenantId
}

/**
 * POST /api/coding-agent/plan
 * Generates a structured, editable implementation plan artifact before coding starts
 */
router.post('/plan', async (req: Request, res: Response) => {
  try {
    const tenantId = getStrictTenantId(req, res)
    if (!tenantId) return

    const { task, title, language, targetFiles, testFiles, steps, acceptanceCriteria, testingStrategy, teamId, runId } = req.body

    if (!task || !task.trim()) {
      return res.status(400).json({ success: false, error: 'task is required' })
    }

    const plan = await codingAgentLoopService.createPlan({
      tenantId,
      task,
      title,
      language,
      targetFiles,
      testFiles,
      steps,
      acceptanceCriteria,
      testingStrategy,
      teamId,
      runId
    })

    res.json({ success: true, plan })
  } catch (err: any) {
    logger.error(`[CodingAgentRoutes] Failed to generate plan: ${err.message}`)
    res.status(500).json({ success: false, error: err.message })
  }
})

/**
 * GET /api/coding-agent/plans/:planId
 * Fetches an implementation plan artifact
 */
router.get('/plans/:planId', async (req: Request, res: Response) => {
  try {
    const tenantId = getStrictTenantId(req, res)
    if (!tenantId) return

    const { planId } = req.params
    const plan = codingAgentLoopService.getPlan(planId, tenantId)

    if (!plan) {
      return res.status(404).json({ success: false, error: `Plan '${planId}' not found` })
    }

    res.json({ success: true, plan })
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message })
  }
})

/**
 * PUT /api/coding-agent/plans/:planId
 * Allows the user to review and edit the plan artifact before approving
 */
router.put('/plans/:planId', async (req: Request, res: Response) => {
  try {
    const tenantId = getStrictTenantId(req, res)
    if (!tenantId) return

    const { planId } = req.params
    const { updates, notes } = req.body

    if (!updates) {
      return res.status(400).json({ success: false, error: 'updates object is required' })
    }

    const updatedPlan = await codingAgentLoopService.editPlan(planId, updates, tenantId, notes)
    res.json({ success: true, plan: updatedPlan })
  } catch (err: any) {
    logger.error(`[CodingAgentRoutes] Failed to edit plan: ${err.message}`)
    res.status(500).json({ success: false, error: err.message })
  }
})

/**
 * POST /api/coding-agent/plans/:planId/approve
 * Human-in-the-loop: Confirms the plan artifact (Prompt 11 approval gate)
 */
router.post('/plans/:planId/approve', async (req: Request, res: Response) => {
  try {
    const tenantId = getStrictTenantId(req, res)
    if (!tenantId) return

    const { planId } = req.params
    const { approvedBy, comments, editedContent } = req.body

    const plan = await codingAgentLoopService.approvePlan(
      planId,
      { approvedBy, comments, editedContent },
      tenantId
    )

    res.json({ success: true, plan })
  } catch (err: any) {
    logger.error(`[CodingAgentRoutes] Failed to approve plan: ${err.message}`)
    res.status(500).json({ success: false, error: err.message })
  }
})

/**
 * POST /api/coding-agent/plans/:planId/reject
 * Human-in-the-loop: Rejects the plan artifact
 */
router.post('/plans/:planId/reject', async (req: Request, res: Response) => {
  try {
    const tenantId = getStrictTenantId(req, res)
    if (!tenantId) return

    const { planId } = req.params
    const { reason } = req.body

    const plan = await codingAgentLoopService.rejectPlan(planId, reason || 'Rejected by user', tenantId)
    res.json({ success: true, plan })
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message })
  }
})

/**
 * POST /api/coding-agent/plans/:planId/execute
 * Executes TDD loop on an approved plan
 */
router.post('/plans/:planId/execute', async (req: Request, res: Response) => {
  try {
    const tenantId = getStrictTenantId(req, res)
    if (!tenantId) return

    const { planId } = req.params
    const { testCode, implementationCode, testRunner } = req.body

    const plan = codingAgentLoopService.getPlan(planId, tenantId)
    if (!plan) {
      return res.status(404).json({ success: false, error: `Plan '${planId}' not found` })
    }

    // 1. TDD Loop (RED -> GREEN)
    const tddResult = await codingAgentLoopService.executeTddLoop(planId, tenantId, {
      testCode,
      implementationCode,
      testRunner
    })

    // 2. Fresh-Context Review
    const reviewResult = await codingAgentLoopService.performFreshContextReview({
      plan,
      implementationCode: tddResult.implementationCode,
      testCode: tddResult.redEvidence.testCode,
      redEvidence: tddResult.redEvidence,
      greenEvidence: tddResult.greenEvidence,
      tenantId,
      teamId: plan.teamId,
      runId: plan.runId
    })

    // 3. Post-Review Verification in Sandbox
    const verificationResult = await codingAgentLoopService.runPostReviewVerification({
      plan,
      implementationCode: tddResult.implementationCode,
      tenantId,
      runId: plan.runId
    })

    // 4. "Remember" Step (Prompt 55)
    const distilledMemories = await codingAgentLoopService.distillSessionMemory({
      plan,
      implementationCode: tddResult.implementationCode,
      reviewResult,
      verificationResult,
      tenantId,
      teamId: plan.teamId,
      runId: plan.runId
    })

    // 5. Assemble Complete Deliverables Trail
    const trail = await codingAgentLoopService.assembleDeliverablesTrail(
      planId,
      plan.runId,
      tenantId,
      {
        planArtifact: plan,
        tddRedEvidence: tddResult.redEvidence,
        tddGreenEvidence: tddResult.greenEvidence,
        freshReviewResult: reviewResult,
        verificationResult,
        distilledMemories,
        implementationCode: tddResult.implementationCode,
        totalDurationMs: 1200
      }
    )

    res.json({ success: true, trail })
  } catch (err: any) {
    logger.error(`[CodingAgentRoutes] TDD Execution error: ${err.message}`)
    res.status(500).json({ success: false, error: err.message })
  }
})

/**
 * POST /api/coding-agent/loop
 * Full autonomous TDD-gated run
 */
router.post('/loop', async (req: Request, res: Response) => {
  try {
    const tenantId = getStrictTenantId(req, res)
    if (!tenantId) return

    const {
      task,
      teamId,
      runId,
      language,
      targetFiles,
      testFiles,
      autoApprovePlan,
      testCode,
      implementationCode
    } = req.body

    if (!task || !task.trim()) {
      return res.status(400).json({ success: false, error: 'task is required' })
    }

    const trail = await codingAgentLoopService.runAutonomousTddLoop({
      tenantId,
      task,
      teamId,
      runId,
      language,
      targetFiles,
      testFiles,
      autoApprovePlan: autoApprovePlan !== false,
      testCode,
      implementationCode
    })

    res.json({ success: true, trail })
  } catch (err: any) {
    logger.error(`[CodingAgentRoutes] Full loop error: ${err.message}`)
    res.status(500).json({ success: false, error: err.message })
  }
})

/**
 * GET /api/coding-agent/sessions/:runId/trail
 * Returns the complete deliverable trail and session replay for a coding run
 */
router.get('/sessions/:runId/trail', async (req: Request, res: Response) => {
  try {
    const tenantId = getStrictTenantId(req, res)
    if (!tenantId) return

    const { runId } = req.params
    const replay = await sessionReplayService.getReplay(runId, tenantId)

    if (!replay) {
      return res.status(404).json({ success: false, error: `Session replay for '${runId}' not found` })
    }

    res.json({
      success: true,
      runId,
      missionGoal: replay.missionGoal,
      status: replay.status,
      durationMs: replay.durationMs,
      costSummary: replay.costSummary,
      deliverablesCount: replay.deliverables.length,
      deliverables: replay.deliverables,
      timelineStepsCount: replay.timeline.length,
      timeline: replay.timeline
    })
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message })
  }
})

export default router

