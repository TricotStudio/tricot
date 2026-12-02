import type { Thread } from '../../core/types';

// Asks the board's chat dock to open on a thread (threads/threads.tsx listens):
// from the notifications list, the changes feed, a notification, a card made from it, or a group on
// a Sketchbook page that shows what a thread over its blocks made. Here so a
// feature that can't import the threads can still ask. It lands on the message
// `at` (else the newest for the viewer), brought into view and marked (landed.ts).
export const OPEN_THREAD = 'tricot:open-thread';

export interface OpenThreadDetail {
  id: string;
  thread?: Thread;
  at?: string;
}

export function askDockToOpen(threadId: string, thread?: Thread, at?: string): void {
  window.dispatchEvent(new CustomEvent<OpenThreadDetail>(OPEN_THREAD, { detail: { id: threadId, thread, at } }));
}
