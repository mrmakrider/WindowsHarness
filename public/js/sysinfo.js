// Upstream Repo Synchronization Tab
function setupUpstreamSync() {
  document.getElementById('checkUpdatesBtn').onclick = checkUpstreamStatus;
  const previewBtn = document.getElementById('previewSyncBtn');
  if (previewBtn) previewBtn.onclick = previewUpstream;
  document.getElementById('syncNowBtn').onclick = syncUpstreamNow;
}

async function checkUpstreamStatus() {
  const statusEl = document.getElementById('upstreamStatusText');
  const dot = document.querySelector('.sync-dot');
  const localShaEl = document.getElementById('localShaText');
  const remoteShaEl = document.getElementById('remoteShaText');
  const badgeEl = document.getElementById('syncStatusBadge');
  const commitsList = document.getElementById('upstreamCommitsList');

  try {
    const res = await fetch('/api/upstream/status');
    const data = await res.json();

    localShaEl.textContent = data.localShortSha || 'Unknown';
    remoteShaEl.textContent = data.latestRemoteShortSha || 'Unknown';

    if (data.hasUpdate) {
      dot.className = 'sync-dot update-available';
      statusEl.textContent = `Update available (${data.commitsBehind} behind)`;
      badgeEl.innerHTML = `<span style="color:var(--warning)">⚠️ Update Available</span>`;
      document.getElementById('updateBadge').classList.remove('hidden');
    } else {
      dot.className = 'sync-dot';
      statusEl.textContent = 'Repo: Up to date';
      badgeEl.innerHTML = `<span style="color:var(--success)">✓ Up to Date</span>`;
      document.getElementById('updateBadge').classList.add('hidden');
    }

    if (data.recentCommits && commitsList) {
      commitsList.innerHTML = '';
      data.recentCommits.forEach(c => {
        const row = document.createElement('div');
        row.className = 'commit-row';
        row.innerHTML = `
          <div class="commit-left">
            <span class="commit-sha">${c.shortSha}</span>
            <span style="font-weight:500;">${escapeHtml(c.title)}</span>
          </div>
          <span style="color:var(--text-dim); font-size:11px;">${new Date(c.date).toLocaleDateString()} by ${escapeHtml(c.author)}</span>
        `;
        commitsList.appendChild(row);
      });
    }
  } catch (err) {
    console.error('Failed to check upstream:', err);
  }
}

async function previewUpstream() {
  const btn = document.getElementById('previewSyncBtn');
  if (btn) {
    btn.disabled = true;
    btn.textContent = 'Checking…';
  }
  try {
    const res = await fetch('/api/upstream/preview', { method: 'POST' });
    const p = await res.json();
    renderUpstreamPreview(p);
  } catch (err) {
    const body = document.getElementById('previewBody');
    const box = document.getElementById('previewBox');
    if (body) body.innerHTML = `<span style="color:var(--err)">Preview failed: ${escapeHtml(err.message)}</span>`;
    if (box) box.style.display = 'block';
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = 'Preview Sync';
    }
  }
}

