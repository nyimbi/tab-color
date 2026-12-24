'use strict';

const T = self.TCC;

let config = null;

function $(id) {
  return document.getElementById(id);
}

function setStatus(message, kind) {
  const el = $('status');
  el.textContent = message;
  el.className = kind || '';
}

function defaults() {
  return {
    autoApply: true,
    settings: Object.assign({}, T.DEFAULTS),
    rules: [],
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
}

function uid() {
  return 'r' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

async function load() {
  try {
    const data = await chrome.storage.local.get(['tccConfig']);
    config = data.tccConfig || defaults();
  } catch (e) {
    config = defaults();
  }
  config.rules = Array.isArray(config.rules) ? config.rules : [];
  config.exclusions = Array.isArray(config.exclusions) ? config.exclusions : [];
  renderRules();
  $('exclusions').value = config.exclusions.join('\n');
}

async function save() {
  try {
    await chrome.storage.local.set({ tccConfig: config });
    return true;
  } catch (e) {
    setStatus('Could not save: ' + (e && e.message), 'error');
    return false;
  }
}

function makeInput(type, value, className, onChange) {
  const input = document.createElement('input');
  input.type = type;
  if (value != null) input.value = value;
  if (className) input.className = className;
  input.addEventListener('change', () => {
    onChange(input.value);
    save();
  });
  return input;
}

function renderRules() {
  const body = $('rulesBody');
  body.textContent = '';

  if (config.rules.length === 0) {
    const row = document.createElement('tr');
    const cell = document.createElement('td');
    cell.colSpan = 8;
    cell.className = 'empty';
    cell.textContent = 'No rules yet. Add one to color pages automatically.';
    row.appendChild(cell);
    body.appendChild(row);
    return;
  }

  config.rules.forEach((rule, index) => {
    const row = document.createElement('tr');

    const onCell = document.createElement('td');
    const enabled = document.createElement('input');
    enabled.type = 'checkbox';
    enabled.checked = rule.enabled !== false;
    enabled.addEventListener('change', () => {
      rule.enabled = enabled.checked;
      save();
    });
    onCell.appendChild(enabled);
    row.appendChild(onCell);

    const nameCell = document.createElement('td');
    nameCell.appendChild(makeInput('text', rule.name || '', 'rule-input', (v) => { rule.name = v; }));
    row.appendChild(nameCell);

    const patternCell = document.createElement('td');
    const patternInput = makeInput('text', rule.pattern || '', 'rule-input rule-pattern', (v) => {
      rule.pattern = v;
      rule.matchType = T.detectMatchType(v);
      renderRules();
    });
    patternInput.placeholder = 'example.com or *://*.example.com/*';
    patternCell.appendChild(patternInput);
    row.appendChild(patternCell);

    const matchCell = document.createElement('td');
    const matchSelect = document.createElement('select');
    ['domain', 'glob', 'regex'].forEach((type) => {
      const option = document.createElement('option');
      option.value = type;
      option.textContent = type;
      matchSelect.appendChild(option);
    });
    matchSelect.value = rule.matchType || T.detectMatchType(rule.pattern || '');
    matchSelect.addEventListener('change', () => {
      rule.matchType = matchSelect.value;
      save();
    });
    matchCell.appendChild(matchSelect);
    row.appendChild(matchCell);

    const schemeCell = document.createElement('td');
    const schemeSelect = document.createElement('select');
    const inherit = document.createElement('option');
    inherit.value = '';
    inherit.textContent = '(global)';
    schemeSelect.appendChild(inherit);
    Object.keys(T.SCHEMES).forEach((key) => {
      const option = document.createElement('option');
      option.value = key;
      option.textContent = T.SCHEMES[key].label;
      schemeSelect.appendChild(option);
    });
    schemeSelect.value = rule.scheme || '';
    schemeSelect.addEventListener('change', () => {
      rule.scheme = schemeSelect.value || undefined;
      save();
    });
    schemeCell.appendChild(schemeSelect);
    row.appendChild(schemeCell);

    const techCell = document.createElement('td');
    const techSelect = document.createElement('select');
    const techInherit = document.createElement('option');
    techInherit.value = '';
    techInherit.textContent = '(global)';
    techSelect.appendChild(techInherit);
    // Same vocabulary as the popup, which offers these as modes.
    [['overlay', 'Comfort'], ['background', 'Identity']].forEach(([key, label]) => {
      const option = document.createElement('option');
      option.value = key;
      option.textContent = label;
      techSelect.appendChild(option);
    });
    techSelect.value = rule.technique || '';
    techSelect.addEventListener('change', () => {
      rule.technique = techSelect.value || undefined;
      save();
    });
    techCell.appendChild(techSelect);
    row.appendChild(techCell);

    const priorityCell = document.createElement('td');
    priorityCell.appendChild(makeInput('number', String(rule.priority || 0), 'num', (v) => {
      rule.priority = Number(v) || 0;
    }));
    row.appendChild(priorityCell);

    const actionCell = document.createElement('td');
    const remove = document.createElement('button');
    remove.textContent = 'Delete';
    remove.className = 'danger';
    remove.addEventListener('click', () => {
      config.rules.splice(index, 1);
      save();
      renderRules();
    });
    actionCell.appendChild(remove);
    row.appendChild(actionCell);

    body.appendChild(row);
  });
}

function wire() {
  $('addRule').addEventListener('click', () => {
    config.rules.push({
      id: uid(),
      name: 'New rule',
      pattern: '',
      matchType: 'domain',
      enabled: true,
      priority: 0,
      scheme: 'sepia',
      technique: 'overlay'
    });
    save();
    renderRules();
  });

  $('testRule').addEventListener('click', () => {
    const url = prompt('URL to test:', 'https://example.com/page');
    if (!url) return;
    const result = $('testResult');
    if (T.isExcluded(config.exclusions, url)) {
      result.textContent = url + ' → excluded (no color applied)';
      return;
    }
    const rule = T.pickRule(config.rules, url);
    result.textContent = rule
      ? url + ' → matched "' + (rule.name || rule.pattern) + '" (' +
        (rule.matchType || T.detectMatchType(rule.pattern)) + ', priority ' +
        (rule.priority || 0) + ')'
      : url + ' → no rule matched; global settings apply';
  });

  $('saveExclusions').addEventListener('click', async () => {
    const lines = $('exclusions').value.split('\n')
      .map((line) => line.trim())
      .filter(Boolean);
    config.exclusions = lines;
    if (await save()) setStatus('Exclusions saved (' + lines.length + ' patterns).', 'info');
  });

  $('exportJson').addEventListener('click', () => {
    $('json').value = JSON.stringify(config, null, 2);
    setStatus('Exported. Copy the JSON above.', 'info');
  });

  $('importJson').addEventListener('click', async () => {
    let parsed;
    try {
      parsed = JSON.parse($('json').value);
    } catch (e) {
      setStatus('Not valid JSON: ' + (e && e.message), 'error');
      return;
    }
    if (!parsed || typeof parsed !== 'object') {
      setStatus('Expected a JSON object.', 'error');
      return;
    }
    if (!Array.isArray(parsed.rules)) parsed.rules = [];
    if (!Array.isArray(parsed.exclusions)) parsed.exclusions = [];
    if (!Array.isArray(parsed.favorites)) parsed.favorites = [];
    config = parsed;
    if (await save()) {
      renderRules();
      $('exclusions').value = config.exclusions.join('\n');
      setStatus('Imported ' + config.rules.length + ' rules.', 'info');
    }
  });

  $('resetDefaults').addEventListener('click', async () => {
    if (!confirm('Reset all settings, rules, and exclusions to defaults?')) return;
    config = defaults();
    if (await save()) {
      renderRules();
      $('exclusions').value = config.exclusions.join('\n');
      setStatus('Reset to defaults.', 'info');
    }
  });
}

document.addEventListener('DOMContentLoaded', () => {
  wire();
  load().catch(() => setStatus('Could not load configuration.', 'error'));
});
