import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  HYPERLIQUID_INFO_URL,
  VENUE_SOCKETS,
  okxSwapUrl,
  parseHyperliquidCoins,
  parseOkxContract,
  parseVenueMessage,
  subscribeMessages,
  venueName,
  venueStreams,
  venueText,
} from '../src/venues.js';

const COINS = [
  { id: 'BTC-USD', symbol: 'BTC', binance: 'BTCUSDT' },
  { id: 'SOL-USD', symbol: 'SOL' },
  { id: 'ZEC-USD', symbol: 'ZEC', binance: 'ZECUSDT' },
];

const spec = (id) => VENUE_SOCKETS.find((entry) => entry.id === id);
const index = (id, lookups = {}) => new Map(venueStreams(id, COINS, lookups).map((stream) => [stream.name, stream]));
const parse = (id, message, lookups) =>
  parseVenueMessage(id, typeof message === 'string' ? message : JSON.stringify(message), index(id, lookups));

test('the six whale exchanges, each socket with its address, market and heartbeat', () => {
  assert.deepEqual(
    VENUE_SOCKETS.map(({ id, venue, url }) => [id, venue, url]),
    [
      ['binance', 'binance', 'wss://data-stream.binance.vision/stream'],
      ['bybit-spot', 'bybit', 'wss://stream.bybit.com/v5/public/spot'],
      ['bybit-perp', 'bybit', 'wss://stream.bybit.com/v5/public/linear'],
      ['okx', 'okx', 'wss://ws.okx.com/ws/v5/public'],
      ['hyperliquid', 'hyperliquid', 'wss://api.hyperliquid.xyz/ws'],
      ['kraken', 'kraken', 'wss://ws.kraken.com/v2'],
    ],
  );
  for (const entry of VENUE_SOCKETS) {
    assert.ok(Object.isFrozen(entry));
    // Bybit and OKX drop a socket that has sent nothing for 30 s; every ping gets an answer, so a
    // quiet market never trips the watchdog.
    assert.ok(entry.pingEveryMs > 0 && entry.pingEveryMs <= 20000, entry.id);
    assert.ok(entry.staleAfterMs > entry.pingEveryMs, entry.id);
    assert.equal(typeof entry.ping, 'string');
  }
  assert.equal(spec('okx').ping, 'ping');
  assert.deepEqual(JSON.parse(spec('bybit-spot').ping), { op: 'ping' });
  assert.deepEqual(JSON.parse(spec('hyperliquid').ping), { method: 'ping' });
  assert.equal(spec('hyperliquid').replaysFirst, true);
  assert.equal(spec('binance').replaysFirst, false);
});

test('names for the card and the chip', () => {
  assert.equal(venueName('coinbase'), 'Coinbase');
  assert.equal(venueName('okx'), 'OKX');
  assert.equal(venueName('hyperliquid'), 'Hyperliquid');
  assert.equal(venueName(undefined), 'Coinbase'); // a pop from before slice 10c
  assert.equal(venueText('binance', 'spot'), 'Binance');
  assert.equal(venueText('bybit', 'perp'), 'Bybit perpetuals');
  assert.equal(venueText('hyperliquid', 'perp'), 'Hyperliquid perpetuals');
  assert.equal(venueText('kraken'), 'Kraken');
});

test("each coin's symbol on each exchange", () => {
  const names = (id, lookups) => venueStreams(id, COINS, lookups).map(({ name, coin, market }) => `${name} ${coin} ${market}`);
  // Binance: the coin's own pair when it has one, else SYMBOLUSDT.
  assert.deepEqual(names('binance'), ['BTCUSDT BTC-USD spot', 'SOLUSDT SOL-USD spot', 'ZECUSDT ZEC-USD spot']);
  assert.deepEqual(names('bybit-spot'), ['BTCUSDT BTC-USD spot', 'SOLUSDT SOL-USD spot', 'ZECUSDT ZEC-USD spot']);
  assert.deepEqual(names('bybit-perp'), ['BTCUSDT BTC-USD perp', 'SOLUSDT SOL-USD perp', 'ZECUSDT ZEC-USD perp']);
  assert.deepEqual(names('kraken'), ['BTC/USD BTC-USD spot', 'SOL/USD SOL-USD spot', 'ZEC/USD ZEC-USD spot']);
  // OKX spot always; its perpetuals only with their contract size known (from the lookup).
  assert.deepEqual(names('okx'), ['BTC-USDT BTC-USD spot', 'SOL-USDT SOL-USD spot', 'ZEC-USDT ZEC-USD spot']);
  const okxSwaps = new Map([['BTC', 0.01], ['ZEC', 0.01]]);
  assert.deepEqual(names('okx', { okxSwaps }), [
    'BTC-USDT BTC-USD spot',
    'SOL-USDT SOL-USD spot',
    'ZEC-USDT ZEC-USD spot',
    'BTC-USDT-SWAP BTC-USD perp',
    'ZEC-USDT-SWAP ZEC-USD perp',
  ]);
  assert.equal(venueStreams('okx', COINS, { okxSwaps }).find((s) => s.name === 'BTC-USDT-SWAP').contract, 0.01);
  // Hyperliquid closes the whole socket on an unknown coin, so only the coins it lists.
  assert.deepEqual(names('hyperliquid'), []);
  assert.deepEqual(names('hyperliquid', { hyperliquid: new Set(['BTC', 'ZEC', 'ETH']) }), ['BTC BTC-USD perp', 'ZEC ZEC-USD perp']);
  assert.deepEqual(venueStreams('nope', COINS), []);
  assert.deepEqual(venueStreams('binance', null), []);
});

