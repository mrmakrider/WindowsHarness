const fs = require('fs');
const path = require('path');

const ROOT = path.resolve('.harness-data');
const USER = path.join(ROOT, 'users', 'ACICO0_m.duaibes');

function readJson(p, fallback) {
  try { return JSON.parse(fs.readFileSync(p, 'utf8')); }
  catch (e) { return fallback; }
}
function writeJson(p, data) {
  fs.writeFileSync(p, JSON.stringify(data, null, 2), 'utf8');
}

// ---- 1. Backup per-user dir ----
const ts = Date.now();
const backupDir = path.join(ROOT, 'users', `__backup_before_migrate_${ts}`);
if (fs.existsSync(USER)) {
  fs.cpSync(USER, backupDir, { recursive: true });
  console.log('Backup created:', backupDir);
}

// ---- 2. Sessions merge ----
const rootSessions = readJson(path.join(ROOT, 'sessions.json'), []);
const userSessions = readJson(path.join(USER, 'sessions.json'), []);

const byId = new Map();
for (const s of rootSessions) byId.set(s.id, s);

let addedSessions = 0, mergedSessions = 0;
for (const us of userSessions) {
  const existing = byId.get(us.id);
  if (!existing) {
    byId.set(us.id, us);
    addedSessions++;
  } else {
    // merge messages: append user-only (not already present, by JSON equality)
    const seen = new Set(existing.messages.map(m => JSON.stringify(m)));
    let appended = 0;
    for (const m of us.messages) {
      const k = JSON.stringify(m);
      if (!seen.has(k)) { existing.messages.push(m); seen.add(k); appended++; }
    }
    if (appended > 0) {
      existing.updatedAt = us.updatedAt || existing.updatedAt;
      mergedSessions++;
    }
  }
}
const mergedSessionsArr = [...byId.values()];
writeJson(path.join(USER, 'sessions.json'), mergedSessionsArr);
console.log(`Sessions: root=${rootSessions.length}, user=${userSessions.length}, total after=${mergedSessionsArr.length}, added=${addedSessions}, extended=${mergedSessions}`);

// ---- 3. chat-history merge ----
const rootChat = readJson(path.join(ROOT, 'chat-history.json'), { messages: [] });
const userChat = readJson(path.join(USER, 'chat-history.json'), { messages: [] });
const rootMsgs = Array.isArray(rootChat.messages) ? rootChat.messages : [];
const userMsgs = Array.isArray(userChat.messages) ? userChat.messages : [];

const seenChat = new Set(rootMsgs.map(m => JSON.stringify(m)));
let chatAdded = 0;
for (const m of userMsgs) {
  const k = JSON.stringify(m);
  if (!seenChat.has(k)) { seenChat.add(k); chatAdded++; }
}
const mergedChatMsgs = [...rootMsgs];
for (const m of userMsgs) {
  const k = JSON.stringify(m);
  if (seenChat.has(k) && !rootMsgs.some(r => JSON.stringify(r) === k)) {
    mergedChatMsgs.push(m);
  }
}
// simpler: rebuild = rootMsgs (already unique) + user msgs not in root
const finalChat = [...rootMsgs];
const rootKeys = new Set(rootMsgs.map(m => JSON.stringify(m)));
for (const m of userMsgs) {
  const k = JSON.stringify(m);
  if (!rootKeys.has(k)) finalChat.push(m);
}
writeJson(path.join(USER, 'chat-history.json'), { messages: finalChat });
console.log(`chat-history: root=${rootMsgs.length}, user=${userMsgs.length}, total after=${finalChat.length}, user-appended=${userMsgs.filter(m=>!rootKeys.has(JSON.stringify(m))).length}`);

// ---- 4. memory merge (user is empty; prefer root copy) ----
const rootMem = readJson(path.join(ROOT, 'memory.json'), []);
const userMem = readJson(path.join(USER, 'memory.json'), []);
if (Array.isArray(userMem) && userMem.length === 0 && Array.isArray(rootMem) && rootMem.length > 0) {
  writeJson(path.join(USER, 'memory.json'), rootMem);
  console.log(`memory: copied root (${rootMem.length} items) -> user`);
} else {
  console.log(`memory: left as-is (user has ${userMem.length} items, root has ${rootMem.length})`);
}

console.log('Migration complete.');
