import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BANNERS_MAX, BANNER_MS, NOTICE_MS, createBannerQueue, createBanners } from '../src/banner.js';
import { createFakeClock } from './helpers/fakes.js';

// ---- The queue: pure.

test('the design numbers', () => {
  assert.equal(BANNER_MS, 10000);
  assert.equal(BANNERS_MAX, 3);
});

test('a banner lasts 10 s from when it was added', () => {
  const queue = createBannerQueue();
  const { item, dropped } = queue.add({ text: 'SOL crossed $56.38 ▲', direction: 'up' }, 1000);
  assert.deepEqual(dropped, []);
  assert.deepEqual(item, { key: 1, text: 'SOL crossed $56.38 ▲', direction: 'up', until: 11000 });
  assert.equal(queue.nextExpiry(), 11000);
  assert.deepEqual(queue.expire(10999), []);
  assert.deepEqual(
    queue.expire(11000).map((entry) => entry.key),
    [1],
  );
  assert.deepEqual(queue.list(), []);
  assert.equal(queue.nextExpiry(), null);
});

test('at most three: a fourth drops the oldest', () => {
  const queue = createBannerQueue();
  for (let index = 0; index < 3; index += 1) queue.add({ text: `b${index}`, direction: 'up' }, index);
  const { dropped } = queue.add({ text: 'b3', direction: 'down' }, 3);
  assert.deepEqual(
    dropped.map((entry) => entry.text),
    ['b0'],
  );
  assert.deepEqual(
    queue.list().map((entry) => entry.text),
    ['b1', 'b2', 'b3'],
  );
  assert.equal(queue.nextExpiry(), 10001);
});

test('remove takes one away by key; an unknown key changes nothing', () => {
  const queue = createBannerQueue();
  const { item } = queue.add({ text: 'a', direction: 'up' }, 0);
  queue.add({ text: 'b', direction: 'up' }, 5);
  assert.equal(queue.remove(item.key), true);
  assert.equal(queue.remove(item.key), false);
  assert.deepEqual(
    queue.list().map((entry) => entry.text),
    ['b'],
  );
  assert.equal(queue.nextExpiry(), 10005);
});

test('a bad direction reads as up', () => {
  assert.equal(createBannerQueue().add({ text: 'x', direction: 'sideways' }, 0).item.direction, 'up');
});

// ---- The DOM part, on a minimal fake document.

function fakeDoc() {
  const doc = { activeElement: null };
  function node(tag) {
    const listeners = {};
    const attributes = new Map();
    const element = {
      tag,
      className: '',
      textContent: '',
      type: '',
      dataset: {},
      children: [],
      parent: null,
      setAttribute: (name, value) => attributes.set(name, String(value)),
      getAttribute: (name) => attributes.get(name) ?? null,
      addEventListener(type, fn) {
        (listeners[type] ??= []).push(fn);
      },
      fire(type, event = {}) {
        for (const fn of listeners[type] ?? []) fn(event);
      },
      // Focus as a browser gives it: the focus event names the element that lost it.
      focus() {
        const before = doc.activeElement;
        doc.activeElement = element;
        focused.push(element);
        if (before !== element) element.fire('focus', { relatedTarget: before });
      },
      blur() {
        if (doc.activeElement === element) doc.activeElement = null;
      },
      contains(other) {
        for (let at = other; at !== null && at !== undefined; at = at.parent) if (at === element) return true;
        return false;
      },
      append(...nodes) {
        for (const child of nodes) {
          child.parent = element;
          element.children.push(child);
        }
      },
      remove() {
        if (element.parent === null) return;
        element.parent.children = element.parent.children.filter((child) => child !== element);
        element.parent = null;
      },
    };
    return element;
  }
  const focused = []; // every element given the focus, in order
  doc.body = node('body');
  doc.createElement = node;
  doc.focused = focused;
  return doc;
}