test('subscribe messages: one per coin where a refusal is per message; Binance all at once', () => {
  const sub = (id, lookups) => subscribeMessages(id, venueStreams(id, COINS, lookups)).map((text) => JSON.parse(text));
  assert.deepEqual(sub('binance'), [
    { method: 'SUBSCRIBE', params: ['btcusdt@aggTrade', 'solusdt@aggTrade', 'zecusdt@aggTrade'], id: 1 },
  ]);
  assert.deepEqual(sub('bybit-spot')[0], { op: 'subscribe', args: ['publicTrade.BTCUSDT'], req_id: 'BTCUSDT' });
  assert.equal(sub('bybit-perp').length, 3);
  assert.deepEqual(sub('okx', { okxSwaps: new Map([['BTC', 0.01]]) }).at(-1), {
    op: 'subscribe',
    args: [{ channel: 'trades', instId: 'BTC-USDT-SWAP' }],
  });
  assert.deepEqual(sub('hyperliquid', { hyperliquid: new Set(['SOL']) }), [
    { method: 'subscribe', subscription: { type: 'trades', coin: 'SOL' } },
  ]);
  assert.deepEqual(sub('kraken')[2], { method: 'subscribe', params: { channel: 'trade', symbol: ['ZEC/USD'], snapshot: false } });
  assert.deepEqual(subscribeMessages('binance', []), []);
});

// ---- Real messages, captured 2026-12-05.

test('Binance aggTrade: m true is a taker sell; one order is the run of one trade time', () => {
  const result = parse('binance', {
    stream: 'zecusdt@aggTrade',
    data: { e: 'aggTrade', E: 1796514755609, s: 'ZECUSDT', a: 267979660, p: '825.53000000', q: '2.30500000', f: 370162406, l: 370162408, T: 1796514755608, m: true, M: true },
  });
  assert.deepEqual(result.trades, [
    { kind: 'trade', id: 'ZEC-USD', venue: 'binance', market: 'spot', price: 825.53, size: 2.305, side: 'sell', time: 1796514755608, taker: '1796514755608' },
  ]);
  assert.equal(result.refused, null);
  const buy = parse('binance', {
    stream: 'zecusdt@aggTrade',
    data: { e: 'aggTrade', s: 'ZECUSDT', p: '825.65000000', q: '0.25600000', T: 1796514755656, m: false },
  });
  assert.equal(buy.trades[0].side, 'buy');
  // Answers, other symbols and broken trades carry nothing.
  assert.deepEqual(parse('binance', { result: null, id: 1 }).trades, []);
  assert.deepEqual(parse('binance', { stream: 'x', data: { e: 'aggTrade', s: 'DOGEUSDT', p: '1', q: '1', T: 1, m: true } }).trades, []);
  assert.deepEqual(parse('binance', { stream: 'x', data: { e: 'aggTrade', s: 'ZECUSDT', p: '0', q: '1', T: 1, m: true } }).trades, []);
  assert.equal(parse('binance', 'not json'), null);
});

