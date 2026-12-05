import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ALERTS_KEY,
  ALERT_EDGE_PX,
  ALERT_TAG_GAP_PX,
  MAX_ALERTS,
  addRefusalText,
  alertBannerText,
  alertTitle,
  createAlerts,
  normalizeAlerts,
  parseAlertPrice,
  placeAlertTags,
  refusalText,
  roundAlertPrice,
} from '../src/alerts.js';
import { formatPrice } from '../src/format.js';

const COINS = ['BTC-USD', 'SOL-USD', 'ZEC-USD'];

// A storage double: a plain map, or one whose every call throws.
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
};

// Ids a, b, c, ... so tests can name them.
function counterIds() {
  let count = 0;
  return () => {
    count += 1;
    return `a${count}`;
  };
}

const quiet = { error() {} };
const make = (options = {}) => createAlerts({ coins: COINS, makeId: counterIds(), logger: quiet, ...options });
const saved = (storage) => JSON.parse(storage.items.get(ALERTS_KEY));

// ---- Rounding and parsing.

test('a price is rounded to what formatPrice shows, so the tag and the level agree', () => {
  assert.equal(roundAlertPrice(56.3849), 56.38);
  assert.equal(roundAlertPrice(56.385001), 56.39);
  assert.equal(roundAlertPrice(44262.4712), 44262.47);
  assert.equal(roundAlertPrice(0.123456), 0.1235); // four decimals below $1
  assert.equal(roundAlertPrice(0.00123456789), 0.00123457); // eight below $0.01
  for (const price of [56.3849, 0.123456, 0.00123456789, 1.005, 44262.4712]) {
    assert.equal(formatPrice(roundAlertPrice(price)), formatPrice(price), String(price));
  }
  // At a boundary the rounded level moves up to the next range, and its text is still exact.
  assert.equal(roundAlertPrice(0.99996), 1);
  assert.equal(roundAlertPrice(0.0099999999), 0.01);
  for (const price of [0.99996, 0.0099999999, 0.010000004, 1.004, 123456.789]) {
    const rounded = roundAlertPrice(price);
    assert.equal(parseAlertPrice(formatPrice(rounded)), rounded, String(price));
  }
});

test('rounding refuses what is not a positive price', () => {
  for (const value of [0, -1, Number.NaN, Infinity, '56', null, undefined, 1e-12]) {
    assert.equal(roundAlertPrice(value), null, String(value));
  }
});

test('the price field reads plain numbers, a dollar sign, spaces and thousands commas', () => {
  assert.equal(parseAlertPrice('56.38'), 56.38);
  assert.equal(parseAlertPrice('$56.38'), 56.38);
  assert.equal(parseAlertPrice(' $ 56.38 '), 56.38);
  assert.equal(parseAlertPrice('44,262.47'), 44262.47);
  assert.equal(parseAlertPrice('$44,262.47'), 44262.47);
  assert.equal(parseAlertPrice('1,234,567'), 1234567);
  assert.equal(parseAlertPrice('44262'), 44262);
  assert.equal(parseAlertPrice('0.5'), 0.5);
  assert.equal(parseAlertPrice('.5'), 0.5);
  assert.equal(parseAlertPrice('56.'), 56);
});

test('the price field refuses anything else, including a comma that is not a thousands comma', () => {
  for (const text of ['', ' ', '$', 'abc', '56.38.1', '-56', '0', '0.00', '56,38', '4,4262', '1,23,456', '56$', '5 6x', null, 12]) {
    assert.equal(parseAlertPrice(text), null, String(text));
  }
});

// ---- The saved list.

