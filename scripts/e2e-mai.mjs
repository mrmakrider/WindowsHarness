/**
 * E2E driver for the Microsoft MAI Image (Web) module path.
 * Usage: node scripts/e2e-mai.mjs
 */
import { generateMaiViaBrowser } from '../server/lib/generateMaiWeb.js';
import { getBrowserController } from '../server/browser/browserController.js';

const PROMPT =
  'Epic cinematic fantasy illustration, wide 16:9 landscape. A lone hooded warrior holding a ' +
  'faintly glowing crystal lantern stands at the edge of a vast cavern filled with a ' +
  'bioluminescent underground lake. Mirror-perfect water reflects towering amber stalactites ' +
  'and drifting sparkling spores. In the far distance, a colossal ruined stone arch frames a ' +
  'pale shaft of moonlight. Volumetric god rays, mist curling over the water, exquisite light ' +
  'diffusion, ultra-detailed atmosphere, deep blues and amber, painterly yet photoreal, 8k';

const log = (msg) => console.error(`[mai-e2e ${new Date().toISOString()}] ${msg}`);

const main = async () => {
  log('start: importing done, building browser controller');
  const bc = getBrowserController();
  log('browser controller created');
  const t0 = Date.now();
  log('calling generateMaiViaBrowser');
  const result = await generateMaiViaBrowser(bc, {
    prompt: PROMPT,
  });
  log(`generate returned after ${Date.now() - t0}ms`);
  console.log(JSON.stringify({ ok: true, elapsedMs: Date.now() - t0, ...result }, null, 2));
};

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(JSON.stringify({ ok: false, error: String(err.message || err) }, null, 2));
    process.exit(1);
  });
