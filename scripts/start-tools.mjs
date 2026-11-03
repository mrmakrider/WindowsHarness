#!/usr/bin/env node
/**
 * start-tools.mjs — Start the local helper servers (Secret Box + Workflow
 * Console) as detached background processes. Safe to run anytime; skips any
 * port already in use.
 *
 * Usage:  node scripts/start-tools.mjs
 */
import { spawn } from "node:child_process";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

const TOOLS = [
  { script: "secret-box.mjs", port: 8730, url: "http://127.0.0.1:8730", name: "Secret Box" },
  { script: "settings-console.mjs", port: 8740, url: "http://127.0.0.1:8740", name: "Workflow Console" },
];

function isListening(port) {
  return new Promise((resolve) => {
    const sock = net.connect({ host: "127.0.0.1", port }, () => { sock.destroy(); resolve(true); });
    sock.on("error", () => resolve(false));
  });
}

(async () => {
  for (const t of TOOLS) {
    if (await isListening(t.port)) {
      console.log(`✓ ${t.name} already running at ${t.url}`);
      continue;
    }
    const child = spawn(process.execPath, [path.join("scripts", t.script), "--port", String(t.port)], {
      cwd: ROOT,
      detached: true,
      stdio: "ignore",
    });
    child.unref();
    console.log(`▶ ${t.name} started at ${t.url}`);
  }
  console.log("\nTip: keep these running while you use the pages. Press the close button / Ctrl+C only if you launched this in a terminal you want to keep.");
})();
