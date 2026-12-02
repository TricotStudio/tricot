// Asking about a code block's lines from a view that shows them its own way,
// rather than from the block's full view: the Files view's file, whose code
// block on the board's Files canvas is made the first time it is asked about
// (server: api.ts projectFileBlock), and brought up to the file each time it
// is asked about again. The view draws the lines and says which are picked
// and where they are; this is what a code block's full view does with them
// (piece.tsx, code/codeView.tsx), the same way: the box that asks about the
// lines picked (ask.tsx), taking the keys as it opens, each request pinned to
// its lines, its thread opening by them with the agent's live steps under it,
// the session's list of requests beside the text, and a pin's thread asked
// for by its address (focus.ts) opened by its lines. The session is the
// view's, held above the file shown (`pairing`, session.ts: one for every
// file, as Files is one page for that rule), so it goes on from one file to
// the next, and its list holds what it asked about each. While a session is
// open, a block already made is brought up to the file every few seconds, as
// the agent changes the file itself, and the chat bar floating over the view
// goes to the session's agent (viewAim.ts), as over a full view, whichever
// file is shown.
//
// What is sent is pinned to the lines as the file is saved, which the view
// may show otherwise: a draft isn't sent at all (`unsaved`: the box says to
// save it first), and the lines picked are found again by their words in the
// block brought up to the file, which the agent may have changed since, so
// the request goes on the lines picked, wherever they are now, or is refused
// when they are gone. The lines the box is open about follow the text the
// same way as it changes.
//
// Pins are placed on the lines as shown, by their first line's text (the
// code kind's own rule), so a draft above them doesn't move them off their
// words. A view that draws the lines marks each pin's on them, with its chip
// at the end of its first line (`marks`); one that shows them drawn
// otherwise (a Markdown file read as it reads), or as plain text (one too
// long to colour), lists them under the text, as those found on no line are
// (strip.tsx).

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import { codeLines, findCodeLine, type CodeFields } from '../../../core/blocks/code/code';
import { lineQuote } from '../../../core/blocks/diff/diff';
import { partQuote, pinLost, placePin } from '../../../core/pins';
import type { Block, Pin } from '../../../core/types';
import { api } from '../../shared/api';
import { markLanded } from '../../shared/landed';
import { type Box } from '../../shared/onTop';
import { useCanvas } from '../context';
import { NOT_YET, useFocusBlock } from '../focus';
import { hideFullView, pairFullView, showFullView } from '../viewAim';
import { PairAskPrompt, PairPinChip } from './ask';
import { chipAt, focusBack, lookFor, wholePart } from './piece';
import { PinLine } from './pinLine';
import { type PartAt } from './pointing';
import { PinPopover } from './popover';
import { PairingList } from './requests';
import { type Pairing } from './session';
import { useEscapeSteps } from './shell';
import { PinStrip, stripAnchor, type StripPin } from './strip';
import { PinThread } from '../pins';

type CodeBlock = Extract<Block, { type: 'code' }>;

export interface LineSpan {
  line: number;
  last?: number;
}

const REFRESH_MS = 4000; // the block brought up to the file, while a session is open
const EMPTY = { blocks: [], groups: [], links: [], pins: [] };
const ignore = () => {};
const MOVED = 'These lines changed since you picked them: pick them again.';
const UNSAVED = 'Save your edit first (⌘S): the agent works on the file as it is saved.';

// What the view gives.
export interface LinesHost {
  pairing: Pairing; // the view's session, which goes on from one file to the next (session.ts, `on`)
  block: CodeBlock | undefined; // the lines' block, once made
  pageId: string | null; // the page it is on, or goes on: null while that page isn't made either
  path: string; // the file, as its block names it (from its repository's top)
  name: string;
  text: string; // the lines as shown, \n between them: a draft's while there is one
  unsaved: boolean; // what is shown is a draft, which the agent wouldn't see: nothing is sent meanwhile
  make(): Promise<CodeBlock>; // makes the block, or brings it up to the file as saved
  stage: RefObject<HTMLElement | null>; // what shows the lines: what the popovers belong to and stay inside
  drawsLines: boolean; // it marks pins on the lines (`marks`); else they are listed under it
  where(span: LineSpan): PartAt | null; // where these lines are shown now, in the window
  reveal(line: number): void; // brings a line into view: a pin opened from the list or an address
  room?(span: LineSpan): (() => void) | void; // makes room by these lines for what opens by them, given back once it closes
  elsewhere?(pin: Pin): void; // opens a request of the session's on another block of the page (another file), by its lines there
}

