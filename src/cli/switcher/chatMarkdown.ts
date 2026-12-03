// A message's text in the Tricot tab's chat, drawn: its Markdown, wrapped to
// the room it has, its web addresses and the cards it names (#12, T5) as
// links (threadsView.ts messageRows puts it under who wrote it).
//
// What an agent writes is Markdown, and the page draws it, so the chat does
// too: its markers are never on screen. Each line of the text is read on its
// own, and stays a row (or rows, where it is long) as it was written:
//
//   ## Heading        bold, the hashes dropped
//   - item  1. item   a muted bullet, or the number; the rows after the first
//                     hang under the item's text, and a nested item keeps its indent
//   > quote           a bar in the rule colour, the text muted and italic
//   ```               the fence lines (and the language) are dropped; each code
//                     row is a bar and the code as written, wrapped under its
//                     own indent, with no Markdown read in it
//   ---               a rule across the room
//   **bold** *italic* `code` [text](https://…)
//                     bold and italic, code on the shade, the text as a link
//
// Emphasis is read as Markdown reads it (CommonMark's flanking rules), so a
// word like snake_case and a sum like 2 * 3 stay as written, as does anything
// that isn't Markdown after all (a stray ** or `, an unclosed [, a link that
// is not a web address). A span that wraps keeps its look on each row, and a
// link, a web address or a card (#12) cut onto two rows is one on each, going
// to the whole of it.
//
// Where the terminal draws no colour (NO_COLOR) nothing here is coloured:
// bold, italic, dim and underline say the rest, and code keeps its backticks.
// On the shade (the person's own message, palette.ts shade) a code span is bold
// and takes no background, as it could not be told from it, and the bars take
// the muted ink, which reads there where the rule colour doesn't.
//
// It is drawn for every message of the conversation each time the chat lays
// itself out again, so it costs the length of the text: each line is read in
// one pass (the delimiters of emphasis are paired as CommonMark's reference
// does, with each kind of closer remembering how far back it looked), each
// character is measured once as it is wrapped, and a link's label and address
// are read only to a set length.
import type { NumberedPlace } from '../../core/chatStream';
import { findRefs } from '../../core/refKinds';
import { and, inkOr, shade, type Look } from './palette';
import { columns, columnsOf } from './strip';
import { asSent, BOLD, copied, DIM, webAddresses, type Copy, type FrameLink, type Part } from './tabView';

// ---- wrapping ----------------------------------------------------------------------------

// A row of a line cut to its width: the columns it is indented, and which
// characters of the line it shows (blank when `to` is not past `from`).
interface Cut {
  lead: number;
  from: number;
  to: number;
}

// A line cut into rows of at most `width` columns, at a space where there is
// one, and else inside a word; the rows after the first start `pad` columns in.
// Each character is measured once, its columns added to the row's so far, so a
// long line costs its length and not its length squared. A space inside the
// first `indent` characters, a line's own indentation, is not a place to cut.
function cutRows(text: string, width: number, pad: number, indent = pad): Cut[] {
  const out: Cut[] = [];
  const end = text.trimEnd().length;
  let lead = 0;
  let from = 0;
  for (;;) {
    let used = lead; // the pad's spaces, a column each
    let at = from; // the first character that doesn't fit
    let space = -1; // the last space that does
    while (at < end) {
      const code = text.codePointAt(at)!;
      const size = columnsOf(code);
      if (used + size > width) break;
      if (code === 32) space = at;
      used += size;
      at += code > 0xffff ? 2 : 1;
    }
    if (at === end) {
      out.push({ lead, from, to: end });
      return out;
    }
    // At the end of what fits when a space comes next; else at the last space in it past the line's indentation, or
    // inside the word, taking one character at least: after the pad, even where it doesn't fit beside it (a wide one at
    // a width of two), so the row is never the pad alone.
    const cut = text[at] === ' ' ? at : space > indent ? space : at > from ? at : from + (text.codePointAt(from)! > 0xffff ? 2 : 1);
    let to = cut;
    while (to > from && /\s/.test(text[to - 1])) to--;
    out.push({ lead, from, to });
    let next = cut;
    while (next < end && /\s/.test(text[next])) next++;
    if (next >= end) return out;
    from = next;
    lead = pad;
  }
}

