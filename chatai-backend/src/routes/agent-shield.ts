import { Router, Request, Response } from 'express'
import { agentShieldScanner } from '../services/agent-shield-scanner.service'
import { logger } from '../services/logger.service'

const router = Router()

/**
 * GET /api/security/shield/status
 * Scanner health and last run summary.
 * Open and inspectable — part of the trust-through-transparency design.
 */
router.get('/status', (req: Request, res: Response) => {
  try {
    const lastReport = agentShieldScanner.getLastReport()
    res.json({
      success: true,
      status: 'operational',
      lastScan: lastReport
        ? {
            runId: lastReport.runId,
            timestamp: lastReport.timestamp,
            durationMs: lastReport.durationMs,
            totalFindings: lastReport.totalFindings,
            findingsBySeverity: lastReport.findingsBySeverity,
            passed: lastReport.passed,
            scanners: lastReport.scanners,
          }
        : null,
    })
  } catch (err: any) {
    logger.error(`[AgentShield:route] Failed to get status: ${err.message}`)
    res.status(500).json({ success: false, error: err.message })
  }
})

/**
 * GET /api/security/shield/findings
 * Current findings list with severity/triage.
 */
router.get('/findings', (req: Request, res: Response) => {
  try {
    const lastReport = agentShieldScanner.getLastReport()
    if (!lastReport) {
      return res.json({ success: true, findings: [], message: 'No scan has been run yet.' })
    }

    const severity = req.query.severity as string
    const scanner = req.query.scanner as string
    let findings = lastReport.findings

    if (severity) {
      findings = findings.filter(f => f.severity === severity)
    }
    if (scanner) {
      findings = findings.filter(f => f.scanner === scanner)
    }

    res.json({
      success: true,
      findings,
      total: findings.length,
      scanTimestamp: lastReport.timestamp,
    })
  } catch (err: any) {
    logger.error(`[AgentShield:route] Failed to get findings: ${err.message}`)
    res.status(500).json({ success: false, error: err.message })
  }
})

/**
 * POST /api/security/shield/scan
 * Trigger a manual security scan.
 */
router.post('/scan', async (req: Request, res: Response) => {
  try {
    logger.info('[AgentShield:route] Manual scan triggered via API')
    const report = await agentShieldScanner.runFullScan()
    agentShieldScanner.reportToObservability(report)

    res.json({
      success: true,
      report: {
        runId: report.runId,
        timestamp: report.timestamp,
        durationMs: report.durationMs,
        totalFindings: report.totalFindings,
        findingsBySeverity: report.findingsBySeverity,
        passed: report.passed,
        findings: report.findings,
      },
    })
  } catch (err: any) {
    logger.error(`[AgentShield:route] Scan failed: ${err.message}`)
    res.status(500).json({ success: false, error: err.message })
  }
})

/**
 * GET /api/security/shield/config
 * Scanner configuration — what it checks, thresholds, allowlists.
 * Fully open and inspectable for trust-through-transparency.
 */
router.get('/config', (req: Request, res: Response) => {
  try {
    const config = agentShieldScanner.getConfig()
    res.json({
      success: true,
      config: {
        scanners: config.scanners,
        basePath: config.basePath,
        secretPatternCount: config.secretPatterns.length,
        secretPatterns: config.secretPatterns.map(p => p.source),
        safeDefaults: config.safeDefaults,
        roleToolMapping: config.roleToolMapping,
        mcpTrustConfig: config.mcpTrustConfig,
        destructivePatterns: config.destructivePatterns,
      },
    })
  } catch (err: any) {
    logger.error(`[AgentShield:route] Failed to get config: ${err.message}`)
    res.status(500).json({ success: false, error: err.message })
  }
})

export default router

