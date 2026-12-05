import { test } from 'node:test';
import assert from 'node:assert/strict';
import { COINBASE_URL, subscribeMessage } from '../src/coinbase.js';
import { STALE_AFTER_MS, createFeed } from '../src/feed.js';
import { createFakeClock, createFakeSockets } from './helpers/fakes.js';

const IDS = ['BTC-USD', 'SOL-USD'];
const BTC_TICK = {
  type: 'ticker',
  product_id: 'BTC-USD',
  price: '83589.99',
  open_24h: '83000.00',
  time: '2026-10-14T03:23:27.316399Z',
};
const HEARTBEAT = { type: 'heartbeat', product_id: 'BTC-USD', time: '2026-10-14T03:23:33.000000Z' };

function setup(overrides = {}) {
  const clock = createFakeClock();
  const { FakeWebSocket, sockets } = createFakeSockets();
  const ticks = [];
  const states = [];
  const errors = [];
  const feed = createFeed({
    ids: IDS,
    onTick: (tick) => ticks.push(tick),
    onStatus: (state) => states.push(state),
    WebSocketImpl: FakeWebSocket,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
    random: () => 0.5, // no jitter, so delays are the exact schedule
    logger: { error: (...parts) => errors.push(parts.join(' ')), info() {} },
    ...overrides,
  });
  return { clock, sockets, ticks, states, errors, feed };
}

// Starts the feed and brings the first connection to the live state.
function startLive(context) {
  context.feed.start();
  context.sockets[0].open();
  context.sockets[0].message(HEARTBEAT);
}

test('start opens one socket to Coinbase and reports connecting', () => {
  const { feed, sockets, states } = setup();
  feed.start();
  feed.start();
  assert.equal(sockets.length, 1);
  assert.equal(sockets[0].url, COINBASE_URL);
  assert.deepEqual(states, ['connecting']);
});

test('subscribes to ticker and heartbeat when the socket opens', () => {
  const { feed, sockets } = setup();
  feed.start();
  assert.deepEqual(sockets[0].sent, []);
  sockets[0].open();
  assert.deepEqual(sockets[0].sent, [subscribeMessage(IDS)]);
});

test('emits ticks for subscribed coins and reports live once', () => {
  const context = setup();
  startLive(context);
  context.sockets[0].message(BTC_TICK);
  context.sockets[0].message({ ...BTC_TICK, product_id: 'DOGE-USD' });
  context.sockets[0].message(BTC_TICK);
  assert.equal(context.ticks.length, 2);
  assert.deepEqual(context.ticks[0], {
    kind: 'tick',
    id: 'BTC-USD',
    price: 83589.99,
    open24h: 83000,
    time: Date.UTC(2026, 9, 14, 3, 23, 27, 316),
  });
  assert.deepEqual(context.states, ['connecting', 'live']);
});

test('messages this page does not use still prove the feed is alive', () => {
  const context = setup();
  context.feed.start();
  context.sockets[0].open();
  context.sockets[0].message({ type: 'subscriptions', channels: [] });
  assert.deepEqual(context.states, ['connecting', 'live']);
  context.clock.advance(STALE_AFTER_MS - 1);
  context.sockets[0].message('not json');
  context.clock.advance(STALE_AFTER_MS - 1);
  assert.deepEqual(context.states, ['connecting', 'live']);
  assert.deepEqual(context.ticks, []);
});

test('heartbeats keep a quiet market live', () => {
  const context = setup();
  startLive(context);
  for (let second = 0; second < 30; second += 1) {
    context.clock.advance(1000);
    context.sockets[0].message(HEARTBEAT);
  }
  assert.deepEqual(context.states, ['connecting', 'live']);
  assert.equal(context.sockets.length, 1);
});

test('goes stale after 5 s of silence, closes the socket and reconnects', () => {
  const context = setup();
  startLive(context);
  context.clock.advance(STALE_AFTER_MS - 1);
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
  context.clock.advance(STALE_AFTER_MS);
  assert.deepEqual(context.states, ['connecting', 'reconnecting']);
  assert.equal(context.sockets[0].closed, true);
  context.clock.advance(1000);
  assert.equal(context.sockets.length, 2);
});

test('reconnects on close with delays of 1, 2, 4, 8, 15, 15 seconds', () => {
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
  assert.deepEqual(context.states, ['connecting', 'reconnecting']);
});

