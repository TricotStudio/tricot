// Home's conversation in the Tricot tab, drawn (homeStream.ts gathers it,
// chatView.ts lays it out and scrolls it): each item's lines, and the yarn in
// a narrow column at their left.
//
//    │   ── Today ───────────────────────────────────────────
//    │
//    •   Router  agent · 2:15 PM
//    │     I sent it on to Claude, who is on it.
//    │
//    │   ── Since you were last here ────────────────────────
//    │
//    │   ■ Sign-in on mobile · Claude asks you · 2:20 PM
//    │   │ Which tablets: iPads alone, or Android too?
//    │
//    │            ┌─────────────────────────────────────────┐
//    •            │ Fix sign-in on mobile: the button hides │
//    │            └─────────────────────────────────────────┘
//    │                                                2:14 PM
//    ├─╮   ↳ Sign-in on mobile · sent on to Claude  ■ At work
//
// (the person's own message is the one in the box: a bubble on the shade, at the
// right, as the page draws it; where the terminal draws no colour it is headed
// "You" at the left, as below)
//
// Rhythm. Space is the feed's main tool, and one rule (`rhythm`): a blank row
// parts each item from the one before it, a message from the card it was sent
// on with excepted, which sits under it. A day, "Since you were last here" and
// the head of the relays that came while the person was away stand apart, with
// a blank row above and below; the groups of those relays are parted by one,
// each relay in a group is one line. Consecutive messages by the same author,
// under five minutes apart, in one conversation, with nothing written between
// them, are one turn: the later ones have no head and no blank row before
// them, as the page draws a turn. The person's own, each a bubble, are the
// exception: a bubble is as wide as its text, so two of them touching would
// step, and each has its own padding of shade and is parted from the one before
// by a blank row, as the page leaves a small gap. A window too short for all of
// this drops it (`Around.roomy`, chatView.ts): every blank row comes from
// `rhythm` and `face`, and every row of padding on the shade from the bubble's
// layout in `messageLayout`.
//
// What was said is who said it (a name in bold, then "agent" for an agent, and
// where it was asked on its thread's first message, then the time in the
// person's own clock, the day being said between them, all muted); under it,
// its text as a thread's messages are drawn (threadsView.ts messageRows). The
// person's own message has no name, as on the page: it is a bubble, its text on
// the shade at the right of the stream, as wide as its longest row and no more
// than about 70% of it, a row of shade above and below, its time under it (a
// turn's, under its last bubble), and the card it was sent on with under that,
// all at the right. Where the terminal draws no colour there is no shade to make
// a bubble of, and only its place would say whose it is: it keeps a head at the
// left, "You · 2:14 PM", as the others' messages have. A card under an ask names
// the thread it was sent
// on to and its agent (or that its agent took the ask's own thread on), the
// title giving way first, and where its work stands after a square in that
// colour. A relay is led by a square in where its thread stands now and its
// thread's name (a part's card by its number, its page linked), with what it
// says of it, under a bar in the same colour, so it reads as a card and not a
// message: an agent's question in full, the person's answer once there is one,
// work waiting for their review with its summary in full and where the verdict
// is given (the board: a reply here is a plain reply, which leaves it
// waiting), folding to the verdict once there is one, a thread's latest word (a
// reply) in two lines at most, folding as a question does once answered, and so
// an agent's latest word in a pairing, led by the piece and where it is, a
// thread done with the first line of its summary, a card blocked with what
// holds it. Relays that came while the person was away sit under one head, by
// group, one line each, a question in full once chosen. ❯ marks the item
// chosen. Text takes 76 columns at most, however wide the window, and
// everything stops two columns short of the stream's right edge.
//
// The yarn: the conversation's strand runs down the first column, with a
// stitch at each message. Each thread an agent owns has a lane beside it, in
// the colour of where its work stands, which knits off the conversation's at
// the card that sent it on (├─╮), stitches into each of its relays (•) and is
// tied off with a knot (●) where its work was done; a strand still at work
// runs to the foot, and one begun before the first item runs from the top.
// The lanes are core/homeConversation.ts's, by when each ran. A stream too
// narrow for them, or for the lanes it has, keeps one column of marks beside
// the conversation's strand instead: where a thread knits off, a relay and a
// knot, each in its colour.
//
// Colours (palette.ts): names, titles and text are the terminal's own ink; what
// is about them (a time, who it went to, a description) is muted, and hints and
// the dots between words are faint. Colour means where work stands (the status
// colours, a square, a bar, a lane) or what waits on the person (alert), or
// what is new since they looked (fresh), and ❯ is Tricot's own violet; the
// shade is the person's own words'. Where the terminal draws no colour
// (NO_COLOR), there is none: the yarn, the squares and the bars are plain
// characters, each lane's character saying where its work stands (| at work or
// done, ! waiting on a person or their review, : not started), and bold and dim
// carry the rest.
//
// What a selection copies of an item (tabView.ts Copy) is its words: a head, a
// message's text as it was written (a list's bullets and a code block's text
// included, a wrapped row carrying on the one before), a card's title and whom
// it went to, a relay's head and what it says, the time under a bubble. Not
// the yarn, the ❯, a square, a bar, a divider, the state a card shows beside
// its title or the hint under a review.
import { samePerson } from '../../core/format';
import type { ChatPlace } from '../../core/chatStream';
import { answeredWords, earlierWords, firstLine, ownName, relayWords, sentStateWords, verdictWords, type Strand, type StrandTone } from '../../core/homeConversation';
import { columns, fit } from './strip';
import { and, ink, inkOr, shade, toneSgr, type Look } from './palette';
import { BOLD, DIM, copied, cutParts, onBand, type Part } from './tabView';
import type { Divider, HomeMark, StreamItem } from './homeStream';
import { EDGE, MEASURE, messageRows, mutedSgr, reactionsLine, safe, type CardLink } from './threadsView';

