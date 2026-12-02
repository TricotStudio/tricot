// Asking about a file's lines in Files, the Files side of it: which lines a
// selection takes and where they are on screen, in the file's text
// (sourceEditor.tsx) or drawn (preview.tsx), and the small button beside the
// selection that opens the box asking about them. What the box and the
// session do is the canvas's (canvas/pairing/linesAsk.tsx), as in a code
// block's full view.
//
// The text is where the file is edited too, so selecting lines there doesn't
// open the box at once, as reading a full view does: the button comes up
// beside them, and goes as the selection does (typing over it edits, as
// ever; a caret has none), or while they are scrolled out of the text's view.
// ⌘⇧↵ does what it does (shortcut.ts). It names who a request goes to as the
// head's chip does, the session's agent once one is open. Under a draft it
// waits for the save: the agent works on the file as it is saved. In a drawn
// file, text selected asks about the lines of the file it was drawn from,
// which each block of it says (data-source-line, data-source-end); a
// diagram's words are found in its source. As the drawing is drawn again
// from a changed text, what is selected is read again.

import { useEffect, useRef, useState, type RefObject } from 'react';
import { codeLineOf } from '../../core/blocks/code/code';
import type { LineSpan, PartAt } from '../canvas';
import { Icon } from '../shared/components';
import { OnTop, usePlace, type Box } from '../shared/onTop';
import { ASK_LINES, ASK_LINES_KEYS } from './shortcut';

const boxOf = (r: DOMRect): Box => ({ left: r.left, top: r.top, right: r.right, bottom: r.bottom });
const union = (boxes: Box[]): Box | null =>
  boxes.length
    ? { left: Math.min(...boxes.map((b) => b.left)), top: Math.min(...boxes.map((b) => b.top)), right: Math.max(...boxes.map((b) => b.right)), bottom: Math.max(...boxes.map((b) => b.bottom)) }
    : null;
const seen = (r: DOMRect) => r.width > 0 || r.height > 0;
const MOST_MEASURED = 200; // lines measured one by one; a longer range goes by its first and last

// ---- in the text ------------------------------------------------------------------

// Where lines of the text are, in the window: their words and the chips on
// them, else the lines themselves (blank ones). Past the lines it colours, the
// field is plain, and its lines are reckoned from its line height.
export function sourceLinesAt(pane: Element | null, span: LineSpan): PartAt | null {
  const last = span.last ?? span.line;
  const shown = pane?.querySelector('.files-source-shown');
  if (shown) {
    const rows = shown.children;
    const wanted = last - span.line < MOST_MEASURED ? Array.from({ length: last - span.line + 1 }, (_, i) => span.line + i) : [span.line, last];
    const lines = wanted.flatMap((n) => (rows[n - 1] ? [rows[n - 1]] : []));
    const words = lines.flatMap((row) => [...row.querySelectorAll('[data-pair-reach], .pin-chip-open')].map((e) => e.getBoundingClientRect()).filter((r) => r.width > 0).map(boxOf));
    const part = union(words.length ? words : lines.map((row) => boxOf(row.getBoundingClientRect())));
    return part && { part };
  }
  const area = pane?.querySelector('textarea');
  if (!area) return null;
  const style = getComputedStyle(area);
  const height = parseFloat(style.lineHeight) || 21;
  const r = area.getBoundingClientRect();
  const top = r.top + parseFloat(style.paddingTop) - area.scrollTop;
  const left = r.left + parseFloat(style.paddingLeft);
  return { part: { left, right: Math.min(r.right, left + 480), top: top + (span.line - 1) * height, bottom: top + last * height } };
}

// Where the button goes by lines selected in the text: by the words of the last.
export function sourceButtonAt(pane: Element | null, span: LineSpan): Box | null {
  return sourceLinesAt(pane, { line: span.last ?? span.line })?.part ?? null;
}

// The text's plain field, past the lines it colours (sourceEditor.tsx): it scrolls itself.
const plainField = (pane: Element | null) => pane?.querySelector<HTMLTextAreaElement>('.files-source.is-plain textarea') ?? null;

// Room by lines of the text for the box or a thread that opens by them: the
// text fills the pane, so with no room beside them, nor a box's height above
// or under them, what scrolls the text (the pane, or the plain field) scrolls
// them up, past its end if need be, for it to open under them rather than
// over them. What it took past the end goes back once it closes.
const OPENS = { width: 380, height: 360 }; // a box or a thread, with its gap and edge
export function roomByLines(pane: HTMLElement | null, span: LineSpan): (() => void) | undefined {
  const lines = sourceLinesAt(pane, span)?.part;
  if (!pane || !lines) return;
  const scroller: HTMLElement = plainField(pane) ?? pane;
  const view = pane.getBoundingClientRect();
  const bar = parseFloat(getComputedStyle(pane).getPropertyValue('--bar-room')) || 0; // the chat bar over its foot, where it reaches it (board.css)
  const under = view.bottom - bar - lines.bottom;
  const over = lines.top - view.top;
  if (view.right - lines.right >= OPENS.width || under >= OPENS.height || over >= OPENS.height) return;
  const up = Math.min(OPENS.height - under, over - 8);
  if (up <= 0) return;
  const short = up - (scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop);
  if (short > 0) pane.style.setProperty('--files-room', `${Math.ceil(short)}px`);
  scroller.scrollTop += up;
  return () => pane.style.removeProperty('--files-room');
}

