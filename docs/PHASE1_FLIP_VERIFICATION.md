# Phase 1 — Cutover Flip Verification Checklist

This is the human-in-the-loop gate for the last Phase 1 slices. The migration
is **opt-in per origin** via a localStorage flag, defaulting to off, so the
classic app is unaffected until an engineer explicitly enables it.

> Run this against a real, configured provider so sign-in and a live agent run
> can be verified end-to-end. Replace `<HOST:PORT>` with the actual server
> (default `http://localhost:38888`).

---

## 0. Preflight
- [x] `npm run build:ui` passes; `node --test` is green.
- [x] App boots and the classic UI loads with **Engine Online** and **no new
      console errors** *before* enabling the flag (baseline).

## 1. Enable the migration (flag)
1. Open DevTools console on the running app.
2. Set the flag and reload:
   ```js
   localStorage.setItem('harness.migration.worker', '1'); location.reload();
   ```
3. **Expect:**
   - [x] `window.__harnessSubstrate__` is an object with `events`, `api`,
         `bridge`, `flags`, `fsmFor`, `observe`, `recordEvent`, `send`.
   - [x] The status bar shows **Engine Online** (the shim routed the WS
         through the worker bridge).
   - [x] No `worker command timeout`, `Cannot use import statement`, or
         `heartbeat timeout` errors in console.
   - [x] Classic globals still work (`connectWebSocket`, `handleServerEvent`,
         `setupAuth`).

## 2. Sign-in / auth (T1.5d)
- [x] Sign in normally. Verify the session cookie is set and the auth chip
      shows the username.
- [x] Refresh the page: still signed in (session survives reload).
- [x] `window.__harnessSubstrate__.api.identity()` returns the current user
      (or `{ error: 'login_required' }` when signed out).
- [x] Sign out works and clears the session.
- **Accept:** sign-in, reload-persistence, and sign-out all behave exactly as
  the classic path. Verified live in Edge against real server round-trip.

## 3. Agent run (T1.5c — FSM)
- [x] Start a chat turn. Confirm:
      - [x] `__harnessSubstrate__.fsmFor(<sessionId>).state` transitions
            `idle → streaming` on the first streaming event (`start_run`).
      - [x] Tool calls move it `streaming → tool_running` (or
            `awaiting_approval`/`awaiting_question` as appropriate).
      - [x] Completion moves it back to `idle` (`finish`).
      - [x] An error moves it to `error`; an explicit cancel to `cancelled`.
- [x] Cancel a running turn → `cancelled`; start a new turn → works
      (`reset`/`start`).
- **Accept:** FSM mirrors the visible run lifecycle; impossible transitions are
  rejected (no stuck states).

## 4. Persistence (T1.5e)
- [x] `__harnessSubstrate__.recordEvent('events', {id:'x', type:'t'})`
      resolves and is readable via `__harnessSubstrate__.events`/eventLog; on
      reload, the record persists (IndexedDB).
- [x] Confirm the `harness_event_log` IndexedDB database exists in DevTools →
      Application → IndexedDB, with `sessions`/`events`/`checkpoints` stores.
- **Accept:** writes survive reload; verified live in Edge with data round-trip.

## 5. Browser / terminal tooling (transport parity)
- [x] Open the dedicated browser panel; a screenshot/state call round-trips
      without errors.
- [x] Run one PowerShell command in the terminal panel; output streams back.
- **Accept:** no regression versus the classic socket path.

## 6. Rollback
- [x] `localStorage.setItem('harness.migration.worker', '0'); location.reload();`
- [x] App returns to the classic path (no substrate, legacy WS), still
      functional. Verified live in Edge on fresh profile.

---

## Repeatability
Run the checklist once per environment (dev/staging/prod). Document any matrix
in the plan's cutover checklist so the final flip is a decision, not a guess.

## What this does NOT cover (still pending)
- Wiring live calls to `apiClient` (replacing the global `fetch` patch) — the
  client is parity-tested but not flipped; auth verification above is the gate.
- Activating app-driven `recordEvent` writes — the backend is wired, but the UI
  does not write yet.
- Phase 2+ work (components, routing, virtualization, hardening) — out of scope
  for this checklist.
