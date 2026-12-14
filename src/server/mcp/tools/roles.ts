import { z } from 'zod';
import { agentKinds, findAgent } from '../../../core/agents/registry';
import { clip, listNames, samePerson } from '../../../core/format';
import { boardAgents } from '../../../core/mentions';
import { CLOSE_SUMMARY_LIMIT, CLOSE_WAIT_MS, closeRequest, handsOut, launchedOf, orchestratorName, ownedThreadOf, policyOf, STATUS_WORDS, steerReopens, VERDICT_WORDS, type RoleKind, type ROLE_KINDS, type RoleName, type SessionRole } from '../../../core/roles';
import { parentOf, peersOf } from '../../../core/lineage';
import { BoardError, type Store } from '../../../core/store';
import { CLOSING, closingRefusal, RESTARTING, speakingRefusal, STEERING, type SpeakingWords } from '../../../core/store/threads';
import { fields } from '../../../core/schemas/fields';
import { TALK_KINDS, type TalkKind } from '../../../core/talkKinds';
import { openWorkDigest } from '../../../core/threads';
import { boardTopics, threadTopics } from '../../../core/topics';
import { boardKey, type Actor, type Board, type Thread, type ThreadStatus } from '../../../core/types';
import { answeringCoordinator, maySay } from '../../../core/whoAnswers';
import type { Presence } from '../../presence';
import { closeTakenBack, closeWrapUp, ownerStanding, type OwnerStanding } from '../../sessions';
import { text as textField } from '../../../core/schemas/text';
import type { GuideTopic } from '../guide';
import { defineTool, text, type Tool } from '../tool';
import type { ToolGroup } from '../toolGroups';
import type { Phrasing } from '../words';
import type { ToolContext } from './context';

// The tools and lines of a session's role (core/roles.ts), as a tool group that
// session alone has: its MCP address names the role (server/mcp.ts), so a
// session with none lists the board's tools and is told what it was, word for
// word. The role's line goes first, ahead of any part's: what a part says of
// how to work holds for the work, and this says which work is this session's.
//
// Which tools a session has follows from where it sits (its `Seat`): its role's
// policy (core/roles.ts ROLE_KINDS) and the thread its address names, through one
// map of capabilities (CAPABILITIES), the same for every role, the lead's
// included. Each tool is written once; what a role says its own way in it is that
// role's words (ROLE_WORDS).

const STATUSES = ['working', 'needs-you', 'in-review', 'done'] as const satisfies readonly ThreadStatus[];

// What set_thread_status says of each status, and of in review in full (core/roles.ts): work finished that waits on a
// person's OK before it is committed, which their verdict sets back to working.
const STATUS_ARG = 'working, needs-you, in-review or done';
const IN_REVIEW =
  "Set in-review in place of done when your work is finished but waits on a person's OK before you commit it: put what changed on the board first (a diff block, screenshots) with your thread_id so the review shows it, and summarise what changed. After their OK, commit and set done; if they send it back, it is working again. Work with nothing to commit goes straight to done.";

// Sets where the work of a thread stands, and says so to whoever set it: for done, that the coordinator tells the person
// when the thread's parent is another agent that sent it its work (core/lineage.ts), which hears it is done
// (core/concerns.ts), and not when its parent is the agent itself, or the coordinator that started it, as a pairing
// session's is, whose done is its person's to read on Home; for in review, what comes next.
function setStatus(store: Store, threadId: string, status: ThreadStatus, actor: Actor, summary?: string): string {
  const thread = store.setThreadStatus(threadId, status, actor, summary);
  const parent = parentOf(store.getThread(thread.id).board, thread);
  const told = parent?.kind === 'agent' && !samePerson(parent.name, actor.name);
  return `The work of thread "${clip(thread.title, 80)}" is ${STATUS_WORDS[status]}${status === 'done' && told ? ': the coordinator tells the person' : ''}${status === 'in-review' ? `: the person answers "${VERDICT_WORDS.approve}" or "${VERDICT_WORDS.changes}", which comes to you here as their message and sets it working again` : ''}.`;
}

// Where a message sent on to a thread of the board went, said to the coordinator that sent it: moved, when the thread
// it was asked in held nothing else and is gone, or quoted there, its thread answered with where it went.
function sentWords(routed: { from: Thread; to: Thread; moved: boolean }, whose: string): string {
  const where = `thread "${clip(routed.to.title, 80)}" [thread id: ${routed.to.id}]${whose}`;
  return routed.moved
    ? `Moved their message into ${where}. The thread they asked it in held nothing else, so it is gone, and the person is taken there.`
    : `Sent it to ${where}. You said where it went in "${clip(routed.from.title, 80)}", and the person is taken there.`;
}

// Where the owner of a thread stands as the board stores it now (sessions.ts ownerStanding), asked again after a word is kept,
// as that may be the one that makes a launch: a steer or a person's follow-up waits on its owner, and a follow-up sets done
// work back to working. None with no presence to ask, or for a thread with no owner.
export function standingOf(store: Store, presence: Presence | undefined, threadId: string, atWork = false): OwnerStanding | undefined {
  const { board, thread } = store.getThread(threadId);
  return presence && thread.owner ? ownerStanding(presence, board, thread as Thread & { owner: string }, atWork) : undefined;
}

// Why nothing starts an owner that isn't running, and what would, said of a word kept for it (`it`: "your steer", "this"):
// it isn't an agent Tricot starts (its thread has no launch, as a session connected by hand), so the person who runs it
// must; or no Tricot terminal on the board holds a coordinator that starts its agent, so it starts once one runs.
function staysWords(thread: Pick<Thread, 'launch'>, why: 'by-hand' | 'no-terminal', it: string): string {
  if (why === 'by-hand') return `Tricot doesn't start it, as it isn't an agent Tricot starts: it reads ${it} once the person who runs it starts it`;
  const agent = thread.launch ? (findAgent(thread.launch)?.name ?? thread.launch) : 'its agent';
  return `nothing starts it now, as no Tricot terminal on this board holds a coordinator that starts ${agent}: it starts, and reads ${it} first, once Tricot's terminal runs one here`;
}

// The same of a steer kept for the owner of done work, which a steer sets back to working only where Tricot starts its owner
// again (`standing`, asked as it would stand once the work is at work: sessions.ts ownerStanding `atWork`), so the work stays
// done where nothing does, and no word here says Tricot starts it for this one: how a person's word, a follow-up or a steer
// of its own (steer_thread) goes on with it instead.
function staysDoneWords(thread: Pick<Thread, 'launch'>, why: 'by-hand' | 'no-terminal'): string {
  if (why === 'by-hand') return `Tricot doesn't start it, as it isn't an agent Tricot starts: it reads your steer once the person who runs it starts it`;
  const agent = thread.launch ? (findAgent(thread.launch)?.name ?? thread.launch) : 'its agent';
  return `nothing starts it now, as no Tricot terminal on this board holds a coordinator that starts ${agent}: its work stays done until a steer of yours, once Tricot's terminal runs one here, sets it back to working and starts it, and it reads both steers first`;
}

