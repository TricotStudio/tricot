// The board's threads in the Tricot tab, drawn as a panel beside the chat's
// stream (threadsTab.ts holds what is shown and takes the keys; chatView.ts
// draws the stream and puts the panel at its side): the list the page's
// threads button opens, in the rows above the line to type on.
//
//    Sam · in Pick up Codex's work · 22 min ago  │ Threads · 1 waiting on you
//      Codex left T17 half done. Can someone ta… │   • Conversation             2 min ago
//    Codex  agent · in Design · Picker spacing … │ Waiting on you · 1
//      Tighter: 8 px between rows. The picture … │ ❯ ● Remember the thread pic…  just now
//    Claude  agent · on T19 Stopped agents lea…  │ Work
//      ↓ 3 newer below                           │     Design · Picker spaci…  15 min ago
//    ↑↓ pick · Enter read · n new · x delete · Esc close · l lens
//
// (the stream cut short here: it has two thirds of the window)
//
// A window of about a hundred columns or more has the panel at the stream's
// right, about a third of its width, a thin │ between them; a narrower one
// has it over the stream. The list is the page's (core/threadList.ts): the
// board's conversation as one row, Conversation, where Enter goes back to the
// whole stream, which holds its quick questions and their answers; then
// the work, what waits on the person first, then the rest by when they were
// last active, and the finished, quiet ones under Earlier, which show five
// until asked for the rest. A row is the title, with the lens before it
// unless it is General, and when it was last active; ● marks a thread
// waiting on the person, • one (or the conversation) with replies they
// haven't seen. The ❯ before the highlighted row is bold, in Tricot's violet,
// while the panel has the keys, and muted while the line under the stream has
// them (a thread picked from it, which the stream then shows alone). The head
// is bold, with what waits on the person in the alert colour; titles are in the
// terminal's own colour (bold for the one highlighted and the ones that wait),
// times and lenses muted, ● in the alert colour and • in the fresh one.
//
// The lens picker, and the question before a thread is deleted, take the
// panel's place. The picker has a row for each lens with its brief muted
// after the name, ❯ and bold on the highlighted one, ✓ before the current
// one. Asking for a lens of one's own, it says what to type and the line at
// the foot takes it (the same line, drawn as a reply's is). A refusal is the
// last row of the picker. While the panel, the picker or the question has the
// keys, the last row says them: the key for the lens last, so a narrow window
// or what waits on the person elsewhere cuts it first.
//
// The panel and the stream share the rest. A message's text has its
// Markdown drawn (messageRows, through chatMarkdown.ts bodyRows: no marker on
// screen, a control character as its picture, tabView.ts asSent, never sent
// to the terminal), and under a
// message that has reactions, one line says them as the page's chips do, 👍
// 👎 👀 in that order with who left each (the person as You, in bold; two
// names and then a count: "Claude, Codex +2"), an agent's too.
//
// The foot has the line a message is typed on (› and the text, cut around
// the cursor, which the frame says the place of), with the row under it
// saying who will get the message or why it didn't go (threadsWho.ts), and,
// while an @ or / can be completed, the row above it listing what Tab
// completes to, the one written next in bold:
//
//     ✻ Claude · Cache headers: Running npm test · 12s  ·  Codex · CSV export: Editing …
//
//   ▌
//   ▌   › Answer Claude in this thread…
//   ▌     to Cache headers, the latest · Claude · Cache headers hears it
//   ▌
//
//     Enter send · @ new thread · Tab an earlier one · Esc threads
//
// (▌ marks the rows on the band.) The line runs under the stream and the
// panel, and it and its rows sit on one band across the window. The band is
// the one background: the shade (palette.ts), a step off the terminal's, so
// what is being typed reads apart from the conversation above it, and, once
// sent, the person's own messages sit on the same shade. Words on it are the
// terminal's own colour (what is typed, the names the row under the line
// says, a choice in a list), a muted colour (what is about them: a
// description, the rest of that row) and, for the prompt and the choice
// marked ❯, Tricot's violet. A row that refuses is in the alert colour. Where
// the terminal draws no colour (NO_COLOR) there is no shade, no violet and no
// alert colour: the prompt and the marked choice are bold, the muted words
// dim, the empty line's words dim italics, and a refusal bold. The line starts
// two columns in, and what is said under it, and the choices over it, start
// under what is typed.
//
// The foot is spaced so it can be read (spacingFor, the one place that says
// which spacing a window has): a blank row between the stream and what is
// under it, one between the row of who is working and the band, a row of the
// band's shade over its first row and under its last, and a blank row between
// the band and the keys. The row of who is working is on the terminal's own
// background: a spinner in the working tone, each agent's name in bold, the
// thread it works in after a faint ` · ` and the step muted, the agents set
// apart by another. The line, the rows over it, and the row of who is working
// come first (composeFoot): what the window has left over goes to the stream
// down to five rows, and then to the spacing, which a short window loses in
// the opposite order: the blank over the keys first, then the band's padding,
// then the blanks around the row of who is working. A window too short for the
// rows around the line keeps the line, and the row above it from six rows; one
// under eight rows says what is wrong in place of the keys, never anything
// else.
//
// The last row is the keys, and what waits on the person elsewhere (the count
// in bold, in the alert colour). Each key is bold, what it does muted, and a
// faint ` · ` between them, so the row reads quieter than the stream. It is
// on the terminal's own background.
import { isAbsolute } from 'node:path';
import { pathToFileURL } from 'node:url';
import { samePerson } from '../../core/format';
import { reactionGroups } from '../../core/reactions';
import type { ConversationEntry, ThreadEntry, ThreadGroups } from '../../core/threadList';
import { shownTitle } from '../../core/threads';
import type { Reaction } from '../../core/types';
import { isWindows } from '../../platform/os';
import { columns, columnsOf, fit, type Tone, type Working } from './strip';
import { bodyRows, linksIn, wrapLine, wrapRows, type CardLink } from './chatMarkdown';
import { and, ink, inkOr, shade, toneSgr, type Look } from './palette';
import { BOLD, DIM, ago, alertIn, asSent, brandIn, copied, cutParts, mutedIn, oneLine, onBand, paint, yesNo, type Copy, type Part, type TabFrame } from './tabView';

