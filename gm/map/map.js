(() => {
  'use strict';
  const W = 1800, H = 1200, DB_NAME = 'gm-local-map-v1', STORE = 'scene';
  const $ = (id) => document.getElementById(id);
  const canvas = $('mapCanvas'), ctx = canvas.getContext('2d');
  const fogCanvas = document.createElement('canvas'); fogCanvas.width = W; fogCanvas.height = H;
  const fogCtx = fogCanvas.getContext('2d');
  const atmosphereCanvas = $('atmosphereCanvas');
  const atmosphereCtx = atmosphereCanvas ? atmosphereCanvas.getContext('2d') : null;
  const atmosphereTint = $('atmosphereTint');
  const mapFxCanvas = $('mapFxCanvas');
  const mapFxCtx = mapFxCanvas ? mapFxCanvas.getContext('2d') : null;
  const mapFxFlash = $('mapFxFlash');
  const workspace = $('mapWorkspace'), stage = $('stageWrap');
  const defaultObjectIcons = [
    { icon: '🌲', name: 'Tree' }, { icon: '🚪', name: 'Door' }, { icon: '🏠', name: 'Building' },
    { icon: '🔥', name: 'Fire' }, { icon: '⚔️', name: 'Swords' }, { icon: '☠️', name: 'Hazard' },
  ];
  const copyDefaultObjectIcons = () => defaultObjectIcons.map((item) => ({ ...item }));
  const resolveObjectIcons = (icons) => (Array.isArray(icons) && icons.length ? icons : copyDefaultObjectIcons());
  const normalizeTokenColor = (color, fallback = '#497fb9') => (/^#[0-9a-f]{6}$/i.test(color || '') ? color : fallback);
  const defaultAtmosphere = () => ({ particles: 'none', mood: 'none', audio: 'none', volume: 0.35 });
  const VALID_PARTICLES = new Set(['none', 'dust', 'embers', 'rain', 'mist']);
  const VALID_MOODS = new Set(['none', 'tavern', 'dungeon', 'scifi', 'forest', 'crimson']);
  const VALID_AUDIOS = new Set(['none', 'rain', 'wind', 'tavern', 'hum']);
  function normalizeAtmosphere(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const vol = Number(src.volume);
    return {
      particles: VALID_PARTICLES.has(src.particles) ? src.particles : 'none',
      mood: VALID_MOODS.has(src.mood) ? src.mood : 'none',
      audio: VALID_AUDIOS.has(src.audio) ? src.audio : 'none',
      volume: Number.isFinite(vol) ? Math.max(0, Math.min(1, vol)) : 0.35,
    };
  }
  function normalizeBackgroundRotation(deg) {
    return ((Math.round((Number(deg) || 0) / 90) * 90) % 360 + 360) % 360;
  }
  const initial = { background: '', backgroundAssetPath: '', backgroundColor: '#ffffff', backgroundOffsetX: 0, backgroundOffsetY: 0, backgroundRotation: 0, sceneName: '', scenePath: '', savedFileHash: '', markers: [], strokes: [], fogStrokes: [], scale: { pixelsPerInch: 60, yardsPerSquare: 2 }, grid: { spacing: 60, originX: 0, originY: 0, angle: 0 }, gridVisible: true, movementTrailEnabled: true, objectIcons: copyDefaultObjectIcons(), atmosphere: defaultAtmosphere(), zoom: 0.7 };
  function normalizeSceneState(raw, overrides = {}) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const grid = { ...initial.grid, ...(src.grid || {}), angle: 0 };
    grid.spacing = Math.max(8, Number(grid.spacing) || 60);
    const zoom = Math.max(.25, Math.min(2, Number(overrides.zoom ?? src.zoom) || .7));
    return {
      ...initial,
      ...src,
      ...overrides,
      backgroundColor: normalizeTokenColor(overrides.backgroundColor ?? src.backgroundColor, '#ffffff'),
      backgroundOffsetX: Number(overrides.backgroundOffsetX ?? src.backgroundOffsetX) || 0,
      backgroundOffsetY: Number(overrides.backgroundOffsetY ?? src.backgroundOffsetY) || 0,
      backgroundRotation: normalizeBackgroundRotation(overrides.backgroundRotation ?? src.backgroundRotation),
      sceneName: String(overrides.sceneName ?? src.sceneName ?? '').trim(),
      scenePath: String(overrides.scenePath ?? src.scenePath ?? '').trim(),
      savedFileHash: String(overrides.savedFileHash ?? src.savedFileHash ?? '').trim(),
      grid,
      scale: { ...initial.scale, ...(src.scale || {}) },
      objectIcons: resolveObjectIcons(src.objectIcons),
      atmosphere: normalizeAtmosphere(src.atmosphere),
      markers: Array.isArray(src.markers) ? src.markers : [],
      strokes: Array.isArray(src.strokes) ? src.strokes : [],
      fogStrokes: Array.isArray(src.fogStrokes) ? src.fogStrokes : [],
      gridVisible: src.gridVisible !== false,
      movementTrailEnabled: src.movementTrailEnabled !== false,
      zoom,
    };
  }
  let scene = normalizeSceneState(initial), mode = 'select', selectedId = null, currentStroke = null;
  let selectedIds = new Set(); // non-empty when multiple tokens are marquee-selected
  let marqueeSelectDraft = null; // { start: { x, y }, end: { x, y } }
  let currentFogStroke = null;
  let fogRectDraft = null;
  let fogPolyDraft = null;
  function isMarkerSelected(markerId) {
    return selectedId === markerId || selectedIds.has(markerId);
  }
  let movementTrail = null;
  let movementTrailTimer = 0;
  const seenRemoteTrailIds = new Set();
  let pointer = null, calibration = null, saveTimer = 0, db = null, mapSavePending = false;
  let mapPings = [];
  let pingRipples = [];
  let mapPingActive = false, mapPingId = '', mapPingPreviewId = '', mapPingPendingPoint = null, mapPingLastPoint = null, mapPingLastSentAt = 0, mapPingTimer = 0;
  let mapPingQueue = Promise.resolve();
  const seenRemotePingIds = new Set();
  let displayWindowOpen = false, displayWindowExpiryTimer = 0;
  let openTokenCandidates = [], pendingPin = null, rulerMeasure = null, loadedScenePath = '', loadedSceneName = '';
  const undoStack = [], redoStack = [];
  let lastHistorySnapshot = null;
  let loadingMap = false;
  const HISTORY_LIMIT = 80;
  const loadedImages = new Map();

  // ---- Token Status Rings & Corner Badges ----
  const STATUS_RING_STYLES = {
    bleeding_out:   { color: '#ef4444', pulse: true,  dashed: false, icon: '🩸', priority: 0 },
    incapacitation: { color: '#ef4444', pulse: true,  dashed: false, icon: '💀', priority: 0 },
    shaken:         { color: '#f59e0b', pulse: false, dashed: false, icon: '⚡', priority: 1 },
    stunned:        { color: '#a855f7', pulse: true,  dashed: false, icon: '💫', priority: 2 },
    distracted:     { color: '#3b82f6', pulse: true,  dashed: false, icon: '😵', priority: 3 },
    vulnerable:     { color: '#0ea5e9', pulse: false, dashed: false, icon: '🎯', priority: 3 },
    bound:          { color: '#f97316', pulse: false, dashed: true,  icon: '⛓️', priority: 4 },
    entangled:      { color: '#f97316', pulse: false, dashed: true,  icon: '🕸️', priority: 4 },
    panicked:       { color: '#f43f5e', pulse: true,  dashed: false, icon: '😱', priority: 4 },
    breakdown:      { color: '#8b5cf6', pulse: true,  dashed: false, icon: '🧠', priority: 4 },
    exhausted:      { color: '#94a3b8', pulse: false, dashed: false, icon: '😮‍💨', priority: 5 },
    prone:          { color: '#14b8a6', pulse: false, dashed: true,  icon: '⬇️', priority: 5 },
  };
  const tokenStatusesByPath = new Map();
  const tokenStatusesByName = new Map();
  let statusRefreshInFlight = false;
  let statusRefreshQueued = false;
  let lanSyncTick = 0;

  function normalizeDocPath(p) {
    return String(p || '').trim().replace(/^data\//i, '').replace(/\\/g, '/').toLowerCase();
  }
  function parseStatusesFallback(markdown) {
    const text = String(markdown || '').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
    const matter = text.match(/^---\s*\n([\s\S]*?)\n---(?:\s*\n|$)/);
    if (!matter) return [];
    const lines = matter[1].split('\n');
    const found = [];
    for (let i = 0; i < lines.length; i++) {
      const m = lines[i].match(/^statuses\s*:\s*(.*)$/i);
      if (!m) continue;
      const rest = m[1].trim();
      if (rest.startsWith('[')) {
        const inner = rest.replace(/^\[|\]$/g, '').trim();
        if (inner) {
          inner.split(',').forEach((raw) => {
            const cleaned = raw.trim().replace(/^['"]|['"]$/g, '');
            if (cleaned) found.push(cleaned);
          });
        }
      } else if (rest) {
        found.push(rest.replace(/^['"]|['"]$/g, ''));
      } else {
        for (let j = i + 1; j < lines.length; j++) {
          const item = lines[j].match(/^\s+-\s*(.+)$/);
          if (!item) break;
          found.push(item[1].trim().replace(/^['"]|['"]$/g, ''));
        }
      }
      break;
    }
    const counts = new Map();
    found.forEach((raw) => {
      const parts = raw.split(':');
      const id = String(parts[0] || '').trim().toLowerCase().replace(/[\s-]+/g, '_');
      if (!id) return;
      const count = parts.length > 1 ? Math.max(1, parseInt(parts[1], 10) || 1) : 1;
      counts.set(id, (counts.get(id) || 0) + count);
    });
    return [...counts.entries()].map(([id, count]) => ({ id, count }));
  }
  function parseStatusesFromMarkdown(markdown) {
    const sidebar = hostGM()?.sidebarData;
    if (typeof sidebar?.parseDocumentStatuses === 'function') {
      try {
        const parsed = sidebar.parseDocumentStatuses(markdown);
        if (Array.isArray(parsed)) {
          return parsed
            .map((item) => typeof item === 'string' ? { id: item.toLowerCase(), count: 1 } : { id: String(item?.id || '').toLowerCase(), count: Math.max(1, Number(item?.count) || 1) })
            .filter((item) => item.id);
        }
      } catch {}
    }
    return parseStatusesFallback(markdown);
  }
  function statusStyleFor(id) {
    const key = String(id || '').toLowerCase();
    const base = STATUS_RING_STYLES[key] || { color: '#38bdf8', pulse: false, dashed: false, icon: '•', priority: 10 };
    const catalogEntry = hostGM()?.statuses?.getById?.(key);
    return {
      ...base,
      icon: catalogEntry?.icon || base.icon,
    };
  }
  function getTokenStatuses(marker) {
    if (!marker || marker.kind !== 'token') return [];
    let list = null;
    if (marker.sourcePath) {
      const norm = normalizeDocPath(marker.sourcePath);
      if (tokenStatusesByPath.has(norm)) list = tokenStatusesByPath.get(norm);
    }
    if (!list && marker.name) {
      const key = String(marker.name).trim().toLowerCase();
      if (tokenStatusesByName.has(key)) list = tokenStatusesByName.get(key);
    }
    if (!Array.isArray(list) || !list.length) return [];
    return [...list].sort((a, b) => statusStyleFor(a.id).priority - statusStyleFor(b.id).priority);
  }
  function hasPulsingTokens() {
    return (scene.markers || []).some((marker) => {
      if (marker.kind !== 'token') return false;
      return getTokenStatuses(marker).some((entry) => statusStyleFor(entry.id).pulse);
    });
  }
  async function refreshTokenStatuses() {
    if (statusRefreshInFlight) { statusRefreshQueued = true; return; }
    const data = hostGM()?.data;
    if (typeof data?.readFile !== 'function') return;
    const tokenMarkers = (scene.markers || []).filter((marker) => marker.kind === 'token' && marker.sourcePath);
    if (!tokenMarkers.length) {
      if (tokenStatusesByPath.size || tokenStatusesByName.size) {
        tokenStatusesByPath.clear(); tokenStatusesByName.clear(); render(); ensureAnimationLoop();
      }
      return;
    }
    statusRefreshInFlight = true;
    try {
      const uniquePaths = [...new Set(tokenMarkers.map((m) => String(m.sourcePath).replace(/^data\//i, '')))];
      const nextByPath = new Map();
      const nextByName = new Map();
      await Promise.all(uniquePaths.map(async (docPath) => {
        try {
          const md = await data.readFile(docPath);
          if (typeof md !== 'string') return;
          const statuses = parseStatusesFromMarkdown(md);
          const norm = normalizeDocPath(docPath);
          nextByPath.set(norm, statuses);
          tokenMarkers.forEach((m) => {
            if (normalizeDocPath(m.sourcePath) === norm && m.name) {
              nextByName.set(String(m.name).trim().toLowerCase(), statuses);
            }
          });
        } catch {}
      }));
      const prevSig = JSON.stringify([...tokenStatusesByPath.entries()].sort());
      const nextSig = JSON.stringify([...nextByPath.entries()].sort());
      if (prevSig !== nextSig) {
        tokenStatusesByPath.clear(); nextByPath.forEach((v, k) => tokenStatusesByPath.set(k, v));
        tokenStatusesByName.clear(); nextByName.forEach((v, k) => tokenStatusesByName.set(k, v));
        render();
        ensureAnimationLoop();
        updateTokenQuickPopover();
      }
    } finally {
      statusRefreshInFlight = false;
      if (statusRefreshQueued) { statusRefreshQueued = false; refreshTokenStatuses(); }
    }
  }

  // ---- Ambient Scene Presets (Tint, Particles, Web Audio API) ----
  let atmosphereParticlesList = [];
  let atmosphereParticleType = 'none';
  let animationRafId = 0;
  let lastAnimTime = 0;

  function initParticles(type) {
    atmosphereParticleType = type;
    atmosphereParticlesList = [];
    if (type === 'none') return;
    const count = type === 'rain' ? 140 : type === 'embers' ? 55 : type === 'mist' ? 26 : 48;
    for (let i = 0; i < count; i++) {
      if (type === 'rain') {
        atmosphereParticlesList.push({
          x: Math.random() * W,
          y: Math.random() * H,
          len: 16 + Math.random() * 20,
          speed: 520 + Math.random() * 260,
          alpha: 0.22 + Math.random() * 0.28,
        });
      } else if (type === 'embers') {
        atmosphereParticlesList.push({
          x: Math.random() * W,
          y: Math.random() * H,
          r: 1.5 + Math.random() * 3.2,
          vy: 26 + Math.random() * 48,
          vx: (Math.random() - 0.5) * 18,
          phase: Math.random() * Math.PI * 2,
          alpha: 0.45 + Math.random() * 0.45,
        });
      } else if (type === 'mist') {
        const r = 180 + Math.random() * 210;
        atmosphereParticlesList.push({
          x: Math.random() * (W + r * 2) - r,
          y: Math.random() * H,
          r,
          vx: 18 + Math.random() * 24,
          vy: (Math.random() - 0.5) * 7,
          phase: Math.random() * Math.PI * 2,
          alpha: 0.22 + Math.random() * 0.18,
        });
      } else {
        atmosphereParticlesList.push({
          x: Math.random() * W,
          y: Math.random() * H,
          r: 1.5 + Math.random() * 3.5,
          vx: 8 + Math.random() * 14,
          vy: (Math.random() - 0.5) * 10,
          phase: Math.random() * Math.PI * 2,
          alpha: 0.22 + Math.random() * 0.34,
        });
      }
    }
  }
  function drawAtmosphereParticles(dt, now) {
    if (!atmosphereCtx) return;
    atmosphereCtx.clearRect(0, 0, W, H);
    const type = scene.atmosphere?.particles || 'none';
    if (type !== atmosphereParticleType) initParticles(type);
    if (type === 'none') return;
    atmosphereCtx.save();
    if (type === 'rain') {
      atmosphereCtx.strokeStyle = 'rgba(186, 230, 253, 0.55)';
      atmosphereCtx.lineWidth = 1.6;
      atmosphereCtx.beginPath();
      for (const p of atmosphereParticlesList) {
        p.y += p.speed * dt;
        p.x -= p.speed * 0.16 * dt;
        if (p.y > H + p.len) { p.y = -p.len; p.x = Math.random() * (W + 260); }
        if (p.x < -30) p.x += W + 60;
        atmosphereCtx.moveTo(p.x, p.y);
        atmosphereCtx.lineTo(p.x - p.len * 0.16, p.y + p.len);
      }
      atmosphereCtx.stroke();
    } else if (type === 'embers') {
      for (const p of atmosphereParticlesList) {
        p.y -= p.vy * dt;
        p.x += (p.vx + Math.sin(now / 900 + p.phase) * 16) * dt;
        if (p.y < -10) { p.y = H + 10; p.x = Math.random() * W; }
        if (p.x < -10) p.x = W + 10;
        if (p.x > W + 10) p.x = -10;
        const flicker = 0.7 + 0.3 * Math.sin(now / 260 + p.phase * 2);
        atmosphereCtx.fillStyle = `rgba(251, 146, 60, ${(p.alpha * flicker).toFixed(2)})`;
        atmosphereCtx.beginPath();
        atmosphereCtx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
        atmosphereCtx.fill();
      }
    } else if (type === 'mist') {
      for (const p of atmosphereParticlesList) {
        p.x += p.vx * dt;
        p.y += (p.vy + Math.sin(now / 2400 + p.phase) * 6) * dt;
        if (p.x - p.r > W) { p.x = -p.r; p.y = Math.random() * H; }
        if (p.y + p.r < 0) p.y = H + p.r;
        if (p.y - p.r > H) p.y = -p.r;
        const breath = 0.82 + 0.18 * Math.sin(now / 2800 + p.phase);
        const a = p.alpha * breath;
        const grad = atmosphereCtx.createRadialGradient(p.x, p.y, 0, p.x, p.y, p.r);
        grad.addColorStop(0, `rgba(215, 228, 240, ${a.toFixed(3)})`);
        grad.addColorStop(0.5, `rgba(148, 163, 184, ${(a * 0.6).toFixed(3)})`);
        grad.addColorStop(1, 'rgba(148, 163, 184, 0)');
        atmosphereCtx.fillStyle = grad;
        atmosphereCtx.beginPath();
        atmosphereCtx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
        atmosphereCtx.fill();
      }
    } else if (type === 'dust') {
      for (const p of atmosphereParticlesList) {
        p.x += p.vx * dt;
        p.y += (p.vy + Math.sin(now / 1200 + p.phase) * 8) * dt;
        if (p.x > W + 10) p.x = -10;
        if (p.y < -10) p.y = H + 10;
        if (p.y > H + 10) p.y = -10;
        const twinkle = 0.65 + 0.35 * Math.sin(now / 1100 + p.phase);
        atmosphereCtx.fillStyle = `rgba(254, 243, 199, ${(p.alpha * twinkle).toFixed(2)})`;
        atmosphereCtx.beginPath();
        atmosphereCtx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
        atmosphereCtx.fill();
      }
    }
    atmosphereCtx.restore();
  }
  function applyAtmosphereUI() {
    const atm = normalizeAtmosphere(scene.atmosphere);
    scene.atmosphere = atm;
    if (atmosphereTint) atmosphereTint.dataset.mood = atm.mood;
    if ($('atmosphereMood')) $('atmosphereMood').value = atm.mood;
    if ($('atmosphereParticles')) $('atmosphereParticles').value = atm.particles;
    if ($('atmosphereAudio')) $('atmosphereAudio').value = atm.audio;
    if ($('atmosphereVolume')) $('atmosphereVolume').value = String(Math.round(atm.volume * 100));
    if (atm.particles !== atmosphereParticleType) initParticles(atm.particles);
    if (atm.particles === 'none' && atmosphereCtx) atmosphereCtx.clearRect(0, 0, W, H);
    updateAmbientAudioToggleUI();
    ensureAnimationLoop();
  }
  function hasActivePingRipples() {
    const now = Date.now();
    return pingRipples.some((r) => Number(r.rippleUntil) > now);
  }
  function hasActiveMapPings() {
    const now = Date.now();
    return mapPings.some((p) => Number(p.expiresAt) > now);
  }
  function needsAnimation() {
    return (scene.atmosphere?.particles && scene.atmosphere.particles !== 'none') || hasPulsingTokens() || hasActivePingRipples() || hasActiveMapPings();
  }
  function animationStep(now) {
    if (!needsAnimation()) { animationRafId = 0; lastAnimTime = 0; return; }
    const dt = lastAnimTime ? Math.min(0.08, Math.max(0.001, (now - lastAnimTime) / 1000)) : 0.016;
    lastAnimTime = now;
    if (scene.atmosphere?.particles && scene.atmosphere.particles !== 'none') {
      drawAtmosphereParticles(dt, now);
    }
    if (hasPulsingTokens() || hasActivePingRipples() || hasActiveMapPings()) render();
    animationRafId = requestAnimationFrame(animationStep);
  }
  function ensureAnimationLoop() {
    if (needsAnimation()) {
      if (!animationRafId) { lastAnimTime = 0; animationRafId = requestAnimationFrame(animationStep); }
    } else if (animationRafId) {
      cancelAnimationFrame(animationRafId);
      animationRafId = 0;
      lastAnimTime = 0;
    }
  }

  // ---- Pure Web Audio API Ambient Beds & One-Shot Soundboard ----
  let audioCtx = null;
  let ambientNodes = null;
  let ambientGainNode = null;
  let ambientPlaying = false;
  let activeAmbientTrack = 'none';

  function getAudioCtx() {
    if (!audioCtx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      audioCtx = new AC();
    }
    if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
    return audioCtx;
  }
  function createNoiseBuffer(ac, seconds = 2) {
    const len = ac.sampleRate * seconds;
    const buffer = ac.createBuffer(1, len, ac.sampleRate);
    const data = buffer.getChannelData(0);
    let b0 = 0, b1 = 0, b2 = 0;
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.997 * b0 + white * 0.029;
      b1 = 0.985 * b1 + white * 0.032;
      b2 = 0.950 * b2 + white * 0.048;
      data[i] = (b0 + b1 + b2 + white * 0.08) * 1.4;
    }
    return buffer;
  }
  function stopAmbientBed() {
    if (ambientNodes) {
      ambientNodes.forEach((n) => { try { n.stop?.(); n.disconnect?.(); } catch {} });
      ambientNodes = null;
    }
    if (ambientGainNode) {
      try { ambientGainNode.disconnect(); } catch {}
      ambientGainNode = null;
    }
    activeAmbientTrack = 'none';
  }
  function startAmbientBed(track) {
    stopAmbientBed();
    if (!ambientPlaying || !track || track === 'none') return;
    const ac = getAudioCtx();
    if (!ac) return;
    const vol = Math.max(0, Math.min(1, Number(scene.atmosphere?.volume ?? 0.35)));
    const master = ac.createGain();
    master.gain.value = vol * 0.45;
    master.connect(ac.destination);
    ambientGainNode = master;
    const nodes = [];
    if (track === 'rain') {
      const src = ac.createBufferSource(); src.buffer = createNoiseBuffer(ac, 3); src.loop = true;
      const filter = ac.createBiquadFilter(); filter.type = 'bandpass'; filter.frequency.value = 1100; filter.Q.value = 0.45;
      const hi = ac.createBiquadFilter(); hi.type = 'lowpass'; hi.frequency.value = 3200;
      src.connect(filter); filter.connect(hi); hi.connect(master); src.start();
      nodes.push(src, filter, hi);
    } else if (track === 'wind') {
      const src = ac.createBufferSource(); src.buffer = createNoiseBuffer(ac, 3); src.loop = true;
      const filter = ac.createBiquadFilter(); filter.type = 'bandpass'; filter.frequency.value = 380; filter.Q.value = 2.6;
      const lfo = ac.createOscillator(); lfo.frequency.value = 0.14;
      const lfoGain = ac.createGain(); lfoGain.gain.value = 210;
      lfo.connect(lfoGain); lfoGain.connect(filter.frequency); lfo.start();
      src.connect(filter); filter.connect(master); src.start();
      nodes.push(src, filter, lfo, lfoGain);
    } else if (track === 'tavern') {
      const src = ac.createBufferSource(); src.buffer = createNoiseBuffer(ac, 3); src.loop = true;
      const filter = ac.createBiquadFilter(); filter.type = 'lowpass'; filter.frequency.value = 520;
      const osc = ac.createOscillator(); osc.type = 'triangle'; osc.frequency.value = 110;
      const oscGain = ac.createGain(); oscGain.gain.value = 0.06;
      src.connect(filter); filter.connect(master); src.start();
      osc.connect(oscGain); oscGain.connect(master); osc.start();
      nodes.push(src, filter, osc, oscGain);
    } else if (track === 'hum') {
      const o1 = ac.createOscillator(); o1.type = 'sine'; o1.frequency.value = 62;
      const o2 = ac.createOscillator(); o2.type = 'triangle'; o2.frequency.value = 124.5;
      const g2 = ac.createGain(); g2.gain.value = 0.18;
      const lp = ac.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 180;
      o1.connect(lp); o2.connect(g2); g2.connect(lp); lp.connect(master);
      o1.start(); o2.start();
      nodes.push(o1, o2, g2, lp);
    }
    ambientNodes = nodes;
    activeAmbientTrack = track;
  }
  function updateAmbientAudioToggleUI() {
    const icon = $('atmosphereVolumeIcon');
    const vol = Number(scene.atmosphere?.volume ?? 0.35);
    const track = scene.atmosphere?.audio || 'none';
    const muted = vol <= 0 || track === 'none';
    if (icon) icon.textContent = muted ? '🔇' : '🔊';
  }
  const SFX_FILES = {
    automatic_weapon: 'audio/automatic_weapon.mp3',
    door_close: 'audio/door_close.ogg',
    fireball: 'audio/fireball.mp3',
    laser_retro: 'audio/laser_retro.ogg',
    pistol: 'audio/pistol.mp3',
    punch: 'audio/punch.mp3',
    rock_break: 'audio/rock_break.mp3',
    slime: 'audio/slime.ogg',
    sword_multi: 'audio/sword_multi.mp3',
    sword_slice: 'audio/sword_slice.mp3',
    thruster: 'audio/thruster.ogg',
  };
  async function playOneShotSfx(kind) {
    const assetPath = SFX_FILES[kind];
    if (!assetPath) return;
    let url = '';
    try {
      url = await hostGM()?.data?.resolveAssetUrl?.(assetPath) || '';
    } catch {}
    if (!url) url = `../data/${assetPath}`;
    const audio = new Audio(url);
    const vol = Math.max(0.05, Math.min(1, Number(scene.atmosphere?.volume ?? 0.35)));
    audio.volume = vol;
    audio.play().catch((error) => {
      status(`Could not play sound effect (${assetPath}): ${error?.message || error}`);
    });
  }

  // ---- Whole-Map Visual Effects & Management ----
  const MAP_FX_STORAGE_KEY = 'gm-map-fx-config-v1';
  const MAP_FX_LIBRARY = [
    { id: 'earthquake', label: 'Quake', icon: '🌋', desc: 'Shaking ground, falling dust & low rumble', duration: 2200, defaultQuick: true },
    { id: 'explosion-fire', label: 'Fire Blast', icon: '💥', desc: 'Bright flash, shockwave, fireballs & boom', duration: 2100, defaultQuick: true },
    { id: 'explosion-smoke', label: 'Smoke Blast', icon: '💨', desc: 'Flash, pressure ring & fast-clearing smoke', duration: 2600, defaultQuick: true },
    { id: 'lightning', label: 'Lightning', icon: '⚡', desc: 'Forked bolt, double flash & thunderclap', duration: 1500, defaultQuick: true },
    { id: 'pulse-red', label: 'Red Alert', icon: '🚨', desc: 'Crimson impact pulse & klaxon thud', duration: 1800, defaultQuick: false },
    { id: 'arcane', label: 'Arcane Surge', icon: '✨', desc: 'Radiant energy rings, motes & chime whoosh', duration: 2000, defaultQuick: false },
  ];
  const MAP_FX_BY_ID = new Map(MAP_FX_LIBRARY.map((fx) => [fx.id, fx]));

  function defaultMapFxConfig() {
    return {
      intensity: 1,
      durationScale: 1,
      soundEnabled: true,
      broadcastEnabled: true,
      volume: 0.7,
      quickIds: MAP_FX_LIBRARY.filter((fx) => fx.defaultQuick).map((fx) => fx.id),
      presets: [],
    };
  }
  function loadMapFxConfig() {
    const base = defaultMapFxConfig();
    try {
      const saved = JSON.parse(localStorage.getItem(MAP_FX_STORAGE_KEY) || 'null');
      if (!saved || typeof saved !== 'object') return base;
      const intensity = Number(saved.intensity);
      const durationScale = Number(saved.durationScale);
      const volume = Number(saved.volume);
      return {
        intensity: Number.isFinite(intensity) ? Math.max(0.4, Math.min(1.6, intensity)) : base.intensity,
        durationScale: Number.isFinite(durationScale) ? Math.max(0.5, Math.min(2, durationScale)) : base.durationScale,
        soundEnabled: saved.soundEnabled !== false,
        broadcastEnabled: saved.broadcastEnabled !== false,
        volume: Number.isFinite(volume) ? Math.max(0, Math.min(1, volume)) : base.volume,
        quickIds: Array.isArray(saved.quickIds) ? saved.quickIds.filter((id) => MAP_FX_BY_ID.has(id)) : base.quickIds,
        presets: Array.isArray(saved.presets)
          ? saved.presets.filter((p) => p && typeof p.name === 'string' && MAP_FX_BY_ID.has(p.type)).slice(0, 24)
          : [],
      };
    } catch {
      return base;
    }
  }
  let mapFxConfig = loadMapFxConfig();
  function saveMapFxConfig() {
    try { localStorage.setItem(MAP_FX_STORAGE_KEY, JSON.stringify(mapFxConfig)); } catch {}
  }

  let activeMapFx = null;
  let mapFxRafId = 0;
  let lastPlayedFxId = '';
  let activeFxAudioNodes = [];
  const reducedMotionQuery = typeof window.matchMedia === 'function' ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;

  function markFxSeen(id) {
    if (id) lastPlayedFxId = String(id);
  }
  function stopFxAudio() {
    activeFxAudioNodes.forEach((node) => {
      try { node.stop?.(); } catch {}
      try { node.disconnect?.(); } catch {}
    });
    activeFxAudioNodes = [];
  }
  function trackFxNode(node) {
    activeFxAudioNodes.push(node);
    return node;
  }
  function playMapFxSound(type, intensity = 1, durationScale = 1) {
    if (!mapFxConfig.soundEnabled) return;
    const ac = getAudioCtx();
    if (!ac) return;
    stopFxAudio();
    const vol = Math.max(0, Math.min(1, Number(mapFxConfig.volume ?? 0.7))) * Math.min(1.15, Math.max(0.55, intensity));
    if (vol <= 0.005) return;
    const now = ac.currentTime;
    const master = trackFxNode(ac.createGain());
    master.gain.setValueAtTime(Math.min(0.95, vol * 0.72), now);
    master.connect(ac.destination);

    if (type === 'earthquake') {
      const dur = 2.1 * durationScale;
      const noise = trackFxNode(ac.createBufferSource());
      noise.buffer = createNoiseBuffer(ac, Math.ceil(dur) + 1);
      const lp = trackFxNode(ac.createBiquadFilter());
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(95, now);
      lp.frequency.exponentialRampToValueAtTime(160, now + dur * 0.25);
      lp.frequency.exponentialRampToValueAtTime(65, now + dur);
      const nGain = trackFxNode(ac.createGain());
      nGain.gain.setValueAtTime(0.01, now);
      nGain.gain.linearRampToValueAtTime(0.85, now + 0.18);
      nGain.gain.setValueAtTime(0.75, now + dur * 0.55);
      nGain.gain.exponentialRampToValueAtTime(0.001, now + dur);
      noise.connect(lp); lp.connect(nGain); nGain.connect(master);
      noise.start(now); noise.stop(now + dur + 0.05);

      const sub = trackFxNode(ac.createOscillator());
      sub.type = 'sine';
      sub.frequency.setValueAtTime(52, now);
      sub.frequency.linearRampToValueAtTime(38, now + dur);
      const sGain = trackFxNode(ac.createGain());
      sGain.gain.setValueAtTime(0.01, now);
      sGain.gain.linearRampToValueAtTime(0.5, now + 0.14);
      sGain.gain.exponentialRampToValueAtTime(0.001, now + dur);
      sub.connect(sGain); sGain.connect(master);
      sub.start(now); sub.stop(now + dur + 0.05);
    } else if (type === 'explosion-fire' || type === 'explosion-smoke') {
      const isSmoke = type === 'explosion-smoke';
      const dur = (isSmoke ? 1.8 : 1.55) * durationScale;
      const noise = trackFxNode(ac.createBufferSource());
      noise.buffer = createNoiseBuffer(ac, Math.ceil(dur) + 1);
      const filter = trackFxNode(ac.createBiquadFilter());
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(isSmoke ? 900 : 1800, now);
      filter.frequency.exponentialRampToValueAtTime(isSmoke ? 180 : 120, now + dur);
      const nGain = trackFxNode(ac.createGain());
      nGain.gain.setValueAtTime(0.95, now);
      nGain.gain.exponentialRampToValueAtTime(0.001, now + dur);
      noise.connect(filter); filter.connect(nGain); nGain.connect(master);
      noise.start(now); noise.stop(now + dur + 0.05);

      const boom = trackFxNode(ac.createOscillator());
      boom.type = 'triangle';
      boom.frequency.setValueAtTime(110, now);
      boom.frequency.exponentialRampToValueAtTime(28, now + 0.45 * durationScale);
      const bGain = trackFxNode(ac.createGain());
      bGain.gain.setValueAtTime(0.85, now);
      bGain.gain.exponentialRampToValueAtTime(0.001, now + 0.52 * durationScale);
      boom.connect(bGain); bGain.connect(master);
      boom.start(now); boom.stop(now + 0.58 * durationScale);

      if (isSmoke) {
        const hiss = trackFxNode(ac.createBufferSource());
        hiss.buffer = createNoiseBuffer(ac, Math.ceil(dur) + 1);
        const hp = trackFxNode(ac.createBiquadFilter());
        hp.type = 'bandpass';
        hp.frequency.setValueAtTime(2200, now + 0.08);
        hp.Q.value = 0.8;
        const hGain = trackFxNode(ac.createGain());
        hGain.gain.setValueAtTime(0.001, now);
        hGain.gain.linearRampToValueAtTime(0.28, now + 0.14);
        hGain.gain.exponentialRampToValueAtTime(0.001, now + dur);
        hiss.connect(hp); hp.connect(hGain); hGain.connect(master);
        hiss.start(now); hiss.stop(now + dur + 0.05);
      }
    } else if (type === 'lightning') {
      const dur = 1.45 * durationScale;
      const crack = trackFxNode(ac.createBufferSource());
      crack.buffer = createNoiseBuffer(ac, 1);
      const hp = trackFxNode(ac.createBiquadFilter());
      hp.type = 'highpass';
      hp.frequency.setValueAtTime(1400, now);
      const cGain = trackFxNode(ac.createGain());
      cGain.gain.setValueAtTime(0.9, now);
      cGain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
      crack.connect(hp); hp.connect(cGain); cGain.connect(master);
      crack.start(now); crack.stop(now + 0.22);

      const thunder = trackFxNode(ac.createBufferSource());
      thunder.buffer = createNoiseBuffer(ac, Math.ceil(dur) + 1);
      const lp = trackFxNode(ac.createBiquadFilter());
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(420, now + 0.06);
      lp.frequency.exponentialRampToValueAtTime(85, now + dur);
      const tGain = trackFxNode(ac.createGain());
      tGain.gain.setValueAtTime(0.01, now);
      tGain.gain.linearRampToValueAtTime(0.75, now + 0.12);
      tGain.gain.exponentialRampToValueAtTime(0.001, now + dur);
      thunder.connect(lp); lp.connect(tGain); tGain.connect(master);
      thunder.start(now); thunder.stop(now + dur + 0.05);
    } else if (type === 'pulse-red') {
      const dur = 1.2 * durationScale;
      [0, 0.42 * durationScale].forEach((offset) => {
        const osc = trackFxNode(ac.createOscillator());
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(290, now + offset);
        osc.frequency.exponentialRampToValueAtTime(195, now + offset + 0.28 * durationScale);
        const lp = trackFxNode(ac.createBiquadFilter());
        lp.type = 'lowpass'; lp.frequency.value = 900;
        const g = trackFxNode(ac.createGain());
        g.gain.setValueAtTime(0.001, now + offset);
        g.gain.linearRampToValueAtTime(0.32, now + offset + 0.03);
        g.gain.exponentialRampToValueAtTime(0.001, now + offset + 0.34 * durationScale);
        osc.connect(lp); lp.connect(g); g.connect(master);
        osc.start(now + offset); osc.stop(now + offset + 0.38 * durationScale);
      });
    } else if (type === 'arcane') {
      const dur = 1.5 * durationScale;
      [392, 523.25, 659.25].forEach((freq, i) => {
        const osc = trackFxNode(ac.createOscillator());
        osc.type = i === 0 ? 'sine' : 'triangle';
        osc.frequency.setValueAtTime(freq * 0.9, now);
        osc.frequency.exponentialRampToValueAtTime(freq * 1.15, now + dur);
        const g = trackFxNode(ac.createGain());
        g.gain.setValueAtTime(0.001, now);
        g.gain.linearRampToValueAtTime(0.18 / (i * 0.5 + 1), now + 0.14);
        g.gain.exponentialRampToValueAtTime(0.001, now + dur);
        osc.connect(g); g.connect(master);
        osc.start(now); osc.stop(now + dur + 0.05);
      });
    }
  }

  function buildMapFxParticles(type, intensity) {
    const list = [];
    const scale = Math.max(0.55, Math.min(1.5, intensity));
    if (type === 'earthquake') {
      const count = Math.round(70 * scale);
      for (let i = 0; i < count; i++) {
        list.push({
          x: Math.random() * W,
          y: Math.random() * H * 0.85,
          vx: (Math.random() - 0.5) * 90,
          vy: 120 + Math.random() * 240,
          r: 2 + Math.random() * 5,
          alpha: 0.35 + Math.random() * 0.45,
          hue: Math.random() < 0.45 ? '180,155,120' : '115,105,95',
        });
      }
    } else if (type === 'explosion-fire') {
      const count = Math.round(48 * scale);
      for (let i = 0; i < count; i++) {
        const angle = Math.random() * Math.PI * 2;
        const speed = 140 + Math.random() * 640 * scale;
        list.push({
          kind: i < count * 0.42 ? 'fireball' : 'ember',
          x: W / 2 + (Math.random() - 0.5) * 160,
          y: H / 2 + (Math.random() - 0.5) * 120,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed,
          r: i < count * 0.42 ? (55 + Math.random() * 125) * scale : (3 + Math.random() * 7),
          alpha: 0.65 + Math.random() * 0.3,
          delay: Math.random() * 0.1,
        });
      }
    } else if (type === 'explosion-smoke') {
      const count = Math.round(34 * scale);
      for (let i = 0; i < count; i++) {
        const angle = Math.random() * Math.PI * 2;
        const speed = 80 + Math.random() * 440 * scale;
        list.push({
          x: W / 2 + (Math.random() - 0.5) * 140,
          y: H / 2 + (Math.random() - 0.5) * 110,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed - 35,
          r: (110 + Math.random() * 170) * scale,
          grow: 95 + Math.random() * 90,
          alpha: 0.55 + Math.random() * 0.25,
          shade: Math.round(185 + Math.random() * 55),
        });
      }
    } else if (type === 'lightning') {
      const makeBolt = (startX) => {
        const pts = [{ x: startX, y: 0 }];
        let cx = startX, cy = 0;
        const segs = 12;
        for (let i = 1; i <= segs; i++) {
          cx += (Math.random() - 0.5) * 170;
          cy = (i / segs) * H;
          pts.push({ x: cx, y: cy });
        }
        return pts;
      };
      list.push(makeBolt(W * (0.28 + Math.random() * 0.44)));
      if (Math.random() > 0.3) list.push(makeBolt(W * (0.2 + Math.random() * 0.6)));
    } else if (type === 'arcane') {
      const count = Math.round(52 * scale);
      for (let i = 0; i < count; i++) {
        const angle = Math.random() * Math.PI * 2;
        const speed = 110 + Math.random() * 520;
        list.push({
          x: W / 2,
          y: H / 2,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed,
          r: 3 + Math.random() * 7,
          color: Math.random() < 0.5 ? '192,132,252' : '56,189,248',
        });
      }
    }
    return list;
  }

  function syncMapFxActiveUI() {
    const isActive = Boolean(activeMapFx);
    const stopBtn = $('mapFxStopBtn');
    if (stopBtn) stopBtn.hidden = !isActive;
    document.querySelectorAll('.map-fx-button').forEach((btn) => {
      btn.classList.toggle('is-active', isActive && btn.dataset.fx === activeMapFx?.type);
    });
  }

  function clearMapFxVisuals() {
    if (stage) stage.style.transform = '';
    if (mapFxFlash) { mapFxFlash.style.opacity = '0'; mapFxFlash.style.background = 'transparent'; }
    if (mapFxCtx) mapFxCtx.clearRect(0, 0, W, H);
  }

  function stopMapFx() {
    if (mapFxRafId) { cancelAnimationFrame(mapFxRafId); mapFxRafId = 0; }
    activeMapFx = null;
    stopFxAudio();
    clearMapFxVisuals();
    syncMapFxActiveUI();
  }

  function stepMapFx(now) {
    if (!activeMapFx) { mapFxRafId = 0; return; }
    const fx = activeMapFx;
    const elapsed = Math.max(0, now - fx.startedAt);
    const t = Math.min(1, elapsed / fx.duration);
    const reduce = Boolean(reducedMotionQuery?.matches);
    const intensity = fx.intensity;
    let dx = 0, dy = 0, rot = 0;
    let flashAlpha = 0, flashColor = '255,255,255';

    if (mapFxCtx) mapFxCtx.clearRect(0, 0, W, H);

    if (fx.type === 'earthquake') {
      const env = t < 0.14 ? (t / 0.14) : Math.pow(1 - (t - 0.14) / 0.86, 1.15);
      const amp = (reduce ? 2 : 18) * intensity * env;
      dx = (Math.sin(now * 0.061) + Math.sin(now * 0.137) * 0.5) * amp;
      dy = (Math.cos(now * 0.073) + Math.sin(now * 0.113) * 0.5) * amp * 0.8;
      rot = reduce ? 0 : Math.sin(now * 0.043) * 0.7 * intensity * env;
      if (mapFxCtx) {
        mapFxCtx.save();
        for (const p of fx.particles) {
          const px = p.x + p.vx * (elapsed / 1000);
          const py = p.y + p.vy * (elapsed / 1000);
          const a = p.alpha * env;
          mapFxCtx.fillStyle = `rgba(${p.hue},${a.toFixed(3)})`;
          mapFxCtx.beginPath();
          mapFxCtx.arc(px, py % H, p.r, 0, Math.PI * 2);
          mapFxCtx.fill();
        }
        mapFxCtx.restore();
      }
    } else if (fx.type === 'explosion-fire') {
      flashColor = t < 0.16 ? '255,248,220' : '255,140,40';
      flashAlpha = t < 0.08 ? 0.9 * (t / 0.08) : Math.max(0, 0.9 * Math.pow(1 - (t - 0.08) / 0.42, 1.8));
      if (mapFxCtx) {
        const ringR = Math.pow(t, 0.55) * Math.hypot(W, H) * 0.65;
        const ringA = Math.max(0, (1 - t) * 0.75);
        mapFxCtx.save();
        mapFxCtx.strokeStyle = `rgba(255,214,120,${ringA.toFixed(3)})`;
        mapFxCtx.lineWidth = Math.max(2, 26 * (1 - t));
        mapFxCtx.beginPath(); mapFxCtx.arc(W / 2, H / 2, ringR, 0, Math.PI * 2); mapFxCtx.stroke();
        const sec = elapsed / 1000;
        for (const p of fx.particles) {
          const pt = Math.max(0, sec - p.delay);
          if (pt <= 0) continue;
          const life = Math.min(1, pt / (fx.duration / 1000));
          const px = p.x + p.vx * pt * (1 - life * 0.35);
          const py = p.y + p.vy * pt * (1 - life * 0.35);
          if (p.kind === 'fireball') {
            const r = p.r * (0.45 + life * 1.15);
            const a = Math.max(0, p.alpha * (1 - Math.pow(life, 1.35)));
            const grad = mapFxCtx.createRadialGradient(px, py, 0, px, py, r);
            grad.addColorStop(0, `rgba(255,250,205,${a.toFixed(3)})`);
            grad.addColorStop(0.35, `rgba(251,146,60,${(a * 0.85).toFixed(3)})`);
            grad.addColorStop(0.75, `rgba(185,28,28,${(a * 0.45).toFixed(3)})`);
            grad.addColorStop(1, 'rgba(60,20,10,0)');
            mapFxCtx.fillStyle = grad;
            mapFxCtx.beginPath(); mapFxCtx.arc(px, py, r, 0, Math.PI * 2); mapFxCtx.fill();
          } else {
            const a = Math.max(0, p.alpha * (1 - life));
            mapFxCtx.fillStyle = `rgba(254,215,102,${a.toFixed(3)})`;
            mapFxCtx.beginPath(); mapFxCtx.arc(px, py, p.r, 0, Math.PI * 2); mapFxCtx.fill();
          }
        }
        mapFxCtx.restore();
      }
    } else if (fx.type === 'explosion-smoke') {
      flashColor = '248,250,252';
      flashAlpha = t < 0.06 ? 0.92 * (t / 0.06) : Math.max(0, 0.92 * Math.pow(1 - (t - 0.06) / 0.22, 1.7));
      if (mapFxCtx) {
        const ringR = Math.pow(t, 0.5) * Math.hypot(W, H) * 0.62;
        const ringA = Math.max(0, (1 - t * 1.4) * 0.65);
        mapFxCtx.save();
        if (ringA > 0) {
          mapFxCtx.strokeStyle = `rgba(226,232,240,${ringA.toFixed(3)})`;
          mapFxCtx.lineWidth = Math.max(2, 20 * (1 - t));
          mapFxCtx.beginPath(); mapFxCtx.arc(W / 2, H / 2, ringR, 0, Math.PI * 2); mapFxCtx.stroke();
        }
        const sec = elapsed / 1000;
        const clearEnv = t < 0.12 ? (t / 0.12) : Math.pow(1 - (t - 0.12) / 0.88, 1.25);
        for (const p of fx.particles) {
          const px = p.x + p.vx * sec * (1 - t * 0.45);
          const py = p.y + p.vy * sec * (1 - t * 0.45);
          const r = p.r + p.grow * t;
          const a = Math.max(0, p.alpha * clearEnv);
          const grad = mapFxCtx.createRadialGradient(px, py, 0, px, py, r);
          grad.addColorStop(0, `rgba(${p.shade},${p.shade},${p.shade},${a.toFixed(3)})`);
          grad.addColorStop(0.55, `rgba(${p.shade - 30},${p.shade - 26},${p.shade - 22},${(a * 0.55).toFixed(3)})`);
          grad.addColorStop(1, 'rgba(120,126,134,0)');
          mapFxCtx.fillStyle = grad;
          mapFxCtx.beginPath(); mapFxCtx.arc(px, py, r, 0, Math.PI * 2); mapFxCtx.fill();
        }
        mapFxCtx.restore();
      }
    } else if (fx.type === 'lightning') {
      flashColor = '219,234,254';
      const pulse1 = t < 0.1 ? 0.92 * (1 - t / 0.1) : 0;
      const pulse2 = t > 0.16 && t < 0.34 ? 0.72 * (1 - (t - 0.16) / 0.18) : 0;
      flashAlpha = Math.max(pulse1, pulse2);
      if (mapFxCtx && (pulse1 > 0.08 || pulse2 > 0.08)) {
        const boltA = Math.min(1, Math.max(pulse1, pulse2) * 1.2);
        mapFxCtx.save();
        for (const pts of fx.particles) {
          mapFxCtx.strokeStyle = `rgba(96,165,250,${(boltA * 0.65).toFixed(3)})`;
          mapFxCtx.lineWidth = 18;
          mapFxCtx.lineJoin = 'round';
          mapFxCtx.beginPath();
          pts.forEach((pt, idx) => idx ? mapFxCtx.lineTo(pt.x, pt.y) : mapFxCtx.moveTo(pt.x, pt.y));
          mapFxCtx.stroke();
          mapFxCtx.strokeStyle = `rgba(255,255,255,${boltA.toFixed(3)})`;
          mapFxCtx.lineWidth = 5;
          mapFxCtx.stroke();
        }
        mapFxCtx.restore();
      }
    } else if (fx.type === 'pulse-red') {
      const wave = Math.max(0, Math.sin(t * Math.PI * 2) * (1 - t * 0.35));
      flashColor = '220,38,38';
      flashAlpha = Math.min(0.65, wave * 0.55 * intensity);
      if (mapFxCtx) {
        mapFxCtx.save();
        const r = t * Math.hypot(W, H) * 0.62;
        mapFxCtx.strokeStyle = `rgba(248,113,113,${((1 - t) * 0.85).toFixed(3)})`;
        mapFxCtx.lineWidth = 16 * (1 - t * 0.5);
        mapFxCtx.beginPath(); mapFxCtx.arc(W / 2, H / 2, r, 0, Math.PI * 2); mapFxCtx.stroke();
        mapFxCtx.restore();
      }
    } else if (fx.type === 'arcane') {
      flashColor = '192,132,252';
      flashAlpha = t < 0.14 ? 0.55 * (t / 0.14) : Math.max(0, 0.55 * Math.pow(1 - (t - 0.14) / 0.6, 1.5));
      if (mapFxCtx) {
        mapFxCtx.save();
        [0, 0.12].forEach((offset) => {
          const lt = Math.max(0, Math.min(1, (t - offset) / (1 - offset)));
          if (lt <= 0) return;
          const r = lt * Math.hypot(W, H) * 0.55;
          mapFxCtx.strokeStyle = offset === 0 ? `rgba(192,132,252,${((1 - lt) * 0.85).toFixed(3)})` : `rgba(56,189,248,${((1 - lt) * 0.75).toFixed(3)})`;
          mapFxCtx.lineWidth = Math.max(2, 14 * (1 - lt));
          mapFxCtx.beginPath(); mapFxCtx.arc(W / 2, H / 2, r, 0, Math.PI * 2); mapFxCtx.stroke();
        });
        const sec = elapsed / 1000;
        for (const p of fx.particles) {
          const px = p.x + p.vx * sec;
          const py = p.y + p.vy * sec;
          const a = Math.max(0, 1 - t);
          mapFxCtx.fillStyle = `rgba(${p.color},${a.toFixed(3)})`;
          mapFxCtx.beginPath(); mapFxCtx.arc(px, py, p.r, 0, Math.PI * 2); mapFxCtx.fill();
        }
        mapFxCtx.restore();
      }
    }

    if (stage) {
      stage.style.transform = (Math.abs(dx) > 0.05 || Math.abs(dy) > 0.05 || Math.abs(rot) > 0.01)
        ? `translate3d(${dx.toFixed(2)}px, ${dy.toFixed(2)}px, 0) rotate(${rot.toFixed(2)}deg)`
        : '';
    }
    if (mapFxFlash) {
      mapFxFlash.style.opacity = flashAlpha > 0.01 ? flashAlpha.toFixed(3) : '0';
      mapFxFlash.style.background = `rgba(${flashColor}, 1)`;
    }

    if (t >= 1) {
      stopMapFx();
      return;
    }
    mapFxRafId = requestAnimationFrame(stepMapFx);
  }

  function playMapFxLocal(fx) {
    const def = MAP_FX_BY_ID.get(fx?.type);
    if (!def) return;
    stopMapFx();
    const intensity = Number.isFinite(Number(fx.intensity)) ? Math.max(0.4, Math.min(1.6, Number(fx.intensity))) : 1;
    const durationScale = Number.isFinite(Number(fx.durationScale)) ? Math.max(0.5, Math.min(2, Number(fx.durationScale))) : 1;
    const duration = def.duration * durationScale;
    activeMapFx = {
      id: fx.id,
      type: def.id,
      intensity,
      durationScale,
      duration,
      startedAt: performance.now(),
      particles: buildMapFxParticles(def.id, intensity),
    };
    if (fx.sound !== false) playMapFxSound(def.id, intensity, durationScale);
    syncMapFxActiveUI();
    mapFxRafId = requestAnimationFrame(stepMapFx);
  }

  function maybePlaySyncedFx(fx) {
    if (!fx || !fx.id || !MAP_FX_BY_ID.has(fx.type)) return;
    if (fx.id === lastPlayedFxId) return;
    if (fx.at && Date.now() - Number(fx.at) > 15000) {
      lastPlayedFxId = fx.id;
      return;
    }
    lastPlayedFxId = fx.id;
    playMapFxLocal(fx);
  }

  function triggerMapFx(type, overrides = {}) {
    const def = MAP_FX_BY_ID.get(type);
    if (!def) return;
    const fx = {
      id: `fx-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      type: def.id,
      intensity: Number.isFinite(Number(overrides.intensity)) ? Number(overrides.intensity) : mapFxConfig.intensity,
      durationScale: Number.isFinite(Number(overrides.durationScale)) ? Number(overrides.durationScale) : mapFxConfig.durationScale,
      sound: overrides.sound !== undefined ? Boolean(overrides.sound) : mapFxConfig.soundEnabled,
      at: Date.now(),
    };
    markFxSeen(fx.id);
    playMapFxLocal(fx);
    const shouldBroadcast = !isDisplayMode && (overrides.broadcast !== undefined ? Boolean(overrides.broadcast) : mapFxConfig.broadcastEnabled);
    if (shouldBroadcast) {
      try { displayChannel?.postMessage({ type: 'map-fx', fx }); } catch {}
      const lan = hostGM()?.lan;
      if (lan?.me?.role === 'gm') {
        scene.lastFx = fx;
        saveImmediately();
      }
    }
    status(`Playing map FX: ${def.label}.`);
  }

  function renderMapFxQuickButtons() {
    const wrap = $('mapFxQuickButtons');
    if (!wrap) return;
    wrap.replaceChildren();
    const visible = (mapFxConfig.quickIds || []).map((id) => MAP_FX_BY_ID.get(id)).filter(Boolean);
    visible.forEach((def) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'tool-button map-fx-button';
      btn.dataset.fx = def.id;
      btn.title = def.desc;
      btn.textContent = `${def.icon} ${def.label}`;
      btn.addEventListener('click', () => triggerMapFx(def.id));
      wrap.appendChild(btn);
    });
    (mapFxConfig.presets || []).forEach((preset) => {
      const def = MAP_FX_BY_ID.get(preset.type);
      if (!def) return;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'tool-button map-fx-button';
      btn.dataset.fx = def.id;
      btn.title = `Preset: ${preset.name} (${def.label})`;
      btn.textContent = `${def.icon} ${preset.name}`;
      btn.addEventListener('click', () => triggerMapFx(def.id, {
        intensity: preset.intensity,
        durationScale: preset.durationScale,
        sound: preset.sound,
      }));
      wrap.appendChild(btn);
    });
    syncMapFxActiveUI();
  }

  function renderMapFxDialog() {
    if ($('mapFxIntensity')) $('mapFxIntensity').value = String(mapFxConfig.intensity);
    if ($('mapFxDuration')) $('mapFxDuration').value = String(mapFxConfig.durationScale);
    if ($('mapFxSoundEnabled')) $('mapFxSoundEnabled').checked = Boolean(mapFxConfig.soundEnabled);
    if ($('mapFxBroadcastEnabled')) $('mapFxBroadcastEnabled').checked = Boolean(mapFxConfig.broadcastEnabled);
    if ($('mapFxVolume')) $('mapFxVolume').value = String(Math.round((mapFxConfig.volume ?? 0.7) * 100));
    if ($('mapFxVolumeValue')) $('mapFxVolumeValue').value = `${Math.round((mapFxConfig.volume ?? 0.7) * 100)}%`;

    const presetType = $('mapFxPresetType');
    if (presetType && !presetType.options.length) {
      MAP_FX_LIBRARY.forEach((def) => presetType.appendChild(new Option(`${def.icon} ${def.label}`, def.id)));
    }

    const libList = $('mapFxLibraryList');
    if (libList) {
      libList.replaceChildren();
      MAP_FX_LIBRARY.forEach((def) => {
        const row = document.createElement('div');
        row.className = 'map-fx-row';
        const info = document.createElement('div');
        info.className = 'map-fx-row-info';
        const title = document.createElement('strong');
        title.textContent = `${def.icon} ${def.label}`;
        const desc = document.createElement('small');
        desc.textContent = def.desc;
        info.append(title, desc);

        const acts = document.createElement('div');
        acts.className = 'map-fx-row-actions';
        const pinLabel = document.createElement('label');
        pinLabel.className = 'map-fx-check';
        pinLabel.title = 'Show in Atmosphere toolbar';
        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.checked = mapFxConfig.quickIds.includes(def.id);
        cb.addEventListener('change', () => {
          const set = new Set(mapFxConfig.quickIds);
          if (cb.checked) set.add(def.id); else set.delete(def.id);
          mapFxConfig.quickIds = MAP_FX_LIBRARY.map((d) => d.id).filter((id) => set.has(id));
          saveMapFxConfig();
          renderMapFxQuickButtons();
        });
        const pinText = document.createElement('span');
        pinText.textContent = 'Bar';
        pinLabel.append(cb, pinText);

        const playBtn = document.createElement('button');
        playBtn.type = 'button';
        playBtn.className = 'tool-button';
        playBtn.textContent = 'Play';
        playBtn.addEventListener('click', () => triggerMapFx(def.id));
        acts.append(pinLabel, playBtn);
        row.append(info, acts);
        libList.appendChild(row);
      });
    }

    const presetList = $('mapFxPresetList');
    if (presetList) {
      presetList.replaceChildren();
      if (!mapFxConfig.presets.length) {
        const empty = document.createElement('p');
        empty.className = 'map-fx-empty';
        empty.textContent = 'No custom presets yet. Save current intensity, duration, and sound settings as a named button.';
        presetList.appendChild(empty);
      } else {
        mapFxConfig.presets.forEach((preset, idx) => {
          const def = MAP_FX_BY_ID.get(preset.type);
          const row = document.createElement('div');
          row.className = 'map-fx-row';
          const info = document.createElement('div');
          info.className = 'map-fx-row-info';
          const title = document.createElement('strong');
          title.textContent = `${def?.icon || '✨'} ${preset.name}`;
          const meta = document.createElement('small');
          meta.textContent = `${def?.label || preset.type} · ${Math.round((preset.intensity || 1) * 100)}% · ${preset.durationScale || 1}× · ${preset.sound === false ? 'Muted' : 'Sound'}`;
          info.append(title, meta);

          const acts = document.createElement('div');
          acts.className = 'map-fx-row-actions';
          const playBtn = document.createElement('button');
          playBtn.type = 'button';
          playBtn.className = 'tool-button';
          playBtn.textContent = 'Play';
          playBtn.addEventListener('click', () => triggerMapFx(preset.type, {
            intensity: preset.intensity,
            durationScale: preset.durationScale,
            sound: preset.sound,
          }));
          const delBtn = document.createElement('button');
          delBtn.type = 'button';
          delBtn.className = 'tool-button danger-action';
          delBtn.textContent = 'Remove';
          delBtn.addEventListener('click', () => {
            mapFxConfig.presets.splice(idx, 1);
            saveMapFxConfig();
            renderMapFxQuickButtons();
            renderMapFxDialog();
          });
          acts.append(playBtn, delBtn);
          row.append(info, acts);
          presetList.appendChild(row);
        });
      }
    }
  }

  function bindMapFxControls() {
    renderMapFxQuickButtons();
    const dialog = $('mapFxDialog');
    $('mapFxForm')?.addEventListener('submit', (e) => e.preventDefault());
    $('mapFxStopBtn')?.addEventListener('click', stopMapFx);
    $('mapFxDialogStopBtn')?.addEventListener('click', stopMapFx);
    $('manageMapFxBtn')?.addEventListener('click', () => {
      renderMapFxDialog();
      dialog?.showModal?.();
    });
    $('closeMapFxDialog')?.addEventListener('click', () => dialog?.close?.());
    $('doneMapFxDialog')?.addEventListener('click', () => dialog?.close?.());
    $('mapFxIntensity')?.addEventListener('change', (e) => {
      mapFxConfig.intensity = Number(e.target.value) || 1;
      saveMapFxConfig();
    });
    $('mapFxDuration')?.addEventListener('change', (e) => {
      mapFxConfig.durationScale = Number(e.target.value) || 1;
      saveMapFxConfig();
    });
    $('mapFxSoundEnabled')?.addEventListener('change', (e) => {
      mapFxConfig.soundEnabled = Boolean(e.target.checked);
      saveMapFxConfig();
    });
    $('mapFxBroadcastEnabled')?.addEventListener('change', (e) => {
      mapFxConfig.broadcastEnabled = Boolean(e.target.checked);
      saveMapFxConfig();
    });
    $('mapFxVolume')?.addEventListener('input', (e) => {
      const pct = Number(e.target.value);
      mapFxConfig.volume = Math.max(0, Math.min(1, pct / 100));
      if ($('mapFxVolumeValue')) $('mapFxVolumeValue').value = `${pct}%`;
    });
    $('mapFxVolume')?.addEventListener('change', saveMapFxConfig);
    $('addMapFxPresetBtn')?.addEventListener('click', () => {
      const nameInput = $('mapFxPresetName');
      const name = String(nameInput?.value || '').trim().slice(0, 32);
      const type = $('mapFxPresetType')?.value || 'explosion-fire';
      if (!name) { nameInput?.focus(); return; }
      mapFxConfig.presets.push({
        id: `fxp-${Date.now()}`,
        name,
        type,
        intensity: mapFxConfig.intensity,
        durationScale: mapFxConfig.durationScale,
        sound: mapFxConfig.soundEnabled,
      });
      if (nameInput) nameInput.value = '';
      saveMapFxConfig();
      renderMapFxQuickButtons();
      renderMapFxDialog();
    });
  }
  bindMapFxControls();

  function status(message) { $('mapStatus').textContent = message; }
  function hashSceneString(str) {
    let hash = 0x811c9dc5;
    for (let i = 0; i < str.length; i++) {
      hash ^= str.charCodeAt(i);
      hash = Math.imul(hash, 0x01000193);
    }
    return (hash >>> 0).toString(16).padStart(8, '0');
  }
  function sceneFileHash() {
    const { zoom, lastFx, lastTrail, savedFileHash, ...rest } = scene;
    return hashSceneString(JSON.stringify(rest));
  }
  function isSceneFileWritable() {
    const isPlayer = hostGM()?.lan?.me?.role === 'player';
    const connection = sceneDataApi()?.getStatus?.() || {};
    return !isPlayer && Boolean(connection.connected) && !connection.readOnly;
  }
  function isSceneFileDirty() {
    if (!isSceneFileWritable()) return false;
    const hasFile = Boolean(loadedScenePath);
    return !(hasFile && Boolean(scene.savedFileHash) && sceneFileHash() === scene.savedFileHash);
  }
  function hasMeaningfulSceneContent() {
    return Boolean(
      scene.background ||
      (scene.markers && scene.markers.length) ||
      (scene.strokes && scene.strokes.length) ||
      (scene.fogStrokes && scene.fogStrokes.length) ||
      loadedScenePath ||
      $('sceneName')?.value?.trim()
    );
  }
  // Hide the dirty status badge when the map is closed or has no meaningful content.
  function updateSceneFileDirtyStatus() {
    const badge = $('sceneFileStatus');
    const saveBtn = $('saveScene');
    if (!isSceneFileWritable() || !hasMeaningfulSceneContent()) {
      if (badge) badge.hidden = true;
      if (saveBtn) delete saveBtn.dataset.dirty;
      return;
    }
    const hasFile = Boolean(loadedScenePath);
    const isClean = !isSceneFileDirty();
    if (badge) {
      badge.hidden = false;
      badge.disabled = isClean;
      badge.dataset.state = isClean ? 'saved' : 'unsaved';
      badge.textContent = isClean ? 'File: saved' : 'File: unsaved';
      badge.title = isClean
        ? `Current map matches ${loadedScenePath}`
        : hasFile
          ? `Changes since last save to ${loadedScenePath} — click to save`
          : 'Not saved to a file in data/maps/ yet — click to save';
    }
    if (saveBtn) {
      if (isClean) delete saveBtn.dataset.dirty;
      else saveBtn.dataset.dirty = 'true';
    }
  }
  function hostGM() {
    try {
      const host = window.parent !== window ? window.parent : window.opener;
      return host?.GM || null;
    } catch { return null; }
  }
  try {
    const host = window.parent !== window ? window.parent : window.opener;
    host?.addEventListener?.('gm-lan-reconnected', () => {
      status('Connection restored. Syncing the shared map…');
    });
  } catch {}
  function updateEmptyHint() {
    $('emptyHint').hidden = Boolean(scene.background || scene.markers.length || scene.strokes.length || scene.fogStrokes?.length || currentStroke || currentFogStroke || mode === 'place-pin' || mode === 'ping');
  }
  function database() {
    if (db) return Promise.resolve(db);
    return new Promise((resolve, reject) => {
      if (!window.indexedDB) return reject(new Error('IndexedDB unavailable'));
      const request = indexedDB.open(DB_NAME, 1);
      request.onupgradeneeded = () => request.result.createObjectStore(STORE);
      request.onsuccess = () => { db = request.result; resolve(db); };
      request.onerror = () => reject(request.error || new Error('Could not open local map storage'));
    });
  }
  async function waitForLanUser() {
    if (hostGM()?.lan?.me) return true;
    try {
      const response = await fetch('/api/status', { cache: 'no-store' });
      if (!response.ok) return false;
      const status = await response.json();
      if (!Object.prototype.hasOwnProperty.call(status, 'configured')) return false;
    } catch { return false; }
    return new Promise((resolve) => {
      const timer = window.setInterval(() => {
        if (!hostGM()?.lan?.me) return;
        window.clearInterval(timer);
        resolve(true);
      }, 250);
    });
  }
  async function loadScene() {
    let lan = hostGM()?.lan;
    if (!lan?.me && await waitForLanUser()) lan = hostGM()?.lan;
    if (lan?.me) {
      updateMapPingButtonVisibility();
      let seedSharedMap = false;
      try {
        const result = await lan.api('/api/map');
        const pingResult = await lan.api('/api/map-pings');
        mapPings = Array.isArray(pingResult.pings) ? pingResult.pings : [];
        seenRemotePingIds.clear();
        mapPings.forEach((p) => { if (p?.id) seenRemotePingIds.add(p.id); });
        const stored = result.scene;
        if (stored && Object.keys(stored).length) scene = normalizeSceneState(stored);
        else if (lan.me.role === 'gm') {
          const databaseHandle = await database();
          const localScene = await new Promise((resolve, reject) => {
            const request = databaseHandle.transaction(STORE, 'readonly').objectStore(STORE).get('active');
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
          });
          if (localScene && typeof localScene === 'object') {
            scene = normalizeSceneState(localScene);
            seedSharedMap = true;
          }
        }
      } catch (error) { status(`Could not load shared map: ${error.message || error}`); }
      loadingMap = true; resetHistory(); setZoom(scene.zoom || 0.7, false); loadingMap = false; fitMarkersToGrid(); syncSceneUI(); render(); $('gridVisible').checked = scene.gridVisible !== false; renderObjectPalette(); updateEmptyHint(); syncSceneDataControls(); refreshSavedScenes(); refreshTokenStatuses();
      if (scene.lastFx?.id) markFxSeen(scene.lastFx.id);
      if (lan.me.role === 'player') {
        document.body.classList.add('lan-player');
        setMode('select');
        const savedScenesRow = document.querySelector('.map-scene-storage-row');
        if (savedScenesRow) { savedScenesRow.hidden = true; savedScenesRow.style.display = 'none'; }
        document.querySelectorAll('.map-control-panel button, .map-control-panel input, .map-control-panel select, .map-subtabs button').forEach((control) => { control.disabled = true; });
        document.querySelectorAll('.map-control-panel').forEach((panel) => { if (!panel.querySelector('#zoomIn') && !['drawControlsPanel', 'templatesControlsPanel'].includes(panel.id)) panel.hidden = true; });
        $('templatesControlsPanel').hidden = false;
        $('zoomIn').disabled = false; $('zoomOut').disabled = false; $('zoomRange').disabled = false; $('fitMap').disabled = false;
        $('mapControlsTab').disabled = false;
        $('drawControlsTab').disabled = false;
        $('templatesControlsTab').disabled = false;
        $('tokensControlsTab').hidden = true;
        $('fogControlsTab').hidden = true;
        $('atmosphereControlsTab').disabled = false;
        if ($('ambientAudioToggle')) $('ambientAudioToggle').disabled = false;
        if ($('atmosphereVolume')) $('atmosphereVolume').disabled = false;
        document.querySelectorAll('.soundboard-group [data-sfx]').forEach((control) => { control.disabled = false; });
        updateMapPingButtonVisibility();
        $('undoButton').disabled = true; $('redoButton').disabled = true; $('clearAll').disabled = true;
        document.querySelectorAll('#templatesControlsPanel button').forEach((control) => { control.disabled = false; });
        document.querySelectorAll('#drawControlsPanel [data-mode="draw"], #drawControlsPanel [data-mode="erase"], #drawControlsPanel #inkColor, #drawControlsPanel #inkWidth, #drawControlsPanel #clearDrawing').forEach((control) => { control.disabled = false; });
        status('Players can draw, move tokens, use blast templates, and show a named pointer. The GM controls fog and other map changes.');
      }
      if (seedSharedMap) {
        try {
          await lan.api('/api/map', { method: 'PUT', body: JSON.stringify({ scene }) });
        } catch (error) { status(`Could not publish the existing map: ${error.message || error}`); }
      }
      if (lan?.me) window.setInterval(async () => {
        if (pointer || currentStroke || currentFogStroke) return;
        try {
          if (mapSavePending) {
            await saveImmediately();
            if (mapSavePending) return;
          }
          const latest = await lan.api('/api/map');
          const compareScene = latest.scene ? { ...latest.scene, zoom: scene.zoom } : null;
          if (latest.scene && Object.keys(latest.scene).length && JSON.stringify(compareScene) !== serializeScene()) {
            loadingMap = true;
            scene = normalizeSceneState(latest.scene, { zoom: scene.zoom });
            resetHistory(); setZoom(scene.zoom || 0.7, false); loadingMap = false; syncSceneUI(); if (ambientPlaying && activeAmbientTrack !== scene.atmosphere.audio) startAmbientBed(scene.atmosphere.audio); render(); updateEmptyHint(); refreshTokenStatuses();
            if (scene.lastFx) maybePlaySyncedFx(scene.lastFx);
            if (scene.lastTrail) maybeShowSyncedTrail(scene.lastTrail);
          }
          lanSyncTick++;
          if (lanSyncTick % 2 === 0) refreshTokenStatuses();
        } catch {}
      }, 1800);
      if (lan?.me) window.setInterval(async () => {
        if (mapPingActive && mapPingLastPoint && Date.now() - mapPingLastSentAt > 500) flushMapPingUpdate(mapPingLastPoint);
        try {
          const result = await lan.api('/api/map-pings');
          let nextPings = Array.isArray(result.pings) ? result.pings : [];
          const nextRemoteIds = new Set();
          nextPings.forEach((p) => {
            if (!p?.id) return;
            nextRemoteIds.add(p.id);
            if (p.id !== mapPingId && p.id !== mapPingPreviewId && !seenRemotePingIds.has(p.id)) {
              spawnPingRipple({ x: Number(p.x), y: Number(p.y) }, p.role || 'player', p.name || 'Player', false);
            }
          });
          seenRemotePingIds.forEach((id) => { if (!nextRemoteIds.has(id)) seenRemotePingIds.delete(id); });
          nextRemoteIds.forEach((id) => seenRemotePingIds.add(id));
          const localPreview = mapPingActive ? mapPings.find((ping) => ping.id === mapPingPreviewId) : null;
          if (localPreview) {
            if (mapPingId) nextPings = nextPings.filter((ping) => ping.id !== mapPingId);
            nextPings.push(localPreview);
          }
          if (JSON.stringify(nextPings) !== JSON.stringify(mapPings)) { mapPings = nextPings; render(); }
        } catch {}
      }, 200);
      return;
    }
    let hasStoredState = false;
    try {
      const databaseHandle = await database();
      const stored = await new Promise((resolve, reject) => {
        const request = databaseHandle.transaction(STORE, 'readonly').objectStore(STORE).get('active');
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      if (stored && typeof stored === 'object') {
        hasStoredState = true;
        scene = normalizeSceneState(stored);
      }
    } catch (error) {
      try {
        const saved = JSON.parse(localStorage.getItem('gm-local-map-fallback-v1') || '{}');
        if (saved && Object.keys(saved).length) hasStoredState = true;
        scene = normalizeSceneState(saved);
      } catch {}
      status('Map storage is using a browser fallback.');
    }
    scene = normalizeSceneState(scene);
    resetHistory();
    setZoom(scene.zoom || 0.7, false); fitMarkersToGrid(); syncSceneUI(); render(); $('gridVisible').checked = scene.gridVisible !== false; renderObjectPalette(); updateEmptyHint(); refreshTokenStatuses();
    updateMapPingButtonVisibility();
    syncSceneDataControls(); refreshSavedScenes();
  }
  function serializeScene() { return JSON.stringify(scene); }
  function cloneSceneForHistory() {
    const copy = {
      ...scene,
      grid: { ...(scene.grid || {}) }, scale: { ...(scene.scale || {}) },
      backgroundColor: normalizeTokenColor(scene.backgroundColor, '#ffffff'),
      atmosphere: normalizeAtmosphere(scene.atmosphere),
      objectIcons: (scene.objectIcons || []).map((item) => ({ ...item })),
      markers: (scene.markers || []).map((marker) => ({ ...marker })),
      strokes: (scene.strokes || []).map((stroke) => ({ ...stroke, points: (stroke.points || []).map((point) => ({ ...point })) })),
      fogStrokes: (scene.fogStrokes || []).map((stroke) => stroke.kind === 'rect' ? { ...stroke } : { ...stroke, points: (stroke.points || []).map((point) => ({ ...point })) }),
    };
    delete copy.lastFx;
    delete copy.lastTrail;
    return copy;
  }
  function updateHistoryButtons() {
    const isPlayer = hostGM()?.lan?.me?.role === 'player';
    $('undoButton').disabled = isPlayer || undoStack.length === 0;
    $('redoButton').disabled = isPlayer || redoStack.length === 0;
  }
  function resetHistory() {
    undoStack.length = 0; redoStack.length = 0; lastHistorySnapshot = cloneSceneForHistory(); updateHistoryButtons();
  }
  function captureHistoryState() {
    const current = cloneSceneForHistory();
    if (lastHistorySnapshot === null) { lastHistorySnapshot = current; return; }
    if (serializeScene() === JSON.stringify(lastHistorySnapshot)) return;
    undoStack.push(lastHistorySnapshot);
    if (undoStack.length > HISTORY_LIMIT) undoStack.shift();
    redoStack.length = 0; lastHistorySnapshot = current; updateHistoryButtons();
  }
  function saveSoon() {
    clearTimeout(saveTimer);
    if (loadingMap || isDisplayMode) return;
    broadcastDisplayMapState(false);
    const lan = hostGM()?.lan;
    updateSceneFileDirtyStatus();
    if (lan?.me) {
      mapSavePending = true;
      saveTimer = setTimeout(async () => {
        try { await lan.api('/api/map', { method: 'PUT', body: JSON.stringify({ scene }) }); mapSavePending = false;}
        catch (error) { mapSavePending = error instanceof TypeError; if (lan.me.role === 'gm') status(`Map save failed: ${error.message || error}`); }
      }, 180);
      return;
    }
    saveTimer = setTimeout(async () => {
      captureHistoryState();
      const snapshot = JSON.parse(JSON.stringify(scene));
      try {
        const databaseHandle = await database();
        await new Promise((resolve, reject) => {
          const tx = databaseHandle.transaction(STORE, 'readwrite');
          tx.objectStore(STORE).put(snapshot, 'active');
          tx.oncomplete = resolve; tx.onerror = () => reject(tx.error); tx.onabort = () => reject(tx.error);
        });
      } catch (error) {
        try {
          const backup = { ...snapshot };
          if (backup.background && backup.background.length > 1800000) backup.background = '';
          localStorage.setItem('gm-local-map-fallback-v1', JSON.stringify(backup));
        } catch {status('Could not save. Try a smaller background image.'); }
      }
    }, 240);
  }
  async function saveImmediately() {
    clearTimeout(saveTimer);
    if (loadingMap || isDisplayMode) return;
    updateSceneFileDirtyStatus();
    broadcastDisplayMapState(true);
    const lan = hostGM()?.lan;
    if (!lan?.me) { saveSoon(); return; }
    mapSavePending = true;
    try {
      await lan.api('/api/map', { method: 'PUT', body: JSON.stringify({ scene }) });
      mapSavePending = false;
    } catch (error) {
      mapSavePending = error instanceof TypeError;
      if (lan.me.role === 'gm') status(`Map save failed: ${error.message || error}`);
    }
  }
  function restoreHistorySnapshot(saved) {
    scene = normalizeSceneState(saved);
    delete scene.lastTrail;
    clearMovementTrail(true);
    selectedId = null; currentStroke = null; currentFogStroke = null; rulerMeasure = null; pendingPin = null;
    $('gridVisible').checked = scene.gridVisible !== false;
    if ($('movementTrailVisible')) $('movementTrailVisible').checked = scene.movementTrailEnabled !== false;
    fitMarkersToGrid(); syncSceneUI(); setMode('select'); setZoom(scene.zoom, false); renderObjectPalette(); updateEmptyHint(); updateDeleteButton(); render();
    lastHistorySnapshot = cloneSceneForHistory(); updateHistoryButtons(); saveSoon();
  }
  function undoScene() {
    clearTimeout(saveTimer); captureHistoryState();
    if (!undoStack.length) return;
    const previous = undoStack.pop(); redoStack.push(cloneSceneForHistory());
    restoreHistorySnapshot(previous); updateHistoryButtons();
  }
  function redoScene() {
    clearTimeout(saveTimer); captureHistoryState();
    if (!redoStack.length) return;
    const next = redoStack.pop(); undoStack.push(cloneSceneForHistory());
    restoreHistorySnapshot(next); updateHistoryButtons();
  }
  function imgFor(source) {
    if (!source) return null;
    if (loadedImages.has(source)) return loadedImages.get(source);
    const image = new Image();
    loadedImages.set(source, image);
    image.onload = () => render();
    image.onerror = () => { loadedImages.delete(source); status('An image could not be loaded. Try choosing it again.'); };
    image.src = source;
    return image;
  }
  function syncBackgroundColorControl() {
    const input = $('backgroundColor');
    if (input) input.value = normalizeTokenColor(scene.backgroundColor, '#ffffff');
  }
  function syncLoadedSceneMeta() {
    loadedScenePath = String(scene.scenePath || '');
    loadedSceneName = String(scene.sceneName || '');
    const nameInput = $('sceneName');
    if (nameInput && document.activeElement !== nameInput) nameInput.value = loadedSceneName;
  }
  function syncSceneUI() {
    applyAtmosphereUI();
    syncBackgroundColorControl();
    syncLoadedSceneMeta();
    updateSceneFileDirtyStatus();
  }
  function drawBackground() {
    const bgColor = normalizeTokenColor(scene.backgroundColor, '#ffffff');
    ctx.fillStyle = bgColor; ctx.fillRect(0, 0, W, H);
    if (!scene.background) return;
    const image = imgFor(scene.background);
    if (!image?.complete || !image.naturalWidth) return;
    const rotation = normalizeBackgroundRotation(scene.backgroundRotation);
    const swapped = rotation === 90 || rotation === 270;
    const effW = swapped ? image.naturalHeight : image.naturalWidth;
    const effH = swapped ? image.naturalWidth : image.naturalHeight;
    const ratio = Math.min(W / effW, H / effH);
    const drawW = image.naturalWidth * ratio, drawH = image.naturalHeight * ratio;
    const offsetX = Number(scene.backgroundOffsetX) || 0;
    const offsetY = Number(scene.backgroundOffsetY) || 0;
    const cx = W / 2 + offsetX;
    const cy = H / 2 + offsetY;
    if (rotation) {
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(rotation * Math.PI / 180);
      ctx.drawImage(image, -drawW / 2, -drawH / 2, drawW, drawH);
      ctx.restore();
    } else {
      ctx.drawImage(image, cx - drawW / 2, cy - drawH / 2, drawW, drawH);
    }
  }
  function drawGrid() {
    if (!scene.gridVisible) return;
    const grid = scene.grid || initial.grid, spacing = Math.max(8, Number(grid.spacing) || 60);
    const extent = Math.ceil(Math.hypot(W, H) * 1.5 / spacing);
    ctx.save(); ctx.translate(Number(grid.originX) || 0, Number(grid.originY) || 0); ctx.rotate(Number(grid.angle) || 0);
    ctx.strokeStyle = 'rgba(91, 101, 112, .36)'; ctx.lineWidth = 1.3; ctx.beginPath();
    for (let index = -extent; index <= extent; index++) {
      const offset = index * spacing;
      ctx.moveTo(offset, -extent * spacing); ctx.lineTo(offset, extent * spacing);
      ctx.moveTo(-extent * spacing, offset); ctx.lineTo(extent * spacing, offset);
    }
    ctx.stroke(); ctx.restore();
  }
  function drawStrokes() {
    const list = currentStroke ? [...scene.strokes, currentStroke] : scene.strokes;
    list.forEach((stroke) => {
      if (!stroke.points?.length) return;
      ctx.beginPath(); ctx.moveTo(stroke.points[0].x, stroke.points[0].y);
      stroke.points.slice(1).forEach((point) => ctx.lineTo(point.x, point.y));
      if (stroke.points.length === 1) { ctx.lineTo(stroke.points[0].x + .1, stroke.points[0].y + .1); }
      ctx.strokeStyle = stroke.color || '#f3cc66'; ctx.lineWidth = Number(stroke.width) || 5;
      ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.stroke();
    });
  }
  function drawFog() {
    const strokes = currentFogStroke ? [...(scene.fogStrokes || []), currentFogStroke] : (scene.fogStrokes || []);
    fogCtx.clearRect(0, 0, W, H);
    strokes.forEach((stroke) => {
      fogCtx.globalCompositeOperation = stroke.tool === 'erase' ? 'destination-out' : 'source-over';
      fogCtx.globalAlpha = stroke.tool === 'erase' ? 1 : Math.max(.2, Math.min(1, Number(stroke.opacity) || .9));
      fogCtx.fillStyle = '#101318';
      fogCtx.strokeStyle = '#101318';
      if (stroke.kind === 'rect') {
        fogCtx.fillRect(Number(stroke.x) || 0, Number(stroke.y) || 0, Number(stroke.w) || 0, Number(stroke.h) || 0);
        return;
      }
      if (stroke.kind === 'poly') {
        if (!stroke.points || stroke.points.length < 3) return;
        fogCtx.beginPath();
        fogCtx.moveTo(stroke.points[0].x, stroke.points[0].y);
        stroke.points.slice(1).forEach((point) => fogCtx.lineTo(point.x, point.y));
        fogCtx.closePath();
        fogCtx.fill();
        return;
      }
      if (!stroke.points?.length) return;
      fogCtx.beginPath(); fogCtx.moveTo(stroke.points[0].x, stroke.points[0].y);
      stroke.points.slice(1).forEach((point) => fogCtx.lineTo(point.x, point.y));
      if (stroke.points.length === 1) fogCtx.lineTo(stroke.points[0].x + .1, stroke.points[0].y + .1);
      fogCtx.lineWidth = Math.max(8, Number(stroke.width) || 84);
      fogCtx.lineCap = 'round'; fogCtx.lineJoin = 'round'; fogCtx.stroke();
    });
    fogCtx.globalCompositeOperation = 'source-over'; fogCtx.globalAlpha = 1;
    ctx.drawImage(fogCanvas, 0, 0);
    if (fogRectDraft) {
      const { start, end, tool } = fogRectDraft;
      const x = Math.min(start.x, end.x), y = Math.min(start.y, end.y);
      const w = Math.abs(end.x - start.x), h = Math.abs(end.y - start.y);
      ctx.save();
      ctx.fillStyle = tool === 'erase' ? 'rgba(96, 165, 250, 0.22)' : 'rgba(16, 19, 24, 0.42)';
      ctx.strokeStyle = tool === 'erase' ? '#60a5fa' : '#f59e0b';
      ctx.lineWidth = 2.5; ctx.setLineDash([8, 6]);
      ctx.fillRect(x, y, w, h); ctx.strokeRect(x, y, w, h);
      ctx.restore();
    }
    if (fogPolyDraft && fogPolyDraft.points.length) {
      const { points, hover, tool } = fogPolyDraft;
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(points[0].x, points[0].y);
      points.slice(1).forEach((p) => ctx.lineTo(p.x, p.y));
      if (hover) ctx.lineTo(hover.x, hover.y);
      if (points.length >= 2) {
        ctx.fillStyle = tool === 'erase' ? 'rgba(96, 165, 250, 0.18)' : 'rgba(16, 19, 24, 0.35)';
        ctx.fill();
      }
      ctx.strokeStyle = tool === 'erase' ? '#60a5fa' : '#f59e0b';
      ctx.lineWidth = 2.5; ctx.setLineDash([8, 6]);
      ctx.stroke(); ctx.setLineDash([]);
      points.forEach((p, idx) => {
        ctx.beginPath(); ctx.arc(p.x, p.y, idx === 0 ? 7 : 5, 0, Math.PI * 2);
        ctx.fillStyle = idx === 0 ? '#ffd36a' : '#fff'; ctx.fill();
        ctx.strokeStyle = '#101318'; ctx.lineWidth = 1.5; ctx.stroke();
      });
      ctx.restore();
    }
  }
  function applyMarkerShadow(blur = 10, offsetY = 4) {
    ctx.shadowColor = 'rgba(0, 0, 0, 0.52)';
    ctx.shadowBlur = blur;
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = offsetY;
  }
  function clearMarkerShadow() {
    ctx.shadowColor = 'transparent';
    ctx.shadowBlur = 0;
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = 0;
  }
  function drawToken(marker) {
    const size = marker.size || scene.grid.spacing, x = marker.x, y = marker.y;
    const tokenColor = marker.color || '#497fb9';
    const isSelected = isMarkerSelected(marker.id);
    const image = marker.image ? imgFor(marker.image) : null;
    const hasPortrait = Boolean(image?.complete && image.naturalWidth);
    const outerWidth = isSelected ? 4 : hasPortrait ? 3.5 : 2;
    const outerRadius = Math.max(2, size / 2 - outerWidth / 2);
    const clipRadius = Math.max(1, outerRadius - (isSelected && hasPortrait ? 4 : 1));
    ctx.save();
    applyMarkerShadow();
    ctx.fillStyle = tokenColor;
    ctx.beginPath(); ctx.arc(x, y, outerRadius, 0, Math.PI * 2); ctx.fill();
    clearMarkerShadow();
    ctx.save(); ctx.beginPath(); ctx.arc(x, y, clipRadius, 0, Math.PI * 2); ctx.clip();
    if (hasPortrait) {
      const portraitSize = clipRadius * 2;
      const ratio = Math.max(portraitSize / image.naturalWidth, portraitSize / image.naturalHeight);
      const width = image.naturalWidth * ratio, height = image.naturalHeight * ratio;
      ctx.drawImage(image, x - width / 2, y - height / 2, width, height);
    } else {
      const label = marker.name || '?';
      ctx.fillStyle = '#fff'; ctx.font = `700 ${Math.min(42, Math.max(12, size * .46))}px system-ui`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(label.trim().split(/\s+/).map((part) => part[0]).join('').slice(0, 2).toUpperCase(), x, y + 1);
    }
    ctx.restore();
    // Draw the token color ring so color changes remain visible on portrait tokens.
    if (isSelected) {
      if (hasPortrait) {
        ctx.strokeStyle = tokenColor; ctx.lineWidth = 3;
        ctx.beginPath(); ctx.arc(x, y, Math.max(1.5, outerRadius - 3), 0, Math.PI * 2); ctx.stroke();
      }
      ctx.strokeStyle = '#fff'; ctx.lineWidth = outerWidth;
    } else {
      ctx.strokeStyle = tokenColor; ctx.lineWidth = outerWidth;
    }
    ctx.beginPath(); ctx.arc(x, y, outerRadius, 0, Math.PI * 2); ctx.stroke();
    ctx.restore();

    // Status halo ring & corner icon badges mirrored from YAML statuses:
    const activeStatuses = getTokenStatuses(marker);
    if (activeStatuses.length) {
      const primary = statusStyleFor(activeStatuses[0].id);
      const pulseWave = primary.pulse ? (0.5 + 0.5 * Math.sin(performance.now() / 320)) : 0;
      const haloRadius = outerRadius + 4.5 + pulseWave * 3.5;
      ctx.save();
      ctx.strokeStyle = primary.color;
      ctx.lineWidth = primary.pulse ? 3.5 + pulseWave * 2 : 3.5;
      ctx.globalAlpha = primary.pulse ? 0.62 + pulseWave * 0.38 : 0.92;
      if (primary.dashed) ctx.setLineDash([7, 5]);
      ctx.beginPath(); ctx.arc(x, y, haloRadius, 0, Math.PI * 2); ctx.stroke();
      ctx.setLineDash([]);
      if (primary.pulse) {
        ctx.lineWidth = 2;
        ctx.globalAlpha = 0.25 + (1 - pulseWave) * 0.35;
        ctx.beginPath(); ctx.arc(x, y, haloRadius + 4 + pulseWave * 3, 0, Math.PI * 2); ctx.stroke();
      }
      ctx.restore();

      const badgeR = Math.max(10, Math.min(14, size * 0.2));
      const arcR = outerRadius + 2;
      const shown = activeStatuses.length > 3 ? activeStatuses.slice(0, 3) : activeStatuses;
      const extraCount = activeStatuses.length > 3 ? activeStatuses.length - 3 : 0;
      const slots = extraCount > 0 ? [...shown, { id: '__more__', count: extraCount }] : shown;
      const startAngle = -Math.PI * 0.42;
      const angleStep = 0.52;
      slots.forEach((entry, idx) => {
        const angle = startAngle + idx * angleStep;
        const bx = x + Math.cos(angle) * arcR;
        const by = y + Math.sin(angle) * arcR;
        const isMore = entry.id === '__more__';
        const st = isMore ? { color: '#94a3b8', icon: `+${entry.count}` } : statusStyleFor(entry.id);
        ctx.save();
        ctx.fillStyle = '#0f172ae8';
        ctx.strokeStyle = st.color;
        ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(bx, by, badgeR, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
        ctx.fillStyle = '#fff';
        ctx.font = isMore
          ? `700 ${Math.round(badgeR * 0.95)}px system-ui`
          : `${Math.round(badgeR * 1.15)}px "Apple Color Emoji","Segoe UI Emoji",system-ui`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(st.icon, bx, by + 0.5);
        ctx.restore();
      });
    }

    drawLabel(marker, x, y + size / 2 + 7);
  }
  function drawLabel(marker, x, y) {
    const label = String(marker.name || '').slice(0, 32); if (!label) return;
    ctx.save(); ctx.font = '600 20px system-ui'; ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    const width = ctx.measureText(label).width + 14;
    ctx.fillStyle = '#101216d9'; ctx.beginPath(); ctx.roundRect(x - width / 2, y, width, 28, 6); ctx.fill();
    ctx.fillStyle = '#fff'; ctx.fillText(label, x, y + 4); ctx.restore();
  }
  function markerDimensions(marker) {
    const base = marker.size || scene.grid.spacing;
    if (marker.kind === 'shape' || marker.kind === 'object') {
      const w = Number.isFinite(Number(marker.width)) && Number(marker.width) > 0 ? Number(marker.width) : base;
      const h = Number.isFinite(Number(marker.height)) && Number(marker.height) > 0 ? Number(marker.height) : base;
      return { w, h };
    }
    return { w: base, h: base };
  }
  function markerOpacity(marker) {
    const raw = Number(marker?.opacity);
    return Number.isFinite(raw) ? Math.max(0, Math.min(1, raw)) : 1;
  }
  function drawShape(marker) {
    const { w, h } = markerDimensions(marker), x = marker.x, y = marker.y;
    const opacity = markerOpacity(marker);
    ctx.save(); ctx.fillStyle = marker.color || '#e3bd5b'; ctx.strokeStyle = selectedId === marker.id ? '#fff' : '#17191d'; ctx.lineWidth = selectedId === marker.id ? 4 : 2;
    const fitW = Math.max(2, w - ctx.lineWidth);
    const fitH = Math.max(2, h - ctx.lineWidth);
    ctx.beginPath();
    if (marker.shape === 'circle') ctx.ellipse(x, y, fitW / 2, fitH / 2, 0, 0, Math.PI * 2);
    else if (marker.shape === 'triangle') { ctx.moveTo(x, y - fitH / 2); ctx.lineTo(x + fitW / 2, y + fitH / 2); ctx.lineTo(x - fitW / 2, y + fitH / 2); ctx.closePath(); }
    else if (marker.shape === 'star') { for (let index = 0; index < 10; index++) { const angle = -Math.PI / 2 + index * Math.PI / 5; const rx = index % 2 ? fitW * .22 : fitW * .48; const ry = index % 2 ? fitH * .22 : fitH * .48; const px = x + Math.cos(angle) * rx, py = y + Math.sin(angle) * ry; if (!index) ctx.moveTo(px, py); else ctx.lineTo(px, py); } ctx.closePath(); }
    else ctx.rect(x - fitW / 2, y - fitH / 2, fitW, fitH);
    ctx.globalAlpha = opacity;
    applyMarkerShadow();
    ctx.fill();
    clearMarkerShadow();
    ctx.globalAlpha = selectedId === marker.id ? Math.max(0.75, opacity) : opacity;
    ctx.stroke(); ctx.restore();
    if (marker.showLabel && marker.name) drawLabel(marker, x, y + h / 2 + 6);
  }
  function drawObject(marker) {
    const base = marker.size || scene.grid.spacing;
    const { w, h } = markerDimensions(marker);
    const opacity = markerOpacity(marker);
    const sx = w / Math.max(1, base), sy = h / Math.max(1, base);
    ctx.save();
    ctx.translate(marker.x, marker.y);
    ctx.scale(sx, sy);
    if (marker.color) { ctx.globalAlpha = .28 * opacity; ctx.fillStyle = marker.color; ctx.beginPath(); ctx.arc(0, 0, base * .46, 0, Math.PI * 2); ctx.fill(); }
    ctx.font = `${base}px "Apple Color Emoji","Segoe UI Emoji",system-ui`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    if (selectedId === marker.id) { ctx.globalAlpha = 1; ctx.beginPath(); ctx.arc(0, 0, base * .55, 0, Math.PI * 2); ctx.strokeStyle = '#fff'; ctx.lineWidth = 3 / Math.max(0.35, Math.min(sx, sy)); ctx.stroke(); }
    ctx.globalAlpha = opacity;
    applyMarkerShadow(8, 3);
    ctx.fillText(marker.icon || '•', 0, 0);
    clearMarkerShadow();
    ctx.restore();
    if (marker.showLabel && marker.name) drawLabel(marker, marker.x, marker.y + h / 2 + 6);
  }
  function drawPin(marker) {
    const size = marker.size || scene.grid.spacing;
    ctx.save(); ctx.translate(marker.x, marker.y);
    ctx.fillStyle = marker.color || '#d85b52'; ctx.strokeStyle = selectedId === marker.id ? '#fff' : '#45201d'; ctx.lineWidth = selectedId === marker.id ? 4 : 2;
    ctx.beginPath();
    ctx.arc(0, -size * .16, size * .34, Math.PI, 0);
    ctx.bezierCurveTo(size * .33, size * .12, size * .11, size * .38, 0, size * .52);
    ctx.bezierCurveTo(-size * .11, size * .38, -size * .33, size * .12, -size * .34, -size * .16);
    ctx.closePath();
    applyMarkerShadow();
    ctx.fill();
    clearMarkerShadow();
    ctx.stroke();
    ctx.beginPath(); ctx.arc(0, -size * .16, size * .105, 0, Math.PI * 2); ctx.fillStyle = '#fff'; ctx.fill();
    ctx.restore();
    drawLabel(marker, marker.x, marker.y + size * .52 + 5);
  }
  function drawTemplate(marker) {
    const cell = scene.grid.spacing, size = Math.max(2, Number(marker.inches) || 2);
    ctx.save(); ctx.translate(marker.x, marker.y); ctx.rotate(Number(marker.angle) || 0);
    ctx.fillStyle = 'rgba(255, 174, 72, .30)'; ctx.strokeStyle = selectedId === marker.id ? '#fff' : 'rgba(108, 58, 16, .92)'; ctx.lineWidth = selectedId === marker.id ? 4 : 2;
    ctx.beginPath();
    if (marker.templateType === 'cone') {
      const length = 9 * cell - ctx.lineWidth, halfWidth = 2 * cell - ctx.lineWidth / 2;
      ctx.moveTo(0, 0); ctx.lineTo(length, halfWidth); ctx.lineTo(length, -halfWidth); ctx.closePath();
    } else ctx.arc(0, 0, size * cell / 2 - ctx.lineWidth / 2, 0, Math.PI * 2);
    ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#24180d'; ctx.font = '600 16px system-ui'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    if (marker.templateType === 'cone') ctx.fillText(marker.name || 'Cone', 4.5 * cell, 0);
    else ctx.fillText(marker.name || 'Blast', 0, 0);
    ctx.restore();
  }
  function fitMarkersToGrid() {
    const cellSize = Math.max(8, Number(scene.grid?.spacing) || 60);
    scene.markers.forEach((marker) => {
      if (marker.kind !== 'template' && !marker.userSized) {
        marker.size = cellSize;
        delete marker.width;
        delete marker.height;
      }
    });
  }
  function isPlayerFacingView() {
    return isDisplayMode || hostGM()?.lan?.me?.role === 'player';
  }
  function isMarkerHiddenFromView(marker) {
    return Boolean(marker?.hidden && isPlayerFacingView());
  }
  function drawHiddenBadge(marker) {
    const { w, h } = markerDimensions(marker);
    const bx = marker.x - w / 2 + 6;
    const by = marker.y - h / 2 + 6;
    ctx.save();
    ctx.strokeStyle = 'rgba(248, 250, 252, 0.78)';
    ctx.lineWidth = 2;
    ctx.setLineDash([6, 4]);
    ctx.beginPath(); ctx.arc(marker.x, marker.y, Math.max(w, h) / 2 + 3, 0, Math.PI * 2); ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = '#0f172ae8';
    ctx.strokeStyle = '#94a3b8';
    ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.arc(bx, by, 12, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    ctx.font = '13px "Apple Color Emoji","Segoe UI Emoji",system-ui';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('🙈', bx, by + 0.5);
    ctx.restore();
  }
  function drawMarkers() {
    scene.markers.forEach((marker) => {
      if (isMarkerHiddenFromView(marker)) return;
      const showGmHidden = Boolean(marker.hidden && !isPlayerFacingView());
      if (showGmHidden) { ctx.save(); ctx.globalAlpha = 0.45; }
      if (marker.kind === 'template') drawTemplate(marker);
      else if (marker.kind === 'token') drawToken(marker);
      else if (marker.kind === 'shape') drawShape(marker);
      else if (marker.kind === 'pin') drawPin(marker);
      else drawObject(marker);
      if (showGmHidden) { ctx.restore(); drawHiddenBadge(marker); }
      if (selectedIds.size <= 1 && selectedId === marker.id && marker.kind !== 'template') drawResizeHandle(marker);
    });
  }
  function drawResizeHandle(marker) {
    const { w, h } = markerDimensions(marker), rightX = marker.x + w / 2, bottomY = marker.y + h / 2;
    ctx.save(); ctx.fillStyle = '#fff'; ctx.strokeStyle = '#222'; ctx.lineWidth = 2;
    ctx.fillRect(rightX - 7, bottomY - 7, 14, 14); ctx.strokeRect(rightX - 7, bottomY - 7, 14, 14);
    if (marker.kind === 'shape' || marker.kind === 'object') {
      ctx.fillRect(rightX - 5, marker.y - 9, 10, 18); ctx.strokeRect(rightX - 5, marker.y - 9, 10, 18);
      ctx.fillRect(marker.x - 9, bottomY - 5, 18, 10); ctx.strokeRect(marker.x - 9, bottomY - 5, 18, 10);
    }
    ctx.restore();
  }
  function drawMarqueeSelect() {
    if (!marqueeSelectDraft) return;
    const { start, end } = marqueeSelectDraft;
    const x = Math.min(start.x, end.x), y = Math.min(start.y, end.y);
    const w = Math.abs(end.x - start.x), h = Math.abs(end.y - start.y);
    ctx.save();
    ctx.fillStyle = 'rgba(96, 165, 250, 0.14)';
    ctx.strokeStyle = window.GMThemeColors?.readVar('--accent-solid', '#60a5fa') || '#60a5fa';
    ctx.lineWidth = 2;
    ctx.setLineDash([6, 4]);
    ctx.fillRect(x, y, w, h);
    ctx.strokeRect(x, y, w, h);
    ctx.restore();
  }
  function render() {
    ctx.clearRect(0, 0, W, H); drawBackground(); drawGrid(); drawStrokes(); drawMarkers(); drawFog(); drawMapPings(); drawMovementTrail(); drawRuler(); drawMarqueeSelect();
    if (calibration?.points?.length === 1) { const point = calibration.points[0]; ctx.save(); ctx.fillStyle = '#ffedac'; ctx.beginPath(); ctx.arc(point.x, point.y, 10, 0, Math.PI * 2); ctx.fill(); ctx.restore(); }
  }
  function drawMapPings() {
    const now = Date.now();
    pingRipples = pingRipples.filter((r) => Number(r.rippleUntil) > now);
    pingRipples.forEach((ripple) => {
      const color = ripple.role === 'gm'
        ? (window.GMThemeColors?.readVar('--gm-highlight', '#ffd36a') || '#ffd36a')
        : (window.GMThemeColors?.readVar('--accent-solid', '#62b5ff') || '#62b5ff');
      const dur = Math.max(1, Number(ripple.rippleDuration) || 1050);
      const rippleAge = Math.max(0, now - Number(ripple.rippleStartedAt || (ripple.rippleUntil - dur)));
      const t = Math.min(1, rippleAge / dur);
      ctx.save();
      [0, 0.22].forEach((delay) => {
        const lt = (t - delay) / (1 - delay);
        if (lt <= 0 || lt >= 1) return;
        ctx.globalAlpha = (1 - lt) * 0.9;
        ctx.strokeStyle = color;
        ctx.lineWidth = Math.max(1.5, 4.5 * (1 - lt));
        ctx.beginPath();
        ctx.arc(ripple.x, ripple.y, 10 + lt * 78, 0, Math.PI * 2);
        ctx.stroke();
      });
      ctx.restore();
    });
    const visible = mapPings.filter((ping) => Number(ping.expiresAt) > now);
    visible.forEach((ping, index) => {
      const color = ping.role === 'gm' ? '#ffd36a' : '#62b5ff';
      const age = Math.max(0, now - Number(ping.createdAt || now));
      const remaining = Math.max(0, Math.min(1, (Number(ping.expiresAt) - now) / 1800));
      const pulse = 13 + ((age % 900) / 900) * 14;
      const label = String(ping.name || 'Player').slice(0, 50);
      const labelX = Math.min(W - 12, Math.max(12, Number(ping.x) + 22));
      const labelY = Math.max(20, Number(ping.y) - 20 - (index % 3) * 22);
      ctx.save(); ctx.globalAlpha = Math.max(.35, remaining);
      ctx.beginPath(); ctx.arc(ping.x, ping.y, pulse, 0, Math.PI * 2); ctx.strokeStyle = color; ctx.lineWidth = 3; ctx.stroke();
      ctx.beginPath(); ctx.arc(ping.x, ping.y, 5, 0, Math.PI * 2); ctx.fillStyle = color; ctx.fill();
      ctx.font = '700 15px system-ui'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
      const textWidth = ctx.measureText(label).width;
      const boxWidth = textWidth + 16; const boxX = labelX + boxWidth > W - 8 ? labelX - boxWidth - 24 : labelX;
      ctx.fillStyle = '#111820ed'; ctx.beginPath(); ctx.roundRect(boxX, labelY - 12, boxWidth, 24, 6); ctx.fill();
      ctx.strokeStyle = color; ctx.lineWidth = 1.5; ctx.stroke();
      ctx.fillStyle = '#fff'; ctx.fillText(label, boxX + 8, labelY);
      ctx.restore();
    });
  }
  function renderLocalMapPing(point) {
    const lan = hostGM()?.lan;
    const localId = mapPingPreviewId;
    const now = Date.now();
    const existing = mapPings.find((ping) => ping.id === localId);
    const ping = {
      id: localId,
      x: point.x,
      y: point.y,
      name: lan?.me?.name || 'GM',
      role: lan?.me?.role || 'gm',
      createdAt: existing?.createdAt || now,
      expiresAt: now + 1800,
    };
    mapPings = mapPings.filter((p) => p.id !== localId && p.id !== mapPingId);
    mapPings.push(ping);
    ensureAnimationLoop();
    render();
    if (!isDisplayMode && !lan?.me) {
      try { displayChannel?.postMessage({ type: 'map-ping-update', ping }); } catch {}
    }
  }
  function flushMapPingUpdate(point) {
    const lan = hostGM()?.lan;
    if (!lan?.me || !mapPingActive) return;
    mapPingQueue = mapPingQueue.catch(() => {}).then(async () => {
      if (!mapPingActive) return;
      mapPingLastSentAt = Date.now();
      const result = await lan.api('/api/map-pings', { method: 'POST', body: JSON.stringify({ id: mapPingId || undefined, x: point.x, y: point.y }) });
      if (result.ping) {
        mapPingId = result.ping.id;
        mapPings = mapPingActive
          ? [...mapPings.filter((ping) => ping.id !== mapPingPreviewId && ping.id !== mapPingId), result.ping]
          : mapPings.filter((ping) => ping.id !== mapPingPreviewId && ping.id !== mapPingId);
        render();
      }
    }).catch((error) => { if (mapPingActive) status(`Map ping update failed: ${error.message || error}`); });
  }
  function spawnPingRipple(point, role = 'gm', name = 'GM', broadcast = true) {
    const now = Date.now();
    const duration = 1050;
    pingRipples = pingRipples.filter((r) => Number(r.rippleUntil) > now);
    pingRipples.push({
      id: `ripple-${now}-${Math.random().toString(36).slice(2, 7)}`,
      x: point.x,
      y: point.y,
      role,
      name,
      rippleStartedAt: now,
      rippleDuration: duration,
      rippleUntil: now + duration,
    });
    ensureAnimationLoop();
    render();
    if (broadcast && !isDisplayMode) {
      try { displayChannel?.postMessage({ type: 'map-ping-ripple', x: point.x, y: point.y, role, name }); } catch {}
    }
  }
  function startMapPing(point) {
    const lan = hostGM()?.lan;
    spawnPingRipple(point, lan?.me?.role || 'gm', lan?.me?.name || 'GM', true);
    mapPingActive = true; mapPingId = '';
    mapPingLastPoint = point;
    mapPingPreviewId = `local-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    renderLocalMapPing(point);
    if (lan?.me) flushMapPingUpdate(point);
  }
  function moveMapPing(point) {
    if (!mapPingActive) return;
    mapPingLastPoint = point;
    renderLocalMapPing(point);
    if (!hostGM()?.lan?.me) return;
    mapPingPendingPoint = point;
    if (mapPingTimer) return;
    mapPingTimer = window.setTimeout(() => {
      mapPingTimer = 0;
      const latestPoint = mapPingPendingPoint;
      mapPingPendingPoint = null;
      if (latestPoint) flushMapPingUpdate(latestPoint);
    }, 100);
  }
  function releaseMapPing() {
    if (!mapPingActive) return;
    mapPingActive = false;
    clearTimeout(mapPingTimer); mapPingTimer = 0; mapPingPendingPoint = null;
    mapPingLastPoint = null;
    const previewId = mapPingPreviewId;
    mapPings = mapPings.filter((ping) => ping.id !== previewId && ping.id !== mapPingId);
    render();
    const lan = hostGM()?.lan;
    if (!isDisplayMode && !lan?.me && previewId) {
      try { displayChannel?.postMessage({ type: 'map-ping-clear', id: previewId }); } catch {}
    }
    mapPingQueue = mapPingQueue.catch(() => {}).then(async () => {
      const id = mapPingId;
      mapPingId = ''; mapPingPreviewId = '';
      if (id && lan?.me) await lan.api(`/api/map-pings?id=${encodeURIComponent(id)}`, { method: 'DELETE' });
    }).catch(() => {});
  }
  function formatMeasure(value) { return Number(value.toFixed(1)).toString(); }
  function drawDistanceLine(start, end, { color = '#ffd36a', alpha = 1 } = {}) {
    const distance = Math.hypot(end.x - start.x, end.y - start.y);
    if (distance < 4) return;
    const inches = distance / Math.max(8, Number(scene.grid.spacing) || 60);
    const yards = inches * (Number(scene.scale?.yardsPerSquare) || 2);
    const label = `${formatMeasure(inches)} in · ${formatMeasure(yards)} yd`;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.setLineDash([10, 7]);
    ctx.beginPath(); ctx.moveTo(start.x, start.y); ctx.lineTo(end.x, end.y);
    ctx.strokeStyle = '#111820'; ctx.lineWidth = 8; ctx.stroke();
    ctx.strokeStyle = color; ctx.lineWidth = 4; ctx.stroke(); ctx.setLineDash([]);
    [start, end].forEach((point) => { ctx.beginPath(); ctx.arc(point.x, point.y, 7, 0, Math.PI * 2); ctx.fillStyle = color; ctx.fill(); ctx.strokeStyle = '#111820'; ctx.lineWidth = 2; ctx.stroke(); });
    const midX = (start.x + end.x) / 2, midY = (start.y + end.y) / 2;
    ctx.font = '700 18px system-ui'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    const labelWidth = ctx.measureText(label).width + 18;
    ctx.fillStyle = '#101216ed'; ctx.beginPath(); ctx.roundRect(midX - labelWidth / 2, midY - 30, labelWidth, 25, 6); ctx.fill();
    ctx.fillStyle = '#fff'; ctx.fillText(label, midX, midY - 17);
    ctx.restore();
  }
  function publishMovementTrail(trail) {
    if (isDisplayMode) return;
    try { displayChannel?.postMessage({ type: 'map-trail-update', trail: trail || null }); } catch {}
  }
  function clearMovementTrail(broadcast = false) {
    clearTimeout(movementTrailTimer);
    movementTrailTimer = 0;
    movementTrail = null;
    if (broadcast) publishMovementTrail(null);
  }
  function maybeShowSyncedTrail(trail) {
    if (!trail || !trail.id || !trail.start || !trail.end) return;
    if (scene.movementTrailEnabled === false) return;
    if (seenRemoteTrailIds.has(trail.id)) return;
    const now = Date.now();
    const expiresAt = Number(trail.expiresAt) || (now + 4000);
    if (expiresAt <= now) { seenRemoteTrailIds.add(trail.id); return; }
    seenRemoteTrailIds.add(trail.id);
    if (seenRemoteTrailIds.size > 100) {
      const oldest = seenRemoteTrailIds.values().next().value;
      seenRemoteTrailIds.delete(oldest);
    }
    clearTimeout(movementTrailTimer);
    movementTrail = { id: trail.id, start: { x: Number(trail.start.x) || 0, y: Number(trail.start.y) || 0 }, end: { x: Number(trail.end.x) || 0, y: Number(trail.end.y) || 0 }, expiresAt };
    movementTrailTimer = window.setTimeout(() => { movementTrail = null; render(); }, Math.max(50, expiresAt - now + 50));
    render();
  }
  function drawMovementTrail() {
    if (scene.movementTrailEnabled === false) { movementTrail = null; return; }
    if (!movementTrail) return;
    if (movementTrail.expiresAt && Date.now() > movementTrail.expiresAt) { movementTrail = null; return; }
    drawDistanceLine(movementTrail.start, movementTrail.end, { color: window.GMThemeColors?.readVar('--accent-solid', '#60a5fa') || '#60a5fa', alpha: 0.92 });
  }
  function drawRuler() {
    if (!rulerMeasure) return;
    drawDistanceLine(rulerMeasure.start, rulerMeasure.end, { color: window.GMThemeColors?.readVar('--gm-highlight', '#ffd36a') || '#ffd36a', alpha: 1 });
  }
  function canvasPoint(event) {
    const rect = canvas.getBoundingClientRect();
    return { x: Math.max(0, Math.min(W, (event.clientX - rect.left) * W / rect.width)), y: Math.max(0, Math.min(H, (event.clientY - rect.top) * H / rect.height)) };
  }
  function nearestMarker(point, tokensOnly = false) {
    for (let index = scene.markers.length - 1; index >= 0; index--) {
      const marker = scene.markers[index];
      if (isMarkerHiddenFromView(marker)) continue;
      if (tokensOnly && !['token', 'template'].includes(marker.kind)) continue;
      if (marker.kind === 'template') { if (templateContains(marker, point)) return marker; else continue; }
      if (marker.kind === 'shape' || marker.kind === 'object') {
        const { w, h } = markerDimensions(marker);
        if (Math.abs(point.x - marker.x) <= w * 0.55 && Math.abs(point.y - marker.y) <= h * 0.55) return marker;
        continue;
      }
      const radius = (marker.size || scene.grid.spacing) * .72;
      if (Math.hypot(marker.x - point.x, marker.y - point.y) <= radius + (marker.kind === 'token' ? 12 : 0)) return marker;
    }
    return null;
  }
  function templateContains(marker, point) {
    const dx = point.x - marker.x, dy = point.y - marker.y, angle = Number(marker.angle) || 0;
    const x = dx * Math.cos(angle) + dy * Math.sin(angle), y = -dx * Math.sin(angle) + dy * Math.cos(angle);
    if (marker.templateType === 'cone') {
      const length = 9 * scene.grid.spacing, halfWidth = 2 * scene.grid.spacing * Math.max(0, x / length);
      return x >= 0 && x <= length && Math.abs(y) <= halfWidth;
    }
    return Math.hypot(x, y) <= (Number(marker.inches) || 2) * scene.grid.spacing / 2;
  }
  function eraseAt(point) {
    const before = scene.strokes.length;
    scene.strokes = scene.strokes.filter((stroke) => !stroke.points.some((sample) => Math.hypot(sample.x - point.x, sample.y - point.y) < 28));
    if (before !== scene.strokes.length) { render(); saveSoon(); }
  }
  const touchPointers = new Map();
  let pinchStart = null, safariGestureZoom = null;
  workspace.addEventListener('wheel', (event) => {
    if (!event.ctrlKey && !event.metaKey) return;
    event.preventDefault();
    setZoom(scene.zoom * Math.exp(-event.deltaY * .008), true, event);
  }, { passive: false });
  workspace.addEventListener('gesturestart', (event) => {
    event.preventDefault(); safariGestureZoom = scene.zoom;
  }, { passive: false });
  workspace.addEventListener('gesturechange', (event) => {
    if (safariGestureZoom === null) return;
    event.preventDefault();
    const rect = workspace.getBoundingClientRect();
    const anchor = {
      clientX: Number.isFinite(event.clientX) ? event.clientX : rect.left + rect.width / 2,
      clientY: Number.isFinite(event.clientY) ? event.clientY : rect.top + rect.height / 2,
    };
    setZoom(safariGestureZoom * (Number(event.scale) || 1), true, anchor);
  }, { passive: false });
  workspace.addEventListener('gestureend', (event) => { event.preventDefault(); safariGestureZoom = null; }, { passive: false });
  canvas.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 && event.button !== 1) return;
    canvas.setPointerCapture(event.pointerId);
    if (event.pointerType === 'touch') {
      touchPointers.set(event.pointerId, { clientX: event.clientX, clientY: event.clientY });
      if (touchPointers.size >= 2) {
        if (pointer?.kind === 'marker' || pointer?.kind === 'resize') saveSoon();
        pointer = null; currentStroke = null; currentFogStroke = null; workspace.classList.remove('panning'); updateEmptyHint(); render();
        const [first, second] = [...touchPointers.values()];
        pinchStart = { distance: Math.max(1, Math.hypot(first.clientX - second.clientX, first.clientY - second.clientY)), zoom: scene.zoom };
        event.preventDefault(); return;
      }
    }
    const point = canvasPoint(event);
    if (mode === 'ping') { startMapPing(point); pointer = { kind: 'ping' }; event.preventDefault(); return; }
    if (calibration) {
      calibration.points.push(point); render();
      if (calibration.points.length === 2) finishCalibration();
      event.preventDefault(); return;
    }
    if (mode === 'pan' || event.button === 1) { pointer = { kind: 'pan', x: event.clientX, y: event.clientY, left: workspace.scrollLeft, top: workspace.scrollTop }; workspace.classList.add('panning'); event.preventDefault(); return; }
    if (mode === 'place-pin' && pendingPin) {
      const marker = { id: crypto.randomUUID?.() || `m-${Date.now()}-${Math.random()}`, x: point.x, y: point.y, size: scene.grid.spacing, kind: 'pin', ...pendingPin };
      scene.markers.push(marker); selectedId = marker.id; pendingPin = null;
      setMode('select'); updateEmptyHint(); render(); updateDeleteButton(); saveSoon();
      status(marker.linkPath ? 'Pin placed. Tap it to open its linked document; drag to move it.' : 'Pin placed. Drag to move it or double-click to rename it.');
      event.preventDefault(); return;
    }
    if (mode === 'ruler') {
      rulerMeasure = { start: point, end: point }; pointer = { kind: 'ruler' }; render(); event.preventDefault(); return;
    }
    if (mode === 'draw') { currentStroke = { color: $('inkColor').value, width: Number($('inkWidth').value), points: [point] }; updateEmptyHint(); canvas.setPointerCapture(event.pointerId); render(); return; }
    if (mode === 'erase') { eraseAt(point); pointer = { kind: 'erase' }; return; }
    if (mode === 'fog-paint' || mode === 'fog-erase') {
      currentFogStroke = { tool: mode === 'fog-erase' ? 'erase' : 'paint', width: Number($('fogWidth').value) || 84, opacity: (Number($('fogOpacity').value) || 100) / 100, points: [point] };
      updateEmptyHint(); canvas.setPointerCapture(event.pointerId); render(); event.preventDefault(); return;
    }
    if (mode === 'fog-rect') {
      const tool = $('fogShapeAction')?.value === 'erase' ? 'erase' : 'paint';
      fogRectDraft = { start: point, end: point, tool, opacity: (Number($('fogOpacity').value) || 100) / 100 };
      pointer = { kind: 'fog-rect' };
      render(); event.preventDefault(); return;
    }
    if (mode === 'fog-poly') {
      const tool = $('fogShapeAction')?.value === 'erase' ? 'erase' : 'paint';
      if (!fogPolyDraft) {
        fogPolyDraft = { points: [point], hover: point, tool, opacity: (Number($('fogOpacity').value) || 100) / 100 };
      } else {
        const first = fogPolyDraft.points[0];
        if (fogPolyDraft.points.length >= 3 && Math.hypot(point.x - first.x, point.y - first.y) <= 22) {
          finishFogPoly();
          event.preventDefault(); return;
        }
        fogPolyDraft.points.push(point);
        fogPolyDraft.hover = point;
      }
      render(); event.preventDefault(); return;
    }
    const selected = selectedIds.size <= 1 ? scene.markers.find((item) => item.id === selectedId) : null;
    if (selected && selected.kind !== 'template' && hostGM()?.lan?.me?.role !== 'player') {
      const { w, h } = markerDimensions(selected);
      const isStretchable = selected.kind === 'shape' || selected.kind === 'object';
      const rightX = selected.x + w / 2, bottomY = selected.y + h / 2;
      if (isStretchable && Math.hypot(point.x - rightX, point.y - selected.y) <= 16) {
        pointer = { kind: 'resize', axis: 'x', marker: selected, startW: w, startH: h, startSize: selected.size || scene.grid.spacing };
        event.preventDefault(); return;
      }
      if (isStretchable && Math.hypot(point.x - selected.x, point.y - bottomY) <= 16) {
        pointer = { kind: 'resize', axis: 'y', marker: selected, startW: w, startH: h, startSize: selected.size || scene.grid.spacing };
        event.preventDefault(); return;
      }
      if (Math.hypot(point.x - rightX, point.y - bottomY) <= 18) {
        pointer = { kind: 'resize', axis: 'both', marker: selected, startW: w, startH: h, startSize: selected.size || scene.grid.spacing, startDistance: Math.max(1, Math.hypot(rightX - selected.x, bottomY - selected.y)) };
        event.preventDefault(); return;
      }
    }
    const isPlayer = Boolean(hostGM()?.lan?.me && hostGM()?.lan?.me.role === 'player');
    const marker = nearestMarker(point, isPlayer);
    if (marker && selectedIds.size > 1 && selectedIds.has(marker.id)) {
      // Group drag: keep multi-selection intact and suppress the movement trail to avoid visual clutter.
      clearMovementTrail(true);
      const groupMarkers = scene.markers.filter((m) => selectedIds.has(m.id));
      pointer = {
        kind: 'marker-group',
        markers: groupMarkers,
        startX: point.x,
        startY: point.y,
        origins: groupMarkers.map((m) => ({ x: m.x, y: m.y })),
        didMove: false,
      };
      render(); updateDeleteButton(); return;
    }
    selectedIds.clear();
    selectedId = marker?.id || null;
    updateSelectedColorControl();
    if (marker) {
      clearTimeout(movementTrailTimer);
      if (marker.kind === 'token' && scene.movementTrailEnabled !== false) {
        movementTrail = { id: `trail-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, start: { x: marker.x, y: marker.y }, end: { x: marker.x, y: marker.y }, expiresAt: 0 };
      } else {
        clearMovementTrail(true);
      }
      pointer = { kind: 'marker', marker, dx: point.x - marker.x, dy: point.y - marker.y, startX: point.x, startY: point.y, didMove: false, longPressTimer: 0 };
      if (event.pointerType === 'touch' && mode === 'select' && hostGM()?.lan?.me?.role !== 'player') {
        const targetMarker = marker;
        pointer.longPressTimer = window.setTimeout(() => {
          if (!pointer || pointer.kind !== 'marker' || pointer.marker !== targetMarker || pointer.didMove) return;
          pointer.longPressTimer = 0;
          pointer.longPressed = true;
          try { navigator.vibrate?.(15); } catch {}
          pointer = null;
          openMarkerEditor(targetMarker);
        }, 550);
      }
    } else if (mode === 'select') {
      marqueeSelectDraft = { start: point, end: point };
      pointer = { kind: 'marquee-select', isPlayer };
    }
    render(); updateDeleteButton();
  });
  canvas.addEventListener('pointermove', (event) => {
    if (event.pointerType === 'touch' && touchPointers.has(event.pointerId)) touchPointers.set(event.pointerId, { clientX: event.clientX, clientY: event.clientY });
    if (pinchStart && touchPointers.size >= 2) {
      if (pointer?.longPressTimer) { clearTimeout(pointer.longPressTimer); pointer.longPressTimer = 0; }
      const [first, second] = [...touchPointers.values()], distance = Math.max(1, Math.hypot(first.clientX - second.clientX, first.clientY - second.clientY));
      const anchor = { clientX: (first.clientX + second.clientX) / 2, clientY: (first.clientY + second.clientY) / 2 };
      setZoom(pinchStart.zoom * distance / pinchStart.distance, true, anchor); return;
    }
    if (pointer?.kind === 'ping') { moveMapPing(canvasPoint(event)); return; }
    if (mode === 'fog-poly' && fogPolyDraft && !pointer) {
      fogPolyDraft.hover = canvasPoint(event); render(); return;
    }
    if (!pointer && !currentStroke && !currentFogStroke) return;
    const point = canvasPoint(event);
    if (pointer?.kind === 'fog-rect' && fogRectDraft) { fogRectDraft.end = point; render(); return; }
    if (pointer?.kind === 'marquee-select' && marqueeSelectDraft) { marqueeSelectDraft.end = point; render(); return; }
    if (pointer?.kind === 'pan') { workspace.scrollLeft = pointer.left - (event.clientX - pointer.x); workspace.scrollTop = pointer.top - (event.clientY - pointer.y); }
    else if (pointer?.kind === 'marker-group') {
      const dx = point.x - pointer.startX;
      const dy = point.y - pointer.startY;
      if (Math.hypot(dx, dy) > 6) pointer.didMove = true;
      pointer.markers.forEach((m, i) => {
        m.x = pointer.origins[i].x + dx;
        m.y = pointer.origins[i].y + dy;
      });
      render();
    }
    else if (pointer?.kind === 'marker') {
      if (Math.hypot(point.x - pointer.startX, point.y - pointer.startY) > 6) {
        pointer.didMove = true;
        if (pointer.longPressTimer) { clearTimeout(pointer.longPressTimer); pointer.longPressTimer = 0; }
      }
      pointer.marker.x = point.x - pointer.dx; pointer.marker.y = point.y - pointer.dy;
      if (pointer.marker.kind === 'token' && movementTrail && scene.movementTrailEnabled !== false) {
        movementTrail.end = { x: pointer.marker.x, y: pointer.marker.y };
        if (pointer.didMove) publishMovementTrail(movementTrail);
      }
      render();
    }
    else if (pointer?.kind === 'resize') {
      const maxDim = scene.grid.spacing * (pointer.marker.kind === 'shape' || pointer.marker.kind === 'object' ? 12 : 4);
      if (pointer.axis === 'x') {
        pointer.marker.width = Math.max(8, Math.min(maxDim, Math.abs(point.x - pointer.marker.x) * 2));
        if (!Number.isFinite(Number(pointer.marker.height))) pointer.marker.height = pointer.startH;
        pointer.marker.size = Math.max(pointer.marker.width, pointer.marker.height);
      } else if (pointer.axis === 'y') {
        pointer.marker.height = Math.max(8, Math.min(maxDim, Math.abs(point.y - pointer.marker.y) * 2));
        if (!Number.isFinite(Number(pointer.marker.width))) pointer.marker.width = pointer.startW;
        pointer.marker.size = Math.max(pointer.marker.width, pointer.marker.height);
      } else if (pointer.marker.kind === 'shape' || pointer.marker.kind === 'object') {
        const distance = Math.hypot(point.x - pointer.marker.x, point.y - pointer.marker.y);
        const factor = distance / pointer.startDistance;
        pointer.marker.width = Math.max(8, Math.min(maxDim, pointer.startW * factor));
        pointer.marker.height = Math.max(8, Math.min(maxDim, pointer.startH * factor));
        pointer.marker.size = Math.max(pointer.marker.width, pointer.marker.height);
      } else {
        const distance = Math.hypot(point.x - pointer.marker.x, point.y - pointer.marker.y);
        pointer.marker.size = Math.max(8, Math.min(maxDim, pointer.startSize * distance / pointer.startDistance));
      }
      pointer.marker.userSized = true;
      render();
    }
    else if (pointer?.kind === 'ruler') { rulerMeasure.end = point; render(); }
    else if (pointer?.kind === 'erase') eraseAt(point);
    else if (currentStroke) { currentStroke.points.push(point); render(); }
    else if (currentFogStroke) { currentFogStroke.points.push(point); render(); }
  });
  function stopPointer(event) {
    if (pointer?.longPressTimer) { clearTimeout(pointer.longPressTimer); pointer.longPressTimer = 0; }
    if (event?.pointerType === 'touch') {
      touchPointers.delete(event.pointerId);
      if (pinchStart) {
        if (touchPointers.size < 2) { pinchStart = null; pointer = null; currentStroke = null; currentFogStroke = null; workspace.classList.remove('panning'); updateEmptyHint(); }
        return;
      }
    }
    workspace.classList.remove('panning');
    if (currentStroke) { scene.strokes.push(currentStroke); currentStroke = null; updateEmptyHint(); saveSoon(); }
    if (currentFogStroke) { scene.fogStrokes ||= []; scene.fogStrokes.push(currentFogStroke); currentFogStroke = null; updateEmptyHint(); saveSoon(); }
    if (pointer?.kind === 'fog-rect' && fogRectDraft) {
      const { start, end, tool, opacity } = fogRectDraft;
      const x = Math.min(start.x, end.x), y = Math.min(start.y, end.y);
      const w = Math.abs(end.x - start.x), h = Math.abs(end.y - start.y);
      fogRectDraft = null;
      if (w >= 6 && h >= 6) {
        scene.fogStrokes ||= [];
        scene.fogStrokes.push({ kind: 'rect', tool, opacity, x, y, w, h });
        updateEmptyHint(); saveSoon();
      }
      render();
    }
    if (pointer?.kind === 'marquee-select' && marqueeSelectDraft) {
      const { start, end } = marqueeSelectDraft;
      const minX = Math.min(start.x, end.x), maxX = Math.max(start.x, end.x);
      const minY = Math.min(start.y, end.y), maxY = Math.max(start.y, end.y);
      const isPlayer = Boolean(pointer.isPlayer);
      marqueeSelectDraft = null;
      if (maxX - minX >= 6 || maxY - minY >= 6) {
        const matches = scene.markers.filter((m) =>
          m.kind === 'token'
          && (!isPlayer || !m.hidden)
          && m.x >= minX && m.x <= maxX
          && m.y >= minY && m.y <= maxY
        );
        if (matches.length === 1) {
          selectedId = matches[0].id;
          selectedIds.clear();
        } else if (matches.length > 1) {
          selectedId = null;
          selectedIds = new Set(matches.map((m) => m.id));
          status(`Selected ${matches.length} characters. Drag any selected character to move the group.`);
        }
      }
      pointer = null;
      updateSelectedColorControl();
      updateDeleteButton();
      render();
      return;
    }
    const completedPointer = pointer;
    if (completedPointer?.kind === 'marker' && completedPointer.marker.kind === 'token' && completedPointer.didMove && movementTrail && scene.movementTrailEnabled !== false) {
      movementTrail.expiresAt = Date.now() + 4000;
      seenRemoteTrailIds.add(movementTrail.id);
      scene.lastTrail = { ...movementTrail, start: { ...movementTrail.start }, end: { ...movementTrail.end } };
      publishMovementTrail(scene.lastTrail);
      clearTimeout(movementTrailTimer);
      movementTrailTimer = window.setTimeout(() => { movementTrail = null; render(); }, 4050);
    } else if (completedPointer?.kind === 'marker' && !completedPointer.didMove) {
      clearMovementTrail(true);
    }
    if (completedPointer?.kind === 'marker' || (completedPointer?.kind === 'marker-group' && completedPointer.didMove) || completedPointer?.kind === 'resize') saveSoon();
    pointer = null;
    if (completedPointer?.kind === 'ping') releaseMapPing();
    if (completedPointer?.kind === 'marker' && completedPointer.marker.kind === 'pin' && !completedPointer.didMove && !completedPointer.longPressed && completedPointer.marker.linkPath) openPinDocument(completedPointer.marker);
    if (completedPointer?.kind === 'ruler') render();
  }
  function finishFogPoly() {
    if (!fogPolyDraft || fogPolyDraft.points.length < 3) { fogPolyDraft = null; render(); return; }
    scene.fogStrokes ||= [];
    scene.fogStrokes.push({ kind: 'poly', tool: fogPolyDraft.tool, opacity: fogPolyDraft.opacity, points: fogPolyDraft.points.map((p) => ({ ...p })) });
    fogPolyDraft = null;
    updateEmptyHint(); render(); saveSoon();
  }
  canvas.addEventListener('pointerup', stopPointer); canvas.addEventListener('pointercancel', stopPointer);
  canvas.addEventListener('dblclick', (event) => {
    if (hostGM()?.lan?.me?.role === 'player') return;
    if (mode === 'fog-poly' && fogPolyDraft) { event.preventDefault(); finishFogPoly(); return; }
    if (mode === 'select') { const marker = nearestMarker(canvasPoint(event)); if (marker) openMarkerEditor(marker); }
  });

  function setMode(next) {
    if (next !== 'place-pin') pendingPin = null;
    if (next !== 'ruler') rulerMeasure = null;
    if (!['fog-paint', 'fog-erase'].includes(next)) currentFogStroke = null;
    if (next !== 'fog-rect') fogRectDraft = null;
    if (next !== 'fog-poly') fogPolyDraft = null;
    if (next !== 'select') { marqueeSelectDraft = null; selectedIds.clear(); }
    mode = next; workspace.dataset.mode = next;
    document.querySelectorAll('[data-mode]').forEach((button) => { const active = button.dataset.mode === next; button.classList.toggle('active', active); button.setAttribute('aria-pressed', String(active)); });
    $('addPinButton').classList.toggle('active', next === 'place-pin');
    updateEmptyHint(); render();
    status(next === 'draw' ? 'Draw on the map. Change ink color and width above.' : next === 'erase' ? 'Erase removes drawing strokes near the pointer.' : next === 'pan' ? 'Drag the map to move around. Use zoom controls to change its size.' : next === 'ruler' ? 'Drag between two points to measure distance. The ruler shows grid inches and Savage Worlds yards.' : next === 'ping' ? 'Click for a ripple ping, or hold and move on the map to show everyone your pointer.' : next === 'shift-bg' ? 'Use arrow keys to shift the background image (hold Shift for 10 px steps). Press Esc when done.' : next === 'fog-paint' ? 'Paint darkness over the map. Switch to Erase fog, Rect, or Polygon to hide or reveal rooms.' : next === 'fog-erase' ? 'Erase fog to reveal the map beneath it.' : next === 'fog-rect' ? 'Drag a rectangle to hide or reveal a room using the Shape action.' : next === 'fog-poly' ? 'Click vertices to outline a polygon; double-click, press Enter, or click the first point to finish (Esc cancels).' : next === 'place-pin' ? 'Tap the map to place your pin.' : 'Drag a marker to move it; drag its lower-right handle to resize. Double-click a marker to edit its label.');
  }
  document.querySelectorAll('[data-mode]').forEach((button) => button.addEventListener('click', () => setMode(button.dataset.mode)));
  // Shift-bg mode nudges the background image for grid alignment (1 px steps, 10 px with Shift, Esc exits).
  document.addEventListener('keydown', (event) => {
    if (mode === 'fog-poly' && fogPolyDraft) {
      const target = event.target;
      if (target && (target.matches?.('input, textarea, select') || target.isContentEditable)) return;
      if (event.key === 'Enter') { event.preventDefault(); finishFogPoly(); return; }
      if (event.key === 'Escape') { event.preventDefault(); fogPolyDraft = null; render(); return; }
    }
    if (mode !== 'shift-bg') return;
    const target = event.target;
    if (target && (target.matches?.('input, textarea, select') || target.isContentEditable)) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      setMode('select');
      return;
    }
    const deltaByKey = {
      ArrowLeft: [-1, 0],
      ArrowRight: [1, 0],
      ArrowUp: [0, -1],
      ArrowDown: [0, 1],
    };
    const delta = deltaByKey[event.key];
    if (!delta) return;
    if (hostGM()?.lan?.me?.role === 'player') return;
    event.preventDefault();
    if (!scene.background) {
      status('Load a background image first to shift it.');
      return;
    }
    const step = event.shiftKey ? 10 : 1;
    scene.backgroundOffsetX = (Number(scene.backgroundOffsetX) || 0) + delta[0] * step;
    scene.backgroundOffsetY = (Number(scene.backgroundOffsetY) || 0) + delta[1] * step;
    render();
    saveSoon();
    status(`Background offset: ${scene.backgroundOffsetX}, ${scene.backgroundOffsetY} px (hold Shift for 10 px steps; Esc when done).`);
  });
  function setZoom(value, center = true, anchor = null) {
    const next = Math.max(.25, Math.min(2, Number(value) || .7));
    const old = scene.zoom || .7;
    if (anchor && workspace.clientWidth) {
      const workspaceRect = workspace.getBoundingClientRect(), canvasRect = canvas.getBoundingClientRect();
      const pointX = Math.max(0, Math.min(W, (anchor.clientX - canvasRect.left) * W / canvasRect.width));
      const pointY = Math.max(0, Math.min(H, (anchor.clientY - canvasRect.top) * H / canvasRect.height));
      scene.zoom = next; stage.style.width = `${W * next * .7}px`; stage.style.height = `${H * next * .7}px`;
      canvas.style.width = stage.style.width; canvas.style.height = stage.style.height;
      if (atmosphereCanvas) { atmosphereCanvas.style.width = stage.style.width; atmosphereCanvas.style.height = stage.style.height; }
      if (mapFxCanvas) { mapFxCanvas.style.width = stage.style.width; mapFxCanvas.style.height = stage.style.height; }
      requestAnimationFrame(() => {
        const nextCanvasRect = canvas.getBoundingClientRect();
        const canvasLeft = workspace.scrollLeft + nextCanvasRect.left - workspaceRect.left;
        const canvasTop = workspace.scrollTop + nextCanvasRect.top - workspaceRect.top;
        workspace.scrollLeft = canvasLeft + pointX * next * .7 - (anchor.clientX - workspaceRect.left);
        workspace.scrollTop = canvasTop + pointY * next * .7 - (anchor.clientY - workspaceRect.top);
      });
    } else if (center && workspace.clientWidth) {
      const centerX = (workspace.scrollLeft + workspace.clientWidth / 2) / (W * old * .7);
      const centerY = (workspace.scrollTop + workspace.clientHeight / 2) / (H * old * .7);
      scene.zoom = next; stage.style.width = `${W * next * .7}px`; stage.style.height = `${H * next * .7}px`;
      canvas.style.width = stage.style.width; canvas.style.height = stage.style.height;
      if (atmosphereCanvas) { atmosphereCanvas.style.width = stage.style.width; atmosphereCanvas.style.height = stage.style.height; }
      if (mapFxCanvas) { mapFxCanvas.style.width = stage.style.width; mapFxCanvas.style.height = stage.style.height; }
      requestAnimationFrame(() => { workspace.scrollLeft = centerX * W * next * .7 - workspace.clientWidth / 2; workspace.scrollTop = centerY * H * next * .7 - workspace.clientHeight / 2; });
    } else {
      scene.zoom = next; stage.style.width = `${W * next * .7}px`; stage.style.height = `${H * next * .7}px`;
      canvas.style.width = stage.style.width; canvas.style.height = stage.style.height;
      if (atmosphereCanvas) { atmosphereCanvas.style.width = stage.style.width; atmosphereCanvas.style.height = stage.style.height; }
      if (mapFxCanvas) { mapFxCanvas.style.width = stage.style.width; mapFxCanvas.style.height = stage.style.height; }
    }
    $('zoomRange').value = String(Math.round(next * 100)); $('zoomReadout').textContent = `${Math.round(next * 100)}%`; updateScale(); saveSoon(); broadcastDisplayMapState(false);
  }
  $('zoomRange').addEventListener('input', (event) => setZoom(Number(event.target.value) / 100));
  $('zoomIn').addEventListener('click', () => setZoom((scene.zoom || .7) + .1));
  $('zoomOut').addEventListener('click', () => setZoom((scene.zoom || .7) - .1));
  $('fitMap').addEventListener('click', () => setZoom(Math.min(.95, (workspace.clientWidth - 40) / W / .7, (workspace.clientHeight - 40) / H / .7)));

  function compressedImage(file, maxSide = 2400) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file), image = new Image();
      image.onload = () => { URL.revokeObjectURL(url); const ratio = Math.min(1, maxSide / Math.max(image.width, image.height)); const out = document.createElement('canvas'); out.width = Math.max(1, Math.round(image.width * ratio)); out.height = Math.max(1, Math.round(image.height * ratio)); out.getContext('2d').drawImage(image, 0, 0, out.width, out.height); resolve(out.toDataURL('image/webp', .84)); };
      image.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Could not read that image')); }; image.src = url;
    });
  }
  function blobDataUrl(blob, source = '') {
    const extension = String(source).split(/[?#]/, 1)[0].toLowerCase().match(/\.(png|jpe?g|gif|webp|avif)$/)?.[1] || '';
    const inferredType = extension === 'jpg' || extension === 'jpeg' ? 'image/jpeg' : extension ? `image/${extension}` : 'image/webp';
    const typedBlob = blob.type?.startsWith('image/') ? blob : new Blob([blob], { type: inferredType });
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(reader.error || new Error('Could not read the saved image.'));
      reader.readAsDataURL(typedBlob);
    });
  }

  $('rotateBackground')?.addEventListener('click', () => {
    if (!scene.background) {
      status('Add a background image first before rotating it.');
      return;
    }
    scene.backgroundRotation = normalizeBackgroundRotation((Number(scene.backgroundRotation) || 0) + 90);
    render();
    saveSoon();
    status(`Background rotated to ${scene.backgroundRotation}°.`);
  });
  $('clearBackground').addEventListener('click', () => { if (!scene.background) return; scene.background = ''; scene.backgroundAssetPath = ''; scene.backgroundOffsetX = 0; scene.backgroundOffsetY = 0; scene.backgroundRotation = 0; updateEmptyHint(); render(); saveSoon(); status('Background image removed. Your markers and sketch remain.'); });
  $('backgroundColor')?.addEventListener('input', (event) => { scene.backgroundColor = normalizeTokenColor(event.target.value, '#ffffff'); render(); saveSoon(); });
  $('undoButton').addEventListener('click', undoScene);
  $('redoButton').addEventListener('click', redoScene);
  $('clearDrawing').addEventListener('click', () => { if (!scene.strokes.length || !confirm('Clear all sketch strokes from this map?')) return; scene.strokes = []; updateEmptyHint(); render(); saveSoon(); });
  $('fogWidth').addEventListener('input', (event) => { $('fogWidthValue').value = `${event.target.value} px`; });
  $('fogOpacity').addEventListener('input', (event) => { $('fogOpacityValue').value = `${event.target.value}%`; });
  $('clearFog').addEventListener('click', async () => {
    if (!scene.fogStrokes?.length) return;
    const confirmed = await confirmMapAction({
      title: 'Clear fog',
      message: 'Clear all fog from this scene?',
      confirmLabel: 'Clear fog',
      danger: true,
    });
    if (!confirmed) return;
    scene.fogStrokes = []; currentFogStroke = null; updateEmptyHint(); render(); saveImmediately();
  });
  function resetToBlankMap(message = 'Map cleared. The white one-inch grid is ready.') {
    scene.background = ''; scene.backgroundAssetPath = ''; scene.backgroundColor = '#ffffff'; scene.backgroundOffsetX = 0; scene.backgroundOffsetY = 0; scene.backgroundRotation = 0; scene.sceneName = ''; scene.scenePath = ''; scene.savedFileHash = ''; scene.markers = []; scene.strokes = []; scene.fogStrokes = []; scene.objectIcons = copyDefaultObjectIcons(); scene.atmosphere = defaultAtmosphere(); scene.scale = { ...initial.scale }; scene.grid = { ...initial.grid }; scene.gridVisible = true;
    stopAmbientBed(); ambientPlaying = false;
    selectedId = null; currentStroke = null; currentFogStroke = null; rulerMeasure = null; pendingPin = null; $('gridVisible').checked = true; syncSceneUI(); render(); renderObjectPalette(); renderManagedObjectList(); updateEmptyHint(); updateDeleteButton(); updateScale(); saveImmediately(); status(message);
  }
  $('clearAll').addEventListener('click', () => {
    if (!confirm('Clear the map image, sketch, fog, and map items? Default object icons will be kept.')) return;
    resetToBlankMap();
  });

  function mapCenter() {
    return { x: Math.max(80, Math.min(W - 80, (workspace.scrollLeft + workspace.clientWidth / 2 - stage.offsetLeft) * W / stage.clientWidth)), y: Math.max(80, Math.min(H - 80, (workspace.scrollTop + workspace.clientHeight / 2 - stage.offsetTop) * H / stage.clientHeight)) };
  }
  function addMarker(marker) { const center = mapCenter(); scene.markers.push({ id: crypto.randomUUID?.() || `m-${Date.now()}-${Math.random()}`, x: center.x, y: center.y, size: scene.grid.spacing, ...marker }); selectedId = scene.markers.at(-1).id; setMode('select'); updateEmptyHint(); render(); updateDeleteButton(); saveSoon(); }
  document.querySelectorAll('[data-marker]').forEach((button) => button.addEventListener('click', () => {
    const marker = button.dataset.marker;
    const opacity = Math.max(0, Math.min(100, Number($('selectedMarkerOpacity')?.value ?? 100))) / 100;
    addMarker({ kind: 'shape', shape: marker, color: $('selectedMarkerColor').value, opacity });
  }));
  const templatePresets = {
    'small-blast': { name: 'Small Blast', templateType: 'blast', inches: 2 },
    'medium-blast': { name: 'Medium Blast', templateType: 'blast', inches: 4 },
    'large-blast': { name: 'Large Blast', templateType: 'blast', inches: 6 },
    cone: { name: 'Cone', templateType: 'cone', inches: 9 },
  };
  document.querySelectorAll('[data-template]').forEach((button) => button.addEventListener('click', () => {
    const preset = templatePresets[button.dataset.template]; if (!preset) return;
    addMarker({ kind: 'template', angle: 0, ...preset });
    status(`${preset.name} template placed. Drag it to reposition${preset.templateType === 'cone' ? '; use Rotate 45° to turn it' : ''}.`);
  }));
  function renderObjectPalette() {
    const palette = $('objectPaletteButtons'); palette.replaceChildren();
    (scene.objectIcons || []).forEach((entry) => {
      const button = document.createElement('button'); button.type = 'button'; button.className = 'marker-button'; button.textContent = entry.icon;
      button.title = `Add ${entry.name || 'object'}`; button.setAttribute('aria-label', `Add ${entry.name || 'object'}`);
      button.addEventListener('click', () => {
        const opacity = Math.max(0, Math.min(100, Number($('selectedMarkerOpacity')?.value ?? 100))) / 100;
        addMarker({ kind: 'object', icon: entry.icon, name: '', objectName: entry.name || 'Object', opacity });
      });
      palette.appendChild(button);
    });
  }
  function renderManagedObjectList() {
    const list = $('managedObjectList'); list.replaceChildren();
    if (!scene.objectIcons?.length) { const empty = document.createElement('p'); empty.className = 'object-list-empty'; empty.textContent = 'No object icons in the current set. Add one below.'; list.appendChild(empty); return; }
    scene.objectIcons.forEach((entry, index) => {
      const row = document.createElement('div'); row.className = 'managed-object-row';
      const icon = document.createElement('span'); icon.className = 'managed-object-icon'; icon.textContent = entry.icon;
      const name = document.createElement('span'); name.className = 'managed-object-name'; name.textContent = entry.name || 'Object';
      const remove = document.createElement('button'); remove.type = 'button'; remove.className = 'tool-button'; remove.textContent = 'Remove'; remove.setAttribute('aria-label', `Remove ${entry.name || entry.icon}`);
      remove.addEventListener('click', () => { scene.objectIcons.splice(index, 1); renderObjectPalette(); renderManagedObjectList(); saveSoon(); });
      row.append(icon, name, remove); list.appendChild(row);
    });
  }
  const objectManagerDialog = $('objectManagerDialog');
  $('objectManagerForm').addEventListener('submit', (event) => event.preventDefault());
  $('manageObjects').addEventListener('click', () => { renderManagedObjectList(); objectManagerDialog.showModal(); });
  $('closeObjectManager').addEventListener('click', () => objectManagerDialog.close());
  $('doneObjectManager').addEventListener('click', () => objectManagerDialog.close());
  $('addObjectIcon').addEventListener('click', () => {
    const icon = $('newObjectIcon').value.trim(), name = $('newObjectName').value.trim() || 'Object';
    if (!icon) { $('newObjectIcon').focus(); return; }
    scene.objectIcons ||= [];
    scene.objectIcons.push({ icon, name }); $('newObjectIcon').value = ''; $('newObjectName').value = '';
    renderObjectPalette(); renderManagedObjectList(); saveSoon(); $('newObjectIcon').focus();
  });
  const tokenDialog = $('tokenDialog');
  let selectedTokenImage = null;
  function updateTokenPortraitPreview() {
    const thumb = $('tokenPortraitThumb');
    const nameEl = $('tokenPortraitName');
    const clearBtn = $('clearTokenImage');
    if (!thumb || !nameEl || !clearBtn) return;
    if (selectedTokenImage?.previewUrl) {
      const img = document.createElement('img');
      img.src = selectedTokenImage.previewUrl;
      img.alt = '';
      thumb.replaceChildren(img);
      nameEl.textContent = selectedTokenImage.label || 'Selected image';
      clearBtn.hidden = false;
    } else {
      const typed = String($('tokenName')?.value || '').trim();
      const initials = typed ? typed.split(/\s+/).map((p) => p[0]).join('').slice(0, 2).toUpperCase() : '?';
      thumb.textContent = initials || '?';
      nameEl.textContent = 'No image (uses initials)';
      clearBtn.hidden = true;
    }
  }
  $('tokenName')?.addEventListener('input', () => {
    if (!selectedTokenImage) updateTokenPortraitPreview();
  });
  $('clearTokenImage')?.addEventListener('click', () => {
    selectedTokenImage = null;
    updateTokenPortraitPreview();
  });

  const tokenImgDialog = $('tokenImagePickerDialog');
  let imgPickerContext = 'token';
  let tokenImgTab = 'existing';
  let tokenImgExistingItems = [];
  let tokenImgSelectedPath = '';
  let tokenImgSelectedUrl = '';
  let tokenImgImportFile = null;
  let tokenImgImportObjectUrl = '';

  function revokeTokenImgImportUrl() {
    if (tokenImgImportObjectUrl) {
      try { URL.revokeObjectURL(tokenImgImportObjectUrl); } catch {}
      tokenImgImportObjectUrl = '';
    }
  }
  function updateTokenImgConfirmButton() {
    const btn = $('confirmTokenImgPicker');
    if (!btn) return;
    if (tokenImgTab === 'existing') {
      btn.textContent = 'Use image';
      btn.disabled = !tokenImgSelectedPath;
    } else {
      const data = hostGM()?.data;
      const conn = data?.getStatus?.() || {};
      const canSaveToFolder = Boolean(conn.connected && !conn.readOnly && typeof data?.importImageFile === 'function');
      btn.textContent = canSaveToFolder ? 'Import & use' : 'Use image';
      btn.disabled = !tokenImgImportFile;
    }
  }
  function setTokenImgTab(next) {
    tokenImgTab = next === 'import' ? 'import' : 'existing';
    const isExisting = tokenImgTab === 'existing';
    $('tokenImgTabExisting')?.classList.toggle('active', isExisting);
    $('tokenImgTabExisting')?.setAttribute('aria-selected', String(isExisting));
    $('tokenImgTabImport')?.classList.toggle('active', !isExisting);
    $('tokenImgTabImport')?.setAttribute('aria-selected', String(!isExisting));
    if ($('tokenImgPanelExisting')) $('tokenImgPanelExisting').hidden = !isExisting;
    if ($('tokenImgPanelImport')) $('tokenImgPanelImport').hidden = isExisting;
    updateTokenImgConfirmButton();
  }
  function renderTokenImgGrid() {
    const grid = $('tokenImgGrid');
    const statusEl = $('tokenImgGalleryStatus');
    if (!grid || !statusEl) return;
    const query = String($('tokenImgFilter')?.value || '').trim().toLowerCase();
    const filtered = query
      ? tokenImgExistingItems.filter((item) => item.path.toLowerCase().includes(query) || item.name.toLowerCase().includes(query))
      : tokenImgExistingItems;
    grid.replaceChildren();
    if (!tokenImgExistingItems.length) return;
    if (!filtered.length) {
      statusEl.textContent = 'No images match your filter.';
      return;
    }
    statusEl.textContent = `${filtered.length} image${filtered.length === 1 ? '' : 's'} available. Select one to reuse.`;
    filtered.forEach((item) => {
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'token-img-card';
      if (item.path === tokenImgSelectedPath) card.classList.add('is-selected');
      card.title = item.path;
      const img = document.createElement('img');
      img.alt = item.name;
      img.loading = 'lazy';
      if (item.url) img.src = item.url;
      else if (typeof hostGM()?.data?.resolveAssetUrl === 'function') {
        hostGM().data.resolveAssetUrl(item.path).then((resolved) => {
          if (!resolved) return;
          item.url = resolved;
          img.src = resolved;
          if (item.path === tokenImgSelectedPath) tokenImgSelectedUrl = resolved;
        }).catch(() => {});
      }
      const label = document.createElement('span');
      label.textContent = item.name;
      card.append(img, label);
      card.addEventListener('click', () => {
        tokenImgSelectedPath = item.path;
        tokenImgSelectedUrl = item.url || '';
        grid.querySelectorAll('.token-img-card').forEach((el) => el.classList.remove('is-selected'));
        card.classList.add('is-selected');
        updateTokenImgConfirmButton();
      });
      card.addEventListener('dblclick', () => {
        tokenImgSelectedPath = item.path;
        tokenImgSelectedUrl = item.url || '';
        confirmTokenImagePicker();
      });
      grid.appendChild(card);
    });
  }
  async function loadTokenImageGallery() {
    const statusEl = $('tokenImgGalleryStatus');
    const grid = $('tokenImgGrid');
    if (grid) grid.replaceChildren();
    tokenImgExistingItems = [];
    const data = hostGM()?.data;
    const conn = data?.getStatus?.() || {};
    if (!conn.connected || typeof data?.listFiles !== 'function') {
      if (statusEl) statusEl.textContent = 'Connect a data folder to browse existing images. You can still import a new image for this browser.';
      setTokenImgTab('import');
      return;
    }
    if (statusEl) statusEl.textContent = 'Loading images…';
    try {
      const files = await data.listFiles();
      const imagePaths = (Array.isArray(files) ? files : [])
        .map((p) => String(p || '').replace(/^data\//i, ''))
        .filter((p) => /\.(png|jpe?g|webp|gif|svg|avif)$/i.test(p))
        .sort((a, b) => {
          const aInImg = /^images\//i.test(a) ? 0 : 1;
          const bInImg = /^images\//i.test(b) ? 0 : 1;
          if (aInImg !== bInImg) return aInImg - bInImg;
          return a.localeCompare(b, undefined, { sensitivity: 'base' });
        });
      tokenImgExistingItems = imagePaths.map((p) => ({
        path: p,
        name: p.split('/').pop() || p,
        url: '',
      }));
      if (!tokenImgExistingItems.length) {
        if (statusEl) statusEl.textContent = 'No images found in your data folder yet. Switch to Import new to add one.';
        return;
      }
      renderTokenImgGrid();
    } catch (error) {
      if (statusEl) statusEl.textContent = `Could not list images: ${error?.message || error}`;
    }
  }
  function setTokenImgImportFile(file) {
    revokeTokenImgImportUrl();
    tokenImgImportFile = file || null;
    const preview = $('tokenImgImportPreview');
    const statusEl = $('tokenImgImportStatus');
    if (statusEl) statusEl.textContent = '';
    if (!file) {
      if (preview) preview.hidden = true;
      updateTokenImgConfirmButton();
      return;
    }
    if (!String(file.type || '').startsWith('image/')) {
      tokenImgImportFile = null;
      if (preview) preview.hidden = true;
      if (statusEl) statusEl.textContent = 'Please choose an image file (PNG, JPG, WebP, GIF, etc.).';
      updateTokenImgConfirmButton();
      return;
    }
    tokenImgImportObjectUrl = URL.createObjectURL(file);
    if ($('tokenImgImportThumb')) $('tokenImgImportThumb').src = tokenImgImportObjectUrl;
    if ($('tokenImgImportName')) $('tokenImgImportName').value = file.name || (imgPickerContext === 'background' ? 'map-background.png' : 'token-image.png');
    const data = hostGM()?.data;
    const conn = data?.getStatus?.() || {};
    const canSaveToFolder = Boolean(conn.connected && !conn.readOnly && typeof data?.importImageFile === 'function');
    if ($('tokenImgImportHint')) {
      $('tokenImgImportHint').textContent = canSaveToFolder
        ? 'Will copy into images/ so you can reuse it later.'
        : 'No writable data folder connected. Will be kept with this map in your browser.';
    }
    if (preview) preview.hidden = false;
    updateTokenImgConfirmButton();
  }
  function syncImagePickerHeader() {
    const isBg = imgPickerContext === 'background';
    if ($('tokenImgDialogKicker')) $('tokenImgDialogKicker').textContent = isBg ? 'MAP BACKGROUND' : 'TOKEN IMAGE';
    if ($('tokenImgDialogTitle')) $('tokenImgDialogTitle').textContent = isBg ? 'Choose background image' : 'Choose portrait or icon';
  }
  async function loadBackgroundFromAssetPath(assetPath, fallbackUrl = '') {
    const normalized = String(assetPath || '').trim().replace(/^data\//i, '');
    let url = fallbackUrl || '';
    if (!url && typeof hostGM()?.data?.resolveAssetUrl === 'function') {
      try { url = await hostGM().data.resolveAssetUrl(normalized) || ''; } catch {}
    }
    if (!url) throw new Error('Could not locate that image.');
    const response = await fetch(url);
    if (!response.ok) throw new Error(`Could not load image (HTTP ${response.status}).`);
    const blob = await response.blob();
    return blobDataUrl(blob, normalized);
  }
  async function confirmTokenImagePicker() {
    const isBg = imgPickerContext === 'background';
    const btn = $('confirmTokenImgPicker');
    if (tokenImgTab === 'existing') {
      if (!tokenImgSelectedPath) return;
      const item = tokenImgExistingItems.find((i) => i.path === tokenImgSelectedPath);
      const normPath = String(tokenImgSelectedPath).trim().replace(/^data\//i, '');
      let url = tokenImgSelectedUrl || item?.url || '';
      if (!url && typeof hostGM()?.data?.resolveAssetUrl === 'function') {
        try { url = await hostGM().data.resolveAssetUrl(normPath) || ''; } catch {}
      }
      if (isBg) {
        if (btn) btn.disabled = true;
        try {
          scene.background = await loadBackgroundFromAssetPath(normPath, url);
          scene.backgroundAssetPath = /^images\//i.test(normPath) ? normPath : '';
          updateEmptyHint(); render(); saveSoon();
          status(`Map image loaded: ${item?.name || normPath.split('/').pop() || normPath}`);
          tokenImgDialog?.close();
        } catch (error) {
          if ($('tokenImgGalleryStatus')) $('tokenImgGalleryStatus').textContent = `Could not load image: ${error?.message || error}`;
          updateTokenImgConfirmButton();
        }
        return;
      }
      selectedTokenImage = {
        source: 'existing',
        assetPath: normPath,
        previewUrl: url,
        label: item?.name || normPath.split('/').pop() || normPath,
      };
      updateTokenPortraitPreview();
      tokenImgDialog?.close();
      return;
    }
    if (!tokenImgImportFile) return;
    const statusEl = $('tokenImgImportStatus');
    const requestedName = String($('tokenImgImportName')?.value || tokenImgImportFile.name || (isBg ? 'map-background' : 'token-image')).trim();
    const origExt = (tokenImgImportFile.name.match(/\.[a-z0-9]+$/i)?.[0] || '.png').toLowerCase();
    const finalName = /\.[a-z0-9]+$/i.test(requestedName) ? requestedName : `${requestedName}${origExt}`;
    const renamedFile = finalName !== tokenImgImportFile.name
      ? new File([tokenImgImportFile], finalName, { type: tokenImgImportFile.type || 'image/png' })
      : tokenImgImportFile;
    if (btn) btn.disabled = true;
    try {
      const data = hostGM()?.data;
      const conn = data?.getStatus?.() || {};
      if (conn.connected && !conn.readOnly && typeof data?.importImageFile === 'function') {
        if (statusEl) statusEl.textContent = 'Importing into images/…';
        const savedPath = String(await data.importImageFile(renamedFile) || '').trim().replace(/^data\//i, '');
        let url = '';
        try { url = await data.resolveAssetUrl?.(savedPath) || ''; } catch {}
        if (isBg) {
          scene.background = url ? await loadBackgroundFromAssetPath(savedPath, url).catch(() => compressedImage(renamedFile, 2400)) : await compressedImage(renamedFile, 2400);
          scene.backgroundAssetPath = /^images\//i.test(savedPath) ? savedPath : '';
          updateEmptyHint(); render(); saveSoon();
          status(`Map image imported: ${savedPath.split('/').pop() || finalName}`);
          tokenImgDialog?.close();
          return;
        }
        selectedTokenImage = {
          source: 'existing',
          assetPath: savedPath,
          previewUrl: url || await compressedImage(renamedFile, 320),
          label: savedPath.split('/').pop() || finalName,
        };
      } else if (isBg) {
        scene.background = await compressedImage(renamedFile, 2400);
        scene.backgroundAssetPath = '';
        updateEmptyHint(); render(); saveSoon();
        status(`Map image loaded: ${finalName}`);
        tokenImgDialog?.close();
        return;
      } else {
        const dataUrl = await compressedImage(renamedFile, 320);
        selectedTokenImage = {
          source: 'local',
          assetPath: '',
          previewUrl: dataUrl,
          label: finalName,
        };
      }
      updateTokenPortraitPreview();
      tokenImgDialog?.close();
    } catch (error) {
      if (statusEl) statusEl.textContent = `Could not import image: ${error?.message || error}`;
      updateTokenImgConfirmButton();
    }
  }
  function openTokenImagePickerDialog() {
    imgPickerContext = 'token';
    syncImagePickerHeader();
    tokenImgSelectedPath = selectedTokenImage?.assetPath || '';
    tokenImgSelectedUrl = selectedTokenImage?.previewUrl || '';
    if ($('tokenImgFilter')) $('tokenImgFilter').value = '';
    if ($('tokenImgFileInput')) $('tokenImgFileInput').value = '';
    setTokenImgImportFile(null);
    setTokenImgTab('existing');
    tokenImgDialog?.showModal();
    loadTokenImageGallery();
  }
  function openBackgroundImagePickerDialog() {
    imgPickerContext = 'background';
    syncImagePickerHeader();
    tokenImgSelectedPath = /^images\//i.test(String(scene.backgroundAssetPath || '')) ? String(scene.backgroundAssetPath).replace(/^data\//i, '') : '';
    tokenImgSelectedUrl = '';
    if ($('tokenImgFilter')) $('tokenImgFilter').value = '';
    if ($('tokenImgFileInput')) $('tokenImgFileInput').value = '';
    setTokenImgImportFile(null);
    setTokenImgTab('existing');
    tokenImgDialog?.showModal();
    loadTokenImageGallery();
  }
  $('chooseBackgroundButton')?.addEventListener('click', openBackgroundImagePickerDialog);
  $('chooseTokenImage')?.addEventListener('click', openTokenImagePickerDialog);
  $('closeTokenImgPicker')?.addEventListener('click', () => tokenImgDialog?.close());
  $('cancelTokenImgPicker')?.addEventListener('click', () => tokenImgDialog?.close());
  tokenImgDialog?.addEventListener('close', revokeTokenImgImportUrl);
  $('tokenImgTabExisting')?.addEventListener('click', () => setTokenImgTab('existing'));
  $('tokenImgTabImport')?.addEventListener('click', () => setTokenImgTab('import'));
  $('tokenImgFilter')?.addEventListener('input', renderTokenImgGrid);
  $('tokenImgFileInput')?.addEventListener('change', (e) => setTokenImgImportFile(e.target.files?.[0] || null));
  const dropzone = $('tokenImgDropzone');
  dropzone?.addEventListener('dragover', (e) => { e.preventDefault(); dropzone.classList.add('is-dragover'); });
  dropzone?.addEventListener('dragleave', () => dropzone.classList.remove('is-dragover'));
  dropzone?.addEventListener('drop', (e) => {
    e.preventDefault();
    dropzone.classList.remove('is-dragover');
    const file = e.dataTransfer?.files?.[0];
    if (file) setTokenImgImportFile(file);
  });
  $('tokenImagePickerForm')?.addEventListener('submit', (e) => {
    e.preventDefault();
    confirmTokenImagePicker();
  });

  let editingTokenId = null;
  let editingPinId = null;
  let editingGenericMarkerId = null;
  function syncTokenSourceButtons() {
    const val = $('tokenSourceSelect')?.value || '';
    if ($('tokenApplyLinkedDoc')) $('tokenApplyLinkedDoc').disabled = !val;
    if ($('tokenOpenLinkedDoc')) $('tokenOpenLinkedDoc').disabled = !val;
  }
  async function loadTokenLinkChoices(currentSourcePath = '') {
    const select = $('tokenSourceSelect');
    const statusEl = $('tokenSourceStatus');
    if (!select) return;
    const cleanCurrent = String(currentSourcePath || '').trim();
    select.replaceChildren(new Option('No linked document (custom token)', ''));
    if (statusEl) statusEl.textContent = 'Loading documents…';
    try {
      const gm = hostGM();
      const sidebar = gm?.sidebarData;
      if (typeof sidebar?.listDocuments !== 'function') throw new Error('Document links are unavailable outside the GM app.');
      await sidebar.readyPromise;
      const docs = await sidebar.listDocuments();
      const choices = docs.filter((item) => /^(?:characters|monsters|notes)\//i.test(String(item.path || '')));
      choices.sort((a, b) => {
        const aRank = /^(?:characters|monsters)\//i.test(String(a.path || '')) ? 0 : 1;
        const bRank = /^(?:characters|monsters)\//i.test(String(b.path || '')) ? 0 : 1;
        if (aRank !== bRank) return aRank - bRank;
        return String(a.name || a.path).localeCompare(String(b.name || b.path), undefined, { sensitivity: 'base' });
      });
      choices.forEach((item) => {
        const kind = item.type === 'character' ? 'Character' : item.type === 'monster' ? 'Monster' : 'Note';
        select.appendChild(new Option(`${item.name} · ${kind}`, item.path));
      });
      if (cleanCurrent && !Array.from(select.options).some((opt) => opt.value === cleanCurrent)) {
        const fallbackName = cleanCurrent.split('/').pop()?.replace(/\.md$/i, '') || cleanCurrent;
        select.appendChild(new Option(`${fallbackName} · Current link`, cleanCurrent));
      }
      select.value = cleanCurrent;
      if (statusEl) {
        statusEl.textContent = editingTokenId
          ? (cleanCurrent
            ? 'Change the linked note or choose "No linked document" to convert to a custom token.'
            : 'Optionally link this token to a character, monster, or note.')
          : 'Optional: pick a document to pre-fill label, kind, color, and portrait.';
      }
    } catch (error) {
      if (cleanCurrent) {
        select.appendChild(new Option(cleanCurrent, cleanCurrent));
        select.value = cleanCurrent;
      }
      if (statusEl) statusEl.textContent = error?.message || 'Could not load documents.';
    }
    syncTokenSourceButtons();
  }
  async function syncFieldsFromLinkedDoc(docPath) {
    const statusEl = $('tokenSourceStatus');
    const btn = $('tokenApplyLinkedDoc');
    if (!docPath) return;
    if (btn) btn.disabled = true;
    if (statusEl) statusEl.textContent = 'Reading note…';
    try {
      const gm = hostGM();
      const data = gm?.data;
      if (typeof data?.readFile !== 'function') throw new Error('Data folder is unavailable.');
      const markdown = await data.readFile(docPath);
      if (typeof markdown !== 'string') throw new Error('Could not read that document.');
      const parsed = parseOpenTokenDocument(docPath, markdown) || {
        path: docPath,
        type: 'note',
        name: (markdown.match(/^#\s+(.+)$/m)?.[1]?.trim() || docPath.split('/').pop()?.replace(/\.md$/i, '') || 'Token'),
        portrait: (markdown.match(/^portrait\s*:\s*(.+)$/im)?.[1] || '').trim().replace(/^['"]|['"]$/g, ''),
      };
      $('tokenName').value = String(parsed.name || '').slice(0, 32);
      if (parsed.type === 'monster') { $('tokenKind').value = 'monster'; $('tokenColor').value = '#8c5d91'; }
      else if (parsed.type === 'character') { $('tokenKind').value = 'person'; $('tokenColor').value = '#497fb9'; }
      else { $('tokenKind').value = 'custom'; }
      if (parsed.portrait) {
        const normalizedPortrait = String(parsed.portrait).trim().replace(/^data\//i, '');
        const assetPath = /^images\//i.test(normalizedPortrait) ? normalizedPortrait : '';
        const previewUrl = await loadPortraitData(parsed.portrait);
        selectedTokenImage = previewUrl ? {
          source: assetPath ? 'existing' : 'local',
          assetPath,
          previewUrl,
          label: assetPath ? (assetPath.split('/').pop() || assetPath) : 'Note portrait',
        } : null;
      } else {
        selectedTokenImage = null;
      }
      updateTokenPortraitPreview();
      if (statusEl) {
        statusEl.textContent = editingTokenId
          ? `Loaded fields from ${parsed.name}. Click Save changes to apply.`
          : `Pre-filled from ${parsed.name}. Adjust anything below or click Add token.`;
      }
    } catch (error) {
      if (statusEl) statusEl.textContent = `Could not sync note: ${error?.message || error}`;
    } finally {
      syncTokenSourceButtons();
    }
  }
  $('tokenSourceSelect')?.addEventListener('change', () => {
    syncTokenSourceButtons();
    const val = $('tokenSourceSelect')?.value || '';
    if ($('tokenDialogKicker')) {
      $('tokenDialogKicker').textContent = editingTokenId
        ? (val ? 'EDIT LINKED TOKEN' : 'EDIT TOKEN')
        : (val ? 'ADD LINKED TOKEN' : 'ADD A TOKEN');
    }
    if (!editingTokenId && val) {
      syncFieldsFromLinkedDoc(val);
    }
  });
  $('tokenApplyLinkedDoc')?.addEventListener('click', () => {
    const docPath = $('tokenSourceSelect')?.value || '';
    if (docPath) syncFieldsFromLinkedDoc(docPath);
  });
  $('tokenOpenLinkedDoc')?.addEventListener('click', () => {
    const docPath = $('tokenSourceSelect')?.value || '';
    if (!docPath) return;
    hostGM()?.ui?.setSidebarTab?.('current');
    hostGM()?.sidebarData?.openDocument?.(docPath)?.catch?.(() => {});
  });
  function updateTokenDialogHeader() {
    const isEditing = Boolean(editingTokenId);
    const hasLink = Boolean(
      $('tokenSourceSelect')?.value
      || (isEditing && scene.markers.find((m) => m.id === editingTokenId)?.sourcePath)
    );
    if ($('tokenDialogKicker')) {
      $('tokenDialogKicker').textContent = isEditing
        ? (hasLink ? 'EDIT LINKED TOKEN' : 'EDIT TOKEN')
        : (hasLink ? 'ADD LINKED TOKEN' : 'ADD A TOKEN');
    }
    if ($('tokenDialogTitle')) $('tokenDialogTitle').textContent = isEditing ? 'Edit token' : 'Person or creature';
    if ($('saveToken')) $('saveToken').textContent = isEditing ? 'Save changes' : 'Add token';
  }
  $('addTokenButton').addEventListener('click', () => {
    editingTokenId = null;
    $('tokenForm').reset();
    $('tokenColor').value = '#497fb9';
    if ($('tokenHidden')) $('tokenHidden').checked = false;
    selectedTokenImage = null;
    updateTokenPortraitPreview();
    if ($('tokenSourceSelect')) $('tokenSourceSelect').value = '';
    updateTokenDialogHeader();
    syncTokenSourceButtons();
    tokenDialog.showModal();
    $('tokenName')?.focus();
    loadTokenLinkChoices('');
  });
  $('closeTokenDialog').addEventListener('click', () => { editingTokenId = null; tokenDialog.close(); });
  $('cancelTokenDialog').addEventListener('click', () => { editingTokenId = null; tokenDialog.close(); });
  tokenDialog?.addEventListener('close', () => { editingTokenId = null; });
  function parseOpenTokenDocument(path, markdown, active = {}) {
    const text = String(markdown || '').replace(/^\uFEFF/, ''), matter = text.match(/^---\s*\n([\s\S]*?)\n---\s*\n?/), fields = {};
    matter?.[1].split(/\r?\n/).forEach((line) => { const match = line.match(/^([A-Za-z][\w-]*)\s*:\s*(.*)$/); if (match) fields[match[1].toLowerCase()] = match[2].trim().replace(/^['"]|['"]$/g, ''); });
    const pathType = String(path).match(/(?:^|\/)(characters|monsters)\//i)?.[1]?.toLowerCase();
    const type = String(fields.type || active.type || (pathType === 'characters' ? 'character' : pathType === 'monsters' ? 'monster' : '')).toLowerCase();
    if (!['character', 'monster'].includes(type)) return null;
    const heading = text.match(/^#\s+(.+)$/m)?.[1]?.trim(), fallback = String(path).split('/').pop()?.replace(/\.md$/i, '') || 'Untitled';
    return { path, type, name: fields.name || active.name || heading || fallback, portrait: fields.portrait || active.portrait || '' };
  }
  async function loadPortraitData(portrait) {
    const reference = String(portrait || '').trim(); if (!reference) return '';
    let source = reference;
    if (!/^(?:https?:\/\/|blob:|data:image\/)/i.test(reference)) {
      const gm = hostGM();
      source = await gm?.data?.resolveAssetUrl?.(reference) || '';
    }
    if (!source) return '';
    try {
      const response = await fetch(source); if (!response.ok) return source;
      const blob = await response.blob();
      return await compressedImage(new File([blob], 'map-token-portrait', { type: blob.type || 'image/png' }), 320);
    } catch { return source; }
  }
  $('tokenForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    const name = $('tokenName').value.trim(); if (!name) return;
    let image = '';
    try {
      if (selectedTokenImage?.assetPath) {
        image = await loadPortraitData(selectedTokenImage.assetPath);
      } else if (selectedTokenImage?.previewUrl) {
        image = selectedTokenImage.previewUrl;
      }
    } catch {
      status('The token image could not be loaded. The token will use initials instead.');
    }
    const kind = $('tokenKind').value;
    const normalizedAsset = String(selectedTokenImage?.assetPath || '').trim().replace(/^data\//i, '');
    const imageAssetPath = /^images\//i.test(normalizedAsset) ? normalizedAsset : '';
    const sourcePath = $('tokenSourceSelect')?.value || '';
    const hidden = Boolean($('tokenHidden')?.checked);
    if (editingTokenId) {
      const existing = scene.markers.find((m) => m.id === editingTokenId);
      if (existing) {
        existing.name = name;
        existing.tokenKind = kind;
        existing.color = $('tokenColor').value;
        existing.image = image;
        existing.imageAssetPath = imageAssetPath;
        existing.sourcePath = sourcePath;
        existing.hidden = hidden;
        refreshTokenStatuses();
        render(); updateDeleteButton(); updateTokenQuickPopover(); saveSoon();
        status(`Updated ${existing.name}.`);
      }
      editingTokenId = null;
      selectedTokenImage = null;
      tokenDialog.close();
      return;
    }
    addMarker({ kind: 'token', tokenKind: kind, name, color: $('tokenColor').value, image, imageAssetPath, sourcePath, hidden });
    refreshTokenStatuses();
    selectedTokenImage = null;
    tokenDialog.close(); status(`${kind === 'monster' ? 'Monster' : kind === 'person' ? 'Character' : 'Token'} added. Drag to move; double-click or long-press to edit.`);
  });
  const pinDialog = $('pinDialog');
  async function loadPinDocuments(preferredLinkPath = '') {
    const select = $('pinLinkSelect'), statusNode = $('pinDocumentStatus');
    select.replaceChildren(new Option('Loading documents…', ''));
    try {
      const sidebar = hostGM()?.sidebarData;
      if (typeof sidebar?.listDocuments !== 'function') throw new Error('Document links are unavailable outside the GM app.');
      await sidebar.readyPromise;
      const docs = await sidebar.listDocuments();
      const choices = docs.filter((item) => /^(?:notes|characters|monsters)\//i.test(String(item.path || '')));
      select.replaceChildren(new Option('No linked document', ''));
      choices.forEach((item) => {
        const kind = item.type === 'character' ? 'Character' : item.type === 'monster' ? 'Monster' : 'Note';
        select.appendChild(new Option(`${item.name} · ${kind}`, item.path));
      });
      const raw = String(preferredLinkPath || '').trim();
      const hashIdx = raw.indexOf('#');
      const basePath = (hashIdx >= 0 ? raw.slice(0, hashIdx) : raw).trim();
      const preferredHeading = hashIdx >= 0 ? raw.slice(hashIdx + 1).trim() : '';
      if (basePath && Array.from(select.options).some((opt) => opt.value === basePath)) {
        select.value = basePath;
        await loadPinDocumentHeadings(basePath, preferredHeading);
      }
      statusNode.textContent = choices.length ? 'Optional: tap a linked pin to open its document.' : 'No documents found. You can still place an unlinked pin.';
    } catch (error) {
      select.replaceChildren(new Option('No linked document', ''));
      statusNode.textContent = error?.message || 'Could not load documents. You can still place an unlinked pin.';
    }
  }
  async function loadPinDocumentHeadings(docPath, preferredHeading = '') {
    const wrap = $('pinLinkHeadingWrap');
    const headingSelect = $('pinLinkHeadingSelect');
    if (!headingSelect) return;
    headingSelect.replaceChildren(new Option('Top of linked note', ''));
    const cleanPath = String(docPath || '').trim();
    if (!cleanPath) {
      if (wrap) wrap.hidden = true;
      return;
    }
    if (wrap) wrap.hidden = false;
    if (typeof hostGM()?.data?.readFile !== 'function') return;
    try {
      const raw = await hostGM().data.readFile(cleanPath);
      if ($('pinLinkSelect')?.value !== cleanPath || typeof raw !== 'string') return;
      const body = raw.replace(/^---\s*\n[\s\S]*?\n---\s*\n?/, '');
      const seen = new Set();
      body.split(/\r?\n/).forEach((line) => {
        const m = line.match(/^(#{1,6})\s+(.+?)\s*#*$/);
        if (!m) return;
        const level = m[1].length;
        const text = m[2].replace(/[*_`~]/g, '').replace(/\|/g, '—').trim();
        if (!text || seen.has(text.toLowerCase())) return;
        seen.add(text.toLowerCase());
        headingSelect.appendChild(new Option(`${'  '.repeat(Math.max(0, level - 1))}${text}`, text));
      });
      const targetHeading = String(preferredHeading || '').trim().toLowerCase();
      if (targetHeading) {
        const match = Array.from(headingSelect.options).find((o) => o.value.toLowerCase() === targetHeading);
        if (match) headingSelect.value = match.value;
      }
    } catch {}
  }
  $('pinLinkSelect')?.addEventListener('change', (event) => {
    loadPinDocumentHeadings(event.target.value || '');
  });
  $('addPinButton').addEventListener('click', () => {
    editingPinId = null;
    if ($('pinDialogKicker')) $('pinDialogKicker').textContent = 'MAP PIN';
    if ($('pinDialogTitle')) $('pinDialogTitle').textContent = 'Place a pin';
    if ($('placePinButton')) $('placePinButton').textContent = 'Choose map location';
    if ($('pinDialogHint')) $('pinDialogHint').hidden = false;
    $('pinName').value = '';
    if ($('pinColor')) $('pinColor').value = '#d85b52';
    $('pinLinkSelect').replaceChildren(new Option('Loading documents…', ''));
    if ($('pinLinkHeadingSelect')) $('pinLinkHeadingSelect').replaceChildren(new Option('Top of linked note', ''));
    if ($('pinLinkHeadingWrap')) $('pinLinkHeadingWrap').hidden = true;
    $('pinDocumentStatus').textContent = 'Loading documents…';
    pinDialog.showModal(); $('pinName').focus();
    loadPinDocuments();
  });
  $('closePinDialog').addEventListener('click', () => { editingPinId = null; pinDialog.close(); });
  $('cancelPinDialog').addEventListener('click', () => { editingPinId = null; pinDialog.close(); });
  pinDialog?.addEventListener('close', () => { editingPinId = null; });
  $('pinForm').addEventListener('submit', (event) => {
    event.preventDefault();
    const name = $('pinName').value.trim();
    if (!name) { $('pinName').focus(); return; }
    const basePath = $('pinLinkSelect').value || '';
    const heading = basePath ? String($('pinLinkHeadingSelect')?.value || '').replace(/[\[\]#|\r\n]/g, ' ').trim() : '';
    const linkPath = basePath ? (heading ? `${basePath}#${heading}` : basePath) : '';
    const color = $('pinColor')?.value || '#d85b52';
    if (editingPinId) {
      const existing = scene.markers.find((m) => m.id === editingPinId);
      if (existing) {
        existing.name = name.slice(0, 48);
        existing.linkPath = linkPath;
        existing.color = color;
        render(); updateDeleteButton(); saveSoon();
        status(`Updated pin: ${existing.name}.`);
      }
      editingPinId = null;
      pinDialog.close();
      return;
    }
    pendingPin = { name: name.slice(0, 48), linkPath, color };
    pinDialog.close(); setMode('place-pin');
  });
  const markerEditDialog = $('markerEditDialog');
  $('closeMarkerEditDialog')?.addEventListener('click', () => { editingGenericMarkerId = null; markerEditDialog?.close(); });
  $('cancelMarkerEditDialog')?.addEventListener('click', () => { editingGenericMarkerId = null; markerEditDialog?.close(); });
  markerEditDialog?.addEventListener('close', () => { editingGenericMarkerId = null; });
  $('markerEditForm')?.addEventListener('submit', (event) => {
    event.preventDefault();
    const marker = scene.markers.find((m) => m.id === editingGenericMarkerId);
    if (marker) {
      marker.name = String($('editMarkerName')?.value || '').trim().slice(0, 48);
      if ((marker.kind === 'shape' || marker.kind === 'object') && $('editMarkerShowLabel')) {
        marker.showLabel = Boolean($('editMarkerShowLabel').checked);
      }
      if (marker.kind === 'shape' && $('editMarkerShape')) marker.shape = $('editMarkerShape').value || marker.shape;
      if (marker.kind === 'object' && $('editMarkerIcon')) {
        const nextIcon = String($('editMarkerIcon').value || '').trim();
        if (nextIcon) marker.icon = nextIcon;
      }
      if (['shape', 'object'].includes(marker.kind) && $('editMarkerColor')) {
        marker.color = $('editMarkerColor').value;
      }
      if (['shape', 'object'].includes(marker.kind) && $('editMarkerOpacity')) {
        marker.opacity = Math.max(0, Math.min(100, Number($('editMarkerOpacity').value))) / 100;
      }
      render(); updateSelectedColorControl(); updateDeleteButton(); saveSoon();
      status(`Updated ${marker.kind}.`);
    }
    editingGenericMarkerId = null;
    markerEditDialog?.close();
  });
  $('editMarkerOpacity')?.addEventListener('input', (event) => {
    const out = $('editMarkerOpacityValue');
    if (out) out.textContent = `${Math.round(Number(event.target.value))}%`;
  });
  function openMarkerEditor(marker) {
    if (!marker || hostGM()?.lan?.me?.role === 'player') return;
    selectedId = marker.id;
    updateSelectedColorControl();
    updateDeleteButton();
    render();
    if (marker.kind === 'token') {
      editingTokenId = marker.id;
      $('tokenName').value = marker.name || '';
      $('tokenKind').value = ['person', 'monster', 'custom'].includes(marker.tokenKind) ? marker.tokenKind : 'person';
      $('tokenColor').value = normalizeTokenColor(marker.color);
      if ($('tokenHidden')) $('tokenHidden').checked = Boolean(marker.hidden);
      if (marker.image || marker.imageAssetPath) {
        const assetPath = String(marker.imageAssetPath || '').trim().replace(/^data\//i, '');
        selectedTokenImage = {
          source: assetPath ? 'existing' : 'local',
          assetPath,
          previewUrl: marker.image || '',
          label: assetPath ? (assetPath.split('/').pop() || assetPath) : 'Current image',
        };
      } else {
        selectedTokenImage = null;
      }
      updateTokenPortraitPreview();
      updateTokenDialogHeader();
      loadTokenLinkChoices(marker.sourcePath || '');
      tokenDialog.showModal();
      return;
    }
    if (marker.kind === 'pin') {
      editingPinId = marker.id;
      if ($('pinDialogKicker')) $('pinDialogKicker').textContent = 'EDIT MAP PIN';
      if ($('pinDialogTitle')) $('pinDialogTitle').textContent = 'Edit pin';
      if ($('placePinButton')) $('placePinButton').textContent = 'Save changes';
      if ($('pinDialogHint')) $('pinDialogHint').hidden = true;
      $('pinName').value = marker.name || '';
      if ($('pinColor')) $('pinColor').value = normalizeTokenColor(marker.color, '#d85b52');
      $('pinLinkSelect').replaceChildren(new Option('Loading documents…', ''));
      if ($('pinLinkHeadingSelect')) $('pinLinkHeadingSelect').replaceChildren(new Option('Top of linked note', ''));
      if ($('pinLinkHeadingWrap')) $('pinLinkHeadingWrap').hidden = true;
      $('pinDocumentStatus').textContent = 'Loading documents…';
      pinDialog.showModal(); $('pinName').focus();
      loadPinDocuments(marker.linkPath || '');
      return;
    }
    if (!markerEditDialog) return;
    editingGenericMarkerId = marker.id;
    const isShape = marker.kind === 'shape';
    const isObject = marker.kind === 'object';
    if ($('markerEditKicker')) $('markerEditKicker').textContent = `EDIT ${String(marker.kind || 'MARKER').toUpperCase()}`;
    if ($('markerEditTitle')) $('markerEditTitle').textContent = isShape ? 'Edit shape' : isObject ? 'Edit object' : 'Edit template';
    if ($('editMarkerName')) $('editMarkerName').value = marker.name || '';
    if ($('editMarkerShowLabelWrap')) $('editMarkerShowLabelWrap').hidden = !(isShape || isObject);
    if ($('editMarkerShowLabel')) $('editMarkerShowLabel').checked = Boolean(marker.showLabel);
    if ($('editMarkerShapeWrap')) $('editMarkerShapeWrap').hidden = !isShape;
    if ($('editMarkerIconWrap')) $('editMarkerIconWrap').hidden = !isObject;
    if ($('editMarkerColorWrap')) $('editMarkerColorWrap').hidden = !(isShape || isObject);
    if ($('editMarkerOpacityWrap')) $('editMarkerOpacityWrap').hidden = !(isShape || isObject);
    if ($('editMarkerAppearanceRow')) $('editMarkerAppearanceRow').hidden = !(isShape || isObject);
    if (isShape && $('editMarkerShape')) $('editMarkerShape').value = marker.shape || 'circle';
    if (isObject && $('editMarkerIcon')) $('editMarkerIcon').value = marker.icon || '';
    if ((isShape || isObject) && $('editMarkerColor')) {
      $('editMarkerColor').value = normalizeTokenColor(marker.color, isShape ? '#e3bd5b' : '#ffffff');
    }
    if ((isShape || isObject) && $('editMarkerOpacity')) {
      const pct = Math.round(markerOpacity(marker) * 100);
      $('editMarkerOpacity').value = String(pct);
      if ($('editMarkerOpacityValue')) $('editMarkerOpacityValue').textContent = `${pct}%`;
    }
    markerEditDialog.showModal();
    $('editMarkerName')?.focus();
  }
  async function openPinDocument(marker) {
    if (!marker?.linkPath) return;
    try {
      const gm = hostGM();
      const sidebar = gm?.sidebarData;
      if (typeof sidebar?.openDocument !== 'function') throw new Error('Document links are unavailable outside the GM app.');
      const raw = String(marker.linkPath).trim();
      const hashIdx = raw.indexOf('#');
      const path = (hashIdx >= 0 ? raw.slice(0, hashIdx) : raw).trim();
      const heading = hashIdx >= 0 ? raw.slice(hashIdx + 1).trim() : '';
      if (!path) return;
      gm?.ui?.setSidebarTab?.('current');
      await sidebar.openDocument(path);
      if (!heading || typeof sidebar?.scrollToHeading !== 'function') return;
      const tryScroll = (attempts = 6) => {
        if (sidebar.scrollToHeading(heading)) return;
        if (attempts > 0) window.setTimeout(() => tryScroll(attempts - 1), 60);
      };
      requestAnimationFrame(() => tryScroll());
    } catch (error) {
      window.alert(`Could not open the linked document: ${error?.message || error}`);
    }
  }
  const TOKEN_POPOVER_OFFSET_KEY = 'gm-map-token-popover-offset-v1';
  let savedTokenPopoverOffset = (() => {
    try {
      const parsed = JSON.parse(localStorage.getItem(TOKEN_POPOVER_OFFSET_KEY) || 'null');
      if (parsed && Number.isFinite(parsed.dx) && Number.isFinite(parsed.dy)) return parsed;
    } catch {}
    return null;
  })();
  let dismissedTokenPopoverId = null;
  let draggedTokenPopoverId = null;
  function positionTokenQuickPopover(selected, { force = false } = {}) {
    const popover = $('tokenQuickPopover');
    if (!popover || popover.hidden || !selected || !canvas || !W || !H) return;
    if (!force && draggedTokenPopoverId === selected.id) return;
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const screenX = rect.left + (Number(selected.x || 0) / W) * rect.width;
    const screenY = rect.top + (Number(selected.y || 0) / H) * rect.height;
    const margin = 12;
    const popW = popover.offsetWidth || 210;
    const popH = popover.offsetHeight || 110;
    let left, top;
    if (!force && savedTokenPopoverOffset) {
      const relLeft = screenX + savedTokenPopoverOffset.dx;
      const relTop = screenY + savedTokenPopoverOffset.dy;
      const fitsOnScreen =
        relLeft >= margin &&
        relTop >= margin &&
        relLeft + popW <= window.innerWidth - margin &&
        relTop + popH <= window.innerHeight - margin;
      if (fitsOnScreen) {
        left = relLeft;
        top = relTop;
      }
    }
    if (left === undefined || top === undefined) {
      const markerRadiusPx = ((Number(selected.size) || scene.grid.spacing || 40) * 0.55 / W) * rect.width;
      const gap = Math.max(12, Math.min(28, markerRadiusPx + 8));
      left = screenX + gap;
      if (left + popW > window.innerWidth - margin) {
        left = screenX - gap - popW;
      }
      left = Math.max(margin, Math.min(window.innerWidth - popW - margin, left));
      top = Math.max(margin, Math.min(window.innerHeight - popH - margin, screenY - popH / 2));
    }
    popover.style.left = `${Math.round(left)}px`;
    popover.style.top = `${Math.round(top)}px`;
    popover.style.bottom = 'auto';
  }

  function updateTokenQuickPopover() {
    const popover = $('tokenQuickPopover');
    if (!popover) return;
    if (dismissedTokenPopoverId && dismissedTokenPopoverId !== selectedId) dismissedTokenPopoverId = null;
    if (draggedTokenPopoverId && draggedTokenPopoverId !== selectedId) draggedTokenPopoverId = null;
    const selected = scene.markers.find((marker) => marker.id === selectedId);
    if (!selected || dismissedTokenPopoverId === selected.id || document.documentElement.classList.contains('display-mode')) {
      popover.hidden = true;
      return;
    }
    const isLinkedToken = selected.kind === 'token' && Boolean(selected.sourcePath);
    const nameEl = $('tokenQuickName');
    const linkedRow = $('tokenQuickLinkedActions');
    const divider = $('tokenQuickDivider');
    const shakenBtn = $('tokenQuickShaken');
    const openBtn = $('tokenQuickOpen');
    const fallbackName = selected.shape
      ? `${String(selected.shape).charAt(0).toUpperCase()}${String(selected.shape).slice(1)}`
      : (selected.kind === 'pin' ? 'Map pin' : (selected.kind === 'object' ? 'Object' : 'Token'));
    if (nameEl) nameEl.textContent = selected.name || selected.label || fallbackName;
    if (linkedRow) linkedRow.hidden = !isLinkedToken;
    if (divider) divider.hidden = !isLinkedToken;
    if (isLinkedToken) {
      const isPlayer = hostGM()?.lan?.me?.role === 'player';
      const statuses = getTokenStatuses(selected);
      const isShaken = statuses.some((item) => String(item.id || '').toLowerCase() === 'shaken');
      if (shakenBtn) {
        shakenBtn.classList.toggle('is-active', isShaken);
        shakenBtn.setAttribute('aria-pressed', String(isShaken));
        shakenBtn.textContent = isShaken ? '⚡ Shaken ✓' : '⚡ Shaken';
        shakenBtn.disabled = isPlayer;
        shakenBtn.title = isPlayer ? 'Only the GM can toggle token status' : (isShaken ? 'Remove Shaken status' : 'Mark token as Shaken');
      }
      if (openBtn) {
        openBtn.disabled = typeof hostGM()?.sidebarData?.openDocument !== 'function';
      }
    }
    popover.hidden = false;
    positionTokenQuickPopover(selected);
  }
  (() => {
    const popover = $('tokenQuickPopover');
    if (!popover) return;
    let dragging = null;
    const onMove = (event) => {
      if (!dragging || event.pointerId !== dragging.pointerId) return;
      event.preventDefault();
      const margin = 12;
      const popW = popover.offsetWidth || 210;
      const popH = popover.offsetHeight || 110;
      const left = Math.max(margin, Math.min(window.innerWidth - popW - margin, event.clientX - dragging.offsetX));
      const top = Math.max(margin, Math.min(window.innerHeight - popH - margin, event.clientY - dragging.offsetY));
      popover.style.left = `${Math.round(left)}px`;
      popover.style.top = `${Math.round(top)}px`;
      popover.style.bottom = 'auto';
      draggedTokenPopoverId = selectedId;
    };
    const endDrag = (event) => {
      if (!dragging || (event?.pointerId !== undefined && event.pointerId !== dragging.pointerId)) return;
      try { popover.releasePointerCapture?.(dragging.pointerId); } catch {}
      popover.classList.remove('is-dragging');
      document.body.classList.remove('is-dragging-token-popover');
      document.documentElement.style.cursor = '';
      window.removeEventListener('pointermove', onMove, true);
      window.removeEventListener('pointerup', endDrag, true);
      window.removeEventListener('pointercancel', endDrag, true);
      const selected = scene.markers.find((marker) => marker.id === selectedId);
      const rect = canvas?.getBoundingClientRect();
      if (selected && rect?.width && rect?.height) {
        const screenX = rect.left + (Number(selected.x || 0) / W) * rect.width;
        const screenY = rect.top + (Number(selected.y || 0) / H) * rect.height;
        const popRect = popover.getBoundingClientRect();
        savedTokenPopoverOffset = {
          dx: Math.round(popRect.left - screenX),
          dy: Math.round(popRect.top - screenY),
        };
        try { localStorage.setItem(TOKEN_POPOVER_OFFSET_KEY, JSON.stringify(savedTokenPopoverOffset)); } catch {}
      }
      dragging = null;
    };
    popover.addEventListener('pointerdown', (event) => {
      if (event.button !== 0 || event.target.closest('button, input, select, textarea, label, a')) return;
      event.preventDefault();
      event.stopPropagation();
      const rect = popover.getBoundingClientRect();
      dragging = {
        pointerId: event.pointerId,
        offsetX: event.clientX - rect.left,
        offsetY: event.clientY - rect.top,
      };
      draggedTokenPopoverId = selectedId;
      popover.classList.add('is-dragging');
      document.body.classList.add('is-dragging-token-popover');
      document.documentElement.style.cursor = 'move';
      try { popover.setPointerCapture?.(event.pointerId); } catch {}
      window.addEventListener('pointermove', onMove, true);
      window.addEventListener('pointerup', endDrag, true);
      window.addEventListener('pointercancel', endDrag, true);
    });
  })();
  // Make all map modal edit dialogs draggable by their header (resets on close or double-click).
  function makeDialogDraggable(dialog) {
    const header = dialog?.querySelector('header');
    if (!dialog || !header) return;
    let dragging = null;
    const resetPos = () => {
      dialog.classList.remove('is-dragged');
      dialog.style.left = '';
      dialog.style.top = '';
    };
    const onMove = (event) => {
      if (!dragging || event.pointerId !== dragging.pointerId) return;
      event.preventDefault();
      const margin = 8;
      const w = dialog.offsetWidth || 360;
      const h = dialog.offsetHeight || 200;
      const left = Math.max(margin, Math.min(window.innerWidth - w - margin, event.clientX - dragging.offsetX));
      const top = Math.max(margin, Math.min(window.innerHeight - h - margin, event.clientY - dragging.offsetY));
      dialog.style.left = `${Math.round(left)}px`;
      dialog.style.top = `${Math.round(top)}px`;
    };
    const endDrag = (event) => {
      if (!dragging || (event?.pointerId !== undefined && event.pointerId !== dragging.pointerId)) return;
      try { header.releasePointerCapture?.(dragging.pointerId); } catch {}
      document.documentElement.style.cursor = '';
      window.removeEventListener('pointermove', onMove, true);
      window.removeEventListener('pointerup', endDrag, true);
      window.removeEventListener('pointercancel', endDrag, true);
      dragging = null;
    };
    header.addEventListener('dblclick', (event) => {
      if (event.target.closest('button, input, select, a')) return;
      resetPos();
    });
    header.addEventListener('pointerdown', (event) => {
      if (event.button !== 0 || event.target.closest('button, input, select, a')) return;
      event.preventDefault();
      const rect = dialog.getBoundingClientRect();
      dialog.classList.add('is-dragged');
      dialog.style.left = `${Math.round(rect.left)}px`;
      dialog.style.top = `${Math.round(rect.top)}px`;
      dragging = {
        pointerId: event.pointerId,
        offsetX: event.clientX - rect.left,
        offsetY: event.clientY - rect.top,
      };
      document.documentElement.style.cursor = 'move';
      try { header.setPointerCapture?.(event.pointerId); } catch {}
      window.addEventListener('pointermove', onMove, true);
      window.addEventListener('pointerup', endDrag, true);
      window.addEventListener('pointercancel', endDrag, true);
    });
    dialog.addEventListener('close', resetPos);
  }
  document.querySelectorAll('dialog.token-dialog').forEach(makeDialogDraggable);
  workspace?.addEventListener('scroll', () => {
    const selected = scene.markers.find((marker) => marker.id === selectedId);
    if (selected) positionTokenQuickPopover(selected);
  }, { passive: true });
  window.addEventListener('resize', () => {
    const selected = scene.markers.find((marker) => marker.id === selectedId);
    if (selected) positionTokenQuickPopover(selected);
  });

  // Shared dropdown popover controller for single-row Tokens & Atmosphere bars.
  const dropdownPopovers = [
    { btn: $('mapSetupDropdownBtn'), pop: $('mapSetupPopover'), closeSelector: null },
    { btn: $('tokenShapesDropdownBtn'), pop: $('tokenShapesPopover'), closeSelector: '[data-marker]' },
    { btn: $('tokenObjectsDropdownBtn'), pop: $('tokenObjectsPopover'), closeSelector: 'button' },
    { btn: $('atmosphereAudioDropdownBtn'), pop: $('atmosphereAudioPopover'), closeSelector: null },
    { btn: $('mapFxDropdownBtn'), pop: $('mapFxPopover'), closeSelector: 'button' },
    { btn: $('sfxDropdownBtn'), pop: $('sfxPopover'), closeSelector: null },
  ].filter((entry) => entry.btn && entry.pop);

  const mobileControlsToggle = $('mapMobileControlsToggle');
  const mapToolbarEl = document.querySelector('.map-toolbar');
  if (mobileControlsToggle && mapToolbarEl) {
    mobileControlsToggle.addEventListener('click', () => {
      const expanded = mapToolbarEl.classList.toggle('is-mobile-expanded');
      mobileControlsToggle.setAttribute('aria-expanded', String(expanded));
      mobileControlsToggle.textContent = expanded ? 'Tools ▴' : 'Tools ▾';
    });
  }

  let sheetBackdrop = document.querySelector('.map-sheet-backdrop');
  if (!sheetBackdrop) {
    sheetBackdrop = document.createElement('div');
    sheetBackdrop.className = 'map-sheet-backdrop';
    sheetBackdrop.hidden = true;
    document.body.appendChild(sheetBackdrop);
  }
  const syncSheetBackdrop = () => {
    const anyOpen = dropdownPopovers.some(({ pop }) => !pop.hidden);
    sheetBackdrop.hidden = !anyOpen;
  };
  sheetBackdrop.addEventListener('click', () => closeAllDropdownPopovers());

  const closeAllDropdownPopovers = (exceptPop = null) => {
    dropdownPopovers.forEach(({ btn, pop }) => {
      if (pop === exceptPop) return;
      pop.hidden = true;
      btn.setAttribute('aria-expanded', 'false');
    });
    syncSheetBackdrop();
  };
  dropdownPopovers.forEach(({ btn, pop, closeSelector }) => {
    btn.addEventListener('click', (event) => {
      event.stopPropagation();
      const willOpen = pop.hidden;
      closeAllDropdownPopovers(willOpen ? pop : null);
      pop.hidden = !willOpen;
      btn.setAttribute('aria-expanded', String(willOpen));
      syncSheetBackdrop();
    });
    if (closeSelector) {
      pop.addEventListener('click', (event) => {
        if (event.target.closest(closeSelector)) closeAllDropdownPopovers();
      });
    }
  });
  document.addEventListener('click', (event) => {
    if (!event.target.closest?.('.tokens-dropdown-wrap')) closeAllDropdownPopovers();
  });
  window.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') closeAllDropdownPopovers();
  });
  $('tokenQuickClose')?.addEventListener('click', () => {
    dismissedTokenPopoverId = selectedId;
    updateTokenQuickPopover();
  });
  $('tokenQuickOpen')?.addEventListener('click', () => {
    const selected = scene.markers.find((marker) => marker.id === selectedId);
    if (!selected?.sourcePath) return;
    hostGM()?.ui?.setSidebarTab?.('current');
    hostGM()?.sidebarData?.openDocument?.(selected.sourcePath)?.catch?.(() => {});
  });
  $('tokenQuickShaken')?.addEventListener('click', async () => {
    const selected = scene.markers.find((marker) => marker.id === selectedId);
    if (!selected?.sourcePath || hostGM()?.lan?.me?.role === 'player') return;
    const docPath = String(selected.sourcePath).trim().replace(/^\.\//, '').replace(/^data\//i, '');
    const norm = normalizeDocPath(docPath);
    const current = getTokenStatuses(selected);
    const wasShaken = current.some((item) => String(item.id || '').toLowerCase() === 'shaken');
    const nextIsShaken = !wasShaken;
    const nextList = nextIsShaken
      ? [...current, { id: 'shaken', count: 1 }]
      : current.filter((item) => String(item.id || '').toLowerCase() !== 'shaken');
    tokenStatusesByPath.set(norm, nextList);
    if (selected.name) tokenStatusesByName.set(String(selected.name).trim().toLowerCase(), nextList);
    render();
    ensureAnimationLoop();
    updateTokenQuickPopover();
    const gm = hostGM();
    const sidebar = gm?.sidebarData;
    const hostWin = (() => {
      try { return window.parent !== window ? window.parent : window.opener; } catch { return null; }
    })();
    try {
      let saved = false;
      if (typeof sidebar?.updateInitiativeStatuses === 'function') {
        saved = Boolean(await sidebar.updateInitiativeStatuses(docPath, nextList));
      } else if (typeof sidebar?.updateInitiativeTask === 'function') {
        saved = Boolean(await sidebar.updateInitiativeTask(docPath, 'Shaken', nextIsShaken));
      } else {
        status('Could not update Shaken status: character sheet link is unavailable.');
        return;
      }
      if (!saved) {
        status(`Could not save Shaken status to ${selected.name || docPath}. Check that the data folder is connected and writable.`);
        refreshTokenStatuses();
        return;
      }
      gm?.tools?.sendMessage?.({
        type: 'gm-initiative-statuses-changed',
        path: docPath,
        statuses: nextList,
      });
      hostWin?.dispatchEvent?.(new CustomEvent('gm-active-document-statuses-changed', {
        detail: { path: docPath, statuses: nextList },
      }));
      status(`${selected.name || 'Token'} is now ${nextIsShaken ? 'Shaken' : 'no longer Shaken'}.`);
      refreshTokenStatuses();
    } catch (error) {
      status(`Could not update Shaken status: ${error?.message || error}`);
      refreshTokenStatuses();
    }
  });
  function updateDeleteButton() {
    const selected = scene.markers.find((marker) => marker.id === selectedId);
    $('deleteMarker').disabled = !selected;
    const isPlayer = hostGM()?.lan?.me?.role === 'player';
    const hiddenBtn = $('tokenQuickHidden');
    if (hiddenBtn) {
      const isHidden = Boolean(selected?.hidden);
      hiddenBtn.disabled = !selected || isPlayer;
      hiddenBtn.classList.toggle('is-active', isHidden);
      hiddenBtn.setAttribute('aria-pressed', String(isHidden));
      hiddenBtn.textContent = isHidden ? '🙈 Show' : '👁 Hide';
      hiddenBtn.title = isPlayer ? 'Only the GM can hide or show tokens' : (isHidden ? 'Show this token to players and Display' : 'Hide this token from players and Display');
    }
    const renameBtn = $('renameMarker');
    if (renameBtn) renameBtn.disabled = !selected || isPlayer;
    updateSelectedColorControl();
    $('rotateSelectedTemplate').disabled = selected?.kind !== 'template' || selected.templateType !== 'cone';
    $('removeSelectedTemplate').disabled = selected?.kind !== 'template';
    updateTokenQuickPopover();
  }
  function updateSelectedColorControl() {
    const marker = scene.markers.find((item) => item.id === selectedId);
    const input = $('selectedMarkerColor');
    const opacityInput = $('selectedMarkerOpacity');
    const opacityOutput = $('selectedMarkerOpacityValue');
    const label = input.closest('label');
    const isPlayer = hostGM()?.lan?.me?.role === 'player';
    const editable = !isPlayer && marker && ['token', 'shape', 'object', 'pin'].includes(marker.kind);
    const opacityEditable = !isPlayer && marker && ['shape', 'object'].includes(marker.kind);
    input.disabled = isPlayer;
    if (label) label.title = isPlayer
      ? 'Only the GM can change shape colors'
      : editable
        ? `Change the selected ${marker.kind} color (also used for new shapes)`
        : 'Initial color for new shapes; select a token, shape, object, or pin to recolor it';
    if (editable) input.value = normalizeTokenColor(marker.color, marker.kind === 'token' ? '#497fb9' : marker.kind === 'shape' ? '#e3bd5b' : marker.kind === 'pin' ? '#d85b52' : '#ffffff');
    if (opacityInput) {
      opacityInput.disabled = isPlayer || Boolean(marker && !opacityEditable);
      if (opacityEditable) {
        const pct = Math.round(markerOpacity(marker) * 100);
        opacityInput.value = String(pct);
        if (opacityOutput) opacityOutput.textContent = `${pct}%`;
      } else if (opacityOutput) {
        opacityOutput.textContent = `${Math.round(Number(opacityInput.value || 100))}%`;
      }
    }
  }
  function applySelectedMarkerColor(event) {
    const marker = scene.markers.find((item) => item.id === selectedId);
    if (!marker || !['token', 'shape', 'object', 'pin'].includes(marker.kind)) return;
    marker.color = event.target.value; render(); saveSoon();
  }
  function applySelectedMarkerOpacity(event) {
    const pct = Math.max(0, Math.min(100, Number(event.target.value)));
    const opacityOutput = $('selectedMarkerOpacityValue');
    if (opacityOutput) opacityOutput.textContent = `${Math.round(pct)}%`;
    const marker = scene.markers.find((item) => item.id === selectedId);
    if (!marker || !['shape', 'object'].includes(marker.kind)) return;
    marker.opacity = pct / 100;
    render(); saveSoon();
  }
  $('selectedMarkerColor').addEventListener('input', applySelectedMarkerColor);
  $('selectedMarkerColor').addEventListener('change', applySelectedMarkerColor);
  $('selectedMarkerOpacity')?.addEventListener('input', applySelectedMarkerOpacity);
  $('selectedMarkerOpacity')?.addEventListener('change', applySelectedMarkerOpacity);
  $('selectedMarkerColor').closest('label')?.addEventListener('click', () => {
    if ($('selectedMarkerColor').disabled) {
      status('Only the GM can change shape colors.');
    }
  });
  function removeSelectedMarker() {
    scene.markers = scene.markers.filter((marker) => marker.id !== selectedId); selectedId = null; render(); updateDeleteButton(); updateEmptyHint(); saveImmediately();
  }
  $('tokenQuickHidden')?.addEventListener('click', () => {
    const marker = scene.markers.find((item) => item.id === selectedId);
    if (!marker || hostGM()?.lan?.me?.role === 'player') return;
    marker.hidden = !marker.hidden;
    render(); updateDeleteButton(); saveSoon();
    status(`${marker.name || 'Marker'} is now ${marker.hidden ? 'hidden from players and Display' : 'visible to players and Display'}.`);
  });
  $('renameMarker')?.addEventListener('click', () => {
    const marker = scene.markers.find((item) => item.id === selectedId);
    if (!marker || hostGM()?.lan?.me?.role === 'player') return;
    openMarkerEditor(marker);
  });
  $('deleteMarker').addEventListener('click', removeSelectedMarker);
  $('removeSelectedTemplate').addEventListener('click', () => { if (scene.markers.find((marker) => marker.id === selectedId)?.kind === 'template') removeSelectedMarker(); });
  $('rotateSelectedTemplate').addEventListener('click', () => {
    const selected = scene.markers.find((marker) => marker.id === selectedId);
    if (selected?.kind !== 'template' || selected.templateType !== 'cone') return;
    selected.angle = (Number(selected.angle) || 0) + Math.PI / 4; render(); saveSoon();
  });
  $('clearTemplates').addEventListener('click', () => {
    const removedIds = new Set(scene.markers.filter((marker) => marker.kind === 'template').map((marker) => marker.id));
    if (!removedIds.size) return;
    scene.markers = scene.markers.filter((marker) => marker.kind !== 'template');
    if (removedIds.has(selectedId)) selectedId = null;
    render(); updateDeleteButton(); updateEmptyHint(); saveSoon(); status('Blast templates removed.');
  });
  window.addEventListener('keydown', (event) => { if ((event.key === 'Delete' || event.key === 'Backspace') && selectedId && !['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement.tagName)) { event.preventDefault(); $('deleteMarker').click(); } });

  function sceneDataApi() { return hostGM()?.data || null; }
  function syncSceneDataControls(message = '') {
    const data = sceneDataApi(), connection = data?.getStatus?.() || {}, connected = Boolean(connection.connected);
    $('saveScene').disabled = !connected || Boolean(connection.readOnly);
    if ($('openSceneDialogButton')) $('openSceneDialogButton').disabled = !connected;
    $('savedSceneSelect').disabled = !connected;
    $('refreshScenes').disabled = !connected;
    $('loadSceneButton').disabled = !connected || !$('savedSceneSelect').value;
    if ($('moveSceneButton')) $('moveSceneButton').disabled = !connected || Boolean(connection.readOnly) || !$('savedSceneSelect').value;
    $('renameSceneButton').disabled = !connected || Boolean(connection.readOnly) || !$('savedSceneSelect').value;
    $('deleteSceneButton').disabled = !connected || Boolean(connection.readOnly) || !$('savedSceneSelect').value;
    if (message) $('sceneDataStatus').textContent = message;
    else if (!connected) $('sceneDataStatus').textContent = 'Connect a data folder to save or load scenes.';
    else if (connection.readOnly) $('sceneDataStatus').textContent = 'Read-only data folder: you can load scenes, but cannot save.';
    else $('sceneDataStatus').textContent = `Scenes save in ${connection.name || 'the connected data folder'} / maps.`;
    updateSceneFileDirtyStatus();
    return { data, connection, connected };
  }
  function safeSceneSlug(value) {
    return String(value || '').trim().replace(/\.json$/i, '').toLowerCase()
      .replace(/[^a-z0-9._ -]+/g, '-')
      .replace(/[\s_]+/g, '-')
      .replace(/-+/g, '-')
      .replace(/^[.-]+|[.-]+$/g, '')
      .slice(0, 60);
  }
  function sceneImageName(value, fallback) {
    const slug = safeSceneSlug(value) || fallback;
    return `${slug.slice(0, 48)}.webp`;
  }
  async function copySceneImageToDataFolder(source, data, label, fallback) {
    if (!source) return '';
    if (/^images\//i.test(source)) return source;
    let url = source;
    if (!/^(?:data:|blob:|https?:)/i.test(url)) {
      url = await data.resolveAssetUrl?.(url);
      if (!url) throw new Error(`Could not locate ${label}.`);
    }
    const response = await fetch(url);
    if (!response.ok) throw new Error(`Could not read ${label} (HTTP ${response.status}).`);
    const blob = await response.blob();
    if (!blob.type.startsWith('image/')) throw new Error(`${label} is not an image file.`);
    const file = new File([blob], sceneImageName(fallback, 'map-image'), { type: blob.type });
    return data.importImageFile(file);
  }
  async function makeScenePortableForData(sceneCopy, data, sceneSlug) {
    const copied = new Map();
    const copy = async (source, key, fallback) => {
      if (!source) return '';
      if (/^images\//i.test(source)) return source;
      if (!copied.has(source)) copied.set(source, await copySceneImageToDataFolder(source, data, key, `${sceneSlug}-${fallback}`));
      return copied.get(source);
    };
    if (sceneCopy.background) {
      const existingDataImage = String(sceneCopy.backgroundAssetPath || '');
      sceneCopy.background = /^images\//i.test(existingDataImage)
        ? existingDataImage
        : await copy(sceneCopy.background, 'the map background', 'background');
      sceneCopy.backgroundAssetPath = /^images\//i.test(existingDataImage) ? existingDataImage : sceneCopy.background;
    } else {
      sceneCopy.backgroundAssetPath = '';
    }
    for (const marker of sceneCopy.markers || []) {
      if (marker.image) {
        const existingDataImage = String(marker.imageAssetPath || '').trim().replace(/^data\//i, '');
        if (/^images\//i.test(existingDataImage)) {
          marker.image = existingDataImage;
          marker.imageAssetPath = existingDataImage;
        } else {
          marker.image = await copy(marker.image, `the portrait for ${marker.name || 'a token'}`, `token-${marker.name || marker.id || 'portrait'}`);
          if (/^images\//i.test(String(marker.image || ''))) marker.imageAssetPath = marker.image;
        }
      } else {
        marker.imageAssetPath = '';
      }
    }
    return sceneCopy;
  }
  async function makeSceneUsableInBrowser(sceneCopy, data) {
    const restored = new Map();
    const restore = async (source, label) => {
      if (!source || /^(?:data:|blob:)/i.test(source)) return source;
      if (!restored.has(source)) {
        const url = /^(?:https?:)/i.test(source) ? source : await data.resolveAssetUrl?.(source);
        if (!url) throw new Error(`Could not locate ${label} in the connected data folder.`);
        const response = await fetch(url);
        if (!response.ok) throw new Error(`Could not load ${label} (HTTP ${response.status}).`);
        const blob = await response.blob();
        // Preserve the file bytes so saving a loaded scene reuses the existing
        // data/images asset instead of re-encoding it into a new duplicate.
        restored.set(source, await blobDataUrl(blob, source));
      }
      return restored.get(source);
    };
    if (sceneCopy.background) sceneCopy.background = await restore(sceneCopy.background, 'map background');
    for (const marker of sceneCopy.markers || []) {
      if (marker.image) {
        const rawPath = String(marker.image).trim().replace(/^data\//i, '');
        if (/^images\//i.test(rawPath)) marker.imageAssetPath = rawPath;
        marker.image = await restore(marker.image, `portrait for ${marker.name || 'a token'}`);
      }
    }
    return sceneCopy;
  }
  let allSavedScenePaths = [];
  let savedSceneFolders = ['maps'];
  let activeMapFolderFilter = '__all__';
  async function moveSavedSceneToFolder(oldPath, targetFolder) {
    const { data, connection, connected } = syncSceneDataControls();
    if (!connected || connection.readOnly || typeof data?.renameFile !== 'function') return;
    const cleanOld = String(oldPath || '').replace(/^data\//i, '');
    const fileName = cleanOld.split('/').pop();
    const oldParent = cleanOld.split('/').slice(0, -1).join('/');
    if (!fileName || oldParent === targetFolder) return;
    const destPath = `${targetFolder}/${fileName}`;
    try {
      await data.createDirectory?.(targetFolder);
      if (await data.readFile?.(destPath) !== null) {
        const replace = await confirmMapAction({
          title: 'Replace saved map',
          message: `A map file already exists at ${destPath}. Replace it?`,
          confirmLabel: 'Replace',
          danger: true,
        });
        if (!replace) return;
      }
      await data.renameFile(cleanOld, destPath);
      if (loadedScenePath === cleanOld) {
        scene.scenePath = destPath;
        syncLoadedSceneMeta();
        saveSoon();
      }
      await refreshSavedScenes();
      if (activeMapFolderFilter === '__all__' || destPath.startsWith(`${activeMapFolderFilter}/`)) {
        $('savedSceneSelect').value = destPath;
        populateSavedSceneSelect(destPath);
      } else {
        populateSavedSceneSelect();
      }
      syncSceneDataControls(`Moved map to ${targetFolder}/`);
    } catch (error) {
      syncSceneDataControls(`Could not move map: ${error?.message || error}`);
    }
  }
  function openMapFolderMoveDialog(scenePath) {
    const currentFolder = String(scenePath || '').replace(/^data\//i, '').split('/').slice(0, -1).join('/') || 'maps';
    return new Promise((resolve) => {
      document.getElementById('mapFolderMoveDialog')?.remove();
      const dlg = document.createElement('dialog');
      dlg.id = 'mapFolderMoveDialog';
      dlg.className = 'token-dialog';
      dlg.style.width = 'min(380px, 92vw)';
      const form = document.createElement('form');
      form.method = 'dialog';
      const header = document.createElement('header');
      header.innerHTML = '<div><span class="map-kicker">MOVE MAP</span><h2>Choose destination folder</h2></div>';
      const closeX = document.createElement('button');
      closeX.type = 'button';
      closeX.className = 'dialog-close';
      closeX.textContent = '×';
      closeX.addEventListener('click', () => dlg.close('cancel'));
      header.appendChild(closeX);
      const list = document.createElement('div');
      list.className = 'open-scene-tree-list';
      list.style.maxHeight = '40vh';
      let picked = currentFolder;
      const renderChoices = () => {
        list.replaceChildren();
        savedSceneFolders.forEach((folder) => {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'open-scene-folder-item';
          btn.style.setProperty('--depth', String(Math.max(0, folder.split('/').length - 1)));
          if (folder === picked) btn.classList.add('is-active');
          const name = folder.split('/').pop() || folder;
          btn.textContent = `📁 ${name}${folder === currentFolder ? ' (current)' : ''}`;
          btn.addEventListener('click', () => { picked = folder; renderChoices(); });
          btn.addEventListener('dblclick', () => dlg.close('ok'));
          list.appendChild(btn);
        });
      };
      renderChoices();
      const footer = document.createElement('footer');
      const cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'tool-button';
      cancelBtn.textContent = 'Cancel';
      cancelBtn.addEventListener('click', () => dlg.close('cancel'));
      const moveBtn = document.createElement('button');
      moveBtn.type = 'submit';
      moveBtn.className = 'tool-button primary';
      moveBtn.textContent = 'Move here';
      footer.append(cancelBtn, moveBtn);
      form.append(header, list, footer);
      dlg.appendChild(form);
      form.addEventListener('submit', (e) => { e.preventDefault(); dlg.close('ok'); });
      dlg.addEventListener('close', () => {
        const res = dlg.returnValue === 'ok' ? picked : '';
        dlg.remove();
        resolve(res);
      });
      document.body.appendChild(dlg);
      dlg.showModal();
    });
  }
  // Caches resolved thumbnail URLs/colors per saved map path; cleared whenever maps refresh or move.
  const scenePreviewCache = new Map();
  async function resolveScenePreview(path) {
    if (scenePreviewCache.has(path)) return scenePreviewCache.get(path);
    const data = sceneDataApi();
    if (!data || typeof data.readFile !== 'function') return { url: '', color: '' };
    try {
      const raw = await data.readFile(path);
      if (typeof raw !== 'string' || !raw.trim()) {
        const empty = { url: '', color: '' };
        scenePreviewCache.set(path, empty);
        return empty;
      }
      const parsed = JSON.parse(raw);
      const sceneObj = parsed?.scene && typeof parsed.scene === 'object' ? parsed.scene : parsed;
      const color = sceneObj?.backgroundColor ? normalizeTokenColor(sceneObj.backgroundColor, '') : '';
      const assetPath = String(sceneObj?.backgroundAssetPath || '').trim();
      const rawBg = String(sceneObj?.background || '').trim();
      let url = '';
      if (assetPath && typeof data.resolveAssetUrl === 'function') {
        try { url = String(await data.resolveAssetUrl(assetPath) || ''); } catch {}
      }
      if (!url && rawBg) {
        if (/^(?:data:|blob:|https?:)/i.test(rawBg)) {
          url = rawBg;
        } else if (typeof data.resolveAssetUrl === 'function') {
          try { url = String(await data.resolveAssetUrl(rawBg) || ''); } catch {}
        }
      }
      const result = { url, color };
      scenePreviewCache.set(path, result);
      return result;
    } catch {
      const fallback = { url: '', color: '' };
      scenePreviewCache.set(path, fallback);
      return fallback;
    }
  }
  function populateSavedSceneSelect(preferredValue = '') {
    const select = $('savedSceneSelect');
    const listEl = $('savedSceneList');
    const headingEl = $('savedSceneListHeading');
    if (!select) return;
    const data = sceneDataApi(), connection = data?.getStatus?.() || {};
    const canWrite = Boolean(connection.connected) && !connection.readOnly;
    const previous = preferredValue || select.value;
    let filtered = allSavedScenePaths;
    if (activeMapFolderFilter !== '__all__') {
      const prefix = `${activeMapFolderFilter}/`;
      filtered = filtered.filter((p) => p.startsWith(prefix));
    }
    if (headingEl) {
      headingEl.textContent = activeMapFolderFilter === '__all__' ? 'All maps' : `${activeMapFolderFilter}/`;
    }
    select.replaceChildren();
    if (!filtered.length) select.appendChild(new Option('No saved scenes in this folder', ''));
    if (listEl) listEl.replaceChildren();
    filtered.forEach((path) => {
      const rel = path.replace(/^maps\//i, '').replace(/\.json$/i, '');
      const label = activeMapFolderFilter === '__all__'
        ? rel.split('/').map((part) => part.replace(/[-_]+/g, ' ')).join(' / ')
        : (path.split('/').pop() || rel).replace(/\.json$/i, '').replace(/[-_]+/g, ' ');
      select.appendChild(new Option(label, path));
      if (listEl) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'open-scene-map-item';
        btn.dataset.path = path;
        btn.setAttribute('role', 'option');
        btn.title = path;

        const thumb = document.createElement('div');
        thumb.className = 'open-scene-thumb';
        const placeholder = document.createElement('span');
        placeholder.className = 'open-scene-thumb-placeholder';
        placeholder.setAttribute('aria-hidden', 'true');
        placeholder.textContent = '🗺';
        thumb.appendChild(placeholder);

        const nameEl = document.createElement('span');
        nameEl.className = 'open-scene-card-name';
        nameEl.textContent = label;

        btn.append(thumb, nameEl);

        resolveScenePreview(path).then((preview) => {
          if (!btn.isConnected || !preview) return;
          if (preview.color) thumb.style.background = preview.color;
          if (!preview.url) return;
          const img = document.createElement('img');
          img.alt = '';
          img.loading = 'lazy';
          img.addEventListener('load', () => { placeholder.hidden = true; });
          img.addEventListener('error', () => { img.remove(); placeholder.hidden = false; });
          img.src = preview.url;
          thumb.appendChild(img);
        }).catch(() => {});

        if (canWrite) {
          btn.draggable = true;
          btn.addEventListener('dragstart', (event) => {
            event.dataTransfer?.setData('text/gm-map-path', path);
            if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move';
          });
        }
        btn.addEventListener('click', () => {
          select.value = path;
          listEl.querySelectorAll('.open-scene-map-item').forEach((el) => el.classList.toggle('is-selected', el.dataset.path === path));
          syncSceneDataControls();
        });
        btn.addEventListener('dblclick', () => {
          select.value = path;
          $('loadSceneButton')?.click();
        });
        listEl.appendChild(btn);
      }
    });
    if (filtered.includes(previous)) select.value = previous;
    if (listEl) {
      if (!filtered.length) {
        const empty = document.createElement('div');
        empty.className = 'open-scene-empty';
        empty.textContent = 'No saved maps in this folder.';
        listEl.appendChild(empty);
      } else {
        listEl.querySelectorAll('.open-scene-map-item').forEach((el) => el.classList.toggle('is-selected', el.dataset.path === select.value));
      }
    }
    syncSceneDataControls();
  }
  function syncSavedSceneFolderSelect() {
    const folderSelect = $('savedSceneFolderSelect');
    const treeEl = $('savedSceneFolderTree');
    const data = sceneDataApi(), connection = data?.getStatus?.() || {};
    const canWrite = Boolean(connection.connected) && !connection.readOnly;
    const sorted = [...new Set(['maps', ...savedSceneFolders])].sort((a, b) => a.localeCompare(b));
    savedSceneFolders = sorted;
    if (folderSelect) {
      folderSelect.replaceChildren(new Option('All folders', '__all__'));
      sorted.forEach((folder) => {
        folderSelect.appendChild(new Option(`${folder}/`, folder));
      });
      folderSelect.value = (activeMapFolderFilter === '__all__' || sorted.includes(activeMapFolderFilter)) ? activeMapFolderFilter : '__all__';
      activeMapFolderFilter = folderSelect.value;
    }
    const moveFolderBtn = $('moveMapFolderButton');
    if (moveFolderBtn) {
      moveFolderBtn.disabled = !canWrite || activeMapFolderFilter === '__all__' || activeMapFolderFilter === 'maps' || !activeMapFolderFilter.startsWith('maps/');
    }
    if (treeEl) {
      treeEl.replaceChildren();
      const addTreeBtn = (label, value, depth, allowDrop) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'open-scene-folder-item';
        btn.style.setProperty('--depth', String(depth));
        btn.setAttribute('role', 'treeitem');
        if (value === activeMapFolderFilter) btn.classList.add('is-active');
        btn.textContent = label;
        btn.addEventListener('click', () => {
          activeMapFolderFilter = value;
          if (folderSelect) folderSelect.value = value;
          syncSavedSceneFolderSelect();
          populateSavedSceneSelect();
        });
        const isMovableFolder = allowDrop && canWrite && value !== 'maps' && value.startsWith('maps/');
        if (isMovableFolder) {
          btn.draggable = true;
          btn.title = 'Drag to move this folder inside another folder';
          btn.addEventListener('dragstart', (event) => {
            event.dataTransfer?.setData('text/gm-folder-path', value);
            if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move';
          });
        }
        if (allowDrop && canWrite) {
          btn.addEventListener('dragover', (event) => {
            event.preventDefault();
            btn.classList.add('is-drop-target');
          });
          btn.addEventListener('dragleave', () => btn.classList.remove('is-drop-target'));
          btn.addEventListener('drop', async (event) => {
            event.preventDefault();
            btn.classList.remove('is-drop-target');
            const draggedFolder = event.dataTransfer?.getData('text/gm-folder-path') || '';
            if (draggedFolder) {
              await moveMapFolderToParent(draggedFolder, value);
              return;
            }
            const draggedPath = event.dataTransfer?.getData('text/gm-map-path') || '';
            if (draggedPath) await moveSavedSceneToFolder(draggedPath, value);
          });
        }
        treeEl.appendChild(btn);
      };
      addTreeBtn('🗂 All folders', '__all__', 0, false);
      sorted.forEach((folder) => {
        const depth = Math.max(0, folder.split('/').length - 1);
        const name = folder.split('/').pop() || folder;
        addTreeBtn(`📁 ${name}`, folder, depth, true);
      });
    }
  }
  async function moveMapFolderToParent(oldFolder, targetParent) {
    const { data, connection, connected } = syncSceneDataControls();
    if (!connected || connection.readOnly || typeof data?.moveDirectory !== 'function') return;
    if (oldFolder === 'maps' || !oldFolder.startsWith('maps/')) return;
    if (targetParent !== 'maps' && !targetParent.startsWith('maps/')) return;
    if (targetParent === oldFolder || targetParent.startsWith(`${oldFolder}/`)) return;
    const folderName = oldFolder.split('/').pop();
    const oldParent = oldFolder.split('/').slice(0, -1).join('/');
    if (oldParent === targetParent) return;
    try {
      const res = await data.moveDirectory(oldFolder, targetParent);
      const newPath = res?.path || `${targetParent}/${folderName}`;
      if (loadedScenePath.startsWith(`${oldFolder}/`)) {
        scene.scenePath = `${newPath}${loadedScenePath.slice(oldFolder.length)}`;
        syncLoadedSceneMeta();
        saveSoon();
      }
      if (activeMapFolderFilter === oldFolder) activeMapFolderFilter = newPath;
      else if (activeMapFolderFilter.startsWith(`${oldFolder}/`)) activeMapFolderFilter = `${newPath}${activeMapFolderFilter.slice(oldFolder.length)}`;
      await refreshSavedScenes();
      syncSceneDataControls(`Moved folder to ${targetParent}/`);
    } catch (error) {
      syncSceneDataControls(`Could not move folder: ${error?.message || error}`);
    }
  }
  $('moveMapFolderButton')?.addEventListener('click', async () => {
    const oldFolder = activeMapFolderFilter;
    if (!oldFolder || oldFolder === '__all__' || oldFolder === 'maps' || !oldFolder.startsWith('maps/')) return;
    const oldParent = oldFolder.split('/').slice(0, -1).join('/');
    const validTargets = savedSceneFolders.filter((f) => f !== oldFolder && !f.startsWith(`${oldFolder}/`));
    const savedCopy = savedSceneFolders;
    savedSceneFolders = validTargets;
    const dest = await openMapFolderMoveDialog(`${oldFolder}/dummy`);
    savedSceneFolders = savedCopy;
    if (dest && dest !== oldParent) await moveMapFolderToParent(oldFolder, dest);
  });
  $('moveSceneButton')?.addEventListener('click', async () => {
    const selected = $('savedSceneSelect')?.value;
    if (!selected) return;
    const currentFolder = selected.replace(/^data\//i, '').split('/').slice(0, -1).join('/') || 'maps';
    const dest = await openMapFolderMoveDialog(selected);
    if (dest && dest !== currentFolder) await moveSavedSceneToFolder(selected, dest);
  });
  async function refreshSavedScenes() {
    scenePreviewCache.clear();
    const { data, connection, connected } = syncSceneDataControls();
    const select = $('savedSceneSelect'), previous = select.value;
    const folderSelect = $('savedSceneFolderSelect');
    const newFolderBtn = $('newMapFolderButton');
    if (folderSelect) folderSelect.disabled = !connected;
    if (newFolderBtn) newFolderBtn.disabled = !connected || Boolean(connection.readOnly);
    if (!connected || (typeof data?.listDirectoryEntries !== 'function' && typeof data?.listFiles !== 'function')) {
      allSavedScenePaths = [];
      select.replaceChildren(new Option('No saved scenes', '')); syncSceneDataControls(); return;
    }
    try {
      const discoveredPaths = new Set();
      const discoveredFolders = new Set(['maps']);
      if (typeof data.listDirectoryEntries === 'function') {
        const walk = async (directory) => {
          let entries = [];
          try { entries = (await data.listDirectoryEntries(directory)) || []; } catch { return; }
          for (const entry of entries) {
            const normPath = String(entry.path || '').replace(/^data\//i, '').replace(/\/+$/, '');
            if (!normPath) continue;
            if (entry.kind === 'directory') {
              if (!discoveredFolders.has(normPath)) {
                discoveredFolders.add(normPath);
                await walk(normPath);
              }
            } else if (entry.kind === 'file' && /\.json$/i.test(entry.name || '')) {
              discoveredPaths.add(normPath);
            }
          }
        };
        await walk('maps');
        if (!discoveredPaths.size) await walk('data/maps');
      }
      if (!discoveredPaths.size && typeof data.listFiles === 'function') {
        const listed = (await data.listFiles()).map(String).filter((path) => /^(?:data\/)?maps\/.+\.json$/i.test(path));
        listed.forEach((p) => {
          const norm = p.replace(/^data\//i, '');
          discoveredPaths.add(norm);
        });
      }
      discoveredPaths.forEach((norm) => {
        const parts = norm.split('/');
        parts.pop();
        for (let i = 1; i <= parts.length; i += 1) {
          discoveredFolders.add(parts.slice(0, i).join('/'));
        }
      });
      allSavedScenePaths = [...discoveredPaths].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
      savedSceneFolders = [...discoveredFolders];
      syncSavedSceneFolderSelect();
      populateSavedSceneSelect(previous);
      if (!allSavedScenePaths.length && connection.readOnly) syncSceneDataControls('No scenes are published to this server yet. Add the maps/ scenes and images/ files to its data folder, then refresh.');
      else if (!allSavedScenePaths.length) syncSceneDataControls('No scenes saved in the data folder yet.');
      else syncSceneDataControls();
    } catch (error) {
      allSavedScenePaths = [];
      select.replaceChildren(new Option('Could not read saved scenes', ''));
      $('loadSceneButton').disabled = true;
      syncSceneDataControls(`Could not list scenes: ${error?.message || error}`);
    }
  }
  function confirmMapAction({ title = 'Confirm', message = '', confirmLabel = 'Confirm', danger = false } = {}) {
    const customConfirm = hostGM()?.ui?.confirmDialog;
    if (typeof customConfirm === 'function') return customConfirm({ title, message, confirmLabel, danger });
    return Promise.resolve(window.confirm(message));
  }
  async function promptMapText({ title = 'Input', label = '', placeholder = '', confirmLabel = 'OK' } = {}) {
    const customPrompt = hostGM()?.ui?.promptDialog;
    if (typeof customPrompt === 'function') return customPrompt({ title, label, placeholder, confirmLabel });
    return window.prompt(label || title) || '';
  }
  $('savedSceneFolderSelect')?.addEventListener('change', (event) => {
    activeMapFolderFilter = event.target.value || '__all__';
    populateSavedSceneSelect();
  });
  $('newMapFolderButton')?.addEventListener('click', async () => {
    const { data, connection, connected } = syncSceneDataControls();
    if (!connected || connection.readOnly || typeof data?.createDirectory !== 'function') return;
    const base = activeMapFolderFilter !== '__all__' ? activeMapFolderFilter : 'maps';
    const rawName = await promptMapText({
      title: 'New map folder',
      label: `New subfolder inside ${base}/`,
      placeholder: 'e.g. dungeon or town',
      confirmLabel: 'Create folder',
    });
    const slug = safeSceneSlug(rawName);
    if (!rawName || !String(rawName).trim() || !slug) return;
    const newFolder = `${base}/${slug}`;
    try {
      await data.createDirectory(newFolder);
      if (!savedSceneFolders.includes(newFolder)) savedSceneFolders.push(newFolder);
      activeMapFolderFilter = newFolder;
      syncSavedSceneFolderSelect();
      populateSavedSceneSelect();
      syncSceneDataControls(`Created folder ${newFolder}/`);
    } catch (error) {
      syncSceneDataControls(`Could not create folder: ${error?.message || error}`);
    }
  });
  async function saveSceneToDataFolder() {
    const { data, connection, connected } = syncSceneDataControls();
    if (!connected || connection.readOnly || typeof data?.writeFile !== 'function') return false;
    const name = $('sceneName').value.trim();
    const slug = safeSceneSlug(name);
    if (!slug) { $('sceneDataStatus').textContent = 'Enter a name for this scene first.'; $('sceneName').focus(); return false; }
    const reuseLoadedPath = loadedScenePath && name === loadedSceneName;
    const targetFolder = activeMapFolderFilter !== '__all__' ? activeMapFolderFilter : 'maps';
    const path = reuseLoadedPath ? loadedScenePath : `${targetFolder}/${slug}.json`;
    try {
      if (!reuseLoadedPath) await data.createDirectory?.(targetFolder);
      if (await data.readFile(path) !== null) {
        const replace = await confirmMapAction({
          title: 'Replace saved map',
          message: `A map named “${name}” already exists. Replace it?`,
          confirmLabel: 'Replace',
          danger: true,
        });
        if (!replace) return false;
      }
      const sceneCopy = JSON.parse(JSON.stringify(scene));
      sceneCopy.scenePath = path;
      sceneCopy.sceneName = name;
      $('sceneDataStatus').textContent = 'Copying scene images to images/…';
      await makeScenePortableForData(sceneCopy, data, slug);
      const document = { format: 'gm-map-scene', version: 1, name, savedAt: new Date().toISOString(), scene: sceneCopy };
      await data.writeFile(path, `${JSON.stringify(document, null, 2)}\n`);
      scene.scenePath = path;
      scene.sceneName = name;
      scene.savedFileHash = sceneFileHash();
      syncLoadedSceneMeta();
      saveSoon();
      await refreshSavedScenes(); $('savedSceneSelect').value = path; $('loadSceneButton').disabled = false;
      syncSceneDataControls(`Saved “${name}” in the data folder.`);
      return true;
    } catch (error) { syncSceneDataControls(`Could not save scene: ${error?.message || error}`); return false; }
  }
  const moveTokensDialog = $('moveTokensDialog');
  const tokenKindLabel = (kind) => (kind === 'monster' ? 'Monster' : kind === 'custom' ? 'Token' : 'Character');
  function cloneTokenForScene(marker) {
    return JSON.parse(JSON.stringify(marker));
  }
  function mergeMovedTokensIntoScene(targetScene, movedTokens) {
    const existing = Array.isArray(targetScene.markers) ? targetScene.markers : [];
    targetScene.markers = existing;
    const existingIds = new Set(existing.map((m) => m?.id).filter(Boolean));
    const existingPaths = new Set(existing.filter((m) => m?.kind === 'token' && m.sourcePath).map((m) => normalizeDocPath(m.sourcePath)));
    const cellSize = Math.max(8, Number(targetScene.grid?.spacing) || 60);
    const originX = Number(targetScene.grid?.originX) || 0;
    const originY = Number(targetScene.grid?.originY) || 0;
    const step = cellSize;
    const startCol = 1, startRow = 1;
    const maxCols = Math.max(1, Math.floor((W - cellSize - originX) / step));
    let placedIndex = 0, addedCount = 0, skippedCount = 0;
    movedTokens.forEach((marker) => {
      const normPath = marker?.sourcePath ? normalizeDocPath(marker.sourcePath) : '';
      if ((marker?.id && existingIds.has(marker.id)) || (normPath && existingPaths.has(normPath))) {
        skippedCount += 1;
        return;
      }
      const clone = cloneTokenForScene(marker);
      const col = startCol + (placedIndex % Math.max(1, maxCols - 1));
      const row = startRow + Math.floor(placedIndex / Math.max(1, maxCols - 1));
      clone.x = Math.min(W - cellSize, Math.max(cellSize / 2, originX + (col + 0.5) * cellSize));
      clone.y = Math.min(H - cellSize, Math.max(cellSize / 2, originY + (row + 0.5) * cellSize));
      if (!clone.userSized) clone.size = cellSize;
      existing.push(clone);
      if (clone.id) existingIds.add(clone.id);
      if (normPath) existingPaths.add(normPath);
      placedIndex += 1;
      addedCount += 1;
    });
    return { addedCount, skippedCount };
  }
  function promptMoveTokensToScene(tokens, targetSceneName) {
    if (!moveTokensDialog || typeof moveTokensDialog.showModal !== 'function') {
      return Promise.resolve({ action: 'skip', tokens: [] });
    }
    const list = $('moveTokensList');
    const promptText = $('moveTokensPromptText');
    const confirmBtn = $('confirmMoveTokensButton');
    const skipBtn = $('skipMoveTokensButton');
    const closeBtn = $('closeMoveTokensDialog');
    const selectAllBtn = $('moveTokensSelectAll');
    const selectNoneBtn = $('moveTokensSelectNone');
    const form = $('moveTokensForm');
    if (promptText) {
      promptText.textContent = `Select any characters or monsters to bring onto “${targetSceneName || 'the new map'}”.`;
    }
    list.innerHTML = '';
    const checkboxes = tokens.map((marker, idx) => {
      const row = document.createElement('label');
      row.className = 'move-tokens-row';
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.value = String(idx);
      cb.checked = marker.tokenKind !== 'monster' && marker.tokenKind !== 'custom';
      const swatch = document.createElement('span');
      swatch.className = 'move-tokens-swatch';
      swatch.style.background = normalizeTokenColor(marker.color);
      const name = document.createElement('span');
      name.className = 'move-tokens-name';
      name.textContent = marker.name || 'Unnamed token';
      const kind = document.createElement('span');
      kind.className = 'move-tokens-kind';
      kind.textContent = tokenKindLabel(marker.tokenKind);
      row.append(cb, swatch, name, kind);
      list.appendChild(row);
      return cb;
    });
    const updateConfirmState = () => {
      const count = checkboxes.filter((cb) => cb.checked).length;
      if (confirmBtn) {
        confirmBtn.disabled = count === 0;
        confirmBtn.textContent = count > 0 ? `Move selected (${count})` : 'Move selected';
      }
    };
    updateConfirmState();
    return new Promise((resolve) => {
      let settled = false;
      const finish = (result) => {
        if (settled) return;
        settled = true;
        cleanup();
        if (moveTokensDialog.open) moveTokensDialog.close();
        resolve(result);
      };
      const onChange = () => updateConfirmState();
      const onSelectAll = () => { checkboxes.forEach((cb) => { cb.checked = true; }); updateConfirmState(); };
      const onSelectNone = () => { checkboxes.forEach((cb) => { cb.checked = false; }); updateConfirmState(); };
      const onSkip = () => finish({ action: 'skip', tokens: [] });
      const onCancel = (event) => { event.preventDefault(); finish({ action: 'cancel', tokens: [] }); };
      const onCloseBtn = () => finish({ action: 'cancel', tokens: [] });
      const onSubmit = (event) => {
        event.preventDefault();
        const selected = checkboxes.filter((cb) => cb.checked).map((cb) => tokens[Number(cb.value)]).filter(Boolean);
        finish({ action: selected.length ? 'move' : 'skip', tokens: selected });
      };
      const cleanup = () => {
        list.removeEventListener('change', onChange);
        selectAllBtn?.removeEventListener('click', onSelectAll);
        selectNoneBtn?.removeEventListener('click', onSelectNone);
        skipBtn?.removeEventListener('click', onSkip);
        closeBtn?.removeEventListener('click', onCloseBtn);
        form?.removeEventListener('submit', onSubmit);
        moveTokensDialog.removeEventListener('cancel', onCancel);
      };
      list.addEventListener('change', onChange);
      selectAllBtn?.addEventListener('click', onSelectAll);
      selectNoneBtn?.addEventListener('click', onSelectNone);
      skipBtn?.addEventListener('click', onSkip);
      closeBtn?.addEventListener('click', onCloseBtn);
      form?.addEventListener('submit', onSubmit);
      moveTokensDialog.addEventListener('cancel', onCancel);
      moveTokensDialog.showModal();
    });
  }
  function promptUnsavedMapBeforeLoad(targetSceneName) {
    const dialog = $('unsavedMapDialog');
    if (!dialog || typeof dialog.showModal !== 'function') {
      return Promise.resolve(window.confirm('The current map has unsaved changes. Lose changes and continue loading?') ? 'discard' : 'cancel');
    }
    const promptText = $('unsavedMapPromptText');
    const currentLabel = loadedSceneName || $('sceneName')?.value?.trim() || 'the current map';
    if (promptText) {
      promptText.textContent = `“${currentLabel}” has unsaved changes to its file. What would you like to do before loading “${targetSceneName || 'the selected map'}”?`;
    }
    const cancelBtn = $('cancelUnsavedMapButton');
    const discardBtn = $('discardUnsavedMapButton');
    const closeBtn = $('closeUnsavedMapDialog');
    const form = $('unsavedMapForm');
    return new Promise((resolve) => {
      let settled = false;
      const finish = (choice) => {
        if (settled) return;
        settled = true;
        cleanup();
        if (dialog.open) dialog.close();
        resolve(choice);
      };
      const onCancel = (event) => { event.preventDefault(); finish('cancel'); };
      const onCancelBtn = () => finish('cancel');
      const onDiscardBtn = () => finish('discard');
      const onSubmit = (event) => { event.preventDefault(); finish('save'); };
      const cleanup = () => {
        cancelBtn?.removeEventListener('click', onCancelBtn);
        closeBtn?.removeEventListener('click', onCancelBtn);
        discardBtn?.removeEventListener('click', onDiscardBtn);
        form?.removeEventListener('submit', onSubmit);
        dialog.removeEventListener('cancel', onCancel);
      };
      cancelBtn?.addEventListener('click', onCancelBtn);
      closeBtn?.addEventListener('click', onCancelBtn);
      discardBtn?.addEventListener('click', onDiscardBtn);
      form?.addEventListener('submit', onSubmit);
      dialog.addEventListener('cancel', onCancel);
      dialog.showModal();
    });
  }
  async function loadSceneFromDataFolder(pathOverride = '') {
    const { data, connected } = syncSceneDataControls();
    const path = String((typeof pathOverride === 'string' ? pathOverride : '') || $('savedSceneSelect').value || '').replace(/^data\//i, '');
    if (!connected || !path || typeof data?.readFile !== 'function') return false;
    try {
      const raw = await data.readFile(path);
      if (raw === null) throw new Error('That saved scene could not be found. Refresh the list and try again.');
      const document = JSON.parse(raw), saved = document?.format === 'gm-map-scene' ? document.scene : null;
      if (!saved || !Array.isArray(saved.markers) || !Array.isArray(saved.strokes)) throw new Error('This file is not a valid map scene.');
      const targetSceneName = document.name || path.split('/').pop().replace(/\.json$/i, '');
      if (loadedScenePath !== path && isSceneFileDirty() && hasMeaningfulSceneContent()) {
        const unsavedChoice = await promptUnsavedMapBeforeLoad(targetSceneName);
        if (unsavedChoice === 'cancel') return false;
        if (unsavedChoice === 'save') {
          const savedOk = await saveSceneToDataFolder();
          if (!savedOk) return false;
        }
      }
      const currentTokens = (scene.markers || []).filter((marker) => marker.kind === 'token');
      let movedSummary = '';
      if (currentTokens.length && loadedScenePath !== path) {
        const choice = await promptMoveTokensToScene(currentTokens, targetSceneName);
        if (choice.action === 'cancel') return false;
        if (choice.action === 'move' && choice.tokens.length) {
          const { addedCount, skippedCount } = mergeMovedTokensIntoScene(saved, choice.tokens);
          if (addedCount && skippedCount) movedSummary = ` (moved ${addedCount}, ${skippedCount} already on map)`;
          else if (addedCount) movedSummary = ` (moved ${addedCount} token${addedCount === 1 ? '' : 's'})`;
          else if (skippedCount) movedSummary = ` (selected token${skippedCount === 1 ? '' : 's'} already on map)`;
        }
      }
      if (/^images\//i.test(String(saved.background || ''))) saved.backgroundAssetPath = saved.background;
      await makeSceneUsableInBrowser(saved, data);
      scene = normalizeSceneState(saved, { scenePath: path, sceneName: targetSceneName });
      fitMarkersToGrid();
      scene.savedFileHash = movedSummary ? '' : sceneFileHash();
      selectedId = null; currentStroke = null; currentFogStroke = null; rulerMeasure = null; pendingPin = null; resetHistory(); setMode('select');
      $('gridVisible').checked = scene.gridVisible;
      if ($('movementTrailVisible')) $('movementTrailVisible').checked = scene.movementTrailEnabled !== false;
      setZoom(scene.zoom, false); syncSceneUI(); render(); renderObjectPalette(); updateScale(); updateEmptyHint(); updateDeleteButton(); refreshTokenStatuses();
      const lan = hostGM()?.lan;
      if (lan?.me?.role === 'gm') {
        clearTimeout(saveTimer);
        await lan.api('/api/map', { method: 'PUT', body: JSON.stringify({ scene }) });
      } else saveSoon();
      syncSceneDataControls(`Loaded “${document.name || 'map scene'}”${movedSummary}.`);
      return true;
    } catch (error) { syncSceneDataControls(`Could not load scene: ${error?.message || error}`); }
  }
  $('saveScene').addEventListener('click', saveSceneToDataFolder);
  $('sceneFileStatus')?.addEventListener('click', () => {
    if (!isSceneFileDirty()) return;
    saveSceneToDataFolder();
  });
  async function renameSavedScene() {
    const { data, connection, connected } = syncSceneDataControls();
    const path = $('savedSceneSelect').value;
    if (!connected || connection.readOnly || !path || typeof data?.renameFile !== 'function') return;
    const currentName = path.split('/').pop().replace(/\.json$/i, '').replace(/[-_]+/g, ' ');
    const requestedName = window.prompt('Rename map', currentName);
    if (!requestedName?.trim()) return;
    const name = requestedName.trim().replace(/\.json$/i, ''), slug = safeSceneSlug(name);
    if (!slug) { window.alert('Enter a valid map name.'); return; }
    const folder = path.split('/').slice(0, -1).join('/');
    const destination = `${folder ? `${folder}/` : ''}${slug}.json`;
    try {
      const raw = await data.readFile(path);
      if (raw === null) throw new Error('The saved map could not be found. Refresh the list and try again.');
      const document = JSON.parse(raw);
      if (document?.format !== 'gm-map-scene' || !document.scene) throw new Error('This file is not a valid saved map.');
      if (destination !== path && await data.readFile(destination) !== null) throw new Error(`A saved map named “${name}” already exists.`);
      if (destination !== path) await data.renameFile(path, destination);
      document.name = name;
      await data.writeFile(destination, `${JSON.stringify(document, null, 2)}\n`);
      if (loadedScenePath === path) { scene.scenePath = destination; scene.sceneName = name; syncLoadedSceneMeta(); saveSoon(); }
      await refreshSavedScenes(); $('savedSceneSelect').value = destination;
      if ($('sceneName').value.trim().toLowerCase() === currentName.toLowerCase()) $('sceneName').value = name;
      syncSceneDataControls(`Renamed saved map to “${name}”.`);
    } catch (error) { syncSceneDataControls(`Could not rename saved map: ${error?.message || error}`); }
  }
  async function deleteSavedScene() {
    const { data, connection, connected } = syncSceneDataControls();
    const path = $('savedSceneSelect').value;
    if (!connected || connection.readOnly || !path || typeof data?.removeFile !== 'function') return;
    const name = path.split('/').pop().replace(/\.json$/i, '').replace(/[-_]+/g, ' ');
    if (!window.confirm(`Delete map “${name}”? The current map and image files will remain.`)) return;
    try {
      await data.removeFile(path);
      if (loadedScenePath === path) { scene.savedFileHash = ''; scene.scenePath = ''; scene.sceneName = ''; syncLoadedSceneMeta(); saveSoon(); }
      await refreshSavedScenes();
      syncSceneDataControls(`Deleted saved map “${name}”.`);
    } catch (error) { syncSceneDataControls(`Could not delete saved map: ${error?.message || error}`); }
  }
  $('renameSceneButton').addEventListener('click', renameSavedScene);
  $('deleteSceneButton').addEventListener('click', deleteSavedScene);
  $('refreshScenes').addEventListener('click', refreshSavedScenes);
  $('savedSceneSelect').addEventListener('change', () => syncSceneDataControls());
  const openSceneDialog = $('openSceneDialog');
  $('openSceneDialogButton')?.addEventListener('click', async () => {
    if (!openSceneDialog || typeof openSceneDialog.showModal !== 'function') return;
    openSceneDialog.showModal();
    await refreshSavedScenes();
  });
  $('closeOpenSceneDialog')?.addEventListener('click', () => openSceneDialog?.close());
  $('cancelOpenSceneButton')?.addEventListener('click', () => openSceneDialog?.close());
  $('closeMapButton')?.addEventListener('click', async () => {
    if (isSceneFileDirty() && hasMeaningfulSceneContent()) {
      const choice = await promptUnsavedMapBeforeLoad('a blank map');
      if (choice === 'cancel') return;
      if (choice === 'save') {
        const savedOk = await saveSceneToDataFolder();
        if (!savedOk) return;
      }
    }
    resetToBlankMap('Closed map. Ready to start a new map.');
    $('sceneName')?.focus();
  });
  $('loadSceneButton').addEventListener('click', async () => {
    openSceneDialog?.close();
    await loadSceneFromDataFolder();
  });

  $('calibrateScale').addEventListener('click', () => { calibration = { points: [] }; setMode('select'); status('Click the left and right ends of a one-inch square. The grid stays horizontal and unrotated.'); render(); });
  function finishCalibration() {
    const [a, b] = calibration.points, pixels = Math.abs(b.x - a.x); calibration = null;
    if (pixels > 0) {
      const scaleFactor = pixels / (Number(scene.grid.spacing) || 60);
      scene.markers.forEach((marker) => {
        if (!marker.userSized) return;
        marker.size = Math.max(8, marker.size * scaleFactor);
        if (Number.isFinite(Number(marker.width))) marker.width = Math.max(8, Number(marker.width) * scaleFactor);
        if (Number.isFinite(Number(marker.height))) marker.height = Math.max(8, Number(marker.height) * scaleFactor);
      });
      scene.grid = { spacing: pixels, originX: a.x, originY: a.y, angle: 0 };
      scene.scale = { pixelsPerInch: pixels, yardsPerSquare: 2 };
      fitMarkersToGrid();
      $('gridVisible').checked = true; scene.gridVisible = true;
      updateScale(); saveSoon(); status('Horizontal grid aligned: each square is 1 inch and represents 2 yards. Markers and portraits now fit one square.');
    } else status('The points were too close together. Choose Set 1 inch and try again.');
    render();
  }
  function updateScale() {
    const overlay = $('scaleOverlay');
    const spacing = Math.max(8, Number(scene.grid?.spacing) || 60);
    const cssLength = spacing * scene.zoom * .7;
    overlay.hidden = false; overlay.querySelector('.scale-bar').style.width = `${cssLength}px`;
    overlay.querySelector('.scale-label').textContent = '1 in · 2 yd';
    if ($('scaleReadout')) $('scaleReadout').textContent = '1 in grid = 2 yd';
  }
  $('gridVisible').addEventListener('change', (event) => { scene.gridVisible = event.target.checked; render(); saveSoon(); });
  $('movementTrailVisible')?.addEventListener('change', (event) => { scene.movementTrailEnabled = event.target.checked; if (!scene.movementTrailEnabled) { delete scene.lastTrail; clearMovementTrail(true); } render(); saveSoon(); });
  const returnToMainButton = $('returnToMain');
  const query = new URLSearchParams(location.search);
  const isDisplayMode = query.get('display') === '1';
  const DISPLAY_CHANNEL_NAME = 'gm-display-v1';
  const DISPLAY_MAP_KEY = 'gm-display-map-state-v1';
  const displayChannel = typeof BroadcastChannel === 'function' ? new BroadcastChannel(DISPLAY_CHANNEL_NAME) : null;
  let displayBroadcastTimer = 0;
  let applyingDisplayState = false;
  if (isDisplayMode) {
    document.documentElement.classList.add('display-mode');
    const urlTheme = query.get('theme');
    if (urlTheme === 'light' || urlTheme === 'dark') document.documentElement.dataset.theme = urlTheme;
  }
  function getCurrentMapView() {
    const zoom = scene.zoom || .7;
    const stageW = Math.max(1, W * zoom * .7);
    const stageH = Math.max(1, H * zoom * .7);
    const centerX = workspace.clientWidth ? Math.max(0, Math.min(1, (workspace.scrollLeft + workspace.clientWidth / 2) / stageW)) : 0.5;
    const centerY = workspace.clientHeight ? Math.max(0, Math.min(1, (workspace.scrollTop + workspace.clientHeight / 2) / stageH)) : 0.5;
    return { zoom, centerX, centerY };
  }
  function broadcastDisplayMapState(immediate = false) {
    if (isDisplayMode || loadingMap || applyingDisplayState) return;
    const lan = hostGM()?.lan;
    if (lan?.me && lan.me.role !== 'gm') return;
    const send = () => {
      displayBroadcastTimer = 0;
      const payload = { type: 'map-state', scene, view: getCurrentMapView() };
      try {
        localStorage.setItem(DISPLAY_MAP_KEY, JSON.stringify(payload));
      } catch {
        try {
          const lightScene = { ...scene };
          let backgroundOmitted = false;
          if (lightScene.background && lightScene.background.length > 1800000) { lightScene.background = ''; backgroundOmitted = true; }
          localStorage.setItem(DISPLAY_MAP_KEY, JSON.stringify({ type: 'map-state', scene: lightScene, view: payload.view, backgroundOmitted }));
        } catch {}
      }
      try { displayChannel?.postMessage(payload); } catch {}
      if (lan?.me && lan.me.role === 'gm') {
        try {
          const lanPayload = { type: 'map-state', scene: { ...scene }, view: payload.view };
          if (lanPayload.scene.background && lanPayload.scene.background.length > 2500000) {
            lanPayload.scene.background = '';
            lanPayload.backgroundOmitted = true;
          }
          lan.api('/api/display-state', { method: 'PUT', body: JSON.stringify({ mapState: lanPayload }) }).catch(() => {});
        } catch {}
      }
    };
    if (immediate) {
      clearTimeout(displayBroadcastTimer);
      send();
    } else if (!displayBroadcastTimer) {
      displayBroadcastTimer = window.setTimeout(send, 70);
    }
  }
  function applyDisplayMapState(payload) {
    if (!isDisplayMode || !payload || !payload.scene) return;
    applyingDisplayState = true;
    try {
      const nextScene = payload.scene;
      const sameBackgroundRef = Boolean(
        scene.background &&
        !nextScene.background &&
        (
          payload.backgroundOmitted ||
          (nextScene.backgroundAssetPath && nextScene.backgroundAssetPath === scene.backgroundAssetPath) ||
          (nextScene.scenePath && nextScene.scenePath === scene.scenePath)
        )
      );
      scene = {
        ...scene,
        ...nextScene,
        background: sameBackgroundRef ? scene.background : (nextScene.background || ''),
        fogStrokes: Array.isArray(nextScene.fogStrokes) ? nextScene.fogStrokes : [],
      };
      currentFogStroke = null;
      if (typeof applyAtmosphereUI === 'function') applyAtmosphereUI();
      const nextZoom = Math.max(.25, Math.min(2, Number(payload.view?.zoom ?? scene.zoom) || .7));
      scene.zoom = nextZoom;
      const stageW = W * nextZoom * .7;
      const stageH = H * nextZoom * .7;
      stage.style.width = `${stageW}px`;
      stage.style.height = `${stageH}px`;
      canvas.style.width = stage.style.width;
      canvas.style.height = stage.style.height;
      if (atmosphereCanvas) {
        atmosphereCanvas.style.width = stage.style.width;
        atmosphereCanvas.style.height = stage.style.height;
      }
      if (mapFxCanvas) {
        mapFxCanvas.style.width = stage.style.width;
        mapFxCanvas.style.height = stage.style.height;
      }
      if (payload.scene?.lastFx) maybePlaySyncedFx(payload.scene.lastFx);
      if (payload.scene?.lastTrail) maybeShowSyncedTrail(payload.scene.lastTrail);
      updateScale();
      render();
      if (payload.view && workspace.clientWidth) {
        const cx = Number(payload.view.centerX);
        const cy = Number(payload.view.centerY);
        requestAnimationFrame(() => {
          if (Number.isFinite(cx)) workspace.scrollLeft = Math.max(0, cx * stageW - workspace.clientWidth / 2);
          if (Number.isFinite(cy)) workspace.scrollTop = Math.max(0, cy * stageH - workspace.clientHeight / 2);
        });
      }
    } finally {
      applyingDisplayState = false;
    }
  }
  const isMapPopout = window.top === window && query.get('popout') === '1'
    && (Boolean(window.opener) || window.name === 'gm-map-window');
  returnToMainButton.hidden = !isMapPopout;
  returnToMainButton.style.display = isMapPopout ? 'inline-flex' : 'none';
  if (isMapPopout) returnToMainButton.addEventListener('click', () => window.close());
  const controlTabIds = { map: ['mapControlsTab', 'mapControlsPanel'], draw: ['drawControlsTab', 'drawControlsPanel'], tokens: ['tokensControlsTab', 'tokensControlsPanel'], templates: ['templatesControlsTab', 'templatesControlsPanel'], fog: ['fogControlsTab', 'fogControlsPanel'], atmosphere: ['atmosphereControlsTab', 'atmosphereControlsPanel'] };
  const controlTabHelp = {
    map: 'Open, save, setup maps. Turn grid and other features on / off.',
    draw: 'Choose Draw or Erase, adjust Ink color and Width, or use Clear sketch.',
    tokens: 'Add people, monsters, pins, Shapes, or Objects, set Color, and click a marker to open its draggable edit popover.',
    templates: 'Place the templates, which auto-size, drag to reposition, or use Rotate 45° on cones.',
    fog: 'Paint or erase fog freehand, or use Rect and Polygon with Hide/Reveal to cover whole rooms.',
    atmosphere: 'Set Mood tint and Overlay particles, pick an Ambient track (volume 0 turns it off), or trigger Map FX and SFX.',
  };
  function setControlTab(next, persist = true) {
    const selected = Object.prototype.hasOwnProperty.call(controlTabIds, next) ? next : 'map';
    Object.entries(controlTabIds).forEach(([key, ids]) => {
      const button = $(ids[0]), panel = $(ids[1]), active = key === selected;
      button.classList.toggle('active', active); button.setAttribute('aria-selected', String(active)); button.tabIndex = active ? 0 : -1;
      panel.hidden = !active;
    });
    if (selected === 'fog' && !mode.startsWith('fog-')) setMode('fog-paint');
    else if (selected !== 'fog' && mode.startsWith('fog-')) setMode('select');
    if (controlTabHelp[selected]) status(controlTabHelp[selected]);
    if (persist) { try { localStorage.setItem('gm-map-control-tab-v1', selected); } catch {} }
  }
  Object.entries(controlTabIds).forEach(([key, ids]) => $(ids[0]).addEventListener('click', () => setControlTab(key)));
  document.querySelector('.map-subtabs').addEventListener('keydown', (event) => {
    const keys = Object.keys(controlTabIds), current = keys.findIndex((key) => $(controlTabIds[key][0]) === document.activeElement);
    if (current < 0 || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const nextIndex = event.key === 'Home' ? 0 : event.key === 'End' ? keys.length - 1 : (current + (event.key === 'ArrowRight' ? 1 : -1) + keys.length) % keys.length;
    const nextKey = keys[nextIndex]; setControlTab(nextKey); $(controlTabIds[nextKey][0]).focus();
  });
  let savedControlTab = 'map';
  try { savedControlTab = localStorage.getItem('gm-map-control-tab-v1') || 'map'; } catch {}
  setControlTab(savedControlTab, false);
  // Atmosphere control bindings
  $('atmosphereMood')?.addEventListener('change', (event) => {
    scene.atmosphere = { ...normalizeAtmosphere(scene.atmosphere), mood: event.target.value };
    applyAtmosphereUI(); saveSoon();
  });
  $('atmosphereParticles')?.addEventListener('change', (event) => {
    scene.atmosphere = { ...normalizeAtmosphere(scene.atmosphere), particles: event.target.value };
    applyAtmosphereUI(); saveSoon();
  });
  $('atmosphereAudio')?.addEventListener('change', (event) => {
    const nextTrack = event.target.value;
    const vol = Number(scene.atmosphere?.volume ?? 0.35);
    scene.atmosphere = { ...normalizeAtmosphere(scene.atmosphere), audio: nextTrack };
    if (nextTrack !== 'none' && vol > 0) {
      ambientPlaying = true;
      startAmbientBed(nextTrack);
    } else {
      ambientPlaying = false;
      stopAmbientBed();
    }
    updateAmbientAudioToggleUI(); saveSoon();
  });
  $('atmosphereVolume')?.addEventListener('input', (event) => {
    const vol = Math.max(0, Math.min(1, Number(event.target.value) / 100));
    const track = scene.atmosphere?.audio || 'none';
    scene.atmosphere = { ...normalizeAtmosphere(scene.atmosphere), volume: vol };
    if (vol <= 0) {
      ambientPlaying = false;
      stopAmbientBed();
    } else if (track !== 'none') {
      if (!ambientPlaying || activeAmbientTrack !== track) {
        ambientPlaying = true;
        startAmbientBed(track);
      } else if (ambientGainNode) {
        ambientGainNode.gain.value = vol * 0.45;
      }
    }
    updateAmbientAudioToggleUI();
  });
  $('atmosphereVolume')?.addEventListener('change', () => {
    if (hostGM()?.lan?.me?.role !== 'player') saveSoon();
  });
  document.querySelectorAll('[data-sfx]').forEach((button) => {
    button.addEventListener('click', () => playOneShotSfx(button.dataset.sfx));
  });
  function updateMapPingButtonVisibility() {
    const btn = $('mapPingButton');
    if (!btn) return;
    const show = !isDisplayMode && (Boolean(hostGM()?.lan?.me) || displayWindowOpen);
    btn.hidden = !show;
    if (show) btn.disabled = false;
  }
  function markDisplayWindowOpen() {
    if (isDisplayMode) return;
    displayWindowOpen = true;
    updateMapPingButtonVisibility();
    clearTimeout(displayWindowExpiryTimer);
    displayWindowExpiryTimer = window.setTimeout(() => {
      displayWindowOpen = false;
      updateMapPingButtonVisibility();
    }, 6500);
  }
  function markDisplayWindowClosed() {
    if (isDisplayMode) return;
    clearTimeout(displayWindowExpiryTimer);
    displayWindowExpiryTimer = 0;
    displayWindowOpen = false;
    updateMapPingButtonVisibility();
  }
  try {
    const host = window.parent !== window ? window.parent : window.opener;
    host?.addEventListener?.('gm-lan-changed', () => { refreshTokenStatuses(); updateMapPingButtonVisibility(); });
    host?.addEventListener?.('gm-active-document-statuses-changed', refreshTokenStatuses);
    host?.addEventListener?.('gm-status-catalog-updated', () => { render(); refreshTokenStatuses(); });
  } catch {}
  workspace.addEventListener('scroll', () => { if (!isDisplayMode) broadcastDisplayMapState(false); }, { passive: true });
  displayChannel?.addEventListener('message', (event) => {
    if (isDisplayMode && event.data?.type === 'map-state') applyDisplayMapState(event.data);
    if (isDisplayMode && event.data?.type === 'map-fx' && event.data.fx) maybePlaySyncedFx(event.data.fx);
    if (isDisplayMode && event.data?.type === 'map-ping-ripple' && Number.isFinite(Number(event.data.x))) {
      spawnPingRipple({ x: Number(event.data.x), y: Number(event.data.y) }, event.data.role || 'gm', event.data.name || 'GM', false);
    }
    if (isDisplayMode && event.data?.type === 'map-ping-update' && event.data.ping?.id) {
      const ping = event.data.ping;
      mapPings = mapPings.filter((p) => p.id !== ping.id);
      mapPings.push(ping);
      ensureAnimationLoop();
      render();
    }
    if (isDisplayMode && event.data?.type === 'map-trail-update') {
      const trail = event.data.trail;
      clearTimeout(movementTrailTimer);
      if (!trail || scene.movementTrailEnabled === false) {
        movementTrail = null;
      } else {
        movementTrail = {
          id: trail.id || 'live-trail',
          start: { x: Number(trail.start?.x) || 0, y: Number(trail.start?.y) || 0 },
          end: { x: Number(trail.end?.x) || 0, y: Number(trail.end?.y) || 0 },
          expiresAt: Number(trail.expiresAt) || 0,
        };
        if (movementTrail.expiresAt > 0) {
          const delay = Math.max(50, movementTrail.expiresAt - Date.now() + 50);
          movementTrailTimer = window.setTimeout(() => { movementTrail = null; render(); }, delay);
        }
      }
      render();
    }
    if (isDisplayMode && event.data?.type === 'map-ping-clear' && event.data.id) {
      mapPings = mapPings.filter((p) => p.id !== event.data.id);
      render();
    }
    if (!isDisplayMode && event.data?.type === 'request-sync') { markDisplayWindowOpen(); broadcastDisplayMapState(true); }
    if (!isDisplayMode && event.data?.type === 'display-alive') markDisplayWindowOpen();
    if (!isDisplayMode && event.data?.type === 'display-closed') markDisplayWindowClosed();
    if (event.data?.type === 'theme') {
      document.documentElement.dataset.theme = event.data.theme === 'light' ? 'light' : 'dark';
      window.GMThemeColors?.applyToDocument(window.GMThemeColors.load());
      render();
    }
    if (event.data?.type === 'gm-theme-colors') {
      window.GMThemeColors?.applyToDocument(event.data.colors);
      render();
    }
  });
  window.addEventListener('message', (event) => {
    if (event.data?.type === 'gm-theme-change') {
      document.documentElement.dataset.theme = event.data.theme === 'light' ? 'light' : 'dark';
      window.GMThemeColors?.applyToDocument(window.GMThemeColors.load());
      render();
    }
    if (event.data?.type === 'gm-theme-colors') {
      window.GMThemeColors?.applyToDocument(event.data.colors);
      render();
    }
    if (isDisplayMode && event.data?.type === 'gm-display-map-state') applyDisplayMapState(event.data.payload);
    if (isDisplayMode && event.data?.type === 'gm-display-map-fx' && event.data.fx) maybePlaySyncedFx(event.data.fx);
    if (event.data?.type === 'gm-data-connection-changed') { syncSceneDataControls(); refreshSavedScenes(); refreshTokenStatuses(); }
    if (event.data?.type === 'gm-open-saved-map' && event.data.path) loadSceneFromDataFolder(event.data.path);
    if (event.data?.type === 'gm-refresh-initiative-documents') refreshTokenStatuses();
  });
  window.addEventListener('keydown', (event) => {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
      event.preventDefault();
      try { (window.parent !== window ? window.parent : window.opener)?.postMessage({ type: 'gm-focus-search' }, '*'); } catch {}
    }
  });
  const mapReady = loadScene().then(() => {
    if (isDisplayMode) {
      try {
        const cached = JSON.parse(localStorage.getItem(DISPLAY_MAP_KEY) || 'null');
        if (cached?.scene) applyDisplayMapState(cached);
      } catch {}
      displayChannel?.postMessage({ type: 'request-sync' });
      displayChannel?.postMessage({ type: 'display-alive' });
      window.setInterval(() => {
        try { displayChannel?.postMessage({ type: 'display-alive' }); } catch {}
      }, 2500);
      const notifyDisplayClosed = () => {
        try { displayChannel?.postMessage({ type: 'display-closed' }); } catch {}
      };
      window.addEventListener('pagehide', notifyDisplayClosed);
      window.addEventListener('beforeunload', notifyDisplayClosed);
    } else {
      broadcastDisplayMapState(true);
    }
  });
  window.GMMap = {
    openSavedScene: async (path) => {
      await mapReady;
      const normalizedPath = String(path || '').replace(/^data\//i, '');
      return loadSceneFromDataFolder(normalizedPath);
    },
    getLoadedScenePath: () => loadedScenePath,
    triggerFx: (type, overrides = {}) => triggerMapFx(type, overrides),
    stopFx: () => stopMapFx(),
  };
  try {
    const pendingPath = localStorage.getItem('gm-map-pending-link-v1');
    if (pendingPath) {
      localStorage.removeItem('gm-map-pending-link-v1');
      window.GMMap.openSavedScene(pendingPath);
    }
  } catch {}
})();
