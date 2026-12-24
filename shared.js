'use strict';

// Shared by the popup, the content script, and the service worker.
// Attaches a single namespace to whatever global this file is evaluated in.
(function (root) {
  const PALETTE = [
    '#FF0000', '#00FF00', '#0000FF', '#FFFF00',
    '#FF00FF', '#00FFFF', '#800080', '#FFA500'
  ];

  const SCHEMES = {
    sepia:        { label: 'Sepia',         color: '#F4ECD8', opacity: 0.55, text: '#3B2F1E', blend: 'multiply' },
    dim:          { label: 'Dim',           color: '#1A1A1A', opacity: 0.45, text: '#E8E8E8', blend: 'normal' },
    solarized:    { label: 'Solarized',     color: '#FDF6E3', opacity: 0.50, text: '#586E75', blend: 'multiply' },
    nord:         { label: 'Nord',          color: '#2E3440', opacity: 0.45, text: '#ECEFF4', blend: 'normal' },
    mint:         { label: 'Mint',          color: '#E0F2E9', opacity: 0.50, text: '#1B3A2B', blend: 'multiply' },
    rose:         { label: 'Rose',          color: '#F7E4E4', opacity: 0.50, text: '#3A1B1B', blend: 'multiply' },
    highContrast: { label: 'High contrast', color: '#FFFFFF', opacity: 0.90, text: '#000000', blend: 'multiply' }
  };

  const GROUP_COLORS = {
    grey: '#5F6368', blue: '#1A73E8', red: '#D93025', yellow: '#F9AB00',
    green: '#1E8E3E', pink: '#FF8BCB', purple: '#A142F4', cyan: '#007B83',
    orange: '#FA903E'
  };

  const DEFAULTS = {
    mode: 'comfort',
    technique: 'overlay',
    scheme: 'sepia',
    color: '#F4ECD8',
    opacity: 0.55,
    textSpacing: false,
    reducedMotion: false,
    contrastGuard: true,
    tabStripSignal: false,
    autoApply: true
  };

  const MIN_CONTRAST = 4.5;

  function clamp(n, lo, hi) {
    return Math.min(hi, Math.max(lo, n));
  }

  function hexToRgb(hex) {
    if (typeof hex !== 'string') return { r: 0, g: 0, b: 0 };
    let h = hex.trim().replace(/^#/, '');
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    if (h.length !== 6 || /[^0-9a-f]/i.test(h)) return { r: 0, g: 0, b: 0 };
    const n = parseInt(h, 16);
    return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
  }

  function rgbToHex(r, g, b) {
    const to = (v) => clamp(Math.round(v), 0, 255).toString(16).padStart(2, '0');
    return '#' + to(r) + to(g) + to(b);
  }

  function toRgba(hex, alpha) {
    const { r, g, b } = hexToRgb(hex);
    return 'rgba(' + r + ', ' + g + ', ' + b + ', ' + clamp(alpha, 0, 1) + ')';
  }

  function srgbToLinear(channel) {
    const s = channel / 255;
    return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  }

  function relativeLuminance(hex) {
    const { r, g, b } = hexToRgb(hex);
    return 0.2126 * srgbToLinear(r)
         + 0.7152 * srgbToLinear(g)
         + 0.0722 * srgbToLinear(b);
  }

  function contrastRatio(a, b) {
    const la = relativeLuminance(a);
    const lb = relativeLuminance(b);
    const hi = Math.max(la, lb);
    const lo = Math.min(la, lb);
    return (hi + 0.05) / (lo + 0.05);
  }

  function contrastText(hex) {
    return contrastRatio(hex, '#000000') >= contrastRatio(hex, '#FFFFFF')
      ? '#000000'
      : '#FFFFFF';
  }

  function blend(fgHex, alpha, bgHex) {
    const f = hexToRgb(fgHex);
    const b = hexToRgb(bgHex);
    const a = clamp(alpha, 0, 1);
    return rgbToHex(
      f.r * a + b.r * (1 - a),
      f.g * a + b.g * (1 - a),
      f.b * a + b.b * (1 - a)
    );
  }

  // `multiply` tints the page without washing dark text toward mid-grey the way
  // an `normal`-blended layer does. Multiply is componentwise for both the
  // source-over pre-mix and the blend itself: (a*B)*C == a*(B*C).
  function multiplyBlend(fgHex, alpha, bgHex) {
    const f = hexToRgb(fgHex);
    const b = hexToRgb(bgHex);
    const a = clamp(alpha, 0, 1);
    const channel = (x, y) => (x / 255) * (y / 255) * 255;
    return rgbToHex(
      a * channel(f.r, b.r) + (1 - a) * b.r,
      a * channel(f.g, b.g) + (1 - a) * b.g,
      a * channel(f.b, b.b) + (1 - a) * b.b
    );
  }

  function composite(fgHex, alpha, bgHex, blendMode) {
    return blendMode === 'multiply'
      ? multiplyBlend(fgHex, alpha, bgHex)
      : blend(fgHex, alpha, bgHex);
  }

  // A translucent overlay tints text and background alike, so both ends of the
  // contrast ratio move. Reduce alpha until the pair clears MIN_CONTRAST.
  // `blendMode` defaults to 'normal', which is the worst case: it drags dark
  // text toward the tint. Multiply preserves more contrast.
  function effectiveContrast(tint, alpha, textHex, bgHex, blendMode) {
    const mode = blendMode || 'normal';
    const bg = composite(tint, alpha, bgHex, mode);
    const fg = composite(tint, alpha, textHex, mode);
    return contrastRatio(fg, bg);
  }

  function findSafeAlpha(tint, textHex, bgHex, desired, min, blendMode) {
    const floor = typeof min === 'number' ? min : 0.15;
    const start = clamp(desired, floor, 1);
    const floorIndex = Math.round(floor * 100);

    // Honour exactly what was asked for whenever it already clears the minimum.
    const startRatio = effectiveContrast(tint, start, textHex, bgHex, blendMode);
    if (startRatio >= MIN_CONTRAST) {
      return { alpha: start, contrast: startRatio, adjusted: false, meetsMinimum: true };
    }

    // Otherwise step down on a grid anchored to the floor, not to the requested
    // value: an off-grid request such as 43% must not come back as 38%, and a
    // result that was only reached by stepping *below* the request is the one
    // case where `adjusted` is honestly true.
    const startIndex = floorIndex + Math.floor((Math.round(start * 100) - floorIndex) / 5) * 5;
    for (let i = startIndex; i >= floorIndex; i -= 5) {
      const alpha = i / 100;
      const ratio = effectiveContrast(tint, alpha, textHex, bgHex, blendMode);
      if (ratio >= MIN_CONTRAST) {
        return { alpha, contrast: ratio, adjusted: alpha < start, meetsMinimum: true };
      }
    }
    // Nothing at or above the floor clears the minimum; the page is unreadable
    // whatever we do. Report it so callers do not present this as success.
    const ratio = effectiveContrast(tint, floor, textHex, bgHex, blendMode);
    return { alpha: floor, contrast: ratio, adjusted: floor < start, meetsMinimum: ratio >= MIN_CONTRAST };
  }

  function cssColorToHex(css) {
    if (!css || typeof css !== 'string') return '#FFFFFF';
    const value = css.trim();
    if (value[0] === '#') {
      return value.length === 4
        ? '#' + value[1] + value[1] + value[2] + value[2] + value[3] + value[3]
        : value.slice(0, 7);
    }
    const m = value.match(/rgba?\(([^)]+)\)/i);
    if (!m) return '#FFFFFF';
    const parts = m[1].split(',').map((s) => parseFloat(s));
    if (parts.length >= 4 && parts[3] === 0) return '#FFFFFF';
    return rgbToHex(parts[0] || 0, parts[1] || 0, parts[2] || 0);
  }

  function globToRegex(glob) {
    const escaped = glob.replace(/[.+^${}()|[\]\\]/g, '\\$&');
    const body = escaped.replace(/\*/g, '.*').replace(/\?/g, '.');
    return new RegExp('^' + body + '$', 'i');
  }

  // Extract the hostname without relying on the URL constructor, which is not
  // guaranteed to be present in every context this file is evaluated in.
  function hostFromUrl(url) {
    const match = /^[a-z][a-z0-9+.-]*:\/\/([^/?#]+)/i.exec(url);
    if (!match) return '';
    return match[1].replace(/^[^@]*@/, '').replace(/:\d+$/, '').toLowerCase();
  }

  function matchPattern(pattern, matchType, url) {
    if (!pattern || !url) return false;
    const type = matchType || 'glob';
    if (type === 'regex') {
      try { return new RegExp(pattern, 'i').test(url); }
      catch (e) { return false; }
    }
    if (type === 'domain') {
      const host = hostFromUrl(url);
      if (!host) return false;
      const p = pattern.replace(/^\*\./, '').replace(/^\./, '').toLowerCase();
      return host === p || host.endsWith('.' + p);
    }
    try { return globToRegex(pattern).test(url); }
    catch (e) { return false; }
  }

  function detectMatchType(pattern) {
    if (!pattern) return 'glob';
    if (pattern.startsWith('re:')) return 'regex';
    if (/[()\[\]|+\\^$]/.test(pattern) || pattern.startsWith('^')) return 'regex';
    if (!pattern.includes('/') && !pattern.includes('*') && !pattern.includes('?')) {
      return 'domain';
    }
    return 'glob';
  }

  function normalizePattern(pattern, matchType) {
    if (matchType === 'regex' && pattern.startsWith('re:')) {
      return pattern.slice(3);
    }
    return pattern;
  }

  function specificity(matchType) {
    if (matchType === 'domain') return 3;
    if (matchType === 'glob') return 2;
    return 1;
  }

  // A bare pattern such as `*.gov` or `*bank*` is about the host, not the whole
  // URL: anchoring it against the URL would silently never match. Patterns that
  // carry a scheme or a path stay full-URL matches.
  function isHostPattern(pattern) {
    return !/:\/\//.test(pattern) && pattern.indexOf('/') === -1;
  }

  function isExcluded(exclusions, url) {
    if (!Array.isArray(exclusions) || !url) return false;
    const host = hostFromUrl(url);
    return exclusions.some((raw) => {
      const pattern = typeof raw === 'string' ? raw : raw && raw.pattern;
      if (!pattern) return false;
      if (isHostPattern(pattern)) {
        try { return globToRegex(pattern).test(host); }
        catch (e) { return false; }
      }
      const type = detectMatchType(pattern);
      return matchPattern(normalizePattern(pattern, type), type, url);
    });
  }

  function pickRule(rules, url) {
    if (!Array.isArray(rules) || !url) return null;
    const candidates = rules
      .map((rule, index) => ({ rule, index }))
      .filter(({ rule }) => {
        if (!rule || rule.enabled === false) return false;
        const type = rule.matchType || detectMatchType(rule.pattern);
        return matchPattern(normalizePattern(rule.pattern, type), type, url);
      });
    if (candidates.length === 0) return null;
    candidates.sort((a, b) => {
      const pa = Number(a.rule.priority) || 0;
      const pb = Number(b.rule.priority) || 0;
      if (pa !== pb) return pb - pa;
      const sa = specificity(a.rule.matchType || detectMatchType(a.rule.pattern));
      const sb = specificity(b.rule.matchType || detectMatchType(b.rule.pattern));
      if (sa !== sb) return sb - sa;
      return a.index - b.index;
    });
    return candidates[0].rule;
  }

  function isRestricted(url) {
    if (!url) return false;
    return /^(chrome|chrome-extension|edge|about|view-source|devtools|brave):/i.test(url)
        || /^https:\/\/(chromewebstore\.google\.com|chrome\.google\.com\/webstore)\//i.test(url);
  }

  function nearestGroupColor(hex) {
    const target = hexToRgb(hex);
    let best = 'grey';
    let bestDistance = Infinity;
    Object.keys(GROUP_COLORS).forEach((name) => {
      const c = hexToRgb(GROUP_COLORS[name]);
      const d = Math.pow(c.r - target.r, 2)
              + Math.pow(c.g - target.g, 2)
              + Math.pow(c.b - target.b, 2);
      if (d < bestDistance) { bestDistance = d; best = name; }
    });
    return best;
  }

  // Merge a rule over global settings into a concrete render instruction.
  function styleFrom(rule, settings) {
    const s = Object.assign({}, DEFAULTS, settings || {});
    const r = rule || {};
    const technique = r.technique || s.technique;
    const schemeName = r.scheme || s.scheme;
    const scheme = SCHEMES[schemeName] || SCHEMES.sepia;

    const color = r.color || (technique === 'background' ? s.color : scheme.color);
    const opacity = Number.isFinite(r.opacity) ? r.opacity
                  : Number.isFinite(s.opacity) ? s.opacity
                  : scheme.opacity;

    return {
      action: 'apply',
      technique,
      color,
      opacity: technique === 'background' ? 1 : clamp(opacity, 0.05, 1),
      text: technique === 'background' ? contrastText(color) : scheme.text,
      blend: technique === 'background' ? 'normal' : (scheme.blend || 'normal'),
      textSpacing: r.textSpacing != null ? !!r.textSpacing : !!s.textSpacing,
      reducedMotion: r.reducedMotion != null ? !!r.reducedMotion : !!s.reducedMotion,
      contrastGuard: r.contrastGuard != null ? !!r.contrastGuard : !!s.contrastGuard,
      tabStripSignal: r.tabStripSignal != null ? !!r.tabStripSignal : !!s.tabStripSignal
    };
  }

  root.TCC = {
    PALETTE,
    SCHEMES,
    GROUP_COLORS,
    DEFAULTS,
    MIN_CONTRAST,
    clamp,
    hexToRgb,
    rgbToHex,
    toRgba,
    srgbToLinear,
    relativeLuminance,
    contrastRatio,
    contrastText,
    blend,
    multiplyBlend,
    composite,
    effectiveContrast,
    findSafeAlpha,
    cssColorToHex,
    hostFromUrl,
    globToRegex,
    matchPattern,
    detectMatchType,
    normalizePattern,
    specificity,
    isExcluded,
    pickRule,
    isRestricted,
    nearestGroupColor,
    styleFrom
  };
})(typeof self !== 'undefined' ? self : this);