test('reading keeps good alerts in order and drops the malformed, the unknown, the duplicate and the 21st', () => {
  const many = Array.from({ length: 25 }, (_, index) => ({ id: `m${index}`, coin: 'BTC-USD', price: 1000 + index }));
  const list = normalizeAlerts(
    [
      { id: 'x1', coin: 'SOL-USD', price: 56.38 },
      { id: 'x2', coin: 'DOGE-USD', price: 1 }, // not a known coin
      { id: 'x3', coin: 'SOL-USD', price: 56.38 }, // same coin and price
      { id: 'x1', coin: 'BTC-USD', price: 5 }, // same id
      { id: '', coin: 'BTC-USD', price: 5 },
      { id: 7, coin: 'BTC-USD', price: 5 },
      { id: 'x4', coin: 'BTC-USD', price: -5 },
      { id: 'x5', coin: 'BTC-USD', price: '5' },
      { id: 'x6', coin: 'BTC-USD', price: Infinity },
      null,
      'alert',
      { id: 'x7', coin: 'ZEC-USD', price: 30.5, extra: true },
      ...many,
    ],
    COINS,
  );
  assert.equal(list.length, MAX_ALERTS);
  assert.deepEqual(list.slice(0, 2), [
    { id: 'x1', coin: 'SOL-USD', price: 56.38 },
    { id: 'x7', coin: 'ZEC-USD', price: 30.5 },
  ]);
  assert.equal(list.at(-1).id, 'm17');
});

test('reading never throws: nothing saved, bad JSON, no storage, or storage that throws', () => {
  assert.deepEqual(make({ storage: memoryStorage() }).list(), []);
  assert.deepEqual(make({ storage: memoryStorage({ [ALERTS_KEY]: '{oops' }) }).list(), []);
  assert.deepEqual(make({ storage: memoryStorage({ [ALERTS_KEY]: '{"id":"a"}' }) }).list(), []);
  assert.deepEqual(make({ storage: null }).list(), []);
  assert.deepEqual(make({ storage: throwingStorage }).list(), []);
  assert.deepEqual(normalizeAlerts(undefined, COINS), []);
  assert.deepEqual(normalizeAlerts([{ id: 'a', coin: 'BTC-USD', price: 1 }], null), []);
});

test('the store starts from what was saved', () => {
  const storage = memoryStorage({ [ALERTS_KEY]: JSON.stringify([{ id: 'k', coin: 'BTC-USD', price: 90000 }]) });
  assert.deepEqual(make({ storage }).list(), [{ id: 'k', coin: 'BTC-USD', price: 90000 }]);
});

// ---- Adding and removing.

test('add saves a new alert, rounded, and hands it back; list and forCoin give copies in order', () => {
  const storage = memoryStorage();
  const alerts = make({ storage });
  const first = alerts.add('SOL-USD', 56.3849);
  assert.deepEqual(first, { id: 'a1', coin: 'SOL-USD', price: 56.38 });
  alerts.add('BTC-USD', 44262.47);
  alerts.add('SOL-USD', 60);
  assert.deepEqual(saved(storage), alerts.list());
  assert.deepEqual(
    alerts.list().map((alert) => alert.id),
    ['a1', 'a2', 'a3'],
  );
  assert.deepEqual(
    alerts.forCoin('SOL-USD').map((alert) => alert.price),
    [56.38, 60],
  );
  alerts.list()[0].price = 1; // a copy
  alerts.forCoin('SOL-USD')[0].price = 1;
  assert.equal(alerts.list()[0].price, 56.38);
});

test('add refuses an unknown coin, a bad price, a duplicate and a 21st alert, and says why', () => {
  const alerts = make({ storage: memoryStorage() });
  assert.equal(alerts.add('DOGE-USD', 1), null);
  assert.equal(alerts.refusal('DOGE-USD', 1), 'coin');
  for (const price of [0, -2, Number.NaN, 'x']) {
    assert.equal(alerts.add('BTC-USD', price), null);
    assert.equal(alerts.refusal('BTC-USD', price), 'price');
  }
  alerts.add('BTC-USD', 50000);
  assert.equal(alerts.add('BTC-USD', 50000.001), null); // the same level once rounded
  assert.equal(alerts.refusal('BTC-USD', 50000.001), 'duplicate');
  assert.equal(alerts.refusal('SOL-USD', 50000), null); // another coin may share the price
  for (let index = 1; index < MAX_ALERTS; index += 1) assert.notEqual(alerts.add('BTC-USD', 50000 + index), null);
  assert.equal(alerts.list().length, MAX_ALERTS);
  assert.equal(alerts.add('SOL-USD', 1), null);
  assert.equal(alerts.refusal('SOL-USD', 1), 'full');
});