// Brings a line of the text, or of a drawn file, into view: in the plain field, reckoned from its line height.
export function revealLine(pane: Element | null, line: number): void {
  const area = plainField(pane);
  if (area) {
    const height = parseFloat(getComputedStyle(area).lineHeight) || 21;
    area.scrollTo({ top: Math.max(0, (line - 1) * height - area.clientHeight / 2), behavior: 'smooth' });
    return;
  }
  const row = pane?.querySelector('.files-source-shown')?.children[line - 1] ?? drawnAt(pane, { line })[0];
  if (!pane || !row) return;
  // Up or down only: a line whose pins run past the pane's right edge would scroll its start out of sight.
  const r = row.getBoundingClientRect();
  const view = pane.getBoundingClientRect();
  pane.scrollTo({ top: pane.scrollTop + r.top - view.top - (pane.clientHeight - r.height) / 2, behavior: 'smooth' });
}

// ---- in a drawn file ------------------------------------------------------------------

const linesOf = (element: Element) => {
  const line = Number(element.getAttribute('data-source-line'));
  return { line, last: Number(element.getAttribute('data-source-end')) || line };
};

// The drawn blocks of these lines: each that is on them and holds none that
// is (a list's item, not the list; a table's row, not the table).
function drawnAt(pane: Element | null, span: LineSpan): Element[] {
  if (!pane) return [];
  const last = span.last ?? span.line;
  const on = [...pane.querySelectorAll('[data-source-line]')].filter((e) => {
    const at = linesOf(e);
    return at.line <= last && at.last >= span.line;
  });
  return on.filter((e) => !on.some((inner) => inner !== e && e.contains(inner)));
}

// Where lines of a drawn file are, in the window: the blocks drawn from them.
export function drawnLinesAt(pane: Element | null, span: LineSpan): PartAt | null {
  const part = union(drawnAt(pane, span).map((e) => boxOf(e.getBoundingClientRect())).filter((b) => b.right > b.left));
  return part && { part };
}

// Whether a selection takes some of an element's words: more than spaces at an edge.
function takesSome(range: Range, element: Element): boolean {
  if (!range.intersectsNode(element)) return false;
  const taken = document.createRange();
  taken.selectNodeContents(element);
  if (range.compareBoundaryPoints(Range.START_TO_START, taken) > 0) taken.setStart(range.startContainer, range.startOffset);
  if (range.compareBoundaryPoints(Range.END_TO_END, taken) < 0) taken.setEnd(range.endContainer, range.endOffset);
  return taken.toString().trim() !== '';
}

// The lines of the file text selected in its drawing comes from: those of the
// blocks it takes some of, else (a diagram, whose parts name no line) the
// lines its first and last words are on in the source. None when it takes
// nothing, or nothing found.
export function drawnLines(pane: Element, range: Range, source: string): LineSpan | null {
  const taken = [...pane.querySelectorAll('[data-source-line]')].filter((e) => takesSome(range, e)).map(linesOf);
  if (taken.length) {
    const line = Math.min(...taken.map((t) => t.line));
    const last = Math.max(...taken.map((t) => t.last));
    return last > line ? { line, last } : { line };
  }
  const words = range
    .toString()
    .split('\n')
    .map((w) => w.trim())
    .filter(Boolean);
  if (!words.length) return null;
  const code = { text: source };
  const line = codeLineOf(code, words[0]);
  if (line === null) return null;
  const end = words.length > 1 ? codeLineOf(code, words[words.length - 1]) : null;
  return end !== null && end > line ? { line, last: end } : { line };
}

// The words of the drawn line a selection ends on, the whole line's and not
// only those selected, for the button to go beside them and cover none.
function lineEnding(range: Range): Box | null {
  const end = [...range.getClientRects()].filter(seen).map(boxOf).at(-1);
  if (!end) return null;
  const node = range.endContainer;
  const block = (node instanceof Element ? node : node.parentElement)?.closest('[data-source-line]');
  if (!block) return end;
  const all = document.createRange();
  all.selectNodeContents(block);
  const middle = (end.top + end.bottom) / 2;
  const line = [...all.getClientRects()].filter((r) => seen(r) && r.top <= middle && r.bottom >= middle).map(boxOf);
  return union([end, ...line]);
}

