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
//
// A view that shows a page's pieces one at a time outside its canvas (`on`:
// the Files view, one file after another) holds one session for all of them
// while it is open: the piece shown changes under it, and the session goes
// with each request to the block it is pinned on (`ask`'s `on`), the server's
// view of it moved there (a new one on that block, then the one before
// ended: a session of its own counts its views on the page, so its pairing
// never stops meanwhile). What it asked is read from every block of the page.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { samePerson } from '../../../core/format';
import { ownName } from '../../../core/homeConversation';
import { pairedPlace } from '../../../core/homePairing';
import { findMentions } from '../../../core/mentions';
import { addressTo, PAIRING_BEAT_MS, pairingRequests, pairingSummary, type PairingRequest, type PairingSession } from '../../../core/pairing';
import { pinComments } from '../../../core/pins';
import { pairingThreadOf } from '../../../core/roles';
import type { Block, Comment, Pin } from '../../../core/types';
import { agentsOf, whoAnswers } from '../../../core/whoAnswers';
import { api, type RequestError } from '../../shared/api';
import { useAgents } from '../../agents';
import { ownedBy, useCanvas } from '../context';
import { pairFullView, type PairedAim } from '../viewAim';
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
  // addressed to its agent. When the session can't start, the request goes all the same, addressed to the agent the
  // chip names (else as it is), and the view's note says why. `on`: the block it is pinned on, for a piece shown
  // outside its canvas, where the session moves first when it pairs on another of the page's.
  ask(text: string, on?: string): Promise<string>;
  // A text addressed to the agent the chip names (an @ in it still wins).
  address(text: string): string;
  // A reply on a pin's thread, addressed to the agent its request went to, whoever the chip names now.
  replyTo(pin: Pin): (text: string) => string;
  // Whom the chat bar floating over the view goes to while a session is open (viewAim.ts): a piece shown outside its
  // canvas aims the bar itself, at whichever piece it shows; a full view's is aimed here.
  aim: PairedAim | null;
  dismissNote(): void;
}

// Where a piece shown outside its canvas is: the page its block is on, or goes on once made (null while that page
// isn't made either, where no session has paired yet), what makes its block, or finds it, for its id, and the block of
// the page a session pairs on while the piece shown has none (`rest`: the Files view's file last asked about), which
// joining as the view opens takes, and what the line a session leaves as it ends says it paired on (`piece`: "files"),
// as it counts what it asked on every block of the page, where the server's counts the block it was on last.
export interface Outside {
  pageId: string | null;
  made(): Promise<string>;
  rest?: string;
  piece?: string;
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

// What the view says of a request sent without the session it was to start, or move with it: why, and that it went.
function sentAnyway(why: string): string {
  return `${why.trim().replace(/([^.!?])$/, '$1.')} Your request is sent all the same.`;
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
// `on`: a piece shown outside its canvas (the Files view's file, its code block on the Files canvas, linesAsk.tsx),
// whose block is made only as it is first asked about, so `block` is none until then, and changes as the view shows
// another of the page's; joining as it opens waits for a block (the one shown, else `rest`), and is tried again for
// each block shown while no session is open.
export function usePairing(
  block: Pick<Block, 'id' | 'author'> | undefined,
  name: string,
  part: string,
  options: { readOnly?: boolean; join?: boolean | string; own?: false; asks?: false; on?: Outside } = {},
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
  const blockId = block?.id;
  // A card that is not a task names nobody: it has no assignee and no claim.
  const named = useMemo(() => (block ? pieceAgents(block, { task: owner?.card as CardAgent | undefined, threads }) : []), [block, owner, threads]);
  // A session of its own: theirs on this page again, else a new one a terminal holding a coordinator here starts. Not
  // on a card's canvas, whose comments are its card's.
  // One serves the whole page the block is on (a Sketchbook page, Files, or the board context).
  const outside = options.on;
  const apart = Boolean(outside);
  const make = useRef(outside?.made);
  make.current = outside?.made;
  const rest = useRef(outside?.rest);
  rest.current = outside?.rest;
  const piece = useRef(outside?.piece);
  piece.current = outside?.piece;
  const askedSoFar = useRef<PairingRequest[]>([]); // what the session open asked, for the line it leaves (set below)
  const place = owner || options.own === false ? undefined : outside ? { pageId: outside.pageId ?? undefined } : blockId ? pairedPlace(board, blockId) : undefined;
  const unmade = outside?.pageId === null; // its page isn't made yet: no session has paired there
  const offers = Boolean(place);
  const starter = offers ? agents.find((a) => a.starts && a.state !== 'unseen' && a.state !== 'away') : undefined;
  // Theirs on this page of the kind a terminal starts now (another kind's is another session), else their latest.
  const before = place && !unmade ? pairingThreadOf(board, place.pageId, name, starter?.starts ? { kind: starter.starts } : {}) : undefined;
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
      const asked = askedSoFar.current; // before the view reads on without the session
      current.current = null;
      setSession(null);
      try {
        const { summary } = await api.endPairing(ending.id, name);
        const across = piece.current && pairingSummary({ agent: ending.agent, piece: piece.current, startedAt: ending.startedAt, endedAt: Date.now(), requests: asked });
        setNote(said(across || summary));
      } catch {
        setNote(said());
      }
    },
    [name],
  );

