// A code block's full view, in the pairing shell (canvas/pairing/piece.tsx):
// every line of it, numbered as in the file, its highlighted lines warm.
// Reading it, code is selected as anywhere (to copy it), and a selection
// asks about the lines it spans as the button comes up: the agent paired
// with, or any agent, to change them, or a note on them. A plain click picks
// nothing; a click on a line's number picks that line, and a drag down the
// numbers several. A selection a double- or triple-click made (a word, a
// line) is only selected. The agent changes the block's text, and the file it
// shows when that is in its repository; the view shows the new text where it
// was, and each pin stays on its lines while their first line reads the same.

import { Fragment, useEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent } from 'react';
import { codeLanguage, codeLines, linesText } from '../../../../core/blocks/code/code';
import { lineQuote } from '../../../../core/blocks/diff/diff';
import type { Block, Pin } from '../../../../core/types';
import { Icon } from '../../../shared/components';
import { coloursOf, highlightLine, type Token } from '../../highlight';
import { Code } from '../../lines';
import { PairPinChip } from '../../pairing/ask';
import { DRAFT_ANCHOR, PieceView, type PieceBodyProps } from '../../pairing/piece';
import { lineSpan } from '../../pairing/pointing';
import { useRelease } from '../interaction';
import type { OverlayProps } from '../kind';
import './code.css';

type CodeBlock = Extract<Block, { type: 'code' }>;

const plural = (n: number, word: string) => `${n.toLocaleString('en-US')} ${word}${n === 1 ? '' : 's'}`;
const shortCommit = (commit: string) => (/^[0-9a-f]{12,}$/i.test(commit) ? commit.slice(0, 7) : commit);

// Whether a selection takes some of an element's words: more than the
// spaces at an edge (a drag that ends at the start of a line, or in its
// indent, doesn't take that line).
function takesSome(range: Range, element: Element): boolean {
  if (!range.intersectsNode(element)) return false;
  const taken = document.createRange();
  taken.selectNodeContents(element);
  if (range.compareBoundaryPoints(Range.START_TO_START, taken) > 0) taken.setStart(range.startContainer, range.startOffset);
  if (range.compareBoundaryPoints(Range.END_TO_END, taken) < 0) taken.setEnd(range.endContainer, range.endOffset);
  return taken.toString().trim() !== '';
}