// What a line is marked with: its class, the pins (and `draft`, the lines
// asked about) its element is the part of for a popover (data-pair-anchor,
// piece.tsx), and the chips of the pins it is the first line of.
export interface LineMark {
  className: string;
  anchor?: string;
  chips?: ReactNode;
}

export interface LinesAsk {
  pairing: Pairing;
  asks: boolean; // the board takes requests (not archived)
  ask(span: LineSpan, at?: () => PartAt | null): void; // the box, about these lines, by `at` (else where the lines are)
  asking: LineSpan | null; // the lines the box is open about
  marks(line: number): LineMark | undefined;
  popover: ReactNode; // the box or the thread open, drawn on top
  list: ReactNode; // the session's requests, while it has some
  strip: ReactNode; // the pins found on no line (all of them, for a view that doesn't mark lines), under the text
  open: string | null; // the pin whose thread is open
}

// Lines picked, as they read: the first's words and the last's.
interface Picked {
  span: LineSpan;
  quote: string;
  lastQuote: string;
}

const quoteOf = (text: string, span: LineSpan): Pick<Picked, 'quote' | 'lastQuote'> => {
  const lines = text.split('\n');
  return { quote: lineQuote(lines[span.line - 1] ?? ''), lastQuote: lineQuote(lines[(span.last ?? span.line) - 1] ?? '') };
};

// Lines picked, found again in a text by their words: the first, the nearest
// line that reads as it did (findCodeLine, as a pin is placed), and the last
// as far after it as it was, if it still reads as it did. None when either is
// gone. `code.start` numbers its lines, as a block's does.
export function findAgain(code: Pick<CodeFields, 'text' | 'start'>, picked: Picked): LineSpan | null {
  const first = code.start ?? 1;
  const line = findCodeLine(code, picked.span.line + first - 1, picked.quote);
  if (line === null) return null;
  if (!picked.span.last) return { line };
  const last = line + picked.span.last - picked.span.line;
  const words = codeLines(code.text)[last - first];
  return words !== undefined && lineQuote(words) === picked.lastQuote ? { line, last } : null;
}

const sameSpan = (a: LineSpan, b: LineSpan) => a.line === b.line && (a.last ?? a.line) === (b.last ?? b.line);

