// Edit this structure to add/remove collapsible sections and nested note blocks.
window.SIDEBAR_SECTIONS = [];


(function () {
  window.GM = window.GM || {};

  const DEFAULT_SECTIONS = Array.isArray(window.SIDEBAR_SECTIONS) ? window.SIDEBAR_SECTIONS : [];
  const STORAGE_KEYS = {
    rules: 'gm_sidebar_rules_md_v1',
    current: 'gm_sidebar_current_md_v1',
  };
  const LEGACY_STORAGE_KEYS = {
    rules: 'gm_sidebar_rules_json_v1',
    current: 'gm_sidebar_current_json_v1',
  };
  const handledTaskCheckboxChanges = new WeakSet();
  const processedTaskCheckboxValues = new WeakMap();

  const clone = (value) => JSON.parse(JSON.stringify(value));

  const DEFAULT_MARKDOWN = { rules: '', current: '' };

  function slugify(text) {
    return String(text || '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'section';
  }

  function getDefaultSections(kind) {
    return clone(DEFAULT_SECTIONS.filter((section) => String(section?.tab || 'rules') === kind));
  }

  function normalizeMarkdownText(value) {
    return String(value || '')
      .replace(/\r\n/g, '\n')
      // Preserve two trailing spaces because Markdown uses them for a hard
      // line break. Only collapse runs of three or more spaces before EOL.
      .replace(/[ \t]{3,}\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  function looksLikeHtml(value) {
    const text = String(value || '');
    if (!text) return false;
    if (!/[<][a-z!/]/i.test(text)) return false;
    const tagHits = text.match(/<\/?(?:div|span|p|br|ul|ol|li|table|thead|tbody|tr|td|th|details|summary|section|article|strong|b|em|i|u|a)\b/gi) || [];
    return tagHits.length >= 2 || /class=|data-tab=|data-page=|data-highlight=/i.test(text);
  }

  function migrateJumpLinksToWiki(markdown) {
    const source = String(markdown || '');
    if (!source.includes('](jump:')) return source;
    return source.replace(/(!?)\[([^\]\n]+?)\]\(\s*jump:([^\)]+?)\s*\)/g, (match, bang, label, target) => {
      if (bang) return match;
      const cleanLabel = String(label || '').trim();
      const cleanTarget = String(target || '').trim().replace(/\s+"[^"]*"\s*$/, '');
      if (!cleanTarget) return match;
      return `[[${cleanTarget}|${cleanLabel || cleanTarget}]]`;
    });
  }

  function sanitizeMarkdownSource(value) {
    const text = String(value || '');
    if (!text.trim()) return '';
    const migrated = migrateJumpLinksToWiki(text);
    if (!looksLikeHtml(migrated)) return normalizeMarkdownText(migrated);
    const converted = htmlToMarkdownFragment(migrated);
    return normalizeMarkdownText(migrateJumpLinksToWiki(converted || migrated));
  }

  function looksLikeWikiTarget(value) {
    const text = String(value || '').trim();
    return Boolean(
      text && (
        /^jump:/i.test(text) ||
        /^https?:\/\//i.test(text) ||
        /^[a-z0-9_-]+(?:[:\/])[^\s]+$/i.test(text) ||
        /^[a-z0-9_-]+\s+p\d+$/i.test(text)
      )
    );
  }

  function normalizeWikiTarget(value) {
    const raw = String(value || '').trim();
    if (!raw) return '';
    if (/^jump:/i.test(raw) || /^https?:\/\//i.test(raw)) return raw;

    const [pathPart, queryPart = ''] = raw.split('?');
    const path = pathPart.trim();
    if (!path) return raw;

    if (/^[a-z0-9_-]+\/[a-z0-9_\-]+$/i.test(path)) {
      return `jump:${path}${queryPart ? `?${queryPart}` : ''}`;
    }

    const colonMatch = path.match(/^([a-z0-9_-]+):(.+)$/i);
    if (colonMatch) {
      const [, book, page] = colonMatch;
      return `jump:${book}/${page}${queryPart ? `?${queryPart}` : ''}`;
    }

    return raw;
  }

  function renderWikiLink(raw, renderLabel) {
    const parts = String(raw || '').split('|');
    const left = String(parts[0] || '').trim();
    const right = String(parts[1] || '').trim();
    let target = left;
    let label = right || left;

    if (parts.length > 1) {
      const leftLooksTarget = looksLikeWikiTarget(left);
      const rightLooksTarget = looksLikeWikiTarget(right);
      if (!leftLooksTarget && rightLooksTarget) {
        target = right;
        label = left;
      }
    }

    const noteMatch = String(target || '').trim().match(/^note:(.+)$/i);
    if (noteMatch) {
      const rawNote = noteMatch[1].trim();
      const hashIdx = rawNote.indexOf('#');
      const notePath = (hashIdx >= 0 ? rawNote.slice(0, hashIdx) : rawNote).trim().replace(/\\/g, '/').replace(/^\/+/, '');
      let noteHeading = hashIdx >= 0 ? rawNote.slice(hashIdx + 1).trim() : '';
      if (noteHeading) {
        try { noteHeading = decodeURIComponent(noteHeading); } catch {}
      }
      if (/\.md$/i.test(notePath) && !notePath.split('/').includes('..')) {
        const safePath = escapeHtml(notePath);
        const headingAttr = noteHeading ? ` data-note-heading="${escapeHtml(noteHeading)}"` : '';
        const safeLabel = renderLabel(label || (noteHeading ? `${notePath} · ${noteHeading}` : notePath));
        return `<a class="sidebar-note-link" href="#" data-note-path="${safePath}"${headingAttr}><span class="sidebar-note-link-icon" aria-hidden="true">🔗</span>${safeLabel}</a>`;
      }
    }

    const clueMatch = String(target || '').trim().match(/^clue:([a-z0-9_-]+)$/i);
    if (clueMatch) {
      const clueId = escapeHtml(clueMatch[1]);
      const safeLabel = renderLabel(label || clueId);
      return `<a class="sidebar-clue-link" href="#" data-clue-id="${clueId}"><span class="sidebar-note-link-icon" aria-hidden="true">🧩</span>${safeLabel}</a>`;
    }

    const sessionMatch = String(target || '').trim().match(/^session:([a-z0-9-]+)(?:\?(initiative|map))?$/i);
    if (sessionMatch) {
      const sessionId = escapeHtml(sessionMatch[1]);
      const view = sessionMatch[2] === 'map' ? 'map' : 'initiative';
      const safeLabel = escapeHtml(label || (view === 'map' ? 'Open session map' : 'Load session initiative'));
      return `<a class="sidebar-session-link" href="#" data-session-id="${sessionId}" data-session-view="${view}"><span aria-hidden="true">${view === 'map' ? '🗺️' : '🃏'}</span>${safeLabel}</a>`;
    }

    const mapMatch = String(target || '').trim().match(/^map:(.+)$/i);
    if (mapMatch) {
      const mapPath = mapMatch[1].trim().replace(/\\/g, '/').replace(/^\/+/, '').replace(/^data\//i, '');
      if (/^maps\/[a-z0-9._/-]+\.json$/i.test(mapPath) && !mapPath.split('/').includes('..')) {
        return `<a class="sidebar-map-link" href="#" data-map-path="${escapeHtml(mapPath)}"><span aria-hidden="true">🗺️</span>${escapeHtml(label || mapPath.split('/').pop().replace(/\.json$/i, ''))}</a>`;
      }
    }

    const normalizedTarget = normalizeWikiTarget(target);
    const safeLabel = renderLabel(label || target || raw);
    return `<a href="${String(normalizedTarget || target || '').replace(/"/g, '&quot;')}">${safeLabel}</a>`;
  }

  function htmlToMarkdownFragment(html) {
    const raw = String(html || '').trim();
    if (!raw) return '';
    if (!/[<][a-z!/]/i.test(raw)) return raw;

    const parser = new DOMParser();
    const doc = parser.parseFromString(`<div id="sidebar-md-root">${raw}</div>`, 'text/html');
    const root = doc.getElementById('sidebar-md-root');
    if (!root) return raw;

    const compact = (value) => String(value || '').replace(/\s+/g, ' ').replace(/\s+([,.;:!?])/g, '$1').trim();
    const join = (parts) => parts.filter(Boolean).join('');

    const inline = (node) => {
      if (!node) return '';
      if (node.nodeType === Node.TEXT_NODE) return String(node.textContent || '').replace(/\s+/g, ' ');
      if (node.nodeType !== Node.ELEMENT_NODE) return '';
      const tag = node.tagName.toLowerCase();
      if (tag === 'br') return '\n';
      if (tag === 'a') {
        const text = compact(join(Array.from(node.childNodes).map(inline)) || node.textContent || '');
        const href = String(node.getAttribute('href') || '');
        const dataTab = node.getAttribute('data-tab');
        const dataPage = node.getAttribute('data-page');
        const dataHighlight = node.getAttribute('data-highlight');
        if (href.startsWith('jump:') || dataTab || dataPage || node.classList.contains('jump-link')) {
          let target = href.startsWith('jump:') ? href.slice(5) : `${dataTab || ''}/${dataPage || ''}`;
          target = String(target || '').replace(/^\/+/, '');
          if (!target) target = String(href || '').replace(/^jump:/i, '');
          if (dataHighlight && !target.includes('?highlight=')) target += `?highlight=${encodeURIComponent(dataHighlight)}`;
          return `[[${target}|${text || href}]]`;
        }
        return href ? `[${text || href}](${href})` : (text || '');
      }
      if (tag === 'strong' || tag === 'b') return `**${compact(join(Array.from(node.childNodes).map(inline)))}**`;
      if (tag === 'em' || tag === 'i') return `*${compact(join(Array.from(node.childNodes).map(inline)))}*`;
      if (tag === 'code') return `\`${String(node.textContent || '').replace(/`/g, '\\`')}\``;
      return join(Array.from(node.childNodes).map(inline));
    };

    const renderList = (listEl, depth = 0) => {
      const ordered = listEl.tagName.toLowerCase() === 'ol';
      const items = Array.from(listEl.children).filter((child) => child.tagName && child.tagName.toLowerCase() === 'li');
      return items.map((li, index) => {
        const marker = ordered ? `${index + 1}. ` : '- ';
        const prefix = `${'  '.repeat(depth)}${marker}`;
        const parts = [];
        const nested = [];
        Array.from(li.childNodes).forEach((child) => {
          if (child.nodeType === Node.ELEMENT_NODE) {
            const childTag = child.tagName.toLowerCase();
            if (childTag === 'ul' || childTag === 'ol') {
              nested.push(renderList(child, depth + 1));
              return;
            }
            if (childTag === 'table') {
              parts.push(`\n${renderTable(child)}\n`);
              return;
            }
          }
          parts.push(inline(child));
        });
        const text = compact(join(parts).replace(/\s*\n\s*/g, ' '));
        return [prefix + text, ...nested].join('\n');
      }).join('\n');
    };

    const renderTable = (tableEl) => {
      const rows = Array.from(tableEl.querySelectorAll('tr'));
      if (!rows.length) return '';
      const parseRow = (row) => Array.from(row.children)
        .filter((cell) => /^(th|td)$/i.test(cell.tagName))
        .map((cell) => compact(join(Array.from(cell.childNodes).map(inline))).replace(/\|/g, '\\|'));
      const header = parseRow(rows[0]);
      const body = rows.slice(1).map(parseRow).filter((row) => row.some(Boolean));
      const width = Math.max(header.length, ...body.map((row) => row.length), 0);
      const pad = (row) => row.concat(Array(Math.max(0, width - row.length)).fill(''));
      return [
        `| ${pad(header).join(' | ')} |`,
        `| ${Array(width).fill('---').join(' | ')} |`,
        ...body.map((row) => `| ${pad(row).join(' | ')} |`),
      ].join('\n');
    };

    const block = (node) => {
      if (!node) return '';
      if (node.nodeType === Node.TEXT_NODE) return String(node.textContent || '').replace(/\s+/g, ' ');
      if (node.nodeType !== Node.ELEMENT_NODE) return '';
      const tag = node.tagName.toLowerCase();
      if (tag === 'br') return '\n';
      if (tag === 'details') {
        const summary = Array.from(node.children).find((child) => child.tagName && child.tagName.toLowerCase() === 'summary');
        const bodyNodes = Array.from(node.childNodes).filter((child) => child !== summary);
        const title = summary ? compact(join(Array.from(summary.childNodes).map(inline)) || summary.textContent || '') : '';
        const body = bodyNodes.map(block).filter(Boolean).join('\n\n').trim();
        return normalizeMarkdownText([title ? `### ${title}` : '', body].filter(Boolean).join('\n\n'));
      }
      if (tag === 'table') return renderTable(node);
      if (tag === 'ul' || tag === 'ol') return renderList(node, 0);
      if (/^h[1-6]$/.test(tag)) {
        const level = Number(tag.slice(1));
        return `${'#'.repeat(Math.min(level, 6))} ${compact(join(Array.from(node.childNodes).map(inline)) || node.textContent || '')}`.trim();
      }
      if (tag === 'p' || tag === 'div' || tag === 'section') {
        const children = Array.from(node.childNodes).map(block).filter(Boolean).join('\n\n');
        if (children) return children;
        return compact(join(Array.from(node.childNodes).map(inline)));
      }
      return compact(join(Array.from(node.childNodes).map(inline)));
    };

    return normalizeMarkdownText(Array.from(root.childNodes).map(block).filter(Boolean).join('\n\n'));
  }

  async function loadDefaultMarkdown(kind, { bust = false } = {}) {
    const text = await tryLoadExternalMarkdown(kind, bust);
    return sanitizeMarkdownSource(text || '');
  }

  function buildDefaultMarkdown(kind) {
    return sanitizeMarkdownSource(DEFAULT_MARKDOWN[kind] || '');
  }

  const defaultMarkdownCache = {
    rules: '',
    current: '',
  };

  function getDefaultMarkdown(kind) {
    return defaultMarkdownCache[kind] || '';
  }

  function sectionsToMarkdown(sections, kind = 'rules') {
    const headingLevel = kind === 'current' ? 1 : 2;
    const headingPrefix = '#'.repeat(Math.max(1, headingLevel));
    const content = (Array.isArray(sections) ? sections : []).map((section) => {
      const heading = `${headingPrefix} ${String(section?.title || 'Untitled').trim()}`;
      const intro = String(section?.intro || '').trim();
      const blocks = Array.isArray(section?.blocks) ? section.blocks : [];
      const parts = [heading, ''];
      if (intro) parts.push(intro, '');
      blocks.forEach((block) => {
        const blockText = htmlToMarkdownFragment(block?.markdown ?? block?.html ?? block?.text ?? '').trim();
        if (blockText) parts.push(blockText, '');
      });
      return parts.join('\n').trim();
    }).join('\n\n').trim();
    return content ? `${content}\n` : '';
  }

  function escapeHtml(value) {
    return String(value || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function prepareInlineTaskCheckboxes(text) {
    const source = String(text || '');
    const tokens = [];
    const pattern = /\[([ xX])\]/g;
    let value = '';
    let cursor = 0;
    let match;
    while ((match = pattern.exec(source))) {
      value += escapeHtml(source.slice(cursor, match.index));
      const token = `GM_TASK_CHECKBOX_${tokens.length}_TOKEN`;
      const taskText = source.replace(/\[([ xX])\]/g, ' ').replace(/[*_`]/g, '').replace(/\s+/g, ' ').trim();
      const checked = /x/i.test(match[1]);
      tokens.push({
        token,
        html: `<input type="checkbox" class="sidebar-task-checkbox" data-task-text="${escapeHtml(taskText)}"${checked ? ' checked' : ''}>`,
      });
      value += token;
      cursor = match.index + match[0].length;
    }
    value += escapeHtml(source.slice(cursor));
    return { value, tokens };
  }

  function restoreInlineTaskCheckboxes(value, tokens) {
    let html = value;
    (tokens || []).forEach(({ token, html: checkbox }) => {
      html = html.replace(token, checkbox);
    });
    return html;
  }

  function trackerStorageKey(key) {
    return `gm_tracker_${String(key || '').trim().toLowerCase()}`;
  }

  function getTrackerValue(key, fallback) {
    try {
      const stored = localStorage.getItem(trackerStorageKey(key));
      if (stored !== null && stored !== '') {
        const parsed = Number(stored);
        if (Number.isFinite(parsed)) return Math.trunc(parsed);
      }
    } catch {
      // Ignore storage failures.
    }
    const parsedFallback = Number(fallback);
    return Number.isFinite(parsedFallback) ? Math.trunc(parsedFallback) : 0;
  }

  function renderTracker(raw) {
    const parts = String(raw || '').split('|');
    const key = String(parts[0] || '').trim();
    const fallback = Number(parts[1] || 0);
    const maxRaw = parts[2] === undefined || parts[2] === '' ? null : Number(parts[2]);
    const max = Number.isFinite(maxRaw) ? Math.trunc(maxRaw) : null;
    const enforceRaw = parts[3];
    const enforceMax = enforceRaw === undefined ? max !== null : /^(?:1|true|yes)$/i.test(String(enforceRaw).trim());
    if (!key) return '';
    let value = getTrackerValue(key, fallback);
    if (value < 0) value = 0;
    if (enforceMax && max !== null && value > max) value = max;
    const safeKey = escapeHtml(key).replace(/'/g, '&#39;');
    const range = max !== null ? `<span class="sidebar-tracker-max"> / ${max}</span>` : '';
    const maxAttr = enforceMax && max !== null ? ` max="${max}"` : '';
    const ariaName = escapeHtml(key.replace(/[-_]+/g, ' '));
    return [
      `<span class="sidebar-tracker" data-tracker-key="${safeKey}" data-tracker-max="${max !== null ? max : ''}" data-tracker-enforce-max="${enforceMax ? 'true' : 'false'}">`,
      `<span class="sidebar-tracker-controls">`,
      `<button type="button" class="sidebar-tracker-button" data-tracker-action="decrement" aria-label="Decrease ${ariaName}">▼</button>`,
      `<input type="number" class="sidebar-tracker-input" value="${value}" min="0"${maxAttr} aria-label="${ariaName}" inputmode="numeric">`,
      range,
      `<button type="button" class="sidebar-tracker-button" data-tracker-action="increment" aria-label="Increase ${ariaName}">▲</button>`,
      `</span></span>`,
    ].join('');
  }

  function renderInlineMarkdown(text) {
    const taskCheckboxes = prepareInlineTaskCheckboxes(text);
    let value = taskCheckboxes.value;
    value = value.replace(/\\\n/g, '\u0000GM_BR\u0000');
    value = value.replace(/\\$/g, '\u0000GM_BR\u0000');
    value = value.replace(/ {2,}\n/g, '\u0000GM_BR\u0000');
    value = value.replace(/\n/g, ' ');
    value = value.replace(/\u0000GM_BR\u0000/g, '<br>');

    value = value.replace(/\{\{counter\\?:([^{}|]+)\|(-?\d+)(?:\|(-?\d+))?(?:\|(true|false|1|0|yes|no))?\}\}/gi, (_, key, initial, max, enforce) => renderTracker(`${key}|${initial}|${max ?? ''}|${enforce ?? ''}`));
    value = value.replace(/`([^`]+)`/g, (_, code) => `<code>${code}</code>`);
    value = value.replace(/\[\[([^\]]+)\]\]/g, (_, raw) => renderWikiLink(raw, (label) => label));
    value = value.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_, label, href) => {
      const safeHref = String(href || '').trim().replace(/"/g, '&quot;');
      const notePath = safeHref.match(/^note:(.+)$/i)?.[1]?.trim();
      if (notePath && /\.md$/i.test(notePath) && !notePath.split(/[\\/]/).includes('..')) {
        return `<a class="sidebar-note-link" href="#" data-note-path="${escapeHtml(notePath)}"><span class="sidebar-note-link-icon" aria-hidden="true">🔗</span>${label}</a>`;
      }
      return `<a href="${safeHref}">${label}</a>`;
    });
    value = value.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    value = value.replace(/\*([^*]+)\*/g, '<em>$1</em>');
    return restoreInlineTaskCheckboxes(value, taskCheckboxes.tokens);
  }

  function splitMarkdownTableRow(line) {
    const source = String(line || '').trim().replace(/^\|/, '').replace(/\|$/, '');
    const cells = [];
    let current = '';
    let bracketDepth = 0;
    let parenDepth = 0;

    for (let i = 0; i < source.length; i += 1) {
      const ch = source[i];
      const next = source[i + 1];

      if (ch === '[') {
        bracketDepth += 1;
        current += ch;
        continue;
      }
      if (ch === ']' && bracketDepth > 0) {
        bracketDepth -= 1;
        current += ch;
        continue;
      }
      if (ch === '(') {
        parenDepth += 1;
        current += ch;
        continue;
      }
      if (ch === ')' && parenDepth > 0) {
        parenDepth -= 1;
        current += ch;
        continue;
      }

      const counterOpen = current.lastIndexOf('{{counter:') > current.lastIndexOf('}}') || current.lastIndexOf('{{counter?:') > current.lastIndexOf('}}');
      if (ch === '|' && bracketDepth === 0 && parenDepth === 0 && !counterOpen) {
        cells.push(current.trim());
        current = '';
        continue;
      }

      current += ch;
    }

    cells.push(current.trim());
    return cells;
  }

  function renderTableMarkdown(lines) {
    const rows = lines.filter((line) => /\|/.test(line));
    if (!rows.length) return '';
    const splitRow = (line) => splitMarkdownTableRow(line);
    const header = splitRow(rows[0]);
    const bodyLines = rows.slice(2).filter((line) => /\|/.test(line));
    const body = bodyLines.map(splitRow);
    const width = Math.max(header.length, ...body.map((row) => row.length), 0);
    const pad = (row) => row.concat(Array(Math.max(0, width - row.length)).fill(''));
    return [
      '<table class="sidebar-table">',
      '<thead><tr>',
      ...pad(header).map((cell) => `<th>${renderInlineMarkdown(cell)}</th>`),
      '</tr></thead>',
      '<tbody>',
      ...body.map((row) => `<tr>${pad(row).map((cell) => `<td>${renderInlineMarkdown(cell)}</td>`).join('')}</tr>`),
      '</tbody>',
      '</table>',
    ].join('');
  }

  function renderListMarkdown(lines, startIndex, baseIndent) {
    const first = String(lines[startIndex] || '');
    const firstMatch = first.match(/^(\s*)([-*+]|\d+\.)\s+(.*)$/);
    if (!firstMatch) return { html: '', nextIndex: startIndex };
    const ordered = /\d+\./.test(firstMatch[2]);
    const listTag = ordered ? 'ol' : 'ul';
    let html = `<${listTag}>`;
    let i = startIndex;
    let openItem = false;

    const closeItem = () => {
      if (!openItem) return;
      html += '</li>';
      openItem = false;
    };

    while (i < lines.length) {
      const line = String(lines[i] || '');
      if (!line.trim()) {
        i += 1;
        continue;
      }

      const match = line.match(/^(\s*)([-*+]|\d+\.)\s+(.*)$/);
      if (!match) {
        const trimmedLine = line.trim();
        if (/^(#{1,6})\s+/.test(trimmedLine) || /^```/.test(trimmedLine) || /^\|/.test(trimmedLine)) {
          break;
        }
        if (openItem) {
          html += `<div class="list-continuation">${renderInlineMarkdown(trimmedLine)}</div>`;
          i += 1;
          continue;
        }
        break;
      }

      const indent = match[1].length;
      if (indent < baseIndent) break;
      if (indent > baseIndent) {
        const nested = renderListMarkdown(lines, i, indent);
        if (nested.html) html += nested.html;
        i = nested.nextIndex;
        continue;
      }

      closeItem();
      html += `<li>${renderInlineMarkdown(match[3])}`;
      openItem = true;
      i += 1;
    }

    closeItem();
    html += `</${listTag}>`;
    return { html, nextIndex: i };
  }

  function renderMarkdownLocally(markdown) {
    const source = String(markdown || '').replace(/\r\n/g, '\n');
    const lines = source.split('\n');
    const output = [];

    const escapeHtml = (value) => String(value || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');

    const renderInline = renderInlineMarkdown;

    const flushParagraph = (buffer, target = output) => {
      const text = buffer.join('\n').trim();
      if (text) target.push(`<p>${renderInline(text)}</p>`);
      buffer.length = 0;
    };

    const renderTableFromLines = (tableLines) => {
      const rows = tableLines.filter((line) => /\|/.test(line));
      if (!rows.length) return '';
      const splitRow = (line) => splitMarkdownTableRow(line);
      const header = splitRow(rows[0]);
      const bodyLines = rows.slice(2).filter((line) => /\|/.test(line));
      const body = bodyLines.map(splitRow);
      const width = Math.max(header.length, ...body.map((row) => row.length), 0);
      const pad = (row) => row.concat(Array(Math.max(0, width - row.length)).fill(''));
      return [
        '<table class="sidebar-table">',
        '<thead><tr>',
        ...pad(header).map((cell) => `<th>${renderInline(cell)}</th>`),
        '</tr></thead>',
        '<tbody>',
        ...body.map((row) => `<tr>${pad(row).map((cell) => `<td>${renderInline(cell)}</td>`).join('')}</tr>`),
        '</tbody>',
        '</table>',
      ].join('');
    };

    const renderList = (startIndex, baseIndent) => {
      const first = String(lines[startIndex] || '');
      const firstMatch = first.match(/^(\s*)([-*+]|\d+\.)\s+(.*)$/);
      if (!firstMatch) return { html: '', nextIndex: startIndex };
      const ordered = /\d+\./.test(firstMatch[2]);
      const listTag = ordered ? 'ol' : 'ul';
      let html = `<${listTag} class="note-list">`;
      let i = startIndex;
      let openItem = false;

      const closeItem = () => {
        if (!openItem) return;
        html += '</li>';
        openItem = false;
      };

      while (i < lines.length) {
        const line = String(lines[i] || '');
        if (!line.trim()) {
          i += 1;
          continue;
        }

        const match = line.match(/^(\s*)([-*+]|\d+\.)\s+(.*)$/);
        if (!match) {
          const trimmedLine = line.trim();
          if (
            /^(#{1,6})\s+/.test(trimmedLine) ||
            /^```/.test(trimmedLine) ||
            /^\|/.test(trimmedLine) ||
            /^(?:---+|\*\*\*+|___+)$/.test(trimmedLine)
          ) {
            break;
          }
          if (openItem) {
            html += `<div class="list-continuation">${renderInline(trimmedLine)}</div>`;
            i += 1;
            continue;
          }
          break;
        }

        const indent = match[1].length;
        if (indent < baseIndent) break;
        if (indent > baseIndent) {
          const nested = renderList(i, indent);
          if (nested.html) html += nested.html;
          i = nested.nextIndex;
          continue;
        }

        closeItem();
        const task = match[3].match(/^\[([ xX])\]\s+([\s\S]+)$/);
        if (task) {
          const checked = /x/i.test(task[1]);
          html += `<li class="note-task-item"><label class="note-task-label"><input type="checkbox" class="sidebar-task-checkbox" data-task-text="${escapeHtml(task[2])}"${checked ? ' checked' : ''}><span>${renderInline(task[2])}</span></label>`;
        } else {
          html += `<li>${renderInline(match[3])}`;
        }
        openItem = true;
        i += 1;
      }

      closeItem();
      html += `</${listTag}>`;
      return { html, nextIndex: i };
    };

    const renderBlockRange = (startIndex, endIndex) => {
      const parts = [];
      let i = startIndex;
      const paragraph = [];

      const flush = () => {
        flushParagraph(paragraph, parts);
      };

      while (i < endIndex) {
        const line = lines[i];
        const trimmed = line.trim();

        if (!trimmed) {
          flush();
          i += 1;
          continue;
        }

        const heading = trimmed.match(/^(#{1,6})\s+(.+)$/);
        if (heading) {
          flush();
          const level = heading[1].length;
          const text = heading[2].trim();

          if (level === 3) {
            const tagMatch = text.match(/\s*\{(open|closed)\}\s*$/i);
            const summaryText = tagMatch ? text.replace(/\s*\{(open|closed)\}\s*$/i, '').trim() : text;
            const open = tagMatch ? tagMatch[1].toLowerCase() === 'open' : false;
            const bodyStart = i + 1;
            let bodyEnd = bodyStart;
            while (bodyEnd < endIndex) {
              const candidate = lines[bodyEnd].trim();
              const candidateHeading = candidate.match(/^(#{1,6})\s+(.+)$/);
              if (candidateHeading && candidateHeading[1].length <= 3) break;
              bodyEnd += 1;
            }
            const bodyHtml = renderBlockRange(bodyStart, bodyEnd).trim();
            parts.push([
              `<details class="subsection"${open ? ' open' : ''}>`,
              `<summary>${renderInline(summaryText)}</summary>`,
              `<div class="subsection-body">${bodyHtml}</div>`,
              `</details>`,
            ].join(''));
            i = bodyEnd;
            continue;
          }

          parts.push(`<h${level}>${renderInline(text)}</h${level}>`);
          i += 1;
          continue;
        }

        if (/^\s*(?:---+|\*\*\*+|___+)\s*$/.test(trimmed)) {
          flush();
          parts.push('<hr class="sidebar-markdown-hr">');
          i += 1;
          continue;
        }

        const next = lines[i + 1] || '';
        const isTable = /\|/.test(line) && /^\s*\|?(?:\s*:?-{3,}:?\s*\|)+\s*$/.test(next);
        if (isTable) {
          flush();
          const tableLines = [line, next];
          i += 2;
          while (i < endIndex && /\|/.test(lines[i])) {
            tableLines.push(lines[i]);
            i += 1;
          }
          parts.push(renderTableFromLines(tableLines));
          continue;
        }

        const listMatch = line.match(/^(\s*)([-*+]|\d+\.)\s+(.*)$/);
        if (listMatch) {
          flush();
          const list = renderList(i, listMatch[1].length);
          if (list.html) parts.push(list.html);
          i = list.nextIndex;
          continue;
        }

        paragraph.push(trimmed);
        i += 1;
      }

      flush();
      return parts.join('\n');
    };

    output.push(renderBlockRange(0, lines.length));
    return normalizeMarkdownText(output.filter(Boolean).join('\n\n'));
  }

  function postProcessRenderedMarkdownHtml(html) {
    const raw = String(html || '').trim();
    if (!raw) return '';

    const parser = new DOMParser();
    const doc = parser.parseFromString(`<div id="sidebar-render-root">${raw}</div>`, 'text/html');
    const root = doc.getElementById('sidebar-render-root');
    if (!root) return raw;

    root.querySelectorAll('table').forEach((table) => {
      table.classList.add('sidebar-table');
    });

    const nodes = Array.from(root.childNodes);
    const out = [];

    const getHeadingLevel = (node) => {
      if (!node || node.nodeType !== Node.ELEMENT_NODE) return 0;
      const tag = String(node.tagName || '').toLowerCase();
      const match = tag.match(/^h([1-6])$/);
      return match ? Number(match[1]) : 0;
    };

    const isSectionHeading = (node) => getHeadingLevel(node) > 0;

    const makeDetails = (heading) => {
      const details = doc.createElement('details');
      details.className = 'subsection';

      const summary = doc.createElement('summary');
      const headingText = String(heading.textContent || '').trim();
      const tagMatch = headingText.match(/\s*\{(open|closed)\}\s*$/i);
      const title = tagMatch ? headingText.replace(/\s*\{(open|closed)\}\s*$/i, '').trim() : headingText;
      const open = tagMatch ? tagMatch[1].toLowerCase() === 'open' : false;
      if (open) details.open = true;
      summary.textContent = title;
      details.appendChild(summary);

      const body = doc.createElement('div');
      body.className = 'subsection-body';
      details.appendChild(body);
      return { details, body };
    };

    let i = 0;
    while (i < nodes.length) {
      const node = nodes[i];
      const level = getHeadingLevel(node);
      if (level === 3) {
        const { details, body } = makeDetails(node);
        i += 1;
        while (i < nodes.length) {
          const next = nodes[i];
          const nextLevel = getHeadingLevel(next);
          if (nextLevel > 0 && nextLevel <= 3) break;
          body.appendChild(next);
          i += 1;
        }
        out.push(details);
        continue;
      }
      out.push(node);
      i += 1;
    }

    root.replaceChildren(...out);
    return root.innerHTML;
  }

  function bindTrackerEvents(root) {
    if (!root || root.dataset.trackerEventsBound === 'true') return;
    root.dataset.trackerEventsBound = 'true';

    const taskCheckboxes = root.querySelectorAll('.sidebar-task-checkbox');
    taskCheckboxes.forEach((input) => {
      if (input.dataset.taskChangeBound === 'true') return;
      input.dataset.taskChangeBound = 'true';
      input.addEventListener('change', (event) => handleMarkdownTaskChange(input, event));
    });

    const persist = (tracker, nextValue) => {
      const key = tracker?.dataset?.trackerKey || '';
      const input = tracker?.querySelector?.('.sidebar-tracker-input');
      if (!key || !input) return;
      const parsed = Number(nextValue);
      const maxRaw = tracker?.dataset?.trackerMax;
      const max = maxRaw === '' || maxRaw == null ? null : Number(maxRaw);
      const enforceMax = tracker?.dataset?.trackerEnforceMax === 'true';
      let value = Number.isFinite(parsed) ? Math.trunc(parsed) : 0;
      value = Math.max(0, value);
      if (enforceMax && Number.isFinite(max)) value = Math.min(max, value);
      input.value = String(value);
      try {
        localStorage.setItem(trackerStorageKey(key), String(value));
      } catch {
        // Ignore storage failures.
      }
    };

    root.addEventListener('click', (event) => {
      const button = event.target.closest?.('.sidebar-tracker-button');
      if (!button || !root.contains(button)) return;
      event.preventDefault();
      event.stopPropagation();
      const tracker = button.closest('.sidebar-tracker');
      const input = tracker?.querySelector?.('.sidebar-tracker-input');
      if (!input) return;
      const current = Number(input.value);
      const base = Number.isFinite(current) ? Math.trunc(current) : 0;
      persist(tracker, base + (button.dataset.trackerAction === 'increment' ? 1 : -1));
    });

    root.addEventListener('change', (event) => {
      const input = event.target.closest?.('.sidebar-tracker-input');
      if (!input || !root.contains(input)) return;
      persist(input.closest('.sidebar-tracker'), input.value);
    });

    root.addEventListener('keydown', (event) => {
      const input = event.target.closest?.('.sidebar-tracker-input');
      if (!input || !root.contains(input)) return;
      if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
      event.preventDefault();
      const tracker = input.closest('.sidebar-tracker');
      const current = Number(input.value);
      const base = Number.isFinite(current) ? Math.trunc(current) : 0;
      persist(tracker, base + (event.key === 'ArrowUp' ? 1 : -1));
    });
  }

  function renderMarkdownToHtml(markdown) {
    const source = sanitizeMarkdownSource(markdown);
    return postProcessRenderedMarkdownHtml(renderMarkdownLocally(source));
  }

  async function resolveSidebarImages(root) {
    if (!root?.querySelectorAll || typeof window.GM.data?.resolveAssetUrl !== 'function') return;
    const images = Array.from(root.querySelectorAll('img[src], img[data-gm-image-source]'));
    await Promise.all(images.map(async (image) => {
      const source = String(image.dataset.gmImageSource || image.getAttribute('src') || '').trim();
      if (!source || /^(?:[a-z]+:|\/\/|\/)/i.test(source)) return;
      const path = source.replace(/^\.\//, '').replace(/^data\//i, '');
      if (!/^images\//i.test(path)) return;
      const resolved = await window.GM.data.resolveAssetUrl(path);
      if (resolved) image.src = resolved;
    }));
  }

  function parseMarkdownSections(markdown, kind) {
    const normalized = String(markdown || '').replace(/\r\n/g, '\n').trim();
    const lines = normalized ? normalized.split('\n') : [];
    const sections = [];
    let current = null;
    let body = [];
    let preamble = [];

    // One Markdown hierarchy for every document:
    //   #  = workspace tab
    //   ## = visible section/header inside the tab
    //   ### = collapsible section inside the tab
    const headingPattern = /^\s*#(?!#)\s+(.+)$/;

    const flush = () => {
      if (!current) return;
      const prefix = sections.length === 0 && preamble.length ? `${preamble.join('\n').trim()}\n\n` : '';
      current.body = `${prefix}${body.join('\n')}`.trim();
      sections.push(current);
      current = null;
      body = [];
      preamble = [];
    };

    lines.forEach((line) => {
      const match = line.match(headingPattern);
      if (match) {
        flush();
        current = { title: match[1].trim(), body: '' };
        return;
      }

      if (current) body.push(line);
      else if (line.trim()) preamble.push(line);
    });

    flush();

    if (!sections.length) {
      sections.push({
        title: String(kind || 'section').replace(/^./, (ch) => ch.toUpperCase()),
        body: normalized,
      });
    }

    return sections.map((section, index) => ({
      id: slugify(section.title) || `${kind}-${index + 1}`,
      title: section.title,
      tab: kind === 'rules' ? 'rules' : 'current',
      intro: '',
      blocks: [{ html: renderMarkdownToHtml(section.body || '') }],
    }));
  }

  function normalizeSectionList(input, kind) {
    if (typeof input === 'string') {
      return parseMarkdownSections(input, kind);
    }

    const source = Array.isArray(input)
      ? input
      : Array.isArray(input?.sections)
        ? input.sections
        : Array.isArray(input?.[kind])
          ? input[kind]
          : null;

    if (!Array.isArray(source)) {
      throw new Error(`Expected a markdown document or array of sidebar sections for ${kind}`);
    }

    return source.map((section) => ({
      ...section,
      tab: kind === 'rules' ? 'rules' : 'current',
    }));
  }

  function hasStoredOverride(kind) {
    return Boolean(String(localStorage.getItem(STORAGE_KEYS[kind]) || '').trim());
  }

  function hasLegacyOverride(kind) {
    const value = String(localStorage.getItem(LEGACY_STORAGE_KEYS[kind]) || '').trim();
    if (!value) return false;
    try {
      const parsed = JSON.parse(value);
      const sections = Array.isArray(parsed) ? parsed
        : Array.isArray(parsed?.sections) ? parsed.sections
        : Array.isArray(parsed?.[kind]) ? parsed[kind]
        : null;
      return sections ? sections.length > 0 : Boolean(parsed && typeof parsed === 'object');
    } catch {
      return true;
    }
  }

  function loadStoredMarkdown(kind) {
    try {
      const current = localStorage.getItem(STORAGE_KEYS[kind]);
      if (current) return sanitizeMarkdownSource(current);

      const legacy = localStorage.getItem(LEGACY_STORAGE_KEYS[kind]);
      if (legacy) {
        try {
          const parsed = JSON.parse(legacy);
          const sections = normalizeSectionList(parsed, kind);
          const markdown = sanitizeMarkdownSource(sectionsToMarkdown(sections, kind));
          localStorage.setItem(STORAGE_KEYS[kind], markdown);
          return markdown;
        } catch (legacyError) {
          console.warn(`Failed to migrate legacy ${kind} sidebar data`, legacyError);
        }
      }
    } catch (err) {
      console.warn(`Failed to load stored ${kind} sidebar markdown`, err);
    }

    return null;
  }

  function persistStoredMarkdown(kind, markdown) {
    localStorage.setItem(STORAGE_KEYS[kind], String(markdown || ''));
  }

  function cloneMarkdown(kind) {
    return sanitizeMarkdownSource(kind === 'current' ? currentMarkdown : rulesMarkdown || '');
  }

  function getWorkspaceSectionKind(meta = activeDocumentMeta, path = activeDocumentPath) {
    const type = String(meta?.type || '').trim().toLowerCase();
    const documentPath = String(path || '').trim();
    if (!documentPath) return 'current';
    if (/^(characters|NPCs and Monsters|monsters|notes)\//i.test(documentPath) || ['character', 'monster', 'note'].includes(type)) return 'entity';
    return 'entity';
  }

  function markdownToSections(markdown, kind) {
    return normalizeSectionList(sanitizeMarkdownSource(markdown), kind);
  }

  let rulesMarkdown = loadStoredMarkdown('rules') || getDefaultMarkdown('rules');
  let currentMarkdown = loadStoredMarkdown('current') || getDefaultMarkdown('current');
  let activeDocumentPath = '';
  let activeDocumentMeta = { path: '', type: 'note', name: '' };
  let activeDocumentBaseline = null;
  let openDocumentPaths = [];
  const documentMetaByPath = new Map();
  const WORKSPACE_STORAGE_KEY = 'gm_workspace_v1';
  let rulesSections = markdownToSections(rulesMarkdown, 'rules');
  let currentSections = markdownToSections(currentMarkdown, 'current');

  function applySections(notify = true) {
    window.SIDEBAR_RULES_SECTIONS = clone(rulesSections);
    window.SIDEBAR_CURRENT_SECTIONS = clone(currentSections);
    window.SIDEBAR_SECTIONS = [...window.SIDEBAR_RULES_SECTIONS, ...window.SIDEBAR_CURRENT_SECTIONS];

    if (notify) {
      window.GM.ui?.refreshSidebarFromData?.();
    }
  }

  function refreshSectionsFromMarkdown() {
    rulesSections = markdownToSections(rulesMarkdown || getDefaultMarkdown('rules'), 'rules');
    currentSections = markdownToSections(currentMarkdown || getDefaultMarkdown('current'), 'current');
    applySections(true);
  }

  function downloadMarkdown(kind) {
    const markdown = cloneMarkdown(kind) || getDefaultMarkdown(kind);
    const filename = kind === 'current'
      ? ((activeDocumentPath.split('/').pop() || 'note.md').replace(/[^A-Za-z0-9._-]+/g, '-') || 'note.md')
      : 'rules.md';
    const blob = new Blob([markdown], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.rel = 'noopener';
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function importMarkdownFromText(kind, text, sectionKind = kind, options = {}) {
    const markdown = sanitizeMarkdownSource(text);
    const sections = normalizeSectionList(markdown, sectionKind);
    if (kind === 'current') {
      currentMarkdown = markdown;
      currentSections = sections;
    } else {
      rulesMarkdown = markdown;
      rulesSections = sections;
    }
    persistStoredMarkdown(kind, markdown);
    if (!options?.silent) applySections(true);
    return sections;
  }

  function importSectionsFromData(kind, markdown, sections) {
    const normalizedSections = normalizeSectionList(sections, kind);
    const normalizedMarkdown = sanitizeMarkdownSource(markdown || '');
    if (kind === 'current') {
      currentMarkdown = normalizedMarkdown;
      currentSections = normalizedSections;
    } else {
      rulesMarkdown = normalizedMarkdown;
      rulesSections = normalizedSections;
    }
    if (normalizedMarkdown) persistStoredMarkdown(kind, normalizedMarkdown);
    applySections(true);
    return normalizedSections;
  }

  function stripFrontMatter(markdown) {
    const text = String(markdown || '').replace(/^\uFEFF/, '');
    const match = text.match(/^---\s*\n([\s\S]*?)\n---\s*\n?/);
    return match ? text.slice(match[0].length).trim() : text.trim();
  }

  function normalizeStatusList(value) {
    const rawList = Array.isArray(value)
      ? value
      : (typeof value === 'string' && value.trim() ? value.split(',') : []);
    const merged = new Map();
    rawList.forEach((entry) => {
      let id = '';
      let count = 1;
      if (typeof entry === 'string') {
        const trimmed = entry.trim();
        if (!trimmed) return;
        const m = trimmed.match(/^([a-z0-9_-]+)(?:\s*[:x]\s*(\d+))?$/i);
        if (!m) return;
        id = m[1].toLowerCase();
        count = m[2] ? Math.max(1, parseInt(m[2], 10) || 1) : 1;
      } else if (entry && typeof entry === 'object') {
        id = String(entry.id || '').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '');
        count = Math.max(1, parseInt(entry.count, 10) || 1);
      }
      if (!id || id === 'wounds' || id === 'fatigued' || id === 'fatigue') return;
      merged.set(id, (merged.get(id) || 0) + count);
    });
    return Array.from(merged.entries()).map(([id, count]) => ({ id, count }));
  }

  function parseDocumentStatuses(markdown) {
    const text = String(markdown || '').replace(/^\uFEFF/, '');
    const match = text.match(/^---\s*\n([\s\S]*?)\n---\s*\n?/);
    if (!match) return [];
    const lines = match[1].split(/\r?\n/);
    const idx = lines.findIndex((line) => /^statuses\s*:/i.test(line));
    if (idx < 0) return [];
    const rest = lines[idx].replace(/^statuses\s*:\s*/i, '').trim();
    if (rest && rest !== '[]') {
      const inline = rest.replace(/^\[|\]$/g, '').trim();
      if (!inline) return [];
      return normalizeStatusList(inline.split(',').map((s) => s.trim().replace(/^['"]|['"]$/g, '')));
    }
    if (rest === '[]') return [];
    const items = [];
    for (let i = idx + 1; i < lines.length; i += 1) {
      const line = lines[i];
      if (!line.trim()) continue;
      if (!/^\s+/.test(line)) break;
      const itemMatch = line.match(/^\s*-\s*(.+)$/);
      if (itemMatch) {
        const rawItem = itemMatch[1].trim().replace(/^['"]|['"]$/g, '');
        if (rawItem) items.push(rawItem);
      }
    }
    return normalizeStatusList(items);
  }

  function formatDocumentStatuses(statuses) {
    const list = normalizeStatusList(statuses);
    if (!list.length) return '';
    return list.map(({ id, count }) => (count > 1 ? `${id}:${count}` : id)).join(', ');
  }

  function applyStatusesToFrontMatter(markdown, statuses) {
    const text = String(markdown || '').replace(/\r\n/g, '\n');
    const normalized = normalizeStatusList(statuses);
    const formatted = normalized.length
      ? `statuses: [${normalized.map(({ id, count }) => (count > 1 ? `${id}:${count}` : id)).join(', ')}]`
      : 'statuses: []';
    const blockMatch = text.match(/^---\s*\n([\s\S]*?)\n---(\s*\n?)/);
    if (!blockMatch) {
      if (!formatted) return text;
      return `---\n${formatted}\n---\n\n${text}`;
    }
    const rawLines = blockMatch[1].split('\n');
    const cleaned = [];
    for (let i = 0; i < rawLines.length; i += 1) {
      if (/^statuses\s*:/i.test(rawLines[i])) {
        const rest = rawLines[i].replace(/^statuses\s*:\s*/i, '').trim();
        if (!rest) {
          while (i + 1 < rawLines.length && /^\s+(?:-|$)/.test(rawLines[i + 1])) i += 1;
        }
        continue;
      }
      cleaned.push(rawLines[i]);
    }
    if (formatted) cleaned.push(formatted);
    const after = text.slice(blockMatch[0].length);
    return `---\n${cleaned.join('\n')}\n---${blockMatch[2] || '\n'}${after}`;
  }

  function parseDocumentMeta(path, markdown) {
    const text = String(markdown || '').replace(/^\uFEFF/, '');
    const match = text.match(/^---\s*\n([\s\S]*?)\n---\s*\n?/);
    const meta = {};
    if (match) {
      match[1].split(/\r?\n/).forEach((line) => {
        const m = line.match(/^([A-Za-z][A-Za-z0-9_-]*)\s*:\s*(.*)$/);
        if (m) meta[m[1]] = m[2].trim().replace(/^['"]|['"]$/g, '');
      });
    }
    const statuses = parseDocumentStatuses(text);
    const normalizedPath = normalizeWorkspaceDocumentPath(path);
    const fallbackName = String(path || '').split('/').pop()?.replace(/\.md$/i, '') || 'Untitled';
    const result = {
      path: normalizedPath || path,
      type: meta.type || 'note',
      name: meta.name || fallbackName,
      portrait: meta.portrait || '',
      hasPortrait: Object.prototype.hasOwnProperty.call(meta, 'portrait'),
      statuses,
      hasStatuses: Object.prototype.hasOwnProperty.call(meta, 'statuses') || statuses.length > 0,
    };
    if (normalizedPath) documentMetaByPath.set(normalizedPath, result);
    return result;
  }

  function normalizeWorkspaceDocumentPath(path) {
    const raw = String(path || '').trim();
    if (!raw) return '';
    const normalized = raw.replace(/^\.\//, '').replace(/^data\//i, '');
    if (/^current(?:\.md)?$/i.test(normalized)) return 'notes/sierra-kilo-fin.md';
    return normalized;
  }

  function workspaceStorageKey() {
    const lanUser = window.GM.lan?.me;
    return window.GM.data?.getStatus?.().mode === 'lan' && lanUser?.role === 'player'
      ? `gm_lan_workspace_v1_${encodeURIComponent(lanUser.name)}`
      : WORKSPACE_STORAGE_KEY;
  }

  function loadWorkspaceState() {
    try {
      const parsed = JSON.parse(localStorage.getItem(workspaceStorageKey()) || '{}') || {};
      activeDocumentPath = normalizeWorkspaceDocumentPath(parsed.activePath);
      openDocumentPaths = Array.isArray(parsed.openPaths)
        ? parsed.openPaths.map(normalizeWorkspaceDocumentPath).filter(Boolean)
        : [];
      openDocumentPaths = openDocumentPaths.filter((path, index) => openDocumentPaths.indexOf(path) === index);
      if (activeDocumentPath && !openDocumentPaths.includes(activeDocumentPath)) {
        openDocumentPaths.unshift(activeDocumentPath);
      }
    } catch {
      activeDocumentPath = '';
      openDocumentPaths = [];
    }
  }

  async function saveWorkspaceState() {
    const value = JSON.stringify({ activePath: activeDocumentPath, openPaths: openDocumentPaths });
    const isLanUser = window.GM.data?.getStatus?.().mode === 'lan' && Boolean(window.GM.lan?.me);
    localStorage.setItem(workspaceStorageKey(), value);
    if (!isLanUser && window.GM.data?.getStatus?.().connected) {
      try { await window.GM.data.writeFile('workspace.json', value); } catch { /* local state remains authoritative */ }
    }
  }

  function getActiveSections() {
    return markdownToSections(currentMarkdown || '', 'current');
  }

  function getActiveDocument() {
    return { ...activeDocumentMeta, path: activeDocumentPath, markdown: currentMarkdown };
  }

  async function refreshActiveDocumentIfChanged() {
    if (!activeDocumentPath || !window.GM.data?.getStatus?.().connected) return false;
    const latest = await window.GM.data.readFile(activeDocumentPath);
    if (latest === null) return false;
    const latestMarkdown = stripFrontMatter(latest);
    const bodyChanged = String(latestMarkdown).trim() !== String(currentMarkdown).trim();
    const latestStatuses = parseDocumentStatuses(latest);
    const statusesChanged = formatDocumentStatuses(latestStatuses) !== formatDocumentStatuses(activeDocumentMeta?.statuses || []);
    if (!bodyChanged && !statusesChanged) return false;
    if (!bodyChanged && statusesChanged) {
      activeDocumentBaseline = latest;
      activeDocumentMeta = parseDocumentMeta(activeDocumentPath, latest);
      window.dispatchEvent(new CustomEvent('gm-active-document-statuses-changed', {
        detail: { path: activeDocumentPath, statuses: activeDocumentMeta.statuses },
      }));
      notifyInitiativeDocumentRefresh();
      return true;
    }
    await openDocument(activeDocumentPath);
    notifyInitiativeDocumentRefresh();
    return true;
  }

  function notifyInitiativeDocumentRefresh() {
    window.GM.tools?.sendMessage?.({ type: 'gm-refresh-initiative-documents' });
  }

  function normalizeMarkdownTaskLabel(value) {
    return String(value || '').replace(/\[([ xX])\]/g, ' ').replace(/[*_`]/g, '').replace(/\s+/g, ' ').trim().toLocaleLowerCase();
  }

  function findMarkdownTaskCheckbox(line, taskText) {
    const source = String(line || '');
    const target = normalizeMarkdownTaskLabel(taskText);
    const statusTask = target.match(/^(shaken|wild\s+card)\b/);
    const matchesTask = (candidateText) => {
      const candidate = normalizeMarkdownTaskLabel(candidateText);
      if (candidate === target) return true;
      if (!statusTask) return false;
      return statusTask[1] === 'shaken'
        ? /^shaken\b/.test(candidate)
        : /^wild\s+card\b/.test(candidate);
    };

    const listMatch = source.match(/^\s*([-*+])\s+\[([ xX])\]\s+([\s\S]+)$/);
    if (listMatch && matchesTask(listMatch[3])) {
      return listMatch.index + listMatch[0].indexOf('[');
    }

    if (!source.includes('|')) return -1;
    for (const checkbox of source.matchAll(/\[([ xX])\]/g)) {
      const leftPipe = source.lastIndexOf('|', checkbox.index);
      const rightPipe = source.indexOf('|', checkbox.index + checkbox[0].length);
      const cell = source.slice(leftPipe + 1, rightPipe < 0 ? source.length : rightPipe);
      if (matchesTask(cell)) return checkbox.index;
    }
    return -1;
  }

  function captureCurrentReaderScroll() {
    const mobileReader = document.querySelector('.app')?.classList.contains('mobile-entity-document-open');
    const root = document.getElementById(mobileReader ? 'sidebarCurrentPanelBody' : 'sidebarPanels');
    return root ? { root, top: root.scrollTop, left: root.scrollLeft } : null;
  }

  function restoreCurrentReaderScroll(position) {
    if (!position?.root) return;
    const restore = () => {
      if (!position.root.isConnected) return;
      position.root.scrollTop = position.top;
      position.root.scrollLeft = position.left;
    };
    requestAnimationFrame(() => {
      restore();
      requestAnimationFrame(restore);
    });
  }

  function handleMarkdownTaskChange(input, event) {
    if (event && handledTaskCheckboxChanges.has(event)) return;
    if (event) handledTaskCheckboxChanges.add(event);
    if (!input) return;
    const checked = Boolean(input.checked);
    if (processedTaskCheckboxValues.get(input) === checked) return;
    const taskText = input?.dataset?.taskText || '';
    if (!activeDocumentPath) return;
    const statusTask = taskText.replace(/[*_`]/g, '').trim().match(/^(Shaken|Wild\s+Card)\b/i);
    const lines = String(currentMarkdown || '').replace(/\r\n?/g, '\n').split('\n');
    let checkboxIndex = -1;
    const lineIndex = lines.findIndex((line) => {
      checkboxIndex = findMarkdownTaskCheckbox(line, taskText);
      return checkboxIndex >= 0;
    });
    if (lineIndex < 0) {
      return;
    }
    processedTaskCheckboxValues.set(input, checked);

    lines[lineIndex] = `${lines[lineIndex].slice(0, checkboxIndex)}[${checked ? 'x' : ' '}]${lines[lineIndex].slice(checkboxIndex + 3)}`;
    const readerScroll = captureCurrentReaderScroll();
    importMarkdownFromText('current', lines.join('\n'), getWorkspaceSectionKind(activeDocumentMeta, activeDocumentPath));
    restoreCurrentReaderScroll(readerScroll);

    const normalizedPath = normalizeWorkspaceDocumentPath(activeDocumentPath);
    if (statusTask && /^(?:characters|NPCs and Monsters|monsters)\//i.test(normalizedPath)) {
      const payload = {
        type: 'gm-initiative-task-changed',
        path: normalizedPath,
        name: activeDocumentMeta.name,
        task: statusTask[1],
        checked,
      };
      const toolsWindow = window.GM.tools?.getWindow?.() || document.getElementById('toolsFrame')?.contentWindow;
      try {
        if (typeof toolsWindow?.WildCardTools?.applyInitiativeNoteTask === 'function') {
          toolsWindow.WildCardTools.applyInitiativeNoteTask(payload.path, payload.name, payload.task, payload.checked);
        } else {
          window.GM.tools?.sendMessage?.(payload);
        }
      } catch {
        window.GM.tools?.sendMessage?.(payload);
      }
    }

    saveActiveDocument().then(() => {
      notifyInitiativeDocumentRefresh();
    }).catch((error) => {
      console.warn('Could not save the status change from the note', error);
    });
  }

  // Capture changes even when the checkbox is rendered in a pane that was
  // recreated without its local event bindings.
  document.addEventListener('change', (event) => {
    const input = event.target?.closest?.('.sidebar-task-checkbox');
    if (input) {
      handleMarkdownTaskChange(input, event);
    }
  }, true);
  function normalizeHeadingLookup(value) {
    return String(value || '')
      .replace(/[*_`~]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .toLowerCase();
  }
  function scrollSidebarToHeading(heading) {
    const target = normalizeHeadingLookup(heading);
    if (!target) return false;
    const root = document.getElementById('sidebarCurrentPanel')
      || document.getElementById('sidebarCurrentPanelBody')
      || document.querySelector('.current-subtab-panels')
      || document.querySelector('.sidebar-markdown-view')
      || document.getElementById('sidebarBody');
    if (!root) return false;

    // If a top-level heading is rendered as a Current sub-tab button, activate that tab first.
    const subTabs = Array.from(root.querySelectorAll('button[data-current-subtab]'));
    const matchingTab = subTabs.find((btn) => normalizeHeadingLookup(btn.textContent) === target)
      || subTabs.find((btn) => normalizeHeadingLookup(btn.textContent).includes(target));
    if (matchingTab && !matchingTab.classList.contains('active')) {
      matchingTab.click();
    }

    const searchScope = root.querySelector('.current-subtab-panel:not([hidden])')
      || root.querySelector('.current-subtab-panels')
      || root;
    const candidates = Array.from(searchScope.querySelectorAll('h1, h2, h3, h4, h5, h6, summary, .sidebar-section-title, .sidebar-block-title'));
    const match = candidates.find((el) => normalizeHeadingLookup(el.textContent) === target)
      || candidates.find((el) => normalizeHeadingLookup(el.textContent).includes(target));
    if (!match) return Boolean(matchingTab);

    let parent = match.parentElement;
    while (parent && parent !== document.body) {
      if (parent.tagName === 'DETAILS' && !parent.open) parent.open = true;
      parent = parent.parentElement;
    }

    match.scrollIntoView({ behavior: 'smooth', block: 'start' });
    match.classList.remove('sidebar-heading-target-flash');
    void match.offsetWidth;
    match.classList.add('sidebar-heading-target-flash');
    window.setTimeout(() => match.classList.remove('sidebar-heading-target-flash'), 1700);
    return true;
  }
  document.addEventListener('click', (event) => {
    const mapLink = event.target?.closest?.('.sidebar-map-link[data-map-path]');
    if (mapLink) {
      event.preventDefault();
      event.stopPropagation();
      window.GM.map?.openSavedMap?.(mapLink.dataset.mapPath).catch?.((error) => {
        window.GM.ui?.showToast?.(`Could not open map: ${error?.message || error}`);
      });
      return;
    }
    const clueLink = event.target?.closest?.('.sidebar-clue-link[data-clue-id]');
    if (clueLink) {
      event.preventDefault();
      event.stopPropagation();
      const id = String(clueLink.dataset.clueId || '').trim();
      if (id) {
        try { window.GM.ui?.setWorkspaceMode?.('tools'); } catch {}
        try { window.GM.tools?.sendMessage?.({ type: 'gm-open-tool-panel', panel: 'clues' }); } catch {}
        window.setTimeout(() => {
          try { window.GM.tools?.sendMessage?.({ type: 'gm-open-clue-entry', id }); } catch {}
        }, 60);
      }
      return;
    }
    const sessionLink = event.target?.closest?.('.sidebar-session-link[data-session-id]');
    if (sessionLink) {
      event.preventDefault();
      event.stopPropagation();
      window.GM.sessions?.open?.(sessionLink.dataset.sessionId, sessionLink.dataset.sessionView).catch?.((error) => {
        window.GM.ui?.showToast?.(`Could not open session: ${error?.message || error}`);
      });
      return;
    }
    const noteLink = event.target?.closest?.('.sidebar-note-link[data-note-path]');
    if (noteLink) {
      event.preventDefault();
      event.stopPropagation();
      const path = String(noteLink.dataset.notePath || '');
      const heading = String(noteLink.dataset.noteHeading || '').trim();
      Promise.resolve(window.GM.sidebarData?.openDocument?.(path))
        .then(() => {
          if (!heading) return;
          const tryScroll = (attempts = 6) => {
            if (scrollSidebarToHeading(heading)) return;
            if (attempts > 0) window.setTimeout(() => tryScroll(attempts - 1), 60);
          };
          requestAnimationFrame(() => tryScroll());
        })
        .catch?.((error) => {
          window.GM.ui?.showToast?.(`Could not open note: ${error?.message || error}`);
        });
      return;
    }
    const input = event.target?.closest?.('.sidebar-task-checkbox')
      || event.target?.closest?.('.note-task-label')?.querySelector?.('.sidebar-task-checkbox');
    if (!input) return;
    window.setTimeout(() => {
      handleMarkdownTaskChange(input);
    }, 0);
  }, true);

  async function updateInitiativeTask(path, taskName, checked) {
    const normalizedPath = normalizeWorkspaceDocumentPath(path);
    const task = String(taskName || '').trim().toLowerCase();
    if (!/^(?:characters|NPCs and Monsters|monsters)\//i.test(normalizedPath) || !['shaken', 'wild card'].includes(task)) return false;
    const isActive = normalizedPath === activeDocumentPath;
    const raw = isActive ? currentMarkdown : await window.GM.data?.readFile?.(normalizedPath);
    if (raw == null) return false;

    const lines = String(raw).replace(/\r\n/g, '\n').split('\n');
    let checkboxIndex = -1;
    const taskIndex = lines.findIndex((line) => {
      checkboxIndex = findMarkdownTaskCheckbox(line, task);
      return checkboxIndex >= 0;
    });
    const check = checked ? 'x' : ' ';
    if (taskIndex >= 0) {
      lines[taskIndex] = `${lines[taskIndex].slice(0, checkboxIndex)}[${check}]${lines[taskIndex].slice(checkboxIndex + 3)}`;
    } else {
      if (task === 'shaken') return false;
      const taskLabel = '- [ ] **Wild Card** (unchecked = Extra)';
      const newLine = taskLabel.replace('[ ]', `[${check}]`);
      const frontMatter = lines[0] === '---' ? lines.findIndex((line, index) => index > 0 && line === '---') : -1;
      const heading = lines.findIndex((line, index) => index > frontMatter && /^#\s+/.test(line));
      const insertAt = heading >= 0 ? heading + 1 : frontMatter >= 0 ? frontMatter + 1 : 0;
      lines.splice(insertAt, 0, '', newLine);
    }
    const updated = lines.join('\n').replace(/\n*$/, '\n');
    if (isActive) {
      const readerScroll = captureCurrentReaderScroll();
      importMarkdownFromText('current', updated, getWorkspaceSectionKind(activeDocumentMeta, activeDocumentPath));
      restoreCurrentReaderScroll(readerScroll);
      const saved = await saveActiveDocument();
      notifyInitiativeDocumentRefresh();
      if (!saved) return false;
    } else {
      const status = window.GM.data?.getStatus?.() || {};
      if (!status.connected || status.readOnly) return false;
      await window.GM.data.writeFile(normalizedPath, updated);
    }
    if (!isActive) notifyInitiativeDocumentRefresh();
    return true;
  }

  async function updateInitiativeStatuses(path, statuses) {
    const normalizedPath = normalizeWorkspaceDocumentPath(path);
    if (!/^(?:characters|NPCs and Monsters|monsters)\//i.test(normalizedPath)) return false;
    const normalizedStatuses = normalizeStatusList(statuses);
    const isActive = normalizedPath === activeDocumentPath;
    if (isActive) {
      const status = window.GM.data?.getStatus?.() || {};
      if (!status.connected || status.readOnly) {
        activeDocumentMeta = {
          ...activeDocumentMeta,
          statuses: normalizedStatuses,
          hasStatuses: normalizedStatuses.length > 0,
        };
        if (normalizedPath) documentMetaByPath.set(normalizedPath, activeDocumentMeta);
        notifyInitiativeDocumentRefresh();
        return false;
      }
      const saved = await saveActiveDocument({ statuses: normalizedStatuses });
      if (saved) {
        window.dispatchEvent(new CustomEvent('gm-active-document-statuses-changed', {
          detail: { path: normalizedPath, statuses: normalizedStatuses },
        }));
      }
      notifyInitiativeDocumentRefresh();
      return Boolean(saved);
    }
    const status = window.GM.data?.getStatus?.() || {};
    if (!status.connected || status.readOnly) return false;
    const raw = await window.GM.data?.readFile?.(normalizedPath);
    if (raw == null) return false;
    const updated = applyStatusesToFrontMatter(raw, normalizedStatuses);
    await window.GM.data.writeFile(normalizedPath, updated, false, raw);
    parseDocumentMeta(normalizedPath, updated);
    window.dispatchEvent(new CustomEvent('gm-active-document-statuses-changed', {
      detail: { path: normalizedPath, statuses: normalizedStatuses },
    }));
    notifyInitiativeDocumentRefresh();
    return true;
  }

  function getWorkspaceDocuments() {
    return openDocumentPaths.slice();
  }

  function getWorkspaceDocumentName(path) {
    const normalizedPath = normalizeWorkspaceDocumentPath(path);
    return documentMetaByPath.get(normalizedPath)?.name || '';
  }

  async function setWorkspaceDocumentOrder(paths) {
    const order = Array.isArray(paths) ? paths.map(String).filter(Boolean) : [];
    const unique = order.filter((path, index) => order.indexOf(path) === index);
    if (!unique.length) return false;
    openDocumentPaths = unique;
    if (activeDocumentPath && !openDocumentPaths.includes(activeDocumentPath)) openDocumentPaths.unshift(activeDocumentPath);
    await saveWorkspaceState();
    return true;
  }

  async function reorderWorkspaceDocuments(fromPath, toPath, before = true) {
    const from = String(fromPath || '');
    const to = String(toPath || '');
    if (!from || !to || from === to) return false;
    const order = openDocumentPaths.slice();
    const fromIndex = order.indexOf(from);
    const toIndex = order.indexOf(to);
    if (fromIndex < 0 || toIndex < 0) return false;
    order.splice(fromIndex, 1);
    let insertAt = order.indexOf(to);
    if (insertAt < 0) return false;
    if (!before) insertAt += 1;
    order.splice(insertAt, 0, from);
    openDocumentPaths = order;
    await saveWorkspaceState();
    window.GM.ui?.renderWorkspaceTabs?.();
    return true;
  }

  function getDocumentDisplayName(path = activeDocumentPath) {
    if (path === activeDocumentPath) return activeDocumentMeta.name || 'Current';
    const file = String(path || '').split('/').pop() || path;
    return file.replace(/\.md$/i, '') || 'Untitled';
  }

  async function listDocuments() {
    if (!window.GM.data?.getStatus?.().connected) return [];
    const files = await window.GM.data.listFiles();
    const documents = [];
    for (const path of files) {
      if (!/\.md$/i.test(path)) continue;
      // Templates are internal creation assets, not user documents.
      if (/^(?:data\/)?templates\//i.test(path)) continue;
      if (/^rules\.md$/i.test(path)) continue;
      const text = await window.GM.data.readFile(path);
      if (text === null) continue;
      const meta = parseDocumentMeta(path, text);
      documents.push({ ...meta, markdown: stripFrontMatter(text) });
    }
    return documents.sort((a, b) => `${a.type}:${a.name}`.localeCompare(`${b.type}:${b.name}`));
  }

  async function openDocument(path) {
    if (!window.GM.data?.getStatus?.().connected) throw new Error('Connect a data folder first.');
    const text = await window.GM.data.readFile(path);
    if (text === null) throw new Error(`Document not found: ${path}`);
    const meta = parseDocumentMeta(path, text);
    activeDocumentPath = path;
    activeDocumentMeta = meta;
    activeDocumentBaseline = text;
    notifyInitiativeDocumentRefresh();
    if (!openDocumentPaths.includes(path)) openDocumentPaths.push(path);
    importMarkdownFromText('current', stripFrontMatter(text), getWorkspaceSectionKind(meta, path));
    await saveWorkspaceState();
    window.GM.ui?.refreshSidebarFromData?.();
    window.GM.ui?.setSidebarTab?.('current');
    return meta;
  }

  async function loadActiveFromFolder(folder) {
    if (!folder) return false;
    let preferBrowserWorkspace = false;
    const isLanUser = window.GM.data?.getStatus?.().mode === 'lan' && Boolean(window.GM.lan?.me);
    if (isLanUser) {
      let savedLanWorkspace = null;
      try { savedLanWorkspace = localStorage.getItem(workspaceStorageKey()); } catch {}
      if (savedLanWorkspace !== null) {
        loadWorkspaceState();
        preferBrowserWorkspace = true;
      } else {
        const shared = folder.workspace || {};
        activeDocumentPath = normalizeWorkspaceDocumentPath(shared.activePath);
        openDocumentPaths = Array.isArray(shared.openPaths) ? shared.openPaths.map(normalizeWorkspaceDocumentPath).filter(Boolean) : [];
      }
    } else {
      try { preferBrowserWorkspace = localStorage.getItem('gm-session-workspace-override-v1') === '1'; } catch {}
      loadWorkspaceState();
    }

    (Array.isArray(folder.files) ? folder.files : []).forEach((file) => {
      const path = normalizeWorkspaceDocumentPath(file?.path);
      if (/\.md$/i.test(path) && file?.text != null) parseDocumentMeta(path, file.text);
    });

    // Browser-local workspace state can outlive files that were renamed or
    // removed. Normalize legacy Current paths and discard orphaned tabs each
    // time the connected folder is loaded.
    const availablePaths = new Set((Array.isArray(folder.files) ? folder.files : [])
      .map((file) => normalizeWorkspaceDocumentPath(file?.path))
      .filter((path) => /\.md$/i.test(path) && !/^rules\.md$/i.test(path)));
    openDocumentPaths = openDocumentPaths
      .map(normalizeWorkspaceDocumentPath)
      .filter((path, index, paths) => availablePaths.has(path) && paths.indexOf(path) === index);

    const folderActivePath = normalizeWorkspaceDocumentPath(folder.activePath);
    if (!preferBrowserWorkspace && folderActivePath && availablePaths.has(folderActivePath)) activeDocumentPath = folderActivePath;
    else if (!availablePaths.has(activeDocumentPath)) activeDocumentPath = openDocumentPaths[0] || '';
    if (activeDocumentPath && !openDocumentPaths.includes(activeDocumentPath)) openDocumentPaths.unshift(activeDocumentPath);

    const path = activeDocumentPath;
    const activeFile = (Array.isArray(folder.files) ? folder.files : []).find((file) => normalizeWorkspaceDocumentPath(file?.path) === path);
    const raw = activeFile?.text ?? (path === folderActivePath ? (folder.activeMarkdown || '') : '');
    if (!path) {
      activeDocumentPath = '';
      activeDocumentMeta = { path: '', type: 'note', name: '' };
      activeDocumentBaseline = null;
      currentMarkdown = '';
      currentSections = [];
      openDocumentPaths = [];
      applySections(true);
      await saveWorkspaceState();
      if (preferBrowserWorkspace) localStorage.removeItem('gm-session-workspace-override-v1');
      return true;
    }
    const meta = parseDocumentMeta(path, raw);
    activeDocumentMeta = meta;
    activeDocumentBaseline = raw;
    if (raw) importMarkdownFromText('current', stripFrontMatter(raw), getWorkspaceSectionKind(meta, path));
    notifyInitiativeDocumentRefresh();
    await saveWorkspaceState();
    if (preferBrowserWorkspace) localStorage.removeItem('gm-session-workspace-override-v1');
    return true;
  }

  async function saveActiveDocument(options = {}) {
    if (!window.GM.data?.getStatus?.().connected) return false;
    if (!activeDocumentPath) return false;
    const raw = await window.GM.data.readFile(activeDocumentPath);
    if (activeDocumentBaseline !== null && raw !== activeDocumentBaseline) {
      const conflict = new Error('This document changed in the shared data folder after you opened it. Your edits were not saved. Copy your text, close this editor, then reopen the latest version to merge your changes.');
      conflict.code = 'DOCUMENT_CONFLICT';
      throw conflict;
    }
    const match = String(raw || '').match(/^(---\s*\n[\s\S]*?\n---\s*\n?)/);
    let prefix = match ? match[1] : '';
    let metaChanged = false;
    if (Object.prototype.hasOwnProperty.call(options, 'portrait')) {
      const portrait = String(options.portrait || '').trim().replace(/[\r\n]/g, ' ');
      const field = `portrait: ${portrait}`.trimEnd();
      const block = prefix.match(/^---\s*\n([\s\S]*?)\n---\s*\n?$/);
      if (block) {
        const lines = block[1].split(/\r?\n/);
        const fieldIndex = lines.findIndex((line) => /^portrait\s*:/i.test(line));
        if (fieldIndex >= 0) lines[fieldIndex] = field;
        else lines.push(field);
        prefix = `---\n${lines.join('\n')}\n---\n\n`;
        activeDocumentMeta = { ...activeDocumentMeta, portrait, hasPortrait: Boolean(portrait) };
        metaChanged = true;
      } else if (portrait) {
        const safeName = String(activeDocumentMeta?.name || 'Untitled').replace(/[\r\n]/g, ' ');
        prefix = `---\ntype: ${activeDocumentMeta?.type || 'note'}\nname: ${safeName}\n${field}\n---\n\n`;
        activeDocumentMeta = { ...activeDocumentMeta, portrait, hasPortrait: true };
        metaChanged = true;
      }
      if (metaChanged && activeDocumentPath) {
        documentMetaByPath.set(activeDocumentPath, activeDocumentMeta);
      }
    }
    if (Object.prototype.hasOwnProperty.call(options, 'statuses')) {
      const normalizedStatuses = normalizeStatusList(options.statuses);
      const updatedWithStatuses = applyStatusesToFrontMatter(prefix, normalizedStatuses);
      prefix = updatedWithStatuses;
      activeDocumentMeta = {
        ...activeDocumentMeta,
        statuses: normalizedStatuses,
        hasStatuses: normalizedStatuses.length > 0,
      };
      if (activeDocumentPath) documentMetaByPath.set(activeDocumentPath, activeDocumentMeta);
      metaChanged = true;
    }
    const body = `${prefix}${currentMarkdown.trim()}\n`;
    await window.GM.data.writeFile(activeDocumentPath, body, false, raw);
    activeDocumentBaseline = body;
    await saveWorkspaceState();
    if (metaChanged) applySections(true);
    return true;
  }

  async function saveRulesDocument(markdown = rulesMarkdown) {
    if (!window.GM.data?.getStatus?.().connected) return false;
    const raw = await window.GM.data.readFile('rules.md').catch(() => null);
    const nextText = `${String(markdown ?? rulesMarkdown ?? '').trim()}\n`;
    await window.GM.data.writeFile('rules.md', nextText, false, raw === null ? undefined : raw);
    rulesMarkdown = sanitizeMarkdownSource(nextText);
    rulesSections = markdownToSections(rulesMarkdown, 'rules');
    persistStoredMarkdown('rules', rulesMarkdown);
    applySections(true);
    return true;
  }

  async function saveCurrentToDataFolder() {
    return saveActiveDocument();
  }

  async function closeDocument(path) {
    if (!path) return false;
    openDocumentPaths = openDocumentPaths.filter((entry) => entry !== path);
    if (activeDocumentPath === path) {
      const next = openDocumentPaths[openDocumentPaths.length - 1] || '';
      if (next) {
        await openDocument(next);
      } else {
        activeDocumentPath = '';
        activeDocumentMeta = { path: '', type: 'note', name: '' };
        currentMarkdown = '';
        currentSections = [];
        applySections(true);
        await saveWorkspaceState();
        window.GM.ui?.refreshSidebarFromData?.();
      }
    } else {
      await saveWorkspaceState();
      // renderWorkspaceTabs() returns a new node for renderCurrentPanel(); calling
      // it by itself leaves the existing tab strip in the DOM unchanged.
      // Refresh the Current panel so a closed inactive document disappears now.
      window.GM.ui?.refreshSidebarFromData?.();
    }
    return true;
  }

  async function renameActiveDocument(newName) {
    if (!activeDocumentPath) throw new Error('No active document.');
    const cleaned = String(newName || '').trim().replace(/\.md$/i, '');
    if (!cleaned) throw new Error('Enter a document name.');
    const slug = cleaned.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'untitled';
    const parts = activeDocumentPath.split('/');
    parts.pop();
    const folder = parts.join('/');
    const newPath = `${folder ? `${folder}/` : ''}${slug}.md`;
    const oldPath = activeDocumentPath;
    const oldName = activeDocumentMeta.name || oldPath.split('/').pop().replace(/\.md$/i, '');
    const isCharacter = String(activeDocumentMeta.type || '').toLowerCase() === 'character' || /^characters\//i.test(oldPath);
    const characterSlug = (value) => String(value || 'untitled').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'untitled';
    const oldCounterSlug = characterSlug(oldName);
    const newCounterSlug = characterSlug(cleaned);
    const counterPattern = oldCounterSlug === newCounterSlug
      ? null
      : new RegExp(`(^|-)${oldCounterSlug}(?=-|$)`, 'i');
    const updatedMarkdown = isCharacter && counterPattern
      ? String(currentMarkdown || '').replace(/\{\{counter\\?:([^|}]+)(\|[^}]*\}\})/gi, (token, key, tail) => {
        const nextKey = key.replace(counterPattern, (_match, separator) => `${separator}${newCounterSlug}`);
        return nextKey === key ? token : `{{counter:${nextKey}${tail}`;
      })
      : currentMarkdown;
    const raw = await window.GM.data.readFile(oldPath);
    if (raw === null) throw new Error(`Document not found: ${oldPath}`);
    if (activeDocumentBaseline !== null && raw !== activeDocumentBaseline) {
      const conflict = new Error('This document changed in the shared data folder after you opened it. Your rename was canceled so it cannot overwrite the latest version. Reopen the document and try again.');
      conflict.code = 'DOCUMENT_CONFLICT';
      throw conflict;
    }
    const frontMatterMatch = String(raw).match(/^---\s*\n([\s\S]*?)\n---\s*\n?/);
    let frontMatterLines = frontMatterMatch
      ? frontMatterMatch[1].split(/\r?\n/)
      : [`type: ${activeDocumentMeta.type || 'note'}`, ...(isCharacter || activeDocumentMeta.type === 'monster' ? ['portrait:'] : [])];
    const nameLine = frontMatterLines.findIndex((line) => /^\s*name\s*:/i.test(line));
    const safeFrontMatterName = cleaned.replace(/[\r\n]/g, ' ');
    if (nameLine >= 0) frontMatterLines[nameLine] = `name: ${safeFrontMatterName}`;
    else frontMatterLines.push(`name: ${safeFrontMatterName}`);
    const body = String(updatedMarkdown || '').trim();
    const updatedRaw = `---\n${frontMatterLines.join('\n')}\n---\n\n${body}\n`;

    let moveResult = null;
    if (newPath !== oldPath) {
      moveResult = typeof window.GM.data.moveDocumentFile === 'function'
        ? await window.GM.data.moveDocumentFile(oldPath, newPath)
        : await window.GM.data.renameFile(oldPath, newPath);
    }
    await window.GM.data.writeFile(newPath, updatedRaw);
    if (moveResult?.updatedReferences) {
      window.GM.ui?.showToast?.(`Renamed and updated ${moveResult.updatedReferences} note link${moveResult.updatedReferences === 1 ? '' : 's'}.`);
    } else if (moveResult?.linkUpdateError) {
      window.GM.ui?.showToast?.(`Renamed, but some note links could not be updated: ${moveResult.linkUpdateError}`);
    }

    activeDocumentPath = newPath;
    activeDocumentMeta = { ...activeDocumentMeta, path: newPath, name: cleaned, type: activeDocumentMeta.type || 'note' };
    activeDocumentBaseline = updatedRaw;
    openDocumentPaths = openDocumentPaths.map((path) => path === oldPath ? newPath : path);
    if (!openDocumentPaths.includes(newPath)) openDocumentPaths.push(newPath);
    const cachedMeta = documentMetaByPath.get(oldPath);
    documentMetaByPath.delete(oldPath);
    documentMetaByPath.set(newPath, { ...(cachedMeta || activeDocumentMeta), ...activeDocumentMeta });
    if (newPath !== oldPath) {
      window.GM.tools?.sendMessage?.({ type: 'gm-document-renamed', oldPath, newPath });
      const toolsWindow = window.GM.tools?.getWindow?.() || document.getElementById('toolsFrame')?.contentWindow;
      try { toolsWindow?.WildCardClues?.reload?.(); } catch {}
    }
    if (isCharacter) {
      importMarkdownFromText('current', body, getWorkspaceSectionKind(activeDocumentMeta, newPath));
      notifyInitiativeDocumentRefresh();
    }
    await saveWorkspaceState();
    window.GM.ui?.refreshSidebarFromData?.();
    return activeDocumentMeta;
  }

  async function moveDocumentPath(oldPath, newPath) {
    const oldNormalized = normalizeWorkspaceDocumentPath(oldPath);
    const newNormalized = normalizeWorkspaceDocumentPath(newPath);
    if (!oldNormalized || !newNormalized) throw new Error('Both document paths are required.');
    openDocumentPaths = openDocumentPaths.map((path) => path === oldNormalized ? newNormalized : path);
    const wasActive = activeDocumentPath === oldNormalized;
    if (wasActive) {
      activeDocumentPath = newNormalized;
      activeDocumentMeta = { ...activeDocumentMeta, path: newNormalized };
    }
    const cachedMeta = documentMetaByPath.get(oldNormalized);
    if (cachedMeta) {
      documentMetaByPath.delete(oldNormalized);
      documentMetaByPath.set(newNormalized, { ...cachedMeta, path: newNormalized });
    }
    window.GM.ui?.moveDirtyWorkspaceDocumentPath?.(oldNormalized, newNormalized);
    if (wasActive) {
      await openDocument(newNormalized);
      return true;
    }
    await saveWorkspaceState();
    window.GM.ui?.refreshSidebarFromData?.();
    return true;
  }

  async function resetKind(kind) {
    localStorage.removeItem(STORAGE_KEYS[kind]);
    localStorage.removeItem(LEGACY_STORAGE_KEYS[kind]);
    const markdown = await loadDefaultMarkdown(kind, { bust: true });
    const fallback = defaultMarkdownCache[kind] || '';
    if (kind === 'current') {
      currentMarkdown = markdown || fallback;
    } else {
      rulesMarkdown = markdown || fallback;
    }
    refreshSectionsFromMarkdown();
  }

  async function tryLoadExternalMarkdown(kind, bust = false) {
    if (window.GM_LAN_MODE || window.GM?.data?.getStatus?.().mode === 'lan') return null;
    const suffix = bust ? `?v=${Date.now()}-${Math.random().toString(36).slice(2)}` : '';
    const sourcePath = kind === 'current' ? 'notes/sierra-kilo-fin.md' : `${kind}.md`;
    const url = `data/${sourcePath}${suffix}`;
    try {
      const response = await fetch(url, {
        cache: bust ? 'reload' : 'no-store',
        credentials: 'same-origin',
      });
      if (!response.ok) return null;
      return String(await response.text() || '');
    } catch (err) {
      return null;
    }
  }

  loadWorkspaceState();

  const readyPromise = (async () => {
    const [rules, current] = await Promise.all([
      tryLoadExternalMarkdown('rules', true),
      tryLoadExternalMarkdown('current', true),
    ]);
    defaultMarkdownCache.rules = sanitizeMarkdownSource(rules || '');
    defaultMarkdownCache.current = sanitizeMarkdownSource(current || '');
    if (rules && !hasStoredOverride('rules') && !hasLegacyOverride('rules')) rulesMarkdown = sanitizeMarkdownSource(rules);
    if (current && !hasStoredOverride('current') && !hasLegacyOverride('current')) currentMarkdown = sanitizeMarkdownSource(current);
    if (!rulesMarkdown) rulesMarkdown = defaultMarkdownCache.rules || '';
    if (!currentMarkdown) currentMarkdown = defaultMarkdownCache.current || '';
    refreshSectionsFromMarkdown();
  })();

  window.GM.sidebarData = {
    readyPromise,
    getRules: () => clone(rulesSections),
    getCurrent: () => clone(currentSections),
    getRulesMarkdown: () => rulesMarkdown,
    getCurrentMarkdown: () => currentMarkdown,
    downloadMarkdown,
    downloadKind: downloadMarkdown,
    importMarkdownFromText,
    importSectionsFromData,
    importKindFromText: importMarkdownFromText,
    resetKind,
    listDocuments,
    loadDocument: openDocument,
    openDocument,
    scrollToHeading: scrollSidebarToHeading,
    closeDocument,
    getActiveDocument,
    refreshActiveDocumentIfChanged,
    getActiveSections,
    getWorkspaceDocuments,
    getWorkspaceDocumentName,
    updateInitiativeTask,
    parseDocumentStatuses,
    formatDocumentStatuses,
    updateInitiativeStatuses,
    reorderWorkspaceDocuments,
    setWorkspaceDocumentOrder,
    getDocumentDisplayName,
    loadActiveFromFolder,
    saveActiveDocument,
    saveRulesDocument,
    renameActiveDocument,
    moveDocumentPath,
    resolveSidebarImages,
    saveCurrentToDataFolder,
    applySections,
    bindTrackerEvents,
    setMarkdown(kind, markdown) {
      return importMarkdownFromText(kind, markdown);
    },
  };

  applySections(false);
})();
