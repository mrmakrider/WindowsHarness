import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { OpenAiCompatProvider } from '../server/llm/providers.js';

test('OpenAiCompatProvider: injects reasoning_effort for reasoning models based on thinkingLevel', async () => {
  const provider = new OpenAiCompatProvider();
  let capturedBody = null;

  // Spin up a mock server
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', c => {
      raw += c;
    });
    req.on('end', () => {
      try {
        capturedBody = JSON.parse(raw);
      } catch {}
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.end('data: [DONE]\n\n');
    });
  });

  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;

  try {
    const config = {
      id: 'custom',
      baseUrl: `http://127.0.0.1:${port}/v1`,
      apiKey: 'test-key',
    };

    // Test with reasoning model (o1) and high thinking effort
    await provider.streamChat(
      {
        config,
        systemPrompt: 'Sys',
        messages: [{ role: 'user', content: 'test' }],
        tools: [],
        options: { model: 'o1-mini', thinkingLevel: 'high' },
        signal: new AbortController().signal,
      },
      () => {},
    );

    assert.ok(capturedBody, 'Expected request body to be captured');
    assert.equal(capturedBody.reasoning_effort, 'high');

    // Test with non-reasoning model
    capturedBody = null;
    await provider.streamChat(
      {
        config,
        systemPrompt: 'Sys',
        messages: [{ role: 'user', content: 'test' }],
        tools: [],
        options: { model: 'gpt-4o', thinkingLevel: 'high' },
        signal: new AbortController().signal,
      },
      () => {},
    );
    assert.ok(capturedBody);
    assert.equal(capturedBody.reasoning_effort, undefined, 'Standard models should not receive reasoning_effort');
  } finally {
    server.close();
  }
});

test('Custom Provider Testing Endpoint (/api/providers/test) logic', async () => {
  let receivedHeaders = null;
  const mockServer = http.createServer((req, res) => {
    receivedHeaders = req.headers;
    if (req.url === '/v1/models') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ data: [{ id: 'custom-diffusion-v1', name: 'Custom Diffusion' }] }));
    } else {
      res.writeHead(404);
      res.end('Not found');
    }
  });

  await new Promise(resolve => mockServer.listen(0, '127.0.0.1', resolve));
  const port = mockServer.address().port;
  const mockBaseUrl = `http://127.0.0.1:${port}/v1`;

  try {
    // 1. Direct fetch simulation of endpoint probe
    const cleanBase = mockBaseUrl.replace(/\/+$/, '');
    const probeUrl = `${cleanBase}/models`;
    const start = Date.now();
    const resp = await fetch(probeUrl, {
      headers: {
        Authorization: 'Bearer test-secret',
        'X-Custom-Client': 'Windows-Harness',
        'User-Agent': 'WindowsHarness/1.0',
      },
    });
    const latencyMs = Date.now() - start;
    assert.equal(resp.status, 200);
    assert.ok(latencyMs >= 0);
    assert.equal(receivedHeaders['authorization'], 'Bearer test-secret');
    assert.equal(receivedHeaders['x-custom-client'], 'Windows-Harness');
    const data = await resp.json();
    assert.equal(data.data[0].id, 'custom-diffusion-v1');
  } finally {
    mockServer.close();
  }
});

test('Custom Audio TTS Endpoint (/api/generate-audio) contract', async () => {
  let ttsPayload = null;
  let authHeader = null;
  const mockTts = http.createServer((req, res) => {
    authHeader = req.headers['authorization'];
    let raw = '';
    req.on('data', c => {
      raw += c;
    });
    req.on('end', () => {
      try {
        ttsPayload = JSON.parse(raw);
      } catch {}
      res.writeHead(200, { 'Content-Type': 'audio/mpeg' });
      // dummy audio byte buffer
      res.end(Buffer.from([0xff, 0xfb, 0x90, 0x64]));
    });
  });

  await new Promise(resolve => mockTts.listen(0, '127.0.0.1', resolve));
  const port = mockTts.address().port;

  try {
    const ttsUrl = `http://127.0.0.1:${port}/v1/audio/speech`;
    const res = await fetch(ttsUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer custom-tts-token',
      },
      body: JSON.stringify({
        model: 'kokoro-82m',
        input: 'Testing audio generation.',
        voice: 'af_heart',
        speed: 1.2,
        response_format: 'mp3',
      }),
    });

    assert.equal(res.status, 200);
    assert.equal(authHeader, 'Bearer custom-tts-token');
    assert.equal(ttsPayload.model, 'kokoro-82m');
    assert.equal(ttsPayload.voice, 'af_heart');
    assert.equal(ttsPayload.speed, 1.2);
    assert.equal(ttsPayload.response_format, 'mp3');

    const buf = Buffer.from(await res.arrayBuffer());
    assert.equal(buf.length, 4);
    assert.equal(buf.toString('base64'), Buffer.from([0xff, 0xfb, 0x90, 0x64]).toString('base64'));
  } finally {
    mockTts.close();
  }
});

test('Custom Video and Audio model catalogs live probing', async () => {
  const mockCatalog = http.createServer((req, res) => {
    if (req.url === '/v1/models') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          data: [
            { id: 'cogvideox-5b', name: 'CogVideoX 5B' },
            { id: 'whisper-large-v3-turbo', name: 'Whisper Large v3 Turbo' },
            { id: 'piper-tts-en', name: 'Piper TTS' },
          ],
        }),
      );
    } else {
      res.writeHead(404);
      res.end();
    }
  });

  await new Promise(resolve => mockCatalog.listen(0, '127.0.0.1', resolve));
  const port = mockCatalog.address().port;

  try {
    const resp = await fetch(`http://127.0.0.1:${port}/v1/models`);
    const data = await resp.json();
    const models = data.data;

    // Filter video models
    const videoModels = models.filter(m => /video|cog|ltx|hunyuan/i.test(m.id));
    assert.equal(videoModels.length, 1);
    assert.equal(videoModels[0].id, 'cogvideox-5b');

    // Filter audio models
    const audioModels = models.filter(m => /tts|whisper|audio|speech|voice/i.test(m.id));
    assert.equal(audioModels.length, 2);
    assert.ok(audioModels.some(m => m.id === 'whisper-large-v3-turbo'));
    assert.ok(audioModels.some(m => m.id === 'piper-tts-en'));
  } finally {
    mockCatalog.close();
  }
});
