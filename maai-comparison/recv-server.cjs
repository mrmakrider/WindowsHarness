const https = require('https');
const fs = require('fs');
const path = require('path');

const OUT_DIR = path.join(__dirname, 'out');
const LOG = path.join(__dirname, 'server-status.log');
if (!fs.existsSync(OUT_DIR)) fs.mkdirSync(OUT_DIR, { recursive: true });

const log = (m) => {
  try { fs.appendFileSync(LOG, new Date().toISOString() + ' ' + m + '\n'); } catch (e) {}
};

let options;
try {
  options = {
    pfx: fs.readFileSync(path.join(__dirname, 'cert.pfx')),
    passphrase: 'harness123'
  };
  log('pfx loaded');
} catch (e) {
  log('pfx FAILED: ' + e.message);
  process.exit(1);
}

const handler = (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }
  if (req.method === 'GET') { res.writeHead(200, { 'Content-Type': 'text/plain' }); res.end('ok'); return; }
  if (req.method !== 'POST') { res.writeHead(405); res.end('POST only'); return; }
  let body = '';
  req.setEncoding('utf8');
  req.on('data', (c) => { body += c; });
  req.on('end', () => {
    try {
      const parsed = JSON.parse(body);
      const buf = Buffer.from(parsed.b64, 'base64');
      const name = (parsed.name || 'image.png').replace(/[^a-zA-Z0-9._-]/g, '');
      const outPath = path.join(OUT_DIR, name);
      fs.writeFileSync(outPath, buf);
      log('SAVED ' + outPath + ' (' + buf.length + ' bytes)');
      res.writeHead(200); res.end('ok');
    } catch (e) { res.writeHead(400); res.end('bad'); }
  });
};

const server = https.createServer(options, handler);
server.listen(8791, '127.0.0.1', () => { log('listening on 8791'); });
server.on('error', (e) => { log('server error: ' + e.message); });
