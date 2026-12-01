// What a Tricot terminal hears of the agents it holds to wake
// (cli/switcher/wake.ts, POST /api/boards/:id/wakes): each one's record as it
// stands once the terminal's view is taken in (sleepers.ts), and what is due
// for it: the latest event after its record's `since` that concerns it
// (core/concerns.ts), as it would read it (mcp/backlog.ts eventVisibleTo),
// not its own. A read doesn't consume it: only the end of a turn after
// reading, or a wake that started a turn, moves `since` on. A word for its
// next call it has seen while at work (a steer, core/talkKinds.ts) is the one
// exception: it is no longer due (dueFor).
//
// The same reply carries what the board decided of the sessions the terminal
// runs for threads: the owners it starts, where the work of those it holds
// stands, and those it closes. Those decisions are sessions.ts's; this file
// only says them on the wire, which older terminals read too.
import { concernsAgent } from '../core/concerns';
import type { Launch, OwnerNow } from '../core/roles';
import type { Store } from '../core/store';
import { nextCallAt } from '../core/talkKinds';
import { boardKey, type Board } from '../core/types';
import { eventVisibleTo } from './mcp/backlog';
import type { Presence } from './presence';
import { launchesFor, ownersNow, type CloseReason } from './sessions';
import type { DueRead, SleeperView } from './sleepers';

export interface HeldAgent {
  name: string;
  asleep: boolean;
  since: number;
  at: number;
  due?: number;
  stuck?: true;
}

export interface WakesReply {
  seq: number; // the board's latest event, for the terminal's next view
  agents: HeldAgent[];
  refused: string[]; // held by another terminal: not this one's to wake
  // To a terminal that holds the board's coordinator: the threads whose owner it
  // starts, at work with none of that name on the board (sessions.ts
  // launchesFor). Left out when there are none.
  launches?: Launch[];
  // The orchestrators it holds, with where their threads' work stands, and those
  // to close (sessions.ts ownersNow), each in the list of its reason (HEARD):
  // their thread deleted, past its undo; and apart, so an older terminal
  // doesn't say their thread was deleted, those whose thread is done, and that
  // have slept for an hour or whose coordinator closed it; and those whose
  // coordinator restarted them, to close even on show and start again at once,
  // which an older terminal leaves alone. Each left out when empty.
  owners?: OwnerNow[];
  closes?: string[];
  quiet?: string[];
  restarts?: string[];
}

// A list of the reply that names owners to close.
type CloseList = 'closes' | 'quiet' | 'restarts';

// The list of the reply the terminal hears each reason to close an owner in (sessions.ts CloseRule), as it says each in
// words of its own (cli/switcher/host.ts tendOwners). A new reason names its list here: one an older terminal reads as
// it should, or a new one it leaves alone.
const HEARD: Record<CloseReason, CloseList> = { deleted: 'closes', restart: 'restarts', closed: 'quiet', quiet: 'quiet' };

// `read`: what was read for it before (its record's), read on from where it
// ended, for as long as `since` stands. Each event is weighed once, as it is
// first read, against the board then; but a word for its next call, which no
// longer concerns it once it has seen it at the top of a call's result while
// at work (core/talkKinds.ts), is weighed again each time, so a steer it read
// before its turn ended doesn't wake it.
export function dueFor(store: Store, board: Board, name: string, since: number, read?: DueRead): DueRead {
  const from: DueRead = read?.since === since ? read : { since, scanned: since };
  let { scanned, found } = from;
  const nextCalls = [...(from.nextCalls ?? [])];
  for (const event of store.eventsSince(board.id, scanned, { kind: 'agent', name })) {
    if (eventVisibleTo(board, event, name) && concernsAgent(event, board, name)) {
      if (nextCallAt(event, board)) nextCalls.push(event);
      else found = event.seq;
    }
    scanned = event.seq;
  }
  const unseen = nextCalls.filter((event) => concernsAgent(event, board, name));
  const due = Math.max(found ?? -1, unseen.at(-1)?.seq ?? -1);
  return { since, scanned, ...(found !== undefined && { found }), ...(unseen.length && { nextCalls: unseen }), ...(due >= 0 && { due }) };
}

// The reply to a terminal's view of the agents it holds (`views`, and those it let go of, `gone`): their records and
// what is due for each, and what the board decided of the sessions it runs for threads (sessions.ts), in the lists
// the terminal reads.
export function heldBy(store: Store, presence: Presence, board: Board, holder: string, views: SleeperView[], gone: string[], now = Date.now()): WakesReply {
  const key = boardKey(board);
  // Those it let go of were closed or ended: their sessions answer no longer (presence.ts ended).
  presence.ended(gone.filter((name) => presence.sleepers.held(key, name)?.holder === holder));
  const { held, refused } = presence.sleepers.report(key, holder, views, gone, board.seq);
  const agents = held.map(({ name, asleep, since, at, stuck }): HeldAgent => {
    const record = presence.sleepers.held(key, name);
    const read = dueFor(store, board, name, since, record?.read);
    if (record) record.read = read;
    return { name, asleep, since, at, ...(read.due !== undefined && { due: read.due }), ...(stuck && { stuck: true as const }) };
  });
  const launches = launchesFor(presence, board, held.map(({ name }) => name));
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
