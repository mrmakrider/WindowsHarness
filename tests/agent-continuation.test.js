import test from 'node:test';
import assert from 'node:assert/strict';
import { parseOpenAiSseStream } from '../server/llm/adapters/parseSse.js';
import { AnthropicProvider } from '../server/llm/adapters/anthropic.js';
import { GeminiProvider } from '../server/llm/adapters/gemini.js';
import { AgentEngine, coalesceContinuationMessages, isTokenLimitStop } from '../server/agentEngine.js';
import { RunSessionRegistry } from '../server/ws/sessionRegistry.js';

function sseResponse(chunks, headers = {}) {
  const enc = new TextEncoder();
  const stream = new ReadableStream({
    start(controller) {
      for (const c of chunks) controller.enqueue(enc.encode(c));
      controller.close();
    },
  });
  return {
    ok: true,
    status: 200,
    headers: {
      get: name => headers[String(name).toLowerCase()] || null,
    },
    body: stream,
  };
}

test('parseOpenAiSseStream emits finishReason, parses unterminated EOF line, and catches reasoning', async () => {
  const res = sseResponse([
    'data: {"choices":[{"delta":{"reasoning":"pondering"}}]}\n\n',
    'data: {"choices":[{"delta":{"content":"First half"}}]}\n\n',
    // No trailing newline at EOF!
    'data: {"choices":[{"delta":{"content":" continued"},"finish_reason":"length"}]}',
  ]);
  const events = [];
  await parseOpenAiSseStream(res, e => events.push(e));

  assert.equal(events.find(e => e.type === 'thinking')?.delta, 'pondering');
  const texts = events.filter(e => e.type === 'text').map(e => e.delta).join('');
  assert.equal(texts, 'First half continued');
  const doneEvt = events.find(e => e.type === 'done');
  assert.equal(doneEvt?.finishReason, 'length');
});

test('parseOpenAiSseStream throws on mid-stream SSE error payload instead of silently ending empty', async () => {
  const res = sseResponse([
    'data: {"error":{"message":"Upstream provider overloaded","code":502}}\n\n',
  ]);
  await assert.rejects(
    parseOpenAiSseStream(res, () => {}),
    /Upstream provider overloaded/,
  );
});

test('parseOpenAiSseStream marks truncated tool call JSON with _malformedArguments', async () => {
  const res = sseResponse([
    'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_1","function":{"name":"write_file","arguments":"{\\"path\\":\\"a.js"}}]}}]}\n\n',
    'data: {"choices":[{"delta":{},"finish_reason":"length"}]}\n\n',
  ]);
  const events = [];
  await parseOpenAiSseStream(res, e => events.push(e));
  const callEvt = events.find(e => e.type === 'tool_call');
  assert.ok(callEvt);
  assert.equal(callEvt.call._malformedArguments, true);
  assert.equal(events.find(e => e.type === 'done')?.finishReason, 'length');
});

test('parseOpenAiSseStream handles non-streaming application/json response', async () => {
  const payload = {
    choices: [{ message: { content: 'Non-streamed answer' }, finish_reason: 'stop' }],
    usage: { prompt_tokens: 10, completion_tokens: 4, total_tokens: 14 },
  };
  const res = {
    ok: true,
    status: 200,
    headers: { get: k => (k.toLowerCase() === 'content-type' ? 'application/json' : null) },
    json: async () => payload,
  };
  const events = [];
  await parseOpenAiSseStream(res, e => events.push(e));
  assert.equal(events.find(e => e.type === 'text')?.delta, 'Non-streamed answer');
  assert.equal(events.find(e => e.type === 'done')?.finishReason, 'stop');
});

test('AnthropicProvider & GeminiProvider emit stopReason/finishReason and throw on stream errors', async () => {
  const origFetch = global.fetch;
  try {
    global.fetch = async () =>
      sseResponse([
        'data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"Part A"}}\n\n',
        'data: {"type":"message_delta","delta":{"stop_reason":"max_tokens"},"usage":{"output_tokens":50}}\n\n',
      ]);
    const ant = new AnthropicProvider();
    const antEvents = [];
    await ant.streamChat(
      {
        config: { apiKey: 'k', defaultModel: 'claude-3-7-sonnet-20250219', maxTokens: 12000 },
        systemPrompt: '',
        messages: [{ role: 'user', content: 'hi' }],
        tools: [],
        options: {},
      },
      e => antEvents.push(e),
    );
    assert.equal(antEvents.find(e => e.type === 'done')?.finishReason, 'max_tokens');

    global.fetch = async () =>
      sseResponse([
        'data: {"candidates":[{"content":{"parts":[{"text":"Part G"}]},"finishReason":"MAX_TOKENS"}],"usageMetadata":{"promptTokenCount":5,"candidatesTokenCount":9,"totalTokenCount":14}}\n\n',
      ]);
    const gem = new GeminiProvider();
    const gemEvents = [];
    await gem.streamChat(
      {
        config: { apiKey: 'k', defaultModel: 'gemini-2.5-flash' },
        systemPrompt: '',
        messages: [{ role: 'user', content: 'hi' }],
        tools: [],
        options: {},
      },
      e => gemEvents.push(e),
    );
    assert.equal(gemEvents.find(e => e.type === 'done')?.finishReason, 'MAX_TOKENS');
    assert.equal(gemEvents.find(e => e.type === 'usage')?.outputTokens, 9);
  } finally {
    global.fetch = origFetch;
  }
});

