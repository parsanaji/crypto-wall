import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  COINBASE_URL,
  candlesUrl,
  parseCandles,
  parseMessage,
  parseTrades,
  rejectedProduct,
  subscribeMessage,
  tradesUrl,
} from '../src/coinbase.js';

const TICKER = {
  type: 'ticker',
  product_id: 'SOL-USD',
  price: '107.67',
  open_24h: '107.34',
  low_24h: '101.02',
  high_24h: '109.50',
  volume_24h: '2512345.67',
  time: '2026-10-14T03:23:27.316399Z',
};
const parse = (message) => parseMessage(JSON.stringify(message));

test('the feed address is the public Coinbase Exchange socket', () => {
  assert.equal(COINBASE_URL, 'wss://ws-feed.exchange.coinbase.com');
});

test('subscribeMessage asks for ticker, heartbeat and matches on the given coins', () => {
  assert.deepEqual(JSON.parse(subscribeMessage(['BTC-USD', 'SOL-USD'])), {
    type: 'subscribe',
    product_ids: ['BTC-USD', 'SOL-USD'],
    channels: ['ticker', 'heartbeat', 'matches'],
  });
});

test('a ticker becomes a tick with real numbers', () => {
  assert.deepEqual(parse(TICKER), {
    kind: 'tick',
    id: 'SOL-USD',
    price: 107.67,
    open24h: 107.34,
    time: Date.UTC(2026, 9, 14, 3, 23, 27, 316),
    low24h: 101.02,
    high24h: 109.5,
    volume24h: 2512345.67,
  });
});

test('a ticker with missing or bad 24h low, high or volume still yields a tick, with nulls', () => {
  const { low_24h: _low, high_24h: _high, volume_24h: _volume, ...bare } = TICKER;
  const tick = parse(bare);
  assert.equal(tick.price, 107.67);
  assert.equal(tick.low24h, null);
  assert.equal(tick.high24h, null);
  assert.equal(tick.volume24h, null);
  for (const bad of ['abc', '', '-1', 'Infinity', null, {}]) {
    const odd = parse({ ...TICKER, low_24h: bad, high_24h: bad, volume_24h: bad });
    assert.deepEqual([odd.low24h, odd.high24h, odd.volume24h], [null, null, null], JSON.stringify(bad));
  }
  assert.equal(parse({ ...TICKER, low_24h: '0' }).low24h, null);
  // A market with no trades in a day has a real volume of zero.
  assert.equal(parse({ ...TICKER, volume_24h: '0' }).volume24h, 0);
});

test('a ticker with a missing or zero open still yields a tick, with a null open', () => {
  const { open_24h: _dropped, ...withoutOpen } = TICKER;
  assert.equal(parse(withoutOpen).open24h, null);
  assert.equal(parse({ ...TICKER, open_24h: '0' }).open24h, null);
  assert.equal(parse({ ...TICKER, open_24h: 'n/a' }).open24h, null);
  assert.equal(parse({ ...TICKER, time: 'yesterday' }).time, null);
});

test('a ticker without a usable price or coin id is ignored', () => {
  for (const price of ['abc', '', '0', '-5', 'Infinity', null, undefined, {}]) {
    assert.equal(parse({ ...TICKER, price }), null, `price ${JSON.stringify(price)}`);
  }
  assert.equal(parse({ ...TICKER, product_id: undefined }), null);
});

test('a heartbeat is recognised', () => {
  assert.deepEqual(parse({ type: 'heartbeat', product_id: 'BTC-USD', time: '2026-10-14T03:23:33.000000Z' }), {
    kind: 'heartbeat',
  });
});

test('an error carries the message and the reason, and the product it rejected', () => {
  assert.deepEqual(parse({ type: 'error', message: 'Failed to subscribe', reason: 'GHOST-USD is not a valid product' }), {
    kind: 'error',
    message: 'Failed to subscribe: GHOST-USD is not a valid product',
    rejected: 'GHOST-USD',
  });
  assert.deepEqual(parse({ type: 'error' }), { kind: 'error', message: 'unknown error', rejected: null });
  assert.equal(parse({ type: 'error', message: 'Failed to subscribe', reason: 'rate limited' }).rejected, null);
});

