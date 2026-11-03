import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import path from 'path';
import os from 'os';
import { resolveScope, createVisitorId, VISITOR_COOKIE } from '../server/lib/visitor.js';

function makeReq(cookie) {
  return { headers: cookie ? { cookie } : {} };
}

function makeRes() {
  const cookies = {};
  return {
    cookie(name, val) {
      cookies[name] = val;
    },
    _cookies: cookies,
  };
}

test('first visitor becomes owner and resolves to the OS-user archive', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wh-visitor-root-'));
  const scope = resolveScope(root, makeReq(), makeRes());
  assert.strictEqual(scope.isOwner, true);
  assert.ok(scope.visitorId);
  // Owner data dir lives under users/ (OS-user archive), not visitors/.
  assert.ok(!scope.dataDir.includes(path.sep + 'visitors' + path.sep));
});

test('second distinct visitor gets an isolated fresh directory', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wh-visitor-root2-'));
  resolveScope(root, makeReq(), makeRes()); // first becomes owner
  const scope2 = resolveScope(root, makeReq(), makeRes()); // new visitor, no cookie
  assert.strictEqual(scope2.isOwner, false);
  assert.ok(scope2.dataDir.includes(path.sep + 'visitors' + path.sep));
});

test('owner and visitor never share a data dir', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wh-visitor-root3-'));
  const owner = resolveScope(root, makeReq(), makeRes());
  const visitor = resolveScope(root, makeReq(), makeRes());
  assert.notStrictEqual(owner.dataDir, visitor.dataDir);
  assert.ok(fs.existsSync(owner.dataDir));
  assert.ok(fs.existsSync(visitor.dataDir));
});

test('same cookie resolves to the same visitor deterministically', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wh-visitor-root4-'));
  const id = createVisitorId();
  const hdr = `${VISITOR_COOKIE}=${encodeURIComponent(id)}`;
  const s1 = resolveScope(root, makeReq(hdr), makeRes());
  const s2 = resolveScope(root, makeReq(hdr), makeRes());
  assert.strictEqual(s1.visitorId, id);
  assert.strictEqual(s2.visitorId, id);
  assert.strictEqual(s1.dataDir, s2.dataDir);
});
