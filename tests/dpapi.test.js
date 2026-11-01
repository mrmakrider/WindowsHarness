import { test } from "node:test";
import assert from "node:assert/strict";
import {
  isDpapiAvailable,
  protectText,
  unprotectText,
  secureStore,
  secureLoad,
  ENCRYPTED_PREFIX,
} from "../server/lib/dpapi.js";

test("secureStore/secureLoad round-trip when DPAPI is available", (t) => {
  if (!isDpapiAvailable()) {
    t.skip("DPAPI not available on this machine");
    return;
  }
  const secret = "sk-test-very-secret-value-1234567890";
  const stored = secureStore(secret);
  assert.ok(stored.startsWith(ENCRYPTED_PREFIX), "stored value must be marked encrypted");
  assert.notEqual(stored, secret, "must not store plaintext");
  assert.equal(secureLoad(stored), secret, "round-trip must restore plaintext");
  // Unencrypted values pass through untouched.
  assert.equal(secureLoad("plain"), "plain");
  assert.equal(secureStore("plain"), "plain");
});

test("protectText/unprotectText work together correctly when DPAPI available", (t) => {
  if (!isDpapiAvailable()) {
    t.skip("DPAPI not available on this machine");
    return;
  }
  const res = protectText("hello-secret");
  assert.equal(res.ok, true);
  const back = unprotectText(res.value);
  assert.equal(back.ok, true);
  assert.equal(back.value, "hello-secret");
});

test("protectText degrades gracefully (returns ok=false, original value) when DPAPI unavailable", (t) => {
  if (isDpapiAvailable()) {
    t.skip("DPAPI IS available; cannot test the unavailable path");
    return;
  }
  const res = protectText("plain");
  assert.equal(res.ok, false);
  assert.equal(res.value, "plain");
});
