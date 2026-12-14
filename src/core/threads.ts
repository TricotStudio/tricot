// Threads: conversations on a board through which people work on the project
// with agents, e.g. "Can we bundle Pi in the app?", each through a lens
// (Legal, Design…) whose brief says how agents answer. Anyone starts one
// with a message, which titles it; agents answer in it. A person's message is
// for the agents it @-mentions, else for the agent its lens is routed to,
// else for any agent, the first to reply answering it, as comment mentions
// work (core/mentions.ts). A person can ask for another lens on one message
// (^Design, core/lensCommand.ts): it answers through that lens instead, and the
// next goes back to the thread's. The board's General thread is where people ask
// from the Board Context. A person can delete a thread once it's done, and
// bring it back (core/deletions.ts). These are the rules for that, and how
// agents read threads.

import { LENSES, lensAsked } from '../../hooks/tricot-lenses.mjs';
import { answerContext, picturePaths, quote, threadDiscussion, type Discussion, type Shown } from './answering';
import type { Reader } from './cardReading';
import { cardOf, cardsOf, findCard, type BoardCard } from './cards';
import { blockLabel } from './canvas';
import { deletedCard } from './deletedCards';
import { deletedLately } from './deletions';
import { doorNote, doorPlace } from './doors';
import { clip, listNames, samePerson, sliceTo } from './format';
import { heldWords } from './agentTalk';
import { addressedTo, agentsIn, asHeard, asksToRun, asksYouToRun, peopleIn, skillCalled, skillInstructionLines, waitingMention, withoutLeadingMentions } from './mentions';
import type { AgentBrowserHalf } from './agents/agent';
import { pageName } from './scratchPad';
import { parentOf } from './lineage';
import { closeSummaryOf, pairingThread, STATUS_WORDS, threadAgent, VERDICT_WORDS } from './roles';
import { threadFile } from './fileThread';
import { blocksGone, blocksWords } from './threadSelection';
import { answeredBy, reactionsLine } from './reactions';
import { refKinds } from './refKinds';
import { answersPerson, mayWait, saidTo, stillAsks, TALK_KINDS, talkOf, type TalkKind } from './talkKinds';
import { threadTopics } from './topics';
import { LIMITS } from './schemas/limits';
import type { Actor, Block, Board, BoardEvent, Comment, FromThread, MessageLens, ScratchPage, Thread, ThreadLens, ThreadMessage, ThreadRef } from './types';
import type { Told } from './words';
import { maySay, type AgentHereNow } from './whoAnswers';

export const THREAD_TEXT_LIMIT = LIMITS.message;
// About two lines in the threads list; a title was cut at 60 before.
export const TITLE_LENGTH = 100;
// get_board lists the latest threads; older ones are a search or get_thread away.
const LISTED = 12;

// Where an agent opens a picture a person sent with a message (ThreadMessage.images): its file's absolute path, which
// only the server knows (store/assets.ts assetPath). This runs in the browser too, so the server hands it in. None for
// an id not shaped as an upload's.
export type PictureAt = (assetId: string) => string | undefined;

// The pictures sent with a message given whole, a line each under it, for an agent to open: none without the server's
// paths, and none for a message the agent's session (`shown`) has read already, as its text is not said again either.
// Ask before answerContext marks the message read. Only an id shaped as an upload's has a line (picturePaths).
export function pictureLines(message: { id: string; images?: string[] }, pictureAt: PictureAt | undefined, shown?: Shown): string[] {
  if (!pictureAt || !message.images?.length || shown?.hasRead(message.id)) return [];
  return picturePaths(message.images, pictureAt).map((at) => `  Image: ${at}`);
}

// A thread's title, from its first message: its first sentence, without the
// mentions it opens with, which only say who it's for, and a tag on one of
// `agents` with them ("@Claude:opus:high", agentTags.ts).
export function threadTitle(text: string, mentions: string[] = [], agents: string[] = []): string {
  const flat = withoutLeadingMentions(text, mentions, agents).replace(/\s+/g, ' ').trim();
  let title = flat.split(/(?<=[.?!])\s/)[0];
  title = title.charAt(0).toUpperCase() + title.slice(1);
  if (title.length <= TITLE_LENGTH) return title;
  const cut = sliceTo(title, TITLE_LENGTH - 1);
  const space = cut.lastIndexOf(' ');
  return `${(space > TITLE_LENGTH / 2 ? cut.slice(0, space) : cut).replace(/[\s,.;:-]+$/, '')}…`;
}

// A thread's title as people see it. One started when titles were cut
// shorter shows as much as a new one would, taken again from its first
// message; any other is as it was made.
export function shownTitle(thread: Pick<Thread, 'title' | 'general' | 'messages'>): string {
  const first = thread.messages[0];
  if (thread.general || !first || !thread.title.endsWith('…')) return thread.title;
  const title = threadTitle(first.body, first.mentions ?? []);
  return title.length > thread.title.length && title.startsWith(thread.title.slice(0, -1)) ? title : thread.title;
}

export function isThreadEvent(event: Pick<BoardEvent, 'type'>): boolean {
  return event.type.startsWith('thread_');
}

// ---- lenses ------------------------------------------------------------------
// What people look at the project through in a thread. General is the
// default: no brief, so agents answer as they would anyway. A lens of one's
// own is a name and a brief. The presets are in hooks/tricot-lenses.mjs, so
// the hook that reads ^Design in an agent's terminal (hooks/tricot-prompt.mjs)
// has the same list, and reads a ^Name the same way as the chat bar does
// (lensAsked, core/lensCommand.ts).

export { LENSES, lensAsked };

