// What each kind of agents' talk in a thread an agent owns means, in one table (#18, #22, #25, #27, #29): what its owner
// says up to the coordinator, a tell or an ask, and what the coordinator says down to it, a steer, a close (wrap up and
// set the thread done) or a restart (its session started again, with a note to read first), each kept in the thread as
// a marked message (ThreadMessage.said, core/agentTalk.ts). Every place that reads a marked message asks its
// kind here and never compares its name: who may say it and to whom, and what it carries (store/threads.ts
// postMarked, server/mcp/tools/roles.ts steer_thread); whether it waits on the agent it is for and what answers it
// (threads.ts agentAsking, the open work); how it reaches that agent (server/mcp/steers.ts, #20); and the words the
// agents, the page and the terminal say of it. The coordinator's hand-off of a person's words to the thread's owner
// (send, route_to_thread) is marked too, for the page and the terminal to draw it as they draw the rest (saidMark), but
// it is no talk between them: it reads everywhere else as the plain message it was (`handsOn`, talkOf). A plain table,
// not a registry a part fills, and it imports nothing of Node's: the page reads it too.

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
  answeredBy(later: Pick<ThreadMessage, 'author'>, said: Pick<ThreadMessage, 'author' | 'said' | 'mentions' | 'toNoOne'>): boolean;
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
  // Whether it hands a person's words on to the thread's owner (a hand-off: what route_to_thread posts, which quotes
  // what they asked, then the coordinator's brief), rather than say the agent's own. It is no talk between the agents,
  // only marked: every reader of their talk (talkOf) reads it as the plain message it was, a reply as any agent's
  // message is, shown in Home and left out of the open work as before, and the loop guard never counts it
  // (agentTalk.ts); it @-mentions only whom the person's words name, and is said to the thread's owner (saidTo), which
  // its mark names (saidMark). The fields above say what such a message is, though no reader asks them of it.
  handsOn?: true;
  words: {
    a: string; // what it is called: "a tell"
    did: string; // what the agent that said it did: "told"
    verb: string; // the same at the head of its message, the page's and the terminal's: "Told"
    what: (by: string, to: string) => string; // what it was, said in full: "Claude told Router what it found"
    aside: string; // what its words are, after what it was, as the page's mark says: "the agents' talk to each other…"
  };
}

// What the agents' talk is, as the page's mark says.
const TALK_ASIDE = "the agents' talk to each other, kept here for you to read";

// Nothing answers a kind that asks no question.
const nothing = (): boolean => false;

// An ask is answered by a later message from the agent it was asked of (saidTo), a plain reply or a steer alike, or by a
// person's message there. One asked of no one, as no coordinator was on the board, is answered by any agent's but its
// own: the coordinator that answers it once one is there.
const byItsAgentOrAPerson: TalkKind['answeredBy'] = (later, said) => {
  if (later.author.kind === 'human') return true;
  const to = saidTo(said);
  return to !== undefined ? samePerson(later.author.name, to) : !samePerson(later.author.name, said.author.name);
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
    words: { a: 'a tell', did: 'told', verb: 'Told', what: (by, to) => `${by} told ${to} what it found`, aside: TALK_ASIDE },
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
    words: { a: 'an ask', did: 'asked', verb: 'Asked', what: (by, to) => `${by} asked ${to} a question`, aside: TALK_ASIDE },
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
    words: { a: 'a steer', did: 'steered', verb: 'Steered', what: (by, to) => `${by} steered ${to}'s work`, aside: TALK_ASIDE },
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
    words: { a: 'a close', did: 'stopped', verb: 'Stopped', what: (by, to) => `${by} asked ${to} to wrap up and close its thread`, aside: TALK_ASIDE },
  },
  // The coordinator's note to an owner it starts again on the same thread (restart_thread), read first as a steer is:
  // one waiting on an owner no session answers for starts it (launches.ts askedOwner).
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
    words: { a: 'a restart', did: 'restarted', verb: 'Restarted', what: (by, to) => `${by} restarted ${to} on its thread, with a note to read first`, aside: TALK_ASIDE },
  },
  // The coordinator's hand-off (route_to_thread, store/threads.ts routeToThread): what a person asked, quoted, sent on to
  // the agent that owns the thread its work belongs to, as the first message of a thread it starts for new work, with
  // its brief after the quote, or as a follow-up in one already there. It hands their words on (`handsOn`), so it reads
  // as the plain message it was everywhere but its mark: it waits on the owner and starts it as any word for it does
  // (launches.ts askedOwner), asks nothing that stays open, and ends nothing.
  send: {
    key: 'send',
    direction: 'down',
    from: 'parent',
    waits: true,
    asks: false,
    answeredBy: nothing,
    carries: {},
    delivery: 'mention',
    handsOn: true,
    words: { a: 'a hand-off', did: 'sent', verb: 'Sent', what: (by, to) => `${by} sent ${to} work`, aside: "what a person asked, quoted as they said it" },
  },
};