  // Starts a session with `target` (after `first`: the one open ending), which a request waits for meanwhile, on `on`,
  // else the block shown. One that lands after the view closed ends at once.
  const start = useCallback(
    (target: string | FreshSession, first?: () => Promise<void>, on?: string) => {
      setBusy(true);
      setNote(null);
      // A piece shown outside its canvas with no block: the one the session open pairs on, else the page's `rest`.
      const known = on ?? blockId ?? current.current?.blockId ?? rest.current;
      const run = (async () => {
        await first?.();
        if (closed.current) return null; // the view closed while the session before ended: none starts
        let started: PairingSession;
        try {
          // A piece shown outside its canvas has its block made now, if it has none yet.
          const at = known ?? (await make.current?.());
          if (!at) throw new Error('it has no block to pair on');
          started = await api.startPairing(name, { blockId: at, part, ...(typeof target === 'string' ? { agent: target } : { launch: target.launch }) });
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
    [name, blockId, part],
  );

  const names = useMemo(() => agents.map((a) => a.name), [agents]);
  // Who a text can point a request at by an @: the board's agents and the owners of its threads (a session of its own's).
  const known = useMemo(() => [...names, ...(threads ?? []).flatMap((t) => (t.owner ? [t.owner] : []))], [names, threads]);
  // A piece shown outside its canvas: the session open moves to the block a request is pinned on, so the server pairs
  // there (what it tells the agent, and a request there reaching the session): a view of it on that block first, with
  // the same agent or session of its own, then the one before ended, quietly. Its requests are still read from when it
  // began.
  const move = useCallback(
    async (was: PairingSession, to: string): Promise<PairingSession | null> => {
      const moved = await api.startPairing(name, { blockId: to, part, ...(was.launch ? { launch: was.launch } : { agent: was.agent }) });
      if (closed.current || current.current?.id !== was.id) {
        void api.endPairing(moved.id, name).catch(() => undefined); // the view closed, or the session changed, meanwhile
        return current.current;
      }
      const kept = { ...moved, startedAt: was.startedAt };
      current.current = kept;
      setSession(kept);
      void api.endPairing(was.id, name).catch(() => undefined);
      return kept;
    },
    [name, part],
  );
  const ask = useCallback(
    async (text: string, on?: string) => {
      // A first request that @-mentions another agent than the chip names goes to that one, as it is: it starts no session.
      const elsewhere = findMentions(text, known).some((m) => !agent || !samePerson(m.name, agent));
      if (!current.current && !starting.current && elsewhere) return text;
      const target = targetOf(choice);
      let open: PairingSession | null = null;
      if (!readOnly && options.asks !== false) {
        // A session that can't start (an agent kind no longer here, the route failing a moment), or move with the
        // request, doesn't hold the request back: it goes as it did before a session started with it, to the agent the
        // chip names or the session open, else as it is, and the view says why.
        try {
          open = current.current ?? (await (starting.current ?? (target ? start(target, undefined, on) : null)));
        } catch (e) {
          setNote(sentAnyway((e as Error).message));
        }
        if (open && on && apart && open.blockId !== on) {
          const was = open;
          open = await move(was, on).catch((e: Error) => {
            setNote(sentAnyway(`Couldn't move pairing with ${was.agent} here: ${e.message}`));
            return current.current;
          });
        }
      }
      const to = open?.agent ?? agent;
      return to ? addressTo(text, to, names) : text;
    },
    [readOnly, options.asks, targetOf, choice, start, move, apart, agent, names, known],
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
  // on a piece whose parts take no requests. A piece shown outside its canvas joins once a block is there (its own,
  // else the page's `rest`), unless its first request started a session meanwhile, and tries again for each block it
  // shows while none is open (a pin's address opening another file, say), and as the session asked for becomes known
  // on a block it tried already (Files asks for a reply's session once the file it opens has its block, which may be
  // `rest`'s, tried as it opened).
  const joinOn = blockId ?? rest.current;
  const wanted = options.join;
  const joined = useRef<{ on?: string; join?: boolean | string }>({});
  useEffect(() => {
    if (readOnly || options.asks === false || !joinOn) return;
    const was = joined.current;
    joined.current = { on: joinOn, join: wanted };
    if (was.on === joinOn && (!wanted || was.join === wanted)) return; // tried here, and no other session asked for since
    if (current.current || starting.current) return;
    const join = wanted ?? (own && before?.status === 'working');
    if (!join) return;
    const asked = typeof join === 'string' ? (before && samePerson(join, before.owner!) ? NEW_SESSION : join) : null;
    if (asked) setPicked(asked);
    const target = targetOf(asked ?? choice);
    if (target) start(target, undefined, joinOn).catch((e: Error) => setNote(e.message));
  }, [joinOn, wanted]); // as it opens, once a block is there (a full view's is there at once, and stays)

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

  // What it asked: on its block, or, shown outside its canvas, on every block of the page, in the order it was asked.
  const pins = blockId ? canvas.pins.get(blockId) : undefined;
  const pagePins = apart ? canvas.pins : undefined;
  const requests = useMemo(() => {
    if (!session) return [];
    if (!pagePins) return pairingRequests(pins ?? [], ownedBy({ owner }), session);
    const all = [...pagePins].flatMap(([on, list]) => pairingRequests(list, ownedBy({ owner }), { ...session, blockId: on }));
    return all.sort((a, b) => Date.parse(a.asked.createdAt) - Date.parse(b.asked.createdAt));
  }, [session, pins, pagePins, owner]);
  askedSoFar.current = requests;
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
  const ownThread = own && paired && place && !unmade ? pairingThreadOf(board, place.pageId, name, { owner: paired })?.id : undefined;
  const aimed = !paired ? null : own ? (ownThread ? paired : null) : paired;
  const aim = useMemo<PairedAim | null>(() => (aimed ? { agent: aimed, ...(ownThread && { thread: ownThread }) } : null), [aimed, ownThread]);
  const pairedOn = apart ? undefined : session?.blockId;
  useEffect(() => {
    if (!aim || !pairedOn) return;
    pairFullView(pairedOn, aim);
    return () => pairFullView(pairedOn, null);
  }, [pairedOn, aim]);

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
    aim,
    dismissNote: () => setNote(null),
  };
}