// The terminal's look and the page's status colours are the palette's (palette.ts).
export type { Colours, Look } from './palette';
export { toneSgr } from './palette';

type Tone = StrandTone | 'blocked';

const FANCY = { trunk: '│', stitch: '•', branch: '├', across: '─', knit: '╮', knot: '●', mark: '╴', square: '■', card: '↳', rule: '─', check: '✓ ' };
const PLAIN = { trunk: '|', stitch: '*', branch: '+', across: '-', knit: '.', knot: 'o', mark: '-', square: '', card: '->', rule: '-', check: '' };
const glyphsOf = (look: Look) => (look.colours === 'none' ? PLAIN : FANCY);

// A lane in plain characters says where its work stands.
const PLAIN_LANE: Record<Tone, string> = { working: '|', waiting: '!', review: '!', todo: ':', done: '|', blocked: '!' };

// Where a review's verdict is given: on the board, as the terminal has no buttons and a reply is a plain one.
export const REVIEW_HINT = 'Approve it or send it back on the board: a reply here leaves it waiting.';

// The time in the person's own clock: "2:14 PM", or "14:14".
export const clock = (iso: string): string => new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

// ---- looks -------------------------------------------------------------------------------

// What waits on the person (the alert colour), bold: a question, a review. Bold alone where there is no colour.
const needsYou = (look: Look): string => and(BOLD, ink('alert', look))!;

// ❯ before the item chosen, in Tricot's own violet.
const markOf = (selected: boolean, look: Look): Part => (selected ? ['❯ ', and(BOLD, ink('brand', look))] : ['  ']);

// The columns parts take.
const used = (parts: Part[]) => parts.reduce((sum, [text]) => sum + columns(text), 0);

// ---- the person's own messages ------------------------------------------------------------

// The person's own message is a bubble: its text on the shade at the right, with no name, as the page draws it. Where
// the terminal draws no colour there is no shade to make a bubble of, and only its place would say whose it is: it
// keeps a head at the left ("You · 2:14 PM"), as the others' messages have. Whether `item` is drawn as a bubble.
export const isBubble = (item: StreamItem, me: string, look: Look): boolean => shade(look) !== undefined && item.author.kind === 'human' && samePerson(item.author.name, me);