// Its lines, every one, with the pins on them and the lines being asked about.
function CodeLines({ block, placed, pointing, chosen, open, pick, openPin }: PieceBodyProps<CodeBlock>) {
  const lines = useMemo(() => codeLines(block.text), [block.text]);
  const first = block.start ?? 1;
  const last = first + lines.length - 1;
  const colours = useMemo(() => coloursOf(codeLanguage(block)), [block]);
  const tokens = useMemo(() => {
    const carried = { inComment: false };
    return lines.map((line) => highlightLine(line, colours, carried));
  }, [lines, colours]);

  // The pins on each line (a range's on each of its lines), and the chips on each pin's first line.
  const { onLine, chipsOn } = useMemo(() => {
    const onLine = new Map<number, string[]>();
    const chipsOn = new Map<number, Pin[]>();
    for (const { pin, place } of placed) {
      if (place?.kind !== 'line') continue;
      for (let n = place.line; n <= (place.last ?? place.line); n++) onLine.set(n, [...(onLine.get(n) ?? []), pin.id]);
      chipsOn.set(place.line, [...(chipsOn.get(place.line) ?? []), pin]);
    }
    return { onLine, chipsOn };
  }, [placed]);

  const pickLines = (span: { line: number; last?: number }) => {
    const quote = lineQuote(lines[span.line - first] ?? '');
    pick({ blockId: block.id, part: { kind: 'line', file: block.path, line: span.line, side: 'new', ...(span.last ? { last: span.last } : {}) }, quote });
  };

  // A drag down the lines' numbers: from the number pressed to the one under the pointer.
  const [drag, setDrag] = useState<{ from: number; to: number } | null>(null);
  const dragRef = useRef(drag);
  dragRef.current = drag;
  const lineOf = (event: MouseEvent) => {
    const row = (event.target as HTMLElement).closest<HTMLElement>('[data-line]');
    return row ? Number(row.dataset.line) : null;
  };
  useEffect(() => {
    if (!drag) return;
    const done = () => {
      const span = dragRef.current && lineSpan(dragRef.current.from, dragRef.current.to);
      setDrag(null);
      if (span) pickLines(span);
    };
    document.addEventListener('mouseup', done);
    return () => document.removeEventListener('mouseup', done);
  }, [Boolean(drag)]); // once per drag

  // Code selected by dragging over it: the lines it takes some of, as the
  // button comes up. The selection stays, to copy.
  const code = useRef<HTMLDivElement>(null);
  const released = useRelease((event) => {
    const selection = window.getSelection();
    if (!pointing || event.detail > 1 || !code.current || !selection || selection.isCollapsed || !selection.rangeCount) return;
    const range = selection.getRangeAt(0);
    const taken = [...code.current.querySelectorAll<HTMLElement>('[data-line]')].filter((row) => {
      const text = row.querySelector('.diff-text');
      return text && takesSome(range, text);
    });
    if (taken.length === 0) return;
    pickLines(lineSpan(Number(taken[0].dataset.line), Number(taken.at(-1)!.dataset.line)));
  });

  const asked = chosen?.part.kind === 'line' ? { from: chosen.part.line, to: chosen.part.last ?? chosen.part.line } : null;
  const span = drag ? lineSpan(drag.from, drag.to) : asked ? { line: asked.from, last: asked.to } : null;
  const isDraft = (n: number) => Boolean(span && n >= span.line && n <= (span.last ?? span.line));
  const highlighted = (n: number) => Boolean(block.highlight?.some(([from, to]) => n >= from && n <= to));

  return (
    <div className="piece-scroll code-full-scroll">
      <div className="piece-sheet code-full-sheet">
        <div className={`diff code-view code-full${pointing ? ' is-pointing' : ''}`}>
          <div
            ref={code}
            className="diff-code"
            onMouseDown={(event) => {
              if (!pointing || event.button !== 0) return;
              const n = (event.target as HTMLElement).closest('.diff-num') && lineOf(event);
              if (!n) return released(event); // selecting code, to copy or to ask about
              event.preventDefault(); // a line's number: pointing at lines, not selecting their text
              setDrag({ from: n, to: n });
            }}
            onMouseOver={(event) => {
              if (!dragRef.current) return;
              const n = lineOf(event);
              if (n !== null && n !== dragRef.current.to) setDrag({ ...dragRef.current, to: n });
            }}
          >
            <div className="diff-rows" style={{ '--diff-digits': `${String(Math.max(last, block.total ?? 0)).length}ch` } as CSSProperties}>
              {first > 1 && <p className="code-edge">⋯ {plural(first - 1, 'line')} above, not in this block</p>}
              {lines.map((_, i) => {
                const n = first + i;
                const ids = onLine.get(n) ?? [];
                const draft = isDraft(n);
                const anchors = [...ids, ...(draft ? [DRAFT_ANCHOR] : [])].join(' ');
                const classes = ['diff-row', 'is-code', highlighted(n) && 'is-hl', ids.length > 0 && 'is-pinned', ids.includes(open ?? '') && 'is-open', draft && 'is-draft'];
                const chips = chipsOn.get(n) ?? [];
                return (
                  <Fragment key={n}>
                    <div className={classes.filter(Boolean).join(' ')} data-line={n} data-pair-anchor={anchors || undefined}>
                      <span className="diff-num" title={pointing ? 'Ask about this line, or drag down the numbers for several' : undefined}>
                        {n}
                      </span>
                      <Code tokens={tokens[i] ?? ([{ text: lines[i] }] as Token[])} reach />
                      {chips.length > 0 && (
                        <span className="code-full-chips" data-pair-reach="">
                          {chips.map((pin) => (
                            <PairPinChip key={pin.id} pin={pin} open={pin.id === open} onToggle={() => openPin(pin.id)} />
                          ))}
                        </span>
                      )}
                    </div>
                  </Fragment>
                );
              })}
              {block.total !== undefined && block.total > last && <p className="code-edge">⋯ {plural(block.total - last, 'line')} below, not in this block</p>}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export function CodeView({ block, name, version, pinId, pinAsked, paired, onClose }: OverlayProps<CodeBlock>) {
  const language = codeLanguage(block);
  const lines = codeLines(block.text).length;
  const from = [language?.name ?? 'Code', block.start && block.start > 1 ? linesText(block, lines) : plural(lines, 'line'), block.commit && `at ${shortCommit(block.commit)}`]
    .filter(Boolean)
    .join(' · ');
  const file = block.path?.split('/').at(-1) ?? '';
  return (
    <PieceView
      block={block}
      name={name}
      version={version}
      pinId={pinId}
      pinAsked={pinAsked}
      paired={paired}
      part="code"
      className="code-full-view"
      label={`Code ${block.path || 'block'}`}
      icon={<Icon name="code" />}
      title={block.path || 'Untitled code'}
      from={from}
      fromTitle={block.commit ? `${from.replace(shortCommit(block.commit), block.commit)}` : undefined}
      browse={{ label: 'Read', hint: 'Read it, and select code to copy' }}
      it="the code"
      point="select some code, or click a line's number,"
      does={file ? `changes the code (and ${file}, if it has the repository)` : 'changes the code'}
      example="rename it, say"
      body={(props) => <CodeLines {...props} />}
      onClose={onClose}
    />
  );
}
