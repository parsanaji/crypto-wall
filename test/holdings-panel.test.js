import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HOLDINGS_KEY, amountRefusalText, createHoldings } from '../src/holdings.js';
import { NOTE_TEXT, amountPreview, createHoldingsSection, fieldText } from '../src/holdings-panel.js';
import { panelKeyAction } from '../src/options-panel.js';
import { fakeDoc, find, findAll } from './helpers/fake-dom.js';

const COINS = [
  { id: 'BTC-USD', symbol: 'BTC' },
  { id: 'SOL-USD', symbol: 'SOL' },
];
const quiet = { error() {} };

// ---- Pure parts.

test('the value beside a field follows what is typed, at the price on screen', () => {
  assert.equal(amountPreview('0.5', 44262.47), '$22,131.24');
  assert.equal(amountPreview('1,000', 1.5), '$1,500.00');
  assert.equal(amountPreview('0.5', undefined), '');
  assert.equal(amountPreview('', 44262.47), '');
  assert.equal(amountPreview('0', 44262.47), '');
  assert.equal(amountPreview('lots', 44262.47), '');
});

test('a field shows the saved amount the way the row does, or nothing', () => {
  assert.equal(fieldText(1250.75), '1,250.75');
  assert.equal(fieldText(null), '');
});

test('keys typed into an amount field stay out of the wall shortcuts', () => {
  const field = { tagName: 'INPUT', type: 'text' };
  for (const key of ['h', 'H', 'o', 'm', '1', '0', '.', ',']) assert.equal(panelKeyAction({ key, target: field }, true), 'ignore');
});

// ---- The DOM part.

function setup({ saved = {}, prices = { 'BTC-USD': 44262.47, 'SOL-USD': 56.4 } } = {}) {
  const items = new Map([[HOLDINGS_KEY, JSON.stringify(saved)]]);
  const storage = { getItem: (key) => items.get(key) ?? null, setItem: (key, value) => items.set(key, value) };
  const holdings = createHoldings({ storage, logger: quiet });
  const doc = fakeDoc();
  const render = createHoldingsSection({ coins: COINS, holdings, priceOf: (id) => prices[id] });
  const { element, refresh } = render({ doc, store: null });
  const rows = () => findAll(element, 'holdings-item');
  const part = (index, className) => find(rows()[index], className);
  return { doc, holdings, element, refresh, rows, part, prices, saved: () => JSON.parse(items.get(HOLDINGS_KEY)) };
}

test('one row per coin: symbol, a decimal field with 0 as placeholder, the value; then the privacy line', () => {
  const { element, rows, part } = setup({ saved: { 'BTC-USD': 0.5 } });
  assert.equal(rows().length, 2);
  assert.equal(part(0, 'holdings-symbol').textContent, 'BTC');
  const field = part(0, 'holdings-field');
  assert.equal(field.tag, 'input');
  assert.equal(field.type, 'text');
  assert.equal(field.getAttribute('inputmode'), 'decimal');
  assert.equal(field.placeholder, '0');
  assert.equal(field.getAttribute('aria-label'), 'BTC amount');
  assert.equal(field.value, '0.5');
  assert.equal(part(0, 'holdings-value').textContent, '$22,131.24');
  assert.equal(part(1, 'holdings-field').value, '');
  assert.equal(part(1, 'holdings-value').textContent, '');
  assert.equal(find(element, 'holdings-note').textContent, NOTE_TEXT);
  assert.equal(NOTE_TEXT, 'Stays in this browser. Nothing is sent anywhere.');
});

test('typing shows the value at once; change saves; Enter saves too', () => {
  const { part, holdings, saved } = setup();
  const field = part(1, 'holdings-field');
  field.value = '10';
  field.fire('input');
  assert.equal(part(1, 'holdings-value').textContent, '$564.00');
  assert.equal(holdings.amount('SOL-USD'), null); // not saved while typing
  field.fire('change');
  assert.equal(holdings.amount('SOL-USD'), 10);
  assert.deepEqual(saved(), { 'SOL-USD': 10 });
  const btc = part(0, 'holdings-field');
  btc.value = ' 1,250.5 ';
  assert.equal(btc.fire('keydown', { key: 'Enter' }), true);
  assert.equal(holdings.amount('BTC-USD'), 1250.5);
  assert.equal(btc.value, '1,250.5'); // tidied to how the row shows it
});

test('a refused amount shows why and is not saved; typing again clears the reason', () => {
  const { part, holdings } = setup({ saved: { 'BTC-USD': 0.5 } });
  const field = part(0, 'holdings-field');
  const error = part(0, 'holdings-error');
  assert.equal(error.hidden, true);
  field.value = '-2';
  field.fire('change');
  assert.equal(error.hidden, false);
  assert.equal(error.textContent, amountRefusalText);
  assert.equal(field.getAttribute('aria-invalid'), 'true');
  assert.equal(holdings.amount('BTC-USD'), 0.5);
  assert.equal(field.value, '-2'); // kept, so it can be fixed
  field.value = '0.75';
  field.fire('input');
  assert.equal(error.hidden, true);
  assert.equal(field.getAttribute('aria-invalid'), null);
});

test('blank or zero removes the amount', () => {
  const { part, holdings } = setup({ saved: { 'BTC-USD': 0.5, 'DOGE-USD': 1000 } });
  const field = part(0, 'holdings-field');
  field.value = '';
  field.fire('change');
  assert.equal(holdings.amount('BTC-USD'), null);
  assert.equal(holdings.amount('DOGE-USD'), 1000); // a coin not on the wall keeps its amount
  assert.equal(part(0, 'holdings-value').textContent, '');
});

test('the fields follow the store, but never rewrite the one being typed in', () => {
  const { doc, part, holdings } = setup();
  const btc = part(0, 'holdings-field');
  const sol = part(1, 'holdings-field');
  btc.focus();
  btc.value = '0.2';
  holdings.set('BTC-USD', 3);
  holdings.set('SOL-USD', 4);
  assert.equal(btc.value, '0.2');
  assert.equal(sol.value, '4');
  assert.equal(part(1, 'holdings-value').textContent, '$225.60');
  assert.equal(doc.activeElement, btc);
});

test('refresh shows the values at the newest prices', () => {
  const { part, refresh, prices } = setup({ saved: { 'BTC-USD': 1 } });
  prices['BTC-USD'] = 50000;
  refresh({});
  assert.equal(part(0, 'holdings-value').textContent, '$50,000.00');
});
