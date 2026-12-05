// The options panel's Alerts list and add row (feature pack 16), a `custom` item for
// options-panel.js: every alert across the coins with a remove button, and a row to add one (a
// chip per coin, a price field, Add). The panel calls render({ doc }) once and refresh() on every
// options change and each time it opens; the list itself follows the alerts store's subscribe, so a
// fired or removed alert leaves it at once. alertRows, defaultCoin and readAddRequest are pure and
// tested; the DOM part only follows them. Adding goes through the injected add(coin, price), which
// main.js uses to unlock the chime and ask for notifications from the same press.
import { addRefusalText, parseAlertPrice, refusalText } from './alerts.js';
import { formatPrice } from './format.js';

export const EMPTY_TEXT = 'No alerts. Double-click the chart at a price, or add one here.';

// The list's rows: coins in the wall's order, each coin's highest level first, like a price ladder.
// An alert for a coin not on the wall is left out.
export function alertRows(list, coins) {
  const order = new Map(coins.map((coin, index) => [coin.id, index]));
  return list
    .filter((alert) => order.has(alert.coin))
    .sort((a, b) => order.get(a.coin) - order.get(b.coin) || b.price - a.price)
    .map((alert) => {
      const symbol = coins[order.get(alert.coin)].symbol;
      const priceText = formatPrice(alert.price);
      return { id: alert.id, symbol, priceText, label: `Remove the ${symbol} alert at ${priceText}` };
    });
}

// The coin the add row picks: the solo coin when one is shown, else the first.
export function defaultCoin(coins, solo) {
  if (coins.some((coin) => coin.id === solo)) return solo;
  return coins[0]?.id ?? null;
}

// What Add does with the field's text: { ok: true, price } to add, or { ok: false, reason } with a
// reason for alerts.js refusalText ('parse' when the text is not a price at all).
export function readAddRequest(text, coin, alerts) {
  const price = parseAlertPrice(text);
  if (price === null) return { ok: false, reason: 'parse' };
  const reason = alerts.refusal(coin, price);
  return reason === null ? { ok: true, price } : { ok: false, reason };
}

// coins: [{ id, symbol }]; alerts: the store (list, refusal, remove, subscribe); add(coin, price)
// returns the new alert or null; soloCoin() the solo coin id or null; priceOf(id) the price on
// screen. Returns the custom item's render.
export function createAlertsSection({ coins, alerts, add, soloCoin, priceOf }) {
  return function render({ doc }) {
    function element(tag, className, text) {
      const node = doc.createElement(tag);
      node.className = className;
      if (text !== undefined) node.textContent = text;
      return node;
    }

    const root = element('div', 'alerts-section');
    const list = element('ul', 'alerts-list');
    list.setAttribute('aria-label', 'Alerts');
    const empty = element('p', 'alerts-empty', EMPTY_TEXT);

    const addRow = element('div', 'alerts-add');
    const group = element('div', 'chip-group alerts-coins');
    group.setAttribute('role', 'group');
    group.setAttribute('aria-label', 'Coin');
    const field = element('input', 'alerts-field');
    field.type = 'text';
    field.setAttribute('inputmode', 'decimal');
    field.setAttribute('autocomplete', 'off');
    field.setAttribute('spellcheck', 'false');
    field.setAttribute('aria-label', 'Alert price');
    const addButton = element('button', 'alerts-add-button', 'Add');
    addButton.type = 'button';
    // The reason a press of Add was refused, read out politely when it appears.
    const error = element('p', 'alerts-error');
    error.setAttribute('aria-live', 'polite');
    error.hidden = true;

    let picked = null;
    // The solo coin (or null) the pick was made for; a new solo coin picks again. Undefined until
    // the first refresh, which always picks.
    let pickedFor;
    const chips = new Map(
      coins.map((coin) => {
        const chip = element('button', 'chip', coin.symbol);
        chip.type = 'button';
        chip.addEventListener('click', () => {
          pick(coin.id);
          clearError();
        });
        return [coin.id, chip];
      }),
    );
    group.append(...chips.values());
    addRow.append(group, field, addButton);
    root.append(list, empty, addRow, error);

    function pick(id) {
      picked = id;
      for (const [coinId, chip] of chips) chip.setAttribute('aria-pressed', String(coinId === id));
      const price = picked === null ? undefined : priceOf(picked);
      field.placeholder = typeof price === 'number' && price > 0 ? formatPrice(price) : '';
    }

    function showError(text) {
      error.textContent = text;
      error.hidden = false;
    }

    function clearError() {
      if (error.hidden) return;
      error.hidden = true;
      error.textContent = '';
    }

    // A refused add keeps the text, so it can be fixed rather than typed again.
    function submit() {
      const request = readAddRequest(field.value, picked, alerts);
      if (!request.ok) {
        showError(refusalText(request.reason));
        return;
      }
      if (add(picked, request.price) === null) {
        showError(addRefusalText(alerts, picked, request.price));
        return;
      }
      field.value = '';
      clearError();
    }

    addButton.addEventListener('click', submit);
    field.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter') return;
      event.preventDefault();
      submit();
    });
    field.addEventListener('input', clearError);

    // One row per alert id, kept across changes: a row that stays is never moved or rebuilt, so a
    // focused remove button keeps its focus when another alert fires.
    const rows = new Map(); // id -> { item, button }
    let order = []; // ids as shown

    function makeRow(row) {
      const item = element('li', 'alerts-item');
      const button = element('button', 'alerts-remove', '×');
      button.type = 'button';
      button.setAttribute('aria-label', row.label);
      // Removing from the keyboard: focus goes on to the next row's button (or the one before, or
      // the field), not off to the page.
      button.addEventListener('click', () => {
        const hadFocus = doc.activeElement === button;
        const at = order.indexOf(row.id);
        alerts.remove(row.id);
        if (!hadFocus) return;
        const nextId = order[Math.min(at, order.length - 1)];
        (nextId === undefined ? field : rows.get(nextId).button).focus({ preventScroll: true });
      });
      item.append(element('span', 'alerts-symbol', row.symbol), element('span', 'alerts-price', row.priceText), button);
      return { item, button };
    }

    function renderList(current) {
      const shown = alertRows(current, coins);
      const ids = new Set(shown.map((row) => row.id));
      for (const [id, row] of rows) {
        if (ids.has(id)) continue;
        row.item.remove();
        rows.delete(id);
      }
      // From the end, so each new row goes in before the row that follows it. Levels never change,
      // so rows that stay are already in order.
      let before = null;
      for (let index = shown.length - 1; index >= 0; index -= 1) {
        let row = rows.get(shown[index].id);
        if (row === undefined) {
          row = makeRow(shown[index]);
          rows.set(shown[index].id, row);
          list.insertBefore(row.item, before);
        }
        before = row.item;
      }
      order = shown.map((row) => row.id);
      list.hidden = shown.length === 0;
      empty.hidden = shown.length > 0;
    }

    renderList(alerts.list());
    alerts.subscribe(renderList);

    function refresh() {
      const solo = soloCoin();
      if (solo !== pickedFor || picked === null) {
        pickedFor = solo;
        pick(defaultCoin(coins, solo));
      } else {
        pick(picked); // the placeholder follows the price
      }
    }
    refresh();

    return { element: root, refresh };
  };
}