function renderUpstreamPreview(p) {
  const previewBox = document.getElementById('previewBox');
  const body = document.getElementById('previewBody');
  const divergeRow = document.getElementById('divergeRow');
  if (!previewBox || !body) return;
  previewBox.style.display = 'block';
  if (divergeRow) divergeRow.style.display = 'flex';

  const aheadEl = document.getElementById('aheadBadge');
  const behindEl = document.getElementById('behindBadge');
  if (aheadEl) aheadEl.textContent = `Local ahead: ${p.ahead ?? '?'}`;
  if (behindEl) behindEl.textContent = `Behind upstream: ${p.behind ?? '?'}`;

  let html = '';
  if (p.error) {
    html += `<div style="color:var(--err); margin-bottom:8px;">${escapeHtml(p.error)}</div>`;
  }
  if (p.upToDate) {
    html += `<div style="color:var(--success);">✓ Local branch is up to date with ${escapeHtml(p.remoteRef || 'upstream')}.</div>`;
  }
  if (p.workingTreeDirty) {
    html += `<div style="color:var(--warning); margin-bottom:6px;">⚠️ Working tree has ${p.workingTreeChangeCount} uncommitted change(s). Sync will refuse until these are committed/stashed (or forced).</div>`;
  }
  if (p.diverged) {
    html += `<div style="color:var(--warning); margin-bottom:6px;">⚠️ Diverged (${p.ahead} local / ${p.behind} upstream). A fast-forward is not possible; rebase or force.</div>`;
  } else if (p.canFastForward && p.incomingCount > 0) {
    html += `<div style="color:var(--success); margin-bottom:6px;">✓ Fast-forward available — pull ${p.incomingCount} commit(s).</div>`;
  } else if (p.localOnly) {
    html += `<div style="color:var(--text-3); margin-bottom:6px;">ℹ️ Local-only commits (${p.ahead}) — nothing to pull.</div>`;
  }

  if (p.incomingCommits && p.incomingCommits.length > 0) {
    html += `<h3 style="margin:8px 0 6px; font-size:13px;">Incoming commits (${p.incomingCount})</h3><div class="commits-list">`;
    p.incomingCommits.forEach(c => {
      html += `<div class="commit-row"><span class="commit-sha">${escapeHtml(c.shortSha)}</span><span style="font-weight:500;">${escapeHtml(c.title)}</span></div>`;
    });
    html += '</div>';
  }
  body.innerHTML = html;
}

async function syncUpstreamNow() {
  const btn = document.getElementById('syncNowBtn');
  if (btn) {
    btn.disabled = true;
    btn.textContent = 'Preparing…';
  }
  try {
    // 1. Dry-run preview before applying anything.
    const pvRes = await fetch('/api/upstream/preview', { method: 'POST' });
    const pv = await pvRes.json();
    renderUpstreamPreview(pv);

    if (pv.error) {
      showToast(`Sync unavailable: ${pv.error}`, 'error');
      return;
    }
    if (pv.upToDate) {
      showToast('Already up to date.', 'info');
      return;
    }

    if (pv.workingTreeDirty || pv.diverged) {
      const reason = pv.workingTreeDirty ? 'uncommitted changes' : 'divergent history';
      const ok = await showConfirm(`Sync is blocked by ${reason}. Force it anyway? (Not recommended.)`, {
        title: 'Sync Blocked',
        danger: true,
        okText: 'Force Sync',
      });
      if (!ok) return;
      await doSync(true);
    } else {
      const ok = await showConfirm(
        pv.incomingCommits.length
          ? `Fast-forward pull ${pv.incomingCount} upstream commit(s)?`
          : 'Apply upstream sync?',
        { title: 'Confirm Sync', okText: 'Sync' },
      );
      if (!ok) return;
      await doSync(false);
    }
  } catch (err) {
    showToast(`Sync error: ${err.message}`, 'error');
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = 'Sync Upstream Now';
    }
  }
}

async function doSync(force) {
  const res = await fetch('/api/upstream/sync', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ force: !!force }),
  });
  const data = await res.json();
  if (data.success) {
    showToast(`Upstream synchronized! Updated to ${data.updatedSha?.substring(0, 7)}`, 'success');
    await checkUpstreamStatus();
  } else if (data.safeAbort) {
    showToast(data.error || 'Sync aborted for safety.', 'warning');
    renderUpstreamPreview(data.preview);
  } else {
    showToast(data.error || 'Sync failed.', 'error');
  }
}

function handleUpstreamAlert(status) {
  checkUpstreamStatus();
}

