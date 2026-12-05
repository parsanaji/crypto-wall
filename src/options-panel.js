// The options panel: the round gear button left of the fullscreen button, and the glass panel it
// opens at the bottom right. The caller describes the sections; only the controls it lists are
// built, so the panel never offers a feature that does not exist yet. The panel owns its own two
// elements; view.js stays the owner of the wall, chart-view.js of the chart box.
//
// A sections description, in the panel's order (`folded: true` folds a section until the visitor
// opens it):
//   [{ title: 'Wall', folded: false, items: [
//      { kind: 'switch', key: 'tabPrice', label: 'Price in the browser tab' },
//      { kind: 'choice', key: 'whaleMinUsd', label: 'Smallest', format: formatUsdShort, enabledBy: 'whalePops' },
//      { kind: 'custom', render: ({ doc, store }) => ({ element, refresh(options) {} }) },
//   ] }]
// A switch is an on/off option; a choice is one chip per allowed value (from options.js), with an
// optional `format` for the chip text and an optional `enabledBy` switch that greys it out while
// off; a custom item brings its own element (render may also return the element alone), and its
// refresh, if any, runs on every options change and each time the panel opens, folded or not.
//
// Each section's title is a button that folds or unfolds its items (hidden: out of the tab order and
// away from screen readers), so the five sections fit a short screen. Which sections are folded is
// saved in this browser under `crypto-wall.panel` (title -> true for folded) and read when the panel
// is built; anything unreadable means the description's defaults. A press outside the panel closes
// it, unless the injected keepOpen(target) claims it (main.js: an alert banner, which lies above the
// panel and is dismissed by that press).
//
// panelModel, isTypingTarget, panelKeyAction and the folded state (foldedState, readFolds,
// writeFolds) are pure and tested; the DOM part only follows them. The document and the storage are
// injected.
import { OPTION_VALUES, isOptionKey, normalizeOptions } from './options.js';

const PANEL_ID = 'options-panel';
export const PANEL_KEY = 'crypto-wall.panel';

// Sliders, in the fullscreen icon's stroke style.
const GEAR_SVG =
  '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" ' +
  'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
  '<path d="M4 6h9M17 6h3M4 12h3M11 12h9M4 18h11M19 18h1"/>' +
  '<circle cx="15" cy="6" r="2"/><circle cx="9" cy="12" r="2"/><circle cx="17" cy="18" r="2"/></svg>';

// A section title's chevron: points down while the section is open, right while it is folded.
const CHEVRON_SVG =
  '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" ' +
  'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>';

const isSwitchKey = (key) => isOptionKey(key) && OPTION_VALUES[key].every((value) => typeof value === 'boolean');
const isChoiceKey = (key) => isOptionKey(key) && !isSwitchKey(key);

function modelItem(item, options) {
  if (item === null || typeof item !== 'object') return [];
  if (item.kind === 'switch' && isSwitchKey(item.key)) {
    return [{ kind: 'switch', key: item.key, label: item.label, checked: options[item.key] }];
  }
  if (item.kind === 'choice' && isChoiceKey(item.key)) {
    const format = typeof item.format === 'function' ? item.format : String;
    return [
      {
        kind: 'choice',
        key: item.key,
        label: item.label,
        enabled: item.enabledBy === undefined || options[item.enabledBy] === true,
        chips: OPTION_VALUES[item.key].map((value) => ({
          value,
          text: format(value),
          pressed: value === options[item.key],
        })),
      },
    ];
  }
  if (item.kind === 'custom' && typeof item.render === 'function') return [{ kind: 'custom', render: item.render }];
  return [];
}

// What the panel shows for these options: sections with their controls' current state. Items for
// unknown options or kinds are dropped, and so is a section left with nothing in it. The shape
// depends only on the description, never on the values, so the DOM built from the first model can
// be updated in place from every later one.
export function panelModel(sections, options) {
  const values = normalizeOptions(options);
  return sections
    .map((section) => ({
      title: section.title,
      items: (Array.isArray(section.items) ? section.items : []).flatMap((item) => modelItem(item, values)),
    }))
    .filter((section) => section.items.length > 0);
}

// ---- Folded sections.

const isPlainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

// What was saved: a plain object (title -> true or false), or an empty one when nothing readable
// was saved, there is no storage, or the storage throws.
export function readFolds(storage) {
  if (!storage) return {};
  try {
    const raw = storage.getItem(PANEL_KEY);
    const saved = typeof raw === 'string' ? JSON.parse(raw) : null;
    return isPlainObject(saved) ? saved : {};
  } catch {
    return {};
  }
}

// Saves the state; false when there is no storage or it refuses.
export function writeFolds(storage, state) {
  if (!storage) return false;
  try {
    storage.setItem(PANEL_KEY, JSON.stringify(state));
    return true;
  } catch {
    return false;
  }
}

