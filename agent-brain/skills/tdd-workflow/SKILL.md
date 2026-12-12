---
name: tdd-workflow
description: "Test-Driven Development workflow principles (Red-Green-Refactor cycle). Use when writing tests first, implementing features via tests, or test-first bug fixing."
triggers:
  - tdd
  - test-driven
  - test driven
  - red-green
  - red green
  - red-green-refactor
  - test first
  - tests first
  - write tests before implementation
  - unit test
  - unit testing
  - failing test
category: engineering
version: 1.0.0
---

# TDD Workflow: Test-Driven Development Protocol

> **Core Axiom**: Write tests first, code second. Never write production code without a failing test that necessitates its existence.

---

## 1. The Red-Green-Refactor Cycle

```
      🔴 RED
   (Write a failing test)
         │
         ▼
      🟢 GREEN
   (Write minimal code to pass)
         │
         ▼
      🔵 REFACTOR
   (Improve design, keep tests passing)
         │
         └────────► Repeat
```

### The Three Laws of TDD (Uncle Bob)
1. **First Law**: You may not write production code until you have written a failing unit test.
2. **Second Law**: You may not write more of a unit test than is sufficient to fail, and not compiling or missing symbols is considered a failure.
3. **Third Law**: You may not write more production code than is sufficient to pass the currently failing unit test.

---

## 2. Phase 1: 🔴 RED (Write the Failing Test)

1. **Identify the Single Next Behavior**: Select one atomic piece of functionality, boundary condition, or edge case.
2. **Write the Test in the Canonical Test Suite**:
   - Give the test a descriptive, behavior-focused name: e.g., `should return 401 when authorization header is absent`.
   - Setup state cleanly (Arrange).
   - Execute the action (Act).
   - Assert expected outcomes clearly (Assert).
3. **Run the Test Suite to Confirm Failure**:
   - Verify the test actually fails.
   - Verify it fails for the *expected reason* (e.g., function not found or assertion mismatch, not a broken test harness or syntax error).

---

## 3. Phase 2: 🟢 GREEN (Minimal Code to Pass)

1. **Write Only the Code Required**:
   - Implement the simplest possible logic to satisfy the failing assertion.
   - Avoid premature abstraction, speculative generality, or extra features not covered by tests.
2. **Re-Run the Test**:
   - Confirm the test passes immediately.
   - Confirm all previously written tests remain green (regression check).

---

## 4. Phase 3: 🔵 REFACTOR (Clean Code Without Changing Behavior)

1. **Analyze Design Smells**:
   - Check for code duplication, unclear naming, nested conditionals, or leaky abstractions.
2. **Apply Surgical Refactoring**:
   - Use diff-first editing for precise, surgical modifications.
   - Keep functions focused on a single responsibility.
3. **Verify Green Status**:
   - Re-run test suite after every refactoring step. Tests must remain 100% green.

---

## 5. Agent Operational Checklist for TDD
- [ ] Never generate full implementation files before creating the test file.
- [ ] Always check edge cases: null/undefined, empty collections, boundary values, error exceptions.
- [ ] Ensure test isolation: no shared mutable global state between tests.
- [ ] If fixing a reported bug, reproduce the bug in a failing test *first* before modifying production code.

