import test from 'node:test';
import assert from 'node:assert/strict';

import { LiveModeAccess, LiveTranscript, getLiveModeSystemPrompt, getStartTaskSchema } from '../server/lib/liveMode.js';
import { AgentEngine } from '../server/agentEngine.js';
import { ToolRegistry } from '../server/tools/index.js';

test('LiveMode: LiveTranscript formats, parses, and identifies conversation tags', () => {
  const exchanges = [
    { user: 'Can you check the project setup?', assistant: 'Sure! Everything looks clean and initialized.' },
    { user: 'Let us add a storage inventory test.', assistant: 'I will prepare the test suite now.' },
  ];

  const formatted = LiveTranscript.format(exchanges);
  assert.ok(formatted.includes('<live_mode_conversation>'));
  assert.ok(formatted.includes('</live_mode_conversation>'));
  assert.ok(formatted.includes('User: Can you check the project setup?'));
  assert.ok(formatted.includes('Assistant: Sure! Everything looks clean and initialized.'));

  assert.equal(LiveTranscript.isTranscript(formatted), true);
  assert.equal(LiveTranscript.isTranscript('Regular chat message'), false);

  const parsed = LiveTranscript.parse(formatted);
  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].user, 'Can you check the project setup?');
  assert.equal(parsed[0].assistant, 'Sure! Everything looks clean and initialized.');
  assert.equal(parsed[1].user, 'Let us add a storage inventory test.');
  assert.equal(parsed[1].assistant, 'I will prepare the test suite now.');
});

test('LiveMode: getLiveModeSystemPrompt produces level-appropriate instructions', () => {
  const talkPrompt = getLiveModeSystemPrompt(LiveModeAccess.TALK, 'D:/DemoProject');
  assert.ok(talkPrompt.includes('TALK ONLY'));
  assert.ok(talkPrompt.includes('D:/DemoProject'));

  const readPrompt = getLiveModeSystemPrompt(LiveModeAccess.READ, 'D:/DemoProject');
  assert.ok(readPrompt.includes('READ ONLY'));
  assert.ok(readPrompt.includes('read-only tools'));

  const startTaskPrompt = getLiveModeSystemPrompt(LiveModeAccess.START_TASKS, 'D:/DemoProject');
  assert.ok(startTaskPrompt.includes('START TASKS'));
  assert.ok(startTaskPrompt.includes('start_task'));
});

test('LiveMode: getStartTaskSchema defines valid handoff tool schema', () => {
  const schema = getStartTaskSchema();
  assert.equal(schema.name, 'start_task');
  assert.equal(schema.parameters.type, 'object');
  assert.ok(schema.parameters.properties.brief);
  assert.deepEqual(schema.parameters.required, ['brief']);
});

test('LiveMode: AgentEngine.askLive handles conversational turn and start_task handoff', async () => {
  const mockTools = new ToolRegistry(process.cwd());
  const mockConfig = {
    getActiveProvider: () => ({
      id: 'mock-provider',
      type: 'OPENAI_COMPAT',
      model: 'mock-model',
      baseUrl: 'http://localhost:8000/v1',
      apiKey: 'test-key',
    }),
  };

  const engine = new AgentEngine(mockTools, mockConfig);

  const origFetch = globalThis.fetch;
  try {
    // 1. Conversational text turn
    globalThis.fetch = async () => ({
      ok: true,
      status: 200,
      body: {
        getReader: () => {
          let sent = false;
          return {
            read: async () => {
              if (sent) return { done: true, value: undefined };
              sent = true;
              const chunk =
                'data: ' +
                JSON.stringify({
                  choices: [{ delta: { content: 'I reviewed the workspace and everything is ready.' } }],
                }) +
                '\n\n';
              return { done: false, value: new TextEncoder().encode(chunk) };
            },
          };
        },
      },
    });

    const res = await engine.askLive({
      message: 'What is our status?',
      conversation: [],
      accessLevel: LiveModeAccess.READ,
    });

    assert.equal(res.reply, 'I reviewed the workspace and everything is ready.');
    assert.equal(res.handoff, null);

    // 2. start_task tool handoff
    globalThis.fetch = async () => ({
      ok: true,
      status: 200,
      body: {
        getReader: () => {
          let sent = false;
          return {
            read: async () => {
              if (sent) return { done: true, value: undefined };
              sent = true;
              const chunk =
                'data: ' +
                JSON.stringify({
                  choices: [
                    {
                      delta: {
                        tool_calls: [
                          {
                            id: 'call_1',
                            type: 'function',
                            function: {
                              name: 'start_task',
                              arguments: JSON.stringify({ brief: 'Implement Phase 4 testing suite' }),
                            },
                          },
                        ],
                      },
                    },
                  ],
                }) +
                '\n\n';
              return { done: false, value: new TextEncoder().encode(chunk) };
            },
          };
        },
      },
    });

    const handoffRes = await engine.askLive({
      message: 'Go ahead and implement Phase 4 testing.',
      conversation: [],
      accessLevel: LiveModeAccess.START_TASKS,
    });

    assert.ok(handoffRes.handoff);
    assert.equal(handoffRes.handoff.brief, 'Implement Phase 4 testing suite');
  } finally {
    globalThis.fetch = origFetch;
  }
});
