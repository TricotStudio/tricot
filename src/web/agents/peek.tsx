import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { planProgress, type AgentWork } from '../../core/agentWork';
import { samePerson, shortDuration } from '../../core/format';
import { phaseOf } from '../../core/stepPhase';
import type { AgentStep } from '../shared/api';
import { ActorBadge, Icon, timeAgo } from '../shared/components';
import { useDismiss } from '../shared/hooks';
import { StepText, stepWords, useSteps, useWork } from './steps';
import './peek.css';

// The peek (core/agentWork.ts): what an agent is working on, past the one line that says "working". Its plan as it
// last wrote its to-do list, with how far along it is; what it and its helpers are doing now, a line each, or its
// last steps when none is live; and the files it changed this turn.
//
// It shows right away in the header's live card, under each agent (AgentWorkNow, liveIndicator.tsx), and under the
// thread open in a board's Home (AgentWorkOn), and opens over
// what was clicked where an agent's work is one line (Peek: the pill of a thread an agent owns, the line under a
// message to an agent), closing on a click away or Escape. It changes nothing. With nothing heard yet it says so,
// and why: an agent's steps come from Tricot's hooks in its harness. The live card says only what is happening now:
// work while it goes on, the item of its plan being done and those next, and no trail of its last steps.

const SHOWN_PLAN = 8;
const SHOWN_PLAN_COMPACT = 5;
const SHOWN_FILES = 3;
const WIDTH = 380;
const GAP = 8; // between it and what opened it

// Its own lines' chip: its agent's name, without the work an orchestrator is named after ("Claude · Sign-in flow").
const ownName = (agent: string): string => agent.split(' · ')[0];

// A helper's kind as its harness names it ("general-purpose", "Explore"), in words: "General purpose".
const roleWords = (role: string): string => {
  const words = role.replace(/[-_]+/g, ' ').trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
};

const helpersWords = (n: number): string => `${n} helper${n === 1 ? '' : 's'}`;

// This agent's work on the board: on `thread`, the work there, the one with a plan first; else its latest. Never
// another thread's for one asked about: an agent's sessions and subagents each have work of their own.
export function useAgentWork(agent: string, thread?: string): AgentWork | undefined {
  const mine = useWork().filter((work) => samePerson(work.agent, agent));
  if (!thread) return mine[0];
  const there = mine.filter((work) => work.thread === thread);
  return there.find((work) => work.plan) ?? there[0];
}

// How long it has been at it: "12 min", "2 h".
function since(iso: string, now: number): string {
  return shortDuration(Math.max(0, now - Date.parse(iso)));
}

// What the peek reads of an agent now, redrawn every few seconds as its steps age.
function useWorkNow(agent: string, thread?: string) {
  const work = useAgentWork(agent, thread);
  const steps = useSteps();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 5_000);
    return () => clearInterval(timer);
  }, []);
  // Its lines now, and its helpers', live first: what it is doing; on `thread`, there alone.
  const live = steps
    .filter((step) => samePerson(step.agent, agent) && !step.done && phaseOf(step, now) && (thread === undefined || step.thread === thread))
    .sort((a, b) => Number(phaseOf(b, now) === 'live') - Number(phaseOf(a, now) === 'live') || Date.parse(b.at) - Date.parse(a.at));
  return { work, live, now, busy: live.some((step) => phaseOf(step, now) === 'live') };
}

// Whether a place an agent works in is at work now: a step of it still shows, or its plan has an item not done yet.
const goingOn = (work: AgentWork | undefined, live: readonly AgentStep[]): boolean => live.length > 0 || Boolean(work?.plan?.some((item) => item.status !== 'done'));

