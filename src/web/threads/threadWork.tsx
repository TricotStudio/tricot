import { useLayoutEffect, useRef, useState, type CSSProperties, type MouseEvent, type RefObject } from 'react';
import { blockLabel } from '../../core/canvas';
import { clip } from '../../core/format';
import { isFilesPage } from '../../core/scratchPad';
import { inConversation } from '../../core/threadList';
import { goneName, threadWork, type ThreadWork } from '../../core/threads';
import type { Board, FromThread, ThreadRef } from '../../core/types';
import { CardAnchor, useCardKinds } from '../shared/cardKindsContext';
import { useRefs } from '../shared/refs';
import { Icon } from '../shared/components';
import { showComments } from '../conversation';
import { useBoardViews, useViewLink } from '../shared/boardViewsContext';
import { linkTo, type BoardViewName } from '../shared/pages';
import { BlockPreview, focusBlock, hasPreview, openFullView } from '../canvas';
import { openConversation, openThread, threadTab } from './threads';

// What a thread led to, under the reply that made it: a decision with its
// status and options, a task with its status, a block and where it is, a
// comment and its card. Each is read from the board as it is now, so it
// stays live, and opens what it is, where the kind of card registered for it
// says where it is (shared/cardKinds.ts): with none, the card is plain text.
// The blocks whose kind draws a picture of them (canvas/blocks/preview.tsx)
// show as pictures, a few side by side, before the rest (BlockPreviews); a
// block of a kind with none, or of one this page has not registered, is a
// line as the rest are. `onOpen` lets the panel close first. A block opens in
// its full view over the conversation it is shown in (canvas/fullView.tsx), the
// message it was opened from marked when the view closes; where that can't be
// (the block is on a card's canvas, its kind has no full view), it opens on its
// page, as it always did. The words that say where it is link to that page.

type BlockWork = Extract<ThreadWork, { kind: 'block' }>;

