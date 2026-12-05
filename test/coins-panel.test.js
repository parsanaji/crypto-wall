import { test } from 'node:test';
import assert from 'node:assert/strict';
import { COINS, MAX_COINS } from '../src/config.js';
import {
  FULL_TEXT,
  LOADING_TEXT,
  NO_MATCH_TEXT,
  SAVE_ERROR,
  backLabel,
  coinRows,
  createCoinsSection,
  draftState,
  nextResultIndex,
} from '../src/coins-panel.js';
import { CATALOG_ERROR } from '../src/coins.js';
import { panelKeyAction } from '../src/options-panel.js';
import { fakeDoc, find, findAll, isShown, settle } from './helpers/fake-dom.js';

const DOGE = { id: 'DOGE-USD', symbol: 'DOGE', name: 'Dogecoin', accent: '#C2A633' };
const CATALOG = [
  { id: 'BTC-USD', symbol: 'BTC', name: 'Bitcoin' },
  { id: 'DOGE-USD', symbol: 'DOGE', name: 'Dogecoin' },
  { id: 'ETC-USD', symbol: 'ETC', name: 'Ethereum Classic' },
  { id: 'ETH-USD', symbol: 'ETH', name: 'Ethereum' },
  { id: 'ZZTOP-USD', symbol: 'ZZTOP', name: 'Zz Top' },
];

// ---- Pure parts.

test('the reset button names the default coins from config.js', () => {
  assert.equal(backLabel(COINS), 'Back to BTC, SOL, ZEC');
  assert.equal(backLabel([COINS[0]]), 'Back to BTC');
  assert.equal(FULL_TEXT, `The wall shows up to ${MAX_COINS} coins.`);
});

test('a row per coin, with moves off at the ends, remove off for the last coin, and labels that name it', () => {
  const rows = coinRows(COINS);
  assert.deepEqual(
    rows.map((row) => [row.symbol, row.canUp, row.canDown, row.canRemove]),
    [
      ['BTC', false, true, true],
      ['SOL', true, true, true],
      ['ZEC', true, false, true],
    ],
  );
  assert.deepEqual(rows[1].labels, { up: 'Move SOL up', down: 'Move SOL down', remove: 'Remove SOL' });
  assert.deepEqual(rows[0].name, 'Bitcoin');
  assert.equal(rows[0].accent, '#F7931A');
  assert.deepEqual(
    coinRows([COINS[0]]).map((row) => [row.canUp, row.canDown, row.canRemove]),
    [[false, false, false]],
  );
});

test('Apply shows once the draft differs; the reset shows while the wall or the draft is not the default', () => {
  const custom = [COINS[0], DOGE];
  assert.deepEqual(draftState({ draft: COINS, running: COINS, defaults: COINS }), { changed: false, showBack: false, full: false });
  assert.deepEqual(draftState({ draft: custom, running: COINS, defaults: COINS }), { changed: true, showBack: true, full: false });
  assert.deepEqual(draftState({ draft: custom, running: custom, defaults: COINS }), { changed: false, showBack: true, full: false });
  assert.deepEqual(draftState({ draft: COINS, running: custom, defaults: COINS }), { changed: true, showBack: true, full: false });
  assert.equal(draftState({ draft: [...COINS, DOGE], running: COINS, defaults: COINS }).full, true);
});

test('arrow keys walk the results, and up from the first goes back to the field', () => {
  assert.equal(nextResultIndex(-1, 'ArrowDown', 3), 0);
  assert.equal(nextResultIndex(0, 'ArrowDown', 3), 1);
  assert.equal(nextResultIndex(2, 'ArrowDown', 3), 2);
  assert.equal(nextResultIndex(1, 'ArrowUp', 3), 0);
  assert.equal(nextResultIndex(0, 'ArrowUp', 3), -1);
  assert.equal(nextResultIndex(-1, 'ArrowUp', 3), null);
  assert.equal(nextResultIndex(-1, 'ArrowDown', 0), null);
  assert.equal(nextResultIndex(0, 'a', 3), null);
});

test('keys typed into the search field stay out of the wall shortcuts', () => {
  const field = { tagName: 'INPUT', type: 'text' };
  for (const key of ['e', 't', 'h', 'o', 'f', '1']) assert.equal(panelKeyAction({ key, target: field }, true), 'ignore');
});

// ---- The DOM part.