// ---- what is in the list -----------------------------------------------------------

export type ListItem = { kind: 'conversation'; entry: ConversationEntry } | { kind: 'thread'; entry: ThreadEntry } | { kind: 'more'; count: number };

// The ids of the conversation's row and the "show more" row, which no thread has.
export const CONVERSATION = '\u0000conversation';
export const MORE = '\u0000more';
export const itemId = (item: ListItem): string => (item.kind === 'thread' ? item.entry.thread.id : item.kind === 'conversation' ? CONVERSATION : MORE);

// Earlier shows this many until asked for the rest, as the page's list does.
export const EARLIER_SHOWN = 5;

// The rows a key can pick, in the order they are drawn: the conversation's, then the work's.
export function listItems(groups: ThreadGroups, allEarlier: boolean): ListItem[] {
  const threads = (entries: ThreadEntry[]): ListItem[] => entries.map((entry) => ({ kind: 'thread', entry }));
  const earlier = allEarlier ? groups.earlier : groups.earlier.slice(0, EARLIER_SHOWN);
  const hidden = groups.earlier.length - earlier.length;
  const conversation: ListItem[] = groups.conversation ? [{ kind: 'conversation', entry: groups.conversation }] : [];
  return [...conversation, ...threads(groups.waiting), ...threads(groups.recent), ...threads(earlier), ...(hidden ? [{ kind: 'more' as const, count: hidden }] : [])];
}

// ---- the window's shape --------------------------------------------------------------

// From this many columns the panel is beside the stream; under, it is over it.
export const WIDE_FROM = 100;
const INDENT = 4; // a message's text, under who wrote it
export const MEASURE = 76; // the most columns a message's text takes, however wide the window: prose reads best in about this
export const EDGE = 2; // the columns kept empty at the stream's right edge, so nothing touches the panel or the window's edge
const PLAIN_LOOK: Look = { colours: '256', light: false };

// Where a message's text is cut and what it links to (chatMarkdown.ts), for the views that import them from here.
export { linksIn, wrapLine, wrapRows, type CardLink };

// The panel's columns in a window `cols` wide, and whether it is beside the
// stream: about a third of a wide window, from thirty to forty-four
// columns; all of a narrow one, over the stream.
export function panelGeometry(cols: number): { wide: boolean; width: number } {
  const wide = cols >= WIDE_FROM;
  return { wide, width: wide ? Math.min(44, Math.max(30, Math.floor(cols / 3))) : cols };
}

// The rows at the foot of a window `rows` tall for the line to type on: the
// line itself, on as many rows as its text takes wrapped, to INPUT_MOST (T37),
// fewer in a short window, the row under it saying who will get the message (from eight
// rows), and above it what Tab completes to while there is something to list
// (from six): one row of names, or for a / a list with a row per choice and
// its description, as Claude Code's (choiceRows), fewer rows in a short window.
// The row of who is working (T38) is above them all, from eight rows. These
// come first; what the window has left over goes to the stream and then to the
// spacing around them (spacingFor), which is the first thing a short window loses.
export interface Foot {
  working: boolean; // the row above them all, saying who is working (T38)
  candidates: number; // the rows above the line for the choices
  input: number; // the rows the line itself takes
  status: boolean;
  space: Spacing;
  // Every row from the working row (or the band) to the one over the keys, the
  // blank and shaded rows among them; not the blank row over the foot
  // (space.above), which is the stream's last row.
  rows: number;
}

// The most rows the / list takes; more choices scroll in it.
export const LISTED_MOST = 6;

// Choices with a description (a / list's commands and skills) take a row each.
export const listsRows = (choices: readonly object[]): boolean => choices.some((c) => 'description' in c && c.description !== undefined);

// The rows the choices would take in a tall window: none, one, or one each up to LISTED_MOST.
export const choiceRows = (choices: readonly object[] | undefined): number =>
  !choices?.length ? 0 : listsRows(choices) ? Math.min(LISTED_MOST, choices.length) : 1;

// The most rows the line takes; a longer text scrolls in them, the cursor's row in view.
export const INPUT_MOST = 8;

// The blank and shaded rows around the foot, which give what is typed room to read.
export interface Spacing {
  above: boolean; // a blank row between the stream and what is under it: the working row, else the band
  worked: boolean; // and one between the working row and the band
  pad: boolean; // a row of shade over the band's first row and under its last
  keys: boolean; // a blank row between the band and the keys
}

// The rows the stream keeps, whatever spacing there is.
export const STREAM_LEAST = 5;

