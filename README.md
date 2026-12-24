# Tab Color Changer

A Chrome MV3 extension that tints web pages. Two jobs, one tool:

- **Comfort** — a translucent layer over the page so long reading is easier on the eyes,
  without relaying out the document.
- **Identity** — a solid fill so you can tell a work tab from a personal tab from a
  research tab at a glance, including before you switch to it.

No build step, no dependencies, no network access. Load the folder as an unpacked
extension and it runs.

## Install

1. `git clone https://github.com/nyimbi/tab-color.git` (or download the ZIP from the repo
   page).
2. Open `chrome://extensions`, turn on **Developer mode** (top right).
3. **Load unpacked** → select the `tab_color` folder.
4. Pin the icon. Visit any article, click the icon, press **Apply**.

That is the first success. To get it back off: **Reset** in the popup, or turn the
extension off in `chrome://extensions`.

## Using the popup

The two big buttons pick the technique, and the technique *is* the mode — the popup
derives its labels from what it is actually applying, so it can't claim to be in a mode
it isn't.

| | Comfort | Identity |
| --- | --- | --- |
| How it paints | translucent overlay above the page | background fill behind the text |
| What it touches | nothing on the page — a tint on top | the page's background, text colour and background image |
| What it can disturb | readability, if the tint is too strong | a page that depends on its own colours |
| Controls | scheme, colour, opacity | colour |

- **Schemes** — Sepia, Dim, Solarized, Nord, Mint, Rose, High contrast. Each carries its
  own colour, default opacity, text colour and blend mode.
