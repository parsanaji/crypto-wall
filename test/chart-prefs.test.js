import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CHART_PREFS_KEY, DEFAULT_PREFS, readPrefs, writePrefs } from '../src/chart-prefs.js';

function memoryStorage(initial = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (key) => (data.has(key) ? data.get(key) : null),
    setItem: (key, value) => data.set(key, String(value)),
  };
}

const refusing = {
  getItem() {
    throw new Error('SecurityError');
  },
  setItem() {
    throw new Error('QuotaExceededError');
  },
};

test('the first visit gets Line, 1s, Coinbase, the whole view', () => {
  assert.equal(CHART_PREFS_KEY, 'crypto-wall.chart');
  assert.deepEqual(DEFAULT_PREFS, { mode: 'line', interval: '1s', source: 'coinbase', zoom: 0 });
  assert.deepEqual(readPrefs(memoryStorage()), DEFAULT_PREFS);
  assert.deepEqual(readPrefs(null), DEFAULT_PREFS);
});

test('a saved choice comes back', () => {
  const storage = memoryStorage();
  assert.equal(writePrefs(storage, { mode: 'candles', interval: '15m', source: 'binance', zoom: 3 }), true);
  assert.equal(
    storage.data.get(CHART_PREFS_KEY),
    '{"mode":"candles","interval":"15m","source":"binance","zoom":3}',
  );
  assert.deepEqual(readPrefs(storage), { mode: 'candles', interval: '15m', source: 'binance', zoom: 3 });
});

test('unreadable storage falls back to the default', () => {
  for (const raw of ['not json', '42', 'null', '"line"', '[]']) {
    assert.deepEqual(readPrefs(memoryStorage({ [CHART_PREFS_KEY]: raw })), DEFAULT_PREFS, raw);
  }
  assert.deepEqual(readPrefs(refusing), DEFAULT_PREFS);
});

test('each unknown value falls back on its own', () => {
  const badModeAndSource = JSON.stringify({ mode: 'bars', interval: '5m', source: 'kraken' });
  assert.deepEqual(readPrefs(memoryStorage({ [CHART_PREFS_KEY]: badModeAndSource })), {
    mode: 'line',
    interval: '5m',
    source: 'coinbase',
    zoom: 0,
  });
  const badSize = JSON.stringify({ mode: 'candles', interval: '2m', zoom: 4 });
  assert.deepEqual(readPrefs(memoryStorage({ [CHART_PREFS_KEY]: badSize })), {
    mode: 'candles',
    interval: '1s',
    source: 'coinbase',
    zoom: 4,
  });
});

test('a bad zoom falls back to the whole view on its own', () => {
  for (const zoom of ['2', 'in', 1.5, -1, 5, null, true]) {
    const saved = JSON.stringify({ mode: 'candles', interval: '1m', source: 'binance', zoom });
    assert.deepEqual(
      readPrefs(memoryStorage({ [CHART_PREFS_KEY]: saved })),
      { mode: 'candles', interval: '1m', source: 'binance', zoom: 0 },
      String(zoom),
    );
  }
  // A choice saved before zoom existed reads as the whole view.
  const old = JSON.stringify({ mode: 'candles', interval: '1h', source: 'coinbase' });
  assert.equal(readPrefs(memoryStorage({ [CHART_PREFS_KEY]: old })).zoom, 0);
});

test('a storage that refuses to save is not an error', () => {
  assert.equal(writePrefs(refusing, DEFAULT_PREFS), false);
  assert.equal(writePrefs(null, DEFAULT_PREFS), false);
});

test('only known values are ever saved', () => {
  const storage = memoryStorage();
  writePrefs(storage, { mode: 'candles', interval: 'forever', source: 'binance', zoom: 'in', extra: true });
  assert.equal(
    storage.data.get(CHART_PREFS_KEY),
    '{"mode":"candles","interval":"1s","source":"binance","zoom":0}',
  );
});
