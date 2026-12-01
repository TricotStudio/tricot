// What each kind of agents' talk in a thread an agent owns means, in one table (#18, #22, #25, #27, #29): what its owner
// says up to the coordinator, a tell or an ask, and what the coordinator says down to it, a steer, a close (wrap up and
// set the thread done) or a restart (its session started again, with a note to read first), each kept in the thread as
// a marked message (ThreadMessage.said, core/agentTalk.ts). Every place that reads a marked message asks its
// kind here and never compares its name: who may say it and to whom, and what it carries (store/threads.ts
// postMarked, server/mcp/tools/roles.ts steer_thread); whether it waits on the agent it is for and what answers it
// (threads.ts agentAsking, the open work); how it reaches that agent (server/mcp/steers.ts, #20); and the words the
// agents, the page and the terminal say of it. A plain table, not a registry a part fills, and it imports nothing of
// Node's: the page reads it too.

import { samePerson } from './format';
import type { Board, BoardEvent, SaidAs, Thread, ThreadMessage } from './types';

export interface TalkKind {
  key: SaidAs;
  // Which way it goes: up from the thread's owner to its coordinator, which it names while one is on the board, or
  // down from the coordinator to the owner, which it always names.
  direction: 'up' | 'down';
  // Who may say it: the thread's owner, or its parent, the coordinator: the agent that sent the owner its work, or, for a
  // pairing session's, which no agent sent work to, the one that started it (whoAnswers.ts maySay).
  from: 'owner' | 'parent';
  // Whether it waits on the agent it is for, as any @-mention does, until that agent writes there. One that does not
  // asks nothing of it: it reads it once, as told, with nothing to answer.
  waits: boolean;
  // Whether it asks a question that stays open until a message said after it answers it (`answeredBy`): the open work
  // lists it as open, and once answered it waits on no one.
  asks: boolean;
  // Whether a message said after one of this kind (`said`) answers it. A kind that asks no question has nothing to answer.
  answeredBy(later: Pick<ThreadMessage, 'author'>, said: Pick<ThreadMessage, 'mentions'>): boolean;
  // What it keeps besides its text: `files`, the files the work it tells of touches, and `topics`, what it is about
  // (topics.ts), by which the owners of other work read it (ownerNews.ts).
  carries: { files?: true; topics?: true };
  // How it reaches the agent it is for: as an @-mention of it, which wakes it, or with that agent's next call, at the
  // top of the result of whatever Tricot call it makes next (server/mcp/steers.ts), which marks it seen with the
  // agent's 👀 (`seenBy`). One it has seen waits on it no longer, nor wakes it (`mayWait`, concerns.ts, server/wakes.ts);
  // one it hasn't seen when its turn ends wakes it as an @-mention does.
  delivery: 'mention' | 'next-call';
  // What it ends, said by the coordinator (#29): the thread's work (`work`, a close: once its owner or Tricot sets the
  // thread done, its owner's session closes at once, server/sessions.ts), or the owner's session (`session`, a restart:
  // the session that started before it closes and starts again, and only the new one reads it). None for the rest.
  ends?: 'work' | 'session';
  words: {
    a: string; // what it is called: "a tell"
    did: string; // what the agent that said it did: "told"
    verb: string; // the same at the head of its message, the page's and the terminal's: "Told"
    what: (by: string, to: string) => string; // what it was, said in full: "Claude told Router what it found"
  };
}

// Nothing answers a kind that asks no question.
const nothing = (): boolean => false;

// An ask is answered by a later message from the agent it was asked of (its first mention), a plain reply or a steer
// alike, or by a person's message there.
const byItsAgentOrAPerson: TalkKind['answeredBy'] = (later, said) => {
  const to = said.mentions?.[0];
  return later.author.kind === 'human' || (to !== undefined && samePerson(later.author.name, to));
};