// Each section's title -> whether it is folded: the saved true or false where there is one, else the
// description's `folded` (off when left out). A saved state that is not an object counts as none.
export function foldedState(sections, saved) {
  const known = isPlainObject(saved) ? saved : {};
  const state = {};
  for (const section of Array.isArray(sections) ? sections : []) {
    if (section === null || typeof section !== 'object' || typeof section.title !== 'string') continue;
    const value = known[section.title];
    state[section.title] = typeof value === 'boolean' ? value : section.folded === true;
  }
  return state;
}

// Text fields own the letter and digit keys while they have focus.
export function isTypingTarget(target) {
  if (target === null || typeof target !== 'object') return false;
  if (target.isContentEditable === true) return true;
  const tag = typeof target.tagName === 'string' ? target.tagName.toUpperCase() : '';
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
}

// The panel's say over a key press, before the wall's shortcuts (keys.js asks first): 'close' (Esc
// while open: that press does nothing else), 'ignore' (typed into a text field, or pressed on a
// control inside the open panel), 'toggle' (O), or null to let the wall handle it. `event` is
// { key, target }, or { key, typing } with typing already worked out (isTypingTarget); `inside`
// says the key's target is inside the panel. While the panel is open, a key pressed on one of its
// switches, chips or buttons belongs to that control (Space and Enter press it; nothing here stops
// them): it never reaches the wall's shortcuts, so H typed on a switch does not hide the holdings.
export function panelKeyAction(event, isOpen, inside = false) {
  if (event.key === 'Escape') return isOpen ? 'close' : null;
  const typing = typeof event.typing === 'boolean' ? event.typing : isTypingTarget(event.target);
  if (typing) return 'ignore';
  if (event.key === 'o' || event.key === 'O') return 'toggle';
  if (isOpen && inside === true) return 'ignore';
  return null;
}

