// Regression test: custom OpenAI-compatible image endpoints returning HTTP 400.
//
// Verifies that scripts/generate-image.mjs (providerOpenAICompat):
//  1. retries by dropping fields the 400 error names (response_format / negative_prompt)
//     without re-reading a consumed Response body, and ultimately succeeds; and
//  2. reports an unrecognized 400 cleanly instead of crashing with
//     "Body is unusable: Body has already been read".
import test from 'node:test';
import assert from 'node:assert';
import http from 'node:http';
import { spawn } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPT = path.join(ROOT, 'scripts', 'generate-image.mjs');

const PNG_B64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

function makeServer(mode) {
  let count = 0;
  return http.createServer((req, res) => {
    count += 1;
    res.setHeader('content-type', 'application/json');
    if (req.method !== 'POST' || req.url !== '/v1/images/generations') {
      res.writeHead(404);
      res.end('{}');
      return;
    }
    if (mode === 'nomatch-400') {
      res.writeHead(400);
      res.end(JSON.stringify({ error: { message: 'unrelated parameter failure message' } }));
      return;
    }
    // retry-success: 400 naming response_format -> 400 naming negative_prompt -> 200
    if (count === 1) {
      res.writeHead(400);
      res.end(JSON.stringify({ error: { message: 'unsupported parameter: response_format', code: 'unsupported' } }));
      return;
    }
    if (count === 2) {
      res.writeHead(400);
      res.end(JSON.stringify({ error: { message: 'negative_prompt is not supported by this gateway', code: 'unsupported' } }));
      return;
    }
    res.writeHead(200);
    res.end(JSON.stringify({ data: [{ b64_json: PNG_B64 }] }));
  });
}

function runGenerator(baseUrl) {
  return new Promise((resolve) => {
    const child = spawn(
      process.execPath,
      [
        SCRIPT,
        '--provider', 'openai-compat',
        '--model', 'agnes-image-2.5-flash',
        '--prompt', 'mock retry regression test',
        '--negativePrompt', 'blurry low-quality',
        '--seed', '42',
      ],
      { cwd: ROOT, env: { ...process.env, IMAGE_API_BASE: baseUrl, IMAGE_API_KEY: '' } },
    );
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => (stdout += d));
    child.stderr.on('data', (d) => (stderr += d));
    child.on('close', (code) => resolve({ code, stdout, stderr }));
  });
}

function parseStdoutJson(stdout) {
  const idx = stdout.indexOf('{');
  if (idx < 0) return null;
  try {
    return JSON.parse(stdout.slice(idx));
  } catch {
    return null;
  }
}

test('generate-image.mjs retries 400 by dropping named fields and succeeds', async () => {
  const server = makeServer('retry-success');
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const r = await runGenerator(base);
    const out = parseStdoutJson(r.stdout);
    assert.equal(r.code, 0, `expected exit 0, got ${r.code}: ${r.stderr}`);
    assert.equal(out?.ok, true);
    assert.ok(out?.file, 'expected a generated file path');
    const abs = path.join(ROOT, out.file);
    assert.ok(fs.existsSync(abs), `expected file to exist: ${abs}`);
    fs.rmSync(abs, { force: true });
    assert.ok(!/Body is unusable/i.test(r.stderr), 'must not hit double-read error');
  } finally {
    await new Promise((r) => server.close(r));
  }
});

test('generate-image.mjs reports an unrecognized 400 cleanly (no double-read crash)', async () => {
  const server = makeServer('nomatch-400');
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const r = await runGenerator(base);
    assert.notEqual(r.code, 0, 'expected non-zero exit for HTTP 400');
    assert.match(r.stderr, /HTTP 400/);
    assert.doesNotMatch(r.stderr, /Body is unusable/);
  } finally {
    await new Promise((r) => server.close(r));
  }
});
