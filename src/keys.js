// The wall's keys: which one action a key press asks for, from the press's plain facts and the
// page's state. Pure, no DOM: main.js reads the facts off the event, asks here, and performs the
// action it gets back. The order:
//
// 1. A held key (repeat) or one with Cmd, Ctrl or Alt does nothing.
// 2. The options panel (options-panel.js panelKeyAction): Esc closes it while open, O opens or
//    closes it, a text field keeps the keys typed into it, and while the panel is open a key
//    pressed on a control inside it stays with that control.
// 3. V turns the compare view on or off. Esc leaves the compare view, else shows all coins.
// 4. F fullscreen; M, A, W, H and R flip their option (high/low marks, averages, whale pops,
//    holdings, auto-rotate), stacked, solo or compared.
// 5. In the compare view: 2 to 6 the size (1, the 1s size, is not offered), + and - zoom (= and _
//    too, so Shift does not matter), 0 the whole view. C, B and 1 do nothing there.
// 6. With a solo chart: C line or candles, B the source, 1 to 6 the size, + and - zoom, 0 the whole
//    view. Without one (all coins shown), nothing.
//
// press: { key, repeat, metaKey, ctrlKey, altKey, typing (the target is a text field), inside (the
// target is inside the options panel) }. state: { panelOpen, compareOn, solo (the solo coin's id or
// null), chart ({ mode, source } of the solo chart, or null) }. Returns null or one of:
//   { type: 'panel', do: 'close' | 'toggle' }    { type: 'compare', on }    { type: 'solo', id: null }
//   { type: 'fullscreen' }    { type: 'option', key }    { type: 'compareChart', kind, value }
//   { type: 'chart', kind: 'mode' | 'source' | 'interval' | 'zoom', value }
import { COMPARE_INTERVALS } from './compare.js';
import { intervalByKey } from './intervals.js';
import { panelKeyAction } from './options-panel.js';

// The option each letter flips.
const OPTION_KEYS = Object.freeze({ m: 'highLow', a: 'averages', w: 'whalePops', h: 'holdingsShown', r: 'rotate' });

const ZOOM_KEYS = Object.freeze({ '+': 'in', '=': 'in', '-': 'out', _: 'out', 0: 'reset' });

function compareKey(key) {
  const interval = intervalByKey(key);
  if (interval !== null && COMPARE_INTERVALS.some((entry) => entry.id === interval.id)) {
    return { type: 'compareChart', kind: 'interval', value: interval.id };
  }
  if (Object.hasOwn(ZOOM_KEYS, key)) return { type: 'compareChart', kind: 'zoom', value: ZOOM_KEYS[key] };
  return null;
}

function chartKey(key, letter, chart) {
  if (letter === 'c') return { type: 'chart', kind: 'mode', value: chart.mode === 'line' ? 'candles' : 'line' };
  if (letter === 'b') return { type: 'chart', kind: 'source', value: chart.source === 'coinbase' ? 'binance' : 'coinbase' };
  const interval = intervalByKey(key);
  if (interval !== null) return { type: 'chart', kind: 'interval', value: interval.id };
  if (Object.hasOwn(ZOOM_KEYS, key)) return { type: 'chart', kind: 'zoom', value: ZOOM_KEYS[key] };
  return null;
}

export function keyAction(press, state) {
  if (press === null || typeof press !== 'object' || typeof press.key !== 'string') return null;
  if (press.repeat === true || press.metaKey === true || press.ctrlKey === true || press.altKey === true) return null;
  const page = state !== null && typeof state === 'object' ? state : {};
  const compareOn = page.compareOn === true;
  const { key } = press;

  const panel = panelKeyAction({ key, typing: press.typing === true }, page.panelOpen === true, press.inside === true);
  if (panel === 'close' || panel === 'toggle') return { type: 'panel', do: panel };
  if (panel !== null) return null;

  const letter = key.length === 1 ? key.toLowerCase() : key;
  if (letter === 'v') return { type: 'compare', on: !compareOn };
  if (key === 'Escape') {
    if (compareOn) return { type: 'compare', on: false };
    return typeof page.solo === 'string' ? { type: 'solo', id: null } : null;
  }
  if (letter === 'f') return { type: 'fullscreen' };
  if (Object.hasOwn(OPTION_KEYS, letter)) return { type: 'option', key: OPTION_KEYS[letter] };
  if (compareOn) return compareKey(key);
  const chart = page.chart;
  if (chart === null || typeof chart !== 'object') return null;
  return chartKey(key, letter, chart);
}
