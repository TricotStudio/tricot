import type { Assets } from './assets';
import type { Canvases } from './canvases';
import { BoardError } from './errors';
import type { EventQuery } from './eventTables';
import { BLOCKS_GROUP, CARDS_GROUP, groupBeside } from './groupBeside';
import type { LensInput, Located } from './inputs';
import type { People } from './people';
import type { Pins } from './pins';
import type { BoardRepository } from './repository';
import { guardArchived, LIMITS, limited, limitedOrKept, optional, randomId, required } from './validate';
import { boardCardKindNamed, boardCardKinds, cardOf, cardsOfKind } from '../cards';
import { clip, listNames, orNames, samePerson } from '../format';
import { agentsIn, boardAgents, boardPeople, peopleIn } from '../mentions';
import { refKinds } from '../refKinds';
import { agentOnFile, onFiles } from '../fileThread';
import { guardedTalk, pairingAskedAt } from '../homePairing';
import { requestCardsHeight, requestTitle } from '../requests';
import { pageLens, pageName } from '../scratchPad';
import { TALK_KINDS, talkKind, talkKinds } from '../talkKinds';
import { topicWord } from '../topics';
import { onBoardNow } from '../whoAnswers';
import { blocksWords, selectionBlocks, selectionGroup, selectionPage, threadCards } from '../threadSelection';
import { LENS_BRIEF_LIMIT, LENS_NAME_LIMIT, THREAD_TEXT_LIMIT, TITLE_LENGTH, lensName, presetLens, sameLens, showsWork, threadTitle, threadWaiting, threadWork, waitsOn } from '../threads';
import { CLOSE_SUMMARY_LIMIT, closeAnswered, closeStands, inConversation, STATUS_WORDS, verdictMessage, type ReviewVerdict } from '../roles';
import { type Actor, type Block, type Board, type Group, type MessageLens, type SaidAs, type ScratchPage, type Thread, type ThreadDoor, type ThreadLens, type ThreadMessage, type ThreadRef, type ThreadStatus, boardKey } from '../types';

// How a thread starts besides its message and lens: as the board's General
// thread, or from a tab's chat bar (its door), over a Sketchbook page
// (pageId), with blocks selected there (blockIds: it is about them), or
// in Files, about the file open there (`file`: the path its block is
// named by, and how to make or bring up the block, which is done once the
// thread can start and no sooner); the lens its first message asks for in
// a ^Name of its own (messageLens), which is not the thread's; and the
// pictures a person sent with it (images: asset ids an upload saved).
export interface ThreadStart {
  general?: boolean;
  door?: ThreadDoor;
  pageId?: string;
  blockIds?: string[];
  file?: { named: string; make: () => { page: ScratchPage; block: Block } };
  messageLens?: LensInput | null;
  images?: string[];
  // One a coordinator sends work to (routeToThread): its title, and the agent
  // that owns it, where its work stands and which agent Tricot starts as it,
  // and the topics of its work (core/topics.ts), as topicsOf keeps them; and
  // how its first message is marked: the coordinator's hand-off of what a
  // person asked to that owner (core/talkKinds.ts send), when it is another
  // agent.
  title?: string;
  owner?: { name: string; status?: ThreadStatus; launch?: string };
  topics?: string[];
  said?: SaidAs;
}

// Where a coordinator sends a person's message on to (core/roles.ts): a thread
// of the board, or a new one, titled, that an orchestrator owns, which Tricot's
// terminal starts as `launch`; or, with none, that the coordinator owns itself.
// `topics`: what the work is about (core/topics.ts), which a new thread starts
// with and a thread of the board adds to.
export type RouteTarget = ({ threadId: string } | { title: string; brief?: string; owner: string; launch?: string }) & { topics?: string[] };

export interface Routed {
  from: Thread; // where it was asked
  to: Thread;
  started: boolean; // `to` is new
  moved: boolean; // the message moved to `to`, and `from`, which held nothing else, is gone
}

// One agent's word to another in a thread an agent owns, marked as how it was
// said (core/agentTalk.ts): its owner's tell or ask to the coordinator, or the
// coordinator's steer to its owner. `for`: the agent it is said to; none for
// an owner's tell or ask with no coordinator on the board to hear it, which is
// kept and wakes no one. `files` and `topics`: a tell's, the files the work it
// tells of touches and what it is about (core/topics.ts). `summary`: a close's,
// which Tricot sets the work done with if its owner doesn't (core/roles.ts).
// The coordinator's hand-off of a person's words to the owner (send,
// routeToThread) is marked with no `for`: it hands their words on
// (core/talkKinds.ts `handsOn`), @-mentions only whom they name, and is said to
// the thread's owner.
export interface Marked {
  said: SaidAs;
  for?: string;
  files?: string[];
  topics?: string[];
  summary?: string;
}

// What a message in a thread is besides its text (postToThread): a
// coordinator's word that it sent a message on (`routed`), a person's message
// a coordinator moved here from the thread it was asked in (`movedFrom`), one
// agent's word to another, marked (`marked`), or the summary a coordinator
// closes the work with (`closing`, closeThread); that it sets done work back to
// work (`reopens`, postMarked); and the pictures sent with it (`images`: asset
// ids an upload saved), a person's own, or theirs carried where a coordinator
// moves or hands on their message.
export interface PostedAs {
  routed?: { sent: NonNullable<ThreadMessage['sent']>; summary: string };
  movedFrom?: string;
  marked?: Marked;
  closing?: true;
  reopens?: true;
  images?: string[];
}

// Whether a thread holds nothing but the person's message sent on, as one the chat bar starts does until it is
// answered: none of its own blocks, cards or other messages, and no owner but the coordinator sending it on.
const alone = (thread: Thread, messageId: string, actor: Actor): boolean =>
  thread.messages.length === 1 && thread.messages[0].id === messageId && !thread.general && !thread.blockIds?.length && !thread.pending?.length && !thread.messages[0].refs?.length && (!thread.owner || samePerson(thread.owner, actor.name));

// How long a quote of the message sent on may be, in the thread it goes to.
const QUOTED = 4000;

// The topics a call names (core/topics.ts): each on one line and in lower case, once, in the order given.
function topicsOf(given: readonly string[] | undefined): string[] {
  const topics: string[] = [];
  for (const raw of given ?? []) {
    const topic = limited(topicWord(required(raw, 'A topic')), LIMITS.topic, 'A topic');
    if (!topics.includes(topic)) topics.push(topic);
  }
  if (topics.length > LIMITS.topics) throw new BoardError(`Name at most ${LIMITS.topics} topics at once.`);
  return topics;
}

