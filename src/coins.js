// The coins on the wall (feature pack 14). Owns the running list saved in this browser,
// localStorage['crypto-wall.coins'], with config.js's list as the default whenever nothing good is
// saved; the catalog of coins a visitor can add (Coinbase's USD products with their names) and the
// search over it; each coin's accent colour; the Binance pair lookup for the chart's Binance view;
// and the pure edits the panel makes to a draft list. The storage and fetch are injected, and
// nothing here throws apart from loadCatalog, which fails with one clear message for the panel.
import { exchangeInfoUrl, parseTradingPair } from './binance.js';
import { COINS, MAX_COINS } from './config.js';
import { CURRENCIES_URL, PRODUCTS_URL, parseCurrencyNames, parseUsdProducts } from './coinbase.js';

export const COINS_KEY = 'crypto-wall.coins';
export const MAX_NAME_LENGTH = 40;
export const CATALOG_TIMEOUT_MS = 10_000;
export const PAIR_TIMEOUT_MS = 8_000;
export const CATALOG_ERROR = 'Could not load the coin list from Coinbase.';

const SYMBOL = /^[A-Z0-9]{1,15}$/;
const ACCENT = /^#[0-9A-F]{6}$/i;
const BINANCE_PAIR = /^[A-Z0-9]+USDT$/;

// ---- The running list.

// A coin the wall can show: an id that is its own symbol quoted in USD, a short name, a #RRGGBB
// accent, and a Binance USDT pair or none.
export function isValidCoin(coin) {
  if (coin === null || typeof coin !== 'object') return false;
  const { id, symbol, name, accent, binance } = coin;
  if (typeof symbol !== 'string' || !SYMBOL.test(symbol) || id !== `${symbol}-USD`) return false;
  if (typeof name !== 'string' || name.trim() === '' || name.length > MAX_NAME_LENGTH) return false;
  if (typeof accent !== 'string' || !ACCENT.test(accent)) return false;
  return binance === undefined || (typeof binance === 'string' && BINANCE_PAIR.test(binance));
}

// Only the fields the wall uses, so nothing else saved ever reaches it.
function copyCoin({ id, symbol, name, accent, binance }) {
  return binance === undefined ? { id, symbol, name, accent } : { id, symbol, name, accent, binance };
}

// The good coins of a saved list, in order, each id once; null when that leaves no coin or more
// than the wall holds, so a broken list falls back to the default rather than to an empty wall.
export function normalizeCoins(value) {
  if (!Array.isArray(value)) return null;
  const seen = new Set();
  const list = [];
  for (const coin of value) {
    if (!isValidCoin(coin) || seen.has(coin.id)) continue;
    seen.add(coin.id);
    list.push(copyCoin(coin));
  }
  return list.length >= 1 && list.length <= MAX_COINS ? list : null;
}

export const defaultCoins = () => COINS.map(copyCoin);

// The list the wall runs with: the saved one, or config.js's when nothing good is saved.
export function loadCoins(storage) {
  if (!storage) return defaultCoins();
  try {
    const raw = storage.getItem(COINS_KEY);
    return normalizeCoins(typeof raw === 'string' ? JSON.parse(raw) : null) ?? defaultCoins();
  } catch {
    return defaultCoins();
  }
}

// Whether the list was saved. A list the wall could not run with is never saved.
export function saveCoins(storage, list) {
  const coins = normalizeCoins(list);
  if (!storage || coins === null || coins.length !== list.length) return false;
  try {
    storage.setItem(COINS_KEY, JSON.stringify(coins));
    return true;
  } catch {
    return false;
  }
}

// Back to config.js's list. True when nothing is saved afterwards (with no storage nothing ever
// was, so the default already runs).
export function clearCoins(storage) {
  if (!storage) return true;
  try {
    storage.removeItem(COINS_KEY);
    return true;
  } catch {
    return false;
  }
}

// Two lists are the same wall when they hold the same coins in the same order.
export function sameCoins(a, b) {
  return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((coin, index) => coin.id === b[index].id);
}

export const isDefaultList = (list) => sameCoins(list, COINS);

// ---- Editing a draft. Each edit returns a new list, or null when it is refused.