test('Bybit publicTrade: S is the taker side, v the size in coins, spot and perpetuals', () => {
  const spot = parse('bybit-spot', {
    topic: 'publicTrade.SOLUSDT',
    ts: 1796514762190,
    type: 'snapshot',
    data: [{ i: '2210000001679502970', T: 1796514762188, p: '56.44', v: '3.5', S: 'Sell', seq: 172519274931, s: 'SOLUSDT', BT: false, RPI: false }],
  });
  assert.deepEqual(spot.trades, [
    { kind: 'trade', id: 'SOL-USD', venue: 'bybit', market: 'spot', price: 56.44, size: 3.5, side: 'sell', time: 1796514762188, taker: '1796514762188' },
  ]);
  const perp = parse('bybit-perp', {
    topic: 'publicTrade.BTCUSDT',
    type: 'snapshot',
    ts: 1796514759005,
    data: [
      { T: 1796514759003, s: 'BTCUSDT', S: 'Sell', v: '0.002', p: '42956.00', L: 'MinusTick', i: 'c2265198', BT: false, RPI: false, seq: 863822776010 },
      { T: 1796514759003, s: 'BTCUSDT', S: 'Sell', v: '0.007', p: '42955.90', L: 'MinusTick', i: '11a086c0', BT: false, RPI: false, seq: 863822776010 },
    ],
  });
  assert.deepEqual(
    perp.trades.map(({ market, price, size, side, taker }) => [market, price, size, side, taker]),
    [
      ['perp', 42956, 0.002, 'sell', '1796514759003'],
      ['perp', 42955.9, 0.007, 'sell', '1796514759003'],
    ],
  );
  // The answers: subscribed, pong, and a refused symbol (by its req_id).
  assert.deepEqual(parse('bybit-spot', { success: true, ret_msg: 'pong', op: 'ping' }).trades, []);
  const refused = parse('bybit-spot', { success: false, ret_msg: 'Invalid symbol :[publicTrade.ZZZQUSDT]', req_id: 'ZZZQUSDT', op: 'subscribe' });
  assert.equal(refused.refused, 'ZZZQUSDT');
  const linear = parse('bybit-perp', { success: false, ret_msg: 'error:handler not found,topic:publicTrade.ZZZQUSDT', req_id: 'ZZZQUSDT', op: 'subscribe' });
  assert.equal(linear.refused, 'ZZZQUSDT');
});

test('OKX trades: side is the taker side; a perpetual size is contracts times their coins', () => {
  const lookups = { okxSwaps: new Map([['BTC', 0.01]]) };
  const swap = parse(
    'okx',
    { arg: { channel: 'trades', instId: 'BTC-USDT-SWAP' }, data: [{ instId: 'BTC-USDT-SWAP', tradeId: '3227016147', px: '42961.7', sz: '0.02', side: 'sell', ts: '1796514754297', count: '2', source: '0', seqId: 362172965382 }] },
    lookups,
  );
  assert.equal(swap.trades.length, 1);
  const [trade] = swap.trades;
  assert.deepEqual({ ...trade, size: 0 }, { kind: 'trade', id: 'BTC-USD', venue: 'okx', market: 'perp', price: 42961.7, size: 0, side: 'sell', time: 1796514754297, taker: '1796514754297' });
  assert.ok(Math.abs(trade.size - 0.0002) < 1e-12);
  const spot = parse('okx', { arg: { channel: 'trades', instId: 'ZEC-USDT' }, data: [{ instId: 'ZEC-USDT', px: '825.11', sz: '2', side: 'buy', ts: '1796514753354' }] });
  assert.deepEqual(spot.trades.map(({ market, size, side }) => [market, size, side]), [['spot', 2, 'buy']]);
  // A perpetual whose contract size is not known yet is not counted.
  assert.deepEqual(parse('okx', { arg: { channel: 'trades', instId: 'SOL-USDT-SWAP' }, data: [{ instId: 'SOL-USDT-SWAP', px: '56', sz: '1', side: 'buy', ts: '1' }] }).trades, []);
  assert.equal(parse('okx', 'pong').trades.length, 0);
  const refused = parse('okx', {
    event: 'error',
    msg: "Subscribe failed, wrong URL or channel:trades,instId:ZZZQ-USDT-SWAP doesn't exist. Please use the correct URL, channel and parameters referring to API document.",
    code: '60018',
    connId: 'ab79eb21',
  });
  assert.equal(refused.refused, 'ZZZQ-USDT-SWAP');
});

