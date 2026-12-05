import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CATALOG_ERROR,
  COINS_KEY,
  KNOWN_ACCENTS,
  accentFor,
  addCoin,
  addRefusal,
  clearCoins,
  coinFromEntry,
  contrastOnBackground,
  findBinancePair,
  hueColor,
  isDefaultList,
  isValidCoin,
  loadCatalog,
  loadCoins,
  moveCoin,
  normalizeCoins,
  parseCatalog,
  removeCoin,
  sameCoins,
  saveCoins,
  searchCatalog,
} from '../src/coins.js';
import { COINS, MAX_COINS } from '../src/config.js';
import { exchangeInfoUrl, parseTradingPair } from '../src/binance.js';
import { CURRENCIES_URL, PRODUCTS_URL, parseCurrencyNames, parseUsdProducts } from '../src/coinbase.js';

function memoryStorage(initial = {}) {
  const items = new Map(Object.entries(initial));
  return {
    items,
    getItem: (key) => (items.has(key) ? items.get(key) : null),
    setItem: (key, value) => items.set(key, String(value)),
    removeItem: (key) => items.delete(key),
  };
}

const throwingStorage = {
  getItem() {
    throw new Error('blocked');
  },
  setItem() {
    throw new Error('blocked');
  },
  removeItem() {
    throw new Error('blocked');
  },
};

const DOGE = { id: 'DOGE-USD', symbol: 'DOGE', name: 'Dogecoin', accent: '#C2A633' };
const ETH = { id: 'ETH-USD', symbol: 'ETH', name: 'Ethereum', accent: '#627EEA', binance: 'ETHUSDT' };

// ---- The running list.

test('a coin needs an id like XYZ-USD of its own symbol, a name, a #RRGGBB accent and maybe a Binance pair', () => {
  for (const coin of COINS) assert.equal(isValidCoin(coin), true, coin.id);
  assert.equal(isValidCoin(DOGE), true);
  assert.equal(isValidCoin({ ...DOGE, id: 'DOGE-EUR' }), false);
  assert.equal(isValidCoin({ ...DOGE, id: 'SHIB-USD' }), false); // not its symbol
  assert.equal(isValidCoin({ ...DOGE, symbol: 'do ge', id: 'do ge-USD' }), false);
  assert.equal(isValidCoin({ ...DOGE, name: '' }), false);
  assert.equal(isValidCoin({ ...DOGE, name: '   ' }), false);
  assert.equal(isValidCoin({ ...DOGE, name: 'x'.repeat(41) }), false);
  assert.equal(isValidCoin({ ...DOGE, accent: 'red' }), false);
  assert.equal(isValidCoin({ ...DOGE, accent: '#C2A63' }), false);
  assert.equal(isValidCoin({ ...DOGE, binance: 'DOGEUSDT' }), true);
  assert.equal(isValidCoin({ ...DOGE, binance: 'DOGEBUSD' }), false);
  assert.equal(isValidCoin({ ...DOGE, binance: null }), false);
  assert.equal(isValidCoin(null), false);
  assert.equal(isValidCoin('BTC-USD'), false);
});

test('a saved list keeps its good coins in order, drops duplicates and copies only the known fields', () => {
  const list = normalizeCoins([ETH, { ...DOGE, extra: 1 }, { bad: true }, { ...ETH, name: 'Again' }]);
  assert.deepEqual(list, [ETH, DOGE]);
  assert.equal(Object.hasOwn(list[1], 'extra'), false);
  assert.equal(Object.hasOwn(list[1], 'binance'), false);
});

test('a saved list with no good coin, or more than the wall holds, is no list', () => {
  assert.equal(normalizeCoins([]), null);
  assert.equal(normalizeCoins([{ id: 'x' }]), null);
  assert.equal(normalizeCoins('BTC-USD'), null);
  assert.equal(normalizeCoins(null), null);
  const five = ['A', 'B', 'C', 'D', 'E'].map((symbol) => ({ id: `${symbol}-USD`, symbol, name: symbol, accent: '#AABBCC' }));
  assert.equal(normalizeCoins(five), null);
  assert.equal(normalizeCoins(five.slice(0, MAX_COINS)).length, MAX_COINS);
});

