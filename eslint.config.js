// Flat ESLint configuration (ESLint v9+/v10).

// Slice 5 hardening: precise innerHTML governance. Only the render components
// and the sanitize/escape primitives are allowed to touch innerHTML (they do so
// through the sanitize boundary). Everything else in the modern tree (public/src)
// is banned at error severity; legacy classic partials keep a warn-level report.
const harnessPlugin = {
  meta: { name: 'harness-local', version: '1.0.0' },
  rules: {
    'ban-innerhtml': {
      meta: {
        type: 'problem',
        docs: { description: 'Ban innerHTML outside render/components/* and sanitize.js', recommended: false },
        schema: [],
      },
      create(context) {
        const file = (context.filename || '').replace(/\\/g, '/');
        const allowed = /\/render\/components\//.test(file) || /sanitize\.js$/.test(file) || /escape\.js$/.test(file);
        if (allowed) return {};
        const reported = new Set();
        const isInnerHTML = node =>
          node &&
          node.type === 'MemberExpression' &&
          !node.computed &&
          node.property.type === 'Identifier' &&
          node.property.name === 'innerHTML';
        const check = node => {
          if (!reported.has(node)) {
            reported.add(node);
            context.report({
              node,
              message:
                'Ban innerHTML outside render/components/* and sanitize.js; use textContent or route through the sanitizer.',
            });
          }
        };
        return {
          AssignmentExpression(node) {
            if (isInnerHTML(node.left)) check(node.left);
          },
          MemberExpression(node) {
            if (isInnerHTML(node)) check(node);
          },
        };
      },
    },
  },
};

export default [
  {
    ignores: [
      'node_modules/**',
      'dist/**',
      'coverage/**',
      '.harness-data/**',
      '.harness/**',
      'temp_repo/**',
      'src-launcher/**',
      'bin/**',
      'obj/**',
      'MakProject/**',
      'scratch/**',
      'public/vendor/**',
      '*.min.js',
    ],
  },
  {
    files: ['**/*.js'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      globals: {
        process: 'readonly',
        console: 'readonly',
        Buffer: 'readonly',
        URL: 'readonly',
        fetch: 'readonly',
        setTimeout: 'readonly',
        clearTimeout: 'readonly',
        setInterval: 'readonly',
        clearInterval: 'readonly',
        setImmediate: 'readonly',
        clearImmediate: 'readonly',
        __dirname: 'readonly',
        __filename: 'readonly',
        require: 'readonly',
        module: 'readonly',
        exports: 'readonly',
        global: 'readonly',
        AbortController: 'readonly',
        TextEncoder: 'readonly',
        TextDecoder: 'readonly',
        structuredClone: 'readonly',
      },
    },
    rules: {
      'no-unused-vars': ['warn', { ignoreRestSiblings: true }],
      'no-console': 'warn',
      'no-constant-condition': ['error', { checkLoops: false }],
    },
  },
  {
    // Frontend classic <script> partials share one global scope across files,
    // so per-file unused/global detection is unreliable here. Treat them as
    // browser scripts (globals defined across partials) rather than ES modules.
    files: ['public/**/*.js'],
    languageOptions: {
      sourceType: 'script',
      globals: {
        window: 'readonly',
        document: 'readonly',
        localStorage: 'readonly',
        sessionStorage: 'readonly',
        navigator: 'readonly',
        location: 'readonly',
        history: 'readonly',
        WebSocket: 'readonly',
        EventSource: 'readonly',
        fetch: 'readonly',
        setTimeout: 'readonly',
        clearTimeout: 'readonly',
        setInterval: 'readonly',
        clearInterval: 'readonly',
        requestAnimationFrame: 'readonly',
        cancelAnimationFrame: 'readonly',
        matchMedia: 'readonly',
        getComputedStyle: 'readonly',
        console: 'readonly',
        URL: 'readonly',
        URLSearchParams: 'readonly',
        crypto: 'readonly',
        TextEncoder: 'readonly',
        TextDecoder: 'readonly',
        btoa: 'readonly',
        atob: 'readonly',
        structuredClone: 'readonly',
        FileReader: 'readonly',
        Blob: 'readonly',
        File: 'readonly',
        Image: 'readonly',
        Audio: 'readonly',
        DOMParser: 'readonly',
        XMLHttpRequest: 'readonly',
        HTMLElement: 'readonly',
        HTMLInputElement: 'readonly',
        KeyboardEvent: 'readonly',
        MouseEvent: 'readonly',
        Event: 'readonly',
        Node: 'readonly',
        MutationObserver: 'readonly',
        ResizeObserver: 'readonly',
        customElements: 'readonly',
        DragEvent: 'readonly',
        ClipboardEvent: 'readonly',
        FormData: 'readonly',
        IntersectionObserver: 'readonly',
      },
    },
    rules: {
      'no-unused-vars': 'off',
      'no-console': 'warn',
      'no-constant-condition': ['error', { checkLoops: false }],
      // Governance: no raw innerHTML. Route all LLM/tool output rendering through
      // the sanitizer (public/src/ui/sanitizer.js) or use textContent.
      'no-restricted-properties': [
        'warn',
        {
          object: '*',
          property: 'innerHTML',
          message: 'Avoid writing innerHTML; render untrusted LLM/tool output via the sanitizer or textContent.',
        },
      ],
    },
  },
  {
    // public/src/** are ES modules (the modernizing frontend). They are not
    // classic <script> partials, so they get real module parsing + unused-var
    // detection, while keeping the innerHTML governance rule.
    files: ['public/src/**/*.js'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      globals: {
        process: 'readonly',
        console: 'readonly',
        fetch: 'readonly',
        URL: 'readonly',
        URLSearchParams: 'readonly',
        setTimeout: 'readonly',
        clearTimeout: 'readonly',
        AbortController: 'readonly',
        TextEncoder: 'readonly',
        TextDecoder: 'readonly',
        structuredClone: 'readonly',
        localStorage: 'readonly',
        sessionStorage: 'readonly',
      },
    },
    plugins: { harness: harnessPlugin },
    rules: {
      'no-unused-vars': 'warn',
      'no-console': 'warn',
      'no-constant-condition': ['error', { checkLoops: false }],
      'harness/ban-innerhtml': 'error',
    },
  },
];
