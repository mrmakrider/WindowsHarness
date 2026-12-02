/**
 * slashCommands.js — Pure slash-command parsing for the agent loop.
 *
 * Extracted from server/agentEngine.js run() (Neon agentEngine decomposition,
 * step 1 per the planned seam map). No state, no side effects: given a raw
 * user prompt it returns either `null` (not a slash command) or a rewritten
 * prompt plus an optional agent-mode override.
 */

/**
 * Apply slash-command semantics to a user prompt.
 * @param {string} prompt raw user prompt
 * @returns {{ prompt: string, mode: (string|null) } | null}
 *   null when the prompt is not a slash command.
 */
export function applySlashCommand(prompt) {
  const text = String(prompt || '');
  if (!text.trim().startsWith('/')) return null;

  const parts = text.trim().split(/\s+/);
  const cmd = parts[0].toLowerCase();
  const rest = parts.slice(1).join(' ');
  let mode = null;

  let out;
  switch (cmd) {
    case '/test':
      out = `Execute the project test suite using tool 'run_tests'${rest ? ` with custom command: "${rest}"` : ''}. Analyze any failures and report a clear summary.`;
      break;
    case '/review':
      mode = 'REVIEWER';
      out = `Perform a comprehensive code review on the active workspace. Run 'git_diff', 'secret_scan', and 'code_lint' to audit changes and code quality. Provide clear findings and fixes.${rest ? ` Additional instructions: ${rest}` : ''}`;
      break;
    case '/plan':
      mode = 'ARCHITECT';
      out = `Architect and formulate a step-by-step implementation plan for: ${rest || 'the current feature/task'}. Inspect code with repomap, symbol_search, and read_file. Record steps with todo_write. Do not execute file edits yet.`;
      break;
    case '/doctor':
      out = `Run diagnostic self-tests using the 'doctor' tool and 'system_info'. Check PowerShell, Node, Git, memory, and repository health.`;
      break;
    case '/skill':
      out = `Call 'skill_execute' for skillId '${parts[1]}'. Apply its full methodology to accomplish: ${parts.slice(2).join(' ') || 'the requested task'}.`;
      break;
    case '/research':
      mode = 'RESEARCHER';
      out = `Research technical documentation, official libraries, and best practices for: ${rest}. Synthesize findings with citations and code examples.`;
      break;
    case '/image':
    case '/img':
    case '/draw':
      out = `Use the 'generate_image' tool to generate an image for: "${rest || 'creative artwork'}". Return the generated file path and markdown preview.`;
      break;
    case '/video':
    case '/vid':
      out = `Use the 'generate_video' tool to generate a video for: "${rest || 'cinematic motion clip'}". Return the generated video file path and preview.`;
      break;
    case '/help':
      out = `Provide a concise, helpful summary of Windows Harness capabilities, slash commands (/test, /review, /plan, /goal, /doctor, /skill, /research, /image, /video, /caveman, /autocompact, /btw), personas, and the Skills Library.`;
      break;
    case '/caveman':
      out = `Acknowledge caveman reply mode update${rest ? `: ${rest}` : ''}. Reply concisely in the requested style.`;
      break;
    default:
      return null;
  }
  return { prompt: out, mode };
}
