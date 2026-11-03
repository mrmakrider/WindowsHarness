import test from 'node:test';
import assert from 'node:assert/strict';
import { AgentEngine } from '../server/agentEngine.js';

test('AgentEngine.injectUserMessage behaves correctly with active and inactive runs', () => {
  const mockToolRegistry = {
    setWorkspace() {},
    getToolSchemas() {
      return [];
    },
    executeTool() {
      return {};
    },
  };
  const mockConfigManager = {
    getSettings() {
      return { permissionMode: 'FULL_AUTO', agentMode: 'ACT' };
    },
    getActiveProviderConfig() {
      return { id: 'test', type: 'openai' };
    },
  };

  const engine = new AgentEngine(mockToolRegistry, mockConfigManager);

  // Inactive run: injection should return false
  assert.equal(engine.injectUserMessage('Hello while idle'), false);

  // Set mock active run
  engine.activeRun = {
    sessionId: 'test_sess',
    isDone: false,
    isCancelled: false,
    pendingInjections: [],
  };

  let emitted = null;
  engine.on('message_injected', e => {
    emitted = e;
  });

  const success = engine.injectUserMessage('New instruction while running');
  assert.equal(success, true);
  assert.equal(engine.activeRun.pendingInjections.length, 1);
  assert.equal(engine.activeRun.pendingInjections[0], 'New instruction while running');
  assert.deepEqual(emitted, { text: 'New instruction while running', sessionId: 'test_sess' });

  // When run is done, injection should return false
  engine.activeRun.isDone = true;
  assert.equal(engine.injectUserMessage('Should fail when done'), false);
});

test('AgentEngine supports multiple concurrent runs across different sessions', () => {
  const mockToolRegistry = {
    setWorkspace() {},
    getToolSchemas() {
      return [];
    },
    executeTool() {
      return {};
    },
  };
  const mockConfigManager = {
    getSettings() {
      return { permissionMode: 'FULL_AUTO', agentMode: 'ACT' };
    },
    getActiveProviderConfig() {
      return { id: 'test', type: 'openai' };
    },
  };

  const engine = new AgentEngine(mockToolRegistry, mockConfigManager);

  // Setup mock session 1 and session 2 running concurrently
  engine.activeRuns.set('session_1', {
    sessionId: 'session_1',
    isDone: false,
    isCancelled: false,
    pendingInjections: [],
  });

  engine.activeRuns.set('session_2', {
    sessionId: 'session_2',
    isDone: false,
    isCancelled: false,
    pendingInjections: [],
  });

  assert.equal(engine.activeRuns.size, 2);

  // Injection into session 1 should only affect session 1
  assert.equal(engine.injectUserMessage('Prompt for session 1', 'session_1'), true);
  assert.equal(engine.activeRuns.get('session_1').pendingInjections.length, 1);
  assert.equal(engine.activeRuns.get('session_2').pendingInjections.length, 0);

  // Cancelling session 1 leaves session 2 running
  engine.cancel('session_1');
  assert.equal(engine.activeRuns.has('session_1'), false);
  assert.equal(engine.activeRuns.has('session_2'), true);
  assert.equal(engine.activeRuns.get('session_2').isCancelled, false);
});

