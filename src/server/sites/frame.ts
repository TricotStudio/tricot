// Tricot's frame script: what the site server puts first in each page of a
// website it serves (inject.ts), to run inside the frame the board shows it
// in. It does nothing until Tricot's page asks: only messages from its parent
// window, at Tricot's own origin, are taken (acceptsMessage), and the page's
// own scripts never hear them. Asked, it
//   - lets people point at a part of the page while they browse it: text
//     they highlight is said with the element that holds it, and while ⌥
//     (Alt) is held the element under the pointer is outlined, and a click
//     picks it (a heading, a paragraph, a link…) instead of following it. An
//     element is described to the page as a selector, its tag, its text, and
//     on a page from a folder, the file and line it starts on;
//   - finds the elements pinned on the page again (findElement) and says
//     where they are as the page scrolls, and which it couldn't find;
//   - says when the site's files change, so the page reloads it.
// Whatever else people do is the site's own: a plain click follows a link,
// and one to another site opens in a tab of its own. It always says which
// page is shown.
//
// The site's own scripts run in this window after it, and can say what it
// says, but not what a person pointed at: it says that with the key Tricot's
// page gave it with 'mode' (core/blocks/site/messages.ts), which they never
// see, and only just after a press or a key the browser says was the
// person's (isTrusted).
// So it takes what it needs of the browser before they run (a message's
// getters, the parent window, the clock), as they may change any of it
// later: a getter of theirs run on Tricot's message would read the key.
//
// The script is these functions as written (Function.toString), so each
// reads only its arguments, the browser's globals and the functions before
// it, and is written in JavaScript a browser runs as it is.

import type { PinnedElement } from '../../core/blocks/site/messages';

// What finding an element needs of a page: a stand-in in the tests.
interface Findable {
  tagName: string;
  textContent: string | null;
  innerText?: string;
  getAttribute(name: string): string | null;
}
interface Searchable {
  querySelector(selector: string): Findable | null;
  getElementsByTagName(tag: string): ArrayLike<Findable>;
}

// An element's text as it reads, on one line: a picture's alt text, a field's placeholder.
export function shownText(el: Findable): string {
  const tag = el.tagName.toLowerCase();
  const own = tag === 'img' || tag === 'area' ? el.getAttribute('alt') : tag === 'input' || tag === 'textarea' ? el.getAttribute('placeholder') || el.getAttribute('aria-label') : null;
  const text = own ?? (typeof el.innerText === 'string' ? el.innerText : el.textContent) ?? '';
  return String(text).replace(/\s+/g, ' ').trim();
}

// Whether an element reads as the text a pin kept (which is clipped, with … at its end).
export function readsAs(el: Findable, kept: string): boolean {
  const want = kept.replace(/\s+/g, ' ').trim();
  const text = shownText(el);
  if (!want) return false;
  if (want.endsWith('…')) return text.startsWith(want.slice(0, -1));
  return text === want;
}

// A pinned element on the page now: the one its selector finds, if it is
// still that kind of element and still reads as it did; else one of its kind
// that reads as it did (it moved); else, the selector's, changed in place;
// else none (the pin is lost).
export function findElement(doc: Searchable, pinned: Pick<PinnedElement, 'selector' | 'tag' | 'text'>): Findable | null {
  let bySelector: Findable | null = null;
  try {
    bySelector = doc.querySelector(pinned.selector);
  } catch {
    bySelector = null;
  }
  if (bySelector && bySelector.tagName.toLowerCase() !== pinned.tag) bySelector = null;
  if (bySelector && (!pinned.text || readsAs(bySelector, pinned.text))) return bySelector;
  if (pinned.text) {
    const all = doc.getElementsByTagName(pinned.tag);
    for (let i = 0; i < all.length; i++) if (readsAs(all[i], pinned.text)) return all[i];
  }
  return bySelector;
}