// Every kind, in the table's order.
export const talkKinds = (): TalkKind[] => Object.values(TALK_KINDS);

// A kind by its name; none for a name this Tricot has no kind for.
export function talkKind(said: string | undefined): TalkKind | undefined {
  return said !== undefined && Object.hasOwn(TALK_KINDS, said) ? TALK_KINDS[said as SaidAs] : undefined;
}

// A marked message's kind, a hand-off's included, as its mark draws it (agentTalk.ts saidMark): none for one that is not
// marked, nor for a mark this Tricot has no kind for.
export const markOf = (message: Pick<ThreadMessage, 'said'>): TalkKind | undefined => talkKind(message.said);

// A message's kind of talk: none for one that is not marked, which is not the agents' talk to each other, nor for a
// hand-off, which hands a person's words on (`handsOn`) and reads as the plain message it was, nor for a mark this
// Tricot has no kind for.
export function talkOf(message: Pick<ThreadMessage, 'said'>): TalkKind | undefined {
  const kind = markOf(message);
  return kind?.handsOn ? undefined : kind;
}

// The agent a marked message is said to: the one it @-mentions first (store/threads.ts postToThread), or, for a
// hand-off, which @-mentions only whom the person's words name, the thread's owner (`owner`). None for one said to no
// one, an owner's tell or ask with no coordinator on the board (`toNoOne`), whose mentions are only the people its text
// names, nor for a message that is not marked.
export function saidTo(message: Pick<ThreadMessage, 'said' | 'mentions' | 'toNoOne'>, owner?: string): string | undefined {
  const kind = markOf(message);
  if (kind?.handsOn) return owner;
  return kind && !message.toNoOne ? message.mentions?.[0] : undefined;
}

// Whether an agent's message said after a person's (`asked`) may be its answer to them: any but the agents' talk to each
// other, and of that, a coordinator's word down to the thread's owner (a steer, a close, a restart) when the person
// @-mentioned that coordinator, as what it does there is its answer. An owner's tell or ask up to its coordinator answers
// no person, nor does a coordinator's word to the owner answer a person who asked the owner. One rule for each place
// that reads whether a person's word was answered (threads.ts threadWaiting, delivery.ts, digest.ts, standing.ts).
export function answersPerson(later: Pick<ThreadMessage, 'author' | 'said'>, asked: Pick<ThreadMessage, 'mentions'>): boolean {
  const kind = talkOf(later);
  return !kind || (kind.direction === 'down' && Boolean(asked.mentions?.some((name) => samePerson(name, later.author.name))));
}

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
// which reads as news, and that it hasn't seen. A session that started at `startedAt` (roles.ts sessionSince: when its
// launch's process first connected, else when it connected) is not given a word that ends the session (a restart) said
// after it started: that word is for the session started again, which reads it first.
export function nextCallFor(thread: Pick<Thread, 'messages'>, agent: string, startedAt?: number): ThreadMessage[] {
  return thread.messages.filter(
    (m) =>
      talkOf(m)?.delivery === 'next-call' &&
      !m.held &&
      !samePerson(m.author.name, agent) &&
      m.mentions?.[0] !== undefined &&
      samePerson(m.mentions[0], agent) &&
      !seenBy(m, agent) &&
      !heldFromSession(m, agent, startedAt),
  );
}

// Whether a word is held back from a session of `agent` that started at `startedAt` (roles.ts sessionSince: when its
// launch's process first connected, which it stays however often that process connects again, else when it connected):
// one that ends the session (a restart) said to it after it started. It is for the session started again, which reads it first; the session it
// closes reads it nowhere, neither at the top of a call nor in its board or its updates, and leaves no 👀 on it
// (server/mcp/steers.ts heldBack), so the restart still waits on its owner (roles.ts restartAsked, launches.ts askedOwner).
export function heldFromSession(message: Pick<ThreadMessage, 'said' | 'at' | 'mentions'>, agent: string, startedAt: number | undefined): boolean {
  const to = message.mentions?.[0];
  return startedAt !== undefined && talkOf(message)?.ends === 'session' && to !== undefined && samePerson(to, agent) && Date.parse(message.at) > startedAt;
}

// The message a thread's event posted, when it is of a kind delivered with its agent's next call: one whose agent has
// seen it concerns it no longer (concerns.ts), so a wake weighs it again each time (server/wakes.ts dueFor).
export function nextCallAt(event: Pick<BoardEvent, 'type' | 'itemId' | 'commentId'>, board: Pick<Board, 'threads'>): ThreadMessage | undefined {
  if (event.type !== 'thread_replied' || !event.commentId) return undefined;
  const message = board.threads?.find((t) => t.id === event.itemId)?.messages.find((m) => m.id === event.commentId);
  return message && talkOf(message)?.delivery === 'next-call' ? message : undefined;
}
