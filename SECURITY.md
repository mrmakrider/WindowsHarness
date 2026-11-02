# Security Policy

Windows Harness is an autonomous coding agent that can read, write, and execute
operations on your machine. Security is a first-class concern. This document
describes how to report vulnerabilities and the security model we maintain.

## Supported Versions

We actively support the **latest** release of the `main` branch. Older releases
are supported on a best-effort basis for critical security fixes.

## Reporting a Vulnerability

**Do NOT open a public GitHub issue for security vulnerabilities.**

Please report security issues privately to the maintainers by emailing:

**`security@windowsharness.dev`** *(placeholder — see the project repo for the current contact)*

When reporting, please include:

- A description of the vulnerability and its potential impact.
- Steps to reproduce (minimal, deterministic).
- Affected component(s) and version(s).
- Any suggested fix or mitigation, if you have one.

You should receive an acknowledgment within **5 business days**. We will keep you
informed of the remediation progress and coordinate a public disclosure after a
fix is released. We ask that you refrain from public disclosure until we have had
a reasonable window to release a fix.

## Scope

We take the following seriously:

- **Workspace sandbox escapes** — path traversal / operations outside the configured workspace.
- **Shell command injection** — unsafe deserialization of user-provided commands.
- **Secret leakage** — API keys, tokens, or credentials written to logs, disk, or output streams.
- **Network/WebSocket attacks** — origin spoofing, CSRF, rate-limit bypass, SSRF.
- **Remote code execution** — any path that allows arbitrary code execution without authorization.

### Out of scope

- Issues requiring physical access or local admin credentials already available to the user.
- Vulnerabilities in upstream third-party dependencies that are already fixed upstream
  (we track these via `npm audit`).
- Issues in `temp_repo/` — a tracked upstream clone managed separately.

## Security Model Summary

| Control | Implementation |
|---------|----------------|
| API keys at rest | DPAPI-encrypted in `.harness-data/settings.json` (`server/lib/dpapi.js`) |
| Shell guardrails | Destructive commands blocked; risky commands flagged (`server/lib/security.js`) |
| Secret masking | Live masking in terminal + agent streams |
| HTTP binding | Loopback-only; WebSocket origin-checked; rate-limited |
| Liveness | `GET /healthz` |
| Credential scanning | `secret_scan` tool + CI gate |

## Preferred Disclosure Timeline

- **Day 0:** Vulnerability reported; acknowledgment sent.
- **Days 1–7:** Triage, reproduction, and fix development.
- **Day 14 (target):** Coordinated release & public advisory.

Thank you for helping keep the Harness and its users safe.
