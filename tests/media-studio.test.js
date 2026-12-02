import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { parseHash, serializeRoute } from '../public/src/shared/router.js';
import { analyzePromptLocal, compilePrompt, decomposePromptToFields, extractPromptVariables } from '../public/src/studio/promptEngine.js';
import { computeCameraTelemetry } from '../public/src/studio/sceneStage.js';
import {
  PROMPT_CATEGORIES,
  SCENE_PRESETS,
  buildLookbookHtml,
  buildPromptCollectionText,
  buildTelemetryCsv,
  generateBatchMatrix,
} from '../public/src/studio/studioData.js';
import { createApp } from '../server/app.js';
import { ToolRegistry } from '../server/tools/index.js';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('Media Studio source exposes persistent generation queue controls and async job API', () => {
  const ui = fs.readFileSync(path.join(ROOT_DIR, 'public/src/studio/mediaStudio.js'), 'utf8');
  const routes = fs.readFileSync(path.join(ROOT_DIR, 'server/routes/media.routes.js'), 'utf8');
  assert.match(ui, /studio-job-queue/);
  assert.ok(ui.includes('/studio/jobs'));
  assert.ok(routes.includes("router.get('/studio/jobs'"));
  assert.ok(routes.includes("router.post('/studio/jobs'"));
  assert.ok(routes.includes("router.delete('/studio/jobs/:id'"));
});

test('Router supports #/studio route', () => {
  assert.deepEqual(parseHash('#/studio'), { name: 'studio', params: {} });
  assert.equal(serializeRoute({ name: 'studio' }), '#/studio');
});

test('public/index.html includes #tab-studio, #panel-studio, and media-studio.css', () => {
  const html = fs.readFileSync(path.join(ROOT_DIR, 'public/index.html'), 'utf8');
  assert.ok(html.includes('id="tab-studio"'));
  assert.ok(html.includes('id="panel-studio"'));
  assert.ok(html.includes('css/media-studio.css'));
});

test('compilePrompt adapts dialects, 3D telemetry, and negative prompts', () => {
  const telemetry = {
    shotDistance: 'close-up shot',
    elevationLabel: 'low-angle hero perspective',
    azimuthLabel: 'right three-quarter view',
    lensLabel: '85mm portrait telephoto lens',
    lightingRatio: 'Key:Fill 4.0:1',
  };

  const mj = compilePrompt(
    {
      subject: 'Titanium chronometer watch',
      details: 'sapphire crystal',
      style: 'photorealistic',
      targetModel: 'midjourney',
      aspectRatio: '16:9',
      material: { metalness: 0.9, roughness: 0.1, emissive: false },
      lightingPreset: 'dramatic',
      lights: { key: { intensity: 2.0 }, fill: { intensity: 0.15 }, back: { intensity: 1.1 } },
    },
    telemetry,
  );
  assert.ok(mj.prompt.includes('Titanium chronometer watch, sapphire crystal'));
  assert.ok(mj.prompt.includes('85mm portrait telephoto lens'));
  assert.ok(mj.prompt.includes('--ar 16:9 --v 6'));
  assert.ok(mj.negativePrompt.includes('cartoon'));

  const vid = compilePrompt({
    mediaType: 'video',
    subject: 'Neon hovercar drifting in rain',
    style: 'cyberpunk',
    targetModel: 'video',
  });
  assert.ok(vid.prompt.includes('24fps temporal coherence'));
  assert.ok(vid.negativePrompt.includes('flickering'));
});

test('computeCameraTelemetry classifies elevation, distance, and lens', () => {
  const tLow = computeCameraTelemetry({
    camera: { position: [2, -1.2, 4], target: [0, 0.5, 0], focalLength: 24 },
    lights: { key: { intensity: 1.5 }, fill: { intensity: 0.5 } },
  });
  assert.equal(tLow.elevationLabel, 'low-angle hero perspective');
  assert.equal(tLow.shotDistance, 'close-up shot');
  assert.ok(tLow.lensLabel.includes('24mm ultra-wide'));
  assert.equal(tLow.lightingRatio, 'Key:Fill 3.0:1');

  const tTop = computeCameraTelemetry({
    camera: { position: [0.1, 15, 1.0], target: [0, 0, 0], focalLength: 135 },
    lights: { key: { intensity: 1.0 }, fill: { intensity: 0.5 } },
  });
  assert.equal(tTop.elevationLabel, "bird's-eye overhead angle");
  assert.equal(tTop.shotDistance, 'wide establishing shot');
  assert.ok(tTop.lensLabel.includes('135mm compressed'));
});

