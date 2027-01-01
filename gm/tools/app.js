(() => {
  const SUITS = [
    {name:'Clubs', symbol:'♣', rank:0, red:false},
    {name:'Diamonds', symbol:'♦', rank:1, red:true},
    {name:'Hearts', symbol:'♥', rank:2, red:true},
    {name:'Spades', symbol:'♠', rank:3, red:false}
  ];
  const RANKS = ['2','3','4','5','6','7','8','9','10','J','Q','K','A'];
  const CHASE_TOKEN_COLORS = ['#2563eb','#dc2626','#15803d','#7e22ce','#c2410c','#0f766e','#be185d','#4338ca','#a16207','#0369a1','#4d7c0f','#9333ea'];
  const STORAGE_KEY = 'wildcard-table-v1';
  const TOOLS_DATA_FILE = 'system/tools/lan-active.json';
  const DICE_HISTORY_KEY = 'wildcard-dice-history-v1';
  const PRIVATE_DICE_HISTORY_KEY = 'wildcard-private-dice-history-v1';
  const DISPLAY_CHANNEL_NAME = 'gm-display-v1';
  const DISPLAY_DICE_KEY = 'gm-display-dice-v1';
  const DISPLAY_INITIATIVE_KEY = 'gm-display-initiative-v1';
  const DISPLAY_INITIATIVE_VISIBLE_KEY = 'gm-display-initiative-visible-v1';
  const DISPLAY_DECK_KEY = 'gm-display-deck-v1';
  const DISPLAY_DECK_VISIBLE_KEY = 'gm-display-deck-visible-v1';
  const DISPLAY_DRAMATIC_KEY = 'gm-display-dramatic-v1';
  const DISPLAY_DRAMATIC_VISIBLE_KEY = 'gm-display-dramatic-visible-v1';
  let initiativeDisplayVisible = false;
  let deckDisplayVisible = false;
  let dramaticDisplayVisible = false;
  try { initiativeDisplayVisible = localStorage.getItem(DISPLAY_INITIATIVE_VISIBLE_KEY) === 'true'; } catch {}
  try { deckDisplayVisible = localStorage.getItem(DISPLAY_DECK_VISIBLE_KEY) === 'true'; } catch {}
  try { dramaticDisplayVisible = localStorage.getItem(DISPLAY_DRAMATIC_VISIBLE_KEY) === 'true'; } catch {}
  const displayChannel = typeof BroadcastChannel === 'function' ? new BroadcastChannel(DISPLAY_CHANNEL_NAME) : null;
  const EXTERNAL_LINKS_KEY = 'wildcard-external-links-v1';
  const EXTERNAL_LINKS_FILE = 'external-links.json';
  const DEFAULT_EXTERNAL_LINKS = [{
    id: 'savage-worlds-dice-roller',
    name: 'Savage Worlds Dice Roller',
    url: 'https://immaterialplane.com/apps/swdr/',
    description: 'Basic SW Dice Roller.'
  }];
  const portraitSourcePromises = new Map();
  let portraitSourceContext = '';
  const DICE_STYLE_KEY = 'wildcard-dice-style-v1';
  const DICE_ACING_KEY = 'wildcard-dice-acing-v1';
  const DICE_THEME_KEY = 'wildcard-dice-theme-v1';
  const SOUND_KEY = 'wildcard-sound-enabled-v1';
  const DEFAULT_DICE_STYLE = { trait: '#7cc4ff', wild: '#f1c876', exploding: '#eb766d' };
  const $ = (selector) => document.querySelector(selector);
  const ui = {
    list: $('#combatantList'), empty: $('#emptyState'), name: $('#combatantName'),
    form: $('#addForm'), count: $('#combatantCount'), round: $('#roundNumber'),
    deckStatus: $('#deckStatus'), deal: $('#dealBtn'), result: $('#rollResult'),
    drawList: $('#drawnCards'), type: $('#newCombatantType'), extraCount: $('#newExtraCount'),
    extraCountControl: $('#extraCountControl')
  };
  let hasSavedToolsState = false;
  let state = loadState();
  let diceHistory = [];
  let diceHistoryMode = '';
  let diceHistoryPollTimer = 0;
  let localPrivateRolls = [];
  let chatMessages = [];
  let chatPollTimer = 0;
  let chatInitialized = false;
  let chatMonitoringSince = 0;
  let chatInitialFetchPromise = null;
  let chatKnownMessageIds = new Set();
  let chatUnreadCount = 0;
  let chatPresenceKnown = false;
  let chatOnlineUsers = [];
  let externalLinks = DEFAULT_EXTERNAL_LINKS.map(link => ({ ...link }));
  let externalLinksUpdatedAt = 0;
  let diceStyle = loadDiceStyle();
  let acingEnabled = loadAcingPreference();
  let activeDiceTheme = loadDiceThemePreference();
  let soundEnabled = loadSoundPreference();
  const soundPlayers = new Map();
  let importingOpenDocuments = false;
  let traitDice = [{id:'initial-d6',sides:6}];
  let keepCountTouched = false;
  let cardDealAnimationIds = new Set();
  let cardDealAnimationOrder = new Map();
  let activeJokerRevealIds = [];
  let cardDealSequence = 0;
  let cardDealTimer = null;
  let activeDrawAnimationId = null;
  let drawAnimationTimer = null;
  let chaseTokenDrag = null;
  let rollAnimationSequence = 0;
  let dicePhysicsBox = null;
  let dicePhysicsReady = null;
  let diceFxAudioCtx = null;
  let diceFxParticles = [];
  let diceFxRings = [];
  let diceFxRafId = 0;
  let diceFxLastTime = 0;
  let diceFxClearTimer = 0;
  let pendingDiceHistoryFx = '';

  function getDiceFxAudio() {
    if (!soundEnabled) return null;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return null;
    if (!diceFxAudioCtx) diceFxAudioCtx = new AudioCtx();
    if (diceFxAudioCtx.state === 'suspended') diceFxAudioCtx.resume().catch(() => {});
    return diceFxAudioCtx;
  }
  function playAceChime(chain = 1) {
    const ac = getDiceFxAudio();
    if (!ac) return;
    const now = ac.currentTime;
    const notes = chain >= 2
      ? [523.25, 659.25, 783.99, 1046.5, 1318.5]
      : [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((freq, i) => {
      const t = now + i * 0.065;
      const osc = ac.createOscillator();
      const gain = ac.createGain();
      osc.type = i % 2 === 0 ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(freq, t);
      osc.frequency.exponentialRampToValueAtTime(freq * 1.02, t + 0.35);
      gain.gain.setValueAtTime(0.001, t);
      gain.gain.exponentialRampToValueAtTime(0.16, t + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.52);
      osc.connect(gain);
      gain.connect(ac.destination);
      osc.start(t);
      osc.stop(t + 0.56);
    });
  }
  function playCritFailRattle() {
    const ac = getDiceFxAudio();
    if (!ac) return;
    const now = ac.currentTime;
    const osc = ac.createOscillator();
    const filter = ac.createBiquadFilter();
    const gain = ac.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(92, now);
    osc.frequency.exponentialRampToValueAtTime(34, now + 0.65);
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(280, now);
    gain.gain.setValueAtTime(0.22, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.72);
    osc.connect(filter);
    filter.connect(gain);
    gain.connect(ac.destination);
    osc.start(now);
    osc.stop(now + 0.75);
    const bufLen = Math.floor(ac.sampleRate * 0.08);
    const buf = ac.createBuffer(1, bufLen, ac.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < bufLen; i += 1) {
      data[i] = (Math.random() * 2 - 1) * (1 - i / bufLen);
    }
    [0, 0.08, 0.16, 0.25, 0.36].forEach((offset, idx) => {
      const t = now + offset;
      const src = ac.createBufferSource();
      src.buffer = buf;
      const bp = ac.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 600 + idx * 140;
      bp.Q.value = 2.4;
      const g = ac.createGain();
      g.gain.setValueAtTime(Math.max(0.04, 0.2 - idx * 0.025), t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.075);
      src.connect(bp);
      bp.connect(g);
      g.connect(ac.destination);
      src.start(t);
    });
  }
  function resizeDiceFxCanvas() {
    const stage = $('#dicePhysicsStage');
    const canvas = $('#diceFxCanvas');
    if (!stage || !canvas || stage.hidden) return;
    const rect = stage.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.max(1, Math.round(rect.width * dpr));
    canvas.height = Math.max(1, Math.round(rect.height * dpr));
    const ctx = canvas.getContext('2d');
    if (ctx) ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  function stepDiceFx(now) {
    const canvas = $('#diceFxCanvas');
    const stage = $('#dicePhysicsStage');
    if (!canvas || !stage) { diceFxRafId = 0; return; }
    const ctx = canvas.getContext('2d');
    if (!ctx) { diceFxRafId = 0; return; }
    const rect = stage.getBoundingClientRect();
    const dt = diceFxLastTime ? Math.min(0.05, (now - diceFxLastTime) / 1000) : 0.016;
    diceFxLastTime = now;
    ctx.clearRect(0, 0, rect.width, rect.height);
    diceFxRings = diceFxRings.filter(r => r.alpha > 0.02);
    diceFxRings.forEach(r => {
      r.r += (r.maxR - r.r) * Math.min(1, dt * 6.5);
      r.alpha *= Math.pow(0.04, dt);
      ctx.save();
      ctx.globalAlpha = Math.max(0, r.alpha);
      ctx.strokeStyle = r.color;
      ctx.lineWidth = r.width;
      ctx.beginPath();
      ctx.arc(r.x, r.y, r.r, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    });
    diceFxParticles = diceFxParticles.filter(p => p.life > 0);
    diceFxParticles.forEach(p => {
      p.life -= dt;
      p.vy += 260 * dt;
      p.vx *= Math.pow(0.35, dt);
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      const alpha = Math.max(0, Math.min(1, p.life / 0.55));
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.radius, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    });
    if (diceFxRings.length || diceFxParticles.length) {
      diceFxRafId = window.requestAnimationFrame(stepDiceFx);
    } else {
      diceFxRafId = 0;
      diceFxLastTime = 0;
      ctx.clearRect(0, 0, rect.width, rect.height);
    }
  }
  function spawnDiceFxBurst(kind) {
    const stage = $('#dicePhysicsStage');
    if (!stage || stage.hidden) return;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    resizeDiceFxCanvas();
    const rect = stage.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const cx = rect.width / 2;
    const cy = rect.height / 2;
    const baseCount = kind === 'crit' ? 42 : kind === 'double' ? 88 : 54;
    diceFxRings.push({
      x: cx, y: cy, r: 18,
      maxR: Math.max(rect.width, rect.height) * (kind === 'double' ? 0.62 : 0.48),
      alpha: 0.9,
      color: kind === 'crit' ? '#ef4444' : '#ffd466',
      width: kind === 'double' ? 6 : 4
    });
    if (kind === 'double') {
      diceFxRings.push({ x: cx, y: cy, r: 2, maxR: rect.width * 0.45, alpha: 0.85, color: '#eb766d', width: 3 });
    }
    const palette = kind === 'crit'
      ? ['#ef4444', '#dc2626', '#7f1d1d', '#fca5a5']
      : ['#ffd466', '#f1c876', '#eb766d', '#fff3c4'];
    for (let i = 0; i < baseCount; i += 1) {
      const angle = Math.random() * Math.PI * 2;
      const speed = (kind === 'crit' ? 80 : 120) + Math.random() * (kind === 'double' ? 320 : 230);
      diceFxParticles.push({
        x: cx,
        y: cy,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - (kind === 'crit' ? 20 : 60),
        radius: 2 + Math.random() * (kind === 'double' ? 5 : 3.8),
        life: 0.55 + Math.random() * 0.65,
        color: palette[Math.floor(Math.random() * palette.length)]
      });
    }
    if (!diceFxRafId) {
      diceFxLastTime = 0;
      diceFxRafId = window.requestAnimationFrame(stepDiceFx);
    }
  }
  function clearDiceFx() {
    if (diceFxClearTimer) { window.clearTimeout(diceFxClearTimer); diceFxClearTimer = 0; }
    if (diceFxRafId) { window.cancelAnimationFrame(diceFxRafId); diceFxRafId = 0; }
    diceFxParticles = [];
    diceFxRings = [];
    diceFxLastTime = 0;
    pendingDiceHistoryFx = '';
    const stage = $('#dicePhysicsStage');
    const flash = $('#diceFxFlash');
    const banner = $('#diceFxBanner');
    const canvas = $('#diceFxCanvas');
    if (stage) stage.classList.remove('state-ace', 'state-crit', 'shake-crit');
    if (flash) flash.classList.remove('ace-flash', 'double-ace-flash', 'crit-flash');
    if (banner) { banner.classList.remove('show-ace', 'show-crit'); banner.textContent = ''; }
    if (canvas) {
      const ctx = canvas.getContext('2d');
      if (ctx) ctx.clearRect(0, 0, canvas.width, canvas.height);
    }
  }
  function triggerDiceCelebration({ isCritFail, maxAces, silent = false }) {
    if (!isCritFail && maxAces <= 0) return;
    clearDiceFx();
    pendingDiceHistoryFx = isCritFail ? 'crit' : 'ace';
    if (!silent) {
      if (isCritFail) playCritFailRattle();
      else playAceChime(maxAces >= 2 ? 2 : 1);
    }
    const stage = $('#dicePhysicsStage');
    const flash = $('#diceFxFlash');
    const banner = $('#diceFxBanner');
    if (!stage || stage.hidden) return;
    if (flash) void flash.offsetWidth;
    if (isCritFail) {
      stage.classList.add('state-crit', 'shake-crit');
      if (flash) flash.classList.add('crit-flash');
      if (banner) { banner.textContent = '💀 CRIT FAIL'; banner.classList.add('show-crit'); }
      spawnDiceFxBurst('crit');
      diceFxClearTimer = window.setTimeout(() => {
        stage.classList.remove('state-crit', 'shake-crit');
        if (flash) flash.classList.remove('crit-flash');
        if (banner) { banner.classList.remove('show-crit'); banner.textContent = ''; }
        diceFxClearTimer = 0;
      }, 1800);
    } else {
      const isDouble = maxAces >= 2;
      stage.classList.add('state-ace');
      if (flash) flash.classList.add(isDouble ? 'double-ace-flash' : 'ace-flash');
      if (banner) { banner.textContent = isDouble ? `🔥 ACE! ×${maxAces}` : '✨ ACE!'; banner.classList.add('show-ace'); }
      spawnDiceFxBurst(isDouble ? 'double' : 'ace');
      diceFxClearTimer = window.setTimeout(() => {
        stage.classList.remove('state-ace');
        if (flash) flash.classList.remove('ace-flash', 'double-ace-flash');
        if (banner) { banner.classList.remove('show-ace'); banner.textContent = ''; }
        diceFxClearTimer = 0;
      }, 1400);
    }
  }
  window.addEventListener('resize', resizeDiceFxCanvas);

  const IS_POPOUT = new URLSearchParams(window.location.search).get('popout') === '1';
  const CHAT_ONLY = document.documentElement.classList.contains('chat-only');
  const CLUES_ONLY = document.documentElement.classList.contains('clues-only');
  function hostWindow() {
    if (document.documentElement.classList.contains('embedded') && window.parent !== window) return window.parent;
    if (IS_POPOUT && window.opener && !window.opener.closed) return window.opener;
    return null;
  }
  function isHostMessage(event) { return event.source === hostWindow(); }
  function postToHost(payload) {
    const host = hostWindow();
    if (host) host.postMessage(payload, '*');
  }

  const statusCatalogState = {
    items: [],
    byId: new Map(),
    loaded: false,
    loading: null,
  };
  let statusPickerState = { key: '', query: '', expandedId: '', escalateKey: '' };
  const statusExpandedChips = new Set();
  const STATUS_PRIORITY = ['shaken', 'incapacitation', 'bleeding_out', 'stunned', 'bound', 'entangled', 'panicked', 'exhausted', 'distracted', 'vulnerable', 'prone', 'breakdown'];
  const STATUS_VISIBLE_CAP = 3;
  function statusPriorityRank(id) {
    const idx = STATUS_PRIORITY.indexOf(String(id || '').toLowerCase());
    return idx >= 0 ? idx : STATUS_PRIORITY.length;
  }
  function sortStatuses(list) {
    return list.slice().sort((a, b) => statusPriorityRank(a.id) - statusPriorityRank(b.id));
  }

  function normalizeStatusList(value) {
    const rawList = Array.isArray(value)
      ? value
      : (typeof value === 'string' && value.trim() ? value.split(',') : []);
    const merged = new Map();
    rawList.forEach(entry => {
      let id = '';
      let count = 1;
      if (typeof entry === 'string') {
        const trimmed = entry.trim();
        if (!trimmed) return;
        const m = trimmed.match(/^([a-z0-9_-]+)(?:\s*[:x]\s*(\d+))?$/i);
        if (!m) return;
        id = m[1].toLowerCase();
        count = m[2] ? Math.max(1, parseInt(m[2], 10) || 1) : 1;
      } else if (entry && typeof entry === 'object') {
        id = String(entry.id || '').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '');
        count = Math.max(1, parseInt(entry.count, 10) || 1);
      }
      if (!id || id === 'wounds' || id === 'fatigued' || id === 'fatigue') return;
      merged.set(id, (merged.get(id) || 0) + count);
    });
    return Array.from(merged.entries()).map(([id, count]) => ({ id, count }));
  }

  function parseYamlStatuses(markdown) {
    const text = String(markdown || '').replace(/^\uFEFF/, '');
    const match = text.match(/^---\s*\n([\s\S]*?)\n---\s*\n?/);
    if (!match) return { hasStatuses: false, statuses: [] };
    const lines = match[1].split(/\r?\n/);
    const idx = lines.findIndex(line => /^statuses\s*:/i.test(line));
    if (idx < 0) return { hasStatuses: false, statuses: [] };
    const rest = lines[idx].replace(/^statuses\s*:\s*/i, '').trim();
    if (rest && rest !== '[]') {
      const inline = rest.replace(/^\[|\]$/g, '').trim();
      if (!inline) return { hasStatuses: true, statuses: [] };
      return {
        hasStatuses: true,
        statuses: normalizeStatusList(inline.split(',').map(s => s.trim().replace(/^['"]|['"]$/g, ''))),
      };
    }
    if (rest === '[]') return { hasStatuses: true, statuses: [] };
    const items = [];
    for (let i = idx + 1; i < lines.length; i += 1) {
      const line = lines[i];
      if (!line.trim()) continue;
      if (!/^\s+/.test(line)) break;
      const itemMatch = line.match(/^\s*-\s*(.+)$/);
      if (itemMatch) {
        const rawItem = itemMatch[1].trim().replace(/^['"]|['"]$/g, '');
        if (rawItem) items.push(rawItem);
      }
    }
    return { hasStatuses: true, statuses: normalizeStatusList(items) };
  }

  function statusesSignature(list) {
    return normalizeStatusList(list).map(s => `${s.id}:${s.count}`).join(',');
  }

  function setStatusItems(raw) {
    const items = (Array.isArray(raw) ? raw : (Array.isArray(raw?.statuses) ? raw.statuses : []))
      .filter(item => item && item.id)
      .map(item => ({
        ...item,
        id: String(item.id).trim().toLowerCase(),
        label: String(item.label || item.id).trim(),
        category: String(item.category || 'condition').trim().toLowerCase(),
        icon: String(item.icon || '•').trim(),
        stackable: Boolean(item.stackable),
        summary: String(item.summary || '').trim(),
        defaultSource: String(item.defaultSource || '').trim(),
        sources: Array.isArray(item.sources) ? item.sources.filter(s => s && s.source) : [],
      }))
      .filter(item => !['wounds', 'fatigued', 'fatigue'].includes(item.id));
    statusCatalogState.items = items;
    statusCatalogState.byId = new Map(items.map(item => [item.id, item]));
    statusCatalogState.loaded = true;
    return items;
  }

  function getStatusDef(id) {
    return statusCatalogState.byId.get(String(id || '').trim().toLowerCase()) || null;
  }

  function parseStatusSource(sourceStr) {
    const raw = String(sourceStr || '').trim();
    if (!raw) return null;
    const [pathPart, queryPart = ''] = raw.split('?');
    const match = pathPart.match(/^([^/]+)\/(\d+)$/);
    if (!match) return null;
    const params = new URLSearchParams(queryPart);
    return { tab: match[1], page: Number(match[2]), highlightText: params.get('highlight') || '' };
  }

  function openStatusRulebookSource(sourceStr) {
    const parsed = parseStatusSource(sourceStr);
    if (!parsed) return false;
    postToHost({
      type: 'gm-open-rules-reference',
      tab: parsed.tab,
      page: parsed.page,
      highlightText: parsed.highlightText,
    });
    return true;
  }

  function formatStatusCategoryLabel(category) {
    const labels = {
      condition: 'Conditions',
      damage: 'Damage & Incapacitation',
      restraint: 'Restraints',
      fatigue: 'Fatigue',
      fear: 'Fear',
      setting: 'Setting-Specific',
    };
    return labels[category] || (category ? category.charAt(0).toUpperCase() + category.slice(1) : 'Statuses');
  }

  async function loadStatusCatalog(force = false) {
    if (statusCatalogState.loaded && !force) return statusCatalogState.items;
    if (statusCatalogState.loading && !force) return statusCatalogState.loading;
    statusCatalogState.loading = (async () => {
      try {
        const hostStatuses = parentGM()?.statuses;
        if (hostStatuses) {
          const items = force && typeof hostStatuses.reload === 'function'
            ? await hostStatuses.reload()
            : await hostStatuses.readyPromise;
          if (Array.isArray(items) && items.length) {
            setStatusItems(items);
            return statusCatalogState.items;
          }
        }
      } catch (_) {}
      if (!hostWindow()?.GM_LAN_MODE && parentGM()?.data?.getStatus?.().mode !== 'lan') {
        try {
          const response = await fetch(`../data/statuses.json?t=${Date.now()}`, { cache: 'no-store' });
          if (response.ok) {
            const parsed = await response.json();
            setStatusItems(parsed);
            return statusCatalogState.items;
          }
        } catch (_) {}
      }
      return statusCatalogState.items;
    })().finally(() => {
      statusCatalogState.loading = null;
    });
    return statusCatalogState.loading;
  }

  function loadState() {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY));
      if (saved && Array.isArray(saved.combatants)) {
        hasSavedToolsState = true;
        return {
        round: Number(saved.round) || 0,
        combatants: saved.combatants.filter(item => item && typeof item === 'object').map(item => {
          const entityType = item.entityType === 'monster' ? 'monster' : 'character';
          const count = Number(item.count);
          const normalizedCount = Number.isFinite(count) ? Math.max(0, Math.trunc(count)) : 1;
          return {
            ...item,
            entityType,
            wildcard: entityType === 'monster' ? Boolean(item.wildcard) : true,
            shaken: Boolean(item.shaken),
            noteShaken: typeof item.noteShaken==='boolean' ? item.noteShaken : null,
            bennies: entityType === 'monster' ? 0 : (Number(item.bennies) || 0),
            count: normalizedCount,
            extraShaken: Array.isArray(item.extraShaken) ? item.extraShaken.map(Boolean) : Array.from({length:normalizedCount},()=>Boolean(item.shaken)),
            statuses: Array.isArray(item.statuses)
              ? normalizeStatusList(item.statuses)
              : (item.shaken ? [{ id: 'shaken', count: 1 }] : []),
            extraStatuses: Array.isArray(item.extraStatuses)
              ? item.extraStatuses.map(entry => normalizeStatusList(entry))
              : Array.from({length:normalizedCount}, (_, idx) => {
                  const wasShaken = Array.isArray(item.extraShaken) ? Boolean(item.extraShaken[idx]) : Boolean(item.shaken);
                  return wasShaken ? [{ id: 'shaken', count: 1 }] : [];
                }),
            documentPath: String(item.documentPath || ''),
          };
        }),
        activeId: saved.activeId || null,
        initiativeDeck: saved.initiativeDeck || null,
        extraDeck: Array.isArray(saved.extraDeck) ? saved.extraDeck : shuffledDeck(),
        extraDiscard: Array.isArray(saved.extraDiscard) ? saved.extraDiscard : [],
        cardDraws: Array.isArray(saved.cardDraws) ? saved.cardDraws : [],
        activeToolPanel: ['initiative','dice','deck','adventure-deck','chase','dramatic','clues','external-links'].includes(saved.activeToolPanel) ? saved.activeToolPanel : 'initiative',
        chase: normalizeChase(saved.chase),
        dramaticTask: normalizeDramaticTask(saved.dramaticTask),
        adventureDeck: normalizeAdventureDeck(saved.adventureDeck),
        updatedAt: Number(saved.updatedAt) || 0
        };
      }
    } catch (_) { /* start a fresh table if saved data is invalid */ }
    return {round:0,combatants:[],activeId:null,initiativeDeck:null,extraDeck:shuffledDeck(),extraDiscard:[],cardDraws:[],activeToolPanel:'initiative',chase:normalizeChase(null),dramaticTask:normalizeDramaticTask(null),adventureDeck:normalizeAdventureDeck(null)};
  }
  function normalizeAdventureDeck(raw) {
    if (window.AdventureDeckCatalog?.normalizeState) {
      return window.AdventureDeckCatalog.normalizeState(raw);
    }
    return { selectedSets: ['SWADE Core'], cardsPerPlayer: 1, deck: [], players: [], discard: [] };
  }
  function normalizeDramaticTask(task) {
    const source = task && typeof task === 'object' ? task : {};
    const targetTokens = Math.max(1, Math.min(100, Math.trunc(Number(source.targetTokens) || 4)));
    const maxRounds = Math.max(1, Math.min(20, Math.trunc(Number(source.maxRounds) || 3)));
    const actions = Array.isArray(source.actions) ? source.actions
      .filter(action => action && [1, 2].includes(Number(action.tokens)))
      .slice(-200)
      .map(action => ({tokens:Number(action.tokens),round:Math.max(1,Math.min(maxRounds,Math.trunc(Number(action.round)||1)))})) : [];
    const tokens = actions.reduce((sum, action) => sum + action.tokens, 0);
    const status = ['setup','active','complete','expired'].includes(source.status) ? source.status : 'setup';
    const participants = Array.isArray(source.participants) ? source.participants
      .filter(item => item && typeof item.name === 'string' && item.name.trim())
      .map(item => ({
        id: String(item.id || `${Date.now()}-${Math.random()}`),
        name: item.name.trim().slice(0, 32),
        card: item.card && typeof item.card === 'object' ? item.card : null
      })) : [];
    const cardDeck = source.cardDeck && Array.isArray(source.cardDeck.draw) && Array.isArray(source.cardDeck.discard)
      ? source.cardDeck : {draw:shuffledDeck(),discard:[]};
    return {
      title:String(source.title || '').slice(0,80),
      targetTokens,
      maxRounds,
      currentRound:Math.max(0,Math.min(maxRounds,Math.trunc(Number(source.currentRound)||0))),
      actions,
      tokens,
      participants,
      cardDeck,
      status:tokens >= targetTokens && status === 'active' ? 'complete' : status
    };
  }
  function normalizeChase(chase) {
    const source = chase && typeof chase === 'object' ? chase : {};
    const usedColors = new Set();
    const participants = Array.isArray(source.participants) ? source.participants.filter(item => item && typeof item.name === 'string').map((item,index) => {
      const storedColor = CHASE_TOKEN_COLORS.includes(item.color) && !usedColors.has(item.color) ? item.color : '';
      const color = storedColor || CHASE_TOKEN_COLORS.find(candidate => !usedColors.has(candidate)) || CHASE_TOKEN_COLORS[index % CHASE_TOKEN_COLORS.length];
      usedColors.add(color);
      return {
        id: item.id || `${Date.now()}-${Math.random()}`,
        name: item.name.slice(0, 32),
        card: item.card || null,
        color,
        position: Number.isFinite(Number(item.position)) ? Math.max(0, Math.min(8, Math.trunc(Number(item.position)))) : (item.side === 'pursuit' ? 0 : 8)
      };
    }) : [];
    return {
      round: Math.max(0, Math.trunc(Number(source.round) || 0)),
      participants,
      trackCards: Array.isArray(source.trackCards) && source.trackCards.length === 9 ? source.trackCards : shuffledDeck().slice(0, 9),
      deck: source.deck && Array.isArray(source.deck.draw) && Array.isArray(source.deck.discard) ? source.deck : null,
    };
  }
  function beginCardDealAnimation(ids, jokerIds = []) {
    playSound('card-place');
    const sequence = ++cardDealSequence;
    const orderedIds = [...new Set(ids || [])];
    cardDealAnimationIds = new Set(orderedIds);
    cardDealAnimationOrder = new Map(orderedIds.map((id, index) => [id, index]));
    if (cardDealTimer) window.clearTimeout(cardDealTimer);
    cardDealTimer = window.setTimeout(() => {
      if (sequence !== cardDealSequence) return;
      cardDealAnimationIds.clear();
      cardDealAnimationOrder.clear();
    }, 1700);

    activeJokerRevealIds = [...jokerIds];
  }
  function loadSoundPreference() {
    try { return localStorage.getItem(SOUND_KEY) !== 'false'; } catch { return true; }
  }
  function syncSoundToggle() {
    const button = $('#soundToggle');
    if (!button) return;
    const icon = soundEnabled ? '🔊' : '🔇';
    button.innerHTML = IS_POPOUT ? icon : `${icon} <span>Sound ${soundEnabled ? 'on' : 'off'}</span>`;
    button.title = `Turn sounds ${soundEnabled ? 'off' : 'on'}`;
    button.setAttribute('aria-pressed', String(soundEnabled));
    button.setAttribute('aria-label', button.title);
  }
  function playSound(name) {
    if (!soundEnabled) return;
    const source = `../sounds/${name}.wav`;
    let player = soundPlayers.get(name);
    try {
      if (!player) { player = new Audio(source); player.volume = 0.45; soundPlayers.set(name, player); }
      else player = player.cloneNode();
      const playback = player.play();
      playback?.catch?.(() => {});
    } catch { /* optional sound failure must not affect gameplay */ }
  }
  function stableJson(value) {
    if (value === null || typeof value !== 'object') return JSON.stringify(value);
    if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
    const keys = Object.keys(value).sort();
    return `{${keys.map(k => `${JSON.stringify(k)}:${stableJson(value[k])}`).join(',')}}`;
  }
  function pushLanToolsState(lan, force = false) {
    if (!lan?.me || lan.me.role !== 'gm' || CHAT_ONLY) return Promise.resolve();
    const signature = stableJson(state);
    if (!force && signature === lastPublishedToolsSignature) return Promise.resolve();
    lastPublishedToolsSignature = signature;
    return lan.api('/api/tools', { method: 'PUT', body: JSON.stringify({ state }) }).catch(() => {
      if (lastPublishedToolsSignature === signature) lastPublishedToolsSignature = '';
    });
  }
  function pushStaticToolsState(data) {
    const conn = data?.getStatus?.() || {};
    if (!conn.connected || conn.readOnly || typeof data?.writeFile !== 'function') return Promise.resolve();
    const signature = stableJson(state);
    if (signature === lastStaticToolsSignature) return Promise.resolve();
    lastStaticToolsSignature = signature;
    return data.writeFile(TOOLS_DATA_FILE, JSON.stringify(state, null, 2) + '\n').catch(() => {
      if (lastStaticToolsSignature === signature) lastStaticToolsSignature = '';
    });
  }
  async function syncStaticToolsFromDataFolder() {
    if (CHAT_ONLY || CLUES_ONLY) return;
    const gm = parentGM();
    if (gm?.lan?.me) return; // LAN mode syncs through /api/tools.
    const data = gm?.data;
    const conn = data?.getStatus?.() || {};
    if (!conn.connected || typeof data?.readFile !== 'function') return;
    try {
      const raw = await data.readFile(TOOLS_DATA_FILE);
      if (raw !== null && raw !== undefined) {
        const remote = typeof raw === 'string' ? JSON.parse(raw) : raw;
        if (remote && Array.isArray(remote.combatants)) {
          const remoteUpdatedAt = Number(remote.updatedAt) || 0;
          const localUpdatedAt = Number(state.updatedAt) || 0;
          if (!hasSavedToolsState || remoteUpdatedAt > localUpdatedAt) {
            state = {
              ...remote,
              chase: normalizeChase(remote.chase),
              dramaticTask: normalizeDramaticTask(remote.dramaticTask),
              adventureDeck: normalizeAdventureDeck(remote.adventureDeck),
              updatedAt: remoteUpdatedAt,
            };
            hasSavedToolsState = true;
            try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch (_) {}
            lastStaticToolsSignature = stableJson(state);
            setToolPanel(state.activeToolPanel || 'initiative', false);
            render();
            updateDiceControls();
            notifyAdventureDeckChanged();
            return;
          }
          if (localUpdatedAt > remoteUpdatedAt && !conn.readOnly) {
            await pushStaticToolsState(data);
            return;
          }
          lastStaticToolsSignature = stableJson(remote);
          return;
        }
      }
      if (hasSavedToolsState && !conn.readOnly) {
        await pushStaticToolsState(data);
      }
    } catch (_) { /* ignore missing or invalid data file in static mode */ }
  }
  function save() {
    if (CHAT_ONLY || CLUES_ONLY) return;
    state.updatedAt = Date.now();
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch (_) { /* app remains usable if storage is unavailable */ }
    const gm = parentGM();
    const lan = gm?.lan;
    if (lan?.me?.role === 'gm') {
      clearTimeout(lanToolsSaveTimer);
      lanToolsSaveTimer = setTimeout(() => pushLanToolsState(lan), 180);
      return;
    }
    if (!lan?.me) {
      const data = gm?.data;
      const conn = data?.getStatus?.() || {};
      if (conn.connected && !conn.readOnly && typeof data?.writeFile === 'function') {
        clearTimeout(staticToolsSaveTimer);
        staticToolsSaveTimer = setTimeout(() => pushStaticToolsState(data), 250);
      }
    }
  }
  let lastPublishedToolsSignature = '';
  let lastStaticToolsSignature = '';
  let lanToolsSaveTimer = 0;
  let staticToolsSaveTimer = 0;
  let lanToolsInitialPublishTimer = 0;
  let lanToolsInitRetry = 0;
  let playerViewingPanel = '';
  let lastRemoteToolPanel = '';
  function applyRemoteToolsState(remote, keepPlayerPanel = false) {
    if (!remote || !Array.isArray(remote.combatants)) return false;
    const isPlayer = parentGM()?.lan?.me?.role === 'player';
    const localPanel = isPlayer
      ? (CHAT_ONLY ? 'chat' : (playerViewingPanel || document.body.dataset.activeToolPanel || 'initiative'))
      : (remote.activeToolPanel || 'initiative');
    try { state = JSON.parse(JSON.stringify(remote)); } catch { return false; }
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch (_) {}
    setToolPanel(isPlayer ? localPanel : (CHAT_ONLY ? 'chat' : (state.activeToolPanel || 'initiative')), false);
    render();
    updateDiceControls();
    notifyAdventureDeckChanged();
    return true;
  }
  function setLanPlayerControls() {
    document.body.classList.add('lan-player');
    const readOnlyPanels = ['initiativePanel', 'dramaticPanel'];
    const disablePanelControls = panel => panel.querySelectorAll('button, input, select, textarea').forEach(control => {
      control.disabled = true;
      control.tabIndex = -1;
    });
    const observeReadOnlyControls = panel => {
      disablePanelControls(panel);
      new MutationObserver(() => disablePanelControls(panel)).observe(panel, { childList: true, subtree: true });
    };
    readOnlyPanels.forEach(id => {
      const panel = document.getElementById(id);
      if (!panel) return;
      panel.inert = true;
      panel.setAttribute('aria-disabled', 'true');
      observeReadOnlyControls(panel);
    });
    const adventureDeckPanel = document.getElementById('adventureDeckPanel');
    if (adventureDeckPanel) {
      // Keep interactive controls disabled without making the panel inert so
      // players can still expand the Rules disclosure.
      observeReadOnlyControls(adventureDeckPanel);
    }
    const chasePanel = document.getElementById('chasePanel');
    if (chasePanel) {
      const disableChaseEditControls = () => {
        chasePanel.querySelectorAll('#chaseAddForm input, #chaseAddForm button, #dealChaseCards, #resetChase, #chaseParticipantList button, #chaseParticipantList input, #chaseParticipantList select').forEach(control => {
          control.disabled = true;
          control.tabIndex = -1;
        });
      };
      disableChaseEditControls();
      const participantList = document.getElementById('chaseParticipantList');
      if (participantList) new MutationObserver(disableChaseEditControls).observe(participantList, { childList: true, subtree: true });
    }
    const reshuffleDeckBtn = document.getElementById('reshuffleDrawDeck');
    if (reshuffleDeckBtn) { reshuffleDeckBtn.disabled = true; reshuffleDeckBtn.hidden = true; reshuffleDeckBtn.tabIndex = -1; }
    const deckDisplayBtn = document.getElementById('deckDisplayToggle');
    if (deckDisplayBtn) { deckDisplayBtn.disabled = true; deckDisplayBtn.hidden = true; deckDisplayBtn.tabIndex = -1; }
    document.querySelectorAll('.tool-tabs [data-tool-panel]').forEach(button => {
      button.disabled = false;
    });
    const resetButton = document.getElementById('resetToolsTabButton');
    if (resetButton) { resetButton.disabled = true; resetButton.tabIndex = -1; }
  }
  async function initializeLanToolsSync() {
    const lan = parentGM()?.lan;
    if (!lan?.me) {
      if (!lanToolsInitRetry) {
        try {
          const response = await fetch('/api/status', { cache: 'no-store' });
          const status = response.ok ? await response.json() : {};
          if (Object.prototype.hasOwnProperty.call(status, 'configured')) {
            lanToolsInitRetry = window.setInterval(() => {
              const current = parentGM()?.lan;
              if (!current?.me) return;
              window.clearInterval(lanToolsInitRetry);
              lanToolsInitRetry = 0;
              initializeLanToolsSync();
            }, 200);
          }
        } catch {}
      }
      return;
    }
    document.body.classList.add('lan-session');
    initializeLanChatSync();
    if (CHAT_ONLY) return;
    if (lan.me.role === 'player') {
      setLanPlayerControls();
      initializeExternalLinks();
    }
    initializeDiceHistorySync();
    try {
      const result = await lan.api('/api/tools');
      if (result.state && Array.isArray(result.state.combatants)) {
        const remoteUpdatedAt = Number(result.state.updatedAt) || 0;
        const localUpdatedAt = Number(state.updatedAt) || 0;
        if (lan.me.role === 'gm' && hasSavedToolsState && localUpdatedAt >= remoteUpdatedAt) {
          await pushLanToolsState(lan, true);
        } else {
          applyRemoteToolsState(result.state, lan.me.role === 'player');
          lastRemoteToolPanel = result.state.activeToolPanel || 'initiative';
          lastPublishedToolsSignature = stableJson(result.state);
        }
      } else if (lan.me.role === 'gm') {
        await pushLanToolsState(lan, true);
      } else {
        state = { round: 0, combatants: [], activeId: null, initiativeDeck: null, extraDeck: shuffledDeck(), extraDiscard: [], cardDraws: [], activeToolPanel: 'initiative', chase: normalizeChase(null), dramaticTask: normalizeDramaticTask(null) };
        render(); setToolPanel('initiative', false);
      }
    } catch {}
    if (lan.me.role === 'gm') {
      clearTimeout(lanToolsInitialPublishTimer);
      lanToolsInitialPublishTimer = window.setTimeout(() => {
        const currentLan = parentGM()?.lan;
        if (currentLan?.me?.role === 'gm') pushLanToolsState(currentLan);
      }, 800);
    }
    window.setInterval(async () => {
      try {
        const result = await lan.api('/api/tools');
        const remote = result.state;
        if (!remote || !Array.isArray(remote.combatants)) return;
        const remoteSig = stableJson(remote);
        if (lan.me.role === 'gm') {
          // Merge server-stamped deck draws before the GM poll publishes local state, so player
          // draws made via /api/deck-draw are never clobbered by a stale GM snapshot.
          const remoteDeckUpdated = Number(remote.deckUpdatedAt) || 0;
          const localDeckUpdated = Number(state.deckUpdatedAt) || 0;
          if (remoteDeckUpdated > localDeckUpdated) {
            state.extraDeck = Array.isArray(remote.extraDeck) ? remote.extraDeck : state.extraDeck;
            state.extraDiscard = Array.isArray(remote.extraDiscard) ? remote.extraDiscard : state.extraDiscard;
            state.cardDraws = Array.isArray(remote.cardDraws) ? remote.cardDraws : state.cardDraws;
            state.deckUpdatedAt = remoteDeckUpdated;
            save();
            render();
            lastPublishedToolsSignature = stableJson(state);
            return;
          }
          // Same timestamp guard for player chase token moves made via /api/chase-move.
          const remoteChaseUpdated = Number(remote.chaseUpdatedAt) || 0;
          const localChaseUpdated = Number(state.chaseUpdatedAt) || 0;
          if (remoteChaseUpdated > localChaseUpdated && remote.chase && typeof remote.chase === 'object') {
            state.chase = remote.chase;
            state.chaseUpdatedAt = remoteChaseUpdated;
            save();
            render();
            lastPublishedToolsSignature = stableJson(state);
            return;
          }
          const localSig = stableJson(state);
          if (remoteSig !== localSig) {
            pushLanToolsState(lan, true);
          } else {
            lastPublishedToolsSignature = remoteSig;
          }
          return;
        }
        const remotePanel = remote.activeToolPanel || 'initiative';
        // The GM's active tab is presentation state for the GM only. Keep it
        // out of player comparisons so shared content updates never switch a
        // player's locally selected tab.
        const localComparable = lan.me.role === 'player'
          ? { ...state, activeToolPanel: remotePanel }
          : state;
        if (remoteSig !== stableJson(localComparable)) {
          applyRemoteToolsState(remote, lan.me.role === 'player');
        }
        lastRemoteToolPanel = remotePanel;
      } catch {}
    }, 1200);
  }
  function parentGM() {
    try { return hostWindow()?.GM || null; } catch (_) { return null; }
  }
  const playerToolActionGuard = event => {
    if (parentGM()?.lan?.me?.role !== 'player') return;
    if (event.type === 'click' && event.target?.closest?.('#adventureDeckPanel .adventure-rules-details summary')) return;
    if (event.target?.closest?.('#deckPanel') && !event.target?.closest?.('#reshuffleDrawDeck, #deckDisplayToggle')) return;
    if (event.target?.closest?.('#chaseTrack')) return;
    if (!event.target?.closest?.('#initiativePanel, #deckPanel, #adventureDeckPanel, #chasePanel, #dramaticPanel')) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  };
  document.addEventListener('click', playerToolActionGuard, true);
  document.addEventListener('submit', playerToolActionGuard, true);
  function normalizeExternalLink(value) {
    if (!value || typeof value !== 'object') return null;
    const name = String(value.name || '').trim().slice(0, 80);
    const description = String(value.description || '').trim().slice(0, 180);
    let parsedUrl;
    try { parsedUrl = new URL(String(value.url || '').trim()); } catch { return null; }
    if (!name || !description || !['http:', 'https:'].includes(parsedUrl.protocol)) return null;
    const id = String(value.id || window.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`);
    return { id, name, url: parsedUrl.href, description };
  }
  function parseExternalLinks(raw) {
    try {
      const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
      const links = Array.isArray(parsed) ? parsed : parsed?.links;
      if (!Array.isArray(links)) return null;
      return links.map(normalizeExternalLink).filter(Boolean);
    } catch { return null; }
  }
  function externalLinksTimestamp(raw) {
    try {
      const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
      const value = Number(parsed?.updatedAt || 0);
      return Number.isFinite(value) ? value : 0;
    } catch { return 0; }
  }
  function saveExternalLinksBackup() {
    try { localStorage.setItem(EXTERNAL_LINKS_KEY, JSON.stringify({ version: 1, updatedAt: externalLinksUpdatedAt, links: externalLinks })); }
    catch { /* the connected data folder remains available if browser storage is full */ }
  }
  function setExternalLinkStatus(message, kind = '') {
    const status = $('#externalLinkStatus');
    if (!status) return;
    status.textContent = message;
    status.dataset.state = kind;
  }
  async function persistExternalLinks() {
    externalLinksUpdatedAt = Date.now();
    saveExternalLinksBackup();
    const data = parentGM()?.data;
    const connection = data?.getStatus?.() || {};
    if (!connection.connected) {
      setExternalLinkStatus('Saved in this browser. Connect a writable data folder to share links across devices.', 'browser');
      return;
    }
    if (connection.readOnly) {
      setExternalLinkStatus('Browser backup saved. The connected server data is read-only.', 'browser');
      return;
    }
    try {
      await data.writeFile(EXTERNAL_LINKS_FILE, JSON.stringify({ version: 1, updatedAt: externalLinksUpdatedAt, links: externalLinks }, null, 2) + '\n');
      setExternalLinkStatus('Saved to the data folder and backed up in this browser.', 'saved');
    } catch (error) {
      setExternalLinkStatus(`Browser backup saved, but the data folder could not be updated: ${error?.message || error}`, 'error');
    }
  }
  function createExternalLinkButton(text, label, className = 'external-link-action') {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = className;
    button.textContent = text;
    button.setAttribute('aria-label', label);
    button.title = label;
    return button;
  }
  function moveExternalLink(index, delta) {
    const next = index + delta;
    if (next < 0 || next >= externalLinks.length) return;
    [externalLinks[index], externalLinks[next]] = [externalLinks[next], externalLinks[index]];
    renderExternalLinks();
    persistExternalLinks();
  }
  function renderExternalLinks() {
    const list = $('#externalLinkList');
    if (!list) return;
    list.replaceChildren();
    if (!externalLinks.length) {
      const empty = document.createElement('p');
      empty.className = 'external-link-empty';
      empty.textContent = 'No external links yet. Add one above.';
      list.appendChild(empty);
      return;
    }
    externalLinks.forEach((link, index) => {
      const row = document.createElement('article');
      row.className = 'external-link-row';
      const handle = createExternalLinkButton('⠿', `Drag to reorder ${link.name}`, 'external-link-drag-handle');
      handle.draggable = window.matchMedia?.('(pointer:fine)').matches ?? true;
      handle.addEventListener('dragstart', (event) => {
        if (!handle.draggable) return;
        row.classList.add('is-dragging');
        list.dataset.draggedLinkId = link.id;
        if (event.dataTransfer) {
          event.dataTransfer.effectAllowed = 'move';
          event.dataTransfer.setData('text/plain', link.id);
        }
      });
      handle.addEventListener('dragend', () => {
        row.classList.remove('is-dragging');
        list.dataset.draggedLinkId = '';
        list.querySelectorAll('.drag-over').forEach(item => item.classList.remove('drag-over'));
      });
      row.addEventListener('dragover', (event) => {
        if (!list.dataset.draggedLinkId || list.dataset.draggedLinkId === link.id) return;
        event.preventDefault();
        if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
        row.classList.add('drag-over');
      });
      row.addEventListener('dragleave', (event) => {
        if (!row.contains(event.relatedTarget)) row.classList.remove('drag-over');
      });
      row.addEventListener('drop', (event) => {
        event.preventDefault();
        row.classList.remove('drag-over');
        const draggedId = event.dataTransfer?.getData('text/plain') || list.dataset.draggedLinkId;
        const from = externalLinks.findIndex(item => item.id === draggedId);
        const to = externalLinks.findIndex(item => item.id === link.id);
        if (from < 0 || to < 0 || from === to) return;
        const [moved] = externalLinks.splice(from, 1);
        const insertAt = event.clientY >= row.getBoundingClientRect().top + row.offsetHeight / 2 ? to + (from < to ? 0 : 1) : to - (from < to ? 1 : 0);
        externalLinks.splice(Math.max(0, Math.min(externalLinks.length, insertAt)), 0, moved);
        renderExternalLinks();
        persistExternalLinks();
      });

      const copy = document.createElement('div');
      copy.className = 'external-link-copy';
      const anchor = document.createElement('a');
      anchor.className = 'external-link-name';
      anchor.href = link.url;
      anchor.target = '_blank';
      anchor.rel = 'noopener noreferrer';
      anchor.textContent = link.name;
      anchor.title = `${link.name} — opens in a new window`;
      const description = document.createElement('p');
      description.textContent = link.description;
      const urlLabel = document.createElement('small');
      urlLabel.textContent = link.url;
      copy.append(anchor, description, urlLabel);

      const controls = document.createElement('div');
      controls.className = 'external-link-controls';
      const up = createExternalLinkButton('↑', `Move ${link.name} up`);
      up.disabled = index === 0;
      up.addEventListener('click', () => moveExternalLink(index, -1));
      const down = createExternalLinkButton('↓', `Move ${link.name} down`);
      down.disabled = index === externalLinks.length - 1;
      down.addEventListener('click', () => moveExternalLink(index, 1));
      const edit = createExternalLinkButton('Edit', `Edit ${link.name}`);
      edit.addEventListener('click', () => editExternalLink(row, link));
      const remove = createExternalLinkButton('Delete', `Delete ${link.name}`, 'external-link-action is-danger');
      remove.addEventListener('click', async () => {
        externalLinks = externalLinks.filter(item => item.id !== link.id);
        renderExternalLinks();
        await persistExternalLinks();
      });
      controls.append(up, down, edit, remove);
      row.append(handle, copy, controls);
      list.appendChild(row);
    });
  }
  function editExternalLink(row, link) {
    row.classList.add('is-editing');
    row.replaceChildren();
    const form = document.createElement('form');
    form.className = 'external-link-edit-form';
    const fields = [
      { key: 'name', label: 'Link name', value: link.name, type: 'text', max: 80 },
      { key: 'url', label: 'URL', value: link.url, type: 'url' },
      { key: 'description', label: 'Brief description', value: link.description, type: 'text', max: 180 },
    ];
    const inputs = {};
    fields.forEach(field => {
      const label = document.createElement('label');
      label.textContent = field.label;
      const input = document.createElement('input');
      input.type = field.type;
      input.value = field.value;
      if (field.max) input.maxLength = field.max;
      input.required = true;
      label.appendChild(input);
      form.appendChild(label);
      inputs[field.key] = input;
    });
    const actions = document.createElement('div');
    actions.className = 'external-link-edit-actions';
    const saveButton = document.createElement('button');
    saveButton.type = 'submit';
    saveButton.className = 'button button-primary';
    saveButton.textContent = 'Save';
    const cancelButton = createExternalLinkButton('Cancel', 'Cancel editing');
    cancelButton.addEventListener('click', () => renderExternalLinks());
    actions.append(saveButton, cancelButton);
    form.appendChild(actions);
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const updated = normalizeExternalLink({ id: link.id, name: inputs.name.value, url: inputs.url.value, description: inputs.description.value });
      if (!updated) {
        setExternalLinkStatus('Enter a name, an http(s) URL, and a brief description.', 'error');
        return;
      }
      const index = externalLinks.findIndex(item => item.id === link.id);
      if (index >= 0) externalLinks[index] = updated;
      renderExternalLinks();
      await persistExternalLinks();
    });
    row.appendChild(form);
    inputs.name.focus();
  }
  async function initializeExternalLinks() {
    let backup = null;
    let backupRaw = null;
    try { backupRaw = localStorage.getItem(EXTERNAL_LINKS_KEY); backup = parseExternalLinks(backupRaw); } catch { backup = null; }
    const backupUpdatedAt = externalLinksTimestamp(backupRaw);
    const data = parentGM()?.data;
    const connection = data?.getStatus?.() || {};
    if (connection.connected) {
      try {
        const stored = await data.readFile(EXTERNAL_LINKS_FILE);
        if (stored !== null) {
          const parsed = parseExternalLinks(stored);
          const dataUpdatedAt = externalLinksTimestamp(stored);
          if (parsed && (!backup || dataUpdatedAt >= backupUpdatedAt)) {
            externalLinks = parsed;
            externalLinksUpdatedAt = dataUpdatedAt;
            saveExternalLinksBackup();
            renderExternalLinks();
            setExternalLinkStatus(connection.readOnly ? 'Loaded from the connected data folder. Browser backup is up to date.' : 'Loaded from the data folder; browser backup is up to date.', 'saved');
            return;
          } else if (parsed && backup && backupUpdatedAt > dataUpdatedAt) {
            externalLinks = backup;
            externalLinksUpdatedAt = backupUpdatedAt;
            renderExternalLinks();
            if (!connection.readOnly) await persistExternalLinks();
            else {
              saveExternalLinksBackup();
              setExternalLinkStatus('Loaded the newer browser backup. The connected server data is read-only.', 'browser');
            }
            return;
          }
        }
      } catch (error) {
        setExternalLinkStatus(`Could not read the data folder; using the browser backup: ${error?.message || error}`, 'error');
      }
    }
    externalLinks = backup || DEFAULT_EXTERNAL_LINKS.map(link => ({ ...link }));
    externalLinksUpdatedAt = backupUpdatedAt;
    saveExternalLinksBackup();
    renderExternalLinks();
    if (connection.connected && !connection.readOnly) await persistExternalLinks();
    else if (!$('#externalLinkStatus')?.textContent) setExternalLinkStatus(connection.readOnly ? 'Using this browser’s backup. Server data is read-only.' : 'Using this browser’s backup. Connect a writable data folder to share links across devices.', 'browser');
  }
  function normalizePortraitReference(value){
    const source=String(value||'').trim();
    if(!source)return {direct:'',path:''};
    if(/^(?:https?:\/\/|blob:)/i.test(source)||/^data:image\/(?:png|jpe?g|gif|webp|avif);base64,/i.test(source))return {direct:source,path:''};
    if(/^(?:javascript|file):/i.test(source))return {direct:'',path:''};
    let path=source.replace(/\\/g,'/').replace(/^\.\//,'').replace(/^\/+/, '');
    if(/^data\//i.test(path))path=path.slice(5);
    if(!path||path.split('/').some(part=>part==='..'))return {direct:'',path:''};
    return {direct:'',path};
  }
  function attachPortraitSource(container,image,portraitPath){
    const {direct,path}=normalizePortraitReference(portraitPath);
    container.dataset.portraitPath=String(portraitPath||'');
    if(!image.dataset.portraitEventsReady){
      image.addEventListener('load',()=>{container.classList.add('has-image');if(initiativeDisplayVisible)broadcastDisplayInitiative();});
      image.addEventListener('error',()=>container.classList.remove('has-image'));
      image.dataset.portraitEventsReady='true';
    }
    if(direct){
      image.dataset.resolvedPortraitUrl=direct;
      if(image.src!==direct)image.src=direct;
      if(image.complete&&image.naturalWidth)container.classList.add('has-image');
      return;
    }
    if(!path)return;
    const data=parentGM()?.data;
    if(typeof data?.resolveAssetUrl!=='function')return;
    const connection=data.getStatus?.()||{};
    const nextContext=[connection.connected,connection.mode,connection.serverBaseUrl,connection.name].join('|');
    container.dataset.portraitContext=nextContext;
    if(portraitSourceContext!==nextContext){
      portraitSourcePromises.clear();
      portraitSourceContext=nextContext;
    }
    let sourcePromise=portraitSourcePromises.get(path);
    if(!sourcePromise){
      sourcePromise=Promise.resolve().then(()=>data.resolveAssetUrl(path)).then(url=>{
        if(!url&&portraitSourcePromises.get(path)===sourcePromise)portraitSourcePromises.delete(path);
        return url||'';
      }).catch(()=>{
        if(portraitSourcePromises.get(path)===sourcePromise)portraitSourcePromises.delete(path);
        return '';
      });
      portraitSourcePromises.set(path,sourcePromise);
    }
    sourcePromise.then(url=>{
      if(!url||!image.isConnected||container.dataset.portraitPath!==String(portraitPath||'')||container.dataset.portraitContext!==nextContext)return;
      if(image.dataset.resolvedPortraitUrl!==url){
        image.dataset.resolvedPortraitUrl=url;
        image.src=url;
      }
      if(image.complete&&image.naturalWidth)container.classList.add('has-image');
    });
  }
  function refreshPortraitSources(){
    document.querySelectorAll('.combatant-portrait').forEach(container=>{
      const image=container.querySelector('img');
      if(image)attachPortraitSource(container,image,container.dataset.portraitPath||'');
    });
  }
  function readCounterDefinition(key, fallback, max, enforceMax) {
    const definition = {
      key: String(key || '').trim(),
      fallback: Number.isFinite(Number(fallback)) ? Math.trunc(Number(fallback)) : 0,
      max: max === '' || max == null || !Number.isFinite(Number(max)) ? null : Math.trunc(Number(max)),
      enforceMax: /^(?:1|true|yes)$/i.test(String(enforceMax || '').trim())
    };
    let value = definition.fallback;
    try {
      const stored = localStorage.getItem(`gm_tracker_${definition.key.toLowerCase()}`);
      if (stored !== null && Number.isFinite(Number(stored))) value = Math.trunc(Number(stored));
    } catch (_) { /* use the value embedded in the GM document */ }
    value = Math.max(0, value);
    if (definition.enforceMax && definition.max !== null) value = Math.min(definition.max, value);
    return { ...definition, value };
  }
  function countersFromOpenDocument(markdown, entityType = '') {
    const source = String(markdown || '');
    const trackers = {};
    const pattern = /\{\{counter\??:([^|}]+)\|([^|}]*)\|([^|}]*)\|([^}]+)\}\}/gi;
    let match;
    while ((match = pattern.exec(source))) {
      const lineStart = source.lastIndexOf('\n', match.index) + 1;
      const cellStart = Math.max(lineStart, source.lastIndexOf('|', match.index) + 1);
      const label = source.slice(cellStart, match.index).replace(/[*_`]/g, ' ').toLowerCase();
      const resource = /\bbenn(?:y|ies)\b/i.test(label) ? 'bennies'
        : /\bwounds?\b/i.test(label) ? 'wounds'
        : /\bcount\b|\bnumber\b/i.test(label) ? 'count' : '';
      if (entityType === 'monster' && resource === 'bennies') continue;
      if (!resource || trackers[resource]) continue;
      trackers[resource] = readCounterDefinition(match[1], match[2], match[3], match[4]);
    }
    return trackers;
  }
  function nameFromOpenDocument(path, markdown, activeMetadata = null) {
    const text = String(markdown || '').replace(/^\uFEFF/, '');
    const frontMatter = text.match(/^---\s*\n([\s\S]*?)\n---\s*\n?/);
    const fields = {};
    if (frontMatter) {
      frontMatter[1].split(/\r?\n/).forEach(line => {
        const match = line.match(/^([A-Za-z][A-Za-z0-9_-]*)\s*:\s*(.*)$/);
        if (match) fields[match[1].toLowerCase()] = match[2].trim().replace(/^['"]|['"]$/g, '');
      });
    }
    const pathType = String(path || '').match(/(?:^|\/)(characters|NPCs and Monsters|monsters)\//i)?.[1]?.toLowerCase();
    const type = String(fields.type || activeMetadata?.type || (pathType === 'characters' ? 'character' : (pathType === 'npcs and monsters' || pathType === 'monsters') ? 'monster' : '')).toLowerCase();
    if (type !== 'character' && type !== 'monster') return null;
    const heading = text.match(/^#\s+(.+)$/m)?.[1]?.trim();
    const filename = String(path || '').split('/').pop()?.replace(/\.md$/i, '') || '';
    const name = fields.name || activeMetadata?.name || heading || filename;
    const wildCardTask = text.match(/^\s*[-*+]\s+\[([ xX])\]\s+(?:\*\*)?Wild Card\b/im);
    const shakenTask = text.match(/^\s*[-*+]\s+\[([ xX])\]\s+(?:\*\*)?Shaken\b/im);
    const parsedStatuses = parseYamlStatuses(text);
    const metaStatuses = Array.isArray(activeMetadata?.statuses) ? normalizeStatusList(activeMetadata.statuses) : [];
    const statuses = parsedStatuses.hasStatuses ? parsedStatuses.statuses : metaStatuses;
    const hasStatuses = parsedStatuses.hasStatuses || Boolean(activeMetadata?.hasStatuses);
    const wildcard = type === 'monster'
      ? (wildCardTask ? /x/i.test(wildCardTask[1]) : /^(?:true|yes|1|on)$/i.test(fields.wildcard || ''))
      : true;
    return name ? {
      name,
      path: String(path || ''),
      aliases: [...new Set([name, heading, filename].filter(Boolean))],
      type,
      trackers: countersFromOpenDocument(text, type),
      portraitPath: Object.prototype.hasOwnProperty.call(fields, 'portrait') ? fields.portrait : (activeMetadata?.portrait || ''),
      hasPortrait: Object.prototype.hasOwnProperty.call(fields, 'portrait') || Boolean(activeMetadata?.hasPortrait),
      wildcard,
      hasShaken: Boolean(shakenTask),
      shaken: Boolean(shakenTask && /x/i.test(shakenTask[1])),
      hasStatuses,
      statuses
    } : null;
  }
  function normalizedCombatantName(name){
    return String(name||'').toLocaleLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
  }
  function normalizedCombatantIdentity(name){
    return normalizedCombatantName(name).replace(/\s*\([^)]*\)\s*$/,'').trim();
  }
  function normalizedDocumentPath(path){
    return String(path||'').replace(/\\/g,'/').replace(/^\/+|\/+$/g,'').replace(/^data\//i,'').toLocaleLowerCase();
  }
  function findDocumentCombatant(path,name){
    const normalizedPath=normalizedDocumentPath(path);
    if(normalizedPath){
      const byPath=state.combatants.find(item=>normalizedDocumentPath(item.documentPath)===normalizedPath);
      if(byPath)return byPath;
    }
    const normalizedName=normalizedCombatantName(name);
    return normalizedName?state.combatants.find(item=>normalizedCombatantName(item.name)===normalizedName):null;
  }
  function applyNoteShaken(path,name,checked){
    const combatant=findDocumentCombatant(path,name);
    if(!combatant)return false;
    const shaken=Boolean(checked);
    if(combatant.entityType==='monster'&&!combatant.wildcard){
      combatant.extraShaken=Array.from({length:Math.max(0,Math.min(99,Math.trunc(Number(combatant.count)||0)))},()=>shaken);
      combatant.shaken=shaken&&combatant.extraShaken.length>0;
    }else{
      combatant.shaken=shaken;
    }
    combatant.noteShaken=shaken;
    combatant.trackResources=true;
    save();
    render();
    return true;
  }
  function applyNoteWildCard(path,name,checked){
    const combatant=findDocumentCombatant(path,name);
    if(!combatant)return false;
    combatant.entityType='monster';
    combatant.wildcard=Boolean(checked);
    combatant.bennies=0;
    if(!Number.isFinite(Number(combatant.count)))combatant.count=1;
    combatant.trackResources=true;
    save();
    render();
    return true;
  }
  function trackerKeysFor(combatant) {
    return combatant.entityType === 'monster'
      ? [combatant.wildcard ? 'wounds' : 'count']
      : ['bennies', 'wounds'];
  }
  function trackerNameFor(combatant) {
    if (combatant.entityType !== 'monster') return 'Bennies and Wounds';
    return combatant.wildcard ? 'Wounds' : 'Monster count';
  }
  function resizeExtraStates(combatant,fillShaken=Boolean(combatant.shaken)){
    if(combatant.entityType!=='monster'||combatant.wildcard)return [];
    const count=Math.max(0,Math.min(99,Math.trunc(Number(combatant.count)||0)));
    combatant.extraShaken=Array.isArray(combatant.extraShaken)?combatant.extraShaken.map(Boolean):[];
    combatant.extraShaken.length=Math.min(combatant.extraShaken.length,count);
    while(combatant.extraShaken.length<count)combatant.extraShaken.push(Boolean(fillShaken));
    combatant.extraStatuses=Array.isArray(combatant.extraStatuses)?combatant.extraStatuses.map(normalizeStatusList):[];
    combatant.extraStatuses.length=Math.min(combatant.extraStatuses.length,count);
    while(combatant.extraStatuses.length<count){
      const fill=Boolean(fillShaken)?[{id:'shaken',count:1}]:[];
      combatant.extraStatuses.push(fill);
    }
    combatant.shaken=combatant.extraShaken.length>0&&combatant.extraShaken.every(Boolean);
    return combatant.extraShaken;
  }
  async function syncOpenDocuments(){
    const gm=parentGM();
    const sidebar=gm?.sidebarData;
    const readFile=gm?.data?.readFile;
    if(!sidebar||typeof readFile!=='function')return;
    await sidebar.readyPromise;
    const activeDocument=sidebar.getActiveDocument?.()||{};
    let changed=false;
    for(const path of sidebar.getWorkspaceDocuments?.()||[]){
      const markdown=path===activeDocument.path&&typeof activeDocument.markdown==='string'
        ? activeDocument.markdown
        : await readFile.call(gm.data,path);
      if(markdown==null)continue;
      const entry=nameFromOpenDocument(path,markdown,path===activeDocument.path?activeDocument:null);
      if(!entry)continue;
      const aliases=new Set(entry.aliases.map(normalizedCombatantName));
      const documentPath=normalizedDocumentPath(entry.path);
      state.combatants.forEach(combatant=>{
        const combatantPath=normalizedDocumentPath(combatant.documentPath);
        const pathMatches=Boolean(documentPath&&combatantPath===documentPath);
        const nameMatches=aliases.has(normalizedCombatantName(combatant.name));
        if((documentPath&&combatantPath&&!pathMatches)||(!(documentPath&&combatantPath)&&!nameMatches))return;
        const modeChanged=combatant.entityType!==entry.type||(entry.type==='monster'&&Boolean(combatant.wildcard)!==entry.wildcard);
        if(entry.path&&combatant.documentPath!==entry.path){combatant.documentPath=entry.path;changed=true;}
        if(combatant.entityType!==entry.type){combatant.entityType=entry.type;changed=true;}
        if(entry.type==='monster'){
          if(Boolean(combatant.wildcard)!==entry.wildcard){combatant.wildcard=entry.wildcard;changed=true;}
          if(Number(combatant.bennies)!==0){combatant.bennies=0;changed=true;}
          if(!Number.isFinite(Number(combatant.count))){combatant.count=1;changed=true;}
          if(modeChanged&&!combatant.trackResources){combatant.trackResources=true;changed=true;}
        }
        for(const [key,tracker] of Object.entries(entry.trackers||{})){
          if(combatant[key]!==tracker.value){combatant[key]=tracker.value;changed=true;}
        }
        if(entry.type==='monster'&&!entry.wildcard)resizeExtraStates(combatant);
        {
          const nextStatuses=entry.hasStatuses?normalizeStatusList(entry.statuses):[];
          const nextSig=statusesSignature(nextStatuses);
          if(entry.type==='monster'&&!entry.wildcard){
            const curSig=statusesSignature(combatant.statuses);
            if(curSig!==nextSig){combatant.statuses=nextStatuses;changed=true;}
          }else{
            if(statusesSignature(combatant.statuses)!==nextSig){
              combatant.statuses=nextStatuses;
              combatant.shaken=nextStatuses.some(s=>s.id==='shaken');
              combatant.noteShaken=combatant.shaken;
              changed=true;
            }
          }
        }
        if(entry.hasShaken){
          if(entry.type==='monster'&&!entry.wildcard){
            if(combatant.noteShaken!==entry.shaken){
              const nextStates=resizeExtraStates(combatant).map(()=>entry.shaken);
              if(JSON.stringify(combatant.extraShaken)!==JSON.stringify(nextStates)){combatant.extraShaken=nextStates;changed=true;}
              combatant.shaken=entry.shaken&&nextStates.length>0;
              combatant.noteShaken=entry.shaken;
              changed=true;
            }
          }else{
            if(Boolean(combatant.shaken)!==entry.shaken){combatant.shaken=entry.shaken;changed=true;}
            if(combatant.noteShaken!==entry.shaken){combatant.noteShaken=entry.shaken;changed=true;}
          }
        }
        const nextTrackers=entry.trackers||{};
        if(JSON.stringify(combatant.gmTrackers||{})!==JSON.stringify(nextTrackers)){combatant.gmTrackers=nextTrackers;changed=true;}
        if(entry.hasPortrait&&combatant.portraitPath!==entry.portraitPath){combatant.portraitPath=entry.portraitPath;changed=true;}
      });
    }
    if(changed){save();render();}
  }
  async function importOpenDocuments() {
    if (importingOpenDocuments) return;
    importingOpenDocuments = true;
    const importButton = $('#importOpenDocuments');
    if (importButton) importButton.disabled = true;
    const status = $('#importOpenStatus');
    const gm = parentGM();
    const sidebar = gm?.sidebarData;
    const readFile = gm?.data?.readFile;
    if (!sidebar || typeof readFile !== 'function') {
      status.hidden = false;
      status.textContent = 'The GM document workspace is not ready. Try again in a moment.';
      importingOpenDocuments = false;
      if (importButton) importButton.disabled = false;
      return;
    }
    try {
      await sidebar.readyPromise;
      const paths = sidebar.getWorkspaceDocuments?.() || [];
      const activeDocument = sidebar.getActiveDocument?.() || {};
      const names = [];
      for (const path of paths) {
        const markdown = path === activeDocument.path && typeof activeDocument.markdown === 'string'
          ? activeDocument.markdown
          : await readFile.call(gm.data, path);
        if (markdown === null || markdown === undefined) continue;
        const entry = nameFromOpenDocument(path, markdown, path === activeDocument.path ? activeDocument : null);
        if (entry) names.push(entry);
      }
      const seenPaths = new Set();
      const seenAliases = new Set();
      const uniqueNames = names.filter(item => {
        const pathKey = normalizedDocumentPath(item.path);
        const aliases = [...new Set([item.name, ...(item.aliases || [])].map(normalizedCombatantIdentity).filter(Boolean))];
        if (!aliases.length || (pathKey && seenPaths.has(pathKey)) || aliases.some(alias => seenAliases.has(alias))) return false;
        if (pathKey) seenPaths.add(pathKey);
        aliases.forEach(alias => seenAliases.add(alias));
        return true;
      });
      const additions = [];
      let synced = 0;
      let mergedDuplicates = 0;
      uniqueNames.forEach(item => {
        const itemPath = normalizedDocumentPath(item.path);
        const aliases = new Set([item.name, ...(item.aliases || [])].map(normalizedCombatantIdentity).filter(Boolean));
        const candidates = [...state.combatants, ...additions].filter(combatant => {
          const combatantPath = normalizedDocumentPath(combatant.documentPath);
          return Boolean(itemPath && combatantPath && itemPath === combatantPath)
            || aliases.has(normalizedCombatantIdentity(combatant.name));
        });
        const current = candidates.sort((a,b) => {
          const aPath = normalizedDocumentPath(a.documentPath) === itemPath ? 1 : 0;
          const bPath = normalizedDocumentPath(b.documentPath) === itemPath ? 1 : 0;
          const aActive = a.id === state.activeId ? 1 : 0;
          const bActive = b.id === state.activeId ? 1 : 0;
          const aCard = a.card || a.cardOptions?.length ? 1 : 0;
          const bCard = b.card || b.cardOptions?.length ? 1 : 0;
          return bPath-aPath || bActive-aActive || bCard-aCard;
        })[0];
        if (current) {
          const duplicateEntries = candidates.filter(candidate => candidate !== current && state.combatants.includes(candidate));
          duplicateEntries.forEach(duplicate => {
            if (!current.card && duplicate.card) current.card = duplicate.card;
            if (!current.cardOptions?.length && duplicate.cardOptions?.length) current.cardOptions = duplicate.cardOptions;
            if (!current.trackResources && duplicate.trackResources) current.trackResources = true;
            if (!current.documentPath && duplicate.documentPath) current.documentPath = duplicate.documentPath;
            if (!current.portraitPath && duplicate.portraitPath) current.portraitPath = duplicate.portraitPath;
            if (current.noteShaken === null && typeof duplicate.noteShaken === 'boolean') {
              current.noteShaken = duplicate.noteShaken;
              current.shaken = duplicate.shaken;
            }
            if (state.activeId === duplicate.id) state.activeId = current.id;
            if (duplicate.card && duplicate.card !== current.card && state.initiativeDeck) {
              state.initiativeDeck.discard.push(duplicate.card);
            }
          });
          if (duplicateEntries.length) {
            const duplicateIds = new Set(duplicateEntries.map(duplicate => duplicate.id));
            state.combatants = state.combatants.filter(combatant => !duplicateIds.has(combatant.id));
            mergedDuplicates += duplicateEntries.length;
          }
          const activeTrackerKeys=item.type==='monster'?(item.wildcard?['wounds']:['count']):['bennies','wounds'];
          const hasTrackers=activeTrackerKeys.some(key=>Boolean(item.trackers[key]));
          const needsType=current.entityType!==item.type;
          const needsWildcard=item.type==='monster'&&Boolean(current.wildcard)!==item.wildcard;
          const needsName=current.name!==item.name;
          const expectedExtraCount=Math.max(0,Math.trunc(Number(item.trackers.count?.value??current.count)||0));
          const needsShaken=item.hasShaken&&current.noteShaken!==item.shaken;
          const needsPath=item.path&&current.documentPath!==item.path;
          if(!hasTrackers&&!item.hasPortrait&&!needsType&&!needsWildcard&&!needsShaken&&!needsPath&&!needsName)return;
          if(hasTrackers){
            Object.entries(item.trackers).forEach(([key,tracker])=>{current[key]=tracker.value;});
            current.trackResources = true;
            current.gmTrackers = item.trackers;
          }
          {
            current.statuses=item.hasStatuses?normalizeStatusList(item.statuses):[];
            if(!(item.type==='monster'&&!item.wildcard)){
              current.shaken=current.statuses.some(s=>s.id==='shaken');
              current.noteShaken=current.shaken;
            }
          }
          if(item.hasShaken){
            if(current.noteShaken!==item.shaken){
              current.shaken=item.shaken;
              if(item.type==='monster'&&!item.wildcard)current.extraShaken=Array.from({length:expectedExtraCount},()=>item.shaken);
            }
            current.noteShaken=item.shaken;
            if(needsShaken)current.trackResources=true;
          }
          if(item.path)current.documentPath=item.path;
          current.name=item.name;
          if(item.hasPortrait)current.portraitPath=item.portraitPath;
          if(item.type==='monster'){
            current.bennies=0;
            if(!Number.isFinite(Number(current.count)))current.count=item.trackers.count?.value??1;
            current.wildcard=item.wildcard;
            if((needsType||needsWildcard)&&!current.trackResources)current.trackResources=true;
          }
          current.entityType=item.type;
          synced += 1;
          return;
        }
        const combatant = {
          id: crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`,
          name: item.name,
          entityType: item.type,
          wildcard: item.wildcard,
          card: null,
          bennies: item.type==='monster' ? 0 : (item.trackers.bennies?.value ?? 0),
          wounds: item.trackers.wounds?.value ?? 0,
          count: item.trackers.count?.value ?? 1,
          shaken: item.hasShaken ? item.shaken : false,
          noteShaken: item.hasShaken ? item.shaken : null,
          extraShaken: item.type==='monster'&&!item.wildcard
            ? Array.from({length:Math.max(0,Math.trunc(Number(item.trackers.count?.value)||0))},()=>Boolean(item.hasShaken&&item.shaken))
            : [],
          statuses: item.hasStatuses ? normalizeStatusList(item.statuses) : (item.hasShaken&&item.shaken ? [{id:'shaken',count:1}] : []),
          extraStatuses: item.type==='monster'&&!item.wildcard
            ? Array.from({length:Math.max(0,Math.trunc(Number(item.trackers.count?.value)||0))},()=>item.hasShaken&&item.shaken ? [{id:'shaken',count:1}] : [])
            : [],
          documentPath: item.path,
          trackResources: item.type==='monster' || Boolean(item.trackers.bennies || item.trackers.wounds || item.hasShaken),
          gmTrackers: item.trackers,
          portraitPath: item.portraitPath
        };
        additions.push(combatant);
      });
      additions.forEach(combatant => state.combatants.push(combatant));
      const duplicates = names.length - uniqueNames.length;
      if (additions.length || synced || mergedDuplicates) { save(); render(); }
      status.hidden = false;
      const summary = [];
      if (additions.length) summary.push(`Imported ${additions.length} ${additions.length === 1 ? 'name' : 'names'}`);
      if (synced) summary.push(`synced ${synced} existing ${synced === 1 ? 'entry' : 'entries'}`);
      if (mergedDuplicates) summary.push(`merged ${mergedDuplicates} duplicate ${mergedDuplicates === 1 ? 'entry' : 'entries'}`);
      if (duplicates) summary.push(`skipped ${duplicates} duplicate${duplicates === 1 ? '' : 's'}`);
      status.textContent = summary.length
        ? `${summary.join('; ')}.`
        : names.length ? 'All open character and monster names are already in the list.' : 'No open character or monster documents found in the GM workspace.';
    } catch (error) {
      status.hidden = false;
      status.textContent = `Could not import open document names: ${error?.message || error}`;
    } finally {
      importingOpenDocuments = false;
      if (importButton) importButton.disabled = false;
    }
  }
  async function importOpenDramaticParticipants() {
    const button = $('#importOpenDramaticParticipants');
    const status = $('#dramaticImportOpenStatus');
    button.disabled = true;
    const gm = parentGM();
    const sidebar = gm?.sidebarData;
    const readFile = gm?.data?.readFile;
    if (!sidebar || typeof readFile !== 'function') {
      status.hidden = false;
      status.textContent = 'The GM document workspace is not ready. Try again in a moment.';
      button.disabled = false;
      return;
    }
    try {
      await sidebar.readyPromise;
      const paths = sidebar.getWorkspaceDocuments?.() || [];
      const activeDocument = sidebar.getActiveDocument?.() || {};
      const entries = [];
      for (const path of paths) {
        const markdown = path === activeDocument.path && typeof activeDocument.markdown === 'string'
          ? activeDocument.markdown : await readFile.call(gm.data, path);
        const entry = markdown == null ? null : nameFromOpenDocument(path, markdown, path === activeDocument.path ? activeDocument : null);
        if (entry?.type === 'character') entries.push(entry);
      }
      const seen = new Set(state.dramaticTask.participants.map(item => normalizedCombatantIdentity(item.name)).filter(Boolean));
      let added = 0;
      entries.forEach(entry => {
        const identity = normalizedCombatantIdentity(entry.name);
        if (!identity || seen.has(identity)) return;
        seen.add(identity);
        const participant = {
          id: crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`,
          name: entry.name,
          card: null
        };
        if (state.dramaticTask.status === 'active') drawDramaticCardForParticipant(participant);
        state.dramaticTask.participants.push(participant);
        added += 1;
      });
      status.hidden = false;
      status.textContent = added
        ? `Added ${added} open ${added === 1 ? 'character' : 'characters'}.`
        : entries.length ? 'All open character documents are already participants.' : 'No open character documents found.';
      if (added) { save(); render(); }
    } catch (error) {
      status.hidden = false;
      status.textContent = `Could not load open document names: ${error?.message || error}`;
    } finally {
      button.disabled = false;
    }
  }
  function setToolPanel(panel, persist = true) {
    const lanActive = Boolean(parentGM()?.lan?.me);
    const activePanel = panel === 'chat' && lanActive ? 'chat'
      : ['initiative', 'dice', 'deck', 'adventure-deck', 'chase', 'dramatic', 'clues', 'external-links'].includes(panel) ? panel : 'initiative';
    document.body.dataset.activeToolPanel = activePanel;
    ['initiative', 'dice', 'deck', 'adventure-deck', 'chase', 'dramatic', 'clues', 'external-links', 'chat'].forEach(name => {
      document.body.classList.toggle(`tool-tab-${name}`, activePanel === name);
    });
    if (activePanel !== 'chat') state.activeToolPanel = activePanel;
    document.querySelectorAll('[data-tool-panel]').forEach(button => {
      const selected = button.dataset.toolPanel === activePanel;
      button.classList.toggle('active', selected);
      button.setAttribute('aria-selected', String(selected));
    });
    if (persist && activePanel !== 'chat') save();
    if (activePanel === 'chat') {
      if (!CHAT_ONLY || chatIsOpen()) {
        chatUnreadCount = 0;
        reportChatUnread();
      }
      renderChatMessages();
    }
    if (activePanel === 'dice') {
      if (!$('#quickRoll')?.checked) ensureDicePhysics().catch(showDicePhysicsError);
      requestAnimationFrame(resizeDiceFxCanvas);
    }
  }
  function shuffledDeck() {
    const deck=[];
    SUITS.forEach(suit => RANKS.forEach((value,index) => deck.push({value,suit,rank:index})));
    deck.push({joker:true,color:'red'},{joker:true,color:'black'});
    for(let i=deck.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[deck[i],deck[j]]=[deck[j],deck[i]];}
    return deck;
  }
  function dealDramaticCards() {
    const task = state.dramaticTask;
    if (!task.participants.length) return false;
    playSound('card-place');
    task.cardDeck = task.cardDeck && Array.isArray(task.cardDeck.draw) && Array.isArray(task.cardDeck.discard)
      ? task.cardDeck : {draw:shuffledDeck(),discard:[]};
    task.participants.forEach(participant => {
      if (participant.card) task.cardDeck.discard.push(participant.card);
      participant.card = null;
    });
    if (task.cardDeck.draw.length < task.participants.length) {
      playSound('card-fan');
      task.cardDeck.draw = shuffleInPlace([...task.cardDeck.draw, ...task.cardDeck.discard]);
      task.cardDeck.discard = [];
    }
    if (task.cardDeck.draw.length < task.participants.length) {
      playSound('card-fan');
      task.cardDeck.draw = shuffledDeck();
      task.cardDeck.discard = [];
    }
    task.participants.forEach(participant => { participant.card = task.cardDeck.draw.shift() || null; });
    if (task.participants.some(participant => participant.card?.joker)) {
      task.cardDeck.draw = shuffleInPlace([...task.cardDeck.draw, ...task.cardDeck.discard]);
      task.cardDeck.discard = [];
    }
    return true;
  }
  function drawDramaticCardForParticipant(participant) {
    const task = state.dramaticTask;
    if (!task.cardDeck.draw.length) {
      task.cardDeck.draw = shuffleInPlace([...task.cardDeck.discard]);
      task.cardDeck.discard = [];
    }
    if (!task.cardDeck.draw.length) task.cardDeck.draw = shuffledDeck();
    participant.card = task.cardDeck.draw.shift() || null;
    if (participant.card?.joker) {
      task.cardDeck.draw = shuffleInPlace([...task.cardDeck.draw, ...task.cardDeck.discard]);
      task.cardDeck.discard = [];
    }
  }
  function cardKey(card) {
    if (!card) return '';
    return card.joker ? `joker-${card.color}` : `${card.value}-${card.suit.name}`;
  }
  function cardDescription(card){return card.joker?`${card.color} Joker`:`${card.value}${card.suit.symbol}`;}
  function cardFace(card) {
    const face=document.createElement('div');
    face.className=`card-face${card.joker?' joker':card.suit.red?' red':''}`;
    if(card.joker){face.innerHTML='JOKER<small>★</small>';}
    else{face.innerHTML=`${escapeHTML(card.value)}<small>${card.suit.symbol}</small>`;}
    return face;
  }
  const PHONE_DISPLAY_MEDIA = '(max-width: 720px), (max-width: 950px) and (max-height: 500px) and (pointer: coarse)';
  function isPhoneDisplayViewport() {
    const targetWin = hostWindow() || window;
    return Boolean(targetWin.matchMedia && targetWin.matchMedia(PHONE_DISPLAY_MEDIA).matches);
  }
  // Shared helper syncing Display toggle buttons across Initiative, Deck, and Dramatic Task.
  function syncDisplayToggleButton(selector, visible, showTitle, hideTitle) {
    const btn = $(selector);
    if (!btn) return;
    const lanUser = parentGM()?.lan?.me;
    const isNonGmPlayer = Boolean(lanUser && lanUser.role !== 'gm');
    const displayOpen = Boolean(hostWindow()?.GM?.isDisplayPopoutOpen?.());
    const shouldHide = isNonGmPlayer || isPhoneDisplayViewport() || !displayOpen;
    btn.hidden = shouldHide;
    btn.style.display = shouldHide ? 'none' : '';
    btn.setAttribute('aria-pressed', String(visible));
    btn.textContent = visible ? '⧉ Hide Display' : '⧉ Display';
    btn.title = visible ? hideTitle : showTitle;
  }
  function syncInitiativeDisplayToggle() {
    syncDisplayToggleButton(
      '#initiativeDisplayToggle',
      initiativeDisplayVisible,
      'Show compact initiative order on Display window',
      'Hide initiative order from Display window'
    );
  }
  function syncDeckDisplayToggle() {
    syncDisplayToggleButton(
      '#deckDisplayToggle',
      deckDisplayVisible,
      'Show drawn cards on Display window',
      'Hide drawn cards from Display window'
    );
  }
  function syncDramaticDisplayToggle() {
    syncDisplayToggleButton(
      '#dramaticDisplayToggle',
      dramaticDisplayVisible,
      'Show Dramatic Task on Display window',
      'Hide Dramatic Task from Display window'
    );
  }
  function syncAllDisplayToggles() {
    syncInitiativeDisplayToggle();
    syncDeckDisplayToggle();
    syncDramaticDisplayToggle();
  }
  // Normalizes a card object into the flat payload shape expected by js/display.js.
  function serializeDisplayCard(card) {
    if (!card) {
      return { hasCard: false, cardText: '···', suitSymbol: '', isRed: false, isJoker: false, label: '' };
    }
    const isJoker = Boolean(card.joker);
    const cardText = isJoker ? 'JOKER' : String(card.value || '');
    const suitSymbol = isJoker ? '★' : String(card.suit?.symbol || '');
    const isRed = Boolean(!isJoker && card.suit?.red);
    const label = isJoker ? (card.label || 'Joker') : `${cardText} of ${card.suit?.name || ''}`.trim();
    return { hasCard: true, cardText, suitSymbol, isRed, isJoker, label };
  }
  function buildDisplayDeckPayload() {
    return {
      visible: deckDisplayVisible,
      remaining: Array.isArray(state.extraDeck) ? state.extraDeck.length : 0,
      draws: (Array.isArray(state.cardDraws) ? state.cardDraws : []).map((item) => ({
        ...serializeDisplayCard(item.card),
        reason: String(item.reason || ''),
        drawnBy: String(item.drawnBy || ''),
      })),
    };
  }
  function broadcastDisplayDeck() {
    if (CHAT_ONLY) return;
    syncDeckDisplayToggle();
    const lanUser = parentGM()?.lan?.me;
    if (lanUser && lanUser.role !== 'gm') return;
    const data = buildDisplayDeckPayload();
    try { localStorage.setItem(DISPLAY_DECK_KEY, JSON.stringify(data)); } catch {}
    displayChannel?.postMessage({ type: 'deck', data });
    pushLanDisplayState({ deck: data });
  }
  function buildDisplayDramaticPayload() {
    const task = state.dramaticTask || {};
    const participants = (Array.isArray(task.participants) ? task.participants : []).map((p) => {
      const cardInfo = serializeDisplayCard(p.card);
      const hasComplication = Boolean(p.card && !p.card.joker && (p.card.suit?.name === 'Clubs' || p.card.suit?.symbol === '♣'));
      return {
        name: String(p.name || 'Participant'),
        ...cardInfo,
        hasComplication,
      };
    });
    const hasComplication = participants.some((p) => p.hasComplication);
    const outcome = task.status === 'success' ? 'Success!' : task.status === 'failed' ? 'Failed' : '';
    return {
      visible: dramaticDisplayVisible,
      name: String(task.title || 'Dramatic Task'),
      status: String(task.status || 'setup'),
      tokens: Number(task.tokens) || 0,
      targetTokens: Number(task.targetTokens) || 4,
      round: Number(task.currentRound) || 1,
      roundLimit: Number(task.maxRounds) || 3,
      hasComplication,
      outcome,
      participants,
    };
  }
  function broadcastDisplayDramatic() {
    if (CHAT_ONLY) return;
    syncDramaticDisplayToggle();
    const lanUser = parentGM()?.lan?.me;
    if (lanUser && lanUser.role !== 'gm') return;
    const data = buildDisplayDramaticPayload();
    try { localStorage.setItem(DISPLAY_DRAMATIC_KEY, JSON.stringify(data)); } catch {}
    displayChannel?.postMessage({ type: 'dramatic-task', data });
    pushLanDisplayState({ dramaticTask: data });
  }
  function getResolvedPortraitUrl(portraitPath) {
    const raw = String(portraitPath || '').trim();
    if (!raw) return '';
    const { direct } = normalizePortraitReference(raw);
    if (direct) return direct;
    const imgs = ui.list?.querySelectorAll?.('.combatant-portrait[data-portrait-path] img') || [];
    for (const img of imgs) {
      if (img.parentElement?.dataset?.portraitPath === raw) {
        const url = img.dataset.resolvedPortraitUrl || img.currentSrc || img.src || '';
        if (url && !url.endsWith('/index.html')) return url;
      }
    }
    return '';
  }
  function buildDisplayInitiativePayload() {
    const sorted = initiativeOrder();
    return {
      visible: initiativeDisplayVisible,
      round: Number(state.round) || 1,
      items: sorted.map(c => ({
        id: c.id,
        name: String(c.name || 'Combatant'),
        isCurrent: c.id === state.activeId,
        hasCard: Boolean(c.card),
        cardText: c.card ? (c.card.joker ? 'JOKER' : String(c.card.value || '')) : '···',
        suitSymbol: c.card ? (c.card.joker ? '★' : String(c.card.suit?.symbol || '')) : '',
        isRed: Boolean(c.card && !c.card.joker && c.card.suit?.red),
        isJoker: Boolean(c.card?.joker),
        isShaken: Boolean(c.shaken),
        isHeld: Boolean(c.onHold),
        isMonster: c.entityType === 'monster',
        isWildCard: Boolean(c.wildcard),
        portraitUrl: getResolvedPortraitUrl(c.portraitPath),
      })),
    };
  }
  function broadcastDisplayInitiative() {
    if (CHAT_ONLY) return;
    syncInitiativeDisplayToggle();
    const lanUser = parentGM()?.lan?.me;
    if (lanUser && lanUser.role !== 'gm') return;
    const data = buildDisplayInitiativePayload();
    try { localStorage.setItem(DISPLAY_INITIATIVE_KEY, JSON.stringify(data)); } catch {}
    displayChannel?.postMessage({ type: 'initiative', data });
    pushLanDisplayState({ initiative: data });
  }
  function initiativeOrder() {
    const base = [...state.combatants].sort((a,b) => {
      if (!a.card && !b.card) return a.name.localeCompare(b.name);
      if (!a.card) return 1;
      if (!b.card) return -1;
      if (a.card.joker || b.card.joker) return Number(b.card.joker) - Number(a.card.joker);
      return b.card.rank - a.card.rank || b.card.suit.rank - a.card.suit.rank || a.name.localeCompare(b.name);
    });
    const dealt = base.filter(c => c.card);
    const undealt = base.filter(c => !c.card);
    const pinned = dealt
      .filter(c => c.card?.joker && typeof c.jokerSlot === 'number' && Number.isFinite(c.jokerSlot))
      .sort((a, b) => a.jokerSlot - b.jokerSlot);
    let orderedDealt = dealt;
    if (pinned.length) {
      const pinnedIds = new Set(pinned.map(c => c.id));
      const placed = dealt.filter(c => !pinnedIds.has(c.id));
      pinned.forEach(c => {
        const slot = Math.max(0, Math.min(placed.length, Math.trunc(c.jokerSlot)));
        placed.splice(slot, 0, c);
      });
      orderedDealt = placed;
    }
    const held = orderedDealt.filter(c => c.onHold);
    if (!held.length) return [...orderedDealt, ...undealt];
    const activeDealt = orderedDealt.filter(c => !c.onHold);
    const activeIdx = activeDealt.findIndex(c => c.id === state.activeId);
    if (activeIdx >= 0) {
      activeDealt.splice(activeIdx + 1, 0, ...held);
      return [...activeDealt, ...undealt];
    }
    return [...activeDealt, ...held, ...undealt];
  }
  function toggleHold(id) {
    const combatant = state.combatants.find(c => c.id === id);
    if (!combatant || !combatant.card) return;
    if (combatant.onHold) {
      combatant.onHold = false;
    } else {
      const wasActive = state.activeId === id;
      const before = initiativeOrder().filter(c => c.card && !c.onHold);
      combatant.onHold = true;
      if (wasActive) {
        const idx = before.findIndex(c => c.id === id);
        const nextActive = before[idx + 1] || before[idx - 1] || null;
        state.activeId = nextActive ? nextActive.id : null;
      }
    }
    save();
    render();
  }
  function moveJoker(id, delta) {
    const dealt = initiativeOrder().filter(c => c.card);
    const idx = dealt.findIndex(c => c.id === id);
    if (idx < 0) return;
    const combatant = dealt[idx];
    if (!combatant?.card?.joker) return;
    const nextIdx = Math.max(0, Math.min(dealt.length - 1, idx + delta));
    if (nextIdx === idx) return;
    const reordered = [...dealt];
    reordered.splice(idx, 1);
    reordered.splice(nextIdx, 0, combatant);
    combatant.jokerSlot = nextIdx;
    reordered.forEach((c, i) => {
      if (c.card?.joker && typeof c.jokerSlot === 'number' && Number.isFinite(c.jokerSlot)) {
        c.jokerSlot = i;
      }
    });
    save();
    render();
  }
  function render() {
    const sorted = initiativeOrder();
    const inRound = sorted.filter(c=>c.card);
    if(!inRound.some(c=>c.id===state.activeId)) state.activeId=inRound[0]?.id||null;
    const turnPositions = new Map(inRound.map((combatant, index) => [combatant.id, index]));
    ui.list.replaceChildren();
    sorted.forEach((combatant, index) => {
      const row = document.createElement('div');
      const isDealing = cardDealAnimationIds.has(combatant.id);
      row.className = `combatant-row${combatant.card?.joker ? ' is-joker' : ''}${combatant.onHold ? ' is-on-hold' : ''}${isDealing ? ' is-dealing' : ''}${activeJokerRevealIds.includes(combatant.id) ? ' joker-reveal-row' : ''}`;
      if (isDealing) row.style.setProperty('--deal-delay', `${Math.min((cardDealAnimationOrder.get(combatant.id) || 0) * 55, 850)}ms`);
      const card = combatant.card ? cardFace(combatant.card) : document.createElement('div');
      if (!combatant.card) { card.className='card-face pending'; card.textContent='···'; }
      if (isDealing && combatant.card) card.classList.add('is-dealing-card');
      const portrait=document.createElement('span');
      portrait.className='combatant-portrait';
      const isMonster=combatant.entityType==='monster';
      const hasPortrait=Boolean(String(combatant.portraitPath||'').trim());
      const isMonsterSilhouette=isMonster&&!hasPortrait;
      const isWildCardMonster=isMonsterSilhouette&&Boolean(combatant.wildcard);
      const isExtraMonster=isMonsterSilhouette&&!Boolean(combatant.wildcard);
      if(isMonster)portrait.classList.add('is-monster');
      if(isWildCardMonster)portrait.classList.add('is-wild-card');
      if(isExtraMonster)portrait.classList.add('is-extra');
      portrait.setAttribute('role','img');
      portrait.setAttribute('aria-label',hasPortrait?`${combatant.name} portrait`:`${combatant.name} ${isMonster?(combatant.wildcard?'Wild Card monster':'Extra monster'):'character'} silhouette`);
      const silhouette=document.createElementNS('http://www.w3.org/2000/svg','svg');
      silhouette.setAttribute('viewBox','0 0 40 40');
      silhouette.setAttribute('aria-hidden','true');
      silhouette.setAttribute('focusable','false');
      if(isMonster){
        const head=document.createElementNS('http://www.w3.org/2000/svg','path');
        head.setAttribute('d','M12 12 5 4l11 5c1-2 3-3 4-3s3 1 4 3l11-5-7 9c1 2 2 4 2 7 0 8-4 13-10 13s-10-5-10-13c0-3 1-6 2-8Z');
        const leftEye=document.createElementNS('http://www.w3.org/2000/svg','path');
        leftEye.setAttribute('d','m13 18 5 2-4 3Z');leftEye.setAttribute('class','silhouette-cutout');
        const rightEye=document.createElementNS('http://www.w3.org/2000/svg','path');
        rightEye.setAttribute('d','m27 18-5 2 4 3Z');rightEye.setAttribute('class','silhouette-cutout');
        const mouth=document.createElementNS('http://www.w3.org/2000/svg','path');
        mouth.setAttribute('d','M15 27q5 3 10 0l-2 5h-6Z');mouth.setAttribute('class','silhouette-cutout');
        silhouette.append(head,leftEye,rightEye,mouth);
      }else{
        const head=document.createElementNS('http://www.w3.org/2000/svg','circle');
        head.setAttribute('cx','20');head.setAttribute('cy','13');head.setAttribute('r','6');
        const shoulders=document.createElementNS('http://www.w3.org/2000/svg','path');
        shoulders.setAttribute('d','M8 34c.8-7.2 5.7-11 12-11s11.2 3.8 12 11');
        silhouette.append(head,shoulders);
      }
      const portraitImage=document.createElement('img');
      portraitImage.alt='';portraitImage.loading='eager';portraitImage.draggable=false;
      portrait.append(silhouette,portraitImage);
      if(isWildCardMonster){
        const crown=document.createElementNS('http://www.w3.org/2000/svg','svg');
        crown.classList.add('wild-card-crown');
        crown.setAttribute('viewBox','0 0 24 24');
        crown.setAttribute('aria-hidden','true');
        crown.setAttribute('focusable','false');
        const crownShape=document.createElementNS('http://www.w3.org/2000/svg','path');
        crownShape.setAttribute('d','M3 7.5 8 11 12 4l4 7 5-3.5L19 20H5L3 7.5Z');
        crown.appendChild(crownShape);
        portrait.appendChild(crown);
      }
      attachPortraitSource(portrait,portraitImage,combatant.portraitPath);
      const sheetPath = String(combatant.documentPath || '').trim();
      let name;
      if (sheetPath) {
        name = document.createElement('button');
        name.type = 'button';
        name.className = 'combatant-name combatant-sheet-link';
        name.title = `Open ${combatant.name} sheet`;
        name.setAttribute('aria-label', `Open ${combatant.name} sheet`);
        name.append(document.createTextNode(combatant.name));
        const arrow = document.createElement('span');
        arrow.className = 'sheet-link-arrow';
        arrow.setAttribute('aria-hidden', 'true');
        arrow.textContent = ' ↗';
        name.append(arrow);
        name.addEventListener('click', (e) => {
          e.stopPropagation();
          const gm = parentGM();
          gm?.ui?.setSidebarTab?.('current');
          gm?.sidebarData?.openDocument?.(sheetPath)?.catch?.(() => {});
        });
      } else {
        name = document.createElement('span');
        name.className = 'combatant-name';
        name.textContent = combatant.name;
      }
      const status = document.createElement('span'); status.className='row-status';
      status.textContent = combatant.card ? (combatant.onHold ? 'HOLD' : (combatant.card.joker ? 'WILD' : `#${String(index+1).padStart(2,'0')}`)) : 'WAITING';
      if (combatant.card?.joker) status.className='joker-tag';
      const jokerMoveControls=document.createElement('span');
      jokerMoveControls.className='joker-move-controls';
      const isJokerInRound=Boolean(combatant.card?.joker)&&inRound.length>1;
      jokerMoveControls.hidden=!isJokerInRound;
      if(isJokerInRound){
        const jPos=turnPositions.get(combatant.id);
        const upBtn=document.createElement('button');upBtn.type='button';upBtn.className='joker-move-btn';upBtn.textContent='↑';
        upBtn.title=`Move ${combatant.name} up in initiative order`;upBtn.setAttribute('aria-label',upBtn.title);
        upBtn.disabled=jPos<=0;
        upBtn.addEventListener('click',()=>moveJoker(combatant.id,-1));
        const downBtn=document.createElement('button');downBtn.type='button';downBtn.className='joker-move-btn';downBtn.textContent='↓';
        downBtn.title=`Move ${combatant.name} down in initiative order`;downBtn.setAttribute('aria-label',downBtn.title);
        downBtn.disabled=jPos>=inRound.length-1;
        downBtn.addEventListener('click',()=>moveJoker(combatant.id,1));
        jokerMoveControls.append(upBtn,downBtn);
      }
      const marker=document.createElement('span');marker.className='turn-marker';marker.textContent='NOW';marker.hidden=combatant.id!==state.activeId;
      if(combatant.id===state.activeId)row.classList.add('is-current');
      const turnPosition=turnPositions.get(combatant.id);
      const isCurrent=combatant.id===state.activeId;
      const turnArrows=document.createElement('span');turnArrows.className='turn-arrows';turnArrows.hidden=!isCurrent||inRound.length<2;
      const availableMoves=[];
      if(isCurrent&&turnPosition>0)availableMoves.push([-1,'←','Previous']);
      if(isCurrent&&turnPosition<inRound.length-1)availableMoves.push([1,'→','Next']);
      availableMoves.forEach(([direction,symbol,label])=>{
        const arrow=document.createElement('button');arrow.type='button';arrow.className=`turn-arrow${direction===1?' next':''}`;arrow.textContent=symbol;
        arrow.title=`${label} turn from ${combatant.name}`;arrow.setAttribute('aria-label',arrow.title);
        arrow.addEventListener('click',()=>moveTurnFrom(combatant.id,direction));turnArrows.append(arrow);
      });
      const redraw = document.createElement('button'); redraw.type='button'; redraw.className='row-redraw'; redraw.textContent='↻ Card';
      redraw.title=`Draw a new card for ${combatant.name}`; redraw.setAttribute('aria-label',redraw.title); redraw.hidden=!combatant.card;
      redraw.disabled=Boolean(combatant.cardOptions?.length);
      redraw.addEventListener('click',()=>redrawCard(combatant.id));
      const trackerToggle=document.createElement('button');trackerToggle.type='button';trackerToggle.className=`resource-toggle${combatant.trackResources?' selected':''}`;
      const trackerName=trackerNameFor(combatant);
      const trackerShortName=combatant.entityType==='monster'?(combatant.wildcard?'W':'Count'):'B/W';
      trackerToggle.textContent=combatant.trackResources?`${trackerShortName} ✓`:'+ Track';
      trackerToggle.title=`${combatant.trackResources?'Hide':'Show'} ${trackerName} tracker${combatant.entityType==='monster'&&!combatant.wildcard?'':'s'} for ${combatant.name}`;
      trackerToggle.setAttribute('aria-label',trackerToggle.title);
      trackerToggle.addEventListener('click',()=>{combatant.trackResources=!combatant.trackResources;save();render();});
      const wildCardBadge=document.createElement('span');
      wildCardBadge.className=`wildcard-status${combatant.wildcard?' is-wild-card':' is-extra'}`;
      wildCardBadge.textContent=combatant.wildcard?'Wild Card':'Extra';
      wildCardBadge.title=`${combatant.name}: ${combatant.wildcard?'Wild Card':'Extra'}`;
      wildCardBadge.hidden=!isMonster;
      const remove = document.createElement('button'); remove.type='button'; remove.className='row-menu'; remove.textContent='×'; remove.title=`Remove ${combatant.name}`; remove.setAttribute('aria-label',remove.title);
      remove.addEventListener('click',()=>{
        if(state.initiativeDeck){
          const cards=combatant.cardOptions?.map(option=>option.card)||[combatant.card];
          cards.filter(Boolean).forEach(removed=>state.initiativeDeck.discard.push(removed));
        }
        state.combatants=state.combatants.filter(x=>x.id!==combatant.id);save();render();
      });
      const holdBtn = document.createElement('button');
      holdBtn.type = 'button';
      holdBtn.className = `row-hold${combatant.onHold ? ' is-active' : ''}`;
      holdBtn.textContent = combatant.onHold ? 'On Hold' : 'Hold';
      holdBtn.title = combatant.onHold ? `Take ${combatant.name} off Hold` : `Put ${combatant.name} on Hold (moves below current turn)`;
      holdBtn.setAttribute('aria-pressed', String(Boolean(combatant.onHold)));
      holdBtn.hidden = !combatant.card;
      holdBtn.addEventListener('click', () => toggleHold(combatant.id));
      row.append(portrait,card,name,marker,turnArrows,jokerMoveControls,status,holdBtn,redraw,wildCardBadge,trackerToggle,remove);
      if(combatant.trackResources){
        const resources=document.createElement('div');resources.className='resource-trackers';
        resources.classList.add(combatant.entityType==='monster'?(combatant.wildcard?'is-wild-card':'is-extra'):'is-character');
        if(combatant.entityType==='monster'&&!combatant.wildcard){
          resources.append(makeResourceCounter(combatant,'count','Count',0,99));
          const extras=document.createElement('div');extras.className='extra-status-list';
          resizeExtraStates(combatant);
          combatant.extraShaken.forEach((shaken,index)=>{
            const extraRow=document.createElement('div');extraRow.className='extra-status-row';
            const number=document.createElement('span');number.className='extra-status-number';number.textContent=`Extra ${index+1}`;
            extraRow.append(number,makeStatusBar(combatant,index));
            extras.append(extraRow);
          });
          resources.append(extras);
          row.append(resources);
        }else{
          const trackerKeys=trackerKeysFor(combatant);
          trackerKeys.forEach(key=>{
            const label=key==='bennies'?'Bennies':key==='wounds'?'Wounds':'Count';
            const max=key==='wounds'?3:key==='count'?99:99;
            resources.append(makeResourceCounter(combatant,key,label,0,max));
          });
          resources.append(makeStatusBar(combatant));
          row.append(resources);
        }
      }
      ui.list.append(row);
      if(combatant.cardOptions?.length){
        const choice=document.createElement('div');choice.className='card-choice';
        const prompt=document.createElement('span');prompt.className='card-choice-prompt';prompt.textContent='Choose the card that counts for initiative';choice.append(prompt);
        combatant.cardOptions.forEach((option,optionIndex)=>{
          const button=document.createElement('button');button.type='button';button.className='card-choice-button';
          button.append(cardFace(option.card));
          const label=document.createElement('span');label.textContent=`${optionIndex===0?'Keep current':'Use new'} · ${cardDescription(option.card)}`;button.append(label);
          button.addEventListener('click',()=>chooseCard(combatant.id,optionIndex));choice.append(button);
        });
        ui.list.append(choice);
      }
    });
    ui.count.textContent=state.combatants.length;
    ui.round.textContent=String(state.round).padStart(2,'0');
    ui.empty.hidden=state.combatants.length>0;
    broadcastDisplayInitiative();
    const inHands=new Set(state.combatants.flatMap(c=>c.cardOptions?.map(option=>option.card)||[c.card]).filter(Boolean).map(cardKey));
    ui.deckStatus.textContent=`${state.initiativeDeck?.draw?.length??Math.max(0,54-inHands.size)} cards left`;
    const revealedJokers=state.combatants.filter(combatant=>activeJokerRevealIds.includes(combatant.id)&&combatant.card?.joker);
    const jokerReveal=$('#jokerReveal');
    jokerReveal.hidden=revealedJokers.length===0;
    $('#jokerRevealText').textContent=revealedJokers.length
      ?`${revealedJokers.map(combatant=>combatant.name).join(', ')} drew a Joker. +2 to Trait and damage rolls this round; all other players on their side receive a Benny. A Joker acts whenever its player chooses.`
      :'';
    $('#extraDeckStatus').textContent=`${state.extraDeck.length} cards left in this deck`;
    renderDraws();
    renderChase();
    renderDramaticTask();
    renderAdventureDeck();
  }
  function formatDrawerInitials(name) {
    const clean = String(name || '').trim();
    if (!clean) return 'GM';
    const parts = clean.split(/\s+/).filter(Boolean);
    if (parts.length >= 2) return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
    return clean.slice(0, 2).toUpperCase();
  }
  function renderDraws() {
    ui.drawList.replaceChildren();
    if(!state.cardDraws.length){const empty=document.createElement('div');empty.className='empty-draw';empty.textContent='Draw a card for any table moment.';ui.drawList.append(empty);if(deckDisplayVisible)broadcastDisplayDeck();return;}
    const inLan = Boolean(parentGM()?.lan?.me);
    state.cardDraws.forEach(item=>{
      const row=document.createElement('div');row.className='drawn-card-row';
      if(inLan || item.drawnBy){
        const initials=document.createElement('span');
        initials.className='draw-initials';
        const drawer=String(item.drawnBy||'GM');
        initials.textContent=formatDrawerInitials(drawer);
        initials.title=drawer;
        row.append(initials);
      }
      const face=cardFace(item.card);
      if(item.id&&item.id===activeDrawAnimationId)face.classList.add('is-dealing-card');
      row.append(face);
      const reason=document.createElement('span');reason.className=`draw-reason${item.reason?'':' no-reason'}`;reason.textContent=item.reason||'No reason added';
      row.append(reason);ui.drawList.append(row);
    });
    if(deckDisplayVisible)broadcastDisplayDeck();
  }
  function chaseOrder() {
    return [...state.chase.participants].sort((a,b) => {
      if (!a.card && !b.card) return a.name.localeCompare(b.name);
      if (!a.card) return 1;
      if (!b.card) return -1;
      if (a.card.joker || b.card.joker) return Number(b.card.joker) - Number(a.card.joker);
      return (Number(b.card.rank) || 0) - (Number(a.card.rank) || 0)
        || (Number(b.card.suit?.rank) || 0) - (Number(a.card.suit?.rank) || 0)
        || a.name.localeCompare(b.name);
    });
  }
  function isChaseComplication(participant) {
    return Boolean(participant.card && !participant.card.joker && participant.card.suit?.name === 'Clubs');
  }
  function chaseTrackSuitKey(card) {
    return card?.joker ? 'joker' : String(card?.suit?.name || '').toLocaleLowerCase();
  }
  function participantTokenLabel(name) {
    const words = String(name || '').trim().split(/\s+/).filter(Boolean);
    return words.length > 1 ? `${words[0][0]}${words[words.length - 1][0]}`.toLocaleUpperCase() : (words[0] || '?').slice(0, 2).toLocaleUpperCase();
  }
  function nextChaseTokenColor() {
    const used = new Set(state.chase.participants.map(participant=>participant.color));
    return CHASE_TOKEN_COLORS.find(color=>!used.has(color)) || CHASE_TOKEN_COLORS[state.chase.participants.length % CHASE_TOKEN_COLORS.length];
  }
  function clearChaseTokenDrag() {
    document.querySelectorAll('.chase-track-slot.drag-over').forEach(slot=>slot.classList.remove('drag-over'));
    document.querySelectorAll('.chase-token.is-dragging').forEach(token=>token.classList.remove('is-dragging'));
    document.body.classList.remove('chase-token-dragging');
    chaseTokenDrag = null;
  }
  function bindChaseTokenDrag(token, participant) {
    token.addEventListener('pointerdown',event=>{
      if(!event.isPrimary||event.button!==0)return;
      chaseTokenDrag={id:participant.id,pointerId:event.pointerId,startX:event.clientX,startY:event.clientY,started:false};
      try{token.setPointerCapture(event.pointerId);}catch{}
    });
    token.addEventListener('pointermove',event=>{
      if(!chaseTokenDrag||chaseTokenDrag.id!==participant.id||chaseTokenDrag.pointerId!==event.pointerId)return;
      if(!chaseTokenDrag.started&&Math.hypot(event.clientX-chaseTokenDrag.startX,event.clientY-chaseTokenDrag.startY)<8)return;
      chaseTokenDrag.started=true;
      event.preventDefault();
      token.classList.add('is-dragging');
      document.body.classList.add('chase-token-dragging');
      const slot=document.elementFromPoint(event.clientX,event.clientY)?.closest('.chase-track-slot');
      document.querySelectorAll('.chase-track-slot.drag-over').forEach(item=>item.classList.toggle('drag-over',item===slot));
      slot?.classList.add('drag-over');
    });
    const finish=event=>{
      if(!chaseTokenDrag||chaseTokenDrag.id!==participant.id||chaseTokenDrag.pointerId!==event.pointerId)return;
      const started=chaseTokenDrag.started;
      const slot=started?document.elementFromPoint(event.clientX,event.clientY)?.closest('.chase-track-slot'):null;
      const position=slot?Number(slot.dataset.position):NaN;
      const current=state.chase.participants.find(item=>item.id===participant.id);
      const moved=Boolean(current&&Number.isInteger(position)&&position>=0&&position<9&&current.position!==position);
      if(moved){
        current.position=position;
        state.chaseUpdatedAt=Date.now();
      }
      clearChaseTokenDrag();
      if(moved){
        const lan = parentGM()?.lan;
        if (lan?.me && typeof lan.api === 'function') {
          lan.api('/api/chase-move', {
            method: 'POST',
            body: JSON.stringify({ id: current.id, position }),
          }).then(result => {
            if (result?.state?.chase) {
              state.chase = result.state.chase;
              state.chaseUpdatedAt = Number(result.state.chaseUpdatedAt) || Date.now();
              if (lan.me.role === 'gm') {
                lastPublishedToolsSignature = stableJson(state);
                save();
              }
              render();
            }
          }).catch(error => console.error('Could not move chase token in LAN mode:', error));
        } else {
          save();
        }
        render();
      }
    };
    token.addEventListener('pointerup',finish);
    token.addEventListener('pointercancel',event=>{
      if(chaseTokenDrag?.id===participant.id&&chaseTokenDrag.pointerId===event.pointerId)clearChaseTokenDrag();
    });
  }
  function renderChase() {
    const chase = state.chase;
    const list = $('#chaseParticipantList');
    list.replaceChildren();
    chaseOrder().forEach(participant => {
      const row = document.createElement('div');
      const isDealing=cardDealAnimationIds.has(participant.id);
      const hasComplication = isChaseComplication(participant);
      row.className = `chase-participant-row${participant.card?.joker ? ' is-joker' : ''}${hasComplication ? ' has-complication' : ''}${isDealing?' is-dealing':''}`;
      if(isDealing)row.style.setProperty('--deal-delay',`${Math.min((cardDealAnimationOrder.get(participant.id)||0)*55,850)}ms`);
      const card=participant.card?cardFace(participant.card):Object.assign(document.createElement('div'),{className:'card-face pending',textContent:'···'});
      if(isDealing&&participant.card)card.classList.add('is-dealing-card');
      row.append(card);
      const details=document.createElement('div');details.className='chase-participant-details';
      const swatch=document.createElement('span');swatch.className='chase-participant-swatch';swatch.style.setProperty('--chase-token-color',participant.color);swatch.setAttribute('aria-hidden','true');
      const name = document.createElement('span'); name.className = 'chase-participant-name'; name.textContent = participant.name;
      details.append(swatch,name);
      const remove = document.createElement('button'); remove.type = 'button'; remove.className = 'row-menu'; remove.textContent = '×';
      remove.title = `Remove ${participant.name} from chase`; remove.setAttribute('aria-label', remove.title);
      remove.addEventListener('click', () => { chase.participants = chase.participants.filter(item => item.id !== participant.id); save(); render(); });
      row.append(details, remove);
      list.append(row);
    });
    const track = $('#chaseTrack');
    track.replaceChildren();
    chase.trackCards.forEach((trackCard,index)=>{
      const slot = document.createElement('div'); slot.className='chase-track-slot';
      slot.dataset.position=String(index);
      const position = document.createElement('span'); position.className='chase-track-position'; position.textContent=`CARD ${index+1}`;
      const face = cardFace(trackCard); face.classList.add('chase-track-face');
      const tokens = document.createElement('div'); tokens.className='chase-track-tokens';
      chase.participants.filter(participant=>participant.position===index).forEach(participant=>{
        const tokenControl=document.createElement('div');tokenControl.className='chase-token-control';
        const moveBack=document.createElement('button');moveBack.type='button';moveBack.className='chase-token-move';moveBack.textContent='‹';moveBack.disabled=participant.position<=0;
        moveBack.title=`Move ${participant.name} back one Chase Card`;moveBack.setAttribute('aria-label',moveBack.title);
        moveBack.addEventListener('click',()=>{participant.position=Math.max(0,participant.position-1);save();render();});
        const token = document.createElement('span');
        token.className=`chase-token${isChaseComplication(participant)?' triggers-complication':''}`;
        token.style.setProperty('--chase-token-color',participant.color);
        token.textContent=participantTokenLabel(participant.name);
        token.title=`${participant.name}${isChaseComplication(participant)?' · Club Action Card: complication':''}`;
        token.setAttribute('aria-label',token.title);
        bindChaseTokenDrag(token,participant);
        const moveAhead=document.createElement('button');moveAhead.type='button';moveAhead.className='chase-token-move';moveAhead.textContent='›';moveAhead.disabled=participant.position>=8;
        moveAhead.title=`Move ${participant.name} ahead one Chase Card`;moveAhead.setAttribute('aria-label',moveAhead.title);
        moveAhead.addEventListener('click',()=>{participant.position=Math.min(8,participant.position+1);save();render();});
        tokenControl.append(moveBack,token,moveAhead);tokens.append(tokenControl);
      });
      slot.append(position,face,tokens); track.append(slot);
    });
    const complicationNames = new Map();
    chase.participants.filter(isChaseComplication).forEach(participant=>{
      const trackCard=chase.trackCards[participant.position];
      const suitKey=chaseTrackSuitKey(trackCard);
      if(!complicationNames.has(suitKey))complicationNames.set(suitKey,[]);
      complicationNames.get(suitKey).push(participant.name);
    });
    document.querySelectorAll('.chase-complication-table tbody tr').forEach(row=>{
      const namesCell=row.querySelector('.chase-complication-participants');
      const names=complicationNames.get(row.dataset.chaseSuit)||[];
      row.classList.toggle('is-highlighted',names.length>0);
      namesCell.replaceChildren();
      names.forEach(name=>{const tag=document.createElement('span');tag.className='chase-complication-tag';tag.textContent=name;namesCell.append(tag);});
    });
    $('#chaseParticipantCount').textContent = chase.participants.length;
    $('#chaseRound').textContent = String(chase.round).padStart(2, '0');
    $('#chaseEmpty').hidden = chase.participants.length > 0;
    $('#chaseDeckStatus').textContent = `${chase.deck?.draw?.length ?? 54} cards left`;
    $('#dealChaseCards').disabled = chase.participants.length === 0;
  }
  function ensureAdventureDeckState() {
    if (!state.adventureDeck || typeof state.adventureDeck !== 'object') {
      state.adventureDeck = normalizeAdventureDeck(null);
    }
    return state.adventureDeck;
  }
  function notifyAdventureDeckChanged() {
    try {
      const targetWin = hostWindow();
      targetWin?.dispatchEvent?.(new CustomEvent('gm-adventure-deck-updated'));
    } catch (_) {}
  }
  function saveAdventureDeck() {
    save();
    notifyAdventureDeckChanged();
    renderAdventureDeck();
  }
  function openAdventureGiveDialog({ title: dialogTitle, subtitle: dialogSubtitle, targets, confirmLabel, onConfirm }) {
    if (!Array.isArray(targets) || !targets.length) return;
    const dialog = document.createElement('dialog');
    dialog.className = 'adv-manager-dialog adv-trade-dialog';

    const header = document.createElement('div');
    header.className = 'adv-manager-header';
    const headingWrap = document.createElement('div');
    const title = document.createElement('h2');
    title.textContent = dialogTitle;
    const subtitle = document.createElement('div');
    subtitle.className = 'adv-manager-subtitle';
    subtitle.textContent = dialogSubtitle;
    headingWrap.append(title, subtitle);
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'adv-manager-close';
    closeBtn.setAttribute('aria-label', 'Close');
    closeBtn.textContent = '×';
    closeBtn.addEventListener('click', () => dialog.close());
    header.append(headingWrap, closeBtn);

    const form = document.createElement('form');
    const body = document.createElement('div');
    body.className = 'adv-trade-body';
    const field = document.createElement('label');
    field.className = 'adv-manager-field';
    const labelText = document.createElement('span');
    labelText.textContent = 'Give to character';
    const select = document.createElement('select');
    select.required = true;
    targets.forEach(target => {
      const option = document.createElement('option');
      option.value = target.id;
      option.textContent = target.name;
      select.appendChild(option);
    });
    field.append(labelText, select);
    body.appendChild(field);

    const footer = document.createElement('div');
    footer.className = 'adv-manager-footer';
    const spacer = document.createElement('span');
    const group = document.createElement('div');
    group.className = 'adv-manager-footer-group';
    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'button button-secondary';
    cancelBtn.textContent = 'Cancel';
    cancelBtn.addEventListener('click', () => dialog.close());
    const confirmBtn = document.createElement('button');
    confirmBtn.type = 'submit';
    confirmBtn.className = 'button button-primary';
    confirmBtn.textContent = confirmLabel;
    group.append(cancelBtn, confirmBtn);
    footer.append(spacer, group);

    form.append(body, footer);
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const target = targets.find(p => p.id === select.value);
      if (!target) return;
      if (onConfirm(target) === false) return;
      dialog.close();
    });

    dialog.append(header, form);
    dialog.addEventListener('click', (event) => {
      if (event.target === dialog) dialog.close();
    });
    dialog.addEventListener('close', () => dialog.remove());
    document.body.appendChild(dialog);
    dialog.showModal();
    select.focus();
  }
  function getAvailableAdventurePool(adv) {
    const catalog = window.AdventureDeckCatalog;
    if (!catalog) return [];
    const selectedIds = catalog.getIdsForSets(adv.selectedSets);
    const held = new Set();
    adv.players.forEach(p => (p.cards || []).forEach(id => held.add(id)));
    const discarded = new Set((adv.discard || []).map(d => d.cardId));
    return selectedIds.filter(id => !held.has(id) && !discarded.has(id));
  }
  function drawOneAdventureCardId(adv) {
    const catalog = window.AdventureDeckCatalog;
    if (!catalog) return null;
    const allowedSet = new Set(catalog.getIdsForSets(adv.selectedSets));
    adv.deck = (adv.deck || []).filter(id => allowedSet.has(id));
    if (!adv.deck.length) {
      const refill = getAvailableAdventurePool(adv);
      if (!refill.length) return null;
      adv.deck = catalog.shuffleIds(refill);
    }
    return adv.deck.shift() || null;
  }
  function renderAdventureDeck() {
    const panel = $('#adventureDeckPanel');
    const catalog = window.AdventureDeckCatalog;
    if (!panel || !catalog) return;
    const adv = ensureAdventureDeckState();
    const isPlayer = parentGM()?.lan?.me?.role === 'player';

    // Keep draw pile count accurate against the currently selected sets.
    const allowedSet = new Set(catalog.getIdsForSets(adv.selectedSets));
    const remainingCount = (adv.deck || []).filter(id => allowedSet.has(id)).length;
    const remainingEl = $('#adventureDeckRemaining');
    if (remainingEl) remainingEl.textContent = `${remainingCount} ${remainingCount === 1 ? 'card' : 'cards'} in deck`;

    const perPlayerInput = $('#adventureCardsPerPlayer');
    if (perPlayerInput && document.activeElement !== perPlayerInput) {
      perPlayerInput.value = String(adv.cardsPerPlayer || 1);
    }

    const setsList = $('#adventureSetsList');
    if (setsList) {
      setsList.replaceChildren();
      catalog.getSets().forEach(setName => {
        const count = catalog.cards.filter(c => c.set === setName).length;
        const label = document.createElement('label');
        label.className = 'adventure-set-option';
        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.checked = adv.selectedSets.includes(setName);
        cb.disabled = isPlayer;
        cb.addEventListener('change', () => {
          const next = new Set(adv.selectedSets);
          if (cb.checked) next.add(setName);
          else if (next.size > 1) next.delete(setName);
          else { cb.checked = true; return; }
          adv.selectedSets = Array.from(next);
          adv.deck = catalog.shuffleIds(getAvailableAdventurePool(adv));
          saveAdventureDeck();
        });
        const span = document.createElement('span');
        span.textContent = setName;
        const small = document.createElement('small');
        small.textContent = `(${count})`;
        label.append(cb, span, small);
        setsList.appendChild(label);
      });
    }

    const playersList = $('#adventurePlayersList');
    if (playersList) {
      playersList.replaceChildren();
      if (!adv.players.length) {
        const empty = document.createElement('div');
        empty.className = 'adventure-empty';
        empty.textContent = isPlayer
          ? 'No Adventure Deck cards have been dealt yet.'
          : 'Add players manually or click Import open to pull in open character notes.';
        playersList.appendChild(empty);
      } else {
        adv.players.forEach(player => {
          const group = document.createElement('section');
          group.className = 'adventure-player-group';

          const head = document.createElement('div');
          head.className = 'adventure-player-head';
          const ident = document.createElement('div');
          ident.className = 'adventure-player-identity';
          const nameEl = document.createElement('h3');
          nameEl.className = 'adventure-player-name';
          nameEl.textContent = player.name;
          const countEl = document.createElement('span');
          countEl.className = 'adventure-player-count';
          countEl.textContent = `${(player.cards || []).length} / ${adv.cardsPerPlayer} cards`;
          ident.append(nameEl, countEl);

          const actions = document.createElement('div');
          actions.className = 'adventure-player-actions';
          if (!isPlayer) {
            const drawBtn = document.createElement('button');
            drawBtn.type = 'button';
            drawBtn.className = 'button button-secondary';
            drawBtn.textContent = '＋ Draw';
            drawBtn.title = `Draw a card for ${player.name}`;
            drawBtn.addEventListener('click', () => {
              const cardId = drawOneAdventureCardId(adv);
              if (!cardId) return;
              playSound('card-flick');
              player.cards.push(cardId);
              saveAdventureDeck();
            });
            const removeBtn = document.createElement('button');
            removeBtn.type = 'button';
            removeBtn.className = 'text-button';
            removeBtn.textContent = '×';
            removeBtn.title = `Remove ${player.name}`;
            removeBtn.setAttribute('aria-label', `Remove ${player.name}`);
            removeBtn.addEventListener('click', () => {
              // Return any held cards to the deck when removing a player.
              (player.cards || []).forEach(id => adv.deck.push(id));
              adv.deck = catalog.shuffleIds(adv.deck);
              adv.players = adv.players.filter(p => p.id !== player.id);
              saveAdventureDeck();
            });
            actions.append(drawBtn, removeBtn);
          }
          head.append(ident, actions);
          group.appendChild(head);

          const grid = document.createElement('div');
          grid.className = 'adventure-cards-grid';
          if (!player.cards || !player.cards.length) {
            const emptyHand = document.createElement('div');
            emptyHand.className = 'adventure-empty';
            emptyHand.textContent = 'No cards assigned yet.';
            grid.appendChild(emptyHand);
          } else {
            player.cards.forEach((cardId, cardIndex) => {
              const card = catalog.getCardById(cardId);
              if (!card) return;
              const el = document.createElement('article');
              el.className = 'adv-card';

              const cardHead = document.createElement('div');
              cardHead.className = 'adv-card-header';
              const titleEl = document.createElement('div');
              titleEl.className = 'adv-card-title';
              titleEl.textContent = card.name;
              const setEl = document.createElement('span');
              setEl.className = 'adv-card-set';
              setEl.textContent = card.set;
              cardHead.append(titleEl, setEl);

              const flavorEl = document.createElement('p');
              flavorEl.className = 'adv-card-flavor';
              flavorEl.textContent = card.flavor;

              const powerEl = document.createElement('p');
              powerEl.className = 'adv-card-power';
              powerEl.textContent = card.power;

              el.append(cardHead, flavorEl, powerEl);

              if (!isPlayer) {
                const cardActions = document.createElement('div');
                cardActions.className = 'adv-card-actions';

                const tradeBtn = document.createElement('button');
                tradeBtn.type = 'button';
                tradeBtn.className = 'button button-secondary';
                tradeBtn.textContent = 'Trade';
                const canTrade = adv.players.some(p => p.id !== player.id);
                tradeBtn.disabled = !canTrade;
                tradeBtn.title = canTrade
                  ? `Give ${card.name} to another character`
                  : 'Add another character to trade cards';
                tradeBtn.addEventListener('click', () => {
                  openAdventureGiveDialog({
                    title: 'Trade card',
                    subtitle: `${card.name} — from ${player.name}`,
                    targets: (adv.players || []).filter(p => p.id !== player.id),
                    confirmLabel: 'Trade card',
                    onConfirm: (target) => {
                      if (!Array.isArray(player.cards) || player.cards[cardIndex] !== card.id) return false;
                      player.cards.splice(cardIndex, 1);
                      if (!Array.isArray(target.cards)) target.cards = [];
                      target.cards.push(card.id);
                      playSound('card-flick');
                      saveAdventureDeck();
                    }
                  });
                });

                const redrawBtn = document.createElement('button');
                redrawBtn.type = 'button';
                redrawBtn.className = 'button button-secondary';
                redrawBtn.textContent = 'Re-draw';
                redrawBtn.title = 'Return this card to the deck and draw a replacement';
                redrawBtn.addEventListener('click', () => {
                  const replacementId = drawOneAdventureCardId(adv);
                  if (!replacementId) return;
                  playSound('card-flick');
                  // Put the replaced card back into the draw pile and reshuffle.
                  adv.deck.push(cardId);
                  adv.deck = catalog.shuffleIds(adv.deck);
                  player.cards.splice(cardIndex, 1, replacementId);
                  saveAdventureDeck();
                });

                const discardBtn = document.createElement('button');
                discardBtn.type = 'button';
                discardBtn.className = 'button button-secondary';
                discardBtn.textContent = 'Discard';
                discardBtn.title = 'Mark this card as used and add it to discard history';
                discardBtn.addEventListener('click', () => {
                  playSound('card-flick');
                  player.cards.splice(cardIndex, 1);
                  adv.discard.unshift({
                    cardId: card.id,
                    set: card.set,
                    name: card.name,
                    flavor: card.flavor,
                    power: card.power,
                    playerName: player.name,
                    discardedAt: Date.now(),
                  });
                  saveAdventureDeck();
                });

                cardActions.append(tradeBtn, redrawBtn, discardBtn);
                el.appendChild(cardActions);
              }
              grid.appendChild(el);
            });
          }
          group.appendChild(grid);
          playersList.appendChild(group);
        });
      }
    }

    const discardList = $('#adventureDiscardList');
    if (discardList) {
      discardList.replaceChildren();
      if (!adv.discard.length) {
        const empty = document.createElement('div');
        empty.className = 'adventure-empty';
        empty.textContent = 'No cards discarded yet.';
        discardList.appendChild(empty);
      } else {
        adv.discard.forEach((entry, discardIndex) => {
          const row = document.createElement('div');
          row.className = 'adventure-discard-row';
          const main = document.createElement('div');
          main.className = 'adventure-discard-main';
          const title = document.createElement('div');
          title.className = 'adventure-discard-title';
          title.textContent = entry.name;
          const power = document.createElement('div');
          power.className = 'adventure-discard-power';
          power.textContent = entry.power || entry.flavor || '';
          main.append(title, power);

          const meta = document.createElement('div');
          meta.className = 'adventure-discard-meta';
          const timeText = catalog.formatDiscardTime(entry.discardedAt);
          meta.textContent = `${entry.playerName}${timeText ? ` · ${timeText}` : ''}`;

          if (!isPlayer) {
            const side = document.createElement('div');
            side.className = 'adventure-discard-side';
            const hasCard = Boolean(entry.cardId && catalog.getCardById(entry.cardId));
            const hasPlayers = Array.isArray(adv.players) && adv.players.length > 0;
            const giveBtn = document.createElement('button');
            giveBtn.type = 'button';
            giveBtn.className = 'button button-secondary adventure-discard-give-btn';
            giveBtn.textContent = 'Give';
            giveBtn.disabled = !hasCard || !hasPlayers;
            giveBtn.title = !hasCard
              ? 'This card is no longer in the catalog'
              : !hasPlayers
                ? 'Add an active character to give this card'
                : `Give ${entry.name} to an active character`;
            giveBtn.addEventListener('click', () => {
              openAdventureGiveDialog({
                title: 'Give discarded card',
                subtitle: `${entry.name} — from discard pile`,
                targets: adv.players || [],
                confirmLabel: 'Give card',
                onConfirm: (target) => {
                  if (adv.discard[discardIndex] !== entry) return false;
                  adv.discard.splice(discardIndex, 1);
                  if (!Array.isArray(target.cards)) target.cards = [];
                  target.cards.push(entry.cardId);
                  playSound('card-flick');
                  saveAdventureDeck();
                }
              });
            });
            side.append(meta, giveBtn);
            row.append(main, side);
          } else {
            row.append(main, meta);
          }
          discardList.appendChild(row);
        });
      }
    }
  }
  async function importOpenAdventurePlayers() {
    const button = $('#importOpenAdventurePlayers');
    const status = $('#adventureImportOpenStatus');
    if (!button || !status) return;
    button.disabled = true;
    const gm = parentGM();
    const sidebar = gm?.sidebarData;
    const readFile = gm?.data?.readFile;
    if (!sidebar || typeof readFile !== 'function') {
      status.hidden = false;
      status.textContent = 'The GM document workspace is not ready. Try again in a moment.';
      button.disabled = false;
      return;
    }
    try {
      await sidebar.readyPromise;
      const paths = sidebar.getWorkspaceDocuments?.() || [];
      const activeDocument = sidebar.getActiveDocument?.() || {};
      const entries = [];
      for (const path of paths) {
        const markdown = path === activeDocument.path && typeof activeDocument.markdown === 'string'
          ? activeDocument.markdown : await readFile.call(gm.data, path);
        const entry = markdown == null ? null : nameFromOpenDocument(path, markdown, path === activeDocument.path ? activeDocument : null);
        // Characters only — exclude monsters and NPCs.
        if (entry?.type === 'character') entries.push({ ...entry, documentPath: String(path || '') });
      }
      const adv = ensureAdventureDeckState();
      const seen = new Set(adv.players.map(item => normalizedCombatantIdentity(item.name)).filter(Boolean));
      let added = 0;
      entries.forEach(entry => {
        const identity = normalizedCombatantIdentity(entry.name);
        if (!identity) return;
        const existing = adv.players.find(p => normalizedCombatantIdentity(p.name) === identity);
        if (existing) {
          if (!existing.documentPath && entry.documentPath) existing.documentPath = entry.documentPath;
          return;
        }
        if (seen.has(identity)) return;
        seen.add(identity);
        adv.players.push({
          id: crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`,
          name: entry.name,
          documentPath: entry.documentPath,
          cards: [],
        });
        added += 1;
      });
      status.hidden = false;
      status.textContent = added
        ? `Added ${added} open ${added === 1 ? 'character' : 'characters'}.`
        : entries.length ? 'All open character documents are already listed.' : 'No open character documents found.';
      saveAdventureDeck();
    } catch (error) {
      status.hidden = false;
      status.textContent = `Could not load open character names: ${error?.message || error}`;
    } finally {
      button.disabled = false;
    }
  }
  function renderDramaticTask() {
    const task = state.dramaticTask;
    const setup = $('#dramaticSetup');
    const live = $('#dramaticLive');
    const running = task.status !== 'setup';
    setup.hidden = running;
    live.hidden = !running;
    $('#dramaticAddForm').hidden = running;
    if (running) $('#dramaticImportOpenStatus').hidden = true;
    const participantList = $('#dramaticParticipantList');
    participantList.replaceChildren();
    const orderedParticipants = [...task.participants].sort((a, b) => {
      if (!a.card && !b.card) return a.name.localeCompare(b.name);
      if (!a.card) return 1;
      if (!b.card) return -1;
      if (a.card.joker || b.card.joker) return Number(b.card.joker) - Number(a.card.joker);
      return (Number(b.card.rank) || 0) - (Number(a.card.rank) || 0)
        || (Number(b.card.suit?.rank) || 0) - (Number(a.card.suit?.rank) || 0)
        || a.name.localeCompare(b.name);
    });
    orderedParticipants.forEach(participant => {
      const row = document.createElement('div');
      const complication = Boolean(participant.card && !participant.card.joker && participant.card.suit?.name === 'Clubs');
      row.className = `dramatic-participant-row${participant.card?.joker ? ' is-joker' : ''}${complication ? ' has-complication' : ''}`;
      const name = document.createElement('span');
      name.className = 'dramatic-participant-name';
      name.textContent = participant.name;
      row.append(name);
      if (complication) {
        const badge = document.createElement('span');
        badge.className = 'dramatic-complication-badge';
        badge.textContent = '♣ COMPLICATION · −2';
        badge.title = 'Task and Support rolls take −2; failure during this complication fails the task.';
        row.append(badge);
      } else if (participant.card?.joker) {
        const badge = document.createElement('span');
        badge.className = 'dramatic-joker-badge';
        badge.textContent = 'JOKER · +2';
        badge.title = 'Jokers grant +2 to Trait and damage rolls.';
        row.append(badge);
      }
      const card = participant.card ? cardFace(participant.card) : document.createElement('div');
      if (!participant.card) card.className = 'card-face pending';
      card.title = participant.card ? cardDescription(participant.card) : 'No Action Card dealt';
      row.append(card);
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'row-menu dramatic-participant-remove';
      remove.textContent = '×';
      remove.title = `Remove ${participant.name}`;
      remove.setAttribute('aria-label', remove.title);
      remove.addEventListener('click', () => {
        if (participant.card) task.cardDeck.discard.push(participant.card);
        task.participants = task.participants.filter(item => item.id !== participant.id);
        save(); render();
      });
      row.append(remove);
      participantList.append(row);
    });
    $('#dramaticParticipantCount').textContent = task.participants.length;
    $('#dramaticEmptyParticipants').hidden = task.participants.length > 0;
    $('#dramaticDeckStatus').textContent = `${task.cardDeck.draw.length} cards left`;
    $('#dramaticCardHint').textContent = task.status === 'active'
      ? 'Next round deals a fresh Action Card to each participant.'
      : task.status === 'setup' ? 'Cards are dealt when you start the task.' : 'Task ended; reset to run it again.';
    $('#dramaticActiveComplication').hidden = !task.participants.some(participant =>
      participant.card && !participant.card.joker && participant.card.suit?.name === 'Clubs'
    );
    if (!running) {
      $('#dramaticTaskName').value = task.title;
      $('#dramaticTargetTokens').value = task.targetTokens;
      $('#dramaticRoundLimit').value = task.maxRounds;
      if (dramaticDisplayVisible) broadcastDisplayDramatic();
      return;
    }

    $('#dramaticLiveName').textContent = task.title || 'Dramatic Task';
    $('#dramaticTokenCount').textContent = task.tokens;
    $('#dramaticTokenTarget').textContent = task.targetTokens;
    $('#dramaticRoundCount').textContent = `${task.currentRound} / ${task.maxRounds}`;
    const progress = Math.min(100, Math.round((task.tokens / task.targetTokens) * 100));
    const progressBar = $('.dramatic-progress');
    progressBar.setAttribute('aria-valuemax', String(task.targetTokens));
    progressBar.setAttribute('aria-valuenow', String(Math.min(task.tokens, task.targetTokens)));
    $('#dramaticProgressFill').style.width = `${progress}%`;
    const track = $('#dramaticTokenTrack');
    track.replaceChildren();
    if (task.targetTokens <= 30) {
      for (let i = 0; i < task.targetTokens; i += 1) {
        const token = document.createElement('span');
        token.className = `dramatic-token${i < task.tokens ? ' earned' : ''}`;
        track.append(token);
      }
    }
    const outcome = $('#dramaticOutcome');
    outcome.className = `dramatic-outcome${task.status === 'complete' ? ' success' : task.status === 'expired' ? ' failed' : ''}`;
    outcome.textContent = task.status === 'complete'
      ? 'TASK COMPLETE'
      : task.status === 'expired'
        ? `TIME UP · ${task.tokens} OF ${task.targetTokens} TOKENS`
        : `ROUND ${task.currentRound} · ${task.maxRounds - task.currentRound} ${task.maxRounds - task.currentRound === 1 ? 'ROUND' : 'ROUNDS'} AFTER THIS`;
    const active = task.status === 'active';
    $('#addTaskSuccess').disabled = !active;
    $('#addTaskRaise').disabled = !active;
    $('#endTaskRound').disabled = !active;
    $('#undoTaskAction').disabled = task.actions.length === 0;
    $('#endTaskRound').textContent = task.currentRound >= task.maxRounds ? 'Finish task' : 'Next round';
    if (dramaticDisplayVisible) broadcastDisplayDramatic();
  }
  function dealChaseRound() {
    const chase = state.chase;
    if (!chase.participants.length) { $('#chaseParticipantName').focus(); return; }
    chase.deck ||= {draw:shuffledDeck(),discard:[]};
    chase.participants.forEach(participant => {
      if (participant.card) chase.deck.discard.push(participant.card);
      participant.card = null;
    });
    if (!chase.deck.draw.length) {
      playSound('card-fan');
      chase.deck.draw = shuffleInPlace([...chase.deck.discard]);
      chase.deck.discard = [];
    }
    chase.round += 1;
    chase.participants.forEach(participant => {
      if (!chase.deck.draw.length) return;
      participant.card = chase.deck.draw.shift();
    });
    if (chase.participants.some(participant => participant.card?.joker)) {
      chase.deck.draw = shuffleInPlace([...chase.deck.draw,...chase.deck.discard]);
      chase.deck.discard = [];
    }
    beginCardDealAnimation(chaseOrder().map(participant=>participant.id));
    save(); render();
  }
  function makeResourceCounter(combatant,key,label,min,max){
    const linkedTracker=combatant.gmTrackers?.[key];
    if(linkedTracker?.enforceMax&&Number.isFinite(linkedTracker.max))max=linkedTracker.max;
    const group=document.createElement('div');group.className='resource-counter';
    const title=document.createElement('span');title.className='resource-name';
    const icon=document.createElement('span');icon.className=`resource-icon ${key==='bennies'?'coin':key==='count'?'count':'heart'}`;
    icon.textContent=key==='bennies'?'🪙':key==='count'?'#':'♥';icon.setAttribute('aria-hidden','true');
    const titleText=document.createElement('span');titleText.className='resource-label';titleText.textContent=label;
    title.append(icon,titleText);group.append(title);
    const controls=document.createElement('div');controls.className='resource-stepper';
    const value=Math.max(min,Math.min(max,Number(combatant[key])||0));combatant[key]=value;
    const minus=document.createElement('button');minus.type='button';minus.textContent='−';minus.disabled=value<=min;minus.setAttribute('aria-label',`Remove one ${label.toLowerCase()} for ${combatant.name}`);
    minus.addEventListener('click',()=>changeResource(combatant.id,key,-1,min,max));
    const number=document.createElement('strong');number.textContent=value;
    const plus=document.createElement('button');plus.type='button';plus.textContent='+';plus.disabled=value>=max;plus.setAttribute('aria-label',`Add one ${label.toLowerCase()} for ${combatant.name}`);
    plus.addEventListener('click',()=>changeResource(combatant.id,key,1,min,max));
    controls.append(minus,number,plus);group.append(controls);return group;
  }
  function changeResource(id,key,delta,min,max){
    const combatant=state.combatants.find(c=>c.id===id);if(!combatant)return;
    const wasShaken=Boolean(combatant.shaken);
    combatant[key]=Math.max(min,Math.min(max,(Number(combatant[key])||0)+delta));
    if(key==='count'&&combatant.entityType==='monster'&&!combatant.wildcard)resizeExtraStates(combatant);
    syncGmTracker(combatant,key);save();render();
    if(wasShaken!==Boolean(combatant.shaken)){
      combatant.noteShaken=Boolean(combatant.shaken);
      save();
      syncStatusToOpenDocument(combatant,'Shaken',combatant.shaken);
    }
  }
  function syncStatusToOpenDocument(combatant,label,checked){
    const sidebar=parentGM()?.sidebarData;
    if(!combatant.documentPath||typeof sidebar?.updateInitiativeTask!=='function')return;
    Promise.resolve(sidebar.updateInitiativeTask(combatant.documentPath,label,checked)).catch(error=>{
      console.warn(`Could not update ${label} in ${combatant.name}'s note`,error);
    });
  }
  function syncStatusesToOpenDocument(combatant){
    const sidebar=parentGM()?.sidebarData;
    if(!combatant?.documentPath||typeof sidebar?.updateInitiativeStatuses!=='function')return;
    const list=normalizeStatusList(combatant.statuses);
    Promise.resolve(sidebar.updateInitiativeStatuses(combatant.documentPath,list)).catch(error=>{
      console.warn(`Could not update statuses in ${combatant.name}'s note`,error);
    });
  }
  function applyNoteStatuses(path,statuses){
    const normalizedPath=normalizedDocumentPath(path);
    if(!normalizedPath)return false;
    const combatant=state.combatants.find(item=>normalizedDocumentPath(item.documentPath)===normalizedPath);
    if(!combatant)return false;
    const next=normalizeStatusList(statuses);
    combatant.statuses=next;
    if(!(combatant.entityType==='monster'&&!combatant.wildcard)){
      combatant.shaken=next.some(s=>s.id==='shaken');
      combatant.noteShaken=combatant.shaken;
    }
    combatant.trackResources=true;
    save();
    render();
    return true;
  }
  function getCombatantStatuses(combatant,extraIndex=null){
    if(Number.isInteger(extraIndex)){
      resizeExtraStates(combatant);
      return normalizeStatusList(combatant.extraStatuses[extraIndex]);
    }
    return normalizeStatusList(combatant.statuses);
  }
  function setCombatantStatuses(combatant,nextList,extraIndex=null){
    const normalized=normalizeStatusList(nextList);
    if(Number.isInteger(extraIndex)){
      resizeExtraStates(combatant);
      combatant.extraStatuses[extraIndex]=normalized;
      combatant.extraShaken[extraIndex]=normalized.some(s=>s.id==='shaken');
      combatant.shaken=combatant.extraShaken.length>0&&combatant.extraShaken.every(Boolean);
    }else{
      combatant.statuses=normalized;
      combatant.shaken=normalized.some(s=>s.id==='shaken');
      combatant.noteShaken=combatant.shaken;
      save();render();
      syncStatusesToOpenDocument(combatant);
      return;
    }
    save();render();
  }
  function makeStatusBar(combatant,extraIndex=null){
    const isExtra=Number.isInteger(extraIndex);
    const barKey=`${combatant.id}:${isExtra?extraIndex:'main'}`;
    const bar=document.createElement('div');
    bar.className=`status-bar${isExtra?' is-extra':''}`;

    const activeList=sortStatuses(getCombatantStatuses(combatant,extraIndex));
    const showAll=statusExpandedChips.has(barKey);
    const hiddenCount=!showAll&&activeList.length>STATUS_VISIBLE_CAP?activeList.length-STATUS_VISIBLE_CAP:0;
    const visibleList=hiddenCount>0?activeList.slice(0,STATUS_VISIBLE_CAP):activeList;
    const chips=document.createElement('div');
    chips.className='status-chips';

    visibleList.forEach(entry=>{
      const def=getStatusDef(entry.id);
      const chip=document.createElement('div');
      chip.className=`status-chip${entry.id==='shaken'?' is-shaken':''}${statusPickerState.key===barKey&&statusPickerState.expandedId===entry.id?' is-selected':''}`;

      const mainBtn=document.createElement('button');
      mainBtn.type='button';
      mainBtn.className='status-chip-main';
      mainBtn.title=def?.summary||def?.label||entry.id;
      mainBtn.textContent=`${def?.icon||'•'} ${def?.label||entry.id}${!def?.stackable&&entry.count>1?` ×${entry.count}`:''}`;
      mainBtn.addEventListener('click',e=>{
        e.stopPropagation();
        if(statusPickerState.key===barKey&&statusPickerState.expandedId===entry.id){
          statusPickerState.expandedId='';
        }else{
          statusPickerState.key=barKey;
          statusPickerState.expandedId=entry.id;
          statusPickerState.escalateKey='';
        }
        render();
      });
      chip.append(mainBtn);

      if(def?.stackable){
        const dec=document.createElement('button');
        dec.type='button';dec.className='status-chip-step';dec.textContent='−';
        dec.title=`Decrease ${def.label}`;
        dec.addEventListener('click',e=>{
          e.stopPropagation();
          const next=activeList.map(s=>s.id===entry.id?{...s,count:s.count-1}:s).filter(s=>s.count>0);
          setCombatantStatuses(combatant,next,extraIndex);
        });
        const cnt=document.createElement('span');cnt.className='status-chip-count';cnt.textContent=String(entry.count);
        const inc=document.createElement('button');
        inc.type='button';inc.className='status-chip-step';inc.textContent='+';
        inc.title=`Stack ${def.label}`;
        inc.addEventListener('click',e=>{
          e.stopPropagation();
          const next=activeList.map(s=>s.id===entry.id?{...s,count:s.count+1}:s);
          setCombatantStatuses(combatant,next,extraIndex);
        });
        chip.append(dec,cnt,inc);
      }

      if(def?.defaultSource){
        const ref=document.createElement('button');
        ref.type='button';ref.className='status-chip-link';ref.textContent='↗';
        ref.title=`Open ${def.label} in rulebook`;
        ref.addEventListener('click',e=>{
          e.stopPropagation();
          openStatusRulebookSource(def.defaultSource);
        });
        chip.append(ref);
      }

      const rem=document.createElement('button');
      rem.type='button';rem.className='status-chip-remove';rem.textContent='×';
      rem.title=`Remove ${def?.label||entry.id}`;
      rem.addEventListener('click',e=>{
        e.stopPropagation();
        const next=activeList.filter(s=>s.id!==entry.id);
        if(statusPickerState.key===barKey&&statusPickerState.expandedId===entry.id)statusPickerState.expandedId='';
        setCombatantStatuses(combatant,next,extraIndex);
      });
      chip.append(rem);
      chips.append(chip);
    });

    if(hiddenCount>0){
      const moreBtn=document.createElement('button');
      moreBtn.type='button';
      moreBtn.className='status-more-button';
      moreBtn.textContent=`+${hiddenCount} more`;
      moreBtn.title=activeList.slice(STATUS_VISIBLE_CAP).map(s=>getStatusDef(s.id)?.label||s.id).join(', ');
      moreBtn.addEventListener('click',e=>{
        e.stopPropagation();
        statusExpandedChips.add(barKey);
        render();
      });
      chips.append(moreBtn);
    }else if(showAll&&activeList.length>STATUS_VISIBLE_CAP){
      const lessBtn=document.createElement('button');
      lessBtn.type='button';
      lessBtn.className='status-more-button';
      lessBtn.textContent='Show less';
      lessBtn.addEventListener('click',e=>{
        e.stopPropagation();
        statusExpandedChips.delete(barKey);
        render();
      });
      chips.append(lessBtn);
    }

    const pickerOpen=statusPickerState.key===barKey&&statusPickerState.expandedId==='__picker__';
    const addBtn=document.createElement('button');
    addBtn.type='button';
    addBtn.className='status-add-button';
    addBtn.textContent=pickerOpen?'Close':'+ Status';
    addBtn.setAttribute('aria-expanded',String(pickerOpen));
    addBtn.addEventListener('click',e=>{
      e.stopPropagation();
      if(pickerOpen){
        statusPickerState={key:'',query:'',expandedId:'',escalateKey:''};
      }else{
        statusPickerState={key:barKey,query:'',expandedId:'__picker__',escalateKey:''};
      }
      render();
    });
    chips.append(addBtn);

    if(activeList.length>=2){
      const clearBtn=document.createElement('button');
      clearBtn.type='button';
      clearBtn.className='status-clear-button';
      clearBtn.textContent='Clear';
      clearBtn.title='Clear all active statuses';
      clearBtn.addEventListener('click',e=>{
        e.stopPropagation();
        statusExpandedChips.delete(barKey);
        if(statusPickerState.key===barKey)statusPickerState={key:'',query:'',expandedId:'',escalateKey:''};
        setCombatantStatuses(combatant,[],extraIndex);
      });
      chips.append(clearBtn);
    }
    bar.append(chips);

    if(statusPickerState.key===barKey&&statusPickerState.expandedId&&statusPickerState.expandedId!=='__picker__'){
      const entry=activeList.find(s=>s.id===statusPickerState.expandedId);
      const def=entry?getStatusDef(entry.id):null;
      if(entry){
        const detail=document.createElement('div');
        detail.className='status-detail-box';
        const head=document.createElement('div');head.className='status-detail-head';
        const title=document.createElement('strong');
        title.textContent=`${def?.icon||'•'} ${def?.label||entry.id}${entry.count>1?` ×${entry.count}`:''}`;
        const close=document.createElement('button');close.type='button';close.className='status-detail-close';close.textContent='×';
        close.addEventListener('click',()=>{statusPickerState.expandedId='';render();});
        head.append(title,close);
        const summary=document.createElement('p');summary.className='status-detail-summary';
        summary.textContent=def?.summary||'Active status condition.';
        detail.append(head,summary);
        const sources=Array.isArray(def?.sources)&&def.sources.length
          ? def.sources
          : (def?.defaultSource?[{book:def.defaultSource.split('/')[0],source:def.defaultSource}]:[]);
        if(sources.length){
          const links=document.createElement('div');links.className='status-detail-links';
          sources.forEach(src=>{
            const parsed=parseStatusSource(src.source);
            if(!parsed)return;
            const link=document.createElement('button');
            link.type='button';link.className='status-source-link';
            link.textContent=`${src.book||parsed.tab} p.${parsed.page} ↗`;
            link.addEventListener('click',()=>openStatusRulebookSource(src.source));
            links.append(link);
          });
          if(links.childElementCount)detail.append(links);
        }
        bar.append(detail);
      }
    }

    if(statusPickerState.escalateKey===barKey&&!isExtra){
      const prompt=document.createElement('div');
      prompt.className='status-escalate-prompt';
      const msg=document.createElement('span');
      msg.textContent='Already Shaken — add +1 Wound?';
      const addWoundBtn=document.createElement('button');
      addWoundBtn.type='button';addWoundBtn.className='status-escalate-confirm';addWoundBtn.textContent='+1 Wound';
      addWoundBtn.addEventListener('click',()=>{
        combatant.wounds=Math.min(3,(Number(combatant.wounds)||0)+1);
        syncGmTracker(combatant,'wounds');
        statusPickerState.escalateKey='';
        save();render();
      });
      const keepBtn=document.createElement('button');
      keepBtn.type='button';keepBtn.className='status-escalate-cancel';keepBtn.textContent='Keep Shaken';
      keepBtn.addEventListener('click',()=>{
        statusPickerState.escalateKey='';
        render();
      });
      prompt.append(msg,addWoundBtn,keepBtn);
      bar.append(prompt);
    }

    if(pickerOpen){
      const picker=document.createElement('div');
      picker.className='status-picker-popover';
      const search=document.createElement('input');
      search.type='search';
      search.className='status-picker-search';
      search.placeholder='Search statuses…';
      search.value=statusPickerState.query;
      const list=document.createElement('div');
      list.className='status-picker-list';

      const renderOptions=()=>{
        list.replaceChildren();
        const q=statusPickerState.query.trim().toLowerCase();
        const all=statusCatalogState.items;
        const activeIds=new Map(activeList.map(s=>[s.id,s.count]));
        const filtered=q
          ? all.filter(item=>item.label.toLowerCase().includes(q)||item.summary.toLowerCase().includes(q)||item.category.toLowerCase().includes(q))
          : all;
        if(!filtered.length){
          const empty=document.createElement('p');empty.className='status-picker-empty';
          empty.textContent=statusCatalogState.loaded?'No matching statuses.':'Loading statuses…';
          list.append(empty);
          return;
        }
        const renderOption=(item)=>{
          const count=activeIds.get(item.id)||0;
          const opt=document.createElement('button');
          opt.type='button';
          opt.className=`status-picker-option${count>0?' is-active':''}${item.id==='shaken'?' is-pinned':''}`;
          const top=document.createElement('div');top.className='status-picker-option-top';
          const lbl=document.createElement('span');lbl.className='status-picker-option-label';
          lbl.textContent=`${item.icon} ${item.label}`;
          top.append(lbl);
          if(count>0){
            const badge=document.createElement('span');badge.className='status-picker-badge';
            badge.textContent=item.stackable?`×${count} (+1)`:(item.id==='shaken'&&!isExtra?'Shaken (+Wound?)':'Active');
            top.append(badge);
          }else if(item.defaultSource){
            const parsed=parseStatusSource(item.defaultSource);
            if(parsed){
              const ref=document.createElement('span');ref.className='status-picker-ref';
              ref.textContent=`${parsed.tab.toUpperCase()} p.${parsed.page}`;
              top.append(ref);
            }
          }
          const desc=document.createElement('div');desc.className='status-picker-option-summary';
          desc.textContent=item.summary;
          opt.append(top,desc);
          opt.addEventListener('click',()=>{
            const existing=activeList.find(s=>s.id===item.id);
            if(existing&&item.id==='shaken'&&!isExtra){
              statusPickerState={key:barKey,query:'',expandedId:'shaken',escalateKey:barKey};
              render();
              return;
            }
            let next;
            if(existing){
              next=item.stackable
                ? activeList.map(s=>s.id===item.id?{...s,count:s.count+1}:s)
                : activeList;
            }else{
              next=[...activeList,{id:item.id,count:1}];
            }
            statusPickerState={key:barKey,query:'',expandedId:item.id,escalateKey:''};
            setCombatantStatuses(combatant,next,extraIndex);
          });
          list.append(opt);
        };
        const pinned=filtered.filter(item=>item.id==='shaken');
        const rest=filtered.filter(item=>item.id!=='shaken');
        if(pinned.length){
          const pinnedHead=document.createElement('div');pinnedHead.className='status-picker-group';
          pinnedHead.textContent='Common';
          list.append(pinnedHead);
          pinned.forEach(renderOption);
        }
        const groups=new Map();
        rest.forEach(item=>{
          const key=item.category||'condition';
          if(!groups.has(key))groups.set(key,[]);
          groups.get(key).push(item);
        });
        groups.forEach((items,category)=>{
          const heading=document.createElement('div');heading.className='status-picker-group';
          heading.textContent=formatStatusCategoryLabel(category);
          list.append(heading);
          items.forEach(renderOption);
        });
      };
      search.addEventListener('input',()=>{
        statusPickerState.query=search.value;
        renderOptions();
      });
      picker.append(search,list);
      bar.append(picker);
      renderOptions();
      if(!statusCatalogState.loaded||!statusCatalogState.items.length){
        loadStatusCatalog(true).then(()=>render());
      }
      const isTouch=Boolean(window.matchMedia?.('(pointer: coarse)').matches);
      if(!isTouch)setTimeout(()=>search.focus(),0);
    }

    return bar;
  }
  function makeShakenToggle(combatant,extraIndex=null){
    const isExtra=Number.isInteger(extraIndex);
    const isShaken=isExtra?Boolean(combatant.extraShaken?.[extraIndex]):Boolean(combatant.shaken);
    const button=document.createElement('button');
    button.type='button';
    button.className=`resource-status-toggle${isShaken?' is-active':''}`;
    button.textContent=isShaken?'Shaken ✓':'Shaken';
    button.title=`${combatant.name}${isExtra?` Extra ${extraIndex+1}`:''} is ${isShaken?'Shaken':'not Shaken'}; click to change`;
    button.setAttribute('aria-label',button.title);
    button.setAttribute('aria-pressed',String(isShaken));
    button.addEventListener('click',()=>{
      if(isExtra){
        combatant.extraShaken[extraIndex]=!combatant.extraShaken[extraIndex];
        combatant.shaken=combatant.extraShaken.length>0&&combatant.extraShaken.every(Boolean);
      }else{
        combatant.shaken=!combatant.shaken;
      }
      combatant.noteShaken=Boolean(combatant.shaken);
      save();render();
      syncStatusToOpenDocument(combatant,'Shaken',combatant.shaken);
    });
    return button;
  }
  function syncGmTracker(combatant,resource){
    const tracker=combatant.gmTrackers?.[resource];
    if(!tracker?.key)return;
    const key=String(tracker.key).trim().toLowerCase();
    const value=Number(combatant[resource])||0;
    try{localStorage.setItem(`gm_tracker_${key}`,String(value));}catch(_){/* table state still persists separately */}
    postToHost({type:'gm-tracker-updated',key,value});
  }
  function readLinkedTrackerValue(tracker,newValue){
    const raw=newValue===null||newValue===undefined?tracker.fallback:newValue;
    const parsed=Number(raw);
    let value=Number.isFinite(parsed)?Math.trunc(parsed):tracker.fallback;
    value=Math.max(0,value);
    if(tracker.enforceMax&&Number.isFinite(tracker.max))value=Math.min(tracker.max,value);
    return value;
  }
  const TOOLS_TAB_CONFIG_KEY = 'gm-tools-tab-config-v1';
  function applyToolsTabConfig(rawConfig) {
    const nav = document.querySelector('.tool-tabs');
    if (!nav) return;
    let config = rawConfig;
    if (!config) {
      try { config = JSON.parse(localStorage.getItem(TOOLS_TAB_CONFIG_KEY) || 'null'); } catch { config = null; }
    }
    const buttons = Array.from(nav.querySelectorAll('[data-tool-panel]'));
    if (!buttons.length) return;
    const byId = new Map(buttons.map(btn => [btn.dataset.toolPanel, btn]));
    const resetBtn = nav.querySelector('#resetToolsTabButton');

    const order = [];
    const seen = new Set();
    if (Array.isArray(config?.order)) {
      config.order.forEach(id => {
        if (byId.has(id) && !seen.has(id)) {
          seen.add(id);
          order.push(id);
        }
      });
    }
    buttons.forEach(btn => {
      const id = btn.dataset.toolPanel;
      if (!seen.has(id)) {
        seen.add(id);
        order.push(id);
      }
    });

    const hiddenSet = new Set(
      Array.isArray(config?.hidden) ? config.hidden.filter(id => byId.has(id)) : []
    );
    if (hiddenSet.size >= order.length && order.length > 0) {
      hiddenSet.delete(order[0]);
    }

    order.forEach(id => {
      const btn = byId.get(id);
      if (!btn) return;
      btn.hidden = hiddenSet.has(id);
      if (resetBtn) nav.insertBefore(btn, resetBtn);
      else nav.appendChild(btn);
    });

    const activePanel = document.body.dataset.activeToolPanel;
    if (activePanel && activePanel !== 'chat' && hiddenSet.has(activePanel)) {
      const firstVisible = order.find(id => !hiddenSet.has(id));
      if (firstVisible) setToolPanel(firstVisible, false);
    }
  }
  applyToolsTabConfig();
  window.addEventListener('storage',event=>{
    if(event.key===TOOLS_TAB_CONFIG_KEY){
      applyToolsTabConfig();
      return;
    }
    if(event.key===STORAGE_KEY&&event.newValue){
      const isPlayer = parentGM()?.lan?.me?.role === 'player';
      const localPanel = isPlayer
        ? (CHAT_ONLY ? 'chat' : (playerViewingPanel || document.body.dataset.activeToolPanel || 'initiative'))
        : null;
      state=loadState();
      setToolPanel(isPlayer ? localPanel : state.activeToolPanel, false);
      render();
      updateDiceControls();
      notifyAdventureDeckChanged();
      return;
    }
    if(!event.key?.startsWith('gm_tracker_'))return;
    const key=event.key.slice('gm_tracker_'.length).toLowerCase();
    let changed=false;
    state.combatants.forEach(combatant=>{
      Object.entries(combatant.gmTrackers||{}).forEach(([resource,tracker])=>{
        if(String(tracker?.key||'').toLowerCase()!==key)return;
        const value=readLinkedTrackerValue(tracker,event.newValue);
        if(combatant[resource]!==value){
          combatant[resource]=value;
          if(resource==='count'&&combatant.entityType==='monster'&&!combatant.wildcard)resizeExtraStates(combatant);
          changed=true;
        }
      });
    });
    if(changed){save();render();}
  });
  function escapeHTML(s) { return String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
  function shuffleInPlace(cards){
    for(let i=cards.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[cards[i],cards[j]]=[cards[j],cards[i]];}
    return cards;
  }
  function shuffleInitiativeUndealt(){
    if(!state.initiativeDeck)return;
    playSound('card-fan');
    state.initiativeDeck.draw=shuffleInPlace([...state.initiativeDeck.draw,...state.initiativeDeck.discard]);
    state.initiativeDeck.discard=[];
  }
  function shuffleExtraUndealt(){
    playSound('card-fan');
    state.extraDeck=shuffleInPlace([...state.extraDeck,...state.extraDiscard]);
    state.extraDiscard=[];
  }
  function deal() {
    if(!state.combatants.length){ui.name.focus();return;}
    state.round+=1;
    state.initiativeDeck={draw:shuffledDeck(),discard:[]};
    state.combatants.forEach(combatant=>{combatant.card=state.initiativeDeck.draw.shift()||null;combatant.cardOptions=null;delete combatant.jokerSlot;delete combatant.onHold;});
    state.activeId=initiativeOrder().find(c=>c.card)?.id||null;
    if(state.combatants.some(c=>c.card?.joker))shuffleInitiativeUndealt();
    const order=initiativeOrder();
    beginCardDealAnimation(order.map(combatant=>combatant.id),order.filter(combatant=>combatant.card?.joker).map(combatant=>combatant.id));
    save();render();
  }
  function reshuffleInitiative() {
    playSound('card-fan');
    state.initiativeDeck={draw:shuffledDeck(),discard:[]};
    state.combatants.forEach(combatant=>{combatant.card=null;combatant.cardOptions=null;delete combatant.jokerSlot;delete combatant.onHold;});
    state.activeId=null;
    save();render();
  }
  function ensureInitiativeDeck(replacingId) {
    if(state.initiativeDeck && Array.isArray(state.initiativeDeck.draw) && Array.isArray(state.initiativeDeck.discard)) return;
    const used=new Set(state.combatants.filter(c=>c.id!==replacingId&&c.card).map(c=>cardKey(c.card)));
    state.initiativeDeck={draw:shuffledDeck().filter(card=>!used.has(cardKey(card))),discard:[]};
  }
  function redrawCard(id) {
    ensureInitiativeDeck(id);
    let deck=state.initiativeDeck;
    const combatant=state.combatants.find(c=>c.id===id);
    if(!combatant||combatant.cardOptions?.length)return;
    if(!deck.draw.length){deck.draw=deck.discard;deck.discard=[];for(let i=deck.draw.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[deck.draw[i],deck.draw[j]]=[deck.draw[j],deck.draw[i]];}}
    if(!deck.draw.length)return;
    const replacement=deck.draw.shift();
    combatant.cardOptions=[{card:combatant.card},{card:replacement}];
    if(replacement.joker)shuffleInitiativeUndealt();
    beginCardDealAnimation([id]);
    save();render();
  }
  function chooseCard(id,optionIndex){
    const combatant=state.combatants.find(c=>c.id===id);
    if(!combatant?.cardOptions?.[optionIndex])return;
    const [current,replacement]=combatant.cardOptions;
    const chosen=optionIndex===0?current:replacement;
    const returned=optionIndex===0?replacement:current;
    if(returned?.card&&state.initiativeDeck)state.initiativeDeck.discard.push(returned.card);
    combatant.card=chosen.card;combatant.cardOptions=null;delete combatant.jokerSlot;delete combatant.onHold;
    state.activeId=initiativeOrder().find(item=>item.card)?.id||null;
    beginCardDealAnimation([id],[chosen.card?.joker?id:null].filter(Boolean));
    save();render();
  }
  function moveTurnFrom(id,direction) {
    const inRound=initiativeOrder().filter(c=>c.card);
    if(!inRound.length)return;
    const currentIndex=inRound.findIndex(c=>c.id===id);
    if(currentIndex<0)return;
    const nextIndex=(currentIndex+direction+inRound.length)%inRound.length;
    state.activeId=inRound[nextIndex].id;save();render();
  }
  // In LAN mode, routes draws through atomic /api/deck-draw so concurrent player and GM draws merge cleanly.
  async function drawExtraCard() {
    const reason=$('#drawReason').value.trim();
    const lan = parentGM()?.lan;
    if (lan?.me && typeof lan.api === 'function') {
      try {
        const result = await lan.api('/api/deck-draw', {
          method: 'POST',
          body: JSON.stringify({ reason }),
        });
        const remote = result?.state;
        const draw = result?.draw;
        if (remote) {
          playSound('card-place');
          if (draw?.card?.joker) playSound('card-fan');
          activeJokerRevealIds=[];
          state.extraDeck = Array.isArray(remote.extraDeck) ? remote.extraDeck : state.extraDeck;
          state.extraDiscard = Array.isArray(remote.extraDiscard) ? remote.extraDiscard : state.extraDiscard;
          state.cardDraws = Array.isArray(remote.cardDraws) ? remote.cardDraws : state.cardDraws;
          state.deckUpdatedAt = Number(remote.deckUpdatedAt) || Date.now();
          const drawId = draw?.id || null;
          if (drawId) {
            activeDrawAnimationId = drawId;
            if (drawAnimationTimer) window.clearTimeout(drawAnimationTimer);
            drawAnimationTimer = window.setTimeout(() => {
              if (activeDrawAnimationId !== drawId) return;
              activeDrawAnimationId = null; drawAnimationTimer = null; render();
            }, 900);
          }
          $('#drawReason').value='';
          if (lan.me.role === 'gm') {
            lastPublishedToolsSignature = stableJson(state);
            save();
          }
          render();
          return;
        }
      } catch (error) {
        console.error('Could not draw card in LAN mode:', error);
        return;
      }
    }
    if(!state.extraDeck.length){playSound('card-fan');state.extraDeck=state.extraDiscard;state.extraDiscard=[];for(let i=state.extraDeck.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[state.extraDeck[i],state.extraDeck[j]]=[state.extraDeck[j],state.extraDeck[i]];}}
    if(!state.extraDeck.length)state.extraDeck=shuffledDeck();
    const card=state.extraDeck.shift();state.extraDiscard.push(card);
    playSound('card-place');
    activeJokerRevealIds=[];
    if(card.joker)shuffleExtraUndealt();
    const drawId=crypto.randomUUID?crypto.randomUUID():`${Date.now()}-${Math.random()}`;
    activeDrawAnimationId=drawId;
    if(drawAnimationTimer)window.clearTimeout(drawAnimationTimer);
    drawAnimationTimer=window.setTimeout(()=>{
      if(activeDrawAnimationId!==drawId)return;
      activeDrawAnimationId=null;drawAnimationTimer=null;render();
    },900);
    state.cardDraws.unshift({id:drawId,card,reason});state.cardDraws=state.cardDraws.slice(0,12);
    state.deckUpdatedAt=Date.now();
    $('#drawReason').value='';save();render();
  }
  ui.type.addEventListener('change',()=>{ui.extraCountControl.hidden=ui.type.value!=='extra';});
  ui.form.addEventListener('submit',event=>{
    event.preventDefault();const name=ui.name.value.trim();if(!name)return;
    const selection=ui.type.value;
    const isMonster=selection==='wildcard'||selection==='extra';
    const wildcard=selection==='wildcard';
    const count=selection==='extra'?Math.max(1,Math.min(99,Math.trunc(Number(ui.extraCount.value)||1))):1;
    state.combatants.push({id:crypto.randomUUID?crypto.randomUUID():`${Date.now()}-${Math.random()}`,name,entityType:isMonster?'monster':'character',wildcard,card:null,bennies:0,wounds:0,count,shaken:false,noteShaken:null,extraShaken:Array.from({length:wildcard?0:count},()=>false),statuses:[],extraStatuses:Array.from({length:wildcard?0:count},()=>[]),trackResources:isMonster});
    ui.type.value='character';ui.extraCountControl.hidden=true;ui.extraCount.value='3';
    ui.name.value='';save();render();ui.name.focus();
  });
  ui.deal.addEventListener('click',deal);
  $('#shuffleBtn').addEventListener('click',reshuffleInitiative);
  $('#drawCardBtn').addEventListener('click',drawExtraCard);
  $('#drawReason').addEventListener('keydown',event=>{if(event.key==='Enter'){event.preventDefault();drawExtraCard();}});
  $('#reshuffleDrawDeck').addEventListener('click',()=>{
    playSound('card-fan');
    state.extraDeck=shuffledDeck();state.extraDiscard=[];state.cardDraws=[];state.deckUpdatedAt=Date.now();save();render();
  });
  const importOpenButton = $('#importOpenDocuments');
  if (document.documentElement.classList.contains('embedded') || IS_POPOUT) {
    importOpenButton.hidden = false;
    importOpenButton.addEventListener('click', importOpenDocuments);
    const dramaticImportButton = $('#importOpenDramaticParticipants');
    dramaticImportButton.hidden = false;
    dramaticImportButton.addEventListener('click', importOpenDramaticParticipants);
    const advImportButton = $('#importOpenAdventurePlayers');
    if (advImportButton) {
      advImportButton.hidden = false;
      advImportButton.addEventListener('click', importOpenAdventurePlayers);
    }
  }
  $('#adventureCardsPerPlayer')?.addEventListener('change', (event) => {
    const adv = ensureAdventureDeckState();
    adv.cardsPerPlayer = Math.max(1, Math.min(10, Math.trunc(Number(event.target.value) || 1)));
    event.target.value = String(adv.cardsPerPlayer);
    saveAdventureDeck();
  });
  $('#adventureAddPlayerForm')?.addEventListener('submit', (event) => {
    event.preventDefault();
    const input = $('#adventurePlayerName');
    const name = String(input?.value || '').trim().slice(0, 64);
    if (!name) return;
    const adv = ensureAdventureDeckState();
    const identity = normalizedCombatantIdentity(name);
    if (adv.players.some(p => normalizedCombatantIdentity(p.name) === identity)) {
      const status = $('#adventureImportOpenStatus');
      if (status) { status.hidden = false; status.textContent = `${name} is already listed.`; }
      return;
    }
    adv.players.push({
      id: crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`,
      name,
      documentPath: '',
      cards: [],
    });
    if (input) input.value = '';
    const status = $('#adventureImportOpenStatus');
    if (status) status.hidden = true;
    saveAdventureDeck();
  });
  $('#adventureDealCards')?.addEventListener('click', () => {
    const adv = ensureAdventureDeckState();
    if (!adv.players.length) {
      const status = $('#adventureImportOpenStatus');
      if (status) { status.hidden = false; status.textContent = 'Add at least one player before dealing cards.'; }
      return;
    }
    let dealt = 0;
    adv.players.forEach(player => {
      if (!Array.isArray(player.cards)) player.cards = [];
      while (player.cards.length < adv.cardsPerPlayer) {
        const cardId = drawOneAdventureCardId(adv);
        if (!cardId) break;
        player.cards.push(cardId);
        dealt += 1;
      }
    });
    if (dealt) playSound('card-fan');
    saveAdventureDeck();
  });
  async function confirmAdventureAction(title, message, confirmLabel = 'Confirm', danger = true) {
    const confirmDialog = parentGM()?.ui?.confirmDialog;
    if (typeof confirmDialog === 'function') {
      return Boolean(await confirmDialog({ title, message, confirmLabel, danger }));
    }
    return window.confirm(message);
  }
  $('#adventureReshuffleAll')?.addEventListener('click', async () => {
    const adv = ensureAdventureDeckState();
    const catalog = window.AdventureDeckCatalog;
    if (!catalog) return;
    const hasCards = adv.players.some(p => (p.cards || []).length > 0) || (adv.discard || []).length > 0;
    if (hasCards && !await confirmAdventureAction(
      'Reshuffle all cards?',
      'Reshuffle all cards from the selected sets back into the deck? Assigned cards will be cleared from players (discard history stays unless cleared).',
      'Reshuffle all',
      true
    )) return;
    adv.players.forEach(p => { p.cards = []; });
    adv.deck = catalog.shuffleIds(catalog.getIdsForSets(adv.selectedSets));
    playSound('card-fan');
    saveAdventureDeck();
  });
  $('#adventureClearDiscard')?.addEventListener('click', async () => {
    const adv = ensureAdventureDeckState();
    if (!adv.discard.length) return;
    if (!await confirmAdventureAction(
      'Clear discard history?',
      'Clear the Adventure Deck discard history?',
      'Clear history',
      true
    )) return;
    adv.discard = [];
    saveAdventureDeck();
  });
  $('#adventureManageCards')?.addEventListener('click', () => {
    window.AdventureDeckCatalog?.openManager?.({
      gmData: parentGM()?.data || null,
      confirmAction: confirmAdventureAction,
      onSave: () => {
        // Re-normalize against the updated catalog so removed card IDs drop cleanly.
        state.adventureDeck = normalizeAdventureDeck(state.adventureDeck);
        saveAdventureDeck();
      },
    });
  });
  if (window.AdventureDeckCatalog?.loadCatalog) {
    window.AdventureDeckCatalog.loadCatalog(parentGM()?.data || null)
      .then(() => {
        state.adventureDeck = normalizeAdventureDeck(state.adventureDeck);
        renderAdventureDeck();
        notifyAdventureDeckChanged();
      })
      .catch(() => {});
  }
  window.addEventListener('keydown', event => {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
      event.preventDefault();
      try { hostWindow()?.postMessage({ type: 'gm-focus-search' }, '*'); } catch (_) {}
    }
  });
  window.addEventListener('message',event=>{
    if(!isHostMessage(event))return;
    if(event.data?.type==='gm-tools-tab-config'){
      applyToolsTabConfig(event.data.config);
      return;
    }
    if(event.data?.type==='gm-clue-status-options'){
      window.WildCardClues?.applyStatusOptions?.(event.data.statusOptions);
      return;
    }
    if(event.data?.type==='gm-clue-link-types'){
      window.WildCardClues?.applyLinkTypes?.(event.data.linkTypes);
      return;
    }
    if(event.data?.type==='gm-dice-mod-pills'){
      renderDiceModPills(event.data.pills);
      return;
    }
    if(event.data?.type==='gm-open-tool-panel' && ['initiative', 'dice', 'deck', 'adventure-deck', 'chase', 'dramatic', 'clues', 'external-links', 'chat'].includes(event.data.panel)){
      setToolPanel(event.data.panel, false);
      return;
    }
    if(event.data?.type==='gm-open-clue-entry' && event.data.id){
      setToolPanel('clues', false);
      const id = String(event.data.id);
      const selectClue = (attempt = 0) => {
        if (typeof window.WildCardClues?.openEntry === 'function' && window.WildCardClues.openEntry(id)) return;
        const el = document.querySelector(`[data-clue-id="${CSS.escape(id)}"], [data-entity-id="${CSS.escape(id)}"]`);
        if (el) { el.click(); el.scrollIntoView?.({ block: 'nearest' }); return; }
        if (attempt < 10) setTimeout(() => selectClue(attempt + 1), 100);
      };
      selectClue();
      return;
    }
    if(event.data?.type==='gm-prefill-clue-entry'){
      setToolPanel('clues', false);
      const entry = event.data.entry || {};
      const deliver = (attempt = 0) => {
        if (typeof window.WildCardClues?.openPrefilledEntry === 'function') {
          window.WildCardClues.openPrefilledEntry(entry);
        } else if (attempt < 15) {
          setTimeout(() => deliver(attempt + 1), 120);
        }
      };
      deliver();
      return;
    }
    if(event.data?.type==='gm-session-restore-tools' && event.data.state){
      window.WildCardTools.restoreSessionState(event.data.state);
      return;
    }
    if(event.data?.type==='gm-status-catalog-updated'){
      loadStatusCatalog(true).then(()=>render());
      return;
    }
    if(event.data?.type==='gm-document-renamed'){
      const oldP=normalizedDocumentPath(event.data.oldPath);
      const newP=String(event.data.newPath||'').trim();
      if(oldP&&newP){
        let changed=false;
        state.combatants.forEach(c=>{
          if(normalizedDocumentPath(c.documentPath)===oldP){c.documentPath=newP;changed=true;}
        });
        if(Array.isArray(state.adventureDeck?.players)){
          state.adventureDeck.players.forEach(p=>{
            if(normalizedDocumentPath(p.documentPath)===oldP){p.documentPath=newP;changed=true;}
          });
        }
        if(changed){save();render();notifyAdventureDeckChanged();}
      }
      return;
    }
    if(event.data?.type==='gm-initiative-statuses-changed'){
      applyNoteStatuses(event.data.path,event.data.statuses);
      return;
    }
    if(event.data?.type==='gm-initiative-task-changed'){
      const task=String(event.data.task||'').toLowerCase();
      if(task==='shaken')applyNoteShaken(event.data.path,event.data.name,event.data.checked);
      else if(task==='wild card')applyNoteWildCard(event.data.path,event.data.name,event.data.checked);
      return;
    }
    if(!['gm-refresh-initiative-documents','gm-refresh-initiative-portraits'].includes(event.data?.type))return;
    syncOpenDocuments().then(refreshPortraitSources).catch(()=>{});
  });
  window.WildCardTools = window.WildCardTools || {};
  window.WildCardTools.captureSessionState = () => JSON.parse(JSON.stringify(state));
  window.WildCardTools.getAdventureDeckSummary = () => {
    const adv = ensureAdventureDeckState();
    const catalog = window.AdventureDeckCatalog;
    return {
      players: (adv.players || []).map(p => ({
        id: p.id,
        name: p.name,
        documentPath: String(p.documentPath || ''),
        cards: (p.cards || []).map(id => catalog?.getCardById?.(id)).filter(Boolean),
      })),
    };
  };
  window.WildCardTools.restoreSessionState = (saved) => {
    if (!saved || !Array.isArray(saved.combatants)) return false;
    try { state = JSON.parse(JSON.stringify(saved)); } catch { return false; }
    save();
    setToolPanel(state.activeToolPanel || 'initiative', false);
    render();
    notifyAdventureDeckChanged();
    return true;
  };
  window.WildCardTools.applyInitiativeStatuses = (path,statuses)=>applyNoteStatuses(path,statuses);
  window.WildCardTools.applyInitiativeNoteTask = (path,name,task,checked)=>{
    const normalizedTask=String(task||'').toLowerCase();
    if(normalizedTask==='shaken')return applyNoteShaken(path,name,checked);
    if(normalizedTask==='wild card')return applyNoteWildCard(path,name,checked);
    return false;
  };
  document.querySelectorAll('[data-tool-panel]').forEach(button => {
    button.addEventListener('click', () => {
      if (parentGM()?.lan?.me?.role === 'player') {
        playerViewingPanel = button.dataset.toolPanel;
        setToolPanel(button.dataset.toolPanel, false);
        return;
      }
      setToolPanel(button.dataset.toolPanel);
    });
  });
  $('#externalLinkForm')?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const link = normalizeExternalLink({
      name: $('#externalLinkName')?.value,
      url: $('#externalLinkUrl')?.value,
      description: $('#externalLinkDescription')?.value,
    });
    if (!link) {
      setExternalLinkStatus('Enter a name, an http(s) URL, and a brief description.', 'error');
      return;
    }
    externalLinks.push(link);
    $('#externalLinkForm').reset();
    renderExternalLinks();
    await persistExternalLinks();
  });
  document.querySelectorAll('[data-rules-reference-tab][data-rules-reference-page]').forEach(button => {
    button.addEventListener('click', () => {
      postToHost({
        type: 'gm-open-rules-reference',
        tab: button.dataset.rulesReferenceTab,
        page: Number(button.dataset.rulesReferencePage),
        highlightText: button.dataset.rulesReferenceHighlight || ''
      });
    });
  });
  $('#resetToolsTabButton').addEventListener('click',()=>$('#resetAll').click());
  renderExternalLinks();
  initializeExternalLinks();
  setToolPanel(CHAT_ONLY ? 'chat' : (CLUES_ONLY ? 'clues' : state.activeToolPanel), false);
  initializeLanToolsSync();
  syncStaticToolsFromDataFolder();
  try { hostWindow()?.addEventListener('gm-data-connection-changed', () => syncStaticToolsFromDataFolder()); } catch {}
  $('#dramaticAddForm').addEventListener('submit', event => {
    event.preventDefault();
    const input = $('#dramaticParticipantName');
    const name = input.value.trim();
    if (!name) return;
    const identity = normalizedCombatantIdentity(name);
    if (state.dramaticTask.participants.some(item => normalizedCombatantIdentity(item.name) === identity)) {
      $('#dramaticImportOpenStatus').hidden = false;
      $('#dramaticImportOpenStatus').textContent = `${name} is already on the participant list.`;
      input.select();
      return;
    }
    const participant = {
      id: crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`,
      name: name.slice(0,32),
      card: null
    };
    if (state.dramaticTask.status === 'active') drawDramaticCardForParticipant(participant);
    state.dramaticTask.participants.push(participant);
    input.value = '';
    $('#dramaticImportOpenStatus').hidden = true;
    save(); render(); input.focus();
  });
  $('#dramaticSetup').addEventListener('submit',event=>{
    event.preventDefault();
    const task = state.dramaticTask;
    state.dramaticTask={
      title:$('#dramaticTaskName').value.trim().slice(0,80),
      targetTokens:Math.max(1,Math.min(100,Math.trunc(Number($('#dramaticTargetTokens').value)||4))),
      maxRounds:Math.max(1,Math.min(20,Math.trunc(Number($('#dramaticRoundLimit').value)||3))),
      currentRound:1,
      actions:[],
      tokens:0,
      participants:task.participants,
      cardDeck:task.cardDeck,
      status:'active'
    };
    dealDramaticCards();
    save();render();
  });
  const addDramaticTokens = amount => {
    const task=state.dramaticTask;
    if(task.status!=='active')return;
    task.actions.push({tokens:amount,round:task.currentRound});
    task.tokens+=amount;
    if(task.tokens>=task.targetTokens)task.status='complete';
    save();render();
  };
  $('#addTaskSuccess').addEventListener('click',()=>addDramaticTokens(1));
  $('#addTaskRaise').addEventListener('click',()=>addDramaticTokens(2));
  $('#undoTaskAction').addEventListener('click',()=>{
    const task=state.dramaticTask;
    const previous=task.actions.pop();
    if(!previous)return;
    task.tokens=Math.max(0,task.tokens-previous.tokens);
    if(task.status==='complete')task.status='active';
    if(task.status==='expired')task.status='active';
    save();render();
  });
  $('#endTaskRound').addEventListener('click',()=>{
    const task=state.dramaticTask;
    if(task.status!=='active')return;
    if(task.currentRound>=task.maxRounds)task.status='expired';
    else { task.currentRound+=1; dealDramaticCards(); }
    save();render();
  });
  $('#resetDramaticTask').addEventListener('click',()=>{
    const task=state.dramaticTask;
    if(task.status==='active'&&task.actions.length&&!confirm('Start a new task and discard this task’s progress?'))return;
    state.dramaticTask={
      ...normalizeDramaticTask(null),
      title:task.title,
      targetTokens:task.targetTokens,
      maxRounds:task.maxRounds,
      participants:task.participants.map(participant=>({...participant,card:null}))
    };
    save();render();
  });
  $('#chaseAddForm').addEventListener('submit',event=>{
    event.preventDefault();
    const names=$('#chaseParticipantName').value.split(',').map(name=>name.trim().slice(0,32)).filter(Boolean);
    if(!names.length)return;
    names.forEach(name=>{
      state.chase.participants.push({id:crypto.randomUUID?crypto.randomUUID():`${Date.now()}-${Math.random()}`,name,card:null,color:nextChaseTokenColor(),position:0});
    });
    $('#chaseParticipantName').value='';save();render();$('#chaseParticipantName').focus();
  });
  $('#dealChaseCards').addEventListener('click',dealChaseRound);
  $('#resetChase').addEventListener('click',()=>{
    if(!confirm('Reset the chase participants and cards?'))return;
    state.chase=normalizeChase(null);save();render();
  });
  $('#clearCombatants').addEventListener('click',()=>{
    state.combatants.forEach(c=>{
      if(state.initiativeDeck){
        const cards=c.cardOptions?.map(option=>option.card)||[c.card];
        cards.filter(Boolean).forEach(card=>state.initiativeDeck.discard.push(card));
      }
    });
    state.combatants=[];save();render();
  });
  $('#resetAll').addEventListener('click',()=>{
    if(!confirm('Clear all combatants and reset the round?'))return;
    activeJokerRevealIds=[];
    resetDicePool();
    state={round:0,combatants:[],activeId:null,initiativeDeck:null,extraDeck:shuffledDeck(),extraDiscard:[],cardDraws:[],activeToolPanel:state.activeToolPanel,chase:normalizeChase(null),dramaticTask:normalizeDramaticTask(null),adventureDeck:normalizeAdventureDeck(null)};
    save();render();
  });
  window.addEventListener('message',event=>{
    if(!isHostMessage(event))return;
    if(event.data?.type==='gm-tools-reset')$('#resetAll').click();
    if(event.data?.type==='gm-dice-reference'){
      const sides=[4,6,8,10,12,20].includes(Number(event.data.sides))?Number(event.data.sides):6;
      const count=Math.max(1,Math.min(20,Math.trunc(Number(event.data.count)||1)));
      clearDiceResults();
      traitDice=Array.from({length:count},()=>({id:makeDieId(),sides}));
      keepCountTouched=false;
      $('#modifier').value=String(Math.max(-99,Math.min(99,Math.trunc(Number(event.data.modifier)||0))));
      $('#diceMode').value='sum';
      $('#wildDie').checked=count===1&&event.data.wild!==false;
      updateDiceControls();
      setToolPanel('dice');
      const preview=$('.dice-pool-preview');
      preview.classList.remove('is-loaded');
      requestAnimationFrame(()=>preview.classList.add('is-loaded'));
      window.setTimeout(()=>preview.classList.remove('is-loaded'),900);
      $('#rollBtn').focus({preventScroll:true});
    }
  });

  function loadDiceStyle() {
    try {
      const saved = JSON.parse(localStorage.getItem(DICE_STYLE_KEY) || '{}');
      return Object.fromEntries(Object.entries(DEFAULT_DICE_STYLE).map(([key, fallback]) => {
        const value = saved[key];
        return [key, typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value) ? value : fallback];
      }));
    } catch {
      return { ...DEFAULT_DICE_STYLE };
    }
  }
  function loadAcingPreference() {
    try {
      const saved = localStorage.getItem(DICE_ACING_KEY);
      return saved === null ? true : saved === 'true';
    } catch {
      return true;
    }
  }
  function loadDiceThemePreference() {
    try {
      const theme = localStorage.getItem(DICE_THEME_KEY) || 'default';
      return /^[a-z0-9_-]+$/i.test(theme) ? theme : 'default';
    } catch { return 'default'; }
  }
  async function setupDiceThemeControl() {
    const select = $('#diceTheme');
    try {
      const response = await fetch('../libs/dice-box/assets/themes/themes.json');
      if (response.ok) {
        const themes = await response.json();
        if (Array.isArray(themes)) {
          select.replaceChildren();
          themes.filter(theme => theme && /^[a-z0-9_-]+$/i.test(theme.id) && typeof theme.name === 'string')
            .forEach(theme => { const option=document.createElement('option');option.value=theme.id;option.textContent=theme.name;select.append(option); });
        }
      }
    } catch { /* Default Colors remains available if the theme list cannot be read. */ }
    if (![...select.options].some(option => option.value === activeDiceTheme)) activeDiceTheme = 'default';
    select.value = activeDiceTheme;
    select.addEventListener('change', async () => {
      activeDiceTheme = select.value;
      try { localStorage.setItem(DICE_THEME_KEY, activeDiceTheme); } catch {}
      dicePhysicsBox?.clear();
      const status = $('#dicePhysicsStatus');
      if (dicePhysicsBox) {
        status.textContent = `Loading ${select.selectedOptions[0]?.textContent || 'dice'} theme…`;
        status.hidden = false;
        try { await dicePhysicsBox.updateConfig({ theme: activeDiceTheme }); status.hidden = true; }
        catch (error) { showDicePhysicsError(error); }
      }
      clearDiceResults();
    });
  }
  function setupDiceColorControls() {
    document.querySelectorAll('[data-dice-color]').forEach(input => {
      const key = input.dataset.diceColor;
      if (!Object.prototype.hasOwnProperty.call(DEFAULT_DICE_STYLE, key)) return;
      input.value = diceStyle[key];
      input.addEventListener('input', () => {
        diceStyle[key] = input.value;
        try { localStorage.setItem(DICE_STYLE_KEY, JSON.stringify(diceStyle)); } catch {}
        renderDicePool();
      });
    });
    const acesToggle = $('#acesEnabled');
    acesToggle.checked = acingEnabled;
    acesToggle.addEventListener('change', () => {
      acingEnabled = acesToggle.checked;
      try { localStorage.setItem(DICE_ACING_KEY, String(acingEnabled)); } catch {}
      clearDiceResults();
    });
  }
  function contrastingDiceInk(color) {
    const hex = color.slice(1);
    const red = parseInt(hex.slice(0, 2), 16);
    const green = parseInt(hex.slice(2, 4), 16);
    const blue = parseInt(hex.slice(4, 6), 16);
    return (red * 299 + green * 587 + blue * 114) / 1000 > 150 ? '#17202b' : '#ffffff';
  }

  async function ensureDicePhysics() {
    if (dicePhysicsBox) return dicePhysicsBox;
    if (dicePhysicsReady) return dicePhysicsReady;
    const status = $('#dicePhysicsStatus');
    status.textContent = 'Loading local 3D dice…';
    status.hidden = false;
    dicePhysicsReady = (async () => {
      const moduleUrl = new URL('../libs/dice-box/dice-box.es.min.js', document.baseURI);
      const { default: DiceBox } = await import(moduleUrl.href);
      const assetsUrl = new URL('../libs/dice-box/assets/', document.baseURI);
      const box = new DiceBox({
        container: '#dicePhysicsBox',
        assetPath: assetsUrl.pathname,
        origin: assetsUrl.origin,
        theme: activeDiceTheme,
        offscreen: true,
        scale: 6 // Dice-Box defaults to 5; this makes the physical dice 20% larger.
      });
      await box.init();
      dicePhysicsBox = box;
      status.hidden = true;
      $('#dicePhysicsStage').classList.add('is-ready');
      return box;
    })().catch(error => {
      dicePhysicsReady = null;
      throw error;
    });
    return dicePhysicsReady;
  }
  function showDicePhysicsError(error) {
    const status = $('#dicePhysicsStatus');
    status.textContent = `Could not start the local 3D dice engine: ${error?.message || error}`;
    status.hidden = false;
    $('#dicePhysicsStage').classList.remove('is-ready');
  }
  async function rollAcingDice(logicalDice, colors, explodeAces, quickRoll = false) {
    const box = quickRoll ? null : await ensureDicePhysics();
    box?.clear();
    const dice = logicalDice.map(item => ({
      ...item,
      rolls: [],
      rollColors: [],
      subtotal: 0
    }));
    let pending = dice;
    while (pending.length) {
      const notation = pending.map(item => ({
        sides: item.sides,
        qty: 1,
        themeColor: item.rolls.length ? colors.exploding : item.baseColor
      }));
      const results = quickRoll
        ? pending.map(item => ({ value: 1 + Math.floor(Math.random() * item.sides) }))
        : dice.every(item => item.rolls.length === 0)
          ? await box.roll(notation)
          : await box.add(notation);
      const orderedResults = quickRoll ? results : [...results].sort((a, b) => Number(a.groupId) - Number(b.groupId));
      if (orderedResults.length !== pending.length) throw new Error('The dice engine returned an unexpected number of results.');
      pending.forEach((item, index) => {
        const value = Number(orderedResults[index].value);
        if (!Number.isInteger(value) || value < 1 || value > item.sides) {
          throw new Error(`The 3D dice engine returned an invalid d${item.sides} result.`);
        }
        item.rolls.push(value);
        item.rollColors.push(notation[index].themeColor);
        item.subtotal += value;
      });
      pending = explodeAces
        ? pending.filter(item => item.rolls.at(-1) === item.sides && item.rolls.length < 100)
        : [];
    }
    return dice.map(({ rolls, rollColors, subtotal, ...item }) => ({ ...item, rollColors, die: { rolls, subtotal } }));
  }
  function makeDieId(){return crypto.randomUUID?crypto.randomUUID():`${Date.now()}-${Math.random()}`;}
  function formatDie(die){return die.rolls.join(' + ');}
  function loadLocalPrivateRolls() {
    try {
      const value = JSON.parse(localStorage.getItem(PRIVATE_DICE_HISTORY_KEY) || '[]');
      localPrivateRolls = Array.isArray(value) ? value.filter(item => item && (typeof item.markup === 'string' || typeof item.summary === 'string')).map(item => ({ ...item, isPrivate: true })) : [];
    } catch { localPrivateRolls = []; }
  }
  function saveLocalPrivateRolls() {
    try { localStorage.setItem(PRIVATE_DICE_HISTORY_KEY, JSON.stringify(localPrivateRolls)); } catch {}
  }
  function getMergedDiceHistory() {
    if (diceHistoryMode !== 'lan') return diceHistory;
    const lanUser = parentGM()?.lan?.me;
    if (lanUser && lanUser.role !== 'gm') return diceHistory;
    if (!localPrivateRolls.length) return diceHistory;
    return [...diceHistory, ...localPrivateRolls].sort((a, b) => (Number(b.timestamp) || 0) - (Number(a.timestamp) || 0));
  }
  function getPublicDiceRolls() {
    return diceHistory
      .filter(item => item && !item.isPrivate)
      .slice(0, 10)
      .map(entry => ({ ...entry, name: diceHistoryMode === 'lan' ? (entry.name || 'GM') : 'GM', isPrivate: false }));
  }
  function pushLanDisplayState(patch) {
    if (CHAT_ONLY) return;
    const lan = parentGM()?.lan;
    if (!lan?.me || lan.me.role !== 'gm') return;
    lan.api('/api/display-state', { method: 'PUT', body: JSON.stringify(patch) }).catch(() => {});
  }
  function broadcastPublicDiceRolls() {
    if (CHAT_ONLY) return;
    const lanUser = parentGM()?.lan?.me;
    if (lanUser && lanUser.role !== 'gm') return;
    const rolls = getPublicDiceRolls();
    try { localStorage.setItem(DISPLAY_DICE_KEY, JSON.stringify(rolls)); } catch {}
    displayChannel?.postMessage({ type: 'dice-history', rolls });
    pushLanDisplayState({ diceRolls: rolls });
  }
  function renderDiceHistory() {
    const list = $('#diceHistoryList');
    if (!list) return;
    const clearButton = $('#clearDiceHistory');
    const privateRollButton = $('#rollPrivateBtn');
    const lanUser = parentGM()?.lan?.me;
    const isNonGmPlayer = Boolean(lanUser && lanUser.role !== 'gm');
    if (clearButton) clearButton.hidden = isNonGmPlayer;
    if (privateRollButton) { privateRollButton.hidden = isNonGmPlayer; privateRollButton.style.display = isNonGmPlayer ? 'none' : ''; }
    const entries = getMergedDiceHistory();
    list.replaceChildren();
    if (!entries.length) {
      const empty = document.createElement('p');
      empty.className = 'dice-history-empty';
      empty.textContent = 'No rolls recorded yet.';
      list.appendChild(empty);
      return;
    }
    entries.forEach(entry => {
      const row = document.createElement('article');
      row.className = 'dice-history-entry';
      if (entry.isPrivate) row.classList.add('is-private');
      const meta = document.createElement('div');
      meta.className = 'dice-history-meta';
      const name = document.createElement('strong');
      name.className = 'dice-history-name';
      name.textContent = diceHistoryMode === 'lan' ? (entry.name || 'GM') : 'GM';
      meta.appendChild(name);
      if (entry.isPrivate) {
        const badge = document.createElement('span');
        badge.className = 'dice-private-badge';
        badge.innerHTML = '<svg viewBox="0 0 16 16" aria-hidden="true" focusable="false"><rect x="3" y="7" width="10" height="6.5" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M5 7V5a3 3 0 0 1 6 0v2" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg><span>PRIVATE</span>';
        meta.appendChild(badge);
      }
      const date = new Date(Number(entry.timestamp));
      const time = document.createElement('time');
      time.className = 'dice-history-time';
      time.textContent = Number.isNaN(date.getTime()) ? '--:--' : `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
      if (!Number.isNaN(date.getTime())) time.dateTime = date.toISOString();
      meta.appendChild(time);
      row.appendChild(meta);
      const result = document.createElement('div');
      result.className = 'roll-result dice-history-result';
      if (entry.markup) result.innerHTML = sanitizeRollMarkup(entry.markup);
      else result.textContent = entry.summary || 'Roll';
      row.appendChild(result);
      list.appendChild(row);
    });
  }
  function sanitizeRollMarkup(markup) {
    const source = new DOMParser().parseFromString(String(markup || '').slice(0, 12000), 'text/html').body;
    const allowedTags = new Set(['DIV', 'SPAN', 'STRONG', 'SMALL']);
    const allowedClasses = /^[a-zA-Z0-9 _-]{0,160}$/;
    const copyNode = node => {
      if (node.nodeType === Node.TEXT_NODE) return document.createTextNode(node.textContent || '');
      if (node.nodeType !== Node.ELEMENT_NODE) return document.createDocumentFragment();
      const copy = allowedTags.has(node.tagName) ? document.createElement(node.tagName.toLowerCase()) : document.createDocumentFragment();
      if (copy.nodeType === Node.ELEMENT_NODE) {
        const className = node.getAttribute('class') || '';
        if (allowedClasses.test(className)) copy.className = className;
        const label = node.getAttribute('aria-label');
        if (label) copy.setAttribute('aria-label', label.slice(0, 200));
        if (node.getAttribute('role') === 'img') copy.setAttribute('role', 'img');
        for (const declaration of (node.getAttribute('style') || '').split(';')) {
          const match = declaration.trim().match(/^(--die-color|--die-ink)\s*:\s*(#[0-9a-f]{6})$/i);
          if (match) copy.style.setProperty(match[1], match[2]);
        }
      }
      node.childNodes.forEach(child => copy.appendChild(copyNode(child)));
      return copy;
    };
    const container = document.createElement('div');
    source.childNodes.forEach(child => container.appendChild(copyNode(child)));
    return container.innerHTML;
  }
  function loadLocalDiceHistory() {
    try {
      const value = JSON.parse(localStorage.getItem(DICE_HISTORY_KEY) || '[]');
      diceHistory = Array.isArray(value) ? value.filter(item => item && (typeof item.markup === 'string' || typeof item.summary === 'string')) : [];
    } catch { diceHistory = []; }
    renderDiceHistory();
  }
  function chatIsOpen() {
    if (CHAT_ONLY) return parentGM()?.storage?.state?.workspaceMode === 'chat';
    return document.body.dataset.activeToolPanel === 'chat';
  }
  function reportChatUnread() {
    if (!CHAT_ONLY) return;
    const tab = hostWindow()?.document?.getElementById('chatWorkspaceTab') || $('#chatTab');
    if (!tab) return;
    tab.dataset.unreadCount = chatUnreadCount > 99 ? '99+' : String(chatUnreadCount);
    tab.classList.toggle('has-unread', chatUnreadCount > 0);
    tab.title = chatUnreadCount ? `${chatUnreadCount} unread chat message${chatUnreadCount === 1 ? '' : 's'}` : 'Chat';
    tab.setAttribute('aria-label', chatUnreadCount ? `Chat, ${chatUnreadCount} unread message${chatUnreadCount === 1 ? '' : 's'}` : 'Chat');
  }
  function chatUserIsOnline(name, role = '') {
    const normalizedName = String(name || '').toLowerCase();
    return chatOnlineUsers.some((user) => user && (!normalizedName || String(user.name || '').toLowerCase() === normalizedName) && (!role || user.role === role));
  }
  function chatMessageAudience(message) {
    if (message.recipientType === 'all') return { label: 'Everyone' };
    if (message.recipientType === 'gm') return { label: 'GM', name: '', role: 'gm' };
    const name = String(message.recipient || 'player');
    return { label: name, name, role: 'player' };
  }
  function updateChatRecipients(players = []) {
    const select = $('#chatRecipient');
    const me = parentGM()?.lan?.me;
    if (!select) return;
    const previous = select.value;
    const options = [
      { value: 'all', label: 'Everyone' },
      ...(me?.role === 'gm' ? [] : [{ value: 'gm', label: `GM${chatPresenceKnown && !chatUserIsOnline('', 'gm') ? ' (offline)' : ''}` }]),
      ...players.filter((player) => player?.name && player.name.toLowerCase() !== String(me?.name || '').toLowerCase())
        .map((player) => ({ value: `person:${player.name}`, label: `${player.name}${chatPresenceKnown && !chatUserIsOnline(player.name, 'player') ? ' (offline)' : ''}` })),
    ];
    select.replaceChildren(...options.map((option) => {
      const item = document.createElement('option'); item.value = option.value; item.textContent = option.label; return item;
    }));
    if (options.some((option) => option.value === previous)) select.value = previous;
  }
  function formatChatTime(timestamp) {
    const date = new Date(Number(timestamp));
    return Number.isNaN(date.getTime()) ? '--:--' : `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
  }
  function parseChatLink(raw) {
    const parts = String(raw || '').split('|');
    let target = String(parts[0] || '').trim();
    const label = String(parts[1] || target).trim();
    const noteMatch = target.match(/^note:(.+)$/i);
    if (noteMatch) {
      const path = noteMatch[1].replace(/\\/g, '/').replace(/^\/+/, '');
      if (/\.md$/i.test(path) && !path.split('/').includes('..')) return { kind: 'note', path, label };
      return null;
    }
    target = target.replace(/^jump:/i, '');
    const [pathPart, query = ''] = target.split('?');
    let reference = pathPart;
    const colon = reference.match(/^([a-z0-9_-]+):(\d+)$/i);
    if (colon) reference = `${colon[1]}/${colon[2]}`;
    const match = reference.match(/^([a-z0-9_-]+)\/(\d+)$/i);
    if (!match) return null;
    const params = new URLSearchParams(query);
    return { kind: 'pdf', tab: match[1], page: Math.max(1, Number(match[2]) || 1), highlight: params.get('highlight') || '', label };
  }
  function appendChatTextWithLinks(container, text) {
    const source = String(text || '');
    const pattern = /\[\[([^\]\n]+)\]\]/g;
    let offset = 0; let match;
    while ((match = pattern.exec(source))) {
      if (match.index > offset) container.appendChild(document.createTextNode(source.slice(offset, match.index)));
      const link = parseChatLink(match[1]);
      if (!link) container.appendChild(document.createTextNode(match[0]));
      else {
        const anchor = document.createElement('a');
        anchor.href = '#'; anchor.className = 'chat-message-link'; anchor.textContent = link.label;
        if (link.kind === 'note') { anchor.dataset.chatNotePath = link.path; anchor.title = `Open document ${link.path}`; }
        else { anchor.dataset.chatPdfTab = link.tab; anchor.dataset.chatPdfPage = String(link.page); if (link.highlight) anchor.dataset.chatPdfHighlight = link.highlight; anchor.title = `Open ${link.tab} page ${link.page}`; }
        container.appendChild(anchor);
      }
      offset = pattern.lastIndex;
    }
    if (offset < source.length) container.appendChild(document.createTextNode(source.slice(offset)));
  }
  function renderChatMessages(force = false) {
    const list = $('#chatMessages');
    if (!list) return;
    const signature = chatMessages.map((message) => {
      const audience = chatMessageAudience(message);
      const senderStatus = chatPresenceKnown ? (chatUserIsOnline(message.from, message.fromRole) ? 'online' : 'offline') : 'unknown';
      const recipientStatus = chatPresenceKnown && audience.role ? (chatUserIsOnline(audience.name, audience.role) ? 'online' : 'offline') : 'unknown';
      return `${message.id}:${message.text}:${senderStatus}:${recipientStatus}`;
    }).join('|');
    if (!force && signature === list.dataset.signature) return;
    const shouldScroll = chatIsOpen() && (list.scrollHeight - list.scrollTop - list.clientHeight < 80 || !list.dataset.signature);
    list.dataset.signature = signature;
    list.replaceChildren();
    if (!chatMessages.length) {
      const empty = document.createElement('p'); empty.className = 'chat-empty'; empty.textContent = 'No messages yet.'; list.appendChild(empty); return;
    }
    chatMessages.forEach((message) => {
      const article = document.createElement('article'); article.className = 'chat-message';
      if (message.from === parentGM()?.lan?.me?.name) article.classList.add('is-own-message');
      const meta = document.createElement('div'); meta.className = 'chat-message-meta';
      const sender = document.createElement('strong'); sender.className = 'chat-message-sender'; sender.textContent = message.from || 'Unknown';
      if (chatPresenceKnown) {
        const online = chatUserIsOnline(message.from, message.fromRole);
        const presence = document.createElement('span');
        presence.className = `chat-user-presence ${online ? 'is-online' : 'is-offline'}`;
        presence.textContent = online ? '●' : '▲';
        presence.title = online ? 'Online' : 'Offline';
        presence.setAttribute('role', 'img');
        presence.setAttribute('aria-label', online ? 'Online' : 'Offline');
        meta.appendChild(sender);
        meta.appendChild(presence);
      } else {
        meta.appendChild(sender);
      }
      const route = document.createElement('span'); route.className = 'chat-message-route'; route.textContent = '→'; route.setAttribute('aria-hidden', 'true');
      const recipient = document.createElement('span'); recipient.className = 'chat-message-recipient';
      const audience = chatMessageAudience(message);
      recipient.textContent = audience.label;
      meta.append(route, recipient);
      if (chatPresenceKnown && audience.role) {
        const online = chatUserIsOnline(audience.name, audience.role);
        const presence = document.createElement('span');
        presence.className = `chat-user-presence ${online ? 'is-online' : 'is-offline'}`;
        presence.textContent = online ? '●' : '▲';
        presence.title = `${audience.label}: ${online ? 'online' : 'offline'}`;
        presence.setAttribute('role', 'img');
        presence.setAttribute('aria-label', online ? `${audience.label} is online` : `${audience.label} is offline`);
        meta.appendChild(presence);
      }
      const time = document.createElement('time'); time.className = 'chat-message-time'; time.textContent = formatChatTime(message.timestamp); time.dateTime = new Date(Number(message.timestamp)).toISOString?.() || '';
      meta.appendChild(time);
      const text = document.createElement('p'); text.className = 'chat-message-text'; appendChatTextWithLinks(text, message.text || '');
      article.append(meta, text); list.appendChild(article);
    });
    if (shouldScroll) list.scrollTop = list.scrollHeight;
  }
  async function refreshLanChat() {
    const lan = parentGM()?.lan;
    if (!lan?.me) return;
    try {
      const [result, presence] = await Promise.all([
        lan.api('/api/chat'),
        lan.api('/api/presence').catch(() => null),
      ]);
      const messages = Array.isArray(result.messages) ? result.messages : [];
      if (presence) {
        chatPresenceKnown = true;
        chatOnlineUsers = Array.isArray(presence.users) ? presence.users : [];
      }
      updateChatRecipients(result.players || lan.me.players || []);
      if (!chatInitialized) {
        messages.forEach((message) => {
          chatKnownMessageIds.add(message.id);
          if (Number(message.timestamp) >= chatMonitoringSince && message.from !== lan.me.name && !chatIsOpen()) chatUnreadCount += 1;
        });
        chatInitialized = true;
      } else {
        if (messages.length === 0 && chatMessages.length > 0) {
          chatKnownMessageIds.clear();
          chatUnreadCount = 0;
        }
        messages.forEach((message) => {
          if (chatKnownMessageIds.has(message.id)) return;
          chatKnownMessageIds.add(message.id);
          if (message.from !== lan.me.name && !chatIsOpen()) chatUnreadCount += 1;
        });
      }
      chatMessages = messages;
      if (chatIsOpen()) chatUnreadCount = 0;
      renderChatMessages();
      reportChatUnread();
    } catch (error) {
      const status = $('#chatStatus');
      if (status) status.textContent = `Chat unavailable: ${error.message || error}`;
    }
  }
  async function initializeLanChatSync() {
    const lan = parentGM()?.lan;
    if (!lan?.me) return;
    const clearButton = $('#clearChatHistory');
    if (clearButton) clearButton.hidden = lan.me.role !== 'gm';
    updateChatRecipients(lan.me.players || []);
    if (chatPollTimer) return;
    if (!chatInitialFetchPromise) {
      chatMonitoringSince = Date.now();
      chatInitialFetchPromise = refreshLanChat();
    }
    await chatInitialFetchPromise;
    if (chatPollTimer) return;
    chatPollTimer = window.setInterval(refreshLanChat, 1800);
    $('#chatForm')?.addEventListener('submit', async (event) => {
      event.preventDefault();
      const input = $('#chatText'); const status = $('#chatStatus'); const sendButton = event.currentTarget.querySelector('[type="submit"]');
      const text = String(input?.value || '').trim();
      if (!text) return;
      const selected = $('#chatRecipient')?.value || 'all';
      const payload = selected === 'all' ? { recipientType: 'all' }
        : selected === 'gm' ? { recipientType: 'gm' }
          : { recipientType: 'person', recipient: selected.slice('person:'.length) };
      sendButton.disabled = true;
      if (status) status.textContent = 'Sending…';
      try {
        const result = await lan.api('/api/chat', { method: 'POST', body: JSON.stringify({ ...payload, text }) });
        if (result.message) {
          chatMessages = [...chatMessages.filter((message) => message.id !== result.message.id), result.message];
          chatKnownMessageIds.add(result.message.id);
          renderChatMessages(true);
        }
        input.value = '';
        if (status) status.textContent = 'Sent';
      } catch (error) {
        if (status) status.textContent = error.message || 'Could not send message.';
      } finally { sendButton.disabled = false; }
    });
    $('#clearChatHistory')?.addEventListener('click', async () => {
      if (lan.me.role !== 'gm') return;
      const button = $('#clearChatHistory'); button.disabled = true;
      try {
        await lan.api('/api/chat', { method: 'DELETE' });
        chatMessages = []; chatKnownMessageIds.clear(); chatUnreadCount = 0;
        renderChatMessages(true); reportChatUnread();
        const status = $('#chatStatus'); if (status) status.textContent = 'Chat history cleared.';
      } catch (error) {
        const status = $('#chatStatus'); if (status) status.textContent = error.message || 'Could not clear chat history.';
      } finally { button.disabled = false; }
    });
    $('#chatMessages')?.addEventListener('click', async (event) => {
      const noteLink = event.target.closest?.('[data-chat-note-path]');
      const pdfLink = event.target.closest?.('[data-chat-pdf-tab][data-chat-pdf-page]');
      const parent = parentGM();
      if (!noteLink && !pdfLink) return;
      event.preventDefault();
      try {
        if (noteLink) {
          parent?.ui?.setSidebarTab?.('current');
          await parent?.sidebarData?.openDocument?.(noteLink.dataset.chatNotePath);
        } else {
          parent?.ui?.setWorkspaceMode?.('rulebooks', { skipViewerRestore: true });
          await parent?.pdfviewer?.setTabAndPage?.(pdfLink.dataset.chatPdfTab, Number(pdfLink.dataset.chatPdfPage), { highlightText: pdfLink.dataset.chatPdfHighlight || '' });
        }
      } catch (error) {
        const status = $('#chatStatus'); if (status) status.textContent = `Could not open link: ${error.message || error}`;
      }
    });
    $('#chatLinkType')?.addEventListener('change', () => {
      const isPdf = $('#chatLinkType').value === 'pdf';
      $('#chatDocumentLinkFields').hidden = isPdf;
      $('#chatPdfLinkFields').hidden = !isPdf;
    });
    $('#chatInsertLink')?.addEventListener('click', async () => {
      const picker = $('#chatLinkPicker');
      picker.hidden = !picker.hidden;
      $('#chatInsertLink')?.setAttribute('aria-expanded', String(!picker.hidden));
      if (picker.hidden || picker.dataset.loaded === 'true') return;
      const documentSelect = $('#chatLinkDocument');
      const bookSelect = $('#chatLinkBook');
      let documentsLoaded = false;
      documentSelect.replaceChildren();
      bookSelect.replaceChildren();
      try {
        const documents = await parentGM()?.sidebarData?.listDocuments?.() || [];
        documentsLoaded = Boolean(parentGM()?.data?.getStatus?.().connected);
        documents.filter((item) => /^(characters|notes|NPCs and Monsters|monsters)\//i.test(item.path || '')).forEach((item) => {
          const option = document.createElement('option'); option.value = item.path;
          option.textContent = `${item.name || item.path.split('/').pop().replace(/\.md$/i, '')} (${item.path})`;
          documentSelect.appendChild(option);
        });
      } catch {}
      const books = Object.entries(hostWindow()?.BOOKS || {});
      books.forEach(([key, book]) => {
        const option = document.createElement('option'); option.value = key; option.textContent = book.title || key;
        option.dataset.defaultPage = String(book.defaultPage || 1); bookSelect.appendChild(option);
      });
      if (!documentSelect.options.length) {
        const option = document.createElement('option'); option.value = ''; option.textContent = 'No visible documents'; documentSelect.appendChild(option);
      }
      if (!bookSelect.options.length) {
        const option = document.createElement('option'); option.value = ''; option.textContent = 'No rulebooks configured'; bookSelect.appendChild(option);
      }
      bookSelect.addEventListener('change', () => { $('#chatLinkPage').value = bookSelect.selectedOptions[0]?.dataset.defaultPage || '1'; });
      $('#chatLinkPage').value = bookSelect.selectedOptions[0]?.dataset.defaultPage || '1';
      picker.dataset.loaded = documentsLoaded ? 'true' : '';
    });
    $('#chatInsertSelectedLink')?.addEventListener('click', () => {
      const type = $('#chatLinkType').value;
      let markdown = ''; let defaultLabel = '';
      if (type === 'pdf') {
        const book = $('#chatLinkBook').value;
        const page = Math.max(1, Number($('#chatLinkPage').value) || 1);
        const title = hostWindow()?.BOOKS?.[book]?.title || book;
        if (!book) return;
        defaultLabel = `${title} p. ${page}`;
        markdown = `[[jump:${book}/${page}|LABEL]]`;
      } else {
        const path = $('#chatLinkDocument').value;
        if (!path) return;
        defaultLabel = path.split('/').pop().replace(/\.md$/i, '');
        markdown = `[[note:${path}|LABEL]]`;
      }
      const label = String($('#chatLinkLabel').value || defaultLabel).replace(/[\[\]\r\n]/g, ' ').replace(/\|/g, '—').trim() || defaultLabel;
      markdown = markdown.replace('LABEL', label);
      const input = $('#chatText'); const start = input.selectionStart ?? input.value.length; const end = input.selectionEnd ?? start;
      input.setRangeText(markdown, start, end, 'end'); input.focus(); $('#chatLinkPicker').hidden = true; $('#chatInsertLink')?.setAttribute('aria-expanded', 'false');
    });
    $('#chatCancelLink')?.addEventListener('click', () => {
      $('#chatLinkPicker').hidden = true;
      $('#chatInsertLink')?.setAttribute('aria-expanded', 'false');
    });
    document.querySelectorAll('[data-chat-emoji]').forEach((button) => button.addEventListener('click', () => {
      const input = $('#chatText');
      if (!input) return;
      const start = input.selectionStart ?? input.value.length; const end = input.selectionEnd ?? start;
      input.setRangeText(button.dataset.chatEmoji || '', start, end, 'end'); input.focus();
    }));
    const emojiToggle = $('#chatEmojiPickerToggle');
    const emojiPicker = $('#chatEmojiPicker');
    emojiToggle?.addEventListener('click', async () => {
      if (!emojiPicker) return;
      if (emojiPicker.hidden && !emojiPicker.dataset.moduleLoaded) {
        emojiToggle.disabled = true;
        try {
          installEmojiChecksumFallbackForLanHttp();
          // Keep the picker and its emoji data local so chat works without a CDN.
          await import('../libs/emoji-picker-element/index.js');
          emojiPicker.dataset.moduleLoaded = 'true';
        } catch (error) {
          const status = $('#chatStatus');
          if (status) status.textContent = 'Emoji picker files are missing from libs/emoji-picker-element.';
          console.error('Could not load local emoji picker:', error);
          emojiToggle.disabled = false;
          return;
        }
        emojiToggle.disabled = false;
      }
      emojiPicker.hidden = !emojiPicker.hidden;
      emojiToggle.setAttribute('aria-expanded', String(!emojiPicker.hidden));
      if (!emojiPicker.hidden) emojiPicker.focus?.();
    });
    emojiPicker?.addEventListener('emoji-click', (event) => {
      const emoji = event.detail?.unicode || event.detail?.emoji?.unicode || '';
      const input = $('#chatText');
      if (!input || !emoji) return;
      const start = input.selectionStart ?? input.value.length;
      const end = input.selectionEnd ?? start;
      input.setRangeText(emoji, start, end, 'end');
      input.focus();
      emojiPicker.hidden = true;
      emojiToggle?.setAttribute('aria-expanded', 'false');
    });
  }

  function installEmojiChecksumFallbackForLanHttp() {
    // Browsers disable SubtleCrypto on plain HTTP LAN addresses. The picker uses
    // digest() only to check whether its cached emoji JSON changed, not for auth
    // or message integrity. Provide a stable 32-byte non-cryptographic checksum
    // there so the local picker also works at http://<GM-IP>:8765.
    const cryptoObject = globalThis.crypto;
    if (!cryptoObject || cryptoObject.subtle?.digest || !Object.isExtensible(cryptoObject)) return;
    const digest = async (algorithm, source) => {
      const algorithmName = String(typeof algorithm === 'string' ? algorithm : algorithm?.name || 'SHA-256').toUpperCase();
      const bytes = source instanceof ArrayBuffer
        ? new Uint8Array(source)
        : new Uint8Array(source.buffer, source.byteOffset || 0, source.byteLength);
      const byteLength = ({ 'SHA-1': 20, 'SHA-256': 32, 'SHA-384': 48, 'SHA-512': 64 })[algorithmName] || 32;
      const result = new Uint8Array(byteLength);
      // FNV-1a with independent seeds; sufficient for a stable cache key.
      const laneCount = Math.ceil(byteLength / 4);
      for (let lane = 0; lane < laneCount; lane += 1) {
        let hash = (0x811c9dc5 ^ Math.imul(lane + 1, 0x9e3779b1)) >>> 0;
        for (const character of algorithmName) {
          hash ^= character.charCodeAt(0);
          hash = Math.imul(hash, 0x01000193) >>> 0;
        }
        for (let index = 0; index < bytes.length; index += 1) {
          hash ^= bytes[index];
          hash = Math.imul(hash, 0x01000193) >>> 0;
        }
        for (let offset = 0; offset < 4 && lane * 4 + offset < byteLength; offset += 1) {
          result[lane * 4 + offset] = hash >>> (24 - offset * 8);
        }
      }
      return result.buffer;
    };
    try {
      Object.defineProperty(cryptoObject, 'subtle', {
        configurable: true,
        value: Object.freeze({ digest }),
      });
    } catch (error) {
      console.warn('Could not enable the local emoji checksum fallback:', error);
    }
  }
  async function initializeDiceHistorySync() {
    const lan = parentGM()?.lan;
    if (!lan?.me) {
      if (diceHistoryMode !== 'local') return;
      loadLocalDiceHistory();
      diceHistoryMode = 'local';
      return;
    }
    diceHistoryMode = 'lan';
    loadLocalPrivateRolls();
    try {
      const result = await lan.api('/api/dice-history');
      diceHistory = Array.isArray(result.history) ? result.history : [];
      renderDiceHistory();
      broadcastPublicDiceRolls();
    } catch {}
    if (!diceHistoryPollTimer) diceHistoryPollTimer = window.setInterval(async () => {
      try {
        const currentLan = parentGM()?.lan;
        if (currentLan?.me) {
          const result = await currentLan.api('/api/dice-history');
          if (Array.isArray(result.history)) { diceHistory = result.history; diceHistoryMode = 'lan'; renderDiceHistory(); broadcastPublicDiceRolls(); }
        }
      } catch {}
    }, 1500);
  }
  function addDiceHistoryEntry(resultHtml, { isPrivate = false } = {}) {
    const lan = parentGM()?.lan;
    if (isPrivate) {
      const entry = { id: makeDieId(), timestamp: Date.now(), markup: resultHtml, isPrivate: true, name: 'GM' };
      if (diceHistoryMode === 'lan' && lan?.me) {
        localPrivateRolls.unshift(entry);
        saveLocalPrivateRolls();
        renderDiceHistory();
        return;
      }
      diceHistory.unshift(entry);
      try { localStorage.setItem(DICE_HISTORY_KEY, JSON.stringify(diceHistory)); } catch {}
      renderDiceHistory();
      return;
    }
    if (diceHistoryMode === 'lan' && lan?.me) {
      lan.api('/api/dice-history', { method: 'POST', body: JSON.stringify({ markup: resultHtml }) }).then(result => {
        if (Array.isArray(result.history)) { diceHistory = result.history; renderDiceHistory(); broadcastPublicDiceRolls(); }
      }).catch(() => {});
      return;
    }
    diceHistory.unshift({ id: makeDieId(), timestamp: Date.now(), markup: resultHtml, isPrivate: false });
    try { localStorage.setItem(DICE_HISTORY_KEY, JSON.stringify(diceHistory)); } catch {}
    renderDiceHistory();
    broadcastPublicDiceRolls();
  }
  async function clearDiceHistory() {
    const lan = parentGM()?.lan;
    if (lan?.me && lan.me.role !== 'gm') return;
    if (diceHistoryMode === 'lan' && lan?.me) {
      try {
        const result = await lan.api('/api/dice-history', { method: 'DELETE' });
        diceHistory = Array.isArray(result.history) ? result.history : [];
      } catch { return; }
      localPrivateRolls = [];
      saveLocalPrivateRolls();
    } else {
      diceHistory = [];
      localPrivateRolls = [];
      try { localStorage.removeItem(DICE_HISTORY_KEY); } catch {}
      saveLocalPrivateRolls();
    }
    clearDiceResults();
    renderDiceHistory();
    broadcastPublicDiceRolls();
  }
  function clearDiceResults(){
    rollAnimationSequence++;
    dicePhysicsBox?.clear();
    clearDiceFx();
    ui.result.classList.remove('is-rolling');
    ui.result.innerHTML='<span class="result-hint">Your roll will appear here.</span>';
    ui.result.hidden=true;
    const status=$('#dicePhysicsStatus');
    if(dicePhysicsBox){status.hidden=true;}else if(!dicePhysicsReady){status.textContent='Local physics dice are ready to load.';status.hidden=false;}
    updateDiceControls();
  }
  function resetDicePool(){
    traitDice=[{id:'initial-d6',sides:6}];
    keepCountTouched=false;
    $('#diceMode').value='sum';
    $('#wildDie').checked=true;
    clearDiceResults();
  }
  function makePoolDieButton(die,label,rolling,onRemove,color=diceStyle.trait){
    const item=document.createElement('button');item.type='button';item.className='pool-die-item pool-die-removable';item.title=`Remove ${label}`;item.setAttribute('aria-label',item.title);item.disabled=rolling;
    const shape=document.createElement('span');shape.className=`pool-die-shape d${die.sides}`;
    shape.style.setProperty('--pool-die-color',color);shape.style.setProperty('--pool-die-ink',contrastingDiceInk(color));
    const number=document.createElement('strong');number.textContent=String(die.sides);shape.append(number);
    const caption=document.createElement('small');caption.className='pool-die-label';caption.textContent=label;
    item.append(shape,caption);item.addEventListener('click',onRemove);return item;
  }
  function renderDiceVisuals(dice,kept){
    return `<div class="dice-visual-results" aria-label="Rolled dice">${dice.map(item=>{
      const sides=item.sides;
      const faces=item.die.rolls.map((value,index)=>{
        const color=item.rollColors?.[index]||diceStyle.trait;
        const face=`<strong>${value}</strong>`;
        const isAce=acingEnabled&&value===sides;
        return `<span class="die-visual-face d${sides}${isAce?' is-ace':''}" style="--die-color:${color};--die-ink:${contrastingDiceInk(color)}" role="img" aria-label="d${sides} shows ${value}${isAce?' and aces':''}"><small>d${sides}</small>${face}</span>`;
      }).join('<span class="die-visual-plus" aria-hidden="true">+</span>');
      return `<div class="die-visual-group${kept.has(item)?'':' not-kept'}"><span class="die-visual-title">${escapeHTML(item.name)}</span><div class="die-visual-faces">${faces}</div></div>`;
    }).join('')}</div>`;
  }
  function renderDicePool(rolling=false){
    const mode=$('#diceMode').value;
    const traitCount=traitDice.length;
    const wild=Boolean($('#wildDie').checked&&(traitCount===1||mode==='keep'||mode==='display'));
    const pool=$('#dicePoolImages');
    pool.replaceChildren();
    pool.classList.remove('rolling');
    $('#dicePoolSummary').textContent=traitCount?`${traitDice.map(die=>`d${die.sides}`).join(' + ')}${wild?' + Wild d6':''}`:'Choose dice above';
    traitDice.forEach((die,index)=>{
      const item=makePoolDieButton(die,`d${die.sides}`,rolling,()=>{
        clearDiceResults();traitDice=traitDice.filter(candidate=>candidate.id!==die.id);updateDiceControls();
      });
      pool.append(item);
    });
    if(wild){
      const wildDie={sides:6};
      const item=makePoolDieButton(wildDie,'WILD',rolling,()=>{clearDiceResults();$('#wildDie').checked=false;updateDiceControls();},diceStyle.wild);
      pool.append(item);
    }
  }
  function updatePaletteButtons(rolling=false){
    $('#diePalette').querySelectorAll('[data-add-die]').forEach(button=>{button.disabled=rolling||traitDice.length>=20;});
  }
  function startPhysicalRoll(quickRoll=false){
    const sequence=++rollAnimationSequence;
    clearDiceFx();
    const button=$('#rollBtn');
    button.disabled=true;
    const privateButton=$('#rollPrivateBtn');
    if(privateButton)privateButton.disabled=true;
    renderDicePool(true);
    ui.result.classList.add('is-rolling');
    ui.result.hidden=false;
    $('#diceMode').disabled=true;$('#keepCount').disabled=true;$('#wildDie').disabled=true;$('#acesEnabled').disabled=true;document.querySelectorAll('.wild-toggle').forEach(toggle=>toggle.classList.add('is-disabled'));
    document.querySelectorAll('[data-dice-color]').forEach(input=>{input.disabled=true;});
    updatePaletteButtons(true);
    ui.result.innerHTML=`<span class="result-hint">${quickRoll?'Calculating result…':'Rolling physical dice…'}</span>`;
    if(!quickRoll){$('#dicePhysicsStatus').textContent='Rolling…';$('#dicePhysicsStatus').hidden=true;}
    return sequence;
  }
  function animateRollResult(resultHtml,sequence,options={}){
    if(sequence!==rollAnimationSequence)return;
    ui.result.classList.remove('is-rolling');
    updateDiceControls();
    ui.result.innerHTML=resultHtml;
    $('#dicePhysicsStatus').hidden=true;
    addDiceHistoryEntry(resultHtml,options);
    if (pendingDiceHistoryFx) {
      const newest = $('#diceHistoryList .dice-history-entry');
      if (newest) newest.classList.add(pendingDiceHistoryFx === 'crit' ? 'is-fx-crit' : 'is-fx-ace');
      pendingDiceHistoryFx = '';
    }
    ui.result.hidden=true;
  }
  function renderOutcomeMarks(score,target){
    if(score<target)return '<span class="roll-outcome-marks" role="img" aria-label="Failure"><span class="roll-outcome-mark failure" aria-hidden="true">×</span></span>';
    const raises=Math.floor((score-target)/4);
    const label=raises?`Success, ${raises} ${raises===1?'raise':'raises'}`:'Success';
    const raiseMarks=Array.from({length:raises},()=>'<span class="roll-outcome-mark raise" aria-hidden="true">+</span>').join('');
    return `<span class="roll-outcome-marks" role="img" aria-label="${label}"><span class="roll-outcome-mark success" aria-hidden="true">✓</span>${raiseMarks}</span>`;
  }
  function updateDiceControls(){
    const traitCount=traitDice.length;
    const multiple=traitCount>1;
    const keepMode=$('#diceMode').value==='keep';
    const displayMode=$('#diceMode').value==='display';
    const wildToggle=$('.wild-toggle:not(.aces-toggle)');
    const acesToggle=$('.aces-toggle');
    const rolling=ui.result.classList.contains('is-rolling');
    $('#rollModeRow').hidden=!multiple;
    const keepCount=$('#keepCount');
    const oldKeep=keepCountTouched?Math.max(1,Number(keepCount.value)||1):Math.max(1,traitCount);
    keepCount.replaceChildren();
    for(let value=1;value<=Math.max(1,traitCount);value++){
      const option=document.createElement('option');option.value=String(value);option.textContent=String(value);keepCount.append(option);
    }
    keepCount.value=String(Math.min(oldKeep,Math.max(1,traitCount)));
    $('#keepCountWrap').hidden=!multiple||!keepMode;
    const wildUnavailable=(multiple&&!keepMode&&!displayMode)||rolling;
    $('#wildDie').disabled=wildUnavailable;wildToggle.classList.toggle('is-disabled',wildUnavailable);
    $('#acesEnabled').disabled=rolling;acesToggle.classList.toggle('is-disabled',rolling);
    $('#diceMode').disabled=rolling;keepCount.disabled=rolling;
    $('#quickRoll').disabled=rolling;$('#diceTheme').disabled=rolling;
    document.querySelectorAll('[data-dice-color]').forEach(input=>{input.disabled=rolling;});
    $('#rollBtn').disabled=traitCount===0||rolling;
    const privateButton=$('#rollPrivateBtn');
    if(privateButton)privateButton.disabled=traitCount===0||rolling;
    const quickRoll=$('#quickRoll').checked;
    $('#dicePhysicsStage').hidden=quickRoll;
    updatePaletteButtons(rolling);
    const aceHint=acingEnabled?'Aces explode.':'Aces do not explode.';
    const rollNote=displayMode
      ?`Show each die roll without applying the modifier, totaling the pool, or checking success. ${aceHint}`
      :multiple
      ?(keepMode?`Roll all Trait dice plus an optional Wild Die. Keep the selected count highest, then check each kept die separately against the target. ${aceHint}`:`Trait dice are summed. To use a Wild Die with multiple dice, choose “Keep highest dice” or “Show rolls only.” ${aceHint}`)
      :traitCount===1?`Each die aces (maximum rolls). With one Trait Die, the Wild Die keeps the higher result. ${aceHint}`:'Add at least one Trait die to roll.';
    $('#diceNote').textContent=`${rollNote}${quickRoll?' Quick roll skips the 3D tray.':''}`;
    renderDicePool();
  }
  $('#diePalette').addEventListener('click',event=>{
    const button=event.target.closest('[data-add-die]');
    if(!button||button.disabled||traitDice.length>=20)return;
    clearDiceResults();
    traitDice.push({id:makeDieId(),sides:Number(button.dataset.addDie)});
    if($('#wildDie').checked)$('#diceMode').value='keep';
    updateDiceControls();
  });
  $('#diceMode').addEventListener('change',()=>{clearDiceResults();updateDiceControls();});
  $('#keepCount').addEventListener('change',()=>{keepCountTouched=true;clearDiceResults();updateDiceControls();});
  $('#wildDie').addEventListener('change',()=>{clearDiceResults();updateDiceControls();});
  $('#quickRoll').addEventListener('change',()=>{
    clearDiceResults();
    updateDiceControls();
    if(!$('#quickRoll').checked&&document.body.dataset.activeToolPanel==='dice')ensureDicePhysics().catch(showDicePhysicsError);
  });
  $('#resetDiceTray').addEventListener('click',resetDicePool);
  const dicePillsApi = window.DiceModPills;
  const DICE_MOD_PILLS_KEY = dicePillsApi?.STORAGE_KEY || 'wildcard-dice-mod-pills-v1';
  function renderDiceModPills(raw) {
    const container = document.getElementById('diceModPills');
    if (!container) return;
    const pills = raw === undefined
      ? (dicePillsApi ? dicePillsApi.loadPills() : [])
      : (dicePillsApi ? dicePillsApi.normalizePills(raw) : []);
    container.replaceChildren();
    pills.forEach((pill) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'dice-mod-pill has-custom-color' + (pill.delta > 0 ? ' is-pos' : '');
      btn.dataset.modDelta = String(pill.delta);
      btn.style.setProperty('--pill-color', pill.color);
      btn.textContent = pill.label;
      btn.title = pill.tooltip || (dicePillsApi ? dicePillsApi.defaultTooltip(pill) : pill.label);
      container.appendChild(btn);
    });
    const clearBtn = document.createElement('button');
    clearBtn.type = 'button';
    clearBtn.className = 'dice-mod-pill is-clear';
    clearBtn.dataset.modReset = '1';
    clearBtn.title = 'Reset modifier to 0';
    clearBtn.textContent = 'Clear';
    container.appendChild(clearBtn);
  }
  renderDiceModPills();
  document.getElementById('diceModPills')?.addEventListener('click', (event) => {
    const btn = event.target.closest?.('button.dice-mod-pill');
    if (!btn) return;
    const modInput = document.getElementById('modifier');
    if (!modInput) return;
    if (btn.dataset.modReset) {
      modInput.value = '0';
    } else {
      const delta = Number(btn.dataset.modDelta) || 0;
      const cur = Number(modInput.value) || 0;
      modInput.value = String(Math.max(-99, Math.min(99, Math.trunc(cur + delta))));
    }
    modInput.dispatchEvent(new Event('input', { bubbles: true }));
    modInput.dispatchEvent(new Event('change', { bubbles: true }));
  });
  $('#clearDiceHistory').addEventListener('click',clearDiceHistory);
  setupDiceColorControls();
  setupDiceThemeControl();
  syncSoundToggle();
  $('#soundToggle')?.addEventListener('click',()=>{
    soundEnabled=!soundEnabled;
    try { localStorage.setItem(SOUND_KEY,String(soundEnabled)); } catch {}
    syncSoundToggle();
  });
  window.addEventListener('storage',event=>{
    if(event.key===SOUND_KEY){soundEnabled=event.newValue!=='false';syncSoundToggle();}
    if(event.key===DISPLAY_INITIATIVE_VISIBLE_KEY){initiativeDisplayVisible=event.newValue==='true';syncInitiativeDisplayToggle();}
    if(event.key===DISPLAY_DECK_VISIBLE_KEY){deckDisplayVisible=event.newValue==='true';syncDeckDisplayToggle();}
    if(event.key===DISPLAY_DRAMATIC_VISIBLE_KEY){dramaticDisplayVisible=event.newValue==='true';syncDramaticDisplayToggle();}
    if(event.key===DICE_MOD_PILLS_KEY){renderDiceModPills();}
  });
  async function executeDiceRoll({ isPrivate = false } = {}){
    const rollOpts={isPrivate};
    const traitCount=traitDice.length;
    if(!traitCount)return;
    const quickRoll=$('#quickRoll').checked;
    const sequence=startPhysicalRoll(quickRoll);
    playSound('dice-throw-1');
    try {
    const modifier=Math.max(-99,Math.min(99,Number($('#modifier').value)||0));
    const target=Math.max(1,Math.min(99,Number($('#targetNumber').value)||4));
    $('#targetNumber').value=target;
    const mode=$('#diceMode').value;
    const keepCount=Math.max(1,Math.min(traitCount,Number($('#keepCount').value)||1));
    const traitNameCounts=new Map();
    const traits=traitDice.map(die=>{
      const baseName=`Trait d${die.sides}`;
      const count=(traitNameCounts.get(baseName)||0)+1;
      traitNameCounts.set(baseName,count);
      return {name:count===1?baseName:`${baseName} (${count})`,sides:die.sides,baseColor:diceStyle.trait};
    });
    const displayOnly=mode==='display';
    const useWild=$('#wildDie').checked&&(traitCount===1||mode==='keep'||displayOnly);
    const rollInputs=[...traits,...(useWild?[{name:'Wild',sides:6,baseColor:diceStyle.wild}]:[])];
    const dice=await rollAcingDice(rollInputs,{...diceStyle},acingEnabled,quickRoll);
    if(sequence!==rollAnimationSequence)return;
    const rolledTraits=dice.slice(0,traitCount);
    const wildResult=dice.find(item=>item.name==='Wild');
    const criticalFailure=useWild&&traitCount===1&&rolledTraits[0]?.die.rolls?.[0]===1&&wildResult?.die.rolls?.[0]===1;
    const maxAces=acingEnabled?dice.reduce((max,item)=>Math.max(max,Math.max(0,(item.die.rolls?.length||1)-1)),0):0;
    triggerDiceCelebration({isCritFail:criticalFailure,maxAces,silent:isPrivate});
    const keepHighest=traitCount===1||mode==='keep';
    const kept=new Set(displayOnly?dice:keepHighest
      ?[...dice].sort((a,b)=>b.die.subtotal-a.die.subtotal).slice(0,traitCount===1?1:keepCount)
      :rolledTraits);
    if(displayOnly){
      const rows=dice.map(item=>`<div class="roll-only-row"><strong>${escapeHTML(item.name)}</strong><span>${escapeHTML(formatDie(item.die))} = ${item.die.subtotal}</span></div>`).join('');
      animateRollResult(`${renderDiceVisuals(dice,kept)}<div class="multi-result-heading"><strong>ROLLS ONLY</strong><span>No success check</span></div><div class="roll-only-list">${rows}</div>`,sequence,rollOpts);
      return;
    }
    if(traitCount===1){
      const rows=dice.map(item=>{
        const isKept=kept.has(item);
        const score=item.die.subtotal+(isKept?modifier:0);
        const isCriticalTrait=criticalFailure&&item.name.startsWith('Trait ');
        const label=isCriticalTrait?'CRIT FAIL':isKept?(score<target?'FAIL':Math.floor((score-target)/4)>0?`${Math.floor((score-target)/4)} ${Math.floor((score-target)/4)===1?'RAISE':'RAISES'}`:'SUCCESS'):'NOT KEPT';
        const scoreText=isKept&&modifier?`${formatDie(item.die)} ${modifier>0?'+':'−'} ${Math.abs(modifier)} = ${score}`:`${formatDie(item.die)} = ${item.die.subtotal}`;
        return `<div class="multi-result-row ${isKept?'kept':'dropped'}"><span class="multi-die-name">${escapeHTML(item.name)}:</span><span class="multi-die-total">${escapeHTML(scoreText)}</span><strong${isCriticalTrait?' class="critical-fail"':''}>${label}${isKept?renderOutcomeMarks(score,target):''}</strong></div>`;
      }).join('');
      animateRollResult(`${renderDiceVisuals(dice,kept)}<div class="multi-result-list">${rows}</div>`,sequence,rollOpts);
      return;
    }
    if(traitCount>1&&mode==='keep'){
      const modifierText=modifier?` · ${modifier>0?'+':''}${modifier} modifier to each kept die`:'';
      const rows=dice.map(item=>{
        const isKept=kept.has(item);
        const score=item.die.subtotal+modifier;
        const outcome=score<target?'FAIL':Math.floor((score-target)/4)>0?`${Math.floor((score-target)/4)} ${Math.floor((score-target)/4)===1?'RAISE':'RAISES'}`:'SUCCESS';
        const scoreText=isKept&&modifier?`${formatDie(item.die)} ${modifier>0?'+':''}${modifier} = ${score}`:`${formatDie(item.die)} = ${item.die.subtotal}`;
        return `<div class="multi-result-row ${isKept?'kept':'dropped'}"><span class="multi-die-name">${escapeHTML(item.name)}:</span><span class="multi-die-total">${escapeHTML(scoreText)}</span><strong>${isKept?outcome:'NOT KEPT'}${isKept?renderOutcomeMarks(score,target):''}</strong></div>`;
      }).join('');
      animateRollResult(`${renderDiceVisuals(dice,kept)}<div class="multi-result-heading"><strong>KEEP HIGHEST ${keepCount} OF ${dice.length}</strong><span>TN ${target}${modifierText}</span></div><div class="multi-result-list">${rows}</div>`,sequence,rollOpts);
      return;
    }
    const rolledTotal=keepHighest
      ?[...kept].reduce((sum,item)=>sum+item.die.subtotal,0)
      :rolledTraits.reduce((sum,item)=>sum+item.die.subtotal,0);
    const total=rolledTotal+modifier;
    const raises=total>=target?Math.floor((total-target)/4):0;
    const outcome=total<target?'FAIL':raises?`${raises} ${raises===1?'RAISE':'RAISES'}`:'SUCCESS';
    const dieDetails=traitCount===1
      ?dice.map(item=>{
        const isKept=kept.has(item);
        const modifierPart=modifier&&isKept?` ${modifier>0?'+':'−'} ${Math.abs(modifier)} = ${item.die.subtotal+modifier}`:` = ${item.die.subtotal}`;
        return `${item.name}: ${formatDie(item.die)}${modifierPart}${isKept?' ✓':' ×'}`;
      }).join('  ·  ')
      :dice.map(item=>`${item.name}: ${formatDie(item.die)}${kept.has(item)?' ✓':' ×'}`).join('  ·  ');
    const methodLabel=traitCount>1&&mode==='keep'?`Keep ${keepCount} of ${dice.length}  ·  `:'';
    const detail=`${methodLabel}${dieDetails}${traitCount>1&&mode==='sum'&&modifier?`  ·  Modifier ${modifier>0?'+':''}${modifier} to total`:''}`;
    const label=`${outcome}<small class="target-caption">TN ${target}</small>`;
    animateRollResult(`${renderDiceVisuals(dice,kept)}<div class="result-line"><span class="result-label">${label}</span><strong class="result-total">${total}</strong>${renderOutcomeMarks(total,target)}</div><span class="die-breakdown">${escapeHTML(detail)}</span>`,sequence,rollOpts);
    } catch (error) {
      if(sequence!==rollAnimationSequence)return;
      dicePhysicsBox?.clear();
      ui.result.classList.remove('is-rolling');
      ui.result.innerHTML=`<span class="result-hint">${escapeHTML(error?.message||'The dice could not finish rolling.')}</span>`;
      if(!quickRoll)showDicePhysicsError(error);
      updateDiceControls();
    }
  }
  $('#rollBtn').addEventListener('click',()=>executeDiceRoll({isPrivate:false}));
  $('#rollPrivateBtn')?.addEventListener('click',()=>executeDiceRoll({isPrivate:true}));
  $('#initiativeDisplayToggle')?.addEventListener('click',()=>{
    initiativeDisplayVisible=!initiativeDisplayVisible;
    try { localStorage.setItem(DISPLAY_INITIATIVE_VISIBLE_KEY,String(initiativeDisplayVisible)); } catch {}
    broadcastDisplayInitiative();
  });
  $('#deckDisplayToggle')?.addEventListener('click',()=>{
    deckDisplayVisible=!deckDisplayVisible;
    if (deckDisplayVisible && dramaticDisplayVisible) {
      dramaticDisplayVisible = false;
      try { localStorage.setItem(DISPLAY_DRAMATIC_VISIBLE_KEY,'false'); } catch {}
      broadcastDisplayDramatic();
    }
    try { localStorage.setItem(DISPLAY_DECK_VISIBLE_KEY,String(deckDisplayVisible)); } catch {}
    broadcastDisplayDeck();
  });
  $('#dramaticDisplayToggle')?.addEventListener('click',()=>{
    dramaticDisplayVisible=!dramaticDisplayVisible;
    if (dramaticDisplayVisible && deckDisplayVisible) {
      deckDisplayVisible = false;
      try { localStorage.setItem(DISPLAY_DECK_VISIBLE_KEY,'false'); } catch {}
      broadcastDisplayDeck();
    }
    try { localStorage.setItem(DISPLAY_DRAMATIC_VISIBLE_KEY,String(dramaticDisplayVisible)); } catch {}
    broadcastDisplayDramatic();
  });
  displayChannel?.addEventListener('message',event=>{
    if(event.data?.type==='request-sync'){
      broadcastPublicDiceRolls();
      broadcastDisplayInitiative();
      if(deckDisplayVisible) broadcastDisplayDeck();
      if(dramaticDisplayVisible) broadcastDisplayDramatic();
    }
    if(event.data?.type==='show-doc'){
      let changed = false;
      if(deckDisplayVisible){ deckDisplayVisible=false; try { localStorage.setItem(DISPLAY_DECK_VISIBLE_KEY,'false'); } catch {} changed=true; }
      if(dramaticDisplayVisible){ dramaticDisplayVisible=false; try { localStorage.setItem(DISPLAY_DRAMATIC_VISIBLE_KEY,'false'); } catch {} changed=true; }
      if(changed) syncAllDisplayToggles();
    }
    if(event.data?.type==='initiative-hidden-by-display'){
      initiativeDisplayVisible=false;
      try { localStorage.setItem(DISPLAY_INITIATIVE_VISIBLE_KEY,'false'); } catch {}
      syncInitiativeDisplayToggle();
    }
    if(event.data?.type==='deck-hidden-by-display'){
      deckDisplayVisible=false;
      try { localStorage.setItem(DISPLAY_DECK_VISIBLE_KEY,'false'); } catch {}
      syncDeckDisplayToggle();
    }
    if(event.data?.type==='dramatic-hidden-by-display'){
      dramaticDisplayVisible=false;
      try { localStorage.setItem(DISPLAY_DRAMATIC_VISIBLE_KEY,'false'); } catch {}
      syncDramaticDisplayToggle();
    }
  });
  updateDiceControls();
  render();
  initializeDiceHistorySync();
  broadcastPublicDiceRolls();
  if(hostWindow()){
    try { hostWindow().addEventListener('gm-lan-changed', () => { syncAllDisplayToggles(); renderDiceHistory(); }); } catch {}
    try { hostWindow().addEventListener('gm-display-changed', syncAllDisplayToggles); } catch {}
    try {
      const mq = (hostWindow() || window).matchMedia && (hostWindow() || window).matchMedia(PHONE_DISPLAY_MEDIA);
      if (mq && mq.addEventListener) mq.addEventListener('change', syncAllDisplayToggles);
      else if (mq && mq.addListener) mq.addListener(syncAllDisplayToggles);
    } catch {}
    loadStatusCatalog().then(()=>{if(state.combatants.some(c=>(c.statuses&&c.statuses.length)||(c.extraStatuses&&c.extraStatuses.some(l=>l.length))))render();});
    window.WildCardToolsReady=true;
    postToHost({type:'gm-tools-ready'});
    syncOpenDocuments().then(refreshPortraitSources).catch(()=>{});
  }
})();
