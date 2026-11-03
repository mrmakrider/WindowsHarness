import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizeCookies, validateCookieJar } from "../src/cookies.js";

test("normalizeCookies maps Chrome export → Puppeteer shape", () => {
  const jar = [
    {
      name: "sessionid",
      value: "abc123",
      domain: ".claude.ai",
      path: "/",
      expirationDate: 1780000000,
      httpOnly: true,
      secure: true,
      sameSite: "Lax",
    },
  ];
  const out = normalizeCookies(jar);
  assert.equal(out.length, 1);
  assert.equal(out[0].name, "sessionid");
  assert.equal(out[0].value, "abc123");
  assert.equal(out[0].domain, ".claude.ai");
  assert.equal(out[0].path, "/");
  assert.equal(out[0].expires, 1780000000);
  assert.equal(out[0].httpOnly, true);
  assert.equal(out[0].secure, true);
  assert.equal(out[0].sameSite, "Lax");
});

test("normalizeCookies defaults path and filters entries missing name/value/domain", () => {
  const out = normalizeCookies([
    { name: "a", value: "1", domain: ".x.com" }, // valid
    { value: "no-name" }, // dropped
    { name: "b", value: "2" }, // no domain → dropped (cannot set without origin)
  ]);
  assert.equal(out.length, 1);
  assert.equal(out[0].name, "a");
  assert.equal(out[0].path, "/");
});

test("validateCookieJar throws on malformed input", () => {
  assert.throws(() => validateCookieJar("nope"), /array/);
  assert.throws(
    () => validateCookieJar([{ value: "x" }]),
    /name \+ value/,
  );
  assert.doesNotThrow(() => validateCookieJar([{ name: "a", value: "1" }]));
});
