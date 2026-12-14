// The roles a session can take on a board, after Ultimate's: a coordinator,
// which answers the chat bar and hands work out, and an orchestrator for each
// thread it hands work to, which owns that thread and runs its own subagents
// (scouts, workers) to do it.
//
// - A coordinator is a session whose MCP address says `role=coordinator`: each
//   agent Tricot's terminal starts and wakes (`tricot claude`, and both of
//   `tricot claude codex`, cli/severalAgents.ts). While one is on a board, a
//   thread a person starts there from a chat bar is a coordinator's
//   (Thread.owner, store/threads.ts startThread): the one it @-mentions, else
//   the one seen last; one that @-mentions another agent, or is about a page or
//   file an agent made, is not. It answers a quick question in place, and sends
//   work on with route_to_thread: to the thread it belongs to, or to a new one,
//   which an orchestrator of its own kind owns. Its get_board, and no other
//   session's, lists the open work as the owners told and asked it and it
//   steered them (threads.ts openWorkDigest), so it picks the whole picture up
//   again each time it starts.
// - An orchestrator is a session whose address says `role=orchestrator` and
//   the thread it owns (`thread=<id>`). Tricot's terminal starts it: the
//   board tells each terminal holding a coordinator which threads have an
//   owner no session of that name answers for, of the kinds it coordinates
//   (server/sessions.ts), and the terminal starts each in a tab of its own, so
//   many at once for each coordinator (cli/switcher/host.ts). Its live steps, its subagents' too, go to its
//   thread (server/steps.ts), and it says where its work stands with
//   set_thread_status (Thread.status). It tells its coordinator a finding, or
//   asks it a question people needn't answer, with tell_coordinator and
//   ask_coordinator (core/agentTalk.ts): its parent, the agent that sent it
//   its work (core/lineage.ts), which its first message names (Launch.parent).
// - An agent connected on its own (`claude` with Tricot's tools, told to listen
//   on a board) has no terminal to start orchestrators in. It takes the
//   coordinator's role on each board it sleeps on by `tricot listen`, as each
//   agent Tricot's terminal starts is one (mcp/session.ts, server/presence.ts
//   lead), so it works the same however it was connected, and
//   owns the threads it sends work to itself: it hands each one's work to a
//   background agent of its own (its harness's subagent), whose steps go to that
//   thread once it names it (server/steps.ts), and which reports there and says
//   where its work stands. Its name holds the role while any session of its
//   holds it, and a session of its name that starts within a few minutes of
//   the last one ending, as when its client connects again or Tricot restarts,
//   takes it back with the role's tools listed from the start (server/leads.ts).
// - A pairing session is a session whose address says `role=pairing` and the
//   thread it owns: a person pairing on a page (any block's full view on a
//   Sketchbook page or the board context, any file in Files) with a new session
//   rather than an agent already on the board. One serves the whole page: its
//   thread is a thread an agent owns, started by the person, about that page
//   (its `pageId`; none for the board context) and no block of it, which
//   Tricot's terminal starts its owner for, named as pairing names it
//   (`pairingThread`): no field marks it, the shape does, as only pairing
//   starts a thread with a status on a person's behalf, and its owner's name
//   and `launch` keep a thread of older data from reading as one. The person's
//   first request on the page makes it (server/pairing.ts), named after the
//   page ("Claude · Pair Mood board", "Claude · Pair Files"), and Tricot's
//   terminal starts its owner as it starts an orchestrator, with the pairing
//   role and its brief (`pairingMessage`), apart from the orchestrators it runs
//   at once (`PAIRINGS_AT_ONCE`): it acts on a small request itself, right
//   away, and hands a big one (several files, a long build or test run), or one
//   on another piece while it is still on one, to a background agent of its own,
//   so nothing queues; every request and reply passes through it, so it keeps
//   the whole page in mind, and it replies on each request's pin once its work
//   is done. Its steps, its workers' too, go to its thread, as an orchestrator's
//   do (server/steps.ts), and show on the pins of the requests waiting on it
//   (web/canvas/pairing/pinLine.tsx). A person has one on a page for each agent
//   kind, reused each time they pair there with that kind; when the pairing on
//   the page ends it sets its thread done with a summary. No agent sends it
//   work, so its parent is the coordinator that started it, of its agent kind
//   (#31, whoAnswers.ts answeringCoordinator): it tells that coordinator a finding
//   other work needs and asks it what its person needn't answer, and that
//   coordinator steers, closes and restarts it and reads it in its open work,
//   while its person's word wins over a steer.
// - The person follows along on the page: the dock moves to the thread their
//   message was sent to, and the chat bar lists the threads at work and those
//   waiting on them (web/threads/workStrip.tsx).
//
// Nothing here is a part's: threads are the core's, so Canvas has the roles too. What builds and reads a launch, the
// thread whose owner Tricot's terminal starts, is launches.ts, which reads this table and who a thread's coordinator is
// (lineage.ts, whoAnswers.ts), as both of those read this table: this imports neither, nor launches.ts but its types.
import type { RuleRole } from './agentRules';
import { samePerson, sliceTo } from './format';
import type { Launch } from './launches';
import { LIMITS } from './schemas/limits';
import type { Actor, Board, Thread, ThreadMessage, ThreadStatus } from './types';
import { talkOf } from './talkKinds';

