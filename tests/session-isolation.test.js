import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'path';
import fs from 'fs';
import os from 'os';
import { EventEmitter } from 'events';
import { createTieredMemory } from '../server/agent/memoryOrchestrator.js';
import { getTieredMemory } from '../server/lib/tieredMemory.js';
import { registerAccount, createSession, getUserByToken } from '../server/lib/auth.js';
import { getBrowserController, browserController } from '../server/browser/browserController.js';
import { createBrowserRouter } from '../server/routes/browser.routes.js';
import { configStore } from '../server/config.js';
import { RunSessionRegistry } from '../server/ws/sessionRegistry.js';

function tmpRoot() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'wh-iso-test-'));
}

test('multi-user: second account tiered memory is isolated to userDataDir', async () => {
  const root = tmpRoot();
  const acc1 = registerAccount(root, { username: 'alice', password: 'password123' });
  const acc2 = registerAccount(root, { username: 'bob', password: 'password456' });

  assert.notEqual(acc1.user.dataDir, acc2.user.dataDir);

  const memAlice = await createTieredMemory({
    getTieredMemory,
    sessionId: 'sess_alice_1',
    userDataDir: acc1.user.dataDir,
    pConfig: { contextWindow: 4000 },
    workingMessages: [{ role: 'user', content: 'Alice secret question' }],
    emit: () => {},
  });

  const memBob = await createTieredMemory({
    getTieredMemory,
    sessionId: 'sess_bob_1',
    userDataDir: acc2.user.dataDir,
    pConfig: { contextWindow: 4000 },
    workingMessages: [{ role: 'user', content: 'Bob secret question' }],
    emit: () => {},
  });

  assert.ok(memAlice);
  assert.ok(memBob);

  // Verify the sqlite db files live in each user's distinct directory
  const aliceTieredDb = path.join(acc1.user.dataDir, 'tiered', 'tiered-memory.sqlite3');
  const bobTieredDb = path.join(acc2.user.dataDir, 'tiered', 'tiered-memory.sqlite3');

  assert.ok(fs.existsSync(aliceTieredDb), 'Alice tiered db should exist in Alice dataDir');
  assert.ok(fs.existsSync(bobTieredDb), 'Bob tiered db should exist in Bob dataDir');
  assert.notEqual(aliceTieredDb, bobTieredDb);
});

test('multi-user: getUserByToken correctly resolves user per session token', () => {
  const root = tmpRoot();
  const u1 = registerAccount(root, { username: 'carol', password: 'password123' }).user;
  const u2 = registerAccount(root, { username: 'dave', password: 'password456' }).user;

  const t1 = createSession(root, u1.id);
  const t2 = createSession(root, u2.id);

  const res1 = getUserByToken(root, t1);
  const res2 = getUserByToken(root, t2);

  assert.equal(res1.username, 'carol');
  assert.equal(res2.username, 'dave');
  assert.notEqual(res1.dataDir, res2.dataDir);
});

test('multi-user: getBrowserController isolates profiles and instances per user', () => {
  const root = tmpRoot();
  const user1Dir = path.join(root, 'users', 'user1');
  const user2Dir = path.join(root, 'users', 'user2');

  const ctrl1 = getBrowserController(user1Dir);
  const ctrl2 = getBrowserController(user2Dir);
  const ctrlDefault = getBrowserController(null);

  assert.notEqual(ctrl1, ctrl2, 'Distinct users must receive separate BrowserController instances');
  assert.notEqual(ctrl1, ctrlDefault, 'User controller must differ from default singleton');
  assert.equal(ctrlDefault, browserController, 'Null userDataDir must return default controller');

  // Verify caching for the same user
  const ctrl1Again = getBrowserController(user1Dir);
  assert.equal(ctrl1, ctrl1Again, 'Same user must receive the cached BrowserController instance');

  // Verify profile directories
  assert.equal(ctrl1.profileDir, path.join(path.resolve(user1Dir), 'browser-profile'));
  assert.equal(ctrl2.profileDir, path.join(path.resolve(user2Dir), 'browser-profile'));
  assert.notEqual(ctrl1.profileDir, ctrl2.profileDir);

  // Verify screenshots directories
  assert.equal(ctrl1.getLatestScreenshotPath(), path.join(path.resolve(user1Dir), 'screenshots', 'latest.png'));
  assert.equal(ctrl2.getLatestScreenshotPath(), path.join(path.resolve(user2Dir), 'screenshots', 'latest.png'));
});

