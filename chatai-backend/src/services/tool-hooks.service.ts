import path from 'path'
import { agentRuntimeClient, ToolInvocationPayload, ToolResultPayload, HookPipelineResponse } from './agent-runtime-client.service'
import { observabilityService, FindingSeverity } from './observability.service'
import { logger } from './logger.service'

export type ToolType = 'file_write' | 'shell_command' | 'api_call'
export type HookDecision = 'allow' | 'warn' | 'block' | 'require_approval'

export interface HookResult {
  passed: boolean
  decision: HookDecision
  reason?: string
  remediation?: string
  warnings: string[]
  modifiedContent?: string
  records: Array<{
    hookName: string
    stage: 'pre_tool' | 'post_tool'
    decision: HookDecision
    reason: string
  }>
}

// ─────────────────────────────────────────────────────────────────────────────
// Deterministic rule sets (mirroring Go runtime for local fallback)
// ─────────────────────────────────────────────────────────────────────────────

const SECRET_PATTERNS = [
  /sk-[a-zA-Z0-9]{20,}/,
  /ghp_[a-zA-Z0-9]{36}/,
  /gho_[a-zA-Z0-9]{36}/,
  /glpat-[a-zA-Z0-9-_]{20,}/,
  /xoxb-[a-zA-Z0-9-]{24,}/,
  /hf_[a-zA-Z0-9]{34,}/,
  /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/i,
  /(?:password|passwd|pwd)\s*=\s*['"][^'"]{8,}['"]/i,
  /(?:client_secret|api_secret|secret_key)\s*=\s*['"][^'"]{12,}['"]/i,
]

const SAFE_DEFAULTS = [
  'mock', 'test', 'dummy', 'placeholder', 'changeme', 'example',
  'localhost', '127.0.0.1', 'TODO', 'your-', 'xxx', 'fake-',
]

const DESTRUCTIVE_PATTERNS = [
  /\brm\s+-(?:[a-z]*r[a-z]*f|[a-z]*f[a-z]*r)\b/i, // rm -rf, rm -fr
  /\brm\s+-[a-z]*r\s+[/~]/i,                       // rm -r / or ~
  /\brmdir\s+\/[sq]\b/i,                            // rmdir /s on Windows
  /\bgit\s+push\b.*(?:--force|-f\b)/i,             // git push --force
  /\bgit\s+reset\s+--hard\b/i,                     // git reset --hard
  /\bgit\s+clean\s+-[a-z]*f/i,                     // git clean -f
  /\b(?:mkfs|dd\s+if=)\b/i,
  /\bformat\s+[a-zA-Z]:/i,
  /\bchmod\s+-[a-z]*R\s+777\s+\//i,
  /\bDROP\s+(?:DATABASE|SCHEMA|TABLE)\b/i,
  /\bTRUNCATE\s+TABLE\b/i,
  /\bDELETE\s+FROM\s+\w+\s*;?$/i,                  // DELETE FROM without WHERE
]

function isSafeString(val: string): boolean {
  const lower = val.toLowerCase()
  return SAFE_DEFAULTS.some(s => lower.includes(s.toLowerCase()))
}

// ─────────────────────────────────────────────────────────────────────────────
// ToolHooksService
// ─────────────────────────────────────────────────────────────────────────────

/**
 * ToolHooksService: Deterministic pre- and post-tool execution enforcement.
 *
 * Enforces security invariants outside the LLM context:
 * - Real-time secrets prevention: blocks file writes containing credentials.
 * - Destructive command floor: requires mandatory approval for rm -rf, git force push, etc.
 * - Post-tool linter/formatter: checks syntax invariants and normalizes code.
 * - Logs all triggers into the Observability system as first-class events.
 */
export class ToolHooksService {
  /**
   * Pre-tool check: returns decision and blocks/requires approval before action runs.
   */
  async executePreToolHook(action: {
    runId?: string
    tenantId?: string
    agentId?: string
    agentRole?: string
    toolName: string
    toolType: ToolType
    filePath?: string
    fileContent?: string
    command?: string
  }): Promise<HookResult> {
    const runId = action.runId || `run_hook_${Date.now()}`

    // 1. Try Go agent-runtime service first if available
    if (await agentRuntimeClient.isAvailable()) {
      try {
        const goRes = await agentRuntimeClient.executePreToolHook({
          invocation_id: `inv_${Date.now()}`,
          run_id: runId,
          tenant_id: action.tenantId,
          agent_id: action.agentId,
          agent_role: action.agentRole,
          tool_name: action.toolName,
          tool_type: action.toolType,
          file_path: action.filePath,
          file_content: action.fileContent,
          command: action.command,
        })

        this.logToObservability(runId, 'pre_tool', goRes)
        return {
          passed: goRes.success,
          decision: goRes.decision,
          reason: goRes.result?.block_reason,
          remediation: goRes.result?.remediation,
          warnings: goRes.result?.warnings || [],
          records: (goRes.result?.trigger_records || []).map(r => ({
            hookName: r.hook_name,
            stage: r.stage,
            decision: r.decision as HookDecision,
            reason: r.reason,
          })),
        }
      } catch (err: any) {
        if (err.response?.status === 403 || err.response?.status === 423) {
          const data = err.response.data as HookPipelineResponse
          this.logToObservability(runId, 'pre_tool', data)
          return {
            passed: false,
            decision: data.decision || 'block',
            reason: data.result?.block_reason,
            remediation: data.result?.remediation,
            warnings: data.result?.warnings || [],
            records: (data.result?.trigger_records || []).map(r => ({
              hookName: r.hook_name,
              stage: r.stage,
              decision: r.decision as HookDecision,
              reason: r.reason,
            })),
          }
        }
        logger.warn(`[ToolHooks] Go runtime hook call failed, evaluating deterministic local rules: ${err.message}`)
      }
    }

    // 2. Deterministic local evaluation
    return this.evaluateLocalPreTool(runId, action)
  }

