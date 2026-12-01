// The topics of the work in a thread (#32): a few words its coordinator gives the thread as it sends work there
// (route_to_thread), and that its owner's tells name (tell_coordinator), chosen from those already on the board. An
// owner reads a peer's tell that shares one with its own work (ownerNews.ts), so owners whose work meets hear each
// other's findings whatever files they name. Each is a short phrase on one line, in lower case, so "Checkout" and
// "checkout " are one topic. They live on the thread and its messages, and name no card: every edition has them.
//
// Pure, and safe for the page: it reads nothing but the board it is given.

import { tidy } from './schemas/rules';
import { samePerson } from './format';
import type { Board, Thread } from './types';
import { talkOf } from './talkKinds';

// A topic as it is kept and compared: on one line, trimmed, in lower case.
export const topicWord = (value: string): string => tidy(value).toLowerCase();

// The topics a thread's owner's work is about: the thread's own, then those its owner's tells there named, each once.
// `owner`: the session reading as the owner, its thread's owner by default.
export function threadTopics(thread: Pick<Thread, 'topics' | 'messages' | 'owner'>, owner = thread.owner): string[] {
  const told = owner ? thread.messages.filter((m) => talkOf(m)?.carries.topics && samePerson(m.author.name, owner)).flatMap((m) => m.topics ?? []) : [];
  return [...new Set([...(thread.topics ?? []), ...told].map(topicWord).filter(Boolean))];
}

// The topics in use on a board: those of its work's threads, the latest worked on first, each once.
export function boardTopics(board: Pick<Board, 'threads'>): string[] {
  const work = (board.threads ?? []).filter((t) => t.status).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  return [...new Set(work.flatMap((t) => threadTopics(t)))];
}
