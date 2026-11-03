import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  createConversation,
  saveConversation,
  getConversation,
  listConversations,
  appendMessage,
  exportMarkdown,
} from "../src/store.js";

const tmp = async () => fs.mkdtemp(path.join(os.tmpdir(), "chatbridge-store-"));

test("create → save → read round-trip", async () => {
  const dir = await tmp();
  const c = createConversation({ title: "T", workspace: "/w" });
  await saveConversation(dir, c);
  const back = await getConversation(dir, c.id);
  assert.equal(back.title, "T");
  assert.equal(back.transcript.length, 0);
});

test("appendMessage adds timestamped turns with profile attribution", async () => {
  const dir = await tmp();
  const c = createConversation();
  await saveConversation(dir, c);
  await appendMessage(dir, c, { role: "user", content: "hi", provider: "mock", profileId: "mock@a" });
  await appendMessage(dir, c, { role: "assistant", content: "yo", provider: "mock", profileId: "mock@a" });
  const back = await getConversation(dir, c.id);
  assert.equal(back.transcript.length, 2);
  assert.equal(back.transcript[0].seq, 1);
  assert.equal(back.transcript[1].profileId, "mock@a");
  assert.ok(back.updatedAt >= c.createdAt);
});

test("listConversations sorts by most recent", async () => {
  const dir = await tmp();
  const a = createConversation({ title: "A" });
  const b = createConversation({ title: "B" });
  await saveConversation(dir, a);
  await saveConversation(dir, b);
  await appendMessage(dir, a, { role: "user", content: "later", provider: "mock", profileId: "mock@a" });
  const all = await listConversations(dir);
  assert.equal(all[0].id, a.id);
});

test("exportMarkdown renders title, summary, transcript", async () => {
  const dir = await tmp();
  const c = createConversation({ title: "My chat" });
  c.summary = "brief summary";
  await saveConversation(dir, c);
  await appendMessage(dir, c, { role: "user", content: "q?", provider: "mock", profileId: "mock@a" });
  await appendMessage(dir, c, { role: "assistant", content: "a!", provider: "mock", profileId: "mock@a" });
  const md = await exportMarkdown(c);
  assert.match(md, /# My chat/);
  assert.match(md, /brief summary/);
  assert.match(md, /q\?/);
  assert.match(md, /a!/);
});
