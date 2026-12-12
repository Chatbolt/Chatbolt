#!/usr/bin/env tsx
/**
 * AgentShield CI Security Scanner
 *
 * Runs the full AgentShield security scan suite in CI mode.
 * Exits with code 1 if any critical or high severity findings are detected.
 *
 * Usage:
 *   npx tsx src/ci/agent-shield-ci.ts
 *   npm run ci:security-scan
 *
 * Trigger patterns (run on PRs touching these):
 *   - src/routes/**
 *   - src/agents/**
 *   - src/guards/**
 *   - src/services/*mcp*
 *   - src/jobs/**
 *   - *.env*
 *   - docker-compose*
 *   - src/middleware/**
 */

import { AgentShieldScanner, ScanReport } from '../services/agent-shield-scanner.service'

async function main(): Promise<void> {
  console.log('═══════════════════════════════════════════════════════════════')
  console.log('🛡️  AgentShield CI Security Scanner')
  console.log('═══════════════════════════════════════════════════════════════\n')

  const scanner = new AgentShieldScanner()

  // In CI mode we skip route_auth (requires a running Express app instance)
  // unless --with-app is passed. The route auth guard has its own dedicated
  // test (check:route-auth) that runs the full app audit.
  const includeRouteAuth = process.argv.includes('--with-app')
  const config = scanner.getConfig()
  if (!includeRouteAuth) {
    config.scanners = config.scanners.filter(s => s !== 'route_auth')
  }

  const ciScanner = new AgentShieldScanner({
    scanners: config.scanners,
    basePath: config.basePath,
  })

  const report: ScanReport = await ciScanner.runFullScan()

  // Print findings
  if (report.findings.length > 0) {
    console.log('\n── Findings ────────────────────────────────────────────────\n')

    const bySeverity = ['critical', 'high', 'medium', 'low', 'info'] as const
    for (const sev of bySeverity) {
      const sevFindings = report.findings.filter(f => f.severity === sev)
      if (sevFindings.length === 0) continue

      const icon = sev === 'critical' ? '🔴' : sev === 'high' ? '🟠' : sev === 'medium' ? '🟡' : sev === 'low' ? '🔵' : 'ℹ️'
      console.log(`${icon} ${sev.toUpperCase()} (${sevFindings.length}):\n`)

      for (const f of sevFindings) {
        console.log(`  • [${f.scanner}] ${f.title}`)
        if (f.file) console.log(`    File: ${f.file}${f.line ? `:${f.line}` : ''}`)
        console.log(`    ${f.description}`)
        console.log(`    Remediation: ${f.remediation}`)
        console.log()
      }
    }
  }

  // Summary
  console.log('── Summary ──────────────────────────────────────────────────\n')
  console.log(`  Scanners run:    ${report.scanners.join(', ')}`)
  console.log(`  Duration:        ${report.durationMs}ms`)
  console.log(`  Total findings:  ${report.totalFindings}`)
  console.log(`  Critical:        ${report.findingsBySeverity.critical || 0}`)
  console.log(`  High:            ${report.findingsBySeverity.high || 0}`)
  console.log(`  Medium:          ${report.findingsBySeverity.medium || 0}`)
  console.log(`  Low:             ${report.findingsBySeverity.low || 0}`)
  console.log(`  Info:            ${report.findingsBySeverity.info || 0}`)
  console.log()

  if (report.passed) {
    console.log('✅ AgentShield CI: PASSED — No critical or high severity findings.\n')
    console.log('═══════════════════════════════════════════════════════════════\n')
    process.exit(0)
  } else {
    console.log('❌ AgentShield CI: FAILED — Critical or high severity findings detected.')
    console.log('   Fix the findings above before merging.\n')
    console.log('═══════════════════════════════════════════════════════════════\n')
    process.exit(1)
  }
}

main().catch(err => {
  console.error('Fatal error in AgentShield CI:', err)
  process.exit(1)
})