// Doctor Self-Diagnostics Tab
function setupDoctor() {
  document.getElementById('runDoctorBtn').onclick = runDoctorDiagnostics;
  const overviewBtn = document.getElementById('overviewBtn');
  if (overviewBtn) overviewBtn.onclick = loadCapabilityOverview;
  const scanStorageBtn = document.getElementById('scanStorageBtn');
  if (scanStorageBtn) scanStorageBtn.onclick = () => runStorageInventory(true);
  const kindEl = document.getElementById('autoKind');
  const everyEl = document.getElementById('autoEvery');
  const syncAutomationInput = () => {
    if (!kindEl || !everyEl) return;
    if (kindEl.value === 'daily') {
      everyEl.type = 'time';
      everyEl.removeAttribute('min');
      everyEl.step = '60';
      if (!/^\d{2}:\d{2}$/.test(everyEl.value)) everyEl.value = '09:00';
      everyEl.title = 'Time of day (HH:MM)';
    } else {
      everyEl.type = 'number';
      everyEl.min = '1000';
      everyEl.step = '1000';
      if (!Number(everyEl.value) || /^\d{2}:\d{2}$/.test(everyEl.value)) everyEl.value = '60000';
      everyEl.title = 'Interval in milliseconds (e.g. 60000)';
    }
  };
  if (kindEl) {
    kindEl.onchange = syncAutomationInput;
    syncAutomationInput();
  }
  const addBtn = document.getElementById('autoAddBtn');
  if (addBtn) addBtn.onclick = addAutomation;
  const planBtn = document.getElementById('autoPlanBtn');
  if (planBtn) planBtn.onclick = planAutomationFromNaturalLanguage;
  renderAutomations();
}

async function planAutomationFromNaturalLanguage() {
  const inputEl = document.getElementById('autoPlanInput');
  const instruction = inputEl?.value.trim();
  if (!instruction) {
    showToast('Enter a schedule description (e.g. "every weekday at 9am")', 'warning');
    return;
  }
  try {
    const res = await fetch('/api/automations/plan', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ instruction }),
    });
    const data = await res.json();
    if (!res.ok || !data.ok) throw new Error(data.error || 'Could not parse schedule');
    const s = data.schedule;
    const kindEl = document.getElementById('autoKind');
    const everyEl = document.getElementById('autoEvery');
    if (kindEl) kindEl.value = s.kind || 'daily';
    if (everyEl) {
      if (s.kind === 'cron') everyEl.value = s.cron;
      else if (s.kind === 'daily') everyEl.value = s.at || '09:00';
      else if (s.kind === 'hourly') everyEl.value = String(s.everyHours || 1);
      else everyEl.value = String(s.everyMs || 60000);
    }
    showToast(`Planned schedule: ${s.summary || s.kind}`, 'success');
  } catch (err) {
    showToast(err.message, 'error');
  }
}

function automationKindLabel(s) {
  if (!s) return '';
  if (s.kind === 'daily') return `daily @ ${escapeHtml(s.at)}`;
  if (s.kind === 'hourly') return `every ${s.everyHours || 1}h`;
  if (s.kind === 'cron') return `cron (${escapeHtml(s.cron)})`;
  if (s.kind === 'once') return `once @ ${new Date(s.at).toLocaleString()}`;
  return `every ${Math.round((s.everyMs || 0) / 1000)}s`;
}

async function renderAutomations() {
  const el = document.getElementById('automationsList');
  if (!el) return;
  try {
    const res = await fetch('/api/automations');
    const list = await res.json();
    if (!Array.isArray(list) || list.length === 0) {
      el.innerHTML = '<p style="color:var(--text-muted);">No automations yet. Add one above.</p>';
      return;
    }
    el.innerHTML = list
      .map(
        a => `
        <div style="display:flex; justify-content:space-between; align-items:center; border:1px solid var(--border-color); border-radius:8px; padding:6px 10px; margin-bottom:6px;">
          <div style="min-width:0;">
            <div style="font-weight:600;">${escapeHtml(a.name)}</div>
            <div style="font-size:12px; color:var(--text-muted);">
              ${automationKindLabel(a.schedule)} · ${a.enabled ? 'enabled' : 'disabled'} · status: ${escapeHtml(a.lastStatus)}
              · next: ${a.nextRunAt ? new Date(a.nextRunAt).toLocaleString() : '—'}
            </div>
          </div>
          <button class="btn-text-action danger" data-action="delete-automation" data-id="${escapeHtml(String(a.id))}">Delete</button>
        </div>`,
      )
      .join('');
  } catch (err) {
    el.innerHTML = `<p style="color:var(--danger);">Failed to load automations: ${escapeHtml(err.message)}</p>`;
  }
}