export const LENS_NAME_LIMIT = LIMITS.lensName;
export const LENS_BRIEF_LIMIT = LIMITS.lensBrief;

export function presetLens(name: string): { name: string; brief?: string } | undefined {
  return LENSES.find((l) => samePerson(l.name, name.trim()));
}

// A lens as the API takes it: a preset by name, one's own with its brief;
// null for General answered by any agent.
export function lensChoice(name: string, brief: string | undefined, agent: string | undefined): ThreadLens | null {
  const preset = presetLens(name);
  if (preset?.name === 'General' && !agent) return null;
  return { name: preset?.name ?? name, ...(!preset && brief ? { brief } : {}), ...(agent ? { agent } : {}) };
}

export function lensName(thread: Pick<Thread, 'lens'>): string {
  return thread.lens?.name ?? 'General';
}

// Whether two lenses are the same choice: name, brief and routing.
export function sameLens(a: ThreadLens | undefined, b: ThreadLens | undefined): boolean {
  return (a?.name ?? 'General') === (b?.name ?? 'General') && a?.brief === b?.brief && a?.agent === b?.agent;
}

// How a lens is told to agents answering: "Answer through its Legal lens:
// Review…". None for one without a brief.
export function lensNote(thread: Pick<Thread, 'lens'>): string | undefined {
  const lens = thread.lens;
  return lens?.brief ? `Answer through its ${lens.name} lens: ${lens.brief}` : undefined;
}

// The brief a lens carries: its own, or a preset's (a lens on one message is
// kept by its name alone, for a preset). General has none.
export function lensBrief(lens: MessageLens): string | undefined {
  return lens.brief ?? presetLens(lens.name)?.brief;
}

// What a lens asked for on one message (^Design, ThreadMessage.lens) tells
// the agent answering it, in place of the thread's lens: "For this message,
// answer through its Design lens instead of the thread's Legal lens: …". The
// next message goes back to the thread's lens. General asks for none.
export function messageLensNote(thread: Pick<Thread, 'lens'>, message: Pick<ThreadMessage, 'lens'>): string | undefined {
  const lens = message.lens;
  if (!lens) return undefined;
  const brief = lensBrief(lens);
  const threads = thread.lens ? `the thread's ${thread.lens.name} lens` : undefined;
  if (!brief) return `For this message, answer as you see fit${threads ? `, without ${threads}` : ''}.`;
  return `For this message, answer through its ${lens.name} lens${threads ? ` instead of ${threads}` : ''}: ${brief}`;
}

// What a ^Lens on a comment (Comment.lens) tells the agent answering it:
// "Answer this comment through the Design lens: …". Comments have no lens
// of their own to go back to.
export function commentLensNote(comment: Pick<ThreadMessage, 'lens'>): string | undefined {
  const lens = comment.lens;
  const brief = lens && lensBrief(lens);
  return brief ? `Answer this comment through the ${lens!.name} lens: ${brief}` : undefined;
}

// The same, as what follows the words naming a message in a line for agents.
function messageLensLine(thread: Thread, message: ThreadMessage): string {
  const note = messageLensNote(thread, message);
  return note ? ` ${note}` : '';
}

// The agents a message is for: those it @-mentions, else, for a person's
// message that mentions nobody, the thread's owner or the agent its lens is
// routed to, and for another agent's, the thread's owner (core/roles.ts).
export function messageAgents(board: Board, thread: Thread, message: ThreadMessage): string[] {
  const named = agentsIn(board, message.mentions);
  if (named.length || message.mentions?.length) return named;
  if (message.author.kind === 'human') {
    const routed = threadAgent(thread);
    return routed ? [routed] : [];
  }
  return thread.owner && !samePerson(thread.owner, message.author.name) ? [thread.owner] : [];
}

// ---- what a thread led to --------------------------------------------------------
// An agent answering a thread passes its thread_id when it posts a decision,
// plans tasks, adds or updates a block or comments, or names what it made in
// its reply (refs). Each shows in the thread under the reply, as it is now:
// these find it on the board. A card made this way also keeps the thread it
// came from (fromThread).

// A card of a registered kind: its work is named by the kind (`decision`), and `card` reads it (core/cards.ts).
export interface CardWork {
  kind: string;
  card: BoardCard;
}

export type ThreadWork =
  | CardWork
  | { kind: 'block'; block: Block; on?: BoardCard; page?: ScratchPage } // none: on the board context
  | { kind: 'comment'; comment: Comment; on: BoardCard }
  | { kind: 'gone'; ref: ThreadRef }; // a block removed since, or a comment's card gone

export function threadWork(board: Board, ref: ThreadRef): ThreadWork {
  const gone = { kind: 'gone' as const, ref };
  if (ref.kind === 'comment') {
    const on = ref.on ? findCard(board, ref.on) : undefined;
    const comment = on?.comments.find((c) => c.id === ref.id);
    return on && comment ? { kind: 'comment', comment, on } : gone;
  }
  if (ref.kind === 'block') return blockWork(board, ref.id) ?? gone;
  const card = cardOf(board, ref.kind, ref.id);
  return card ? { kind: card.kind.kind, card } : gone;
}

function blockWork(board: Board, id: string): ThreadWork | undefined {
  const here = board.canvas.blocks.find((b) => b.id === id);
  if (here) return { kind: 'block', block: here };
  for (const on of cardsOf(board)) {
    const block = on.canvas.blocks.find((b) => b.id === id);
    if (block) return { kind: 'block', block, on };
  }
  for (const page of board.pages ?? []) {
    const block = page.canvas.blocks.find((b) => b.id === id);
    if (block) return { kind: 'block', block, page };
  }
  return undefined;
}

