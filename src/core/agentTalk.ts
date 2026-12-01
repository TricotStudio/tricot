// Agents tagging each other: an agent's comment or thread message that
// @-mentions another of the board's agents hands it a question or a piece of
// work, as a person's mention does (mentions.ts). It stays on the board, in
// the card's discussion or the thread, where people can read it.
//
// The loop guard keeps two agents from going back and forth forever. In one
// discussion (a card's, a pin's on the board context, or a thread), it counts
// the agents' messages that @-mention another agent since a person last wrote
// there. An agent's plain message neither counts nor ends the run; a person's
// message ends it. Past AGENT_LOOP_LIMIT in a row, a further one still posts
// and still reads as a mention to the people it names, but the store marks it
// held (Comment.held, ThreadMessage.held, BoardEvent.held): to the agents it
// names it reads as news, not as asked of them, and it wakes no agent. The
// page says so at the foot of the discussion until a person writes there.
//
// In a thread an agent owns, its owner and the coordinator also talk in marked
// messages (ThreadMessage.said, store/threads.ts postMarked): the owner tells
// the coordinator a finding (a tell, which keeps the files it touches) or asks
// it a question (an ask), and the coordinator steers the owner (a steer). Each
// is kept in the owner's thread and @-mentions the agent it is said to, first,
// so it is for that agent (delivery.ts meantFor), wakes it, and counts towards
// the guard as any agent-to-agent mention does. One the guard holds also
// leaves the thread's work waiting on people (needs-you, with a
// thread_status_changed event, as set_thread_status records): Home relays it
// as a question to them (homeConversation.ts), and the person's next message
// there ends the run and sets the work back to working, so the talk carries
// on. Work already waiting on people, or in review, stays as it is. A plain
// @-mention the guard holds in a thread still only holds that message: the
// work's status does not move for it. Home reads past a marked message that
// is not held: it is the agents' talk, never a reply to people.
//
// The owner tells or asks with tell_coordinator and ask_coordinator
// (server/mcp/tools/roles.ts), which find the coordinator it is said to
// (whoAnswers.ts answeringCoordinator): the one that routed the thread while
// it is still on the board, else the coordinator seen last. That one reads it
// as told to it or asked of it, and every other agent as news (threads.ts
// threadEventLine). With no coordinator on the board it is for no one: kept
// in the thread, and waking no one.
//
// A coordinator steers the owner with steer_thread, which is also how it
// answers an ask (server/mcp/tools/roles.ts): the thread's parent, the agent
// that sent it its work (lineage.ts), or the coordinator standing in for it
// while it is gone, as the coordinator that started a pairing session, which
// no agent sent work to, does for it (whoAnswers.ts maySay, #31). The owner's session puts each
// steer it hasn't seen at the top of its next Tricot call's result, whatever
// the call (server/mcp/steers.ts), and leaves its 👀 on it, kept on the
// board: a steer its owner has seen no longer waits on it or wakes it
// (talkKinds.ts mayWait, concerns.ts, server/wakes.ts dueFor, roles.ts
// askedOwner). One it hasn't seen wakes it as any word for it does, once its
// turn ends. Where a steer and what a person said in the thread disagree,
// the person's word wins (threads.ts STEER_RULE).
//
// The same coordinator ends an owner's work with close_thread, or starts its
// owner again with restart_thread (#29). With its owner running, a close is
// kept in the thread and delivered as a steer is, asking it to stop its
// subagents and set the thread done with what landed; with none, the
// coordinator's summary is its last word and the work is done at once
// (store/threads.ts closeThread). A restart is a note delivered the same way,
// which the owner started again reads first.
//
// What each kind means, and the words said of it, is one table
// (talkKinds.ts), which every reader of a marked message asks.
//
// The coordinator's hand-off (route_to_thread: what a person asked, quoted,
// sent on to the owner of the thread its work belongs to) is marked as well
// (talkKinds.ts send), and its mark is drawn as the rest are, but it carries
// a person's words, not the agents' own: the guard never counts it, nor
// holds it, and every other reader reads it as the plain message it was
// (talkKinds.ts `handsOn`, talkOf).

import { listNames, samePerson } from './format';
import { markOf, saidTo, type TalkKind } from './talkKinds';
import type { Actor, SaidAs, ThreadMessage } from './types';

export const AGENT_LOOP_LIMIT = 4;

// A comment or thread message, as the guard reads it.
export interface Talk {
  author: Actor;
  mentions?: string[];
  held?: number;
  said?: SaidAs;
}

// The agents among a message's mentions (mentions.ts agentsIn, for a board).
export type AgentsOf = (mentions: string[] | undefined) => string[];

