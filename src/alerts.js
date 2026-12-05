// Price alerts (feature pack 16): the saved list, localStorage['crypto-wall.alerts'], of
// { id, coin, price }; the store that adds, removes and tells its subscribers; and the check that
// fires an alert once when its coin's price crosses or lands on its level. Also the small pieces
// around it: reading a typed price, rounding a level to what formatPrice shows, the words for a
// refused add, the banner and notification text, and where the chart's alert tags go. Pure: no
// DOM, no clock; the storage is injected (main.js passes window.localStorage, or null when the
// browser refuses it), and nothing here throws, so alerts that cannot be read or saved only mean an
// empty list or one that lasts for this visit.
import { formatPrice } from './format.js';

export const ALERTS_KEY = 'crypto-wall.alerts';
export const MAX_ALERTS = 20;

const isPrice = (value) => typeof value === 'number' && Number.isFinite(value) && value > 0;

// A requested level, rounded to the decimals formatPrice shows for it (two from $1 up, four below
// $1, eight below $0.01), so the tag's text is the level exactly. It reads formatPrice's own text
// back, so the two round alike (toFixed would turn 1.005 into 1.00 where formatPrice shows 1.01).
// Rounding can only move a price up into a coarser range (0.99996 becomes 1), never down into a
// finer one, so the result's own text is still exact. Null for anything that is not a positive
// price, or that rounds to nothing.
export function roundAlertPrice(price) {
  if (!isPrice(price)) return null;
  const rounded = Number(formatPrice(price).replace(/[$,]/g, ''));
  return isPrice(rounded) ? rounded : null;
}

// What the panel's price field accepts: digits with an optional decimal part, an optional leading
// dollar sign, spaces anywhere, and commas only as thousands commas (44,262.47). A comma anywhere
// else (56,38) is refused rather than guessed at. Null for anything that is not a positive price.
const PRICE_TEXT = /^(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d*)?$|^\.\d+$/;

export function parseAlertPrice(text) {
  if (typeof text !== 'string') return null;
  const body = text.replace(/\s+/g, '').replace(/^\$/, '');
  if (!PRICE_TEXT.test(body)) return null;
  const price = Number(body.replaceAll(',', ''));
  return isPrice(price) ? price : null;
}

// Why an add was refused, for the line under the panel's add row. 'parse' is the panel's own: the
// text was not a price at all.
const REFUSALS = Object.freeze({
  parse: 'Type a price, like 56.38.',
  price: 'That is not a price above zero.',
  coin: 'Pick a coin first.',
  duplicate: 'That alert is already set.',
  full: '20 alerts is the most. Remove one first.',
});

export function refusalText(reason) {
  return Object.hasOwn(REFUSALS, reason) ? REFUSALS[reason] : '';
}

// The words for an add of `price` on `coin` that the store refused, for both places an alert is
// asked for: the panel's add row (under it) and the chart's double-click (a notice). An add refused
// for none of the store's reasons, or a store that cannot say, reads as a bad price, so a refusal
// is never silent.
export function addRefusalText(alerts, coin, price) {
  let reason = null;
  try {
    reason = alerts.refusal(coin, price);
  } catch {
    reason = null;
  }
  return refusalText(reason ?? 'price') || refusalText('price');
}

// The saved list as the store may use it: only { id, coin, price } with a non-empty string id seen
// once, a coin in `coins` and a positive price; one alert per coin and price; the first 20.
export function normalizeAlerts(value, coins) {
  if (!Array.isArray(value) || !Array.isArray(coins)) return [];
  const ids = new Set();
  const levels = new Set();
  const list = [];
  for (const entry of value) {
    if (list.length >= MAX_ALERTS) break;
    if (entry === null || typeof entry !== 'object') continue;
    const { id, coin, price } = entry;
    if (typeof id !== 'string' || id === '' || !coins.includes(coin) || !isPrice(price)) continue;
    const level = `${coin} ${price}`;
    if (ids.has(id) || levels.has(level)) continue;
    ids.add(id);
    levels.add(level);
    list.push({ id, coin, price });
  }
  return list;
}

function readAlerts(storage, coins) {
  if (!storage) return [];
  try {
    const raw = storage.getItem(ALERTS_KEY);
    return normalizeAlerts(typeof raw === 'string' ? JSON.parse(raw) : null, coins);
  } catch {
    return [];
  }
}

function writeAlerts(storage, list) {
  if (!storage) return;
  try {
    storage.setItem(ALERTS_KEY, JSON.stringify(list));
  } catch {
    // The alerts hold for this visit; only remembering them across reloads is lost.
  }
}

const randomId = () => Math.random().toString(36).slice(2, 10).padEnd(4, '0');
const copy = ({ id, coin, price }) => ({ id, coin, price });

