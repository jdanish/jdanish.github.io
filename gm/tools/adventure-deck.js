(function () {
  // Adventure Deck card catalog. Card definitions live in data/adventure-cards.json
  // so each user can customize their own deck without modifying core app code.
  const ADVENTURE_DECK_CARDS = [];
  const CARD_BY_ID = new Map();
  const CUSTOM_CARDS_STORAGE_KEY = 'gm-adventure-cards-v1';
  const DATA_FILE_PATH = 'adventure-cards.json';

  function getSets() {
    const sets = [];
    const seen = new Set();
    for (const card of ADVENTURE_DECK_CARDS) {
      if (card.set && !seen.has(card.set)) {
        seen.add(card.set);
        sets.push(card.set);
      }
    }
    return sets;
  }

  function shuffleIds(ids) {
    const out = ids.slice();
    for (let i = out.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
  }

  function getCardById(id) {
    return CARD_BY_ID.get(String(id || '')) || null;
  }

  function getIdsForSets(selectedSets) {
    const allowed = new Set(Array.isArray(selectedSets) && selectedSets.length ? selectedSets : getSets());
    return ADVENTURE_DECK_CARDS.filter((card) => allowed.has(card.set)).map((card) => card.id);
  }

  function slugifyCardId(set, name) {
    const base = `${set || 'custom'}-${name || 'card'}`
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '');
    return base || `custom-${Date.now()}`;
  }

  function sanitizeCard(raw, fallbackIndex = 0) {
    if (!raw || typeof raw !== 'object') return null;
    const name = String(raw.name || '').trim();
    const set = String(raw.set || 'Custom').trim() || 'Custom';
    if (!name) return null;
    const id = String(raw.id || '').trim() || `${slugifyCardId(set, name)}-${fallbackIndex}`;
    return {
      id,
      set,
      name,
      flavor: String(raw.flavor || '').trim(),
      power: String(raw.power || '').trim(),
    };
  }

  function parseCardList(raw) {
    if (!raw) return null;
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    const list = Array.isArray(parsed) ? parsed : (Array.isArray(parsed?.cards) ? parsed.cards : null);
    return list && list.length ? list : null;
  }

  function replaceCards(nextCards) {
    const sanitized = (Array.isArray(nextCards) ? nextCards : [])
      .map((card, i) => sanitizeCard(card, i))
      .filter(Boolean);
    const seenIds = new Set();
    const unique = sanitized.map((card, i) => {
      let id = card.id;
      if (seenIds.has(id)) id = `${card.id}-${i + 1}`;
      seenIds.add(id);
      return { ...card, id };
    });
    ADVENTURE_DECK_CARDS.length = 0;
    ADVENTURE_DECK_CARDS.push(...unique);
    CARD_BY_ID.clear();
    unique.forEach((card) => CARD_BY_ID.set(card.id, card));
    if (window.AdventureDeckCatalog) {
      window.AdventureDeckCatalog.cards = ADVENTURE_DECK_CARDS;
    }
    return unique;
  }

  function isLanMode(gmData = null) {
    try {
      if (window.GM_LAN_MODE || gmData?.getStatus?.().mode === 'lan') return true;
      const host = window.parent !== window ? window.parent : window.opener;
      if (host?.GM_LAN_MODE || host?.GM?.data?.getStatus?.().mode === 'lan') return true;
    } catch {}
    return false;
  }

  async function fetchDefaultCardsFromData() {
    const response = await fetch(`../data/${DATA_FILE_PATH}?t=${Date.now()}`, { cache: 'no-store' });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const list = parseCardList(await response.text());
    if (!list) throw new Error('Invalid card catalog format.');
    return list;
  }

  async function loadCatalog(gmData) {
    let loaded = null;
    // 1. Prefer the connected data folder's adventure-cards.json (user-specific).
    if (gmData && typeof gmData.readFile === 'function') {
      try {
        const text = await gmData.readFile(DATA_FILE_PATH);
        loaded = parseCardList(text);
      } catch {}
    }
    // 2. Fallback to browser-saved overrides (when no writable data folder is connected).
    if (!loaded) {
      try {
        loaded = parseCardList(localStorage.getItem(CUSTOM_CARDS_STORAGE_KEY));
      } catch {}
    }
    // 3. Fallback to the shipped data/adventure-cards.json file (static hosting only).
    if (!loaded && !isLanMode(gmData)) {
      try {
        loaded = await fetchDefaultCardsFromData();
      } catch (err) {
        console.warn('Could not load data/adventure-cards.json:', err);
      }
    }
    if (loaded) replaceCards(loaded);
    return ADVENTURE_DECK_CARDS;
  }

  async function saveCatalog(gmData, nextCards) {
    const saved = replaceCards(nextCards);
    const payload = JSON.stringify({ version: 1, cards: saved }, null, 2) + '\n';
    try { localStorage.setItem(CUSTOM_CARDS_STORAGE_KEY, payload); } catch {}
    let savedToFolder = false;
    if (gmData && typeof gmData.writeFile === 'function' && !gmData.getStatus?.().readOnly) {
      try {
        await gmData.writeFile(DATA_FILE_PATH, payload);
        savedToFolder = true;
      } catch {}
    }
    return { cards: saved, savedToFolder };
  }

  function normalizeState(raw) {
    const allSets = getSets();
    const catalogLoaded = CARD_BY_ID.size > 0;
    const source = raw && typeof raw === 'object' ? raw : {};

    let selectedSets = Array.isArray(source.selectedSets)
      ? source.selectedSets.map((s) => String(s || '').trim()).filter(Boolean)
      : [];
    if (catalogLoaded) {
      const validSets = selectedSets.filter((set) => allSets.includes(set));
      selectedSets = validSets.length ? Array.from(new Set(validSets)) : allSets.slice();
    } else if (!selectedSets.length) {
      selectedSets = ['SWADE Core'];
    }

    const cardsPerPlayer = Math.max(1, Math.min(10, Math.trunc(Number(source.cardsPerPlayer) || 1)));
    const keepCardId = (id) => (!catalogLoaded || CARD_BY_ID.has(id));

    const players = Array.isArray(source.players)
      ? source.players
        .filter((p) => p && typeof p === 'object' && String(p.name || '').trim())
        .map((p) => ({
          id: String(p.id || (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`)),
          name: String(p.name).trim().slice(0, 64),
          documentPath: String(p.documentPath || '').trim(),
          cards: Array.isArray(p.cards) ? p.cards.map((id) => String(id)).filter(keepCardId) : [],
        }))
      : [];

    const discard = Array.isArray(source.discard)
      ? source.discard
        .filter((entry) => entry && typeof entry === 'object' && String(entry.name || '').trim())
        .map((entry) => ({
          cardId: String(entry.cardId || ''),
          set: String(entry.set || ''),
          name: String(entry.name || '').trim(),
          flavor: String(entry.flavor || ''),
          power: String(entry.power || ''),
          playerName: String(entry.playerName || 'Unknown'),
          discardedAt: Number(entry.discardedAt) || Date.now(),
        }))
      : [];

    const deck = Array.isArray(source.deck)
      ? source.deck.map((id) => String(id)).filter(keepCardId)
      : (catalogLoaded ? shuffleIds(getIdsForSets(selectedSets)) : []);

    return { selectedSets, cardsPerPlayer, deck, players, discard };
  }

  function formatDiscardTime(ts) {
    const num = Number(ts);
    if (!Number.isFinite(num) || num <= 0) return '';
    try {
      return new Date(num).toLocaleString(undefined, {
        month: 'short',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
      });
    } catch {
      return '';
    }
  }

  function openManager({ gmData = null, onSave = null, confirmAction = null } = {}) {
    document.getElementById('adventureCardManagerDialog')?.remove();
    const askConfirm = async (title, message, confirmLabel = 'Confirm', danger = true) => {
      if (typeof confirmAction === 'function') {
        return Boolean(await confirmAction(title, message, confirmLabel, danger));
      }
      let parentConfirm = null;
      try { parentConfirm = (window.parent !== window ? window.parent : window.opener)?.GM?.ui?.confirmDialog || null; } catch {}
      if (typeof parentConfirm === 'function') {
        return Boolean(await parentConfirm({ title, message, confirmLabel, danger }));
      }
      return window.confirm(message);
    };
    const draft = ADVENTURE_DECK_CARDS.map((card) => ({ ...card }));
    let selectedIndex = draft.length ? 0 : -1;
    const SORT_STORAGE_KEY = 'gm-adventure-card-sort-v1';
    let searchQuery = '';
    let filterSet = '__all__';
    let sortMode = 'file';
    try {
      const savedSort = localStorage.getItem(SORT_STORAGE_KEY);
      if (savedSort === 'name' || savedSort === 'file') sortMode = savedSort;
    } catch {}

    const dialog = document.createElement('dialog');
    dialog.id = 'adventureCardManagerDialog';
    dialog.className = 'adv-manager-dialog';

    const header = document.createElement('div');
    header.className = 'adv-manager-header';
    const titleWrap = document.createElement('div');
    const title = document.createElement('h2');
    title.textContent = 'Adventure Card Manager';
    const subtitle = document.createElement('div');
    subtitle.className = 'adv-manager-subtitle';
    subtitle.textContent = 'Add, edit, or organize cards across sets. Saved to data/adventure-cards.json (with browser backup).';
    titleWrap.append(title, subtitle);
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'adv-manager-close';
    closeBtn.textContent = '×';
    closeBtn.setAttribute('aria-label', 'Close card manager');
    closeBtn.addEventListener('click', () => dialog.close());
    header.append(titleWrap, closeBtn);

    const toolbar = document.createElement('div');
    toolbar.className = 'adv-manager-toolbar';
    const searchInput = document.createElement('input');
    searchInput.type = 'search';
    searchInput.placeholder = 'Search cards…';
    searchInput.setAttribute('aria-label', 'Search adventure cards');
    const setSelect = document.createElement('select');
    setSelect.setAttribute('aria-label', 'Filter by set');
    const sortSelect = document.createElement('select');
    sortSelect.setAttribute('aria-label', 'Sort cards');
    sortSelect.append(
      new Option('File order', 'file'),
      new Option('Sort by name', 'name')
    );
    sortSelect.value = sortMode;
    const addBtn = document.createElement('button');
    addBtn.type = 'button';
    addBtn.className = 'button button-primary';
    addBtn.textContent = '＋ Add card';
    toolbar.append(searchInput, setSelect, sortSelect, addBtn);

    const body = document.createElement('div');
    body.className = 'adv-manager-body';
    const listPane = document.createElement('div');
    listPane.className = 'adv-manager-list';
    const editorPane = document.createElement('div');
    editorPane.className = 'adv-manager-editor';
    body.append(listPane, editorPane);

    const datalist = document.createElement('datalist');
    datalist.id = 'advManagerSetsDatalist';

    const footer = document.createElement('div');
    footer.className = 'adv-manager-footer';
    const footerLeft = document.createElement('div');
    footerLeft.className = 'adv-manager-footer-group';
    const exportBtn = document.createElement('button');
    exportBtn.type = 'button';
    exportBtn.className = 'button button-secondary';
    exportBtn.textContent = 'Export JSON';
    const importBtn = document.createElement('button');
    importBtn.type = 'button';
    importBtn.className = 'button button-secondary';
    importBtn.textContent = 'Import JSON';
    const importInput = document.createElement('input');
    importInput.type = 'file';
    importInput.accept = '.json,application/json';
    importInput.hidden = true;
    const resetBtn = document.createElement('button');
    resetBtn.type = 'button';
    resetBtn.className = 'text-button';
    resetBtn.textContent = 'Reload from data';
    footerLeft.append(exportBtn, importBtn, importInput, resetBtn);

    const footerRight = document.createElement('div');
    footerRight.className = 'adv-manager-footer-group';
    const statusEl = document.createElement('span');
    statusEl.className = 'adv-manager-status';
    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'button button-secondary';
    cancelBtn.textContent = 'Close';
    const saveBtn = document.createElement('button');
    saveBtn.type = 'button';
    saveBtn.className = 'button button-primary';
    saveBtn.textContent = 'Save cards';
    footerRight.append(statusEl, cancelBtn, saveBtn);
    footer.append(footerLeft, footerRight);

    dialog.append(header, toolbar, body, datalist, footer);
    document.body.appendChild(dialog);

    const getDraftSets = () => {
      const sets = [];
      const seen = new Set();
      draft.forEach((c) => {
        const s = String(c.set || '').trim();
        if (s && !seen.has(s)) { seen.add(s); sets.push(s); }
      });
      return sets;
    };

    const syncSetOptions = () => {
      const sets = getDraftSets();
      const prev = filterSet;
      setSelect.replaceChildren(new Option('All sets', '__all__'));
      sets.forEach((s) => setSelect.appendChild(new Option(s, s)));
      filterSet = sets.includes(prev) ? prev : '__all__';
      setSelect.value = filterSet;

      datalist.replaceChildren();
      sets.forEach((s) => {
        const opt = document.createElement('option');
        opt.value = s;
        datalist.appendChild(opt);
      });
    };

    const renderList = () => {
      listPane.replaceChildren();
      const q = searchQuery.trim().toLowerCase();
      const items = draft
        .map((card, idx) => ({ card, idx }))
        .filter(({ card }) => {
          if (filterSet !== '__all__' && card.set !== filterSet) return false;
          if (q && !`${card.name} ${card.set} ${card.flavor} ${card.power}`.toLowerCase().includes(q)) return false;
          return true;
        });
      if (sortMode === 'name') {
        items.sort((a, b) =>
          String(a.card.name || '').localeCompare(String(b.card.name || ''), undefined, { sensitivity: 'base', numeric: true }) || (a.idx - b.idx)
        );
      }
      items.forEach(({ card, idx }) => {
        const row = document.createElement('button');
        row.type = 'button';
        row.className = `adv-manager-row${idx === selectedIndex ? ' is-selected' : ''}`;
        const nameSpan = document.createElement('span');
        nameSpan.className = 'adv-manager-row-name';
        nameSpan.textContent = card.name || 'Untitled Card';
        const setSpan = document.createElement('span');
        setSpan.className = 'adv-manager-row-set';
        setSpan.textContent = card.set || 'Custom';
        row.append(nameSpan, setSpan);
        row.addEventListener('click', () => {
          selectedIndex = idx;
          renderList();
          renderEditor();
        });
        listPane.appendChild(row);
      });
      if (!listPane.childElementCount) {
        const empty = document.createElement('div');
        empty.className = 'adventure-empty';
        empty.textContent = 'No matching cards.';
        listPane.appendChild(empty);
      }
    };

    const renderEditor = () => {
      editorPane.replaceChildren();
      const card = draft[selectedIndex];
      if (!card) {
        const empty = document.createElement('div');
        empty.className = 'adventure-empty';
        empty.textContent = 'Select a card to edit, or click + Add card.';
        editorPane.appendChild(empty);
        return;
      }

      const nameLabel = document.createElement('label');
      nameLabel.className = 'adv-manager-field';
      nameLabel.innerHTML = '<span>TITLE</span>';
      const nameInput = document.createElement('input');
      nameInput.type = 'text';
      nameInput.value = card.name;
      nameInput.placeholder = 'Card title';
      nameLabel.appendChild(nameInput);

      const setLabel = document.createElement('label');
      setLabel.className = 'adv-manager-field';
      setLabel.innerHTML = '<span>SET</span>';
      const setInput = document.createElement('input');
      setInput.type = 'text';
      setInput.setAttribute('list', 'advManagerSetsDatalist');
      setInput.value = card.set;
      setInput.placeholder = 'SWADE Core, Deadlands, Custom…';
      setLabel.appendChild(setInput);

      const flavorLabel = document.createElement('label');
      flavorLabel.className = 'adv-manager-field';
      flavorLabel.innerHTML = '<span>FLAVOR TEXT</span>';
      const flavorInput = document.createElement('textarea');
      flavorInput.rows = 2;
      flavorInput.value = card.flavor;
      flavorInput.placeholder = 'Optional italic quote or flavor text';
      flavorLabel.appendChild(flavorInput);

      const powerLabel = document.createElement('label');
      powerLabel.className = 'adv-manager-field';
      powerLabel.innerHTML = '<span>POWER DESCRIPTION</span>';
      const powerInput = document.createElement('textarea');
      powerInput.rows = 5;
      powerInput.value = card.power;
      powerInput.placeholder = 'Describe the card effect';
      powerLabel.appendChild(powerInput);

      const deleteBtn = document.createElement('button');
      deleteBtn.type = 'button';
      deleteBtn.className = 'button button-secondary adv-manager-delete';
      deleteBtn.textContent = 'Delete card';

      nameInput.addEventListener('input', () => { card.name = nameInput.value; renderList(); });
      setInput.addEventListener('input', () => { card.set = setInput.value; syncSetOptions(); renderList(); });
      flavorInput.addEventListener('input', () => { card.flavor = flavorInput.value; });
      powerInput.addEventListener('input', () => { card.power = powerInput.value; });
      deleteBtn.addEventListener('click', async () => {
        if (!await askConfirm('Delete card?', `Delete "${card.name || 'this card'}"?`, 'Delete', true)) return;
        draft.splice(selectedIndex, 1);
        selectedIndex = Math.min(selectedIndex, draft.length - 1);
        syncSetOptions();
        renderList();
        renderEditor();
      });

      editorPane.append(nameLabel, setLabel, flavorLabel, powerLabel, deleteBtn);
    };

    searchInput.addEventListener('input', () => { searchQuery = searchInput.value; renderList(); });
    setSelect.addEventListener('change', () => { filterSet = setSelect.value; renderList(); });
    sortSelect.addEventListener('change', () => {
      sortMode = sortSelect.value === 'name' ? 'name' : 'file';
      try { localStorage.setItem(SORT_STORAGE_KEY, sortMode); } catch {}
      renderList();
    });
    addBtn.addEventListener('click', () => {
      const targetSet = filterSet !== '__all__' ? filterSet : (getDraftSets()[0] || 'Custom');
      const id = `custom-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      draft.unshift({ id, set: targetSet, name: 'New Card', flavor: '', power: '' });
      selectedIndex = 0;
      syncSetOptions();
      renderList();
      renderEditor();
    });
    exportBtn.addEventListener('click', () => {
      const blob = new Blob([JSON.stringify({ version: 1, cards: draft }, null, 2) + '\n'], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = DATA_FILE_PATH;
      a.click();
      URL.revokeObjectURL(url);
    });
    importBtn.addEventListener('click', () => importInput.click());
    importInput.addEventListener('change', async () => {
      const file = importInput.files?.[0];
      if (!file) return;
      try {
        const list = parseCardList(await file.text());
        if (!list) throw new Error('Expected a JSON array of cards or { "cards": [...] }.');
        const imported = list.map((c, i) => sanitizeCard(c, i)).filter(Boolean);
        draft.length = 0;
        draft.push(...imported);
        selectedIndex = draft.length ? 0 : -1;
        syncSetOptions();
        renderList();
        renderEditor();
        statusEl.textContent = `Imported ${imported.length} cards (click Save cards to persist).`;
      } catch (err) {
        statusEl.textContent = `Import failed: ${err?.message || err}`;
      } finally {
        importInput.value = '';
      }
    });
    resetBtn.addEventListener('click', async () => {
      if (!await askConfirm('Reload cards from data?', 'Reload cards from data/adventure-cards.json? Unsaved edits in this dialog will be discarded.', 'Reload', true)) return;
      try {
        const list = await fetchDefaultCardsFromData();
        draft.length = 0;
        list.map((c, i) => sanitizeCard(c, i)).filter(Boolean).forEach((c) => draft.push(c));
        selectedIndex = draft.length ? 0 : -1;
        syncSetOptions();
        renderList();
        renderEditor();
        statusEl.textContent = `Loaded ${draft.length} cards from data/adventure-cards.json (click Save cards to persist).`;
      } catch (err) {
        statusEl.textContent = `Could not reload data file: ${err?.message || err}`;
      }
    });
    cancelBtn.addEventListener('click', () => dialog.close());
    saveBtn.addEventListener('click', async () => {
      saveBtn.disabled = true;
      try {
        const result = await saveCatalog(gmData, draft);
        statusEl.textContent = result.savedToFolder
          ? `Saved ${result.cards.length} cards to adventure-cards.json.`
          : `Saved ${result.cards.length} cards to browser storage.`;
        if (typeof onSave === 'function') onSave(result.cards);
      } catch (err) {
        statusEl.textContent = `Could not save: ${err?.message || err}`;
      } finally {
        saveBtn.disabled = false;
      }
    });
    dialog.addEventListener('close', () => dialog.remove());

    syncSetOptions();
    renderList();
    renderEditor();
    dialog.showModal();
  }

  window.AdventureDeckCatalog = {
    cards: ADVENTURE_DECK_CARDS,
    getSets,
    getCardById,
    getIdsForSets,
    shuffleIds,
    normalizeState,
    formatDiscardTime,
    loadCatalog,
    saveCatalog,
    replaceCards,
    openManager,
  };
})();
