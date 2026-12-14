// How the sessions Tricot runs for threads start and end, decided in one
// place. A thread an agent owns (an orchestrator's, a pairing session's:
// core/roles.ts) has its owner run by Tricot's terminal in a tab of its own.
// The terminal is the hands that open and close the tabs
// (cli/switcher/host.ts); the board says when, in its reply to each
// terminal's view of the agents it holds, every few seconds (wakes.ts heldBy,
// whose wire this module never sees). Every such decision the server makes is
// here, read from the board as stored and the server's registry of sessions
// by name (presence.ts sessionOf, sleepers.ts), as everything here knows a
// session by its name:
//
// - Starting: which owners a terminal starts (launchesFor), from the threads
//   at work, or with a word waiting, whose owner no one answers for, and, for
//   the tools that say a word to an owner, whether it runs or Tricot starts it
//   now or nothing does (ownerStanding).
//   And, for a steer to done work its owner's session ended before it read,
//   that the work is set back to working once the board hears it is gone, so
//   a terminal starts it (reopenUnreadSteers).
// - Closing: where the work of the owners a terminal holds stands, and which of
//   them it closes and why (ownersNow), each reason one rule of CLOSE_RULES:
//   its thread deleted, its session restarted by its coordinator, its thread
//   closed by its coordinator, or done and quiet.
// - Wrapping up: which threads Tricot sets done itself once their owner has
//   had its time to (WrapUps), on one clock, each source taking its own back
//   when what it waited for comes, and finding them again from what the board
//   stored once the server restarts (adopt), as the wrap-ups live in memory.
//   A thread may wait on one of each source at once, as a pairing session's
//   on its pairing's end and on its coordinator's close (#31): the first due
//   sets it done, and the other then finds it done.
//
// The policy each decision applies (how long after a delete, how long quiet,
// what a launch's owner reads first) is core/roles.ts's, and which owners
// start and what a launch carries core/launches.ts's, pure and the page's
// too; this is where the server applies it to the sessions it knows. What runs
// a source's own sessions stays the source's: pairing's views and pages
// (pairing.ts), which arm a wrap-up here as the pairing on a page ends.
//
// A new decision plugs in beside these, never into them: a new reason to close
// a held owner is one more CloseRule (with the list of the reply the terminal
// hears it in, wakes.ts HEARD), and a new reason to set a thread done after a
// while is one more source of wrap-ups, which arms them (`wrapUp`), takes them
// back (`takeBack`) and gives the rule that finds them again after a restart
// (`adopt`).

import { samePerson } from '../core/format';
import type { Deletion } from '../core/deletions';
import { pairingAskedAt } from '../core/homePairing';
import { launchesOn, type Launch } from '../core/launches';
import { CLOSE_AFTER_DELETE_MS, CLOSE_WAIT_MS, closeStands, closeSummaryOf, handsOut, ownedThreadOf, policyOf, QUIET_CLOSE_MS, restartAsked, steerReopens, type OwnerNow } from '../core/roles';
import type { Store } from '../core/store';
import { seenBy } from '../core/talkKinds';
import { boardKey, type Board, type Thread, type ThreadMessage } from '../core/types';
import type { Presence } from './presence';

// How often the wrap-ups are looked at: one due is set done within this of when it was due.
const SWEEP_MS = 30_000;

// ---- which owners start ---------------------------------------------------------

// The owners a terminal starts, of those it holds (`held`, by name; core/launches.ts launchesOn): those of the agent
// kinds of the coordinators it holds that hand work out (handsOut), each kind from its own coordinator's terminal; and
// one of a kind no coordinator on the board is, from the terminal holding the coordinator seen last. So a thread's
// owner is started by one terminal, however many hold coordinators. An owner is answered for, and started by none,
// while a session of its name answers on the board (presence.ts answers, the one test of an owner running).
export function launchesFor(presence: Presence, board: Board, held: readonly string[]): Launch[] {
  const key = boardKey(board);
  const kindOf = (name: string) => presence.sessionOf(name)?.tool;
  const handsOutHere = (name: string) => handsOut(policyOf(presence.sessionOf(name)?.role));
  const mine = new Set(held.filter(handsOutHere).map(kindOf));
  if (!mine.size) return [];
  const coordinators = presence.coordinatorsOn(key);
  const onBoard = new Set(coordinators.map(kindOf));
  const lastSeenIsMine = held.some((name) => coordinators[0] !== undefined && samePerson(name, coordinators[0]));
  return launchesOn(board, (name) => presence.answers(key, name), presence.list(key)).filter((launch) => mine.has(launch.agent) || (!onBoard.has(launch.agent) && lastSeenIsMine));
}