// null when the coin can be added, else 'coin', 'duplicate' or 'full'.
export function addRefusal(draft, coin) {
  if (!isValidCoin(coin)) return 'coin';
  if (draft.some((entry) => entry.id === coin.id)) return 'duplicate';
  if (draft.length >= MAX_COINS) return 'full';
  return null;
}

export function addCoin(draft, coin) {
  return addRefusal(draft, coin) === null ? [...draft, copyCoin(coin)] : null;
}

// The last coin stays: the wall always shows at least one.
export function removeCoin(draft, id) {
  if (draft.length <= 1 || !draft.some((coin) => coin.id === id)) return null;
  return draft.filter((coin) => coin.id !== id);
}

// 'up' or 'down' swaps the coin with its neighbour.
export function moveCoin(draft, id, direction) {
  const at = draft.findIndex((coin) => coin.id === id);
  const to = direction === 'up' ? at - 1 : direction === 'down' ? at + 1 : -1;
  if (at === -1 || to < 0 || to >= draft.length) return null;
  const list = [...draft];
  [list[at], list[to]] = [list[to], list[at]];
  return list;
}

// ---- Accents.

// Brand colours of well-known coins. Each one reads at least 4.5:1 on the wall's background
// (#07080a); where the brand colour is darker than that, a lighter tint of it is used, and the
// black brands get a light grey. BTC, SOL and ZEC are config.js's own.
export const KNOWN_ACCENTS = Object.freeze({
  AAVE: '#BA59A3',
  ADA: '#597ACA',
  ALGO: '#D7DCE1',
  APT: '#D5D9DE',
  ARB: '#28A0F0',
  ATOM: '#8A8DA8',
  AVAX: '#E84142',
  BCH: '#8DC351',
  BONK: '#F8A11B',
  BTC: '#F7931A',
  DOGE: '#C2A633',
  DOT: '#E70D81',
  ETC: '#3AB83A',
  ETH: '#627EEA',
  FIL: '#0090FF',
  HBAR: '#C7CBD1',
  ICP: '#29ABE2',
  LINK: '#4A73E0',
  LTC: '#5D7DB1',
  NEAR: '#00EC97',
  OP: '#FF0420',
  PEPE: '#4C9540',
  POL: '#8F59E8',
  SHIB: '#FFA409',
  SOL: '#14F195',
  SUI: '#4DA2FF',
  UNI: '#FF007A',
  XLM: '#14B6E7',
  XRP: '#C9D1D9',
  XTZ: '#2C7DF7',
  ZEC: '#F4B728',
});

