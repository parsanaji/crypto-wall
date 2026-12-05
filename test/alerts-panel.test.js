import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createAlerts, refusalText } from '../src/alerts.js';
import { EMPTY_TEXT, alertRows, createAlertsSection, defaultCoin, readAddRequest } from '../src/alerts-panel.js';
import { panelKeyAction } from '../src/options-panel.js';

const COINS = [
  { id: 'BTC-USD', symbol: 'BTC' },
  { id: 'SOL-USD', symbol: 'SOL' },
  { id: 'ZEC-USD', symbol: 'ZEC' },
];
const IDS = COINS.map((coin) => coin.id);

function counterIds() {
  let count = 0;
  return () => {
    count += 1;
    return `a${count}`;
  };
}

const makeAlerts = () => createAlerts({ coins: IDS, storage: null, makeId: counterIds() });

// ---- Pure parts.

test('the list runs in coin order, the highest level first, with a remove label naming both', () => {
  const rows = alertRows(
    [
      { id: 'a1', coin: 'SOL-USD', price: 56.38 },
      { id: 'a2', coin: 'BTC-USD', price: 44262.47 },
      { id: 'a3', coin: 'SOL-USD', price: 60 },
      { id: 'a4', coin: 'DOGE-USD', price: 1 }, // not a coin on the wall: left out
    ],
    COINS,
  );
  assert.deepEqual(rows, [
    { id: 'a2', symbol: 'BTC', priceText: '$44,262.47', label: 'Remove the BTC alert at $44,262.47' },
    { id: 'a3', symbol: 'SOL', priceText: '$60.00', label: 'Remove the SOL alert at $60.00' },
    { id: 'a1', symbol: 'SOL', priceText: '$56.38', label: 'Remove the SOL alert at $56.38' },
  ]);
});

test('the add row starts on the solo coin, else the first', () => {
  assert.equal(defaultCoin(COINS, 'SOL-USD'), 'SOL-USD');
  assert.equal(defaultCoin(COINS, null), 'BTC-USD');
  assert.equal(defaultCoin(COINS, 'DOGE-USD'), 'BTC-USD');
  assert.equal(defaultCoin([], null), null);
});

test('Add reads the field and says why it cannot add', () => {
  const alerts = makeAlerts();
  assert.deepEqual(readAddRequest('$56.38', 'SOL-USD', alerts), { ok: true, price: 56.38 });
  assert.deepEqual(readAddRequest('44,262.47', 'BTC-USD', alerts), { ok: true, price: 44262.47 });
  assert.deepEqual(readAddRequest('', 'SOL-USD', alerts), { ok: false, reason: 'parse' });
  assert.deepEqual(readAddRequest('56,38', 'SOL-USD', alerts), { ok: false, reason: 'parse' });
  alerts.add('SOL-USD', 56.38);
  assert.deepEqual(readAddRequest('56.38', 'SOL-USD', alerts), { ok: false, reason: 'duplicate' });
  assert.deepEqual(readAddRequest('56.38', null, alerts), { ok: false, reason: 'coin' });
});

test('keys typed into the price field stay out of the wall shortcuts; Esc still closes the panel', () => {
  const field = { tagName: 'INPUT', type: 'text', inputMode: 'decimal' };
  for (const key of ['a', 'm', 'w', 'o', 'f', 'c', '1', '0', '+', '-', 'Enter', '$', ',', '.']) {
    assert.equal(panelKeyAction({ key, target: field }, true), 'ignore', key);
  }
  assert.equal(panelKeyAction({ key: 'Escape', target: field }, true), 'close');
});

// ---- The DOM part, on a minimal fake document.

function fakeDoc() {
  const doc = { activeElement: null };
  function node(tag) {
    const listeners = {};
    const attributes = new Map();
    const element = {
      tag,
      tagName: tag.toUpperCase(),
      className: '',
      textContent: '',
      type: '',
      value: '',
      placeholder: '',
      hidden: false,
      dataset: {},
      children: [],
      parent: null,
      setAttribute: (name, value) => attributes.set(name, String(value)),
      getAttribute: (name) => attributes.get(name) ?? null,
      addEventListener(type, fn) {
        (listeners[type] ??= []).push(fn);
      },
      fire(type, event = {}) {
        for (const fn of listeners[type] ?? []) fn({ preventDefault() {}, ...event });
      },
      focus() {
        doc.activeElement = element;
      },
      append(...nodes) {
        for (const child of nodes) element.insertBefore(child, null);
      },
      insertBefore(child, ref) {
        child.remove();
        child.parent = element;
        const at = ref === null ? -1 : element.children.indexOf(ref);
        if (at === -1) element.children.push(child);
        else element.children.splice(at, 0, child);
        return child;
      },
      remove() {
        if (element.parent === null) return;
        element.parent.children = element.parent.children.filter((child) => child !== element);
        element.parent = null;
        if (doc.activeElement === element) doc.activeElement = null;
      },
    };
    return element;
  }
  doc.createElement = node;
  return doc;
}

const find = (root, className) => {
  if (root.className.split(' ').includes(className)) return root;
  for (const child of root.children) {
    const found = find(child, className);
    if (found !== null) return found;
  }
  return null;
};
const findAll = (root, className) => [
  ...(root.className.split(' ').includes(className) ? [root] : []),
  ...root.children.flatMap((child) => findAll(child, className)),
];