// Whether a thread shows this already, under a message or waiting for one.
export function showsWork(thread: Thread, ref: ThreadRef): boolean {
  const same = (r: ThreadRef) => r.kind === ref.kind && r.id === ref.id;
  return thread.messages.some((m) => m.refs?.some(same)) || Boolean(thread.pending?.some(same));
}

// Whether an agent is told what a thread led to: a card, a comment on one or a block on a card's canvas only
// where a group offers cards, and a block on the board context only where one offers it.
function workTold(board: Board, ref: ThreadRef, told?: Told): boolean {
  const work = threadWork(board, ref);
  if ('card' in work || work.kind === 'comment') return Boolean(told?.offers('cards'));
  if (work.kind === 'gone') return ref.kind === 'block' || Boolean(told?.offers('cards'));
  if (work.on) return Boolean(told?.offers('cards'));
  return Boolean(work.page) || Boolean(told?.offers('board-context'));
}

// What a thread led to, as agents read it: #57 [id: …] "Which logins?" (open).
function workLine(board: Board, ref: ThreadRef): string {
  const work = threadWork(board, ref);
  if ('card' in work) {
    const { card } = work;
    return `${card.label} [id: ${card.id}] "${clip(card.title, 80)}"${card.statusWords ? ` (${card.statusWords})` : ''}`;
  }
  switch (work.kind) {
    case 'block':
      return `${blockLabel(work.block)} [id: ${work.block.id}] ${work.on ? `on ${work.on.label}'s canvas` : work.page ? `on ${pageName(work.page)}` : 'on the board context'}`;
    case 'comment':
      return `a comment on ${work.on.label}`;
    case 'gone':
      return goneName(board, ref, cardLabel);
  }
}

// How a card of a kind is written by its number (T5, #12), where its kind says.
export type CardLabel = (kind: string, number: number) => string | undefined;

// How agents read a card's number, which the kinds of reference the process was given say (core/refKinds.ts): the
// page asks its registry of reference kinds instead (shared/refKinds.ts), so this stays out of what the page loads.
const cardLabel: CardLabel = (kind, number) => refKinds().label(kind, number);

// What a thread led to that is gone: a card a person deleted, by the number it
// had as `label` writes it; anything else by what it was, a block, a card of a
// kind `label` knows by its name, and any other as a card.
export function goneName(board: Board, ref: ThreadRef, label: CardLabel): string {
  const card = deletedCard(board, ref.id);
  const named = card && label(card.kind, card.number);
  if (named) return `${named}, since deleted`;
  return `a ${ref.kind === 'block' || label(ref.kind, 0) ? ref.kind : 'card'} since removed`;
}

// What a thread led to, in a word or two: #57, T80, note "Where things stand".
export function workName(board: Board, ref: ThreadRef): string {
  const work = threadWork(board, ref);
  if ('card' in work) return work.card.label;
  if (work.kind === 'block') return blockLabel(work.block);
  if (work.kind === 'comment') return `your comment on ${work.on.label}`;
  return goneName(board, ref, cardLabel);
}

// Where a card came from, for the reading of a card by its id (its `fromThread`).
export function fromThreadLine(board: Board, from: FromThread | undefined): string | undefined {
  if (!from) return undefined;
  const thread = board.threads?.find((t) => t.id === from.id);
  if (!thread) return `From thread "${clip(from.title, 60)}", since deleted.`;
  return `From ${named(thread)}: read it with get_thread.`;
}

// ---- who answers ---------------------------------------------------------------

// What a thread waits on from agents: a person's latest message, until the
// agents it's for (messageAgents) write after it or answer it with a 👍 or 👎
// (core/reactions.ts), or for one that's for no agent in particular, until any
// agent does. One that asks only people waits on them, not agents. Of the
// agents' talk to each other (agentTalk.ts), only a coordinator's word to an
// owner answers a person, one who @-mentioned that coordinator: an owner's
// tell or ask to it answers no one's (talkKinds.ts answersPerson).
export interface Waiting {
  message: ThreadMessage;
  agents: string[]; // the agents it's for; none: any agent
}

export function threadWaiting(board: Board, thread: Thread): Waiting | undefined {
  const at = thread.messages.findLastIndex((m) => m.author.kind === 'human');
  if (at < 0) return undefined;
  const message = thread.messages[at];
  const since = thread.messages.slice(at + 1).filter((m) => m.author.kind === 'agent' && answersPerson(m, message));
  const answered = (agent: string) => since.some((m) => samePerson(m.author.name, agent)) || answeredBy(message, agent);
  const agents = messageAgents(board, thread, message);
  if (agents.length) {
    const left = agents.filter((a) => !answered(a));
    return left.length ? { message, agents: left } : undefined;
  }
  const agentAnswered = message.reactions?.some((r) => r.by.kind === 'agent' && answeredBy(message, r.by.name));
  if (peopleIn(board, message.mentions).length || since.length || agentAnswered) return undefined;
  return { message, agents: [] };
}

// Whether a thread waits on this agent: asked of it, or of any agent.
export function waitsOn(waiting: Waiting | undefined, agent: string | undefined): boolean {
  return Boolean(waiting && (waiting.agents.length === 0 || (agent && waiting.agents.some((a) => samePerson(a, agent)))));
}

function who(actor: Actor): string {
  return `${actor.name} (${actor.kind})`;
}

// How a thread is named to agents: thread "Can we bundle Pi?" [thread id: …].
function named(thread: Thread): string {
  return `thread "${clip(thread.title, 60)}" [thread id: ${thread.id}]`;
}