// A thread's topics with those a call adds after them, each once; none when it adds none. Refused past what a thread keeps.
function withTopics(thread: Thread, added: readonly string[]): string[] | undefined {
  if (!added.length) return undefined;
  const topics = [...new Set([...(thread.topics ?? []), ...added])];
  if (topics.length > LIMITS.threadTopics) throw new BoardError(`Thread "${clip(thread.title, 60)}" keeps at most ${LIMITS.threadTopics} topics, and has ${listNames(thread.topics ?? [])}: add fewer.`);
  return topics;
}

// Why a thread of the board's conversation takes no status (setThreadStatus), and what to do instead: send the person's
// latest message not sent on yet to a thread of its own, whose status is then set.
function quickQuestionWords(thread: Thread): string {
  const sentOn = new Set(thread.messages.flatMap((m) => (m.sent ? [m.sent.messageId] : [])));
  const asked = thread.messages.findLast((m) => m.author.kind === 'human' && !sentOn.has(m.id));
  const send = asked
    ? `Send ${asked.author.name}'s message on with route_to_thread first (thread_id: ${thread.id}, message_id: ${asked.id}, and a title for new work)`
    : "Send a person's message on with route_to_thread first";
  return `Thread "${clip(thread.title, 60)}" is a quick question in the board's conversation, so it has no status to set: work goes in a thread of its own. ${send}, then say where the work stands in the thread it goes to.`;
}

// How each of a coordinator's words to a thread's owner (a steer, a close, a restart: core/talkKinds.ts) refuses a thread
// that isn't its to say it in (speakingRefusal, and server/mcp/tools/roles.ts ownerToSpeakTo): what it does, in its
// tool's words.
export interface SpeakingWords {
  verb: string; // "steer": "Router's to steer"
  done: string; // "steered": "steered by the coordinator that sent it its work"
  noOwner: string; // after the thread: "has no owner to steer"
  yours: string; // after "is yours: "
}

export const STEERING: SpeakingWords = { verb: 'steer', done: 'steered', noOwner: 'has no owner to steer', yours: "a steer is for another agent that owns a thread's work" };
export const CLOSING: SpeakingWords = { verb: 'close', done: 'closed', noOwner: 'has no owner, so it has no work to close', yours: 'close_thread is for work another agent owns' };
export const RESTARTING: SpeakingWords = { verb: 'restart', done: 'restarted', noOwner: 'has no owner to restart', yours: 'restart_thread is for work another agent owns' };

// Why an agent (`agent`, by name) can't say a coordinator's word to a thread's owner there, whoever's coordinator it is:
// the thread has no owner, is a quick question of the board's conversation and not work, or is its own. None when it
// can. One check for each place that takes such a word, in the words of the tool that says it (`said`): whether the
// agent is that thread's coordinator is asked where it is said, from who is on the board (whoAnswers.ts maySay).
export function speakingRefusal(thread: Pick<Thread, 'title' | 'owner' | 'status'>, agent: string, said: SpeakingWords): string | undefined {
  const where = `Thread "${clip(thread.title, 80)}"`;
  if (!thread.owner) return `${where} ${said.noOwner}: write there with reply_in_thread.`;
  if (inConversation(thread)) return `${where} is a quick question of the board's conversation, not work: answer it there with reply_in_thread.`;
  if (samePerson(thread.owner, agent)) return `${where} is yours: ${said.yours}.`;
  return undefined;
}

// Why a thread's coordinator can't close its work or start its owner again (#29: core/talkKinds.ts close, restart), as
// its work stands: done already, as done work goes on with a follow-up sent on or a steer that sets it back to work
// (postToThread `reopens`); or, for a close, waiting for a person's review, as done means landed. None when it can.
export function closingRefusal(thread: Pick<Thread, 'title' | 'status'>, said: 'close' | 'restart'): string | undefined {
  const where = `Thread "${clip(thread.title, 60)}"`;
  if (thread.status === 'done') {
    return said === 'close' ? `${where} is done already.` : `${where} is done: its work goes on with a follow-up sent on with route_to_thread, or a steer (steer_thread) to an owner that isn't running, which Tricot starts again.`;
  }
  if (said === 'close' && thread.status === 'in-review') return `${where} waits for a person's review, and done means landed: ask them in the thread to review it rather than close it.`;
  return undefined;
}

// Threads: conversations through which people work on the project with agents. A person (or an agent)
// starts one with a message, and agents answer in it, through its lens. A message's @-mentions say which
// agents it's for. See core/threads.
export class Threads {
  constructor(
    private readonly repo: BoardRepository,
    private readonly people: People,
    private readonly canvases: Canvases,
    private readonly pins: Pins,
    private readonly assets: Assets,
  ) {}

  // Who is told when the work of a thread is set back to working (onReopened).
  private readonly reopenListeners = new Set<(thread: Thread) => void>();

  // Calls `listener` with a thread each time its work is set back to working, from waiting on people, waiting for review or
  // done: by a person's word or verdict, a follow-up sent on, an owner saying so, or a steer that sets done work back
  // (postToThread `reopens`). What waited for that work to end no longer does: the server takes back the wrap-up it armed
  // for the end of a pairing then (server/pairing.ts). It must not throw. Returns what takes it off again.
  onReopened(listener: (thread: Thread) => void): () => void {
    this.reopenListeners.add(listener);
    return () => this.reopenListeners.delete(listener);
  }

  // Sets a thread's work back to working, and tells those who asked (onReopened); nothing for work that is at work.
  private setWorking(thread: Thread): void {
    if (thread.status === 'working') return;
    thread.status = 'working';
    for (const listener of this.reopenListeners) listener(thread);
  }

  // The pictures sent with a message (ThreadMessage.images), as it keeps them: each a picture an upload saved here
  // (POST /api/assets), once, in the order given, and no more than a message holds. None for none.
  private picturesSent(images: readonly string[] | undefined): string[] | undefined {
    if (!images?.length) return undefined;
    const sent = [...new Set(images)];
    if (sent.length > LIMITS.messageImages) throw new BoardError(`A message can carry at most ${LIMITS.messageImages} pictures.`);
    const missing = sent.find((assetId) => !this.assets.hasAsset(assetId));
    if (missing !== undefined) throw new BoardError(`No picture "${clip(missing, 40)}" was uploaded here: upload it, then send the message with the id that gave back.`);
    return sent;
  }

