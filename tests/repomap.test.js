import { test } from "node:test";
import assert from "node:assert/strict";
import { extractSymbols, generateRepoMap } from "../server/repomap.js";
import fs from "fs";
import os from "os";
import path from "path";

test("extractSymbols finds JS class + export function", () => {
  const src = `export class Foo extends Bar {
  constructor() {}
}
export function helper(a, b) {
  return a + b;
}`;
  const symbols = extractSymbols(".js", src);
  assert.ok(symbols.some((s) => s.includes("class Foo extends Bar")));
  assert.ok(symbols.some((s) => s.includes("export func helper(")));
});

test("extractSymbols finds express routes", () => {
  const src = `app.get('/api/status', handler);
router.post('/items', handler);`;
  const symbols = extractSymbols(".js", src);
  assert.ok(symbols.includes("route GET /api/status"));
  assert.ok(symbols.includes("route POST /items"));
});

test("extractSymbols finds python def and class", () => {
  const src = `class Pet:
    def __init__(self, name):
        self.name = name
    def speak(self):
        return 'woof'`;
  const symbols = extractSymbols(".py", src);
  assert.ok(symbols.some((s) => s.startsWith("class Pet")));
  assert.ok(symbols.some((s) => s.includes("def __init__(")));
  assert.ok(symbols.some((s) => s.includes("def speak(")));
});

test("extractSymbols finds C# class and method", () => {
  const src = `public class Foo {
    public int Add(int a, int b) { return a + b; }
}`;
  const symbols = extractSymbols(".cs", src);
  assert.ok(symbols.includes("class Foo"));
  assert.ok(symbols.some((s) => s.includes("method Add(")));
});

test("extractSymbols reads package.json metadata", () => {
  const pkg = JSON.stringify({ name: "my-app", version: "1.0.0", scripts: { test: "node --test" } });
  const symbols = extractSymbols(".json", pkg);
  assert.ok(symbols.some((s) => s.includes("pkg: my-app@1.0.0")));
});

test("generateRepoMap skips ignored dirs and caps file count", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "wh-repomap-"));
  fs.mkdirSync(path.join(dir, "node_modules"), { recursive: true });
  fs.writeFileSync(path.join(dir, "node_modules", "a.js"), "export function x() {}");
  fs.mkdirSync(path.join(dir, "src"), { recursive: true });
  fs.writeFileSync(path.join(dir, "src", "index.js"), "export function hi() {}\nexport class C {}");
  fs.writeFileSync(path.join(dir, "README.md"), "# readme");

  const map = generateRepoMap(dir, { maxDepth: 2, maxTotalFiles: 10 });
  assert.ok(map.repomap.includes("src/"));
  assert.equal(map.repomap.includes("node_modules"), false, "node_modules must be ignored");
  assert.ok(map.fileCount >= 1);
  assert.ok(map.symbolCount >= 1);
});
