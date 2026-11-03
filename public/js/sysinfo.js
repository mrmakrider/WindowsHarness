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
      const ok = await showConfirm(
        `Sync is blocked by ${reason}. Force it anyway? (Not recommended.)`,
        { title: 'Sync Blocked', danger: true, okText: 'Force Sync' },
      );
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
  const addBtn = document.getElementById('autoAddBtn');
  if (addBtn) addBtn.onclick = addAutomation;
  renderAutomations();
}

function automationKindLabel(s) {
  if (!s) return '';
  if (s.kind === 'daily') return `daily @ ${escapeHtml(s.at)}`;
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
          <button class="btn-text-action danger" onclick="deleteAutomation(${JSON.stringify(a.id)})">Delete</button>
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
  const schedule =
    kind === 'daily'
      ? { kind: 'daily', at: everyEl.value.trim() || '09:00' }
      : { kind: 'interval', everyMs: Math.max(1000, Number(everyEl.value) || 60000) };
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
          <div class="stats-pill">Node ${d.nodeVersion}</div>
          <div class="stats-pill">Workspace: ${d.workspace}</div>
          <div class="stats-pill">Branch: ${br} (${clean})</div>
          ${sys.cpuCount ? `<div class="stats-pill">CPU ${sys.cpuCount} cores</div>` : ''}
          ${sys.totalMemoryGB ? `<div class="stats-pill">RAM ${sys.totalMemoryGB} GB</div>` : ''}
          <div class="stats-pill">Sessions: ${d.sessionsCount ?? 'n/a'}</div>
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
          <td style="padding:8px; font-weight:600; text-transform:capitalize;">${key}</td>
          <td style="padding:8px; color:${isOk ? 'var(--success)' : 'var(--danger)'};">${isOk ? '✓ PASS' : '✗ ' + (c.status || 'FAIL')}</td>
          <td style="padding:8px; font-family:var(--font-mono); font-size:12px; color:var(--text-muted);">${c.version || c.path || c.error || ''}</td>
        </tr>
      `;
    }
    html += `</table>`;
    out.innerHTML = html;
  } catch (err) {
    out.innerHTML = `<div style="color:var(--danger)">Doctor execution failed: ${err.message}</div>`;
  }
}

// Settings Modal & Persistence