// ---- each role's policy ------------------------------------------------------------------
//
// What each role above is, in one table: a role is policy, and what a session can do follows from where it sits (its
// role, and the thread its address names), by one map of capabilities (server/mcp/tools/roles.ts seatTools). Every
// place that asks a policy question of a role (is it the board's coordinator, does it hand work out, what does it start
// on, how many run at once, what does it read first) asks it here and never compares its name; only what is said on
// the wire, as a session's address and a launch's `role` and `pairing`, names one. A role's own words (its guide, its
// line, its tools' descriptions) are where its tools are. A plain table, not a registry a part fills: safe for the page.
export interface RoleKind {
  kind: string;
  // Whether a session's address names it (`role=<kind>`, roleUrl): the lead's never does, as an agent connected on its
  // own takes it by listening on a board.
  addressed: boolean;
  // The threads whose work it owns and says where it stands: the one its address names (`its`), or each it sends work on
  // to itself (`routed`). None: it owns no work, as a coordinator owns only the chat bar's quick questions.
  ownsThread?: 'its' | 'routed';
  // Who its thread's parent is (lineage.ts), its coordinator, which it tells and asks and which steers, closes and
  // restarts it: the agent that sent it its work (`agent`), or, as no agent sends it any, the coordinator that started
  // it (`coordinator`, whoAnswers.ts answeringCoordinator), as a pairing session's, which a person asks for (#31).
  parent?: 'agent' | 'coordinator';
  // What its updates carry: what is for it alone (`thread`: its thread's events, what concerns it, and its peers' tells
  // that name its files, core/ownerNews.ts), as an orchestrator keeps to its thread's work; with none, the whole
  // board's, as a pairing session keeps its person's whole page in mind.
  reads?: 'thread';
  // Who waits where they asked for its session to start (`person`: the one who started its thread, pairing), and is
  // told there when Tricot's terminal holds it back (launches.ts HeldLaunch).
  waitedOn?: 'person';
  // Whether it is a board's coordinator: the chat bar's threads come to it, and it sends their work on.
  mayRoute: boolean;
  // The rule it starts on, where Tricot's terminal starts it (agentRules.ts roleRule).
  ruleRole?: RuleRole;
  // How many sessions of it of one agent kind a terminal runs at work at once (launches.ts launchRoom), given its
  // coordinator's rule (`orchestrators`, agentRules.ts atOnce).
  atOnce?(orchestrators: number): number;
  // The first thing a session of it that Tricot's terminal starts for a thread reads; or, carrying on its earlier
  // session there (`resumed`), what it reads in its place.
  brief?(launch: Launch, resumed: boolean): string;
  // Whether a thread is one a session of it owns, by the thread's shape, for a role nothing stored marks (pairingThread).
  isThread?(thread: ThreadShape): boolean;
  // Where its thread opens from elsewhere (what needs the person, a notification, the Feed): on the page it is about
  // (`page`: its Sketchbook page, Files, or the board context with none, threadList.ts threadOpensOn), as a pairing
  // session serves a person's whole page. With none, on the tab its door names (threadView).
  opensOn?: 'page';
  // Whether a coordinator's steer sets its thread's done work back to working when its owner isn't running, for Tricot's
  // terminal to start the owner again to read it (steerReopens, #40): never where the work ends when its person leaves
  // the page (`false`, a pairing session's), which a session started so, with no one there, would never see end: its
  // person's next request on the page starts it again, and it reads the steer then. Any other role's does.
  steerReopens?: false;
}

