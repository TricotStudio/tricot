// The Tricot tab, drawn: the board and where it runs, each agent and
// what it is doing, the requests for permission waiting with their keys,
// and the board's latest activity, in the rows above the strip.
//
//    ▀█▀ █▀▄ █ █▀▀ █▀█ ▀█▀   Tricot roadmap
//     █  █▀▄ █ █▄▄ █▄█  █    http://127.0.0.1:4545
//
//    Your agents
//      1 Claude   Running npm test                          1 min 12 s
//      2 Codex    Listening on the board
//
//    Waiting for your OK
//      Claude wants to run a command in tricot:
//        rm -rf dist && npm run build
//        "Rebuild the web bundle after the CSS change"
//      Allow    Allow for this session  ❯ Deny  (←→ Enter, or y/s/n)
//
//    Lately on the board
//      Sam commented on the page "Sketch"                 2 min ago
//
//    o open the board · t threads · a add an agent · x stop one · q quit
//
// (In a window under 68 columns the keys are fewer words: o open · t threads · a add · x stop · q quit.)
//
// A request's answers are a row of choices, one highlighted (❯ and bold):
// the arrows move it, Enter answers with it, and the letters y, s and n
// answer at once. It starts on Deny, so a stray Enter never allows a command.
// Each choice has a slot of two columns before its words for the ❯, so the
// words stay where they are as the highlight moves. "Allow for this session"
// is there only where the request offers it. Where the row doesn't fit, it
// drops its hint, then the arrows for another request, and then says
// "Session" in place of "Allow for this session", before it cuts a choice. A request this terminal can't
// read yet has no choices, only the one key that asks to be let in.
//
// The first two rows are the TRICOT wordmark (wordmark.ts draws it, knitted
// up a stitch at a time as the switcher opens; tricotTab.ts says when), the
// board's title bold beside its top row and Tricot's address dim beside its
// bottom row, each cut to fit. The rest is drawn below them as usual, losing
// its least important rows first. A window too narrow or short for it, or
// with no room for both its rows, has the one-line header in its place:
//
//    Tricot · Tricot roadmap                         http://127.0.0.1:4545
//
// "t" swaps all of this for the chat with the board's threads in a panel
// beside it, which chatView.ts and threadsView.ts draw (tricotTab.ts picks
// which of the two to draw).
//
// "x" asks before it hangs one up, with the same pair every yes-or-no question
// of the tab is (the highlighted one has ❯ before it and is bold):
//
//    Stop Codex?    Yes  ❯ No  (←→ Enter, or y/n)
//
// A browser or terminal asking to act for the person comes before all else, as a box
// in the alert colour (plain + - | where the terminal draws no colour): which one asks
// and the code the person checks against the browser's (wrapped, never cut), and what
// y and n do:
//
//    ╭─ A browser wants to act for you ──────────────────────────╮
//    │ Chrome on macOS · code 4271                                │
//    │ Allow it only if the browser you're using shows 4271: it   │
//    │ can then do all you do in Tricot.                          │
//    │ Yes  ❯ No  y allows · n denies · ←→ Enter · Esc later      │
//    ╰────────────────────────────────────────────────────────────╯
//
// The same box is drawn in the chat (admissionRows), just above its line, whether the line is empty or has a message
// typed on it (its keys row then says "Esc clears the line, then y or n"). A browser this terminal can't answer, as it isn't let in, has no code
// to show: the box says so, and that y lets this terminal in, after which it shows the code to allow it with in a
// browser that is let in:
//
//    ╭─ A browser wants to act for you ──────────────────────────╮
//    │ Safari on macOS                                            │
//    │ This terminal isn't let in, so it can't answer. Allow it   │
//    │ in a browser you've already let in, or let this terminal   │
//    │ in to answer from here.                                    │
//    │ y lets this terminal in · Esc later                        │
//    ╰────────────────────────────────────────────────────────────╯
//
// "a" lists every agent Tricot knows that isn't running, one to a row, with
// a few words after one that can't be started now. One row is highlighted
// (❯ and bold): the arrows move it, Enter picks it, and the numbers 1 to 9
// pick a row at once (a row past the ninth has no number). "x" lists the
// agents that are running the same way, each with its number from "Your
// agents":
//
//    Add which agent?   ↑↓ move · Enter pick · Esc cancel
//      1  Claude Code
//     ❯ 2  Codex
//      3  OpenCode    not installed
//      4  Gemini CLI  connect it first
//
//    Stop which agent?  ↑↓ move · Enter pick · Esc cancel
//     ❯ 1  Claude
//      2  Codex
//
// /add and /stop typed in the chat draw these same lists, and the question
// after them, at the chat's foot in place of its keys (tricotTab.ts).
//
// Every size gets what fits: each row has a priority, and the rows kept are
// the most important ones, in their order (a short window loses the blank
// rows, then the activity, then all but the first lines of a long
// command, which says how many more it has). The keys stay on the last row.
// A list taller than the window keeps its question on top and scrolls, so
// the highlighted row is always in view.
//
// What agents sent is shown as plain text, exactly: a control character is
// shown as its picture (␛), never sent to the terminal.
//
// What a selection copies of a frame (select and copy) is said row by row, in
// its `copy`, by the parts the rows are drawn from: a part is text (Part copy)
// where it is words a person would want pasted, never where it is a glyph, a
// bar, padding, a divider or a key, and paint (below) turns the text of a row
// into the columns to copy. The drawing is the same with or without it.
import { approvalAction, approvalText, questionsOf, type Approval, type ApprovalReplyBehavior } from '../../core/approvals';
import type { AdmissionView, SealedAdmissionView } from '../../core/seats';
import type { BoardEvent } from '../../core/types';
import { and, ink, inkOr, type Look } from './palette';
import { columns, fit, type AgentDoing, type Tone } from './strip';

