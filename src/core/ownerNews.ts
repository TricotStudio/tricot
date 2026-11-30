// What a thread's owner reads of its board (#19): each owner's updates carry
// what is for it, so it doesn't read every other thread's traffic. It keeps
// every event about the thread it owns, every event that concerns it
// (concerns.ts, the rule its waits wake by), and what one of its peers, the
// other owners its parent sent work to (lineage.ts peersOf), said in a kind of
// talk that carries files (talkKinds.ts `carries`: a tell) when it names a file
// the owner's work touches: a file its own such messages name, or one its work
// changed (the steps record, server/steps.ts, handed in). Files compare as
// written, once trimmed. The rest, a thread outside its peers included, is
// left out, counted, for get_board or get_thread to read. Nothing here wakes
// anyone: a tell is for its coordinator alone, and what the owner reads comes
// when it next looks.

import { concernsAgent } from './concerns';
import { samePerson } from './format';
import { peersOf } from './lineage';
import { talkOf } from './talkKinds';
import type { Board, BoardEvent, ThreadMessage } from './types';

// The owner reading: its name on the board, the thread it owns, and the files
// its work changed, as its steps say.
export interface ThreadOwner {
  name: string;
  thread: string;
  worked?: readonly string[];
}

const trimmed = (files: readonly string[] | undefined): string[] => (files ?? []).map((file) => file.trim()).filter(Boolean);

// Whether a message is of a kind of talk that carries the files its work touches.
const carriesFiles = (message: ThreadMessage): boolean => Boolean(talkOf(message)?.carries.files);

// What the owner's reading weighs each event against: the files its work
// touches (those its own messages in its thread carry, and those its steps
// changed), and its peers' threads, by id.
function ownerView(board: Board, owner: ThreadOwner): { files: Set<string>; peers: Set<string> } {
  const thread = board.threads?.find((t) => t.id === owner.thread);
  const told = (thread?.messages ?? []).filter((m) => carriesFiles(m) && samePerson(m.author.name, owner.name)).flatMap((m) => trimmed(m.files));
  return { files: new Set([...told, ...trimmed(owner.worked)]), peers: new Set(thread ? peersOf(board, thread).map((t) => t.id) : []) };
}

// The message a peer's thread event posted, when it is of a kind that carries files.
function peerFinding(event: BoardEvent, board: Board, peers: ReadonlySet<string>): ThreadMessage | undefined {
  if (!event.commentId || !event.itemId || !peers.has(event.itemId)) return undefined;
  const message = board.threads?.find((t) => t.id === event.itemId)?.messages.find((m) => m.id === event.commentId);
  return message && carriesFiles(message) ? message : undefined;
}

// A board's events as the owner reads them: those it keeps, in order, and those it leaves out.
export function ownerNews(events: readonly BoardEvent[], board: Board, owner: ThreadOwner): { kept: BoardEvent[]; left: BoardEvent[] } {
  const { files, peers } = ownerView(board, owner);
  const reads = (event: BoardEvent): boolean => {
    if (event.itemId === owner.thread || concernsAgent(event, board, owner.name)) return true;
    const finding = peerFinding(event, board, peers);
    return Boolean(finding && !samePerson(finding.author.name, owner.name) && trimmed(finding.files).some((file) => files.has(file)));
  };
  const kept: BoardEvent[] = [];
  const left: BoardEvent[] = [];
  for (const event of events) (reads(event) ? kept : left).push(event);
  return { kept, left };
}

// The line that says how many events the owner's updates left out, and where to read them.
export function leftOutLine(count: number): string {
  return `${count} other event${count === 1 ? '' : 's'} on the board left out: get_board or get_thread reads ${count === 1 ? 'it' : 'them'}.`;
}
