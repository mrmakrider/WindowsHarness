# Changelog

All notable changes to the **Windows Harness** project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added
- Repository governance & quality infrastructure:
  - `LICENSE` (MIT) file matching `package.json`.
  - `CONTRIBUTING.md` contributor guide.
  - `SECURITY.md` vulnerability disclosure policy.
  - `CHANGELOG.md` (this file).
  - `.editorconfig` for cross-editor consistency.
  - `.vscode/` workspace settings with recommended extensions.
  - GitHub issue templates (bug report / feature request).
- CI: add Prettier format check and Node built-in test coverage reporting.
- `npm run coverage` script to run the test suite with a coverage report.

## [1.1.0] - 2025-08

### Added
- Test harness & hardening phase (Phase 0 + P0):
  - `node --test` suite covering checkpointing, DPAPI, cost ledger, MCP client,
    repomap, shell security, and tool sandboxing (45+ tests).
  - DPAPI at-rest encryption for provider API keys (`server/lib/dpapi.js`).
  - Shell guardrails: destructive commands blocked, risky commands flagged
    (`server/lib/security.js`).
  - Live secret masking in terminal output and agent streams.
  - WebSocket origin-checking + per-IP rate limiting (600 req/min).
  - Loopback-only HTTP binding; `/healthz` liveness endpoint.
  - Persistent undo checkpoints under `.harness-data/checkpoints/`.
  - Graceful shutdown (SIGINT/SIGTERM) closing all subsystems.
  - GitHub Actions CI workflow (lint, tests, .NET launcher build, secret scan).

### Changed
- Documented security & engineering posture in `README.md`.

---

## `1.0.0` (Initial port)

- Ported from [Sanuu7/AndroidHarness](https://github.com/Sanuu7/AndroidHarness).
- Native Windows launcher (`.NET 10`), PowerShell launcher, and app-mode bridge.
- Autonomous agent loop with ACT/PLAN modes and 4 permission modes.
- Multi-provider LLM support (Harness Keyless, OpenAI-compatible, Anthropic, Gemini).
- Native Windows tooling suite (`shell`, file ops, Git, web, browser).
- Live upstream sync & auto-updater.

[Unreleased]: https://github.com/Sanuu7/WindowsHarness/compare/v1.1.0...HEAD
[1.1.0]: https://github.com/Sanuu7/WindowsHarness/compare/v1.0.0...v1.1.0