// A bubble is at most this share of the stream, as the page's is of its column.
const BUBBLE_SHARE = 0.7;

// ---- the feed's rhythm ----------------------------------------------------------------------

// Consecutive messages by one author this close, with nothing between them, are one turn.
export const TURN_MS = 5 * 60_000;

// How an item sits among those around it.
export interface Around {
  gap: boolean; // a blank row parts it from the item before
  follows: boolean; // it carries on the turn of the item before: no head
  leads: boolean; // the item after carries on its turn
  roomy: boolean; // the window has room for the rows of space round dividers and on the shade
}

// An item alone: no neighbours.
export const ALONE: Around = { gap: false, follows: false, leads: false, roomy: true };

const isMessage = (item: StreamItem): boolean => !item.home || item.home.kind === 'said';
const placeKey = (place: ChatPlace): string => (place.kind === 'board' ? `pin:${place.pin.id}` : `${place.kind}:${place.id}`);

// Whether `item` carries on the turn the item `before` it is in: both messages, of one author in one conversation, close
// in time, with nothing written between them, and the later one needing no head of its own (where it was asked, or
// whom it was said to, which a head says). A message still on its way (`going`, by key) never does: it says "sending…"
// where its time would be, and with no head of its own it would have nowhere to.
export function carriesOn(before: StreamItem | undefined, item: StreamItem, going: ReadonlySet<string> = new Set()): boolean {
  if (!before || !isMessage(before) || !isMessage(item) || item.before?.length || going.has(item.key)) return false;
  if (item.home?.kind === 'said' && item.home.tag) return false;
  if (item.author.kind !== before.author.kind || !samePerson(item.author.name, before.author.name)) return false;
  if (item.said !== before.said || placeKey(item.place) !== placeKey(before.place)) return false;
  return Math.abs(Date.parse(item.at) - Date.parse(before.at)) < TURN_MS;
}

// Whether a blank row parts `item` from the one before it: always, but where it belongs with it: the card under the
// message it was sent on with, a later message of one turn (but a bubble, which is parted from the bubble before it so
// that two of different widths do not touch), and the relays of one group of those that came while the person was
// away, which are a line each.
function parted(before: StreamItem | undefined, item: StreamItem, follows: boolean, bubble: boolean): boolean {
  if (!before || (follows && !bubble)) return false;
  const home = item.home;
  if (home?.kind === 'sent') return false;
  if (home?.kind === 'relay' && home.stacked && !item.before?.length && before.home?.kind === 'relay' && before.home.stacked) return false;
  return true;
}

// How `item` sits between `before` and `after`: the one rule of the feed's rhythm, for the layout to lay each item out by.
// `bubble`: it is the person's own, drawn as a bubble (`isBubble`). `going`: the keys of the messages on their way.
export function rhythm(before: StreamItem | undefined, item: StreamItem, after: StreamItem | undefined, roomy: boolean, bubble = false, going: ReadonlySet<string> = new Set()): Around {
  const follows = carriesOn(before, item, going);
  return { follows, leads: after !== undefined && carriesOn(item, after, going), gap: roomy && parted(before, item, follows, bubble), roomy };
}

// What is before an item's own rows: the blank row that parts it from the item before, and what is written before it,
// a day, where the person was last here and the head of the relays that came while they were away standing apart, with
// a blank row after each; a group's label stays with its relays, and after the head's blank row.
function face(item: StreamItem, { gap, roomy }: Around): (Divider | 'gap')[] {
  const out: (Divider | 'gap')[] = gap ? ['gap'] : [];
  for (const divider of item.before ?? []) {
    out.push(divider);
    if (roomy && divider.kind !== 'group') out.push('gap');
  }
  return out;
}

// ---- an item's lines --------------------------------------------------------------------

// An item's lines, and the line of them the yarn's stitch, knot or knit is on: its head, or the first line of its text
// where it has none.
export interface ItemLines {
  lines: Part[][];
  head: number;
}

