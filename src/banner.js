// The alert banners (feature pack 16): `SOL crossed $56.38 ▲` at the top centre of the screen for
// 10 s, a click to dismiss, at most three stacked (a fourth drops the oldest). createBannerQueue is
// the pure part (add, remove, expire, the cap) on times it is given; createBanners is the thin DOM
// part around it, with the document and the clock injected. Its root is made with the first banner,
// so a wall that never fires an alert has none. styles.css draws them above everything, the options
// panel included.
//
// contains(node) tells the options panel that a press landed on a banner, so it dismisses the banner
// and leaves the panel open.
//
// A notice (direction 'none', e.g. `Auto-rotate on · every 30 s`) is the same banner in plain glass,
// with no arrow colour, for 3 s; a new notice replaces the one shown, and alert banners are left as
// they are.
//
// A banner is a button, so the keyboard reaches it. When one goes (dismissed, timed out, pushed out)
// while it has the focus, the focus moves to the next banner (else the one before), else back to what
// had it before the keyboard came to the banners, if that is still in the page, else nowhere. A
// click with the mouse drops the banner's focus first, so a mouse press never moves the focus.

export const BANNER_MS = 10000;
export const BANNERS_MAX = 3;
export const NOTICE_MS = 3000;

const directionOf = (direction) => (direction === 'down' || direction === 'none' ? direction : 'up');

const copy = ({ key, text, direction, until }) => ({ key, text, direction, until });

export function createBannerQueue({ max = BANNERS_MAX, lifeMs = BANNER_MS, noticeMs = NOTICE_MS } = {}) {
  let items = []; // oldest first
  let count = 0;

  return {
    // Returns the new item ({ key, text, direction, until }) and any it pushed out, oldest first.
    add({ text, direction }, now) {
      count += 1;
      const kind = directionOf(direction);
      const item = { key: count, text: String(text), direction: kind, until: now + (kind === 'none' ? noticeMs : lifeMs) };
      items = [...items, item];
      const dropped = items.length > max ? items.slice(0, items.length - max) : [];
      if (dropped.length > 0) items = items.slice(dropped.length);
      return { item: copy(item), dropped: dropped.map(copy) };
    },
    remove(key) {
      const kept = items.filter((item) => item.key !== key);
      if (kept.length === items.length) return false;
      items = kept;
      return true;
    },
    // Takes away and returns the items whose time is up at `now`.
    expire(now) {
      const gone = items.filter((item) => item.until <= now);
      if (gone.length > 0) items = items.filter((item) => item.until > now);
      return gone.map(copy);
    },
    // When the next item's time is up, or null with none.
    nextExpiry: () => (items.length === 0 ? null : Math.min(...items.map((item) => item.until))),
    list: () => items.map(copy),
  };
}

export function createBanners({
  doc = globalThis.document,
  now = () => Date.now(),
  setTimer = (fn, ms) => setTimeout(fn, ms),
  clearTimer = (id) => clearTimeout(id),
  parent = doc.body,
} = {}) {
  const queue = createBannerQueue();
  const nodes = new Map(); // key -> its button, oldest first (the order on the page)
  let root = null;
  let timer = null;
  let returnTo = null; // what had the focus before a banner took it

  // One live region for all of them: a screen reader reads each new banner once, without
  // interrupting.
  function ensureRoot() {
    if (root !== null) return root;
    root = doc.createElement('div');
    root.className = 'alert-banners';
    root.setAttribute('role', 'status');
    root.setAttribute('aria-live', 'polite');
    parent.append(root);
    return root;
  }

  // The banner at `from` in `order` (keys, as they were) went with the focus.
  function passFocus(order, from) {
    const shown = (key) => nodes.has(key);
    const next = order.slice(from + 1).find(shown) ?? order.slice(0, from).reverse().find(shown);
    if (next !== undefined) {
      // The banner that had the focus is gone, so this focus comes from nowhere: keep where to return.
      const keep = returnTo;
      nodes.get(next).focus({ preventScroll: true });
      returnTo = keep;
    } else if (returnTo !== null && doc.body.contains(returnTo)) {
      returnTo.focus({ preventScroll: true });
    }
  }

  function drop(key) {
    const node = nodes.get(key);
    if (node === undefined) return;
    const order = [...nodes.keys()];
    const hadFocus = doc.activeElement === node;
    node.remove();
    nodes.delete(key);
    if (hadFocus) passFocus(order, order.indexOf(key));
  }

  // One timer, for whichever banner goes next.
  function schedule() {
    if (timer !== null) clearTimer(timer);
    timer = null;
    const next = queue.nextExpiry();
    if (next === null) return;
    timer = setTimer(() => {
      timer = null;
      for (const item of queue.expire(now())) drop(item.key);
      schedule();
    }, Math.max(0, next - now()));
  }

  function dismiss(key) {
    if (!queue.remove(key)) return;
    drop(key);
    schedule();
  }

  return {
    show({ text, direction }) {
      if (directionOf(direction) === 'none') {
        for (const shown of queue.list()) if (shown.direction === 'none') dismiss(shown.key);
      }
      const { item, dropped } = queue.add({ text, direction }, now());
      for (const old of dropped) drop(old.key);
      const button = doc.createElement('button');
      button.type = 'button';
      button.className = 'alert-banner';
      button.dataset.direction = item.direction;
      button.textContent = item.text;
      button.addEventListener('click', (event) => {
        if (event.detail > 0) button.blur();
        dismiss(item.key);
      });
      // Focus coming from outside the banners: remember where from, to go back there later.
      button.addEventListener('focus', (event) => {
        const from = event.relatedTarget ?? null;
        if (from === null || !ensureRoot().contains(from)) returnTo = from;
      });
      nodes.set(item.key, button);
      ensureRoot().append(button);
      schedule();
    },
    dismiss,
    count: () => queue.list().length,
    // Whether a node is a banner or in their region: a press there is meant for the banner, so the
    // options panel stays open (main.js hands this to it).
    contains: (target) => root !== null && target !== null && target !== undefined && root.contains(target),
  };
}
