import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type MouseEvent } from 'react';
import { blockName } from '../../core/canvas';
import { isFilesPage, pageName } from '../../core/scratchPad';
import type { Block, Board, ScratchPage } from '../../core/types';
import { useReadOnly } from '../shared/hooks';
import { markLanded } from '../shared/landed';
import { linkTo, useAddress } from '../shared/pages';
import { blockIcon, webKindOf } from './blocks/registry';
import type { Overlay } from './blocks/kind';
import { focusBlock, onShowAsked } from './focus';
import { FullViewFromContext, type FullViewFrom } from './fullViewFrom';
import { PageCanvas } from './pageCanvas';
import { hideFullView, showFullView } from './viewAim';
import './fullView.css';

// A block's full view (its kind's overlay: the Read and Pair mode of
// pairing/shell.tsx) opened over something that is not its canvas: a message in
// a conversation that shows the block (threads/threadWork.tsx). The view is
// the one the canvas opens, and works as it does there: its pins, its pairing
// session with an agent (the first request starts it, closing the view ends
// it), the chat bar aimed at the block while it is open (viewAim.ts). Nothing
// is navigated to: the conversation stays where it is under the view, and
// closing it (✕ or Escape) lands back on the message it was opened from, marked
// as a click from elsewhere is (shared/landed.ts); going elsewhere closes it and
// lands on nothing. Its top bar has "Go to page" (fullViewFrom.ts), which closes
// the view and shows the block on its page.
//
// A page of the board lends it the canvas's context (pageCanvas.tsx), as the
// Files view does, so the view draws no canvas. Which block and from where is
// asked by `openFullView`, which says whether the view can open: the block on a
// Sketchbook page or the Files page, of a kind with a full view, and one a
// read-only board lets open. A caller that gets false goes to the page instead.
// The host is drawn by whatever covers the board's tab (board/BoardView.tsx, or
// a view that holds its own conversation: threads/timeline.tsx), at most one at
// a time, and it draws nothing until a view is asked for.

export interface FullViewRequest {
  blockId: string;
  from?: { messageId?: string }; // opened from a message of a conversation: it lands back on it, and has "Go to page"
}

type Opener = (request: FullViewRequest) => boolean;
const hosts: Opener[] = []; // the hosts drawn now, the latest last

// Asks the host drawn to open the full view of a block. False: none can (no host is drawn, the block is not on a page,
// its kind has no full view, or it edits and the board is read-only), so the caller shows the block where it is instead.
export function openFullView(request: FullViewRequest): boolean {
  for (const open of [...hosts].reverse()) if (open(request)) return true;
  return false;
}

// Whether a host shows a view now. A canvas drawn under it (the Sketchbook tab beside the thread dock, a decision's
// canvas) is covered by it, as by a view of its own (CanvasView: `covered`): it takes no key, paste, copy or drop meant for
// the view over it. A count, as a host's view may open before the last one's cleanup has run.
let showing = 0;
const watchers = new Set<() => void>();
const shows = (): (() => void) => {
  showing++;
  for (const watcher of watchers) watcher();
  return () => {
    showing--;
    for (const watcher of watchers) watcher();
  };
};
const watch = (watcher: () => void) => {
  watchers.add(watcher);
  return () => void watchers.delete(watcher);
};
export const useHostedViewOpen = (): boolean => useSyncExternalStore(watch, () => showing > 0);

const overlayOf = (type: string): Overlay | undefined => {
  try {
    return webKindOf(type).overlay;
  } catch {
    return undefined; // a kind this page has not registered
  }
};

const has = (overlay: Overlay, block: Block): boolean => overlay.has?.(block) ?? true;

function onPage(board: Board, blockId: string): { block: Block; page: ScratchPage } | undefined {
  for (const page of board.pages ?? []) {
    const block = page.canvas.blocks.find((b) => b.id === blockId);
    if (block) return { block, page };
  }
  return undefined;
}

// Where the block's page is, as a link: Files has its own view.
const pageLink = (board: Board, page: ScratchPage): string => (isFilesPage(page) ? linkTo.files(board.id) : linkTo.page(board.id, page.id));

