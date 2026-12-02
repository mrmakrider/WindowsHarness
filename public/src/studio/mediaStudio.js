/**
 * mediaStudio.js — Full-featured Media Studio workspace for Windows Harness.
 *
 * Integrates & upgrades ScenePrompt Pro (3D Scene Builder, Prompt Studio,
 * Batch Variations, Projects, Advanced Export) with Windows Harness multi-modal
 * generation (Image, Video, Audio), live model discovery, AI prompt refinement,
 * interactive A/B wipe comparison, Media Library integration, and SVG Analytics.
 *
 * Zero innerHTML (pure DOM builders) and zero inline handlers for strict CSP.
 */
import { clearNode, downloadBlob, downloadUrl, el, icon, svgEl, toast } from './dom.js';
import { analyzePromptWithAI, compilePrompt, decomposePromptToFields, refinePromptWithAI } from './promptEngine.js';
import { createSceneStage } from './sceneStage.js';
import {
  ART_STYLES,
  ASPECT_RATIOS,
  AUDIO_PROVIDERS,
  CAMERA_ANGLES,
  COMPOSITION_STYLES,
  DEFAULT_FIELD_PRESETS,
  IMAGE_PROVIDERS,
  LIGHTING_PRESETS,
  MATERIAL_SWATCHES,
  MEDIA_MODES,
  MOOD_OPTIONS,
  PROMPT_CATEGORIES,
  QUALITY_PRESETS,
  SCENE_PRESETS,
  TARGET_DIALECTS,
  VIDEO_PROVIDERS,
  buildLookbookHtml,
  buildPromptCollectionText,
  buildTelemetryCsv,
  generateBatchMatrix,
} from './studioData.js';

let mounted = false;
let stageInstance = null;
let pollTimer = null;

function scopeKey(name) {
  return typeof window.hsScopeKey === 'function' ? window.hsScopeKey(`studio_${name}`) : `wh_studio_${name}`;
}