async function addAutomation() {
  const nameEl = document.getElementById('autoName');
  const promptEl = document.getElementById('autoPrompt');
  const kindEl = document.getElementById('autoKind');
  const everyEl = document.getElementById('autoEvery');
  const prompt = promptEl.value.trim();
  if (!prompt) {
    showToast('Enter a prompt to schedule', 'warning');
    return;
  }
  const kind = kindEl.value;
  const rawVal = everyEl.value.trim();
  const schedule =
    kind === 'daily'
      ? { kind: 'daily', at: rawVal || '09:00' }
      : kind === 'hourly'
        ? { kind: 'hourly', everyHours: Math.max(1, Number(rawVal) || 1), everyMs: Math.max(1, Number(rawVal) || 1) * 3600000 }
        : kind === 'cron'
          ? { kind: 'cron', cron: rawVal || '0 9 * * 1-5' }
          : { kind: 'interval', everyMs: Math.max(1000, Number(rawVal) || 60000) };
  const name = nameEl.value.trim() || 'Automation';
  try {
    const res = await fetch('/api/automations', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, prompt, schedule }),
    });
    if (!res.ok) throw new Error((await res.json()).error || 'create failed');
    nameEl.value = '';
    promptEl.value = '';
    showToast('Automation scheduled', 'success');
    renderAutomations();
  } catch (err) {
    showToast(`Failed to schedule: ${err.message}`, 'error');
  }
}

async function deleteAutomation(id) {
  try {
    await fetch(`/api/automations/${encodeURIComponent(id)}`, { method: 'DELETE' });
    renderAutomations();
  } catch (err) {
    showToast(`Delete failed: ${err.message}`, 'error');
  }
}

async function loadCapabilityOverview() {
  const out = document.getElementById('overviewResults');
  if (!out) return;
  out.innerHTML = '<div class="loading-spinner">Gathering capability overview...</div>';
  try {
    const res = await fetch('/api/diagnostics/overview');
    const d = await res.json();

    const sys = d.systemInfo && d.systemInfo.nodeVersion ? d.systemInfo : {};
    const git = d.git && (d.git.branch || d.git.currentBranch) ? d.git : {};
    const br = git.branch || git.currentBranch || 'n/a';
    const clean = git.clean ? 'clean' : 'dirty';

    const skillNames = (d.skills && d.skills.names) || [];
    const skillsChips =
      skillNames.length > 0
        ? skillNames.map(s => `<span class="chip-btn" style="margin:2px;">${escapeHtml(s)}</span>`).join('')
        : '<span style="color:var(--text-muted);">none registered</span>';

    const toolChips = ((d.tools && d.tools.list) || [])
      .slice(0, 60)
      .map(t => `<span class="chip-btn" style="margin:2px;">${escapeHtml(t.name)}</span>`)
      .join('');

    const act = d.activity || {};
    const cost = d.cost || {};

    out.innerHTML = `
      <div style="display:grid; grid-template-columns:1fr; gap:10px; margin-top:12px;">
        <div style="display:flex; flex-wrap:wrap; gap:10px;">
          <div class="stats-pill">Node ${escapeHtml(d.nodeVersion || '')}</div>
          <div class="stats-pill">Workspace: ${escapeHtml(d.workspace || '')}</div>
          <div class="stats-pill">Branch: ${escapeHtml(br)} (${escapeHtml(clean)})</div>
          ${sys.cpuCount ? `<div class="stats-pill">CPU ${escapeHtml(String(sys.cpuCount))} cores</div>` : ''}
          ${sys.totalMemoryGB ? `<div class="stats-pill">RAM ${escapeHtml(String(sys.totalMemoryGB))} GB</div>` : ''}
          <div class="stats-pill">Sessions: ${escapeHtml(String(d.sessionsCount ?? 'n/a'))}</div>
        </div>

        <div>
          <div style="font-weight:600; margin-bottom:4px;">🧰 Tools (${d.tools ? d.tools.count : 0})</div>
          <div>${toolChips || '<span style="color:var(--text-muted);">none</span>'}</div>
        </div>

        <div>
          <div style="font-weight:600; margin-bottom:4px;">🧠 Skills (${d.skills ? d.skills.count : 0})</div>
          <div>${skillsChips}</div>
        </div>

        <div style="display:flex; flex-wrap:wrap; gap:10px;">
          <div class="stats-pill">Activity events: ${act.totalEvents ?? 0}</div>
          <div class="stats-pill">Success rate: ${act.successRate ?? 100}%</div>
          <div class="stats-pill">Avg duration: ${act.avgDurationMs ?? 0}ms</div>
          ${cost.totalUsd != null ? `<div class="stats-pill">Cost: ${cost.totalUsd.toFixed(4)}</div>` : ''}
        </div>
      </div>`;
  } catch (err) {
    out.innerHTML = `<div style="color:var(--danger)">Overview failed: ${escapeHtml(err.message)}</div>`;
  }
}