test('Media URL resolution handles all schemas and Windows paths correctly', () => {
  function resolveMediaUrl(rawUrl) {
    if (!rawUrl) return '';
    rawUrl = String(rawUrl).trim();
    if (!rawUrl || rawUrl.includes('${') || rawUrl.includes('}')) return '';
    if (
      rawUrl.startsWith('http://') ||
      rawUrl.startsWith('https://') ||
      rawUrl.startsWith('data:') ||
      rawUrl.startsWith('blob:')
    ) {
      return rawUrl;
    }
    if (rawUrl.startsWith('/api/') || rawUrl.startsWith('/generated-images/') || rawUrl.startsWith('/.harness/')) {
      return rawUrl;
    }
    let cleanPath = rawUrl.replace(/^file:\/\/\/?/i, '');
    if (/^\/([a-zA-Z]:[\\\/])/.test(cleanPath)) {
      cleanPath = cleanPath.substring(1);
    }
    try {
      cleanPath = decodeURIComponent(cleanPath);
    } catch (_) {}
    cleanPath = cleanPath.replace(/\\/g, '/');

    if (!cleanPath || cleanPath === 'generated-images' || cleanPath === '.harness') return '';
    if (cleanPath.startsWith('generated-images/')) return '/' + cleanPath;
    if (cleanPath.startsWith('.harness/screenshots/')) return '/' + cleanPath;
    return `/api/file/raw?path=${encodeURIComponent(cleanPath)}`;
  }

  // Web and data URLs pass through untouched
  assert.equal(resolveMediaUrl('https://example.com/pic.png'), 'https://example.com/pic.png');
  assert.equal(resolveMediaUrl('data:image/png;base64,iVBORw0KGgo='), 'data:image/png;base64,iVBORw0KGgo=');
  assert.equal(resolveMediaUrl('/api/browser/preview'), '/api/browser/preview');
  assert.equal(resolveMediaUrl('/generated-images/test.jpg'), '/generated-images/test.jpg');

  // Relative workspace path resolves to direct static route
  assert.equal(resolveMediaUrl('generated-images/reading-nook.png'), '/generated-images/reading-nook.png');
  assert.equal(resolveMediaUrl('.harness/screenshots/screenshot_1.png'), '/.harness/screenshots/screenshot_1.png');

  // file:// URLs are stripped and decoded
  assert.equal(
    resolveMediaUrl('file:///D:/Windows%20Harness/generated-images/pic.png'),
    '/api/file/raw?path=D%3A%2FWindows%20Harness%2Fgenerated-images%2Fpic.png',
  );

  // Placeholders and bare directory paths are rejected
  assert.equal(resolveMediaUrl('${e.data_url}'), '');
  assert.equal(resolveMediaUrl('generated-images'), '');
});

