/* Inline rule link preview popover (hover on desktop, long-press on touch). */
(() => {
  const HOVER_OPEN_DELAY_MS = 280;
  const HOVER_CLOSE_DELAY_MS = 220;
  const LONG_PRESS_MS = 420;
  const MAX_SNIPPET_CHARS = 340;

  let popoverEl = null;
  let openTimer = 0;
  let closeTimer = 0;
  let longPressTimer = 0;
  let activeLink = null;
  let suppressNextClick = false;
  let requestSeq = 0;
  const singlePageCache = new Map();

  function escapeHtml(value) {
    return String(value || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function escapeRegExp(value) {
    return String(value || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  function clearTimers() {
    if (openTimer) { window.clearTimeout(openTimer); openTimer = 0; }
    if (closeTimer) { window.clearTimeout(closeTimer); closeTimer = 0; }
    if (longPressTimer) { window.clearTimeout(longPressTimer); longPressTimer = 0; }
  }

  function ensurePopover() {
    if (popoverEl && popoverEl.isConnected) return popoverEl;
    const el = document.createElement('div');
    el.id = 'gmRulePreviewPopover';
    el.className = 'gm-rule-preview';
    el.setAttribute('role', 'tooltip');
    el.hidden = true;
    el.addEventListener('pointerenter', () => {
      if (closeTimer) { window.clearTimeout(closeTimer); closeTimer = 0; }
    });
    el.addEventListener('pointerleave', (event) => {
      if (event.pointerType === 'mouse') scheduleClose();
    });
    document.body.appendChild(el);
    popoverEl = el;
    return el;
  }

  function closePopover() {
    clearTimers();
    requestSeq += 1;
    activeLink = null;
    if (popoverEl) {
      popoverEl.hidden = true;
      popoverEl.removeAttribute('data-open');
    }
  }

  function scheduleClose() {
    if (closeTimer) window.clearTimeout(closeTimer);
    closeTimer = window.setTimeout(closePopover, HOVER_CLOSE_DELAY_MS);
  }

  function positionPopover(linkEl) {
    const el = ensurePopover();
    const rect = linkEl.getBoundingClientRect();
    const margin = 10;
    const vw = window.innerWidth || document.documentElement.clientWidth || 1024;
    const vh = window.innerHeight || document.documentElement.clientHeight || 768;

    el.style.visibility = 'hidden';
    el.hidden = false;
    const popRect = el.getBoundingClientRect();

    let left = rect.right + margin;
    if (left + popRect.width > vw - margin) {
      left = Math.max(margin, rect.left - popRect.width - margin);
    }
    if (left + popRect.width > vw - margin) {
      left = Math.max(margin, Math.min(vw - popRect.width - margin, rect.left));
    }

    let top = rect.top - 4;
    if (top + popRect.height > vh - margin) {
      top = Math.max(margin, vh - popRect.height - margin);
    }

    el.style.left = `${Math.round(left)}px`;
    el.style.top = `${Math.round(top)}px`;
    el.style.visibility = '';
    el.setAttribute('data-open', 'true');
  }

  function findMatchingIndexEntry(tab, page, label, highlight) {
    const refApi = window.GM.referenceIndex;
    if (!refApi?.getIndex) return null;
    const targetBook = String(tab || '').toLowerCase();
    const targetPage = Number(page) || 0;
    const index = refApi.getIndex() || {};

    let byBookAndPage = null;
    for (const [category, bucket] of Object.entries(index)) {
      for (const [key, entry] of Object.entries(bucket || {})) {
        const src = String(entry.source || '');
        const match = src.match(/^([^/?#]+)\/(\d+)/);
        if (!match) continue;
        const entryBook = match[1].toLowerCase();
        const entryPage = Number(match[2]) || 0;
        if (entryBook !== targetBook || entryPage !== targetPage) continue;
        const candidate = { category, key, ...entry };
        const normLabel = String(label || '').trim().toLowerCase();
        const normHighlight = String(highlight || '').trim().toLowerCase();
        const entryLabel = String(entry.label || '').trim().toLowerCase();
        if ((normHighlight && entryLabel === normHighlight) || (normLabel && entryLabel === normLabel)) {
          return candidate;
        }
        if (!byBookAndPage) byBookAndPage = candidate;
      }
    }

    if (highlight && refApi.findEntry) {
      const hit = refApi.findEntry(highlight, [], tab);
      if (hit && !hit.ambiguous) return hit;
    }
    if (label && refApi.findEntry) {
      const hit = refApi.findEntry(label, [], tab);
      if (hit && !hit.ambiguous) return hit;
    }
    return byBookAndPage;
  }

  function buildSnippetHtml(pageText, highlightPhrase, fallbackLabel) {
    const text = String(pageText || '').replace(/\s+/g, ' ').trim();
    if (!text) return '';

    const needleCandidates = [highlightPhrase, fallbackLabel]
      .map((s) => String(s || '').trim())
      .filter((s) => s.length >= 2);

    let matchIndex = -1;
    let matchedNeedle = '';
    const lowerText = text.toLowerCase();
    for (const needle of needleCandidates) {
      const idx = lowerText.indexOf(needle.toLowerCase());
      if (idx !== -1) {
        matchIndex = idx;
        matchedNeedle = needle;
        break;
      }
    }

    let start = 0;
    let end = Math.min(text.length, MAX_SNIPPET_CHARS);
    if (matchIndex !== -1) {
      start = Math.max(0, matchIndex - 95);
      end = Math.min(text.length, matchIndex + matchedNeedle.length + 210);
      if (start > 0) {
        const nextSpace = text.indexOf(' ', start);
        if (nextSpace !== -1 && nextSpace < matchIndex) start = nextSpace + 1;
      }
      if (end < text.length) {
        const prevSpace = text.lastIndexOf(' ', end);
        if (prevSpace > matchIndex + matchedNeedle.length) end = prevSpace;
      }
    } else if (text.length > MAX_SNIPPET_CHARS) {
      const prevSpace = text.lastIndexOf(' ', MAX_SNIPPET_CHARS);
      if (prevSpace > 120) end = prevSpace;
    }

    let snippet = escapeHtml(text.slice(start, end).trim());
    if (matchedNeedle) {
      const safePattern = escapeRegExp(escapeHtml(matchedNeedle));
      try {
        snippet = snippet.replace(new RegExp(`(${safePattern})`, 'i'), '<mark>$1</mark>');
      } catch {}
    }
    return `${start > 0 ? '…' : ''}${snippet}${end < text.length ? '…' : ''}`;
  }

  async function fetchPageSnippetText(tab, displayPage) {
    const cacheKey = `${tab}::${displayPage}`;
    if (singlePageCache.has(cacheKey)) return singlePageCache.get(cacheKey);

    const cachedFromSearch = window.GM.search?.getCachedPageText?.(tab, displayPage);
    if (cachedFromSearch) {
      singlePageCache.set(cacheKey, cachedFromSearch);
      return cachedFromSearch;
    }

    const fromSearchLoader = await window.GM.search?.getPageText?.(tab, displayPage);
    if (fromSearchLoader) {
      singlePageCache.set(cacheKey, fromSearchLoader);
      return fromSearchLoader;
    }
    return '';
  }

  function renderPopoverContent(el, info, snippetState) {
    const bookTitle = window.BOOKS?.[info.tab]?.title || info.tab;
    const categoryLabel = info.entry?.category
      ? String(info.entry.category).replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())
      : '';
    const tags = Array.isArray(info.entry?.tags) ? info.entry.tags : [];
    const aliases = Array.isArray(info.entry?.aliases) ? info.entry.aliases : [];
    const canEdit = Boolean(info.entry && !window.GM.data?.getStatus?.().readOnly && window.GM.referenceIndex?.openEntryEditor);

    let snippetHtml = '';
    if (snippetState.status === 'loading') {
      snippetHtml = '<div class="gm-rule-preview-status">Loading page excerpt…</div>';
    } else if (snippetState.status === 'ready' && snippetState.html) {
      snippetHtml = `<p class="gm-rule-preview-excerpt">${snippetState.html}</p>`;
    } else {
      snippetHtml = '<div class="gm-rule-preview-status">No text excerpt available for this page.</div>';
    }

    const tagsHtml = tags.length
      ? `<div class="gm-rule-preview-tags">${tags.map((t) => `<span class="gm-rule-tag">${escapeHtml(t)}</span>`).join('')}</div>`
      : '';
    const aliasesHtml = aliases.length
      ? `<div class="gm-rule-preview-aliases">Also: ${escapeHtml(aliases.join(', '))}</div>`
      : '';

    el.innerHTML = `
      <div class="gm-rule-preview-header">
        <strong class="gm-rule-preview-title">${escapeHtml(info.entry?.label || info.label)}</strong>
        ${categoryLabel ? `<span class="gm-rule-preview-type">${escapeHtml(categoryLabel)}</span>` : ''}
      </div>
      <div class="gm-rule-preview-meta">${escapeHtml(bookTitle)} · p. ${escapeHtml(info.displayPage)}</div>
      ${aliasesHtml}
      ${tagsHtml}
      ${snippetHtml}
      <div class="gm-rule-preview-actions">
        <button type="button" class="gm-rule-preview-btn primary" data-preview-action="open">Open in Book ↗</button>
        ${canEdit ? '<button type="button" class="gm-rule-preview-btn" data-preview-action="edit">Edit</button>' : ''}
      </div>
    `;

    el.querySelector('[data-preview-action="open"]')?.addEventListener('click', () => {
      closePopover();
      window.GM.ui?.setWorkspaceMode?.('rulebooks', { skipViewerRestore: true });
      window.GM.pdfviewer?.setTabAndPage?.(info.tab, info.displayPage, { highlightText: info.highlight });
    });
    el.querySelector('[data-preview-action="edit"]')?.addEventListener('click', () => {
      const entry = info.entry;
      closePopover();
      if (entry) window.GM.referenceIndex?.openEntryEditor?.(entry);
    });
  }

  async function openPopoverForLink(linkEl) {
    const tab = String(linkEl?.dataset?.tab || '').trim();
    const displayPage = Number(linkEl?.dataset?.page || 0);
    if (!tab || !displayPage) return;

    const label = String(linkEl.textContent || '').trim() || `${tab} p. ${displayPage}`;
    const highlight = String(linkEl.dataset.highlight || '').trim();
    const entry = findMatchingIndexEntry(tab, displayPage, label, highlight);
    const info = { tab, displayPage, label, highlight, entry };

    const seq = ++requestSeq;
    activeLink = linkEl;
    const el = ensurePopover();

    const cachedText = window.GM.search?.getCachedPageText?.(tab, displayPage) || singlePageCache.get(`${tab}::${displayPage}`) || '';
    if (cachedText) {
      renderPopoverContent(el, info, { status: 'ready', html: buildSnippetHtml(cachedText, highlight, label) });
      positionPopover(linkEl);
      return;
    }

    renderPopoverContent(el, info, { status: 'loading' });
    positionPopover(linkEl);

    try {
      const pageText = await fetchPageSnippetText(tab, displayPage);
      if (seq !== requestSeq || activeLink !== linkEl) return;
      renderPopoverContent(el, info, {
        status: pageText ? 'ready' : 'empty',
        html: pageText ? buildSnippetHtml(pageText, highlight, label) : '',
      });
      positionPopover(linkEl);
    } catch {
      if (seq !== requestSeq || activeLink !== linkEl) return;
      renderPopoverContent(el, info, { status: 'empty' });
      positionPopover(linkEl);
    }
  }

  function findRuleLink(target) {
    if (!target || typeof target.closest !== 'function') return null;
    const link = target.closest('a[data-tab][data-page]');
    if (!link) return null;
    if (link.closest('#sidebarContent') || link.closest('.gm-popup-panel')) return link;
    return null;
  }

  function bind() {
    document.addEventListener('pointerenter', (event) => {
      if (event.pointerType !== 'mouse') return;
      const link = findRuleLink(event.target);
      if (!link) return;
      if (closeTimer) { window.clearTimeout(closeTimer); closeTimer = 0; }
      if (link === activeLink && popoverEl && !popoverEl.hidden) return;
      if (openTimer) window.clearTimeout(openTimer);
      openTimer = window.setTimeout(() => openPopoverForLink(link), HOVER_OPEN_DELAY_MS);
    }, true);

    document.addEventListener('pointerleave', (event) => {
      if (event.pointerType !== 'mouse') return;
      const link = findRuleLink(event.target);
      if (!link) return;
      if (openTimer) { window.clearTimeout(openTimer); openTimer = 0; }
      scheduleClose();
    }, true);

    document.addEventListener('touchstart', (event) => {
      const link = findRuleLink(event.target);
      if (!link) return;
      if (longPressTimer) window.clearTimeout(longPressTimer);
      longPressTimer = window.setTimeout(() => {
        suppressNextClick = true;
        openPopoverForLink(link);
      }, LONG_PRESS_MS);
    }, { passive: true, capture: true });

    document.addEventListener('touchend', () => {
      if (longPressTimer) { window.clearTimeout(longPressTimer); longPressTimer = 0; }
    }, { passive: true, capture: true });

    document.addEventListener('touchmove', () => {
      if (longPressTimer) { window.clearTimeout(longPressTimer); longPressTimer = 0; }
    }, { passive: true, capture: true });

    document.addEventListener('click', (event) => {
      if (suppressNextClick) {
        suppressNextClick = false;
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      if (popoverEl && !popoverEl.hidden && !popoverEl.contains(event.target) && !findRuleLink(event.target)) {
        closePopover();
      }
    }, true);

    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && popoverEl && !popoverEl.hidden) {
        closePopover();
      }
    });

    window.addEventListener('scroll', () => {
      if (popoverEl && !popoverEl.hidden) closePopover();
    }, true);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bind, { once: true });
  } else {
    bind();
  }

  window.GM = window.GM || {};
  window.GM.rulePreview = {
    openForLink: openPopoverForLink,
    close: closePopover,
  };
})();