test('each refusal has a short reason for the panel', () => {
  for (const reason of ['parse', 'price', 'coin', 'duplicate', 'full']) {
    assert.equal(typeof refusalText(reason), 'string', reason);
    assert.ok(refusalText(reason).length > 0 && refusalText(reason).length < 60, reason);
  }
  assert.match(refusalText('full'), /20/);
  assert.equal(refusalText('nope'), '');
});

// The panel's add row and the chart's double-click both say why an add was refused, in these words.
test('addRefusalText gives the words for why an add was refused', () => {
  const alerts = make({ storage: memoryStorage() });
  alerts.add('BTC-USD', 50000);
  assert.equal(addRefusalText(alerts, 'BTC-USD', 50000.001), refusalText('duplicate'));
  assert.equal(addRefusalText(alerts, 'DOGE-USD', 1), refusalText('coin'));
  assert.equal(addRefusalText(alerts, 'BTC-USD', -1), refusalText('price'));
  for (let index = 1; index < MAX_ALERTS; index += 1) alerts.add('BTC-USD', 50000 + index);
  assert.equal(addRefusalText(alerts, 'SOL-USD', 1), refusalText('full'));
  assert.match(addRefusalText(alerts, 'SOL-USD', 1), /20/);
});

test('addRefusalText never says nothing: an add refused for no rule reads as a bad price', () => {
  const alerts = make({ storage: memoryStorage() });
  assert.equal(addRefusalText(alerts, 'BTC-USD', 50000), refusalText('price')); // would be allowed
  const broken = {
    refusal() {
      throw new Error('broken store');
    },
  };
  assert.equal(addRefusalText(broken, 'BTC-USD', 1), refusalText('price'));
  assert.equal(addRefusalText(null, 'BTC-USD', 1), refusalText('price'));
});

test('ids are unique even when the id maker repeats itself', () => {
  const ids = ['same', 'same', 'other'];
  const alerts = createAlerts({ coins: COINS, storage: memoryStorage(), makeId: () => ids.shift() ?? 'last', logger: quiet });
  alerts.add('BTC-USD', 1);
  alerts.add('BTC-USD', 2);
  assert.deepEqual(
    alerts.list().map((alert) => alert.id),
    ['same', 'other'],
  );
});

test('the default ids are short strings', () => {
  const alerts = createAlerts({ coins: COINS, storage: null });
  const { id } = alerts.add('BTC-USD', 1);
  assert.equal(typeof id, 'string');
  assert.ok(id.length >= 4 && id.length <= 12);
});

test('remove takes one alert away and saves; an unknown id changes nothing', () => {
  const storage = memoryStorage();
  const alerts = make({ storage });
  alerts.add('BTC-USD', 1);
  alerts.add('BTC-USD', 2);
  assert.equal(alerts.remove('a1'), true);
  assert.deepEqual(saved(storage), [{ id: 'a2', coin: 'BTC-USD', price: 2 }]);
  assert.equal(alerts.remove('a1'), false);
  assert.equal(alerts.remove(undefined), false);
});

test('a storage that throws on save keeps the alerts for this visit', () => {
  const alerts = make({ storage: throwingStorage });
  assert.notEqual(alerts.add('BTC-USD', 1), null);
  assert.equal(alerts.list().length, 1);
});

test('subscribers hear every change, after it is made; unsubscribe stops them; a throwing one costs only itself', () => {
  const alerts = make({ storage: memoryStorage() });
  const heard = [];
  const stop = alerts.subscribe((list) => heard.push(list.map((alert) => alert.id)));
  alerts.subscribe(() => {
    throw new Error('broken subscriber');
  });
  alerts.add('BTC-USD', 1);
  alerts.add('BTC-USD', 1); // refused: no change, nothing heard
  alerts.add('BTC-USD', 2);
  alerts.remove('a1');
  alerts.remove('a1');
  assert.deepEqual(heard, [['a1'], ['a1', 'a2'], ['a2']]);
  stop();
  alerts.add('BTC-USD', 3);
  assert.equal(heard.length, 3);
});

// ---- Firing.

