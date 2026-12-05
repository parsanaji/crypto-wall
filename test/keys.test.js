import { test } from 'node:test';
import assert from 'node:assert/strict';
import { keyAction } from '../src/keys.js';

// The page's states. A solo coin stays saved while compare is on (leaving compare goes back to it),
// so compare is tested with and without one.
const STATES = {
  stacked: { panelOpen: false, compareOn: false, solo: null, chart: null },
  solo: { panelOpen: false, compareOn: false, solo: 'BTC-USD', chart: { mode: 'line', source: 'coinbase' } },
  soloCandles: { panelOpen: false, compareOn: false, solo: 'BTC-USD', chart: { mode: 'candles', source: 'binance' } },
  // A coin is solo but its chart could not start (no chart library): chart keys do nothing.
  soloNoChart: { panelOpen: false, compareOn: false, solo: 'BTC-USD', chart: null },
  compare: { panelOpen: false, compareOn: true, solo: null, chart: null },
  compareFromSolo: { panelOpen: false, compareOn: true, solo: 'BTC-USD', chart: null },
};
const WITH_PANEL = Object.fromEntries(Object.entries(STATES).map(([name, state]) => [name, { ...state, panelOpen: true }]));

const press = (key, facts = {}) => ({
  key,
  repeat: false,
  metaKey: false,
  ctrlKey: false,
  altKey: false,
  typing: false,
  inside: false,
  ...facts,
});

const option = (key) => ({ type: 'option', key });
const chart = (kind, value) => ({ type: 'chart', kind, value });
const compareChart = (kind, value) => ({ type: 'compareChart', kind, value });
const PANEL_CLOSE = { type: 'panel', do: 'close' };
const PANEL_TOGGLE = { type: 'panel', do: 'toggle' };
const FULLSCREEN = { type: 'fullscreen' };

// Every key the wall knows, plus a few it does not.
const KEYS = [
  'Escape', 'o', 'O', 'v', 'V', 'f', 'F', 'm', 'M', 'a', 'A', 'w', 'W', 'h', 'H', 'r', 'R',
  'c', 'C', 'b', 'B', '1', '2', '3', '4', '5', '6', '7', '+', '=', '-', '_', '0',
  ' ', 'Enter', 'Tab', 'x', 'ArrowLeft',
];

// What each key does in each state with the panel shut and focus on the page. null: nothing.
// Columns: stacked, solo (line, Coinbase), solo (candles, Binance), solo without a chart, compare,
// compare entered from a solo coin.
const TABLE = {
  Escape: [null, { type: 'solo', id: null }, { type: 'solo', id: null }, { type: 'solo', id: null }, { type: 'compare', on: false }, { type: 'compare', on: false }],
  o: Array(6).fill(PANEL_TOGGLE),
  O: Array(6).fill(PANEL_TOGGLE),
  v: [{ type: 'compare', on: true }, { type: 'compare', on: true }, { type: 'compare', on: true }, { type: 'compare', on: true }, { type: 'compare', on: false }, { type: 'compare', on: false }],
  f: Array(6).fill(FULLSCREEN),
  m: Array(6).fill(option('highLow')),
  a: Array(6).fill(option('averages')),
  w: Array(6).fill(option('whalePops')),
  h: Array(6).fill(option('holdingsShown')),
  r: Array(6).fill(option('rotate')),
  c: [null, chart('mode', 'candles'), chart('mode', 'line'), null, null, null],
  b: [null, chart('source', 'binance'), chart('source', 'coinbase'), null, null, null],
  1: [null, chart('interval', '1s'), chart('interval', '1s'), null, null, null],
  2: [null, chart('interval', '1m'), chart('interval', '1m'), null, compareChart('interval', '1m'), compareChart('interval', '1m')],
  3: [null, chart('interval', '5m'), chart('interval', '5m'), null, compareChart('interval', '5m'), compareChart('interval', '5m')],
  4: [null, chart('interval', '15m'), chart('interval', '15m'), null, compareChart('interval', '15m'), compareChart('interval', '15m')],
  5: [null, chart('interval', '1h'), chart('interval', '1h'), null, compareChart('interval', '1h'), compareChart('interval', '1h')],
  6: [null, chart('interval', '1d'), chart('interval', '1d'), null, compareChart('interval', '1d'), compareChart('interval', '1d')],
  7: Array(6).fill(null),
  '+': [null, chart('zoom', 'in'), chart('zoom', 'in'), null, compareChart('zoom', 'in'), compareChart('zoom', 'in')],
  '=': [null, chart('zoom', 'in'), chart('zoom', 'in'), null, compareChart('zoom', 'in'), compareChart('zoom', 'in')],
  '-': [null, chart('zoom', 'out'), chart('zoom', 'out'), null, compareChart('zoom', 'out'), compareChart('zoom', 'out')],
  _: [null, chart('zoom', 'out'), chart('zoom', 'out'), null, compareChart('zoom', 'out'), compareChart('zoom', 'out')],
  0: [null, chart('zoom', 'reset'), chart('zoom', 'reset'), null, compareChart('zoom', 'reset'), compareChart('zoom', 'reset')],
  ' ': Array(6).fill(null),
  Enter: Array(6).fill(null),
  Tab: Array(6).fill(null),
  x: Array(6).fill(null),
  ArrowLeft: Array(6).fill(null),
};
// Letters work in either case.
for (const letter of ['v', 'f', 'm', 'a', 'w', 'h', 'r', 'c', 'b']) TABLE[letter.toUpperCase()] = TABLE[letter];

