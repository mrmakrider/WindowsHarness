import test from 'node:test';
import assert from 'node:assert/strict';
import { formatOpenAiMessages, GeminiProvider } from '../server/llm/providers.js';

test('formatOpenAiMessages: folds mid-history system messages into leading system prompt', () => {
  const systemPrompt = 'You are a test assistant.';
  const messages = [
    { role: 'user', content: 'hello' },
    { role: 'assistant', content: 'hi there' },
    { role: 'system', content: 'Compacted earlier: user asked about database indexing.' },
    { role: 'user', content: 'continue' },
    { role: 'system', content: 'Note: user switched to dark mode.' },
    { role: 'assistant', content: 'will do' },
  ];

  const formatted = formatOpenAiMessages(systemPrompt, messages);

  // Exactly one system message, placed at index 0
  const systemMessages = formatted.filter(m => m.role === 'system');
  assert.equal(systemMessages.length, 1);
  assert.equal(formatted[0].role, 'system');

  // Both notes are preserved inside the leading prompt
  assert.ok(formatted[0].content.startsWith('You are a test assistant.'));
  assert.ok(formatted[0].content.includes('Compacted earlier: user asked about database indexing.'));
  assert.ok(formatted[0].content.includes('Note: user switched to dark mode.'));

  // Remaining messages preserve their non-system roles and order
  const nonSystemRoles = formatted.slice(1).map(m => m.role);
  assert.deepEqual(nonSystemRoles, ['user', 'assistant', 'user', 'assistant']);
});

test('formatOpenAiMessages: blank system notes are ignored without breaking prompt', () => {
  const systemPrompt = 'Base prompt';
  const messages = [
    { role: 'system', content: '   ' },
    { role: 'user', content: 'hello' },
  ];
  const formatted = formatOpenAiMessages(systemPrompt, messages);
  assert.equal(formatted.length, 2);
  assert.equal(formatted[0].role, 'system');
  assert.equal(formatted[0].content, 'Base prompt');
  assert.equal(formatted[1].role, 'user');
});

test('formatOpenAiMessages: works when initial systemPrompt is empty but notes exist', () => {
  const messages = [
    { role: 'system', content: 'Session started from checkpoint' },
    { role: 'user', content: 'status' },
  ];
  const formatted = formatOpenAiMessages('', messages);
  assert.equal(formatted.length, 2);
  assert.equal(formatted[0].role, 'system');
  assert.ok(formatted[0].content.includes('Session started from checkpoint'));
  assert.equal(formatted[1].role, 'user');
});

test('GeminiProvider: emits parametersJsonSchema and formats multi-turn tool calling', async () => {
  let capturedBody = null;
  const originalFetch = global.fetch;

  global.fetch = async (url, options) => {
    capturedBody = JSON.parse(options.body);
    // Return minimal SSE response
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(
          new TextEncoder().encode('data: {"candidates":[{"content":{"parts":[{"text":"Done"}]}}]}\n\n'),
        );
        controller.close();
      },
    });
    return {
      ok: true,
      status: 200,
      body: stream,
    };
  };

  try {
    const provider = new GeminiProvider();
    const tools = [
      {
        name: 'http_request',
        description: 'Send HTTP request with dictionary headers',
        parameters: {
          type: 'object',
          properties: {
            url: { type: 'string' },
            headers: {
              type: 'object',
              additionalProperties: { type: 'string' },
            },
          },
          required: ['url'],
        },
      },
    ];

    const messages = [
      { role: 'user', content: 'fetch https://example.com' },
      {
        role: 'assistant',
        content: 'fetching now',
        toolCalls: [
          {
            id: 'call_1',
            name: 'http_request',
            arguments: JSON.stringify({ url: 'https://example.com', headers: { Authorization: 'Bearer token' } }),
          },
        ],
      },
      {
        role: 'tool',
        toolCallId: 'call_1',
        toolName: 'http_request',
        content: JSON.stringify({ status: 200, body: 'OK' }),
      },
    ];

    const events = [];
    await provider.streamChat(
      {
        config: { apiKey: 'test-key', defaultModel: 'gemini-2.5-flash' },
        systemPrompt: 'System instructions',
        messages,
        tools,
        options: {},
      },
      e => events.push(e),
    );

    assert.ok(capturedBody, 'request body must be captured');

    // Verify tools schema has parametersJsonSchema, NOT parameters
    const decls = capturedBody.tools[0].functionDeclarations;
    assert.equal(decls.length, 1);
    assert.equal(decls[0].name, 'http_request');
    assert.equal(decls[0].parameters, undefined, 'typed parameters field must not be present');
    assert.ok(decls[0].parametersJsonSchema, 'parametersJsonSchema must be present');
    assert.equal(decls[0].parametersJsonSchema.properties.headers.additionalProperties.type, 'string');

    // Verify multi-turn tool calling contents
    const contents = capturedBody.contents;
    assert.equal(contents.length, 3);

    // Turn 1: user text
    assert.equal(contents[0].role, 'user');
    assert.equal(contents[0].parts[0].text, 'fetch https://example.com');

    // Turn 2: model with functionCall
    assert.equal(contents[1].role, 'model');
    const fnCallPart = contents[1].parts.find(p => p.functionCall);
    assert.ok(fnCallPart, 'model turn must have functionCall part');
    assert.equal(fnCallPart.functionCall.name, 'http_request');
    assert.equal(fnCallPart.functionCall.args.url, 'https://example.com');

    // Turn 3: user with functionResponse
    assert.equal(contents[2].role, 'user');
    const fnRespPart = contents[2].parts.find(p => p.functionResponse);
    assert.ok(fnRespPart, 'tool turn must have functionResponse part');
    assert.equal(fnRespPart.functionResponse.name, 'http_request');
    assert.equal(fnRespPart.functionResponse.response.status, 200);

    // Verify stream received "Done"
    assert.ok(events.some(e => e.type === 'text' && e.delta === 'Done'));
  } finally {
    global.fetch = originalFetch;
  }
});