// A square in a tone's colour, then a space: none in plain characters.
function square(tone: Tone, look: Look): Part[] {
  const g = glyphsOf(look);
  return g.square ? [[g.square, toneSgr(tone, look)], [' ']] : [];
}

// A rule across the stream with a label in it: "── Today ────…", the rule and the label in their own looks.
function ruled(label: string, width: number, rule: string | undefined, words: string | undefined, look: Look): Part[] {
  const g = glyphsOf(look);
  const lead = `  ${g.rule.repeat(2)} `;
  return [[lead, rule], [label, words], [` ${g.rule.repeat(Math.max(0, width - EDGE - columns(lead) - columns(label) - 1))}`, rule]];
}

function dividerRow(divider: Divider, width: number, look: Look): Part[] {
  const room = Math.max(1, width - EDGE);
  if (divider.kind === 'day') return cutParts(ruled(divider.label, width, inkOr('rule', look, DIM), mutedSgr(look), look), room);
  if (divider.kind === 'since') return cutParts(ruled('Since you were last here', width, ink('fresh', look), inkOr('fresh', look, BOLD), look), room);
  if (divider.kind === 'away') {
    const [from, to] = [clock(divider.from), clock(divider.to)];
    const when = from === to ? from : `${from} – ${to}`;
    return cutParts([[`  ${divider.head}`, BOLD], [` · ${when}`, mutedSgr(look)]], room);
  }
  return cutParts([[`  ${divider.label} · ${divider.count}`, divider.needsYou ? needsYou(look) : mutedSgr(look)]], room);
}

// The rows before an item's own: the blank rows and the dividers `face` lists.
const faceRows = (item: StreamItem, around: Around, width: number, look: Look): Part[][] => face(item, around).map((entry) => (entry === 'gap' ? [] : dividerRow(entry, width, look)));

// The parts of a row at the right of `room` columns.
const atRight = (parts: Part[], room: number): Part[] => [[' '.repeat(Math.max(0, room - used(parts)))], ...parts];

// What heads a message: its author's name, "agent" for an agent, the words that say where it was asked or whom it was
// said to, and when.
export interface MessageHead {
  name: string;
  agent: boolean;
  words: string[];
  when: string;
}

function headParts(head: MessageHead, mark: Part, look: Look): Part[] {
  const quiet = mutedSgr(look);
  return [mark, copied(head.name, BOLD), ...(head.agent ? [copied('  agent', quiet)] : []), ...head.words.map((words): Part => copied(` · ${words}`, quiet)), copied(` · ${head.when}`, quiet)];
}

export interface MessageInput {
  width: number;
  me: string;
  sending: boolean; // on its way: its time says so
  selected: boolean;
  look: Look;
  card?: CardLink;
  around?: Around;
}

// A message, others' or the person's own, as the feed draws it (a thread picked's too): its blank row and dividers, then
// the person's own as a bubble on the shade (`isBubble`), else a head and its text under it, and its reactions.
export function messageLayout(item: StreamItem, head: MessageHead, { width, me, sending, selected, look, card, around = ALONE }: MessageInput): ItemLines {
  const before = faceRows(item, around, width, look);
  const mark = markOf(selected, look);
  const edge = Math.max(1, width - EDGE); // the stream's right edge: nothing is drawn past it
  const bg = shade(look);

  if (bg !== undefined && isBubble(item, me, look)) {
    // As the page draws it: no name, the text on the shade at the right, as wide as its longest row, its time under it.
    // Each bubble of a turn has its own padding of shade, and the blank row between two of them is `rhythm`'s; the turn's
    // one time is under its last.
    const widest = Math.min(edge, Math.max(12, Math.floor(edge * BUBBLE_SHARE)));
    const rows = messageRows(item.body, undefined, width, me, card, item.images, { look, onShade: true, indent: 1, room: Math.max(1, Math.min(MEASURE, widest - 2)) });
    const size = Math.min(edge, Math.max(3, ...rows.map(used)) + 1); // one column of padding after the longest row
    const left = edge - size;
    const padded = around.roomy; // a row of shade above and under the text
    const fill = (row: Part[]): Part[] => onBand(row, bg, size);
    // It has no head, so ❯ goes just before its first row.
    const text = rows.map((row, i): Part[] => (i === 0 && selected && left >= 2 ? [[' '.repeat(left - 2)], mark, ...fill(row)] : [[' '.repeat(left)], ...fill(row)]));
    const pad: Part[] = [[' '.repeat(left)], [' '.repeat(size), bg]];
    const when: Part[][] = !around.leads || sending ? [atRight([copied(head.when, mutedSgr(look))], edge)] : [];
    const reacted = reactionsLine(item.reactions, me, edge, look, 0);
    return { lines: [...before, ...(padded ? [pad] : []), ...text, ...(padded ? [pad] : []), ...when, ...(reacted ? [atRight(reacted, edge)] : [])], head: before.length + Number(padded) };
  }

  // Others', and the person's own where there is no shade: a head, then its text under it at the indent. A later message
  // of a turn has no head, and takes the mark on its first row.
  const headless = around.follows && selected ? mark : undefined;
  const rows = [...(around.follows ? [] : [cutParts(headParts(head, mark, look), edge)]), ...messageRows(item.body, item.reactions, width, me, card, item.images, { look, mark: headless })];
  return { lines: [...before, ...rows], head: before.length };
}

