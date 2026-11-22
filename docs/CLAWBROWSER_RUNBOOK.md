# Clawbrowser Runbook (Windows Harness)

Operational knowledge for running and automating **Clawbrowser** via **clawctl**
on the Windows Harness host. Keep this updated whenever a new quirk or working
pattern is discovered.

## 1. Environment facts (assert these first)

- Host is **Windows on ARM64** (Snapdragon X Elite) running **x64 emulation**.
- `clawctl` binary: `C:\Users\m.duaibes\AppData\Local\Clawbrowser\bin\clawctl.exe`
  (on User PATH; use `$env:Path = (Machine) + ";" + (User)` to resolve in a fresh shell).
- Clawbrowser app: `...\Clawbrowser\Application\clawbrowser.exe`.
- **Always** use `--no-remote` for `start`/`rotate` — avoids the ffmpeg video
  streaming download and the CDP handshake flakiness under emulation.
- Profile used for automation: `work`.

## 2. Recovery (the #1 recurring failure)

`rotate`/`start` often report `ok` but leave the session **stopped** or the CDP
endpoint unreachable. Use the helper that waits until the session is actually ready:

```powershell
powershell -File .\scripts\claw-recover.ps1              # start if needed
powershell -File .\scripts\claw-recover.ps1 -Rotate      # fresh exit IP
```

Manual fallback sequence:

```powershell
clawctl rotate --no-remote --timeout 90s     # if that fails/timeouts:
clawctl start --no-remote --timeout 120s     # just start fresh
clawctl status                                # expect status=running + endpoint
```

## 3. MCP integration (Windows Harness hub)

- Clawbrowser is a **stdio MCP server** in the harness hub: id `clawbrowser`,
  `clawctl.exe mcp --profile work`, **37 tools**, auto-connected.
- Hub API on port `38888`:
  - `GET  /api/mcp/servers`
  - `GET  /api/mcp/tools`
  - `POST /api/mcp/call`  body `{serverId:"clawbrowser", tool, args}`
- Tools default to session `default`; a `default`/`work` alias was created at
  `~\.local\state\clawbrowser\default\state.env` so raw calls resolve to the live
  work session **without** passing `profile`. Still safest to pass `profile:"work"`.
- Reusable worker module: `scripts/claw-mcp-worker.ps1` (dot-source for functions;
  `-Demo` runs a self-test).

**MCP tool-list (brief):** doctor, start, rotate, status, proxy_traffic_status,
endpoint, stop, verify, open, open_url, tabs_list, tabs_activate, tabs_close,
profiles_create/list/inspect/rm, mobile_*, extensions_install, state, click, input,
press, select, scroll, wait, screenshot, dismiss, captcha_solve.

## 4. DeepSeek chat (web UI)

- Sign-in: `chat.deepseek.com/sign_in`. The page uses **hCaptcha** (sitekey
  `352e5376-…`). The captcha only appears **after submitting credentials**.
- **Known failure:** "Application error: a client-side exception has occurred"
  = `ChunkLoadError` caused by AWS CloudFront/CloudAF serving a **challenge**
  (HTTP 202, `x-amzn-waf-action: challenge`) for the `.js` chunks instead of the
  file. **Fix: rotate to a fresh exit IP** (`clawctl rotate --no-remote`).
- Chat automation (once logged in), via the live page:
  ```powershell
  clawctl input <textarea-id> "your message"      # type (id from `clawctl state`)
  clawctl press Enter                              # send
  # wait ~10-20s, then read the reply:
  clawctl eval "JSON.stringify(document.body.innerText.slice(-1500))"
  ```
- DeepThink / Search toggles are buttons on the page; locate and click with
  `clawctl click <id>`.

## 5. Captcha automation

- `clawctl captcha detect` — detect without solving.
- `clawctl captcha auto` / `click-and-solve` — attempt auto-solve.
- **Image/hCaptcha challenges require a third-party solver key**
  (2captcha or capmonster). The built-in `captcha-service` backend is currently
  **not** configured (returns 404). Without a provider key, image challenges
  cannot be solved programmatically; use the in-browser audio solver
  (`captcha audio-solve`) only where supported.

## 6. Security notes

- The harness MCP hub stores server configs in `.harness-data/mcp_servers.json`
  (HMAC-guarded). Update through the API (`PUT /api/mcp/servers/:id`) so the
  HMAC stays valid.
- **Never** leave real API tokens in that file. A leaked GitHub PAT was scrubbed
  (2026-11). Re-add secrets via env vars or the local Secret Box pattern
  (`scripts/secret-box-github.mjs`, port 8731, avoids echoing into chat).
- `secret_scan` for the workspace will flag test fixtures in `bench-tmp/`
  (mocks like `sk-abc…`, `ghp_ab…6789`) — those are not real credentials.

## 7. Performance

- This host frequently runs under **severe memory pressure** (≤5% free RAM).
  Slow page loads are usually local (paging/emulation), not the network.
  Direct HTTP to a site can be <2s while in-browser load takes ~36s.
- Remedies: close heavy apps (IDE, extra Edge WebView2 instances), keep fewer
  browser tabs open, prefer `--no-remote`.