// Which spacing a window has: the one place that says it. `spare` is how many
// rows the window has over STREAM_LEAST once the foot's own rows are in (the
// line, the choices and what goes with it, the working row, the keys). Each
// kind is given in this order while there is room for it, so a short window
// loses them in the opposite one: the blank over the keys first, then the
// band's padding, then the blanks around the working row.
export function spacingFor(spare: number, working: boolean): Spacing {
  const space: Spacing = { above: false, worked: false, pad: false, keys: false };
  let left = spare;
  const wanted: [keyof Spacing, number][] = [['above', 1], ['worked', Number(working)], ['pad', 2], ['keys', 1]];
  for (const [kind, rows] of wanted) {
    if (left < rows) break;
    space[kind] = rows > 0;
    left -= rows;
  }
  return space;
}

// `input`: the rows the line's text takes wrapped (inputRows); `working`:
// an agent is working, which a row above them all says (from eight rows).
export function composeFoot(rows: number, candidates: number, input = 1, working = false): Foot {
  const status = rows >= 8;
  const busy = working && rows >= 8;
  const listed = rows < 6 || !candidates ? 0 : Math.min(candidates, Math.max(1, rows - 9 - Number(busy)));
  const lines = Math.max(1, Math.min(input, INPUT_MOST, rows - 10 - listed - Number(busy)));
  const own = Number(busy) + lines + Number(status) + listed;
  const space = spacingFor(rows - 1 - own - STREAM_LEAST, busy);
  return { working: busy, candidates: listed, input: lines, status, space, rows: own + Number(space.worked) + 2 * Number(space.pad) + Number(space.keys) };
}

// The spinner's turns, one a second as the tab is drawn again.
const SPINNER = ['✻', '✳', '✢', '✶'];

// Who is working, on one row: "✻ Claude · Cache headers: Running the tests · 12s  ·  Codex · CSV export: Editing tabView.ts".
// The spinner is in the working tone, each agent's name is bold (a thread it
// works in follows its faint ` · `, and with the step is muted), and the agents
// are set apart by a faint ` · `. Each agent's words are cut first so every
// name shows while it can.
export function workingRow(working: Working[], cols: number, now: number, look: Look): Part[] {
  const spin: Part = [` ${SPINNER[Math.floor(now / 1000) % SPINNER.length]} `, toneSgr('working', look) ?? BOLD];
  const room = Math.max(1, cols - 1 - columns(spin[0]));
  const sep = '  ·  ';
  const names = working.reduce((sum, w, i) => sum + columns(w.name) + 2 + (i ? sep.length : 0), 0);
  const each = Math.max(6, Math.floor((room - names) / Math.max(1, working.length)));
  const muted = mutedIn(look);
  const parts: Part[] = [spin];
  working.forEach((w, i) => {
    if (i) parts.push(copied(sep, DIM));
    const words = w.lasted ? `${w.words} · ${w.lasted}` : w.words;
    const name = safe(w.name);
    const at = name.indexOf(' · '); // an agent that works in a thread is named for it: "Claude · Cache headers"
    if (at > 0) parts.push(copied(name.slice(0, at), BOLD), copied(' · ', DIM), copied(name.slice(at + 3), muted));
    else parts.push(copied(name, BOLD));
    parts.push(copied(`: ${fit(safe(words), each)}`, muted));
  });
  return cutParts(parts, cols - 1);
}

// ---- the line's text, wrapped ----------------------------------------------------------

// The columns before what is typed: two of padding on the band, the prompt, a space.
export const LEAD = 4;

// The columns the line's text has beside its prompt, in a window `cols` wide: with as much padding on its right as on its left.
export const inputWidth = (cols: number): number => Math.max(1, cols - LEAD - 2);

// Each row of the text wrapped to `width`: where it starts and ends in the
// text (without the newline that ends it). A row is cut after the last space
// that fits, else inside a word; the space stays on the row it ends.
export function inputLayout(text: string, width: number): { start: number; end: number }[] {
  const rows: { start: number; end: number }[] = [];
  let lineStart = 0;
  for (const line of text.split('\n')) {
    let start = lineStart;
    const stop = lineStart + line.length;
    for (;;) {
      let used = 0;
      let at = start;
      let space = -1; // just after the last space that fits
      while (at < stop) {
        const code = text.codePointAt(at)!;
        const size = columnsOf(code);
        if (used + size > width) break;
        used += size;
        at += code > 0xffff ? 2 : 1;
        if (code === 32) space = at;
      }
      if (at >= stop) {
        rows.push({ start, end: stop });
        break;
      }
      const cut = space > start ? space : at > start ? at : start + (text.codePointAt(start)! > 0xffff ? 2 : 1);
      rows.push({ start, end: cut });
      start = cut;
    }
    lineStart = stop + 1;
  }
  return rows;
}

// The row the cursor is on: the one it is inside, or at the end of; at the
// end of a row cut from the next, the next one's start.
export function cursorRow(rows: { start: number; end: number }[], cursor: number): number {
  const at = rows.findIndex((row, i) => cursor >= row.start && (cursor < row.end || (cursor === row.end && rows[i + 1]?.start !== row.end)));
  return at < 0 ? rows.length - 1 : at;
}

// The rows a text takes wrapped beside the prompt, in a window `cols` wide.
export const inputRows = (text: string, cols: number): number => (text ? inputLayout(text, inputWidth(cols)).length : 1);

