/**
 * AgentShield Scheduled Security Check
 *
 * Runs as a standing periodic check against the live deployed configuration.
 * Detects config drift — live config diverging from what was last scanned.
 *
 * Integrated with the observability/findings system for live alerting.
 */

import { agentShieldScanner, ScanReport } from '../services/agent-shield-scanner.service'
import { logger } from '../services/logger.service'
import { Express } from 'express'

const DEFAULT_INTERVAL_MS = 6 * 60 * 60 * 1000 // 6 hours

let scheduledTimer: NodeJS.Timeout | undefined
let lastScheduledReport: ScanReport | undefined

/**
 * Runs a single scheduled scan and reports findings to observability.
 * @param app - Optional Express app instance for route auth scanning
 */
export async function runScheduledShieldScan(app?: Express): Promise<ScanReport> {
  logger.info('[AgentShield:scheduled] Starting scheduled security scan...')

  try {
    const report = await agentShieldScanner.runFullScan(app)
    agentShieldScanner.reportToObservability(report)
    lastScheduledReport = report

    // Check for config drift by comparing with previous report
    if (lastScheduledReport && report.totalFindings !== lastScheduledReport.totalFindings) {
      logger.warn(
        `[AgentShield:scheduled] Config drift detected — finding count changed from ` +
        `${lastScheduledReport.totalFindings} to ${report.totalFindings}`
      )
    }

    if (!report.passed) {
      logger.error(
        `[AgentShield:scheduled] ❌ Scheduled scan FAILED — ` +
        `${report.findingsBySeverity.critical || 0} critical, ${report.findingsBySeverity.high || 0} high findings`
      )
    } else {
      logger.info(
        `[AgentShield:scheduled] ✅ Scheduled scan PASSED — ` +
        `${report.totalFindings} total findings (none critical/high)`
      )
    }

    return report
  } catch (err: any) {
    logger.error(`[AgentShield:scheduled] Scheduled scan failed: ${err.message}`)
    throw err
  }
}

/**
 * Starts the periodic scheduled scanner.
 * @param app - Express app for route auth scanning
 * @param intervalMs - Interval between scans in milliseconds (default: 6 hours)
 */
export function startScheduledShieldScanner(app?: Express, intervalMs = DEFAULT_INTERVAL_MS): void {
  if (scheduledTimer) {
    logger.warn('[AgentShield:scheduled] Scheduled scanner already running. Stopping previous timer.')
    stopScheduledShieldScanner()
  }

  logger.info(`[AgentShield:scheduled] Starting scheduled scanner (interval: ${Math.round(intervalMs / 60000)} minutes)`)

  // Run immediately on start
  runScheduledShieldScan(app).catch(() => {})

  // Then run on interval
  scheduledTimer = setInterval(() => {
    runScheduledShieldScan(app).catch(() => {})
  }, intervalMs)
}

/**
 * Stops the periodic scheduled scanner.
 */
export function stopScheduledShieldScanner(): void {
  if (scheduledTimer) {
    clearInterval(scheduledTimer)
    scheduledTimer = undefined
    logger.info('[AgentShield:scheduled] Scheduled scanner stopped.')
  }
}

/**
 * Returns the last scheduled scan report.
 */
export function getLastScheduledReport(): ScanReport | undefined {
  return lastScheduledReport
}