test('GeminiProvider: preserves thoughtSignature from streaming functionCall parts', async () => {
  const originalFetch = global.fetch;
  const events = [];

  global.fetch = async () => {
    const stream = new ReadableStream({
      start(controller) {
        const sse =
          'data: {"candidates":[{"content":{"parts":[' +
          '{"functionCall":{"name":"read_file","args":{"path":"a.txt"}},' +
          '"thoughtSignature":"sig-ABC-123"}]}}]}\n\n';
        controller.enqueue(new TextEncoder().encode(sse));
        controller.close();
      },
    });
    return { ok: true, status: 200, body: stream };
  };

  try {
    const provider = new GeminiProvider();
    await provider.streamChat(
      {
        config: { apiKey: 'test-key', defaultModel: 'gemini-2.5-flash' },
        systemPrompt: '',
        messages: [{ role: 'user', content: 'read a.txt' }],
        tools: [],
        options: {},
      },
      e => events.push(e),
    );

    const callEvt = events.find(e => e.type === 'tool_call');
    assert.ok(callEvt, 'expected a tool_call event');
    assert.equal(callEvt.call.name, 'read_file');
    assert.equal(callEvt.call.thoughtSignature, 'sig-ABC-123', 'thoughtSignature must ride on the call');
  } finally {
    global.fetch = originalFetch;
  }
});

test('GeminiProvider: echoes thoughtSignature back on functionCall parts in history', async () => {
  let capturedBody = null;
  const originalFetch = global.fetch;

  global.fetch = async (url, options) => {
    capturedBody = JSON.parse(options.body);
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(
          new TextEncoder().encode('data: {"candidates":[{"content":{"parts":[{"text":"ok"}]}}]}\n\n'),
        );
        controller.close();
      },
    });
    return { ok: true, status: 200, body: stream };
  };

  try {
    const provider = new GeminiProvider();
    const messages = [
      { role: 'user', content: 'list files' },
      {
        role: 'assistant',
        content: 'checking now',
        toolCalls: [
          {
            id: 'call_99',
            name: 'list_dir',
            arguments: '{}',
            thoughtSignature: 'sig-XYZ-999',
          },
        ],
      },
      { role: 'tool', toolCallId: 'call_99', toolName: 'list_dir', content: '[]' },
    ];

    await provider.streamChat(
      {
        config: { apiKey: 'test-key', defaultModel: 'gemini-2.5-flash' },
        systemPrompt: '',
        messages,
        tools: [{ name: 'list_dir', description: 'List', parameters: { type: 'object', properties: {} } }],
        options: {},
      },
      () => {},
    );

    const modelTurn = capturedBody.contents.find(c => c.role === 'model');
    const fnCallPart = modelTurn.parts.find(p => p.functionCall);
    assert.ok(fnCallPart, 'model turn must carry a functionCall part');
    assert.equal(
      fnCallPart.thoughtSignature,
      'sig-XYZ-999',
      'thoughtSignature must be echoed back on the functionCall part',
    );
  } finally {
    global.fetch = originalFetch;
  }
});