export interface HomeLineInput {
  width: number;
  me: string;
  sending: boolean; // on its way: its time says so
  selected: boolean;
  look: Look;
  card?: CardLink;
  around?: Around; // how it sits among the items round it: none, on its own
}

// An item's lines: what is written before it, then the item.
export function homeLines(item: StreamItem, input: HomeLineInput): Part[][] {
  return homeLayout(item, input).lines;
}

// An item's lines and the line of them its yarn is stitched at.
export function homeLayout(item: StreamItem, input: HomeLineInput): ItemLines {
  const { width, me, sending, selected, look, around = ALONE } = input;
  const home = item.home!;
  const room = Math.max(1, width - EDGE);
  const mark = markOf(selected, look);
  const quiet = mutedSgr(look);
  const g = glyphsOf(look);
  if (home.kind === 'said') {
    const head: MessageHead = { name: item.author.kind === 'human' && samePerson(item.author.name, me) ? 'You' : safe(item.author.name), agent: item.author.kind === 'agent', words: home.tag ? [safe(home.tag)] : [], when: sending ? 'sending…' : clock(item.at) };
    return messageLayout(item, head, input);
  }
  const lines = faceRows(item, around, width, look);
  const headAt = lines.length;
  if (home.kind === 'sent') {
    // The ask's own thread is named by the ask above it, so its card says who took it on; a thread it was sent on to, by its
    // title and its agent. The title gives way before the agent does. The card of the person's own bubble is at the right.
    const agent = home.to.owner ? ownName(safe(home.to.owner)) : undefined;
    const right = home.mine && shade(look) !== undefined;
    const lead: Part[] = right ? [[`${g.card} `, quiet]] : [mark, ['  '], [`${g.card} `, quiet]];
    const needs = home.tone === 'waiting' || home.tone === 'review';
    // The card is copied as its title and who it went to: where its work stands is a mark beside them, as the square is.
    const state: Part[] = [['  '], ...square(home.tone, look), [sentStateWords(home.tone), needs ? needsYou(look) : toneSgr(home.tone, look)]];
    const words = home.taken && agent ? `Taken on by ${agent}` : safe(shownOf(item));
    // Where there is no room for both, the title keeps the room and who it went to goes, so where its work stands shows.
    const sentTo: Part[] = home.taken || !agent ? [] : [copied(` · sent on to ${agent}`, quiet)];
    const rowIn = (columnsLeft: number): Part[] => {
      const by = columnsLeft - used(lead) - used(state) - used(sentTo) >= Math.min(12, columns(words)) ? sentTo : [];
      return cutParts([...lead, copied(fit(words, Math.max(4, columnsLeft - used(lead) - used(state) - used(by)))), ...by, ...state], columnsLeft);
    };
    const row = rowIn(room);
    if (!right) return { lines: [...lines, row], head: headAt };
    // At the right, ❯ takes the two columns before it, which a row that fills the room keeps by being cut shorter.
    if (!selected) return { lines: [...lines, atRight(row, room)], head: headAt };
    const marked = used(row) + 2 <= room ? row : rowIn(Math.max(1, room - 2));
    return { lines: [...lines, [[' '.repeat(Math.max(0, room - 2 - used(marked)))], mark, ...marked]], head: headAt };
  }
  return relayLayout(item, home, lines, input);
}