export type TabPrompt =
  | { kind: 'keys' } // the tab's own keys
  | { kind: 'add'; choices: { name: string; note?: string }[]; at: number } // `at`: the row highlighted, from 0
  | { kind: 'stop'; choices: { number: number; name: string }[]; at: number }
  | { kind: 'confirm-stop'; name: string; yes: boolean }; // `yes`: Yes is the one highlighted

// The answers to a request: allow it once, for the session, or deny it; and for an agent's question, which is
// answered on the board, to leave it to the agent's terminal.
export type ApprovalChoice = 'allow' | 'session' | 'deny' | 'terminal';

export interface TabView {
  title?: string; // the board's
  url: string; // Tricot's address
  connected: boolean; // to the board's stream
  agents: { number: number; name: string; doing: AgentDoing }[];
  approvals: Approval[]; // waiting, oldest first
  selected: number; // the one the keys answer
  choice?: ApprovalChoice; // the one highlighted in its row of answers (deny: none)
  sending?: ApprovalReplyBehavior; // its answer is on its way
  reason?: string; // denying it: the reason typed so far
  activity: BoardEvent[]; // newest first
  // A browser or terminal asking to act for the person, for this terminal to answer.
  admission?: AdmissionView & { sending?: boolean; allow?: boolean }; // `allow`: Yes is the one highlighted
  // One this terminal can't answer, as it isn't let in: that it asks, and no code; shown in place of `admission`.
  sealedAdmission?: SealedAdmissionView;
  // This terminal as one of the person's seats: let in, or the code it asks with.
  seat?: { seated: boolean; code?: string; asking?: boolean };
  prompt: TabPrompt;
  note?: { text: string; tone: Tone }; // what the last key did
  quitting?: boolean;
  wordmark?: Part[][]; // its two rows, the title and address beside them, in place of the one-line header (wordmark.ts)
  now: number;
}

export interface TabFrame {
  rows: string[]; // each as written from the row's first column, colours and all
  plain: string[]; // the same as text
  cursor?: { x: number; y: number }; // from 0; shown only while a reason is typed
  links?: FrameLink[][]; // each row's links, where a click opens one (T36)
  copy?: CopySpan[][]; // each row's text, as a selection copies it; none: each row copied whole
}

// What a selection copies of a row (select and copy): the columns, from 0,
// `to` not included, of text a person would want pasted (no gutter, bar,
// glyph or padding), the pane they are in (0, the default, the main column;
// 1 the threads panel beside it), and how the row carries on the one before
// when both are one line of text wrapped: ' ' where the wrap took a space,
// '' where it broke a word. With no join it starts a new line. A row whose
// list is empty has no text to copy and stands for a blank line between text
// (a blank row, a divider, a bubble's padding, the keys): one in a copy,
// however many such rows run together, and none at its start or end; a row
// with no list is copied whole.
export interface CopySpan {
  from: number;
  to: number;
  pane?: number;
  join?: '' | ' ';
}

// A link on a row: its columns, from 0, `to` not included, and where it goes.
export interface FrameLink {
  from: number;
  to: number;
  url: string;
}

// The link at a cell of a frame, from 0, if one is drawn there.
export const linkAt = (frame: TabFrame, x: number, y: number): string | undefined => frame.links?.[y]?.find((l) => x >= l.from && x < l.to)?.url;

// Looks, as SGR parameters: the terminal's own colours, bold and dim, and the
// palette's inks (palette.ts) for a terminal's `Look`. Where the terminal
// draws no colour (NO_COLOR) an ink gives way to bold or dim, so a row still
// says what it means.
export const BOLD = '1';
export const DIM = '2';
export const mutedIn = (look: Look): string => inkOr('muted', look, DIM); // what is about the words: a time, a description, a hint
export const alertIn = (look: Look): string => inkOr('alert', look, BOLD); // what waits on the person, said as a whole
export const brandIn = (look: Look): string => and(BOLD, ink('brand', look))!; // Tricot's own marks: the prompt, the chosen row's ❯

// `link`: where a click on it goes (FrameLink); it is drawn underlined.
// `copy`: what a selection does with it (Copy); none, it is left out of what is copied. `skip`: its first columns
// that aren't text, the indentation its string carries, so drawing needs no part of its own for it.
export type Part = [text: string, sgr?: string, link?: string, copy?: Copy, skip?: number];

// What a selection does with a part (select and copy). A part with none is not copied: a glyph, a bar, padding, a
// key. `text` is words a person would want pasted, which start a line of their own; `wrap` and `break` are words that
// carry on the row before, which was one line of text the drawing wrapped: `wrap` where the wrap dropped a space,
// `break` where it cut inside a word. Only the first text of a row says it.
export type Copy = 'text' | 'wrap' | 'break';

// A part of text a selection copies, after `skip` columns of indentation.
export const copied = (text: string, sgr?: string, skip = 0, copy: Copy = 'text'): Part => (skip ? [text, sgr, undefined, copy, skip] : [text, sgr, undefined, copy]);

// The spaces at the end of a text, one column each.
function trailingSpaces(text: string): number {
  let n = 0;
  while (n < text.length && text.charCodeAt(text.length - 1 - n) === 32) n++;
  return n;
}

