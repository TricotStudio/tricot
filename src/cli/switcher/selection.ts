// Select and copy, as a model with no I/O: what a drag, a double click or a
// triple click picks in a tab, which columns of each row that is, the text it
// copies, and how the rows are drawn with it highlighted (host.ts holds the
// state and does the drawing and copying).
//
// A point is a column (from 0) on a line. For an agent's tab a line is a line
// of the emulator's buffer, counted from the oldest kept, so a selection stays
// on its text as the screen scrolls; for the Tricot tab it is a row of the
// frame. A range runs from one point to another, both included; its end
// column may be Infinity, the end of the line's text. What a gesture picks is
// a unit, a cell, a word or a line, and a drag takes in every unit from the
// press's to the pointer's (`extend`), so a drag begun with a double click
// grows by words.
//
// A tab is read as rows (`Row`): its cells by column ('' is the second column
// of a wide character, so a selection never splits one), where its text ends,
// whether it carries on the row before as one line of text (an agent's
// soft-wrapped rows, or the Tricot tab's rows wrapped from one message) and
// the columns that may be selected at all (the Tricot tab's `CopySpan`s: no
// gutter, bar, glyph or padding). A word is a run of characters that aren't
// blanks, brackets or quotes, so a path is one unit; a web address is one
// whole, brackets in it and all, and the punctuation of a sentence that ends
// on a word is not part of it. A word broken by a wrap is one, and so is a
// line wrapped over many rows.
//
// The highlight covers exactly what is copied. `markRow` draws it on a row of
// the Tricot tab as written (SGR segments split at its edges, each cell's own
// reverse video flipped: it shows with any colours, and with none); the agent
// rows are drawn with it by screen.ts, from `onRow`.
import { columnsOf } from './strip';
import { webAddresses, type CopySpan } from './tabView';

export interface Point {
  column: number;
  line: number;
}

// From one point to another, in order, both included.
export interface Range {
  from: Point;
  to: Point;
}

// Columns, from 0, `to` not included.
export interface Span {
  from: number;
  to: number;
}

export interface Row {
  cells: string[]; // by column: its character ('' with its combining marks), ' ' blank, '' the second column of a wide character
  end: number; // where its text ends: after the last cell that isn't blank, or the whole row where another carries on from it
  wraps?: boolean; // carries on the row before, as one line of text
  gap?: '' | ' '; // what a wrap left of the line between them: nothing (the cells hold their own spaces) or a space the wrap took
  spans?: Span[]; // the only columns that can be selected, in order; none: all of them
}

export type Rows = (line: number) => Row | undefined;
export type Grain = 'char' | 'word' | 'line';

const earlier = (a: Point, b: Point): boolean => a.line < b.line || (a.line === b.line && a.column <= b.column);
export const samePoint = (a: Point, b: Point): boolean => a.line === b.line && a.column === b.column;

// What two units take in together: from the first start to the last end.
export const extend = (a: Range, b: Range): Range => ({ from: earlier(a.from, b.from) ? a.from : b.from, to: earlier(a.to, b.to) ? b.to : a.to });

// A row of text as cells, by column: each character in the column it starts
// at, a wide one followed by ''; a combining mark or other zero-width
// character stays with the character before it.
export function cellsOfText(text: string): string[] {
  const cells: string[] = [];
  for (const ch of text) {
    const width = columnsOf(ch.codePointAt(0)!);
    if (width === 0) {
      let at = cells.length - 1;
      while (at > 0 && cells[at] === '') at--;
      if (at >= 0) cells[at] += ch;
      continue;
    }
    cells.push(ch);
    for (let k = 1; k < width; k++) cells.push('');
  }
  return cells;
}

const isBlank = (cell: string): boolean => cell !== '' && cell.trim() === '';

// Where the text of cells ends: after the last that isn't blank.
export function textEnd(cells: string[]): number {
  let end = cells.length;
  while (end > 0 && isBlank(cells[end - 1])) end--;
  return end;
}

