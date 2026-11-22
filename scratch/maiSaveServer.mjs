import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'generated-images');
fs.mkdirSync(OUT, { recursive: true });

const PORT = 18999;

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
};

const server = http.createServer((req, res) => {
  const send = (code, obj) => {
    res.writeHead(code, { 'Content-Type': 'application/json', ...CORS });
    res.end(JSON.stringify(obj));
  };
  if (req.method === 'OPTIONS') {
    res.writeHead(204, CORS);
    res.end();
    return;
  }
  if (req.method === 'POST' && req.url.startsWith('/save')) {
    let body = '';
    req.on('data', (d) => {
      body += d;
      if (body.length > 64 * 1024 * 1024) req.destroy();
    });
    req.on('end', () => {
      try {
        const j = JSON.parse(body);
        const name = String(j.name || 'mai-image.png').replace(/[^a-zA-Z0-9._-]/g, '').slice(-80);
        const b64 = String(j.b64 || '');
        const buf = Buffer.from(b64, 'base64');
        if (buf.length === 0) return send(400, { error: 'empty payload' });
        const full = path.join(OUT, name);
        fs.writeFileSync(full, buf);
        send(200, { ok: true, file: 'generated-images/' + name, bytes: buf.length });
      } catch (e) {
        send(500, { error: e.message });
      }
    });
  } else {
    send(404, { error: 'not found' });
  }
});

server.listen(PORT, '127.0.0.1', () => console.log('MAI_SAVE_READY ' + PORT));