// One row: the parts, cut to the width, the rest erased, where its links are, and the columns a selection copies of it.
// The text parts that follow one another, with only spaces between them, are one span, and the spaces that end
// the row's text are not in it: a row's padding is never copied.
export function paint(parts: Part[], width: number): { line: string; plain: string; links: FrameLink[]; copy: CopySpan[] } {
  let line = '';
  let plain = '';
  let used = 0;
  const links: FrameLink[] = [];
  const copy: CopySpan[] = [];
  let open: CopySpan | undefined; // the span the text so far ends, which only spaces have followed: more text goes on it
  let indent: number | undefined; // where spaces of the text's own (a nested item's indentation) began, for the text after them
  for (const [text, sgr, link, mark, skip] of parts) {
    const room = width - used;
    if (room <= 0) break;
    const shown = fit(text, room);
    const looks = link ? (sgr ? `${sgr};4` : '4') : sgr;
    line += `\x1b[0${looks ? `;${looks}` : ''}m${shown}`;
    plain += shown;
    const wide = columns(shown);
    if (link && wide) links.push({ from: used, to: used + wide, url: link });
    if (wide) {
      const spaces = mark ? trailingSpaces(shown) : 0;
      if (mark && spaces === wide) indent ??= used;
      else if (mark) {
        if (open) open.to = used + wide - spaces;
        else {
          open = { from: indent ?? used + Math.min(skip ?? 0, wide), to: used + wide - spaces };
          if (mark !== 'text') open.join = mark === 'wrap' ? ' ' : '';
          copy.push(open);
        }
        indent = undefined;
      } else if ((open || indent !== undefined) && shown.trim()) {
        // A glyph or a word of the drawing's own: the text before it is done, and so is any indentation that led to it.
        open = undefined;
        indent = undefined;
      }
    }
    used += wide;
  }
  return { line: used < width ? `${line}\x1b[0m\x1b[K` : `${line}\x1b[0m`, plain, links, copy };
}