test('Image collection extracts markdown, HTML, and tool result images without duplicates', () => {
  function resolveMediaUrl(rawUrl) {
    if (!rawUrl) return '';
    rawUrl = String(rawUrl).trim();
    if (
      rawUrl.startsWith('http://') ||
      rawUrl.startsWith('https://') ||
      rawUrl.startsWith('data:') ||
      rawUrl.startsWith('blob:') ||
      rawUrl.startsWith('/api/') ||
      rawUrl.startsWith('/.harness/') ||
      rawUrl.startsWith('/generated-images/')
    ) {
      return rawUrl;
    }
    let cleanPath = rawUrl.replace(/^file:\/\/\/?/i, '');
    if (/^\/([a-zA-Z]:[\\\/])/.test(cleanPath)) cleanPath = cleanPath.substring(1);
    try {
      cleanPath = decodeURIComponent(cleanPath);
    } catch (_) {}
    cleanPath = cleanPath.replace(/\\/g, '/');
    if (cleanPath.startsWith('generated-images/')) return '/' + cleanPath;
    if (cleanPath.startsWith('.harness/screenshots/')) return '/' + cleanPath;
    return `/api/file/raw?path=${encodeURIComponent(cleanPath)}`;
  }

  function isImageCandidate(url) {
    if (!url || typeof url !== 'string') return false;
    const trimmed = url.trim();
    if (trimmed.includes('${') || trimmed.includes('}')) return false;
    if (/^data:image\//i.test(trimmed)) return true;
    if (/^\/api\/(browser\/preview|file\/raw)/i.test(trimmed)) return true;
    const clean = trimmed.split('?')[0].split('#')[0];
    return /\.(png|jpe?g|webp|gif|svg|bmp|ico)$/i.test(clean);
  }

  function extractImagesFromHistory(chatHistory) {
    const found = [];
    const seen = new Set();
    function addImage(rawSrc, altText) {
      if (!isImageCandidate(rawSrc)) return;
      const cleanPath = rawSrc.split('?')[0].split('#')[0];
      const fileName = cleanPath.split(/[/\\]/).pop() || 'image';
      const dedupKey = fileName.toLowerCase();
      if (seen.has(dedupKey)) return;
      seen.add(dedupKey);

      const resolved = resolveMediaUrl(rawSrc);
      if (!resolved) return;
      found.push({ src: resolved, fileName, alt: altText || fileName });
    }

    chatHistory.forEach(m => {
      if (typeof m.content === 'string') {
        const cleanContent = m.content.replace(/```[\s\S]*?```/g, '').replace(/`[^`\n]+`/g, '');
        const mdImgRegex = /!\[([^\]]*)\]\(([^)]+)\)/g;
        let match;
        while ((match = mdImgRegex.exec(cleanContent)) !== null) {
          addImage(match[2], match[1]);
        }
        const htmlImgRegex = /<img[^>]+src=["']([^"']+)["'][^>]*>/gi;
        while ((match = htmlImgRegex.exec(cleanContent)) !== null) {
          const altMatch = /alt=["']([^"']*)["']/i.exec(match[0]);
          addImage(match[1], altMatch ? altMatch[1] : '');
        }
      }
      if (m.role === 'tool' && m.content) {
        try {
          const parsed = typeof m.content === 'string' ? JSON.parse(m.content) : m.content;
          const candidates = ['relativePath', 'file', 'path', 'screenshot', 'abs', 'image', 'url'];
          for (const cand of candidates) {
            const val = parsed[cand];
            if (isImageCandidate(val)) {
              addImage(val, parsed.name || '');
              break;
            }
          }
        } catch (_) {}
      }
    });
    return found;
  }

  const sampleHistory = [
    { role: 'user', content: 'Generate a picture of a cat' },
    {
      role: 'assistant',
      content:
        'Here is the cat: ![Cute Cat](generated-images/cat.png)\nAnd HTML: <img src="https://example.com/logo.svg">\n```html\n<img src="${e.data_url}">\n```',
    },
    // Tool returns both relativePath and absolute path to the same screenshot
    {
      role: 'tool',
      toolName: 'browser_screenshot',
      content: JSON.stringify({
        success: true,
        relativePath: '.harness/screenshots/shot1.png',
        path: 'D:\\D\\Windows Harness\\.harness\\screenshots\\shot1.png',
      }),
    },
    // Duplicate reference should be de-duped
    { role: 'assistant', content: 'Here is the same cat again: ![Cat](generated-images/cat.png)' },
  ];

  const extracted = extractImagesFromHistory(sampleHistory);
  assert.equal(extracted.length, 3);
  assert.equal(extracted[0].fileName, 'cat.png');
  assert.equal(extracted[0].src, '/generated-images/cat.png');
  assert.equal(extracted[1].fileName, 'logo.svg');
  assert.equal(extracted[1].src, 'https://example.com/logo.svg');
  assert.equal(extracted[2].fileName, 'shot1.png');
  assert.equal(extracted[2].src, '/.harness/screenshots/shot1.png');
});

test('Tool output parsing formats automated image preview for browser_screenshot', () => {
  function formatToolOutputContent(name, result) {
    if (typeof result === 'string') {
      const trimmed = result.trim();
      if ((trimmed.startsWith('{') && trimmed.endsWith('}')) || (trimmed.startsWith('[') && trimmed.endsWith(']'))) {
        try {
          result = JSON.parse(trimmed);
        } catch (_) {}
      }
    }
    let imageCandPath = null;
    if (name === 'browser_screenshot') {
      imageCandPath =
        (result && (result.relativePath || result.path || result.previewUrl)) ||
        (typeof result === 'string' ? result : '');
    }
    if (imageCandPath) {
      return `<div class="chat-image-card"><img src="${imageCandPath}"></div>`;
    }
    if (typeof result === 'string') return `<div>${result}</div>`;
    return `<div>output</div>`;
  }

  // JSON stringified tool output (like loaded from history)
  const jsonOutput = JSON.stringify({ success: true, relativePath: '.harness/screenshots/screen_test.png' });
  const htmlFromString = formatToolOutputContent('browser_screenshot', jsonOutput);
  assert.ok(htmlFromString.includes('chat-image-card'));
  assert.ok(htmlFromString.includes('.harness/screenshots/screen_test.png'));

  // Object tool output (live run)
  const htmlFromObj = formatToolOutputContent('browser_screenshot', {
    success: true,
    relativePath: '.harness/screenshots/screen_test.png',
  });
  assert.ok(htmlFromObj.includes('chat-image-card'));
});
