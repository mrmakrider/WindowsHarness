# protocol/ — Shared Wire-Protocol Contract

The single source of truth (Phase 0.5 freeze) for the Windows Harness wire
protocol, consumed by both `server/` and (in future phases) `public/src/`.

## What's here

| Path | Contents |
|---|---|
| `ws/clientToServer.js` | Zod schemas for messages the web client sends to the server (e.g. `start_run`, `inject_message`, `cancel_run`, `resolve_approval`, terminal & browser control). Discriminated union: `ClientToServerMessage`. |
| `ws/serverToClient.js` | Zod schemas for events the server emits (e.g. `agent_text`, `agent_tool_start`, `browser_frame`, `context_usage`, `term_output`). Discriminated union: `ServerToClientEvent`. |
| `rest/dto.js` | REST DTO schemas for the `/api/*` surface (identity, settings, sessions, history, cost, skills). |
| `binary/frames.js` | Multiplexed binary frame format for high-bandwidth streams (browser screencast frames, terminal bytes) so they never block the JSON control channel. |
| `version.js` | `PROTOCOL_VERSION` sentinel.

## Usage

```js
import { parseServerToClientEvent, parseBinaryFrame } from '../protocol/index.js';

// Server-side: validate an inbound socket event against the client->server contract.
const msg = parseClientToServerMessage(JSON.parse(raw));

// Client-side: validate an outbound event against the server->client contract.
const evt = parseServerToClientEvent(payload);

// Binary frames for screencast / terminal bytes.
const frame = buildBinaryFrame(CHANNEL_BROWSER_FRAME, sessionTabId, webpBytes);
const { channelId, sessionTabId, payload } = parseBinaryFrame(frame);
```

## Contract discipline

- Payloads carrying opaque engine data (tool output, browser DOM, approval/UI
  state) validate their **packet envelope** and keep nested fields passthrough.
- Add/rename a field here **first**, then update the server emitter and client
  consumer. Dev-mode runtime validation (wired in Phase 1) will flag drift.
- Bump `PROTOCOL_VERSION` on any breaking change.
