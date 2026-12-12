---
name: build-fix
description: "Systematic diagnosis and remediation of build, compilation, bundle, typing, or linter errors. Use when fixing broken builds or compiler/linter failures."
triggers:
  - build fix
  - fix build
  - broken build
  - compilation error
  - compiler error
  - type error
  - typescript error
  - bundling error
  - lint error
  - build failure
  - failing build
category: devops
version: 1.0.0
---

# Build Fix: Systematic Compilation & Build Remediation Protocol

> **Core Axiom**: Isolate the root cause from compiler output, make minimal surgical fixes, and verify clean compilation without altering intended runtime behavior.

---

## 1. Four-Stage Remediation Protocol

```
   ┌────────────────────────────────────────┐
   │ 1. Parse & Categorize Build Output     │
   └───────────────────┬────────────────────┘
                       │
   ┌───────────────────▼────────────────────┐
   │ 2. Isolate Root Cause & Dependencies   │
   └───────────────────┬────────────────────┘
                       │
   ┌───────────────────▼────────────────────┐
   │ 3. Apply Targeted Diff-First Fix       │
   └───────────────────┬────────────────────┘
                       │
   ┌───────────────────▼────────────────────┐
   │ 4. Verify Clean Build Execution        │
   └────────────────────────────────────────┘
```

---

## 2. Stage Breakdown

### Stage 1: Parse & Categorize Errors
- Read full compiler/linter log output. Do not guess based on truncated summaries.
- Extract:
  - Exact file path and line/column numbers.
  - Diagnostic error code (e.g., TypeScript `TS2322`, `TS2345`, `TS2304`, ESLint rule name, Go `undefined: X`, Python `SyntaxError`).
  - Target symbol or type mismatch description.
- Identify the *first* error in the log: subsequent errors are frequently cascades caused by the root failure.

### Stage 2: Root Cause Isolation
Classify the error into one of the following root categories:
1. **Type Mismatches**: Argument types do not align with function signature or interface definitions.
2. **Missing Imports or Symbols**: Moved files, renamed exports, or unimported packages.
3. **Dependency Drift**: Package version mismatch or missing peer dependencies.
4. **Configuration / Syntax Issues**: Invalid tsconfig, mismatched compiler target, or syntax not supported by the runtime version.
5. **Lint / Style Violations**: Unused variables, strict equality requirements, or formatting violations.

### Stage 3: Surgical Diff-First Remediation
- **Minimal Intervention**: Only touch the code necessary to resolve the build error. Avoid refactoring unrelated working code.
- **Preserve Behavior**: Never cast to `any` or suppress errors with `@ts-ignore` unless explicitly authorized as a temporary stopgap.
- **Type-Safe Alignment**: Align interfaces, add proper null checks (`?.` or narrowing guards), or import missing types cleanly.
- **Diff Editing**: Use targeted replacements (`apply_file_diff`) rather than rewriting entire files to prevent merge conflicts and accidental deletions.

### Stage 4: Verification & Zero-Regression Check
- Re-run the exact build command (e.g., `npm run build`, `tsc --noEmit`, `go build`, `python -m py_compile`).
- Confirm zero build errors remain.
- Run unit test suite to verify the fix did not break runtime expectations.

