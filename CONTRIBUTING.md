# Contributing to Windows Harness

Thank you for your interest in improving **Windows Harness**! This project is a
native Windows autonomous coding agent ported from
[Sanuu7/AndroidHarness](https://github.com/Sanuu7/AndroidHarness), and we
welcome contributions of all kinds — code, documentation, tests, and ideas.

## Table of Contents

- [Code of Conduct](#code-of-conduct)
- [Getting Started](#getting-started)
- [Development Environment](#development-environment)
- [Project Structure](#project-structure)
- [Making Changes](#making-changes)
- [Testing](#testing)
- [Code Style](#code-style)
- [Commit Guidelines](#commit-guidelines)
- [Submitting a Pull Request](#submitting-a-pull-request)
- [Security](#security)

## Code of Conduct

Be respectful, constructive, and inclusive. Harassment or toxic behavior is not
tolerated. Disagreement is fine; personal attacks are not.

## Getting Started

1. **Fork** the repository on GitHub.
2. **Clone** your fork locally:
   ```bash
   git clone https://github.com/<your-username>/WindowsHarness.git
   cd WindowsHarness
   ```
3. **Install dependencies**:
   ```bash
   npm ci
   ```
4. **Run the full verification** before starting:
   ```bash
   npm run verify   # runs lint then tests
   ```

## Development Environment

Requires **Node.js 20+** and **Windows 10/11** (PowerShell is used by the shell
tool). Optionally, the native launcher builds with **.NET 10 SDK**
(`src-launcher/WindowsHarness.csproj`).

To start the server:

```bash
npm start          # engine on http://localhost:38888
npm run app        # also opens the desktop app window
```

## Project Structure

```text
server/            # Node.js engine backend (Express + WebSocket)
  index.js         #   HTTP/WS server, launcher
  agentEngine.js   #   Autonomous agent loop
  config.js        #   Settings management (DPAPI-secured)
  tools/index.js   #   Native Windows tool registry
  browser/         #   Browser controller
  lib/             #   dpapi, security, costLedger, mcpClient, etc.
  skills/          #   Skills manager
public/            # Desktop web app (HTML/CSS/JS)
scripts/           # CLI helpers (image gen, secret box, settings)
tests/             # node --test suite
src-launcher/      # Native .NET 10 Windows launcher
.github/workflows/  # CI
```

## Making Changes

1. Create a branch off `main`:
   ```bash
   git checkout -b feat/my-feature
   ```
2. Make focused, incremental commits (see commit guidelines).
3. Keep changes scoped to a single concern. If a refactor touches many files,
   consider splitting it into its own PR.
4. Add or update tests for any behavior change.

## Testing

The project uses Node's built-in test runner:

```bash
npm test           # run the suite once
npm run test:watch # watch mode
npm run coverage    # run tests with a coverage report
```

Aim to cover new logic with tests. For security-sensitive changes (shell,
path resolution, secret masking), tests are **required**.

## Code Style

We enforce **ESLint** (flat config `eslint.config.js`) and **Prettier**
(`.prettierrc`):

```bash
npm run lint           # lint
npm run lint:fix       # autofix
npm run format         # prettier --write
npm run format:check   # prettier --check (used in CI)
npm run verify         # lint + tests (gate before PR)
```

- Use ES modules (`import`/`export`).
- 2-space indent, single quotes, semicolons, trailing commas.
- No unused variables (warn-level; please clean up in touched code).

## Commit Guidelines

We follow **Conventional Commits**:

```
<type>(<scope>): <subject>

<optional body>
```

Common types: `feat`, `fix`, `docs`, `style`, `refactor`, `test`, `chore`,
`perf`, `security`.

Examples:

- `feat(tools): add web_search pagination`
- `fix(security): block Remove-Item recursive without Full Access`
- `docs(readme): document Full Access mode`

## Submitting a Pull Request

1. Ensure you are up to date with `main`:
   ```bash
   git fetch origin
   git rebase origin/main
   ```
2. Run `npm run verify` locally — all lint rules and tests must pass.
3. Push your branch and open a PR. Link any related issues.
4. CI runs lint, tests, the .NET launcher build, and a secret scan. All must pass.

## Security

**Never commit real API keys or secrets.** See [SECURITY.md](SECURITY.md) for the
vulnerability reporting policy. If you discover a security issue, report it
privately — do not open a public issue.

---

Thank you for helping make Windows Harness better for everyone!
