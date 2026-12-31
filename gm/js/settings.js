(function () {
  const STORAGE_KEY = 'gm-tools-tab-config-v1';
  const DEFAULT_TOOLS = [
    { id: 'initiative', label: 'Initiative' },
    { id: 'dice', label: 'Dice' },
    { id: 'deck', label: 'Deck' },
    { id: 'adventure-deck', label: 'Adventure Deck' },
    { id: 'chase', label: 'Chase' },
    { id: 'dramatic', label: 'Dramatic Task' },
    { id: 'clues', label: 'Clues & NPCs' },
    { id: 'external-links', label: 'External Links' },
  ];
  const TOOL_IDS = DEFAULT_TOOLS.map((t) => t.id);
  const TOOL_LABELS = new Map(DEFAULT_TOOLS.map((t) => [t.id, t.label]));

  function normalizeConfig(raw) {
    const seen = new Set();
    const order = [];
    if (Array.isArray(raw?.order)) {
      raw.order.forEach((id) => {
        if (TOOL_LABELS.has(id) && !seen.has(id)) {
          seen.add(id);
          order.push(id);
        }
      });
    }
    TOOL_IDS.forEach((id) => {
      if (!seen.has(id)) order.push(id);
    });
    const hiddenSet = new Set(
      Array.isArray(raw?.hidden) ? raw.hidden.filter((id) => TOOL_LABELS.has(id)) : []
    );
    // Keep at least one tool visible.
    if (hiddenSet.size >= order.length && order.length > 0) {
      hiddenSet.delete(order[0]);
    }
    return { order, hidden: Array.from(hiddenSet) };
  }

  function loadConfig() {
    try {
      const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
      return normalizeConfig(parsed);
    } catch {
      return normalizeConfig(null);
    }
  }

  function broadcastConfig(config) {
    const payload = { type: 'gm-tools-tab-config', config };
    try {
      const toolsFrame = document.getElementById('toolsFrame');
      toolsFrame?.contentWindow?.postMessage(payload, '*');
    } catch {}
    try {
      window.GM?.tools?.sendMessage?.(payload);
    } catch {}
    try {
      window.dispatchEvent(new CustomEvent('gm-tools-tab-config-updated', { detail: config }));
    } catch {}
  }

  function saveConfig(config) {
    const normalized = normalizeConfig(config);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(normalized));
    } catch {}
    broadcastConfig(normalized);
    return normalized;
  }

  const dialog = document.getElementById('settingsDialog');
  const openButton = document.getElementById('settingsButton');
  const closeButton = document.getElementById('settingsClose');
  const listEl = document.getElementById('settingsToolsList');
  const resetButton = document.getElementById('settingsToolsReset');
  const dataContainer = document.getElementById('settingsDataContainer');
  const tabButtons = Array.from(document.querySelectorAll('[data-settings-tab]'));
  const tabPanels = Array.from(document.querySelectorAll('[data-settings-panel]'));

  let currentConfig = loadConfig();
  let activeTab = 'general';

  function renderDataTab() {
    if (!dataContainer) return;
    dataContainer.replaceChildren();
    const content = window.GM?.ui?.renderSidebarDataPopup?.();
    if (content) {
      dataContainer.appendChild(content);
    } else {
      const fallback = document.createElement('p');
      fallback.className = 'gm-settings-hint';
      fallback.textContent = 'Data management tools are not ready yet.';
      dataContainer.appendChild(fallback);
    }
  }

  const CLUE_STATUS_KEY = 'wildcard-clues-status-options-v1';
  const CLUE_KIND_LABELS = [
    ['pc', 'PC'],
    ['npc', 'NPC'],
    ['monster', 'Monster'],
    ['clue', 'Clue'],
    ['faction', 'Faction'],
    ['location', 'Location'],
  ];
  const DEFAULT_CLUE_STATUSES = {
    pc: ['Active', 'Injured', 'Missing', 'Retired', 'Dead'],
    npc: ['Unknown', 'Neutral', 'Ally', 'Suspect', 'Hostile', 'Missing', 'Dead'],
    monster: ['Unknown', 'Active', 'Hostile', 'Injured', 'Fled', 'Defeated'],
    clue: ['Hidden', 'Found', 'Verified', 'Red Herring', 'Resolved'],
    faction: ['Unknown', 'Neutral', 'Allied', 'Rival', 'Hostile'],
    location: ['Unvisited', 'Discovered', 'Safe', 'Dangerous', 'Cleared'],
  };

  function normalizeClueStatuses(raw) {
    const out = {};
    CLUE_KIND_LABELS.forEach(([kind]) => {
      const source = Array.isArray(raw?.[kind]) ? raw[kind] : DEFAULT_CLUE_STATUSES[kind];
      const cleaned = [];
      const seen = new Set();
      source.forEach((item) => {
        const val = String(item || '').trim();
        if (!val || seen.has(val.toLowerCase())) return;
        seen.add(val.toLowerCase());
        cleaned.push(val);
      });
      out[kind] = cleaned.length ? cleaned : [...DEFAULT_CLUE_STATUSES[kind]];
    });
    return out;
  }

  function loadClueStatuses() {
    try {
      const parsed = JSON.parse(localStorage.getItem(CLUE_STATUS_KEY) || 'null');
      return normalizeClueStatuses(parsed);
    } catch {
      return normalizeClueStatuses(null);
    }
  }

  function broadcastClueStatuses(statusOptions) {
    const payload = { type: 'gm-clue-status-options', statusOptions };
    try {
      const toolsFrame = document.getElementById('toolsFrame');
      toolsFrame?.contentWindow?.postMessage(payload, '*');
    } catch {}
    try {
      window.GM?.tools?.sendMessage?.(payload);
    } catch {}
  }

  function saveClueStatuses(raw) {
    const normalized = normalizeClueStatuses(raw);
    try {
      localStorage.setItem(CLUE_STATUS_KEY, JSON.stringify(normalized));
    } catch {}
    broadcastClueStatuses(normalized);
    return normalized;
  }

  const clueStatusesListEl = document.getElementById('settingsClueStatusesList');
  const clueStatusesResetBtn = document.getElementById('settingsClueStatusesReset');
  let currentClueStatuses = loadClueStatuses();

  function renderClueStatusesList() {
    if (!clueStatusesListEl) return;
    clueStatusesListEl.replaceChildren();
    CLUE_KIND_LABELS.forEach(([kind, label]) => {
      const row = document.createElement('label');
      row.className = 'gm-settings-row';
      row.style.gap = '10px';
      const caption = document.createElement('span');
      caption.textContent = label;
      caption.style.minWidth = '72px';
      const input = document.createElement('input');
      input.type = 'text';
      input.value = (currentClueStatuses[kind] || DEFAULT_CLUE_STATUSES[kind]).join(', ');
      input.setAttribute('aria-label', `${label} status options`);
      input.style.cssText = 'flex:1;min-width:0;padding:6px 8px;border:1px solid var(--line);border-radius:7px;background:var(--panel-2, var(--panel));color:var(--text);font:inherit;font-size:13px;';
      const commit = () => {
        const items = input.value.split(',').map((s) => s.trim()).filter(Boolean);
        currentClueStatuses = saveClueStatuses({ ...currentClueStatuses, [kind]: items });
        input.value = currentClueStatuses[kind].join(', ');
      };
      input.addEventListener('change', commit);
      input.addEventListener('blur', commit);
      row.append(caption, input);
      clueStatusesListEl.appendChild(row);
    });
  }

  function setActiveTab(tab) {
    const valid = ['general', 'tools', 'clues', 'data'].includes(tab) ? tab : 'general';
    activeTab = valid;
    tabButtons.forEach((btn) => {
      const selected = btn.dataset.settingsTab === valid;
      btn.classList.toggle('active', selected);
      btn.setAttribute('aria-selected', String(selected));
    });
    tabPanels.forEach((panel) => {
      panel.hidden = panel.dataset.settingsPanel !== valid;
    });
    if (valid === 'tools') renderToolsList();
    if (valid === 'clues') renderClueStatusesList();
    if (valid === 'data') renderDataTab();
  }

  function renderToolsList() {
    if (!listEl) return;
    listEl.replaceChildren();
    const hiddenSet = new Set(currentConfig.hidden);
    const visibleCount = currentConfig.order.filter((id) => !hiddenSet.has(id)).length;

    currentConfig.order.forEach((id, index) => {
      const row = document.createElement('div');
      row.className = 'gm-settings-tool-row';
      row.dataset.toolId = id;

      const label = document.createElement('label');
      label.className = 'gm-settings-tool-toggle';
      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.checked = !hiddenSet.has(id);
      if (checkbox.checked && visibleCount <= 1) {
        checkbox.disabled = true;
        checkbox.title = 'At least one tool must remain visible';
      }
      checkbox.addEventListener('change', () => {
        const nextHidden = new Set(currentConfig.hidden);
        if (checkbox.checked) nextHidden.delete(id);
        else nextHidden.add(id);
        currentConfig = saveConfig({ order: currentConfig.order, hidden: Array.from(nextHidden) });
        renderToolsList();
      });

      const name = document.createElement('span');
      name.textContent = TOOL_LABELS.get(id) || id;
      label.append(checkbox, name);

      const moveGroup = document.createElement('div');
      moveGroup.className = 'gm-settings-tool-move';

      const upBtn = document.createElement('button');
      upBtn.type = 'button';
      upBtn.className = 'gm-settings-move-btn';
      upBtn.textContent = '↑';
      upBtn.title = `Move ${TOOL_LABELS.get(id) || id} up`;
      upBtn.setAttribute('aria-label', upBtn.title);
      upBtn.disabled = index === 0;
      upBtn.addEventListener('click', () => {
        if (index <= 0) return;
        const nextOrder = [...currentConfig.order];
        [nextOrder[index - 1], nextOrder[index]] = [nextOrder[index], nextOrder[index - 1]];
        currentConfig = saveConfig({ order: nextOrder, hidden: currentConfig.hidden });
        renderToolsList();
      });

      const downBtn = document.createElement('button');
      downBtn.type = 'button';
      downBtn.className = 'gm-settings-move-btn';
      downBtn.textContent = '↓';
      downBtn.title = `Move ${TOOL_LABELS.get(id) || id} down`;
      downBtn.setAttribute('aria-label', downBtn.title);
      downBtn.disabled = index === currentConfig.order.length - 1;
      downBtn.addEventListener('click', () => {
        if (index >= currentConfig.order.length - 1) return;
        const nextOrder = [...currentConfig.order];
        [nextOrder[index], nextOrder[index + 1]] = [nextOrder[index + 1], nextOrder[index]];
        currentConfig = saveConfig({ order: nextOrder, hidden: currentConfig.hidden });
        renderToolsList();
      });

      moveGroup.append(upBtn, downBtn);
      row.append(label, moveGroup);
      listEl.appendChild(row);
    });
  }

  function openSettings(tab = activeTab || 'general') {
    if (!dialog) return;
    currentConfig = loadConfig();
    setActiveTab(tab);
    if (!dialog.open) dialog.showModal();
  }

  tabButtons.forEach((btn) => {
    btn.addEventListener('click', () => setActiveTab(btn.dataset.settingsTab));
  });

  if (openButton && dialog && closeButton) {
    openButton.addEventListener('click', () => openSettings(activeTab));
    closeButton.addEventListener('click', () => dialog.close());
    dialog.addEventListener('click', (event) => {
      if (event.target === dialog) dialog.close();
    });
  }

  resetButton?.addEventListener('click', () => {
    currentConfig = saveConfig({ order: [...TOOL_IDS], hidden: [] });
    renderToolsList();
  });

  clueStatusesResetBtn?.addEventListener('click', () => {
    currentClueStatuses = saveClueStatuses(DEFAULT_CLUE_STATUSES);
    renderClueStatusesList();
  });

  window.addEventListener('storage', (event) => {
    if (event.key === STORAGE_KEY) {
      currentConfig = loadConfig();
      if (dialog?.open && activeTab === 'tools') renderToolsList();
      broadcastConfig(currentConfig);
    } else if (event.key === CLUE_STATUS_KEY) {
      currentClueStatuses = loadClueStatuses();
      if (dialog?.open && activeTab === 'clues') renderClueStatusesList();
      broadcastClueStatuses(currentClueStatuses);
    }
  });

  window.GM = window.GM || {};
  window.GM.settings = {
    open: openSettings,
    setTab: setActiveTab,
    getToolsTabConfig: () => loadConfig(),
    saveToolsTabConfig: saveConfig,
    getClueStatusOptions: () => loadClueStatuses(),
    saveClueStatusOptions: saveClueStatuses,
  };
})();