// Where the owner of a thread stands now, for a tool that says a word to it (steer_thread, restart_thread, route_to_thread,
// server/mcp/tools/roles.ts): it runs (a session of its name answers, as launchesFor tests it); or it doesn't and Tricot
// starts it, as a terminal on the board would by launchesFor, asked of each terminal's held names so no second copy of
// its rule is kept; or it doesn't and nothing starts it, because it isn't an agent Tricot starts (`by-hand`: its thread
// has no launch, as a session connected by hand), or no terminal on the board holds a coordinator that starts its agent
// kind (`no-terminal`). Read from the thread as the board stores it: ask it again after a word is kept, which may be
// the one that makes a launch (a steer waits on its owner, and a person's follow-up sets done work back to working,
// store/threads.ts postToThread). Done work launches no owner as it stands, so it is asked as it would stand once set back
// to working (`atWork`), which is what a coordinator's steer to it does where Tricot can start the owner: `starts` then is
// the one standing that does (steerOwner, reopenUnreadSteers).
export type OwnerStanding = { is: 'running' } | { is: 'starts' } | { is: 'stays'; why: 'by-hand' | 'no-terminal' };

export function ownerStanding(presence: Presence, board: Board, thread: Thread & { owner: string }, atWork = false): OwnerStanding {
  const key = boardKey(board);
  if (presence.answers(key, thread.owner)) return { is: 'running' };
  const asked = atWork && thread.status === 'done' ? { ...board, threads: board.threads?.map((t) => (t.id === thread.id ? { ...t, status: 'working' as const } : t)) } : board;
  const held = new Map<string, string[]>();
  for (const { holder, name } of presence.sleepers.heldOn(key)) held.set(holder, [...(held.get(holder) ?? []), name]);
  if ([...held.values()].some((names) => launchesFor(presence, asked, names).some((launch) => launch.thread === thread.id))) return { is: 'starts' };
  return { is: 'stays', why: thread.launch ? 'no-terminal' : 'by-hand' };
}

// A coordinator's steer to done work whose owner's session still answered, which that session never read: its terminal
// reports it gone (wakes.ts heldBy, from its view's `gone`, or no hold of its is left to report), and with the work done
// nothing would start the owner to read the steer. So once the board hears the owner isn't running, and Tricot starts it
// as it would for work at work (`starts`), the work is set back to working then, which starts it to read the steer first,
// as a steer to an owner that wasn't running did as it was kept (steerOwner). Asked with each report of a terminal: a steer
// the owner read meanwhile (its 👀 on it), work that moved on, an owner of another name, or a role whose work a steer
// never sets back (core/roles.ts steerReopens) is waited on no more; one whose owner still runs is waited on, and one
// whose owner isn't started by a terminal on the board now stays waited on, for as long as UNREAD_STEER_MS lets it.
export function reopenUnreadSteers(store: Store, presence: Presence, board: Board): void {
  const key = boardKey(board);
  for (const steer of presence.unreadSteers.all()) {
    const thread = board.threads?.find((t) => t.id === steer.thread);
    if (!thread) continue; // another board's
    const message = thread.messages.find((m) => m.id === steer.message);
    if (!message || thread.status !== 'done' || !thread.owner || !samePerson(thread.owner, steer.owner) || seenBy(message, steer.owner) || !steerReopens(thread)) {
      presence.unreadSteers.drop(steer.message);
      continue;
    }
    if (presence.answers(key, steer.owner) || ownerStanding(presence, board, thread as Thread & { owner: string }, true).is !== 'starts') continue;
    presence.unreadSteers.drop(steer.message);
    try {
      store.reopenForSteer(thread.id, steer.by);
    } catch {
      // Its board was archived: nothing to start.
    }
  }
}

// ---- which owners close, and why ------------------------------------------------

// An owner a terminal holds, as the rules weigh it: its record (sleepers.ts: asleep or not since `at`, and what is due
// for it, wakes.ts dueFor), the thread its session owns as its address says (core/roles.ts ownedThreadOf), that thread
// while it is on the board, and once it is gone, its deletion while the board keeps it to restore; when its session
// of now started (`sessionSince`, presence.ts AgentSession.since: when its launch's process first connected, else when
// it connected), none once its terminal let it go and none of its name has started since. Not the record's `since`, which is where what is due for it is read from. And, for a pairing
// session's thread, when its person last asked on its page (`asked`, core/homePairing.ts pairingAskedAt), their word there.
export interface HeldOwner {
  name: string;
  asleep: boolean;
  at: number;
  due?: number;
  threadId: string;
  thread?: Thread;
  deleted?: Deletion;
  sessionSince?: number;
  asked?: string;
}