// A relay: a card of its own. Its head says where its thread stands, in a square of that colour; what it says is under a
// bar in the same colour.
function relayLayout(item: StreamItem, home: Extract<HomeMark, { kind: 'relay' }>, before: Part[][], { width, me, selected, look, card }: HomeLineInput): ItemLines {
  const { relay, stacked, link } = home;
  const room = Math.max(1, width - EDGE);
  const mark = markOf(selected, look);
  const quiet = mutedSgr(look);
  const g = glyphsOf(look);
  const tone: Tone = relay.tone;
  const linked = (text: string): Part => (link ? [text, BOLD, link, 'text'] : copied(text, BOLD));
  const title: Part[] = [...(relay.label ? [linked(`${safe(relay.label)} `)] : []), linked(safe(relay.title))];
  const asking = relay.kind === 'question' && relay.needsYou;
  const replied = relay.kind === 'reply' && !relay.answer;
  const answered = (relay.kind === 'question' && !relay.needsYou) || (relay.kind === 'reply' && Boolean(relay.answer));
  const reviewing = relay.kind === 'review' && relay.needsYou;
  const verdict = relay.kind === 'review' ? verdictWords(relay, me) : undefined;
  const when: Part = copied(` · ${clock(relay.at)}`, quiet);
  const dot: Part = copied(' · ', DIM);
  const blocked = (text: string): Part => copied(text, and(BOLD, toneSgr('blocked', look)));
  // What is under the head, after a bar `depth` columns in: its text, drawn as a message's, in its room, and the hint or the words that fold it.
  const bar = (depth: number): Part[] => [[' '.repeat(depth)], [`${g.trunk} `, toneSgr(tone, look)]];
  const under = (depth: number, rows: Part[][]): Part[][] => rows.map((row) => [...bar(depth), ...row]);
  const said = (depth: number, text: string, reactions = item.reactions): Part[][] => under(depth, messageRows(text, reactions, width - depth - 2, me, card, undefined, { look, indent: 0 }));
  const line = (depth: number, parts: Part[]): Part[][] => [cutParts([...bar(depth), ...parts], room)];
  const lines: Part[][] = [...before];
  if (stacked) {
    // One line: what it is, when, and what it says, which is cut first; a question or a review chosen shows in full under it.
    const what: Part[] = asking
      ? [dot, copied('Asks: ', needsYou(look)), copied(safe(firstLine(relay.body)))]
      : reviewing
        ? [dot, copied('Waits for your review: ', needsYou(look)), copied(safe(firstLine(relay.body)))]
        : relay.kind === 'blocked'
          ? [dot, blocked('Blocked: '), copied(safe(firstLine(relay.body)))]
          : verdict
            ? [copied(` · ${safe(verdict)}`, quiet)]
            : answered
              ? [copied(` · ${safe(answeredWords(relay, me))}`, quiet)]
              : replied
                ? [dot, copied(safe(firstLine(relay.body)))]
                : [copied(` · ${safe(firstLine(relay.body))}`, quiet)];
    const at = lines.length;
    lines.push(cutParts([mark, ['  '], ...square(tone, look), ...title, when, ...what], room));
    if ((asking || reviewing) && selected) lines.push(...said(4, relay.body));
    if (replied && selected) lines.push(...shortRows(relay.body, width, me, look, card, bar(4)));
    if (reviewing && selected) lines.push(...line(4, [[REVIEW_HINT, DIM]]));
    return { lines, head: at };
  }
  const words = relayWords(relay);
  const earlier: Part[] = replied && relay.earlier ? [copied(` · ${earlierWords(relay)}`, quiet)] : [];
  const sgr = asking || reviewing ? needsYou(look) : relay.kind === 'blocked' ? toneSgr('blocked', look) : quiet;
  const at = lines.length;
  lines.push(cutParts([mark, ...square(tone, look), ...title, dot, copied(words, sgr), when, ...earlier], room));
  if (replied) lines.push(...shortRows(relay.body, width, me, look, card, bar(2)));
  else if (asking || reviewing) {
    lines.push(...said(2, relay.body));
    if (reviewing) lines.push(...line(2, [[REVIEW_HINT, DIM]]));
  } else if (verdict) lines.push(...line(2, [copied(`${g.check}${safe(verdict)}`, DIM, g.check.length)]));
  else if (answered) lines.push(...line(2, [copied(`${g.check}${safe(answeredWords(relay, me))}`, DIM, g.check.length)]));
  else lines.push(...line(2, [copied(safe(firstLine(relay.body)), relay.kind === 'done' ? quiet : undefined)]));
  return { lines, head: at };
}