// Timers the test fires by hand.
function manualTimers() {
  const timers = new Map();
  let next = 1;
  return {
    setTimer(fn, ms) {
      timers.set(next, { fn, ms });
      next += 1;
      return next - 1;
    },
    clearTimer: (id) => timers.delete(id),
    fireAll() {
      for (const [id, timer] of [...timers]) {
        timers.delete(id);
        timer.fn();
      }
    },
    delays: () => [...timers.values()].map((timer) => timer.ms),
  };
}

function setup({ running = COINS, catalog = async () => CATALOG, findPair = async () => null, saveOk = true } = {}) {
  const doc = fakeDoc();
  const timers = manualTimers();
  const calls = { catalog: 0, pairs: [], saved: [], cleared: 0, reloads: 0 };
  const render = createCoinsSection({
    running,
    defaults: COINS,
    loadCatalog: () => {
      calls.catalog += 1;
      return catalog();
    },
    findPair: (symbol) => {
      calls.pairs.push(symbol);
      return findPair(symbol);
    },
    save: (list) => {
      calls.saved.push(list);
      return saveOk;
    },
    clear: () => {
      calls.cleared += 1;
      return true;
    },
    reload: () => {
      calls.reloads += 1;
    },
    setTimer: timers.setTimer,
    clearTimer: timers.clearTimer,
  });
  const { element, refresh } = render({ doc, store: null });
  const parts = {
    rows: () => findAll(element, 'coins-item').map((row) => find(row, 'coins-symbol').textContent),
    row: (symbol) => findAll(element, 'coins-item').find((row) => find(row, 'coins-symbol').textContent === symbol),
    button: (symbol, className, move) =>
      findAll(parts.row(symbol), className).find((button) => move === undefined || button.dataset.move === move),
    field: () => find(element, 'coins-field'),
    note: () => find(element, 'coins-note'),
    results: () => findAll(element, 'coins-result'),
    resultSymbols: () => parts.results().map((result) => find(result, 'coins-result-symbol').textContent),
    apply: () => find(element, 'coins-apply'),
    cancel: () => find(element, 'coins-cancel'),
    back: () => find(element, 'coins-back'),
    failed: () => find(element, 'coins-failed'),
    retry: () => find(element, 'coins-retry'),
    error: () => find(element, 'coins-error'),
  };
  return { doc, element, refresh, calls, timers, ...parts };
}

async function search(ui, text) {
  ui.field().focus();
  await settle();
  ui.field().value = text;
  ui.field().fire('input');
}

test('the running list shows with its dots, moves and removes, and no Apply, Cancel or reset', () => {
  const ui = setup();
  assert.deepEqual(ui.rows(), ['BTC', 'SOL', 'ZEC']);
  const dot = find(ui.row('SOL'), 'coins-dot');
  assert.equal(dot.style.getPropertyValue('--coin-accent'), '#14F195');
  assert.equal(find(ui.row('SOL'), 'coins-name').textContent, 'Solana');
  assert.equal(ui.button('BTC', 'coins-move', 'up').disabled, true);
  assert.equal(ui.button('ZEC', 'coins-move', 'down').disabled, true);
  assert.equal(ui.button('SOL', 'coins-remove').getAttribute('aria-label'), 'Remove SOL');
  assert.equal(isShown(ui.apply()), false);
  assert.equal(isShown(ui.cancel()), false);
  assert.equal(isShown(ui.back()), false);
  assert.equal(ui.back().textContent, 'Back to BTC, SOL, ZEC');
  assert.equal(ui.field().placeholder, 'Search Coinbase, e.g. ETH');
  assert.equal(ui.calls.catalog, 0); // nothing is fetched before the field is used
});

test('the catalog loads the first time the field gets focus, with a dim loading line', async () => {
  let finish;
  const ui = setup({ catalog: () => new Promise((resolve) => (finish = resolve)) });
  ui.field().focus();
  assert.equal(ui.calls.catalog, 1);
  assert.equal(ui.note().textContent, LOADING_TEXT);
  assert.equal(isShown(ui.note()), true);
  ui.field().blur();
  ui.field().focus();
  assert.equal(ui.calls.catalog, 1);
  finish(CATALOG);
  await settle();
  assert.equal(isShown(ui.note()), false);
});

