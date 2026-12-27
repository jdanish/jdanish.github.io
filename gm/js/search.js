/* search.js
   Global search over sidebar notes and PDF text.
   Search results are rendered at the top of the sidebar.
*/

(function () {
  window.GM = window.GM || {};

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
    resultOrder: (() => {
      try { return localStorage.getItem('gmSearchResultOrder') === 'relevance' ? 'relevance' : 'source'; }
      catch { return 'source'; }
    })(),
  };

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

  function nextFrame() {
    return new Promise((resolve) => window.requestAnimationFrame(() => resolve()));
  }

  async function revealSidebarHit(result) {
    const targetTab = result.dataset.sectionTab || 'rules';
    window.GM.ui?.setSidebarTab?.(targetTab);
    if (targetTab === 'current') {
      window.GM.ui?.setCurrentSubTabBySectionKey?.(result.dataset.sectionKey);
    }

    // Wait longer for the panel to render, then try both the block and section keys.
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
    // Resolve PDF.js from the app document's own origin. Resolving from the
    // script URL can point a module worker at a www/apex alias and fail CORS.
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

  function stripHtml(value) {
    const wrapper = document.createElement('div');
    wrapper.innerHTML = String(value || '');
    return (wrapper.textContent || wrapper.innerText || '').replace(/\s+/g, ' ').trim();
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
    const index = window.GM.referenceIndex?.getIndex?.() || {};
    const results = [];
    Object.entries(index).forEach(([category, bucket]) => {
      Object.entries(bucket || {}).forEach(([key, entry]) => {
        const aliases = Array.isArray(entry?.aliases) ? entry.aliases : [];
        const source = String(entry?.source || '');
        const bookKey = source.split('/')[0];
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
    results.sort((a, b) => a.score - b.score || a.category.localeCompare(b.category) || a.label.localeCompare(b.label));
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
      } catch { /* malformed source query */ }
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

    // Safari can fail inside PDF.js text extraction when the streaming/range
    // transport path uses ReadableStream. Use the simpler full-file transport
    // for Safari only; Chrome/desktop behavior remains unchanged.
    const isSafari = /^((?!chrome|android).)*safari/i.test(navigator.userAgent || '');
    const documentOptions = isSafari
      ? {
          url: fileUrl,
          disableStream: true,
          disableRange: true,
          disableAutoFetch: true,
        }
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
            // Safari exposes PDF.js text extraction as a stream on some builds.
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

            text = chunks
              .flatMap((chunk) => chunk.items || [])
              .map((item) => item.str || '')
              .join(' ')
              .replace(/\s+/g, ' ')
              .trim();
          } else {
            const textContent = await page.getTextContent();
            text = (textContent.items || [])
              .map((item) => item.str || '')
              .join(' ')
              .replace(/\s+/g, ' ')
              .trim();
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
      // Keep only extracted text in the search index; release PDF parsing and
      // transport state before the next book is indexed.
      await loadingTask.destroy().catch(() => {});
    }

    const index = { tab, book, pages };
    searchState.indexes.set(tab, index);
    return index;
  }

  async function preloadSearchIndexes() {
    if (searchState.indexingPromise) {
      return searchState.indexingPromise;
    }

    searchState.indexingPromise = (async () => {
      const tabs = Object.keys(getBooks()).filter(
        (tab) => window.GM.ui?.isBookVisible?.(tab) !== false,
      );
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

  function clearResults() {
    window.GM.ui?.clearSidebarInlineHighlight?.();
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

  function renderResults(query, referenceHits, sidebarHits, pdfHits, statusText = '') {
    const resultsEl = searchState.dom.resultsEl || ensureResultsContainer();
    if (!resultsEl) return;

    window.GM.ui?.clearSidebarInlineHighlight?.();
    resultsEl.hidden = !query;
    resultsEl.replaceChildren();

    if (!query) return;

    const header = document.createElement('div');
    header.className = 'search-results-header';

    const left = document.createElement('div');
    left.textContent = `Search results for “${query}”`;

    const right = document.createElement('div');
    right.className = 'search-results-actions';

    const status = document.createElement('span');
    status.className = 'search-results-status';
    status.setAttribute('aria-live', 'polite');
    const isSearching = Boolean(statusText);
    status.classList.toggle('is-searching', isSearching);
    status.setAttribute('aria-busy', isSearching ? 'true' : 'false');
    if (isSearching) {
      status.innerHTML = '<span class="search-progress-spinner" aria-hidden="true"></span><span>Searching…</span>';
    } else {
      status.textContent = `${referenceHits.length + sidebarHits.length + pdfHits.length} matches`;
    }

    const orderSelect = document.createElement('select');
    orderSelect.className = 'search-result-order';
    orderSelect.setAttribute('aria-label', 'Search result order');
    orderSelect.title = 'Choose how search results are organized';
    orderSelect.innerHTML = '<option value="source">By source</option><option value="relevance">By relevance</option>';
    orderSelect.value = searchState.resultOrder;
    orderSelect.addEventListener('change', () => {
      searchState.resultOrder = orderSelect.value === 'relevance' ? 'relevance' : 'source';
      try { localStorage.setItem('gmSearchResultOrder', searchState.resultOrder); } catch { /* ignore storage failures */ }
      renderResults(query, referenceHits, sidebarHits, pdfHits, statusText);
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

    right.append(orderSelect, status);
    right.appendChild(collapseButton);

    header.appendChild(left);
    header.appendChild(right);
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
        renderResults(query, referenceHits, sidebarHits, pdfHits, statusText);
      });
      bookFilter.addEventListener('change', () => {
        searchState.referenceBookFilter = bookFilter.value;
        renderResults(query, referenceHits, sidebarHits, pdfHits, statusText);
      });
      clearFilters.addEventListener('click', () => {
        searchState.referenceTypeFilter = '';
        searchState.referenceBookFilter = '';
        renderResults(query, referenceHits, sidebarHits, pdfHits, statusText);
      });
    }

    if (searchState.resultOrder === 'relevance') {
      const ranked = [
        ...filteredReferenceHits.map((hit) => ({ kind: 'reference', hit, score: hit.relevanceScore || 0 })),
        ...sidebarHits.map((hit) => ({ kind: 'sidebar', hit, score: hit.relevanceScore || 0 })),
        ...pdfHits.map((hit) => ({ kind: 'pdf', hit, score: hit.relevanceScore || 0 })),
      ].sort((a, b) => b.score - a.score
        || (a.kind === b.kind ? 0 : a.kind.localeCompare(b.kind))
        || String(a.hit.label || a.hit.title || a.hit.bookTitle || '').localeCompare(String(b.hit.label || b.hit.title || b.hit.bookTitle || '')));
      const group = document.createElement('details');
      group.className = 'search-group search-relevance-group';
      group.open = true;
      const summary = document.createElement('summary');
      summary.textContent = `Ranked by relevance (${ranked.length})`;
      group.appendChild(summary);
      const body = document.createElement('div');
      body.className = 'search-group-body';

      ranked.forEach(({ kind, hit }) => {
        if (kind === 'reference') {
          const sourceParts = String(hit.source || '').split('/');
          const bookKey = sourceParts[0] || '';
          const page = (sourceParts[1] || '').split('?')[0] || '—';
          const item = document.createElement('div');
          item.className = 'search-result-item search-reference-result';
          item.innerHTML = `
            <button type="button" class="btn search-result-main" data-search-hit="reference">
              <div class="search-result-title">${window.GM.utils.escapeHtml(hit.label)}</div>
              <div class="search-result-meta">${window.GM.utils.escapeHtml(hit.matchReason || (hit.matchField + ' match'))} · ${window.GM.utils.escapeHtml(humanizeIndexType(hit.category))} · ${window.GM.utils.escapeHtml(window.BOOKS?.[bookKey]?.title || bookKey || 'Book')} · p. ${window.GM.utils.escapeHtml(page)}</div>
              ${hit.snippet ? `<div class="search-result-snippet">${highlightedSnippet(hit.snippet, hit.snippetMatch || query)}</div>` : ''}
            </button>
            <div class="search-result-actions"><button type="button" class="btn" data-reference-action="edit">Edit</button></div>
          `;
          item.querySelector('[data-search-hit="reference"]')?.addEventListener('click', () => window.GM.referenceIndex?.jumpToEntry?.(hit.entry));
          configureReferenceEditButton(item.querySelector('[data-reference-action="edit"]'), hit.entry);
          body.appendChild(item);
          return;
        }

        const item = document.createElement('button');
        item.type = 'button';
        item.className = 'btn search-result-item';
        if (kind === 'sidebar') {
          item.dataset.searchHit = hit.type || 'sidebar';
          item.dataset.highlight = hit.highlight || query;
          item.dataset.sectionKey = hit.sectionKey || '';
          item.dataset.sectionTab = hit.sectionTab || 'rules';
          item.dataset.blockKey = hit.blockKey || '';
          item.innerHTML = `<div class="search-result-title">${window.GM.utils.escapeHtml(hit.title || hit.blockTitle || 'Sidebar')}</div>
            <div class="search-result-meta">${window.GM.utils.escapeHtml(hit.matchReason || hit.matchField || 'Sidebar')} · ${window.GM.utils.escapeHtml(hit.sectionTitle || '')}</div>
            <div class="search-result-snippet">${highlightedSnippet(hit.snippet || '', query)}</div>`;
        } else {
          item.dataset.tab = hit.tab;
          item.dataset.page = String(hit.displayPage);
          item.dataset.highlight = hit.query || query;
          item.innerHTML = `<div class="search-result-title">${window.GM.utils.escapeHtml(hit.bookTitle)} · p. ${window.GM.utils.escapeHtml(hit.displayPage)}</div>
            <div class="search-result-meta">${window.GM.utils.escapeHtml(hit.matchReason || hit.matchField || 'PDF text')}</div>
            <div class="search-result-snippet">${highlightedSnippet(hit.snippet || '', query)}</div>`;
        }
        body.appendChild(item);
      });

      if (!ranked.length) {
        const empty = document.createElement('div');
        empty.className = 'search-empty';
        empty.textContent = referenceHits.length ? 'No index entries match these filters.' : 'No matches found.';
        body.appendChild(empty);
      }
      group.addEventListener('toggle', syncSearchCollapseButtonState);
      group.appendChild(body);
      resultsEl.appendChild(group);
      syncSearchCollapseButtonState();
      return;
    }

    if (referenceHits.length) {
      const group = document.createElement('details');
      group.className = 'search-group';
      group.open = true;
      const summary = document.createElement('summary');
      summary.textContent = `Reference Index (${filteredReferenceHits.length})`;
      group.appendChild(summary);
      const body = document.createElement('div');
      body.className = 'search-group-body';
      filteredReferenceHits.forEach((hit) => {
        const item = document.createElement('div');
        item.className = 'search-result-item search-reference-result';
        item.innerHTML = `
          <button type="button" class="btn search-result-main" data-search-hit="reference">
            <div class="search-result-title">${window.GM.utils.escapeHtml(hit.label)}</div>
            <div class="search-result-meta">${window.GM.utils.escapeHtml(humanizeIndexType(hit.category))} · ${window.GM.utils.escapeHtml((window.BOOKS?.[String(hit.source || '').split('/')[0]]?.title) || String(hit.source || '').split('/')[0] || 'Book')} · p. ${window.GM.utils.escapeHtml(String((String(hit.source || '').split('/')[1] || '').split('?')[0] || '—'))}</div>
            ${hit.snippet ? `<div class="search-result-snippet">${highlightedSnippet(hit.snippet, hit.snippetMatch || query)}</div>` : ''}
          </button>
          <div class="search-result-actions">
            <button type="button" class="btn" data-reference-action="edit">Edit</button>
            <button type="button" class="btn" data-reference-action="pdf">Open in Book</button>
          </div>
        `;
        item.querySelector('[data-search-hit="reference"]')?.addEventListener('click', () => window.GM.referenceIndex?.jumpToEntry?.(hit.entry));
        configureReferenceEditButton(item.querySelector('[data-reference-action="edit"]'), hit.entry);
        item.querySelector('[data-reference-action="pdf"]')?.addEventListener('click', () => window.GM.referenceIndex?.jumpToEntry?.(hit.entry));
        body.appendChild(item);
      });
      if (!filteredReferenceHits.length) {
        const empty = document.createElement('div');
        empty.className = 'search-empty';
        empty.textContent = 'No index entries match these filters.';
        body.appendChild(empty);
      }
      group.addEventListener('toggle', syncSearchCollapseButtonState);
      group.appendChild(body);
      resultsEl.appendChild(group);
    }

    if (sidebarHits.length) {
      const group = document.createElement('details');
      group.className = 'search-group';
      group.open = true;

      const summary = document.createElement('summary');
      summary.textContent = `Sidebar content (${sidebarHits.length})`;
      group.appendChild(summary);

      const body = document.createElement('div');
      body.className = 'search-group-body';

      sidebarHits.forEach((hit) => {
        const item = document.createElement('button');
        item.type = 'button';
        item.className = 'btn search-result-item';
        item.dataset.searchHit = hit.type || 'sidebar';
        item.dataset.highlight = hit.highlight || query;
        item.dataset.sectionKey = hit.sectionKey;
        item.dataset.sectionTab = hit.sectionTab || 'rules';
        item.dataset.blockKey = hit.blockKey;

        item.innerHTML = `
          <div class="search-result-title">${window.GM.utils.escapeHtml(hit.title)}</div>
          <div class="search-result-meta">${window.GM.utils.escapeHtml(hit.sectionTitle || '')}</div>
          <div class="search-result-snippet">${highlightedSnippet(hit.snippet || '', query)}</div>
        `;

        body.appendChild(item);
      });

      group.addEventListener('toggle', syncSearchCollapseButtonState);
      group.appendChild(body);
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
        const group = document.createElement('details');
        group.className = 'search-group';
        group.open = true;

        const summary = document.createElement('summary');
        summary.textContent = `${book.title} (${hits.length})`;
        group.appendChild(summary);

        const body = document.createElement('div');
        body.className = 'search-group-body';

        hits.forEach((hit) => {
          const item = document.createElement('button');
          item.type = 'button';
          item.className = 'btn search-result-item';
          item.dataset.tab = tab;
          item.dataset.page = String(hit.displayPage);
          item.dataset.highlight = hit.query || query;

          item.innerHTML = `
            <div class="search-result-title">${window.GM.utils.escapeHtml(book.title)} · p. ${window.GM.utils.escapeHtml(hit.displayPage)}</div>
            <div class="search-result-meta">${window.GM.utils.escapeHtml(hit.pageLabel || '')}</div>
            <div class="search-result-snippet">${highlightedSnippet(hit.snippet || '', query)}</div>
          `;

          body.appendChild(item);
        });

        group.addEventListener('toggle', syncSearchCollapseButtonState);
        group.appendChild(body);
        resultsEl.appendChild(group);
      });

    syncSearchCollapseButtonState();

    if (!referenceHits.length && !sidebarHits.length && !pdfHits.length) {
      const empty = document.createElement('div');
      empty.className = 'search-empty';
      empty.textContent = 'No matches found.';
      resultsEl.appendChild(empty);
    }
  }

  async function performSearch(query) {
    const q = String(query || '').trim();
    if (q.length < 2) {
      clearResults();
      return;
    }

    renderResults(q, [], [], [], 'Searching reference index and PDFs…');

    const referenceHits = searchReferenceIndex(q);
    const sidebarHits = searchSidebar(q);
    let pdfHits = [];

    try {
      pdfHits = await searchBooks(q);
    } catch (err) {
      console.error(err);
      pdfHits = [];
    }

    addReferencePageContext(referenceHits, q);

    renderResults(q, referenceHits, sidebarHits, pdfHits);
  }

  function setupSearch({ sidebarContentEl, searchInputEl, searchHiddenBooksEl, clearButtonEl }) {
    searchState.dom.sidebarContentEl = sidebarContentEl || searchState.dom.sidebarContentEl;
    searchState.dom.searchInputEl = searchInputEl || searchState.dom.searchInputEl;
    searchState.dom.searchHiddenBooksEl = searchHiddenBooksEl || searchState.dom.searchHiddenBooksEl;
    searchState.dom.clearButtonEl = clearButtonEl || searchState.dom.clearButtonEl;

    if (!searchState.dom.sidebarContentEl) return;
    ensureResultsContainer();

    const input = searchState.dom.searchInputEl;
    const clear = searchState.dom.clearButtonEl;

    if (input && input.dataset.searchBound !== 'true') {
      const handler = window.GM.utils.debounce(async () => {
        const q = String(input.value || '').trim();
        if (q.length >= 2) {
          await performSearch(input.value);
          return;
        }

        clearResults();
        restorePreviousSidebarTab();
      }, 180);

      input.addEventListener('input', handler);
      input.addEventListener('keydown', async (event) => {
        if (event.key === 'Enter') {
          event.preventDefault();
          activateSearchTab();
          const q = String(input.value || '').trim();
          if (q.length >= 2) {
            await performSearch(q);
          } else {
            clearResults();
          }
          return;
        }
        if (event.key === 'Escape') {
          input.value = '';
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
          if (input && String(input.value || '').trim().length >= 2) {
            await performSearch(input.value);
          }
        });
        searchState.dom.searchHiddenBooksEl.dataset.searchBound = 'true';
      }
    }

    if (clear && clear.dataset.searchBound !== 'true') {
      clear.addEventListener('click', () => {
        if (input) input.value = '';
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
        const page = Number(result.dataset.page) || 1;
        const highlightText = result.dataset.highlight || '';

        // On mobile, close the search/sidebar only after the PDF navigation has
        // completed. Closing it first can interrupt the viewer transition.
        window.GM.ui?.setWorkspaceMode?.('rulebooks', { skipViewerRestore: true });
        await window.GM.pdfviewer?.setTabAndPage?.(tab, page, { highlightText });

        if (window.GM.ui?.isMobileSidebarViewport?.()
            && document.querySelector('.app')?.classList.contains('mobile-sidebar-open')) {
          window.GM.ui?.setMobileSidebarOpen?.(false);
        }
      });
      searchState.dom.sidebarContentEl.dataset.searchResultBound = 'true';
    }
  }

  function init() {
    buildSidebarIndex();
    if (!searchState.referenceEditStatusBound) {
      window.addEventListener('gm-data-connection-changed', () => {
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

  window.GM.search = {
    init,
    setupSearch,
    getSearchIncludeHiddenBooks,
    setSearchIncludeHiddenBooks,
    preloadSearchIndexes,
    searchBooks,
    performSearch,
    clearResults,
    getCachedPageText,
    getPageText,
    refreshIndex: buildSidebarIndex,
  };

  if (window.GM.pdfviewer) {
    window.GM.pdfviewer.preloadSearchIndexes = preloadSearchIndexes;
    window.GM.pdfviewer.searchBooks = searchBooks;
  }
})();
