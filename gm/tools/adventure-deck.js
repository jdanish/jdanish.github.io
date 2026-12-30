(function () {
  // Adventure Deck card catalog. Each card carries its source set so additional
  // setting decks can be appended later without changing the UI or state logic.
  const ADVENTURE_DECK_CARDS = [
    {
      id: 'swade-core-contact',
      set: 'SWADE Core',
      name: 'Contact',
      flavor: "Reggie. You old scoundrel. How you've been?",
      power: 'Your hero sees an old friend or acquaintance who might help him in his current quest somehow. Of course, he may also ask for a favor in return.',
    },
    {
      id: 'swade-core-peace',
      set: 'SWADE Core',
      name: 'Peace',
      flavor: 'Wait. I know that guy...',
      power: 'Your hero is able to improve the attitude of a group in an encounter, perhaps by recognizing someone in the crowd, showing respect, or offering a bribe. It doesn\'t work on true enemies—only "neutrals" who happen to cross paths with your party.',
    },
    {
      id: 'swade-core-out-of-the-frying-pan',
      set: 'SWADE Core',
      name: 'Out of the Frying Pan',
      flavor: 'Quick! Down this garbage chute!',
      power: 'Play to avoid death, capture, or some other bad situation for your hero or any ally. The situation leads to some new trouble, however, as determined by the GM.',
    },
    {
      id: 'swade-core-not-today',
      set: 'SWADE Core',
      name: 'Not Today',
      flavor: "Missed me. Now it's my turn.",
      power: "Play after any other character's attack roll to cause it to automatically fail. This is a critical failure.",
    },
    {
      id: 'swade-core-get-a-clue',
      set: 'SWADE Core',
      name: 'Get a Clue',
      flavor: "Wait! I've got an idea!",
      power: 'Play this card for a clue from the Game Master for some advice or a hint on how to resolve a current predicament or problem.',
    },
    {
      id: 'swade-core-spill-the-beans',
      set: 'SWADE Core',
      name: 'Spill the Beans',
      flavor: "You don't wanna get her riled, amigo.",
      power: 'The subject of your questioning tells you everything you want to know, whether by friendly persuasion, intimidation, or force.',
    },
    {
      id: 'swade-core-adrenaline-surge',
      set: 'SWADE Core',
      name: 'Adrenaline Surge',
      flavor: "Woah! He went Matrix on 'em!",
      power: 'Your hero gets an additional and immediate turn (including new movement).',
    },
    {
      id: 'swade-core-lucky-break',
      set: 'SWADE Core',
      name: 'Lucky Break',
      flavor: 'Thank God I had that silver flask in my shirt pocket!',
      power: 'Play this card to completely negate the damage from one attack.',
    },
    {
      id: 'swade-core-sudden-death',
      set: 'SWADE Core',
      name: 'Sudden Death',
      flavor: 'Nobody move or I push the button!',
      power: 'Your hero must do or say something that gives his foes pause. All foes within 12" lose their next action.',
    },
    {
      id: 'swade-core-turncoat',
      set: 'SWADE Core',
      name: 'Turncoat',
      flavor: 'How much are they paying you?',
      power: 'Your hero somehow convinces or bribes a minor foe to perform a small favor—such as helping the hero escape, revealing the location of the "boss," etc.',
    },
    {
      id: 'swade-core-tale-teller',
      set: 'SWADE Core',
      name: 'Tale Teller',
      flavor: 'It was a dark and stormy night...',
      power: "Your hero must tell a story of his group's deeds to an audience of some sort (roleplay this) and make a Persuasion roll. If successful, the listeners become friendly and helpful to the entire party.",
    },
    {
      id: 'swade-core-teamwork',
      set: 'SWADE Core',
      name: 'Teamwork',
      flavor: 'On my mark...',
      power: 'Your hero and any adjacent allies add +4 to their next trait rolls. The allies must be adjacent when the card is played to receive the bonus.',
    },
    {
      id: 'swade-core-last-stand',
      set: 'SWADE Core',
      name: 'Last Stand',
      flavor: 'Stand together now!',
      power: 'Your hero and any adjacent allies gain +2 Parry and Toughness. Allies who move into contact after the card is played gain the bonus as well. The effect ends when a Joker is dealt.',
    },
    {
      id: 'swade-core-second-wind',
      set: 'SWADE Core',
      name: 'Second Wind',
      flavor: "I'm feeling much better now.",
      power: 'Play on your hero to automatically remove all wounds sustained in this combat (but not crippling injuries). If Shaken, he is unshaken now as well.',
    },
    {
      id: 'swade-core-better-you-than-me',
      set: 'SWADE Core',
      name: 'Better You Than Me',
      flavor: 'Fritz! They shot Fritz!',
      power: 'Play when your hero has been hit by an attack and there is an adjacent character. The other character suffers the attack instead. This may be played on friend or foe.',
    },
    {
      id: 'swade-core-rally',
      set: 'SWADE Core',
      name: 'Rally',
      flavor: 'To me!',
      power: 'Play to cause all allies in sight and/or hearing to immediately lose their Shaken status.',
    },
    {
      id: 'swade-core-inspiration',
      set: 'SWADE Core',
      name: 'Inspiration',
      flavor: "We only have one shot at this. It's all or nothing, gang.",
      power: 'Friendly characters (including your hero) add +2 to all trait rolls for the rest of this round.',
    },
    {
      id: 'swade-core-hidden-stash',
      set: 'SWADE Core',
      name: 'Hidden Stash',
      flavor: 'You need an Allen wrench? In the middle of the desert? Yeah, I think I can do that.',
      power: 'Your hero scrounges up a generic type of item of your choosing, such as food and water, shelter, a box of ammo, enough money for a room, etc.',
    },
    {
      id: 'swade-core-deadly-blow',
      set: 'SWADE Core',
      name: 'Deadly Blow',
      flavor: "Oooh! That'll leave a mark!",
      power: 'Play after damage is rolled to double the total of a successful melee attack.',
    },
    {
      id: 'swade-core-bullseye',
      set: 'SWADE Core',
      name: 'Bullseye!',
      flavor: 'Even plate mail has eyeslits.',
      power: 'Play after damage is rolled to double the total of a successful ranged attack.',
    },
    {
      id: 'swade-core-revelation',
      set: 'SWADE Core',
      name: 'Revelation',
      flavor: 'I read about this once...',
      power: "Your hero finds all the information available when doing research, or realizes critical information when confronting some obstacle such as a monster's weakness, the answer to a riddle or cipher, etc.",
    },
    {
      id: 'swade-core-flesh-wound',
      set: 'SWADE Core',
      name: 'Flesh Wound',
      flavor: "Get up, Hicks. You ain't foolin' anyone.",
      power: 'Play to cause a wounded Extra to rise immediately, unshaken and unharmed. The Extra must have been wounded in the current "scene" (typically a combat or immediately thereafter).',
    },
    {
      id: 'swade-core-extra-effort',
      set: 'SWADE Core',
      name: 'Extra Effort',
      flavor: 'Impressive! Most impressive.',
      power: 'Play to add +1d6 to any trait roll. This roll may Ace.',
    },
    {
      id: 'swade-core-seize-the-day',
      set: 'SWADE Core',
      name: 'Seize the Day!',
      flavor: 'Out of my way!',
      power: 'The character acts as if he had drawn a Joker this combat round.',
    },
    {
      id: 'swade-core-villainous-verbosity',
      set: 'SWADE Core',
      name: 'Villainous Verbosity',
      flavor: 'Hah! You fools! Did you really think you could thwart such an ingenious plan?',
      power: 'Play to make an opposing Wild Card lose his next action by gloating or talking about his master plan.',
    },
    {
      id: 'swade-core-folk-hero',
      set: 'SWADE Core',
      name: 'Folk Hero',
      flavor: 'He robbed from the rich and gave to the poor...',
      power: 'Play after you save a group of people from dire circumstances. The community adopts you and your party as local heroes, and you can always find aid there.',
    },
    {
      id: 'swade-core-noble-sacrifice',
      set: 'SWADE Core',
      name: 'Noble Sacrifice',
      flavor: 'Gotta take one for the team...',
      power: 'Play when an adjacent ally suffers damage. You suffer the damage instead.',
    },
    {
      id: 'swade-core-mechanical-malfunction',
      set: 'SWADE Core',
      name: 'Mechanical Malfunction',
      flavor: 'SPROING!',
      power: 'A device malfunctions in some way: guns jam, bow strings break, etc. The device can be fixed by a Repair roll at -4 and 10 minutes work.',
    },
    {
      id: 'swade-core-ace',
      set: 'SWADE Core',
      name: 'Ace',
      flavor: 'Never tell me the odds.',
      power: 'Play instead of rolling to make a trait test with a single automatic raise.',
    },
    {
      id: 'swade-core-here-comes-the-cavalry',
      set: 'SWADE Core',
      name: 'Here Comes The Cavalry',
      flavor: 'I thought you guys would never get here.',
      power: 'Help arrives on the scene from some source determined by the GM.',
    },
    {
      id: 'swade-core-dressed-to-kill',
      set: 'SWADE Core',
      name: 'Dressed To Kill',
      flavor: 'Wow. You clean up nice, kid.',
      power: 'Your hero dresses up, is "on" for the night, or otherwise far more attractive or charismatic than usual. Add +4 to your Charisma for the duration of the current "scene."',
    },
    {
      id: 'swade-core-renown',
      set: 'SWADE Core',
      name: 'Renown',
      flavor: "You're the one who defeated the dragon of Innsburg?",
      power: 'Play after completing a good deed of some import. You gain a permanent +1 Charisma bonus toward those who have heard of you (typically a 50% chance).',
    },
    {
      id: 'swade-core-epiphany',
      set: 'SWADE Core',
      name: 'Epiphany',
      flavor: "Beginner's luck.",
      power: 'Something you never understood before suddenly "clicks." You gain a d6 in any skill you previously did not have for the remainder of this game session.',
    },
    {
      id: 'swade-core-parley',
      set: 'SWADE Core',
      name: 'Parley',
      flavor: 'I call on the ancient rite of parley!',
      power: 'All characters cease fighting and listen to the hero speak for at least 30 seconds. Others may only take defensive actions during this time. This has no effect on beasts and other creatures that cannot understand the speaker.',
    },
    {
      id: 'swade-core-lets-settle-this',
      set: 'SWADE Core',
      name: "Let's Settle This",
      flavor: 'You gonna skin that smokewagon or just stand there and bleed?',
      power: 'Play at the beginning of a combat round with no Jokers. No character can soak wounds until a Joker is drawn.',
    },
    {
      id: 'swade-core-payback',
      set: 'SWADE Core',
      name: 'Payback',
      flavor: 'This is for my father!',
      power: 'Play on an opposing Wild Card. Your attacks and damage against him are made at +2 for the duration of the scene.',
    },
    {
      id: 'swade-core-riled-up',
      set: 'SWADE Core',
      name: 'Riled Up',
      flavor: "That hurt. Now it's my turn.",
      power: 'Play after your hero sustains at least one wound. His attacks cause +2 damage for the remainder of the scene.',
    },
    {
      id: 'swade-core-unruly-bystanders',
      set: 'SWADE Core',
      name: 'Unruly Bystanders',
      flavor: 'The peasants have gotten angry.',
      power: 'Play automatically after combat breaks out in an area with bystanders. The bystanders are all armed and fight in the combat, but against all sides.',
    },
    {
      id: 'swade-core-hidden-xenos',
      set: 'SWADE Core',
      name: 'Hidden Xenos',
      flavor: 'Uh, this is not what we thought it was.',
      power: 'Declare this at the start of combat. Someone involved in the combat, or watching from the shadows is a Xenos with its own agenda.',
    },
    {
      id: 'swade-core-villainous-escape',
      set: 'SWADE Core',
      name: 'Villainous Escape',
      flavor: 'No he is getting away.',
      power: 'Play automatically when an enemy is about to die, something unexpected happens and the villain gets away.',
    },
    {
      id: 'swade-core-heroic-escape',
      set: 'SWADE Core',
      name: 'Heroic Escape',
      flavor: 'I cannot believe we got away.',
      power: 'Use this card to instantly escape from all combat or danger. Your PC manages to just make it out of any situation alive and gets far enough away to be safe, for now.',
    },
    {
      id: 'swade-core-pistols-at-dawn',
      set: 'SWADE Core',
      name: 'Pistols, At Dawn',
      flavor: 'We are settling this today, just you and me.',
      power: 'Both you and the target engage in a duel, using the duel rules.',
    },
    {
      id: 'swade-core-one-punch',
      set: 'SWADE Core',
      name: 'One Punch',
      flavor: 'One Punch! One Punch!',
      power: 'Play against an unruly NPC (not openly attacking enemy). You knock them out, cruelly and efficiently.',
    },
    {
      id: 'swade-core-murphys-warp',
      set: 'SWADE Core',
      name: "Murphy's Warp",
      flavor: 'I think something noticed us.',
      power: 'Play automatically when someone uses Psyker powers (not Navigator) or you travel in the warp. Something has taken notice.',
    },
    {
      id: 'swade-core-wanted',
      set: 'SWADE Core',
      name: 'Wanted',
      flavor: 'Oh no, they found me.',
      power: 'Announce this at the start of the game. Someone related directly to your character (Wanted, Enemy, Duty) has found you and wants something. Gain an extra benny.',
    },
  ];

  const CARD_BY_ID = new Map(ADVENTURE_DECK_CARDS.map((card) => [card.id, card]));

  function getSets() {
    const sets = [];
    const seen = new Set();
    for (const card of ADVENTURE_DECK_CARDS) {
      if (!seen.has(card.set)) {
        seen.add(card.set);
        sets.push(card.set);
      }
    }
    return sets;
  }

  function shuffleIds(ids) {
    const out = ids.slice();
    for (let i = out.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
  }

  function getCardById(id) {
    return CARD_BY_ID.get(String(id || '')) || null;
  }

  function getIdsForSets(selectedSets) {
    const allowed = new Set(Array.isArray(selectedSets) && selectedSets.length ? selectedSets : getSets());
    return ADVENTURE_DECK_CARDS.filter((card) => allowed.has(card.set)).map((card) => card.id);
  }

  function normalizeState(raw) {
    const allSets = getSets();
    const source = raw && typeof raw === 'object' ? raw : {};
    const validSets = Array.isArray(source.selectedSets)
      ? source.selectedSets.filter((set) => allSets.includes(set))
      : [];
    const selectedSets = validSets.length ? Array.from(new Set(validSets)) : allSets.slice();
    const cardsPerPlayer = Math.max(1, Math.min(10, Math.trunc(Number(source.cardsPerPlayer) || 1)));
    const players = Array.isArray(source.players)
      ? source.players
        .filter((p) => p && typeof p === 'object' && String(p.name || '').trim())
        .map((p) => ({
          id: String(p.id || (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`)),
          name: String(p.name).trim().slice(0, 64),
          documentPath: String(p.documentPath || '').trim(),
          cards: Array.isArray(p.cards) ? p.cards.map((id) => String(id)).filter((id) => CARD_BY_ID.has(id)) : [],
        }))
      : [];
    const discard = Array.isArray(source.discard)
      ? source.discard
        .filter((entry) => entry && typeof entry === 'object' && String(entry.name || '').trim())
        .map((entry) => ({
          cardId: String(entry.cardId || ''),
          set: String(entry.set || ''),
          name: String(entry.name || '').trim(),
          flavor: String(entry.flavor || ''),
          power: String(entry.power || ''),
          playerName: String(entry.playerName || 'Unknown'),
          discardedAt: Number(entry.discardedAt) || Date.now(),
        }))
      : [];
    const deck = Array.isArray(source.deck)
      ? source.deck.map((id) => String(id)).filter((id) => CARD_BY_ID.has(id))
      : shuffleIds(getIdsForSets(selectedSets));
    return { selectedSets, cardsPerPlayer, deck, players, discard };
  }

  function formatDiscardTime(ts) {
    const num = Number(ts);
    if (!Number.isFinite(num) || num <= 0) return '';
    try {
      return new Date(num).toLocaleString(undefined, {
        month: 'short',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
      });
    } catch {
      return '';
    }
  }

  const CUSTOM_CARDS_STORAGE_KEY = 'gm-adventure-cards-v1';
  const DEFAULT_CARDS = ADVENTURE_DECK_CARDS.map((card) => ({ ...card }));

  function slugifyCardId(set, name) {
    const base = `${set || 'custom'}-${name || 'card'}`
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '');
    return base || `custom-${Date.now()}`;
  }

  function sanitizeCard(raw, fallbackIndex = 0) {
    if (!raw || typeof raw !== 'object') return null;
    const name = String(raw.name || '').trim();
    const set = String(raw.set || 'Custom').trim() || 'Custom';
    if (!name) return null;
    const id = String(raw.id || '').trim() || `${slugifyCardId(set, name)}-${fallbackIndex}`;
    return {
      id,
      set,
      name,
      flavor: String(raw.flavor || '').trim(),
      power: String(raw.power || '').trim(),
    };
  }

  function replaceCards(nextCards) {
    const sanitized = (Array.isArray(nextCards) ? nextCards : [])
      .map((card, i) => sanitizeCard(card, i))
      .filter(Boolean);
    const seenIds = new Set();
    const unique = sanitized.map((card, i) => {
      let id = card.id;
      if (seenIds.has(id)) id = `${card.id}-${i + 1}`;
      seenIds.add(id);
      return { ...card, id };
    });
    ADVENTURE_DECK_CARDS.length = 0;
    ADVENTURE_DECK_CARDS.push(...unique);
    CARD_BY_ID.clear();
    unique.forEach((card) => CARD_BY_ID.set(card.id, card));
    window.AdventureDeckCatalog.cards = ADVENTURE_DECK_CARDS;
    return unique;
  }

  async function loadCatalog(gmData) {
    let loaded = null;
    if (gmData && typeof gmData.readFile === 'function') {
      try {
        const text = await gmData.readFile('adventure-cards.json');
        if (text) {
          const parsed = JSON.parse(text);
          const list = Array.isArray(parsed) ? parsed : (Array.isArray(parsed?.cards) ? parsed.cards : null);
          if (list && list.length) loaded = list;
        }
      } catch {}
    }
    if (!loaded) {
      try {
        const raw = localStorage.getItem(CUSTOM_CARDS_STORAGE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          const list = Array.isArray(parsed) ? parsed : (Array.isArray(parsed?.cards) ? parsed.cards : null);
          if (list && list.length) loaded = list;
        }
      } catch {}
    }
    if (loaded) replaceCards(loaded);
    return ADVENTURE_DECK_CARDS;
  }

  async function saveCatalog(gmData, nextCards) {
    const saved = replaceCards(nextCards);
    const payload = JSON.stringify({ version: 1, cards: saved }, null, 2) + '\n';
    try { localStorage.setItem(CUSTOM_CARDS_STORAGE_KEY, payload); } catch {}
    let savedToFolder = false;
    if (gmData && typeof gmData.writeFile === 'function' && !gmData.getStatus?.().readOnly) {
      try {
        await gmData.writeFile('adventure-cards.json', payload);
        savedToFolder = true;
      } catch {}
    }
    return { cards: saved, savedToFolder };
  }

  function openManager({ gmData = null, onSave = null } = {}) {
    document.getElementById('adventureCardManagerDialog')?.remove();
    const draft = ADVENTURE_DECK_CARDS.map((card) => ({ ...card }));
    let selectedIndex = draft.length ? 0 : -1;
    let searchQuery = '';
    let filterSet = '__all__';

    const dialog = document.createElement('dialog');
    dialog.id = 'adventureCardManagerDialog';
    dialog.className = 'adv-manager-dialog';

    const header = document.createElement('div');
    header.className = 'adv-manager-header';
    const titleWrap = document.createElement('div');
    const title = document.createElement('h2');
    title.textContent = 'Adventure Card Manager';
    const subtitle = document.createElement('div');
    subtitle.className = 'adv-manager-subtitle';
    subtitle.textContent = 'Add, edit, or organize cards across sets. Saved to data/adventure-cards.json (with browser backup).';
    titleWrap.append(title, subtitle);
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'adv-manager-close';
    closeBtn.textContent = '×';
    closeBtn.setAttribute('aria-label', 'Close card manager');
    closeBtn.addEventListener('click', () => dialog.close());
    header.append(titleWrap, closeBtn);

    const toolbar = document.createElement('div');
    toolbar.className = 'adv-manager-toolbar';
    const searchInput = document.createElement('input');
    searchInput.type = 'search';
    searchInput.placeholder = 'Search cards…';
    searchInput.setAttribute('aria-label', 'Search adventure cards');
    const setSelect = document.createElement('select');
    setSelect.setAttribute('aria-label', 'Filter by set');
    const addBtn = document.createElement('button');
    addBtn.type = 'button';
    addBtn.className = 'button button-primary';
    addBtn.textContent = '＋ Add card';
    toolbar.append(searchInput, setSelect, addBtn);

    const body = document.createElement('div');
    body.className = 'adv-manager-body';
    const listPane = document.createElement('div');
    listPane.className = 'adv-manager-list';
    const editorPane = document.createElement('div');
    editorPane.className = 'adv-manager-editor';
    body.append(listPane, editorPane);

    const datalist = document.createElement('datalist');
    datalist.id = 'advManagerSetsDatalist';

    const footer = document.createElement('div');
    footer.className = 'adv-manager-footer';
    const footerLeft = document.createElement('div');
    footerLeft.className = 'adv-manager-footer-group';
    const exportBtn = document.createElement('button');
    exportBtn.type = 'button';
    exportBtn.className = 'button button-secondary';
    exportBtn.textContent = 'Export JSON';
    const importBtn = document.createElement('button');
    importBtn.type = 'button';
    importBtn.className = 'button button-secondary';
    importBtn.textContent = 'Import JSON';
    const importInput = document.createElement('input');
    importInput.type = 'file';
    importInput.accept = '.json,application/json';
    importInput.hidden = true;
    const resetBtn = document.createElement('button');
    resetBtn.type = 'button';
    resetBtn.className = 'text-button';
    resetBtn.textContent = 'Reset to defaults';
    footerLeft.append(exportBtn, importBtn, importInput, resetBtn);

    const footerRight = document.createElement('div');
    footerRight.className = 'adv-manager-footer-group';
    const statusEl = document.createElement('span');
    statusEl.className = 'adv-manager-status';
    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'button button-secondary';
    cancelBtn.textContent = 'Close';
    const saveBtn = document.createElement('button');
    saveBtn.type = 'button';
    saveBtn.className = 'button button-primary';
    saveBtn.textContent = 'Save cards';
    footerRight.append(statusEl, cancelBtn, saveBtn);
    footer.append(footerLeft, footerRight);

    dialog.append(header, toolbar, body, datalist, footer);
    document.body.appendChild(dialog);

    const getDraftSets = () => {
      const sets = [];
      const seen = new Set();
      draft.forEach((c) => {
        const s = String(c.set || '').trim();
        if (s && !seen.has(s)) { seen.add(s); sets.push(s); }
      });
      return sets;
    };

    const syncSetOptions = () => {
      const sets = getDraftSets();
      const prev = filterSet;
      setSelect.replaceChildren(new Option('All sets', '__all__'));
      sets.forEach((s) => setSelect.appendChild(new Option(s, s)));
      filterSet = sets.includes(prev) ? prev : '__all__';
      setSelect.value = filterSet;

      datalist.replaceChildren();
      sets.forEach((s) => {
        const opt = document.createElement('option');
        opt.value = s;
        datalist.appendChild(opt);
      });
    };

    const renderList = () => {
      listPane.replaceChildren();
      const q = searchQuery.trim().toLowerCase();
      draft.forEach((card, idx) => {
        if (filterSet !== '__all__' && card.set !== filterSet) return;
        if (q && !`${card.name} ${card.set} ${card.flavor} ${card.power}`.toLowerCase().includes(q)) return;
        const row = document.createElement('button');
        row.type = 'button';
        row.className = `adv-manager-row${idx === selectedIndex ? ' is-selected' : ''}`;
        const nameSpan = document.createElement('span');
        nameSpan.className = 'adv-manager-row-name';
        nameSpan.textContent = card.name || 'Untitled Card';
        const setSpan = document.createElement('span');
        setSpan.className = 'adv-manager-row-set';
        setSpan.textContent = card.set || 'Custom';
        row.append(nameSpan, setSpan);
        row.addEventListener('click', () => {
          selectedIndex = idx;
          renderList();
          renderEditor();
        });
        listPane.appendChild(row);
      });
      if (!listPane.childElementCount) {
        const empty = document.createElement('div');
        empty.className = 'adventure-empty';
        empty.textContent = 'No matching cards.';
        listPane.appendChild(empty);
      }
    };

    const renderEditor = () => {
      editorPane.replaceChildren();
      const card = draft[selectedIndex];
      if (!card) {
        const empty = document.createElement('div');
        empty.className = 'adventure-empty';
        empty.textContent = 'Select a card to edit, or click + Add card.';
        editorPane.appendChild(empty);
        return;
      }

      const nameLabel = document.createElement('label');
      nameLabel.className = 'adv-manager-field';
      nameLabel.innerHTML = '<span>TITLE</span>';
      const nameInput = document.createElement('input');
      nameInput.type = 'text';
      nameInput.value = card.name;
      nameInput.placeholder = 'Card title';
      nameLabel.appendChild(nameInput);

      const setLabel = document.createElement('label');
      setLabel.className = 'adv-manager-field';
      setLabel.innerHTML = '<span>SET</span>';
      const setInput = document.createElement('input');
      setInput.type = 'text';
      setInput.setAttribute('list', 'advManagerSetsDatalist');
      setInput.value = card.set;
      setInput.placeholder = 'SWADE Core, Deadlands, Custom…';
      setLabel.appendChild(setInput);

      const flavorLabel = document.createElement('label');
      flavorLabel.className = 'adv-manager-field';
      flavorLabel.innerHTML = '<span>FLAVOR TEXT</span>';
      const flavorInput = document.createElement('textarea');
      flavorInput.rows = 2;
      flavorInput.value = card.flavor;
      flavorInput.placeholder = 'Optional italic quote or flavor text';
      flavorLabel.appendChild(flavorInput);

      const powerLabel = document.createElement('label');
      powerLabel.className = 'adv-manager-field';
      powerLabel.innerHTML = '<span>POWER DESCRIPTION</span>';
      const powerInput = document.createElement('textarea');
      powerInput.rows = 5;
      powerInput.value = card.power;
      powerInput.placeholder = 'Describe the card effect';
      powerLabel.appendChild(powerInput);

      const deleteBtn = document.createElement('button');
      deleteBtn.type = 'button';
      deleteBtn.className = 'button button-secondary adv-manager-delete';
      deleteBtn.textContent = 'Delete card';

      nameInput.addEventListener('input', () => { card.name = nameInput.value; renderList(); });
      setInput.addEventListener('input', () => { card.set = setInput.value; syncSetOptions(); renderList(); });
      flavorInput.addEventListener('input', () => { card.flavor = flavorInput.value; });
      powerInput.addEventListener('input', () => { card.power = powerInput.value; });
      deleteBtn.addEventListener('click', () => {
        if (!confirm(`Delete "${card.name || 'this card'}"?`)) return;
        draft.splice(selectedIndex, 1);
        selectedIndex = Math.min(selectedIndex, draft.length - 1);
        syncSetOptions();
        renderList();
        renderEditor();
      });

      editorPane.append(nameLabel, setLabel, flavorLabel, powerLabel, deleteBtn);
    };

    searchInput.addEventListener('input', () => { searchQuery = searchInput.value; renderList(); });
    setSelect.addEventListener('change', () => { filterSet = setSelect.value; renderList(); });
    addBtn.addEventListener('click', () => {
      const targetSet = filterSet !== '__all__' ? filterSet : (getDraftSets()[0] || 'SWADE Core');
      const id = `custom-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      draft.unshift({ id, set: targetSet, name: 'New Card', flavor: '', power: '' });
      selectedIndex = 0;
      syncSetOptions();
      renderList();
      renderEditor();
    });
    exportBtn.addEventListener('click', () => {
      const blob = new Blob([JSON.stringify({ version: 1, cards: draft }, null, 2) + '\n'], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'adventure-cards.json';
      a.click();
      URL.revokeObjectURL(url);
    });
    importBtn.addEventListener('click', () => importInput.click());
    importInput.addEventListener('change', async () => {
      const file = importInput.files?.[0];
      if (!file) return;
      try {
        const parsed = JSON.parse(await file.text());
        const list = Array.isArray(parsed) ? parsed : (Array.isArray(parsed?.cards) ? parsed.cards : null);
        if (!list) throw new Error('Expected a JSON array of cards or { "cards": [...] }.');
        const imported = list.map((c, i) => sanitizeCard(c, i)).filter(Boolean);
        draft.length = 0;
        draft.push(...imported);
        selectedIndex = draft.length ? 0 : -1;
        syncSetOptions();
        renderList();
        renderEditor();
        statusEl.textContent = `Imported ${imported.length} cards (click Save cards to persist).`;
      } catch (err) {
        statusEl.textContent = `Import failed: ${err?.message || err}`;
      } finally {
        importInput.value = '';
      }
    });
    resetBtn.addEventListener('click', () => {
      if (!confirm('Reset the card catalog back to the 45 default SWADE Core cards?')) return;
      draft.length = 0;
      DEFAULT_CARDS.forEach((c) => draft.push({ ...c }));
      selectedIndex = draft.length ? 0 : -1;
      syncSetOptions();
      renderList();
      renderEditor();
      statusEl.textContent = 'Defaults loaded (click Save cards to persist).';
    });
    cancelBtn.addEventListener('click', () => dialog.close());
    saveBtn.addEventListener('click', async () => {
      saveBtn.disabled = true;
      try {
        const result = await saveCatalog(gmData, draft);
        statusEl.textContent = result.savedToFolder
          ? `Saved ${result.cards.length} cards to adventure-cards.json.`
          : `Saved ${result.cards.length} cards to browser storage.`;
        if (typeof onSave === 'function') onSave(result.cards);
      } catch (err) {
        statusEl.textContent = `Could not save: ${err?.message || err}`;
      } finally {
        saveBtn.disabled = false;
      }
    });
    dialog.addEventListener('close', () => dialog.remove());

    syncSetOptions();
    renderList();
    renderEditor();
    dialog.showModal();
  }

  window.AdventureDeckCatalog = {
    cards: ADVENTURE_DECK_CARDS,
    getSets,
    getCardById,
    getIdsForSets,
    shuffleIds,
    normalizeState,
    formatDiscardTime,
    loadCatalog,
    saveCatalog,
    replaceCards,
    openManager,
  };
})();