// The cursor one row up (-1) or down (1) in the text wrapped to `width`, at
// the same column or the end of a shorter row; none from the first row up or
// the last down.
export function cursorAcross(text: string, cursor: number, width: number, step: -1 | 1): number | undefined {
  const rows = inputLayout(text, width);
  const here = cursorRow(rows, cursor);
  const there = rows[here + step];
  if (!there) return undefined;
  const column = columns(text.slice(rows[here].start, cursor));
  let at = there.start;
  let used = 0;
  // A row cut from the next ends before its last character, which is the next's start.
  const end = rows[here + step + 1]?.start === there.end ? there.end - 1 : there.end;
  while (at < Math.max(there.start, end)) {
    const code = text.codePointAt(at)!;
    const size = columnsOf(code);
    if (used + size > column) break;
    used += size;
    at += code > 0xffff ? 2 : 1;
  }
  return at;
}

// The first row lines can be scrolled to and still fill the rows: showing the latest.
export const maxTop = (total: number, body: number): number => Math.max(0, total - body);

// ---- a message, laid out ------------------------------------------------------------

export interface Laid {
  lines: Part[][];
  starts: number[]; // the line each message begins on
}

// Names on a reaction before the rest are counted, as the page's chips do: "Claude, Codex +2".
const NAMED = 2;

const isMe = (by: Reaction['by'], me: string) => by.kind === 'human' && samePerson(by.name, me);

// "You", "Claude, Codex", "Claude, Codex +2".
function reactors(reactions: Reaction[], me: string): string {
  const all = reactions.map((r) => (isMe(r.by, me) ? 'You' : oneLine(r.by.name)));
  return all.length > NAMED ? `${all.slice(0, NAMED).join(', ')} +${all.length - NAMED}` : all.join(', ');
}

// Secondary words (a time, who it went to, a name on a reaction): the palette's muted, dim where there is no colour.
export const mutedSgr = (look: Look): string => inkOr('muted', look, DIM);

// The reactions under a message, on one line: "👍 You · 👀 Claude, Codex", after `indent` columns. The names are muted
// and the person's own bold.
export function reactionsLine(reactions: Reaction[] | undefined, me: string, width: number, look: Look = PLAIN_LOOK, indent = INDENT): Part[] | undefined {
  const groups = reactionGroups(reactions);
  if (!groups.length) return undefined;
  const parts: Part[] = indent ? [[' '.repeat(indent)]] : [];
  groups.forEach(({ emoji, reactions: these }, i) => {
    if (i) parts.push(copied(' · ', DIM));
    parts.push(copied(`${emoji} `), copied(reactors(these, me), these.some((r) => isMe(r.by, me)) ? BOLD : mutedSgr(look)));
  });
  return cutParts(parts, width);
}

// A message's text under who wrote it, wrapped and indented, its Markdown
// drawn (chatMarkdown.ts bodyRows), a control character as its picture
// (asSent), a row for each picture a person sent with it, where its file is
// (`images`: "Image: /…/assets/k2x….png", the path a link that opens it), and
// the line of its reactions under it, if it has any: the chat's stream draws
// its items so (homeView.ts). The text takes MEASURE columns at most and
// stops EDGE short of `width`, however wide the window.
export interface MessageLook {
  look?: Look;
  indent?: number; // the columns before its text: INDENT unless said
  room?: number; // the columns its text may take, where its place (a bubble) says them rather than `width`
  onShade?: boolean; // drawn on the shade, as the person's own message may be (chatMarkdown.ts BodyOptions)
  mark?: Part; // two columns, standing for the first two of the first row's indent: ❯ on a message with no head of its own
}

// Where a picture a person sent is, as an address that opens it where Tricot may: its file, on a system that opens one.
const pictureLink = (file: string): string | undefined => (isAbsolute(file) && !isWindows() ? pathToFileURL(file).href : undefined);

export function messageRows(body: string, reactions: Reaction[] | undefined, width: number, me: string, card?: CardLink, images?: readonly string[], { look = PLAIN_LOOK, indent = INDENT, room: given, onShade = false, mark }: MessageLook = {}): Part[][] {
  const room = Math.max(1, given ?? Math.min(MEASURE, width - indent - EDGE));
  const pad = ' '.repeat(indent);
  let marked = false;
  // A row after the indent, the first of them after the mark where there is one.
  const led = (row: Part[]): Part[] => {
    if (!mark || marked || indent < 2) return pad ? [[pad], ...row] : row;
    marked = true;
    return [mark, [pad.slice(2)], ...row];
  };
  const rows: Part[][] = bodyRows(body, room, look, card, { onShade }).map((row) => (row.length ? led(row) : []));
  for (const file of images ?? []) {
    const link = pictureLink(file);
    for (const { text: row, copy } of wrapRows(`Image: ${safe(file)}`, room)) {
      const label = row.startsWith('Image: ') ? 'Image: ' : '';
      const rest = row.slice(label.length);
      rows.push(led([...(label ? [copied(label, mutedSgr(look))] : []), link ? [rest, undefined, link, copy] : copied(rest, mutedSgr(look), 0, copy)]));
    }
  }
  const reacted = reactionsLine(reactions, me, Math.max(1, width - EDGE), look, indent);
  if (reacted) rows.push(reacted);
  return rows;
}

// ---- the panel ------------------------------------------------------------------------

export interface PanelView {
  // Said in the list's place when there is no list to show: reading, or why it can't be read.
  status?: { text: string; hint?: string; tone?: 'alert' };
  groups: ThreadGroups;
  allEarlier: boolean;
  at?: string; // the id of the row highlighted
  keys: boolean; // the panel (or the picker, or the question in its place) has the keys
  lens?: LensView; // the lenses to pick from, in the list's place
  deletion?: { title: string; yes: boolean; busy: boolean; said?: { text: string; tone: Tone } };
  undo?: boolean; // the last deletion can be undone from the list
  said?: { text: string; tone: Tone }; // what became of a deletion, or of undoing it
  now: number;
}

