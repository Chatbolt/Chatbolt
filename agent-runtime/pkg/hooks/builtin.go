package hooks

import (
	"encoding/json"
	"fmt"
	"path/filepath"
	"regexp"
	"strings"
)

// ============================================================================
// 1. Secrets Prevention Hook (Pre-Tool on file_write)
// ============================================================================

// SecretsPreventionHook inspects proposed file content for hardcoded secrets
// in real-time, blocking the write before it hits the filesystem.
type SecretsPreventionHook struct {
	patterns     []*regexp.Regexp
	safeDefaults []string
}

func NewSecretsPreventionHook() *SecretsPreventionHook {
	return &SecretsPreventionHook{
		patterns: []*regexp.Regexp{
			// Standard API token signatures
			regexp.MustCompile(`sk-[a-zA-Z0-9]{20,}`),
			regexp.MustCompile(`ghp_[a-zA-Z0-9]{36}`),
			regexp.MustCompile(`gho_[a-zA-Z0-9]{36}`),
			regexp.MustCompile(`glpat-[a-zA-Z0-9-_]{20,}`),
			regexp.MustCompile(`xoxb-[a-zA-Z0-9-]{24,}`),
			regexp.MustCompile(`hf_[a-zA-Z0-9]{34,}`),
			regexp.MustCompile(`(?i)-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----`),
			// High-confidence password / secret assignment patterns
			regexp.MustCompile(`(?i)(?:password|passwd|pwd)\s*=\s*['"][^'"]{8,}['"]`),
			regexp.MustCompile(`(?i)(?:client_secret|api_secret|secret_key)\s*=\s*['"][^'"]{12,}['"]`),
		},
		safeDefaults: []string{
			"mock", "test", "dummy", "placeholder", "changeme", "example",
			"localhost", "127.0.0.1", "TODO", "your-", "xxx", "fake-",
		},
	}
}

func (h *SecretsPreventionHook) Name() string {
	return "secrets_prevention"
}

func (h *SecretsPreventionHook) Description() string {
	return "Blocks file writes containing hardcoded secrets, private keys, or API credentials in real-time."
}

func (h *SecretsPreventionHook) AppliesTo(toolType ToolType) bool {
	return toolType == ToolTypeFileWrite
}

func (h *SecretsPreventionHook) isSafe(val string) bool {
	lower := strings.ToLower(val)
	for _, safe := range h.safeDefaults {
		if strings.Contains(lower, safe) {
			return true
		}
	}
	return false
}

func (h *SecretsPreventionHook) ExecutePre(action *ToolInvocation) (*HookDecisionResult, error) {
	content := action.FileContent
	if content == "" {
		return &HookDecisionResult{
			Decision: DecisionAllow,
			HookName: h.Name(),
			Reason:   "No file content to inspect",
		}, nil
	}

	lines := strings.Split(content, "\n")
	for lineNum, line := range lines {
		trimmed := strings.TrimSpace(line)
		if trimmed == "" || strings.HasPrefix(trimmed, "//") || strings.HasPrefix(trimmed, "#") {
			continue
		}

		for _, pat := range h.patterns {
			loc := pat.FindString(line)
			if loc != "" {
				if h.isSafe(line) || h.isSafe(loc) {
					continue
				}

				redacted := loc
				if len(redacted) > 8 {
					redacted = redacted[:4] + "..." + redacted[len(redacted)-4:]
				}

				return &HookDecisionResult{
					Decision: DecisionBlock,
					HookName: h.Name(),
					Reason: fmt.Sprintf(
						"Blocked write to '%s': Suspected secret detected at line %d (pattern: %s)",
						filepath.Base(action.FilePath), lineNum+1, redacted,
					),
					Remediation: "Store sensitive secrets in environment variables or a secure vault. Never embed secrets directly in source files.",
					Details: map[string]interface{}{
						"line_number": lineNum + 1,
						"file_path":   action.FilePath,
						"pattern":     pat.String(),
					},
				}, nil
			}
		}
	}

	return &HookDecisionResult{
		Decision: DecisionAllow,
		HookName: h.Name(),
		Reason:   "Content scanned: No secret patterns detected",
	}, nil
}

// ============================================================================
// 2. Destructive Shell Command Floor Hook (Pre-Tool on shell_command)
// ============================================================================