// A thread's latest word, in two lines at most under `lead`, the second ending in … where the thread holds more.
function shortRows(body: string, width: number, me: string, look: Look, card: CardLink | undefined, lead: Part[]): Part[][] {
  const room = Math.max(1, width - used(lead));
  const rows = messageRows(body, undefined, room, me, card, undefined, { look, indent: 0 }).filter((row) => row.some(([text]) => text.trim()));
  if (rows.length <= 2) return rows.map((row) => [...lead, ...row]);
  const second = cutParts(rows[1], Math.max(1, Math.min(MEASURE, room - EDGE) - 2));
  const last: Part[] = second.map(([text]) => text).join('').endsWith('…') ? second : [...second, [' …', DIM]];
  return [rows[0], last].map((row) => [...lead, ...row]);
}

// The title of the thread a card leads to, as its place names it.
const shownOf = (item: StreamItem): string => (item.place.kind === 'thread' ? item.place.title : '');

// ---- the yarn ---------------------------------------------------------------------------

// A strand beside the conversation: its lane, its tone, and the items it runs
// from (where it knits off; -1 above the first) and to (where it is tied off;
// Infinity while its work goes on).
interface YarnStrand {
  id: string;
  lane: number;
  tone: StrandTone;
  start: number;
  end: number;
}

export interface HomeYarn {
  lanes: number;
  strands: YarnStrand[];
}

// Where each strand runs among the items: from the card that sent its thread
// on (or the first item said after it began), to its thread's Done (or the
// first item after its work was done).
export function homeYarn(items: readonly StreamItem[], strands: readonly Strand[], lanes: ReadonlyMap<string, number>): HomeYarn {
  const laid: YarnStrand[] = [];
  for (const strand of strands) {
    const lane = lanes.get(strand.id);
    if (lane === undefined) continue;
    let start = items.findIndex((item) => item.home?.kind === 'sent' && item.home.to.id === strand.id);
    if (start < 0) start = !items.length || strand.from < items[0].at ? -1 : items.findIndex((item) => item.at >= strand.from);
    if (start < 0 && items.length && strand.from >= items[0].at) start = items.length; // begun after the last: not in sight yet
    let end = Infinity;
    if (strand.to) {
      const knot = items.findIndex((item) => item.home?.kind === 'relay' && item.home.relay.kind === 'done' && item.home.relay.thread?.id === strand.id);
      const after = items.findIndex((item, i) => i >= start && item.at >= strand.to!);
      end = Math.max(start, knot >= 0 ? knot : after >= 0 ? after : items.length - 1);
    }
    laid.push({ id: strand.id, lane, tone: strand.tone, start, end });
  }
  return { lanes: laid.length ? Math.max(...laid.map((s) => s.lane)) + 1 : 0, strands: laid };
}

// From this many columns of stream a lane each shows; and the yarn takes a quarter of it at most.
export const LANES_FROM = 60;

