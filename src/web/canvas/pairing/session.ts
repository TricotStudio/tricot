// A piece's pairing, from its full view (core/pairing.ts): who a request asked
// there goes to, which the view's chip shows and picks ("Ask Claude ▾"): a
// session of its own (core/roles.ts), first where a Tricot terminal holding
// the board's coordinator can start one (`fresh`), and always once the person
// had one on this page (`own`, theirs again: one session serves every piece of
// a Sketchbook page, of Files, or of the board context); else one picked from
// the board's agents by the rule every place that names one asks
// (core/whoAnswers.ts: the one the piece names, offer.ts, else the most
// reachable, never the coordinator, which is pickable but stays free for the
// chat bar); the session the server keeps while pairing (server/pairing.ts),
// started by the person's first request in the view (`ask`), or as the view
// opens where it joins one (their own on this page already at work, or
// `join`: a pairing opened from Home), kept alive while the page is there, and
// ended as the view closes; what the session asked, read from the board;
// and, while a session is open, whom the chat bar floating over the view goes
// to (viewAim.ts).

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { samePerson } from '../../../core/format';
import { ownName } from '../../../core/homeConversation';
import { pairedPlace } from '../../../core/homePairing';
import { findMentions } from '../../../core/mentions';
import { addressTo, PAIRING_BEAT_MS, pairingRequests, type PairingRequest, type PairingSession } from '../../../core/pairing';
import { pinComments } from '../../../core/pins';
import { pairingThreadOf } from '../../../core/roles';
import type { Block, Comment, Pin } from '../../../core/types';
import { agentsOf, whoAnswers } from '../../../core/whoAnswers';
import { api, type RequestError } from '../../shared/api';
import { useAgents } from '../../agents';
import { ownedBy, useCanvas } from '../context';
import { pairFullView } from '../viewAim';
import { pieceAgents, type AgentChoice, type CardAgent } from './offer';

export type { AgentChoice } from './offer';

const LAST_AGENT = 'tricot:pair-agent'; // the agent this browser last paired with

// The picker's choice of a session of its own, in place of an agent's name.
export const NEW_SESSION = '\u0000new';

// A session of its own, as it can be offered here: the agent kind a terminal starts it as, whose kind it is ("Claude"),
// and its name when the person had one on this page (theirs again).
export interface FreshSession {
  launch: string;
  by: string;
  name?: string;
}

export interface Pairing {
  part: string; // the piece's kind of part (core/parts.ts): 'code', 'site', 'doc'
  agent: string | null; // the agent a request goes to: none for a new session not started yet, or no agent at all
  who: string | null; // what the view calls it: the agent, or "a new Claude session"
  fresh: FreshSession | null; // a session of its own can be had here
  own: boolean; // the choice is a session of its own
  // A session of its own: its first request still to make it, made and its agent starting, held back by the terminal
  // (as many pairing sessions at work as it runs at once, or no free tab), or its agent up.
  ownState: 'first' | 'starting' | 'busy' | 'full' | 'up' | null;
  agents: AgentChoice[];
  session: PairingSession | null;
  requests: PairingRequest[]; // what the session asked, in order
  note: string | null; // said as a session ended, or couldn't start
  readOnly: boolean;
  busy: boolean; // a session is starting
  // The chip's choice (NEW_SESSION: a session of its own): the next request goes to it, and a session open moves to it.
  pick(agent: string): void;
  // A request's text as it is sent: the session open first (started now when none is, and waited for), then
  // addressed to its agent. It throws when the session can't start, saying why.
  ask(text: string): Promise<string>;
  // A text addressed to the agent the chip names (an @ in it still wins).
  address(text: string): string;
  // A reply on a pin's thread, addressed to the agent its request went to, whoever the chip names now.
  replyTo(pin: Pin): (text: string) => string;
  dismissNote(): void;
}

function lastAgent(): string | null {
  try {
    return localStorage.getItem(LAST_AGENT);
  } catch {
    return null;
  }
}

