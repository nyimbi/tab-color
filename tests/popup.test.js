'use strict';
// Popup harness: seeds element state from popup.html so `disabled`/`hidden`
// default the way the real document ships them, then drives the real popup.js.
const fs = require('fs');
const vm = require('vm');
const path = require('path');

const DIR = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(DIR, 'popup.html'), 'utf8');
const sharedSrc = fs.readFileSync(path.join(DIR, 'shared.js'), 'utf8');
const popupSrc = fs.readFileSync(path.join(DIR, 'popup.js'), 'utf8');

let pass = 0;
let fail = 0;
const ck = (label, cond, extra) => {
  if (cond) pass++;
  else { fail++; console.log('  FAIL ' + label + (extra ? ' :: ' + extra : '')); }
};

// --- element state from markup ---------------------------------------------
function markupState(id) {
  const re = new RegExp('<[^>]*\\bid="' + id + '"[^>]*>', 'i');
  const m = re.exec(html);
  if (!m) return { exists: false, disabled: false, hidden: false };
  return {
    exists: true,
    disabled: /\sdisabled(\s|>|=)/.test(m[0]),
    hidden: /\shidden(\s|>|=)/.test(m[0])
  };
}

function makeElement(id, tag) {
  const state = markupState(id);
  const el = {
    id: id,
    tagName: (tag || 'div').toUpperCase(),
    textContent: '',
    className: '',
    value: '',
    checked: false,
    disabled: state.disabled,
    hidden: state.hidden,
    style: {},
    dataset: {},
    attributes: {},
    listeners: {},
    children: [],
    classList: { add() {}, remove() {}, contains() { return false; } },
    appendChild(child) { this.children.push(child); return child; },
    removeChild(child) {
      const i = this.children.indexOf(child);
      if (i >= 0) this.children.splice(i, 1);
      return child;
    },
    setAttribute(k, v) { this.attributes[k] = String(v); },
    getAttribute(k) { return Object.prototype.hasOwnProperty.call(this.attributes, k) ? this.attributes[k] : null; },
    removeAttribute(k) { delete this.attributes[k]; },
    addEventListener(type, fn) { (this.listeners[type] = this.listeners[type] || []).push(fn); },
    dispatch(type, ev) {
      (this.listeners[type] || []).forEach((fn) => fn(ev || { preventDefault() {} }));
    }
  };
  return el;
}

function boot(opts) {
opts = opts || {};
const elements = new Map();
function getElement(id) {
  if (!elements.has(id)) elements.set(id, makeElement(id));
  return elements.get(id);
}

// data-mode / data-tech buttons, as the markup declares them
const modeButtons = ['modeComfort', 'modeIdentity'].map((id) => {
  const el = getElement(id);
  el.dataset.mode = /modeIdentity/.test(id) ? 'identity' : 'comfort';
  el.attributes['data-mode'] = el.dataset.mode;
  el.attributes['aria-pressed'] = /modeComfort/.test(id) ? 'true' : 'false';
  return el;
});

const swatchContainer = getElement('swatches');

const document = {
  listeners: {},
  getElementById: getElement,
  createElement: (tag) => makeElement(null, tag),
  querySelectorAll(selector) {
    if (selector === '[data-mode]') return modeButtons;
    return [];
  },
  addEventListener(type, fn) { (this.listeners[type] = this.listeners[type] || []).push(fn); }
};

// --- chrome stub ------------------------------------------------------------
const sent = [];
const store = Object.assign({}, opts.store || {});
const appliedStyleResponse = opts.appliedStyle || null;
const chrome = {
  storage: {
    local: {
      async get(keys) {
        const out = {};
        (Array.isArray(keys) ? keys : [keys]).forEach((k) => { if (k in store) out[k] = store[k]; });
        return out;
      },
      async set(obj) { Object.assign(store, obj); }
    },
    onChanged: { addListener() {} }
  },
  tabs: {
    TAB_ID_NONE: -1,
    async query() {
      return [{ id: 7, index: 0, groupId: -1, url: 'https://example.com/page' }];
    },
    async sendMessage(id, msg) {
      // The content script's answer to a page probe; absent means "unreachable
      // page", which the readout has to fall back on an assumption for.
      if (msg && msg.type === 'tcc:probePage' && opts.pageSample) return opts.pageSample;
      return { ok: true };
    }
  },
  runtime: {
    async sendMessage(msg) {
      sent.push(msg);
      if (msg.type === 'tcc:getTabStyle') return { style: appliedStyleResponse };
      return { ok: true };
    },
    openOptionsPage() {},
    lastError: null
  }
};

const ctx = {
  self: {},
  document,
  chrome,
  setTimeout,
  clearTimeout,
  console,
  URL
};
ctx.window = ctx.self;
ctx.globalThis = ctx;
vm.createContext(ctx);
vm.runInContext(sharedSrc, ctx, { filename: 'shared.js' });
const T = ctx.self.TCC;
ctx.T = T;
vm.runInContext(popupSrc, ctx, { filename: 'popup.js' });

const ready = (async () => {
  document.listeners['DOMContentLoaded'].forEach((fn) => fn());
  await new Promise((r) => setTimeout(r, 40));
})();

return { ctx, T, document, chrome, sent, store, elements, getElement,
  modeButtons, swatchContainer, ready,
  pickSwatch: (hex) => {
    const button = swatchContainer.children.find((b) => b.dataset.color === hex);
    if (!button) throw new Error('no swatch for ' + hex);
    button.dispatch('click');
    return button;
  },
  applied: () => {
    const msg = sent.filter((m) => m.type === 'tcc:setTabStyle').pop();
    return msg ? msg.style : null;
  }
};
}

