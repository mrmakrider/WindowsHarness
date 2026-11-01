import { test } from "node:test";
import assert from "node:assert/strict";
import { CheckpointManager } from "../server/checkpoint.js";
import fs from "fs";
import os from "os";
import path from "path";

function makeTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "wh-checkpoint-"));
}

test("rollbackLastTurn restores original file content", () => {
  const dir = makeTempDir();
  const file = path.join(dir, "a.txt");
  fs.writeFileSync(file, "original");

  const cp = new CheckpointManager();
  cp.startTurn("t1");
  cp.recordBeforeEdit(file);
  fs.writeFileSync(file, "changed");
  cp.commitTurn();

  assert.equal(cp.canUndo(), true);
  const result = cp.rollbackLastTurn();
  assert.equal(result.success, true);
  assert.equal(fs.readFileSync(file, "utf-8"), "original");
  assert.equal(cp.canUndo(), false);
});

test("rollbackLastTurn deletes files that were created during the turn", () => {
  const dir = makeTempDir();
  const created = path.join(dir, "new.txt");

  const cp = new CheckpointManager();
  cp.startTurn("t2");
  cp.recordBeforeEdit(created); // file does not exist yet
  fs.writeFileSync(created, "hello");
  cp.commitTurn();

  const result = cp.rollbackLastTurn();
  assert.equal(result.success, true);
  assert.equal(fs.existsSync(created), false);
});

test("rollbackLastTurn only records the first version per file", () => {
  const dir = makeTempDir();
  const file = path.join(dir, "b.txt");
  fs.writeFileSync(file, "v0");

  const cp = new CheckpointManager();
  cp.startTurn();
  cp.recordBeforeEdit(file);
  fs.writeFileSync(file, "v1");
  cp.recordBeforeEdit(file); // should not overwrite the recorded original
  fs.writeFileSync(file, "v2");
  cp.commitTurn();

  cp.rollbackLastTurn();
  assert.equal(fs.readFileSync(file, "utf-8"), "v0");
});

test("rollbackLastTurn is a no-op when history is empty", () => {
  const cp = new CheckpointManager();
  const result = cp.rollbackLastTurn();
  assert.equal(result.success, false);
});

test("persistent checkpoints survive a restart (loadFromDisk)", () => {
  const dir = makeTempDir();
  const persistDir = path.join(dir, "cp");
  const file = path.join(dir, "c.txt");
  fs.writeFileSync(file, "original");

  const cp1 = new CheckpointManager();
  cp1.setPersistenceDir(persistDir);
  cp1.startTurn("turn-persist");
  cp1.recordBeforeEdit(file);
  fs.writeFileSync(file, "changed");
  cp1.commitTurn();
  assert.equal(cp1.canUndo(), true);

  // Simulate a restart: a fresh manager pointed at the same dir.
  const cp2 = new CheckpointManager();
  cp2.setPersistenceDir(persistDir);
  assert.equal(cp2.canUndo(), true, "history must reload from disk");
  const result = cp2.rollbackLastTurn();
  assert.equal(result.success, true);
  assert.equal(fs.readFileSync(file, "utf-8"), "original");
  assert.equal(cp2.canUndo(), false, "rolled back checkpoint should be evicted");
});

test("without a persistence dir, no files are written", () => {
  const dir = makeTempDir();
  const file = path.join(dir, "d.txt");
  fs.writeFileSync(file, "original");
  const cp = new CheckpointManager(); // no persistence dir
  cp.startTurn();
  cp.recordBeforeEdit(file);
  fs.writeFileSync(file, "changed");
  cp.commitTurn();
  // No checkpoint dir should exist.
  const entries = fs.readdirSync(dir);
  assert.ok(!entries.some((e) => e === "cp" || e.endsWith(".json")));
});
