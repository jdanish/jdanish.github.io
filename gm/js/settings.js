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

  const SETTINGS_FILE_PATH = 'system/settings.json';
  const saveBadgeEl = document.getElementById('settingsSaveBadge');
  let diskSaveTimer = null;
  let diskLoadStarted = false;
  let lastDiskSaveState = 'local';

  function isDataFolderConnected() {
    const status = window.GM?.data?.getStatus?.();
    return Boolean(status?.connected);
  }

  function isDataFolderWritable() {
    const status = window.GM?.data?.getStatus?.();
    return Boolean(status?.connected && !status?.readOnly && typeof window.GM?.data?.writeFile === 'function');
  }

  function setSaveBadge(state, label, title) {
    lastDiskSaveState = state;
    if (!saveBadgeEl) return;
    saveBadgeEl.dataset.state = state;
    saveBadgeEl.textContent = label;
    if (title) saveBadgeEl.title = title;
    else saveBadgeEl.removeAttribute('title');
  }

  function refreshSaveBadgeIdle() {
    if (isDataFolderWritable()) {
      setSaveBadge('saved', 'Saved to disk', `Saved to ${SETTINGS_FILE_PATH} in your connected data folder.`);
    } else if (isDataFolderConnected()) {
      setSaveBadge('local', 'Local only', 'Data folder is read-only. Changes are saved in this browser only.');
    } else {
      setSaveBadge('local', 'Local only', 'No data folder connected. Changes are saved in this browser only.');
    }
  }

  function buildDiskPayload() {
    return {
      version: 1,
      themeColors: loadThemeColors(),
      toolsTabConfig: loadConfig(),
      diceModPills: loadDiceModPills(),
      clueStatusOptions: loadClueStatuses(),
      clueLinkTypes: loadClueLinkTypes(),
    };
  }

  function syncSettingsToDisk() {
    if (diskSaveTimer) {
      clearTimeout(diskSaveTimer);
      diskSaveTimer = null;
    }
    if (!isDataFolderWritable()) {
      refreshSaveBadgeIdle();
      return;
    }
    setSaveBadge('pending', 'Saving…', `Writing settings to ${SETTINGS_FILE_PATH}…`);
    diskSaveTimer = setTimeout(async () => {
      diskSaveTimer = null;
      if (!isDataFolderWritable()) {
        refreshSaveBadgeIdle();
        return;
      }
      try {
        const text = JSON.stringify(buildDiskPayload(), null, 2);
        await window.GM.data.writeFile(SETTINGS_FILE_PATH, text);
        setSaveBadge('saved', 'Saved to disk', `Saved to ${SETTINGS_FILE_PATH} in your connected data folder.`);
      } catch (err) {
        const msg = err && err.message ? err.message : 'Unable to write settings file.';
        setSaveBadge('error', 'Save error', msg);
      }
    }, 180);
  }

  function applyDiskPayload(parsed) {
    if (!parsed || typeof parsed !== 'object') return false;
    let changed = false;
    if (parsed.themeColors && typeof parsed.themeColors === 'object' && themeColorsApi) {
      const normalized = themeColorsApi.normalize(parsed.themeColors);
      try { localStorage.setItem(THEME_COLORS_KEY, JSON.stringify(normalized)); } catch {}
      currentThemeColors = normalized;
      applyAndBroadcastThemeColors(normalized);
      syncThemeColorInputs();
      changed = true;
    }
    if (parsed.toolsTabConfig) {
      const normalized = normalizeConfig(parsed.toolsTabConfig);
      try { localStorage.setItem(STORAGE_KEY, JSON.stringify(normalized)); } catch {}
      currentConfig = normalized;
      broadcastConfig(normalized);
      changed = true;
    }
    if (Array.isArray(parsed.diceModPills) && dicePillsApi) {
      const normalized = dicePillsApi.normalizePills(parsed.diceModPills);
      try { localStorage.setItem(DICE_MOD_PILLS_KEY, JSON.stringify(normalized)); } catch {}
      currentDiceModPills = normalized;
      broadcastDiceModPills(normalized);
      changed = true;
    }
    if (parsed.clueStatusOptions && typeof parsed.clueStatusOptions === 'object') {
      const normalized = normalizeClueStatuses(parsed.clueStatusOptions);
      try { localStorage.setItem(CLUE_STATUS_KEY, JSON.stringify(normalized)); } catch {}
      currentClueStatuses = normalized;
      broadcastClueStatuses(normalized);
      changed = true;
    }
    if (Array.isArray(parsed.clueLinkTypes)) {
      const normalized = normalizeClueLinkTypes(parsed.clueLinkTypes);
      try { localStorage.setItem(CLUE_LINK_TYPES_KEY, JSON.stringify(normalized)); } catch {}
      currentClueLinkTypes = normalized;
      broadcastClueLinkTypes(normalized);
      changed = true;
    }
    if (changed && dialog?.open) {
      if (activeTab === 'tools') renderToolsList();
      if (activeTab === 'dice') renderDiceModPillsList();
      if (activeTab === 'clues') {
        renderClueStatusesList();
        renderClueLinkTypesList();
      }
    }
    return changed;
  }

  async function loadSettingsFromDisk() {
    if (!isDataFolderConnected() || typeof window.GM?.data?.readFile !== 'function') {
      refreshSaveBadgeIdle();
      return;
    }
    try {
      const raw = await window.GM.data.readFile(SETTINGS_FILE_PATH);
      if (typeof raw === 'string' && raw.trim()) {
        const parsed = JSON.parse(raw);
        applyDiskPayload(parsed);
      }
      if (lastDiskSaveState !== 'pending') refreshSaveBadgeIdle();
    } catch {
      // File may not exist yet; keep current localStorage values.
      if (lastDiskSaveState !== 'pending') refreshSaveBadgeIdle();
    }
  }

  function saveConfig(config) {
    const normalized = normalizeConfig(config);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(normalized));
    } catch {}
    broadcastConfig(normalized);
    syncSettingsToDisk();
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
    syncSettingsToDisk();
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

  const CLUE_LINK_TYPES_KEY = 'wildcard-clues-link-types-v1';
  const DEFAULT_CLUE_LINK_TYPES = [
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
  const LINK_DIRECTION_OPTIONS = [
    ['forward', '→'],
    ['mutual', '↔'],
    ['none', '—'],
  ];

  function normalizeLinkDirection(dir) {
    return dir === 'mutual' || dir === 'none' ? dir : 'forward';
  }
  function normalizeLinkColor(color, fallback = '#9ca3af') {
    const raw = String(color || '').trim();
    return /^#[0-9a-f]{6}$/i.test(raw) ? raw : fallback;
  }
  function normalizeClueLinkTypes(raw) {
    const source = Array.isArray(raw) ? raw : DEFAULT_CLUE_LINK_TYPES;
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
    return out.length ? out : DEFAULT_CLUE_LINK_TYPES.map((item) => ({ ...item }));
  }
  function loadClueLinkTypes() {
    try {
      const parsed = JSON.parse(localStorage.getItem(CLUE_LINK_TYPES_KEY) || 'null');
      return normalizeClueLinkTypes(parsed);
    } catch {
      return normalizeClueLinkTypes(null);
    }
  }
  function broadcastClueLinkTypes(linkTypes) {
    const payload = { type: 'gm-clue-link-types', linkTypes };
    try {
      const toolsFrame = document.getElementById('toolsFrame');
      toolsFrame?.contentWindow?.postMessage(payload, '*');
    } catch {}
    try {
      window.GM?.tools?.sendMessage?.(payload);
    } catch {}
  }
  function saveClueLinkTypes(raw) {
    const normalized = normalizeClueLinkTypes(raw);
    try {
      localStorage.setItem(CLUE_LINK_TYPES_KEY, JSON.stringify(normalized));
    } catch {}
    broadcastClueLinkTypes(normalized);
    syncSettingsToDisk();
    return normalized;
  }

  const clueLinkTypesListEl = document.getElementById('settingsClueLinkTypesList');
  const clueLinkTypesResetBtn = document.getElementById('settingsClueLinkTypesReset');
  const clueLinkTypesAddBtn = document.getElementById('settingsClueLinkTypesAdd');
  let currentClueLinkTypes = loadClueLinkTypes();

  function renderClueLinkTypesList() {
    if (!clueLinkTypesListEl) return;
    clueLinkTypesListEl.replaceChildren();
    currentClueLinkTypes.forEach((entry, index) => {
      const row = document.createElement('div');
      row.className = 'gm-settings-row';
      row.style.cssText = 'gap:8px;align-items:center;';
      const labelInput = document.createElement('input');
      labelInput.type = 'text';
      labelInput.value = entry.label;
      labelInput.maxLength = 80;
      labelInput.setAttribute('aria-label', 'Relationship label');
      labelInput.style.cssText = 'flex:1;min-width:0;padding:5px 8px;border:1px solid var(--line);border-radius:7px;background:var(--panel-2, var(--panel));color:var(--text);font:inherit;font-size:13px;';
      const colorInput = document.createElement('input');
      colorInput.type = 'color';
      colorInput.value = normalizeLinkColor(entry.color);
      colorInput.setAttribute('aria-label', `${entry.label} color`);
      colorInput.style.cssText = 'width:32px;height:28px;padding:1px;border:1px solid var(--line);border-radius:6px;background:var(--panel-2, var(--panel));cursor:pointer;flex:0 0 auto;';
      const dirSelect = document.createElement('select');
      dirSelect.setAttribute('aria-label', `${entry.label} default direction`);
      dirSelect.style.cssText = 'width:52px;padding:4px 6px;border:1px solid var(--line);border-radius:7px;background:var(--panel-2, var(--panel));color:var(--text);font:inherit;font-size:13px;flex:0 0 auto;';
      LINK_DIRECTION_OPTIONS.forEach(([value, glyph]) => {
        const opt = document.createElement('option');
        opt.value = value;
        opt.textContent = glyph;
        dirSelect.appendChild(opt);
      });
      dirSelect.value = normalizeLinkDirection(entry.direction);
      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'gm-settings-reset-btn';
      delBtn.textContent = '×';
      delBtn.title = 'Remove relationship type';
      delBtn.setAttribute('aria-label', `Remove ${entry.label}`);
      delBtn.style.cssText = 'padding:3px 8px;min-width:28px;flex:0 0 auto;';
      const commit = () => {
        const next = currentClueLinkTypes.map((item, i) => (
          i === index
            ? { label: labelInput.value.trim() || item.label, color: colorInput.value, direction: dirSelect.value }
            : item
        ));
        currentClueLinkTypes = saveClueLinkTypes(next);
        renderClueLinkTypesList();
      };
      labelInput.addEventListener('change', commit);
      colorInput.addEventListener('input', () => {
        currentClueLinkTypes[index] = { ...currentClueLinkTypes[index], color: colorInput.value };
        saveClueLinkTypes(currentClueLinkTypes);
      });
      dirSelect.addEventListener('change', commit);
      delBtn.addEventListener('click', () => {
        const next = currentClueLinkTypes.filter((_, i) => i !== index);
        currentClueLinkTypes = saveClueLinkTypes(next);
        renderClueLinkTypesList();
      });
      row.append(colorInput, labelInput, dirSelect, delBtn);
      clueLinkTypesListEl.appendChild(row);
    });
  }

  const dicePillsApi = window.DiceModPills;
  const DICE_MOD_PILLS_KEY = dicePillsApi?.STORAGE_KEY || 'wildcard-dice-mod-pills-v1';

  function loadDiceModPills() {
    return dicePillsApi ? dicePillsApi.loadPills() : [];
  }

  function broadcastDiceModPills(pills) {
    const payload = { type: 'gm-dice-mod-pills', pills };
    try {
      const toolsFrame = document.getElementById('toolsFrame');
      toolsFrame?.contentWindow?.postMessage(payload, '*');
    } catch {}
    try {
      window.GM?.tools?.sendMessage?.(payload);
    } catch {}
  }

  function saveDiceModPills(raw) {
    const normalized = dicePillsApi ? dicePillsApi.normalizePills(raw) : [];
    try {
      localStorage.setItem(DICE_MOD_PILLS_KEY, JSON.stringify(normalized));
    } catch {}
    broadcastDiceModPills(normalized);
    syncSettingsToDisk();
    return normalized;
  }

  const diceModPillsListEl = document.getElementById('settingsDiceModPillsList');
  const diceModPillsResetBtn = document.getElementById('settingsDiceModPillsReset');
  const diceModPillsAddBtn = document.getElementById('settingsDiceModPillsAdd');
  let currentDiceModPills = loadDiceModPills();

  function renderDiceModPillsList() {
    if (!diceModPillsListEl) return;
    diceModPillsListEl.replaceChildren();
    if (!currentDiceModPills.length) {
      const empty = document.createElement('p');
      empty.className = 'gm-settings-hint';
      empty.textContent = 'No quick-modifier pills configured. Click "＋ Add pill" or "Reset defaults".';
      diceModPillsListEl.appendChild(empty);
      return;
    }
    currentDiceModPills.forEach((entry, index) => {
      const row = document.createElement('div');
      row.className = 'gm-settings-row';
      row.style.cssText = 'flex-wrap:wrap;gap:8px;align-items:center;';

      const handle = document.createElement('button');
      handle.type = 'button';
      handle.className = 'gm-settings-drag-handle';
      handle.textContent = '⠿';
      handle.title = `Drag to reorder ${entry.label}`;
      handle.setAttribute('aria-label', handle.title);

      attachDragReorder({
        list: diceModPillsListEl,
        row,
        handle,
        id: String(index),
        getOrder: () => currentDiceModPills.map((_, i) => String(i)),
        onReorder: (nextOrder) => {
          const next = nextOrder.map((idx) => currentDiceModPills[Number(idx)]);
          currentDiceModPills = saveDiceModPills(next);
          renderDiceModPillsList();
        },
      });

      const colorInput = document.createElement('input');
      colorInput.type = 'color';
      colorInput.value = dicePillsApi
        ? dicePillsApi.normalizeColor(entry.color, entry.delta > 0 ? '#34d399' : '#94a3b8')
        : (entry.color || '#94a3b8');
      colorInput.setAttribute('aria-label', `${entry.label} color`);
      colorInput.style.cssText = 'width:32px;height:28px;padding:1px;border:1px solid var(--line);border-radius:6px;background:var(--panel-2, var(--panel));cursor:pointer;flex:0 0 auto;';

      const labelInput = document.createElement('input');
      labelInput.type = 'text';
      labelInput.value = entry.label;
      labelInput.maxLength = 40;
      labelInput.placeholder = 'Label';
      labelInput.setAttribute('aria-label', 'Pill label');
      labelInput.style.cssText = 'flex:1;min-width:110px;padding:5px 8px;border:1px solid var(--line);border-radius:7px;background:var(--panel-2, var(--panel));color:var(--text);font:inherit;font-size:13px;';

      const deltaInput = document.createElement('input');
      deltaInput.type = 'number';
      deltaInput.min = '-99';
      deltaInput.max = '99';
      deltaInput.step = '1';
      deltaInput.value = String(entry.delta);
      deltaInput.setAttribute('aria-label', `${entry.label} modifier amount`);
      deltaInput.title = 'Modifier amount';
      deltaInput.style.cssText = 'width:62px;padding:5px 6px;border:1px solid var(--line);border-radius:7px;background:var(--panel-2, var(--panel));color:var(--text);font:inherit;font-size:13px;flex:0 0 auto;text-align:center;';

      const moveGroup = document.createElement('div');
      moveGroup.className = 'gm-settings-tool-move';
      const upBtn = document.createElement('button');
      upBtn.type = 'button';
      upBtn.className = 'gm-settings-move-btn';
      upBtn.textContent = '↑';
      upBtn.title = `Move ${entry.label} up`;
      upBtn.setAttribute('aria-label', upBtn.title);
      upBtn.disabled = index === 0;
      upBtn.addEventListener('click', () => {
        if (index <= 0) return;
        const next = [...currentDiceModPills];
        [next[index - 1], next[index]] = [next[index], next[index - 1]];
        currentDiceModPills = saveDiceModPills(next);
        renderDiceModPillsList();
      });
      const downBtn = document.createElement('button');
      downBtn.type = 'button';
      downBtn.className = 'gm-settings-move-btn';
      downBtn.textContent = '↓';
      downBtn.title = `Move ${entry.label} down`;
      downBtn.setAttribute('aria-label', downBtn.title);
      downBtn.disabled = index === currentDiceModPills.length - 1;
      downBtn.addEventListener('click', () => {
        if (index >= currentDiceModPills.length - 1) return;
        const next = [...currentDiceModPills];
        [next[index], next[index + 1]] = [next[index + 1], next[index]];
        currentDiceModPills = saveDiceModPills(next);
        renderDiceModPillsList();
      });
      moveGroup.append(upBtn, downBtn);

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'gm-settings-reset-btn';
      delBtn.textContent = '×';
      delBtn.title = 'Remove pill';
      delBtn.setAttribute('aria-label', `Remove ${entry.label}`);
      delBtn.style.cssText = 'padding:3px 8px;min-width:28px;flex:0 0 auto;';

      const tooltipInput = document.createElement('input');
      tooltipInput.type = 'text';
      tooltipInput.value = entry.tooltip || '';
      tooltipInput.maxLength = 120;
      tooltipInput.placeholder = dicePillsApi ? dicePillsApi.defaultTooltip(entry) : 'Tooltip summary';
      tooltipInput.setAttribute('aria-label', `${entry.label} tooltip summary`);
      tooltipInput.title = 'Tooltip summary shown on hover';
      tooltipInput.style.cssText = 'flex:1 0 100%;min-width:0;padding:4px 8px;border:1px solid var(--line);border-radius:7px;background:var(--panel-2, var(--panel));color:var(--muted, var(--text));font:inherit;font-size:12px;';

      const commit = () => {
        const next = currentDiceModPills.map((item, i) => (
          i === index
            ? {
                label: labelInput.value.trim() || item.label,
                delta: Number(deltaInput.value),
                color: colorInput.value,
                tooltip: tooltipInput.value.trim(),
              }
            : item
        ));
        currentDiceModPills = saveDiceModPills(next);
        renderDiceModPillsList();
      };
      labelInput.addEventListener('change', commit);
      deltaInput.addEventListener('change', commit);
      tooltipInput.addEventListener('change', commit);
      colorInput.addEventListener('input', () => {
        currentDiceModPills[index] = { ...currentDiceModPills[index], color: colorInput.value };
        saveDiceModPills(currentDiceModPills);
      });
      delBtn.addEventListener('click', () => {
        const next = currentDiceModPills.filter((_, i) => i !== index);
        currentDiceModPills = saveDiceModPills(next);
        renderDiceModPillsList();
      });

      row.append(handle, colorInput, labelInput, deltaInput, moveGroup, delBtn, tooltipInput);
      diceModPillsListEl.appendChild(row);
    });
  }

  function setActiveTab(tab) {
    const valid = ['general', 'tools', 'dice', 'clues', 'data'].includes(tab) ? tab : 'general';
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
    if (valid === 'dice') {
      currentDiceModPills = loadDiceModPills();
      renderDiceModPillsList();
    }
    if (valid === 'clues') {
      renderClueStatusesList();
      currentClueLinkTypes = loadClueLinkTypes();
      renderClueLinkTypesList();
    }
    if (valid === 'data') renderDataTab();
  }

  function attachDragReorder({ list, row, handle, id, getOrder, onReorder }) {
    if (!list || !row || !handle) return;
    handle.draggable = window.matchMedia?.('(pointer:fine)').matches ?? true;
    const clearDropMarkers = () => {
      list.querySelectorAll('.drag-over-top, .drag-over-bottom').forEach((item) => {
        item.classList.remove('drag-over-top', 'drag-over-bottom');
      });
    };
    handle.addEventListener('dragstart', (event) => {
      if (!handle.draggable) return;
      row.classList.add('is-dragging');
      list.dataset.draggedItemId = id;
      if (event.dataTransfer) {
        event.dataTransfer.effectAllowed = 'move';
        event.dataTransfer.setData('text/plain', id);
      }
    });
    handle.addEventListener('dragend', () => {
      row.classList.remove('is-dragging');
      list.dataset.draggedItemId = '';
      clearDropMarkers();
    });
    row.addEventListener('dragover', (event) => {
      const draggedId = list.dataset.draggedItemId;
      if (!draggedId || draggedId === id) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
      const rect = row.getBoundingClientRect();
      const after = event.clientY >= rect.top + rect.height / 2;
      row.classList.toggle('drag-over-bottom', after);
      row.classList.toggle('drag-over-top', !after);
    });
    row.addEventListener('dragleave', (event) => {
      if (!row.contains(event.relatedTarget)) {
        row.classList.remove('drag-over-top', 'drag-over-bottom');
      }
    });
    row.addEventListener('drop', (event) => {
      event.preventDefault();
      clearDropMarkers();
      const draggedId = event.dataTransfer?.getData('text/plain') || list.dataset.draggedItemId;
      const order = [...getOrder()];
      const from = order.indexOf(draggedId);
      const to = order.indexOf(id);
      if (from < 0 || to < 0 || from === to) return;
      const [moved] = order.splice(from, 1);
      const rect = row.getBoundingClientRect();
      const insertAt = event.clientY >= rect.top + rect.height / 2
        ? to + (from < to ? 0 : 1)
        : to - (from < to ? 1 : 0);
      order.splice(Math.max(0, Math.min(order.length, insertAt)), 0, moved);
      onReorder(order);
    });
  }

  function renderToolsList() {
    if (!listEl) return;
    listEl.replaceChildren();
    const hiddenSet = new Set(currentConfig.hidden);
    const visibleCount = currentConfig.order.filter((id) => !hiddenSet.has(id)).length;

    currentConfig.order.forEach((id, index) => {
      const toolLabel = TOOL_LABELS.get(id) || id;
      const row = document.createElement('div');
      row.className = 'gm-settings-tool-row';
      row.dataset.toolId = id;

      const handle = document.createElement('button');
      handle.type = 'button';
      handle.className = 'gm-settings-drag-handle';
      handle.textContent = '⠿';
      handle.title = `Drag to reorder ${toolLabel}`;
      handle.setAttribute('aria-label', handle.title);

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
      name.textContent = toolLabel;
      label.append(checkbox, name);

      const moveGroup = document.createElement('div');
      moveGroup.className = 'gm-settings-tool-move';

      const upBtn = document.createElement('button');
      upBtn.type = 'button';
      upBtn.className = 'gm-settings-move-btn';
      upBtn.textContent = '↑';
      upBtn.title = `Move ${toolLabel} up`;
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
      downBtn.title = `Move ${toolLabel} down`;
      downBtn.setAttribute('aria-label', downBtn.title);
      downBtn.disabled = index === currentConfig.order.length - 1;
      downBtn.addEventListener('click', () => {
        if (index >= currentConfig.order.length - 1) return;
        const nextOrder = [...currentConfig.order];
        [nextOrder[index], nextOrder[index + 1]] = [nextOrder[index + 1], nextOrder[index]];
        currentConfig = saveConfig({ order: nextOrder, hidden: currentConfig.hidden });
        renderToolsList();
      });

      attachDragReorder({
        list: listEl,
        row,
        handle,
        id,
        getOrder: () => currentConfig.order,
        onReorder: (nextOrder) => {
          currentConfig = saveConfig({ order: nextOrder, hidden: currentConfig.hidden });
          renderToolsList();
        },
      });

      moveGroup.append(upBtn, downBtn);
      row.append(handle, label, moveGroup);
      listEl.appendChild(row);
    });
  }

  function openSettings(tab = activeTab || 'general') {
    if (!dialog) return;
    currentConfig = loadConfig();
    setActiveTab(tab);
    refreshSaveBadgeIdle();
    if (!diskLoadStarted && isDataFolderConnected()) {
      diskLoadStarted = true;
      loadSettingsFromDisk();
    }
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

  diceModPillsResetBtn?.addEventListener('click', () => {
    currentDiceModPills = saveDiceModPills(dicePillsApi ? dicePillsApi.DEFAULT_PILLS : []);
    renderDiceModPillsList();
  });

  diceModPillsAddBtn?.addEventListener('click', () => {
    currentDiceModPills = saveDiceModPills([
      ...currentDiceModPills,
      { label: 'Mod +1', delta: 1, color: '#34d399', tooltip: '' },
    ]);
    renderDiceModPillsList();
    const inputs = diceModPillsListEl?.querySelectorAll('input[type="text"]');
    const last = inputs?.[inputs.length - 1];
    last?.focus();
    last?.select();
  });

  clueStatusesResetBtn?.addEventListener('click', () => {
    currentClueStatuses = saveClueStatuses(DEFAULT_CLUE_STATUSES);
    renderClueStatusesList();
  });

  clueLinkTypesResetBtn?.addEventListener('click', () => {
    currentClueLinkTypes = saveClueLinkTypes(DEFAULT_CLUE_LINK_TYPES);
    renderClueLinkTypesList();
  });

  clueLinkTypesAddBtn?.addEventListener('click', () => {
    currentClueLinkTypes = saveClueLinkTypes([
      ...currentClueLinkTypes,
      { label: 'new relation', color: '#9ca3af', direction: 'forward' },
    ]);
    renderClueLinkTypesList();
    const inputs = clueLinkTypesListEl?.querySelectorAll('input[type="text"]');
    const last = inputs?.[inputs.length - 1];
    last?.focus();
    last?.select();
  });

  const themeColorsApi = window.GMThemeColors;
  const THEME_COLORS_KEY = themeColorsApi?.STORAGE_KEY || 'gm-theme-colors-v1';
  const colorAccentInput = document.getElementById('settingsColorAccent');
  const colorGmHighlightInput = document.getElementById('settingsColorGmHighlight');
  const colorSearchHighlightInput = document.getElementById('settingsColorSearchHighlight');
  const themeColorsResetBtn = document.getElementById('settingsThemeColorsReset');

  function loadThemeColors() {
    return themeColorsApi ? themeColorsApi.load() : { accent: '', gmHighlight: '', searchHighlight: '' };
  }

  function applyAndBroadcastThemeColors(colors) {
    themeColorsApi?.applyToDocument(colors);
    const payload = { type: 'gm-theme-colors', colors };
    try { document.getElementById('toolsFrame')?.contentWindow?.postMessage(payload, '*'); } catch {}
    try { window.GM?.tools?.sendMessage?.(payload); } catch {}
    try { document.getElementById('mapFrame')?.contentWindow?.postMessage(payload, '*'); } catch {}
    try { window.GM?.ui?.postToMapPopout?.(payload); } catch {}
    try {
      const ch = typeof BroadcastChannel === 'function' ? new BroadcastChannel('gm-display-v1') : null;
      ch?.postMessage(payload);
      ch?.close();
    } catch {}
  }

  function saveThemeColors(raw) {
    const normalized = themeColorsApi ? themeColorsApi.normalize(raw) : raw;
    try { localStorage.setItem(THEME_COLORS_KEY, JSON.stringify(normalized)); } catch {}
    currentThemeColors = normalized;
    applyAndBroadcastThemeColors(normalized);
    syncSettingsToDisk();
    return normalized;
  }

  function syncThemeColorInputs() {
    if (!themeColorsApi) return;
    const defaults = themeColorsApi.getDefaults();
    const colors = loadThemeColors();
    if (colorAccentInput) colorAccentInput.value = colors.accent || defaults.accent;
    if (colorGmHighlightInput) colorGmHighlightInput.value = colors.gmHighlight || defaults.gmHighlight;
    if (colorSearchHighlightInput) colorSearchHighlightInput.value = colors.searchHighlight || defaults.searchHighlight;
  }

  let currentThemeColors = loadThemeColors();
  syncThemeColorInputs();

  const bindThemeColorInput = (input, key) => {
    if (!input) return;
    input.addEventListener('input', () => {
      const next = { ...loadThemeColors(), [key]: input.value };
      currentThemeColors = next;
      try { localStorage.setItem(THEME_COLORS_KEY, JSON.stringify(next)); } catch {}
      applyAndBroadcastThemeColors(next);
    });
    input.addEventListener('change', () => {
      saveThemeColors({ ...loadThemeColors(), [key]: input.value });
    });
  };
  bindThemeColorInput(colorAccentInput, 'accent');
  bindThemeColorInput(colorGmHighlightInput, 'gmHighlight');
  bindThemeColorInput(colorSearchHighlightInput, 'searchHighlight');

  themeColorsResetBtn?.addEventListener('click', () => {
    saveThemeColors({ accent: '', gmHighlight: '', searchHighlight: '' });
    syncThemeColorInputs();
  });

  window.addEventListener('storage', (event) => {
    if (event.key === STORAGE_KEY) {
      currentConfig = loadConfig();
      if (dialog?.open && activeTab === 'tools') renderToolsList();
      broadcastConfig(currentConfig);
    } else if (event.key === THEME_COLORS_KEY) {
      currentThemeColors = loadThemeColors();
      applyAndBroadcastThemeColors(currentThemeColors);
      syncThemeColorInputs();
    } else if (event.key === DICE_MOD_PILLS_KEY) {
      currentDiceModPills = loadDiceModPills();
      if (dialog?.open && activeTab === 'dice') renderDiceModPillsList();
      broadcastDiceModPills(currentDiceModPills);
    } else if (event.key === CLUE_STATUS_KEY) {
      currentClueStatuses = loadClueStatuses();
      if (dialog?.open && activeTab === 'clues') renderClueStatusesList();
      broadcastClueStatuses(currentClueStatuses);
    } else if (event.key === CLUE_LINK_TYPES_KEY) {
      currentClueLinkTypes = loadClueLinkTypes();
      if (dialog?.open && activeTab === 'clues') renderClueLinkTypesList();
      broadcastClueLinkTypes(currentClueLinkTypes);
    }
  });

  setTimeout(() => {
    refreshSaveBadgeIdle();
    if (!diskLoadStarted && isDataFolderConnected()) {
      diskLoadStarted = true;
      loadSettingsFromDisk();
    }
  }, 800);

  window.GM = window.GM || {};
  window.GM.settings = {
    open: openSettings,
    setTab: setActiveTab,
    getThemeColors: () => loadThemeColors(),
    saveThemeColors,
    syncThemeColorInputs,
    getToolsTabConfig: () => loadConfig(),
    saveToolsTabConfig: saveConfig,
    getDiceModPills: () => loadDiceModPills(),
    saveDiceModPills,
    getClueStatusOptions: () => loadClueStatuses(),
    saveClueStatusOptions: saveClueStatuses,
    getClueLinkTypes: () => loadClueLinkTypes(),
    saveClueLinkTypes,
  };
})();