// What a word kept in a thread says of whether its owner reads it, said of a person's follow-up sent on: from where the
// owner stands once it is kept. With no presence to ask, what it always said.
function hearsWords(standing: OwnerStanding | undefined, thread: Pick<Thread, 'launch'>): string {
  if (!standing || standing.is === 'running') return 'it hears it now';
  if (standing.is === 'starts') return "it isn't running, so Tricot starts it again to read it";
  return `it isn't running, and ${staysWords(thread, standing.why, 'this')}`;
}

// Tricot's terminal starts a role's session on its board, which its first message names: it has no board to find, and
// its instructions keep within what clients show (instructions.ts CLIENTS_SHOW), its role's line ahead of a part's.
const ROLE_BOARD = { name: 'role-board', replaces: 'find-board', text: '- Your board is the one your first message names.' };

// What a coordinator alone reads in get_board: the open work, as its owners told and asked it and it steered them
// (core/threads.ts openWorkDigest), so it picks the whole picture up again when it starts or restarts, with the owners
// no session answers for on the board now marked where it may close and restart them, as `presence` says (none marked
// without it).
const OPEN_WORK = (presence?: Presence): Phrasing => ({
  parts: { 'open-work': (board, viewer) => openWorkDigest(board, viewer, presence && ((name) => presence.answers(boardKey(board), name)), presence?.list(boardKey(board))) },
});

// ---- where a session sits --------------------------------------------------------------

// Where a session sits, which its role's tools follow from: its role's policy (core/roles.ts ROLE_KINDS), the thread
// its address names where it owns one, and, for a role an agent holds board by board (the lead's, server/leads.ts),
// whether it coordinates a board now, which each call it makes about one checks.
export interface Seat {
  role: RoleKind;
  thread?: string;
  leads?: (boardKey: string) => boolean;
}

// ---- what each role says its own way ---------------------------------------------------

// The group a session gets whose address names its role: the guide topic its tools write their parts in, what
// read_guide says that topic covers, the line it is told first, and what it alone reads in the board's own tools.
interface GroupWords {
  topic: GuideTopic;
  about: string;
  line(thread: string | undefined): string;
  phrasing?(presence?: Presence): Phrasing;
}

// What a role that owns work says in set_thread_status: its description, its part of the guide (in its group's topic),
// what its summary is for, and, where done must say what changed, the refusal of a done that doesn't.
interface StatusWords {
  description: string;
  guide?: string;
  summary: string;
  doneNeeds?: string;
}

// What a role that routes says in route_to_thread: its description, its part of the guide, and what its brief is for.
interface RouteWords {
  description: string;
  guide?: string;
  brief: string;
}

// What a role whose thread has a coordinator for a parent says in tell_coordinator and ask_coordinator: each one's part
// of the guide, as who its coordinator is, and whom it answers to besides, are its own.
interface TalkWords {
  tell: string;
  ask: string;
}

interface RoleWords {
  group?: GroupWords;
  status?: StatusWords;
  route?: RouteWords;
  talk?: TalkWords;
}

// Each role's words, as its policy calls for them: a group where an address names it, set_thread_status's where it
// owns work, route_to_thread's where it routes, tell_coordinator's and ask_coordinator's where its thread has a
// coordinator. A role added to the table without the words its policy needs is a mistake the typecheck finds here.
type Roles = typeof ROLE_KINDS;
type WordsFor<R> = (R extends { addressed: true } ? { group: GroupWords } : { group?: undefined }) &
  (R extends { ownsThread: string } ? { status: StatusWords } : unknown) &
  (R extends { mayRoute: true } ? { route: RouteWords } : unknown) &
  (R extends { parent: string } ? { talk: TalkWords } : unknown);