test('GeminiProvider: parallel function calls in history inherit turn thoughtSignature and fallback', async () => {
  let capturedBody = null;
  const originalFetch = global.fetch;

  global.fetch = async (url, options) => {
    capturedBody = JSON.parse(options.body);
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(
          new TextEncoder().encode('data: {"candidates":[{"content":{"parts":[{"text":"ok"}]}}]}\n\n'),
        );
        controller.close();
      },
    });
    return { ok: true, status: 200, body: stream };
  };

  try {
    const provider = new GeminiProvider();
    // Simulated parallel calls: call_1 has thoughtSignature, call_2 and call_3 (todo_write at position 2) do not
    const messages = [
      { role: 'user', content: 'run parallel tools' },
      {
        role: 'assistant',
        content: 'running tools',
        toolCalls: [
          { id: 'c1', name: 'read_file', arguments: '{"path":"a.txt"}', thoughtSignature: 'sig-PARALLEL-123' },
          { id: 'c2', name: 'list_dir', arguments: '{}' },
          { id: 'c3', name: 'todo_write', arguments: '{"todos":[]}' },
        ],
      },
      { role: 'tool', toolCallId: 'c1', toolName: 'read_file', content: '{}' },
      { role: 'tool', toolCallId: 'c2', toolName: 'list_dir', content: '[]' },
      { role: 'tool', toolCallId: 'c3', toolName: 'todo_write', content: '{"success":true}' },
    ];

    await provider.streamChat(
      {
        config: { apiKey: 'test-key', defaultModel: 'gemini-3.8-flash' },
        systemPrompt: '',
        messages,
        tools: [],
        options: {},
      },
      () => {},
    );

    const modelTurn = capturedBody.contents.find(c => c.role === 'model');
    const fnParts = modelTurn.parts.filter(p => p.functionCall);
    assert.equal(fnParts.length, 3, 'all 3 function calls must be present in model turn');
    // First call has original signature
    assert.equal(fnParts[0].thoughtSignature, 'sig-PARALLEL-123');
    // Second and third calls (including todo_write at position 2) inherit turn signature instead of being undefined
    assert.equal(fnParts[1].thoughtSignature, 'sig-PARALLEL-123');
    assert.equal(fnParts[2].thoughtSignature, 'sig-PARALLEL-123');
  } finally {
    global.fetch = originalFetch;
  }
});

test('GeminiProvider: tool calls without any thoughtSignature fallback to skip_thought_signature_validator', async () => {
  let capturedBody = null;
  const originalFetch = global.fetch;

  global.fetch = async (url, options) => {
    capturedBody = JSON.parse(options.body);
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(
          new TextEncoder().encode('data: {"candidates":[{"content":{"parts":[{"text":"ok"}]}}]}\n\n'),
        );
        controller.close();
      },
    });
    return { ok: true, status: 200, body: stream };
  };

  try {
    const provider = new GeminiProvider();
    // Historical session or foreign provider message with no thoughtSignature at all
    const messages = [
      { role: 'user', content: 'update tasks' },
      {
        role: 'assistant',
        content: '',
        toolCalls: [{ id: 'c1', name: 'todo_write', arguments: '{"todos":[]}' }],
      },
      { role: 'tool', toolCallId: 'c1', toolName: 'todo_write', content: '{"success":true}' },
    ];

    await provider.streamChat(
      {
        config: { apiKey: 'test-key', defaultModel: 'gemini-3.8-flash' },
        systemPrompt: '',
        messages,
        tools: [],
        options: {},
      },
      () => {},
    );

    const modelTurn = capturedBody.contents.find(c => c.role === 'model');
    const fnPart = modelTurn.parts.find(p => p.functionCall);
    assert.ok(fnPart, 'functionCall part must exist');
    assert.equal(
      fnPart.thoughtSignature,
      'skip_thought_signature_validator',
      'missing signature must fallback to skip_thought_signature_validator to satisfy Gemini validator',
    );
  } finally {
    global.fetch = originalFetch;
  }
});

test('GeminiProvider: captures snake_case thought_signature and candidate-level signature during streaming', async () => {
  const originalFetch = global.fetch;
  const events = [];

  global.fetch = async () => {
    const stream = new ReadableStream({
      start(controller) {
        // SSE chunk with candidate-level thought_signature and parallel functionCall parts
        const sse =
          'data: {"candidates":[{"thought_signature":"sig-CANDIDATE-SNAKE","content":{"parts":[' +
          '{"text":"thinking...","thought":true},' +
          '{"functionCall":{"name":"read_file","args":{"path":"test.js"}}},' +
          '{"functionCall":{"name":"todo_write","args":{"todos":[]}}}' +
          ']}}]}\n\n';
        controller.enqueue(new TextEncoder().encode(sse));
        controller.close();
      },
    });
    return { ok: true, status: 200, body: stream };
  };

  try {
    const provider = new GeminiProvider();
    await provider.streamChat(
      {
        config: { apiKey: 'test-key', defaultModel: 'gemini-3.8-flash' },
        systemPrompt: '',
        messages: [{ role: 'user', content: 'test stream' }],
        tools: [],
        options: {},
      },
      e => events.push(e),
    );

    const toolEvents = events.filter(e => e.type === 'tool_call');
    assert.equal(toolEvents.length, 2, 'both tool calls must be staged');
    assert.equal(toolEvents[0].call.thoughtSignature, 'sig-CANDIDATE-SNAKE');
    assert.equal(toolEvents[1].call.thoughtSignature, 'sig-CANDIDATE-SNAKE');
  } finally {
    global.fetch = originalFetch;
  }
});
