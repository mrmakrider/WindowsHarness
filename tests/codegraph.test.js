import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { codeGraphQuery } from '../server/lib/codegraph.js';

function makeRepo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cg-test-'));
  fs.mkdirSync(path.join(dir, 'src'));
  // a.js defines foo and calls bar
  fs.writeFileSync(
    path.join(dir, 'src', 'a.js'),
    'export function foo() { return bar(); }\nexport function bar() { return 1; }\n',
  );
  // b.js calls foo (caller)
  fs.writeFileSync(path.join(dir, 'src', 'b.js'), 'import { foo } from "./a.js";\nconst x = foo();\n');
  // a test references foo
  fs.writeFileSync(path.join(dir, 'src', 'a.test.js'), 'import { foo } from "./a.js";\nfoo();\n');
  return dir;
}

test('codeGraphQuery finds definitions, callers, callees and affected tests', () => {
  const dir = makeRepo();
  try {
    const res = codeGraphQuery(dir, 'foo');
    assert.equal(res.symbol, 'foo');
    assert.ok(res.definitions.some((f) => f.endsWith('a.js')));
    assert.ok(res.callers.some((f) => f.endsWith('b.js')));
    assert.ok(res.affectedTests.some((f) => f.endsWith('a.test.js')));
    // foo's definition file calls bar => callees includes bar
    assert.ok(res.callees.includes('bar'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('codeGraphQuery handles unknown symbol', () => {
  const dir = makeRepo();
  try {
    const res = codeGraphQuery(dir, 'doesNotExist');
    assert.equal(res.definitions.length, 0);
    assert.equal(res.callers.length, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
