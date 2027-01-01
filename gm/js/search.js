/* search.js
   Global keyboard-first search & quick-jump over notes/documents, reference index,
   direct book/page jumps, clues & NPCs, saved maps, tools/actions, sidebar content,
   and PDF text. Results are rendered in the sidebar Search tab.
*/

(function () {
  window.GM = window.GM || {};

  const RECENT_STORAGE_KEY = 'gm-search-recent-v1';
  const MAX_RECENT = 8;
  const CATALOG_CACHE_TTL_MS = 15000;

  const PREFIX_META = [
    { prefix: '', label: 'All' },
    { prefix: '@', label: 'Notes', scope: 'notes' },
    { prefix: '#', label: 'Rules', scope: 'rules' },
    { prefix: '!', label: 'Maps', scope: 'maps' },
    { prefix: '?', label: 'Clues', scope: 'clues' },
    { prefix: ':', label: 'Tools', scope: 'tools' },
  ];

  const TOOL_ACTIONS = [
    { id: 'tool:initiative', title: 'Initiative Tracker', meta: 'Table Tools', keywords: 'combat cards turn order round', run: () => openToolPanel('initiative') },
    { id: 'tool:dice', title: 'Dice Roller', meta: 'Table Tools', keywords: 'roll wild die trait explode', run: () => openToolPanel('dice') },
    { id: 'tool:deck', title: 'Action Deck', meta: 'Table Tools', keywords: 'cards shuffle deal joker', run: () => openToolPanel('deck') },
    { id: 'tool:adventure-deck', title: 'Adventure Deck', meta: 'Table Tools', keywords: 'cards draw hand', run: () => openToolPanel('adventure-deck') },
    { id: 'tool:chase', title: 'Chase Tracker', meta: 'Table Tools', keywords: 'pursuit cards complication', run: () => openToolPanel('chase') },
    { id: 'tool:dramatic', title: 'Dramatic Task', meta: 'Table Tools', keywords: 'tokens rounds skill', run: () => openToolPanel('dramatic') },
    { id: 'tool:clues', title: 'Clues & NPCs', meta: 'Table Tools', keywords: 'relationships graph evidence', run: () => openToolPanel('clues') },
    { id: 'tool:external-links', title: 'External Links', meta: 'Table Tools', keywords: 'bookmarks urls web', run: () => openToolPanel('external-links') },
    { id: 'mode:map', title: 'Open Map', meta: 'Workspace', keywords: 'battlemap tokens grid canvas', run: () => window.GM.ui?.setWorkspaceMode?.('map') },
    { id: 'mode:rulebooks', title: 'Open Rulebooks', meta: 'Workspace', keywords: 'pdf book viewer', run: () => window.GM.ui?.setWorkspaceMode?.('rulebooks') },
    { id: 'mode:sessions', title: 'Open Sessions', meta: 'Workspace', keywords: 'prep recap log', run: () => window.GM.ui?.setWorkspaceMode?.('sessions') },
    { id: 'mode:chat', title: 'Open LAN Chat', meta: 'Workspace', keywords: 'messages whisper', run: () => window.GM.ui?.setWorkspaceMode?.('chat') },
    { id: 'action:display', title: 'Open Display Window', meta: 'Action', keywords: 'player screen tv popout', gmOnly: true, run: () => document.getElementById('openDisplayButton')?.click() || window.open('display.html', '_blank', 'noopener') },
    { id: 'action:theme', title: 'Toggle Theme (Dark / Light)', meta: 'Action', keywords: 'color mode appearance', run: () => document.getElementById('themeButton')?.click() },
    { id: 'action:settings', title: 'Settings: General & Theme Colors', meta: 'Settings', keywords: 'preferences accent highlight sound', run: () => window.GM.settings?.open?.('general') },
    { id: 'action:settings-tools', title: 'Settings: Tool Visibility', meta: 'Settings', keywords: 'tabs hide reorder', run: () => window.GM.settings?.open?.('tools') },
    { id: 'action:settings-dice', title: 'Settings: Dice Quick Modifiers', meta: 'Settings', keywords: 'pills tooltips modifiers', run: () => window.GM.settings?.open?.('dice') },
    { id: 'action:settings-clues', title: 'Settings: Clues & Relationships', meta: 'Settings', keywords: 'statuses link types', run: () => window.GM.settings?.open?.('clues') },
    { id: 'action:settings-data', title: 'Settings: Data Management', meta: 'Settings', keywords: 'folder images index backup', run: () => window.GM.settings?.open?.('data') },
  ];

  const searchState = {
    pdfjsPromise: null,
    pdfjsLib: null,
    indexes: new Map(),
    indexingPromise: null,
    dom: {
      sidebarContentEl: null,
      searchInputEl: null,
      searchHiddenBooksEl: null,
      clearButtonEl: null,
      resultsEl: null,
      collapseButtonEl: null,
    },
    previousSidebarTab: null,
    sidebarIndex: [],
    referenceTypeFilter: '',
    referenceBookFilter: '',
    referenceEditStatusBound: false,
    globalShortcutsBound: false,
    activeResultIndex: -1,
    searchToken: 0,
    catalogCache: {
      ts: 0,
      documents: [],
      maps: [],
      pending: null,
    },
    resultOrder: (() => {
      try { return localStorage.getItem('gmSearchResultOrder') === 'relevance' ? 'relevance' : 'source'; }
      catch { return 'source'; }
    })(),
  };

  function isPlayerLanSession() {
    return Boolean(window.GM.lan?.me && window.GM.lan.me.role !== 'gm');
  }

  function openToolPanel(panel) {
    window.GM.ui?.setWorkspaceMode?.('tools');
    const payload = { type: 'gm-open-tool-panel', panel };
    try { window.GM.tools?.sendMessage?.(payload); } catch {}
    try { document.getElementById('toolsFrame')?.contentWindow?.postMessage(payload, '*'); } catch {}
  }

  function getBooks() {
    return window.BOOKS || {};
  }

  function getBookOrderMap() {
    const books = getBooks();
    const map = new Map();
    Object.keys(books).forEach((tab, idx) => {
      const book = books[tab];
      const order = Number.isFinite(book.order) ? Number(book.order) : idx;
      map.set(tab, order);
    });
    return map;
  }

  function getBookOrder(tab) {
    return getBookOrderMap().get(tab) ?? 9999;
  }

  function loadRecentItems() {
    try {
      const parsed = JSON.parse(localStorage.getItem(RECENT_STORAGE_KEY) || '[]');
      return Array.isArray(parsed) ? parsed.filter((item) => item && item.kind && item.title) : [];
    } catch {
      return [];
    }
  }

  function recordRecentItem(item) {
    if (!item || !item.kind || !item.title || !item.key) return;
    const list = loadRecentItems().filter((entry) => entry.key !== item.key);
    list.unshift({
      key: String(item.key),
      kind: String(item.kind),
      title: String(item.title),
      meta: String(item.meta || ''),
      path: item.path ? String(item.path) : '',
      tab: item.tab ? String(item.tab) : '',
      page: item.page ? Number(item.page) : 0,
      highlight: item.highlight ? String(item.highlight) : '',
      source: item.source ? String(item.source) : '',
    });
    try {
      localStorage.setItem(RECENT_STORAGE_KEY, JSON.stringify(list.slice(0, MAX_RECENT)));
    } catch {}
  }

  function syncReferenceEditButton(button) {
    if (!button) return;
    const dataStatus = window.GM.data?.getStatus?.() || {};
    const readOnly = Boolean(dataStatus.readOnly);
    const editorAvailable = typeof window.GM.referenceIndex?.openEntryEditor === 'function';
    button.disabled = readOnly || !editorAvailable;
    button.title = readOnly
      ? 'Index editing is disabled for read-only server data.'
      : (editorAvailable ? `Edit ${button.dataset.referenceEntryLabel || 'reference entry'}` : 'Reference index editor is unavailable.');
  }

  function configureReferenceEditButton(button, entry) {
    if (!button) return;
    button.dataset.referenceEntryLabel = String(entry?.label || '');
    syncReferenceEditButton(button);
    button.addEventListener('click', () => {
      if (button.disabled) return;
      window.GM.referenceIndex?.openEntryEditor?.(entry);
    });
  }

  function getSearchIncludeHiddenBooks() {
    const state = window.GM.storage?.state || {};
    return Boolean(state.searchIncludeHiddenBooks);
  }

  function setSearchIncludeHiddenBooks(value) {
    const state = window.GM.storage?.state;
    if (!state) return;
    state.searchIncludeHiddenBooks = Boolean(value);
    window.GM.storage?.saveState?.();
  }

  function rememberSidebarTab(tab) {
    if (tab && tab !== 'search') {
      searchState.previousSidebarTab = tab;
    }
  }

  function activateSearchTab() {
    const currentTab = window.GM.ui?.getSidebarTab?.();
    if (currentTab && currentTab !== 'search') {
      rememberSidebarTab(currentTab);
    }
    if (currentTab !== 'search') {
      window.GM.ui?.setSidebarTab?.('search');
    }
  }

  function focusSearch() {
    if (window.GM.ui?.isMobileSidebarViewport?.()) {
      window.GM.ui?.setMobileSidebarOpen?.(true);
    }
    activateSearchTab();
    const input = searchState.dom.searchInputEl || document.getElementById('sidebarSearch');
    if (input) {
      input.focus();
      input.select();
      const raw = String(input.value || '').trim();
      if (!raw) renderEmptyQuickState();
      else performSearch(raw);
    }
  }

  function parseQueryPrefix(rawQuery) {
    const raw = String(rawQuery || '').trim();
    if (!raw) return { prefix: '', scope: '', term: '' };
    const first = raw[0];
    const match = PREFIX_META.find((entry) => entry.prefix && entry.prefix === first);
    if (!match) return { prefix: '', scope: '', term: raw };
    return { prefix: match.prefix, scope: match.scope, term: raw.slice(1).trim() };
  }

  function parseDirectBookPageJump(query) {
    const text = String(query || '').trim();
    const match = text.match(/^([a-z0-9_ -]+?)(?:\s*\/\s*|\s+p\.?\s*|\s+)(\d+)$/i);
    if (!match) return null;
    const rawBook = match[1].trim().toLowerCase();
    const page = Number(match[2]);
    if (!rawBook || !Number.isFinite(page) || page < 1) return null;

    const books = getBooks();
    const entries = Object.entries(books);
    const exactKey = entries.find(([key]) => key.toLowerCase() === rawBook);
    const exactTitle = !exactKey ? entries.find(([, book]) => String(book?.title || '').toLowerCase() === rawBook) : null;
    const prefixMatch = !exactKey && !exactTitle
      ? entries.find(([key, book]) => key.toLowerCase().startsWith(rawBook) || String(book?.title || '').toLowerCase().startsWith(rawBook))
      : null;
    const found = exactKey || exactTitle || prefixMatch;
    if (!found) return null;

    const [tab, book] = found;
    return {
      type: 'direct-page',
      tab,
      bookTitle: book?.title || tab,
      displayPage: page,
      relevanceScore: 2000,
    };
  }

  function nextFrame() {
    return new Promise((resolve) => window.requestAnimationFrame(() => resolve()));
  }

  async function revealSidebarHit(result) {
    const targetTab = result.dataset.sectionTab || 'rules';
    window.GM.ui?.setSidebarTab?.(targetTab);
    if (targetTab === 'current') {
      window.GM.ui?.setCurrentSubTabBySectionKey?.(result.dataset.sectionKey);
    }

    for (let attempt = 0; attempt < 12; attempt += 1) {
      await nextFrame();
      await nextFrame();
      await new Promise((resolve) => window.setTimeout(resolve, 0));

      const target = window.GM.ui?.getSidebarElementByKeys?.(result.dataset.sectionKey, result.dataset.blockKey)
        || window.GM.ui?.getSidebarElementByKeys?.(result.dataset.sectionKey, null);
      if (target) {
        window.GM.ui?.revealSidebarElement?.(target);
        const highlightText = result.dataset.highlight || '';
        if (highlightText) {
          window.GM.ui?.highlightSidebarElementText?.(target, highlightText);
        }
        return;
      }
    }
  }

  function restorePreviousSidebarTab() {
    const previous = searchState.previousSidebarTab;
    if (previous && previous !== 'search') {
      window.GM.ui?.setSidebarTab?.(previous);
    }
    searchState.previousSidebarTab = null;
  }

  function resolveAppPath(rel) {
    const appBase = new URL('./', window.location.href);
    return new URL(rel, appBase).href;
  }

  async function loadPdfJsModule() {
    if (searchState.pdfjsLib) return searchState.pdfjsLib;
    if (searchState.pdfjsPromise) return searchState.pdfjsPromise;

    searchState.pdfjsPromise = import(resolveAppPath('libs/pdfjs/build/pdf.mjs?v=pdf-search-worker-origin-20261201')).then((mod) => {
      if (mod?.GlobalWorkerOptions) {
        mod.GlobalWorkerOptions.workerSrc = resolveAppPath('libs/pdfjs/build/pdf.worker.6.5.438-0a4153349.mjs?v=pdf-search-worker-origin-20261201');
      }
      searchState.pdfjsLib = mod;
      return mod;
    });

    return searchState.pdfjsPromise;
  }

  function normalizeSearchQuery(value) {
    return String(value || '')
      .replace(/[’‘]/g, "'")
      .replace(/[“”]/g, '"')
      .replace(/[–—]/g, '-')
      .replace(/\s+/g, ' ')
      .trim()
      .toLocaleLowerCase()
      .replace(/['’‘]/g, '');
  }

  function extractSnippet(text, query) {
    const source = String(text || '');
    const q = String(query || '').trim().toLowerCase();
    if (!q) return '';

    const idx = source.toLowerCase().indexOf(q);
    if (idx < 0) return source.slice(0, 160).replace(/\s+/g, ' ').trim();

    const start = Math.max(0, idx - 50);
    const end = Math.min(source.length, idx + q.length + 90);
    return source.slice(start, end).replace(/\s+/g, ' ').trim();
  }

  function highlightedSnippet(text, query) {
    const value = String(text || '');
    const term = String(query || '').trim();
    const wrapper = document.createElement('span');
    if (!term) {
      wrapper.textContent = value;
      return wrapper.innerHTML;
    }
    const start = value.toLocaleLowerCase().indexOf(term.toLocaleLowerCase());
    if (start < 0) {
      wrapper.textContent = value;
      return wrapper.innerHTML;
    }
    wrapper.append(document.createTextNode(value.slice(0, start)));
    const mark = document.createElement('mark');
    mark.textContent = value.slice(start, start + term.length);
    wrapper.append(mark, document.createTextNode(value.slice(start + term.length)));
    return wrapper.innerHTML;
  }

  function humanizeIndexType(type) {
    return String(type || '').replace(/[_-]+/g, ' ').replace(/\b\w/g, (letter) => letter.toLocaleUpperCase());
  }

  function textMatchScore(query, value, exactScore, startsScore, containsScore) {
    const q = normalizeSearchQuery(query);
    const text = normalizeSearchQuery(value);
    if (!q || !text.includes(q)) return 0;
    if (text === q) return exactScore;
    if (text.startsWith(q)) return startsScore;
    return containsScore;
  }

  function countQueryMatches(text, query) {
    const source = normalizeSearchQuery(text);
    const q = normalizeSearchQuery(query);
    if (!q) return 0;
    let count = 0;
    let cursor = 0;
    while ((cursor = source.indexOf(q, cursor)) !== -1) {
      count += 1;
      cursor += q.length;
    }
    return count;
  }

  function getSidebarNotesText() {
    return String(window.GM.notes?.getText?.() || window.GM.storage?.state?.sidebarNotes || '').trim();
  }

  async function ensureCatalogCache() {
    const now = Date.now();
    if (searchState.catalogCache.ts && (now - searchState.catalogCache.ts) < CATALOG_CACHE_TTL_MS) {
      return searchState.catalogCache;
    }
    if (searchState.catalogCache.pending) return searchState.catalogCache.pending;

    searchState.catalogCache.pending = (async () => {
      const documents = [];
      const maps = [];
      if (window.GM.data?.getStatus?.().connected) {
        try {
          if (typeof window.GM.sidebarData?.listDocuments === 'function') {
            const docs = await window.GM.sidebarData.listDocuments();
            if (Array.isArray(docs)) documents.push(...docs);
          }
        } catch {}
        try {
          if (typeof window.GM.data?.listFiles === 'function') {
            const files = await window.GM.data.listFiles();
            (Array.isArray(files) ? files : []).forEach((filePath) => {
              const normalized = String(filePath || '').replace(/\\/g, '/').replace(/^\/+/, '').replace(/^data\//i, '');
              if (/^maps\/[a-z0-9._/-]+\.json$/i.test(normalized) && !normalized.split('/').includes('..')) {
                maps.push({
                  path: normalized,
                  name: normalized.split('/').pop().replace(/\.json$/i, '').replace(/[-_]+/g, ' '),
                });
              }
            });
          }
        } catch {}
      }
      searchState.catalogCache = { ts: Date.now(), documents, maps, pending: null };
      return searchState.catalogCache;
    })();
    return searchState.catalogCache.pending;
  }

  function invalidateCatalogCache() {
    searchState.catalogCache.ts = 0;
  }

  function searchDocumentsCatalog(query) {
    const q = normalizeSearchQuery(query);
    if (!q) return [];
    const docs = searchState.catalogCache.documents || [];
    const hits = [];
    docs.forEach((doc) => {
      const name = String(doc?.name || '').trim();
      const docPath = String(doc?.path || '').trim();
      if (!docPath) return;
      const nameScore = textMatchScore(q, name, 950, 860, 720);
      const pathScore = textMatchScore(q, docPath, 600, 560, 480);
      const relevanceScore = Math.max(nameScore, pathScore);
      if (!relevanceScore) return;
      hits.push({
        type: 'document',
        path: docPath,
        name: name || docPath.split('/').pop().replace(/\.md$/i, ''),
        docType: humanizeIndexType(doc?.type || 'note'),
        relevanceScore,
      });
    });
    return hits.sort((a, b) => b.relevanceScore - a.relevanceScore || a.name.localeCompare(b.name));
  }

  function searchMapsCatalog(query) {
    const q = normalizeSearchQuery(query);
    const maps = searchState.catalogCache.maps || [];
    const hits = [];
    maps.forEach((map) => {
      const score = !q ? 400 : Math.max(textMatchScore(q, map.name, 920, 820, 680), textMatchScore(q, map.path, 550, 500, 440));
      if (!score) return;
      hits.push({
        type: 'map',
        path: map.path,
        name: map.name,
        relevanceScore: score,
      });
    });
    return hits.sort((a, b) => b.relevanceScore - a.relevanceScore || a.name.localeCompare(b.name));
  }

  function searchCluesCatalog(query) {
    if (isPlayerLanSession()) return [];
    const q = normalizeSearchQuery(query);
    let store = null;
    try {
      const toolsWin = window.GM.tools?.getWindow?.() || document.getElementById('toolsFrame')?.contentWindow;
      store = toolsWin?.WildCardClues?.getStore?.() || null;
    } catch {}
    if (!store) {
      try {
        const activeFile = localStorage.getItem('wildcard-clues-active-file-v1') || '';
        const key = activeFile && activeFile !== 'clues.json'
          ? `wildcard-clues-npcs-v1:${activeFile}`
          : 'wildcard-clues-npcs-v1';
        store = JSON.parse(localStorage.getItem(key) || localStorage.getItem('wildcard-clues-npcs-v1') || 'null');
      } catch {}
    }
    const entries = Array.isArray(store?.entries)
      ? store.entries
      : (Array.isArray(store?.entities) ? store.entities : []);
    if (!entries.length) return [];

    const hits = [];
    entries.forEach((entity) => {
      const name = String(entity?.name || entity?.title || '').trim();
      const id = String(entity?.id || '').trim();
      if (!name || !id) return;
      const summary = String(entity?.summary || entity?.notes || '').trim();
      const kind = String(entity?.kind || entity?.type || 'clue').trim();
      const score = !q
        ? 300
        : Math.max(
            textMatchScore(q, name, 900, 800, 680),
            textMatchScore(q, kind, 500, 450, 400),
            textMatchScore(q, summary, 340, 320, 260),
          );
      if (!score) return;
      hits.push({
        type: 'clue',
        id,
        name,
        kind: humanizeIndexType(kind),
        status: String(entity?.status || '').trim(),
        snippet: q && summary ? extractSnippet(summary, q) : summary.slice(0, 120),
        relevanceScore: score,
      });
    });
    return hits.sort((a, b) => b.relevanceScore - a.relevanceScore || a.name.localeCompare(b.name));
  }

  function searchToolActions(query) {
    const q = normalizeSearchQuery(query);
    const playerMode = isPlayerLanSession();
    const hits = [];
    TOOL_ACTIONS.forEach((action) => {
      if (action.gmOnly && playerMode) return;
      const score = !q
        ? 300
        : Math.max(
            textMatchScore(q, action.title, 960, 850, 700),
            textMatchScore(q, action.keywords, 580, 520, 460),
            textMatchScore(q, action.meta, 420, 400, 360),
          );
      if (!score) return;
      hits.push({ type: 'tool-action', action, relevanceScore: score });
    });
    return hits.sort((a, b) => b.relevanceScore - a.relevanceScore || a.action.title.localeCompare(b.action.title));
  }

  function buildSidebarIndex() {
    const registry = window.GM.ui?.getSidebarSearchIndex?.() || [];
    searchState.sidebarIndex = registry
      .map((entry, index) => {
        const rawText = String(entry?.rawText || entry?.text || entry?.title || '').replace(/\s+/g, ' ').trim();
        const searchText = String(entry?.text || rawText || '').toLowerCase();
        return {
          type: entry?.kind === 'section' ? 'sidebar-section' : 'sidebar-block',
          sectionKey: entry?.sectionKey || '',
          blockKey: entry?.blockKey || '',
          sectionTab: entry?.tab === 'current' ? 'current' : 'rules',
          sectionIndex: Number(entry?.sectionIndex ?? index),
          blockIndex: Number(entry?.blockIndex ?? index),
          sectionTitle: entry?.kind === 'section' ? String(entry?.title || '').trim() : String(entry?.sectionTitle || entry?.title || '').trim(),
          blockTitle: entry?.kind === 'block' ? String(entry?.title || '').trim() : '',
          searchText,
          snippet: extractSnippet(rawText, ''),
          navKey: entry?.navKey || entry?.blockKey || entry?.sectionKey || '',
          kind: entry?.kind || 'block',
          _index: index,
        };
      })
      .filter((item) => item.searchText);
  }

  function getSidebarHitResult(hit, query) {
    const snippet = extractSnippet(
      [hit.sectionTitle, hit.blockTitle, hit.searchText].join(' '),
      query,
    );
    return {
      type: 'sidebar',
      sectionKey: hit.sectionKey,
      blockKey: hit.blockKey,
      sectionTab: hit.sectionTab || 'rules',
      title: hit.blockTitle || hit.sectionTitle || 'Sidebar',
      sectionTitle: hit.sectionTitle || '',
      snippet,
      score: hit.searchText.indexOf(String(query || '').toLowerCase()),
    };
  }

  function searchReferenceIndex(query) {
    const q = normalizeSearchQuery(query);
    if (q.length < 2) return [];
    const includeHiddenBooks = getSearchIncludeHiddenBooks();
    const index = window.GM.referenceIndex?.getIndex?.() || {};
    const results = [];
    Object.entries(index).forEach(([category, bucket]) => {
      Object.entries(bucket || {}).forEach(([key, entry]) => {
        const aliases = Array.isArray(entry?.aliases) ? entry.aliases : [];
        const source = String(entry?.source || '');
        const bookKey = source.split('/')[0];
        if (!includeHiddenBooks && bookKey && window.GM.ui?.isBookVisible?.(bookKey) === false) return;
        const pageNum = parseInt((source.split('/')[1] || '').split('?')[0], 10);
        const bookTitle = window.BOOKS?.[bookKey]?.title || bookKey;
        const label = String(entry?.label || key);
        const labelScore = textMatchScore(q, label, 1000, 900, 800);
        const aliasMatches = aliases.map((alias) => ({
          alias,
          score: textMatchScore(q, alias, 700, 650, 600),
        })).filter((item) => item.score > 0).sort((a, b) => b.score - a.score);
        const typeScore = textMatchScore(q, humanizeIndexType(category), 500, 500, 500);
        const bookScore = textMatchScore(q, bookTitle, 400, 400, 400);
        const sourceScore = textMatchScore(q, source, 350, 350, 350);
        const aliasScore = aliasMatches[0]?.score || 0;
        const relevanceScore = Math.max(labelScore, aliasScore, typeScore, bookScore, sourceScore);
        if (!relevanceScore) return;
        const matchField = labelScore ? 'Name' : aliasMatches.length ? 'Alias' : typeScore ? 'Type' : bookScore ? 'Book' : 'Source';
        const matchReason = labelScore === 1000 ? 'Exact name'
          : labelScore === 900 ? 'Name starts with query'
            : labelScore ? 'Name contains query'
              : aliasScore === 700 ? 'Exact alias'
                : aliasScore === 650 ? 'Alias starts with query'
                  : aliasScore ? 'Alias contains query'
                    : typeScore ? 'Entry type'
                      : bookScore ? 'Book title'
                        : 'Source reference';
        const idx = normalizeSearchQuery([label, ...aliases, humanizeIndexType(category), bookTitle].join(' ')).indexOf(q);
        results.push({
          type: 'reference',
          category,
          key,
          label,
          source: String(entry?.source || ''),
          bookKey,
          displayPage: Number.isFinite(pageNum) ? pageNum : 999999,
          aliases,
          snippet: '',
          score: idx,
          relevanceScore,
          matchField,
          matchReason,
          entry: { category, key, ...entry },
        });
      });
    });
    results.sort((a, b) => {
      const orderA = getBookOrder(a.bookKey);
      const orderB = getBookOrder(b.bookKey);
      if (orderA !== orderB) return orderA - orderB;
      if (a.displayPage !== b.displayPage) return a.displayPage - b.displayPage;
      return a.score - b.score || a.category.localeCompare(b.category) || a.label.localeCompare(b.label);
    });
    return results;
  }

  function addReferencePageContext(referenceHits, query) {
    referenceHits.forEach((hit) => {
      const source = String(hit.source || '');
      const match = source.match(/^([^/]+)\/(\d+)(?:\?(.*))?$/);
      if (!match) return;
      const bookKey = match[1];
      const displayPage = Number(match[2]);
      const index = searchState.indexes.get(bookKey);
      const page = index?.pages?.find((item) => Number(item.displayPage) === displayPage);
      if (!page?.text) return;

      let sourceHighlight = '';
      try {
        sourceHighlight = new URLSearchParams(match[3] || '').get('highlight') || '';
      } catch {}
      const candidates = [sourceHighlight, hit.label, ...(hit.aliases || []), query]
        .map((value) => String(value || '').trim())
        .filter((value) => value && page.text.toLocaleLowerCase().includes(value.toLocaleLowerCase()));
      const contextTerm = candidates[0];
      if (contextTerm) {
        hit.snippet = extractSnippet(page.text, contextTerm);
        hit.snippetMatch = contextTerm;
      }
    });
  }

  function searchSidebar(query) {
    const q = normalizeSearchQuery(query);
    if (q.length < 2) return [];

    const results = [];
    searchState.sidebarIndex.forEach((item) => {
      const idx = item.searchText.indexOf(q);
      if (idx < 0) return;
      const blockTitleScore = textMatchScore(q, item.blockTitle, 450, 430, 410);
      const sectionTitleScore = textMatchScore(q, item.sectionTitle, 400, 380, 360);
      const bodyMatchCount = countQueryMatches(item.searchText, q);

      results.push({
        ...getSidebarHitResult(item, q),
        highlight: q,
        score: idx,
        relevanceScore: Math.max(
          blockTitleScore,
          sectionTitleScore,
          150 + Math.min(20, bodyMatchCount) * 3,
        ),
        matchField: blockTitleScore || sectionTitleScore ? 'Title' : 'Sidebar text',
        matchReason: blockTitleScore ? 'Sidebar title' : sectionTitleScore ? 'Section title' : 'Sidebar text',
      });
    });

    const notes = getSidebarNotesText();
    if (q.length >= 2 && notes && notes.toLowerCase().includes(q)) {
      results.push({
        type: 'sidebar-notes',
        sectionKey: 'sidebar-notes',
        blockKey: 'sidebar-notes',
        sectionIndex: 9999,
        blockIndex: 9999,
        sectionTitle: 'Sidebar Notes',
        blockTitle: 'Editable Notes',
        searchText: notes.toLowerCase(),
        snippet: extractSnippet(notes, q),
        highlight: q,
        score: notes.toLowerCase().indexOf(q),
        relevanceScore: 150 + Math.min(20, countQueryMatches(notes, q)) * 3,
        matchField: 'Sidebar notes',
        matchReason: 'Sidebar notes',
      });
    }

    results.sort((a, b) => {
      const secA = a.sectionKey;
      const secB = b.sectionKey;
      if (secA !== secB) return secA.localeCompare(secB);
      return a.score - b.score;
    });

    return results;
  }

  async function ensureTextIndex(tab) {
    if (searchState.indexes.has(tab)) {
      return searchState.indexes.get(tab);
    }

    const books = getBooks();
    const book = books[tab];
    if (!book) return null;

    const pdfjsLib = await loadPdfJsModule();
    const fileUrl = new URL(book.file, document.baseURI).href;
    const isSafari = /^((?!chrome|android).)*safari/i.test(navigator.userAgent || '');
    const documentOptions = isSafari
      ? { url: fileUrl, disableStream: true, disableRange: true, disableAutoFetch: true }
      : { url: fileUrl };

    const loadingTask = pdfjsLib.getDocument(documentOptions);
    let doc = null;
    const pages = [];
    try {
      doc = await loadingTask.promise;
      for (let pageNum = 1; pageNum <= doc.numPages; pageNum += 1) {
        const page = await doc.getPage(pageNum);
        let text = '';
        try {
          if (isSafari) {
            const reader = page.streamTextContent().getReader();
            const chunks = [];
            try {
              while (true) {
                const { value, done } = await reader.read();
                if (done) break;
                if (value) chunks.push(value);
              }
            } finally {
              reader.releaseLock();
            }
            text = chunks.flatMap((chunk) => chunk.items || []).map((item) => item.str || '').join(' ').replace(/\s+/g, ' ').trim();
          } else {
            const textContent = await page.getTextContent();
            text = (textContent.items || []).map((item) => item.str || '').join(' ').replace(/\s+/g, ' ').trim();
          }

          pages.push({
            pdfPage: pageNum,
            displayPage: window.GM.pdfviewer?.toDisplayPage?.(book, pageNum) || pageNum,
            text,
            textLower: text.toLowerCase(),
          });
        } finally {
          page.cleanup();
        }
      }
    } finally {
      await loadingTask.destroy().catch(() => {});
    }

    const index = { tab, book, pages };
    searchState.indexes.set(tab, index);
    return index;
  }

  async function preloadSearchIndexes() {
    if (searchState.indexingPromise) return searchState.indexingPromise;
    searchState.indexingPromise = (async () => {
      const tabs = Object.keys(getBooks()).filter((tab) => window.GM.ui?.isBookVisible?.(tab) !== false);
      for (const tab of tabs) {
        try {
          await ensureTextIndex(tab);
        } catch (err) {
          console.error(`Failed to index ${tab}`, err);
        }
      }
    })();
    return searchState.indexingPromise;
  }

  async function searchBooks(query) {
    const q = normalizeSearchQuery(query);
    if (q.length < 2) return [];

    const includeHiddenBooks = getSearchIncludeHiddenBooks();
    const allTabs = Object.keys(getBooks());
    const visibleTabs = allTabs.filter((tab) => window.GM.ui?.isBookVisible?.(tab) !== false);
    const hiddenTabs = allTabs.filter((tab) => !visibleTabs.includes(tab));
    const tabs = includeHiddenBooks ? visibleTabs.concat(hiddenTabs) : visibleTabs;
    const results = [];

    for (const tab of tabs) {
      let index = null;
      try {
        index = await ensureTextIndex(tab);
      } catch (err) {
        const bookTitle = getBooks()?.[tab]?.title || tab;
        console.warn(`Skipping search index for ${bookTitle}`, err);
        continue;
      }
      if (!index) continue;

      index.pages.forEach((page) => {
        const idx = page.textLower.indexOf(q);
        if (idx < 0) return;
        results.push({
          type: 'pdf',
          tab,
          bookTitle: index.book.title,
          pdfPage: page.pdfPage,
          displayPage: page.displayPage,
          pageLabel: `Page ${page.displayPage}`,
          snippet: extractSnippet(page.text, q),
          query,
          score: idx,
          relevanceScore: 200 + Math.min(20, countQueryMatches(page.text, q)) * 3,
          matchField: 'PDF text',
          matchReason: `${countQueryMatches(page.text, q)} occurrences in PDF text`,
        });
      });
    }

    results.sort((a, b) => {
      const orderA = getBookOrder(a.tab);
      const orderB = getBookOrder(b.tab);
      if (orderA !== orderB) return orderA - orderB;
      if (a.displayPage !== b.displayPage) return a.displayPage - b.displayPage;
      return a.score - b.score;
    });

    return results;
  }

  function ensureResultsContainer() {
    const sidebarContentEl = searchState.dom.sidebarContentEl;
    if (!sidebarContentEl) return null;

    let container = sidebarContentEl.querySelector('#searchResults');
    if (container) {
      searchState.dom.resultsEl = container;
      return container;
    }

    const searchPanel = sidebarContentEl.querySelector('[data-sidebar-tab="search"]') || sidebarContentEl.querySelector('#sidebarSearchPanel');
    const host = searchPanel?.querySelector('.sidebar-panel-body') || sidebarContentEl;

    container = document.createElement('div');
    container.id = 'searchResults';
    container.className = 'search-results';
    container.hidden = true;
    host.appendChild(container);
    searchState.dom.resultsEl = container;
    return container;
  }

  function getNavigableResultEls() {
    const resultsEl = searchState.dom.resultsEl;
    if (!resultsEl || resultsEl.hidden) return [];
    return Array.from(resultsEl.querySelectorAll('.search-result-main, button.search-result-item'));
  }

  function setActiveResultIndex(nextIndex) {
    const items = getNavigableResultEls();
    items.forEach((el) => el.classList.remove('is-kbd-active'));
    if (!items.length) {
      searchState.activeResultIndex = -1;
      return;
    }
    const bounded = ((nextIndex % items.length) + items.length) % items.length;
    searchState.activeResultIndex = bounded;
    const active = items[bounded];
    active.classList.add('is-kbd-active');
    active.scrollIntoView?.({ block: 'nearest' });
  }

  function buildPrefixChips(activeScope) {
    const wrap = document.createElement('div');
    wrap.className = 'search-prefix-hint';
    PREFIX_META.forEach((entry) => {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = `search-prefix-chip${(entry.scope || '') === activeScope ? ' is-active' : ''}`;
      chip.innerHTML = entry.prefix
        ? `<code>${window.GM.utils.escapeHtml(entry.prefix)}</code><span>${window.GM.utils.escapeHtml(entry.label)}</span>`
        : `<span>${window.GM.utils.escapeHtml(entry.label)}</span>`;
      chip.addEventListener('click', () => {
        const input = searchState.dom.searchInputEl;
        if (!input) return;
        const { term } = parseQueryPrefix(input.value);
        input.value = entry.prefix ? `${entry.prefix}${term}` : term;
        input.focus();
        if (input.value.trim()) performSearch(input.value);
        else renderEmptyQuickState();
      });
      wrap.appendChild(chip);
    });
    return wrap;
  }

  function buildKbdFooter() {
    const footer = document.createElement('div');
    footer.className = 'search-kbd-footer';
    footer.innerHTML = '<span><kbd>↑</kbd><kbd>↓</kbd> Move</span><span><kbd>↵</kbd> Open</span><span><kbd>⇧↵</kbd> Display</span><span><kbd>Esc</kbd> Close</span>';
    return footer;
  }

  function clearResults() {
    window.GM.ui?.clearSidebarInlineHighlight?.();
    searchState.activeResultIndex = -1;
    const resultsEl = searchState.dom.resultsEl || ensureResultsContainer();
    if (!resultsEl) return;
    resultsEl.hidden = true;
    resultsEl.replaceChildren();
  }

  function syncSearchCollapseButtonState() {
    const resultsEl = searchState.dom.resultsEl || ensureResultsContainer();
    const button = searchState.dom.collapseButtonEl;
    if (!resultsEl || !button) return;

    const groups = Array.from(resultsEl.querySelectorAll('details.search-group'));
    if (!groups.length) {
      button.hidden = true;
      return;
    }

    button.hidden = false;
    const anyOpen = groups.some((group) => group.open);
    button.textContent = anyOpen ? 'Collapse all' : 'Expand all';
    button.dataset.collapsed = anyOpen ? 'false' : 'true';
    button.setAttribute('aria-pressed', anyOpen ? 'false' : 'true');
  }

  function setAllSearchGroupsOpen(open) {
    const resultsEl = searchState.dom.resultsEl || ensureResultsContainer();
    if (!resultsEl) return;
    resultsEl.querySelectorAll('details.search-group').forEach((group) => {
      group.open = Boolean(open);
    });
    syncSearchCollapseButtonState();
  }

  function closeMobileSidebarIfNeeded() {
    if (window.GM.ui?.isMobileSidebarViewport?.()
        && document.querySelector('.app')?.classList.contains('mobile-sidebar-open')) {
      window.GM.ui?.setMobileSidebarOpen?.(false);
    }
  }

  function sendActiveDocumentToDisplay() {
    try {
      const btn = document.querySelector('[data-action="display-doc"], .doc-display-toggle, #displayDocButton');
      if (btn && !btn.classList.contains('active')) btn.click();
    } catch {}
  }

  function createSimpleGroup(title, open = true) {
    const group = document.createElement('details');
    group.className = 'search-group';
    group.open = open;
    const summary = document.createElement('summary');
    summary.textContent = title;
    const body = document.createElement('div');
    body.className = 'search-group-body';
    group.addEventListener('toggle', syncSearchCollapseButtonState);
    group.append(summary, body);
    return { group, body };
  }

  function appendQuickJumpButton(body, { title, meta = '', badge = '', snippet = '', onOpen, onDisplay = null }) {
    const item = document.createElement('button');
    item.type = 'button';
    item.className = 'btn search-result-item';
    const badgeHtml = badge ? `<span class="search-result-badge">${window.GM.utils.escapeHtml(badge)}</span>` : '';
    const snippetHtml = snippet ? `<div class="search-result-snippet">${snippet}</div>` : '';
    item.innerHTML = `<div class="search-result-title">${window.GM.utils.escapeHtml(title)}${badgeHtml}</div>${meta ? `<div class="search-result-meta">${window.GM.utils.escapeHtml(meta)}</div>` : ''}${snippetHtml}`;
    item.addEventListener('click', (event) => {
      if (event.shiftKey && typeof onDisplay === 'function') {
        onDisplay();
        return;
      }
      onOpen();
    });
    item._searchDisplayAction = onDisplay;
    body.appendChild(item);
    return item;
  }

  function renderEmptyQuickState() {
    const resultsEl = searchState.dom.resultsEl || ensureResultsContainer();
    if (!resultsEl) return;
    window.GM.ui?.clearSidebarInlineHighlight?.();
    resultsEl.hidden = false;
    resultsEl.replaceChildren();
    resultsEl.appendChild(buildPrefixChips(''));

    const recent = loadRecentItems();
    if (recent.length) {
      const { group, body } = createSimpleGroup(`Recent (${recent.length})`);
      recent.forEach((entry) => {
        appendQuickJumpButton(body, {
          title: entry.title,
          meta: entry.meta || entry.kind,
          onOpen: async () => {
            if (entry.kind === 'document' && entry.path) {
              await window.GM.sidebarData?.openDocument?.(entry.path);
              closeMobileSidebarIfNeeded();
            } else if (entry.kind === 'map' && entry.path) {
              await window.GM.map?.openSavedMap?.(entry.path);
              closeMobileSidebarIfNeeded();
            } else if (entry.kind === 'pdf' && entry.tab && entry.page) {
              window.GM.ui?.setWorkspaceMode?.('rulebooks', { skipViewerRestore: true });
              await window.GM.pdfviewer?.setTabAndPage?.(entry.tab, entry.page, { highlightText: entry.highlight || '' });
              closeMobileSidebarIfNeeded();
            } else if (entry.kind === 'reference' && entry.source) {
              window.GM.referenceIndex?.jumpToEntry?.({ label: entry.title, source: entry.source });
              closeMobileSidebarIfNeeded();
            }
          },
          onDisplay: entry.kind === 'document' && entry.path
            ? async () => {
                await window.GM.sidebarData?.openDocument?.(entry.path);
                sendActiveDocumentToDisplay();
              }
            : null,
        });
      });
      resultsEl.appendChild(group);
    }

    const actions = TOOL_ACTIONS.filter((a) => !a.gmOnly || !isPlayerLanSession()).slice(0, 8);
    const { group, body } = createSimpleGroup('Quick actions');
    actions.forEach((action) => {
      appendQuickJumpButton(body, {
        title: action.title,
        meta: action.meta,
        onOpen: () => {
          action.run();
          closeMobileSidebarIfNeeded();
        },
      });
    });
    resultsEl.appendChild(group);
    resultsEl.appendChild(buildKbdFooter());
    setActiveResultIndex(-1);
  }

  function renderResults(rawQuery, data, statusText = '') {
    const resultsEl = searchState.dom.resultsEl || ensureResultsContainer();
    if (!resultsEl) return;

    const { scope, term } = parseQueryPrefix(rawQuery);
    const query = term || rawQuery;
    const {
      directPage = null,
      referenceHits = [],
      documentHits = [],
      mapHits = [],
      clueHits = [],
      toolHits = [],
      sidebarHits = [],
      pdfHits = [],
    } = data || {};

    window.GM.ui?.clearSidebarInlineHighlight?.();
    resultsEl.hidden = !String(rawQuery || '').trim();
    resultsEl.replaceChildren();
    if (!String(rawQuery || '').trim()) return;

    resultsEl.appendChild(buildPrefixChips(scope));

    const header = document.createElement('div');
    header.className = 'search-results-header';

    const left = document.createElement('div');
    left.textContent = scope
      ? `${humanizeIndexType(scope)} results for “${term || 'all'}”`
      : `Search results for “${query}”`;

    const right = document.createElement('div');
    right.className = 'search-results-actions';

    const totalMatches = (directPage ? 1 : 0)
      + referenceHits.length
      + documentHits.length
      + mapHits.length
      + clueHits.length
      + toolHits.length
      + sidebarHits.length
      + pdfHits.length;

    const status = document.createElement('span');
    status.className = 'search-results-status';
    status.setAttribute('aria-live', 'polite');
    const isSearching = Boolean(statusText);
    status.classList.toggle('is-searching', isSearching);
    status.setAttribute('aria-busy', isSearching ? 'true' : 'false');
    if (isSearching) {
      status.innerHTML = `<span class="search-progress-spinner" aria-hidden="true"></span><span>${window.GM.utils.escapeHtml(statusText)}</span>`;
    } else {
      status.textContent = `${totalMatches} match${totalMatches === 1 ? '' : 'es'}`;
    }

    const orderSelect = document.createElement('select');
    orderSelect.className = 'search-result-order';
    orderSelect.setAttribute('aria-label', 'Search result order');
    orderSelect.title = 'Choose how search results are organized';
    orderSelect.innerHTML = '<option value="source">By source</option><option value="relevance">By relevance</option>';
    orderSelect.value = searchState.resultOrder;
    orderSelect.addEventListener('change', () => {
      searchState.resultOrder = orderSelect.value === 'relevance' ? 'relevance' : 'source';
      try { localStorage.setItem('gmSearchResultOrder', searchState.resultOrder); } catch {}
      renderResults(rawQuery, data, statusText);
    });

    const collapseButton = document.createElement('button');
    collapseButton.type = 'button';
    collapseButton.className = 'btn search-collapse-button';
    collapseButton.textContent = 'Collapse all';
    collapseButton.setAttribute('aria-pressed', 'false');
    collapseButton.addEventListener('click', () => {
      const anyOpen = Array.from(resultsEl.querySelectorAll('details.search-group')).some((group) => group.open);
      setAllSearchGroupsOpen(!anyOpen);
    });
    searchState.dom.collapseButtonEl = collapseButton;

    right.append(orderSelect, status, collapseButton);
    header.append(left, right);
    resultsEl.appendChild(header);

    const categories = [...new Set(referenceHits.map((hit) => hit.category))].sort();
    const books = [...new Set(referenceHits.map((hit) => String(hit.source || '').split('/')[0]).filter(Boolean))]
      .sort((a, b) => (getBookOrder(a) - getBookOrder(b)) || a.localeCompare(b));
    if (searchState.referenceTypeFilter && !categories.includes(searchState.referenceTypeFilter)) searchState.referenceTypeFilter = '';
    if (searchState.referenceBookFilter && !books.includes(searchState.referenceBookFilter)) searchState.referenceBookFilter = '';
    const filteredReferenceHits = referenceHits.filter((hit) => {
      const bookKey = String(hit.source || '').split('/')[0];
      return (!searchState.referenceTypeFilter || hit.category === searchState.referenceTypeFilter)
        && (!searchState.referenceBookFilter || bookKey === searchState.referenceBookFilter);
    });

    if (referenceHits.length) {
      const filters = document.createElement('div');
      filters.className = 'search-reference-filters search-reference-filters-global';
      const typeFilter = document.createElement('select');
      typeFilter.setAttribute('aria-label', 'Filter index results by type');
      typeFilter.innerHTML = '<option value="">All index types</option>';
      categories.forEach((category) => {
        const option = document.createElement('option');
        option.value = category;
        option.textContent = humanizeIndexType(category);
        typeFilter.appendChild(option);
      });
      typeFilter.value = searchState.referenceTypeFilter;
      const bookFilter = document.createElement('select');
      bookFilter.setAttribute('aria-label', 'Filter index results by book');
      bookFilter.innerHTML = '<option value="">All index books</option>';
      books.forEach((bookKey) => {
        const option = document.createElement('option');
        option.value = bookKey;
        option.textContent = window.BOOKS?.[bookKey]?.title || bookKey;
        bookFilter.appendChild(option);
      });
      bookFilter.value = searchState.referenceBookFilter;
      const count = document.createElement('span');
      count.className = 'search-reference-count';
      count.textContent = `${filteredReferenceHits.length} of ${referenceHits.length} index matches`;
      const clearFilters = document.createElement('button');
      clearFilters.type = 'button';
      clearFilters.className = 'btn search-reference-clear';
      clearFilters.textContent = 'Clear filters';
      clearFilters.hidden = !searchState.referenceTypeFilter && !searchState.referenceBookFilter;
      filters.append(typeFilter, bookFilter, count, clearFilters);
      resultsEl.appendChild(filters);
      typeFilter.addEventListener('change', () => {
        searchState.referenceTypeFilter = typeFilter.value;
        renderResults(rawQuery, data, statusText);
      });
      bookFilter.addEventListener('change', () => {
        searchState.referenceBookFilter = bookFilter.value;
        renderResults(rawQuery, data, statusText);
      });
      clearFilters.addEventListener('click', () => {
        searchState.referenceTypeFilter = '';
        searchState.referenceBookFilter = '';
        renderResults(rawQuery, data, statusText);
      });
    }

    if (directPage) {
      const { group, body } = createSimpleGroup('Jump to page');
      appendQuickJumpButton(body, {
        title: `Open ${directPage.bookTitle} · p. ${directPage.displayPage}`,
        meta: 'Direct page jump',
        badge: 'INSTANT',
        onOpen: async () => {
          recordRecentItem({
            key: `pdf:${directPage.tab}:${directPage.displayPage}`,
            kind: 'pdf',
            title: `${directPage.bookTitle} · p. ${directPage.displayPage}`,
            meta: 'Rulebook page',
            tab: directPage.tab,
            page: directPage.displayPage,
          });
          window.GM.ui?.setWorkspaceMode?.('rulebooks', { skipViewerRestore: true });
          await window.GM.pdfviewer?.setTabAndPage?.(directPage.tab, directPage.displayPage, {});
          closeMobileSidebarIfNeeded();
        },
      });
      resultsEl.appendChild(group);
    }

    const renderDocumentItem = (body, hit) => {
      appendQuickJumpButton(body, {
        title: hit.name,
        meta: `${hit.docType} · ${hit.path}`,
        onOpen: async () => {
          recordRecentItem({
            key: `doc:${hit.path}`,
            kind: 'document',
            title: hit.name,
            meta: hit.docType,
            path: hit.path,
          });
          await window.GM.sidebarData?.openDocument?.(hit.path);
          closeMobileSidebarIfNeeded();
        },
        onDisplay: async () => {
          recordRecentItem({
            key: `doc:${hit.path}`,
            kind: 'document',
            title: hit.name,
            meta: hit.docType,
            path: hit.path,
          });
          await window.GM.sidebarData?.openDocument?.(hit.path);
          sendActiveDocumentToDisplay();
        },
      });
    };

    const renderMapItem = (body, hit) => {
      appendQuickJumpButton(body, {
        title: hit.name,
        meta: hit.path,
        onOpen: async () => {
          recordRecentItem({
            key: `map:${hit.path}`,
            kind: 'map',
            title: hit.name,
            meta: 'Saved map',
            path: hit.path,
          });
          await window.GM.map?.openSavedMap?.(hit.path);
          closeMobileSidebarIfNeeded();
        },
      });
    };

    const renderClueItem = (body, hit) => {
      appendQuickJumpButton(body, {
        title: hit.name,
        meta: [hit.kind, hit.status].filter(Boolean).join(' · '),
        snippet: hit.snippet ? highlightedSnippet(hit.snippet, query) : '',
        onOpen: () => {
          openToolPanel('clues');
          const msg = { type: 'gm-open-clue-entry', id: hit.id };
          try { window.GM.tools?.sendMessage?.(msg); } catch {}
          try { document.getElementById('toolsFrame')?.contentWindow?.postMessage(msg, '*'); } catch {}
          closeMobileSidebarIfNeeded();
        },
      });
    };

    const renderToolItem = (body, hit) => {
      appendQuickJumpButton(body, {
        title: hit.action.title,
        meta: hit.action.meta,
        onOpen: () => {
          hit.action.run();
          closeMobileSidebarIfNeeded();
        },
      });
    };

    if (searchState.resultOrder === 'relevance') {
      const ranked = [
        ...filteredReferenceHits.map((hit) => ({ kind: 'reference', hit, score: hit.relevanceScore || 0 })),
        ...documentHits.map((hit) => ({ kind: 'document', hit, score: hit.relevanceScore || 0 })),
        ...mapHits.map((hit) => ({ kind: 'map', hit, score: hit.relevanceScore || 0 })),
        ...clueHits.map((hit) => ({ kind: 'clue', hit, score: hit.relevanceScore || 0 })),
        ...toolHits.map((hit) => ({ kind: 'tool-action', hit, score: hit.relevanceScore || 0 })),
        ...sidebarHits.map((hit) => ({ kind: 'sidebar', hit, score: hit.relevanceScore || 0 })),
        ...pdfHits.map((hit) => ({ kind: 'pdf', hit, score: hit.relevanceScore || 0 })),
      ].sort((a, b) => b.score - a.score
        || (a.kind === b.kind ? 0 : a.kind.localeCompare(b.kind))
        || String(a.hit.label || a.hit.name || a.hit.title || a.hit.action?.title || a.hit.bookTitle || '').localeCompare(String(b.hit.label || b.hit.name || b.hit.title || b.hit.action?.title || b.hit.bookTitle || '')));

      const { group, body } = createSimpleGroup(`Ranked by relevance (${ranked.length})`);
      ranked.forEach(({ kind, hit }) => {
        if (kind === 'reference') {
          appendReferenceHit(body, hit, query, true);
        } else if (kind === 'document') {
          renderDocumentItem(body, hit);
        } else if (kind === 'map') {
          renderMapItem(body, hit);
        } else if (kind === 'clue') {
          renderClueItem(body, hit);
        } else if (kind === 'tool-action') {
          renderToolItem(body, hit);
        } else if (kind === 'sidebar') {
          appendSidebarHit(body, hit, query);
        } else {
          appendPdfHit(body, hit, query);
        }
      });
      if (!ranked.length && !directPage) {
        const empty = document.createElement('div');
        empty.className = 'search-empty';
        empty.textContent = isSearching ? 'Searching…' : (referenceHits.length ? 'No index entries match these filters.' : 'No matches found.');
        body.appendChild(empty);
      }
      resultsEl.appendChild(group);
      resultsEl.appendChild(buildKbdFooter());
      syncSearchCollapseButtonState();
      return;
    }

    if (toolHits.length) {
      const { group, body } = createSimpleGroup(`Tools & actions (${toolHits.length})`);
      toolHits.forEach((hit) => renderToolItem(body, hit));
      resultsEl.appendChild(group);
    }

    if (documentHits.length) {
      const { group, body } = createSimpleGroup(`Documents & characters (${documentHits.length})`);
      documentHits.forEach((hit) => renderDocumentItem(body, hit));
      resultsEl.appendChild(group);
    }

    if (mapHits.length) {
      const { group, body } = createSimpleGroup(`Maps (${mapHits.length})`);
      mapHits.forEach((hit) => renderMapItem(body, hit));
      resultsEl.appendChild(group);
    }

    if (clueHits.length) {
      const { group, body } = createSimpleGroup(`Clues & NPCs (${clueHits.length})`);
      clueHits.forEach((hit) => renderClueItem(body, hit));
      resultsEl.appendChild(group);
    }

    if (referenceHits.length) {
      const { group, body } = createSimpleGroup(`Reference Index (${filteredReferenceHits.length})`);
      filteredReferenceHits.forEach((hit) => appendReferenceHit(body, hit, query, false));
      if (!filteredReferenceHits.length) {
        const empty = document.createElement('div');
        empty.className = 'search-empty';
        empty.textContent = 'No index entries match these filters.';
        body.appendChild(empty);
      }
      resultsEl.appendChild(group);
    }

    if (sidebarHits.length) {
      const { group, body } = createSimpleGroup(`Sidebar content (${sidebarHits.length})`);
      sidebarHits.forEach((hit) => appendSidebarHit(body, hit, query));
      resultsEl.appendChild(group);
    }

    const groupedPdfHits = new Map();
    pdfHits.forEach((hit) => {
      if (!groupedPdfHits.has(hit.tab)) groupedPdfHits.set(hit.tab, []);
      groupedPdfHits.get(hit.tab).push(hit);
    });

    Object.keys(getBooks())
      .sort((a, b) => getBookOrder(a) - getBookOrder(b))
      .forEach((tab) => {
        const hits = groupedPdfHits.get(tab);
        if (!hits || !hits.length) return;
        const book = getBooks()[tab];
        const { group, body } = createSimpleGroup(`${book.title} (${hits.length})`);
        hits.forEach((hit) => appendPdfHit(body, hit, query));
        resultsEl.appendChild(group);
      });

    syncSearchCollapseButtonState();

    if (!totalMatches) {
      const empty = document.createElement('div');
      empty.className = 'search-empty';
      empty.textContent = isSearching ? 'Searching…' : 'No matches found.';
      resultsEl.appendChild(empty);
    }
    resultsEl.appendChild(buildKbdFooter());
  }

  function appendReferenceHit(body, hit, query, showReason) {
    const sourceParts = String(hit.source || '').split('/');
    const bookKey = sourceParts[0] || '';
    const page = (sourceParts[1] || '').split('?')[0] || '—';
    const meta = showReason
      ? `${hit.matchReason || `${hit.matchField} match`} · ${humanizeIndexType(hit.category)} · ${window.BOOKS?.[bookKey]?.title || bookKey || 'Book'} · p. ${page}`
      : `${humanizeIndexType(hit.category)} · ${window.BOOKS?.[bookKey]?.title || bookKey || 'Book'} · p. ${page}`;
    const item = document.createElement('div');
    item.className = 'search-result-item search-reference-result';
    item.innerHTML = `
      <button type="button" class="btn search-result-main" data-search-hit="reference">
        <div class="search-result-title">${window.GM.utils.escapeHtml(hit.label)}</div>
        <div class="search-result-meta">${window.GM.utils.escapeHtml(meta)}</div>
        ${hit.snippet ? `<div class="search-result-snippet">${highlightedSnippet(hit.snippet, hit.snippetMatch || query)}</div>` : ''}
      </button>
      <div class="search-result-actions">
        <button type="button" class="btn" data-reference-action="edit">Edit</button>
        ${showReason ? '' : '<button type="button" class="btn" data-reference-action="pdf">Open in Book</button>'}
      </div>
    `;
    const openRef = () => {
      recordRecentItem({
        key: `ref:${hit.source || hit.label}`,
        kind: 'reference',
        title: hit.label,
        meta: `${humanizeIndexType(hit.category)} · ${window.BOOKS?.[bookKey]?.title || bookKey} p. ${page}`,
        source: hit.source,
      });
      window.GM.referenceIndex?.jumpToEntry?.(hit.entry);
      closeMobileSidebarIfNeeded();
    };
    item.querySelector('[data-search-hit="reference"]')?.addEventListener('click', openRef);
    configureReferenceEditButton(item.querySelector('[data-reference-action="edit"]'), hit.entry);
    item.querySelector('[data-reference-action="pdf"]')?.addEventListener('click', openRef);
    body.appendChild(item);
  }

  function appendSidebarHit(body, hit, query) {
    const item = document.createElement('button');
    item.type = 'button';
    item.className = 'btn search-result-item';
    item.dataset.searchHit = hit.type || 'sidebar';
    item.dataset.highlight = hit.highlight || query;
    item.dataset.sectionKey = hit.sectionKey || '';
    item.dataset.sectionTab = hit.sectionTab || 'rules';
    item.dataset.blockKey = hit.blockKey || '';
    item.innerHTML = `<div class="search-result-title">${window.GM.utils.escapeHtml(hit.title || hit.blockTitle || 'Sidebar')}</div>
      <div class="search-result-meta">${window.GM.utils.escapeHtml(hit.sectionTitle || '')}</div>
      <div class="search-result-snippet">${highlightedSnippet(hit.snippet || '', query)}</div>`;
    body.appendChild(item);
  }

  function appendPdfHit(body, hit, query) {
    const item = document.createElement('button');
    item.type = 'button';
    item.className = 'btn search-result-item';
    item.dataset.tab = hit.tab;
    item.dataset.page = String(hit.displayPage);
    item.dataset.highlight = hit.query || query;
    item.innerHTML = `<div class="search-result-title">${window.GM.utils.escapeHtml(hit.bookTitle)} · p. ${window.GM.utils.escapeHtml(hit.displayPage)}</div>
      <div class="search-result-meta">${window.GM.utils.escapeHtml(hit.matchReason || hit.pageLabel || '')}</div>
      <div class="search-result-snippet">${highlightedSnippet(hit.snippet || '', query)}</div>`;
    body.appendChild(item);
  }

  async function performSearch(rawQuery) {
    const q = String(rawQuery || '').trim();
    if (!q) {
      renderEmptyQuickState();
      return;
    }

    const { scope, term } = parseQueryPrefix(q);
    if (!scope && q.length < 2) {
      clearResults();
      return;
    }

    const token = ++searchState.searchToken;
    await ensureCatalogCache();
    if (token !== searchState.searchToken) return;

    const want = (category) => !scope || scope === category;
    const directPage = want('rules') ? parseDirectBookPageJump(term) : null;
    const referenceHits = want('rules') ? searchReferenceIndex(term) : [];
    const documentHits = want('notes') ? searchDocumentsCatalog(term) : [];
    const mapHits = want('maps') ? searchMapsCatalog(term) : [];
    const clueHits = want('clues') ? searchCluesCatalog(term) : [];
    const toolHits = want('tools') ? searchToolActions(term) : [];
    const sidebarHits = want('notes') ? searchSidebar(term) : [];

    const fastData = {
      directPage,
      referenceHits,
      documentHits,
      mapHits,
      clueHits,
      toolHits,
      sidebarHits,
      pdfHits: [],
    };

    const shouldSearchPdfs = want('rules') && term.length >= 2;
    renderResults(q, fastData, shouldSearchPdfs ? 'Searching PDFs…' : '');
    if (getNavigableResultEls().length) setActiveResultIndex(0);

    if (!shouldSearchPdfs) return;

    let pdfHits = [];
    try {
      pdfHits = await searchBooks(term);
    } catch (err) {
      console.error(err);
      pdfHits = [];
    }
    if (token !== searchState.searchToken) return;

    addReferencePageContext(referenceHits, term);
    const prevActive = searchState.activeResultIndex;
    renderResults(q, { ...fastData, pdfHits }, '');
    if (prevActive >= 0) setActiveResultIndex(prevActive);
    else if (getNavigableResultEls().length) setActiveResultIndex(0);
  }

  function bindGlobalShortcuts() {
    if (searchState.globalShortcutsBound) return;
    searchState.globalShortcutsBound = true;

    window.addEventListener('keydown', (event) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        focusSearch();
      }
    });

    window.addEventListener('message', (event) => {
      if (event.origin && event.origin !== window.location.origin) return;
      if (event.data?.type === 'gm-focus-search') {
        focusSearch();
      }
    });
  }

  function setupSearch({ sidebarContentEl, searchInputEl, searchHiddenBooksEl, clearButtonEl }) {
    searchState.dom.sidebarContentEl = sidebarContentEl || searchState.dom.sidebarContentEl;
    searchState.dom.searchInputEl = searchInputEl || searchState.dom.searchInputEl;
    searchState.dom.searchHiddenBooksEl = searchHiddenBooksEl || searchState.dom.searchHiddenBooksEl;
    searchState.dom.clearButtonEl = clearButtonEl || searchState.dom.clearButtonEl;

    if (!searchState.dom.sidebarContentEl) return;
    ensureResultsContainer();
    bindGlobalShortcuts();

    const input = searchState.dom.searchInputEl;
    const clear = searchState.dom.clearButtonEl;

    if (input && input.dataset.searchBound !== 'true') {
      input.title = 'Search rules, notes, maps, clues, tools… (⌘K / Ctrl+K)';
      const handler = window.GM.utils.debounce(async () => {
        const q = String(input.value || '').trim();
        const { scope } = parseQueryPrefix(q);
        if (scope || q.length >= 2) {
          activateSearchTab();
          await performSearch(input.value);
          return;
        }
        if (!q) {
          renderEmptyQuickState();
          return;
        }
        clearResults();
      }, 150);

      input.addEventListener('input', handler);
      input.addEventListener('keydown', async (event) => {
        if (event.key === 'ArrowDown') {
          event.preventDefault();
          activateSearchTab();
          if (getNavigableResultEls().length) setActiveResultIndex(searchState.activeResultIndex + 1);
          return;
        }
        if (event.key === 'ArrowUp') {
          event.preventDefault();
          activateSearchTab();
          if (getNavigableResultEls().length) setActiveResultIndex(searchState.activeResultIndex - 1);
          return;
        }
        if (event.key === 'Enter') {
          event.preventDefault();
          activateSearchTab();
          const items = getNavigableResultEls();
          const active = searchState.activeResultIndex >= 0 ? items[searchState.activeResultIndex] : null;
          if (active) {
            if (event.shiftKey && typeof active._searchDisplayAction === 'function') {
              active._searchDisplayAction();
            } else {
              active.click();
            }
            return;
          }
          const q = String(input.value || '').trim();
          if (q) await performSearch(q);
          else renderEmptyQuickState();
          return;
        }
        if (event.key === 'Escape') {
          input.value = '';
          searchState.searchToken += 1;
          clearResults();
          restorePreviousSidebarTab();
          input.blur();
        }
      });
      input.dataset.searchBound = 'true';
    }

    if (searchState.dom.searchHiddenBooksEl) {
      searchState.dom.searchHiddenBooksEl.checked = getSearchIncludeHiddenBooks();
      if (searchState.dom.searchHiddenBooksEl.dataset.searchBound !== 'true') {
        searchState.dom.searchHiddenBooksEl.addEventListener('change', async () => {
          setSearchIncludeHiddenBooks(searchState.dom.searchHiddenBooksEl.checked);
          if (input && String(input.value || '').trim()) {
            await performSearch(input.value);
          }
        });
        searchState.dom.searchHiddenBooksEl.dataset.searchBound = 'true';
      }
    }

    if (clear && clear.dataset.searchBound !== 'true') {
      clear.addEventListener('click', () => {
        if (input) input.value = '';
        searchState.searchToken += 1;
        clearResults();
        restorePreviousSidebarTab();
        if (input) input.focus();
      });
      clear.dataset.searchBound = 'true';
    }

    if (searchState.dom.sidebarContentEl.dataset.searchResultBound !== 'true') {
      searchState.dom.sidebarContentEl.addEventListener('click', async (event) => {
        const result = event.target.closest('.search-result-item');
        if (!result || !searchState.dom.sidebarContentEl.contains(result)) return;

        const hitType = result.dataset.searchHit;
        if (hitType === 'reference') return;
        if (hitType === 'sidebar' || hitType === 'sidebar-notes') {
          await revealSidebarHit(result);
          return;
        }

        const tab = result.dataset.tab;
        const page = Number(result.dataset.page);
        if (!tab || !Number.isFinite(page) || page < 1) return;
        const highlightText = result.dataset.highlight || '';

        recordRecentItem({
          key: `pdf:${tab}:${page}:${highlightText}`,
          kind: 'pdf',
          title: `${getBooks()[tab]?.title || tab} · p. ${page}`,
          meta: highlightText ? `Match: ${highlightText}` : 'Rulebook page',
          tab,
          page,
          highlight: highlightText,
        });

        window.GM.ui?.setWorkspaceMode?.('rulebooks', { skipViewerRestore: true });
        await window.GM.pdfviewer?.setTabAndPage?.(tab, page, { highlightText });
        closeMobileSidebarIfNeeded();
      });
      searchState.dom.sidebarContentEl.dataset.searchResultBound = 'true';
    }
  }

  function init() {
    buildSidebarIndex();
    bindGlobalShortcuts();
    if (!searchState.referenceEditStatusBound) {
      window.addEventListener('gm-data-connection-changed', () => {
        invalidateCatalogCache();
        document.querySelectorAll('.search-reference-result [data-reference-action="edit"]')
          .forEach(syncReferenceEditButton);
      });
      searchState.referenceEditStatusBound = true;
    }
  }

  function getCachedPageText(tab, displayPage) {
    const idx = searchState.indexes.get(tab);
    if (!idx || !Array.isArray(idx.pages)) return '';
    const targetDisplay = Number(displayPage) || 0;
    if (!targetDisplay) return '';
    const found = idx.pages.find((p) => Number(p.displayPage) === targetDisplay);
    return found ? String(found.text || '') : '';
  }

  async function getPageText(tab, displayPage) {
    const cached = getCachedPageText(tab, displayPage);
    if (cached) return cached;

    const books = getBooks();
    const book = books[tab];
    if (!book) return '';

    const pdfPageNum = Math.max(1, Number(window.GM.pdfviewer?.toPdfPage?.(book, Number(displayPage) || 1) || displayPage) || 1);
    const pdfjsLib = await loadPdfJsModule();
    const fileUrl = new URL(book.file, document.baseURI).href;
    const isSafari = /^((?!chrome|android).)*safari/i.test(navigator.userAgent || '');
    const documentOptions = isSafari
      ? { url: fileUrl, disableStream: true, disableRange: true, disableAutoFetch: true }
      : { url: fileUrl };

    const loadingTask = pdfjsLib.getDocument(documentOptions);
    try {
      const doc = await loadingTask.promise;
      if (pdfPageNum > doc.numPages) return '';
      const page = await doc.getPage(pdfPageNum);
      try {
        if (isSafari && typeof page.streamTextContent === 'function') {
          const reader = page.streamTextContent().getReader();
          const chunks = [];
          try {
            while (true) {
              const { value, done } = await reader.read();
              if (done) break;
              if (value) chunks.push(value);
            }
          } finally {
            reader.releaseLock();
          }
          return chunks.flatMap((c) => c.items || []).map((i) => i.str || '').join(' ').replace(/\s+/g, ' ').trim();
        }
        const textContent = await page.getTextContent();
        return (textContent.items || []).map((i) => i.str || '').join(' ').replace(/\s+/g, ' ').trim();
      } finally {
        page.cleanup();
      }
    } finally {
      await loadingTask.destroy().catch(() => {});
    }
  }

  async function searchLinkCatalog(rawQuery, { limitPerGroup = 6 } = {}) {
    await ensureCatalogCache().catch(() => {});
    const query = String(rawQuery || '').trim();
    const out = [];

    const directJump = parseDirectBookPageJump(query);
    if (directJump) {
      out.push({
        kind: 'rule',
        badge: 'Page',
        title: `${directJump.bookTitle} p.${directJump.displayPage}`,
        meta: 'Direct page jump',
        insertText: `[${directJump.bookTitle} p.${directJump.displayPage}](jump:${directJump.bookKey}/${directJump.displayPage})`,
      });
    }

    if (query.length >= 2) {
      searchReferenceIndex(query).slice(0, limitPerGroup).forEach((hit) => {
        const bookTitle = window.BOOKS?.[hit.bookKey]?.title || hit.bookKey;
        const pageMeta = Number.isFinite(hit.displayPage) && hit.displayPage < 999999 ? ` p.${hit.displayPage}` : '';
        const source = String(hit.source || '').replace(/^\/+/, '');
        if (!source) return;
        out.push({
          kind: 'rule',
          badge: humanizeIndexType(hit.category),
          title: hit.label,
          meta: `${bookTitle}${pageMeta}`,
          insertText: `[${hit.label}](jump:${source})`,
        });
      });
    }

    const docHits = query
      ? searchDocumentsCatalog(query)
      : (searchState.catalogCache.documents || []).map((doc) => ({
          path: String(doc?.path || '').trim(),
          name: String(doc?.name || '').trim() || String(doc?.path || '').split('/').pop().replace(/\.md$/i, ''),
          docType: humanizeIndexType(doc?.type || 'note'),
        })).filter((doc) => doc.path);
    docHits.slice(0, limitPerGroup).forEach((hit) => {
      out.push({
        kind: 'doc',
        badge: hit.docType || 'Note',
        title: hit.name,
        meta: hit.path,
        insertText: `[[note:${hit.path}|${hit.name}]]`,
      });
    });

    searchCluesCatalog(query).slice(0, limitPerGroup).forEach((hit) => {
      out.push({
        kind: 'clue',
        badge: hit.kind || 'Clue',
        title: hit.name,
        meta: hit.status || hit.snippet || 'Clues & NPCs',
        insertText: `[[clue:${hit.id}|${hit.name}]]`,
      });
    });

    return out;
  }

  window.GM.search = {
    init,
    setupSearch,
    focusSearch,
    getSearchIncludeHiddenBooks,
    setSearchIncludeHiddenBooks,
    preloadSearchIndexes,
    searchBooks,
    performSearch,
    searchLinkCatalog,
    clearResults,
    getCachedPageText,
    getPageText,
    refreshIndex: buildSidebarIndex,
    invalidateCatalogCache,
  };

  if (window.GM.pdfviewer) {
    window.GM.pdfviewer.preloadSearchIndexes = preloadSearchIndexes;
    window.GM.pdfviewer.searchBooks = searchBooks;
  }
})();