const DRAFT = 'draft';
export function useLinesAsk(host: LinesHost): LinesAsk {
  const { pairing, block, pageId, path, name, text, unsaved, stage, drawsLines } = host;
  const canvas = useCanvas();
  const { board, seeItem } = canvas;
  const now = useRef(host);
  now.current = host;
  const page = pageId ? board.pages?.find((p) => p.id === pageId) : undefined;
  const pageCanvas = page?.canvas ?? EMPTY;
  const asks = !pairing.readOnly;

  const [chosen, setChosen] = useState<(Picked & { at?: () => PartAt | null }) | null>(null);
  const [askText, setAskText] = useState('');
  const [askBusy, setAskBusy] = useState(false);
  const [askError, setAskError] = useState<string | null>(null);
  const kept = useRef(new Map<string, string>()); // what was typed about lines, kept as their box closes
  const [thread, setThread] = useState<string | null>(null);
  const [threadBy, setThreadBy] = useState<'part' | 'strip'>('part');
  const [justPinned, setJustPinned] = useState<Pin | null>(null);
  const foot = useRef<HTMLElement>(null);

  // The lines as shown, for the code kind to find each pin's on them.
  const shown = useMemo(() => (block ? ({ ...block, text, start: 1, total: undefined } as CodeBlock) : undefined), [block, text]);
  const boardPins = block ? canvas.pins.get(block.id) : undefined;
  const pins = useMemo(() => {
    const talked = (boardPins ?? []).filter((p) => p.anchor.kind !== 'block' && p.discussion);
    return justPinned && !talked.some((p) => p.id === justPinned.id) ? [...talked, justPinned] : talked;
  }, [boardPins, justPinned]);
  const whole = useMemo(() => (boardPins ?? []).filter((p) => p.anchor.kind === 'block'), [boardPins]);
  useEffect(() => {
    if (justPinned && boardPins?.some((p) => p.id === justPinned.id)) setJustPinned(null);
  }, [boardPins, justPinned]);
  const placed = useMemo(() => pins.map((pin) => ({ pin, place: shown ? placePin(shown, pin) : null })), [pins, shown]);
  const spanOf = (place: ReturnType<typeof placePin>): LineSpan | null => (place?.kind === 'line' ? { line: place.line, ...(place.last ? { last: place.last } : {}) } : null);
  const drawn = useMemo(
    () => (drawsLines ? placed.filter(({ pin, place }) => place?.kind === 'line' && (!pin.discussion?.resolved || pin.id === thread)) : []),
    [placed, thread, drawsLines],
  );
  const strip = useMemo<StripPin[]>(
    () => [
      ...whole.map((pin) => ({ pin, ...(pin.discussion && shown && { part: wholePart(pin, shown) }) })),
      ...placed
        .filter(({ pin, place }) => !drawsLines || !place || pin.discussion?.resolved)
        .map(({ pin, place }) => ({ pin, part: place?.kind === 'line' ? (place.last ? `lines ${place.line}–${place.last}` : `line ${place.line}`) : pin.quote, ...(!place && { lost: pinLost(pin, shown) }) })),
    ],
    [whole, placed, drawsLines, shown],
  );

  // Each line's marks: the pins drawn on it, the one open, the lines asked about.
  const byLine = useMemo(() => {
    const ids = new Map<number, string[]>();
    const first = new Map<number, Pin[]>();
    for (const { pin, place } of drawn) {
      const span = spanOf(place)!;
      for (let n = span.line; n <= (span.last ?? span.line); n++) ids.set(n, [...(ids.get(n) ?? []), pin.id]);
      first.set(span.line, [...(first.get(span.line) ?? []), pin]);
    }
    return { ids, first };
  }, [drawn]);
  const openPin = useCallback(
    (id: string) => {
      setThread((was) => (was === id ? null : id));
      setThreadBy('part');
      setChosen(null);
      seeItem(id);
    },
    [seeItem],
  );
  const marks = (n: number): LineMark | undefined => {
    const ids = byLine.ids.get(n) ?? [];
    const asked = Boolean(chosen && n >= chosen.span.line && n <= (chosen.span.last ?? chosen.span.line));
    if (!ids.length && !asked) return undefined;
    const chips = byLine.first.get(n);
    return {
      className: ['is-pinned', ids.includes(thread ?? '') && 'is-open', asked && 'is-draft'].filter(Boolean).join(' '),
      anchor: [...ids, ...(asked ? [DRAFT] : [])].join(' ') || undefined,
      chips: chips && (
        <span className="lines-chips" data-pair-reach="">
          {chips.map((pin) => (
            <PairPinChip key={pin.id} pin={pin} open={pin.id === thread} noun="these lines" onToggle={() => openPin(pin.id)} />
          ))}
        </span>
      ),
    };
  };

  // The box, about the lines picked. What was typed in it stays, moved to
  // other lines picked while it is open; closed, it is kept for these lines.
  const askTextRef = useRef(askText);
  askTextRef.current = askText;
  const keyOf = (span: LineSpan) => `${span.line}-${span.last ?? span.line}`;
  const closeAsk = useCallback(() => {
    setChosen((was) => {
      const typed = askTextRef.current;
      if (was && typed.trim()) kept.current.set(`${was.span.line}-${was.span.last ?? was.span.line}`, typed);
      return null;
    });
    setAskText('');
  }, []);
  const ask = useCallback((span: LineSpan, at?: () => PartAt | null) => {
    const typed = askTextRef.current;
    const key = `${span.line}-${span.last ?? span.line}`;
    const back = typed.trim() ? undefined : kept.current.get(key);
    if (back !== undefined) kept.current.delete(key);
    setChosen({ span, ...quoteOf(now.current.text, span), at });
    setAskText(typed.trim() ? typed : (back ?? ''));
    setAskError(null);
    setThread(null);
  }, []);
  // The text changed under the box (the agent saved the file, or a draft was
  // typed): it stays on the lines picked, found again by their words.
  useEffect(() => {
    setChosen((was) => {
      const found = was && findAgain({ text, start: 1 }, was);
      return was && found && !sameSpan(found, was.span) ? { ...was, span: found } : was;
    });
  }, [text]);

  // A request to the agent the chip names (the first starts the session, and
  // waits for it; a session on another file moves here), or a note on the
  // lines: on the block, brought up to the file first, on the lines picked as
  // they are there now. Never while the file shown is a draft.
  const submit = async (asked: boolean) => {
    if (!chosen || !askText.trim() || askBusy) return;
    if (now.current.unsaved) return setAskError(UNSAVED);
    setAskBusy(true);
    setAskError(null);
    try {
      const made = await now.current.make();
      const span = findAgain(made, chosen);
      if (!span) {
        setAskError(MOVED);
        return;
      }
      const body = asked ? await pairing.ask(askText, made.id) : askText;
      const { pin } = await api.pinComment(made.id, name, { part: { kind: 'line', file: path, line: span.line, side: 'new', ...(span.last ? { last: span.last } : {}) }, body, ask: asked });
      kept.current.delete(keyOf(chosen.span));
      setJustPinned(pin);
      setThread(pin.id);
      setThreadBy('part');
      setChosen(null);
      setAskText('');
    } catch (e) {
      setAskError((e as Error).message);
    } finally {
      setAskBusy(false);
    }
  };

  // A pin opened from the session's list, the row under the text, or an
  // address: by its lines where the view marks them, else by its chip there.
  // One of the session's on another file opens that file, by its lines there.
  const reveal = (pin: Pin) => {
    const span = spanOf(shown ? placePin(shown, pin) : null);
    if (span) now.current.reveal(span.line);
  };
  const openRequest = (pin: Pin) => {
    if (pin.blockId !== block?.id) return now.current.elsewhere?.(pin);
    setThread(pin.id);
    setThreadBy('part');
    setChosen(null);
    seeItem(pin.id);
    reveal(pin);
  };
  const openFromStrip = (pin: Pin, from: 'row' | 'list') => {
    const onLines = from === 'list' && drawsLines && Boolean(shown && placePin(shown, pin)) && pin.anchor.kind !== 'block';
    setThread((was) => (was === pin.id && from === 'row' ? null : pin.id));
    setThreadBy(onLines ? 'part' : 'strip');
    setChosen(null);
    seeItem(pin.id);
    if (onLines) reveal(pin);
  };
  // A pin's address (a notification, a pairing on Home): its thread, by its lines; the view's session joins the one it
  // names (session.ts, through askedPair). Only once the file's block is there, which the pin is on: while the file
  // shown has none, as its text is still read (a large folder's listing first), the pin waits for it (focus.ts
  // NOT_YET), kept as long as an address is, with the session it names. Its chip, and the first of its lines where
  // the view draws them, are marked where it landed (shared/landed.ts), as a full view marks a part, once its thread
  // is drawn open, which changes their classes.
  const [landing, setLanding] = useState<{ id: string } | null>(null);
  const showPin = useCallback(
    (pin: Pin) => {
      if (!block) return NOT_YET;
      if (pin.blockId !== block.id) return false;
      setThread(pin.id);
      setThreadBy(drawsLines || pin.anchor.kind === 'block' ? 'part' : 'strip');
      setChosen(null);
      seeItem(pin.id);
      setLanding({ id: pin.id });
      const span = spanOf(shown ? placePin(shown, pin) : null);
      if (span) now.current.reveal(span.line);
      return true;
    },
    [block, shown, drawsLines, seeItem],
  );
  useFocusBlock(pageCanvas, NOT_HERE, showPin);
  useEffect(() => {
    if (!landing) return;
    const at = CSS.escape(landing.id);
    const find = () => (stage.current?.querySelector<HTMLElement>(`[data-chip-pin="${at}"]`) ?? stripAnchor(foot.current, landing.id)) as HTMLElement | null;
    return lookFor(find, (chip) => {
      const line = stage.current?.querySelector<HTMLElement>(`[data-pair-anchor~="${at}"]`);
      // Its lines are brought into view by the view itself (`reveal`); a chip under the text, here.
      if (line) markLanded(line, { scroll: false });
      markLanded(chip, { scroll: !line });
    });
  }, [landing, stage]);

  // While a session is open: a block already made brought up to the file every
  // few seconds (a file only looked at gets none), and the chat bar over the
  // view aimed at its agent, as the file it shows, by its block once it has
  // one.
  const session = pairing.session;
  const refreshes = Boolean(session && block);
  useEffect(() => {
    if (!refreshes) return;
    const timer = window.setInterval(() => void now.current.make().catch(ignore), REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [refreshes]);
  const aim = session ? pairing.aim : null;
  const aimAt = block?.id ?? `file:${path}`;
  useEffect(() => {
    if (!aim) return;
    showFullView({ blockId: aimAt, name: path, icon: 'code', noun: 'file' });
    pairFullView(aimAt, aim);
    return () => {
      pairFullView(aimAt, null);
      hideFullView(aimAt);
    };
  }, [aim, aimAt, path]);

  // The thread open, and whether it opens by its lines or by its chip under the text.
  const open = [...pins, ...whole].find((p) => p.id === thread && p.discussion);
  const openSpan = open && shown ? spanOf(placePin(shown, open)) : null;
  const byPart = Boolean(open && threadBy === 'part' && openSpan);
  const closeThread = useCallback(() => setThread(null), []);

  // Room by the lines the box or the thread opens by, before it is placed, so
  // it opens beside or under them rather than over them: again when the stage
  // narrows, as the session's list comes beside it. Only where the view makes
  // room (its text, coloured or plain; not a drawing).
  const roomOn = chosen && asks ? chosen.span : byPart ? openSpan : null;
  const roomKey = roomOn && host.room ? keyOf(roomOn) : null;
  useLayoutEffect(() => {
    const at = stage.current;
    if (!roomOn || !roomKey || !at) return;
    let giveBack = now.current.room?.(roomOn);
    let width = at.clientWidth;
    const watch = new ResizeObserver(() => {
      if (at.clientWidth === width) return;
      width = at.clientWidth;
      giveBack?.();
      giveBack = now.current.room?.(roomOn);
    });
    watch.observe(at);
    return () => {
      watch.disconnect();
      giveBack?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the lines, by their key
  }, [roomKey]);

  // Escape closes the box, then the thread, once the agent picker is closed.
  useEscapeSteps(
    Boolean(chosen || open),
    () => {
      if (chosen) closeAsk();
      else if (open) setThread(null);
      else return false;
      return true;
    },
    ignore,
  );

  // The stage, above the chat bar when it floats over its foot (--bar-room, board.css: none where it doesn't).
  const within = () => {
    const at = stage.current;
    const r = at?.getBoundingClientRect();
    if (!at || !r) return null;
    const bar = parseFloat(getComputedStyle(at).getPropertyValue('--bar-room')) || 0;
    return { left: r.left, top: r.top, right: r.right, bottom: r.bottom - bar };
  };
  // Where lines are, else the top of the view (a drawing whose parts name no line).
  const linesAt = (span: LineSpan): PartAt | null => {
    const found = now.current.where(span);
    if (found) return found;
    const view = within();
    return view && { part: { ...view, left: view.right - 40, bottom: view.top + 40 } as Box };
  };
  const giveBack = () => stage.current?.querySelector<HTMLElement>('textarea')?.focus({ preventScroll: true });

  // What the session's list says of a request on another file: that file's name.
  const fileOf = (pin: Pin): string | undefined => {
    if (pin.blockId === block?.id) return undefined;
    const on = pageCanvas.blocks.find((b) => b.id === pin.blockId);
    return on?.type === 'code' ? on.path.slice(on.path.lastIndexOf('/') + 1) : undefined;
  };

  let popover: ReactNode = null;
  if (chosen && asks) {
    popover = (
      <PinPopover key="ask" from={stage} at={() => chosen.at?.() ?? linesAt(chosen.span)} within={within} opens="beside" giveBack={giveBack}>
        <PairAskPrompt
          key={keyOf(chosen.span)}
          label="Ask about these lines"
          quote={partQuote({ anchor: { kind: 'line', file: path, line: chosen.span.line, side: 'new', ...(chosen.span.last ? { last: chosen.span.last } : {}) }, quote: chosen.quote })}
          text={askText}
          busy={askBusy}
          starting={askBusy && pairing.busy}
          error={askError}
          held={unsaved ? UNSAVED : undefined}
          agent={pairing.who}
          does="changes the file"
          example="rename it, say"
          hint={pairing.requests.length === 0}
          onText={(typed) => {
            setAskText(typed);
            setAskError(null);
          }}
          onSubmit={(asked) => void submit(asked)}
          onClose={closeAsk}
        />
      </PinPopover>
    );
  } else if (open) {
    const id = open.id;
    popover = (
      <PinPopover
        key={`thread ${id}`}
        from={stage}
        at={() => (byPart && openSpan ? linesAt(openSpan) : chipAt(stripAnchor(foot.current, id)))}
        within={within}
        opens={byPart ? 'beside' : 'over'}
        takeFocus
        giveBack={() => focusBack(stage.current, foot.current, id, !byPart)}
      >
        <PinThread pin={open} block={shown} name={name} onClose={closeThread} live={(note) => <PinLine pin={open} fallback={note} />} address={pairing.replyTo(open)} />
      </PinPopover>
    );
  }

  const list = pairing.session && pairing.requests.length > 0 ? <PairingList pairing={pairing} open={thread} onOpen={openRequest} where={fileOf} /> : null;
  return {
    pairing,
    asks,
    ask,
    asking: chosen?.span ?? null,
    marks,
    popover,
    list,
    strip:
      strip.length > 0 ? (
        <footer className="piece-apart lines-apart" ref={foot}>
          <PinStrip pins={strip} open={thread} label={drawsLines ? undefined : 'On its lines'} noun="these lines" onOpen={openFromStrip} />
        </footer>
      ) : null,
    open: thread,
  };
}

// A block asked for by an address is never shown here: only a pin is.
const NOT_HERE = () => false;