test('multi-user: browser routes scope state and preview to req.scope', async () => {
  const root = tmpRoot();
  const user1Dir = path.join(root, 'users', 'userA');
  const user2Dir = path.join(root, 'users', 'userB');

  const ctrlA = getBrowserController(user1Dir);
  const ctrlB = getBrowserController(user2Dir);

  ctrlA.latestState = { url: 'https://user-a.example.com', title: 'Page A' };
  ctrlB.latestState = { url: 'https://user-b.example.com', title: 'Page B' };

  const router = createBrowserRouter({ toolRegistry: { workspaceRoot: root } });

  // Simulate GET /state for User A
  let resStateA = null;
  const mockReqA = { scope: { dataDir: user1Dir, userId: 'userA' } };
  const mockResA = {
    json: data => {
      resStateA = data;
    },
  };

  // Find the /state route handler
  const stateLayer = router.stack.find(s => s.route && s.route.path === '/state');
  assert.ok(stateLayer, 'Should find /state route layer');
  stateLayer.route.stack[0].handle(mockReqA, mockResA);

  assert.equal(resStateA?.url, 'https://user-a.example.com');
  assert.equal(resStateA?.title, 'Page A');

  // Simulate GET /state for User B
  let resStateB = null;
  const mockReqB = { scope: { dataDir: user2Dir, userId: 'userB' } };
  const mockResB = {
    json: data => {
      resStateB = data;
    },
  };

  stateLayer.route.stack[0].handle(mockReqB, mockResB);

  assert.equal(resStateB?.url, 'https://user-b.example.com');
  assert.equal(resStateB?.title, 'Page B');
  assert.notEqual(resStateA.url, resStateB.url);
});

test('multi-user: configStore isolates settings, providers, and activeModel per user', async () => {
  const root = tmpRoot();
  const user1Dir = path.join(root, 'accounts', 'alice');
  const user2Dir = path.join(root, 'accounts', 'bob');

  const cfgAlice = configStore.getForUser('alice', user1Dir);
  const cfgBob = configStore.getForUser('bob', user2Dir);

  cfgAlice.saveSettings({ activeModel: 'claude-3-7-sonnet', activeProvider: 'anthropic' });
  cfgBob.saveSettings({ activeModel: 'gemini-2.0-flash', activeProvider: 'gemini' });

  assert.equal(cfgAlice.getSettings().activeModel, 'claude-3-7-sonnet');
  assert.equal(cfgAlice.getSettings().activeProvider, 'anthropic');
  assert.equal(cfgBob.getSettings().activeModel, 'gemini-2.0-flash');
  assert.equal(cfgBob.getSettings().activeProvider, 'gemini');

  // Verify settings persisted to separate files on disk
  const aliceSettingsFile = path.join(user1Dir, 'settings.json');
  const bobSettingsFile = path.join(user2Dir, 'settings.json');
  assert.ok(fs.existsSync(aliceSettingsFile));
  assert.ok(fs.existsSync(bobSettingsFile));

  const aliceRaw = JSON.parse(fs.readFileSync(aliceSettingsFile, 'utf8'));
  const bobRaw = JSON.parse(fs.readFileSync(bobSettingsFile, 'utf8'));
  assert.equal(aliceRaw.activeModel, 'claude-3-7-sonnet');
  assert.equal(bobRaw.activeModel, 'gemini-2.0-flash');
});

test('multi-user: sessionRegistry strictly routes events by sessionId and drops cross-user leaks', () => {
  const fakeEngine = new EventEmitter();
  const registry = new RunSessionRegistry(fakeEngine);

  const receivedAlice = [];
  const receivedBob = [];

  const cleanupAlice = registry.start('sess_alice', f => receivedAlice.push(f), 'alice');
  const cleanupBob = registry.start('sess_bob', f => receivedBob.push(f), 'bob');

  // Emit an event for Alice
  fakeEngine.emit('text_delta', { sessionId: 'sess_alice', userId: 'alice', delta: 'Hello Alice' });
  // Emit an event for Bob
  fakeEngine.emit('text_delta', { sessionId: 'sess_bob', userId: 'bob', delta: 'Hello Bob' });
  // Emit an unscoped event without sessionId (must be dropped completely)
  fakeEngine.emit('text_delta', { delta: 'Unscoped broadcast' });
  // Emit a cross-user spoofed event (sessionId belongs to Alice, but userId is Bob)
  fakeEngine.emit('text_delta', { sessionId: 'sess_alice', userId: 'bob', delta: 'Spoofed Bob delta' });

  assert.equal(receivedAlice.length, 1);
  assert.equal(receivedAlice[0].payload.delta, 'Hello Alice');

  assert.equal(receivedBob.length, 1);
  assert.equal(receivedBob[0].payload.delta, 'Hello Bob');

  cleanupAlice.cleanup();
  cleanupBob.cleanup();
  registry.dispose();
});
