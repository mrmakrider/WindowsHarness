import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import express from "express";
import { chatbridgeRouter } from "../src/harness-router.js";
import { resolveWorkspace } from "../src/config.js";

test("chatbridge router end-to-end", async (t) => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "cb-e2e-"));
  const workspace = resolveWorkspace();

  const app = express();
  app.use(express.json());
  app.use("/chatbridge", chatbridgeRouter({ dataDir, workspace }));
  const server = app.listen(0);
  await new Promise((r) => server.once("listening", r));
  const base = `http://127.0.0.1:${server.address().port}/chatbridge`;

  try {
    const st = await fetch(`${base}/api/state`).then((r) => r.json());
    assert.ok(Array.isArray(st.profiles) && Array.isArray(st.convos) && st.workspace);

    const c = await fetch(`${base}/api/conversations`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ title: "E2E" }),
    }).then((r) => r.json());
    assert.ok(c.convo?.id);

    const ask = await fetch(`${base}/api/ask`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        convId: c.convo.id,
        query: "say hi",
        profileId: "mock@builtin",
        allowEdits: false,
      }),
    }).then((r) => r.json());
    assert.ok(ask.reply && ask.convo);

    const bad = await fetch(`${base}/api/ask`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ query: "x" }),
    });
    assert.equal(bad.status, 400);

    const bad2 = await fetch(`${base}/api/switch`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ profileId: 123 }),
    });
    assert.equal(bad2.status, 400);

    const js = await fetch(`${base}/bridge.js`);
    assert.ok(js.ok && js.headers.get("content-type").includes("javascript"));

    const idx = await fetch(`${base}/`);
    assert.ok(idx.ok && idx.headers.get("content-type").includes("html"));
  } finally {
    server.close();
    await fs.rm(dataDir, { recursive: true, force: true });
  }
});
