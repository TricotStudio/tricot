// What Tricot's page and a website's frame say to each other, by postMessage.
// The frame runs Tricot's frame script (server/sites/frame.ts), which the
// site server puts first in each page it serves; the full view and the
// canvas card talk to it (web/canvas/blocks/site/). Browser-safe.
//
// Each side checks the other: Tricot's page takes a message only from its
// own frame's window, at the site server's origin, and only as data (an
// element's selector, text and place), never as anything to run; it says
// nothing to the frame but at that origin. The frame script takes a message
// only from its parent window, at Tricot's own origin.
//
// The site's own scripts run in that same window, so they can say anything
// the frame script says except what a person pointed at (`select`,
// `unselect`). That comes with the key Tricot's page gives the frame script with each
// `mode`, a new one for each page the frame shows: the script hears it before
// the site's scripts can and keeps it from them, and says it only just after
// a press or a key of the person's the browser vouches for. So a site's
// script can't open the ask prompt, nor close the thread open, as though the
// person had highlighted or ⌥-clicked something. What a press then selects
// is the page's, as all it shows is. A document at the site's origin that
// the frame script doesn't run first in (one a site's script writes, as a
// blob: page or document.open does; the site server puts it before any
// script a page it serves has, inject.ts) could take the key the next time
// it is given: it holds only until the frame shows another page.

import { sitePage } from './site';

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

// An element a person pointed at (⌥-clicked, or holding the text they
// highlighted), as the frame describes it.
export interface PickedElement {
  selector: string;
  tag: string;
  text: string;
  file?: string; // the page's file in a site's folder
  line?: number; // where the element starts in it
  rect: Rect;
}

// An element pinned on the page, for the frame to find again.
export interface PinnedElement {
  id: string;
  selector: string;
  tag: string;
  text: string;
}

export type FromFrame =
  | { tricot: 'site'; type: 'ready'; page: string; title: string; scrollY: number } // a page loaded (or a single-page app moved)
  | { tricot: 'site'; type: 'rects'; pins: Record<string, Rect | null>; chosen: Rect | null; scrollY: number } // where things are, as it scrolls
  | { tricot: 'site'; type: 'found'; page: string; found: string[]; lost: string[] } // which pinned elements it found
  // A person ⌥-clicked an element, or highlighted text (`quote`) in one, whose place is then the text's. With the key of the last `mode`.
  | { tricot: 'site'; type: 'select'; element: PickedElement; quote?: string; key: string }
  // The person let go of the text they highlighted (a press elsewhere on the page, or Escape): an empty prompt about it closes. With the key too.
  | { tricot: 'site'; type: 'unselect'; key: string }
  | { tricot: 'site'; type: 'changed'; scrollY: number }; // the site's files changed: reload it

export type ToFrame =
  | { tricot: 'site'; type: 'mode'; point: boolean; key: string } // people may point at parts: highlight text, ⌥-click an element; said with this key
  | { tricot: 'site'; type: 'alt'; held: boolean } // ⌥ (Alt) is held, or let go, while Tricot's page has the keys
  | { tricot: 'site'; type: 'pins'; pins: PinnedElement[] }
  | { tricot: 'site'; type: 'choose'; selector: string | null } // keep this element marked as the one being asked about, or none
  | { tricot: 'site'; type: 'scrollTo'; y: number }
  // Bring a pinned element into view, and outline it a moment when it was shown from elsewhere, in `color` (the page's --pin).
  | { tricot: 'site'; type: 'reveal'; id: string; mark?: true; color?: string }
  | { tricot: 'site'; type: 'watch' }; // say when the site's files change

const isRect = (value: unknown): value is Rect => {
  const r = value as Rect;
  return Boolean(r) && [r.x, r.y, r.w, r.h].every((n) => typeof n === 'number' && Number.isFinite(n));
};
const isText = (value: unknown, max = 2000) => typeof value === 'string' && value.length <= max;
// A page's path, as the block keeps one: nothing else is taken as one.
const isPage = (value: unknown): value is string => typeof value === 'string' && sitePage(value) === value;
const isList = (value: unknown) => Array.isArray(value) && value.length <= 500 && value.every((id) => isText(id, 40));

// A message from a site's frame, if it is one: sent by `frame` (the iframe's
// window), at the site server's origin, and shaped as the frame script sends
// it, what a person pointed at only with `key`, the one the frame was last
// given (none: never). Anything else is ignored.
export function fromFrame(event: { source: unknown; origin: string; data: unknown }, frame: unknown, siteOrigin: string, key?: string): FromFrame | null {
  if (!frame || event.source !== frame || event.origin !== siteOrigin) return null;
  const data = event.data as Record<string, unknown> | null;
  if (!data || typeof data !== 'object' || data.tricot !== 'site') return null;
  if ((data.type === 'select' || data.type === 'unselect') && (!key || data.key !== key)) return null;
  switch (data.type) {
    case 'ready':
      return isPage(data.page) && isText(data.title, 400) && typeof data.scrollY === 'number' ? (data as FromFrame) : null;
    case 'rects': {
      const pins = data.pins as Record<string, unknown> | null;
      const ok = pins && typeof pins === 'object' && Object.values(pins).every((r) => r === null || isRect(r));
      return ok && (data.chosen === null || isRect(data.chosen)) && typeof data.scrollY === 'number' ? (data as FromFrame) : null;
    }
    case 'found':
      return isPage(data.page) && isList(data.found) && isList(data.lost) ? (data as FromFrame) : null;
    case 'select': {
      const el = data.element as Record<string, unknown> | null;
      const ok = el && isText(el.selector, 500) && isText(el.tag, 40) && isText(el.text) && isRect(el.rect);
      const extra = el && (el.file === undefined || isText(el.file, 400)) && (el.line === undefined || Number.isInteger(el.line));
      const quote = data.quote === undefined || (isText(data.quote) && (data.quote as string).trim() !== '');
      return ok && extra && quote ? (data as FromFrame) : null;
    }
    case 'unselect':
      return { tricot: 'site', type: 'unselect', key: key! };
    case 'changed':
      return typeof data.scrollY === 'number' ? (data as FromFrame) : null;
    default:
      return null;
  }
}
