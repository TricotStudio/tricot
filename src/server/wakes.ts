// What a Tricot terminal hears of the agents it holds to wake
// (cli/switcher/wake.ts, POST /api/boards/:id/wakes): each one's record as it
// stands once the terminal's view is taken in (sleepers.ts), and what is due
// for it: the latest event after its record's `since` that concerns it
// (core/concerns.ts), as it would read it (mcp/backlog.ts eventVisibleTo),
// not its own, and for what its session reads of the board (an orchestrator's,
// its thread alone: nothing that concerns every agent wakes it). A read
// doesn't consume it: only the end of a turn after
// reading, or a wake that started a turn, moves `since` on. A word for its
// next call it has seen while at work (a steer, core/talkKinds.ts) is the one
// exception: it is no longer due (dueFor). And a restart is never due for the
// session it closes, which never reads it (mcp/steers.ts postedHeld).
//
// The same reply carries what the board decided of the sessions the terminal
// runs for threads: the owners it starts, with the role each starts as and what
// it reads first, where the work of those it holds stands, and those it closes.
// Those decisions are sessions.ts's; this file says them on the wire
// (core/wakeWire.ts), which older terminals read too, keeps which of its lists
// each terminal acts on (`hears`), and marks the sessions a terminal let go of
// as ended (presence.ts ended).
import type { Reader } from '../core/cardReading';
import { concernsAgent } from '../core/concerns';
import { policyOf } from '../core/roles';
import { launchedAs, type Launch } from '../core/launches';
import type { Store } from '../core/store';
import { nextCallAt } from '../core/talkKinds';
import { boardKey, type Board } from '../core/types';
import { HEARD_BEFORE, type CloseList, type HeldAgent, type WakeReply } from '../core/wakeWire';
import { eventVisibleTo } from './mcp/backlog';
import { postedHeld } from './mcp/steers';
import type { Presence } from './presence';
import { launchesFor, ownersNow, reopenUnreadSteers, type CloseReason } from './sessions';
import type { DueRead, SleeperView } from './sleepers';

// The list of the reply the terminal hears each reason to close an owner in (sessions.ts CloseRule), as it says each in
// words of its own (cli/switcher/host.ts CLOSING). A new reason names its list here: one an older terminal reads as it
// should, or a new one (core/wakeWire.ts CloseList), which a terminal acts on once its report names it (`hears`).
const HEARD: Record<CloseReason, CloseList> = { deleted: 'closes', restart: 'restarts', closed: 'quiet', quiet: 'quiet' };

// A launch as the terminal hears it: with the first thing its owner reads, fresh or carrying on its earlier session,
// worded by this board (core/roles.ts RoleKind.brief), so a change to those words reaches owners before their terminal
// updates; a terminal that hears none says its own. And when the board asked for it (`at`, now), which the session the
// terminal starts for it carries on its address, so each connection of its process is that one session, which started
// as the process first connected (presence.ts sessionStart).
const briefed = (launch: Launch, now: number): Launch => {
  const role = launchedAs(launch);
  return { ...launch, brief: role.brief(launch, false), resumedBrief: role.brief(launch, true), at: now };
};

// `read`: what was read for it before (its record's), read on from where it
// ended, for as long as `since` stands. Each event is weighed once, as it is
// first read, against the board then; but a word for its next call, which no
// longer concerns it once it has seen it at the top of a call's result while
// at work (core/talkKinds.ts), is weighed again each time, so a steer it read
// before its turn ended doesn't wake it. `reader`: what it reads of the board
// (core/cardReading.ts Reader), the whole board's unless given. `startedAt`:
// when its session of now started (presence.ts AgentSession.since): a restart
// said after it is held back from that session, which never reads it
// (mcp/steers.ts postedHeld), so it is not due for it, though it is kept to be
// weighed again for the session started again, which reads it first.
export function dueFor(store: Store, board: Board, name: string, since: number, read?: DueRead, reader: Reader = {}, startedAt?: number): DueRead {
  const from: DueRead = read?.since === since ? read : { since, scanned: since };
  let { scanned, found } = from;
  const nextCalls = [...(from.nextCalls ?? [])];
  for (const event of store.eventsSince(board.id, scanned, { kind: 'agent', name })) {
    if (eventVisibleTo(board, event, name) && concernsAgent(event, board, name, reader)) {
      if (nextCallAt(event, board)) nextCalls.push(event);
      else found = event.seq;
    }
    scanned = event.seq;
  }
  const unseen = nextCalls.filter((event) => concernsAgent(event, board, name, reader));
  const shown = unseen.filter((event) => !postedHeld(event, board, name, startedAt));
  const due = Math.max(found ?? -1, shown.at(-1)?.seq ?? -1);
  return { since, scanned, ...(found !== undefined && { found }), ...(unseen.length && { nextCalls: unseen }), ...(due >= 0 && { due }) };
}

// The reply to a terminal's view of the agents it holds (`views`, and those it let go of, `gone`): their records and
// what is due for each, and what the board decided of the sessions it runs for threads (sessions.ts), in the lists
// the terminal reads. `hears`: the close lists it acts on (core/wakeWire.ts hearsOf), kept with the records it holds.
export function heldBy(store: Store, presence: Presence, board: Board, holder: string, views: SleeperView[], gone: string[], now = Date.now(), hears: readonly CloseList[] = HEARD_BEFORE): WakeReply {
  const key = boardKey(board);
  // Those it let go of were closed or ended: their sessions answer no longer (presence.ts ended).
  presence.ended(gone.filter((name) => presence.sleepers.held(key, name)?.holder === holder));
  const { held, refused } = presence.sleepers.report(key, holder, views, gone, board.seq, hears);
  // A steer to done work that an owner now gone never read sets the work back to working, as this terminal's holds are
  // in, so the launches below start it.
  reopenUnreadSteers(store, presence, board);
  const agents = held.map(({ name, asleep, since, at, stuck }): HeldAgent => {
    const record = presence.sleepers.held(key, name);
    // What it reads of the board, as the role its latest session took keeps it (core/roles.ts ROLE_KINDS `reads`), and
    // from when: none of a restart said after that session started, unless its terminal let it go.
    const session = presence.sessionOf(name);
    const reads = policyOf(session?.role)?.reads;
    const read = dueFor(store, board, name, since, record?.read, reads ? { reads } : {}, session && !session.ended ? session.since : undefined);
    if (record) record.read = read;
    return { name, asleep, since, at, ...(read.due !== undefined && { due: read.due }), ...(stuck && { stuck: true as const }) };
  });
  const launches = launchesFor(presence, board, held.map(({ name }) => name)).map((launch) => briefed(launch, now));
  const { owners, closing } = ownersNow(presence, board, agents, now);
  const heard = (list: CloseList) => closing.filter(({ why }) => HEARD[why] === list).map(({ name }) => name);
  const closes = heard('closes');
  const quiet = heard('quiet');
  const restarts = heard('restarts');
  return {
    seq: board.seq,
    agents,
    refused,
    ...(launches.length && { launches }),
    ...(owners.length && { owners }),
    ...(closes.length && { closes }),
    ...(quiet.length && { quiet }),
    ...(restarts.length && { restarts }),
  };
}