// How a row of a line cut by `cutRows` carries on the one before it, for a selection to copy the line as it was
// written (Copy): after a space the cut dropped, or inside a word it broke; the first row starts the line.
const carries = (before: Cut | undefined, cut: Cut): Copy => (!before ? 'text' : cut.from > before.to ? 'wrap' : 'break');

// One line of text cut into lines of at most `width` columns, at a space where
// there is one, and else inside a word. A line's own indentation (a code
// block's) goes on to the lines it is cut into, and a list item's ("- ", "* ",
// "1. ") goes on to under its text, not under its marker.
export function wrapLine(line: string, width: number): string[] {
  return wrapRows(line, width).map(({ text }) => text);
}

// The same lines, each with how it carries on the one before.
export function wrapRows(line: string, width: number): { text: string; copy: Copy }[] {
  const hang = /^ *(?:[-*+]|\d+[.)]) +/.exec(line)?.[0] ?? /^ */.exec(line)![0];
  const pad = Math.max(0, Math.min(hang.length, Math.floor(width / 2)));
  const cuts = cutRows(line, width, pad);
  return cuts.map((cut, n) => ({ text: cut.to > cut.from ? ' '.repeat(cut.lead) + line.slice(cut.from, cut.to) : '', copy: carries(cuts[n - 1], cut) }));
}

// ---- links --------------------------------------------------------------------------------

// The kinds of card the chat has a place for (core/chatStream.ts).
type CardKind = NumberedPlace['kind'];

// Where a card a message names opens (T36): its page on the board, as an
// address after # (core/pages.ts), or none for a number the board hasn't.
export type CardLink = (kind: CardKind, number: number) => string | undefined;

// The links in a line of text: its web addresses, and the cards it names (#12, T5).
export function linksIn(text: string, card?: CardLink): FrameLink[] {
  const addresses = webAddresses(text);
  if (!card) return addresses;
  // The kinds of reference the process reads are the board's cards, which the chat has a place for.
  const refs = findRefs(text, (kind, number) => card(kind as CardKind, number) !== undefined)
    .filter((ref) => !addresses.some((a) => ref.start < a.to && ref.end > a.from))
    .map((ref): FrameLink => ({ from: ref.start, to: ref.end, url: card(ref.kind as CardKind, ref.number)! }));
  return [...addresses, ...refs].sort((a, b) => a.from - b.from);
}

// ---- a line's emphasis, code and links ---------------------------------------------------

// A piece of a line's text as it is shown, and how.
interface Run {
  text: string;
  bold?: boolean;
  italic?: boolean;
  code?: boolean;
  link?: string; // where a [text](url) goes
}

// A run of * or _ that may open or close emphasis, and how it was used.
interface Delim {
  kind: 'delim';
  ch: string;
  length: number;
  canOpen: boolean;
  canClose: boolean;
  left: number; // the characters of it not yet used
  closeStrong: number; // used to close, from its first character on
  closeEm: number;
  openStrong: number; // used to open, from its last character back
  openEm: number;
}

type Token = { kind: 'text'; text: string } | { kind: 'runs'; runs: Run[] } | Delim;

const PUNCTUATION = /[\p{P}\p{S}]/u;
const isBlank = (c: string) => c === '' || /\s/.test(c);
const isPunctuation = (c: string) => c !== '' && PUNCTUATION.test(c);