// The columns the yarn takes of a stream `width` wide, and whether it shows a lane each: the conversation's strand, then
// a lane each, or a column of marks.
export function yarnWidth(yarn: HomeYarn | undefined, width: number): { width: number; full: boolean } {
  if (!yarn) return { width: 0, full: false };
  if (!yarn.lanes) return { width: 3, full: true };
  const full = width >= LANES_FROM && 3 + 2 * yarn.lanes <= Math.floor(width / 4);
  return { width: full ? 3 + 2 * yarn.lanes : 4, full };
}

type Cell = [text: string, sgr?: string];

// What a strand draws in its lane on line `line` of item `index`, whose head is line `head`.
function laneAt(strand: YarnStrand, item: StreamItem, index: number, line: number, head: number): 'lane' | 'knit' | 'knot' | 'stitch' | undefined {
  if (index < strand.start || index > strand.end) return undefined;
  if (index === strand.start && index === strand.end) return line === head ? (Number.isFinite(strand.end) ? 'knot' : 'knit') : line > head && !Number.isFinite(strand.end) ? 'lane' : undefined;
  if (index === strand.start) return line < head ? undefined : line === head ? 'knit' : 'lane';
  if (index === strand.end) return line < head ? 'lane' : line === head ? 'knot' : undefined;
  const relay = item.home?.kind === 'relay' && (item.home.relay.thread?.id ?? item.home.relay.pairing?.thread) === strand.id && item.home.relay.kind !== 'done';
  return relay && line === head ? 'stitch' : 'lane';
}

// The yarn's cells beside line `line` of item `index`, whose stitch is on line `head` (ItemLines), `full` with a lane
// each, else a column of marks.
export function yarnParts(yarn: HomeYarn, items: readonly StreamItem[], index: number, line: number, head: number, full: boolean, look: Look): Part[] {
  const g = glyphsOf(look);
  const item = items[index];
  const width = full ? (yarn.lanes ? 3 + 2 * yarn.lanes : 3) : yarn.lanes ? 4 : 3;
  const cells: Cell[] = Array.from({ length: width }, () => [' ']);
  const said = line === head && item.home?.kind === 'said';
  cells[1] = said ? [g.stitch] : [g.trunk, DIM];
  const glyph = (strand: YarnStrand, what: 'lane' | 'knit' | 'knot' | 'stitch'): Cell => {
    const sgr = toneSgr(what === 'knot' ? 'done' : strand.tone, look);
    if (what === 'lane') return [look.colours === 'none' ? PLAIN_LANE[strand.tone] : g.trunk, sgr];
    return [what === 'knit' ? g.knit : what === 'knot' ? g.knot : g.stitch, sgr];
  };
  if (full) {
    for (const strand of yarn.strands) {
      const what = laneAt(strand, item, index, line, head);
      if (what) cells[3 + 2 * strand.lane] = glyph(strand, what);
    }
    // Where a thread knits off: from the conversation's strand across to its lane, under any lane that runs between.
    for (const strand of yarn.strands) {
      if (strand.start !== index || line !== head) continue;
      const col = 3 + 2 * strand.lane;
      cells[1] = [g.branch, DIM];
      for (let x = 2; x < col; x++) if (cells[x][0] === ' ') cells[x] = [g.across, toneSgr(strand.tone, look)];
    }
  } else if (line === head) {
    // A column of marks: where a thread knits off, a relay, and a knot.
    const home = item.home;
    const knitting = yarn.strands.find((s) => s.start === index);
    const tied = yarn.strands.find((s) => s.end === index && Number.isFinite(s.end));
    if (knitting && home?.kind === 'sent') {
      cells[1] = [g.branch, DIM];
      cells[2] = [g.mark, toneSgr(knitting.tone, look)];
    } else if (tied) cells[2] = [g.knot, toneSgr('done', look)];
    else if (home?.kind === 'relay') cells[2] = [g.stitch, toneSgr(home.relay.tone, look)];
  }
  return cells.map(([text, sgr]) => (sgr ? [text, sgr] : [text]));
}
