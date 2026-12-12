package hooks

import (
	"time"
)

// ToolType categorizes the agent tool action
type ToolType string

const (
	ToolTypeFileWrite    ToolType = "file_write"    // write, edit, patch file
	ToolTypeShellCommand ToolType = "shell_command" // terminal, bash, exec, sandbox
	ToolTypeAPICall      ToolType = "api_call"      // outbound HTTP / API requests
)

// HookDecision represents the deterministic policy outcome
type HookDecision string

const (
	DecisionAllow           HookDecision = "allow"
	DecisionWarn            HookDecision = "warn"
	DecisionBlock           HookDecision = "block"
	DecisionRequireApproval HookDecision = "require_approval"
)

// HookStage represents when the hook executes
type HookStage string

const (
	StagePreTool  HookStage = "pre_tool"
	StagePostTool HookStage = "post_tool"
)

// ToolInvocation encapsulates the proposed tool call before execution
type ToolInvocation struct {
	InvocationID string                 `json:"invocation_id"`
	RunID        string                 `json:"run_id"`
	TenantID     string                 `json:"tenant_id,omitempty"`
	AgentID      string                 `json:"agent_id,omitempty"`
	AgentRole    string                 `json:"agent_role,omitempty"`
	ToolName     string                 `json:"tool_name"`
	ToolType     ToolType               `json:"tool_type"`
	FilePath     string                 `json:"file_path,omitempty"`
	FileContent  string                 `json:"file_content,omitempty"`
	Command      string                 `json:"command,omitempty"`
	URL          string                 `json:"url,omitempty"`
	Method       string                 `json:"method,omitempty"`
	Headers      map[string]string      `json:"headers,omitempty"`
	Body         string                 `json:"body,omitempty"`
	Metadata     map[string]interface{} `json:"metadata,omitempty"`
}

// ToolExecutionResult represents the output of a tool execution
type ToolExecutionResult struct {
	Success        bool     `json:"success"`
	ExitCode       int      `json:"exit_code"`
	Stdout         string   `json:"stdout"`
	Stderr         string   `json:"stderr"`
	Output         string   `json:"output"`
	ModifiedFiles  []string `json:"modified_files,omitempty"`
	DurationMs     int64    `json:"duration_ms"`
}

// HookDecisionResult is returned by individual hooks
type HookDecisionResult struct {
	Decision       HookDecision           `json:"decision"`
	HookName       string                 `json:"hook_name"`
	Reason         string                 `json:"reason"`
	Remediation    string                 `json:"remediation,omitempty"`
	Details        map[string]interface{} `json:"details,omitempty"`
	MutatedContent string                 `json:"mutated_content,omitempty"` // For formatting/linter fixes
}

// HookTriggerRecord represents a logged hook invocation for observability
type HookTriggerRecord struct {
	ID           string                 `json:"id"`
	RunID        string                 `json:"run_id"`
	TenantID     string                 `json:"tenant_id,omitempty"`
	AgentID      string                 `json:"agent_id,omitempty"`
	AgentRole    string                 `json:"agent_role,omitempty"`
	HookName     string                 `json:"hook_name"`
	Stage        HookStage              `json:"stage"`
	ToolType     ToolType               `json:"tool_type"`
	ToolName     string                 `json:"tool_name"`
	Decision     HookDecision           `json:"decision"`
	Reason       string                 `json:"reason"`
	Remediation  string                 `json:"remediation,omitempty"`
	Details      map[string]interface{} `json:"details,omitempty"`
	Timestamp    time.Time              `json:"timestamp"`
	DurationMs   int64                  `json:"duration_ms"`
}

// PreToolHook is executed BEFORE a tool runs. Can allow, warn, block, or require approval.
type PreToolHook interface {
	Name() string
	Description() string
	AppliesTo(toolType ToolType) bool
	ExecutePre(action *ToolInvocation) (*HookDecisionResult, error)
}

// PostToolHook is executed AFTER a tool completes. Can inspect output, warn, or auto-format.
type PostToolHook interface {
	Name() string
	Description() string
	AppliesTo(toolType ToolType) bool
	ExecutePost(action *ToolInvocation, res *ToolExecutionResult) (*HookDecisionResult, error)
}

// HookPipelineResult summarizes execution across all registered hooks
type HookPipelineResult struct {
	Passed          bool                  `json:"passed"`
	FinalDecision   HookDecision          `json:"final_decision"`
	TriggerRecords  []HookTriggerRecord   `json:"trigger_records"`
	BlockReason     string                `json:"block_reason,omitempty"`
	Remediation     string                `json:"remediation,omitempty"`
	Warnings        []string              `json:"warnings,omitempty"`
	ModifiedContent string                `json:"modified_content,omitempty"`
}