// The character before and the one at a place in a line, whole when they are
// outside the basic plane, and none at the line's ends.
function before(line: string, at: number): string {
  if (at <= 0) return '';
  const low = line.charCodeAt(at - 1);
  return low >= 0xdc00 && low <= 0xdfff && at >= 2 ? line.slice(at - 2, at) : line[at - 1];
}
function after(line: string, at: number): string {
  if (at >= line.length) return '';
  const high = line.charCodeAt(at);
  return high >= 0xd800 && high <= 0xdbff && at + 1 < line.length ? line.slice(at, at + 2) : line[at];
}

// Whether a run of * or _ at line[from, to) opens and closes emphasis, by
// CommonMark's rules: an opener is followed by something that isn't a space, a
// closer is preceded by it, and an _ inside a word does neither.
function flanking(line: string, from: number, to: number, ch: string): Pick<Delim, 'canOpen' | 'canClose'> {
  const prev = before(line, from);
  const next = after(line, to);
  const left = !isBlank(next) && (!isPunctuation(next) || isBlank(prev) || isPunctuation(prev));
  const right = !isBlank(prev) && (!isPunctuation(prev) || isBlank(next) || isPunctuation(next));
  if (ch === '*') return { canOpen: left, canClose: right };
  return { canOpen: left && (!right || isPunctuation(prev)), canClose: right && (!left || isPunctuation(next)) };
}

// Whether two web addresses are the same place, a closing / apart.
const sameAddress = (a: string, b: string) => a.replace(/\/$/, '') === b.replace(/\/$/, '');

// The most a link's label and its address are read for.
const MAX_LABEL = 500;
const MAX_ADDRESS = 2000;

