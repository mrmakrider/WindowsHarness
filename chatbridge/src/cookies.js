/**
 * cookies.js — session-cookie handling for provider auth.
 *
 * The most reliable way to stay logged in to claude.ai / chatgpt.com is to
 * sign in ONCE in a real browser, capture the session cookies, and store them
 * (encrypted) in the profile vault. On every later launch, the adapter re-applies
 * them so the automated browser is already authenticated — no Google
 * automation-detection, no repeated 2FA.
 *
 * Cookie JSON follows the Chrome DevTools / "Cookie-Editor" export shape:
 *   [{ name, value, domain, path, expirationDate, httpOnly, secure, sameSite, ... }]
 */

/** Normalize a raw cookie jar (Chrome-shaped) into Puppeteer setCookie shape. */
export function normalizeCookies(jar) {
  if (!Array.isArray(jar)) return [];
  return jar
    .map((c) => {
      const out = {};
      if (c.name !== undefined) out.name = String(c.name);
      if (c.value !== undefined) out.value = String(c.value);
      if (c.domain) out.domain = String(c.domain);
      if (c.path) out.path = String(c.path);
      else out.path = "/";
      // Chrome uses seconds-since-epoch `expirationDate`; Puppeteer uses `expires`
      if (typeof c.expirationDate === "number") out.expires = c.expirationDate;
      else if (typeof c.expires === "number") out.expires = c.expires;
      if (c.httpOnly) out.httpOnly = true;
      if (c.secure) out.secure = true;
      if (c.sameSite) {
        const s = String(c.sameSite).toLowerCase();
        out.sameSite =
          s === "lax" ? "Lax" : s === "strict" ? "Strict" : s === "none" ? "None" : c.sameSite;
      }
      return out;
    })
    .filter((c) => c.name && (c.domain || c.url));
}

/** Validate + normalize a cookie jar; throws on malformed entries. */
export function validateCookieJar(jar) {
  if (!Array.isArray(jar)) throw new Error("Cookie jar must be a JSON array");
  for (const c of jar) {
    if (!c || typeof c !== "object") throw new Error("Invalid cookie entry");
    if (!c.name || c.value === undefined) throw new Error("Each cookie needs name + value");
  }
  return normalizeCookies(jar);
}