// Where the web addresses in a text are, by character, and each whole.
export function webAddresses(text: string): FrameLink[] {
  const found: FrameLink[] = [];
  for (const match of text.matchAll(/\bhttps?:\/\/[^\s<>"'`]+/gi)) {
    // A sentence's end, or a bracket that closes around it, isn't the address's: taken off its end, each character once,
    // with the brackets counted once, so a long run of them costs its length.
    const whole = match[0];
    const count = (ch: string) => whole.split(ch).length - 1;
    const left = { ')': count('('), ']': count('[') };
    const right = { ')': count(')'), ']': count(']') };
    let end = whole.length;
    for (;;) {
      while (end > 0 && '.,;:!?*_'.includes(whole[end - 1])) end--;
      const closing = whole[end - 1];
      if ((closing !== ')' && closing !== ']') || left[closing] >= right[closing]) break;
      right[closing]--;
      end--;
    }
    const url = whole.slice(0, end);
    if (/^https?:\/\/[^/?#\s]/i.test(url)) found.push({ from: match.index!, to: match.index! + url.length, url });
  }
  return found;
}

// A row on a background (an SGR one, "48;5;235"), across `width` columns:
// each part keeps its own looks on it, and spaces on it fill the rest, as
// paint erases the rest of a row with the terminal's own background.
// With no background (where the terminal draws no colour) it is the row as it is.
export function onBand(parts: Part[], background: string | undefined, width: number): Part[] {
  const cut = cutParts(parts, width);
  if (!background) return cut;
  const used = cut.reduce((sum, [text]) => sum + columns(text), 0);
  const fill: Part[] = used < width ? [[' '.repeat(width - used), background]] : [];
  return [...cut.map(([text, sgr, link, copy, skip]): Part => (copy ? [text, sgr ? `${sgr};${background}` : background, link, copy, skip] : link ? [text, sgr ? `${sgr};${background}` : background, link] : [text, sgr ? `${sgr};${background}` : background])), ...fill];
}

// Parts at the left and at the right of one row; the right ones go first
// when there isn't room for both with a gap.
function spread(left: Part[], right: Part[], width: number, gap = 3): Part[] {
  const used = (parts: Part[]) => parts.reduce((sum, [text]) => sum + columns(text), 0);
  const rightWidth = used(right);
  if (!right.length || used(left) + gap + rightWidth > width) {
    // The left alone, unless it can be cut to leave the right some room.
    const room = width - rightWidth - gap;
    if (!right.length || room < Math.min(24, used(left))) return left;
    return [...cutParts(left, room), [' '.repeat(gap)], ...right];
  }
  return [...left, [' '.repeat(width - used(left) - rightWidth)], ...right];
}

export function cutParts(parts: Part[], room: number): Part[] {
  const out: Part[] = [];
  let left = room;
  for (const [text, sgr, link, copy, skip] of parts) {
    if (left <= 0) break;
    const shown = fit(text, left);
    out.push(copy ? [shown, sgr, link, copy, skip] : link ? [shown, sgr, link] : [shown, sgr]);
    left -= columns(shown);
  }
  return out;
}

// Words from the board on one line: control characters out.
export const oneLine = (text: string) => text.replace(/[\u0000-\u001f\u007f-\u009f]+/g, ' ').trim();

// What an agent sent, shown as itself: tabs as spaces, and each control
// character (and a direction override, which could hide what follows) as a
// picture of it, so nothing it sent reaches the terminal as a command.
export function asSent(line: string): string {
  return line
    .replace(/\t/g, '  ')
    .replace(/[\u0000-\u001f]/g, (c) => String.fromCharCode(0x2400 + c.charCodeAt(0)))
    .replace(/\u007f/g, '␡')
    .replace(/[\u0080-\u009f‎‏‪-‮⁦-⁩]/g, '�');
}

const lowerFirst = (text: string) => (/^[A-Z][a-z]/.test(text) ? text[0].toLowerCase() + text.slice(1) : text);
const upperFirst = (text: string) => (text ? text[0].toUpperCase() + text.slice(1) : text);

// "just now", "2 min ago", "3 h ago", "2 d ago".
export function ago(at: string, now: number): string {
  const seconds = Math.max(0, (now - Date.parse(at)) / 1000);
  if (!Number.isFinite(seconds) || seconds < 45) return 'just now';
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  return `${Math.round(hours / 24)} d ago`;
}

// "Claude wants to run a command in tricot"
export function wantsTo(approval: Approval): string {
  if (approval.sealed) return waitingFor(approval);
  const asked = questionsOf(approval);
  if (asked) return `${who(approval)} asks you ${asked.length === 1 ? 'a question' : `${asked.length} questions`}`;
  return `${who(approval)} wants to ${lowerFirst(oneLine(approvalAction(approval)))}`;
}

// "Claude is waiting for your OK": all a terminal that isn't a seat reads of it.
const waitingFor = (approval: Approval) => `${who(approval)} is waiting for your OK`;
const who = (approval: Approval) => `${oneLine(approval.agent)}${approval.role ? ` (${oneLine(approval.role)} subagent)` : ''}`;

// The columns between the wordmark and the title and address beside it.
const BESIDE_GAP = 3;

// The same board header above the status view and conversations.
export function tabHeader(view: Pick<TabView, 'title' | 'url' | 'connected' | 'wordmark'>, cols: number, room: number): Part[][] {
  const title = view.title ? oneLine(view.title) : undefined;
  // The address opens the board when clicked (tricotTab.ts).
  const address: Part[] = [[view.url, DIM, view.url, 'text'], ...(view.connected ? [] : [copied(' · connecting…', DIM)])];
  if (view.wordmark && room >= view.wordmark.length) {
    const width = Math.max(...view.wordmark.map(partsWidth));
    const words: Part[][] = [title ? [copied(title, BOLD)] : [], address];
    return view.wordmark.map((mark, i) => {
      const beside = words[i] ?? [];
      return beside.length ? [...mark, [' '.repeat(width - partsWidth(mark) + BESIDE_GAP)] as Part, ...cutParts(beside, cols - width - BESIDE_GAP - 1)] : mark;
    });
  }
  return [spread([copied(' Tricot', BOLD, 1), ...(title ? [copied(' · '), copied(title, BOLD)] : [])], [...address, [' ']], cols, 2)];
}

interface Row {
  parts: Part[];
  priority: number;
  command?: number; // the command's line, from 0
}

// A tone's look: the alert colour, dim, or the terminal's own.
const toneOf = (tone: Tone, look: Look) => (tone === 'alert' ? alertIn(look) : tone === 'quiet' ? DIM : undefined);

// What the last key did, on as many rows as it takes, to a few: above the keys
// here, and at the chat's foot for what a command typed there did (tricotTab.ts).
export function noteRows(note: { text: string; tone: Tone }, cols: number, look: Look = PLAIN_LOOK): Part[][] {
  return wrap(oneLine(note.text), Math.max(10, cols - 2), NOTE_ROWS).map(({ text, copy }): Part[] => [copied(` ${text}`, toneOf(note.tone, look), 1, copy)]);
}

// The look rows are drawn in where none is said: the 256 colours, on a dark background.
const PLAIN_LOOK: Look = { colours: '256', light: false };

// The question a browser or terminal asking to act for the person puts, as a box, which the status view and the chat both
// draw: bordered, in the alert colour (the palette's, for what waits on the person), so it stands apart from what is said
// around it, with plain + - | where the terminal draws no colour. Each row has the priority the status view keeps it by (a
// short window loses the lowest first; the chat keeps the rows of 99 whatever its room, and drops the rest in the same
// order). Whole where this terminal answers it, with the browser's name and the code to check; for one it can't answer,
// as it isn't let in, that, and what to do instead. `typed`: a message is being typed on the chat's line, which has the
// keys, so only its keys row changes, to say how to reach them (the box stays where it is, as the line is typed on).
export interface AdmissionRow {
  parts: Part[];
  priority: number;
}

// "Esc later": what leaves it for now, after the Yes and No of a question this terminal answers.
const LATER: Part[][] = [[['  '], ['Esc later', DIM]]];

// What the box's keys row says of y and n, by how much room it has.
const ANSWER_KEYS: Part[][] = [[['  '], ['y allows · n denies · ←→ Enter · Esc later', DIM]], [['  '], ['y/n · ←→ Enter · Esc later', DIM]], ...LATER];

// What ends a keys row of a question this terminal can't answer, set off by " · " as the keys of the other are: "Esc
// later", or, while a message is typed on the chat's line, which has the keys, that Esc clears the line first.
const sealedEnds = (typed: boolean): Part[][] => (typed ? [[[' · ', DIM], ['Esc clears the line first', DIM]], [[' · ', DIM], ['Esc first', DIM]]] : [[[' · ', DIM], ['Esc later', DIM]]]);

// The keys row while a message is typed on the chat's line: the keys are the line's, so it says how to reach them, in as
// many words as the row takes.
function typedKeys(then: string, inner: number): Part[] {
  const said = [`Esc clears the line, then ${then}`, `Esc, then ${then}`].find((text) => columns(text) <= inner) ?? `Esc, then ${then}`;
  return [[said, DIM]];
}

export function admissionRows(view: Pick<TabView, 'admission' | 'sealedAdmission' | 'seat'>, cols: number, look: Look = PLAIN_LOOK, typed = false): AdmissionRow[] {
  const asking = view.admission;
  const sealed = view.sealedAdmission;
  if (!asking && !sealed) return [];
  const rows: AdmissionRow[] = [];
  const g = look.colours === 'none' ? { tl: '+', tr: '+', bl: '+', br: '+', h: '-', v: '|' } : { tl: '╭', tr: '╮', bl: '╰', br: '╯', h: '─', v: '│' };
  const edge = ink('alert', look); // none where the terminal draws no colour: what is bold stays bold
  const inner = Math.max(8, cols - 6); // the text's width: a column of margin each side, the border and a space
  // The title in the top border: "╭─ A browser wants to act for you ───────╮".
  const title = fit(`${(asking ?? sealed)!.kind === 'terminal' ? 'A terminal' : 'A browser'} wants to act for you`, Math.max(4, inner - 2));
  rows.push({ priority: 99, parts: [[' '], [`${g.tl}${g.h} `, edge], copied(title, and(BOLD, edge)!), [` ${g.h.repeat(Math.max(1, cols - 7 - columns(title)))}${g.tr}`, edge]] });
  // One row inside it, padded to the border.
  const inside = (priority: number, parts: Part[]) => {
    const cut = cutParts(parts, inner);
    rows.push({ priority, parts: [[' '], [g.v, edge], [' '], ...cut, [' '.repeat(Math.max(0, inner - partsWidth(cut)) + 1)], [g.v, edge]] });
  };
  // A sentence on as many rows as it takes, to a few.
  const said = (priority: number, text: string, sgr: string | undefined, most = 3) => {
    for (const { text: row, copy } of wrap(text, inner, most)) inside(priority, [copied(row, sgr, 0, copy)]);
  };
  if (asking) {
    const who = asking.kind === 'terminal' ? 'terminal' : 'browser';
    // Which one is asking, and the code to check it by: wrapped, never cut.
    for (const { text, copy } of wrap(`${oneLine(asking.label)} · code ${asking.code}`, inner, 3)) inside(99, [copied(text, BOLD, 0, copy)]);
    said(98, `Allow it only if the ${who} you're using shows ${asking.code}: it can then do all you do in Tricot.`, DIM);
    if (asking.first) said(97, "It would be the first: from then on, only what you've let in can let others in.", DIM, 2);
    inside(99, asking.sending ? [['Answering…', DIM]] : typed ? typedKeys('y or n', inner) : fitOne(yesNo(asking.allow === true), ANSWER_KEYS, inner));
  } else if (sealed) {
    const seat = view.seat;
    for (const { text, copy } of wrap(oneLine(sealed.label), inner, 2)) inside(99, [copied(text, BOLD, 0, copy)]);
    said(99, "This terminal isn't let in: it can't answer.", undefined);
    if (seat?.code) {
      // Asked already: the code to allow this terminal with, as a request for permission this terminal can't read says it.
      said(99, `Allow this terminal in a browser you've let in: it shows code ${seat.code}.`, undefined);
      inside(99, fitOne([['Waiting for you there…', DIM]], sealedEnds(typed), inner));
      said(60, 'No browser let in at hand? Stop Tricot and run tricot access revoke: it lets them all go, and the next browser is let in as the first was.', DIM);
    } else {
      said(98, "Allow it in a browser you've already let in, or let this terminal in.", undefined);
      inside(99, seat?.asking ? fitOne([['Asking…', DIM]], sealedEnds(typed), inner) : typed ? typedKeys('y lets this terminal in', inner) : fitOne([['y', BOLD], [' lets this terminal in']], sealedEnds(false), inner));
    }
  }
  rows.push({ priority: 99, parts: [[' '], [`${g.bl}${g.h.repeat(inner + 2)}${g.br}`, edge]] });
  return rows;
}

// The rows of that question that fit `room` rows, a sentence or a row at a time, the lowest priority lost first, in their
// order: those of 99 (the box, what it names and its keys) stay whatever the room, and no row of a lower one stays that
// would leave a higher one out.
export function admissionFoot(rows: AdmissionRow[], room: number): Part[][] {
  const kept = new Set<number>();
  let used = 0;
  for (const priority of [...new Set(rows.map((row) => row.priority))].sort((a, b) => b - a)) {
    const count = rows.filter((row) => row.priority === priority).length;
    if (priority < 99 && used + count > room) break;
    kept.add(priority);
    used += count;
  }
  return rows.filter((row) => kept.has(row.priority)).map((row) => row.parts);
}

export function renderTab(view: TabView, cols: number, rows: number, look: Look = PLAIN_LOOK): TabFrame {
  const alert = ink('alert', look); // none where the terminal draws no colour: what is bold stays bold
  const alertBold = and(BOLD, alert)!;
  const body: Row[] = [];
  const add = (priority: number, parts: Part[], more: Partial<Row> = {}) => body.push({ parts, priority, ...more });
  const blank = (priority: number) => add(priority, []);
  const toneSgr = (tone: Tone) => toneOf(tone, look);
  let cursorRow: { index: number; x: number } | undefined;

  // ---- the keys, and what the last one did: the last rows, always (the rest has the rows above them)
  const footer: Part[][] = view.note ? noteRows(view.note, cols, look) : [];
  footer.push(...promptRows(view, rows, cols));
  const room = Math.max(0, rows - footer.length);

  // ---- the board and where it runs: beside the wordmark, one to a row, where both its rows fit; else on one row
  for (const [i, row] of tabHeader(view, cols, room).entries()) add(100 - i * 0.01, row);
  blank(70);

  // ---- a browser or terminal asking to act for the person: first, as it waits on a keypress
  const asked = admissionRows(view, cols, look);
  if (asked.length) {
    for (const row of asked) add(row.priority, row.parts);
    blank(46);
  }

  // ---- the agents (a heading goes before the rows under it, never without them)
  add(89.9, [copied(' Your agents', BOLD, 1)]);
  const nameWidth = Math.max(0, ...view.agents.map((a) => columns(oneLine(a.name))));
  for (const [i, agent] of view.agents.entries()) {
    const name = oneLine(agent.name);
    const left: Part[] = [copied(`   ${agent.number} `, undefined, 3), copied(name + ' '.repeat(nameWidth - columns(name) + 3), agent.doing.tone === 'quiet' ? DIM : undefined), copied(upperFirst(agent.doing.words), toneSgr(agent.doing.tone))];
    add(90 - i * 0.01, spread(left, agent.doing.lasted ? [copied(agent.doing.lasted, DIM), [' ']] : [], cols));
  }
  if (!view.agents.length) add(89, [copied('   None yet: a adds one.', DIM, 3)]);
  blank(45);

  // ---- the requests waiting
  const waiting = view.approvals;
  if (!waiting.length) {
    add(81, [copied(' Waiting for your OK', BOLD, 1)]);
    add(80, [copied('   Nothing is waiting for you.', DIM, 3)]);
  } else {
    add(95, [copied(' Waiting for your OK', alertBold, 1), ...(waiting.length > 1 ? [copied(` · ${waiting.length}`, alert)] : [])]);
    const selected = Math.min(Math.max(0, view.selected), waiting.length - 1);
    for (const [i, approval] of waiting.entries()) {
      const several = waiting.length > 1;
      if (i !== selected) {
        add(58 - i * 0.01, [copied(`   ${wantsTo(approval)}`, DIM, 3)]);
        continue;
      }
      if (approval.sealed) {
        add(95, [[several ? ' › ' : '   ', alert], copied(`${waitingFor(approval)}.`, BOLD)]);
        if (view.seat?.code) {
          add(94, [copied(`     Allow this terminal in Tricot's page, in a browser you've let in: it shows code ${view.seat.code}.`, undefined, 5)]);
          add(93, [copied('     Waiting for you there…', DIM, 5)]);
        } else {
          add(94, [copied("     This terminal can't see what it asks until you let it answer for you.", DIM, 5)]);
          add(95, view.seat?.asking ? [['   Asking…', DIM]] : [['   '], ['[y]', BOLD], [' let this terminal answer for you'], ...(several ? ([['   '], ['↑↓', BOLD], [' another']] as Part[]) : [])]);
        }
        continue;
      }
      add(95, [[several ? ' › ' : '   ', alert], copied(`${wantsTo(approval)}:`, BOLD)]);
      const { text, more } = textOf(approval);
      const lines = text.split(/\r\n|\r|\n/);
      // Its keys never show without the start of what they answer.
      for (const [n, line] of lines.entries()) add(n === 0 ? 95 : n < 6 ? 60 - n * 0.01 : 30 - n * 0.0001, [copied(`     ${asSent(line)}`, undefined, 5)], { command: n });
      for (const line of more) add(55, [copied(`     ${asSent(line)}`, DIM, 5)]);
      if (approval.description?.trim()) add(55, [copied(`     “${oneLine(approval.description)}”`, DIM, 5)]);
      if (view.reason !== undefined) {
        add(96, [[`   Tell ${oneLine(approval.agent)} why (optional; it reads this). `], ['Enter', BOLD], [' deny · '], ['Esc', BOLD], [' back']]);
        const room = Math.max(1, cols - 6);
        const typed = view.reason.replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ');
        const shown = columns(typed) < room ? typed : `…${tail(typed, room - 2)}`;
        cursorRow = { index: body.length, x: 5 + columns(shown) };
        add(96, [['   › ', alert], copied(shown)]);
      } else if (view.sending) {
        add(95, [[`   ${view.sending === 'allow' ? 'Allowing' : view.sending === 'terminal' ? 'Leaving it to the terminal' : 'Denying'}…`, DIM]]);
      } else {
        add(95, answerRow(approval, view.choice ?? 'deny', several, cols));
      }
    }
  }
  blank(45);

  // ---- the board's latest activity
  if (view.activity.length) {
    add(39.9, [copied(' Lately on the board', BOLD, 1)]);
    for (const [i, event] of view.activity.entries()) {
      const words = `${oneLine(event.actor.name)} ${oneLine(event.summary)}`;
      add(i < 3 ? 40 - i * 0.01 : 20 - i * 0.01, spread([copied(`   ${words}`, undefined, 3)], [copied(ago(event.at, view.now), DIM), [' ']], cols));
    }
    blank(44);
  }

  // Keep the rows that matter most, in their order.
  const order = body.map((row, index) => ({ row, index })).sort((a, b) => b.row.priority - a.row.priority || a.index - b.index);
  const kept = new Set(order.slice(0, room).map((o) => o.index));
  // Trailing blank rows are no use: the footer is apart from the rest anyway.
  let shown = body.filter((_, index) => kept.has(index));
  const commandRows = body.filter((row) => row.command !== undefined).length;
  const commandShown = shown.filter((row) => row.command !== undefined);
  if (commandShown.length === 1 && commandRows > 1) {
    // Only its first line has room: it says how many more there are after it.
    const hidden = commandRows - 1;
    commandShown[0].parts = [...commandShown[0].parts, [`  … ${hidden} more line${hidden === 1 ? '' : 's'}`, DIM]];
  } else if (commandShown.length && commandShown.length < commandRows) {
    const last = commandShown[commandShown.length - 1];
    const hidden = commandRows - commandShown.length + 1;
    last.parts = [[`     … ${hidden} more line${hidden === 1 ? '' : 's'}`, DIM]];
  }
  const cursorAt = cursorRow && kept.has(cursorRow.index) ? shown.indexOf(body[cursorRow.index]) : -1;
  while (shown.length && !shown[shown.length - 1].parts.length) shown = shown.slice(0, -1);

  const out: TabFrame = { rows: [], plain: [], links: [], copy: [] };
  const push = (parts: Part[]) => {
    const { line, plain, links, copy } = paint(parts, cols);
    out.rows.push(line);
    out.plain.push(plain);
    out.links!.push(links);
    out.copy!.push(copy);
  };
  for (const row of shown) push(row.parts);
  while (out.rows.length < room) push([]);
  for (const parts of footer.slice(-rows)) push(parts);
  out.rows = out.rows.slice(0, rows);
  out.plain = out.plain.slice(0, rows);
  out.links = out.links!.slice(0, rows);
  out.copy = out.copy!.slice(0, rows);
  if (cursorAt >= 0 && cursorRow) out.cursor = { x: Math.min(cols - 1, cursorRow.x), y: cursorAt };
  return out;
}

// The last `room` columns of a string.
export function tail(text: string, room: number): string {
  const chars = [...text];
  let out = '';
  for (let i = chars.length - 1; i >= 0; i--) {
    if (columns(chars[i] + out) > room) break;
    out = chars[i] + out;
  }
  return out;
}

// The last rows: the keys, or the question one of them asks (the add and stop
// lists are one row to an agent, the rest are one row), in `room` rows at most.
// The chat draws the lists and the question at its foot too, for /add and
// /stop typed there (tricotTab.ts).
export function promptRows(view: Pick<TabView, 'prompt' | 'quitting'>, room: number, cols: number): Part[][] {
  const key = (k: string, words: string): Part[] => [[k, BOLD], [` ${words}`]];
  const sep: Part = [' · '];
  if (view.quitting) return [[[' Closing the agents…', DIM]]];
  switch (view.prompt.kind) {
    case 'add': {
      const { choices, at } = view.prompt;
      if (!choices.length) return [[[' Every agent is running. '], ['Esc', BOLD], [' back']]];
      const width = Math.max(...choices.map((choice) => columns(oneLine(choice.name))));
      const rows = choices.map((choice, i) => {
        const name = oneLine(choice.name);
        // Only the numbers 1 to 9 pick a row: a row past the ninth has none.
        return listRow(i === at, i < 9 ? `${i + 1}` : ' ', `${name}${' '.repeat(width - columns(name))}`, choice.note ? ([['  '], [oneLine(choice.note), DIM]] as Part[]) : []);
      });
      return listRows(' Add which agent?   ', rows, at, room, cols);
    }
    case 'stop': {
      const { choices, at } = view.prompt;
      if (!choices.length) return [[[' No agent is running. '], ['Esc', BOLD], [' back']]];
      const width = Math.max(...choices.map((choice) => `${choice.number}`.length));
      const rows = choices.map((choice, i) => listRow(i === at, `${choice.number}`.padStart(width), oneLine(choice.name), []));
      return listRows(' Stop which agent?  ', rows, at, room, cols);
    }
    case 'confirm-stop': {
      const question: Part = [` Stop ${oneLine(view.prompt.name)}?`];
      const pair = yesNo(view.prompt.yes);
      const hint: Part[][] = [[['  '], ['(←→ Enter, or y/n)', DIM]]];
      const one: Part[] = [question, ['  '], ...pair];
      if (partsWidth(one) <= cols) return [fitOne(one, hint, cols)];
      return [[question], fitOne([[' '], ...pair], hint, cols)];
    }
    default: {
      // In words where they fit, and in fewer where they don't, so "q quit" stays in a narrow window.
      const keys = (words: [string, string][]): Part[] => [[' '], ...words.flatMap(([k, what], i) => (i ? [sep, ...key(k, what)] : key(k, what)))];
      const full = keys([['o', 'open the board'], ['t', 'threads'], ['a', 'add an agent'], ['x', 'stop one'], ['q', 'quit']]);
      return [columns(full.map(([text]) => text).join('')) <= cols ? full : keys([['o', 'open'], ['t', 'threads'], ['a', 'add'], ['x', 'stop'], ['q', 'quit']])];
    }
  }
}

const partsWidth = (parts: Part[]) => parts.reduce((sum, [text]) => sum + columns(text), 0);

// The row with the first of these endings that fits the width, or as it is.
function fitOne(row: Part[], endings: Part[][], cols: number): Part[] {
  const ending = endings.find((e) => partsWidth([...row, ...e]) <= cols);
  return ending ? [...row, ...ending] : row;
}

// One choice of a row, the highlighted one with ❯ before it and bold.
const choicePart = (label: string, on: boolean): Part => [`${on ? '❯' : ' '} ${label}`, on ? BOLD : undefined];

// "  Yes  ❯ No": the pair every yes-or-no question has.
export const yesNo = (yes: boolean): Part[] => [choicePart('Yes', yes), ['  '], choicePart('No', !yes)];

// The choices of a request the person can answer: their words, and the words
// where the row is too narrow for them.
const CHOICES: Record<ApprovalChoice, [string, string]> = {
  allow: ['Allow', 'Allow'],
  session: ['Allow for this session', 'Session'],
  deny: ['Deny', 'Deny'],
  terminal: ['Leave it to the terminal', 'Terminal'],
};

// What a request can be answered with, in the order they are drawn. A question is answered on the board, where
// its options are (there is nothing to allow here, and the board refuses it): here it can be left to the terminal.
export const choicesOf = (approval: Approval): ApprovalChoice[] =>
  questionsOf(approval) ? ['terminal', 'deny'] : approval.forSession?.length ? ['allow', 'session', 'deny'] : ['allow', 'deny'];

// What the request shows: what the agent sent, as sent; a question as its words, and where it is answered.
function textOf(approval: Approval): { text: string; more: string[] } {
  const asked = questionsOf(approval);
  if (!asked) return approvalText(approval);
  return {
    text: asked.map((q) => q.question).join('\n'),
    more: [...asked.map((q) => `${q.multiSelect ? 'Any of' : 'One of'}: ${q.options.map((o) => o.label).join(' · ')}`), 'Answer it on the board, which has its options; here you can leave it to the terminal or deny it.'],
  };
}

// The keys that answer, as the row hints them.
const keysOf = (offered: ApprovalChoice[]) => (offered.includes('terminal') ? 'l/n' : offered.includes('session') ? 'y/s/n' : 'y/n');

// "Allow    Allow for this session  ❯ Deny  (←→ Enter, or y/s/n)   ↑↓ another".
function answerRow(approval: Approval, choice: ApprovalChoice, several: boolean, cols: number): Part[] {
  const offered = choicesOf(approval);
  const on = offered.includes(choice) ? choice : 'deny';
  const row = (short: 0 | 1): Part[] => [[' '], ...offered.flatMap((c, i): Part[] => [...(i ? ([['  ']] as Part[]) : []), choicePart(CHOICES[c][short], c === on)])];
  const choices = partsWidth(row(0)) <= cols ? row(0) : row(1);
  const another: Part[] = several ? [['   '], ['↑↓', BOLD], [' another']] : [];
  const hint: Part[] = [['  '], [`(←→ Enter, or ${keysOf(offered)})`, DIM]];
  // Another request's arrows matter more than the hint: the hint goes where it leaves them room.
  const withHint = partsWidth([...choices, ...hint, ...another]) <= cols ? [...choices, ...hint] : choices;
  return partsWidth([...withHint, ...another]) <= cols ? [...withHint, ...another] : withHint;
}

// One row of a list: the highlighted one has ❯ before it and a bold name.
const listRow = (on: boolean, number: string, name: string, after: Part[]): Part[] => [[` ${on ? '❯' : ' '} `, BOLD], [number, BOLD], [`  ${name}`, on ? BOLD : undefined], ...after];

// A list's question with its keys (just Esc where the rest doesn't fit the
// width), then its rows: all of them, or as many as `room` leaves after the
// question, scrolled so the highlighted row is among them.
function listRows(question: string, rows: Part[][], at: number, room: number, cols: number): Part[][] {
  const words = columns(`${question}↑↓ move · Enter pick · Esc cancel`) <= cols;
  const keys: Part[] = words ? [['↑↓', BOLD], [' move · '], ['Enter', BOLD], [' pick · '], ['Esc', BOLD], [' cancel']] : [['Esc', BOLD], [' cancel']];
  const shown = Math.max(0, room - 1);
  const first = rows.length <= shown ? 0 : Math.min(Math.max(0, at - Math.floor(shown / 2)), rows.length - shown);
  return [[[question], ...keys], ...rows.slice(first, first + shown)];
}

// The note's rows: as many as it needs, to this many; what doesn't fit ends
// the last row with an ellipsis, so a note never looks whole when it isn't.
// Each row says how it carries on the one before, for a selection to copy a note
// as the line it was: after a space the wrap dropped, or inside a word it broke.
const NOTE_ROWS = 4;
function wrap(text: string, width: number, rows: number): { text: string; copy: Copy }[] {
  const lines: { text: string; copy: Copy }[] = [];
  let line = '';
  let carry: Copy = 'text'; // how the next row made carries on
  const emit = (row: string, then: Copy) => {
    lines.push({ text: row, copy: carry });
    carry = then;
  };
  for (const word of text.split(/\s+/).filter(Boolean)) {
    let rest = word;
    // A word longer than a row is broken at the row's end.
    while (columns(rest) > width) {
      let head = '';
      for (const ch of rest) {
        if (columns(head + ch) > width) break;
        head += ch;
      }
      if (!head) break;
      if (line) emit(line, 'wrap');
      emit(head, 'break');
      line = '';
      rest = rest.slice(head.length);
    }
    if (!rest) continue;
    if (line && columns(`${line} ${rest}`) > width) {
      emit(line, 'wrap');
      line = rest;
    } else line = line ? `${line} ${rest}` : rest;
  }
  if (line) emit(line, 'text');
  if (lines.length <= rows) return lines;
  const shown = lines.slice(0, rows);
  let last = shown[rows - 1].text;
  while (last && columns(`${last}…`) > width) last = [...last].slice(0, -1).join('').trimEnd();
  shown[rows - 1] = { text: `${last}…`, copy: shown[rows - 1].copy };
  return shown;
}
