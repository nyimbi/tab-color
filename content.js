'use strict';

// Runs at document_start in an isolated world. shared.js is listed first in
// content_scripts.js, so self.TCC is already defined here.

(function () {
  if (window.__tccContentLoaded) return;
  window.__tccContentLoaded = true;

  const T = self.TCC;
  const HOST_ID = 'tcc-overlay-host';
  const STYLE_ID = 'tcc-page-style';
  const A11Y_ID = 'tcc-a11y-style';
  const MARK_ATTR = 'data-tcc';

  let current = null;
  let overlayHost = null;
  let shadowLayer = null;
  let lastHref = location.href;
  let applying = false;

  function removeNode(id) {
    const el = document.getElementById(id);
    if (el && el.parentNode) el.parentNode.removeChild(el);
  }

  function ensureOverlay() {
    if (overlayHost && overlayHost.isConnected) return shadowLayer;

    removeNode(HOST_ID);

    const host = document.createElement('div');
    host.id = HOST_ID;
    // Inline styles win over page selectors, and `all: initial` stops the page
    // from inheriting font/colour rules onto the host.
    host.style.cssText = [
      'all: initial',
      'position: fixed',
      'inset: 0',
      'pointer-events: none',
      'z-index: 2147483647',
      'display: block'
    ].join(' !important; ') + ' !important;';

    let shadow;
    try {
      shadow = host.attachShadow({ mode: 'closed' });
    } catch (e) {
      shadow = host.attachShadow({ mode: 'open' });
    }

    const layer = document.createElement('div');
    layer.setAttribute('data-tcc-layer', '');
    layer.style.cssText = 'position:fixed;inset:0;pointer-events:none;display:block;';

    shadow.appendChild(layer);
    (document.documentElement || document.body).appendChild(host);

    overlayHost = host;
    shadowLayer = layer;
    return layer;
  }

  function clearOverlay() {
    if (overlayHost && overlayHost.parentNode) {
      overlayHost.parentNode.removeChild(overlayHost);
    }
    overlayHost = null;
    shadowLayer = null;
    removeNode(HOST_ID);
  }

  function samplePageColors() {
    const body = document.body;
    const root = document.documentElement;
    let bg = '#FFFFFF';
    let fg = '#000000';
    try {
      const bodyStyle = body ? getComputedStyle(body) : null;
      const rootStyle = root ? getComputedStyle(root) : null;
      const rawBg = (bodyStyle && bodyStyle.backgroundColor)
        || (rootStyle && rootStyle.backgroundColor) || '';
      if (rawBg && !/rgba\(0,\s*0,\s*0,\s*0\)/.test(rawBg)) {
        bg = T.cssColorToHex(rawBg);
      }
      const rawFg = (bodyStyle && bodyStyle.color)
        || (rootStyle && rootStyle.color) || '';
      if (rawFg) fg = T.cssColorToHex(rawFg);
    } catch (e) {
      // Fall back to the defaults above.
    }
    return { bg, fg };
  }

  function applyTextSpacing(on) {
    removeNode(A11Y_ID);
    if (!on) return;
    const style = document.createElement('style');
    style.id = A11Y_ID;
    style.textContent = [
      'html[data-tcc] p, html[data-tcc] li, html[data-tcc] div, html[data-tcc] span {',
      '  line-height: 1.5 !important;',
      '  letter-spacing: 0.12em !important;',
      '  word-spacing: 0.16em !important;',
      '}'
    ].join('\n');
    (document.head || document.documentElement).appendChild(style);
  }

  function applyReducedMotion(on) {
    const id = 'tcc-motion-style';
    removeNode(id);
    if (!on) return;
    const style = document.createElement('style');
    style.id = id;
    style.textContent = [
      '*, *::before, *::after {',
      '  animation-duration: 0.001ms !important;',
      '  animation-iteration-count: 1 !important;',
      '  transition-duration: 0.001ms !important;',
      '  scroll-behavior: auto !important;',
      '}'
    ].join('\n');
    (document.head || document.documentElement).appendChild(style);
  }

  function clearAll() {
    clearOverlay();
    removeNode(STYLE_ID);
    removeNode(A11Y_ID);
    removeNode('tcc-motion-style');
    const root = document.documentElement;
    if (root) {
      root.removeAttribute(MARK_ATTR);
      root.style.removeProperty('background-color');
      root.style.removeProperty('color');
    }
    if (document.body) {
      document.body.style.removeProperty('background-color');
      document.body.style.removeProperty('color');
    }
    current = null;
  }

  function render(style) {
    if (!style || style.action === 'reset') {
      clearAll();
      return;
    }

    const root = document.documentElement;
    if (!root) return;

    let alpha = style.opacity;
    let contrast = null;
    let adjusted = false;
    const blendMode = style.blend || 'normal';

    if (style.contrastGuard && style.technique === 'overlay') {
      const page = samplePageColors();
      const safe = T.findSafeAlpha(style.color, page.fg, page.bg, alpha, 0.15, blendMode);
      alpha = safe.alpha;
      contrast = safe.contrast;
      adjusted = safe.adjusted;
    }

    clearOverlay();
    removeNode(STYLE_ID);

    if (style.technique === 'overlay') {
      const layer = ensureOverlay();
      layer.style.backgroundColor = T.toRgba(style.color, alpha);
      layer.style.mixBlendMode = blendMode;
    } else {
      const page = samplePageColors();
      let bg = style.color;
      let fg = style.text;

      if (style.contrastGuard) {
        const ratio = T.contrastRatio(bg, fg);
        if (ratio < T.MIN_CONTRAST) {
          fg = T.contrastText(bg);
          adjusted = true;
        }
        contrast = T.contrastRatio(bg, fg);
      }

      const css = [
        'html, body { background-color: ' + bg + ' !important; }',
        'body, body * { color: ' + fg + ' !important; }',
        'html, body { background-image: none !important; }'
      ].join('\n');

      const styleEl = document.createElement('style');
      styleEl.id = STYLE_ID;
      styleEl.textContent = css;
      (document.head || root).appendChild(styleEl);
    }

    applyTextSpacing(style.textSpacing);
    applyReducedMotion(style.reducedMotion);

    root.setAttribute(MARK_ATTR, style.technique);
    current = {
      technique: style.technique,
      color: style.color,
      opacity: alpha,
      contrast,
      adjusted,
      textSpacing: style.textSpacing,
      reducedMotion: style.reducedMotion
    };

    reportState(style.tabStripSignal);
  }

  let lastReported = '';
  function reportState(wantSignal) {
    if (!wantSignal || !current) return;
    const payload = JSON.stringify({
      color: current.color,
      technique: current.technique,
      opacity: current.opacity
    });
    if (payload === lastReported) return;
    lastReported = payload;
    try {
      chrome.runtime.sendMessage({
        type: 'tcc:applied',
        url: location.href,
        style: current,
        wantSignal: true
      }, function () {
        // The service worker may be asleep; a dropped message is harmless.
        void chrome.runtime.lastError;
      });
    } catch (e) {
      // Extension context invalidated (reload); nothing to do.
    }
  }

  function evaluate(config) {
    if (applying) return;
    applying = true;

    if (!config || config.autoApply === false) {
      clearAll();
      applying = false;
      return;
    }
    if (T.isExcluded(config.exclusions, location.href)) {
      clearAll();
      applying = false;
      return;
    }

    // A style applied explicitly to this tab wins over rule-driven styling, so
    // choosing a colour in the popup is not undone by the next refresh. The
    // worker is a service worker and may be asleep, so this must not be the
    // only path to rendering: fall back to rules if it does not answer.
    let settled = false;
    const finish = (manual) => {
      if (settled) return;
      settled = true;
      try {
        if (manual) {
          render(manual);
        } else {
          const rule = T.pickRule(config.rules, location.href);
          render(T.styleFrom(rule, config.settings));
        }
      } finally {
        applying = false;
      }
    };

    const timer = setTimeout(() => finish(null), 150);

    try {
      chrome.runtime.sendMessage({ type: 'tcc:getTabStyle' }, function (response) {
        clearTimeout(timer);
        const manual = !chrome.runtime.lastError && response && response.style;
        finish(manual || null);
      });
    } catch (e) {
      clearTimeout(timer);
      finish(null);
    }
  }

  function loadAndEvaluate() {
    try {
      chrome.storage.local.get(['tccConfig'], function (data) {
        if (chrome.runtime.lastError) return;
        evaluate(data && data.tccConfig);
      });
    } catch (e) {
      // Extension context invalidated; stop trying.
    }
  }

  // --- SPA navigation -------------------------------------------------------
  // A content script's patch of history.pushState does not intercept the page's
  // own calls (separate wrappers over the same object), so poll the URL instead.
  function watchNavigation() {
    window.addEventListener('popstate', loadAndEvaluate, true);
    window.addEventListener('hashchange', loadAndEvaluate, true);
    setInterval(function () {
      if (location.href !== lastHref) {
        lastHref = location.href;
        lastReported = '';
        loadAndEvaluate();
      }
    }, 800);
  }

  try {
    chrome.storage.onChanged.addListener(function (changes, area) {
      if (area === 'local' && changes.tccConfig) {
        evaluate(changes.tccConfig.newValue);
      }
    });
  } catch (e) {
    // Context invalidated.
  }

  try {
    chrome.runtime.onMessage.addListener(function (message, sender, sendResponse) {
      if (!message || message.type !== 'tcc:refresh') return;
      lastReported = '';
      loadAndEvaluate();
      sendResponse({ ok: true });
    });
  } catch (e) {
    // Context invalidated.
  }

  if (document.documentElement) {
    loadAndEvaluate();
    watchNavigation();
  } else {
    document.addEventListener('readystatechange', function onReady() {
      if (document.documentElement) {
        document.removeEventListener('readystatechange', onReady);
        loadAndEvaluate();
        watchNavigation();
      }
    });
  }
})();
