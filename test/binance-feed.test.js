import { test } from 'node:test';
import assert from 'node:assert/strict';
import { streamUrl } from '../src/binance.js';
import { BINANCE_STALE_AFTER_MS, createBinanceFeed } from '../src/binance-feed.js';
import { createFakeClock, createFakeSockets } from './helpers/fakes.js';

const TRADE = {
  stream: 'btcusdt@trade',
  data: { e: 'trade', E: 1792000000123, s: 'BTCUSDT', t: 5001, p: '83675.10', q: '0.001', T: 1792000000120, m: true },
};

function setup(overrides = {}) {
  const clock = createFakeClock();
  const { FakeWebSocket, sockets } = createFakeSockets();
  const trades = [];
  const states = [];
  const errors = [];
  const feed = createBinanceFeed({
    symbol: 'BTCUSDT',
    onTrade: (trade) => trades.push(trade),
    onStatus: (state) => states.push(state),
    WebSocketImpl: FakeWebSocket,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
    random: () => 0.5, // no jitter, so delays are the exact schedule
    logger: { error: (...parts) => errors.push(parts.join(' ')), info() {} },
    ...overrides,
  });
  return { clock, sockets, trades, states, errors, feed };
}

// Starts the feed and brings the first connection to the live state.
function startLive(context) {
  context.feed.start();
  context.sockets[0].open();
  context.sockets[0].message(TRADE);
}

test('start opens one socket on the trade stream and reports connecting', () => {
  const { feed, sockets, states } = setup();
  feed.start();
  feed.start();
  assert.equal(sockets.length, 1);
  assert.equal(sockets[0].url, streamUrl('BTCUSDT'));
  sockets[0].open();
  assert.deepEqual(sockets[0].sent, []); // the stream needs no subscribe message
  assert.deepEqual(states, ['connecting']);
});

test('trades for its symbol go to onTrade, and the first message reports live', () => {
  const context = setup();
  startLive(context);
  context.sockets[0].message({ ...TRADE, data: { ...TRADE.data, s: 'SOLUSDT' } });
  context.sockets[0].message('not json');
  assert.deepEqual(context.trades, [
    { kind: 'trade', symbol: 'BTCUSDT', price: 83675.1, time: 1792000000120, size: 0.001, side: 'sell', taker: null },
  ]);
  assert.deepEqual(context.states, ['connecting', 'live']);
});

test('goes stale after 5 s of silence, closes the socket and reconnects', () => {
  const context = setup();
  startLive(context);
  assert.equal(BINANCE_STALE_AFTER_MS, 5000);
  context.clock.advance(BINANCE_STALE_AFTER_MS - 1);
  context.sockets[0].message(TRADE); // any message re-arms the watchdog
  context.clock.advance(BINANCE_STALE_AFTER_MS - 1);
  assert.deepEqual(context.states, ['connecting', 'live']);
  context.clock.advance(1);
  assert.deepEqual(context.states, ['connecting', 'live', 'reconnecting']);
  assert.equal(context.sockets[0].closed, true);
  context.clock.advance(1000);
  assert.equal(context.sockets.length, 2);
});

test('a connection that never opens is abandoned after 5 s', () => {
  const context = setup();
  context.feed.start();
  context.clock.advance(BINANCE_STALE_AFTER_MS);
  assert.deepEqual(context.states, ['connecting', 'reconnecting']);
  assert.equal(context.sockets[0].closed, true);
  context.clock.advance(1000);
  assert.equal(context.sockets.length, 2);
});

test('reconnects on close after 1, 2, 4, 8, 15, 15 seconds, and starts over after a message', () => {
  const context = setup();
  context.feed.start();
  for (const delay of [1000, 2000, 4000, 8000, 15000, 15000]) {
    const before = context.sockets.length;
    context.sockets.at(-1).serverClose();
    context.clock.advance(delay - 1);
    assert.equal(context.sockets.length, before, `no retry before ${delay} ms`);
    context.clock.advance(1);
    assert.equal(context.sockets.length, before + 1, `retry at ${delay} ms`);
  }
  context.sockets.at(-1).open();
  context.sockets.at(-1).message(TRADE);
  const before = context.sockets.length;
  context.sockets.at(-1).serverClose();
  context.clock.advance(1000);
  assert.equal(context.sockets.length, before + 1);
  assert.deepEqual(context.states, ['connecting', 'reconnecting', 'live', 'reconnecting']);
});

test('stop closes the socket, cancels every timer and silences late events', () => {
  const context = setup();
  startLive(context);
  const lateMessage = context.sockets[0].onmessage;
  const lateClose = context.sockets[0].onclose;
  context.feed.stop();
  assert.equal(context.sockets[0].closed, true);
  assert.equal(context.clock.pending(), 0);
  lateMessage({ data: JSON.stringify(TRADE) });
  lateClose({ code: 1000 });
  context.clock.advance(60000);
  assert.equal(context.sockets.length, 1);
  assert.equal(context.trades.length, 1);
  assert.deepEqual(context.states, ['connecting', 'live', 'stopped']);
});

test('stop while waiting to retry cancels the retry, and start works again afterwards', () => {
  const context = setup();
  context.feed.stop();
  assert.deepEqual(context.states, []);
  context.feed.start();
  context.sockets[0].serverClose();
  context.feed.stop();
  context.clock.advance(60000);
  assert.equal(context.sockets.length, 1);
  context.feed.start();
  assert.equal(context.sockets.length, 2);
  assert.deepEqual(context.states, ['connecting', 'reconnecting', 'stopped', 'connecting']);
});

test('a socket constructor that throws is logged and retried', () => {
  const { FakeWebSocket, sockets } = createFakeSockets();
  let calls = 0;
  class FlakyWebSocket extends FakeWebSocket {
    constructor(url) {
      calls += 1;
      if (calls === 1) throw new Error('blocked');
      super(url);
    }
  }
  const context = setup({ WebSocketImpl: FlakyWebSocket });
  context.feed.start();
  assert.deepEqual(context.states, ['connecting', 'reconnecting']);
  assert.equal(context.errors.length, 1);
  assert.match(context.errors[0], /blocked/);
  context.clock.advance(1000);
  assert.equal(sockets.length, 1);
  assert.equal(context.clock.pending(), 1); // only the new connection's watchdog
});
