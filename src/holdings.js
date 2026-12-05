// Holdings (feature pack 17): how much of each coin the visitor holds, saved in this browser as
// localStorage['crypto-wall.holdings'] = { [coinId]: amount }; reading a typed amount; the stats
// line a row shows (`HOLD  0.5 BTC · $22,131.24`); the total across the wall and its text
// (`Holdings $31,204.11 · ▼ −$4,210.33 today`); and a small painter that decides when both are
// drawn. Pure: the storage is injected (main.js passes window.localStorage, or null when the
// browser refuses it), no DOM, and nothing here throws. Amounts for coins no longer on the wall
// stay saved, so adding the coin back brings its amount back.
import { PLACEHOLDER } from './format.js';

export const HOLDINGS_KEY = 'crypto-wall.holdings';
const MINUS = '−'; // format.js's minus sign

const isAmount = (value) => typeof value === 'number' && Number.isFinite(value) && value > 0;
const isPrice = isAmount;

// ---- Reading a typed amount.

// Digits with an optional decimal part (or a leading dot), commas only as thousands commas, spaces
// around. The same shape alerts.js accepts for a price, without the dollar sign.
const AMOUNT_TEXT = /^(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d*)?$|^\.\d+$/;

export const amountRefusalText = 'Type an amount, like 0.5.';

// A positive amount; 0 for blank or zero, which removes the coin's amount; null when refused.
export function parseAmount(text) {
  if (typeof text !== 'string') return null;
  const body = text.trim();
  if (body === '') return 0;
  if (!AMOUNT_TEXT.test(body)) return null;
  const amount = Number(body.replaceAll(',', ''));
  return Number.isFinite(amount) && amount >= 0 ? amount : null;
}

// ---- Text.

