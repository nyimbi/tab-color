'use strict';

// shared.js loads first and defines self.TCC.
const T = self.TCC;
const TAB_GROUP_ID_NONE = -1;

let config = null;
let activeTab = null;
let selectedColor = T.DEFAULTS.color;
let selectedScheme = T.DEFAULTS.scheme;
let selectedTechnique = T.DEFAULTS.technique;

// Mode is the framing, technique is the mechanism, and the mechanism is what
// actually renders. Deriving mode from technique means the two can never
// disagree, so the popup cannot claim a mode it is not applying.
function modeFor(technique) {
  return technique === 'background' ? 'identity' : 'comfort';
}

function $(id) {
  return document.getElementById(id);
}

function setStatus(message, kind) {
  const el = $('status');
  el.textContent = message;
  el.className = kind || '';
}

// True once the user picks a colour explicitly; until then an overlay uses its
// scheme's own colour. Selecting a scheme clears this, so the picker and the
// scheme dropdown do not silently contradict each other.
let customColorActive = false;

// The active tab's own colours, read from the content script: { bg, fg,
// sampled, partial }. Null until probed (and always null on a page we cannot
// reach), which renderContrast reports as an assumption rather than hiding.
let pageSample = null;

async function probePage(tabId) {
  try {
    const response = await chrome.tabs.sendMessage(tabId, { type: 'tcc:probePage' });
    if (response && response.bg && response.fg) {
      return {
        bg: response.bg,
        fg: response.fg,
        sampled: response.sampled !== false,
        partial: response.partial === true
      };
    }
  } catch (e) {
    // No content script on this page; fall back to the scheme-on-white model.
  }
  return null;
}

function effectiveColor() {
  if (selectedTechnique === 'background') return selectedColor;
  if (customColorActive) return selectedColor;
  const scheme = T.SCHEMES[selectedScheme] || T.SCHEMES.sepia;
  return scheme.color;
}

function effectiveOpacity() {
  if (selectedTechnique === 'background') return 1;
  const raw = Number($('opacity').value) / 100;
  return Number.isFinite(raw) ? raw : 0.5;
}

function renderContrast() {
  const el = $('contrast');
  const color = effectiveColor();
  const opacity = effectiveOpacity();

  if (selectedTechnique === 'background') {
    const text = T.contrastText(color);
    const ratio = T.contrastRatio(color, text);
    el.textContent = 'Text contrast ' + ratio.toFixed(2) + ':1 (' +
      (text === '#000000' ? 'black' : 'white') + ' text)';
    el.className = 'contrast' + (ratio >= T.MIN_CONTRAST ? '' : ' fail');
    return;
  }

  const scheme = T.SCHEMES[selectedScheme] || T.SCHEMES.sepia;
  const blend = scheme.blend || 'normal';
  // The overlay does not recolor text — it tints whatever the page already
  // paints. So the pair to measure is the page's own text on the page's own
  // background, which is exactly what the content script samples. Assuming a
  // white page makes this number disagree with the guardrail that runs on load.
  const text = pageSample ? pageSample.fg : scheme.text;
  const bg = pageSample ? pageSample.bg : '#FFFFFF';
  const ratio = T.effectiveContrast(color, opacity, text, bg, blend);
  const safe = T.findSafeAlpha(color, text, bg, opacity, 0.15, blend);
  let text2 = 'Text contrast ' + ratio.toFixed(2) + ':1';
  if (!pageSample) text2 += ' (scheme on white)';
  const guarded = ratio < T.MIN_CONTRAST && $('contrastGuard').checked;
  if (guarded) {
    // A lowered opacity only helps if it actually clears the minimum. At the
    // floor it may not, and saying "lowers opacity to 15%" then would present
    // an unreadable page as a fix.
    text2 += safe.meetsMinimum
      ? ' → guardrail lowers opacity to ' + Math.round(safe.alpha * 100) + '%'
      : ' → cannot reach ' + T.MIN_CONTRAST + ':1 even at ' +
        Math.round(safe.alpha * 100) + '%; pick a darker colour';
  } else if (pageSample && pageSample.partial) {
    // Iframes keep their own colours under a background fill, so a sample taken
    // from the top frame is not the whole page. Say so rather than implying it.
    text2 += ' (top frame only)';
  }
  el.textContent = text2;
  const ok = ratio >= T.MIN_CONTRAST || (guarded && safe.meetsMinimum);
  el.className = 'contrast' + (ok ? '' : ' fail');
}

