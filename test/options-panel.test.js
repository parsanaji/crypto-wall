import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatUsdShort } from '../src/format.js';
import {
  PANEL_KEY,
  createOptionsPanel,
  foldedState,
  isTypingTarget,
  panelKeyAction,
  panelModel,
  readFolds,
  writeFolds,
} from '../src/options-panel.js';
import { DEFAULT_OPTIONS, WHALE_MIN_USD, createOptionsStore } from '../src/options.js';
import { fakeDoc, find, findAll } from './helpers/fake-dom.js';

const WALL = { title: 'Wall', items: [{ kind: 'switch', key: 'tabPrice', label: 'Price in the browser tab' }] };

test('a switch shows its label and whether the option is on', () => {
  assert.deepEqual(panelModel([WALL], DEFAULT_OPTIONS), [
    { title: 'Wall', items: [{ kind: 'switch', key: 'tabPrice', label: 'Price in the browser tab', checked: true }] },
  ]);
  assert.equal(panelModel([WALL], { ...DEFAULT_OPTIONS, tabPrice: false })[0].items[0].checked, false);
});

test('a choice is one chip per allowed value, with its text, the chosen one pressed', () => {
  const sections = [
    {
      title: 'Chart',
      items: [{ kind: 'choice', key: 'whaleMinUsd', label: 'Whale size', format: formatUsdShort }],
    },
  ];
  const [chart] = panelModel(sections, { ...DEFAULT_OPTIONS, whaleMinUsd: 250000 });
  const [choice] = chart.items;
  assert.equal(choice.kind, 'choice');
  assert.equal(choice.key, 'whaleMinUsd');
  assert.equal(choice.label, 'Whale size');
  assert.equal(choice.enabled, true);
  assert.deepEqual(
    choice.chips,
    WHALE_MIN_USD.map((value) => ({ value, text: formatUsdShort(value), pressed: value === 250000 })),
  );
  assert.deepEqual(
    choice.chips.map((chip) => chip.text),
    ['$25K', '$50K', '$100K', '$250K', '$500K', '$1M', '$2.5M', '$5M'],
  );
});

test('the trend line is a choice of words with no switch: Off 1H 4H 24H 7D 30D, 24H pressed', () => {
  const format = (value) => (value === 'off' ? 'Off' : value.toUpperCase());
  const item = { kind: 'choice', key: 'trendLine', label: 'Trend line', format };
  const [section] = panelModel([{ title: 'Wall', items: [item] }], DEFAULT_OPTIONS);
  assert.equal(section.items[0].enabled, true);
  assert.deepEqual(
    section.items[0].chips.map(({ value, text, pressed }) => [value, text, pressed]),
    [
      ['off', 'Off', false],
      ['1h', '1H', false],
      ['4h', '4H', false],
      ['24h', '24H', true],
      ['7d', '7D', false],
      ['30d', '30D', false],
    ],
  );
  const [off] = panelModel([{ title: 'Wall', items: [item] }], { ...DEFAULT_OPTIONS, trendLine: 'off' });
  assert.deepEqual(off.items[0].chips.filter((chip) => chip.pressed).map((chip) => chip.value), ['off']);
});

test('a choice without a format shows the plain value', () => {
  const [section] = panelModel([{ title: 'Wall', items: [{ kind: 'choice', key: 'rotateSeconds', label: 'Every' }] }], DEFAULT_OPTIONS);
  assert.deepEqual(
    section.items[0].chips.map(({ text, pressed }) => [text, pressed]),
    [
      ['15', false],
      ['30', true],
      ['60', false],
      ['120', false],
    ],
  );
});

test('a choice greys out while the switch it depends on is off', () => {
  const sections = [
    {
      title: 'Chart',
      items: [
        { kind: 'switch', key: 'whalePops', label: 'Whale pops' },
        { kind: 'choice', key: 'whaleMinUsd', label: 'Smallest', format: formatUsdShort, enabledBy: 'whalePops' },
      ],
    },
  ];
  assert.equal(panelModel(sections, DEFAULT_OPTIONS)[0].items[1].enabled, false);
  assert.equal(panelModel(sections, { ...DEFAULT_OPTIONS, whalePops: true })[0].items[1].enabled, true);
});

test('a custom item passes through with its render function', () => {
  const render = () => null;
  assert.deepEqual(panelModel([{ title: 'Alerts', items: [{ kind: 'custom', render }] }], DEFAULT_OPTIONS), [
    { title: 'Alerts', items: [{ kind: 'custom', render }] },
  ]);
});

