// Username/password authentication UI.
(function () {
  function setAuthUI(user) {
    const btn = document.getElementById('authUserBtn');
    if (!btn) return;
    if (user) {
      btn.textContent = '';
      const chip = document.createElement('span');
      chip.className = 'auth-user-chip';
      chip.textContent = user.username + '  ⏻';
      btn.appendChild(chip);
      btn.title = `${user.username} — click to sign out`;
      btn.onclick = async () => {
        try {
          await fetch('/api/auth/logout', { method: 'POST' });
        } catch (e) {}
        window.location.reload();
      };
    } else {
      btn.textContent = 'Sign in';
      btn.title = 'Sign in to access your conversations';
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
      if (hint) hint.textContent = 'After creating your account you will be signed in automatically.';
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
    try {
      const r = await fetch(`/api/auth/${mode}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password }),
      });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) {
        if (errEl) errEl.textContent = data.error || 'Authentication failed.';
        return;
      }
      window.location.reload();
    } catch (err) {
      if (errEl) errEl.textContent = 'Network error: ' + err.message;
    }
  }

  function setupAuth() {
    const form = document.getElementById('authForm');
    if (form) form.addEventListener('submit', submitAuth);
    document.querySelectorAll('.auth-tab').forEach(t => t.addEventListener('click', () => setMode(t.dataset.authmode)));

    fetch('/api/auth/me')
      .then(r => r.json())
      .then(d => {
        setAuthUI(d.user);
        if (!d.user) openAuthModal();
      })
      .catch(() => {
        setAuthUI(null);
        openAuthModal();
      });
  }

  window.setupAuth = setupAuth;
  window.openAuthModal = openAuthModal;
})();