async function runDoctorDiagnostics() {
  const out = document.getElementById('doctorResults');
  out.innerHTML = '<div class="loading-spinner">Running diagnostic checks...</div>';
  try {
    const res = await fetch('/api/doctor');
    const data = await res.json();
    const checks = data.checks || {};
    let html = `<table style="width:100%; border-collapse:collapse; margin-top:12px;">
      <tr style="border-bottom:1px solid var(--border-color); text-align:left; color:var(--text-muted); font-size:12px;">
        <th style="padding:8px;">Component</th>
        <th style="padding:8px;">Status</th>
        <th style="padding:8px;">Details</th>
      </tr>`;

    for (const key of Object.keys(checks)) {
      const c = checks[key];
      const isOk = c.status === 'OK' || c.exists;
      html += `
        <tr style="border-bottom:1px solid var(--border-color); font-size:13px;">
          <td style="padding:8px; font-weight:600; text-transform:capitalize;">${escapeHtml(key)}</td>
          <td style="padding:8px; color:${isOk ? 'var(--success)' : 'var(--danger)'};">${isOk ? '✓ PASS' : '✗ ' + escapeHtml(c.status || 'FAIL')}</td>
          <td style="padding:8px; font-family:var(--font-mono); font-size:12px; color:var(--text-muted);">${escapeHtml(c.version || c.path || c.error || '')}</td>
        </tr>
      `;
    }
    html += `</table>`;
    out.innerHTML = html;
  } catch (err) {
    out.innerHTML = `<div style="color:var(--danger)">Doctor execution failed: ${escapeHtml(err.message)}</div>`;
  }
}