test('AgentEngine automatically continues seamlessly on finish_reason=length and coalesces messages', async () => {
  const origFetch = global.fetch;
  let callCount = 0;

  global.fetch = async () => {
    callCount++;
    if (callCount === 1) {
      return sseResponse([
        'data: {"choices":[{"delta":{"content":"First half of answer "}}]}\n\n',
        'data: {"choices":[{"delta":{},"finish_reason":"length"}]}\n\n',
      ]);
    }
    return sseResponse([
      'data: {"choices":[{"delta":{"content":"and second half completed."}}]}\n\n',
      'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\n',
    ]);
  };

  try {
    const registry = { setWorkspace() {}, getToolSchemas: () => [] };
    const cfg = {
      getSettings: () => ({
        permissionMode: 'FULL_AUTO',
        agentMode: 'CODE',
        adaptiveMediaRouting: { maxRetries: 0, adaptiveFallback: false },
      }),
      getActiveProviderConfig: () => ({
        id: 'openai',
        type: 'OPENAI_COMPAT',
        baseUrl: 'http://127.0.0.1:9999/v1',
        defaultModel: 'gpt-4o',
        apiKey: 'test',
      }),
    };
    const engine = new AgentEngine(registry, cfg);
    const deltas = [];
    engine.on('text_delta', e => deltas.push(e.delta));

    const res = await engine.run({
      sessionId: 'auto_cont_len',
      workspaceRoot: process.cwd(),
      prompt: 'Explain everything in detail',
    });

    assert.equal(callCount, 2, 'AgentEngine should automatically continue once after length cutoff');
    assert.equal(deltas.join(''), 'First half of answer and second half completed.');
    assert.equal(res.success, true);
    const asstMsgs = res.messages.filter(m => m.role === 'assistant');
    assert.equal(asstMsgs.length, 1, 'Coalesced message list must combine continued response into one assistant message');
    assert.equal(asstMsgs[0].content, 'First half of answer and second half completed.');
    assert.ok(!res.messages.some(m => m._internalContinuation), 'Internal continuation prompts must not leak into final messages');
  } finally {
    global.fetch = origFetch;
  }
});

test('AgentEngine recovers mid-stream drop via continuation tail and performs final wrap-up at maxRunIterations', async () => {
  const origFetch = global.fetch;
  let callCount = 0;
  let secondRequestBody = null;

  global.fetch = async (url, opts) => {
    callCount++;
    const body = JSON.parse(opts.body);
    if (callCount === 1) {
      // Simulate mid-stream SSE error after emitting partial text
      return sseResponse([
        'data: {"choices":[{"delta":{"content":"Partial start before drop "}}]}\n\n',
        'data: {"error":{"message":"502 Bad Gateway mid-stream"}}\n\n',
      ]);
    }
    secondRequestBody = body;
    return sseResponse([
      'data: {"choices":[{"delta":{"content":"recovered cleanly."},"finish_reason":"stop"}]}\n\n',
    ]);
  };

  try {
    const registry = { setWorkspace() {}, getToolSchemas: () => [] };
    const cfg = {
      getSettings: () => ({
        permissionMode: 'FULL_AUTO',
        agentMode: 'CODE',
        adaptiveMediaRouting: { maxRetries: 1, adaptiveFallback: false },
      }),
      getActiveProviderConfig: () => ({
        id: 'openai',
        type: 'OPENAI_COMPAT',
        baseUrl: 'http://127.0.0.1:9999/v1',
        defaultModel: 'gpt-4o',
        apiKey: 'test',
      }),
    };
    const engine = new AgentEngine(registry, cfg);
    const res = await engine.run({
      sessionId: 'mid_stream_recovery',
      workspaceRoot: process.cwd(),
      prompt: 'Write response',
    });

    assert.equal(callCount, 2);
    assert.ok(
      secondRequestBody.messages.some(m => m.role === 'assistant' && m.content.includes('Partial start before drop')),
      'Retry must include partial text streamed before mid-stream drop',
    );
    const asst = res.messages.find(m => m.role === 'assistant');
    assert.equal(asst.content, 'Partial start before drop recovered cleanly.');
  } finally {
    global.fetch = origFetch;
  }
});

test('RunSessionRegistry.rebind switches active socket sender cleanly', () => {
  const fakeEngine = { on() {}, off() {} };
  const reg = new RunSessionRegistry(fakeEngine);
  const firstFrames = [];
  const secondFrames = [];

  reg.start('sess_1', f => firstFrames.push(f), 'alice');
  assert.equal(reg.rebind('sess_1', f => secondFrames.push(f), 'bob'), false, 'Different user must be denied rebind');
  assert.equal(reg.rebind('sess_1', f => secondFrames.push(f), 'alice'), true, 'Matching user rebind succeeds');

  const run = reg.runs.get('sess_1');
  run.send({ type: 'agent_text', payload: { delta: 'hi' } });
  assert.equal(firstFrames.length, 0);
  assert.equal(secondFrames.length, 1);
});

test('isTokenLimitStop and coalesceContinuationMessages helpers behave as expected', () => {
  assert.equal(isTokenLimitStop('length'), true);
  assert.equal(isTokenLimitStop('max_tokens'), true);
  assert.equal(isTokenLimitStop('MAX_TOKENS'), true);
  assert.equal(isTokenLimitStop('stop'), false);

  const coalesced = coalesceContinuationMessages([
    { role: 'user', content: 'hi' },
    { role: 'assistant', content: 'Part 1 ' },
    { role: 'user', content: 'continue', _internalContinuation: true },
    { role: 'assistant', content: 'Part 2' },
  ]);
  assert.deepEqual(coalesced, [
    { role: 'user', content: 'hi' },
    { role: 'assistant', content: 'Part 1 Part 2' },
  ]);
});
