// The wire between the board and a Tricot terminal that holds agents to wake (POST /api/boards/:id/wakes): what the
// terminal reports every few seconds (cli/switcher/wake.ts) and what the board answers (server/wakes.ts heldBy), one
// type each, which both sides import.
//
// A terminal and a board of different versions talk over it, as an update restarts the board but not a `tricot claude`
// already running, so it only ever gains optional fields, and each side reads one the other leaves out as that side's
// older version: a reply's list as empty, a launch's `role` from its `pairing`, a launch's brief as the terminal's own
// words (core/launches.ts launchRole), a launch's `at` as none, so its session started when it connected
// (core/roles.ts sessionSince), and a report's `hears` as the lists 0.0.7 heard (HEARD_BEFORE). The board's schema
// of a report (core/schemas/people.ts wakes) drops a field it doesn't know, so a newer terminal's report still reaches
// an older board.
import type { HeldLaunch, Launch } from './launches';
import type { OwnerNow } from './roles';

// The lists of the reply that name owners for the terminal to close, each heard for reasons of its own
// (server/wakes.ts HEARD), which the terminal says in words of its own (cli/switcher/host.ts CLOSING).
export const CLOSE_LISTS = ['closes', 'quiet', 'restarts'] as const;
export type CloseList = (typeof CLOSE_LISTS)[number];

// What a terminal that says nothing of what it hears acts on: 0.0.7's, which closes an owner for a deleted thread and a
// done one, and leaves one its coordinator restarted alone.
export const HEARD_BEFORE: readonly CloseList[] = ['closes', 'quiet'];

// The lists a terminal acts on, as its report says them (`hears`): those it names that this side knows, or 0.0.7's when
// it names none.
export const hearsOf = (report: { hears?: readonly string[] }): CloseList[] => (report.hears ? CLOSE_LISTS.filter((list) => report.hears!.includes(list)) : [...HEARD_BEFORE]);

// A terminal's view of one agent it holds: whether its turn is over, the board's event from which what concerns it is
// due, as of when, and whether a wake typed into it started no turn (server/sleepers.ts SleeperView).
export interface HeldView {
  name: string;
  asleep: boolean;
  since?: number;
  at: number;
  stuck?: boolean;
}

// What a terminal says every few seconds: which terminal it is, its view of the agents it holds, those it let go of,
// the pairing sessions it holds back for now (core/launches.ts HeldLaunch), and the close lists it acts on (`hears`).
export interface WakeReport {
  holder: string;
  agents: HeldView[];
  gone: string[];
  held?: HeldLaunch[];
  hears?: CloseList[];
}

// An agent's record as the board keeps it once the terminal's view is taken in, and the latest event due for it.
export interface HeldAgent {
  name: string;
  asleep: boolean;
  since: number;
  at: number;
  due?: number;
  stuck?: true;
}

export interface WakeReply {
  seq: number; // the board's latest event, for the terminal's next view
  agents: HeldAgent[];
  refused: string[]; // held by another terminal: not this one's to wake
  // To a terminal that holds the board's coordinator: the threads whose owner it starts, at work with none of that name
  // on the board (server/sessions.ts launchesFor). Left out when there are none.
  launches?: Launch[];
  // The orchestrators and pairing sessions it holds, with where their threads' work stands, and those to close
  // (server/sessions.ts ownersNow), each in the list of its reason: their thread deleted, past its undo (`closes`); and
  // apart, so an older terminal doesn't say their thread was deleted, those whose thread is done, and that have slept
  // for an hour or whose coordinator closed it (`quiet`); and those their coordinator restarted, to close even on show
  // and start again at once (`restarts`), which 0.0.7 leaves alone. Each left out when empty.
  owners?: OwnerNow[];
  closes?: string[];
  quiet?: string[];
  restarts?: string[];
}