// A lens to pick, as a row.
export interface LensRow {
  name: string;
  brief?: string;
  current: boolean; // the thread's lens now
  fresh?: boolean; // the row that asks for a lens of one's own
}

// The lens picker: the thread it is for, the rows with the one highlighted,
// what Enter does, and what to say (a refusal), or, while a lens of one's own
// is asked for, what to type and what Enter does with it.
export interface LensView {
  title: string;
  rows: LensRow[];
  at: number;
  enter: 'set' | 'use'; // use: for a thread not started yet, which takes it with its first message
  said?: { text: string; tone: Tone };
  form?: { lines: string[]; enter: string };
}

// The line a message is typed on, at the foot under the stream.
export interface Compose {
  text: string;
  cursor: number; // an offset into the text
  navigation?: boolean; // the local command palette, without a message to send
  placeholder: string; // said in the line's place while nothing is typed
  // Who will get it, or why it did not go: the row under the line. `strong`: what its words name (the thread, the agent), in the terminal's ink among the muted words.
  status?: { text: string; tone: Tone; strong?: string[] };
  // What Tab completes to, one of them the next (or the one just written).
  choices?: { label: string; note?: string; description?: string }[];
  at?: number;
  picking?: boolean; // ↑ ↓ move through the choices, not the stream (T39)
  working?: Working[]; // the agents working now, said on the row above it all (T38)
}

// A line cut or padded to exactly `width` columns.
export function column(parts: Part[], width: number): Part[] {
  const cut = cutParts(parts, width);
  const used = cut.reduce((sum, [text]) => sum + columns(text), 0);
  return [...cut, [' '.repeat(Math.max(0, width - used))]];
}

function listLines(view: PanelView, width: number, look: Look): { lines: Part[][]; on: number } {
  const alert = alertIn(look);
  const muted = mutedIn(look);
  const lines: Part[][] = [];
  let on = 0;
  const { groups } = view;
  const marker = view.keys ? brandIn(look) : muted; // the ❯: bold while the panel has the keys, quiet while the line does
  const heading = (text: string, count: number, sgr = BOLD, counted = muted) => lines.push([copied(` ${text}`, sgr, 1), ...(count ? [copied(` · ${count}`, counted)] : [])]);
  const thread = ({ entry }: Extract<ListItem, { kind: 'thread' }>) => {
    const { thread: t, waiting, unread } = entry;
    const here = t.id === view.at;
    if (here) on = lines.length;
    const lens = t.lens && t.lens.name !== 'General' ? `${oneLine(t.lens.name)} · ` : '';
    const when = ago(t.updatedAt, view.now);
    const room = width - 5 - columns(lens);
    // The time stays unless the title would be left with next to nothing.
    const keepTime = room - columns(when) - 3 >= 8;
    const title = fit(oneLine(shownTitle(t)), Math.max(1, keepTime ? room - columns(when) - 3 : room));
    const gap = keepTime ? width - 5 - columns(lens) - columns(title) - columns(when) - 1 : 0;
    // ● waits on the person, • has replies they haven't seen.
    // What a selection copies of it: the lens, the title and the time, not the marks before them.
    lines.push([[` ${here ? '❯' : ' '} `, marker], [waiting ? '● ' : unread ? '• ' : '  ', waiting ? alert : ink('fresh', look)], ...(lens ? [copied(lens, muted)] : []), copied(title, waiting || here ? BOLD : undefined), ...(keepTime ? ([[' '.repeat(gap)], copied(when, muted), [' ']] as Part[]) : [])]);
  };
  // The conversation's row: every quick question and its answer, in the stream, with when it was last said in.
  const conversation = ({ entry }: Extract<ListItem, { kind: 'conversation' }>) => {
    const here = view.at === CONVERSATION;
    if (here) on = lines.length;
    const when = ago(entry.last.at, view.now);
    const title = 'Conversation';
    const gap = Math.max(1, width - 5 - columns(title) - columns(when) - 1);
    lines.push([[` ${here ? '❯' : ' '} `, marker], [entry.unread ? '• ' : '  ', ink('fresh', look)], copied(title, BOLD), [' '.repeat(gap)], copied(when, muted), [' ']]);
  };
  const work = groups.waiting.length + groups.recent.length + groups.earlier.length;
  const some = work > 0 || Boolean(groups.conversation);
  const items = listItems(groups, view.allEarlier);
  let next = 0;
  const rows = (count: number) => items.slice(next, (next += count));
  const drawn = (list: ListItem[]) => {
    for (const item of list) {
      if (item.kind === 'thread') thread(item);
      else if (item.kind === 'conversation') conversation(item);
      else {
        const here = view.at === MORE;
        if (here) on = lines.length;
        lines.push([[` ${here ? '❯' : ' '} `, marker], [`  Show ${item.count} more`, here ? BOLD : muted]]);
      }
    }
  };
  if (groups.conversation) {
    drawn(rows(1));
    if (!work) lines.push([copied('    No work sent on yet.', muted, 4)]);
  }
  if (groups.waiting.length) {
    heading('Waiting on you', groups.waiting.length, and(BOLD, ink('alert', look)), alert);
    drawn(rows(groups.waiting.length));
  }
  if (groups.recent.length) {
    if (groups.conversation || groups.waiting.length || groups.earlier.length) heading('Work', 0);
    drawn(rows(groups.recent.length));
  }
  if (groups.earlier.length) {
    heading('Earlier', 0);
    drawn(rows(items.length - next));
  }
  if (!some) lines.push([]);
  return { lines, on };
}