test('only controls for real options are shown, and a section with none is left out', () => {
  const sections = [
    WALL,
    {
      title: 'Broken',
      items: [
        { kind: 'switch', key: 'nope', label: 'Not an option' },
        { kind: 'switch', key: 'whaleMinUsd', label: 'Not on or off' },
        { kind: 'choice', key: 'sound', label: 'On or off is a switch' },
        { kind: 'choice', key: 'toString', label: 'Not an option' },
        { kind: 'custom', label: 'No render' },
        { kind: 'slider', key: 'rotateSeconds', label: 'Unknown kind' },
        null,
      ],
    },
    { title: 'Empty', items: [] },
    { title: 'No list' },
  ];
  assert.deepEqual(
    panelModel(sections, DEFAULT_OPTIONS).map((section) => section.title),
    ['Wall'],
  );
});

test('the model reads bad option values as their defaults', () => {
  assert.equal(panelModel([WALL], { tabPrice: 'yes' })[0].items[0].checked, true);
  assert.equal(panelModel([WALL], null)[0].items[0].checked, true);
});

test('text fields are typing targets; buttons, the page and nothing are not', () => {
  for (const tagName of ['INPUT', 'TEXTAREA', 'SELECT', 'input']) assert.equal(isTypingTarget({ tagName }), true, tagName);
  assert.equal(isTypingTarget({ tagName: 'DIV', isContentEditable: true }), true);
  for (const target of [{ tagName: 'BUTTON' }, { tagName: 'BODY' }, { tagName: 'DIV', isContentEditable: false }, null, undefined, {}]) {
    assert.equal(isTypingTarget(target), false, JSON.stringify(target));
  }
});

const key = (value, target = { tagName: 'BODY' }) => ({ key: value, target });
const field = { tagName: 'INPUT' };

test('Esc closes an open panel and does nothing else; with the panel shut it goes on to the wall', () => {
  assert.equal(panelKeyAction(key('Escape'), true), 'close');
  assert.equal(panelKeyAction(key('Escape', field), true), 'close');
  assert.equal(panelKeyAction(key('Escape'), false), null);
});

test('O opens or closes the panel, in either case', () => {
  assert.equal(panelKeyAction(key('o'), false), 'toggle');
  assert.equal(panelKeyAction(key('O'), true), 'toggle');
});

test('keys typed into a text field never reach the wall shortcuts', () => {
  for (const value of ['o', 'f', 'c', '1', '+', '0', 'Enter']) {
    assert.equal(panelKeyAction(key(value, field), true), 'ignore', value);
  }
  assert.equal(panelKeyAction(key('f', { tagName: 'P', isContentEditable: true }), false), 'ignore');
});

test('every other key goes on to the wall', () => {
  for (const value of ['f', 'F', 'c', '1', '+', '0', 'b']) {
    assert.equal(panelKeyAction(key(value), true), null, value);
    assert.equal(panelKeyAction(key(value), false), null, value);
    assert.equal(panelKeyAction(key(value), true, false), null, value);
  }
});

// A button inside the open panel (a switch, a chip, a fold button, a coin result) has the key: the
// wall's shortcuts must not act behind the panel, and Space and Enter must still press the button.
const button = { tagName: 'BUTTON' };

test('with focus on a control inside the open panel, keys stay with that control', () => {
  for (const value of ['h', 'H', 'v', 'r', 'm', 'a', 'w', 'f', 'c', 'b', '1', '6', '+', '-', '0', ' ', 'Enter', 'Tab', 'ArrowDown']) {
    assert.equal(panelKeyAction(key(value, button), true, true), 'ignore', value);
  }
});

test('inside the open panel Esc still closes it, and O too unless typing in a field', () => {
  assert.equal(panelKeyAction(key('Escape', button), true, true), 'close');
  assert.equal(panelKeyAction(key('o', button), true, true), 'toggle');
  assert.equal(panelKeyAction(key('O', button), true, true), 'toggle');
  assert.equal(panelKeyAction(key('o', field), true, true), 'ignore');
  assert.equal(panelKeyAction(key('Escape', field), true, true), 'close');
});

test('a closed panel never holds a key back, whatever had focus', () => {
  for (const value of ['h', 'v', '1', ' ']) assert.equal(panelKeyAction(key(value, button), false, true), null, value);
});

test('the typing flag can be given instead of the target', () => {
  assert.equal(panelKeyAction({ key: 'h', typing: true }, false), 'ignore');
  assert.equal(panelKeyAction({ key: 'h', typing: false, target: field }, false), null);
  assert.equal(panelKeyAction({ key: 'o', typing: false }, false), 'toggle');
});

// ---- Folding sections. The panel has five sections, too tall for a 1080p screen: each title folds
// its items, and the folded state is saved in this browser.

