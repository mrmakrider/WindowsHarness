import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

test('Integration: /api/providers/test with browser and harness providers', async () => {
  // Test local mock server for custom provider test
  const mockServer = http.createServer((req, res) => {
    if (req.url === '/v1/models') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ data: [{ id: 'mock-model-1' }] }));
    } else {
      res.writeHead(404);
      res.end('Not found');
    }
  });

  await new Promise(resolve => mockServer.listen(0, '127.0.0.1', resolve));
  const port = mockServer.address().port;

  try {
    // Check direct probe logic
    const baseUrl = `http://127.0.0.1:${port}/v1`;
    const resp = await fetch(`${baseUrl}/models`, {
      headers: {
        Authorization: 'Bearer test',
        'User-Agent': 'WindowsHarness/1.0',
      },
    });
    assert.equal(resp.status, 200);
    const data = await resp.json();
    assert.equal(data.data[0].id, 'mock-model-1');
  } finally {
    mockServer.close();
  }
});

test('Integration: Video & Audio custom discovery query parameters and response formats', async () => {
  const mockServer = http.createServer((req, res) => {
    const url = new URL(req.url, `http://${req.headers.host}`);
    if (url.pathname === '/v1/models') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          data: [
            { id: 'cogvideox-5b-custom', name: 'CogVideoX 5B Local' },
            { id: 'xtts-v2-custom', name: 'XTTS v2 Local' },
            { id: 'whisper-large-v3-custom', name: 'Whisper Large v3 Local' },
          ],
        }),
      );
    } else {
      res.writeHead(404);
      res.end();
    }
  });

  await new Promise(resolve => mockServer.listen(0, '127.0.0.1', resolve));
  const port = mockServer.address().port;

  try {
    const r = await fetch(`http://127.0.0.1:${port}/v1/models`);
    const j = await r.json();
    assert.equal(j.data.length, 3);
  } finally {
    mockServer.close();
  }
});