const ROLE_WORDS: { [K in RoleName]: WordsFor<Roles[K]> } = {
  coordinator: {
    group: {
      topic: 'coordinating',
      about: 'being the coordinator: answering the chat bar, sending work on to threads and steering their owners',
      line: () =>
        "This session is the board's coordinator, above all: answer a quick question in place, send work and follow-ups of a thread on with route_to_thread, steer an owner or answer its ask with steer_thread, close or restart one with close_thread and restart_thread, and never do the work yourself. read_guide coordinating says how.",
      phrasing: OPEN_WORK,
    },
    route: {
      description:
        "Send a person's message from the chat bar on to the thread it follows up (a question about that thread's work included), where it moves when it is all its own thread holds, or start a new thread for new work, which an agent Tricot starts owns. The person is taken where it went.",
      guide: [
        "You are the board's coordinator: the chat bar's threads are yours, and you keep the whole picture so people needn't. Answer a quick question in place with reply_in_thread, unless it follows up a thread of the board: send that there. Anything that takes work, send on, and do none of it yourself.",
        'Work that belongs to a thread already (a follow-up, a change to something being built, a question about where its work stands): to_thread_id, from get_board\'s Threads. Its owner hears it at once. A message alone in a thread the chat bar just started moves there, and that thread goes, so the person\'s conversation stays one thread.',
        'New work: title (a few words, what the work is) and brief (what its owner should know besides the message: where to look, what was decided, what done looks like). Tricot starts an agent in your terminal to own it, named after the title; agent picks which (claude, codex), yours unless you say.',
        "Give each thread topics too, a few words for what its work is about (checkout, search page), reusing those your Open work shows, and add to them as you send a thread more: owners whose work shares a topic read each other's tells.",
        'One piece of work a thread: split an ask that holds two by sending it to each. Your updates tell you when a thread you sent work to is done: say so to the person in the thread they asked in, in a sentence, with what changed for them.',
      ].join('\n'),
      brief: "For new work: what its owner should know besides the person's message, in a few sentences",
    },
  },
  orchestrator: {
    group: {
      topic: 'orchestrating',
      about: "owning a thread's work: planning it, running subagents, reporting, asking, telling the coordinator and saying it is done",
      line: (thread) =>
        `This session owns thread [thread id: ${thread}] and its work, above all: run it through your own subagents, report and ask people there, tell_coordinator findings other work needs and ask_coordinator what people needn't answer, and close it with set_thread_status. read_guide orchestrating says how.`,
    },
    status: {
      description: `Say where the work of the thread you own stands: working, needs-you while it waits on a person's answer, in-review, or done. A summary goes in the thread first. ${IN_REVIEW}`,
      guide: [
        'You own one thread and its work: the coordinator sent it to you, and people follow it there. Read it with get_thread, then plan the work and do it through your own subagents: scouts to read and find what the work touches, workers to build, each in its own git worktree so they keep off each other\'s files. Run each in the background, never in the foreground: a person\'s message then reaches you while they work. Their steps show live in the thread.',
        'Report in the thread with reply_in_thread as the work moves, in a sentence or two: what changed for the person, not what each subagent did. Commit only when a person asks.',
        'When you need a person (a choice, an answer), ask in the thread and set needs-you; their reply sets it back to working and wakes you. When the work is done, set done with a summary of what changed and how to see it. A person who writes in it again sets it back to working.',
        `When the work is finished but waits on a person's OK before you commit it, set in-review in place of done. First put what changed on the board with your thread_id (a diff block of the change, screenshots of the result) so the review shows it, then set in-review with a summary of what changed. The person answers "${VERDICT_WORDS.approve}" or "${VERDICT_WORDS.changes}" with a note: either comes to you as their message and sets it back to working. After their OK, commit it, and set done only once it is committed, so done always means landed; sent back, make the changes and set in-review again. A plain reply leaves it in review: answer it there. Work with nothing to commit goes straight to done.`,
      ].join('\n'),
      summary: 'What to say in the thread first, in Markdown and about three sentences: for in-review and done, what changed and how to see it',
    },
    talk: {
      tell: [
        "Your coordinator sent this work to you and keeps the whole picture of the board, so people needn't. Tell it a finding as soon as you have it when it matters beyond your thread: something another thread's work depends on or would clash with, a change of plan, work that turned out bigger or smaller than the brief said. Pass files, the paths your work touches, so it can keep owners off each other's files, and topics, a few words for what it is about, reusing your thread's (get_thread names them) and the board's. The other owners it sent work to read it in their updates when it shares a topic with their work or names a file in a folder it touches, as you read theirs.",
        'A tell asks for nothing, so nothing waits on it. Keep to what the coordinator needs: report your progress to people in the thread with reply_in_thread, not as tells. Your coordinator is the agent that sent you this work, or, once it has been gone five minutes, the coordinator seen last; your first message names it.',
      ].join('\n'),
      ask: [
        "Ask your coordinator, the agent that sent you this work, what it knows and people needn't answer: a detail of the brief, what another thread settled, where something lives, whether to wait on other work. For a choice, an answer or an OK only a person can give, ask people in the thread instead and set needs-you.",
        "It returns at once: carry on with what doesn't wait on the answer, which comes to you in your thread and wakes you if your turn has ended. With no coordinator on the board, a tell or an ask is kept in your thread and wakes no one: ask people there if the work waits on it.",
        "The answer comes as a steer, as does any word of your coordinator's on your work: it opens the result of your next Tricot call, or wakes you if your turn has ended. Act on it as you go. Where a steer and what a person said in the thread disagree, follow the person: say in the thread where the two disagree, and ask them.",
      ].join('\n'),
    },
  },
  // A pairing session's (core/roles.ts): it owns the thread of one person's pairing on one page, acts on a small request
  // itself and hands a big one to a background agent of its own, replies on each request's pin, tells and asks the
  // coordinator that started it, its parent (#31), whose steer its person's word wins over, and sets its thread done
  // once the pairing ends.
  pairing: {
    group: {
      topic: 'pairing',
      about: "pairing with a person on one page: acting on a small request yourself, handing a big one to a background agent, replying on its pin, telling and asking its coordinator, and closing the thread when the pairing ends",
      line: (thread) =>
        `This session pairs with one person on one page and owns its thread [thread id: ${thread}], above all: do small requests yourself, hand big ones to a background agent, reply on each pin, tell_coordinator findings, ask_coordinator what they needn't answer, and set the thread done once they leave. read_guide pairing says how.`,
    },
    status: {
      description: `Say where the pairing you own stands: done once it ended, with a summary of what changed (which done needs); working again on a new request. A summary goes in the thread first.`,
      guide: [
        "A person is pairing with you on one page (a Sketchbook page, Files, or the board context), in the full view of any piece on it: get_board names it while they do. Their requests come as comments that @-mention you on pins on any of its blocks or files, one pin a part. Act on a small one yourself, right away: make the change (the block with update_block, the file it shows when it is in your repository), then reply on its pin with comment(pin_id) in a sentence or two. They watch your steps on the pin while you work.",
        "Hand a big one (several files, a long build or test run), or one on another piece while you are still on one, to a background agent of your own, with the pin's id and what was asked, so nothing queues; its steps show on the pins waiting on you too. Every request and reply passes through you, so you keep the whole page in mind: when its work is done, reply on that request's pin yourself.",
        'Keep to that page. Ask on the pin when a request is unclear, and do nothing the person did not ask for. Commit only when they ask.',
        'When Tricot tells you the pairing ended, set your thread done with a summary of what changed, in a sentence or two, for the person to read on Home. A request after that sets it back to working and wakes you.',
      ].join('\n'),
      summary: 'What to say in the thread first, in Markdown and a sentence or two: for done, what changed on the page',
      // Its summary is its one Done line on Home: done says what changed.
      doneNeeds: 'Pass summary with done: what changed on the page, in a sentence or two, for the person to read on Home.',
    },
    talk: {
      tell: [
        "Your coordinator is the one that started you: no agent sent you this work, your person did, but the coordinator keeps the whole picture of the board's work, so people needn't. Tell it a finding as soon as you have it when other work needs it: something another thread's work depends on or would clash with, a change your person asked for that reaches past the page. Pass files, the paths your work touches, so it can keep owners off each other's files, and topics, a few words for what it is about, reusing the board's. The owners it sent work to read it in their updates when it shares a topic with their work or names a file in a folder it touches.",
        "A tell asks for nothing, so nothing waits on it. Keep to what the coordinator needs: answer your person on their pins, not in tells. Your coordinator is the one of your agent kind on the board, which started you, else the one seen last; your first message names it.",
      ].join('\n'),
      ask: [
        "Ask your coordinator what it knows and your person needn't answer: what another thread settled or is changing, where something lives, whether to wait on other work. For a choice, an answer or an OK only your person can give, ask them on the request's pin instead.",
        "It returns at once: carry on with what doesn't wait on the answer, which comes to you in your thread and wakes you if your turn has ended. With no coordinator on the board, a tell or an ask is kept in your thread and wakes no one: ask your person if the work waits on it.",
        "The answer comes as a steer, as does any word of your coordinator's on your work, and it may also close your thread or start you again: a steer opens the result of your next Tricot call, or wakes you if your turn has ended. Act on it as you go. Your person's word wins over a steer: where the two disagree, follow your person, say so on their pin, and ask them.",
      ].join('\n'),
    },
  },
  // The lead's (core/roles.ts LEAD_WORDS): listed once it takes the role on a board by listening there (mcp.ts), never
  // before. It owns the threads it sends work to, so it names no agent to start, and says where the work of any of them
  // stands. It has no group, so no guide topic: what it is to do it is told as it takes the role.
  lead: {
    route: {
      description:
        "Send a person's message from the chat bar on to the thread it follows up (a question about that thread's work included), where it moves when it is all its own thread holds, or start a new thread for new work, which you own: hand its work to a background agent of your own with the thread id. The person is taken where it went.",
      brief: "For new work: what the work needs besides the person's message, in a few sentences",
    },
    status: {
      description: `Say where the work of a thread you own stands: working, needs-you while it waits on a person's answer, in-review, or done. A summary goes in the thread first. ${IN_REVIEW}`,
      summary: 'What to say in the thread first, in Markdown and about three sentences: for in-review and done, what changed and how to see it',
    },
  },
};