// A section description as main.js gives it: Alerts, Coins and Holdings start folded.
const SECTIONS = [
  { title: 'Wall', items: [{ kind: 'switch', key: 'tabPrice', label: 'Price in the browser tab' }] },
  { title: 'Chart', items: [{ kind: 'switch', key: 'highLow', label: 'High/low marks' }] },
  { title: 'Alerts', folded: true, items: [{ kind: 'switch', key: 'alertSound', label: 'Chime' }] },
  { title: 'Coins', folded: true, items: [{ kind: 'custom', render: () => null }] },
  { title: 'Holdings', folded: true, items: [{ kind: 'switch', key: 'holdingsShown', label: 'Show holdings' }] },
];
const DEFAULT_FOLDS = { Wall: false, Chart: false, Alerts: true, Coins: true, Holdings: true };

function memoryStorage(initial = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (key) => (data.has(key) ? data.get(key) : null),
    setItem: (key, value) => data.set(key, String(value)),
  };
}

const throwingStorage = {
  getItem() {
    throw new Error('blocked');
  },
  setItem() {
    throw new Error('blocked');
  },
};

test('the folded state is saved under its own key', () => {
  assert.equal(PANEL_KEY, 'crypto-wall.panel');
});

test('defaults come from the description: a section folds when it says folded', () => {
  assert.deepEqual(foldedState(SECTIONS, {}), DEFAULT_FOLDS);
});

test('a saved true or false wins per section; anything else is that section\'s default', () => {
  assert.deepEqual(foldedState(SECTIONS, { Wall: true, Coins: false, Holdings: 'yes', Extra: true }), {
    ...DEFAULT_FOLDS,
    Wall: true,
    Coins: false,
  });
});

test('a broken saved state means the defaults', () => {
  for (const saved of [null, undefined, 'Wall', 3, ['Wall'], true]) assert.deepEqual(foldedState(SECTIONS, saved), DEFAULT_FOLDS);
});

test('readFolds: the saved object, or an empty one for nothing, bad JSON, no storage or a storage that throws', () => {
  assert.deepEqual(readFolds(memoryStorage({ [PANEL_KEY]: '{"Wall":true}' })), { Wall: true });
  assert.deepEqual(readFolds(memoryStorage()), {});
  assert.deepEqual(readFolds(memoryStorage({ [PANEL_KEY]: '{oops' })), {});
  assert.deepEqual(readFolds(memoryStorage({ [PANEL_KEY]: '[1,2]' })), {});
  assert.deepEqual(readFolds(null), {});
  assert.deepEqual(readFolds(throwingStorage), {});
});

test('writeFolds saves the state as JSON; no storage or one that throws only returns false', () => {
  const storage = memoryStorage();
  assert.equal(writeFolds(storage, { Wall: false, Alerts: true }), true);
  assert.deepEqual(JSON.parse(storage.data.get(PANEL_KEY)), { Wall: false, Alerts: true });
  assert.equal(writeFolds(null, { Wall: true }), false);
  assert.equal(writeFolds(throwingStorage, { Wall: true }), false);
});

// ---- The panel in a fake document.
function panelSetup({ sections = SECTIONS, storage = memoryStorage(), keepOpen } = {}) {
  const doc = fakeDoc();
  const store = createOptionsStore({ storage: null });
  const errors = [];
  const panel = createOptionsPanel({
    doc,
    store,
    sections,
    storage,
    ...(keepOpen === undefined ? {} : { keepOpen }),
    logger: { error: (...args) => errors.push(args) },
  });
  const sectionNodes = findAll(panel.panel, 'options-section');
  const byTitle = (title) => {
    const node = sectionNodes.find((section) => find(section, 'options-fold-text').textContent === title);
    return { node, button: find(node, 'options-fold'), items: find(node, 'options-items') };
  };
  return { doc, store, storage, panel, byTitle, sectionNodes, errors };
}

test('each section title is a button that says whether its items show, and which element they are', () => {
  const { byTitle, sectionNodes } = panelSetup();
  assert.equal(sectionNodes.length, 5);
  for (const title of ['Wall', 'Chart', 'Alerts', 'Coins', 'Holdings']) {
    const { node, button, items } = byTitle(title);
    const heading = find(node, 'options-title');
    assert.equal(heading.tag, 'h2');
    assert.equal(button.parent, heading);
    assert.equal(button.tag, 'button');
    assert.equal(button.type, 'button');
    assert.ok(items.id !== '');
    assert.equal(button.getAttribute('aria-controls'), items.id);
    assert.equal(node.getAttribute('aria-labelledby'), heading.id);
    assert.ok(find(button, 'options-chevron') !== null);
    assert.equal(find(button, 'options-chevron').getAttribute('aria-hidden'), 'true');
  }
});

test('by default Wall and Chart are open; Alerts, Coins and Holdings are folded and hidden', () => {
  const { byTitle } = panelSetup();
  for (const [title, folded] of Object.entries(DEFAULT_FOLDS)) {
    const { button, items } = byTitle(title);
    assert.equal(button.getAttribute('aria-expanded'), String(!folded), title);
    // hidden takes the items out of the tab order and away from screen readers.
    assert.equal(items.hidden, folded, title);
  }
  // The items are still built, so a section that unfolds shows its controls as they are.
  assert.ok(find(byTitle('Holdings').items, 'options-switch') !== null);
});

