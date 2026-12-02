// A table's full view, in the pairing shell (canvas/pairing/piece.tsx): every
// row and column on a sheet, the header kept in sight as it scrolls, the rows
// numbered down the side, and pinned cells tinted blue. Reading it, text in a
// cell is selected as anywhere, and asks about its cell as the button comes
// up; a drag on from one cell to others asks about the range, and a click or
// a drag on the columns' names or the rows' numbers about whole columns or
// rows: the agent paired with, or any agent, to change them, or a note on
// them. A plain click on a cell picks nothing, and opens what was said about
// it when it is pinned; a link in a cell opens. The agent changes the table's
// columns and rows; the view shows the new table where it was, and each pin
// stays on its columns by their names and on its rows while they read the
// same (one whose cells the agent rewrote is listed under the table). Edit,
// or a double-click while reading, edits it by hand as the canvas does: its
// second press opens the editor (pairing/piece.tsx) before it can select a word.

import { useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import { cellsQuote } from '../../../../core/blocks/table/quote';
import type { Block } from '../../../../core/types';
import { Icon, InlineMd } from '../../../shared/components';
import type { PinDraft } from '../../context';
import { DRAFT_ANCHOR, PieceView, type PieceBodyProps } from '../../pairing/piece';
import { cellCovered, cellSpan, type TableCell } from '../../pairing/pointing';
import { useClickPick } from '../../pins';
import { dragged, useRelease } from '../interaction';
import type { OverlayProps } from '../kind';
import { TableBody } from './cells';
import './tableView.css';

type TableBlock = Extract<Block, { type: 'table' }>;
type Range = { rows?: [number, number] | null; columns?: [number, number] | null };

const plural = (n: number, word: string) => `${n.toLocaleString('en-US')} ${word}${n === 1 ? '' : 's'}`;

// The cell an element is in, by its data-cell ("row,column").
function cellAt(node: Node | null): TableCell | null {
  const element = (node instanceof Element ? node : node?.parentElement)?.closest<HTMLElement>('[data-cell]');
  if (!element?.dataset.cell) return null;
  const [row, column] = element.dataset.cell.split(',').map(Number);
  return [row, column];
}
const cellOf = (event: MouseEvent) => cellAt(event.target as Node);
const same = (a: TableCell, b: TableCell) => a[0] === b[0] && a[1] === b[1];
// A column's name or a row's number, which pick the whole of it.
const heading = (cell: TableCell) => cell[0] < 0 || cell[1] < 0;

function TableCells({ block, placed, pointing, chosen, open, pick, openPin }: PieceBodyProps<TableBlock>) {
  // The ranges pinned, and the one being asked about (as it is dragged, then as picked).
  const pinned = useMemo(() => placed.flatMap(({ pin, place }) => (place?.kind === 'cells' ? [{ id: pin.id, range: place as Range }] : [])), [placed]);
  const [drag, setDrag] = useState<{ from: TableCell; to: TableCell } | null>(null);
  const dragRef = useRef(drag);
  dragRef.current = drag;
  const asked: Range | null = drag ? cellSpan(drag.from, drag.to) : chosen?.part.kind === 'cells' ? chosen.part : null;

  const draftOf = (span: { rows?: [number, number]; columns?: [number, number] }): PinDraft => ({
    blockId: block.id,
    part: { kind: 'cells', ...span },
    quote: cellsQuote(block, span.rows, span.columns),
  });
  const pinnedAt = (cell: TableCell) => pinned.find(({ range }) => cellCovered(range, cell));
  const later = useClickPick();
  // A press on a cell: words selected in it, as the button comes up, ask
  // about the cell; on to another cell, it is a drag of cells instead.
  const press = useRef<{ cell: TableCell; across: boolean } | null>(null);
  const pressedAt = useRef({ x: 0, y: 0 });
  const table = useRef<HTMLTableElement>(null);

  // A drag of cells ends wherever the button comes up: the cells between are
  // asked about. A click on a column's name or a row's number asks about the
  // whole of it, once it isn't the first of a double-click (which edits);
  // pinned, it opens what was said about it instead (onClick).
  useEffect(() => {
    if (!drag) return;
    const done = () => {
      const range = dragRef.current;
      setDrag(null);
      press.current = null;
      if (!range) return;
      const draft = draftOf(cellSpan(range.from, range.to));
      if (!same(range.from, range.to) || !heading(range.from)) pick(draft);
      else if (!pinnedAt(range.from)) later.later(() => pick(draft));
    };
    document.addEventListener('mouseup', done);
    return () => document.removeEventListener('mouseup', done);
  }, [Boolean(drag)]); // once per drag

  const released = useRelease((event) => {
    const pressed = press.current;
    press.current = null;
    const selection = window.getSelection();
    if (!pointing || !pressed || pressed.across || event.detail > 1 || !selection || selection.isCollapsed || !selection.rangeCount) return;
    const range = selection.getRangeAt(0);
    const [from, to] = [cellAt(range.startContainer), cellAt(range.endContainer)];
    if (!from || !to || !same(from, to) || heading(from) || !table.current?.contains(range.commonAncestorContainer)) return;
    pick(draftOf({ rows: [from[0], from[0]], columns: [from[1], from[1]] }));
  });

  // How a cell is drawn: amber while asked about, blue while pinned (the open one stronger).
  const cellProps = (cell: TableCell, own?: string) => {
    const ids = pinned.filter(({ range }) => cellCovered(range, cell)).map(({ id }) => id);
    const draft = Boolean(asked && cellCovered(asked, cell));
    const anchors = [...ids, ...(draft ? [DRAFT_ANCHOR] : [])].join(' ');
    const classes = [own, draft ? 'pin-cell is-draft' : ids.length ? 'pin-cell is-linked' : '', ids.includes(open ?? '') && 'is-open'];
    const named = pointing && heading(cell) ? (cell[0] < 0 ? 'Ask about this column, or drag across the names for several' : 'Ask about this row, or drag down the numbers for several') : undefined;
    return {
      'data-cell': cell.join(','),
      'data-pair-anchor': anchors || undefined,
      'data-pin-draft': draft ? '' : undefined,
      className: classes.filter(Boolean).join(' ') || undefined,
      title: named,
    };
  };

  const onMouseDown = (event: MouseEvent) => {
    pressedAt.current = { x: event.clientX, y: event.clientY };
    press.current = null;
    if (!pointing || event.button !== 0) return;
    const cell = cellOf(event);
    if (!cell || (cell[0] < 0 && cell[1] < 0) || (event.target as HTMLElement).closest('a')) return; // a link in a cell opens
    press.current = { cell, across: false };
    if (!heading(cell)) return released(event); // its words, selected as anywhere
    event.preventDefault(); // a column's name or a row's number: pointing at cells, not selecting their text
    setDrag({ from: cell, to: cell });
  };
  const onMouseOver = (event: MouseEvent) => {
    const pressed = press.current;
    const cell = cellOf(event);
    if (!pressed || !cell || !(event.buttons & 1)) return;
    const range = dragRef.current;
    if (range) {
      if (!same(cell, range.to)) setDrag({ ...range, to: cell });
    } else if (!same(cell, pressed.cell)) {
      // On from the cell pressed to another: a range of cells, not words.
      pressed.across = true;
      window.getSelection()?.removeAllRanges();
      setDrag({ from: pressed.cell, to: cell });
    }
  };
  // A click on pinned cells opens what was said about them (not one ending a
  // drag or a selection, a double-click's, or one on a link).
  const onClick = (event: MouseEvent) => {
    if (event.detail > 1 || window.getSelection()?.isCollapsed === false || dragged(event, pressedAt.current) || (event.target as HTMLElement).closest('a')) return;
    const cell = cellOf(event);
    const on = cell && pinnedAt(cell);
    if (on) openPin(on.id);
  };

  return (
    <div className="piece-scroll table-full-scroll">
      <div className="piece-sheet table-full-sheet">
        {block.columns.length === 0 ? (
          <p className="table-full-empty placeholder">This table is empty.</p>
        ) : (
          <table
            ref={table}
            className={`block-table table-full${pointing ? ' is-pointing' : ''}${drag ? ' is-dragging' : ''}`}
            onMouseDown={onMouseDown}
            onMouseOver={onMouseOver}
            onClick={onClick}
            onDoubleClickCapture={later.cancel}
          >
            <thead>
              <tr>
                <th className="table-full-corner" aria-hidden />
                {block.columns.map((column, c) => (
                  <th key={c} scope="col" {...cellProps([-1, c])}>
                    <InlineMd>{column}</InlineMd>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {block.rows.map((row, r) => (
                <tr key={r}>
                  <th scope="row" {...cellProps([r, -1], 'table-full-num')}>
                    {r + 1}
                  </th>
                  {row.map((value, c) => (
                    <td key={c} {...cellProps([r, c])}>
                      <InlineMd>{value}</InlineMd>
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

export function TableView({ block, name, version, pinId, pinAsked, paired, onClose }: OverlayProps<TableBlock>) {
  const from = `Table · ${plural(block.rows.length, 'row')}, ${plural(block.columns.length, 'column')}`;
  return (
    <PieceView
      block={block}
      name={name}
      version={version}
      pinId={pinId}
      pinAsked={pinAsked}
      paired={paired}
      part="table"
      listed
      className="table-full-view"
      label={`Table ${block.title ?? ''}`.trim()}
      icon={<Icon name="table" />}
      title={block.title || 'Table'}
      from={from}
      browse={{ label: 'Read', hint: 'Read it, and select text to copy' }}
      it="the table"
      point="select words in a cell, drag across cells, or click a column’s name or a row’s number,"
      does="changes the table"
      example="make it 3, say"
      body={(props) => <TableCells {...props} />}
      edit={{
        hint: 'Edit its cells, and add or remove rows and columns, by hand (or double-click it while reading)',
        live: ({ block: table }) => (
          <div className="piece-scroll">
            <div className="piece-sheet piece-edit-sheet table-edit-sheet">
              <TableBody block={table} selected placed={[]} pinnable={false} />
            </div>
          </div>
        ),
      }}
      onClose={onClose}
    />
  );
}