// The lines selected in a drawn file, said as the selection changes (once the
// mouse lets go of it), and none once it is gone or outside the drawing; read
// again as the drawing is drawn from a changed text, so they are the lines it
// takes there now. A double-click's word isn't asked about: it opens the text
// at its line.
export function useDrawnPick(pane: RefObject<HTMLElement | null>, on: boolean, source: string, onPick: (picked: { span: LineSpan; at: () => Box | null } | null) => void): void {
  const now = useRef({ source, onPick });
  now.current = { source, onPick };
  const reading = useRef<(() => void) | null>(null);
  useEffect(() => {
    if (!on) return;
    let pressing = false;
    let doubled = false;
    const read = () => {
      const root = pane.current;
      const selection = window.getSelection();
      if (!root || !selection || selection.isCollapsed || !selection.rangeCount || doubled) return now.current.onPick(null);
      const range = selection.getRangeAt(0).cloneRange();
      if (!root.contains(range.commonAncestorContainer)) return now.current.onPick(null);
      const span = drawnLines(root, range, now.current.source);
      if (!span) return now.current.onPick(null);
      // By the line the selection ends on, live as the drawing scrolls.
      now.current.onPick({ span, at: () => lineEnding(range) });
    };
    const down = (e: MouseEvent) => {
      if (!pane.current?.contains(e.target as Node)) return;
      pressing = true;
      doubled = e.detail > 1;
    };
    const up = () => {
      if (!pressing) return;
      pressing = false;
      read();
    };
    const changed = () => {
      if (pressing) return;
      const selection = window.getSelection();
      if (!selection || selection.isCollapsed || !pane.current?.contains(selection.anchorNode)) {
        doubled = false;
        now.current.onPick(null);
      } else read();
    };
    document.addEventListener('mousedown', down, true);
    document.addEventListener('mouseup', up);
    document.addEventListener('selectionchange', changed);
    reading.current = () => {
      if (!pressing) read();
    };
    return () => {
      reading.current = null;
      document.removeEventListener('mousedown', down, true);
      document.removeEventListener('mouseup', up);
      document.removeEventListener('selectionchange', changed);
      now.current.onPick(null);
    };
  }, [on, pane]);
  // Drawn again from another text: what is selected, if it still is, read again (after the drawing, as effects run).
  useEffect(() => {
    reading.current?.();
  }, [source]);
}

// ---- the button ------------------------------------------------------------------

// "Ask Claude" beside lines selected: it opens the box that asks about them.
// It takes no keys and no press away from the text, so the selection stays
// as it is, to copy or to type over; ⌘⇧↵ there does the same. `who` is whom a
// request goes to, as the head's chip names it; none while no agent is on the
// board. `unsaved`: what is shown is a draft, which the agent wouldn't see.
// While the words it goes by are out of the text's view (scrolled away, or
// under the chat bar floating over its foot), or gone, it isn't shown.
export function AskLinesButton(props: { from: RefObject<Element | null>; at: () => Box | null; who: string | null; unsaved: boolean; onAsk: () => void }) {
  const { from, at, who, unsaved, onAsk } = props;
  const layer = useRef<HTMLButtonElement>(null);
  const [away, setAway] = useState(false);
  const awayNow = useRef(false);
  const within = () => {
    const pane = from.current;
    const box = pane?.getBoundingClientRect();
    if (!pane || !box) return null;
    const bar = parseFloat(getComputedStyle(pane).getPropertyValue('--bar-room')) || 0; // where the chat bar reaches over it (board.css)
    return { ...boxOf(box), bottom: box.bottom - bar };
  };
  // Beside the words of the line the selection ends on, in the text or drawn; under them where they fill the line.
  const style = usePlace(true, () => {
    const box = at();
    const pane = within();
    const seen = Boolean(box && pane && box.bottom > pane.top && box.top < pane.bottom);
    if (awayNow.current === seen) setAway((awayNow.current = !seen));
    return seen ? box : null;
  }, layer, { side: 'beside', gap: 10, shift: -2 });
  const label = unsaved ? 'Save to ask' : who ? `Ask ${who}` : 'Ask an agent';
  const title = unsaved
    ? 'Save or discard your edit first (⌘S saves it): the agent works on the file as it is saved'
    : `Ask ${who ?? 'an agent'} about these lines, or leave a note on them (${ASK_LINES})`;
  return (
    <OnTop from={from}>
      <button
        ref={layer}
        type="button"
        className={`files-ask-lines${unsaved ? ' is-unsaved' : ''}`}
        style={away ? { ...style, visibility: 'hidden' } : style}
        aria-hidden={away || undefined}
        aria-disabled={unsaved || undefined}
        aria-keyshortcuts={unsaved ? undefined : ASK_LINES_KEYS}
        tabIndex={away ? -1 : undefined}
        title={title}
        onMouseDown={(e) => e.preventDefault()} // the selection, and the keys, stay where they are
        onClick={() => !unsaved && onAsk()}
      >
        <Icon name="comment" />
        <span className="files-ask-who">{label}</span>
      </button>
    </OnTop>
  );
}
