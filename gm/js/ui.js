(function () {
  window.GM = window.GM || {};

  const sectionEls = new Map();
  const blockEls = new Map();
  const sidebarSearchEntries = [];
  let activeSidebarHighlightRoot = null;
  const fgImportReferenceSelections = new Map();
  let toolsResetPending = false;
  let toolsDiceRollPending = null;
  let toolsReadyMessageBound = false;
  let trackerStorageListenerBound = false;
  let mapConnectionRelayBound = false;
  const SITE_SOUND_KEY = 'wildcard-sound-enabled-v1';
  let toolsPopoutWindow = null;
  let mapPopoutWindow = null;
  let chatPopoutWindow = null;
  let displayPopoutWindow = null;
  const DISPLAY_CHANNEL_NAME = 'gm-display-v1';
  const DISPLAY_DOC_KEY = 'gm-display-doc-v1';
  const DISPLAY_THEME_KEY = 'gm-display-theme-v1';
  const DISPLAY_BG_IMAGE_KEY = 'gm-display-bg-image-v1';
  const DISPLAY_MAP_STATE_KEY = 'gm-display-map-state-v1';
  const displayChannel = typeof BroadcastChannel === 'function' ? new BroadcastChannel(DISPLAY_CHANNEL_NAME) : null;
  let displayedDocPath = '';
  try {
    const cachedDisplayDoc = JSON.parse(localStorage.getItem(DISPLAY_DOC_KEY) || 'null');
    if (cachedDisplayDoc?.path) displayedDocPath = String(cachedDisplayDoc.path);
  } catch {}
  let mapPopoutWasOpen = false;
  let displayPopoutWasOpen = false;
  let popoutMonitorTimer = null;
  let toolsDocumentsRefreshPending = false;
  const toolsPendingMessages = [];

  let dom = {};

  function isOpenWindow(target) {
    try { return Boolean(target && !target.closed); } catch { return false; }
  }

  function getToolsTarget() {
    if (isOpenWindow(toolsPopoutWindow)) return toolsPopoutWindow;
    return document.getElementById('toolsFrame')?.contentWindow || null;
  }

  function isToolsPopoutOpen() { return isOpenWindow(toolsPopoutWindow); }
  function isMapPopoutOpen() { return isOpenWindow(mapPopoutWindow); }
  function isChatPopoutOpen() { return isOpenWindow(chatPopoutWindow); }
  function isDisplayPopoutOpen() { return isOpenWindow(displayPopoutWindow); }
  window.GM = window.GM || {};
  window.GM.isDisplayPopoutOpen = isDisplayPopoutOpen;
  function isDisplayableDocument(doc) {
    const p = String(doc?.path || '');
    const t = String(doc?.type || '').toLowerCase();
    return ['note', 'character', 'monster'].includes(t) || /^(characters|NPCs and Monsters|monsters|notes)\//i.test(p);
  }
  window.addEventListener('gm-lan-changed', () => {
    syncPopoutControls();
    syncDisplayDocButtons();
  });
  function syncDisplayDocButtons() {
    const isNonGmLan = Boolean(window.GM.lan?.me && window.GM.lan.me.role !== 'gm');
    const showShare = !isNonGmLan && isDisplayPopoutOpen();
    document.querySelectorAll('.gm-display-share-bar, [data-display-doc-path]').forEach((el) => {
      el.hidden = !showShare;
      el.style.display = showShare ? '' : 'none';
    });
    document.querySelectorAll('[data-display-doc-path]').forEach((btn) => {
      const active = Boolean(displayedDocPath) && btn.dataset.displayDocPath === displayedDocPath;
      btn.classList.toggle('is-active', active);
      btn.classList.toggle('is-display-active', active);
      btn.setAttribute('aria-pressed', String(active));
      const label = active ? 'Hide from Display' : 'Show on Display';
      btn.title = label;
      btn.setAttribute('aria-label', label);
      if (btn.dataset.displayCompact === 'true') btn.textContent = active ? 'Hide' : 'Show';
      else btn.textContent = label;
    });
  }
  function pushLanDisplayState(patch) {
    const lan = window.GM.lan;
    if (!lan?.me || lan.me.role !== 'gm') return;
    lan.api('/api/display-state', { method: 'PUT', body: JSON.stringify(patch) }).catch(() => {});
  }
  function hideDisplayDocument() {
    displayedDocPath = '';
    try { localStorage.removeItem(DISPLAY_DOC_KEY); } catch {}
    displayChannel?.postMessage({ type: 'hide-doc' });
    pushLanDisplayState({ doc: null });
    syncDisplayDocButtons();
  }
  function buildDisplayDocPayload(activeDocument, container) {
    const clone = container ? container.cloneNode(true) : null;
    if (clone) {
      const sourceImgs = container.querySelectorAll('img');
      const cloneImgs = clone.querySelectorAll('img');
      cloneImgs.forEach((img, i) => {
        const srcEl = sourceImgs[i];
        let src = srcEl?.currentSrc || srcEl?.getAttribute?.('src') || srcEl?.src || img.getAttribute('src') || img.dataset?.src || '';
        if (src && !/^(data:|blob:|https?:|\/|#)/i.test(src)) {
          try { src = new URL(src, document.baseURI).href; } catch {}
        }
        if (src) img.setAttribute('src', src);
        img.removeAttribute('hidden');
        img.removeAttribute('loading');
      });
      clone.querySelectorAll('button, input, textarea, select, script, .gm-display-share-bar, .gm-current-document-sticky').forEach((el) => el.remove());
    }
    const rawType = String(activeDocument?.type || '').trim();
    const pathMatch = String(activeDocument?.path || '').match(/^(characters|NPCs and Monsters|monsters|notes)\//i);
    const category = (rawType || (pathMatch ? pathMatch[1].replace(/s$/i, '') : 'note')).toUpperCase();
    return {
      path: String(activeDocument?.path || ''),
      title: String(activeDocument?.name || 'Untitled'),
      category,
      html: clone ? clone.innerHTML : '',
    };
  }
  function toggleDisplayDocument(activeDocument, sourceContainer) {
    const docPath = String(activeDocument?.path || '');
    if (!docPath) return;
    if (displayedDocPath === docPath) {
      hideDisplayDocument();
      return;
    }
    const target = sourceContainer || dom.sidebarCurrentPanelBodyEl?.querySelector('.current-subtab-panels');
    const payload = buildDisplayDocPayload(activeDocument, target);
    displayedDocPath = docPath;
    try { localStorage.setItem(DISPLAY_DOC_KEY, JSON.stringify(payload)); } catch {}
    displayChannel?.postMessage({ type: 'show-doc', doc: payload });
    pushLanDisplayState({ doc: payload, deck: { visible: false }, dramaticTask: { visible: false } });
    syncDisplayDocButtons();
    if (!isDisplayPopoutOpen()) openDisplayPopout();
  }
  displayChannel?.addEventListener('message', (event) => {
    if (event.data?.type === 'doc-hidden-by-display') {
      displayedDocPath = '';
      syncDisplayDocButtons();
    }
    if (event.data?.type === 'request-sync') {
      try {
        const resolved = resolveThemeMode(getThemeMode());
        displayChannel?.postMessage({ type: 'theme', theme: resolved });
      } catch {}
      try {
        const savedDoc = JSON.parse(localStorage.getItem(DISPLAY_DOC_KEY) || 'null');
        if (savedDoc?.html) displayChannel?.postMessage({ type: 'show-doc', doc: savedDoc });
      } catch {}
      try {
        const savedBg = JSON.parse(localStorage.getItem(DISPLAY_BG_IMAGE_KEY) || 'null');
        if (savedBg?.url) displayChannel?.postMessage({ type: 'bg-image', image: savedBg });
      } catch {}
    }
  });

  function sendToolsMessage(payload) {
    const target = getToolsTarget();
    if (!target) return false;
    if (target === toolsPopoutWindow && !target.WildCardToolsReady) {
      if (payload?.type === 'gm-dice-reference') toolsDiceRollPending = payload;
      else if (payload?.type === 'gm-tools-reset') toolsResetPending = true;
      else if (payload?.type === 'gm-refresh-initiative-documents' || payload?.type === 'gm-refresh-initiative-portraits') toolsDocumentsRefreshPending = true;
      else toolsPendingMessages.push(payload);
      return false;
    }
    try { target.postMessage(payload, '*'); return true; } catch { return false; }
  }

  function syncPopoutControls() {
    const toolsButton = document.getElementById('toolsPopoutButton');
    const mapButton = document.getElementById('mapPopoutButton');
    const chatButton = document.getElementById('chatPopoutButton');
    const displayButton = document.getElementById('displayPopoutButton');
    const sessionsTab = document.getElementById('sessionsWorkspaceTab');
    const toolsOpen = isToolsPopoutOpen();
    const mapOpen = isMapPopoutOpen();
    const chatOpen = isChatPopoutOpen();
    const displayOpen = isDisplayPopoutOpen();
    const isNonGmLan = Boolean(window.GM.lan?.me && window.GM.lan.me.role !== 'gm');
    document.body.classList.toggle('lan-player', isNonGmLan);
    if (sessionsTab) {
      sessionsTab.hidden = isNonGmLan;
      sessionsTab.style.display = isNonGmLan ? 'none' : '';
    }
    if (isNonGmLan && document.querySelector('.main')?.classList.contains('sessions-mode')) {
      setWorkspaceMode(previousNonSessionWorkspaceMode || 'rulebooks');
    }
    if (displayButton) {
      displayButton.hidden = isNonGmLan;
      displayButton.style.display = isNonGmLan ? 'none' : '';
      displayButton.setAttribute('aria-pressed', String(displayOpen));
      const displayTitle = displayOpen ? 'Close player display window' : 'Open player display window';
      displayButton.title = displayTitle;
      displayButton.setAttribute('aria-label', displayTitle);
      const displayLabel = displayButton.querySelector('span:last-child');
      if (displayLabel) displayLabel.textContent = displayOpen ? 'Hide Display' : 'Display';
    }
    syncDisplayDocButtons();
    if (displayOpen !== displayPopoutWasOpen) {
      displayPopoutWasOpen = displayOpen;
      window.dispatchEvent(new CustomEvent('gm-display-changed', { detail: { open: displayOpen } }));
    }
    const viewer = document.getElementById('viewerFrame');
    viewer?.classList.toggle('tools-popout-open', toolsOpen);
    viewer?.classList.toggle('map-popout-open', mapOpen);
    viewer?.classList.toggle('chat-popout-open', chatOpen);
    document.getElementById('mapTabGroup')?.classList.toggle('active', mapOpen || document.getElementById('mapWorkspaceTab')?.getAttribute('aria-selected') === 'true');
    document.getElementById('chatTabGroup')?.classList.toggle('active', chatOpen || document.getElementById('chatWorkspaceTab')?.getAttribute('aria-selected') === 'true');
    if (toolsButton) {
      toolsButton.textContent = toolsOpen ? '↙' : '↗';
      toolsButton.title = toolsOpen ? 'Return tools to this tab' : 'Open tools in a separate window';
      toolsButton.setAttribute('aria-label', toolsButton.title);
      toolsButton.setAttribute('aria-pressed', String(toolsOpen));
    }
    if (mapButton) {
      mapButton.textContent = mapOpen ? '↙' : '↗';
      mapButton.title = mapOpen ? 'Return map to this tab' : 'Open map in a separate window';
      mapButton.setAttribute('aria-label', mapButton.title);
      mapButton.setAttribute('aria-pressed', String(mapOpen));
    }
    if (chatButton) {
      chatButton.textContent = chatOpen ? '↙' : '↗';
      chatButton.title = chatOpen ? 'Return chat to this tab' : 'Open chat in a separate window';
      chatButton.setAttribute('aria-label', chatButton.title);
      chatButton.setAttribute('aria-pressed', String(chatOpen));
    }
    if (mapPopoutWasOpen && !mapOpen) {
      try { document.getElementById('mapFrame')?.contentWindow?.location.reload(); } catch {}
    }
    mapPopoutWasOpen = mapOpen;
  }

  function startPopoutMonitor() {
    if (popoutMonitorTimer) return;
    popoutMonitorTimer = window.setInterval(() => {
      if (!isOpenWindow(toolsPopoutWindow)) toolsPopoutWindow = null;
      if (!isOpenWindow(mapPopoutWindow)) mapPopoutWindow = null;
      if (!isOpenWindow(chatPopoutWindow)) chatPopoutWindow = null;
      if (!isOpenWindow(displayPopoutWindow)) displayPopoutWindow = null;
      syncPopoutControls();
      if (!toolsPopoutWindow && !mapPopoutWindow && !chatPopoutWindow && !displayPopoutWindow) {
        window.clearInterval(popoutMonitorTimer);
        popoutMonitorTimer = null;
      }
    }, 500);
  }

  let toastTimer = null;
  function showToast(message) {
    const text = String(message || '').trim();
    if (!text) return;
    let toast = document.getElementById('gmToast');
    if (!toast) {
      toast = document.createElement('div');
      toast.id = 'gmToast';
      toast.className = 'gm-toast';
      toast.setAttribute('role', 'status');
      toast.setAttribute('aria-live', 'polite');
      document.body.appendChild(toast);
    }
    toast.textContent = text;
    toast.classList.add('is-visible');
    if (toastTimer) window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => {
      toast.classList.remove('is-visible');
      toastTimer = null;
    }, 3800);
  }

  function buildPopoutUrl(frameId, fallbackPath, extraParams = {}) {
    const frameSrc = document.getElementById(frameId)?.getAttribute('src');
    const target = new URL(frameSrc || fallbackPath, document.baseURI);
    target.searchParams.delete('embedded');
    target.searchParams.set('popout', '1');
    for (const [key, value] of Object.entries(extraParams)) {
      target.searchParams.set(key, String(value));
    }
    return target;
  }

  function openToolsPopout() {
    if (isOpenWindow(toolsPopoutWindow)) {
      toolsPopoutWindow.focus();
      return;
    }
    const target = buildPopoutUrl('toolsFrame', 'tools/index.html');
    toolsPopoutWindow = window.open(target.href, 'gm-tools-window', 'popup=yes,width=1180,height=900');
    if (!toolsPopoutWindow) {
      showToast('Pop-up blocked. Allow pop-up windows in your browser to open Table Tools separately.');
      return;
    }
    startPopoutMonitor();
    syncPopoutControls();
  }

  function openMapPopout() {
    if (isMapPopoutOpen()) { mapPopoutWindow.focus(); return; }
    const theme = document.documentElement.dataset.theme || 'dark';
    const target = buildPopoutUrl('mapFrame', 'map/index.html', { theme });
    mapPopoutWindow = window.open(target.href, 'gm-map-window', 'popup=yes,width=1280,height=900');
    if (!mapPopoutWindow) {
      showToast('Pop-up blocked. Allow pop-up windows in your browser to open the Map separately.');
      return;
    }
    startPopoutMonitor();
    syncPopoutControls();
  }

  function isMapLoadedForDisplay() {
    try {
      const saved = JSON.parse(localStorage.getItem(DISPLAY_MAP_STATE_KEY) || 'null');
      const scene = saved?.scene;
      if (!scene || typeof scene !== 'object') return false;
      return Boolean(
        scene.background ||
        scene.scenePath ||
        (Array.isArray(scene.markers) && scene.markers.length) ||
        (Array.isArray(scene.strokes) && scene.strokes.length) ||
        (Array.isArray(scene.fogStrokes) && scene.fogStrokes.length)
      );
    } catch {
      return false;
    }
  }

  function launchDisplayPopoutWindow() {
    try {
      const resolvedTheme = document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';
      const target = new URL('display.html', document.baseURI);
      target.searchParams.set('theme', resolvedTheme);
      const appScriptEl = document.querySelector('script[src*="js/app.js"]');
      let appVer = 'gm-v77-20261229';
      try { if (appScriptEl) appVer = new URL(appScriptEl.src, document.baseURI).searchParams.get('v') || appVer; } catch {}
      target.searchParams.set('v', appVer);
      displayPopoutWindow = window.open(target.href, 'gm-display-window', 'popup=yes,width=1280,height=800');
      if (!displayPopoutWindow) {
        showToast('Pop-up blocked. Allow pop-up windows in your browser to open the Display window.');
        return;
      }
      try { displayPopoutWindow.focus(); } catch {}
      startPopoutMonitor();
      syncPopoutControls();
    } catch (error) {
      console.error('Could not open Display window:', error);
      showToast(`Could not open Display window: ${error?.message || error}`);
    }
  }

  // Opens the Player Display popout; when no map is loaded, prompts for a fallback background image
  // (onSelect is async and awaits resolveAssetUrl so no Promise leaks into BroadcastChannel/postMessage).
  async function openDisplayPopout() {
    if (window.GM.lan?.me && window.GM.lan.me.role !== 'gm') return;
    if (isDisplayPopoutOpen()) { try { displayPopoutWindow.focus(); } catch {} return; }
    if (!isMapLoadedForDisplay() && typeof showAppConfirm === 'function' && typeof openDataImageGalleryDialog === 'function') {
      const wantBg = await showAppConfirm({
        title: 'No Map Loaded',
        message: 'No map is currently loaded on Display. Would you like to select an image from the gallery for the background?',
        confirmLabel: 'Choose image',
        danger: false,
      });
      if (wantBg) {
        let currentPath = '';
        try {
          const savedBg = JSON.parse(localStorage.getItem(DISPLAY_BG_IMAGE_KEY) || 'null');
          currentPath = String(savedBg?.path || '');
        } catch {}
        openDataImageGalleryDialog({
          currentPath,
          suggestedBaseName: 'display-bg',
          onSelect: async (selectedPath) => {
            const path = String(selectedPath || '').trim();
            if (path) {
              let resolvedUrl = '';
              try {
                resolvedUrl = await window.GM.data?.resolveAssetUrl?.(path);
              } catch {}
              const bgPayload = { path, url: String(resolvedUrl || path) };
              try { localStorage.setItem(DISPLAY_BG_IMAGE_KEY, JSON.stringify(bgPayload)); } catch {}
              displayChannel?.postMessage({ type: 'bg-image', image: bgPayload });
              pushLanDisplayState({ bgImage: bgPayload });
            }
            launchDisplayPopoutWindow();
          },
        });
        return;
      }
    }
    launchDisplayPopoutWindow();
  }

  function openChatPopout() {
    if (isChatPopoutOpen()) { chatPopoutWindow.focus(); return; }
    const target = buildPopoutUrl('chatFrame', 'tools/index.html', { chatOnly: '1' });
    chatPopoutWindow = window.open(target.href, 'gm-chat-window', 'popup=yes,width=980,height=760');
    if (!chatPopoutWindow) {
      showToast('Pop-up blocked. Allow pop-up windows in your browser to open Chat separately.');
      return;
    }
    startPopoutMonitor();
    syncPopoutControls();
  }

  function closePopout(target) {
    if (!isOpenWindow(target)) return;
    try { target.close(); } catch { /* the popup can still be closed from its own toolbar */ }
  }

  function getBooks() {
    return window.BOOKS || {};
  }

  function getUIConfig() {
    return window.UI_CONFIG || { sidebarWidth: { default: 460, min: 300, max: 700 } };
  }

  function getState() {
    return window.GM.storage?.state || { pages: {}, scales: {}, openSections: {}, sidebarWidth: 460, sidebarTab: 'rules', currentSubTab: '', sidebarNotes: '', bookVisibility: {}, searchIncludeHiddenBooks: false };
  }

  const THEME_MODES = ['dark', 'light', 'system'];
  const themeMediaQuery = window.matchMedia ? window.matchMedia('(prefers-color-scheme: light)') : null;
  let themeMediaListenerBound = false;

  function normalizeThemeMode(value) {
    const next = String(value || '').trim().toLowerCase();
    return THEME_MODES.includes(next) ? next : 'dark';
  }

  function getThemeMode() {
    return normalizeThemeMode(getState().themeMode);
  }

  function isSystemLightTheme() {
    return Boolean(themeMediaQuery?.matches);
  }

  function bindSiteSoundToggle(button) {
    if (!button) return;
    const read = () => {
      try { return localStorage.getItem(SITE_SOUND_KEY) !== 'false'; } catch { return true; }
    };
    const update = (enabled) => {
      button.textContent = enabled ? '🔊' : '🔇';
      button.title = enabled ? 'Sound on' : 'Sound off';
      button.setAttribute('aria-label', `${button.title}. Click to turn ${enabled ? 'off' : 'on'}.`);
      button.setAttribute('aria-pressed', String(enabled));
    };
    update(read());
    if (button.dataset.bound === 'true') return;
    button.addEventListener('click', () => {
      const enabled = !read();
      try { localStorage.setItem(SITE_SOUND_KEY, String(enabled)); } catch {}
      update(enabled);
    });
    window.addEventListener('storage', event => {
      if (event.key === SITE_SOUND_KEY) update(event.newValue !== 'false');
    });
    button.dataset.bound = 'true';
  }

  function resolveThemeMode(mode = getThemeMode()) {
    if (mode === 'system') return isSystemLightTheme() ? 'light' : 'dark';
    return mode === 'light' ? 'light' : 'dark';
  }

  function updateThemeButton() {
    if (!dom.themeButtonEl) return;
    const mode = getThemeMode();
    const resolved = resolveThemeMode(mode);
    const label = mode === 'system' ? `System (${resolved})` : mode.charAt(0).toUpperCase() + mode.slice(1);
    const icon = mode === 'light' ? '☀' : mode === 'dark' ? '☾' : '◐';
    const title = `Theme: ${label}. Click to switch.`;
    dom.themeButtonEl.textContent = icon;
    dom.themeButtonEl.title = title;
    dom.themeButtonEl.setAttribute('aria-label', title);
    dom.themeButtonEl.dataset.themeMode = mode;
    dom.themeButtonEl.dataset.themeResolved = resolved;
  }

  function applyThemeMode(mode = getThemeMode()) {
    const resolved = resolveThemeMode(mode);
    document.documentElement.dataset.theme = resolved;
    document.documentElement.style.colorScheme = resolved;
    if (document.body) document.body.dataset.theme = resolved;
    window.GMThemeColors?.applyToDocument(window.GMThemeColors.load());
    window.GM.settings?.syncThemeColorInputs?.();
    updateThemeButton();
    sendToolsMessage({ type: 'gm-theme-change', theme: resolved });
    try { document.getElementById('mapFrame')?.contentWindow?.postMessage({ type: 'gm-theme-change', theme: resolved }, '*'); } catch {}
    try { if (isMapPopoutOpen()) mapPopoutWindow.postMessage({ type: 'gm-theme-change', theme: resolved }, '*'); } catch {}
    try { localStorage.setItem(DISPLAY_THEME_KEY, resolved); } catch {}
    displayChannel?.postMessage({ type: 'theme', theme: resolved });
    pushLanDisplayState({ theme: resolved });
    return resolved;
  }

  function updateTrackerInputs(key, value) {
    const trackerKey = String(key || '').trim().toLowerCase();
    const trackerValue = Number(value);
    if (!trackerKey || !Number.isFinite(trackerValue)) return;
    document.querySelectorAll('.sidebar-tracker').forEach((tracker) => {
      if (String(tracker.dataset.trackerKey || '').toLowerCase() !== trackerKey) return;
      const input = tracker.querySelector('.sidebar-tracker-input');
      if (input) input.value = String(Math.trunc(trackerValue));
    });
  }

  let previousNonSessionWorkspaceMode = getState().workspaceMode === 'sessions'
    ? getState().previousWorkspaceMode : getState().workspaceMode;
  function setWorkspaceMode(mode, options = {}) {
    const sessionsActive = mode === 'sessions';
    const toolsActive = mode === 'tools';
    const chatActive = mode === 'chat' && Boolean(window.GM.lan?.me);
    const mapActive = mode === 'map';
    if (toolsActive && isToolsPopoutOpen()) {
      toolsPopoutWindow.focus();
      return;
    }
    if (mapActive && isMapPopoutOpen()) {
      mapPopoutWindow.focus();
      return;
    }
    if (chatActive && isChatPopoutOpen()) {
      chatPopoutWindow.focus();
      return;
    }
    const main = document.querySelector('.main');
    const rulebooksTab = document.getElementById('rulebooksWorkspaceTab');
    const toolsTab = document.getElementById('toolsWorkspaceTab');
    const mapTab = document.getElementById('mapWorkspaceTab');
    const sessionsTab = document.getElementById('sessionsWorkspaceTab');
    const chatTab = document.getElementById('chatWorkspaceTab');
    const sessionsPanel = document.getElementById('sessionsPanel');
    const toolsTabGroup = document.getElementById('toolsTabGroup');
    const mapTabGroup = document.getElementById('mapTabGroup');
    const chatTabGroup = document.getElementById('chatTabGroup');
    if (!main || !rulebooksTab || !toolsTab || !mapTab) return;

    main.classList.toggle('tools-mode', toolsActive);
    main.classList.toggle('chat-mode', chatActive);
    main.classList.toggle('map-mode', mapActive);
    main.classList.toggle('sessions-mode', sessionsActive);
    if (sessionsPanel) sessionsPanel.hidden = !sessionsActive;
    const workspaceMode = sessionsActive ? 'sessions' : toolsActive ? 'tools' : chatActive ? 'chat' : mapActive ? 'map' : 'rulebooks';
    if (!sessionsActive && !chatActive) {
      previousNonSessionWorkspaceMode = workspaceMode;
      getState().previousWorkspaceMode = workspaceMode;
    }
    if (getState().workspaceMode !== workspaceMode) {
      getState().workspaceMode = workspaceMode;
      window.GM.storage?.saveState?.();
    }
    rulebooksTab.classList.toggle('active', !toolsActive && !mapActive && !sessionsActive && !chatActive);
    toolsTab.classList.toggle('active', toolsActive);
    mapTab.classList.toggle('active', mapActive);
    sessionsTab?.classList.toggle('active', sessionsActive);
    chatTab?.classList.toggle('active', chatActive);
    toolsTabGroup?.classList.toggle('active', toolsActive);
    mapTabGroup?.classList.toggle('active', mapActive || isMapPopoutOpen());
    chatTabGroup?.classList.toggle('active', chatActive || isChatPopoutOpen());
    rulebooksTab.setAttribute('aria-selected', String(!toolsActive && !mapActive && !sessionsActive && !chatActive));
    toolsTab.setAttribute('aria-selected', String(toolsActive));
    mapTab.setAttribute('aria-selected', String(mapActive));
    sessionsTab?.setAttribute('aria-selected', String(sessionsActive));
    chatTab?.setAttribute('aria-selected', String(chatActive));

    if (toolsActive) {
      sendToolsMessage({ type: 'gm-theme-change', theme: document.documentElement.dataset.theme || 'dark' });
      updateTabButtonLabels();
      return;
    }
    if (chatActive) {
      const chatFrame = document.getElementById('chatFrame');
      if (chatFrame?.contentWindow) chatFrame.contentWindow.postMessage({ type: 'gm-open-tool-panel', panel: 'chat' }, '*');
      return;
    }
    if (mapActive) {
      try {
        const payload = { type: 'gm-theme-change', theme: document.documentElement.dataset.theme || 'dark' };
        document.getElementById('mapFrame')?.contentWindow?.postMessage(payload, '*');
        if (isMapPopoutOpen()) mapPopoutWindow.postMessage(payload, '*');
      } catch {}
      return;
    }

    if (!options.skipViewerRestore) {
      const tab = getCurrentTab();
      const activeViewer = document.querySelector('#viewerFrame > .viewer.active');
      if (tab && !activeViewer) window.GM.pdfviewer?.setTabAndPage?.(tab, getDisplayPage(tab));
    }
    updateTabButtonLabels();
  }

  function setThemeMode(nextMode) {
    const mode = normalizeThemeMode(nextMode);
    const state = getState();
    if (state.themeMode === mode) {
      applyThemeMode(mode);
      return mode;
    }
    state.themeMode = mode;
    window.GM.storage?.saveState?.();
    applyThemeMode(mode);
    return mode;
  }

  function cycleThemeMode() {
    const current = getThemeMode();
    const next = current === 'dark' ? 'light' : current === 'light' ? 'system' : 'dark';
    return setThemeMode(next);
  }

  function bindThemeMediaListener() {
    if (themeMediaListenerBound || !themeMediaQuery) return;
    const handler = () => {
      if (getThemeMode() === 'system') {
        applyThemeMode();
      }
    };
    if (typeof themeMediaQuery.addEventListener === 'function') {
      themeMediaQuery.addEventListener('change', handler);
    } else if (typeof themeMediaQuery.addListener === 'function') {
      themeMediaQuery.addListener(handler);
    }
    themeMediaListenerBound = true;
  }

  function getBookEntries() {
    const books = getBooks();
    const folderOrder = new Map(getBookFolderPaths(books).map((path, index) => [path, index]));
    return Object.entries(books).sort((a, b) => {
      const folderA = normalizeBookFolderPath(a[1]?.folder);
      const folderB = normalizeBookFolderPath(b[1]?.folder);
      const rankA = folderA ? (folderOrder.get(folderA) ?? Number.MAX_SAFE_INTEGER) : -1;
      const rankB = folderB ? (folderOrder.get(folderB) ?? Number.MAX_SAFE_INTEGER) : -1;
      if (rankA !== rankB) return rankA - rankB;
      const orderA = Number(a[1]?.order ?? 0);
      const orderB = Number(b[1]?.order ?? 0);
      if (orderA !== orderB) return orderA - orderB;
      return String(a[1]?.title || a[0]).localeCompare(String(b[1]?.title || b[0]));
    });
  }

  function normalizeSearchText(value) {
    return String(value || '').replace(/\s+/g, ' ').trim();
  }

  function clearSidebarSearchIndex() {
    sidebarSearchEntries.length = 0;
  }

  function registerSidebarSearchEntry({ element, tab, sectionKey, blockKey, navKey, title, text, kind }) {
    if (!element) return null;
    const rawText = normalizeSearchText(text ?? element.innerText ?? element.textContent ?? '');
    if (!rawText) return null;

    const entry = {
      element,
      tab: tab || 'rules',
      sectionKey: sectionKey || '',
      blockKey: blockKey || '',
      navKey: navKey || blockKey || sectionKey || '',
      title: normalizeSearchText(title || ''),
      text: rawText.toLowerCase(),
      rawText,
      kind: kind || 'block',
    };

    sidebarSearchEntries.push(entry);
    return entry;
  }

  function getSidebarSearchIndex() {
    return sidebarSearchEntries.slice();
  }

  function isBookVisible(tab) {
    if (!tab) return false;
    const visibility = getState().bookVisibility || {};
    if (Object.prototype.hasOwnProperty.call(visibility, tab)) {
      return visibility[tab] !== false;
    }

    const book = getBooks()[tab];
    if (book && typeof book.defaultVisible === 'boolean') {
      return Boolean(book.defaultVisible);
    }

    return true;
  }

  function setBookVisible(tab, visible) {
    if (!tab) return false;
    const state = getState();
    if (!state.bookVisibility || typeof state.bookVisibility !== 'object') state.bookVisibility = {};
    const next = Boolean(visible);
    const current = isBookVisible(tab);
    state.bookVisibility[tab] = next;
    if (current !== next) {
      window.GM.storage?.saveState?.();
      return true;
    }
    return false;
  }

  function getVisibleBookEntries() {
    return getBookEntries().filter(([tab]) => isBookVisible(tab));
  }

  function ensureBookVisible(tab) {
    const changed = setBookVisible(tab, true);
    if (changed) {
      buildTabs();
      updateTabButtonLabels();
    }
    syncBookVisibilityPopup();
    return changed;
  }

  function getCurrentTab() {
    return window.GM.pdfviewer?.getActiveTab?.() || getState().activeTab || Object.keys(getBooks())[0] || null;
  }

  function getDisplayPage(tab) {
    const live = window.GM.pdfviewer?.getCurrentDisplayPage?.(tab);
    if (Number.isFinite(Number(live))) return Number(live);

    const book = getBooks()[tab];
    if (!book) return 1;
    const stored = getState().pages?.[tab];
    return Number(stored || book.defaultPage || 1);
  }

  function setViewerTitle(tab, displayPage) {
    if (!dom.viewerTitleEl) return;
    const book = getBooks()[tab];
    if (!book) return;
    dom.viewerTitleEl.textContent = `${book.title} · Page ${displayPage}`;
  }

  function setTabLoading(tab, isLoading) {
    if (!dom.tabsEl || !tab) return;
    const button = dom.tabsEl.querySelector(`button[data-tab="${CSS.escape(tab)}"]`);
    if (!button) return;
    button.classList.toggle('loading', Boolean(isLoading));
  }

  function updateTabButtonLabels() {
    if (!dom.tabsEl) return;

    dom.tabsEl.querySelectorAll('button[data-tab]').forEach((button) => {
      const tab = button.dataset.tab;
      const book = getBooks()[tab];
      if (!book) return;

      button.textContent = `${book.title} · p. ${getDisplayPage(tab)}`;
      const isActiveTab = !document.querySelector('.main')?.classList.contains('tools-mode') && tab === getCurrentTab();
      button.classList.toggle('active', isActiveTab);
      if (isActiveTab && dom.tabsEl?.contains(button)) {
        button.scrollIntoView?.({ behavior: 'smooth', block: 'nearest', inline: 'nearest' });
      }
      button.classList.toggle('loading', Boolean(window.GM.pdfviewer?.isTabLoading?.(tab)));
      const isLan = window.GM.data?.getStatus?.().mode === 'lan';
      const exists = lanPdfAvailability.get(tab);
      const unavailable = isLan && exists === false;
      const pending = isLan && exists === undefined;
      button.disabled = unavailable || pending;
      button.classList.toggle('missing-local-pdf', unavailable);
      button.classList.toggle('checking-local-pdf', pending);
      if (unavailable) {
        button.title = `Unavailable in LAN mode: ${book.file || 'PDF path not set'} is not present on the GM computer.`;
        button.setAttribute('aria-label', `${book.title}, PDF unavailable locally`);
      } else if (pending) {
        button.title = 'Checking that this PDF is available on the GM computer…';
        button.setAttribute('aria-label', `${book.title}, checking local PDF`);
      } else {
        button.removeAttribute('title');
        button.setAttribute('aria-label', `${book.title} page ${getDisplayPage(tab)}`);
      }
    });
  }

  const lanPdfAvailability = new Map();
  let lanPdfCheckSignature = '';
  let lanPdfCheckPromise = null;
  async function refreshLanPdfAvailability() {
    if (window.GM.data?.getStatus?.().mode !== 'lan') return;
    const entries = getBookEntries();
    const signature = entries.map(([key, book]) => `${key}:${book.file || ''}`).join('|');
    if (signature === lanPdfCheckSignature) return lanPdfCheckPromise;
    lanPdfCheckSignature = signature;
    lanPdfAvailability.clear();
    updateTabButtonLabels();
    lanPdfCheckPromise = Promise.all(entries.map(async ([key, book]) => {
      const path = String(book.file || '').trim();
      if (!path || !/\.pdf(?:$|[?#])/i.test(path)) return [key, false];
      try {
        const url = new URL(path, document.baseURI);
        if (url.origin !== window.location.origin) return [key, false];
        const response = await fetch(url.href, { method: 'HEAD', cache: 'no-store', credentials: 'same-origin' });
        return [key, response.ok];
      } catch { return [key, false]; }
    })).then((results) => {
      results.forEach(([key, exists]) => lanPdfAvailability.set(key, exists));
      updateTabButtonLabels();
    }).catch(() => {
      entries.forEach(([key]) => lanPdfAvailability.set(key, false));
      updateTabButtonLabels();
    });
    return lanPdfCheckPromise;
  }


  function syncBookVisibilityPopup() {
    const root = document.getElementById('gmPopupRoot');
    if (!root || root.hidden) return;
    const panel = root.querySelector('.book-visibility-panel');
    if (!panel) return;
    panel.querySelectorAll('input[type="checkbox"][data-tab]').forEach((input) => {
      input.checked = isBookVisible(input.dataset.tab);
    });
  }

  function getSidebarElementByKeys(sectionKey, blockKey) {
    if (sectionKey === 'sidebar-notes' || blockKey === 'sidebar-notes') {
      return window.GM.notes?.getPanelEl?.() || null;
    }
    if (blockKey && blockEls.has(blockKey)) return blockEls.get(blockKey);
    if (sectionKey && sectionEls.has(sectionKey)) return sectionEls.get(sectionKey);
    return null;
  }

  function flashElement(el) {
    if (!el) return;
    el.classList.remove('flash-highlight');
    void el.offsetWidth;
    el.classList.add('flash-highlight');
    window.setTimeout(() => el.classList.remove('flash-highlight'), 1200);
  }

  function escapeRegExp(value) {
    return String(value || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  function clearSidebarInlineHighlight(root = activeSidebarHighlightRoot) {
    if (!root) return;
    const marks = root.querySelectorAll?.('mark.search-inline-highlight') || [];
    marks.forEach((mark) => {
      const textNode = document.createTextNode(mark.textContent || '');
      mark.replaceWith(textNode);
    });
    if (activeSidebarHighlightRoot === root) {
      activeSidebarHighlightRoot = null;
    }
  }

  function highlightSidebarElementText(root, query) {
    if (!root) return false;
    const cleaned = String(query || '').trim();
    if (!cleaned) {
      clearSidebarInlineHighlight(root);
      return false;
    }

    if (activeSidebarHighlightRoot && activeSidebarHighlightRoot !== root) {
      clearSidebarInlineHighlight(activeSidebarHighlightRoot);
    }

    clearSidebarInlineHighlight(root);

    const escaped = escapeRegExp(cleaned);
    const previewRegex = new RegExp(escaped, 'i');
    const wrapRegex = new RegExp(escaped, 'gi');
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        const parent = node.parentElement;
        if (!parent) return NodeFilter.FILTER_REJECT;
        if (parent.closest('mark.search-inline-highlight, textarea, input, script, style, select, option')) {
          return NodeFilter.FILTER_REJECT;
        }
        return previewRegex.test(node.nodeValue || '') ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
      },
    });

    const nodes = [];
    while (walker.nextNode()) {
      nodes.push(walker.currentNode);
    }

    let matched = false;
    nodes.forEach((node) => {
      const source = String(node.nodeValue || '');
      if (!source) return;
      wrapRegex.lastIndex = 0;
      let lastIndex = 0;
      const frag = document.createDocumentFragment();
      let nodeMatched = false;
      source.replace(wrapRegex, (match, offset) => {
        if (offset > lastIndex) {
          frag.appendChild(document.createTextNode(source.slice(lastIndex, offset)));
        }
        const mark = document.createElement('mark');
        mark.className = 'search-inline-highlight';
        mark.textContent = match;
        frag.appendChild(mark);
        lastIndex = offset + match.length;
        matched = true;
        nodeMatched = true;
        return match;
      });
      if (!nodeMatched) return;
      if (lastIndex < source.length) {
        frag.appendChild(document.createTextNode(source.slice(lastIndex)));
      }
      node.parentNode?.replaceChild(frag, node);
    });

    if (matched) {
      activeSidebarHighlightRoot = root;
    }

    return matched;
  }

  function revealSidebarElement(el) {
    if (!el) return;

    if (el.matches?.('details')) {
      el.open = true;
    }

    let current = el;
    while (current) {
      const details = current.closest ? current.closest('details') : null;
      if (!details) break;
      details.open = true;
      current = details.parentElement;
      if (!current || current === dom.sidebarContentEl) break;
    }

    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    flashElement(el);

    if (el.id === 'sidebarNotesPanel' || el.classList.contains('sidebar-notes')) {
      window.setTimeout(() => window.GM.notes?.focus?.(), 50);
    }
  }

  function installSidebarDelegation() {
    if (!dom.sidebarContentEl || dom.sidebarContentEl.dataset.sidebarDelegationBound === 'true') return;

    const closeMobileSidebarForNavigation = () => {
      if (isMobileSidebarViewport() && document.querySelector('.app')?.classList.contains('mobile-sidebar-open')) {
        setMobileSidebarOpen(false);
      }
    };

    const activate = async (target) => {
      const tab = target.dataset.tab;
      const displayPage = Number(target.dataset.page) || 1;
      const highlightText = target.dataset.highlight || '';
      if (!tab) return;
      setWorkspaceMode('rulebooks', { skipViewerRestore: true });
      await window.GM.pdfviewer?.setTabAndPage?.(tab, displayPage, { highlightText });
    };

    dom.sidebarContentEl.addEventListener('click', async (event) => {
      const target = event.target.closest('[data-tab][data-page]');
      if (!target || !dom.sidebarContentEl.contains(target)) return;

      event.preventDefault();
      closeMobileSidebarForNavigation();
      await activate(target);
    });

    dom.sidebarContentEl.addEventListener('keydown', async (event) => {
      const target = event.target.closest('[data-tab][data-page]');
      if (!target || !dom.sidebarContentEl.contains(target)) return;
      if (event.key !== 'Enter' && event.key !== ' ') return;

      event.preventDefault();
      closeMobileSidebarForNavigation();
      await activate(target);
    });

    dom.sidebarContentEl.dataset.sidebarDelegationBound = 'true';
  }

  function normalizePersistKey(section, sectionIndex) {
    return section.id
      ? window.GM.utils.slugify(section.id)
      : `${sectionIndex}-${window.GM.utils.slugify(section.title || 'section')}`;
  }

  function syncPersistedNestedDetails() {
    if (!dom.sidebarContentEl) return;

    dom.sidebarContentEl.querySelectorAll('details[data-persist-key], details.subsection').forEach((details) => {
      if (details.dataset.persistBound === 'true') return;
      const key = details.dataset.persistKey || details.dataset.sectionKey || details.dataset.blockKey || window.GM.utils.slugify(details.querySelector(':scope > summary')?.textContent || 'details');
      const persisted = getState().openSections?.[key];
      if (typeof persisted === 'boolean') details.open = persisted;

      details.addEventListener('toggle', () => {
        getState().openSections[key] = details.open;
        window.GM.storage?.saveState?.();
      });

      details.dataset.persistBound = 'true';
    });
  }

  function resetSidebarPanels() {
    currentDocumentStickyCleanup?.();
    sectionEls.clear();
    blockEls.clear();
    clearSidebarSearchIndex();

    [dom.sidebarRulesPanelBodyEl, dom.sidebarCurrentPanelBodyEl, dom.sidebarSearchPanelBodyEl].forEach((panelBody) => {
      if (!panelBody) return;
      panelBody.dataset.rendered = '';
      panelBody.replaceChildren();
    });
  }

  function refreshSidebarFromData() {
    resetSidebarPanels();
    renderSidebar();
  }

  const SIDEBAR_TAB_META = {
    rules: { label: 'Rules', icon: 'brand' },
    current: { label: 'Current', icon: 'calendar' },
    search: { label: 'Search', icon: 'search' },
  };

  const NAV_ICON_SVG = {
    calendar: '<svg class="nav-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><rect x="3.5" y="5" width="17" height="16" rx="2" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M7.5 3v4M16.5 3v4M3.5 9.5h17M8 13h.01M12 13h.01M16 13h.01M8 17h.01M12 17h.01" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
    search: '<svg class="nav-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><circle cx="10.8" cy="10.8" r="6.8" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="m16 16 4.3 4.3" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
    list: '<svg class="nav-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><circle cx="5" cy="6" r="1.2" fill="currentColor"/><circle cx="5" cy="12" r="1.2" fill="currentColor"/><circle cx="5" cy="18" r="1.2" fill="currentColor"/><path d="M9 6h10M9 12h10M9 18h10" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
    book: '<svg class="nav-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H12v17H6.5A2.5 2.5 0 0 0 4 22.5zM20 5.5A2.5 2.5 0 0 0 17.5 3H12v17h5.5a2.5 2.5 0 0 1 2.5 2.5z" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/><path d="M7 7h2M7 10h2M15 7h2M15 10h2" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>',
  };

  const dirtyWorkspaceDocumentPaths = new Set();
  let currentDocumentStickyCleanup = null;
  let lastCurrentDocumentScroll = null;

  function bindCurrentDocumentStickyHeader(documentTabs, stickyHeader, panelBody) {
    currentDocumentStickyCleanup?.();
    const update = () => {
      if (!documentTabs?.isConnected || !stickyHeader?.isConnected) return;
      const app = document.querySelector('.app');
      const mobileReader = app?.classList.contains('mobile-entity-document-open');
      const scrollRoot = mobileReader ? panelBody : dom.sidebarPanelsEl;
      if (!scrollRoot) return;
      const tabsRect = documentTabs.getBoundingClientRect();
      const rootRect = scrollRoot.getBoundingClientRect();
      const stickyVisible = tabsRect.bottom <= rootRect.top + 1;
      stickyHeader.hidden = !stickyVisible;
      const mobileClose = panelBody.querySelector('.mobile-document-close');
      mobileClose?.classList.toggle('is-sticky-replaced', mobileReader && stickyVisible);
    };
    const onScroll = () => window.requestAnimationFrame(update);
    const roots = new Set([dom.sidebarPanelsEl, panelBody].filter(Boolean));
    roots.forEach((root) => root.addEventListener('scroll', onScroll, { passive: true }));
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll, { passive: true });
    const app = document.querySelector('.app');
    const appObserver = app && typeof MutationObserver === 'function'
      ? new MutationObserver(onScroll)
      : null;
    appObserver?.observe(app, { attributes: true, attributeFilter: ['class'] });
    currentDocumentStickyCleanup = () => {
      roots.forEach((root) => root.removeEventListener('scroll', onScroll));
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
      appObserver?.disconnect();
      currentDocumentStickyCleanup = null;
    };
    update();
  }

  const VISIBILITY_ICON_SVGS = {
    shared: '<svg viewBox="0 0 16 16" aria-hidden="true" focusable="false"><path d="M1.5 8s2.5-4.5 6.5-4.5S14.5 8 14.5 8s-2.5 4.5-6.5 4.5S1.5 8 1.5 8z" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/><circle cx="8" cy="8" r="2" fill="none" stroke="currentColor" stroke-width="1.5"/></svg>',
    private: '<svg viewBox="0 0 16 16" aria-hidden="true" focusable="false"><rect x="3" y="7" width="10" height="6.5" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M5 7V5a3 3 0 0 1 6 0v2" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>',
    hidden: '<svg viewBox="0 0 16 16" aria-hidden="true" focusable="false"><rect x="3" y="7" width="10" height="6.5" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M5 7V5a3 3 0 0 1 6 0v2" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>',
    partial: '<svg viewBox="0 0 16 16" aria-hidden="true" focusable="false"><circle cx="6" cy="5.5" r="2.2" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M2 13c0-2.1 1.8-3.6 4-3.6s4 1.5 4 3.6" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/><path d="M11 4.2a2 2 0 0 1 0 3.6M13.5 13c0-1.5-1-2.8-2.4-3.3" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>',
    'gm-only': '<svg viewBox="0 0 16 16" aria-hidden="true" focusable="false"><circle cx="6" cy="5.5" r="2.2" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M2 13c0-2.1 1.8-3.6 4-3.6s4 1.5 4 3.6" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/><path d="M11 4.2a2 2 0 0 1 0 3.6M13.5 13c0-1.5-1-2.8-2.4-3.3" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>',
  };

  function applyDocumentVisibilityBadge(el, path) {
    if (!el) return;
    const isDot = el.dataset.visibilityCompact === 'dot';
    const info = window.GM.data?.getStatus?.().mode === 'lan'
      ? window.GM.lan?.getDocumentVisibilityInfo?.(path)
      : null;
    if (!info) {
      el.hidden = true;
      el.textContent = '';
      el.removeAttribute('title');
      el.removeAttribute('aria-label');
      el.dataset.visibilityState = '';
      return;
    }
    el.hidden = false;
    const iconSvg = VISIBILITY_ICON_SVGS[info.state] || VISIBILITY_ICON_SVGS.shared;
    if (isDot) {
      el.innerHTML = iconSvg;
    } else {
      el.innerHTML = iconSvg;
      const labelSpan = document.createElement('span');
      labelSpan.textContent = info.label;
      el.appendChild(labelSpan);
    }
    el.title = info.title;
    el.setAttribute('aria-label', info.title);
    el.dataset.visibilityState = info.state;
  }

  function createDocumentVisibilityBadge(path, { compact = false } = {}) {
    const badge = document.createElement('span');
    badge.className = compact ? 'gm-visibility-dot' : 'gm-visibility-badge';
    badge.dataset.visibilityPath = String(path || '');
    if (compact) badge.dataset.visibilityCompact = 'dot';
    applyDocumentVisibilityBadge(badge, path);
    return badge;
  }

  function refreshDocumentVisibilityBadges() {
    document.querySelectorAll('[data-visibility-path]').forEach((el) => {
      applyDocumentVisibilityBadge(el, el.dataset.visibilityPath);
    });
  }

  window.addEventListener('gm-lan-visibility-changed', refreshDocumentVisibilityBadges);

  function renderCurrentDocumentStickyHeader(activeDocument) {
    const header = document.createElement('div');
    header.className = 'gm-current-document-sticky';
    header.hidden = true;

    const identity = document.createElement('div');
    identity.className = 'gm-current-document-sticky-identity';
    const portraitPath = String(activeDocument.portrait || '').trim();
    if (portraitPath && typeof window.GM.data?.resolveAssetUrl === 'function') {
      const portraitImg = document.createElement('img');
      portraitImg.className = 'gm-current-document-sticky-portrait';
      portraitImg.alt = '';
      portraitImg.hidden = true;
      portraitImg.addEventListener('error', () => {
        portraitImg.hidden = true;
        portraitImg.removeAttribute('src');
      });
      identity.append(portraitImg);
      Promise.resolve(window.GM.data.resolveAssetUrl(portraitPath))
        .then((url) => {
          if (!url || !portraitImg.isConnected) return;
          portraitImg.src = url;
          portraitImg.hidden = false;
        })
        .catch(() => {});
    }
    const type = document.createElement('span');
    type.className = 'gm-current-document-sticky-type';
    type.textContent = String(activeDocument.type || 'note').toUpperCase();
    const name = document.createElement('strong');
    name.className = 'gm-current-document-sticky-name';
    name.textContent = activeDocument.name || 'Untitled';
    identity.append(type, name, createDocumentVisibilityBadge(activeDocument.path));

    const actions = document.createElement('div');
    actions.className = 'gm-current-document-sticky-actions';
    const edit = document.createElement('button');
    edit.type = 'button';
    edit.className = 'gm-current-document-sticky-action gm-workspace-tab-edit';
    const isEditingInline = isSidebarNoteDocument(activeDocument) && inlineNoteEditorState.path === activeDocument.path;
    edit.classList.toggle('is-editing', isEditingInline);
    edit.innerHTML = isEditingInline ? '✓' : GM_ICONS.pencil(18);
    edit.title = isEditingInline ? `Done editing ${name.textContent}` : `Edit ${name.textContent}`;
    edit.setAttribute('aria-label', edit.title);
    edit.addEventListener('click', () => openSidebarMarkdownEditor('current'));
    markDocumentEditSensitive(edit, activeDocument.path, edit.title);

    const rename = document.createElement('button');
    rename.type = 'button';
    rename.className = 'gm-current-document-sticky-action gm-workspace-tab-rename';
    rename.textContent = 'Aa';
    rename.title = `Rename ${name.textContent}`;
    rename.setAttribute('aria-label', `Rename ${name.textContent}`);
    rename.addEventListener('click', async () => {
      try {
        const current = window.GM.sidebarData?.getActiveDocument?.();
        const nextName = await showAppPrompt({ title: 'Rename document', label: 'Document name', value: current?.name || name.textContent, confirmLabel: 'Rename' });
        if (!nextName?.trim() || nextName.trim() === current?.name) return;
        await window.GM.sidebarData?.renameActiveDocument?.(nextName.trim());
      } catch (error) { showAppAlert(`Could not rename document: ${error?.message || error}`); }
    });
    markReadOnlySensitive(rename, 'Renaming is disabled because server data is read-only. Download a copy to edit.');

    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'gm-current-document-sticky-action gm-current-document-sticky-close';
    close.textContent = '×';
    close.title = `Close ${name.textContent}`;
    close.setAttribute('aria-label', `Close ${name.textContent}`);
    close.addEventListener('click', async () => {
      try { await window.GM.sidebarData?.closeDocument?.(activeDocument.path); }
      catch (error) { showAppAlert(`Could not close document: ${error?.message || error}`); }
    });

    if (isDisplayableDocument(activeDocument) && !(window.GM.lan?.me && window.GM.lan.me.role !== 'gm')) {
      const displayToggle = document.createElement('button');
      displayToggle.type = 'button';
      displayToggle.className = 'gm-current-document-sticky-action';
      displayToggle.dataset.displayDocPath = String(activeDocument.path || '');
      displayToggle.dataset.displayCompact = 'true';
      const showShare = isDisplayPopoutOpen();
      displayToggle.hidden = !showShare;
      displayToggle.style.display = showShare ? '' : 'none';
      displayToggle.addEventListener('click', () => toggleDisplayDocument(activeDocument));
      actions.append(displayToggle);
    }
    actions.append(edit, rename, close);
    header.append(identity, actions);
    return header;
  }

  function updateReadOnlyInterface() {
    const status = window.GM.data?.getStatus?.() || {};
    const readOnly = Boolean(status.readOnly);
    const indicator = document.getElementById('dataModeIndicator');
    if (indicator) {
      indicator.hidden = !readOnly;
      indicator.setAttribute('aria-hidden', String(!readOnly));
      indicator.title = readOnly
        ? 'Server data cannot be edited here. Download a copy and connect that folder to make changes.'
        : '';
    }
    document.querySelectorAll('[data-readonly-sensitive="true"]').forEach((button) => {
      const playerRestricted = status.mode === 'lan' && window.GM.lan?.me?.role === 'player'
        && button.dataset.editDocumentPath
        && !/^(characters|notes)\//i.test(button.dataset.editDocumentPath);
      button.disabled = readOnly || Boolean(playerRestricted);
      button.setAttribute('aria-disabled', String(readOnly || Boolean(playerRestricted)));
      const title = readOnly ? button.dataset.readOnlyTitle
        : playerRestricted ? button.dataset.playerReadOnlyTitle
          : button.dataset.enabledTitle;
      if (title) button.title = title;
      else button.removeAttribute('title');
      if (button.dataset.editDocumentLabel) {
        button.setAttribute('aria-label', playerRestricted ? `${button.dataset.editDocumentLabel} (not available to players)` : button.dataset.editDocumentLabel);
      }
    });
    return readOnly;
  }

  function markReadOnlySensitive(button, message = 'Disabled because server data is read-only. Download a copy to edit.') {
    if (!button) return;
    button.dataset.readonlySensitive = 'true';
    button.dataset.readOnlyTitle = message;
    button.dataset.enabledTitle = button.title || '';
    updateReadOnlyInterface();
  }

  function markDocumentEditSensitive(button, path, label) {
    if (!button) return;
    button.dataset.editDocumentPath = String(path || '');
    button.dataset.editDocumentLabel = label;
    button.dataset.playerReadOnlyTitle = /^(?:NPCs and Monsters|monsters)\//i.test(String(path || ''))
      ? 'Players cannot edit monster documents. Ask the GM to make changes.'
      : 'Players can edit visible character and note documents only.';
    markReadOnlySensitive(button);
  }

  function updateDocumentEditLocks(locks = {}) {
    const me = window.GM.lan?.me;
    updateReadOnlyInterface();
    document.querySelectorAll('[data-edit-document-path]').forEach((button) => {
      const path = button.dataset.editDocumentPath;
      const lock = locks?.[path];
      const heldByOther = Boolean(lock && me && lock.name !== me.name);
      if (heldByOther) {
        button.disabled = true;
        button.setAttribute('aria-disabled', 'true');
      }
      button.classList.toggle('is-lock-disabled', heldByOther);
      if (heldByOther) {
        button.title = `Being edited by ${lock.name}`;
        if (button.dataset.editDocumentLabel) button.setAttribute('aria-label', `${button.dataset.editDocumentLabel} (being edited by ${lock.name})`);
      }
    });
  }

  function setWorkspaceDocumentDirty(path, dirty) {
    const documentPath = String(path || '');
    if (!documentPath) return;
    if (dirty) dirtyWorkspaceDocumentPaths.add(documentPath);
    else dirtyWorkspaceDocumentPaths.delete(documentPath);

    document.querySelectorAll('.gm-workspace-tab').forEach((tab) => {
      if (tab.dataset.documentPath !== documentPath) return;
      const label = tab.querySelector('.gm-workspace-tab-label');
      let marker = tab.querySelector('.gm-workspace-tab-dirty-dot');
      if (dirty && !marker) {
        marker = document.createElement('span');
        marker.className = 'gm-workspace-tab-dirty-dot';
        marker.setAttribute('aria-hidden', 'true');
        tab.insertBefore(marker, label || tab.firstChild);
      } else if (!dirty && marker) {
        marker.remove();
      }
      const name = label?.textContent || documentPath.split('/').pop().replace(/\.md$/i, '');
      tab.classList.toggle('is-dirty', Boolean(dirty));
      tab.setAttribute('aria-label', `${name}${dirty ? ', unsaved changes' : ''}`);
      tab.title = `${name} — ${documentPath}${dirty ? ' — Unsaved changes' : ''}`;
    });
  }

  function moveDirtyWorkspaceDocumentPath(oldPath, newPath) {
    if (!dirtyWorkspaceDocumentPaths.delete(oldPath)) return;
    dirtyWorkspaceDocumentPaths.add(newPath);
  }

  const SIDEBAR_TABS = ['rules', 'current', 'search'];

  function getSidebarSections() {
    return Array.isArray(window.SIDEBAR_SECTIONS) ? window.SIDEBAR_SECTIONS : [];
  }

  function getSidebarSectionTab(section) {
    return String(section?.tab || 'rules') === 'current' ? 'current' : 'rules';
  }

  function getSidebarTabs() {
    return SIDEBAR_TABS.slice();
  }

  function getSidebarTabMeta(tab) {
    return SIDEBAR_TAB_META[String(tab || 'rules')] || { label: String(tab || 'rules'), icon: '▸' };
  }

  function getCurrentSections() {
    return getSidebarSections().filter((section) => getSidebarSectionTab(section) === 'current');
  }

  function getCurrentSubTabId() {
    const sections = getCurrentSections();
    if (!sections.length) return '';
    const state = getState();
    const desired = String(state.currentSubTab || '').trim();
    if (desired && sections.some((section) => section.id === desired)) {
      return desired;
    }
    return sections[0].id || '';
  }

  function setCurrentSubTabId(nextId) {
    const id = String(nextId || '').trim();
    const state = getState();
    if (state.currentSubTab === id) return id;
    state.currentSubTab = id;
    window.GM.storage?.saveState?.();
    if (dom.sidebarCurrentPanelBodyEl) {
      dom.sidebarCurrentPanelBodyEl.dataset.rendered = '';
    }
    window.GM.ui?.refreshSidebarFromData?.();
    return id;
  }

  function setCurrentSubTabBySectionKey(sectionKey) {
    const sections = getCurrentSections();
    const key = String(sectionKey || '').trim();
    if (!key) return '';

    const match = sections.find((section, sectionIndex) => {
      const derivedKey = normalizePersistKey(section, sectionIndex);
      return section.id === key || derivedKey === key;
    });

    if (!match) return '';
    return setCurrentSubTabId(match.id || key);
  }

  function syncCurrentSubTabUi(activeId) {
    const panelBody = dom.sidebarCurrentPanelBodyEl;
    if (!panelBody) return;

    const nextId = String(activeId || getCurrentSubTabId() || '').trim();
    panelBody.querySelectorAll('button[data-current-subtab]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.currentSubTab === nextId);
    });
    panelBody.querySelectorAll('.current-subtab-panel').forEach((pane) => {
      pane.hidden = pane.dataset.sectionKey !== nextId && pane.dataset.currentSubTab !== nextId;
    });
  }

  function renderSidebarSectionBlocks(sectionKey, tab, section, bodyEl) {
    (section.blocks || []).forEach((block, blockIndex) => {
      const blockKey = `${sectionKey}/block-${blockIndex}-${window.GM.utils.slugify(block.id || block.title || 'block')}`;
      const collapsible = Boolean(block.collapsible);
      let nested;

      if (collapsible) {
        nested = document.createElement('details');
        nested.className = 'nested-block subsection';
        nested.dataset.sectionKey = sectionKey;
        nested.dataset.sectionTab = tab;
        nested.dataset.blockKey = blockKey;
        nested.dataset.persistKey = blockKey;
        nested.open = block.expanded !== false;
        const summary = document.createElement('summary');
        summary.textContent = block.title || section.title || '';
        nested.appendChild(summary);
      } else {
        nested = document.createElement('div');
        nested.className = 'nested-block';
        nested.dataset.sectionKey = sectionKey;
        nested.dataset.sectionTab = tab;
        nested.dataset.blockKey = blockKey;

        if (block.title) {
          const title = document.createElement('div');
          title.className = 'nested-title';
          title.textContent = block.title;
          nested.appendChild(title);
        }
      }

      const nestedBody = document.createElement('div');
      nestedBody.className = collapsible ? 'subsection-body nested-body' : 'nested-body';
      nestedBody.innerHTML = block.html || (block.text ? `<div class="nested-text">${window.GM.utils.escapeHtml(block.text)}</div>` : '');

      // Last-mile image recovery for the actual rendered DOM. The active
      // document renderer currently emits: !<a href="...image...">Label</a>.
      // Convert that exact shape into a real image before decoration.
      nestedBody.querySelectorAll('a[href]').forEach((link) => {
        const href = String(link.getAttribute('href') || '').trim();
        if (!/\.(?:png|jpe?g|gif|webp|svg|avif)(?:[?#].*)?$/i.test(href)) return;
        const prev = link.previousSibling;
        if (!prev || prev.nodeType !== Node.TEXT_NODE || !String(prev.nodeValue || '').endsWith('!')) return;

        prev.nodeValue = String(prev.nodeValue || '').slice(0, -1);

        const img = document.createElement('img');
        img.className = 'sidebar-markdown-image';
        img.alt = String(link.textContent || '').trim();
        img.loading = 'lazy';
        img.setAttribute('data-gm-image-source', href);
        // Local data images are resolved through the connected data folder or
        // its manifest. Do not request the markdown's relative URL first: it
        // may 404 before resolveSidebarImages replaces it with the real URL.
        if (/^(?:https?:)?\/\//i.test(href) || href.startsWith('/')) img.src = href;

        const next = link.nextSibling;
        if (next && next.nodeType === Node.TEXT_NODE) {
          const widthMatch = String(next.nodeValue || '').match(/^\s*\{\s*width\s*=\s*(\d+)\s*\}\s*$/i);
          if (widthMatch) {
            const width = Math.max(1, Math.min(2000, Number(widthMatch[1])));
            img.style.width = `${width}px`;
            img.style.maxWidth = '100%';
            img.style.height = 'auto';
            next.remove();
          }
        }
        link.replaceWith(img);
      });
      decorateJumpLinks(nestedBody);
      const activeDocument = tab === 'current' ? window.GM.sidebarData?.getActiveDocument?.() : null;
      const isDiceLinkedDocument = ['character', 'monster'].includes(activeDocument?.type)
        || /^(characters|monsters)\//i.test(String(activeDocument?.path || ''));
      decorateDiceReferences(nestedBody, tab === 'current' && isDiceLinkedDocument);
      window.GM.sidebarData?.resolveSidebarImages?.(nestedBody).catch?.(() => {});
      window.GM.sidebarData?.bindTrackerEvents?.(nestedBody);
      nested.appendChild(nestedBody);
      bodyEl.appendChild(nested);

      blockEls.set(blockKey, nested);
      registerSidebarSearchEntry({
        element: nested,
        tab,
        sectionKey,
        blockKey,
        navKey: blockKey,
        title: block.title || section.title || '',
        text: nested.innerText || nested.textContent || '',
        kind: 'block',
      });
    });
  }


  function fgChildText(parent, selector, fallback = '') {
    const node = parent?.querySelector?.(selector);
    return String(node?.textContent ?? fallback).trim();
  }

  function fgMainValue(character, field) {
    const main = character?.querySelector?.('main');
    if (!main) return '';
    const wanted = String(field || '').trim().toLowerCase();
    const direct = Array.from(main.children || []).find((child) =>
      String(child.tagName || '').toLowerCase() === wanted
    );
    if (direct) return fgCleanName(direct.textContent);
    const nested = main.querySelector?.(wanted);
    return fgCleanName(nested?.textContent || '');
  }

  function fgMainHasValue(character, field) {
    const main = character?.querySelector?.('main');
    if (!main) return false;
    const wanted = String(field || '').trim().toLowerCase();
    return Array.from(main.querySelectorAll?.('*') || []).some((node) =>
      String(node.tagName || '').toLowerCase() === wanted
    );
  }

  function fgList(parent, selector) {
    const container = parent?.querySelector?.(selector);
    if (!container) return [];
    return Array.from(container.children || []);
  }

  function fgCleanName(value) {
    return String(value || '').replace(/\s+/g, ' ').trim();
  }

  function fgNormalizeImportTitle(value) {
    return fgCleanName(value)
      .replace(/[’‘]/g, "'")
      .replace(/[“”]/g, '"')
      .replace(/[–—]/g, '-')
      .replace(/[*_`]+/g, '')
      .trim()
      .toLocaleLowerCase();
  }

  function fgStripRepeatedImportTitle(description, title) {
    const desc = fgCleanName(description);
    const wanted = fgNormalizeImportTitle(title);
    if (!desc || !wanted) return desc;

    const normalized = fgNormalizeImportTitle(desc);
    if (normalized === wanted) return '';

    const lowerDesc = desc.toLocaleLowerCase();
    const lowerTitle = fgCleanName(title).toLocaleLowerCase();
    if (!lowerDesc.startsWith(lowerTitle)) return desc;

    const remainder = desc.slice(lowerTitle.length).replace(/^[\s:;,.\-–—]+/, '').trim();
    return remainder || desc;
  }

  function fgMarkdownEscape(value) {
    return String(value || '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ').trim();
  }


  function fgCanonicalReferenceName(value, kind = '') {
    let text = fgCleanName(value)
      .replace(/[’‘]/g, "'")
      .replace(/[“”]/g, '"')
      .replace(/[–—]/g, '-')
      .replace(/\s+/g, ' ')
      .trim()
      .toLocaleLowerCase();

    if (String(kind || '').toLowerCase() === 'hindrances') {
      text = text.replace(/\s*\((?:minor|major)\)\s*$/i, '').trim();
    }
    return text;
  }

  function fgReferenceMatches(kind, name, preferredTypes = []) {
    const label = fgCleanName(name);
    if (!label) return [];

    const types = [kind, ...preferredTypes].filter(Boolean);
    const canonical = fgCanonicalReferenceName(label, kind);
    const variants = [label];

    if (kind === 'ancestries') {
      if (/s$/i.test(label) && label.length > 1) variants.push(label.slice(0, -1));
      else variants.push(`${label}s`);
    }

    if (kind === 'hindrances') {
      const baseLabel = label.replace(/\s*\((?:minor|major)\)\s*$/i, '').trim();
      if (baseLabel && fgCanonicalReferenceName(baseLabel, kind) !== canonical) {
        variants.push(baseLabel);
      }
    }

    // Character-import exception: Fantasy Grounds names Arcane Background
    // edges as "Arcane Background (Druid)", while the Reference Index may
    // contain the actual edge as simply "Druid". Try the parenthesized
    // specialization only for edge matching during character import.
    if (kind === 'edges') {
      const arcaneMatch = label.match(/^Arcane Background\s*\((.+)\)$/i);
      if (arcaneMatch && arcaneMatch[1].trim()) {
        const arcaneName = arcaneMatch[1].trim();
        if (fgCanonicalReferenceName(arcaneName, kind) !== canonical) {
          variants.push(arcaneName);
        }
      }
    }

    const matches = [];
    const seen = new Set();

    // Use the normal index matcher first.
    for (const variant of variants) {
      const found = window.GM.referenceIndex?.matchingEntries?.(variant, types) || [];
      found.forEach((entry) => {
        const entryCanonical = fgCanonicalReferenceName(entry?.label || '', kind);
        const aliasMatch = Array.isArray(entry?.aliases)
          && entry.aliases.some((alias) => fgCanonicalReferenceName(alias, kind) === canonical);

        if (entryCanonical !== canonical && !aliasMatch) return;

        const id = `${entry.category}:${entry.key}`;
        if (!seen.has(id)) {
          seen.add(id);
          matches.push(entry);
        }
      });
    }

    // Fallback: scan the in-memory index directly. This catches punctuation or
    // severity formatting differences that the generic matcher cannot see.
    const index = window.GM.referenceIndex?.getIndex?.() || window.REFERENCE_INDEX || {};
    for (const type of Array.from(new Set(types))) {
      const bucket = index[type] || {};
      Object.entries(bucket).forEach(([key, entry]) => {
        const entryCanonical = fgCanonicalReferenceName(entry?.label || '', kind);
        const aliasMatch = Array.isArray(entry?.aliases)
          && entry.aliases.some((alias) => fgCanonicalReferenceName(alias, kind) === canonical);

        if (entryCanonical !== canonical && !aliasMatch) return;

        const id = `${type}:${key}`;
        if (!seen.has(id)) {
          seen.add(id);
          matches.push({ category: type, key, ...entry });
        }
      });
    }

    return matches;
  }


  function fgReferenceSelectionKey(kind, label) {
    return `${String(kind || '').toLowerCase()}:${fgCleanName(label).toLowerCase()}`;
  }

    function fgReferenceEntry(kind, name, preferredTypes = []) {
    const label = fgCleanName(name);
    if (!label) return null;

    // Character-import exception: for "Arcane Background (Druid)",
    // prefer the actual indexed edge "Druid" over the literal FG label.
    if (kind === 'edges') {
      const arcaneMatch = label.match(/^Arcane Background\s*\((.+)\)$/i);
      if (arcaneMatch && arcaneMatch[1].trim()) {
        const arcaneLabel = arcaneMatch[1].trim();
        const arcaneMatches = fgReferenceMatches('edges', arcaneLabel, preferredTypes);
        const arcaneSelection = fgImportReferenceSelections.get(fgReferenceSelectionKey('edges', arcaneLabel));
        if (arcaneSelection === '__none__') return null;
        if (arcaneSelection) {
          const selected = arcaneMatches.find((entry) => entry.key === arcaneSelection);
          if (selected) {
            return {
              label: selected.label || arcaneLabel,
              source: selected.source,
            };
          }
        }

        if (arcaneMatches.length === 1) {
          const entry = arcaneMatches[0];
          return {
            label: entry.label || arcaneLabel,
            source: entry.source,
          };
        }

        if (arcaneMatches.length > 1) {
          return {
            ambiguous: true,
            label: arcaneLabel,
            matches: arcaneMatches,
          };
        }
      }
    }

    const matches = fgReferenceMatches(kind, label, preferredTypes);
    const chosenKey = fgImportReferenceSelections.get(
      fgReferenceSelectionKey(kind, label)
    );

    if (chosenKey === '__none__') return null;
    if (chosenKey) {
      const selected = matches.find((entry) => entry.key === chosenKey);
      if (selected) {
        return { label: selected.label || label, source: selected.source };
      }
    }

    if (matches.length === 1) {
      const entry = matches[0];
      if (kind === 'ancestries') {
        const bucket = window.REFERENCE_INDEX?.[entry.category];
        const live = bucket?.[entry.key];
        if (live) {
          const aliases = Array.isArray(live.aliases) ? live.aliases.slice() : [];
          if (!aliases.some((alias) => String(alias).trim().toLowerCase() === label.toLowerCase())
              && String(live.label || '').trim().toLowerCase() !== label.toLowerCase()) {
            aliases.push(label);
            live.aliases = aliases;
            window.GM.referenceIndex?.markDirty?.();
          }
        }
      }
      return { label: entry.label || label, source: entry.source };
    }

    if (matches.length > 1) return { ambiguous: true, label, matches };
    return null;
  }


  async function chooseImportedReferences(choices) {
    if (!choices.length) return true;

    const unique = [];
    const seen = new Set();
    choices.forEach((choice) => {
      const key = fgReferenceSelectionKey(choice.kind, choice.label);
      if (!seen.has(key)) {
        seen.add(key);
        unique.push(choice);
      }
    });

    const content = document.createElement('div');
    content.className = 'fg-import-reference-choice';
    content.innerHTML = '<p><strong>Multiple references found.</strong> Choose which book to use for each item.</p>';

    const fields = [];
    unique.forEach((choice) => {
      const row = document.createElement('label');
      row.className = 'fg-import-reference-choice-row';

      const title = document.createElement('span');
      title.className = 'fg-import-reference-choice-label';
      title.textContent = `${choice.label} (${choice.kind})`;

      const select = document.createElement('select');
      select.className = 'fg-import-reference-choice-select';

      choice.matches.slice().sort((a, b) => {
        const ab = String(a.source || '').split('/')[0];
        const bb = String(b.source || '').split('/')[0];
        return ab.localeCompare(bb);
      }).forEach((entry) => {
        const option = document.createElement('option');
        const bookKey = String(entry.source || '').split('/')[0];
        option.value = entry.key;
        option.textContent = window.BOOKS?.[bookKey]?.title || bookKey;
        select.appendChild(option);
      });
      const noneOption = document.createElement('option');
      noneOption.value = '__none__';
      noneOption.textContent = 'None (leave unlinked)';
      select.appendChild(noneOption);

      const currentBook = window.GM.pdfviewer?.getActiveTab?.() || window.GM.storage?.state?.activeTab || '';
      const preferredOption = Array.from(select.options).find((option) => {
        const entry = choice.matches.find((candidate) => candidate.key === option.value);
        return String(entry?.source || '').split('/')[0] === currentBook;
      });
      if (preferredOption) select.value = preferredOption.value;

      row.append(title, select);
      content.appendChild(row);
      fields.push({ choice, select });
    });

    const actions = document.createElement('div');
    actions.className = 'fg-import-reference-choice-actions';
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.textContent = 'Cancel Import';
    const confirm = document.createElement('button');
    confirm.type = 'button';
    confirm.className = 'primary';
    confirm.textContent = 'Use Selected References';
    actions.append(cancel, confirm);
    content.appendChild(actions);

    return new Promise((resolve) => {
      let finished = false;
      const finish = (value) => {
        if (finished) return;
        finished = true;
        window.GM.popup?.hide?.();
        resolve(value);
      };

      cancel.addEventListener('click', () => finish(false));
      confirm.addEventListener('click', () => {
        fields.forEach(({ choice, select }) => {
          fgImportReferenceSelections.set(
            fgReferenceSelectionKey(choice.kind, choice.label),
            select.value
          );
        });
        finish(true);
      });

      window.GM.popup?.show?.({
        title: 'Choose Reference Books',
        content,
        className: 'fg-import-reference-choice-popup',
        width: 520,
        modal: true,
        closeOnOutsidePointerDown: false,
      });
    });
  }


  function fgReferenceMarkdown(kind, name, preferredTypes = []) {
    const label = fgCleanName(name);
    if (!label) return '';

    const entry = fgReferenceEntry(kind, label, preferredTypes);
    if (!entry) return fgMarkdownEscape(label);
    if (entry.ambiguous) return `${fgMarkdownEscape(label)} ⚠`;

    const source = String(entry.source || '').trim();

    if (kind === 'edges') {
      const arcaneMatch = label.match(/^Arcane Background\s*\((.+)\)$/i);
      if (arcaneMatch && arcaneMatch[1].trim()) {
        const prefix = fgMarkdownEscape(label.slice(0, label.lastIndexOf('(')));
        const suffix = fgMarkdownEscape(label.slice(label.lastIndexOf(')') + 1));
        const specialization = fgMarkdownEscape(arcaneMatch[1].trim());
        return `${prefix}([[${source}|${specialization}]])${suffix}`;
      }
    }

    const safeLabel = fgMarkdownEscape(label);
    return `[[${source}|${safeLabel}]]`;
  }


  function fgReferenceHtml(kind, name, preferredTypes = []) {
    const label = fgCleanName(name);
    if (!label) return '';

    const entry = fgReferenceEntry(kind, label, preferredTypes);
    if (!entry) return fgXmlEscape(label);
    if (entry.ambiguous) {
      return `<span title="Multiple book references found; choose one in the Reference Index">${fgXmlEscape(label)} ⚠</span>`;
    }

    const source = String(entry.source || '').trim();
    const jumpHref = /^jump:/i.test(source) ? source : `jump:${source.replace(/^\/+/, '')}`;
    const safeHref = jumpHref.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
    const safeLabel = fgXmlEscape(entry.label || label);

    // Preserve Fantasy Grounds' Arcane Background (Druid) label but make the
    // extracted/indexed "Druid" part the clickable reference.
    if (kind === 'edges') {
      const arcaneMatch = label.match(/^Arcane Background\s*\((.+)\)$/i);
      if (arcaneMatch && arcaneMatch[1].trim()) {
        const prefix = fgXmlEscape(label.slice(0, label.lastIndexOf('(')));
        const suffix = fgXmlEscape(label.slice(label.lastIndexOf(')') + 1));
        const specialization = fgXmlEscape(arcaneMatch[1].trim());
        const safeHighlight = specialization.replace(/"/g, '&quot;');
        return `${prefix}(<a href="${safeHref}" data-highlight="${safeHighlight}">${specialization}</a>)${suffix}`;
      }
    }

    const safeHighlight = fgXmlEscape(label).replace(/"/g, '&quot;');
    return `<a href="${safeHref}" data-highlight="${safeHighlight}">${safeLabel}</a>`;
  }


  function fgXmlEscape(value) {
    return String(value || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function fgFormatDie(value) {
    return fgCleanName(value).replace(/^d(?=\d)/i, 'd');
  }

  function fgJoinNonEmpty(parts, separator = ', ') {
    return parts.filter(Boolean).join(separator);
  }

  function fgBuildParagraphs(items) {
    return items.filter(Boolean).map((line) => `<p>${line}</p>`).join('');
  }

  function fgBuildList(items) {
    const content = items.filter(Boolean).map((item) => `<li>${item}</li>`).join('');
    return content ? `<ul>${content}</ul>` : '';
  }

  function fgBuildTable(headers, rows) {
    const head = `<tr>${headers.map((h) => `<th>${fgXmlEscape(h)}</th>`).join('')}</tr>`;
    const body = rows.map((row) => `<tr>${row.map((cell) => `<td>${cell}</td>`).join('')}</tr>`).join('');
    return rows.length ? `<table class="sidebar-table"><thead>${head}</thead><tbody>${body}</tbody></table>` : '';
  }





  async function fgXmlToCurrentMarkdown(xmlText) {
    const doc = new DOMParser().parseFromString(String(xmlText || ''), 'application/xml');
    if (doc.querySelector('parsererror')) throw new Error('The selected file is not valid XML.');
    const character = doc.querySelector('root > character, character');
    if (!character) throw new Error('No Fantasy Grounds <character> record was found.');

    const name = fgCleanName(fgChildText(character, 'name', 'Imported Character')) || 'Imported Character';
    const profession = fgCleanName(fgChildText(character, 'archetype', fgChildText(character, 'profession')));
    const ancestry = fgCleanName(fgChildText(character, 'race', fgChildText(character, 'ancestry')));
    const rank = fgCleanName(fgChildText(character, 'main > rank', fgChildText(character, 'rank')));

    const attrNames = ['agility', 'smarts', 'spirit', 'strength', 'vigor'];
    const attrs = attrNames
      .map((key) => {
        const value = fgChildText(character, key);
        return value ? `${key[0].toUpperCase()}${key.slice(1)} ${value}` : '';
      })
      .filter(Boolean);

    const skills = fgList(character, 'skills')
      .map((item) => {
        const skillName = fgCleanName(fgChildText(item, 'name'));
        const die = fgCleanName(fgChildText(item, 'skill'));
        if (!skillName || skillName === '(Unskilled)') return '';
        return `${skillName}${die ? ` ${die}` : ''}`;
      })
      .filter(Boolean);

    const hindrances = fgList(character, 'hindrances')
      .map((item) => fgCleanName(fgChildText(item, 'name')))
      .filter(Boolean);

    const pace = fgChildText(character, 'pace');
    const runDie = fgChildText(character, 'rundie');
    const parry = fgChildText(character, 'parry');
    const toughness = fgChildText(character, 'toughness');
    const armor = fgChildText(character, 'armor');

    const bennies = fgChildText(character, 'main > bennies');
    const wounds = fgChildText(character, 'main > wounds');
    const fatigue = fgChildText(character, 'main > fatigue');
    const advances = fgChildText(character, 'advances');
    const hasPowerPoints = fgMainHasValue(character, 'powerpoints');
    const hasPowerPointsMax = fgMainHasValue(character, 'powerpointsmax');
    const powerPoints = hasPowerPoints ? fgMainValue(character, 'powerpoints') : '';
    const counterValue = (value, fallback) => {
      const match = String(value ?? '').trim().match(/^\d+/);
      return match ? Number(match[0]) : fallback;
    };
    const powerPointsCurrent = hasPowerPoints ? counterValue(powerPoints, 0) : 0;
    const powerPointsMaximum = hasPowerPointsMax
      ? counterValue(fgMainValue(character, 'powerpointsmax'), powerPointsCurrent)
      : powerPointsCurrent;
    const benniesCurrent = counterValue(bennies, 3);
    const woundsCurrent = counterValue(wounds, 0);
    const fatigueCurrent = counterValue(fatigue, 0);
    const characterSlug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'character';
    const advanceItems = fgList(character, 'advances')
      .map((item) => fgCleanName(item.textContent))
      .filter((item) => item && !/^0+$/.test(item));
    const advanceText = fgCleanName(advances);
    const advancesContent = advanceItems.length
      ? advanceItems.join('\n')
      : (!advanceText || /^0+$/.test(advanceText) ? 'Nothing yet' : advanceText);

    const importChoices = [];
    const considerImportReference = (kind, name, preferredTypes = []) => {
      const label = fgCleanName(name);
      if (!label) return;

      let lookupLabel = label;
      if (kind === 'edges') {
        const arcaneMatch = label.match(/^Arcane Background\s*\((.+)\)$/i);
        if (arcaneMatch && arcaneMatch[1].trim()) {
          lookupLabel = arcaneMatch[1].trim();
        }
      }

      const matches = fgReferenceMatches(kind, lookupLabel, preferredTypes);
      const selectionKey = fgReferenceSelectionKey(kind, lookupLabel);
      if (matches.length > 1 && !fgImportReferenceSelections.has(selectionKey)) {
        importChoices.push({ kind, label: lookupLabel, matches });
      }
    };

    considerImportReference('ancestries', ancestry, ['ancestries', 'other']);
    hindrances.forEach((name) => considerImportReference('hindrances', name, ['hindrances', 'other']));
    fgList(character, 'edges').forEach((item) => considerImportReference('edges', fgChildText(item, 'name'), ['edges', 'other']));
    fgList(character, 'special').forEach((item) => considerImportReference('abilities', fgChildText(item, 'name'), ['abilities', 'edges', 'other']));
    fgList(character, 'powerlist').forEach((item) => considerImportReference('powers', fgChildText(item, 'name'), ['powers', 'other']));
    fgList(character, 'weaponlist').forEach((item) => considerImportReference('items', fgChildText(item, 'name'), ['items', 'weapons', 'other']));
    fgList(character, 'armorlist').forEach((item) => considerImportReference('items', fgChildText(item, 'name'), ['items', 'armor', 'other']));
    fgList(character, 'invlist').forEach((item) => considerImportReference('items', fgChildText(item, 'name'), ['items', 'other']));

    const importChoicesResolved = await chooseImportedReferences(importChoices);
    if (!importChoicesResolved) {
      fgImportReferenceSelections.clear();
      throw new Error('Character import cancelled while choosing ambiguous references.');
    }
    const weaponRows = fgList(character, 'weaponlist')
      .map((item) => {
        const n = fgCleanName(fgChildText(item, 'name'));
        if (!n || n === 'Unarmed') return null;
        const range = fgCleanName(fgChildText(item, 'traittype')) === 'Melee' ? '—' : fgCleanName(fgChildText(item, 'range'));
        const ap = fgCleanName(fgChildText(item, 'armorpiercing'));
        const damage = fgCleanName(fgChildText(item, 'damage'));
        const rof = fgCleanName(fgChildText(item, 'rof'));
        const shots = fgCleanName(fgChildText(item, 'ammo > max'));
        const notes = fgCleanName(fgChildText(item, 'bonusdamage'));
        return [
          fgReferenceHtml('items', n),
          fgXmlEscape(range || ''),
          fgXmlEscape(ap || ''),
          fgXmlEscape(damage || ''),
          fgXmlEscape(rof || ''),
          fgXmlEscape(shots || ''),
          fgXmlEscape(notes || ''),
        ];
      })
      .filter(Boolean);

    const armorItems = fgList(character, 'armorlist').filter((item) => {
      const n = fgCleanName(fgChildText(item, 'name'));
      return n && n !== '(Unarmored)';
    });

    const inventory = fgList(character, 'invlist');

    const edgeItems = fgList(character, 'edges')
      .map((item) => {
        const n = fgCleanName(fgChildText(item, 'name'));
        if (!n) return '';
        const desc = fgStripRepeatedImportTitle(fgChildText(item, 'shortdescription'), n);
        const prereq = fgCleanName(fgChildText(item, 'prerequisites'));
        const descHtml = fgXmlEscape(desc)
          .replace(/&lt;em&gt;(.*?)&lt;\/em&gt;/gi, '<em>$1</em>')
          .replace(/&lt;i&gt;(.*?)&lt;\/i&gt;/gi, '<em>$1</em>');
        return `<li><strong>${fgReferenceHtml('edges', n)}</strong>${desc ? `<div>${descHtml}</div>` : ''}${prereq ? `<div><em>Prerequisites:</em> ${fgXmlEscape(prereq)}</div>` : ''}</li>`;
      })
      .filter(Boolean);

    const specialAbilityItems = fgList(character, 'special')
      .map((item) => {
        const n = fgCleanName(fgChildText(item, 'name'));
        if (!n) return '';
        const desc = fgCleanName(fgChildText(item, 'shortdescription'));
        const descHtml = fgXmlEscape(desc)
          .replace(/&lt;em&gt;(.*?)&lt;\/em&gt;/gi, '<em>$1</em>')
          .replace(/&lt;i&gt;(.*?)&lt;\/i&gt;/gi, '<em>$1</em>');
        return `<li><strong>${fgReferenceHtml('abilities', n, ['abilities', 'edges', 'other'])}</strong>${desc ? `<div>${descHtml}</div>` : ''}</li>`;
      })
      .filter(Boolean);

    const powerItems = fgList(character, 'powerlist')
      .map((item) => {
        const n = fgCleanName(fgChildText(item, 'name'));
        if (!n) return '';
        const ppv = fgCleanName(fgChildText(item, 'powerpoints'));
        const range = fgCleanName(fgChildText(item, 'range'));
        const duration = fgCleanName(fgChildText(item, 'duration'));
        const notes = fgCleanName(fgChildText(item, 'notes'));
        const trappings = fgCleanName(fgChildText(item, 'trappings'));
        const parts = [`<strong>${fgReferenceHtml('powers', n)}</strong>`];
        if (ppv) parts.push(`<div><strong>Power Points:</strong> ${fgXmlEscape(ppv)}</div>`);
        if (range) parts.push(`<div><strong>Range:</strong> ${fgXmlEscape(range)}</div>`);
        if (duration) parts.push(`<div><strong>Duration:</strong> ${fgXmlEscape(duration)}</div>`);
        if (notes) parts.push(`<div><strong>Description:</strong> ${fgXmlEscape(notes)}</div>`);
        if (trappings) parts.push(`<div><strong>Modifiers:</strong> ${fgXmlEscape(trappings)}</div>`);
        return `<li>${parts.join('')}</li>`;
      })
      .filter(Boolean);

    const summaryParts = [];
    summaryParts.push(`<p><strong>Profession:</strong> ${fgXmlEscape(profession)}<br><strong>Ancestry:</strong> ${ancestry ? fgReferenceHtml('ancestries', ancestry, ['ancestries', 'other']) : ''}<br><strong>Rank:</strong> ${fgXmlEscape(rank)}</p>`);
    summaryParts.push(fgBuildTable(['', ''], [
      [`🔥 <strong>Power Points:</strong> ${powerPointsCurrent}/${powerPointsMaximum}`, `🪙 <strong>Bennies</strong> ${benniesCurrent}/3`],
      [`🩸 <strong>Wounds</strong> ${woundsCurrent}/4`, `🪫 <strong>Fatigue</strong> ${fatigueCurrent}/4`],
    ]));
    if (attrs.length) summaryParts.push(`<p><strong>Attributes:</strong> ${fgXmlEscape(attrs.join(', '))}</p>`);
    if (skills.length) summaryParts.push(`<p><strong>Skills:</strong> ${fgXmlEscape(skills.join(', '))}</p>`);
    if (pace || parry || toughness) {
      summaryParts.push(`<p><strong>Pace:</strong> ${fgXmlEscape(pace)}${runDie ? ` (${fgXmlEscape(runDie)})` : ''}; <strong>Parry:</strong> ${fgXmlEscape(parry)}; <strong>Toughness:</strong> ${fgXmlEscape(toughness)}${armor ? ` (${fgXmlEscape(armor)})` : ''}</p>`);
    }
    if (hindrances.length) {
      summaryParts.push(`<p><strong>Hindrances:</strong> ${hindrances.map((name) => fgReferenceHtml('hindrances', name, ['hindrances', 'other'])).join(', ')}</p>`);
    }

    const blocks = [
      {
        html: summaryParts.join(''),
      },
    ];

    blocks.push({
      title: 'Weapons',
      collapsible: true,
      expanded: true,
      html: fgBuildTable(['Weapon', 'Range', 'AP', 'Damage', 'ROF', 'Shots', 'Notes'], weaponRows.length ? weaponRows : [['', '', '', '', '', '', '']]),
    });

    if (armorItems.length) {
      blocks.push({
        title: 'Armor',
        collapsible: true,
        expanded: true,
        html: `<ul>${armorItems.map((item) => {
          const n = fgCleanName(fgChildText(item, 'name'));
          const protection = fgCleanName(fgChildText(item, 'protection'));
          return n ? `<li>${fgReferenceHtml('items', n)}${protection ? ` (+${fgXmlEscape(protection)})` : ''}</li>` : '';
        }).filter(Boolean).join('')}</ul>`,
      });
    }

    if (inventory.length) {
      blocks.push({
        title: 'Gear',
        collapsible: true,
        expanded: true,
        html: `<ul>${inventory.map((item) => {
          const n = fgCleanName(fgChildText(item, 'name'));
          const count = fgCleanName(fgChildText(item, 'count'));
          return n ? `<li>${fgReferenceHtml('items', n)}${count && count !== '1' ? ` ×${fgXmlEscape(count)}` : ''}</li>` : '';
        }).filter(Boolean).join('')}</ul>`,
      });
    }

    if (edgeItems.length) {
      blocks.push({
        title: 'Edges',
        collapsible: true,
        expanded: true,
        html: `<ul>${edgeItems.join('')}</ul>`,
      });
    }
    if (specialAbilityItems.length) {
      blocks.push({
        title: 'Special Abilities',
        collapsible: true,
        expanded: true,
        html: `<ul>${specialAbilityItems.join('')}</ul>`,
      });
    }

    if (powerItems.length) {
      blocks.push({
        title: 'Powers',
        collapsible: true,
        expanded: true,
        html: `<ul>${powerItems.join('')}</ul>`,
      });
    }
    blocks.push({
      title: 'Advances',
      collapsible: true,
      expanded: true,
      html: advancesContent === 'Nothing yet' ? '<p>Nothing yet</p>' : `<p>${fgXmlEscape(advancesContent).replace(/\n/g, '<br>')}</p>`,
    });

    const itemHtmlToMarkdown = (html) => {
      const wrapper = document.createElement('div');
      wrapper.innerHTML = String(html || '');
      const li = wrapper.querySelector('li') || wrapper.firstElementChild || wrapper;
      const titleStrong = li.querySelector(':scope > strong');
      const title = fgCleanName(titleStrong?.textContent || '');
      const parts = [];

      const inlineToMarkdown = (node) => {
        if (!node) return '';
        return Array.from(node.childNodes || []).map((child) => {
          if (child.nodeType === Node.TEXT_NODE) return String(child.textContent || '');
          if (child.nodeType !== Node.ELEMENT_NODE) return '';
          const tag = child.tagName.toLowerCase();
          const inner = inlineToMarkdown(child);
          if (tag === 'a') {
            const href = String(child.getAttribute('href') || '').trim();
            const label = inner.trim();
            return href ? `[[${href}|${label}]]` : label;
          }
          if (tag === 'em' || tag === 'i') return `*${inner.trim()}*`;
          if (tag === 'strong' || tag === 'b') return `**${inner.trim()}**`;
          return inner;
        }).join('').replace(/\s+/g, ' ').trim();
      };

      const titleMarkdown = titleStrong ? inlineToMarkdown(titleStrong) : '';
      if (titleMarkdown) {
        // Preserve the complete imported title. For Arcane Background (Druid),
        // this yields "Arcane Background ([[...|Druid]])" rather than reducing
        // the title to just "Druid".
        parts.push(`- ${titleMarkdown}`);
      } else if (title) {
        parts.push(`- **${title}**`);
      }

      const titleLinkMarkdown = titleStrong?.querySelector(':scope > a')
        ? `[[${String(titleStrong.querySelector(':scope > a').getAttribute('href') || '').trim()}|${fgCleanName(titleStrong.querySelector(':scope > a').textContent || '')}]]`
        : '';

      Array.from(li.children || []).forEach((child) => {
        if (child.matches?.(':scope > strong')) return;
        const detail = inlineToMarkdown(child);
        if (!detail) return;

        // Some imported blocks repeat the title as their first detail node.
        if (titleLinkMarkdown && detail === titleLinkMarkdown) return;
        if (detail === `**${title}**`) return;
        if (fgNormalizeImportTitle(detail.replace(/\[\[([^|]+)\|([^\]]+)\]\]/g, '$2')) === fgNormalizeImportTitle(title)) return;
        if (fgNormalizeImportTitle(detail) === fgNormalizeImportTitle(title)) return;
        parts.push(`  - ${detail}`);
      });

      return parts.join('\n');
    };


    const lines = [`# ${name}`, ''];
    const metadataHardBreak = ` ${String.fromCharCode(92)}\n`;
    lines.push([
      `**Profession:** ${fgMarkdownEscape(profession)}`,
      `**Ancestry:** ${ancestry ? fgReferenceMarkdown('ancestries', ancestry, ['ancestries', 'other']) : ''}`,
      `**Rank:** ${fgMarkdownEscape(rank)}`,
    ].join(metadataHardBreak), '');
    if (attrs.length) lines.push(`**Attributes:** ${attrs.join(', ')}`, '');
    if (skills.length) lines.push(`**Skills:** ${skills.join(', ')}`, '');
    if (pace || parry || toughness) lines.push(`**Pace:** ${pace || ''}${runDie ? ` (${runDie})` : ''}; **Parry:** ${parry || ''}; **Toughness:** ${toughness || ''}${armor ? ` (${armor})` : ''}`, '');
    if (hindrances.length) {
      const hindranceRefs = hindrances.map((name) => fgReferenceMarkdown('hindrances', name, ['hindrances', 'other']));
      lines.push(`**Hindrances:** ${hindranceRefs.join(', ')}`, '');
    }

    lines.push(
      '|  |  |  |',
      '| --- | --- | --- |',
      `| 🔥 **Power Points:** {{counter:${characterSlug}-power-points|${powerPointsCurrent}|${powerPointsMaximum}|true}} | 🪙 **Bennies** {{counter:${characterSlug}-bennies|${benniesCurrent}|3|false}} |  |`,
      `| 🩸 **Wounds** {{counter:${characterSlug}-wounds|${woundsCurrent}|4|true}} | 🪫 **Fatigue** {{counter:${characterSlug}-fatigue|${fatigueCurrent}|4|true}} |  |`,
      '',
    );

    {
      lines.push('### Weapons', '', '| Weapon | Range | AP | Damage | ROF | Shots | Notes |', '| --- | --- | --- | --- | --- | --- | --- |');
      if (!weaponRows.length) lines.push('|  |  |  |  |  |  |  |');
      weaponRows.forEach((row, rowIndex) => {
        const item = fgList(character, 'weaponlist').filter((candidate) => fgCleanName(fgChildText(candidate, 'name')) !== 'Unarmed')[rowIndex];
        const weaponName = fgCleanName(fgChildText(item, 'name'));
        const range = fgCleanName(fgChildText(item, 'traittype')) === 'Melee' ? '—' : fgCleanName(fgChildText(item, 'range'));
        const ap = fgCleanName(fgChildText(item, 'armorpiercing'));
        const damage = fgCleanName(fgChildText(item, 'damage'));
        const rof = fgCleanName(fgChildText(item, 'rof'));
        const shots = fgCleanName(fgChildText(item, 'ammo > max'));
        const notes = fgCleanName(fgChildText(item, 'bonusdamage'));
        const weaponRef = fgReferenceMarkdown('items', weaponName);
        lines.push(`| ${weaponRef} | ${range || ''} | ${ap || ''} | ${damage || ''} | ${rof || ''} | ${shots || ''} | ${notes || ''} |`);
      });
      lines.push('');
    }

    if (armorItems.length) {
      lines.push('### Armor', '');
      armorItems.forEach((item) => {
        const n = fgCleanName(fgChildText(item, 'name'));
        const protection = fgCleanName(fgChildText(item, 'protection'));
        if (n) lines.push(`- ${fgReferenceMarkdown('items', n)}${protection ? ` (+${protection})` : ''}`);
      });
      lines.push('');
    }

    if (inventory.length) {
      lines.push('### Gear', '');
      inventory.forEach((item) => {
        const n = fgCleanName(fgChildText(item, 'name'));
        const count = fgCleanName(fgChildText(item, 'count'));
        if (n) lines.push(`- ${fgReferenceMarkdown('items', n)}${count && count !== '1' ? ` ×${count}` : ''}`);
      });
      lines.push('');
    }

    if (edgeItems.length) {
      lines.push('### Edges', '');
      edgeItems.forEach((item) => {
        lines.push(itemHtmlToMarkdown(item));
      });
      lines.push('');
    }
    if (specialAbilityItems.length) {
      lines.push('### Special Abilities', '');
      specialAbilityItems.forEach((item) => {
        lines.push(itemHtmlToMarkdown(item));
      });
      lines.push('');
    }

    if (powerItems.length) {
      lines.push('### Powers', '');
      powerItems.forEach((item) => {
        lines.push(itemHtmlToMarkdown(item));
      });
      lines.push('');
    }
    lines.push('### Advances', '', advancesContent, '');
    const markdown = lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();

    const sections = [{
      id: name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'imported-character',
      title: name,
      tab: 'current',
      intro: '',
      blocks,
    }];

    const importedResult = { name, markdown, sections };
    fgImportReferenceSelections.clear();
    return importedResult;
  }


  function mergeCurrentSections(existingSections, importedSections) {
    const existing = Array.isArray(existingSections) ? existingSections.slice() : [];
    const incoming = Array.isArray(importedSections) ? importedSections.slice() : [];
    if (!incoming.length) return existing;

    const out = existing.slice();
    incoming.forEach((section) => {
      const sectionId = String(section?.id || '').trim();
      if (!sectionId) {
        out.push(section);
        return;
      }
      const idx = out.findIndex((item) => String(item?.id || '').trim() === sectionId);
      if (idx >= 0) {
        out[idx] = section;
      } else {
        out.push(section);
      }
    });
    return out;
  }

  async function upsertImportedCurrentCharacter(imported, subfolder = '') {
    const dataStatus = window.GM.data?.getStatus?.() || {};
    const connected = !!dataStatus.connected;
    const readOnly = !!dataStatus.readOnly;
    if (connected && !readOnly && window.GM.data?.writeTextDocument) {
      const path = await window.GM.data.writeTextDocument('character', imported.name || 'Imported Character', imported.markdown || '', subfolder);
      window.GM.ui?.showToast?.(`Imported ${imported.name || 'character'} as ${path}`);
      // A connected import is a new document: create it, open it, and make it active.
      await window.GM.sidebarData?.openDocument?.(path);
      window.GM.ui?.refreshSidebarFromData?.();
      return path;
    }

    const currentMarkdown = String(window.GM.sidebarData?.getCurrentMarkdown?.() || '').trim();
    const nextMarkdown = [currentMarkdown, imported.markdown].filter(Boolean).join('\n\n');
    const existingSections = Array.isArray(window.GM.sidebarData?.getCurrent?.()) ? window.GM.sidebarData.getCurrent() : [];
    const incomingSections = Array.isArray(imported.sections) && imported.sections.length ? imported.sections : [{
      id: String(imported.name || 'imported-character').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'imported-character',
      title: imported.name || 'Imported Character',
      tab: 'current',
      intro: '',
      blocks: [{ html: `<pre>${fgXmlEscape(imported.markdown || '')}</pre>` }],
    }];
    mergeCurrentSections(existingSections, incomingSections);
    window.GM.sidebarData?.importMarkdownFromText?.('current', nextMarkdown);
    const targetId = incomingSections[0]?.id || String(imported.name || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
    window.GM.ui?.setCurrentSubTabBySectionKey?.(targetId);
    if (readOnly) {
      window.GM.ui?.showToast?.(`Imported ${imported.name || 'character'} for this read-only session; it was not saved to server data.`);
    }
    return null;
  }
  function closeReferenceIndexBuilder(dialog) {
    if (window.GM.popup?.isOpen?.() && window.GM.popup?.getBodyEl?.()?.contains?.(dialog)) {
      window.GM.popup.hide();
      return;
    }
    dialog?.remove?.();
  }

  function openReferenceIndexBuilder(initialBookKey = '') {
    if (document.querySelector('.reference-index-builder')) return;

    const form = document.createElement('div');
    form.className = 'reference-index-builder';
    form.innerHTML = `
      <div class="reference-index-builder-intro">
        <p>Give each list a printed-page range. The builder scans those pages for heading-like entries and lets you select what to add.</p>
      </div>
      <div class="reference-index-controls">
        <label>Book<select class="reference-index-book"></select></label>
        <label>List type<select class="reference-index-kind"></select></label>
        <label>Printed page ranges<input class="reference-index-ranges" placeholder="37-53, 60-61" /></label>
        <button type="button" class="reference-index-scan">Scan pages</button>
      </div>
      <div class="reference-index-help">Example: SWADE Core → Edges → <strong>37-53</strong>. Existing entries with the same name will be updated when you add them.</div>
      <div class="reference-index-status"></div>
      <div class="reference-index-results"></div>
      <div class="reference-index-footer">
        <span class="reference-index-counts"></span>
        <div>
          <button type="button" class="reference-index-add" disabled>Add selected</button>
          <button type="button" class="reference-index-save" ${window.GM.data?.getStatus?.().connected ? '' : 'disabled'}>Save to Data Folder</button>
          <button type="button" class="reference-index-download">Export index.json</button>
          <button type="button" class="reference-index-browser-button">Open Index</button>
        </div>
      </div>
    `;
    const bookSelect = form.querySelector('.reference-index-book');
    const kindSelect = form.querySelector('.reference-index-kind');
    const rangeInput = form.querySelector('.reference-index-ranges');
    const scanButton = form.querySelector('.reference-index-scan');
    const addButton = form.querySelector('.reference-index-add');
    const resultsEl = form.querySelector('.reference-index-results');
    const statusEl = form.querySelector('.reference-index-status');
    const countsEl = form.querySelector('.reference-index-counts');

    const indexTypes = window.GM.referenceIndex?.INDEX_TYPES || ['edges', 'hindrances', 'skills', 'powers', 'weapons', 'vehicles', 'items', 'armor', 'abilities', 'ancestries', 'monsters', 'characters', 'npcs', 'status_conditions', 'setting_rules', 'rules', 'modifiers', 'situational_rules', 'tables', 'setting_references', 'factions', 'locations', 'organizations', 'other'];
    const readableType = (type) => ({
      setting_rules: 'setting rules',
      status_conditions: 'status conditions',
      situational_rules: 'situational rules',
      setting_references: 'setting references',
    }[type] || type);
    indexTypes.forEach((type) => {
      const option = document.createElement('option');
      option.value = type;
      option.textContent = readableType(type);
      kindSelect.appendChild(option);
    });
    kindSelect.value = 'edges';

    getBookEntries().forEach(([key, book]) => {
      const option = document.createElement('option');
      option.value = key;
      option.textContent = book.title || key;
      bookSelect.appendChild(option);
    });
    if (initialBookKey && Array.from(bookSelect.options).some((option) => option.value === initialBookKey)) {
      bookSelect.value = initialBookKey;
    }

    function refreshCounts() {
      const stats = window.GM.referenceIndex?.getStats?.() || {};
      countsEl.textContent = `Current index: ${stats.edges || 0} edges · ${stats.items || 0} items · ${stats.powers || 0} powers`;
    }
    refreshCounts();

    let candidates = [];

    function renderCandidates() {
      resultsEl.replaceChildren();
      addButton.disabled = !candidates.some((c) => c.selected);
      if (!candidates.length) {
        resultsEl.innerHTML = '<div class="reference-index-empty">No candidate headings found in the selected range.</div>';
        return;
      }
      const table = document.createElement('div');
      table.className = 'reference-index-list';
      candidates.forEach((candidate, idx) => {
        const row = document.createElement('label');
        row.className = 'reference-index-row';
        const checkbox = document.createElement('input');
        checkbox.type = 'checkbox';
        checkbox.checked = candidate.selected !== false;
        checkbox.addEventListener('change', () => {
          candidate.selected = checkbox.checked;
          addButton.disabled = !candidates.some((c) => c.selected);
        });
        const label = document.createElement('span');
        label.className = 'reference-index-label';
        label.textContent = candidate.label;
        const page = document.createElement('span');
        page.className = 'reference-index-page';
        page.textContent = `p. ${candidate.displayPage}`;
        const open = document.createElement('button');
        open.type = 'button';
        open.className = 'reference-index-candidate-open';
        open.textContent = 'Open in Book';
        open.title = `Show ${candidate.label} in the PDF`;
        open.addEventListener('click', async (event) => {
          event.preventDefault();
          event.stopPropagation();
          const source = `${bookSelect.value}/${candidate.displayPage}?highlight=${encodeURIComponent(candidate.label || '')}`;
          try {
            await window.GM.referenceIndex?.jumpToEntry?.({ label: candidate.label, source });
          } catch (err) {
            console.error('Could not open index candidate in book', err);
          }
        });
        row.append(checkbox, label, page, open);
        row.dataset.index = String(idx);
        table.appendChild(row);
      });
      resultsEl.appendChild(table);
    }

    scanButton.addEventListener('click', async () => {
      scanButton.disabled = true;
      addButton.disabled = true;
      resultsEl.replaceChildren();
      statusEl.textContent = 'Scanning PDF pages…';
      try {
        candidates = await window.GM.referenceIndex.scanBook(bookSelect.value, kindSelect.value, rangeInput.value);
        candidates.forEach((candidate) => { candidate.selected = true; });
        statusEl.textContent = `Found ${candidates.length} candidate ${kindSelect.options[kindSelect.selectedIndex].text.toLowerCase()}. Review and add the ones you want.`;
        renderCandidates();
      } catch (err) {
        console.error('Reference index scan failed', err);
        statusEl.textContent = `Scan failed: ${err?.message || err}`;
        resultsEl.innerHTML = '<div class="reference-index-empty">Check that the book has a configured PDF and the page range uses printed page numbers.</div>';
      } finally {
        scanButton.disabled = false;
      }
    });

    addButton.addEventListener('click', () => {
      const selected = candidates.filter((candidate) => candidate.selected);
      const added = window.GM.referenceIndex?.addEntries?.(selected) || 0;
      statusEl.textContent = `Added or updated ${selected.length} entries (${added} new).`;
      refreshCounts();
      addButton.disabled = true;
    });

    form.querySelector('.reference-index-save').addEventListener('click', async () => {
      try {
        const saved = await window.GM.referenceIndex?.saveIndexToConnectedFolder?.();
        statusEl.textContent = saved ? 'Saved index.json to the connected data folder.' : 'Connect a writable data folder first.';
      } catch (err) {
        statusEl.textContent = `Could not save index.json: ${err?.message || err}`;
      }
    });
    form.querySelector('.reference-index-download').addEventListener('click', () => {
      window.GM.referenceIndex?.downloadIndex?.();
      statusEl.textContent = 'Exported index.json with the current reference index.';
    });

    form.querySelector('.reference-index-browser-button').addEventListener('click', () => {
      closeReferenceIndexBuilder(form);
      window.setTimeout(() => window.GM.referenceIndex?.openBrowser?.(), 0);
    });

    window.GM.popup?.show?.({
      title: 'Reference Index Builder',
      content: form,
      className: 'reference-index-builder-popup',
      width: 900,
      resizable: true,
      closeOnScroll: false,
      closeOnOutsidePointerDown: false,
    });
  }

  function createMonsterImportButton() {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'sidebar-tab-button current-import-button';
    button.textContent = '＋ Monster';
    button.title = 'Import a monster stat block from text or Markdown';
    button.addEventListener('click', () => openDocumentBrowser({ mode: 'import-monster', type: 'monster', initialFolder: 'NPCs and Monsters', allowedRoot: 'NPCs and Monsters', title: 'Import Monster' }));
    return button;
  }

  async function openFantasyGroundsCharacterImport(subfolder = '') {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.xml,text/xml,application/xml';
    input.setAttribute('aria-label', 'Choose Fantasy Grounds character XML file');
    input.style.position = 'fixed';
    input.style.width = '1px';
    input.style.height = '1px';
    input.style.opacity = '0';
    input.style.left = '-9999px';
    input.style.top = '0';
    document.body.appendChild(input);

    try {
      const filePromise = new Promise((resolve) => {
        input.addEventListener('change', () => resolve(input.files?.[0] || null), { once: true });
      });

      // This call must happen directly in the original user gesture.
      input.click();

      const file = await filePromise;
      if (!file) return false;

      const imported = await fgXmlToCurrentMarkdown(await file.text());
      await upsertImportedCurrentCharacter(imported, subfolder);
      return true;
    } catch (err) {
      console.error('Fantasy Grounds character import failed', err);
      showAppAlert(`Could not import Fantasy Grounds character: ${err?.message || err}`);
      return false;
    } finally {
      input.remove();
    }
  }

  function createFantasyGroundsImportButton() {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'sidebar-tab-button current-import-button';
    button.textContent = '＋ Import';
    button.title = 'Import a Fantasy Grounds character XML file';
    button.addEventListener('click', () => {
      openDocumentBrowser({ mode: 'import-character', type: 'character', initialFolder: 'characters', allowedRoot: 'characters', title: 'Import Character' });
    });
    return button;
  }

  async function createWorkspaceDocumentFile(type, name, subfolder = '') {
    const cleanedName = String(name || '').trim();
    if (!cleanedName) throw new Error('Enter a document name.');
    let markdown = `# ${cleanedName}`;
    const templatePath = type === 'character' ? 'templates/character.md' : type === 'monster' ? 'templates/monster.md' : '';
    if (templatePath) {
      let template = await window.GM.data.readFile(templatePath);
      if (template === null) {
        const response = await fetch(`data/${templatePath}`, { cache: 'no-store' });
        if (!response.ok) throw new Error(`${type === 'character' ? 'Character' : 'Monster'} template could not be loaded.`);
        template = await response.text();
      }
      const folderSlug = String(subfolder || '').replace(/\\/g, '/').split('/').map((part) => part.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')).filter(Boolean).join('-');
      const nameSlug = cleanedName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || type;
      const slug = [folderSlug, nameSlug].filter(Boolean).join('-');
      markdown = String(template).replaceAll('{{NAME}}', cleanedName).replaceAll('{{SLUG}}', slug);
    }
    return window.GM.data.writeTextDocument(type, cleanedName, markdown, subfolder);
  }

  function renderWorkspaceTabs() {
    const tabs = document.createElement('div');
    tabs.className = 'gm-workspace-tabs';
    const active = window.GM.sidebarData?.getActiveDocument?.() || { path: '', name: '' };
    let orderedPaths = window.GM.sidebarData?.getWorkspaceDocuments?.() || [];
    orderedPaths = orderedPaths.map(String).filter(Boolean);
    if (active.path && !orderedPaths.includes(active.path)) orderedPaths = [active.path, ...orderedPaths];
    if (!orderedPaths.length && active.path) orderedPaths = [active.path];

    let draggedPath = null;
    let dragMoved = false;

    const clearDragClasses = () => {
      tabs.querySelectorAll('.gm-workspace-tab.dragging, .gm-workspace-tab.drag-over-before, .gm-workspace-tab.drag-over-after').forEach((el) => {
        el.classList.remove('dragging', 'drag-over-before', 'drag-over-after');
      });
    };

    orderedPaths.forEach((path) => {
      const docButton = document.createElement('div');
      docButton.setAttribute('role', 'tab');
      docButton.tabIndex = 0;
      docButton.className = 'gm-workspace-tab';
      docButton.draggable = true;
      docButton.dataset.documentPath = path;
      docButton.classList.toggle('active', path === active.path);
      const isDirty = dirtyWorkspaceDocumentPaths.has(path);
      docButton.classList.toggle('is-dirty', isDirty);
      docButton.setAttribute('aria-selected', String(path === active.path));

      const label = document.createElement('span');
      label.className = 'gm-workspace-tab-label';
      label.textContent = (path === active.path ? active.name : window.GM.sidebarData?.getWorkspaceDocumentName?.(path))
        || path.split('/').pop().replace(/\.md$/i, '');
      docButton.setAttribute('aria-label', `${label.textContent}${isDirty ? ', unsaved changes' : ''}`);
      docButton.title = `${label.textContent} — ${path}${isDirty ? ' — Unsaved changes' : ''}`;
      if (isDirty) {
        const marker = document.createElement('span');
        marker.className = 'gm-workspace-tab-dirty-dot';
        marker.setAttribute('aria-hidden', 'true');
        docButton.appendChild(marker);
      }
      if (/^(characters|notes|NPCs and Monsters|monsters)\/.+\.md$/i.test(path)) {
        docButton.appendChild(createDocumentVisibilityBadge(path, { compact: true }));
      }
      docButton.appendChild(label);

      const edit = document.createElement('button');
      edit.type = 'button';
      edit.className = 'gm-workspace-tab-edit';
      edit.innerHTML = GM_ICONS.pencil(16);
      edit.title = `Edit ${label.textContent}`;
      edit.setAttribute('aria-label', `Edit ${label.textContent}`);
      markDocumentEditSensitive(edit, path, `Edit ${label.textContent}`);
      edit.addEventListener('click', async (event) => {
        event.preventDefault();
        event.stopPropagation();
        try {
          if (path !== active.path) await window.GM.sidebarData?.openDocument?.(path);
          openSidebarMarkdownEditor('current');
        } catch (err) {
          showAppAlert(`Could not edit document: ${err?.message || err}`);
        }
      });
      docButton.appendChild(edit);

      const rename = document.createElement('button');
      rename.type = 'button';
      rename.className = 'gm-workspace-tab-rename';
      rename.textContent = 'Aa';
      rename.title = `Rename ${label.textContent}`;
      rename.setAttribute('aria-label', `Rename ${label.textContent}`);
      rename.disabled = !!window.GM.data?.getStatus?.().readOnly;
      markReadOnlySensitive(rename, 'Renaming is disabled because server data is read-only. Download a copy to edit.');
      rename.addEventListener('click', async (event) => {
        event.preventDefault(); event.stopPropagation();
        try {
          if (path !== active.path) await window.GM.sidebarData?.openDocument?.(path);
          const currentName = window.GM.sidebarData?.getActiveDocument?.()?.name || label.textContent;
          const nextName = await showAppPrompt({ title: 'Rename document', label: 'Document name', value: currentName, confirmLabel: 'Rename' });
          if (!nextName?.trim() || nextName.trim() === currentName) return;
          await window.GM.sidebarData?.renameActiveDocument?.(nextName.trim());
        } catch (err) { showAppAlert(`Could not rename document: ${err?.message || err}`); }
      });
      docButton.appendChild(rename);

      const close = document.createElement('span');
      close.className = 'gm-workspace-tab-close';
      close.textContent = '×';
      close.title = 'Close document';
      close.setAttribute('aria-label', `Close ${label.textContent}`);
      close.addEventListener('click', async (event) => {
        event.preventDefault();
        event.stopPropagation();
        try { await window.GM.sidebarData?.closeDocument?.(path); } catch (err) { showAppAlert(`Could not close document: ${err?.message || err}`); }
      });
      docButton.appendChild(close);

      docButton.addEventListener('click', async (event) => {
        if (dragMoved || event.target.closest('.gm-workspace-tab-edit, .gm-workspace-tab-rename, .gm-workspace-tab-close')) return;
        if (path === active.path) return;
        try {
          await window.GM.sidebarData?.openDocument?.(path);
          if (isMobileSidebarViewport() && document.querySelector('.app')?.classList.contains('mobile-sidebar-open')) {
            setMobileSidebarOpen(true);
          }
        } catch (err) {
          showAppAlert(`Could not open document: ${err?.message || err}`);
        }
      });

      docButton.addEventListener('keydown', async (event) => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        if (event.target.closest('.gm-workspace-tab-edit, .gm-workspace-tab-rename, .gm-workspace-tab-close')) return;
        event.preventDefault();
        if (path === active.path) return;
        try {
          await window.GM.sidebarData?.openDocument?.(path);
          if (isMobileSidebarViewport() && document.querySelector('.app')?.classList.contains('mobile-sidebar-open')) {
            setMobileSidebarOpen(true);
          }
        } catch (err) {
          showAppAlert(`Could not open document: ${err?.message || err}`);
        }
      });

      docButton.addEventListener('dragstart', (event) => {
        draggedPath = path;
        dragMoved = false;
        docButton.classList.add('dragging');
        event.dataTransfer.effectAllowed = 'move';
        event.dataTransfer.setData('text/plain', path);
      });

      docButton.addEventListener('dragover', (event) => {
        if (!draggedPath || draggedPath === path) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = 'move';
        const rect = docButton.getBoundingClientRect();
        const before = event.clientX < rect.left + rect.width / 2;
        const draggedEl = tabs.querySelector(`.gm-workspace-tab[data-document-path=\"${CSS.escape(draggedPath)}\"]`);
        if (!draggedEl || draggedEl === docButton) return;
        tabs.querySelectorAll('.gm-workspace-tab.drag-over-before, .gm-workspace-tab.drag-over-after').forEach((el) => {
          el.classList.remove('drag-over-before', 'drag-over-after');
        });
        docButton.classList.add(before ? 'drag-over-before' : 'drag-over-after');
        if (before) tabs.insertBefore(draggedEl, docButton);
        else tabs.insertBefore(draggedEl, docButton.nextSibling);
        dragMoved = true;
      });

      docButton.addEventListener('drop', async (event) => {
        if (!draggedPath) return;
        event.preventDefault();
        dragMoved = true;
        const from = draggedPath;
        const newOrder = Array.from(tabs.querySelectorAll('.gm-workspace-tab')).map((el) => el.dataset.documentPath);
        clearDragClasses();
        draggedPath = null;
        // Persistence is committed in dragend so it also works when drop is
        // skipped by the browser.
        void from;
        void newOrder;
      });

      docButton.addEventListener('dragend', async () => {
        clearDragClasses();

        // Commit the final DOM order at drag end. Some browsers do not fire
        // drop when the pointer is released over a non-target area.
        if (dragMoved) {
          const newOrder = Array.from(tabs.querySelectorAll('.gm-workspace-tab'))
            .map((el) => el.dataset.documentPath)
            .filter(Boolean);
          try {
            await window.GM.sidebarData?.setWorkspaceDocumentOrder?.(newOrder);
          } catch (err) {
            console.error('Could not persist document tab order', err);
          }
        }

        draggedPath = null;
        window.setTimeout(() => { dragMoved = false; }, 0);
      });

      tabs.appendChild(docButton);
    });

    const browse = document.createElement('button');
    browse.type = 'button';
    browse.className = 'gm-workspace-add';
    browse.textContent = '＋ Manage';
    browse.title = 'Open or manage characters, monsters, notes, and Markdown documents';
    browse.addEventListener('click', () => openDocumentBrowser());
    tabs.appendChild(browse);
    return tabs;
  }

  function formatStatusCategoryLabel(category) {
    const map = {
      condition: 'Conditions',
      damage: 'Damage & Incapacitation',
      restraint: 'Restraints',
      fatigue: 'Fatigue',
      fear: 'Fear',
      setting: 'Setting-Specific',
    };
    return map[category] || (category ? category.charAt(0).toUpperCase() + category.slice(1) : 'Statuses');
  }

  function renderCurrentDocumentStatusStrip(activeDocument) {
    const docPath = String(activeDocument?.path || '').trim();
    if (!/^(?:characters|NPCs and Monsters|monsters)\//i.test(docPath)) return null;

    const strip = document.createElement('section');
    strip.className = 'doc-status-strip';
    strip.dataset.documentPath = docPath;

    const getStatuses = () => {
      const liveDoc = window.GM.sidebarData?.getActiveDocument?.();
      const raw = liveDoc && liveDoc.path === docPath
        ? (Array.isArray(liveDoc.statuses) ? liveDoc.statuses : window.GM.sidebarData?.parseDocumentStatuses?.(liveDoc.markdown || '') || [])
        : (Array.isArray(activeDocument?.statuses) ? activeDocument.statuses : []);
      return raw.filter((entry) => entry && entry.id && !['wounds', 'fatigued', 'fatigue'].includes(String(entry.id).toLowerCase()));
    };

    const STATUS_PRIORITY = ['shaken', 'incapacitation', 'bleeding_out', 'stunned', 'bound', 'entangled', 'panicked', 'exhausted', 'distracted', 'vulnerable', 'prone', 'breakdown'];
    const STATUS_VISIBLE_CAP = 3;
    const statusPriorityRank = (id) => {
      const idx = STATUS_PRIORITY.indexOf(String(id || '').toLowerCase());
      return idx >= 0 ? idx : STATUS_PRIORITY.length;
    };
    const sortStatuses = (list) => list.slice().sort((a, b) => statusPriorityRank(a.id) - statusPriorityRank(b.id));

    let selectedId = '';
    let pickerOpen = false;
    let searchQuery = '';
    let showAllChips = false;

    const chipsRow = document.createElement('div');
    chipsRow.className = 'doc-status-chips';

    const detailBox = document.createElement('div');
    detailBox.className = 'doc-status-detail';
    detailBox.hidden = true;

    const pickerBox = document.createElement('div');
    pickerBox.className = 'doc-status-picker';
    pickerBox.hidden = true;

    strip.append(chipsRow, detailBox, pickerBox);

    const persistStatuses = async (nextStatuses) => {
      try {
        await window.GM.sidebarData?.updateInitiativeStatuses?.(docPath, nextStatuses);
      } catch (err) {
        console.warn('Failed to save document statuses', err);
        showToast?.('Could not save status changes.');
      }
      sendToolsMessage({
        type: 'gm-initiative-statuses-changed',
        path: docPath,
        statuses: nextStatuses,
      });
      renderContents();
    };

    const setStatusCount = (id, delta) => {
      const current = getStatuses().map((s) => ({ id: s.id, count: Math.max(1, Number(s.count) || 1) }));
      const idx = current.findIndex((s) => s.id === id);
      if (idx < 0 && delta > 0) {
        current.push({ id, count: delta });
      } else if (idx >= 0) {
        const nextCount = current[idx].count + delta;
        if (nextCount <= 0) current.splice(idx, 1);
        else current[idx].count = nextCount;
      }
      if (!current.some((s) => s.id === selectedId)) selectedId = '';
      void persistStatuses(current);
    };

    const addStatus = (id) => {
      const def = window.GM.statuses?.getById?.(id);
      const current = getStatuses().map((s) => ({ id: s.id, count: Math.max(1, Number(s.count) || 1) }));
      const existing = current.find((s) => s.id === id);
      if (existing) {
        if (def?.stackable) {
          existing.count += 1;
        } else {
          selectedId = id;
          pickerOpen = false;
          renderContents();
          return;
        }
      } else {
        current.push({ id, count: 1 });
      }
      selectedId = id;
      pickerOpen = false;
      searchQuery = '';
      void persistStatuses(current);
    };

    const renderDetail = (activeList) => {
      detailBox.replaceChildren();
      if (!selectedId) {
        detailBox.hidden = true;
        return;
      }
      const entry = activeList.find((s) => s.id === selectedId);
      if (!entry) {
        detailBox.hidden = true;
        return;
      }
      const def = window.GM.statuses?.getById?.(entry.id);
      detailBox.hidden = false;

      const head = document.createElement('div');
      head.className = 'doc-status-detail-head';
      const title = document.createElement('strong');
      title.textContent = `${def?.icon || '•'} ${def?.label || entry.id}${entry.count > 1 ? ` ×${entry.count}` : ''}`;
      head.appendChild(title);

      const closeBtn = document.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'doc-status-detail-close';
      closeBtn.textContent = '×';
      closeBtn.title = 'Close summary';
      closeBtn.addEventListener('click', () => {
        selectedId = '';
        renderDetail(activeList);
      });
      head.appendChild(closeBtn);
      detailBox.appendChild(head);

      const summary = document.createElement('p');
      summary.className = 'doc-status-detail-summary';
      summary.textContent = def?.summary || 'Active status condition.';
      detailBox.appendChild(summary);

      const sources = Array.isArray(def?.sources) && def.sources.length
        ? def.sources
        : (def?.defaultSource ? [{ book: def.defaultSource.split('/')[0], source: def.defaultSource }] : []);
      if (sources.length) {
        const links = document.createElement('div');
        links.className = 'doc-status-detail-links';
        sources.forEach((src) => {
          const parsed = window.GM.statuses?.parseSource?.(src.source);
          if (!parsed) return;
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'doc-status-source-link';
          btn.textContent = `${src.book || parsed.tab} p.${parsed.page} ↗`;
          btn.addEventListener('click', () => window.GM.statuses?.openSource?.(src.source));
          links.appendChild(btn);
        });
        if (links.childElementCount) detailBox.appendChild(links);
      }
    };

    const renderPicker = () => {
      pickerBox.replaceChildren();
      pickerBox.hidden = !pickerOpen;
      if (!pickerOpen) return;

      const searchInput = document.createElement('input');
      searchInput.type = 'search';
      searchInput.className = 'doc-status-search';
      searchInput.placeholder = 'Search statuses…';
      searchInput.value = searchQuery;
      searchInput.setAttribute('aria-label', 'Search statuses');
      pickerBox.appendChild(searchInput);

      const listEl = document.createElement('div');
      listEl.className = 'doc-status-picker-list';
      pickerBox.appendChild(listEl);

      const renderOptions = () => {
        listEl.replaceChildren();
        const q = searchQuery.trim().toLowerCase();
        const all = window.GM.statuses?.getAll?.() || [];
        const activeIds = new Map(getStatuses().map((s) => [s.id, Number(s.count) || 1]));
        const filtered = q
          ? all.filter((item) => item.label.toLowerCase().includes(q) || item.summary.toLowerCase().includes(q) || item.category.toLowerCase().includes(q))
          : all;
        if (!filtered.length) {
          const empty = document.createElement('p');
          empty.className = 'doc-status-empty';
          empty.textContent = all.length ? 'No matching statuses.' : 'Loading statuses…';
          listEl.appendChild(empty);
          return;
        }
        const renderOptionRow = (item) => {
          const count = activeIds.get(item.id) || 0;
          const row = document.createElement('button');
          row.type = 'button';
          row.className = 'doc-status-option';
          if (count > 0) row.classList.add('is-active');
          if (item.id === 'shaken') row.classList.add('is-pinned');
          const top = document.createElement('div');
          top.className = 'doc-status-option-top';
          const label = document.createElement('span');
          label.className = 'doc-status-option-label';
          label.textContent = `${item.icon} ${item.label}`;
          top.appendChild(label);
          if (count > 0) {
            const badge = document.createElement('span');
            badge.className = 'doc-status-option-badge';
            badge.textContent = item.stackable ? `×${count} (+1)` : 'Active';
            top.appendChild(badge);
          } else if (item.defaultSource) {
            const parsed = window.GM.statuses?.parseSource?.(item.defaultSource);
            if (parsed) {
              const ref = document.createElement('span');
              ref.className = 'doc-status-option-ref';
              ref.textContent = `${parsed.tab.toUpperCase()} p.${parsed.page}`;
              top.appendChild(ref);
            }
          }
          const desc = document.createElement('div');
          desc.className = 'doc-status-option-summary';
          desc.textContent = item.summary;
          row.append(top, desc);
          row.addEventListener('click', () => addStatus(item.id));
          listEl.appendChild(row);
        };
        const pinned = filtered.filter((item) => item.id === 'shaken');
        const rest = filtered.filter((item) => item.id !== 'shaken');
        if (pinned.length) {
          const pinnedLabel = document.createElement('div');
          pinnedLabel.className = 'doc-status-group-label';
          pinnedLabel.textContent = 'Common';
          listEl.appendChild(pinnedLabel);
          pinned.forEach(renderOptionRow);
        }
        const groups = new Map();
        rest.forEach((item) => {
          const key = item.category || 'condition';
          if (!groups.has(key)) groups.set(key, []);
          groups.get(key).push(item);
        });
        groups.forEach((items, category) => {
          const groupLabel = document.createElement('div');
          groupLabel.className = 'doc-status-group-label';
          groupLabel.textContent = formatStatusCategoryLabel(category);
          listEl.appendChild(groupLabel);
          items.forEach(renderOptionRow);
        });
      };

      searchInput.addEventListener('input', () => {
        searchQuery = searchInput.value;
        renderOptions();
      });
      renderOptions();
      if (!(window.GM.statuses?.getAll?.() || []).length) {
        window.GM.statuses?.reload?.().then(() => {
          if (pickerOpen && pickerBox.isConnected) renderOptions();
        }).catch(() => {});
      }
      const isTouch = Boolean(window.matchMedia?.('(pointer: coarse)').matches);
      if (!isTouch) setTimeout(() => searchInput.focus(), 0);
    };

    const renderContents = () => {
      const activeList = sortStatuses(getStatuses());
      const hiddenCount = !showAllChips && activeList.length > STATUS_VISIBLE_CAP ? activeList.length - STATUS_VISIBLE_CAP : 0;
      const visibleList = hiddenCount > 0 ? activeList.slice(0, STATUS_VISIBLE_CAP) : activeList;
      chipsRow.replaceChildren();

      const labelEl = document.createElement('span');
      labelEl.className = 'doc-status-label';
      labelEl.textContent = 'Statuses';
      chipsRow.appendChild(labelEl);

      visibleList.forEach((entry) => {
        const def = window.GM.statuses?.getById?.(entry.id);
        const chip = document.createElement('div');
        chip.className = 'doc-status-chip';
        if (selectedId === entry.id) chip.classList.add('is-selected');
        if (entry.id === 'shaken') chip.classList.add('is-shaken');

        const mainBtn = document.createElement('button');
        mainBtn.type = 'button';
        mainBtn.className = 'doc-status-chip-main';
        mainBtn.title = def?.summary || def?.label || entry.id;
        mainBtn.textContent = `${def?.icon || '•'} ${def?.label || entry.id}${!def?.stackable && entry.count > 1 ? ` ×${entry.count}` : ''}`;
        mainBtn.addEventListener('click', () => {
          selectedId = selectedId === entry.id ? '' : entry.id;
          renderContents();
        });
        chip.appendChild(mainBtn);

        if (def?.stackable) {
          const decBtn = document.createElement('button');
          decBtn.type = 'button';
          decBtn.className = 'doc-status-chip-step';
          decBtn.textContent = '−';
          decBtn.title = `Decrease ${def.label}`;
          decBtn.addEventListener('click', (e) => { e.stopPropagation(); setStatusCount(entry.id, -1); });
          const countEl = document.createElement('span');
          countEl.className = 'doc-status-chip-count';
          countEl.textContent = String(entry.count);
          const incBtn = document.createElement('button');
          incBtn.type = 'button';
          incBtn.className = 'doc-status-chip-step';
          incBtn.textContent = '+';
          incBtn.title = `Stack ${def.label}`;
          incBtn.addEventListener('click', (e) => { e.stopPropagation(); setStatusCount(entry.id, 1); });
          chip.append(decBtn, countEl, incBtn);
        }

        if (def?.defaultSource) {
          const linkBtn = document.createElement('button');
          linkBtn.type = 'button';
          linkBtn.className = 'doc-status-chip-link';
          linkBtn.textContent = '↗';
          linkBtn.title = `Open ${def.label} in rulebook`;
          linkBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            window.GM.statuses?.openSource?.(def.defaultSource);
          });
          chip.appendChild(linkBtn);
        }

        const removeBtn = document.createElement('button');
        removeBtn.type = 'button';
        removeBtn.className = 'doc-status-chip-remove';
        removeBtn.textContent = '×';
        removeBtn.title = `Remove ${def?.label || entry.id}`;
        removeBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          setStatusCount(entry.id, -entry.count);
        });
        chip.appendChild(removeBtn);

        chipsRow.appendChild(chip);
      });

      if (hiddenCount > 0) {
        const moreBtn = document.createElement('button');
        moreBtn.type = 'button';
        moreBtn.className = 'doc-status-more-btn';
        moreBtn.textContent = `+${hiddenCount} more`;
        moreBtn.title = activeList.slice(STATUS_VISIBLE_CAP).map((s) => window.GM.statuses?.getById?.(s.id)?.label || s.id).join(', ');
        moreBtn.addEventListener('click', () => {
          showAllChips = true;
          renderContents();
        });
        chipsRow.appendChild(moreBtn);
      } else if (showAllChips && activeList.length > STATUS_VISIBLE_CAP) {
        const lessBtn = document.createElement('button');
        lessBtn.type = 'button';
        lessBtn.className = 'doc-status-more-btn';
        lessBtn.textContent = 'Show less';
        lessBtn.addEventListener('click', () => {
          showAllChips = false;
          renderContents();
        });
        chipsRow.appendChild(lessBtn);
      }

      const addBtn = document.createElement('button');
      addBtn.type = 'button';
      addBtn.className = 'doc-status-add-btn';
      addBtn.textContent = pickerOpen ? 'Close' : '+ Status';
      addBtn.setAttribute('aria-expanded', String(pickerOpen));
      addBtn.addEventListener('click', () => {
        pickerOpen = !pickerOpen;
        renderContents();
      });
      chipsRow.appendChild(addBtn);

      if (activeList.length >= 2) {
        const clearBtn = document.createElement('button');
        clearBtn.type = 'button';
        clearBtn.className = 'doc-status-clear-btn';
        clearBtn.textContent = 'Clear';
        clearBtn.title = 'Clear all active statuses';
        clearBtn.addEventListener('click', () => {
          selectedId = '';
          showAllChips = false;
          void persistStatuses([]);
        });
        chipsRow.appendChild(clearBtn);
      }

      renderDetail(activeList);
      renderPicker();
    };

    renderContents();
    if (!statusRegistryState.loaded) {
      window.GM.statuses?.readyPromise?.then(() => {
        if (strip.isConnected) renderContents();
      });
    }
    const onRemoteStatusesChanged = (event) => {
      if (!strip.isConnected) {
        window.removeEventListener('gm-active-document-statuses-changed', onRemoteStatusesChanged);
        return;
      }
      if (String(event?.detail?.path || '') !== docPath) return;
      renderContents();
    };
    window.addEventListener('gm-active-document-statuses-changed', onRemoteStatusesChanged);

    return strip;
  }

  let adventureCardsCatalogMap = null;
  let adventureCardsCatalogPromise = null;
  function loadAdventureCardsCatalogForNotes() {
    if (adventureCardsCatalogPromise) return adventureCardsCatalogPromise;
    adventureCardsCatalogPromise = (async () => {
      let list = null;
      const parse = (raw) => {
        if (!raw) return null;
        try {
          const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
          const arr = Array.isArray(parsed) ? parsed : (Array.isArray(parsed?.cards) ? parsed.cards : null);
          return arr && arr.length ? arr : null;
        } catch {
          return null;
        }
      };
      if (typeof window.GM.data?.readFile === 'function') {
        try { list = parse(await window.GM.data.readFile('adventure-cards.json')); } catch {}
      }
      if (!list) {
        try { list = parse(localStorage.getItem('gm-adventure-cards-v1')); } catch {}
      }
      if (!list && !window.GM_LAN_MODE && window.GM.data?.getStatus?.().mode !== 'lan') {
        try {
          const response = await fetch(`data/adventure-cards.json?t=${Date.now()}`, { cache: 'no-store' });
          if (response.ok) list = parse(await response.text());
        } catch {}
      }
      if (list) {
        adventureCardsCatalogMap = new Map(list.filter((c) => c && c.id).map((c) => [String(c.id), c]));
      }
      return adventureCardsCatalogMap;
    })();
    return adventureCardsCatalogPromise;
  }
  window.addEventListener('gm-adventure-deck-updated', () => {
    adventureCardsCatalogPromise = null;
    loadAdventureCardsCatalogForNotes();
  });

  function renderCurrentDocumentAdventureCards(activeDocument) {
    const docPath = String(activeDocument?.path || '').trim();
    const docType = String(activeDocument?.type || '').toLowerCase();
    if (docType !== 'character' && !/^characters\//i.test(docPath)) return null;

    const strip = document.createElement('section');
    strip.className = 'doc-adventure-cards-strip';
    strip.dataset.documentPath = docPath;

    const normalizeName = (value) => String(value || '').trim().toLowerCase().replace(/\s+/g, ' ');
    const docNameKey = normalizeName(activeDocument?.name || docPath.split('/').pop()?.replace(/\.md$/i, ''));

    const getAssignedCards = () => {
      let summaryMatch = null;
      try {
        const toolsWin = getToolsTarget();
        const summary = toolsWin?.WildCardTools?.getAdventureDeckSummary?.();
        if (summary && Array.isArray(summary.players)) {
          summaryMatch = summary.players.find((p) =>
            (p.documentPath && p.documentPath === docPath) ||
            (docNameKey && normalizeName(p.name) === docNameKey)
          ) || null;
          if (summaryMatch && Array.isArray(summaryMatch.cards) && summaryMatch.cards.some((c) => c && (c.power || c.flavor))) {
            return summaryMatch.cards;
          }
        }
      } catch {}
      try {
        const savedTools = JSON.parse(localStorage.getItem('wildcard-table-v1') || 'null');
        const players = savedTools?.adventureDeck?.players;
        if (!Array.isArray(players)) return [];
        const match = players.find((p) =>
          (p.documentPath && p.documentPath === docPath) ||
          (docNameKey && normalizeName(p.name) === docNameKey)
        );
        if (!match || !Array.isArray(match.cards)) return [];
        let byId = adventureCardsCatalogMap;
        if (!byId || !byId.size) {
          try {
            const rawCustom = JSON.parse(localStorage.getItem('gm-adventure-cards-v1') || 'null');
            if (Array.isArray(rawCustom?.cards)) {
              byId = new Map(rawCustom.cards.map((c) => [String(c.id), c]));
            }
          } catch {}
        }
        return match.cards.map((id) => {
          const found = byId?.get(String(id));
          if (found) return found;
          return { id, name: String(id).replace(/^swade-core-/i, '').replace(/-/g, ' '), flavor: '', power: '' };
        });
      } catch {
        return Array.isArray(summaryMatch?.cards) ? summaryMatch.cards : [];
      }
    };

    const openAdventureDeckTool = () => {
      setWorkspaceMode('tools');
      sendToolsMessage({ type: 'gm-open-tool-panel', panel: 'adventure-deck' });
      if (isMobileSidebarViewport()) setMobileSidebarOpen(false);
    };

    let selectedCardKey = '';

    const renderContents = () => {
      const cards = getAssignedCards();
      strip.replaceChildren();
      strip.hidden = !cards.length;
      if (!cards.length) {
        selectedCardKey = '';
        return;
      }

      const head = document.createElement('div');
      head.className = 'doc-adventure-cards-head';
      const title = document.createElement('span');
      title.className = 'doc-adventure-cards-title';
      title.textContent = `Adventure Cards (${cards.length})`;
      const openLink = document.createElement('button');
      openLink.type = 'button';
      openLink.className = 'doc-adventure-cards-link';
      openLink.textContent = 'View in Adventure Deck →';
      openLink.addEventListener('click', openAdventureDeckTool);
      head.append(title, openLink);

      const list = document.createElement('div');
      list.className = 'doc-adventure-cards-list';
      let selectedCard = null;
      cards.forEach((card, idx) => {
        const key = `${card.id || card.name || 'card'}:${idx}`;
        const isSelected = key === selectedCardKey;
        if (isSelected) selectedCard = card;
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = `doc-adventure-card-chip${isSelected ? ' is-selected' : ''}`;
        chip.textContent = card.name || 'Adventure Card';
        chip.setAttribute('aria-expanded', String(isSelected));
        chip.title = isSelected ? 'Hide power text' : 'Show power text';
        chip.addEventListener('click', () => {
          selectedCardKey = isSelected ? '' : key;
          renderContents();
        });
        list.appendChild(chip);
      });

      strip.append(head, list);

      if (selectedCard) {
        const detail = document.createElement('div');
        detail.className = 'doc-adventure-card-detail';
        const power = document.createElement('p');
        power.className = 'doc-adventure-card-detail-power';
        power.textContent = selectedCard.power || 'No power description available.';
        detail.appendChild(power);
        strip.appendChild(detail);
      }
    };

    renderContents();
    if (!adventureCardsCatalogMap) {
      loadAdventureCardsCatalogForNotes().then(() => {
        if (strip.isConnected) renderContents();
      });
    }
    const onUpdated = () => {
      if (!strip.isConnected) {
        window.removeEventListener('gm-adventure-deck-updated', onUpdated);
        return;
      }
      renderContents();
    };
    window.addEventListener('gm-adventure-deck-updated', onUpdated);
    return strip;
  }

  function renderCurrentDocumentCluesConnections(activeDocument) {
    const docPath = String(activeDocument?.path || '').trim();
    const docType = String(activeDocument?.type || '').toLowerCase();
    if (docType !== 'character' && docType !== 'monster' && !/^(characters|monsters)\//i.test(docPath)) return null;

    const strip = document.createElement('section');
    strip.className = 'doc-adventure-cards-strip doc-clues-connections-strip';
    strip.dataset.documentPath = docPath;

    const normalizePath = (value) => String(value || '')
      .trim()
      .replace(/\\/g, '/')
      .replace(/^\.\//, '')
      .replace(/^\/+/, '')
      .replace(/^data\//i, '')
      .toLowerCase();
    const targetPath = normalizePath(docPath);
    const normalizeHexColor = (val) => {
      const hex = String(val || '').trim();
      return /^#[0-9a-f]{6}$/i.test(hex) ? hex : '';
    };

    const getConnectionsData = () => {
      try {
        const toolsWin = getToolsTarget();
        const result = toolsWin?.WildCardClues?.getConnectionsForDocument?.(docPath);
        if (result && Array.isArray(result.connections)) return result;
      } catch {}
      // Fallback: read the active Clues & NPCs set from localStorage before the iframe loads.
      try {
        const DEFAULT_FILE = 'clues/clues-and-npcs.json';
        const STORAGE_KEY = 'wildcard-clues-npcs-v1';
        const activeFile = localStorage.getItem('wildcard-clues-active-file-v1') || DEFAULT_FILE;
        const key = activeFile === DEFAULT_FILE ? STORAGE_KEY : `${STORAGE_KEY}:${activeFile}`;
        const raw = JSON.parse(localStorage.getItem(key) || 'null');
        if (!raw || !Array.isArray(raw.entries)) return { entry: null, connections: [] };
        const matchedEntries = raw.entries.filter((e) => e && normalizePath(e.notePath) === targetPath);
        if (!matchedEntries.length) return { entry: null, connections: [] };
        const matchedIds = new Set(matchedEntries.map((e) => e.id));
        const byId = new Map(raw.entries.map((e) => [e.id, e]));
        byId.set('__the_party__', { id: '__the_party__', kind: 'party', name: 'The Party', status: 'Active', summary: '', notePath: '' });
        const normalizeDir = (dir) => (dir === 'mutual' || dir === 'none' ? dir : 'forward');
        const linkTypeColors = new Map();
        const linkTypeDirections = new Map();
        try {
          const savedTypes = JSON.parse(localStorage.getItem('wildcard-clues-link-types-v1') || 'null');
          if (Array.isArray(savedTypes)) {
            savedTypes.forEach((item) => {
              const lbl = String(item?.label || '').trim().toLowerCase();
              if (!lbl) return;
              const clr = normalizeHexColor(item?.color);
              if (clr) linkTypeColors.set(lbl, clr);
              linkTypeDirections.set(lbl, normalizeDir(item?.direction));
            });
          }
        } catch {}
        const connections = [];
        (Array.isArray(raw.links) ? raw.links : []).forEach((link) => {
          if (!link) return;
          const fromMatches = matchedIds.has(link.fromId);
          const toMatches = matchedIds.has(link.toId);
          if (!fromMatches && !toMatches) return;
          const otherId = fromMatches ? link.toId : link.fromId;
          const other = byId.get(otherId);
          if (!other) return;
          const label = String(link.label || 'linked to').trim();
          const color = normalizeHexColor(link.color) || linkTypeColors.get(label.toLowerCase()) || '';
          const linkDirection = link.direction
            ? normalizeDir(link.direction)
            : (linkTypeDirections.get(label.toLowerCase()) || 'forward');
          connections.push({
            id: String(link.id || ''),
            label,
            direction: fromMatches ? 'out' : 'in',
            linkDirection,
            color,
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
      } catch {
        return { entry: null, connections: [] };
      }
    };

    const openCluesTool = () => {
      setWorkspaceMode('tools');
      sendToolsMessage({ type: 'gm-open-tool-panel', panel: 'clues' });
      if (isMobileSidebarViewport()) setMobileSidebarOpen(false);
    };

    let selectedKey = '';

    const renderContents = () => {
      const { entry, connections } = getConnectionsData();
      strip.replaceChildren();
      strip.hidden = !entry || !connections.length;
      if (!entry || !connections.length) {
        selectedKey = '';
        return;
      }

      const head = document.createElement('div');
      head.className = 'doc-adventure-cards-head';
      const title = document.createElement('span');
      title.className = 'doc-adventure-cards-title';
      title.textContent = `Connections (${connections.length})`;
      const openLink = document.createElement('button');
      openLink.type = 'button';
      openLink.className = 'doc-adventure-cards-link';
      openLink.textContent = 'View in Clues & NPCs →';
      openLink.addEventListener('click', openCluesTool);
      head.append(title, openLink);

      const list = document.createElement('div');
      list.className = 'doc-adventure-cards-list';
      let selectedConn = null;
      connections.forEach((conn, idx) => {
        const key = `${conn.id || conn.otherName}:${idx}`;
        const isSelected = key === selectedKey;
        if (isSelected) selectedConn = conn;
        const chip = document.createElement('button');
        chip.type = 'button';
        const connColor = normalizeHexColor(conn.color);
        chip.className = `doc-adventure-card-chip${isSelected ? ' is-selected' : ''}${connColor ? ' has-conn-color' : ''}`;
        if (connColor) chip.style.setProperty('--conn-color', connColor);
        const linkDir = conn.linkDirection === 'mutual' || conn.linkDirection === 'none'
          ? conn.linkDirection
          : 'forward';
        const dirLabel = linkDir === 'mutual' ? 'mutual' : (linkDir === 'none' ? 'undirected' : 'one-way');
        if (linkDir === 'mutual') {
          chip.textContent = `${conn.label} ↔ ${conn.otherName}`;
        } else if (linkDir === 'none') {
          chip.textContent = `${conn.label} — ${conn.otherName}`;
        } else {
          chip.textContent = conn.direction === 'out'
            ? `${conn.label} → ${conn.otherName}`
            : `${conn.otherName} ${conn.label} → this`;
        }
        chip.setAttribute('aria-expanded', String(isSelected));
        chip.title = `${isSelected ? 'Hide' : 'Show'} connection summary (${dirLabel})`;
        chip.addEventListener('click', () => {
          selectedKey = isSelected ? '' : key;
          renderContents();
        });
        list.appendChild(chip);
      });

      strip.append(head, list);

      if (selectedConn) {
        const detail = document.createElement('div');
        const detailColor = normalizeHexColor(selectedConn.color);
        detail.className = `doc-adventure-card-detail${detailColor ? ' has-conn-color' : ''}`;
        if (detailColor) detail.style.setProperty('--conn-color', detailColor);
        const summary = document.createElement('p');
        summary.className = 'doc-adventure-card-detail-power';
        summary.textContent = selectedConn.summary || selectedConn.otherSummary || 'No summary available.';
        detail.appendChild(summary);
        if (selectedConn.otherNotePath) {
          const noteBtn = document.createElement('button');
          noteBtn.type = 'button';
          noteBtn.className = 'doc-adventure-cards-link doc-clues-note-link';
          noteBtn.textContent = `Open ${selectedConn.otherName} note →`;
          noteBtn.addEventListener('click', () => {
            window.GM?.sidebarData?.openDocument?.(selectedConn.otherNotePath)?.catch?.(() => {});
          });
          detail.appendChild(noteBtn);
        }
        strip.appendChild(detail);
      }
    };

    renderContents();
    const onUpdated = () => {
      if (!strip.isConnected) {
        window.removeEventListener('gm-clues-updated', onUpdated);
        return;
      }
      renderContents();
    };
    window.addEventListener('gm-clues-updated', onUpdated);

    return strip;
  }

  function renderCurrentPanel(force = false) {
    const panelBody = dom.sidebarCurrentPanelBodyEl;
    if (!panelBody || (!force && panelBody.dataset.rendered === 'true')) return;

    const activeDocument = window.GM.sidebarData?.getActiveDocument?.() || { path: '', markdown: '' };
    panelBody.replaceChildren();
    const documentTabs = renderWorkspaceTabs();
    panelBody.appendChild(documentTabs);

    // With no active document, keep the workspace genuinely empty rather than
    // falling back to the legacy Current section, which creates a phantom tab.
    if (!String(activeDocument.path || '').trim()) {
      panelBody.dataset.rendered = 'true';
      return;
    }

    if (inlineNoteEditorState.path && inlineNoteEditorState.path !== activeDocument.path) {
      flushAndCloseInlineNoteEditor({ skipRender: true }).catch(() => {});
    }

    const isInlineNoteEditing = isSidebarNoteDocument(activeDocument) && inlineNoteEditorState.path === activeDocument.path;
    if (isInlineNoteEditing) {
      const stickyHeader = renderCurrentDocumentStickyHeader(activeDocument);
      panelBody.appendChild(stickyHeader);
      // Cancel the scroll observer so the compact floating nav bar stays pinned during inline
      // editing. renderWorkspaceTabs() builds a fresh element each render, so hiding it here
      // resets automatically when returning to reading mode.
      currentDocumentStickyCleanup?.();
      documentTabs.hidden = true;
      stickyHeader.hidden = false;
      const inlineEl = buildInlineNoteEditorElement(activeDocument);
      panelBody.appendChild(inlineEl);
      syncDisplayDocButtons();
      panelBody.dataset.rendered = 'true';
      installSidebarDelegation();
      return;
    }

    const liveSections = window.GM.sidebarData?.getActiveSections?.();
    const sections = Array.isArray(liveSections) && liveSections.length ? liveSections : [];

    if (!sections.length) {
      panelBody.dataset.rendered = 'true';
      return;
    }

    const activeId = getCurrentSubTabId() || sections[0].id || '';
    if (getState().currentSubTab !== activeId) {
      getState().currentSubTab = activeId;
      window.GM.storage?.saveState?.();
    }
    syncCurrentSubTabUi(activeId);

    const mobileClose = document.createElement('button');
    mobileClose.type = 'button';
    mobileClose.className = 'mobile-document-close';
    mobileClose.textContent = '×';
    mobileClose.title = 'Return to reading view';
    mobileClose.setAttribute('aria-label', 'Return to reading view');
    mobileClose.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      setMobileSidebarOpen(false);
    });
    panelBody.appendChild(mobileClose);

    const stickyHeader = renderCurrentDocumentStickyHeader(activeDocument);
    panelBody.appendChild(stickyHeader);
    bindCurrentDocumentStickyHeader(documentTabs, stickyHeader, panelBody);

    const tabs = document.createElement('div');
    tabs.className = 'current-subtabs';
    const entityDocument = /^(characters|NPCs and Monsters|monsters|notes)\//i.test(String(activeDocument.path || ''));
    const showSectionTabs = sections.length > 1 || !entityDocument;
    if (!showSectionTabs) tabs.hidden = true;

    const panels = document.createElement('div');
    panels.className = 'current-subtab-panels';
    bindNoteTextContextMenu(panels, activeDocument);
    if (isDisplayableDocument(activeDocument) && !(window.GM.lan?.me && window.GM.lan.me.role !== 'gm')) {
      const shareBar = document.createElement('div');
      shareBar.className = 'gm-display-share-bar';
      const showShare = isDisplayPopoutOpen();
      shareBar.hidden = !showShare;
      shareBar.style.display = showShare ? '' : 'none';
      const shareBtn = document.createElement('button');
      shareBtn.type = 'button';
      shareBtn.className = 'gm-display-share-button';
      shareBtn.dataset.displayDocPath = String(activeDocument.path || '');
      shareBtn.hidden = !showShare;
      shareBtn.style.display = showShare ? '' : 'none';
      shareBtn.addEventListener('click', () => toggleDisplayDocument(activeDocument, panels));
      shareBar.appendChild(shareBtn);
      panelBody.appendChild(shareBar);
    }


    sections.forEach((section, sectionIndex) => {
      const sectionKey = normalizePersistKey(section, sectionIndex);
      const tabId = section.id || sectionKey;

      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'sidebar-tab-button current-subtab-button';
      button.dataset.currentSubTab = tabId;
      button.textContent = section.title || `Tab ${sectionIndex + 1}`;
      button.classList.toggle('active', tabId === activeId);

      const pane = document.createElement('div');
      pane.className = 'current-subtab-panel';
      pane.dataset.sectionKey = sectionKey;
      pane.dataset.sectionTab = 'current';
      pane.hidden = tabId !== activeId;

      if (section.intro) {
        const intro = document.createElement('p');
        intro.textContent = section.intro;
        pane.appendChild(intro);
      }

      renderSidebarSectionBlocks(sectionKey, 'current', section, pane);

      button.addEventListener('click', () => {
        const nextId = section.id || sectionKey;
        setCurrentSubTabId(nextId);
      });

      if (showSectionTabs) tabs.appendChild(button);
      panels.appendChild(pane);
      sectionEls.set(sectionKey, pane);
      registerSidebarSearchEntry({
        element: pane,
        tab: 'current',
        sectionKey,
        blockKey: '',
        navKey: sectionKey,
        title: section.title || `Tab ${sectionIndex + 1}`,
        text: `${section.title || ''} ${section.intro || ''}`,
        kind: 'section',
      });
    });

    panelBody.appendChild(tabs);
    const statusStrip = renderCurrentDocumentStatusStrip(activeDocument);
    if (statusStrip) panelBody.appendChild(statusStrip);
    panelBody.appendChild(panels);
    const advCardsStrip = renderCurrentDocumentAdventureCards(activeDocument);
    if (advCardsStrip) panelBody.appendChild(advCardsStrip);
    const cluesConnectionsStrip = renderCurrentDocumentCluesConnections(activeDocument);
    if (cluesConnectionsStrip) panelBody.appendChild(cluesConnectionsStrip);
    syncDisplayDocButtons();
    panelBody.dataset.rendered = 'true';

    syncPersistedNestedDetails();
    installSidebarDelegation();
  }

  function getSidebarTab() {
    const stateTab = getState().sidebarTab;
    return getSidebarTabs().includes(stateTab) ? stateTab : 'rules';
  }

  function setSidebarTab(tab) {
    const next = getSidebarTabs().includes(tab) ? tab : 'rules';
    const state = getState();
    if (next === state.sidebarTab) {
      updateSidebarPanelVisibility();
      renderSidebarTabs();
      return next;
    }

    if (next === 'search' && state.sidebarTab !== 'search') {
      window.GM.search?.rememberSidebarTab?.(state.sidebarTab || 'rules');
    }

    state.sidebarTab = next;
    window.GM.storage?.saveState?.();
    updateSidebarPanelVisibility();
    renderSidebarTabs();
    return next;
  }

  function createSidebarPanel(tab) {
    const panel = document.createElement('section');
    panel.className = `sidebar-panel sidebar-panel-${tab}`;
    panel.dataset.sidebarTab = tab;
    panel.hidden = true;

    const body = document.createElement('div');
    body.className = 'sidebar-panel-body';
    body.dataset.sidebarPanelBody = tab;
    panel.appendChild(body);

    return { panel, body };
  }

  function getSidebarPanelEl(tab) {
    switch (tab) {
      case 'rules': return dom.sidebarRulesPanelEl || null;
      case 'current': return dom.sidebarCurrentPanelEl || null;
      case 'search': return dom.sidebarSearchPanelEl || null;
      default: return null;
    }
  }

  function getSidebarPanelBodyEl(tab) {
    switch (tab) {
      case 'rules': return dom.sidebarRulesPanelBodyEl || null;
      case 'current': return dom.sidebarCurrentPanelBodyEl || null;
      case 'search': return dom.sidebarSearchPanelBodyEl || null;
      default: return null;
    }
  }

  function parseJumpHref(href) {
    const value = String(href || '').trim();
    if (!value.startsWith('jump:')) return null;

    const raw = value.slice(5);
    const [path, query = ''] = raw.split('?');
    const [tab = '', page = ''] = path.split('/');
    if (!tab || !page) return null;

    const params = new URLSearchParams(query);
    return {
      tab,
      page,
      highlight: params.get('highlight') || '',
    };
  }

  function getLinkTargetName(href) {
    const raw = String(href || '').trim();
    if (!raw) return '';
    if (/^(mailto:|tel:|javascript:)/i.test(raw)) return '';

    try {
      const url = new URL(raw, window.location.href);
      const segments = url.pathname.split('/').filter(Boolean);
      let last = segments.length ? segments[segments.length - 1] : '';
      if (!last) last = url.hostname || 'link';
      last = last.split('#')[0].split('?')[0];
      last = last.replace(/\.[^.\/]+$/, '');
      last = last.replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-+|-+$/g, '');
      return last || (url.hostname || 'link');
    } catch {
      const cleaned = raw.split('#')[0].split('?')[0];
      const segments = cleaned.split('/').filter(Boolean);
      let last = segments.length ? segments[segments.length - 1] : cleaned;
      last = last.replace(/\.[^.\/]+$/, '');
      last = last.replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-+|-+$/g, '');
      return last || 'link';
    }
  }

  function decorateJumpLinks(root) {
    if (!root) return;

    root.querySelectorAll('a').forEach((link) => {
      if (link.matches('.sidebar-note-link[data-note-path]')) {
        link.classList.remove('linkicon');
        return;
      }
      link.classList.add('linkicon');
      const href = String(link.getAttribute('href') || '');
      const meta = parseJumpHref(href);
      if (meta) {
        link.classList.add('jump-link');
        link.dataset.tab = meta.tab;
        link.dataset.page = meta.page;
        if (meta.highlight) {
          link.dataset.highlight = meta.highlight;
        } else {
          delete link.dataset.highlight;
        }
        link.setAttribute('href', '#');
        link.removeAttribute('target');
        link.removeAttribute('rel');
        return;
      }

      const targetName = getLinkTargetName(href);
      if (targetName) {
        link.setAttribute('target', targetName);
        link.setAttribute('rel', 'noopener noreferrer');
      }
    });
  }

  function requestCharacterDiceRoll(notation) {
    const match = String(notation || '').replace(/[−–]/g, '-').replace(/\s+/g, '').match(/^(?:(\d{1,2}))?d(4|6|8|10|12|20)(?:([+-])(\d{1,2}))?$/i);
    if (!match) return;
    const count = Math.max(1, Math.min(20, Number(match[1]) || 1));
    const modifier = (match[4] ? Number(match[4]) * (match[3] === '-' ? -1 : 1) : 0);
    toolsDiceRollPending = { type: 'gm-dice-reference', count, sides: Number(match[2] || match[3]), modifier, wild: count === 1 };
    if (isToolsPopoutOpen()) {
      sendToolsMessage(toolsDiceRollPending);
      if (toolsPopoutWindow?.WildCardToolsReady) toolsDiceRollPending = null;
      return;
    }
    setWorkspaceMode('tools');
    const toolsWindow = getToolsTarget();
    if (toolsWindow?.WildCardToolsReady) {
      sendToolsMessage(toolsDiceRollPending);
      toolsDiceRollPending = null;
    }
  }

  function decorateDiceReferences(root, enabled) {
    if (!root || !enabled) return;
    const pattern = /\b(?:(\d{1,2})\s*d\s*(4|6|8|10|12|20)|d\s*(4|6|8|10|12|20))(?:\s*([+\-−–])\s*(\d{1,2}))?\b/gi;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        if (!pattern.test(node.nodeValue || '')) { pattern.lastIndex = 0; return NodeFilter.FILTER_REJECT; }
        pattern.lastIndex = 0;
        return node.parentElement?.closest('a,code,pre,script,style,button') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT;
      }
    });
    const textNodes = [];
    while (walker.nextNode()) textNodes.push(walker.currentNode);
    textNodes.forEach((node) => {
      const text = node.nodeValue || '';
      const fragment = document.createDocumentFragment();
      let cursor = 0;
      pattern.lastIndex = 0;
      let match;
      while ((match = pattern.exec(text))) {
        if (match.index > cursor) fragment.append(document.createTextNode(text.slice(cursor, match.index)));
        const label = match[0];
        const link = document.createElement('a');
        link.className = 'character-dice-reference';
        link.href = '#dice-roll';
        link.textContent = label;
        link.title = `Load ${label} in the dice roller`;
        link.addEventListener('click', (event) => {
          event.preventDefault();
          event.stopPropagation();
          requestCharacterDiceRoll(label);
        });
        fragment.append(link);
        cursor = match.index + label.length;
      }
      if (cursor < text.length) fragment.append(document.createTextNode(text.slice(cursor)));
      node.replaceWith(fragment);
    });
  }

  function updateSidebarPanelVisibility() {
    const activeTab = getSidebarTab();
    SIDEBAR_TABS.forEach((tab) => {
      const panel = getSidebarPanelEl(tab);
      if (!panel) return;
      const isActive = tab === activeTab;
      panel.hidden = !isActive;
      panel.classList.toggle('active', isActive);
    });
  }

  function ensureSidebarShell() {
    if (!dom.sidebarContentEl) return;

    if (!dom.sidebarTabsEl) {
      dom.sidebarTabsEl = document.createElement('div');
      dom.sidebarTabsEl.id = 'sidebarTabs';
      dom.sidebarTabsEl.className = 'sidebar-tabs';
    }

    if (!dom.sidebarPanelsEl) {
      dom.sidebarPanelsEl = document.createElement('div');
      dom.sidebarPanelsEl.id = 'sidebarPanels';
      dom.sidebarPanelsEl.className = 'sidebar-panels';
    }

    if (!dom.sidebarRulesPanelEl) {
      const created = createSidebarPanel('rules');
      dom.sidebarRulesPanelEl = created.panel;
      dom.sidebarRulesPanelBodyEl = created.body;
      dom.sidebarRulesPanelEl.appendChild(dom.sidebarRulesPanelBodyEl);
    }

    if (!dom.sidebarCurrentPanelEl) {
      const created = createSidebarPanel('current');
      dom.sidebarCurrentPanelEl = created.panel;
      dom.sidebarCurrentPanelBodyEl = created.body;
      dom.sidebarCurrentPanelEl.appendChild(dom.sidebarCurrentPanelBodyEl);
    }

    if (!dom.sidebarSearchPanelEl) {
      const created = createSidebarPanel('search');
      dom.sidebarSearchPanelEl = created.panel;
      dom.sidebarSearchPanelBodyEl = created.body;
      dom.sidebarSearchPanelEl.appendChild(dom.sidebarSearchPanelBodyEl);
    }

    if (!dom.sidebarSearchResultsEl) {
      dom.sidebarSearchResultsEl = document.getElementById('searchResults');
      if (!dom.sidebarSearchResultsEl) {
        dom.sidebarSearchResultsEl = document.createElement('div');
        dom.sidebarSearchResultsEl.id = 'searchResults';
        dom.sidebarSearchResultsEl.className = 'search-results';
        dom.sidebarSearchResultsEl.hidden = true;
      }
    }

    if (dom.sidebarSearchResultsEl.parentElement !== dom.sidebarSearchPanelBodyEl) {
      dom.sidebarSearchPanelBodyEl.appendChild(dom.sidebarSearchResultsEl);
    }

    if (dom.sidebarTabsEl.parentElement !== dom.sidebarContentEl) {
      dom.sidebarContentEl.appendChild(dom.sidebarTabsEl);
    }

    if (dom.sidebarPanelsEl.parentElement !== dom.sidebarContentEl) {
      dom.sidebarContentEl.appendChild(dom.sidebarPanelsEl);
    }

    [dom.sidebarRulesPanelEl, dom.sidebarCurrentPanelEl, dom.sidebarSearchPanelEl].forEach((panel) => {
      if (panel.parentElement !== dom.sidebarPanelsEl) {
        dom.sidebarPanelsEl.appendChild(panel);
      }
    });

    updateSidebarPanelVisibility();
  }

  function renderSidebarTabs() {
    if (!dom.sidebarTabsEl) return;

    dom.sidebarTabsEl.replaceChildren();
    getSidebarTabs().forEach((tab) => {
      const meta = getSidebarTabMeta(tab);
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'sidebar-tab-button';
      button.dataset.sidebarTab = tab;
      button.setAttribute('aria-pressed', String(tab === getSidebarTab()));
      if (meta.icon === 'brand') {
        button.classList.add('sidebar-tab-rules');
        button.innerHTML = '<img class="nav-icon nav-icon-brand" width="22" height="22" referrerpolicy="no-referrer" src="https://cdn.shopify.com/s/files/1/0792/5422/5139/files/SW_LOGO_AE_2018_d435081c-79e7-42d6-8d43-e7b7d4baab5f.png?v=1777477027" alt="" aria-hidden="true"><span>Rules</span>';
        const brandIcon = button.querySelector('.nav-icon-brand');
        brandIcon?.addEventListener('error', () => {
          const fallback = document.createElement('span');
          fallback.className = 'nav-icon-fallback';
          fallback.setAttribute('aria-hidden', 'true');
          fallback.innerHTML = NAV_ICON_SVG.book;
          brandIcon.replaceWith(fallback);
        }, { once: true });
        const rulesEditTrigger = document.createElement('span');
        rulesEditTrigger.className = 'sidebar-rules-edit-trigger';
        rulesEditTrigger.setAttribute('role', 'button');
        rulesEditTrigger.tabIndex = 0;
        rulesEditTrigger.setAttribute('aria-label', 'Edit Rules');
        rulesEditTrigger.title = 'Edit Rules (rules.md)';
        rulesEditTrigger.innerHTML = GM_ICONS.pencil(14);
        const handleRulesEdit = (event) => {
          event.preventDefault();
          event.stopPropagation();
          openSidebarMarkdownEditor('rules');
        };
        rulesEditTrigger.addEventListener('click', handleRulesEdit);
        rulesEditTrigger.addEventListener('keydown', (event) => {
          if (event.key === 'Enter' || event.key === ' ') handleRulesEdit(event);
        });
        markReadOnlySensitive(rulesEditTrigger, 'Disabled because server data is read-only. Download a copy to edit rules.md.');
        button.appendChild(rulesEditTrigger);
      } else {
        button.innerHTML = `${NAV_ICON_SVG[meta.icon] || ''}<span>${meta.label}</span>`;
      }
      button.classList.toggle('active', tab === getSidebarTab());
      button.addEventListener('click', () => setSidebarTab(tab));
      dom.sidebarTabsEl.appendChild(button);

      if (tab === 'search') {
        const indexButton = document.createElement('button');
        indexButton.type = 'button';
        indexButton.className = 'sidebar-tab-button sidebar-data-button icon-button';
        indexButton.setAttribute('aria-label', 'Open Reference Index');
        indexButton.title = 'Open Reference Index';
        indexButton.innerHTML = NAV_ICON_SVG.list;
        indexButton.addEventListener('click', () => window.GM.referenceIndex?.openBrowser?.());
        dom.sidebarTabsEl.appendChild(indexButton);
      }
    });
  }

  function renderSidebarPanel(tab) {
    const panelBody = getSidebarPanelBodyEl(tab);
    if (!panelBody || panelBody.dataset.rendered === 'true') return;

    if (tab === 'search') {
      panelBody.dataset.rendered = 'true';
      return;
    }

    if (tab === 'current') {
      renderCurrentPanel();
      return;
    }

    const frag = document.createDocumentFragment();
    const sections = getSidebarSections().filter((section) => getSidebarSectionTab(section) === tab);

    sections.forEach((section, sectionIndex) => {
      const sectionKey = normalizePersistKey(section, sectionIndex);
      const details = document.createElement('details');
      details.className = 'sidebar-section';
      details.dataset.sectionKey = sectionKey;
      details.dataset.sectionTab = tab;

      const persisted = getState().openSections?.[sectionKey];
      details.open = typeof persisted === 'boolean' ? persisted : (section.open !== false);

      const summary = document.createElement('summary');
      summary.textContent = section.title || `Section ${sectionIndex + 1}`;
      details.appendChild(summary);

      const body = document.createElement('div');
      body.className = 'section-body';

      if (section.intro) {
        const intro = document.createElement('p');
        intro.textContent = section.intro;
        body.appendChild(intro);
      }

      renderSidebarSectionBlocks(sectionKey, tab, section, body);

      details.appendChild(body);
      frag.appendChild(details);
      sectionEls.set(sectionKey, details);
      registerSidebarSearchEntry({
        element: details,
        tab,
        sectionKey,
        blockKey: '',
        navKey: sectionKey,
        title: section.title || `Section ${sectionIndex + 1}`,
        text: `${section.title || ''} ${section.intro || ''}`,
        kind: 'section',
      });

      details.addEventListener('toggle', () => {
        getState().openSections[sectionKey] = details.open;
        window.GM.storage?.saveState?.();
      });
    });

    panelBody.appendChild(frag);
    panelBody.dataset.rendered = 'true';
  }

  function renderSidebar() {
    if (!dom.sidebarContentEl) return;

    ensureSidebarShell();
    renderSidebarTabs();
    renderSidebarPanel('rules');
    renderSidebarPanel('current');
    renderSidebarPanel('search');
    installSidebarDelegation();
    syncPersistedNestedDetails();
    updateSidebarPanelVisibility();
    window.GM.search?.refreshIndex?.();

    window.GM.search?.setupSearch?.({
      sidebarContentEl: dom.sidebarContentEl,
      searchInputEl: dom.sidebarSearchEl,
      searchHiddenBooksEl: dom.searchIncludeHiddenBooksEl,
      clearButtonEl: dom.clearSidebarSearchEl,
    });

    renderSidebarTabs();
  }

  function renderBookVisibilityPopup() {
    const wrap = document.createElement('div');
    wrap.className = 'book-visibility-panel sidebar-data-panel';
    const intro = document.createElement('p');
    intro.className = 'book-visibility-intro';
    intro.textContent = 'Checked books appear as tabs. Use Manage Rulebooks to create folders, move books, reorder them, and build index references.';
    wrap.appendChild(intro);

    const tree = document.createElement('div');
    tree.className = 'book-visibility-tree';
    const books = getBooks();
    const folders = getBookFolderPaths(books);
    const directBooks = (folder) => getBookEntries().filter(([key, book]) => normalizeBookFolderPath(book?.folder) === folder);
    const folderChildren = (parent) => folders.filter((path) => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '') === parent);

    const addBookRows = (parent, container) => {
      directBooks(parent).forEach(([tab, book]) => {
        const row = document.createElement('div'); row.className = 'book-visibility-item'; row.dataset.tab = tab;
        const label = document.createElement('label'); label.className = 'book-visibility-book-label';
        const input = document.createElement('input'); input.type = 'checkbox'; input.checked = isBookVisible(tab); input.dataset.tab = tab;
        const title = document.createElement('span'); title.textContent = book?.title || tab;
        const meta = document.createElement('small'); meta.textContent = `p. ${getDisplayPage(tab)}`;
        input.addEventListener('change', () => { setBookVisible(tab, input.checked); buildTabs(); updateTabButtonLabels(); });
        label.append(input, title, meta); row.appendChild(label); container.appendChild(row);
      });
    };
    const renderChildren = (parent, container, depth = 0) => {
      addBookRows(parent, container);
      folderChildren(parent).forEach((path) => {
        const details = document.createElement('details'); details.className = 'book-visibility-folder'; details.open = true;
        details.style.setProperty('--folder-depth', String(depth));
        const summary = document.createElement('summary'); summary.textContent = `📁 ${path.split('/').pop()}`;
        details.appendChild(summary);
        const contents = document.createElement('div'); contents.className = 'book-visibility-folder-contents';
        renderChildren(path, contents, depth + 1);
        details.appendChild(contents); container.appendChild(details);
      });
    };
    renderChildren('', tree);
    wrap.appendChild(tree);

    const managerActions = document.createElement('div'); managerActions.className = 'book-visibility-manager-actions';
    const manageButton = document.createElement('button'); manageButton.type = 'button'; manageButton.className = 'primary'; manageButton.textContent = 'Manage Rulebooks';
    manageButton.addEventListener('click', (event) => { event.preventDefault(); event.stopPropagation(); window.GM.popup?.hide?.(); window.setTimeout(() => openRulebookManager(), 0); });
    managerActions.appendChild(manageButton); wrap.appendChild(managerActions);
    return wrap;
  }

  function toggleBookVisibilityPopup() {
    const root = document.getElementById('gmPopupRoot');
    if (root && !root.hidden && root.querySelector('.book-visibility-panel')) {
      window.GM.popup?.hide?.();
      return;
    }

    window.GM.popup?.show?.({
      title: 'Rulebooks',
      content: renderBookVisibilityPopup(),
      className: 'book-visibility-popup',
      width: 520,
      rootClass: 'book-visibility-root',
      closeOnScroll: false,
    });
  }

  const sidebarMarkdownEditorState = {
    kind: null,
    documentPath: '',
    editor: null,
    fallbackTextarea: null,
    dirty: false,
    unbindKeydown: null,
    editorLayoutObserver: null,
    editorLayoutResizeHandler: null,
    editorLayoutFrame: 0,
  };

  function showLibraryWarning(messages) {
    const existing = document.getElementById('libraryWarningBanner');
    if (existing) existing.remove();

    const banner = document.createElement('div');
    banner.id = 'libraryWarningBanner';
    banner.className = 'library-warning-banner';
    banner.setAttribute('role', 'alert');
    banner.innerHTML = `
      <strong>Missing local library files</strong>
      <div>${messages.map((m) => `<div>${String(m).replace(/[&<>]/g, (ch) => ({'&':'&amp;','<':'&lt;','>':'&gt;'}[ch]))}</div>`).join('')}</div>
    `;

    document.body.prepend(banner);
  }

  function insertTaskListItem(editor) {
    const cm = editor?.codemirror || editor;
    if (!cm) return;
    const replacement = '- [ ] ';
    if (typeof cm.replaceSelection === 'function') {
      cm.replaceSelection(replacement, 'end');
    } else if (typeof cm.replaceRange === 'function') {
      const cursor = typeof cm.getCursor === 'function' ? cm.getCursor() : null;
      if (cursor) cm.replaceRange(replacement, cursor, cursor, 'end');
    }
    cm.focus?.();
  }

  function closeSidebarMarkdownEditor() {
    if (sidebarMarkdownEditorState.kind === 'current' && sidebarMarkdownEditorState.documentPath) {
      setWorkspaceDocumentDirty(sidebarMarkdownEditorState.documentPath, false);
    }
    try {
      sidebarMarkdownEditorState.unbindKeydown?.();
    } catch {
      // ignore
    }
    sidebarMarkdownEditorState.unbindKeydown = null;
    try {
      sidebarMarkdownEditorState.editor?.toTextArea?.();
    } catch {
      // ignore
    }
    try {
      sidebarMarkdownEditorState.editor?.destroy?.();
    } catch {
      // ignore
    }
    try {
      sidebarMarkdownEditorState.editorPreviewObserver?.disconnect?.();
    } catch {}
    try { sidebarMarkdownEditorState.savedPreviewObserver?.disconnect?.(); } catch {}
    try { sidebarMarkdownEditorState.editorLayoutObserver?.disconnect?.(); } catch {}
    if (sidebarMarkdownEditorState.editorLayoutResizeHandler) {
      window.removeEventListener('resize', sidebarMarkdownEditorState.editorLayoutResizeHandler);
    }
    if (sidebarMarkdownEditorState.editorLayoutFrame) {
      window.cancelAnimationFrame(sidebarMarkdownEditorState.editorLayoutFrame);
    }
    sidebarMarkdownEditorState.savedPreviewObserver = null;
    sidebarMarkdownEditorState.editorPreviewObserver = null;
    sidebarMarkdownEditorState.editorLayoutObserver = null;
    sidebarMarkdownEditorState.editorLayoutResizeHandler = null;
    sidebarMarkdownEditorState.editorLayoutFrame = 0;
    sidebarMarkdownEditorState.kind = null;
    sidebarMarkdownEditorState.documentPath = '';
    sidebarMarkdownEditorState.editor = null;
    sidebarMarkdownEditorState.fallbackTextarea = null;
    sidebarMarkdownEditorState.dirty = false;
  }

  function captureCurrentDocumentEditorPosition(markdown) {
    const sourceLines = String(markdown || '').split('\n');
    const normalize = (value) => String(value || '').toLowerCase()
      .replace(/\s+/g, ' ')
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
    const activePane = dom.sidebarCurrentPanelBodyEl?.querySelector('.current-subtab-panel:not([hidden])');
    const app = document.querySelector('.app');
    // There are two intentional reader scroll roots: the panel list on desktop,
    // and the current document panel on mobile. Prefer these explicit roots
    // over whichever ancestor happens to report scrollable at the moment.
    const mobileReader = app?.classList.contains('mobile-entity-document-open');
    const knownRoot = mobileReader ? dom.sidebarCurrentPanelBodyEl : dom.sidebarPanelsEl;
    const scrollCandidates = [knownRoot].filter((node) => node && node.scrollHeight > node.clientHeight + 1);
    for (let node = activePane?.parentElement; node && node !== document.body; node = node.parentElement) {
      const overflowY = getComputedStyle(node).overflowY;
      if ((overflowY === 'auto' || overflowY === 'scroll') && node.scrollHeight > node.clientHeight + 1 && !scrollCandidates.includes(node)) {
        scrollCandidates.push(node);
      }
    }
    const activePath = String(window.GM.sidebarData?.getActiveDocument?.()?.path || '');
    const rememberedRoot = lastCurrentDocumentScroll?.path === activePath ? lastCurrentDocumentScroll.root : null;
    let root = knownRoot && scrollCandidates.includes(knownRoot) ? knownRoot : null;
    root ||= rememberedRoot?.isConnected && (!activePane || rememberedRoot.contains(activePane))
      ? rememberedRoot
      : null;
    const actuallyScrolled = scrollCandidates.filter((node) => node.scrollTop > 0)
      .sort((a, b) => b.scrollTop - a.scrollTop);
    root ||= actuallyScrolled[0] || scrollCandidates[0] || null;
    root ||= document.querySelector('.app.mobile-entity-document-open')
      ? dom.sidebarCurrentPanelBodyEl
      : dom.sidebarPanelsEl;
    if (!root) return { line: 0, progress: 0, anchored: false };
    const maxScroll = Math.max(0, root.scrollHeight - root.clientHeight);
    const progress = maxScroll ? Math.max(0, Math.min(1, root.scrollTop / maxScroll)) : 0;
    const approximateLine = Math.round((sourceLines.length - 1) * progress);
    // Preserve the exact end-of-document state. Text matching can find a
    // repeated heading or summary above the final paragraphs and otherwise
    // pull the editor away from the bottom.
    if (progress >= 0.98) {
      return { line: Math.max(0, sourceLines.length - 1), progress, anchored: false };
    }
    if (!activePane) return { line: approximateLine, progress, anchored: false };

    const rootRect = root.getBoundingClientRect();
    const visibleElements = Array.from(activePane.querySelectorAll('h1, h2, h3, h4, p, li, summary, td, th'))
      .map((element) => ({ element, rect: element.getBoundingClientRect() }))
      .filter(({ element, rect }) => rect.bottom > rootRect.top + 8 && rect.top < rootRect.bottom && normalize(element.textContent).length >= 10)
      .sort((a, b) => Math.abs(a.rect.top - rootRect.top) - Math.abs(b.rect.top - rootRect.top));
    const anchor = visibleElements[0] ? normalize(visibleElements[0].element.textContent) : '';
    if (!anchor) return { line: approximateLine, progress, anchored: false };

    const normalizedLines = sourceLines.map(normalize);
    const normalizedSource = normalizedLines.join(' ');
    const snippets = [anchor, anchor.slice(0, 72), anchor.slice(0, 48), anchor.slice(0, 30), anchor.slice(0, 18)]
      .filter((snippet, index, all) => snippet.length >= 10 && all.indexOf(snippet) === index);
    let bestLine = null;
    let bestDistance = Infinity;
    for (const snippet of snippets) {
      let offset = 0;
      while ((offset = normalizedSource.indexOf(snippet, offset)) >= 0) {
        // Translate the normalized match back to the source line. Counting
        // normalized words is unreliable for Markdown tables and wrapped text,
        // so locate the corresponding normalized line prefix instead.
        let sourceLine = 0;
        let sourceOffset = 0;
        for (const sourceLineText of normalizedLines) {
          const nextOffset = sourceOffset + sourceLineText.length;
          if (nextOffset >= offset) break;
          sourceLine += 1;
          sourceOffset = nextOffset + 1;
        }
        const distance = Math.abs(sourceLine - approximateLine);
        if (distance < bestDistance) { bestLine = sourceLine; bestDistance = distance; }
        offset += snippet.length;
      }
      if (bestLine !== null) break;
    }
    return { line: bestLine === null ? approximateLine : bestLine, progress, anchored: bestLine !== null };
  }

  function rememberCurrentDocumentScroll(event) {
    const pane = dom.sidebarCurrentPanelBodyEl?.querySelector('.current-subtab-panel:not([hidden])');
    if (!pane) return;
    let root = event.target === document ? document.scrollingElement : event.target;
    if (root === window) root = document.scrollingElement;
    if (!root || typeof root.contains !== 'function' || !root.contains(pane)) return;
    if (root.scrollHeight <= root.clientHeight + 1) return;
    lastCurrentDocumentScroll = {
      root,
      path: String(window.GM.sidebarData?.getActiveDocument?.()?.path || ''),
    };
  }

  const INLINE_NOTE_AUTOSAVE_MS = 1800;
  const inlineNoteEditorState = {
    path: '',
    editor: null,
    fallbackTextarea: null,
    dirty: false,
    autosaveTimer: 0,
    saveInFlight: false,
    saveQueued: false,
    lockHeartbeat: 0,
    lanEditablePath: '',
    statusEl: null,
    saveFn: null,
    pickerClose: null,
  };

  function isSidebarNoteDocument(doc) {
    return Boolean(doc && (doc.type === 'note' || /^notes\//i.test(String(doc.path || ''))));
  }

  function updateInlineNoteBadge(state, label, title = '') {
    const el = inlineNoteEditorState.statusEl;
    if (!el) return;
    el.dataset.state = state;
    el.textContent = label;
    if (title) el.title = title;
    else el.removeAttribute('title');
  }

  function destroyInlineNoteInstance() {
    if (inlineNoteEditorState.autosaveTimer) {
      window.clearTimeout(inlineNoteEditorState.autosaveTimer);
      inlineNoteEditorState.autosaveTimer = 0;
    }
    try { inlineNoteEditorState.pickerClose?.(); } catch {}
    inlineNoteEditorState.pickerClose = null;
    try { inlineNoteEditorState.editor?.toTextArea?.(); } catch {}
    try { inlineNoteEditorState.editor?.destroy?.(); } catch {}
    inlineNoteEditorState.editor = null;
    inlineNoteEditorState.fallbackTextarea = null;
    inlineNoteEditorState.statusEl = null;
  }

  async function flushAndCloseInlineNoteEditor({ skipRender = false } = {}) {
    if (!inlineNoteEditorState.path) return;
    const prevPath = inlineNoteEditorState.path;
    const prevLockPath = inlineNoteEditorState.lanEditablePath;
    const prevHeartbeat = inlineNoteEditorState.lockHeartbeat;
    if (inlineNoteEditorState.autosaveTimer) {
      window.clearTimeout(inlineNoteEditorState.autosaveTimer);
      inlineNoteEditorState.autosaveTimer = 0;
    }
    if (inlineNoteEditorState.dirty && typeof inlineNoteEditorState.saveFn === 'function') {
      try {
        await inlineNoteEditorState.saveFn({ flush: true });
      } catch (err) {
        console.error('Inline note flush save failed', err);
      }
    }
    if (prevHeartbeat) window.clearInterval(prevHeartbeat);
    if (prevLockPath) window.GM.lan?.releaseLock?.(prevLockPath).catch?.(() => {});
    destroyInlineNoteInstance();
    inlineNoteEditorState.path = '';
    inlineNoteEditorState.dirty = false;
    inlineNoteEditorState.saveFn = null;
    inlineNoteEditorState.lanEditablePath = '';
    inlineNoteEditorState.lockHeartbeat = 0;
    setWorkspaceDocumentDirty(prevPath, false);
    if (!skipRender) {
      renderCurrentPanel(true);
    }
  }

  function openInlineLinkPicker({ hostEl, cm, textarea, replaceTrigger = false }) {
    if (!hostEl) return;
    try { inlineNoteEditorState.pickerClose?.(); } catch {}

    const picker = document.createElement('div');
    picker.className = 'gm-inline-link-picker';
    picker.setAttribute('role', 'dialog');
    picker.setAttribute('aria-label', 'Insert link');

    const input = document.createElement('input');
    input.type = 'search';
    input.className = 'gm-inline-link-input';
    input.placeholder = 'Search rulebooks, notes, clues… (or "swade 42")';
    input.setAttribute('aria-label', 'Search links to insert');

    const resultsEl = document.createElement('div');
    resultsEl.className = 'gm-inline-link-results';
    resultsEl.setAttribute('role', 'listbox');

    const footer = document.createElement('div');
    footer.className = 'gm-inline-link-footer';
    footer.textContent = '↑↓ navigate · Enter insert · Esc cancel';

    picker.append(input, resultsEl, footer);
    hostEl.appendChild(picker);

    let items = [];
    let activeIdx = 0;
    let closed = false;
    let searchSeq = 0;

    const closePicker = () => {
      if (closed) return;
      closed = true;
      picker.remove();
      if (inlineNoteEditorState.pickerClose === closePicker) {
        inlineNoteEditorState.pickerClose = null;
      }
      if (cm?.focus) cm.focus();
      else textarea?.focus?.();
    };
    inlineNoteEditorState.pickerClose = closePicker;

    const insertItem = (item) => {
      if (!item?.insertText) return;
      if (cm && typeof cm.replaceRange === 'function') {
        const doc = cm.getDoc?.();
        const cursor = doc?.getCursor?.();
        if (doc && cursor) {
          if (replaceTrigger) {
            const line = doc.getLine(cursor.line) || '';
            const before = line.slice(0, cursor.ch);
            if (before.endsWith('[[')) {
              doc.replaceRange(item.insertText, { line: cursor.line, ch: cursor.ch - 2 }, cursor);
            } else {
              doc.replaceSelection(item.insertText, 'end');
            }
          } else {
            doc.replaceSelection(item.insertText, 'end');
          }
        }
      } else if (textarea) {
        const start = Number.isFinite(textarea.selectionStart) ? textarea.selectionStart : textarea.value.length;
        const end = Number.isFinite(textarea.selectionEnd) ? textarea.selectionEnd : start;
        const replaceFrom = replaceTrigger && textarea.value.slice(Math.max(0, start - 2), start) === '[['
          ? start - 2
          : start;
        textarea.setRangeText(item.insertText, replaceFrom, end, 'end');
        textarea.dispatchEvent(new Event('input', { bubbles: true }));
      }
      closePicker();
    };

    const setActive = (nextIdx) => {
      if (!items.length) { activeIdx = -1; return; }
      activeIdx = ((nextIdx % items.length) + items.length) % items.length;
      resultsEl.querySelectorAll('.gm-inline-link-item').forEach((btn, i) => {
        btn.classList.toggle('is-active', i === activeIdx);
        btn.setAttribute('aria-selected', String(i === activeIdx));
        if (i === activeIdx) btn.scrollIntoView?.({ block: 'nearest' });
      });
    };

    const renderList = () => {
      resultsEl.replaceChildren();
      if (!items.length) {
        const empty = document.createElement('div');
        empty.className = 'gm-inline-link-empty';
        empty.textContent = input.value.trim() ? 'No matching rules, notes, or clues.' : 'Type to search rules, notes, or clues…';
        resultsEl.appendChild(empty);
        return;
      }
      items.forEach((item, index) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'gm-inline-link-item';
        btn.setAttribute('role', 'option');
        btn.classList.toggle('is-active', index === activeIdx);
        btn.setAttribute('aria-selected', String(index === activeIdx));

        const top = document.createElement('div');
        top.className = 'gm-inline-link-item-top';
        const title = document.createElement('span');
        title.className = 'gm-inline-link-item-title';
        title.textContent = item.title;
        const badge = document.createElement('span');
        badge.className = `gm-inline-link-badge is-${item.kind || 'doc'}`;
        badge.textContent = item.badge || item.kind || 'Link';
        top.append(title, badge);

        btn.append(top);
        if (item.meta) {
          const meta = document.createElement('div');
          meta.className = 'gm-inline-link-item-meta';
          meta.textContent = item.meta;
          btn.append(meta);
        }

        btn.addEventListener('mouseenter', () => setActive(index));
        btn.addEventListener('mousedown', (event) => {
          event.preventDefault();
          insertItem(item);
        });
        resultsEl.appendChild(btn);
      });
    };

    // When opened via the typed `[[` trigger, ignore editor selection (the cursor is right after `[[`).
    let selectedText = '';
    if (!replaceTrigger) {
      if (cm && typeof cm.getSelection === 'function') {
        selectedText = String(cm.getSelection() || '').trim();
      } else if (textarea && Number.isFinite(textarea.selectionStart) && Number.isFinite(textarea.selectionEnd) && textarea.selectionEnd > textarea.selectionStart) {
        selectedText = String(textarea.value.slice(textarea.selectionStart, textarea.selectionEnd) || '').trim();
      }
    }

    const buildCurrentRulebookItems = (rawQuery) => {
      // Reuse capture.js so we pick up both live PDF iframe selections and the cached
      // snapshot from before focus moved into the note editor. Intentionally avoid falling
      // back to the first configured book so "Current" only appears when one is open.
      const pdfCtx = window.GM.capture?.getSelectionContext?.() || null;
      const activeBookTab = pdfCtx?.tab || window.GM.pdfviewer?.getActiveTab?.() || getState().activeTab || '';
      const activeBook = activeBookTab ? getBooks()[activeBookTab] : null;
      if (!activeBook) return [];
      const displayPage = Number(pdfCtx?.displayPage || getDisplayPage(activeBookTab));
      if (!Number.isFinite(displayPage)) return [];

      const q = String(rawQuery || '').trim().toLowerCase();
      const bookTitle = String(activeBook.title || activeBookTab);
      const pdfSelectedText = pdfCtx && pdfCtx.tab === activeBookTab ? String(pdfCtx.text || '').trim() : '';
      const baseMatches = !q
        || 'current'.includes(q)
        || bookTitle.toLowerCase().includes(q)
        || String(activeBookTab).toLowerCase().includes(q)
        || String(displayPage).startsWith(q);
      const selectionMatches = pdfSelectedText && (baseMatches || pdfSelectedText.toLowerCase().includes(q));
      const out = [];

      if (selectionMatches) {
        const label = selectedText || pdfSelectedText;
        out.push({
          kind: 'rule',
          badge: 'Current',
          title: label,
          meta: `Current selection · ${bookTitle} p.${displayPage}`,
          insertText: `[${label}](jump:${activeBookTab}/${displayPage}?highlight=${encodeURIComponent(pdfSelectedText)})`,
        });
      }

      if (baseMatches) {
        const pageLabel = selectedText || `${bookTitle} p.${displayPage}`;
        out.push({
          kind: 'rule',
          badge: 'Current',
          title: pageLabel,
          meta: selectedText
            ? `Current page · ${bookTitle} p.${displayPage}`
            : `Current page · jump:${activeBookTab}/${displayPage}`,
          insertText: `[${pageLabel}](jump:${activeBookTab}/${displayPage})`,
        });
      }

      return out;
    };

    const applyItems = (nextItems) => {
      items = nextItems;
      activeIdx = items.length ? 0 : -1;
      renderList();
    };

    const runQuery = async () => {
      const seq = ++searchSeq;
      const q = input.value;
      const currentItems = buildCurrentRulebookItems(q);
      if (typeof window.GM.search?.searchLinkCatalog !== 'function') {
        applyItems(currentItems);
        return;
      }
      try {
        const nextItems = await window.GM.search.searchLinkCatalog(q, { limitPerGroup: 6 });
        if (closed || seq !== searchSeq) return;
        const catalogItems = Array.isArray(nextItems) ? nextItems : [];
        applyItems([...currentItems, ...catalogItems]);
      } catch {
        if (closed || seq !== searchSeq) return;
        applyItems(currentItems);
      }
    };

    input.addEventListener('input', () => { runQuery(); });
    input.addEventListener('keydown', (event) => {
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        setActive(activeIdx + 1);
      } else if (event.key === 'ArrowUp') {
        event.preventDefault();
        setActive(activeIdx - 1);
      } else if (event.key === 'Enter') {
        event.preventDefault();
        if (activeIdx >= 0 && items[activeIdx]) insertItem(items[activeIdx]);
      } else if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        closePicker();
      }
    });

    input.addEventListener('blur', () => {
      window.setTimeout(() => {
        if (!picker.contains(document.activeElement)) closePicker();
      }, 120);
    });

    runQuery();
    window.setTimeout(() => input.focus(), 0);
  }

  function buildInlineNoteEditorElement(activeDoc) {
    destroyInlineNoteInstance();
    const wrap = document.createElement('div');
    wrap.className = 'gm-inline-note-editor';

    const bar = document.createElement('div');
    bar.className = 'gm-inline-note-bar';

    const doneBtn = document.createElement('button');
    doneBtn.type = 'button';
    doneBtn.className = 'gm-inline-note-done primary';
    doneBtn.textContent = '✓';
    doneBtn.title = 'Done — save and return to reading view (Esc)';
    doneBtn.setAttribute('aria-label', 'Done editing');

    const linkBtn = document.createElement('button');
    linkBtn.type = 'button';
    linkBtn.className = 'gm-inline-note-link-btn';
    linkBtn.textContent = '[[';
    linkBtn.title = 'Insert a rulebook page jump, note, or clue link (or type [[)';
    linkBtn.setAttribute('aria-label', 'Insert link');

    const fullBtn = document.createElement('button');
    fullBtn.type = 'button';
    fullBtn.className = 'gm-inline-note-full-btn';
    fullBtn.textContent = '↗';
    fullBtn.title = 'Open in full modal editor (images, portrait, map insert, full toolbar)';
    fullBtn.setAttribute('aria-label', 'Open in full editor');

    const statusBadge = document.createElement('span');
    statusBadge.className = 'gm-settings-save-badge gm-note-save-badge';
    statusBadge.dataset.state = 'saved';
    statusBadge.textContent = 'Saved';
    inlineNoteEditorState.statusEl = statusBadge;

    bar.append(doneBtn, linkBtn, fullBtn, statusBadge);

    const pickerHost = document.createElement('div');
    pickerHost.className = 'gm-inline-link-picker-host';

    const editorHost = document.createElement('div');
    editorHost.className = 'gm-inline-note-frame';

    const ta = document.createElement('textarea');
    ta.className = 'sidebar-md-textarea';
    ta.value = String(activeDoc?.markdown || '');
    editorHost.appendChild(ta);
    inlineNoteEditorState.fallbackTextarea = ta;

    wrap.append(bar, pickerHost, editorHost);

    const readMarkdown = () => {
      const ed = inlineNoteEditorState.editor;
      if (!ed) return inlineNoteEditorState.fallbackTextarea?.value ?? '';
      if (typeof ed.value === 'function') return ed.value();
      if (typeof ed.getValue === 'function') return ed.getValue();
      if (ed.codemirror && typeof ed.codemirror.getValue === 'function') return ed.codemirror.getValue();
      return inlineNoteEditorState.fallbackTextarea?.value ?? '';
    };

    const runSave = async ({ flush = false } = {}) => {
      const dataStatus = window.GM.data?.getStatus?.() || {};
      if (!dataStatus.connected || dataStatus.readOnly) {
        updateInlineNoteBadge('local', dataStatus.readOnly ? 'Read-only' : 'Not connected');
        return;
      }
      if (inlineNoteEditorState.saveInFlight) {
        inlineNoteEditorState.saveQueued = true;
        return;
      }
      inlineNoteEditorState.saveInFlight = true;
      updateInlineNoteBadge('pending', 'Saving…', 'Saving note to data folder…');
      try {
        const markdown = readMarkdown();
        window.GM.sidebarData?.importMarkdownFromText?.('current', markdown, 'entity', { silent: true });
        const saved = await window.GM.sidebarData?.saveActiveDocument?.();
        if (saved === false) throw new Error('Save failed.');
        inlineNoteEditorState.dirty = false;
        if (activeDoc?.path) setWorkspaceDocumentDirty(activeDoc.path, false);
        updateInlineNoteBadge('saved', 'Saved', 'All changes saved to disk.');
      } catch (err) {
        const isConflict = err?.code === 'DOCUMENT_CONFLICT';
        updateInlineNoteBadge(
          'error',
          isConflict ? 'Conflict' : 'Save error',
          err?.message || 'Unable to save note.'
        );
        if (isConflict && !flush) {
          window.GM.ui?.showToast?.('Autosave paused: this note changed elsewhere.');
        }
      } finally {
        inlineNoteEditorState.saveInFlight = false;
        if (inlineNoteEditorState.saveQueued && !inlineNoteEditorState.autosaveTimer) {
          inlineNoteEditorState.saveQueued = false;
          runSave();
        }
      }
    };
    inlineNoteEditorState.saveFn = runSave;

    const markDirtyAndSchedule = () => {
      inlineNoteEditorState.dirty = true;
      if (activeDoc?.path) setWorkspaceDocumentDirty(activeDoc.path, true);
      updateInlineNoteBadge('pending', 'Unsaved', 'Waiting to autosave…');
      if (inlineNoteEditorState.autosaveTimer) {
        window.clearTimeout(inlineNoteEditorState.autosaveTimer);
      }
      inlineNoteEditorState.autosaveTimer = window.setTimeout(() => {
        inlineNoteEditorState.autosaveTimer = 0;
        runSave();
      }, INLINE_NOTE_AUTOSAVE_MS);
    };

    doneBtn.addEventListener('click', () => {
      flushAndCloseInlineNoteEditor().catch(() => {});
    });

    fullBtn.addEventListener('click', async () => {
      await flushAndCloseInlineNoteEditor({ skipRender: true });
      renderCurrentPanel(true);
      openSidebarMarkdownEditor('current', { forceModal: true });
    });

    const openPicker = (replaceTrigger = false) => {
      const cm = inlineNoteEditorState.editor?.codemirror || inlineNoteEditorState.editor;
      openInlineLinkPicker({
        hostEl: pickerHost,
        cm: cm && typeof cm.replaceRange === 'function' ? cm : null,
        textarea: inlineNoteEditorState.fallbackTextarea,
        replaceTrigger,
      });
    };

    linkBtn.addEventListener('mousedown', (event) => {
      event.preventDefault();
      openPicker(false);
    });

    const checkTriggerForLinkPicker = (cm) => {
      if (inlineNoteEditorState.pickerClose) return;
      const doc = cm?.getDoc?.();
      const cursor = doc?.getCursor?.();
      if (!doc || !cursor) return;
      const line = doc.getLine(cursor.line) || '';
      const before = line.slice(0, cursor.ch);
      if (before.endsWith('[[')) {
        openPicker(true);
      }
    };

    window.setTimeout(() => {
      if (!editorHost.isConnected) return;
      try {
        if (window.EasyMDE) {
          const ed = new window.EasyMDE({
            element: ta,
            autofocus: true,
            spellChecker: false,
            status: false,
            forceSync: true,
            autoDownloadFontAwesome: false,
            initialValue: String(activeDoc?.markdown || ''),
            toolbar: [
              'bold',
              'italic',
              'heading',
              '|',
              'unordered-list',
              'ordered-list',
              {
                name: 'checkbox-list',
                action: (editor) => insertTaskListItem(editor),
                className: 'easy-checkbox-toolbar',
                title: 'Insert task list item',
              },
              '|',
              'quote',
              'link',
              'code',
            ],
          });
          inlineNoteEditorState.editor = ed;
          ta.style.display = 'none';
          const easyToolbar = editorHost.querySelector('.editor-toolbar');
          if (easyToolbar) {
            const sep = document.createElement('i');
            sep.className = 'separator';
            sep.textContent = '|';
            const endSep = document.createElement('i');
            endSep.className = 'separator';
            endSep.textContent = '|';
            easyToolbar.prepend(doneBtn, linkBtn, sep);
            easyToolbar.append(endSep, fullBtn, statusBadge);
            bar.hidden = true;
          }
          const cm = ed.codemirror;
          cm?.getWrapperElement()?.classList.add('sidebar-md-codemirror');
          cm?.on('change', (_inst, changeObj) => {
            markDirtyAndSchedule();
            if (changeObj?.origin === '+input') checkTriggerForLinkPicker(cm);
          });
          if (cm?.setOption) {
            const existingKeys = cm.getOption('extraKeys') || {};
            const hasContinueCmd = Boolean(window.CodeMirror?.commands?.newlineAndIndentContinueMarkdownList);
            cm.setOption('extraKeys', {
              ...existingKeys,
              ...(hasContinueCmd ? { Enter: 'newlineAndIndentContinueMarkdownList' } : {}),
              'Ctrl-S': () => {
                if (inlineNoteEditorState.autosaveTimer) {
                  window.clearTimeout(inlineNoteEditorState.autosaveTimer);
                  inlineNoteEditorState.autosaveTimer = 0;
                }
                runSave({ flush: true });
              },
              'Cmd-S': () => {
                if (inlineNoteEditorState.autosaveTimer) {
                  window.clearTimeout(inlineNoteEditorState.autosaveTimer);
                  inlineNoteEditorState.autosaveTimer = 0;
                }
                runSave({ flush: true });
              },
              Esc: () => {
                if (inlineNoteEditorState.pickerClose) {
                  inlineNoteEditorState.pickerClose();
                  return;
                }
                flushAndCloseInlineNoteEditor().catch(() => {});
              },
            });
          }
          window.setTimeout(() => {
            try {
              cm?.refresh?.();
              const pos = inlineNoteEditorState.openPosition;
              inlineNoteEditorState.openPosition = null;
              if (cm && pos) {
                const lines = String(activeDoc?.markdown || '').split('\n');
                const line = Math.max(0, Math.min(lines.length - 1, Number(pos.line) || 0));
                cm.setCursor({ line, ch: 0 });
                const scroller = cm.getScrollerElement?.();
                const scrollInfo = cm.getScrollInfo?.();
                const maxScroll = Math.max(
                  0,
                  Number(scroller?.scrollHeight || 0) - Number(scroller?.clientHeight || 0),
                  Number(scrollInfo?.height || 0) - Number(scrollInfo?.clientHeight || 0),
                );
                const lineTop = pos.anchored && typeof cm.heightAtLine === 'function'
                  ? cm.heightAtLine(line, 'local')
                  : maxScroll * (Number(pos.progress) || 0);
                const targetScrollTop = pos.progress >= 0.98
                  ? maxScroll
                  : Math.max(0, Math.min(maxScroll, lineTop - 48));
                cm.scrollTo(0, targetScrollTop);
                if (scroller) scroller.scrollTop = targetScrollTop;
              }
              cm?.focus?.();
            } catch {}
          }, 0);
        } else {
          ta.style.display = 'block';
          const pos = inlineNoteEditorState.openPosition;
          inlineNoteEditorState.openPosition = null;
          if (pos) {
            const lines = String(activeDoc?.markdown || '').split('\n');
            const line = Math.max(0, Math.min(lines.length - 1, Number(pos.line) || 0));
            const offset = lines.slice(0, line).reduce((total, value) => total + value.length + 1, 0);
            ta.setSelectionRange(offset, offset);
            const lineHeight = Number.parseFloat(getComputedStyle(ta).lineHeight) || 20;
            ta.scrollTop = pos.anchored
              ? Math.max(0, line * lineHeight - ta.clientHeight / 3)
              : Math.max(0, (ta.scrollHeight - ta.clientHeight) * (Number(pos.progress) || 0));
          }
          ta.addEventListener('input', () => {
            markDirtyAndSchedule();
            const pos = Number.isFinite(ta.selectionStart) ? ta.selectionStart : 0;
            if (ta.value.slice(Math.max(0, pos - 2), pos) === '[[') openPicker(true);
          });
        }
      } catch (err) {
        console.error('Inline note editor init failed', err);
        ta.style.display = 'block';
        ta.addEventListener('input', () => markDirtyAndSchedule());
      }
    }, 0);

    return wrap;
  }

  window.addEventListener('pagehide', () => {
    if (inlineNoteEditorState.dirty && typeof inlineNoteEditorState.saveFn === 'function') {
      inlineNoteEditorState.saveFn({ flush: true }).catch(() => {});
    }
  });

  async function openSidebarMarkdownEditor(kind, options = {}) {
    const forceModal = Boolean(options?.forceModal);
    const activeDoc = kind === 'current' ? (window.GM.sidebarData?.getActiveDocument?.() || null) : null;
    if (!forceModal && kind === 'current' && isSidebarNoteDocument(activeDoc)) {
      if (window.GM.data?.getStatus?.().readOnly) {
        window.GM.ui?.showToast?.('Server data is read-only. Download a copy and connect that folder to edit.');
        return;
      }
      if (inlineNoteEditorState.path === activeDoc.path) {
        await flushAndCloseInlineNoteEditor();
        return;
      }
      if (inlineNoteEditorState.path) {
        await flushAndCloseInlineNoteEditor({ skipRender: true });
      }
      const lanEditablePath = window.GM.data?.getStatus?.().mode === 'lan'
        && /^notes\//i.test(String(activeDoc?.path || '')) ? String(activeDoc.path) : '';
      if (lanEditablePath) {
        try { await window.GM.lan.acquireLock(lanEditablePath); }
        catch (error) { window.GM.ui?.showToast?.(error.message || 'This document is being edited by another user.'); return; }
      }
      inlineNoteEditorState.openPosition = captureCurrentDocumentEditorPosition(String(activeDoc?.markdown || ''));
      inlineNoteEditorState.path = String(activeDoc.path);
      inlineNoteEditorState.dirty = false;
      inlineNoteEditorState.lanEditablePath = lanEditablePath;
      inlineNoteEditorState.lockHeartbeat = lanEditablePath
        ? window.setInterval(() => window.GM.lan.acquireLock(lanEditablePath).catch(() => {}), 30000)
        : 0;
      renderCurrentPanel(true);
      return;
    }
    const editorOpenPosition = kind === 'current' ? captureCurrentDocumentEditorPosition(String(activeDoc?.markdown || '')) : null;
    if (window.GM.data?.getStatus?.().readOnly) {
      window.GM.ui?.showToast?.('Server data is read-only. Download a copy and connect that folder to edit.');
      return;
    }
    if (window.GM.data?.getStatus?.().mode === 'lan' && window.GM.lan.me?.role === 'player'
      && (kind !== 'current' || !/^(characters|notes)\//i.test(String(activeDoc?.path || '')))) {
      window.GM.ui?.showToast?.('Players can edit visible characters and notes only.');
      return;
    }
    const lanEditablePath = window.GM.data?.getStatus?.().mode === 'lan'
      && /^(characters|notes)\//i.test(String(activeDoc?.path || '')) ? String(activeDoc.path) : '';
    if (lanEditablePath) {
      try { await window.GM.lan.acquireLock(lanEditablePath); }
      catch (error) { window.GM.ui?.showToast?.(error.message || 'This document is being edited by another user.'); return; }
    }
    const lockHeartbeat = lanEditablePath ? window.setInterval(() => window.GM.lan.acquireLock(lanEditablePath).catch(() => {}), 30000) : 0;
    sidebarMarkdownEditorState.kind = kind;
    sidebarMarkdownEditorState.documentPath = String(activeDoc?.path || '');
    sidebarMarkdownEditorState.dirty = false;
    const label = kind === 'current' ? (activeDoc?.name || 'Current') : 'Rules';
    const dataStatusAtOpen = window.GM.data?.getStatus?.() || {};
    const readOnlyAtOpen = Boolean(dataStatusAtOpen.readOnly);
    const connectedAtOpen = Boolean(dataStatusAtOpen.connected);
    const initialMarkdown = kind === 'current' ? String(activeDoc?.markdown || '') : (window.GM.sidebarData?.getRulesMarkdown?.() || '');
    const activeSectionKind = kind === 'current'
      ? (String(activeDoc?.path || '').match(/^(characters|NPCs and Monsters|monsters|notes)\//i) ? 'entity' : 'current')
      : kind;

    const wrap = document.createElement('div');
    wrap.className = 'sidebar-md-editor';

    const actions = document.createElement('div');
    actions.className = 'sidebar-md-editor-actions';

    const saveBtn = document.createElement('button');
    saveBtn.type = 'button';
    saveBtn.className = 'primary';
    saveBtn.textContent = readOnlyAtOpen
      ? 'Save (read-only)'
      : (!connectedAtOpen ? 'Save (connect folder first)' : 'Save');
    saveBtn.disabled = !connectedAtOpen || readOnlyAtOpen;
    saveBtn.classList.toggle('is-disabled-state', saveBtn.disabled);

    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.textContent = 'Cancel';

    const linkNoteBtn = document.createElement('button');
    linkNoteBtn.type = 'button';
    linkNoteBtn.textContent = 'Link note';
    linkNoteBtn.title = 'Choose a note and insert a link that opens it';

    const isNoteDocument = kind === 'current'
      && (activeDoc?.type === 'note' || /^notes\//i.test(String(activeDoc?.path || '')));
    const insertMapBtn = isNoteDocument ? document.createElement('button') : null;
    if (insertMapBtn) {
      insertMapBtn.type = 'button';
      insertMapBtn.textContent = 'Insert map';
      insertMapBtn.title = 'Choose a saved map and insert a link at the cursor';
    }

    const importImageBtn = document.createElement('button');
    importImageBtn.type = 'button';
    importImageBtn.textContent = 'Insert image';
    importImageBtn.title = 'Copy an image into the data folder and insert it here';
    const imageFileInput = document.createElement('input');
    imageFileInput.type = 'file';
    imageFileInput.accept = 'image/*';
    imageFileInput.hidden = true;

    const isLanMode = window.GM.data?.getStatus?.().mode === 'lan';
    const isLanDocPath = isLanMode && kind === 'current' && /^(characters|notes|NPCs and Monsters|monsters)\/.+\.md$/i.test(String(activeDoc?.path || ''));
    const isOwnedLanNote = isLanMode && isNoteDocument && Boolean(window.GM.lan?.isNoteOwnedByMe?.(activeDoc?.path));
    let privacyToggleBtn = null;
    if (isOwnedLanNote) {
      privacyToggleBtn = document.createElement('button');
      privacyToggleBtn.type = 'button';
      privacyToggleBtn.className = 'sidebar-md-privacy-toggle';
      const syncPrivacyToggle = () => {
        const entry = window.GM.lan?.getNotePrivacy?.(activeDoc.path);
        const isPrivate = entry?.visibility === 'private';
        privacyToggleBtn.textContent = isPrivate ? '🔒 Private' : '👁 Visible to all';
        privacyToggleBtn.dataset.visibilityState = isPrivate ? 'private' : 'shared';
        privacyToggleBtn.title = isPrivate
          ? 'Hidden from other players and the GM. Click to make visible to everyone.'
          : 'Visible to other players and the GM. Click to make private (only you).';
      };
      syncPrivacyToggle();
      privacyToggleBtn.addEventListener('click', async () => {
        const entry = window.GM.lan?.getNotePrivacy?.(activeDoc.path);
        const nextVisibility = entry?.visibility === 'private' ? 'shared' : 'private';
        privacyToggleBtn.disabled = true;
        try {
          await window.GM.lan.setNoteVisibility(activeDoc.path, nextVisibility);
          syncPrivacyToggle();
          window.GM.ui?.showToast?.(
            nextVisibility === 'private'
              ? 'Note is now hidden from other players and the GM.'
              : 'Note is now visible to everyone.'
          );
        } catch (err) {
          showAppAlert(`Could not update note visibility: ${err?.message || err}`);
        } finally {
          privacyToggleBtn.disabled = false;
        }
      });
    }

    const statusEl = document.createElement('div');
    statusEl.className = 'sidebar-md-editor-status';
    statusEl.textContent = 'Saved';

    const quickLinkBtn = document.createElement('button');
    quickLinkBtn.type = 'button';
    quickLinkBtn.textContent = '[[ Link';
    quickLinkBtn.title = 'Insert a rulebook page jump, note, or clue link (or type [[)';

    actions.appendChild(saveBtn);
    if (privacyToggleBtn) actions.appendChild(privacyToggleBtn);
    else if (isLanDocPath) actions.appendChild(createDocumentVisibilityBadge(activeDoc.path));
    actions.appendChild(quickLinkBtn);
    actions.appendChild(linkNoteBtn);
    if (insertMapBtn) actions.appendChild(insertMapBtn);
    actions.appendChild(importImageBtn);
    actions.appendChild(cancelBtn);
    actions.appendChild(imageFileInput);

    actions.appendChild(statusEl);

    const saveHint = document.createElement('span');
    saveHint.className = 'sidebar-md-save-hint';
    saveHint.setAttribute('aria-live', 'polite');
    actions.appendChild(saveHint);

    const updateSaveButtonStateWithHint = () => {
      const status = window.GM.data?.getStatus?.() || {};
      saveBtn.disabled = !status.connected || !!status.readOnly;
      saveBtn.classList.toggle('is-disabled-state', saveBtn.disabled);
      if (!status.connected) {
        saveBtn.textContent = 'Save (connect folder first)';
        saveHint.textContent = 'Connect the data folder to save';
      } else if (status.readOnly) {
        saveBtn.textContent = 'Save (read-only)';
        saveHint.textContent = 'Read-only data';
      } else {
        saveBtn.textContent = 'Save';
        saveHint.textContent = '';
      }
    };

    const hint = document.createElement('p');
    hint.className = 'book-visibility-intro';
    hint.textContent = window.GM.data?.getStatus?.().readOnly
      ? 'Editing is disabled for read-only server data. Download a copy and connect that folder to edit.'
      : 'Edit the Markdown source for this sidebar file. Use headings, lists, tables, and wiki links for PDF navigation.';

    let portraitInput = null;
    let portraitField = null;
    let updatePortraitPreview = null;
    const docTypeLower = String(activeDoc?.type || '').toLowerCase();
    const supportsPortrait = kind === 'current' && (['character', 'monster', 'note'].includes(docTypeLower) || isNoteDocument);
    if (supportsPortrait) {
      const portraitIsNote = isNoteDocument && !['character', 'monster'].includes(docTypeLower);
      portraitField = document.createElement('div');
      portraitField.className = 'sidebar-md-portrait-field';

      const portraitLabel = document.createElement('label');
      portraitLabel.className = 'sidebar-md-portrait-label';
      portraitLabel.textContent = portraitIsNote ? 'Portrait' : 'Initiative portrait';

      const portraitRow = document.createElement('div');
      portraitRow.className = 'sidebar-md-portrait-row';

      const portraitThumb = document.createElement('div');
      portraitThumb.className = 'sidebar-md-portrait-thumb';
      portraitThumb.setAttribute('aria-hidden', 'true');
      const portraitThumbImg = document.createElement('img');
      portraitThumbImg.alt = '';
      portraitThumbImg.hidden = true;
      const portraitThumbEmpty = document.createElement('span');
      portraitThumbEmpty.textContent = 'No art';
      portraitThumb.append(portraitThumbImg, portraitThumbEmpty);

      portraitInput = document.createElement('input');
      portraitInput.type = 'text';
      portraitInput.className = 'sidebar-md-portrait-input';
      portraitInput.value = String(activeDoc?.portrait || '');
      portraitInput.placeholder = 'images/portrait.png';
      portraitInput.setAttribute('aria-label', portraitIsNote ? 'Portrait image path' : 'Initiative portrait image path');
      portraitInput.autocomplete = 'off';
      portraitLabel.appendChild(portraitInput);

      const portraitActions = document.createElement('div');
      portraitActions.className = 'sidebar-md-portrait-actions';
      const portraitChooseBtn = document.createElement('button');
      portraitChooseBtn.type = 'button';
      portraitChooseBtn.className = 'primary';
      portraitChooseBtn.textContent = 'Choose / Import…';
      portraitChooseBtn.title = 'Reuse an existing image or import new portrait art';
      const portraitClearBtn = document.createElement('button');
      portraitClearBtn.type = 'button';
      portraitClearBtn.textContent = 'Clear';
      portraitClearBtn.title = 'Remove portrait image path';
      portraitActions.append(portraitChooseBtn, portraitClearBtn);

      portraitRow.append(portraitThumb, portraitLabel, portraitActions);
      portraitField.appendChild(portraitRow);

      let previewSeq = 0;
      updatePortraitPreview = async (rawPath) => {
        const seq = ++previewSeq;
        const clean = String(rawPath || '').trim();
        portraitClearBtn.disabled = !clean;
        if (!clean || typeof window.GM.data?.resolveAssetUrl !== 'function') {
          portraitThumbImg.hidden = true;
          portraitThumbImg.removeAttribute('src');
          portraitThumbEmpty.hidden = false;
          return;
        }
        try {
          const url = await window.GM.data.resolveAssetUrl(clean);
          if (seq !== previewSeq) return;
          if (url) {
            portraitThumbImg.src = url;
            portraitThumbImg.hidden = false;
            portraitThumbEmpty.hidden = true;
          } else {
            portraitThumbImg.hidden = true;
            portraitThumbImg.removeAttribute('src');
            portraitThumbEmpty.hidden = false;
          }
        } catch {
          if (seq !== previewSeq) return;
          portraitThumbImg.hidden = true;
          portraitThumbImg.removeAttribute('src');
          portraitThumbEmpty.hidden = false;
        }
      };
      updatePortraitPreview(portraitInput.value);

      portraitClearBtn.addEventListener('click', () => {
        if (!portraitInput.value) return;
        portraitInput.value = '';
        updatePortraitPreview('');
        setDirty(true);
      });
      portraitChooseBtn.addEventListener('click', () => {
        openDataImageGalleryDialog({
          currentPath: portraitInput.value,
          suggestedBaseName: String(activeDoc?.name || activeDoc?.path?.split('/').pop()?.replace(/\.md$/i, '') || 'portrait'),
          onSelect: (selectedPath) => {
            portraitInput.value = selectedPath;
            updatePortraitPreview(selectedPath);
            setDirty(true);
          },
        });
      });
    }

    const frame = document.createElement('div');
    frame.className = 'sidebar-md-editor-frame';

    const notePicker = document.createElement('div');
    notePicker.className = 'sidebar-note-picker';
    notePicker.hidden = true;
    const notePickerLabel = document.createElement('label');
    notePickerLabel.textContent = 'Choose a note';
    const notePickerSelect = document.createElement('select');
    notePickerSelect.setAttribute('aria-label', 'Choose a note to link');
    const notePickerInsert = document.createElement('button');
    notePickerInsert.type = 'button';
    notePickerInsert.className = 'primary';
    notePickerInsert.textContent = 'Insert link';
    notePickerLabel.appendChild(notePickerSelect);
    const noteHeadingLabel = document.createElement('label');
    noteHeadingLabel.textContent = 'Open to section in linked note (optional)';
    const noteHeadingSelect = document.createElement('select');
    noteHeadingSelect.setAttribute('aria-label', 'Sub-heading to open to in the linked note');
    noteHeadingSelect.appendChild(new Option('Top of linked note', ''));
    noteHeadingLabel.appendChild(noteHeadingSelect);
    notePicker.append(notePickerLabel, noteHeadingLabel, notePickerInsert);

    const mapPicker = document.createElement('div');
    mapPicker.className = 'sidebar-note-picker sidebar-map-picker';
    mapPicker.hidden = true;
    const mapPickerLabel = document.createElement('label');
    mapPickerLabel.textContent = 'Choose a saved map';
    const mapPickerSelect = document.createElement('select');
    mapPickerSelect.setAttribute('aria-label', 'Choose a saved map to link');
    const mapPickerInsert = document.createElement('button');
    mapPickerInsert.type = 'button';
    mapPickerInsert.className = 'primary';
    mapPickerInsert.textContent = 'Insert link';
    mapPickerLabel.appendChild(mapPickerSelect);
    mapPicker.append(mapPickerLabel, mapPickerInsert);

    wrap.appendChild(actions);
    wrap.appendChild(notePicker);
    if (insertMapBtn) wrap.appendChild(mapPicker);
    const modalPickerHost = document.createElement('div');
    modalPickerHost.className = 'gm-inline-link-picker-host';

    const openModalLinkPicker = (replaceTrigger = false) => {
      const cm = sidebarMarkdownEditorState.editor?.codemirror || sidebarMarkdownEditorState.editor;
      openInlineLinkPicker({
        hostEl: modalPickerHost,
        cm: cm && typeof cm.replaceRange === 'function' ? cm : null,
        textarea: sidebarMarkdownEditorState.fallbackTextarea,
        replaceTrigger,
      });
    };

    quickLinkBtn.addEventListener('mousedown', (event) => {
      event.preventDefault();
      openModalLinkPicker(false);
    });

    wrap.appendChild(hint);
    if (portraitField) wrap.appendChild(portraitField);
    wrap.appendChild(modalPickerHost);
    wrap.appendChild(frame);

    const setDirty = (dirty) => {
      sidebarMarkdownEditorState.dirty = Boolean(dirty);
      if (kind === 'current' && activeDoc?.path) {
        setWorkspaceDocumentDirty(activeDoc.path, sidebarMarkdownEditorState.dirty);
      }
      statusEl.textContent = sidebarMarkdownEditorState.dirty ? 'Unsaved' : 'Saved';
      statusEl.classList.toggle('unsaved', sidebarMarkdownEditorState.dirty);
      statusEl.classList.remove('conflict');
      saveBtn.classList.toggle('is-dirty', sidebarMarkdownEditorState.dirty && !saveBtn.disabled);
    };

    const readMarkdown = () => {
      const editor = sidebarMarkdownEditorState.editor;
      if (!editor) return sidebarMarkdownEditorState.fallbackTextarea?.value ?? '';
      if (typeof editor.value === 'function') return editor.value();
      if (typeof editor.getValue === 'function') return editor.getValue();
      if (editor.codemirror && typeof editor.codemirror.getValue === 'function') return editor.codemirror.getValue();
      return sidebarMarkdownEditorState.fallbackTextarea?.value ?? '';
    };

    const insertEditorText = (text) => {
      const editor = sidebarMarkdownEditorState.editor;
      const cm = editor?.codemirror || editor;
      if (typeof cm?.replaceSelection === 'function') {
        cm.replaceSelection(text, 'end');
        cm.focus?.();
      } else {
        const textarea = sidebarMarkdownEditorState.fallbackTextarea;
        if (!textarea) return false;
        const start = Number.isFinite(textarea.selectionStart) ? textarea.selectionStart : textarea.value.length;
        const end = Number.isFinite(textarea.selectionEnd) ? textarea.selectionEnd : start;
        textarea.setRangeText(text, start, end, 'end');
        textarea.focus();
        textarea.dispatchEvent(new Event('input', { bubbles: true }));
      }
      setDirty(true);
      return true;
    };

    const saveMarkdown = async () => {
      const dataStatus = window.GM.data?.getStatus?.() || {};
      if (!dataStatus.connected) {
        statusEl.textContent = 'Not connected to a data folder';
        statusEl.classList.add('unsaved');
        return;
      }

      if (dataStatus.readOnly) {
        statusEl.textContent = 'Read-only server data';
        statusEl.classList.add('unsaved');
        return;
      }

      try {
        const markdown = readMarkdown();

        if (kind === 'current') {
          window.GM.sidebarData?.importMarkdownFromText?.('current', markdown, activeSectionKind);
          const saved = await window.GM.sidebarData?.saveActiveDocument?.(
            portraitInput ? { portrait: portraitInput.value } : undefined
          );
          if (saved === false) throw new Error('The document save function reported failure.');
          if (portraitInput) {
            sendToolsMessage({ type: 'gm-refresh-initiative-documents' });
          }
        } else {
          window.GM.sidebarData?.importMarkdownFromText?.(kind, markdown);
          const saved = await window.GM.sidebarData?.saveRulesDocument?.(markdown);
          if (saved === false) throw new Error('The Rules save function reported failure.');
        }

        setDirty(false);
        statusEl.textContent = 'Saved';
        statusEl.classList.remove('conflict');
        if (lanEditablePath) { await window.GM.lan.releaseLock(lanEditablePath); }
        window.GM.ui?.showToast?.(`Saved ${kind === 'current' ? (window.GM.sidebarData?.getActiveDocument?.()?.name || label) : label}`);
        window.GM.popup?.hide?.();
      } catch (err) {
        console.error('Sidebar document save failed', err);
        const isConflict = err?.code === 'DOCUMENT_CONFLICT';
        statusEl.textContent = isConflict ? `Conflict: ${err.message}` : `Save failed: ${err?.message || err}`;
        statusEl.classList.toggle('conflict', isConflict);
        statusEl.classList.add('unsaved');
        if (isConflict) window.GM.ui?.showToast?.('Save blocked: this document changed elsewhere. Your editor text is still open.');
      }
    };

    const handleEditorKeydown = (event) => {
      if (!window.GM.popup?.isOpen?.()) return;
      const key = String(event.key || '').toLowerCase();
      if ((event.ctrlKey || event.metaKey) && key === 's') {
        event.preventDefault();
        event.stopPropagation();
        saveMarkdown().catch((err) => showAppAlert(`Could not save document: ${err?.message || err}`));
        return;
      }
      if (key === 'escape') {
        event.preventDefault();
        event.stopPropagation();
        window.GM.popup?.hide?.();
      }
    };

    portraitInput?.addEventListener('input', () => {
      setDirty(true);
      updatePortraitPreview?.(portraitInput.value);
    });

    window.GM.popup?.show?.({
      title: connectedAtOpen
        ? (readOnlyAtOpen ? `View ${label} (read-only)` : `Edit ${label}`)
        : `View ${label} — connect data folder to edit`,
      content: wrap,
      className: 'sidebar-md-editor-popup',
      width: 960,
      rootClass: 'sidebar-md-editor-root',
      closeOnScroll: false,
      closeOnOutsidePointerDown: false,
      closeOnEscape: false,
      beforeClose: () => {
        if (!sidebarMarkdownEditorState.dirty) return true;
        return showAppConfirm({
          title: 'Discard changes?',
          message: 'Discard unsaved changes?',
          confirmLabel: 'Discard',
          danger: true,
        });
      },
      onClose: () => {
        if (lockHeartbeat) window.clearInterval(lockHeartbeat);
        if (lanEditablePath) window.GM.lan.releaseLock(lanEditablePath).catch(() => {});
        closeSidebarMarkdownEditor();
      },
    });

    const bindKeydown = () => {
      document.addEventListener('keydown', handleEditorKeydown, true);
      sidebarMarkdownEditorState.unbindKeydown = () => document.removeEventListener('keydown', handleEditorKeydown, true);
    };

    let editorPreviewObserver = null;

    const bindEditorPreviewImages = () => {
      const previews = Array.from(wrap.querySelectorAll?.('.editor-preview-side, .editor-preview') || []);
      previews.forEach((preview) => {
        const savedRoot = preview.querySelector?.('[data-gm-saved-render-preview="true"]') || preview;
        window.GM.sidebarData?.resolveSidebarImages?.(savedRoot).catch?.(() => {});
      });

      if (!editorPreviewObserver && previews.length) {
        editorPreviewObserver = new MutationObserver(() => {
          previews.forEach((preview) => {
            const savedRoot = preview.querySelector?.('[data-gm-saved-render-preview="true"]') || preview;
            window.GM.sidebarData?.resolveSidebarImages?.(savedRoot).catch?.(() => {});
          });
        });

        previews.forEach((preview) => {
          editorPreviewObserver.observe(preview, { childList: true, subtree: true });
        });
        sidebarMarkdownEditorState.editorPreviewObserver = editorPreviewObserver;
      }
    };




    const renderSavedPreviewPane = () => {
      const renderer = window.GM.renderSavedSidebarMarkdown;
      if (typeof renderer !== 'function') return;

      const previewRoots = Array.from(
        wrap.querySelectorAll?.('.editor-preview-side, .editor-preview') || []
      );
      if (!previewRoots.length) return;

      let markdown = '';
      try {
        markdown = readMarkdown();
      } catch {
        return;
      }

      previewRoots.forEach((root) => {
        if (!root.classList.contains('editor-preview-active') &&
            !root.closest('.editor-preview-active')) return;

        try {
          const rendered = renderer(markdown);
          root.innerHTML = `<div class="gm-saved-render-preview" data-gm-saved-render-preview="true">${rendered}</div>`;
          window.GM.sidebarData?.resolveSidebarImages?.(root).catch?.(() => {});
        } catch (err) {
          console.error('Saved Markdown preview renderer failed', err);
          root.textContent = `Preview failed: ${err?.message || err}`;
        }
      });
    };

    const editorReady = () => {
      const ta = document.createElement('textarea');
      ta.className = 'sidebar-md-textarea';
      ta.value = initialMarkdown;
      frame.appendChild(ta);
      sidebarMarkdownEditorState.fallbackTextarea = ta;

      try {
        if (window.EasyMDE) {
          sidebarMarkdownEditorState.editor = new window.EasyMDE({
            element: ta,
            autofocus: true,
            spellChecker: false,
            status: false,
            forceSync: true,
            autoDownloadFontAwesome: false,
            initialValue: initialMarkdown,
            toolbar: [
              'bold',
              'italic',
              'heading',
              '|',
              'quote',
              'unordered-list',
              'ordered-list',
              {
                name: 'checkbox-list',
                action: (editor) => insertTaskListItem(editor),
                className: 'easy-checkbox-toolbar',
                title: 'Insert task list item',
              },
              '|',
              'link',
              'image',
              {
                name: 'line-break',
                action: (editor) => {
                  const cm = editor.codemirror || editor;
                  const doc = cm.getDoc?.();
                  if (!doc) return;
                  const cursor = doc.getCursor();
                  // Use Markdown's backslash hard-break syntax instead of trailing
                  // spaces. This survives the app's source normalization and is
                  // reliably rendered as a line break by our local renderer.
                  doc.replaceRange('\\\n', cursor);
                  cm.focus?.();
                },
                className: 'easy-line-break-toolbar',
                title: 'Insert line break',
              },
              {
                name: 'horizontal-rule',
                action: (editor) => {
                  const cm = editor.codemirror || editor;
                  const doc = cm.getDoc?.();
                  if (!doc) return;
                  const cursor = doc.getCursor();
                  const line = doc.getLine(cursor.line);
                  const before = line.slice(0, cursor.ch).trimEnd();
                  const after = line.slice(cursor.ch).trimStart();
                  const insert = before && after
                    ? `${before}\n\n---\n\n${after}`
                    : before
                      ? `${before}\n\n---\n`
                      : after
                        ? `---\n\n${after}`
                        : `---\n`;
                  doc.replaceRange(insert, { line: cursor.line, ch: 0 }, { line: cursor.line, ch: line.length });
                  cm.focus?.();
                },
                className: 'easy-hr-toolbar',
                title: 'Insert horizontal rule',
              },
              'table',
              'code',
              'guide',
            ]          });

          ta.style.display = 'none';
          const easyToolbar = wrap.querySelector('.editor-toolbar');
          const lineBreakButton = easyToolbar?.querySelector('.easy-line-break-toolbar');
          const hrButton = easyToolbar?.querySelector('.easy-hr-toolbar');
          if (lineBreakButton) {
            lineBreakButton.textContent = '↵';
            lineBreakButton.setAttribute('aria-label', 'Insert line break');
          }
          if (hrButton) {
            hrButton.textContent = '―';
            hrButton.setAttribute('aria-label', 'Insert horizontal rule');
          }
          const cm = sidebarMarkdownEditorState.editor.codemirror;
          cm?.getWrapperElement()?.classList.add('sidebar-md-codemirror');
          cm?.on('change', (_inst, changeObj) => {
            setDirty(true);
            if (changeObj?.origin !== '+input' || inlineNoteEditorState.pickerClose) return;
            const doc = cm?.getDoc?.();
            const cursor = doc?.getCursor?.();
            if (!doc || !cursor) return;
            const before = (doc.getLine(cursor.line) || '').slice(0, cursor.ch);
            if (before.endsWith('[[')) openModalLinkPicker(true);
          });
          if (cm?.setOption) {
            // Merge with existing extraKeys so EasyMDE's default Enter binding
            // (newlineAndIndentContinueMarkdownList) is preserved instead of overwritten.
            const existingKeys = cm.getOption('extraKeys') || {};
            const hasContinueCmd = Boolean(window.CodeMirror?.commands?.newlineAndIndentContinueMarkdownList);
            cm.setOption('extraKeys', {
              ...existingKeys,
              ...(hasContinueCmd ? { Enter: 'newlineAndIndentContinueMarkdownList' } : {}),
              'Ctrl-S': () => saveMarkdown().catch((err) => showAppAlert(`Could not save document: ${err?.message || err}`)),
              'Cmd-S': () => saveMarkdown().catch((err) => showAppAlert(`Could not save document: ${err?.message || err}`)),
              Esc: () => window.GM.popup?.hide?.(),
            });
          }
          sidebarMarkdownEditorState.editor.codemirror?.focus?.();
          window.setTimeout(() => {
            try {
              sidebarMarkdownEditorState.editor.codemirror?.refresh?.();
            } catch {
              // ignore
            }
          }, 0);
          bindKeydown();
        } else if (window.CodeMirror) {
          sidebarMarkdownEditorState.editor = window.CodeMirror.fromTextArea(ta, {
            autofocus: true,
            lineNumbers: true,
            lineWrapping: true,
            mode: 'markdown',
            tabSize: 2,
            indentUnit: 2,
            viewportMargin: Infinity,
          });

          ta.style.display = 'none';
          const cm = sidebarMarkdownEditorState.editor;
          cm.getWrapperElement()?.classList.add('sidebar-md-codemirror');
          cm.on('change', () => setDirty(true));
          // Preserve existing CodeMirror extraKeys and enable Markdown list continuation on Enter.
          const existingKeys = cm.getOption('extraKeys') || {};
          const hasContinueCmd = Boolean(window.CodeMirror?.commands?.newlineAndIndentContinueMarkdownList);
          cm.setOption('extraKeys', {
            ...existingKeys,
            ...(hasContinueCmd ? { Enter: 'newlineAndIndentContinueMarkdownList' } : {}),
            'Ctrl-S': () => saveMarkdown().catch((err) => showAppAlert(`Could not save document: ${err?.message || err}`)),
            'Cmd-S': () => saveMarkdown().catch((err) => showAppAlert(`Could not save document: ${err?.message || err}`)),
            Esc: () => window.GM.popup?.hide?.(),
          });

          window.setTimeout(() => {
            try {
              cm.refresh?.();
            } catch {
              // ignore
            }
          }, 0);
          bindKeydown();
        } else {
          ta.style.display = 'block';
          ta.addEventListener('input', () => setDirty(true));
          bindKeydown();
        }
      } catch (error) {
        console.error('Failed to initialize Markdown editor', error);
        ta.style.display = 'block';
        ta.addEventListener('input', () => setDirty(true));
        bindKeydown();
      }

      const cm = sidebarMarkdownEditorState.editor?.codemirror || sidebarMarkdownEditorState.editor;
      if (cm?.refresh) {
        let initialPositionRestorePending = false;
        const restorePosition = () => {
          const line = Math.max(0, Math.min(Math.max(0, cm.lineCount?.() - 1 || 0), Number(editorOpenPosition?.line) || 0));
          const position = { line, ch: 0 };
          cm.setCursor?.(position);
          cm.focus?.();
          cm.scrollIntoView?.(position, 80);
          const scrollInfo = cm.getScrollInfo?.();
          const scroller = cm.getScrollerElement?.() || cm.getWrapperElement?.()?.querySelector?.('.CodeMirror-scroll');
          if ((scrollInfo || scroller) && typeof cm.scrollTo === 'function') {
            const maxScroll = Math.max(
              0,
              Number(scroller?.scrollHeight || 0) - Number(scroller?.clientHeight || 0),
              Number(scrollInfo?.height || 0) - Number(scrollInfo?.clientHeight || 0),
            );
            const lineTop = editorOpenPosition?.anchored && typeof cm.heightAtLine === 'function'
              ? cm.heightAtLine(line, 'local')
              : maxScroll * (Number(editorOpenPosition?.progress) || 0);
            const targetScrollTop = editorOpenPosition?.progress >= 0.98
              ? maxScroll
              : Math.max(0, Math.min(maxScroll, lineTop - 48));
            cm.scrollTo(0, targetScrollTop);
            if (scroller) scroller.scrollTop = targetScrollTop;
          }
        };
        const scheduleLayoutRefresh = (restore = false) => {
          if (restore) initialPositionRestorePending = true;
          if (sidebarMarkdownEditorState.editorLayoutFrame) {
            window.cancelAnimationFrame(sidebarMarkdownEditorState.editorLayoutFrame);
          }
          sidebarMarkdownEditorState.editorLayoutFrame = window.requestAnimationFrame(() => {
            sidebarMarkdownEditorState.editorLayoutFrame = 0;
            try { cm.refresh(); } catch {}
          if (initialPositionRestorePending) {
            initialPositionRestorePending = false;
            restorePosition();
            // The popup and CodeMirror can each finish sizing on a later frame
            // (notably on mobile). Reapply once after that layout settles.
            window.requestAnimationFrame(() => {
              const currentCm = sidebarMarkdownEditorState.editor?.codemirror || sidebarMarkdownEditorState.editor;
              if (currentCm !== cm) return;
              try { cm.refresh(); } catch {}
              restorePosition();
            });
            window.setTimeout(() => {
              const currentCm = sidebarMarkdownEditorState.editor?.codemirror || sidebarMarkdownEditorState.editor;
              if (currentCm !== cm) return;
              try { cm.refresh(); } catch {}
              restorePosition();
            }, 80);
          }
          });
        };
        const resizeHandler = () => scheduleLayoutRefresh(false);
        sidebarMarkdownEditorState.editorLayoutResizeHandler = resizeHandler;
        window.addEventListener('resize', resizeHandler, { passive: true });
        if (typeof ResizeObserver === 'function') {
          const observer = new ResizeObserver(resizeHandler);
          observer.observe(frame);
          const popupPanel = wrap.closest('.gm-popup');
          if (popupPanel) observer.observe(popupPanel);
          sidebarMarkdownEditorState.editorLayoutObserver = observer;
        }
        scheduleLayoutRefresh(true);
      } else if (sidebarMarkdownEditorState.fallbackTextarea && editorOpenPosition) {
        const textarea = sidebarMarkdownEditorState.fallbackTextarea;
        const lines = String(initialMarkdown || '').split('\n');
        const line = Math.max(0, Math.min(lines.length - 1, Number(editorOpenPosition.line) || 0));
        const offset = lines.slice(0, line).reduce((total, value) => total + value.length + 1, 0);
        textarea.setSelectionRange(offset, offset);
        const lineHeight = Number.parseFloat(getComputedStyle(textarea).lineHeight) || 20;
        textarea.scrollTop = editorOpenPosition.anchored
          ? Math.max(0, line * lineHeight - textarea.clientHeight / 3)
          : Math.max(0, (textarea.scrollHeight - textarea.clientHeight) * (Number(editorOpenPosition.progress) || 0));
        textarea.focus();
      }
      setDirty(false);
    };

    const updateSaveButtonState = () => {
      const status = window.GM.data?.getStatus?.() || {};
      saveBtn.disabled = !status.connected || !!status.readOnly;
      importImageBtn.disabled = !status.connected;
      importImageBtn.title = !status.connected
        ? 'Connect a data folder before choosing or importing images'
        : (status.readOnly
          ? 'Reuse an existing image from the gallery (new uploads require a writable local data folder)'
          : 'Reuse an existing image or import new art into the data folder');
      saveBtn.title = !status.connected
        ? 'Connect a data folder before saving'
        : (status.readOnly ? 'Server data is read-only' : 'Save changes');
      updateSaveButtonStateWithHint();
    };
    updateSaveButtonState();
    window.addEventListener('gm-data-connection-changed', updateSaveButtonState);
    requestAnimationFrame(() => {
      editorReady();
      window.setTimeout(bindEditorPreviewImages, 0);
      window.setTimeout(bindEditorPreviewImages, 150);
      window.setTimeout(bindEditorPreviewImages, 500);
    });

    saveBtn.addEventListener('click', saveMarkdown);
    cancelBtn.addEventListener('click', () => {
      if (lanEditablePath) window.GM.lan.releaseLock(lanEditablePath).catch(() => {});
      window.GM.popup?.hide?.();
    });
    const loadNoteHeadings = async (path) => {
      noteHeadingSelect.replaceChildren(new Option('Top of linked note', ''));
      if (!path || typeof window.GM.data?.readFile !== 'function') return;
      try {
        const raw = await window.GM.data.readFile(path);
        if (notePickerSelect.value !== path || typeof raw !== 'string') return;
        const body = raw.replace(/^---\s*\n[\s\S]*?\n---\s*\n?/, '');
        const headingLines = body.split(/\r?\n/);
        const seen = new Set();
        headingLines.forEach((line) => {
          const m = line.match(/^(#{1,6})\s+(.+?)\s*#*$/);
          if (!m) return;
          const level = m[1].length;
          const text = m[2].replace(/[*_`~]/g, '').replace(/\|/g, '—').trim();
          if (!text || seen.has(text.toLowerCase())) return;
          seen.add(text.toLowerCase());
          const opt = document.createElement('option');
          opt.value = text;
          opt.textContent = `${'  '.repeat(Math.max(0, level - 1))}${text}`;
          noteHeadingSelect.appendChild(opt);
        });
      } catch {}
    };
    notePickerSelect.addEventListener('change', () => {
      loadNoteHeadings(String(notePickerSelect.value || ''));
    });
    linkNoteBtn.addEventListener('click', async () => {
      notePicker.hidden = !notePicker.hidden;
      if (notePicker.hidden) return;
      notePickerSelect.replaceChildren();
      noteHeadingSelect.replaceChildren(new Option('Top of linked note', ''));
      const placeholder = document.createElement('option');
      placeholder.value = '';
      placeholder.textContent = 'Loading notes…';
      notePickerSelect.appendChild(placeholder);
      try {
        const documents = await window.GM.sidebarData?.listDocuments?.() || [];
        notePickerSelect.replaceChildren();
        documents.forEach((doc) => {
          const option = document.createElement('option');
          option.value = doc.path;
          option.textContent = `${doc.name || doc.path} (${doc.path})`;
          option.dataset.noteName = doc.name || doc.path.replace(/\.md$/i, '').split('/').pop();
          notePickerSelect.appendChild(option);
        });
        if (!documents.length) {
          const empty = document.createElement('option');
          empty.value = '';
          empty.textContent = 'No notes found in the connected data folder';
          notePickerSelect.appendChild(empty);
        } else {
          loadNoteHeadings(String(notePickerSelect.value || ''));
        }
      } catch (error) {
        notePickerSelect.replaceChildren();
        const failed = document.createElement('option');
        failed.value = '';
        failed.textContent = `Could not load notes: ${error?.message || error}`;
        notePickerSelect.appendChild(failed);
      }
    });
    notePickerInsert.addEventListener('click', () => {
      const option = notePickerSelect.selectedOptions?.[0];
      const path = String(option?.value || '');
      if (!path) return;
      const baseLabel = String(option.dataset.noteName || path).replace(/[\[\]\r\n]/g, ' ').replace(/\|/g, '—').trim();
      const heading = String(noteHeadingSelect.value || '').replace(/[\[\]#|\r\n]/g, ' ').trim();
      if (heading) {
        if (insertEditorText(`[[note:${path}#${heading}|${baseLabel} — ${heading}]]`)) notePicker.hidden = true;
      } else if (insertEditorText(`[[note:${path}|${baseLabel}]]`)) {
        notePicker.hidden = true;
      }
    });
    insertMapBtn?.addEventListener('click', async () => {
      mapPicker.hidden = !mapPicker.hidden;
      notePicker.hidden = true;
      if (mapPicker.hidden) return;
      mapPickerSelect.replaceChildren(new Option('Loading saved maps…', ''));
      mapPickerInsert.disabled = true;
      try {
        const paths = (await window.GM.data.listFiles()).map((path) => String(path).replace(/^data\//i, ''))
          .filter((path) => /^maps\/.+\.json$/i.test(path));
        const maps = [];
        for (const path of paths) {
          try {
            const raw = await window.GM.data.readFile(path);
            if (raw === null) continue;
            const saved = JSON.parse(raw);
            if (saved?.format !== 'gm-map-scene' || !saved.scene) continue;
            maps.push({ path, name: String(saved.name || path.split('/').pop().replace(/\.json$/i, '')) });
          } catch { /* Ignore files that are not valid saved map scenes. */ }
        }
        maps.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
        mapPickerSelect.replaceChildren();
        if (!maps.length) {
          mapPickerSelect.appendChild(new Option('No saved maps found in maps/', ''));
        } else {
          mapPickerSelect.appendChild(new Option('Select a saved map…', ''));
          maps.forEach((map) => {
            const option = new Option(`${map.name} (${map.path})`, map.path);
            option.dataset.mapName = map.name;
            mapPickerSelect.appendChild(option);
          });
        }
        mapPickerInsert.disabled = !maps.length;
      } catch (error) {
        mapPickerSelect.replaceChildren(new Option(`Could not load saved maps: ${error?.message || error}`, ''));
        mapPickerInsert.disabled = true;
      }
    });
    mapPickerInsert.addEventListener('click', () => {
      const option = mapPickerSelect.selectedOptions?.[0];
      const path = String(option?.value || '');
      if (!/^maps\/.+\.json$/i.test(path)) return;
      const mapName = String(option.dataset.mapName || path.split('/').pop().replace(/\.json$/i, ''))
        .replace(/[\[\]|\r\n]/g, ' ').trim();
      if (insertEditorText(`[[map:${path}|${mapName}]]`)) mapPicker.hidden = true;
    });
    importImageBtn.addEventListener('click', () => {
      openDataImageGalleryDialog({
        dialogTitle: 'Insert image',
        suggestedBaseName: String(activeDoc?.name || activeDoc?.path?.split('/').pop()?.replace(/\.md$/i, '') || 'image'),
        onSelectFormat: async (imagePath, format) => {
          const filename = String(imagePath || '').split('/').pop() || 'image';
          insertEditorText(await buildInsertedImageMarkup(imagePath, filename, { format }));
        },
      });
    });
    imageFileInput.addEventListener('change', async () => {
      const file = imageFileInput.files?.[0];
      if (!file) return;
      try {
        const imagePath = await window.GM.data.importImageFile(file);
        insertEditorText(await buildInsertedImageMarkup(imagePath, file.name));
        window.GM.ui?.showToast?.(`Added ${imagePath}`);
      } catch (error) {
        window.GM.ui?.showToast?.(`Image import failed: ${error?.message || error}`);
      } finally {
        imageFileInput.value = '';
      }
    });
  }
  async function refreshFromConnectedFolder() {
    const folder = await window.GM.data?.loadFolderContents?.();
    if (!folder) return;

    if (folder.rules) {
      window.GM.sidebarData?.importMarkdownFromText?.('rules', folder.rules);
    }

    if (window.GM.sidebarData?.loadActiveFromFolder) {
      // Reconnect should always land on the Current document, even when a
      // prior workspace state had a character document selected.
      await window.GM.sidebarData.loadActiveFromFolder(folder);
    } else if (folder.current) {
      window.GM.sidebarData?.importMarkdownFromText?.('current', folder.current);
    }

    await window.GM.referenceIndex?.loadIndexFile?.();
    window.GM.ui?.setSidebarTab?.('current');
    renderSidebar();
    buildTabs();
  }

  async function openDocumentBrowser(options = {}) {
    const wrap = document.createElement('div');
    wrap.className = 'gm-document-browser';
    const mode = options.mode || 'browse';
    const focusedMode = mode !== 'browse';
    const actionLabels = {
      create: `＋ Create ${options.type === 'character' ? 'Character' : options.type === 'monster' ? 'Monster/NPC' : 'Note'} here`,
      'move-file': 'Move to this folder',
      'import-character': 'Choose XML file…',
      'import-monster': 'Continue to importer',
      'capture-monster': 'Create Monster here',
    };
    const toolbar = focusedMode
      ? `<button type="button" data-doc-picker-action>${actionLabels[mode] || 'Choose'}</button><button type="button" data-doc-picker-cancel>Cancel</button>`
      : `<input type="search" data-doc-search placeholder="Search all documents..."><button type="button" data-doc-refresh>Refresh</button><button type="button" data-doc-import-character>＋ Import Character (XML)</button><button type="button" data-doc-import-monster>＋ Import Monster</button><button type="button" data-doc-import-selected-monster hidden>＋ Create selected stat block here</button>`;
    wrap.innerHTML = `
      <div class="gm-document-toolbar">
        ${toolbar}
      </div>
      <div class="gm-document-location" data-doc-location hidden></div>
      <p class="gm-document-picker-help" data-doc-picker-help hidden></p>
      <div data-doc-list class="gm-document-list"></div>
    `;
    const list = wrap.querySelector('[data-doc-list]');
    const search = wrap.querySelector('[data-doc-search]');
    const locationLabel = wrap.querySelector('[data-doc-location]');
    const pickerHelp = wrap.querySelector('[data-doc-picker-help]');
    const readonly = !!window.GM.data?.getStatus?.().readOnly;
    const allowFileDrag = window.matchMedia?.('(pointer:fine)').matches ?? true;
    const allowedRoot = String(options.allowedRoot || '').replace(/^\/+|\/+$/g, '');
    let currentFolderPath = String(options.initialFolder || allowedRoot).replace(/^\/+|\/+$/g, '');
    const expandedFolders = new Set();
    let renderGeneration = 0;
    if (currentFolderPath) {
      let ancestor = '';
      currentFolderPath.split('/').filter(Boolean).forEach((part) => {
        ancestor = ancestor ? `${ancestor}/${part}` : part;
        expandedFolders.add(ancestor);
      });
    }
    const pendingMonsterSelection = options.pendingMonsterSelection || null;
    const typeFolders = { note: 'notes', character: 'characters', monster: 'NPCs and Monsters' };
    const pluralTypeLabels = { note: 'Notes', character: 'Characters', monster: 'NPCs and Monsters' };
    ['note', 'character', 'monster'].forEach((type) => {
      const button = wrap.querySelector(`[data-doc-new-${type}]`);
      if (button) button.disabled = readonly;
    });
    const importCharacterButton = wrap.querySelector('[data-doc-import-character]');
    const importMonsterButton = wrap.querySelector('[data-doc-import-monster]');
    if (importCharacterButton) importCharacterButton.disabled = false;
    if (importMonsterButton) importMonsterButton.disabled = readonly;
    const selectedMonsterButton = wrap.querySelector('[data-doc-import-selected-monster]');
    if (selectedMonsterButton) selectedMonsterButton.hidden = !pendingMonsterSelection;

    const isHiddenDirectory = (path) => /^(?:data\/)?(?:templates|images|maps|audio|system|clues)(?:\/|$)/i.test(path);
    const isVisibleMarkdown = (path) => /\.md$/i.test(path) && !/^rules\.md$/i.test(path) && !isHiddenDirectory(path);
    const getCreateSubfolder = (type, folderPath = currentFolderPath) => {
      const root = typeFolders[type];
      if (!root) return '';
      if (folderPath === '') return '';
      if (folderPath === root) return '';
      return folderPath.startsWith(`${root}/`) ? folderPath.slice(root.length + 1) : null;
    };
    const getDestinationLabel = (type, folderPath = currentFolderPath) => {
      const root = typeFolders[type];
      const subfolder = getCreateSubfolder(type, folderPath);
      return subfolder === null ? `select a folder under ${root}/` : `${root}${subfolder ? `/${subfolder}` : ''}/`;
    };
    const expandPath = (path) => {
      let ancestor = '';
      String(path || '').split('/').filter(Boolean).forEach((part) => {
        ancestor = ancestor ? `${ancestor}/${part}` : part;
        expandedFolders.add(ancestor);
      });
    };
    const parentFolder = (path) => String(path || '').split('/').slice(0, -1).join('/');

    function renderFolderStatus() {
      locationLabel.hidden = mode === 'browse';
      locationLabel.textContent = currentFolderPath ? `Selected folder: ${currentFolderPath}` : 'Choose a folder below.';
      if (mode === 'browse') {
        const createTargets = Object.entries(typeFolders).map(([type]) => {
          const target = getDestinationLabel(type);
          return `${pluralTypeLabels[type]}: ${target}`;
        });
        locationLabel.title = `New documents: ${createTargets.join(' · ')}`;
        if (importCharacterButton) importCharacterButton.title = `Import XML into ${getDestinationLabel('character')}`;
        if (importMonsterButton) importMonsterButton.title = `Import a monster into ${getDestinationLabel('monster')}`;
      } else if (mode === 'move-file') {
        pickerHelp.hidden = false;
        pickerHelp.textContent = `Choose where to move ${options.sourcePath?.split('/').pop() || 'this file'}. Destination: ${currentFolderPath || 'select a folder below'}.`;
      }
    }

    async function openDocument(path) {
      try {
        await window.GM.sidebarData.openDocument(path);
        window.GM.popup?.hide?.();
        setSidebarTab('current');
        if (isMobileSidebarViewport()) setMobileSidebarOpen(true);
      } catch (err) {
        showAppAlert(`Could not open document: ${err?.message || err}`);
      }
    }

    function renderSearchResults(docs, query) {
      const filtered = docs.filter((doc) => `${doc.name} ${doc.type} ${doc.path}`.toLowerCase().includes(query));
      if (!filtered.length) {
        list.textContent = 'No matching documents.';
        return;
      }
      const groups = new Map();
      filtered.forEach((doc) => {
        if (!groups.has(doc.type)) groups.set(doc.type, []);
        groups.get(doc.type).push(doc);
      });
      groups.forEach((items, type) => {
        const group = document.createElement('section');
        group.className = 'gm-document-group';
        const heading = document.createElement('h3');
        heading.textContent = pluralTypeLabels[type] || `${type}s`;
        group.appendChild(heading);
        items.forEach((doc) => {
          const row = document.createElement('div');
          row.className = 'gm-document-row';
          const open = document.createElement('button');
          open.type = 'button';
          open.textContent = doc.name;
          open.className = 'gm-document-open';
          open.title = doc.name;
          open.addEventListener('click', () => openDocument(doc.path));
          const path = document.createElement('small');
          path.textContent = doc.path;
          row.append(open, createDocumentVisibilityBadge(doc.path), path);
          group.appendChild(row);
        });
        list.appendChild(group);
      });
    }

    async function performDocumentMove(sourcePath, destinationFolder) {
      const fileName = sourcePath.split('/').pop();
      const destinationPath = destinationFolder ? `${destinationFolder}/${fileName}` : fileName;
      if (destinationPath === sourcePath) return { unchanged: true, destinationPath };
      const activePath = window.GM.sidebarData?.getActiveDocument?.()?.path || '';
      if (dirtyWorkspaceDocumentPaths.has(sourcePath)) {
        if (activePath !== sourcePath) throw new Error('Open and save this document before moving it.');
        await window.GM.sidebarData.saveActiveDocument();
        setWorkspaceDocumentDirty(sourcePath, false);
      }
      const moveResult = await window.GM.data.moveDocumentFile(sourcePath, destinationPath);
      await window.GM.sidebarData?.moveDocumentPath?.(sourcePath, destinationPath);
      if (moveResult?.linkUpdateError) {
        showAppAlert(`The document was moved, but some note links could not be updated: ${moveResult.linkUpdateError}`);
      } else {
        window.GM.ui?.showToast?.(moveResult?.updatedReferences
          ? `Moved document and updated ${moveResult.updatedReferences} note link${moveResult.updatedReferences === 1 ? '' : 's'}.`
          : `Moved ${fileName}.`);
      }
      return { destinationPath, moveResult };
    }

    async function dropDocumentIntoFolder(sourcePath, folderPath, targetRow) {
      targetRow.classList.remove('is-drop-target');
      if (!sourcePath) return;
      try {
        const result = await performDocumentMove(sourcePath, folderPath);
        if (!result.unchanged) await renderDocuments();
      } catch (err) {
        showAppAlert(`Could not move file: ${err?.message || err}`);
      }
    }

    async function appendFolderContents(folderPath, depth = 0, generation = renderGeneration) {
      const entries = await window.GM.data?.listDirectoryEntries?.(folderPath) || [];
      if (generation !== renderGeneration) return;
      const visible = entries.filter((entry) => entry.kind === 'directory'
        ? !isHiddenDirectory(entry.path)
        : isVisibleMarkdown(entry.path));
      for (const entry of visible) {
        if (generation !== renderGeneration) return;
        const row = document.createElement('div');
        row.className = `gm-document-row ${entry.kind === 'directory' ? 'gm-document-folder-row' : 'gm-document-file-row'}`;
        // Folder labels sit after a 22px disclosure control and an 8px flex gap.
        // Offset document rows by the same amount so their labels line up with
        // folder labels at the same tree depth.
        row.style.paddingLeft = `${6 + depth * 20 + (entry.kind === 'file' ? 30 : 0)}px`;
        if (entry.kind === 'directory' && entry.path === currentFolderPath) row.classList.add('is-selected');
        if (entry.kind === 'directory') {
          const isExpanded = expandedFolders.has(entry.path);
          const disclosure = document.createElement('button');
          disclosure.type = 'button';
          disclosure.className = 'gm-document-disclosure';
          disclosure.textContent = isExpanded ? '▾' : '▸';
          disclosure.setAttribute('aria-label', `${isExpanded ? 'Collapse' : 'Expand'} ${entry.name}`);
          disclosure.addEventListener('click', () => {
            if (expandedFolders.has(entry.path)) expandedFolders.delete(entry.path);
            else expandedFolders.add(entry.path);
            renderDocuments();
          });
          const selectFolder = document.createElement('button');
          selectFolder.type = 'button';
          selectFolder.className = 'gm-document-open gm-document-folder-select';
          const categoryName = folderPath === ''
            ? ({ characters: 'Characters', 'NPCs and Monsters': 'NPCs and Monsters', monsters: 'NPCs and Monsters', notes: 'Notes' }[entry.name] || entry.name)
            : entry.name;
          selectFolder.textContent = `📁 ${categoryName}`;
          selectFolder.setAttribute('aria-label', `Select and expand folder ${entry.path}`);
          selectFolder.addEventListener('click', () => {
            currentFolderPath = entry.path;
            expandPath(entry.path);
            if (search) search.value = '';
            renderDocuments();
          });
          row.append(disclosure, selectFolder);
          if (mode === 'browse' && allowFileDrag) {
            row.addEventListener('dragover', (event) => {
              const draggedPath = list.dataset.draggedPath;
              if (!draggedPath || draggedPath === entry.path || parentFolder(draggedPath) === entry.path) return;
              event.preventDefault();
              if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
              row.classList.add('is-drop-target');
            });
            row.addEventListener('dragleave', (event) => {
              if (!row.contains(event.relatedTarget)) row.classList.remove('is-drop-target');
            });
            row.addEventListener('drop', (event) => {
              event.preventDefault();
              const draggedPath = event.dataTransfer?.getData('text/plain') || list.dataset.draggedPath;
              list.dataset.draggedPath = '';
              dropDocumentIntoFolder(draggedPath, entry.path, row);
            });
          }
          const isProtectedRoot = !entry.path.includes('/') && ['characters', 'npcs and monsters', 'monsters', 'notes', 'templates', 'images'].includes(entry.name.toLowerCase());
          if (mode === 'browse' && !isProtectedRoot) {
            const remove = document.createElement('button');
            remove.type = 'button';
            remove.className = 'gm-document-delete gm-document-icon-button';
            remove.innerHTML = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 5h9l-.6 8.2H4.1L3.5 5Zm2-2h5l.6 1.5H4.9L5.5 3Zm-.2 4v4.6m2.7-4.6v4.6m2.7-4.6v4.6" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round"/></svg>';
            remove.setAttribute('aria-label', 'Delete folder');
            remove.disabled = readonly;
            remove.title = 'Delete this folder and everything inside it';
            remove.addEventListener('click', () => deleteFolder(entry.path));
            row.appendChild(remove);
          }
          list.appendChild(row);
          if (isExpanded) await appendFolderContents(entry.path, depth + 1, generation);
          if (generation !== renderGeneration) return;
          continue;
        }

        const open = document.createElement('button');
        if (focusedMode) {
          const fileLabel = document.createElement('span');
          fileLabel.className = 'gm-document-file-label';
          fileLabel.textContent = `📄 ${entry.name.replace(/\.md$/i, '')}`;
          fileLabel.title = entry.name.replace(/\.md$/i, '');
          row.appendChild(fileLabel);
          list.appendChild(row);
          continue;
        }
        open.type = 'button';
        if (mode === 'browse' && allowFileDrag) {
          row.draggable = true;
          row.addEventListener('dragstart', (event) => {
            list.dataset.draggedPath = entry.path;
            row.classList.add('is-dragging');
            if (event.dataTransfer) {
              event.dataTransfer.effectAllowed = 'move';
              event.dataTransfer.setData('text/plain', entry.path);
            }
          });
          row.addEventListener('dragend', () => {
            row.classList.remove('is-dragging');
            list.dataset.draggedPath = '';
            list.querySelectorAll('.is-drop-target').forEach((target) => target.classList.remove('is-drop-target'));
          });
        }
        open.className = 'gm-document-open gm-document-file-open';
        open.textContent = `📄 ${entry.name.replace(/\.md$/i, '')}`;
        open.title = entry.name.replace(/\.md$/i, '');
        open.addEventListener('click', () => openDocument(entry.path));
        row.appendChild(open);
        if (/^(characters|notes|NPCs and Monsters|monsters)\/.+\.md$/i.test(entry.path)) {
          row.appendChild(createDocumentVisibilityBadge(entry.path));
        }

        const rename = document.createElement('button');
        rename.type = 'button';
        rename.className = 'gm-document-icon-button';
        rename.textContent = 'Aa';
        rename.title = 'Rename';
        rename.setAttribute('aria-label', 'Rename file');
        rename.disabled = readonly;
        rename.addEventListener('click', async () => {
          const currentName = entry.name.replace(/\.md$/i, '');
          const nextName = await showAppPrompt({ title: `Rename ${currentName}`, label: 'New name', value: currentName, confirmLabel: 'Rename' });
          if (!nextName?.trim() || nextName.trim() === currentName) return;
          try {
            await window.GM.sidebarData.openDocument(entry.path);
            await window.GM.sidebarData.renameActiveDocument(nextName.trim());
            await renderDocuments();
          } catch (err) { showAppAlert(`Could not rename document: ${err?.message || err}`); }
        });
        row.appendChild(rename);

        const duplicateType = entry.path.match(/^(notes|characters|NPCs and Monsters|monsters)\//i)?.[1]?.toLowerCase();
        if (duplicateType) {
          const duplicateLabel = { notes: 'note', characters: 'character', 'npcs and monsters': 'monster', monsters: 'monster' }[duplicateType];
          const duplicate = document.createElement('button');
          duplicate.type = 'button';
          duplicate.className = 'gm-document-icon-button';
          duplicate.innerHTML = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M5.5 2.5h7v9h-7zM3.5 4.5h-1v9h7v-1" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round" stroke-linecap="round"/></svg>';
          duplicate.title = `Duplicate ${duplicateLabel}`;
          duplicate.setAttribute('aria-label', `Duplicate ${duplicateLabel} ${entry.name.replace(/\.md$/i, '')}`);
          duplicate.disabled = readonly;
          duplicate.addEventListener('click', async () => {
            const currentName = entry.name.replace(/\.md$/i, '');
            const suggestedName = `${currentName} copy`;
            const requestedName = await showAppPrompt({ title: `Duplicate ${duplicateLabel}`, label: `Name for copy of ${currentName}`, value: suggestedName, confirmLabel: 'Duplicate' });
            if (!requestedName?.trim()) return;
            const safeName = requestedName.trim().replace(/\.md$/i, '').replace(/[\\/<>:"|?*\u0000-\u001f]/g, '-').replace(/[. ]+$/g, '').slice(0, 120);
            if (!safeName) { showAppAlert(`Enter a valid ${duplicateLabel} name.`); return; }
            const destinationPath = `${parentFolder(entry.path)}/${safeName}.md`;
            try {
              const activePath = window.GM.sidebarData?.getActiveDocument?.()?.path || '';
              if (dirtyWorkspaceDocumentPaths.has(entry.path)) {
                if (activePath !== entry.path) throw new Error('Open and save this document before duplicating it.');
                await window.GM.sidebarData.saveActiveDocument();
                setWorkspaceDocumentDirty(entry.path, false);
              }
              const contents = await window.GM.data.readFile(entry.path);
              if (contents === null) throw new Error('The original document could not be found. Refresh the list and try again.');
              if (await window.GM.data.readFile(destinationPath) !== null) throw new Error(`A document named “${safeName}” already exists in this folder.`);
              let duplicateContents = contents;
              const frontMatter = duplicateContents.match(/^---\r?\n[\s\S]*?\r?\n---/);
              if (frontMatter) {
                let originalDisplayName = '';
                const originalNameMatch = frontMatter[0].match(/^name:\s*(.*?)\s*$/im);
                if (originalNameMatch) originalDisplayName = originalNameMatch[1].replace(/^['"]|['"]$/g, '');
                let updatedFrontMatter = frontMatter[0];
                if (originalNameMatch) updatedFrontMatter = updatedFrontMatter.replace(/^name:\s*.*$/im, `name: ${JSON.stringify(safeName)}`);
                else updatedFrontMatter = updatedFrontMatter.replace(/\r?\n---$/, `\nname: ${JSON.stringify(safeName)}\n---`);
                duplicateContents = updatedFrontMatter + duplicateContents.slice(frontMatter[0].length);
                if (originalDisplayName) {
                  const heading = duplicateContents.match(/^(#\s+)(.+)$/m);
                  if (heading && heading[2].toLowerCase().startsWith(originalDisplayName.toLowerCase())) {
                    const suffix = heading[2].slice(originalDisplayName.length);
                    if (!suffix || /^[\s([:—-]/.test(suffix)) {
                      duplicateContents = duplicateContents.replace(heading[0], `${heading[1]}${safeName}${suffix}`);
                    }
                  }
                }
              } else {
                const heading = duplicateContents.match(/^(#\s+)(.+)$/m);
                if (heading && heading[2].trim().toLowerCase() === currentName.toLowerCase()) {
                  duplicateContents = duplicateContents.replace(heading[0], `${heading[1]}${safeName}`);
                }
              }
              await window.GM.data.writeFile(destinationPath, duplicateContents);
              await renderDocuments();
              window.GM.ui?.showToast?.(`Duplicated ${duplicateLabel} ${currentName} as ${safeName}.`);
            } catch (err) { showAppAlert(`Could not duplicate ${duplicateLabel}: ${err?.message || err}`); }
          });
          row.appendChild(duplicate);
        }

        const move = document.createElement('button');
        move.type = 'button';
        move.className = 'gm-document-icon-button';
        move.innerHTML = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 1.5v13M1.5 8h13M8 1.5 6.1 3.4M8 1.5l1.9 1.9M14.5 8l-1.9-1.9m1.9 1.9-1.9 1.9M8 14.5l-1.9-1.9M8 14.5l1.9-1.9M1.5 8l1.9-1.9M1.5 8l1.9 1.9" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
        move.title = 'Move to another folder';
        move.setAttribute('aria-label', 'Move to another folder');
        move.disabled = readonly;
        move.addEventListener('click', () => {
          openDocumentBrowser({
            mode: 'move-file',
            sourcePath: entry.path,
            initialFolder: parentFolder(entry.path),
            title: `Move ${entry.name.replace(/\.md$/i, '')}`,
          });
        });
        row.appendChild(move);

        const remove = document.createElement('button');
        remove.type = 'button';
        remove.className = 'gm-document-delete gm-document-icon-button';
        remove.innerHTML = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 5h9l-.6 8.2H4.1L3.5 5Zm2-2h5l.6 1.5H4.9L5.5 3Zm-.2 4v4.6m2.7-4.6v4.6m2.7-4.6v4.6" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round"/></svg>';
        remove.setAttribute('aria-label', 'Delete file');
        remove.disabled = readonly;
        remove.addEventListener('click', () => deleteFile(entry.path));
        row.appendChild(remove);
        list.appendChild(row);
      }
      const canCreateSubfolder = folderPath && (!allowedRoot || folderPath === allowedRoot || folderPath.startsWith(`${allowedRoot}/`));
      let createType = null;
      if (mode === 'browse') {
        createType = Object.keys(typeFolders).find((candidate) => {
          const root = typeFolders[candidate];
          return folderPath === root || folderPath.startsWith(`${root}/`);
        });
      }
      if (canCreateSubfolder || createType) {
        const row = document.createElement('div');
        row.className = 'gm-document-row gm-document-folder-actions-row';
        row.style.paddingLeft = `${6 + depth * 20}px`;
        if (canCreateSubfolder) {
          const button = document.createElement('button');
          button.type = 'button';
          button.className = 'gm-document-new-subfolder';
          button.textContent = '＋ New subfolder';
          button.disabled = readonly;
          button.addEventListener('click', () => createSubfolderIn(folderPath));
          row.appendChild(button);
        }
        if (createType) {
          const button = document.createElement('button');
          button.type = 'button';
          button.className = 'gm-document-create-in-folder';
          button.textContent = `＋ New ${createType === 'monster' ? 'Monster/NPC' : createType.charAt(0).toUpperCase() + createType.slice(1)}`;
          button.title = `Create in ${getDestinationLabel(createType, folderPath)}`;
          button.disabled = readonly;
          button.addEventListener('click', () => createInCurrentFolder(createType, folderPath));
          row.appendChild(button);
        }
        list.appendChild(row);
      }
    }

    async function closeOpenDocumentsUnder(path) {
      const matches = (documentPath) => documentPath === path || documentPath.startsWith(`${path}/`);
      const activePath = window.GM.sidebarData?.getActiveDocument?.()?.path || '';
      const openPaths = window.GM.sidebarData?.getWorkspaceDocuments?.() || [];
      const affected = openPaths.filter(matches).filter((documentPath) => documentPath !== activePath);
      if (activePath && matches(activePath)) affected.push(activePath);
      for (const documentPath of affected) await window.GM.sidebarData?.closeDocument?.(documentPath);
    }

    async function deleteFile(path) {
      const isOpen = (window.GM.sidebarData?.getWorkspaceDocuments?.() || []).includes(path);
      const warning = isOpen ? ' Any open tab will close and unsaved edits will be lost.' : '';
      if (!await showAppConfirm({ title: 'Delete file', message: `Delete ${path}? This cannot be undone.${warning}`, confirmLabel: 'Delete', danger: true })) return;
      try {
        await window.GM.data.removeFile(path);
        await closeOpenDocumentsUnder(path);
        if (dirtyWorkspaceDocumentPaths.has(path)) setWorkspaceDocumentDirty(path, false);
        await renderDocuments();
      } catch (err) { showAppAlert(`Could not delete file: ${err?.message || err}`); }
    }

    async function deleteFolder(path) {
      let allFiles;
      try { allFiles = await window.GM.data.listFiles(); }
      catch (err) { showAppAlert(`Could not inspect folder: ${err?.message || err}`); return; }
      const descendants = allFiles.filter((filePath) => filePath.startsWith(`${path}/`));
      const openPaths = window.GM.sidebarData?.getWorkspaceDocuments?.() || [];
      const openCount = openPaths.filter((documentPath) => documentPath.startsWith(`${path}/`)).length;
      const warning = openCount ? ` ${openCount} open document tab${openCount === 1 ? '' : 's'} will close; unsaved edits will be lost.` : '';
      if (!await showAppConfirm({ title: 'Delete folder', message: `Delete folder ${path} and everything inside it? This removes ${descendants.length} file${descendants.length === 1 ? '' : 's'} and cannot be undone.${warning}`, confirmLabel: 'Delete folder', danger: true })) return;
      try {
        await window.GM.data.removeDirectory(path);
        await closeOpenDocumentsUnder(path);
        dirtyWorkspaceDocumentPaths.forEach((documentPath) => {
          if (documentPath.startsWith(`${path}/`)) setWorkspaceDocumentDirty(documentPath, false);
        });
        if (currentFolderPath === path || currentFolderPath.startsWith(`${path}/`)) currentFolderPath = parentFolder(path);
        Array.from(expandedFolders).forEach((folder) => {
          if (folder === path || folder.startsWith(`${path}/`)) expandedFolders.delete(folder);
        });
        await renderDocuments();
      } catch (err) { showAppAlert(`Could not delete folder: ${err?.message || err}`); }
    }

    async function renderDocuments() {
      const generation = ++renderGeneration;
      list.textContent = 'Loading...';
      renderFolderStatus();
      try {
        const query = search?.value?.trim().toLowerCase() || '';
        list.replaceChildren();
        if (query) {
          const docs = await window.GM.sidebarData?.listDocuments?.() || [];
          if (generation !== renderGeneration) return;
          renderSearchResults(docs, query);
          return;
        }
        await appendFolderContents(allowedRoot, 0, generation);
        if (generation !== renderGeneration) return;
        if (!list.childElementCount) {
          list.textContent = focusedMode
            ? 'This folder is empty. Create a subfolder or continue here.'
            : currentFolderPath ? 'This folder is empty.' : 'No folders or documents found. Connect a data folder to browse, import, or create files.';
        }
      } catch (err) {
        if (generation !== renderGeneration) return;
        list.textContent = `Could not read the data folder: ${err?.message || err}`;
      }
    }

    async function createInCurrentFolder(type, folderPath = currentFolderPath) {
      const label = type === 'note' ? 'Note' : type === 'character' ? 'Character' : 'Monster or NPC';
      const root = typeFolders[type];
      const subfolder = getCreateSubfolder(type, folderPath);
      if (subfolder === null) {
        showAppAlert(`Select a folder under ${root}/ first.`);
        return;
      }
      const targetFolder = `${root}${subfolder ? `/${subfolder}` : ''}`;
      const isPlayerLanNote = type === 'note' && window.GM.data?.getStatus?.().mode === 'lan' && window.GM.lan?.me?.role !== 'gm';
      const promptSuffix = isPlayerLanNote ? ' — starts private, toggle visibility in editor' : '';
      const name = await showAppPrompt({ title: `New ${label}`, label: `Name (saved in ${targetFolder}/${promptSuffix})`, confirmLabel: 'Create' });
      if (!name?.trim()) return;
      try {
        const path = type === 'note'
          ? await window.GM.data.writeTextDocument('note', name.trim(), `# ${name.trim()}`, subfolder)
          : await createWorkspaceDocumentFile(type, name.trim(), subfolder);
        await window.GM.sidebarData.openDocument(path);
        window.GM.popup?.hide?.();
        setSidebarTab('current');
        if (isMobileSidebarViewport()) setMobileSidebarOpen(true);
        openSidebarMarkdownEditor('current');
      } catch (err) {
        showAppAlert(`Could not create ${label.toLowerCase()}: ${err?.message || err}`);
      }
    }

    async function createSubfolderIn(parentPath) {
      const name = await showAppPrompt({ title: 'New subfolder', label: `Folder name inside ${parentPath}`, confirmLabel: 'Create' });
      if (!name?.trim()) return;
      if (/[\\/]/.test(name.trim())) {
        showAppAlert('Enter one folder name at a time.');
        return;
      }
      const folderPath = `${parentPath}/${name.trim()}`;
      try {
        await window.GM.data.createDirectory(folderPath);
        currentFolderPath = folderPath;
        expandPath(folderPath);
        await renderDocuments();
      } catch (err) {
        showAppAlert(`Could not create folder: ${err?.message || err}`);
      }
    }

    async function moveFileToSelection() {
      const sourcePath = options.sourcePath;
      if (!sourcePath) return;
      try {
        const result = await performDocumentMove(sourcePath, currentFolderPath);
        if (result.unchanged) return;
        options.sourcePath = result.destinationPath;
        pickerHelp.textContent = `Choose where to move ${result.destinationPath.split('/').pop()}. Destination: ${currentFolderPath || 'select a folder below'}.`;
        await renderDocuments();
      } catch (err) {
        showAppAlert(`Could not move file: ${err?.message || err}`);
      }
    }

    if (mode === 'browse') {
      search.addEventListener('input', renderDocuments);
      wrap.querySelector('[data-doc-refresh]').addEventListener('click', renderDocuments);
      wrap.querySelector('[data-doc-import-character]').addEventListener('click', () => {
        const subfolder = getCreateSubfolder('character');
        if (subfolder === null) {
          showAppAlert('Select a folder under characters/ first.');
          return;
        }
        window.GM.popup?.hide?.();
        openFantasyGroundsCharacterImport(subfolder);
      });
      wrap.querySelector('[data-doc-import-monster]').addEventListener('click', () => {
        const subfolder = getCreateSubfolder('monster');
        if (subfolder === null) {
          showAppAlert('Select a folder under NPCs and Monsters/ first.');
          return;
        }
        window.GM.monsterImporter?.openImporter?.({ subfolder });
      });
      selectedMonsterButton?.addEventListener('click', async () => {
        if (!pendingMonsterSelection) return;
        try {
          const context = {
            ...(pendingMonsterSelection.context || {}),
            destinationSelected: true,
            subfolder: getCreateSubfolder('monster'),
          };
          if (context.subfolder === null) {
            showAppAlert('Select a folder under NPCs and Monsters/ first.');
            return;
          }
          const created = await window.GM.monsterImporter?.createFromSelection?.(pendingMonsterSelection.text, context);
          if (!created?.path) throw new Error('The monster could not be saved in the selected folder.');
          window.GM.popup?.hide?.();
          setSidebarTab('current');
          if (isMobileSidebarViewport()) setMobileSidebarOpen(true);
          openSidebarMarkdownEditor('current');
        } catch (err) {
          showAppAlert(`Could not create monster: ${err?.message || err}`);
        }
      });
    } else {
      wrap.querySelector('[data-doc-picker-cancel]').addEventListener('click', () => window.GM.popup?.hide?.());
      wrap.querySelector('[data-doc-picker-action]').addEventListener('click', async () => {
        if (mode === 'create') {
          await createInCurrentFolder(options.type || 'note');
          return;
        }
        if (mode === 'move-file') {
          await moveFileToSelection();
          return;
        }
        if (mode === 'import-character') {
          const subfolder = getCreateSubfolder('character');
          if (subfolder === null) {
            showAppAlert('Choose a folder inside Characters first.');
            return;
          }
          window.GM.popup?.hide?.();
          openFantasyGroundsCharacterImport(subfolder);
          return;
        }
        if (mode === 'import-monster') {
          const subfolder = getCreateSubfolder('monster');
          if (subfolder === null) {
            showAppAlert('Choose a folder inside NPCs and Monsters first.');
            return;
          }
          window.GM.monsterImporter?.openImporter?.({ subfolder });
          return;
        }
        if (mode === 'capture-monster' && pendingMonsterSelection) {
          const subfolder = getCreateSubfolder('monster');
          if (subfolder === null) {
            showAppAlert('Choose a folder inside NPCs and Monsters first.');
            return;
          }
          const context = { ...(pendingMonsterSelection.context || {}), destinationSelected: true, subfolder };
          const created = await window.GM.monsterImporter?.createFromSelection?.(pendingMonsterSelection.text, context);
          if (!created?.path) {
            showAppAlert('Could not create the monster in the selected folder.');
            return;
          }
          window.GM.popup?.hide?.();
          setSidebarTab('current');
          if (isMobileSidebarViewport()) setMobileSidebarOpen(true);
          openSidebarMarkdownEditor('current');
        }
      });
    }
    const title = options.title || (focusedMode ? 'Choose a Folder' : 'Data Documents');
    window.GM.popup?.show?.({ title, content:wrap, className:'gm-document-browser-popup', width:focusedMode ? 520 : 'min(560px, calc(100vw - 24px))', y:20, closeOnScroll:false, resizable:true, persistKey: focusedMode ? 'folder-picker' : 'data-documents' });
    if (mode === 'browse' && !readonly) {
      try { await window.GM.data?.refreshManifest?.(); }
      catch (err) { console.warn('Could not refresh the data manifest:', err); }
    }
    await renderDocuments();
    return wrap;
  }


  function normalizeBookFolderPath(value) {
    return String(value || '').replace(/\\/g, '/').split('/').map((part) => part.trim()).filter(Boolean).join('/');
  }

  function getBookFolderPaths(books = getBooks(), configured = window.BOOK_FOLDERS) {
    const paths = [];
    const known = new Set();
    const addPath = (value) => {
      const normalized = normalizeBookFolderPath(value);
      if (!normalized) return;
      const parts = normalized.split('/');
      for (let i = 1; i <= parts.length; i += 1) {
        const path = parts.slice(0, i).join('/');
        if (known.has(path)) continue;
        known.add(path);
        paths.push(path);
      }
    };
    (Array.isArray(configured) ? configured : []).forEach(addPath);
    Object.values(books || {}).forEach((book) => addPath(book?.folder));
    return paths;
  }

  function serializeBooksConfig(books, folders = window.BOOK_FOLDERS) {
    const folderPaths = getBookFolderPaths(books, folders);
    const ordered = Object.entries(books || {}).sort((a, b) => (Number(a[1]?.order) || 9999) - (Number(b[1]?.order) || 9999));
    const lines = [
      '// Generated by Game Master Rulebook Manager.',
      `window.BOOK_FOLDERS = ${JSON.stringify(folderPaths, null, 2)};`,
      'window.BOOKS = {',
    ];
    ordered.forEach(([key, book], idx) => {
      const pages = Array.isArray(book.pages) ? book.pages : [];
      lines.push(`  ${JSON.stringify(key)}: {`);
      lines.push(`    order: ${idx + 1},`);
      lines.push(`    title: ${JSON.stringify(String(book.title || key))},`);
      lines.push(`    folder: ${JSON.stringify(normalizeBookFolderPath(book.folder))},`);
      lines.push(`    file: ${JSON.stringify(String(book.file || ''))},`);
      lines.push(`    pageOffset: ${Number(book.pageOffset) || 0},`);
      lines.push(`    defaultPage: ${Number(book.defaultPage) || 1},`);
      lines.push(`    defaultScale: ${Number(book.defaultScale) || 1.25},`);
      lines.push(`    defaultVisible: ${book.defaultVisible !== false ? 'true' : 'false'},`);
      lines.push(`    preload: ${book.preload === true ? 'true' : 'false'},`);
      lines.push('    pages: [');
      pages.forEach((page, pidx) => lines.push(`      { label: ${JSON.stringify(String(page.label || ''))}, page: ${Number(page.page) || 1} }${pidx < pages.length - 1 ? ',' : ''}`));
      lines.push('    ]');
      lines.push(`  }${idx < ordered.length - 1 ? ',' : ''}`);
    });
    lines.push('};', '');
    return lines.join('\n');
  }

  function applyBookConfig(books, folders = window.BOOK_FOLDERS) {
    if (!books || typeof books !== 'object' || Array.isArray(books)) return false;
    window.BOOKS = books;
    window.BOOK_FOLDERS = getBookFolderPaths(books, folders);
    buildTabs();
    const active = getCurrentTab();
    if (active) {
      buildPageButtons(active);
      setViewerTitle(active, getDisplayPage(active));
    }
    return true;
  }

  async function loadSharedBookConfig(raw) {
    try {
      const sandbox = {};
      const fn = new Function('window', `${String(raw || '')}; return { books: window.BOOKS, folders: window.BOOK_FOLDERS };`);
      const config = fn(sandbox);
      return applyBookConfig(config?.books, config?.folders);
    } catch (err) {
      console.warn('Could not load shared book config:', err);
      return false;
    }
  }

  function openRulebookManager() {
    const managerBooks = JSON.parse(JSON.stringify(window.BOOKS || {}));
    let managerFolders = getBookFolderPaths(managerBooks, window.BOOK_FOLDERS);
    let managerOrder = Object.entries(managerBooks)
      .sort((a, b) => (Number(a[1]?.order) || 9999) - (Number(b[1]?.order) || 9999))
      .map(([key]) => key);
    let selectedFolder = '';
    let draggedKey = '';
    let draggedFolderPath = '';
    let saveQueue = Promise.resolve();

    const wrap = document.createElement('div');
    wrap.className = 'rulebook-manager';
    const intro = document.createElement('p');
    intro.className = 'book-visibility-intro';
    intro.textContent = 'Organize books into folders. Drop a book on All rulebooks to move it to the top level; drag folder handles or use Move folder up/down to reorder folders. Drag books to reorder them. PDF files can stay in the pdfs folder.';

    const toolbar = document.createElement('div');
    toolbar.className = 'rulebook-manager-toolbar';
    const newFolderButton = document.createElement('button');
    newFolderButton.type = 'button'; newFolderButton.textContent = 'New folder';
    const newSubfolderButton = document.createElement('button');
    newSubfolderButton.type = 'button'; newSubfolderButton.textContent = 'New subfolder';
    const renameFolderButton = document.createElement('button');
    renameFolderButton.type = 'button'; renameFolderButton.textContent = 'Rename folder';
    const deleteFolderButton = document.createElement('button');
    deleteFolderButton.type = 'button'; deleteFolderButton.textContent = 'Delete folder';
    const folderUpButton = document.createElement('button');
    folderUpButton.type = 'button'; folderUpButton.textContent = 'Move folder up';
    const folderDownButton = document.createElement('button');
    folderDownButton.type = 'button'; folderDownButton.textContent = 'Move folder down';
    toolbar.append(newFolderButton, newSubfolderButton, renameFolderButton, deleteFolderButton, folderUpButton, folderDownButton);

    const browser = document.createElement('div');
    browser.className = 'rulebook-manager-browser';
    const tree = document.createElement('nav');
    tree.className = 'rulebook-manager-tree';
    tree.setAttribute('aria-label', 'Rulebook folders');
    const contents = document.createElement('section');
    contents.className = 'rulebook-manager-content';
    const folderTitle = document.createElement('h3');
    folderTitle.className = 'rulebook-manager-folder-title';
    const list = document.createElement('div');
    list.className = 'rulebook-manager-list';
    contents.append(folderTitle, list);
    browser.append(tree, contents);

    const actions = document.createElement('div');
    actions.className = 'rulebook-manager-actions';
    const addBookButton = document.createElement('button');
    addBookButton.type = 'button'; addBookButton.textContent = 'Add book';
    const saveButton = document.createElement('button');
    saveButton.type = 'button'; saveButton.className = 'primary'; saveButton.textContent = 'Save config.js';
    const downloadButton = document.createElement('button');
    downloadButton.type = 'button'; downloadButton.textContent = 'Download config.js';
    actions.append(addBookButton, saveButton, downloadButton);
    const status = document.createElement('div');
    status.className = 'rulebook-manager-status';
    wrap.append(intro, toolbar, browser, actions, status);

    const getOrderedBooks = () => {
      const output = {};
      managerOrder.forEach((key, index) => {
        if (!managerBooks[key]) return;
        output[key] = { ...managerBooks[key], order: index + 1, folder: normalizeBookFolderPath(managerBooks[key].folder) };
      });
      return output;
    };

    const updateLiveConfig = () => applyBookConfig(getOrderedBooks(), managerFolders);
    const persistConfig = (message = 'Saved rulebook organization to config.js.') => {
      updateLiveConfig();
      const configText = serializeBooksConfig(getOrderedBooks(), managerFolders);
      const dataStatus = window.GM.data?.getStatus?.() || {};
      if (!dataStatus.connected || dataStatus.readOnly) {
        status.textContent = !dataStatus.connected
          ? 'Changes are active in this viewer. Connect a writable data folder or download config.js to keep them.'
          : 'Changes are active in this viewer. Server data is read-only; download config.js to keep them.';
        return Promise.resolve(false);
      }
      saveQueue = saveQueue.then(async () => {
        try {
          await window.GM.data.writeFile('config.js', configText);
          status.textContent = message;
          return true;
        } catch (err) {
          status.textContent = `Changes are active in this viewer, but config.js could not be saved: ${err?.message || err}`;
          return false;
        }
      });
      return saveQueue;
    };

    const folderOptions = (select, current) => {
      select.replaceChildren();
      const rootOption = document.createElement('option');
      rootOption.value = ''; rootOption.textContent = 'No folder (root)';
      select.appendChild(rootOption);
      managerFolders.forEach((path) => {
        const option = document.createElement('option');
        option.value = path; option.textContent = path.replace(/\//g, ' › ');
        select.appendChild(option);
      });
      select.value = current || '';
    };

    const moveBookToFolder = (key, folder) => {
      const book = managerBooks[key];
      if (!book) return;
      const next = normalizeBookFolderPath(folder);
      if (next && !managerFolders.includes(next)) managerFolders = getBookFolderPaths(managerBooks, [...managerFolders, next]);
      if (normalizeBookFolderPath(book.folder) === next) return;
      book.folder = next;
      managerOrder = managerOrder.filter((item) => item !== key);
      managerOrder.push(key);
      renderManager();
      persistConfig(`Moved ${book.title || key} to ${next || 'the root folder'}.`);
    };

    const getFolderParent = (path) => path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
    const reorderFolderBlock = (movingPath, targetPath, after = false) => {
      if (!movingPath || !targetPath || movingPath === targetPath || getFolderParent(movingPath) !== getFolderParent(targetPath)) return false;
      const movingBlock = managerFolders.filter((path) => path === movingPath || path.startsWith(`${movingPath}/`));
      if (!movingBlock.length) return false;
      const movingSet = new Set(movingBlock);
      const remaining = managerFolders.filter((path) => !movingSet.has(path));
      const targetBlock = remaining.filter((path) => path === targetPath || path.startsWith(`${targetPath}/`));
      const targetIndex = after
        ? remaining.indexOf(targetBlock[targetBlock.length - 1]) + 1
        : remaining.indexOf(targetPath);
      if (targetIndex < 0) return false;
      remaining.splice(targetIndex, 0, ...movingBlock);
      managerFolders = remaining;
      renderManager();
      persistConfig(`Moved folder ${movingPath} ${after ? 'after' : 'before'} ${targetPath}.`);
      return true;
    };
    const shiftSelectedFolder = (direction) => {
      if (!selectedFolder) return;
      const siblings = managerFolders.filter((path) => getFolderParent(path) === getFolderParent(selectedFolder));
      const index = siblings.indexOf(selectedFolder);
      const target = siblings[index + direction];
      if (target) reorderFolderBlock(selectedFolder, target, direction > 0);
    };

    const addFolder = async (parentPath = '') => {
      const parent = normalizeBookFolderPath(parentPath);
      const name = await showAppPrompt({ title: 'New folder', label: parent ? `New subfolder inside ${parent}` : 'Name of the new folder', confirmLabel: 'Create' });
      if (name === null) return;
      const cleanName = name.trim().replace(/[\\/]+/g, ' ').replace(/\s+/g, ' ');
      if (!cleanName) return;
      const path = normalizeBookFolderPath(parent ? `${parent}/${cleanName}` : cleanName);
      if (managerFolders.includes(path)) { status.textContent = 'That folder already exists.'; return; }
      managerFolders = getBookFolderPaths(managerBooks, [...managerFolders, path]);
      selectedFolder = path;
      renderManager();
      persistConfig(`Created folder ${path}.`);
    };

    const renderFolderTree = () => {
      tree.replaceChildren();
      const allButton = document.createElement('button');
      allButton.type = 'button'; allButton.className = 'rulebook-manager-folder';
      allButton.classList.toggle('is-selected', selectedFolder === '');
      allButton.textContent = `▦  All rulebooks (${managerOrder.length})`;
      allButton.title = 'Show all books. Drop a book here to move it to the top level.';
      allButton.addEventListener('click', () => { selectedFolder = ''; renderManager(); });
      allButton.addEventListener('dragover', (event) => {
        if (!draggedKey) return;
        event.preventDefault();
        allButton.classList.add('drag-over');
      });
      allButton.addEventListener('dragleave', () => allButton.classList.remove('drag-over'));
      allButton.addEventListener('drop', (event) => {
        if (!draggedKey) return;
        event.preventDefault();
        allButton.classList.remove('drag-over');
        const key = draggedKey;
        draggedKey = '';
        moveBookToFolder(key, '');
      });
      tree.appendChild(allButton);

      const childrenByParent = new Map();
      managerFolders.forEach((path) => {
        const parent = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
        if (!childrenByParent.has(parent)) childrenByParent.set(parent, []);
        childrenByParent.get(parent).push(path);
      });
      const renderChildren = (parent = '', depth = 0) => {
        (childrenByParent.get(parent) || []).forEach((path) => {
          const row = document.createElement('div');
          row.className = 'rulebook-manager-folder-row';
          row.style.setProperty('--folder-depth', String(depth));
          row.dataset.folderPath = path;
          const handle = document.createElement('button');
          handle.type = 'button';
          handle.className = 'rulebook-manager-folder-handle';
          handle.textContent = '⠿';
          handle.title = `Drag to reorder ${path}`;
          handle.setAttribute('aria-label', `Drag to reorder ${path}`);
          handle.draggable = true;
          handle.addEventListener('dragstart', (event) => {
            draggedFolderPath = path;
            draggedKey = '';
            if (event.dataTransfer) {
              event.dataTransfer.effectAllowed = 'move';
              event.dataTransfer.setData('text/plain', `folder:${path}`);
            }
          });
          handle.addEventListener('dragend', () => {
            draggedFolderPath = '';
            tree.querySelectorAll('.drag-over').forEach((el) => el.classList.remove('drag-over'));
          });
          const button = document.createElement('button');
          button.type = 'button'; button.className = 'rulebook-manager-folder';
          button.classList.toggle('is-selected', selectedFolder === path);
          const directCount = managerOrder.filter((key) => normalizeBookFolderPath(managerBooks[key]?.folder) === path).length;
          button.textContent = `📁  ${path.split('/').pop()} (${directCount})`;
          button.title = path;
          button.addEventListener('click', () => { selectedFolder = path; renderManager(); });
          row.append(handle, button);
          row.addEventListener('dragover', (event) => {
            if (draggedFolderPath) {
              if (getFolderParent(draggedFolderPath) !== getFolderParent(path) || draggedFolderPath === path) return;
              event.preventDefault();
              row.classList.add('drag-over');
              return;
            }
            if (!draggedKey) return;
            event.preventDefault();
            row.classList.add('drag-over');
          });
          row.addEventListener('dragleave', (event) => { if (!row.contains(event.relatedTarget)) row.classList.remove('drag-over'); });
          row.addEventListener('drop', (event) => {
            if (draggedFolderPath) {
              event.preventDefault();
              row.classList.remove('drag-over');
              const movingPath = draggedFolderPath;
              draggedFolderPath = '';
              const insertAfter = event.clientY >= row.getBoundingClientRect().top + row.offsetHeight / 2;
              reorderFolderBlock(movingPath, path, insertAfter);
              return;
            }
            if (!draggedKey) return;
            event.preventDefault(); row.classList.remove('drag-over');
            const key = draggedKey; draggedKey = '';
            moveBookToFolder(key, path);
          });
          tree.appendChild(row);
          renderChildren(path, depth + 1);
        });
      };
      renderChildren();
    };

    const replaceOrderForVisibleRows = () => {
      const visibleKeys = Array.from(list.querySelectorAll('.rulebook-manager-row')).map((row) => row.dataset.bookKey);
      const keySet = new Set(visibleKeys);
      let nextIndex = 0;
      managerOrder = managerOrder.map((key) => keySet.has(key) ? visibleKeys[nextIndex++] : key);
    };

    const renderBookRow = (key) => {
      const book = managerBooks[key];
      const row = document.createElement('div');
      row.className = 'rulebook-manager-row'; row.dataset.bookKey = key;

      const dragHandle = document.createElement('button');
      dragHandle.type = 'button'; dragHandle.className = 'rulebook-manager-drag-handle';
      dragHandle.textContent = '⠿'; dragHandle.title = `Drag to reorder ${book.title || key}`;
      dragHandle.setAttribute('aria-label', `Drag to reorder ${book.title || key}`);
      dragHandle.draggable = true;
      dragHandle.addEventListener('dragstart', (event) => {
        draggedKey = key; row.classList.add('is-dragging');
        if (event.dataTransfer) { event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('text/plain', key); }
      });
      dragHandle.addEventListener('dragend', () => { draggedKey = ''; row.classList.remove('is-dragging'); tree.querySelectorAll('.drag-over').forEach((el) => el.classList.remove('drag-over')); });
      row.addEventListener('dragover', (event) => {
        if (!draggedKey || draggedKey === key) return;
        event.preventDefault(); row.classList.add('drag-over');
      });
      row.addEventListener('dragleave', (event) => { if (!row.contains(event.relatedTarget)) row.classList.remove('drag-over'); });
      row.addEventListener('drop', (event) => {
        event.preventDefault(); row.classList.remove('drag-over');
        const fromKey = draggedKey;
        if (!fromKey || fromKey === key) return;
        if (selectedFolder && normalizeBookFolderPath(managerBooks[fromKey]?.folder) !== selectedFolder) {
          moveBookToFolder(fromKey, selectedFolder); return;
        }
        const fromRow = list.querySelector(`[data-book-key="${CSS.escape(fromKey)}"]`);
        if (!fromRow) return;
        const insertAfter = event.clientY >= row.getBoundingClientRect().top + row.offsetHeight / 2;
        list.insertBefore(fromRow, insertAfter ? row.nextSibling : row);
        draggedKey = ''; fromRow.classList.remove('is-dragging');
        replaceOrderForVisibleRows();
        renderManager();
        persistConfig('Book order updated and saved to config.js.');
      });

      const keyInput = document.createElement('input'); keyInput.value = key; keyInput.placeholder = 'Book key'; keyInput.title = 'Book key';
      const titleInput = document.createElement('input'); titleInput.value = book.title || key; titleInput.placeholder = 'Display name'; titleInput.title = 'Display name';
      const fileInput = document.createElement('input'); fileInput.value = book.file || ''; fileInput.placeholder = 'PDF path'; fileInput.title = 'PDF path';
      const offsetInput = document.createElement('input'); offsetInput.type = 'number'; offsetInput.value = Number(book.pageOffset) || 0; offsetInput.title = 'Printed page offset';
      const folderSelect = document.createElement('select'); folderSelect.className = 'rulebook-manager-move'; folderSelect.title = 'Move to folder'; folderOptions(folderSelect, book.folder);
      const visibleLabel = document.createElement('label'); visibleLabel.className = 'rulebook-manager-visible';
      const visibleInput = document.createElement('input'); visibleInput.type = 'checkbox'; visibleInput.checked = book.defaultVisible !== false;
      visibleLabel.append(visibleInput, document.createTextNode(' Visible'));

      const buildIndex = document.createElement('button');
      buildIndex.type = 'button'; buildIndex.className = 'rulebook-manager-index'; buildIndex.textContent = 'Build Index';
      buildIndex.title = `Build page references for ${book.title || key}`;
      buildIndex.addEventListener('click', () => {
        window.GM.popup?.hide?.();
        window.setTimeout(() => openReferenceIndexBuilder(key), 0);
      });
      const remove = document.createElement('button'); remove.type = 'button'; remove.textContent = 'Remove';
      remove.addEventListener('click', () => {
        delete managerBooks[key]; managerOrder = managerOrder.filter((item) => item !== key);
        renderManager(); persistConfig(`Removed ${book.title || key} from the rulebook list.`);
      });

      keyInput.addEventListener('change', () => {
        const nextKey = String(keyInput.value || '').trim().replace(/[^A-Za-z0-9_-]+/g, '_');
        if (!nextKey || (nextKey !== key && managerBooks[nextKey])) { status.textContent = 'Book keys must be unique and cannot be blank.'; keyInput.value = key; return; }
        if (nextKey !== key) {
          managerBooks[nextKey] = managerBooks[key]; delete managerBooks[key];
          managerOrder = managerOrder.map((item) => item === key ? nextKey : item);
          renderManager(); persistConfig(`Renamed book key to ${nextKey}.`);
        }
      });
      const updateFields = () => {
        const activeKey = row.dataset.bookKey;
        if (!managerBooks[activeKey]) return;
        managerBooks[activeKey].title = String(titleInput.value || activeKey).trim();
        managerBooks[activeKey].file = String(fileInput.value || '').trim();
        managerBooks[activeKey].pageOffset = Number(offsetInput.value) || 0;
        managerBooks[activeKey].defaultVisible = Boolean(visibleInput.checked);
        persistConfig(`Updated ${managerBooks[activeKey].title} and saved config.js.`);
      };
      [titleInput, fileInput, offsetInput, visibleInput].forEach((el) => el.addEventListener('change', updateFields));
      folderSelect.addEventListener('change', () => moveBookToFolder(key, folderSelect.value));

      row.append(dragHandle, keyInput, titleInput, fileInput, offsetInput, folderSelect, visibleLabel, buildIndex, remove);
      return row;
    };

    const renderManager = () => {
      managerFolders = getBookFolderPaths(managerBooks, managerFolders);
      renderFolderTree();
      folderTitle.textContent = selectedFolder ? selectedFolder.replace(/\//g, ' › ') : 'All rulebooks';
      list.replaceChildren();
      managerOrder.forEach((key) => {
        const book = managerBooks[key];
        if (!book) return;
        if (selectedFolder && normalizeBookFolderPath(book.folder) !== selectedFolder) return;
        list.appendChild(renderBookRow(key));
      });
      const anyBooks = list.children.length > 0;
      if (!anyBooks) {
        const empty = document.createElement('p'); empty.className = 'rulebook-manager-empty';
        empty.textContent = selectedFolder ? 'This folder is empty. Move a book here or add a new book.' : 'No rulebooks yet.';
        list.appendChild(empty);
      }
      newSubfolderButton.disabled = !selectedFolder;
      renameFolderButton.disabled = !selectedFolder;
      deleteFolderButton.disabled = !selectedFolder;
      const siblings = managerFolders.filter((path) => getFolderParent(path) === getFolderParent(selectedFolder));
      const selectedIndex = siblings.indexOf(selectedFolder);
      folderUpButton.disabled = !selectedFolder || selectedIndex <= 0;
      folderDownButton.disabled = !selectedFolder || selectedIndex < 0 || selectedIndex >= siblings.length - 1;
    };

    newFolderButton.addEventListener('click', () => addFolder(''));
    newSubfolderButton.addEventListener('click', () => addFolder(selectedFolder));
    renameFolderButton.addEventListener('click', async () => {
      if (!selectedFolder) return;
      const oldPath = selectedFolder;
      const oldName = oldPath.split('/').pop();
      const nextName = await showAppPrompt({ title: 'Rename folder', label: `Rename ${oldPath} to`, value: oldName, confirmLabel: 'Rename' });
      if (nextName === null) return;
      const cleanName = nextName.trim().replace(/[\\/]+/g, ' ').replace(/\s+/g, ' ');
      if (!cleanName) return;
      const parent = oldPath.includes('/') ? oldPath.slice(0, oldPath.lastIndexOf('/')) : '';
      const nextPath = normalizeBookFolderPath(parent ? `${parent}/${cleanName}` : cleanName);
      const renamePath = (path) => path === oldPath || path.startsWith(`${oldPath}/`) ? `${nextPath}${path.slice(oldPath.length)}` : path;
      managerFolders = getBookFolderPaths(managerBooks, managerFolders.map(renamePath));
      Object.values(managerBooks).forEach((book) => { book.folder = renamePath(normalizeBookFolderPath(book.folder)); });
      selectedFolder = nextPath; renderManager(); persistConfig(`Renamed folder to ${nextPath}.`);
    });
    deleteFolderButton.addEventListener('click', () => {
      if (!selectedFolder) return;
      const hasBooks = Object.values(managerBooks).some((book) => {
        const path = normalizeBookFolderPath(book.folder);
        return path === selectedFolder || path.startsWith(`${selectedFolder}/`);
      });
      const hasSubfolders = managerFolders.some((path) => path.startsWith(`${selectedFolder}/`));
      if (hasBooks || hasSubfolders) { status.textContent = 'Move books and subfolders out before deleting this folder.'; return; }
      managerFolders = managerFolders.filter((path) => path !== selectedFolder);
      const deleted = selectedFolder; selectedFolder = ''; renderManager(); persistConfig(`Deleted folder ${deleted}.`);
    });
    folderUpButton.addEventListener('click', () => shiftSelectedFolder(-1));
    folderDownButton.addEventListener('click', () => shiftSelectedFolder(1));
    addBookButton.addEventListener('click', () => {
      let number = 1;
      while (managerBooks[`book_${number}`]) number += 1;
      const key = `book_${number}`;
      managerBooks[key] = { title: 'New Book', folder: selectedFolder, file: 'pdfs/newbook.pdf', pageOffset: 0, defaultPage: 1, defaultScale: 1.25, defaultVisible: false, preload: false, pages: [{ label: 'TOC', page: 1 }] };
      managerOrder.push(key); renderManager();
      list.querySelector(`[data-book-key="${CSS.escape(key)}"] input`)?.focus();
      persistConfig(`Added ${key}.`);
    });

    const save = async (downloadOnly = false) => {
      const configText = serializeBooksConfig(getOrderedBooks(), managerFolders);
      updateLiveConfig();
      if (downloadOnly) {
        const blob = new Blob([configText], { type: 'application/javascript;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const anchor = document.createElement('a'); anchor.href = url; anchor.download = 'config.js';
        document.body.appendChild(anchor); anchor.click(); anchor.remove(); URL.revokeObjectURL(url);
        status.textContent = 'Downloaded config.js.';
        return;
      }
      const dataStatus = window.GM.data?.getStatus?.() || {};
      if (!dataStatus.connected || dataStatus.readOnly) {
        status.textContent = !dataStatus.connected ? 'Connect an editable data folder to save config.js.' : 'Server data is read-only. Download config.js and upload it to the server data store.';
        return;
      }
      try { await window.GM.data.writeFile('config.js', configText); status.textContent = 'Saved config.js to the data folder.'; }
      catch (err) { status.textContent = `Save failed: ${err?.message || err}`; }
    };
    saveButton.addEventListener('click', () => save(false));
    downloadButton.addEventListener('click', () => save(true));

    renderManager();
    window.GM.popup?.show?.({ title: 'Manage Rulebooks', content: wrap, className: 'rulebook-manager-popup', width: 1320, resizable: true, closeOnScroll: false });
  }

  function renderSidebarDataPopup() {
    const wrap = document.createElement('div');
    wrap.className = 'book-visibility-panel sidebar-data-panel';

    const intro = document.createElement('p');
    intro.className = 'book-visibility-intro';
    const modeBadge = document.createElement('div');
    modeBadge.className = 'sidebar-data-mode-badge';
    const updateConnectionUi = () => {
      const status = window.GM.data?.getStatus?.() || {};
      intro.textContent = status.connected
        ? (status.readOnly ? 'Connected to server data (read-only). Changes cannot be saved back to the server.' : `Connected data folder: ${status.name || 'folder'}`)
        : 'Connect a data folder or server data source to manage character, monster, note, current, and index files.';

      const readOnly = Boolean(status.readOnly);
      modeBadge.className = `sidebar-data-mode-badge ${readOnly ? 'is-readonly' : (status.connected ? 'is-editable' : 'is-disconnected')}`;
      modeBadge.innerHTML = readOnly
        ? '<span aria-hidden="true">🔒</span><strong>READ-ONLY</strong><span>Server data</span>'
        : (status.connected
          ? `<span aria-hidden="true">${GM_ICONS.pencil(14)}</span><strong>EDITABLE</strong><span>Local data folder</span>`
          : '<span aria-hidden="true">○</span><strong>NOT CONNECTED</strong><span>No data source</span>');
    };
    updateConnectionUi();
    window.addEventListener('gm-data-connection-changed', updateConnectionUi);

    const makePopupSection = (title, className) => {
      const section = document.createElement('section');
      section.className = `sidebar-data-section ${className || ''}`.trim();

      const heading = document.createElement('h3');
      heading.className = 'sidebar-data-section-title';
      heading.textContent = title;
      section.appendChild(heading);

      const body = document.createElement('div');
      body.className = 'sidebar-data-section-body';
      section.appendChild(body);
      return { section, body };
    };

    const dataSection = makePopupSection('Data management', 'sidebar-data-section-management');
    const indexSection = makePopupSection('Index viewing / editing', 'sidebar-data-section-index');

    wrap.append(dataSection.section, indexSection.section);

    dataSection.body.appendChild(intro);
    dataSection.body.appendChild(modeBadge);
    const indexStatus = document.createElement('div');
    indexStatus.className = 'sidebar-index-status';
    const updateIndexStatus = () => {
      const status = window.GM.referenceIndex?.getSaveStatus?.() || {};
      indexStatus.className = `sidebar-index-status ${status.dirty ? 'is-dirty' : 'is-saved'}`;
      indexStatus.innerHTML = status.dirty
        ? '<span class=\"sidebar-index-status-icon\">●</span><span><strong>Reference Index: Unsaved changes</strong><small>Save it to the connected data folder.</small></span>'
        : '<span class=\"sidebar-index-status-icon\">✓</span><span><strong>Reference Index: Saved</strong><small>index.json matches the current index.</small></span>';
    };
    updateIndexStatus();
    indexSection.body.appendChild(indexStatus);
    window.addEventListener('gm-reference-index-changed', updateIndexStatus);
    window.addEventListener('gm-reference-index-saved', updateIndexStatus);

    const folderActions = document.createElement('div');
    folderActions.className = 'sidebar-data-actions';
    const connectBtn = document.createElement('button'); connectBtn.type='button';
    { const status = window.GM.data?.getStatus?.() || {}; connectBtn.textContent = status.readOnly ? 'Reconnect Server Data' : (status.connected ? 'Reconnect Folder' : 'Connect Data Folder'); }
    connectBtn.addEventListener('click', async () => {
      try {
        const status = window.GM.data?.getStatus?.() || {};
        const ok = status.readOnly
          ? await window.GM.data.reconnectServerFolder?.()
          : (status.connected ? await window.GM.data.reconnect({ prompt:true }) : await window.GM.data.chooseFolder());
        if (ok) {
          await refreshFromConnectedFolder();
          await window.GM.referenceIndex?.loadIndexFile?.();
          window.dispatchEvent(new CustomEvent('gm-reference-index-changed'));
          updateDataPanelState();
        }
      } catch (err) { alert(`Could not connect to the data folder: ${err?.message || err}`); }
    });
    const serverBtn = document.createElement('button');
    serverBtn.type='button';
    serverBtn.textContent='Connect Server Data (Read-only)';
    serverBtn.addEventListener('click', async () => {
      const current = window.GM.data?.getStatus?.().serverBaseUrl || '';
      const defaultUrl = current || new URL('./data/', window.location.href).href;
      const url = await showAppPrompt({ title: 'Connect Server Data', label: 'Server data folder URL (must contain manifest.json)', value: defaultUrl, confirmLabel: 'Connect' });
      if (url === null) return;
      try {
        await window.GM.data?.connectServerFolder?.(url);
        await refreshFromConnectedFolder();
        await window.GM.referenceIndex?.loadIndexFile?.();
        window.dispatchEvent(new CustomEvent('gm-reference-index-changed'));
        updateDataPanelState();
      } catch (err) { alert(`Could not connect to server data: ${err?.message || err}`); }
    });
    const newFolderBtn = document.createElement('button');
    newFolderBtn.type='button';
    newFolderBtn.textContent='Connect New Data Folder';
    newFolderBtn.addEventListener('click', async () => {
      try {
        const ok = await window.GM.data.chooseFolder({ forceNew: true });
        if (ok) {
          await refreshFromConnectedFolder();
          await window.GM.referenceIndex?.loadIndexFile?.();
          window.dispatchEvent(new CustomEvent('gm-reference-index-changed'));
          updateDataPanelState();
        }
      } catch (err) { alert(`Could not connect to the new data folder: ${err?.message || err}`); }
    });
    const downloadFolderBtn = document.createElement('button'); downloadFolderBtn.type='button'; downloadFolderBtn.textContent='Download Data Folder';
    downloadFolderBtn.addEventListener('click', async () => { try { await window.GM.data.downloadFolder(); } catch(err) { alert(`Could not download the data folder: ${err?.message || err}`); } });

    const generateServerDataBtn = document.createElement('button');
    generateServerDataBtn.type = 'button';
    generateServerDataBtn.textContent = 'Generate Server Data JSON';
    generateServerDataBtn.title = 'Create server-data.json from the connected data folder';
    const updateServerDataButtonState = () => {
      const status = window.GM.data?.getStatus?.() || {};
      generateServerDataBtn.disabled = !status.connected || status.readOnly;
    };
    updateServerDataButtonState();
    generateServerDataBtn.addEventListener('click', async () => {
      try {
        generateServerDataBtn.disabled = true;
        const status = window.GM.data?.getStatus?.() || {};
        if (!status.connected || status.readOnly) {
          showAppAlert('Connect an editable local data folder first.');
          return;
        }

        const files = await (window.GM.data.readTextFiles ? window.GM.data.readTextFiles(/\.(?:md|json)$/i) : window.GM.data.readAllFiles?.()) || [];
        const serverData = {};
        for (const entry of files) {
          const path = String(entry?.path || '').replace(/\\/g, '/').replace(/^\/+/, '');
          if (!path || path === 'server-data.json') continue;
          if (!/\.(md|json)$/i.test(path)) continue;
          serverData[path] = String(entry?.text ?? '');
        }

        const payload = JSON.stringify(serverData, null, 2);
        const blob = new Blob([payload], { type: 'application/json;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const anchor = document.createElement('a');
        anchor.href = url;
        anchor.download = 'server-data.json';
        document.body.appendChild(anchor);
        anchor.click();
        anchor.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);

        showAppAlert(`Generated server-data.json with ${Object.keys(serverData).length} data files.`);
      } catch (err) {
        showAppAlert(`Could not generate server-data.json: ${err?.message || err}`);
      } finally {
        updateServerDataButtonState();
      }
    });
    window.addEventListener('gm-data-connection-changed', updateServerDataButtonState);
    const docsBtn = document.createElement('button'); docsBtn.type='button'; docsBtn.textContent='Browse Characters / NPCs and Monsters / Notes'; docsBtn.addEventListener('click', () => openDocumentBrowser());
    const galleryBtn = document.createElement('button');
    galleryBtn.type = 'button';
    galleryBtn.textContent = 'Image Gallery';
    galleryBtn.title = 'View images in the current data folder and import new ones';
    galleryBtn.addEventListener('click', () => {
      window.GM.popup?.hide?.();
      window.setTimeout(() => openDataImageGalleryDialog(), 0);
    });
    const updateAppBtn = document.createElement('button');
    updateAppBtn.type = 'button';
    updateAppBtn.textContent = 'Check for App Updates';
    updateAppBtn.title = 'Check GitHub Pages for a newer GM web app build';
    updateAppBtn.addEventListener('click', async () => {
      updateAppBtn.disabled = true;
      updateAppBtn.textContent = 'Checking...';
      try {
        const result = await window.GM.app?.checkForUpdates?.();
        if (!result?.reloading) {
          updateAppBtn.textContent = 'Check for App Updates';
          updateAppBtn.disabled = false;
        }
      } catch (err) {
        updateAppBtn.textContent = 'Check for App Updates';
        updateAppBtn.disabled = false;
        showAppAlert(`Could not check for app updates: ${err?.message || err}`);
      }
    });
    const indexBtn = document.createElement('button'); indexBtn.type='button'; indexBtn.textContent='Open Reference Index'; indexBtn.addEventListener('click', () => window.GM.referenceIndex?.openBrowser?.());
    const statusIndexBtn = document.createElement('button'); statusIndexBtn.type='button'; statusIndexBtn.textContent='Open Status Index'; statusIndexBtn.addEventListener('click', () => { window.GM.popup?.hide?.(); window.setTimeout(() => openStatusIndexManager(), 0); });
    const indexSaveBtn = document.createElement('button'); indexSaveBtn.type='button'; indexSaveBtn.textContent='Save Index to Data Folder';
    { const status = window.GM.data?.getStatus?.() || {}; indexSaveBtn.disabled = !status.connected || status.readOnly; }
    indexSaveBtn.addEventListener('click', async () => {
      try {
        indexSaveBtn.disabled = true;
        const saved = await window.GM.referenceIndex?.saveIndexToConnectedFolder?.();
        if (!saved) { showAppAlert('Connect a writable data folder first.'); return; }
        updateIndexStatus();
      } catch (err) { showAppAlert(`Could not save index.json: ${err?.message || err}`); }
      finally { const s = window.GM.data?.getStatus?.() || {}; indexSaveBtn.disabled = !s.connected || s.readOnly; }
    });
    const updateDataPanelState = () => {
      updateConnectionUi();
      const status = window.GM.data?.getStatus?.() || {};
      connectBtn.textContent = status.readOnly ? 'Reconnect Server Data' : (status.connected ? 'Reconnect Folder' : 'Connect Data Folder');
      indexSaveBtn.disabled = !status.connected || status.readOnly;
      updateReadOnlyInterface();
      window.dispatchEvent(new CustomEvent('gm-data-connection-changed', { detail: status }));
    };

    folderActions.append(connectBtn, serverBtn, newFolderBtn, downloadFolderBtn, generateServerDataBtn, docsBtn, galleryBtn, updateAppBtn);
    indexSection.body.append(indexBtn, statusIndexBtn, indexSaveBtn);
    dataSection.body.appendChild(folderActions);

    return wrap;
  }

  const GM_ICONS = {
    pencil: (size = 14) => `<svg viewBox="0 0 24 24" width="${size}" height="${size}" aria-hidden="true" focusable="false"><path d="M4 20h4l10.5-10.5a2.25 2.25 0 0 0-3.18-3.18L4 16.82V20z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><path d="M13.2 6.8l4 4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>`,
    database: (size = 18) => `<svg viewBox="0 0 24 24" width="${size}" height="${size}" aria-hidden="true" focusable="false"><ellipse cx="12" cy="6" rx="7" ry="3" fill="none" stroke="currentColor" stroke-width="2"/><path d="M5 6v6c0 1.66 3.13 3 7 3s7-1.34 7-3V6" fill="none" stroke="currentColor" stroke-width="2"/><path d="M5 12v6c0 1.66 3.13 3 7 3s7-1.34 7-3v-6" fill="none" stroke="currentColor" stroke-width="2"/></svg>`,
  };
  window.GM.icons = GM_ICONS;

  function showAppAlert(message, title = 'Notice') {
    return new Promise((resolve) => {
      const dialog = document.createElement('dialog');
      dialog.className = 'gm-modal-dialog';
      const form = document.createElement('form');
      form.method = 'dialog';
      form.className = 'gm-modal-form';
      const heading = document.createElement('h3');
      heading.className = 'gm-modal-title';
      heading.textContent = title;
      const body = document.createElement('p');
      body.className = 'gm-modal-message';
      body.textContent = String(message ?? '');
      const actions = document.createElement('div');
      actions.className = 'gm-modal-actions';
      const okBtn = document.createElement('button');
      okBtn.type = 'submit';
      okBtn.className = 'primary';
      okBtn.textContent = 'OK';
      actions.appendChild(okBtn);
      form.append(heading, body, actions);
      dialog.appendChild(form);
      document.body.appendChild(dialog);
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        if (dialog.open) dialog.close();
        dialog.remove();
        resolve();
      };
      form.addEventListener('submit', (event) => { event.preventDefault(); finish(); });
      dialog.addEventListener('cancel', (event) => { event.preventDefault(); finish(); });
      dialog.addEventListener('click', (event) => { if (event.target === dialog) finish(); });
      dialog.showModal();
      okBtn.focus();
    });
  }

  function showAppPrompt({ title = 'Rename', label = 'Value', value = '', confirmLabel = 'Save', placeholder = '' } = {}) {
    return new Promise((resolve) => {
      const dialog = document.createElement('dialog');
      dialog.className = 'gm-modal-dialog';
      const form = document.createElement('form');
      form.method = 'dialog';
      form.className = 'gm-modal-form';
      const heading = document.createElement('h3');
      heading.className = 'gm-modal-title';
      heading.textContent = title;
      const fieldLabel = document.createElement('label');
      fieldLabel.className = 'gm-modal-label';
      fieldLabel.textContent = label;
      const input = document.createElement('input');
      input.type = 'text';
      input.className = 'gm-modal-input';
      input.value = String(value ?? '');
      input.placeholder = placeholder;
      input.autocomplete = 'off';
      fieldLabel.appendChild(input);
      const actions = document.createElement('div');
      actions.className = 'gm-modal-actions';
      const cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.textContent = 'Cancel';
      const okBtn = document.createElement('button');
      okBtn.type = 'submit';
      okBtn.className = 'primary';
      okBtn.textContent = confirmLabel;
      actions.append(cancelBtn, okBtn);
      form.append(heading, fieldLabel, actions);
      dialog.appendChild(form);
      document.body.appendChild(dialog);
      let settled = false;
      const finish = (result) => {
        if (settled) return;
        settled = true;
        if (dialog.open) dialog.close();
        dialog.remove();
        resolve(result);
      };
      cancelBtn.addEventListener('click', () => finish(null));
      form.addEventListener('submit', (event) => {
        event.preventDefault();
        finish(input.value);
      });
      dialog.addEventListener('cancel', (event) => {
        event.preventDefault();
        finish(null);
      });
      dialog.addEventListener('click', (event) => {
        if (event.target === dialog) finish(null);
      });
      dialog.showModal();
      input.focus();
      input.select();
    });
  }

  function showAppConfirm({ title = 'Confirm', message = '', confirmLabel = 'Confirm', danger = false } = {}) {
    return new Promise((resolve) => {
      const dialog = document.createElement('dialog');
      dialog.className = 'gm-modal-dialog';
      const form = document.createElement('form');
      form.method = 'dialog';
      form.className = 'gm-modal-form';
      const heading = document.createElement('h3');
      heading.className = 'gm-modal-title';
      heading.textContent = title;
      const body = document.createElement('p');
      body.className = 'gm-modal-message';
      body.textContent = message;
      const actions = document.createElement('div');
      actions.className = 'gm-modal-actions';
      const cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.textContent = 'Cancel';
      const okBtn = document.createElement('button');
      okBtn.type = 'submit';
      okBtn.className = danger ? 'danger' : 'primary';
      okBtn.textContent = confirmLabel;
      actions.append(cancelBtn, okBtn);
      form.append(heading, body, actions);
      dialog.appendChild(form);
      document.body.appendChild(dialog);
      let settled = false;
      const finish = (result) => {
        if (settled) return;
        settled = true;
        if (dialog.open) dialog.close();
        dialog.remove();
        resolve(result);
      };
      cancelBtn.addEventListener('click', () => finish(false));
      form.addEventListener('submit', (event) => {
        event.preventDefault();
        finish(true);
      });
      dialog.addEventListener('cancel', (event) => {
        event.preventDefault();
        finish(false);
      });
      dialog.addEventListener('click', (event) => {
        if (event.target === dialog) finish(false);
      });
      dialog.showModal();
      okBtn.focus();
    });
  }

  function showAppChoice({ title = 'Choose an option', message = '', choices = [] } = {}) {
    return new Promise((resolve) => {
      const dialog = document.createElement('dialog');
      dialog.className = 'gm-modal-dialog';
      const panel = document.createElement('div');
      panel.className = 'gm-modal-form';
      const heading = document.createElement('h3');
      heading.className = 'gm-modal-title';
      heading.textContent = title;
      const body = document.createElement('p');
      body.className = 'gm-modal-message';
      body.textContent = message;
      const actions = document.createElement('div');
      actions.className = 'gm-modal-actions';
      let settled = false;
      const finish = (result) => {
        if (settled) return;
        settled = true;
        if (dialog.open) dialog.close();
        dialog.remove();
        resolve(result);
      };
      let firstBtn = null;
      choices.forEach((choice) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.textContent = choice.label;
        if (choice.className) btn.className = choice.className;
        btn.addEventListener('click', () => finish(choice.value));
        if (!firstBtn) firstBtn = btn;
        actions.appendChild(btn);
      });
      panel.append(heading, body, actions);
      dialog.appendChild(panel);
      document.body.appendChild(dialog);
      dialog.addEventListener('cancel', (event) => {
        event.preventDefault();
        finish('cancel');
      });
      dialog.addEventListener('click', (event) => {
        if (event.target === dialog) finish('cancel');
      });
      dialog.showModal();
      firstBtn?.focus();
    });
  }

  async function measureImageDimensions(imagePath) {
    try {
      const url = await window.GM.data?.resolveAssetUrl?.(imagePath);
      if (!url) return null;
      return await new Promise((resolve) => {
        const img = new Image();
        img.onload = () => resolve(img.naturalWidth > 0 && img.naturalHeight > 0
          ? { width: img.naturalWidth, height: img.naturalHeight }
          : null);
        img.onerror = () => resolve(null);
        img.src = url;
      });
    } catch {
      return null;
    }
  }

  function formatImageMarkup(imagePath, rawLabel, dims, format = 'html') {
    const alt = String(rawLabel || 'image').replace(/\.[^.]+$/, '').replace(/["\]\r\n<>]/g, ' ').trim() || 'image';
    if (format === 'markdown') {
      return dims ? `![${alt}](${imagePath}){width=${dims.width}}` : `![${alt}](${imagePath})`;
    }
    if (dims) return `<img src="${imagePath}" alt="${alt}" width="${dims.width}" height="${dims.height}">`;
    return `![${alt}](${imagePath})`;
  }

  async function buildInsertedImageMarkup(imagePath, rawLabel, { format = 'html', dims = null } = {}) {
    const resolvedDims = dims || await measureImageDimensions(imagePath);
    return formatImageMarkup(imagePath, rawLabel, resolvedDims, format);
  }

  // True when an image is rendered smaller than its natural dimensions so the lightbox is helpful.
  function isImageScaledDown(img) {
    if (!img || !img.complete || !img.naturalWidth || !img.naturalHeight) return false;
    const rect = img.getBoundingClientRect();
    if (!rect.width || !rect.height) return false;
    return img.naturalWidth > rect.width + 2 || img.naturalHeight > rect.height + 2;
  }

  // Opens a modal full-size preview for gallery thumbnails and scaled-down sidebar images.
  function openImageLightbox(src, { title = '', alt = '' } = {}) {
    const cleanSrc = String(src || '').trim();
    if (!cleanSrc) return;
    document.getElementById('imageLightboxDialog')?.remove();

    const dialog = document.createElement('dialog');
    dialog.id = 'imageLightboxDialog';
    dialog.className = 'image-lightbox-dialog';
    dialog.setAttribute('aria-label', title || alt || 'Full-size image preview');

    const shell = document.createElement('div');
    shell.className = 'image-lightbox-shell';

    const header = document.createElement('div');
    header.className = 'image-lightbox-header';
    const titleEl = document.createElement('span');
    titleEl.className = 'image-lightbox-title';
    titleEl.textContent = String(title || alt || 'Image preview');
    const dimsEl = document.createElement('span');
    dimsEl.className = 'image-lightbox-dims';
    const zoomBtn = document.createElement('button');
    zoomBtn.type = 'button';
    zoomBtn.className = 'image-lightbox-zoom';
    zoomBtn.textContent = '100%';
    zoomBtn.hidden = true;
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'icon-button';
    closeBtn.textContent = '×';
    closeBtn.setAttribute('aria-label', 'Close image preview');
    header.append(titleEl, dimsEl, zoomBtn, closeBtn);

    const body = document.createElement('div');
    body.className = 'image-lightbox-body';
    const img = document.createElement('img');
    img.className = 'image-lightbox-img';
    img.src = cleanSrc;
    img.alt = String(alt || title || '');
    body.appendChild(img);

    const syncZoomState = () => {
      const zoomed = img.classList.contains('is-natural-size');
      body.classList.toggle('is-scrollable', zoomed);
      zoomBtn.textContent = zoomed ? 'Fit' : '100%';
      zoomBtn.title = zoomed ? 'Fit image to window' : 'View at actual pixel size';
    };
    const toggleZoom = () => {
      if (zoomBtn.hidden) return;
      img.classList.toggle('is-natural-size');
      syncZoomState();
    };
    img.addEventListener('load', () => {
      if (img.naturalWidth && img.naturalHeight) {
        dimsEl.textContent = `${img.naturalWidth} × ${img.naturalHeight}`;
      }
      zoomBtn.hidden = !isImageScaledDown(img);
      syncZoomState();
    });
    img.addEventListener('click', toggleZoom);
    zoomBtn.addEventListener('click', toggleZoom);

    const closeDialog = () => {
      try { if (dialog.open) dialog.close(); } catch {}
      dialog.remove();
    };
    closeBtn.addEventListener('click', closeDialog);
    dialog.addEventListener('click', (event) => {
      if (event.target === dialog) closeDialog();
    });
    dialog.addEventListener('close', () => dialog.remove());

    shell.append(header, body);
    dialog.appendChild(shell);
    document.body.appendChild(dialog);
    dialog.showModal();
  }

  document.addEventListener('mouseover', (event) => {
    const target = event.target;
    if (!(target instanceof HTMLImageElement)) return;
    if (!target.closest('#sidebarContent') || target.closest('a, button, .portrait-picker-card')) return;
    const scaled = isImageScaledDown(target);
    target.classList.toggle('is-zoomable', scaled);
    if (scaled && !target.dataset.gmZoomTitleSet) {
      target.title = target.title || 'Click to view full size';
      target.dataset.gmZoomTitleSet = '1';
    }
  });
  document.addEventListener('click', (event) => {
    const target = event.target;
    if (!(target instanceof HTMLImageElement)) return;
    if (!target.closest('#sidebarContent') || target.closest('a, button, .portrait-picker-card')) return;
    if (!isImageScaledDown(target)) return;
    event.preventDefault();
    const src = target.currentSrc || target.src;
    const fallbackName = String(target.dataset.gmImageSource || '').split('/').pop() || 'Image';
    openImageLightbox(src, { title: target.alt || fallbackName, alt: target.alt || '' });
  });

  async function openDataImageGalleryDialog({
    currentPath = '',
    suggestedBaseName = '',
    dialogTitle = 'Image Gallery',
    confirmLabel = 'Import image',
    onSelect = null,
    onSelectFormat = null,
    useButtonLabel = 'Use image',
  } = {}) {
    const existing = document.getElementById('dataImageGalleryDialog');
    if (existing) existing.remove();

    const isFormatPickerMode = typeof onSelectFormat === 'function';
    const isSinglePickerMode = typeof onSelect === 'function';
    const dataStatus = window.GM.data?.getStatus?.() || {};
    const canImport = Boolean(dataStatus.connected) && !dataStatus.readOnly && typeof window.GM.data?.importImageFile === 'function';

    const formatBytes = (bytes) => {
      if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
      if (bytes < 1024) return `${bytes} B`;
      if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
      return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
    };

    const slugifyName = (value) => String(value || '')
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9._-]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'image';

    const dialog = document.createElement('dialog');
    dialog.id = 'dataImageGalleryDialog';
    dialog.className = 'portrait-picker-dialog data-image-gallery-dialog';
    dialog.setAttribute('aria-labelledby', 'dataImageGalleryTitle');

    const shell = document.createElement('div');
    shell.className = 'portrait-picker-shell';

    const header = document.createElement('div');
    header.className = 'portrait-picker-header';
    const title = document.createElement('h2');
    title.id = 'dataImageGalleryTitle';
    title.textContent = dialogTitle;
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'icon-button';
    closeBtn.textContent = '×';
    closeBtn.setAttribute('aria-label', 'Close image gallery');
    header.append(title, closeBtn);

    const tabs = document.createElement('div');
    tabs.className = 'portrait-picker-tabs';
    tabs.setAttribute('role', 'tablist');
    const browseTab = document.createElement('button');
    browseTab.type = 'button';
    browseTab.className = 'portrait-picker-tab active';
    browseTab.setAttribute('role', 'tab');
    browseTab.setAttribute('aria-selected', 'true');
    browseTab.textContent = 'Images';
    const importTab = document.createElement('button');
    importTab.type = 'button';
    importTab.className = 'portrait-picker-tab';
    importTab.setAttribute('role', 'tab');
    importTab.setAttribute('aria-selected', 'false');
    importTab.textContent = 'Import new';
    tabs.append(browseTab, importTab);

    const browseBody = document.createElement('div');
    browseBody.className = 'portrait-picker-body';
    browseBody.setAttribute('role', 'tabpanel');

    const searchInput = document.createElement('input');
    searchInput.type = 'search';
    searchInput.className = 'portrait-picker-search';
    searchInput.placeholder = 'Filter images…';
    searchInput.setAttribute('aria-label', 'Filter images');

    const grid = document.createElement('div');
    grid.className = 'portrait-picker-grid';
    const emptyMsg = document.createElement('p');
    emptyMsg.className = 'portrait-picker-empty';
    emptyMsg.hidden = true;

    const detailBar = document.createElement('div');
    detailBar.className = 'data-gallery-detail';
    detailBar.hidden = true;
    const detailImg = document.createElement('img');
    detailImg.alt = '';
    detailImg.addEventListener('load', () => {
      const scaled = isImageScaledDown(detailImg);
      detailImg.classList.toggle('is-zoomable', scaled);
      detailImg.title = scaled ? 'Click to view full size' : '';
    });
    detailImg.addEventListener('click', () => {
      if (!detailImg.src || !isImageScaledDown(detailImg)) return;
      openImageLightbox(detailImg.currentSrc || detailImg.src, {
        title: selectedPath.split('/').pop() || selectedPath || 'Image preview',
      });
    });
    const detailMeta = document.createElement('div');
    detailMeta.className = 'data-gallery-detail-meta';
    const detailPath = document.createElement('code');
    detailPath.className = 'data-gallery-detail-path';
    const detailUsage = document.createElement('div');
    detailUsage.className = 'data-gallery-detail-usage';
    const detailActions = document.createElement('div');
    detailActions.className = 'data-gallery-detail-actions';
    const copyPathBtn = document.createElement('button');
    copyPathBtn.type = 'button';
    copyPathBtn.textContent = 'Copy path';
    const copyHtmlBtn = document.createElement('button');
    copyHtmlBtn.type = 'button';
    copyHtmlBtn.textContent = 'Copy HTML';
    const copyMdBtn = document.createElement('button');
    copyMdBtn.type = 'button';
    copyMdBtn.textContent = 'Copy Markdown';
    const moveImgBtn = document.createElement('button');
    moveImgBtn.type = 'button';
    moveImgBtn.textContent = 'Move to…';
    moveImgBtn.disabled = !canImport;
    if (!canImport) moveImgBtn.title = 'Connect a writable local data folder to move images.';
    const renameImgBtn = document.createElement('button');
    renameImgBtn.type = 'button';
    renameImgBtn.textContent = 'Rename';
    renameImgBtn.disabled = !canImport;
    if (!canImport) renameImgBtn.title = 'Connect a writable local data folder to rename images.';
    const deleteImgBtn = document.createElement('button');
    deleteImgBtn.type = 'button';
    deleteImgBtn.textContent = 'Delete';
    deleteImgBtn.className = 'danger';
    deleteImgBtn.disabled = !canImport;
    if (!canImport) deleteImgBtn.title = 'Connect a writable local data folder to delete images.';
    const useReplacementBtn = document.createElement('button');
    useReplacementBtn.type = 'button';
    useReplacementBtn.className = 'primary';
    useReplacementBtn.textContent = 'Use as replacement & delete old';
    useReplacementBtn.hidden = true;
    const cancelReplaceBtn = document.createElement('button');
    cancelReplaceBtn.type = 'button';
    cancelReplaceBtn.textContent = 'Cancel';
    cancelReplaceBtn.hidden = true;
    const normalActionButtons = [];
    if (isFormatPickerMode) {
      const insertHtmlBtn = document.createElement('button');
      insertHtmlBtn.type = 'button';
      insertHtmlBtn.className = 'primary';
      insertHtmlBtn.textContent = 'Insert HTML';
      insertHtmlBtn.addEventListener('click', () => {
        if (!selectedPath) return;
        onSelectFormat(selectedPath, 'html');
        closeDialog();
      });
      const insertMdBtn = document.createElement('button');
      insertMdBtn.type = 'button';
      insertMdBtn.textContent = 'Insert Markdown';
      insertMdBtn.addEventListener('click', () => {
        if (!selectedPath) return;
        onSelectFormat(selectedPath, 'markdown');
        closeDialog();
      });
      normalActionButtons.push(insertHtmlBtn, insertMdBtn, copyPathBtn, moveImgBtn, renameImgBtn, deleteImgBtn);
      detailActions.append(useReplacementBtn, cancelReplaceBtn, ...normalActionButtons);
    } else if (isSinglePickerMode) {
      const useImgBtn = document.createElement('button');
      useImgBtn.type = 'button';
      useImgBtn.className = 'primary';
      useImgBtn.textContent = useButtonLabel;
      useImgBtn.addEventListener('click', () => {
        if (!selectedPath) return;
        onSelect(selectedPath);
        closeDialog();
      });
      normalActionButtons.push(useImgBtn, copyPathBtn, moveImgBtn, renameImgBtn, deleteImgBtn);
      detailActions.append(useReplacementBtn, cancelReplaceBtn, ...normalActionButtons);
    } else {
      normalActionButtons.push(copyHtmlBtn, copyMdBtn, copyPathBtn, moveImgBtn, renameImgBtn, deleteImgBtn);
      detailActions.append(useReplacementBtn, cancelReplaceBtn, ...normalActionButtons);
    }
    detailMeta.append(detailPath, detailUsage, detailActions);
    detailBar.append(detailImg, detailMeta);

    const folderRow = document.createElement('div');
    folderRow.className = 'data-gallery-folder-row';
    const folderSelect = document.createElement('select');
    folderSelect.className = 'data-gallery-folder-select';
    folderSelect.hidden = true;
    folderSelect.setAttribute('aria-label', 'Filter by folder');
    const newFolderBtn = document.createElement('button');
    newFolderBtn.type = 'button';
    newFolderBtn.className = 'data-gallery-folder-btn';
    newFolderBtn.textContent = '+ Folder';
    newFolderBtn.disabled = !canImport;
    if (!canImport) newFolderBtn.title = 'Connect a writable local data folder to create folders.';

    const browseSplit = document.createElement('div');
    browseSplit.className = 'gm-folder-split';
    const folderTreePane = document.createElement('aside');
    folderTreePane.className = 'gm-folder-tree-pane';
    folderTreePane.setAttribute('aria-label', 'Image folders');
    const folderTreeHead = document.createElement('div');
    folderTreeHead.className = 'gm-folder-tree-head';
    const folderTreeTitle = document.createElement('span');
    folderTreeTitle.textContent = 'Folders';
    const moveFolderBtn = document.createElement('button');
    moveFolderBtn.type = 'button';
    moveFolderBtn.className = 'data-gallery-folder-btn';
    moveFolderBtn.textContent = '⇄';
    moveFolderBtn.title = 'Move selected folder to another folder';
    moveFolderBtn.setAttribute('aria-label', 'Move selected folder');
    moveFolderBtn.disabled = true;
    folderTreeHead.append(folderTreeTitle, moveFolderBtn, newFolderBtn);
    const folderTreeList = document.createElement('div');
    folderTreeList.className = 'gm-folder-tree-list';
    folderTreeList.setAttribute('role', 'tree');
    folderTreePane.append(folderTreeHead, folderTreeList);

    const folderMainPane = document.createElement('div');
    folderMainPane.className = 'gm-folder-main-pane';
    folderMainPane.append(searchInput, grid, emptyMsg);
    browseSplit.append(folderTreePane, folderMainPane);

    const replaceBanner = document.createElement('div');
    replaceBanner.className = 'data-gallery-replace-banner';
    replaceBanner.hidden = true;
    const replaceBannerText = document.createElement('span');
    const replaceBannerCancelBtn = document.createElement('button');
    replaceBannerCancelBtn.type = 'button';
    replaceBannerCancelBtn.textContent = 'Cancel replacement';
    replaceBanner.append(replaceBannerText, replaceBannerCancelBtn);

    browseBody.append(replaceBanner, folderSelect, browseSplit, detailBar);

    const importBody = document.createElement('div');
    importBody.className = 'portrait-picker-body';
    importBody.setAttribute('role', 'tabpanel');
    importBody.hidden = true;

    const importFolderRow = document.createElement('div');
    importFolderRow.className = 'data-gallery-folder-row';
    const importFolderSelect = document.createElement('select');
    importFolderSelect.className = 'data-gallery-folder-select';
    importFolderSelect.setAttribute('aria-label', 'Destination folder for imported image');
    const importNewFolderBtn = document.createElement('button');
    importNewFolderBtn.type = 'button';
    importNewFolderBtn.className = 'data-gallery-folder-btn';
    importNewFolderBtn.textContent = 'New folder';
    importNewFolderBtn.disabled = !canImport;
    importFolderRow.append(importFolderSelect, importNewFolderBtn);

    const fileInput = document.createElement('input');
    fileInput.type = 'file';
    fileInput.accept = 'image/*';
    fileInput.hidden = true;

    const dropzone = document.createElement('div');
    dropzone.className = 'portrait-import-dropzone';
    dropzone.tabIndex = 0;
    dropzone.setAttribute('role', 'button');
    dropzone.setAttribute('aria-label', 'Choose an image file to import');
    const dzTitle = document.createElement('strong');
    dzTitle.textContent = canImport ? 'Drop an image here or click to browse' : 'Import unavailable';
    const dzSub = document.createElement('span');
    dzSub.textContent = canImport
      ? 'Copies the image into images/ in your connected data folder.'
      : 'Connect a writable local data folder to import new images.';
    dropzone.append(dzTitle, dzSub);
    importBody.prepend(importFolderRow);

    const previewBox = document.createElement('div');
    previewBox.className = 'portrait-import-preview';
    previewBox.hidden = true;
    const previewImg = document.createElement('img');
    previewImg.alt = 'Image import preview';
    const previewMeta = document.createElement('div');
    previewMeta.className = 'portrait-import-meta';
    const nameLabel = document.createElement('label');
    nameLabel.textContent = 'Save as filename (in images/)';
    const nameInput = document.createElement('input');
    nameInput.type = 'text';
    nameInput.autocomplete = 'off';
    nameLabel.appendChild(nameInput);
    const infoText = document.createElement('div');
    infoText.className = 'portrait-import-info';
    previewMeta.append(nameLabel, infoText);
    previewBox.append(previewImg, previewMeta);
    importBody.append(fileInput, dropzone, previewBox);

    const footer = document.createElement('div');
    footer.className = 'portrait-picker-footer';
    const statusText = document.createElement('span');
    statusText.className = 'portrait-picker-status';
    const doneBtn = document.createElement('button');
    doneBtn.type = 'button';
    doneBtn.textContent = 'Close';
    const confirmImportBtn = document.createElement('button');
    confirmImportBtn.type = 'button';
    confirmImportBtn.className = 'primary';
    confirmImportBtn.textContent = confirmLabel;
    confirmImportBtn.hidden = true;
    confirmImportBtn.disabled = true;
    footer.append(statusText, doneBtn, confirmImportBtn);

    shell.append(header, tabs, browseBody, importBody, footer);
    dialog.appendChild(shell);
    document.body.appendChild(dialog);

    let allImages = [];
    let selectedPath = String(currentPath || '').trim();
    let pendingFile = null;
    let pendingPreviewUrl = '';

    const setStatusMsg = (msg, isError = false) => {
      statusText.textContent = msg || '';
      statusText.classList.toggle('is-error', Boolean(isError));
    };

    const cleanup = () => {
      if (pendingPreviewUrl) {
        URL.revokeObjectURL(pendingPreviewUrl);
        pendingPreviewUrl = '';
      }
      dialog.remove();
    };
    const closeDialog = () => {
      if (dialog.open) dialog.close();
      cleanup();
    };

    const setTab = (mode) => {
      const isImport = mode === 'import';
      browseTab.classList.toggle('active', !isImport);
      browseTab.setAttribute('aria-selected', String(!isImport));
      importTab.classList.toggle('active', isImport);
      importTab.setAttribute('aria-selected', String(isImport));
      browseBody.hidden = isImport;
      importBody.hidden = !isImport;
      confirmImportBtn.hidden = !isImport;
      confirmImportBtn.disabled = !isImport || !canImport || !pendingFile;
      setStatusMsg('');
    };

    let selectedUsageRefs = [];
    let usageCheckSeq = 0;
    let replaceTargetPath = '';
    const updateReplaceButtons = () => {
      const active = Boolean(replaceTargetPath);
      replaceBanner.hidden = !active;
      useReplacementBtn.hidden = !active;
      cancelReplaceBtn.hidden = !active;
      normalActionButtons.forEach((btn) => { btn.hidden = active; });
      useReplacementBtn.disabled = !active || !selectedPath || selectedPath === replaceTargetPath;
    };
    const setReplaceMode = (targetPath, refCount = 0) => {
      replaceTargetPath = String(targetPath || '');
      if (replaceTargetPath) {
        const fileName = replaceTargetPath.split('/').pop() || replaceTargetPath;
        replaceBannerText.textContent = `Select a replacement image for ${fileName} (used in ${refCount} file${refCount === 1 ? '' : 's'})`;
        setTab('browse');
        setStatusMsg('Click a different image (or import one) to replace references and delete the old image.');
      } else {
        setStatusMsg('');
      }
      updateReplaceButtons();
    };
    replaceBannerCancelBtn.addEventListener('click', () => setReplaceMode(''));
    cancelReplaceBtn.addEventListener('click', () => setReplaceMode(''));

    const selectImage = (imgPath) => {
      selectedPath = imgPath;
      selectedUsageRefs = [];
      detailPath.textContent = imgPath;
      detailUsage.textContent = '';
      detailUsage.title = '';
      detailImg.removeAttribute('src');
      window.GM.data?.resolveAssetUrl?.(imgPath)?.then((url) => {
        if (url && selectedPath === imgPath) detailImg.src = url;
      })?.catch?.(() => {});
      detailBar.hidden = false;
      updateReplaceButtons();
      grid.querySelectorAll('.portrait-picker-card').forEach((card) => {
        card.classList.toggle('is-selected', card.dataset.path === imgPath);
      });
      if (typeof window.GM.data?.findImageReferences === 'function' && dataStatus.connected && !dataStatus.lanMode) {
        const seq = ++usageCheckSeq;
        detailUsage.textContent = 'Checking usage…';
        window.GM.data.findImageReferences(imgPath).then((refs) => {
          if (seq !== usageCheckSeq || selectedPath !== imgPath) return;
          selectedUsageRefs = Array.isArray(refs) ? refs : [];
          if (!selectedUsageRefs.length) {
            detailUsage.textContent = 'Not referenced in .md/.json files';
            detailUsage.title = '';
          } else {
            const total = selectedUsageRefs.length;
            detailUsage.textContent = `Used in ${total} file${total === 1 ? '' : 's'}`;
            detailUsage.title = selectedUsageRefs.map((r) => r.path).join('\n');
          }
        }).catch(() => {
          if (seq !== usageCheckSeq || selectedPath !== imgPath) return;
          detailUsage.textContent = '';
        });
      }
    };

    const copyText = async (text, label) => {
      try {
        await navigator.clipboard.writeText(text);
        setStatusMsg(`Copied ${label}`);
        return;
      } catch {
        try {
          const ta = document.createElement('textarea');
          ta.value = text;
          ta.setAttribute('readonly', '');
          ta.style.position = 'fixed';
          ta.style.opacity = '0';
          dialog.appendChild(ta);
          ta.select();
          const ok = document.execCommand('copy');
          ta.remove();
          if (ok) {
            setStatusMsg(`Copied ${label}`);
            return;
          }
        } catch {}
        setStatusMsg(`Could not copy ${label}`, true);
      }
    };

    copyPathBtn.addEventListener('click', () => {
      if (selectedPath) copyText(selectedPath, 'path');
    });
    const copyImageMarkup = (format) => {
      if (!selectedPath) return;
      const filename = selectedPath.split('/').pop() || 'image';
      const label = format === 'markdown' ? 'Markdown' : 'HTML';
      const loadedDims = detailImg.complete && detailImg.naturalWidth > 0 && detailImg.naturalHeight > 0
        ? { width: detailImg.naturalWidth, height: detailImg.naturalHeight }
        : null;
      if (loadedDims) {
        copyText(formatImageMarkup(selectedPath, filename, loadedDims, format), label);
        return;
      }
      buildInsertedImageMarkup(selectedPath, filename, { format }).then((markup) => {
        copyText(markup, label);
      });
    };
    copyHtmlBtn.addEventListener('click', () => copyImageMarkup('html'));
    copyMdBtn.addEventListener('click', () => copyImageMarkup('markdown'));

    renameImgBtn.addEventListener('click', async () => {
      if (!selectedPath || !canImport) return;
      const currentName = selectedPath.split('/').pop() || selectedPath;
      const nextName = await showAppPrompt({ title: 'Rename image', label: 'New filename', value: currentName, confirmLabel: 'Rename' });
      if (nextName === null) return;
      const trimmed = String(nextName).trim();
      if (!trimmed || trimmed === currentName) return;
      renameImgBtn.disabled = true;
      deleteImgBtn.disabled = true;
      setStatusMsg('Renaming image and updating references…');
      try {
        const result = await window.GM.data.renameImageFile(selectedPath, trimmed);
        const newPath = result?.path || selectedPath;
        const updatedFiles = Number(result?.updatedFiles || 0);
        await loadImages();
        selectImage(newPath);
        if (updatedFiles > 0) {
          window.GM.sidebarData?.refreshActiveDocumentIfChanged?.()?.catch?.(() => {});
          sendToolsMessage({ type: 'gm-refresh-initiative-documents' });
        }
        const suffix = updatedFiles > 0
          ? ` (updated ${updatedFiles} file${updatedFiles === 1 ? '' : 's'})`
          : '';
        setStatusMsg(`Renamed to ${newPath}${suffix}`);
        window.GM.ui?.showToast?.(`Renamed to ${newPath}${suffix}`);
      } catch (error) {
        setStatusMsg(`Rename failed: ${error?.message || error}`, true);
      } finally {
        renameImgBtn.disabled = !canImport;
        deleteImgBtn.disabled = !canImport;
      }
    });

    useReplacementBtn.addEventListener('click', async () => {
      if (!replaceTargetPath || !selectedPath || selectedPath === replaceTargetPath || !canImport) return;
      const oldPath = replaceTargetPath;
      const newPath = selectedPath;
      useReplacementBtn.disabled = true;
      cancelReplaceBtn.disabled = true;
      replaceBannerCancelBtn.disabled = true;
      setStatusMsg('Replacing image references and deleting old image…');
      try {
        const result = typeof window.GM.data?.replaceImageReferences === 'function'
          ? await window.GM.data.replaceImageReferences(oldPath, newPath)
          : { updatedFiles: 0, updatedReferences: 0 };
        await window.GM.data.removeFile(oldPath);
        const updatedFiles = Number(result?.updatedFiles || 0);
        setReplaceMode('');
        await loadImages();
        selectImage(newPath);
        if (updatedFiles > 0) {
          window.GM.sidebarData?.refreshActiveDocumentIfChanged?.()?.catch?.(() => {});
          sendToolsMessage({ type: 'gm-refresh-initiative-documents' });
        }
        const summary = `Replaced in ${updatedFiles} file${updatedFiles === 1 ? '' : 's'} and deleted ${oldPath}`;
        setStatusMsg(summary);
        window.GM.ui?.showToast?.(summary);
      } catch (error) {
        setStatusMsg(`Replace & delete failed: ${error?.message || error}`, true);
      } finally {
        cancelReplaceBtn.disabled = false;
        replaceBannerCancelBtn.disabled = false;
        updateReplaceButtons();
      }
    });

    deleteImgBtn.addEventListener('click', async () => {
      if (!selectedPath || !canImport) return;
      let refs = selectedUsageRefs;
      if (typeof window.GM.data?.findImageReferences === 'function' && dataStatus.connected && !dataStatus.lanMode) {
        try { refs = await window.GM.data.findImageReferences(selectedPath); } catch {}
      }
      const hasRefs = Boolean(refs && refs.length);
      const refWarning = hasRefs
        ? `\n\nReferenced in ${refs.length} file${refs.length === 1 ? '' : 's'}:\n${refs.slice(0, 8).map((r) => '• ' + r.path).join('\n')}${refs.length > 8 ? `\n…and ${refs.length - 8} more` : ''}`
        : '\n\nNo references found in .md or .json files.';
      if (hasRefs) {
        const choice = await showAppChoice({
          title: 'Delete image',
          message: `Delete ${selectedPath} from the data folder?${refWarning}`,
          choices: [
            { label: 'Cancel', value: 'cancel' },
            { label: 'Use another image…', value: 'replace', className: 'primary' },
            { label: 'Delete anyway', value: 'delete', className: 'danger' },
          ],
        });
        if (choice === 'replace') {
          setReplaceMode(selectedPath, refs.length);
          return;
        }
        if (choice !== 'delete') return;
      } else {
        const ok = await showAppConfirm({ title: 'Delete image', message: `Delete ${selectedPath} from the data folder?${refWarning}`, confirmLabel: 'Delete', danger: true });
        if (!ok) return;
      }
      const targetPath = selectedPath;
      renameImgBtn.disabled = true;
      deleteImgBtn.disabled = true;
      setStatusMsg('Deleting image…');
      try {
        await window.GM.data.removeFile(targetPath);
        selectedPath = '';
        detailBar.hidden = true;
        detailImg.removeAttribute('src');
        await loadImages();
        setStatusMsg(`Deleted ${targetPath}`);
        window.GM.ui?.showToast?.(`Deleted ${targetPath}`);
      } catch (error) {
        setStatusMsg(`Delete failed: ${error?.message || error}`, true);
      } finally {
        renameImgBtn.disabled = !canImport;
        deleteImgBtn.disabled = !canImport;
      }
    });

    browseTab.addEventListener('click', () => setTab('browse'));
    importTab.addEventListener('click', () => setTab('import'));
    closeBtn.addEventListener('click', closeDialog);
    doneBtn.addEventListener('click', closeDialog);
    dialog.addEventListener('cancel', (event) => {
      event.preventDefault();
      closeDialog();
    });
    dialog.addEventListener('click', (event) => {
      if (event.target === dialog) closeDialog();
    });

    let imageFolders = ['images'];
    let activeFolderFilter = '__all__';
    let selectedImportFolder = 'images';

    const openFolderMoveDialog = ({ title = 'Move to folder', folders = [], currentFolder = '' } = {}) => new Promise((resolve) => {
      document.getElementById('gmFolderMoveDialog')?.remove();
      const dlg = document.createElement('dialog');
      dlg.id = 'gmFolderMoveDialog';
      dlg.className = 'gm-modal-dialog';
      const form = document.createElement('form');
      form.className = 'gm-modal-form';
      form.method = 'dialog';
      const heading = document.createElement('h3');
      heading.className = 'gm-modal-title';
      heading.textContent = title;
      const list = document.createElement('div');
      list.className = 'gm-folder-tree-list';
      list.style.maxHeight = '42vh';
      let picked = currentFolder || folders[0] || '';
      const renderChoices = () => {
        list.replaceChildren();
        folders.forEach((folder) => {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'gm-folder-tree-item';
          const depth = Math.max(0, folder.split('/').length - 1);
          btn.style.setProperty('--depth', String(depth));
          if (folder === picked) btn.classList.add('is-active');
          const name = folder.split('/').pop() || folder;
          btn.textContent = `📁 ${name}${folder === currentFolder ? ' (current)' : ''}`;
          btn.addEventListener('click', () => { picked = folder; renderChoices(); });
          btn.addEventListener('dblclick', () => { dlg.close('ok'); });
          list.appendChild(btn);
        });
      };
      renderChoices();
      const actions = document.createElement('div');
      actions.className = 'gm-modal-actions';
      const cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.textContent = 'Cancel';
      cancelBtn.addEventListener('click', () => dlg.close('cancel'));
      const moveBtn = document.createElement('button');
      moveBtn.type = 'submit';
      moveBtn.className = 'primary';
      moveBtn.textContent = 'Move here';
      actions.append(cancelBtn, moveBtn);
      form.append(heading, list, actions);
      dlg.appendChild(form);
      dlg.addEventListener('close', () => {
        const result = dlg.returnValue === 'ok' ? picked : '';
        dlg.remove();
        resolve(result);
      });
      form.addEventListener('submit', (e) => { e.preventDefault(); dlg.close('ok'); });
      document.body.appendChild(dlg);
      dlg.showModal();
    });

    const moveImageToFolder = async (imgPath, targetFolder) => {
      if (!canImport || !imgPath || !targetFolder || typeof window.GM.data?.renameImageFile !== 'function') return;
      const cleanOld = String(imgPath).replace(/^data\//i, '');
      const fileName = cleanOld.split('/').pop();
      const oldParent = cleanOld.split('/').slice(0, -1).join('/');
      if (!fileName || oldParent === targetFolder) return;
      const destPath = `${targetFolder}/${fileName}`;
      try {
        const res = await window.GM.data.renameImageFile(cleanOld, destPath);
        const movedPath = res?.path || destPath;
        window.GM.ui?.showToast?.(`Moved to ${targetFolder}/${res?.updatedFiles ? ` (updated ${res.updatedFiles} file${res.updatedFiles === 1 ? '' : 's'})` : ''}`);
        selectedPath = movedPath;
        await loadImages();
        selectImage(movedPath);
      } catch (error) {
        window.GM.ui?.showToast?.(`Could not move image: ${error?.message || error}`);
      }
    };

    moveImgBtn.addEventListener('click', async () => {
      if (!selectedPath) return;
      const currentFolder = selectedPath.replace(/^data\//i, '').split('/').slice(0, -1).join('/') || 'images';
      const dest = await openFolderMoveDialog({
        title: `Move ${selectedPath.split('/').pop()}`,
        folders: imageFolders,
        currentFolder,
      });
      if (dest && dest !== currentFolder) await moveImageToFolder(selectedPath, dest);
    });

    const moveFolderToParent = async (oldFolder, targetParent) => {
      if (!canImport || !oldFolder || !targetParent || typeof window.GM.data?.moveDirectory !== 'function') return;
      if (oldFolder === 'images' || !oldFolder.startsWith('images/')) return;
      if (targetParent !== 'images' && !targetParent.startsWith('images/')) return;
      if (targetParent === oldFolder || targetParent.startsWith(`${oldFolder}/`)) return;
      const folderName = oldFolder.split('/').pop();
      const oldParent = oldFolder.split('/').slice(0, -1).join('/');
      if (oldParent === targetParent) return;
      try {
        const res = await window.GM.data.moveDirectory(oldFolder, targetParent);
        const newPath = res?.path || `${targetParent}/${folderName}`;
        if (activeFolderFilter === oldFolder) activeFolderFilter = newPath;
        else if (activeFolderFilter.startsWith(`${oldFolder}/`)) activeFolderFilter = `${newPath}${activeFolderFilter.slice(oldFolder.length)}`;
        if (selectedImportFolder === oldFolder) selectedImportFolder = newPath;
        else if (selectedImportFolder.startsWith(`${oldFolder}/`)) selectedImportFolder = `${newPath}${selectedImportFolder.slice(oldFolder.length)}`;
        if (selectedPath === oldFolder || selectedPath.startsWith(`${oldFolder}/`)) {
          selectedPath = `${newPath}${selectedPath.slice(oldFolder.length)}`;
        }
        window.GM.ui?.showToast?.(`Moved folder to ${targetParent}/${res?.updatedFiles ? ` (updated ${res.updatedFiles} file${res.updatedFiles === 1 ? '' : 's'})` : ''}`);
        await loadImages();
        if (selectedPath) selectImage(selectedPath);
      } catch (error) {
        window.GM.ui?.showToast?.(`Could not move folder: ${error?.message || error}`);
      }
    };

    moveFolderBtn.addEventListener('click', async () => {
      if (!canImport || activeFolderFilter === '__all__' || activeFolderFilter === 'images' || !activeFolderFilter.startsWith('images/')) return;
      const oldFolder = activeFolderFilter;
      const oldParent = oldFolder.split('/').slice(0, -1).join('/');
      const validTargets = imageFolders.filter((f) => f !== oldFolder && !f.startsWith(`${oldFolder}/`));
      const dest = await openFolderMoveDialog({
        title: `Move folder “${oldFolder.split('/').pop()}”`,
        folders: validTargets,
        currentFolder: oldParent,
      });
      if (dest && dest !== oldParent) await moveFolderToParent(oldFolder, dest);
    });

    const renderFolderTree = (sorted) => {
      moveFolderBtn.disabled = !canImport || activeFolderFilter === '__all__' || activeFolderFilter === 'images' || !activeFolderFilter.startsWith('images/');
      folderTreeList.replaceChildren();
      const addTreeItem = (label, value, depth, allowDrop) => {
        const item = document.createElement('button');
        item.type = 'button';
        item.className = 'gm-folder-tree-item';
        item.style.setProperty('--depth', String(depth));
        item.dataset.folder = value;
        if (value === activeFolderFilter) item.classList.add('is-active');
        item.textContent = label;
        item.addEventListener('click', () => {
          activeFolderFilter = value;
          folderSelect.value = value;
          if (value !== '__all__') {
            selectedImportFolder = value;
            importFolderSelect.value = value;
          }
          renderFolderTree(imageFolders);
          renderGrid();
        });
        const isMovableFolder = allowDrop && canImport && value !== 'images' && value.startsWith('images/');
        if (isMovableFolder) {
          item.draggable = true;
          item.title = 'Drag to move this folder inside another folder';
          item.addEventListener('dragstart', (event) => {
            event.dataTransfer?.setData('text/gm-folder-path', value);
            if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move';
          });
        }
        if (allowDrop && canImport) {
          item.addEventListener('dragover', (event) => {
            event.preventDefault();
            item.classList.add('is-drop-target');
          });
          item.addEventListener('dragleave', () => item.classList.remove('is-drop-target'));
          item.addEventListener('drop', async (event) => {
            event.preventDefault();
            item.classList.remove('is-drop-target');
            const draggedFolder = event.dataTransfer?.getData('text/gm-folder-path') || '';
            if (draggedFolder) {
              await moveFolderToParent(draggedFolder, value);
              return;
            }
            const draggedPath = event.dataTransfer?.getData('text/gm-image-path') || '';
            if (draggedPath) await moveImageToFolder(draggedPath, value);
          });
        }
        folderTreeList.appendChild(item);
      };
      addTreeItem('🗂 All images', '__all__', 0, false);
      sorted.forEach((folder) => {
        const depth = Math.max(0, folder.split('/').length - 1);
        const name = folder.split('/').pop() || folder;
        addTreeItem(`📁 ${name}`, folder, depth, true);
      });
    };

    const syncImageFolderSelects = () => {
      const sorted = [...new Set(['images', ...imageFolders])].sort((a, b) => a.localeCompare(b));
      imageFolders = sorted;
      folderSelect.replaceChildren(new Option('All image folders', '__all__'));
      sorted.forEach((folder) => {
        folderSelect.appendChild(new Option(`${folder}/`, folder));
      });
      folderSelect.value = (activeFolderFilter === '__all__' || sorted.includes(activeFolderFilter)) ? activeFolderFilter : '__all__';
      activeFolderFilter = folderSelect.value;

      importFolderSelect.replaceChildren();
      sorted.forEach((folder) => {
        importFolderSelect.appendChild(new Option(`${folder}/`, folder));
      });
      importFolderSelect.value = sorted.includes(selectedImportFolder) ? selectedImportFolder : 'images';
      selectedImportFolder = importFolderSelect.value;
      renderFolderTree(sorted);
    };

    const collectSubfolders = async (rootDir) => {
      const found = new Set([rootDir]);
      if (typeof window.GM.data?.listDirectoryEntries !== 'function') return [...found];
      const walk = async (dir) => {
        let entries = [];
        try { entries = (await window.GM.data.listDirectoryEntries(dir)) || []; } catch { return; }
        for (const entry of entries) {
          if (entry?.kind === 'directory' && entry.path) {
            const norm = String(entry.path).replace(/^data\//i, '').replace(/\/+$/, '');
            if (norm && !found.has(norm)) {
              found.add(norm);
              await walk(norm);
            }
          }
        }
      };
      await walk(rootDir);
      return [...found];
    };

    const createImageSubfolder = async () => {
      if (!canImport || typeof window.GM.data?.createDirectory !== 'function') return;
      const base = (activeFolderFilter !== '__all__' ? activeFolderFilter : selectedImportFolder) || 'images';
      const rawName = await showAppPrompt({
        title: 'New image folder',
        label: `New subfolder inside ${base}/`,
        placeholder: 'e.g. dungeons or portraits',
        confirmLabel: 'Create folder',
      });
      const cleaned = slugifyName(rawName);
      if (!rawName || !String(rawName).trim() || !cleaned) return;
      const newFolder = `${base}/${cleaned}`;
      try {
        await window.GM.data.createDirectory(newFolder);
        if (!imageFolders.includes(newFolder)) imageFolders.push(newFolder);
        activeFolderFilter = newFolder;
        selectedImportFolder = newFolder;
        syncImageFolderSelects();
        renderGrid();
      } catch (error) {
        window.GM.ui?.showToast?.(`Could not create folder: ${error?.message || error}`);
      }
    };

    folderSelect.addEventListener('change', () => {
      activeFolderFilter = folderSelect.value || '__all__';
      if (activeFolderFilter !== '__all__') {
        selectedImportFolder = activeFolderFilter;
        importFolderSelect.value = activeFolderFilter;
      }
      renderGrid();
    });
    importFolderSelect.addEventListener('change', () => {
      selectedImportFolder = importFolderSelect.value || 'images';
    });
    newFolderBtn.addEventListener('click', createImageSubfolder);
    importNewFolderBtn.addEventListener('click', createImageSubfolder);

    const renderGrid = () => {
      const q = String(searchInput.value || '').trim().toLowerCase();
      let filtered = allImages;
      if (activeFolderFilter !== '__all__') {
        const prefix = `${activeFolderFilter}/`;
        filtered = filtered.filter((p) => p.startsWith(prefix));
      }
      if (q) filtered = filtered.filter((p) => p.toLowerCase().includes(q));
      grid.replaceChildren();
      if (!filtered.length) {
        emptyMsg.textContent = !dataStatus.connected
          ? 'Connect a data folder to view images.'
          : (allImages.length
            ? 'No images match that filter.'
            : 'No images found in the current data folder. Switch to "Import new" to add one.');
        emptyMsg.hidden = false;
        return;
      }
      emptyMsg.hidden = true;
      filtered.forEach((imgPath) => {
        const card = document.createElement('button');
        card.type = 'button';
        card.className = 'portrait-picker-card';
        card.dataset.path = imgPath;
        if (imgPath === selectedPath) card.classList.add('is-selected');
        card.title = imgPath;

        const img = document.createElement('img');
        img.alt = '';
        img.loading = 'lazy';
        window.GM.data?.resolveAssetUrl?.(imgPath)?.then((url) => {
          if (url) img.src = url;
        })?.catch?.(() => {});

        const label = document.createElement('span');
        label.className = 'portrait-picker-card-name';
        label.textContent = imgPath.split('/').pop() || imgPath;

        card.append(img, label);
        if (canImport) {
          card.draggable = true;
          card.addEventListener('dragstart', (event) => {
            event.dataTransfer?.setData('text/gm-image-path', imgPath);
            if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move';
          });
        }
        card.addEventListener('click', () => selectImage(imgPath));
        if (isSinglePickerMode) {
          card.addEventListener('dblclick', () => {
            onSelect(imgPath);
            closeDialog();
          });
        }
        grid.appendChild(card);
      });
    };

    const loadImages = async () => {
      if (!dataStatus.connected) {
        allImages = [];
        searchInput.hidden = true;
        syncImageFolderSelects();
        renderGrid();
        return;
      }
      try {
        const files = (await window.GM.data?.listFiles?.()) || [];
        allImages = files
          .filter((p) => /\.(png|jpe?g|webp|gif|svg|avif)$/i.test(String(p || '')))
          .sort((a, b) => {
            const aInImages = /^images\//i.test(a) ? 0 : 1;
            const bInImages = /^images\//i.test(b) ? 0 : 1;
            if (aInImages !== bInImages) return aInImages - bInImages;
            return a.localeCompare(b);
          });
        const discovered = new Set(['images', ...(await collectSubfolders('images'))]);
        allImages.forEach((imgPath) => {
          const clean = String(imgPath).replace(/^data\//i, '');
          if (!/^images\//i.test(clean)) return;
          const parts = clean.split('/');
          parts.pop();
          for (let i = 1; i <= parts.length; i += 1) {
            discovered.add(parts.slice(0, i).join('/'));
          }
        });
        imageFolders = [...discovered];
        syncImageFolderSelects();
        searchInput.hidden = allImages.length <= 4;
        renderGrid();
      } catch (error) {
        emptyMsg.textContent = `Could not load images: ${error?.message || error}`;
        emptyMsg.hidden = false;
      }
    };

    searchInput.addEventListener('input', renderGrid);

    const acceptImportFile = (file) => {
      if (!canImport) {
        setStatusMsg('Connect a writable local data folder to import new images.', true);
        return;
      }
      if (!file || !String(file.type || '').toLowerCase().startsWith('image/')) {
        setStatusMsg('Please choose a valid image file.', true);
        return;
      }
      pendingFile = file;
      if (pendingPreviewUrl) URL.revokeObjectURL(pendingPreviewUrl);
      pendingPreviewUrl = URL.createObjectURL(file);
      previewImg.src = pendingPreviewUrl;
      const origName = String(file.name || 'image.png').split(/[\\/]/).pop();
      const dot = origName.lastIndexOf('.');
      const ext = dot > 0 ? origName.slice(dot).toLowerCase() : '.png';
      const base = slugifyName(suggestedBaseName || (dot > 0 ? origName.slice(0, dot) : origName));
      nameInput.value = `${base}${ext}`;
      infoText.textContent = `${origName} · ${formatBytes(file.size)}`;
      previewImg.onload = () => {
        infoText.textContent = `${origName} · ${previewImg.naturalWidth}×${previewImg.naturalHeight} · ${formatBytes(file.size)}`;
      };
      previewBox.hidden = false;
      confirmImportBtn.disabled = false;
      setStatusMsg('');
    };

    if (canImport) {
      dropzone.addEventListener('click', () => fileInput.click());
      dropzone.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          fileInput.click();
        }
      });
      dropzone.addEventListener('dragover', (event) => {
        event.preventDefault();
        dropzone.classList.add('is-dragover');
      });
      dropzone.addEventListener('dragleave', () => dropzone.classList.remove('is-dragover'));
      dropzone.addEventListener('drop', (event) => {
        event.preventDefault();
        dropzone.classList.remove('is-dragover');
        const file = event.dataTransfer?.files?.[0];
        if (file) acceptImportFile(file);
      });
      fileInput.addEventListener('change', () => {
        const file = fileInput.files?.[0];
        if (file) acceptImportFile(file);
        fileInput.value = '';
      });
    } else {
      dropzone.setAttribute('aria-disabled', 'true');
      dropzone.style.cursor = 'not-allowed';
      dropzone.style.opacity = '0.7';
    }

    confirmImportBtn.addEventListener('click', async () => {
      if (!canImport || !pendingFile) return;
      confirmImportBtn.disabled = true;
      setStatusMsg('Importing image…');
      try {
        let finalName = String(nameInput.value || '').trim().replace(/[\\/]/g, '-');
        if (!finalName) finalName = pendingFile.name || 'image.png';
        const origDot = String(pendingFile.name || '').lastIndexOf('.');
        const origExt = origDot > 0 ? pendingFile.name.slice(origDot).toLowerCase() : '.png';
        if (!/\.[a-z0-9]{2,5}$/i.test(finalName)) finalName += origExt;
        const fileToImport = finalName === pendingFile.name
          ? pendingFile
          : new File([pendingFile], finalName, { type: pendingFile.type || 'image/png' });
        const importedPath = await window.GM.data.importImageFile(fileToImport, { folder: selectedImportFolder || 'images' });
        pendingFile = null;
        if (pendingPreviewUrl) {
          URL.revokeObjectURL(pendingPreviewUrl);
          pendingPreviewUrl = '';
        }
        previewBox.hidden = true;
        previewImg.removeAttribute('src');
        if (isSinglePickerMode) {
          onSelect(importedPath);
          window.GM.ui?.showToast?.(`Imported ${importedPath}`);
          closeDialog();
          return;
        }
        await loadImages();
        setTab('browse');
        selectImage(importedPath);
        setStatusMsg(`Imported ${importedPath}`);
        window.GM.ui?.showToast?.(`Imported ${importedPath}`);
      } catch (error) {
        setStatusMsg(`Import failed: ${error?.message || error}`, true);
        confirmImportBtn.disabled = false;
      }
    });

    dialog.showModal();
    await loadImages();
    if (selectedPath && allImages.includes(selectedPath)) selectImage(selectedPath);
  }

  function openStatusIndexManager() {
    const loadDraft = async () => {
      await window.GM.statuses?.readyPromise;
      return (window.GM.statuses?.getAll?.() || []).map((item) => ({
        ...item,
        sources: Array.isArray(item.sources) ? item.sources.map((s) => ({ ...s })) : [],
      }));
    };

    const wrap = document.createElement('div');
    wrap.className = 'status-manager';

    const toolbar = document.createElement('div');
    toolbar.className = 'status-manager-toolbar';
    const newBtn = document.createElement('button');
    newBtn.type = 'button';
    newBtn.className = 'status-mgr-btn';
    newBtn.textContent = '+ New Status';
    const saveBtn = document.createElement('button');
    saveBtn.type = 'button';
    saveBtn.className = 'status-mgr-btn is-primary';
    saveBtn.textContent = 'Save statuses.json';
    const downloadBtn = document.createElement('button');
    downloadBtn.type = 'button';
    downloadBtn.className = 'status-mgr-btn';
    downloadBtn.textContent = 'Download JSON';
    const stateNote = document.createElement('span');
    stateNote.className = 'status-manager-note';
    toolbar.append(newBtn, saveBtn, downloadBtn, stateNote);

    const layout = document.createElement('div');
    layout.className = 'status-manager-layout';
    const listPane = document.createElement('div');
    listPane.className = 'status-manager-list';
    const formPane = document.createElement('div');
    formPane.className = 'status-manager-form';
    layout.append(listPane, formPane);
    wrap.append(toolbar, layout);

    let items = [];
    let selectedIndex = 0;
    let dirty = false;

    const updateStateNote = () => {
      const status = window.GM.data?.getStatus?.() || {};
      const writable = Boolean(status.connected && !status.readOnly);
      saveBtn.disabled = !writable;
      stateNote.textContent = !writable
        ? 'Read-only / disconnected — use Download JSON'
        : (dirty ? 'Unsaved changes' : `${items.length} statuses`);
    };

    const slugify = (val) => String(val || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');

    const buildPayload = () => ({
      version: 1,
      generatedFrom: 'data/index.json#entries.status_conditions',
      statuses: items.map((item) => {
        const cleanSources = (Array.isArray(item.sources) ? item.sources : [])
          .map((s) => {
            const src = String(s?.source || '').trim();
            if (!src) return null;
            const book = String(s?.book || src.split('/')[0] || '').trim();
            return { book, source: src };
          })
          .filter(Boolean);
        const primary = String(item.defaultSource || cleanSources[0]?.source || '').trim();
        const out = {
          id: slugify(item.id || item.label) || 'status',
          label: String(item.label || item.id || 'Status').trim(),
          category: String(item.category || 'condition').trim().toLowerCase(),
          icon: String(item.icon || '•').trim(),
          stackable: Boolean(item.stackable),
          summary: String(item.summary || '').trim(),
          defaultSource: primary,
          sources: cleanSources.length ? cleanSources : (primary ? [{ book: primary.split('/')[0], source: primary }] : []),
        };
        if (item.escalatesTo) out.escalatesTo = item.escalatesTo;
        return out;
      }),
    });

    const renderList = () => {
      listPane.replaceChildren();
      items.forEach((item, idx) => {
        const row = document.createElement('button');
        row.type = 'button';
        row.className = `status-mgr-row${idx === selectedIndex ? ' is-selected' : ''}`;
        const title = document.createElement('span');
        title.className = 'status-mgr-row-title';
        title.textContent = `${item.icon || '•'} ${item.label || item.id}`;
        const meta = document.createElement('span');
        meta.className = 'status-mgr-row-meta';
        meta.textContent = item.id === 'shaken' ? 'Pinned' : (item.category || 'condition');
        row.append(title, meta);
        row.addEventListener('click', () => {
          selectedIndex = idx;
          renderList();
          renderForm();
        });
        listPane.appendChild(row);
      });
    };

    const renderForm = () => {
      formPane.replaceChildren();
      const item = items[selectedIndex];
      if (!item) {
        const empty = document.createElement('p');
        empty.className = 'status-mgr-empty';
        empty.textContent = 'Select a status to edit or click "+ New Status".';
        formPane.appendChild(empty);
        return;
      }

      const makeField = (labelText, inputEl) => {
        const field = document.createElement('label');
        field.className = 'status-mgr-field';
        const span = document.createElement('span');
        span.textContent = labelText;
        field.append(span, inputEl);
        return field;
      };

      const labelInput = document.createElement('input');
      labelInput.type = 'text';
      labelInput.value = item.label || '';
      labelInput.addEventListener('input', () => {
        item.label = labelInput.value;
        if (!item._idEdited) item.id = slugify(labelInput.value);
        dirty = true;
        renderList();
        updateStateNote();
      });

      const idInput = document.createElement('input');
      idInput.type = 'text';
      idInput.value = item.id || '';
      idInput.addEventListener('input', () => {
        item._idEdited = true;
        item.id = slugify(idInput.value);
        dirty = true;
        updateStateNote();
      });

      const iconInput = document.createElement('input');
      iconInput.type = 'text';
      iconInput.value = item.icon || '•';
      iconInput.addEventListener('input', () => {
        item.icon = iconInput.value || '•';
        dirty = true;
        renderList();
        updateStateNote();
      });

      const categoryInput = document.createElement('input');
      categoryInput.type = 'text';
      categoryInput.setAttribute('list', 'statusManagerCategories');
      categoryInput.value = item.category || 'condition';
      const datalist = document.createElement('datalist');
      datalist.id = 'statusManagerCategories';
      ['condition', 'damage', 'restraint', 'fatigue', 'fear', 'setting'].forEach((cat) => {
        const opt = document.createElement('option');
        opt.value = cat;
        datalist.appendChild(opt);
      });
      categoryInput.addEventListener('input', () => {
        item.category = categoryInput.value.trim().toLowerCase() || 'condition';
        dirty = true;
        renderList();
        updateStateNote();
      });

      const stackWrap = document.createElement('label');
      stackWrap.className = 'status-mgr-checkbox';
      const stackInput = document.createElement('input');
      stackInput.type = 'checkbox';
      stackInput.checked = Boolean(item.stackable);
      stackInput.addEventListener('change', () => {
        item.stackable = stackInput.checked;
        dirty = true;
        updateStateNote();
      });
      stackWrap.append(stackInput, document.createTextNode(' Stackable (shows − / + count controls)'));

      const summaryInput = document.createElement('textarea');
      summaryInput.rows = 3;
      summaryInput.value = item.summary || '';
      summaryInput.addEventListener('input', () => {
        item.summary = summaryInput.value;
        dirty = true;
        updateStateNote();
      });

      const sourceInput = document.createElement('textarea');
      sourceInput.rows = 2;
      sourceInput.placeholder = 'swade/93?highlight=SHAKEN (one per line for extra books)';
      const initialSources = (Array.isArray(item.sources) && item.sources.length)
        ? item.sources.map((s) => s.source)
        : (item.defaultSource ? [item.defaultSource] : []);
      sourceInput.value = initialSources.join('\n');
      sourceInput.addEventListener('input', () => {
        const lines = sourceInput.value.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
        item.defaultSource = lines[0] || '';
        item.sources = lines.map((src) => ({ book: src.split('/')[0] || '', source: src }));
        dirty = true;
        updateStateNote();
      });

      const rowActions = document.createElement('div');
      rowActions.className = 'status-mgr-row-actions';
      const upBtn = document.createElement('button');
      upBtn.type = 'button'; upBtn.className = 'status-mgr-btn'; upBtn.textContent = 'Move Up';
      upBtn.disabled = selectedIndex <= 0;
      upBtn.addEventListener('click', () => {
        if (selectedIndex <= 0) return;
        const tmp = items[selectedIndex - 1];
        items[selectedIndex - 1] = items[selectedIndex];
        items[selectedIndex] = tmp;
        selectedIndex -= 1;
        dirty = true;
        renderList(); renderForm(); updateStateNote();
      });
      const downBtn = document.createElement('button');
      downBtn.type = 'button'; downBtn.className = 'status-mgr-btn'; downBtn.textContent = 'Move Down';
      downBtn.disabled = selectedIndex >= items.length - 1;
      downBtn.addEventListener('click', () => {
        if (selectedIndex >= items.length - 1) return;
        const tmp = items[selectedIndex + 1];
        items[selectedIndex + 1] = items[selectedIndex];
        items[selectedIndex] = tmp;
        selectedIndex += 1;
        dirty = true;
        renderList(); renderForm(); updateStateNote();
      });
      const deleteBtn = document.createElement('button');
      deleteBtn.type = 'button'; deleteBtn.className = 'status-mgr-btn is-danger'; deleteBtn.textContent = 'Delete';
      deleteBtn.addEventListener('click', async () => {
        if (!await showAppConfirm({ title: 'Delete status', message: `Delete status "${item.label || item.id}"?`, confirmLabel: 'Delete', danger: true })) return;
        items.splice(selectedIndex, 1);
        selectedIndex = Math.max(0, Math.min(selectedIndex, items.length - 1));
        dirty = true;
        renderList(); renderForm(); updateStateNote();
      });
      rowActions.append(upBtn, downBtn, deleteBtn);

      const grid = document.createElement('div');
      grid.className = 'status-mgr-grid';
      grid.append(
        makeField('Label', labelInput),
        makeField('ID', idInput),
        makeField('Icon', iconInput),
        makeField('Category', categoryInput),
      );
      formPane.append(
        grid,
        datalist,
        stackWrap,
        makeField('1–2 Line Summary', summaryInput),
        makeField('Rulebook Source(s) — first is default', sourceInput),
        rowActions,
      );
    };

    newBtn.addEventListener('click', () => {
      const next = {
        id: `custom_status_${items.length + 1}`,
        label: 'New Status',
        category: 'condition',
        icon: '•',
        stackable: false,
        summary: '',
        defaultSource: '',
        sources: [],
        _idEdited: false,
      };
      items.push(next);
      selectedIndex = items.length - 1;
      dirty = true;
      renderList(); renderForm(); updateStateNote();
    });

    downloadBtn.addEventListener('click', () => {
      const text = `${JSON.stringify(buildPayload(), null, 2)}\n`;
      const blob = new Blob([text], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'statuses.json';
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    });

    saveBtn.addEventListener('click', async () => {
      const status = window.GM.data?.getStatus?.() || {};
      if (!status.connected || status.readOnly) {
        showAppAlert('Connect a writable data folder first, or use Download JSON.');
        return;
      }
      saveBtn.disabled = true;
      try {
        const text = `${JSON.stringify(buildPayload(), null, 2)}\n`;
        await window.GM.data.writeFile('statuses.json', text);
        await window.GM.statuses?.reload?.();
        sendToolsMessage({ type: 'gm-status-catalog-updated' });
        const panelBody = dom.sidebarCurrentPanelBodyEl;
        if (panelBody) { panelBody.dataset.rendered = 'false'; renderCurrentPanel(); }
        dirty = false;
        showToast?.('Saved statuses.json');
      } catch (err) {
        showAppAlert(`Could not save statuses.json: ${err?.message || err}`);
      } finally {
        updateStateNote();
      }
    });

    window.GM.popup?.show?.({
      title: 'Status Index Manager',
      content: wrap,
      className: 'status-manager-popup',
      width: 920,
      resizable: true,
      y: 12,
      rootClass: 'status-manager-root',
    });

    loadDraft().then((loaded) => {
      items = loaded;
      selectedIndex = items.length ? 0 : -1;
      renderList();
      renderForm();
      updateStateNote();
    });
  }

  function toggleSidebarDataPopup() {
    if (typeof window.GM.settings?.open === 'function') {
      window.GM.settings.open('data');
      return;
    }
    const root = document.getElementById('gmPopupRoot');
    if (root && !root.hidden && root.querySelector('.sidebar-data-panel')) {
      window.GM.popup?.hide?.();
      return;
    }

    window.GM.popup?.show?.({
      title: 'Sidebar Data',
      content: renderSidebarDataPopup(),
      className: 'sidebar-data-popup',
      width: 420,
      y: 12,
      rootClass: 'sidebar-data-root',
    });
  }

  function stopPopupInteraction(el) {
    if (!el) return;
    const stop = (event) => {
      event.stopPropagation();
    };
    ['wheel', 'touchstart', 'touchmove', 'pointerdown', 'pointermove', 'scroll', 'click', 'mousedown', 'mouseup'].forEach((type) => {
      el.addEventListener(type, stop, { passive: true });
    });
  }

  function buildTabs() {
    if (!dom.tabsEl) return;

    dom.tabsEl.replaceChildren();
    const visible = getVisibleBookEntries();
    if (!visible.length) {
      const empty = document.createElement('span');
      empty.className = 'tabs-empty';
      empty.textContent = 'No books selected';
      dom.tabsEl.appendChild(empty);
      return;
    }

    visible.forEach(([tab]) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.tab = tab;
      dom.tabsEl.appendChild(button);

      button.addEventListener('click', () => {
        setWorkspaceMode('rulebooks');
        window.GM.pdfviewer?.setTabAndPage?.(tab, getDisplayPage(tab));
      });
    });

    updateTabButtonLabels();
    refreshLanPdfAvailability();
  }

  function buildPageButtons(tab) {
    if (!dom.pageLinksEl) return;

    const book = getBooks()[tab];
    if (!book) return;

    dom.pageLinksEl.replaceChildren();

    (book.pages || []).forEach((entry) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn page-link';
      btn.textContent = entry.label;
      btn.dataset.page = String(entry.page);

      btn.addEventListener('click', () => {
        setWorkspaceMode('rulebooks', { skipViewerRestore: true });
        window.GM.pdfviewer?.setTabAndPage?.(tab, Number(entry.page));
      });

      dom.pageLinksEl.appendChild(btn);
    });

    if (dom.tabsEl) {
      dom.tabsEl.classList.remove('books-inside-navigation');
    }

    window.GM.bookmarks?.render?.(tab, dom.pageLinksEl);
  }

  function applySidebarWidthFromState() {
    const uiConfig = getUIConfig();
    const state = getState();
    const def = Number(uiConfig.sidebarWidth?.default || 460);
    const min = Number(uiConfig.sidebarWidth?.min || 300);
    const max = Number(uiConfig.sidebarWidth?.max || 700);
    const width = Math.min(max, Math.max(min, Number(state.sidebarWidth) || def));

    document.documentElement.style.setProperty('--sidebar-width', `${width}px`);
    const sidebarEl = document.querySelector('.sidebar');
    if (sidebarEl) sidebarEl.style.flexBasis = `${width}px`;
  }

  function setupResizer() {
    if (!dom.sidebarResizerEl || dom.sidebarResizerEl.dataset.resizerBound === 'true') return;

    const uiConfig = getUIConfig();
    const state = getState();
    const min = Number(uiConfig.sidebarWidth?.min || 300);
    const max = Number(uiConfig.sidebarWidth?.max || 700);

    const drag = { active: false, startX: 0, startWidth: 0, pointerId: null };

    const onMove = (event) => {
      if (!drag.active) return;
      if (drag.pointerId !== null && event.pointerId !== drag.pointerId) return;
      const delta = event.clientX - drag.startX;
      const next = Math.min(max, Math.max(min, drag.startWidth + delta));
      state.sidebarWidth = next;
      document.documentElement.style.setProperty('--sidebar-width', `${next}px`);
      const sidebarEl = document.querySelector('.sidebar');
      if (sidebarEl) sidebarEl.style.flexBasis = `${next}px`;
    };

    const stop = (event) => {
      if (!drag.active) return;
      if (event && drag.pointerId !== null && event.pointerId !== drag.pointerId) return;
      drag.active = false;
      drag.pointerId = null;
      document.body.classList.remove('resizing');
      try {
        dom.sidebarResizerEl.releasePointerCapture?.(event?.pointerId);
      } catch {
        // ignore
      }
      window.GM.storage?.saveState?.();
    };

    dom.sidebarResizerEl.addEventListener('pointerdown', (event) => {
      if (event.pointerType === 'mouse' && event.button !== 0) return;
      event.preventDefault();
      const sidebarEl = document.querySelector('.sidebar');
      if (!sidebarEl) return;
      const rect = sidebarEl.getBoundingClientRect();
      drag.active = true;
      drag.pointerId = event.pointerId;
      drag.startX = event.clientX;
      drag.startWidth = rect.width;
      document.body.classList.add('resizing');
      dom.sidebarResizerEl.setPointerCapture?.(event.pointerId);
    });

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', stop);
    window.addEventListener('pointercancel', stop);
    window.addEventListener('pointerleave', stop);

    dom.sidebarResizerEl.dataset.resizerBound = 'true';
  }


  function isMobileSidebarViewport() {
    return window.matchMedia ? window.matchMedia('(max-width: 760px)').matches : window.innerWidth <= 760;
  }

  function setMobileSidebarOpen(open) {
    const app = document.querySelector('.app');
    if (!app) return;
    const next = Boolean(open) && isMobileSidebarViewport();
    const activeDocument = window.GM.sidebarData?.getActiveDocument?.();
    const useDocumentFullscreen = next && !window.matchMedia?.('(orientation: landscape)').matches;

    app.classList.toggle('mobile-sidebar-open', next);
    app.classList.toggle('mobile-entity-document-open', useDocumentFullscreen);
    document.body.classList.toggle('mobile-sidebar-open', next);

    let readerClose = document.getElementById('mobileDocumentReaderClose');
    if (!readerClose) {
      readerClose = document.createElement('button');
      readerClose.type = 'button';
      readerClose.id = 'mobileDocumentReaderClose';
      readerClose.className = 'mobile-document-reader-close';
      readerClose.textContent = '×';
      readerClose.setAttribute('aria-label', 'Close sidebar reader');
      readerClose.title = 'Close sidebar reader';
      readerClose.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        setMobileSidebarOpen(false);
      });
      document.body.appendChild(readerClose);
    }

    const toggle = document.getElementById('mobileSidebarToggle');
    if (toggle) {
      toggle.textContent = next ? '×' : '☰';
      toggle.setAttribute('aria-label', next ? 'Hide sidebar' : 'Show sidebar');
      toggle.title = next ? 'Hide sidebar' : 'Show sidebar';
      toggle.setAttribute('aria-expanded', next ? 'true' : 'false');
    }

    const backdrop = document.getElementById('mobileSidebarBackdrop');
    const readerCloseButton = document.getElementById('mobileDocumentReaderClose');
    if (readerCloseButton) {
      const fullReader = useDocumentFullscreen;
      readerCloseButton.hidden = !fullReader;
      readerCloseButton.setAttribute('aria-hidden', fullReader ? 'false' : 'true');
    }

    if (backdrop) {
      backdrop.classList.toggle('is-active', next);
      backdrop.setAttribute('aria-hidden', next ? 'false' : 'true');
    }

    if (!next) {
      app.classList.remove('mobile-entity-document-open');
    }
  }

  function setupMobileSidebar() {
    const app = document.querySelector('.app');
    const main = document.querySelector('.main');
    const switcher = main?.querySelector('.workspace-switcher');
    if (!app || !main || !switcher) return;

    let toggle = document.getElementById('mobileSidebarToggle');
    if (!toggle) {
      toggle = document.createElement('button');
      toggle.type = 'button';
      toggle.id = 'mobileSidebarToggle';
      toggle.className = 'icon-button mobile-sidebar-toggle';
      toggle.textContent = '☰';
      toggle.setAttribute('aria-label', 'Show sidebar');
      toggle.title = 'Show sidebar';
      toggle.setAttribute('aria-expanded', 'false');
      toggle.addEventListener('click', () => {
        setMobileSidebarOpen(!app.classList.contains('mobile-sidebar-open'));
      });
      switcher.insertBefore(toggle, switcher.firstChild);
    }

    let backdrop = document.getElementById('mobileSidebarBackdrop');
    if (!backdrop) {
      backdrop = document.createElement('div');
      backdrop.id = 'mobileSidebarBackdrop';
      backdrop.className = 'mobile-sidebar-backdrop';
      backdrop.hidden = true;
      backdrop.addEventListener('click', () => setMobileSidebarOpen(false));
      document.body.appendChild(backdrop);
    }

    // Keep the sidebar open while interacting with it in portrait mobile.
    // The backdrop remains the explicit outside-the-sidebar close action.


    setMobileSidebarOpen(false);

    const media = window.matchMedia ? window.matchMedia('(max-width: 760px)') : null;
    if (media && media.addEventListener && media.datasetBound !== 'true') {
      media.datasetBound = 'true';
      media.addEventListener('change', () => {
        if (!media.matches) setMobileSidebarOpen(false);
      });
    }

    window.GM.ui.setMobileSidebarOpen = setMobileSidebarOpen;
  }

  function init() {
    dom = {
      sidebarContentEl: document.getElementById('sidebarContent'),
      tabsEl: document.getElementById('tabs'),
      sidebarTabsEl: document.getElementById('sidebarTabs'),
      sidebarPanelsEl: document.getElementById('sidebarPanels'),
      sidebarRulesPanelEl: document.getElementById('sidebarRulesPanel'),
      sidebarRulesPanelBodyEl: document.getElementById('sidebarRulesPanelBody'),
      sidebarCurrentPanelEl: document.getElementById('sidebarCurrentPanel'),
      sidebarCurrentPanelBodyEl: document.getElementById('sidebarCurrentPanelBody'),
      sidebarSearchPanelEl: document.getElementById('sidebarSearchPanel'),
      sidebarSearchPanelBodyEl: document.getElementById('sidebarSearchPanelBody'),
      sidebarSearchResultsEl: document.getElementById('searchResults'),
      pageLinksEl: document.getElementById('pageLinks'),
      viewerTitleEl: document.getElementById('viewerTitle'),
      sidebarSearchEl: document.getElementById('sidebarSearch'),
      searchIncludeHiddenBooksEl: document.getElementById('searchIncludeHiddenBooks'),
      clearSidebarSearchEl: document.getElementById('clearSidebarSearch'),
      sidebarResizerEl: document.getElementById('sidebarResizer'),
      themeButtonEl: document.getElementById('themeButton'),
      siteSoundToggleEl: document.getElementById('siteSoundToggle'),
      bookVisibilityButtonEl: document.getElementById('bookVisibilityButton'),
    };

    document.addEventListener('scroll', rememberCurrentDocumentScroll, true);
    updateReadOnlyInterface();
    window.addEventListener('gm-data-connection-changed', updateReadOnlyInterface);
    if (!mapConnectionRelayBound) {
      window.addEventListener('gm-data-connection-changed', (event) => {
        const payload = { type: 'gm-data-connection-changed', status: event.detail || null };
        try { document.getElementById('mapFrame')?.contentWindow?.postMessage(payload, '*'); } catch {}
        try { if (isMapPopoutOpen()) mapPopoutWindow.postMessage(payload, '*'); } catch {}
      });
      mapConnectionRelayBound = true;
    }

    applyThemeMode();
    bindThemeMediaListener();
    bindSiteSoundToggle(dom.siteSoundToggleEl);

    buildTabs();
    renderSidebar();
    applySidebarWidthFromState();
    setupResizer();
    setupMobileSidebar();

    if (dom.themeButtonEl && dom.themeButtonEl.dataset.bound !== 'true') {
      dom.themeButtonEl.addEventListener('click', cycleThemeMode);
      dom.themeButtonEl.dataset.bound = 'true';
    }

    const rulebooksWorkspaceTab = document.getElementById('rulebooksWorkspaceTab');
    const toolsWorkspaceTab = document.getElementById('toolsWorkspaceTab');
    const mapWorkspaceTab = document.getElementById('mapWorkspaceTab');
    if (rulebooksWorkspaceTab && rulebooksWorkspaceTab.dataset.bound !== 'true') {
      rulebooksWorkspaceTab.addEventListener('click', () => setWorkspaceMode('rulebooks'));
      rulebooksWorkspaceTab.dataset.bound = 'true';
    }
    if (toolsWorkspaceTab && toolsWorkspaceTab.dataset.bound !== 'true') {
      toolsWorkspaceTab.addEventListener('click', () => setWorkspaceMode('tools'));
      toolsWorkspaceTab.dataset.bound = 'true';
    }
    if (mapWorkspaceTab && mapWorkspaceTab.dataset.bound !== 'true') {
      mapWorkspaceTab.addEventListener('click', () => setWorkspaceMode('map'));
      mapWorkspaceTab.dataset.bound = 'true';
    }
    const chatWorkspaceTab = document.getElementById('chatWorkspaceTab');
    if (chatWorkspaceTab && chatWorkspaceTab.dataset.bound !== 'true') {
      chatWorkspaceTab.addEventListener('click', () => setWorkspaceMode('chat'));
      chatWorkspaceTab.dataset.bound = 'true';
    }
    const chatPopoutButton = document.getElementById('chatPopoutButton');
    if (chatPopoutButton && chatPopoutButton.dataset.bound !== 'true') {
      chatPopoutButton.addEventListener('click', () => {
        if (isChatPopoutOpen()) closePopout(chatPopoutWindow);
        else openChatPopout();
      });
      chatPopoutButton.dataset.bound = 'true';
    }
    const mapPopoutButton = document.getElementById('mapPopoutButton');
    if (mapPopoutButton && mapPopoutButton.dataset.bound !== 'true') {
      mapPopoutButton.addEventListener('click', () => {
        if (isMapPopoutOpen()) closePopout(mapPopoutWindow);
        else openMapPopout();
      });
      mapPopoutButton.dataset.bound = 'true';
    }

    const displayPopoutButton = document.getElementById('displayPopoutButton');
    if (displayPopoutButton && displayPopoutButton.dataset.bound !== 'true') {
      displayPopoutButton.addEventListener('click', () => {
        if (isDisplayPopoutOpen()) closePopout(displayPopoutWindow);
        else openDisplayPopout();
      });
      displayPopoutButton.dataset.bound = 'true';
    }
    const toolsPopoutButton = document.getElementById('toolsPopoutButton');
    if (toolsPopoutButton && toolsPopoutButton.dataset.bound !== 'true') {
      toolsPopoutButton.addEventListener('click', () => {
        if (isToolsPopoutOpen()) closePopout(toolsPopoutWindow);
        else openToolsPopout();
      });
      toolsPopoutButton.dataset.bound = 'true';
    }
    const toolsFrame = document.getElementById('toolsFrame');
    const chatFrame = document.getElementById('chatFrame');
    if (!toolsReadyMessageBound) {
      window.addEventListener('message', (event) => {
        const isFrame = event.source === toolsFrame?.contentWindow || event.source === chatFrame?.contentWindow;
        const isPopout = event.source === toolsPopoutWindow;
        const isChatPopout = event.source === chatPopoutWindow;
        if (!isFrame && !isPopout && !isChatPopout) return;
        if (event.source === toolsFrame?.contentWindow && isToolsPopoutOpen()) return;
        if (event.data?.type === 'gm-tracker-updated') {
          updateTrackerInputs(event.data.key, event.data.value);
          return;
        }
        if (event.data?.type === 'gm-open-rules-reference') {
          const tab = String(event.data.tab || '');
          const page = Number(event.data.page);
          const highlightText = String(event.data.highlightText || '');
          if (!getBooks()[tab] || !Number.isFinite(page) || page < 1) return;
          setWorkspaceMode('rulebooks', { skipViewerRestore: true });
          Promise.resolve(window.GM.pdfviewer?.setTabAndPage?.(tab, page, { highlightText })).catch(() => {});
          return;
        }
        if (event.data?.type === 'gm-focus-search') {
          window.GM.search?.focusSearch?.();
          return;
        }
        if (event.data?.type !== 'gm-tools-ready') return;
        if (event.source === chatFrame?.contentWindow) {
          if (getState().workspaceMode === 'chat') event.source.postMessage({ type: 'gm-open-tool-panel', panel: 'chat' }, '*');
          return;
        }
        if (toolsDiceRollPending) {
          event.source.postMessage(toolsDiceRollPending, '*');
          toolsDiceRollPending = null;
        }
        if (toolsDocumentsRefreshPending || isPopout || isFrame) {
          toolsDocumentsRefreshPending = false;
          event.source.postMessage({ type: 'gm-refresh-initiative-documents' }, '*');
        }
        if (toolsResetPending) {
          toolsResetPending = false;
          event.source.postMessage({ type: 'gm-tools-reset' }, '*');
        }
        while (toolsPendingMessages.length) event.source.postMessage(toolsPendingMessages.shift(), '*');
      });
      toolsReadyMessageBound = true;
    }
    window.addEventListener('message', (event) => {
      if (event.source === toolsPopoutWindow && event.data?.type === 'gm-popout-return') {
        closePopout(toolsPopoutWindow);
      }
      if (event.source === chatPopoutWindow && event.data?.type === 'gm-popout-return') {
        closePopout(chatPopoutWindow);
      }
    });
    if (!trackerStorageListenerBound) {
      window.addEventListener('storage', (event) => {
        if (!event.key?.startsWith('gm_tracker_') || event.newValue === null) return;
        updateTrackerInputs(event.key.slice('gm_tracker_'.length), event.newValue);
      });
      trackerStorageListenerBound = true;
    }
    if (dom.bookVisibilityButtonEl && dom.bookVisibilityButtonEl.dataset.bound !== 'true') {
      dom.bookVisibilityButtonEl.addEventListener('click', toggleBookVisibilityPopup);
      dom.bookVisibilityButtonEl.dataset.bound = 'true';
    }

    const openPdfNativeButton = document.getElementById('openPdfNativeButton');
    if (openPdfNativeButton && openPdfNativeButton.dataset.bound !== 'true') {
      openPdfNativeButton.addEventListener('click', () => {
        window.GM.pdfviewer?.openActivePdfInBrowser?.();
      });
      openPdfNativeButton.dataset.bound = 'true';
    }

    // Separate control for expanding/collapsing the Pages / Bookmarks strip.
    if (dom.bookVisibilityButtonEl && dom.bookVisibilityButtonEl.parentElement) {
      let navToggle = document.getElementById('booksNavigationToggle');
      if (!navToggle) {
        navToggle = document.createElement('button');
        navToggle.type = 'button';
        navToggle.id = 'booksNavigationToggle';
        navToggle.className = 'books-navigation-toggle';
        navToggle.addEventListener('click', () => {
          const pageLinks = dom.pageLinksEl;
          if (!pageLinks) return;
          const expanded = !pageLinks.classList.contains('pages-bookmarks-collapsed');
          pageLinks.classList.toggle('pages-bookmarks-collapsed', expanded);
          pageLinks.classList.toggle('mobile-pages-collapsed', expanded);
          pageLinks.dataset.navigationExpanded = expanded ? 'false' : 'true';
          window.dispatchEvent(new CustomEvent('gm-navigation-state-changed'));
        });
        dom.bookVisibilityButtonEl.parentElement.insertBefore(navToggle, dom.bookVisibilityButtonEl.nextSibling);
      }

      const syncNavToggle = () => {
        const expanded = !dom.pageLinksEl?.classList.contains('pages-bookmarks-collapsed');
        const fill = expanded ? 'currentColor' : 'none';
        navToggle.innerHTML = `<svg class="nav-icon" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false"><path d="M6.5 4.5A2 2 0 0 1 8.5 2.5h7a2 2 0 0 1 2 2v17l-5.5-3.6L6.5 21.5z" fill="${fill}" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/></svg>`;
        navToggle.title = expanded ? 'Collapse pages and bookmarks' : 'Expand pages and bookmarks';
        navToggle.setAttribute('aria-label', navToggle.title);
        navToggle.setAttribute('aria-expanded', expanded ? 'true' : 'false');
      };
      syncNavToggle();
      window.addEventListener('gm-navigation-state-changed', syncNavToggle);
    }

    
    const initialTab = getCurrentTab();
    if (initialTab) {
      buildPageButtons(initialTab);
      setViewerTitle(initialTab, getDisplayPage(initialTab));
    }
    syncPopoutControls();
    const savedWorkspaceMode = ['tools', 'map', 'sessions', 'chat'].includes(getState().workspaceMode) ? getState().workspaceMode : 'rulebooks';
    if (savedWorkspaceMode !== 'chat' || window.GM.lan?.me) setWorkspaceMode(savedWorkspaceMode);
  }

  const statusRegistryState = {
    version: 1,
    statuses: [],
    byId: new Map(),
    loaded: false,
    loadingPromise: null,
  };

  function parseStatusSource(sourceStr) {
    const raw = String(sourceStr || '').trim();
    if (!raw) return null;
    const [pathPart, queryPart = ''] = raw.split('?');
    const match = pathPart.match(/^([^/]+)\/(\d+)$/);
    if (!match) return null;
    const params = new URLSearchParams(queryPart);
    return {
      tab: match[1],
      page: Number(match[2]),
      highlightText: params.get('highlight') || '',
    };
  }

  function applyLoadedStatusesPayload(payload) {
    const rawItems = Array.isArray(payload) ? payload : (Array.isArray(payload?.statuses) ? payload.statuses : []);
    const items = rawItems
      .filter((item) => item && item.id)
      .map((item) => ({
        ...item,
        id: String(item.id).trim().toLowerCase(),
        label: String(item.label || item.id).trim(),
        category: String(item.category || 'condition').trim().toLowerCase(),
        icon: String(item.icon || '•').trim(),
        stackable: Boolean(item.stackable),
        summary: String(item.summary || '').trim(),
        defaultSource: String(item.defaultSource || '').trim(),
        sources: Array.isArray(item.sources) ? item.sources.filter((s) => s && s.source) : [],
      }))
      .filter((item) => !['wounds', 'fatigued', 'fatigue'].includes(item.id));
    statusRegistryState.version = Number(payload?.version) || 1;
    statusRegistryState.statuses = items;
    statusRegistryState.byId = new Map(items.map((item) => [item.id, item]));
    statusRegistryState.loaded = true;
    return items;
  }

  async function loadStatusRegistry(force = false) {
    if (statusRegistryState.loaded && !force) return statusRegistryState.statuses;
    if (statusRegistryState.loadingPromise && !force) return statusRegistryState.loadingPromise;
    statusRegistryState.loadingPromise = (async () => {
      let text = '';
      try {
        if (window.GM.data?.getStatus?.().connected && window.GM.data?.readFile) {
          text = await window.GM.data.readFile('statuses.json');
        }
      } catch {}
      if (!text && !window.GM_LAN_MODE && window.GM.data?.getStatus?.().mode !== 'lan') {
        try {
          const response = await fetch(`data/statuses.json?t=${Date.now()}`, { cache: 'no-store' });
          if (response.ok) text = await response.text();
        } catch {}
      }
      if (!text) return statusRegistryState.statuses;
      try {
        const parsed = JSON.parse(text);
        return applyLoadedStatusesPayload(parsed);
      } catch (err) {
        console.warn('Failed to parse statuses.json', err);
        return statusRegistryState.statuses;
      } finally {
        statusRegistryState.loadingPromise = null;
      }
    })();
    return statusRegistryState.loadingPromise;
  }

  function openStatusRulebookSource(sourceStr) {
    const parsed = parseStatusSource(sourceStr);
    if (!parsed) return false;
    if (!getBooks()[parsed.tab] || !Number.isFinite(parsed.page) || parsed.page < 1) return false;
    setWorkspaceMode('rulebooks', { skipViewerRestore: true });
    Promise.resolve(window.GM.pdfviewer?.setTabAndPage?.(parsed.tab, parsed.page, { highlightText: parsed.highlightText })).catch(() => {});
    return true;
  }

  window.GM.statuses = {
    get readyPromise() { return loadStatusRegistry(false); },
    getAll: () => statusRegistryState.statuses.slice(),
    getById: (id) => statusRegistryState.byId.get(String(id || '').trim().toLowerCase()) || null,
    parseSource: parseStatusSource,
    openSource: openStatusRulebookSource,
    reload: () => loadStatusRegistry(true),
  };

  window.GM.tools = {
    sendMessage: sendToolsMessage,
    getWindow: getToolsTarget,
    showToast,
    isPopoutOpen: isToolsPopoutOpen,
    openPopout: openToolsPopout,
  };
  window.GM.map = {
    getWindow: () => isMapPopoutOpen() ? mapPopoutWindow : document.getElementById('mapFrame')?.contentWindow || null,
    isPopoutOpen: isMapPopoutOpen,
    openSavedMap(path) {
      const normalized = String(path || '').replace(/\\/g, '/').replace(/^\/+/, '').replace(/^data\//i, '');
      if (!/^maps\/[a-z0-9._/-]+\.json$/i.test(normalized) || normalized.split('/').includes('..')) {
        return Promise.reject(new Error('This map link is invalid.'));
      }
      try { localStorage.setItem('gm-map-pending-link-v1', normalized); }
      catch { return Promise.reject(new Error('Could not prepare the linked map.')); }
      setWorkspaceMode('map');
      const target = window.GM.map.getWindow();
      if (target?.GMMap?.openSavedScene) {
        localStorage.removeItem('gm-map-pending-link-v1');
        return Promise.resolve(target.GMMap.openSavedScene(normalized)).then((opened) => {
          if (!opened) throw new Error('Connect the data folder that contains this saved map.');
          return true;
        });
      }
      return Promise.resolve(true);
    },
  };
  function getWordAtPoint(clientX, clientY) {
    try {
      let node = null;
      let offset = 0;
      if (typeof document.caretRangeFromPoint === 'function') {
        const range = document.caretRangeFromPoint(clientX, clientY);
        node = range?.startContainer || null;
        offset = range?.startOffset || 0;
      } else if (typeof document.caretPositionFromPoint === 'function') {
        const pos = document.caretPositionFromPoint(clientX, clientY);
        node = pos?.offsetNode || null;
        offset = pos?.offset || 0;
      }
      if (!node || node.nodeType !== Node.TEXT_NODE) return '';
      const text = node.textContent || '';
      if (!text.trim()) return '';
      const wordChar = /[\p{L}\p{N}'’-]/u;
      let start = Math.min(offset, text.length);
      let end = start;
      while (start > 0 && wordChar.test(text[start - 1])) start -= 1;
      while (end < text.length && wordChar.test(text[end])) end += 1;
      return text.slice(start, end).replace(/^['’-]+|['’-]+$/g, '').trim();
    } catch {
      return '';
    }
  }

  function bindNoteTextContextMenu(panels, activeDocument) {
    if (!panels || !activeDocument) return;
    panels.addEventListener('contextmenu', (event) => {
      if (window.GM.lan?.me && window.GM.lan.me.role !== 'gm') return;
      if (event.target.closest('button, input, textarea, select')) return;
      const selected = String(window.getSelection?.()?.toString() || '').replace(/\s+/g, ' ').trim();
      const targetText = selected || getWordAtPoint(event.clientX, event.clientY);
      const docName = String(activeDocument.name || 'Untitled').trim();
      if (!targetText && !docName) return;

      event.preventDefault();
      event.stopPropagation();

      const wrap = document.createElement('div');
      wrap.className = 'capture-menu';
      const preview = document.createElement('div');
      preview.className = 'capture-menu-preview';
      const previewLabel = targetText || docName;
      preview.textContent = previewLabel.length <= 120 ? previewLabel : `${previewLabel.slice(0, 119)}…`;

      const actions = document.createElement('div');
      actions.className = 'capture-menu-actions';
      const shortTarget = targetText.length <= 36 ? targetText : `${targetText.slice(0, 35)}…`;
      const shortDoc = docName.length <= 36 ? docName : `${docName.slice(0, 35)}…`;

      const buttons = [];
      if (targetText) {
        buttons.push(['send-text', `Send “${shortTarget}” to Clue / Network…`]);
      }
      if (!targetText || targetText.toLowerCase() !== docName.toLowerCase()) {
        buttons.push(['send-doc', `Send “${shortDoc}” to Clue / Network…`]);
      }
      if (targetText) {
        buttons.push(['copy-text', 'Copy Text']);
      }
      buttons.push(['close', 'Close']);

      buttons.forEach(([action, label]) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.dataset.action = action;
        btn.textContent = label;
        actions.appendChild(btn);
      });

      wrap.append(preview, actions);
      wrap.addEventListener('click', async (clickEvent) => {
        const btn = clickEvent.target.closest('[data-action]');
        if (!btn) return;
        const action = btn.dataset.action;
        window.GM.popup?.hide?.();
        if (action === 'send-text') {
          const isPhrase = targetText.split(/\s+/).length > 4 || targetText.length > 60;
          sendToClues({
            kind: '',
            name: isPhrase ? `${targetText.slice(0, 59)}…` : targetText,
            summary: isPhrase ? targetText : '',
            notePath: activeDocument.path || '',
          });
        } else if (action === 'send-doc') {
          const docType = String(activeDocument.type || '').toLowerCase();
          const kind = docType === 'character' ? 'pc' : (docType === 'monster' ? 'monster' : '');
          sendToClues({
            kind,
            name: docName,
            notePath: activeDocument.path || '',
          });
        } else if (action === 'copy-text') {
          try { await navigator.clipboard.writeText(targetText); } catch {}
        }
      });

      window.GM.popup?.show?.({
        title: 'Note',
        content: wrap,
        x: event.clientX,
        y: event.clientY,
        width: 280,
        className: 'capture-menu-popup',
      });
    });
  }

  function sendToClues(entry = {}) {
    setWorkspaceMode('tools');
    sendToolsMessage({ type: 'gm-prefill-clue-entry', entry });
    if (isMobileSidebarViewport()) setMobileSidebarOpen(false);
  }

  window.GM.ui = {
    init,
    setWorkspaceMode,
    sendToClues,
    getPreviousWorkspaceMode: () => previousNonSessionWorkspaceMode,
    renderSidebar,
    buildTabs,
    buildPageButtons,
    updateTabButtonLabels,
    setViewerTitle,
    setTabLoading,
    applySidebarWidthFromState,
    revealSidebarElement,
    highlightSidebarElementText,
    clearSidebarInlineHighlight,
    getSidebarElementByKeys,
    getDisplayPage,
    isBookVisible,
    setBookVisible,
    ensureBookVisible,
    toggleBookVisibilityPopup,
    toggleSidebarDataPopup,
    renderSidebarDataPopup,
    openImageGallery: openDataImageGalleryDialog,
    promptDialog: showAppPrompt,
    confirmDialog: showAppConfirm,
    alertDialog: showAppAlert,
    syncBookVisibilityPopup,
    refreshSidebarFromData,
    updateDocumentEditLocks,
    refreshActiveDocumentFromLan: async () => {
      const active = window.GM.sidebarData?.getActiveDocument?.();
      if (!active?.path) return false;
      // Keep local text if the GM is actively editing this document. Otherwise
      // reload it from the shared LAN data folder after another user saves.
      if (sidebarMarkdownEditorState.kind === 'current'
        && sidebarMarkdownEditorState.documentPath === active.path
        && sidebarMarkdownEditorState.dirty) return false;
      return await window.GM.sidebarData?.refreshActiveDocumentIfChanged?.() || false;
    },
    renderWorkspaceTabs,
    setCurrentSubTabBySectionKey,
    getSidebarTab,
    isMobileSidebarViewport,
    setMobileSidebarOpen,

    setSidebarTab,
    openDocumentBrowser,
    moveDirtyWorkspaceDocumentPath,
    openRulebookManager,
    loadSharedBookConfig,
    registerSidebarSearchEntry,
    clearSidebarSearchIndex,
    openImageLightbox,
    getSidebarSearchIndex,
  };
})();