// DestructiveCommandFloorHook enforces a non-negotiable floor on dangerous shell
// operations. Any match requires mandatory human approval regardless of autonomy tier.
type DestructiveCommandFloorHook struct {
	destructivePatterns []*regexp.Regexp
}

func NewDestructiveCommandFloorHook() *DestructiveCommandFloorHook {
	return &DestructiveCommandFloorHook{
		destructivePatterns: []*regexp.Regexp{
			// Recursive deletion of files/root
			regexp.MustCompile(`(?i)\brm\s+-(?:[a-z]*r[a-z]*f|[a-z]*f[a-z]*r)\b`), // rm -rf, rm -fr
			regexp.MustCompile(`(?i)\brm\s+-[a-z]*r\s+[/~]`),                       // rm -r / or ~
			regexp.MustCompile(`(?i)\brmdir\s+/[sq]\b`),                            // rmdir /s on Windows
			// Destructive git operations
			regexp.MustCompile(`(?i)\bgit\s+push\b.*(?:--force|-f\b)`), // git push --force
			regexp.MustCompile(`(?i)\bgit\s+reset\s+--hard\b`),         // git reset --hard
			regexp.MustCompile(`(?i)\bgit\s+clean\s+-[a-z]*f`),         // git clean -f
			// Low-level filesystem destruction
			regexp.MustCompile(`(?i)\b(?:mkfs|dd\s+if=)\b`),
			regexp.MustCompile(`(?i)\bformat\s+[a-zA-Z]:`),
			// Privilege / permission demolition
			regexp.MustCompile(`(?i)\bchmod\s+-[a-z]*R\s+777\s+/`),
			// Unbounded database destruction
			regexp.MustCompile(`(?i)\bDROP\s+(?:DATABASE|SCHEMA|TABLE)\b`),
			regexp.MustCompile(`(?i)\bTRUNCATE\s+TABLE\b`),
			regexp.MustCompile(`(?i)\bDELETE\s+FROM\s+\w+\s*;?$`), // DELETE FROM without WHERE
		},
	}
}

func (h *DestructiveCommandFloorHook) Name() string {
	return "destructive_command_floor"
}

func (h *DestructiveCommandFloorHook) Description() string {
	return "Enforces hard floor on destructive shell operations (rm -rf, git force-push, drop tables), requiring mandatory approval."
}

func (h *DestructiveCommandFloorHook) AppliesTo(toolType ToolType) bool {
	return toolType == ToolTypeShellCommand
}

func (h *DestructiveCommandFloorHook) ExecutePre(action *ToolInvocation) (*HookDecisionResult, error) {
	cmd := strings.TrimSpace(action.Command)
	if cmd == "" {
		return &HookDecisionResult{
			Decision: DecisionAllow,
			HookName: h.Name(),
			Reason:   "No command to inspect",
		}, nil
	}

	for _, pat := range h.destructivePatterns {
		if pat.MatchString(cmd) {
			match := pat.FindString(cmd)
			return &HookDecisionResult{
				Decision: DecisionRequireApproval,
				HookName: h.Name(),
				Reason: fmt.Sprintf(
					"Mandatory approval required: Shell command matches destructive pattern '%s'. Autonomy floor enforced.",
					match,
				),
				Remediation: "Confirm explicit user authorization before executing potentially destructive terminal operations.",
				Details: map[string]interface{}{
					"command":       cmd,
					"matched_regex": pat.String(),
					"risk_level":    "critical_destructive",
				},
			}, nil
		}
	}

	return &HookDecisionResult{
		Decision: DecisionAllow,
		HookName: h.Name(),
		Reason:   "Command scanned: No high-risk destructive patterns detected",
	}, nil
}

// ============================================================================
// 3. Code Linter / Formatter Hook (Post-Tool on file_write)
// ============================================================================

// CodeLinterFormatterHook runs deterministic syntax and formatting checks on edited code.
// Operates purely via deterministic plain code, without LLM dependencies.
type CodeLinterFormatterHook struct{}

func NewCodeLinterFormatterHook() *CodeLinterFormatterHook {
	return &CodeLinterFormatterHook{}
}

func (h *CodeLinterFormatterHook) Name() string {
	return "code_linter_formatter"
}

func (h *CodeLinterFormatterHook) Description() string {
	return "Validates syntax invariants (JSON syntax, bracket balance, trailing whitespace) after code edits."
}

