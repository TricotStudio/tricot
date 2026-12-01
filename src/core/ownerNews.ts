// What a thread's owner reads of its board (#19, #32): each owner's updates
// carry what is for it, so it doesn't read every other thread's traffic. It
// keeps every event about the thread it owns, every event that concerns it
// (concerns.ts, the rule its waits wake by), and what one of its peers, the
// other owners its parent sent work to (lineage.ts peersOf), said in a kind of
// talk that carries files and topics (talkKinds.ts `carries`: a tell) when it
// meets the owner's work: it shares a topic with it (topics.ts threadTopics:
// its thread's, and those its own tells there named), or names a file its work
// touches or one in a folder of such a file. The files its work touches are
// those its own such messages name, and those its work changed (the steps
// record, server/steps.ts, handed in, across its turns). Files compare as
// written, once trimmed. Two files share a folder only when it is at least two
// levels below the repository's top (src/cart, backend/api): a folder at the
// top (src, test, docs) holds the files of nearly every piece of work, so
// sharing one would have every owner read every tell, and the top itself is no
// folder at all. The rest, a thread outside its peers included, is left out,
// counted, for get_board or get_thread to read. Nothing here wakes anyone: a
// tell is for its coordinator alone, and what the owner reads comes when it
// next looks.

import { concernsAgent } from './concerns';
import { samePerson } from './format';
import { peersOf } from './lineage';
import { talkOf } from './talkKinds';
import { threadTopics, topicWord } from './topics';
import type { Board, BoardEvent, ThreadMessage } from './types';

// The owner reading: its name on the board, the thread it owns, and the files
// its work changed, as its steps say, across its turns.
export interface ThreadOwner {
  name: string;
  thread: string;
  worked?: readonly string[];
}

const trimmed = (files: readonly string[] | undefined): string[] => (files ?? []).map((file) => file.trim()).filter(Boolean);

// The folder a file is in, its separators read as slashes, when that folder is at least two levels below the
// repository's top (src/cart for src/cart/total.ts): none for a file at the top or in a folder at the top (README.md,
// test/threads.test.ts), as nearly every piece of work touches such a folder, and sharing it says nothing.
function folderOf(file: string): string | undefined {
  const path = file.trim().replace(/\\/g, '/').replace(/^(\.\/)+/, '');
  const at = path.lastIndexOf('/');
  const folder = at > 0 ? path.slice(0, at) : '';
  return folder.split('/').filter(Boolean).length >= 2 ? folder : undefined;
}

// Whether a message is of a kind of talk that carries what its work touches.
function carriesWork(message: ThreadMessage): boolean {
  const carries = talkOf(message)?.carries;
  return Boolean(carries?.files || carries?.topics);
}

// What the owner's reading weighs each event against: the files its work touches (those its own messages in its
// thread carry, and those its steps changed) and their folders, its topics, and its peers' threads, by id.
interface OwnerView {
  files: Set<string>;
  folders: Set<string>;
  topics: Set<string>;
  peers: Set<string>;
}

function ownerView(board: Board, owner: ThreadOwner): OwnerView {
  const thread = board.threads?.find((t) => t.id === owner.thread);
  const told = (thread?.messages ?? []).filter((m) => talkOf(m)?.carries.files && samePerson(m.author.name, owner.name)).flatMap((m) => trimmed(m.files));
  const files = new Set([...told, ...trimmed(owner.worked)]);
  return {
    files,
    folders: new Set([...files].flatMap((file) => folderOf(file) ?? [])),
    topics: new Set(thread ? threadTopics(thread, owner.name) : []),
    peers: new Set(thread ? peersOf(board, thread).map((t) => t.id) : []),
  };
}

// The message a peer's thread event posted, when it is of a kind that carries what its work touches.
function peerFinding(event: BoardEvent, board: Board, peers: ReadonlySet<string>): ThreadMessage | undefined {
  if (!event.commentId || !event.itemId || !peers.has(event.itemId)) return undefined;
  const message = board.threads?.find((t) => t.id === event.itemId)?.messages.find((m) => m.id === event.commentId);
  return message && carriesWork(message) ? message : undefined;
}

// Whether a peer's finding meets the owner's work: a topic they share, a file its work touches, or one in a folder of such a file.
function meets(finding: ThreadMessage, view: OwnerView): boolean {
  if ((finding.topics ?? []).some((topic) => view.topics.has(topicWord(topic)))) return true;
  return trimmed(finding.files).some((file) => view.files.has(file) || view.folders.has(folderOf(file) ?? ''));
}

// A board's events as the owner reads them: those it keeps, in order, and those it leaves out.
export function ownerNews(events: readonly BoardEvent[], board: Board, owner: ThreadOwner): { kept: BoardEvent[]; left: BoardEvent[] } {
  const view = ownerView(board, owner);
  const reads = (event: BoardEvent): boolean => {
    if (event.itemId === owner.thread || concernsAgent(event, board, owner.name)) return true;
    const finding = peerFinding(event, board, view.peers);
    return Boolean(finding && !samePerson(finding.author.name, owner.name) && meets(finding, view));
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