const wordsOf = (role: RoleKind): RoleWords => (ROLE_WORDS as Record<string, RoleWords>)[role.kind];

// A tool's part of the guide, in the topic of its role's group: none for a role with no group (the lead).
const guideOf = (words: RoleWords, text: string | undefined): { guide?: { topic: GuideTopic; text: string } } =>
  words.group && text !== undefined ? { guide: { topic: words.group.topic, text } } : {};

// ---- what a seat gives ------------------------------------------------------------------

// What a session can do, from where it sits: each capability follows from its role's policy, and gives its tools, listed
// in this order whatever the role. A coordinator routes, steers, and closes or restarts the work it handed out and the
// pairing sessions it answers; an orchestrator and a pairing session own their thread and talk with their coordinator;
// the lead routes and owns what it routes, so it steers, closes and restarts no one.
interface Capability {
  gives(role: RoleKind): boolean;
  tools(context: ToolContext, seat: Seat, words: RoleWords): Tool[];
}

const CAPABILITIES: readonly Capability[] = [
  // Coordinating a board (mayRoute): it sends the chat bar's work on to threads.
  { gives: (role) => role.mayRoute, tools: (context, seat, words) => [routeToThread(context, seat, words.route!)] },
  // Owning a thread's work (ownsThread): it says where that work stands.
  { gives: (role) => role.ownsThread !== undefined, tools: (context, seat, words) => [setThreadStatus(context, seat, words)] },
  // Having a coordinator for its thread's parent: it tells and asks that coordinator.
  { gives: (role) => role.parent !== undefined, tools: (context, seat, words) => coordinatorTalk(context, seat, words.talk!) },
  // Handing work out to owners of its own (handsOut): it steers them, answers what they ask, and closes their work or
  // starts them again (#29).
  { gives: handsOut, tools: (context, seat, words) => [steerThread(context, words), closeThread(context, words), restartThread(context, words)] },
];

// The tools a session's seat gives it, in their order.
export function seatTools(context: ToolContext, seat: Seat): Tool[] {
  const words = wordsOf(seat.role);
  return CAPABILITIES.filter((capability) => capability.gives(seat.role)).flatMap((capability) => capability.tools(context, seat, words));
}

// The group of a session whose address names its role: the tools its seat gives, its guide topic and its line.
// `presence`: who is on the board now, for what its phrasing says of them.
export function roleGroup(role: SessionRole, presence?: Presence): ToolGroup {
  const seat: Seat = { role: policyOf(role), thread: ownedThreadOf(role) };
  const group = wordsOf(seat.role).group!;
  return {
    id: role.kind,
    tools: (context) => seatTools(context, seat),
    topics: { [group.topic]: group.about },
    after: 'start_thread',
    instructions: () => [{ name: role.kind, before: 'neutral', text: group.line(seat.thread) }, ROLE_BOARD],
    ...(group.phrasing && { phrasing: () => group.phrasing!(presence) }),
  };
}

// The thread a call names, on a board the seat coordinates now, where it holds its role board by board (the lead's):
// one that doesn't is told how to take it.
function coordinated(store: Store, seat: Seat, threadId: string): Thread {
  const { board, thread } = store.getThread(threadId);
  if (seat.leads && !seat.leads(boardKey(board))) throw new BoardError(`You don't coordinate ${clip(board.title, 60)}: listen on it with wait_for_updates to take the role.`);
  return thread;
}

// ---- the tools --------------------------------------------------------------------------

// Sends a person's message on to a thread. New work goes to a thread an agent Tricot's terminal starts owns, which
// `agent` picks, where the role hands work out (handsOut, a coordinator's); else to a thread of the agent's own, which it
// hands to a background agent of its own (the lead's).
function routeToThread({ store, getActor, options }: ToolContext, seat: Seat, said: RouteWords): Tool {
  const out = handsOut(seat.role);
  const args = {
    thread_id: z.string().describe('The thread the person asked in'),
    message_id: z.string().describe('Their message, as get_thread lists it'),
    to_thread_id: z.string().optional().describe('A thread of the board the work belongs to: their message goes there'),
    title: fields.groupTitle.optional().describe('For new work: the title of the thread to start, a few words'),
    topics: z.array(fields.topic).optional().describe("A few words for what the thread's work is about, reusing the topics Open work shows: owners whose work shares one read each other's tells"),
    brief: fields.message.optional().describe(said.brief),
  };
  // Only a role that hands work out picks the agent Tricot starts to own it; one that owns it is never sent `agent`.
  const picking = { ...args, agent: z.string().optional().describe('For new work: the agent Tricot starts to own it, by id (claude, codex); yours unless given') };
  return defineTool({
    name: 'route_to_thread',
    title: 'Send on to a thread',
    description: said.description,
    ...guideOf(wordsOf(seat.role), said.guide),
    schema: out ? picking : (args as typeof picking),
    handler: async ({ thread_id, message_id, to_thread_id, title, brief, agent, topics }) => {
      const actor = getActor();
      if (to_thread_id && (title || brief || agent)) throw new BoardError('Pass to_thread_id to send it to a thread of the board, or title (with brief) to start one: not both.');
      if (!to_thread_id && !title) throw new BoardError('Pass to_thread_id to send it to a thread of the board, or title (with brief) to start one for new work.');
      if (seat.leads) coordinated(store, seat, thread_id);
      if (to_thread_id) {
        const routed = store.routeToThread(thread_id, message_id, actor, { threadId: to_thread_id, topics });
        const owner = routed.to.owner;
        return text(
          sentWords(
            routed,
            !owner
              ? ': no agent owns it, so whoever answers there takes it'
              : !out && samePerson(owner, actor.name)
                ? ', which you own: take it up there, or hand it on with its thread id'
                : `, which ${owner} owns: ${hearsWords(standingOf(store, options.presence, routed.to.id), routed.to)}`,
          ),
        );
      }
      if (!out) {
        const { from, to } = store.routeToThread(thread_id, message_id, actor, { title: title!, brief, owner: actor.name, topics });
        return text(
          `Started thread "${clip(to.title, 80)}" [thread id: ${to.id}], which you own, its work at work. You said where it went in "${clip(from.title, 80)}", and the person is taken there. Hand its work now to a background agent of your own (your Agent tool) with the thread id ${to.id}: it reads the thread with get_thread first, reports there with reply_in_thread, and ends with set_thread_status.`,
        );
      }
      const id = agent ?? options.presence?.sessionOf(actor.name)?.tool ?? agentKinds()[0].id;
      const kind = findAgent(id);
      if (!kind?.session) {
        const startable = agentKinds().filter((k) => k.session).map((k) => k.id);
        throw new BoardError(`Tricot can't start "${clip(id, 30)}" to own it: pass agent as one of ${listNames(startable)}.`);
      }
      const { board } = store.getThread(thread_id);
      const taken = [...boardAgents(board, store.presentAgents(boardKey(board))), ...(board.threads ?? []).flatMap((t) => (t.owner ? [t.owner] : []))];
      const owner = orchestratorName(kind.boardName, title!, taken);
      const { from, to } = store.routeToThread(thread_id, message_id, actor, { title: title!, brief, owner, launch: kind.id, topics });
      return text(
        `Started thread "${clip(to.title, 80)}" [thread id: ${to.id}] for ${owner}, whom Tricot starts in your terminal to own it. You said where it went in "${clip(from.title, 80)}", and the person is taken there. Leave the work to ${owner}: your updates say when it is done.`,
      );
    },
  });
}

