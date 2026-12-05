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

test('the first visit gets Line, 1s, Coinbase', () => {
  assert.equal(CHART_PREFS_KEY, 'crypto-wall.chart');
  assert.deepEqual(DEFAULT_PREFS, { mode: 'line', interval: '1s', source: 'coinbase' });
  assert.deepEqual(readPrefs(memoryStorage()), DEFAULT_PREFS);
  assert.deepEqual(readPrefs(null), DEFAULT_PREFS);
});

test('a saved choice comes back', () => {
  const storage = memoryStorage();
  assert.equal(writePrefs(storage, { mode: 'candles', interval: '15m', source: 'binance' }), true);
  assert.equal(storage.data.get(CHART_PREFS_KEY), '{"mode":"candles","interval":"15m","source":"binance"}');
  assert.deepEqual(readPrefs(storage), { mode: 'candles', interval: '15m', source: 'binance' });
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
  });
  const badSize = JSON.stringify({ mode: 'candles', interval: '2m' });
  assert.deepEqual(readPrefs(memoryStorage({ [CHART_PREFS_KEY]: badSize })), {
    mode: 'candles',
    interval: '1s',
    source: 'coinbase',
  });
});

test('a storage that refuses to save is not an error', () => {
  assert.equal(writePrefs(refusing, DEFAULT_PREFS), false);
  assert.equal(writePrefs(null, DEFAULT_PREFS), false);
});

test('only known values are ever saved', () => {
  const storage = memoryStorage();
  writePrefs(storage, { mode: 'candles', interval: 'forever', source: 'binance', extra: true });
  assert.equal(storage.data.get(CHART_PREFS_KEY), '{"mode":"candles","interval":"1s","source":"binance"}');
});
