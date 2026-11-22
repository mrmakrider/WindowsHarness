# Upstream Sync & Feature Porting (Android → Windows)

Windows Harness is a **Windows-specific port** of [Sanuu7/AndroidHarness](https://github.com/Sanuu7/AndroidHarness)
— an Android/Kotlin application. Because the two codebases are fundamentally different
(Android/Kotlin/Gradle vs. Node.js/Express/Windows), a naive `git merge` of upstream
would be **destructive and meaningless**. This document explains the model that keeps
sync *safe* and turns upstream changes into *reviewable port candidates*.

## 1. The non-destructive model

There are **two separate git repositories** that are intentionally kept apart:

| Repo | Where | What it is |
| --- | --- | --- |
| **Windows Harness** | workspace root (`server/`, `public/`, …) | Your actual product. This is what you ship. |
| **Upstream mirror** | `temp_repo/` (gitignored) | A clean, read-only clone of AndroidHarness, used only for reference. |

Key rules:

- The upstream sync **never writes into the Windows working tree**.
- The only thing a sync ever touches is the **mirror** (`temp_repo/`), which is
  fast-forwarded to the latest upstream commit.
- `temp_repo/` is in `.gitignore` — it is not part of the Windows repo, so it can
  never be accidentally committed or shipped.
- This means the check for updates is **fully non-destructive by construction**: at
  worst you "advance the mirror", and the Windows code is untouched.

## 2. What "sync" actually does

- `npm run check-updates` — checks the GitHub API for new upstream commits and reports
  how far the mirror is behind.
- `npm run triage` — **fetches** the mirror (read-only), classifies every incoming
  commit, and writes a backlog state + a summary to the console.
- `npm run triage:write` — same, plus writes `docs/UPSTREAM-SYNC.md` (the port backlog
  manifest).
- The in-app **Repo Sync** tab (Preview Sync / Sync Now) also operates on the mirror
  only. `syncUpstream()` is guarded: it refuses to run when the mirror is dirty or
  diverged, and it only ever fast-forwards the mirror clone.

> [!IMPORTANT]
> **No upstream file is ever copied into `server/`, `public/`, or any other Windows
> source folder.** If a tool or script ever attempts to do so, treat it as a bug and
> stop it.

## 3. Why we port *features*, not files

The upstream is Kotlin/Gradle; the Windows app is Node.js. Copying Android source files
would produce broken code and behavior that depends on Android APIs. So we port the
**behavior** — the feature intent — and re-implement it in the Windows stack.

### Port categories

The triage classifier (`server/lib/upstreamTriage.js`) tags every changed file:

| Category | Meaning | Port action |
| --- | --- | --- |
| `docs` | Feature docs, changelog, FEATURES.md | **Best signal** — read these to learn what exists. |
| `schema` | JSON schemas / config | Often reusable as-is. |
| `android-code` | Kotlin/Java implementation | Port the **behavior** to the server, never the file. |
| `android-ui` | Android XML resources/layouts | Not reusable — ignore. |
| `android-build` | Gradle plumbing | Irrelevant to Node — ignore. |
| `ci` | GitHub workflows | Adapt the *concept* to a Windows runner. |
| `scripts` | Helper scripts | Review for platform-neutral logic. |
| `other` | Uncategorized | Review manually. |

## 4. Port workflow (repeatable)

1. `npm run triage:write` — regenerate the backlog manifest.
2. Open `docs/UPSTREAM-SYNC.md`; review the **port-worthy commits** (highest relevance).
3. For each candidate, open the actual upstream change in the mirror for detail:
   ```bash
   cd temp_repo
   git show <short-sha>
   ```
4. Re-implement the **feature** in the Windows codebase (server logic, UI, tools).
5. Mark the commit as handled by appending it to a `ported` list in
   `.harness-data/upstream-ports.json` (the `status` field per commit) — or simply
   note it in `docs/UPSTREAM-SYNC.md` and the changelog.
6. The next triage run only shows commits *after* the mirror's reviewed SHA, so already
   reviewed work doesn't reappear.

## 5. Safety guardrails

- `syncUpstream({ force: false })` **aborts** if the mirror working tree is dirty or
  if it diverged from upstream (unless `force` is explicitly passed — not recommended).
- The preview endpoint (`/api/upstream/preview`) and `previewSync()` let you see
  exactly what a sync would pull **before** applying anything.
- The triage pipeline is read-only against the Windows codebase; it only writes to
  `.harness-data/upstream-ports.json` and (optionally) the `docs/` report.

## 6. CLI reference

```bash
# Check if upstream (Android) has new commits
npm run check-updates

# Triage incoming commits → print summary + save backlog state
npm run triage

# Triage + write docs/UPSTREAM-SYNC.md manifest
npm run triage:write

# (Advanced) sync the mirror clone only, fast-forward
node server/scripts/check-updates.js --sync
```

## 7. State files

| Path | Purpose |
| --- | --- |
| `.harness-data/upstream-ports.json` | Persistent triage backlog (last reviewed SHA + classified commits). |
| `docs/UPSTREAM-SYNC.md` | Human-readable port backlog manifest (generated). |
| `temp_repo/` | The read-only upstream mirror (gitignored). |
