#!/usr/bin/env node
/**
 * enter-secret.mjs — Securely set a single API key in <workspace>/.env
 * from the terminal. Input is HIDDEN (no echo), never printed, and never
 * goes through the chat.
 *
 * Usage:
 *   node scripts/enter-secret.mjs CF_API_TOKEN      # prompts hidden
 *   node scripts/enter-secret.mjs CF_API_TOKEN --clear   # remove that key
 *
 * Valid keys: CF_API_TOKEN, CF_ACCOUNT_ID, HF_TOKEN, FAL_KEY,
 *             IMAGE_API_BASE, IMAGE_API_KEY
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const ENV_PATH = path.join(ROOT, ".env");
const VALID = new Set(["CF_API_TOKEN", "CF_ACCOUNT_ID", "HF_TOKEN", "FAL_KEY", "IMAGE_API_BASE", "IMAGE_API_KEY"]);

const args = process.argv.slice(2);
const key = args[0];
const doClear = args.includes("--clear");

if (!key || !VALID.has(key)) {
  console.error("usage: node scripts/enter-secret.mjs <KEY> [--clear]");
  console.error("valid keys: " + [...VALID].join(", "));
  process.exit(2);
}

function readHidden(question) {
  return new Promise((resolve) => {
    process.stdout.write(question);
    const stdin = process.stdin;
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding("utf8");
    let val = "";
    const onData = (ch) => {
      if (ch === "\r" || ch === "\n") { cleanup(); resolve(val); }
      else if (ch === "\u0003") { cleanup(); process.exit(130); }
      else if (ch === "\b" || ch === "\x7f") { val = val.slice(0, -1); }
      else if (ch.length === 1) { val += ch; }
    };
    function cleanup() {
      stdin.removeListener("data", onData);
      stdin.setRawMode(false);
      stdin.pause();
      process.stdout.write("\n");
    }
    stdin.on("data", onData);
  });
}

function readEnvLines() {
  if (!fs.existsSync(ENV_PATH)) return [];
  return fs.readFileSync(ENV_PATH, "utf8").split(/\r?\n/);
}

function writeEnv(key, value) {
  const lines = readEnvLines();
  const out = [];
  let replaced = false;
  for (const line of lines) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (m && m[1] === key) {
      if (value !== null) out.push(`${key}=${value}`);
      replaced = true;
    } else {
      out.push(line);
    }
  }
  if (!replaced && value !== null) out.push(`${key}=${value}`);
  fs.writeFileSync(ENV_PATH, out.join("\n") + "\n", { mode: 0o600 });
}

(async () => {
  if (doClear) {
    writeEnv(key, null);
    console.log(`✓ removed ${key} from .env`);
    return;
  }
  const value = await readHidden(`Enter value for ${key} (hidden): `);
  if (!value) { console.log("aborted: empty value"); process.exit(1); }
  writeEnv(key, value);
  console.log(`✓ saved ${key} to .env (${value.length} chars, not shown)`);
})();