const reply = (thread: Thread) => `reply_in_thread(thread_id: ${thread.id})`;
// How a coordinator answers what a thread's owner asks it (talkKinds.ts): with a steer.
const steer = (thread: Thread) => `steer_thread(thread_id: ${thread.id})`;

// What a message says once its opening mentions are taken off, a tag on one
// with them (agentTags.ts), quoted: for agents other than those it asks.
function said(board: Board, message: ThreadMessage, max = 300): string {
  return `"${clip(withoutLeadingMentions(message.body, message.mentions ?? [], agentsIn(board, message.mentions)), max)}"`;
}

// A message an agent is to answer, after the words naming it: whole, or for
// one its session has read, that it has (answering.ts); and what a tag asks
// of it (mentions.ts asHeard, `kind`: which agent it is).
function heard(board: Board, message: ThreadMessage, viewer: string | undefined, shown: Shown | undefined, kind?: AgentBrowserHalf): { quoted: string; ask: string } {
  const { text, ask } = asHeard(board, { author: message.author, text: message.body, mentions: message.mentions }, viewer, kind);
  return { quoted: quote(text, message.id, shown, 'get_thread'), ask };
}

// The thread's lens, for the General thread what people ask there, and for
// one started from a tab's chat bar what it aims at (doors.ts): what an agent
// answering is told after the message. A session is told it once, and again
// when it changes; it is the thread's heading (answering.ts).
function threadHeading(board: Board, thread: Thread, viewer: string | undefined, told?: Told): string | undefined {
  const notes = [lensNote(thread), thread.general && generalNote(thread, told), doorNote(thread, board, told, viewer)].filter(Boolean);
  return notes.length ? notes.join(' ') : undefined;
}

export function threadAsRead(board: Board, thread: Thread, viewer: string | undefined, told?: Told): Discussion {
  return threadDiscussion(thread, threadHeading(board, thread, viewer, told));
}

function through(board: Board, thread: Thread, viewer: string | undefined, shown?: Shown, told?: Told): string {
  const heading = threadHeading(board, thread, viewer, told);
  return heading && (!shown || shown.heading(`thread:${thread.id}`, heading)) ? ` ${heading}` : '';
}

// What an agent answering a message in a thread needs under its line (answering.ts).
function context(board: Board, thread: Thread, message: ThreadMessage, viewer: string | undefined, shown: Shown | undefined, told?: Told, pictureAt?: PictureAt): string[] {
  return answerContext(threadAsRead(board, thread, viewer, told), message, viewer, shown, pictureAt);
}

// What the General thread aims at, where a group has it (`thread.general`): people ask there from the board context, which a server with none has not.
function generalNote(thread: Thread, told?: Told): string | undefined {
  return told?.line('thread.general', { id: thread.id });
}

// "asked you in thread …: "…". Reply with …", or for a skill request, "asks you
// to run /review in thread …: "args". Run it, then reply with …"; with what a
// tag asks of it (`kind`: which agent it is, mentions.ts taggedAsk). What a
// thread's owner asks its coordinator (talkKinds.ts `asks`) is answered with a
// steer.
function askedYou(board: Board, thread: Thread, message: ThreadMessage, viewer: string | undefined, shown?: Shown, kind?: AgentBrowserHalf, told?: Told): string {
  const { quoted, ask } = heard(board, message, viewer, shown, kind);
  const lens = messageLensLine(thread, message);
  if (asksYouToRun(message.skill, viewer)) return `${asksToRun(message.skill, viewer, `in ${named(thread)}`, reply(thread), 'get_thread')}${ask}${through(board, thread, viewer, shown, told)}${lens}`;
  const answer = talkOf(message)?.asks ? steer(thread) : reply(thread);
  return `asked you in ${named(thread)}${quoted}.${ask} Reply with ${answer}.${through(board, thread, viewer, shown, told)}${lens}`;
}

// What the owner of a thread is told of a steer, after it, and once over the steers at the top of a result: that a
// person's word in the thread wins over it (agentTalk.ts, #23).
export const STEER_RULE = 'Where a steer and what a person said in the thread disagree, follow the person: say in the thread where the two disagree, and ask them.';

// A word for an agent's next call (a coordinator's steer, talkKinds.ts), as the owner it is for reads it in its
// updates: whole, then what to do with it; or, for one its session has read (at the top of a call's result,
// server/mcp/steers.ts), that it has.
function steeredYou(board: Board, thread: Thread, message: ThreadMessage, talk: TalkKind, viewer: string | undefined, shown?: Shown): string {
  const read = shown?.hasRead(message.id);
  return `${talk.words.did} you in ${named(thread)}${heard(board, message, viewer, shown).quoted}.${read ? '' : ` Act on it as you go. ${STEER_RULE}`}`;
}

// The words for its next call that its owner hasn't seen, as they open a call's result in its session
// (server/mcp/steers.ts): each whole, after the coordinator that said it, then what to do with them, once.
export function steersNotice(board: Board, thread: Thread, steers: readonly ThreadMessage[], viewer: string): string {
  const lines = steers.map((message) => `${message.author.name} (coordinator) ${talkOf(message)!.words.did} you in ${named(thread)}${heard(board, message, viewer, undefined).quoted}.`);
  return [...lines, `Act on ${steers.length === 1 ? 'it' : 'them'} as you go. ${STEER_RULE}`].join('\n');
}

function forAnyAgent(board: Board, thread: Thread, message: ThreadMessage, viewer: string | undefined, shown?: Shown, told?: Told): string {
  return `${named(thread)}${heard(board, message, undefined, shown).quoted}. For any agent: the first to reply answers, with ${reply(thread)}.${through(board, thread, viewer, shown, told)}${messageLensLine(thread, message)}`;
}