  /**
   * Post-tool check: runs code linting, checks syntax invariants, and formats code.
   */
  async executePostToolHook(
    action: {
      runId?: string
      tenantId?: string
      agentId?: string
      agentRole?: string
      toolName: string
      toolType: ToolType
      filePath?: string
      fileContent?: string
    },
    result: {
      success: boolean
      exitCode?: number
      stdout?: string
      stderr?: string
    }
  ): Promise<HookResult> {
    const runId = action.runId || `run_hook_${Date.now()}`

    // 1. Try Go agent-runtime service if available
    if (await agentRuntimeClient.isAvailable()) {
      try {
        const goRes = await agentRuntimeClient.executePostToolHook({
          invocation_id: `inv_post_${Date.now()}`,
          run_id: runId,
          tenant_id: action.tenantId,
          agent_id: action.agentId,
          agent_role: action.agentRole,
          tool_name: action.toolName,
          tool_type: action.toolType,
          file_path: action.filePath,
          file_content: action.fileContent,
        }, result)

        this.logToObservability(runId, 'post_tool', goRes)
        return {
          passed: goRes.success,
          decision: goRes.decision,
          warnings: goRes.result?.warnings || [],
          modifiedContent: goRes.result?.modified_content || action.fileContent,
          records: (goRes.result?.trigger_records || []).map(r => ({
            hookName: r.hook_name,
            stage: r.stage,
            decision: r.decision as HookDecision,
            reason: r.reason,
          })),
        }
      } catch (err: any) {
        logger.warn(`[ToolHooks] Go post-hook call failed, evaluating local rules: ${err.message}`)
      }
    }

    // 2. Deterministic local evaluation
    return this.evaluateLocalPostTool(runId, action, result)
  }

  // ─────────────────────────────────────────────────────────────────────────
  // Local Deterministic Rules
  // ─────────────────────────────────────────────────────────────────────────