// The wall's alerts. `coins` is the list of known coin ids; makeId() gives a short id (a fresh one
// is asked for while it repeats one in use). subscribe(fn) hears the list (a copy) after every
// change; a subscriber that throws is logged and costs only itself.
//
// check(coin, price) remembers each coin's last price. An alert fires on a tick when the last price
// was strictly on one side of its level and this price is at the level or past it on the other
// side: below to at-or-above is 'up', above to at-or-below is 'down'. So the first price of a coin
// fires nothing, an alert added between ticks is judged from the last price seen, and an alert
// added exactly at the last price (the price is on it, on neither side) never fires on creation and
// waits: it fires once the price has left the level and then comes back onto it or goes through it.
export function createAlerts({ storage = null, coins, makeId = randomId, logger = console }) {
  const known = Array.isArray(coins) ? [...coins] : [];
  let alerts = readAlerts(storage, known);
  let subscribers = [];
  const last = new Map(); // coin -> the last good price seen

  function changed() {
    writeAlerts(storage, alerts);
    const list = alerts.map(copy);
    for (const fn of subscribers) {
      try {
        fn(list.map(copy));
      } catch (error) {
        logger.error('[crypto-wall] an alerts subscriber failed:', error);
      }
    }
  }

  function refusal(coin, price) {
    if (!known.includes(coin)) return 'coin';
    const level = roundAlertPrice(price);
    if (level === null) return 'price';
    if (alerts.some((alert) => alert.coin === coin && alert.price === level)) return 'duplicate';
    if (alerts.length >= MAX_ALERTS) return 'full';
    return null;
  }

  function freshId() {
    for (let tries = 0; tries < 50; tries += 1) {
      const id = makeId();
      if (typeof id === 'string' && id !== '' && !alerts.some((alert) => alert.id === id)) return id;
    }
    // A broken id maker still gets an id that is free.
    let count = alerts.length;
    while (alerts.some((alert) => alert.id === `x${count}`)) count += 1;
    return `x${count}`;
  }

  return {
    list: () => alerts.map(copy),
    forCoin: (coin) => alerts.filter((alert) => alert.coin === coin).map(copy),
    // null when the add would work, else 'coin', 'price', 'duplicate' or 'full'.
    refusal,
    // The new alert (its price rounded with roundAlertPrice), or null when refused.
    add(coin, price) {
      if (refusal(coin, price) !== null) return null;
      const alert = { id: freshId(), coin, price: roundAlertPrice(price) };
      alerts = [...alerts, alert];
      changed();
      return copy(alert);
    },
    remove(id) {
      const kept = alerts.filter((alert) => alert.id !== id);
      if (kept.length === alerts.length) return false;
      alerts = kept;
      changed();
      return true;
    },
    subscribe(fn) {
      subscribers = [...subscribers, fn];
      return () => {
        subscribers = subscribers.filter((entry) => entry !== fn);
      };
    },
    // Every tick of every coin. Returns the alerts this price fired, already removed and saved, as
    // [{ id, coin, price, direction, at }] with `at` the price that crossed.
    check(coin, price) {
      if (!known.includes(coin) || !isPrice(price)) return [];
      const before = last.get(coin);
      last.set(coin, price);
      if (before === undefined) return [];
      const fired = [];
      for (const alert of alerts) {
        if (alert.coin !== coin) continue;
        if (before < alert.price && price >= alert.price) fired.push({ ...copy(alert), direction: 'up', at: price });
        else if (before > alert.price && price <= alert.price) fired.push({ ...copy(alert), direction: 'down', at: price });
      }
      if (fired.length === 0) return [];
      const gone = new Set(fired.map((alert) => alert.id));
      alerts = alerts.filter((alert) => !gone.has(alert.id));
      changed();
      return fired;
    },
  };
}

// The notification's title and the banner's text for a fired alert of the coin `symbol`.
export function alertTitle(symbol, fired) {
  return `${symbol} crossed ${formatPrice(fired.price)}`;
}

export function alertBannerText(symbol, fired) {
  return `${alertTitle(symbol, fired)} ${fired.direction === 'down' ? '▼' : '▲'}`;
}

// ---- The chart's alert tags. Pixels from the plot's edges to a tag, and between pinned tags.
export const ALERT_EDGE_PX = 4;
export const ALERT_TAG_GAP_PX = 6;

const clamp = (value, min, max) => Math.min(Math.max(value, min), max);
const isNumber = (value) => typeof value === 'number' && Number.isFinite(value);

// Where each alert's line and tag go in a plot of paneWidth × paneHeight. `tags` are
// { id, y, width, height }, y the level's coordinate from the library. A level in view (0 to
// paneHeight) has its line at y and its tag at the right end, centred on the line and kept inside
// the plot. A level above or below the view has no line (null), and its tag pins to that edge
// ('top' or 'bottom'); pinned tags at one edge sit side by side from the right, the level nearest
// the view rightmost. A tag the library could not place (y not a number) is left out. Returns
// [{ id, line, pin, left, top }] in the order given.
export function placeAlertTags({ tags, paneWidth, paneHeight }) {
  if (!isNumber(paneWidth) || !isNumber(paneHeight) || !Array.isArray(tags)) return [];
  const usable = tags.filter((entry) => isNumber(entry.y) && isNumber(entry.width) && isNumber(entry.height));
  const right = paneWidth - ALERT_EDGE_PX;
  const placed = new Map();
  for (const entry of usable) {
    if (entry.y < 0 || entry.y > paneHeight) continue;
    placed.set(entry.id, {
      id: entry.id,
      line: entry.y,
      pin: null,
      left: Math.max(0, right - entry.width),
      top: clamp(entry.y - entry.height / 2, 0, Math.max(0, paneHeight - entry.height)),
    });
  }
  const edges = [
    { pin: 'top', tags: usable.filter((entry) => entry.y < 0), distance: (entry) => -entry.y },
    { pin: 'bottom', tags: usable.filter((entry) => entry.y > paneHeight), distance: (entry) => entry.y - paneHeight },
  ];
  for (const edge of edges) {
    let edgeRight = right;
    const nearestFirst = [...edge.tags].sort((a, b) => edge.distance(a) - edge.distance(b));
    for (const entry of nearestFirst) {
      const top = edge.pin === 'top' ? ALERT_EDGE_PX : paneHeight - entry.height - ALERT_EDGE_PX;
      placed.set(entry.id, { id: entry.id, line: null, pin: edge.pin, left: edgeRight - entry.width, top });
      edgeRight -= entry.width + ALERT_TAG_GAP_PX;
    }
  }
  return usable.map((entry) => placed.get(entry.id));
}
