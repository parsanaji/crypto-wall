// Pure text formatting: prices, the 24h change, clock and status labels, and the per-character
// layout the view uses to keep digits in fixed-width cells. No DOM, no state.

export const PLACEHOLDER = '—';
const MINUS = '−';

// Character cell widths in em. The view sizes every price character from these, so the total
// width of a price is known without measuring fonts.
export const WIDE_CELL_EM = 0.66;
export const NARROW_CELL_EM = 0.3;

const priceFormatters = new Map();

function priceFormatter(decimals) {
  if (!priceFormatters.has(decimals)) {
    priceFormatters.set(
      decimals,
      new Intl.NumberFormat('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals }),
    );
  }
  return priceFormatters.get(decimals);
}

// $1 and up: two decimals. $0.01 up to $1: four. Below $0.01: eight.
export function formatPrice(price) {
  if (typeof price !== 'number' || !Number.isFinite(price) || price <= 0) return PLACEHOLDER;
  const decimals = price >= 1 ? 2 : price >= 0.01 ? 4 : 8;
  return `$${priceFormatter(decimals).format(price)}`;
}

// 24h change against the 24h open. Null when the open is missing or zero, which hides the change.
export function formatChange(price, open24h) {
  if (typeof price !== 'number' || typeof open24h !== 'number') return null;
  if (!Number.isFinite(price) || !Number.isFinite(open24h) || open24h <= 0) return null;
  const percent = ((price - open24h) / open24h) * 100;
  const magnitude = Math.abs(percent).toFixed(2);
  if (Number(magnitude) === 0) return { text: '0.00%', direction: 'flat' };
  if (percent > 0) return { text: `▲ +${magnitude}%`, direction: 'up' };
  return { text: `▼ ${MINUS}${magnitude}%`, direction: 'down' };
}

// Short dollar amounts for chips and labels: $999, $1.5K, $250K, $1.2M, $1B. At most one decimal
// and no trailing ".0". A value that rounds up to 1000 of its unit takes the next unit, so
// $999,960 reads $1M, not $1000K. Anything that is not a number of dollars is the placeholder.
const SHORT_UNITS = [
  { size: 1, suffix: '' },
  { size: 1e3, suffix: 'K' },
  { size: 1e6, suffix: 'M' },
  { size: 1e9, suffix: 'B' },
];

function scaledTo(value, index) {
  const places = index === 0 ? 1 : 10;
  return Math.round((value / SHORT_UNITS[index].size) * places) / places;
}

export function formatUsdShort(value) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return PLACEHOLDER;
  let index = 0;
  while (index < SHORT_UNITS.length - 1 && value >= SHORT_UNITS[index + 1].size) index += 1;
  let scaled = scaledTo(value, index);
  if (scaled >= 1000 && index < SHORT_UNITS.length - 1) {
    index += 1;
    scaled = scaledTo(value, index);
  }
  return `$${scaled}${SHORT_UNITS[index].suffix}`;
}

// Local wall-clock time as HH:MM:SS.
export function formatClock(ms) {
  if (typeof ms !== 'number' || !Number.isFinite(ms)) return '';
  const date = new Date(ms);
  return [date.getHours(), date.getMinutes(), date.getSeconds()]
    .map((part) => String(part).padStart(2, '0'))
    .join(':');
}

// The line shown under the wall when the feed is not live. Empty while connecting or live.
export function statusLabel(state, lastPriceAt) {
  if (state !== 'reconnecting' && state !== 'stopped') return '';
  const word = state === 'stopped' ? 'Stopped' : 'Reconnecting';
  const clock = formatClock(lastPriceAt);
  return clock === '' ? word : `${word}, last price ${clock}`;
}

export function isNarrowChar(char) {
  return char === ',' || char === '.';
}

// Width of a price in em, from the fixed cell widths.
export function textWidthEm(text) {
  let width = 0;
  for (const char of text) width += isNarrowChar(char) ? NARROW_CELL_EM : WIDE_CELL_EM;
  return Math.round(width * 1000) / 1000;
}

// Marks which characters of `next` differ from `previous`. Compared from the right, so the cents
// stay lined up when a price gains or loses a digit. A null `previous` marks nothing as changed.
export function diffChars(previous, next) {
  const after = [...next];
  if (previous === null) return after.map((char) => ({ char, changed: false }));
  const before = [...previous];
  const shift = before.length - after.length;
  return after.map((char, index) => ({ char, changed: before[index + shift] !== char }));
}