// Words from the board (an agent's name is among them) on one line, safe to draw.
export const safe = (text: string): string => asSent(oneLine(text));

// The lenses to pick from: the thread it is for, a row each with its brief, scrolled so the highlighted one shows.
function lensRows(lens: LensView, width: number, body: number, look: Look): Part[][] {
  const muted = mutedIn(look);
  const head: Part[] = [copied(' Lens', BOLD, 1), copied(` · ${fit(oneLine(lens.title), Math.max(1, width - 9))}`, muted)];
  if (lens.form) return [head, ...lens.form.lines.flatMap((text) => wrapRows(text, Math.max(1, width - 3))).map(({ text, copy }): Part[] => [copied(`  ${text}`, muted, 2, copy)]).slice(0, body)];
  const room = Math.max(0, body - (lens.said ? 1 : 0));
  // The briefs line up after the longest name, unless a name is long: then that one pushes its own.
  const named = Math.min(14, Math.max(...lens.rows.map((row) => columns(oneLine(row.name)))));
  const lines = lens.rows.map((row, i): Part[] => {
    const here = i === lens.at;
    const name = oneLine(row.name);
    const gap = ' '.repeat(Math.max(0, named - columns(name)) + 2);
    const brief = row.brief ? ([[gap], copied(fit(oneLine(row.brief), Math.max(0, width - 6 - Math.max(named, columns(name)) - 2)), muted)] as Part[]) : [];
    return [[` ${here ? '❯' : ' '} `, brandIn(look)], [row.current ? '✓ ' : '  '], copied(name, here ? BOLD : undefined), ...brief];
  });
  const first = lines.length <= room ? 0 : Math.min(Math.max(0, lens.at - Math.floor(room / 2)), lines.length - room);
  const said: Part[][] = lens.said ? [[copied(` ${safe(lens.said.text)}`, lens.said.tone === 'alert' ? alertIn(look) : muted, 1)]] : [];
  return [head, ...lines.slice(first, first + room), ...said];
}

// The panel's rows, `height` of them at most, `width` wide: the question
// about deleting, the lens picker, or the list under its heading, scrolled so
// the highlighted row shows.
export function panelRows(view: PanelView, width: number, height: number, look: Look): Part[][] {
  const alert = alertIn(look);
  const muted = mutedIn(look);
  const body = Math.max(0, height - 1); // under the heading
  const wrapped = (text: string, sgr: string | undefined): Part[][] => wrapRows(safe(text), Math.max(1, width - 3)).map(({ text: line, copy }): Part[] => [copied(`  ${line}`, sgr, 2, copy)]);
  if (view.deletion) {
    const { title, said } = view.deletion;
    const lines: Part[][] = [[copied(' Delete thread?', BOLD, 1)], ...wrapRows(safe(title), Math.max(1, width - 3)).slice(0, 2).map(({ text: line, copy }): Part[] => [copied(`  ${line}`, undefined, 2, copy)])];
    lines.push(...(said ? wrapped(said.text, said.tone === 'alert' ? alert : muted) : wrapped('What it led to stays. You can undo this.', muted)));
    return lines.slice(0, body + 1);
  }
  if (view.lens) return lensRows(view.lens, width, body, look);
  const waiting = view.groups.waiting.length;
  const head: Part[] = [copied(' Threads', BOLD, 1), ...(waiting ? [copied(` · ${waiting} waiting on you`, alert)] : [])];
  const said: Part[][] = view.said?.text ? wrapped(view.said.text, view.said.tone === 'alert' ? alert : muted) : [];
  if (view.status) {
    said.push([copied(`  ${view.status.text}`, view.status.tone === 'alert' ? alert : undefined, 2)]);
    if (view.status.hint) said.push([copied(`  ${view.status.hint}`, muted, 2)]);
    return [head, ...said.slice(0, body)];
  }
  const { lines, on } = listLines(view, width, look);
  const room = Math.max(0, body - said.length);
  const first = lines.length <= room ? 0 : Math.min(Math.max(0, on - Math.floor(room / 2)), lines.length - room);
  return [head, ...said.slice(0, body), ...lines.slice(first, first + room)];
}

// The keys row's words: each key in bold and what it does muted, with a faint
// ` · ` between them (or two spaces, `compact`, where the words are left
// out). It starts under the band's padding, so it reads as part of the foot
// and quieter than the stream above it.
export function keysOf(actions: [key: string, words: string][], look: Look, compact = false): Part[] {
  const muted = mutedIn(look);
  return [['  '], ...actions.flatMap(([k, words], i): Part[] => [...(i ? ([[compact ? '  ' : ' · ', DIM]] as Part[]) : []), [k, BOLD], ...(words ? ([[` ${words}`, muted]] as Part[]) : [])])];
}

