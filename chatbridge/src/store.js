import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";

/**
 * store.js — canonical conversation store.
 *
 * Every conversation is a single JSON file on disk. It is the single source
 * of truth and never depends on any vendor account. Writes are atomic
 * (write-temp + rename) so a crash can't corrupt a conversation.
 */

export async function ensureStoreDir(dir) {
  await fs.mkdir(dir, { recursive: true });
}

function fileFor(dir, id) {
  return path.join(dir, `${id}.json`);
}

async function writeJsonAtomic(file, obj) {
  const tmp = `${file}.${process.pid}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(obj, null, 2), "utf8");
  try {
    await fs.rename(tmp, file);
  } catch (err) {
    await fs.rm(tmp, { force: true });
    throw err;
  }
}

export function createConversation({ title = "Untitled conversation", workspace = "" } = {}) {
  const now = new Date().toISOString();
  return {
    id: randomUUID(),
    title,
    workspace,
    createdAt: now,
    updatedAt: now,
    summary: "",
    activeProfileId: null,
    attachedFiles: [],
    meta: {},
    transcript: [],
  };
}

export async function saveConversation(dir, convo) {
  await ensureStoreDir(dir);
  convo.updatedAt = new Date().toISOString();
  await writeJsonAtomic(fileFor(dir, convo.id), convo);
  return convo;
}

export async function getConversation(dir, id) {
  const raw = await fs.readFile(fileFor(dir, id), "utf8");
  return JSON.parse(raw);
}

export async function listConversations(dir) {
  await ensureStoreDir(dir);
  const entries = await fs.readdir(dir, { withFileTypes: true });
  const convos = [];
  for (const e of entries) {
    if (e.isFile() && e.name.endsWith(".json")) {
      try {
        const c = JSON.parse(
          await fs.readFile(path.join(dir, e.name), "utf8"),
        );
        convos.push(c);
      } catch {
        /* skip corrupt file */
      }
    }
  }
  return convos.sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1));
}

export async function appendMessage(dir, convo, { role, content, provider, profileId }) {
  convo.transcript.push({
    seq: convo.transcript.length + 1,
    role,
    content,
    provider: provider || convo.activeProfileId?.split("@")[0] || null,
    profileId: profileId || convo.activeProfileId || null,
    ts: new Date().toISOString(),
  });
  convo.updatedAt = new Date().toISOString();
  await writeJsonAtomic(fileFor(dir, convo.id), convo);
  return convo;
}

export async function updateMeta(dir, convo) {
  await writeJsonAtomic(fileFor(dir, convo.id), convo);
}

export async function exportMarkdown(convo) {
  const lines = [];
  lines.push(`# ${convo.title}`);
  lines.push("");
  lines.push(`- created: ${convo.createdAt}`);
  lines.push(`- workspace: ${convo.workspace || "—"}`);
  lines.push("");
  if (convo.summary) {
    lines.push("## Running summary");
    lines.push("");
    lines.push(convo.summary);
    lines.push("");
  }
  lines.push("## Transcript");
  lines.push("");
  for (const t of convo.transcript) {
    const role = t.role === "user" ? "**You**" : "**Assistant**";
    lines.push(`### ${role} (${t.provider || "unknown"} / ${t.profileId || "?"})`);
    lines.push("");
    lines.push(t.content);
    lines.push("");
  }
  return lines.join("\n");
}
