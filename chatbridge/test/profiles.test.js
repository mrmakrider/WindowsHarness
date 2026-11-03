import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { ProfileVault, makeProfileId } from "../src/profiles.js";

async function tmpVault() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "cb-profiles-"));
  return new ProfileVault(dir, "test-pass");
}

test("makeProfileId normalizes labels", () => {
  assert.equal(makeProfileId("claude", "My Personal!"), "claude@my-personal");
});

test("vault add/get/updateSecret/remove round-trip", async () => {
  const v = await tmpVault();
  const a = await v.add({ provider: "claude", label: "Personal" });
  assert.equal(a.id, "claude@personal");
  assert.equal(a.hasSecret, false);
  assert.equal(a.secret, undefined); // redacted

  const b = await v.updateSecret("claude@personal", { apiKey: "sk-x" });
  assert.equal(b.hasSecret, true);

  const g = await v.get("claude@personal");
  assert.equal(g.secret.apiKey, "sk-x");

  assert.ok(await v.remove("claude@personal"));
  await assert.rejects(() => v.get("claude@personal"), /Unknown profile/);
});

test("concurrent adds are serialized (no lost update)", async () => {
  const v = await tmpVault();
  await Promise.all([
    v.add({ provider: "claude", label: "A" }),
    v.add({ provider: "chatgpt", label: "B" }),
  ]);
  const list = await v.list();
  assert.equal(list.length, 2);
});