// People's messages waiting on an agent, for get_board and an agent's
// updates, until one answers: "Sam asked you in thread …", and the lens
// to answer through. One for other agents is theirs, and left out for the
// agent reading it. With the agent's session (`shown`), one it has read says
// so instead of saying it again, and one an update above gave is left out.
// Another agent's message asking the agent reading it waits on it the same
// way, until it writes there or answers it with a 👍 or 👎 (agentAsking). An
// agent that reads only the thread it owns (`reader`, cardReading.ts) is not
// named a message for any agent: it is none of its work.
export function threadsDigest(board: Board, viewer?: string, shown?: Shown, kind?: AgentBrowserHalf, told?: Told, reader: Reader = {}, pictureAt?: PictureAt): string | undefined {
  const lines = (board.threads ?? []).flatMap((thread) => {
    const waiting = threadWaiting(board, thread);
    const fromAgent = viewer ? agentAsking(board, thread, viewer) : undefined;
    const withContext = (message: ThreadMessage, line: string) => [[line, ...pictureLines(message, pictureAt, shown), ...context(board, thread, message, viewer, shown, told, pictureAt)].join('\n')];
    // A word for its next call that opened this call's result is said there alone (server/mcp/steers.ts).
    const talk = fromAgent && talkOf(fromAgent);
    const nextCall = talk?.delivery === 'next-call' ? talk : undefined;
    const agentLine =
      fromAgent && fromAgent !== waiting?.message && !shown?.inThisResult(fromAgent.id) && !(nextCall && shown?.hasRead(fromAgent.id))
        ? nextCall
          ? [[`${fromAgent.author.name} ${steeredYou(board, thread, fromAgent, nextCall, viewer, shown)}`, ...pictureLines(fromAgent, pictureAt, shown)].join('\n')]
          : withContext(fromAgent, `${fromAgent.author.name} ${askedYou(board, thread, fromAgent, viewer, shown, kind, told)}`)
        : [];
    if (!waiting || shown?.inThisResult(waiting.message.id)) return agentLine;
    const { message, agents } = waiting;
    const by = message.author.name;
    if (agents.length === 0) return reader.reads === 'thread' ? agentLine : [...withContext(message, `${by} wrote in ${forAnyAgent(board, thread, message, viewer, shown, told)}`), ...agentLine];
    if (viewer && waitsOn(waiting, viewer)) return [...withContext(message, `${by} ${askedYou(board, thread, message, viewer, shown, kind, told)}`), ...agentLine];
    return viewer ? agentLine : [`${by} asked ${listNames(agents)} in ${named(thread)}: ${said(board, message)}. For ${listNames(agents)} only.`];
  });
  return lines.length ? lines.join('\n') : undefined;
}

// Another agent's latest message in a thread that @-mentions this one and
// waits on it: nothing from it there since, no 👍 or 👎 of its on it, and not
// held by the loop guard (agentTalk.ts). Of the agents' talk, a tell asks
// nothing: it is read once, as told (threadEventLine); an ask waits on no one
// once answered, by the agent it was asked of or a person; and a steer waits
// on its owner no longer once it has seen it (talkKinds.ts).
export function agentAsking(board: Board, thread: Thread, viewer: string): ThreadMessage | undefined {
  const message = waitingMention(thread.messages.filter((m, i) => samePerson(m.author.name, viewer) || mayWait(thread.messages, i, viewer)), viewer);
  if (!message || message.author.kind !== 'agent') return undefined;
  return agentsIn(board, message.mentions).some((a) => samePerson(a, viewer)) ? message : undefined;
}

// What a tell is about and the files it names as touched (agentTalk.ts, topics.ts), after what it says: its topics, and
// the first few files and how many more.
function touched(message: ThreadMessage): string {
  const topics = message.topics?.length ? ` It's about ${listNames(message.topics)}.` : '';
  const files = message.files ?? [];
  if (!files.length) return topics;
  const shown = files.slice(0, TOUCHED_SHOWN);
  const more = files.length - shown.length;
  return `${topics} It touches ${more ? `${shown.join(', ')} and ${more} more` : listNames(shown)}.`;
}
const TOUCHED_SHOWN = 10;

// What one agent told, asked or steered another in a thread (agentTalk.ts),
// as an agent it is not for reads it: news, quoted, that asks nothing of it.
function newsLine(lead: string, board: Board, thread: Thread, message: ThreadMessage, kind: TalkKind, agents: string[]): string {
  return `${lead} ${kind.words.did} ${listNames(agents)} in ${named(thread)}: ${said(board, message)}.${touched(message)} News: it is for ${listNames(agents)}, not you.`;
}

