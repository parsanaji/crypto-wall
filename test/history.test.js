import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MAX_TRADE_PAGES, TRADE_HISTORY_MS, loadHistory } from '../src/history.js';
import { intervalById } from '../src/intervals.js';

const NOW = Date.UTC(2026, 9, 14, 12, 0, 30, 500);
const NOON_S = Date.UTC(2026, 9, 14, 12, 0, 0) / 1000;
const COIN = { id: 'BTC-USD', binance: 'BTCUSDT' };
const now = () => NOW;

// A fetch that records URLs and answers from `handler(url, count, signal)` → { status?, body }.
function fakeFetch(handler) {
  const urls = [];
  const fetchImpl = async (url, { signal } = {}) => {
    urls.push(url);
    signal?.throwIfAborted();
    const { status = 200, body } = await handler(url, urls.length, signal);
    return { ok: status >= 200 && status < 300, status, json: async () => body };
  };
  return { fetchImpl, urls };
}

const waitForAbort = (signal) =>
  new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));

// A page of trades, newest first like Coinbase sends them; offsets are ms before NOW.
const page = (firstId, offsets) =>
  offsets.map((offset, index) => ({
    trade_id: firstId - index,
    price: String(100 + index),
    size: '1',
    side: 'buy',
    time: new Date(NOW - offset).toISOString(),
  }));

test('a Coinbase candle size is one request covering the bars shown', async () => {
  const { fetchImpl, urls } = fakeFetch(() => ({ body: [[NOON_S, 99, 101, 100, 100.5, 3]] }));
  const bars = await loadHistory({ source: 'coinbase', coin: COIN, interval: intervalById('1m'), fetchImpl, now });
  assert.deepEqual(urls, [
    'https://api.exchange.coinbase.com/products/BTC-USD/candles?granularity=60&start=2026-10-14T07:01:00.000Z&end=2026-10-14T12:00:30.500Z',
  ]);
  assert.deepEqual(bars, [{ time: NOON_S, open: 100, high: 101, low: 99, close: 100.5 }]);
});

test('each candle size asks once with its own granularity and at most 300 buckets', async () => {
  for (const id of ['1m', '5m', '15m', '1h', '1d']) {
    const interval = intervalById(id);
    const { fetchImpl, urls } = fakeFetch(() => ({ body: [] }));
    await loadHistory({ source: 'coinbase', coin: COIN, interval, fetchImpl, now });
    assert.equal(urls.length, 1, id);
    const url = new URL(urls[0]);
    assert.equal(url.searchParams.get('granularity'), String(interval.coinbaseGranularity));
    const span = Date.parse(url.searchParams.get('end')) - Date.parse(url.searchParams.get('start'));
    const bucket = interval.seconds * 1000;
    assert.ok(span > (interval.shown - 1) * bucket && span <= interval.shown * bucket, `${id}: span ${span}`);
  }
});

test('1s history pages back through trades until it reaches 10 minutes', async () => {
  assert.equal(TRADE_HISTORY_MS, 600_000);
  const pages = [page(300, [1_000, 100_000, 200_000]), page(297, [300_000, 450_000]), page(295, [500_000, 650_000])];
  const { fetchImpl, urls } = fakeFetch((url, count) => ({ body: pages[count - 1] }));
  const bars = await loadHistory({ source: 'coinbase', coin: COIN, interval: intervalById('1s'), fetchImpl, now });
  assert.deepEqual(urls, [
    'https://api.exchange.coinbase.com/products/BTC-USD/trades?limit=1000',
    'https://api.exchange.coinbase.com/products/BTC-USD/trades?limit=1000&after=298',
    'https://api.exchange.coinbase.com/products/BTC-USD/trades?limit=1000&after=296',
  ]);
  assert.equal(bars.length, 600); // 650 s of trades, capped to the 600 bars shown
  for (let i = 1; i < bars.length; i += 1) assert.equal(bars[i].time - bars[i - 1].time, 1);
  assert.equal(bars.at(-1).close, 100); // the newest trade
});

test('1s history stops after 10 pages even if they do not reach back far enough', async () => {
  assert.equal(MAX_TRADE_PAGES, 10);
  const { fetchImpl, urls } = fakeFetch((url, count) => ({ body: page(1000 - count, [count * 1000]) }));
  await loadHistory({ source: 'coinbase', coin: COIN, interval: intervalById('1s'), fetchImpl, now });
  assert.equal(urls.length, 10);
});