// Builds the gear and the panel, placed just before `before` (the fullscreen button) so the Tab
// order runs gear, panel, fullscreen. onOpenChange(open) runs after every open and close. `storage`
// keeps the folded sections (null: they start as described each time); keepOpen(target) says that a
// press outside the panel belongs to something that must not close it.
export function createOptionsPanel({
  doc,
  store,
  sections,
  storage = null,
  keepOpen = () => false,
  before = null,
  onOpenChange = () => {},
  logger = console,
}) {
  function element(tag, className, text) {
    const node = doc.createElement(tag);
    node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  let labelCount = 0;
  const nextId = (kind = 'label') => {
    labelCount += 1;
    return `${PANEL_ID}-${kind}-${labelCount}`;
  };

  function buildSwitch(item) {
    const button = element('button', 'options-switch');
    button.type = 'button';
    button.setAttribute('role', 'switch');
    const track = element('span', 'options-track');
    track.setAttribute('aria-hidden', 'true');
    track.append(element('span', 'options-knob'));
    button.append(element('span', 'options-label', item.label), track);
    // The whole row is the button, so a click anywhere on it flips the option.
    button.addEventListener('click', () => store.set(item.key, !store.get()[item.key]));
    return { node: button, sync: (model) => button.setAttribute('aria-checked', String(model.checked)) };
  }

  function buildChoice(item) {
    const row = element('div', 'options-choice');
    const label = element('span', 'options-label', item.label);
    label.id = nextId();
    const group = element('div', 'chip-group');
    group.setAttribute('role', 'group');
    group.setAttribute('aria-labelledby', label.id);
    const chips = item.chips.map((chip) => {
      const button = element('button', 'chip', chip.text);
      button.type = 'button';
      button.addEventListener('click', () => store.set(item.key, chip.value));
      return button;
    });
    group.append(...chips);
    row.append(label, group);
    return {
      node: row,
      sync(model) {
        row.classList.toggle('is-disabled', !model.enabled);
        model.chips.forEach((chip, index) => {
          chips[index].setAttribute('aria-pressed', String(chip.pressed));
          chips[index].disabled = !model.enabled;
        });
      },
    };
  }

  // A custom item that throws or returns nothing costs only itself.
  function buildCustom(item) {
    let made = null;
    try {
      made = item.render({ doc, store });
    } catch (error) {
      logger.error('[crypto-wall] an options section could not be built:', error);
    }
    const node = made !== null && typeof made === 'object' && 'nodeType' in made ? made : (made?.element ?? null);
    const refresh = typeof made?.refresh === 'function' ? made.refresh : null;
    return {
      node,
      sync(model, options) {
        if (refresh === null) return;
        try {
          refresh(options);
        } catch (error) {
          logger.error('[crypto-wall] an options section could not be refreshed:', error);
        }
      },
    };
  }

  const BUILDERS = { switch: buildSwitch, choice: buildChoice, custom: buildCustom };

  const gear = element('button', 'control options-button');
  gear.type = 'button';
  gear.setAttribute('aria-label', 'Options');
  gear.setAttribute('aria-expanded', 'false');
  gear.setAttribute('aria-controls', PANEL_ID);
  gear.title = 'Options (O)';
  gear.innerHTML = GEAR_SVG;

  const panel = element('div', 'options');
  panel.id = PANEL_ID;
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-label', 'Options');
  panel.tabIndex = -1;

  // Which sections are folded, by title; every change is saved whole.
  const folds = foldedState(sections, readFolds(storage));

  // A section: its title, a button that folds or unfolds the items under it (the small-caps title
  // look, a chevron at the right), then the items. A folded section's items are hidden.
  function buildSection(section) {
    const sectionNode = element('section', 'options-section');
    const title = element('h2', 'options-title');
    title.id = nextId();
    sectionNode.setAttribute('aria-labelledby', title.id);
    const items = element('div', 'options-items');
    items.id = nextId('items');
    const fold = element('button', 'options-fold');
    fold.type = 'button';
    fold.setAttribute('aria-controls', items.id);
    const chevron = element('span', 'options-chevron');
    chevron.setAttribute('aria-hidden', 'true');
    chevron.innerHTML = CHEVRON_SVG;
    fold.append(element('span', 'options-fold-text', section.title), chevron);
    title.append(fold);

    function paint() {
      const folded = folds[section.title] === true;
      items.hidden = folded;
      fold.setAttribute('aria-expanded', String(!folded));
    }
    // A button, so Enter and Space fold it too.
    fold.addEventListener('click', () => {
      folds[section.title] = folds[section.title] !== true;
      writeFolds(storage, folds);
      paint();
    });
    paint();
    sectionNode.append(title, items);
    return { node: sectionNode, items };
  }

  // One sync function per item, in model order.
  const syncs = [];
  for (const section of panelModel(sections, store.get())) {
    const { node, items } = buildSection(section);
    for (const item of section.items) {
      const built = BUILDERS[item.kind](item);
      if (built.node !== null) items.append(built.node);
      syncs.push(built.sync);
    }
    panel.append(node);
  }

  function sync(options) {
    const items = panelModel(sections, options).flatMap((section) => section.items);
    items.forEach((item, index) => syncs[index](item, options));
  }

  sync(store.get());
  store.subscribe((options) => sync(options));

  if (before !== null) before.before(gear, panel);
  else doc.body.append(gear, panel);

  let open = false;
  let openedByKeyboard = false;

  function setOpen(next) {
    open = next;
    panel.classList.toggle('is-open', next);
    gear.setAttribute('aria-expanded', String(next));
    onOpenChange(next);
  }

  // Opening moves focus into the panel: to its first control from the keyboard, else to the panel
  // itself, so a mouse user sees no focus ring but Tab still starts inside.
  function openPanel({ byKeyboard = false } = {}) {
    if (open) return;
    openedByKeyboard = byKeyboard;
    sync(store.get());
    setOpen(true);
    const first = panel.querySelector('button:not(:disabled), input, select, textarea');
    (byKeyboard && first !== null ? first : panel).focus({ preventScroll: true });
  }

  // Focus goes back to the gear when the panel was opened from the keyboard and the focus was in
  // it (or nowhere). A press outside closes without taking focus back from what was pressed.
  function closePanel({ restoreFocus = true } = {}) {
    if (!open) return;
    const active = doc.activeElement;
    const focusInside = active !== null && panel.contains(active);
    setOpen(false);
    if (restoreFocus && openedByKeyboard && (focusInside || active === doc.body || active === null)) {
      gear.focus({ preventScroll: true });
    } else if (focusInside) {
      active.blur();
    }
  }

  // A mouse click (detail > 0) drops the gear's focus, as the fullscreen button does, so it hides
  // with the idle timer. Keyboard activation (detail 0) keeps focus and its ring.
  gear.addEventListener('click', (event) => {
    const byKeyboard = event.detail === 0;
    if (open) closePanel({ restoreFocus: byKeyboard });
    else openPanel({ byKeyboard });
    if (!byKeyboard) gear.blur();
  });

  // A press claimed by keepOpen (an alert banner) is not a press on the page. One that throws
  // claims nothing.
  function claimed(target) {
    try {
      return keepOpen(target) === true;
    } catch {
      return false;
    }
  }

  // A press anywhere outside the panel and the gear closes it. Capture, so nothing on the page can
  // swallow the press first.
  doc.addEventListener(
    'pointerdown',
    (event) => {
      if (!open || panel.contains(event.target) || gear.contains(event.target) || claimed(event.target)) return;
      closePanel({ restoreFocus: false });
    },
    { capture: true },
  );

  return {
    gear,
    panel,
    isOpen: () => open,
    open: openPanel,
    close: closePanel,
    toggle(how) {
      if (open) closePanel(how);
      else openPanel(how);
    },
  };
}
