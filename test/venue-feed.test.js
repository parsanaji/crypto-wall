import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createVenueSocket, createWhaleVenues } from '../src/venue-feed.js';
import { VENUE_SOCKETS, venueStreams } from '../src/venues.js';
import { createFakeClock, createFakeSockets } from './helpers/fakes.js';

const COINS = [
  { id: 'BTC-USD', symbol: 'BTC', binance: 'BTCUSDT' },
  { id: 'ZEC-USD', symbol: 'ZEC', binance: 'ZECUSDT' },
];
const spec = (id) => VENUE_SOCKETS.find((entry) => entry.id === id);

const bybitTrade = (symbol, T, p = '100', v = '1', S = 'Buy') => ({
  topic: `publicTrade.${symbol}`,
  type: 'snapshot',
  ts: T,
  data: [{ T, s: symbol, S, v, p, BT: false }],
});

function setup(id = 'bybit-spot', overrides = {}) {
  const clock = createFakeClock();
  const { FakeWebSocket, sockets } = createFakeSockets();
  const trades = [];
  const states = [];
  const infos = [];
  const venue = createVenueSocket({
    spec: spec(id),
    streams: venueStreams(id, COINS, overrides.lookups),
    onTrade: (trade) => trades.push(trade),
    onStatus: (state) => states.push(state),
    WebSocketImpl: FakeWebSocket,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
    random: () => 0.5,
    logger: { info: (...parts) => infos.push(parts.join(' ')), error() {} },
    ...overrides,
  });
  return { clock, sockets, trades, states, infos, venue };
}

test('start opens the socket, subscribes each coin once it opens, and the first message is live', () => {
  const { venue, sockets, states, trades } = setup();
  venue.start();
  venue.start();
  assert.equal(sockets.length, 1);
  assert.equal(sockets[0].url, 'wss://stream.bybit.com/v5/public/spot');
  assert.deepEqual(sockets[0].sent, []);
  sockets[0].open();
  assert.deepEqual(sockets[0].sent.map((text) => JSON.parse(text).args[0]), ['publicTrade.BTCUSDT', 'publicTrade.ZECUSDT']);
  sockets[0].message({ success: true, op: 'subscribe', req_id: 'BTCUSDT' });
  sockets[0].message(bybitTrade('ZECUSDT', 5000, '825.5', '2'));
  assert.deepEqual(states, ['connecting', 'live']);
  assert.deepEqual(trades, [
    { kind: 'trade', id: 'ZEC-USD', venue: 'bybit', market: 'spot', price: 825.5, size: 2, side: 'buy', time: 5000, taker: '5000' },
  ]);
  assert.deepEqual(venue.snapshot(), { state: 'live', trades: 1, streams: 2 });
});

test('a ping goes out every pingEveryMs while open; silence past staleAfterMs reconnects with backoff', () => {
  const { venue, sockets, clock, states } = setup();
  venue.start();
  sockets[0].open();
  sockets[0].message({ success: true, op: 'subscribe', req_id: 'BTCUSDT' });
  clock.advance(20000);
  assert.deepEqual(JSON.parse(sockets[0].sent.at(-1)), { op: 'ping' });
  sockets[0].message({ success: true, ret_msg: 'pong', op: 'ping' }); // the answer keeps it alive
  clock.advance(20000);
  assert.equal(sockets[0].sent.filter((text) => text.includes('ping')).length, 2);
  assert.equal(sockets.length, 1);
  clock.advance(10000); // no answer to the second ping: 30 s after the first answer
  assert.equal(sockets[0].closed, true);
  assert.equal(states.at(-1), 'reconnecting');
  clock.advance(1000); // the first backoff step
  assert.equal(sockets.length, 2);
  sockets[1].open();
  assert.equal(sockets[1].sent.length, 2); // subscribes again
  clock.advance(60000);
  assert.equal(sockets[0].sent.filter((text) => text.includes('ping')).length, 2); // the old one stays quiet
});

test('a socket that closes reconnects; stop closes it and fires nothing later', () => {
  const { venue, sockets, clock, states } = setup();
  venue.start();
  sockets[0].open();
  sockets[0].serverClose();
  assert.equal(states.at(-1), 'reconnecting');
  clock.advance(1000);
  assert.equal(sockets.length, 2);
  venue.stop();
  assert.equal(sockets[1].closed, true);
  assert.equal(states.at(-1), 'stopped');
  clock.advance(120000);
  assert.equal(sockets.length, 2);
  assert.equal(clock.pending(), 0);
});

