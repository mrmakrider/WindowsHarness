import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { parseEdits, applyEdits, safeResolve } from "../src/edits.js";

async function tmpRoot() {
  return fs.mkdtemp(path.join(os.tmpdir(), "chatbridge-edits-"));
}

test("parseEdits extracts file blocks", () => {
  const text = [
    "ok",
    "[[EDIT file:src/a.js]]",
    "export const a = 1;",
    "[[END EDIT]]",
    "trailing",
    "[[EDIT file:README.md]]",
    "# Hi",
    "[[END EDIT]]",
  ].join("\n");
  const edits = parseEdits(text);
  assert.equal(edits.length, 2);
  assert.equal(edits[0].relPath, "src/a.js");
  assert.match(edits[0].content, /export const a = 1/);
  assert.equal(edits[1].relPath, "README.md");
});

test("parseEdits ignores malformed blocks", () => {
  assert.deepEqual(parseEdits("no directives here"), []);
  assert.equal(parseEdits("[[EDIT file:a.js]] no end tag").length, 0);
});

test("applyEdits creates new files and updates existing ones with backup", async () => {
  const root = await tmpRoot();
  const backupDir = path.join(root, ".backups");
  await fs.writeFile(path.join(root, "existing.txt"), "old content");

  const edits = [
    { relPath: "new.txt", content: "hello" },
    { relPath: "existing.txt", content: "new content" },
  ];
  const applied = await applyEdits(root, edits, { backupDir });
  assert.deepEqual(applied.map((a) => a.action).sort(), ["created", "updated"]);

  assert.equal(await fs.readFile(path.join(root, "new.txt"), "utf8"), "hello");
  assert.equal(await fs.readFile(path.join(root, "existing.txt"), "utf8"), "new content");

  // backup existed for the updated file
  const backups = await fs.readdir(backupDir);
  assert.equal(backups.length, 1);
  assert.equal(await fs.readFile(path.join(backupDir, backups[0]), "utf8"), "old content");
});

test("safeResolve refuses path traversal", async () => {
  const root = await tmpRoot();
  assert.throws(() => safeResolve(root, "../escape.txt"), /outside workspace/);
  assert.throws(() => safeResolve(root, "sub/../../escape.txt"), /outside workspace/);
  assert.doesNotThrow(() => safeResolve(root, "sub/file.txt"));
});