// A thread's event as the agent reading its updates sees it: a message asked
// of it, for another agent, or for any agent while nobody has answered it,
// and a new lens with its brief. None for the rest, which read as logged.
// A message for it comes whole, with what its session (`shown`) needs to
// answer it (answering.ts), and what a tag asks of it (`kind`: which agent it is).
// The agents' talk that waits on no one (a tell, talkKinds.ts) reads as told
// to the agent it is for, asking no reply; what asks a question as asked of it,
// answered with a steer; a word for its next call (a steer) as what it is to
// act on; and every agent it is not for reads a marked message as news
// (agentTalk.ts).
export function threadEventLine(event: BoardEvent, board: Board, viewer: string | undefined, shown?: Shown, kind?: AgentBrowserHalf, told?: Told, pictureAt?: PictureAt): string | undefined {
  const thread = isThreadEvent(event) ? board.threads?.find((t) => t.id === event.itemId) : undefined;
  if (!thread) return undefined;
  const lead = `- (${event.seq}) ${who(event.actor)}`;
  if (event.type === 'thread_lens_changed') {
    const routed = thread.lens?.agent ? ` A person's message there that @-mentions nobody is for ${thread.lens.agent}.` : '';
    return `${lead} ${event.summary} [thread id: ${thread.id}].${through(board, thread, viewer, undefined, told)}${routed}`;
  }
  const message = eventMessage(event, thread);
  if (!message) return undefined;
  const address = addressedTo(messageAgents(board, thread, message), viewer);
  const talk = talkOf(message);
  if (address.to === 'others') return talk ? newsLine(lead, board, thread, message, talk, address.agents) : `${lead} asked ${listNames(address.agents)} in ${named(thread)}. Not for you; carry on.`;
  if (address.to === 'you' && message.held) return `${lead} ${talk ? talk.words.did : 'mentioned'} you in ${named(thread)}: "${clip(withoutLeadingMentions(message.body, message.mentions ?? []), 200)}"; ${heldWords(message.held)}.`;
  const withPictures = (line: string) => [line, ...pictureLines(message, pictureAt, shown)].join('\n');
  const withContext = (line: string) => [line, ...pictureLines(message, pictureAt, shown), ...context(board, thread, message, viewer, shown, told, pictureAt)].join('\n');
  if (address.to === 'you' && talk && !talk.waits) return withPictures(`${lead} told you in ${named(thread)}${heard(board, message, viewer, shown).quoted}.${touched(message)} Nothing to answer: keep it in your picture of the work.`);
  if (address.to === 'you' && talk?.delivery === 'next-call') return withPictures(`${lead} ${steeredYou(board, thread, message, talk, viewer, shown)}`);
  if (address.to === 'you') return withContext(`${lead} ${askedYou(board, thread, message, viewer, shown, kind, told)}`);
  if (event.actor.kind !== 'human' || threadWaiting(board, thread)?.message !== message) return undefined;
  const wrote = event.type === 'thread_started' ? 'started' : 'wrote in';
  return withContext(`${lead} ${wrote} ${forAnyAgent(board, thread, message, viewer, shown, told)}`);
}

// The message a thread's event is about: the one it names. An event that names none is about no message, and reads as
// logged: a status change, which set_thread_status, a verdict and a close log just after the message they post, often
// in the same millisecond. Only a thread started or replied to before events named their message names none and is
// about one, its actor's of that moment.
function eventMessage(event: BoardEvent, thread: Thread): ThreadMessage | undefined {
  if (event.commentId) return thread.messages.find((m) => m.id === event.commentId);
  if (event.type !== 'thread_started' && event.type !== 'thread_replied') return undefined;
  return thread.messages.find((m) => m.at === event.at && m.author.kind === event.actor.kind && m.author.name === event.actor.name);
}

// Who a thread waits on, as get_board and get_thread say it.
function waitNote(waiting: Waiting | undefined, viewer: string | undefined): string | undefined {
  if (!waiting) return undefined;
  if (waiting.agents.length === 0) return 'waits on an agent';
  return waitsOn(waiting, viewer) ? 'waits on you' : `waits on ${listNames(waiting.agents)}`;
}

// A thread's lens as get_board lists it: Legal lens: "Review licences…",
// and the agent it's routed to; or, for a thread an agent owns, its owner and
// where its work stands.
function lensLine(thread: Thread): string {
  const lens = thread.lens;
  const brief = lens?.brief ? `: "${clip(lens.brief, 200)}"` : '';
  const owned = thread.owner ? `, owned by ${thread.owner}${thread.status ? `, ${STATUS_WORDS[thread.status]}` : ''}` : lens?.agent ? `, routed to ${lens.agent}` : '';
  return `${lensName(thread)} lens${brief}${owned}`;
}

// Who owns a thread, and where its work stands, as get_thread says it; to its owner, while its work waits for review,
// what the person's verdict asks of it (core/roles.ts).
function ownerLine(thread: Thread, viewer: string | undefined): string {
  const you = viewer !== undefined && samePerson(thread.owner!, viewer);
  const status = thread.status ? ` Its work is ${STATUS_WORDS[thread.status]}.` : '';
  const review =
    you && thread.status === 'in-review'
      ? ` A person answers "${VERDICT_WORDS.approve}" or "${VERDICT_WORDS.changes}" with a note, which sets it back to working and comes to you here: after their OK, commit it and set done. A plain reply leaves it waiting.`
      : '';
  return you
    ? `You own it: a person's message here that @-mentions nobody is for you, and so is another agent's.${status}${review}`
    : `Owned by ${thread.owner}: a person's message here that @-mentions nobody is for ${thread.owner}.${status}`;
}