  // `general` starts the board's General thread (askInGeneral), titled so;
  // `door`, one a person started from a tab's chat bar, aimed at what that
  // tab holds (core/doors.ts); `pageId`, from the bar over a Sketchbook page,
  // about that page, and routed to the agent that made it while it is on the
  // board (core/scratchPad.ts, core/whoAnswers.ts);
  // `blockIds`, with blocks selected there, about them (core/threadSelection.ts);
  // `file`, in Files, about the file open there: its block on the Files canvas,
  // which the thread is started on (core/fileThread.ts), routed to the agent
  // last asked about the file while it is on the board.
  //
  // While coordinators are on the board (core/roles.ts), one a person starts
  // from a chat bar is the one it @-mentions, else the agent of its page or
  // file, or its lens's, where that is one, else the one seen last; one that
  // @-mentions another agent, or goes to an agent that coordinates nothing, is
  // no coordinator's.
  startThread(boardId: string, body: string, actor: Actor, lens?: LensInput | null, { general = false, door, pageId, blockIds, file, messageLens, images, title, owner: given, topics, said }: ThreadStart = {}): Thread {
    const board = this.repo.getBoard(boardId);
    guardArchived(board);
    const text = limited(required(body, 'A message'), THREAD_TEXT_LIMIT, 'A message');
    const pictures = this.picturesSent(images);
    if (file && (pageId !== undefined || blockIds?.length)) throw new BoardError("A thread about a file is started on the file alone: leave out the page and the blocks.");
    const over = pageId === undefined ? undefined : board.pages?.find((p) => p.id === pageId);
    if (pageId !== undefined && !over) throw new BoardError(`No Sketchbook page "${pageId}" on ${board.title}.`, 'not_found');
    const picked = blockIds?.length ? this.selectedOn(over, blockIds) : [];
    // Routed to the page's agent, or the agent last asked about the file, while it is on the board, as the chat bar names
    // it (core/whoAnswers.ts); else, as asked: once that agent has gone, the coordinator or any agent here takes it.
    const present = this.repo.presentAgents(boardKey(board));
    const asked = onBoardNow(over?.agent?.name ?? (file ? agentOnFile(board, file.named, boardAgents(board, present)) : undefined), present);
    const chosen = this.lensOf(board, asked ? pageLens({ agent: { name: asked } }, lens) : lens);
    const own = this.messageLensOf(chosen, messageLens);
    const id = this.repo.newThreadId();
    const now = new Date().toISOString();
    const { mentions, skill } = this.people.requestIn(board, text, actor);
    // A coordinator it @-mentions, alone among agents, takes it; one that mentions none goes to the agent it is routed to
    // where that coordinates, else to the one seen last.
    const fromBar = actor.kind === 'human' && !general && (door !== undefined || pageId !== undefined || file !== undefined);
    const named = agentsIn(board, mentions);
    const coordinators = fromBar && named.length <= 1 ? this.repo.coordinatorsOf(boardKey(board)) : [];
    const routedTo = chosen?.agent;
    const coordinator = coordinators.find((c) => samePerson(c, named[0] ?? routedTo ?? c));
    const owner = given ?? (coordinator ? { name: coordinator } : undefined);
    const titled = title === undefined ? undefined : threadTitle(limited(required(title, 'A title'), TITLE_LENGTH * 3, 'A title'));
    // Nothing above is left to refuse it, so a file's block is made only for a thread that starts.
    const onFile = file?.make();
    const page = onFile?.page ?? over;
    const selected = onFile ? [onFile.block] : picked;
    const thread: Thread = {
      id,
      title: general ? 'General' : (titled ?? threadTitle(text, mentions, agentsIn(board, mentions))),
      ...(general && { general: true as const }),
      ...(chosen && { lens: chosen }),
      ...(door && { door }),
      ...(page && { pageId: page.id }),
      ...(selected.length && { blockIds: selected.map((b) => b.id) }),
      ...(owner && { owner: owner.name }),
      ...(owner?.status && { status: owner.status }),
      ...(owner?.launch && { launch: owner.launch }),
      ...(topics?.length && { topics }),
      startedBy: actor,
      startedAt: now,
      updatedAt: now,
      messages: [{ id: randomId(8), author: actor, body: text, at: now, ...(own ? { lens: own } : {}), ...(mentions.length ? { mentions } : {}), ...(pictures && { images: pictures }), ...(skill ? { skill } : {}), ...(said && { said }) }],
    };
    const first = thread.messages[0];
    board.threads = [...(board.threads ?? []), thread];
    this.repo.indexThread(id, board);
    const about = onFile?.block.type === 'code' ? ` about ${onFile.block.path} on ${pageName(onFile.page)}` : selected.length ? ` about ${blocksWords(selected.length)} on ${pageName(page!)}` : '';
    const through = `${chosen ? `, through the ${chosen.name} lens` : ''}${own ? `, its first message through the ${own.name} lens` : ''}`;
    this.repo.record(board, actor, 'thread_started', `started thread "${clip(thread.title, 60)}"${about}${through}`, { item: id }, { at: now, mentions, commentId: first.id });
    return thread;
  }

  // A pairing session's thread (core/roles.ts pairingThread), made by the
  // person's first request in it: theirs, about the page paired on (none for
  // the board context) and no block of it, its first message what they asked,
  // owned by the session's agent at work, which Tricot's terminal starts as
  // `launch`. It is no chat bar's, so no coordinator takes it.
  startPairingThread(board: Board, page: ScratchPage | undefined, actor: Actor, title: string, body: string, owner: { name: string; launch: string }): Thread {
    guardArchived(board);
    const text = limited(required(body, 'A message'), THREAD_TEXT_LIMIT, 'A message');
    const id = this.repo.newThreadId();
    const now = new Date().toISOString();
    const thread: Thread = {
      id,
      title: threadTitle(limited(required(title, 'A title'), TITLE_LENGTH * 3, 'A title')),
      ...(page && { pageId: page.id }),
      owner: owner.name,
      status: 'working',
      launch: owner.launch,
      startedBy: actor,
      startedAt: now,
      updatedAt: now,
      messages: [{ id: randomId(8), author: actor, body: text, at: now }],
    };
    board.threads = [...(board.threads ?? []), thread];
    this.repo.indexThread(id, board);
    const where = page ? pageName(page) : 'the board context';
    this.repo.record(board, actor, 'thread_started', `started pairing thread "${clip(thread.title, 60)}" with ${owner.name}, on ${where}`, { item: id }, { at: now, commentId: thread.messages[0].id });
    return thread;
  }

  // The blocks a thread is started about, which must be on the page it is
  // started over, in canvas order.
  private selectedOn(page: ScratchPage | undefined, blockIds: string[]) {
    if (!page) throw new BoardError('Select blocks on a Sketchbook page to start a thread about them: pass the page too.');
    const wanted = new Set(blockIds);
    const blocks = page.canvas.blocks.filter((b) => wanted.has(b.id));
    const stray = [...wanted].filter((id) => !blocks.some((b) => b.id === id));
    if (stray.length) throw new BoardError(`${stray.length === 1 ? `"${stray[0]}" is` : `${stray.length} of them are`} not a block on ${pageName(page)}. Select blocks there.`);
    return blocks;
  }

