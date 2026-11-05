/**
 * llm-call.mjs — CLI wrapper around the resilient free-LLM caller.
 * Usage: node scripts/llm-call.mjs --prompt "your question" [--json]
 */
import { callResilient } from '../server/lib/llm-call.js';

const args = process.argv.slice(2);
let prompt = '';
let asJson = false;
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--prompt' && args[i + 1]) prompt = args[i + 1];
  if (args[i] === '--json') asJson = true;
}
if (!prompt) {
  console.error('usage: node scripts/llm-call.mjs --prompt "<text>" [--json]');
  process.exit(2);
}

const out = await callResilient(prompt);
if (asJson) {
  console.log(JSON.stringify(out, null, 2));
} else if (out.ok) {
  console.log(`[${out.provider}]\n${out.text}`);
} else {
  console.log('ALL PROVIDERS FAILED:\n' + out.errors.join('\n'));
}
process.exit(out.ok ? 0 : 1);