function paintSwatches() {
  const container = $('swatches');
  container.textContent = '';
  const favorites = (config && config.favorites) || [];
  const palette = T.PALETTE.slice();
  favorites.forEach((hex) => {
    if (palette.indexOf(hex) === -1) palette.push(hex);
  });
  // The current pick must be visible even when it is neither a palette colour
  // nor a saved favourite, or choosing a custom colour highlights nothing.
  if (selectedColor && palette.indexOf(selectedColor) === -1) {
    palette.push(selectedColor);
  }

  palette.forEach((hex) => {
    const button = document.createElement('button');
    button.className = 'swatch';
    button.type = 'button';
    button.style.backgroundColor = hex;
    button.title = hex + (favorites.indexOf(hex) >= 0 ? ' (favorite)' : '');
    button.dataset.color = hex;
    button.setAttribute('aria-current', hex === selectedColor ? 'true' : 'false');
    if (favorites.indexOf(hex) >= 0) button.classList.add('favorite');
    button.addEventListener('click', () => {
      selectedColor = hex;
      customColorActive = true;
      $('customColor').value = hex;
      paintSwatches();
      syncModeUi();
    });
    container.appendChild(button);
  });
}

function setPressed(selector, attribute, value) {
  document.querySelectorAll(selector).forEach((el) => {
    el.setAttribute('aria-pressed', el.getAttribute(attribute) === value ? 'true' : 'false');
  });
}

function syncModeUi() {
  setPressed('[data-mode]', 'data-mode', modeFor(selectedTechnique));
  // The scheme colours the page whenever the technique is overlay, whatever
  // the mode, so its fieldset is keyed on technique too.
  $('schemeField').style.display = selectedTechnique === 'overlay' ? '' : 'none';
  $('opacity').disabled = selectedTechnique === 'background';
  $('techniqueHint').textContent = selectedTechnique === 'overlay'
    ? 'Tints over the page. Layout, images and text stay as they are.'
    : 'Fills the page background. Hides background images.';
  const overridden = customColorActive && selectedTechnique !== 'background';
  $('schemeOverridden').textContent = overridden ? '— overridden by custom colour' : '';
  renderContrast();
}

function currentStyle() {
  const color = effectiveColor();
  const scheme = T.SCHEMES[selectedScheme] || T.SCHEMES.sepia;
  const opacity = effectiveOpacity();
  return {
    action: 'apply',
    technique: selectedTechnique,
    color,
    opacity,
    text: selectedTechnique === 'background' ? T.contrastText(color) : scheme.text,
    textSpacing: $('textSpacing').checked,
    reducedMotion: $('reducedMotion').checked,
    contrastGuard: $('contrastGuard').checked,
    tabStripSignal: $('tabStripSignal').checked
  };
}

async function saveSettings() {
  const style = currentStyle();
  config.settings = Object.assign({}, config.settings, {
    mode: modeFor(selectedTechnique),
    technique: selectedTechnique,
    scheme: selectedScheme,
    color: selectedColor,
    customColor: customColorActive,
    opacity: style.opacity,
    textSpacing: style.textSpacing,
    reducedMotion: style.reducedMotion,
    contrastGuard: style.contrastGuard,
    tabStripSignal: style.tabStripSignal
  });
  try {
    await chrome.storage.local.set({ tccConfig: config });
  } catch (e) {
    setStatus('Could not save settings.', 'error');
  }
}

function isGrouped(tab) {
  return tab && typeof tab.groupId === 'number' && tab.groupId !== TAB_GROUP_ID_NONE;
}

