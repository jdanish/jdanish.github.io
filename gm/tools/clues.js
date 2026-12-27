/* Clue & NPC Relationship Tracker for Table Tools. */
(() => {
  const STORAGE_KEY = 'wildcard-clues-npcs-v1';
  const ACTIVE_FILE_KEY = 'wildcard-clues-active-file-v1';
  const LOCAL_SETS_KEY = 'wildcard-clues-sets-v1';
  const DEFAULT_DATA_FILE = 'clues-and-npcs.json';
  const SETS_DIR = 'clues';
  const KINDS = ['pc', 'npc', 'clue', 'faction', 'location'];
  const THE_PARTY_ID = '__the_party__';
  const THE_PARTY_ENTITY = { id: THE_PARTY_ID, kind: 'party', name: 'The Party', status: 'Active', summary: '', notePath: '', playerSafe: true };
  const STATUS_OPTIONS = {
    pc: ['Active', 'Injured', 'Missing', 'Retired', 'Dead'],
    npc: ['Unknown', 'Neutral', 'Ally', 'Suspect', 'Hostile', 'Missing', 'Dead'],
    clue: ['Hidden', 'Found', 'Verified', 'Red Herring', 'Resolved'],
    faction: ['Unknown', 'Neutral', 'Allied', 'Rival', 'Hostile'],
    location: ['Unvisited', 'Discovered', 'Safe', 'Dangerous', 'Cleared'],
  };

  let activeFile = DEFAULT_DATA_FILE;
  let availableFiles = [];
  let fileCreateMode = 'new';
  let store = { version: 1, name: '', updatedAt: 0, entries: [], links: [] };
  let activeKindFilter = 'all';
  let activeVisibilityFilter = 'all';
  let searchQuery = '';
  let editingId = '';
  let editingLinkId = '';
  const expandedEntryLinks = new Set();
  const expandedEntrySummaries = new Set();
  const expandedLinkSummaries = new Set();
  let initialized = false;
  let playerPollTimer = null;
  let lastPlayerSignature = '';

  const $ = (sel, root = document) => root.querySelector(sel);

  function parentGM() {
    try { return window.parent && window.parent !== window ? window.parent.GM : window.GM; } catch { return null; }
  }

  function isLanPlayer() {
    return parentGM()?.lan?.me?.role === 'player';
  }

  function isLanGm() {
    return parentGM()?.lan?.me?.role === 'gm';
  }

  function filterStoreForPlayer(raw) {
    const normalized = normalizeStore(raw);
    const entries = normalized.entries.filter((e) => e.playerSafe);
    const safeIds = new Set(entries.map((e) => e.id));
    safeIds.add(THE_PARTY_ID);
    const links = normalized.links.filter(
      (l) => l.playerSafe && safeIds.has(l.fromId) && safeIds.has(l.toId)
    );
    return { ...normalized, entries, links };
  }

  function pushLanActiveCluesSet(filePath) {
    if (!isLanGm()) return;
    const api = parentGM()?.lan?.api;
    if (typeof api !== 'function') return;
    api('/api/clues', {
      method: 'PUT',
      body: JSON.stringify({ activeFile: filePath || '' }),
    }).catch(() => {});
  }

  async function syncPlayerCluesFromLan() {
    if (!isLanPlayer()) return;
    const api = parentGM()?.lan?.api;
    if (typeof api !== 'function') return;
    try {
      const data = await api('/api/clues');
      const nextActive = typeof data?.activeFile === 'string' ? data.activeFile : '';
      const filtered = filterStoreForPlayer(data?.store || {});
      const sig = JSON.stringify({ activeFile: nextActive, store: filtered });
      if (sig === lastPlayerSignature) return;
      lastPlayerSignature = sig;
      activeFile = nextActive;
      store = filtered;
      setSaveBadge('saved', activeFile ? 'Shared by GM' : 'No active set');
      setStatus('');
      render();
    } catch {
      setSaveBadge('error', 'Sync unavailable');
    }
  }

  function syncLanPolling() {
    if (isLanPlayer()) {
      if (!playerPollTimer) {
        playerPollTimer = window.setInterval(syncPlayerCluesFromLan, 2000);
      }
    } else if (playerPollTimer) {
      window.clearInterval(playerPollTimer);
      playerPollTimer = null;
      lastPlayerSignature = '';
    }
  }

  function makeId(prefix = 'cn') {
    return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  }

  function hostWindow() {
    try {
      if (window.parent && window.parent !== window) return window.parent;
      if (window.opener && !window.opener.closed) return window.opener;
    } catch {}
    return null;
  }

  function escapeHtml(value) {
    return String(value || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function parseSidebarTarget(rawTarget) {
    let target = String(rawTarget || '').trim();
    if (!target) return null;
    const noteMatch = target.match(/^note:(.+)$/i);
    if (noteMatch) {
      const path = noteMatch[1].replace(/\\/g, '/').replace(/^\/+/, '');
      if (/\.md$/i.test(path) && !path.split('/').includes('..')) {
        return { kind: 'note', path, defaultLabel: path.split('/').pop().replace(/\.md$/i, '') };
      }
      return null;
    }
    target = target.replace(/^jump:/i, '');
    const [pathPart, query = ''] = target.split('?');
    let reference = pathPart.trim();
    const colon = reference.match(/^([a-z0-9_-]+):(\d+)$/i);
    if (colon) reference = `${colon[1]}/${colon[2]}`;
    const match = reference.match(/^([a-z0-9_-]+)\/(\d+)$/i);
    if (!match) return null;
    const params = new URLSearchParams(query);
    const page = Math.max(1, Number(match[2]) || 1);
    return {
      kind: 'pdf',
      tab: match[1],
      page,
      highlight: params.get('highlight') || '',
      defaultLabel: `${match[1]} p.${page}`,
    };
  }

  function parseSidebarLink(raw) {
    const parts = String(raw || '').split('|');
    if (parts.length >= 2) {
      const first = parts[0].trim();
      const rest = parts.slice(1).join('|').trim();
      const parsedFirst = parseSidebarTarget(first);
      if (parsedFirst) return { ...parsedFirst, label: rest || parsedFirst.defaultLabel };
      const parsedRest = parseSidebarTarget(rest);
      if (parsedRest) return { ...parsedRest, label: first || parsedRest.defaultLabel };
      return null;
    }
    const parsed = parseSidebarTarget(parts[0]);
    return parsed ? { ...parsed, label: parsed.defaultLabel } : null;
  }

  function formatSummaryLink(link) {
    const label = escapeHtml(link.label || link.defaultLabel);
    if (link.kind === 'note') {
      const safePath = escapeHtml(link.path);
      return `<a href="#" class="clue-summary-link" data-summary-note-path="${safePath}" title="Open note ${safePath}">${label}</a>`;
    }
    const safeTab = escapeHtml(link.tab);
    const safePage = String(link.page);
    const highlightAttr = link.highlight ? ` data-summary-pdf-highlight="${escapeHtml(link.highlight)}"` : '';
    return `<a href="#" class="clue-summary-link" data-summary-pdf-tab="${safeTab}" data-summary-pdf-page="${safePage}"${highlightAttr} title="Open ${safeTab} page ${safePage}">${label}</a>`;
  }

  function renderSummaryHtml(summary) {
    const source = String(summary || '');
    const pattern = /\[\[([^\]\n]+)\]\]|\[([^\]\n]+)\]\(([^)\n]+)\)/g;
    let out = '';
    let offset = 0;
    let match;
    while ((match = pattern.exec(source))) {
      if (match.index > offset) out += escapeHtml(source.slice(offset, match.index));
      if (match[1] != null) {
        const link = parseSidebarLink(match[1]);
        out += link ? formatSummaryLink(link) : escapeHtml(match[0]);
      } else {
        const parsed = parseSidebarTarget(match[3]);
        out += parsed ? formatSummaryLink({ ...parsed, label: match[2].trim() || parsed.defaultLabel }) : escapeHtml(match[0]);
      }
      offset = pattern.lastIndex;
    }
    if (offset < source.length) out += escapeHtml(source.slice(offset));
    return out;
  }

  function normalizeStore(raw) {
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (!parsed || typeof parsed !== 'object') return { version: 1, name: '', updatedAt: 0, entries: [], links: [] };
    const entries = Array.isArray(parsed.entries)
      ? parsed.entries.filter((e) => e && e.name).map((e) => ({
          id: String(e.id || makeId('e')),
          kind: KINDS.includes(String(e.kind || '').toLowerCase()) ? String(e.kind).toLowerCase() : 'clue',
          name: String(e.name).trim(),
          status: String(e.status || 'Unknown').trim(),
          summary: String(e.summary || '').trim(),
          notePath: String(e.notePath || '').trim(),
          playerSafe: Boolean(e.playerSafe),
        }))
      : [];
    const validIds = new Set(entries.map((e) => e.id));
    validIds.add(THE_PARTY_ID);
    const links = Array.isArray(parsed.links)
      ? parsed.links.filter((l) => l && l.fromId && l.toId && validIds.has(l.fromId) && validIds.has(l.toId)).map((l) => ({
          id: String(l.id || makeId('l')),
          fromId: String(l.fromId),
          toId: String(l.toId),
          label: String(l.label || 'linked to').trim(),
          summary: String(l.summary || '').trim(),
          playerSafe: Boolean(l.playerSafe),
        }))
      : [];
    return {
      version: 1,
      name: String(parsed.name || '').trim(),
      updatedAt: Number(parsed.updatedAt) || 0,
      entries,
      links,
    };
  }

  function setSaveBadge(state, label) {
    const badge = $('#cluesSaveBadge');
    if (!badge) return;
    badge.dataset.state = state;
    badge.textContent = label;
    badge.title = label;
  }

  function setStatus(message, isError = false) {
    const el = $('#cluesStatus');
    if (!el) return;
    el.textContent = message || '';
    el.classList.toggle('is-error', Boolean(isError));
  }

  function setEntryFormOpen(open) {
    const form = $('#clueEntryForm');
    const toggle = $('#cluesToggleEntryForm');
    if (!form) return;
    form.hidden = !open;
    if (toggle) toggle.setAttribute('aria-expanded', String(open));
    if (!open) closeNotePicker();
  }

  function setLinkFormOpen(open, { scrollIntoView = false } = {}) {
    const form = $('#clueLinkForm');
    const toggle = $('#cluesToggleLinkForm');
    if (!form) return;
    form.hidden = !open;
    if (toggle) toggle.setAttribute('aria-expanded', String(open));
    if (open && scrollIntoView) {
      form.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
    }
  }

  function openLinkEditor(link) {
    editingLinkId = link.id;
    syncLinkEntitySelects();
    $('#clueLinkFrom').value = link.fromId;
    $('#clueLinkTo').value = link.toId;
    $('#clueLinkLabel').value = link.label;
    const summaryEl = $('#clueLinkSummary');
    if (summaryEl) summaryEl.value = link.summary || '';
    $('#clueLinkPlayerSafe').checked = Boolean(link.playerSafe);
    const submitBtn = $('#clueLinkForm button[type="submit"]');
    if (submitBtn) submitBtn.textContent = 'Update connection';
    setLinkFormOpen(true, { scrollIntoView: true });
    $('#clueLinkLabel')?.focus();
  }

  function openNewLinkForm(fromEntry) {
    editingLinkId = '';
    syncLinkEntitySelects();
    if (fromEntry) {
      $('#clueLinkFrom').value = fromEntry.id;
      if ($('#clueLinkTo').value === fromEntry.id) $('#clueLinkTo').value = THE_PARTY_ID;
      $('#clueLinkPlayerSafe').checked = Boolean(fromEntry.playerSafe);
    }
    $('#clueLinkLabel').value = '';
    const summaryEl = $('#clueLinkSummary');
    if (summaryEl) summaryEl.value = '';
    const submitBtn = $('#clueLinkForm button[type="submit"]');
    if (submitBtn) submitBtn.textContent = '＋ Link';
    setLinkFormOpen(true, { scrollIntoView: true });
    $('#clueLinkLabel')?.focus();
  }

  function toggleLinkVisibility(link) {
    link.playerSafe = !link.playerSafe;
    persistStore('Updated connection visibility.');
    render();
  }

  function deleteLink(linkId) {
    store.links = store.links.filter((l) => l.id !== linkId);
    expandedLinkSummaries.delete(linkId);
    if (editingLinkId === linkId) resetLinkForm();
    persistStore('Removed connection.');
    render();
  }

  function closeNoteCreateRow() {
    const row = $('#clueNoteCreateRow');
    const newBtn = $('#clueNotePickerNewBtn');
    const input = $('#clueNoteCreateName');
    if (row) row.hidden = true;
    if (newBtn) newBtn.setAttribute('aria-expanded', 'false');
    if (input) input.value = '';
  }

  function closeNotePicker() {
    const picker = $('#clueNotePicker');
    const btn = $('#clueInsertNoteLink');
    if (picker) picker.hidden = true;
    if (btn) btn.setAttribute('aria-expanded', 'false');
    closeNoteCreateRow();
  }

  function syncClearNoteButton() {
    const clearBtn = $('#clueClearNoteLink');
    const input = $('#clueEntryNotePath');
    if (clearBtn && input) clearBtn.hidden = !String(input.value || '').trim();
  }

  async function populateNotePicker() {
    const select = $('#clueNotePickerSelect');
    if (!select) return;
    select.replaceChildren();
    try {
      const documents = await parentGM()?.sidebarData?.listDocuments?.() || [];
      const filtered = documents.filter((item) => /^(characters|notes|monsters)\//i.test(item.path || ''));
      if (!filtered.length) {
        select.appendChild(new Option('No documents found', ''));
        return;
      }
      filtered.forEach((item) => {
        const name = item.name || item.path.split('/').pop().replace(/\.md$/i, '');
        const opt = new Option(`${name} (${item.path})`, item.path);
        opt.dataset.docName = name;
        select.appendChild(opt);
      });
    } catch {
      select.appendChild(new Option('Could not load documents', ''));
    }
  }

  function fileStorageKey(filePath) {
    return filePath === DEFAULT_DATA_FILE ? STORAGE_KEY : `${STORAGE_KEY}:${filePath}`;
  }

  function slugifySetName(name) {
    return String(name || '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'clues-set';
  }

  function displayNameForFile(filePath, parsedName = '') {
    if (parsedName) return parsedName;
    if (!filePath) return 'No set selected';
    return filePath
      .replace(/^clues\//i, '')
      .replace(/\.json$/i, '')
      .replace(/[-_]+/g, ' ')
      .replace(/\b\w/g, (c) => c.toUpperCase());
  }

  function loadLocalSetsList() {
    try {
      const raw = JSON.parse(localStorage.getItem(LOCAL_SETS_KEY) || '[]');
      return Array.isArray(raw) ? raw.filter((p) => typeof p === 'string' && p.trim()) : [];
    } catch { return []; }
  }

  function saveLocalSetsList(list) {
    try { localStorage.setItem(LOCAL_SETS_KEY, JSON.stringify(list)); } catch {}
  }

  function rememberLocalSet(filePath) {
    if (!filePath) return;
    const list = loadLocalSetsList();
    if (!list.includes(filePath)) {
      list.push(filePath);
      saveLocalSetsList(list);
    }
    try { localStorage.setItem(ACTIVE_FILE_KEY, filePath); } catch {}
  }

  function syncFileSelect() {
    const select = $('#cluesFileSelect');
    const delBtn = $('#cluesDeleteFileBtn');
    const saveAsBtn = $('#cluesSaveAsBtn');
    if (delBtn) delBtn.disabled = !activeFile;
    if (saveAsBtn) saveAsBtn.disabled = !activeFile;
    if (!select) return;
    select.replaceChildren();
    if (!availableFiles.length) {
      select.appendChild(new Option('No sets yet', ''));
      select.disabled = true;
      return;
    }
    select.disabled = false;
    availableFiles.forEach((filePath) => {
      const label = filePath === activeFile && store.name
        ? store.name
        : displayNameForFile(filePath);
      const opt = new Option(label, filePath);
      opt.title = filePath;
      select.appendChild(opt);
    });
    select.value = activeFile;
  }

  async function refreshAvailableFiles() {
    const found = new Set(loadLocalSetsList());
    // Include legacy localStorage data if present and no set list has tracked it yet.
    try {
      if (localStorage.getItem(STORAGE_KEY)) found.add(DEFAULT_DATA_FILE);
    } catch {}
    const data = parentGM()?.data;
    if (data?.getStatus?.().connected && typeof data.listFiles === 'function') {
      try {
        const files = await data.listFiles();
        files.forEach((p) => {
          if (p === DEFAULT_DATA_FILE || /^clues\/.+\.json$/i.test(p)) found.add(p);
        });
      } catch {}
    }
    if (activeFile && found.size === 0) found.add(activeFile);
    availableFiles = Array.from(found).sort((a, b) =>
      displayNameForFile(a).localeCompare(displayNameForFile(b))
    );
    if (activeFile && !availableFiles.includes(activeFile)) {
      activeFile = availableFiles[0] || '';
    }
    syncFileSelect();
  }

  function saveLocal() {
    try {
      localStorage.setItem(fileStorageKey(activeFile), JSON.stringify(store));
      rememberLocalSet(activeFile);
    } catch {}
  }

  async function persistStore(statusMessage = 'Saved.', { showStatus = false } = {}) {
    if (!activeFile) {
      activeFile = `${SETS_DIR}/clues-and-npcs.json`;
    }
    store.updatedAt = Date.now();
    setSaveBadge('pending', 'Saving…');
    saveLocal();
    const data = parentGM()?.data;
    if (data?.getStatus?.().connected && !data.getStatus().readOnly && typeof data.writeFile === 'function') {
      try {
        await data.writeFile(activeFile, JSON.stringify(store, null, 2) + '\n');
        setSaveBadge('saved', `Saved: ${activeFile.replace(/^clues\//i, '')}`);
        if (showStatus) setStatus(`${statusMessage} (synced to ${activeFile})`);
        else setStatus('');
        pushLanActiveCluesSet(activeFile);
        return;
      } catch (err) {
        setSaveBadge('error', 'Sync failed');
        setStatus(`Saved locally; folder sync failed: ${err?.message || err}`, true);
        return;
      }
    }
    setSaveBadge('saved', 'Saved locally');
    pushLanActiveCluesSet(activeFile);
    if (showStatus) setStatus(`${statusMessage} (saved in this browser)`);
    else setStatus('');
  }

  async function loadStore(targetFile = '') {
    if (targetFile) {
      activeFile = targetFile;
    } else {
      try { activeFile = localStorage.getItem(ACTIVE_FILE_KEY) || ''; } catch { activeFile = ''; }
      if (!activeFile) {
        await refreshAvailableFiles();
        activeFile = availableFiles[0] || '';
      }
    }
    if (!activeFile) {
      store = { version: 1, name: '', updatedAt: 0, entries: [], links: [] };
      setSaveBadge('saved', 'No set');
      await refreshAvailableFiles();
      return;
    }
    let local = null;
    try {
      const raw = localStorage.getItem(fileStorageKey(activeFile));
      if (raw) local = normalizeStore(raw);
    } catch {}

    let remote = null;
    const data = parentGM()?.data;
    if (data?.getStatus?.().connected && typeof data.readFile === 'function') {
      try {
        const raw = await data.readFile(activeFile);
        if (raw) remote = normalizeStore(raw);
      } catch {}
    }

    if (remote && (!local || remote.updatedAt >= local.updatedAt)) {
      store = remote;
      saveLocal();
      setSaveBadge('saved', `Saved: ${activeFile.replace(/^clues\//i, '')}`);
    } else if (local) {
      store = local;
      setSaveBadge('saved', 'Saved locally');
    } else {
      store = { version: 1, name: '', updatedAt: 0, entries: [], links: [] };
      setSaveBadge('saved', data?.getStatus?.().connected ? 'Ready' : 'Saved locally');
    }
    rememberLocalSet(activeFile);
    await refreshAvailableFiles();
    pushLanActiveCluesSet(activeFile);
  }

  function closeFileCreateRow() {
    const row = $('#cluesFileCreateRow');
    const input = $('#cluesFileNameInput');
    if (row) row.hidden = true;
    if (input) input.value = '';
    $('#cluesNewFileBtn')?.setAttribute('aria-expanded', 'false');
    $('#cluesSaveAsBtn')?.setAttribute('aria-expanded', 'false');
  }

  function openFileCreateRow(mode = 'new') {
    fileCreateMode = mode;
    const row = $('#cluesFileCreateRow');
    const input = $('#cluesFileNameInput');
    const confirmBtn = $('#cluesFileCreateConfirm');
    if (!row || !input) return;
    row.hidden = false;
    $('#cluesNewFileBtn')?.setAttribute('aria-expanded', String(mode === 'new'));
    $('#cluesSaveAsBtn')?.setAttribute('aria-expanded', String(mode === 'save-as'));
    if (confirmBtn) confirmBtn.textContent = mode === 'save-as' ? 'Save copy' : 'Create';
    input.value = mode === 'save-as' ? (store.name ? `${store.name} Copy` : '') : '';
    input.placeholder = mode === 'save-as' ? 'New file name for copy…' : 'Set name (e.g. Deadlands Act 1)…';
    input.focus();
    input.select();
  }

  async function confirmFileCreate() {
    const input = $('#cluesFileNameInput');
    const rawName = (input?.value || '').trim();
    if (!rawName) {
      input?.focus();
      setStatus('Enter a name for the set.', true);
      return;
    }
    let candidate = `${SETS_DIR}/${slugifySetName(rawName)}.json`;
    if (availableFiles.includes(candidate)) {
      candidate = `${SETS_DIR}/${slugifySetName(rawName)}-${Date.now().toString(36).slice(-4)}.json`;
    }
    const nextStore = fileCreateMode === 'save-as'
      ? { ...normalizeStore(store), name: rawName, updatedAt: Date.now() }
      : { version: 1, name: rawName, updatedAt: Date.now(), entries: [], links: [] };
    activeFile = candidate;
    store = nextStore;
    expandedEntryLinks.clear();
    expandedEntrySummaries.clear();
    expandedLinkSummaries.clear();
    resetEntryForm();
    resetLinkForm();
    closeFileCreateRow();
    await persistStore(fileCreateMode === 'save-as' ? `Saved copy as "${rawName}".` : `Created set "${rawName}".`, { showStatus: true });
    await refreshAvailableFiles();
    render();
  }

  async function deleteActiveSet() {
    if (!activeFile) return;
    const label = store.name || displayNameForFile(activeFile);
    if (!window.confirm(`Delete set "${label}" (${activeFile})? This cannot be undone.`)) return;

    const doomed = activeFile;
    const data = parentGM()?.data;
    if (data?.getStatus?.().connected && !data.getStatus().readOnly && typeof data.removeFile === 'function') {
      try {
        await data.removeFile(doomed);
      } catch (err) {
        if (err?.name !== 'NotFoundError') {
          setStatus(`Could not delete file from folder: ${err?.message || err}`, true);
          return;
        }
      }
    }

    try { localStorage.removeItem(fileStorageKey(doomed)); } catch {}
    const remainingLocal = loadLocalSetsList().filter((p) => p !== doomed);
    saveLocalSetsList(remainingLocal);

    activeFile = '';
    try { localStorage.removeItem(ACTIVE_FILE_KEY); } catch {}
    availableFiles = availableFiles.filter((p) => p !== doomed);
    expandedEntryLinks.clear();
    expandedEntrySummaries.clear();
    expandedLinkSummaries.clear();
    resetEntryForm();
    resetLinkForm();

    await refreshAvailableFiles();
    const nextFile = availableFiles[0] || '';
    if (nextFile) {
      await loadStore(nextFile);
    } else {
      store = { version: 1, name: '', updatedAt: 0, entries: [], links: [] };
      setSaveBadge('saved', 'No set');
      syncFileSelect();
      pushLanActiveCluesSet('');
    }
    setStatus(`Deleted set "${label}".`);
    render();
  }

  function syncStatusDropdown(kindSelect, statusSelect, preferredValue = '') {
    if (!kindSelect || !statusSelect) return;
    const opts = STATUS_OPTIONS[kindSelect.value] || STATUS_OPTIONS.clue;
    statusSelect.replaceChildren();
    opts.forEach((opt) => {
      const el = document.createElement('option');
      el.value = opt;
      el.textContent = opt;
      statusSelect.appendChild(el);
    });
    if (preferredValue && opts.includes(preferredValue)) statusSelect.value = preferredValue;
  }

  function syncLinkEntitySelects() {
    const fromSel = $('#clueLinkFrom');
    const toSel = $('#clueLinkTo');
    if (!fromSel || !toSel) return;
    const prevFrom = fromSel.value;
    const prevTo = toSel.value;
    const sorted = [...store.entries].sort((a, b) => a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name));

    [fromSel, toSel].forEach((sel) => {
      sel.replaceChildren();
      sel.appendChild(new Option('[PARTY] The Party', THE_PARTY_ID));
      sorted.forEach((entry) => {
        const label = `[${entry.kind.toUpperCase()}] ${entry.name}`;
        sel.appendChild(new Option(label, entry.id));
      });
    });

    const isValid = (id) => id === THE_PARTY_ID || sorted.some((e) => e.id === id);
    if (prevFrom && isValid(prevFrom)) fromSel.value = prevFrom;
    else if (sorted.length) fromSel.value = sorted[0].id;
    if (prevTo && isValid(prevTo)) toSel.value = prevTo;
    else toSel.value = THE_PARTY_ID;
  }

  function openLinkedNote(notePath) {
    const gm = parentGM();
    if (!notePath || !gm) return;
    if (typeof gm.sidebarData?.openDocument === 'function') {
      gm.sidebarData.openDocument(notePath).catch(() => {});
      gm.ui?.setSidebarTab?.('current');
    } else if (typeof gm.ui?.openNoteLink === 'function') {
      gm.ui.openNoteLink(notePath);
    }
  }

  function buildPlayerSummaryText() {
    const safeEntries = store.entries.filter((e) => e.playerSafe);
    const safeIds = new Set(safeEntries.map((e) => e.id));
    const safeLinks = store.links.filter((l) => l.playerSafe && safeIds.has(l.fromId) && safeIds.has(l.toId));
    const byId = new Map(safeEntries.map((e) => [e.id, e]));
    byId.set(THE_PARTY_ID, THE_PARTY_ENTITY);
    safeIds.add(THE_PARTY_ID);

    const lines = ['# Known Clues & Contacts'];
    if (!safeEntries.length) {
      lines.push('_No player-safe clues or contacts yet._');
      return lines.join('\n');
    }
    for (const kind of KINDS) {
      const group = safeEntries.filter((e) => e.kind === kind);
      if (!group.length) continue;
      lines.push('', `## ${kind.toUpperCase()}S`);
      group.forEach((e) => {
        const desc = e.summary ? ` — ${e.summary}` : '';
        lines.push(`- **${e.name}** (${e.status})${desc}`);
      });
    }
    if (safeLinks.length) {
      lines.push('', '## KNOWN CONNECTIONS');
      safeLinks.forEach((l) => {
        const desc = l.summary ? ` — ${l.summary}` : '';
        lines.push(`- **${byId.get(l.fromId)?.name}** _${l.label}_ **${byId.get(l.toId)?.name}**${desc}`);
      });
    }
    return lines.join('\n');
  }

  function render() {
    const entriesList = $('#cluesEntryList');
    const linksList = $('#cluesLinkList');
    if (!entriesList || !linksList) return;

    const player = isLanPlayer();
    const effectiveVisFilter = player ? 'player' : activeVisibilityFilter;
    if (player) {
      document.body.classList.add('lan-player');
      activeVisibilityFilter = 'player';
    }

    syncLinkEntitySelects();

    const byId = new Map(store.entries.map((e) => [e.id, e]));
    byId.set(THE_PARTY_ID, THE_PARTY_ENTITY);

    const q = searchQuery.trim().toLowerCase();
    const filteredEntries = store.entries.filter((e) => {
      if (activeKindFilter !== 'all' && e.kind !== activeKindFilter) return false;
      if (effectiveVisFilter === 'player' && !e.playerSafe) return false;
      if (effectiveVisFilter === 'gm' && e.playerSafe) return false;
      if (q) {
        const hay = `${e.name} ${e.kind} ${e.status} ${e.summary} ${e.notePath}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    }).sort((a, b) => a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name));

    const filteredLinks = store.links.filter((l) => {
      const from = byId.get(l.fromId);
      const to = byId.get(l.toId);
      if (!from || !to) return false;
      if (effectiveVisFilter === 'player' && (!l.playerSafe || !from.playerSafe || !to.playerSafe)) return false;
      if (effectiveVisFilter === 'gm' && l.playerSafe) return false;
      if (q) {
        const hay = `${from.name} ${l.label} ${to.name} ${l.summary || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const entryCountEl = $('#cluesEntryCount');
    if (entryCountEl) {
      entryCountEl.textContent = filteredEntries.length === store.entries.length
        ? String(store.entries.length)
        : `${filteredEntries.length} / ${store.entries.length}`;
    }
    const linkCountEl = $('#cluesLinkCount');
    if (linkCountEl) {
      linkCountEl.textContent = filteredLinks.length === store.links.length
        ? String(store.links.length)
        : `${filteredLinks.length} / ${store.links.length}`;
    }

    entriesList.replaceChildren();
    if (!filteredEntries.length) {
      const empty = document.createElement('p');
      empty.className = 'clues-empty';
      empty.textContent = store.entries.length
        ? 'No entries match your current filter.'
        : (player ? 'No player-safe clues or contacts have been shared yet.' : 'No PCs, NPCs, clues, factions, or locations yet.');
      entriesList.appendChild(empty);
    } else {
      filteredEntries.forEach((entry) => {
        const entryLinks = store.links.filter((l) => {
          if (l.fromId !== entry.id && l.toId !== entry.id) return false;
          if (!player) return true;
          const from = byId.get(l.fromId);
          const to = byId.get(l.toId);
          return Boolean(l.playerSafe && from?.playerSafe && to?.playerSafe);
        });
        const relCount = entryLinks.length;
        const isExpanded = expandedEntryLinks.has(entry.id);
        const hasSummary = Boolean(entry.summary);
        const isSummaryExpanded = hasSummary && expandedEntrySummaries.has(entry.id);
        const card = document.createElement('article');
        card.className = `clue-card is-${entry.kind}${entry.playerSafe ? ' is-player-safe' : ' is-gm-secret'}`;
        card.innerHTML = `
          <div class="clue-card-head">
            <div class="clue-card-title-wrap">
              <span class="clue-kind-badge">${escapeHtml(entry.kind.toUpperCase())}</span>
              <strong class="clue-card-name">${escapeHtml(entry.name)}</strong>
              <span class="clue-status-badge">${escapeHtml(entry.status)}</span>
            </div>
            ${player ? '' : `<button type="button" class="clue-vis-toggle${entry.playerSafe ? ' is-safe' : ''}" data-action="toggle-vis" title="Toggle Player-safe vs GM-only">${entry.playerSafe ? 'Player-safe' : 'GM secret'}</button>`}
          </div>
          <div class="clue-card-footer">
            ${hasSummary ? `<button type="button" class="text-button clue-summary-toggle" data-action="toggle-summary" aria-expanded="${isSummaryExpanded}" title="${isSummaryExpanded ? 'Hide details' : 'Show details'}">${isSummaryExpanded ? '▾' : '▸'} Details</button>` : ''}
            <button type="button" class="text-button clue-links-toggle" data-action="toggle-links" aria-expanded="${isExpanded}" title="${isExpanded ? 'Hide connections' : 'Show connections'}">${isExpanded ? '▾' : '▸'} ${relCount} link${relCount === 1 ? '' : 's'}</button>
            ${entry.notePath ? `<button type="button" class="text-button" data-action="open-note">Open note ↗</button>` : ''}
            ${player ? '' : `<button type="button" class="text-button clue-icon-btn" data-action="edit" title="Edit" aria-label="Edit">✎</button>
            <button type="button" class="text-button clue-icon-btn is-danger" data-action="delete" title="Delete" aria-label="Delete">🗑</button>`}
          </div>
          ${isSummaryExpanded ? `<p class="clue-card-summary">${renderSummaryHtml(entry.summary)}</p>` : ''}
          ${isExpanded ? '<div class="clue-card-connections" data-role="connections"></div>' : ''}
        `;
        if (isExpanded) {
          const panel = card.querySelector('[data-role="connections"]');
          if (!entryLinks.length) {
            const emptyMsg = document.createElement('p');
            emptyMsg.className = 'clues-empty';
            emptyMsg.textContent = player ? 'No player-safe connections yet.' : 'No connections yet.';
            panel.appendChild(emptyMsg);
          } else {
            entryLinks.forEach((link) => {
              const isOutgoing = link.fromId === entry.id;
              const other = byId.get(isOutgoing ? link.toId : link.fromId);
              const hasLinkSummary = Boolean(link.summary);
              const isLinkSummaryExpanded = hasLinkSummary && expandedLinkSummaries.has(link.id);
              const item = document.createElement('div');
              item.className = `clue-inline-link${link.playerSafe ? ' is-player-safe' : ' is-gm-secret'}`;
              const mainRow = document.createElement('div');
              mainRow.className = 'clue-inline-link-main';
              const text = document.createElement('span');
              text.className = 'clue-inline-link-text';
              text.innerHTML = isOutgoing
                ? `<span class="clue-link-rel">${escapeHtml(link.label)}</span> → <strong>${escapeHtml(other?.name || 'Unknown')}</strong>`
                : `<strong>${escapeHtml(other?.name || 'Unknown')}</strong> <span class="clue-link-rel">${escapeHtml(link.label)}</span> → this`;
              mainRow.appendChild(text);
              if (!player) {
                const acts = document.createElement('span');
                acts.className = 'clue-link-actions';
                const vis = document.createElement('button');
                vis.type = 'button';
                vis.className = `clue-vis-toggle${link.playerSafe ? ' is-safe' : ''}`;
                vis.textContent = link.playerSafe ? 'Player-safe' : 'GM secret';
                vis.addEventListener('click', () => toggleLinkVisibility(link));
                const editBtn = document.createElement('button');
                editBtn.type = 'button';
                editBtn.className = 'text-button clue-icon-btn';
                editBtn.textContent = '✎';
                editBtn.title = 'Edit connection';
                editBtn.setAttribute('aria-label', 'Edit connection');
                editBtn.addEventListener('click', () => openLinkEditor(link));
                const delBtn = document.createElement('button');
                delBtn.type = 'button';
                delBtn.className = 'text-button clue-icon-btn is-danger';
                delBtn.textContent = '🗑';
                delBtn.title = 'Delete connection';
                delBtn.setAttribute('aria-label', 'Delete connection');
                delBtn.addEventListener('click', () => deleteLink(link.id));
                acts.append(vis, editBtn, delBtn);
                mainRow.appendChild(acts);
              }
              item.appendChild(mainRow);
              if (hasLinkSummary) {
                const footer = document.createElement('div');
                footer.className = 'clue-link-footer';
                const toggleBtn = document.createElement('button');
                toggleBtn.type = 'button';
                toggleBtn.className = 'text-button clue-summary-toggle';
                toggleBtn.setAttribute('aria-expanded', String(isLinkSummaryExpanded));
                toggleBtn.textContent = `${isLinkSummaryExpanded ? '▾' : '▸'} Details`;
                toggleBtn.addEventListener('click', () => {
                  if (expandedLinkSummaries.has(link.id)) expandedLinkSummaries.delete(link.id);
                  else expandedLinkSummaries.add(link.id);
                  render();
                });
                footer.appendChild(toggleBtn);
                item.appendChild(footer);
                if (isLinkSummaryExpanded) {
                  const summaryP = document.createElement('p');
                  summaryP.className = 'clue-card-summary clue-link-summary';
                  summaryP.innerHTML = renderSummaryHtml(link.summary);
                  item.appendChild(summaryP);
                }
              }
              panel.appendChild(item);
            });
          }
          if (!player) {
            const addBtn = document.createElement('button');
            addBtn.type = 'button';
            addBtn.className = 'text-button clue-inline-add-link';
            addBtn.textContent = '＋ Add connection';
            addBtn.addEventListener('click', () => openNewLinkForm(entry));
            panel.appendChild(addBtn);
          }
        }
        card.querySelector('[data-action="toggle-vis"]')?.addEventListener('click', () => {
          if (isLanPlayer()) return;
          entry.playerSafe = !entry.playerSafe;
          persistStore(`Marked "${entry.name}" as ${entry.playerSafe ? 'player-safe' : 'GM secret'}.`);
          render();
        });
        card.querySelectorAll('[data-action="toggle-summary"]').forEach((el) => {
          el.addEventListener('click', (e) => {
            if (e.target.closest?.('.clue-summary-link')) return;
            if (expandedEntrySummaries.has(entry.id)) expandedEntrySummaries.delete(entry.id);
            else expandedEntrySummaries.add(entry.id);
            render();
          });
        });
        card.querySelector('[data-action="toggle-links"]')?.addEventListener('click', () => {
          if (expandedEntryLinks.has(entry.id)) expandedEntryLinks.delete(entry.id);
          else expandedEntryLinks.add(entry.id);
          render();
        });
        card.querySelector('[data-action="open-note"]')?.addEventListener('click', () => openLinkedNote(entry.notePath));
        card.querySelector('[data-action="edit"]')?.addEventListener('click', () => {
          if (isLanPlayer()) return;
          editingId = entry.id;
          $('#clueEntryKind').value = entry.kind;
          syncStatusDropdown($('#clueEntryKind'), $('#clueEntryStatus'), entry.status);
          $('#clueEntryName').value = entry.name;
          $('#clueEntrySummary').value = entry.summary;
          $('#clueEntryNotePath').value = entry.notePath;
          $('#clueEntryPlayerSafe').checked = entry.playerSafe;
          $('#clueEntrySubmit').textContent = 'Update entry';
          syncClearNoteButton();
          setEntryFormOpen(true);
          $('#clueEntryName').focus();
        });
        card.querySelector('[data-action="delete"]')?.addEventListener('click', () => {
          if (isLanPlayer()) return;
          if (!window.confirm(`Delete "${entry.name}" and its connections?`)) return;
          store.entries = store.entries.filter((e) => e.id !== entry.id);
          store.links = store.links.filter((l) => l.fromId !== entry.id && l.toId !== entry.id);
          expandedEntryLinks.delete(entry.id);
          expandedEntrySummaries.delete(entry.id);
          if (editingId === entry.id) resetEntryForm();
          persistStore(`Deleted "${entry.name}".`);
          render();
        });
        entriesList.appendChild(card);
      });
    }

    linksList.replaceChildren();
    if (!filteredLinks.length) {
      const empty = document.createElement('p');
      empty.className = 'clues-empty';
      empty.textContent = store.links.length
        ? 'No connections match your current filter.'
        : (player ? 'No player-safe connections yet.' : 'No relationships linked yet.');
      linksList.appendChild(empty);
    } else {
      filteredLinks.forEach((link) => {
        const from = byId.get(link.fromId);
        const to = byId.get(link.toId);
        const hasLinkSummary = Boolean(link.summary);
        const isLinkSummaryExpanded = hasLinkSummary && expandedLinkSummaries.has(link.id);
        const row = document.createElement('div');
        row.className = `clue-link-row${link.playerSafe ? ' is-player-safe' : ' is-gm-secret'}`;
        row.innerHTML = `
          <div class="clue-link-main">
            <div class="clue-link-text">
              <strong>${escapeHtml(from.name)}</strong>
              <span class="clue-link-rel">${escapeHtml(link.label)}</span>
              <strong>${escapeHtml(to.name)}</strong>
            </div>
            ${player ? '' : `<div class="clue-link-actions">
              <button type="button" class="clue-vis-toggle${link.playerSafe ? ' is-safe' : ''}" data-action="toggle-link-vis">${link.playerSafe ? 'Player-safe' : 'GM secret'}</button>
              <button type="button" class="text-button clue-icon-btn" data-action="edit-link" title="Edit connection" aria-label="Edit connection">✎</button>
              <button type="button" class="text-button clue-icon-btn is-danger" data-action="delete-link" title="Delete connection" aria-label="Delete connection">🗑</button>
            </div>`}
          </div>
          ${hasLinkSummary ? `<div class="clue-link-footer"><button type="button" class="text-button clue-summary-toggle" data-action="toggle-link-summary" aria-expanded="${isLinkSummaryExpanded}">${isLinkSummaryExpanded ? '▾' : '▸'} Details</button></div>` : ''}
          ${isLinkSummaryExpanded ? `<p class="clue-card-summary clue-link-summary">${renderSummaryHtml(link.summary)}</p>` : ''}
        `;
        row.querySelector('[data-action="toggle-link-summary"]')?.addEventListener('click', () => {
          if (expandedLinkSummaries.has(link.id)) expandedLinkSummaries.delete(link.id);
          else expandedLinkSummaries.add(link.id);
          render();
        });
        row.querySelector('[data-action="toggle-link-vis"]')?.addEventListener('click', () => {
          if (isLanPlayer()) return;
          toggleLinkVisibility(link);
        });
        row.querySelector('[data-action="edit-link"]')?.addEventListener('click', () => {
          if (isLanPlayer()) return;
          openLinkEditor(link);
        });
        row.querySelector('[data-action="delete-link"]')?.addEventListener('click', () => {
          if (isLanPlayer()) return;
          deleteLink(link.id);
        });
        linksList.appendChild(row);
      });
    }

    document.querySelectorAll('[data-clue-kind-filter]').forEach((btn) => {
      const active = btn.dataset.clueKindFilter === activeKindFilter;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', String(active));
    });
    document.querySelectorAll('[data-clue-vis-filter]').forEach((btn) => {
      const active = btn.dataset.clueVisFilter === effectiveVisFilter;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', String(active));
    });
  }

  function resetLinkForm() {
    editingLinkId = '';
    const form = $('#clueLinkForm');
    if (form) form.reset();
    syncLinkEntitySelects();
    const submitBtn = $('#clueLinkForm button[type="submit"]');
    if (submitBtn) submitBtn.textContent = '＋ Link';
    setLinkFormOpen(false);
  }

  function resetEntryForm() {
    editingId = '';
    const form = $('#clueEntryForm');
    if (form) form.reset();
    syncStatusDropdown($('#clueEntryKind'), $('#clueEntryStatus'));
    syncClearNoteButton();
    closeNotePicker();
    const submit = $('#clueEntrySubmit');
    if (submit) submit.textContent = 'Save entry';
    setEntryFormOpen(false);
  }

  function bindEvents() {
    const kindSelect = $('#clueEntryKind');
    const statusSelect = $('#clueEntryStatus');
    kindSelect?.addEventListener('change', () => syncStatusDropdown(kindSelect, statusSelect));

    $('#cluesTab')?.addEventListener('click', () => {
      if (isLanPlayer()) syncPlayerCluesFromLan();
    });

    $('#clueEntryForm')?.addEventListener('submit', (e) => {
      e.preventDefault();
      if (isLanPlayer()) return;
      const name = ($('#clueEntryName')?.value || '').trim();
      if (!name) return;
      const payload = {
        kind: kindSelect?.value || 'clue',
        name,
        status: statusSelect?.value || 'Unknown',
        summary: ($('#clueEntrySummary')?.value || '').trim(),
        notePath: ($('#clueEntryNotePath')?.value || '').trim(),
        playerSafe: Boolean($('#clueEntryPlayerSafe')?.checked),
      };
      if (editingId) {
        const existing = store.entries.find((item) => item.id === editingId);
        if (existing) Object.assign(existing, payload);
        persistStore(`Updated "${name}".`);
      } else {
        store.entries.push({ id: makeId('e'), ...payload });
        persistStore(`Added "${name}".`);
      }
      resetEntryForm();
      render();
    });

    $('#cluesToggleEntryForm')?.addEventListener('click', () => {
      if (isLanPlayer()) return;
      const form = $('#clueEntryForm');
      if (!form) return;
      if (!form.hidden && !editingId) {
        resetEntryForm();
      } else {
        editingId = '';
        $('#clueEntrySubmit').textContent = 'Save entry';
        setEntryFormOpen(true);
        $('#clueEntryName')?.focus();
      }
    });

    $('#cluesToggleLinkForm')?.addEventListener('click', () => {
      if (isLanPlayer()) return;
      const form = $('#clueLinkForm');
      if (!form) return;
      if (!form.hidden && !editingLinkId) {
        resetLinkForm();
      } else {
        editingLinkId = '';
        const submitBtn = $('#clueLinkForm button[type="submit"]');
        if (submitBtn) submitBtn.textContent = '＋ Link';
        syncLinkEntitySelects();
        setLinkFormOpen(true);
        $('#clueLinkLabel')?.focus();
      }
    });

    $('#clueLinkCancel')?.addEventListener('click', resetLinkForm);

    $('#clueInsertNoteLink')?.addEventListener('click', async () => {
      const picker = $('#clueNotePicker');
      const btn = $('#clueInsertNoteLink');
      if (!picker) return;
      const opening = picker.hidden;
      picker.hidden = !opening;
      btn?.setAttribute('aria-expanded', String(opening));
      if (opening) await populateNotePicker();
    });

    $('#clueNotePickerApply')?.addEventListener('click', () => {
      const select = $('#clueNotePickerSelect');
      const opt = select?.selectedOptions?.[0];
      const pathVal = opt?.value || '';
      if (!pathVal) return;
      $('#clueEntryNotePath').value = pathVal;
      if (!editingId && /^(characters|monsters)\//i.test(pathVal)) {
        const kindSel = $('#clueEntryKind');
        const nextKind = /^characters\//i.test(pathVal) ? 'pc' : 'npc';
        if (kindSel && kindSel.value !== nextKind) {
          kindSel.value = nextKind;
          syncStatusDropdown(kindSel, $('#clueEntryStatus'));
        }
      }
      const fallbackName = pathVal.split('/').pop().replace(/\.md$/i, '');
      const docName = (opt.dataset?.docName || fallbackName).trim();
      if (!$('#clueEntryName').value.trim() && docName) {
        $('#clueEntryName').value = docName;
      }
      syncClearNoteButton();
      closeNotePicker();
    });

    $('#clueNotePickerCancel')?.addEventListener('click', closeNotePicker);

    $('#clueNotePickerNewBtn')?.addEventListener('click', () => {
      const row = $('#clueNoteCreateRow');
      const newBtn = $('#clueNotePickerNewBtn');
      const input = $('#clueNoteCreateName');
      if (!row) return;
      const opening = row.hidden;
      row.hidden = !opening;
      newBtn?.setAttribute('aria-expanded', String(opening));
      if (opening && input) {
        if (!input.value.trim()) {
          input.value = ($('#clueEntryName')?.value || '').trim();
        }
        input.focus();
        input.select();
      }
    });

    $('#clueNoteCreateCancel')?.addEventListener('click', closeNoteCreateRow);

    const createAndLinkNote = async () => {
      const input = $('#clueNoteCreateName');
      const createBtn = $('#clueNoteCreateBtn');
      const noteName = (input?.value || '').trim();
      if (!noteName) {
        input?.focus();
        setStatus('Enter a name for the new note.', true);
        return;
      }
      const gm = parentGM();
      const status = gm?.data?.getStatus?.() || {};
      if (!status.connected || status.readOnly || typeof gm?.data?.writeTextDocument !== 'function') {
        setStatus('Connect a writable data folder to create a note.', true);
        return;
      }
      if (createBtn) createBtn.disabled = true;
      try {
        const summary = ($('#clueEntrySummary')?.value || '').trim();
        const body = summary ? `# ${noteName}

${summary}` : `# ${noteName}`;
        const createdPath = await gm.data.writeTextDocument('note', noteName, body, '');
        if (!createdPath) throw new Error('Could not determine the new note path.');
        $('#clueEntryNotePath').value = createdPath;
        if (!$('#clueEntryName').value.trim()) {
          $('#clueEntryName').value = noteName;
        }
        syncClearNoteButton();
        closeNotePicker();
        setStatus(`Created note "${noteName}" (${createdPath}).`);
      } catch (err) {
        setStatus(`Could not create note: ${err?.message || err}`, true);
      } finally {
        if (createBtn) createBtn.disabled = false;
      }
    };

    $('#clueNoteCreateBtn')?.addEventListener('click', createAndLinkNote);
    $('#clueNoteCreateName')?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        createAndLinkNote();
      }
    });

    $('#clueClearNoteLink')?.addEventListener('click', () => {
      $('#clueEntryNotePath').value = '';
      syncClearNoteButton();
    });

    $('#clueEntryCancel')?.addEventListener('click', resetEntryForm);

    $('#clueLinkForm')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const fromId = $('#clueLinkFrom')?.value || '';
      const toId = $('#clueLinkTo')?.value || '';
      const label = ($('#clueLinkLabel')?.value || '').trim() || 'linked to';
      const summary = ($('#clueLinkSummary')?.value || '').trim();
      const playerSafe = Boolean($('#clueLinkPlayerSafe')?.checked);
      if (!fromId || !toId) {
        setStatus('Add at least two entries before linking them.', true);
        return;
      }
      if (fromId === toId) {
        setStatus('Pick two different entries to connect.', true);
        return;
      }
      if (editingLinkId) {
        const existing = store.links.find((l) => l.id === editingLinkId);
        if (existing) Object.assign(existing, { fromId, toId, label, summary, playerSafe });
        resetLinkForm();
        persistStore('Updated connection.');
      } else {
        store.links.push({ id: makeId('l'), fromId, toId, label, summary, playerSafe });
        resetLinkForm();
        persistStore('Added connection.');
      }
      render();
    });

    document.querySelectorAll('[data-clue-kind-filter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        activeKindFilter = btn.dataset.clueKindFilter || 'all';
        render();
      });
    });

    document.querySelectorAll('[data-clue-vis-filter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        activeVisibilityFilter = btn.dataset.clueVisFilter || 'all';
        render();
      });
    });

    const handleSummaryLinkClick = (e) => {
      const link = e.target.closest?.('.clue-summary-link');
      if (!link) return;
      e.preventDefault();
      if (link.dataset.summaryNotePath) {
        openLinkedNote(link.dataset.summaryNotePath);
        return;
      }
      const tab = link.dataset.summaryPdfTab;
      const page = Number(link.dataset.summaryPdfPage);
      const highlightText = link.dataset.summaryPdfHighlight || '';
      if (!tab || !page) return;
      const host = hostWindow();
      if (host) {
        host.postMessage({ type: 'gm-open-rules-reference', tab, page, highlightText }, '*');
      } else {
        const gm = parentGM();
        gm?.ui?.setWorkspaceMode?.('rulebooks', { skipViewerRestore: true });
        gm?.pdfviewer?.setTabAndPage?.(tab, page, { highlightText });
      }
    };
    $('#cluesEntryList')?.addEventListener('click', handleSummaryLinkClick);
    $('#cluesLinkList')?.addEventListener('click', handleSummaryLinkClick);

    $('#cluesFileSelect')?.addEventListener('change', async (e) => {
      if (isLanPlayer()) return;
      const nextFile = e.target.value;
      if (!nextFile || nextFile === activeFile) return;
      expandedEntryLinks.clear();
      expandedEntrySummaries.clear();
    expandedLinkSummaries.clear();
      resetEntryForm();
      resetLinkForm();
      await loadStore(nextFile);
      render();
    });

    $('#cluesNewFileBtn')?.addEventListener('click', () => {
      if (isLanPlayer()) return;
      const row = $('#cluesFileCreateRow');
      if (row && !row.hidden && fileCreateMode === 'new') closeFileCreateRow();
      else openFileCreateRow('new');
    });

    $('#cluesSaveAsBtn')?.addEventListener('click', () => {
      if (isLanPlayer()) return;
      const row = $('#cluesFileCreateRow');
      if (row && !row.hidden && fileCreateMode === 'save-as') closeFileCreateRow();
      else openFileCreateRow('save-as');
    });

    $('#cluesFileCreateConfirm')?.addEventListener('click', () => {
      if (isLanPlayer()) return;
      confirmFileCreate();
    });
    $('#cluesFileCreateCancel')?.addEventListener('click', closeFileCreateRow);
    $('#cluesDeleteFileBtn')?.addEventListener('click', () => {
      if (isLanPlayer()) return;
      deleteActiveSet();
    });
    $('#cluesFileNameInput')?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        confirmFileCreate();
      }
    });

    $('#cluesPanel')?.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      const fileRow = $('#cluesFileCreateRow');
      if (fileRow && !fileRow.hidden) {
        e.preventDefault();
        closeFileCreateRow();
        return;
      }
      const createRow = $('#clueNoteCreateRow');
      if (createRow && !createRow.hidden) {
        e.preventDefault();
        closeNoteCreateRow();
        return;
      }
      const picker = $('#clueNotePicker');
      if (picker && !picker.hidden) {
        e.preventDefault();
        closeNotePicker();
        return;
      }
      const linkForm = $('#clueLinkForm');
      const entryForm = $('#clueEntryForm');
      if (linkForm && !linkForm.hidden && linkForm.contains(document.activeElement)) {
        e.preventDefault();
        resetLinkForm();
      } else if (entryForm && !entryForm.hidden && entryForm.contains(document.activeElement)) {
        e.preventDefault();
        resetEntryForm();
      }
    });

    $('#cluesSearch')?.addEventListener('input', (e) => {
      searchQuery = e.target.value || '';
      render();
    });

    $('#cluesCopySummary')?.addEventListener('click', async () => {
      const text = buildPlayerSummaryText();
      try {
        await navigator.clipboard.writeText(text);
        setStatus('Copied player-safe summary Markdown to clipboard.');
      } catch {
        setStatus('Could not copy automatically — try Export JSON.', true);
      }
    });

    $('#cluesExportBtn')?.addEventListener('click', () => {
      const filename = activeFile.split('/').pop() || DEFAULT_DATA_FILE;
      const blob = new Blob([JSON.stringify(store, null, 2) + '\n'], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      a.click();
      URL.revokeObjectURL(url);
      setStatus(`Exported ${filename}.`);
    });

    $('#cluesImportInput')?.addEventListener('change', async (e) => {
      if (isLanPlayer()) return;
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        const text = await file.text();
        const imported = normalizeStore(text);
        if (!imported.name && store.name) imported.name = store.name;
        store = imported;
        persistStore(`Imported ${store.entries.length} entries and ${store.links.length} links.`, { showStatus: true });
        render();
      } catch (err) {
        setStatus(`Could not import JSON: ${err?.message || err}`, true);
      } finally {
        e.target.value = '';
      }
    });
  }

  async function init() {
    if (initialized) return;
    if (!$('#cluesPanel')) return;
    initialized = true;
    syncStatusDropdown($('#clueEntryKind'), $('#clueEntryStatus'));
    bindEvents();
    if (isLanPlayer()) {
      document.body.classList.add('lan-player');
      await syncPlayerCluesFromLan();
      syncLanPolling();
      render();
    } else {
      await loadStore();
      render();
    }
    try {
      const targetWin = window.parent && window.parent !== window ? window.parent : window;
      targetWin.addEventListener('gm-data-connection-changed', async () => {
        if (isLanPlayer()) {
          await syncPlayerCluesFromLan();
          render();
          return;
        }
        await loadStore();
        render();
      });
      const handleLanSync = async () => {
        syncLanPolling();
        if (isLanPlayer()) {
          document.body.classList.add('lan-player');
          resetEntryForm();
          resetLinkForm();
          await syncPlayerCluesFromLan();
          render();
        } else if (isLanGm()) {
          pushLanActiveCluesSet(activeFile);
          await loadStore();
          render();
        }
      };
      targetWin.addEventListener('gm-lan-ready', handleLanSync);
      targetWin.addEventListener('gm-lan-changed', handleLanSync);
    } catch {}
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }

  window.WildCardClues = {
    init,
    render,
    getStore: () => store,
    getActiveFile: () => activeFile,
    setActiveFile: (filePath) => loadStore(filePath).then(render),
  };
})();
