import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  HOLDINGS_KEY,
  amountRefusalText,
  createHoldings,
  createHoldingsPainter,
  formatAmount,
  formatUsd,
  holdingLine,
  holdingsTotal,
  normalizeHoldings,
  parseAmount,
  totalText,
} from '../src/holdings.js';

function memoryStorage(initial = {}) {
  const items = new Map(Object.entries(initial));
  return {
    items,
    getItem: (key) => (items.has(key) ? items.get(key) : null),
    setItem: (key, value) => items.set(key, String(value)),
    removeItem: (key) => items.delete(key),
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

const quiet = { error() {} };
const MINUS = '−';

// ---- Reading a typed amount.

test('an amount may have a leading dot, thousands commas and spaces around', () => {
  assert.equal(parseAmount('0.5'), 0.5);
  assert.equal(parseAmount('.5'), 0.5);
  assert.equal(parseAmount('1,250.75'), 1250.75);
  assert.equal(parseAmount('  2 '), 2);
  assert.equal(parseAmount('1250.'), 1250);
  assert.equal(parseAmount('0.00001234'), 0.00001234);
  assert.equal(parseAmount('1,000,000'), 1000000);
});

test('blank and zero mean remove', () => {
  assert.equal(parseAmount(''), 0);
  assert.equal(parseAmount('   '), 0);
  assert.equal(parseAmount('0'), 0);
  assert.equal(parseAmount('0.000'), 0);
});

test('negatives, words, two decimal points and stray commas are refused', () => {
  for (const text of ['-1', '−1', 'lots', '1.2.3', '1..2', '12,50', '1,2345', '$5', '5 BTC', '1e3', 'Infinity', '.', ',', null, 5]) {
    assert.equal(parseAmount(text), null, String(text));
  }
  assert.equal(amountRefusalText, 'Type an amount, like 0.5.');
});

// ---- Text.

test('an amount shows up to 8 decimals, trailing zeros trimmed, with thousands commas', () => {
  assert.equal(formatAmount(0.5), '0.5');
  assert.equal(formatAmount(1250.75), '1,250.75');
  assert.equal(formatAmount(2), '2');
  assert.equal(formatAmount(0.123456789), '0.12345679');
  assert.equal(formatAmount(0.00001234), '0.00001234');
  assert.equal(formatAmount(12345678.5), '12,345,678.5');
});

test('dollars always show cents and use the wall\'s minus sign', () => {
  assert.equal(formatUsd(22131.235), '$22,131.24');
  assert.equal(formatUsd(0.001), '$0.00');
  assert.equal(formatUsd(-4210.333), `${MINUS}$4,210.33`);
});

test('the holding line: amount and value, no track; the amount alone before a price; null without an amount', () => {
  assert.deepEqual(holdingLine({ symbol: 'BTC', amount: 0.5, price: 44262.47 }), {
    label: 'HOLD',
    start: '0.5 BTC · $22,131.24',
    track: null,
    end: null,
  });
  assert.deepEqual(holdingLine({ symbol: 'BTC', amount: 0.5, price: undefined }), {
    label: 'HOLD',
    start: '0.5 BTC',
    track: null,
    end: null,
  });
  assert.equal(holdingLine({ symbol: 'BTC', amount: null, price: 44262.47 }), null);
  assert.equal(holdingLine({ symbol: 'BTC', amount: 0, price: 44262.47 }), null);
});

// ---- The total.

const COINS = ['BTC-USD', 'SOL-USD', 'ZEC-USD'];

test('the total adds up every coin with an amount and a price, and its change since each 24h open', () => {
  const total = holdingsTotal({
    coins: COINS,
    amounts: { 'BTC-USD': 0.5, 'SOL-USD': 10 },
    prices: { 'BTC-USD': 40000, 'SOL-USD': 50, 'ZEC-USD': 30 },
    opens: { 'BTC-USD': 44000, 'SOL-USD': 40 },
  });
  assert.equal(total.value, 20500);
  assert.equal(total.change, 0.5 * (40000 - 44000) + 10 * (50 - 40));
  assert.equal(total.percent, (total.change / (0.5 * 44000 + 10 * 40)) * 100);
  assert.equal(total.complete, true);
});

test('the change counts only coins whose open is known, and is null while none is', () => {
  const amounts = { 'BTC-USD': 1, 'SOL-USD': 2 };
  const prices = { 'BTC-USD': 100, 'SOL-USD': 10 };
  const some = holdingsTotal({ coins: COINS, amounts, prices, opens: { 'SOL-USD': 5 } });
  assert.equal(some.value, 120);
  assert.equal(some.change, 10);
  const none = holdingsTotal({ coins: COINS, amounts, prices, opens: {} });
  assert.equal(none.change, null);
  assert.equal(none.percent, null);
});

test('the total is incomplete while a coin with an amount has no price yet', () => {
  const total = holdingsTotal({ coins: COINS, amounts: { 'BTC-USD': 1, 'SOL-USD': 2 }, prices: { 'BTC-USD': 100 }, opens: {} });
  assert.equal(total.value, 100);
  assert.equal(total.complete, false);
});

test('no total when no coin on the wall has an amount; amounts for other coins do not count', () => {
  assert.equal(holdingsTotal({ coins: COINS, amounts: {}, prices: {}, opens: {} }), null);
  assert.equal(holdingsTotal({ coins: COINS, amounts: { 'DOGE-USD': 1000 }, prices: { 'DOGE-USD': 0.1 }, opens: {} }), null);
});

test('the total\'s text: value, then the day\'s change with its arrow', () => {
  assert.equal(
    totalText({ value: 31204.11, change: -4210.33, complete: true }),
    `Holdings $31,204.11 · ▼ ${MINUS}$4,210.33 today`,
  );
  assert.equal(totalText({ value: 31204.11, change: 12, complete: true }), 'Holdings $31,204.11 · ▲ +$12.00 today');
  assert.equal(totalText({ value: 100, change: 0.004, complete: true }), 'Holdings $100.00 · $0.00 today');
  assert.equal(totalText({ value: 100, change: null, complete: true }), 'Holdings $100.00');
  assert.equal(totalText({ value: 100, change: 5, complete: false }), 'Holdings —');
  assert.equal(totalText(null), null);
});

// ---- The saved amounts.

test('saved amounts keep only positive finite numbers, for any coin id', () => {
  assert.deepEqual(normalizeHoldings({ 'BTC-USD': 0.5, 'SOL-USD': 0, 'ZEC-USD': -1, 'X-USD': 'lots', 'DOGE-USD': 1000, '': 3 }), {
    'BTC-USD': 0.5,
    'DOGE-USD': 1000,
  });
  assert.deepEqual(normalizeHoldings([1, 2]), {});
  assert.deepEqual(normalizeHoldings(null), {});
});

test('the store reads, sets, removes, saves and tells its subscribers', () => {
  const storage = memoryStorage({ [HOLDINGS_KEY]: JSON.stringify({ 'BTC-USD': 0.5, 'DOGE-USD': 1000 }) });
  const holdings = createHoldings({ storage, logger: quiet });
  assert.equal(holdings.amount('BTC-USD'), 0.5);
  assert.equal(holdings.amount('SOL-USD'), null);
  const heard = [];
  holdings.subscribe((amounts) => heard.push(amounts));
  assert.equal(holdings.set('SOL-USD', 12), true);
  assert.equal(holdings.set('SOL-USD', 12), false); // no change, no news
  assert.equal(holdings.set('BTC-USD', 0), true); // zero removes
  assert.equal(holdings.set('ZEC-USD', null), false); // nothing to remove
  assert.equal(holdings.set('ZEC-USD', -1), false);
  assert.equal(holdings.set('ZEC-USD', Number.NaN), false);
  assert.deepEqual(holdings.get(), { 'DOGE-USD': 1000, 'SOL-USD': 12 }); // DOGE, not on the wall, stays
  assert.deepEqual(JSON.parse(storage.items.get(HOLDINGS_KEY)), { 'DOGE-USD': 1000, 'SOL-USD': 12 });
  assert.equal(heard.length, 2);
  heard[1]['SOL-USD'] = 99; // subscribers get copies
  assert.equal(holdings.amount('SOL-USD'), 12);
});

test('the store never throws, whatever the storage does', () => {
  for (const storage of [null, throwingStorage, memoryStorage({ [HOLDINGS_KEY]: '{bad json' })]) {
    const holdings = createHoldings({ storage, logger: quiet });
    assert.deepEqual(holdings.get(), {});
    assert.equal(holdings.set('BTC-USD', 1), true);
    assert.equal(holdings.amount('BTC-USD'), 1);
  }
  const holdings = createHoldings({ storage: null, logger: quiet });
  holdings.subscribe(() => {
    throw new Error('boom');
  });
  const after = [];
  holdings.subscribe((amounts) => after.push(amounts));
  assert.equal(holdings.set('BTC-USD', 2), true);
  assert.equal(after.length, 1);
});

// ---- The painter: when the lines and the total are drawn.

function painterSetup({ amounts = { 'BTC-USD': 0.5 }, shown = true } = {}) {
  const holdings = createHoldings({ storage: memoryStorage({ [HOLDINGS_KEY]: JSON.stringify(amounts) }), logger: quiet });
  const lines = [];
  const totals = [];
  const state = { shown, prices: {}, opens: {} };
  const painter = createHoldingsPainter({
    coins: [
      { id: 'BTC-USD', symbol: 'BTC' },
      { id: 'SOL-USD', symbol: 'SOL' },
    ],
    holdings,
    shown: () => state.shown,
    priceOf: (id) => state.prices[id],
    openOf: (id) => state.opens[id],
    renderLine: (id, line) => lines.push([id, line === null ? null : line.start]),
    renderTotal: (text) => totals.push(text),
    logger: quiet,
  });
  return { holdings, painter, lines, totals, state };
}

test('painting all draws each coin\'s line and the total', () => {
  const { painter, lines, totals, state } = painterSetup();
  painter.paintAll();
  assert.deepEqual(lines, [
    ['BTC-USD', '0.5 BTC'],
    ['SOL-USD', null],
  ]);
  assert.deepEqual(totals, ['Holdings —']);
  state.prices['BTC-USD'] = 40000;
  state.opens['BTC-USD'] = 44000;
  painter.paint('BTC-USD');
  assert.deepEqual(lines.at(-1), ['BTC-USD', '0.5 BTC · $20,000.00']);
  assert.equal(totals.at(-1), `Holdings $20,000.00 · ▼ ${MINUS}$2,000.00 today`);
});

test('hidden, every line and the total go away; no amounts, no total', () => {
  const { painter, lines, totals, state, holdings } = painterSetup();
  state.shown = false;
  painter.paintAll();
  assert.deepEqual(lines, [
    ['BTC-USD', null],
    ['SOL-USD', null],
  ]);
  assert.deepEqual(totals, [null]);
  state.shown = true;
  holdings.set('BTC-USD', 0);
  painter.paintAll();
  assert.equal(totals.at(-1), null);
});

test('a painter whose drawing throws costs only itself', () => {
  const holdings = createHoldings({ storage: null, logger: quiet });
  const painter = createHoldingsPainter({
    coins: [{ id: 'BTC-USD', symbol: 'BTC' }],
    holdings,
    shown: () => true,
    priceOf: () => 1,
    openOf: () => 1,
    renderLine: () => {
      throw new Error('boom');
    },
    renderTotal: () => {
      throw new Error('boom');
    },
    logger: quiet,
  });
  assert.doesNotThrow(() => painter.paintAll());
  assert.doesNotThrow(() => painter.paint('BTC-USD'));
  assert.doesNotThrow(() => painter.paint('NOPE-USD'));
});
