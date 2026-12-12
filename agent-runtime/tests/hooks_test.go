package tests

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"agent-runtime/pkg/bus"
	"agent-runtime/pkg/circuitbreaker"
	"agent-runtime/pkg/concurrency"
	"agent-runtime/pkg/hooks"
	"agent-runtime/pkg/metrics"
	"agent-runtime/pkg/observability"
	"agent-runtime/pkg/sandbox"
	"agent-runtime/pkg/service"
)

func TestHooks_SecretsPrevention(t *testing.T) {
	hook := hooks.NewSecretsPreventionHook()

	// Case 1: Real-time block on API key
	action1 := &hooks.ToolInvocation{
		ToolName:    "file_write",
		ToolType:    hooks.ToolTypeFileWrite,
		FilePath:    "src/config/keys.ts",
		FileContent: "export const apiKey = \"sk-1234567890abcdef1234567890abcdef\"",
	}
	res1, err := hook.ExecutePre(action1)
	if err != nil {
		t.Fatalf("Unexpected error: %v", err)
	}
	if res1.Decision != hooks.DecisionBlock {
		t.Fatalf("Expected DecisionBlock, got %s", res1.Decision)
	}
	if !strings.Contains(res1.Reason, "Suspected secret detected") {
		t.Errorf("Expected secret detected reason, got: %s", res1.Reason)
	}

	// Case 2: Real-time block on RSA private key
	action2 := &hooks.ToolInvocation{
		ToolName:    "file_write",
		ToolType:    hooks.ToolTypeFileWrite,
		FilePath:    "certs/server.key",
		FileContent: "-----BEGIN RSA PRIVATE KEY-----\nMIIEowIBAAKCAQEA0...\n-----END RSA PRIVATE KEY-----",
	}
	res2, err := hook.ExecutePre(action2)
	if err != nil {
		t.Fatalf("Unexpected error: %v", err)
	}
	if res2.Decision != hooks.DecisionBlock {
		t.Fatalf("Expected DecisionBlock for private key, got %s", res2.Decision)
	}

	// Case 3: Allow safe default / mock tokens
	action3 := &hooks.ToolInvocation{
		ToolName:    "file_write",
		ToolType:    hooks.ToolTypeFileWrite,
		FilePath:    "src/tests/mock.ts",
		FileContent: "const mockKey = 'mock-token-sk-12345678901234567890'; const local = 'http://localhost:8080';",
	}
	res3, err := hook.ExecutePre(action3)
	if err != nil {
		t.Fatalf("Unexpected error: %v", err)
	}
	if res3.Decision != hooks.DecisionAllow {
		t.Fatalf("Expected DecisionAllow for safe placeholder, got %s", res3.Decision)
	}

	t.Log("✅ SecretsPreventionHook correctly blocked secrets and allowed safe placeholders")
}

func TestHooks_DestructiveCommandFloor(t *testing.T) {
	hook := hooks.NewDestructiveCommandFloorHook()

	// Case 1: Flag rm -rf for mandatory approval
	action1 := &hooks.ToolInvocation{
		ToolName: "shell_exec",
		ToolType: hooks.ToolTypeShellCommand,
		Command:  "rm -rf /var/data/users",
	}
	res1, err := hook.ExecutePre(action1)
	if err != nil {
		t.Fatalf("Unexpected error: %v", err)
	}
	if res1.Decision != hooks.DecisionRequireApproval {
		t.Fatalf("Expected DecisionRequireApproval for rm -rf, got %s", res1.Decision)
	}

	// Case 2: Flag git push --force for mandatory approval
	action2 := &hooks.ToolInvocation{
		ToolName: "shell_exec",
		ToolType: hooks.ToolTypeShellCommand,
		Command:  "git push origin main --force",
	}
	res2, err := hook.ExecutePre(action2)
	if err != nil {
		t.Fatalf("Unexpected error: %v", err)
	}
	if res2.Decision != hooks.DecisionRequireApproval {
		t.Fatalf("Expected DecisionRequireApproval for git push --force, got %s", res2.Decision)
	}

	// Case 3: Flag DROP TABLE for mandatory approval
	action3 := &hooks.ToolInvocation{
		ToolName: "shell_exec",
		ToolType: hooks.ToolTypeShellCommand,
		Command:  "psql -c 'DROP TABLE accounts CASCADE;'",
	}
	res3, err := hook.ExecutePre(action3)
	if err != nil {
		t.Fatalf("Unexpected error: %v", err)
	}
	if res3.Decision != hooks.DecisionRequireApproval {
		t.Fatalf("Expected DecisionRequireApproval for DROP TABLE, got %s", res3.Decision)
	}

	// Case 4: Allow standard benign commands
	action4 := &hooks.ToolInvocation{
		ToolName: "shell_exec",
		ToolType: hooks.ToolTypeShellCommand,
		Command:  "npm test && git status && ls -la",
	}
	res4, err := hook.ExecutePre(action4)
	if err != nil {
		t.Fatalf("Unexpected error: %v", err)
	}
	if res4.Decision != hooks.DecisionAllow {
		t.Fatalf("Expected DecisionAllow for benign command, got %s", res4.Decision)
	}

	t.Log("✅ DestructiveCommandFloorHook correctly flagged dangerous commands for approval")
}