- **Opacity** — overlay strength only. Identity always fills solid.
- **Contrast readout** — live WCAG ratio for the current settings, measured against the
  page you are on. See [Contrast](#contrast).
- **Text spacing** — widens line, letter and word spacing (WCAG 1.4.12) on prose
  elements.
- **Reduce motion** — flattens animations and transitions.
- **Signal in tab strip** — also colours the tab-group pill and stamps a dot on the
  favicon, so colours are readable without switching to the tab.
- **Apply** — paints this page. On a grouped tab it walks the palette in tab order, so no
  two tabs in the group end up the same colour. **Reset** removes the style from this tab.
- **★ Save / Remove** — stores the colour currently in the picker as a favorite (up to 12,
  the oldest is dropped). Favorited swatches are marked in the grid; **Remove** un-saves.

A colour chosen in the popup sticks to that tab and beats any rule, so a manual pick
isn't undone by the next navigation. Per-tab colours live in `chrome.storage.session`:
they survive reloads and tab switches, and are gone when you quit the browser.

## Rules and exclusions

Options → **Tab Color Changer — Rules** (or right-click the toolbar icon → Options).

**Rules** match a URL and apply a scheme to it. Columns: enabled, name, pattern, match
type, scheme, mode, priority. A rule may also carry `color`, `opacity`, `textSpacing`,
`reducedMotion`, `contrastGuard` and `tabStripSignal` overrides; the table exposes the
three that matter most. Match types:

- `domain` — `news.ycombinator.com` matches that host and its subdomains, and nothing
  that merely ends with the same characters (`a.com.evil.net` does not match `a.com`).
- `glob` — `*://*.gov/*`, `https://example.com/*`. `*` spans any characters, `?` one.
- `regex` — a pattern starting with `re:`, or anything containing regex metacharacters.

When several rules match: **priority descending → specificity (domain > glob > regex) →
order in the list**. One example rule (`developer.mozilla.org` → Dim) ships disabled so the
table isn't empty on first open. **Test a URL…** runs the real matcher and tells you which
rule wins and why.

**Exclusions** are checked first and win over everything — a matching site is never
tinted. Defaults cover banking, government, military, health, PayPal and checkout paths.
Patterns are anchored on the **host**, so `*.gov` excludes hosts ending in `.gov` while
`*://*/*health*` catches a `/health` path.

Everything is one JSON document (`chrome.storage.local.tccConfig`): **Export** and
**Import** move it between machines, **Reset to defaults** discards it.

## Keyboard

| Keys | Command |
| --- | --- |
| `Alt+Shift+C` | Cycle the active tab through the 8-colour palette |
| `Alt+Shift+1` / `2` | Apply favorite 1 / 2 |
| `Alt+Shift+R` | Reset the active tab |
| — | Favorite 3 / 4, unbound: assign them on `chrome://extensions/shortcuts` |

Chrome registers only four `suggested_key` entries per manifest, and the four above take
them, so favorites 3 and 4 ship declared but keyless.

## How it works

```
manifest.json
  ├─ content_scripts: shared.js + content.js  @ document_start, top frame only
  └─ service_worker:  background.js           (importScripts shared.js)

shared.js    all colour math, scheme table, rule matching, WCAG logic.
             Pure: no DOM, no chrome.*. Loaded by every other entry point.
content.js   the only thing that paints. Injects the overlay or the style block,
             samples page colours, watches SPA navigation.
background.js per-tab style memory, tab-group pills, favicon decoration,
             keyboard commands, popup messaging.
popup.js     the per-tab controls.
options.js   the rules and exclusions editor.
```

Painting a page:

1. `content.js` reads `tccConfig`, bails on an exclusion or `autoApply: false`.
2. It asks the worker for this tab's manual style. The worker is a service worker and may
   be asleep, so a rule-driven paint goes out at 150 ms and a reply that arrives later
   corrects it — while a reply from a superseded request is discarded instead of
   overwriting the newer decision.
3. With no manual style, `pickRule(rules, url)` → `styleFrom(rule, settings)` merges
   rule-over-global settings into one concrete instruction, and `render()` applies it.
4. If the tab-strip signal is on, the content script reports what it applied, and the
   worker maps that hex to one of Chrome's nine group colours and stamps the favicon.

Single-page apps are caught by a `popstate`/`hashchange` listener plus an 800 ms href
poll — a content script cannot intercept the page's own `history.pushState` calls, since
they run through separate wrappers over the same object.

The overlay is a fixed, top-most element with `all: initial`, `pointer-events: none` and
a **closed** shadow root: the inline styles stop page selectors reaching it, the shadow
root stops page CSS reaching the layer, and nothing about it is scrollable or clickable.

## Contrast

The guardrail is the reason this extension is safe to leave on.

- Identity picks black or white text against the fill automatically, by WCAG relative
  luminance.
- The overlay tints text *and* background, so both ends of the ratio move. `findSafeAlpha`
  steps opacity down on a 5% grid until the pair clears **4.5:1** (AA normal text).
- Overlays blend with `multiply`, not `normal`. A normal-blended layer drags dark text
  toward mid-grey and destroys contrast; multiply leaves black text black.
- When even the 15% floor cannot reach 4.5:1, it says so — `cannot reach 4.5:1 even at
  15%; pick a darker colour` — rather than reporting a hopeless page as fixed.

The popup readout measures the same pair the guardrail will see, by asking the page for
its own text and background with the extension's injected styles switched off. Where it
can't reach the page, the number is labelled `(scheme on white)` instead of passing a
guess off as a measurement.

## Known limits

- **Blocked pages.** No extension can inject into `chrome://`, `about:`, `view-source:`,
  `devtools:`, `edge://`, `brave:` or the Chrome Web Store. The popup says so rather than
  appearing to succeed.
- **Iframes are top-frame only.** The overlay covers iframe content because it sits above
  the whole viewport, but a background *fill* paints around an iframe, so a page whose
  real content lives in frames keeps its own colours there. The readout marks such a
  sample `(top frame only)`.
- **Pages that fight back.** A site using its own `!important` rules on the elements the
  extension styles can win in places. The overlay is unaffected; the fill and text-spacing
  rules are the ones that can be out-specified.
- **Per-tab colours do not survive a browser restart** — session storage by design.
  Anything you want permanent belongs in a rule.
- **Text spacing is deliberately narrow.** Paragraphs, list items, quotations and similar
  prose elements, not every `div` and `span` — relaying out every box wrecks navigation
  and tables. Authors can opt an element out with `data-tcc-spacing="off"`.

## Development

```sh
npm test
```

115 assertions, no framework. `tests/run.js` loads each suite into its own `vm` context
with hand-rolled DOM and `chrome.*` stubs and runs the **real** source files, so
`shared.js`, `content.js`, `background.js` and `popup.js` are executed, not reimplemented.
A few things the harnesses deliberately check: every `$('id')` referenced in `popup.js`
must exist in `popup.html`, and the DOM stubs seed `disabled`/`hidden` from the actual
markup so a control can't be tested in a state it never ships in.

To see the extension in a browser, reload it at `chrome://extensions` after editing —
content scripts reload on the next page load, and `background.js` needs the extension
reload itself.

## Privacy

Everything stays local. No fetch/XHR, no analytics, no remote code, no content scripts
in frames. Storage is `chrome.storage.local` for the config and
`chrome.storage.session` for per-tab colours, both readable only by this extension.
`<all_urls>` and `scripting` are required because the feature is "tint any page you
visit" and the favicon dot is drawn by injecting a self-contained function into the tab.

## License

MIT — see [LICENSE](LICENSE). Copyright 2026 Nyimbi Odero. Do whatever you like with it,
including selling derivatives; no warranty is offered, and the attribution notice has to
travel with substantial copies.
