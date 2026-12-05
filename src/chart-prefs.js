// The saved chart choice, one for every coin: localStorage['crypto-wall.chart']. The storage is
// injected (main.js passes window.localStorage, or null when the browser refuses it), and nothing
// here throws: a choice that cannot be read or saved only means the default is shown.
import { intervalById } from './intervals.js';
import { normalizeZoom } from './zoom.js';

export const CHART_PREFS_KEY = 'crypto-wall.chart';
export const MODES = Object.freeze(['line', 'candles']);
export const SOURCES = Object.freeze(['coinbase', 'binance']);
export const DEFAULT_PREFS = Object.freeze({ mode: 'line', interval: '1s', source: 'coinbase', zoom: 0 });

// Each field falls back to its default on its own, so one bad value does not reset the others.
export function normalizePrefs(value) {
  const prefs = value !== null && typeof value === 'object' ? value : {};
  return {
    mode: MODES.includes(prefs.mode) ? prefs.mode : DEFAULT_PREFS.mode,
    interval:
      typeof prefs.interval === 'string' && intervalById(prefs.interval) !== null
        ? prefs.interval
        : DEFAULT_PREFS.interval,
    source: SOURCES.includes(prefs.source) ? prefs.source : DEFAULT_PREFS.source,
    // A choice saved before zoom existed has none: the whole view, as before.
    zoom: normalizeZoom(prefs.zoom),
  };
}

export function readPrefs(storage) {
  if (!storage) return { ...DEFAULT_PREFS };
  try {
    const raw = storage.getItem(CHART_PREFS_KEY);
    return normalizePrefs(typeof raw === 'string' ? JSON.parse(raw) : null);
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

export function writePrefs(storage, prefs) {
  if (!storage) return false;
  try {
    storage.setItem(CHART_PREFS_KEY, JSON.stringify(normalizePrefs(prefs)));
    return true;
  } catch {
    return false;
  }
}
