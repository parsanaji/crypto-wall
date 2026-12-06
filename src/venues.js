// The big exchanges' public trade streams behind the whale pops (slice 10c), and the only file that
// knows their formats: Binance spot, Bybit spot and perpetuals, OKX spot and perpetuals, Hyperliquid
// perpetuals and Kraken spot (Coinbase's own stays in coinbase.js). For each socket: its address,
// its heartbeat, each coin's symbol there, the subscribe messages, and a parser that turns one raw
// message into trades of the wall's shape { kind, id, venue, market, price, size, side, time, taker }
// (side the taker's, size in coins, time the exchange's trade time in ms, a USDT price counted as
// dollars). These exchanges do not name the taker's order, so `taker` is what tells one order's
// fills apart there: the matching engine's time in ms (Binance, Bybit, OKX), the exact microsecond
// timestamp (Kraken), and the block time with a short hash of the taker's wallet on Hyperliquid,
// whose blocks hold many orders at one time (the wallet never leaves this file). Also the two
// lookups the streams need: OKX's perpetual contract sizes and the coins Hyperliquid lists. Pure:
// no sockets, no network, no clock.

export const VENUE_NAMES = Object.freeze({
  coinbase: 'Coinbase',
  binance: 'Binance',
  bybit: 'Bybit',
  okx: 'OKX',
  hyperliquid: 'Hyperliquid',
  kraken: 'Kraken',
});

// The exchange's name, Coinbase for a pop that has none (every pop was Coinbase's before 10c).
export const venueName = (venue) => VENUE_NAMES[venue] ?? VENUE_NAMES.coinbase;

// The card's words for where an order traded: `Binance`, `Bybit perpetuals`.
export const venueText = (venue, market) => (market === 'perp' ? `${venueName(venue)} perpetuals` : venueName(venue));

// One socket per entry. Each sends `ping` every pingEveryMs (Bybit and OKX drop a socket silent for
// 30 s, Hyperliquid one silent for 60 s; Binance answers LIST_SUBSCRIPTIONS, Kraken a ping), so
// every socket hears something at least that often and staleAfterMs of silence means it is dead.
// replaysFirst: the first trades message of each subscription replays old trades (Hyperliquid).
const socket = (id, venue, url, ping, replaysFirst = false) =>
  Object.freeze({ id, venue, url, ping, pingEveryMs: 20000, staleAfterMs: 30000, replaysFirst });

export const VENUE_SOCKETS = Object.freeze([
  socket('binance', 'binance', 'wss://data-stream.binance.vision/stream', JSON.stringify({ method: 'LIST_SUBSCRIPTIONS', id: 2 })),
  socket('bybit-spot', 'bybit', 'wss://stream.bybit.com/v5/public/spot', JSON.stringify({ op: 'ping' })),
  socket('bybit-perp', 'bybit', 'wss://stream.bybit.com/v5/public/linear', JSON.stringify({ op: 'ping' })),
  socket('okx', 'okx', 'wss://ws.okx.com/ws/v5/public', 'ping'),
  socket('hyperliquid', 'hyperliquid', 'wss://api.hyperliquid.xyz/ws', JSON.stringify({ method: 'ping' }), true),
  socket('kraken', 'kraken', 'wss://ws.kraken.com/v2', JSON.stringify({ method: 'ping' })),
]);

// Exchanges send numbers as strings (Kraken as numbers). Anything not positive and finite is null.
function toPositive(value) {
  const number = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN;
  return Number.isFinite(number) && number > 0 ? number : null;
}

const isObject = (value) => value !== null && typeof value === 'object';
const symbolOf = (coin) => (isObject(coin) && typeof coin.symbol === 'string' ? coin.symbol : null);

// A coin's streams on one socket: [{ name, coin, market, contract }], `name` the exchange's own
// symbol, `contract` the coins in one OKX perpetual contract. `lookups` = { okxSwaps: Map(symbol ->
// coins per contract), hyperliquid: Set of the coins it lists }; without them OKX's perpetuals and
// all of Hyperliquid are left out.
export function venueStreams(id, coins, lookups = {}) {
  const streams = [];
  const list = Array.isArray(coins) ? coins : [];
  const add = (coin, name, market, contract = 1) => streams.push({ name, coin: coin.id, market, contract });
  for (const coin of list) {
    const symbol = symbolOf(coin);
    if (symbol === null) continue;
    if (id === 'binance') add(coin, typeof coin.binance === 'string' ? coin.binance : `${symbol}USDT`, 'spot');
    else if (id === 'bybit-spot') add(coin, `${symbol}USDT`, 'spot');
    else if (id === 'bybit-perp') add(coin, `${symbol}USDT`, 'perp');
    else if (id === 'okx') add(coin, `${symbol}-USDT`, 'spot');
    else if (id === 'hyperliquid' && lookups?.hyperliquid?.has(symbol)) add(coin, symbol, 'perp');
    else if (id === 'kraken') add(coin, `${symbol}/USD`, 'spot');
  }
  // OKX's perpetuals after its spot markets, each with its contract size.
  if (id === 'okx' && lookups?.okxSwaps instanceof Map) {
    for (const coin of list) {
      const symbol = symbolOf(coin);
      const contract = symbol === null ? null : lookups.okxSwaps.get(symbol);
      if (toPositive(contract) !== null) add(coin, `${symbol}-USDT-SWAP`, 'perp', contract);
    }
  }
  return streams;
}

