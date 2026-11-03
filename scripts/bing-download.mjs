#!/usr/bin/env node
/**
 * bing-download.mjs — Download a Bing Image Creator result straight into the
 * workspace, validate it, and print the inline-reference line.
 *
 * Motivation: Bing Image Creator (DALL·E 3) has no public API. After generating
 * in-browser, the results page exposes full-resolution image URLs like
 *   https://th.bing.com/th/id/OIG2.<id>?pid=ImgGn
 * This script fetches such a URL (or any image URL), verifies it's a real
 * JPEG/PNG, saves it under generated-images/, and prints the markdown line so
 * it renders inline in a reply/doc.
 *
 * Usage:
 *   node scripts/bing-download.mjs <url> [outPath] [--slug <name>]
 *
 * Examples:
 *   node scripts/bing-download.mjs "https://th.bing.com/th/id/OIG2.abc?pid=ImgGn"
 *   node scripts/bing-download.mjs "<url>" --slug a-jaguar
 *   node scripts/bing-download.mjs "<url>" "generated-images/my-custom.jpg"
 */
import { fileURLToPath } from "node:url";
import path from "node:path";
import fs from "node:fs";
import os from "node:os";
import { execFileSync } from "node:child_process";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const DEFAULT_DIR = path.join(ROOT, "generated-images");

function parseArgs(argv) {
  const out = { positional: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--slug") {
      out.slug = argv[i + 1];
      i++;
    } else if (a.startsWith("--")) {
      out[a.slice(2)] = argv[i + 1] && !String(argv[i + 1]).startsWith("--") ? argv[i + 1] : true;
      if (out[a.slice(2)] !== true) i++;
    } else {
      out.positional.push(a);
    }
  }
  return out;
}

function slugify(s) {
  return (s || "image").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48) || "image";
}

// Sniff image type from magic bytes. Returns { ext, desc } or null.
export function sniff(buffer) {
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { ext: "jpg", desc: "JPEG" };
  }
  if (buffer.length >= 8 && buffer[0] === 0x89 && buffer[1] === 0x50 &&
      buffer[2] === 0x4e && buffer[3] === 0x47) {
    return { ext: "png", desc: "PNG" };
  }
  if (buffer.length >= 4 && buffer[0] === 0x47 && buffer[1] === 0x49 &&
      buffer[2] === 0x46 && buffer[3] === 0x38) {
    return { ext: "gif", desc: "GIF" };
  }
  if (buffer.length >= 4 && buffer[0] === 0x57 && buffer[1] === 0x45 &&
      buffer[2] === 0x42 && buffer[3] === 0x50) {
    return { ext: "webp", desc: "WebP" };
  }
  return null;
}

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64)";

/**
 * Fetch an image URL into a Buffer, with a PowerShell fallback.
 *
 * Node's global fetch (undici) is sometimes blocked by CDNs like
 * th.bing.com (TLS/handshake or anti-bot behaviour). When it fails we fall
 * back to PowerShell's Invoke-WebRequest, which has worked reliably against
 * those hosts. Throws on non-2xx responses or total failure.
 */
async function fetchBuffer(url) {
  try {
    const res = await fetch(url, { headers: { "User-Agent": UA }, redirect: "follow" });
    if (!res.ok) throw new Error(`HTTP ${res.status} ${res.statusText} for ${url}`);
    return Buffer.from(await res.arrayBuffer());
  } catch (nativeErr) {
    // PowerShell fallback.
    const tmp = path.join(os.tmpdir(), `wh-dl-${process.pid}-${Date.now()}.img`);
    const cmd =
      `[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12; ` +
      `Invoke-WebRequest -Uri '${url}' -OutFile '${tmp}' -UserAgent '${UA}' -ErrorAction Stop`;
    try {
      execFileSync("powershell.exe", ["-NoProfile", "-Command", cmd], { stdio: "pipe" });
      const buffer = fs.readFileSync(tmp);
      fs.rmSync(tmp, { force: true });
      return buffer;
    } catch {
      fs.rmSync(tmp, { force: true });
      throw new Error(`fetch failed (native: ${nativeErr.message}); PowerShell fallback also failed`);
    }
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const url = args.positional[0];
  if (!url) {
    console.error("error: image URL is required.");
    console.error('Usage: node scripts/bing-download.mjs <url> [outPath] [--slug <name>]');
    process.exit(2);
  }

  let buffer;
  try {
    buffer = await fetchBuffer(url);
  } catch (e) {
    console.error("error: " + e.message);
    process.exit(1);
  }
  const kind = sniff(buffer);
  if (!kind) {
    console.error("error: response is not a recognized image (JPEG/PNG/GIF/WebP).");
    process.exit(1);
  }

  // Determine destination path.
  let outPath;
  const explicitOut = args.positional[1];
  const slug = args.slug || slugify(new URL(url).pathname.split("/").pop().replace(/[?#].*$/, ""));
  if (explicitOut) {
    outPath = path.isAbsolute(explicitOut) ? explicitOut : path.resolve(ROOT, explicitOut);
  } else {
    outPath = path.join(DEFAULT_DIR, `${slug}.${kind.ext}`);
  }

  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, buffer);

  const rel = path.relative(ROOT, outPath).split(path.sep).join("/");
  console.log(`✅ saved ${rel}  (${kind.desc}, ${buffer.length.toLocaleString()} bytes)`);
  console.log(`📎 inline reference:`);
  console.log(`   ![image](${rel})`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((e) => {
    console.error("error: " + e.message);
    process.exitCode = 1;
  });
}
