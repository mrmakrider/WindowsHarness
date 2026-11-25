/**
 * E2E driver for the full generateEzmakerViaBrowser module path.
 * Usage: node scripts/e2e-ezmaker.mjs
 */
import { generateEzmakerViaBrowser } from '../server/lib/generateEzmakerWeb.js';
import { getBrowserController } from '../server/browser/browserController.js';

const PROMPT =
  'Epic cinematic fantasy illustration, wide 16:9 landscape. A lone hooded warrior holding a ' +
  'faintly glowing crystal lantern stands at the edge of a vast cavern filled with a ' +
  'bioluminescent underground lake. Mirror-perfect water reflects towering amber stalactites ' +
  'and drifting sparkling spores. In the far distance, a colossal ruined stone arch frames a ' +
  'pale shaft of moonlight. Volumetric god rays, mist curling over the water, exquisite light ' +
  'diffusion, ultra-detailed atmosphere, deep blues and amber, painterly yet photoreal, 8k';

const main = async () => {
  const bc = getBrowserController();
  const t0 = Date.now();
  const result = await generateEzmakerViaBrowser(bc, {
    prompt: PROMPT,
    width: 1280,
    height: 720, // 16:9
  });
  console.log(JSON.stringify({ ok: true, elapsedMs: Date.now() - t0, ...result }, null, 2));
};

main()
  .then((res) => {
    // Exit explicitly: the shared BrowserController keeps the event loop alive.
    process.exit(0);
  })
  .catch((err) => {
    console.error(JSON.stringify({ ok: false, error: String(err.message || err) }, null, 2));
    process.exit(1);
  });