// Whether the frame takes a message: from its parent window, at one of Tricot's origins, and Tricot's.
export function acceptsMessage(event: { source: unknown; origin: string; data: unknown }, parentWindow: unknown, origins: readonly string[]): boolean {
  const data = event.data as { tricot?: unknown } | null;
  return event.source === parentWindow && origins.includes(event.origin) && Boolean(data) && typeof data === 'object' && data!.tricot === 'site';
}

// A selector that finds the element: its id when the page has one such (and
// it is a plain one: letters, digits, _ and -, starting with a letter), or a
// short path to it from the nearest ancestor that has one, or from body. It
// is all core/blocks/site/site.ts isSelector takes.
function selectorFor(el: Element): string {
  const parts: string[] = [];
  for (let node: Element | null = el; node && node !== document.documentElement; node = node.parentElement) {
    if (node.id && /^[A-Za-z][\w-]{0,99}$/.test(node.id) && document.querySelectorAll(`#${node.id}`).length === 1) {
      parts.unshift(`#${node.id}`);
      return parts.join(' > ');
    }
    if (node === document.body) {
      parts.unshift('body');
      return parts.join(' > ');
    }
    const tag = node.tagName.toLowerCase();
    const parent: Element | null = node.parentElement;
    const kin = parent ? Array.from(parent.children).filter((c) => c.tagName === node!.tagName) : [node];
    parts.unshift(kin.length > 1 ? `${tag}:nth-of-type(${kin.indexOf(node) + 1})` : tag);
  }
  return parts.join(' > ');
}