// The messages that subscribe to `streams`: one per stream, since Bybit, OKX and Kraken refuse a
// symbol they do not list per message (a refusal then costs only that coin); Binance accepts any
// stream name, so one message holds them all (and stays inside its 5 messages a second).
export function subscribeMessages(id, streams) {
  const list = Array.isArray(streams) ? streams : [];
  if (list.length === 0) return [];
  if (id === 'binance') {
    return [JSON.stringify({ method: 'SUBSCRIBE', params: list.map((stream) => `${stream.name.toLowerCase()}@aggTrade`), id: 1 })];
  }
  return list.map(({ name }) => {
    if (id === 'bybit-spot' || id === 'bybit-perp') return JSON.stringify({ op: 'subscribe', args: [`publicTrade.${name}`], req_id: name });
    if (id === 'okx') return JSON.stringify({ op: 'subscribe', args: [{ channel: 'trades', instId: name }] });
    if (id === 'hyperliquid') return JSON.stringify({ method: 'subscribe', subscription: { type: 'trades', coin: name } });
    return JSON.stringify({ method: 'subscribe', params: { channel: 'trade', symbol: [name], snapshot: false } });
  });
}

// FNV-1a, so a Hyperliquid taker's wallet becomes a short order id and is never kept.
function shortHash(text) {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36);
}

function trade(stream, venue, price, size, side, time, taker) {
  return { kind: 'trade', id: stream.coin, venue, market: stream.market, price, size, side, time, taker };
}

// One fill as each exchange writes it, or null. `streams` is Map(name -> stream).
const FILLS = {
  binance(data, streams) {
    if (!isObject(data) || data.e !== 'aggTrade') return null;
    const stream = streams.get(data.s);
    const price = toPositive(data.p);
    const size = toPositive(data.q);
    if (stream === undefined || price === null || size === null || !Number.isFinite(data.T)) return null;
    // m: the buyer was the maker, so the seller took the trade.
    if (data.m !== true && data.m !== false) return null;
    return trade(stream, 'binance', price, size, data.m ? 'sell' : 'buy', data.T, String(data.T));
  },
  bybit(data, streams) {
    const stream = isObject(data) ? streams.get(data.s) : undefined;
    const price = toPositive(data?.p);
    const size = toPositive(data?.v);
    const side = data?.S === 'Buy' ? 'buy' : data?.S === 'Sell' ? 'sell' : null;
    if (stream === undefined || price === null || size === null || side === null || !Number.isFinite(data.T)) return null;
    return trade(stream, 'bybit', price, size, side, data.T, String(data.T));
  },
  okx(data, streams) {
    const stream = isObject(data) ? streams.get(data.instId) : undefined;
    const price = toPositive(data?.px);
    const contracts = toPositive(data?.sz);
    const time = toPositive(data?.ts);
    const side = data?.side === 'buy' || data?.side === 'sell' ? data.side : null;
    if (stream === undefined || price === null || contracts === null || time === null || side === null) return null;
    return trade(stream, 'okx', price, contracts * stream.contract, side, time, String(data.ts));
  },
  hyperliquid(data, streams) {
    const stream = isObject(data) ? streams.get(data.coin) : undefined;
    const price = toPositive(data?.px);
    const size = toPositive(data?.sz);
    const side = data?.side === 'B' ? 'buy' : data?.side === 'A' ? 'sell' : null;
    if (stream === undefined || price === null || size === null || side === null || !Number.isFinite(data.time)) return null;
    // users is [buyer, seller]: the taker of a buy is the buyer.
    const users = Array.isArray(data.users) ? data.users : [];
    const wallet = users[side === 'buy' ? 0 : 1];
    const taker = `${data.time} ${typeof wallet === 'string' ? shortHash(wallet) : '?'}`;
    return trade(stream, 'hyperliquid', price, size, side, data.time, taker);
  },
  kraken(data, streams) {
    const stream = isObject(data) ? streams.get(data.symbol) : undefined;
    const price = toPositive(data?.price);
    const size = toPositive(data?.qty);
    const side = data?.side === 'buy' || data?.side === 'sell' ? data.side : null;
    // Microseconds: Date.parse is only specified for milliseconds (as in coinbase.js).
    const time = typeof data?.timestamp === 'string' ? Date.parse(data.timestamp.replace(/(\.\d{3})\d+/, '$1')) : NaN;
    if (stream === undefined || price === null || size === null || side === null || !Number.isFinite(time)) return null;
    return trade(stream, 'kraken', price, size, side, time, data.timestamp);
  },
};