function keepAgent(name: string): void {
  try {
    localStorage.setItem(LAST_AGENT, name);
  } catch {
    // Storage unavailable: no tie is broken by it next time.
  }
}

// The agent a pin's request went to: the one the person's latest request there @-mentions, of those the board knows
// (its agents, and the owners of its threads, a session of its own's included), else the agent that last replied.
function askedOn(comments: Comment[], known: (name: string) => boolean): string | undefined {
  const request = comments.findLast((c) => c.author.kind === 'human' && c.ask && c.mentions?.length);
  return request?.mentions?.find(known) ?? comments.findLast((c) => c.author.kind === 'agent')?.author.name;
}

// `readOnly`: the view shows what can't be paired on (an earlier version).
// `join`: it opens joined to its session, with the agent the chip would pick
// (true) or this one (a pairing opened from Home), once; else the session
// starts with the first request, unless the person's own on this page is
// already at work, which the view joins as it opens.
// `own: false`: a piece whose requests go another way than a pin's routes (a Google Doc's, its connector's), which the
// server doesn't see to make a session's thread from: no session of its own is offered.
// `asks: false`: a piece whose parts take no requests (a diff's lines): no session starts or is joined there.
export function usePairing(
  block: Block,
  name: string,
  part: string,
  options: { readOnly?: boolean; join?: boolean | string; own?: false; asks?: false } = {},
): Pairing {
  const canvas = useCanvas();
  const { board, owner } = canvas;
  const readOnly = canvas.readOnly || Boolean(options.readOnly);
  const presence = useAgents();
  const [picked, setPicked] = useState<string | null>(null); // picked in this view, or paired with there
  const [last] = useState(lastAgent);
  const [session, setSession] = useState<PairingSession | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const current = useRef<PairingSession | null>(null);
  current.current = session;
  const starting = useRef<Promise<PairingSession | null> | null>(null); // a session being started: a request waits for it
  const [busy, setBusy] = useState(false); // …and the chip and the prompt say so
  const later = useRef<string | null>(null); // the chip's choice made meanwhile, made as the session lands
  const closed = useRef(false); // the view closed: a session that lands meanwhile ends at once
  const touched = useRef(false); // the person did something since the last beat

  const agents = useMemo<AgentChoice[]>(() => agentsOf(board, presence), [board, presence]);
  const threads = board.threads;
  // A card that is not a task names nobody: it has no assignee and no claim.
  const named = useMemo(() => pieceAgents(block, { task: owner?.card as CardAgent | undefined, threads }), [block, owner, threads]);
  // A session of its own: theirs on this page again, else a new one a terminal holding a coordinator here starts. Not
  // on a card's canvas, whose comments are its card's.
  // One serves the whole page the block is on (a Sketchbook page, Files, or the board context).
  const place = owner || options.own === false ? undefined : pairedPlace(board, block.id);
  const offers = Boolean(place);
  const starter = offers ? agents.find((a) => a.starts && a.state !== 'unseen' && a.state !== 'away') : undefined;
  // Theirs on this page of the kind a terminal starts now (another kind's is another session), else their latest.
  const before = place ? pairingThreadOf(board, place.pageId, name, starter?.starts ? { kind: starter.starts } : {}) : undefined;
  const fresh = useMemo<FreshSession | null>(
    () => (before?.launch ? { launch: starter?.starts ?? before.launch, by: ownName(before.owner!), name: before.owner! } : starter?.starts ? { launch: starter.starts, by: ownName(starter.name) } : null),
    [before?.launch, before?.owner, starter?.starts, starter?.name],
  );
  // Who a request goes to: the choice made here, else a session of its own where one can be had, else the rule.
  const choice = picked && before && samePerson(picked, before.owner!) ? NEW_SESSION : (picked ?? (fresh ? NEW_SESSION : null));
  const own = choice === NEW_SESSION && Boolean(fresh);
  const agent = own ? (session?.agent ?? fresh!.name ?? null) : whoAnswers({ agents, picked: choice, named, last, pick: true });
  const who = own && !agent ? `a new ${fresh!.by} session` : agent;
  const up = Boolean(agent && presence.some((a) => samePerson(a.name, agent) && a.state !== 'away'));
  const held = before && presence.flatMap((a) => a.holds ?? []).find((h) => h.thread === before.id);
  const ownState = !own ? null : up ? 'up' : before?.status !== 'working' ? 'first' : held ? held.why : 'starting';
  // What a session starts with for a choice: a session of its own, or an agent by name; none with no agent at all.
  const targetOf = useCallback(
    (chosen: string | null): string | FreshSession | null => (chosen === NEW_SESSION ? fresh : (chosen ?? (own ? fresh : agent))),
    [fresh, own, agent],
  );

  const leave = useCallback(
    async (said: (summary?: string) => string | null) => {
      const ending = current.current;
      if (!ending) return;
      current.current = null;
      setSession(null);
      try {
        const { summary } = await api.endPairing(ending.id, name);
        setNote(said(summary));
      } catch {
        setNote(said());
      }
    },
    [name],
  );

  // Starts a session with `target` (after `first`: the one open ending), which a request waits for meanwhile. One that
  // lands after the view closed ends at once.
  const start = useCallback(
    (target: string | FreshSession, first?: () => Promise<void>) => {
      setBusy(true);
      setNote(null);
      const run = (async () => {
        await first?.();
        if (closed.current) return null; // the view closed while the session before ended: none starts
        let started: PairingSession;
        try {
          started = await api.startPairing(name, { blockId: block.id, part, ...(typeof target === 'string' ? { agent: target } : { launch: target.launch }) });
        } catch (e) {
          throw new Error(`Couldn't start pairing with ${typeof target === 'string' ? target : `a new ${target.by} session`}: ${(e as Error).message}`);
        }
        if (closed.current) {
          void api.endPairing(started.id, name).catch(() => undefined);
          return null;
        }
        current.current = started;
        setSession(started);
        // The agent paired with stays the one offered, whoever starts listening meanwhile; a session of its own stays one.
        if (typeof target === 'string') {
          setPicked(started.agent);
          keepAgent(started.agent);
        }
        return started;
      })();
      starting.current = run;
      const settle = () => {
        if (starting.current === run) starting.current = null;
        setBusy(false);
        // A choice made in the chip while it started is made now: the next request goes there, and the session moves.
        const next = later.current;
        later.current = null;
        if (next !== null && !closed.current) picking.current(next);
      };
      run.then(settle, settle);
      return run;
    },
    [name, block.id, part],
  );

  const names = useMemo(() => agents.map((a) => a.name), [agents]);
  // Who a text can point a request at by an @: the board's agents and the owners of its threads (a session of its own's).
  const known = useMemo(() => [...names, ...(threads ?? []).flatMap((t) => (t.owner ? [t.owner] : []))], [names, threads]);
  const ask = useCallback(
    async (text: string) => {
      // A first request that @-mentions another agent than the chip names goes to that one, as it is: it starts no session.
      const elsewhere = findMentions(text, known).some((m) => !agent || !samePerson(m.name, agent));
      if (!current.current && !starting.current && elsewhere) return text;
      const target = targetOf(choice);
      const open = readOnly || options.asks === false ? null : (current.current ?? (await (starting.current ?? (target ? start(target) : null))));
      const to = open?.agent ?? agent;
      return to ? addressTo(text, to, names) : text;
    },
    [readOnly, options.asks, targetOf, choice, start, agent, names, known],
  );

  const pick = useCallback(
    (next: string) => {
      if (readOnly) return;
      if (starting.current) {
        later.current = next; // made as the session starting lands
        return;
      }
      // Their own session's agent, picked by name, is that session again.
      const asked = before && samePerson(next, before.owner!) ? NEW_SESSION : next;
      setPicked(asked);
      if (asked !== NEW_SESSION) keepAgent(asked);
      setNote(null);
      // None open: the next request goes to it. One open moves to it, unless it is the one open.
      const was = current.current;
      const target = targetOf(asked);
      if (!was || !target || (typeof target === 'string' ? samePerson(was.agent, target) : Boolean(was.launch))) return;
      start(target, () => leave((summary) => summary ?? null)).catch((e: Error) => setNote(e.message));
    },
    [readOnly, before, targetOf, start, leave],
  );
  const picking = useRef(pick);
  picking.current = pick;

  // Joining as the view opens: the session asked for, else the person's own on this page while it is at work; never
  // on a piece whose parts take no requests.
  const joined = useRef(false);
  useEffect(() => {
    if (joined.current || readOnly || options.asks === false) return;
    joined.current = true;
    const join = options.join ?? (own && before?.status === 'working');
    if (!join) return;
    const asked = typeof join === 'string' ? (before && samePerson(join, before.owner!) ? NEW_SESSION : join) : null;
    if (asked) setPicked(asked);
    const target = targetOf(asked ?? choice);
    if (target) start(target).catch((e: Error) => setNote(e.message));
  }, []); // as it opens, once

  // While a session is open: the page says it is there, and whether the person
  // did anything since; a session the server ended (idle, or from another tab)
  // goes, the view reading on, and the next request starts one again.
  useEffect(() => {
    if (!session) return;
    const touch = () => (touched.current = true);
    document.addEventListener('pointerdown', touch, true);
    document.addEventListener('keydown', touch, true);
    const timer = setInterval(() => {
      const active = touched.current;
      touched.current = false;
      api.pairingBeat(session.id, name, active).catch((e: RequestError) => {
        // Ended on the server; a beat lost on the way is only that, and the next one says so again.
        if (e.status !== 404 || current.current?.id !== session.id) return;
        current.current = null;
        setSession(null);
        setNote(`Pairing with ${session.agent} ended: nothing was asked for a while, or it moved to another tab.`);
      });
    }, PAIRING_BEAT_MS);
    // The page going away ends it, as it goes.
    const away = () => current.current && api.leavePairing(current.current.id, name);
    window.addEventListener('pagehide', away);
    return () => {
      clearInterval(timer);
      document.removeEventListener('pointerdown', touch, true);
      document.removeEventListener('keydown', touch, true);
      window.removeEventListener('pagehide', away);
    };
  }, [session, name]);

  // Closing the view ends the session.
  useEffect(() => {
    closed.current = false;
    return () => {
      closed.current = true;
      if (current.current) api.leavePairing(current.current.id, name);
      current.current = null;
    };
  }, [name]);

  const pins = canvas.pins.get(block.id);
  const requests = useMemo(() => (session ? pairingRequests(pins ?? [], ownedBy({ owner }), session) : []), [session, pins, owner]);
  const address = useCallback((text: string) => (agent ? addressTo(text, agent, names) : text), [agent, names]);
  const replyTo = useCallback(
    (pin: Pin) => {
      const known = (n: string) => names.some((a) => samePerson(a, n)) || Boolean(threads?.some((t) => t.owner && samePerson(t.owner, n)));
      const to = askedOn(pinComments(pin, ownedBy({ owner })), known);
      return (text: string) => (to ? addressTo(text, to, names) : text);
    },
    [names, threads, owner],
  );

  // While a session is open, the chat bar floating over the view goes to its agent, not the coordinator (viewAim.ts):
  // one of the board's by name; a session of its own in its thread, found by its agent as the server finds it
  // (server/pairing.ts). Before the person's first request starts one, the bar goes where it goes over the page.
  const paired = session?.agent ?? null;
  const ownThread = own && paired && place ? pairingThreadOf(board, place.pageId, name, { owner: paired })?.id : undefined;
  const aimed = !paired ? null : own ? (ownThread ? paired : null) : paired;
  useEffect(() => {
    if (!aimed) return;
    pairFullView(block.id, { agent: aimed, ...(ownThread && { thread: ownThread }) });
    return () => pairFullView(block.id, null);
  }, [block.id, aimed, ownThread]);

  return {
    part,
    agent,
    who,
    fresh,
    own,
    ownState,
    agents,
    session,
    requests,
    note,
    readOnly,
    busy,
    pick,
    ask,
    address,
    replyTo,
    dismissNote: () => setNote(null),
  };
}
