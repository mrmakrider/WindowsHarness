# ChatBridge

**Unified continuity layer for chatting with hosted LLMs across multiple accounts — without losing your thread.**

ChatBridge decouples your conversation from any single vendor account. It keeps **one canonical transcript** on your disk, and when you hit a limit and sign into another account (Claude → Claude, ChatGPT → ChatGPT, or even cross-provider), it rebuilds the conversation for the new session — keeping the recent turns verbatim and compressing only the older ones. Nothing is lost: full history stays on disk.

## Why this is different

| Problem | Typical homegrown fix | ChatBridge |
|---|---|---|
| Hit a limit, want to switch accounts | Copy/paste the visible chat, lose the earlier context | Re-seeds the new session with a resume block (recent turns verbatim + compressed summary), built from the canonical transcript |
| Keep one thread across accounts | Fragile, manual | Single source of truth on disk; account switch is one command |
| Multi-account credentials | Stored in the open | Encrypted vault (AES-256-GCM, scrypt KDF) |
| Ground on your current project | — | Reads your **current working directory** and auto-attaches the most relevant files |

## Architecture

```
                  ┌──────────────────────────────────────────────┐
                  │  ChatBridge CLI / (future dashboard)          │
                  └───────────────┬──────────────────────────────┘
                                  │
               ┌──────────────────▼──────────────────┐
               │  Continuity engine (context-manager) │  ← pins recent turns,
               │  + canonical store (JSON, atomic)    │     compresses older ones
               └───────────────┬──────────────────────┘
          ┌────────────────────┼────────────────────┐
          ▼                    ▼                    ▼
   ┌──────────┐        ┌──────────────┐     ┌───────────────┐
   │ profiles  │        │  providers/  │     │ workspace-     │
   │ vault     │        │  (adapters)  │     │ reader (read-  │
   │ (enc.)    │        │  mock/web     │     │ only)          │
   └──────────┘        └──────────────┘     └───────────────┘
```

### Files
- `src/context-manager.js` — the core innovation. Budgets a target context window, pins recent turns verbatim, summarizes the rest. Extensible via an injectable `summarize()` callback (drop in a real LLM summarizer or use the offline fallback).
- `src/store.js` — canonical conversations, atomic writes.
- `src/profiles.js` — encrypted multi-account vault.
- `src/workspace-reader.js` — grounds prompts on your active working directory.
- `src/providers/*` — provider adapters: `mock` (offline), `web` (real Claude/ChatGPT via browser automation).

## Global install

ChatBridge installs as a **global command** available from any directory:

```bash
cd chatbridge
npm link        # now `chatbridge` works on your PATH everywhere

chatbridge --help
```

If you prefer not to link globally, `npm run start` works from the folder.

## Quick start

```bash
# 1. initialize (workspace defaults to your current directory)
chatbridge init

# 2. add accounts (one per provider/label)
chatbridge profile add claude  --label personal
chatbridge profile add claude  --label work
chatbridge profile add chatgpt --label work

# 3. start a conversation
chatbridge convo new --title "Project design"

# 4. chat on account A (auto-grounded on current workspace files)
chatbridge ask <convId> "Help me design the module." --profile claude@personal

# 5. limit reached → switch to account B, continue the SAME thread
chatbridge switch <convId> --to claude@work
chatbridge ask <convId> "Continue where we left off."

# 6. let the model EDIT files in the workspace (with backups)
chatbridge ask <convId> "Refactor src/feature.js to use async/await." --allow-edits

# 7. or get a copy-paste resume block for manual continuation
chatbridge ask <convId> "..." --copy
```

> `CHATBRIDGE_PASSPHRASE` locks/unlocks the vault. If unset, you'll be prompted.

## Interactive dashboard (Internal ⇄ Interactive)

Launch the dashboard — a local web UI with a **toggle button** that shifts
between the **Internal** view (what the engine is actually sending: running
summary, turn attribution, file edits, context budget) and the **Interactive**
conversation view (chat composer, account selector, edit toggle).

```bash
chatbridge ui --port 4173     # open http://127.0.0.1:4173
```

The **⚡ Activate** button switches a selected conversation into Interactive mode.

