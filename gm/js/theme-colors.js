(function () {
  const STORAGE_KEY = 'gm-theme-colors-v1';
  const DARK_DEFAULTS = {
    accent: '#7cc4ff',
    gmHighlight: '#ffd36a',
    searchHighlight: '#ffd666',
  };
  const LIGHT_DEFAULTS = {
    accent: '#2563eb',
    gmHighlight: '#b45309',
    searchHighlight: '#fde68a',
  };

  function normalizeHex(value) {
    const raw = String(value || '').trim();
    return /^#[0-9a-f]{6}$/i.test(raw) ? raw.toLowerCase() : '';
  }

  function normalize(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    return {
      accent: normalizeHex(src.accent),
      gmHighlight: normalizeHex(src.gmHighlight),
      searchHighlight: normalizeHex(src.searchHighlight),
    };
  }

  function load() {
    try {
      return normalize(JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null'));
    } catch {
      return normalize(null);
    }
  }

  function getDefaults(theme = document.documentElement.dataset.theme) {
    return theme === 'light' ? LIGHT_DEFAULTS : DARK_DEFAULTS;
  }

  function applyToDocument(colors, doc = document) {
    const root = doc?.documentElement;
    if (!root) return;
    const norm = normalize(colors);
    const isLight = root.dataset.theme === 'light';
    const style = root.style;

    if (norm.accent) {
      style.setProperty('--accent-solid', norm.accent);
      style.setProperty('--accent', `color-mix(in srgb, ${norm.accent} ${isLight ? 16 : 18}%, transparent)`);
      style.setProperty('--accent-strong', `color-mix(in srgb, ${norm.accent} ${isLight ? 34 : 45}%, transparent)`);
    } else {
      style.removeProperty('--accent-solid');
      style.removeProperty('--accent');
      style.removeProperty('--accent-strong');
    }

    if (norm.gmHighlight) {
      style.setProperty('--gm-highlight', norm.gmHighlight);
      style.setProperty('--warning', norm.gmHighlight);
    } else {
      style.removeProperty('--gm-highlight');
      style.removeProperty('--warning');
    }

    if (norm.searchHighlight) {
      style.setProperty(
        '--search-highlight-bg',
        isLight
          ? `color-mix(in srgb, ${norm.searchHighlight} 55%, #ffffff)`
          : `color-mix(in srgb, ${norm.searchHighlight} 26%, transparent)`
      );
      style.setProperty(
        '--search-highlight-border',
        `color-mix(in srgb, ${norm.searchHighlight} 28%, transparent)`
      );
    } else {
      style.removeProperty('--search-highlight-bg');
      style.removeProperty('--search-highlight-border');
    }
  }

  function readVar(name, fallback) {
    try {
      const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
      return value || fallback;
    } catch {
      return fallback;
    }
  }

  window.GMThemeColors = {
    STORAGE_KEY,
    DARK_DEFAULTS,
    LIGHT_DEFAULTS,
    normalizeHex,
    normalize,
    load,
    getDefaults,
    applyToDocument,
    readVar,
  };

  applyToDocument(load());
})();
