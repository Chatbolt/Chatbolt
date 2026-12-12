package hooks

import (
	"encoding/json"
	"fmt"
	"sync"
	"time"
	"strings"

	"agent-runtime/pkg/bus"
	"agent-runtime/pkg/observability"
)

// HookEngine manages pre-tool and post-tool hook pipelines with deterministic execution
// and seamless integration with the observability system.
type HookEngine struct {
	mu          sync.RWMutex
	preHooks    []PreToolHook
	postHooks   []PostToolHook
	obsStore    *observability.Store
	agentBus    *bus.AgentBus
	history     []HookTriggerRecord
	maxHistory  int
	blockCount  int64
	warnCount   int64
	allowCount  int64
}

// NewHookEngine initializes a hook engine with built-in default hooks
func NewHookEngine(obsStore *observability.Store, agentBus *bus.AgentBus) *HookEngine {
	engine := &HookEngine{
		preHooks:   make([]PreToolHook, 0, 8),
		postHooks:  make([]PostToolHook, 0, 8),
		obsStore:   obsStore,
		agentBus:   agentBus,
		history:    make([]HookTriggerRecord, 0, 500),
		maxHistory: 500,
	}

	// Register high-value default starter set
	engine.RegisterPreHook(NewSecretsPreventionHook())
	engine.RegisterPreHook(NewDestructiveCommandFloorHook())
	engine.RegisterPostHook(NewCodeLinterFormatterHook())

	return engine
}

// RegisterPreHook adds a hook to the pre-tool pipeline
func (e *HookEngine) RegisterPreHook(hook PreToolHook) {
	e.mu.Lock()
	defer e.mu.Unlock()
	e.preHooks = append(e.preHooks, hook)
}

// RegisterPostHook adds a hook to the post-tool pipeline
func (e *HookEngine) RegisterPostHook(hook PostToolHook) {
	e.mu.Lock()
	defer e.mu.Unlock()
	e.postHooks = append(e.postHooks, hook)
}

// ExecutePreTool runs all registered pre-tool hooks against a proposed action.
// If any hook blocks, execution halts immediately and returns DecisionBlock.
// If any hook requires approval, returns DecisionRequireApproval.
func (e *HookEngine) ExecutePreTool(action *ToolInvocation) (*HookPipelineResult, error) {
	e.mu.RLock()
	hooks := append([]PreToolHook(nil), e.preHooks...)
	e.mu.RUnlock()

	result := &HookPipelineResult{
		Passed:         true,
		FinalDecision:  DecisionAllow,
		TriggerRecords: make([]HookTriggerRecord, 0, len(hooks)),
		Warnings:       make([]string, 0),
	}

	for _, hook := range hooks {
		if !hook.AppliesTo(action.ToolType) {
			continue
		}

		start := time.Now()
		decisionRes, err := hook.ExecutePre(action)
		durationMs := time.Since(start).Milliseconds()

		if err != nil {
			decisionRes = &HookDecisionResult{
				Decision: DecisionBlock,
				HookName: hook.Name(),
				Reason:   fmt.Sprintf("Hook execution error: %v", err),
			}
		}

		record := HookTriggerRecord{
			ID:          fmt.Sprintf("hook_trig_%d", time.Now().UnixNano()),
			RunID:       action.RunID,
			TenantID:    action.TenantID,
			AgentID:     action.AgentID,
			AgentRole:   action.AgentRole,
			HookName:    hook.Name(),
			Stage:       StagePreTool,
			ToolType:    action.ToolType,
			ToolName:    action.ToolName,
			Decision:    decisionRes.Decision,
			Reason:      decisionRes.Reason,
			Remediation: decisionRes.Remediation,
			Details:     decisionRes.Details,
			Timestamp:   time.Now(),
			DurationMs:  durationMs,
		}

		e.recordTrigger(record)
		result.TriggerRecords = append(result.TriggerRecords, record)

		switch decisionRes.Decision {
		case DecisionBlock:
			result.Passed = false
			result.FinalDecision = DecisionBlock
			result.BlockReason = decisionRes.Reason
			result.Remediation = decisionRes.Remediation
			return result, nil // Fast exit on block

		case DecisionRequireApproval:
			result.Passed = false
			result.FinalDecision = DecisionRequireApproval
			result.BlockReason = decisionRes.Reason
			result.Remediation = decisionRes.Remediation
			// Continue to record other triggers, but mark requires approval

		case DecisionWarn:
			if result.FinalDecision == DecisionAllow {
				result.FinalDecision = DecisionWarn
			}
			result.Warnings = append(result.Warnings, decisionRes.Reason)

		case DecisionAllow:
			// continue
		}
	}

	return result, nil
}