test('loadCoins reads the saved list, or the default for nothing, junk, a broken list or a refusing storage', () => {
  assert.deepEqual(loadCoins(memoryStorage({ [COINS_KEY]: JSON.stringify([ETH, DOGE]) })), [ETH, DOGE]);
  assert.deepEqual(loadCoins(memoryStorage()), COINS);
  assert.deepEqual(loadCoins(memoryStorage({ [COINS_KEY]: '{not json' })), COINS);
  assert.deepEqual(loadCoins(memoryStorage({ [COINS_KEY]: '[]' })), COINS);
  assert.deepEqual(loadCoins(memoryStorage({ [COINS_KEY]: JSON.stringify([{ id: 'nope' }]) })), COINS);
  assert.deepEqual(loadCoins(null), COINS);
  assert.deepEqual(loadCoins(throwingStorage), COINS);
});

test('the default comes back as copies, so changing one never changes config.js', () => {
  const list = loadCoins(null);
  list[0].name = 'Changed';
  list.push(DOGE);
  assert.equal(COINS[0].name, 'Bitcoin');
  assert.equal(COINS.length, 3);
});

test('saveCoins writes a good list and says whether it could; clearCoins goes back to the default', () => {
  const storage = memoryStorage();
  assert.equal(saveCoins(storage, [ETH, DOGE]), true);
  assert.deepEqual(JSON.parse(storage.items.get(COINS_KEY)), [ETH, DOGE]);
  assert.equal(saveCoins(storage, []), false); // never an empty wall
  assert.equal(saveCoins(storage, [{ id: 'nope' }]), false);
  assert.deepEqual(JSON.parse(storage.items.get(COINS_KEY)), [ETH, DOGE]);
  assert.equal(clearCoins(storage), true);
  assert.equal(storage.items.has(COINS_KEY), false);
  assert.deepEqual(loadCoins(storage), COINS);
});

test('saving and clearing never throw', () => {
  assert.equal(saveCoins(null, [ETH]), false);
  assert.equal(saveCoins(throwingStorage, [ETH]), false);
  assert.equal(clearCoins(throwingStorage), false);
  assert.equal(clearCoins(null), true); // nothing saved: the default already runs
});

test('the default list is told apart by its coins in order', () => {
  assert.equal(isDefaultList(COINS.map((coin) => ({ ...coin }))), true);
  assert.equal(isDefaultList([COINS[1], COINS[0], COINS[2]]), false);
  assert.equal(isDefaultList([COINS[0], COINS[1]]), false);
  assert.equal(sameCoins([ETH, DOGE], [{ ...ETH, binance: undefined }, DOGE]), true);
  assert.equal(sameCoins([ETH, DOGE], [DOGE, ETH]), false);
});

// ---- Editing a draft.

test('adding puts a coin at the end, refusing a duplicate, a bad coin or a full wall', () => {
  const draft = [COINS[0]];
  assert.deepEqual(addCoin(draft, DOGE), [COINS[0], DOGE]);
  assert.deepEqual(draft, [COINS[0]]); // a new list; the old one is untouched
  assert.equal(addRefusal(draft, COINS[0]), 'duplicate');
  assert.equal(addCoin(draft, COINS[0]), null);
  assert.equal(addRefusal(draft, { id: 'x' }), 'coin');
  const full = [...COINS, DOGE];
  assert.equal(addRefusal(full, ETH), 'full');
  assert.equal(addCoin(full, ETH), null);
  assert.equal(addRefusal(draft, ETH), null);
});

test('removing drops a coin but never the last one', () => {
  assert.deepEqual(removeCoin(COINS, 'SOL-USD').map((coin) => coin.id), ['BTC-USD', 'ZEC-USD']);
  assert.equal(removeCoin([COINS[0]], 'BTC-USD'), null);
  assert.equal(removeCoin(COINS, 'DOGE-USD'), null);
});

test('moving swaps a coin with its neighbour and refuses past either end', () => {
  const ids = (list) => list.map((coin) => coin.id);
  assert.deepEqual(ids(moveCoin(COINS, 'SOL-USD', 'up')), ['SOL-USD', 'BTC-USD', 'ZEC-USD']);
  assert.deepEqual(ids(moveCoin(COINS, 'SOL-USD', 'down')), ['BTC-USD', 'ZEC-USD', 'SOL-USD']);
  assert.equal(moveCoin(COINS, 'BTC-USD', 'up'), null);
  assert.equal(moveCoin(COINS, 'ZEC-USD', 'down'), null);
  assert.equal(moveCoin(COINS, 'DOGE-USD', 'up'), null);
  assert.equal(moveCoin(COINS, 'SOL-USD', 'sideways'), null);
});