test('a click on a title folds or unfolds its items and saves every section\'s state', () => {
  const { byTitle, storage } = panelSetup();
  const alerts = byTitle('Alerts');
  alerts.button.fire('click');
  assert.equal(alerts.items.hidden, false);
  assert.equal(alerts.button.getAttribute('aria-expanded'), 'true');
  assert.deepEqual(JSON.parse(storage.data.get(PANEL_KEY)), { ...DEFAULT_FOLDS, Alerts: false });
  const wall = byTitle('Wall');
  wall.button.fire('click');
  assert.equal(wall.items.hidden, true);
  assert.equal(wall.button.getAttribute('aria-expanded'), 'false');
  assert.deepEqual(JSON.parse(storage.data.get(PANEL_KEY)), { ...DEFAULT_FOLDS, Alerts: false, Wall: true });
  alerts.button.fire('click');
  assert.equal(alerts.items.hidden, true);
});

test('the saved state is read when the panel is built', () => {
  const storage = memoryStorage({ [PANEL_KEY]: JSON.stringify({ Wall: true, Coins: false }) });
  const { byTitle } = panelSetup({ storage });
  assert.equal(byTitle('Wall').items.hidden, true);
  assert.equal(byTitle('Chart').items.hidden, false);
  assert.equal(byTitle('Coins').items.hidden, false);
  assert.equal(byTitle('Alerts').items.hidden, true);
});

test('a broken saved state, no storage or a storage that throws: the defaults, and folding still works', () => {
  for (const storage of [memoryStorage({ [PANEL_KEY]: 'nonsense' }), null, throwingStorage]) {
    const { byTitle } = panelSetup({ storage });
    assert.equal(byTitle('Alerts').items.hidden, true);
    assert.equal(byTitle('Wall').items.hidden, false);
    byTitle('Alerts').button.fire('click');
    assert.equal(byTitle('Alerts').items.hidden, false);
  }
});

test('a folded custom section still gets its refresh calls', () => {
  const calls = [];
  const sections = [
    { title: 'Wall', items: [{ kind: 'switch', key: 'tabPrice', label: 'Price in the browser tab' }] },
    {
      title: 'Alerts',
      folded: true,
      items: [{ kind: 'custom', render: ({ doc }) => ({ element: doc.createElement('div'), refresh: (options) => calls.push(options.tabPrice) }) }],
    },
  ];
  const { store, byTitle, panel } = panelSetup({ sections });
  assert.equal(byTitle('Alerts').items.hidden, true);
  const before = calls.length;
  store.set('tabPrice', false);
  assert.equal(calls.length, before + 1);
  assert.equal(calls.at(-1), false);
  panel.open();
  assert.equal(calls.length, before + 2);
});

test('opened from the keyboard, focus goes to the first section title', () => {
  const { doc, panel, byTitle } = panelSetup();
  panel.open({ byKeyboard: true });
  assert.equal(doc.activeElement, byTitle('Wall').button);
});

// ---- A press outside closes the panel, unless keepOpen says the press belongs to something that
// lies above it (an alert banner: the press dismisses the banner and the panel stays).
test('a press outside closes the panel; one inside it or on the gear does not', () => {
  const { doc, panel } = panelSetup();
  const page = doc.createElement('div');
  doc.body.append(page);
  panel.open();
  doc.dispatch('pointerdown', { target: find(panel.panel, 'options-fold') });
  doc.dispatch('pointerdown', { target: panel.gear });
  assert.equal(panel.isOpen(), true);
  doc.dispatch('pointerdown', { target: page });
  assert.equal(panel.isOpen(), false);
});

test('a press that keepOpen claims leaves the panel open', () => {
  let banner = null;
  const seen = [];
  const { doc, panel } = panelSetup({
    keepOpen: (target) => {
      seen.push(target);
      return target === banner;
    },
  });
  banner = doc.createElement('button');
  const page = doc.createElement('div');
  doc.body.append(banner, page);
  panel.open();
  doc.dispatch('pointerdown', { target: banner });
  assert.equal(panel.isOpen(), true);
  assert.deepEqual(seen, [banner]);
  doc.dispatch('pointerdown', { target: page });
  assert.equal(panel.isOpen(), false);
});

test('a keepOpen that throws counts as no: the panel closes as before', () => {
  const { doc, panel } = panelSetup({
    keepOpen: () => {
      throw new Error('broken');
    },
  });
  panel.open();
  doc.dispatch('pointerdown', { target: doc.body });
  assert.equal(panel.isOpen(), false);
});