async function getActiveTab() {
  try {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    const tab = tabs && tabs[0];
    if (!tab || typeof tab.id !== 'number' || tab.id === chrome.tabs.TAB_ID_NONE) {
      return null;
    }
    return tab;
  } catch (e) {
    return null;
  }
}

async function getGroupTabs(tab) {
  try {
    const tabs = await chrome.tabs.query({ groupId: tab.groupId });
    if (!tabs || tabs.length === 0) return [tab];
    return tabs.slice().sort((a, b) => a.index - b.index);
  } catch (e) {
    return [tab];
  }
}

function assignColors(tabs, base) {
  return tabs.map((tab, i) => {
    const hex = T.PALETTE[(base + i) % T.PALETTE.length];
    return { tab, background: hex, foreground: T.contrastText(hex) };
  });
}

function tabStyleFor(hex) {
  return {
    action: 'apply',
    technique: 'background',
    color: hex,
    opacity: 1,
    text: T.contrastText(hex),
    textSpacing: $('textSpacing').checked,
    reducedMotion: $('reducedMotion').checked,
    contrastGuard: $('contrastGuard').checked,
    tabStripSignal: $('tabStripSignal').checked
  };
}

async function apply() {
  setStatus('', '');
  const tab = await getActiveTab();
  if (!tab) { setStatus('No active tab.', 'error'); return; }
  const url = tab.url || tab.pendingUrl || '';
  if (T.isRestricted(url)) { setStatus('Chrome blocks extensions on this page.', 'error'); return; }

  const grouped = isGrouped(tab);
  const tabs = grouped ? await getGroupTabs(tab) : [tab];
  const style = currentStyle();

  if (grouped && tabs.length > 1) {
    // Alternating colours only make sense as background fills, so a group is
    // always colored by technique 'background' regardless of the global mode.
    const base = T.PALETTE.indexOf(effectiveColor());
    const assignments = assignColors(tabs, base >= 0 ? base : 0);
    let colored = 0;
    for (const item of assignments) {
      await chrome.runtime.sendMessage({
        type: 'tcc:setTabStyle',
        tabId: item.tab.id,
        style: tabStyleFor(item.background)
      }).catch(() => {});
      try { await chrome.tabs.sendMessage(item.tab.id, { type: 'tcc:refresh' }); } catch (e) {}
      colored++;
    }
    setStatus('Colored ' + colored + ' of ' + tabs.length +
      ' tabs in this group, each its own colour. Group colours fill the background.', 'info');
  } else {
    // The content script owns rendering, so the technique, opacity, blend mode
    // and contrast guard the user picked are the ones actually applied.
    await chrome.runtime.sendMessage({
      type: 'tcc:setTabStyle',
      tabId: tab.id,
      style
    }).catch(() => setStatus('Could not save the style for this tab.', 'error'));

    try {
      await chrome.tabs.sendMessage(tab.id, { type: 'tcc:refresh' });
    } catch (e) {
      // No content script on this page (loaded before install, or restricted).
      setStatus('Reload this page to apply the colour.', 'error');
      return;
    }
    setStatus('Applied to this tab.', 'info');
  }

  await saveSettings();
}

async function reset() {
  setStatus('', '');
  const tab = await getActiveTab();
  if (!tab) { setStatus('No active tab.', 'error'); return; }
  const url = tab.url || tab.pendingUrl || '';
  if (T.isRestricted(url)) { setStatus('Chrome blocks extensions on this page.', 'error'); return; }

  const grouped = isGrouped(tab);
  const tabs = grouped ? await getGroupTabs(tab) : [tab];

  for (const t of tabs) {
    await chrome.runtime.sendMessage({
      type: 'tcc:setTabStyle',
      tabId: t.id,
      style: null
    }).catch(() => {});
    try {
      await chrome.tabs.sendMessage(t.id, { type: 'tcc:refresh' });
    } catch (e) {
      // No content script on this page; nothing rendered to clear.
    }
  }

  // Show the rules-driven default rather than a stale manual colour.
  const applied = await readAppliedStyle(tab.id);
  adoptStyle(applied);

  setStatus(grouped && tabs.length > 1
    ? 'Reset ' + tabs.length + ' tabs in this group.'
    : 'Reset to this site’s rule.', 'info');
}