const STATE_NAMES = Object.keys(STATES);

test('the table covers every key in every state', () => {
  for (const key of KEYS) assert.equal(TABLE[key]?.length, STATE_NAMES.length, key);
});

test('every key in every state, panel shut, focus on the page', () => {
  for (const key of KEYS) {
    STATE_NAMES.forEach((name, column) => {
      assert.deepEqual(keyAction(press(key), STATES[name]), TABLE[key][column], `${JSON.stringify(key)} in ${name}`);
    });
  }
});

test('with the panel open and focus outside it, the wall works as with it shut, but Esc closes the panel first', () => {
  for (const key of KEYS) {
    STATE_NAMES.forEach((name, column) => {
      const expected = key === 'Escape' ? PANEL_CLOSE : TABLE[key][column];
      assert.deepEqual(keyAction(press(key), WITH_PANEL[name]), expected, `${JSON.stringify(key)} in ${name}`);
    });
  }
});

test('focus on a control inside the open panel: only Esc and O do anything (the panel closes)', () => {
  for (const key of KEYS) {
    for (const name of STATE_NAMES) {
      const expected = key === 'Escape' ? PANEL_CLOSE : key === 'o' || key === 'O' ? PANEL_TOGGLE : null;
      assert.deepEqual(keyAction(press(key, { inside: true }), WITH_PANEL[name]), expected, `${JSON.stringify(key)} in ${name}`);
    }
  }
});

test('typing in a text field inside the open panel: only Esc does anything', () => {
  for (const key of KEYS) {
    for (const name of STATE_NAMES) {
      const expected = key === 'Escape' ? PANEL_CLOSE : null;
      const facts = { inside: true, typing: true };
      assert.deepEqual(keyAction(press(key, facts), WITH_PANEL[name]), expected, `${JSON.stringify(key)} in ${name}`);
    }
  }
});

test('typing in a text field with the panel shut: the field keeps every key but Esc, which goes to the wall', () => {
  for (const key of KEYS) {
    STATE_NAMES.forEach((name, column) => {
      const expected = key === 'Escape' ? TABLE.Escape[column] : null;
      assert.deepEqual(keyAction(press(key, { typing: true }), STATES[name]), expected, `${JSON.stringify(key)} in ${name}`);
    });
  }
});

test('a held key (repeat) or one pressed with Cmd, Ctrl or Alt does nothing, panel open or not', () => {
  for (const facts of [{ repeat: true }, { metaKey: true }, { ctrlKey: true }, { altKey: true }]) {
    for (const key of KEYS) {
      for (const name of STATE_NAMES) {
        assert.equal(keyAction(press(key, facts), STATES[name]), null, `${JSON.stringify(key)} ${JSON.stringify(facts)} in ${name}`);
        assert.equal(keyAction(press(key, facts), WITH_PANEL[name]), null, `${JSON.stringify(key)} ${JSON.stringify(facts)} open in ${name}`);
      }
    }
  }
});

test('the order of Esc: the panel first, then compare, then the solo coin', () => {
  const all = { panelOpen: true, compareOn: true, solo: 'SOL-USD', chart: null };
  assert.deepEqual(keyAction(press('Escape'), all), PANEL_CLOSE);
  assert.deepEqual(keyAction(press('Escape'), { ...all, panelOpen: false }), { type: 'compare', on: false });
  assert.deepEqual(keyAction(press('Escape'), { ...all, panelOpen: false, compareOn: false }), { type: 'solo', id: null });
  assert.equal(keyAction(press('Escape'), STATES.stacked), null);
});

test('a missing or odd state reads as the plain stacked wall', () => {
  assert.equal(keyAction(press('c'), {}), null);
  assert.deepEqual(keyAction(press('v'), {}), { type: 'compare', on: true });
  assert.equal(keyAction(press('Escape'), {}), null);
  assert.equal(keyAction(null, STATES.solo), null);
  assert.equal(keyAction({}, STATES.solo), null);
});
