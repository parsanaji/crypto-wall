import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NEWEST_BAR_SHARES } from '../src/zoom.js';
import {
  BIG_MOVE_PERCENTS,
  DEFAULT_OPTIONS,
  NEWEST_BAR_PLACES,
  OPTIONS_KEY,
  OPTION_VALUES,
  ROTATE_SECONDS,
  TREND_LINE_WINDOWS,
  WHALE_MIN_USD,
  createOptionsStore,
  normalizeOptions,
} from '../src/options.js';

function memoryStorage(initial = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (key) => (data.has(key) ? data.get(key) : null),
    setItem: (key, value) => data.set(key, String(value)),
  };
}

const refusing = {
  getItem() {
    throw new Error('SecurityError');
  },
  setItem() {
    throw new Error('QuotaExceededError');
  },
};

const quietLogger = { error() {} };

test('the first visit gets the defaults the owner picked', () => {
  assert.equal(OPTIONS_KEY, 'crypto-wall.options');
  assert.deepEqual(DEFAULT_OPTIONS, {
    bigMove: true,
    bigMovePercent: 0.5,
    sound: false,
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
  assert.ok(Object.isFrozen(DEFAULT_OPTIONS));
  assert.deepEqual(createOptionsStore({ storage: memoryStorage() }).get(), DEFAULT_OPTIONS);
  assert.deepEqual(createOptionsStore({ storage: null }).get(), DEFAULT_OPTIONS);
});

test('every option has its list of allowed values, and the choice lists are exported', () => {
  assert.deepEqual(BIG_MOVE_PERCENTS, [0.25, 0.5, 1]);
  assert.deepEqual(WHALE_MIN_USD, [25000, 50000, 100000, 250000, 500000, 1000000, 2500000, 5000000]);
  assert.deepEqual(ROTATE_SECONDS, [15, 30, 60, 120]);
  assert.deepEqual(TREND_LINE_WINDOWS, ['off', '1h', '4h', '24h', '7d', '30d']);
  assert.equal(OPTION_VALUES.trendLine, TREND_LINE_WINDOWS);
  assert.deepEqual(NEWEST_BAR_PLACES, ['right', 'two-thirds', 'middle']);
  assert.equal(OPTION_VALUES.newestBar, NEWEST_BAR_PLACES);
  // zoom.js places the newest bar for each of these, and for nothing else.
  assert.deepEqual(Object.keys(NEWEST_BAR_SHARES), NEWEST_BAR_PLACES);
  assert.deepEqual(Object.keys(OPTION_VALUES), Object.keys(DEFAULT_OPTIONS));
  assert.equal(OPTION_VALUES.bigMovePercent, BIG_MOVE_PERCENTS);
  assert.equal(OPTION_VALUES.whaleMinUsd, WHALE_MIN_USD);
  assert.equal(OPTION_VALUES.rotateSeconds, ROTATE_SECONDS);
  for (const key of ['bigMove', 'sound', 'alertSound', 'whalePops', 'pressure', 'dayRange', 'highLow']) {
    assert.deepEqual(OPTION_VALUES[key], [false, true], key);
  }
  for (const [key, allowed] of Object.entries(OPTION_VALUES)) {
    assert.ok(allowed.includes(DEFAULT_OPTIONS[key]), `${key}'s default is allowed`);
    assert.ok(Object.isFrozen(allowed), `${key}'s list is frozen`);
  }
});

test('each field falls back to its default on its own', () => {
  assert.deepEqual(normalizeOptions({ tabPrice: false, whaleMinUsd: 7, rotateSeconds: 60, sound: 'yes' }), {
    ...DEFAULT_OPTIONS,
    tabPrice: false,
    rotateSeconds: 60,
  });
  for (const value of [null, undefined, 42, 'text', [], true]) {
    assert.deepEqual(normalizeOptions(value), DEFAULT_OPTIONS, String(value));
  }
  // Unknown keys are dropped; numbers must match exactly, not as text.
  assert.deepEqual(normalizeOptions({ extra: 1, bigMovePercent: '0.25' }), DEFAULT_OPTIONS);
});

test('a bad saved trend line window falls back to 24h on its own', () => {
  for (const value of ['2h', '24H', 'on', true, 24, null, '']) {
    assert.deepEqual(normalizeOptions({ trendLine: value, tabPrice: false }), { ...DEFAULT_OPTIONS, tabPrice: false }, String(value));
  }
  for (const value of TREND_LINE_WINDOWS) assert.equal(normalizeOptions({ trendLine: value }).trendLine, value);
  const storage = memoryStorage({ [OPTIONS_KEY]: JSON.stringify({ trendLine: 'week', rotateSeconds: 60 }) });
  assert.deepEqual(createOptionsStore({ storage }).get(), { ...DEFAULT_OPTIONS, rotateSeconds: 60 });
});

test('options saved before the newest bar\'s place existed read it as the right edge, and a bad one falls back alone', () => {
  const saved = { ...DEFAULT_OPTIONS, highLow: false, averages: true };
  delete saved.newestBar;
  const storage = memoryStorage({ [OPTIONS_KEY]: JSON.stringify(saved) });
  assert.deepEqual(createOptionsStore({ storage }).get(), { ...DEFAULT_OPTIONS, highLow: false, averages: true });
  for (const value of ['center', 'Middle', '2/3', 0.5, true, null, '']) {
    assert.deepEqual(normalizeOptions({ newestBar: value, averages: true }), { ...DEFAULT_OPTIONS, averages: true }, String(value));
  }
  for (const value of NEWEST_BAR_PLACES) assert.equal(normalizeOptions({ newestBar: value }).newestBar, value);
});

test('the newest bar\'s place is saved like any option', () => {
  const storage = memoryStorage();
  const store = createOptionsStore({ storage });
  const heard = [];
  store.subscribe((options, key) => heard.push([key, options.newestBar]));
  assert.equal(store.set('newestBar', 'middle'), true);
  assert.equal(store.set('newestBar', 'left'), false);
  assert.equal(createOptionsStore({ storage }).get().newestBar, 'middle');
  assert.equal(store.set('newestBar', 'two-thirds'), true);
  assert.deepEqual(heard, [
    ['newestBar', 'middle'],
    ['newestBar', 'two-thirds'],
  ]);
});

test('the trend line window is saved like any option, off included', () => {
  const storage = memoryStorage();
  const store = createOptionsStore({ storage });
  assert.equal(store.set('trendLine', '7d'), true);
  assert.equal(store.set('trendLine', '2d'), false);
  assert.equal(createOptionsStore({ storage }).get().trendLine, '7d');
  assert.equal(store.set('trendLine', 'off'), true);
  assert.equal(createOptionsStore({ storage }).get().trendLine, 'off');
});

test('saved options come back after a reload', () => {
  const storage = memoryStorage();
  const store = createOptionsStore({ storage });
  assert.equal(store.set('tabPrice', false), true);
  assert.equal(store.set('whaleMinUsd', 250000), true);
  assert.deepEqual(JSON.parse(storage.data.get(OPTIONS_KEY)), { ...DEFAULT_OPTIONS, tabPrice: false, whaleMinUsd: 250000 });
  const again = createOptionsStore({ storage });
  assert.deepEqual(again.get(), { ...DEFAULT_OPTIONS, tabPrice: false, whaleMinUsd: 250000 });
});

test('unreadable storage falls back to the defaults', () => {
  for (const raw of ['not json', '42', 'null', '"on"', '[]']) {
    assert.deepEqual(createOptionsStore({ storage: memoryStorage({ [OPTIONS_KEY]: raw }) }).get(), DEFAULT_OPTIONS, raw);
  }
  assert.deepEqual(createOptionsStore({ storage: refusing }).get(), DEFAULT_OPTIONS);
  const partlyBad = JSON.stringify({ tabPrice: false, bigMovePercent: 3 });
  assert.deepEqual(createOptionsStore({ storage: memoryStorage({ [OPTIONS_KEY]: partlyBad }) }).get(), {
    ...DEFAULT_OPTIONS,
    tabPrice: false,
  });
});

test('get returns a copy that cannot change the store', () => {
  const store = createOptionsStore({ storage: memoryStorage() });
  const options = store.get();
  options.tabPrice = false;
  assert.equal(store.get().tabPrice, true);
  assert.notEqual(store.get(), store.get());
});

test('set ignores an unknown key or a value that is not allowed, and saves nothing for it', () => {
  const storage = memoryStorage();
  const store = createOptionsStore({ storage });
  const heard = [];
  store.subscribe((options, key) => heard.push(key));
  assert.equal(store.set('nope', true), false);
  assert.equal(store.set('tabPrice', 'false'), false);
  assert.equal(store.set('whaleMinUsd', 123), false);
  assert.equal(store.set('rotateSeconds', null), false);
  assert.equal(store.set('toString', true), false);
  assert.equal(store.set('__proto__', true), false);
  assert.deepEqual(store.get(), DEFAULT_OPTIONS);
  assert.equal(storage.data.has(OPTIONS_KEY), false);
  assert.deepEqual(heard, []);
});

test('subscribers hear a change with the new options and the key, and only a real change', () => {
  const store = createOptionsStore({ storage: memoryStorage() });
  const heard = [];
  store.subscribe((options, key) => heard.push([key, options.tabPrice]));
  assert.equal(store.set('tabPrice', true), false); // already on: nothing changes
  assert.deepEqual(heard, []);
  assert.equal(store.set('tabPrice', false), true);
  assert.equal(store.set('tabPrice', false), false);
  assert.deepEqual(heard, [['tabPrice', false]]);
});

test('the options a subscriber gets are a copy', () => {
  const store = createOptionsStore({ storage: memoryStorage() });
  store.subscribe((options) => {
    options.sound = true;
  });
  store.set('pressure', true);
  assert.equal(store.get().sound, false);
});

test('unsubscribe stops the calls, and a second unsubscribe is harmless', () => {
  const store = createOptionsStore({ storage: memoryStorage() });
  const heard = [];
  const unsubscribe = store.subscribe((options, key) => heard.push(key));
  store.set('sound', true);
  unsubscribe();
  unsubscribe();
  store.set('sound', false);
  assert.deepEqual(heard, ['sound']);
});

test('a subscriber that throws costs only itself: the others still hear, and set does not throw', () => {
  const errors = [];
  const store = createOptionsStore({ storage: memoryStorage(), logger: { error: (...parts) => errors.push(parts) } });
  const heard = [];
  store.subscribe(() => {
    throw new Error('panel bug');
  });
  store.subscribe((options, key) => heard.push(key));
  assert.equal(store.set('dayRange', true), true);
  assert.deepEqual(heard, ['dayRange']);
  assert.equal(errors.length, 1);
});

test('a subscriber added or removed during a change does not disturb that change', () => {
  const store = createOptionsStore({ storage: memoryStorage(), logger: quietLogger });
  const heard = [];
  let late = null;
  const first = store.subscribe(() => {
    heard.push('first');
    first();
    late = store.subscribe(() => heard.push('late'));
  });
  store.subscribe(() => heard.push('second'));
  store.set('rotate', true);
  assert.deepEqual(heard, ['first', 'second']);
  store.set('rotate', false);
  assert.deepEqual(heard, ['first', 'second', 'second', 'late']);
  late();
});

test('storage that refuses or is missing never makes set throw; the change still holds for the session', () => {
  for (const storage of [refusing, null]) {
    const store = createOptionsStore({ storage, logger: quietLogger });
    const heard = [];
    store.subscribe((options, key) => heard.push(key));
    assert.equal(store.set('averages', true), true);
    assert.equal(store.get().averages, true);
    assert.deepEqual(heard, ['averages']);
  }
});
