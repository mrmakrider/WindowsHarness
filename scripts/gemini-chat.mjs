#!/usr/bin/env node
// gemini-chat.mjs — chat directly with Google AI Studio (Gemini API) from the
// Windows Harness workspace.
//
// Uses the GEMINI_API_KEY in .env (an AQ.-prefixed AI Studio auth key) to call
// the Gemini Interactions REST API. Retries across a model list with backoff so
// temporary demand spikes degrate gracefully.
//
// Usage:
//   node scripts/gemini-chat.mjs "prompt text"
//   node scripts/gemini-chat.mjs -m gemini-4-carbon -f prompt.txt
//   node scripts/gemini-chat.mjs -o report.md "audit the project"
//   echo "..." | node scripts/gemini-chat.mjs --stdin
//
// Flags:
//   -m, --model       model id (repeatable = fallback chain)
//   -f, --file        read prompt from file
//   --stdin           read prompt from stdin
//   --system TEXT      system instruction
//   -o, --out PATH    also write the reply to PATH (for a full text reply)
//   -j, --json        print the full JSON interaction
//   --max-attempts N  retry attempts per model (default 4)
//   -q, --quiet       suppress progress on stderr

import { readFileSync } from "node:fs";
import { exit } from "node:process";

const DEFAULT_MODELS = ["gemini-4-hydrogen", "gemini-4-neon", "gemini-3.5-flash-lite"];
const API_URL = "https://generativelanguage.googleapis.com/v1beta/interactions";

// ---- arg parsing -----------------------------------------------------------
const argv = process.argv.slice(2);
function take(flag) {
  const i = argv.indexOf(flag);
  if (i === -1 && /^-/.test(flag)) return undefined;
  if (i === -1) return undefined;
  return argv.splice(i, 2)[1];
}
const models = [];
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === "-m" || argv[i] === "--model") models.push(argv.splice(i + 1, 1)[0]);
}
const modelFlag = take("--model");
if (modelFlag) models.push(modelFlag);
const file = take("-f") || take("--file");
const stdinFlag = argv.includes("--stdin");
const system = take("--system");
const outFile = take("-o") || take("--out");
const wantJson = argv.includes("-j") || argv.includes("--json");
const quiet = argv.includes("-q") || argv.includes("--quiet");
let maxAttempts = 4;
const ma = take("--max-attempts");
if (ma) maxAttempts = parseInt(ma, 10) || 4;

// ---- env -------------------------------------------------------------------
function loadEnv(file) {
  const env = {};
  for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m) env[m[1]] = m[2];
  }
  return env;
}
const env = loadEnv(".env");
const key = process.env.GEMINI_API_KEY || env.GEMINI_API_KEY;
if (!key) {
  console.error("[gemini-chat] ERROR: GEMINI_API_KEY not found in .env or environment.");
  exit(2);
}

// ---- prompt -----------------------------------------------------------------
let prompt = argv.filter((a) => !a.startsWith("-") && a !== "--stdin").join(" ");
if (file) prompt = readFileSync(file, "utf8");
if (stdinFlag || (!prompt && !process.stdin.isTTY)) {
  prompt = (prompt ? prompt + "\n" : "") + readFileSync(0, "utf8").trim();
}
if (!prompt.trim()) {
  console.error("[gemini-chat] ERROR: no prompt provided.");
  console.error("Usage: node scripts/gemini-chat.mjs [options] \"prompt\"");
  exit(2);
}

// ---- call -------------------------------------------------------------------
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (msg) => { if (!quiet) console.error("[gemini-chat] " + msg); };

async function callOnce(model, promptText) {
  const payload = { model, input: promptText };
  if (system) payload.config = { systemInstruction: system };
  const res = await fetch(API_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": key },
    body: JSON.stringify(payload),
  });
  const text = await res.text();
  if (!res.ok) {
    let msg = text;
    try { msg = JSON.parse(text)?.error?.message || text; } catch {}
    throw new Error("HTTP " + res.status + ": " + msg);
  }
  return JSON.parse(text);
}

function extractText(interaction) {
  // New-style: steps[] with model_output -> content[] -> text
  const steps = interaction?.steps;
  if (Array.isArray(steps)) {
    for (const s of steps) {
      if (s?.type === "model_output" && Array.isArray(s?.content)) {
        for (const c of s.content) if (typeof c?.text === "string") return c.text;
      }
    }
    // aggregate all text
    const parts = [];
    for (const s of steps) if (Array.isArray(s?.content)) for (const c of s.content) if (typeof c?.text === "string") parts.push(c.text);
    if (parts.length) return parts.join("\n");
  }
  // Legacy-style fallback
  const cand = interaction?.candidates?.[0]?.content?.parts;
  if (Array.isArray(cand)) {
    const t = cand.map((p) => p?.text || "").filter(Boolean).join("\n");
    if (t) return t;
  }
  return JSON.stringify(interaction);
}

const chain = models.length ? models : DEFAULT_MODELS;
let lastErr;
for (const model of chain) {
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      log(`calling ${model} (attempt ${attempt}/${maxAttempts})`);
      const interaction = await callOnce(model, prompt);
      if (wantJson) {
        console.log(JSON.stringify(interaction, null, 2));
      } else {
        const reply = extractText(interaction);
        console.log(reply);
      }
      if (outFile) {
        const { writeFileSync } = await import("node:fs");
        const content = wantJson ? JSON.stringify(interaction, null, 2) : extractText(interaction);
        writeFileSync(outFile, content, "utf8");
        log(`wrote ${outFile} (${content.length} chars)`);
      }
      exit(0);
    } catch (e) {
      lastErr = e;
      log(`  ${e.message}`);
      if (attempt < maxAttempts) {
        const backoff = 1500 * attempt;
        log(`  retrying in ${backoff}ms…`);
        await sleep(backoff);
      }
    }
  }
}
console.error("[gemini-chat] FAILED after all models/attempts. Last error: " + (lastErr?.message || lastErr));
exit(1);