// The Tricot tab's rows, as its frame gives them (`plain`, and `copy` where it
// says what to copy), for a selection that began in `pane`: a row with spans
// of other panes alone has nothing to select, and one with none listed is
// whole. A row's first span says how it carries on the row before.
export function tabRows(plain: string[], copy: CopySpan[][] | undefined, pane: number): Rows {
  const made = new Map<number, Row | undefined>();
  const build = (line: number): Row | undefined => {
    const text = plain[line];
    if (text === undefined) return undefined;
    const cells = cellsOfText(text);
    const listed = copy?.[line];
    const mine = listed?.filter((s) => (s.pane ?? 0) === pane).sort((a, b) => a.from - b.from);
    const end = textEnd(cells);
    const join = mine?.[0]?.join;
    return { cells, end, ...(mine && { spans: mine.map((s) => ({ from: s.from, to: s.to })) }), ...(join !== undefined && { wraps: true, gap: join }) };
  };
  return (line) => {
    if (!made.has(line)) made.set(line, build(line));
    return made.get(line);
  };
}

// The pane a press at a cell of the Tricot tab is in: the pane of the span it
// is on or, off the text, the pane whose columns lie nearest it (0, the main
// column, without spans).
export function paneAt(copy: CopySpan[][] | undefined, column: number, line: number): number {
  if (!copy) return 0;
  const on = copy[line]?.find((s) => column >= s.from && column < s.to);
  if (on) return on.pane ?? 0;
  let best = 0;
  let nearest = Infinity;
  for (const spans of copy)
    for (const s of spans ?? []) {
      const away = column < s.from ? s.from - column : column >= s.to ? column - s.to + 1 : 0;
      if (away < nearest) {
        nearest = away;
        best = s.pane ?? 0;
      }
    }
  return best;
}

const selectable = (row: Row, column: number): boolean => column >= 0 && column < row.end && (!row.spans || row.spans.some((s) => column >= s.from && column < s.to));

// The first and last character of a row that can be selected, or none.
function edgeOf(row: Row, last: boolean): number | undefined {
  const spans = row.spans ?? [{ from: 0, to: row.end }];
  const span = last ? spans.at(-1) : spans[0];
  if (!span) return undefined;
  let column = last ? Math.min(span.to, row.end) - 1 : span.from;
  while (column >= 0 && column < row.end && row.cells[column] === '') column += last ? -1 : 1;
  return selectable(row, column) ? column : undefined;
}

// The character before or after one, along the one line of text a wrap that
// broke a word carries on over; none at the end of the text.
function step(rows: Rows, point: Point, dir: -1 | 1): Point | undefined {
  const row = rows(point.line);
  if (!row) return undefined;
  for (let column = point.column + dir; column >= 0 && column < row.end; column += dir) {
    if (row.cells[column] === '') continue; // the second column of a wide character
    return selectable(row, column) ? { line: point.line, column } : undefined;
  }
  const other = rows(point.line + dir);
  const wrapped = dir > 0 ? other : row;
  if (!other || !wrapped?.wraps || (wrapped.gap ?? '') !== '') return undefined;
  const column = edgeOf(other, dir < 0);
  return column === undefined ? undefined : { line: point.line + dir, column };
}

// The cell a point is on, moved back to its character when it is on the second column of a wide one.
function onCharacter(row: Row, column: number): number {
  let at = column;
  while (at > 0 && row.cells[at] === '') at--;
  return at;
}