// ExecutePostTool runs all registered post-tool hooks against a completed tool execution
func (e *HookEngine) ExecutePostTool(action *ToolInvocation, res *ToolExecutionResult) (*HookPipelineResult, error) {
	e.mu.RLock()
	hooks := append([]PostToolHook(nil), e.postHooks...)
	e.mu.RUnlock()

	result := &HookPipelineResult{
		Passed:          true,
		FinalDecision:   DecisionAllow,
		TriggerRecords:  make([]HookTriggerRecord, 0, len(hooks)),
		Warnings:        make([]string, 0),
		ModifiedContent: action.FileContent,
	}

	for _, hook := range hooks {
		if !hook.AppliesTo(action.ToolType) {
			continue
		}

		start := time.Now()
		decisionRes, err := hook.ExecutePost(action, res)
		durationMs := time.Since(start).Milliseconds()

		if err != nil {
			decisionRes = &HookDecisionResult{
				Decision: DecisionWarn,
				HookName: hook.Name(),
				Reason:   fmt.Sprintf("Post-tool hook execution error: %v", err),
			}
		}

		record := HookTriggerRecord{
			ID:          fmt.Sprintf("hook_trig_%d", time.Now().UnixNano()),
			RunID:       action.RunID,
			TenantID:    action.TenantID,
			AgentID:     action.AgentID,
			AgentRole:   action.AgentRole,
			HookName:    hook.Name(),
			Stage:       StagePostTool,
			ToolType:    action.ToolType,
			ToolName:    action.ToolName,
			Decision:    decisionRes.Decision,
			Reason:      decisionRes.Reason,
			Remediation: decisionRes.Remediation,
			Details:     decisionRes.Details,
			Timestamp:   time.Now(),
			DurationMs:  durationMs,
		}

		e.recordTrigger(record)
		result.TriggerRecords = append(result.TriggerRecords, record)

		if decisionRes.MutatedContent != "" {
			result.ModifiedContent = decisionRes.MutatedContent
			action.FileContent = decisionRes.MutatedContent
		}

		switch decisionRes.Decision {
		case DecisionWarn:
			if result.FinalDecision == DecisionAllow {
				result.FinalDecision = DecisionWarn
			}
			result.Warnings = append(result.Warnings, decisionRes.Reason)
		}
	}

	return result, nil
}

// recordTrigger persists trigger history and logs to observability & bus
func (e *HookEngine) recordTrigger(rec HookTriggerRecord) {
	e.mu.Lock()
	e.history = append(e.history, rec)
	if len(e.history) > e.maxHistory {
		e.history = e.history[1:]
	}

	switch rec.Decision {
	case DecisionBlock:
		e.blockCount++
	case DecisionRequireApproval:
		e.blockCount++
	case DecisionWarn:
		e.warnCount++
	case DecisionAllow:
		e.allowCount++
	}
	e.mu.Unlock()

	// 1. Log to Observability Store
	if e.obsStore != nil {
		logLevel := "info"
		if rec.Decision == DecisionWarn {
			logLevel = "warn"
		} else if rec.Decision == DecisionBlock || rec.Decision == DecisionRequireApproval {
			logLevel = "error"
		}

		e.obsStore.SaveLog(observability.Log{
			ID:        rec.ID,
			RunID:     rec.RunID,
			Timestamp: rec.Timestamp,
			Level:     logLevel,
			Message:   fmt.Sprintf("[Hook:%s:%s] %s → %s", rec.Stage, rec.HookName, strings.ToUpper(string(rec.Decision)), rec.Reason),
			Metadata: map[string]interface{}{
				"hook_name":   rec.HookName,
				"hook_stage":  rec.Stage,
				"tool_type":   rec.ToolType,
				"tool_name":   rec.ToolName,
				"decision":    rec.Decision,
				"remediation": rec.Remediation,
				"details":     rec.Details,
			},
		})

		// For block or require_approval, also surface as an Observability Finding
		if rec.Decision == DecisionBlock || rec.Decision == DecisionRequireApproval {
			severity := observability.SeverityHigh
			if rec.Decision == DecisionBlock {
				severity = observability.SeverityCritical
			}

			e.obsStore.SaveFinding(observability.Finding{
				ID:       fmt.Sprintf("find_hook_%d", time.Now().UnixNano()),
				RunID:    rec.RunID,
				Type:     observability.FindingType(fmt.Sprintf("hook_%s", rec.Decision)),
				Severity: severity,
				Message:  fmt.Sprintf("Security Hook '%s' %s action: %s", rec.HookName, rec.Decision, rec.Reason),
				Details: map[string]interface{}{
					"hook_name":   rec.HookName,
					"tool_type":   rec.ToolType,
					"tool_name":   rec.ToolName,
					"decision":    rec.Decision,
					"remediation": rec.Remediation,
				},
				ActionTaken: "block_tool_execution",
				CreatedAt:   time.Now(),
			})
		}
	}

	// 2. Publish to AgentBus
	if e.agentBus != nil {
		payloadBytes, _ := json.Marshal(rec)
		_, _ = e.agentBus.Publish(&bus.Message{
			TargetTopic:   "hooks:event",
			RunID:         rec.RunID,
			SenderAgentID: rec.AgentID,
			EventType:     fmt.Sprintf("hook_%s", rec.Decision),
			PayloadJSON:   string(payloadBytes),
			TimestampMs:   rec.Timestamp.UnixMilli(),
		})
	}
}

// GetTriggerHistory returns recorded hook triggers
func (e *HookEngine) GetTriggerHistory(limit int) []HookTriggerRecord {
	e.mu.RLock()
	defer e.mu.RUnlock()

	n := len(e.history)
	if limit <= 0 || limit > n {
		limit = n
	}

	result := make([]HookTriggerRecord, limit)
	copy(result, e.history[n-limit:])
	return result
}

// GetStats returns counts of decisions made
func (e *HookEngine) GetStats() map[string]interface{} {
	e.mu.RLock()
	defer e.mu.RUnlock()

	preNames := make([]string, len(e.preHooks))
	for i, h := range e.preHooks {
		preNames[i] = h.Name()
	}

	postNames := make([]string, len(e.postHooks))
	for i, h := range e.postHooks {
		postNames[i] = h.Name()
	}

	return map[string]interface{}{
		"pre_hooks":      preNames,
		"post_hooks":     postNames,
		"total_blocked":  e.blockCount,
		"total_warnings": e.warnCount,
		"total_allowed":  e.allowCount,
		"history_size":   len(e.history),
	}
}