test('1s history stops at an empty page', async () => {
  const pages = [page(300, [1_000, 2_000]), []];
  const { fetchImpl, urls } = fakeFetch((url, count) => ({ body: pages[count - 1] }));
  const bars = await loadHistory({ source: 'coinbase', coin: COIN, interval: intervalById('1s'), fetchImpl, now });
  assert.equal(urls.length, 2);
  assert.equal(bars.length, 2);
});

test('1s history keeps trades that share a millisecond in exchange order across pages', async () => {
  // One buy order sweeping four asks: same time, rising ids, and the page seam falls inside it.
  const time = new Date(NOW - 5_000).toISOString();
  const row = (id, price) => ({ trade_id: id, price, size: '1', side: 'buy', time });
  const pages = [[row(104, '100.03'), row(103, '100.02')], [row(102, '100.01'), row(101, '100.00')], []];
  const { fetchImpl } = fakeFetch((url, count) => ({ body: pages[count - 1] }));
  const bars = await loadHistory({ source: 'coinbase', coin: COIN, interval: intervalById('1s'), fetchImpl, now });
  assert.deepEqual(bars, [{ time: NOON_S + 25, open: 100, high: 100.03, low: 100, close: 100.03 }]);
});

test('Binance 1s history is one klines request', async () => {
  const row = [NOON_S * 1000, '83700.1', '83701', '83699', '83700.5', '1', NOON_S * 1000 + 999];
  const { fetchImpl, urls } = fakeFetch(() => ({ body: [row] }));
  const bars = await loadHistory({ source: 'binance', coin: COIN, interval: intervalById('1s'), fetchImpl, now });
  assert.deepEqual(urls, ['https://data-api.binance.vision/api/v3/klines?symbol=BTCUSDT&interval=1s&limit=600']);
  assert.deepEqual(bars, [{ time: NOON_S, open: 83700.1, high: 83701, low: 83699, close: 83700.5 }]);
});

test('Binance larger sizes ask for 300 bars of their own interval', async () => {
  const { fetchImpl, urls } = fakeFetch(() => ({ body: [] }));
  await loadHistory({ source: 'binance', coin: COIN, interval: intervalById('1h'), fetchImpl, now });
  assert.deepEqual(urls, ['https://data-api.binance.vision/api/v3/klines?symbol=BTCUSDT&interval=1h&limit=300']);
});

test('Binance history for a coin without a Binance symbol rejects', async () => {
  const { fetchImpl, urls } = fakeFetch(() => ({ body: [] }));
  await assert.rejects(
    loadHistory({ source: 'binance', coin: { id: 'DOGE-USD' }, interval: intervalById('1m'), fetchImpl, now }),
    /DOGE-USD has no Binance symbol/,
  );
  assert.equal(urls.length, 0);
});

test('a non-2xx answer rejects with its status', async () => {
  const { fetchImpl } = fakeFetch(() => ({ status: 429, body: { message: 'Too many requests' } }));
  await assert.rejects(
    loadHistory({ source: 'coinbase', coin: COIN, interval: intervalById('5m'), fetchImpl, now }),
    /HTTP 429/,
  );
});

test('a 2xx answer that is not an array rejects', async () => {
  // Candles, trade pages and klines: an error object sent with a 2xx status is a failure, not empty history.
  for (const [source, id] of [['coinbase', '5m'], ['coinbase', '1s'], ['binance', '1m']]) {
    const { fetchImpl, urls } = fakeFetch(() => ({ status: 200, body: { message: 'Too many requests' } }));
    await assert.rejects(
      loadHistory({ source, coin: COIN, interval: intervalById(id), fetchImpl, now }),
      (error) => error.message === `unexpected history body from ${urls[0]}`,
      `${source} ${id}`,
    );
  }
});

test('an already aborted request rejects without fetching', async () => {
  const { fetchImpl, urls } = fakeFetch(() => ({ body: [] }));
  const abort = new AbortController();
  abort.abort(new Error('switched size'));
  await assert.rejects(
    loadHistory({ source: 'coinbase', coin: COIN, interval: intervalById('5m'), fetchImpl, signal: abort.signal, now }),
    /switched size/,
  );
  assert.equal(urls.length, 0);
});

test('aborting mid-request rejects', async () => {
  const { fetchImpl } = fakeFetch((url, count, signal) => waitForAbort(signal));
  const abort = new AbortController();
  const loading = loadHistory({
    source: 'coinbase',
    coin: COIN,
    interval: intervalById('1s'),
    fetchImpl,
    signal: abort.signal,
    now,
  });
  abort.abort(new Error('timed out'));
  await assert.rejects(loading, /timed out/);
});