function readJsonStorage(key, fallback) {
  try {
    const raw = localStorage.getItem(scopeKey(key));
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function writeJsonStorage(key, val) {
  try {
    localStorage.setItem(scopeKey(key), JSON.stringify(val));
  } catch {}
}

function resolveMediaSrc(raw) {
  if (!raw) return '';
  if (typeof window.resolveMediaUrl === 'function') return window.resolveMediaUrl(raw);
  const s = String(raw).trim();
  if (s.startsWith('http') || s.startsWith('data:') || s.startsWith('blob:') || s.startsWith('/')) return s;
  if (s.startsWith('generated-images/')) return '/' + s;
  return `/api/file/raw?path=${encodeURIComponent(s)}`;
}

export function mountMediaStudio() {
  const root = document.getElementById('panel-studio');
  if (!root) return;
  if (mounted) {
    refreshDiskLibrary().catch(() => {});
    return;
  }
  mounted = true;
  clearNode(root);

  const settings = (typeof window !== 'undefined' && window.currentSettings) || {};
  const ig = settings.imageGen || {};
  const vg = settings.videoGen || {};
  const ag = settings.audioGen || {};

  const state = {
    activeView: 'studio', // 'studio' | 'gallery' | 'projects' | 'analytics'
    viewportTab: 'stage', // 'stage' | 'output' | 'compare' | 'batch'
    leftTab: 'scene', // 'scene' | 'objects' | 'camera' | 'materials' | 'lighting'
    rightTab: 'create', // 'create' | 'subject' | 'prompt' | 'params' | 'history'

    mediaType: 'image', // 'image' | 'video' | 'audio'
    provider: ig.provider || 'auto',
    model: ig.model || '',
    videoProvider: vg.provider || 'auto',
    videoModel: vg.model || '',
    audioProvider: ag.provider || 'browser',
    audioModel: ag.model || 'tts-1',
    customApiBase: '',
    customApiKey: '',

    aspectRatio: ig.aspectRatio || '1:1',
    steps: ig.steps || 25,
    cfgScale: ig.cfgScale || 7.5,
    sampler: ig.sampler || 'auto',
    format: ig.format || 'png',
    seed: ig.seed ?? -1,
    enhance: true,

    durationSeconds: vg.durationSeconds || 5,
    resolution: vg.resolution || '720p',
    fps: vg.fps || 24,
    motionBucket: vg.motionBucket || 127,

    audioVoice: ag.voice || 'alloy',
    audioSpeed: ag.speed || 1.0,
    audioFormat: ag.format || 'mp3',

    subject: '',
    details: '',
    mood: 'confident',
    environment: '',
    additionalElements: '',
    customText: '',
    style: 'photorealistic',
    quality: 'professional',
    composition: 'rule-of-thirds',
    targetModel: 'auto',
    includeNegative: true,
    enhanceWithAI: false,
    preserveTemplate: true,
    baseTemplate: null,
    variables: [],
    materialTouched: false,

    autoSyncPrompt: true,
    compiledPrompt: '',
    negativePrompt: '',
    telemetrySummary: '',

    promptLibMeta: null,
    promptLibItems: [],
    promptLibTotal: 0,
    promptLibHasMore: false,
    promptLibLoading: false,
    promptLibCategory: 'All',
    promptLibStyle: 'All',
    promptLibModel: 'All',
    promptLibMediaType: 'All',
    promptLibSort: 'popular',
    promptLibSearch: '',
    promptLibOffset: 0,

    scenePreset: 'studio',
    lightingPreset: 'three-point',
    cameraAngle: 'three-quarter',
    materialSwatch: 'chrome',

    isGenerating: false,
    isRefining: false,
    isAnalyzing: false,
    batchRunning: false,
    batchProgress: 0,
    batchItems: [],

    sessionRenders: readJsonStorage('renders', []),
    diskItems: [],
    promptHistory: readJsonStorage('prompt_history', []),
    favoritePrompts: readJsonStorage('favorite_prompts', []),
    projects: readJsonStorage('projects', []),
    stats: readJsonStorage('stats', {
      totalAttempts: 0,
      totalSuccess: 0,
      totalLatencyMs: 0,
      byProvider: {},
      byStyle: {},
    }),

    latestRender: null,
    compareLeft: null,
    compareRight: null,
    compareSplit: 50,

    galleryFilterType: 'all',
    galleryFilterProvider: 'all',
    gallerySearch: '',
    gallerySort: 'newest',
  };

  if (state.sessionRenders.length > 0) {
    state.latestRender = state.sessionRenders[0];
    state.compareRight = state.sessionRenders[0].url;
  }

  // Refs to dynamic DOM areas
  const refs = {};

  function persistLocal() {
    writeJsonStorage('renders', state.sessionRenders.slice(0, 40));
    writeJsonStorage('prompt_history', state.promptHistory.slice(0, 50));
    writeJsonStorage('favorite_prompts', state.favoritePrompts.slice(0, 50));
    writeJsonStorage('projects', state.projects.slice(0, 50));
    writeJsonStorage('stats', state.stats);
  }

  async function refreshJobQueue() {
    try {
      const response = await fetch('/api/studio/jobs');
      const payload = await response.json();
      state.jobs = Array.isArray(payload.jobs) ? payload.jobs : [];
      renderJobQueue();
    } catch { /* the local session remains usable when the backend is offline */ }
  }

  async function enqueueGenerationJob({ prompt, seed } = {}) {
    syncPrompt(true);
    const text = (prompt || state.compiledPrompt || state.subject || '').trim();
    if (!text) return toast('Add a subject or prompt before queueing.', 'warning');
    if (state.mediaType === 'audio') {
      return toast('Audio plays live in the Studio — use Generate instead of the queue.', 'info');
    }
    const active = getActiveProviderAndModel();
    const isVideo = state.mediaType === 'video';
    const ar = ASPECT_RATIOS[state.aspectRatio] || ASPECT_RATIOS['1:1'];
    const options = {
      provider: active.provider,
      model: active.model,
      width: ar.width,
      height: ar.height,
      negativePrompt: state.includeNegative ? state.negativePrompt : '',
      seed: seed !== undefined && seed !== null ? seed : state.seed,
    };
    if (isVideo) {
      options.vmodel = active.provider;
      options.durationSeconds = state.durationSeconds;
      options.resolution = state.resolution;
      options.fps = state.fps;
      options.motionBucket = state.motionBucket;
    } else {
      options.steps = state.steps;
      options.cfgScale = state.cfgScale;
      options.sampler = state.sampler;
      options.format = state.format;
      options.enhance = state.enhance;
    }
    try {
      const response = await fetch('/api/studio/jobs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ job: { prompt: text, negativePrompt: options.negativePrompt, kind: state.mediaType, provider: active.provider, model: active.model, options } }),
      });
      const data = await response.json();
      if (!response.ok || !data.ok) throw new Error(data.error || `HTTP ${response.status}`);
      await refreshJobQueue();
      const shortId = String(data.job?.id || '').slice(-5);
      toast(`Queued ${state.mediaType} job #${shortId}`, 'success');
    } catch (error) {
      toast(`Queue failed: ${error.message}`, 'error');
    }
  }

  function jobStatusLabel(status) {
    return ({ queued: 'queued', running: 'rendering', done: 'done', error: 'failed', cancelled: 'cancelled' })[status] || status;
  }

  function formatElapsed(job) {
    const ref = job.finishedAt || job.updatedAt || '';
    const start = job.startedAt;
    if (!start || !ref) return '';
    const ms = Math.max(0, new Date(ref) - new Date(start));
    if (ms < 1000) return `${Math.round(ms)}ms`;
    if (ms < 60000) return `${Math.round(ms / 1000)}s`;
    return `${(ms / 60000).toFixed(1)}m`;
  }

  function progressBar(pct) {
    const width = `${Math.max(0, Math.min(100, pct))}%`;
    return el('div', { className: 'studio-progress', role: 'progressbar', 'aria-valuenow': String(Math.round(pct)), 'aria-valuemin': '0', 'aria-valuemax': '100' }, el('span', { className: 'studio-progress-fill', style: { width } }));
  }

  function cancelJob(id) {
    return fetch(`/api/studio/jobs/${encodeURIComponent(id)}/cancel`, { method: 'POST' }).then(r => { if (r.ok) return refreshJobQueue(); });
  }

  function removeJob(id) {
    return fetch(`/api/studio/jobs/${encodeURIComponent(id)}`, { method: 'DELETE' }).then(r => { if (r.ok) return refreshJobQueue(); });
  }

  function renderJobRow(job) {
    const row = el('article', { className: `studio-job-row s-${job.status}` });
    const kindIcon = job.kind === 'video' ? 'video' : job.kind === 'audio' ? 'audio' : 'image';
    row.appendChild(el('span', { className: 'studio-job-icon' }, icon(kindIcon, 14)));

    const body = el('div', { className: 'studio-job-body' });
    const meta = el('div', { className: 'studio-job-meta' });
    meta.appendChild(el('span', { className: `studio-status-chip ${job.status}`, textContent: jobStatusLabel(job.status) }));
    meta.appendChild(el('span', { className: 'studio-job-kind', textContent: job.kind }));
    if (job.provider && job.provider !== 'auto') meta.appendChild(el('span', { className: 'studio-job-provider', textContent: job.provider }));
    if (job.model) meta.appendChild(el('span', { className: 'studio-job-model', textContent: job.model }));
    const elapsed = formatElapsed(job);
    if (elapsed) meta.appendChild(el('span', { className: 'studio-job-time', textContent: elapsed }));
    body.appendChild(meta);
    body.appendChild(el('div', { className: 'studio-job-prompt', textContent: job.prompt }));

    if (job.status === 'running' || job.status === 'queued') {
      body.appendChild(progressBar(job.status === 'running' ? job.progress : 4));
    }
    if (job.status === 'error' && job.error) {
      body.appendChild(el('div', { className: 'studio-job-error', textContent: job.error }));
    }
    if (job.result?.file) {
      const url = resolveMediaSrc(job.result.file);
      if (url) {
        const thumb = el('img', { className: 'studio-job-thumb', src: url, alt: 'Generated result', loading: 'lazy' });
        thumb.addEventListener('error', () => thumb.classList.add('thumb-broken'));
        thumb.addEventListener('click', () => window.open(url, '_blank'));
        body.appendChild(thumb);
      }
    }
    row.appendChild(body);

    const actions = el('div', { className: 'studio-job-actions' });
    if (job.status === 'queued' || job.status === 'running') {
      actions.appendChild(el('button', { type: 'button', className: 'btn-text-micro', title: 'Cancel job', onClick: () => cancelJob(job.id) }, icon('eye-off', 11), el('span', { textContent: 'Cancel' })));
    }
    if (job.status === 'error') {
      actions.appendChild(el('button', { type: 'button', className: 'btn-text-micro', title: 'Retry job', onClick: () => enqueueGenerationJob({ prompt: job.prompt }) }, icon('refresh', 11), el('span', { textContent: 'Retry' })));
    }
    if (['done', 'error', 'cancelled'].includes(job.status)) {
      actions.appendChild(el('button', { type: 'button', className: 'btn-text-micro', title: 'Remove job', onClick: () => removeJob(job.id) }, icon('trash', 11), el('span', { textContent: 'Remove' })));
    }
    row.appendChild(actions);
    return row;
  }

  function renderJobQueue() {
    if (!refs.jobQueue) return;
    clearNode(refs.jobQueue);
    const jobs = state.jobs || [];
    const running = jobs.filter(j => j.status === 'running').length;
    refs.jobQueue.appendChild(el('div', { className: 'studio-job-queue-heading' }, el('strong', { textContent: 'Generation queue' }), el('span', { className: 'studio-queue-count', textContent: running ? `${jobs.length} jobs · ${running} rendering` : `${jobs.length} jobs` })));
    if (!jobs.length) {
      refs.jobQueue.appendChild(el('p', { className: 'studio-job-empty', textContent: 'No jobs yet. Add a prompt and Queue it — it renders here with live progress.' }));
      return;
    }
    for (const job of jobs.slice(0, 20)) refs.jobQueue.appendChild(renderJobRow(job));
  }

  function syncPrompt(force = false) {
    const stageState = stageInstance ? stageInstance.getState() : null;
    const telemetry = stageInstance ? stageInstance.getTelemetry() : null;
    const compiled = compilePrompt(
      {
        mediaType: state.mediaType,
        subject: state.subject,
        details: state.details,
        mood: state.mood,
        environment: state.environment,
        additionalElements: state.additionalElements,
        customText: state.customText,
        style: state.style,
        quality: state.quality,
        composition: state.composition,
        targetModel: state.targetModel,
        aspectRatio: state.aspectRatio,
        includeNegative: state.includeNegative,
        enhanceWithAI: state.enhanceWithAI,
        material: stageState?.material,
        materialTouched: state.materialTouched,
        lightingPreset: state.lightingPreset,
        lights: stageState?.lights,
        focalLength: stageState?.camera?.focalLength,
        baseTemplate: state.baseTemplate,
        preserveTemplate: state.preserveTemplate,
        variables: state.variables,
      },
      telemetry,
    );
    state.telemetrySummary = compiled.telemetrySummary;
    if (state.autoSyncPrompt || force || !state.compiledPrompt) {
      state.compiledPrompt = compiled.prompt;
      if (refs.promptTextarea) refs.promptTextarea.value = compiled.prompt;
    }
    if (state.includeNegative && (!state.negativePrompt || state.autoSyncPrompt || force)) {
      state.negativePrompt = compiled.negativePrompt;
      if (refs.negTextarea) refs.negTextarea.value = compiled.negativePrompt;
    }
    if (refs.hudTelemetry && telemetry) {
      const cam = stageState.camera;
      const facing = telemetry.subjectFacingLabel ? ` · ${telemetry.subjectFacingLabel}` : '';
      refs.hudTelemetry.textContent = `Cam (${cam.position.map(n => n.toFixed(1)).join(', ')}) · ${cam.focalLength}mm · ${telemetry.elevationLabel}${facing} · ${telemetry.lightingRatio}`;
    }
    if (refs.promptTelemetryBadge) {
      refs.promptTelemetryBadge.textContent = state.telemetrySummary;
    }
  }

  function getActiveProviderAndModel() {
    if (state.mediaType === 'video') return { provider: state.videoProvider, model: state.videoModel };
    if (state.mediaType === 'audio') return { provider: state.audioProvider, model: state.audioModel };
    return { provider: state.provider, model: state.model };
  }

  async function refreshModels(force = false) {
    const { provider } = getActiveProviderAndModel();
    const select = refs.modelPresetSelect;
    const input = refs.modelInput;
    if (!select) return;

    let endpoint = '/api/img-models';
    let listKey = 'imageModels';
    const q = new URLSearchParams({ provider: provider || 'auto' });
    if (force) q.set('refresh', '1');

    if (state.mediaType === 'video') {
      endpoint = '/api/video-models';
      listKey = 'videoModels';
    } else if (state.mediaType === 'audio') {
      endpoint = '/api/audio-models';
      listKey = 'audioModels';
      q.set('type', 'tts');
    }
    if (state.customApiBase) q.set('baseUrl', state.customApiBase);
    if (state.customApiKey) q.set('apiKey', state.customApiKey);

    try {
      if (refs.refreshModelsBtn) refs.refreshModelsBtn.disabled = true;
      const res = await fetch(`${endpoint}?${q.toString()}`);
      const data = await res.json();
      const models = Array.isArray(data?.[listKey]) ? data[listKey] : [];
      clearNode(select);
      select.appendChild(
        el('option', {
          value: '',
          textContent: models.length ? `-- ${models.length} Models (${provider}) --` : '-- Custom / Default --',
        }),
      );
      const curModel = getActiveProviderAndModel().model;
      let matched = false;
      for (const m of models) {
        const id = m.id || m.name;
        if (!id) continue;
        const label = `${m.name || id}${m.note ? ` · ${m.note}` : ''}`;
        const opt = el('option', { value: id, textContent: label });
        if (id === curModel) {
          opt.selected = true;
          matched = true;
        }
        select.appendChild(opt);
      }
      if (!matched && !curModel && models[0]?.id) {
        const firstId = models[0].id;
        select.value = firstId;
        setActiveModel(firstId);
        if (input) input.value = firstId;
      }
    } catch {
      /* non-fatal */
    } finally {
      if (refs.refreshModelsBtn) refs.refreshModelsBtn.disabled = false;
    }
  }

  function setActiveModel(val) {
    if (state.mediaType === 'video') state.videoModel = val;
    else if (state.mediaType === 'audio') state.audioModel = val;
    else state.model = val;
  }

  function setActiveProvider(val) {
    if (state.mediaType === 'video') state.videoProvider = val;
    else if (state.mediaType === 'audio') state.audioProvider = val;
    else state.provider = val;
  }

  function switchView(viewId) {
    state.activeView = viewId;
    for (const [id, btn] of Object.entries(refs.viewBtns || {})) {
      const active = id === viewId;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
    }
    for (const [id, pane] of Object.entries(refs.viewPanes || {})) {
      pane.classList.toggle('active', id === viewId);
    }
    if (viewId === 'prompts') ensurePromptLibraryLoaded().then(renderPromptLibraryView);
    if (viewId === 'gallery') refreshDiskLibrary().then(renderGalleryView);
    if (viewId === 'projects') loadProjectsFromServer().then(renderProjectsView);
    if (viewId === 'analytics') refreshDiskLibrary().then(renderAnalyticsView);
  }

  function switchViewportTab(tabId) {
    state.viewportTab = tabId;
    for (const [id, btn] of Object.entries(refs.vpBtns || {})) {
      btn.classList.toggle('active', id === tabId);
    }
    for (const [id, pane] of Object.entries(refs.vpPanes || {})) {
      pane.classList.toggle('active', id === tabId);
    }
    if (tabId === 'output') renderOutputViewport();
    if (tabId === 'compare') renderCompareViewport();
    if (tabId === 'batch') renderBatchViewport();
  }

  function switchLeftTab(tabId) {
    state.leftTab = tabId;
    for (const [id, btn] of Object.entries(refs.leftBtns || {})) btn.classList.toggle('active', id === tabId);
    for (const [id, pane] of Object.entries(refs.leftPanes || {})) pane.classList.toggle('active', id === tabId);
  }

  function switchRightTab(tabId) {
    state.rightTab = tabId;
    for (const [id, btn] of Object.entries(refs.rightBtns || {})) btn.classList.toggle('active', id === tabId);
    for (const [id, pane] of Object.entries(refs.rightPanes || {})) pane.classList.toggle('active', id === tabId);
  }

  function recordPromptHistory(promptText, isFavorite = false) {
    const content = String(promptText || state.compiledPrompt || '').trim();
    if (!content) return;
    const entry = {
      id: `p_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      content,
      negativePrompt: state.negativePrompt,
      mediaType: state.mediaType,
      style: state.style,
      quality: state.quality,
      composition: state.composition,
      targetModel: state.targetModel,
      subject: state.subject,
      details: state.details,
      mood: state.mood,
      environment: state.environment,
      aspectRatio: state.aspectRatio,
      scene: stageInstance ? stageInstance.getState() : null,
      timestamp: new Date().toISOString(),
    };
    if (isFavorite) {
      state.favoritePrompts.unshift(entry);
      if (state.favoritePrompts.length > 40) state.favoritePrompts.length = 40;
      toast('Prompt starred in Favorites', 'success');
    } else {
      state.promptHistory.unshift(entry);
      if (state.promptHistory.length > 50) state.promptHistory.length = 50;
    }
    persistLocal();
    renderPromptHistoryList();
  }

  async function handleRefineWithAI() {
    if (state.isRefining) return;
    syncPrompt();
    const current = refs.promptTextarea ? refs.promptTextarea.value.trim() : state.compiledPrompt;
    if (!current && !state.subject.trim()) {
      toast('Enter a Subject or configure the 3D scene first.', 'warning');
      return;
    }
    state.isRefining = true;
    updateBusyButtons();
    try {
      const telemetry = stageInstance ? stageInstance.getTelemetry() : null;
      const stageState = stageInstance ? stageInstance.getState() : null;
      const res = await refinePromptWithAI({
        mediaType: state.mediaType,
        targetModel: state.targetModel,
        style: state.style,
        quality: state.quality,
        composition: state.composition,
        subject: state.subject,
        details: state.details,
        mood: state.mood,
        environment: state.environment,
        additionalElements: state.additionalElements,
        cameraTelemetry: telemetry ? `${telemetry.shotDistance}, ${telemetry.elevationLabel}, ${telemetry.azimuthLabel}, ${telemetry.lensLabel}` : '',
        lightingTelemetry: telemetry ? `${state.lightingPreset} (${telemetry.lightingRatio})` : '',
        materialTelemetry: stageState ? `metalness ${stageState.material.metalness}, roughness ${stageState.material.roughness}` : '',
        currentPrompt: current,
      });
      state.autoSyncPrompt = false;
      if (refs.autoSyncCheck) refs.autoSyncCheck.checked = false;
      state.compiledPrompt = res.refinedPrompt;
      if (refs.promptTextarea) refs.promptTextarea.value = res.refinedPrompt;
      if (res.negativePrompt) {
        state.negativePrompt = res.negativePrompt;
        if (refs.negTextarea) refs.negTextarea.value = res.negativePrompt;
      }
      toast(res.source === 'llm' ? `AI Refined (${res.model || 'LLM'})` : 'Refined with Studio Telemetry', 'success');
      switchRightTab('prompt');
    } catch (err) {
      toast(`AI Refine failed: ${err.message}`, 'error');
    } finally {
      state.isRefining = false;
      updateBusyButtons();
    }
  }

  async function runSingleGeneration(override = null) {
    const promptText = override?.prompt || (refs.promptTextarea?.value || state.compiledPrompt || '').trim();
    if (!promptText) {
      toast('Prompt is empty — enter a subject or generate a prompt first.', 'warning');
      return null;
    }

    const mediaType = override?.mediaType || state.mediaType;
    const ar = ASPECT_RATIOS[state.aspectRatio] || ASPECT_RATIOS['1:1'];
    const t0 = performance.now();
    state.stats.totalAttempts += 1;

    if (mediaType === 'audio') {
      if (state.audioProvider === 'browser') {
        if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
          const utter = new window.SpeechSynthesisUtterance(promptText);
          utter.rate = Number(state.audioSpeed) || 1.0;
          window.speechSynthesis.speak(utter);
          state.stats.totalSuccess += 1;
          state.stats.byProvider.browser = (state.stats.byProvider.browser || 0) + 1;
          persistLocal();
          toast('Speaking prompt via Browser Speech Synthesis', 'success');
          return { kind: 'audio', provider: 'browser', model: 'Web Speech API', prompt: promptText, latencyMs: 10 };
        }
        throw new Error('Web Speech API unavailable in this browser');
      }

      const res = await fetch('/api/generate-audio', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: promptText,
          provider: state.audioProvider,
          model: state.audioModel,
          voice: state.audioVoice,
          speed: state.audioSpeed,
          format: state.audioFormat,
          apiBase: state.customApiBase || undefined,
          apiKey: state.customApiKey || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || `HTTP ${res.status}`);
      const latencyMs = Math.round(performance.now() - t0);
      const item = {
        id: `aud_${Date.now()}`,
        kind: 'audio',
        url: resolveMediaSrc(data.url || data.audioBase64),
        file: data.url || '',
        prompt: promptText,
        provider: data.provider || state.audioProvider,
        model: data.model || state.audioModel,
        voice: data.voice || state.audioVoice,
        latencyMs,
        timestamp: new Date().toISOString(),
      };
      recordRenderSuccess(item);
      return item;
    }

    const isVideo = mediaType === 'video';
    const endpoint = isVideo ? '/api/generate-video' : '/api/generate-image';
    const { provider, model } = getActiveProviderAndModel();
    const payload = {
      prompt: promptText,
      provider: override?.provider || provider,
      model: override?.model || model,
      video: isVideo,
      width: ar.width,
      height: ar.height,
      negativePrompt: state.includeNegative ? state.negativePrompt : '',
      seed: override?.seed !== undefined ? override.seed : state.seed,
      apiBase: state.customApiBase || undefined,
      apiKey: state.customApiKey || undefined,
    };

    if (isVideo) {
      payload.vmodel = payload.provider;
      payload.durationSeconds = state.durationSeconds;
      payload.resolution = state.resolution;
      payload.fps = state.fps;
      payload.motionBucket = state.motionBucket;
    } else {
      payload.steps = state.steps;
      payload.cfgScale = state.cfgScale;
      payload.sampler = state.sampler;
      payload.format = state.format;
      payload.enhance = state.enhance;
    }

    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok || !data.ok) throw new Error(data.error || `HTTP ${res.status}`);

    const latencyMs = Math.round(performance.now() - t0);
    const item = {
      id: `med_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
      kind: data.kind || (isVideo ? 'video' : 'image'),
      url: resolveMediaSrc(data.file),
      file: data.file,
      prompt: promptText,
      negativePrompt: state.negativePrompt,
      provider: data.provider || payload.provider,
      model: data.model || payload.model,
      seed: data.seed ?? payload.seed,
      width: data.width || ar.width,
      height: data.height || ar.height,
      style: override?.style || state.style,
      aspectRatio: state.aspectRatio,
      latencyMs,
      note: data.note || '',
      timestamp: new Date().toISOString(),
    };
    recordRenderSuccess(item);
    return item;
  }

  function recordRenderSuccess(item) {
    state.stats.totalSuccess += 1;
    state.stats.totalLatencyMs += item.latencyMs || 0;
    const pKey = item.provider || 'auto';
    const sKey = item.style || state.style || 'photorealistic';
    state.stats.byProvider[pKey] = (state.stats.byProvider[pKey] || 0) + 1;
    state.stats.byStyle[sKey] = (state.stats.byStyle[sKey] || 0) + 1;

    state.latestRender = item;
    state.sessionRenders.unshift(item);
    if (state.sessionRenders.length > 40) state.sessionRenders.length = 40;
    if (item.kind === 'image') {
      if (!state.compareLeft && stageInstance) {
        state.compareLeft = stageInstance.captureSnapshot();
      }
      state.compareRight = item.url;
    }
    persistLocal();
    if (typeof window.refreshMediaLibrary === 'function') {
      window.refreshMediaLibrary().catch(() => {});
    }
  }

  async function handleGenerateClick() {
    if (state.isGenerating) return;
    syncPrompt();
    state.isGenerating = true;
    updateBusyButtons();
    try {
      recordPromptHistory(refs.promptTextarea?.value || state.compiledPrompt, false);
      const item = await runSingleGeneration();
      if (item && item.url) {
        toast(`Generated ${item.kind} via ${item.provider}`, 'success');
        switchViewportTab('output');
      }
    } catch (err) {
      persistLocal();
      toast(`Generation failed: ${err.message}`, 'error', 6000);
    } finally {
      state.isGenerating = false;
      updateBusyButtons();
    }
  }

  async function handleBatchGenerate(count, opts, renderMedia) {
    if (state.batchRunning) return;
    state.batchRunning = true;
    state.batchProgress = 0;
    const matrix = generateBatchMatrix(count, opts, state);
    const telemetry = stageInstance ? stageInstance.getTelemetry() : null;
    const stageState = stageInstance ? stageInstance.getState() : null;

    state.batchItems = matrix.map(varItem => {
      const compiled = compilePrompt(
        {
          mediaType: state.mediaType,
          subject: state.subject,
          details: state.details,
          mood: state.mood,
          environment: state.environment,
          additionalElements: `${state.additionalElements ? state.additionalElements + ', ' : ''}${varItem.angle.replace('-', ' ')} framing`,
          style: varItem.style,
          quality: state.quality,
          composition: varItem.composition,
          targetModel: state.targetModel,
          aspectRatio: state.aspectRatio,
          includeNegative: state.includeNegative,
          enhanceWithAI: state.enhanceWithAI,
          material: stageState?.material,
          lightingPreset: varItem.lighting,
          lights: LIGHTING_PRESETS[varItem.lighting] || stageState?.lights,
          focalLength: CAMERA_ANGLES[varItem.angle]?.focalLength || stageState?.camera?.focalLength,
        },
        telemetry,
      );
      return {
        ...varItem,
        prompt: compiled.prompt,
        status: renderMedia ? 'queued' : 'prompt-ready',
        render: null,
      };
    });

    switchViewportTab('batch');
    renderBatchViewport();

    if (renderMedia && state.mediaType !== 'audio') {
      for (let i = 0; i < state.batchItems.length; i++) {
        const b = state.batchItems[i];
        b.status = 'rendering';
        renderBatchViewport();
        try {
          b.render = await runSingleGeneration({
            prompt: b.prompt,
            seed: b.seed,
            style: b.style,
          });
          b.status = 'done';
        } catch (err) {
          b.status = 'error';
          b.error = err.message;
        }
        state.batchProgress = Math.round(((i + 1) / state.batchItems.length) * 100);
        renderBatchViewport();
      }
      toast(`Batch completed (${state.batchItems.filter(x => x.status === 'done').length}/${state.batchItems.length} rendered)`, 'success');
    } else {
      state.batchItems.forEach(b => recordPromptHistory(b.prompt, false));
      state.batchProgress = 100;
      renderBatchViewport();
      toast(`Generated ${state.batchItems.length} prompt variations`, 'success');
    }
    state.batchRunning = false;
  }

  function setBtnLabel(btn, text) {
    // Preserve any leading icon element; only re-label the text span.
    if (!btn) return;
    const span = btn.querySelector('span');
    if (span) span.textContent = text;
    else btn.textContent = text;
  }

  function updateBusyButtons() {
    if (refs.generateBtn) {
      refs.generateBtn.disabled = state.isGenerating;
      setBtnLabel(refs.generateBtn, state.isGenerating ? 'Generating…' : `Generate ${state.mediaType === 'video' ? 'Video' : state.mediaType === 'audio' ? 'Audio' : 'Image'}`);
    }
    if (refs.topGenerateBtn) {
      refs.topGenerateBtn.disabled = state.isGenerating;
      setBtnLabel(refs.topGenerateBtn, state.isGenerating ? 'Generating…' : 'Generate');
    }
    if (refs.refineBtn) {
      refs.refineBtn.disabled = state.isRefining;
      setBtnLabel(refs.refineBtn, state.isRefining ? 'Refining…' : 'AI Refine');
    }
    if (refs.topRefineBtn) {
      refs.topRefineBtn.disabled = state.isRefining;
    }
    if (refs.analyzeBtn) {
      refs.analyzeBtn.disabled = state.isAnalyzing;
      setBtnLabel(refs.analyzeBtn, state.isAnalyzing ? 'Analyzing…' : 'Analyze Prompt & Auto-Fill');
    }
  }

  function applyDecomposedToStudio(analysis, toastMsg) {
    state.subject = analysis.subject || '';
    state.details = analysis.details || '';
    state.mood = analysis.mood || 'confident';
    state.environment = analysis.environment || '';
    state.additionalElements = analysis.additionalElements || '';
    state.style = analysis.style || 'photorealistic';
    state.quality = analysis.quality || 'professional';
    state.composition = analysis.composition || 'rule-of-thirds';
    state.aspectRatio = analysis.aspectRatio || '1:1';
    if (analysis.targetModel) state.targetModel = analysis.targetModel;
    state.variables = Array.isArray(analysis.variables) ? analysis.variables.map(v => ({ ...v })) : [];
    state.baseTemplate = analysis.baseTemplate || null;
    state.preserveTemplate = Boolean(state.baseTemplate);
    state.materialTouched = false;
    if (analysis.negativePrompt) state.negativePrompt = analysis.negativePrompt;
    if (analysis.lighting?.preset) state.lightingPreset = analysis.lighting.preset;

    if (analysis.mediaType && analysis.mediaType !== state.mediaType && mediaModeBtns[analysis.mediaType]) {
      state.mediaType = analysis.mediaType;
      for (const [id, btn] of Object.entries(mediaModeBtns)) btn.classList.toggle('active', id === state.mediaType);
      rebuildProviderOptions();
      updateParamsVisibility();
      updateBusyButtons();
    }

    if (stageInstance) {
      const objs = Array.isArray(analysis.scene?.objects) && analysis.scene.objects.length
        ? [analysis.scene.objects[0]]
        : undefined;
      stageInstance.loadState({
        environment: {
          backgroundType: analysis.scene?.backgroundType || 'studio',
          bgColor: analysis.scene?.bgColor || '#111522',
        },
        objects: objs,
        camera: analysis.camera,
        material: analysis.material,
        lights: analysis.lighting,
        overlay: { aspectRatio: state.aspectRatio },
      });
    }

    if (refs.bgTypeSel && analysis.scene?.backgroundType) refs.bgTypeSel.value = analysis.scene.backgroundType;
    if (refs.bgColorInp && analysis.scene?.bgColor) refs.bgColorInp.value = analysis.scene.bgColor;
    if (refs.lightPresetSel && analysis.lighting?.preset) refs.lightPresetSel.value = analysis.lighting.preset;

    // Keep live-sync ON so any field edit, custom text, or 3D stage change updates the prompt immediately
    state.autoSyncPrompt = true;
    if (refs.autoSyncCheck) refs.autoSyncCheck.checked = true;
    if (refs.preserveTplCheck) refs.preserveTplCheck.checked = state.preserveTemplate;

    syncFormInputsFromState();
    renderTemplateBanner();
    renderVariablesPanel();
    syncPrompt(true);
    switchViewportTab('stage');

    const objName = analysis.scene?.objects?.[0]?.name || 'Main Personality';
    const fl = analysis.camera?.focalLength || 50;
    const summary = `${analysis.source === 'llm' ? 'LLM' : analysis.source === 'library' ? 'Catalog' : 'Parsed'} · ${objName} · ${fl}mm · ${analysis.lighting?.preset || 'three-point'}`;
    if (refs.analyzeBadge) {
      refs.analyzeBadge.textContent = summary;
      refs.analyzeBadge.classList.remove('hidden');
    }
    toast(toastMsg || `Populated fields & 3D focus (${summary})`, 'success');
  }

  async function handleAnalyzePrompt() {
    if (state.isAnalyzing) return;
    const raw = (refs.analyzeInput?.value || refs.promptTextarea?.value || state.subject || '').trim();
    if (!raw) {
      toast('Paste or type a prompt into the Analyze Prompt box first.', 'warning');
      return;
    }
    state.isAnalyzing = true;
    updateBusyButtons();
    try {
      const analysis = await analyzePromptWithAI(raw);
      applyDecomposedToStudio(analysis);
    } catch (err) {
      toast(`Analyze failed: ${err.message}`, 'error');
    } finally {
      state.isAnalyzing = false;
      updateBusyButtons();
    }
  }

  function applyCuratedPrompt(item) {
    if (!item) return;
    const decomposed = decomposePromptToFields(item);
    if (refs.analyzeInput) refs.analyzeInput.value = item.prompt || '';
    applyDecomposedToStudio(decomposed, `Loaded "${item.title || item.category}" (${item.model || 'Prompt'})`);
    switchView('studio');
    switchRightTab('subject');
  }

  async function refreshDiskLibrary() {
    try {
      const r = await fetch('/api/media/library');
      const j = await r.json();
      state.diskItems = Array.isArray(j?.items) ? j.items : [];
    } catch {
      state.diskItems = [];
    }
  }

  async function loadProjectsFromServer() {
    try {
      const r = await fetch('/api/studio/projects');
      if (r.ok) {
        const j = await r.json();
        if (Array.isArray(j?.projects)) {
          state.projects = j.projects;
          persistLocal();
        }
      }
    } catch {}
  }

  async function saveCurrentProject(meta) {
    const name = String(meta?.name || '').trim() || `Studio Scene ${new Date().toLocaleTimeString()}`;
    const proj = {
      id: `proj_${Date.now()}`,
      name,
      client: String(meta?.client || '').trim(),
      description: String(meta?.description || '').trim(),
      deadline: String(meta?.deadline || '').trim(),
      thumbnail: stageInstance ? stageInstance.captureSnapshot() : '',
      scene: stageInstance ? stageInstance.getState() : null,
      settings: {
        mediaType: state.mediaType,
        provider: state.provider,
        model: state.model,
        aspectRatio: state.aspectRatio,
        style: state.style,
        quality: state.quality,
        composition: state.composition,
        targetModel: state.targetModel,
        subject: state.subject,
        details: state.details,
        mood: state.mood,
        environment: state.environment,
        additionalElements: state.additionalElements,
        compiledPrompt: state.compiledPrompt,
        negativePrompt: state.negativePrompt,
        lightingPreset: state.lightingPreset,
        scenePreset: state.scenePreset,
      },
      createdAt: new Date().toISOString(),
    };
    state.projects.unshift(proj);
    if (state.projects.length > 50) state.projects.length = 50;
    persistLocal();
    try {
      await fetch('/api/studio/projects', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ project: proj }),
      });
    } catch {}
    toast(`Project "${name}" saved`, 'success');
    renderProjectsView();
  }

  function loadProjectIntoStudio(proj) {
    if (!proj) return;
    if (proj.scene && stageInstance) stageInstance.loadState(proj.scene);
    const s = proj.settings || {};
    Object.assign(state, {
      mediaType: s.mediaType || state.mediaType,
      provider: s.provider || state.provider,
      model: s.model || state.model,
      aspectRatio: s.aspectRatio || state.aspectRatio,
      style: s.style || state.style,
      quality: s.quality || state.quality,
      composition: s.composition || state.composition,
      targetModel: s.targetModel || state.targetModel,
      subject: s.subject || '',
      details: s.details || '',
      mood: s.mood || 'confident',
      environment: s.environment || '',
      additionalElements: s.additionalElements || '',
      lightingPreset: s.lightingPreset || 'three-point',
      scenePreset: s.scenePreset || 'studio',
    });
    syncFormInputsFromState();
    syncPrompt(true);
    switchView('studio');
    toast(`Loaded project "${proj.name}"`, 'success');
  }

  function syncFormInputsFromState() {
    const setVal = (ref, v) => {
      if (ref) ref.value = v ?? '';
    };
    setVal(refs.subjectInput, state.subject);
    setVal(refs.quickSubjectInput, state.subject);
    setVal(refs.detailsInput, state.details);
    setVal(refs.moodSelect, state.mood);
    setVal(refs.envInput, state.environment);
    setVal(refs.extraInput, state.additionalElements);
    setVal(refs.customTextInput, state.customText);
    setVal(refs.quickCustomTextInput, state.customText);
    setVal(refs.styleSelect, state.style);
    setVal(refs.quickStyleSelect, state.style);
    setVal(refs.qualitySelect, state.quality);
    setVal(refs.compSelect, state.composition);
    setVal(refs.dialectSelect, state.targetModel);
    setVal(refs.aspectSelect, state.aspectRatio);
    setVal(refs.promptTextarea, state.compiledPrompt);
    setVal(refs.negTextarea, state.negativePrompt);
    renderOutliner();
    syncSelectedObjectTransform();
    syncCameraInputs();
    syncLightingInputs();
    syncMaterialInputs();
  }

  function syncSelectedObjectTransform() {
    if (!stageInstance || !refs.objTxPosX) return;
    const s = stageInstance.getState();
    const obj = s.objects.find(o => o.id === s.selectedId);
    const disabled = !obj;
    [refs.objTxPosX, refs.objTxPosY, refs.objTxPosZ, refs.objTxScale, refs.objTxRotY].forEach(inp => {
      if (inp) inp.disabled = disabled;
    });
    if (refs.objTxName) refs.objTxName.textContent = obj ? `Selected: ${obj.name}` : 'No 3D object selected';
    if (obj) {
      refs.objTxPosX.value = Number(obj.position[0]).toFixed(1);
      refs.objTxPosY.value = Number(obj.position[1]).toFixed(1);
      refs.objTxPosZ.value = Number(obj.position[2]).toFixed(1);
      refs.objTxScale.value = Number(obj.scale[0]).toFixed(2);
      refs.objTxRotY.value = String(Math.round((Number(obj.rotation[1] || 0) * 180) / Math.PI));
    }
  }

  function syncCameraInputs() {
    if (!stageInstance) return;
    const cam = stageInstance.getState().camera;
    if (refs.camX) refs.camX.value = cam.position[0].toFixed(1);
    if (refs.camY) refs.camY.value = cam.position[1].toFixed(1);
    if (refs.camZ) refs.camZ.value = cam.position[2].toFixed(1);
    if (refs.tgtX) refs.tgtX.value = cam.target[0].toFixed(1);
    if (refs.tgtY) refs.tgtY.value = cam.target[1].toFixed(1);
    if (refs.tgtZ) refs.tgtZ.value = cam.target[2].toFixed(1);
    if (refs.focalInput) refs.focalInput.value = String(cam.focalLength);
    if (refs.focalBadge) refs.focalBadge.textContent = `${cam.focalLength}mm`;
  }

  function syncLightingInputs() {
    if (!stageInstance) return;
    const l = stageInstance.getState().lights;
    if (refs.keyInt) refs.keyInt.value = String(l.key.intensity);
    if (refs.keyBadge) refs.keyBadge.textContent = Number(l.key.intensity).toFixed(2);
    if (refs.keyColor) refs.keyColor.value = l.key.color || '#fff7ed';
    if (refs.fillInt) refs.fillInt.value = String(l.fill.intensity);
    if (refs.fillBadge) refs.fillBadge.textContent = Number(l.fill.intensity).toFixed(2);
    if (refs.fillColor) refs.fillColor.value = l.fill.color || '#93c5fd';
    if (refs.backInt) refs.backInt.value = String(l.back.intensity);
    if (refs.backBadge) refs.backBadge.textContent = Number(l.back.intensity).toFixed(2);
    if (refs.backColor) refs.backColor.value = l.back.color || '#f472b6';
    if (refs.ambInt) refs.ambInt.value = String(l.ambient);
    if (refs.ambBadge) refs.ambBadge.textContent = Number(l.ambient).toFixed(2);
  }

  function syncMaterialInputs() {
    if (!stageInstance) return;
    const m = stageInstance.getState().material;
    if (refs.matColor) refs.matColor.value = m.color || '#e2e8f0';
    if (refs.matMetal) refs.matMetal.value = String(m.metalness);
    if (refs.matMetalBadge) refs.matMetalBadge.textContent = Number(m.metalness).toFixed(2);
    if (refs.matRough) refs.matRough.value = String(m.roughness);
    if (refs.matRoughBadge) refs.matRoughBadge.textContent = Number(m.roughness).toFixed(2);
    if (refs.matEmissive) refs.matEmissive.checked = Boolean(m.emissive);
    if (refs.matEmissiveColor) refs.matEmissiveColor.value = m.emissiveColor || '#6366f1';
  }

  function renderOutliner() {
    const list = refs.outlinerList;
    if (!list || !stageInstance) return;
    clearNode(list);
    const s = stageInstance.getState();
    for (const obj of s.objects) {
      const selected = obj.id === s.selectedId;
      const row = el(
        'div',
        { className: `studio-outliner-item${selected ? ' selected' : ''}` },
        el(
          'button',
          {
            type: 'button',
            className: 'studio-outliner-select',
            onClick: () => {
              stageInstance.selectObject(obj.id);
              renderOutliner();
            },
          },
          el('span', { className: 'studio-outliner-type', textContent: obj.type }),
          el('span', { className: 'studio-outliner-name', textContent: obj.name }),
        ),
        el(
          'button',
          {
            type: 'button',
            className: 'studio-icon-mini',
            title: obj.visible === false ? 'Show object' : 'Hide object',
            ariaLabel: `Toggle visibility of ${obj.name}`,
            onClick: () => {
              stageInstance.toggleVisibility(obj.id);
              renderOutliner();
            },
          },
          icon(obj.visible === false ? 'eye-off' : 'eye', 14),
        ),
        el(
          'button',
          {
            type: 'button',
            className: 'studio-icon-mini',
            title: 'Remove object',
            ariaLabel: `Remove ${obj.name}`,
            onClick: () => {
              stageInstance.removeObject(obj.id);
              renderOutliner();
            },
          },
          icon('trash', 14),
        ),
      );
      list.appendChild(row);
    }
  }

  async function ensurePromptLibraryLoaded(force = false) {
    if (!state.promptLibMeta || force) {
      try {
        const res = await fetch('/api/studio/prompt-library/meta');
        const data = await res.json();
        if (data?.ok) state.promptLibMeta = data;
      } catch {}
    }
    if (!state.promptLibItems.length || force) {
      await fetchPromptLibraryPage(false);
    }
  }

  async function fetchPromptLibraryPage(append = false) {
    if (state.promptLibLoading) return;
    state.promptLibLoading = true;
    if (!append) state.promptLibOffset = 0;
    try {
      const q = new URLSearchParams({
        category: state.promptLibCategory || 'All',
        style: state.promptLibStyle || 'All',
        model: state.promptLibModel || 'All',
        mediaType: state.promptLibMediaType || 'All',
        sort: state.promptLibSort || 'popular',
        q: state.promptLibSearch || '',
        offset: String(state.promptLibOffset),
        limit: '36',
      });
      const res = await fetch(`/api/studio/prompt-library?${q.toString()}`);
      const data = await res.json();
      if (data?.ok) {
        const nextItems = Array.isArray(data.items) ? data.items : [];
        state.promptLibItems = append ? [...state.promptLibItems, ...nextItems] : nextItems;
        state.promptLibTotal = Number(data.total || 0);
        state.promptLibHasMore = Boolean(data.hasMore);
        state.promptLibOffset = state.promptLibItems.length;
      }
    } catch {
      /* non-fatal */
    } finally {
      state.promptLibLoading = false;
      if (state.activeView === 'prompts') renderPromptLibraryView();
    }
  }

  function renderPromptLibraryView() {
    const pane = refs.viewPanes.prompts;
    if (!pane) return;
    clearNode(pane);

    const meta = state.promptLibMeta || { total: state.promptLibTotal || 0, categories: [], styles: [], models: [] };
    const catCountMap = new Map((meta.categories || []).map(c => [c.name, c.count]));

    const searchInp = el('input', {
      type: 'search',
      className: 'studio-input',
      value: state.promptLibSearch,
      placeholder: 'Search 14,600+ imageprompts.co prompts (e.g. cyber, editorial, product, anime, poster)…',
      'aria-label': 'Search curated prompt library',
      onKeydown: e => {
        if (e.key === 'Enter') {
          state.promptLibSearch = searchInp.value;
          fetchPromptLibraryPage(false);
        }
      },
    });
    let searchTimer = null;
    searchInp.addEventListener('input', () => {
      state.promptLibSearch = searchInp.value;
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => fetchPromptLibraryPage(false), 260);
    });

    const styleSel = el(
      'select',
      {
        className: 'studio-input',
        'aria-label': 'Filter by style variety',
        onChange: () => {
          state.promptLibStyle = styleSel.value;
          fetchPromptLibraryPage(false);
        },
      },
      el('option', { value: 'All', textContent: 'All Styles' }),
      ...(meta.styles || []).map(s => el('option', { value: s.name, textContent: `${s.name} (${s.count})` })),
    );
    styleSel.value = state.promptLibStyle;

    const modelSel = el(
      'select',
      {
        className: 'studio-input',
        'aria-label': 'Filter by AI model variety',
        onChange: () => {
          state.promptLibModel = modelSel.value;
          fetchPromptLibraryPage(false);
        },
      },
      el('option', { value: 'All', textContent: 'All Models' }),
      ...(meta.models || []).map(m => el('option', { value: m.name, textContent: `${m.name} (${m.count})` })),
    );
    modelSel.value = state.promptLibModel;

    const mediaSel = el(
      'select',
      {
        className: 'studio-input',
        'aria-label': 'Filter by media type',
        onChange: () => {
          state.promptLibMediaType = mediaSel.value;
          fetchPromptLibraryPage(false);
        },
      },
      el('option', { value: 'All', textContent: 'Image + Video' }),
      el('option', { value: 'image', textContent: 'Images Only' }),
      el('option', { value: 'video', textContent: 'Videos Only' }),
    );
    mediaSel.value = state.promptLibMediaType;

    const sortSel = el(
      'select',
      {
        className: 'studio-input',
        'aria-label': 'Sort prompts',
        onChange: () => {
          state.promptLibSort = sortSel.value;
          fetchPromptLibraryPage(false);
        },
      },
      el('option', { value: 'popular', textContent: 'Popular' }),
      el('option', { value: 'likes', textContent: 'Most Liked' }),
      el('option', { value: 'views', textContent: 'Most Viewed' }),
      el('option', { value: 'newest', textContent: 'Newest' }),
    );
    sortSel.value = state.promptLibSort;

    const syncBtn = el(
      'button',
      {
        type: 'button',
        className: 'btn-secondary-sm',
        title: 'Sync latest prompts from imageprompts.co',
        onClick: async () => {
          syncBtn.disabled = true;
          setBtnLabel(syncBtn, 'Syncing…');
          try {
            const r = await fetch('/api/studio/prompt-library/sync', { method: 'POST' });
            const j = await r.json();
            if (!r.ok || !j.ok) throw new Error(j.error || 'Sync failed');
            state.promptLibMeta = j;
            await fetchPromptLibraryPage(false);
            toast(`Synced ${j.total.toLocaleString()} prompts from imageprompts.co`, 'success');
          } catch (err) {
            toast(`Sync failed: ${err.message}`, 'error');
          } finally {
            syncBtn.disabled = false;
            setBtnLabel(syncBtn, 'Sync Live');
          }
        },
      },
      icon('refresh', 13),
      el('span', { textContent: 'Sync Live' }),
    );

    const headerBanner = el(
      'div',
      { className: 'studio-panel-card studio-promptlib-banner' },
      el(
        'div',
        { className: 'studio-label-row' },
        el(
          'div',
          {},
          el('h3', { className: 'studio-heading-icon' }, icon('library', 15), el('span', { textContent: 'imageprompts.co — Curated Prompt Studio Library' })),
          el('p', {
            className: 'studio-hint',
            style: { margin: '2px 0 0' },
            textContent:
              'Select any prompt to directly populate all editable fields, unlock default quick-swap chips & variables, add your own text, and adjust the Main Personality in 3D.',
          }),
        ),
        el(
          'div',
          { style: { display: 'flex', gap: '8px', alignItems: 'center' } },
          el('span', {
            className: 'studio-chip accent',
            textContent: `${(state.promptLibTotal || meta.total || 0).toLocaleString()} matching / ${(meta.total || 0).toLocaleString()} total`,
          }),
          syncBtn,
        ),
      ),
      el('div', { className: 'studio-subview-toolbar' }, searchInp, modelSel, styleSel, mediaSel, sortSel),
      el(
        'div',
        { className: 'studio-cat-pills', role: 'tablist', 'aria-label': 'Prompt Categories' },
        ...PROMPT_CATEGORIES.map(c => {
          const cnt = c.id === 'All' ? meta.total || 0 : catCountMap.get(c.id) || 0;
          const active = state.promptLibCategory === c.id;
          return el(
            'button',
            {
              type: 'button',
              className: `studio-cat-pill${active ? ' active' : ''}`,
              onClick: () => {
                state.promptLibCategory = c.id;
                fetchPromptLibraryPage(false);
              },
            },
            icon(c.icon, 13),
            el('span', { textContent: `${c.label}${cnt ? ` (${cnt.toLocaleString()})` : ''}` }),
          );
        }),
      ),
    );

    const grid = el('div', { className: 'studio-promptlib-grid' });
    if (state.promptLibLoading && !state.promptLibItems.length) {
      grid.appendChild(
        el(
          'div',
          { className: 'studio-empty-state', style: { gridColumn: '1 / -1' } },
          el('div', { className: 'studio-empty-icon' }, icon('refresh', 28)),
          el('h3', { textContent: 'Loading Prompt Catalog…' }),
        ),
      );
    } else if (!state.promptLibItems.length) {
      grid.appendChild(
        el(
          'div',
          { className: 'studio-empty-state', style: { gridColumn: '1 / -1' } },
          el('div', { className: 'studio-empty-icon' }, icon('search', 28)),
          el('h3', { textContent: 'No Matching Prompts' }),
          el('p', { textContent: 'Try clearing your search or selecting another category, style, or model.' }),
        ),
      );
    } else {
      for (const item of state.promptLibItems) {
        const thumbWrap = el('div', { className: 'studio-promptlib-thumb-wrap' });
        if (item.thumbnail) {
          const img = el('img', {
            src: item.thumbnail,
            alt: item.title || item.category,
            loading: 'lazy',
            className: 'studio-promptlib-thumb',
          });
          img.addEventListener('error', () => {
            img.remove();
            thumbWrap.appendChild(el('div', { className: 'studio-promptlib-thumb-fallback' }, icon(item.mediaType === 'video' ? 'render' : 'gallery', 34)));
          });
          thumbWrap.appendChild(img);
        } else {
          thumbWrap.appendChild(el('div', { className: 'studio-promptlib-thumb-fallback' }, icon(item.mediaType === 'video' ? 'render' : 'gallery', 22)));
        }
        thumbWrap.appendChild(
          el(
            'div',
            { className: 'studio-promptlib-badges' },
            el('span', { className: 'studio-chip accent', textContent: item.model }),
            el('span', { className: 'studio-chip', textContent: item.style }),
            item.mediaType === 'video' && el('span', { className: 'studio-chip' }, icon('video', 11), el('span', { textContent: 'Video' })),
          ),
        );

        const hasVars = /\{\{[^}]+\}\}|\[[A-Za-z][A-Za-z0-9 _/-]{1,36}\]/.test(item.prompt || '');
        const card = el(
          'article',
          { className: 'studio-promptlib-card' },
          thumbWrap,
          el(
            'div',
            { className: 'studio-promptlib-body' },
            el('div', { className: 'studio-promptlib-cat' }, el('span', { textContent: item.category }), item.aspectRatio ? el('span', { textContent: ` · ${item.aspectRatio}` }) : null, hasVars ? el('span', { className: 'studio-heading-icon' }, el('span', { textContent: ' · ' }), icon('variables', 11), el('span', { textContent: 'Template Vars' })) : null),
            el('h4', { className: 'studio-promptlib-title', textContent: item.title || item.prompt.slice(0, 72) }),
            el('p', { className: 'studio-promptlib-excerpt', textContent: item.prompt.slice(0, 170) }),
            el(
              'div',
              { className: 'studio-promptlib-footer' },
              el('span', { className: 'studio-promptlib-stats' }, icon('heart', 11), el('span', { textContent: ` ${item.likes.toLocaleString()} ` }), el('span', { textContent: '· ' }), icon('eye', 11), el('span', { textContent: ` ${item.views.toLocaleString()}` })),
              el(
                'div',
                { style: { display: 'flex', gap: '6px' } },
                el(
                  'button',
                  {
                    type: 'button',
                    className: 'btn-secondary-sm',
                    title: 'Copy raw prompt',
                    onClick: () => {
                      navigator.clipboard?.writeText(item.prompt || '').then(() => toast('Prompt copied', 'success'));
                    },
                  },
                  icon('copy', 13),
                ),
                el(
                  'button',
                  {
                    type: 'button',
                    className: 'btn-primary-sm',
                    onClick: () => applyCuratedPrompt(item),
                  },
                  icon('wand', 13),
                  el('span', { textContent: 'Populate & Remix' }),
                ),
              ),
            ),
          ),
        );
        grid.appendChild(card);
      }
    }

    const footerControls = el('div', { className: 'studio-promptlib-more' });
    if (state.promptLibHasMore) {
      footerControls.appendChild(
        el(
          'button',
          {
            type: 'button',
            className: 'btn-primary-sm',
            disabled: state.promptLibLoading,
            onClick: () => fetchPromptLibraryPage(true),
          },
          state.promptLibLoading
            ? '⏳ Loading…'
            : `Load More (${state.promptLibItems.length.toLocaleString()} / ${state.promptLibTotal.toLocaleString()})`,
        ),
      );
    }

    pane.append(headerBanner, grid, footerControls);
  }

  function renderTemplateBanner() {
    for (const host of [refs.createTemplateBanner, refs.subjectTemplateBanner]) {
      if (!host) continue;
      clearNode(host);
      if (!state.baseTemplate) {
        host.classList.add('hidden');
        continue;
      }
      host.classList.remove('hidden');
      const tpl = state.baseTemplate;
      const preserveChk = el('input', {
        type: 'checkbox',
        checked: state.preserveTemplate,
        onChange: () => {
          state.preserveTemplate = preserveChk.checked;
          if (refs.preserveTplCheck && refs.preserveTplCheck !== preserveChk) {
            refs.preserveTplCheck.checked = state.preserveTemplate;
          }
          syncPrompt(true);
        },
      });
      if (host === refs.createTemplateBanner) refs.preserveTplCheck = preserveChk;
      host.appendChild(
        el(
          'div',
          { className: 'studio-template-active' },
          el(
            'div',
            { className: 'studio-label-row' },
            el('strong', { className: 'studio-heading-icon' }, icon('target', 13), el('span', { textContent: `Active Template: ${tpl.title || tpl.originalCategory}` })),
            el(
              'button',
              {
                type: 'button',
                className: 'btn-text-micro',
                onClick: () => {
                  state.baseTemplate = null;
                  state.variables = [];
                  state.preserveTemplate = true;
                  renderTemplateBanner();
                  renderVariablesPanel();
                  syncPrompt(true);
                  toast('Cleared active template — switched to clean studio mode', 'info');
                },
              },
              '✕ Clear',
            ),
          ),
          el(
            'div',
            { className: 'studio-meta-chips' },
            tpl.originalCategory && el('span', { className: 'studio-chip accent', textContent: tpl.originalCategory }),
            tpl.originalStyle && el('span', { className: 'studio-chip', textContent: tpl.originalStyle }),
            tpl.originalModel && el('span', { className: 'studio-chip', textContent: tpl.originalModel }),
          ),
          el('label', { className: 'toggle-row' }, preserveChk, el('span', { textContent: 'Preserve original variety & structure (uncheck for clean rewrite)' })),
        ),
      );
    }
  }

  function renderVariablesPanel() {
    for (const card of [refs.createVarsCard, refs.subjectVarsCard]) {
      if (!card) continue;
      clearNode(card);
      if (!Array.isArray(state.variables) || !state.variables.length) {
        card.classList.add('hidden');
        continue;
      }
      card.classList.remove('hidden');
      card.appendChild(el('h4', { className: 'studio-heading-icon' }, icon('variables', 13), el('span', { textContent: 'Template Variables (Fill to Customize)' })));
      for (const v of state.variables) {
        const inp = el('input', {
          type: 'text',
          className: 'studio-input',
          value: v.value || '',
          placeholder: v.defaultValue || v.label,
          onInput: () => {
            v.value = inp.value;
            // Sync sibling inputs across Create/Subject tabs
            document.querySelectorAll(`[data-studio-var="${CSS.escape(v.token)}"]`).forEach(other => {
              if (other !== inp) other.value = inp.value;
            });
            syncPrompt(true);
          },
        });
        inp.dataset.studioVar = v.token;
        card.appendChild(
          el('div', { className: 'studio-field' }, el('label', { textContent: v.label }), inp),
        );
      }
    }
  }

  function renderOutputViewport() {
    const host = refs.outputHost;
    if (!host) return;
    clearNode(host);
    const item = state.latestRender;
    if (!item) {
      host.appendChild(
        el(
          'div',
          { className: 'studio-empty-state' },
          el('div', { className: 'studio-empty-icon' }, icon('wand', 30)),
          el('h3', { textContent: 'Ready to Create' }),
          el('p', {
            textContent:
              'Compose your 3D stage on the left, refine your prompt on the right, and click Generate to render here.',
          }),
          el(
            'button',
            { type: 'button', className: 'btn-primary-sm', onClick: handleGenerateClick },
            icon('generate', 13),
            el('span', { textContent: 'Generate Now' }),
          ),
        ),
      );
      return;
    }

    let mediaNode;
    if (item.kind === 'video') {
      mediaNode = el('video', {
        src: item.url,
        controls: true,
        autoplay: true,
        loop: true,
        className: 'studio-render-media',
      });
    } else if (item.kind === 'audio') {
      mediaNode = el(
        'div',
        { className: 'studio-audio-stage' },
        el('div', { className: 'studio-audio-orb' }, icon('audio', 30)),
        el('audio', { src: item.url, controls: true, className: 'studio-audio-player' }),
      );
    } else {
      mediaNode = el('img', {
        src: item.url,
        alt: item.prompt || 'Generated output',
        className: 'studio-render-media',
        onClick: () => {
          if (typeof window.openImageLightbox === 'function') {
            window.openImageLightbox(item.url, item.model || 'Studio Render');
          }
        },
      });
    }

    const actions = el(
      'div',
      { className: 'studio-output-actions' },
      item.kind === 'image' &&
        el(
          'button',
          {
            type: 'button',
            className: 'btn-secondary-sm',
            onClick: () => {
              state.compareLeft = stageInstance ? stageInstance.captureSnapshot() : state.compareLeft;
              state.compareRight = item.url;
              switchViewportTab('compare');
            },
          },
          icon('compare', 13),
          el('span', { textContent: 'Compare vs 3D Stage' }),
        ),
      item.seed &&
        item.seed !== -1 &&
        el(
          'button',
          {
            type: 'button',
            className: 'btn-secondary-sm',
            onClick: () => {
              state.seed = item.seed;
              if (refs.seedInput) refs.seedInput.value = String(item.seed);
              toast(`Locked seed ${item.seed}`, 'success');
            },
          },
          icon('seed', 13),
          el('span', { textContent: `Lock Seed (${item.seed})` }),
        ),
      el(
        'button',
        {
          type: 'button',
          className: 'btn-secondary-sm',
          onClick: () => {
            const inp = document.getElementById('composerInput');
            if (inp) {
              const refPath = item.file || item.url;
              inp.value = `${inp.value ? inp.value + '\n' : ''}Generated media asset: ${refPath}\nPrompt: ${item.prompt}`;
              inp.dispatchEvent(new Event('input', { bubbles: true }));
              if (typeof window.activateTab === 'function') window.activateTab('chat');
              toast('Sent asset reference to Agent Chat', 'success');
            }
          },
        },
        icon('send', 13),
        el('span', { textContent: 'Send to Chat' }),
      ),
      el(
        'button',
        {
          type: 'button',
          className: 'btn-primary-sm',
          onClick: () => downloadUrl(item.url, `studio-${item.id}.${item.kind === 'video' ? 'mp4' : item.kind === 'audio' ? 'mp3' : 'png'}`),
        },
        icon('download', 13),
        el('span', { textContent: 'Download' }),
      ),
    );

    host.appendChild(
      el(
        'div',
        { className: 'studio-output-card' },
        el('div', { className: 'studio-output-stage' }, mediaNode),
        el(
          'div',
          { className: 'studio-output-meta' },
          el(
            'div',
            { className: 'studio-meta-chips' },
            el('span', { className: 'studio-chip accent', textContent: `${item.provider || 'auto'}` }),
            item.model && el('span', { className: 'studio-chip', textContent: item.model }),
            item.width && item.height && el('span', { className: 'studio-chip', textContent: `${item.width}×${item.height}` }),
            item.latencyMs && el('span', { className: 'studio-chip', textContent: `${(item.latencyMs / 1000).toFixed(1)}s` }),
          ),
          el('p', { className: 'studio-output-prompt', textContent: item.prompt }),
          actions,
        ),
      ),
    );
  }

  function renderCompareViewport() {
    const host = refs.compareHost;
    if (!host) return;
    clearNode(host);

    const imageChoices = [];
    if (stageInstance) {
      imageChoices.push({ label: 'Current 3D Stage Snapshot (3D)', url: '__STAGE__' });
    }
    for (const r of state.sessionRenders) {
      if (r.kind === 'image') imageChoices.push({ label: `Session: ${r.model || r.provider} (${(r.prompt || '').slice(0, 28)})`, url: r.url });
    }
    for (const d of state.diskItems) {
      if (d.type === 'image') imageChoices.push({ label: `Library: ${d.name}`, url: d.url });
    }

    const resolveChoice = val => {
      if (val === '__STAGE__' && stageInstance) return stageInstance.captureSnapshot();
      return val || '';
    };

    const leftSrc = state.compareLeft || (stageInstance ? stageInstance.captureSnapshot() : '');
    const rightSrc = state.compareRight || state.sessionRenders.find(r => r.kind === 'image')?.url || '';

    const leftSelect = el('select', {
      'aria-label': 'Compare Left Image',
      className: 'studio-input',
      onChange: () => {
        state.compareLeft = resolveChoice(leftSelect.value);
        renderCompareViewport();
      },
    });
    const rightSelect = el('select', {
      'aria-label': 'Compare Right Image',
      className: 'studio-input',
      onChange: () => {
        state.compareRight = resolveChoice(rightSelect.value);
        renderCompareViewport();
      },
    });

    leftSelect.appendChild(el('option', { value: '', textContent: '-- Select Left Source --' }));
    rightSelect.appendChild(el('option', { value: '', textContent: '-- Select Right Source --' }));
    for (const c of imageChoices) {
      const oL = el('option', { value: c.url, textContent: c.label });
      if (c.url === leftSrc) oL.selected = true;
      leftSelect.appendChild(oL);

      const oR = el('option', { value: c.url, textContent: c.label });
      if (c.url === rightSrc) oR.selected = true;
      rightSelect.appendChild(oR);
    }

    const controls = el(
      'div',
      { className: 'studio-compare-bar' },
      el('div', { className: 'studio-compare-pick' }, el('span', { textContent: 'A (Before):' }), leftSelect),
      el(
        'button',
        {
          type: 'button',
          className: 'btn-secondary-sm',
          onClick: () => {
            if (stageInstance) {
              state.compareLeft = stageInstance.captureSnapshot();
              renderCompareViewport();
            }
          },
        },
        icon('eye', 13),
        el('span', { textContent: 'Snap 3D to A' }),
      ),
      el('div', { className: 'studio-compare-pick' }, el('span', { textContent: 'B (After):' }), rightSelect),
    );

    if (!leftSrc || !rightSrc) {
      host.append(
        controls,
        el(
          'div',
          { className: 'studio-empty-state' },
          el('div', { className: 'studio-empty-icon' }, icon('compare', 34)),
          el('h3', { textContent: 'Interactive A/B Split Comparator' }),
          el('p', {
            textContent:
              'Select or generate an image to compare your 3D composition against the AI render, or compare two renders side by side.',
          }),
        ),
      );
      return;
    }

    const overlayLayer = el('div', {
      className: 'studio-compare-overlay',
      style: { clipPath: `inset(0 ${100 - state.compareSplit}% 0 0)` },
    });
    overlayLayer.appendChild(el('img', { src: leftSrc, alt: 'Before image', className: 'studio-compare-img' }));

    const divider = el('div', {
      className: 'studio-compare-divider',
      style: { left: `${state.compareSplit}%` },
    });

    const slider = el('input', {
      type: 'range',
      min: '0',
      max: '100',
      value: String(state.compareSplit),
      'aria-label': 'Split comparison position',
      className: 'studio-compare-range',
      onInput: () => {
        state.compareSplit = Number(slider.value);
        overlayLayer.style.clipPath = `inset(0 ${100 - state.compareSplit}% 0 0)`;
        divider.style.left = `${state.compareSplit}%`;
      },
    });

    const stageBox = el(
      'div',
      { className: 'studio-compare-stage' },
      el('img', { src: rightSrc, alt: 'After image', className: 'studio-compare-img' }),
      overlayLayer,
      divider,
      el('span', { className: 'studio-compare-tag left', textContent: 'A · Reference' }),
      el('span', { className: 'studio-compare-tag right', textContent: 'B · Render' }),
      slider,
    );

    host.append(controls, stageBox);
  }

  function renderBatchViewport() {
    const host = refs.batchHost;
    if (!host) return;
    clearNode(host);

    const header = el(
      'div',
      { className: 'studio-batch-header' },
      el(
        'div',
        {},
        el('strong', { textContent: `Batch Contact Sheet (${state.batchItems.length} variations)` }),
        state.batchRunning && el('span', { className: 'studio-chip accent', textContent: `${state.batchProgress}%` }),
      ),
      el(
        'button',
        { type: 'button', className: 'btn-primary-sm', onClick: openBatchModal },
        icon('add', 13),
        el('span', { textContent: 'New Batch Run' }),
      ),
    );

    const progressTrack = el(
      'div',
      { className: 'studio-progress-track' },
      el('div', { className: 'studio-progress-fill', style: { width: `${state.batchProgress}%` } }),
    );

    if (!state.batchItems.length) {
      host.append(
        header,
        el(
          'div',
          { className: 'studio-empty-state' },
          el('div', { className: 'studio-empty-icon' }, icon('projects', 34)),
          el('h3', { textContent: 'Batch Variation Matrix' }),
          el('p', {
            textContent:
              'Generate multi-variation prompt packs or render a full contact sheet varying lighting, camera angles, styles, and seeds.',
          }),
          el('button', { type: 'button', className: 'btn-primary-sm', onClick: openBatchModal }, 'Launch Batch Studio'),
        ),
      );
      return;
    }

    const grid = el('div', { className: 'studio-batch-grid' });
    for (const item of state.batchItems) {
      const card = el('div', { className: 'studio-batch-card' });
      if (item.render?.url) {
        const media =
          item.render.kind === 'video'
            ? el('video', { src: item.render.url, controls: true, className: 'studio-batch-thumb' })
            : el('img', {
                src: item.render.url,
                alt: `Variation ${item.index}`,
                className: 'studio-batch-thumb',
                onClick: () => {
                  state.latestRender = item.render;
                  switchViewportTab('output');
                },
              });
        card.appendChild(media);
      } else {
        card.appendChild(
          el(
            'div',
            { className: 'studio-batch-placeholder' },
            item.status === 'rendering'
              ? '⏳ Rendering…'
              : item.status === 'error'
                ? `❌ ${item.error || 'Failed'}`
                : `#${item.index} · ${item.style}`,
          ),
        );
      }
      card.appendChild(
        el(
          'div',
          { className: 'studio-batch-meta' },
          el('div', { className: 'studio-meta-chips' }, el('span', { className: 'studio-chip', textContent: item.style }), el('span', { className: 'studio-chip', textContent: item.lighting })),
          el('p', { className: 'studio-batch-prompt', textContent: item.prompt.slice(0, 120) }),
          el(
            'div',
            { className: 'studio-batch-actions' },
            el(
              'button',
              {
                type: 'button',
                className: 'btn-secondary-sm',
                onClick: () => {
                  state.autoSyncPrompt = false;
                  state.compiledPrompt = item.prompt;
                  if (refs.promptTextarea) refs.promptTextarea.value = item.prompt;
                  if (refs.autoSyncCheck) refs.autoSyncCheck.checked = false;
                  switchRightTab('prompt');
                  toast(`Loaded variation #${item.index} prompt`, 'info');
                },
              },
              'Use Prompt',
            ),
            !item.render &&
              el(
                'button',
                {
                  type: 'button',
                  className: 'btn-primary-sm',
                  onClick: async () => {
                    item.status = 'rendering';
                    renderBatchViewport();
                    try {
                      item.render = await runSingleGeneration({ prompt: item.prompt, seed: item.seed, style: item.style });
                      item.status = 'done';
                    } catch (err) {
                      item.status = 'error';
                      item.error = err.message;
                    }
                    renderBatchViewport();
                  },
                },
                'Render',
              ),
          ),
        ),
      );
      grid.appendChild(card);
    }

    host.append(header, progressTrack, grid);
  }

  function renderPromptHistoryList() {
    const list = refs.historyList;
    if (!list) return;
    clearNode(list);
    const items = refs.historyShowFavs?.checked ? state.favoritePrompts : state.promptHistory;
    if (!items.length) {
      list.appendChild(
        el('p', {
          className: 'empty-hint',
          textContent: refs.historyShowFavs?.checked ? 'No favorite prompts yet.' : 'Saved & generated prompts appear here.',
        }),
      );
      return;
    }
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      const card = el(
        'div',
        { className: 'studio-history-card' },
        el(
          'div',
          { className: 'studio-history-top' },
          el('span', { className: 'studio-chip', textContent: `${item.targetModel || 'auto'} · ${item.style || ''}` }),
          el('span', { className: 'studio-history-time', textContent: new Date(item.timestamp).toLocaleTimeString() }),
        ),
        el('p', { className: 'studio-history-text', textContent: item.content }),
        el(
          'div',
          { className: 'studio-history-actions' },
          el(
            'button',
            {
              type: 'button',
              className: 'btn-secondary-sm',
              onClick: () => {
                if (item.scene && stageInstance) stageInstance.loadState(item.scene);
                state.autoSyncPrompt = false;
                state.compiledPrompt = item.content;
                state.negativePrompt = item.negativePrompt || '';
                if (item.subject !== undefined) state.subject = item.subject;
                if (item.style) state.style = item.style;
                syncFormInputsFromState();
                toast('Restored prompt & scene settings', 'success');
              },
            },
            'Load',
          ),
          !refs.historyShowFavs?.checked &&
            el(
              'button',
              {
                type: 'button',
                className: 'btn-secondary-sm',
                onClick: () => {
                  state.favoritePrompts.unshift(item);
                  persistLocal();
                  toast('Added to favorites', 'success');
                },
              },
              '★',
            ),
          el(
            'button',
            {
              type: 'button',
              className: 'btn-secondary-sm',
              onClick: () => {
                items.splice(i, 1);
                persistLocal();
                renderPromptHistoryList();
              },
            },
            icon('trash', 13),
          ),
        ),
      );
      list.appendChild(card);
    }
  }

  function renderGalleryView() {
    const pane = refs.viewPanes.gallery;
    if (!pane) return;
    clearNode(pane);

    // Combine session renders + disk library (deduped by url)
    const map = new Map();
    for (const r of state.sessionRenders) {
      if (r.url) map.set(r.url, { ...r, name: r.file || r.prompt?.slice(0, 40) || 'Session Render', type: r.kind || 'image', mtime: new Date(r.timestamp).getTime(), size: 0 });
    }
    for (const d of state.diskItems) {
      if (!map.has(d.url)) map.set(d.url, d);
    }
    const allItems = Array.from(map.values());
    const providers = [...new Set(allItems.map(x => x.provider).filter(Boolean))].sort();

    const filtered = allItems
      .filter(it => {
        if (state.galleryFilterType !== 'all' && it.type !== state.galleryFilterType) return false;
        if (state.galleryFilterProvider !== 'all' && it.provider !== state.galleryFilterProvider) return false;
        if (state.gallerySearch) {
          const q = state.gallerySearch.toLowerCase();
          const hay = `${it.name || ''} ${it.prompt || ''} ${it.provider || ''} ${it.model || ''}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => {
        if (state.gallerySort === 'oldest') return (a.mtime || 0) - (b.mtime || 0);
        if (state.gallerySort === 'name') return String(a.name).localeCompare(String(b.name));
        if (state.gallerySort === 'size') return (b.size || 0) - (a.size || 0);
        return (b.mtime || 0) - (a.mtime || 0);
      });

    const searchInp = el('input', {
      type: 'search',
      placeholder: 'Search renders, prompts, providers…',
      value: state.gallerySearch,
      'aria-label': 'Search studio gallery',
      className: 'studio-input',
      onInput: () => {
        state.gallerySearch = searchInp.value;
        renderGalleryView();
      },
    });

    const typeSel = el(
      'select',
      {
        'aria-label': 'Filter by media type',
        className: 'studio-input',
        onChange: () => {
          state.galleryFilterType = typeSel.value;
          renderGalleryView();
        },
      },
      el('option', { value: 'all', textContent: 'All Media' }),
      el('option', { value: 'image', textContent: 'Images' }),
      el('option', { value: 'video', textContent: 'Videos' }),
      el('option', { value: 'audio', textContent: 'Audio' }),
    );
    typeSel.value = state.galleryFilterType;

    const provSel = el(
      'select',
      {
        'aria-label': 'Filter by provider',
        className: 'studio-input',
        onChange: () => {
          state.galleryFilterProvider = provSel.value;
          renderGalleryView();
        },
      },
      el('option', { value: 'all', textContent: 'All Providers' }),
      ...providers.map(p => el('option', { value: p, textContent: p })),
    );
    provSel.value = state.galleryFilterProvider;

    const toolbar = el(
      'div',
      { className: 'studio-subview-toolbar' },
      searchInp,
      typeSel,
      provSel,
      el('span', { className: 'studio-chip accent', textContent: `${filtered.length} assets` }),
      el(
        'button',
        {
          type: 'button',
          className: 'btn-secondary-sm',
          onClick: () => refreshDiskLibrary().then(renderGalleryView),
        },
        icon('refresh', 13),
        el('span', { textContent: 'Refresh' }),
      ),
      el(
        'button',
        {
          type: 'button',
          className: 'btn-secondary-sm',
          onClick: () => {
            if (!allItems.length) {
              toast('No gallery assets to export', 'warning');
              return;
            }
            downloadBlob(
              JSON.stringify({ exported: new Date().toISOString(), count: allItems.length, items: allItems }, null, 2),
              `studio-gallery-${Date.now()}.json`,
              'application/json',
            );
            toast(`Exported ${allItems.length} gallery entries`, 'success');
          },
        },
        icon('download', 13),
        el('span', { textContent: 'Export JSON' }),
      ),
    );

    const grid = el('div', { className: 'studio-gallery-grid' });
    if (!filtered.length) {
      grid.appendChild(
        el(
          'div',
          { className: 'studio-empty-state', style: { gridColumn: '1 / -1' } },
          el('div', { className: 'studio-empty-icon' }, icon('gallery', 34)),
          el('h3', { textContent: 'No Matching Media Assets' }),
          el('p', { textContent: 'Generate images, videos, or audio in the Studio tab to populate your gallery.' }),
        ),
      );
    } else {
      for (const item of filtered) {
        const media =
          item.type === 'video'
            ? el('video', { src: item.url, controls: true, preload: 'metadata', className: 'studio-gallery-thumb' })
            : item.type === 'audio'
              ? el('div', { className: 'studio-gallery-audio' }, el('span', { className: 'studio-gallery-audio-icon' }, icon('audio', 18)), el('audio', { src: item.url, controls: true }))
              : el('img', {
                  src: item.url,
                  alt: item.name || 'Media asset',
                  loading: 'lazy',
                  className: 'studio-gallery-thumb',
                  onClick: () => {
                    if (typeof window.openImageLightbox === 'function') {
                      window.openImageLightbox(item.url, item.name || 'Asset');
                    }
                  },
                });

        const card = el(
          'div',
          { className: 'studio-gallery-card' },
          media,
          el(
            'div',
            { className: 'studio-gallery-body' },
            el('div', { className: 'studio-gallery-title', textContent: item.name || 'Render' }),
            el(
              'div',
              { className: 'studio-meta-chips' },
              el('span', { className: 'studio-chip', textContent: item.type }),
              item.provider && el('span', { className: 'studio-chip accent', textContent: item.provider }),
            ),
            item.prompt && el('p', { className: 'studio-gallery-prompt', textContent: item.prompt.slice(0, 100) }),
            el(
              'div',
              { className: 'studio-gallery-actions' },
              item.type === 'image' &&
                el(
                  'button',
                  {
                    type: 'button',
                    className: 'btn-secondary-sm',
                    onClick: () => {
                      state.compareLeft = item.url;
                      switchView('studio');
                      switchViewportTab('compare');
                    },
                  },
                  'Set A',
                ),
              item.type === 'image' &&
                el(
                  'button',
                  {
                    type: 'button',
                    className: 'btn-secondary-sm',
                    onClick: () => {
                      state.compareRight = item.url;
                      switchView('studio');
                      switchViewportTab('compare');
                    },
                  },
                  'Set B',
                ),
              item.prompt &&
                el(
                  'button',
                  {
                    type: 'button',
                    className: 'btn-secondary-sm',
                    onClick: () => {
                      state.autoSyncPrompt = false;
                      state.compiledPrompt = item.prompt;
                      if (refs.promptTextarea) refs.promptTextarea.value = item.prompt;
                      if (refs.autoSyncCheck) refs.autoSyncCheck.checked = false;
                      switchView('studio');
                      switchRightTab('prompt');
                    },
                  },
                  'Reuse Prompt',
                ),
              el(
                'button',
                {
                  type: 'button',
                  className: 'btn-secondary-sm',
                  onClick: () => downloadUrl(item.url, item.name || 'asset'),
                },
                '⬇️',
              ),
              item.path &&
                el(
                  'button',
                  {
                    type: 'button',
                    className: 'btn-secondary-sm',
                    title: 'Delete from disk',
                    onClick: async () => {
                      const ok =
                        typeof window.showConfirm === 'function'
                          ? await window.showConfirm(`Delete "${item.name}" from disk?`, {
                              title: 'Delete Asset',
                              okText: 'Delete',
                              danger: true,
                            })
                          : true;
                      if (!ok) return;
                      await fetch(`/api/media/${encodeURIComponent(item.path)}`, { method: 'DELETE' });
                      await refreshDiskLibrary();
                      renderGalleryView();
                    },
                  },
                  icon('trash', 14),
                ),
            ),
          ),
        );
        grid.appendChild(card);
      }
    }

    pane.append(toolbar, grid);
  }

  function renderProjectsView() {
    const pane = refs.viewPanes.projects;
    if (!pane) return;
    clearNode(pane);

    const nameInp = el('input', { id: 'studioProjName', type: 'text', className: 'studio-input', placeholder: 'e.g. Cyberpunk Watch Campaign' });
    const clientInp = el('input', { id: 'studioProjClient', type: 'text', className: 'studio-input', placeholder: 'Client / Team (optional)' });
    const deadlineInp = el('input', { id: 'studioProjDeadline', type: 'date', className: 'studio-input' });
    const descInp = el('textarea', { id: 'studioProjDesc', rows: 2, className: 'studio-input', placeholder: 'Art direction notes…' });

    const createCard = el(
      'div',
      { className: 'studio-panel-card' },
      el('h3', { className: 'studio-heading-icon' }, icon('download', 14), el('span', { textContent: 'Save Current Studio Scene & Settings' })),
      el('div', { className: 'studio-form-row' }, el('div', { className: 'studio-field' }, el('label', { htmlFor: 'studioProjName', textContent: 'Project Name' }), nameInp), el('div', { className: 'studio-field' }, el('label', { htmlFor: 'studioProjClient', textContent: 'Client' }), clientInp)),
      el('div', { className: 'studio-form-row' }, el('div', { className: 'studio-field' }, el('label', { htmlFor: 'studioProjDeadline', textContent: 'Deadline' }), deadlineInp), el('div', { className: 'studio-field' }, el('label', { htmlFor: 'studioProjDesc', textContent: 'Notes' }), descInp)),
      el(
        'button',
        {
          type: 'button',
          className: 'btn-primary-sm',
          onClick: () =>
            saveCurrentProject({
              name: nameInp.value,
              client: clientInp.value,
              deadline: deadlineInp.value,
              description: descInp.value,
            }),
        },
        'Save Studio Project',
      ),
    );

    // Export Suite Card
    const fmtSel = el(
      'select',
      { id: 'studioExportFmt', className: 'studio-input' },
      el('option', { value: 'json', textContent: 'Complete Studio Bundle (JSON)' }),
      el('option', { value: 'txt', textContent: 'Prompt Collection (TXT)' }),
      el('option', { value: 'csv', textContent: 'Telemetry & Prompts (CSV)' }),
      el('option', { value: 'html', textContent: 'Client Lookbook / Print-PDF (HTML)' }),
    );
    const fileInp = el('input', { id: 'studioExportName', type: 'text', className: 'studio-input', value: 'media-studio-export' });
    const expSceneChk = el('input', { id: 'studioExpSceneChk', type: 'checkbox', checked: true });
    const expHistChk = el('input', { id: 'studioExpHistChk', type: 'checkbox', checked: true });
    const expStatsChk = el('input', { id: 'studioExpStatsChk', type: 'checkbox', checked: true });

    const exportCard = el(
      'div',
      { className: 'studio-panel-card' },
      el('h3', { className: 'studio-heading-icon' }, icon('download', 14), el('span', { textContent: 'Advanced Export Suite' })),
      el('div', { className: 'studio-form-row' }, el('div', { className: 'studio-field' }, el('label', { htmlFor: 'studioExportFmt', textContent: 'Export Format' }), fmtSel), el('div', { className: 'studio-field' }, el('label', { htmlFor: 'studioExportName', textContent: 'Filename' }), fileInp)),
      el(
        'div',
        { className: 'studio-check-grid' },
        el('label', {}, expSceneChk, el('span', { textContent: 'Include 3D Scene' })),
        el('label', {}, expHistChk, el('span', { textContent: 'Include Prompt History' })),
        el('label', {}, expStatsChk, el('span', { textContent: 'Include Analytics' })),
      ),
      el(
        'button',
        {
          type: 'button',
          className: 'btn-secondary-sm',
          onClick: () => {
            const fmt = fmtSel.value;
            const base = fileInp.value.trim() || 'media-studio-export';
            if (fmt === 'json') {
              const bundle = { exported: new Date().toISOString(), renders: state.sessionRenders };
              if (expSceneChk.checked && stageInstance) bundle.scene = stageInstance.getState();
              if (expHistChk.checked) {
                bundle.promptHistory = state.promptHistory;
                bundle.favoritePrompts = state.favoritePrompts;
              }
              if (expStatsChk.checked) bundle.analytics = state.stats;
              downloadBlob(JSON.stringify(bundle, null, 2), `${base}.json`, 'application/json');
            } else if (fmt === 'txt') {
              downloadBlob(buildPromptCollectionText(expHistChk.checked ? state.promptHistory : [], expHistChk.checked ? state.favoritePrompts : []), `${base}.txt`, 'text/plain');
            } else if (fmt === 'csv') {
              downloadBlob(buildTelemetryCsv(expHistChk.checked ? state.promptHistory : []), `${base}.csv`, 'text/csv');
            } else if (fmt === 'html') {
              downloadBlob(buildLookbookHtml(nameInp.value || 'Media Studio Lookbook', expHistChk.checked ? state.promptHistory : [], state.sessionRenders), `${base}-lookbook.html`, 'text/html');
            }
            toast(`Exported ${base}.${fmt}`, 'success');
          },
        },
        icon('download', 13),
        el('span', { textContent: 'Download Export' }),
      ),
    );

    const listGrid = el('div', { className: 'studio-projects-grid' });
    if (!state.projects.length) {
      listGrid.appendChild(el('p', { className: 'empty-hint', textContent: 'No saved studio projects yet.' }));
    } else {
      for (const proj of state.projects) {
        const card = el(
          'div',
          { className: 'studio-project-card' },
          proj.thumbnail && el('img', { src: proj.thumbnail, alt: proj.name, className: 'studio-project-thumb' }),
          el(
            'div',
            { className: 'studio-project-body' },
            el('h4', { textContent: proj.name }),
            proj.client && el('div', { className: 'studio-project-meta', textContent: `Client: ${proj.client}` }),
            el('div', { className: 'studio-project-meta', textContent: new Date(proj.createdAt || proj.updatedAt || Date.now()).toLocaleString() }),
            proj.description && el('p', { className: 'studio-project-desc', textContent: proj.description }),
            el(
              'div',
              { className: 'studio-gallery-actions' },
              el('button', { type: 'button', className: 'btn-primary-sm', onClick: () => loadProjectIntoStudio(proj) }, 'Open'),
              el('button', { type: 'button', className: 'btn-secondary-sm', onClick: () => downloadBlob(JSON.stringify(proj, null, 2), `${proj.name.toLowerCase().replace(/\s+/g, '-')}.json`) }, 'JSON'),
              el(
                'button',
                {
                  type: 'button',
                  className: 'btn-secondary-sm',
                  onClick: async () => {
                    state.projects = state.projects.filter(p => p.id !== proj.id);
                    persistLocal();
                    await fetch(`/api/studio/projects/${encodeURIComponent(proj.id)}`, { method: 'DELETE' }).catch(() => {});
                    renderProjectsView();
                  },
                },
                icon('trash', 13),
              ),
            ),
          ),
        );
        listGrid.appendChild(card);
      }
    }

    pane.append(el('div', { className: 'studio-projects-top' }, createCard, exportCard), listGrid);
  }

  function renderAnalyticsView() {
    const pane = refs.viewPanes.analytics;
    if (!pane) return;
    clearNode(pane);

    const diskImages = state.diskItems.filter(i => i.type === 'image').length;
    const diskVideos = state.diskItems.filter(i => i.type === 'video').length;
    const diskAudio = state.diskItems.filter(i => i.type === 'audio').length;
    const totalDisk = state.diskItems.length;
    const avgLat = state.stats.totalSuccess > 0 ? `${(state.stats.totalLatencyMs / state.stats.totalSuccess / 1000).toFixed(1)}s` : '—';
    const successRate = state.stats.totalAttempts > 0 ? `${Math.round((state.stats.totalSuccess / state.stats.totalAttempts) * 100)}%` : '100%';

    const kpis = [
      { label: 'Total Assets on Disk', val: String(totalDisk), sub: `${diskImages} img · ${diskVideos} vid · ${diskAudio} aud` },
      { label: 'Session Renders', val: String(state.sessionRenders.length), sub: `${state.stats.totalSuccess} succeeded` },
      { label: 'Success Rate', val: successRate, sub: `${state.stats.totalAttempts} total runs` },
      { label: 'Avg Render Latency', val: avgLat, sub: 'End-to-end generation' },
      { label: 'Prompt Library', val: String(state.promptHistory.length), sub: `${state.favoritePrompts.length} starred favorites` },
    ];

    const kpiRow = el(
      'div',
      { className: 'studio-kpi-grid' },
      ...kpis.map(k =>
        el(
          'div',
          { className: 'studio-kpi-card' },
          el('div', { className: 'studio-kpi-label', textContent: k.label }),
          el('div', { className: 'studio-kpi-val', textContent: k.val }),
          el('div', { className: 'studio-kpi-sub', textContent: k.sub }),
        ),
      ),
    );

    const buildBarChartCard = (title, entries) => {
      const card = el('div', { className: 'studio-panel-card' }, el('h3', { textContent: title }));
      if (!entries.length) {
        card.appendChild(el('p', { className: 'empty-hint', textContent: 'Generate media to populate distribution telemetry.' }));
        return card;
      }
      const max = Math.max(1, ...entries.map(e => e[1]));
      const svgNode = svgEl('svg', { viewBox: `0 0 360 ${entries.length * 32 + 12}`, className: 'studio-chart-svg' });
      entries.forEach(([label, count], idx) => {
        const y = idx * 32 + 8;
        const barW = Math.max(8, Math.round((count / max) * 200));
        svgNode.appendChild(svgEl('text', { x: 4, y: y + 15, class: 'studio-chart-label' }, label.slice(0, 18)));
        svgNode.appendChild(svgEl('rect', { x: 120, y: y + 3, width: barW, height: 16, rx: 4, class: 'studio-chart-bar' }));
        svgNode.appendChild(svgEl('text', { x: 126 + barW, y: y + 15, class: 'studio-chart-val' }, String(count)));
      });
      card.appendChild(svgNode);
      return card;
    };

    const provEntries = Object.entries(state.stats.byProvider || {}).sort((a, b) => b[1] - a[1]).slice(0, 6);
    const styleEntries = Object.entries(state.stats.byStyle || {}).sort((a, b) => b[1] - a[1]).slice(0, 6);
    const diskProvMap = {};
    for (const d of state.diskItems) {
      const k = d.provider || 'Other';
      diskProvMap[k] = (diskProvMap[k] || 0) + 1;
    }
    const diskProvEntries = Object.entries(diskProvMap).sort((a, b) => b[1] - a[1]).slice(0, 6);

    pane.append(
      kpiRow,
      el(
        'div',
        { className: 'studio-charts-grid' },
        buildBarChartCard('Disk Library by Provider', diskProvEntries),
        buildBarChartCard('Session Renders by Provider', provEntries),
        buildBarChartCard('Art Styles Used', styleEntries),
      ),
    );
  }

  function openBatchModal() {
    const existing = document.getElementById('studioBatchOverlay');
    if (existing) existing.remove();

    const countInp = el('input', { id: 'studioBatchCount', type: 'range', min: '2', max: '8', value: '4' });
    const countLabel = el('span', { className: 'studio-chip accent', textContent: '4' });
    countInp.addEventListener('input', () => {
      countLabel.textContent = countInp.value;
    });

    const varyLight = el('input', { id: 'batchVaryLight', type: 'checkbox', checked: true });
    const varyAngle = el('input', { id: 'batchVaryAngle', type: 'checkbox', checked: true });
    const varyStyle = el('input', { id: 'batchVaryStyle', type: 'checkbox', checked: true });
    const varyComp = el('input', { id: 'batchVaryComp', type: 'checkbox', checked: false });
    const renderMediaCheck = el('input', { id: 'batchRenderMedia', type: 'checkbox', checked: true });

    const close = () => overlay.remove();
    const overlay = el(
      'div',
      { id: 'studioBatchOverlay', className: 'modal-overlay', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Batch Variation Studio' },
      el(
        'div',
        { className: 'modal-card', style: { maxWidth: '460px' } },
        el(
          'div',
          { className: 'modal-header' },
          el('h3', { className: 'studio-heading-icon' }, icon('projects', 14), el('span', { textContent: 'Batch Variation Studio' })),
          el('button', { type: 'button', className: 'close-modal', ariaLabel: 'Close', onClick: close }, '×'),
        ),
        el(
          'div',
          { className: 'modal-body' },
          el('div', { className: 'studio-field' }, el('div', { className: 'studio-label-row' }, el('label', { htmlFor: 'studioBatchCount', textContent: 'Variations Count' }), countLabel), countInp),
          el(
            'div',
            { className: 'studio-check-grid' },
            el('label', {}, varyLight, el('span', { textContent: 'Vary Lighting' })),
            el('label', {}, varyAngle, el('span', { textContent: 'Vary Camera Angle' })),
            el('label', {}, varyStyle, el('span', { textContent: 'Vary Art Style' })),
            el('label', {}, varyComp, el('span', { textContent: 'Vary Composition' })),
          ),
          el('label', { className: 'toggle-row', style: { marginTop: '12px' } }, renderMediaCheck, el('span', { textContent: 'Render media assets immediately (uncheck for prompt pack only)' })),
        ),
        el(
          'div',
          { className: 'modal-footer' },
          el('button', { type: 'button', className: 'btn-secondary', onClick: close }, 'Cancel'),
          el(
            'button',
            {
              type: 'button',
              className: 'btn-primary',
              onClick: () => {
                const n = Number(countInp.value) || 4;
                const opts = {
                  varyLighting: varyLight.checked,
                  varyAngle: varyAngle.checked,
                  varyStyle: varyStyle.checked,
                  varyComposition: varyComp.checked,
                };
                const doRender = renderMediaCheck.checked;
                close();
                handleBatchGenerate(n, opts, doRender);
              },
            },
            icon('projects', 13),
            el('span', { textContent: 'Start Batch' }),
          ),
        ),
      ),
    );
    document.body.appendChild(overlay);
  }

  // ── BUILD TOP HEADER ───────────────────────────────────────────────
  refs.viewBtns = {};
  const viewDefs = [
    { id: 'studio', label: 'Studio', icon: 'studio' },
    { id: 'prompts', label: 'Prompt Library (14.6k)', icon: 'library' },
    { id: 'gallery', label: 'Gallery & Library', icon: 'gallery' },
    { id: 'projects', label: 'Projects & Export', icon: 'projects' },
    { id: 'analytics', label: 'Analytics', icon: 'analytics' },
  ];
  const viewTabBar = el(
    'div',
    { className: 'studio-view-tabs', role: 'tablist', 'aria-label': 'Media Studio Views' },
    ...viewDefs.map(v => {
      const b = el(
        'button',
        {
          type: 'button',
          className: `studio-view-tab${v.id === state.activeView ? ' active' : ''}`,
          role: 'tab',
          'aria-selected': v.id === state.activeView ? 'true' : 'false',
          onClick: () => switchView(v.id),
        },
        icon(v.icon, 13),
        el('span', { textContent: v.label }),
      );
      refs.viewBtns[v.id] = b;
      return b;
    }),
  );

  refs.topRefineBtn = el('button', { type: 'button', className: 'btn-secondary-sm', onClick: handleRefineWithAI }, icon('wand', 13), el('span', { textContent: 'AI Refine' }));
  refs.topGenerateBtn = el('button', { type: 'button', className: 'btn-primary-sm', onClick: handleGenerateClick }, icon('generate', 13), el('span', { textContent: 'Generate' }));

  const topHeader = el(
    'header',
    { className: 'studio-topbar' },
    el(
      'div',
      { className: 'studio-brand' },
      el('span', { className: 'studio-brand-badge' }, icon('studio', 14), el('span', { textContent: 'Media Studio' })),
      viewTabBar,
    ),
    el(
      'div',
      { className: 'studio-top-actions' },
      el(
        'button',
        {
          type: 'button',
          className: 'btn-secondary-sm',
          title: 'Capture 3D Stage Snapshot as PNG',
          onClick: () => {
            if (!stageInstance) return;
            const url = stageInstance.captureSnapshot();
            state.compareLeft = url;
            downloadUrl(url, `stage-snapshot-${Date.now()}.png`);
            toast('Captured 3D Stage Snapshot', 'success');
          },
        },
        icon('eye', 13),
        el('span', { textContent: 'Snapshot' }),
      ),
      refs.topRefineBtn,
      refs.topGenerateBtn,
      el(
        'button',
        {
          type: 'button',
          className: 'btn-secondary-sm',
          onClick: () => switchView('projects'),
        },
        icon('projects', 13),
        el('span', { textContent: 'Projects' }),
      ),
    ),
  );

  // ── BUILD LEFT DOCK (3D SCENE & RIGGING) ───────────────────────────
  refs.leftBtns = {};
  refs.leftPanes = {};
  const leftTabDefs = [
    { id: 'scene', label: 'Scene' },
    { id: 'objects', label: 'Objects' },
    { id: 'camera', label: 'Camera' },
    { id: 'materials', label: 'Material' },
    { id: 'lighting', label: 'Light' },
  ];
  const leftNav = el(
    'div',
    { className: 'studio-dock-tabs' },
    ...leftTabDefs.map(t => {
      const b = el(
        'button',
        {
          type: 'button',
          className: `studio-dock-tab${t.id === state.leftTab ? ' active' : ''}`,
          onClick: () => switchLeftTab(t.id),
        },
        t.label,
      );
      refs.leftBtns[t.id] = b;
      return b;
    }),
  );

  // Scene Pane
  const scenePresetSel = el(
    'select',
    { id: 'studioScenePresetSel', className: 'studio-input' },
    ...Object.entries(SCENE_PRESETS).map(([k, v]) => el('option', { value: k, textContent: v.label })),
  );
  scenePresetSel.value = state.scenePreset;
  const bgTypeSel = el(
    'select',
    {
      id: 'studioBgTypeSel',
      className: 'studio-input',
      onChange: () => stageInstance?.setEnvironment({ backgroundType: bgTypeSel.value }),
    },
    el('option', { value: 'studio', textContent: 'Studio Cyclorama' }),
    el('option', { value: 'gradient', textContent: 'Radial Gradient' }),
    el('option', { value: 'solid', textContent: 'Solid Color' }),
    el('option', { value: 'outdoor', textContent: 'Outdoor Sky' }),
  );
  refs.bgTypeSel = bgTypeSel;
  const bgColorInp = el('input', {
    id: 'studioBgColorInp',
    type: 'color',
    value: '#111522',
    className: 'studio-color-input',
    onInput: () => stageInstance?.setEnvironment({ bgColor: bgColorInp.value }),
  });
  refs.bgColorInp = bgColorInp;
  const showGroundChk = el('input', {
    id: 'studioShowGround',
    type: 'checkbox',
    checked: true,
    onChange: () => stageInstance?.setEnvironment({ showGround: showGroundChk.checked }),
  });
  const showGridChk = el('input', {
    id: 'studioShowGrid',
    type: 'checkbox',
    checked: true,
    onChange: () => stageInstance?.setEnvironment({ showGrid: showGridChk.checked }),
  });
  const showWireChk = el('input', {
    id: 'studioWireframe',
    type: 'checkbox',
    checked: false,
    onChange: () => stageInstance?.setEnvironment({ wireframe: showWireChk.checked }),
  });
  const showAxesChk = el('input', {
    id: 'studioShowAxes',
    type: 'checkbox',
    checked: true,
    onChange: () => stageInstance?.setEnvironment({ showAxes: showAxesChk.checked }),
  });
  const guideSel = el(
    'select',
    {
      id: 'studioGuideSel',
      className: 'studio-input',
      onChange: () => stageInstance?.setOverlay({ guide: guideSel.value }),
    },
    el('option', { value: 'rule-of-thirds', textContent: 'Rule of Thirds' }),
    el('option', { value: 'golden-ratio', textContent: 'Golden Ratio (Phi)' }),
    el('option', { value: 'crosshair', textContent: 'Center + Diagonals' }),
    el('option', { value: 'none', textContent: 'No Guide' }),
  );

  refs.leftPanes.scene = el(
    'div',
    { className: 'studio-dock-pane active' },
    el(
      'div',
      { className: 'studio-card' },
      el('h4', { textContent: 'Scene Presets' }),
      el('div', { className: 'studio-field' }, el('label', { htmlFor: 'studioScenePresetSel', textContent: 'Preset Setup' }), scenePresetSel),
      el(
        'button',
        {
          type: 'button',
          className: 'btn-primary-sm',
          style: { width: '100%' },
          onClick: () => {
            const key = scenePresetSel.value;
            const preset = SCENE_PRESETS[key];
            if (!preset || !stageInstance) return;
            state.scenePreset = key;
            state.lightingPreset = preset.lightingPreset;
            state.cameraAngle = preset.cameraAngle;
            state.style = preset.style;
            state.mood = preset.mood;
            state.environment = preset.environment;
            stageInstance.applyScenePreset(preset);
            const swatch = MATERIAL_SWATCHES[preset.materialSwatch];
            if (swatch) stageInstance.setMaterial(swatch);
            bgTypeSel.value = preset.backgroundType;
            bgColorInp.value = preset.bgColor;
            syncFormInputsFromState();
            syncPrompt(true);
            toast(`Applied "${preset.label}" 3D scene`, 'success');
          },
        },
        '▶ Apply 3D Scene Preset',
      ),
    ),
    el(
      'div',
      { className: 'studio-card' },
      el('h4', { textContent: 'Stage & Composition' }),
      el('div', { className: 'studio-field' }, el('label', { htmlFor: 'studioBgTypeSel', textContent: 'Backdrop' }), bgTypeSel),
      el('div', { className: 'studio-field' }, el('label', { htmlFor: 'studioBgColorInp', textContent: 'Stage Color' }), bgColorInp),
      el('div', { className: 'studio-field' }, el('label', { htmlFor: 'studioGuideSel', textContent: 'Composition Overlay' }), guideSel),
      el('label', { className: 'toggle-row' }, showGroundChk, el('span', { textContent: 'Ground Plane & Shadows' })),
      el('label', { className: 'toggle-row' }, showGridChk, el('span', { textContent: 'Reference Grid' })),
      el('label', { className: 'toggle-row' }, showAxesChk, el('span', { textContent: 'XYZ Axes Gizmo' })),
      el('label', { className: 'toggle-row' }, showWireChk, el('span', { textContent: 'Wireframe Mode' })),
      el(
        'button',
        {
          type: 'button',
          className: 'btn-secondary-sm',
          style: { width: '100%' },
          onClick: () => {
            stageInstance?.resetAll();
            showGroundChk.checked = true;
            showGridChk.checked = true;
            showAxesChk.checked = true;
            showWireChk.checked = false;
            bgTypeSel.value = 'studio';
            bgColorInp.value = '#111522';
            toast('3D Stage reset to defaults', 'info');
          },
        },
        '↺ Reset Entire Scene',
      ),
    ),
  );

  // Objects Pane
  refs.outlinerList = el('div', { className: 'studio-outliner' });
  refs.objTxName = el('div', { className: 'studio-sub-label', textContent: 'Selected: Hero Subject' });
  refs.objTxPosX = el('input', { id: 'studioObjPosX', type: 'number', step: '0.2', className: 'studio-input', 'aria-label': 'Object Position X' });
  refs.objTxPosY = el('input', { id: 'studioObjPosY', type: 'number', step: '0.2', className: 'studio-input', 'aria-label': 'Object Position Y' });
  refs.objTxPosZ = el('input', { id: 'studioObjPosZ', type: 'number', step: '0.2', className: 'studio-input', 'aria-label': 'Object Position Z' });
  refs.objTxScale = el('input', { id: 'studioObjScale', type: 'number', step: '0.1', min: '0.2', max: '6', className: 'studio-input' });
  refs.objTxRotY = el('input', { id: 'studioObjRotY', type: 'number', step: '15', className: 'studio-input' });

  const applyObjTx = () => {
    const sVal = Number(refs.objTxScale.value) || 1;
    const radY = ((Number(refs.objTxRotY.value) || 0) * Math.PI) / 180;
    stageInstance?.updateObject(null, {
      position: [Number(refs.objTxPosX.value) || 0, Number(refs.objTxPosY.value) || 0, Number(refs.objTxPosZ.value) || 0],
      scale: [sVal, sVal, sVal],
      rotation: [0, radY, 0],
    });
  };
  [refs.objTxPosX, refs.objTxPosY, refs.objTxPosZ, refs.objTxScale, refs.objTxRotY].forEach(i => i.addEventListener('change', applyObjTx));

  const shapes = [
    ['personality', 'Personality'],
    ['sphere', 'Sphere'],
    ['cube', 'Cube'],
    ['cylinder', 'Cylinder'],
    ['cone', 'Cone'],
    ['torus', 'Torus'],
    ['pyramid', 'Pyramid'],
    ['arch', 'Arch'],
    ['plane', 'Plane'],
  ];
  refs.leftPanes.objects = el(
    'div',
    { className: 'studio-dock-pane' },
    el(
      'div',
      { className: 'studio-card' },
      el('h4', { textContent: 'Add 3D Primitives' }),
      el(
        'div',
        { className: 'studio-shape-grid' },
        ...shapes.map(([t, label]) =>
          el(
            'button',
            {
              type: 'button',
              className: 'btn-secondary-sm',
              onClick: () => {
                stageInstance?.addObject(t);
                renderOutliner();
                syncSelectedObjectTransform();
              },
            },
            label,
          ),
        ),
      ),
      el(
        'div',
        { className: 'studio-btn-pair', style: { marginTop: '8px' } },
        el(
          'button',
          {
            type: 'button',
            className: 'btn-secondary-sm',
            onClick: () => {
              stageInstance?.duplicateSelected();
              renderOutliner();
              syncSelectedObjectTransform();
            },
          },
          '⧉ Duplicate',
        ),
        el(
          'button',
          {
            type: 'button',
            className: 'btn-secondary-sm',
            onClick: () => {
              stageInstance?.clearObjects();
              renderOutliner();
              syncSelectedObjectTransform();
            },
          },
          icon('trash', 13),
          el('span', { textContent: 'Reset' }),
        ),
      ),
    ),
    el('div', { className: 'studio-card' }, el('h4', { textContent: 'Scene Outliner' }), refs.outlinerList),
    el(
      'div',
      { className: 'studio-card' },
      el('h4', { textContent: 'Object Transform' }),
      refs.objTxName,
      el('div', { className: 'studio-field' }, el('span', { className: 'studio-sub-label', textContent: 'Position X / Y / Z' }), el('div', { className: 'studio-xyz-row' }, refs.objTxPosX, refs.objTxPosY, refs.objTxPosZ)),
      el('div', { className: 'studio-form-row' }, el('div', { className: 'studio-field' }, el('label', { htmlFor: 'studioObjScale', textContent: 'Uniform Scale' }), refs.objTxScale), el('div', { className: 'studio-field' }, el('label', { htmlFor: 'studioObjRotY', textContent: 'Yaw (deg)' }), refs.objTxRotY)),
    ),
  );

  // Camera Pane
  refs.camX = el('input', { id: 'studioCamX', type: 'number', step: '0.5', className: 'studio-input' });
  refs.camY = el('input', { id: 'studioCamY', type: 'number', step: '0.5', className: 'studio-input' });
  refs.camZ = el('input', { id: 'studioCamZ', type: 'number', step: '0.5', className: 'studio-input' });
  refs.tgtX = el('input', { id: 'studioTgtX', type: 'number', step: '0.5', className: 'studio-input' });
  refs.tgtY = el('input', { id: 'studioTgtY', type: 'number', step: '0.5', className: 'studio-input' });
  refs.tgtZ = el('input', { id: 'studioTgtZ', type: 'number', step: '0.5', className: 'studio-input' });
  const applyNumericCam = () => {
    stageInstance?.setCamera(
      [Number(refs.camX.value), Number(refs.camY.value), Number(refs.camZ.value)],
      [Number(refs.tgtX.value), Number(refs.tgtY.value), Number(refs.tgtZ.value)],
    );
  };
  [refs.camX, refs.camY, refs.camZ, refs.tgtX, refs.tgtY, refs.tgtZ].forEach(i => i.addEventListener('change', applyNumericCam));

  refs.focalBadge = el('span', { className: 'studio-chip accent', textContent: '50mm' });
  refs.focalInput = el('input', {
    id: 'studioFocalLen',
    type: 'range',
    min: '12',
    max: '200',
    value: '50',
    onInput: () => {
      const fl = Number(refs.focalInput.value);
      refs.focalBadge.textContent = `${fl}mm`;
      stageInstance?.setCamera(null, null, fl);
    },
  });

  refs.leftPanes.camera = el(
    'div',
    { className: 'studio-dock-pane' },
    el(
      'div',
      { className: 'studio-card' },
      el('h4', { textContent: 'Camera Angle Presets' }),
      el(
        'div',
        { className: 'studio-chip-grid' },
        ...Object.entries(CAMERA_ANGLES).map(([k, v]) =>
          el(
            'button',
            {
              type: 'button',
              className: 'studio-angle-chip',
              onClick: () => {
                state.cameraAngle = k;
                stageInstance?.applyCameraAngle(k);
                syncCameraInputs();
              },
            },
            v.label,
          ),
        ),
      ),
    ),
    el(
      'div',
      { className: 'studio-card' },
      el('h4', { textContent: 'Optics & Coordinates' }),
      el('div', { className: 'studio-field' }, el('div', { className: 'studio-label-row' }, el('label', { htmlFor: 'studioFocalLen', textContent: 'Focal Length (mm)' }), refs.focalBadge), refs.focalInput),
      el('div', { className: 'studio-field' }, el('span', { className: 'studio-sub-label', textContent: 'Camera XYZ' }), el('div', { className: 'studio-xyz-row' }, refs.camX, refs.camY, refs.camZ)),
      el('div', { className: 'studio-field' }, el('span', { className: 'studio-sub-label', textContent: 'Target XYZ' }), el('div', { className: 'studio-xyz-row' }, refs.tgtX, refs.tgtY, refs.tgtZ)),
      el('button', { type: 'button', className: 'btn-secondary-sm', style: { width: '100%' }, onClick: () => { stageInstance?.applyCameraAngle('three-quarter'); syncCameraInputs(); } }, '↺ Reset Camera'),
    ),
  );

  // Materials Pane
  refs.matColor = el('input', {
    id: 'studioMatColor',
    type: 'color',
    value: '#e2e8f0',
    className: 'studio-color-input',
    onInput: () => {
      state.materialTouched = true;
      stageInstance?.setMaterial({ color: refs.matColor.value });
    },
  });
  refs.matMetalBadge = el('span', { className: 'studio-chip', textContent: '0.75' });
  refs.matMetal = el('input', {
    id: 'studioMatMetal',
    type: 'range',
    min: '0',
    max: '1',
    step: '0.05',
    value: '0.75',
    onInput: () => {
      state.materialTouched = true;
      refs.matMetalBadge.textContent = Number(refs.matMetal.value).toFixed(2);
      stageInstance?.setMaterial({ metalness: Number(refs.matMetal.value) });
    },
  });
  refs.matRoughBadge = el('span', { className: 'studio-chip', textContent: '0.18' });
  refs.matRough = el('input', {
    id: 'studioMatRough',
    type: 'range',
    min: '0',
    max: '1',
    step: '0.05',
    value: '0.18',
    onInput: () => {
      state.materialTouched = true;
      refs.matRoughBadge.textContent = Number(refs.matRough.value).toFixed(2);
      stageInstance?.setMaterial({ roughness: Number(refs.matRough.value) });
    },
  });
  refs.matEmissive = el('input', {
    id: 'studioMatEmissive',
    type: 'checkbox',
    onChange: () => {
      state.materialTouched = true;
      stageInstance?.setMaterial({ emissive: refs.matEmissive.checked });
    },
  });
  refs.matEmissiveColor = el('input', {
    id: 'studioMatEmissiveColor',
    type: 'color',
    value: '#6366f1',
    className: 'studio-color-input',
    onInput: () => {
      state.materialTouched = true;
      stageInstance?.setMaterial({ emissiveColor: refs.matEmissiveColor.value });
    },
  });

  refs.leftPanes.materials = el(
    'div',
    { className: 'studio-dock-pane' },
    el(
      'div',
      { className: 'studio-card' },
      el('h4', { textContent: 'Material Swatches' }),
      el(
        'div',
        { className: 'studio-chip-grid' },
        ...Object.entries(MATERIAL_SWATCHES).map(([k, sw]) =>
          el(
            'button',
            {
              type: 'button',
              className: 'studio-angle-chip',
              onClick: () => {
                state.materialSwatch = k;
                state.materialTouched = true;
                stageInstance?.setMaterial(sw);
                syncMaterialInputs();
              },
            },
            el('span', { className: 'studio-swatch-dot', style: { background: sw.color } }),
            sw.label,
          ),
        ),
      ),
    ),
    el(
      'div',
      { className: 'studio-card' },
      el('h4', { textContent: 'PBR Surface Tuning' }),
      el('div', { className: 'studio-field' }, el('label', { htmlFor: 'studioMatColor', textContent: 'Albedo Color' }), refs.matColor),
      el('div', { className: 'studio-field' }, el('div', { className: 'studio-label-row' }, el('label', { htmlFor: 'studioMatMetal', textContent: 'Metalness' }), refs.matMetalBadge), refs.matMetal),
      el('div', { className: 'studio-field' }, el('div', { className: 'studio-label-row' }, el('label', { htmlFor: 'studioMatRough', textContent: 'Roughness' }), refs.matRoughBadge), refs.matRough),
      el('label', { className: 'toggle-row' }, refs.matEmissive, el('span', { textContent: 'Emissive Glow' })),
      el('div', { className: 'studio-field' }, el('label', { htmlFor: 'studioMatEmissiveColor', textContent: 'Emissive Tint' }), refs.matEmissiveColor),
    ),
  );

  // Lighting Pane
  const lightPresetSel = el(
    'select',
    {
      id: 'studioLightPresetSel',
      className: 'studio-input',
      onChange: () => {
        state.lightingPreset = lightPresetSel.value;
        stageInstance?.applyLightingPreset(lightPresetSel.value);
        syncLightingInputs();
      },
    },
    ...Object.entries(LIGHTING_PRESETS).map(([k, v]) => el('option', { value: k, textContent: v.label })),
  );
  refs.lightPresetSel = lightPresetSel;
  const makeLightRow = (id, label, min, max, step, onInput) => {
    const badge = el('span', { className: 'studio-chip', textContent: '1.00' });
    const range = el('input', { id, type: 'range', min: String(min), max: String(max), step: String(step) });
    range.addEventListener('input', () => {
      badge.textContent = Number(range.value).toFixed(2);
      onInput(Number(range.value));
    });
    const color = el('input', { type: 'color', className: 'studio-color-mini', 'aria-label': `${label} color` });
    return { badge, range, color, row: el('div', { className: 'studio-field' }, el('div', { className: 'studio-label-row' }, el('label', { htmlFor: id, textContent: label }), el('div', { style: { display: 'flex', gap: '6px', alignItems: 'center' } }, color, badge)), range) };
  };
  const keyRow = makeLightRow('studioKeyInt', 'Key Light', 0, 3, 0.05, v => stageInstance?.setLight('key', { intensity: v }));
  keyRow.color.addEventListener('input', () => stageInstance?.setLight('key', { color: keyRow.color.value }));
  refs.keyInt = keyRow.range;
  refs.keyBadge = keyRow.badge;
  refs.keyColor = keyRow.color;

  const fillRow = makeLightRow('studioFillInt', 'Fill Light', 0, 2, 0.05, v => stageInstance?.setLight('fill', { intensity: v }));
  fillRow.color.addEventListener('input', () => stageInstance?.setLight('fill', { color: fillRow.color.value }));
  refs.fillInt = fillRow.range;
  refs.fillBadge = fillRow.badge;
  refs.fillColor = fillRow.color;

  const backRow = makeLightRow('studioBackInt', 'Back / Rim Light', 0, 2.5, 0.05, v => stageInstance?.setLight('back', { intensity: v }));
  backRow.color.addEventListener('input', () => stageInstance?.setLight('back', { color: backRow.color.value }));
  refs.backInt = backRow.range;
  refs.backBadge = backRow.badge;
  refs.backColor = backRow.color;

  refs.ambBadge = el('span', { className: 'studio-chip', textContent: '0.35' });
  refs.ambInt = el('input', {
    id: 'studioAmbInt',
    type: 'range',
    min: '0',
    max: '1.2',
    step: '0.05',
    value: '0.35',
    onInput: () => {
      refs.ambBadge.textContent = Number(refs.ambInt.value).toFixed(2);
      stageInstance?.setLight('ambient', Number(refs.ambInt.value));
    },
  });

  refs.leftPanes.lighting = el(
    'div',
    { className: 'studio-dock-pane' },
    el(
      'div',
      { className: 'studio-card' },
      el('h4', { textContent: '3-Point Lighting Rig' }),
      el('p', { className: 'field-hint', textContent: 'Tip: Click & drag KEY / FILL / RIM nodes directly in the 3D Stage.' }),
      el('div', { className: 'studio-field' }, el('label', { htmlFor: 'studioLightPresetSel', textContent: 'Lighting Preset' }), lightPresetSel),
      keyRow.row,
      fillRow.row,
      backRow.row,
      el('div', { className: 'studio-field' }, el('div', { className: 'studio-label-row' }, el('label', { htmlFor: 'studioAmbInt', textContent: 'Ambient Fill' }), refs.ambBadge), refs.ambInt),
    ),
  );

  const leftDock = el(
    'aside',
    { className: 'studio-left-dock', 'aria-label': '3D Scene Controls' },
    leftNav,
    el('div', { className: 'studio-dock-scroll' }, ...Object.values(refs.leftPanes)),
  );

  // ── BUILD CENTER VIEWPORT ──────────────────────────────────────────
  refs.vpBtns = {};
  refs.vpPanes = {};
  const vpDefs = [
    { id: 'stage', label: '3D Stage', icon: 'stage' },
    { id: 'output', label: 'Render', icon: 'render' },
    { id: 'compare', label: 'A/B', icon: 'compare' },
    { id: 'batch', label: 'Batch', icon: 'projects' },
  ];
  const vpHeaderTabs = el(
    'div',
    { className: 'studio-vp-tabs' },
    ...vpDefs.map(v => {
      const b = el(
        'button',
        {
          type: 'button',
          className: `studio-vp-tab${v.id === state.viewportTab ? ' active' : ''}`,
          onClick: () => switchViewportTab(v.id),
        },
        icon(v.icon, 13),
        el('span', { textContent: v.label }),
      );
      refs.vpBtns[v.id] = b;
      return b;
    }),
  );

  const transformModeBtns = {};
  const setTMode = mode => {
    stageInstance?.setTransformMode(mode);
    for (const [m, b] of Object.entries(transformModeBtns)) b.classList.toggle('active', m === mode);
  };
  const vpToolbar = el(
    'div',
    { className: 'studio-vp-tools' },
    ...['orbit', 'move', 'scale', 'rotate'].map(m => {
      const b = el(
        'button',
        {
          type: 'button',
          className: `btn-key-pill${m === 'orbit' ? ' active' : ''}`,
          onClick: () => setTMode(m),
        },
        m.charAt(0).toUpperCase() + m.slice(1),
      );
      transformModeBtns[m] = b;
      return b;
    }),
    el(
      'button',
      {
        type: 'button',
        className: 'btn-key-pill',
        title: 'Toggle Wireframe',
        onClick: () => {
          showWireChk.checked = !showWireChk.checked;
          stageInstance?.setEnvironment({ wireframe: showWireChk.checked });
        },
      },
      'Wire',
    ),
    el(
      'button',
      {
        type: 'button',
        className: 'btn-key-pill',
        title: 'Toggle Grid',
        onClick: () => {
          showGridChk.checked = !showGridChk.checked;
          stageInstance?.setEnvironment({ showGrid: showGridChk.checked });
        },
      },
      'Grid',
    ),
    el(
      'button',
      {
        type: 'button',
        className: 'btn-key-pill',
        title: 'Reset 3D Scene',
        onClick: () => {
          stageInstance?.resetAll();
          showGroundChk.checked = true;
          showGridChk.checked = true;
          showAxesChk.checked = true;
          showWireChk.checked = false;
          bgTypeSel.value = 'studio';
          bgColorInp.value = '#111522';
        },
      },
      '↺',
    ),
  );

  const stageCanvas = el('canvas', { className: 'studio-stage-canvas', 'aria-label': 'Interactive 3D Scene Stage' });
  refs.hudTelemetry = el('div', { className: 'studio-stage-hud', textContent: '3D Stage Ready' });
  refs.vpPanes.stage = el('div', { className: 'studio-vp-pane active' }, stageCanvas, refs.hudTelemetry);

  refs.outputHost = el('div', { className: 'studio-vp-scroll' });
  refs.vpPanes.output = el('div', { className: 'studio-vp-pane' }, refs.outputHost);

  refs.compareHost = el('div', { className: 'studio-vp-scroll' });
  refs.vpPanes.compare = el('div', { className: 'studio-vp-pane' }, refs.compareHost);

  refs.batchHost = el('div', { className: 'studio-vp-scroll' });
  refs.vpPanes.batch = el('div', { className: 'studio-vp-pane' }, refs.batchHost);

  const centerViewport = el(
    'section',
    { className: 'studio-viewport', 'aria-label': 'Studio Viewport' },
    el('div', { className: 'studio-vp-header' }, vpHeaderTabs, vpToolbar),
    el('div', { className: 'studio-vp-main' }, ...Object.values(refs.vpPanes)),
  );

  // ── BUILD RIGHT DOCK (PROMPT & MEDIA ENGINE) ───────────────────────
  refs.rightBtns = {};
  refs.rightPanes = {};
  const rightTabDefs = [
    { id: 'create', label: 'Create' },
    { id: 'subject', label: 'Subject' },
    { id: 'prompt', label: 'Prompt' },
    { id: 'params', label: 'Params' },
    { id: 'history', label: 'History' },
  ];
  const rightNav = el(
    'div',
    { className: 'studio-dock-tabs' },
    ...rightTabDefs.map(t => {
      const b = el(
        'button',
        {
          type: 'button',
          className: `studio-dock-tab${t.id === state.rightTab ? ' active' : ''}`,
          onClick: () => switchRightTab(t.id),
        },
        t.label,
      );
      refs.rightBtns[t.id] = b;
      return b;
    }),
  );

  // Create Pane
  const mediaModeBar = el('div', { className: 'studio-mode-bar', role: 'group', 'aria-label': 'Media Generation Mode' });
  const providerSel = el('select', { id: 'studioProviderSel', className: 'studio-input' });
  refs.modelPresetSelect = el('select', { id: 'studioModelPresetSel', className: 'studio-input', 'aria-label': 'Model Presets' });
  refs.modelInput = el('input', {
    id: 'studioModelInput',
    type: 'text',
    className: 'studio-input',
    placeholder: 'Model ID (leave blank for provider default)',
    spellcheck: false,
  });
  refs.refreshModelsBtn = el(
    'button',
    { type: 'button', className: 'btn-text-micro', onClick: () => refreshModels(true) },
    icon('refresh', 12),
    el('span', { textContent: 'Refresh' }),
  );

  // Per-model connectivity check — probes every integrated model of the active provider.
  refs.modelCheckBadge = el('span', { className: 'studio-check-badge hidden', textContent: '' });
  refs.modelCheckResults = el('div', { className: 'studio-check-results hidden' });

  const handleModelCheck = async () => {
    const btn = refs.modelCheckBtn;
    const badge = refs.modelCheckBadge;
    const list = refs.modelCheckResults;
    if (!btn) return;
    const { provider } = getActiveProviderAndModel();
    btn.disabled = true;
    setBtnLabel(btn, 'Checking…');
    badge.className = 'studio-check-badge';
    badge.textContent = '…';
    try {
      const r = await fetch('/api/check-models', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider }),
      });
      const j = await r.json().catch(() => ({}));
      const rows = Array.isArray(j.results) ? j.results : [];
      const okCount = rows.filter(x => x.ok === true).length;
      const badCount = rows.filter(x => x.ok === false).length;
      if (rows.length) {
        badge.className = `studio-check-badge ${badCount ? 'auth' : 'ok'}`;
        badge.textContent = `${okCount}/${rows.length} OK`;
        badge.title = badCount ? `${badCount} failed` : 'All checked providers reachable';
      } else {
        badge.className = 'studio-check-badge warn';
        badge.textContent = 'No data';
      }
      clearNode(list);
      if (!rows.length) { list.classList.add('hidden'); return; }
      list.classList.remove('hidden');
      for (const x of rows) {
        const cls = x.ok === true ? 'ok' : x.ok === false ? 'fail' : 'na';
        const meta = x.ok === true ? `${x.latencyMs}ms` : (x.error || x.note || '');
        list.appendChild(el(
          'div',
          { className: `studio-check-row ${cls}` },
          el('span', { className: 'studio-check-dot' }),
          el('span', { className: 'studio-check-name', textContent: x.name || x.model }),
          el('span', { className: 'studio-check-meta', textContent: meta }),
        ));
      }
      toast(rows.length ? `Checked ${rows.length} model(s) · ${okCount} OK` : 'No models returned', badCount ? 'error' : 'success');
    } catch (err) {
      badge.className = 'studio-check-badge warn';
      badge.textContent = 'Err';
      list.classList.add('hidden');
      toast(`Check failed: ${err.message}`, 'error');
    } finally {
      btn.disabled = false;
      setBtnLabel(btn, 'Check');
    }
  };

  refs.modelCheckBtn = el(
    'button',
    {
      type: 'button',
      className: 'btn-text-micro',
      title: 'Probe connectivity for every model of the selected provider',
      onClick: handleModelCheck,
    },
    icon('check', 12),
    el('span', { textContent: 'Check' }),
    refs.modelCheckBadge,
  );

  const rebuildProviderOptions = () => {
    clearNode(providerSel);
    const list = state.mediaType === 'video' ? VIDEO_PROVIDERS : state.mediaType === 'audio' ? AUDIO_PROVIDERS : IMAGE_PROVIDERS;
    for (const p of list) providerSel.appendChild(el('option', { value: p.id, textContent: p.label }));
    const cur = getActiveProviderAndModel();
    providerSel.value = cur.provider || list[0].id;
    refs.modelInput.value = cur.model || '';
    refreshModels(false);
  };

  providerSel.addEventListener('change', () => {
    setActiveProvider(providerSel.value);
    refreshModels(false);
  });
  refs.modelPresetSelect.addEventListener('change', () => {
    if (refs.modelPresetSelect.value) {
      refs.modelInput.value = refs.modelPresetSelect.value;
      setActiveModel(refs.modelPresetSelect.value);
    }
  });
  refs.modelInput.addEventListener('input', () => setActiveModel(refs.modelInput.value.trim()));

  const mediaModeBtns = {};
  for (const m of MEDIA_MODES) {
    const b = el(
      'button',
      {
        type: 'button',
        className: `studio-mode-btn${m.id === state.mediaType ? ' active' : ''}`,
        onClick: () => {
          state.mediaType = m.id;
          for (const [id, btn] of Object.entries(mediaModeBtns)) btn.classList.toggle('active', id === m.id);
          rebuildProviderOptions();
          updateParamsVisibility();
          syncPrompt();
          updateBusyButtons();
        },
      },
      icon(m.icon, 13),
      el('span', { textContent: m.label.split(' ')[0] }),
    );
    mediaModeBtns[m.id] = b;
    mediaModeBar.appendChild(b);
  }

  refs.quickSubjectInput = el('textarea', {
    id: 'studioQuickSubject',
    rows: 3,
    className: 'studio-input',
    placeholder: 'Describe what you want to create (e.g. A sleek obsidian smartwatch resting on wet basalt)…',
    onInput: () => {
      state.subject = refs.quickSubjectInput.value;
      if (refs.subjectInput) refs.subjectInput.value = state.subject;
      syncPrompt();
    },
  });

  refs.quickStyleSelect = el(
    'select',
    {
      id: 'studioQuickStyle',
      className: 'studio-input',
      onChange: () => {
        state.style = refs.quickStyleSelect.value;
        if (refs.styleSelect) refs.styleSelect.value = state.style;
        syncPrompt();
      },
    },
    ...Object.entries(ART_STYLES).map(([k, v]) => el('option', { value: k, textContent: v.label })),
  );
  refs.quickStyleSelect.value = state.style;

  refs.aspectSelect = el(
    'select',
    {
      id: 'studioAspectSel',
      className: 'studio-input',
      onChange: () => {
        state.aspectRatio = refs.aspectSelect.value;
        stageInstance?.setOverlay({ aspectRatio: state.aspectRatio });
        syncPrompt();
      },
    },
    ...Object.entries(ASPECT_RATIOS).map(([k, v]) => el('option', { value: k, textContent: v.label })),
  );
  refs.aspectSelect.value = state.aspectRatio;

  const customBaseInp = el('input', {
    id: 'studioCustomBaseInp',
    type: 'text',
    className: 'studio-input',
    placeholder: 'Optional Custom Base URL (e.g. http://localhost:8188)',
    onInput: () => {
      state.customApiBase = customBaseInp.value.trim();
    },
  });
  const customKeyInp = el('input', {
    id: 'studioCustomKeyInp',
    type: 'password',
    autocomplete: 'new-password',
    className: 'studio-input',
    placeholder: 'Optional API Key override for this run',
    onInput: () => {
      state.customApiKey = customKeyInp.value.trim();
    },
  });

  refs.analyzeInput = el('textarea', {
    id: 'studioAnalyzeInput',
    rows: 3,
    className: 'studio-input studio-mono',
    placeholder:
      'Paste any full prompt here (e.g. "Low-angle 35mm shot of a brushed gold watch on obsidian plinth under dramatic neon rim light")…',
  });
  refs.analyzeBtn = el(
    'button',
    { type: 'button', className: 'btn-primary-sm', style: { width: '100%' }, onClick: handleAnalyzePrompt },
    icon('wand', 13),
    el('span', { textContent: 'Analyze Prompt & Auto-Fill' }),
  );
  refs.analyzeBadge = el('div', { className: 'studio-telemetry-pill hidden', textContent: '' });

  const testConnBtn = el(
    'button',
    {
      type: 'button',
      className: 'btn-secondary-sm',
      onClick: async () => {
        const { provider } = getActiveProviderAndModel();
        try {
          const r = await fetch('/api/providers/test', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              provider,
              baseUrl: state.customApiBase || undefined,
              apiKey: state.customApiKey || undefined,
            }),
          });
          const j = await r.json().catch(() => ({}));
          if (j.ok) toast(j.message || `Connected to ${provider}`, 'success');
          else toast(j.error || `Connection failed for ${provider}`, 'error');
        } catch (err) {
          toast(`Test failed: ${err.message}`, 'error');
        }
      },
    },
    icon('check', 13),
    el('span', { textContent: 'Test Endpoint' }),
  );
  const fullMediaSettingsBtn = el(
    'button',
    {
      type: 'button',
      className: 'btn-secondary-sm',
      onClick: () => {
        if (typeof window.openSettingsModal === 'function') {
          window.openSettingsModal(state.mediaType === 'video' ? 'video' : state.mediaType === 'audio' ? 'audio' : 'image');
        }
      },
    },
    icon('settings', 13),
    el('span', { textContent: 'Media Settings' }),
  );

  refs.generateBtn = el('button', { type: 'button', className: 'btn-primary studio-gen-btn', onClick: handleGenerateClick }, icon('generate', 13), el('span', { textContent: 'Generate Image' }));
  refs.refineBtn = el('button', { type: 'button', className: 'btn-secondary-sm', onClick: handleRefineWithAI }, icon('wand', 13), el('span', { textContent: 'AI Refine' }));
  const batchBtn = el('button', { type: 'button', className: 'btn-secondary-sm', onClick: openBatchModal }, icon('projects', 13), el('span', { textContent: 'Batch Studio' }));

  refs.quickCustomTextInput = el('textarea', {
    id: 'studioQuickCustomText',
    rows: 2,
    className: 'studio-input',
    placeholder: 'Add your own custom text, outfit tweak, or scene twist…',
    onInput: () => {
      state.customText = refs.quickCustomTextInput.value;
      if (refs.customTextInput) refs.customTextInput.value = state.customText;
      syncPrompt();
    },
  });

  refs.createTemplateBanner = el('div', { className: 'studio-card hidden' });
  refs.createVarsCard = el('div', { className: 'studio-card hidden' });

  const quickCategoryCard = el(
    'div',
    { className: 'studio-card studio-analyze-card' },
    el(
      'div',
      { className: 'studio-label-row' },
      el('h4', { className: 'studio-heading-icon' }, icon('library', 13), el('span', { textContent: 'imageprompts.co Library' })),
      el(
        'button',
        {
          type: 'button',
          className: 'btn-text-micro',
          onClick: () => switchView('prompts'),
        },
        'Browse 14,623 →',
      ),
    ),
    el(
      'div',
      { className: 'studio-chip-grid' },
      ...PROMPT_CATEGORIES.slice(1, 9).map(c =>
        el(
          'button',
          {
            type: 'button',
            className: 'studio-angle-chip',
            onClick: () => {
              state.promptLibCategory = c.id;
              state.promptLibItems = [];
              switchView('prompts');
            },
          },
          icon(c.icon, 13),
          el('span', { textContent: c.label.split(' ')[0] }),
        ),
      ),
    ),
  );

  const appendTwistToken = tok => {
    const cur = (state.customText || '').trim();
    if (cur.toLowerCase().includes(tok.toLowerCase())) return;
    const next = cur ? `${cur}, ${tok}` : tok;
    state.customText = next;
    if (refs.quickCustomTextInput) refs.quickCustomTextInput.value = next;
    if (refs.customTextInput) refs.customTextInput.value = next;
    syncPrompt();
  };

  refs.rightPanes.create = el(
    'div',
    { className: 'studio-dock-pane active' },
    quickCategoryCard,
    refs.createTemplateBanner,
    refs.createVarsCard,
    el(
      'div',
      { className: 'studio-card' },
      el('h4', { textContent: 'Creative Brief & Own Text' }),
      el('div', { className: 'studio-field' }, el('label', { htmlFor: 'studioQuickSubject', textContent: 'Main Personality / Focus Subject' }), refs.quickSubjectInput),
      el(
        'div',
        { className: 'studio-chip-grid' },
        ...DEFAULT_FIELD_PRESETS.subjects.slice(0, 4).map(s =>
          el(
            'button',
            {
              type: 'button',
              className: 'studio-angle-chip',
              title: s,
              onClick: () => {
                state.subject = s;
                refs.quickSubjectInput.value = s;
                if (refs.subjectInput) refs.subjectInput.value = s;
                syncPrompt();
              },
            },
            s.slice(0, 26) + (s.length > 26 ? '…' : ''),
          ),
        ),
      ),
      el('div', { className: 'studio-field', }, el('label', { htmlFor: 'studioQuickCustomText', className: 'studio-heading-icon' }, icon('edit', 12), el('span', { textContent: 'Own Text / Custom Twist' })), refs.quickCustomTextInput),
      el(
        'div',
        { className: 'studio-chip-grid' },
        ...DEFAULT_FIELD_PRESETS.customTwists.slice(0, 4).map(t =>
          el(
            'button',
            {
              type: 'button',
              className: 'studio-angle-chip',
              onClick: () => appendTwistToken(t),
            },
            `+ ${t}`,
          ),
        ),
      ),
      el('div', { className: 'studio-form-row' }, el('div', { className: 'studio-field' }, el('label', { htmlFor: 'studioQuickStyle', textContent: 'Style' }), refs.quickStyleSelect), el('div', { className: 'studio-field' }, el('label', { htmlFor: 'studioAspectSel', textContent: 'Aspect' }), refs.aspectSelect)),
      el('div', { className: 'studio-action-stack' }, refs.generateBtn, el('div', { className: 'studio-btn-pair' }, refs.refineBtn, batchBtn)),
    ),
    el(
      'div',
      { className: 'studio-card' },
      el('h4', { className: 'studio-heading-icon' }, icon('wand', 13), el('span', { textContent: 'Analyze Any Prompt → 3D Focus' })),
      el('div', { className: 'studio-field' }, el('label', { htmlFor: 'studioAnalyzeInput', textContent: 'Paste Prompt to Populate Fields & Main Personality' }), refs.analyzeInput),
      refs.analyzeBtn,
      refs.analyzeBadge,
    ),
    el('div', { className: 'studio-card' }, el('h4', { textContent: 'Media Mode & Engine' }), mediaModeBar, el('div', { className: 'studio-field' }, el('div', { className: 'studio-label-row' }, el('label', { htmlFor: 'studioProviderSel', textContent: 'Provider' }), refs.refreshModelsBtn), providerSel), el('div', { className: 'studio-field' }, el('div', { className: 'studio-label-row' }, el('label', { htmlFor: 'studioModelPresetSel', textContent: 'Model' }), refs.modelCheckBtn), refs.modelPresetSelect, refs.modelInput, refs.modelCheckResults)),
    el(
      'details',
      { className: 'studio-card studio-details' },
      el('summary', { className: 'studio-heading-icon' }, icon('settings', 13), el('span', { textContent: 'Endpoint / Key Override & Diagnostics' })),
      el('div', { className: 'studio-field', style: { marginTop: '8px' } }, el('label', { htmlFor: 'studioCustomBaseInp', textContent: 'Custom Base URL' }), customBaseInp),
      el('div', { className: 'studio-field' }, el('label', { htmlFor: 'studioCustomKeyInp', textContent: 'API Key Override' }), customKeyInp),
      el('div', { className: 'studio-btn-pair' }, testConnBtn, fullMediaSettingsBtn),
    ),
  );

  // Subject & Art Direction Pane
  refs.subjectInput = el('input', {
    id: 'studioSubjInp',
    type: 'text',
    className: 'studio-input',
    placeholder: 'e.g. Chronometer wristwatch',
    onInput: () => {
      state.subject = refs.subjectInput.value;
      refs.quickSubjectInput.value = state.subject;
      syncPrompt();
    },
  });
  refs.detailsInput = el('input', {
    id: 'studioDetInp',
    type: 'text',
    className: 'studio-input',
    placeholder: 'e.g. sapphire crystal, brushed titanium bezel',
    onInput: () => {
      state.details = refs.detailsInput.value;
      syncPrompt();
    },
  });
  refs.moodSelect = el(
    'select',
    {
      id: 'studioMoodSel',
      className: 'studio-input',
      onChange: () => {
        state.mood = refs.moodSelect.value;
        syncPrompt();
      },
    },
    ...MOOD_OPTIONS.map(m => el('option', { value: m.id, textContent: m.label })),
  );
  refs.envInput = el('input', {
    id: 'studioEnvInp',
    type: 'text',
    className: 'studio-input',
    placeholder: 'e.g. wet volcanic rock with misty horizon',
    onInput: () => {
      state.environment = refs.envInput.value;
      syncPrompt();
    },
  });
  refs.extraInput = el('input', {
    id: 'studioExtraInp',
    type: 'text',
    className: 'studio-input',
    placeholder: 'e.g. subtle bokeh, volumetric light rays',
    onInput: () => {
      state.additionalElements = refs.extraInput.value;
      syncPrompt();
    },
  });
  refs.styleSelect = el(
    'select',
    {
      id: 'studioStyleSel',
      className: 'studio-input',
      onChange: () => {
        state.style = refs.styleSelect.value;
        refs.quickStyleSelect.value = state.style;
        syncPrompt();
      },
    },
    ...Object.entries(ART_STYLES).map(([k, v]) => el('option', { value: k, textContent: v.label })),
  );
  refs.qualitySelect = el(
    'select',
    {
      id: 'studioQualSel',
      className: 'studio-input',
      onChange: () => {
        state.quality = refs.qualitySelect.value;
        syncPrompt();
      },
    },
    ...Object.entries(QUALITY_PRESETS).map(([k, v]) => el('option', { value: k, textContent: v.label })),
  );
  refs.qualitySelect.value = state.quality;
  refs.compSelect = el(
    'select',
    {
      id: 'studioCompSel',
      className: 'studio-input',
      onChange: () => {
        state.composition = refs.compSelect.value;
        syncPrompt();
      },
    },
    ...Object.entries(COMPOSITION_STYLES).map(([k, v]) => el('option', { value: k, textContent: v.label })),
  );
  refs.dialectSelect = el(
    'select',
    {
      id: 'studioDialectSel',
      className: 'studio-input',
      onChange: () => {
        state.targetModel = refs.dialectSelect.value;
        syncPrompt();
      },
    },
    ...Object.entries(TARGET_DIALECTS).map(([k, v]) => el('option', { value: k, textContent: v.label })),
  );

  refs.customTextInput = el('textarea', {
    id: 'studioCustomTextInp',
    rows: 2,
    className: 'studio-input',
    placeholder: 'Add your own text, custom details, or creative twist…',
    onInput: () => {
      state.customText = refs.customTextInput.value;
      if (refs.quickCustomTextInput) refs.quickCustomTextInput.value = state.customText;
      syncPrompt();
    },
  });
  refs.subjectTemplateBanner = el('div', { className: 'studio-card hidden' });
  refs.subjectVarsCard = el('div', { className: 'studio-card hidden' });

  refs.rightPanes.subject = el(
    'div',
    { className: 'studio-dock-pane' },
    refs.subjectTemplateBanner,
    refs.subjectVarsCard,
    el(
      'div',
      { className: 'studio-card' },
      el('h4', { textContent: 'Subject & Scene Direction' }),
      el('div', { className: 'studio-field' }, el('label', { htmlFor: 'studioSubjInp', textContent: 'Main Personality / Subject' }), refs.subjectInput),
      el(
        'div',
        { className: 'studio-chip-grid' },
        ...DEFAULT_FIELD_PRESETS.subjects.map(s =>
          el(
            'button',
            {
              type: 'button',
              className: 'studio-angle-chip',
              onClick: () => {
                state.subject = s;
                refs.subjectInput.value = s;
                if (refs.quickSubjectInput) refs.quickSubjectInput.value = s;
                syncPrompt();
              },
            },
            s.slice(0, 24) + (s.length > 24 ? '…' : ''),
          ),
        ),
      ),
      el('div', { className: 'studio-field' }, el('label', { htmlFor: 'studioDetInp', textContent: 'Subject Details / Wardrobe & Pose' }), refs.detailsInput),
      el('div', { className: 'studio-field' }, el('label', { htmlFor: 'studioMoodSel', textContent: 'Mood & Atmosphere' }), refs.moodSelect),
      el('div', { className: 'studio-field' }, el('label', { htmlFor: 'studioEnvInp', textContent: 'Environment / Backdrop' }), refs.envInput),
      el(
        'div',
        { className: 'studio-chip-grid' },
        ...DEFAULT_FIELD_PRESETS.environments.slice(0, 4).map(ev =>
          el(
            'button',
            {
              type: 'button',
              className: 'studio-angle-chip',
              onClick: () => {
                state.environment = ev;
                refs.envInput.value = ev;
                syncPrompt();
              },
            },
            ev.slice(0, 24) + (ev.length > 24 ? '…' : ''),
          ),
        ),
      ),
      el('div', { className: 'studio-field' }, el('label', { htmlFor: 'studioExtraInp', textContent: 'FX & Additional Elements' }), refs.extraInput),
      el('div', { className: 'studio-field' }, el('label', { htmlFor: 'studioCustomTextInp', className: 'studio-heading-icon' }, icon('edit', 12), el('span', { textContent: 'Own Text / Personal Twist' })), refs.customTextInput),
      el(
        'div',
        { className: 'studio-chip-grid' },
        ...DEFAULT_FIELD_PRESETS.customTwists.map(t =>
          el(
            'button',
            {
              type: 'button',
              className: 'studio-angle-chip',
              onClick: () => appendTwistToken(t),
            },
            `+ ${t}`,
          ),
        ),
      ),
    ),
    el(
      'div',
      { className: 'studio-card' },
      el('h4', { textContent: 'Art Direction & Dialect' }),
      el('div', { className: 'studio-field' }, el('label', { htmlFor: 'studioStyleSel', textContent: 'Art Style (All Varieties)' }), refs.styleSelect),
      el('div', { className: 'studio-field' }, el('label', { htmlFor: 'studioQualSel', textContent: 'Quality Tier' }), refs.qualitySelect),
      el('div', { className: 'studio-field' }, el('label', { htmlFor: 'studioCompSel', textContent: 'Composition Rule' }), refs.compSelect),
      el('div', { className: 'studio-field' }, el('label', { htmlFor: 'studioDialectSel', textContent: 'Target Prompt Dialect' }), refs.dialectSelect),
    ),
  );

  // Prompt Pane
  refs.autoSyncCheck = el('input', {
    id: 'studioAutoSyncChk',
    type: 'checkbox',
    checked: true,
    onChange: () => {
      state.autoSyncPrompt = refs.autoSyncCheck.checked;
      if (state.autoSyncPrompt) syncPrompt(true);
    },
  });
  refs.promptTextarea = el('textarea', {
    id: 'studioPromptBox',
    rows: 7,
    className: 'studio-input studio-mono',
    onInput: () => {
      state.compiledPrompt = refs.promptTextarea.value;
      if (refs.autoSyncCheck && state.autoSyncPrompt) {
        state.autoSyncPrompt = false;
        refs.autoSyncCheck.checked = false;
      }
    },
  });
  refs.negTextarea = el('textarea', {
    id: 'studioNegBox',
    rows: 3,
    className: 'studio-input studio-mono',
    onInput: () => {
      state.negativePrompt = refs.negTextarea.value;
    },
  });
  refs.promptTelemetryBadge = el('div', { className: 'studio-telemetry-pill', textContent: '50mm · three-point' });

  const incNegChk = el('input', {
    id: 'studioIncNegChk',
    type: 'checkbox',
    checked: true,
    onChange: () => {
      state.includeNegative = incNegChk.checked;
      syncPrompt(true);
    },
  });
  const aiEnhChk = el('input', {
    id: 'studioAiEnhChk',
    type: 'checkbox',
    checked: false,
    onChange: () => {
      state.enhanceWithAI = aiEnhChk.checked;
      syncPrompt(true);
    },
  });

  refs.rightPanes.prompt = el(
    'div',
    { className: 'studio-dock-pane' },
    el(
      'div',
      { className: 'studio-card' },
      el('div', { className: 'studio-label-row' }, el('h4', { textContent: 'Compiled Prompt' }), el('button', { type: 'button', className: 'btn-text-micro', onClick: () => { state.autoSyncPrompt = true; refs.autoSyncCheck.checked = true; syncPrompt(true); } }, icon('refresh', 11), el('span', { textContent: 'Recompile' }))),
      refs.promptTelemetryBadge,
      el('label', { className: 'toggle-row' }, refs.autoSyncCheck, el('span', { textContent: 'Live-sync with 3D Stage' })),
      el('div', { className: 'studio-field' }, el('label', { htmlFor: 'studioPromptBox', className: 'sr-only', textContent: 'Compiled prompt text' }), refs.promptTextarea),
      el(
        'div',
        { className: 'studio-btn-pair' },
        el(
          'button',
          {
            type: 'button',
            className: 'btn-secondary-sm',
            onClick: () => {
              navigator.clipboard?.writeText(refs.promptTextarea.value || '').then(() => toast('Prompt copied', 'success'));
            },
          },
          icon('copy', 13),
          el('span', { textContent: 'Copy' }),
        ),
        el('button', { type: 'button', className: 'btn-secondary-sm', onClick: () => recordPromptHistory(refs.promptTextarea.value, true) }, icon('star', 13), el('span', { textContent: 'Favorite' })),
      ),
    ),
    el(
      'div',
      { className: 'studio-card' },
      el('h4', { textContent: 'Negative Prompt & Polish' }),
      el('label', { className: 'toggle-row' }, incNegChk, el('span', { textContent: 'Include Negative Prompt' })),
      el('label', { className: 'toggle-row' }, aiEnhChk, el('span', { textContent: 'Add GI & Physics Tokens' })),
      el('div', { className: 'studio-field' }, el('label', { htmlFor: 'studioNegBox', textContent: 'Avoid Elements' }), refs.negTextarea),
    ),
  );

  // Params Pane
  const stepsInp = el('input', { id: 'studioStepsInp', type: 'number', min: '1', max: '100', value: String(state.steps), className: 'studio-input', onChange: () => { state.steps = Number(stepsInp.value) || 25; } });
  const cfgInp = el('input', { id: 'studioCfgInp', type: 'number', min: '1', max: '25', step: '0.5', value: String(state.cfgScale), className: 'studio-input', onChange: () => { state.cfgScale = Number(cfgInp.value) || 7.5; } });
  const samplerSel = el(
    'select',
    { id: 'studioSamplerSel', className: 'studio-input', onChange: () => { state.sampler = samplerSel.value; } },
    el('option', { value: 'auto', textContent: 'Auto (Provider Default)' }),
    el('option', { value: 'euler_a', textContent: 'Euler Ancestral' }),
    el('option', { value: 'dpm_2m_karras', textContent: 'DPM++ 2M Karras' }),
    el('option', { value: 'lcm', textContent: 'LCM (Fast)' }),
    el('option', { value: 'ddim', textContent: 'DDIM' }),
  );
  const fmtOutSel = el(
    'select',
    { id: 'studioOutFmtSel', className: 'studio-input', onChange: () => { state.format = fmtOutSel.value; } },
    el('option', { value: 'png', textContent: 'PNG (Lossless)' }),
    el('option', { value: 'jpg', textContent: 'JPEG (Compact)' }),
    el('option', { value: 'webp', textContent: 'WebP (Modern)' }),
  );
  refs.seedInput = el('input', { id: 'studioSeedInp', type: 'number', value: String(state.seed), className: 'studio-input', onChange: () => { state.seed = Number(refs.seedInput.value); } });
  const enhanceChk = el('input', { id: 'studioEnhanceChk', type: 'checkbox', checked: state.enhance, onChange: () => { state.enhance = enhanceChk.checked; } });

  const imageParamsCard = el(
    'div',
    { className: 'studio-card' },
    el('h4', { textContent: 'Image Diffusion Parameters' }),
    el('div', { className: 'studio-form-row' }, el('div', { className: 'studio-field' }, el('label', { htmlFor: 'studioStepsInp', textContent: 'Steps' }), stepsInp), el('div', { className: 'studio-field' }, el('label', { htmlFor: 'studioCfgInp', textContent: 'CFG Scale' }), cfgInp)),
    el('div', { className: 'studio-form-row' }, el('div', { className: 'studio-field' }, el('label', { htmlFor: 'studioSamplerSel', textContent: 'Sampler' }), samplerSel), el('div', { className: 'studio-field' }, el('label', { htmlFor: 'studioOutFmtSel', textContent: 'Format' }), fmtOutSel)),
    el('div', { className: 'studio-field' }, el('div', { className: 'studio-label-row' }, el('label', { htmlFor: 'studioSeedInp', textContent: 'Seed (-1 = Random)' }), el('button', { type: 'button', className: 'btn-text-micro', onClick: () => { const s = Math.floor(100000 + Math.random() * 899999); state.seed = s; refs.seedInput.value = String(s); } }, icon('seed', 11), el('span', { textContent: 'Random' }))), refs.seedInput),
    el('label', { className: 'toggle-row' }, enhanceChk, el('span', { textContent: 'Provider Upscale / Enhance' })),
  );

  const durInp = el('input', { id: 'studioVidDur', type: 'number', min: '2', max: '15', value: String(state.durationSeconds), className: 'studio-input', onChange: () => { state.durationSeconds = Number(durInp.value) || 5; } });
  const resSel = el(
    'select',
    { id: 'studioVidRes', className: 'studio-input', onChange: () => { state.resolution = resSel.value; } },
    el('option', { value: '480p', textContent: '480p' }),
    el('option', { value: '720p', textContent: '720p HD' }),
    el('option', { value: '1080p', textContent: '1080p Full HD' }),
  );
  resSel.value = state.resolution;
  const fpsInp = el('input', { id: 'studioVidFps', type: 'number', min: '8', max: '60', value: String(state.fps), className: 'studio-input', onChange: () => { state.fps = Number(fpsInp.value) || 24; } });
  const motionInp = el('input', { id: 'studioVidMotion', type: 'number', min: '1', max: '255', value: String(state.motionBucket), className: 'studio-input', onChange: () => { state.motionBucket = Number(motionInp.value) || 127; } });

  const videoParamsCard = el(
    'div',
    { className: 'studio-card hidden' },
    el('h4', { textContent: 'Video Motion Parameters' }),
    el('div', { className: 'studio-form-row' }, el('div', { className: 'studio-field' }, el('label', { htmlFor: 'studioVidDur', textContent: 'Duration (s)' }), durInp), el('div', { className: 'studio-field' }, el('label', { htmlFor: 'studioVidRes', textContent: 'Resolution' }), resSel)),
    el('div', { className: 'studio-form-row' }, el('div', { className: 'studio-field' }, el('label', { htmlFor: 'studioVidFps', textContent: 'FPS' }), fpsInp), el('div', { className: 'studio-field' }, el('label', { htmlFor: 'studioVidMotion', textContent: 'Motion Bucket' }), motionInp)),
  );

  const voiceInp = el('input', { id: 'studioAudVoice', type: 'text', value: state.audioVoice, className: 'studio-input', onInput: () => { state.audioVoice = voiceInp.value; } });
  const speedInp = el('input', { id: 'studioAudSpeed', type: 'number', min: '0.5', max: '2.0', step: '0.1', value: String(state.audioSpeed), className: 'studio-input', onChange: () => { state.audioSpeed = Number(speedInp.value) || 1.0; } });
  const audFmtSel = el(
    'select',
    { id: 'studioAudFmt', className: 'studio-input', onChange: () => { state.audioFormat = audFmtSel.value; } },
    el('option', { value: 'mp3', textContent: 'MP3' }),
    el('option', { value: 'wav', textContent: 'WAV' }),
    el('option', { value: 'opus', textContent: 'OPUS' }),
  );
  const audioParamsCard = el(
    'div',
    { className: 'studio-card hidden' },
    el('h4', { textContent: 'Audio & Speech Parameters' }),
    el('div', { className: 'studio-field' }, el('label', { htmlFor: 'studioAudVoice', textContent: 'Voice ID' }), voiceInp),
    el('div', { className: 'studio-form-row' }, el('div', { className: 'studio-field' }, el('label', { htmlFor: 'studioAudSpeed', textContent: 'Speed' }), speedInp), el('div', { className: 'studio-field' }, el('label', { htmlFor: 'studioAudFmt', textContent: 'Format' }), audFmtSel)),
  );

  function updateParamsVisibility() {
    imageParamsCard.classList.toggle('hidden', state.mediaType !== 'image');
    videoParamsCard.classList.toggle('hidden', state.mediaType !== 'video');
    audioParamsCard.classList.toggle('hidden', state.mediaType !== 'audio');
  }

  refs.rightPanes.params = el('div', { className: 'studio-dock-pane' }, imageParamsCard, videoParamsCard, audioParamsCard);

  // History Pane
  refs.historyShowFavs = el('input', { id: 'studioHistFavs', type: 'checkbox', onChange: renderPromptHistoryList });
  refs.historyList = el('div', { className: 'studio-history-list' });
  refs.rightPanes.history = el(
    'div',
    { className: 'studio-dock-pane' },
    el(
      'div',
      { className: 'studio-card' },
      el(
        'div',
        { className: 'studio-label-row' },
        el('h4', { textContent: 'Prompt Vault' }),
        el(
          'div',
          { style: { display: 'flex', gap: '4px' } },
          el('button', { type: 'button', className: 'btn-text-micro', onClick: () => recordPromptHistory(refs.promptTextarea.value, false) }, icon('download', 11), el('span', { textContent: 'Save' })),
          el(
            'button',
            {
              type: 'button',
              className: 'btn-text-micro',
              onClick: () => {
                downloadBlob(
                  JSON.stringify({ promptHistory: state.promptHistory, favoritePrompts: state.favoritePrompts }, null, 2),
                  `studio-prompts-${Date.now()}.json`,
                );
              },
            },
            icon('download', 11),
            el('span', { textContent: 'Export' }),
          ),
          el(
            'button',
            {
              type: 'button',
              className: 'btn-text-micro',
              onClick: () => {
                state.promptHistory = [];
                persistLocal();
                renderPromptHistoryList();
              },
            },
            icon('trash', 11),
            el('span', { textContent: 'Clear' }),
          ),
        ),
      ),
      el('label', { className: 'toggle-row' }, refs.historyShowFavs, el('span', { textContent: 'Show Starred Favorites Only' })),
      refs.historyList,
    ),
  );

  refs.jobQueue = el('section', { className: 'studio-job-queue', 'aria-label': 'Generation job queue' });
  const queueButton = el('button', { type: 'button', className: 'btn-secondary-sm', onClick: () => enqueueGenerationJob() }, icon('generate', 13), el('span', { textContent: 'Queue prompt' }));
  const queuePanel = el('div', { className: 'studio-queue-panel' }, el('div', { className: 'studio-queue-toolbar' }, el('span', { textContent: 'Job queue' }), queueButton), refs.jobQueue);
  refs.topActionsQueue = queueButton;

  const rightDock = el(
    'aside',
    { className: 'studio-right-dock', 'aria-label': 'Prompt and Media Generation Controls' },
    rightNav,
    el('div', { className: 'studio-dock-scroll' }, ...Object.values(refs.rightPanes)),
  );

  // Assemble Views
  refs.viewPanes = {
    studio: el('div', { className: 'studio-workbench active' }, leftDock, centerViewport, rightDock),
    prompts: el('div', { className: 'studio-subview' }),
    gallery: el('div', { className: 'studio-subview' }),
    projects: el('div', { className: 'studio-subview' }),
    analytics: el('div', { className: 'studio-subview' }),
  };

  const shell = el(
    'div',
    { className: 'media-studio-shell' },
    topHeader,
    queuePanel,
    el('div', { className: 'studio-body' }, ...Object.values(refs.viewPanes)), 
  );
  root.appendChild(shell);
  refreshJobQueue();
  if (pollTimer) clearInterval(pollTimer);
  pollTimer = setInterval(() => { refreshJobQueue(); }, 2000);

  // Initialize 3D Stage
  stageInstance = createSceneStage(stageCanvas, {
    onChange: kind => {
      if (kind === 'camera' || kind === 'preset' || kind === 'load') syncCameraInputs();
      if (kind === 'lighting' || kind === 'preset' || kind === 'load') syncLightingInputs();
      if (kind === 'material' || kind === 'preset' || kind === 'load') syncMaterialInputs();
      if (kind === 'object' || kind === 'selection' || kind === 'preset' || kind === 'load') {
        renderOutliner();
        syncSelectedObjectTransform();
      }
      syncPrompt();
    },
  });

  // Initial sync
  rebuildProviderOptions();
  syncFormInputsFromState();
  syncPrompt(true);
  renderOutliner();
  renderPromptHistoryList();
  renderOutputViewport();
  refreshDiskLibrary();
}

export function unmountMediaStudio() {
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
  if (stageInstance) {
    stageInstance.destroy();
    stageInstance = null;
  }
  mounted = false;
}