// The colour currently rendered on a tab, or null when only rules apply.
async function readAppliedStyle(tabId) {
  try {
    const response = await chrome.runtime.sendMessage({ type: 'tcc:getTabStyle', tabId });
    return response && response.style ? response.style : null;
  } catch (e) {
    return null;
  }
}

// Reflect an applied style back into the controls so the popup shows what is
// actually on the page instead of whatever was last saved globally.
function adoptStyle(style) {
  if (!style) {
    $('apply').textContent = 'Apply';
    return;
  }
  if (style.technique) selectedTechnique = style.technique;
  if (style.color) {
    selectedColor = String(style.color).toUpperCase();
    $('customColor').value = selectedColor;
    const scheme = T.SCHEMES[selectedScheme] || T.SCHEMES.sepia;
    customColorActive = selectedColor !== String(scheme.color).toUpperCase();
  }
  if (Number.isFinite(style.opacity)) {
    $('opacity').value = String(Math.round(style.opacity * 100));
    $('opacityValue').textContent = Math.round(style.opacity * 100) + '%';
  }
  if (typeof style.textSpacing === 'boolean') $('textSpacing').checked = style.textSpacing;
  if (typeof style.reducedMotion === 'boolean') $('reducedMotion').checked = style.reducedMotion;
  paintSwatches();
  syncModeUi();
  $('apply').textContent = 'Reapply';
}

async function loadState() {
  try {
    const data = await chrome.storage.local.get(['tccConfig']);
    config = data.tccConfig || { settings: T.DEFAULTS, rules: [], exclusions: [], favorites: [] };
  } catch (e) {
    config = { settings: T.DEFAULTS, rules: [], exclusions: [], favorites: [] };
  }

  const settings = Object.assign({}, T.DEFAULTS, config.settings || {});

  // Show the one-time introduction only until it has been dismissed.
  if (!config.onboarded) {
    $('onboarding').hidden = false;
  }
  selectedTechnique = settings.technique || 'overlay';
  selectedScheme = settings.scheme || 'sepia';
  selectedColor = settings.color || T.DEFAULTS.color;
  customColorActive = settings.customColor === true;

  const schemeSelect = $('scheme');
  Object.keys(T.SCHEMES).forEach((key) => {
    const option = document.createElement('option');
    option.value = key;
    option.textContent = T.SCHEMES[key].label;
    schemeSelect.appendChild(option);
  });
  schemeSelect.value = selectedScheme;

  $('opacity').value = String(Math.round((settings.opacity || 0.55) * 100));
  $('opacityValue').textContent = Math.round((settings.opacity || 0.55) * 100) + '%';
  $('contrastGuard').checked = settings.contrastGuard !== false;
  $('textSpacing').checked = !!settings.textSpacing;
  $('reducedMotion').checked = !!settings.reducedMotion;
  $('tabStripSignal').checked = !!settings.tabStripSignal;
  $('customColor').value = selectedColor;

  paintSwatches();
  syncModeUi();

  activeTab = await getActiveTab();
  pageSample = null;
  const url = activeTab ? (activeTab.url || activeTab.pendingUrl || '') : '';
  if (!activeTab) {
    setStatus('No active tab.', 'error');
  } else if (T.isRestricted(url)) {
    setStatus('Chrome blocks extensions on this page.', 'error');
  } else if (T.isExcluded(config.exclusions, url)) {
    setStatus('This site is on the exclusion list.', 'info');
  } else {
    // Show what is actually on the page, not just the saved defaults. The probe
    // comes first so the contrast readout measures the page it is describing.
    pageSample = await probePage(activeTab.id);
    renderContrast();
    const applied = await readAppliedStyle(activeTab.id);
    adoptStyle(applied);
    if (!applied && isGrouped(activeTab)) {
      setStatus('Grouped tab: Apply gives every tab in the group its own colour.', 'info');
    }
  }

  $('apply').disabled = false;
  $('reset').disabled = false;
}

