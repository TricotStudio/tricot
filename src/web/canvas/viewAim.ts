import { useSyncExternalStore } from 'react';
import type { IconName } from '../shared/components';

// A block's full view aims the chat bar, which floats over it while it is
// open, at the block it shows, on a Sketchbook page, as blocks selected there
// do (pageSelection.tsx): what is typed there starts a thread about that
// block. A thread holds blocks only as a selection on a page (Thread.blockIds,
// core/threadSelection.ts: the server refuses them without one, agents read
// them as the page's, and what they make is grouped beside them there), so
// over a full view on the board context the bar starts its thread as it does
// over that canvas, the block not with it; a card's canvas, on its own page,
// has no floating bar. While a pairing session is open in the view
// (pairing/session.ts: the person's first request there starts it), on any
// canvas, the bar's words go to its agent rather than the coordinator: one of
// the board's, addressed to it by name, or a session of its own, in its
// thread. Until then, the bar goes where it goes over the page.
//
// The canvas says which block its full view shows (CanvasView), the pairing
// in it whom it pairs with; the chat bar (threads/threads.tsx) reads both, and
// so does Home's bar over a view opened from a message (canvas/fullView.tsx,
// threads/homeAim.ts), where the page the block is on is `pageId`.
// The Files view says the same of its file, its code block on the Files
// canvas, while a session is open there (pairing/linesAsk.tsx): over Files
// the bar then goes to that session's agent, as over a full view.

export interface PairedAim {
  agent: string; // the agent paired with
  thread?: string; // a session of its own's thread, which the bar answers in
}

export interface FullViewAim {
  blockId: string;
  name: string; // the block as people read it, for the bar's chip
  icon?: IconName; // its kind's mark
  noun?: 'file'; // what the bar calls it, when not "block": a file asked about in Files (pairing/linesAsk.tsx)
  pageId?: string; // the Sketchbook page it is on, when the view is not over that page's canvas (fullView.tsx: opened from a message), so a bar elsewhere (Home's) can start its thread about the block there
  paired?: PairedAim; // while a pairing session is open in it
}

type Shown = Omit<FullViewAim, 'paired'>;

let shown: Shown | null = null;
let pairing: { blockId: string; aim: PairedAim } | null = null;
let current: FullViewAim | null = null;
const listeners = new Set<() => void>();

function changed(): void {
  const paired = shown && pairing?.blockId === shown.blockId ? pairing.aim : undefined;
  current = shown && { ...shown, ...(paired && { paired }) };
  for (const listener of listeners) listener();
}

// The block a full view shows, and none once that view closes.
export function showFullView(next: Shown): void {
  if (shown?.blockId === next.blockId && shown.name === next.name && shown.icon === next.icon && shown.noun === next.noun && shown.pageId === next.pageId) return;
  shown = next;
  changed();
}
export function hideFullView(blockId: string): void {
  if (shown?.blockId !== blockId) return; // another view's, by now
  shown = null;
  changed();
}

// Whom the full view of this block pairs with, or none once it stops.
export function pairFullView(blockId: string, aim: PairedAim | null): void {
  if (!aim && pairing?.blockId !== blockId) return; // another view's, by now
  if (aim && pairing?.blockId === blockId && pairing.aim.agent === aim.agent && pairing.aim.thread === aim.thread) return;
  pairing = aim && { blockId, aim };
  changed();
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

// The full view open, if any, and whom it pairs with.
export function useFullViewAim(): FullViewAim | null {
  return useSyncExternalStore(subscribe, () => current);
}