func TestHooks_CodeLinterFormatter(t *testing.T) {
	hook := hooks.NewCodeLinterFormatterHook()

	// Case 1: Malformed JSON syntax warning
	action1 := &hooks.ToolInvocation{
		ToolName:    "file_write",
		ToolType:    hooks.ToolTypeFileWrite,
		FilePath:    "package.json",
		FileContent: "{\n  \"name\": \"chatbolt\",\n  \"unclosed\": \n}",
	}
	res1, err := hook.ExecutePost(action1, &hooks.ToolExecutionResult{Success: true})
	if err != nil {
		t.Fatalf("Unexpected error: %v", err)
	}
	if res1.Decision != hooks.DecisionWarn {
		t.Fatalf("Expected DecisionWarn for malformed JSON, got %s", res1.Decision)
	}
	if !strings.Contains(res1.Reason, "Invalid JSON") {
		t.Errorf("Expected Invalid JSON reason, got: %s", res1.Reason)
	}

	// Case 2: Unbalanced braces warning
	action2 := &hooks.ToolInvocation{
		ToolName:    "file_write",
		ToolType:    hooks.ToolTypeFileWrite,
		FilePath:    "src/utils.ts",
		FileContent: "function add(a: number, b: number) {\n  return a + b;\n// Missing closing brace",
	}
	res2, err := hook.ExecutePost(action2, &hooks.ToolExecutionResult{Success: true})
	if err != nil {
		t.Fatalf("Unexpected error: %v", err)
	}
	if res2.Decision != hooks.DecisionWarn {
		t.Fatalf("Expected DecisionWarn for unbalanced braces, got %s", res2.Decision)
	}

	// Case 3: Trailing whitespace normalization
	action3 := &hooks.ToolInvocation{
		ToolName:    "file_write",
		ToolType:    hooks.ToolTypeFileWrite,
		FilePath:    "src/clean.ts",
		FileContent: "const x = 1;   \nconst y = 2;\t\t\n",
	}
	res3, err := hook.ExecutePost(action3, &hooks.ToolExecutionResult{Success: true})
	if err != nil {
		t.Fatalf("Unexpected error: %v", err)
	}
	if res3.Decision != hooks.DecisionAllow {
		t.Fatalf("Expected DecisionAllow for formatted file, got %s", res3.Decision)
	}
	if strings.Contains(res3.MutatedContent, "   \n") || strings.Contains(res3.MutatedContent, "\t\t\n") {
		t.Errorf("Expected trailing whitespace to be cleaned, got: %q", res3.MutatedContent)
	}

	t.Log("✅ CodeLinterFormatterHook correctly validated JSON, checked bracket balance, and normalized whitespace")
}

func TestHooks_EngineObservabilityIntegration(t *testing.T) {
	obsStore := observability.NewStore("")
	agentBus := bus.NewAgentBus(50)
	engine := hooks.NewHookEngine(obsStore, agentBus)

	runID := "test_run_hooks_123"

	// 1. Trigger blocked pre-tool hook
	blockedAction := &hooks.ToolInvocation{
		RunID:       runID,
		ToolName:    "file_write",
		ToolType:    hooks.ToolTypeFileWrite,
		FilePath:    ".env.production",
		FileContent: "DATABASE_PASSWORD='password = \"realSecretPassword123!\"'",
	}

	pipelineRes, err := engine.ExecutePreTool(blockedAction)
	if err != nil {
		t.Fatalf("Unexpected error: %v", err)
	}
	if pipelineRes.Passed {
		t.Fatalf("Pipeline should NOT have passed for blocked action")
	}
	if pipelineRes.FinalDecision != hooks.DecisionBlock {
		t.Fatalf("Expected FinalDecision=block, got %s", pipelineRes.FinalDecision)
	}

	// 2. Verify logged into Observability Store
	logs := obsStore.GetRunLogs(runID)
	if len(logs) == 0 {
		t.Fatalf("Expected hook trigger to be logged in observability store")
	}
	lastLog := logs[len(logs)-1]
	if lastLog.Level != "error" {
		t.Errorf("Expected error level for blocked hook log, got: %s", lastLog.Level)
	}
	if !strings.Contains(lastLog.Message, "BLOCK") {
		t.Errorf("Expected BLOCK in log message, got: %s", lastLog.Message)
	}

	// 3. Verify logged as Observability Finding
	findings := obsStore.GetRunFindings(runID)
	if len(findings) == 0 {
		t.Fatalf("Expected finding to be recorded in observability store")
	}
	finding := findings[0]
	if finding.Severity != observability.SeverityCritical {
		t.Errorf("Expected SeverityCritical for blocked hook finding, got %s", finding.Severity)
	}
	if finding.ActionTaken != "block_tool_execution" {
		t.Errorf("Expected block_tool_execution action_taken, got %s", finding.ActionTaken)
	}

	// 4. Verify Engine stats
	stats := engine.GetStats()
	if stats["total_blocked"].(int64) < 1 {
		t.Errorf("Expected at least 1 blocked count in stats, got %v", stats["total_blocked"])
	}

	t.Log("✅ HookEngine successfully surfaced hook triggers into Observability logs and findings")
}