test('a failed catalog says so with Try again, which loads it again', async () => {
  let attempts = 0;
  const ui = setup({
    catalog: async () => {
      attempts += 1;
      if (attempts === 1) throw new Error(CATALOG_ERROR);
      return CATALOG;
    },
  });
  await search(ui, 'eth');
  assert.equal(isShown(ui.failed()), true);
  assert.equal(ui.error().textContent, CATALOG_ERROR);
  assert.equal(ui.retry().textContent, 'Try again');
  ui.retry().fire('click');
  await settle();
  assert.equal(isShown(ui.failed()), false);
  assert.deepEqual(ui.resultSymbols(), ['ETH', 'ETC']); // what was typed meanwhile is searched
});

test('typing lists matches without the coins already on the wall; no match says so', async () => {
  const ui = setup();
  await search(ui, 'eth');
  assert.deepEqual(ui.resultSymbols(), ['ETH', 'ETC']);
  assert.equal(find(ui.results()[0], 'coins-result-name').textContent, 'Ethereum');
  ui.field().value = 'bitcoin';
  ui.field().fire('input');
  assert.deepEqual(ui.resultSymbols(), []);
  assert.equal(ui.note().textContent, NO_MATCH_TEXT);
  ui.field().value = '';
  ui.field().fire('input');
  assert.equal(isShown(ui.note()), false);
});

test('a result adds its coin at the end with its accent, looks up its Binance pair, and Apply appears', async () => {
  const ui = setup({ findPair: async (symbol) => `${symbol}USDT` });
  await search(ui, 'doge');
  ui.results()[0].fire('click');
  assert.deepEqual(ui.rows(), ['BTC', 'SOL', 'ZEC', 'DOGE']);
  assert.equal(find(ui.row('DOGE'), 'coins-dot').style.getPropertyValue('--coin-accent'), '#C2A633');
  assert.deepEqual(ui.calls.pairs, ['DOGE']);
  assert.equal(ui.field().value, '');
  assert.equal(ui.doc.activeElement, ui.apply()); // the wall is full, so focus goes on to Apply
  assert.equal(isShown(ui.apply()), true);
  assert.equal(ui.apply().textContent, 'Apply and reload');
  assert.equal(isShown(ui.cancel()), true);
  assert.equal(isShown(ui.back()), true);
  // Full now: the field is off and says why.
  assert.equal(ui.field().disabled, true);
  assert.equal(ui.note().textContent, FULL_TEXT);
  await settle();
  ui.apply().fire('click');
  await settle();
  assert.deepEqual(ui.calls.saved, [[...COINS, { ...DOGE, binance: 'DOGEUSDT' }]]);
  assert.equal(ui.calls.reloads, 1);
});

test('Enter adds the first result; arrow keys reach the others and Enter on one adds it', async () => {
  const ui = setup();
  await search(ui, 'eth');
  assert.equal(ui.field().fire('keydown', { key: 'ArrowDown' }), true);
  assert.equal(ui.doc.activeElement, ui.results()[0]);
  ui.results()[0].fire('keydown', { key: 'ArrowDown' });
  assert.equal(ui.doc.activeElement, ui.results()[1]);
  ui.results()[1].fire('keydown', { key: 'ArrowUp' });
  ui.results()[0].fire('keydown', { key: 'ArrowUp' });
  assert.equal(ui.doc.activeElement, ui.field());
  ui.field().fire('keydown', { key: 'Enter' });
  assert.deepEqual(ui.rows(), ['BTC', 'SOL', 'ZEC', 'ETH']);
});

test('a coin the wall already knew comes back with its own colour and pair, with no lookup', async () => {
  const ui = setup();
  ui.button('SOL', 'coins-remove').fire('click');
  assert.deepEqual(ui.rows(), ['BTC', 'ZEC']);
  await search(ui, 'sol');
  // SOL is not in this test's catalog, so put it back through Cancel instead, then check a re-add
  // of a coin that is: BTC.
  ui.cancel().fire('click');
  assert.deepEqual(ui.rows(), ['BTC', 'SOL', 'ZEC']);
  ui.button('BTC', 'coins-remove').fire('click');
  await search(ui, 'btc');
  ui.results()[0].fire('click');
  assert.deepEqual(ui.rows(), ['SOL', 'ZEC', 'BTC']);
  assert.deepEqual(ui.calls.pairs, []);
  ui.apply().fire('click');
  await settle();
  assert.deepEqual(ui.calls.saved[0][2], COINS[0]); // with its binance pair
});

