// The options panel's Holdings rows (feature pack 17), a `custom` item for options-panel.js: one
// row per coin on the wall with an amount field and what that amount is worth at the price on
// screen, then a line that says the amounts stay in this browser. The panel calls render({ doc })
// once and refresh() on every options change and each time it opens; the fields also follow the
// holdings store, so an amount changed elsewhere shows at once. amountPreview and fieldText are
// pure and tested; the DOM part only follows them. Saving goes through the store (holdings.js).
import { amountRefusalText, formatAmount, formatUsd, parseAmount } from './holdings.js';

export const NOTE_TEXT = 'Stays in this browser. Nothing is sent anywhere.';

// What an amount being typed is worth at `price`: '' for nothing, zero, a refused text or no price.
export function amountPreview(text, price) {
  const amount = parseAmount(text);
  if (amount === null || amount === 0 || typeof price !== 'number' || !Number.isFinite(price) || price <= 0) return '';
  return formatUsd(amount * price);
}

// A saved amount as its field shows it, the same way the row's line does.
export function fieldText(amount) {
  return typeof amount === 'number' && amount > 0 ? formatAmount(amount) : '';
}

let fieldCount = 0;

// coins: [{ id, symbol }] on the wall; holdings: the store; priceOf(id) the price on screen.
// Returns the custom item's render.
export function createHoldingsSection({ coins, holdings, priceOf }) {
  return function render({ doc }) {
    function element(tag, className, text) {
      const node = doc.createElement(tag);
      node.className = className;
      if (text !== undefined) node.textContent = text;
      return node;
    }

    const root = element('div', 'holdings-section');
    const list = element('ul', 'holdings-list');
    list.setAttribute('aria-label', 'Holdings');

    const rows = coins.map((coin) => {
      fieldCount += 1;
      const item = element('li', 'holdings-item');
      const field = element('input', 'holdings-field');
      field.id = `holdings-amount-${fieldCount}`;
      field.type = 'text';
      field.placeholder = '0';
      field.setAttribute('inputmode', 'decimal');
      field.setAttribute('autocomplete', 'off');
      field.setAttribute('spellcheck', 'false');
      field.setAttribute('aria-label', `${coin.symbol} amount`);
      const symbol = element('label', 'holdings-symbol', coin.symbol);
      symbol.htmlFor = field.id;
      const value = element('span', 'holdings-value');
      // Why an amount was refused, read out politely when it appears.
      const error = element('p', 'holdings-error');
      error.setAttribute('aria-live', 'polite');
      error.hidden = true;
      item.append(symbol, field, value, error);
      return { coin, item, field, value, error };
    });
    list.append(...rows.map((row) => row.item));
    root.append(list, element('p', 'holdings-note', NOTE_TEXT));

    function showValue(row) {
      row.value.textContent = amountPreview(row.field.value, priceOf(row.coin.id));
    }

    function clearError(row) {
      if (row.error.hidden) return;
      row.error.hidden = true;
      row.error.textContent = '';
      row.field.removeAttribute('aria-invalid');
    }

    // A refused amount keeps its text, so it can be fixed rather than typed again; a saved one is
    // tidied to how the row shows it.
    function commit(row) {
      const amount = parseAmount(row.field.value);
      if (amount === null) {
        row.error.textContent = amountRefusalText;
        row.error.hidden = false;
        row.field.setAttribute('aria-invalid', 'true');
        return;
      }
      clearError(row);
      holdings.set(row.coin.id, amount);
      row.field.value = fieldText(holdings.amount(row.coin.id));
      showValue(row);
    }

    for (const row of rows) {
      row.field.addEventListener('input', () => {
        clearError(row);
        showValue(row);
      });
      row.field.addEventListener('change', () => commit(row));
      row.field.addEventListener('keydown', (event) => {
        if (event.key !== 'Enter') return;
        event.preventDefault();
        commit(row);
      });
    }

    // The saved amounts into the fields, except the one being typed in, and every value.
    function sync() {
      for (const row of rows) {
        if (doc.activeElement !== row.field) {
          row.field.value = fieldText(holdings.amount(row.coin.id));
          clearError(row);
        }
        showValue(row);
      }
    }

    sync();
    holdings.subscribe(sync);

    return { element: root, refresh: sync };
  };
}