// The agents an agent's message @-mentions, never itself; none for a
// person's message, which reads as it always has.
export function toAgents(said: Talk, agentsOf: AgentsOf): string[] {
  if (said.author.kind !== 'agent') return [];
  return agentsOf(said.mentions).filter((name) => !samePerson(name, said.author.name));
}

// The agents a message @-mentions as the guard counts them (toAgents): none
// for a hand-off, which hands on a person's words, whoever they name.
function guarded(said: Talk, agentsOf: AgentsOf): string[] {
  return markOf(said)?.handsOn ? [] : toAgents(said, agentsOf);
}

// How many agent-to-agent mentions a discussion ends with: those since the
// last person's message there.
export function loopRun(items: Talk[], agentsOf: AgentsOf): number {
  let run = 0;
  for (const item of items) {
    if (item.author.kind === 'human') run = 0;
    else if (guarded(item, agentsOf).length) run++;
  }
  return run;
}

// Whether the guard holds a message about to be added after `items`: its
// place in the run (5 for the fifth in a row) when it is past the limit, else
// nothing. Only an agent's message to another agent is ever held.
export function heldRun(items: Talk[], next: Talk, agentsOf: AgentsOf): number | undefined {
  if (!guarded(next, agentsOf).length) return undefined;
  const run = loopRun(items, agentsOf) + 1;
  return run > AGENT_LOOP_LIMIT ? run : undefined;
}

// The agents of a run the guard has held a message of, in the order they
// first speak or are named, for the line at the foot of the discussion;
// nothing while it holds none, and once a person has written since.
export function loopAgents(items: Talk[], agentsOf: AgentsOf): string[] | undefined {
  const since = items.slice(items.findLastIndex((item) => item.author.kind === 'human') + 1);
  if (!since.some((item) => item.held)) return undefined;
  const names: string[] = [];
  for (const item of since) {
    const named = guarded(item, agentsOf);
    if (!named.length) continue;
    for (const name of [item.author.name, ...named]) if (!names.some((n) => samePerson(n, name))) names.push(name);
  }
  return names;
}

// How a held message reads to the agent it names, after where it is:
// "…; agents have gone back and forth here 5 times, so wait for a person
// before replying."
export function heldWords(run: number): string {
  return `agents have gone back and forth here ${run} times, so wait for a person before replying`;
}

// The page's line at the foot of a discussion the guard holds: "Claude and
// Codex have gone back and forth here; they'll wait for a person before
// tagging each other again."
export function loopWords(agents: string[]): string {
  return `${listNames(agents)} have gone back and forth here; they'll wait for a person before tagging each other again.`;
}

// What an agent is told as it posts a message to other agents
// (server/mcp.ts): who it asks, or that the loop guard holds it. Nothing for
// any other message.
export function sentNote(said: Talk, agentsOf: AgentsOf): string | undefined {
  const to = toAgents(said, agentsOf);
  if (to.length === 0) return undefined;
  const one = to.length === 1;
  if (said.held) {
    return `Agents have gone back and forth here ${said.held} times since a person last wrote, so it doesn't ask ${listNames(to)} or wake ${one ? 'it' : 'them'}. Wait for a person to write here before tagging ${one ? 'it' : 'them'} again.`;
  }
  return `${listNames(to)} ${one ? 'reads' : 'read'} it as asked of ${one ? 'it' : 'them'}; ${one ? 'its reply comes' : 'their replies come'} through your updates.`;
}

// A marked message as a thread draws it, the page's and the terminal's alike
// (web/threads/threads.tsx MessageRow, cli/switcher/chatView.ts): what its
// author did, said to the agent it is for (talkKinds.ts saidTo: "Told
// Claude", "Asked Claude", "Steered Claude · Diagrams", and a hand-off to the
// thread's `owner`, "Sent Claude · Pies"), or to no one, with no coordinator
// on the board to hear it ("Told no one"), and whether it waits for a person:
// the loop guard held it and no person has written in the thread since
// (`answered`), as the line at the foot says (loopAgents). Nothing for a
// message that is not marked, nor for a mark this Tricot has no word for.
export interface SaidMark {
  kind: TalkKind; // its words: "Told" (talkKinds.ts)
  to: string; // the agent it is said to, or "no one"
  waits: boolean;
}

export function saidMark(message: Pick<ThreadMessage, 'said' | 'mentions' | 'held' | 'toNoOne'>, answered = false, owner?: string): SaidMark | undefined {
  const kind = markOf(message);
  if (!kind) return undefined;
  return { kind, to: saidTo(message, owner) ?? 'no one', waits: Boolean(message.held) && !answered };
}
