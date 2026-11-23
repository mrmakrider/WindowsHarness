import test from 'node:test';
import assert from 'node:assert/strict';

import {
  PROTOCOL_VERSION,
  parseClientToServerMessage,
  parseServerToClientEvent,
  startRunSchema,
  injectMessageSchema,
  cancelRunSchema,
  agentTextSchema,
  agentErrorSchema,
  contextCompactedSchema,
  browserViewportAckSchema,
  termOutputSchema,
  CHANNEL_BROWSER_FRAME,
  CHANNEL_TERMINAL_BYTES,
  buildBinaryFrame,
  parseBinaryFrame,
  isKnownChannel,
} from '../protocol/index.js';

test('protocol version sentinel is defined', () => {
  assert.match(PROTOCOL_VERSION, /^\d+\.\d+\.\d+$/);
});

test('start_run message parses (canonical shape)', () => {
  const msg = parseClientToServerMessage(
    JSON.stringify({
      type: 'start_run',
      payload: {
        sessionId: 'sess-1',
        prompt: 'build a thing',
        conversationType: 'auto',
        mediaOptions: { imageGen: 'agnes-image-2.5-flash', adaptiveMediaRouting: true },
        history: [{ role: 'user', content: 'hi' }],
        permissionMode: 'CONFIRM_ALL',
        agentMode: 'ACT',
        activeModel: 'claude-opus',
      },
    }),
  );
  assert.equal(msg.type, 'start_run');
  assert.equal(msg.payload.prompt, 'build a thing');
});

test('start_run requires a sessionId and prompt', () => {
  assert.throws(() =>
    parseClientToServerMessage(JSON.stringify({ type: 'start_run', payload: { prompt: '' } })),
  );
});

test('inject_message and cancel_run parse', () => {
  const inj = parseClientToServerMessage(
    JSON.stringify({ type: 'inject_message', payload: { sessionId: 's1', text: 'more' } }),
  );
  assert.equal(inj.type, 'inject_message');

  const cancel = parseClientToServerMessage(
    JSON.stringify({ type: 'cancel_run', payload: { sessionId: 's1' } }),
  );
  assert.equal(cancel.type, 'cancel_run');
});

test('unknown client message type is rejected', () => {
  assert.throws(() =>
    parseClientToServerMessage(JSON.stringify({ type: 'not_a_thing', payload: {} })),
  );
});

test('agent_text event parses', () => {
  const evt = parseServerToClientEvent(
    JSON.stringify({ type: 'agent_text', payload: { delta: 'Hello' } }),
  );
  assert.equal(evt.type, 'agent_text');
  assert.equal(evt.payload.delta, 'Hello');
});

test('agent_error event parses', () => {
  const evt = parseServerToClientEvent(
    JSON.stringify({ type: 'agent_error', payload: { message: 'boom' } }),
  );
  assert.equal(evt.type, 'agent_error');
});

test('context_compacted parses with optional numeric fields', () => {
  const evt = parseServerToClientEvent(
    JSON.stringify({
      type: 'context_compacted',
      payload: { epochCount: 3, newFacts: 4, utilization: { utilizationPct: 62 } },
    }),
  );
  assert.equal(evt.payload.epochCount, 3);
});

test('browser_viewport_ack requires numeric width/height', () => {
  const ok = parseServerToClientEvent(
    JSON.stringify({ type: 'browser_viewport_ack', payload: { width: 1280, height: 800 } }),
  );
  assert.equal(ok.payload.width, 1280);
  assert.throws(() =>
    parseServerToClientEvent(
      JSON.stringify({ type: 'browser_viewport_ack', payload: { width: 'big', height: 800 } }),
    ),
  );
});

test('term_output parses', () => {
  const evt = parseServerToClientEvent(
    JSON.stringify({ type: 'term_output', payload: { data: '\r\n$ ' } }),
  );
  assert.equal(evt.type, 'term_output');
});

test('unknown server event type is rejected', () => {
  assert.throws(() =>
    parseServerToClientEvent(JSON.stringify({ type: 'mystery', payload: {} })),
  );
});

// ── binary frames ────────────────────────────────────────────────────────────
test('binary frame round-trips browser and terminal channels', () => {
  const sessionId = 0x10203040;
  const browserPayload = new Uint8Array([0xff, 0xd8, 0xff, 0xe0]); // JPEG-ish
  const browserFrame = buildBinaryFrame(CHANNEL_BROWSER_FRAME, sessionId, browserPayload);
  const b = parseBinaryFrame(browserFrame);
  assert.equal(b.channelId, CHANNEL_BROWSER_FRAME);
  assert.equal(b.sessionTabId, sessionId);
  assert.deepEqual(Array.from(b.payload), Array.from(browserPayload));

  const termFrame = buildBinaryFrame(CHANNEL_TERMINAL_BYTES, 7, new Uint8Array([0x1b, 0x5b]));
  const t = parseBinaryFrame(termFrame);
  assert.equal(t.channelId, CHANNEL_TERMINAL_BYTES);
  assert.equal(t.sessionTabId, 7);
});

test('binary frame rejects malformed input', () => {
  assert.throws(() => parseBinaryFrame(new Uint8Array([0x01])), RangeError);
  assert.throws(() => parseBinaryFrame('not bytes'), TypeError);
});

test('known channel guard', () => {
  assert.equal(isKnownChannel(CHANNEL_BROWSER_FRAME), true);
  assert.equal(isKnownChannel(CHANNEL_TERMINAL_BYTES), true);
  assert.equal(isKnownChannel(0x7f), false);
});

test('schema helpers re-exported from barrel', () => {
  for (const schema of [startRunSchema, injectMessageSchema, cancelRunSchema,
    agentTextSchema, agentErrorSchema, contextCompactedSchema,
    browserViewportAckSchema, termOutputSchema]) {
    assert.equal(typeof schema.parse, 'function');
  }
});
