import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'scripts', 'bing-brief.mjs');
const { buildBrief, buildEditPrompt } = await import(`file://${SCRIPT}`);

test('buildBrief produces a prompt that includes the subject and quality boosters', () => {
  const b = buildBrief('a matte black vase with a tulip');
  assert.ok(b.prompt.includes('a matte black vase with a tulip'));
  assert.ok(b.prompt.includes('ultra-detailed'));
  assert.ok(b.prompt.includes('8k'));
  assert.ok(b.prompt.includes('no watermark'));
});

test('buildBrief applies style-specific art direction', () => {
  const b = buildBrief('a ceramic mug', { style: 'product' });
  assert.ok(b.prompt.includes('commercial product photography'));
  assert.ok(b.prompt.includes('macro lens'));
  assert.equal(b.style, 'product');
  assert.equal(b.styleLabel, 'Product / Still Life');
});

test('buildBrief falls back to photo style for unknown styles', () => {
  const b = buildBrief('anything', { style: 'nope' });
  assert.equal(b.style, 'photo');
  assert.equal(b.styleLabel, 'Photorealistic');
});

test('buildBrief keeps a supported Bing ratio and emits a valid filename', () => {
  const b = buildBrief('A Sunset Over the Sea', { ratio: '3:2', style: 'landscape' });
  assert.equal(b.ratio, '3:2');
  assert.ok(b.prompt.includes('aspect ratio 3:2'));
  assert.equal(b.ratioNote, undefined);
  assert.ok(/^[a-z0-9-]+-landscape\.jpg$/.test(b.filename), `filename: ${b.filename}`);
  assert.equal(b.savePath, `generated-images/${b.filename}`);
});

test('buildBrief maps unsupported ratios to the nearest Bing option', () => {
  const b = buildBrief('A Sunset Over the Sea', { ratio: '16:9', style: 'landscape' });
  assert.equal(b.ratio, '3:2');
  assert.ok(b.prompt.includes('aspect ratio 3:2'));
  assert.match(b.ratioNote, /16:9/);
  const v = buildBrief('A Tower', { ratio: '4:3', style: 'photo' });
  assert.equal(v.ratio, '3:2');
  assert.match(v.ratioNote, /4:3/);
});

test('buildBrief supports the wildlife style', () => {
  const b = buildBrief('a jaguar in the rainforest', { style: 'wildlife' });
  assert.equal(b.style, 'wildlife');
  assert.ok(b.prompt.includes('wildlife photography'));
  assert.ok(b.prompt.includes('telephoto'));
});

test('buildBrief accepts per-component overrides (lighting/lens/comp/mood/art)', () => {
  const b = buildBrief('a dog wearing a jacket', {
    style: 'photo',
    lighting: 'golden hour warm low sun, long shadows',
    lens: '85mm prime lens, f/1.8, shallow depth of field',
    comp: 'rule of thirds, head-and-shoulders framing',
    mood: 'natural, warm, cinematic',
    art: 'hyperrealistic, fine fur and fabric texture',
  });
  assert.ok(b.prompt.includes('golden hour warm low sun'));
  assert.ok(b.prompt.includes('85mm prime lens, f/1.8'));
  assert.ok(b.prompt.includes('rule of thirds'));
  assert.ok(b.prompt.includes('fine fur and fabric texture'));
});

test('buildEditPrompt builds a Media.io-style identity-locked edit prompt', () => {
  const e = buildEditPrompt({
    scene: 'a Paris travel portrait at the Arc de Triomphe',
    outfit: 'a beige trench coat, light jeans, and white sneakers',
    ratio: '3:2',
  });
  assert.equal(e.mode, 'image-to-image');
  assert.ok(e.prompt.includes('carefully preserve the person'));
  assert.ok(e.prompt.includes('Arc de Triomphe'));
  assert.ok(e.prompt.includes('a beige trench coat'));
  assert.ok(e.prompt.includes('photorealistic texture'));
  assert.ok(e.prompt.endsWith('--ar 3:2'));
});

test('buildEditPrompt requires scene or outfit and accepts lighting/mood', () => {
  assert.throws(() => buildEditPrompt({}), /scene/);
  const e = buildEditPrompt({ scene: 'a rooftop portrait', lighting: 'golden hour', mood: 'editorial' });
  assert.ok(e.prompt.includes('golden hour'));
  assert.ok(e.prompt.includes('editorial'));
});

test('buildBrief always includes quality boosters and negatives', () => {
  const b = buildBrief('anything');
  ['ultra-detailed', '8k', 'no watermark', 'no text', 'no extra objects', 'natural proportions'].forEach((k) => {
    assert.ok(b.prompt.includes(k), `missing "${k}"`);
  });
});

test('CLI emits parseable JSON with --json', () => {
  const out = execFileSync(process.execPath, [SCRIPT, '--json', '--subject', 'a red rose', '--style', 'editorial'], {
    encoding: 'utf8',
  });
  const parsed = JSON.parse(out);
  assert.equal(parsed.style, 'editorial');
  assert.ok(parsed.prompt.includes('a red rose'));
  assert.ok(parsed.filename.endsWith('editorial.jpg'));
});

test('CLI errors when subject is missing', () => {
  assert.throws(() => execFileSync(process.execPath, [SCRIPT], { encoding: 'utf8' }));
});
