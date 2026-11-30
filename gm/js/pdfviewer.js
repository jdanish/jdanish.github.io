/* pdfviewer.js
   Persistent official PDF.js viewer instances, one per book.
   Uses pdfjs/web/viewer.html in an iframe, one viewer per tab.
*/

(function () {
  window.GM = window.GM || {};

  const viewerState = {
    initPromise: null,
    initialized: false,
    activeTab: null,
    viewers: new Map(),
    runtimeScales: new Map(),
    runtimePages: new Map(),
    displayPages: new Map(),
    appListenersInstalled: new WeakSet(),
    pageSyncTimers: new Map(),
    pagePersistTimers: new Map(),
    expectedPdfPages: new Map(),
    pageAuthorityUntil: new Map(),
    viewerUseSequence: 0,
  };
  const PDF_DIAGNOSTICS_KEY = 'gm_pdf_diagnostics_v1';
  const PDF_DIAGNOSTICS_LIMIT = 120;

  function readPdfDiagnostics() {
    try {
      const stored = JSON.parse(localStorage.getItem(PDF_DIAGNOSTICS_KEY) || '[]');
      return Array.isArray(stored) ? stored : [];
    } catch { return []; }
  }

  function recordPdfDiagnostic(type, details = {}) {
    const events = readPdfDiagnostics();
    events.push({ at: new Date().toISOString(), type, ...details });
    try { localStorage.setItem(PDF_DIAGNOSTICS_KEY, JSON.stringify(events.slice(-PDF_DIAGNOSTICS_LIMIT))); } catch {}
  }

  navigator.serviceWorker?.addEventListener('message', (event) => {
    if (event.data?.type !== 'GM_PDF_FETCH_TRACE' || !event.data?.details) return;
    recordPdfDiagnostic('service-worker-pdf-response', event.data.details);
  });

  function diagnosticError(error) {
    return {
      name: String(error?.name || 'Error').slice(0, 80),
      message: String(error?.message || error || '').slice(0, 500),
      stack: String(error?.stack || '').slice(0, 1200),
    };
  }

  async function createPdfDiagnosticsReport() {
    const viewerCache = [];
    const resourceTimings = [];
    const collectResourceTimings = (sourceWindow, tab) => {
      try {
        const entries = sourceWindow?.performance?.getEntriesByType?.('resource') || [];
        entries.slice(-100).forEach((entry) => {
          const status = Number(entry.responseStatus) || 0;
          if (!(/\.pdf(?:$|[?#])|pdf\.mjs|pdf\.worker|\.(?:png|jpe?g|webp|svg)(?:$|[?#])/i.test(entry.name) || status >= 400)) return;
          let resource = String(entry.name || '');
          try { resource = new URL(resource).pathname.split('/').pop() || resource; } catch {}
          resourceTimings.push({
            tab,
            resource,
            status: status || null,
            durationMs: Math.round(Number(entry.duration) || 0),
            transferBytes: Number(entry.transferSize) || 0,
            encodedBytes: Number(entry.encodedBodySize) || 0,
          });
        });
      } catch {}
    };
    let cacheNames = [];
    let cache = null;
    try {
      cacheNames = await caches.keys();
      cache = await caches.open('gm-reference-pdfs-v1');
    } catch {}
    for (const [tab, book] of Object.entries(getBooks())) {
      const url = new URL(book.file, document.baseURI).href;
      let cached = false;
      let bytes = 0;
      try {
        const response = await cache?.match(new Request(url));
        cached = Boolean(response);
        bytes = Number(response?.headers?.get('content-length')) || 0;
      } catch {}
      const viewer = viewerState.viewers.get(tab);
      collectResourceTimings(viewer?.iframe?.contentWindow, tab);
      viewerCache.push({
        tab,
        file: String(book.file || ''),
        cached,
        cachedBytes: bytes,
        loaded: Boolean(viewer?.loaded),
        loading: Boolean(viewer?.loading || viewer?.readyPromise),
        pdfTransport: viewer?.useFullFileTransport ? 'full-file' : 'range',
        loadRetryCount: Number(viewer?.loadRetryCount) || 0,
        currentPage: viewer ? getCurrentDisplayPage(tab) : null,
        retainedPages: Number(viewer?.app?.pdfViewer?._buffer?.size) || null,
      });
    }
    let storage = null;
    try { storage = await navigator.storage?.estimate?.(); } catch {}
    collectResourceTimings(window, 'main');
    const currentTab = viewerState.activeTab || getState().activeTab || null;
    const currentViewer = currentTab ? viewerState.viewers.get(currentTab) : null;
    return {
      generatedAt: new Date().toISOString(),
      browser: {
        userAgent: navigator.userAgent,
        platform: navigator.platform,
        online: navigator.onLine,
        viewport: { width: innerWidth, height: innerHeight, devicePixelRatio },
        screen: { width: screen.width, height: screen.height },
        memory: performance.memory ? {
          usedJSHeapSize: performance.memory.usedJSHeapSize,
          totalJSHeapSize: performance.memory.totalJSHeapSize,
          jsHeapSizeLimit: performance.memory.jsHeapSizeLimit,
        } : null,
        storage,
        serviceWorkerControlled: Boolean(navigator.serviceWorker?.controller),
        serviceWorkerState: navigator.serviceWorker?.controller?.state || 'none',
        cacheNames,
      },
      active: currentTab ? {
        tab: currentTab,
        file: currentViewer?.book?.file || '',
        page: getCurrentDisplayPage(currentTab),
      } : null,
      viewers: viewerCache,
      resourceTimings,
      events: readPdfDiagnostics(),
    };
  }

  async function downloadPdfDiagnostics() {
    const report = await createPdfDiagnosticsReport();
    const blob = new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `gm-pdf-diagnostics-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 5000);
  }

  const priorDiagnostics = readPdfDiagnostics();
  const priorSessionStart = priorDiagnostics.map((event) => event.type).lastIndexOf('session-start');
  const priorSessionEvents = priorDiagnostics.slice(priorSessionStart < 0 ? 0 : priorSessionStart + 1);
  recordPdfDiagnostic('session-start', {
    userAgent: navigator.userAgent,
    viewport: `${innerWidth}x${innerHeight}`,
    devicePixelRatio,
    online: navigator.onLine,
    navigationType: performance.getEntriesByType?.('navigation')?.[0]?.type || null,
    documentWasDiscarded: typeof document.wasDiscarded === 'boolean' ? document.wasDiscarded : null,
    previousSessionEndedWithPagehide: priorSessionEvents.length ? priorSessionEvents.some((event) => event.type === 'pagehide') : null,
  });
  window.addEventListener('beforeunload', () => recordPdfDiagnostic('beforeunload'));
  window.addEventListener('pagehide', () => recordPdfDiagnostic('pagehide'));
  window.addEventListener('pageshow', (event) => recordPdfDiagnostic('pageshow', {
    persisted: Boolean(event.persisted),
    visibility: document.visibilityState,
  }));
  document.addEventListener('visibilitychange', () => {
    recordPdfDiagnostic('visibility', { state: document.visibilityState });
    if (document.visibilityState === 'hidden' && isIosMobileViewerMode()) {
      releaseMobilePdfViewers();
    }
  });
  window.addEventListener('offline', () => recordPdfDiagnostic('offline'));
  window.addEventListener('online', () => recordPdfDiagnostic('online'));
  window.addEventListener('error', (event) => recordPdfDiagnostic('app-error', {
    message: String(event.message || '').slice(0, 500),
    file: String(event.filename || '').slice(-300),
    line: Number(event.lineno) || 0,
    column: Number(event.colno) || 0,
  }));
  window.addEventListener('unhandledrejection', (event) => recordPdfDiagnostic('unhandled-rejection', diagnosticError(event.reason)));
  document.addEventListener('securitypolicyviolation', (event) => recordPdfDiagnostic('security-policy-violation', {
    directive: String(event.violatedDirective || '').slice(0, 120),
    blockedURI: String(event.blockedURI || '').slice(0, 250),
    sourceFile: String(event.sourceFile || '').slice(-250),
    line: Number(event.lineNumber) || 0,
  }));

  function getStorage() {
    const fallback = {
      state: {
        pages: {},
        scales: {},
        openSections: {},
        sidebarWidth: 340,
      },
      saveState() {},
    };

    return window.GM.storage || fallback;
  }

  function getState() {
    const storage = getStorage();
    storage.state.pages = storage.state.pages || {};
    storage.state.scales = storage.state.scales || {};
    storage.state.openSections = storage.state.openSections || {};
    if (!Number.isFinite(storage.state.sidebarWidth)) {
      storage.state.sidebarWidth = 340;
    }
    return storage.state;
  }

  function saveState() {
    getStorage().saveState?.();
  }

  function getBooks() {
    return window.BOOKS || {};
  }

  function getBook(tab) {
    return getBooks()[tab] || null;
  }

  async function hasCachedPdf(book) {
    try {
      const url = new URL(book.file, document.baseURI).href;
      const cache = await caches.open('gm-reference-pdfs-v1');
      return Boolean(await cache.match(new Request(url, { method: 'GET' })));
    } catch {
      return false;
    }
  }

  function isMobileViewerMode() {
    return window.matchMedia
      ? window.matchMedia('(max-width: 760px)').matches
      : window.innerWidth <= 760;
  }

  function isIosMobileViewerMode() {
    if (!isMobileViewerMode()) return false;
    const userAgent = navigator.userAgent || '';
    return /iPhone|iPad|iPod/i.test(userAgent)
      || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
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

  function toPdfPage(book, displayPage) {
    const offset = Number(book?.pageOffset || 0);
    const n = Number(displayPage || 1);
    return Math.max(1, n - offset);
  }

  function toDisplayPage(book, pdfPage) {
    const offset = Number(book?.pageOffset || 0);
    const n = Number(pdfPage || 1);
    return Math.max(1, n + offset);
  }

  function getDisplayPage(tab) {
    const state = getState();
    const book = getBook(tab);
    if (!book) return 1;

    if (viewerState.displayPages.has(tab)) {
      return Number(viewerState.displayPages.get(tab)) || 1;
    }

    const runtimePage = getRuntimePage(tab);
    if (runtimePage !== null && runtimePage !== undefined && runtimePage !== '') {
      return Number(runtimePage) || 1;
    }

    return Number(state.pages?.[tab] || book.defaultPage || 1);
  }

  function setStoredPage(tab, displayPage) {
    const state = getState();
    state.pages[tab] = Number(displayPage) || 1;
    saveState();
  }

  function setRuntimePage(tab, displayPage) {
    if (!tab) return;
    const page = Number(displayPage) || 1;
    viewerState.runtimePages.set(tab, page);
    viewerState.displayPages.set(tab, page);
  }

  function getRuntimePage(tab) {
    if (!tab) return null;

    if (viewerState.runtimePages.has(tab)) {
      return viewerState.runtimePages.get(tab);
    }

    const viewer = viewerState.viewers.get(tab);
    const pending = viewer?.pendingDisplayPage;
    if (pending !== undefined && pending !== null && pending !== '') {
      return Number(pending) || 1;
    }

    return null;
  }

  function resolveScaleValue(tab) {
    const book = getBook(tab);
    const runtime = getRuntimeScale(tab);

    if (runtime !== undefined && runtime !== null && runtime !== '') {
      return runtime;
    }

    if (book && book.defaultScale !== undefined && book.defaultScale !== null) {
      return book.defaultScale;
    }

    return 1.25;
  }

  function normalizeScaleValue(scaleValue, fallback = 1.25) {
    if (typeof scaleValue === 'number' && Number.isFinite(scaleValue)) return scaleValue;

    if (typeof scaleValue === 'string') {
      const trimmed = scaleValue.trim();
      if (!trimmed) return fallback;

      if (/^\d+(\.\d+)?%$/.test(trimmed)) {
        return Number.parseFloat(trimmed) / 100;
      }

      if (/^\d+(\.\d+)?$/.test(trimmed)) {
        return Number(trimmed);
      }

      return trimmed;
    }

    return fallback;
  }

  function setStoredScale(tab, scaleValue) {
    if (!tab) return;
    viewerState.runtimeScales.set(tab, scaleValue);
  }

  function getRuntimeScale(tab) {
    const viewer = viewerState.viewers.get(tab);
    if (viewer?.app?.pdfViewer?.currentScaleValue !== undefined && viewer?.ignoreScaleEvents !== true) {
      return viewer.app.pdfViewer.currentScaleValue;
    }

    if (viewerState.runtimeScales.has(tab)) {
      return viewerState.runtimeScales.get(tab);
    }

    return null;
  }

  function captureRuntimeScale(tab) {
    if (!tab) return null;
    const viewer = viewerState.viewers.get(tab);
    const liveScale = viewer?.app?.pdfViewer?.currentScaleValue;
    if (liveScale !== undefined && liveScale !== null && liveScale !== '') {
      viewerState.runtimeScales.set(tab, liveScale);
      return liveScale;
    }
    return null;
  }

  function serializeZoomValue(scaleValue) {
    if (scaleValue === undefined || scaleValue === null || scaleValue === false || scaleValue === true) {
      return '';
    }

    if (typeof scaleValue === 'number' && Number.isFinite(scaleValue)) {
      return String(Math.round(scaleValue * 100));
    }

    const str = String(scaleValue).trim();
    if (!str) return '';

    if (/^\d+(\.\d+)?$/.test(str)) {
      return String(Math.round(Number(str) * 100));
    }

    return str;
  }

  function getViewerFrame() {
    return document.getElementById('viewerFrame');
  }

  function buildViewerSrc(book, displayPage, scaleValue, useFullFileTransport = false, retryCount = 0) {
    const pdfPage = toPdfPage(book, displayPage);
    const zoom = isMobileViewerMode()
      ? 'page-width'
      : serializeZoomValue(scaleValue);

    // The viewer.html file lives in libs/pdfjs/web/, so this path resolves from there.
    const filePath = `../../../${book.file}`;
    const fullFileTransport = useFullFileTransport ? '&disableRange=true' : '';
    const retryMarker = retryCount ? `&gmRetry=${retryCount}` : '';

    return `libs/pdfjs/web/viewer.html?v=6.5.438-ios-cache-retry-20261130&file=${encodeURIComponent(filePath)}${fullFileTransport}${retryMarker}#page=${pdfPage}${
      zoom ? `&zoom=${encodeURIComponent(zoom)}` : ''
    }`;
  }

  function createViewer(tab) {
    const book = getBook(tab);
    if (!book) throw new Error(`Unknown book: ${tab}`);

    if (viewerState.viewers.has(tab)) {
      return viewerState.viewers.get(tab);
    }

    const frame = getViewerFrame();
    if (!frame) throw new Error('Viewer frame not found');

    const wrapper = document.createElement('section');
    wrapper.className = 'viewer';
    wrapper.dataset.tab = tab;

    const iframe = document.createElement('iframe');
    iframe.className = 'pdf-frame';
    iframe.title = book.title;
    if ('loading' in iframe) iframe.loading = 'lazy';

    wrapper.appendChild(iframe);
    frame.appendChild(wrapper);

    const loading = document.createElement('div');
    loading.className = 'viewer-loading';
    loading.setAttribute('aria-hidden', 'true');
    loading.innerHTML = '<span class="viewer-spinner"></span><span>Loading pages...</span>';
    wrapper.appendChild(loading);

    const viewer = {
      tab,
      book,
      wrapper,
      iframe,
      loadingEl: loading,
      app: null,
      readyPromise: null,
      loaded: false,
      loading: false,
      rangeFallbackAttempted: false,
      useFullFileTransport: false,
      cacheTransportResolved: false,
      loadRetryAttempted: false,
      loadRetryCount: 0,
      ignoreScaleEvents: true,
      programmaticDisplayPage: null,
      programmaticPdfPage: null,
      lastUsed: ++viewerState.viewerUseSequence,
    };

    const activeTab = viewerState.activeTab || getState().activeTab || Object.keys(getBooks())[0] || null;
    if (activeTab === tab) {
      wrapper.classList.add('active');
    }

    viewerState.viewers.set(tab, viewer);
    trimMobileViewerCache(viewerState.activeTab || getState().activeTab || tab);
    return viewer;
  }

  function setViewerLoading(tab, isLoading) {
    const viewer = viewerState.viewers.get(tab);
    if (!viewer) return;

    const next = Boolean(isLoading);
    viewer.loading = next;
    viewer.wrapper.classList.toggle('loading', next);
    window.GM.ui?.setTabLoading?.(tab, next);
  }

  function disposeViewer(tab) {
    const viewer = viewerState.viewers.get(tab);
    if (!viewer) return;

    const displayPage = getCurrentDisplayPage(tab);
    setStoredPage(tab, displayPage);

    recordPdfDiagnostic('viewer-disposed', {
      tab,
      file: viewer.book?.file || '',
      page: displayPage,
    });

    try {
      const timers = viewerState.pageSyncTimers.get(tab);
      if (timers) {
        timers.forEach((timer) => clearTimeout(timer));
      }
      viewerState.pageSyncTimers.delete(tab);
      const persistTimer = viewerState.pagePersistTimers.get(tab);
      if (persistTimer) window.clearTimeout(persistTimer);
      viewerState.pagePersistTimers.delete(tab);
      viewerState.expectedPdfPages.delete(tab);
      viewerState.pageAuthorityUntil.delete(tab);
      viewer.programmaticDisplayPage = null;
      viewer.programmaticPdfPage = null;
    } catch {}

    try {
      if (viewer.app?.eventBus?.off && viewer._eventHandlers) {
        viewer._eventHandlers.forEach(([name, handler]) => {
          try { viewer.app.eventBus.off(name, handler); } catch {}
        });
      }
    } catch {}

    try {
      viewer._pinchZoomCleanup?.();
    } catch {}
    try {
      viewer._diagnosticHandlers?.forEach(([name, handler]) => viewer.app?.eventBus?.off?.(name, handler));
    } catch {}
    try { viewer._diagnosticCleanup?.(); } catch {}
    try {
      const closing = viewer.app?.close?.();
      closing?.catch?.(() => {});
    } catch {}
    viewer.disposing = true;
    try {
      if (viewer.iframe) viewer.iframe.src = 'about:blank';
    } catch {}

    try {
      viewer.wrapper?.remove();
    } catch {}

    viewerState.viewers.delete(tab);
  }

  function releaseMobilePdfViewers() {
    const tabs = [...viewerState.viewers.keys()];
    if (!tabs.length) return;
    tabs.forEach(disposeViewer);
    recordPdfDiagnostic('mobile-viewers-released-on-hide', {
      activeTab: viewerState.activeTab || null,
      count: tabs.length,
    });
  }

  function trimMobileViewerCache(activeTab = viewerState.activeTab) {
    if (!isMobileViewerMode()) return;
    const keepCount = isIosMobileViewerMode() ? 1 : 2;
    const inactive = [...viewerState.viewers.entries()]
      .filter(([tab]) => tab !== activeTab)
      .sort((a, b) => (a[1].lastUsed || 0) - (b[1].lastUsed || 0));
    while (viewerState.viewers.size > keepCount && inactive.length) {
      disposeViewer(inactive.shift()[0]);
    }
  }

  function showViewer(tab) {
    viewerState.viewers.forEach((viewer, key) => {
      viewer.wrapper.classList.toggle('active', key === tab);
    });

    viewerState.activeTab = tab;
    const viewer = viewerState.viewers.get(tab);
    if (viewer) viewer.lastUsed = ++viewerState.viewerUseSequence;
    const state = getState();
    if (state.activeTab !== tab) {
      state.activeTab = tab;
      saveState();
    }
  }

  function getActiveTab() {
    return viewerState.activeTab;
  }

  function isTabLoading(tab) {
    const viewer = viewerState.viewers.get(tab);
    return Boolean(viewer?.loading || viewer?.readyPromise);
  }

  function getCurrentViewer(tab) {
    const activeTab = tab || viewerState.activeTab || getState().activeTab || Object.keys(getBooks())[0] || null;
    if (!activeTab) return null;
    return viewerState.viewers.get(activeTab) || null;
  }

  function getCurrentDisplayPage(tab) {
    const activeTab = tab || viewerState.activeTab || '';
    const book = getBook(activeTab);
    if (!book) return 1;

    return getDisplayPage(activeTab);
  }

  function openActivePdfInBrowser() {
    const tab = viewerState.activeTab || getState().activeTab || Object.keys(getBooks())[0] || null;
    const book = getBook(tab);
    if (!book?.file) return false;

    const pdfPage = toPdfPage(book, getCurrentDisplayPage(tab));
    const url = new URL(book.file, document.baseURI);
    url.hash = `page=${pdfPage}`;
    window.open(url.href, '_blank', 'noopener,noreferrer');
    return true;
  }

  function syncCurrentPage(tab, pdfPage) {
    const book = getBook(tab);
    if (!book) return;

    const displayPage = toDisplayPage(book, Number(pdfPage) || 1);
    const previous = getDisplayPage(tab);
    if (Number(previous) === Number(displayPage)) return;

    viewerState.displayPages.set(tab, displayPage);
    viewerState.runtimePages.set(tab, displayPage);

    const existingTimer = viewerState.pagePersistTimers.get(tab);
    if (existingTimer) window.clearTimeout(existingTimer);

    const timer = window.setTimeout(() => {
      viewerState.pagePersistTimers.delete(tab);
      setStoredPage(tab, displayPage);
      window.GM.ui?.setViewerTitle?.(tab, displayPage);
      window.GM.ui?.updateTabButtonLabels?.();
    }, 600);

    viewerState.pagePersistTimers.set(tab, timer);
  }

  function startPageSyncPolling(tab, app) {
    const viewer = viewerState.viewers.get(tab);
    const book = viewer?.book || getBook(tab);
    if (!viewer || !book || !app) return;

    if (viewerState.pageSyncTimers.has(tab)) return;
    return; // page synchronization is event-driven; polling is intentionally disabled.

    const syncNow = () => {
      const currentPdfPage = Number(
        app?.pdfViewer?.currentPageNumber ||
        app?.page ||
        1
      );
      if (!Number.isFinite(currentPdfPage) || currentPdfPage < 1) return;
      const expected = viewerState.expectedPdfPages.get(tab);
      if (Number.isFinite(expected)) {
        if (currentPdfPage !== expected) return;
        viewerState.expectedPdfPages.delete(tab);
        viewerState.pageAuthorityUntil.set(tab, Date.now() + 1800);
        viewer.pendingDisplayPage = null;
      }

      const authorityUntil = viewerState.pageAuthorityUntil.get(tab) || 0;
      if (authorityUntil > Date.now()) {
        const runtimeDisplay = getRuntimePage(tab);
        const expectedPdf = runtimeDisplay !== null
          ? toPdfPage(getBook(tab), runtimeDisplay)
          : null;
        if (Number.isFinite(expectedPdf) && currentPdfPage !== expectedPdf) return;
      } else {
        viewerState.pageAuthorityUntil.delete(tab);
      }

      if (viewer.lastSyncedPdfPage === currentPdfPage) return;
      viewer.lastSyncedPdfPage = currentPdfPage;
      syncCurrentPage(tab, currentPdfPage);
    };

    syncNow();

    const timer = window.setInterval(() => {
      if (viewerState.activeTab !== tab && getState().activeTab !== tab) return;
      syncNow();
    }, 350);

    viewerState.pageSyncTimers.set(tab, timer);
  }

  async function waitForViewerApp(iframe, timeoutMs = 20000) {
    const start = performance.now();

    while (performance.now() - start < timeoutMs) {
      const win = iframe?.contentWindow;
      const app = win?.PDFViewerApplication;

      if (app?.initializedPromise) {
        try {
          await app.initializedPromise;
          return app;
        } catch (err) {
          console.error(err);
          return app || null;
        }
      }

      await new Promise((resolve) => window.setTimeout(resolve, 50));
    }

    return iframe?.contentWindow?.PDFViewerApplication || null;
  }

  function installAppListeners(tab, app) {
    if (!app || viewerState.appListenersInstalled.has(app)) return;

    const book = getBook(tab);
    if (!book) return;

    const bus = app.eventBus;
    if (!bus) return;

    const updatePageFromEvent = (evt) => {
      const pdfPage = Number(
        evt?.pageNumber ||
        evt?.location?.pageNumber ||
        app.page ||
        app?.pdfViewer?.currentPageNumber ||
        1
      );

      const expected = viewerState.expectedPdfPages.get(tab);
      if (Number.isFinite(expected)) {
        if (pdfPage === expected) {
          viewerState.expectedPdfPages.delete(tab);
          viewerState.pageAuthorityUntil.set(tab, Date.now() + 1800);
          { const v = viewerState.viewers.get(tab); if (v) v.pendingDisplayPage = null; }
        } else {
          return;
        }
      }

      const viewer = viewerState.viewers.get(tab);
      if (viewer?.programmaticPdfPage !== null && viewer?.programmaticPdfPage !== undefined) {
        if (Number(pdfPage) === Number(viewer.programmaticPdfPage)) {
          const displayPage = Number(viewer.programmaticDisplayPage) || 1;
          viewer.programmaticPdfPage = null;
          viewer.programmaticDisplayPage = null;
          viewerState.displayPages.set(tab, displayPage);
          viewerState.runtimePages.set(tab, displayPage);
          setStoredPage(tab, displayPage);
          window.GM.ui?.setViewerTitle?.(tab, displayPage);
          window.GM.ui?.updateTabButtonLabels?.();
          return;
        }
      }

      const authorityUntil = viewerState.pageAuthorityUntil.get(tab) || 0;
      if (authorityUntil > Date.now()) {
        const runtimeDisplay = getRuntimePage(tab);
        const expectedPdf = runtimeDisplay !== null
          ? toPdfPage(getBook(tab), runtimeDisplay)
          : null;
        if (Number.isFinite(expectedPdf) && pdfPage !== expectedPdf) return;
      } else {
        viewerState.pageAuthorityUntil.delete(tab);
      }

      syncCurrentPage(tab, pdfPage);
    };

    bus.on('pagechanging', updatePageFromEvent);
    bus.on('pagechange', updatePageFromEvent);
    bus.on('updateviewarea', updatePageFromEvent);

    bus.on('scalechange', () => {
      const viewer = viewerState.viewers.get(tab);
      if (!viewer || viewer.ignoreScaleEvents) return;
      const currentScale = app?.pdfViewer?.currentScaleValue;
      setStoredScale(tab, currentScale);
      window.GM.ui?.updateTabButtonLabels?.();
    });

    const diagnosticHandlers = [];
    const onPageRendered = (event) => {
      const viewer = viewerState.viewers.get(tab);
      const renderedAt = performance.now();
      recordPdfDiagnostic('page-rendered', {
        tab,
        file: book.file,
        page: Number(event?.pageNumber) || null,
        elapsedMs: viewer?.pageRequestStartedAt ? Math.round(renderedAt - viewer.pageRequestStartedAt) : null,
        renderError: event?.error ? String(event.error.message || event.error).slice(0, 300) : null,
      });
      if (viewer) viewer.lastRenderedAt = renderedAt;
      if (event?.error) recordPdfDiagnostic('page-render-error', { tab, file: book.file, page: event.pageNumber, error: diagnosticError(event.error) });
    };
    const onDocumentError = (event) => {
      const reason = String(event?.reason || event?.error?.message || event?.message || '');
      recordPdfDiagnostic('pdf-document-error', {
        tab,
        file: book.file,
        error: diagnosticError(event?.error || event?.message || event),
      });

      const viewer = viewerState.viewers.get(tab);
      if (!viewer || viewer.loadRetryAttempted) return;

      const badRange = /Bad end offset/i.test(reason);
      const safariFetchFailure = isIosMobileViewerMode() && /Load failed/i.test(reason);
      if (!badRange && !safariFetchFailure) return;
      if (badRange && viewer.useFullFileTransport) return;

      viewer.loadRetryAttempted = true;
      viewer.loadRetryCount += 1;
      if (badRange || safariFetchFailure) viewer.useFullFileTransport = true;
      viewer.rangeFallbackAttempted = viewer.rangeFallbackAttempted || badRange;
      recordPdfDiagnostic('viewer-retry-after-pdf-load-error', {
        tab,
        file: book.file,
        retry: viewer.loadRetryCount,
        pdfTransport: viewer.useFullFileTransport ? 'full-file' : 'range',
        reason: reason.slice(0, 300),
      });

      const currentReadyPromise = viewer.readyPromise;
      window.setTimeout(async () => {
        try {
          if (currentReadyPromise) await currentReadyPromise.catch(() => {});
          if (viewer.disposing || viewerState.viewers.get(tab) !== viewer) return;

          viewer.app = null;
          viewer.loaded = false;
          viewer.readyPromise = null;
          await ensureViewerLoaded(tab);
        } catch (error) {
          recordPdfDiagnostic('viewer-full-file-retry-error', {
            tab,
            file: book.file,
            error: diagnosticError(error),
          });
        }
      }, 0);
    };
    bus.on('pagerendered', onPageRendered);
    bus.on('documenterror', onDocumentError);
    diagnosticHandlers.push(['pagerendered', onPageRendered], ['documenterror', onDocumentError]);
    const viewerForErrors = viewerState.viewers.get(tab);
    if (viewerForErrors) viewerForErrors._diagnosticHandlers = diagnosticHandlers;

    const childWindow = viewerForErrors?.iframe?.contentWindow;
    if (childWindow) {
      const onViewerError = (event) => recordPdfDiagnostic('pdf-viewer-error', {
        tab,
        file: book.file,
        message: String(event?.message || '').slice(0, 500),
        fileName: String(event?.filename || '').slice(-250),
        line: Number(event?.lineno) || 0,
      });
      const onViewerRejection = (event) => recordPdfDiagnostic('pdf-viewer-rejection', {
        tab,
        file: book.file,
        error: diagnosticError(event?.reason),
      });
      const onViewerCsp = (event) => recordPdfDiagnostic('pdf-security-policy-violation', {
        tab,
        file: book.file,
        directive: String(event?.violatedDirective || '').slice(0, 120),
        blockedURI: String(event?.blockedURI || '').slice(0, 250),
        sourceFile: String(event?.sourceFile || '').slice(-250),
        line: Number(event?.lineNumber) || 0,
      });
      const onViewerPageHide = () => recordPdfDiagnostic('pdf-viewer-pagehide', {
        tab,
        file: book.file,
        disposing: Boolean(viewerForErrors?.disposing),
      });
      childWindow.addEventListener('error', onViewerError);
      childWindow.addEventListener('unhandledrejection', onViewerRejection);
      childWindow.addEventListener('pagehide', onViewerPageHide);
      childWindow.document?.addEventListener('securitypolicyviolation', onViewerCsp);
      viewerForErrors._diagnosticCleanup = () => {
        childWindow.removeEventListener('error', onViewerError);
        childWindow.removeEventListener('unhandledrejection', onViewerRejection);
        childWindow.removeEventListener('pagehide', onViewerPageHide);
        childWindow.document?.removeEventListener('securitypolicyviolation', onViewerCsp);
      };
    }

    const viewer = viewerState.viewers.get(tab);
    if (viewer) {
      viewer.lastSyncedPdfPage = Number(
        app?.pdfViewer?.currentPageNumber ||
        app?.page ||
        viewer.lastSyncedPdfPage ||
        1
      );
    }

    // Page state is synchronized from PDF.js's finalized `pagechange` event.
    // Do not poll the viewer because its convenience properties can briefly
    // report an adjacent page during navigation.
    viewerState.appListenersInstalled.add(app);
  }


  function installMobilePinchZoom(tab, app) {
    if (!isMobileViewerMode() || !app || !app.pdfViewer) return;

    const viewer = viewerState.viewers.get(tab);
    if (!viewer || viewer.pinchZoomInstalled) return;

    const iframe = viewer.iframe;
    const doc = iframe?.contentDocument;
    if (!doc) return;

    const container = doc.querySelector('#viewerContainer') || doc.querySelector('.pdfViewer');
    if (!container) {
      // PDF.js may not have created its viewer DOM yet.
      window.setTimeout(() => installMobilePinchZoom(tab, app), 100);
      return;
    }

    let startDistance = 0;
    let startScale = 1;
    let activePinch = false;

    const distance = (touches) => {
      const a = touches[0];
      const b = touches[1];
      const dx = Number(b.clientX) - Number(a.clientX);
      const dy = Number(b.clientY) - Number(a.clientY);
      return Math.hypot(dx, dy);
    };

    const getScale = () => {
      const pdfViewer = app.pdfViewer;
      const value = Number(pdfViewer.currentScale);
      if (Number.isFinite(value) && value > 0) return value;

      const valueFromString = Number.parseFloat(String(pdfViewer.currentScaleValue || '').replace('%', ''));
      if (Number.isFinite(valueFromString) && valueFromString > 0) {
        return valueFromString > 10 ? valueFromString / 100 : valueFromString;
      }

      return 1;
    };

    const onTouchStart = (event) => {
      if (event.touches.length !== 2) return;
      startDistance = distance(event.touches);
      startScale = getScale();
      activePinch = startDistance > 0;
    };

    const onTouchMove = (event) => {
      if (!activePinch || event.touches.length !== 2 || startDistance <= 0) return;

      event.preventDefault();
      event.stopPropagation();

      const currentDistance = distance(event.touches);
      if (!currentDistance) return;

      const nextScale = Math.max(0.5, Math.min(4, startScale * (currentDistance / startDistance)));
      try {
        app.pdfViewer.currentScale = nextScale;
      } catch (err) {
        console.warn('Mobile PDF pinch zoom failed', err);
      }
    };

    const endPinch = () => {
      activePinch = false;
      startDistance = 0;
    };

    container.addEventListener('touchstart', onTouchStart, { passive: true });
    container.addEventListener('touchmove', onTouchMove, { passive: false });
    container.addEventListener('touchend', endPinch, { passive: true });
    container.addEventListener('touchcancel', endPinch, { passive: true });

    // Do not block normal one-finger PDF scrolling/panning.
    viewer.pinchZoomInstalled = true;
    viewer._pinchZoomCleanup = () => {
      container.removeEventListener('touchstart', onTouchStart);
      container.removeEventListener('touchmove', onTouchMove);
      container.removeEventListener('touchend', endPinch);
      container.removeEventListener('touchcancel', endPinch);
    };
  }

  async function ensureViewerLoaded(tab) {
    const viewer = createViewer(tab);

    if (viewer.app) return viewer.app;
    if (viewer.readyPromise) return viewer.readyPromise;

    setViewerLoading(tab, true);
    viewer.ignoreScaleEvents = true;

    viewer.readyPromise = (async () => {
      try {
        if (!viewer.cacheTransportResolved) {
          viewer.cacheTransportResolved = true;
          if (isIosMobileViewerMode() && await hasCachedPdf(viewer.book)) {
            // The service worker stores complete PDFs. On iOS, avoid asking
            // it for byte ranges that it cannot return as partial responses.
            viewer.useFullFileTransport = true;
            recordPdfDiagnostic('viewer-cached-full-file-transport', {
              tab,
              file: viewer.book.file,
            });
          }
        }

        const scaleValue = resolveScaleValue(tab);
        const displayPage = getDisplayPage(tab);
        const src = buildViewerSrc(viewer.book, displayPage, scaleValue, viewer.useFullFileTransport, viewer.loadRetryCount);

        if (!viewer.iframe.src || viewer.iframe.src !== src) {
          viewer.iframe.src = src;
        }

        const app = await waitForViewerApp(viewer.iframe);
        viewer.app = app || null;
        viewer.loaded = true;

        if (app) {
          installAppListeners(tab, app);
          installMobilePinchZoom(tab, app);
          viewer.lastSyncedPdfPage = Number(app?.pdfViewer?.currentPageNumber || app?.page || 1);
          recordPdfDiagnostic('viewer-ready', {
            tab,
            file: viewer.book.file,
            pages: Number(app?.pdfDocument?.numPages) || null,
            pdfjsVersion: String(viewer.iframe.contentWindow?.pdfjsLib?.version || ''),
            pdfTransport: viewer.useFullFileTransport ? 'full-file' : 'range',
            loadRetryCount: viewer.loadRetryCount,
          });
          if (viewer.pendingDisplayPage !== null && viewer.pendingDisplayPage !== undefined) {
            const pendingPage = Number(viewer.pendingDisplayPage) || getDisplayPage(tab);
            viewer.pendingDisplayPage = null;
            setStoredPage(tab, pendingPage);
            setRuntimePage(tab, pendingPage);
          }
        }

        return app;
      } catch (error) {
        recordPdfDiagnostic('viewer-load-error', { tab, file: viewer.book.file, error: diagnosticError(error) });
        throw error;
      } finally {
        viewer.readyPromise = null;
        setViewerLoading(tab, false);
      }
    })();

    return viewer.readyPromise;
  }

  async function waitForPageRender(app, pdfPage, timeoutMs = 1500) {
    return new Promise((resolve) => {
      let done = false;

      const finish = () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        if (app?.eventBus?.off) {
          app.eventBus.off('pagerendered', onRendered);
        }
        resolve();
      };

      const onRendered = (evt) => {
        if (Number(evt?.pageNumber) === Number(pdfPage)) {
          finish();
        }
      };

      if (app?.eventBus?.on) {
        app.eventBus.on('pagerendered', onRendered);
      }

      const timer = setTimeout(finish, timeoutMs);
    });
  }

  async function highlightTextInActiveViewer(tab, query, displayPage) {
    const cleaned = String(query || '').trim();
    if (!cleaned) return;

    const viewer = createViewer(tab);
    const app = await ensureViewerLoaded(tab);
    if (!app?.eventBus) return;

    const book = viewer.book;
    const pdfPage = toPdfPage(book, displayPage ?? getDisplayPage(tab));

    await waitForPageRender(app, pdfPage);
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));

    // PDF.js processes the find request asynchronously. Wait for that cycle
    // to settle before setTabAndPage restores the target page.
    await new Promise((resolve) => {
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        app.eventBus.off?.('updatefindmatchescount', finish);
        app.eventBus.off?.('updatefindcontrolstate', finish);
        resolve();
      };
      const timer = window.setTimeout(finish, 1200);

      app.eventBus.on?.('updatefindmatchescount', finish);
      app.eventBus.on?.('updatefindcontrolstate', finish);

      app.eventBus.dispatch('find', {
        source: app,
        type: '',
        query: cleaned,
        caseSensitive: false,
        entireWord: false,
        phraseSearch: true,
        highlightAll: true,
        findPrevious: false,
        matchDiacritics: false,
      });
    });
  }

  async function setPageInActiveViewer(tab, displayPage, options = {}) {
    const viewer = createViewer(tab);
    viewer.pageRequestStartedAt = performance.now();
    viewer.lastUsed = ++viewerState.viewerUseSequence;
    recordPdfDiagnostic('page-requested', {
      tab,
      file: viewer.book.file,
      page: Number(displayPage) || 1,
    });
    viewer.pendingDisplayPage = Number(displayPage) || getDisplayPage(tab) || 1;
    const app = await ensureViewerLoaded(tab);
    if (!app) return null;

    const book = viewer.book;
    const pdfPage = toPdfPage(book, displayPage);
    const fallbackScale = resolveScaleValue(tab);
    const scaleValue = options.scale !== undefined ? normalizeScaleValue(options.scale, fallbackScale) : fallbackScale;

    viewer.ignoreScaleEvents = false;

    if (app.pdfViewer?.currentScaleValue !== scaleValue) {
      app.pdfViewer.currentScaleValue = scaleValue;
      setStoredScale(tab, scaleValue);
    }

    viewerState.expectedPdfPages.set(tab, Number(pdfPage) || 1);
    viewerState.pageAuthorityUntil.delete(tab);
    viewer.programmaticDisplayPage = Number(displayPage) || 1;
    viewer.programmaticPdfPage = Number(pdfPage) || 1;

    if (app.pdfViewer && app.pdfViewer.currentPageNumber !== pdfPage) {
      app.pdfViewer.currentPageNumber = pdfPage;
    }
    if (app.page !== pdfPage) {
      app.page = pdfPage;
    }

    const viewerLast = viewerState.viewers.get(tab);
    if (viewerLast) viewerLast.lastSyncedPdfPage = Number(pdfPage) || 1;

    // syncCurrentPage expects the underlying PDF page and performs the
    // display-page conversion exactly once. Passing currentDisplayPage here
    // would apply the book offset a second time.
    syncCurrentPage(tab, pdfPage);

    return app;
  }

  async function restoreTargetPageAfterFind(tab, displayPage) {
    const viewer = createViewer(tab);
    const app = await ensureViewerLoaded(tab);
    if (!app) return;

    const book = viewer.book;
    const pdfPage = toPdfPage(book, displayPage);
    const restore = () => {
      try {
        if (app.pdfViewer) {
          app.pdfViewer.currentPageNumber = pdfPage;
          if (typeof app.pdfViewer.scrollPageIntoView === 'function') {
            app.pdfViewer.scrollPageIntoView({ pageNumber: pdfPage });
          }
        }
        if (app.page !== pdfPage) app.page = pdfPage;
        viewer.pendingDisplayPage = Number(displayPage) || 1;
      } catch {
        /* PDF.js may still be initializing; later retries handle it. */
      }
    };

    [0, 120, 300, 650, 1000].forEach((delay) => {
      window.setTimeout(restore, delay);
    });
  }

  async function setTabAndPage(tab, displayPage, options = {}) {
    const book = getBook(tab);
    if (!book) return null;

    if (viewerState.activeTab && viewerState.activeTab !== tab) {
      captureRuntimeScale(viewerState.activeTab);
    }

    window.GM.ui?.ensureBookVisible?.(tab);

    const resolvedDisplayPage = Number(displayPage || getDisplayPage(tab) || book.defaultPage || 1);
    viewerState.displayPages.set(tab, resolvedDisplayPage);
    setStoredPage(tab, resolvedDisplayPage);
    setRuntimePage(tab, resolvedDisplayPage);

    const viewer = viewerState.viewers.get(tab);
    if (viewer) {
      viewer.pendingDisplayPage = resolvedDisplayPage;
    }

    if (options.scale !== undefined) {
      setStoredScale(tab, normalizeScaleValue(options.scale));
    }

    showViewer(tab);

    const app = await ensureViewerLoaded(tab);
    if (!app) return null;

    window.GM.ui?.setViewerTitle?.(tab, resolvedDisplayPage);
    window.GM.ui?.buildPageButtons?.(tab);
    window.GM.ui?.updateTabButtonLabels?.();

    await setPageInActiveViewer(tab, resolvedDisplayPage, options);
    trimMobileViewerCache(tab);

    if (options.highlightText) {
      await highlightTextInActiveViewer(tab, options.highlightText, resolvedDisplayPage);
      await restoreTargetPageAfterFind(tab, resolvedDisplayPage);
    }

    return app;
  }

  function refreshActiveTitle() {
    const tab = viewerState.activeTab || Object.keys(getBooks())[0];
    if (!tab) return;
    window.GM.ui?.setViewerTitle?.(tab, getDisplayPage(tab));
  }

  async function refreshActiveViewer() {
    const tab = viewerState.activeTab || getState().activeTab || Object.keys(getBooks())[0];
    if (!tab) return null;

    const displayPage = getDisplayPage(tab);
    return setPageInActiveViewer(tab, displayPage, { scale: resolveScaleValue(tab) });
  }

  async function preloadAllViewers() {
    if (isMobileViewerMode()) {
      const tabs = Object.keys(getBooks());
      if (!tabs.length) return;
      const state = getState();
      const active = tabs.includes(state.activeTab) ? state.activeTab : tabs[0];
      if (active) await setTabAndPage(active, getDisplayPage(active));
      return;
    }

    const tabs = Object.keys(getBooks());
    if (!tabs.length) return;

    const state = getState();
    const active = tabs.includes(state.activeTab) ? state.activeTab : tabs[0];
    if (!active) return;

    await setTabAndPage(active, getDisplayPage(active));

    const preloadTabs = tabs.filter((tab) => tab !== active && getBook(tab)?.preload);
    if (!preloadTabs.length) return;

    window.setTimeout(() => {
      preloadTabs.forEach((tab) => {
        ensureViewerLoaded(tab).catch((err) => console.error(err));
      });
    }, 0);
  }

  async function init() {
    if (viewerState.initPromise) return viewerState.initPromise;

    viewerState.initPromise = (async () => {
      if (viewerState.initialized) return;
      const frame = getViewerFrame();
      if (!frame) return;
      await preloadAllViewers();
      viewerState.initialized = true;
    })();

    return viewerState.initPromise;
  }

  window.GM.pdfviewer = {
    init,
    preloadAllViewers,
    setTabAndPage,
    getDisplayPage,
    getActiveTab,
    isTabLoading,
    refreshActiveTitle,
    refreshActiveViewer,
    getCurrentDisplayPage,
    openActivePdfInBrowser,
    downloadDiagnostics: downloadPdfDiagnostics,
    getDiagnostics: createPdfDiagnosticsReport,
    highlightText: (query) => {
      const tab = viewerState.activeTab;
      if (!tab) return Promise.resolve();
      return highlightTextInActiveViewer(tab, query);
    },
    toPdfPage,
    toDisplayPage,
    getBookOrder,
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
      init().catch((err) => console.error(err));
    }, { once: true });
  } else {
    init().catch((err) => console.error(err));
  }
})();