### Inside the harness internal browser
When ChatBridge is used with Windows Harness, it is **mounted into the harness
server** (`server/index.js`) at **`/chatbridge`** — so it runs inside the
internal browser on the same origin, no separate port or tab needed:

```
http://127.0.0.1:38888/chatbridge
```

The mount (`chatbridge/src/harness-router.js`) reuses the same engine and
reuses the harness's per-user data directory. If the harness server was
already running, restart it once to pick up the `/chatbridge` route.

### File editing (workspace modifications)
The model may modify files in your active working directory when you pass
`--allow-edits` (or toggle "allow file edits" in the dashboard). It expresses
edits as explicit blocks, which ChatBridge applies safely:

- only paths **inside** the workspace are permitted (no traversal/symlink escape);
- every overwrite is **backed up** to `<dataDir>/backups/<conv>/<ts>/`;
- applied edits are recorded on the conversation for audit.

> `CHATBRIDGE_PASSPHRASE` locks/unlocks the vault. If unset, you'll be prompted.

### Real web providers — sign-in (Claude / ChatGPT)
The `web` adapter drives `claude.ai` / `chatgpt.com` with **puppeteer-core** against an installed browser (Edge by default). To avoid Google's anti-automation blocking, ChatBridge uses a **sign-in once, reuse forever** strategy:

```bash
# 1. Add a profile
chatbridge profile add claude --label work

# 2. Sign in ONCE in a real (headed) browser — Google OAuth fine
chatbridge profile signin claude@work
#    → signs in, then captures the session and encrypts it in the vault

# 3. Every future `ask` auto-authenticates using those captured cookies
chatbridge ask <convId> "Continue" --profile claude@work
```

Cookies are stored encrypted in the vault and re-applied on launch, so you are
not re-prompted to log in each time. Fallback: import a cookie export (Cookie-Editor
/ DevTools JSON) directly:

```bash
chatbridge profile add claude --label work --cookies ./claude-cookies.json
```

Set `CHATBRIDGE_BROWSER_CHANNEL=chrome` to use Chrome instead of Edge.
> The sign-in capture and web driving require a machine with Edge/Chrome installed.

### Supported providers
The bridge (and web adapter) recognizes these online chat sites:

| Provider | Site |
|---|---|
| Claude | `claude.ai` |
| ChatGPT | `chatgpt.com` |
| Gemini | `gemini.google.com/app` |
| Qwen | `chat.qwen.ai` |
| DeepSeek | `chat.deepseek.com` (official) / `deep-seek.ai` (no-login mirror) |

> Claude / Gemini / Qwen auto-detection and selection verification were performed on
> their live login/landing pages (graceful empty-state handling). DeepSeek message
> extraction was verified **end-to-end on an anonymous session** (`deep-seek.ai`
> mirror: `.msg.msg-user` / `.msg.msg-assistant`).

### DeepSeek — zero-login quick-start
The official `chat.deepseek.com` requires sign-in (in automated contexts it forces
`/sign_in`), but no-login mirrors (e.g. `deep-seek.ai`) allow immediate anonymous
chat:

```bash
# 1. Open https://deep-seek.ai/chat — no account, no sign-up
# 2. Inject the bridge (bookmarklet or via the dashboard "inject" buttons)
# 3. Chat; the ⛓ Bridge panel captures the thread for continuity
```

This gives a fully anonymous DeepSeek path with zero credentials — ideal as a
fallback when you don't want to log in (or hit limits on authenticated accounts).

### Constraints & honesty
- **Manual account switching.** We will not automate credential entry, solve CAPTCHAs, or rotate accounts to silently evade rate limits — that violates platform terms of service. The manual handoff gives you the same practical benefit without the compliance risk.
- **Context is re-seeded, not teleported.** A new account's model can't literally "remember" the old chat; ChatBridge reconstructs the thread from the canonical transcript. Full history is always on disk.
- **Selectors may drift** if claude.ai / chatgpt.com change their DOM — update the `PROVIDER_SPECS` map in `src/providers/web.js`.

## Testing

```bash
npm test     # 24 tests: context manager, store, cookies, edits, workspace reader, providers
npm run demo # offline end-to-end continuity demo (Account A → B)
```
