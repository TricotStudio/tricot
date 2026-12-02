import { useEffect, useState } from 'react';
import type { Canvas, Pin } from '../../core/types';

// Showing a block or a pin from elsewhere: a search result (board/search.tsx)
// or the work a thread made (threadWork.tsx) shows a block, selected; a change
// the Feed or the inbox leads to (inbox/place.ts) shows its block without
// selecting it (`select: false`), so the chat bar stays about what it was; a pin's address
// (an item of what needs the viewer, a notification: see
// board/BoardView.tsx) opens a pin, and a pairing on Home
// (threads/relays.ts) opens its pin in its block's full view, joined to its
// session with its agent (`pair`). Either opens the canvas, which may not be
// on screen yet, so what to show waits here until a canvas that has it is
// drawn. Asked again, it is shown again.
const FOCUS_BLOCK = 'tricot:focus-block';
let asked: { kind: 'block' | 'pin'; id: string; at: number; pair?: string; select?: false } | null = null;

function ask(kind: 'block' | 'pin', id: string, options: { pair?: string; select?: boolean } = {}): void {
  asked = { kind, id, at: Date.now(), ...(options.pair && { pair: options.pair }), ...(options.select === false && { select: false as const }) };
  window.dispatchEvent(new Event(FOCUS_BLOCK));
}

export const focusBlock = (blockId: string, options: { select?: boolean } = {}): void => ask('block', blockId, options);
export const openPin = (pinId: string, options: { pair?: string } = {}): void => ask('pin', pinId, options);

// The agent whose session a pin asked for on a block wants joined, for a view that pairs on that block itself before
// the pin is shown in it (the Files view's file, pairing/linesAsk.tsx).
export function askedPair(canvas: Canvas, blockId: string): string | undefined {
  const wanted = asked;
  if (!wanted?.pair || wanted.kind !== 'pin' || Date.now() - wanted.at > 10_000) return undefined;
  return canvas.pins.some((p) => p.id === wanted.id && p.blockId === blockId) ? wanted.pair : undefined;
}

// For a canvas: shows the block or opens the pin asked for once it is drawn
// here. `showBlock` brings a block into view, marks it and selects it unless
// `select` is false, `showPin` opens a pin (in its block's full view, joined to
// the session of `pair`, when given); each says when it can't yet.
export function useFocusBlock(canvas: Canvas, showBlock: (blockId: string, select: boolean) => boolean, showPin: (pin: Pin, pair?: string) => boolean): void {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const listener = () => setTick((t) => t + 1);
    window.addEventListener(FOCUS_BLOCK, listener);
    return () => window.removeEventListener(FOCUS_BLOCK, listener);
  }, []);
  useEffect(() => {
    if (asked && Date.now() - asked.at > 10_000) asked = null; // its canvas never came
    const wanted = asked;
    if (!wanted) return;
    const here = wanted.kind === 'block' ? canvas.blocks.some((b) => b.id === wanted.id) : canvas.pins.some((p) => p.id === wanted.id);
    if (!here) return;
    const show = () => {
      if (wanted.kind === 'block') return showBlock(wanted.id, wanted.select !== false);
      const pin = canvas.pins.find((p) => p.id === wanted.id);
      return !pin || showPin(pin, wanted.pair);
    };
    let timer: ReturnType<typeof setTimeout>;
    // After the canvas's own first fit, so it doesn't undo this one.
    const attempt = (tries: number) => {
      timer = setTimeout(() => {
        if (asked !== wanted) return;
        if (show() || tries === 0) asked = null;
        else attempt(tries - 1);
      }, 100);
    };
    attempt(30);
    return () => clearTimeout(timer);
  }, [tick, canvas, showBlock, showPin]);
}