test('Hyperliquid trades: B is a taker buy; one order is one taker at one block time; the stream is named', () => {
  const lookups = { hyperliquid: new Set(['ZEC']) };
  const result = parse(
    'hyperliquid',
    {
      channel: 'trades',
      data: [
        { coin: 'ZEC', side: 'B', px: '826.27', sz: '0.04', time: 1796514910053, hash: '0x00', tid: 96124466899062, users: ['0x1111111111111111111111111111111111111111', '0x2222222222222222222222222222222222222222'] },
        { coin: 'ZEC', side: 'B', px: '826.27', sz: '0.02', time: 1796514910053, hash: '0x00', tid: 310382032449368, users: ['0x3333333333333333333333333333333333333333', '0x2222222222222222222222222222222222222222'] },
        { coin: 'ZEC', side: 'A', px: '826.20', sz: '1', time: 1796514910053, hash: '0x00', tid: 1, users: ['0x2222222222222222222222222222222222222222', '0x3333333333333333333333333333333333333333'] },
      ],
    },
    lookups,
  );
  assert.equal(result.stream, 'ZEC');
  const [one, two, three] = result.trades;
  assert.deepEqual(
    { ...one, taker: '' },
    { kind: 'trade', id: 'ZEC-USD', venue: 'hyperliquid', market: 'perp', price: 826.27, size: 0.04, side: 'buy', time: 1796514910053, taker: '' },
  );
  // Two takers in one block are two orders; the taker of a sell is the seller (the second user).
  assert.notEqual(one.taker, two.taker);
  assert.equal(three.side, 'sell');
  assert.equal(three.taker, two.taker);
  // The wallet address never leaves the parser: the order id is a short hash of it.
  for (const trade of result.trades) assert.ok(!trade.taker.includes('0x') && trade.taker.startsWith('1796514910053 '));
  assert.deepEqual(parse('hyperliquid', { channel: 'pong' }).trades, []);
  assert.deepEqual(parse('hyperliquid', { channel: 'subscriptionResponse', data: { method: 'subscribe' } }).trades, []);
});

test('Kraken trade: side is the taker side; one order is one exact (microsecond) timestamp', () => {
  const result = parse('kraken', {
    channel: 'trade',
    type: 'update',
    data: [
      { symbol: 'BTC/USD', side: 'buy', price: 42959.1, qty: 0.04029278, ord_type: 'limit', trade_id: 120306504, timestamp: '2026-12-05T23:53:00.936561Z' },
      { symbol: 'BTC/USD', side: 'buy', price: 42959.1, qty: 0.02672163, ord_type: 'limit', trade_id: 120306505, timestamp: '2026-12-05T23:53:00.936871Z' },
    ],
  });
  const time = Date.UTC(2026, 11, 5, 23, 53, 0, 936);
  assert.deepEqual(result.trades[0], {
    kind: 'trade',
    id: 'BTC-USD',
    venue: 'kraken',
    market: 'spot',
    price: 42959.1,
    size: 0.04029278,
    side: 'buy',
    time,
    taker: '2026-12-05T23:53:00.936561Z',
  });
  assert.equal(result.trades[1].time, time); // the same millisecond, another order
  assert.notEqual(result.trades[1].taker, result.trades[0].taker);
  // A snapshot (old trades) is never counted; heartbeats and pongs carry nothing.
  assert.deepEqual(parse('kraken', { channel: 'trade', type: 'snapshot', data: [{ symbol: 'BTC/USD', side: 'buy', price: 1, qty: 1, timestamp: '2026-12-05T23:53:00.936561Z' }] }).trades, []);
  assert.deepEqual(parse('kraken', { channel: 'heartbeat' }).trades, []);
  assert.equal(parse('kraken', { error: 'Currency pair not supported ZZZQ/USD', method: 'subscribe', success: false, symbol: 'ZZZQ/USD' }).refused, 'ZZZQ/USD');
});

test('lookups: OKX perpetual contract sizes and the coins Hyperliquid lists', () => {
  assert.equal(okxSwapUrl('BTC'), 'https://www.okx.com/api/v5/public/instruments?instType=SWAP&instId=BTC-USDT-SWAP');
  const body = { code: '0', data: [{ ctMult: '1', ctType: 'linear', ctVal: '0.01', ctValCcy: 'BTC', instId: 'BTC-USDT-SWAP', state: 'live' }] };
  assert.equal(parseOkxContract(body, 'BTC'), 0.01);
  assert.equal(parseOkxContract({ code: '0', data: [{ ...body.data[0], ctMult: '10' }] }, 'BTC'), 0.1);
  assert.equal(parseOkxContract({ code: '51001', data: [], msg: "Instrument ID doesn't exist." }, 'ZZZQ'), null);
  assert.equal(parseOkxContract({ code: '0', data: [{ ...body.data[0], ctType: 'inverse' }] }, 'BTC'), null);
  assert.equal(parseOkxContract({ code: '0', data: [{ ...body.data[0], ctValCcy: 'USD' }] }, 'BTC'), null);
  assert.equal(parseOkxContract({ code: '0', data: [{ ...body.data[0], state: 'suspend' }] }, 'BTC'), null);
  assert.equal(parseOkxContract(null, 'BTC'), null);
  assert.equal(HYPERLIQUID_INFO_URL, 'https://api.hyperliquid.xyz/info');
  const coins = parseHyperliquidCoins({ universe: [{ name: 'BTC' }, { name: 'MATIC', isDelisted: true }, { name: 'SOL' }, null, { name: 7 }] });
  assert.deepEqual([...coins], ['BTC', 'SOL']);
  assert.equal(parseHyperliquidCoins({}), null);
});