test('studioData presets, batch matrix, and export formatters produce valid output', () => {
  assert.ok(Object.keys(SCENE_PRESETS).length >= 8);
  for (const preset of Object.values(SCENE_PRESETS)) {
    assert.ok(Array.isArray(preset.objects) && preset.objects.length > 0);
    assert.ok(preset.lightingPreset);
    assert.ok(preset.cameraAngle);
  }

  const batch = generateBatchMatrix(
    4,
    { varyLighting: true, varyAngle: true, varyStyle: true, varyComposition: false },
    { lightingPreset: 'studio', cameraAngle: 'eye-level', style: 'photorealistic', composition: 'centered' },
  );
  assert.equal(batch.length, 4);
  assert.notEqual(batch[0].style, batch[1].style);
  assert.equal(batch[0].composition, 'centered');

  const history = [
    { timestamp: '2026-11-25T10:00:00Z', targetModel: 'flux', style: 'cinematic', content: 'Hero shot', negativePrompt: 'blurry' },
  ];
  assert.ok(buildPromptCollectionText(history, []).includes('Hero shot'));
  assert.ok(buildTelemetryCsv(history).includes('"Hero shot"'));
  assert.ok(buildLookbookHtml('Test Lookbook', history, []).includes('Test Lookbook'));
});

test('Backend /api/studio/refine-prompt and /api/studio/projects round-trip cleanly', async t => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'wh-studio-'));
  t.after(() => fs.rmSync(tmpRoot, { recursive: true, force: true }));

  const app = createApp({
    rootDir: tmpRoot,
    userDataDir: path.join(tmpRoot, '.harness-data'),
    activeWorkspace: tmpRoot,
    toolRegistry: new ToolRegistry(tmpRoot),
    terminalSession: { resizeCwd() {} },
    automationsScheduler: { list: () => [] },
    agentEngine: { activeRun: null, cancel() {} },
  });

  const server = await new Promise(resolve => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  t.after(() => {
    server.closeAllConnections?.();
    server.close();
  });

  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  const regRes = await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'studio_tester', password: 'password123' }),
  });
  assert.equal(regRes.status, 200);
  const rawSetCookies = regRes.headers.getSetCookie
    ? regRes.headers.getSetCookie()
    : [regRes.headers.get('set-cookie') || ''];
  const cookieMap = {};
  for (const sc of rawSetCookies) {
    const pair = String(sc).split(';')[0];
    const eq = pair.indexOf('=');
    if (eq > 0) cookieMap[pair.slice(0, eq).trim()] = pair.slice(eq + 1).trim();
  }
  const headers = {
    'Content-Type': 'application/json',
    Cookie: Object.entries(cookieMap)
      .map(([k, v]) => `${k}=${v}`)
      .join('; '),
    ...(cookieMap['XSRF-TOKEN'] ? { 'X-XSRF-TOKEN': decodeURIComponent(cookieMap['XSRF-TOKEN']) } : {}),
  };

  // Refine prompt validation & execution
  const badRefine = await fetch(`${baseUrl}/api/studio/refine-prompt`, {
    method: 'POST',
    headers,
    body: JSON.stringify({}),
  });
  assert.equal(badRefine.status, 400);

  const refineRes = await fetch(`${baseUrl}/api/studio/refine-prompt`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      subject: 'Ceramic teapot on oak table',
      cameraTelemetry: '85mm portrait lens, low-angle',
      lightingTelemetry: 'three-point',
      currentPrompt: 'Ceramic teapot on oak table',
    }),
  });
  assert.equal(refineRes.status, 200);
  const refineJson = await refineRes.json();
  assert.equal(refineJson.ok, true);
  assert.ok(refineJson.refinedPrompt.length > 10);

  // Analyze Prompt & Auto-Fill validation & execution
  const badAnalyze = await fetch(`${baseUrl}/api/studio/analyze-prompt`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ prompt: '' }),
  });
  assert.equal(badAnalyze.status, 400);

  const analyzeRes = await fetch(`${baseUrl}/api/studio/analyze-prompt`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      prompt:
        'A polished brushed gold wristwatch resting on a dark basalt stone pedestal beside a glass prism, 85mm close-up low-angle shot, moody chiaroscuro studio rim light',
    }),
  });
  assert.equal(analyzeRes.status, 200);
  const analyzeJson = await analyzeRes.json();
  assert.equal(analyzeJson.ok, true);
  assert.ok(analyzeJson.analysis?.subject);
  assert.ok(Array.isArray(analyzeJson.analysis?.scene?.objects));
  assert.equal(analyzeJson.analysis.scene.objects.length, 1);
  assert.equal(analyzeJson.analysis.scene.objects[0].isPrimary, true);
  assert.ok(typeof analyzeJson.analysis?.camera?.focalLength === 'number');
  assert.ok(typeof analyzeJson.analysis?.material?.metalness === 'number');
  assert.ok(analyzeJson.analysis?.lighting?.preset);

  const localAnalysis = analyzePromptLocal(
    'Cyberpunk chrome katana on rain-soaked neon rooftop pedestal, 35mm low-angle shot, dramatic cyan key light'
  );
  assert.equal(localAnalysis.style, 'cyberpunk');
  assert.equal(localAnalysis.camera.focalLength, 35);
  assert.ok(localAnalysis.material.metalness >= 0.7);
  assert.equal(localAnalysis.scene.objects.length, 1);

  const personAnalysis = analyzePromptLocal(
    'Editorial portrait of a stylish young woman in a blue coat standing near neon signs and a vintage car, 85mm'
  );
  assert.equal(personAnalysis.scene.objects.length, 1);
  assert.equal(personAnalysis.scene.objects[0].type, 'personality');
  assert.equal(personAnalysis.scene.objects[0].isPrimary, true);

  // Prompt Library catalog API (imageprompts.co)
  const libMetaRes = await fetch(`${baseUrl}/api/studio/prompt-library/meta`, { headers });
  assert.equal(libMetaRes.status, 200);
  const libMeta = await libMetaRes.json();
  assert.equal(libMeta.ok, true);
  assert.ok(libMeta.total > 10000);
  assert.ok(Array.isArray(libMeta.categories) && libMeta.categories.length >= 10);
  assert.ok(Array.isArray(libMeta.styles) && libMeta.styles.length >= 8);
  assert.ok(Array.isArray(libMeta.models) && libMeta.models.length >= 8);

  const libListRes = await fetch(
    `${baseUrl}/api/studio/prompt-library?category=${encodeURIComponent('Portraits & Headshots')}&limit=5`,
    { headers },
  );
  assert.equal(libListRes.status, 200);
  const libList = await libListRes.json();
  assert.equal(libList.ok, true);
  assert.equal(libList.items.length, 5);
  assert.ok(libList.items.every(it => it.categories.includes('Portraits & Headshots')));

  const firstId = libList.items[0].id;
  const libItemRes = await fetch(`${baseUrl}/api/studio/prompt-library/${encodeURIComponent(firstId)}`, { headers });
  assert.equal(libItemRes.status, 200);
  const libItem = await libItemRes.json();
  assert.equal(libItem.ok, true);
  assert.equal(libItem.item.id, firstId);

  // Projects CRUD
  const list0 = await (await fetch(`${baseUrl}/api/studio/projects`, { headers })).json();
  assert.equal(list0.ok, true);
  assert.equal(list0.projects.length, 0);

  const saveRes = await fetch(`${baseUrl}/api/studio/projects`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ project: { id: 'p_test_1', name: 'Studio Alpha', client: 'Acme' } }),
  });
  assert.equal(saveRes.status, 200);
  const saved = await saveRes.json();
  assert.equal(saved.projects.length, 1);
  assert.equal(saved.project.name, 'Studio Alpha');

  const delRes = await fetch(`${baseUrl}/api/studio/projects/p_test_1`, { method: 'DELETE', headers });
  assert.equal(delRes.status, 200);
  const deleted = await delRes.json();
  assert.equal(deleted.projects.length, 0);
});

