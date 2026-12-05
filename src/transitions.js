// The wall's state changes as View Transitions (solo, compare): which kind of transition a change
// gets, and the wrapper that runs it. transitionKind is pure: from what is shown before and after
// ({ solo, compare }) it gives a morph of one coin (the stacked wall to that coin alone, or back), a
// fade (compare on or off, one coin to another) or null when nothing visible changes. The wrapper
// marks the page for the kind before the transition starts (data-vt on the root element, data-vt-to
// for a morph's direction, data-vt-morph on the morphing coin's row; styles.css gives the
// view-transition names only under these marks), runs the change through startViewTransition, and
// takes the marks away when the transition's `finished` settles, whether it ran, was skipped or
// failed. Runs are counted, so a change that starts while one runs keeps its marks when the first
// one's ends. Without the API, or with reduced motion, the change runs at once and nothing is
// marked. The document, matchMedia and the root element are injected.

const REDUCE_MOTION = '(prefers-reduced-motion: reduce)';

// What is on screen: the compare chart (the rows, solo or not, are hidden), one coin, or the wall.
function shown(state) {
  if (state?.compare === true) return { compare: true, solo: null };
  const solo = typeof state?.solo === 'string' ? state.solo : null;
  return { compare: false, solo };
}

export function transitionKind(before, after) {
  const from = shown(before);
  const to = shown(after);
  if (from.compare && to.compare) return null;
  if (from.compare !== to.compare) return { kind: 'fade' };
  if (from.solo === to.solo) return null;
  if (from.solo === null) return { kind: 'morph', id: to.solo, to: 'solo' };
  if (to.solo === null) return { kind: 'morph', id: from.solo, to: 'wall' };
  return { kind: 'fade' };
}

export function createTransitions({ doc, matchMedia, root }) {
  let running = 0; // transitions started whose `finished` has not settled yet
  let markedRow = null;

  function rowOf(id) {
    for (const row of doc.querySelectorAll('.row')) if (row.dataset.id === id) return row;
    return null;
  }

  function unmarkRow() {
    if (markedRow !== null) delete markedRow.dataset.vtMorph;
    markedRow = null;
  }

  function clearMarks() {
    delete root.dataset.vt;
    delete root.dataset.vtTo;
    unmarkRow();
  }

  function mark(kind) {
    root.dataset.vt = kind.kind;
    if (kind.kind === 'morph') root.dataset.vtTo = kind.to;
    else delete root.dataset.vtTo;
    unmarkRow();
    if (kind.kind !== 'morph') return;
    markedRow = rowOf(kind.id);
    if (markedRow !== null) markedRow.dataset.vtMorph = '';
  }

  function settled() {
    running -= 1;
    if (running === 0) clearMarks();
  }

  return {
    // Shows `change` (which puts the DOM in the `after` state) with the transition its kind asks for.
    run(before, after, change) {
      const kind = transitionKind(before, after);
      const canAnimate = typeof doc.startViewTransition === 'function' && !matchMedia(REDUCE_MOTION).matches;
      if (kind === null || !canAnimate) {
        change();
        return;
      }
      mark(kind);
      let transition;
      try {
        transition = doc.startViewTransition(change);
      } catch {
        if (running === 0) clearMarks();
        change();
        return;
      }
      running += 1;
      Promise.resolve(transition?.finished).then(settled, settled);
    },
  };
}