function formatStorageBytes(bytes) {
  if (bytes == null || isNaN(bytes) || bytes < 0) return '0 B';
  if (bytes === 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.floor(Math.log(bytes) / Math.log(1024));
  const val = bytes / Math.pow(1024, i);
  return `${val.toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}

async function runStorageInventory(forceRefresh = false) {
  const out = document.getElementById('storageResults');
  const btn = document.getElementById('scanStorageBtn');
  if (!out) return;
  if (btn) {
    btn.disabled = true;
    btn.textContent = 'Scanning Disk…';
  }
  out.innerHTML = '<div class="loading-spinner">Scanning storage categories and computing file deduplication...</div>';

  try {
    const res = await fetch(`/api/storage/inventory${forceRefresh ? '?refresh=true' : ''}`);
    const data = await res.json();

    if (data.error) {
      out.innerHTML = `<div style="color:var(--danger)">Storage scan failed: ${escapeHtml(data.error)}</div>`;
      return;
    }

    const cats = data.categories || {};
    const totalBytes = data.totalBytes || 0;
    const totalFiles = data.totalFiles || 0;

    // Build category bar segments
    const catKeys = [
      { key: 'APP_DATA', cls: 'app_data', label: 'App Data', color: '#3b82f6' },
      { key: 'WORKSPACES', cls: 'workspaces', label: 'Workspaces', color: '#8b5cf6' },
      { key: 'PLUGINS', cls: 'plugins', label: 'Plugins', color: '#10b981' },
      { key: 'SKILLS', cls: 'skills', label: 'Skills', color: '#f59e0b' },
      { key: 'LOCAL_MODELS', cls: 'local_models', label: 'Models', color: '#ec4899' },
      { key: 'CACHES', cls: 'caches', label: 'Caches', color: '#06b6d4' },
    ];

    let barHtml = '';
    for (const c of catKeys) {
      const b = cats[c.key]?.bytes || 0;
      if (b > 0 && totalBytes > 0) {
        const pct = Math.max(1, (b / totalBytes) * 100);
        barHtml += `<div class="storage-bar-seg ${c.cls}" style="width:${pct.toFixed(1)}%;" title="${c.label}: ${formatStorageBytes(b)}"></div>`;
      }
    }

    let cardsHtml = '';
    for (const c of catKeys) {
      const catData = cats[c.key] || { bytes: 0, files: 0 };
      cardsHtml += `
        <div class="storage-cat-card">
          <div class="storage-cat-header">
            <span class="storage-cat-dot" style="background:${c.color};"></span>
            <span>${c.label}</span>
          </div>
          <div class="storage-cat-bytes">${formatStorageBytes(catData.bytes)}</div>
          <div class="storage-cat-files">${(catData.files || 0).toLocaleString()} files</div>
        </div>
      `;
    }

    // Largest Consumers
    const largest = data.largest || [];
    let largestHtml = '';
    if (largest.length > 0) {
      largestHtml = `
        <div class="storage-section-title">
          <span>📦 Top Storage Consumers</span>
          <span style="font-size:12px; font-weight:normal; color:var(--text-3);">${largest.length} items</span>
        </div>
        <table class="storage-table">
          <thead>
            <tr>
              <th>Item / Path</th>
              <th>Category</th>
              <th>Files</th>
              <th style="text-align:right;">Size</th>
            </tr>
          </thead>
          <tbody>
            ${largest
              .slice(0, 15)
              .map(
                it => `
              <tr>
                <td>
                  <div style="font-weight:600; color:var(--text-1);">${escapeHtml(it.title || it.name)}</div>
                  <div style="font-size:11px; color:var(--text-3); font-family:var(--font-mono);">${escapeHtml(it.path || it.key)}</div>
                </td>
                <td><span class="chip-btn" style="font-size:11px;">${escapeHtml(it.category)}</span></td>
                <td>${(it.files || 0).toLocaleString()}</td>
                <td style="text-align:right; font-weight:600; font-family:var(--font-mono); color:var(--text-1);">${formatStorageBytes(it.bytes)}</td>
              </tr>`,
              )
              .join('')}
          </tbody>
        </table>
      `;
    }

    // Cleanup Candidates
    const candidates = data.candidates || [];
    let cleanupHtml = '';
    if (candidates.length > 0) {
      cleanupHtml = `
        <div class="storage-section-title">
          <span>🧹 Safe Cleanup Candidates</span>
          <span style="font-size:12px; font-weight:normal; color:var(--warning);">${candidates.length} candidate(s) ready</span>
        </div>
        <div class="storage-cleanup-list">
          ${candidates
            .map(
              cand => `
            <div class="storage-candidate-item">
              <div class="storage-candidate-left">
                <input type="checkbox" class="storage-candidate-check" value="${escapeHtml(cand.id)}" checked />
                <div>
                  <div class="storage-candidate-title">${escapeHtml(cand.title)}</div>
                  <div class="storage-candidate-detail">${escapeHtml(cand.detail)}</div>
                  <div style="font-size:11px; font-family:var(--font-mono); color:var(--text-3); margin-top:2px;">Target: ${escapeHtml(cand.target)}</div>
                </div>
              </div>
              <div class="storage-candidate-right">
                <span class="storage-candidate-size">${formatStorageBytes(cand.bytes)}</span>
                <span style="font-size:11px; color:var(--text-3);">${(cand.files || 0).toLocaleString()} files</span>
              </div>
            </div>`,
            )
            .join('')}
        </div>
        <div class="storage-cleanup-actions">
          <button class="btn-text-action" id="btnSelectAllCandidates">Toggle All</button>
          <button class="btn-primary danger" id="btnRunStorageCleanup">Clean Selected Storage</button>
        </div>
      `;
    } else {
      cleanupHtml = `
        <div class="storage-section-title">
          <span>🧹 Storage Cleanup</span>
        </div>
        <div style="padding:14px; background:var(--bg-panel); border:1px solid var(--border-color); border-radius:10px; color:var(--success); font-size:13px;">
          ✓ No reclaimable scratch, test repos, or stale caches found.
        </div>
      `;
    }

    out.innerHTML = `
      <div class="storage-summary-banner">
        <div>
          <div class="storage-stat-title">Total Storage Tracked</div>
          <div class="storage-stat-value">${formatStorageBytes(totalBytes)}</div>
        </div>
        <div>
          <div class="storage-stat-title">Total Files</div>
          <div class="storage-stat-value">${totalFiles.toLocaleString()}</div>
        </div>
        <div>
          <div class="storage-stat-title">Status</div>
          <div class="storage-stat-value" style="font-size:14px; color:${data.timedOut ? 'var(--warning)' : 'var(--success)'};">
            ${data.timedOut ? '⚠️ Scan Timed Out (Partial)' : '✓ Verified Complete'}
          </div>
        </div>
      </div>

      <div class="storage-bar-container">
        <div class="storage-bar">${barHtml || '<div class="storage-bar-seg" style="width:100%; background:var(--border-color)"></div>'}</div>
      </div>

      <div class="storage-categories-grid">
        ${cardsHtml}
      </div>

      ${cleanupHtml}
      ${largestHtml}
    `;

    // Wire candidate cleanup action
    const runCleanBtn = document.getElementById('btnRunStorageCleanup');
    if (runCleanBtn) {
      runCleanBtn.onclick = executeStorageCleanup;
    }
    const toggleAllBtn = document.getElementById('btnSelectAllCandidates');
    if (toggleAllBtn) {
      toggleAllBtn.onclick = () => {
        const checks = document.querySelectorAll('.storage-candidate-check');
        const anyUnchecked = Array.from(checks).some(c => !c.checked);
        checks.forEach(c => {
          c.checked = anyUnchecked;
        });
      };
    }
  } catch (err) {
    out.innerHTML = `<div style="color:var(--danger)">Storage scan failed: ${escapeHtml(err.message)}</div>`;
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = 'Re-scan Storage';
    }
  }
}

async function executeStorageCleanup() {
  const checks = document.querySelectorAll('.storage-candidate-check:checked');
  const ids = Array.from(checks).map(c => c.value);

  if (ids.length === 0) {
    if (typeof showToast === 'function') showToast('Please select at least one cleanup candidate', 'warning');
    return;
  }

  const msg = `Are you sure you want to clean ${ids.length} selected storage candidate(s)? This will permanently delete the specified cache or scratch files.`;
  const confirmed =
    typeof showConfirm === 'function'
      ? await showConfirm(msg, { title: 'Clean Storage', okText: 'Clean Selected', danger: true })
      : confirm(msg);
  if (!confirmed) {
    return;
  }

  const btn = document.getElementById('btnRunStorageCleanup');
  if (btn) {
    btn.disabled = true;
    btn.textContent = 'Cleaning…';
  }

  try {
    const res = await fetch('/api/storage/clean', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ candidateIds: ids }),
    });
    const data = await res.json();

    if (data.error) {
      if (typeof showToast === 'function') showToast(`Cleanup failed: ${data.error}`, 'error');
    } else {
      if (typeof showToast === 'function') {
        showToast(
          `Reclaimed ${formatStorageBytes(data.reclaimedBytes)} (${data.deletedFiles} files removed)`,
          'success',
        );
      }
      // Re-scan with force refresh
      runStorageInventory(true);
    }
  } catch (err) {
    if (typeof showToast === 'function') showToast(`Cleanup failed: ${err.message}`, 'error');
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = 'Clean Selected Storage';
    }
  }
}

// Settings Modal & Persistence