// Its plan, what it is doing, and the files it changed: the peek's body, wherever it shows. `current`, for the live
// card, keeps to what is going on now: a plan with items left lists the one being done and those next and counts the
// done ones in a line, a plan all done is left out, and what it is doing shows only while a step of it still shows,
// with no trail of its last steps.
function WorkSections(props: { agent: string; work: AgentWork | undefined; live: AgentStep[]; now: number; compact?: boolean; current?: boolean }) {
  const { agent, work, live, now, compact = false, current = false } = props;
  const shown = compact ? SHOWN_PLAN_COMPACT : SHOWN_PLAN;
  const lately = live.length || current ? [] : [...(work?.trail ?? [])].reverse().slice(0, compact ? 2 : 3);
  const progress = planProgress(work?.plan);
  const plan = work?.plan ?? [];
  // The items listed: for the current work, those left alone; else the whole plan.
  const listed = current ? plan.filter((item) => item.status !== 'done') : plan;
  // The window on them: the item being done, those around it first.
  const from = current ? 0 : Math.max(0, Math.min(plan.findIndex((item) => item.status === 'now') - 2, plan.length - shown));
  const files = work?.files ?? [];
  return (
    <>
      {progress && listed.length > 0 && (
        <section className="peek-sec" aria-label="Its plan">
          <div className="peek-sec-head">
            <span>Its plan</span>
            <span className="peek-count">
              {progress.done} of {progress.total}
            </span>
          </div>
          <div className="peek-bar" aria-hidden>
            <i style={{ width: `${(progress.done / progress.total) * 100}%` }} />
          </div>
          <ul className="peek-plan">
            {current && progress.done > 0 && <li className="peek-more">{progress.done} done</li>}
            {from > 0 && <li className="peek-more">{from} done before</li>}
            {listed.slice(from, from + shown).map((item, at) => (
              <li key={`${from + at}:${item.text}`} className={`is-${item.status}`}>
                <span className="peek-box" aria-label={item.status === 'done' ? 'Done' : item.status === 'now' ? 'Doing now' : 'Next'} />
                <span className="peek-item">{item.text}</span>
              </li>
            ))}
            {from + shown < listed.length && <li className="peek-more">{listed.length - from - shown} more</li>}
          </ul>
        </section>
      )}
      {(live.length > 0 || !current) && (
        <section className="peek-sec" aria-label={live.length ? 'Right now' : 'Lately'}>
          <div className="peek-sec-head">
            <span>{live.length ? 'Right now' : 'Lately'}</span>
            {live.some((step) => step.role) && <span className="peek-count">{helpersWords(new Set(live.filter((step) => step.role).map((step) => step.role)).size)}</span>}
          </div>
          <div className="peek-rows">
            {live.map((step) => (
              <StepRow key={`${step.role ?? ''}:${step.at}:${step.text}`} step={step} live={phaseOf(step, now) === 'live'} agent={agent} />
            ))}
            {lately.map((step) => (
              <div key={`${step.at}:${step.text}`} className="peek-row">
                <span className="peek-dot" aria-hidden />
                <span className={`peek-role${step.role ? '' : ' is-own'}`}>{step.role ? roleWords(step.role) : ownName(agent)}</span>
                <StepText text={step.ms !== undefined ? `${step.text} (${shortDuration(step.ms)})` : step.text} className="peek-what" />
                <span className="peek-when">{timeAgo(step.at)}</span>
              </div>
            ))}
            {!live.length && !lately.length && <p className="peek-faint">Nothing yet.</p>}
          </div>
        </section>
      )}
      {files.length > 0 && (
        <p className="peek-files" title={files.join('\n')}>
          Changed {files.length} file{files.length === 1 ? '' : 's'}: {files.slice(-SHOWN_FILES).reverse().join(', ')}
          {files.length > SHOWN_FILES ? `, +${files.length - SHOWN_FILES}` : ''}
        </p>
      )}
    </>
  );
}

// The peek's body under an agent in the live card, right away, for the work it is doing now: nothing when the board
// has heard none of its work, or when all it heard is finished (no step of it still shows, and its plan, if it wrote
// one, is done). Where it works in more than one place at once (two sessions of one name, or subagents each on a
// thread of their own, core/roles.ts), each place at work now is its own, under the thread it is in (`titleOf`), the
// latest first.
const SHOWN_PLACES = 3;
export function AgentWorkNow({ agent, titleOf }: { agent: string; titleOf?: (thread: string) => string | undefined }) {
  const { work, live, now } = useWorkNow(agent);
  const all = useWork().filter((w) => samePerson(w.agent, agent));
  if (all.length < 2) {
    if (!goingOn(work, live)) return null;
    return (
      <div className="peek-inline" aria-label={`What ${agent} is working on`}>
        <WorkSections agent={agent} work={work} live={live} now={now} compact current />
      </div>
    );
  }
  const places = all
    .map((place) => ({ place, live: live.filter((step) => (place.thread ? step.thread === place.thread : !step.thread)) }))
    .filter((at) => goingOn(at.place, at.live));
  if (!places.length) return null;
  return (
    <div className="peek-inline" aria-label={`What ${agent} is working on`}>
      {places.slice(0, SHOWN_PLACES).map(({ place, live: there }, at) => {
        const title = place.thread && titleOf?.(place.thread);
        return (
          <div key={`${place.thread ?? ''}:${place.since}:${at}`} className="peek-place">
            <p className="peek-place-head">{title ? `In “${title}”` : 'Elsewhere'}</p>
            <WorkSections agent={agent} work={place} live={there} now={now} compact current />
          </div>
        );
      })}
      {places.length > SHOWN_PLACES && <p className="peek-more">{places.length - SHOWN_PLACES} more places</p>}
    </div>
  );
}