// Why the board tells a terminal to close an owner it holds. Each is told in a list of the reply of its own
// (wakes.ts HEARD), as the terminal says each in its own words.
export type CloseReason = 'deleted' | 'restart' | 'closed' | 'quiet';

// One reason to close a held owner, and when it holds. The rules are asked in order and the first that holds closes
// it, so an owner is closed for one reason; one no rule holds for is kept. Each reads the owner, its thread as the
// board stores it, and the time, and is asked again with each reply, so a close the terminal missed is said again.
// A new reason is one more rule here, its name one more CloseReason.
export interface CloseRule {
  why: CloseReason;
  closes: (owner: HeldOwner, now: number) => boolean;
}

export const CLOSE_RULES: readonly CloseRule[] = [
  // Its thread deleted, once its undo is past (CLOSE_AFTER_DELETE_MS), so an Undo finds its owner still there; or gone
  // from the board altogether, with no deletion kept.
  { why: 'deleted', closes: (owner, now) => !owner.thread && (!owner.deleted || now - Date.parse(owner.deleted.at) >= CLOSE_AFTER_DELETE_MS) },
  // Its coordinator restarted it (restart_thread, #29): a restart for it said after its session started, which that
  // session never reads (core/talkKinds.ts heldFromSession), in work not done (core/roles.ts restartAsked). It closes,
  // even on show, and starts again at once on the same thread, as the restart waiting on it starts it (launchesOn); the
  // session started again was launched after the restart, so it is never closed for it, nor is one whose terminal let
  // it go before one of its name started again, nor one whose process first connected after a restart said while it was
  // starting; the process of the one it closes, connecting again meanwhile, carries its launch on its address, so it is
  // still that session, and still closed.
  { why: 'restart', closes: (owner) => Boolean(owner.thread && owner.sessionSince !== undefined && restartAsked(owner.thread, owner.name, owner.sessionSince)) },
  // Its coordinator closed its thread (close_thread): done, with the close still standing, as nothing said since took it
  // back (core/roles.ts closeStands, the one rule the close's wrap-up reads too). It closes at once, with no wait for its
  // quiet hour.
  { why: 'closed', closes: (owner) => owner.thread?.status === 'done' && closeStands(owner.thread, owner.asked) !== undefined },
  // Its thread done, and it asleep for QUIET_CLOSE_MS with nothing due for it, as its record says: a coordinator's steer
  // in a done thread whose owner runs doesn't set it back to work (one to an owner that isn't running does, where Tricot
  // starts it again, store/threads.ts postToThread `reopens`, and so does one a session that ends never read,
  // reopenUnreadSteers), so an owner whose wake for it failed is kept, or the steer would be lost with no fresh owner to
  // read it; one closed here isn't running, so a person's word, a follow-up sent on to it or a coordinator's own steer in
  // its thread then sets its work back to working and starts it again. One at work, waiting on people or in review is
  // never closed so.
  { why: 'quiet', closes: (owner, now) => owner.thread?.status === 'done' && owner.asleep && owner.due === undefined && now - owner.at >= QUIET_CLOSE_MS },
];

// The orchestrators and pairing sessions among those a terminal holds (`held`, with their records), each with where
// its thread's work stands (`owners`, for one whose thread has a status), and those to close, each with the first rule
// that holds for it (`closing`), in the order they are held. An agent whose session owns no thread is none of these.
export function ownersNow(
  presence: Presence,
  board: Board,
  held: readonly Pick<HeldOwner, 'name' | 'asleep' | 'at' | 'due'>[],
  now: number,
  rules: readonly CloseRule[] = CLOSE_RULES,
): { owners: OwnerNow[]; closing: { name: string; why: CloseReason }[] } {
  const owners: OwnerNow[] = [];
  const closing: { name: string; why: CloseReason }[] = [];
  for (const record of held) {
    const session = presence.sessionOf(record.name);
    const threadId = ownedThreadOf(session?.role);
    if (!threadId) continue;
    const thread = board.threads?.find((t) => t.id === threadId);
    const deleted = thread ? undefined : board.deleted?.find((d) => d.kind === 'thread' && d.id === threadId);
    const sessionSince = session && !session.ended ? session.since : undefined;
    const asked = thread && pairingAskedAt(board, thread);
    const owner: HeldOwner = { ...record, threadId, ...(thread && { thread }), ...(deleted && { deleted }), ...(sessionSince !== undefined && { sessionSince }), ...(asked && { asked }) };
    if (thread?.status) owners.push({ name: record.name, status: thread.status });
    const rule = rules.find((r) => r.closes(owner, now));
    if (rule) closing.push({ name: record.name, why: rule.why });
  }
  return { owners, closing };
}

