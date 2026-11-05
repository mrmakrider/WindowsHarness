# Browser Controller Audit & Follow-up

Scope: `server/browser/browserController.js`.

**Engine (current):** rebuilt from scratch on **Playwright core 1.64** (Microsoft Edge via resolved executablePath, headless by default). Reliability comes from Playwright's actionability auto-waiting (visible / stable / receives-events / enabled). Live preview screencast uses a CDP session (`context.newCDPSession`). Puppeteer is no longer used.

Audited against upstream AndroidHarness `BrowserController.kt` / `ArtifactWebView.kt` patterns.

## Fixed (committed)

| # | Finding | Resolution |
| --- | --- | --- |
| 1 | `navigate` reported success even when navigation threw (non-blank URL). | `success` now requires no nav error. |
| 2 | JS dialogs were auto-accepted (could confirm destructive prompts). | Default is now **dismiss/suppress**; auto-accept is opt-in via `setAutoAcceptDialogs(true)` or env `BROWSER_AUTOACCEPT_DIALOGS=true`. |
| 3 | `browser_type` clearing set `value` directly (React/Vue didn't see it). | Native value setter + `input`/`change` events. |
| 4 | `--disable-web-security` + `--allow-running-insecure-content` always on. | **Configurable and OFF by default.** `setDisableWebSecurity(true)` or env `BROWSER_DISABLE_WEB_SECURITY=true` re-enables. Flipped after verifying localhost HTTP + same-origin fetch and `file://` rendering with a real headless-Edge integration test. |
| 5 | Three writers raced on `.harness/screenshots/latest.png`. | All writes serialized through `_serializeWrite`. |
| 6 | `click`/`type` reused stale `latestState` coordinates. | Re-query live DOM via `_elementCoordsById`. |
| 7 | CDP session not validated after tab switches. | `ensureCDP` rebinds when the session's page differs (stale session detached, fresh one created, screencast restarted). |
| 8 | Concurrent `ensureBrowser()` could launch multiple browsers. | Single-flight launch via `_launchPromise`. |
| 9 | Unexpected disconnect left browser processes un-cleaned. | Best-effort `process().kill()` unless `close()` was intentional. |

## Remaining recommendations (not applied)

- **Per-origin CORS policy.** Prefer a per-page approach (e.g., `page.setBypassCSP` scoped to workspace hosts) over a global launch flag. Enforced in `page.setBypassCSP(true)` today; consider restricting it to the workspace origin. (The global launch flag is now OFF by default; re-enabling is opt-in only for `file://` cross-origin XHR needs.)
- **Dialogs:** consider a per-site allow-list for auto-accept instead of a global switch.
- **Real-browser integration test** in CI: launch a headless Edge against a local fixture page and exercise navigate/click/type/drag/wait to cover the fixed paths end-to-end (the unit tests here stub the page).
- **Launch/profile reuse:** reuse a dedicated Edge user-data-dir to keep session state across runs; guard against zombie profiles left by force-kills.

## Test coverage

`tests/browser-controller.test.js` (8 unit tests): URL resolution, navigate success/failure semantics, fresh-coordinate helper, serialized writes, default flags/setters, single-flight launch, and CDP rebind.

`tests/browser.integration.test.js` (2 real-browser tests, skip when Edge/Chrome absent): headless-Edge launch with the security bypass OFF — localhost HTTP + same-origin fetch succeeds, and a `file://` workspace page renders.