test('the first price of a coin fires nothing, however it sits against a level', () => {
  const alerts = make({ storage: memoryStorage() });
  alerts.add('SOL-USD', 56);
  assert.deepEqual(alerts.check('SOL-USD', 60), []);
  assert.equal(alerts.list().length, 1);
});

test('a price that goes from below a level to at or above it fires up; from above to at or below, down', () => {
  const storage = memoryStorage();
  const alerts = make({ storage });
  alerts.add('SOL-USD', 56.38);
  alerts.add('SOL-USD', 50);
  alerts.check('SOL-USD', 55);
  assert.deepEqual(alerts.check('SOL-USD', 56), []);
  assert.deepEqual(alerts.check('SOL-USD', 56.38), [
    { id: 'a1', coin: 'SOL-USD', price: 56.38, direction: 'up', at: 56.38 },
  ]);
  assert.deepEqual(saved(storage), [{ id: 'a2', coin: 'SOL-USD', price: 50 }]); // saved before it returns
  assert.deepEqual(alerts.check('SOL-USD', 49.5), [{ id: 'a2', coin: 'SOL-USD', price: 50, direction: 'down', at: 49.5 }]);
  assert.deepEqual(alerts.list(), []);
});

test('an alert fires once: the price crossing back does nothing', () => {
  const alerts = make({ storage: memoryStorage() });
  alerts.add('BTC-USD', 100);
  alerts.check('BTC-USD', 99);
  assert.equal(alerts.check('BTC-USD', 101).length, 1);
  assert.deepEqual(alerts.check('BTC-USD', 99), []);
  assert.deepEqual(alerts.check('BTC-USD', 101), []);
});

test('one big jump fires every level it passes, for that coin only', () => {
  const alerts = make({ storage: memoryStorage() });
  alerts.add('BTC-USD', 101);
  alerts.add('BTC-USD', 103);
  alerts.add('BTC-USD', 110);
  alerts.add('SOL-USD', 102);
  alerts.check('BTC-USD', 100);
  alerts.check('SOL-USD', 100);
  const fired = alerts.check('BTC-USD', 105);
  assert.deepEqual(
    fired.map((alert) => [alert.id, alert.direction, alert.at]),
    [
      ['a1', 'up', 105],
      ['a2', 'up', 105],
    ],
  );
  assert.deepEqual(
    alerts.list().map((alert) => alert.id),
    ['a3', 'a4'],
  );
});

test('an alert added between ticks is judged from the last price seen', () => {
  const alerts = make({ storage: memoryStorage() });
  alerts.check('SOL-USD', 55);
  alerts.add('SOL-USD', 56); // above the price
  assert.deepEqual(alerts.check('SOL-USD', 55.5), []);
  assert.equal(alerts.check('SOL-USD', 56.1)[0].direction, 'up');
  alerts.add('SOL-USD', 50); // below the price
  assert.equal(alerts.check('SOL-USD', 49)[0].direction, 'down');
});

test('an alert added exactly at the last price waits until the price leaves the level and comes back or goes through', () => {
  const alerts = make({ storage: memoryStorage() });
  alerts.check('SOL-USD', 56.38);
  alerts.add('SOL-USD', 56.38);
  assert.deepEqual(alerts.check('SOL-USD', 56.38), []); // still on it: not a move
  assert.deepEqual(alerts.check('SOL-USD', 56.4), []); // left it upward: not a crossing
  assert.deepEqual(alerts.check('SOL-USD', 56.38)[0], {
    id: 'a1',
    coin: 'SOL-USD',
    price: 56.38,
    direction: 'down',
    at: 56.38,
  }); // came back onto it from above

  alerts.add('SOL-USD', 56.38);
  assert.deepEqual(alerts.check('SOL-USD', 56.3), []); // left it downward
  assert.equal(alerts.check('SOL-USD', 56.5)[0].direction, 'up'); // went through it from below
});

test('a bad price, or a coin that is not known, is ignored and leaves the last price as it was', () => {
  const alerts = make({ storage: memoryStorage() });
  alerts.add('BTC-USD', 100);
  alerts.check('BTC-USD', 99);
  for (const price of [Number.NaN, 0, -1, Infinity, '101', null]) assert.deepEqual(alerts.check('BTC-USD', price), []);
  assert.deepEqual(alerts.check('DOGE-USD', 101), []);
  assert.equal(alerts.check('BTC-USD', 101).length, 1);
});

