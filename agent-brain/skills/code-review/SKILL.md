---
name: code-review
description: "Systematic code quality, architecture, correctness, and maintainability review. Use when reviewing pull requests, diffs, refactorings, and general code quality."
triggers:
  - code review
  - review code
  - pr review
  - pull request review
  - diff review
  - code quality
  - clean code
  - architectural review
  - refactoring review
category: quality
version: 1.0.0
---

# Code Review: Systematic Quality & Architecture Protocol

> **Core Axiom**: Verify correctness first, simplicity second, performance third. Leave the codebase cleaner and more resilient than you found it.

---

## 1. Multi-Dimensional Review Framework

### Dimension 1: Correctness & Functional Requirements
- Does the code satisfy the acceptance criteria and stated requirements?
- Are edge cases handled (empty arrays, null/undefined, unexpected types, boundary integers)?
- Is error handling complete? Are asynchronous errors and rejected promises caught and logged?
- Are there race conditions or unhandled concurrent state mutations?

### Dimension 2: Architecture & Clean Design
- **Single Responsibility Principle**: Does each function and class have a single, coherent reason to change?
- **Separation of Concerns**: Is business logic cleanly decoupled from transport layers (HTTP/SSE/WebSocket) and storage layers?
- **DRY & Idiomatic Patterns**: Are language-native idioms used effectively without copy-pasting duplicate logic?
- **API Consistency**: Do endpoint schemas, parameter namings, and response shapes follow project conventions?

### Dimension 3: Performance & Resource Hygiene
- Are there algorithmic inefficiencies (e.g., nested loops $O(N^2)$ where $O(N)$ hash maps apply)?
- Are database queries efficient? Avoid N+1 queries by batching or joining.
- Are external resources (sockets, file descriptors, database connections, timers) properly cleaned up in `finally` blocks?
- Is context and memory consumption bounded (pagination on large queries, progressive truncation on large streams)?

### Dimension 4: Testability & Regressions
- Are unit tests provided for all new business logic?
- Do existing tests still pass cleanly without flaky workarounds or disabled assertions?
- Are mock implementations realistic and aligned with actual production interfaces?

---

## 2. Review Execution Process

1. **Review Context**: Understand the PR description, the problem being solved, and related issue tickets.
2. **Examine the Diff**: Review file changes systematically, checking dependencies and configuration first, then core types, then services, then routes/controllers.
3. **Formulate Feedback**:
   - Group comments clearly into Blockers, Recommendations, and Nitpicks.
   - Provide concrete code suggestions or diffs for recommended improvements.
   - Explain the *why* behind each suggestion.

---

## 3. Review Response Structure
- **Overall Verdict**: `APPROVE` | `REQUEST_CHANGES` | `COMMENT`
- **Executive Summary**: 2-3 sentence assessment of the change.
- **Key Strengths**: Commendable patterns observed in the PR.
- **Actionable Findings**:
  - `[BLOCKER]` Critical bugs, regressions, or severe design flaws requiring fix before merge.
  - `[RECOMMENDATION]` Maintainability, performance, or styling improvements.
  - `[QUESTION / NIT]` Clarifications or optional minor cleanups.

