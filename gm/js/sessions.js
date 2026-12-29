(() => {
  'use strict';
  const DB_NAME = 'gm-session-library-v1';
  const STORE = 'sessions';
  const SCREEN_KEY = 'gm_screen_state_v5';
  const SIDEBAR_KEY = 'gm_workspace_v1';
  const TOOLS_KEY = 'wildcard-table-v1';
  const CLUES_ACTIVE_FILE_KEY = 'wildcard-clues-active-file-v1';
  const MAP_DB = 'gm-local-map-v1';
  const MAP_STORE = 'scene';
  const $ = (id) => document.getElementById(id);
  const list = $('sessionList');
  const form = $('sessionCreateForm');
  const status = $('sessionStatus');
  if (!list || !form) return;

  function openDb(name, storeName, version = 1, keyPath = 'id') {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open(name, version);
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains(storeName)) {
          if (keyPath) request.result.createObjectStore(storeName, { keyPath });
          else request.result.createObjectStore(storeName);
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error('Browser storage is unavailable.'));
    });
  }
  async function sessionDb() { return openDb(DB_NAME, STORE); }
  async function getAllSessions() {
    const db = await sessionDb();
    const local = await new Promise((resolve, reject) => {
      const request = db.transaction(STORE, 'readonly').objectStore(STORE).getAll();
      request.onsuccess = () => resolve((request.result || []).sort((a, b) => Number(b.updatedAt) - Number(a.updatedAt)));
      request.onerror = () => reject(request.error);
    });
    const data = window.GM?.data;
    const connection = data?.getStatus?.() || {};
    if (!connection.connected) return local;
    try {
      const paths = await data.listFiles();
      const backups = (paths || []).filter((path) => /^(?:system\/sessions|sessions)\/[^/]+\.json$/i.test(path));
      const byId = new Map(local.map((session) => [session.id, session]));
      for (const path of backups) {
        try {
          const parsed = JSON.parse(await data.readFile(path));
          if (!parsed?.id || !parsed?.snapshot) continue;
          if (!byId.has(parsed.id) || Number(parsed.updatedAt) > Number(byId.get(parsed.id).updatedAt)) {
            byId.set(parsed.id, parsed);
            await putSession(parsed);
          }
        } catch { /* ignore an incomplete or invalid backup file */ }
      }
      return [...byId.values()].sort((a, b) => Number(b.updatedAt) - Number(a.updatedAt));
    } catch { return local; }
  }
  async function putSession(session) {
    const db = await sessionDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put(session);
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  }
  async function deleteSession(id) {
    const db = await sessionDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).delete(id);
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
    });
  }
  function activeMapFrame() {
    const frame = document.getElementById('mapFrame');
    try { return frame?.contentWindow || null; } catch { return null; }
  }
  function readJSON(key, fallback = null) {
    try { return JSON.parse(localStorage.getItem(key) || 'null') ?? fallback; } catch { return fallback; }
  }
  async function readMapScene() {
    try {
      const db = await openDb(MAP_DB, MAP_STORE, 1, null);
      return await new Promise((resolve, reject) => {
        const request = db.transaction(MAP_STORE, 'readonly').objectStore(MAP_STORE).get('active');
        request.onsuccess = () => resolve(request.result || readJSON('gm-local-map-fallback-v1', {}));
        request.onerror = () => reject(request.error);
      });
    } catch { return readJSON('gm-local-map-fallback-v1', {}); }
  }
  async function writeMapScene(scene) {
    const db = await openDb(MAP_DB, MAP_STORE, 1, null);
    return new Promise((resolve, reject) => {
      const tx = db.transaction(MAP_STORE, 'readwrite');
      tx.objectStore(MAP_STORE).put(scene || {}, 'active');
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  }
  async function captureState() {
    const screen = readJSON(SCREEN_KEY, {});
    if (screen.workspaceMode === 'sessions') screen.workspaceMode = screen.previousWorkspaceMode || window.GM.ui?.getPreviousWorkspaceMode?.() || 'rulebooks';
    const toolFrame = document.getElementById('toolsFrame');
    let tools = null;
    let cluesActiveFile = '';
    try {
      const activeToolsWindow = window.GM?.tools?.getWindow?.() || toolFrame?.contentWindow;
      tools = activeToolsWindow?.WildCardTools?.captureSessionState?.() || readJSON(TOOLS_KEY);
      if (typeof activeToolsWindow?.WildCardClues?.getActiveFile === 'function') {
        cluesActiveFile = activeToolsWindow.WildCardClues.getActiveFile() || '';
      } else {
        cluesActiveFile = localStorage.getItem(CLUES_ACTIVE_FILE_KEY) || '';
      }
    } catch {
      tools = readJSON(TOOLS_KEY);
      cluesActiveFile = localStorage.getItem(CLUES_ACTIVE_FILE_KEY) || '';
    }
    return {
      version: 1,
      capturedAt: Date.now(),
      screen,
      sidebar: localStorage.getItem(SIDEBAR_KEY),
      tools,
      cluesActiveFile,
      map: await readMapScene(),
      mapControlTab: localStorage.getItem('gm-map-control-tab-v1') || 'map',
    };
  }
  function setStatus(message, error = false) {
    status.textContent = message;
    status.dataset.state = error ? 'error' : '';
  }
  function esc(value) {
    return String(value || '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
  }
  function dateLabel(value) {
    const date = new Date(Number(value) || Date.now());
    return Number.isNaN(date.getTime()) ? '' : date.toLocaleString();
  }
  async function backupToDataFolder(session) {
    const data = window.GM?.data;
    const connection = data?.getStatus?.() || {};
    if (!connection.connected || connection.readOnly) return false;
    await data.createDirectory('system/sessions');
    await data.writeFile(`system/sessions/${session.id}.json`, `${JSON.stringify(session, null, 2)}\n`);
    return true;
  }
  async function removeDataBackup(id) {
    const data = window.GM?.data;
    const connection = data?.getStatus?.() || {};
    if (connection.connected && !connection.readOnly) {
      for (const path of [`system/sessions/${id}.json`, `sessions/${id}.json`]) {
        try { await data.removeFile(path); } catch { /* browser copy is authoritative when server cleanup is unavailable */ }
      }
    }
  }
  function makeButton(label, action, className = '') {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `btn ${className}`.trim();
    button.textContent = label;
    button.addEventListener('click', action);
    return button;
  }
  async function renderList() {
    const sessions = await getAllSessions();
    list.replaceChildren();
    if (!sessions.length) {
      const empty = document.createElement('div');
      empty.className = 'session-empty';
      empty.textContent = 'No sessions saved yet. Enter a name and summary above, then save the current state.';
      list.append(empty);
      return;
    }
    for (const session of sessions) {
      const card = document.createElement('article');
      card.className = 'session-card';
      const info = document.createElement('div');
      info.innerHTML = `<h2>${esc(session.name)}</h2><p>${esc(session.summary || 'No summary.')}</p><time>${esc(dateLabel(session.updatedAt))}</time>`;
      const actions = document.createElement('div');
      actions.className = 'session-actions';
      actions.append(makeButton('Load session', () => open(session.id).catch((error) => setStatus(`Could not load session: ${error.message || error}`, true))));
      actions.append(makeButton('Update from current', async () => {
        try {
          session.snapshot = await captureState(); session.updatedAt = Date.now();
          await putSession(session); await backupToDataFolder(session); setStatus(`Updated “${session.name}”.`); await renderList();
        } catch (error) { setStatus(`Could not update session: ${error.message || error}`, true); }
      }));
      actions.append(makeButton('Edit name / summary', async () => {
        const nextName = await (window.GM?.ui?.promptDialog ? window.GM.ui.promptDialog({ title: 'Edit session', label: 'Session name', value: session.name, confirmLabel: 'Next' }) : Promise.resolve(window.prompt('Session name', session.name)));
        if (nextName === null) return;
        const nextSummary = await (window.GM?.ui?.promptDialog ? window.GM.ui.promptDialog({ title: 'Edit session', label: 'Session summary', value: session.summary || '', confirmLabel: 'Save' }) : Promise.resolve(window.prompt('Session summary', session.summary || '')));
        if (nextSummary === null) return;
        if (!nextName.trim()) { setStatus('Enter a session name.', true); return; }
        session.name = nextName.trim().slice(0, 100); session.summary = nextSummary.trim().slice(0, 600); session.updatedAt = Date.now();
        await putSession(session); await backupToDataFolder(session); await renderList();
      }));
      const activeDocument = window.GM?.sidebarData?.getActiveDocument?.();
      if (activeDocument?.path && /\.md$/i.test(activeDocument.path)
        && (activeDocument.type === 'note' || /^notes\//i.test(activeDocument.path))) {
        actions.append(makeButton('Add initiative link to current note', () => insertLink(session, 'initiative')));
      }
      actions.append(makeButton('Delete', async () => {
        if (!await (window.GM?.ui?.confirmDialog ? window.GM.ui.confirmDialog({ title: 'Delete session', message: `Delete saved session “${session.name}”?`, confirmLabel: 'Delete', danger: true }) : Promise.resolve(window.confirm(`Delete saved session “${session.name}”?`)))) return;
        await deleteSession(session.id); await removeDataBackup(session.id); await renderList();
      }, 'danger'));
      card.append(info, actions); list.append(card);
    }
  }
  async function insertLink(session, view) {
    const path = window.GM?.sidebarData?.getActiveDocument?.()?.path || '';
    const markdown = String(window.GM?.sidebarData?.getCurrentMarkdown?.() || '').trimEnd();
    if (!path || !/\.md$/i.test(path) || !(window.GM?.sidebarData?.getActiveDocument?.()?.type === 'note' || /^notes\//i.test(path))) {
      setStatus('Open a note first to add a session link.', true); return;
    }
    const linkName = String(session.name || '').replace(/[|\[\]]/g, ' ').trim();
    const label = view === 'map' ? `Open map: ${linkName}` : `Load initiative: ${linkName}`;
    const link = `[[session:${session.id}?${view}|${label}]]`;
    const next = `${markdown}${markdown ? '\n\n' : ''}${link}\n`;
    try {
      window.GM.sidebarData.importMarkdownFromText('current', next);
      const connected = Boolean(window.GM?.data?.getStatus?.().connected);
      if (connected && !await window.GM.sidebarData.saveActiveDocument()) throw new Error('The note could not be saved.');
      setStatus(`Added ${view} link to ${path}.`);
    } catch (error) { setStatus(`Could not add link to note: ${error.message || error}`, true); }
  }
  async function open(id, focusView = '') {
    const lan = window.GM?.lan;
    if (lan?.me?.role === 'player') throw new Error('Only the GM can load a saved session during a LAN session.');
    const session = (await getAllSessions()).find((item) => item.id === id);
    if (!session?.snapshot) throw new Error('That saved session could not be found.');
    const snapshot = session.snapshot;
    const screen = { ...(snapshot.screen || {}) };
    if (focusView === 'initiative') screen.workspaceMode = 'tools';
    else if (focusView === 'map') screen.workspaceMode = 'map';
    localStorage.setItem(SCREEN_KEY, JSON.stringify(screen));
    localStorage.setItem(SIDEBAR_KEY, typeof snapshot.sidebar === 'string'
      ? snapshot.sidebar
      : JSON.stringify({ activePath: '', openPaths: [] }));
    localStorage.setItem('gm-session-workspace-override-v1', '1');
    if (snapshot.tools) localStorage.setItem(TOOLS_KEY, JSON.stringify(snapshot.tools));
    if (Object.prototype.hasOwnProperty.call(snapshot, 'cluesActiveFile')) {
      if (snapshot.cluesActiveFile) localStorage.setItem(CLUES_ACTIVE_FILE_KEY, String(snapshot.cluesActiveFile));
      else localStorage.removeItem(CLUES_ACTIVE_FILE_KEY);
    }
    localStorage.setItem('gm-map-control-tab-v1', snapshot.mapControlTab || 'map');
    if (lan?.me?.role === 'gm') {
      await lan.api('/api/map', { method: 'PUT', body: JSON.stringify({ scene: snapshot.map || {} }) });
    } else {
      await writeMapScene(snapshot.map || {});
    }
    try { window.GM?.tools?.getWindow?.()?.postMessage({ type: 'gm-session-restore-tools', state: snapshot.tools }, '*'); } catch {}
    window.location.reload();
  }
  window.GM = window.GM || {};
  window.GM.sessions = { open, captureState, refresh: renderList };

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const name = $('sessionName').value.trim();
    const summary = $('sessionSummary').value.trim();
    if (!name) { setStatus('Enter a session name.', true); return; }
    const id = window.crypto?.randomUUID?.() || `session-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    try {
      const session = { id, name: name.slice(0, 100), summary: summary.slice(0, 600), createdAt: Date.now(), updatedAt: Date.now(), snapshot: await captureState() };
      await putSession(session);
      let dataSaved = false;
      try { dataSaved = await backupToDataFolder(session); } catch (error) { console.warn('Could not back up session to the data folder:', error); }
      setStatus(dataSaved ? 'Session saved in this browser and the connected data folder.' : 'Session saved in this browser. Connect a writable data folder for a file backup.');
      form.reset(); await renderList();
    } catch (error) { setStatus(`Could not save session: ${error.message || error}`, true); }
  });
  $('sessionsWorkspaceTab')?.addEventListener('click', () => {
    window.GM.ui?.setWorkspaceMode?.('sessions');
    renderList().catch((error) => setStatus(`Could not load sessions: ${error.message || error}`, true));
  });
  renderList().catch((error) => setStatus(`Could not load sessions: ${error.message || error}`, true));
})();
