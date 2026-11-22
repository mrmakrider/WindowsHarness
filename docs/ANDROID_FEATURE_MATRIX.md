# AndroidHarness → Windows Harness: Feature Matrix

This is the **apple-to-apple comparison** between the upstream Android app
([Sanuu7/AndroidHarness](https://github.com/Sanuu7/AndroidHarness)) and the
Windows Harness (Node.js/Express/Windows). It is grounded in an audit of both
codebases: the upstream `FEATURES.md` + `CHANGELOG.md` vs. the Windows server,
tool registry, and web UI.

Legend:

- ✅ **Present** — implemented in Windows Harness (may differ in detail).
- 🔶 **Partial** — concept exists, upstream has more depth/controls.
- ❌ **Missing** — genuinely absent (port candidate).
- ⛔ **N/A** — Android/device-specific, not applicable to a desktop/Node stack.

## Chat

| Upstream feature | Status | Windows notes |
| --- | --- | --- |
| Separate conversation sections (Code vs Chat) | ✅ | Chat/Code mode tabs exist |
| Chat agents (name, instructions, model, thinking, knowledge files, memory mode) | 🔶 | System prompts + agent personas exist; no per-agent knowledge-file binding |
| Pin / archive / select / multi-select chats | ✅ | Session management + multi-select bulk delete |
| Image inspection (`view_chat_image`, `zoom_chat_image`) | ❌ | Browser screenshots exist; no chat-image inspection tools |
| Automatic read-only tools (web, GitHub, memory) | ✅ | `web_search`, `fetch_web_page`, `http_request`, `git_*`, memory |
| Research depth + sources (off/instant/deep/max) | 🔶 | Search pool exists; no per-turn source budget UI |
| Rich replies (tables, tabs, galleries, charts, calculators, LaTeX, Mermaid) | ✅ | Markdown + chart/mermaid rendering |
| Interactive offline concepts (`create_artifact`) | ✅ | Implemented |
| Live Mode (voice, questions aloud, saves to chat) | ✅ | `server/lib/liveMode.js` |
| Retry on another model | ✅ | Regenerate + provider switch |
| Saved answers / bookmarks | ✅ | `server/lib/bookmarks.js` |
| Ask agent to change settings (with undo) | 🔶 | Settings API exists; agent-driven setting changes limited |
| Instructions & recall (search_chats, recent_chats, snippet) | 🔶 | History search exists; no chat-snippet semantic recall |
| Continue in Code | ✅ | Mode switching |
| Universal memory (global/project, sections, pin, forget) | ✅ | `server/memory.js` + tiered memory |
| **Voice input + read-aloud (TTS/STT)** | ✅ | Whisper/TTS/WebSpeech implemented |

## Code conversations / agent UX

| Upstream feature | Status | Windows notes |
| --- | --- | --- |
| Context meter + auto-compaction (250K/350K/1M) | ✅ | `contextBudget.js` + `AutoCompaction` |
| Subagent button (draggable, per-agent details) | ✅ | `subagent_run` tool |
| Live task progress (todo_write position) | ✅ | `todo_write` |
| Rich replies + follow-up suggestions | ✅ | Implemented |
| Custom visuals from raw fences (`harness-svg/html`) | ✅ | `visualGuide.js` |
| Verification cards (build/test/lint outcomes) | ✅ | `verify_change` tool |
| Inline Writing/Edit rows with line counts | ✅ | edit_file diffs |
| Turn metrics (duration, throughput, latency) | 🔶 | Cost ledger exists; per-turn metrics limited |
| Fork turn into fresh session | 🔶 | Not a one-click fork |
| Workspaces per chat (multi-project, read-only grants) | ✅ | Project & Workspace manager UI |
| Projects (repo, memory, builds, preview) | 🔶 | Project modal exists; project-scoped builds partial |
| Message queue (edit, reorder, Send now, persists) | ❌ | Not implemented |
| Question cards mid-run (auto-continue) | ✅ | `questionAutoContinue.js` |
| Caveman reply modes | ❌ | Not implemented |
| Chat backup export/import (JSON) | ❌ | **Port candidate (this PR adds it)** |
| Encrypted settings backup | ❌ | **Port candidate** |
| Desktop controls (shortcuts, layout) | ✅ | Windows-appropriate shortcuts |

## Scheduled automations

| Upstream feature | Status | Windows notes |
| --- | --- | --- |
| Scheduled messages (once/daily/hourly, per chat/workspace/model) | ✅ | `AutomationsScheduler` |
| Occurrence-safe runs (retry, no double-send) | 🔶 | `automations.js` has idempotency basics |
| AI-assisted cron planner | ❌ | Not implemented |
| Run history + completion notifications | 🔶 | Logs exist; UI depth partial |
| WorkManager background runs | ⛔ | N/A (Windows Task Scheduler / in-proc instead) |

## Agent tools

| Upstream feature | Status | Windows notes |
| --- | --- | --- |
| Files (read/write/edit/apply_patch/multi-edit) | ✅ | Full tool set |
| **File history** (`file_history`, `file_restore`, gzip snapshots, SHA-256 verify) | ❌ | **Port candidate (this PR adds it)** |
| Shell (timeouts, background, access modes) | ✅ | PowerShell shell + background jobs |
| Git (auto-configured identity) | ✅ | Full git tool set |
| Web (search, fetch, HTTP, GitHub API) | ✅ | Implemented |
| Environment guide | ✅ | `system_info`, doctor |
| Web preview + browser control | ✅ | Playwright browser controller |
| MCP servers | ✅ | `mcpManager.js` |
| `read_tool_output` paging | ✅ | Implemented |
| Secret scanning / dependency audit | ✅ | `secret_scan`, `dependency_audit` |

## Reliability / settings

| Upstream feature | Status | Windows notes |
| --- | --- | --- |
| Storage inventory (grouped, measured, cleanup) | ✅ | `storageScanner.js` |
| Settings search (searchable by name) | ❌ | Not implemented |
| Auto-continue after interruption (Resume card) | ✅ | `runRecovery.js` |
| Resume prompt override | 🔶 | Default prompt only |
| Task-wide limits (tokens/cost/time) | 🔶 | Cost ledger exists; hard task limits partial |
| Approve/deny sensitive actions + permission modes | ✅ | Permission modes + security guardrails |
| Review/revoke tool permissions | ✅ | Security tooling |

## Models & providers

| Upstream feature | Status | Windows notes |
| --- | --- | --- |
| Built-in keyless Harness provider | ✅ | Implemented |
| Anthropic / Gemini / OpenAI-compatible | ✅ | Implemented |
| Fallback chains (multi-provider, ordered, retries) | 🔶 | Adaptive fallback + `llm_ask` chain exist |
| One provider list (shared picker) | ✅ | Config-managed providers |
| Favourites / recents | 🔶 | Partial |
| Custom provider headers (encrypted) | ✅ | `customHeaders` support |
| Vision follows model | ✅ | Attachments per model |
| Local models (Ollama / LM Studio) | ✅ | Local offline providers |
| GGUF download manager + on-device conversion | ⛔ | N/A (Windows uses Ollama/LM Studio servers) |
| Per-chat models + dual planning | 🔶 | Provider per chat works; dual-planning partial |
| Connection controls (key pools, proxy, rotate) | 🔶 | Basic; no SOCKS/proxy pool UI |

## Personalization

| Upstream feature | Status | Windows notes |
| --- | --- | --- |
| Custom color palettes | 🔶 | Themes exist; palette editor partial |
| Harness Canvas (backdrop) | 🔶 | Not implemented |
| 9Router local router management | ⛔ | N/A |
| Harness Glass / AH Rumble (haptics) | ⛔ | N/A (Android haptics/GPU effects) |

## Local models (offline AI)

| Upstream feature | Status | Windows notes |
| --- | --- | --- |
| GGUF download + safetensors import | ⛔ | N/A — Windows uses Ollama/LM Studio |
| Performance tests on device | ❌ | Not implemented |
| GPU acceleration via Vulkan | ⛔ | N/A |
| Loaded models stay in memory | 🔶 | Provider-dependent |

## Workspace safety

| Upstream feature | Status | Windows notes |
| --- | --- | --- |
| Sandboxed file access (no escape, symlink refuse) | ✅ | `security.js` + path guards |
| Aider-style Repo Map | ✅ | `repomap.js` |
| Workspace ignore files | ✅ | `.gitignore`-style |
| Context hygiene / secret redaction | ✅ | Redaction + secret_scan |
| Explicit root access | ✅ | Full Access mode |
| `/init` (AGENTS.md) + `/doctor` | ✅ | Implemented |

## Skills & slash commands

| Upstream feature | Status | Windows notes |
| --- | --- | --- |
| Bundled markdown skills | ✅ | Skill library |
| Skills manager (search, filter, toggle) | ✅ | Implemented |
| Attach skill to message / slash command | ✅ | `/` command palette |
| `/clear /compact /autocompact /cost /doctor /init /plan /btw` | 🔶 | Several present; `/btw` and some missing |
| `/btw` quick side question | ❌ | Not implemented |

---

## Priority port candidates (cleanly portable to Node/Windows)

The features above marked **❌** and not platform-specific are the highest-value,
cleanly portable gaps. This workspace now implements:

1. **File history / restore** — durable gzip snapshots before/after writes with
   SHA-256-verified restore (`server/lib/fileHistory.js`, `/api/file-history/*`).
2. **Chat backup export/import** — JSON export/import of all sessions with schema
   validation (`/api/backup/chat`).
3. **Encrypted settings backup** — settings export/restore encrypted with DPAPI
   (reuses `server/lib/dpapi.js`), so provider keys survive a migration.

## N/A (Android/device-only, not applicable to Windows)

Telegram remote control, WorkManager scheduling, GGUF on-device conversion, Vulkan
GPU acceleration, Harness Glass, AH Rumble/haptics, 9Router install, haptic-motor
patterns, Android logcat filters, on-device Android builds, SSH-to-phone flows.