export const ROLE_KINDS = {
  // Answers the chat bar and hands each piece of work on to a thread an orchestrator of its own owns, doing none itself.
  coordinator: { kind: 'coordinator', addressed: true, mayRoute: true, ruleRole: 'coordinator' },
  // Owns one thread's work, which its coordinator sent it, and does it through subagents of its own.
  orchestrator: {
    kind: 'orchestrator',
    addressed: true,
    ownsThread: 'its',
    parent: 'agent',
    reads: 'thread',
    mayRoute: false,
    ruleRole: 'orchestrator',
    atOnce: (orchestrators: number) => orchestrators,
    brief: (launch: Launch, resumed: boolean) => (resumed ? resumedMessage(launch) : orchestratorMessage(launch)),
  },
  // Owns one person's pairing on one page, run apart from the orchestrators: on their rule, PAIRINGS_AT_ONCE of it. The
  // coordinator that started it is over it, as no agent sent it work, and the person waits on it.
  pairing: {
    kind: 'pairing',
    addressed: true,
    ownsThread: 'its',
    parent: 'coordinator',
    waitedOn: 'person',
    mayRoute: false,
    ruleRole: 'orchestrator',
    atOnce: () => PAIRINGS_AT_ONCE,
    // A pairing launch always says who pairs, and where (launches.ts launchedAs).
    brief: (launch: Launch, resumed: boolean) => (resumed ? resumedMessage(launch) : pairingMessage({ ...launch, pairing: launch.pairing! })),
    isThread: (thread: ThreadShape) => pairingThread(thread),
    opensOn: 'page',
    steerReopens: false,
  },
  // An agent connected on its own, the coordinator of each board it listens on (server/leads.ts): it routes the chat
  // bar's work as a coordinator does, and owns each thread it sends work on to, as it has no terminal to start owners in.
  lead: { kind: 'lead', addressed: false, ownsThread: 'routed', mayRoute: true },
} as const satisfies Record<string, RoleKind>;

type Roles = typeof ROLE_KINDS;
export type RoleName = keyof Roles;
// The roles a session's address names, and of those, the ones that own the thread it names besides.
type AddressedRole = { [K in RoleName]: Roles[K]['addressed'] extends true ? K : never }[RoleName];
export type ThreadRole = { [K in AddressedRole]: Roles[K] extends { ownsThread: 'its' } ? K : never }[AddressedRole];

// A session's role, as its address says it. One that owns the thread it names, which Tricot's terminal started for a
// launch, says when the board asked for that launch (`launched`, launches.ts Launch.at), on the board's clock.
export type SessionRole = { kind: Exclude<AddressedRole, ThreadRole> } | { kind: ThreadRole; thread: string; launched?: number };

// A role's policy.
export function policyOf(role: Pick<SessionRole, 'kind'>): RoleKind;
export function policyOf(role: Pick<SessionRole, 'kind'> | undefined): RoleKind | undefined;
export function policyOf(role: Pick<SessionRole, 'kind'> | undefined): RoleKind | undefined {
  return role && ROLE_KINDS[role.kind];
}

// Whether a role hands work out: it sends the chat bar's work on to threads other agents own, which Tricot's terminal
// starts for it and which it steers, as a coordinator does. The lead routes too, but owns what it routes.
export const handsOut = (role: RoleKind | undefined): boolean => Boolean(role?.mayRoute && role.ownsThread !== 'routed');

// The role whose session owns a thread, where the thread's shape says so (`isThread`): a pairing session's. None for
// any other thread, whose owner's own session says its role.
export const threadRoleOf = (thread: ThreadShape): RoleKind | undefined => Object.values<RoleKind>(ROLE_KINDS).find((role) => role.isThread?.(thread));

export const ROLE_PARAM = 'role';
export const THREAD_PARAM = 'thread';
export const LAUNCHED_PARAM = 'launched';
const THREAD_ID = /^[\w-]{1,80}$/;
const LAUNCHED = /^[1-9]\d{0,15}$/;

// An MCP address with the role on it, in place of any it had.
export function roleUrl(url: string, role: SessionRole): string {
  const at = url.indexOf('?');
  const base = at < 0 ? url : url.slice(0, at);
  const kept = at < 0 ? [] : url.slice(at + 1).split('&').filter((pair) => pair && ![ROLE_PARAM, THREAD_PARAM, LAUNCHED_PARAM].includes(pair.split('=')[0]));
  const thread = ownedThreadOf(role);
  const launched = launchedOf(role);
  const said = [
    `${ROLE_PARAM}=${role.kind}`,
    ...(thread !== undefined ? [`${THREAD_PARAM}=${encodeURIComponent(thread)}`] : []),
    ...(thread !== undefined && launched !== undefined ? [`${LAUNCHED_PARAM}=${launched}`] : []),
  ];
  return `${base}?${[...kept, ...said].join('&')}`;
}

