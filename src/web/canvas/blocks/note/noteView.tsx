// A note's full view, in the pairing shell (canvas/pairing/piece.tsx): the
// note on a sheet, at a reading size, its pinned words marked. Reading it,
// words are selected as anywhere, and a selection asks about those words as
// the button comes up: the agent paired with, or any agent, to rewrite them,
// or a note on them. A plain click picks nothing, and a click on marked words
// opens what was said about them. The agent rewrites the note's text; the
// view shows it where it was, and each pin stays on its words while they
// read the same (words the agent rewrote are listed under the note, with
// their thread). Edit, or a double-click while reading, edits its Markdown by
// hand, with the note as it reads beside it: the double-click's second press
// opens the editor (pairing/piece.tsx) before it can select a word.

import { createContext, useContext, useLayoutEffect, useMemo, useRef, type ComponentProps } from 'react';
import type { ExtraProps } from 'react-markdown';
import { clip } from '../../../../core/format';
import { noteText } from '../../../../core/pins';
import { taskProgress } from '../../../../core/taskList';
import type { Block } from '../../../../core/types';
import { Icon, Md, timeAgo } from '../../../shared/components';
import { typing } from '../../../shared/hooks';
import { PairPinChip } from '../../pairing/ask';
import { DRAFT_ANCHOR, PieceView, type PieceBodyProps } from '../../pairing/piece';
import { DRAFT, rehypePins, selectedWords, type PlacedPin, type QuotedMark } from '../../pins';
import { useRelease } from '../interaction';
import type { OverlayProps } from '../kind';
import './noteView.css';

type NoteBlock = Extract<Block, { type: 'note' }>;

// What the marks in a note's words are drawn with: its pins, the one open,
// and opening one. Read from here, so the marks' component stays the same as
// they change: one made anew would draw every mark anew, and a press that
// closed a thread (on marked words, say) would lose the element it began on.
const NoteMarks = createContext<{ placed: PlacedPin[]; open: string | null; openPin(id: string): void }>({ placed: [], open: null, openPin: () => {} });

// Marked words, by the pins on them, and each pin's marker after its words.
function NoteMark({ node: _node, children, ...props }: ComponentProps<'mark'> & ExtraProps) {
  const { placed, open, openPin } = useContext(NoteMarks);
  const attributes = props as Record<string, unknown>;
  const chip = attributes['data-chip'] as string | undefined;
  if (chip) {
    const pin = placed.find((p) => p.pin.id === chip)?.pin;
    return pin ? <PairPinChip pin={pin} open={pin.id === open} onToggle={() => openPin(pin.id)} /> : null;
  }
  const ids = String(attributes['data-pins'] ?? '');
  const own = ids.split(' ').filter((id) => id && id !== DRAFT_ANCHOR);
  return (
    <mark
      className={`${props.className ?? ''}${own.includes(open ?? '') ? ' is-open' : ''}`}
      data-pair-anchor={ids || undefined}
      onClick={(event) => {
        // A click on marked words opens what was said about them (not one ending a selection, or a double-click's).
        if (own.length && event.detail < 2 && window.getSelection()?.isCollapsed !== false) openPin(own[0]);
      }}
    >
      {children}
    </mark>
  );
}
const MARKS = { mark: NoteMark };

function NoteWords({ block, placed, pointing, chosen, open, pick, openPin }: PieceBodyProps<NoteBlock>) {
  const root = useRef<HTMLDivElement>(null);
  const draft = chosen?.part.kind === 'text' ? chosen.part : null;
  const marks: QuotedMark[] = [
    ...placed.flatMap(({ pin, place }) => (place && pin.anchor.kind === 'text' ? [{ id: pin.id, quote: pin.quote, prefix: pin.anchor.prefix, suffix: pin.anchor.suffix }] : [])),
    ...(draft ? [{ id: DRAFT, quote: draft.quote, prefix: draft.prefix, suffix: draft.suffix }] : []),
  ];
  const drawn = useMemo(() => ({ placed, open, openPin }), [placed, open, openPin]);

  // Words selected by dragging over them, as the button comes up: asked
  // about. The selection stays, to copy, while nothing else takes the focus.
  const selected = useRef<string | null>(null); // the words just asked about, still selected
  const released = useRelease((event) => {
    const container = root.current;
    const selection = window.getSelection();
    if (!pointing || event.detail > 1 || !container || !selection || selection.isCollapsed || !selection.rangeCount) return;
    const range = selection.getRangeAt(0);
    if (!container.contains(range.commonAncestorContainer)) return;
    const words = selectedWords(container, range);
    if (!words) return;
    selected.current = words.quote;
    pick({ blockId: block.id, part: words, quote: words.quote });
  });
  // Marking the words asked about redraws them, which loses the selection:
  // selected again, unless the prompt has the focus by then (a field's focus
  // takes the page's selection, and selecting would leave it typing nowhere).
  useLayoutEffect(() => {
    const words = selected.current;
    selected.current = null;
    const marks = root.current?.querySelectorAll(`[data-pair-anchor~="${DRAFT_ANCHOR}"]`);
    const selection = window.getSelection();
    if (!words || !draft || draft.quote !== words || !marks?.length || !selection || typing(document.activeElement)) return;
    const range = document.createRange();
    range.setStartBefore(marks[0]);
    range.setEndAfter(marks[marks.length - 1]);
    selection.removeAllRanges();
    selection.addRange(range);
  }, [draft]);

  return (
    <div className="piece-scroll note-full-scroll">
      <div className="piece-sheet note-full-sheet">
        {block.text.trim() ? (
          <div ref={root} className={`note-full${pointing ? ' is-pointing' : ''}`} data-pin-text="" onMouseDown={(event) => pointing && released(event)}>
            <NoteMarks.Provider value={drawn}>
              <Md rehypePlugins={[[rehypePins, { marks, ids: true }]]} components={MARKS}>
                {block.text}
              </Md>
            </NoteMarks.Provider>
          </div>
        ) : (
          <p className="note-full-empty placeholder">This note is empty.</p>
        )}
      </div>
    </div>
  );
}

export function NoteView({ block, name, version, pinId, pinAsked, paired, onClose }: OverlayProps<NoteBlock>) {
  const { done, total } = taskProgress(block.text);
  const title = block.title || clip(noteText(block.text.split('\n').find((line) => line.trim()) ?? '').trim(), 60) || 'Note';
  const from = [total ? `Note · ${done} of ${total} done` : 'Note', `changed by ${block.updatedBy.name} ${timeAgo(block.updatedAt)}`].join(' · ');
  return (
    <PieceView
      block={block}
      name={name}
      version={version}
      pinId={pinId}
      pinAsked={pinAsked}
      paired={paired}
      part="note"
      opens="under"
      className="note-full-view"
      label={`Note ${title}`}
      icon={<Icon name="note" />}
      title={title}
      from={from}
      browse={{ label: 'Read', hint: 'Read it, and select words to copy' }}
      it="the note"
      point="select any words"
      does="rewrites the note"
      example="say it plainly, say"
      body={(props) => <NoteWords {...props} />}
      edit={{
        hint: 'Edit its Markdown by hand (or double-click it while reading)',
        label: 'Markdown',
        placeholder: 'Write in Markdown',
        of: (note) => note.text,
        patch: (text) => ({ text }),
        preview: (text) => (text.trim() ? <Md>{text}</Md> : <p className="placeholder">Nothing written yet.</p>),
      }}
      onClose={onClose}
    />
  );
}