  private evaluateLocalPreTool(runId: string, action: any): HookResult {
    const records: any[] = []

    // Hook 1: Secrets Prevention on file_write
    if (action.toolType === 'file_write' && action.fileContent) {
      const lines = action.fileContent.split('\n')
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i].trim()
        if (!line || line.startsWith('//') || line.startsWith('#')) continue

        for (const pat of SECRET_PATTERNS) {
          const match = line.match(pat)
          if (match) {
            const loc = match[0]
            if (isSafeString(line) || isSafeString(loc)) continue

            const masked = loc.length > 8 ? `${loc.slice(0, 4)}...${loc.slice(-4)}` : '****'
            const reason = `Blocked write to '${path.basename(action.filePath || 'file')}': Suspected secret detected at line ${i + 1} (${masked})`
            const remediation = 'Store sensitive secrets in environment variables or a secure vault. Never embed secrets directly in source files.'

            const res: HookResult = {
              passed: false,
              decision: 'block',
              reason,
              remediation,
              warnings: [],
              records: [{
                hookName: 'secrets_prevention',
                stage: 'pre_tool',
                decision: 'block',
                reason,
              }],
            }
            this.logLocalTrigger(runId, 'pre_tool', 'secrets_prevention', 'block', reason, remediation)
            return res
          }
        }
      }
    }

    // Hook 2: Destructive Command Floor on shell_command
    if (action.toolType === 'shell_command' && action.command) {
      const cmd = action.command.trim()
      for (const pat of DESTRUCTIVE_PATTERNS) {
        const match = cmd.match(pat)
        if (match) {
          const reason = `Mandatory approval required: Shell command matches destructive pattern '${match[0]}'. Autonomy floor enforced.`
          const remediation = 'Confirm explicit user authorization before executing potentially destructive terminal operations.'

          const res: HookResult = {
            passed: false,
            decision: 'require_approval',
            reason,
            remediation,
            warnings: [],
            records: [{
              hookName: 'destructive_command_floor',
              stage: 'pre_tool',
              decision: 'require_approval',
              reason,
            }],
          }
          this.logLocalTrigger(runId, 'pre_tool', 'destructive_command_floor', 'require_approval', reason, remediation)
          return res
        }
      }
    }

    return {
      passed: true,
      decision: 'allow',
      warnings: [],
      records: [{
        hookName: action.toolType === 'file_write' ? 'secrets_prevention' : 'destructive_command_floor',
        stage: 'pre_tool',
        decision: 'allow',
        reason: 'Action passed deterministic pre-tool checks',
      }],
    }
  }

  private evaluateLocalPostTool(runId: string, action: any, result: any): HookResult {
    const warnings: string[] = []
    let modifiedContent = action.fileContent

    if (action.toolType === 'file_write' && action.fileContent) {
      const content = action.fileContent
      const ext = path.extname(action.filePath || '').toLowerCase()

      // 1. JSON syntax invariant
      if (ext === '.json') {
        try {
          JSON.parse(content)
        } catch (e: any) {
          warnings.push(`Invalid JSON syntax in '${path.basename(action.filePath || '')}': ${e.message}`)
        }
      }

      // 2. Bracket balance validation
      if (['.ts', '.tsx', '.js', '.jsx', '.py', '.go'].includes(ext)) {
        const balance = this.checkBracketBalance(content)
        if (!balance.ok) {
          warnings.push(`Syntax warning in '${path.basename(action.filePath || '')}': Unbalanced bracket '${balance.token}' detected`)
        }
      }

      // 3. Normalization: clean trailing whitespace
      const lines = content.split('\n').map((l: string) => l.trimEnd())
      let cleaned = lines.join('\n')
      if (!cleaned.endsWith('\n')) cleaned += '\n'
      modifiedContent = cleaned
    }

    const decision: HookDecision = warnings.length > 0 ? 'warn' : 'allow'
    const reason = warnings.length > 0 ? warnings.join('; ') : 'Code passed deterministic linter/formatter'

    this.logLocalTrigger(runId, 'post_tool', 'code_linter_formatter', decision, reason)

    return {
      passed: true,
      decision,
      warnings,
      modifiedContent,
      records: [{
        hookName: 'code_linter_formatter',
        stage: 'post_tool',
        decision,
        reason,
      }],
    }
  }

  private checkBracketBalance(code: string): { ok: boolean; token?: string } {
    const stack: string[] = []
    const pairs: Record<string, string> = { ')': '(', '}': '{', ']': '[' }
    let inStr: string | null = null
    let escaped = false

    for (const ch of code) {
      if (escaped) { escaped = false; continue }
      if (ch === '\\') { escaped = true; continue }

      if (['"', "'", '`'].includes(ch)) {
        if (inStr === ch) inStr = null
        else if (!inStr) inStr = ch
        continue
      }
      if (inStr) continue

      if (['(', '{', '['].includes(ch)) {
        stack.push(ch)
      } else if ([')', '}', ']'].includes(ch)) {
        const expected = pairs[ch]
        if (stack.length === 0 || stack[stack.length - 1] !== expected) {
          return { ok: false, token: ch }
        }
        stack.pop()
      }
    }
    return { ok: stack.length === 0, token: stack[stack.length - 1] }
  }

  // ─────────────────────────────────────────────────────────────────────────
  // Observability Integration (Prompt 22)
  // ─────────────────────────────────────────────────────────────────────────

  private logToObservability(runId: string, stage: string, response: HookPipelineResponse): void {
    for (const rec of response.result?.trigger_records || []) {
      this.logLocalTrigger(runId, stage, rec.hook_name, rec.decision as HookDecision, rec.reason, rec.remediation)
    }
  }

  private logLocalTrigger(
    runId: string,
    stage: string,
    hookName: string,
    decision: HookDecision,
    reason: string,
    remediation?: string
  ): void {
    const level = decision === 'block' || decision === 'require_approval' ? 'error' : decision === 'warn' ? 'warn' : 'info'

    observabilityService.recordLog({
      runId,
      level,
      message: `[Hook:${stage}:${hookName}] ${decision.toUpperCase()} → ${reason}`,
      metadata: {
        hook_name: hookName,
        stage,
        decision,
        remediation,
      },
    })

    if (decision === 'block' || decision === 'require_approval') {
      const severity: FindingSeverity = decision === 'block' ? 'critical' : 'high'
      observabilityService.addFinding({
        runId,
        type: 'security_scan' as any,
        severity,
        message: `Security Hook '${hookName}' ${decision}: ${reason}`,
        details: {
          hookName,
          stage,
          decision,
          remediation,
        },
        actionTaken: 'circuit_trip',
      })
    }
  }
}

export const toolHooksService = new ToolHooksService()
