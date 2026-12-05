// The options panel's Coins section (feature pack 14), a `custom` item for options-panel.js: the
// draft list of coins (a dot in each accent, symbol and name, move up and down, remove), a search
// over Coinbase's USD coins to add one, and Apply and reload, Cancel and the reset to config.js's
// list. Nothing is saved until Apply; the draft lives as long as the page, so closing the panel
// keeps it. Apply saves (or, for the default list, clears the saved one) and reloads: the feed,
// rows and row lines are built once at start, and a reload is the honest way to rebuild them.
// coinRows, draftState, backLabel and nextResultIndex are pure and tested; the DOM part only
// follows them. The catalog, the pair lookup, saving and reloading are injected.
import { MAX_COINS } from './config.js';
import {
  addCoin,
  coinFromEntry,
  isDefaultList,
  moveCoin,
  removeCoin,
  sameCoins,
  searchCatalog,
} from './coins.js';

export const FULL_TEXT = `The wall shows up to ${MAX_COINS} coins.`;
export const LOADING_TEXT = 'Loading coins…';
export const NO_MATCH_TEXT = 'No coin on Coinbase matches that.';
export const SAVE_ERROR = 'This browser would not save the list.';
export const HINT_TEXT = 'Saved in this browser. Applying reloads the page.';
// Apply waits this long for a Binance pair lookup still running, then goes on without the pair.
export const PAIR_WAIT_MS = 3000;

// `Back to BTC, SOL, ZEC`, from the default list itself.
export function backLabel(defaults) {
  return `Back to ${defaults.map((coin) => coin.symbol).join(', ')}`;
}

// One row per draft coin: what it shows, which buttons work, and labels that name the coin.
export function coinRows(draft) {
  return draft.map((coin, index) => ({
    id: coin.id,
    symbol: coin.symbol,
    name: coin.name,
    accent: coin.accent,
    canUp: index > 0,
    canDown: index < draft.length - 1,
    canRemove: draft.length > 1,
    labels: { up: `Move ${coin.symbol} up`, down: `Move ${coin.symbol} down`, remove: `Remove ${coin.symbol}` },
  }));
}

// changed: Apply and Cancel show. showBack: the reset shows, while the wall or the draft is not
// the default. full: the search is off.
export function draftState({ draft, running, defaults }) {
  return {
    changed: !sameCoins(draft, running),
    showBack: !sameCoins(running, defaults) || !sameCoins(draft, defaults),
    full: draft.length >= MAX_COINS,
  };
}

// Where an arrow key moves focus among `count` results: an index, -1 for the field, or null when
// the key does nothing here.
export function nextResultIndex(index, key, count) {
  if (count === 0) return null;
  if (key === 'ArrowDown') return Math.min(index + 1, count - 1);
  if (key === 'ArrowUp') return index < 0 ? null : index - 1;
  return null;
}

let fieldCount = 0;