const amountFormat = new Intl.NumberFormat('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 8 });
const usdFormat = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// Up to 8 decimals, trailing zeros trimmed, thousands commas: 0.5, 1,250.75, 0.00001234.
export function formatAmount(amount) {
  return amountFormat.format(amount);
}

// Dollars and cents; a loss gets the wall's minus sign in front of the dollar sign.
export function formatUsd(value) {
  const text = `$${usdFormat.format(Math.abs(value))}`;
  return value < 0 && text !== '$0.00' ? `${MINUS}${text}` : text;
}

// A row's stats line (stats.js shape, text only): the amount and what it is worth at the price on
// screen, or the amount alone before the first price. null without an amount.
export function holdingLine({ symbol, amount, price }) {
  if (!isAmount(amount)) return null;
  const held = `${formatAmount(amount)} ${symbol}`;
  const start = isPrice(price) ? `${held} · ${formatUsd(amount * price)}` : held;
  return { label: 'HOLD', start, track: null, end: null };
}

// ---- The total.

// Over the coins on the wall (ids) that have an amount: `value` the sum of those with a price,
// `change` the same coins' value now minus at each one's 24h open (only coins whose open is
// known; null while none is), `percent` that change against the open value, and `complete` false
// while a coin with an amount has no price yet. null when no coin on the wall has an amount.
export function holdingsTotal({ coins, amounts, prices, opens }) {
  const held = coins.filter((id) => isAmount(amounts?.[id]));
  if (held.length === 0) return null;
  let value = 0;
  let change = null;
  let openValue = 0;
  let complete = true;
  for (const id of held) {
    const amount = amounts[id];
    const price = prices?.[id];
    if (!isPrice(price)) {
      complete = false;
      continue;
    }
    value += amount * price;
    const open = opens?.[id];
    if (!isPrice(open)) continue;
    change = (change ?? 0) + amount * (price - open);
    openValue += amount * open;
  }
  const percent = change === null || openValue === 0 ? null : (change / openValue) * 100;
  return { value, change, percent, complete };
}

// `Holdings $31,204.11 · ▼ −$4,210.33 today`; a change that rounds to no cents reads `$0.00`
// with no arrow, and the change part is left out while no open is known. While a coin's price is
// still missing the sum would be wrong, so it reads `Holdings —`. null for no total.
export function totalText(total) {
  if (total === null || total === undefined) return null;
  if (!total.complete) return `Holdings ${PLACEHOLDER}`;
  const value = `Holdings ${formatUsd(total.value)}`;
  if (total.change === null || total.change === undefined) return value;
  const cents = Math.round(total.change * 100);
  if (cents === 0) return `${value} · $0.00 today`;
  if (cents > 0) return `${value} · ▲ +${formatUsd(total.change)} today`;
  return `${value} · ▼ ${formatUsd(total.change)} today`;
}

// ---- The saved amounts.

// Positive finite amounts under non-empty ids; anything else is dropped. Ids are not checked
// against the wall: amounts for coins not shown are kept untouched.
export function normalizeHoldings(value) {
  const amounts = {};
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return amounts;
  for (const [id, amount] of Object.entries(value)) {
    if (id !== '' && isAmount(amount)) amounts[id] = amount;
  }
  return amounts;
}

function readHoldings(storage) {
  if (!storage) return {};
  try {
    const raw = storage.getItem(HOLDINGS_KEY);
    return normalizeHoldings(typeof raw === 'string' ? JSON.parse(raw) : null);
  } catch {
    return {};
  }
}

function writeHoldings(storage, amounts) {
  if (!storage) return;
  try {
    storage.setItem(HOLDINGS_KEY, JSON.stringify(amounts));
  } catch {
    // The amounts hold for this visit; only remembering them across reloads is lost.
  }
}

// get() a copy of every saved amount; amount(id) a coin's amount or null; set(id, amount) saves a
// positive amount or, for 0 or null, removes the coin's, and returns whether anything changed;
// subscribe(fn) hears a copy after every change. A subscriber that throws is logged and costs only
// itself.
export function createHoldings({ storage = null, logger = console }) {
  let amounts = readHoldings(storage);
  let subscribers = [];

  function changed() {
    writeHoldings(storage, amounts);
    for (const fn of subscribers) {
      try {
        fn({ ...amounts });
      } catch (error) {
        logger.error('[crypto-wall] a holdings subscriber failed:', error);
      }
    }
  }

  return {
    get: () => ({ ...amounts }),
    amount: (id) => (Object.hasOwn(amounts, id) ? amounts[id] : null),
    set(id, amount) {
      if (typeof id !== 'string' || id === '') return false;
      if (amount === 0 || amount === null) {
        if (!Object.hasOwn(amounts, id)) return false;
        const { [id]: _gone, ...rest } = amounts;
        amounts = rest;
      } else {
        if (!isAmount(amount) || amounts[id] === amount) return false;
        amounts = { ...amounts, [id]: amount };
      }
      changed();
      return true;
    },
    subscribe(fn) {
      subscribers = [...subscribers, fn];
      return () => {
        subscribers = subscribers.filter((entry) => entry !== fn);
      };
    },
  };
}

// ---- When the lines and the total are drawn.

// paint(id) draws one coin's line and the total, from main.js's repaint gate, so at the big
// price's pace; paintAll() draws every line and the total, at start and when the amounts or the
// switch change. shown() is the holdingsShown option; priceOf and openOf give a coin's painted
// price and 24h open; renderLine(id, line) and renderTotal(text) draw (null takes away). A drawing
// that throws is logged once and costs only itself.
export function createHoldingsPainter({ coins, holdings, shown, priceOf, openOf, renderLine, renderTotal, logger = console }) {
  const ids = coins.map((coin) => coin.id);
  let failed = false;

  function attempt(fn) {
    try {
      fn();
    } catch (error) {
      if (!failed) logger.error('[crypto-wall] holdings failed:', error);
      failed = true;
    }
  }

  function line(coin) {
    attempt(() => {
      const amount = shown() ? holdings.amount(coin.id) : null;
      renderLine(coin.id, holdingLine({ symbol: coin.symbol, amount, price: priceOf(coin.id) }));
    });
  }

  function total() {
    attempt(() => {
      if (!shown()) {
        renderTotal(null);
        return;
      }
      const prices = {};
      const opens = {};
      for (const id of ids) {
        prices[id] = priceOf(id);
        opens[id] = openOf(id);
      }
      renderTotal(totalText(holdingsTotal({ coins: ids, amounts: holdings.get(), prices, opens })));
    });
  }

  return {
    paint(id) {
      const coin = coins.find((entry) => entry.id === id);
      if (coin === undefined) return;
      line(coin);
      total();
    },
    paintAll() {
      for (const coin of coins) line(coin);
      total();
    },
  };
}
