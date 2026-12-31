(function () {
  'use strict';
  const TOKEN_KEY = 'gm-lan-session-token-v1';
  let token = sessionStorage.getItem(TOKEN_KEY) || '';
  let currentMe = null;
  let revision = 0;
  let connectionMessage = 'Connecting…';
  let connectionOnline = false;
  let saveMessage = 'No save yet';
  let saveState = 'idle';
  let presenceUsers = [];
  let hasConnectedOnce = false;
  let notePrivacy = {};
  let documentVisibility = {};
  const escapeHtml = (value) => (window.GM?.utils?.escapeHtml
    ? window.GM.utils.escapeHtml(value)
    : String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;'));
  function renderStatus() {
    const status = document.querySelector('.gm-lan-status');
    if (!status) return;
    status.textContent = `${connectionOnline ? 'Connected' : connectionMessage} · ${saveMessage}`;
    status.classList.toggle('is-offline', !connectionOnline);
    status.classList.toggle('is-saving', saveState === 'saving');
    status.classList.toggle('is-save-error', saveState === 'error');
    status.setAttribute('aria-live', 'polite');
    status.title = connectionOnline ? 'LAN connection is active' : 'LAN server connection is unavailable';
  }
  function setConnection(online, message = '') {
    const wasOnline = connectionOnline;
    connectionOnline = Boolean(online);
    connectionMessage = message || (connectionOnline ? 'Connected' : 'Connection lost');
    renderStatus();
    if (connectionOnline) {
      if (hasConnectedOnce && !wasOnline) window.dispatchEvent(new CustomEvent('gm-lan-reconnected'));
      hasConnectedOnce = true;
    }
  }
  window.addEventListener('offline', () => setConnection(false, 'Connection lost'));
  window.addEventListener('online', () => setConnection(false, 'Reconnecting…'));
  function setSave(state, message) {
    saveState = state;
    saveMessage = message;
    renderStatus();
  }
  const isDataWrite = (path, method) => method !== 'GET' && /^\/api\/(file|map|tools|dice-history)(?:\?|$)/.test(path);
  const api = async (path, options = {}) => {
    const method = String(options.method || 'GET').toUpperCase();
    const dataWrite = isDataWrite(path, method);
    if (dataWrite) setSave('saving', 'Saving…');
    try {
      const response = await fetch(path, {
        ...options,
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(options.headers || {}) },
        cache: 'no-store',
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        setConnection(true);
        if (dataWrite) setSave('error', 'Save failed');
        const error = new Error(data.error || `Server request failed (${response.status}).`);
        error.status = response.status;
        if (data.code) error.code = data.code;
        throw error;
      }
      setConnection(true);
      if (dataWrite) setSave('saved', 'Changes saved');
      return data;
    } catch (error) {
      if (error instanceof TypeError) setConnection(false, 'Connection lost');
      if (dataWrite && saveState === 'saving') setSave('error', 'Save failed');
      throw error;
    }
  };
  function addStyles() {
    if (document.getElementById('gm-lan-style')) return;
    const style = document.createElement('style'); style.id = 'gm-lan-style';
    style.textContent = `.gm-lan-dialog{padding:0;border:0;background:transparent;color:var(--text,#f4f5f7);max-width:none;max-height:none;font:15px system-ui}.gm-lan-dialog::backdrop{background:#090d14cc;backdrop-filter:blur(2px)}.gm-lan-card{box-sizing:border-box;width:min(440px,calc(100vw - 32px));padding:24px;border:1px solid var(--line,#404650);border-radius:14px;background:var(--panel,#171b22);box-shadow:0 22px 80px #0009}.gm-lan-card h1{margin:0 0 8px;font-size:23px}.gm-lan-card p{color:var(--muted,#aab3c5);line-height:1.5}.gm-lan-card label{display:block;margin:14px 0 5px;font-size:13px;color:var(--text,#e9edf5)}.gm-lan-card input,.gm-lan-admin input,.gm-lan-admin select{box-sizing:border-box;width:100%;padding:10px;border:1px solid var(--line,#323949);border-radius:8px;background:var(--bg,#0f1115);color:var(--text,#e9edf5)}.gm-lan-card button,.gm-lan-admin button{margin-top:14px;padding:9px 14px;border:1px solid var(--accent-strong,rgba(124,196,255,.45));border-radius:8px;background:var(--accent,rgba(124,196,255,.18));color:var(--text,#e9edf5);cursor:pointer}.gm-lan-card button:hover,.gm-lan-admin button:hover{filter:brightness(1.1)}.gm-lan-card-actions{display:flex;gap:8px;justify-content:flex-end}.gm-lan-card-actions .gm-lan-cancel{border-color:var(--line,#323949);background:var(--panel-2,#202635)}.gm-lan-error{min-height:20px;color:#ffaaa6;margin-top:8px;font-size:13px}.gm-lan-top{position:fixed;z-index:6000;right:12px;bottom:12px;display:flex;align-items:center;gap:6px;flex-wrap:wrap}.gm-lan-top button{padding:6px 10px;border:1px solid var(--line,#323949);border-radius:8px;background:var(--panel,#171b22dd);color:var(--text,#e9edf5);font:12px system-ui;cursor:pointer;white-space:nowrap}.gm-lan-top button:hover{border-color:var(--accent-strong,rgba(124,196,255,.45));background:var(--panel-2,#202635)}.gm-lan-status{max-width:min(55vw,360px);padding:6px 9px;border:1px solid #427550;border-radius:8px;background:#15271dcc;color:#d6f4df;font:12px system-ui;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.gm-lan-status.is-offline{border-color:#a84747;background:#351b1bdc;color:#ffd8d5}.gm-lan-status.is-saving{border-color:#8b7736;color:#fff0b0}.gm-lan-status.is-save-error{border-color:#b74747;color:#ffd0cc}.gm-lan-presence{padding:6px 9px;border:1px solid #55715e;border-radius:8px;background:#15271dcc;color:#d6f4df;font:12px system-ui;white-space:nowrap}@media(max-width:760px){.gm-lan-top{left:8px;right:8px;bottom:calc(8px + env(safe-area-inset-bottom,0px));justify-content:flex-end;flex-wrap:nowrap;gap:4px}.gm-lan-top button,.gm-lan-status,.gm-lan-presence{padding:4px 7px;font-size:11px}.gm-lan-status{flex:0 1 auto;min-width:0;max-width:48vw}}:root[data-theme="light"] .gm-lan-status,:root[data-theme="light"] .gm-lan-presence{border-color:#86efac;background:#f0fdf4;color:#166534}:root[data-theme="light"] .gm-lan-status.is-offline,:root[data-theme="light"] .gm-lan-status.is-save-error{border-color:#fca5a5;background:#fef2f2;color:#991b1b}:root[data-theme="light"] .gm-lan-status.is-saving{border-color:#fcd34d;background:#fffbeb;color:#92400e}.gm-lan-presence-list{display:flex;flex-wrap:wrap;gap:8px}.gm-lan-presence-user{display:flex;align-items:center;gap:7px;padding:6px 10px;border:1px solid #506552;border-radius:999px;background:#17251b}.gm-lan-presence-dot{width:8px;height:8px;border-radius:50%;background:#75d68b;box-shadow:0 0 8px #75d68b88}.gm-lan-admin{padding:0;border:0;background:transparent;font:14px system-ui;color:var(--text,#e9edf5);max-width:none;max-height:none}.gm-lan-admin::backdrop{background:#0009}.gm-lan-admin-card{box-sizing:border-box;display:flex;flex-direction:column;width:min(820px,calc(100vw - 28px));height:min(680px,calc(100vh - 28px));min-width:min(500px,calc(100vw - 28px));min-height:min(320px,calc(100vh - 28px));max-width:calc(100vw - 20px);max-height:calc(100vh - 20px);overflow:hidden;resize:both;border:1px solid var(--line,#323949);border-radius:14px;background:var(--panel,#171b22);box-shadow:0 22px 80px #0009}.gm-lan-admin-body{flex:1 1 auto;min-height:0;overflow:auto;padding:20px 20px 12px}.gm-lan-admin-footer{flex:0 0 auto;display:flex;align-items:center;justify-content:space-between;gap:12px;padding:12px 20px;border-top:1px solid var(--line,#323949);background:var(--panel,#171b22)}.gm-lan-admin-footer button{margin-top:0;white-space:nowrap}.gm-lan-admin-footer [data-status]{font-size:13px;color:var(--muted,#aab3c5)}.gm-lan-admin-footer [data-status].is-dirty{color:#f0ce77;font-weight:600}.gm-lan-admin h2{margin-top:0}.gm-lan-grid-wrap{overflow:auto;max-width:100%;max-height:42vh;margin-top:10px;border:1px solid var(--line,#323949);border-radius:8px}.gm-lan-grid{display:grid;min-width:max-content;grid-template-columns:1fr repeat(3,minmax(92px,1fr));gap:0;align-items:stretch}.gm-lan-grid>div{padding:7px 9px;border-bottom:1px solid #ffffff18;background:var(--panel,#171b22)}.gm-lan-grid>div.gm-lan-grid-head{position:sticky;top:0;z-index:2;background:var(--panel-2,#202635);border-bottom:1px solid var(--line,#323949)}.gm-lan-grid>div.gm-lan-grid-doc{position:sticky;left:0;z-index:1;border-right:1px solid #ffffff18}.gm-lan-grid>div.gm-lan-grid-head.gm-lan-grid-doc{z-index:3}.gm-lan-grid>div.is-filtered-out{display:none}.gm-lan-grid label{display:inline-flex;align-items:center;gap:5px;text-align:center}.gm-lan-grid input{width:auto}.gm-lan-grid select{margin-top:4px;padding:4px 6px;font-size:12px}.gm-lan-admin .gm-lan-row{display:grid;grid-template-columns:1fr 1fr auto;gap:8px}.gm-lan-admin .gm-lan-filter-row{display:flex;align-items:center;gap:8px;margin-top:10px}.gm-lan-admin .gm-lan-filter-row input{flex:1 1 auto;min-width:0}.gm-lan-admin .gm-lan-filter-row button{margin-top:0;white-space:nowrap}.gm-lan-admin .gm-lan-close{float:right;margin-top:0}.gm-lan-admin [data-remove-index]:hover,.gm-lan-admin [data-remove]:hover{border-color:#d96b6b;background:rgba(217,107,107,.16);color:#ffd2ce}`;
    document.head.appendChild(style);
  }
  function showForm({ title, intro, fields, submitLabel, cancelable = false, onSubmit }) {
    addStyles();
    return new Promise((resolve) => {
      const dialog = document.createElement('dialog');
      dialog.className = 'gm-lan-dialog';
      const card = document.createElement('form');
      card.className = 'gm-lan-card';
      const heading = document.createElement('h1');
      heading.textContent = String(title ?? '');
      const copy = document.createElement('p');
      copy.textContent = String(intro ?? '');
      card.append(heading, copy);
      const inputs = {};
      for (const field of fields) {
        const label = document.createElement('label');
        label.textContent = field.label;
        const input = document.createElement('input');
        input.type = field.type || 'text';
        input.autocomplete = field.autocomplete || 'off';
        input.required = field.required !== false;
        input.placeholder = field.placeholder || '';
        if (field.value != null) input.value = field.value;
        card.append(label, input);
        inputs[field.key] = input;
      }
      const error = document.createElement('div');
      error.className = 'gm-lan-error';
      error.setAttribute('aria-live', 'polite');
      card.appendChild(error);
      const actions = document.createElement('div');
      actions.className = 'gm-lan-card-actions';
      const closeDialog = (result) => {
        if (dialog.open) dialog.close();
        dialog.remove();
        resolve(result);
      };
      if (cancelable) {
        const cancelButton = document.createElement('button');
        cancelButton.type = 'button';
        cancelButton.className = 'gm-lan-cancel';
        cancelButton.textContent = 'Cancel';
        cancelButton.addEventListener('click', () => closeDialog(false));
        actions.appendChild(cancelButton);
      }
      const button = document.createElement('button');
      button.type = 'submit';
      button.textContent = submitLabel;
      actions.appendChild(button);
      card.appendChild(actions);
      dialog.addEventListener('cancel', (event) => {
        if (!cancelable) { event.preventDefault(); return; }
        closeDialog(false);
      });
      card.addEventListener('submit', async (event) => {
        event.preventDefault();
        error.textContent = '';
        button.disabled = true;
        try {
          const values = Object.fromEntries(Object.entries(inputs).map(([key, input]) => [key, input.value]));
          await onSubmit(values);
          closeDialog(true);
        } catch (err) {
          error.textContent = err.message || String(err);
          button.disabled = false;
        }
      });
      dialog.appendChild(card);
      document.body.appendChild(dialog);
      dialog.showModal();
      inputs[fields[0].key]?.focus();
    });
  }
  async function ensureLogin() {
    let status = await api('/api/status');
    const needsInitialSetup = !status.configured;
    if (!status.configured) {
      await showForm({ title: 'Set up GM access', intro: 'Enter the one-time setup code shown in the server window, then choose your GM password.', fields: [{ key: 'code', label: 'Setup code' }, { key: 'password', label: 'GM password (8 characters minimum)', type: 'password' }], submitLabel: 'Finish setup', onSubmit: async (value) => { await api('/api/setup', { method: 'POST', body: JSON.stringify(value) }); } });
    }
    if (token) {
      try { const me = await api('/api/me'); revision = me.revision || 0; currentMe = me; await refreshNotePrivacy(); startPolling(); addControls(me); window.dispatchEvent(new CustomEvent('gm-lan-ready', { detail: { me } })); return me; } catch { token = ''; sessionStorage.removeItem(TOKEN_KEY); }
    }
    await showForm({ title: 'Join the game', intro: 'Use the name and password the GM gave you.', fields: [{ key: 'name', label: 'Name', value: needsInitialSetup ? 'GM' : '' }, { key: 'password', label: 'Password', type: 'password' }], submitLabel: 'Log in', onSubmit: async (value) => { const result = await api('/api/login', { method: 'POST', body: JSON.stringify(value) }); token = result.token; sessionStorage.setItem(TOKEN_KEY, token); } });
    const me = await api('/api/me'); revision = me.revision || 0; currentMe = me;
    await refreshNotePrivacy();
    startPolling(); addControls(me); window.dispatchEvent(new CustomEvent('gm-lan-ready', { detail: { me } })); return me;
  }
  function applyPresence(users) {
    presenceUsers = Array.isArray(users) ? users : [];
    const names = presenceUsers.map((user) => `${user.name}${user.role === 'gm' ? ' (GM)' : ''}`);
    document.querySelectorAll('.gm-lan-presence').forEach((element) => {
      element.textContent = `${presenceUsers.length} online`;
      element.title = names.length ? `Online now: ${names.join(', ')}` : 'No users online';
    });
    document.querySelectorAll('[data-presence-list]').forEach((list) => {
      list.replaceChildren();
      if (!presenceUsers.length) {
        const empty = document.createElement('p');
        empty.textContent = 'No one is online right now.';
        list.appendChild(empty);
        return;
      }
      presenceUsers.forEach((user) => {
        const item = document.createElement('div');
        item.className = 'gm-lan-presence-user';
        const dot = document.createElement('span');
        dot.className = 'gm-lan-presence-dot';
        dot.setAttribute('aria-hidden', 'true');
        const label = document.createElement('span');
        label.textContent = `${user.name}${user.role === 'gm' ? ' (GM)' : ''}`;
        item.append(dot, label);
        list.appendChild(item);
      });
    });
  }
  async function syncSessionState() {
    try {
      // Single combined poll returns revision changes, edit locks, and online presence together.
      const state = await api(`/api/changes?since=${revision}&include=locks,presence`);
      if (state.locks) window.GM.ui?.updateDocumentEditLocks?.(state.locks);
      if (Array.isArray(state.users)) applyPresence(state.users);
      if (state.changed && state.revision !== revision) {
        revision = state.revision;
        window.dispatchEvent(new CustomEvent('gm-lan-changed', { detail: { revision } }));
      }
    } catch (error) {
      if (/log in/i.test(error.message)) {
        token = '';
        sessionStorage.removeItem(TOKEN_KEY);
        window.location.reload();
      }
    }
  }
  function startPolling() {
    if (window.GM.lan.polling) return;
    window.GM.lan.polling = true;
    syncSessionState();
    window.setInterval(syncSessionState, 1800);
  }
  async function refreshNotePrivacy() {
    if (!token) return;
    try {
      const result = await api('/api/note-privacy');
      notePrivacy = (result && typeof result.privacy === 'object' && result.privacy) ? result.privacy : {};
      documentVisibility = (result && typeof result.visibility === 'object' && result.visibility) ? result.visibility : {};
      window.dispatchEvent(new CustomEvent('gm-lan-visibility-changed', { detail: { notePrivacy, documentVisibility } }));
    } catch {}
  }
  function getNotePrivacy(path) {
    const key = String(path || '');
    return notePrivacy[key] || null;
  }
  function isNoteOwnedByMe(path) {
    const entry = getNotePrivacy(path);
    if (!entry || !currentMe) return false;
    return String(entry.owner || '').toLowerCase() === String(currentMe.name || '').toLowerCase();
  }
  async function setNoteVisibility(path, visibility) {
    const result = await api('/api/note-privacy', { method: 'PUT', body: JSON.stringify({ path, visibility }) });
    if (result?.path) {
      notePrivacy[result.path] = { owner: result.owner, visibility: result.visibility };
    }
    await refreshNotePrivacy();
    return result;
  }
  function getDocumentVisibilityInfo(path) {
    const key = String(path || '');
    if (!currentMe || !/^(characters|notes|NPCs and Monsters|monsters)\/.+\.md$/i.test(key)) return null;
    const entry = documentVisibility[key];
    if (!entry) return null;
    if (entry.state === 'private') {
      return { state: 'private', icon: '🔒', label: 'Private', title: 'Private note — hidden from other players and the GM' };
    }
    if (currentMe.role === 'gm') {
      if (entry.state === 'hidden') {
        return { state: 'hidden', icon: '🔒', label: 'GM only', title: 'Hidden from all players' };
      }
      if (entry.state === 'partial') {
        const count = Number(entry.sharedCount) || 0;
        const total = Number(entry.totalPlayers) || 0;
        return { state: 'partial', icon: '👥', label: `Shared ${count}/${total}`, title: `Shared with ${count} of ${total} players` };
      }
      return { state: 'shared', icon: '👁', label: 'Shared', title: entry.totalPlayers > 0 ? 'Shared with all players' : 'Visible to players by default' };
    }
    if (entry.state === 'gm-only') {
      return { state: 'gm-only', icon: '👁', label: 'GM + you', title: 'Visible to you and the GM (hidden from other players)' };
    }
    return { state: 'shared', icon: '👥', label: 'Shared', title: entry.totalPlayers > 0 ? 'Shared with others' : 'Visible to all' };
  }
  async function refreshPresence() {
    try {
      const result = await api('/api/presence');
      applyPresence(result.users);
    } catch {}
  }
  async function adminPanel() {
    const data = await api('/api/admin'); addStyles();
    const overlay = document.createElement('dialog');
    overlay.className = 'gm-lan-admin';
    const card = document.createElement('div');
    card.className = 'gm-lan-admin-card';
    card.innerHTML = '<div class="gm-lan-admin-body"><button class="gm-lan-close" type="button">Close</button><h2>LAN session</h2><p data-data-folder></p><h3>Online now</h3><div data-presence-list class="gm-lan-presence-list"></div><h3>Add player</h3><div class="gm-lan-row"><input data-name placeholder="Player name"><input data-password type="password" placeholder="Player password"><button data-add type="button">Add</button></div><h3>Document visibility</h3><p>Set category defaults for everyone, then choose per-document defaults or player overrides below. “Use default” follows the document default.</p><div data-bulk></div><div class="gm-lan-filter-row"><input data-doc-filter type="search" placeholder="Filter documents by name or folder…" aria-label="Filter documents"><button data-apply-defaults type="button">Apply category defaults to all</button></div><div class="gm-lan-grid-wrap"><div class="gm-lan-grid" data-grid></div></div></div><div class="gm-lan-admin-footer"><div data-status role="status"></div><button data-save type="button">Save visibility</button></div>';
    card.querySelector('[data-data-folder]').textContent = `Edits save directly to: ${data.dataFolder}`;
    overlay.appendChild(card);
    document.body.appendChild(overlay);
    const closeAdmin = () => { if (overlay.open) overlay.close(); overlay.remove(); };
    overlay.addEventListener('cancel', (event) => { event.preventDefault(); closeAdmin(); });
    card.querySelector('.gm-lan-close').onclick = closeAdmin;
    overlay.showModal();
    refreshPresence();
    const grid = card.querySelector('[data-grid]');
    const categories = ['characters', 'notes', 'NPCs and Monsters']; const labels = { characters: 'Characters', notes: 'Notes', 'NPCs and Monsters': 'NPCs and Monsters', monsters: 'NPCs and Monsters' };
    const defaults = { ...data.defaults };
    const docDefaults = data.documentDefaults || {}; const overrides = data.overrides || {};
    const documentDefault = (path) => Object.prototype.hasOwnProperty.call(docDefaults, path) ? docDefaults[path] : defaults[path.split('/')[0]] !== false;
    const bulk = card.querySelector('[data-bulk]');
    bulk.innerHTML = categories.map((category) => `<label style="display:inline-flex;align-items:center;gap:6px;margin:8px 12px 8px 0"><input type="checkbox" data-default="${category}" ${defaults[category] ? 'checked' : ''}> All ${labels[category]}</label>`).join('');
    const players = data.players;
    grid.style.gridTemplateColumns = `minmax(220px,2fr) minmax(150px,1fr) repeat(${Math.max(1, players.length)}, minmax(185px,1fr))`;
    const statusEl = card.querySelector('[data-status]');
    const markDirty = () => { statusEl.textContent = 'Unsaved visibility changes — click Save visibility.'; statusEl.classList.add('is-dirty'); };
    const clearDirty = (msg = '') => { statusEl.textContent = msg; statusEl.classList.remove('is-dirty'); };
    const cell = (html, className = '') => { const element = document.createElement('div'); if (className) element.className = className; element.innerHTML = html; grid.appendChild(element); return element; };
    cell('<strong>Document</strong>', 'gm-lan-grid-head gm-lan-grid-doc'); cell('<strong>Default visibility</strong>', 'gm-lan-grid-head');
    const playerHeaderHtml = (player, pi) => `<strong>${escapeHtml(player.name)}</strong><br><button type="button" data-pass-index="${pi}">Set password</button> <button type="button" data-rename-index="${pi}">Rename</button> <button type="button" data-remove-index="${pi}">Remove</button>`;
    players.forEach((player, pi) => { const header = cell(playerHeaderHtml(player, pi), 'gm-lan-grid-head'); header.dataset.playerHeader = String(pi); });
    (data.documents || []).forEach((doc, di) => {
      const safePath = escapeHtml(doc.path);
      const docCell = cell(`<strong>${safePath.split('/').pop()}</strong><br><small>${safePath}</small>`, 'gm-lan-grid-doc');
      docCell.dataset.docRow = String(di);
      docCell.dataset.docPath = doc.path.toLowerCase();
      const hasDocDefault = Object.prototype.hasOwnProperty.call(docDefaults, doc.path);
      const defaultCell = cell('');
      defaultCell.dataset.docRow = String(di);
      defaultCell.innerHTML = `<label><input type="checkbox" data-doc-default-value="${di}" ${documentDefault(doc.path) ? 'checked' : ''}> Visible</label><select data-doc-default-mode="${di}"><option value="category" ${hasDocDefault ? '' : 'selected'}>category default</option><option value="custom" ${hasDocDefault ? 'selected' : ''}>custom default</option></select>`;
      players.forEach((player, pi) => {
        const playerOverrides = overrides[player.name] || {};
        const hasOverride = Object.prototype.hasOwnProperty.call(playerOverrides, doc.path);
        const value = hasOverride ? playerOverrides[doc.path] : documentDefault(doc.path);
        const playerCell = cell('');
        playerCell.dataset.docRow = String(di);
        playerCell.innerHTML = `<label><input type="checkbox" data-player-value="${di}:${pi}" ${value ? 'checked' : ''}> Visible</label><select data-player-mode="${di}:${pi}"><option value="default" ${hasOverride ? '' : 'selected'}>use default</option><option value="override" ${hasOverride ? 'selected' : ''}>override</option></select>`;
      });
    });
    const filterInput = card.querySelector('[data-doc-filter]');
    const applyDocFilter = () => {
      const term = filterInput.value.trim().toLowerCase();
      (data.documents || []).forEach((doc, di) => {
        const hide = Boolean(term) && !doc.path.toLowerCase().includes(term);
        grid.querySelectorAll(`[data-doc-row="${di}"]`).forEach((el) => el.classList.toggle('is-filtered-out', hide));
      });
    };
    filterInput.addEventListener('input', applyDocFilter);
    bulk.querySelectorAll('[data-default]').forEach((input) => input.addEventListener('change', markDirty));
    grid.querySelectorAll('[data-doc-default-value]').forEach((input) => input.addEventListener('change', () => { grid.querySelector(`[data-doc-default-mode="${input.dataset.docDefaultValue}"]`).value = 'custom'; markDirty(); }));
    grid.querySelectorAll('[data-player-value]').forEach((input) => input.addEventListener('change', () => { grid.querySelector(`[data-player-mode="${input.dataset.playerValue}"]`).value = 'override'; markDirty(); }));
    grid.querySelectorAll('[data-doc-default-mode]').forEach((select) => select.addEventListener('change', () => {
      if (select.value === 'category') {
        const doc = data.documents[Number(select.dataset.docDefaultMode)];
        grid.querySelector(`[data-doc-default-value="${select.dataset.docDefaultMode}"]`).checked = bulk.querySelector(`[data-default="${doc.category}"]`).checked;
      }
      markDirty();
    }));
    grid.querySelectorAll('[data-player-mode]').forEach((select) => select.addEventListener('change', () => {
      if (select.value === 'default') {
        const [di] = select.dataset.playerMode.split(':');
        grid.querySelector(`[data-player-value="${select.dataset.playerMode}"]`).checked = grid.querySelector(`[data-doc-default-value="${di}"]`).checked;
      }
      markDirty();
    }));
    const removePlayerWithConfirm = async (playerName) => {
      if (!await (window.GM?.ui?.confirmDialog ? window.GM.ui.confirmDialog({ title: 'Remove player', message: `Remove player "${playerName}"? This will delete their login, clear their visibility overrides, and sign them out.`, confirmLabel: 'Remove', danger: true }) : Promise.resolve(window.confirm(`Remove player "${playerName}"? This will delete their login, clear their visibility overrides, and sign them out.`)))) return;
      await api('/api/admin/remove-player', { method: 'POST', body: JSON.stringify({ name: playerName }) });
      closeAdmin(); adminPanel();
    };
    card.querySelectorAll('[data-remove-index]').forEach((button) => button.onclick = () => removePlayerWithConfirm(players[Number(button.dataset.removeIndex)].name));
    const bindPasswordButton = (button, player) => { button.onclick = async () => {
      try {
        const submitted = await showForm({ title: `Set password for ${player.name}`, intro: 'Enter a new password (at least 6 characters).', fields: [{ key: 'password', label: 'New password', type: 'password' }], submitLabel: 'Update password', cancelable: true, onSubmit: (value) => api('/api/admin/player', { method: 'POST', body: JSON.stringify({ name: player.name, password: value.password }) }) });
        if (submitted) card.querySelector('[data-status]').textContent = `Password updated for ${player.name}.`;
      } catch (error) { card.querySelector('[data-status]').textContent = error.message; }
    }; };
    const bindRenameButton = (button, player, playerIndex) => { button.onclick = async () => {
      let renamed = player.name;
      try {
        const submitted = await showForm({ title: `Rename ${player.name}`, intro: 'Choose the name this player will use to log in.', fields: [{ key: 'newName', label: 'Player name', value: player.name }], submitLabel: 'Rename player', cancelable: true, onSubmit: async (value) => {
          const result = await api('/api/admin/rename-player', { method: 'POST', body: JSON.stringify({ name: player.name, newName: value.newName }) });
          renamed = result.name;
        } });
        if (!submitted) return;
        const previousName = player.name;
        if (previousName !== renamed) {
          if (overrides[previousName]) { overrides[renamed] = overrides[previousName]; delete overrides[previousName]; }
          player.name = renamed;
          const header = grid.querySelector(`[data-player-header="${playerIndex}"]`);
          if (header) {
            header.innerHTML = playerHeaderHtml(player, playerIndex);
            bindPasswordButton(header.querySelector('[data-pass-index]'), player);
            bindRenameButton(header.querySelector('[data-rename-index]'), player, playerIndex);
            header.querySelector('[data-remove-index]').onclick = () => removePlayerWithConfirm(player.name);
          }
          card.querySelector('[data-status]').textContent = `${previousName} is now named ${renamed}.`;
        }
      } catch (error) { card.querySelector('[data-status]').textContent = error.message; }
    }; };
    card.querySelectorAll('[data-pass-index]').forEach((button) => bindPasswordButton(button, players[Number(button.dataset.passIndex)]));
    card.querySelectorAll('[data-rename-index]').forEach((button) => bindRenameButton(button, players[Number(button.dataset.renameIndex)], Number(button.dataset.renameIndex)));
    card.querySelector('[data-apply-defaults]').onclick = () => {
      for (const [di, doc] of (data.documents || []).entries()) {
        const visible = bulk.querySelector(`[data-default="${doc.category}"]`).checked;
        const defaultMode = grid.querySelector(`[data-doc-default-mode="${di}"]`); defaultMode.value = 'category';
        grid.querySelector(`[data-doc-default-value="${di}"]`).checked = visible;
        players.forEach((_, pi) => { grid.querySelector(`[data-player-mode="${di}:${pi}"]`).value = 'default'; grid.querySelector(`[data-player-value="${di}:${pi}"]`).checked = visible; });
      }
      markDirty();
    };
    card.querySelector('[data-add]').onclick = async () => {
      const name = card.querySelector('[data-name]').value.trim(); const password = card.querySelector('[data-password]').value;
      if (!name) { card.querySelector('[data-status]').textContent = 'Enter a player name.'; return; }
      if (password.length < 6) { card.querySelector('[data-status]').textContent = 'Player passwords need at least 6 characters.'; return; }
      try {
        await api('/api/admin/player', { method: 'POST', body: JSON.stringify({ name, password }) });
        const existingIndex = players.findIndex((player) => player.name.toLowerCase() === name.toLowerCase());
        if (existingIndex < 0) {
          const player = { name };
          const oldColumns = 2 + players.length;
          const oldCells = [...grid.children];
          const appendExistingRow = (start) => { for (let column = 0; column < oldColumns; column += 1) grid.appendChild(oldCells[start + column]); };
          grid.replaceChildren();
          grid.style.gridTemplateColumns = `minmax(220px,2fr) minmax(150px,1fr) repeat(${players.length + 1}, minmax(185px,1fr))`;
          appendExistingRow(0);
          const header = document.createElement('div');
          header.className = 'gm-lan-grid-head';
          header.dataset.playerHeader = String(players.length);
          header.innerHTML = playerHeaderHtml(player, players.length);
          grid.appendChild(header);
          (data.documents || []).forEach((doc, di) => {
            appendExistingRow((di + 1) * oldColumns);
            const pi = players.length;
            const playerCell = document.createElement('div');
            playerCell.dataset.docRow = String(di);
            playerCell.innerHTML = `<label><input type="checkbox" data-player-value="${di}:${pi}" ${documentDefault(doc.path) ? 'checked' : ''}> Visible</label><select data-player-mode="${di}:${pi}"><option value="default" selected>use default</option><option value="override">override</option></select>`;
            grid.appendChild(playerCell);
            playerCell.querySelector('[data-player-value]').addEventListener('change', (event) => { grid.querySelector(`[data-player-mode="${event.target.dataset.playerValue}"]`).value = 'override'; markDirty(); });
            playerCell.querySelector('[data-player-mode]').addEventListener('change', (event) => { if (event.target.value === 'default') event.target.parentElement.querySelector('[data-player-value]').checked = documentDefault(doc.path); markDirty(); });
          });
          applyDocFilter();
          players.push(player);
          bindPasswordButton(header.querySelector('[data-pass-index]'), player);
          bindRenameButton(header.querySelector('[data-rename-index]'), player, players.length - 1);
          header.querySelector('[data-remove-index]').onclick = () => removePlayerWithConfirm(player.name);
        }
        card.querySelector('[data-status]').textContent = existingIndex < 0 ? `Added ${name}; the visibility grid is updated.` : `Password updated for ${players[existingIndex].name}.`;
        card.querySelector('[data-name]').value = ''; card.querySelector('[data-password]').value = '';
      } catch (error) { card.querySelector('[data-status]').textContent = error.message; }
    };
    card.querySelectorAll('[data-remove]').forEach((button) => button.onclick = async () => { await api('/api/admin/remove-player', { method: 'POST', body: JSON.stringify({ name: button.dataset.remove }) }); button.closest('.gm-lan-admin').remove(); adminPanel(); });
    card.querySelector('[data-save]').onclick = async () => {
      const nextDefaults = Object.fromEntries(categories.map((category) => [category, bulk.querySelector(`[data-default="${category}"]`).checked]));
      const nextDocDefaults = {}; const nextOverrides = {};
      for (const [di, doc] of (data.documents || []).entries()) {
        if (grid.querySelector(`[data-doc-default-mode="${di}"]`).value === 'custom') nextDocDefaults[doc.path] = grid.querySelector(`[data-doc-default-value="${di}"]`).checked;
        players.forEach((player, pi) => {
          if (grid.querySelector(`[data-player-mode="${di}:${pi}"]`).value === 'override') {
            nextOverrides[player.name] ||= {}; nextOverrides[player.name][doc.path] = grid.querySelector(`[data-player-value="${di}:${pi}"]`).checked;
          }
        });
      }
      try { await api('/api/admin/visibility', { method: 'POST', body: JSON.stringify({ defaults: nextDefaults, documentDefaults: nextDocDefaults, overrides: nextOverrides }) }); await refreshNotePrivacy(); clearDirty('Visibility saved.'); } catch (error) { card.querySelector('[data-status]').textContent = error.message; }
    };
  }
  function addControls(me) {
    document.body.classList.add('lan-session');
    if (window.GM.storage?.state?.workspaceMode === 'chat') window.GM.ui?.setWorkspaceMode?.('chat');
    addStyles();
    const bar = document.createElement('div'); bar.className = 'gm-lan-top';
    const status = document.createElement('span'); status.className = 'gm-lan-status';
    bar.appendChild(status);
    const presence = document.createElement('span'); presence.className = 'gm-lan-presence'; presence.textContent = 'Checking players…';
    bar.appendChild(presence);
    if (me.role === 'gm') { const admin = document.createElement('button'); admin.textContent = 'LAN session'; admin.onclick = () => adminPanel().catch((e) => alert(e.message)); bar.appendChild(admin); }
    const who = document.createElement('button'); who.textContent = me.name; who.title = 'Log out'; who.onclick = async () => { try { await api('/api/logout', { method: 'POST', body: '{}' }); } catch {} token = ''; sessionStorage.removeItem(TOKEN_KEY); window.location.reload(); }; bar.appendChild(who);
    // Keep LAN status and presence pinned cleanly in the bottom-right corner.
    document.body.appendChild(bar);
    setConnection(true);
    setSave('idle', 'No recent saves');
  }
  window.addEventListener('gm-lan-changed', () => {
    refreshNotePrivacy();
    const active = window.GM.sidebarData?.getActiveDocument?.();
    if (active?.path) {
      window.GM.ui?.refreshActiveDocumentFromLan?.().catch?.(() => window.location.reload());
    } else {
      window.GM.data?.readFile?.('rules.md').then?.((text) => { if (text !== null) window.GM.sidebarData?.setMarkdown?.('rules', text); }).catch?.(() => {});
    }
    window.GM.tools?.sendMessage?.({ type: 'gm-refresh-initiative-documents' });
  });
  window.GM = window.GM || {};
  window.GM.lan = {
    api, ensureLogin, get me() { return currentMe; }, get token() { return token; }, startPolling,
    get notePrivacy() { return notePrivacy; },
    get documentVisibility() { return documentVisibility; },
    refreshNotePrivacy, getNotePrivacy, isNoteOwnedByMe, setNoteVisibility, getDocumentVisibilityInfo,
    async acquireLock(path) { return api('/api/lock', { method: 'PUT', body: JSON.stringify({ path }) }); },
    async releaseLock(path) { return api(`/api/lock?path=${encodeURIComponent(path)}`, { method: 'DELETE' }); },
  };
})();
