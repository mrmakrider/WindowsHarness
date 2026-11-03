import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'scripts', 'bing-download.mjs');
const { sniff } = await import(`file://${SCRIPT}`);

test('sniff recognizes JPEG and PNG magic bytes', () => {
  const jpeg = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]);
  assert.deepEqual(sniff(jpeg), { ext: 'jpg', desc: 'JPEG' });

  const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  assert.deepEqual(sniff(png), { ext: 'png', desc: 'PNG' });
});

test('sniff rejects non-image bytes', () => {
  const junk = Uint8Array.from([0xde, 0xad, 0xbe, 0xef]);
  assert.equal(sniff(junk), null);
});

test('CLI errors with a helpful message when URL is missing', () => {
  assert.throws(
    () => execFileSync(process.execPath, [SCRIPT], { encoding: 'utf8' }),
    /image URL is required/
  );
});

test('CLI errors when the response is not an image', () => {
  assert.throws(
    () => execFileSync(process.execPath, [SCRIPT, 'https://example.com/not-an-image'], { encoding: 'utf8' }),
    /error:/
  );
});