// The keys while the panel has them, for lastRow: the list's, the picker's or
// the question's. `more`: the key for the lens, said last; `compact`: the
// keys without their words, for a narrow window.
export function panelKeys(view: PanelView, look: Look): (more: boolean, compact: boolean) => Part[] {
  const sep: Part = [' · ', DIM];
  const thread = view.at !== undefined && view.at !== MORE && view.at !== CONVERSATION;
  return (more, compact) => {
    if (view.deletion) {
      if (view.deletion.busy) return [['  '], ['Deleting the thread…', mutedIn(look)]];
      return [['  '], ...yesNo(view.deletion.yes), sep, ...keysOf([['←→', compact ? '' : 'choose'], ['Enter', compact ? '' : 'confirm'], ['Esc', compact ? '' : 'cancel']], look).slice(1)];
    }
    if (view.lens?.form) return keysOf([['Enter', view.lens.form.enter], ['Esc', 'back to the lenses']], look);
    if (view.lens) return keysOf([['↑↓', 'pick'], ['Enter', view.lens.enter], ['Esc', 'cancel']], look);
    const actions: [string, string][] = [['↑↓', compact ? '' : 'pick'], ['Enter', compact ? '' : 'read'], ['n', compact ? '' : 'new']];
    if (thread) actions.push(['x', 'delete']);
    if (view.undo) actions.push(['u', 'undo']);
    actions.push(['Esc', compact ? '' : 'close']);
    if (more && thread) actions.push(['l', 'lens']);
    return keysOf(actions, look, compact);
  };
}

// ---- the foot, which the panel and the stream share --------------------------------

// A row of the band starts with this: two columns of padding, the mark (the
// prompt, the ❯ of the row chosen, an arrow where the list goes on, or a
// space), and a space. What follows starts four columns in, under what is typed.
const lead = (mark: string, sgr?: string): Part[] => [['  '], [mark, sgr], [' ']];

// The row of what Tab completes to: each by its label, the one Tab writes next in bold,
// shifted left so that one is in view.
function choicesRow(compose: Compose, cols: number, look: Look): Part[] {
  const muted = mutedIn(look);
  const choices = compose.choices ?? [];
  const cells = choices.map(({ label, note }, i): Part[] => [[safe(label), i === (compose.at ?? 0) ? BOLD : undefined], ...(note ? ([[` ${safe(note)}`, muted]] as Part[]) : []), ['  ']]);
  const width = (cell: Part[]) => cell.reduce((sum, [text]) => sum + columns(text), 0);
  const head: Part[] = [['  '], ['Tab ', muted]];
  const room = cols - LEAD - 2;
  let first = 0;
  const at = Math.min(compose.at ?? 0, cells.length - 1);
  while (first < at && cells.slice(first, at + 1).reduce((sum, cell) => sum + width(cell), 0) > room) first++;
  return [...head, ...(first > 0 ? ([['… ', muted]] as Part[]) : []), ...cells.slice(first).flat()];
}

// The / list: a row per choice, its name, then what it does and whose it is,
// the one Tab writes next marked with a bold violet ❯ and a bold name, the
// others in the terminal's ink, what they do muted, scrolled so it is in view.
function choiceListRows(compose: Compose, room: number, cols: number, look: Look): Part[][] {
  const muted = mutedIn(look);
  const choices = compose.choices ?? [];
  const at = Math.min(compose.at ?? 0, choices.length - 1);
  const first = Math.min(Math.max(0, at - room + 1), Math.max(0, choices.length - room));
  // The descriptions line up after the longest name shown, unless a name is long.
  const shown = choices.slice(first, first + room);
  const named = Math.min(18, Math.max(...shown.map((c) => columns(safe(c.label)))));
  return shown.map(({ label, note, description }, i): Part[] => {
    const here = first + i === at;
    const name = safe(label);
    const more = (i === 0 && first > 0) || (i === shown.length - 1 && first + room < choices.length);
    const words = [description?.trim() ? safe(description) : '', note ? safe(note) : ''].filter(Boolean).join(' · ');
    const gap = ' '.repeat(Math.max(0, named - columns(name)) + 2);
    return cutParts([...lead(here ? '❯' : more ? (i === 0 ? '↑' : '↓') : ' ', here ? brandIn(look) : muted), [name, here ? BOLD : undefined], ...(words ? ([[gap], [words, muted]] as Part[]) : [])], Math.max(1, cols - 1));
  });
}

const ITALIC = '3';

// The line itself: a prompt (a bold violet ›), then what is typed, in the
// terminal's ink, wrapped onto `count` rows at most, those around the cursor,
// or, while nothing is typed, what to type on one, in muted italics; and where
// the cursor stands among them: its column and row. A row the text goes on
// from or to has a muted arrow where the prompt is.
function lineRows(compose: Compose, cols: number, count: number, look: Look): { rows: Part[][]; x: number; y: number } {
  const room = inputWidth(cols);
  const prompt = lead('›', brandIn(look));
  if (!compose.text) return { rows: [[...prompt, [fit(safe(compose.placeholder), room), and(ITALIC, mutedIn(look))]]], x: LEAD, y: 0 };
  const layout = inputLayout(compose.text, room);
  const here = cursorRow(layout, compose.cursor);
  const first = Math.min(Math.max(0, here - count + 1), Math.max(0, layout.length - count));
  const rows = layout.slice(first, first + count).map(({ start, end }, i): Part[] => {
    const words = asSent(compose.text.slice(start, end));
    const more = (i === 0 && first > 0) || (i === count - 1 && first + count < layout.length);
    // A row cut from the one before it is that line of text wrapped (it was cut after a space, which stays on the row it
    // ends, or inside a word): what is typed is copied as the line it is.
    const wrapped = i > 0 && layout[first + i - 1].end === start;
    const carry: Copy = wrapped ? (compose.text[start - 1] === ' ' ? 'wrap' : 'break') : 'text';
    return [...(i === 0 && first === 0 ? prompt : lead(more ? (i === 0 ? '↑' : '↓') : ' ', mutedIn(look))), copied(fit(words, room), undefined, 0, carry)];
  });
  return { rows, x: LEAD + columns(asSent(compose.text.slice(layout[here].start, compose.cursor))), y: here - first };
}