  // The Board Context's Ask agents bar posted into the board's General thread,
  // which the first ask started; a deleted one is started again. The chat bar
  // starts a thread of its own through the Board Context's door now
  // (core/doors.ts); this stays for a page or script that still asks here.
  // Asking there replaced requests (core/requests.ts): older boards keep
  // theirs, and agents still take and finish them.
  askInGeneral(boardId: string, text: string, actor: Actor): Thread {
    if (actor.kind !== 'human') throw new BoardError('Only people ask from the Board Context; answer in the General thread with reply_in_thread.');
    const general = this.repo.getBoard(boardId).threads?.findLast((t) => t.general);
    return general ? this.postToThread(general.id, text, actor) : this.startThread(boardId, text, actor, undefined, { general: true });
  }

  // A new lens for a thread: agents answer through it from then on. General
  // (or null) takes it off.
  setThreadLens(threadId: string, lens: LensInput | null, actor: Actor): Thread {
    const { board, thread } = this.repo.getThread(threadId);
    guardArchived(board);
    const chosen = this.lensOf(board, lens, thread.lens);
    if (sameLens(thread.lens, chosen)) return thread;
    if (chosen) thread.lens = chosen;
    else delete thread.lens;
    const routed = chosen?.agent ? `, routed to ${chosen.agent}` : '';
    const summary = `set the lens of thread "${clip(thread.title, 60)}" to ${lensName(thread)}${routed}`;
    this.repo.record(board, actor, 'thread_lens_changed', summary, { item: thread.id });
    return thread;
  }

  // A lens as chosen: a preset by its name (its brief unless one is given),
  // or one's own, which needs a brief; and the agent it's routed to, one of
  // the board's. General with neither brief nor agent is no lens at all.
  // `now`: the lens the thread has, whose brief stays as long as an earlier Tricot let it be when it is sent again beside a
  // change of the agent.
  private lensOf(board: Board, input: LensInput | null | undefined, now?: ThreadLens): ThreadLens | undefined {
    if (!input) return undefined;
    const name = limited(required(input.name, 'A lens name').replace(/\s+/g, ' '), LENS_NAME_LIMIT, 'A lens name');
    const preset = presetLens(name);
    const given = optional(input.brief)?.replace(/\s+/g, ' ');
    const brief = given ? limitedOrKept(given, LENS_BRIEF_LIMIT, 'A lens brief', now?.brief) : preset?.brief;
    if (!preset && !brief) throw new BoardError(`A lens of your own needs a brief: a sentence or two on how agents should answer through "${name}".`);
    let agent: string | undefined;
    if (optional(input.agent)) {
      const agents = boardAgents(board, this.repo.presentAgents(boardKey(board)));
      agent = agents.find((a) => samePerson(a, input.agent!.trim()));
      if (!agent) {
        const known = agents.length ? ` Its agents: ${listNames(agents)}.` : ' No agent has used it yet.';
        throw new BoardError(`No agent named "${input.agent!.trim()}" on this board.${known}`);
      }
    }
    if (preset?.name === 'General' && !given && !agent) return undefined;
    return { name: preset?.name ?? name, ...(brief && { brief }), ...(agent && { agent }) };
  }

  // The lens a person asked for on one message (^Name), as it is kept: a
  // preset by its name, one's own with its brief. Never an agent. None when
  // none was asked, or it is the lens the thread already has: there is nothing
  // to say in place of it. General is kept where the thread has another lens,
  // for a message that asks for none.
  private messageLensOf(threadLens: Pick<ThreadLens, 'name' | 'brief'> | undefined, input: LensInput | null | undefined): MessageLens | undefined {
    if (!input) return undefined;
    const name = limited(required(input.name, 'A lens name').replace(/\s+/g, ' '), LENS_NAME_LIMIT, 'A lens name');
    const preset = presetLens(name);
    const brief = optional(input.brief)?.replace(/\s+/g, ' ');
    if (!preset && !brief) throw new BoardError(`A lens of your own needs a brief: a sentence or two on how agents should answer through "${name}".`);
    const lens: MessageLens = preset ? { name: preset.name } : { name, brief: limitedOrKept(brief!, LENS_BRIEF_LIMIT, 'A lens brief', threadLens?.brief) };
    const now = threadLens ?? { name: 'General' };
    return lens.name === now.name && lens.brief === (preset ? undefined : now.brief) ? undefined : lens;
  }