function bannersSetup() {
  const doc = fakeDoc();
  const clock = createFakeClock();
  const banners = createBanners({ doc, now: clock.now, setTimer: clock.setTimer, clearTimer: clock.clearTimer });
  const root = () => doc.body.children.find((child) => child.className === 'alert-banners');
  const shown = () => (root()?.children ?? []).map((child) => child.textContent);
  return { doc, clock, banners, root, shown };
}

test('nothing is added to the page until the first banner', () => {
  const { doc } = bannersSetup();
  assert.deepEqual(doc.body.children, []);
});

test('a banner is a button in a polite live region at the top, and goes after 10 s', () => {
  const { banners, root, shown, clock } = bannersSetup();
  banners.show({ text: 'SOL crossed $56.38 ▲', direction: 'up' });
  assert.equal(root().getAttribute('role'), 'status');
  assert.equal(root().getAttribute('aria-live'), 'polite');
  const [banner] = root().children;
  assert.equal(banner.tag, 'button');
  assert.equal(banner.type, 'button');
  assert.equal(banner.className, 'alert-banner');
  assert.equal(banner.dataset.direction, 'up');
  assert.deepEqual(shown(), ['SOL crossed $56.38 ▲']);
  clock.advance(9999);
  assert.equal(shown().length, 1);
  clock.advance(1);
  assert.deepEqual(shown(), []);
  assert.equal(clock.pending(), 0);
});

test('a click dismisses a banner at once; the others keep their own time', () => {
  const { banners, root, shown, clock } = bannersSetup();
  banners.show({ text: 'one', direction: 'up' });
  clock.advance(4000);
  banners.show({ text: 'two', direction: 'down' });
  root().children[0].fire('click');
  assert.deepEqual(shown(), ['two']);
  clock.advance(9999); // 'two' came at 4 s: it goes at 14 s
  assert.deepEqual(shown(), ['two']);
  clock.advance(1);
  assert.deepEqual(shown(), []);
});

test('a fourth banner drops the oldest from the page', () => {
  const { banners, shown } = bannersSetup();
  for (const text of ['a', 'b', 'c', 'd']) banners.show({ text, direction: 'up' });
  assert.deepEqual(shown(), ['b', 'c', 'd']);
  assert.equal(banners.count(), 3);
});

// ---- Neutral notices (auto-rotate on or off): no arrow colour, a shorter life.

test('a notice is neutral and lasts 3 s; alert banners keep their 10 s', () => {
  assert.equal(NOTICE_MS, 3000);
  const queue = createBannerQueue();
  const { item } = queue.add({ text: 'Auto-rotate off', direction: 'none' }, 1000);
  assert.deepEqual(item, { key: 1, text: 'Auto-rotate off', direction: 'none', until: 4000 });
  assert.equal(queue.add({ text: 'x', direction: 'down' }, 1000).item.until, 11000);
});

test('a notice on the page: plain look, gone after 3 s', () => {
  const { banners, root, shown, clock } = bannersSetup();
  banners.show({ text: 'Auto-rotate on · every 30 s', direction: 'none' });
  const [notice] = root().children;
  assert.equal(notice.className, 'alert-banner');
  assert.equal(notice.dataset.direction, 'none');
  clock.advance(2999);
  assert.deepEqual(shown(), ['Auto-rotate on · every 30 s']);
  clock.advance(1);
  assert.deepEqual(shown(), []);
  assert.equal(clock.pending(), 0);
});

test('a new notice replaces the one shown; alert banners stay', () => {
  const { banners, shown, clock } = bannersSetup();
  banners.show({ text: 'SOL crossed $56.38 ▲', direction: 'up' });
  banners.show({ text: 'Auto-rotate on · every 30 s', direction: 'none' });
  banners.show({ text: 'Auto-rotate off', direction: 'none' });
  assert.deepEqual(shown(), ['SOL crossed $56.38 ▲', 'Auto-rotate off']);
  assert.equal(banners.count(), 2);
  clock.advance(3000);
  assert.deepEqual(shown(), ['SOL crossed $56.38 ▲']);
  clock.advance(7000);
  assert.deepEqual(shown(), []);
});

