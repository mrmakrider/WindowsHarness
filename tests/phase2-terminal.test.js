import test from 'node:test';
import assert from 'node:assert/strict';
import { TerminalSession } from '../server/terminal.js';

test('TerminalSession: initializes with PTY or fallback, handles writes and resize', async () => {
  const session = new TerminalSession(process.cwd(), { cols: 80, rows: 24 });
  assert.equal(session.cols, 80);
  assert.equal(session.rows, 24);
  assert.ok(session.cwd);

  // Check data emission
  let receivedData = '';
  const dataPromise = new Promise(resolve => {
    session.on('data', data => {
      receivedData += data;
      resolve();
    });
  });

  // Test resize
  session.resize(100, 30);
  assert.equal(session.cols, 100);
  assert.equal(session.rows, 30);

  // Test writing command
  session.write('Write-Output "HarnessConPtyTest"\r\n');

  // Wait for initial data
  await dataPromise;
  assert.ok(receivedData.length > 0);

  // Clean up
  session.destroy();
  assert.equal(session.ptyProcess, null);
  assert.equal(session.fallbackProcess, null);
});

test('TerminalSession: resize guards against invalid dimensions', () => {
  const session = new TerminalSession(process.cwd(), { cols: 80, rows: 24 });
  session.resize(0, 0); // Invalid, should not change
  assert.equal(session.cols, 80);
  assert.equal(session.rows, 24);

  session.resize(-10, -5); // Invalid, should not change
  assert.equal(session.cols, 80);
  assert.equal(session.rows, 24);

  session.destroy();
});