export function WorkCards({ board, refs, onOpen, messageId }: { board: Board; refs: ThreadRef[]; onOpen: () => void; messageId?: string }) {
  const works = refs.map((ref) => ({ ref, work: threadWork(board, ref) }));
  const pictured = works.flatMap(({ work }) => (!('card' in work) && work.kind === 'block' && hasPreview(work.block) ? [work] : []));
  const listed = works.filter(({ work }) => !pictured.includes(work as BlockWork));
  return (
    <>
      {pictured.length > 0 && <BlockPreviews board={board} blocks={pictured} onOpen={onOpen} messageId={messageId} />}
      {listed.length > 0 && (
        <ul className="work-cards" aria-label="What it led to">
          {listed.map(({ ref, work }) => (
            <li key={`${ref.kind}:${ref.id}`}>
              <WorkCard board={board} item={ref} work={work} onOpen={onOpen} messageId={messageId} />
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

// A block's name, where it is in words, and the address of the canvas that holds it.
function useBlockPlace(): (board: Board, work: BlockWork) => { title: string; where: string; href: string | undefined } {
  const cards = useCardKinds();
  const context = useBoardViews().boardContext()?.name ?? 'board';
  return (board, { block, on, page }) => ({
    title: block.title ?? blockLabel(block).replace(/^\w+ "(.*)"$/, '$1'),
    // The Files canvas is no page of the Sketchbook: a file's block is in the Files view.
    where: on ? `${on.label}'s canvas` : page ? (isFilesPage(page) ? 'Files view' : `Sketchbook page “${page.title}”`) : context,
    href: on ? cards.byId(on.kind.kind, board.id, on.id)?.href : page ? (isFilesPage(page) ? linkTo.files(board.id) : linkTo.page(board.id, page.id)) : linkTo.context(board.id),
  });
}

// A click that asks for another place than the plain one: ⌘ or Ctrl, Shift or Alt held (the middle button sends no
// click): the link's own, a new tab or window.
const modified = (event: MouseEvent) => event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey;

// What a plain click on a block shown under a message does: its full view over the conversation, landing back on the
// message when it closes (where it has one: what a thread made ahead of its reply is under no message), where the block
// is on a page and its kind has one; else it shows the block on its page (the link, followed after focusBlock). This is
// the one place that says so.
function useOpensBlock(onOpen: () => void, messageId: string | undefined): (blockId: string) => (event: MouseEvent<HTMLAnchorElement>) => void {
  return (blockId) => (event) => {
    if (modified(event)) return;
    if (openFullView({ blockId, from: { messageId } })) {
      event.preventDefault();
      return;
    }
    focusBlock(blockId);
    onOpen();
  };
}

// The words that say where a block is ("on the Sketchbook page “Mood board”"), a link to that page, and so to the
// block there: the view does not open from them.
function PageWords({ href, blockId, onOpen, className, children }: { href: string | undefined; blockId: string; onOpen: () => void; className: string; children: string }) {
  return (
    <CardAnchor
      className={className}
      href={href}
      title={href && 'Go to the page, where the block is'}
      onClick={(event) => {
        if (modified(event)) return;
        focusBlock(blockId);
        onOpen();
      }}
    >
      {children}
    </CardAnchor>
  );
}

function WorkCard({ board, item, work, onOpen, messageId }: { board: Board; item: ThreadRef; work: ThreadWork; onOpen: () => void; messageId?: string }) {
  const cards = useCardKinds();
  const refs = useRefs();
  const place = useBlockPlace();
  const opens = useOpensBlock(onOpen, messageId);
  if ('card' in work) return cards.workCard(work.kind, { board, id: work.card.id, onOpen });
  switch (work.kind) {
    case 'block': {
      const { block } = work;
      const { title, where, href } = place(board, work);
      return (
        <div className="work-card is-row">
          {/* Its row is the link to the block's view; the words that say where it is are another, over it. */}
          <CardAnchor className="work-card-open" href={href} title={`${title}, on the ${where}`} onClick={opens(block.id)}>
            <span className="work-meta">
              <Icon name="canvas" />
              {block.type.charAt(0).toUpperCase() + block.type.slice(1)}
            </span>
            <span className="work-title">{title}</span>
          </CardAnchor>
          <PageWords className="work-where" href={href} blockId={block.id} onOpen={onOpen}>
            {`on the ${where}`}
          </PageWords>
        </div>
      );
    }
    case 'comment': {
      const { comment, on } = work;
      const href = cards.byId(on.kind.kind, board.id, on.id)?.href;
      return (
        <CardAnchor
          className="work-card"
          href={href}
          onClick={() => {
            showComments([comment.id]);
            onOpen();
          }}
        >
          <span className="work-meta">
            <Icon name="comment" />
            Comment on {on.label}
          </span>
          <span className="work-quote">{clip(comment.body.replace(/\s+/g, ' '), 160)}</span>
        </CardAnchor>
      );
    }
    case 'gone':
      return <span className="work-card is-gone">{capital(goneName(board, item, (kind, number) => refs?.label(kind, number)))}</span>;
  }
}

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

// ---- the blocks a message made, as pictures -------------------------------------
// As many side by side as the message has room for, each at least TILE wide
// and no more than MOST, then "+N more", which shows the rest under them. A
// picture opens its block's full view, as its line would. Under them, where
// they are, when it is one place for all of them, a link to that page.

const TILE = 150;
const GAP = 8;
const MOST = 3;

function BlockPreviews({ board, blocks, onOpen, messageId }: { board: Board; blocks: BlockWork[]; onOpen: () => void; messageId?: string }) {
  const place = useBlockPlace();
  const opens = useOpensBlock(onOpen, messageId);
  const strip = useRef<HTMLDivElement>(null);
  const across = Math.min(useAcross(strip), blocks.length);
  const [all, setAll] = useState(false);
  const placed = blocks.map((work) => ({ work, ...place(board, work) }));
  const shown = all ? placed : placed.slice(0, across);
  const more = blocks.length - shown.length;
  const where = placed.every((p) => p.where === placed[0].where) ? placed[0].where : undefined;
  // Page titles are not unique: the words are a link only where every block is at the one address, else plain text.
  const whereHref = placed.every((p) => p.href === placed[0].href) ? placed[0].href : undefined;
  return (
    <div ref={strip} className={`block-previews${across === 1 ? ' is-one' : ''}`} style={{ '--across': across } as CSSProperties}>
      <ul aria-label="What it made">
        {shown.map(({ work, title, where: at, href }) => (
          <li key={work.block.id}>
            <CardAnchor
              className="block-tile"
              href={href}
              title={`${title}, on the ${at}`}
              onClick={opens(work.block.id)}
            >
              <BlockPreview block={work.block} />
              <span className="block-tile-name">{title}</span>
            </CardAnchor>
          </li>
        ))}
      </ul>
      {(where || blocks.length > across) && (
        <p className="block-previews-foot">
          {where && (
            <PageWords className="block-previews-where" href={whereHref} blockId={placed[0].work.block.id} onOpen={onOpen}>
              {`on the ${where}`}
            </PageWords>
          )}
          {blocks.length > across && (
            <button type="button" className="block-previews-more" aria-expanded={all} onClick={() => setAll(!all)}>
              {all ? 'Show fewer' : `+${more} more`}
            </button>
          )}
        </p>
      )}
    </div>
  );
}

// How many pictures fit side by side in what holds them, as it is resized (the dock dragged wider).
function useAcross(element: RefObject<HTMLElement | null>): number {
  const [across, setAcross] = useState(MOST);
  useLayoutEffect(() => {
    const holder = element.current;
    if (!holder) return;
    const measure = () => setAcross(Math.max(1, Math.min(MOST, Math.floor((holder.clientWidth + GAP) / (TILE + GAP)))));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(holder);
    return () => observer.disconnect();
  }, [element]);
  return across;
}

// "From thread "Can we bundle Pi…"" under the byline of a decision or task
// made answering a thread: it opens the thread, docked beside the tab it was
// started from (else the card's own, `view`), or for a quick question, the
// board's conversation at it on Home ("From the conversation"); or names it
// in plain text once the thread is deleted (until it's restored).
export function FromThreadLink({ board, from, view }: { board: Board; from: FromThread | undefined; view: BoardViewName }) {
  const viewLink = useViewLink();
  if (!from) return null;
  const title = `"${clip(from.title, 60)}"`;
  const thread = board.threads?.find((t) => t.id === from.id);
  const asked = thread && inConversation(thread);
  const open = () => (asked ? openConversation(board.id, thread.messages[0]?.id) : openThread(from.id, undefined, { boardId: board.id, href: viewLink(board.id, threadTab(board, from.id, view)) }));
  return (
    <p className="from-thread">
      <Icon name="thread" />
      <span className="from-thread-label">{!thread ? 'From deleted thread' : asked ? 'From the conversation' : 'From thread'}</span>
      {thread ? (
        <button type="button" onClick={open} title={asked ? "Open it in the board's conversation" : 'Open the thread it came from'}>
          {title}
        </button>
      ) : (
        <span title={from.title}>{title}</span>
      )}
    </p>
  );
}