// The role an MCP address's query gives its session: none for one it doesn't
// name, or an orchestrator's or a pairing session's without a thread. A
// launch's time that isn't a whole number of milliseconds is left out.
export function roleOf(query: Record<string, unknown>): SessionRole | undefined {
  const named = query[ROLE_PARAM];
  const role: RoleKind | undefined = typeof named === 'string' && Object.hasOwn(ROLE_KINDS, named) ? ROLE_KINDS[named as RoleName] : undefined;
  if (!role?.addressed) return undefined;
  if (role.ownsThread !== 'its') return { kind: role.kind } as SessionRole;
  const thread = query[THREAD_PARAM];
  if (typeof thread !== 'string' || !THREAD_ID.test(thread)) return undefined;
  const launched = query[LAUNCHED_PARAM];
  const at = typeof launched === 'string' && LAUNCHED.test(launched) ? Number(launched) : undefined;
  return { kind: role.kind, thread, ...(at !== undefined && Number.isSafeInteger(at) && { launched: at }) } as SessionRole;
}

// The thread a session owns, as its role says: the one its address names, an orchestrator's or a pairing session's.
export const ownedThreadOf = (role: SessionRole | undefined): string | undefined => (role && policyOf(role).ownsThread === 'its' ? (role as { thread: string }).thread : undefined);

// When the board asked for the launch a session was started for, as its address says (`launched`). None for a session
// with none, connected by hand or started by a terminal or for a board too old to say it.
export const launchedOf = (role: SessionRole | undefined): number | undefined => (role && 'launched' in role ? role.launched : undefined);

// When a session started, as a restart reads it (restartAsked, talkKinds.ts heldFromSession). One Tricot's terminal
// started for a launch (`launched`), which every connection of its process carries again on its address, started when
// that process first connected (`first`, server/presence.ts sessionStart): one that connects again after a restart, as
// when its client starts its MCP session again, is still the session that restart closes, while a restart said as it
// was starting, before it first connected, is for it, which reads it and is never closed for it. Where its first
// connection isn't known, as the board asked for its launch before the server started (Tricot restarted since), it
// started when the board asked for its launch, never later than it connected. A session with no launch started when it
// connected.
export function sessionSince(role: SessionRole | undefined, connected: number, first?: number): number {
  const launched = launchedOf(role);
  if (launched === undefined) return connected;
  return first ?? Math.min(launched, connected);
}

// What every pairing session's name holds, between its agent's and its page's.
const PAIRING_MARK = ' · Pair ';

// What tells a thread's role by its shape (pairingThread).
type ThreadShape = Pick<Thread, 'owner' | 'status' | 'startedBy' | 'blockIds' | 'launch'>;

// Whether a thread is a pairing session's (above): an agent owns its work, a person started it, it is about a page and
// no block of it, Tricot's terminal starts its owner, and its owner is named as pairing names one (`pairingName`). A
// coordinator's threads are started by the coordinator, one a person starts from a chat bar has no status, and one of
// older data that came to have both (a quick question its coordinator marked, before that was refused) has no `launch`.
export const pairingThread = (thread: ThreadShape): boolean =>
  Boolean(thread.owner?.includes(PAIRING_MARK) && thread.launch && thread.status && thread.startedBy.kind === 'human' && !thread.blockIds?.length);

// Whether a coordinator's steer may set this thread's done work back to working (ROLE_KINDS `steerReopens`), read from the
// thread's shape as its role says: a pairing session's never, which its person's next request on its page does.
export const steerReopens = (thread: ThreadShape): boolean => threadRoleOf(thread)?.steerReopens !== false;

// A person's pairing sessions on a page (`pageId`: a Sketchbook page's, the Files canvas's, or none for the board
// context), the latest first: the threads of their own they paired there with before.
export const pairingThreadsOf = (board: Pick<Board, 'threads'>, pageId: string | undefined, person: string): Thread[] =>
  (board.threads ?? []).filter((t) => pairingThread(t) && t.pageId === pageId && samePerson(t.startedBy.name, person)).reverse();