// WCAG relative luminance and the contrast against the wall's background, for the tests and for
// anyone adding to the table.
function luminance(hex) {
  const value = Number.parseInt(hex.slice(1), 16);
  const channel = (shift) => {
    const c = ((value >> shift) & 255) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(16) + 0.7152 * channel(8) + 0.0722 * channel(0);
}

const BACKGROUND = '#07080A';

export function contrastOnBackground(hex) {
  return (luminance(hex) + 0.05) / (luminance(BACKGROUND) + 0.05);
}

// A hue as #RRGGBB at a saturation and lightness that read well on the background at every hue
// (the darkest, pure blue, still reads about 5.3:1).
const DERIVED_SATURATION = 0.65;
const DERIVED_LIGHTNESS = 0.68;

export function hueColor(hue) {
  const h = ((hue % 360) + 360) % 360;
  const a = DERIVED_SATURATION * Math.min(DERIVED_LIGHTNESS, 1 - DERIVED_LIGHTNESS);
  const part = (n) => {
    const k = (n + h / 30) % 12;
    const value = DERIVED_LIGHTNESS - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    return Math.round(value * 255).toString(16).padStart(2, '0');
  };
  return `#${part(0)}${part(8)}${part(4)}`.toUpperCase();
}

// FNV-1a over the symbol, so a coin keeps its colour from one visit to the next.
function symbolHash(symbol) {
  let hash = 0x811c9dc5;
  for (const char of symbol) {
    hash ^= char.codePointAt(0);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash;
}

export function accentFor(symbol) {
  const key = typeof symbol === 'string' ? symbol.toUpperCase() : '';
  if (Object.hasOwn(KNOWN_ACCENTS, key)) return KNOWN_ACCENTS[key];
  return hueColor(symbolHash(key) % 360);
}

// ---- The catalog.

// [{ id, symbol, name }] sorted by symbol; a coin whose name is not known is named by its symbol.
export function parseCatalog(products, currencies) {
  const names = parseCurrencyNames(currencies);
  return parseUsdProducts(products)
    .map(({ id, symbol }) => ({ id, symbol, name: names.get(symbol) ?? symbol }))
    .sort((a, b) => (a.symbol < b.symbol ? -1 : a.symbol > b.symbol ? 1 : 0));
}

// A catalog entry as a wall coin, with its accent and a name cut to fit; null for a bad entry.
export function coinFromEntry(entry) {
  if (entry === null || typeof entry !== 'object' || typeof entry.symbol !== 'string') return null;
  const name = (typeof entry.name === 'string' && entry.name.trim() !== '' ? entry.name : entry.symbol)
    .trim()
    .slice(0, MAX_NAME_LENGTH)
    .trim();
  const coin = { id: entry.id, symbol: entry.symbol, name, accent: accentFor(entry.symbol) };
  return isValidCoin(coin) ? coin : null;
}

// One GET with a timeout: the JSON body and the status, or a throw for a network failure or the
// timeout. The timer is always cleared.
async function getJson(url, { fetchImpl, timeoutMs, setTimer, clearTimer }) {
  const controller = new AbortController();
  const timer = setTimer(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(url, { signal: controller.signal });
    return { ok: response.ok, body: await response.json() };
  } finally {
    clearTimer(timer);
  }
}

// Coinbase's USD coins with their names, for the panel's search. Both requests share one 10 s
// timeout. The names are a nicety: without them each coin is named by its symbol. Without the
// products there is nothing to offer, and that fails with CATALOG_ERROR.
export async function loadCatalog({
  fetchImpl,
  timeoutMs = CATALOG_TIMEOUT_MS,
  setTimer = (fn, ms) => setTimeout(fn, ms),
  clearTimer = (id) => clearTimeout(id),
}) {
  const controller = new AbortController();
  const timer = setTimer(() => controller.abort(), timeoutMs);
  const get = async (url) => {
    const response = await fetchImpl(url, { signal: controller.signal });
    if (!response.ok) throw new Error(`HTTP ${response.status} from ${url}`);
    return response.json();
  };
  try {
    const [products, currencies] = await Promise.all([get(PRODUCTS_URL), get(CURRENCIES_URL).catch(() => null)]);
    const catalog = parseCatalog(products, currencies);
    if (catalog.length === 0) throw new Error('no USD products');
    return catalog;
  } catch {
    throw new Error(CATALOG_ERROR);
  } finally {
    clearTimer(timer);
  }
}

// The catalog entries for what was typed: the exact symbol first, then symbols that start with
// the text, then names that start with it, then names that contain it. Case does not matter;
// coins in `exclude` (ids already on the wall) are left out.
export function searchCatalog(catalog, text, { exclude = [], limit = 8 } = {}) {
  const query = typeof text === 'string' ? text.trim().toLowerCase() : '';
  if (query === '' || !Array.isArray(catalog)) return [];
  const skip = new Set(exclude);
  const tiers = [[], [], [], []];
  for (const entry of catalog) {
    if (skip.has(entry.id)) continue;
    const symbol = entry.symbol.toLowerCase();
    const name = entry.name.toLowerCase();
    if (symbol === query) tiers[0].push(entry);
    else if (symbol.startsWith(query)) tiers[1].push(entry);
    else if (name.startsWith(query)) tiers[2].push(entry);
    else if (name.includes(query)) tiers[3].push(entry);
  }
  return tiers.flat().slice(0, limit);
}

// ---- The Binance pair.

// `XYZUSDT` when Binance lists it and it is trading, else null: an unknown symbol (a 400), a
// network failure or a timeout all mean the chart's Binance chip stays off for this coin.
export async function findBinancePair({
  symbol,
  fetchImpl,
  timeoutMs = PAIR_TIMEOUT_MS,
  setTimer = (fn, ms) => setTimeout(fn, ms),
  clearTimer = (id) => clearTimeout(id),
}) {
  if (typeof symbol !== 'string' || !SYMBOL.test(symbol)) return null;
  const pair = `${symbol}USDT`;
  try {
    const { ok, body } = await getJson(exchangeInfoUrl(pair), { fetchImpl, timeoutMs, setTimer, clearTimer });
    return ok ? parseTradingPair(body, pair) : null;
  } catch {
    return null;
  }
}
