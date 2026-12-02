/**
 * lib/audio-video-models.js
 *
 * Shared video/audio model catalogs, relocated from server/index.js. Referenced
 * by the video-models / audio-models discovery endpoints in routes/media.routes.js.
 */

export const VIDEO_MODELS = {
  gemini: [
    {
      id: 'veo-3.0-generate-001',
      name: 'Veo 3.0 (Cinematic HD)',
      author: 'Google DeepMind',
      note: 'Flagship 1080p Video',
    },
    {
      id: 'veo-2.0-generate-001',
      name: 'Veo 2.0 (High Quality)',
      author: 'Google DeepMind',
      note: 'Consistent Physics',
    },
  ],
  fal: [
    {
      id: 'fal-ai/ltx-video/v2/text-to-video',
      name: 'LTX Video v2 (Fast Cinematic)',
      author: 'Lightricks · fal.ai',
      note: 'High Resolution & Fast',
    },
    { id: 'fal-ai/hunyuan-video', name: 'Tencent Hunyuan Video', author: 'Tencent · fal.ai', note: 'Open Source SOTA' },
    { id: 'fal-ai/fast-svd/text-to-video', name: 'Fast SVD', author: 'Stability AI · fal.ai', note: 'Rapid Motion' },
  ],
  agnes: [
    {
      id: 'agnes-video-2.5-flash',
      name: 'Agnes Video 2.5 Flash',
      author: 'Agnes AI',
      note: 'Fast · OpenAI-compatible gateway',
    },
    {
      id: 'agnes-video-2.5',
      name: 'Agnes Video 2.5',
      author: 'Agnes AI',
      note: 'High quality · async task API',
    },
  ],
  replicate: [
    {
      id: 'wan-video/wan-2.1-t2v-14b',
      name: 'Wan 2.1 14B Text-to-Video',
      author: 'Wan Video · Replicate',
      note: 'SOTA Photorealistic',
    },
    {
      id: 'kwaivgi/kling-v1.6-standard',
      name: 'Kling v1.6 Standard',
      author: 'Kuaishou · Replicate',
      note: 'High Fidelity Motion',
    },
    {
      id: 'stability-ai/stable-video-diffusion',
      name: 'Stable Video Diffusion',
      author: 'Stability AI',
      note: 'Video Generation',
    },
  ],
  custom: [
    { id: 'cogvideox-5b', name: 'CogVideoX 5B', author: 'THUDM', note: 'Local / Self-Hosted' },
    { id: 'mochi-1-preview', name: 'Mochi 1 Preview', author: 'Genmo', note: 'High Motion Quality' },
    { id: 'ltx-video', name: 'LTX Video', author: 'Lightricks', note: 'Custom Endpoint' },
  ],
  // Uncensored AI video models (api.uncensored.com). Curated from the public
  // catalog (`GET /v1/models?type=video`) — kept strictly separate from chat/image.
  uncensored: [
    { id: 'seedance-2.5-spicy', name: 'Seedance 2.5 Spicy I2V', author: 'Uncensored AI', note: 'I2V · audio capable' },
    { id: 'seedance-2.0', name: 'Seedance 2.0 I2V', author: 'Uncensored AI', note: 'I2V' },
    { id: 'seedance-2.0-t2v', name: 'Seedance 2.0 T2V', author: 'Uncensored AI', note: 'T2V' },
    { id: 'seedance-v1.5-pro-spicy', name: 'Seedance v1.5 Pro Spicy I2V', author: 'Uncensored AI', note: 'I2V · generate_audio' },
    { id: 'wan-2.6-ultra', name: 'Wan 2.6 Ultra I2V', author: 'Uncensored AI', note: 'I2V' },
    { id: 'wan-2.6-flash', name: 'Wan 2.6 Flash I2V', author: 'Uncensored AI', note: 'I2V' },
    { id: 'wan-2.6', name: 'Wan 2.6 I2V', author: 'Uncensored AI', note: 'I2V' },
    { id: 'wan-2.6-v2v', name: 'Wan 2.6 V2V', author: 'Uncensored AI', note: 'V2V' },
    { id: 'vidu-q3-spicy', name: 'Vidu Q3 Spicy I2V', author: 'Uncensored AI', note: 'I2V' },
    { id: 'cosmos-predict-i2v', name: 'Cosmos Predict I2V', author: 'Uncensored AI', note: 'I2V · flat' },
    { id: 'cosmos-predict', name: 'Cosmos Predict T2V', author: 'Uncensored AI', note: 'T2V · flat' },
    { id: 'wan-ultra-v2', name: 'Wan Ultra v2 I2V', author: 'Uncensored AI', note: 'I2V' },
    { id: 'wan-2.2-ultra-fast', name: 'Wan 2.2 Ultra-Fast I2V', author: 'Uncensored AI', note: 'I2V · fast' },
    { id: 'wan-2.2-ultra-fast-t2v', name: 'Wan 2.2 Ultra-Fast T2V', author: 'Uncensored AI', note: 'T2V · fast' },
    { id: 'wan-2.2-spicy', name: 'Wan 2.2 Spicy I2V', author: 'Uncensored AI', note: 'I2V' },
    { id: 'wan-2.2-spicy-extend', name: 'Wan 2.2 Spicy Extend', author: 'Uncensored AI', note: 'Video extend' },
    { id: 'av-gen', name: 'AV Gen I2V', author: 'Uncensored AI', note: 'I2V · audio included' },
    { id: 'ltx-distilled', name: 'LTX Distilled T2V', author: 'Uncensored AI', note: 'T2V · flat' },
    { id: 'i2v-pro', name: 'Image-to-Video Pro', author: 'Uncensored AI', note: 'I2V' },
    { id: 'i2v-standard', name: 'Image-to-Video Standard', author: 'Uncensored AI', note: 'I2V · flat' },
    { id: 'i2v-turbo', name: 'Image-to-Video Turbo', author: 'Uncensored AI', note: 'I2V · fast' },
    { id: 't2v-standard', name: 'Text-to-Video Standard', author: 'Uncensored AI', note: 'T2V' },
    { id: 't2v-turbo', name: 'Text-to-Video Turbo', author: 'Uncensored AI', note: 'T2V · default' },
  ],
  auto: [
    { id: 'veo-3.0-generate-001', name: 'Veo 3.0 (Google DeepMind)', author: 'Google', note: '✨ Cinematic HD' },
    {
      id: 'fal-ai/ltx-video/v2/text-to-video',
      name: 'LTX Video v2 (fal.ai)',
      author: 'Lightricks',
      note: '✨ Fast & Cinematic',
    },
    {
      id: 'wan-video/wan-2.1-t2v-14b',
      name: 'Wan 2.1 14B (Replicate)',
      author: 'Wan Video',
      note: 'Photorealistic SOTA',
    },
    { id: 'cogvideox-5b', name: 'CogVideoX 5B (Local / Gateway)', author: 'THUDM', note: 'Self-Hosted' },
  ],
};