// ---- Accents.

test('the well-known coins keep their colours; the defaults match config.js', () => {
  for (const coin of COINS) assert.equal(accentFor(coin.symbol), coin.accent.toUpperCase(), coin.symbol);
  assert.equal(accentFor('ETH'), '#627EEA');
  assert.equal(accentFor('eth'), '#627EEA');
});

test('every accent reads well on the wall\'s near-black background', () => {
  const symbols = Object.keys(KNOWN_ACCENTS);
  assert.ok(symbols.length >= 25 && symbols.length <= 40);
  for (const symbol of symbols) {
    const accent = accentFor(symbol);
    assert.match(accent, /^#[0-9A-F]{6}$/);
    assert.ok(contrastOnBackground(accent) >= 4.5, `${symbol} ${accent} ${contrastOnBackground(accent)}`);
  }
  for (let hue = 0; hue < 360; hue += 1) {
    const color = hueColor(hue);
    assert.match(color, /^#[0-9A-F]{6}$/);
    assert.ok(contrastOnBackground(color) >= 4.5, `hue ${hue} ${color}`);
  }
});

test('an unknown coin gets a stable colour of its own from its symbol', () => {
  const first = accentFor('ZZTOP');
  assert.match(first, /^#[0-9A-F]{6}$/);
  assert.equal(accentFor('ZZTOP'), first);
  assert.notEqual(accentFor('ZZTOQ'), first);
  assert.equal(hueColor(0), hueColor(360));
});

// ---- Coinbase's catalog.

const PRODUCTS = [
  { id: 'ETH-USD', base_currency: 'ETH', quote_currency: 'USD', status: 'online', trading_disabled: false },
  { id: 'ETH-EUR', base_currency: 'ETH', quote_currency: 'EUR', status: 'online', trading_disabled: false },
  { id: 'ADA-USD', base_currency: 'ADA', quote_currency: 'USD', status: 'online', trading_disabled: false },
  { id: 'OLD-USD', base_currency: 'OLD', quote_currency: 'USD', status: 'delisted', trading_disabled: false },
  { id: 'OFF-USD', base_currency: 'OFF', quote_currency: 'USD', status: 'online', trading_disabled: true },
  { id: 'USDT-USD', base_currency: 'USDT', quote_currency: 'USD', status: 'online', trading_disabled: false, fx_stablecoin: true },
  { id: 'BAD-USD', base_currency: 'B A D', quote_currency: 'USD', status: 'online' },
  { id: 'DOGE-USD', base_currency: 'DOGE', quote_currency: 'USD', status: 'online', trading_disabled: false },
  null,
  'junk',
];
const CURRENCIES = [
  { id: 'ETH', name: 'Ethereum' },
  { id: 'DOGE', name: 'Dogecoin' },
  { id: 'ADA', name: '' },
  { id: 'ADA2', name: 'x' },
  null,
];

test('Coinbase\'s products give the online USD coins that trade, stablecoins left out', () => {
  assert.deepEqual(parseUsdProducts(PRODUCTS), [
    { id: 'ETH-USD', symbol: 'ETH' },
    { id: 'ADA-USD', symbol: 'ADA' },
    { id: 'DOGE-USD', symbol: 'DOGE' },
  ]);
  assert.deepEqual(parseUsdProducts({ message: 'nope' }), []);
});

test('Coinbase\'s currencies give each symbol its name', () => {
  const names = parseCurrencyNames(CURRENCIES);
  assert.equal(names.get('ETH'), 'Ethereum');
  assert.equal(names.has('ADA'), false); // an empty name is no name
  assert.deepEqual(parseCurrencyNames('junk'), new Map());
});

test('the catalog is sorted by symbol, named where a name is known, else by its symbol', () => {
  assert.deepEqual(parseCatalog(PRODUCTS, CURRENCIES), [
    { id: 'ADA-USD', symbol: 'ADA', name: 'ADA' },
    { id: 'DOGE-USD', symbol: 'DOGE', name: 'Dogecoin' },
    { id: 'ETH-USD', symbol: 'ETH', name: 'Ethereum' },
  ]);
  assert.deepEqual(parseCatalog(PRODUCTS, null).map((entry) => entry.name), ['ADA', 'DOGE', 'ETH']);
});

function jsonResponse(body, status = 200) {
  return { ok: status >= 200 && status < 300, status, json: async () => body };
}

// A fetch double that answers by URL and records what was asked.
function fakeFetch(routes) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    const route = routes[url];
    if (route === undefined) throw new Error(`unexpected ${url}`);
    if (route instanceof Error) throw route;
    return typeof route === 'function' ? route(init) : route;
  };
  return { fetchImpl, calls };
}

// Timers the test fires by hand.
function manualTimers() {
  const timers = new Map();
  let next = 1;
  return {
    setTimer(fn, ms) {
      timers.set(next, { fn, ms });
      next += 1;
      return next - 1;
    },
    clearTimer(id) {
      timers.delete(id);
    },
    fireAll() {
      for (const [id, timer] of [...timers]) {
        timers.delete(id);
        timer.fn();
      }
    },
    pending: () => timers.size,
    delays: () => [...timers.values()].map((timer) => timer.ms),
  };
}

test('loadCatalog asks for products and currencies and clears its timeout', async () => {
  const timers = manualTimers();
  const { fetchImpl, calls } = fakeFetch({
    [PRODUCTS_URL]: jsonResponse(PRODUCTS),
    [CURRENCIES_URL]: jsonResponse(CURRENCIES),
  });
  const catalog = await loadCatalog({ fetchImpl, ...timers });
  assert.deepEqual(catalog.map((entry) => entry.symbol), ['ADA', 'DOGE', 'ETH']);
  assert.deepEqual(calls.map((call) => call.url).sort(), [CURRENCIES_URL, PRODUCTS_URL].sort());
  assert.ok(calls.every((call) => call.init.signal !== undefined));
  assert.equal(timers.pending(), 0);
});

test('loadCatalog uses the symbols as names when the names cannot be had', async () => {
  for (const currencies of [new Error('offline'), jsonResponse({}, 500)]) {
    const { fetchImpl } = fakeFetch({ [PRODUCTS_URL]: jsonResponse(PRODUCTS), [CURRENCIES_URL]: currencies });
    const catalog = await loadCatalog({ fetchImpl, ...manualTimers() });
    assert.deepEqual(catalog.map((entry) => entry.name), ['ADA', 'DOGE', 'ETH']);
  }
});

test('loadCatalog fails with one clear error when the products cannot be had', async () => {
  for (const products of [new Error('offline'), jsonResponse({}, 503), jsonResponse([])]) {
    const { fetchImpl } = fakeFetch({ [PRODUCTS_URL]: products, [CURRENCIES_URL]: jsonResponse(CURRENCIES) });
    await assert.rejects(loadCatalog({ fetchImpl, ...manualTimers() }), (error) => error.message === CATALOG_ERROR);
  }
});

test('loadCatalog gives up after 10 s', async () => {
  const timers = manualTimers();
  // A request that only ends when its signal aborts.
  const hang = (init) =>
    new Promise((resolve, reject) => init.signal.addEventListener('abort', () => reject(new Error('aborted'))));
  const { fetchImpl } = fakeFetch({ [PRODUCTS_URL]: hang, [CURRENCIES_URL]: hang });
  const loading = loadCatalog({ fetchImpl, ...timers });
  assert.deepEqual(timers.delays(), [10000]);
  timers.fireAll();
  await assert.rejects(loading, (error) => error.message === CATALOG_ERROR);
});

// ---- Search.

const CATALOG = [
  { id: 'AAVE-USD', symbol: 'AAVE', name: 'Aave' },
  { id: 'BTC-USD', symbol: 'BTC', name: 'Bitcoin' },
  { id: 'BCH-USD', symbol: 'BCH', name: 'Bitcoin Cash' },
  { id: 'ETC-USD', symbol: 'ETC', name: 'Ethereum Classic' },
  { id: 'ETH-USD', symbol: 'ETH', name: 'Ethereum' },
  { id: 'ETHFI-USD', symbol: 'ETHFI', name: 'Ether.fi' },
  { id: 'LSETH-USD', symbol: 'LSETH', name: 'Liquid Staked ETH' },
  { id: 'WBTC-USD', symbol: 'WBTC', name: 'Wrapped Bitcoin' },
];

test('search: exact symbol, then symbols that start with it, then names that start with it, then names with it', () => {
  const symbols = (list) => list.map((entry) => entry.symbol);
  assert.deepEqual(symbols(searchCatalog(CATALOG, 'eth')), ['ETH', 'ETHFI', 'ETC', 'LSETH']);
  assert.deepEqual(symbols(searchCatalog(CATALOG, '  Bitcoin ')), ['BTC', 'BCH', 'WBTC']);
  assert.deepEqual(symbols(searchCatalog(CATALOG, 'BTC')), ['BTC']);
});

test('search leaves out coins already on the wall, stops at the limit and finds nothing for nothing', () => {
  const symbols = (list) => list.map((entry) => entry.symbol);
  assert.deepEqual(symbols(searchCatalog(CATALOG, 'bitcoin', { exclude: ['BTC-USD'] })), ['BCH', 'WBTC']);
  assert.deepEqual(symbols(searchCatalog(CATALOG, 'e', { limit: 2 })), ['ETC', 'ETH']);
  assert.deepEqual(symbols(searchCatalog(CATALOG, 'e')), ['ETC', 'ETH', 'ETHFI', 'AAVE', 'LSETH', 'WBTC']);
  const many = Array.from({ length: 20 }, (_, index) => ({ id: `X${index}-USD`, symbol: `X${index}`, name: `X ${index}` }));
  assert.equal(searchCatalog(many, 'x').length, 8);
  assert.deepEqual(searchCatalog(CATALOG, '   '), []);
  assert.deepEqual(searchCatalog(null, 'eth'), []);
  assert.deepEqual(searchCatalog(CATALOG, 'zzz'), []);
});

test('a catalog entry becomes a wall coin with its accent; a long name is cut to fit', () => {
  assert.deepEqual(coinFromEntry({ id: 'ETH-USD', symbol: 'ETH', name: 'Ethereum' }), {
    id: 'ETH-USD',
    symbol: 'ETH',
    name: 'Ethereum',
    accent: '#627EEA',
  });
  const long = coinFromEntry({ id: 'LONG-USD', symbol: 'LONG', name: `${'Long name '.repeat(6)}` });
  assert.ok(long.name.length <= 40);
  assert.equal(isValidCoin(long), true);
  assert.equal(coinFromEntry({ id: 'x' }), null);
});

// ---- Binance pair.

test('Binance\'s exchange info names a pair only when it trades', () => {
  assert.equal(exchangeInfoUrl('DOGEUSDT'), 'https://data-api.binance.vision/api/v3/exchangeInfo?symbol=DOGEUSDT');
  assert.equal(parseTradingPair({ symbols: [{ symbol: 'DOGEUSDT', status: 'TRADING' }] }, 'DOGEUSDT'), 'DOGEUSDT');
  assert.equal(parseTradingPair({ symbols: [{ symbol: 'DOGEUSDT', status: 'BREAK' }] }, 'DOGEUSDT'), null);
  assert.equal(parseTradingPair({ symbols: [{ symbol: 'OTHERUSDT', status: 'TRADING' }] }, 'DOGEUSDT'), null);
  assert.equal(parseTradingPair({ code: -1121, msg: 'Invalid symbol.' }, 'DOGEUSDT'), null);
  assert.equal(parseTradingPair(null, 'DOGEUSDT'), null);
});

test('findBinancePair gives the pair when it trades, else null for a 400, a failure or a timeout', async () => {
  const url = exchangeInfoUrl('DOGEUSDT');
  const trading = { symbols: [{ symbol: 'DOGEUSDT', status: 'TRADING' }] };
  let timers = manualTimers();
  assert.equal(
    await findBinancePair({ symbol: 'DOGE', fetchImpl: fakeFetch({ [url]: jsonResponse(trading) }).fetchImpl, ...timers }),
    'DOGEUSDT',
  );
  assert.equal(timers.pending(), 0);
  const unknown = jsonResponse({ code: -1121, msg: 'Invalid symbol.' }, 400);
  assert.equal(await findBinancePair({ symbol: 'DOGE', fetchImpl: fakeFetch({ [url]: unknown }).fetchImpl, ...manualTimers() }), null);
  assert.equal(
    await findBinancePair({ symbol: 'DOGE', fetchImpl: fakeFetch({ [url]: new Error('offline') }).fetchImpl, ...manualTimers() }),
    null,
  );
  assert.equal(await findBinancePair({ symbol: 'do ge', fetchImpl: () => assert.fail('no request'), ...manualTimers() }), null);
  timers = manualTimers();
  const hang = (init) => new Promise((resolve, reject) => init.signal.addEventListener('abort', () => reject(new Error('aborted'))));
  const finding = findBinancePair({ symbol: 'DOGE', fetchImpl: fakeFetch({ [url]: hang }).fetchImpl, ...timers });
  timers.fireAll();
  assert.equal(await finding, null);
});