test('Template decomposition, variables, own custom text, and 3D personality telemetry reflect in compiled prompt', () => {
  assert.ok(PROMPT_CATEGORIES.length >= 12);

  const tplItem = {
    id: 'tpl-1',
    title: 'Travel Poster for {{CITY_NAME}}',
    prompt: 'Create a minimalist pastel travel poster of {{CITY_NAME}} featuring a young traveler in a vintage trench coat, warm sunset glow.',
    categories: ['Posters & Covers'],
    category: 'Posters & Covers',
    style: 'Retro',
    model: 'GPT Image',
    mediaType: 'image',
    aspectRatio: '3:4',
  };

  const vars = extractPromptVariables(tplItem.prompt);
  assert.equal(vars.length, 1);
  assert.equal(vars[0].key, 'CITY_NAME');

  const decomp = decomposePromptToFields(tplItem);
  assert.equal(decomp.style, 'retro');
  assert.equal(decomp.aspectRatio, '3:4');
  assert.equal(decomp.scene.objects.length, 1);
  assert.equal(decomp.scene.objects[0].type, 'personality');

  const telemetry = computeCameraTelemetry({
    camera: { position: [0, 1.2, 6], target: [0, 0.4, 0], focalLength: 85 },
    lights: { key: { intensity: 1.8, position: [-4, 5, 4] }, fill: { intensity: 0.3 } },
    objects: [{ id: 'hero-1', type: 'personality', position: [-1.2, 0.4, 0], scale: [1, 1, 1], rotation: [0, Math.PI / 2, 0], visible: true, isPrimary: true }],
  });
  assert.ok(telemetry.subjectFacingLabel.includes('profile'));
  assert.equal(telemetry.subjectPlacementLabel, 'positioned on left third');
  assert.equal(telemetry.lightingDirectionLabel, 'key-lit from camera-left');

  const compiled = compilePrompt(
    {
      subject: decomp.subject,
      details: decomp.details,
      environment: decomp.environment,
      customText: 'with bold Swiss editorial masthead',
      style: decomp.style,
      aspectRatio: decomp.aspectRatio,
      baseTemplate: decomp.baseTemplate,
      preserveTemplate: true,
      variables: [{ token: '{{CITY_NAME}}', value: 'Kyoto' }],
      lightingPreset: 'golden-hour',
    },
    telemetry,
  );
  assert.ok(compiled.prompt.includes('Kyoto'));
  assert.ok(!compiled.prompt.includes('{{CITY_NAME}}'));
  assert.ok(compiled.prompt.includes('with bold Swiss editorial masthead'));
  assert.ok(compiled.prompt.includes(telemetry.subjectFacingLabel));
  assert.ok(compiled.prompt.includes('positioned on left third'));
  assert.ok(compiled.prompt.includes('85mm portrait telephoto lens'));
});