// What an agent is doing on one thread, right away, in the live card's tighter sections, though with its whole plan
// and its last steps when none is live: under the row of the thread open in a board's Home (threads/timelineWork.tsx).
// Nothing when the board has heard none of its work there.
export function AgentWorkOn({ agent, thread }: { agent: string; thread: string }) {
  const { work, live, now } = useWorkNow(agent, thread);
  if (!work && !live.length) return null;
  return (
    <div className="peek-inline" aria-label={`What ${agent} is doing on it`}>
      <WorkSections agent={agent} work={work} live={live} now={now} compact />
    </div>
  );
}

export function Peek(props: { agent: string; title?: string; thread?: string; anchor: RefObject<HTMLElement | null>; onClose: () => void; onOpenThread?: () => void }) {
  const { agent, title, thread, anchor, onClose, onOpenThread } = props;
  const { work, live, now, busy } = useWorkNow(agent, thread);
  const root = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<{ left: number; top?: number; bottom?: number; maxHeight: number } | null>(null);
  // Over what opened it, or under it where there is more room there, its left edge on the opener's, and all of it on
  // the screen: as tall as it needs, at most the room on its side.
  useLayoutEffect(() => {
    const box = anchor.current?.getBoundingClientRect();
    if (!box) return;
    const left = Math.max(8, Math.min(box.left, window.innerWidth - WIDTH - 8));
    const above = box.top - GAP - 8;
    const below = window.innerHeight - box.bottom - GAP - 8;
    const needs = root.current?.scrollHeight ?? 0;
    setPlace(
      needs <= above || above >= below
        ? { left, bottom: window.innerHeight - box.top + GAP, maxHeight: above }
        : { left, top: box.bottom + GAP, maxHeight: below },
    );
  }, [anchor]);
  const dismiss = useCallback(() => onClose(), [onClose]);
  useDismiss(true, dismiss, root, anchor);
  const nothing = !work && !live.length;

  return createPortal(
    <div
      ref={root}
      className="peek"
      role="dialog"
      aria-label={`What ${agent} is working on`}
      style={{ left: place?.left ?? -9999, top: place?.top, bottom: place?.bottom, maxHeight: place?.maxHeight, width: WIDTH, visibility: place ? undefined : 'hidden' }}
      onPointerDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return;
        e.stopPropagation();
        onClose();
      }}
    >
      <header className="peek-head">
        {title && <h3 className="peek-title">{title}</h3>}
        <div className="peek-who">
          <ActorBadge actor={{ kind: 'agent', name: agent }} showName={false} />
          <span className="peek-name">{agent}</span>
          {work && <span className="peek-faint">· {since(work.since, now)}</span>}
          <span className={`peek-state${busy ? ' is-busy' : ''}`}>
            <span className="peek-dot" aria-hidden />
            {busy ? 'at work' : work && !live.length ? `last step ${timeAgo(work.at)}` : 'quiet'}
          </span>
        </div>
      </header>

      {nothing ? (
        <p className="peek-none">
          No steps from {agent} on this board yet. They come from Tricot's live steps in its harness: with them on, its plan and what it is doing show here.
        </p>
      ) : (
        <WorkSections agent={agent} work={work} live={live} now={now} />
      )}

      {onOpenThread && (
        <footer className="peek-foot">
          <button type="button" className="btn btn-small btn-primary" onClick={onOpenThread}>
            Open thread <Icon name="arrow-right" />
          </button>
        </footer>
      )}
    </div>,
    document.body,
  );
}

function StepRow({ step, live, agent }: { step: AgentStep; live: boolean; agent: string }) {
  return (
    <div className="peek-row">
      <span className={`peek-dot${live ? ' is-live' : ''}`} aria-hidden />
      <span className={`peek-role${step.role ? '' : ' is-own'}`}>{step.role ? roleWords(step.role) : ownName(agent)}</span>
      <StepText text={stepWords(step)} className="peek-what" />
      <span className="peek-when">{timeAgo(step.at)}</span>
    </div>
  );
}
