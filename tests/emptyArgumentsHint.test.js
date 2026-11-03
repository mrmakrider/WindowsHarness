import test from 'node:test';
import assert from 'node:assert/strict';
import { emptyArgumentsHint } from '../server/agentEngine.js';

test('emptyArgumentsHint returns a hint for an empty {} against a schema with required fields', () => {
  const schema = { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] };
  const hint = emptyArgumentsHint('read_file', '{}', schema);
  assert.ok(hint, 'should return a hint');
  assert.match(hint, /read_file/);
  assert.match(hint, /"path"/);
  assert.match(hint, /Required: path/);
});

test('emptyArgumentsHint handles an object arg with no keys', () => {
  const schema = { type: 'object', properties: { command: { type: 'string' } }, required: ['command'] };
  const hint = emptyArgumentsHint('shell', {}, schema);
  assert.ok(hint);
  assert.match(hint, /"command"/);
});

test('emptyArgumentsHint returns null when arguments are populated', () => {
  const schema = { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] };
  assert.equal(emptyArgumentsHint('read_file', { path: 'a.md' }, schema), null);
  assert.equal(emptyArgumentsHint('read_file', '{"path":"a.md"}', schema), null);
});

test('emptyArgumentsHint returns null when the tool has no required fields', () => {
  const schema = { type: 'object', properties: { staged: { type: 'boolean' } }, required: [] };
  assert.equal(emptyArgumentsHint('git_status', '{}', schema), null);
});

test('emptyArgumentsHint returns null when schema is missing or malformed', () => {
  assert.equal(emptyArgumentsHint('git_status', '{}', null), null);
  assert.equal(emptyArgumentsHint('git_status', '{}', undefined), null);
});

test('emptyArgumentsHint returns null for non-empty malformed JSON-ish input', () => {
  const schema = { type: 'object', properties: { x: { type: 'string' } }, required: ['x'] };
  // non-empty object → null
  assert.equal(emptyArgumentsHint('t', { x: '' }, schema), null);
});
