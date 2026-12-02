// Where an event leads, the one rule for everything that shows one: the
// views of what is new and a board's notifications (the page opens it), so a click on any of them lands on the same place. The task it
// is about, else its decision, else its thread, on the tab it belongs to (a
// quick question, in the board's conversation on its Home), else
// the pin on the Board Context or a Sketchbook page it is about (a comment
// on a part of it: its thread opens, or a website's full view at the
// element), else the Sketchbook page it changed (or a request was asked on),
// else the Board Context for another change there (a request an agent
// finished, a pin removed since). A card or thread deleted since leads nowhere. Which card an event leads to when it
// names several is the kinds' rank (cards.ts `BoardCardKind.rank`): a task's event leads to the task, not its decision.

import { cardOf, eventCardsLeading } from './cards';
import type { CanvasBatch } from './canvasBatches';
import type { BoardViewName } from './pages';
import { threadPin, type CardKindName } from './pins';
import { pageWith } from './scratchPad';
import { inConversation, threadOpensOn, type ThreadPage } from './threadList';
import { isThreadEvent } from './threads';
import type { Board, BoardEvent, Canvas, Thread } from './types';

// Where a row or an event opens: the card, the pin on the board context its thread is on (a website's element opens in
// the site's full view), or a view of its board for a folded row or the rest of the board context.
export type NeedTarget =
  | { [K in CardKindName]: { kind: K; id: string; at?: string } }[CardKindName] // at a comment of its discussion
  // the tab it opens on (`view`), a pairing session's page, which a page that knows it opens instead (`page`,
  // threadList.ts threadOpensOn), at a message of it (`at`)
  | { kind: 'thread'; id: string; view: BoardViewName; page?: ThreadPage; at?: string }
  | { kind: 'conversation'; at?: string } // the board's conversation on its Home, at a message of it (threadList.ts inConversation)
  | { kind: 'pin'; id: string } // on the board context or a Sketchbook page
  // A Sketchbook page, or a view of the board (`canvas`: the board context), and the block on it the event is about, if
  // it is about one, which the page brings into view and marks.
  | { kind: 'page'; id: string; block?: string }
  | { kind: 'board'; view?: BoardViewName; block?: string };

export function eventPlace(board: Board, event: BoardEvent): NeedTarget | undefined {
  const named = eventCardsLeading(event);
  const card = named.find(({ kind, id }) => cardOf(board, kind, id));
  // The card's kind names the target, as the page's places know them (`decision`, `task`), at the comment it is about.
  if (card) return { ...card, ...(event.commentId && { at: event.commentId }) } as NeedTarget;
  if (named.length) return undefined;
  if (isThreadEvent(event)) {
    const thread = board.threads?.find((t) => t.id === event.itemId);
    return thread && threadPlace(board, thread, event.commentId);
  }
  if (threadPin(board, event.itemId)) return { kind: 'pin', id: event.itemId! };
  const asked = board.requests?.find((r) => r.id === event.itemId)?.pageId;
  const page = event.itemId ? pageWith(board, asked ?? event.itemId) : undefined;
  if (page) return { kind: 'page', id: page.id, ...blockOn(page.canvas, event.itemId) };
  if (event.itemId) return { kind: 'board', view: 'canvas', ...blockOn(board.canvas, event.itemId) };
  return undefined;
}

// The block an event is about, when it is one on this canvas (a change to it): `{ block }`, else nothing.
function blockOn(canvas: Canvas, itemId: string | undefined): { block?: string } {
  return itemId && canvas.blocks.some((b) => b.id === itemId) ? { block: itemId } : {};
}

// Where a thread opens: a quick question in the board's conversation, other work in its thread, each at a message of it.
function threadPlace(board: Board, thread: Thread, at?: string): NeedTarget {
  if (inConversation(thread)) return { kind: 'conversation', ...(at && { at }) };
  return { kind: 'thread', id: thread.id, ...threadOpensOn(board, thread), ...(at && { at }) };
}

// Where a piece of work on the canvases leads (canvasBatches.ts): the thread it was made for, the card whose canvas it
// is on, the Sketchbook page or the board context, at the block its latest change (`latest`) is about while it is there.
// A card or thread deleted since, or a block gone, leads nowhere.
export function batchPlace(board: Board, batch: CanvasBatch, latest?: BoardEvent): NeedTarget | undefined {
  const thread = batch.thread && board.threads?.find((t) => t.id === batch.thread!.id);
  if (thread) return threadPlace(board, thread);
  if (batch.card) return cardOf(board, batch.card.kind, batch.card.id) ? (batch.card as NeedTarget) : undefined;
  const page = batch.page && board.pages?.find((p) => p.id === batch.page!.id);
  if (batch.page) return page ? { kind: 'page', id: page.id, ...blockOn(page.canvas, latest?.itemId) } : undefined;
  return batch.context ? { kind: 'board', view: 'canvas', ...blockOn(board.canvas, latest?.itemId) } : undefined;
}