// Measured on the live feed (2026-12-04): a subscribe to BTC-USD and FAKE-USD gets this once per
// channel, then a normal `subscriptions` message with BTC-USD alone.
test('rejectedProduct reads the product a subscribe refused from the error text', () => {
  assert.equal(rejectedProduct('Failed to subscribe', 'FAKE-USD is not a valid product'), 'FAKE-USD');
  assert.equal(rejectedProduct('Failed to subscribe', 'ZEC2-USD is not a valid product'), 'ZEC2-USD');
});

test('rejectedProduct is null for any other error, reason or junk', () => {
  const cases = [
    ['Failed to subscribe', 'rate limited'],
    ['Failed to subscribe', 'is not a valid product'],
    ['Failed to subscribe', 'FAKE-USD is not a valid product, try again'],
    ['Failed to subscribe', 'two words is not a valid product'],
    ['Failed to subscribe', ' FAKE-USD is not a valid product'],
    ['Failed to subscribe', 'fake-usd is not a valid product'],
    ['Failed to subscribe', 'FAKEUSD is not a valid product'],
    ['Something else', 'FAKE-USD is not a valid product'],
    ['Failed to subscribe', ''],
    ['Failed to subscribe', null],
    [undefined, undefined],
    [null, 'FAKE-USD is not a valid product'],
    [42, {}],
  ];
  for (const [message, reason] of cases) {
    assert.equal(rejectedProduct(message, reason), null, JSON.stringify([message, reason]));
  }
});

test('other message types are not prices', () => {
  assert.equal(parse({ type: 'subscriptions', channels: [] }), null);
  assert.equal(parse({ type: 'something-new' }), null);
  assert.equal(parse({}), null);
});

test('junk frames are ignored without throwing', () => {
  for (const raw of ['not json', '', '"text"', '42', 'null', '[1,2]', undefined, null, 42, {}, new ArrayBuffer(8)]) {
    assert.equal(parseMessage(raw), null);
  }
});

const MATCH = {
  type: 'match',
  trade_id: 1001,
  maker_order_id: 'ac928c66-ca53-498f-9c13-a110027a60e8',
  taker_order_id: '132fb6ae-456b-4654-b4e0-d681ac05cea1',
  side: 'buy',
  size: '0.01',
  price: '107.70',
  product_id: 'SOL-USD',
  sequence: 5,
  time: '2026-10-14T03:23:28.123456Z',
};

test('a match becomes a trade with the exchange time', () => {
  assert.deepEqual(parse(MATCH), {
    kind: 'trade',
    id: 'SOL-USD',
    price: 107.7,
    time: Date.UTC(2026, 9, 14, 3, 23, 28, 123),
    size: 0.01,
    side: 'sell',
    taker: '132fb6ae-456b-4654-b4e0-d681ac05cea1',
    replay: false,
  });
});

// Coinbase sends `last_match` on every connect: the newest trade from before the subscribe. It is
// the same trade as a match, marked as a replay, so the pressure and the whale pops can leave out a
// trade they may already have counted, while the charts still fold it.
test('a last_match is the same trade, marked as a replay', () => {
  assert.deepEqual(parse({ ...MATCH, type: 'last_match' }), { ...parse(MATCH), replay: true });
});

test("a trade's side is the taker's: Coinbase names the maker's side, so it is flipped", () => {
  assert.equal(parse({ ...MATCH, side: 'buy' }).side, 'sell');
  assert.equal(parse({ ...MATCH, side: 'sell' }).side, 'buy');
  for (const side of ['BUY', '', null, undefined, 1]) assert.equal(parse({ ...MATCH, side }).side, null, String(side));
});

test('a trade with a missing or bad size, side or taker is still a trade, with nulls', () => {
  for (const size of ['abc', '', '0', '-1', null, undefined]) {
    const trade = parse({ ...MATCH, size });
    assert.equal(trade.kind, 'trade', String(size));
    assert.equal(trade.price, 107.7);
    assert.equal(trade.size, null);
  }
  for (const taker of ['', 42, null, undefined]) assert.equal(parse({ ...MATCH, taker_order_id: taker }).taker, null);
});

