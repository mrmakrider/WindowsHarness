/**
 * imageWorkspaceNotes.js — Persist Code-mode image attachments to `.harness/attachments/`
 * and generate model-only notes so shell tools (python, OCR, scripts) can read them.
 *
 * Ported from Sanuu7/AndroidHarness ImageWorkspaceNotes.kt (#149).
 */
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';

const DATA_URL_RE = /^data:(image\/[a-z0-9.+-]+);base64,([a-z0-9+/=\s]+)$/i;

const EXT_MAP = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'image/bmp': '.bmp',
};

function sanitizeFilename(name) {
  return String(name || 'image')
    .replace(/[^a-zA-Z0-9._-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 64) || 'image';
}

export function buildWorkspaceImageNote(name, relPath) {
  return `[Attached image ${name} saved into the workspace at ${relPath}; open that file with shell tools (python, tesseract, scripts) when you need to read or process it.]`;
}

/**
 * Save data-URL or buffer image attachments inside `<workspaceRoot>/.harness/attachments/`.
 * Returns an array of `{ name, relPath, absPath, note }`.
 */
export function saveAttachmentsToWorkspace(workspaceRoot, attachments = []) {
  if (!workspaceRoot || !Array.isArray(attachments) || attachments.length === 0) return [];
  const attachDir = path.join(workspaceRoot, '.harness', 'attachments');
  const saved = [];

  for (let i = 0; i < attachments.length; i++) {
    const att = attachments[i];
    if (!att) continue;
    const rawData = typeof att === 'string' ? att : att.dataUrl || att.data || '';
    const match = typeof rawData === 'string' ? DATA_URL_RE.exec(rawData.trim()) : null;
    if (!match) continue;

    const mime = match[1].toLowerCase();
    const ext = EXT_MAP[mime] || '.png';
    const b64 = match[2].replace(/\s+/g, '');
    const buf = Buffer.from(b64, 'base64');
    if (buf.length === 0) continue;

    fs.mkdirSync(attachDir, { recursive: true });
    const hash = crypto.createHash('sha256').update(buf).digest('hex').slice(0, 10);
    const base = sanitizeFilename((typeof att === 'object' && att.name) || `attachment_${i + 1}`).replace(
      /\.[a-z0-9]+$/i,
      '',
    );
    const fileName = `${base}_${hash}${ext}`;
    const absPath = path.join(attachDir, fileName);
    if (!fs.existsSync(absPath)) {
      fs.writeFileSync(absPath, buf);
    }
    const relPath = `.harness/attachments/${fileName}`;
    saved.push({
      name: (typeof att === 'object' && att.name) || fileName,
      relPath,
      absPath,
      note: buildWorkspaceImageNote((typeof att === 'object' && att.name) || fileName, relPath),
    });
  }

  return saved;
}

/**
 * Append workspace attachment notes to a user prompt copy intended ONLY for the model
 * (never persisted into visible UI bubbles).
 */
export function annotatePromptWithSavedAttachments(promptText, savedAttachments = []) {
  if (!Array.isArray(savedAttachments) || savedAttachments.length === 0) return promptText;
  const notes = savedAttachments
    .map(s => s.note)
    .filter(n => n && !String(promptText || '').includes(n));
  if (notes.length === 0) return promptText;
  const base = String(promptText || '');
  return base.trim() ? `${base}\n\n${notes.join('\n')}` : notes.join('\n');
}
