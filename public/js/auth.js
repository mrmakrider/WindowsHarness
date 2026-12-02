// Username/password authentication UI.
(function () {
  // ── Global 401 interceptor ─────────────────────────────────────────────
  // Any protected API that returns `401 { error: 'login_required' }` (e.g.
  // /api/history, /api/sessions, /api/history/stats) reliably surfaces the
  // sign-in modal + a toast, no matter which module made the call or when the
  // session expired. Logins with bad credentials return a *different* 401
  // body, so those are left untouched.
  let authInterceptorInstalled = false;
  let lastAuthPromptAt = 0;

  async function safeJson(res) {
    try {
      return await res.clone().json();
    } catch (e) {
      return null;
    }
  }

  // T1.5d: when the migration substrate is active, route auth through the
  // apiClient (cookie/CSRF parity, 401 one-retry, ApiError normalization).
  // Falls back to the legacy fetch path otherwise.
  function getMigrationApi() {
    const s = window.__harnessSubstrate__;
    return s && s.api && typeof s.api.post === 'function' ? s.api : null;
  }

  function getCsrfCookie() {
    const match = document.cookie.match(/(?:^|;\s*)XSRF-TOKEN=([^;]+)/);
    return match ? decodeURIComponent(match[1]) : '';
  }

  function installAuthInterceptor() {
    if (authInterceptorInstalled) return;
    authInterceptorInstalled = true;
    const originalFetch = window.fetch.bind(window);
    window.fetch = async (input, init = {}) => {
      // Auto-inject X-XSRF-TOKEN for state-changing requests
      const method = (init.method || (input instanceof Request ? input.method : 'GET')).toUpperCase();
      if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) {
        const csrfToken = getCsrfCookie();
        if (csrfToken) {
          if (input instanceof Request) {
            input.headers.set('X-XSRF-TOKEN', csrfToken);
          } else {
            init.headers = init.headers || {};
            if (init.headers instanceof Headers) {
              init.headers.set('X-XSRF-TOKEN', csrfToken);
            } else if (Array.isArray(init.headers)) {
              init.headers.push(['X-XSRF-TOKEN', csrfToken]);
            } else {
              init.headers['X-XSRF-TOKEN'] = csrfToken;
            }
          }
        }
      }

      const res = await originalFetch(input, init);
      if (res.status === 401 && res.url && !/\/api\/auth\/(login|register|logout)/.test(res.url)) {
        const body = await safeJson(res);
        if (body && body.error === 'login_required') {
          const now = Date.now();
          if (now - lastAuthPromptAt > 5000) {
            lastAuthPromptAt = now;
            if (typeof openAuthModal === 'function') openAuthModal();
            if (typeof showToast === 'function') {
              showToast('Sign in required to access conversations', 'warning', 6000);
            }
          }
        }
      }
      return res;
    };
  }
  let authUserAuthenticated = false;

  function setAuthUI(user) {
    authUserAuthenticated = Boolean(user);
    const btn = document.getElementById('authUserBtn');
    if (!btn) return;
    if (user) {
      btn.textContent = '';
      const chip = document.createElement('span');
      chip.className = 'auth-user-chip';
      chip.textContent = user.username + '  ⏻';
      btn.appendChild(chip);
      btn.title = `${user.username} — click to sign out`;
      btn.setAttribute('aria-label', `${user.username} - Sign out`);
      btn.onclick = async () => {
        try {
          const api = getMigrationApi();
          if (api) {
            await api.post('/api/auth/logout');
          } else {
            await fetch('/api/auth/logout', { method: 'POST' });
          }
        } catch (e) {}
        try {
          sessionStorage.clear();
        } catch (_) {}
        window.location.reload();
      };
    } else {
      btn.textContent = 'Sign in';
      btn.title = 'Sign in to access your conversations';
      btn.setAttribute('aria-label', 'Sign in');
      btn.onclick = () => openAuthModal();
    }
  }

  function openAuthModal() {
    const ov = document.getElementById('authOverlay');
    if (ov) {
      ov.classList.remove('hidden');
      setMode(document.querySelector('.auth-tab.active')?.dataset.authmode || 'login');
    }
  }

  function closeAuthModal() {
    const ov = document.getElementById('authOverlay');
    if (ov) ov.classList.add('hidden');
  }

  function setMode(mode) {
    document.querySelectorAll('.auth-tab').forEach(t => t.classList.toggle('active', t.dataset.authmode === mode));
    const title = document.getElementById('authTitle');
    const subtitle = document.querySelector('.auth-subtitle');
    const hint = document.querySelector('.auth-hint');
    const submit = document.getElementById('authSubmitBtn');
    const err = document.getElementById('authError');
    if (err) err.textContent = '';
    if (mode === 'register') {
      if (title) title.textContent = 'Create your account';
      if (subtitle) subtitle.textContent = 'Your existing restored history will be attached to this account.';
      if (hint)
        hint.textContent =
          'Password must be at least 8 characters. After creating your account you will be signed in automatically.';
      if (submit) submit.textContent = 'Create Account';
    } else {
      if (title) title.textContent = 'Welcome back';
      if (subtitle) subtitle.textContent = 'Sign in to access your conversations.';
      if (hint) hint.textContent = 'New here? Choose “Create Account” above.';
      if (submit) submit.textContent = 'Sign In';
    }
  }

  async function submitAuth(e) {
    e.preventDefault();
    const mode = document.querySelector('.auth-tab.active')?.dataset.authmode || 'login';
    const username = document.getElementById('authUsername').value.trim();
    const password = document.getElementById('authPassword').value;
    const errEl = document.getElementById('authError');
    if (errEl) errEl.textContent = '';
    if (!username || !password) {
      if (errEl) errEl.textContent = 'Enter both username and password.';
      return;
    }
    if (mode === 'register' && password.length < 8) {
      if (errEl) errEl.textContent = 'Password must be at least 8 characters.';
      return;
    }
    try {
      const api = getMigrationApi();
      let r;
      let data;
      if (api) {
        try {
          data = await api.post(`/api/auth/${mode}`, { username, password });
          r = { ok: true };
        } catch (e) {
          data = (e && e.body) || { error: (e && e.message) || 'Authentication failed.' };
          r = { ok: false };
        }
      } else {
        r = await fetch(`/api/auth/${mode}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username, password }),
        });
        data = await r.json().catch(() => ({}));
      }
      if (!r.ok) {
        if (errEl) errEl.textContent = data.error || 'Authentication failed.';
        return;
      }
      try {
        sessionStorage.clear();
      } catch (_) {}
      window.location.reload();
    } catch (err) {
      if (errEl) errEl.textContent = 'Network error: ' + err.message;
    }
  }

  function setupAuth() {
    if (window.ModalManager) {
      window.ModalManager.registerModal('authOverlay', () => {
        if (authUserAuthenticated) closeAuthModal();
      });
    }
    installAuthInterceptor();
    const form = document.getElementById('authForm');
    if (form) form.addEventListener('submit', submitAuth);
    document.querySelectorAll('.auth-tab').forEach(t => t.addEventListener('click', () => setMode(t.dataset.authmode)));

    const api = getMigrationApi();
    if (api) {
      return api
        .get('/api/auth/me')
        .then(d => {
          setAuthUI(d.user);
          if (!d.user) openAuthModal();
          return { authenticated: Boolean(d.user), user: d.user || null };
        })
        .catch(() => {
          setAuthUI(null);
          openAuthModal();
          return { authenticated: false, user: null };
        });
    }
    return fetch('/api/auth/me')
      .then(r => r.json())
      .then(d => {
        setAuthUI(d.user);
        if (!d.user) openAuthModal();
        return { authenticated: Boolean(d.user), user: d.user || null };
      })
      .catch(() => {
        setAuthUI(null);
        openAuthModal();
        return { authenticated: false, user: null };
      });
  }

  window.setupAuth = setupAuth;
  window.openAuthModal = openAuthModal;
  window.closeAuthModal = closeAuthModal;
})();