(async () => {
  const app = boot();
  await app.ready;
  const { T, document, sent, store, getElement, modeButtons, swatchContainer } = app;
  const pickSwatch = app.pickSwatch;
  const appliedStyle = app.applied;

  // 1. Default state is comfort/overlay/sepia: the scheme owns the colour.
  ck('defaults load', getElement('apply').disabled === false, 'apply still disabled');
  ck('sepia is the default scheme', getElement('scheme').value === 'sepia', getElement('scheme').value);
  ck('override label empty at rest', getElement('schemeOverridden').textContent === '',
    JSON.stringify(getElement('schemeOverridden').textContent));

  await getElement('apply').dispatch('click');
  await new Promise((r) => setTimeout(r, 40));
  ck('overlay applies the scheme colour, not the picker',
    appliedStyle() && appliedStyle().color === '#F4ECD8',
    appliedStyle() && appliedStyle().color);

  // 2. A swatch click must change what Apply sends.
  pickSwatch('#FF0000');
  ck('swatch records the pick', getElement('customColor').value === '#FF0000',
    getElement('customColor').value);
  ck('swatch flags the override', getElement('schemeOverridden').textContent !== '',
    JSON.stringify(getElement('schemeOverridden').textContent));

  await getElement('apply').dispatch('click');
  await new Promise((r) => setTimeout(r, 40));
  ck('overlay applies the picked colour',
    appliedStyle() && appliedStyle().color === '#FF0000',
    appliedStyle() && appliedStyle().color);

  // 2b. Round-trip the flag through the real save path. A hand-built config
  //     would not notice saveSettings dropping it.
  const roundTrip = boot({ store: { tccConfig: JSON.parse(JSON.stringify(store.tccConfig)) } });
  await roundTrip.ready;
  await roundTrip.getElement('apply').dispatch('click');
  await new Promise((r) => setTimeout(r, 40));
  ck('saved pick survives a real save/reopen round-trip',
    roundTrip.applied() && roundTrip.applied().color === '#FF0000',
    roundTrip.applied() && roundTrip.applied().color);

  // 3. The custom colour input does the same.
  getElement('customColor').value = '#00ff00';
  getElement('customColor').dispatch('input');
  await getElement('apply').dispatch('click');
  await new Promise((r) => setTimeout(r, 40));
  ck('custom input applies the typed colour',
    appliedStyle() && appliedStyle().color === '#00FF00',
    appliedStyle() && appliedStyle().color);

  // 4. Choosing a scheme takes the colour back.
  getElement('scheme').value = 'nord';
  getElement('scheme').dispatch('change');
  ck('scheme change clears the override label',
    getElement('schemeOverridden').textContent === '',
    JSON.stringify(getElement('schemeOverridden').textContent));
  await getElement('apply').dispatch('click');
  await new Promise((r) => setTimeout(r, 40));
  ck('scheme colour wins after a scheme change',
    appliedStyle() && appliedStyle().color === '#2E3440',
    appliedStyle() && appliedStyle().color);

  // 5. Background technique always uses the picker.
  modeButtons[1].dispatch('click');
  getElement('customColor').value = '#0000ff';
  getElement('customColor').dispatch('input');
  await getElement('apply').dispatch('click');
  await new Promise((r) => setTimeout(r, 40));
  ck('background uses the picked colour',
    appliedStyle() && appliedStyle().color === '#0000FF',
    appliedStyle() && appliedStyle().color);
  ck('background reports technique',
    appliedStyle() && appliedStyle().technique === 'background',
    appliedStyle() && appliedStyle().technique);

  // 5b. Mode is a preset for technique, so it must change what renders.
  const modeApp = boot();
  await modeApp.ready;
  ck('comfort mode starts on overlay', modeApp.T.DEFAULTS.technique === 'overlay');
  modeApp.modeButtons[1].dispatch('click');
  await modeApp.getElement('apply').dispatch('click');
  await new Promise((r) => setTimeout(r, 40));
  ck('identity mode applies the background technique',
    modeApp.applied() && modeApp.applied().technique === 'background',
    modeApp.applied() && modeApp.applied().technique);
  ck('identity mode marks itself pressed',
    modeApp.modeButtons[1].getAttribute('aria-pressed') === 'true');
  ck('identity mode marks comfort unpressed',
    modeApp.modeButtons[0].getAttribute('aria-pressed') === 'false');
  ck('identity hides the scheme fieldset',
    modeApp.getElement('schemeField').style.display === 'none',
    modeApp.getElement('schemeField').style.display);
  ck('identity reports the mode it applies',
    modeApp.store.tccConfig.settings.mode === 'identity',
    modeApp.store.tccConfig.settings.mode);

  modeApp.modeButtons[0].dispatch('click');
  await modeApp.getElement('apply').dispatch('click');
  await new Promise((r) => setTimeout(r, 40));
  ck('comfort mode applies the overlay technique',
    modeApp.applied() && modeApp.applied().technique === 'overlay',
    modeApp.applied() && modeApp.applied().technique);
  ck('comfort shows the scheme fieldset',
    modeApp.getElement('schemeField').style.display === '',
    modeApp.getElement('schemeField').style.display);
  ck('every mode button maps to a distinct technique',
    new Set(modeApp.modeButtons.map((b) => b.dataset.mode)).size === 2);
  ck('comfort reports the mode it applies',
    modeApp.store.tccConfig.settings.mode === 'comfort',
    modeApp.store.tccConfig.settings.mode);

  // Background technique must still hide the scheme.
  modeApp.modeButtons[1].dispatch('click');
  ck('background technique hides the scheme fieldset',
    modeApp.getElement('schemeField').style.display === 'none',
    modeApp.getElement('schemeField').style.display);

  // 6. Cross-reference every id popup.js touches against the markup.
  const ids = Array.from(new Set(popupSrc.match(/\$\('([A-Za-z0-9_-]+)'\)/g)
    .map((m) => /\$\('([^']+)'\)/.exec(m)[1])));
  const missing = ids.filter((id) => !markupState(id).exists);
  ck('every $() id exists in popup.html', missing.length === 0, missing.join(', '));

  // 7. Reopen: a saved pick survives a popup close.
  const savedConfig = {
    settings: Object.assign({}, T.DEFAULTS, {
      technique: 'overlay', scheme: 'sepia', color: '#FF0000', customColor: true
    }),
    rules: [], exclusions: [], favorites: [], onboarded: true
  };
  const reopened = boot({ store: { tccConfig: savedConfig } });
  await reopened.ready;
  ck('reopen restores the override label',
    reopened.getElement('schemeOverridden').textContent !== '',
    JSON.stringify(reopened.getElement('schemeOverridden').textContent));
  await reopened.getElement('apply').dispatch('click');
  await new Promise((r) => setTimeout(r, 40));
  ck('reopen still applies the picked colour',
    reopened.applied() && reopened.applied().color === '#FF0000',
    reopened.applied() && reopened.applied().color);

  // 8. Reopen on a tab already styled red: adopting the applied style must keep
  //    the picker active, or Reapply would silently fall back to sepia.
  const adopted = boot({
    store: { tccConfig: Object.assign({}, savedConfig, {
      settings: Object.assign({}, T.DEFAULTS, { customColor: false, color: '#F4ECD8' })
    }) },
    appliedStyle: {
      action: 'apply', technique: 'overlay', color: '#FF0000', opacity: 0.55,
      text: '#3B2F1E', textSpacing: false, reducedMotion: false,
      contrastGuard: true, tabStripSignal: false
    }
  });
  await adopted.ready;
  ck('adopted style shows the applied colour',
    adopted.getElement('customColor').value === '#FF0000',
    adopted.getElement('customColor').value);
  ck('adopted style flags the override',
    adopted.getElement('schemeOverridden').textContent !== '',
    JSON.stringify(adopted.getElement('schemeOverridden').textContent));
  await adopted.getElement('apply').dispatch('click');
  await new Promise((r) => setTimeout(r, 40));
  ck('reapply keeps the applied colour',
    adopted.applied() && adopted.applied().color === '#FF0000',
    adopted.applied() && adopted.applied().color);

  // 9. Adopting a style that matches the scheme must NOT latch the override.
  const plain = boot({
    store: { tccConfig: Object.assign({}, savedConfig, {
      settings: Object.assign({}, T.DEFAULTS, { customColor: false, color: '#F4ECD8' })
    }) },
    appliedStyle: {
      action: 'apply', technique: 'overlay', color: '#F4ECD8', opacity: 0.55,
      text: '#3B2F1E', textSpacing: false, reducedMotion: false,
      contrastGuard: true, tabStripSignal: false
    }
  });
  await plain.ready;
  ck('scheme-matching style leaves the label empty',
    plain.getElement('schemeOverridden').textContent === '',
    JSON.stringify(plain.getElement('schemeOverridden').textContent));

  // 10. The contrast readout must not present an unreachable floor as a fix.
  const contrast = boot();
  await contrast.ready;
  // Red at full strength measures 4.43:1, just under the minimum, and the
  // guardrail can reach 4.56:1 at 85%. That is the case it should present as
  // an adjustment rather than a failure.
  contrast.getElement('customColor').value = '#ff0000';
  contrast.getElement('customColor').dispatch('input');
  contrast.getElement('opacity').value = '100';
  contrast.getElement('opacity').dispatch('input');
  const reachable = contrast.getElement('contrast').textContent;
  ck('a reachable guardrail names the lowered opacity',
    /guardrail lowers opacity/.test(reachable), reachable);
  ck('a reachable guardrail is not marked as failing',
    contrast.getElement('contrast').className.indexOf('fail') === -1,
    contrast.getElement('contrast').className);

  // The dark schemes carry light text, so on a white page no opacity clears
  // the minimum; that is the case the readout must not dress up as a fix.
  contrast.getElement('scheme').value = 'dim';
  contrast.getElement('scheme').dispatch('change');
  const unreachable = contrast.getElement('contrast').textContent;
  ck('an unreachable guardrail says so',
    /cannot reach/.test(unreachable), unreachable);
  ck('an unreachable guardrail is marked as failing',
    contrast.getElement('contrast').className.indexOf('fail') >= 0,
    contrast.getElement('contrast').className);

  // 11. The readout must measure the page the guardrail will actually see. Grey
  //     body text on white cannot reach 4.5:1 under any tint, while the scheme
  //     model it replaces reported a comfortable 12:1 for the same settings.
  const grey = boot({ pageSample: { bg: '#FFFFFF', fg: '#808080', sampled: true, partial: false } });
  await grey.ready;
  const greyText = grey.getElement('contrast').textContent;
  ck('a measured page drives the readout', /cannot reach/.test(greyText), greyText);
  ck('a measured failure is marked failing',
    grey.getElement('contrast').className.indexOf('fail') >= 0, grey.getElement('contrast').className);
  ck('a measured page is not labelled an assumption',
    greyText.indexOf('scheme on white') === -1, greyText);

  // 12. When the probe cannot be answered the number is a guess, and it says so.
  const unprobed = boot();
  await unprobed.ready;
  ck('an unmeasured page is labelled an assumption',
    /scheme on white/.test(unprobed.getElement('contrast').textContent),
    unprobed.getElement('contrast').textContent);

  // 13. A frame-bearing sample is qualified rather than presented as the whole page.
  const framed = boot({ pageSample: { bg: '#14141e', fg: '#e6e6e6', sampled: true, partial: true } });
  await framed.ready;
  const framedText = framed.getElement('contrast').textContent;
  ck('a partial sample is qualified', /top frame only/.test(framedText), framedText);
  ck('a partial sample is not called failing',
    framed.getElement('contrast').className.indexOf('fail') === -1, framed.getElement('contrast').className);

  // The identity branch never claims to measure the page: it sets the text itself.
  framed.modeButtons[1].dispatch('click');
  const identityText = framed.getElement('contrast').textContent;
  ck('identity states its own text colour', /black text\)|white text\)/.test(identityText), identityText);
  ck('identity drops the page-sample qualifier',
    identityText.indexOf('top frame only') === -1 && identityText.indexOf('scheme on white') === -1,
    identityText);

  console.log(pass + ' passed, ' + fail + ' failed');
  process.exit(fail === 0 ? 0 : 1);
})().catch((e) => { console.error('HARNESS ERROR: ' + e.stack); process.exit(2); });
