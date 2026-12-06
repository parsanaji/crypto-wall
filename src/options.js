// The saved options, one object for the whole wall: localStorage['crypto-wall.options']. Owns the
// defaults the owner picked, the values each option allows, and a small store that the panel and
// the features read and subscribe to. Pure: the storage is injected (main.js passes
// window.localStorage, or null when the browser refuses it), and nothing here throws, so an option
// that cannot be read or saved only means its default is used.

export const OPTIONS_KEY = 'crypto-wall.options';

const BOOLEAN = Object.freeze([false, true]);
export const BIG_MOVE_PERCENTS = Object.freeze([0.25, 0.5, 1]);
export const WHALE_MIN_USD = Object.freeze([25000, 50000, 100000, 250000, 500000, 1000000, 2500000, 5000000]);
export const ROTATE_SECONDS = Object.freeze([15, 30, 60, 120]);
// The stacked rows' trend line: off, or the time it shows (sparkline.js says what each draws).
export const TREND_LINE_WINDOWS = Object.freeze(['off', '1h', '4h', '24h', '7d', '30d']);
// Where the solo chart's newest bar sits: at the plot's right edge, at two thirds of its width, or
// in the middle (zoom.js says how many bars each draws and how much empty plot follows).
export const NEWEST_BAR_PLACES = Object.freeze(['right', 'two-thirds', 'middle']);

export const DEFAULT_OPTIONS = Object.freeze({
  bigMove: true,
  bigMovePercent: 0.5,
  sound: false, // the big-move and whale sounds
  alertSound: true,
  whalePops: false,
  whaleMinUsd: 100000,
  pressure: false,
  dayRange: false,
  highLow: true,
  averages: false,
  rotate: false,
  rotateSeconds: 30,
  tabPrice: true,
  holdingsShown: true,
  trendLine: '24h',
  newestBar: 'right',
});

// The values each option may take. The panel builds its chip groups from these lists, so a value
// the store refuses can never be offered.
export const OPTION_VALUES = Object.freeze({
  bigMove: BOOLEAN,
  bigMovePercent: BIG_MOVE_PERCENTS,
  sound: BOOLEAN,
  alertSound: BOOLEAN,
  whalePops: BOOLEAN,
  whaleMinUsd: WHALE_MIN_USD,
  pressure: BOOLEAN,
  dayRange: BOOLEAN,
  highLow: BOOLEAN,
  averages: BOOLEAN,
  rotate: BOOLEAN,
  rotateSeconds: ROTATE_SECONDS,
  tabPrice: BOOLEAN,
  holdingsShown: BOOLEAN,
  trendLine: TREND_LINE_WINDOWS,
  newestBar: NEWEST_BAR_PLACES,
});

// Own keys only, so '__proto__' or 'toString' are not options.
export function isOptionKey(key) {
  return typeof key === 'string' && Object.hasOwn(OPTION_VALUES, key);
}

export function isAllowed(key, value) {
  return isOptionKey(key) && OPTION_VALUES[key].includes(value);
}

// Each field falls back to its default on its own, so one bad value does not reset the others.
export function normalizeOptions(value) {
  const saved = value !== null && typeof value === 'object' ? value : {};
  const options = {};
  for (const key of Object.keys(DEFAULT_OPTIONS)) {
    options[key] = isAllowed(key, saved[key]) ? saved[key] : DEFAULT_OPTIONS[key];
  }
  return options;
}

function readOptions(storage) {
  if (!storage) return { ...DEFAULT_OPTIONS };
  try {
    const raw = storage.getItem(OPTIONS_KEY);
    return normalizeOptions(typeof raw === 'string' ? JSON.parse(raw) : null);
  } catch {
    return { ...DEFAULT_OPTIONS };
  }
}

function writeOptions(storage, options) {
  if (!storage) return;
  try {
    storage.setItem(OPTIONS_KEY, JSON.stringify(options));
  } catch {
    // The change holds for this visit; only remembering it across reloads is lost.
  }
}

// get() hands out a copy; set(key, value) changes one option, saves, and tells the subscribers
// (with a copy of the options and the key) only when the value really changed. It returns whether
// it changed anything. A subscriber that throws is logged and costs only itself.
export function createOptionsStore({ storage, logger = console }) {
  let options = readOptions(storage);
  let subscribers = [];

  return {
    get() {
      return { ...options };
    },
    set(key, value) {
      if (!isAllowed(key, value) || options[key] === value) return false;
      options = { ...options, [key]: value };
      writeOptions(storage, options);
      // The list as it was when the change happened: a subscriber added or removed by another
      // subscriber takes effect from the next change.
      for (const fn of subscribers) {
        try {
          fn({ ...options }, key);
        } catch (error) {
          logger.error('[crypto-wall] an options subscriber failed:', error);
        }
      }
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