// The board's threads, briefly, latest first, for get_board: the latest
// few, every one waiting on an agent, and those people deleted lately.
export function threadsSection(board: Board, viewer?: string, now = Date.now(), told?: Told): string | undefined {
  const threads = [...(board.threads ?? [])].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const deleted = deletedLately(board.deleted, {}, now, 5, 'thread');
  if (threads.length === 0 && !deleted) return undefined;
  const shown = threads.flatMap((thread, i) => {
    const waiting = threadWaiting(board, thread);
    return i < LISTED || waiting ? [{ thread, waiting }] : [];
  });
  const lines = shown.map(({ thread, waiting }) => {
    const last = thread.messages.at(-1)!;
    const count = `${thread.messages.length} message${thread.messages.length === 1 ? '' : 's'}`;
    const note = waitNote(waiting, viewer);
    const general = thread.general ? (told?.line('thread.general.place', {}) ?? '') : '';
    const picked = thread.blockIds?.length ? ` with ${blocksWords(thread.blockIds.length)} selected` : '';
    const file = threadFile(board, thread);
    const door = file
      ? ` · started in Files${file.path ? ` about ${file.path}` : ''} [page id: ${file.page.id}; block id: ${file.blockId}]`
      : thread.pageId
        ? ` · started over Sketchbook page [page id: ${thread.pageId}]${picked}`
        : thread.door && doorPlace(thread.door, told)
          ? ` · started from ${doorPlace(thread.door, told)}`
          : '';
    return `- ${named(thread)}${general}${door} · ${lensLine(thread)} · ${count} · last by ${who(last.author)} at ${last.at}: ${said(board, last, 120)}${note ? ` · ${note}` : ''}`;
  });
  const older = threads.length - shown.length;
  if (older > 0) lines.push(`(${older} older thread${older === 1 ? '' : 's'}, none waiting on an agent.)`);
  const how = 'Read one with get_thread; answer in it with reply_in_thread, through its lens.';
  return [`## Threads (${threads.length})`, how, ...lines, deleted].filter(Boolean).join('\n');
}

// ---- the open work, as a coordinator reads it back ---------------------------------------
// What a coordinator picks the whole picture up from when it starts or restarts (#24): the work handed out and not
// done, read from its threads as they are, with no store or log of its own. Each thread with a status other than done
// that has a parent (core/lineage.ts parentOf): the agent that sent it its work, or, for a pairing session's, which no
// agent sent work to, the coordinator that started it (#31), whose line says whose pairing it is and on which page, so the
// coordinator knows a person is in it. Each with its owner, where its work stands and its topics (core/topics.ts, #32),
// which the coordinator reuses as it routes more work, then what its owner and the coordinator said to each other there,
// marked (core/agentTalk.ts): the asks still open first, then the latest of the rest, the tells and steers, each as its
// kind says (core/talkKinds.ts). A thread whose owner no session answers for on the board now is marked not running, so
// the coordinator tells work whose owner stopped from work under way (#29), where it is that coordinator's to close or
// restart: another coordinator's work is listed as it stands, and left to it.
// Only a coordinator's get_board says it (the part `open-work`, which its role's group gives, server/mcp/tools/roles.ts).

// How many of a thread's marked messages are listed under it: the rest are a get_thread away, and counted.
const OPEN_WORK_SAID = 4;
// A tell's files are named while they are this short together, else counted.
const SHORT_FILES = 100;

// A thread's asks still open: those neither the agent each was asked of nor a person has answered since (talkKinds.ts).
function openAsks(thread: Thread): ThreadMessage[] {
  return thread.messages.filter((_, i) => stillAsks(thread.messages, i));
}

// One marked message, as the open work lists it: who said it to whom, what it says (a close, its summary, after the
// words that ask its owner to wrap up), and the files it carries. One said up to the coordinator names whom it was said
// to, one said down to the owner which coordinator said it; one that asks is listed only while open.
function markedLine(board: Board, message: ThreadMessage, kind: TalkKind, viewer: string | undefined): string {
  const you = (name: string) => (viewer && samePerson(name, viewer) ? 'you' : name);
  const body = said(board, kind.ends === 'work' ? { ...message, body: closeSummaryOf(message) } : message, 140);
  if (kind.direction === 'down') return `${you(message.author.name)} ${kind.words.did}: ${body}`;
  const to = you(saidTo(message) ?? 'the coordinator');
  const files = kind.carries.files ? (message.files ?? []) : [];
  const list = files.join(', ');
  const touched = files.length ? ` (${list.length <= SHORT_FILES ? list : `${files.length} files`})` : '';
  return `${kind.words.did} ${to}${kind.asks ? ' (open)' : ''}: ${body}${touched}`;
}

// What the line of a thread whose owner is not running ends with, and what the open work then says to do with it.
const NOT_RUNNING = 'not running';
const NOT_RUNNING_HOW = 'A thread marked not running has no session of its owner on the board: close it with close_thread if its work is over, or restart it with restart_thread.';

// Whose pairing a pairing session's thread is (roles.ts pairingThread), and on which page: a Sketchbook page or Files,
// by its id, else the board's own canvas. None for any other thread.
function pairingWhere(board: Board, thread: Thread): string {
  if (!pairingThread(thread)) return '';
  const page = thread.pageId ? board.pages?.find((p) => p.id === thread.pageId) : undefined;
  const where = thread.pageId ? `${page ? pageName(page) : 'Sketchbook page'} [page id: ${thread.pageId}]` : "the board's own canvas";
  return ` · ${thread.startedBy.name}'s pairing on ${where}`;
}

// The topics of a thread's work (topics.ts), as the open work names them for the coordinator to reuse.
function workTopics(thread: Thread): string {
  const topics = threadTopics(thread);
  return topics.length ? ` · topics: ${topics.join(', ')}` : '';
}

// A thread of the open work: its line, with whose pairing it is where it is one and the topics of its work, marked where
// its owner is not running, its open asks, then its latest tells and steers, at most OPEN_WORK_SAID of them.
function openWorkLines(board: Board, thread: Thread, asks: ThreadMessage[], viewer: string | undefined, stopped: boolean): string[] {
  const marked = thread.messages.flatMap((message) => {
    const kind = talkOf(message);
    return kind ? [{ message, kind }] : [];
  });
  const asked = marked.filter(({ message }) => asks.includes(message)).slice(-OPEN_WORK_SAID);
  const talk = marked.filter(({ kind }) => !kind.asks);
  const latest = talk.slice(Math.max(0, talk.length - (OPEN_WORK_SAID - asked.length)));
  const more = marked.length - asked.length - latest.length;
  return [
    `- ${named(thread)} · ${thread.owner ? `${thread.owner}, ` : ''}${STATUS_WORDS[thread.status!]}${pairingWhere(board, thread)}${workTopics(thread)}${stopped ? ` · ${NOT_RUNNING}` : ''}`,
    ...[...asked, ...latest].map(({ message, kind }) => `  - ${markedLine(board, message, kind, viewer)}`),
    ...(more > 0 ? [`  - (${more} more said there: get_thread)`] : []),
  ];
}