// The row under the line: its words muted, with what they name (`strong`: the
// thread, the agent) in the terminal's ink, or, for what refuses, all of it in
// the alert colour. It starts under what is typed.
function statusRow(status: NonNullable<Compose['status']>, look: Look): Part[] {
  const text = safe(status.text);
  if (status.tone === 'alert') return [['    '], [text, alertIn(look)]];
  const muted = mutedIn(look);
  const parts: Part[] = [['    ']];
  let from = 0;
  for (const name of (status.strong ?? []).map(safe)) {
    const at = name ? text.indexOf(name, from) : -1;
    if (at < 0) continue;
    if (at > from) parts.push([text.slice(from, at), muted]);
    parts.push([name]);
    from = at + name.length;
  }
  if (from < text.length) parts.push([text.slice(from), muted]);
  return parts;
}

// The rows the line to type on takes at the foot (`foot`, composeFoot's),
// drawn on its band across the window: the shade the terminal's background
// is a step off (palette.ts), with a row of it over the first row and under
// the last where the window has room (foot.space). On the band: what Tab
// completes to, the line, and who will get it. The row of who is working, on
// the terminal's own background, is above the band with a blank row after it,
// and a blank row ends the foot. `cursor` is where the cursor stands: its
// column, and the line's row among these.
export function composeRows(compose: Compose, foot: Foot, cols: number, look: Look, now = 0): { rows: Part[][]; cursor: { x: number; y: number } } {
  const rows: Part[][] = [];
  const band = (row: Part[]) => onBand(row, shade(look), cols);
  if (foot.working) {
    rows.push(workingRow(compose.working ?? [], cols, now, look));
    if (foot.space.worked) rows.push([]);
  }
  if (foot.space.pad) rows.push(band([]));
  if (foot.candidates && listsRows(compose.choices ?? [])) rows.push(...choiceListRows(compose, foot.candidates, cols, look).map(band));
  else if (foot.candidates) rows.push(band(choicesRow(compose, cols, look)));
  const typing = lineRows(compose, cols, foot.input, look);
  const cursor = { x: Math.min(cols - 1, typing.x), y: rows.length + typing.y };
  rows.push(...typing.rows.map(band));
  if (foot.status) rows.push(band(compose.status ? statusRow(compose.status, look) : []));
  if (foot.space.pad) rows.push(band([]));
  if (foot.space.keys) rows.push([]);
  return { rows, cursor };
}

// What waits on the person elsewhere, as one row's end: the count in bold,
// the words in the alert colour (plain, where the terminal draws no colour).
export function noticeParts(notice: string, look: Look): Part[] {
  const alert = ink('alert', look);
  const count = /^\d+/.exec(notice)?.[0] ?? '';
  return [...(count ? ([[count, and(BOLD, alert)]] as Part[]) : []), [notice.slice(count.length), alert]];
}

// The last row: the keys, and what waits on the person elsewhere at its right.
// `keysRow` gives them with the key for the lens or without it, and with their
// words or compact: the lens goes first, then the words, as the width needs.
// In a window too short for the row under the line, what is wrong takes the
// keys' place.
export function lastRow(keysRow: (lens: boolean, compact: boolean) => Part[], compose: Compose | undefined, foot: Foot | undefined, notice: string | undefined, cols: number, look: Look): Part[] {
  if (compose?.status?.tone === 'alert' && foot && !foot.status) return [['  '], [safe(compose.status.text), alertIn(look)]];
  const noticed: Part[] = notice ? [...noticeParts(notice, look), [' ']] : [];
  const used = (parts: Part[]) => parts.reduce((sum, [text]) => sum + columns(text), 0);
  const full = keysRow(true, false);
  const noticeWidth = noticed.length ? 3 + used(noticed) : 0;
  let keys = used(full) + noticeWidth > cols ? keysRow(false, false) : full; // the lens hint is the first to go
  if (used(keys) + noticeWidth > cols) keys = keysRow(false, true);
  return noticed.length && used(keys) + 3 + used(noticed) <= cols ? [...keys, [' '.repeat(cols - used(keys) - used(noticed))], ...noticed] : keys;
}

// Rows drawn as a frame `rows` tall: a window too short for them all loses
// those at the top first, so the line and the keys stay. `cursor` is the
// line's, among the rows, and is kept while it shows. `beside`: the threads'
// panel is at the right of the first `rows` of them, from column `from`, which
// a selection keeps apart from the stream at its left (a pane of its own).
export function framed(parts: Part[][], rows: number, cols: number, cursor?: { x: number; y: number }, beside?: { from: number; rows: number }): TabFrame {
  const cut = Math.max(0, parts.length - rows);
  const out: TabFrame = { rows: [], plain: [], links: [], copy: [] };
  for (const [y, row] of parts.entries()) {
    if (y < cut) continue;
    const { line, plain, links, copy } = paint(row, cols);
    if (beside && y < beside.rows) for (const span of copy) if (span.from >= beside.from) span.pane = 1;
    out.rows.push(line);
    out.plain.push(plain);
    out.links!.push(links);
    out.copy!.push(copy);
  }
  if (cursor && cursor.y >= cut) out.cursor = { x: Math.min(cols - 1, cursor.x), y: cursor.y - cut };
  return out;
}