test('a coin the exchange refuses is dropped quietly, logged once, and never subscribed again', () => {
  const { venue, sockets, clock, infos, trades } = setup('kraken', { streams: venueStreams('kraken', [...COINS, { id: 'ZZZQ-USD', symbol: 'ZZZQ' }]) });
  venue.start();
  sockets[0].open();
  assert.equal(sockets[0].sent.length, 3);
  sockets[0].message({ error: 'Currency pair not supported ZZZQ/USD', method: 'subscribe', success: false, symbol: 'ZZZQ/USD' });
  sockets[0].message({ error: 'again', method: 'subscribe', success: false, symbol: 'ZZZQ/USD' });
  assert.equal(infos.length, 1);
  assert.match(infos[0], /Kraken.*ZZZQ\/USD/);
  sockets[0].message({ channel: 'trade', type: 'update', data: [{ symbol: 'BTC/USD', side: 'sell', price: 42000, qty: 1, timestamp: '2026-12-05T23:53:00.936561Z' }] });
  assert.equal(trades.length, 1);
  sockets[0].serverClose();
  clock.advance(1000);
  sockets[1].open();
  assert.deepEqual(sockets[1].sent.map((text) => JSON.parse(text).params.symbol[0]), ['BTC/USD', 'ZEC/USD']);
  assert.equal(venue.snapshot().streams, 2);
});

test("Hyperliquid's first trades message per coin after each subscribe replays old trades: skipped", () => {
  const lookups = { hyperliquid: new Set(['BTC', 'ZEC']) };
  const { venue, sockets, clock, trades } = setup('hyperliquid', { lookups });
  const message = (coin, time) => ({ channel: 'trades', data: [{ coin, side: 'B', px: '100', sz: '1', time, users: ['0xa', '0xb'] }] });
  venue.start();
  sockets[0].open();
  sockets[0].message(message('BTC', 1)); // replay
  sockets[0].message(message('BTC', 2));
  sockets[0].message(message('ZEC', 3)); // replay
  sockets[0].message(message('ZEC', 4));
  assert.deepEqual(trades.map((trade) => trade.time), [2, 4]);
  assert.equal(venue.snapshot().trades, 2);
  sockets[0].serverClose();
  clock.advance(1000);
  sockets[1].open();
  sockets[1].message(message('BTC', 5)); // replay again on the new connection
  sockets[1].message(message('BTC', 6));
  assert.deepEqual(trades.map((trade) => trade.time), [2, 4, 6]);
});

test('with nothing to subscribe a socket stays idle; add() connects it, or subscribes on the open one', () => {
  const { venue, sockets, states } = setup('okx', { streams: [] });
  venue.start();
  assert.equal(sockets.length, 0);
  assert.deepEqual(states, ['idle']);
  venue.add(venueStreams('okx', COINS));
  assert.equal(sockets.length, 1);
  sockets[0].open();
  assert.equal(sockets[0].sent.length, 2);
  venue.add(venueStreams('okx', COINS, { okxSwaps: new Map([['BTC', 0.01]]) })); // only the new one goes out
  assert.deepEqual(JSON.parse(sockets[0].sent.at(-1)).args[0], { channel: 'trades', instId: 'BTC-USDT-SWAP' });
  assert.equal(sockets[0].sent.length, 3);
  assert.equal(venue.snapshot().streams, 3);
});

test('a socket that cannot be made retries with backoff and never throws', () => {
  const clock = createFakeClock();
  let made = 0;
  const errors = [];
  const venue = createVenueSocket({
    spec: spec('binance'),
    streams: venueStreams('binance', COINS),
    onTrade() {},
    WebSocketImpl: class {
      constructor() {
        made += 1;
        throw new Error('blocked');
      }
    },
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
    random: () => 0.5,
    logger: { info() {}, error: (...parts) => errors.push(parts.join(' ')) },
  });
  venue.start();
  assert.equal(venue.snapshot().state, 'reconnecting');
  clock.advance(1000);
  assert.equal(made, 2);
  venue.stop();
});

// ---- The set: one socket per exchange market, the lookups the streams need.