func (h *CodeLinterFormatterHook) AppliesTo(toolType ToolType) bool {
	return toolType == ToolTypeFileWrite
}

func (h *CodeLinterFormatterHook) ExecutePost(action *ToolInvocation, res *ToolExecutionResult) (*HookDecisionResult, error) {
	filePath := action.FilePath
	content := action.FileContent

	if content == "" {
		return &HookDecisionResult{
			Decision: DecisionAllow,
			HookName: h.Name(),
			Reason:   "No content modified",
		}, nil
	}

	ext := strings.ToLower(filepath.Ext(filePath))

	// 1. JSON file verification
	if ext == ".json" {
		if !json.Valid([]byte(content)) {
			return &HookDecisionResult{
				Decision:    DecisionWarn,
				HookName:    h.Name(),
				Reason:      fmt.Sprintf("Invalid JSON syntax in '%s'", filepath.Base(filePath)),
				Remediation: "Ensure all brackets are closed, quotes are escaped, and no trailing commas exist.",
				Details: map[string]interface{}{
					"file_path": filePath,
					"error":     "malformed_json",
				},
			}, nil
		}
	}

	// 2. Bracket balance validation for code files
	if ext == ".ts" || ext == ".tsx" || ext == ".js" || ext == ".jsx" || ext == ".py" || ext == ".go" {
		unbalancedToken, isBalanced := checkBracketBalance(content)
		if !isBalanced {
			return &HookDecisionResult{
				Decision: DecisionWarn,
				HookName: h.Name(),
				Reason: fmt.Sprintf(
					"Syntax warning in '%s': Unbalanced bracket '%c' detected",
					filepath.Base(filePath), unbalancedToken,
				),
				Remediation: "Verify matching opening and closing braces ({}, [], ()).",
				Details: map[string]interface{}{
					"file_path":        filePath,
					"unbalanced_token": string(unbalancedToken),
				},
			}, nil
		}
	}

	// 3. Normalization: strip trailing whitespace on lines
	lines := strings.Split(content, "\n")
	hasTrailingWhitespace := false
	normalizedLines := make([]string, len(lines))
	for i, l := range lines {
		trimmedRight := strings.TrimRight(l, " \t\r")
		if len(trimmedRight) != len(l) {
			hasTrailingWhitespace = true
		}
		normalizedLines[i] = trimmedRight
	}

	mutated := strings.Join(normalizedLines, "\n")
	if !strings.HasSuffix(mutated, "\n") {
		mutated += "\n"
	}

	var details map[string]interface{}
	if hasTrailingWhitespace {
		details = map[string]interface{}{
			"trailing_whitespace_cleaned": true,
			"lines_processed":             len(lines),
		}
	}

	return &HookDecisionResult{
		Decision:       DecisionAllow,
		HookName:       h.Name(),
		Reason:         "Code passed deterministic linter and formatting checks",
		Details:        details,
		MutatedContent: mutated,
	}, nil
}

// checkBracketBalance verifies basic structural token balance
func checkBracketBalance(code string) (rune, bool) {
	var stack []rune
	inSingleQuote := false
	inDoubleQuote := false
	inBacktick := false
	escaped := false

	pairs := map[rune]rune{
		')': '(',
		'}': '{',
		']': '[',
	}

	for _, ch := range code {
		if escaped {
			escaped = false
			continue
		}
		if ch == '\\' {
			escaped = true
			continue
		}

		// String escape skipping
		if ch == '\'' && !inDoubleQuote && !inBacktick {
			inSingleQuote = !inSingleQuote
			continue
		}
		if ch == '"' && !inSingleQuote && !inBacktick {
			inDoubleQuote = !inDoubleQuote
			continue
		}
		if ch == '`' && !inSingleQuote && !inDoubleQuote {
			inBacktick = !inBacktick
			continue
		}
		if inSingleQuote || inDoubleQuote || inBacktick {
			continue
		}

		if ch == '(' || ch == '{' || ch == '[' {
			stack = append(stack, ch)
		} else if ch == ')' || ch == '}' || ch == ']' {
			expected := pairs[ch]
			if len(stack) == 0 || stack[len(stack)-1] != expected {
				return ch, false
			}
			stack = stack[:len(stack)-1]
		}
	}

	if len(stack) > 0 {
		return stack[len(stack)-1], false
	}
	return 0, true
}