  // A message in a thread. One from whoever made work answering it (thread_id)
  // ahead of it shows that work under it, and the cards it names (refs: ids,
  // #N or TN) too. A person's may ask for a lens (^Name) on this message alone.
  // A person's message in a thread whose work waits on people or is done sets
  // it back to work, and Tricot starts its owner again if it is gone
  // (core/roles.ts). One in a thread whose work waits for their review leaves
  // it there: only their verdict sets it back (reviewThread).
  // `routed`: a coordinator's word that it sent a message on.
  // `movedFrom`: a person's message a coordinator moved here, from the thread it was asked in.
  // `marked`: one agent's word to another (postMarked), which @-mentions that agent first, or a coordinator's hand-off
  // of a person's words to the owner (routeToThread), which reads as the plain message it was but for its mark.
  // `reopens`: a coordinator's own steer to done work whose owner isn't running, where Tricot starts it (postMarked, which
  // server/mcp/tools/roles.ts steerOwner asks for once it knows): it sets the work back to work with the steer, as a
  // person's word does, and logs the change, unless the loop guard held it, which wakes no one.
  postToThread(threadId: string, body: string, actor: Actor, refs: string[] = [], messageLens?: LensInput | null, { routed, movedFrom, marked, closing, reopens, images }: PostedAs = {}): Thread {
    const { board, thread } = this.repo.getThread(threadId);
    guardArchived(board);
    const text = limited(required(body, 'A message'), THREAD_TEXT_LIMIT, 'A message');
    const pictures = this.picturesSent(images);
    const own = actor.kind === 'human' ? this.messageLensOf(thread.lens, messageLens) : undefined;
    const named = refs.map((raw) => this.threadRefOf(board, raw));
    const now = new Date().toISOString();
    const { mentions: written, skill } = this.people.requestIn(board, text, actor);
    // The agents' talk to each other, marked; never a hand-off, which hands a person's words on (core/talkKinds.ts).
    const kind = marked && TALK_KINDS[marked.said];
    const talk = kind && !kind.handsOn ? marked : undefined;
    const to = talk?.for;
    // The agents' talk @-mentions the agent it is said to first; one said to no agent, an owner's tell or ask with no
    // coordinator on the board, @-mentions only the people its text names, never an agent, and is marked so (toNoOne):
    // its first mention is no one it is said to (core/talkKinds.ts saidTo). A hand-off @-mentions whom its words name.
    const mentions = !talk ? written : to ? [to, ...written.filter((name) => !samePerson(name, to))] : peopleIn(board, written);
    const via = this.people.viaSkill(thread.messages, actor);
    // A pairing session's person writes in its thread as they ask on its page (core/homePairing.ts guardedTalk, #31).
    const held = this.people.heldIn(board, guardedTalk(board, thread), actor, mentions, marked?.said);
    const mine = (p: { by: Actor }) => p.by.kind === actor.kind && samePerson(p.by.name, actor.name);
    const made = (thread.pending ?? []).filter(mine).map(({ by: _by, ...ref }) => ref);
    const pending = thread.pending?.filter((p) => !mine(p));
    if (pending?.length) thread.pending = pending;
    else delete thread.pending;
    // What it names shows again, should an earlier message show it too.
    const shown: ThreadRef[] = [];
    for (const ref of [...made, ...named]) if (!shown.some((r) => r.kind === ref.kind && r.id === ref.id)) shown.push(ref);
    // What it names that this agent made since the thread started, from nowhere else, came from it.
    // The log says what came first, even within a millisecond.
    const seqOf = (query: EventQuery) => this.repo.events(board, { ...query, order: 'asc', limit: 1 })[0]?.seq ?? -1;
    const started = seqOf({ types: ['thread_started'], itemId: thread.id });
    const fromHere: ThreadRef[] = [];
    for (const ref of named) {
      const item = cardOf(board, ref.kind, ref.id);
      if (!item || item.fromThread || !item.createdBy || !samePerson(item.createdBy.name, actor.name)) continue;
      const made = seqOf({ ...(item.kind.postedIn && { types: [item.kind.postedIn] }), [`${ref.kind}Id`]: item.id });
      if (made > started) {
        item.setFromThread({ id: thread.id, title: thread.title });
        fromHere.push(ref);
        this.besideBlocks(board, thread, ref, actor);
      }
    }
    this.repo.alsoSave(board, Object.fromEntries(boardCardKinds().map(({ kind }) => [`${kind}Ids`, fromHere.filter((r) => r.kind === kind).map((r) => r.id)])));
    const message: ThreadMessage = {
      id: randomId(8),
      author: actor,
      body: text,
      at: now,
      ...(own ? { lens: own } : {}),
      ...(mentions.length ? { mentions } : {}),
      ...(pictures && { images: pictures }),
      ...(skill ? { skill } : {}),
      ...(via ? { via } : {}),
      ...(shown.length ? { refs: shown } : {}),
      ...(held ? { held } : {}),
      ...(routed && { sent: routed.sent }),
      ...(movedFrom && { movedFrom }),
      ...(marked && { said: marked.said }),
      ...(talk && !to && { toNoOne: true as const }),
      ...(talk?.files?.length && { files: talk.files }),
      ...(talk?.topics?.length && { topics: talk.topics }),
      ...(talk?.summary && { summary: talk.summary }),
      ...(closing && { closing }),
    };
    thread.messages.push(message);
    thread.updatedAt = now;
    const reopened = Boolean(reopens && talk && to && !held && thread.status === 'done');
    if (reopened || (actor.kind === 'human' && (thread.status === 'needs-you' || thread.status === 'done'))) this.setWorking(thread);
    // A tell or an ask no coordinator is there to hear is left in the thread, for no one. A hand-off is logged as the
    // plain reply it was.
    const said = talk && kind;
    const replied = !said ? 'replied in' : to ? `${said.words.did} ${to} in` : `left ${said.words.a} in`;
    const unheard = talk && !to ? ', with no coordinator to hear it' : '';
    const summary = routed?.summary ?? `${replied} thread "${clip(thread.title, 60)}"${own ? `, through the ${own.name} lens` : ''}${unheard}: "${clip(text, 200)}"`;
    this.repo.record(board, actor, routed ? 'thread_routed' : 'thread_replied', summary, { item: thread.id }, { at: now, mentions, commentId: message.id, held: Boolean(held) });
    if (reopened) this.repo.record(board, actor, 'thread_status_changed', `set the work of thread "${clip(thread.title, 60)}" back to work with its steer to ${to}, which wasn't running`, { item: thread.id }, { at: now });
    if (talk && held) this.heldForPeople(board, thread, actor, held);
    return thread;
  }

  // One agent's word to another in a thread an agent owns, marked as how it
  // was said (core/agentTalk.ts): its owner's tell or ask to the coordinator,
  // or the coordinator's steer to its owner, kept in the thread. Who may say
  // it, to whom and with what is its kind's (core/talkKinds.ts). It @-mentions
  // the agent it is for first, so it is for that agent and wakes it
  // (delivery.ts meantFor), and the loop guard counts it; past the guard's
  // limit it is held, wakes no one, and the work waits on people until a
  // person writes there (heldForPeople). An owner's tell or ask for no one, as
  // no coordinator is on the board, is kept there, @-mentions no agent, whoever
  // its text names, and wakes no one: only the people its text names. A
  // hand-off is no talk between them, and only routeToThread sends one. A steer may set done work back to work
  // (`reopens`, which the caller asks once it knows the owner isn't running and Tricot starts it: the store has no
  // presence), as a person's follow-up sent on does, so its owner is started again to read it; a steer the guard holds
  // never does.
  postMarked(threadId: string, body: string, actor: Actor, marked: Marked, { reopens }: { reopens?: boolean } = {}): Thread {
    if (actor.kind !== 'agent') throw new BoardError('Only an agent tells, asks or steers in a thread: a person writes there as themselves.');
    const { board, thread } = this.repo.getThread(threadId);
    const kind = talkKind(marked.said);
    if (kind?.handsOn) throw new BoardError(`${kind.words.a.charAt(0).toUpperCase()}${kind.words.a.slice(1)} sends a person's message on: use route_to_thread.`);
    if (!kind) throw new BoardError(`A marked message is ${orNames(talkKinds().filter((k) => !k.handsOn).map((k) => k.words.a))}, not "${clip(String(marked.said), 20)}".`);
    const said = kind.words.a;
    if (!thread.owner) throw new BoardError(`Thread "${clip(thread.title, 60)}" has no owner: ${said} is said in a thread an agent owns.`);
    // Its owner says one up to the coordinator, which it names while one is on the board; the coordinator says one
    // down to its owner, so it always names it.
    const down = kind.direction === 'down';
    const to = marked.for === undefined && !down ? undefined : limited(required(marked.for, 'The agent it is for'), LIMITS.name, 'The agent it is for');
    if (to && samePerson(to, actor.name)) throw new BoardError(`Say ${said} to another agent, not to yourself.`);
    if (to && boardPeople(board).some((name) => samePerson(name, to))) throw new BoardError(`${to} is a person, and ${said} is said to an agent: write to people in the thread with an @-mention.`);
    const byOwner = kind.from === 'owner';
    if (!samePerson(byOwner ? actor.name : (to ?? ''), thread.owner)) {
      throw new BoardError(`Thread "${clip(thread.title, 60)}" is ${thread.owner}'s: ${byOwner ? `only its owner makes ${said} there` : `${said} there is for its owner`}.`);
    }
    const files = this.toldFiles(marked);
    const topics = marked.topics?.length ? topicsOf(this.carried(kind.key, 'topics', marked.topics)) : undefined;
    // A word that ends the work (a close) keeps the summary Tricot sets it done with, apart from its words (core/roles.ts).
    const summary = kind.ends === 'work' ? limited(required(marked.summary, 'A summary'), CLOSE_SUMMARY_LIMIT, 'A summary') : undefined;
    return this.postToThread(threadId, body, actor, [], undefined, {
      marked: { said: kind.key, ...(to && { for: to }), ...(files && { files }), ...(topics?.length && { topics }), ...(summary && { summary }) },
      ...(reopens && { reopens: true as const }),
    });
  }

