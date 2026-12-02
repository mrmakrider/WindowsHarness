import test from 'node:test';
import assert from 'node:assert/strict';

// Force the standard-pipe backend for deterministic test execution.
// node-pty's ConPTY helper agent can fail to AttachConsole and wedge the whole
// process in headless / detached contexts (CI, services). The pipe fallback
// exercises the same TerminalSession public interface and terminates cleanly.
process.env.HARNESS_TERMINAL_BACKEND = 'pipe';

const { TerminalSession } = await import('../server/terminal.js');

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

  // Wait for initial data with a hard timeout. A spawned PTY/fallback shell
  // may fail to produce output in headless CI (e.g. node-pty addon
  // unavailable, or PowerShell startup suppressed); we must not hang forever.
  await Promise.race([
    dataPromise,
    new Promise((_, reject) =>
      setTimeout(
        () => reject(new Error('Timed out waiting for terminal data (PTY/fallback produced no output)')),
        15000,
      ),
    ),
  ]);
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