test('a click dismisses a notice too', () => {
  const { banners, root, shown } = bannersSetup();
  banners.show({ text: 'Auto-rotate off', direction: 'none' });
  root().children[0].fire('click');
  assert.deepEqual(shown(), []);
});

// ---- Focus. A banner is a button, so the keyboard can reach it; when it goes, the focus must not
// fall to <body>.

function focusSetup() {
  const context = bannersSetup();
  const page = context.doc.createElement('button'); // what had the focus before (a coin's row)
  context.doc.body.append(page);
  page.focus();
  const list = () => context.root().children;
  return { ...context, page, list };
}

test('a banner dismissed from the keyboard hands the focus to the next banner', () => {
  const { banners, list, doc, page } = focusSetup();
  banners.show({ text: 'one', direction: 'up' });
  banners.show({ text: 'two', direction: 'down' });
  const [one, two] = list();
  page.focus();
  one.focus();
  one.fire('click', { detail: 0 });
  assert.equal(doc.activeElement, two);
});

test('the last banner hands the focus back to what had it before the banners', () => {
  const { banners, list, doc, page } = focusSetup();
  banners.show({ text: 'one', direction: 'up' });
  banners.show({ text: 'two', direction: 'down' });
  const [one, two] = list();
  one.focus(); // from the page
  two.focus(); // Tab to the next banner: the page is still the one to go back to
  two.fire('click', { detail: 0 });
  assert.equal(doc.activeElement, one);
  one.fire('click', { detail: 0 });
  assert.equal(doc.activeElement, page);
});

test('a banner whose time is up while it has the focus hands it on too', () => {
  const { banners, list, doc, page, clock } = focusSetup();
  banners.show({ text: 'Auto-rotate on · every 30 s', direction: 'none' });
  list()[0].focus();
  clock.advance(3000);
  assert.equal(doc.activeElement, page);
});

test('if what had the focus has left the page, the focus is left alone', () => {
  const { banners, list, doc, page } = focusSetup();
  banners.show({ text: 'one', direction: 'up' });
  const [one] = list();
  one.focus();
  page.remove();
  const before = doc.focused.length;
  one.fire('click', { detail: 0 });
  assert.equal(doc.focused.length, before);
});

test('a banner clicked with the mouse moves no focus', () => {
  const { banners, list, doc, page } = focusSetup();
  banners.show({ text: 'one', direction: 'up' });
  banners.show({ text: 'two', direction: 'up' });
  const [one] = list();
  one.focus(); // the browser focuses a clicked button
  const before = doc.focused.length;
  one.fire('click', { detail: 1 });
  assert.equal(doc.activeElement, null);
  assert.equal(doc.focused.length, before);
  assert.notEqual(doc.activeElement, page);
});

test('a banner that goes without the focus moves nothing', () => {
  const { banners, doc, page, clock } = focusSetup();
  banners.show({ text: 'one', direction: 'up' });
  const before = doc.focused.length;
  clock.advance(10000);
  assert.equal(doc.activeElement, page);
  assert.equal(doc.focused.length, before);
});

// The options panel asks this, so a press on a banner dismisses the banner and leaves the panel open.
test('contains says whether a node is a banner or in the banners\' region', () => {
  const { doc, banners, root } = bannersSetup();
  const elsewhere = doc.createElement('div');
  doc.body.append(elsewhere);
  assert.equal(banners.contains(elsewhere), false); // no region yet
  banners.show({ text: 'SOL crossed $56.38 ▲', direction: 'up' });
  const [banner] = root().children;
  const inside = doc.createElement('span');
  banner.append(inside);
  assert.equal(banners.contains(banner), true);
  assert.equal(banners.contains(inside), true);
  assert.equal(banners.contains(root()), true);
  assert.equal(banners.contains(elsewhere), false);
  assert.equal(banners.contains(null), false);
  assert.equal(banners.contains(doc.body), false);
});
