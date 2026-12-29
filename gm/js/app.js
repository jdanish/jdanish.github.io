(function () {
  window.GM = window.GM || {};

  const appScriptUrl = document.currentScript?.src ? new URL(document.currentScript.src) : null;

  let pwaRegistration = null;
  let pwaReloadPending = false;

  async function registerPwa() {
    if (window.GM.lan?.me) return null;
    if (!('serviceWorker' in navigator)) return null;

    if (location.hostname === 'localhost' || location.hostname === '127.0.0.1') {
      try {
        const registrations = await navigator.serviceWorker.getRegistrations();
        await Promise.all(registrations.map((registration) => registration.unregister()));
        return null;
      } catch {}
    }

    try {
      pwaRegistration = await navigator.serviceWorker.register('./sw.js', { scope: './' });
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (!pwaReloadPending) return;
        pwaReloadPending = false;
        window.location.reload();
      });
      return pwaRegistration;
    } catch (err) {
      console.warn('PWA service worker registration failed', err);
      return null;
    }
  }

  async function checkForUpdates({ activateWaiting = true } = {}) {
    const registration = pwaRegistration || await registerPwa();
    if (!registration) {
      // Local development deliberately does not register a service worker.
      // A visibility-triggered update check must not reload the app in that case.
      return { updated: false, reloaded: false };
    }

    try {
      await registration.update();
    } catch (err) {
      console.warn('Could not check for app updates', err);
    }

    if (registration.waiting) {
      if (!activateWaiting) {
        return { updated: true, available: true, reloading: false };
      }
      pwaReloadPending = true;
      registration.waiting.postMessage({ type: 'SKIP_WAITING' });
      return { updated: true, reloading: true };
    }

    window.GM.ui?.showToast?.('GM is already up to date.');
    return { updated: false };
  }

  // Reuse shared debounce helper from js/utils.js instead of duplicating it here.
  const debounce = window.GM.utils?.debounce || function debounceFallback(fn, delay) {
    let timer = null;
    return function debounced(...args) {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => fn.apply(this, args), delay);
    };
  };

  function hasStylesheet(hrefPart) {
    return Array.from(document.styleSheets).some((sheet) => {
      const href = sheet?.href || '';
      return href.includes(hrefPart);
    });
  }

  async function checkLocalLibraries() {
    const warnings = [];

    if (!window.EasyMDE) {
      warnings.push('EasyMDE not found: expected libs/easymde/easymde.min.js.');
    }

    const fontAwesomeLoaded = hasStylesheet('libs/fontawesome/css/all.min.css');
    if (!fontAwesomeLoaded) {
      warnings.push('Font Awesome not found: expected libs/fontawesome/css/all.min.css.');
    }

    if (warnings.length) {
      window.GM?.ui?.showLibraryWarning?.(warnings);
      console.warn('Missing local libraries:', warnings);
    }
  }

  // Lightweight client-side privacy veil for static hosting (not real authentication).
  const GM_PAGE_PASSWORD = 'gm';
  const GM_UNLOCK_COOKIE = 'gm_access_week';
  const GM_UNLOCK_COOKIE_AGE = 7 * 24 * 60 * 60;
  const GM_COOKIE_PATH = (() => {
    try {
      const scriptUrl = document.currentScript?.src;
      return scriptUrl ? new URL('../', scriptUrl).pathname : new URL('./', window.location.href).pathname;
    } catch {
      return '/';
    }
  })();
  let gmPageUnlocked = false;

  function hasRememberedUnlock() {
    try {
      return document.cookie.split(';').some((cookie) => cookie.trim() === `${GM_UNLOCK_COOKIE}=1`);
    } catch {
      return false;
    }
  }

  function rememberUnlockForAWeek() {
    try {
      const secure = window.location.protocol === 'https:' ? '; Secure' : '';
      document.cookie = `${GM_UNLOCK_COOKIE}=1; Max-Age=${GM_UNLOCK_COOKIE_AGE}; Path=${GM_COOKIE_PATH}; SameSite=Strict${secure}`;
    } catch {
      // The password still unlocks this session when cookies are unavailable.
    }
  }

  function requirePagePassword() {
    if (gmPageUnlocked) return true;

    if (hasRememberedUnlock()) {
      gmPageUnlocked = true;
      document.documentElement.classList.remove('gm-password-locked');
      return true;
    }

    const isLocalDevelopment =
      window.location.hostname === 'localhost' ||
      window.location.hostname === '127.0.0.1' ||
      window.location.hostname === '[::1]';

    if (isLocalDevelopment) {
      gmPageUnlocked = true;
      document.documentElement.classList.remove('gm-password-locked');
      return true;
    }

    document.documentElement.classList.add('gm-password-locked');
    if (document.querySelector('.gm-password-overlay')) return false;

    const overlay = document.createElement('div');
    overlay.className = 'gm-password-overlay';
    overlay.innerHTML = `
      <div class="gm-password-card" role="dialog" aria-modal="true" aria-labelledby="gm-password-title">
        <h1 id="gm-password-title">Game Master</h1>
        <p>Enter the password to open the GM tools.</p>
        <form class="gm-password-form">
          <input type="password" autocomplete="current-password" aria-label="Password" required>
          <button type="submit">Unlock</button>
          <div class="gm-password-error" aria-live="polite"></div>
        </form>
      </div>
    `;

    document.body.appendChild(overlay);
    const form = overlay.querySelector('.gm-password-form');
    const input = form?.querySelector('input');
    const error = overlay.querySelector('.gm-password-error');

    form?.addEventListener('submit', (event) => {
      event.preventDefault();
      if (input?.value === GM_PAGE_PASSWORD) {
        gmPageUnlocked = true;
        rememberUnlockForAWeek();
        overlay.remove();
        document.documentElement.classList.remove('gm-password-locked');
        window.dispatchEvent(new CustomEvent('gm-page-unlocked'));
        init().catch(console.error);
        return;
      }
      if (error) error.textContent = 'Incorrect password.';
      input?.select?.();
    });

    window.setTimeout(() => input?.focus?.(), 0);
    return false;
  }

  async function init() {
    let lanSession = null;
    try {
      const response = await fetch('/api/status', { cache: 'no-store' });
      if (response.ok && (response.headers.get('content-type') || '').includes('application/json')) {
        const marker = await response.json();
        if (Object.prototype.hasOwnProperty.call(marker, 'configured')) lanSession = await window.GM.lan?.ensureLogin?.();
      }
    } catch { /* Static hosting has no LAN API. */ }
    if (!lanSession && !requirePagePassword()) return;
    window.GM.storage = window.GM.storage || {};
    if (!lanSession) registerPwa().catch(() => {});

    try {
      const moduleUrl = new URL('./data-manager.js', appScriptUrl || new URL('./', window.location.href));
      moduleUrl.searchParams.set('v', appScriptUrl?.searchParams?.get('v') || 'gm-v75-20261229');
      await import(moduleUrl.href);
      await window.GM.data?.init?.();
    } catch (err) {
      console.error('Data folder manager failed to load', err);
    }

    if (!window.GM.referenceIndex) {
      try {
        const moduleUrl = new URL('./reference-index.js', appScriptUrl || new URL('./', window.location.href));
        // Cache-bust the reference-index module when the index editor changes.
        moduleUrl.searchParams.set('v', appScriptUrl?.searchParams?.get('v') || 'gm-v77-20261229');
        await import(moduleUrl.href);
      } catch (err) {
        console.error('Reference Index Builder failed to load', err);
      }
    }

    try {
      const moduleUrl = new URL('./monster-importer.js', appScriptUrl || new URL('./', window.location.href));
      moduleUrl.searchParams.set('v', appScriptUrl?.searchParams?.get('v') || 'gm-v77-20261229');
      await import(moduleUrl.href);
    } catch (err) {
      console.error('Monster importer failed to load', err);
    }

    try {
      await window.GM.sidebarData?.readyPromise;
      const folder = await window.GM.data?.loadFolderContents?.();
      if (folder) {
        if (folder.rules && window.GM.sidebarData?.importMarkdownFromText) {
          window.GM.sidebarData.importMarkdownFromText('rules', folder.rules);
        }
        if (window.GM.sidebarData?.loadActiveFromFolder) {
          await window.GM.sidebarData.loadActiveFromFolder(folder);
        } else if (folder.current && window.GM.sidebarData?.importMarkdownFromText) {
          window.GM.sidebarData.importMarkdownFromText('current', folder.current);
        }
      }
      window.GM.tools?.sendMessage?.({ type: 'gm-refresh-initiative-documents' });
      await window.GM.referenceIndex?.loadIndexFile?.();
      if (window.GM.referenceIndex && window.GM.data?.getStatus?.().connected && !window.GM.data?.getStatus?.().readOnly) {
        try { await window.GM.data.ensureStructure?.(); } catch { /* folder can remain read-only */ }
        try {
          const existingIndex = await window.GM.data.readFile('index.json');
          if (!existingIndex) await window.GM.data.writeFile('index.json', window.GM.referenceIndex.buildIndexJson());
        } catch { /* keep in-memory index */ }
      }
    } catch (err) {
      console.warn('Connected data folder could not be loaded', err);
    }

    window.GM.popup?.init?.();
    window.GM.bookmarks?.init?.();
    window.GM.notes?.init?.();
    window.GM.search?.init?.();
    window.GM.ui?.init?.();
    try {
      const sharedConfig = await window.GM.data?.readFile?.('config.js');
      if (sharedConfig) window.GM.ui?.loadSharedBookConfig?.(sharedConfig);
    } catch (err) {
      console.warn('Shared rulebook config could not be loaded:', err);
    }
    await checkLocalLibraries();
    await window.GM.pdfviewer?.init?.();
    window.GM.capture?.init?.();

    // Search indexing opens and reads whole PDFs. Leave it on-demand on
    // phones and tablets so Safari does not parse every book during startup.
    const isTouchTablet = navigator.maxTouchPoints > 1
      && /MacIntel/.test(navigator.platform || '');
    const deferPdfSearchIndexing = Boolean(window.GM.ui?.isMobileSidebarViewport?.())
      || /Android|iPhone|iPad|iPod/i.test(navigator.userAgent || '')
      || isTouchTablet;
    if (!deferPdfSearchIndexing && window.GM.search?.preloadSearchIndexes) {
      window.GM.search.preloadSearchIndexes().catch(console.error);
    }

    window.addEventListener('resize', debounce(() => {
      window.GM.ui?.applySidebarWidthFromState?.();
      window.GM.pdfviewer?.refreshActiveViewer?.().catch?.(console.error);
    }, 150));

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        window.GM.pdfviewer?.refreshActiveViewer?.().catch?.(console.error);
        window.GM.app?.checkForUpdates?.({ activateWaiting: false }).catch?.(() => {});
      } else {
        window.GM.storage?.saveState?.();
      }
    });

    // Periodically check for a newer service worker while the app is open.
    window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        window.GM.app?.checkForUpdates?.({ activateWaiting: false }).catch?.(() => {});
      }
    }, 5 * 60 * 1000);

    window.addEventListener('beforeunload', () => {
      window.GM.storage?.saveState?.();
    });
    window.addEventListener('pagehide', () => {
      window.GM.storage?.saveState?.();
    });
  }

  window.GM.app = { checkForUpdates, registerPwa };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
      init().catch(console.error);
    }, { once: true });
  } else {
    init().catch(console.error);
  }
})();
