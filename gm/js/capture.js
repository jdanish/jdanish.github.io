(function () {
  window.GM = window.GM || {};

  const state = {
    boundIframes: new WeakSet(),
    boundDocs: new WeakSet(),
    touchTimer: null,
    touchPoint: null,
    lastContext: null,
    cachedSelection: null,
    observer: null,
  };

  function getBooks() {
    return window.BOOKS || {};
  }

  function getActiveTab() {
    return window.GM.pdfviewer?.getActiveTab?.() || window.GM.storage?.state?.activeTab || Object.keys(getBooks())[0] || null;
  }

  function normalizeText(text) {
    return String(text || '').replace(/\s+/g, ' ').trim();
  }

  function normalizeSelectionLines(text) {
    return String(text || '')
      .replace(/\r\n/g, '\n').replace(/\r/g, '\n')
      .split('\n')
      .map((line) => line.replace(/[\t ]+/g, ' ').trim())
      .filter(Boolean)
      .join('\n');
  }

  function truncate(text, max = 120) {
    const clean = normalizeText(text);
    return clean.length <= max ? clean : `${clean.slice(0, max - 1)}…`;
  }

  function escapeHtml(text) {
    return String(text || '')
      .replace(/&/g, '&amp;')
      .replace(/"/g, '&quot;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/'/g, '&#39;');
  }

  function captureSelectionSnapshot(ctx) {
    if (!ctx?.text) return;
    state.cachedSelection = {
      tab: ctx.tab,
      text: ctx.text,
      rawText: ctx.rawText || ctx.text,
      rect: ctx.rect ? { ...ctx.rect } : null,
      displayPage: ctx.displayPage,
      book: ctx.book,
    };
  }

  function getViewerFrame() {
    return document.getElementById('viewerFrame');
  }

  function getActiveFrame() {
    return document.querySelector('.viewer.active iframe.pdf-frame') || null;
  }

  function getSelectionContext(iframe) {
    const activeFrame = iframe || getActiveFrame();
    if (!activeFrame) return null;

    const win = activeFrame.contentWindow;
    const doc = win?.document;
    if (!win || !doc) return null;

    const tab = getActiveTab();
    const book = tab ? getBooks()[tab] : null;
    const displayPage = Number(window.GM.pdfviewer?.getCurrentDisplayPage?.(tab) || window.GM.pdfviewer?.getDisplayPage?.(tab) || book?.defaultPage || 1);

    let selection = null;
    try {
      selection = win.getSelection?.() || doc.getSelection?.() || null;
    } catch {
      selection = null;
    }

    const rawText = normalizeSelectionLines(selection?.toString?.());
    const liveText = normalizeText(rawText);
    let rect = null;
    try {
      if (selection?.rangeCount) {
        rect = selection.getRangeAt(0).getBoundingClientRect?.() || null;
      }
    } catch {
      rect = null;
    }

    if (liveText) {
      const ctx = {
        iframe: activeFrame,
        win,
        doc,
        tab,
        book,
        displayPage,
        text: liveText,
        rawText,
        rect,
      };
      captureSelectionSnapshot(ctx);
      return ctx;
    }

    const cached = state.cachedSelection;
    if (cached && cached.tab === tab && cached.text) {
      return {
        iframe: activeFrame,
        win,
        doc,
        tab,
        book,
        displayPage,
        text: cached.text,
        rawText: cached.rawText || cached.text,
        rect: cached.rect || null,
      };
    }

    return null;
  }

  function copyText(text) {
    const value = String(text || '');
    if (!value) return Promise.resolve();

    if (navigator.clipboard?.writeText) {
      return navigator.clipboard.writeText(value);
    }

    const ta = document.createElement('textarea');
    ta.value = value;
    ta.style.position = 'fixed';
    ta.style.left = '-9999px';
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    document.body.removeChild(ta);
    return Promise.resolve();
  }

  function selectionPointFromContext(ctx, fallbackX, fallbackY) {
    const iframeRect = ctx.iframe.getBoundingClientRect();
    const rect = ctx.rect && Number.isFinite(ctx.rect.width) && Number.isFinite(ctx.rect.height) && ctx.rect.width > 0 && ctx.rect.height > 0
      ? ctx.rect
      : null;

    if (rect) {
      return {
        x: iframeRect.left + rect.left + Math.min(rect.width, Math.max(0, rect.width / 2)),
        y: iframeRect.top + rect.top + Math.min(rect.height, Math.max(0, rect.height / 2)),
      };
    }

    return {
      x: iframeRect.left + fallbackX,
      y: iframeRect.top + fallbackY,
    };
  }

  function renderMenu(ctx) {
    const wrap = document.createElement('div');
    wrap.className = 'capture-menu-content';

    const preview = document.createElement('div');
    preview.className = 'capture-menu-preview';
    preview.textContent = truncate(ctx.text, 120);

    const actions = document.createElement('div');
    actions.className = 'capture-menu-actions';

    const buttons = [
      ['bookmark', 'Create Bookmark'],
      ['index', 'Add to Reference Index'],
      ['copy-link', 'Copy Sidebar Link'],
      ['notes', 'Add to Notes'],
      ['copy-text', 'Copy Text'],
      ['create-monster', 'Create Monster/NPC Markdown'],
      ['close', 'Close'],
    ];

    buttons.forEach(([action, label]) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.dataset.action = action;
      btn.textContent = label;
      actions.appendChild(btn);
    });

    wrap.appendChild(preview);
    wrap.appendChild(actions);

    wrap.addEventListener('click', async (event) => {
      const btn = event.target.closest('[data-action]');
      if (!btn) return;

      const action = btn.dataset.action;
      const current = state.lastContext;
      if (!current) {
        window.GM.popup?.hide?.();
        return;
      }

      try {
        if (action === 'create-monster') {
          const created = await window.GM.monsterImporter?.createFromSelection?.(current.rawText || current.text, current);
          if (!created) throw new Error('The monster importer is not ready yet.');
          if (created.pendingFolderSelection) return;
          window.GM.popup?.hide?.();
          if (created.downloaded) {
            const message = created.fallbackReason
              ? `Downloaded ${created.filename}. The connected folder changed, so reconnect it before the next direct save.`
              : `Downloaded ${created.filename}.`;
            window.setTimeout(() => (window.GM?.ui?.alertDialog || window.alert)(message), 0);
          }
          return;
        }

        if (action === 'bookmark') {
          window.GM.popup?.hide?.();
          window.GM.bookmarks?.createBookmarkFromContext?.(current, {
            x: state.lastPoint?.x,
            y: state.lastPoint?.y,
          });
          return;
        }

        if (action === 'index') {
          const book = current.tab;
          const source = `${book}/${current.displayPage}?highlight=${encodeURIComponent(current.text)}`;
          const existing = window.GM.referenceIndex?.matchingEntries?.(current.text, [], book)?.[0] || null;
          window.GM.popup?.hide?.();
          window.setTimeout(() => window.GM.referenceIndex?.openEntryEditor?.({
            label: existing?.label || truncate(current.text, 80),
            category: existing?.category || window.GM.referenceIndex?.guessCategory?.(current.text, current.text, book) || 'other',
            source,
            ...(existing?.aliases ? { aliases: existing.aliases } : {}),
          }), 0);
          return;
        }

        if (action === 'close') {
          window.GM.popup?.hide?.();
          return;
        }

        if (action === 'copy-link') {
          const html = window.GM.bookmarks?.bookmarkToAnchor?.(
            { tab: current.tab, page: current.displayPage, highlight: current.text },
            truncate(current.text, 80)
          ) || '';
          await copyText(html);
          window.GM.popup?.hide?.();
        } else if (action === 'notes') {
          const bookTitle = current.book?.title || current.tab || 'Book';
          const noteLine = `• ${current.text} — ${bookTitle} p. ${current.displayPage}`;
          window.GM.notes?.appendText?.(noteLine);
          window.GM.notes?.open?.();
          window.GM.notes?.focus?.();
          window.GM.popup?.hide?.();
        } else if (action === 'copy-text') {
          await copyText(current.text);
          window.GM.popup?.hide?.();
        }
      } catch (err) {
        console.error(err);
        if (action === 'create-monster') (window.GM?.ui?.alertDialog || window.alert)(`Could not create monster/NPC Markdown: ${err?.message || err}`);
      }
    });

    return wrap;
  }

  function showMenuForSelection(ctx, x, y) {
    if (!ctx) return;
    state.lastContext = ctx;
    state.lastPoint = { x, y };
    window.GM.popup?.show?.({
      title: 'Selection',
      content: renderMenu(ctx),
      x,
      y,
      width: 280,
      className: 'capture-menu-popup',
    });
  }

  function clearTouchTimer() {
    if (state.touchTimer) {
      window.clearTimeout(state.touchTimer);
      state.touchTimer = null;
    }
    state.touchPoint = null;
  }

  function attachFrame(iframe) {
    if (!iframe || state.boundIframes.has(iframe)) return;
    state.boundIframes.add(iframe);

    const bindDoc = () => {
      const win = iframe.contentWindow;
      const doc = win?.document;
      if (!win || !doc || state.boundDocs.has(doc)) return;
      state.boundDocs.add(doc);

      const handleContextMenu = (event) => {
        const ctx = getSelectionContext(iframe);
        if (!ctx) return;
        event.preventDefault();
        event.stopPropagation();
        event.stopImmediatePropagation?.();
        const { x, y } = selectionPointFromContext(ctx, event.clientX, event.clientY);
        showMenuForSelection(ctx, x, y);
      };

      const handleSelectionChange = () => {
        const ctx = getSelectionContext(iframe);
        if (ctx) captureSelectionSnapshot(ctx);
      };

      win.addEventListener('contextmenu', handleContextMenu, true);
      doc.addEventListener('contextmenu', handleContextMenu, true);
      doc.addEventListener('selectionchange', handleSelectionChange, true);
      doc.addEventListener('mouseup', handleSelectionChange, true);

      doc.addEventListener('pointerdown', (event) => {
        if (event.pointerType !== 'touch') return;

        clearTouchTimer();
        state.touchPoint = { x: event.clientX, y: event.clientY };

        state.touchTimer = window.setTimeout(() => {
          const ctx = getSelectionContext(iframe);
          if (!ctx) return;
          const pt = state.touchPoint || { x: event.clientX, y: event.clientY };
          showMenuForSelection(ctx, pt.x + 12, pt.y + 12);
        }, 650);
      }, { passive: true });

      doc.addEventListener('pointerup', clearTouchTimer, { passive: true });
      doc.addEventListener('pointercancel', clearTouchTimer, { passive: true });
      doc.addEventListener('pointermove', (event) => {
        if (!state.touchTimer || event.pointerType !== 'touch') return;
        const pt = state.touchPoint;
        if (!pt) return;
        const moved = Math.abs(event.clientX - pt.x) + Math.abs(event.clientY - pt.y);
        if (moved > 14) clearTouchTimer();
      }, { passive: true });
    };

    if (iframe.contentWindow?.document?.readyState === 'complete' || iframe.contentWindow?.document?.readyState === 'interactive') {
      window.setTimeout(bindDoc, 0);
    }

    iframe.addEventListener('load', bindDoc);
  }

  function bindActiveViewer() {
    document.querySelectorAll('#viewerFrame iframe.pdf-frame').forEach((iframe) => {
      attachFrame(iframe);
    });
  }

  function observeViewerFrame() {
    const frame = getViewerFrame();
    if (!frame || state.observer) return;

    state.observer = new MutationObserver(() => {
      bindActiveViewer();
    });

    state.observer.observe(frame, { childList: true, subtree: true });
  }

  function init() {
    window.GM.popup?.init?.();
    bindActiveViewer();
    observeViewerFrame();
  }

  window.GM.capture = {
    init,
    bindActiveViewer,
    getSelectionContext,
  };
})();
