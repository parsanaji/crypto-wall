import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTransitions, transitionKind } from '../src/transitions.js';

const wall = (solo = null) => ({ solo, compare: false });
const compared = (solo = null) => ({ solo, compare: true });

test('nothing visible changes: no transition', () => {
  assert.equal(transitionKind(wall(), wall()), null);
  assert.equal(transitionKind(wall('BTC-USD'), wall('BTC-USD')), null);
  // The rows, solo or not, are hidden while compare is on.
  assert.equal(transitionKind(compared(), compared()), null);
  assert.equal(transitionKind(compared('BTC-USD'), compared('SOL-USD')), null);
  assert.equal(transitionKind(compared(null), compared('SOL-USD')), null);
});

test('the stacked wall to one coin and back is a morph of that coin', () => {
  assert.deepEqual(transitionKind(wall(), wall('SOL-USD')), { kind: 'morph', id: 'SOL-USD', to: 'solo' });
  assert.deepEqual(transitionKind(wall('SOL-USD'), wall()), { kind: 'morph', id: 'SOL-USD', to: 'wall' });
});

test('compare on or off, and one coin to another, are a fade', () => {
  const fade = { kind: 'fade' };
  assert.deepEqual(transitionKind(wall(), compared()), fade);
  assert.deepEqual(transitionKind(compared(), wall()), fade);
  assert.deepEqual(transitionKind(wall('BTC-USD'), compared('BTC-USD')), fade);
  assert.deepEqual(transitionKind(compared('BTC-USD'), wall('BTC-USD')), fade);
  // A press on a compare legend entry: compare off and that coin alone.
  assert.deepEqual(transitionKind(compared(null), wall('ZEC-USD')), fade);
  assert.deepEqual(transitionKind(compared('BTC-USD'), wall('ZEC-USD')), fade);
  assert.deepEqual(transitionKind(wall('BTC-USD'), compared(null)), fade);
  // Auto-rotate.
  assert.deepEqual(transitionKind(wall('BTC-USD'), wall('SOL-USD')), fade);
});

test('missing or odd states read as the stacked wall', () => {
  assert.equal(transitionKind(undefined, null), null);
  assert.deepEqual(transitionKind({}, { solo: 'BTC-USD' }), { kind: 'morph', id: 'BTC-USD', to: 'solo' });
  // Only `compare: true` is the compare view.
  assert.equal(transitionKind({ solo: 'BTC-USD', compare: 'yes' }, { solo: 'BTC-USD' }), null);
  assert.deepEqual(transitionKind({ solo: 42 }, { solo: 'BTC-USD' }), { kind: 'morph', id: 'BTC-USD', to: 'solo' });
});

// A fake page: the root element, rows found by their data-id, and a startViewTransition that hands
// back a transition whose `finished` the test settles by hand. The update callback runs when the
// test says, as the browser runs it after the old state is captured.
function setup({ api = true, reduce = false } = {}) {
  const root = { dataset: {} };
  const rows = ['BTC-USD', 'SOL-USD', 'ZEC-USD'].map((id) => ({ dataset: { id } }));
  const started = [];
  const doc = {
    querySelectorAll: (selector) => (selector === '.row' ? rows : []),
  };
  if (api) {
    doc.startViewTransition = function startViewTransition(update) {
      assert.equal(this, doc);
      let resolve;
      let reject;
      const finished = new Promise((res, rej) => {
        resolve = res;
        reject = rej;
      });
      const run = { update, marks: snapshot(), finish: () => resolve(), fail: () => reject(new Error('skipped')) };
      started.push(run);
      return { finished, updateCallbackDone: finished, ready: finished, skipTransition() {} };
    };
  }
  const queries = [];
  const matchMedia = (query) => {
    queries.push(query);
    return { matches: reduce && query === '(prefers-reduced-motion: reduce)' };
  };
  function snapshot() {
    return {
      root: { ...root.dataset },
      rows: rows.filter((row) => row.dataset.vtMorph !== undefined).map((row) => row.dataset.id),
    };
  }
  const transitions = createTransitions({ doc, matchMedia, root });
  return { transitions, root, rows, started, snapshot, queries };
}

const settle = () => new Promise((resolve) => setImmediate(resolve));
const NO_MARKS = { root: {}, rows: [] };

test('a morph marks the page and the coin\'s row before the transition starts', () => {
  const { transitions, started, snapshot } = setup();
  let changed = 0;
  transitions.run(wall(), wall('SOL-USD'), () => {
    changed += 1;
  });
  assert.equal(started.length, 1);
  assert.deepEqual(started[0].marks, { root: { vt: 'morph', vtTo: 'solo' }, rows: ['SOL-USD'] });
  assert.equal(changed, 0); // the browser runs the change once the old state is captured
  started[0].update();
  assert.equal(changed, 1);
  assert.deepEqual(snapshot(), { root: { vt: 'morph', vtTo: 'solo' }, rows: ['SOL-USD'] });
});

test('the way back to the wall says so', () => {
  const { transitions, started } = setup();
  transitions.run(wall('BTC-USD'), wall(), () => {});
  assert.deepEqual(started[0].marks, { root: { vt: 'morph', vtTo: 'wall' }, rows: ['BTC-USD'] });
});