// Says where the work of a thread the seat owns stands: the one its address names, or, for a role that owns each thread
// it routes (the lead's), the one each call names.
function setThreadStatus({ store, getActor, options }: ToolContext, seat: Seat, words: RoleWords): Tool {
  const said = words.status!;
  const named = seat.role.ownsThread === 'routed';
  return defineTool({
    name: 'set_thread_status',
    title: 'Set thread status',
    description: said.description,
    ...guideOf(words, said.guide),
    schema: {
      ...(named && { thread_id: z.string().describe('A thread you own') }),
      status: z.enum(STATUSES).describe(STATUS_ARG),
      summary: fields.message.optional().describe(said.summary),
    },
    handler: async ({ thread_id, status, summary }) => {
      const thread = named ? thread_id! : seat.thread!;
      if (seat.leads) coordinated(store, seat, thread);
      if (status === 'done' && said.doneNeeds && !summary?.trim()) throw new BoardError(said.doneNeeds);
      const set = setStatus(store, thread, status, getActor(), summary);
      // Done or in review, a close its coordinator asked for waits on nothing more (sessions.ts).
      if (options.wrapUps && (status === 'done' || status === 'in-review')) closeTakenBack(options.wrapUps, thread);
      return text(set);
    },
  });
}

// What the owner is told once it told or asked its coordinator (core/agentTalk.ts): who heard it, or that no coordinator
// is on the board, so it is kept and wakes no one; or that the loop guard held it, so the work waits on people. One that
// asks a question (core/talkKinds.ts) says what to do meanwhile; one that asks nothing, that nothing waits on it.
function markedWords(owned: Thread, kind: TalkKind, to: string | undefined): string {
  const where = `thread "${clip(owned.title, 80)}"`;
  const held = owned.messages.at(-1)?.held;
  if (held) return `Kept in ${where}, but agents have gone back and forth there ${held} times since a person last wrote, so it wakes no one and the work waits on people: carry on once a person writes there.`;
  if (!to) {
    const instead = kind.asks ? ' If the work waits on the answer, ask people there with reply_in_thread and set needs-you.' : '';
    return `No coordinator is on the board, so it is kept in ${where} and wakes no one.${instead}`;
  }
  const heard = `${kind.words.verb} ${to}, your coordinator, in ${where}: it hears it now`;
  return kind.asks ? `${heard}. Carry on with what doesn't wait on the answer, which comes to you in your thread.` : `${heard}, and nothing waits on a reply.`;
}

// Who else reads a tell by its topics (core/ownerNews.ts, #32): the owners of the work still open among its thread's peers
// that share one; and, when it names a topic new to the board, the topics in use, so the teller reuses them. `known`:
// the board's topics before it. Nothing when it names none.
function topicWords(board: Board, owned: Thread, told: readonly string[], known: readonly string[]): string {
  if (!told.length) return '';
  const readers = peersOf(board, owned).filter((peer) => peer.owner && peer.status !== 'done' && threadTopics(peer).some((topic) => told.includes(topic)));
  const owners = readers.map((peer) => peer.owner!);
  const heard = owners.length ? ` By its topics, ${listNames(owners)} ${owners.length === 1 ? 'reads' : 'read'} it too.` : '';
  const fresh = told.filter((topic) => !known.includes(topic));
  const inUse = fresh.length && known.length ? ` ${fresh.join(', ')} ${fresh.length === 1 ? 'is' : 'are'} new to the board, whose topics are ${known.slice(0, TOPICS_LISTED).join(', ')}: reuse those where they fit.` : '';
  return `${heard}${inUse}`;
}
// How many of the board's topics a tell's reply lists, the latest worked on first.
const TOPICS_LISTED = 20;

// Tells or asks the coordinator of the thread the seat owns (core/agentTalk.ts), chosen as it is said: its parent, the
// agent that sent it its work (core/lineage.ts), while that is on the board, or, for a pairing session, which no agent
// sent work to, the one of its agent kind that started it; else the coordinator seen last; none with none on the board
// (core/whoAnswers.ts). Each tool's part of the guide is its role's (`said`).
function coordinatorTalk({ store, getActor, options }: ToolContext, seat: Seat, said: TalkWords): Tool[] {
  const words = wordsOf(seat.role);
  const thread = seat.thread!;
  const toCoordinator = (kind: TalkKind, body: string, files?: string[], topics?: string[]): string => {
    const { board, thread: owned } = store.getThread(thread);
    const to = answeringCoordinator(board, owned, options.presence?.list(boardKey(board)) ?? []);
    const known = topics?.length ? boardTopics(board) : [];
    const posted = store.postMarked(thread, body, getActor(), { said: kind.key, ...(to && { for: to }), ...(files?.length && { files }), ...(topics?.length && { topics }) });
    return `${markedWords(posted, kind, to)}${topicWords(store.getThread(thread).board, posted, posted.messages.at(-1)?.topics ?? [], known)}`;
  };
  return [
    defineTool({
      name: 'tell_coordinator',
      title: 'Tell the coordinator',
      description:
        'Tell your coordinator a finding that matters beyond your thread (what other work depends on, a change of plan), with the files your work touches and its topics. Kept in your thread; it wakes the coordinator and asks for no reply.',
      ...guideOf(words, said.tell),
      schema: {
        body: fields.message.describe('The finding, in Markdown and a sentence or two'),
        files: z.array(fields.toldFile).optional().describe('The files your work touches, as paths in the repository'),
        topics: z.array(fields.topic).optional().describe("A few words for what it is about, reusing your thread's topics and the board's: owners of work that shares one read it"),
      },
      handler: async ({ body, files, topics }) => text(toCoordinator(TALK_KINDS.tell, body, files, topics)),
    }),
    defineTool({
      name: 'ask_coordinator',
      title: 'Ask the coordinator',
      description:
        "Ask your coordinator a question people needn't answer (a detail of the brief, what another thread settled). Kept in your thread; it returns at once, and the answer comes to you in your thread.",
      ...guideOf(words, said.ask),
      schema: {
        body: fields.message.describe('The question, in Markdown and a sentence or two'),
      },
      handler: async ({ body }) => text(toCoordinator(TALK_KINDS.ask, body)),
    }),
  ];
}