test('move and remove change the draft; focus stays on a usable button', () => {
  const ui = setup();
  const down = ui.button('BTC', 'coins-move', 'down');
  down.focus();
  down.fire('click');
  assert.deepEqual(ui.rows(), ['SOL', 'BTC', 'ZEC']);
  assert.equal(ui.doc.activeElement, ui.button('BTC', 'coins-move', 'down'));
  ui.button('BTC', 'coins-move', 'down').fire('click');
  assert.deepEqual(ui.rows(), ['SOL', 'ZEC', 'BTC']);
  assert.equal(ui.doc.activeElement, ui.button('BTC', 'coins-move', 'up')); // down is off at the end
  const remove = ui.button('ZEC', 'coins-remove');
  remove.focus();
  remove.fire('click');
  assert.deepEqual(ui.rows(), ['SOL', 'BTC']);
  assert.equal(ui.doc.activeElement, ui.button('BTC', 'coins-remove'));
  ui.button('BTC', 'coins-remove').fire('click');
  assert.deepEqual(ui.rows(), ['SOL']);
  assert.equal(ui.button('SOL', 'coins-remove').disabled, true);
  assert.equal(ui.doc.activeElement, ui.field());
});

test('Cancel puts the draft back; nothing is saved', () => {
  const ui = setup();
  ui.button('SOL', 'coins-remove').fire('click');
  ui.cancel().fire('click');
  assert.deepEqual(ui.rows(), ['BTC', 'SOL', 'ZEC']);
  assert.equal(isShown(ui.apply()), false);
  assert.deepEqual(ui.calls.saved, []);
});

test('the draft stays while the page is open: refresh (the panel opening again) keeps it', () => {
  const ui = setup();
  ui.button('SOL', 'coins-remove').fire('click');
  ui.refresh({});
  assert.deepEqual(ui.rows(), ['BTC', 'ZEC']);
});

test('the reset sets the draft to the default, and Apply then clears the saved list', async () => {
  const ui = setup({ running: [COINS[0], DOGE] });
  assert.deepEqual(ui.rows(), ['BTC', 'DOGE']);
  assert.equal(isShown(ui.back()), true);
  ui.back().fire('click');
  assert.deepEqual(ui.rows(), ['BTC', 'SOL', 'ZEC']);
  ui.apply().fire('click');
  await settle();
  assert.equal(ui.calls.cleared, 1);
  assert.deepEqual(ui.calls.saved, []);
  assert.equal(ui.calls.reloads, 1);
});

test('Apply waits up to 3 s for a pair lookup still running, then goes on without it', async () => {
  const ui = setup({ findPair: () => new Promise(() => {}) });
  await search(ui, 'zz');
  ui.results()[0].fire('click');
  ui.apply().fire('click');
  await settle();
  assert.equal(ui.calls.reloads, 0);
  assert.equal(ui.apply().disabled, true);
  assert.deepEqual(ui.timers.delays(), [3000]);
  ui.timers.fireAll();
  await settle();
  assert.equal(ui.calls.saved[0][3].id, 'ZZTOP-USD');
  assert.equal(Object.hasOwn(ui.calls.saved[0][3], 'binance'), false);
  assert.equal(ui.calls.reloads, 1);
});

test('a pair lookup that fails leaves the coin without a pair', async () => {
  const ui = setup({
    findPair: async () => {
      throw new Error('offline');
    },
  });
  await search(ui, 'zz');
  ui.results()[0].fire('click');
  await settle();
  ui.apply().fire('click');
  await settle();
  assert.equal(Object.hasOwn(ui.calls.saved[0][3], 'binance'), false);
});

test('a list the browser will not save says so and does not reload', async () => {
  const ui = setup({ saveOk: false });
  ui.button('SOL', 'coins-remove').fire('click');
  ui.apply().fire('click');
  await settle();
  assert.equal(ui.calls.reloads, 0);
  assert.equal(find(ui.element, 'coins-save-error').textContent, SAVE_ERROR);
  assert.equal(ui.apply().disabled, false);
});

test('removing from a full wall turns the field on; focus on another row button stays on it', async () => {
  const ui = setup();
  await search(ui, 'doge');
  ui.results()[0].fire('click');
  assert.equal(ui.field().disabled, true);
  const remove = ui.button('DOGE', 'coins-remove');
  remove.focus();
  remove.fire('click');
  assert.equal(ui.field().disabled, false);
  assert.equal(ui.doc.activeElement, ui.button('ZEC', 'coins-remove'));
  ui.button('BTC', 'coins-remove').fire('click'); // pressed without taking focus (Safari)
  assert.deepEqual(ui.rows(), ['SOL', 'ZEC']);
  assert.equal(ui.doc.activeElement, ui.button('ZEC', 'coins-remove'));
});