  // Done work set back to work for a coordinator's steer its owner never read, as its session ended before it did
  // (server/sessions.ts reopenUnreadSteers): with the work done, nothing would start the owner to read it. Logged as the
  // coordinator's change (`actor`), as a steer that reopens the work as it is kept is (postToThread `reopens`). Whether it
  // did: not when the work has moved on since.
  reopenForSteer(threadId: string, actor: Actor): boolean {
    const { board, thread } = this.repo.getThread(threadId);
    guardArchived(board);
    if (thread.status !== 'done') return false;
    this.setWorking(thread);
    this.repo.record(board, actor, 'thread_status_changed', `set the work of thread "${clip(thread.title, 60)}" back to work with its steer to ${thread.owner}, whose session ended before it read it`, { item: thread.id });
    return true;
  }

  // The owner an agent's plain reply in a thread speaks to when it is a steer in all but name, to be kept as one
  // (postMarked; reply_in_thread, server/mcp/tools/threads.ts): the work's coordinator (`maySteer`: whoAnswers.ts
  // maySay, which the server asks of who is on the board) to the agent that owns it, as steer_thread would
  // (speakingRefusal), @-mentioning that owner and no one else, so it is said to no person, while nothing a person
  // said there waits on it or on any agent, so it answers no one's question. None for any other reply, which is posted
  // as it is: what answers a person, or names one, or tells the coordinator something, stays a plain reply.
  steeredOwner(threadId: string, body: string, actor: Actor, maySteer: (board: Board, thread: Thread) => boolean): string | undefined {
    if (actor.kind !== 'agent') return undefined;
    const { board, thread } = this.repo.getThread(threadId);
    if (!thread.owner || speakingRefusal(thread, actor.name, STEERING)) return undefined;
    const named = this.people.mentionsIn(board, body, actor);
    if (named.length !== 1 || !samePerson(named[0], thread.owner)) return undefined;
    if (waitsOn(threadWaiting(board, thread), actor.name)) return undefined;
    return maySteer(board, thread) ? thread.owner : undefined;
  }

  // What a marked message keeps besides its text, of a kind that carries it (core/talkKinds.ts), else refused.
  private carried<T>(said: SaidAs, what: 'files' | 'topics', kept: T): T {
    if (TALK_KINDS[said].carries[what]) return kept;
    const carriers = orNames(talkKinds().filter((k) => k.carries[what]).map((k) => k.words.a));
    throw new BoardError(`Only ${carriers} names ${what === 'files' ? 'the files it touches' : 'its topics'}: leave them out of ${TALK_KINDS[said].words.a}.`);
  }

  // The files a marked message names as touched, of a kind that carries them
  // (a tell): each trimmed and once, in the order given; none for an empty list.
  private toldFiles(marked: Marked): string[] | undefined {
    if (!marked.files?.length) return undefined;
    const kind = this.carried(marked.said, 'files', TALK_KINDS[marked.said]);
    const files: string[] = [];
    for (const raw of marked.files) {
      const file = limited(required(raw, 'A file'), LIMITS.filePath, 'A file');
      if (!files.includes(file)) files.push(file);
    }
    if (files.length > LIMITS.toldFiles) throw new BoardError(`${kind.words.a.charAt(0).toUpperCase()}${kind.words.a.slice(1)} names at most ${LIMITS.toldFiles} files it touches.`);
    return files;
  }

  // A marked message the loop guard held (core/agentTalk.ts): the work of its
  // thread waits on people, as its status says, until a person's word there
  // sets it back to work (postToThread) and lets the talk carry on. Work that
  // waits on them already, for an answer or for their review, stays as it is.
  private heldForPeople(board: Board, thread: Thread, actor: Actor, run: number): void {
    if (!thread.status || thread.status === 'needs-you' || thread.status === 'in-review') return;
    thread.status = 'needs-you';
    const summary = `left the work of thread "${clip(thread.title, 60)}" ${STATUS_WORDS['needs-you']}: agents have gone back and forth there ${run} times`;
    this.repo.record(board, actor, 'thread_status_changed', summary, { item: thread.id });
  }

