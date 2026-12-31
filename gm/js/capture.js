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
      ['notes', 'Add to Quick Notes'],
      ['send-to-note', 'Send to Note Document…'],
      ['send-to-clue', 'Send to Clue / Network…'],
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

        if (action === 'send-to-clue') {
          const bookTitle = current.book?.title || current.tab || 'Book';
          const refLink = `[[${current.tab}/${current.displayPage}|${bookTitle} p. ${current.displayPage}]]`;
          const firstLine = String(current.rawText || current.text).split('\n')[0] || '';
          const suggestedName = truncate(firstLine.replace(/[.!?].*$/, '') || firstLine, 60);
          window.GM.popup?.hide?.();
          window.GM.ui?.sendToClues?.({
            kind: 'clue',
            name: suggestedName,
            summary: `${refLink} ${current.text}`,
          });
          return;
        }

        if (action === 'send-to-note') {
          window.GM.popup?.hide?.();
          await openSendSelectionToNoteDialog(current);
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
        else if (action === 'send-to-note') (window.GM?.ui?.alertDialog || window.alert)(`Could not send selection to note: ${err?.message || err}`);
      }
    });

    return wrap;
  }

  async function openSendSelectionToNoteDialog(ctx) {
    const dataApi = window.GM.data;
    const status = dataApi?.getStatus?.() || {};
    if (!status.connected || status.readOnly) {
      (window.GM?.ui?.alertDialog || window.alert)(
        status.readOnly
          ? 'Server data is read-only. Download a copy and connect a local data folder to update notes.'
          : 'Connect a data folder first to send selections to a note.'
      );
      return;
    }

    const bookTitle = ctx.book?.title || ctx.tab || 'Book';
    const refLink = `[[${ctx.tab}/${ctx.displayPage}|${bookTitle} p. ${ctx.displayPage}]]`;
    const snippetText = `${ctx.text} (${refLink})`;

    let docPaths = [];
    try {
      const files = await dataApi.listFiles();
      docPaths = (Array.isArray(files) ? files : [])
        .map((entry) => String(typeof entry === 'string' ? entry : entry?.path || '').trim())
        .filter((path) => /^(?:notes|characters|NPCs and Monsters|monsters)\/.*\.md$/i.test(path))
        .sort((a, b) => a.localeCompare(b));
    } catch {}

    const activePath = String(window.GM.sidebarData?.getActiveDocument?.()?.path || '').trim();
    const dialog = document.createElement('dialog');
    dialog.className = 'gm-modal-dialog';
    const form = document.createElement('form');
    form.method = 'dialog';
    form.className = 'gm-modal-form';

    const heading = document.createElement('h3');
    heading.className = 'gm-modal-title';
    heading.textContent = 'Send selection to note';

    const selectLabel = document.createElement('label');
    selectLabel.textContent = 'Target note';
    selectLabel.style.cssText = 'display:grid;gap:4px;font-size:13px;';
    const select = document.createElement('select');
    const newOpt = document.createElement('option');
    newOpt.value = '__new__';
    newOpt.textContent = '+ Create new note…';
    select.appendChild(newOpt);
    docPaths.forEach((path) => {
      const opt = document.createElement('option');
      opt.value = path;
      opt.textContent = path.replace(/\.md$/i, '');
      select.appendChild(opt);
    });
    if (activePath && docPaths.includes(activePath)) select.value = activePath;
    else if (docPaths.length) select.value = docPaths[0];
    selectLabel.appendChild(select);

    const newNameLabel = document.createElement('label');
    newNameLabel.textContent = 'New note name';
    newNameLabel.style.cssText = 'display:grid;gap:4px;font-size:13px;';
    const newNameInput = document.createElement('input');
    newNameInput.type = 'text';
    newNameInput.placeholder = 'e.g. Red Rock Clues';
    newNameLabel.appendChild(newNameInput);

    const syncNewField = () => {
      newNameLabel.hidden = select.value !== '__new__';
      if (!newNameLabel.hidden) newNameInput.focus();
    };
    select.addEventListener('change', syncNewField);

    const snippetLabel = document.createElement('label');
    snippetLabel.textContent = 'Text to append';
    snippetLabel.style.cssText = 'display:grid;gap:4px;font-size:13px;';
    const snippetArea = document.createElement('textarea');
    snippetArea.rows = 4;
    snippetArea.value = snippetText;
    snippetLabel.appendChild(snippetArea);

    const actions = document.createElement('div');
    actions.className = 'gm-modal-actions';
    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.textContent = 'Cancel';
    const saveBtn = document.createElement('button');
    saveBtn.type = 'submit';
    saveBtn.className = 'primary';
    saveBtn.textContent = 'Append to note';
    actions.append(cancelBtn, saveBtn);

    form.append(heading, selectLabel, newNameLabel, snippetLabel, actions);
    dialog.appendChild(form);
    document.body.appendChild(dialog);
    syncNewField();

    const close = () => {
      if (dialog.open) dialog.close();
      dialog.remove();
    };
    cancelBtn.addEventListener('click', close);
    dialog.addEventListener('cancel', (event) => {
      event.preventDefault();
      close();
    });
    dialog.addEventListener('click', (event) => {
      if (event.target === dialog) close();
    });

    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const bodyText = snippetArea.value.trim();
      if (!bodyText) return;
      saveBtn.disabled = true;
      try {
        let targetPath = select.value;
        if (targetPath === '__new__') {
          const title = newNameInput.value.trim();
          if (!title) {
            newNameInput.focus();
            saveBtn.disabled = false;
            return;
          }
          const slug = title
            .normalize('NFKD')
            .replace(/[\u0300-\u036f]/g, '')
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/^-+|-+$/g, '') || 'note';
          targetPath = `notes/${slug}.md`;
          const doc = `---\ntype: note\nname: ${title.replace(/[\r\n]/g, ' ')}\n---\n\n${bodyText}\n`;
          await dataApi.writeFile(targetPath, doc);
        } else {
          const existing = String(await dataApi.readFile(targetPath) || '');
          const separator = existing.endsWith('\n\n') ? '' : (existing.endsWith('\n') ? '\n' : '\n\n');
          await dataApi.writeFile(targetPath, `${existing}${separator}${bodyText}\n`, false, existing);
        }
        close();
        await window.GM.sidebarData?.openDocument?.(targetPath);
        window.GM.ui?.setSidebarTab?.('current');
        window.GM.ui?.showToast?.(`Added selection to ${targetPath.replace(/\.md$/i, '')}`);
      } catch (err) {
        saveBtn.disabled = false;
        (window.GM?.ui?.alertDialog || window.alert)(`Could not save to note: ${err?.message || err}`);
      }
    });

    dialog.showModal();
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
