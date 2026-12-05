// A minimal fake document for the options panel and its custom sections: elements with children,
// attributes, listeners the test fires by hand, focus, and a style that records custom properties.
// Just enough DOM for the panel, the sections' own code, the compare view and view.js (a class list,
// SVG elements made like any other, after(), a querySelector for tag names); no layout, no events
// that bubble. The document's own listeners run only through doc.dispatch(type, event).

export function fakeDoc() {
  const doc = { activeElement: null };
  function node(tag) {
    const listeners = {};
    const attributes = new Map();
    const properties = new Map();
    const classes = () => element.className.split(' ').filter((name) => name !== '');
    const setClasses = (names) => {
      element.className = [...new Set(names)].join(' ');
    };
    const element = {
      tag,
      tagName: tag.toUpperCase(),
      className: '',
      textContent: '',
      type: '',
      value: '',
      placeholder: '',
      id: '',
      htmlFor: '',
      hidden: false,
      disabled: false,
      dataset: {},
      children: [],
      parent: null,
      style: {
        setProperty: (name, value) => properties.set(name, String(value)),
        getPropertyValue: (name) => properties.get(name) ?? '',
      },
      // A class list over className, so both stay in step.
      classList: {
        add: (...names) => setClasses([...classes(), ...names]),
        remove: (...names) => setClasses(classes().filter((name) => !names.includes(name))),
        contains: (name) => classes().includes(name),
        toggle(name, force) {
          const on = force === undefined ? !classes().includes(name) : Boolean(force);
          if (on) element.classList.add(name);
          else element.classList.remove(name);
          return on;
        },
      },
      setAttribute: (name, value) => attributes.set(name, String(value)),
      getAttribute: (name) => attributes.get(name) ?? null,
      removeAttribute: (name) => attributes.delete(name),
      addEventListener(type, fn) {
        (listeners[type] ??= []).push(fn);
      },
      // Runs the listeners with a plain event; returns whether one called preventDefault.
      fire(type, event = {}) {
        let prevented = false;
        for (const fn of listeners[type] ?? []) {
          fn({
            target: element,
            preventDefault() {
              prevented = true;
            },
            ...event,
          });
        }
        return prevented;
      },
      focus() {
        if (element.disabled) return;
        const before = doc.activeElement;
        doc.activeElement = element;
        if (before !== element) element.fire('focus');
      },
      blur() {
        if (doc.activeElement === element) doc.activeElement = null;
      },
      contains(other) {
        for (let at = other; at !== null && at !== undefined; at = at.parent) if (at === element) return true;
        return false;
      },
      // The first descendant, in document order, that matches one of the comma-separated tag names,
      // each optionally with :not(:disabled). Enough for the panel's "first control" lookup.
      querySelector(selectors) {
        const wanted = String(selectors)
          .split(',')
          .map((part) => part.trim().toLowerCase())
          .map((part) => ({ tag: part.replace(':not(:disabled)', ''), enabledOnly: part.endsWith(':not(:disabled)') }));
        const matches = (child) => wanted.some(({ tag, enabledOnly }) => child.tag === tag && !(enabledOnly && child.disabled));
        const walk = (root) => {
          for (const child of root.children) {
            if (matches(child)) return child;
            const found = walk(child);
            if (found !== null) return found;
          }
          return null;
        };
        return walk(element);
      },
      append(...nodes) {
        for (const child of nodes) element.insertBefore(child, null);
      },
      replaceChildren(...nodes) {
        for (const child of [...element.children]) child.remove();
        element.append(...nodes);
      },
      insertBefore(child, ref) {
        child.remove();
        child.parent = element;
        const at = ref === null ? -1 : element.children.indexOf(ref);
        if (at === -1) element.children.push(child);
        else element.children.splice(at, 0, child);
        return child;
      },
      // Puts nodes right after this one in its parent.
      after(...nodes) {
        if (element.parent === null) return;
        const parent = element.parent;
        let ref = parent.children[parent.children.indexOf(element) + 1] ?? null;
        for (const child of [...nodes].reverse()) {
          parent.insertBefore(child, ref);
          ref = child;
        }
      },
      remove() {
        if (element.parent === null) return;
        element.parent.children = element.parent.children.filter((child) => child !== element);
        element.parent = null;
        if (doc.activeElement !== null && element.contains(doc.activeElement)) doc.activeElement = null;
      },
    };
    return element;
  }
  doc.createElement = node;
  doc.createElementNS = (namespace, tag) => node(tag);
  doc.body = node('body');
  const docListeners = {};
  doc.addEventListener = (type, fn) => {
    (docListeners[type] ??= []).push(fn);
  };
  // Runs the document's own listeners (the panel's press-outside check) with the event given.
  doc.dispatch = (type, event = {}) => {
    for (const fn of docListeners[type] ?? []) fn({ preventDefault() {}, ...event });
  };
  return doc;
}

const hasClass = (node, className) => node.className.split(' ').includes(className);

export function find(root, className) {
  if (hasClass(root, className)) return root;
  for (const child of root.children) {
    const found = find(child, className);
    if (found !== null) return found;
  }
  return null;
}

export function findAll(root, className) {
  return [...(hasClass(root, className) ? [root] : []), ...root.children.flatMap((child) => findAll(child, className))];
}

// Whether a node is shown: neither it nor a parent is hidden.
export function isShown(node) {
  for (let at = node; at !== null; at = at.parent) if (at.hidden) return false;
  return true;
}

// Lets pending promise callbacks run.
export const settle = () => new Promise((resolve) => setImmediate(resolve));