function wire() {
  // The mode buttons are presets for the technique, not a second setting.
  document.querySelectorAll('[data-mode]').forEach((button) => {
    button.addEventListener('click', () => {
      selectedTechnique = button.dataset.mode === 'identity' ? 'background' : 'overlay';
      syncModeUi();
      saveSettings();
    });
  });

  $('scheme').addEventListener('change', () => {
    selectedScheme = $('scheme').value;
    const scheme = T.SCHEMES[selectedScheme] || T.SCHEMES.sepia;
    // Choosing a scheme takes the colour back from the picker.
    customColorActive = false;
    selectedColor = scheme.color;
    $('opacity').value = String(Math.round(scheme.opacity * 100));
    $('opacityValue').textContent = Math.round(scheme.opacity * 100) + '%';
    $('customColor').value = scheme.color;
    paintSwatches();
    syncModeUi();
    saveSettings();
  });

  $('opacity').addEventListener('input', () => {
    $('opacityValue').textContent = $('opacity').value + '%';
    renderContrast();
  });
  $('opacity').addEventListener('change', saveSettings);

  $('customColor').addEventListener('input', () => {
    selectedColor = $('customColor').value.toUpperCase();
    customColorActive = true;
    paintSwatches();
    syncModeUi();
  });
  $('customColor').addEventListener('change', saveSettings);

  $('addFavorite').addEventListener('click', async () => {
    const hex = $('customColor').value.toUpperCase();
    config.favorites = config.favorites || [];
    if (config.favorites.indexOf(hex) === -1) {
      config.favorites.push(hex);
      if (config.favorites.length > 12) config.favorites.shift();
      await chrome.storage.local.set({ tccConfig: config });
      paintSwatches();
      setStatus('Saved ' + hex + ' to favorites.', 'info');
    } else {
      setStatus(hex + ' is already a favorite.', 'info');
    }
  });

  $('removeFavorite').addEventListener('click', async () => {
    const hex = $('customColor').value.toUpperCase();
    config.favorites = (config.favorites || []).filter((c) => c !== hex);
    await chrome.storage.local.set({ tccConfig: config });
    paintSwatches();
    setStatus('Removed ' + hex + ' from favorites.', 'info');
  });

  ['contrastGuard', 'textSpacing', 'reducedMotion', 'tabStripSignal'].forEach((id) => {
    $(id).addEventListener('change', () => {
      renderContrast();
      saveSettings();
    });
  });

  $('apply').addEventListener('click', () => { apply().catch(() => setStatus('Apply failed.', 'error')); });
  $('reset').addEventListener('click', () => { reset().catch(() => setStatus('Reset failed.', 'error')); });
  $('openOptions').addEventListener('click', () => { chrome.runtime.openOptionsPage(); });

  $('openHelp').addEventListener('click', () => {
    const help = $('help');
    const showing = help.hidden;
    help.hidden = !showing;
    $('openHelp').setAttribute('aria-expanded', showing ? 'true' : 'false');
  });

  $('openShortcuts').addEventListener('click', (event) => {
    event.preventDefault();
    // Chrome has no API to open the shortcuts page; the URL must be typed.
    setStatus('Open chrome://extensions/shortcuts to rebind keys.', 'info');
  });

  $('dismissOnboarding').addEventListener('click', async () => {
    $('onboarding').hidden = true;
    try {
      const data = await chrome.storage.local.get(['tccConfig']);
      const cfg = data.tccConfig || {};
      cfg.onboarded = true;
      await chrome.storage.local.set({ tccConfig: cfg });
    } catch (e) {
      // Dismissal is cosmetic; failing to persist it is harmless.
    }
  });

  $('onboardingRules').addEventListener('click', (event) => {
    event.preventDefault();
    chrome.runtime.openOptionsPage();
  });
}

document.addEventListener('DOMContentLoaded', () => {
  wire();
  loadState().catch(() => setStatus('Could not load settings.', 'error'));
});