// The open work, those with an open ask first, then the latest worked on; none while there is none. `answering`: whether
// a session of a name answers on the board now, the test Tricot's terminal starts an owner by (launches.ts launchesOn),
// which the server makes from who is on the board, as it lists them (`present`). A thread whose owner none answers for is
// marked where the viewer may close and restart it, as close_thread and restart_thread ask (whoAnswers.ts maySay), and
// only then does the how line say what to do with one. With none given, nothing is marked.
export function openWorkDigest(board: Board, viewer?: string, answering?: (name: string) => boolean, present: readonly AgentHereNow[] = []): string | undefined {
  const closes = (thread: Thread) => viewer !== undefined && maySay(TALK_KINDS.close, board, thread, viewer, present);
  const open = (board.threads ?? [])
    .filter((thread) => thread.status && thread.status !== 'done' && parentOf(board, thread) !== undefined)
    .map((thread) => ({ thread, asks: openAsks(thread), stopped: Boolean(answering && thread.owner && !answering(thread.owner) && closes(thread)) }));
  if (open.length === 0) return undefined;
  open.sort((a, b) => Number(b.asks.length > 0) - Number(a.asks.length > 0) || b.thread.updatedAt.localeCompare(a.thread.updatedAt));
  const marked = open.some(({ stopped }) => stopped) ? ` ${NOT_RUNNING_HOW}` : '';
  const how = `The work handed out and not done: each owner's open asks first, then the latest tells and steers. Answer an open ask with steer_thread.${marked}`;
  return [`## Open work (${open.length})`, how, ...open.flatMap(({ thread, asks, stopped }) => openWorkLines(board, thread, asks, viewer, stopped))].join('\n');
}

// A thread in full, for get_thread: its lens, every message with its id
// (which react takes) and reactions, and who it waits on.
// `pictureAt`: where each picture sent with a message is, for a line of its own under it.
export function threadDetail(board: Board, thread: Thread, viewer?: string, told?: Told, pictureAt?: PictureAt): string {
  const waiting = threadWaiting(board, thread);
  const lines = [`# Thread "${thread.title}" [thread id: ${thread.id}]`, `Started by ${who(thread.startedBy)} at ${thread.startedAt} on ${board.title} [board id: ${board.id}]`];
  const lens = thread.lens;
  lines.push(lens?.brief ? `Lens: ${lens.name}. Answer through it: ${lens.brief}` : `Lens: ${lensName(thread)}.`);
  if (thread.owner) lines.push(ownerLine(thread, viewer));
  else if (lens?.agent) lines.push(`Routed to ${lens.agent}: a person's message that @-mentions nobody is for ${lens.agent}.`);
  const topics = threadTopics(thread);
  if (topics.length) lines.push(`Topics of its work: ${topics.join(', ')}.`);
  const door = doorNote(thread, board, told, viewer);
  if (door) lines.push(door);
  const gone = blocksGone(board, thread);
  if (gone && threadFile(board, thread)) lines.push("The file's block has been removed from Files since.");
  else if (gone) lines.push(`${gone === 1 ? 'One of the blocks' : `${gone} of the blocks`} it was about ${gone === 1 ? 'has' : 'have'} been removed from the page since.`);
  if (waiting && waiting.agents.length === 0) lines.push(`It waits on an agent: the first to reply answers, with ${reply(thread)}.`);
  else if (waiting && waitsOn(waiting, viewer)) lines.push(`It waits on you: answer ${waiting.message.author.name}'s latest with ${reply(thread)}.`);
  else if (waiting) lines.push(`It waits on ${listNames(waiting.agents)}: not for you; carry on.`);
  lines.push('', `## Messages (${thread.messages.length})`);
  for (const message of thread.messages) {
    const address = addressedTo(messageAgents(board, thread, message), viewer);
    const asks = message.held ? ` (mentions you; ${heldWords(message.held)})` : asksYouToRun(message.skill, viewer) ? ` (asks you to run ${skillCalled(message.skill, viewer)})` : ' (asks you)';
    const tag = address.to === 'you' ? asks : address.to === 'others' ? ` (for ${listNames(address.agents)}: not for you)` : '';
    const via = message.via ? ` (via /${message.via})` : '';
    lines.push(`- ${who(message.author)} at ${message.at} [message id: ${message.id}]${via}${tag}: ${message.body.replace(/\n/g, '\n  ')}`);
    lines.push(...pictureLines(message, pictureAt));
    lines.push(...skillInstructionLines(message.skill, viewer));
    const own = messageLensNote(thread, message);
    if (own) lines.push(`  ${own}`);
    lines.push(...reactionsLine(message));
    const led = (message.refs ?? []).filter((ref) => workTold(board, ref, told));
    if (led.length) lines.push(`  Led to: ${led.map((ref) => workLine(board, ref)).join('; ')}`);
  }
  for (const { by, ...ref } of (thread.pending ?? []).filter((pending) => workTold(board, pending, told))) lines.push(`- ${who(by)} made, ahead of a reply: ${workLine(board, ref)}`);
  return lines.join('\n');
}
