import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatChange } from '../src/format.js';
import { createTabView } from '../src/tab-view.js';
import { createFakeClock } from './helpers/fakes.js';

// Just enough of a document for the tab: a title, a head, link elements and a canvas whose
// drawing the test can count or break.
function fakeDocument({ iconHref = 'icons/favicon-64.png', iconType = 'image/png', canvas = 'works' } = {}) {
  const drawn = [];
  function element(tag) {
    const attributes = new Map();
    return {
      tag,
      removed: false,
      setAttribute: (name, value) => attributes.set(name, String(value)),
      getAttribute: (name) => (attributes.has(name) ? attributes.get(name) : null),
      removeAttribute: (name) => attributes.delete(name),
      hasAttribute: (name) => attributes.has(name),
      remove() {
        this.removed = true;
        head.children = head.children.filter((child) => child !== this);
      },
    };
  }
  const head = {
    children: [],
    append(child) {
      head.children.push(child);
    },
  };
  if (iconHref !== null) {
    const link = element('link');
    link.setAttribute('rel', 'icon');
    if (iconType !== null) link.setAttribute('type', iconType);
    link.setAttribute('href', iconHref);
    head.children.push(link);
  }
  const doc = {
    title: 'Crypto Wall',
    head,
    drawn,
    querySelector(selector) {
      assert.equal(selector, 'link[rel="icon"]');
      return head.children.find((child) => child.tag === 'link' && child.getAttribute('rel') === 'icon') ?? null;
    },
    createElement(tag) {
      if (tag !== 'canvas') return element(tag);
      if (canvas === 'throws') throw new Error('no canvas here');
      let color = null;
      return {
        width: 0,
        height: 0,
        getContext() {
          if (canvas === 'no-context') return null;
          return {
            set fillStyle(value) {
              color = value;
            },
            set strokeStyle(value) {},
            beginPath() {},
            moveTo() {},
            lineTo() {},
            closePath() {},
            fill() {},
            stroke() {},
          };
        },
        toDataURL() {
          drawn.push(color);
          return `data:image/png;base64,${color}`;
        },
      };
    },
  };
  return doc;
}

function setup(options) {
  const clock = createFakeClock();
  const doc = fakeDocument(options);
  const tab = createTabView({
    doc,
    now: clock.now,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
    logger: { error() {} },
  });
  const icon = () => doc.querySelector('link[rel="icon"]');
  return { clock, doc, tab, icon };
}

const UP = formatChange(110, 100);
const DOWN = formatChange(90, 100);

test('show writes the title and draws the arrow for the direction', () => {
  const { doc, tab, icon } = setup();
  tab.show({ symbol: 'SOL', priceText: '$110.00', change: UP });
  assert.equal(doc.title, '$110.00 SOL ▲ 10.00% · Crypto Wall');
  assert.equal(icon().getAttribute('href'), 'data:image/png;base64,#34D399');
  assert.equal(icon().getAttribute('type'), 'image/png');
});

test('the icon is drawn again only when the direction changes', () => {
  const { clock, doc, tab, icon } = setup();
  tab.show({ symbol: 'SOL', priceText: '$110.00', change: UP });
  clock.advance(1000);
  tab.show({ symbol: 'SOL', priceText: '$111.00', change: formatChange(111, 100) });
  assert.deepEqual(doc.drawn, ['#34D399']);
  clock.advance(1000);
  tab.show({ symbol: 'SOL', priceText: '$90.00', change: DOWN });
  assert.deepEqual(doc.drawn, ['#34D399', '#F87171']);
  assert.equal(icon().getAttribute('href'), 'data:image/png;base64,#F87171');
  clock.advance(1000);
  tab.show({ symbol: 'SOL', priceText: '$110.00', change: UP });
  // Each arrow is drawn once and kept.
  assert.deepEqual(doc.drawn, ['#34D399', '#F87171']);
  assert.equal(icon().getAttribute('href'), 'data:image/png;base64,#34D399');
});

test('titles go through the one-a-second gate; now: true writes at once', () => {
  const { clock, doc, tab } = setup();
  tab.show({ symbol: 'SOL', priceText: '$110.00', change: UP });
  tab.show({ symbol: 'SOL', priceText: '$111.00', change: UP });
  assert.equal(doc.title, '$110.00 SOL ▲ 10.00% · Crypto Wall');
  clock.advance(1000);
  assert.equal(doc.title, '$111.00 SOL ▲ 10.00% · Crypto Wall');
  tab.show({ symbol: 'BTC', priceText: '$90.00', change: DOWN }, { now: true });
  assert.equal(doc.title, '$90.00 BTC ▼ 10.00% · Crypto Wall');
});

test('clear puts back the page name and the original icon, and drops a waiting title', () => {
  const { clock, doc, tab, icon } = setup();
  tab.show({ symbol: 'SOL', priceText: '$110.00', change: UP });
  tab.show({ symbol: 'SOL', priceText: '$111.00', change: UP });
  tab.clear();
  assert.equal(doc.title, 'Crypto Wall');
  assert.equal(icon().getAttribute('href'), 'icons/favicon-64.png');
  assert.equal(icon().getAttribute('type'), 'image/png');
  clock.advance(5000);
  assert.equal(doc.title, 'Crypto Wall');
  // Shown again, it draws at once (from the kept arrow) and writes the title at once.
  tab.show({ symbol: 'SOL', priceText: '$111.00', change: UP });
  assert.equal(doc.title, '$111.00 SOL ▲ 10.00% · Crypto Wall');
  assert.equal(icon().getAttribute('href'), 'data:image/png;base64,#34D399');
});

test('an original icon link without a type gets its type removed again on clear', () => {
  const { tab, icon } = setup({ iconHref: 'data:,', iconType: null });
  tab.show({ symbol: 'SOL', priceText: '$110.00', change: UP });
  assert.equal(icon().getAttribute('type'), 'image/png');
  tab.clear();
  assert.equal(icon().getAttribute('href'), 'data:,');
  assert.equal(icon().hasAttribute('type'), false);
});

test('a page without an icon link gets one, and loses it again on clear', () => {
  const { doc, tab, icon } = setup({ iconHref: null });
  tab.show({ symbol: 'SOL', priceText: '$90.00', change: DOWN });
  assert.equal(icon().getAttribute('href'), 'data:image/png;base64,#F87171');
  tab.clear();
  assert.equal(icon(), null);
  assert.equal(doc.head.children.length, 0);
});

test('an unknown change shows the grey bar', () => {
  const { tab, icon } = setup();
  tab.show({ symbol: 'SOL', priceText: '$110.00', change: null });
  assert.equal(icon().getAttribute('href'), 'data:image/png;base64,#8E949E');
});

test('a canvas that fails costs only the icon: no throw, the title still changes, the icon stays', () => {
  for (const canvas of ['throws', 'no-context']) {
    const { doc, tab, icon } = setup({ canvas });
    assert.doesNotThrow(() => tab.show({ symbol: 'SOL', priceText: '$110.00', change: UP }));
    assert.equal(doc.title, '$110.00 SOL ▲ 10.00% · Crypto Wall');
    assert.equal(icon().getAttribute('href'), 'icons/favicon-64.png', canvas);
    assert.doesNotThrow(() => tab.clear());
    assert.equal(icon().getAttribute('href'), 'icons/favicon-64.png', canvas);
  }
});

test('clear before any show changes nothing but the title', () => {
  const { doc, tab, icon } = setup();
  doc.title = 'Crypto Wall';
  tab.clear();
  assert.equal(doc.title, 'Crypto Wall');
  assert.equal(icon().getAttribute('href'), 'icons/favicon-64.png');
});
