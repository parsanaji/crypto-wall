import { test } from 'node:test';
import assert from 'node:assert/strict';
import { COINS, MAX_COINS } from '../src/config.js';

test('lists BTC, SOL, then ZEC', () => {
  assert.deepEqual(COINS.map((coin) => coin.id), ['BTC-USD', 'SOL-USD', 'ZEC-USD']);
});

test('every coin has the four fields the view needs', () => {
  for (const coin of COINS) {
    assert.match(coin.id, /^[A-Z0-9]+-USD$/);
    assert.match(coin.symbol, /^[A-Z0-9]+$/);
    assert.ok(coin.name.length > 0);
    assert.match(coin.accent, /^#[0-9A-F]{6}$/i);
  }
});

test('coin ids are unique and fit the v1 layout', () => {
  assert.equal(new Set(COINS.map((coin) => coin.id)).size, COINS.length);
  assert.ok(COINS.length >= 1 && COINS.length <= MAX_COINS);
});

test('each coin names its Binance USDT pair', () => {
  assert.deepEqual(
    COINS.map((coin) => coin.binance),
    ['BTCUSDT', 'SOLUSDT', 'ZECUSDT'],
  );
  for (const coin of COINS) {
    if (coin.binance !== undefined) assert.match(coin.binance, /^[A-Z0-9]+USDT$/);
  }
});
