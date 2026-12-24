(() => {
  const DISPLAY_CHANNEL = 'gm-display-v1';
  const STORAGE_KEYS = {
    map: 'gm-display-map-state-v1',
    dice: 'gm-display-dice-v1',
    doc: 'gm-display-doc-v1',
    theme: 'gm-display-theme-v1',
    initiative: 'gm-display-initiative-v1',
  };

  const mapFrame = document.getElementById('displayMapFrame');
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

  function applyTheme(theme) {
    const resolved = theme === 'light' ? 'light' : 'dark';
    document.documentElement.dataset.theme = resolved;
    document.documentElement.style.colorScheme = resolved;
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
    return parsed.innerHTML;
  }

  function showDoc(doc) {
    if (!doc || !doc.html) {
      hideDoc();
      return;
    }
    docCategory.textContent = String(doc.category || '').trim();
    docTitle.textContent = String(doc.title || 'Shared Document').trim();
    docBody.innerHTML = sanitizeDocHtml(doc.html);
    docBody.scrollTop = 0;
    docPanel.hidden = false;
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

      li.append(card, name);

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

  function hideDoc() {
    docPanel.hidden = true;
    docBody.replaceChildren();
    docTitle.textContent = '';
    docCategory.textContent = '';
  }

  function forwardMapState(payload) {
    if (!payload || !payload.scene) return;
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
      default:
        break;
    }
  }

  async function pollLanDisplayState() {
    if (Date.now() - lastLocalMessageAt < 1500) return;
    try {
      const resp = await fetch('api/display-state', { cache: 'no-store' });
      if (!resp.ok) return;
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
    } catch {
      // Static mode (no LAN server) — ignore silently.
    }
  }

  initClose?.addEventListener('click', () => {
    renderInitiative(null);
    channel?.postMessage({ type: 'initiative-hidden-by-display' });
  });

  docClose?.addEventListener('click', () => {
    hideDoc();
    try { localStorage.removeItem(STORAGE_KEYS.doc); } catch {}
    channel?.postMessage({ type: 'doc-hidden-by-display' });
  });

  if (channel) {
    channel.addEventListener('message', (event) => handleMessage(event.data));
  }

  window.addEventListener('storage', (event) => {
    if (!event.newValue) {
      if (event.key === STORAGE_KEYS.doc) hideDoc();
      return;
    }
    try {
      const parsed = JSON.parse(event.newValue);
      if (event.key === STORAGE_KEYS.dice) renderDiceRolls(parsed);
      else if (event.key === STORAGE_KEYS.doc) showDoc(parsed);
      else if (event.key === STORAGE_KEYS.map) forwardMapState(parsed);
      else if (event.key === STORAGE_KEYS.initiative) renderInitiative(parsed);
      else if (event.key === STORAGE_KEYS.theme) applyTheme(event.newValue);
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
  }

  const theme = initialTheme();
  applyTheme(theme);
  mapFrame.src = `map/index.html?display=1&theme=${encodeURIComponent(theme)}&v=display-window-v4-20261224`;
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

  hydrateFromStorage();
  channel?.postMessage({ type: 'request-sync' });
  if (location.protocol === 'http:' || location.protocol === 'https:') {
    pollLanDisplayState();
    lanPollTimer = window.setInterval(pollLanDisplayState, 1200);
    window.addEventListener('beforeunload', () => clearInterval(lanPollTimer));
  }
})();
