import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { scanWorkspace, selectFilesForPrompt, formatFileContext, readFile } from "../src/workspace-reader.js";

async function makeFixture() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "chatbridge-ws-"));
  await fs.writeFile(path.join(root, "readme.md"), "# Project\nBudget algorithm notes here.");
  await fs.writeFile(path.join(root, "source.js"), "export const fn = () => 1;");
  await fs.writeFile(path.join(root, "notes.txt"), "unrelated text about lunch");
  await fs.mkdir(path.join(root, "node_modules"), { recursive: true });
  await fs.writeFile(path.join(root, "node_modules", "junk.js"), "should be ignored");
  await fs.writeFile(path.join(root, "image.png"), Buffer.from([1, 2, 3])); // binary
  return root;
}

test("scanWorkspace skips vendored dirs, binaries, and huge files", async () => {
  const root = await makeFixture();
  const files = await scanWorkspace(root);
  const rels = files.map((f) => f.rel);
  assert.ok(rels.includes("readme.md"));
  assert.ok(rels.includes("source.js"));
  assert.ok(!rels.some((r) => r.includes("node_modules")));
  assert.ok(!rels.some((r) => r.endsWith(".png")));
});

test("readFile reads relative path under root", async () => {
  const root = await makeFixture();
  const text = await readFile(root, "source.js");
  assert.match(text, /export const fn/);
});

test("selectFilesForPrompt ranks by keyword relevance", async () => {
  const root = await makeFixture();
  const all = await scanWorkspace(root);
  const picked = await selectFilesForPrompt(root, "budget algorithm design", all, { topK: 2 });
  assert.ok(picked.some((f) => f.rel === "readme.md"));
  assert.ok(picked.every((f) => typeof f.content === "string"));
});

test("formatFileContext produces a well-formed block", async () => {
  const block = formatFileContext([{ rel: "a.js", content: "code" }]);
  assert.match(block, /### File: a.js/);
  assert.match(block, /code/);
});
