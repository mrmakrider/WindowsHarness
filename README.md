# Windows Harness

<p align="center">
  <img src="public/favicon.ico" alt="Windows Harness" width="64" onerror="this.style.display='none'">
</p>

> **Autonomous AI Coding Agent Application for Microsoft Windows**  
> Ported from and directly synchronizing with [Sanuu7/AndroidHarness](https://github.com/Sanuu7/AndroidHarness).

Windows Harness is a native Microsoft Windows application that brings the full power of an autonomous coding agent directly to Windows 10 and 11. It reads and edits files, executes shell commands natively via Windows PowerShell, manages Git workflows, tests applications, renders live visual diffs, and streams the entire process into an interactive desktop interface.

--- 

## 📚 Documentation

- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) — system design, modules, data flow, conventions.
- [`docs/IMAGE-GEN.md`](docs/IMAGE-GEN.md) — image generation: Bing Image Creator (free, human-in-the-loop) + programmatic providers.
- [`docs/CAPABILITY_REVIEW.md`](docs/CAPABILITY_REVIEW.md) — capability inventory, gap analysis, roadmap, and the continuous-improvement process.
- [`docs/CAPABILITY_REPORT.md`](docs/CAPABILITY_REPORT.md) — auto-generated snapshot (run `npm run assess`).
- `npm run assess` / `npm run assess:write` — regenerate the capability report.

---

## ✨ Key Capabilities

- **Autonomous Agent Loop:** Performs multi-step coding tasks, inspects codebases, replaces files, runs tests, and applies unified diff patches.
- **Act & Plan Modes:**
  - `ACT`: Autonomous execution where the agent can run tools and make verified changes.
  - `PLAN`: Read-only architectural planning mode where the agent explores the project and formulates a step-by-step implementation plan.
- **4 Permission Modes:**
  - `Full Auto`: Auto-approves standard workspace tool actions.
  - `Confirm Risky`: Prompts the user before executing shell commands, file deletions, or commits.
  - `Confirm All`: Asks for user confirmation before every individual tool call.
  - `Full Access`: Lifts workspace sandbox boundaries, enabling operations across all Windows drives and absolute paths.
- **Multi-Provider LLM Support:**
  - **Custom OpenAI Compatible:** Connect to any self-hosted or remote LLM (vLLM, LiteLLM, Ollama, LocalAI, Jan, custom corporate proxy) with configurable Base URLs, optional custom HTTP headers, and 1-click model catalog discovery.
  - **Harness Keyless (Free out-of-the-box):** No API key needed! Powered by Kilo Gateway (`kilo-auto/free`, `deepseek`, `qwen`) and Pollinations (`openai-fast`).
  - **OpenAI Compatible:** Connects to OpenAI (`gpt-4o`, `o1`, `o3-mini`), Groq, DeepSeek, Local Ollama (`http://localhost:11434/v1`), LM Studio, or OpenRouter.
  - **Anthropic Claude:** Full support for `claude-3-7-sonnet` (with hybrid thinking) and `claude-3-5-sonnet`.
  - **Google Gemini:** `gemini-2.5-flash`, `gemini-2.5-pro`, with thought streaming.
- **Native Windows Tooling Suite:**
  - `shell`: Executes commands directly in Windows PowerShell with timeouts and output streaming.
  - `shell_background`: Manages long-running processes (e.g. dev servers, watcher scripts).
  - `read_file`, `write_file`, `edit_file`, `apply_patch`, `fuzzy_edit`: Atomic file manipulation.
  - `list_dir`, `search_files`, `grep`: Fast workspace file inspection.
  - `git_status`, `git_diff`, `git_commit`, `git_log`, `git_branch`, `git_checkout`, `git_reset`, `git_stash`, `git_push`, `git_pull`: Complete Git version control (branch create/delete, checkout/switch, reset modes, stash).
  - `web_search` & `fetch_web_page`: Online documentation lookup.
  - `todo_write`: Real-time task progress tracker.
  - `create_artifact`: Interactive self-contained HTML/JS/CSS mockups.
  - `doctor`: Comprehensive environment self-diagnostics.
