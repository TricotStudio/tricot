// What each kind of agents' talk in a thread an agent owns means, in one table (#18, #22, #25, #27): what its owner
// says up to the coordinator, a tell or an ask, and what the coordinator says down to it, a steer, each kept in the
// thread as a marked message (ThreadMessage.said, core/agentTalk.ts). Every place that reads a marked message asks its
// kind here and never compares its name: who may say it and to whom, and what it carries (store/threads.ts
// postMarked); whether it waits on the agent it is for and what answers it (threads.ts agentAsking, the open work);
// and the words the agents, the page and the terminal say of it. A plain table, not a registry a part fills, and it
// imports nothing of Node's: the page reads it too.

import { samePerson } from './format';
import type { SaidAs, ThreadMessage } from './types';

export interface TalkKind {
  key: SaidAs;
  // Which way it goes: up from the thread's owner to its coordinator, which it names while one is on the board, or
  // down from the coordinator to the owner, which it always names.
  direction: 'up' | 'down';
  // Who may say it: the thread's owner, or the agent that sent the owner its work (its parent, the coordinator).
  from: 'owner' | 'parent';
  // Whether it waits on the agent it is for, as any @-mention does, until that agent writes there. One that does not
  // asks nothing of it: it reads it once, as told, with nothing to answer.
  waits: boolean;
  // Whether it asks a question that stays open until a message said after it answers it (`answeredBy`): the open work
  // lists it as open, and once answered it waits on no one.
  asks: boolean;
  // Whether a message said after one of this kind (`said`) answers it. A kind that asks no question has nothing to answer.
  answeredBy(later: Pick<ThreadMessage, 'author'>, said: Pick<ThreadMessage, 'mentions'>): boolean;
  // What it keeps besides its text: `files`, the files the work it tells of touches.
  carries: { files?: true };
  // How it reaches the agent it is for: as an @-mention of it, which wakes it, or with that agent's next call. A
  // steer's next-call delivery comes with T43: until then every kind reaches its agent as an @-mention.
  delivery: 'mention' | 'next-call';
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
    carries: { files: true },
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

// Whether a thread's message `i` may wait on an agent it @-mentions, as any mention does (mentions.ts waitingMention):
// every message but the agents' talk that asks nothing of the agent it is for (a tell, read once as told), or whose
// question has been answered.
export function mayWait(messages: readonly ThreadMessage[], i: number): boolean {
  const kind = talkOf(messages[i]);
  return !kind || (kind.waits && (!kind.asks || stillAsks(messages, i)));
}
