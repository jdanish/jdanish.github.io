(function () {
  const STORAGE_KEY = 'wildcard-dice-mod-pills-v1';
  const DEFAULT_PILLS = [
    { label: 'MAP −4', delta: -4, color: '#f87171', tooltip: 'Multi-Action Penalty: 3 actions (−4)' },
    { label: 'MAP −2', delta: -2, color: '#fb923c', tooltip: 'Multi-Action Penalty: 2 actions (−2)' },
    { label: 'Cover −2', delta: -2, color: '#94a3b8', tooltip: 'Light / Minor Cover or Dim lighting (−2)' },
    { label: 'Cover −4', delta: -4, color: '#64748b', tooltip: 'Medium / Major Cover or Darkness (−4)' },
    { label: 'Wild +2', delta: 2, color: '#34d399', tooltip: 'Wild Attack / The Drop (+2)' },
    { label: 'Wound −1', delta: -1, color: '#ef4444', tooltip: 'Wound penalty (−1 per Wound)' },
    { label: 'Fatigue −1', delta: -1, color: '#f59e0b', tooltip: 'Fatigue penalty (−1 per level)' },
    { label: '+1', delta: 1, color: '#34d399', tooltip: 'Minor bonus (+1)' },
    { label: '−1', delta: -1, color: '#94a3b8', tooltip: 'Minor penalty (−1)' },
  ];

  const DEFAULT_TOOLTIP_BY_LABEL = new Map(
    DEFAULT_PILLS.map((pill) => [pill.label.toLowerCase(), pill.tooltip])
  );

  function normalizeColor(color, fallback = '#94a3b8') {
    const raw = String(color || '').trim();
    return /^#[0-9a-f]{6}$/i.test(raw) ? raw : fallback;
  }

  function defaultTooltip(pill) {
    const label = String(pill?.label || '').trim();
    const known = label ? DEFAULT_TOOLTIP_BY_LABEL.get(label.toLowerCase()) : '';
    if (known) return known;
    const num = Number(pill?.delta);
    const delta = Number.isFinite(num) ? Math.max(-99, Math.min(99, Math.trunc(num))) : 0;
    const signed = delta > 0 ? `+${delta}` : String(delta);
    return label ? `Add ${signed} (${label})` : `Add ${signed}`;
  }

  function normalizePills(raw) {
    if (!Array.isArray(raw)) {
      return DEFAULT_PILLS.map((item) => ({ ...item }));
    }
    const out = [];
    raw.forEach((item) => {
      const label = String(item?.label || '').trim().slice(0, 40);
      if (!label) return;
      const num = Number(item?.delta);
      const delta = Number.isFinite(num) ? Math.max(-99, Math.min(99, Math.trunc(num))) : 0;
      const color = normalizeColor(item?.color, delta > 0 ? '#34d399' : '#94a3b8');
      const hasTooltipProp = Object.prototype.hasOwnProperty.call(item || {}, 'tooltip');
      const rawTooltip = String(item?.tooltip ?? '').trim().slice(0, 120);
      const tooltip = rawTooltip || (!hasTooltipProp ? defaultTooltip({ label, delta }) : '');
      out.push({ label, delta, color, tooltip });
    });
    return out;
  }

  function loadPills() {
    try {
      const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
      return normalizePills(parsed);
    } catch {
      return normalizePills(null);
    }
  }

  window.DiceModPills = {
    STORAGE_KEY,
    DEFAULT_PILLS,
    normalizeColor,
    defaultTooltip,
    normalizePills,
    loadPills,
  };
})();
