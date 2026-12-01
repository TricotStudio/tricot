// Who answers what a person says, wherever the page names one agent before
// anyone has picked one: the chat bar over a Sketchbook page or a file, and
// the agent the thread it starts goes to (web/threads/chatDoor.ts, and on the
// server core/store/threads.ts); pairing on a piece and the ask box on its
// parts (web/canvas/pairing); who the conversation is with. Each asks here, so
// they name the same agent by one rule, from where the board's agents are now
// (server/presence.ts), never a default name or the registry's first agent.
//
// The rule, pairing's at first, for all of them:
// 1. the agent the person picked here (pairing);
// 2. the one agent the thing names (the page's maker, the agent last asked
//    about a file, a piece's task or thread), while it is on the board;
// 3. the board's coordinator, for words that go through it (a chat bar);
// 4. the one agent on the board that isn't away. With several, nobody in
//    particular: the words say "agents", and what is sent goes to any agent.
// What a thread's owner tells or asks its coordinator has a rule of its own
// (answeringCoordinator): the thread's parent, the agent that sent it its
// work (lineage.ts), or, for a pairing session, which no agent sent work to,
// the coordinator of its agent kind that started it, else the coordinator
// seen last; that one may also steer its owner (maySay).
// `pick` is for pairing, which needs one agent: with several, the most
// reachable (listening, then asleep, then working), the one this browser
// last chose breaking a tie; with none on the board, the one named, else
// the board's first. Pairing never falls to a coordinator, which it picks
// only when the person does: with only coordinators, none. A session of its
// own, which the pairing view offers first where one can be had
// (web/canvas/pairing/session.ts), is not an agent of the board's yet.
//
// Pure: it reads nothing but what it is given.

import type { PresenceState } from './delivery';
import { samePerson } from './format';
import type { HeldLaunch } from './launches';
import { parentOf, type Placed } from './lineage';
import type { TalkKind } from './talkKinds';
import type { Board } from './types';

// An agent the board has, and where it is now: as presence has it while it
// is on the board (away: connected, but not heard from lately), or 'unseen':
// it has been on the board, but isn't now.
export interface BoardAgent {
  name: string;
  state: PresenceState | 'unseen';
  lastSeen?: string;
  coordinator?: true;
  starts?: string; // a coordinator a Tricot terminal holds: the agent kind it starts sessions of its own as
  holds?: HeldLaunch[]; // the pairing sessions that terminal holds back for now
}

// An agent on the board now, as presence lists it.
export type AgentHereNow = Pick<BoardAgent, 'name' | 'lastSeen' | 'coordinator' | 'starts' | 'holds'> & { state: PresenceState };

// The board's agents, by name: those present now first, in the order given,
// then the others who wrote its events, most recent first. Spelled as presence
// has them, else as their latest event does. Here, not in mentions.ts, which
// reads the threads: this module and what it reads (lineage.ts, roles.ts)
// stay out of any import loop.
export function boardAgents(board: Pick<Board, 'activity'>, present: string[] = []): string[] {
  const names: string[] = [];
  const add = (name: string) => {
    const trimmed = name.trim();
    if (trimmed && !names.some((n) => samePerson(n, trimmed))) names.push(trimmed);
  };
  present.forEach(add);
  for (const { actor } of board.activity.actors) if (actor.kind === 'agent') add(actor.name);
  return names;
}

// The board's agents: those on it now first, as presence lists them, then
// those its activity has seen.
export function agentsOf(board: Pick<Board, 'activity'>, present: readonly AgentHereNow[]): BoardAgent[] {
  return boardAgents(
    board,
    present.map((a) => a.name),
  ).map((name) => {
    const here = present.find((a) => samePerson(a.name, name));
    return here
      ? { name: here.name, state: here.state, ...(here.lastSeen && { lastSeen: here.lastSeen }), ...(here.coordinator && { coordinator: true as const }), ...(here.starts && { starts: here.starts }), ...(here.holds?.length && { holds: here.holds }) }
      : { name, state: 'unseen' as const };
  });
}

// The board's coordinators (core/roles.ts) on it now and not away, the one
// seen last first: a thread a person starts from a chat bar that names no
// other agent goes to the first.
const coordinatorsHere = (present: readonly AgentHereNow[]): AgentHereNow[] =>
  present.filter((a) => a.coordinator && a.state !== 'away').sort((a, b) => (b.lastSeen ?? '').localeCompare(a.lastSeen ?? ''));

export const coordinatorsOf = (present: readonly AgentHereNow[]): string[] => coordinatorsHere(present).map((a) => a.name);