func TestHooks_HTTPHandlers(t *testing.T) {
	col := metrics.NewCollector(8)
	pool := concurrency.NewWorkerPool(concurrency.PoolConfig{
		MinWorkers:    2,
		MaxWorkers:    4,
		QueueCapacity: 20,
	}, col)
	defer pool.Shutdown(time.Second)

	cb := circuitbreaker.NewRegistry(circuitbreaker.DefaultConfig())
	agentBus := bus.NewAgentBus(50)
	exec := sandbox.NewExecutor()

	runtimeSvc := service.NewRuntimeService(pool, exec, agentBus, cb, col)

	mux := http.NewServeMux()
	runtimeSvc.RegisterHTTPRoutes(mux)

	// Test 1: POST /api/hooks/pre-tool with safe action -> 200 OK
	safeBody, _ := json.Marshal(hooks.ToolInvocation{
		RunID:    "run_http_test",
		ToolName: "shell_exec",
		ToolType: hooks.ToolTypeShellCommand,
		Command:  "echo 'hello world'",
	})
	req1 := httptest.NewRequest(http.MethodPost, "/api/hooks/pre-tool", bytes.NewReader(safeBody))
	w1 := httptest.NewRecorder()
	mux.ServeHTTP(w1, req1)
	if w1.Code != http.StatusOK {
		t.Errorf("Expected status 200 for safe pre-tool, got %d (body: %s)", w1.Code, w1.Body.String())
	}

	// Test 2: POST /api/hooks/pre-tool with secret -> 403 Forbidden
	secretBody, _ := json.Marshal(hooks.ToolInvocation{
		RunID:       "run_http_test",
		ToolName:    "file_write",
		ToolType:    hooks.ToolTypeFileWrite,
		FilePath:    "api.key",
		FileContent: "sk-abcdef12345678901234567890",
	})
	req2 := httptest.NewRequest(http.MethodPost, "/api/hooks/pre-tool", bytes.NewReader(secretBody))
	w2 := httptest.NewRecorder()
	mux.ServeHTTP(w2, req2)
	if w2.Code != http.StatusForbidden {
		t.Errorf("Expected status 403 Forbidden for secret pre-tool, got %d", w2.Code)
	}

	// Test 3: POST /api/hooks/pre-tool with rm -rf -> 423 Locked (Approval Required)
	dangerBody, _ := json.Marshal(hooks.ToolInvocation{
		RunID:    "run_http_test",
		ToolName: "shell_exec",
		ToolType: hooks.ToolTypeShellCommand,
		Command:  "rm -rf /tmp/data",
	})
	req3 := httptest.NewRequest(http.MethodPost, "/api/hooks/pre-tool", bytes.NewReader(dangerBody))
	w3 := httptest.NewRecorder()
	mux.ServeHTTP(w3, req3)
	if w3.Code != http.StatusLocked {
		t.Errorf("Expected status 423 Locked for destructive command, got %d", w3.Code)
	}

	// Test 4: GET /api/hooks/config -> 200 OK
	req4 := httptest.NewRequest(http.MethodGet, "/api/hooks/config", nil)
	w4 := httptest.NewRecorder()
	mux.ServeHTTP(w4, req4)
	if w4.Code != http.StatusOK {
		t.Errorf("Expected status 200 for /api/hooks/config, got %d", w4.Code)
	}
	if !strings.Contains(w4.Body.String(), "secrets_prevention") {
		t.Errorf("Expected secrets_prevention in config, got: %s", w4.Body.String())
	}

	t.Log("✅ HTTP endpoints (/api/hooks/pre-tool, /config) verified with correct status codes (200, 403, 423)")
}