// A [label](address) at line[at], and where it ends: only a web address is
// opened from a message, and a label that is itself a different address is
// left as written, so what is clicked is what is read.
function linkAt(line: string, at: number, closes: ReadonlyMap<number, number>): { end: number; label: string; url: string } | undefined {
  const close = closes.get(at);
  if (close === undefined || close === at + 1 || close - at > MAX_LABEL || line[close + 1] !== '(') return undefined;
  let p = close + 2;
  while (line[p] === ' ') p++;
  const start = p;
  if (!/^https?:\/\//i.test(line.slice(p, p + 8))) return undefined;
  // The address ends at a space or the ) that closes the ( before it. A [ or ] ends it too, and none is longer than
  // MAX_ADDRESS, so a line of attempts that fail is read once, not once for each.
  let depth = 0;
  for (; p < line.length && p - start <= MAX_ADDRESS; p++) {
    const ch = line[p];
    if (ch === ' ' || ch === '[' || ch === ']') break;
    if (ch === '(') depth++;
    else if (ch === ')') {
      if (depth === 0) break;
      depth--;
    }
  }
  const url = line.slice(start, p);
  while (line[p] === ' ') p++;
  if (line[p] === '"' || line[p] === "'") {
    // A title, which the page keeps for a tooltip and the terminal has none.
    const quote = line.indexOf(line[p], p + 1);
    if (quote < 0) return undefined;
    p = quote + 1;
    while (line[p] === ' ') p++;
  }
  if (line[p] !== ')' || !/^https?:\/\/[^/?#\s]/i.test(url)) return undefined;
  const label = line.slice(at + 1, close);
  if (label.includes('://') && webAddresses(label).some((a) => !sameAddress(a.url, url))) return undefined;
  return { end: p + 1, label, url };
}

// A line's text as it is shown: its emphasis, code spans and links read, and
// the rest as it was written. `ticks`: keep the backticks of a code span.
function readLine(line: string, links: boolean, ticks: boolean): Run[] {
  const tokens: Token[] = [];
  const delims: Delim[] = [];
  let plain = '';
  const flush = () => {
    if (plain) tokens.push({ kind: 'text', text: plain });
    plain = '';
  };

  // The places of each length of backtick run, to find the one that closes a code span: each length's list is read
  // forward only, so the whole line is read once.
  const tickRuns = new Map<number, number[]>();
  const seen = new Map<number, number>();
  if (line.includes('`')) {
    for (let i = 0; i < line.length; ) {
      if (line[i] !== '`') {
        i++;
        continue;
      }
      let j = i;
      while (line[j] === '`') j++;
      (tickRuns.get(j - i) ?? tickRuns.set(j - i, []).get(j - i)!).push(i);
      i = j;
    }
  }
  const closing = (size: number, from: number): number => {
    const places = tickRuns.get(size);
    if (!places) return -1;
    let n = seen.get(size) ?? 0;
    while (n < places.length && places[n] <= from) n++;
    seen.set(size, n);
    return n < places.length ? places[n] : -1;
  };

  // Where each [ closes, with the ]s that don't match left out.
  const closes = new Map<number, number>();
  if (links && line.includes('](')) {
    const open: number[] = [];
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '\\') i++;
      else if (ch === '[') open.push(i);
      else if (ch === ']' && open.length) closes.set(open.pop()!, i);
    }
  }

  const addresses = line.includes('://') ? webAddresses(line) : []; // each read whole, so no emphasis is read inside one
  let next = 0;
  for (let i = 0; i < line.length; ) {
    const ch = line[i];
    while (next < addresses.length && addresses[next].to <= i) next++;
    if (next < addresses.length && addresses[next].from === i) {
      plain += line.slice(i, addresses[next].to);
      i = addresses[next].to;
    } else if (ch === '\\' && i + 1 < line.length && '*_`[]'.includes(line[i + 1])) {
      plain += line[i + 1];
      i += 2;
    } else if (ch === '`') {
      let end = i;
      while (line[end] === '`') end++;
      const size = end - i;
      const at = closing(size, i);
      if (at < 0) {
        plain += line.slice(i, end);
        i = end;
        continue;
      }
      let code = line.slice(end, at);
      if (code.length > 2 && code[0] === ' ' && code.at(-1) === ' ' && code.trim()) code = code.slice(1, -1);
      flush();
      tokens.push({ kind: 'runs', runs: [{ text: ticks ? line.slice(i, at + size) : code, code: true }] });
      i = at + size;
    } else if (ch === '[' || (ch === '!' && line[i + 1] === '[')) {
      // An image is its alt text, as a link to the picture.
      const image = ch === '!';
      const found = links ? linkAt(line, image ? i + 1 : i, closes) : undefined;
      if (!found || (image && !found.label.trim())) {
        plain += ch;
        i++;
        continue;
      }
      flush();
      const inside = readLine(found.label, false, ticks).map((run): Run => ({ ...run, link: found.url }));
      tokens.push({ kind: 'runs', runs: inside });
      i = found.end;
    } else if (ch === '*' || ch === '_') {
      let end = i;
      while (line[end] === ch) end++;
      const { canOpen, canClose } = flanking(line, i, end, ch);
      if (!canOpen && !canClose) {
        plain += line.slice(i, end);
      } else {
        flush();
        const delim: Delim = { kind: 'delim', ch, length: end - i, canOpen, canClose, left: end - i, closeStrong: 0, closeEm: 0, openStrong: 0, openEm: 0 };
        tokens.push(delim);
        delims.push(delim);
      }
      i = end;
    } else {
      plain += ch;
      i++;
    }
  }
  flush();
  pairDelimiters(delims);

  // The runs: each piece of text with the emphasis open at it. A delimiter run shows what of it wasn't used, between
  // the emphasis it closed and the emphasis it opened.
  const out: Run[] = [];
  let strong = 0;
  let em = 0;
  for (const token of tokens) {
    if (token.kind === 'text') out.push({ text: token.text, bold: strong > 0, italic: em > 0 });
    else if (token.kind === 'runs') for (const run of token.runs) out.push({ ...run, bold: run.bold || strong > 0, italic: run.italic || em > 0 });
    else {
      strong -= token.closeStrong;
      em -= token.closeEm;
      const rest = token.length - 2 * (token.closeStrong + token.openStrong) - token.closeEm - token.openEm;
      if (rest > 0) out.push({ text: token.ch.repeat(rest), bold: strong > 0, italic: em > 0 });
      strong += token.openStrong;
      em += token.openEm;
    }
  }
  return out;
}

// CommonMark's pairing of the runs of * and _ that can open or close emphasis:
// each closer, in order, is matched with the nearest opener before it of the
// same character (two characters of each make strong emphasis, else one makes
// emphasis), the runs between them are left as written, and a closer that finds
// none remembers, for each kind of closer, how far back it looked, so no run is
// looked at again and again.
function pairDelimiters(delims: Delim[]): void {
  const count = delims.length;
  const prev = delims.map((_, i) => i - 1);
  const next = delims.map((_, i) => (i + 1 < count ? i + 1 : -1));
  const unlink = (i: number) => {
    if (prev[i] >= 0) next[prev[i]] = next[i];
    if (next[i] >= 0) prev[next[i]] = prev[i];
  };
  const floor = new Map<string, number>(); // where each kind of closer found no opener before
  let at = count ? 0 : -1;
  while (at >= 0) {
    const closer = delims[at];
    if (!closer.canClose || closer.left === 0) {
      at = next[at];
      continue;
    }
    const kind = `${closer.ch}${closer.canOpen ? 1 : 0}${closer.length % 3}`;
    const stop = floor.get(kind) ?? -1;
    let found = prev[at];
    while (found > stop) {
      const opener = delims[found];
      // Runs that can both open and close are matched only when their lengths don't add to a multiple of three.
      const odd = (opener.canClose || closer.canOpen) && (opener.length + closer.length) % 3 === 0 && !(opener.length % 3 === 0 && closer.length % 3 === 0);
      if (opener.ch === closer.ch && opener.canOpen && opener.left > 0 && !odd) break;
      found = prev[found];
    }
    if (found <= stop) {
      floor.set(kind, prev[at]);
      const following = next[at];
      if (!closer.canOpen) unlink(at);
      at = following;
      continue;
    }
    const opener = delims[found];
    const strong = closer.left >= 2 && opener.left >= 2;
    const use = strong ? 2 : 1;
    opener.left -= use;
    closer.left -= use;
    if (strong) {
      opener.openStrong++;
      closer.closeStrong++;
    } else {
      opener.openEm++;
      closer.closeEm++;
    }
    next[found] = at;
    prev[at] = found;
    if (opener.left === 0) unlink(found);
    if (closer.left === 0) {
      const following = next[at];
      unlink(at);
      at = following;
    }
  }
}

// ---- a line, laid out ---------------------------------------------------------------------

// What a block's text is drawn in beyond what its words say: a heading is
// bold, a quote muted and italic.
interface Base {
  bold?: boolean;
  italic?: boolean;
  ink?: string;
}

// How a message's text looks, from the palette and where it is drawn.
interface Kit {
  look: Look;
  glyph: { bar: string; bullet: string; rule: string };
  bar: string | undefined; // the bar of a quote or a code block, and a rule
  muted: string | undefined; // a bullet, a number, a quote's text
  code: string | undefined; // a code span
  ticks: boolean; // a code span keeps its backticks
  card?: CardLink;
}

const ITALIC = '3';
const FANCY = { bar: '│', bullet: '•', rule: '─' };
const PLAIN = { bar: '|', bullet: '-', rule: '-' };

function kitOf(look: Look, onShade: boolean, card?: CardLink): Kit {
  const none = look.colours === 'none';
  return {
    look,
    glyph: none ? PLAIN : FANCY,
    // The rule colour, which on the shade is too near it to read: the muted ink there.
    bar: inkOr(onShade ? 'muted' : 'rule', look, DIM),
    muted: inkOr('muted', look, DIM),
    code: onShade ? (none ? undefined : BOLD) : shade(look),
    ticks: none,
    card,
  };
}

// A line's text as it is shown, each stretch of it with its look, and its links.
interface Inline {
  shown: string;
  ends: number[]; // where each stretch of it ends
  sgrs: (string | undefined)[]; // and its look
  links: FrameLink[]; // by where in `shown`
}

function inlineOf(text: string, base: Base, kit: Kit): Inline {
  const runs: Run[] = [];
  for (const run of readLine(text, true, kit.ticks)) {
    const last = runs.at(-1);
    if (last && last.bold === run.bold && last.italic === run.italic && last.code === run.code && last.link === run.link) last.text += run.text;
    else runs.push({ ...run });
  }
  let shown = '';
  const ends: number[] = [];
  const sgrs: (string | undefined)[] = [];
  const explicit: FrameLink[] = []; // [text](url)
  const code: [number, number][] = [];
  for (const run of runs) {
    const from = shown.length;
    shown += run.text;
    const sgr = and(run.bold || base.bold ? BOLD : undefined, run.italic || base.italic ? ITALIC : undefined, run.code ? kit.code : base.ink);
    if (ends.length && sgrs.at(-1) === sgr) ends[ends.length - 1] = shown.length;
    else {
      ends.push(shown.length);
      sgrs.push(sgr);
    }
    if (run.link) explicit.push({ from, to: shown.length, url: run.link });
    if (run.code) code.push([from, shown.length]);
  }
  // The addresses and cards the text names, but not inside a [text](url), which already goes somewhere, and not a card
  // in code, which is quoted as written.
  const named: FrameLink[] = [];
  let e = 0;
  let c = 0;
  for (const link of kit.card || shown.includes('://') ? linksIn(shown, kit.card) : []) {
    while (e < explicit.length && explicit[e].to <= link.from) e++;
    while (c < code.length && code[c][1] <= link.from) c++;
    if (e < explicit.length && explicit[e].from < link.to) continue;
    // A web address is its own text; a card's link goes elsewhere.
    if (c < code.length && code[c][0] <= link.from && link.url !== shown.slice(link.from, link.to)) continue;
    named.push(link);
  }
  return { shown, ends, sgrs, links: [...explicit, ...named].sort((a, b) => a.from - b.from) };
}

// The parts of the rows of a text, one stretch after another: asked for each
// row in turn, from the first on, so none is looked for twice. Each is text a
// selection copies, the first of a row saying how it carries on the row before
// (`first`), the words being the same line wrapped.
function partsOver({ shown, ends, sgrs, links }: Inline): (from: number, to: number, first?: Copy) => Part[] {
  let s = 0;
  let l = 0;
  return (from, to, first = 'text') => {
    const parts: Part[] = [];
    for (let i = from; i < to; ) {
      while (ends[s] <= i) s++;
      while (l < links.length && links[l].to <= i) l++;
      const link = l < links.length && links[l].from <= i ? links[l] : undefined;
      let end = Math.min(to, ends[s]);
      if (link) end = Math.min(end, link.to);
      else if (l < links.length) end = Math.min(end, links[l].from);
      const text = shown.slice(i, end);
      parts.push([text, sgrs[s], link?.url, i === from ? first : 'text']);
      i = end;
    }
    return parts;
  };
}

// The rows of a block's text, wrapped to what is left of the room beside what
// starts each: `gutter` (a quote's bars) on every row, then `first` on the
// first row and `rest` on the others (a bullet, and the spaces under it).
function flow(inline: Inline, room: number, gutter: Part[], first: Part[], rest: Part[], rows: Part[][]): void {
  const width = Math.max(1, room - columns(gutter.map(([text]) => text).join('')) - columns(first.map(([text]) => text).join('')));
  const parts = partsOver(inline);
  const cuts = cutRows(inline.shown, width, 0);
  cuts.forEach((cut, n) => {
    rows.push([...gutter, ...(n ? rest : first), ...parts(cut.from, cut.to, carries(cuts[n - 1], cut))]);
  });
}

// ---- the blocks ----------------------------------------------------------------------------

// A code fence's opening line: its character, how many, and how far it is indented.
interface Fence {
  ch: string;
  length: number;
  indent: number;
}

function opensFence(line: string): Fence | undefined {
  let indent = 0;
  while (line[indent] === ' ') indent++;
  const ch = line[indent];
  if (ch !== '`' && ch !== '~') return undefined;
  let end = indent;
  while (line[end] === ch) end++;
  // A backtick fence's language has none in it, or it is a code span.
  if (end - indent < 3 || (ch === '`' && line.indexOf('`', end) >= 0)) return undefined;
  return { ch, length: end - indent, indent };
}

function closesFence(line: string, fence: Fence): boolean {
  let at = 0;
  while (line[at] === ' ') at++;
  let end = at;
  while (line[end] === fence.ch) end++;
  return end - at >= fence.length && !line.slice(end).trim();
}

// A row of code: a bar, then the code as it was written, cut under its own indent.
function codeRows(line: string, fence: Fence, room: number, kit: Kit, rows: Part[][]): void {
  let strip = 0;
  while (strip < fence.indent && line[strip] === ' ') strip++;
  const code = line.slice(strip);
  const indent = Math.max(0, Math.min(fence.indent, Math.floor(room / 4))); // where the fence stood: the block moves with it
  const before: Part[] = indent ? [[' '.repeat(indent)]] : [];
  if (!code.trim()) {
    rows.push([...before, [kit.glyph.bar, kit.bar]]);
    return;
  }
  const width = Math.max(1, room - indent - 2);
  // Each row after the first hangs two columns under the code's own indent, so it reads as the same line and not the next.
  const own = Math.min(/^ */.exec(code)![0].length, Math.floor(width / 2));
  const hang = Math.min(own + 2, Math.floor(width / 2));
  const inline: Inline = { shown: code, ends: [code.length], sgrs: [undefined], links: webAddresses(code) };
  const parts = partsOver(inline);
  // A line the block wraps is copied as the one line it is: its rows carry on one another, past the bar and the hang.
  const cuts = cutRows(code, width, hang, own);
  cuts.forEach((cut, n) => {
    const { lead, from, to } = cut;
    if (to > from) rows.push([...before, [`${kit.glyph.bar} `, kit.bar], ...(lead ? ([[' '.repeat(lead)]] as Part[]) : []), ...parts(from, to, carries(cuts[n - 1], cut))]);
    else rows.push([...before, [kit.glyph.bar, kit.bar]]);
  });
}

// A heading's text, or none where the line isn't one: one to six #s, a space,
// and the text, which may have #s of its own after it.
function headingOf(line: string): string | undefined {
  let at = 0;
  while (at < 3 && line[at] === ' ') at++;
  let end = at;
  while (line[end] === '#') end++;
  if (end === at || end - at > 6 || line[end] !== ' ') return undefined;
  let text = line.slice(end).trim();
  let close = text.length;
  while (close > 0 && text[close - 1] === '#') close--;
  if (close < text.length && (close === 0 || text[close - 1] === ' ')) text = text.slice(0, close).trimEnd();
  return text || undefined;
}

// A line of three or more of one of - * _ and spaces between them, and nothing else.
function isRule(line: string): boolean {
  let at = 0;
  while (line[at] === ' ') at++;
  const ch = line[at];
  if (at > 3 || (ch !== '-' && ch !== '*' && ch !== '_')) return false;
  let count = 0;
  for (; at < line.length; at++) {
    if (line[at] === ch) count++;
    else if (line[at] !== ' ') return false;
  }
  return count >= 3;
}

// A list item: how far it is indented, its number if it has one (a bullet has
// none), and its text.
function itemOf(line: string): { indent: number; number?: string; text: string } | undefined {
  let indent = 0;
  while (line[indent] === ' ') indent++;
  const ch = line[indent];
  let end = indent + 1;
  if (ch !== '-' && ch !== '*' && ch !== '+') {
    end = indent;
    while (end - indent < 9 && line.charCodeAt(end) >= 48 && line.charCodeAt(end) <= 57) end++;
    if (end === indent || (line[end] !== '.' && line[end] !== ')')) return undefined;
    end++;
  }
  if (line[end] !== ' ') return undefined;
  const text = line.slice(end).trim();
  if (!text) return undefined;
  return { indent, number: ch === '-' || ch === '*' || ch === '+' ? undefined : line.slice(indent, end), text };
}

// One line that isn't in a code block, as rows.
function blockRows(line: string, room: number, kit: Kit, rows: Part[][]): void {
  // A quote: its bars (as many as it is deep, to three), then the line.
  let at = 0;
  let depth = 0;
  for (;;) {
    let end = at;
    while (end < at + 3 && line[end] === ' ') end++;
    if (line[end] !== '>') break;
    at = line[end + 1] === ' ' ? end + 2 : end + 1;
    depth++;
  }
  const text = depth ? line.slice(at) : line;
  const bars = (kit.glyph.bar + ' ').repeat(Math.min(depth, 3));
  const gutter: Part[] = depth ? [[bars, kit.bar]] : [];
  const base: Base = depth ? { italic: true, ink: kit.muted } : {};
  if (!text.trim()) {
    rows.push(depth ? [[bars.trimEnd(), kit.bar]] : []);
    return;
  }
  const used = columns(bars);
  if (isRule(text)) {
    rows.push([...gutter, [kit.glyph.rule.repeat(Math.max(1, room - used)), kit.bar]]);
    return;
  }
  const heading = headingOf(text);
  if (heading) {
    flow(inlineOf(heading, { ...base, bold: true }, kit), room, gutter, [], [], rows);
    return;
  }
  const item = itemOf(text);
  if (item) {
    const marker = item.number ?? kit.glyph.bullet;
    // Nested, but never past half the room.
    const indent = Math.min(item.indent, Math.max(0, Math.floor((room - used) / 2) - marker.length - 1));
    // The bullet or number is where the item's text starts, and a nested item's indentation before it, as written.
    const first: Part[] = [...(indent ? [copied(' '.repeat(indent))] : []), copied(marker, kit.muted), [' ']];
    flow(inlineOf(item.text, base, kit), room, gutter, first, [[' '.repeat(indent + marker.length + 1)]], rows);
    return;
  }
  // Text, under the indent it was written with.
  const indent = Math.min(/^ */.exec(text)![0].length, Math.max(0, Math.floor((room - used) / 2))); // a quote's bars can be wider than the room
  const lead: Part[] = indent ? [[' '.repeat(indent)]] : [];
  flow(inlineOf(text.trim(), base, kit), room, gutter, lead, lead, rows);
}

// ---- a message's text ------------------------------------------------------------------------

// How a message's text is drawn besides its room and look.
export interface BodyOptions {
  onShade?: boolean; // it is drawn on the shade (palette.ts shade: the person's own message), so nothing in it may take that background
}

// A message's text as rows of at most `room` columns, with no indent before
// them: a row with no parts is a blank line. `look` says how much colour the
// terminal draws and on what background.
export function bodyRows(body: string, room: number, look: Look, card?: CardLink, { onShade = false }: BodyOptions = {}): Part[][] {
  const kit = kitOf(look, onShade, card);
  const rows: Part[][] = [];
  let fence: Fence | undefined;
  for (const text of body.split(/\r\n|\r|\n/)) {
    const line = asSent(text);
    if (fence) {
      if (closesFence(line, fence)) fence = undefined;
      else codeRows(line, fence, room, kit, rows);
    } else {
      fence = opensFence(line);
      if (!fence) blockRows(line, room, kit, rows);
    }
  }
  return rows;
}