test('a fade marks only the page', () => {
  const { transitions, started } = setup();
  transitions.run(wall('BTC-USD'), compared('BTC-USD'), () => {});
  assert.deepEqual(started[0].marks, { root: { vt: 'fade' }, rows: [] });
});

test('the marks go when the transition finishes', async () => {
  const { transitions, started, snapshot } = setup();
  transitions.run(wall(), wall('SOL-USD'), () => {});
  started[0].update();
  await settle();
  assert.notDeepEqual(snapshot(), NO_MARKS);
  started[0].finish();
  await settle();
  assert.deepEqual(snapshot(), NO_MARKS);
});

test('the marks go when the transition is skipped or rejected too', async () => {
  const { transitions, started, snapshot } = setup();
  transitions.run(wall(), compared(), () => {});
  started[0].fail();
  await settle();
  assert.deepEqual(snapshot(), NO_MARKS);
});

test('a second change while one runs keeps its own marks when the first one ends', async () => {
  const { transitions, started, snapshot } = setup();
  transitions.run(wall(), wall('SOL-USD'), () => {});
  transitions.run(wall('SOL-USD'), compared('SOL-USD'), () => {});
  // The second one's marks replace the first's: the browser skips the first transition.
  assert.deepEqual(started[1].marks, { root: { vt: 'fade' }, rows: [] });
  started[0].fail();
  await settle();
  assert.deepEqual(snapshot(), { root: { vt: 'fade' }, rows: [] });
  started[1].finish();
  await settle();
  assert.deepEqual(snapshot(), NO_MARKS);
});

test('a morph after a morph moves the row mark to the new coin', async () => {
  const { transitions, started, snapshot } = setup();
  transitions.run(wall('BTC-USD'), wall(), () => {});
  transitions.run(wall(), wall('ZEC-USD'), () => {});
  assert.deepEqual(started[1].marks, { root: { vt: 'morph', vtTo: 'solo' }, rows: ['ZEC-USD'] });
  started[1].finish();
  await settle();
  assert.deepEqual(snapshot(), { root: { vt: 'morph', vtTo: 'solo' }, rows: ['ZEC-USD'] });
  started[0].finish();
  await settle();
  assert.deepEqual(snapshot(), NO_MARKS);
});

test('nothing visible changes: the change runs at once, with no transition and no marks', () => {
  const { transitions, started, snapshot } = setup();
  let changed = 0;
  transitions.run(compared('BTC-USD'), compared('SOL-USD'), () => {
    changed += 1;
  });
  assert.equal(changed, 1);
  assert.equal(started.length, 0);
  assert.deepEqual(snapshot(), NO_MARKS);
});

test('a change that shows nothing new leaves a running transition\'s marks alone', async () => {
  const { transitions, started, snapshot } = setup();
  transitions.run(wall(), compared(), () => {});
  transitions.run(compared(), compared('BTC-USD'), () => {});
  assert.deepEqual(snapshot(), { root: { vt: 'fade' }, rows: [] });
  started[0].finish();
  await settle();
  assert.deepEqual(snapshot(), NO_MARKS);
});

test('without the View Transitions API the change runs at once and leaves no mark', () => {
  const { transitions, snapshot } = setup({ api: false });
  let changed = 0;
  transitions.run(wall(), wall('SOL-USD'), () => {
    changed += 1;
  });
  assert.equal(changed, 1);
  assert.deepEqual(snapshot(), NO_MARKS);
});

test('with reduced motion the change runs at once and leaves no mark, read on every call', () => {
  const { transitions, started, snapshot, queries } = setup({ reduce: true });
  let changed = 0;
  transitions.run(wall(), compared(), () => {
    changed += 1;
  });
  transitions.run(compared(), wall(), () => {
    changed += 1;
  });
  assert.equal(changed, 2);
  assert.equal(started.length, 0);
  assert.deepEqual(snapshot(), NO_MARKS);
  assert.equal(queries.filter((query) => query === '(prefers-reduced-motion: reduce)').length, 2);
});

test('a browser that refuses to start the transition still gets the change, with no marks left', () => {
  const row = { dataset: { id: 'SOL-USD' } };
  const doc = {
    querySelectorAll: () => [row],
    startViewTransition() {
      throw new Error('InvalidStateError');
    },
  };
  const root = { dataset: {} };
  const failing = createTransitions({ doc, matchMedia: () => ({ matches: false }), root });
  let changed = 0;
  failing.run(wall(), wall('SOL-USD'), () => {
    changed += 1;
  });
  assert.equal(changed, 1);
  assert.deepEqual(root.dataset, {});
  assert.deepEqual(row.dataset, { id: 'SOL-USD' });
});

test('a coin with no row on the page morphs without a row mark', () => {
  const { transitions, started } = setup();
  transitions.run(wall(), wall('DOGE-USD'), () => {});
  assert.deepEqual(started[0].marks, { root: { vt: 'morph', vtTo: 'solo' }, rows: [] });
});