// The row of a message, in the conversation drawn now (a message is drawn once: its thread's, in the dock or on Home).
function rowOf(messageId: string): HTMLElement | undefined {
  const rows = document.querySelectorAll<HTMLElement>(`[data-message="${CSS.escape(messageId)}"]`);
  return [...rows].find((row) => row.getClientRects().length > 0);
}

export function FullViewHost({ board, name, newItems, onSeeItem }: { board: Board; name: string; newItems?: ReadonlySet<string>; onSeeItem?: (id: string) => void }) {
  const readOnly = useReadOnly();
  const [request, setRequest] = useState<FullViewRequest | null>(null);
  const [landing, setLanding] = useState<{ messageId: string; n: number } | null>(null);
  const now = useRef({ board, readOnly, request });
  now.current = { board, readOnly, request };
  const lands = useRef(0);

  useEffect(() => {
    const open: Opener = (asked) => {
      const found = onPage(now.current.board, asked.blockId);
      const overlay = found && overlayOf(found.block.type);
      if (!found || !overlay || !has(overlay, found.block) || (now.current.readOnly && overlay.changes)) return false;
      setRequest(asked);
      return true;
    };
    hosts.push(open);
    return () => void hosts.splice(hosts.indexOf(open), 1);
  }, []);

  // Another board's, or a block that goes (or a board that turns read-only under a view that edits), closes it.
  const found = request ? onPage(board, request.blockId) : undefined;
  const Overlay = found && overlayOf(found.block.type);
  const open = Boolean(request && found && Overlay && has(Overlay, found.block) && !(readOnly && Overlay.changes));
  useEffect(() => {
    if (request && !open) setRequest(null);
  }, [request, open]);
  // So does going elsewhere, which lands on no message: another address (a tab, a page, a thread, Back), or a block shown
  // from elsewhere (focus.ts: the words under a message that say where its block is), so the view is not left over the new
  // place, nor over the canvas that is to show the block. Opening one changes no address and asks for no block.
  const address = useAddress();
  useEffect(() => setRequest(null), [board.id, address]);
  useEffect(() => onShowAsked(() => setRequest(null)), []);

  // Closing lands on the message it was opened from, once the view is gone from over it.
  const close = useCallback(() => {
    const messageId = now.current.request?.from?.messageId;
    setRequest(null);
    if (messageId) setLanding({ messageId, n: ++lands.current });
  }, []);
  useEffect(() => {
    if (!landing) return;
    const row = rowOf(landing.messageId);
    if (row) markLanded(row);
    setLanding(null);
  }, [landing]);

  // The chat bar is aimed at the block while its view is open, as it is over the view on its canvas (viewAim.ts).
  const block = open ? found!.block : undefined;
  const { id, type } = block ?? {};
  const title = block && blockName(block, 60);
  const pageId = found?.page.id;
  useEffect(() => {
    if (!id || !type || !title) return;
    showFullView({ blockId: id, name: title, icon: blockIcon(type), pageId });
    return () => hideFullView(id);
  }, [id, type, title, pageId]);
  useEffect(() => (id ? shows() : undefined), [id]);

  const from = request?.from;
  const page = found?.page;
  const fromHere = useMemo<FullViewFrom | null>(() => {
    if (!from || !page || !id) return null;
    return {
      where: pageName(page),
      href: pageLink(board, page),
      go: (event: MouseEvent<HTMLAnchorElement>) => {
        // A plain click goes to the page by the link, with the block shown there; a modified one opens it elsewhere.
        if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        focusBlock(id);
        setRequest(null);
      },
    };
  }, [Boolean(from), page, id, board.id]);

  if (!block || !Overlay) return null;
  return (
    <div className="full-view-host">
      <PageCanvas board={board} page={found!.page} name={name} newItems={newItems} onSeeItem={onSeeItem}>
        <FullViewFromContext.Provider value={fromHere}>
          <Overlay.Component key={block.id} block={block} name={name} onClose={close} />
        </FullViewFromContext.Provider>
      </PageCanvas>
    </div>
  );
}