function sectionSetup({ solo = null, prices = { 'BTC-USD': 44262.47, 'SOL-USD': 56.4, 'ZEC-USD': 30.12 } } = {}) {
  const doc = fakeDoc();
  const alerts = makeAlerts();
  const added = [];
  let soloId = solo;
  const render = createAlertsSection({
    coins: COINS,
    alerts,
    add: (coin, price) => {
      const alert = alerts.add(coin, price);
      if (alert !== null) added.push(alert);
      return alert;
    },
    soloCoin: () => soloId,
    priceOf: (id) => prices[id],
  });
  const { element, refresh } = render({ doc, store: null });
  const parts = {
    list: () => find(element, 'alerts-list'),
    empty: () => find(element, 'alerts-empty'),
    chips: () => findAll(element, 'chip'),
    field: () => find(element, 'alerts-field'),
    addButton: () => find(element, 'alerts-add-button'),
    error: () => find(element, 'alerts-error'),
    rows: () => findAll(element, 'alerts-item').map((row) => row.children.slice(0, 2).map((cell) => cell.textContent).join(' ')),
    removes: () => findAll(element, 'alerts-remove'),
  };
  return { doc, alerts, added, element, refresh, setSolo: (id) => (soloId = id), ...parts };
}

test('empty, the section says how to add one; the field is a decimal text field with the coin\'s price as placeholder', () => {
  const { empty, field, chips, rows, refresh } = sectionSetup({ solo: 'SOL-USD' });
  refresh({});
  assert.equal(empty().textContent, EMPTY_TEXT);
  assert.equal(empty().hidden, false);
  assert.deepEqual(rows(), []);
  assert.equal(field().tag, 'input');
  assert.equal(field().type, 'text');
  assert.equal(field().getAttribute('inputmode'), 'decimal');
  assert.equal(field().placeholder, '$56.40');
  assert.deepEqual(
    chips().map((chip) => [chip.textContent, chip.getAttribute('aria-pressed')]),
    [
      ['BTC', 'false'],
      ['SOL', 'true'],
      ['ZEC', 'false'],
    ],
  );
});

test('Add and Enter add an alert for the picked coin and clear the field', () => {
  const { field, addButton, chips, added, rows, empty } = sectionSetup();
  field().value = '$44,000';
  addButton().fire('click');
  chips()[2].fire('click'); // ZEC
  assert.equal(field().placeholder, '$30.12');
  field().value = '31.5';
  field().fire('keydown', { key: 'Enter' });
  assert.deepEqual(
    added.map((alert) => [alert.coin, alert.price]),
    [
      ['BTC-USD', 44000],
      ['ZEC-USD', 31.5],
    ],
  );
  assert.equal(field().value, '');
  assert.deepEqual(rows(), ['BTC $44,000.00', 'ZEC $31.50']);
  assert.equal(empty().hidden, true);
});

test('a refused add shows the reason under the row and keeps the text; typing clears the reason', () => {
  const { field, addButton, error, alerts } = sectionSetup();
  assert.equal(error().hidden, true);
  field().value = 'lots';
  addButton().fire('click');
  assert.equal(error().textContent, refusalText('parse'));
  assert.equal(error().hidden, false);
  assert.equal(field().value, 'lots');
  field().fire('input');
  assert.equal(error().hidden, true);
  alerts.add('BTC-USD', 100);
  field().value = '100';
  addButton().fire('click');
  assert.equal(error().textContent, refusalText('duplicate'));
  assert.equal(alerts.list().length, 1);
});

test('the list follows the store: an alert added elsewhere, fired or removed shows at once', () => {
  const { alerts, rows, removes } = sectionSetup();
  alerts.add('SOL-USD', 56.38);
  alerts.add('BTC-USD', 50000);
  assert.deepEqual(rows(), ['BTC $50,000.00', 'SOL $56.38']);
  const solRow = removes()[1];
  alerts.check('BTC-USD', 49000);
  alerts.check('BTC-USD', 50001); // fires
  assert.deepEqual(rows(), ['SOL $56.38']);
  assert.equal(removes()[0], solRow); // the surviving row kept its element
  assert.equal(solRow.getAttribute('aria-label'), 'Remove the SOL alert at $56.38');
  solRow.fire('click');
  assert.deepEqual(alerts.list(), []);
  assert.deepEqual(rows(), []);
});

test('removing with the keyboard moves focus to the next row, or the field', () => {
  const { doc, alerts, removes, field } = sectionSetup();
  alerts.add('BTC-USD', 1);
  alerts.add('BTC-USD', 2);
  const [first, second] = removes();
  first.focus();
  first.fire('click');
  assert.equal(doc.activeElement, second);
  second.fire('click');
  assert.equal(doc.activeElement, field());
});

test('the picked coin follows a new solo coin, but a hand-picked one stays while solo does not change', () => {
  const { chips, refresh, setSolo, field } = sectionSetup();
  refresh({});
  assert.equal(chips()[0].getAttribute('aria-pressed'), 'true');
  chips()[2].fire('click');
  refresh({}); // an option changed, or the panel opened again
  assert.equal(chips()[2].getAttribute('aria-pressed'), 'true');
  setSolo('SOL-USD');
  refresh({});
  assert.equal(chips()[1].getAttribute('aria-pressed'), 'true');
  assert.equal(field().placeholder, '$56.40');
});

test('no price yet: no placeholder', () => {
  const { field, refresh } = sectionSetup({ prices: {} });
  refresh({});
  assert.equal(field().placeholder, '');
});