// A person's pairing session on a page: the one of an agent kind (`kind`, its id), or the one an agent owns
// (`owner`), else their latest there.
export function pairingThreadOf(board: Pick<Board, 'threads'>, pageId: string | undefined, person: string, which: { kind?: string; owner?: string } = {}): Thread | undefined {
  const theirs = pairingThreadsOf(board, pageId, person);
  if (which.owner) return theirs.find((t) => samePerson(t.owner!, which.owner!));
  if (which.kind) return theirs.find((t) => t.launch === which.kind);
  return theirs[0];
}

// The agent a person's message in a thread is for when it @-mentions nobody:
// its owner, else the one its lens is routed to.
export const threadAgent = (thread: Pick<Thread, 'owner' | 'lens'>): string | undefined => thread.owner ?? thread.lens?.agent;

// Whether a thread is part of the board's conversation rather than work: what
// a person asked from a chat bar, or an agent asked the board, that no one has
// taken on as work. Work handed out has a status, and nothing else does: a
// coordinator's route_to_thread starts it working, and its owner says where it
// stands. Its status is never set on a thread of the conversation
// (store/threads.ts setThreadStatus): its work goes to a thread of its own, so
// it shows as work. Nothing stored marks a quick question, so every edition and
// every older Tricot reads the same; core/threadList.ts says how the page reads it.
export const inConversation = (thread: Pick<Thread, 'status'>): boolean => !thread.status;

// Whether a thread is a quick question that came to this agent as the board's coordinator: one of the conversation that
// it owns, as a coordinator owns what people ask from a chat bar. What it is told of the thread's aim is then to answer a
// question there and send work on (doors.ts doorNote), never to make the work itself.
export const askedOfCoordinator = (thread: Pick<Thread, 'owner' | 'status'>, viewer: string | undefined): boolean =>
  viewer !== undefined && thread.owner !== undefined && samePerson(thread.owner, viewer) && inConversation(thread);

// What a thread's status reads as, to people and agents.
export const STATUS_WORDS: Record<ThreadStatus, string> = {
  working: 'at work',
  'needs-you': 'waiting on people',
  'in-review': 'waiting for review',
  done: 'done',
};

// ---- a review --------------------------------------------------------------------------
//
// Work an owner finished that waits on a person's OK before it is committed is in review (Thread.status `in-review`):
// its owner sets it so in place of done, with a summary of what changed. The person answers with a verdict, in the
// words of a task's review: it looks good and is to be committed, or it needs changes, with a note. Either one is
// posted in the thread as the person's own message, so it is for the owner and wakes it as any person's message does,
// and sets the thread back to working (store/threads.ts reviewThread); after an OK the owner commits and only then sets
// done, so done always means landed. Nothing else is stored of it: what Home's conversation says of a review
// (homeConversation.ts) is read from the status and the person's message, by its words (`verdictOf`).

export type ReviewVerdict = 'approve' | 'changes';

// A verdict's words, which lead the person's message.
export const VERDICT_WORDS: Record<ReviewVerdict, string> = {
  approve: 'Looks good, commit it',
  changes: 'Needs changes',
};

// The person's message a verdict posts: its words, then the note, if any, after a blank line.
export function verdictMessage(verdict: ReviewVerdict, note?: string): string {
  const said = note?.trim();
  return `${VERDICT_WORDS[verdict]}.${said ? `\n\n${said}` : ''}`;
}

// The verdict a person's message gives, read from its words: a first line that is a verdict's words, with or without
// its full stop, and the note after it. None for any other message.
export function verdictOf(body: string): { verdict: ReviewVerdict; note?: string } | undefined {
  const [head, ...rest] = body.split('\n');
  const verdict = (Object.keys(VERDICT_WORDS) as ReviewVerdict[]).find((v) => head.trim().replace(/\.$/, '') === VERDICT_WORDS[v]);
  if (!verdict) return undefined;
  const note = rest.join('\n').trim();
  return { verdict, ...(note && { note }) };
}

