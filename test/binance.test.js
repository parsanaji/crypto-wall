import { test } from 'node:test';
import assert from 'node:assert/strict';
import { klinesUrl, parseKlines, parseStreamMessage, streamUrl } from '../src/binance.js';

const TRADE = {
  stream: 'btcusdt@trade',
  data: {
    e: 'trade',
    E: 1792000000123,
    s: 'BTCUSDT',
    t: 5001,
    p: '83675.10000000',
    q: '0.00100000',
    b: 88,
    a: 50,
    T: 1792000000120,
    m: true,
    M: true,
  },
};

test('streamUrl opens the trade stream on the market-data domain', () => {
  assert.equal(streamUrl('BTCUSDT'), 'wss://data-stream.binance.vision/stream?streams=btcusdt@trade');
});

test('a trade message becomes a trade with the trade time', () => {
  assert.deepEqual(parseStreamMessage(JSON.stringify(TRADE)), {
    kind: 'trade',
    symbol: 'BTCUSDT',
    price: 83675.1,
    time: 1792000000120,
    size: 0.001,
    side: 'sell',
    taker: '50',
  });
});

test("a trade's side is the taker's, and the taker is that side's order id", () => {
  // m: the buyer was the maker, so the seller (order a) took the trade.
  const sold = parseStreamMessage(JSON.stringify(TRADE));
  assert.equal(sold.side, 'sell');
  assert.equal(sold.taker, '50');
  const bought = parseStreamMessage(JSON.stringify({ ...TRADE, data: { ...TRADE.data, m: false } }));
  assert.equal(bought.side, 'buy');
  assert.equal(bought.taker, '88');
});

test('a trade with a missing or bad size, side or taker is still a trade, with nulls', () => {
  for (const q of ['abc', '', '0', '-1', null, undefined]) {
    const trade = parseStreamMessage(JSON.stringify({ ...TRADE, data: { ...TRADE.data, q } }));
    assert.equal(trade.kind, 'trade', String(q));
    assert.equal(trade.price, 83675.1);
    assert.equal(trade.size, null);
  }
  for (const m of ['true', null, undefined, 1]) {
    const trade = parseStreamMessage(JSON.stringify({ ...TRADE, data: { ...TRADE.data, m } }));
    assert.equal(trade.side, null, String(m));
    assert.equal(trade.taker, null, String(m));
  }
  // Binance has dropped the order ids from some streams: the side stays, the taker is unknown.
  const { a: _a, b: _b, ...noIds } = TRADE.data;
  const trade = parseStreamMessage(JSON.stringify({ ...TRADE, data: noIds }));
  assert.equal(trade.side, 'sell');
  assert.equal(trade.taker, null);
  const badIds = parseStreamMessage(JSON.stringify({ ...TRADE, data: { ...TRADE.data, a: -1, b: 'x' } }));
  assert.equal(badIds.taker, null);
});

test('anything else on the stream is ignored without throwing', () => {
  const bad = [
    { ...TRADE, data: { ...TRADE.data, p: '0' } },
    { ...TRADE, data: { ...TRADE.data, p: 'x' } },
    { ...TRADE, data: { ...TRADE.data, T: 'soon' } },
    { ...TRADE, data: { ...TRADE.data, s: undefined } },
    { ...TRADE, data: { ...TRADE.data, e: 'aggTrade' } },
    { result: null, id: 1 },
    { stream: 'x', data: null },
  ];
  for (const message of bad) assert.equal(parseStreamMessage(JSON.stringify(message)), null);
  for (const raw of ['not json', '', 'null', '42', undefined, null, new ArrayBuffer(4)]) {
    assert.equal(parseStreamMessage(raw), null);
  }
});

test('klinesUrl asks for one size and a count', () => {
  assert.equal(
    klinesUrl('SOLUSDT', '1s', 600),
    'https://data-api.binance.vision/api/v3/klines?symbol=SOLUSDT&interval=1s&limit=600',
  );
});

test('parseKlines turns string rows into bars in seconds, oldest first', () => {
  const rows = [
    [1792000001000, '100.1', '100.5', '99.9', '100.2', '3.1', 1792000001999, '310', 12, '1', '100', '0'],
    [1792000000000, '100.0', '100.3', '99.8', '100.1', '2.0', 1792000000999, '200', 10, '1', '100', '0'],
  ];
  assert.deepEqual(parseKlines(rows), [
    { time: 1792000000, open: 100, high: 100.3, low: 99.8, close: 100.1 },
    { time: 1792000001, open: 100.1, high: 100.5, low: 99.9, close: 100.2 },
  ]);
  assert.deepEqual(parseKlines({ code: -1121, msg: 'Invalid symbol.' }), []);
  assert.deepEqual(parseKlines([[1792000000000, '0', '1', '1', '1'], [null], 'x']), []);
});