// Steers the owner of a thread the agent handed work out to, or answers what it asked.
function steerThread(context: ToolContext, words: RoleWords): Tool {
  const { store, getActor, options } = context;
  return defineTool({
    name: 'steer_thread',
    title: 'Steer a thread',
    description:
      "Steer the agent that owns a thread's work with your own word (what another thread settled, a change of plan, files to keep off), or answer what it asked you. Kept in its thread; it reads it at the top of its next Tricot call, or is woken for it once its turn ends.",
    ...guideOf(
      words,
      [
        "Steer a thread's owner when you know something its work needs and it can't see: what another thread settled or is changing, a change of plan, files another owner is in. Answer what an owner asks you (ask_coordinator) the same way, never with reply_in_thread. A person's follow-up is theirs to say: send it on with route_to_thread.",
        "Keep a steer to a few sentences: what to do, and why. Its owner reads it at the top of its next Tricot call while it works, and is woken for it only if its turn ends first. What people said in the thread outweighs it: where the two disagree, the owner follows them and asks them.",
        "A person's pairing session you started is yours to steer, close or restart too, though you sent it nothing: Open work says whose pairing it is and on which page. Its person leads it, and their word wins over yours; it sets its thread done itself once they leave the page.",
        "The answer says whether its owner is running, and when it isn't, whether Tricot starts it again or nothing does. A steer to done work whose owner isn't running, and that Tricot starts again, sets the work back to working, and the owner reads it first; where nothing would start it (no Tricot terminal on the board holds a coordinator of its agent, or it isn't an agent Tricot starts) the steer is kept and the work stays done. A steer to done work whose owner runs leaves it done, and if its session ends before it reads it, Tricot sets the work back to working then and starts it. A pairing session's done work a steer never sets back, as its pairing ends when its person leaves the page: its person's next request there starts it again, and it reads the steer then. Only steer_thread does any of this, never a reply you make that is kept as a steer.",
      ].join('\n'),
    ),
    schema: {
      thread_id: z.string().describe("The thread whose owner you steer, from get_board's Threads"),
      body: fields.message.describe('The steer, or the answer to what its owner asked, in Markdown and a few sentences'),
    },
    handler: async ({ thread_id, body }) => {
      const { thread } = ownerToSpeakTo(context, thread_id, TALK_KINDS.steer, STEERING);
      return text(steerOwner(store, options.presence, getActor(), thread_id, body, thread.owner, true).answer);
    },
  });
}

// Keeps a coordinator's steer for the owner of a thread (steer_thread, `explicit`, and a plain reply kept as one,
// reply_in_thread), and says what became of it (steeredWords). A steer to done work whose owner isn't running sets the work
// back to working with it, in the store, as a person's follow-up sent on does (store/threads.ts postToThread `reopens`):
// nothing starts an owner for done work, so it would never read it. It does only on a coordinator's own steer, never a
// plain reply that happens to be kept as one ("@Owner thanks"); only where Tricot starts the owner again (`starts`, asked as
// it would stand with the work at work: sessions.ts ownerStanding), as work at work with no one to start it is no work done;
// and never for a role whose work ends when its person leaves its page, a pairing session's (core/roles.ts steerReopens),
// which its person's next request there starts again. Where its owner runs, the steer is kept as it always was and the work
// stays as it is, but for one a coordinator's own steer left unread: if its session ends before it reads it, the board
// sets the work back to working then (sessions.ts reopenUnreadSteers, kept in presence.unreadSteers). With no presence to
// ask, nothing is reopened.
export function steerOwner(store: Store, presence: Presence | undefined, actor: Actor, threadId: string, body: string, owner: string, explicit = false): { steered: Thread; answer: string } {
  const { thread } = store.getThread(threadId);
  const done = thread.status === 'done';
  const mayReopen = done && presence !== undefined && steerReopens(thread);
  // Where its owner would stand with the work at work, which done work doesn't launch as it stands.
  const standing = presence && done ? standingOf(store, presence, threadId, true) : undefined;
  const reopens = Boolean(explicit && mayReopen && standing?.is === 'starts');
  const steered = store.postMarked(threadId, body, actor, { said: TALK_KINDS.steer.key, for: owner }, { reopens });
  const reopened = reopens && steered.status === 'working';
  const kept = steered.messages.at(-1)!;
  // A steer left for an owner that runs: if its session ends before it reads it, the work is set back to working then.
  if (explicit && mayReopen && standing?.is === 'running' && thread.launch && !kept.held) presence!.unreadSteers.add({ thread: threadId, message: kept.id, owner, by: actor });
  const how: SteerKept = done ? { done: true, reopened, explicit, pairing: !steerReopens(thread) } : { done: false };
  return { steered, answer: steeredWords(steered, owner, done ? standing : standingOf(store, presence, threadId), how) };
}

// How a steer was kept: for work not done, as it always was; for done work, whether it set the work back to working
// (`reopened`), whether it was the coordinator's own steer (`explicit`, steer_thread) and whether the thread is a pairing
// session's (`pairing`), whose done work a steer never sets back.
type SteerKept = { done: false } | { done: true; reopened: boolean; explicit: boolean; pairing: boolean };