// The name an orchestrator has on the board: its agent's, then the first
// words of its thread's title ("Claude · Sign-in flow"), numbered when the
// board has one of that name already.
export function orchestratorName(agent: string, title: string, taken: string[]): string {
  const words = title.replace(/[^\p{L}\p{N}\s'-]/gu, ' ').split(/\s+/).filter(Boolean).slice(0, 3).join(' ');
  const base = `${agent} · ${words || 'work'}`.slice(0, 50).trim();
  const free = (name: string) => !taken.some((t) => samePerson(t, name));
  if (free(base)) return base;
  for (let n = 2; ; n++) if (free(`${base} ${n}`)) return `${base} ${n}`;
}

// The name a pairing session has on the board: its agent's, then "Pair" and the page ("Claude · Pair Mood board"),
// numbered when the board has one of that name already (another person's pairing on the same page). The page's name
// keeps its letters, digits and a file name's marks alone, so the name reads as one in an @-mention and in an address,
// and is cut whole characters at a time.
export function pairingName(agent: string, page: string, taken: string[]): string {
  const words = page.replace(/[^\p{L}\p{N}\s.'_-]/gu, ' ').replace(/\s+/g, ' ').trim() || 'piece';
  const base = Array.from(`${agent}${PAIRING_MARK}${words}`).slice(0, 50).join('').trim();
  const free = (name: string) => !taken.some((t) => samePerson(t, name));
  if (free(base)) return base;
  for (let n = 2; ; n++) if (free(`${base} ${n}`)) return `${base} ${n}`;
}

// How long after a thread is deleted its orchestrator is closed: past the undo toast's 10 s countdown (web/canvas/
// undo.css), with room for the pointer resting on it, so an Undo finds its owner still there. The server closes owners
// by it and by QUIET_CLOSE_MS (server/sessions.ts CLOSE_RULES).
export const CLOSE_AFTER_DELETE_MS = 60_000;

// How long an orchestrator whose thread is done sleeps before it is closed, though its terminal has room: a word in its
// thread later starts it again, on the session it had where its agent can (agents/agent.ts resumes), else a fresh one,
// which reads the thread back.
export const QUIET_CLOSE_MS = 60 * 60_000;

// How long a running owner its coordinator asked to close its thread (close_thread, talkKinds.ts close, #29) has to stop
// its subagents and set the thread done itself, with what landed and what didn't, before Tricot sets it done with the
// coordinator's summary, as the coordinator. A person's word there meanwhile wins over the close.
export const CLOSE_WAIT_MS = 3 * 60_000;

// What a close asks of a running owner, in its coordinator's voice, ahead of that coordinator's summary: to stop its
// subagents and set the thread done with what landed and what didn't, as Tricot does with the summary once
// CLOSE_WAIT_MS have gone. The close keeps the summary apart too (ThreadMessage.summary), which Tricot sets it done with.
const CLOSE_ASK = `Wrap this thread up now: stop your subagents, then set it done with set_thread_status, with a summary of what landed and what didn't. If it isn't done within ${CLOSE_WAIT_MS / 60_000} minutes, Tricot sets it done with my summary:`;
export const closeRequest = (summary: string): string => `${CLOSE_ASK}\n\n${summary.trim()}`;
// How long a close's summary may be, so the close, its words ahead of it, is still a message a thread takes.
export const CLOSE_SUMMARY_LIMIT = LIMITS.message - closeRequest('').length;

// The summary a close keeps, which Tricot sets the work done with: its own (ThreadMessage.summary), or, for one stored
// before it kept one apart, what follows its first blank line when it opens as the request does (an opening that held
// while the words after it changed), else its whole text, held to the summary's limit.
const CLOSE_OPENING = 'Wrap this thread up now:';
export function closeSummaryOf(close: Pick<ThreadMessage, 'body' | 'summary'>): string {
  if (close.summary !== undefined) return close.summary;
  const gap = close.body.indexOf('\n\n');
  const text = (close.body.startsWith(CLOSE_OPENING) && gap >= 0 ? close.body.slice(gap + 2) : close.body).trim();
  return text.length > CLOSE_SUMMARY_LIMIT ? `${sliceTo(text, CLOSE_SUMMARY_LIMIT - 1)}…` : text;
}

// The close a thread's work waits on while it stands (talkKinds.ts `ends: 'work'`, #29): its latest, until a word said
// after it takes it back. A person's does, as their word wins over a coordinator's (#23): theirs in the thread, or, in a
// pairing session's, a request on its page (`asked`: when they last asked there, homePairing.ts pairingAskedAt), which
// the thread keeps nothing of. So does any other word there of the coordinator that said it (a steer, a restart, a
// follow-up it sent on), as the work then goes on, but the summary the work was closed with, by it or by Tricot for it
// once the owner didn't (`closing`, store/threads.ts closeThread), which ends it. Its owner's own words don't, nor where it
// sets the work meanwhile: it was asked to set it done. Read from the thread alone, as one rule for both of its uses
// (server/sessions.ts): work not done or in review is set done with its summary once CLOSE_WAIT_MS have gone
// (store/threads.ts closeWaiting, unless its owner asked people meanwhile: closeAnswered), and work done while it stands
// has its owner's session closed at once (`closed`), not after its quiet hour.
export function closeStands(thread: Pick<Thread, 'messages'>, asked?: string): ThreadMessage | undefined {
  const at = thread.messages.findLastIndex((m) => talkOf(m)?.ends === 'work');
  if (at < 0) return undefined;
  const close = thread.messages[at];
  const coordinator = (author: Actor) => author.kind === close.author.kind && samePerson(author.name, close.author.name);
  if (thread.messages.slice(at + 1).some((m) => m.author.kind === 'human' || (coordinator(m.author) && !m.closing))) return undefined;
  return asked !== undefined && asked > close.at ? undefined : close;
}

// Whether a thread's owner answered a close that stands by asking people instead of setting the work done: the work
// waits on them (needs-you), its owner wrote there after the close (its question, or the summary it set needs-you with),
// and the loop guard held nothing from the close on, the close included, as a hold sets needs-you itself
// (store/threads.ts heldForPeople), which is no question of the owner's. Their answer then decides, and the close is no
// longer Tricot's to wrap up. Read from the thread alone, as closeStands is.
export function closeAnswered(thread: Pick<Thread, 'owner' | 'status' | 'messages'>, close: ThreadMessage): boolean {
  const owner = thread.owner;
  if (thread.status !== 'needs-you' || !owner) return false;
  const since = thread.messages.slice(thread.messages.indexOf(close));
  if (since.some((m) => m.held)) return false;
  return since.some((m) => m.author.kind === 'agent' && samePerson(m.author.name, owner) && !talkOf(m));
}

// The restart a thread's owner (`owner`) waits on, for its session that started at `since` (sessionSince: when its
// launch's process first connected, else when it connected; talkKinds.ts `ends: 'session'`): its latest for that owner,
// said after that session started, which the loop guard didn't hold, in work not done. That session closes and starts
// again; the one started again, after it, reads it first, and is never closed for it, nor is one whose process first
// connected after a restart said while it was starting. Only a session started after the note sees it (talkKinds.ts
// heldFromSession), and none has while this one is its owner's latest, so no 👀 on it, whoever left one, keeps this one
// from closing; nor does the process of the session it closes connecting again, which carries its launch on its address.
export function restartAsked(thread: Pick<Thread, 'messages' | 'status'>, owner: string, since: number): ThreadMessage | undefined {
  if (!thread.status || thread.status === 'done') return undefined;
  const note = thread.messages.findLast((m) => talkOf(m)?.ends === 'session' && m.mentions?.[0] !== undefined && samePerson(m.mentions[0], owner));
  return note && !note.held && Date.parse(note.at) > since ? note : undefined;
}

// An orchestrator a terminal holds, and where the work of the thread it owns stands, as the board tells the terminal
// (server/sessions.ts): it counts towards its coordinator's owners at once only while at work, and one done is the first
// to make room when the terminal has none, and is closed once it has slept QUIET_CLOSE_MS. One whose work waits for
// review is kept: it commits once the person says so.
export interface OwnerNow {
  name: string;
  status: ThreadStatus;
}

// How many pairing sessions of their own a Tricot terminal runs at work at once for each agent kind, apart from the
// orchestrators its coordinators run (agentRules.ts atOnce): a long build never holds a pairing back, and a pairing held
// back says so where its person waits (launches.ts HeldLaunch).
export const PAIRINGS_AT_ONCE = 3;

// Who an orchestrator's coordinator is, the agent that sent it its work (#27), and what it is for: said in its first
// message, as it can change while the session runs, which its instructions cannot.
// One standing in for its parent, gone from the board, says so.
const coordinatorIs = (parent: string, sentBy?: string) =>
  sentBy ? `Your coordinator is ${parent}, standing in for ${sentBy}, who sent you this work` : `Your coordinator is ${parent}, the agent that sent you this work`;
const coordinatorWords = ({ parent, sentBy }: Pick<Launch, 'parent' | 'sentBy'>): string =>
  parent ? ` ${coordinatorIs(parent, sentBy)}: tell it findings other work needs with tell_coordinator, and ask it what people needn't answer with ask_coordinator.` : '';

// The first thing an orchestrator Tricot starts reads.
export const orchestratorMessage = (launch: Pick<Launch, 'thread' | 'title' | 'parent' | 'sentBy'>): string =>
  `You own the Tricot thread "${launch.title}" [thread id: ${launch.thread}]: read it with get_thread, then do the work it asks. Plan it, hand it to your own subagents (scouts to read and find, workers to build, each in its own git worktree, each run in the background, never the foreground, so a person's message reaches you while they work), report in the thread with reply_in_thread, ask people there when you need them, and end with set_thread_status.${coordinatorWords(launch)}`;

// Who a pairing session's coordinator is (#31): the one that started it, as no agent sent it its work, named while one is
// on the board.
const pairingCoordinatorIs = (parent: string | undefined): string => (parent ? `Your coordinator is ${parent}, which started you` : "Your coordinator is the board's");

// The first thing a pairing session Tricot starts reads: who it pairs with, on which page, and how, and what it says to
// its coordinator, over whose steer its person's word wins.
export function pairingMessage(launch: Pick<Launch, 'thread' | 'title' | 'parent'> & { pairing: { person: string; page?: string } }): string {
  const { person, page } = launch.pairing;
  const where = page ? `one page of the board [page id: ${page}]` : "the board's own canvas";
  const read = page ? `get_canvas(page_id: ${page})` : 'get_canvas';
  return (
    `${person} is pairing with you on ${where}, and you own its Tricot thread "${launch.title}" [thread id: ${launch.thread}]. ` +
    `Catch up with get_board and ${read}. Requests come as comments that @-mention you on pins on any of its blocks or files: act on a small one yourself, right away; hand a big one (several files, a long build or test run), or one on another piece while you are still on one, to a background agent of your own, so nothing queues. ` +
    `Every request and reply passes through you, so you keep the whole page in mind: reply on each request's pin yourself with comment(pin_id) once its work is done. Keep to that page. When Tricot tells you the pairing ended, set the thread done with a summary of what changed. ` +
    `${pairingCoordinatorIs(launch.parent)}: tell it findings other work needs, naming the files they touch, with tell_coordinator, and ask it what ${person} needn't answer with ask_coordinator. Where its steer and ${person}'s word disagree, follow ${person}.`
  );
}

// The first thing an owner reads that Tricot starts again on its earlier session (core/agents/agent.ts resumes): it
// knows its thread and its role already, so it is told only that Tricot restarted and to answer what is new, after
// reading its thread again, and a pairing session its page too, and who its coordinator is now.
export function resumedMessage(launch: Pick<Launch, 'thread' | 'title' | 'pairing' | 'parent' | 'sentBy'>): string {
  const owner = `Tricot restarted, and you are still the owner of the Tricot thread "${launch.title}" [thread id: ${launch.thread}]`;
  if (!launch.pairing) return `${owner}: read it with get_thread, and answer what is new there.${launch.parent ? ` ${coordinatorIs(launch.parent, launch.sentBy)}.` : ''}`;
  const { person, page } = launch.pairing;
  const read = page ? `get_canvas(page_id: ${page})` : 'get_canvas';
  return `${owner}, pairing with ${person}: read it with get_thread, catch up with ${read}, and answer what is new there and on its pins. ${pairingCoordinatorIs(launch.parent)}.`;
}

// The first thing a coordinator Tricot starts reads, after its board: get_board's Open work is where the work it handed
// out stands, as it reads it back each time it starts (core/threads.ts openWorkDigest).
export const coordinatorMessage = (board?: string): string =>
  `You are the coordinator of the Tricot board ${board ?? 'that fits this folder'}: you answer people in the chat bar and do no work yourself. Read read_guide("coordinating"), catch up with get_board, then call wait_for_updates and do as it says. get_board's Open work is where the work handed out stands, open asks first. Tricot wakes you when someone asks.`;

// What an agent connected on its own is told as it takes a board's coordinator role (`lead`, mcp/session.ts): it owns
// the threads it sends work to, and does each one's work through a background agent of its own.
export const LEAD_WORDS =
  "You are now this board's coordinator: the threads people start from its chat bar come to you, and route_to_thread and set_thread_status are now among your tools. Answer a quick question in place, unless it follows up a thread of the board. Send that, and anything that takes work, on with route_to_thread: to the thread it belongs to, where a message alone in its own thread moves, or to a new thread, which you own. Hand each new thread's work to a background agent of your own (your Agent tool), so you stay free for the bar, and tell it the thread id: it reads the thread with get_thread first (its steps then show there), plans with a to-do list, reports there with reply_in_thread, asks people there, and sets where the work stands with set_thread_status, needs-you or done. A person's reply in a thread you own comes to you: take it up, or hand it on with the thread id.";