  // A coordinator sends a person's message on (core/roles.ts): to a thread of
  // the board, as its message quoting the person's, or to a new one that an
  // orchestrator owns, which it starts with that quote and the coordinator's
  // brief. Either is its hand-off to the agent that owns the work, marked
  // (core/talkKinds.ts send), which reads as the plain message it was but for
  // its mark. Where it was asked, the coordinator says where it went, which
  // answers it there, and which the page follows (Thread.messages' `sent`).
  // A follow-up asked in a thread of its own that holds nothing else, as the
  // chat bar starts one, moves to the thread it follows up, as the person's
  // own message there, and the thread it was asked in goes: the person's
  // conversation stays one thread, and the page follows the message
  // (Thread.messages' `movedFrom`).
  routeToThread(fromThreadId: string, messageId: string, actor: Actor, target: RouteTarget): Routed {
    if (actor.kind !== 'agent') throw new BoardError("Only an agent sends a message on to a thread: a person moves to the thread and says it there.");
    const { board, thread: from } = this.repo.getThread(fromThreadId);
    guardArchived(board);
    const message = from.messages.find((m) => m.id === messageId);
    if (!message) throw new BoardError(`No message "${clip(messageId, 40)}" in thread "${clip(from.title, 60)}": pass a message id as get_thread lists it.`, 'not_found');
    if (message.author.kind !== 'human') throw new BoardError(`That message is ${message.author.name}'s: send on what a person asked.`);
    const before = from.messages.find((m) => m.sent?.messageId === messageId);
    const went = before && board.threads?.find((t) => t.id === before.sent!.threadId);
    if (went) throw new BoardError(`That message was sent on already, to thread "${clip(went.title, 60)}" [thread id: ${went.id}].`);
    const topics = topicsOf(target.topics);
    // The pictures the person sent with it go on with it, those still saved.
    const images = message.images?.filter((assetId) => this.assets.hasAsset(assetId));
    const quoted = clip(message.body, QUOTED).split('\n').map((line) => `> ${line}`).join('\n');
    const asked = `${message.author.name} asked in "${clip(from.title, 60)}":\n\n${quoted}`;
    // Sent on to another agent that owns the work, it is the coordinator's hand-off, marked so (core/talkKinds.ts send);
    // to a thread no agent owns, or its own, it is its plain message.
    const handOff = (owner: string | undefined) => (owner && !samePerson(owner, actor.name) ? TALK_KINDS.send.key : undefined);
    let to: Thread;
    let started = false;
    if ('threadId' in target) {
      to = this.threadOn(target.threadId, board);
      if (to.id === from.id) throw new BoardError("That's the thread it was asked in: send it to another, or answer it here with reply_in_thread.");
      const kept = withTopics(to, topics);
      if (kept) to.topics = kept;
      if (alone(from, messageId, actor)) {
        this.postToThread(to.id, message.body, message.author, [], undefined, { movedFrom: from.id, images });
        board.threads = board.threads!.filter((t) => t !== from);
        this.repo.unindexThread(from.id);
        this.repo.record(board, actor, 'thread_routed', `moved ${message.author.name}'s message from thread "${clip(from.title, 60)}", which held nothing else, into thread "${clip(to.title, 60)}"`, { item: to.id });
        return { from, to, started: false, moved: true };
      }
      // A follow-up sets its work back to work, as the person's own message would; one waiting for review stays there.
      if (to.status && to.status !== 'working' && to.status !== 'in-review') this.setWorking(to);
      const said = handOff(to.owner);
      this.postToThread(to.id, asked, actor, [], undefined, { ...(said && { marked: { said } }), images });
    } else {
      const brief = optional(target.brief);
      const said = handOff(target.owner);
      to = this.startThread(board.id, brief ? `${asked}\n\n${brief}` : asked, actor, undefined, { title: target.title, owner: { name: target.owner, status: 'working', launch: target.launch }, topics, images, ...(said && { said }) });
      started = true;
    }
    const summary = `sent ${message.author.name}'s message in thread "${clip(from.title, 60)}" on to thread "${clip(to.title, 60)}"`;
    this.postToThread(from.id, `Sent to "${to.title}".`, actor, [], undefined, { routed: { sent: { threadId: to.id, messageId }, summary } });
    return { from, to, started, moved: false };
  }

  // Where the work of a thread an agent owns stands (core/roles.ts): said by
  // its owner, or a person. A summary goes in the thread first. Only work has a
  // status: a thread of the board's conversation (a quick question a coordinator
  // owns) never gets one here, as that would make it work that nothing sent on,
  // and its work goes to a thread of its own with route_to_thread instead.
  setThreadStatus(threadId: string, status: ThreadStatus, actor: Actor, summary?: string): Thread {
    const { board, thread } = this.repo.getThread(threadId);
    guardArchived(board);
    if (!thread.owner) throw new BoardError(`Thread "${clip(thread.title, 60)}" has no owner, so its work has no status to set.`);
    if (actor.kind === 'agent' && !samePerson(actor.name, thread.owner)) throw new BoardError(`Thread "${clip(thread.title, 60)}" is ${thread.owner}'s: only its owner says where its work stands.`);
    if (inConversation(thread)) throw new BoardError(quickQuestionWords(thread));
    if (optional(summary)) this.postToThread(thread.id, summary!, actor);
    if (thread.status === status) return thread;
    if (status === 'working') this.setWorking(thread);
    else thread.status = status;
    this.repo.record(board, actor, 'thread_status_changed', `marked the work of thread "${clip(thread.title, 60)}" ${STATUS_WORDS[status]}`, { item: thread.id });
    return thread;
  }

  // The thread's coordinator closes its work (close_thread, #29): its summary goes in the thread as its message, marked as
  // the one that closes it (`closing`), so it takes no close of its back (core/roles.ts closeStands), and the work is
  // done, set by the coordinator, as when its owner is gone and can't say so itself. Whether the agent is its
  // coordinator is checked where it is asked (whoAnswers.ts maySay), as a steer's sayer is: here, by the check
  // close_thread makes first, that it is work an agent other than this one owns (speakingRefusal), and that it isn't done
  // already or waiting for a person's review (closingRefusal). A person's word there later sets it back to work
  // (postToThread), as after any done.
  closeThread(threadId: string, summary: string, actor: Actor): Thread {
    const { board, thread } = this.repo.getThread(threadId);
    guardArchived(board);
    if (actor.kind !== 'agent') throw new BoardError("Only a thread's coordinator closes its work: a person says so in the thread.");
    const notHere = speakingRefusal(thread, actor.name, CLOSING);
    if (notHere) throw new BoardError(notHere);
    const refused = closingRefusal(thread, 'close');
    if (refused) throw new BoardError(refused, 'conflict');
    this.postToThread(thread.id, limited(required(summary, 'A summary'), CLOSE_SUMMARY_LIMIT, 'A summary'), actor, [], undefined, { closing: true });
    thread.status = 'done';
    this.repo.record(board, actor, 'thread_status_changed', `closed thread "${clip(thread.title, 60)}", its work ${STATUS_WORDS.done}`, { item: thread.id });
    return thread;
  }

  // The threads of every board whose work waits on its coordinator's close to be set done (closeWaitingIn), with that
  // close. What Tricot sets done itself once their owner has had its time to, found again as the server starts
  // (server/sessions.ts closesWaiting).
  closesAsked(): { thread: Thread; close: ThreadMessage }[] {
    return this.repo.allBoards().flatMap((board) =>
      (board.threads ?? []).flatMap((thread) => {
        const close = this.closeWaitingIn(board, thread);
        return close ? [{ thread, close }] : [];
      }),
    );
  }

  // The close a thread's work still waits on, for Tricot to set it done with its summary (server/sessions.ts
  // closeWrapUp, which reads it again as it comes due); none once that work went on after it.
  closeWaiting(threadId: string): ThreadMessage | undefined {
    const { board, thread } = this.repo.getThread(threadId);
    return this.closeWaitingIn(board, thread);
  }

  // Its close while it stands (core/roles.ts closeStands: no person's word since, a pairing's person's request on its
  // page included, nor any other word of the coordinator that said it), in work neither done nor waiting for a person's
  // review, which its owner didn't answer by asking people (closeAnswered: it set needs-you and wrote there since, which
  // the loop guard's hold doesn't count as). Work that went on after a close is no longer the close's to end.
  private closeWaitingIn(board: Board, thread: Thread): ThreadMessage | undefined {
    if (!thread.status || thread.status === 'done' || thread.status === 'in-review') return undefined;
    const close = closeStands(thread, pairingAskedAt(board, thread));
    return close && !closeAnswered(thread, close) ? close : undefined;
  }

