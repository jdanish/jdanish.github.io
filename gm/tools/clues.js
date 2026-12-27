/* Clue & NPC Relationship Tracker for Table Tools. */
(() => {
  const STORAGE_KEY = 'wildcard-clues-npcs-v1';
  const DATA_FILE = 'clues-and-npcs.json';
  const KINDS = ['npc', 'clue', 'faction', 'location'];
  const THE_PARTY_ID = '__the_party__';
  const THE_PARTY_ENTITY = { id: THE_PARTY_ID, kind: 'party', name: 'The Party', status: 'Active', summary: '', notePath: '', playerSafe: true };
  const STATUS_OPTIONS = {
    npc: ['Unknown', 'Neutral', 'Ally', 'Suspect', 'Hostile', 'Missing', 'Dead'],
    clue: ['Hidden', 'Found', 'Verified', 'Red Herring', 'Resolved'],
    faction: ['Unknown', 'Neutral', 'Allied', 'Rival', 'Hostile'],
    location: ['Unvisited', 'Discovered', 'Safe', 'Dangerous', 'Cleared'],
  };

  let store = { version: 1, updatedAt: 0, entries: [], links: [] };
  let activeKindFilter = 'all';
  let activeVisibilityFilter = 'all';
  let focusEntityId = '';
  let searchQuery = '';
  let editingId = '';
  let editingLinkId = '';
  const expandedEntryLinks = new Set();
  let initialized = false;

  const $ = (sel, root = document) => root.querySelector(sel);

  function parentGM() {
    try { return window.parent && window.parent !== window ? window.parent.GM : window.GM; } catch { return null; }
  }

  function makeId(prefix = 'cn') {
    return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  }

  function escapeHtml(value) {
    return String(value || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function normalizeStore(raw) {
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (!parsed || typeof parsed !== 'object') return { version: 1, updatedAt: 0, entries: [], links: [] };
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
          playerSafe: Boolean(l.playerSafe),
        }))
      : [];
    return {
      version: 1,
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

  function setLinkFormOpen(open) {
    const form = $('#clueLinkForm');
    const toggle = $('#cluesToggleLinkForm');
    if (!form) return;
    form.hidden = !open;
    if (toggle) toggle.setAttribute('aria-expanded', String(open));
  }

  function closeNotePicker() {
    const picker = $('#clueNotePicker');
    const btn = $('#clueInsertNoteLink');
    if (picker) picker.hidden = true;
    if (btn) btn.setAttribute('aria-expanded', 'false');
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

  function saveLocal() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
    } catch {}
  }

  async function persistStore(statusMessage = 'Saved.') {
    store.updatedAt = Date.now();
    setSaveBadge('pending', 'Saving…');
    saveLocal();
    const data = parentGM()?.data;
    if (data?.getStatus?.().connected && !data.getStatus().readOnly && typeof data.writeFile === 'function') {
      try {
        await data.writeFile(DATA_FILE, JSON.stringify(store, null, 2) + '\n');
        setSaveBadge('saved', 'Saved to folder');
        setStatus(`${statusMessage} (synced to ${DATA_FILE})`);
        return;
      } catch (err) {
        setSaveBadge('error', 'Sync failed');
        setStatus(`Saved locally; folder sync failed: ${err?.message || err}`, true);
        return;
      }
    }
    setSaveBadge('saved', 'Saved locally');
    setStatus(`${statusMessage} (saved in this browser)`);
  }

  async function loadStore() {
    let local = null;
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) local = normalizeStore(raw);
    } catch {}

    let remote = null;
    const data = parentGM()?.data;
    if (data?.getStatus?.().connected && typeof data.readFile === 'function') {
      try {
        const raw = await data.readFile(DATA_FILE);
        if (raw) remote = normalizeStore(raw);
      } catch {}
    }

    if (remote && (!local || remote.updatedAt >= local.updatedAt)) {
      store = remote;
      saveLocal();
      setSaveBadge('saved', 'Saved to folder');
    } else if (local) {
      store = local;
      setSaveBadge('saved', 'Saved locally');
    } else {
      setSaveBadge('saved', data?.getStatus?.().connected ? 'Ready' : 'Saved locally');
    }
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
        lines.push(`- **${byId.get(l.fromId)?.name}** _${l.label}_ **${byId.get(l.toId)?.name}**`);
      });
    }
    return lines.join('\n');
  }

  function render() {
    const entriesList = $('#cluesEntryList');
    const linksList = $('#cluesLinkList');
    const focusBar = $('#cluesFocusBar');
    if (!entriesList || !linksList) return;

    syncLinkEntitySelects();

    const byId = new Map(store.entries.map((e) => [e.id, e]));
    byId.set(THE_PARTY_ID, THE_PARTY_ENTITY);
    if (focusEntityId && !byId.has(focusEntityId)) focusEntityId = '';

    const q = searchQuery.trim().toLowerCase();
    const filteredEntries = store.entries.filter((e) => {
      if (activeKindFilter !== 'all' && e.kind !== activeKindFilter) return false;
      if (activeVisibilityFilter === 'player' && !e.playerSafe) return false;
      if (activeVisibilityFilter === 'gm' && e.playerSafe) return false;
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
      if (focusEntityId && l.fromId !== focusEntityId && l.toId !== focusEntityId) return false;
      if (activeVisibilityFilter === 'player' && (!l.playerSafe || !from.playerSafe || !to.playerSafe)) return false;
      if (activeVisibilityFilter === 'gm' && l.playerSafe) return false;
      if (q) {
        const hay = `${from.name} ${l.label} ${to.name}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    if (focusBar) {
      focusBar.replaceChildren();
      focusBar.hidden = !focusEntityId;
      if (focusEntityId) {
        const target = byId.get(focusEntityId);
        const span = document.createElement('span');
        span.innerHTML = `Showing connections for <strong>${escapeHtml(target?.name || '')}</strong>`;
        const clear = document.createElement('button');
        clear.type = 'button';
        clear.className = 'text-button';
        clear.textContent = 'Show all';
        clear.addEventListener('click', () => { focusEntityId = ''; render(); });
        focusBar.append(span, clear);
      }
    }

    entriesList.replaceChildren();
    if (!filteredEntries.length) {
      const empty = document.createElement('p');
      empty.className = 'clues-empty';
      empty.textContent = store.entries.length ? 'No entries match your current filter.' : 'No clues, NPCs, factions, or locations yet.';
      entriesList.appendChild(empty);
    } else {
      filteredEntries.forEach((entry) => {
        const entryLinks = store.links.filter((l) => l.fromId === entry.id || l.toId === entry.id);
        const relCount = entryLinks.length;
        const isExpanded = expandedEntryLinks.has(entry.id);
        const card = document.createElement('article');
        card.className = `clue-card is-${entry.kind}${entry.playerSafe ? ' is-player-safe' : ' is-gm-secret'}${focusEntityId === entry.id ? ' is-focused' : ''}`;
        card.innerHTML = `
          <div class="clue-card-head">
            <div class="clue-card-title-wrap">
              <span class="clue-kind-badge">${escapeHtml(entry.kind.toUpperCase())}</span>
              <strong class="clue-card-name">${escapeHtml(entry.name)}</strong>
              <span class="clue-status-badge">${escapeHtml(entry.status)}</span>
            </div>
            <button type="button" class="clue-vis-toggle${entry.playerSafe ? ' is-safe' : ''}" data-action="toggle-vis" title="Toggle Player-safe vs GM-only">${entry.playerSafe ? 'Player-safe' : 'GM secret'}</button>
          </div>
          ${entry.summary ? `<p class="clue-card-summary">${escapeHtml(entry.summary)}</p>` : ''}
          <div class="clue-card-footer">
            <button type="button" class="text-button clue-links-toggle" data-action="toggle-links" aria-expanded="${isExpanded}" title="${isExpanded ? 'Hide connections' : 'Show connections'}">${isExpanded ? '▾' : '▸'} ${relCount} link${relCount === 1 ? '' : 's'}</button>
            ${entry.notePath ? `<button type="button" class="text-button" data-action="open-note">Open note ↗</button>` : ''}
            <button type="button" class="text-button clue-icon-btn" data-action="edit" title="Edit" aria-label="Edit">✎</button>
            <button type="button" class="text-button clue-icon-btn is-danger" data-action="delete" title="Delete" aria-label="Delete">🗑</button>
          </div>
          ${isExpanded ? '<div class="clue-card-connections" data-role="connections"></div>' : ''}
        `;
        if (isExpanded) {
          const panel = card.querySelector('[data-role="connections"]');
          if (!entryLinks.length) {
            const emptyMsg = document.createElement('p');
            emptyMsg.className = 'clues-empty';
            emptyMsg.textContent = 'No connections yet.';
            panel.appendChild(emptyMsg);
          } else {
            entryLinks.forEach((link) => {
              const isOutgoing = link.fromId === entry.id;
              const other = byId.get(isOutgoing ? link.toId : link.fromId);
              const item = document.createElement('div');
              item.className = `clue-inline-link${link.playerSafe ? ' is-player-safe' : ' is-gm-secret'}`;
              const text = document.createElement('span');
              text.className = 'clue-inline-link-text';
              text.innerHTML = isOutgoing
                ? `<span class="clue-link-rel">${escapeHtml(link.label)}</span> → <strong>${escapeHtml(other?.name || 'Unknown')}</strong>`
                : `<strong>${escapeHtml(other?.name || 'Unknown')}</strong> <span class="clue-link-rel">${escapeHtml(link.label)}</span> → this`;
              const acts = document.createElement('span');
              acts.className = 'clue-link-actions';
              const vis = document.createElement('button');
              vis.type = 'button';
              vis.className = `clue-vis-toggle${link.playerSafe ? ' is-safe' : ''}`;
              vis.textContent = link.playerSafe ? 'Player-safe' : 'GM secret';
              vis.addEventListener('click', () => {
                link.playerSafe = !link.playerSafe;
                persistStore('Updated connection visibility.');
                render();
              });
              const editBtn = document.createElement('button');
              editBtn.type = 'button';
              editBtn.className = 'text-button clue-icon-btn';
              editBtn.textContent = '✎';
              editBtn.title = 'Edit connection';
              editBtn.setAttribute('aria-label', 'Edit connection');
              editBtn.addEventListener('click', () => {
                editingLinkId = link.id;
                syncLinkEntitySelects();
                $('#clueLinkFrom').value = link.fromId;
                $('#clueLinkTo').value = link.toId;
                $('#clueLinkLabel').value = link.label;
                $('#clueLinkPlayerSafe').checked = Boolean(link.playerSafe);
                const submitBtn = $('#clueLinkForm button[type="submit"]');
                if (submitBtn) submitBtn.textContent = 'Update connection';
                setLinkFormOpen(true);
                $('#clueLinkLabel')?.focus();
              });
              const delBtn = document.createElement('button');
              delBtn.type = 'button';
              delBtn.className = 'text-button clue-icon-btn is-danger';
              delBtn.textContent = '🗑';
              delBtn.title = 'Delete connection';
              delBtn.setAttribute('aria-label', 'Delete connection');
              delBtn.addEventListener('click', () => {
                store.links = store.links.filter((l) => l.id !== link.id);
                if (editingLinkId === link.id) resetLinkForm();
                persistStore('Removed connection.');
                render();
              });
              acts.append(vis, editBtn, delBtn);
              item.append(text, acts);
              panel.appendChild(item);
            });
          }
          const addBtn = document.createElement('button');
          addBtn.type = 'button';
          addBtn.className = 'text-button clue-inline-add-link';
          addBtn.textContent = '＋ Add connection';
          addBtn.addEventListener('click', () => {
            editingLinkId = '';
            syncLinkEntitySelects();
            $('#clueLinkFrom').value = entry.id;
            if ($('#clueLinkTo').value === entry.id) $('#clueLinkTo').value = THE_PARTY_ID;
            $('#clueLinkLabel').value = '';
            $('#clueLinkPlayerSafe').checked = Boolean(entry.playerSafe);
            const submitBtn = $('#clueLinkForm button[type="submit"]');
            if (submitBtn) submitBtn.textContent = '＋ Link';
            setLinkFormOpen(true);
            $('#clueLinkLabel')?.focus();
          });
          panel.appendChild(addBtn);
        }
        card.querySelector('[data-action="toggle-vis"]')?.addEventListener('click', () => {
          entry.playerSafe = !entry.playerSafe;
          persistStore(`Marked "${entry.name}" as ${entry.playerSafe ? 'player-safe' : 'GM secret'}.`);
          render();
        });
        card.querySelector('[data-action="toggle-links"]')?.addEventListener('click', () => {
          if (expandedEntryLinks.has(entry.id)) expandedEntryLinks.delete(entry.id);
          else expandedEntryLinks.add(entry.id);
          render();
        });
        card.querySelector('[data-action="open-note"]')?.addEventListener('click', () => openLinkedNote(entry.notePath));
        card.querySelector('[data-action="edit"]')?.addEventListener('click', () => {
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
          if (!window.confirm(`Delete "${entry.name}" and its connections?`)) return;
          store.entries = store.entries.filter((e) => e.id !== entry.id);
          store.links = store.links.filter((l) => l.fromId !== entry.id && l.toId !== entry.id);
          expandedEntryLinks.delete(entry.id);
          if (focusEntityId === entry.id) focusEntityId = '';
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
      empty.textContent = store.links.length ? 'No connections match your current filter.' : 'No relationships linked yet.';
      linksList.appendChild(empty);
    } else {
      filteredLinks.forEach((link) => {
        const from = byId.get(link.fromId);
        const to = byId.get(link.toId);
        const row = document.createElement('div');
        row.className = `clue-link-row${link.playerSafe ? ' is-player-safe' : ' is-gm-secret'}`;
        row.innerHTML = `
          <div class="clue-link-text">
            <strong>${escapeHtml(from.name)}</strong>
            <span class="clue-link-rel">${escapeHtml(link.label)}</span>
            <strong>${escapeHtml(to.name)}</strong>
          </div>
          <div class="clue-link-actions">
            <button type="button" class="clue-vis-toggle${link.playerSafe ? ' is-safe' : ''}" data-action="toggle-link-vis">${link.playerSafe ? 'Player-safe' : 'GM secret'}</button>
            <button type="button" class="text-button clue-icon-btn" data-action="edit-link" title="Edit connection" aria-label="Edit connection">✎</button>
            <button type="button" class="text-button clue-icon-btn is-danger" data-action="delete-link" title="Delete connection" aria-label="Delete connection">🗑</button>
          </div>
        `;
        row.querySelector('[data-action="toggle-link-vis"]')?.addEventListener('click', () => {
          link.playerSafe = !link.playerSafe;
          persistStore('Updated connection visibility.');
          render();
        });
        row.querySelector('[data-action="edit-link"]')?.addEventListener('click', () => {
          editingLinkId = link.id;
          syncLinkEntitySelects();
          $('#clueLinkFrom').value = link.fromId;
          $('#clueLinkTo').value = link.toId;
          $('#clueLinkLabel').value = link.label;
          $('#clueLinkPlayerSafe').checked = Boolean(link.playerSafe);
          const submitBtn = $('#clueLinkForm button[type="submit"]');
          if (submitBtn) submitBtn.textContent = 'Update connection';
          setLinkFormOpen(true);
          $('#clueLinkLabel')?.focus();
        });
        row.querySelector('[data-action="delete-link"]')?.addEventListener('click', () => {
          store.links = store.links.filter((l) => l.id !== link.id);
          if (editingLinkId === link.id) resetLinkForm();
          persistStore('Removed connection.');
          render();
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
      const active = btn.dataset.clueVisFilter === activeVisibilityFilter;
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

    $('#clueEntryForm')?.addEventListener('submit', (e) => {
      e.preventDefault();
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
        if (kindSel && kindSel.value !== 'npc') {
          kindSel.value = 'npc';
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
        if (existing) Object.assign(existing, { fromId, toId, label, playerSafe });
        resetLinkForm();
        persistStore('Updated connection.');
      } else {
        store.links.push({ id: makeId('l'), fromId, toId, label, playerSafe });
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
      const blob = new Blob([JSON.stringify(store, null, 2) + '\n'], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = DATA_FILE;
      a.click();
      URL.revokeObjectURL(url);
      setStatus(`Exported ${DATA_FILE}.`);
    });

    $('#cluesImportInput')?.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        const text = await file.text();
        store = normalizeStore(text);
        persistStore(`Imported ${store.entries.length} entries and ${store.links.length} links.`);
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
    await loadStore();
    render();
    try {
      const targetWin = window.parent && window.parent !== window ? window.parent : window;
      targetWin.addEventListener('gm-data-connection-changed', async () => {
        await loadStore();
        render();
      });
    } catch {}
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }

  window.WildCardClues = { init, render, getStore: () => store };
})();