type Kind = 'blank' | 'quote' | 'bracket' | 'word';
const kindOf = (cell: string): Kind => (isBlank(cell) ? 'blank' : /^["'`“”‘’«»]/.test(cell) ? 'quote' : /^[()[\]{}<>（）「」『』【】〈〉《》]/.test(cell) ? 'bracket' : 'word');

interface Spot {
  point: Point;
  ch: string;
}

// The characters round a point, in order, as far as `keep` holds of them, and which of them the point is.
function spotsAround(rows: Rows, point: Point, keep: (ch: string) => boolean): { spots: Spot[]; at: number } {
  const row = rows(point.line)!;
  const start = { line: point.line, column: onCharacter(row, point.column) };
  const spots: Spot[] = [{ point: start, ch: row.cells[start.column] }];
  for (let p = step(rows, start, -1); p; p = step(rows, p, -1)) {
    const ch = rows(p.line)!.cells[p.column];
    if (!keep(ch)) break;
    spots.unshift({ point: p, ch });
  }
  const at = spots.length - 1;
  for (let p = step(rows, start, 1); p; p = step(rows, p, 1)) {
    const ch = rows(p.line)!.cells[p.column];
    if (!keep(ch)) break;
    spots.push({ point: p, ch });
  }
  return { spots, at };
}

const between = (spots: Spot[], first: number, last: number): Range => ({ from: spots[first].point, to: spots[last].point });

// The word at a point, or none on a blank or past the text. A web address in a
// run of characters is one whole when the point is on it; otherwise the run
// of one kind (a word, or the brackets between), less the stops and commas a
// sentence leaves at its end.
function wordAt(rows: Rows, point: Point): Range | undefined {
  const row = rows(point.line);
  if (!row || !selectable(row, point.column)) return undefined;
  const cell = row.cells[onCharacter(row, point.column)];
  const kind = kindOf(cell);
  if (kind === 'blank') return undefined;
  const here = { line: point.line, column: onCharacter(row, point.column) };
  if (kind === 'quote') return { from: here, to: here };
  const { spots: chunk, at: inChunk } = spotsAround(rows, point, (ch) => !['blank', 'quote'].includes(kindOf(ch)));
  const text = chunk.map((s) => s.ch).join('');
  let length = 0;
  const offsets = chunk.map((s) => ((length += s.ch.length), length - s.ch.length)); // where each character starts in the text
  const link = webAddresses(text).find((l) => l.from <= offsets[inChunk] && offsets[inChunk] < l.to);
  if (link) {
    const first = offsets.findIndex((o) => o >= link.from);
    const last = offsets.findLastIndex((o) => o < link.to);
    return between(chunk, first, last);
  }
  const { spots, at } = spotsAround(rows, point, (ch) => kindOf(ch) === kind);
  let last = spots.length - 1;
  if (kind === 'word') while (last > at && '.,;:!?'.includes(spots[last].ch)) last--;
  return between(spots, 0, last);
}

// The unit a press picks at a point: the cell, the word (none on a blank), or
// the whole line of text, every row a wrap carried it over included.
export function unitAt(rows: Rows, point: Point, grain: Grain): Range | undefined {
  if (grain === 'char') return { from: point, to: point };
  if (grain === 'word') return wordAt(rows, point);
  if (!rows(point.line)) return undefined;
  let first = point.line;
  let last = point.line;
  while (rows(first)?.wraps && rows(first - 1)) first--;
  while (rows(last + 1)?.wraps) last++;
  return { from: { line: first, column: 0 }, to: { line: last, column: Infinity } };
}

// The columns of row `line` that `range` takes in: its text, between the
// range's ends, in the columns that can be selected, whole characters. None
// for a row outside it, or with nothing of it.
export function onRow(row: Row, range: Range, line: number): Span[] {
  if (line < range.from.line || line > range.to.line) return [];
  const from = Math.min(line === range.from.line ? range.from.column : 0, row.end);
  const to = Math.min(line === range.to.line ? range.to.column + 1 : Infinity, row.end);
  const found: Span[] = [];
  for (const span of row.spans ?? [{ from: 0, to: row.end }]) {
    let a = Math.max(from, span.from);
    let b = Math.min(to, span.to);
    if (a >= b) continue;
    while (a > 0 && row.cells[a] === '') a--; // a wide character is taken whole
    while (b < row.cells.length && row.cells[b] === '') b++;
    found.push({ from: a, to: b });
  }
  return found;
}

// The text of a range: each row's selected columns (the pieces of a row with
// several, a space between), rows that carry on one another joined as one
// line, the others on lines of their own, blanks trimmed from the end of each
// line; no control character but a tab or a newline. An agent's rows are as
// its buffer has them, blank ones included. A row of the Tricot tab with no
// text to copy there (its list of spans is empty, or the range holds none of
// them) stands for a blank line between text: one, however many such rows run
// together, and none at the start or the end.
export function textOf(rows: Rows, range: Range): string {
  const lines: string[] = [];
  let last = -2; // the line of the row last added to
  let blank = false; // rows with nothing to copy came after the text so far: one blank line goes before the next text
  for (let line = Math.max(0, range.from.line); line <= range.to.line; line++) {
    const row = rows(line);
    if (!row) continue;
    const piece = onRow(row, range, line)
      .map((s) => row.cells.slice(s.from, s.to).join(''))
      .join(' ');
    if (row.spans && !piece) {
      blank ||= lines.length > 0;
      continue;
    }
    if (blank) {
      lines.push('');
      last = -2;
      blank = false;
    }
    if (row.wraps && last === line - 1 && lines.length) lines[lines.length - 1] += (row.gap ?? '') + piece;
    else lines.push(piece);
    last = line;
  }
  return lines
    .map((l) => l.replace(/ +$/, ''))
    .join('\n')
    .replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, '');
}

// The same text of the rows of a range, to see whether it has changed under a selection.
export const textUnder = (rows: Rows, range: Range): string => {
  const out: string[] = [];
  for (let line = range.from.line; line <= range.to.line; line++) out.push(rows(line)?.cells.join('') ?? '');
  return out.join('\n');
};

// A look's SGR parameters with reverse video flipped: on where it was off, off
// where it was on, so what a cell already shows inverse still stands out.
export function flipInverse(params: string): string {
  const parts = params.split(';');
  const kept: string[] = [];
  let inverse = false;
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    if (part === '38' || part === '48') {
      const size = parts[i + 1] === '5' ? 3 : parts[i + 1] === '2' ? 5 : 1; // a colour's own numbers are not codes
      kept.push(...parts.slice(i, i + size));
      i += size - 1;
    } else if (part === '' || part === '0') {
      inverse = false;
      kept.push(part);
    } else if (part === '7') inverse = true;
    else if (part === '27') inverse = false;
    else kept.push(part);
  }
  if (!inverse) kept.push('7');
  return kept.join(';');
}