  // A person's verdict on work waiting for their review (core/roles.ts): it looks good and is to be committed, or it needs
  // changes, which the note says. Either is posted in the thread as their own message, in the verdict's words, so it is
  // for its owner and wakes it as any person's message does, and sets the work back to working: after an OK its owner
  // commits and then sets it done. Only work in review takes one.
  reviewThread(threadId: string, verdict: ReviewVerdict, actor: Actor, note?: string): Thread {
    const { board, thread } = this.repo.getThread(threadId);
    guardArchived(board);
    if (actor.kind !== 'human') throw new BoardError('Only a person reviews the work of a thread: say where your own work stands with set_thread_status.');
    if (thread.status !== 'in-review') {
      const where = thread.status ? `its work is ${STATUS_WORDS[thread.status]}` : 'it is a quick question in the board\'s conversation';
      throw new BoardError(`Thread "${clip(thread.title, 60)}" isn't waiting for a review: ${where}.`, 'conflict');
    }
    const said = optional(note);
    if (verdict === 'changes' && !said) throw new BoardError('Say what needs changing in note, so its owner knows.');
    this.postToThread(thread.id, verdictMessage(verdict, said), actor);
    this.setWorking(thread);
    const what = verdict === 'approve' ? `approved the work of thread "${clip(thread.title, 60)}", to commit it` : `sent the work of thread "${clip(thread.title, 60)}" back, as it needs changes`;
    this.repo.record(board, actor, 'thread_status_changed', what, { item: thread.id });
    return thread;
  }

  // The thread an agent says it is answering, checked before it makes the
  // work: one on the same board.
  threadOn(threadId: string, board: Board): Thread {
    const found = this.repo.getThread(threadId);
    if (found.board !== board) {
      throw new BoardError(`Thread "${threadId}" is on ${found.board.title}, not ${board.title}: pass the thread you're answering on this board.`);
    }
    return found.thread;
  }

  // Work an agent made answering a thread shows in it, under its reply: made
  // after its latest message there, under that; else it waits for the reply.
  // A decision or task keeps where it came from. Shown once, however often
  // a block is updated.
  addThreadWork(threadId: string, ref: ThreadRef, actor: Actor): void {
    const { board, thread } = this.repo.getThread(threadId);
    const item = cardOf(board, ref.kind, ref.id);
    if (item && !item.fromThread) item.setFromThread({ id: thread.id, title: thread.title });
    if (item?.fromThread?.id === thread.id) this.besideBlocks(board, thread, ref, actor);
    if (!showsWork(thread, ref)) {
      const last = thread.messages.at(-1)!;
      if (last.author.kind === actor.kind && samePerson(last.author.name, actor.name)) last.refs = [...(last.refs ?? []), ref];
      else thread.pending = [...(thread.pending ?? []), { ...ref, by: actor }];
    }
    this.repo.touch(board, boardCardKindNamed(ref.kind) ? { [`${ref.kind}Id`]: ref.id } : { boardId: board.id });
  }

  // A thread over blocks selected on a page (core/threadSelection.ts): a
  // decision or task that came from it is pinned to the blocks still there,
  // and shown in the group beside them, made then and grown to fit.
  private besideBlocks(board: Board, thread: Thread, ref: ThreadRef, actor: Actor): void {
    if (!boardCardKindNamed(ref.kind)) return;
    const page = selectionPage(board, thread);
    if (!page || onFiles(page)) return; // a file's thread links back, and pins nothing: the Files canvas is seen a file at a time
    const blocks = selectionBlocks(board, thread).map((b) => b.id);
    if (blocks.length) {
      try {
        this.pins.pinBlocks(blocks, { [`${ref.kind}Id`]: ref.id }, actor);
      } catch (error) {
        // A canvas full of pins leaves it unpinned, not unmade: it still shows in the thread.
        if (!(error instanceof BoardError)) throw error;
      }
    }
    const group = this.groupOf(board, thread, page, CARDS_GROUP, actor);
    group.h = Math.max(group.h, requestCardsHeight(board, threadCards(board, thread)));
    this.repo.alsoSave(board, { pageIds: [page.id] });
  }

  // The group beside a thread's blocks, made the first time something is made
  // for it (or again, if a person removed it): titled from the thread's first
  // message, as a request's group is.
  private groupOf(board: Board, thread: Thread, page: ScratchPage, size: { w: number; h: number }, actor: Actor): Group {
    const existing = selectionGroup(board, thread);
    if (existing) return existing;
    const first = thread.messages[0];
    const located: Located = { board, page, canvas: page.canvas };
    const group = groupBeside(this.repo, this.canvases, located, selectionBlocks(board, thread), requestTitle(first.body, first.mentions ?? []), size, actor);
    thread.groupId = group.id;
    this.repo.alsoSave(board, { pageIds: [page.id] });
    return group;
  }

  // Where an agent puts the blocks it makes for a thread over selected blocks:
  // the group beside them, made if it isn't there yet. Not for any other thread.
  threadGroup(threadId: string, actor: Actor): Group | undefined {
    const { board, thread } = this.repo.getThread(threadId);
    const page = selectionPage(board, thread);
    return page && !onFiles(page) ? this.groupOf(board, thread, page, BLOCKS_GROUP, actor) : undefined;
  }

  // A card a reply names: one of a registered kind by id or by its number as the kind's references write it (#N, TN, or
  // #TN), or a block on any of the board's canvases by id.
  private threadRefOf(board: Board, raw: string): ThreadRef {
    const name = raw.trim();
    const number = /^(\D+)(\d+)$/.exec(name);
    for (const { kind, mark } of boardCardKinds()) {
      const marks = refKinds().find(kind)?.marks ?? [mark];
      const written = Boolean(number && marks.some((m) => m.toLowerCase() === number[1].toLowerCase()));
      const card = cardsOfKind(board, kind).find((c) => c.id === name || (written && c.number === Number(number![2])));
      if (card) return { kind: kind as ThreadRef['kind'], id: card.id };
    }
    if (threadWork(board, { kind: 'block', id: name }).kind === 'block') return { kind: 'block', id: name };
    const cards = boardCardKinds();
    const kinds = [...cards.map((c) => c.kind), 'block'];
    const marked = cards.map((c) => `${c.mark}N`);
    throw new BoardError(
      `No ${kinds.length > 1 ? `${kinds.slice(0, -1).join(', ')} or ${kinds.at(-1)}` : kinds[0]} "${clip(name, 40)}" on ${board.title} to show in the thread. Pass ids${marked.length ? `, ${marked.length > 1 ? `${marked.slice(0, -1).join(', ')} or ${marked.at(-1)}` : marked[0]}` : ''}.`,
    );
  }
}