test('the delay sequence starts over once a connection has delivered a message', () => {
  const context = setup();
  context.feed.start();
  context.sockets[0].serverClose();
  context.clock.advance(1000);
  context.sockets[1].serverClose();
  context.clock.advance(2000);
  assert.equal(context.sockets.length, 3);
  context.sockets[2].open();
  context.sockets[2].message(HEARTBEAT);
  context.sockets[2].serverClose();
  context.clock.advance(999);
  assert.equal(context.sockets.length, 3);
  context.clock.advance(1);
  assert.equal(context.sockets.length, 4);
  assert.deepEqual(context.states, ['connecting', 'reconnecting', 'live', 'reconnecting']);
});

test('a feed error is logged and treated as a failed connection that keeps backing off', () => {
  const context = setup();
  context.feed.start();
  for (const delay of [1000, 2000, 4000]) {
    const socket = context.sockets.at(-1);
    socket.open();
    socket.message({ type: 'error', message: 'Failed to subscribe', reason: 'GHOST-USD is not a valid product' });
    assert.equal(socket.closed, true);
    const before = context.sockets.length;
    context.clock.advance(delay - 1);
    assert.equal(context.sockets.length, before, `no retry before ${delay} ms`);
    context.clock.advance(1);
    assert.equal(context.sockets.length, before + 1, `retry at ${delay} ms`);
  }
  assert.deepEqual(context.states, ['connecting', 'reconnecting']);
  assert.equal(context.errors.length, 3);
  assert.match(context.errors[0], /GHOST-USD is not a valid product/);
});

test('retryNow skips the wait and does not leave a second retry behind', () => {
  const context = setup();
  context.feed.start();
  context.sockets[0].serverClose();
  context.feed.retryNow();
  assert.equal(context.sockets.length, 2);
  context.clock.advance(1000);
  assert.equal(context.sockets.length, 2);
});

test('retryNow does nothing unless the feed is waiting to retry', () => {
  const context = setup();
  context.feed.retryNow();
  assert.equal(context.sockets.length, 0);
  context.feed.start();
  context.feed.retryNow();
  assert.equal(context.sockets.length, 1);
  context.sockets[0].open();
  context.sockets[0].message(HEARTBEAT);
  context.feed.retryNow();
  assert.equal(context.sockets.length, 1);
});

test('stop closes the socket, cancels every timer and silences late events', () => {
  const context = setup();
  startLive(context);
  const lateMessage = context.sockets[0].onmessage;
  const lateClose = context.sockets[0].onclose;
  context.feed.stop();
  assert.equal(context.sockets[0].closed, true);
  assert.equal(context.clock.pending(), 0);
  lateMessage({ data: JSON.stringify(BTC_TICK) });
  lateClose({ code: 1000 });
  context.clock.advance(60000);
  assert.equal(context.sockets.length, 1);
  assert.deepEqual(context.ticks, []);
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

test('events from a replaced socket are ignored', () => {
  const context = setup();
  startLive(context);
  const staleMessage = context.sockets[0].onmessage;
  const staleClose = context.sockets[0].onclose;
  context.clock.advance(STALE_AFTER_MS); // the watchdog drops socket 0
  context.clock.advance(1000); // the retry opens socket 1
  assert.equal(context.sockets.length, 2);
  staleMessage({ data: JSON.stringify(BTC_TICK) });
  staleClose({ code: 1006 });
  assert.deepEqual(context.ticks, []);
  assert.deepEqual(context.states, ['connecting', 'live', 'reconnecting']);
  context.clock.advance(3000);
  assert.equal(context.sockets.length, 2);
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

test('a consumer that throws does not stop the watchdog', () => {
  const context = setup({
    onTick: () => {
      throw new Error('view bug');
    },
  });
  startLive(context);
  assert.throws(() => context.sockets[0].message(BTC_TICK), /view bug/);
  context.clock.advance(STALE_AFTER_MS - 1);
  assert.deepEqual(context.states, ['connecting', 'live']);
  context.clock.advance(1);
  assert.deepEqual(context.states, ['connecting', 'live', 'reconnecting']);
});

test('trades for subscribed coins go to onTrade, not onTick', () => {
  const trades = [];
  const context = setup({ onTrade: (trade) => trades.push(trade) });
  startLive(context);
  const match = {
    type: 'match',
    trade_id: 7,
    product_id: 'BTC-USD',
    price: '83590.01',
    size: '0.1',
    side: 'buy',
    time: '2026-10-14T03:23:28.000000Z',
  };
  context.sockets[0].message(match);
  context.sockets[0].message({ ...match, trade_id: 8, product_id: 'ETH-USD' });
  assert.deepEqual(trades, [{ kind: 'trade', id: 'BTC-USD', price: 83590.01, time: Date.UTC(2026, 9, 14, 3, 23, 28) }]);
  assert.deepEqual(context.ticks, []);
});
