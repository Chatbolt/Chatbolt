---
name: security-review
description: "Comprehensive security audit and vulnerability detection. Use when reviewing code for vulnerabilities (OWASP, injections, auth bypass, secret leaks, SSRF, fail-closed enforcement)."
triggers:
  - security review
  - security audit
  - vulnerability
  - vulnerabilities
  - cve
  - owasp
  - injection
  - sqli
  - xss
  - auth bypass
  - secret leak
  - tenant isolation
  - fail closed
  - secure coding
category: security
version: 1.0.0
---

# Security Review: Vulnerability Assessment & Hardening Protocol

> **Core Axiom**: Fail closed by default. Assume all untrusted input is malicious, assume network and third-party dependencies can fail, and enforce strict multi-tenant isolation at every layer.

---

## 1. Vulnerability Assessment Checklist

### 1.1 Authentication & Authorization
- [ ] **Fail-Closed Auth**: No endpoint falls back to default tenant IDs, dummy tokens, or permissive bypasses when auth headers are missing or invalid.
- [ ] **Strict Identity Derivation**: `tenant_id` and `user_id` must be extracted exclusively from verified cryptographic claims (JWT/session), never from untrusted query parameters, request bodies, or spoofable headers (`x-tenant-id`).
- [ ] **Secret Hardening**: Zero hardcoded secrets, fallback master keys, or development tokens in production branches. Enforce environment variable presence checks that abort startup on missing secrets.

### 1.2 Injection Prevention
- [ ] **SQL Injection**: All database queries must use parameterized placeholders (`$1, $2` or `?`). Dynamic SQL concatenation is strictly prohibited.
- [ ] **Command Injection**: Never pass untrusted inputs directly to shell execution (`child_process.exec`, `os.system`, `subprocess(shell=True)`). Always use safe parameter arrays (`execFile`, `subprocess.run([...])`).
- [ ] **Path Traversal**: Validate and sanitize file paths against directory escape (`../`, null bytes). Use `path.resolve` with root containment checks.
- [ ] **XSS & Template Injection**: Sanitize HTML outputs and user-controlled strings before rendering.

### 1.3 Multi-Tenant Isolation (Defense-in-Depth)
- [ ] **Row-Level Security (RLS)**: Enforce database-level policies isolating tenant rows.
- [ ] **Mandatory Query Predicates**: Every query touching tenant data must explicitly include `WHERE tenant_id = $X`.
- [ ] **Cross-Tenant Mutation Barriers**: Verify that update/delete/read operations fail (404/403) when invoked with an ID belonging to a foreign tenant.

### 1.4 Cryptography & Transport
- [ ] Strong algorithms only: AES-256-GCM, SHA-256/SHA-512, bcrypt/argon2 for password hashes.
- [ ] TLS enforced for all external network communications.
- [ ] Timing attack resistance: Use constant-time comparison (`crypto.timingSafeEqual`) for HMACs and sensitive token verification.

---

## 2. Review Methodology

1. **Attack Surface Mapping**: Identify public vs protected routes, ingress data controllers, and database query boundaries.
2. **Data Flow Tracing**: Trace untrusted input from the HTTP controller through the service layer down to storage and outbound network calls.
3. **Negative Case Testing**: Specifically verify unauthorized scenarios:
   - Request with no token -> must return 401.
   - Request with expired/forged token -> must return 401.
   - Request with valid Tenant A token targeting Tenant B resource -> must return 403 or 404.

---

## 3. Finding Reporting Format
When reporting security issues, format each finding as follows:
- **Severity**: CRITICAL | HIGH | MEDIUM | LOW | INFORMATIONAL
- **Vulnerability Type**: (e.g., Broken Object Level Authorization, Hardcoded Secret Fallback)
- **Location**: `path/to/file.ext:line_number`
- **Attack Scenario**: Concrete explanation of how an adversary exploits this flaw.
- **Remediation**: Exact diff or code pattern to eradicate the vulnerability.