export const TALK_KINDS: Readonly<Record<SaidAs, TalkKind>> = {
  tell: {
    key: 'tell',
    direction: 'up',
    from: 'owner',
    waits: false,
    asks: false,
    answeredBy: nothing,
    carries: { files: true, topics: true },
    delivery: 'mention',
    words: { a: 'a tell', did: 'told', verb: 'Told', what: (by, to) => `${by} told ${to} what it found` },
  },
  ask: {
    key: 'ask',
    direction: 'up',
    from: 'owner',
    waits: true,
    asks: true,
    answeredBy: byItsAgentOrAPerson,
    carries: {},
    delivery: 'mention',
    words: { a: 'an ask', did: 'asked', verb: 'Asked', what: (by, to) => `${by} asked ${to} a question` },
  },
  steer: {
    key: 'steer',
    direction: 'down',
    from: 'parent',
    waits: true,
    asks: false,
    answeredBy: nothing,
    carries: {},
    delivery: 'next-call',
    words: { a: 'a steer', did: 'steered', verb: 'Steered', what: (by, to) => `${by} steered ${to}'s work` },
  },
  // The coordinator's word that the work of its owner's thread is to close (close_thread, server/mcp/tools/roles.ts):
  // it reaches a running owner as a steer does, which stops its subagents and sets the thread done with what landed.
  close: {
    key: 'close',
    direction: 'down',
    from: 'parent',
    waits: true,
    asks: false,
    answeredBy: nothing,
    carries: {},
    delivery: 'next-call',
    ends: 'work',
    words: { a: 'a close', did: 'stopped', verb: 'Stopped', what: (by, to) => `${by} asked ${to} to wrap up and close its thread` },
  },
  // The coordinator's note to an owner it starts again on the same thread (restart_thread), read first as a steer is:
  // one waiting on an owner no session answers for starts it (roles.ts askedOwner).
  restart: {
    key: 'restart',
    direction: 'down',
    from: 'parent',
    waits: true,
    asks: false,
    answeredBy: nothing,
    carries: {},
    delivery: 'next-call',
    ends: 'session',
    words: { a: 'a restart', did: 'restarted', verb: 'Restarted', what: (by, to) => `${by} restarted ${to} on its thread, with a note to read first` },
  },
};

// Every kind, in the table's order.
export const talkKinds = (): TalkKind[] => Object.values(TALK_KINDS);

// A kind by its name; none for a name this Tricot has no kind for.
export function talkKind(said: string | undefined): TalkKind | undefined {
  return said !== undefined && Object.hasOwn(TALK_KINDS, said) ? TALK_KINDS[said as SaidAs] : undefined;
}

// A message's kind of talk: none for one that is not marked, which is not the agents' talk to each other, nor for a
// mark this Tricot has no kind for.
export const talkOf = (message: Pick<ThreadMessage, 'said'>): TalkKind | undefined => talkKind(message.said);

// Whether a thread's message `i` asks a question that nothing said after it has answered: an open ask.
export function stillAsks(messages: readonly ThreadMessage[], i: number): boolean {
  const said = messages[i];
  const kind = talkOf(said);
  if (!kind?.asks) return false;
  for (let later = i + 1; later < messages.length; later++) if (kind.answeredBy(messages[later], said)) return false;
  return true;
}

// Whether a thread's message `i` may wait on an agent it @-mentions (`agent`, when the reader is one), as any mention
// does (mentions.ts waitingMention): every message but the agents' talk that asks nothing of the agent it is for (a
// tell, read once as told), whose question has been answered, or that reached that agent with its next call (a steer
// it has seen).
export function mayWait(messages: readonly ThreadMessage[], i: number, agent?: string): boolean {
  const kind = talkOf(messages[i]);
  return !kind || (kind.waits && (!kind.asks || stillAsks(messages, i)) && !(agent !== undefined && seenBy(messages[i], agent)));
}

// Whether a message of a kind delivered with its agent's next call (`delivery`) has reached this agent: it left a
// reaction on it, its 👀 as the call's result opened with it (server/mcp/steers.ts). Never for any other message.
export function seenBy(message: Pick<ThreadMessage, 'said' | 'reactions'>, agent: string): boolean {
  return talkOf(message)?.delivery === 'next-call' && Boolean(message.reactions?.some((r) => r.by.kind === 'agent' && samePerson(r.by.name, agent)));
}

// What a thread holds for this agent to read at the top of its next call, oldest first: the messages of a kind
// delivered so that another agent said to it (it is the one they @-mention first), that the loop guard didn't hold,
// which reads as news, and that it hasn't seen. A session that started at `startedAt` is not given a word that ends the
// session (a restart) said after it started: that word is for the session started again, which reads it first.
export function nextCallFor(thread: Pick<Thread, 'messages'>, agent: string, startedAt?: number): ThreadMessage[] {
  return thread.messages.filter(
    (m) =>
      talkOf(m)?.delivery === 'next-call' &&
      !m.held &&
      !samePerson(m.author.name, agent) &&
      m.mentions?.[0] !== undefined &&
      samePerson(m.mentions[0], agent) &&
      !seenBy(m, agent) &&
      !(startedAt !== undefined && talkOf(m)?.ends === 'session' && Date.parse(m.at) > startedAt),
  );
}

// The message a thread's event posted, when it is of a kind delivered with its agent's next call: one whose agent has
// seen it concerns it no longer (concerns.ts), so a wake weighs it again each time (server/wakes.ts dueFor).
export function nextCallAt(event: Pick<BoardEvent, 'type' | 'itemId' | 'commentId'>, board: Pick<Board, 'threads'>): ThreadMessage | undefined {
  if (event.type !== 'thread_replied' || !event.commentId) return undefined;
  const message = board.threads?.find((t) => t.id === event.itemId)?.messages.find((m) => m.id === event.commentId);
  return message && talkOf(message)?.delivery === 'next-call' ? message : undefined;
}
