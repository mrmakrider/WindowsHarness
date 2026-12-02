/**
 * conversation.js — Pure adaptive conversation-type steering.
 *
 * Extracted from server/agentEngine.js run() (Neon agentEngine decomposition,
 * step 2 per the planned seam map). Given the configured conversation type
 * ('image' | 'video' | 'auto') and the current user prompt, returns the prompt
 * to hand to the model (possibly rewritten to route to a media tool). Never
 * touches agent state.
 */

const IMAGE_RE =
  /^(?:please\s+)?(?:generate|create|draw|make|render)\s+(?:an?\s+)?(?:image|photo|picture|painting|illustration|logo|icon|drawing)\s+(?:of|showing|with|for)\s+(.+)$/i;
const IMAGE_RE2 = /^(?:draw|paint)\s+(?:me\s+)?(?:an?\s+)?(.+)$/i;
const VIDEO_RE =
  /^(?:please\s+)?(?:generate|create|make|render)\s+(?:an?\s+)?(?:video|clip|animation|movie)\s+(?:of|showing|with|for)\s+(.+)$/i;

/**
 * Possibly rewrite a prompt based on the adaptive conversation type.
 * @param {string} conversationType 'image' | 'video' | 'auto' | other
 * @param {string} prompt original user prompt
 * @returns {string} prompt to use
 */
export function steerConversation(conversationType, prompt) {
  const text = String(prompt || '');
  if (text.trim().startsWith('/')) return text;

  switch (conversationType) {
    case 'image':
      return `Use the 'generate_image' tool to create the image requested by the user: "${text}". Leave 'model' and 'provider' omitted unless the user explicitly named one so their configured Image Studio settings are used. Return the generated file path and preview.`;
    case 'video':
      return `Use the 'generate_video' tool to create the video clip requested by the user: "${text}". Leave 'model' and 'provider' omitted unless the user explicitly named one so their configured Video Studio settings are used. Return the generated video file path and preview.`;
    case 'audio':
      return `The user is in Audio mode for: "${text}". Respond cleanly or generate/synthesize the requested spoken audio script without extra markdown clutter.`;
    case 'auto': {
      const imgMatch = text.match(IMAGE_RE) || text.match(IMAGE_RE2);
      const vidMatch = text.match(VIDEO_RE);
      if (imgMatch)
        return `Use the 'generate_image' tool to generate: "${imgMatch[1]}". Leave 'model' and 'provider' omitted unless the user explicitly named one. Present the generated image file clearly.`;
      if (vidMatch)
        return `Use the 'generate_video' tool to generate video: "${vidMatch[1]}". Leave 'model' and 'provider' omitted unless the user explicitly named one. Present the generated video file clearly.`;
      return text;
    }
    default:
      return text;
  }
}
