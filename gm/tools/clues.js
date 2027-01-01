/* Clue & NPC Relationship Tracker for Table Tools. */
(() => {
  const STORAGE_KEY = 'wildcard-clues-npcs-v1';
  const ACTIVE_FILE_KEY = 'wildcard-clues-active-file-v1';
  const LOCAL_SETS_KEY = 'wildcard-clues-sets-v1';
  const NETWORK_LAYOUT_KEY = 'wildcard-clues-net-layout-v1';
  const DEFAULT_DATA_FILE = 'clues/clues-and-npcs.json';
  const SETS_DIR = 'clues';
  const KINDS = ['pc', 'npc', 'monster', 'clue', 'faction', 'location'];
  const THE_PARTY_ID = '__the_party__';
  const THE_PARTY_ENTITY = { id: THE_PARTY_ID, kind: 'party', name: 'The Party', status: 'Active', summary: '', notePath: '', playerSafe: true };
  const CLUE_STATUS_KEY = 'wildcard-clues-status-options-v1';
  const CLUE_SORT_KEY = 'wildcard-clues-sort-mode-v1';
  const STATUS_OPTIONS = {
    pc: ['Active', 'Injured', 'Missing', 'Retired', 'Dead'],
    npc: ['Unknown', 'Neutral', 'Ally', 'Suspect', 'Hostile', 'Missing', 'Dead'],
    monster: ['Unknown', 'Active', 'Hostile', 'Injured', 'Fled', 'Defeated'],
    clue: ['Hidden', 'Found', 'Verified', 'Red Herring', 'Resolved'],
    faction: ['Unknown', 'Neutral', 'Allied', 'Rival', 'Hostile'],
    location: ['Unvisited', 'Discovered', 'Safe', 'Dangerous', 'Cleared'],
  };

  function normalizeStatusOptions(raw) {
    const out = {};
    KINDS.forEach((kind) => {
      const source = Array.isArray(raw?.[kind]) ? raw[kind] : STATUS_OPTIONS[kind];
      const cleaned = [];
      const seen = new Set();
      source.forEach((item) => {
        const val = String(item || '').trim();
        if (!val || seen.has(val.toLowerCase())) return;
        seen.add(val.toLowerCase());
        cleaned.push(val);
      });
      out[kind] = cleaned.length ? cleaned : [...STATUS_OPTIONS[kind]];
    });
    return out;
  }

  function loadCustomStatusOptions() {
    try {
      const parsed = JSON.parse(localStorage.getItem(CLUE_STATUS_KEY) || 'null');
      return normalizeStatusOptions(parsed);
    } catch {
      return normalizeStatusOptions(null);
    }
  }

  const CLUE_LINK_TYPES_KEY = 'wildcard-clues-link-types-v1';
  const DEFAULT_LINK_TYPES = [
    { label: 'works for', color: '#60a5fa', direction: 'forward' },
    { label: 'suspects', color: '#f59e0b', direction: 'forward' },
    { label: 'hides', color: '#a78bfa', direction: 'forward' },
    { label: 'located at', color: '#34d399', direction: 'forward' },
    { label: 'points to', color: '#38bdf8', direction: 'forward' },
    { label: 'leads to', color: '#22d3ee', direction: 'forward' },
    { label: 'knows', color: '#94a3b8', direction: 'mutual' },
    { label: 'allied with', color: '#4ade80', direction: 'mutual' },
    { label: 'rival', color: '#f87171', direction: 'mutual' },
    { label: 'owes', color: '#fb923c', direction: 'forward' },
    { label: 'linked to', color: '#9ca3af', direction: 'none' },
  ];

  function normalizeLinkDirection(dir) {
    return dir === 'mutual' || dir === 'none' ? dir : 'forward';
  }
  function normalizeLinkColor(color, fallback = '#9ca3af') {
    const raw = String(color || '').trim();
    return /^#[0-9a-f]{6}$/i.test(raw) ? raw : fallback;
  }
  function directionArrow(direction) {
    return direction === 'mutual' ? '↔' : (direction === 'none' ? '—' : '→');
  }
  function normalizeLinkTypes(raw) {
    const source = Array.isArray(raw) ? raw : DEFAULT_LINK_TYPES;
    const out = [];
    const seen = new Set();
    source.forEach((item) => {
      const label = String(item?.label || '').trim();
      if (!label || seen.has(label.toLowerCase())) return;
      seen.add(label.toLowerCase());
      out.push({
        label,
        color: normalizeLinkColor(item?.color),
        direction: normalizeLinkDirection(item?.direction),
      });
    });
    return out.length ? out : DEFAULT_LINK_TYPES.map((item) => ({ ...item }));
  }
  function loadCustomLinkTypes() {
    try {
      const parsed = JSON.parse(localStorage.getItem(CLUE_LINK_TYPES_KEY) || 'null');
      return normalizeLinkTypes(parsed);
    } catch {
      return normalizeLinkTypes(null);
    }
  }
  function saveCustomLinkTypes(raw) {
    const normalized = normalizeLinkTypes(raw);
    try { localStorage.setItem(CLUE_LINK_TYPES_KEY, JSON.stringify(normalized)); } catch {}
    return normalized;
  }

  let statusOptionsByKind = loadCustomStatusOptions();
  let linkTypes = loadCustomLinkTypes();
  let unlinkedOnly = false;
  let sortMode = (() => {
    try { return localStorage.getItem(CLUE_SORT_KEY) === 'alpha' ? 'alpha' : 'kind'; } catch { return 'kind'; }
  })();

  function findLinkType(label) {
    const target = String(label || '').trim().toLowerCase();
    if (!target) return null;
    return linkTypes.find((item) => item.label.toLowerCase() === target) || null;
  }
  function resolveLinkAppearance(link) {
    const preset = findLinkType(link?.label);
    return {
      color: normalizeLinkColor(link?.color || preset?.color, '#9ca3af'),
      direction: normalizeLinkDirection(link?.direction || preset?.direction),
    };
  }
  function syncLinkTypeControls() {
    const sel = $('#clueLinkTypeSelect');
    if (!sel) return;
    const currentVal = sel.value;
    sel.replaceChildren();
    linkTypes.forEach((item) => {
      const opt = document.createElement('option');
      opt.value = item.label;
      opt.textContent = `${directionArrow(item.direction)} ${item.label}`;
      sel.appendChild(opt);
    });
    const customOpt = document.createElement('option');
    customOpt.value = '__custom__';
    customOpt.textContent = '＋ Custom…';
    sel.appendChild(customOpt);
    if (currentVal && Array.from(sel.options).some((opt) => opt.value === currentVal)) {
      sel.value = currentVal;
    }
  }
  function updateLinkCustomRow() {
    const row = $('#clueLinkCustomRow');
    if (!row) return;
    const label = ($('#clueLinkLabel')?.value || '').trim();
    const selVal = $('#clueLinkTypeSelect')?.value || '';
    const isCustom = selVal === '__custom__' || Boolean(label && !findLinkType(label));
    row.hidden = !isCustom;
  }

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
  const URL_PARAMS = new URLSearchParams(window.location.search);
  let activeView = URL_PARAMS.get('view') === 'network' ? 'network' : 'list';
  const networkPositions = new Map();
  let selectedNetworkItem = null;
  let networkFocusMode = false;
  let networkViewBox = null;
  let previousNetworkLayoutSnapshot = null;
  let persistNetworkLayoutTimer = null;
  let initialized = false;
  let playerPollTimer = null;
  let lastPlayerSignature = '';
  let lastPushedActiveCluesFile = null;
  let activeNetworkDrag = false;
  let isSavingStore = false;
  const networkTouchPointers = new Map();
  let networkPinchState = null;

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
    const safePositions = {};
    Object.entries(normalized.networkLayout?.positions || {}).forEach(([id, pos]) => {
      if (safeIds.has(id)) safePositions[id] = pos;
    });
    const networkLayout = { positions: safePositions, viewBox: normalized.networkLayout?.viewBox || null };
    return { ...normalized, entries, links, networkLayout };
  }

  function pushLanActiveCluesSet(filePath, { force = false } = {}) {
    if (!isLanGm()) return;
    const normalized = filePath || '';
    if (!force && normalized === lastPushedActiveCluesFile) return;
    const api = parentGM()?.lan?.api;
    if (typeof api !== 'function') return;
    lastPushedActiveCluesFile = normalized;
    api('/api/clues', {
      method: 'PUT',
      body: JSON.stringify({ activeFile: normalized }),
    }).catch(() => {
      if (lastPushedActiveCluesFile === normalized) lastPushedActiveCluesFile = null;
    });
  }

  async function syncPlayerCluesFromLan() {
    if (!isLanPlayer()) return;
    const api = parentGM()?.lan?.api;
    if (typeof api !== 'function') return;
    try {
      const data = await api('/api/clues');
      const nextActive = typeof data?.activeFile === 'string' ? data.activeFile : '';
      const filtered = filterStoreForPlayer(data?.store || {});
      const sig = JSON.stringify({ activeFile: nextActive, entries: filtered.entries, links: filtered.links, name: filtered.name });
      if (sig === lastPlayerSignature) return;
      const switchedFile = nextActive !== activeFile;
      lastPlayerSignature = sig;
      activeFile = nextActive;
      store = filtered;
      if (switchedFile || networkPositions.size === 0) {
        const localLayout = loadNetworkLayoutLocal(activeFile);
        const hasLocal = Object.keys(localLayout.positions).length > 0 || Boolean(localLayout.viewBox);
        hydrateNetworkLayout(hasLocal ? localLayout : store.networkLayout);
      }
      setSaveBadge('saved', activeFile ? 'Shared by GM' : 'No active set');
      setStatus('');
      render();
      notifyCluesUpdated();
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
      const rawPath = noteMatch[1].replace(/\\/g, '/').replace(/^\/+/, '');
      const hashIdx = rawPath.indexOf('#');
      const filePart = (hashIdx >= 0 ? rawPath.slice(0, hashIdx) : rawPath).trim();
      if (/\.md$/i.test(filePart) && !filePart.split('/').includes('..')) {
        return { kind: 'note', path: rawPath, defaultLabel: filePart.split('/').pop().replace(/\.md$/i, '') };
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
          direction: normalizeLinkDirection(l.direction),
          color: normalizeLinkColor(l.color, ''),
          summary: String(l.summary || '').trim(),
          playerSafe: Boolean(l.playerSafe),
        }))
      : [];
    const rawLayout = normalizeNetworkLayout(parsed.networkLayout);
    const positions = {};
    Object.entries(rawLayout.positions).forEach(([id, pos]) => {
      if (validIds.has(id)) positions[id] = pos;
    });
    return {
      version: 1,
      name: String(parsed.name || '').trim(),
      updatedAt: Number(parsed.updatedAt) || 0,
      entries,
      links,
      networkLayout: { positions, viewBox: rawLayout.viewBox },
    };
  }

  function setSaveBadge(state, detail = '') {
    const badge = $('#cluesSaveBadge');
    if (!badge) return;
    const normalized = state === 'error' ? 'error'
      : state === 'pending' ? 'pending'
      : (state === 'unsaved' || state === 'empty') ? 'unsaved'
      : 'saved';
    const labels = {
      saved: 'Saved',
      pending: 'Saving…',
      unsaved: 'Unsaved',
      error: 'Error',
    };
    badge.dataset.state = normalized;
    badge.textContent = labels[normalized];
    badge.title = detail || labels[normalized];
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
    syncLinkTypeControls();
    $('#clueLinkFrom').value = link.fromId;
    $('#clueLinkTo').value = link.toId;
    $('#clueLinkLabel').value = link.label;
    const appearance = resolveLinkAppearance(link);
    const preset = findLinkType(link.label);
    if ($('#clueLinkTypeSelect')) $('#clueLinkTypeSelect').value = preset ? preset.label : '__custom__';
    if ($('#clueLinkDirection')) $('#clueLinkDirection').value = appearance.direction;
    if ($('#clueLinkColor')) $('#clueLinkColor').value = appearance.color;
    updateLinkCustomRow();
    const summaryEl = $('#clueLinkSummary');
    if (summaryEl) summaryEl.value = link.summary || '';
    $('#clueLinkPlayerSafe').checked = Boolean(link.playerSafe);
    const submitBtn = $('#clueLinkForm button[type="submit"]');
    if (submitBtn) submitBtn.textContent = 'Update connection';
    setLinkFormOpen(true, { scrollIntoView: true });
    $('#clueLinkLabel')?.focus();
  }

  function applyDefaultLinkPreset({ clearLabel = false } = {}) {
    const firstPreset = linkTypes[0] || { label: 'linked to', color: '#9ca3af', direction: 'forward' };
    if ($('#clueLinkTypeSelect')) $('#clueLinkTypeSelect').value = firstPreset.label;
    if (clearLabel && $('#clueLinkLabel')) $('#clueLinkLabel').value = '';
    if ($('#clueLinkDirection')) $('#clueLinkDirection').value = firstPreset.direction;
    if ($('#clueLinkColor')) $('#clueLinkColor').value = firstPreset.color;
    updateLinkCustomRow();
  }

  function openNewLinkForm(fromEntry) {
    editingLinkId = '';
    syncLinkEntitySelects();
    syncLinkTypeControls();
    if (fromEntry) {
      $('#clueLinkFrom').value = fromEntry.id;
      if ($('#clueLinkTo').value === fromEntry.id) $('#clueLinkTo').value = THE_PARTY_ID;
      $('#clueLinkPlayerSafe').checked = Boolean(fromEntry.playerSafe);
    }
    applyDefaultLinkPreset({ clearLabel: true });
    const summaryEl = $('#clueLinkSummary');
    if (summaryEl) summaryEl.value = '';
    const submitBtn = $('#clueLinkForm button[type="submit"]');
    if (submitBtn) submitBtn.textContent = '＋ Link';
    setLinkFormOpen(true, { scrollIntoView: true });
    $('#clueLinkLabel')?.focus();
  }

  function toggleLinkVisibility(linkOrId) {
    const id = typeof linkOrId === 'string' ? linkOrId : linkOrId?.id;
    if (!id) return;
    const live = store.links.find((item) => item.id === id);
    if (!live) return;
    live.playerSafe = !live.playerSafe;
    persistStore(`Marked connection as ${live.playerSafe ? 'player-safe' : 'GM secret'}.`);
    render();
  }

  function deleteLink(linkId) {
    store.links = store.links.filter((l) => l.id !== linkId);
    expandedLinkSummaries.delete(linkId);
    if (selectedNetworkItem?.type === 'edge' && selectedNetworkItem.id === linkId) selectedNetworkItem = null;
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
    const insertBtn = $('#clueInsertNoteLink');
    const input = $('#clueEntryNotePath');
    const hasLink = Boolean(String(input?.value || '').trim());
    if (clearBtn && input) clearBtn.hidden = !hasLink;
    if (insertBtn) insertBtn.textContent = hasLink ? 'Update link' : 'Insert link';
  }

  const EDIT_PENCIL_SVG = (window.parent?.GM?.icons?.pencil?.(15)) || '<svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true" focusable="false"><path d="M4 20h4l10.5-10.5a2.25 2.25 0 0 0-3.18-3.18L4 16.82V20z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><path d="M13.2 6.8l4 4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';

  async function loadClueNoteHeadings(docPath, preferredHeading = '') {
    const headingSelect = $('#clueNoteHeadingSelect');
    if (!headingSelect) return;
    headingSelect.replaceChildren(new Option('Top of linked note', ''));
    const cleanPath = String(docPath || '').trim();
    if (!cleanPath || typeof parentGM()?.data?.readFile !== 'function') return;
    try {
      const raw = await parentGM().data.readFile(cleanPath);
      if ($('#clueNotePickerSelect')?.value !== cleanPath || typeof raw !== 'string') return;
      const body = raw.replace(/^---\s*\n[\s\S]*?\n---\s*\n?/, '');
      const seen = new Set();
      body.split(/\r?\n/).forEach((line) => {
        const m = line.match(/^(#{1,6})\s+(.+?)\s*#*$/);
        if (!m) return;
        const level = m[1].length;
        const text = m[2].replace(/[*_`~]/g, '').replace(/\|/g, '—').trim();
        if (!text || seen.has(text.toLowerCase())) return;
        seen.add(text.toLowerCase());
        const opt = new Option(`${'  '.repeat(Math.max(0, level - 1))}${text}`, text);
        headingSelect.appendChild(opt);
      });
      const targetHeading = String(preferredHeading || '').trim().toLowerCase();
      if (targetHeading) {
        const match = Array.from(headingSelect.options).find((o) => o.value.toLowerCase() === targetHeading);
        if (match) headingSelect.value = match.value;
      }
    } catch {}
  }

  async function populateNotePicker(preferredPath = '', preferredHeading = '') {
    const select = $('#clueNotePickerSelect');
    if (!select) return;
    select.replaceChildren();
    $('#clueNoteHeadingSelect')?.replaceChildren(new Option('Top of linked note', ''));
    try {
      const documents = await parentGM()?.sidebarData?.listDocuments?.() || [];
      const filtered = documents.filter((item) => /^(characters|notes|NPCs and Monsters|monsters)\//i.test(item.path || ''));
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
      const targetPath = String(preferredPath || '').trim().toLowerCase();
      if (targetPath) {
        const match = Array.from(select.options).find((o) => o.value.toLowerCase() === targetPath);
        if (match) select.value = match.value;
      }
      await loadClueNoteHeadings(select.value, preferredHeading);
    } catch {
      select.appendChild(new Option('Could not load documents', ''));
    }
  }

  function fileStorageKey(filePath) {
    return filePath === DEFAULT_DATA_FILE ? STORAGE_KEY : `${STORAGE_KEY}:${filePath}`;
  }

  function networkLayoutStorageKey(filePath) {
    return `${NETWORK_LAYOUT_KEY}:${filePath || DEFAULT_DATA_FILE}`;
  }

  function round1(n) {
    return Math.round(Number(n) * 10) / 10;
  }

  function normalizeNetworkLayout(raw) {
    const positions = {};
    if (raw && typeof raw === 'object' && raw.positions && typeof raw.positions === 'object') {
      Object.entries(raw.positions).forEach(([id, pos]) => {
        if (!pos || typeof pos !== 'object') return;
        const x = Number(pos.x);
        const y = Number(pos.y);
        if (Number.isFinite(x) && Number.isFinite(y)) {
          positions[String(id)] = { x: round1(x), y: round1(y) };
        }
      });
    }
    let viewBox = null;
    const vb = raw && typeof raw === 'object' ? raw.viewBox : null;
    if (vb && typeof vb === 'object') {
      const x = Number(vb.x);
      const y = Number(vb.y);
      const w = Number(vb.w);
      const h = Number(vb.h);
      if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0) {
        viewBox = { x: round1(x), y: round1(y), w: round1(w), h: round1(h) };
      }
    }
    return { positions, viewBox };
  }

  function snapshotNetworkLayout() {
    const positions = {};
    networkPositions.forEach((pos, id) => {
      if (pos && Number.isFinite(pos.x) && Number.isFinite(pos.y)) {
        positions[id] = { x: round1(pos.x), y: round1(pos.y) };
      }
    });
    const viewBox = networkViewBox && Number.isFinite(networkViewBox.x) && Number.isFinite(networkViewBox.y) && Number.isFinite(networkViewBox.w) && Number.isFinite(networkViewBox.h) && networkViewBox.w > 0 && networkViewBox.h > 0
      ? { x: round1(networkViewBox.x), y: round1(networkViewBox.y), w: round1(networkViewBox.w), h: round1(networkViewBox.h) }
      : null;
    return { positions, viewBox };
  }

  function hydrateNetworkLayout(raw) {
    const layout = normalizeNetworkLayout(raw);
    networkPositions.clear();
    Object.entries(layout.positions).forEach(([id, pos]) => {
      networkPositions.set(id, { x: pos.x, y: pos.y });
    });
    networkViewBox = layout.viewBox ? { ...layout.viewBox } : null;
  }

  function loadNetworkLayoutLocal(filePath) {
    try {
      const raw = localStorage.getItem(networkLayoutStorageKey(filePath));
      return raw ? normalizeNetworkLayout(JSON.parse(raw)) : { positions: {}, viewBox: null };
    } catch {
      return { positions: {}, viewBox: null };
    }
  }

  function saveNetworkLayoutLocal(layout = snapshotNetworkLayout()) {
    if (!activeFile) return;
    try {
      localStorage.setItem(networkLayoutStorageKey(activeFile), JSON.stringify(layout));
    } catch {}
  }

  function schedulePersistNetworkLayout() {
    const layout = snapshotNetworkLayout();
    saveNetworkLayoutLocal(layout);
    store.networkLayout = layout;
    if (isLanPlayer()) return;
    if (persistNetworkLayoutTimer) window.clearTimeout(persistNetworkLayoutTimer);
    persistNetworkLayoutTimer = window.setTimeout(() => {
      persistNetworkLayoutTimer = null;
      persistStore('Saved network layout.');
    }, 300);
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
    const renameBtn = $('#cluesRenameFileBtn');
    const saveAsBtn = $('#cluesSaveAsBtn');
    if (delBtn) delBtn.disabled = !activeFile;
    if (renameBtn) renameBtn.disabled = !activeFile;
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
    const data = parentGM()?.data;
    let found = null;
    if (data?.getStatus?.().connected && typeof data.listFiles === 'function') {
      try {
        const files = await data.listFiles();
        found = new Set();
        files.forEach((p) => {
          if (p === DEFAULT_DATA_FILE || /^clues\/.+\.json$/i.test(p)) found.add(p);
        });
        // Prune stale localStorage entries for sets that were moved or deleted on disk.
        const pruned = Array.from(found).sort((a, b) =>
          displayNameForFile(a).localeCompare(displayNameForFile(b))
        );
        saveLocalSetsList(pruned);
        try {
          if (activeFile && !found.has(activeFile)) {
            localStorage.removeItem(fileStorageKey(activeFile));
          }
        } catch {}
      } catch {
        found = null;
      }
    }
    if (!found) {
      found = new Set(loadLocalSetsList());
      try {
        if (localStorage.getItem(STORAGE_KEY)) found.add(DEFAULT_DATA_FILE);
      } catch {}
      if (activeFile && found.size === 0) found.add(activeFile);
    }
    availableFiles = Array.from(found).sort((a, b) =>
      displayNameForFile(a).localeCompare(displayNameForFile(b))
    );
    if (activeFile && !availableFiles.includes(activeFile)) {
      activeFile = availableFiles[0] || '';
      try {
        if (activeFile) localStorage.setItem(ACTIVE_FILE_KEY, activeFile);
        else localStorage.removeItem(ACTIVE_FILE_KEY);
      } catch {}
    }
    syncFileSelect();
  }

  function notifyCluesUpdated() {
    try {
      const targetWin = hostWindow();
      targetWin?.dispatchEvent?.(new CustomEvent('gm-clues-updated'));
    } catch {}
  }

  function normalizeDocPathForMatch(value) {
    return String(value || '')
      .trim()
      .replace(/\\/g, '/')
      .replace(/^\.\//, '')
      .replace(/^\/+/, '')
      .replace(/^data\//i, '')
      .toLowerCase();
  }

  function getConnectionsForDocument(docPath) {
    const targetPath = normalizeDocPathForMatch(docPath);
    if (!targetPath || !store || !Array.isArray(store.entries)) return { entry: null, connections: [] };
    const matchedEntries = store.entries.filter((e) => e && normalizeDocPathForMatch(e.notePath) === targetPath);
    if (!matchedEntries.length) return { entry: null, connections: [] };
    const matchedIds = new Set(matchedEntries.map((e) => e.id));
    const byId = new Map(store.entries.map((e) => [e.id, e]));
    byId.set(THE_PARTY_ID, THE_PARTY_ENTITY);
    const connections = [];
    (Array.isArray(store.links) ? store.links : []).forEach((link) => {
      if (!link) return;
      const fromMatches = matchedIds.has(link.fromId);
      const toMatches = matchedIds.has(link.toId);
      if (!fromMatches && !toMatches) return;
      const direction = fromMatches ? 'out' : 'in';
      const otherId = fromMatches ? link.toId : link.fromId;
      const other = byId.get(otherId);
      if (!other) return;
      const appearance = resolveLinkAppearance(link);
      connections.push({
        id: String(link.id || ''),
        label: String(link.label || 'linked to').trim(),
        direction,
        linkDirection: appearance.direction,
        color: appearance.color,
        otherId: String(other.id || ''),
        otherName: String(other.name || 'Unknown'),
        otherKind: String(other.kind || 'clue'),
        otherStatus: String(other.status || ''),
        otherNotePath: String(other.notePath || '').trim(),
        otherSummary: String(other.summary || '').trim(),
        summary: String(link.summary || '').trim(),
      });
    });
    return { entry: matchedEntries[0], connections };
  }

  function saveLocal() {
    try {
      localStorage.setItem(fileStorageKey(activeFile), JSON.stringify(store));
      rememberLocalSet(activeFile);
    } catch {}
    notifyCluesUpdated();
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
      isSavingStore = true;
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
      } finally {
        isSavingStore = false;
      }
    }
    setSaveBadge('saved', 'Saved locally');
    pushLanActiveCluesSet(activeFile);
    if (showStatus) setStatus(`${statusMessage} (saved in this browser)`);
    else setStatus('');
  }

  async function loadStore(targetFile = '') {
    const prevActiveFile = activeFile;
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
      setSaveBadge('unsaved', 'No active set');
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

    const switchingFile = Boolean(targetFile && targetFile !== prevActiveFile);
    const prevUpdatedAt = Number(store?.updatedAt) || 0;
    const keepInMemory = !switchingFile && (activeNetworkDrag || isSavingStore || Boolean(persistNetworkLayoutTimer));
    if (!keepInMemory) {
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
      if (switchingFile || networkPositions.size === 0 || (Number(store.updatedAt) || 0) >= prevUpdatedAt) {
        const storeLayout = normalizeNetworkLayout(store.networkLayout);
        const hasStoreLayout = Object.keys(storeLayout.positions).length > 0 || Boolean(storeLayout.viewBox);
        hydrateNetworkLayout(hasStoreLayout ? storeLayout : loadNetworkLayoutLocal(activeFile));
      }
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
    $('#cluesRenameFileBtn')?.setAttribute('aria-expanded', 'false');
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
    $('#cluesRenameFileBtn')?.setAttribute('aria-expanded', String(mode === 'rename'));
    $('#cluesSaveAsBtn')?.setAttribute('aria-expanded', String(mode === 'save-as'));
    if (confirmBtn) {
      confirmBtn.textContent = mode === 'rename' ? 'Rename' : mode === 'save-as' ? 'Save copy' : 'Create';
    }
    if (mode === 'rename') {
      input.value = store.name || displayNameForFile(activeFile) || '';
      input.placeholder = 'New name for this set…';
    } else if (mode === 'save-as') {
      input.value = store.name ? `${store.name} Copy` : '';
      input.placeholder = 'New file name for copy…';
    } else {
      input.value = '';
      input.placeholder = 'Set name (e.g. Deadlands Act 1)…';
    }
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
    if (fileCreateMode === 'rename') {
      if (!activeFile) return;
      store = { ...store, name: rawName, updatedAt: Date.now() };
      closeFileCreateRow();
      await persistStore(`Renamed set to "${rawName}".`, { showStatus: true });
      await refreshAvailableFiles();
      render();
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
    networkPositions.clear();
    networkViewBox = null;
    selectedNetworkItem = null;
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

    try {
      localStorage.removeItem(fileStorageKey(doomed));
      localStorage.removeItem(networkLayoutStorageKey(doomed));
    } catch {}
    const remainingLocal = loadLocalSetsList().filter((p) => p !== doomed);
    saveLocalSetsList(remainingLocal);

    activeFile = '';
    try { localStorage.removeItem(ACTIVE_FILE_KEY); } catch {}
    availableFiles = availableFiles.filter((p) => p !== doomed);
    expandedEntryLinks.clear();
    expandedEntrySummaries.clear();
    expandedLinkSummaries.clear();
    networkPositions.clear();
    networkViewBox = null;
    selectedNetworkItem = null;
    resetEntryForm();
    resetLinkForm();

    await refreshAvailableFiles();
    const nextFile = availableFiles[0] || '';
    if (nextFile) {
      await loadStore(nextFile);
    } else {
      store = { version: 1, name: '', updatedAt: 0, entries: [], links: [] };
      setSaveBadge('unsaved', 'No active set');
      syncFileSelect();
      pushLanActiveCluesSet('');
    }
    setStatus(`Deleted set "${label}".`);
    render();
  }

  function syncStatusDropdown(kindSelect, statusSelect, preferredValue = '') {
    if (!kindSelect || !statusSelect) return;
    const opts = statusOptionsByKind[kindSelect.value] || statusOptionsByKind.clue || STATUS_OPTIONS.clue;
    statusSelect.replaceChildren();
    const finalOpts = preferredValue && !opts.includes(preferredValue) ? [preferredValue, ...opts] : opts;
    finalOpts.forEach((opt) => {
      const el = document.createElement('option');
      el.value = opt;
      el.textContent = opt;
      statusSelect.appendChild(el);
    });
    if (preferredValue && finalOpts.includes(preferredValue)) statusSelect.value = preferredValue;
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
    const raw = String(notePath).trim();
    const hashIdx = raw.indexOf('#');
    const path = (hashIdx >= 0 ? raw.slice(0, hashIdx) : raw).trim();
    const heading = hashIdx >= 0 ? raw.slice(hashIdx + 1).trim() : '';
    if (!path) return;
    if (typeof gm.sidebarData?.openDocument === 'function') {
      gm.ui?.setSidebarTab?.('current');
      Promise.resolve(gm.sidebarData.openDocument(path))
        .then(() => {
          if (!heading || typeof gm.sidebarData?.scrollToHeading !== 'function') return;
          const tryScroll = (attempts = 6) => {
            if (gm.sidebarData.scrollToHeading(heading)) return;
            if (attempts > 0) window.setTimeout(() => tryScroll(attempts - 1), 60);
          };
          requestAnimationFrame(() => tryScroll());
        })
        .catch(() => {});
    } else if (typeof gm.ui?.openNoteLink === 'function') {
      gm.ui.openNoteLink(path);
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

  const SVG_NS = 'http://www.w3.org/2000/svg';
  const NET_WIDTH = 900;
  const NET_HEIGHT = 500;
  const NET_PAD_X = 78;
  const NET_PAD_Y = 58;

  function svgEl(tag, attrs = {}) {
    const el = document.createElementNS(SVG_NS, tag);
    Object.entries(attrs).forEach(([k, v]) => {
      if (v !== undefined && v !== null) el.setAttribute(k, String(v));
    });
    return el;
  }

  function getNetworkViewBox() {
    if (!networkViewBox) {
      networkViewBox = { x: 0, y: 0, w: NET_WIDTH, h: NET_HEIGHT };
    }
    return networkViewBox;
  }

  function resetNetworkViewBox() {
    networkViewBox = { x: 0, y: 0, w: NET_WIDTH, h: NET_HEIGHT };
  }

  function applyNetworkViewBox(svg) {
    const vb = getNetworkViewBox();
    svg.setAttribute('viewBox', `${vb.x.toFixed(1)} ${vb.y.toFixed(1)} ${vb.w.toFixed(1)} ${vb.h.toFixed(1)}`);
  }

  function clampNetworkPos(x, y) {
    return {
      x: Math.max(NET_PAD_X, Math.min(NET_WIDTH - NET_PAD_X, x)),
      y: Math.max(NET_PAD_Y, Math.min(NET_HEIGHT - NET_PAD_Y, y)),
    };
  }

  function ensureNetworkLayout(nodes, edges) {
    const unplaced = nodes.filter((n) => !networkPositions.has(n.id));
    if (!unplaced.length) return;
    const cx = NET_WIDTH / 2;
    const cy = NET_HEIGHT / 2;
    const rx = Math.max(120, (NET_WIDTH - NET_PAD_X * 2) * 0.36);
    const ry = Math.max(90, (NET_HEIGHT - NET_PAD_Y * 2) * 0.36);
    const total = nodes.length || 1;
    nodes.forEach((n, idx) => {
      if (networkPositions.has(n.id)) return;
      if (total === 1) {
        networkPositions.set(n.id, { x: cx, y: cy });
        return;
      }
      const angle = (idx / total) * Math.PI * 2 - Math.PI / 2;
      networkPositions.set(n.id, clampNetworkPos(cx + Math.cos(angle) * rx, cy + Math.sin(angle) * ry));
    });
    if (nodes.length < 2) return;
    const disp = new Map();
    const k = Math.sqrt((NET_WIDTH * NET_HEIGHT) / Math.max(nodes.length, 1)) * 0.42;
    const iterations = 65;
    const edgePairs = edges.filter((e) => e.fromId !== e.toId && networkPositions.has(e.fromId) && networkPositions.has(e.toId));
    const fixedIds = new Set(nodes.filter((n) => !unplaced.includes(n)).map((n) => n.id));
    for (let iter = 0; iter < iterations; iter++) {
      const temp = Math.max(1.2, 22 * (1 - iter / iterations));
      nodes.forEach((n) => disp.set(n.id, { x: 0, y: 0 }));
      for (let i = 0; i < nodes.length; i++) {
        const a = nodes[i];
        const pa = networkPositions.get(a.id);
        for (let j = i + 1; j < nodes.length; j++) {
          const b = nodes[j];
          const pb = networkPositions.get(b.id);
          let dx = pa.x - pb.x;
          let dy = pa.y - pb.y;
          const dist = Math.hypot(dx, dy) || 0.01;
          const rep = (k * k) / dist;
          dx = (dx / dist) * rep;
          dy = (dy / dist) * rep;
          disp.get(a.id).x += dx;
          disp.get(a.id).y += dy;
          disp.get(b.id).x -= dx;
          disp.get(b.id).y -= dy;
        }
      }
      edgePairs.forEach((e) => {
        const pa = networkPositions.get(e.fromId);
        const pb = networkPositions.get(e.toId);
        let dx = pa.x - pb.x;
        let dy = pa.y - pb.y;
        const dist = Math.hypot(dx, dy) || 0.01;
        const att = (dist * dist) / Math.max(k * 1.15, 1);
        dx = (dx / dist) * att;
        dy = (dy / dist) * att;
        disp.get(e.fromId).x -= dx;
        disp.get(e.fromId).y -= dy;
        disp.get(e.toId).x += dx;
        disp.get(e.toId).y += dy;
      });
      nodes.forEach((n) => {
        if (fixedIds.has(n.id)) return;
        const pPos = networkPositions.get(n.id);
        const d = disp.get(n.id);
        d.x += (cx - pPos.x) * 0.03;
        d.y += (cy - pPos.y) * 0.03;
        const mag = Math.hypot(d.x, d.y) || 1;
        const step = Math.min(mag, temp);
        networkPositions.set(n.id, clampNetworkPos(pPos.x + (d.x / mag) * step, pPos.y + (d.y / mag) * step));
      });
    }
  }

  function buildEdgeGeometry(link, posA, posB, curveOffset) {
    const dx = posB.x - posA.x;
    const dy = posB.y - posA.y;
    const dist = Math.hypot(dx, dy) || 1;
    const nx = -dy / dist;
    const ny = dx / dist;
    const mx = (posA.x + posB.x) / 2 + nx * curveOffset;
    const my = (posA.y + posB.y) / 2 + ny * curveOffset;
    const d = curveOffset === 0
      ? `M ${posA.x.toFixed(1)} ${posA.y.toFixed(1)} L ${posB.x.toFixed(1)} ${posB.y.toFixed(1)}`
      : `M ${posA.x.toFixed(1)} ${posA.y.toFixed(1)} Q ${mx.toFixed(1)} ${my.toFixed(1)} ${posB.x.toFixed(1)} ${posB.y.toFixed(1)}`;
    const lx = curveOffset === 0 ? (posA.x + posB.x) / 2 : 0.25 * posA.x + 0.5 * mx + 0.25 * posB.x;
    const ly = curveOffset === 0 ? (posA.y + posB.y) / 2 : 0.25 * posA.y + 0.5 * my + 0.25 * posB.y;
    return { d, lx, ly };
  }

  function createNodeShape(kind) {
    if (kind === 'pc') return svgEl('circle', { r: 22, class: 'clues-net-node-shape' });
    if (kind === 'npc') return svgEl('rect', { x: -28, y: -18, width: 56, height: 36, rx: 10, class: 'clues-net-node-shape' });
    if (kind === 'monster') return svgEl('polygon', { points: '-12,-22 12,-22 27,-9 27,9 12,22 -12,22 -27,9 -27,-9', class: 'clues-net-node-shape' });
    if (kind === 'clue') return svgEl('polygon', { points: '0,-24 27,0 0,24 -27,0', class: 'clues-net-node-shape' });
    if (kind === 'faction') return svgEl('polygon', { points: '-14,-21 14,-21 27,0 14,21 -14,21 -27,0', class: 'clues-net-node-shape' });
    if (kind === 'location') return svgEl('rect', { x: -22, y: -20, width: 44, height: 40, rx: 5, class: 'clues-net-node-shape' });
    return svgEl('circle', { r: 24, class: 'clues-net-node-shape' });
  }

  function truncateSvgLabel(text, max = 22) {
    const s = String(text || '');
    return s.length > max ? `${s.slice(0, max - 1)}…` : s;
  }

  function getCurrentById() {
    const map = new Map(store.entries.map((e) => [e.id, e]));
    map.set(THE_PARTY_ID, THE_PARTY_ENTITY);
    return map;
  }

  function renderNetworkInspector(byId, player) {
    const inspector = $('#cluesNetworkInspector');
    if (!inspector) return;
    if (!selectedNetworkItem) {
      inspector.hidden = true;
      inspector.replaceChildren();
      return;
    }
    const liveById = getCurrentById();
    if (selectedNetworkItem.type === 'node') {
      const entry = liveById.get(selectedNetworkItem.id);
      if (!entry) {
        selectedNetworkItem = null;
        inspector.hidden = true;
        return;
      }
      const isParty = entry.id === THE_PARTY_ID;
      inspector.hidden = false;
      inspector.innerHTML = `
        <div class="clues-network-inspector-corner">
          ${!player && !isParty ? `<button type="button" class="text-button clue-icon-btn" data-net-action="edit-entry" title="Edit" aria-label="Edit">${EDIT_PENCIL_SVG}</button>` : ''}
          <button type="button" class="text-button clue-icon-btn" data-net-action="close" title="Close details" aria-label="Close details">×</button>
        </div>
        <div class="clues-network-inspector-title">
          <span class="clue-kind-badge">${escapeHtml(entry.kind.toUpperCase())}</span>
          <strong>${escapeHtml(entry.name)}</strong>
          <span class="clue-status-badge">${escapeHtml(entry.status)}</span>
          ${player || isParty ? '' : `<button type="button" class="clue-vis-toggle${entry.playerSafe ? ' is-safe' : ''}" data-net-action="toggle-entry-vis" title="Toggle player visibility">${entry.playerSafe ? 'Player-safe' : 'GM secret'}</button>`}
        </div>
        <div class="clues-network-inspector-actions">
          <button type="button" class="text-button${networkFocusMode ? ' active' : ''}" data-net-action="toggle-focus" aria-pressed="${networkFocusMode}" title="Dim nodes and connections more than 1 link away from this node">${networkFocusMode ? '● Focus (1-hop) on' : '○ Focus (1-hop)'}</button>
          ${entry.notePath ? `<button type="button" class="text-button" data-net-action="open-note">Open note ↗</button>` : ''}
        </div>
        ${entry.summary ? `<p class="clue-card-summary">${renderSummaryHtml(entry.summary)}</p>` : ''}
      `;
      inspector.querySelector('[data-net-action="toggle-focus"]')?.addEventListener('click', (e) => {
        e.stopPropagation();
        networkFocusMode = !networkFocusMode;
        renderNetwork(lastFilteredEntries, lastFilteredLinks, byId, player);
      });
      inspector.querySelector('[data-net-action="toggle-entry-vis"]')?.addEventListener('click', (e) => {
        e.stopPropagation();
        if (isLanPlayer()) return;
        const current = store.entries.find((item) => item.id === entry.id);
        if (!current) return;
        current.playerSafe = !current.playerSafe;
        persistStore(`Marked "${current.name}" as ${current.playerSafe ? 'player-safe' : 'GM secret'}.`);
        render();
      });
      inspector.querySelector('[data-net-action="open-note"]')?.addEventListener('click', () => openLinkedNote(entry.notePath));
      inspector.querySelector('[data-net-action="edit-entry"]')?.addEventListener('click', () => {
        activeView = 'list';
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
        render();
        $('#clueEntryName')?.focus();
      });
      inspector.querySelector('[data-net-action="close"]')?.addEventListener('click', () => {
        selectedNetworkItem = null;
        renderNetwork(lastFilteredEntries, lastFilteredLinks, byId, player);
      });
      return;
    }
    const link = store.links.find((l) => l.id === selectedNetworkItem.id);
    if (!link) {
      selectedNetworkItem = null;
      inspector.hidden = true;
      return;
    }
    const from = liveById.get(link.fromId);
    const to = liveById.get(link.toId);
    const hasLinkNotes = Boolean(from?.notePath || (to?.notePath && to?.id !== from?.id));
    inspector.hidden = false;
    inspector.innerHTML = `
      <div class="clues-network-inspector-corner">
        ${player ? '' : `<button type="button" class="text-button clue-icon-btn" data-net-action="edit-link" title="Edit connection" aria-label="Edit connection">${EDIT_PENCIL_SVG}</button>`}
        <button type="button" class="text-button clue-icon-btn" data-net-action="close" title="Close details" aria-label="Close details">×</button>
      </div>
      <div class="clues-network-inspector-title">
        <strong>${escapeHtml(from?.name || 'Unknown')}</strong>
        <span class="clue-link-rel">${escapeHtml(link.label)}</span>
        <strong>${escapeHtml(to?.name || 'Unknown')}</strong>
        ${player ? '' : `<button type="button" class="clue-vis-toggle${link.playerSafe ? ' is-safe' : ''}" data-net-action="toggle-link-vis" title="Toggle player visibility">${link.playerSafe ? 'Player-safe' : 'GM secret'}</button>`}
      </div>
      ${hasLinkNotes ? `<div class="clues-network-inspector-actions">
        ${from?.notePath ? `<button type="button" class="text-button" data-net-action="open-from-note" title="Open note for ${escapeHtml(from.name)}">${escapeHtml(from.name)} ↗</button>` : ''}
        ${to?.notePath && to?.id !== from?.id ? `<button type="button" class="text-button" data-net-action="open-to-note" title="Open note for ${escapeHtml(to.name)}">${escapeHtml(to.name)} ↗</button>` : ''}
      </div>` : ''}
      ${link.summary ? `<p class="clue-card-summary">${renderSummaryHtml(link.summary)}</p>` : ''}
    `;
    inspector.querySelector('[data-net-action="open-from-note"]')?.addEventListener('click', () => openLinkedNote(from.notePath));
    inspector.querySelector('[data-net-action="open-to-note"]')?.addEventListener('click', () => openLinkedNote(to.notePath));
    inspector.querySelector('[data-net-action="toggle-link-vis"]')?.addEventListener('click', (e) => {
      e.stopPropagation();
      if (isLanPlayer()) return;
      const current = store.links.find((item) => item.id === link.id);
      if (!current) return;
      toggleLinkVisibility(current);
    });
    inspector.querySelector('[data-net-action="edit-link"]')?.addEventListener('click', () => {
      activeView = 'list';
      render();
      openLinkEditor(link);
    });
    inspector.querySelector('[data-net-action="close"]')?.addEventListener('click', () => {
      selectedNetworkItem = null;
      renderNetwork(lastFilteredEntries, lastFilteredLinks, byId, player);
    });
  }

  let lastFilteredEntries = [];
  let lastFilteredLinks = [];

  function renderNetwork(filteredEntries, filteredLinks, byId, player) {
    lastFilteredEntries = filteredEntries;
    lastFilteredLinks = filteredLinks;
    const svg = $('#cluesNetworkSvg');
    const emptyEl = $('#cluesNetworkEmpty');
    if (!svg) return;
    applyNetworkViewBox(svg);
    svg.replaceChildren();

    const nodeMap = new Map();
    filteredEntries.forEach((e) => nodeMap.set(e.id, e));
    filteredLinks.forEach((l) => {
      if (!nodeMap.has(l.fromId) && byId.has(l.fromId)) nodeMap.set(l.fromId, byId.get(l.fromId));
      if (!nodeMap.has(l.toId) && byId.has(l.toId)) nodeMap.set(l.toId, byId.get(l.toId));
    });
    const nodes = Array.from(nodeMap.values());

    if (!nodes.length) {
      if (emptyEl) {
        emptyEl.hidden = false;
        emptyEl.textContent = store.entries.length
          ? (unlinkedOnly ? 'No unlinked entries match your current filter.' : 'No entries match your current filter.')
          : (player ? 'No player-safe clues or contacts have been shared yet.' : 'Add entries and connections to see the network.');
      }
      renderNetworkInspector(byId, player);
      return;
    }
    if (emptyEl) emptyEl.hidden = true;

    ensureNetworkLayout(nodes, filteredLinks);

    const pairCounts = new Map();
    const edgeOffsets = new Map();
    filteredLinks.forEach((l) => {
      const key = [l.fromId, l.toId].sort().join('|');
      pairCounts.set(key, (pairCounts.get(key) || 0) + 1);
    });
    const pairSeen = new Map();
    filteredLinks.forEach((l) => {
      const key = [l.fromId, l.toId].sort().join('|');
      const count = pairCounts.get(key) || 1;
      const idx = pairSeen.get(key) || 0;
      pairSeen.set(key, idx + 1);
      const offset = count === 1 ? 0 : (idx - (count - 1) / 2) * 34;
      edgeOffsets.set(l.id, offset);
    });

    const defs = svgEl('defs');
    const arrowMarkers = new Map();
    const getArrowMarkerId = (color) => {
      const hex = normalizeLinkColor(color, '#94a3b8');
      if (arrowMarkers.has(hex)) return arrowMarkers.get(hex);
      const id = `clues-net-arrow-${hex.slice(1)}`;
      const marker = svgEl('marker', {
        id,
        viewBox: '0 0 10 10',
        refX: 28,
        refY: 5,
        markerWidth: 6,
        markerHeight: 6,
        orient: 'auto-start-reverse',
      });
      marker.appendChild(svgEl('path', { d: 'M 0 1.5 L 10 5 L 0 8.5 z', fill: hex }));
      defs.appendChild(marker);
      arrowMarkers.set(hex, id);
      return id;
    };
    svg.appendChild(defs);

    const focusActive = networkFocusMode && selectedNetworkItem?.type === 'node';
    const focusNodeIds = new Set();
    const focusEdgeIds = new Set();
    if (focusActive) {
      const centerId = selectedNetworkItem.id;
      focusNodeIds.add(centerId);
      filteredLinks.forEach((l) => {
        if (l.fromId === centerId || l.toId === centerId) {
          focusEdgeIds.add(l.id);
          focusNodeIds.add(l.fromId);
          focusNodeIds.add(l.toId);
        }
      });
    }

    const edgesLayer = svgEl('g', { class: 'clues-net-edges' });
    const nodesLayer = svgEl('g', { class: 'clues-net-nodes' });
    svg.append(edgesLayer, nodesLayer);

    const edgeRefs = [];
    filteredLinks.forEach((link) => {
      const posA = networkPositions.get(link.fromId);
      const posB = networkPositions.get(link.toId);
      if (!posA || !posB) return;
      const offset = edgeOffsets.get(link.id) || 0;
      const isSelected = selectedNetworkItem?.type === 'edge' && selectedNetworkItem.id === link.id;
      const isDimmed = focusActive && !focusEdgeIds.has(link.id);
      const isFocusEdge = focusActive && focusEdgeIds.has(link.id);
      const appearance = resolveLinkAppearance(link);
      const markerId = getArrowMarkerId(appearance.color);
      const g = svgEl('g', {
        class: `clues-net-edge${link.playerSafe ? ' is-player-safe' : ' is-gm-secret'}${isSelected ? ' is-selected' : ''}${isFocusEdge ? ' is-focus-edge' : ''}${isDimmed ? ' is-dimmed' : ''}`,
        tabindex: '0',
        role: 'button',
        'aria-label': `${byId.get(link.fromId)?.name || ''} ${link.label} ${byId.get(link.toId)?.name || ''}`,
      });
      const geom = buildEdgeGeometry(link, posA, posB, offset);
      const hit = svgEl('path', { d: geom.d, class: 'clues-net-edge-hit' });
      const pathAttrs = { d: geom.d, class: 'clues-net-edge-path', style: `stroke:${appearance.color}` };
      if (appearance.direction === 'forward' || appearance.direction === 'mutual') {
        pathAttrs['marker-end'] = `url(#${markerId})`;
      }
      if (appearance.direction === 'mutual') {
        pathAttrs['marker-start'] = `url(#${markerId})`;
      }
      const path = svgEl('path', pathAttrs);
      const labelText = truncateSvgLabel(link.label, 20);
      const labelW = Math.max(38, labelText.length * 6.4 + 12);
      const bg = svgEl('rect', {
        x: geom.lx - labelW / 2,
        y: geom.ly - 9,
        width: labelW,
        height: 18,
        rx: 9,
        class: 'clues-net-edge-label-bg',
        style: `stroke:${appearance.color}`,
      });
      const txt = svgEl('text', { x: geom.lx, y: geom.ly, class: 'clues-net-edge-label', style: `fill:${appearance.color}` });
      txt.textContent = labelText;
      g.append(hit, path, bg, txt);
      const selectEdge = (e) => {
        e.stopPropagation();
        selectedNetworkItem = { type: 'edge', id: link.id };
        renderNetwork(filteredEntries, filteredLinks, byId, player);
      };
      g.addEventListener('pointerdown', (e) => e.stopPropagation());
      g.addEventListener('click', selectEdge);
      g.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); selectEdge(e); }
      });
      edgesLayer.appendChild(g);
      edgeRefs.push({ link, offset, hit, path, bg, txt, labelW });
    });

    const updateEdgesForNode = (nodeId) => {
      edgeRefs.forEach((ref) => {
        if (ref.link.fromId !== nodeId && ref.link.toId !== nodeId) return;
        const posA = networkPositions.get(ref.link.fromId);
        const posB = networkPositions.get(ref.link.toId);
        if (!posA || !posB) return;
        const geom = buildEdgeGeometry(ref.link, posA, posB, ref.offset);
        ref.hit.setAttribute('d', geom.d);
        ref.path.setAttribute('d', geom.d);
        ref.bg.setAttribute('x', (geom.lx - ref.labelW / 2).toFixed(1));
        ref.bg.setAttribute('y', (geom.ly - 9).toFixed(1));
        ref.txt.setAttribute('x', geom.lx.toFixed(1));
        ref.txt.setAttribute('y', geom.ly.toFixed(1));
      });
    };

    const clientToSvg = (clientX, clientY) => {
      const ctm = svg.getScreenCTM();
      if (!ctm) return { x: NET_WIDTH / 2, y: NET_HEIGHT / 2 };
      const pt = svg.createSVGPoint();
      pt.x = clientX;
      pt.y = clientY;
      const transformed = pt.matrixTransform(ctm.inverse());
      return { x: transformed.x, y: transformed.y };
    };

    nodes.forEach((node) => {
      const pos = networkPositions.get(node.id) || { x: NET_WIDTH / 2, y: NET_HEIGHT / 2 };
      const isSelected = selectedNetworkItem?.type === 'node' && selectedNetworkItem.id === node.id;
      const isDimmed = focusActive && !focusNodeIds.has(node.id);
      const isFocusCenter = focusActive && selectedNetworkItem.id === node.id;
      const g = svgEl('g', {
        class: `clues-net-node is-${node.kind}${node.playerSafe ? ' is-player-safe' : ' is-gm-secret'}${isSelected ? ' is-selected' : ''}${isFocusCenter ? ' is-focus-center' : ''}${isDimmed ? ' is-dimmed' : ''}`,
        transform: `translate(${pos.x.toFixed(1)}, ${pos.y.toFixed(1)})`,
        tabindex: '0',
        role: 'button',
        'aria-label': `${node.kind}: ${node.name}`,
      });
      const shape = createNodeShape(node.kind);
      const kindTxt = svgEl('text', { y: 0, class: 'clues-net-node-kind' });
      kindTxt.textContent = node.kind === 'party' ? 'PARTY' : node.kind.toUpperCase();
      const nameTxt = svgEl('text', { y: 29, class: 'clues-net-node-label' });
      nameTxt.textContent = truncateSvgLabel(node.name, 20);
      g.append(shape, kindTxt, nameTxt);
      if (node.kind === 'party') {
        g.insertBefore(svgEl('circle', { r: 28, fill: 'none', stroke: 'rgba(124, 196, 255, 0.35)', 'stroke-width': 1.5 }), shape);
      }

      let dragState = null;
      const flushDragFrame = () => {
        if (!dragState) return;
        dragState.rafId = 0;
        const next = dragState.pendingPos;
        if (!next) return;
        networkPositions.set(node.id, next);
        g.setAttribute('transform', `translate(${next.x.toFixed(1)}, ${next.y.toFixed(1)})`);
        updateEdgesForNode(node.id);
      };
      const onDragMove = (e) => {
        if (!dragState || e.pointerId !== dragState.pointerId) return;
        if (networkPinchState || networkTouchPointers.size >= 2) {
          if (dragState.rafId) { window.cancelAnimationFrame(dragState.rafId); dragState.rafId = 0; }
          const pointerId = dragState.pointerId;
          dragState = null;
          activeNetworkDrag = false;
          g.classList.remove('is-dragging');
          svg.classList.remove('is-node-dragging');
          try { svg.releasePointerCapture?.(pointerId); } catch {}
          window.removeEventListener('pointermove', onDragMove);
          window.removeEventListener('pointerup', finishDrag);
          window.removeEventListener('pointercancel', finishDrag);
          return;
        }
        const rawDx = e.clientX - dragState.startClientX;
        const rawDy = e.clientY - dragState.startClientY;
        if (!dragState.moved && Math.hypot(rawDx, rawDy) > 4) dragState.moved = true;
        dragState.pendingPos = {
          x: dragState.startNodeX + rawDx * dragState.scale,
          y: dragState.startNodeY + rawDy * dragState.scale,
        };
        if (!dragState.rafId) {
          dragState.rafId = window.requestAnimationFrame(flushDragFrame);
        }
      };
      const finishDrag = (e) => {
        if (!dragState || e.pointerId !== dragState.pointerId) return;
        if (dragState.rafId) {
          window.cancelAnimationFrame(dragState.rafId);
          dragState.rafId = 0;
        }
        if (dragState.moved && dragState.pendingPos) {
          flushDragFrame();
        }
        const wasClick = !dragState.moved;
        const pointerId = dragState.pointerId;
        dragState = null;
        activeNetworkDrag = false;
        g.classList.remove('is-dragging');
        svg.classList.remove('is-node-dragging');
        try { svg.releasePointerCapture?.(pointerId); } catch {}
        window.removeEventListener('pointermove', onDragMove);
        window.removeEventListener('pointerup', finishDrag);
        window.removeEventListener('pointercancel', finishDrag);
        if (wasClick) {
          selectedNetworkItem = { type: 'node', id: node.id };
          svg.querySelectorAll('.clues-net-node.is-selected, .clues-net-edge.is-selected').forEach((el) => {
            el.classList.remove('is-selected');
          });
          g.classList.add('is-selected');
          renderNetworkInspector(byId, player);
        } else {
          schedulePersistNetworkLayout();
        }
      };
      g.addEventListener('pointerdown', (e) => {
        if (e.button !== 0 && e.pointerType === 'mouse') return;
        if (e.pointerType === 'touch') {
          networkTouchPointers.set(e.pointerId, { clientX: e.clientX, clientY: e.clientY });
          if (networkTouchPointers.size >= 2 || networkPinchState) return;
        }
        e.preventDefault();
        e.stopPropagation();
        const rect = svg.getBoundingClientRect();
        if (!rect.width || !rect.height) return;
        const vb = getNetworkViewBox();
        const startPos = networkPositions.get(node.id) || pos;
        dragState = {
          pointerId: e.pointerId,
          startNodeX: startPos.x,
          startNodeY: startPos.y,
          startClientX: e.clientX,
          startClientY: e.clientY,
          scale: Math.max(vb.w / rect.width, vb.h / rect.height),
          pendingPos: null,
          rafId: 0,
          moved: false,
        };
        activeNetworkDrag = true;
        g.classList.add('is-dragging');
        svg.classList.add('is-node-dragging');
        try { svg.setPointerCapture?.(e.pointerId); } catch {}
        window.addEventListener('pointermove', onDragMove);
        window.addEventListener('pointerup', finishDrag);
        window.addEventListener('pointercancel', finishDrag);
      });
      g.addEventListener('click', (e) => e.stopPropagation());
      g.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          selectedNetworkItem = { type: 'node', id: node.id };
          renderNetwork(filteredEntries, filteredLinks, byId, player);
        }
      });

      nodesLayer.appendChild(g);
    });

    renderNetworkInspector(byId, player);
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
    const linkedIds = new Set();
    store.links.forEach((l) => {
      if (!l.fromId || !l.toId) return;
      if (player) {
        const from = byId.get(l.fromId);
        const to = byId.get(l.toId);
        if (!l.playerSafe || !from?.playerSafe || !to?.playerSafe) return;
      }
      linkedIds.add(l.fromId);
      linkedIds.add(l.toId);
    });

    const filteredEntries = store.entries.filter((e) => {
      if (activeKindFilter !== 'all' && e.kind !== activeKindFilter) return false;
      if (effectiveVisFilter === 'player' && !e.playerSafe) return false;
      if (effectiveVisFilter === 'gm' && e.playerSafe) return false;
      if (unlinkedOnly && linkedIds.has(e.id)) return false;
      if (q) {
        const hay = `${e.name} ${e.kind} ${e.status} ${e.summary} ${e.notePath}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    }).sort((a, b) => (
      sortMode === 'alpha'
        ? a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) || a.kind.localeCompare(b.kind)
        : a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })
    ));

    const unlinkedToggleEl = $('#cluesUnlinkedToggle');
    if (unlinkedToggleEl) {
      unlinkedToggleEl.classList.toggle('active', unlinkedOnly);
      unlinkedToggleEl.setAttribute('aria-pressed', String(unlinkedOnly));
    }

    const sortToggleEl = $('#cluesSortToggle');
    if (sortToggleEl) {
      const isAlpha = sortMode === 'alpha';
      sortToggleEl.textContent = isAlpha ? 'Sort: A–Z' : 'Sort: Type';
      sortToggleEl.classList.toggle('active', isAlpha);
      sortToggleEl.setAttribute('aria-pressed', String(isAlpha));
    }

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
        ? (unlinkedOnly ? 'No unlinked entries match your current filter.' : 'No entries match your current filter.')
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
        card.dataset.clueId = entry.id;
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
            <button type="button" class="text-button clue-links-toggle" data-action="toggle-links" aria-expanded="${isExpanded}" title="${isExpanded ? 'Hide connections' : 'Show connections'}">${isExpanded ? '▾' : '▸'} ${relCount} connection${relCount === 1 ? '' : 's'}</button>
            ${entry.notePath ? `<button type="button" class="text-button" data-action="open-note">Open note ↗</button>` : ''}
            ${player ? '' : `<button type="button" class="text-button clue-icon-btn" data-action="edit" title="Edit" aria-label="Edit">${EDIT_PENCIL_SVG}</button>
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
              const item = document.createElement('div');
              item.className = `clue-inline-link${link.playerSafe ? ' is-player-safe' : ' is-gm-secret'}`;
              const mainRow = document.createElement('div');
              mainRow.className = 'clue-inline-link-main';
              const text = document.createElement('span');
              text.className = 'clue-inline-link-text';
              const appearance = resolveLinkAppearance(link);
              const dirGlyph = directionArrow(appearance.direction);
              const styleAttr = `--link-color:${escapeHtml(appearance.color)}`;
              text.innerHTML = isOutgoing
                ? `<span class="clue-link-rel" style="${styleAttr}">${escapeHtml(link.label)}</span> <span class="clue-link-dir" style="${styleAttr}">${dirGlyph}</span> <strong>${escapeHtml(other?.name || 'Unknown')}</strong>`
                : `<strong>${escapeHtml(other?.name || 'Unknown')}</strong> <span class="clue-link-rel" style="${styleAttr}">${escapeHtml(link.label)}</span> <span class="clue-link-dir" style="${styleAttr}">${dirGlyph}</span> this`;
              mainRow.appendChild(text);
              if (!player) {
                const acts = document.createElement('span');
                acts.className = 'clue-link-actions';
                const vis = document.createElement('button');
                vis.type = 'button';
                vis.className = `clue-vis-toggle${link.playerSafe ? ' is-safe' : ''}`;
                vis.textContent = link.playerSafe ? 'Player-safe' : 'GM secret';
                vis.addEventListener('click', (e) => {
                  e.stopPropagation();
                  if (isLanPlayer()) return;
                  toggleLinkVisibility(link.id);
                });
                const editBtn = document.createElement('button');
                editBtn.type = 'button';
                editBtn.className = 'text-button clue-icon-btn';
                editBtn.innerHTML = EDIT_PENCIL_SVG;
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
        card.querySelector('[data-action="toggle-vis"]')?.addEventListener('click', (e) => {
          e.stopPropagation();
          if (isLanPlayer()) return;
          const current = store.entries.find((item) => item.id === entry.id);
          if (!current) return;
          current.playerSafe = !current.playerSafe;
          persistStore(`Marked "${current.name}" as ${current.playerSafe ? 'player-safe' : 'GM secret'}.`);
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
          networkPositions.delete(entry.id);
          if (selectedNetworkItem?.type === 'node' && selectedNetworkItem.id === entry.id) selectedNetworkItem = null;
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
        const appearance = resolveLinkAppearance(link);
        const dirGlyph = directionArrow(appearance.direction);
        const hasLinkSummary = Boolean(link.summary);
        const isLinkSummaryExpanded = hasLinkSummary && expandedLinkSummaries.has(link.id);
        const row = document.createElement('div');
        row.className = `clue-link-row${link.playerSafe ? ' is-player-safe' : ' is-gm-secret'}`;
        row.innerHTML = `
          <div class="clue-link-main">
            <div class="clue-link-text">
              <strong>${escapeHtml(from.name)}</strong>
              <span class="clue-link-rel" style="--link-color:${escapeHtml(appearance.color)}">${escapeHtml(link.label)}</span>
              <span class="clue-link-dir" style="--link-color:${escapeHtml(appearance.color)}" aria-label="direction">${dirGlyph}</span>
              <strong>${escapeHtml(to.name)}</strong>
            </div>
            ${player ? '' : `<div class="clue-link-actions">
              <button type="button" class="clue-vis-toggle${link.playerSafe ? ' is-safe' : ''}" data-action="toggle-link-vis">${link.playerSafe ? 'Player-safe' : 'GM secret'}</button>
              <button type="button" class="text-button clue-icon-btn" data-action="edit-link" title="Edit connection" aria-label="Edit connection">${EDIT_PENCIL_SVG}</button>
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
        row.querySelector('[data-action="toggle-link-vis"]')?.addEventListener('click', (e) => {
          e.stopPropagation();
          if (isLanPlayer()) return;
          toggleLinkVisibility(link.id);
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
    const visFilterEl = $('#cluesVisFilter');
    if (visFilterEl) {
      visFilterEl.value = effectiveVisFilter;
      visFilterEl.disabled = player;
    }
    document.querySelectorAll('[data-clue-view]').forEach((btn) => {
      const active = btn.dataset.clueView === activeView;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', String(active));
    });
    const gridEl = $('.clues-grid');
    const netEl = $('#cluesNetworkView');
    if (gridEl) gridEl.hidden = activeView === 'network';
    if (netEl) netEl.hidden = activeView !== 'network';
    if (activeView === 'network') {
      renderNetwork(filteredEntries, unlinkedOnly ? [] : filteredLinks, byId, player);
    }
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

    const saveEntryForm = ({ keepOpen = false } = {}) => {
      if (isLanPlayer()) return;
      const form = $('#clueEntryForm');
      const nameInput = $('#clueEntryName');
      const name = (nameInput?.value || '').trim();
      if (!name) {
        form?.reportValidity?.();
        nameInput?.focus();
        return;
      }
      const prevKind = kindSelect?.value || 'clue';
      const prevStatus = statusSelect?.value || 'Unknown';
      const prevPlayerSafe = Boolean($('#clueEntryPlayerSafe')?.checked);
      const payload = {
        kind: prevKind,
        name,
        status: prevStatus,
        summary: ($('#clueEntrySummary')?.value || '').trim(),
        notePath: ($('#clueEntryNotePath')?.value || '').trim(),
        playerSafe: prevPlayerSafe,
      };
      if (editingId) {
        const existing = store.entries.find((item) => item.id === editingId);
        if (existing) Object.assign(existing, payload);
        persistStore(`Updated "${name}".`);
      } else {
        store.entries.push({ id: makeId('e'), ...payload });
        persistStore(`Added "${name}".`);
      }
      if (keepOpen) {
        editingId = '';
        if (nameInput) nameInput.value = '';
        const summaryInput = $('#clueEntrySummary');
        if (summaryInput) summaryInput.value = '';
        const notePathInput = $('#clueEntryNotePath');
        if (notePathInput) notePathInput.value = '';
        if (kindSelect) kindSelect.value = prevKind;
        syncStatusDropdown(kindSelect, statusSelect);
        if (statusSelect) statusSelect.value = prevStatus;
        const playerSafeEl = $('#clueEntryPlayerSafe');
        if (playerSafeEl) playerSafeEl.checked = prevPlayerSafe;
        syncClearNoteButton();
        closeNotePicker();
        const submit = $('#clueEntrySubmit');
        if (submit) submit.textContent = 'Save entry';
        setEntryFormOpen(true);
        nameInput?.focus();
      } else {
        resetEntryForm();
      }
      render();
    };

    $('#clueEntryForm')?.addEventListener('submit', (e) => {
      e.preventDefault();
      saveEntryForm({ keepOpen: false });
    });

    $('#clueEntrySaveAddAnother')?.addEventListener('click', () => {
      saveEntryForm({ keepOpen: true });
    });

    $('#clueEntryForm')?.addEventListener('keydown', (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
        e.preventDefault();
        saveEntryForm({ keepOpen: Boolean(e.shiftKey) });
      }
    });

    $('#cluesToggleEntryForm')?.addEventListener('click', () => {
      if (isLanPlayer()) return;
      const form = $('#clueEntryForm');
      if (!form) return;
      if (!form.hidden && !editingId) {
        resetEntryForm();
      } else {
        editingId = '';
        if (kindSelect) {
          const defaultKind = activeKindFilter && activeKindFilter !== 'all'
            && Array.from(kindSelect.options).some((opt) => opt.value === activeKindFilter)
            ? activeKindFilter
            : 'pc';
          kindSelect.value = defaultKind;
          syncStatusDropdown(kindSelect, statusSelect);
        }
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
        syncLinkTypeControls();
        applyDefaultLinkPreset();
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
      if (opening) {
        const raw = String($('#clueEntryNotePath')?.value || '').trim();
        const hashIdx = raw.indexOf('#');
        const currentPath = (hashIdx >= 0 ? raw.slice(0, hashIdx) : raw).trim();
        const currentHeading = hashIdx >= 0 ? raw.slice(hashIdx + 1).trim() : '';
        await populateNotePicker(currentPath, currentHeading);
      }
    });

    $('#clueNotePickerSelect')?.addEventListener('change', () => {
      loadClueNoteHeadings($('#clueNotePickerSelect')?.value || '');
    });

    $('#clueNotePickerApply')?.addEventListener('click', () => {
      const select = $('#clueNotePickerSelect');
      const opt = select?.selectedOptions?.[0];
      const pathVal = opt?.value || '';
      if (!pathVal) return;
      const heading = String($('#clueNoteHeadingSelect')?.value || '').replace(/[\[\]#|\r\n]/g, ' ').trim();
      $('#clueEntryNotePath').value = heading ? `${pathVal}#${heading}` : pathVal;
      if (!editingId && /^(characters|NPCs and Monsters|monsters)\//i.test(pathVal)) {
        const kindSel = $('#clueEntryKind');
        const nextKind = /^characters\//i.test(pathVal) ? 'pc' : /^(?:NPCs and Monsters|monsters)\//i.test(pathVal) ? 'monster' : 'npc';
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
      const direction = normalizeLinkDirection($('#clueLinkDirection')?.value);
      const preset = findLinkType(label);
      const chosenColor = normalizeLinkColor($('#clueLinkColor')?.value, preset?.color || '#9ca3af');
      const saveAsPreset = Boolean($('#clueLinkSavePreset')?.checked);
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
      if (!preset && saveAsPreset) {
        linkTypes = saveCustomLinkTypes([...linkTypes, { label, color: chosenColor, direction }]);
        syncLinkTypeControls();
      }
      const color = preset ? preset.color : chosenColor;
      if (editingLinkId) {
        const existing = store.links.find((l) => l.id === editingLinkId);
        if (existing) Object.assign(existing, { fromId, toId, label, direction, color, summary, playerSafe });
        resetLinkForm();
        persistStore('Updated connection.');
      } else {
        store.links.push({ id: makeId('l'), fromId, toId, label, direction, color, summary, playerSafe });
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

    $('#cluesVisFilter')?.addEventListener('change', (e) => {
      activeVisibilityFilter = e.target.value || 'all';
      render();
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
    $('#cluesNetworkInspector')?.addEventListener('click', handleSummaryLinkClick);

    document.querySelectorAll('[data-clue-view]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextView = btn.dataset.clueView === 'network' ? 'network' : 'list';
        if (nextView === activeView) return;
        activeView = nextView;
        render();
      });
    });

    $('#cluesNetworkResetBtn')?.addEventListener('click', () => {
      if (networkPositions.size) {
        previousNetworkLayoutSnapshot = {
          file: activeFile,
          positions: Object.fromEntries([...networkPositions.entries()].map(([id, pos]) => [id, { x: pos.x, y: pos.y }])),
          viewBox: networkViewBox ? { ...networkViewBox } : null,
        };
      }
      networkPositions.clear();
      resetNetworkViewBox();
      if (persistNetworkLayoutTimer) {
        window.clearTimeout(persistNetworkLayoutTimer);
        persistNetworkLayoutTimer = null;
      }
      try { localStorage.removeItem(networkLayoutStorageKey(activeFile)); } catch {}
      store.networkLayout = { positions: {}, viewBox: null };
      if (!isLanPlayer()) persistStore(previousNetworkLayoutSnapshot ? 'Reset network layout. Click Undo reset to restore it.' : 'Reset network layout.');
      const undoBtn = $('#cluesNetworkUndoResetBtn');
      if (undoBtn) undoBtn.hidden = !previousNetworkLayoutSnapshot;
      render();
    });

    $('#cluesNetworkUndoResetBtn')?.addEventListener('click', () => {
      const snap = previousNetworkLayoutSnapshot;
      const undoBtn = $('#cluesNetworkUndoResetBtn');
      previousNetworkLayoutSnapshot = null;
      if (undoBtn) undoBtn.hidden = true;
      if (!snap || snap.file !== activeFile) return;
      networkPositions.clear();
      Object.entries(snap.positions).forEach(([id, pos]) => networkPositions.set(id, { x: pos.x, y: pos.y }));
      networkViewBox = snap.viewBox ? { ...snap.viewBox } : null;
      store.networkLayout = { positions: snap.positions, viewBox: networkViewBox ? { ...networkViewBox } : null };
      try { localStorage.setItem(networkLayoutStorageKey(activeFile), JSON.stringify(store.networkLayout)); } catch {}
      if (!isLanPlayer()) persistStore('Restored previous network layout.');
      render();
    });

    const netSvg = $('#cluesNetworkSvg');
    if (netSvg) {
      let panState = null;
      const cancelPan = () => {
        if (!panState) return;
        if (panState.rafId) {
          window.cancelAnimationFrame(panState.rafId);
          panState.rafId = 0;
        }
        const pointerId = panState.pointerId;
        panState = null;
        netSvg.classList.remove('is-panning');
        try { netSvg.releasePointerCapture?.(pointerId); } catch {}
        window.removeEventListener('pointermove', onPanMove);
        window.removeEventListener('pointerup', finishPan);
        window.removeEventListener('pointercancel', finishPan);
      };
      const startPinchIfReady = () => {
        if (networkTouchPointers.size < 2) return false;
        const pts = Array.from(networkTouchPointers.values());
        const [a, b] = pts;
        const dist = Math.hypot(b.clientX - a.clientX, b.clientY - a.clientY);
        if (dist < 4) return false;
        const rect = netSvg.getBoundingClientRect();
        if (!rect.width || !rect.height) return false;
        cancelPan();
        const vb = getNetworkViewBox();
        const midX = (a.clientX + b.clientX) / 2;
        const midY = (a.clientY + b.clientY) / 2;
        networkPinchState = {
          startDist: dist,
          startVb: { x: vb.x, y: vb.y, w: vb.w, h: vb.h },
          anchorWorldX: vb.x + ((midX - rect.left) / rect.width) * vb.w,
          anchorWorldY: vb.y + ((midY - rect.top) / rect.height) * vb.h,
          rafId: 0,
          pendingVb: null,
        };
        return true;
      };
      const flushPinchFrame = () => {
        if (!networkPinchState) return;
        networkPinchState.rafId = 0;
        const next = networkPinchState.pendingVb;
        if (!next) return;
        const vb = getNetworkViewBox();
        vb.x = next.x;
        vb.y = next.y;
        vb.w = next.w;
        vb.h = next.h;
        applyNetworkViewBox(netSvg);
      };
      const onTouchMove = (e) => {
        if (e.pointerType !== 'touch' || !networkTouchPointers.has(e.pointerId)) return;
        networkTouchPointers.set(e.pointerId, { clientX: e.clientX, clientY: e.clientY });
        if (networkTouchPointers.size < 2) return;
        if (!networkPinchState && !startPinchIfReady()) return;
        e.preventDefault();
        const [a, b] = Array.from(networkTouchPointers.values());
        const dist = Math.max(4, Math.hypot(b.clientX - a.clientX, b.clientY - a.clientY));
        const rect = netSvg.getBoundingClientRect();
        if (!rect.width || !rect.height) return;
        const midX = (a.clientX + b.clientX) / 2;
        const midY = (a.clientY + b.clientY) / 2;
        const nextW = Math.max(360, Math.min(2400, networkPinchState.startVb.w * (networkPinchState.startDist / dist)));
        const nextH = nextW * (NET_HEIGHT / NET_WIDTH);
        const relX = (midX - rect.left) / rect.width;
        const relY = (midY - rect.top) / rect.height;
        networkPinchState.pendingVb = {
          x: networkPinchState.anchorWorldX - relX * nextW,
          y: networkPinchState.anchorWorldY - relY * nextH,
          w: nextW,
          h: nextH,
        };
        if (!networkPinchState.rafId) {
          networkPinchState.rafId = window.requestAnimationFrame(flushPinchFrame);
        }
      };
      const onTouchEnd = (e) => {
        if (e.pointerType !== 'touch') return;
        networkTouchPointers.delete(e.pointerId);
        if (networkPinchState && networkTouchPointers.size < 2) {
          if (networkPinchState.rafId) {
            window.cancelAnimationFrame(networkPinchState.rafId);
            networkPinchState.rafId = 0;
          }
          if (networkPinchState.pendingVb) flushPinchFrame();
          networkPinchState = null;
          schedulePersistNetworkLayout();
        }
      };
      netSvg.addEventListener('pointerdown', (e) => {
        if (e.pointerType === 'touch') {
          networkTouchPointers.set(e.pointerId, { clientX: e.clientX, clientY: e.clientY });
          if (networkTouchPointers.size >= 2) {
            e.preventDefault();
            startPinchIfReady();
            return;
          }
        }
      }, true);
      window.addEventListener('pointermove', onTouchMove, { passive: false });
      window.addEventListener('pointerup', onTouchEnd);
      window.addEventListener('pointercancel', onTouchEnd);

      const flushPanFrame = () => {
        if (!panState) return;
        panState.rafId = 0;
        if (panState.pendingX === null || panState.pendingY === null) return;
        const vb = getNetworkViewBox();
        vb.x = panState.pendingX;
        vb.y = panState.pendingY;
        applyNetworkViewBox(netSvg);
      };
      const onPanMove = (e) => {
        if (!panState || e.pointerId !== panState.pointerId) return;
        if (networkPinchState || networkTouchPointers.size >= 2) {
          cancelPan();
          return;
        }
        const rawDx = e.clientX - panState.startX;
        const rawDy = e.clientY - panState.startY;
        if (!panState.moved && Math.hypot(rawDx, rawDy) > 4) panState.moved = true;
        panState.pendingX = panState.origX - rawDx * panState.scale;
        panState.pendingY = panState.origY - rawDy * panState.scale;
        if (!panState.rafId) {
          panState.rafId = window.requestAnimationFrame(flushPanFrame);
        }
      };
      const finishPan = (e) => {
        if (!panState || e.pointerId !== panState.pointerId) return;
        if (panState.rafId) {
          window.cancelAnimationFrame(panState.rafId);
          panState.rafId = 0;
        }
        if (panState.moved) flushPanFrame();
        const wasClick = !panState.moved;
        const pointerId = panState.pointerId;
        panState = null;
        netSvg.classList.remove('is-panning');
        try { netSvg.releasePointerCapture?.(pointerId); } catch {}
        window.removeEventListener('pointermove', onPanMove);
        window.removeEventListener('pointerup', finishPan);
        window.removeEventListener('pointercancel', finishPan);
        if (wasClick && selectedNetworkItem) {
          selectedNetworkItem = null;
          render();
        } else if (!wasClick) {
          schedulePersistNetworkLayout();
        }
      };
      netSvg.addEventListener('pointerdown', (e) => {
        if (e.button !== 0 && e.pointerType === 'mouse') return;
        if (networkPinchState || networkTouchPointers.size >= 2) return;
        if (e.target.closest?.('.clues-net-node, .clues-net-edge')) return;
        e.preventDefault();
        const rect = netSvg.getBoundingClientRect();
        if (!rect.width || !rect.height) return;
        const vb = getNetworkViewBox();
        panState = {
          pointerId: e.pointerId,
          startX: e.clientX,
          startY: e.clientY,
          origX: vb.x,
          origY: vb.y,
          scale: Math.max(vb.w / rect.width, vb.h / rect.height),
          pendingX: null,
          pendingY: null,
          rafId: 0,
          moved: false,
        };
        netSvg.classList.add('is-panning');
        try { netSvg.setPointerCapture?.(e.pointerId); } catch {}
        window.addEventListener('pointermove', onPanMove);
        window.addEventListener('pointerup', finishPan);
        window.addEventListener('pointercancel', finishPan);
      });
      netSvg.addEventListener('wheel', (e) => {
        e.preventDefault();
        const rect = netSvg.getBoundingClientRect();
        if (!rect.width || !rect.height) return;
        const vb = getNetworkViewBox();
        const factor = e.deltaY > 0 ? 1.12 : 1 / 1.12;
        const nextW = Math.max(360, Math.min(2400, vb.w * factor));
        const nextH = nextW * (NET_HEIGHT / NET_WIDTH);
        const relX = (e.clientX - rect.left) / rect.width;
        const relY = (e.clientY - rect.top) / rect.height;
        vb.x += (vb.w - nextW) * relX;
        vb.y += (vb.h - nextH) * relY;
        vb.w = nextW;
        vb.h = nextH;
        applyNetworkViewBox(netSvg);
        schedulePersistNetworkLayout();
      }, { passive: false });
    }

    $('#cluesFileSelect')?.addEventListener('change', async (e) => {
      if (isLanPlayer()) return;
      const nextFile = e.target.value;
      if (!nextFile || nextFile === activeFile) return;
      expandedEntryLinks.clear();
      expandedEntrySummaries.clear();
      expandedLinkSummaries.clear();
      networkPositions.clear();
      networkViewBox = null;
      selectedNetworkItem = null;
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

    const moreMenu = $('#cluesMoreMenu');
    const closeMoreMenu = () => { if (moreMenu) moreMenu.open = false; };
    document.addEventListener('click', (event) => {
      if (!moreMenu?.open) return;
      if (!moreMenu.contains(event.target)) closeMoreMenu();
    });
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && moreMenu?.open) closeMoreMenu();
    });

    $('#cluesRenameFileBtn')?.addEventListener('click', () => {
      closeMoreMenu();
      if (isLanPlayer() || !activeFile) return;
      const row = $('#cluesFileCreateRow');
      if (row && !row.hidden && fileCreateMode === 'rename') closeFileCreateRow();
      else openFileCreateRow('rename');
    });

    $('#cluesSaveAsBtn')?.addEventListener('click', () => {
      closeMoreMenu();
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
      closeMoreMenu();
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

    $('#cluesUnlinkedToggle')?.addEventListener('click', () => {
      unlinkedOnly = !unlinkedOnly;
      render();
    });

    $('#cluesSortToggle')?.addEventListener('click', () => {
      sortMode = sortMode === 'alpha' ? 'kind' : 'alpha';
      try { localStorage.setItem(CLUE_SORT_KEY, sortMode); } catch {}
      render();
    });

    $('#clueLinkTypeSelect')?.addEventListener('change', (e) => {
      const val = e.target.value;
      const labelInput = $('#clueLinkLabel');
      const dirSelect = $('#clueLinkDirection');
      const colorInput = $('#clueLinkColor');
      if (val === '__custom__') {
        if (labelInput) { labelInput.value = ''; labelInput.focus(); }
      } else {
        const preset = findLinkType(val);
        if (preset) {
          if (labelInput) labelInput.value = preset.label;
          if (dirSelect) dirSelect.value = preset.direction;
          if (colorInput) colorInput.value = preset.color;
        }
      }
      updateLinkCustomRow();
    });

    $('#clueLinkLabel')?.addEventListener('input', () => {
      const label = ($('#clueLinkLabel')?.value || '').trim();
      const preset = findLinkType(label);
      const sel = $('#clueLinkTypeSelect');
      if (preset) {
        if (sel) sel.value = preset.label;
        if ($('#clueLinkDirection')) $('#clueLinkDirection').value = preset.direction;
        if ($('#clueLinkColor')) $('#clueLinkColor').value = preset.color;
      } else if (sel) {
        sel.value = '__custom__';
      }
      updateLinkCustomRow();
    });

    $('#cluesSearch')?.addEventListener('input', (e) => {
      searchQuery = e.target.value || '';
      render();
    });

    const popoutBtn = $('#cluesPopoutBtn');
    if (popoutBtn) {
      if (document.documentElement.classList.contains('clues-only')) {
        popoutBtn.hidden = true;
      } else {
        popoutBtn.addEventListener('click', () => {
          const url = new URL(window.location.href);
          url.search = '';
          url.searchParams.set('popout', '1');
          url.searchParams.set('cluesOnly', '1');
          url.searchParams.set('view', activeView);
          if (activeFile) url.searchParams.set('file', activeFile);
          const w = Math.max(960, Math.min(1680, window.screen?.availWidth || 1400));
          const h = Math.max(680, Math.min(1040, window.screen?.availHeight || 900));
          const win = window.open(url.toString(), 'gm-clues-popout', `popup=yes,width=${w},height=${h},resizable=yes,scrollbars=yes`);
          if (win && !win.closed) {
            try { win.focus(); } catch {}
          } else {
            setStatus('Popout window was blocked by the browser. Allow popups for this site and try again.', true);
          }
        });
      }
    }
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
      const moreMenu = $('#cluesMoreMenu');
      if (moreMenu) moreMenu.open = false;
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
      const moreMenu = $('#cluesMoreMenu');
      if (moreMenu) moreMenu.open = false;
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
    const requestedFile = URL_PARAMS.get('file');
    if (requestedFile) {
      activeFile = requestedFile;
      try { localStorage.setItem(ACTIVE_FILE_KEY, requestedFile); } catch {}
    }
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
      const handleLanSync = async (event) => {
        syncLanPolling();
        if (isLanPlayer()) {
          document.body.classList.add('lan-player');
          resetEntryForm();
          resetLinkForm();
          await syncPlayerCluesFromLan();
          render();
        } else if (isLanGm()) {
          if (event?.type === 'gm-lan-ready') {
            pushLanActiveCluesSet(activeFile, { force: true });
          }
          if (activeNetworkDrag || isSavingStore || persistNetworkLayoutTimer) return;
          const prevUpdatedAt = Number(store?.updatedAt) || 0;
          await loadStore();
          if ((Number(store?.updatedAt) || 0) !== prevUpdatedAt || event?.type === 'gm-lan-ready') {
            render();
          }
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

  function openPrefilledEntry(entry = {}) {
    if (isLanPlayer()) return;
    if (activeView !== 'list') {
      activeView = 'list';
      render();
    }
    editingId = '';
    const kindSelect = $('#clueEntryKind');
    const statusSelect = $('#clueEntryStatus');
    const nameInput = $('#clueEntryName');
    const summaryInput = $('#clueEntrySummary');
    const notePathInput = $('#clueEntryNotePath');
    if (kindSelect) {
      const requested = String(entry.kind || '').toLowerCase();
      const options = Array.from(kindSelect.options).map((opt) => opt.value);
      let nextKind = '';
      if (requested && options.includes(requested)) {
        nextKind = requested;
      } else if (activeKindFilter && activeKindFilter !== 'all' && options.includes(activeKindFilter)) {
        nextKind = activeKindFilter;
      } else {
        nextKind = options.includes('clue') ? 'clue' : 'pc';
      }
      kindSelect.value = nextKind;
      syncStatusDropdown(kindSelect, statusSelect);
    }
    if (nameInput) nameInput.value = String(entry.name || '');
    if (summaryInput) summaryInput.value = String(entry.summary || '');
    if (notePathInput) notePathInput.value = String(entry.notePath || '');
    syncClearNoteButton();
    const submit = $('#clueEntrySubmit');
    if (submit) submit.textContent = 'Save entry';
    setEntryFormOpen(true);
    if (nameInput && !nameInput.value.trim()) nameInput.focus();
    else summaryInput?.focus();
    $('#clueEntryForm')?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
  }

  function applyStatusOptions(nextOptions) {
    statusOptionsByKind = normalizeStatusOptions(nextOptions);
    const kindSel = $('#clueEntryKind');
    const statusSel = $('#clueEntryStatus');
    if (kindSel && statusSel) {
      syncStatusDropdown(kindSel, statusSel, statusSel.value || '');
    }
  }

  function applyLinkTypes(nextTypes) {
    linkTypes = normalizeLinkTypes(nextTypes);
    syncLinkTypeControls();
    render();
  }

  function openEntry(id) {
    const targetId = String(id || '').trim();
    if (!targetId) return false;
    const entry = store.entries.find((item) => item && item.id === targetId);
    if (!entry) return false;
    activeView = 'list';
    if (activeKindFilter && activeKindFilter !== 'all' && activeKindFilter !== entry.kind) {
      activeKindFilter = 'all';
    }
    if (searchQuery) {
      searchQuery = '';
      const searchInput = $('#clueSearchInput');
      if (searchInput) searchInput.value = '';
    }
    if (entry.summary) expandedEntrySummaries.add(targetId);
    render();
    window.setTimeout(() => {
      const card = document.querySelector(`[data-clue-id="${CSS.escape(targetId)}"]`);
      card?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
    }, 30);
    return true;
  }

  window.WildCardClues = {
    init,
    render,
    getStore: () => store,
    getActiveFile: () => activeFile,
    getConnectionsForDocument,
    openPrefilledEntry,
    openEntry,
    applyStatusOptions,
    applyLinkTypes,
    setActiveFile: (filePath) => loadStore(filePath).then(() => { render(); notifyCluesUpdated(); }),
    reload: () => loadStore(activeFile).then(() => { render(); notifyCluesUpdated(); }),
  };
})();
