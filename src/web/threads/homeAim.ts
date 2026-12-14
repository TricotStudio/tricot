import { useMemo } from 'react';
import { addressTo } from '../../core/pairing';
import { shownTitle } from '../../core/threads';
import type { Board, ScratchPage, Thread } from '../../core/types';
import { agentsOf, onBoardNow, whoAnswers, type AgentHereNow } from '../../core/whoAnswers';
import { useFullViewAim, type FullViewAim } from '../canvas';
import { pageBar, pairedBar } from './chatDoor';

// Home's bar while a block's full view is open over its tab (canvas/fullView.tsx): as the chat bar floating over a full
// view on a page is (threads.tsx), it is aimed at the block that view shows (canvas/viewAim.ts). While a pairing session
// is open in the view, what is said goes to its agent: in the thread of a session of its own, or addressed to one of
// the board's agents in a thread about the block; until then, a thread about the block starts, with the agent the page
// is for if it is on the board, else the one the bar asks. What is sent goes through the dock's own code (send.ts).

export interface ViewAim {
  view: FullViewAim;
  reply?: Thread; // a session of its own's thread, where the words go
  to?: string; // the agent paired with: the bar reaches it alone
  words: { placeholder: string; label: string };
  chip: { label: string; title: string };
  sendLabel: string;
  // What starts a thread about the block, over its page, and who it goes to.
  about?: { page: ScratchPage; blockIds: string[]; to?: string };
  said(text: string): string; // the words as they are sent: addressed to the agent paired with, one of the board's
}

export function useViewAim(board: Board, present: readonly AgentHereNow[], coordinator: string | undefined): ViewAim | undefined {
  const view = useFullViewAim();
  const { paired } = view ?? {};
  const reply = paired?.thread ? board.threads?.find((t) => t.id === paired.thread) : undefined;
  const to = paired && (reply || !paired.thread) ? paired.agent : undefined; // a session whose thread isn't here yet is not paired with
  const page = view?.pageId ? board.pages?.find((p) => p.id === view.pageId) : undefined;
  return useMemo(() => {
    if (!view) return undefined;
    const agents = agentsOf(board, present);
    const named = page?.agent?.name;
    const answerer = whoAnswers({ agents, named: named ? [named] : [], coordinator });
    const words = to ? pairedBar(to, view.name, reply && shownTitle(reply), view.noun) : page ? pageBar(page, 1, answerer, coordinator) : { placeholder: 'What do you want to work through?', label: 'Ask in the board’s conversation' };
    const chip = { label: view.noun === 'file' ? 'This file' : 'This block', title: to ? pairedBar(to, view.name, reply && shownTitle(reply), view.noun).chip : `What the thread you start is about:\n${view.name}` };
    return {
      view,
      reply,
      to,
      words,
      chip,
      sendLabel: reply ? 'Send' : `Start a thread about this ${view.noun ?? 'block'}`,
      about: page ? { page, blockIds: [view.blockId], to: onBoardNow(named, present.map((a) => a.name)) } : undefined,
      said: (text) => (to ? addressTo(text, to, agents.map((a) => a.name)) : text),
    };
  }, [view, reply, to, page, board, present, coordinator]);
}