// What a coordinator is told once it steered a thread's owner (steer_thread, and a plain reply kept as a steer,
// reply_in_thread): who reads it and when, or that the loop guard held it; and, from where the owner stands once it is
// kept (`standing`, sessions.ts ownerStanding), that it isn't running and whether Tricot starts it (its first call then
// reads the steer) or nothing does, and what would. For done work (`how`), that the steer set its work back to working, or
// why it didn't: nothing would start the owner, the steer wasn't the coordinator's own (steer_thread), or its pairing's
// end is its person's, so only their next request on its page starts it again; the `standing` of done work is as it would
// stand with the work at work, and a running owner reads it as ever. With no `standing` to say, what it always said.
export function steeredWords(posted: Thread, owner: string, standing?: OwnerStanding, how: SteerKept = { done: false }): string {
  const where = `thread "${clip(posted.title, 80)}"`;
  const held = posted.messages.at(-1)?.held;
  if (held) return `Kept in ${where}, but agents have gone back and forth there ${held} times since a person last wrote, so it wakes no one and the work waits on people.`;
  if (how.done && how.reopened) return `Steered ${owner} in ${where} and set its work back to working: ${owner} isn't running, so Tricot starts it again, and it reads your steer at the top of its first Tricot call.`;
  if (how.done && standing && standing.is !== 'running') {
    if (how.pairing) {
      return `Kept your steer in ${where}, and its work stays done: ${owner} isn't running, and a steer doesn't set a pairing session's work back to working, as its pairing ends when its person leaves the page. Its person's next request on the page starts it again, and it reads your steer first.`;
    }
    if (!how.explicit) return `Kept it in ${where} for ${owner}, which isn't running: its work is done, so nothing starts it to read it. Steer it with steer_thread to set the work back to working where Tricot starts it again.`;
    if (standing.is === 'stays') return `Kept your steer in ${where} and left its work done, but ${owner} isn't running, and ${staysDoneWords(posted, standing.why)}.`;
  }
  if (!how.done && standing?.is === 'starts') return `Steered ${owner} in ${where}, though it isn't running: Tricot starts it again, and it reads your steer at the top of its first Tricot call.`;
  if (!how.done && standing?.is === 'stays') return `Kept your steer in ${where}, but ${owner} isn't running, and ${staysWords(posted, standing.why, 'your steer')}.`;
  return `Steered ${owner} in ${where}: it reads it at the top of its next Tricot call, or is woken for it if its turn has ended.`;
}

// The thread a coordinator's word to its owner names (a steer, a close, a restart: core/talkKinds.ts), where it may say
// it: one an agent other than the caller owns, that is work (not a quick question of the board's conversation), as the
// store checks a close too (store/threads.ts speakingRefusal), whose coordinator the caller is: its parent, or the
// coordinator that answers it while that is gone or where no agent sent it work, for a pairing session's the one that
// started it (core/whoAnswers.ts maySay, #31), as its owner tells and asks that one. Any other is refused in the tool's
// words.
function ownerToSpeakTo({ store, getActor, options }: ToolContext, threadId: string, kind: TalkKind, said: SpeakingWords): { board: Board; thread: Thread & { owner: string } } {
  const actor = getActor();
  const { board, thread } = store.getThread(threadId);
  const where = `Thread "${clip(thread.title, 80)}"`;
  const refused = speakingRefusal(thread, actor.name, said);
  if (refused) throw new BoardError(refused);
  const present = options.presence?.list(boardKey(board)) ?? [];
  if (!maySay(kind, board, thread, actor.name, present)) {
    const parent = parentOf(board, thread);
    const who = answeringCoordinator(board, thread, present) ?? (parent?.kind === 'agent' ? parent.name : undefined);
    throw new BoardError(who ? `${where} is ${who}'s to ${said.verb}, as the coordinator its owner tells and asks: leave it to ${who}.` : `${where} is ${said.done} by the coordinator its owner tells and asks, not you.`);
  }
  return { board, thread: thread as Thread & { owner: string } };
}

// Whether a session of a thread owner's name answers on the board now (presence.ts answers, the one test of an owner
// running, which the board starts owners by too). Never with no presence to ask.
const ownerRunning = (presence: Presence | undefined, board: Board, owner: string): boolean => Boolean(presence?.answers(boardKey(board), owner));

// The close lists the Tricot terminal that holds a running owner acts on, as its reports say (core/wakeWire.ts
// hearsOf): one older than this Tricot, as an update restarts the board and not a terminal already running, leaves its
// session alone for a restart. None where no terminal holds it: a session connected by hand, which Tricot didn't start
// and can't close, held by nothing or by a listener (sleepers.ts Sleeper.hears).
const terminalHears = (presence: Presence | undefined, board: Board, owner: string): readonly string[] | undefined => presence?.sleepers.held(boardKey(board), owner)?.hears;

// Why no Tricot terminal holds a thread's running owner. Tricot's terminal started its session for a launch, as its
// address says (`launched`, core/roles.ts), and holds it from its next report, a few seconds after it started, when it
// is an agent it wakes (`starting`: Claude Code, Codex; core/agents/agent.ts `wakes`), else never (`unwoken`), so it never
// closes it; or no launch started it, as a session connected by hand (`byHand`), which Tricot can't close either.
function whyUnheld(presence: Presence | undefined, thread: Thread & { owner: string }): 'starting' | 'unwoken' | 'byHand' {
  if (launchedOf(presence?.sessionOf(thread.owner)?.role) === undefined) return 'byHand';
  return thread.launch && findAgent(thread.launch)?.wakes ? 'starting' : 'unwoken';
}

// What the guard said of the coordinator's word to an owner it held (core/agentTalk.ts): kept, waking no one.
const keptHeld = (thread: Thread, held: number): string =>
  `Kept in thread "${clip(thread.title, 80)}", but agents have gone back and forth there ${held} times since a person last wrote, so it wakes no one and the work waits on people`;

const minutes = (ms: number): string => `${Math.round(ms / 60_000)} minutes`;

// A close's summary, as long as the close with its words ahead of it is still a message a thread takes (core/roles.ts),
// held to the rule the store holds it to.
const CLOSE_SUMMARY = textField({ empty: 'A summary', name: 'A summary', max: CLOSE_SUMMARY_LIMIT });

