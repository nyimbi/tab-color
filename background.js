'use strict';

importScripts('shared.js');

const T = self.TCC;

const DEFAULT_CONFIG = {
  autoApply: true,
  settings: {
    mode: 'comfort',
    technique: 'overlay',
    scheme: 'sepia',
    color: '#F4ECD8',
    opacity: 0.55,
    textSpacing: false,
    reducedMotion: false,
    contrastGuard: true,
    tabStripSignal: false
  },
  rules: [
    {
      id: 'demo-comfort',
      name: 'Example: dim documentation',
      pattern: 'developer.mozilla.org',
      matchType: 'domain',
      enabled: false,
      priority: 0,
      scheme: 'dim',
      technique: 'overlay'
    }
  ],
  exclusions: [
    '*bank*',
    '*://*/*banking*',
    '*.gov',
    '*.mil',
    '*health*',
    '*://*/*health*',
    '*.paypal.com',
    '*://*/*checkout*'
  ],
  favorites: ['#FF0000', '#0000FF', '#1E8E3E', '#F9AB00']
};

const TAB_STYLE_KEY = 'tabStyles';

async function ensureDefaults() {
  const data = await chrome.storage.local.get(['tccConfig']);
  if (!data.tccConfig) {
    await chrome.storage.local.set({ tccConfig: DEFAULT_CONFIG });
  }
}

chrome.runtime.onInstalled.addListener(() => {
  ensureDefaults().catch(() => {});
});

async function readConfig() {
  const data = await chrome.storage.local.get(['tccConfig']);
  return data.tccConfig || DEFAULT_CONFIG;
}

async function readTabStyles() {
  try {
    const data = await chrome.storage.session.get(TAB_STYLE_KEY);
    return data[TAB_STYLE_KEY] || {};
  } catch (e) {
    return {};
  }
}

async function writeTabStyles(map) {
  try {
    await chrome.storage.session.set({ [TAB_STYLE_KEY]: map });
  } catch (e) {
    // Session storage unavailable; per-tab memory degrades to rules only.
  }
}

async function setTabStyle(tabId, style) {
  const map = await readTabStyles();
  map[String(tabId)] = style;
  await writeTabStyles(map);
}

async function clearTabStyle(tabId) {
  const map = await readTabStyles();
  delete map[String(tabId)];
  await writeTabStyles(map);
}

// --- Favicon decoration ----------------------------------------------------
// Runs in the page's world, so it must be fully self-contained.

function decorateFavicon(color) {
  try {
    const SIZE = 64;
    const canvas = document.createElement('canvas');
    canvas.width = SIZE;
    canvas.height = SIZE;
    const ctx = canvas.getContext('2d');
    if (!ctx) return { ok: false };

    const existing = document.querySelector('link[rel~="icon"]');
    if (existing && existing.getAttribute('data-tcc-drawn') === 'true') {
      // Already ours; just repaint.
    } else if (existing) {
      try {
        ctx.drawImage(existing, 0, 0, SIZE, SIZE);
      } catch (e) {
        // Cross-origin favicon cannot be read back; start from a blank canvas.
      }
    }

    ctx.beginPath();
    ctx.arc(SIZE - 16, SIZE - 16, 14, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#FFFFFF';
    ctx.stroke();

    const dataUrl = canvas.toDataURL('image/png');

    // Remember each original href once, in a data attribute (which is also what
    // the queries below select on; `dataset` can be absent on some nodes).
    document.querySelectorAll('link[rel~="icon"]').forEach((node) => {
      if (node.getAttribute('data-tcc-original') != null) return;
      node.setAttribute('data-tcc-original', node.href || '');
    });

    let link = document.querySelector('link[data-tcc-drawn="true"]');
    if (!link) {
      link = document.createElement('link');
      link.rel = 'icon';
      link.setAttribute('data-tcc-drawn', 'true');
      (document.head || document.documentElement).appendChild(link);
    }
    link.type = 'image/png';
    link.href = dataUrl;
    return { ok: true };
  } catch (e) {
    return { ok: false, error: String(e && e.message) };
  }
}

function undecorateFavicon() {
  try {
    const drawn = document.querySelector('link[data-tcc-drawn="true"]');
    if (drawn && drawn.parentNode) drawn.parentNode.removeChild(drawn);
    document.querySelectorAll('link[rel~="icon"]').forEach((node) => {
      const original = node.getAttribute('data-tcc-original');
      if (original != null) {
        node.href = original;
        node.removeAttribute('data-tcc-original');
      }
    });
    return { ok: true };
  } catch (e) {
    return { ok: false };
  }
}

async function decorateTab(tabId, color) {
  try {
    await chrome.scripting.executeScript({
      target: { tabId },
      func: decorateFavicon,
      args: [color]
    });
  } catch (e) {
    // Restricted or discarded tab; the favicon is a nicety.
  }
}

async function undecorateTab(tabId) {
  try {
    await chrome.scripting.executeScript({
      target: { tabId },
      func: undecorateFavicon,
      args: []
    });
  } catch (e) {
    // Same as above.
  }
}

// --- Group pill ------------------------------------------------------------

async function syncGroupPill(tabId, color) {
  try {
    const tab = await chrome.tabs.get(tabId);
    if (!tab || typeof tab.groupId !== 'number' || tab.groupId === -1) return;
    await chrome.tabGroups.update(tab.groupId, {
      color: T.nearestGroupColor(color)
    });
  } catch (e) {
    // No tabGroups permission, or the group vanished.
  }
}

// --- Messages --------------------------------------------------------------

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || typeof message.type !== 'string') return;

  // Chrome always supplies a callback for sendMessage, but a one-way message
  // (or a test harness) may not. Normalise so the handlers below cannot throw.
  const respond = typeof sendResponse === 'function' ? sendResponse : () => {};

  if (message.type === 'tcc:getTabStyle') {
    // Content scripts are identified by sender.tab, which they cannot spoof.
    // Extension pages (the popup) have no sender.tab, so they name the tab.
    const senderTabId = sender && sender.tab && sender.tab.id;
    const tabId = senderTabId != null ? senderTabId : message.tabId;
    readTabStyles().then((map) => {
      respond({ style: (tabId != null && map[String(tabId)]) || null });
    }).catch(() => respond({ style: null }));
    return true;
  }

  if (message.type === 'tcc:applied') {
    const tabId = sender && sender.tab && sender.tab.id;
    const style = message.style || {};
    if (tabId != null && message.wantSignal) {
      syncGroupPill(tabId, style.color).catch(() => {});
      decorateTab(tabId, style.color).catch(() => {});
    }
    respond({ ok: true });
    return true;
  }

  if (message.type === 'tcc:cleared') {
    const tabId = sender && sender.tab && sender.tab.id;
    if (tabId != null) undecorateTab(tabId).catch(() => {});
    respond({ ok: true });
    return true;
  }

  if (message.type === 'tcc:setTabStyle') {
    const tabId = message.tabId;
    if (tabId == null) { respond({ ok: false }); return true; }
    const p = message.style
      ? setTabStyle(tabId, message.style)
      : clearTabStyle(tabId);
    p.then(() => {
      if (message.style) {
        decorateTab(tabId, message.style.color).catch(() => {});
      } else {
        undecorateTab(tabId).catch(() => {});
      }
      respond({ ok: true });
    }).catch(() => respond({ ok: false }));
    return true;
  }
});