export const AUDIO_TTS_MODELS = {
  browser: [
    {
      id: 'browser',
      name: 'Native Web Speech API (Local & Offline)',
      author: 'Web Standard',
      note: 'Zero Latency · Offline',
    },
  ],
  mai: [
    {
      id: 'mai-voice-2.1',
      name: 'MAI Voice 2.1 (Neural Voice)',
      author: 'Microsoft AI',
      note: 'Natural Conversational Speech',
    },
    { id: 'mai-voice-2', name: 'MAI Voice 2', author: 'Microsoft AI', note: 'Expressive Custom Voice Synthesis' },
    {
      id: 'mai-realtime-1',
      name: 'MAI Realtime 1 (Speech-to-Speech)',
      author: 'Microsoft AI',
      note: 'Conversational Voice',
    },
  ],
  openai: [
    { id: 'tts-1', name: 'OpenAI TTS 1 (Standard Speed)', author: 'OpenAI', note: 'Standard Multi-voice' },
    { id: 'tts-1-hd', name: 'OpenAI TTS 1 HD (High Fidelity)', author: 'OpenAI', note: 'Studio Quality' },
  ],
  gemini: [
    { id: 'gemini-2.0-flash', name: 'Gemini 2.0 Flash Audio', author: 'Google DeepMind', note: 'Multimodal Speech' },
    { id: 'gemini-2.5-flash', name: 'Gemini 2.5 Flash Audio', author: 'Google DeepMind', note: 'High Speed Audio' },
  ],
  elevenlabs: [
    { id: 'eleven_multilingual_v2', name: 'Eleven Multilingual v2', author: 'ElevenLabs', note: 'Emotional Realism' },
    { id: 'eleven_turbo_v2_5', name: 'Eleven Turbo v2.5', author: 'ElevenLabs', note: 'Ultra-Low Latency' },
    { id: 'eleven_monolingual_v1', name: 'Eleven Monolingual v1', author: 'ElevenLabs', note: 'English Native' },
  ],
  custom: [
    { id: 'kokoro-82m', name: 'Kokoro 82M TTS', author: 'Hexgrad', note: 'Fast & Natural SOTA' },
    { id: 'xtts_v2', name: 'Coqui XTTS v2', author: 'Coqui', note: 'Voice Cloning' },
    { id: 'piper-en', name: 'Piper Neural TTS', author: 'Rhasspy', note: 'Ultra-Fast Local' },
    { id: 'tts-1', name: 'OpenAI-Compatible TTS-1', author: 'Custom Endpoint', note: 'Gateway' },
  ],
};

export const AUDIO_STT_MODELS = {
  browser: [
    { id: 'browser', name: 'Native Web Speech Recognition (Browser)', author: 'Web Standard', note: 'Built-in Local' },
  ],
  mai: [
    {
      id: 'mai-transcribe-2',
      name: 'MAI Transcribe 2',
      author: 'Microsoft AI',
      note: 'High Precision Multilingual Transcription',
    },
  ],
  openai: [{ id: 'whisper-1', name: 'OpenAI Whisper 1', author: 'OpenAI', note: 'Accurate Multi-Language' }],
  custom: [
    { id: 'whisper-1', name: 'Whisper 1 Endpoint', author: 'Custom Endpoint', note: 'OpenAI-Compatible' },
    { id: 'whisper-large-v3', name: 'Whisper Large v3', author: 'OpenAI / Faster-Whisper', note: 'Highest Accuracy' },
    { id: 'whisper-base', name: 'Whisper Base', author: 'OpenAI / Faster-Whisper', note: 'Low Latency' },
  ],
};
