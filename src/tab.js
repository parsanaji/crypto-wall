// The browser tab's price: the title text, the gate that lets at most one title change through a
// second, and which arrow the tab icon shows. Pure: no DOM, the clock is injected. tab-view.js
// writes the title and draws the icon.
import { PLACEHOLDER } from './format.js';

export const TAB_TITLE = 'Crypto Wall';
export const TAB_TITLE_MS = 1000;

// '$44,262.47 BTC ▼ 14.73% · Crypto Wall'. The arrow already says which way, so the percent drops
// its sign; flat reads 0.00% with no arrow, and an unknown change is left out. With no price yet
// the tab shows only the page name.
export function tabTitle(quote) {
  const { symbol, priceText, change } = quote ?? {};
  if (typeof priceText !== 'string' || priceText === '' || priceText === PLACEHOLDER) return TAB_TITLE;
  const parts = [priceText];
  if (typeof symbol === 'string' && symbol !== '') parts.push(symbol);
  if (change !== null && typeof change === 'object' && typeof change.text === 'string') {
    parts.push(change.text.replace(/[+−-]/, ''));
  }
  return `${parts.join(' ')} · ${TAB_TITLE}`;
}

// The tab icon's direction: the 24h change's, and flat when it is flat or not known.
export function tabIcon(change) {
  const direction = change?.direction;
  return direction === 'up' || direction === 'down' ? direction : 'flat';
}

// The wall's up, down and flat colors (styles.css --up, --down, --glow-flat).
export const TAB_ICON_COLORS = Object.freeze({ up: '#34D399', down: '#F87171', flat: '#8E949E' });

// Outlines on a 64 px square: a thick arrow up, the same arrow turned down, and a bar for flat.
const UP_ARROW = [
  [32, 6],
  [58, 34],
  [42, 34],
  [42, 58],
  [22, 58],
  [22, 34],
  [6, 34],
];
const ICON_POINTS = {
  up: UP_ARROW,
  down: UP_ARROW.map(([x, y]) => [x, 64 - y]),
  flat: [
    [8, 24],
    [56, 24],
    [56, 40],
    [8, 40],
  ],
};

export function tabIconShape(direction) {
  const key = direction === 'up' || direction === 'down' ? direction : 'flat';
  return { color: TAB_ICON_COLORS[key], points: ICON_POINTS[key] };
}

// At most one title change a second, so a busy market does not flood the tab strip (and screen
// readers that follow the title). The newest text wins: a text that arrives inside the second
// waits, and is written when the second is up, so the title is never left stale. `now: true`
// writes at once, for a change the visitor made (another coin went solo). cancel() drops the
// waiting text and forgets what was written, for when the option is turned off.
export function createTitleGate({
  write,
  now = () => Date.now(),
  setTimer = (fn, ms) => setTimeout(fn, ms),
  clearTimer = (id) => clearTimeout(id),
  intervalMs = TAB_TITLE_MS,
  logger = console,
}) {
  let shown = null;
  let shownAt = null;
  let waiting = null;
  let timer = null;

  function show(text) {
    shown = text;
    shownAt = now();
    try {
      write(text);
    } catch (error) {
      logger.error('[crypto-wall] the tab title could not be written:', error);
    }
  }

  function stopTimer() {
    if (timer !== null) clearTimer(timer);
    timer = null;
    waiting = null;
  }

  function flush() {
    timer = null;
    const text = waiting;
    waiting = null;
    if (text !== shown) show(text);
  }

  return {
    push(text, { now: immediate = false } = {}) {
      if (immediate) {
        stopTimer();
        if (text !== shown) show(text);
        return;
      }
      if (timer !== null) {
        waiting = text;
        return;
      }
      if (text === shown) return;
      const since = shownAt === null ? Infinity : now() - shownAt;
      if (since >= intervalMs) {
        show(text);
        return;
      }
      waiting = text;
      timer = setTimer(flush, intervalMs - since);
    },
    cancel() {
      stopTimer();
      shown = null;
      shownAt = null;
    },
  };
}