// running: the list the wall runs with; defaults: config.js's list; loadCatalog() gives the
// catalog (or rejects with a message to show); findPair(symbol) a Binance pair or null; save(list)
// and clear() say whether they worked; reload() reloads the page. Returns the custom item's render.
export function createCoinsSection({
  running,
  defaults,
  loadCatalog,
  findPair,
  save,
  clear,
  reload,
  setTimer = (fn, ms) => setTimeout(fn, ms),
  clearTimer = (id) => clearTimeout(id),
}) {
  return function render({ doc }) {
    function element(tag, className, text) {
      const node = doc.createElement(tag);
      node.className = className;
      if (text !== undefined) node.textContent = text;
      return node;
    }

    function button(className, text, label) {
      const node = element('button', className, text);
      node.type = 'button';
      if (label !== undefined) node.setAttribute('aria-label', label);
      return node;
    }

    let draft = running.map((coin) => ({ ...coin }));
    // Every coin this page has known, by id: the running list, the default list, and coins added
    // here (with their pair once found), so a coin added back keeps its colour and pair.
    const known = new Map([...defaults, ...running].map((coin) => [coin.id, { ...coin }]));
    const pending = new Map(); // id -> the pair lookup still running
    let catalog = null;
    let catalogState = 'idle'; // 'loading', 'ready' or 'failed'
    let catalogError = '';
    let results = [];
    let applying = false;

    const root = element('div', 'coins-section');
    const list = element('ul', 'coins-list');
    list.setAttribute('aria-label', 'Coins on the wall');

    fieldCount += 1;
    const field = element('input', 'coins-field');
    field.id = `coins-search-${fieldCount}`;
    field.type = 'text';
    field.placeholder = 'Search Coinbase, e.g. ETH';
    field.setAttribute('autocomplete', 'off');
    field.setAttribute('spellcheck', 'false');
    const label = element('label', 'coins-label', 'Add a coin');
    label.htmlFor = field.id;
    // The loading line, the full note and the no-match line, read out politely.
    const note = element('p', 'coins-note');
    note.setAttribute('aria-live', 'polite');
    const failed = element('div', 'coins-failed');
    const error = element('span', 'coins-error');
    const retry = button('coins-retry', 'Try again');
    failed.append(error, retry);
    const resultList = element('div', 'coins-results');
    resultList.setAttribute('role', 'group');
    resultList.setAttribute('aria-label', 'Matches');
    const addArea = element('div', 'coins-add');
    addArea.append(label, field, note, failed, resultList);

    const apply = button('coins-apply', 'Apply and reload');
    const cancel = button('coins-cancel', 'Cancel');
    const back = button('coins-back', backLabel(defaults));
    const actions = element('div', 'coins-actions');
    actions.append(apply, cancel, back);
    const saveError = element('p', 'coins-save-error');
    saveError.setAttribute('aria-live', 'polite');
    saveError.hidden = true;
    root.append(list, addArea, actions, saveError, element('p', 'coins-hint', HINT_TEXT));

    // ---- The draft list. Rebuilt on every change (it is at most four rows).
    const rowButtons = new Map(); // id -> { up, down, remove }

    function renderList() {
      rowButtons.clear();
      const items = coinRows(draft).map((row) => {
        const item = element('li', 'coins-item');
        const dot = element('span', 'coins-dot');
        dot.setAttribute('aria-hidden', 'true');
        dot.style.setProperty('--coin-accent', row.accent);
        const up = button('coins-move', '↑', row.labels.up);
        up.dataset.move = 'up';
        up.disabled = !row.canUp || applying;
        up.addEventListener('click', () => edit(moveCoin(draft, row.id, 'up'), { id: row.id, kind: 'up' }, up));
        const down = button('coins-move', '↓', row.labels.down);
        down.dataset.move = 'down';
        down.disabled = !row.canDown || applying;
        down.addEventListener('click', () => edit(moveCoin(draft, row.id, 'down'), { id: row.id, kind: 'down' }, down));
        const remove = button('coins-remove', '×', row.labels.remove);
        remove.disabled = !row.canRemove || applying;
        remove.addEventListener('click', () => {
          const at = draft.findIndex((coin) => coin.id === row.id);
          const next = draft[at + 1] ?? draft[at - 1];
          edit(removeCoin(draft, row.id), next === undefined ? null : { id: next.id, kind: 'remove' }, remove);
        });
        item.append(dot, element('span', 'coins-symbol', row.symbol), element('span', 'coins-name', row.name), up, down, remove);
        rowButtons.set(row.id, { up, down, remove });
        return item;
      });
      list.replaceChildren(...items);
    }

    // The button the press asked for if it still works, else its row's other move button, else the
    // search field (or Apply, when the field is off).
    function restoreFocus({ id, kind }) {
      const buttons = rowButtons.get(id);
      const order = kind === 'up' ? ['up', 'down'] : kind === 'down' ? ['down', 'up'] : ['remove'];
      const target = buttons === undefined ? undefined : order.map((name) => buttons[name]).find((node) => !node.disabled);
      if (target !== undefined) target.focus({ preventScroll: true });
      else focusField();
    }

    function focusField() {
      (field.disabled ? apply : field).focus({ preventScroll: true });
    }

    // The row button that has focus, as { id, kind }, or null.
    function focusedRowButton() {
      for (const [id, buttons] of rowButtons) {
        for (const kind of ['up', 'down', 'remove']) if (buttons[kind] === doc.activeElement) return { id, kind };
      }
      return null;
    }

    // A refused edit (null) changes nothing. When the pressed button had focus, focus goes where
    // focusAfter says; when another row button had it, it goes back to that button, rebuilt.
    function edit(next, focusAfter, pressed) {
      if (next === null || applying) return;
      const hadFocus = doc.activeElement === pressed;
      const other = hadFocus ? null : focusedRowButton();
      draft = next;
      renderAll(hadFocus ? (focusAfter ?? { id: '', kind: 'none' }) : other);
    }

    // ---- The search.
    function renderSearch() {
      const { full } = draftState({ draft, running, defaults });
      field.disabled = full || applying;
      if (full) field.value = '';
      const text = field.value.trim();
      results = full || catalogState !== 'ready' ? [] : searchCatalog(catalog, text, { exclude: draft.map((coin) => coin.id) });
      let noteText = '';
      if (full) noteText = FULL_TEXT;
      else if (catalogState === 'loading') noteText = LOADING_TEXT;
      else if (catalogState === 'ready' && text !== '' && results.length === 0) noteText = NO_MATCH_TEXT;
      note.textContent = noteText;
      note.hidden = noteText === '';
      failed.hidden = full || catalogState !== 'failed';
      error.textContent = catalogError;
      resultList.replaceChildren(...results.map((entry, index) => resultButton(entry, index)));
      resultList.hidden = results.length === 0;
    }

    function resultButton(entry, index) {
      const node = button('coins-result', undefined, `Add ${entry.symbol}, ${entry.name}`);
      node.append(element('span', 'coins-result-symbol', entry.symbol), element('span', 'coins-result-name', entry.name));
      node.addEventListener('click', () => add(entry));
      node.addEventListener('keydown', (event) => {
        const next = nextResultIndex(index, event.key, results.length);
        if (next === null) return;
        event.preventDefault();
        if (next === -1) field.focus({ preventScroll: true });
        else resultList.children[next]?.focus({ preventScroll: true });
      });
      return node;
    }

    function loadCoins() {
      catalogState = 'loading';
      catalogError = '';
      renderSearch();
      let loading;
      try {
        loading = Promise.resolve(loadCatalog());
      } catch (failure) {
        loading = Promise.reject(failure);
      }
      loading.then(
        (entries) => {
          catalog = Array.isArray(entries) ? entries : [];
          catalogState = 'ready';
          renderSearch();
        },
        (failure) => {
          catalogState = 'failed';
          catalogError = typeof failure?.message === 'string' && failure.message !== '' ? failure.message : 'Could not load the coins.';
          renderSearch();
        },
      );
    }

    // The Binance pair is looked up in the background and stored on the coin when found; a lookup
    // that fails or finds nothing leaves the coin without one (the chart's Binance chip stays off).
    function lookUpPair(coin) {
      let lookup;
      try {
        lookup = Promise.resolve(findPair(coin.symbol));
      } catch {
        lookup = Promise.resolve(null);
      }
      const done = lookup
        .catch(() => null)
        .then((pair) => {
          pending.delete(coin.id);
          if (typeof pair !== 'string') return;
          known.set(coin.id, { ...known.get(coin.id), binance: pair });
          draft = draft.map((entry) => (entry.id === coin.id ? { ...entry, binance: pair } : entry));
        });
      pending.set(coin.id, done);
    }

    function add(entry) {
      if (applying) return;
      const coin = known.get(entry.id) ?? coinFromEntry(entry);
      if (coin === null) return;
      const next = addCoin(draft, coin);
      if (next === null) return;
      const isNew = !known.has(coin.id);
      if (isNew) {
        known.set(coin.id, coin);
        lookUpPair(coin);
      }
      draft = next;
      field.value = '';
      renderAll();
      focusField();
    }

    field.addEventListener('focus', () => {
      if (catalogState === 'idle') loadCoins();
    });
    field.addEventListener('input', renderSearch);
    field.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        if (results.length > 0) add(results[0]);
        return;
      }
      const next = nextResultIndex(-1, event.key, results.length);
      if (next === null) return;
      event.preventDefault();
      resultList.children[next]?.focus({ preventScroll: true });
    });
    retry.addEventListener('click', () => {
      loadCoins();
      field.focus({ preventScroll: true });
    });

    // ---- Apply, Cancel, the reset.
    function renderActions() {
      const { changed, showBack } = draftState({ draft, running, defaults });
      apply.hidden = !changed;
      cancel.hidden = !changed;
      back.hidden = !showBack;
      actions.hidden = !changed && !showBack;
      apply.disabled = applying;
      cancel.disabled = applying;
      back.disabled = applying;
      apply.textContent = applying ? 'Applying…' : 'Apply and reload';
    }

    // `focusAfter` says which button gets focus back when the press came from one; it is placed
    // last, once the field knows whether it is off.
    function renderAll(focusAfter = null) {
      renderList();
      renderSearch();
      renderActions();
      if (focusAfter !== null) restoreFocus(focusAfter);
    }

    // Lookups still running for coins in the draft get up to PAIR_WAIT_MS; then the draft goes as
    // it is. The default list clears the saved one rather than saving a copy of it.
    async function applyDraft() {
      if (applying) return;
      applying = true;
      saveError.hidden = true;
      renderAll();
      const waits = draft.filter((coin) => pending.has(coin.id)).map((coin) => pending.get(coin.id));
      if (waits.length > 0) {
        let timer = null;
        await Promise.race([Promise.all(waits), new Promise((resolve) => (timer = setTimer(resolve, PAIR_WAIT_MS)))]);
        clearTimer(timer);
      }
      let saved = false;
      try {
        saved = isDefaultList(draft) ? clear() : save(draft);
      } catch {
        saved = false;
      }
      if (saved) {
        reload();
        return;
      }
      applying = false;
      saveError.textContent = SAVE_ERROR;
      saveError.hidden = false;
      renderAll();
    }

    apply.addEventListener('click', applyDraft);
    cancel.addEventListener('click', () => {
      if (applying) return;
      draft = running.map((coin) => known.get(coin.id) ?? { ...coin });
      saveError.hidden = true;
      renderAll();
      focusField();
    });
    // Focus that was on the reset stays in the section when the reset hides.
    back.addEventListener('click', () => {
      if (applying) return;
      const hadFocus = doc.activeElement === back;
      draft = defaults.map((coin) => ({ ...coin }));
      saveError.hidden = true;
      renderAll();
      if (hadFocus && back.hidden) focusField();
    });

    renderAll();
    // The panel refreshes on every options change and each time it opens. Nothing here follows the
    // options, and the draft is already on screen, so only the buttons are checked: rebuilding the
    // rows or the matches would take the focus from a button an options key was pressed on.
    return { element: root, refresh: renderActions };
  };
}