test('a match without a usable price, time or coin is ignored', () => {
  for (const price of ['abc', '', '0', '-1', null]) assert.equal(parse({ ...MATCH, price }), null);
  assert.equal(parse({ ...MATCH, time: 'soon' }), null);
  assert.equal(parse({ ...MATCH, time: undefined }), null);
  assert.equal(parse({ ...MATCH, product_id: 42 }), null);
});

test('candlesUrl always carries start and end', () => {
  assert.equal(
    candlesUrl('BTC-USD', 60, Date.UTC(2026, 9, 14, 7, 1, 0), Date.UTC(2026, 9, 14, 12, 0, 30, 500)),
    'https://api.exchange.coinbase.com/products/BTC-USD/candles?granularity=60&start=2026-10-14T07:01:00.000Z&end=2026-10-14T12:00:30.500Z',
  );
});

test('parseCandles turns newest-first rows into bars oldest first', () => {
  const rows = [
    [1792000120, 99, 103, 100, 102, 1.5],
    [1792000060, 98, 101, 99, 100, 2],
  ];
  assert.deepEqual(parseCandles(rows), [
    { time: 1792000060, open: 99, high: 101, low: 98, close: 100 },
    { time: 1792000120, open: 100, high: 103, low: 99, close: 102 },
  ]);
});

test('parseCandles skips anything that is not a candle', () => {
  assert.deepEqual(parseCandles({ message: 'granularity too small for the requested time range' }), []);
  assert.deepEqual(
    parseCandles([null, 'x', [1792000060], [1792000060.5, 1, 1, 1, 1, 0], [1792000060, 0, 1, 1, 1, 0]]),
    [],
  );
});

test('tradesUrl asks for 1000 trades and pages older with after', () => {
  assert.equal(tradesUrl('SOL-USD'), 'https://api.exchange.coinbase.com/products/SOL-USD/trades?limit=1000');
  assert.equal(
    tradesUrl('SOL-USD', 357717777),
    'https://api.exchange.coinbase.com/products/SOL-USD/trades?limit=1000&after=357717777',
  );
});

test('parseTrades returns the trades oldest first and the smallest trade id as the next cursor', () => {
  const page = [
    { time: '2026-10-14T17:45:45.463682Z', trade_id: 357718776, price: '107.70', size: '1', side: 'buy' },
    { time: '2026-10-14T17:45:44.000000Z', trade_id: 357718775, price: 'bad', size: '1', side: 'sell' },
    { time: '2026-10-14T17:45:43.250000Z', trade_id: 357718774, price: '107.60', size: '2', side: 'sell' },
  ];
  assert.deepEqual(parseTrades(page), {
    trades: [
      { price: 107.6, time: Date.UTC(2026, 9, 14, 17, 45, 43, 250) },
      { price: 107.7, time: Date.UTC(2026, 9, 14, 17, 45, 45, 463) },
    ],
    cursor: 357718774,
  });
  assert.deepEqual(parseTrades([]), { trades: [], cursor: null });
  assert.deepEqual(parseTrades({ message: 'NotFound' }), { trades: [], cursor: null });
});

test('parseTrades keeps trades that share a millisecond in exchange order', () => {
  // One buy order sweeping three asks: same time, consecutive ids, sent newest first.
  const time = '2026-10-14T17:45:45.463682Z';
  const sweep = [
    { time, trade_id: 357718778, price: '100.02', size: '1', side: 'buy' },
    { time, trade_id: 357718777, price: '100.01', size: '1', side: 'buy' },
    { time, trade_id: 357718776, price: '100.00', size: '1', side: 'buy' },
  ];
  const prices = (rows) => parseTrades(rows).trades.map((trade) => trade.price);
  assert.deepEqual(prices(sweep), [100, 100.01, 100.02]);
  assert.deepEqual(prices([sweep[1], sweep[2], sweep[0]]), [100, 100.01, 100.02]);
});
