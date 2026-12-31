(() => {
  const DISPLAY_CHANNEL = 'gm-display-v1';
  const STORAGE_KEYS = {
    map: 'gm-display-map-state-v1',
    dice: 'gm-display-dice-v1',
    doc: 'gm-display-doc-v1',
    theme: 'gm-display-theme-v1',
    initiative: 'gm-display-initiative-v1',
    deck: 'gm-display-deck-v1',
    dramaticTask: 'gm-display-dramatic-v1',
    bgImage: 'gm-display-bg-image-v1',
  };

  const mapFrame = document.getElementById('displayMapFrame');
  const mapPane = document.querySelector('.display-map-pane');
  const bgImageEl = document.getElementById('displayBgImage');
  const diceOverlay = document.getElementById('displayDiceOverlay');
  const diceList = document.getElementById('displayDiceList');
  const docPanel = document.getElementById('displayDocPanel');
  const docCategory = document.getElementById('displayDocCategory');
  const docTitle = document.getElementById('displayDocTitle');
  const docBody = document.getElementById('displayDocBody');
  const docClose = document.getElementById('displayDocClose');
  const initPanel = document.getElementById('displayInitiativePanel');
  const initRound = document.getElementById('displayInitiativeRound');
  const initList = document.getElementById('displayInitiativeList');
  const initClose = document.getElementById('displayInitiativeClose');

  const query = new URLSearchParams(location.search);
  const channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel(DISPLAY_CHANNEL) : null;
  let lastLocalMessageAt = 0;
  let lastLanUpdatedAt = 0;
  let lanPollTimer = 0;
  let lanPollFailures = 0;
  // Tracks which mutually exclusive right-hand panel mode is active ('doc', 'deck', 'dramatic', or '').
  let activeRightPanelMode = '';

  function applyTheme(theme) {
    const resolved = theme === 'light' ? 'light' : 'dark';
    document.documentElement.dataset.theme = resolved;
    document.documentElement.style.colorScheme = resolved;
    window.GMThemeColors?.applyToDocument(window.GMThemeColors.load());
    try { localStorage.setItem(STORAGE_KEYS.theme, resolved); } catch {}
    try {
      mapFrame?.contentWindow?.postMessage({ type: 'gm-theme-change', theme: resolved }, '*');
    } catch {}
  }

  function initialTheme() {
    const fromQuery = query.get('theme');
    if (fromQuery === 'light' || fromQuery === 'dark') return fromQuery;
    try {
      const saved = localStorage.getItem(STORAGE_KEYS.theme);
      if (saved === 'light' || saved === 'dark') return saved;
    } catch {}
    try {
      const state = JSON.parse(localStorage.getItem('gm_screen_state_v5') || '{}');
      if (state.theme === 'light' || state.theme === 'dark') return state.theme;
    } catch {}
    return 'dark';
  }

  function sanitizeRollMarkup(markup) {
    const source = new DOMParser().parseFromString(String(markup || '').slice(0, 12000), 'text/html').body;
    const allowedTags = new Set(['DIV', 'SPAN', 'STRONG', 'SMALL']);
    const allowedClasses = /^[a-zA-Z0-9 _-]{0,160}$/;
    const copyNode = (node) => {
      if (node.nodeType === Node.TEXT_NODE) return document.createTextNode(node.textContent || '');
      if (node.nodeType !== Node.ELEMENT_NODE) return document.createDocumentFragment();
      const copy = allowedTags.has(node.tagName)
        ? document.createElement(node.tagName.toLowerCase())
        : document.createDocumentFragment();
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
      node.childNodes.forEach((child) => copy.appendChild(copyNode(child)));
      return copy;
    };
    const container = document.createElement('div');
    source.childNodes.forEach((child) => container.appendChild(copyNode(child)));
    return container.innerHTML;
  }

  function formatTime(ts) {
    const d = new Date(Number(ts));
    if (Number.isNaN(d.getTime())) return '';
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }

  function renderDiceRolls(rolls) {
    const publicRolls = (Array.isArray(rolls) ? rolls : [])
      .filter((item) => item && !item.isPrivate)
      .slice(0, 10);

    if (!publicRolls.length) {
      diceList.replaceChildren();
      diceOverlay.hidden = true;
      resetPanelPosition(diceOverlay, DICE_PANEL_POS_KEY);
      return;
    }

    diceList.replaceChildren();
    publicRolls.forEach((entry) => {
      const li = document.createElement('li');
      li.className = 'display-dice-item';

      const plainText = entry.markup
        ? (new DOMParser().parseFromString(String(entry.markup), 'text/html').body.textContent || '')
        : String(entry.summary || '');
      const isCritFail = Boolean(entry.isCritFail) || /crit fail/i.test(plainText);
      const isAce = Boolean(entry.isAce) || /\bace\b/i.test(plainText);
      if (isCritFail) li.classList.add('is-crit-fail');
      else if (isAce) li.classList.add('is-ace');

      const meta = document.createElement('div');
      meta.className = 'display-dice-meta';
      const who = document.createElement('span');
      who.className = 'display-dice-who';
      who.textContent = String(entry.name || 'GM');
      meta.appendChild(who);

      if (isCritFail) {
        const tag = document.createElement('span');
        tag.className = 'display-dice-tag crit';
        tag.textContent = 'Crit Fail';
        meta.appendChild(tag);
      } else if (isAce) {
        const tag = document.createElement('span');
        tag.className = 'display-dice-tag ace';
        tag.textContent = 'Ace';
        meta.appendChild(tag);
      }

      const timeStr = formatTime(entry.timestamp);
      if (timeStr) {
        const time = document.createElement('span');
        time.className = 'display-dice-time';
        time.textContent = timeStr;
        meta.appendChild(time);
      }

      const body = document.createElement('div');
      body.className = 'display-dice-result';
      if (entry.markup) {
        body.innerHTML = sanitizeRollMarkup(entry.markup);
        body.querySelectorAll('.dice-visual-results').forEach((el) => el.remove());
        // Apply color classes to outcome text (FAIL / SUCCESS / RAISE / CRIT FAIL / NOT KEPT)
        body.querySelectorAll('.multi-result-row strong, .result-label').forEach((el) => {
          const t = (el.textContent || '').trim().toUpperCase();
          if (t.includes('CRIT FAIL') || /\bFAIL\b/.test(t)) el.classList.add('outcome-fail');
          else if (t.includes('RAISE')) el.classList.add('outcome-raise');
          else if (t.includes('SUCCESS')) el.classList.add('outcome-success');
          else if (t.includes('NOT KEPT')) el.classList.add('outcome-dropped');
        });
        body.querySelectorAll('.multi-result-row').forEach((row) => {
          const strong = row.querySelector('strong');
          if (!strong) return;
          const totalEl = row.querySelector('.multi-die-total');
          if (totalEl) {
            if (strong.classList.contains('outcome-fail')) totalEl.classList.add('outcome-fail');
            else if (strong.classList.contains('outcome-raise')) totalEl.classList.add('outcome-raise');
            else if (strong.classList.contains('outcome-success')) totalEl.classList.add('outcome-success');
          }
        });
        const lineLabel = body.querySelector('.result-line .result-label');
        const lineTotal = body.querySelector('.result-line .result-total');
        if (lineLabel && lineTotal) {
          if (lineLabel.classList.contains('outcome-fail')) lineTotal.classList.add('outcome-fail');
          else if (lineLabel.classList.contains('outcome-raise')) lineTotal.classList.add('outcome-raise');
          else if (lineLabel.classList.contains('outcome-success')) lineTotal.classList.add('outcome-success');
        }
      } else {
        body.textContent = String(entry.summary || 'Roll');
      }

      li.append(meta, body);
      diceList.appendChild(li);
    });
    diceOverlay.hidden = false;
    // Re-apply/clamp saved position now that the panel is visible and has its real rendered height.
    if (diceOverlay.classList.contains('is-moved')) {
      const saved = readSavedPanelPosition(DICE_PANEL_POS_KEY);
      const next = saved
        ? clampPanelPosition(diceOverlay, saved.left, saved.top)
        : clampPanelPosition(diceOverlay, parseFloat(diceOverlay.style.left) || 16, parseFloat(diceOverlay.style.top) || 16);
      diceOverlay.style.left = `${next.left}px`;
      diceOverlay.style.top = `${next.top}px`;
    } else {
      applySavedPanelPosition(diceOverlay, DICE_PANEL_POS_KEY);
    }
  }

  function sanitizeDocHtml(html) {
    const parsed = new DOMParser().parseFromString(String(html || ''), 'text/html').body;
    parsed.querySelectorAll('script, iframe, object, embed, form, button, input, select, textarea').forEach((el) => el.remove());
    parsed.querySelectorAll('*').forEach((el) => {
      [...el.attributes].forEach((attr) => {
        const name = attr.name.toLowerCase();
        if (name.startsWith('on') || name === 'contenteditable') el.removeAttribute(attr.name);
        if ((name === 'href' || name === 'src') && /^\s*javascript:/i.test(attr.value)) el.removeAttribute(attr.name);
      });
    });
    parsed.querySelectorAll('img').forEach((img) => {
      img.removeAttribute('hidden');
      img.removeAttribute('loading');
      if (img.style.display === 'none') img.style.display = '';
      if (img.style.visibility === 'hidden') img.style.visibility = '';
    });
    return parsed.innerHTML;
  }

  // Sets or clears the fallback display background image (rejecting unsafe javascript: URLs).
  function setBgImage(bg) {
    if (!bgImageEl) return;
    const url = String(bg?.url || '').trim();
    if (!url || /^\s*javascript:/i.test(url)) {
      bgImageEl.hidden = true;
      bgImageEl.removeAttribute('src');
      return;
    }
    bgImageEl.src = url;
    bgImageEl.hidden = false;
  }

  // Returns true once the synced map has any visible content, used to auto-clear the bg prompt.
  function sceneHasVisibleContent(scene) {
    if (!scene || typeof scene !== 'object') return false;
    return Boolean(
      scene.background ||
      scene.scenePath ||
      (Array.isArray(scene.markers) && scene.markers.length) ||
      (Array.isArray(scene.strokes) && scene.strokes.length) ||
      (Array.isArray(scene.fogStrokes) && scene.fogStrokes.length)
    );
  }

  function showDoc(doc) {
    if (!doc || !doc.html) {
      if (activeRightPanelMode === 'doc') hideRightPanel();
      return;
    }
    activeRightPanelMode = 'doc';
    docCategory.textContent = String(doc.category || '').trim();
    docTitle.textContent = String(doc.title || 'Shared Document').trim();
    docBody.innerHTML = sanitizeDocHtml(doc.html);
    docBody.scrollTop = 0;
    docPanel.hidden = false;
  }

  function renderDeckPanel(data) {
    if (!data || !data.visible) {
      if (activeRightPanelMode === 'deck') hideRightPanel();
      return;
    }
    activeRightPanelMode = 'deck';
    docCategory.textContent = 'DECK';
    docTitle.textContent = 'Drawn Cards';
    const wrap = document.createElement('div');
    const summary = document.createElement('div');
    summary.className = 'display-deck-summary';
    const remaining = Number(data.remaining);
    summary.textContent = Number.isFinite(remaining) ? `${remaining} cards left in deck` : '';
    wrap.appendChild(summary);
    const draws = Array.isArray(data.draws) ? data.draws : [];
    if (!draws.length) {
      const empty = document.createElement('p');
      empty.className = 'display-panel-empty';
      empty.textContent = 'No cards drawn yet.';
      wrap.appendChild(empty);
    } else {
      const list = document.createElement('div');
      list.className = 'display-deck-list';
      draws.forEach((draw) => {
        const row = document.createElement('div');
        row.className = 'display-deck-card-row';
        if (draw.drawnBy) {
          const initials = document.createElement('span');
          initials.className = 'display-deck-initials';
          const parts = String(draw.drawnBy).trim().split(/\s+/).filter(Boolean);
          initials.textContent = parts.length >= 2 ? (parts[0][0] + parts[parts.length - 1][0]).toUpperCase() : String(draw.drawnBy).trim().slice(0, 2).toUpperCase();
          initials.title = String(draw.drawnBy);
          row.appendChild(initials);
        }
        const face = document.createElement('div');
        face.className = 'display-deck-card-face';
        if (draw.isJoker) face.classList.add('is-joker');
        else if (draw.isRed) face.classList.add('is-red');
        face.textContent = draw.isJoker ? '★ JKR' : `${draw.cardText || ''}${draw.suitSymbol || ''}`;
        const meta = document.createElement('div');
        meta.className = 'display-deck-card-meta';
        const name = document.createElement('div');
        name.className = 'display-deck-card-name';
        name.textContent = String(draw.label || (draw.isJoker ? 'Joker' : 'Card'));
        meta.appendChild(name);
        if (draw.reason) {
          const reason = document.createElement('div');
          reason.className = 'display-deck-card-reason';
          reason.textContent = String(draw.reason);
          meta.appendChild(reason);
        }
        row.append(face, meta);
        list.appendChild(row);
      });
      wrap.appendChild(list);
    }
    docBody.replaceChildren(wrap);
    docBody.scrollTop = 0;
    docPanel.hidden = false;
  }

  function renderDramaticTaskPanel(data) {
    if (!data || !data.visible) {
      if (activeRightPanelMode === 'dramatic') hideRightPanel();
      return;
    }
    activeRightPanelMode = 'dramatic';
    docCategory.textContent = 'DRAMATIC TASK';
    docTitle.textContent = String(data.name || 'Dramatic Task').trim();
    const wrap = document.createElement('div');
    if (data.status && data.status !== 'setup') {
      const tokens = Math.max(0, Number(data.tokens) || 0);
      const target = Math.max(1, Number(data.targetTokens) || 4);
      const round = Math.max(1, Number(data.round) || 1);
      const roundLimit = Math.max(1, Number(data.roundLimit) || 3);
      const score = document.createElement('div');
      score.className = 'display-dramatic-scoreboard';
      const tokEl = document.createElement('div');
      tokEl.className = 'display-dramatic-score';
      tokEl.innerHTML = `<strong>${tokens}</strong><span>of ${target} tokens</span>`;
      const roundEl = document.createElement('div');
      roundEl.className = 'display-dramatic-round';
      roundEl.innerHTML = `ROUND<strong>${round} / ${roundLimit}</strong>`;
      score.append(tokEl, roundEl);
      const bar = document.createElement('div');
      bar.className = 'display-dramatic-progress';
      const fill = document.createElement('span');
      fill.style.width = `${Math.min(100, Math.round((tokens / target) * 100))}%`;
      bar.appendChild(fill);
      wrap.append(score, bar);
      if (data.hasComplication) {
        const comp = document.createElement('div');
        comp.className = 'display-dramatic-complication';
        comp.innerHTML = '<strong>♣ CLUB COMPLICATION</strong>Task and Support rolls take −2. A failed roll during this complication fails the task.';
        wrap.appendChild(comp);
      }
      if (data.outcome) {
        const outcome = document.createElement('div');
        outcome.className = 'display-dramatic-outcome';
        outcome.textContent = String(data.outcome);
        wrap.appendChild(outcome);
      }
    }
    const participants = Array.isArray(data.participants) ? data.participants : [];
    if (!participants.length) {
      const empty = document.createElement('p');
      empty.className = 'display-panel-empty';
      empty.textContent = 'No participants yet.';
      wrap.appendChild(empty);
    } else {
      const list = document.createElement('div');
      list.className = 'display-dramatic-list';
      participants.forEach((item) => {
        const row = document.createElement('div');
        row.className = 'display-dramatic-row';
        if (item.hasComplication) row.classList.add('has-complication');
        if (item.isJoker) row.classList.add('is-joker');
        const card = document.createElement('span');
        card.className = 'display-init-card';
        if (!item.hasCard) card.classList.add('is-pending');
        else if (item.isJoker) card.classList.add('is-joker');
        else if (item.isRed) card.classList.add('is-red');
        card.textContent = item.isJoker ? '★' : (item.hasCard ? `${item.cardText || ''}${item.suitSymbol || ''}` : '···');
        const name = document.createElement('span');
        name.className = 'display-dramatic-name';
        name.textContent = String(item.name || 'Participant');
        row.append(card, name);
        if (item.hasComplication) {
          const badge = document.createElement('span');
          badge.className = 'display-dramatic-badge is-complication';
          badge.textContent = '♣ −2';
          row.appendChild(badge);
        } else if (item.isJoker) {
          const badge = document.createElement('span');
          badge.className = 'display-dramatic-badge is-joker';
          badge.textContent = '★ +2';
          row.appendChild(badge);
        }
        list.appendChild(row);
      });
      wrap.appendChild(list);
    }
    docBody.replaceChildren(wrap);
    docBody.scrollTop = 0;
    docPanel.hidden = false;
  }

  function hideRightPanel() {
    activeRightPanelMode = '';
    docPanel.hidden = true;
    docBody.replaceChildren();
    docTitle.textContent = '';
    docCategory.textContent = '';
  }

  function clampPanelPosition(panel, left, top) {
    const container = mapPane || document.body;
    const maxLeft = Math.max(8, container.clientWidth - panel.offsetWidth - 8);
    const maxTop = Math.max(8, container.clientHeight - panel.offsetHeight - 8);
    return {
      left: Math.min(Math.max(8, left), maxLeft),
      top: Math.min(Math.max(8, top), maxTop),
    };
  }

  const INIT_PANEL_POS_KEY = 'gm-display-panel-pos-init-v1';
  const DICE_PANEL_POS_KEY = 'gm-display-panel-pos-dice-v1';

  function readSavedPanelPosition(storageKey) {
    try {
      const saved = JSON.parse(localStorage.getItem(storageKey) || 'null');
      if (saved && Number.isFinite(saved.left) && Number.isFinite(saved.top)) return saved;
    } catch {}
    return null;
  }

  function applySavedPanelPosition(panel, storageKey) {
    if (!panel || panel.hidden) return;
    const saved = readSavedPanelPosition(storageKey);
    if (!saved) {
      panel.classList.remove('is-moved');
      panel.style.left = '';
      panel.style.top = '';
      return;
    }
    const clamped = clampPanelPosition(panel, saved.left, saved.top);
    panel.classList.add('is-moved');
    panel.style.left = `${clamped.left}px`;
    panel.style.top = `${clamped.top}px`;
  }

  function resetPanelPosition(panel, storageKey) {
    if (!panel) return;
    panel.classList.remove('is-moved');
    panel.style.left = '';
    panel.style.top = '';
    try { localStorage.removeItem(storageKey); } catch {}
  }

  // Makes overlay panels draggable by their header, clamped to the viewport, and persisted in localStorage;
  // double-clicking the header resets the panel to its default corner position.
  function makePanelDraggable(panel, handle, storageKey) {
    if (!panel || !handle) return;
    let dragging = null;
    handle.addEventListener('dblclick', (event) => {
      if (event.target.closest('button')) return;
      resetPanelPosition(panel, storageKey);
    });
    handle.addEventListener('pointerdown', (event) => {
      if (event.button !== 0 || event.target.closest('button')) return;
      const paneRect = (mapPane || document.body).getBoundingClientRect();
      const rect = panel.getBoundingClientRect();
      dragging = {
        pointerId: event.pointerId,
        offsetX: event.clientX - rect.left,
        offsetY: event.clientY - rect.top,
        paneLeft: paneRect.left,
        paneTop: paneRect.top,
      };
      panel.classList.add('is-moved', 'display-panel-dragging');
      panel.style.left = `${rect.left - paneRect.left}px`;
      panel.style.top = `${rect.top - paneRect.top}px`;
      handle.setPointerCapture?.(event.pointerId);
      event.preventDefault();
    });
    handle.addEventListener('pointermove', (event) => {
      if (!dragging || event.pointerId !== dragging.pointerId) return;
      const next = clampPanelPosition(panel, event.clientX - dragging.paneLeft - dragging.offsetX, event.clientY - dragging.paneTop - dragging.offsetY);
      panel.style.left = `${next.left}px`;
      panel.style.top = `${next.top}px`;
    });
    const endDrag = (event) => {
      if (!dragging || event.pointerId !== dragging.pointerId) return;
      panel.classList.remove('display-panel-dragging');
      try {
        localStorage.setItem(storageKey, JSON.stringify({
          left: parseFloat(panel.style.left) || 16,
          top: parseFloat(panel.style.top) || 16,
        }));
      } catch {}
      dragging = null;
    };
    handle.addEventListener('pointerup', endDrag);
    handle.addEventListener('pointercancel', endDrag);
    window.addEventListener('resize', () => {
      if (!panel.classList.contains('is-moved') || panel.hidden) return;
      const clamped = clampPanelPosition(panel, parseFloat(panel.style.left) || 16, parseFloat(panel.style.top) || 16);
      panel.style.left = `${clamped.left}px`;
      panel.style.top = `${clamped.top}px`;
    });
    applySavedPanelPosition(panel, storageKey);
  }

  function renderInitiative(data) {
    if (!initPanel || !initList) return;
    if (!data || !data.visible) {
      initPanel.hidden = true;
      initList.replaceChildren();
      return;
    }
    const roundNum = Math.max(1, Number(data.round) || 1);
    if (initRound) initRound.textContent = `R${String(roundNum).padStart(2, '0')}`;
    const items = Array.isArray(data.items) ? data.items : [];
    initList.replaceChildren();
    if (!items.length) {
      const empty = document.createElement('li');
      empty.className = 'display-initiative-empty';
      empty.textContent = 'No combatants yet.';
      initList.appendChild(empty);
      initPanel.hidden = false;
      return;
    }
    items.forEach((item) => {
      const li = document.createElement('li');
      li.className = 'display-initiative-item';
      if (item.isCurrent) li.classList.add('is-current');
      if (item.isJoker) li.classList.add('is-joker');

      const card = document.createElement('span');
      card.className = 'display-init-card';
      if (!item.hasCard) card.classList.add('is-pending');
      else if (item.isJoker) card.classList.add('is-joker');
      else if (item.isRed) card.classList.add('is-red');
      card.textContent = item.isJoker ? '★' : `${item.cardText || ''}${item.suitSymbol || ''}`;

      const name = document.createElement('span');
      name.className = 'display-init-name';
      name.textContent = String(item.name || 'Combatant');

      const avatar = document.createElement('span');
      avatar.className = 'display-init-portrait';
      if (item.isMonster) avatar.classList.add('is-monster');
      if (item.isMonster && item.isWildCard) avatar.classList.add('is-wild-card');
      const sil = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      sil.setAttribute('viewBox', '0 0 40 40');
      sil.setAttribute('aria-hidden', 'true');
      if (item.isMonster) {
        const head = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        head.setAttribute('d', 'M12 12 5 4l11 5c1-2 3-3 4-3s3 1 4 3l11-5-7 9c1 2 2 4 2 7 0 8-4 13-10 13s-10-5-10-13c0-3 1-6 2-8Z');
        sil.appendChild(head);
      } else {
        const head = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
        head.setAttribute('cx', '20');
        head.setAttribute('cy', '13');
        head.setAttribute('r', '6');
        const body = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        body.setAttribute('d', 'M8 34c.8-7.2 5.7-11 12-11s11.2 3.8 12 11');
        sil.append(head, body);
      }
      avatar.appendChild(sil);
      if (item.portraitUrl && !/^\s*javascript:/i.test(String(item.portraitUrl))) {
        const img = document.createElement('img');
        img.alt = '';
        img.src = String(item.portraitUrl);
        img.addEventListener('load', () => avatar.classList.add('has-image'));
        img.addEventListener('error', () => { avatar.classList.remove('has-image'); img.remove(); });
        avatar.appendChild(img);
      }

      li.append(avatar, card, name);

      if (item.isHeld) {
        const hFlag = document.createElement('span');
        hFlag.className = 'display-init-flag is-hold';
        hFlag.textContent = 'HLD';
        li.appendChild(hFlag);
      }
      if (item.isShaken) {
        const flag = document.createElement('span');
        flag.className = 'display-init-flag';
        flag.textContent = 'SHK';
        li.appendChild(flag);
      }
      if (item.isCurrent) {
        const dot = document.createElement('span');
        dot.className = 'display-init-now';
        dot.setAttribute('aria-label', 'Current turn');
        li.appendChild(dot);
      }
      initList.appendChild(li);
    });
    initPanel.hidden = false;
  }

  function hideDoc() { hideRightPanel(); }

  function forwardMapState(payload) {
    if (!payload || !payload.scene) return;
    if (sceneHasVisibleContent(payload.scene)) {
      setBgImage(null);
      try { localStorage.removeItem(STORAGE_KEYS.bgImage); } catch {}
    }
    try {
      mapFrame?.contentWindow?.postMessage({ type: 'gm-display-map-state', payload }, '*');
    } catch {}
  }

  function handleMessage(message) {
    if (!message || typeof message !== 'object') return;
    lastLocalMessageAt = Date.now();
    switch (message.type) {
      case 'theme':
        applyTheme(message.theme);
        break;
      case 'gm-theme-colors':
        window.GMThemeColors?.applyToDocument(message.colors);
        try { mapFrame?.contentWindow?.postMessage({ type: 'gm-theme-colors', colors: message.colors }, '*'); } catch {}
        break;
      case 'map-state':
        forwardMapState(message);
        break;
      case 'dice-history':
        renderDiceRolls(message.rolls);
        break;
      case 'show-doc':
        showDoc(message.doc);
        break;
      case 'hide-doc':
        hideDoc();
        break;
      case 'initiative':
        renderInitiative(message.data);
        break;
      case 'deck':
        renderDeckPanel(message.data);
        break;
      case 'dramatic-task':
        renderDramaticTaskPanel(message.data);
        break;
      case 'bg-image':
        setBgImage(message.image);
        break;
      default:
        break;
    }
  }

  async function pollLanDisplayState() {
    if (Date.now() - lastLocalMessageAt < 1500) return;
    try {
      const resp = await fetch('api/display-state', { cache: 'no-store' });
      if (resp.status === 404 || resp.status === 405 || resp.status === 501) {
        if (lanPollTimer) { clearInterval(lanPollTimer); lanPollTimer = 0; }
        return;
      }
      if (!resp.ok) return;
      lanPollFailures = 0;
      const state = await resp.json();
      if (!state || typeof state !== 'object') return;
      const updatedAt = Number(state.updatedAt) || 0;
      if (!updatedAt || updatedAt === lastLanUpdatedAt) return;
      lastLanUpdatedAt = updatedAt;
      if (state.theme === 'light' || state.theme === 'dark') applyTheme(state.theme);
      if (state.mapState && state.mapState.scene) forwardMapState(state.mapState);
      if (Array.isArray(state.diceRolls)) renderDiceRolls(state.diceRolls);
      if (state.doc === null) hideDoc();
      else if (state.doc && state.doc.html) showDoc(state.doc);
      if ('initiative' in state) renderInitiative(state.initiative);
      if ('deck' in state && state.deck?.visible) renderDeckPanel(state.deck);
      else if ('deck' in state && activeRightPanelMode === 'deck') hideRightPanel();
      if ('dramaticTask' in state && state.dramaticTask?.visible) renderDramaticTaskPanel(state.dramaticTask);
      else if ('dramaticTask' in state && activeRightPanelMode === 'dramatic') hideRightPanel();
      if ('bgImage' in state) setBgImage(state.bgImage);
    } catch {
      lanPollFailures += 1;
      if (lanPollFailures >= 2 && lanPollTimer) {
        clearInterval(lanPollTimer);
        lanPollTimer = 0;
      }
    }
  }

  initClose?.addEventListener('click', () => {
    renderInitiative(null);
    channel?.postMessage({ type: 'initiative-hidden-by-display' });
  });

  docClose?.addEventListener('click', () => {
    const closingMode = activeRightPanelMode;
    hideRightPanel();
    if (closingMode === 'deck') {
      channel?.postMessage({ type: 'deck-hidden-by-display' });
    } else if (closingMode === 'dramatic') {
      channel?.postMessage({ type: 'dramatic-hidden-by-display' });
    } else {
      try { localStorage.removeItem(STORAGE_KEYS.doc); } catch {}
      channel?.postMessage({ type: 'doc-hidden-by-display' });
    }
  });

  if (channel) {
    channel.addEventListener('message', (event) => handleMessage(event.data));
  }

  window.addEventListener('storage', (event) => {
    if (!event.newValue) {
      if (event.key === STORAGE_KEYS.doc) hideDoc();
      else if (event.key === STORAGE_KEYS.dice) renderDiceRolls([]);
      return;
    }
    try {
      const parsed = JSON.parse(event.newValue);
      if (event.key === STORAGE_KEYS.dice) renderDiceRolls(parsed);
      else if (event.key === STORAGE_KEYS.doc) showDoc(parsed);
      else if (event.key === STORAGE_KEYS.map) forwardMapState(parsed);
      else if (event.key === STORAGE_KEYS.initiative) renderInitiative(parsed);
      else if (event.key === STORAGE_KEYS.deck) renderDeckPanel(parsed);
      else if (event.key === STORAGE_KEYS.dramaticTask) renderDramaticTaskPanel(parsed);
      else if (event.key === STORAGE_KEYS.bgImage) setBgImage(parsed);
      else if (event.key === STORAGE_KEYS.theme) applyTheme(event.newValue);
      else if (window.GMThemeColors && event.key === window.GMThemeColors.STORAGE_KEY) {
        window.GMThemeColors.applyToDocument(parsed);
        try { mapFrame?.contentWindow?.postMessage({ type: 'gm-theme-colors', colors: parsed }, '*'); } catch {}
      }
    } catch {
      if (event.key === STORAGE_KEYS.theme) applyTheme(event.newValue);
    }
  });

  function hydrateFromStorage() {
    try {
      const rawDice = localStorage.getItem(STORAGE_KEYS.dice);
      if (rawDice) renderDiceRolls(JSON.parse(rawDice));
    } catch {}
    try {
      const rawDoc = localStorage.getItem(STORAGE_KEYS.doc);
      if (rawDoc) showDoc(JSON.parse(rawDoc));
    } catch {}
    try {
      const rawMap = localStorage.getItem(STORAGE_KEYS.map);
      if (rawMap) forwardMapState(JSON.parse(rawMap));
    } catch {}
    try {
      const rawInit = localStorage.getItem(STORAGE_KEYS.initiative);
      if (rawInit) renderInitiative(JSON.parse(rawInit));
    } catch {}
    try {
      const rawDeck = localStorage.getItem(STORAGE_KEYS.deck);
      if (rawDeck) renderDeckPanel(JSON.parse(rawDeck));
    } catch {}
    try {
      const rawDramatic = localStorage.getItem(STORAGE_KEYS.dramaticTask);
      if (rawDramatic) renderDramaticTaskPanel(JSON.parse(rawDramatic));
    } catch {}
    try {
      const rawBg = localStorage.getItem(STORAGE_KEYS.bgImage);
      if (rawBg) setBgImage(JSON.parse(rawBg));
    } catch {}
  }

  const theme = initialTheme();
  applyTheme(theme);
  mapFrame.src = `map/index.html?display=1&theme=${encodeURIComponent(theme)}&v=display-window-v10-20261224`;
  mapFrame.addEventListener('load', () => {
    applyTheme(document.documentElement.dataset.theme || theme);
    try {
      const rawMap = localStorage.getItem(STORAGE_KEYS.map);
      if (rawMap) forwardMapState(JSON.parse(rawMap));
    } catch {}
    channel?.postMessage({ type: 'request-sync' });
    if (location.protocol === 'http:' || location.protocol === 'https:') {
      pollLanDisplayState();
    }
  });

  makePanelDraggable(initPanel, initPanel?.querySelector('.display-drag-handle'), INIT_PANEL_POS_KEY);
  makePanelDraggable(diceOverlay, diceOverlay?.querySelector('.display-drag-handle'), DICE_PANEL_POS_KEY);
  hydrateFromStorage();
  channel?.postMessage({ type: 'request-sync' });
  if (location.protocol === 'http:' || location.protocol === 'https:') {
    pollLanDisplayState();
    lanPollTimer = window.setInterval(pollLanDisplayState, 1200);
    window.addEventListener('beforeunload', () => clearInterval(lanPollTimer));
  }
})();
