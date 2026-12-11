(() => {
  'use strict';
  const W = 1800, H = 1200, DB_NAME = 'gm-local-map-v1', STORE = 'scene';
  const $ = (id) => document.getElementById(id);
  const canvas = $('mapCanvas'), ctx = canvas.getContext('2d');
  const workspace = $('mapWorkspace'), stage = $('stageWrap');
  const defaultObjectIcons = [
    { icon: '🌲', name: 'Tree' }, { icon: '🚪', name: 'Door' }, { icon: '🏠', name: 'Building' },
    { icon: '🔥', name: 'Fire' }, { icon: '⚔️', name: 'Swords' }, { icon: '☠️', name: 'Hazard' },
  ];
  const copyDefaultObjectIcons = () => defaultObjectIcons.map((item) => ({ ...item }));
  const initial = { background: '', markers: [], strokes: [], scale: { pixelsPerInch: 60, yardsPerSquare: 2 }, grid: { spacing: 60, originX: 0, originY: 0, angle: 0 }, gridVisible: true, objectIcons: copyDefaultObjectIcons(), zoom: 0.7 };
  let scene = { ...initial, grid: { ...initial.grid }, objectIcons: copyDefaultObjectIcons() }, mode = 'select', selectedId = null, currentStroke = null;
  let pointer = null, calibration = null, saveTimer = 0, db = null;
  let openTokenCandidates = [];
  const loadedImages = new Map();

  function status(message) { $('mapStatus').textContent = message; }
  function hostGM() {
    try {
      const host = window.parent !== window ? window.parent : window.opener;
      return host?.GM || null;
    } catch { return null; }
  }
  function updateEmptyHint() {
    $('emptyHint').hidden = Boolean(scene.background || scene.markers.length || scene.strokes.length || currentStroke);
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
  async function loadScene() {
    try {
      const databaseHandle = await database();
      const stored = await new Promise((resolve, reject) => {
        const request = databaseHandle.transaction(STORE, 'readonly').objectStore(STORE).get('active');
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      if (stored && typeof stored === 'object') scene = { ...initial, ...stored, grid: { ...initial.grid, ...(stored.grid || {}) }, objectIcons: Array.isArray(stored.objectIcons) ? stored.objectIcons : copyDefaultObjectIcons(), markers: Array.isArray(stored.markers) ? stored.markers : [], strokes: Array.isArray(stored.strokes) ? stored.strokes : [] };
    } catch (error) {
      try { const saved = JSON.parse(localStorage.getItem('gm-local-map-fallback-v1') || '{}'); scene = { ...initial, ...saved, grid: { ...initial.grid, ...(saved.grid || {}) }, objectIcons: Array.isArray(saved.objectIcons) ? saved.objectIcons : copyDefaultObjectIcons() }; } catch {}
      status('Map storage is using a browser fallback.');
    }
    setZoom(scene.zoom || 0.7, false); render(); updateScale(); $('gridVisible').checked = scene.gridVisible !== false; renderObjectPalette(); updateEmptyHint();
    syncSceneDataControls(); refreshSavedScenes();
  }
  function saveSoon() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(async () => {
      const snapshot = JSON.parse(JSON.stringify(scene));
      try {
        const databaseHandle = await database();
        await new Promise((resolve, reject) => {
          const tx = databaseHandle.transaction(STORE, 'readwrite');
          tx.objectStore(STORE).put(snapshot, 'active');
          tx.oncomplete = resolve; tx.onerror = () => reject(tx.error); tx.onabort = () => reject(tx.error);
        });
        status('Saved in this browser.');
      } catch (error) {
        try {
          const backup = { ...snapshot };
          if (backup.background && backup.background.length > 1800000) backup.background = '';
          localStorage.setItem('gm-local-map-fallback-v1', JSON.stringify(backup));
          status('Saved in browser storage. A large background may need to be selected again if storage is cleared.');
        } catch { status('Could not save. Try a smaller background image.'); }
      }
    }, 240);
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
  function drawBackground() {
    if (!scene.background) { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, W, H); return; }
    const image = imgFor(scene.background);
    if (!image?.complete || !image.naturalWidth) return;
    const ratio = Math.min(W / image.naturalWidth, H / image.naturalHeight);
    const width = image.naturalWidth * ratio, height = image.naturalHeight * ratio;
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, W, H);
    ctx.drawImage(image, (W - width) / 2, (H - height) / 2, width, height);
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
  function drawToken(marker) {
    const size = marker.size || 54, x = marker.x, y = marker.y;
    ctx.save(); ctx.fillStyle = marker.color || '#497fb9'; ctx.strokeStyle = selectedId === marker.id ? '#fff' : '#e7e9ed'; ctx.lineWidth = selectedId === marker.id ? 5 : 3;
    ctx.beginPath(); ctx.arc(x, y, size / 2, 0, Math.PI * 2); ctx.fill(); ctx.save(); ctx.beginPath(); ctx.arc(x, y, size / 2 - 2, 0, Math.PI * 2); ctx.clip();
    const image = marker.image ? imgFor(marker.image) : null;
    if (image?.complete && image.naturalWidth) {
      const ratio = Math.max(size / image.naturalWidth, size / image.naturalHeight);
      const width = image.naturalWidth * ratio, height = image.naturalHeight * ratio;
      ctx.drawImage(image, x - width / 2, y - height / 2, width, height);
    } else {
      const label = marker.name || '?';
      ctx.fillStyle = '#fff'; ctx.font = `700 ${label.length > 2 ? 22 : 27}px system-ui`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(label.trim().split(/\s+/).map((part) => part[0]).join('').slice(0, 2).toUpperCase(), x, y + 1);
    }
    ctx.restore(); ctx.beginPath(); ctx.arc(x, y, size / 2, 0, Math.PI * 2); ctx.stroke(); ctx.restore();
    drawLabel(marker, x, y + size / 2 + 7);
  }
  function drawLabel(marker, x, y) {
    const label = String(marker.name || '').slice(0, 32); if (!label) return;
    ctx.save(); ctx.font = '600 20px system-ui'; ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    const width = ctx.measureText(label).width + 14;
    ctx.fillStyle = '#101216d9'; ctx.beginPath(); ctx.roundRect(x - width / 2, y, width, 28, 6); ctx.fill();
    ctx.fillStyle = '#fff'; ctx.fillText(label, x, y + 4); ctx.restore();
  }
  function drawShape(marker) {
    const size = marker.size || 42, x = marker.x, y = marker.y;
    ctx.save(); ctx.fillStyle = marker.color || '#e3bd5b'; ctx.strokeStyle = selectedId === marker.id ? '#fff' : '#17191d'; ctx.lineWidth = selectedId === marker.id ? 4 : 2;
    ctx.beginPath();
    if (marker.shape === 'circle') ctx.arc(x, y, size / 2, 0, Math.PI * 2);
    else if (marker.shape === 'triangle') { ctx.moveTo(x, y - size / 2); ctx.lineTo(x + size / 2, y + size / 2); ctx.lineTo(x - size / 2, y + size / 2); ctx.closePath(); }
    else if (marker.shape === 'star') { for (let index = 0; index < 10; index++) { const angle = -Math.PI / 2 + index * Math.PI / 5; const radius = index % 2 ? size * .22 : size * .48; const px = x + Math.cos(angle) * radius, py = y + Math.sin(angle) * radius; if (!index) ctx.moveTo(px, py); else ctx.lineTo(px, py); } ctx.closePath(); }
    else ctx.rect(x - size / 2, y - size / 2, size, size);
    ctx.fill(); ctx.stroke(); ctx.restore();
  }
  function drawObject(marker) {
    ctx.save(); ctx.font = `${marker.size || 42}px "Apple Color Emoji","Segoe UI Emoji",system-ui`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    if (selectedId === marker.id) { ctx.beginPath(); ctx.arc(marker.x, marker.y, (marker.size || 42) * .7, 0, Math.PI * 2); ctx.strokeStyle = '#fff'; ctx.lineWidth = 3; ctx.stroke(); }
    ctx.fillText(marker.icon || '•', marker.x, marker.y); ctx.restore();
  }
  function drawMarkers() {
    scene.markers.forEach((marker) => {
      if (marker.kind === 'token') drawToken(marker);
      else if (marker.kind === 'shape') drawShape(marker);
      else drawObject(marker);
    });
  }
  function render() {
    ctx.clearRect(0, 0, W, H); drawBackground(); drawGrid(); drawStrokes(); drawMarkers();
    if (calibration?.points?.length === 1) { const point = calibration.points[0]; ctx.save(); ctx.fillStyle = '#ffedac'; ctx.beginPath(); ctx.arc(point.x, point.y, 10, 0, Math.PI * 2); ctx.fill(); ctx.restore(); }
  }
  function canvasPoint(event) {
    const rect = canvas.getBoundingClientRect();
    return { x: Math.max(0, Math.min(W, (event.clientX - rect.left) * W / rect.width)), y: Math.max(0, Math.min(H, (event.clientY - rect.top) * H / rect.height)) };
  }
  function nearestMarker(point) {
    for (let index = scene.markers.length - 1; index >= 0; index--) {
      const marker = scene.markers[index], radius = (marker.kind === 'shape' ? marker.size : marker.size || 44) * .72;
      if (Math.hypot(marker.x - point.x, marker.y - point.y) <= radius + (marker.kind === 'token' ? 12 : 0)) return marker;
    }
    return null;
  }
  function eraseAt(point) {
    const before = scene.strokes.length;
    scene.strokes = scene.strokes.filter((stroke) => !stroke.points.some((sample) => Math.hypot(sample.x - point.x, sample.y - point.y) < 28));
    if (before !== scene.strokes.length) { render(); saveSoon(); }
  }
  canvas.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 && event.button !== 1) return;
    canvas.setPointerCapture(event.pointerId);
    const point = canvasPoint(event);
    if (calibration) {
      calibration.points.push(point); render();
      if (calibration.points.length === 2) finishCalibration();
      event.preventDefault(); return;
    }
    if (mode === 'pan' || event.button === 1) { pointer = { kind: 'pan', x: event.clientX, y: event.clientY, left: workspace.scrollLeft, top: workspace.scrollTop }; workspace.classList.add('panning'); event.preventDefault(); return; }
    if (mode === 'draw') { currentStroke = { color: $('inkColor').value, width: Number($('inkWidth').value), points: [point] }; updateEmptyHint(); canvas.setPointerCapture(event.pointerId); render(); return; }
    if (mode === 'erase') { eraseAt(point); pointer = { kind: 'erase' }; return; }
    const marker = nearestMarker(point);
    selectedId = marker?.id || null;
    if (marker) pointer = { kind: 'marker', marker, dx: point.x - marker.x, dy: point.y - marker.y };
    render(); updateDeleteButton();
  });
  canvas.addEventListener('pointermove', (event) => {
    if (!pointer && !currentStroke) return;
    const point = canvasPoint(event);
    if (pointer?.kind === 'pan') { workspace.scrollLeft = pointer.left - (event.clientX - pointer.x); workspace.scrollTop = pointer.top - (event.clientY - pointer.y); }
    else if (pointer?.kind === 'marker') { pointer.marker.x = point.x - pointer.dx; pointer.marker.y = point.y - pointer.dy; render(); }
    else if (pointer?.kind === 'erase') eraseAt(point);
    else if (currentStroke) { currentStroke.points.push(point); render(); }
  });
  function stopPointer() {
    workspace.classList.remove('panning');
    if (currentStroke) { scene.strokes.push(currentStroke); currentStroke = null; updateEmptyHint(); saveSoon(); }
    if (pointer?.kind === 'marker') saveSoon();
    pointer = null;
  }
  canvas.addEventListener('pointerup', stopPointer); canvas.addEventListener('pointercancel', stopPointer);
  canvas.addEventListener('dblclick', (event) => { if (mode === 'select') { const marker = nearestMarker(canvasPoint(event)); if (marker) { const next = prompt('Marker label', marker.name || ''); if (next !== null) { marker.name = next.trim().slice(0, 32); render(); saveSoon(); } } } });

  function setMode(next) {
    mode = next; workspace.dataset.mode = next;
    document.querySelectorAll('[data-mode]').forEach((button) => { const active = button.dataset.mode === next; button.classList.toggle('active', active); button.setAttribute('aria-pressed', String(active)); });
    status(next === 'draw' ? 'Draw on the map. Change ink color and width above.' : next === 'erase' ? 'Erase removes drawing strokes near the pointer.' : next === 'pan' ? 'Drag the map to move around. Use zoom controls to change its size.' : 'Select and drag a marker to move it. Double-click a marker to edit its label.');
  }
  document.querySelectorAll('[data-mode]').forEach((button) => button.addEventListener('click', () => setMode(button.dataset.mode)));
  function setZoom(value, center = true) {
    const next = Math.max(.25, Math.min(2, Number(value) || .7));
    const old = scene.zoom || .7;
    if (center && workspace.clientWidth) {
      const centerX = (workspace.scrollLeft + workspace.clientWidth / 2) / (W * old * .7);
      const centerY = (workspace.scrollTop + workspace.clientHeight / 2) / (H * old * .7);
      scene.zoom = next; stage.style.width = `${W * next * .7}px`; stage.style.height = `${H * next * .7}px`;
      canvas.style.width = stage.style.width; canvas.style.height = stage.style.height;
      requestAnimationFrame(() => { workspace.scrollLeft = centerX * W * next * .7 - workspace.clientWidth / 2; workspace.scrollTop = centerY * H * next * .7 - workspace.clientHeight / 2; });
    } else {
      scene.zoom = next; stage.style.width = `${W * next * .7}px`; stage.style.height = `${H * next * .7}px`;
      canvas.style.width = stage.style.width; canvas.style.height = stage.style.height;
    }
    $('zoomRange').value = String(Math.round(next * 100)); $('zoomReadout').textContent = `${Math.round(next * 100)}%`; saveSoon();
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
  $('backgroundInput').addEventListener('change', async (event) => {
    const file = event.target.files?.[0]; if (!file) return;
    try { scene.background = await compressedImage(file, 2400); updateEmptyHint(); render(); saveSoon(); status(`Map image loaded: ${file.name}`); }
    catch { status('That image could not be loaded. Choose a different image file.'); }
    event.target.value = '';
  });
  $('clearBackground').addEventListener('click', () => { if (!scene.background) return; scene.background = ''; updateEmptyHint(); render(); saveSoon(); status('Background image removed. Your markers and sketch remain.'); });
  $('undoButton').addEventListener('click', () => { if (scene.strokes.length) { scene.strokes.pop(); render(); saveSoon(); } });
  $('clearDrawing').addEventListener('click', () => { if (!scene.strokes.length || !confirm('Clear all sketch strokes from this map?')) return; scene.strokes = []; updateEmptyHint(); render(); saveSoon(); });
  $('clearAll').addEventListener('click', () => {
    if (!confirm('Clear the map image, sketch, markers, and scale alignment? Your saved object icon set will remain.')) return;
    scene.background = ''; scene.markers = []; scene.strokes = []; scene.scale = { ...initial.scale }; scene.grid = { ...initial.grid }; scene.gridVisible = true;
    selectedId = null; $('gridVisible').checked = true; updateEmptyHint(); updateDeleteButton(); render(); updateScale(); saveSoon(); status('Map cleared. The white one-inch grid is ready.');
  });

  function mapCenter() {
    return { x: Math.max(80, Math.min(W - 80, (workspace.scrollLeft + workspace.clientWidth / 2 - stage.offsetLeft) * W / stage.clientWidth)), y: Math.max(80, Math.min(H - 80, (workspace.scrollTop + workspace.clientHeight / 2 - stage.offsetTop) * H / stage.clientHeight)) };
  }
  function addMarker(marker) { const center = mapCenter(); scene.markers.push({ id: crypto.randomUUID?.() || `m-${Date.now()}-${Math.random()}`, x: center.x, y: center.y, ...marker }); selectedId = scene.markers.at(-1).id; setMode('select'); updateEmptyHint(); render(); updateDeleteButton(); saveSoon(); }
  document.querySelectorAll('[data-marker]').forEach((button) => button.addEventListener('click', () => {
    const marker = button.dataset.marker;
    addMarker({ kind: 'shape', shape: marker, color: $('inkColor').value, size: 48 });
  }));
  function renderObjectPalette() {
    const palette = $('objectPaletteButtons'); palette.replaceChildren();
    (scene.objectIcons || []).forEach((entry) => {
      const button = document.createElement('button'); button.type = 'button'; button.className = 'marker-button'; button.textContent = entry.icon;
      button.title = `Add ${entry.name || 'object'}`; button.setAttribute('aria-label', `Add ${entry.name || 'object'}`);
      button.addEventListener('click', () => addMarker({ kind: 'object', icon: entry.icon, name: '', objectName: entry.name || 'Object', size: 48 }));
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
  $('addTokenButton').addEventListener('click', () => { $('tokenForm').reset(); $('tokenColor').value = '#497fb9'; tokenDialog.showModal(); $('tokenName').focus(); loadOpenTokenCandidates(); });
  $('closeTokenDialog').addEventListener('click', () => tokenDialog.close());
  $('cancelTokenDialog').addEventListener('click', () => tokenDialog.close());
  function parseOpenTokenDocument(path, markdown, active = {}) {
    const text = String(markdown || '').replace(/^\uFEFF/, ''), matter = text.match(/^---\s*\n([\s\S]*?)\n---\s*\n?/), fields = {};
    matter?.[1].split(/\r?\n/).forEach((line) => { const match = line.match(/^([A-Za-z][\w-]*)\s*:\s*(.*)$/); if (match) fields[match[1].toLowerCase()] = match[2].trim().replace(/^['"]|['"]$/g, ''); });
    const pathType = String(path).match(/(?:^|\/)(characters|monsters)\//i)?.[1]?.toLowerCase();
    const type = String(fields.type || active.type || (pathType === 'characters' ? 'character' : pathType === 'monsters' ? 'monster' : '')).toLowerCase();
    if (!['character', 'monster'].includes(type)) return null;
    const heading = text.match(/^#\s+(.+)$/m)?.[1]?.trim(), fallback = String(path).split('/').pop()?.replace(/\.md$/i, '') || 'Untitled';
    return { path, type, name: fields.name || active.name || heading || fallback, portrait: fields.portrait || active.portrait || '' };
  }
  async function loadOpenTokenCandidates() {
    const select = $('openDocumentSelect'), statusNode = $('openDocumentStatus'), importButton = $('importOpenDocument');
    select.replaceChildren(new Option('Looking for open documents…', '')); importButton.disabled = true; statusNode.textContent = '';
    try {
      const gm = hostGM(), sidebar = gm?.sidebarData, data = gm?.data;
      if (!sidebar || typeof data?.readFile !== 'function') throw new Error('Open this map inside the GM app to import documents.');
      await sidebar.readyPromise;
      const active = sidebar.getActiveDocument?.() || {}, paths = [...new Set([...(sidebar.getWorkspaceDocuments?.() || []), active.path].filter(Boolean).map(String))];
      openTokenCandidates = [];
      for (const path of paths) {
        const markdown = path === active.path && typeof active.markdown === 'string' ? active.markdown : await data.readFile(path);
        const item = parseOpenTokenDocument(path, markdown, path === active.path ? active : {});
        if (item) openTokenCandidates.push(item);
      }
      select.replaceChildren();
      if (!openTokenCandidates.length) select.appendChild(new Option('No open characters or monsters', ''));
      openTokenCandidates.forEach((item, index) => select.appendChild(new Option(`${item.name} · ${item.type}${item.portrait ? ' · portrait' : ''}`, String(index))));
      importButton.disabled = !openTokenCandidates.length;
      statusNode.textContent = openTokenCandidates.length ? `${openTokenCandidates.length} open document${openTokenCandidates.length === 1 ? '' : 's'} found.` : 'Open a character or monster in Current to import it here.';
    } catch (error) {
      openTokenCandidates = []; select.replaceChildren(new Option('Open documents unavailable', '')); statusNode.textContent = error?.message || 'Could not read open documents.';
    }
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
  $('importOpenDocument').addEventListener('click', async () => {
    const candidate = openTokenCandidates[Number($('openDocumentSelect').value)]; if (!candidate) return;
    const button = $('importOpenDocument'), statusNode = $('openDocumentStatus'); button.disabled = true; statusNode.textContent = 'Loading name and portrait…';
    try {
      const image = await loadPortraitData(candidate.portrait);
      addMarker({ kind: 'token', tokenKind: candidate.type === 'monster' ? 'monster' : 'person', name: candidate.name, color: candidate.type === 'monster' ? '#8c5d91' : '#497fb9', image, size: 58, sourcePath: candidate.path });
      statusNode.textContent = `Added ${candidate.name}${image ? ' with portrait' : ' with initials'}.`;
      status(`Imported ${candidate.type}: ${candidate.name}.`);
    } catch (error) { statusNode.textContent = `Could not import ${candidate.name}: ${error?.message || error}`; }
    finally { button.disabled = false; }
  });
  $('tokenForm').addEventListener('submit', async (event) => {
    event.preventDefault(); const name = $('tokenName').value.trim(); if (!name) return;
    let image = '';
    try { const file = $('tokenImage').files?.[0]; if (file) image = await compressedImage(file, 320); }
    catch { status('The token image could not be loaded. The token will use initials instead.'); }
    const kind = $('tokenKind').value;
    addMarker({ kind: 'token', tokenKind: kind, name, color: $('tokenColor').value, image, size: 58 });
    tokenDialog.close(); status(`${kind === 'monster' ? 'Monster' : kind === 'person' ? 'Character' : 'Token'} added. Drag it to move; double-click to rename.`);
  });
  function updateDeleteButton() { $('deleteMarker').disabled = !selectedId; }
  $('deleteMarker').addEventListener('click', () => { scene.markers = scene.markers.filter((marker) => marker.id !== selectedId); selectedId = null; render(); updateDeleteButton(); saveSoon(); });
  window.addEventListener('keydown', (event) => { if ((event.key === 'Delete' || event.key === 'Backspace') && selectedId && !['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement.tagName)) { event.preventDefault(); $('deleteMarker').click(); } });

  function sceneDataApi() { return hostGM()?.data || null; }
  function syncSceneDataControls(message = '') {
    const data = sceneDataApi(), connection = data?.getStatus?.() || {}, connected = Boolean(connection.connected);
    $('saveScene').disabled = !connected || Boolean(connection.readOnly);
    $('savedSceneSelect').disabled = !connected;
    $('refreshScenes').disabled = !connected;
    $('loadSceneButton').disabled = !connected || !$('savedSceneSelect').value;
    if (message) $('sceneDataStatus').textContent = message;
    else if (!connected) $('sceneDataStatus').textContent = 'Connect a data folder to save or load scenes.';
    else if (connection.readOnly) $('sceneDataStatus').textContent = 'Read-only data folder: you can load scenes, but cannot save.';
    else $('sceneDataStatus').textContent = `Scenes save in ${connection.name || 'the connected data folder'} / maps.`;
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
  async function refreshSavedScenes() {
    const { data, connected } = syncSceneDataControls();
    const select = $('savedSceneSelect'), previous = select.value;
    if (!connected || typeof data?.listFiles !== 'function') {
      select.replaceChildren(new Option('No saved scenes', '')); syncSceneDataControls(); return;
    }
    try {
      const paths = (await data.listFiles()).map(String)
        .filter((path) => /^(?:data\/)?maps\/.+\.json$/i.test(path))
        .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
      select.replaceChildren();
      if (!paths.length) select.appendChild(new Option('No saved scenes yet', ''));
      paths.forEach((path) => {
        const base = path.split('/').pop().replace(/\.json$/i, '').replace(/[-_]+/g, ' ');
        const option = new Option(base, path.replace(/^data\//i, ''));
        select.appendChild(option);
      });
      if (paths.some((path) => path.replace(/^data\//i, '') === previous)) select.value = previous;
      $('loadSceneButton').disabled = !select.value;
      if (!paths.length) syncSceneDataControls('No scenes saved in the data folder yet.');
      else syncSceneDataControls(`${paths.length} saved scene${paths.length === 1 ? '' : 's'} found in maps/.`);
    } catch (error) {
      select.replaceChildren(new Option('Could not read saved scenes', ''));
      $('loadSceneButton').disabled = true;
      syncSceneDataControls(`Could not list scenes: ${error?.message || error}`);
    }
  }
  async function saveSceneToDataFolder() {
    const { data, connection, connected } = syncSceneDataControls();
    if (!connected || connection.readOnly || typeof data?.writeFile !== 'function') return;
    const name = $('sceneName').value.trim();
    const slug = safeSceneSlug(name);
    if (!slug) { $('sceneDataStatus').textContent = 'Enter a name for this scene first.'; $('sceneName').focus(); return; }
    const path = `maps/${slug}.json`;
    try {
      await data.createDirectory?.('maps');
      if (await data.readFile(path) !== null && !confirm(`A scene named “${name}” already exists. Replace it?`)) return;
      const document = { format: 'gm-map-scene', version: 1, name, savedAt: new Date().toISOString(), scene: JSON.parse(JSON.stringify(scene)) };
      await data.writeFile(path, `${JSON.stringify(document, null, 2)}\n`);
      $('sceneName').value = name;
      await refreshSavedScenes(); $('savedSceneSelect').value = path; $('loadSceneButton').disabled = false;
      syncSceneDataControls(`Saved “${name}” in the data folder.`);
    } catch (error) { syncSceneDataControls(`Could not save scene: ${error?.message || error}`); }
  }
  async function loadSceneFromDataFolder() {
    const { data, connected } = syncSceneDataControls(), path = $('savedSceneSelect').value;
    if (!connected || !path || typeof data?.readFile !== 'function') return;
    try {
      const raw = await data.readFile(path);
      if (raw === null) throw new Error('That saved scene could not be found. Refresh the list and try again.');
      const document = JSON.parse(raw), saved = document?.format === 'gm-map-scene' ? document.scene : null;
      if (!saved || !Array.isArray(saved.markers) || !Array.isArray(saved.strokes)) throw new Error('This file is not a valid map scene.');
      scene = {
        ...initial, ...saved,
        grid: { ...initial.grid, ...(saved.grid || {}) },
        scale: { ...initial.scale, ...(saved.scale || {}) },
        objectIcons: Array.isArray(saved.objectIcons) ? saved.objectIcons : copyDefaultObjectIcons(),
        markers: saved.markers,
        strokes: saved.strokes,
        gridVisible: saved.gridVisible !== false,
      };
      scene.zoom = Math.max(.25, Math.min(2, Number(scene.zoom) || .7));
      selectedId = null; currentStroke = null;
      $('gridVisible').checked = scene.gridVisible; $('sceneName').value = document.name || path.split('/').pop().replace(/\.json$/i, '');
      setZoom(scene.zoom, false); render(); renderObjectPalette(); updateScale(); updateEmptyHint(); updateDeleteButton(); saveSoon();
      syncSceneDataControls(`Loaded “${document.name || 'map scene'}”.`);
    } catch (error) { syncSceneDataControls(`Could not load scene: ${error?.message || error}`); }
  }
  $('saveScene').addEventListener('click', saveSceneToDataFolder);
  $('refreshScenes').addEventListener('click', refreshSavedScenes);
  $('savedSceneSelect').addEventListener('change', () => syncSceneDataControls());
  $('loadSceneButton').addEventListener('click', loadSceneFromDataFolder);

  $('calibrateScale').addEventListener('click', () => { calibration = { points: [] }; setMode('select'); status('Click the start and end of one inch on the map. The grid will align to those points.'); render(); });
  function finishCalibration() {
    const [a, b] = calibration.points, pixels = Math.hypot(a.x - b.x, a.y - b.y); calibration = null;
    if (pixels > 0) {
      scene.grid = { spacing: pixels, originX: a.x, originY: a.y, angle: Math.atan2(b.y - a.y, b.x - a.x) };
      scene.scale = { pixelsPerInch: pixels, yardsPerSquare: 2 };
      $('gridVisible').checked = true; scene.gridVisible = true;
      updateScale(); saveSoon(); status('Grid aligned: each square is 1 inch and represents 2 yards.');
    } else status('The points were too close together. Choose Set 1 inch and try again.');
    render();
  }
  function updateScale() {
    const overlay = $('scaleOverlay');
    const spacing = Math.max(8, Number(scene.grid?.spacing) || 60);
    const cssLength = spacing * scene.zoom * .7;
    overlay.hidden = false; overlay.querySelector('.scale-bar').style.width = `${cssLength}px`;
    overlay.querySelector('.scale-label').textContent = '1 in · 2 yd';
    $('scaleReadout').textContent = '1 in grid = 2 yd';
  }
  $('zoomRange').addEventListener('input', updateScale);
  $('zoomIn').addEventListener('click', updateScale); $('zoomOut').addEventListener('click', updateScale); $('fitMap').addEventListener('click', updateScale);
  $('gridVisible').addEventListener('change', (event) => { scene.gridVisible = event.target.checked; render(); saveSoon(); });
  if (new URLSearchParams(location.search).get('popout') === '1') {
    $('returnToMain').hidden = false;
    $('returnToMain').addEventListener('click', () => window.close());
  }
  const controlTabIds = { map: ['mapControlsTab', 'mapControlsPanel'], draw: ['drawControlsTab', 'drawControlsPanel'], tokens: ['tokensControlsTab', 'tokensControlsPanel'] };
  function setControlTab(next, persist = true) {
    const selected = Object.prototype.hasOwnProperty.call(controlTabIds, next) ? next : 'map';
    Object.entries(controlTabIds).forEach(([key, ids]) => {
      const button = $(ids[0]), panel = $(ids[1]), active = key === selected;
      button.classList.toggle('active', active); button.setAttribute('aria-selected', String(active)); button.tabIndex = active ? 0 : -1;
      panel.hidden = !active;
    });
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
  window.addEventListener('message', (event) => {
    if (event.data?.type === 'gm-theme-change') document.documentElement.dataset.theme = event.data.theme === 'light' ? 'light' : 'dark';
    if (event.data?.type === 'gm-data-connection-changed') { syncSceneDataControls(); refreshSavedScenes(); }
  });
  loadScene();
})();