// The element a click means: the nearest one a person would name (a heading,
// not the span in it; a link; a picture, not a path in it), or the one clicked.
function pickable(target: Element | null): Element | null {
  const named = ['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'p', 'a', 'button', 'img', 'picture', 'video', 'li', 'blockquote', 'figcaption', 'label', 'input', 'textarea', 'select', 'td', 'th', 'pre', 'dt', 'dd', 'summary', 'figure'];
  if (!target || target === document.body || target === document.documentElement) return null;
  const svg = target.closest('svg');
  if (svg) return svg.closest('a, button') ?? svg;
  for (let node: Element | null = target; node && node !== document.body; node = node.parentElement) {
    if (named.includes(node.tagName.toLowerCase())) return node;
  }
  return target;
}

// The script's own part, run once in the frame.
function tricotFrame(config: { origins: string[] }): void {
  if (window.parent === window) return; // opened in a tab of its own: nothing to do
  const origins = config.origins;
  // Taken before the site's scripts run, which may replace them.
  const parentWindow = window.parent;
  const apply = Reflect.apply;
  const clock = Date.now;
  const later = setTimeout;
  const getter = (proto: object, name: string) => Object.getOwnPropertyDescriptor(proto, name)!.get!;
  const messageData = getter(MessageEvent.prototype, 'data');
  const messageSource = getter(MessageEvent.prototype, 'source');
  const messageOrigin = getter(MessageEvent.prototype, 'origin');
  const stopNow = Event.prototype.stopImmediatePropagation;
  const script = document.currentScript as HTMLScriptElement | null;
  const file = script?.dataset.tricotFile || '';
  const page = () => location.pathname + location.search; // the site is at its origin's root

  // Told to Tricot's page at its own origin: the one the browser says framed
  // this page, if it is Tricot's, or each of Tricot's (all but one are dropped).
  const framedBy = location.ancestorOrigins?.[0];
  const to = framedBy && origins.includes(framedBy) ? [framedBy] : origins;
  const send = (message: Record<string, unknown>) => {
    for (let i = 0; i < to.length; i++) parentWindow.postMessage({ ...message, tricot: 'site' }, to[i]);
  };
  const boxOf = (r: DOMRect) => ({ x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) });
  const rectOf = (el: Element) => boxOf(el.getBoundingClientRect());

  let pointing = false; // people may point at parts: highlight text, ⌥-click an element
  let key = ''; // said with what they point at, so Tricot's page knows it is this script's
  // What they point at is said only so soon after a press or a key of theirs.
  const GESTURE_MS = 1000;
  let gestureAt = -Infinity;
  const gestured = () => clock() - gestureAt <= GESTURE_MS;
  let alt = false; // ⌥ (Alt) is held, while pointing
  let changes: EventSource | null = null;
  let pinned: PinnedElement[] = [];
  let found = new Map<string, Element>();
  let chosen: Element | null = null; // the element being asked about…
  let quoted: Range | null = null; // …or the text highlighted, which shows as the page's own selection
  let hovered: Element | null = null; // the element a click would pick, under the pointer

  // Outlines, drawn over the page: the element under the pointer, and the one being asked about.
  const outline = (color: string, fill: string, dashed: boolean) => {
    const box = document.createElement('div');
    box.setAttribute('data-tricot', '');
    box.style.cssText = `position:fixed;pointer-events:none;z-index:2147483647;display:none;box-sizing:border-box;border-radius:3px;border:2px ${dashed ? 'dashed' : 'solid'} ${color};background:${fill};transition:all .08s ease-out`;
    document.documentElement.appendChild(box);
    return box;
  };
  let hoverBox: HTMLDivElement | null = null;
  let chosenBox: HTMLDivElement | null = null;
  // A pinned element shown from elsewhere (a Needs you item, a notification),
  // outlined in the pins' colour for a moment, as Tricot's page marks where a
  // click lands (web/shared/landed.ts: LANDED_MS), then faded. The colour is
  // the one Tricot's page gives, its theme's; one the browser can't read
  // leaves the light theme's blue.
  const tint = (box: HTMLDivElement, color: unknown) => {
    Object.assign(box.style, { borderColor: '#3b6fd6', background: 'rgba(59,111,214,.12)' });
    if (typeof color !== 'string' || !color) return;
    box.style.borderColor = color;
    box.style.background = `color-mix(in srgb, ${color} 12%, transparent)`;
  };
  let landedBox: HTMLDivElement | null = null;
  let landed: Element | null = null;
  let landedTimer: ReturnType<typeof setTimeout> | undefined;
  const place = (box: HTMLDivElement | null, el: Element | null) => {
    if (!box) return;
    if (!el || !el.isConnected) {
      box.style.display = 'none';
      return;
    }
    const r = el.getBoundingClientRect();
    Object.assign(box.style, { display: 'block', left: `${r.left - 3}px`, top: `${r.top - 3}px`, width: `${r.width + 6}px`, height: `${r.height + 6}px` });
  };

  // Where what is being asked about is: the element, or the text highlighted (none once the page drops it).
  const chosenRect = () => {
    if (chosen) return chosen.isConnected ? rectOf(chosen) : null;
    const r = quoted?.getBoundingClientRect();
    return r && (r.width || r.height) ? boxOf(r) : null;
  };
  let queued = false;
  const report = () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      place(hoverBox, alt ? hovered : null);
      place(chosenBox, chosen);
      place(landedBox, landed);
      if (!pinned.length && !chosen && !quoted) return;
      const pins: Record<string, unknown> = {};
      for (const p of pinned) {
        const el = found.get(p.id);
        pins[p.id] = el && el.isConnected ? rectOf(el) : null;
      }
      send({ type: 'rects', pins, chosen: chosenRect(), scrollY: Math.round(window.scrollY) });
    });
  };

  const findAll = () => {
    found = new Map();
    for (const p of pinned) {
      const el = findElement(document as unknown as Searchable, p) as Element | null;
      if (el) found.set(p.id, el);
    }
    send({ type: 'found', page: page(), found: pinned.filter((p) => found.has(p.id)).map((p) => p.id), lost: pinned.filter((p) => !found.has(p.id)).map((p) => p.id) });
    report();
  };
  // A page that draws itself after it loads: what it draws may be what was pinned.
  let refind: ReturnType<typeof setTimeout> | undefined;
  new MutationObserver((records) => {
    if (!pinned.length || records.every((r) => (r.target as Element).hasAttribute?.('data-tricot'))) return;
    clearTimeout(refind);
    refind = setTimeout(findAll, 400);
  }).observe(document.documentElement, { childList: true, subtree: true, characterData: true });

  const describe = (el: Element) => {
    const at = el.closest(`[data-tricot-line]`);
    const line = Number(at?.getAttribute('data-tricot-line'));
    return {
      selector: selectorFor(el),
      tag: el.tagName.toLowerCase(),
      text: shownText(el as unknown as Findable).slice(0, 400),
      ...(file ? { file } : {}),
      ...(file && line > 0 ? { line } : {}),
      rect: rectOf(el),
    };
  };

  const ours = (target: EventTarget | null) => target instanceof Element && target.hasAttribute('data-tricot');
  // A field the page's own words are typed in: what is selected or held there is typing.
  const editable = (el: Element | null) => Boolean(el && (el.closest('input, textarea, select') || (el as HTMLElement).isContentEditable));

  // ⌥ (Alt) held outlines the element under the pointer, which a click then
  // picks. Known from the keys while the frame has them, from Tricot's page
  // while it has them ('alt'), and from the pointer as it moves; let go of
  // as the frame loses the focus. ⌥ typed into a field is typing.
  const holdAlt = (held: boolean) => {
    const now = pointing && held;
    if (now === alt) return;
    alt = now;
    document.documentElement.style.cursor = alt ? 'crosshair' : '';
    report();
  };
  // The person's own: an event the page's scripts made is the page's.
  const altClick = (e: MouseEvent) => e.isTrusted && pointing && e.altKey && !e.ctrlKey && !e.metaKey;
  window.addEventListener(
    'keydown',
    (e) => {
      if (e.key === 'Alt' && !e.ctrlKey && !e.metaKey && !editable(document.activeElement)) holdAlt(true);
    },
    true,
  );
  window.addEventListener(
    'keyup',
    (e) => {
      if (e.key === 'Alt') holdAlt(false);
    },
    true,
  );
  window.addEventListener('blur', () => holdAlt(false));
  document.addEventListener(
    'mouseover',
    (e) => {
      if (!pointing || ours(e.target)) return;
      hovered = pickable(e.target as Element);
      holdAlt(altClick(e));
      if (alt) report();
    },
    true,
  );
  document.addEventListener('mousemove', (e) => pointing && holdAlt(altClick(e)), { capture: true, passive: true });
  document.addEventListener(
    'mouseleave',
    () => {
      hovered = null;
      if (alt) report();
    },
    true,
  );
  // An ⌥-click picks, before the page's own listeners hear it: nothing on the
  // page follows it, and the browser neither selects, focuses, nor downloads
  // a link (⌥-click's own meaning in some browsers).
  for (const type of ['pointerdown', 'pointerup']) {
    window.addEventListener(type, (e) => altClick(e as MouseEvent) && e.stopImmediatePropagation(), true);
  }
  for (const type of ['mousedown', 'mouseup', 'dblclick', 'auxclick']) {
    window.addEventListener(
      type,
      (e) => {
        if (!altClick(e as MouseEvent)) return;
        e.preventDefault();
        e.stopImmediatePropagation();
      },
      true,
    );
  }
  window.addEventListener(
    'click',
    (e) => {
      if (!altClick(e)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      const el = pickable(e.target as Element);
      if (!el || ours(el)) return;
      chosen = el;
      quoted = null;
      send({ type: 'select', element: describe(el), key });
      report();
    },
    true,
  );

  // Text highlighted, with the pointer or with Shift and the keys, once it
  // settles: said with the element that holds it, at the text's own place.
  // The page keeps its selection, and the keys, so ⌘C copies it. Text in a
  // field is typing, and a press or a key that leaves the selection as it was
  // says nothing. One that lets go of the text being asked about (a press
  // elsewhere, or Escape) says so: Tricot's page closes the prompt about it if
  // nothing is typed there, and else keeps it, by the text's place. Only a
  // press or a key of the person's, just now, says either.
  const selectionNow = (): unknown[] => {
    const s = document.getSelection();
    return s && s.rangeCount ? [s.anchorNode, s.anchorOffset, s.focusNode, s.focusOffset] : [];
  };
  const settle = (was: unknown[]) => {
    if (!pointing || !gestured()) return;
    const selected = selectionNow();
    if (selected.length === was.length && selected.every((v, i) => v === was[i])) return;
    const s = document.getSelection();
    if (!s || !s.rangeCount || s.isCollapsed) {
      if (quoted) send({ type: 'unselect', key });
      return;
    }
    if (editable(document.activeElement)) return;
    const text = s.toString().trim();
    const range = s.getRangeAt(0);
    const elementOf = (node: Node) => (node instanceof Element ? node : node.parentElement);
    const inside = elementOf(range.commonAncestorContainer);
    if (!text || !inside || editable(inside) || ours(inside)) return;
    // The element a person would name that holds it all, else the one it starts in.
    const start = elementOf(range.startContainer);
    const holder = pickable(inside) ?? (start && pickable(start));
    if (!holder) return;
    chosen = null;
    quoted = range.cloneRange();
    send({ type: 'select', element: { ...describe(holder), rect: boxOf(range.getBoundingClientRect()) }, quote: text.slice(0, 2000), key });
    report();
  };
  let pressedOn: unknown[] = [];
  window.addEventListener(
    'pointerdown',
    (e) => {
      if (e.isTrusted && e.isPrimary && e.button === 0) pressedOn = selectionNow();
    },
    true,
  );
  window.addEventListener(
    'pointerup',
    (e) => {
      if (!e.isTrusted || !e.isPrimary || e.button !== 0) return;
      gestureAt = clock();
      const was = pressedOn;
      later(() => settle(was), 0); // the selection a press makes is the page's once it is over
    },
    true,
  );
  let keyedFrom: unknown[] = [];
  window.addEventListener(
    'keydown',
    (e) => {
      if (!e.isTrusted) return;
      if (e.key === 'Shift' && !e.repeat) keyedFrom = selectionNow();
      else if (e.key === 'Escape' && quoted) send({ type: 'unselect', key });
    },
    true,
  );
  window.addEventListener(
    'keyup',
    (e) => {
      if (!e.isTrusted || e.key !== 'Shift') return;
      gestureAt = clock();
      settle(keyedFrom);
    },
    true,
  );

  document.addEventListener(
    'click',
    (e) => {
      // Browsing: a link to another site opens in a tab of its own, as the frame can't show it.
      const link = (e.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null;
      if (!link || e.defaultPrevented) return;
      let to: URL;
      try {
        to = new URL(link.href, location.href);
      } catch {
        return;
      }
      if ((to.protocol === 'http:' || to.protocol === 'https:') && to.origin !== location.origin) {
        e.preventDefault();
        window.open(to.href, '_blank', 'noopener');
      }
    },
    true,
  );
  window.addEventListener('scroll', report, { capture: true, passive: true });
  window.addEventListener('resize', report);

  // What Tricot's page says is this script's alone: heard before any listener
  // of the page's (the first on capture), read with the browser's own
  // getters, and kept from the page's listeners.
  const heard = (e: MessageEvent) => {
    if (!e.isTrusted) return; // made by the page's scripts, whatever it says it is
    let message: { source: unknown; origin: string; data: unknown };
    try {
      message = { source: apply(messageSource, e, []), origin: apply(messageOrigin, e, []), data: apply(messageData, e, []) };
    } catch {
      return; // not a message
    }
    if (!acceptsMessage(message, parentWindow, origins)) return;
    apply(stopNow, e, []);
    // 'mode', which carries the key, comes with every field read of it here:
    // one it lacked would be looked up on Object.prototype, which the page's
    // scripts may have given a getter that reads the message.
    const m = message.data as { type: string; point?: boolean; key?: string; held?: boolean; pins?: PinnedElement[]; selector?: string | null; y?: number; id?: string; mark?: boolean; color?: string };
    if (m.type === 'mode') {
      pointing = Boolean(m.point);
      if (typeof m.key === 'string') key = m.key;
      hoverBox ??= outline('rgba(31,35,40,.75)', 'rgba(31,35,40,.04)', true);
      chosenBox ??= outline('#d97706', 'rgba(217,119,6,.12)', false);
      if (!pointing) {
        holdAlt(false);
        hovered = null;
      }
      report();
    } else if (m.type === 'alt') {
      holdAlt(Boolean(m.held));
    } else if (m.type === 'pins' && Array.isArray(m.pins)) {
      pinned = m.pins.slice(0, 500);
      findAll();
    } else if (m.type === 'choose') {
      chosen = null;
      quoted = null;
      if (m.selector) {
        try {
          chosen = document.querySelector(m.selector);
        } catch {
          chosen = null;
        }
      }
      chosenBox ??= outline('#d97706', 'rgba(217,119,6,.12)', false);
      report();
    } else if (m.type === 'scrollTo' && typeof m.y === 'number') {
      window.scrollTo(0, m.y);
      report();
    } else if (m.type === 'reveal' && m.id) {
      const el = found.get(m.id);
      el?.scrollIntoView({ block: 'center' });
      if (el && m.mark) {
        // Held, then faded, over the length of the page's own mark.
        const box = (landedBox ??= outline('#3b6fd6', 'rgba(59,111,214,.12)', false));
        tint(box, m.color);
        landed = el;
        Object.assign(box.style, { opacity: '1', transition: 'none' });
        clearTimeout(landedTimer);
        landedTimer = setTimeout(() => {
          Object.assign(box.style, { opacity: '0', transition: 'opacity 1.9s ease-out' });
          landedTimer = setTimeout(() => {
            landed = null;
            report();
          }, 1900);
        }, 1300);
      }
      report();
    } else if (m.type === 'watch' && !changes) {
      // One stream a page: asked again, it is already listening.
      changes = new EventSource('/__tricot/changes');
      changes.addEventListener('change', () => send({ type: 'changed', scrollY: Math.round(window.scrollY) }));
    }
  };
  window.addEventListener('message', heard, true);

  // Which page is shown: once it is read, once it has loaded (its title may
  // come late), and as a single-page app moves.
  let said = '';
  const ready = () => {
    const now = `${page()}\n${document.title}`;
    if (now === said) return;
    said = now;
    send({ type: 'ready', page: page(), title: document.title, scrollY: Math.round(window.scrollY) });
  };
  for (const name of ['pushState', 'replaceState'] as const) {
    const was = history[name];
    history[name] = function (this: History, ...args: Parameters<History['pushState']>) {
      const result = was.apply(this, args);
      setTimeout(ready, 0);
      return result;
    };
  }
  window.addEventListener('popstate', () => setTimeout(ready, 0));
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', ready);
  else ready();
  window.addEventListener('load', ready);
}

// The script, as served, for a Tricot whose page is at these origins.
export function frameScript(origins: readonly string[]): string {
  const parts = [shownText, readsAs, findElement, acceptsMessage, selectorFor, pickable].map((fn) => fn.toString());
  // A build that keeps function names wraps them in __name(), which this script has no need of.
  return `(function () {\nvar __name = function (fn) { return fn; };\n${parts.join('\n')}\n(${tricotFrame.toString()})(${JSON.stringify({ origins })});\n})();\n`;
}
