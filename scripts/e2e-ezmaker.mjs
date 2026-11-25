/**
 * E2E driver for the full generateEzmakerViaBrowser module path.
 * Usage: node scripts/e2e-ezmaker.mjs
 */
import { generateEzmakerViaBrowser } from '../server/lib/generateEzmakerWeb.js';
import { getBrowserController } from '../server/browser/browserController.js';

const PROMPT =
  'Photorealistic full-body editorial swimwear photo, photographer\'s POV, eye-level. ' +
  'A fit curvy woman in her mid-20s stands at the edge of a luxury outdoor pool wearing a ' +
  'minimalist nude-beige micro bikini. Pose: right foot propped on the seat of a white sun ' +
  'lounger in front of her, right knee bent and raised, left leg straight; torso upright and ' +
  'squared to the camera, shoulders and hips parallel, no twisting. She sips a tropical ' +
  'cocktail from a tall glass, eyes confidently into the lens. Bright midday sunlight, ' +
  'turquoise rippling pool water behind, clean minimalist poolside, soft shadows, realistic ' +
  'skin texture. 85mm f/1.8, shallow depth of field, high-end fashion photography, vertical ' +
  '3:4, ultra-detailed, 8k';

const main = async () => {
  const bc = getBrowserController();
  const t0 = Date.now();
  const result = await generateEzmakerViaBrowser(bc, {
    prompt: PROMPT,
    width: 768,
    height: 1024, // 3:4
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