// Per-tab memory follows the tab, not the document: drop it when the tab goes.
chrome.tabs.onRemoved.addListener((tabId) => {
  clearTabStyle(tabId).catch(() => {});
});

// --- Keyboard commands -----------------------------------------------------

async function activeTab() {
  const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
  const tab = tabs && tabs[0];
  if (!tab || typeof tab.id !== 'number' || tab.id === chrome.tabs.TAB_ID_NONE) {
    return null;
  }
  return tab;
}

async function applyToActiveTab(style) {
  const tab = await activeTab();
  if (!tab) return;
  if (T.isRestricted(tab.url)) return;

  await setTabStyle(tab.id, style);
  try {
    await chrome.tabs.sendMessage(tab.id, { type: 'tcc:refresh' });
  } catch (e) {
    // No content script (e.g. a page loaded before install); the next load
    // picks the style up from per-tab memory.
  }
}

chrome.commands.onCommand.addListener((command) => {
  (async () => {
    const config = await readConfig();
    const settings = config.settings || {};
    const favorites = Array.isArray(config.favorites) && config.favorites.length
      ? config.favorites
      : ['#FF0000'];

    if (command === 'reset') {
      const tab = await activeTab();
      if (!tab) return;
      await clearTabStyle(tab.id);
      try { await chrome.tabs.sendMessage(tab.id, { type: 'tcc:refresh' }); } catch (e) {}
      await undecorateTab(tab.id);
      return;
    }

    if (command === 'cycle') {
      const tab = await activeTab();
      if (!tab) return;
      const map = await readTabStyles();
      const existing = map[String(tab.id)];
      const palette = T.PALETTE;
      let nextIndex = 0;
      if (existing && existing.color) {
        const at = palette.indexOf(existing.color.toUpperCase());
        nextIndex = at >= 0 ? (at + 1) % palette.length : 0;
      }
      await applyToActiveTab({
        action: 'apply',
        technique: 'background',
        color: palette[nextIndex],
        opacity: 1,
        text: T.contrastText(palette[nextIndex]),
        textSpacing: !!settings.textSpacing,
        reducedMotion: !!settings.reducedMotion,
        contrastGuard: true,
        tabStripSignal: !!settings.tabStripSignal
      });
      return;
    }

    const match = /^favorite-(\d)$/.exec(command);
    if (match) {
      const index = Number(match[1]) - 1;
      const color = favorites[index];
      if (!color) return;
      await applyToActiveTab({
        action: 'apply',
        technique: 'background',
        color,
        opacity: 1,
        text: T.contrastText(color),
        textSpacing: !!settings.textSpacing,
        reducedMotion: !!settings.reducedMotion,
        contrastGuard: true,
        tabStripSignal: !!settings.tabStripSignal
      });
    }
  })().catch(() => {});
});