function setupSet({ answers = {} } = {}) {
  const clock = createFakeClock();
  const { FakeWebSocket, sockets } = createFakeSockets();
  const trades = [];
  const fetched = [];
  const fetchImpl = async (url, init) => {
    fetched.push({ url, body: init?.body ?? null });
    const answer = answers[url] ?? answers[init?.body];
    if (answer instanceof Error) throw answer;
    return { ok: true, json: async () => answer ?? {} };
  };
  const venues = createWhaleVenues({
    coins: COINS,
    fetchImpl,
    onTrade: (trade) => trades.push(trade),
    WebSocketImpl: FakeWebSocket,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
    random: () => 0.5,
    logger: { info() {}, error() {} },
  });
  return { clock, sockets, trades, fetched, venues };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const OKX_BTC = 'https://www.okx.com/api/v5/public/instruments?instType=SWAP&instId=BTC-USDT-SWAP';
const OKX_ZEC = 'https://www.okx.com/api/v5/public/instruments?instType=SWAP&instId=ZEC-USDT-SWAP';
const META = JSON.stringify({ type: 'meta' });

test('nothing opens until start; start opens a socket per exchange market and looks up OKX and Hyperliquid once', async () => {
  const answers = {
    [OKX_BTC]: { code: '0', data: [{ ctType: 'linear', ctVal: '0.01', ctMult: '1', ctValCcy: 'BTC', state: 'live' }] },
    [OKX_ZEC]: { code: '51001', data: [] },
    [META]: { universe: [{ name: 'BTC' }, { name: 'ETH' }] },
  };
  const { venues, sockets, fetched } = setupSet({ answers });
  assert.equal(sockets.length, 0);
  assert.deepEqual(venues.snapshot(), {});
  venues.start();
  // Binance, Bybit spot, Bybit perpetuals, OKX spot and Kraken at once; Hyperliquid after its lookup.
  assert.deepEqual(sockets.map((socket) => socket.url), [
    'wss://data-stream.binance.vision/stream',
    'wss://stream.bybit.com/v5/public/spot',
    'wss://stream.bybit.com/v5/public/linear',
    'wss://ws.okx.com/ws/v5/public',
    'wss://ws.kraken.com/v2',
  ]);
  assert.deepEqual(fetched.map(({ url }) => url).sort(), [OKX_BTC, OKX_ZEC, 'https://api.hyperliquid.xyz/info'].sort());
  assert.equal(fetched.find(({ url }) => url.includes('hyperliquid')).body, META);
  await settle();
  assert.equal(sockets.length, 6);
  assert.equal(sockets[5].url, 'wss://api.hyperliquid.xyz/ws');
  for (const socket of sockets) socket.open();
  assert.deepEqual(sockets[5].sent.map((text) => JSON.parse(text).subscription.coin), ['BTC']);
  assert.deepEqual(sockets[3].sent.map((text) => JSON.parse(text).args[0].instId), ['BTC-USDT', 'ZEC-USDT', 'BTC-USDT-SWAP']);
  assert.deepEqual(Object.keys(venues.snapshot()), ['binance', 'bybit-spot', 'bybit-perp', 'okx', 'hyperliquid', 'kraken']);
  // Stop closes all of them; start again reuses the lookups.
  venues.stop();
  assert.ok(sockets.every((socket) => socket.closed));
  assert.equal(venues.snapshot().okx.state, 'stopped');
  venues.start();
  await settle();
  assert.equal(fetched.length, 3);
  assert.equal(sockets.length, 12);
  venues.stop();
});

test('trades of every socket go to onTrade; a failed lookup is tried again later, only while running', async () => {
  const { venues, sockets, fetched, clock, trades } = setupSet({ answers: { [META]: new Error('offline'), [OKX_BTC]: new Error('offline') } });
  venues.start();
  await settle();
  assert.equal(sockets.length, 5);
  sockets[1].open();
  sockets[1].message(bybitTrade('BTCUSDT', 9, '42000', '2', 'Sell'));
  assert.deepEqual(trades.map(({ venue, side }) => `${venue} ${side}`), ['bybit sell']);
  const before = fetched.length;
  clock.advance(1000);
  await settle();
  assert.ok(fetched.length > before);
  venues.stop();
  const stopped = fetched.length;
  clock.advance(60000);
  await settle();
  assert.equal(fetched.length, stopped);
});