- **Live Upstream Sync & Auto-Updater:**
  - Continuously tracks [Sanuu7/AndroidHarness](https://github.com/Sanuu7/AndroidHarness).
  - Checks GitHub API for new commits, tags, and releases.
  - One-click **"Check for Updates"** and **"Sync Upstream Now"** directly inside the app.
  - Automated background polling with notification badge whenever upstream commits occur.

---

## 🚀 Quick Start on Microsoft Windows

### Method 1: Double-Click Native Windows Launcher (Recommended)
1. Double-click **`WindowsHarness.exe`** (or **`WindowsHarness.bat`**).
2. The application will launch in an isolated Windows App Window (via Microsoft Edge App Mode) and connect to the local engine.

### Method 2: Launch via PowerShell
```powershell
.\Start-WindowsHarness.ps1
```
*(To create a desktop shortcut, run: `.\Start-WindowsHarness.ps1 -CreateDesktopShortcut`)*

### Method 3: Launch via Node.js
```bash
npm start
# or to open automatically in a desktop window:
npm run app
```
The application will be accessible at: `http://localhost:38888`

---

## 🔄 Upstream Synchronization & Updating

Windows Harness is built with a direct bridge to `Sanuu7/AndroidHarness`.

### From the User Interface
1. Click the **"Repo Sync"** tab on the left sidebar (or click the green sync dot in the header).
2. View the current local commit SHA vs. latest upstream commit SHA.
3. Review the latest commit messages from upstream.
4. Click **"Preview Sync"** to see exactly what would be pulled *before* applying anything.
5. Click **"Sync Upstream Now"** to fast-forward the upstream reference mirror.

> [!IMPORTANT]
> Upstream (AndroidHarness) is an **Android/Kotlin** app. Windows Harness is a
> Node.js/Windows app. The sync **only updates an isolated read-only mirror**
> (`temp_repo/`) — it never merges Android source into the Windows codebase. To bring
> an upstream *feature* into Windows, use the port-triage pipeline (see below) and
> re-implement the behavior in the Node/Windows stack.

### From the Command Line
```bash
# Check if upstream (Android) has new commits:
npm run check-updates

# Non-destructive feature-port triage (classifies incoming commits):
npm run triage

# Triage and write the port backlog manifest (docs/UPSTREAM-SYNC.md):
npm run triage:write

# (Advanced) fast-forward the reference mirror clone only:
node server/scripts/check-updates.js --sync
```

For the full safety model, port categories, and workflow, see
**[docs/UPSTREAM-SYNC.md](docs/UPSTREAM-SYNC.md)**.

---

## 🛠️ Project Structure

```text
D:\Windows Harness\
├── WindowsHarness.exe       # Compiled native Windows launcher (.NET 10)
├── WindowsHarness.bat       # 1-click Windows batch launcher
├── Start-WindowsHarness.ps1 # PowerShell launcher with desktop shortcut option
├── package.json             # Node.js project manifest & scripts
├── server\                  # Windows Harness Engine Backend
│   ├── index.js             # Express & WebSocket server, Edge App Mode launcher
│   ├── config.js            # Configuration manager & settings persistence
│   ├── updater.js           # Upstream GitHub tracker & git sync engine
│   ├── agentEngine.js       # Autonomous agent loop, prompt generator, permission gating
│   ├── terminal.js          # Interactive PowerShell terminal bridge
│   ├── llm\
│   │   └── providers.js     # Multi-provider client (Harness Keyless, OpenAI, Anthropic, Gemini)
│   ├── tools\
│   │   └── index.js         # Native Windows tools registry (PowerShell, Files, Git, Web)
│   └── scripts\
│       └── check-updates.js # CLI upstream update checker & puller
├── public\                  # Windows Desktop Web Application (Fluent Dark UI)
│   ├── index.html           # Desktop interface layout & tabs
│   ├── style.css            # Modern glassmorphism & dark aesthetics
│   └── app.js               # Reactive frontend client logic & WebSocket bridge
├── temp_repo\               # Read-only upstream mirror of Sanuu7/AndroidHarness (gitignored)
└── .harness-data\           # Persistent application settings & chat history
```

---

## 🔒 Security & Sandboxing

By default, Windows Harness enforces a secure workspace boundary:
- Path operations outside the current workspace are rejected.
- Shell commands and file deletions prompt for confirmation in `Confirm Risky` mode.
- In trusted environments, switching to `Full Access` mode lifts containment, allowing full manipulation of absolute Windows paths across drives.

---

## 🛡️ Security & Engineering Notes (v1.1.0)

- **API keys at rest:** provider keys are encrypted with the **Windows Data Protection API (DPAPI)** before being written to `.harness-data/settings.json` (`server/lib/dpapi.js`). If DPAPI is unavailable (e.g. non-Windows), keys fall back to plaintext and the agent warns — never silence the warning on shared machines.
- **Shell guardrails:** destructive commands (`rm -rf`, recursive `Remove-Item`, `format`, `diskpart`, fork-bombs) are **blocked** unless **Full Access** is enabled; risky commands (`git push`, registry edits, service changes) are tagged and surfaced in results (`server/lib/security.js`).
- **Live secret masking:** credentials are masked in terminal output and agent text/thinking streams. Run the standalone `secret_scan` tool for a full-repo audit.
- **Ingress guards:** the HTTP server is loopback-bound; WebSocket connections are origin-checked; REST is rate-limited (600 req/min/IP); `GET /healthz` is exposed for liveness.
- **Persistent checkpoints:** undo history survives restarts (stored under `.harness-data/checkpoints/`).
- **Graceful shutdown:** SIGINT/SIGTERM close the WebSocket server, HTTP server, terminal session, browser, and upstream polling.
- **Testing & tooling:** `npm test` (built-in `node --test`, 40+ tests), `npm run lint` (flat ESLint config), `npm run verify`, and a GitHub Actions CI workflow. See `.github/workflows/ci.yml`.
- **Accepted risks:** `npm audit` reports 4 moderate advisories originating from the **dev-only** `minimatch`→ESLint chain; fixing them would force a breaking downgrade to ESLint 4, which we intentionally do not take. Runtime dependencies are clean.

---

## 📜 License

MIT License. Derived from and harmonized with [Sanuu7/AndroidHarness](https://github.com/Sanuu7/AndroidHarness).