// The fills a message holds, the exchange's refusal of a symbol, and the stream it belongs to.
function read(id, message, streams) {
  const result = { trades: [], refused: null, stream: null };
  const fills = (list, fill) => {
    for (const data of Array.isArray(list) ? list : []) {
      const found = fill(data, streams);
      if (found !== null) result.trades.push(found);
    }
  };
  if (id === 'binance') {
    const found = FILLS.binance(message.data, streams);
    if (found !== null) result.trades.push(found);
  } else if (id === 'bybit-spot' || id === 'bybit-perp') {
    if (message.success === false && message.op === 'subscribe' && typeof message.req_id === 'string') result.refused = message.req_id;
    else if (typeof message.topic === 'string' && message.topic.startsWith('publicTrade.')) fills(message.data, FILLS.bybit);
  } else if (id === 'okx') {
    if (message.event === 'error' && typeof message.msg === 'string') {
      const named = /instId:([A-Za-z0-9-]+)/.exec(message.msg);
      result.refused = named === null ? null : named[1];
    } else if (message.arg?.channel === 'trades') fills(message.data, FILLS.okx);
  } else if (id === 'hyperliquid') {
    if (message.channel === 'trades' && Array.isArray(message.data)) {
      result.stream = typeof message.data[0]?.coin === 'string' ? message.data[0].coin : null;
      fills(message.data, FILLS.hyperliquid);
    }
  } else if (id === 'kraken') {
    if (message.method === 'subscribe' && message.success === false && typeof message.symbol === 'string') result.refused = message.symbol;
    // A snapshot is trades from before the subscribe: never counted.
    else if (message.channel === 'trade' && message.type === 'update') fills(message.data, FILLS.kraken);
  }
  return result;
}

// One raw message of socket `id`: { trades, refused, stream } (refused: the symbol the exchange
// would not subscribe; stream: the coin a Hyperliquid trades message is for), or null for text that
// is not JSON and not OKX's `pong`. `streams` is Map(name -> stream) of what was subscribed.
export function parseVenueMessage(id, raw, streams) {
  if (typeof raw !== 'string') return null;
  if (raw === 'pong') return { trades: [], refused: null, stream: null };
  let message;
  try {
    message = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isObject(message)) return null;
  return read(id, message, streams instanceof Map ? streams : new Map());
}

// ---- Lookups (fetched once a session by venue-feed.js).

// One coin's OKX USDT perpetual; an unknown one answers code 51001 with no data.
export const okxSwapUrl = (symbol) => `https://www.okx.com/api/v5/public/instruments?instType=SWAP&instId=${symbol}-USDT-SWAP`;

// Coins per contract of a live linear perpetual in the coin itself, else null.
export function parseOkxContract(body, symbol) {
  const entry = isObject(body) && Array.isArray(body.data) ? body.data[0] : null;
  if (!isObject(entry) || entry.ctType !== 'linear' || entry.ctValCcy !== symbol) return null;
  if (entry.state !== undefined && entry.state !== 'live') return null;
  const value = toPositive(entry.ctVal);
  const multiplier = toPositive(entry.ctMult ?? '1');
  return value === null || multiplier === null ? null : value * multiplier;
}

// Hyperliquid's info endpoint: POST { type: 'meta' } answers { universe: [{ name, isDelisted }] }.
export const HYPERLIQUID_INFO_URL = 'https://api.hyperliquid.xyz/info';

// The coins Hyperliquid trades now, or null for an answer that is not its meta.
export function parseHyperliquidCoins(body) {
  if (!isObject(body) || !Array.isArray(body.universe)) return null;
  const names = new Set();
  for (const entry of body.universe) {
    if (isObject(entry) && typeof entry.name === 'string' && entry.isDelisted !== true) names.add(entry.name);
  }
  return names;
}
