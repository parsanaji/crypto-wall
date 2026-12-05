// The browser tab's DOM: writes document.title through the one-a-second gate and swaps the tab
// icon for an arrow drawn on a canvas. The decisions (text, gate, direction, shape) live in tab.js.
// The document and clock are injected. clear() puts back the page name and the icon the page had,
// so turning the option off leaves the tab exactly as index.html made it.
import { TAB_TITLE, createTitleGate, tabIcon, tabIconShape, tabTitle } from './tab.js';

const ICON_PX = 64;

export function createTabView({ doc, now, setTimer, clearTimer, logger = console }) {
  const titles = createTitleGate({
    write: (text) => {
      doc.title = text;
    },
    now,
    setTimer,
    clearTimer,
    logger,
  });
  const drawnIcons = new Map(); // direction -> data URL; each arrow is drawn once
  let shownIcon = null; // the direction on the tab, or null while the page's own icon shows
  let taken = null; // { link, href, type, created } once the tab's icon link has been changed

  // A canvas can be missing or refused (a locked-down browser): then the icon stays as it is.
  function drawIcon(direction) {
    if (drawnIcons.has(direction)) return drawnIcons.get(direction);
    try {
      const canvas = doc.createElement('canvas');
      canvas.width = ICON_PX;
      canvas.height = ICON_PX;
      const context = canvas.getContext('2d');
      if (!context) return null;
      const { color, points } = tabIconShape(direction);
      context.fillStyle = color;
      context.strokeStyle = color;
      context.lineWidth = 4;
      context.lineJoin = 'round';
      context.beginPath();
      points.forEach(([x, y], index) => (index === 0 ? context.moveTo(x, y) : context.lineTo(x, y)));
      context.closePath();
      context.fill();
      context.stroke(); // the same color around the edge rounds the corners
      const url = canvas.toDataURL('image/png');
      drawnIcons.set(direction, url);
      return url;
    } catch (error) {
      logger.error('[crypto-wall] the tab icon could not be drawn:', error);
      return null;
    }
  }

  // The page's icon link, remembered the first time it changes so clear() can put it back. A page
  // without one gets one, which clear() removes again.
  function iconLink() {
    if (taken !== null) return taken.link;
    let link = doc.querySelector('link[rel="icon"]');
    const created = link === null;
    if (created) {
      link = doc.createElement('link');
      link.setAttribute('rel', 'icon');
      doc.head.append(link);
    }
    taken = { link, href: link.getAttribute('href'), type: link.getAttribute('type'), created };
    return link;
  }

  function showIcon(direction) {
    if (direction === shownIcon) return;
    shownIcon = direction;
    const url = drawIcon(direction);
    if (url === null) return;
    const link = iconLink();
    link.setAttribute('type', 'image/png');
    link.setAttribute('href', url);
  }

  function restoreIcon() {
    shownIcon = null;
    if (taken === null) return;
    const { link, href, type, created } = taken;
    taken = null;
    if (created) {
      link.remove();
      return;
    }
    if (type === null) link.removeAttribute('type');
    else link.setAttribute('type', type);
    if (href === null) link.removeAttribute('href');
    else link.setAttribute('href', href);
  }

  return {
    // quote = { symbol, priceText, change } (change as formatChange gives it, or null).
    show(quote, { now: immediate = false } = {}) {
      titles.push(tabTitle(quote), { now: immediate });
      showIcon(tabIcon(quote?.change));
    },
    clear() {
      titles.cancel();
      doc.title = TAB_TITLE;
      restoreIcon();
    },
  };
}