export const coordinatorOf = (present: readonly AgentHereNow[]): string | undefined => coordinatorsOf(present)[0];

// The coordinator that hears what a thread's owner tells or asks it (core/agentTalk.ts), its "coordinator" (#27): its
// parent, the agent that sent it its work (lineage.ts parentOf), while presence still lists it (it has been heard from
// in the last five minutes, or a terminal holds it); for a pairing session's thread, which no agent sent work to, the
// coordinator that started it (#31): the one on the board, not away, whose terminal starts sessions of its agent kind
// (`starts`, its `launch`), as server/sessions.ts launchesFor sends its launch there; else the coordinator seen last
// that isn't away (coordinatorsOf); none with no coordinator on the board. Never the owner itself, as a coordinator that
// owns a thread it sent work to does the work through its own background agent.
export function answeringCoordinator(board: Pick<Board, 'threads'>, thread: Placed, present: readonly AgentHereNow[]): string | undefined {
  const parent = parentOf(board, thread);
  const other = (name: string) => !thread.owner || !samePerson(name, thread.owner);
  const here = parent?.kind === 'agent' && other(parent.name) ? present.find((a) => samePerson(a.name, parent.name)) : undefined;
  if (here) return here.name;
  const free = coordinatorsHere(present).filter((a) => other(a.name));
  const starter = parent?.kind === 'coordinator' && thread.launch ? free.find((a) => a.starts === thread.launch) : undefined;
  return (starter ?? free[0])?.name;
}

// Whether an agent may say a kind of the agents' talk in a thread an agent owns (talkKinds.ts `from`): one its owner
// says, its owner; one its parent says (a steer, a close, a restart: #27, #29), the agent that sent it its work
// (lineage.ts parentOf), or, while that is gone from the board or where no agent sent it any (a pairing session's: the
// coordinator that started it, #31), the coordinator that answers it, whom its owner tells and asks
// (answeringCoordinator). Never any other coordinator.
export function maySay(kind: Pick<TalkKind, 'from'>, board: Pick<Board, 'threads'>, thread: Placed, name: string, present: readonly AgentHereNow[]): boolean {
  if (kind.from === 'owner') return Boolean(thread.owner && samePerson(thread.owner, name));
  const parent = parentOf(board, thread);
  if (parent?.kind === 'agent' && samePerson(parent.name, name)) return true;
  const standIn = answeringCoordinator(board, thread, present);
  return Boolean(standIn && samePerson(standIn, name));
}

// The agent a thing names, spelled as presence has it, while it is on the
// board; none once it has gone, so what is said there goes to who is.
export function onBoardNow(name: string | undefined, present: readonly string[]): string | undefined {
  return name ? present.find((a) => samePerson(a, name)) : undefined;
}

export interface Asking {
  agents: readonly BoardAgent[]; // the board's (agentsOf)
  named?: readonly string[]; // the agents the thing asked about names
  picked?: string | null; // picked by the person here
  coordinator?: string; // the board's, for words that go through it; none for pairing, which goes straight to its agent
  last?: string | null; // the agent this browser last chose
  pick?: boolean; // one agent must be chosen (pairing)
}

// The agent to name and speak to, spelled as the board has it, or none: say
// a neutral word ("agents").
export function whoAnswers({ agents, named = [], picked, coordinator, last, pick = false }: Asking): string | null {
  const find = (name: string | null | undefined) => (name ? agents.find((a) => samePerson(a.name, name)) : undefined);
  const kept = find(picked);
  if (kept) return kept.name;
  // Pairing never falls to a coordinator: it stays free for the chat bar, and is paired with only when picked.
  const offered = pick ? agents.filter((a) => !a.coordinator) : agents;
  const theOne = named.length === 1 ? offered.find((a) => samePerson(a.name, named[0])) : undefined;
  if (theOne && theOne.state !== 'unseen') return theOne.name;
  const lead = offered.find((a) => coordinator && samePerson(a.name, coordinator));
  if (lead && lead.state !== 'unseen' && lead.state !== 'away') return lead.name;
  const reachable = offered.filter((a) => a.state !== 'unseen' && a.state !== 'away');
  if (!pick) return reachable.length === 1 ? reachable[0].name : null;
  for (const state of ['listening', 'asleep', 'working'] as const) {
    const ready = reachable.filter((a) => a.state === state);
    if (ready.length) return (ready.find((a) => last && samePerson(a.name, last)) ?? ready[0]).name;
  }
  return (theOne ?? offered[0])?.name ?? null;
}
