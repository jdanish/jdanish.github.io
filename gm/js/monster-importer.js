(function () {
  window.GM = window.GM || {};

  function clean(value) {
    return String(value || '').replace(/\r\n/g, '\n').replace(/[ \t]+/g, ' ').trim();
  }

  function slug(value) {
    return clean(value).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'monster';
  }

  function escapeReplacement(value) {
    return String(value || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  function linkKnownReferences(markdown) {
    let result = String(markdown || '');
    const refs = [];
    const index = window.GM.referenceIndex?.getIndex?.() || {};
    Object.entries(index).forEach(([category, bucket]) => {
      Object.entries(bucket || {}).forEach(([key, entry]) => {
        if (!entry?.label || !entry?.source) return;
        refs.push({ category, label: entry.label, source: entry.source });
        (entry.aliases || []).forEach((alias) => refs.push({ category, label: alias, source: entry.source }));
      });
    });
    refs.sort((a, b) => b.label.length - a.label.length);
    refs.forEach((ref) => {
      const escaped = escapeReplacement(ref.label);
      if (!escaped) return;
      const re = new RegExp(`(?<!\\[\\[[^\\]]{0,200}\\|)\\b${escaped}\\b(?![^\\]]{0,200}\\]\\])`, 'gi');
      result = result.replace(re, (match) => `[[${ref.source}|${match}]]`);
    });
    return result;
  }

  function splitLabeledLines(lines) {
    const output = [];
    let current = '';
    for (const raw of lines) {
      const line = clean(String(raw || '').replace(/^\s*[•●▪◦]\s*/, '- '));
      if (!line) {
        if (current) {
          output.push(current);
          current = '';
        }
        output.push('');
        continue;
      }
      const startsNew = /^(?:Attributes?|Stats?|Skills?|Hindrances?|Edges?(?:\s*&\s*Abilities)?|Special Abilities?|Weapons?|Armor|Gear|Equipment|Powers?|Notes?|Description|Pace|Parry|Toughness)\s*:/i.test(line)
        || /^[-*]\s+/.test(line)
        || /^#{1,6}\s+/.test(line);
      if (!current || startsNew) {
        if (current) output.push(current);
        current = line;
      } else {
        current += ' ' + line;
      }
    }
    if (current) output.push(current);
    return output;
  }

  function parseSpecialAbilities(lines) {
    const abilities = [];
    let current = '';
    for (const raw of lines) {
      const line = clean(String(raw || '').replace(/^\s*(?:[-*•●▪◦])\s+/, ''));
      if (!line) continue;
      const startsAbility = /^[-*•●▪◦]\s+/.test(line) || /^[^:]{1,80}:\s*/.test(line);
      if (startsAbility) {
        if (current) abilities.push(current);
        current = line;
      } else if (current) {
        current += ' ' + line;
      } else {
        current = line;
      }
    }
    if (current) abilities.push(current);
    return abilities;
  }

  function formatKnownReferenceLabel(label) {
    const index = window.GM.referenceIndex?.getIndex?.() || {};
    const target = clean(label);
    const categories = ['abilities', 'edges', 'powers', 'items', 'rules', 'other'];
    for (const category of categories) {
      const bucket = index[category] || {};
      for (const entry of Object.values(bucket)) {
        if (!entry?.label || !entry?.source) continue;
        const aliases = Array.isArray(entry.aliases) ? entry.aliases : [];
        if ([entry.label, ...aliases].some((x) => clean(x).toLowerCase() === target.toLowerCase())) {
          return `[[${entry.source}|${label}]]`;
        }
      }
    }
    return label;
  }

  function formatSpecialAbility(line) {
    const match = line.match(/^([^:]{1,80}):\s*(.*)$/);
    if (!match) return `- ${line}`;
    const name = clean(match[1]);
    const description = clean(match[2]);
    const linkedName = formatKnownReferenceLabel(name);
    return `- **${linkedName}:** ${description}`;
  }

  function parseStatBlock(text) {
    let raw = String(text || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').replace(/\u0084/g, '•');
    // PDF text selection can flatten a whole stat block into one line. Put
    // its description and familiar stat labels back on boundaries before
    // parsing, otherwise the whole selection can be mistaken for the name.
    raw = raw
      .replace(/\s+(?=The stats below\b)/gi, '\n')
      .replace(/\s+(?=(?:This entry|This creature|These creatures|A favored tactic)\b)/gi, '\nDescription: ')
      .replace(/;\s+(?=(?:Parry|Toughness)\b)/gi, '\n')
      .replace(/\s+(?=(?:Attributes?|Stats?(?!\s+below\b)|Skills?|Hindrances?|Edges?(?:\s*&\s*Abilities)?|Special Abilities?|Weapons?|Armor|Gear|Equipment|Powers?|Pace|Parry|Toughness)\s*:?(?:\s|$))/gi, '\n')
      .replace(/^(Attributes?|Stats?(?!\s+below\b)|Skills?|Hindrances?|Edges?(?:\s*&\s*Abilities)?|Special Abilities?|Weapons?|Armor|Gear|Equipment|Powers?|Pace|Parry|Toughness)\s+(?!:)/gim, '$1: ');
    const rawLines = raw.split('\n').map((line) => line.trim()).filter((line, i, arr) => line || (i > 0 && arr[i - 1]));
    if (!rawLines.length) throw new Error('The stat block is empty.');

    const name = clean(rawLines[0].replace(/^#+\s*/, '').replace(/^\s*[•●▪◦]\s*/, ''));
    const body = rawLines.slice(1);
    const knownSections = /^(attributes?|stats?|skills?|hindrances?|edges?(?:\s*&\s*abilities)?|special abilities?|weapons?|armor|gear|equipment|powers?|notes?|description)$/i;
    const sections = [];
    let current = { title: '', lines: [] };

    for (const rawLine of body) {
      const line = clean(rawLine);
      if (!line) {
        if (current.lines.length) current.lines.push('');
        continue;
      }

      const heading = line.match(/^#{1,6}\s+(.+)$/);
      const label = line.match(/^([A-Za-z][A-Za-z &'/-]{1,40}):\s*(.*)$/);
      const headingText = heading?.[1] || label?.[1];
      if (headingText && knownSections.test(headingText)) {
        if (current.title || current.lines.length) sections.push(current);
        current = { title: clean(headingText), lines: [] };
        if (label?.[2]) current.lines.push(label[2]);
        continue;
      }
      current.lines.push(line);
    }
    if (current.title || current.lines.length) sections.push(current);

    const out = [`# ${name}`, ''];
    const specialSectionNames = /special abilities?/i;
    let namedIntro = false;

    for (const section of sections) {
      const title = clean(section.title);
      const displayTitle = title.toLowerCase() === 'description' && !namedIntro ? name : title;
      if (title.toLowerCase() === 'description' && !namedIntro) namedIntro = true;
      const content = splitLabeledLines(section.lines).filter((line) => line !== '');
      if (!content.length) continue;

      if (title && specialSectionNames.test(title)) {
        out.push(`## ${title}`, '');
        parseSpecialAbilities(content).forEach((ability) => out.push(formatSpecialAbility(ability)));
        out.push('');
        continue;
      }

      if (title) out.push(`## ${displayTitle}`, '');
      for (const line of content) {
        const normalized = line
          .replace(/^(Attributes?|Stats?|Skills?|Hindrances?|Edges?|Powers?|Pace|Parry|Toughness)\s*:\s*/i, (m, label) => `**${label}:** `)
          .replace(/;\s*(Parry|Toughness)\s*:/gi, '; **$1:** ');
        out.push(normalized);
        out.push('');
      }
    }

    // Link any remaining known references (items, powers, abilities, etc.) without disturbing links already present.
    let markdown = out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
    markdown = linkKnownReferences(markdown);
    return { name, markdown, slug: slug(name) };
  }

  async function createFromSelection(text, context = {}) {
    const parsed = parseStatBlock(text);
    let markdown = parsed.markdown;
    if (context.tab && context.displayPage) {
      const source = `${context.tab}/${context.displayPage}?highlight=${encodeURIComponent(parsed.name)}`;
      const sourceLabel = `${context.book?.title || context.tab} p. ${context.displayPage}`.replace(/\]/g, '\\]');
      markdown += `\n\n**Source:** [[${source}|${sourceLabel}]]`;
    }

    const status = window.GM.data?.getStatus?.() || {};
    if (status.connected && !status.readOnly && context.destinationSelected !== true) {
      window.GM.ui?.openDocumentBrowser?.({
        mode: 'capture-monster',
        type: 'monster',
        initialFolder: 'NPCs and Monsters',
        allowedRoot: 'NPCs and Monsters',
        title: 'Choose a Folder',
        pendingMonsterSelection: { text, context },
      });
      return { ...parsed, pendingFolderSelection: true };
    }
    if (status.connected && !status.readOnly) {
      try {
        const path = await window.GM.data.writeTextDocument('monster', parsed.name, markdown, context.subfolder || '');
        await window.GM.sidebarData?.openDocument?.(path);
        window.GM.ui?.refreshSidebarFromData?.();
        window.GM.ui?.setSidebarTab?.('current');
        return { ...parsed, markdown, path, downloaded: false };
      } catch (err) {
        const message = String(err?.message || err || '');
        if (err?.name !== 'InvalidStateError' && !/state cached in an interface object|state had changed since it was read from disk|invalid state/i.test(message)) throw err;
        return downloadMonsterMarkdown(parsed, markdown, 'the connected data folder became out of date');
      }
    }

    return downloadMonsterMarkdown(parsed, markdown);
  }

  function downloadMonsterMarkdown(parsed, markdown, fallbackReason = '') {
    const frontMatter = `---\ntype: monster\nname: ${parsed.name.replace(/[\r\n]/g, ' ')}\nportrait:\n---\n\n`;
    const body = window.GM.data?.ensureMonsterTrackingFields?.(markdown, parsed.slug) || markdown.trim();
    const blob = new Blob([frontMatter, body, '\n'], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${parsed.slug}.md`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    return { ...parsed, markdown, path: null, filename: link.download, downloaded: true, ...(fallbackReason ? { fallbackReason } : {}) };
  }

  async function importText(text, subfolder = '') {
    const parsed = parseStatBlock(text);
    const dataStatus = window.GM.data?.getStatus?.() || {};
    if (dataStatus.readOnly) throw new Error('Server data is read-only; imports cannot be saved there. Download the data folder first or connect a writable local folder.');
    if (!dataStatus.connected) {
      window.GM.sidebarData?.importMarkdownFromText?.('current', parsed.markdown);
      return { ...parsed, path: null };
    }
    const path = await window.GM.data.writeTextDocument('monster', parsed.name, parsed.markdown, subfolder);
    await window.GM.sidebarData?.openDocument?.(path);
    window.GM.ui?.refreshSidebarFromData?.();
    return { ...parsed, path };
  }

  function openImporter(options = {}) {
    const wrap = document.createElement('div');
    wrap.className = 'monster-importer';
    const destination = `NPCs and Monsters${options.subfolder ? `/${options.subfolder}` : ''}/`;
    wrap.innerHTML = `
      <p class="monster-import-destination">Save imported monster to <strong data-monster-destination></strong></p>
      <label class="monster-import-label">Paste a monster stat block</label>
      <textarea rows="22" data-monster-source placeholder="# Star Horror\n\nAttributes\nAgility d8, Smarts d10...\n\nSkills\nFighting d10, Notice d8...\n\nPace 6; Parry 7; Toughness 11"></textarea>
      <div class="reference-entry-actions"><button type="button" data-action="import" class="primary">Import Monster</button><button type="button" data-action="cancel">Cancel</button></div>
      <div class="monster-import-status"></div>
    `;
    wrap.querySelector('[data-monster-destination]').textContent = destination;
    window.GM.popup?.show?.({ title: 'Import Monster', content: wrap, className: 'monster-import-popup', width: 700, closeOnScroll: false });
    wrap.querySelector('[data-action="cancel"]').addEventListener('click', () => window.GM.popup?.hide?.());
    wrap.querySelector('[data-action="import"]').addEventListener('click', async () => {
      const text = wrap.querySelector('[data-monster-source]').value;
      const status = wrap.querySelector('.monster-import-status');
      try {
        const imported = await importText(text, options.subfolder || '');
        status.textContent = imported.path ? `Imported to ${imported.path}` : 'Imported into the current view. Connect a data folder to save a monster file.';
        if (imported.path) window.setTimeout(() => window.GM.popup?.hide?.(), 500);
      } catch (err) {
        status.textContent = `Import failed: ${err?.message || err}`;
      }
    });
  }

  window.GM.monsterImporter = { parseStatBlock, importText, createFromSelection, openImporter };
})();