// A row of the Tricot tab as written (SGR segments of text, from its first
// column) with the characters in `spans` highlighted: its segments are split
// at the spans' edges, and the ones inside are drawn with each look's reverse
// video flipped. What is not text (an erase at the end of the row) is left as it is.
export function markRow(row: string, spans: Span[]): string {
  if (!spans.length) return row;
  let out = '';
  let look = '0'; // the SGR parameters in force, as of the text that follows
  let column = 0;
  for (const m of row.matchAll(/\x1b\[([\d;:]*)m|\x1b\[[\x30-\x3f]*[\x20-\x2f]*[\x40-\x7e]|\x1b[^[]|([^\x1b]+)/g)) {
    if (m[2] === undefined) {
      if (m[1] !== undefined) look = m[1] === '' || /^0?(;|$)/.test(m[1]) ? m[1] || '0' : `${look};${m[1]}`;
      out += m[0];
      continue;
    }
    let run = '';
    let marked = false;
    const whole = (params: string) => (/^0?(;|$)/.test(params) ? params : `0;${params}`); // from a reset, so it stands alone
    const flush = () => {
      if (run) out += marked ? `\x1b[${whole(flipInverse(look))}m${run}\x1b[${whole(look)}m` : run;
      run = '';
    };
    for (const ch of m[2]) {
      const width = columnsOf(ch.codePointAt(0)!);
      const on = width > 0 && spans.some((s) => column < s.to && column + width > s.from);
      if (width > 0 && on !== marked) {
        flush();
        marked = on;
      }
      run += ch;
      column += width;
    }
    flush();
  }
  return out;
}
