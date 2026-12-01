// Where a thread sits among the board's agents and people (#19, #21, #27, #31),
// so that what an agent can do and whom it talks to follows from it:
// - its parent: the agent that sent it its work, which its owner calls its
//   coordinator, or, for a pairing session of its own (roles.ts
//   pairingThread), which no agent sends work to, the coordinator that
//   started it (whoAnswers.ts answeringCoordinator, which presence tells);
// - an agent's children: the threads with a status it sent work to;
// - a thread's peers: the other children of its parent, and the pairing
//   sessions', whose coordinator only presence tells, so peers of every
//   thread a coordinator sent work to;
// - the people above it: who started it, asked what was sent on to it, or
//   wrote in it.
// Its owner tells and asks its parent (whoAnswers.ts answeringCoordinator,
// core/agentTalk.ts), Tricot's terminal names it in its first message
// (launches.ts launchesOn, Launch.parent), the agent that sent it its work hears
// when its work is done (concerns.ts), and a coordinator reads back the open
// work of the threads that have a parent (threads.ts openWorkDigest).
//
// Each is read from the threads as they are: the first agent's word that sent
// a message on to a thread (Thread.messages' `sent`, which route_to_thread
// leaves where it was asked), else the agent that started it, as
// route_to_thread starts a thread for new work. Nothing stored marks it, so
// every edition and every older Tricot reads the same.
//
// Pure, and safe for the page: it reads nothing but the board it is given.

import { samePerson } from './format';
import { threadRoleOf } from './roles';
import type { Actor, Board, Thread } from './types';

type Threads = Pick<Board, 'threads'>;

// What placing a thread reads of it: its id, who started it, and what tells a pairing session's.
export type Placed = Pick<Thread, 'id' | 'startedBy' | 'owner' | 'status' | 'blockIds' | 'launch'>;

// A thread's parent: the agent that sent it its work, or, for a pairing session's, as no agent sent it any, the
// coordinator that started it, which presence tells (whoAnswers.ts answeringCoordinator).
export type Parent = { kind: 'agent'; name: string } | { kind: 'coordinator' };

// The agents that sent a message on to each thread, by the thread it went to, the earliest first and each once.
function sentOnTo(board: Threads): Map<string, string[]> {
  const sent = (board.threads ?? [])
    .flatMap((t) => t.messages)
    .filter((m) => m.sent && m.author.kind === 'agent')
    .sort((a, b) => a.at.localeCompare(b.at));
  const by = new Map<string, string[]>();
  for (const m of sent) {
    const names = by.get(m.sent!.threadId) ?? [];
    if (!names.some((name) => samePerson(name, m.author.name))) by.set(m.sent!.threadId, [...names, m.author.name]);
  }
  return by;
}

// A thread's parent, from the agents that sent a message on to it; the coordinator that started it where the role whose
// thread it is has that for a parent (roles.ts ROLE_KINDS `parent`), as a pairing session's, which a person started: a
// follow-up a coordinator sends on to it later sends it no work.
function parentFrom(thread: Placed, senders: readonly string[] | undefined): Parent | undefined {
  if (threadRoleOf(thread)?.parent === 'coordinator') return { kind: 'coordinator' };
  if (senders?.length) return { kind: 'agent', name: senders[0] };
  return thread.startedBy.kind === 'agent' ? { kind: 'agent', name: thread.startedBy.name } : undefined;
}

const isAgentNamed = (parent: Parent | undefined, name: string): boolean => parent?.kind === 'agent' && samePerson(parent.name, name);

// The agents that sent a message on to a thread, each once, the earliest first: its parent, but for a pairing session's,
// then any that sent a follow-up on to it since.
export const sentOnBy = (board: Threads, thread: Pick<Thread, 'id'>): string[] => sentOnTo(board).get(thread.id) ?? [];

// The agent that sent a thread its work: the author of the first word that sent a message on to it, else the agent that
// started it. A pairing session's is the coordinator that started it, which presence tells. None for a thread no agent
// sent on or started, such as one a person started from a chat bar.
export const parentOf = (board: Threads, thread: Placed): Parent | undefined => parentFrom(thread, sentOnTo(board).get(thread.id));

// The threads with a status whose parent is this agent: the work it sent on, done or not.
export function childrenOf(board: Threads, agent: string): Thread[] {
  const senders = sentOnTo(board);
  return (board.threads ?? []).filter((t) => t.status && isAgentNamed(parentFrom(t, senders.get(t.id)), agent));
}

// The other threads with a status under the same coordinator: those the same agent is the parent of, and the pairing
// sessions', whose coordinator only presence tells, so a peer of every thread a coordinator sent work to, as each of
// those is of theirs. None for a thread that has no parent.
export function peersOf(board: Threads, thread: Placed): Thread[] {
  const senders = sentOnTo(board);
  const parent = parentFrom(thread, senders.get(thread.id));
  if (!parent) return [];
  const alike = (theirs: Parent | undefined): boolean =>
    theirs !== undefined && (parent.kind === 'coordinator' || theirs.kind === 'coordinator' || samePerson(theirs.name, parent.name));
  return (board.threads ?? []).filter((t) => t.id !== thread.id && t.status && alike(parentFrom(t, senders.get(t.id))));
}

// The people above a thread, each once: the person who started it, those whose message an agent sent on to it, then those
// who wrote in it.
export function peopleAbove(board: Threads, thread: Pick<Thread, 'id' | 'startedBy' | 'messages'>): string[] {
  const names: string[] = [];
  const add = (actor: Actor | undefined) => {
    if (actor?.kind === 'human' && !names.some((name) => samePerson(name, actor.name))) names.push(actor.name);
  };
  add(thread.startedBy);
  for (const from of board.threads ?? []) {
    for (const m of from.messages) if (m.sent?.threadId === thread.id) add(from.messages.find((asked) => asked.id === m.sent!.messageId)?.author);
  }
  for (const m of thread.messages) add(m.author);
  return names;
}