test('subscribers hear a fired alert go, after the list is saved', () => {
  const storage = memoryStorage();
  const alerts = make({ storage });
  alerts.add('BTC-USD', 100);
  alerts.check('BTC-USD', 99);
  const heard = [];
  alerts.subscribe((list) => heard.push([list.length, saved(storage).length]));
  alerts.check('BTC-USD', 100.5);
  alerts.check('BTC-USD', 98); // nothing left to fire: nothing heard
  assert.deepEqual(heard, [[0, 0]]);
});

// ---- Text.

test('the banner and the notification say the coin, the level and the way it crossed', () => {
  const fired = { id: 'a1', coin: 'SOL-USD', price: 56.38, direction: 'up', at: 56.4 };
  assert.equal(alertTitle('SOL', fired), 'SOL crossed $56.38');
  assert.equal(alertBannerText('SOL', fired), 'SOL crossed $56.38 ▲');
  assert.equal(alertBannerText('BTC', { ...fired, price: 44262.47, direction: 'down' }), 'BTC crossed $44,262.47 ▼');
});

// ---- Tags on the chart: in a 1000 × 600 plot, tags 80 × 20.

const tag = (id, y, more = {}) => ({ id, y, width: 80, height: 20, ...more });
const PLOT = { paneWidth: 1000, paneHeight: 600 };

test('a level in view gets its line and a tag at the right end, centred on the line', () => {
  const [placed] = placeAlertTags({ tags: [tag('a', 300)], ...PLOT });
  assert.deepEqual(placed, { id: 'a', line: 300, pin: null, left: 1000 - 80 - ALERT_EDGE_PX, top: 290 });
});

test('a tag near the top or bottom stays inside the plot, its line where the level is', () => {
  const [top, bottom] = placeAlertTags({ tags: [tag('a', 4), tag('b', 598)], ...PLOT });
  assert.equal(top.top, 0);
  assert.equal(top.line, 4);
  assert.equal(bottom.top, 580);
  assert.equal(bottom.line, 598);
});

test('a level above or below the view has no line; its tag pins to that edge', () => {
  const [above, below] = placeAlertTags({ tags: [tag('a', -40), tag('b', 900)], ...PLOT });
  assert.deepEqual(above, { id: 'a', line: null, pin: 'top', left: 1000 - 80 - ALERT_EDGE_PX, top: ALERT_EDGE_PX });
  assert.deepEqual(below, { id: 'b', line: null, pin: 'bottom', left: 1000 - 80 - ALERT_EDGE_PX, top: 600 - 20 - ALERT_EDGE_PX });
});

test('pinned tags at one edge sit side by side, the nearest level rightmost', () => {
  const placed = placeAlertTags({
    tags: [tag('far', -300), tag('near', -10), tag('mid', -100, { width: 60 }), tag('low', 700)],
    ...PLOT,
  });
  const byId = Object.fromEntries(placed.map((entry) => [entry.id, entry]));
  const right = 1000 - ALERT_EDGE_PX;
  assert.equal(byId.near.left, right - 80);
  assert.equal(byId.mid.left, right - 80 - ALERT_TAG_GAP_PX - 60);
  assert.equal(byId.far.left, right - 80 - ALERT_TAG_GAP_PX - 60 - ALERT_TAG_GAP_PX - 80);
  assert.equal(byId.low.left, right - 80); // the bottom edge has its own row
  assert.deepEqual(
    placed.map((entry) => entry.id),
    ['far', 'near', 'mid', 'low'],
  ); // in the order given
});

test('a tag the library cannot place is left out', () => {
  const placed = placeAlertTags({ tags: [tag('a', null), tag('b', Number.NaN), tag('c', 10)], ...PLOT });
  assert.deepEqual(
    placed.map((entry) => entry.id),
    ['c'],
  );
  assert.deepEqual(placeAlertTags({ tags: [tag('a', 10)], paneWidth: null, paneHeight: 600 }), []);
});