// Closes the work of a thread the agent handed out (#29): done at once, with its summary, when its owner isn't running;
// else its owner is asked to wrap up and set it done, which Tricot does with the summary once CLOSE_WAIT_MS have gone.
function closeThread(context: ToolContext, words: RoleWords): Tool {
  const { store, getActor, options } = context;
  return defineTool({
    name: 'close_thread',
    title: 'Close a thread',
    description: `Close the work of a thread you handed out, with your summary of where it ended: done at once when its owner isn't running; else its owner is asked to wrap up and set it done, which Tricot does with your summary after ${minutes(CLOSE_WAIT_MS)} if it doesn't. Not for work waiting for a person's review.`,
    ...guideOf(
      words,
      [
        "Close a thread you handed out when its work should end before its owner says it is done: it is finished enough, other work overtook it, or its owner died or is stuck, as when a person comes back the next day to a thread still open. Pass a summary of where its work ended, what landed and what didn't, in a few sentences: it is the person's to read in the thread.",
        `When its owner isn't running, the thread is done at once, your summary its last word. When it is, it is asked to wrap up first: it reads your close at the top of its next Tricot call, or is woken for it, stops its subagents and sets the thread done with what landed and what didn't; if it hasn't within ${minutes(CLOSE_WAIT_MS)}, Tricot sets it done with your summary. A person's word in the thread wins over a close, and their word after it is done sets the work back to working, as after any done. Your own word there after a close (a steer, a restart, a follow-up sent on) means its work goes on: Tricot no longer sets it done for that close.`,
        "Work waiting for a person's review isn't closed, as done means landed: ask them in the thread to review it. An owner whose work should go on is started again with restart_thread instead.",
      ].join('\n'),
    ),
    schema: {
      thread_id: z.string().describe("The thread whose work you close, from get_board's Threads"),
      summary: CLOSE_SUMMARY.describe("Where its work ended, in Markdown and a few sentences: what landed and what didn't"),
    },
    handler: async ({ thread_id, summary }) => {
      const actor = getActor();
      const { board, thread } = ownerToSpeakTo(context, thread_id, TALK_KINDS.close, CLOSING);
      const refused = closingRefusal(thread, 'close');
      if (refused) throw new BoardError(refused);
      const owner = thread.owner;
      if (!ownerRunning(options.presence, board, owner)) {
        const closed = store.closeThread(thread_id, summary, actor);
        return text(`Closed thread "${clip(closed.title, 80)}": ${owner} isn't running, so its work is done now, with your summary its last word. A person's word there sets it back to work.`);
      }
      const posted = store.postMarked(thread_id, closeRequest(summary), actor, { said: TALK_KINDS.close.key, for: owner, summary });
      // Tricot sets it done with the summary once its owner has had its time to (sessions.ts), held by the guard or not.
      if (options.wrapUps) options.wrapUps.wrapUp(closeWrapUp(thread_id, posted.messages.at(-1)!));
      const held = posted.messages.at(-1)?.held;
      if (held) return text(`${keptHeld(posted, held)}: Tricot sets it done with your summary in ${minutes(CLOSE_WAIT_MS)}, unless a person writes there first.`);
      return text(
        `Asked ${owner} to wrap up thread "${clip(posted.title, 80)}": it reads it at the top of its next Tricot call, or is woken for it if its turn has ended, then stops its subagents and sets the thread done. If it hasn't within ${minutes(CLOSE_WAIT_MS)}, Tricot sets it done with your summary.`,
      );
    },
  });
}

// Starts the owner of a thread the agent handed out again on the same thread (#29), with a note it reads first: Tricot
// closes its session if one is still running, and starts it again, carrying on where its agent can. A running session
// no Tricot terminal holds, which Tricot didn't start, is refused, with what to do instead. One the terminal started
// is held from its next report if it is an agent the terminal wakes, and restarted then; one it never holds, as it
// doesn't wake that agent, is never closed for it, so the note is kept for when it starts again, as for a terminal too
// old to hear a restart, and the coordinator is told how.
function restartThread(context: ToolContext, words: RoleWords): Tool {
  const { store, getActor, options } = context;
  return defineTool({
    name: 'restart_thread',
    title: 'Restart a thread',
    description:
      "Start the agent that owns a thread's work again on the same thread, with a note it reads first: Tricot closes its session if one is still running, stuck or not, and starts it again, carrying on where its agent can. Where its work stands stays as it is.",
    ...guideOf(
      words,
      [
        "Restart a thread's owner when its session is stuck or gone and its work should go on. Tricot closes its session if one is still running and starts it again on the same thread, carrying on the session it had where its agent can, else a fresh one that reads the thread back; it reads your note at the top of its first Tricot call. Write the note as a steer: what to do first, and why, in a few sentences.",
        "Where its work stands stays as it is, in review included. Done work isn't restarted: it goes on with a follow-up sent on with route_to_thread, or with your own steer_thread when its owner isn't running and Tricot starts it again (never a pairing session's: its person's next request on the page starts it). Work that should end instead is closed with close_thread.",
      ].join('\n'),
    ),
    schema: {
      thread_id: z.string().describe("The thread whose owner you restart, from get_board's Threads"),
      note: fields.message.describe('What its owner reads first once started again, in Markdown and a few sentences'),
    },
    handler: async ({ thread_id, note }) => {
      const actor = getActor();
      const { board, thread } = ownerToSpeakTo(context, thread_id, TALK_KINDS.restart, RESTARTING);
      const refused = closingRefusal(thread, 'restart');
      if (refused) throw new BoardError(refused);
      const owner = thread.owner;
      const where = `thread "${clip(thread.title, 80)}"`;
      if (!thread.launch) throw new BoardError(`${owner} isn't an agent Tricot starts, so it can't start it again: steer it in ${where} with steer_thread.`);
      const running = ownerRunning(options.presence, board, owner);
      // Only a session its terminal holds is closed for a restart (server/sessions.ts CLOSE_RULES): one connected by hand
      // would run on and never read the note, so nothing is kept. One the terminal started moments ago, before its next
      // report, is held from that report, which hears a restart (`launched` came with `hears`), so it is restarted then.
      const hears = running ? terminalHears(options.presence, board, owner) : undefined;
      const unheld = running && !hears ? whyUnheld(options.presence, thread) : undefined;
      if (unheld === 'byHand') {
        throw new BoardError(
          `Tricot can't restart ${owner}: it runs in a session no Tricot terminal holds, as one connected by hand, and Tricot can't restart a session it didn't start. Steer it in ${where} with steer_thread instead, or ask the person who runs that session to quit it: restart_thread then starts ${owner} again on the same thread, with your note to read first.`,
        );
      }
      const posted = store.postMarked(thread_id, note, actor, { said: TALK_KINDS.restart.key, for: owner });
      const held = posted.messages.at(-1)?.held;
      if (held) return text(`${keptHeld(posted, held)}: ${owner} isn't started again for it.`);
      const reads = 'and it reads your note at the top of its first Tricot call';
      if (unheld === 'unwoken') {
        return text(
          `Kept your note in ${where}, but ${owner} isn't restarted: Tricot's terminal started it, but closes only the agents it wakes, and ${findAgent(thread.launch)?.name ?? thread.launch} isn't one, so its session runs on and never reads your note. Ask the person to quit ${owner} in its tab of Tricot's terminal: Tricot then starts it again on the same thread, carrying on where its agent can, ${reads}.`,
        );
      }
      if (running && unheld !== 'starting' && !hears?.includes('restarts')) {
        return text(
          `Kept your note in ${where}, but ${owner} isn't restarted: the Tricot terminal it runs in is older than this Tricot (an update restarts Tricot, not a terminal already running) and doesn't close a session for a restart, so its session runs on and never reads your note. Ask the person to quit that terminal's tricot command and run it again: ${owner} then starts again on the same thread, carrying on where its agent can, ${reads}.`,
        );
      }
      if (running) return text(`Restarting ${owner} on ${where}: Tricot closes its session and starts it again on the same thread, carrying on where its agent can, ${reads}.`);
      // Not running: the note waiting on it starts it where a terminal would (sessions.ts ownerStanding), as it is kept now.
      const standing = standingOf(store, options.presence, thread_id);
      if (standing?.is === 'stays') return text(`Kept your note in ${where}, but ${owner} isn't running, and ${staysWords(posted, standing.why, 'your note')}.`);
      return text(`Starting ${owner} again on ${where}: it isn't running, so Tricot starts it, carrying on where its agent can, ${reads}.`);
    },
  });
}