// ---- the threads Tricot sets done itself ----------------------------------------

// A thread Tricot sets done itself once its owner has had its time to, unless it is taken back first: which thread,
// for which source (`by`, which takes back only its own), when (`at`), and how (`done`: as whom, with what summary,
// and only while the thread isn't done already, which the source checks as it says it).
export interface WrapUp {
  thread: string;
  by: string;
  at: number;
  done: (store: Store) => void;
}

// How a source finds again, as the server starts, the wrap-ups it was waiting on when the server stopped: from what
// the board stored, at `now`.
export type WrapUpRule = (store: Store, now: number) => WrapUp[];

// The wrap-ups the server waits on, by thread and source, on one clock: a thread waits on one of each source at a time,
// the one it armed last, so no source's takes another's place or takes it back. Whichever comes due first sets the
// thread done; each says it only while the thread isn't done already, so the rest then do nothing. They live in memory
// alone, so each source gives the rule that finds its own again after a restart (`adopt`).
export class WrapUps {
  private waiting = new Map<string, WrapUp>(); // by thread and source (`keyOf`)
  private timer: NodeJS.Timeout;

  constructor(
    private readonly store: Store,
    private readonly now: () => number = Date.now,
  ) {
    this.timer = setInterval(() => this.sweep(), SWEEP_MS);
    this.timer.unref();
  }

  // A thread to set done at its time, in place of what its source armed for it before.
  wrapUp(wrapUp: WrapUp): void {
    this.waiting.set(keyOf(wrapUp.thread, wrapUp.by), wrapUp);
  }

  // What the source waited for came (its owner's word, a person's): the thread's wrap-up of that source goes.
  takeBack(thread: string, by: string): void {
    this.waiting.delete(keyOf(thread, by));
  }

  // A source's wrap-ups, found again from what the board stored: run once, as the source starts with the server.
  adopt(rule: WrapUpRule): void {
    for (const wrapUp of rule(this.store, this.now())) this.wrapUp(wrapUp);
  }

  // Each wrap-up whose time has come is set done, once, and goes, the earliest due first.
  sweep(): void {
    const now = this.now();
    for (const [key, wrapUp] of [...this.waiting].sort(([, a], [, b]) => a.at - b.at)) {
      if (now < wrapUp.at) continue;
      this.waiting.delete(key);
      try {
        wrapUp.done(this.store);
      } catch {
        // Its board has gone, or was archived: nothing to set done.
      }
    }
  }

  stop(): void {
    clearInterval(this.timer);
  }
}

// A wrap-up's key: its thread and its source.
const keyOf = (thread: string, by: string): string => `${thread}\u0000${by}`;

// ---- the coordinator's close ------------------------------------------------------

// What the coordinator's close arms (close_thread, #29), so it takes back only its own.
const CLOSE = 'close';

// A thread its coordinator asked its running owner to close (`close`, the request: core/roles.ts closeRequest), set done
// CLOSE_WAIT_MS after it with the summary the close keeps (closeSummaryOf, which reads one stored before it kept one from
// its words), as that coordinator, while its work still waits on that close (Store.closeWaiting, core/roles.ts
// closeStands): read again from the stored thread as it comes due, so work that went on after it (its owner set it done
// or in review, or asked people and set it waiting on them, a person wrote, or the coordinator said anything else there,
// a follow-up it sent on included) is left alone. It covers a close the loop guard held too, which never reached the
// owner. The summary it posts is marked as closing the work, so the close still stands for the owner's session (`closed`).
export function closeWrapUp(threadId: string, close: Pick<ThreadMessage, 'id' | 'at'>): WrapUp {
  return {
    thread: threadId,
    by: CLOSE,
    at: Date.parse(close.at) + CLOSE_WAIT_MS,
    done: (store) => {
      const waiting = store.closeWaiting(threadId);
      if (waiting?.id !== close.id) return;
      store.closeThread(threadId, closeSummaryOf(waiting), waiting.author);
    },
  };
}

// The owner set its thread done or in review itself: the close's wrap-up goes.
export function closeTakenBack(wrapUps: WrapUps, threadId: string): void {
  wrapUps.takeBack(threadId, CLOSE);
}

// The close's rule for finding its wrap-ups again as the server starts (WrapUps.adopt): every thread whose work still
// waits on a close, from what the board stored (Store.closesAsked), due when it was.
export const closesWaiting: WrapUpRule = (store) => store.closesAsked().map(({ thread, close }) => closeWrapUp(thread.id, close));
