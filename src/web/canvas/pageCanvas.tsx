import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { Board, Pin, ScratchPage } from '../../core/types';
import { api } from '../shared/api';
import { useReadOnly } from '../shared/hooks';
import { CanvasContext, type CanvasContextValue, type EvidenceOption } from './context';
import { useUndoDelete } from './undo';

// A page's canvas as the context its pins and pairing read (context.tsx), with
// nothing of it drawn: for a view that shows one of its blocks its own way, as
// the Files view shows a file, its code block on the board's Files canvas
// (pairing/linesAsk.tsx). Its pins, their threads and unpinning one, with
// Undo, work as they do on the canvas; moving, resizing and the rest of
// what a person does to blocks there is the canvas's own, and does nothing
// here. The page may not be made yet (the Files canvas, before a file is
// first asked about): it then has no pins. What changed since the viewer last
// looked (`newItems`, a pin's new replies) and their looking (`onSeeItem`) are
// the board's, as a canvas drawn takes them (CanvasView).

const NOTHING_NEW: ReadonlySet<string> = new Set();
const NO_EVIDENCE: readonly EvidenceOption[] = [];
const ignore = () => {};

export function PageCanvas(props: { board: Board; page?: ScratchPage; name: string; newItems?: ReadonlySet<string>; onSeeItem?: (id: string) => void; children: ReactNode }) {
  const { board, page, name, newItems = NOTHING_NEW, onSeeItem = ignore, children } = props;
  const readOnly = useReadOnly();
  const [error, setError] = useState<string | null>(null);
  const report = useCallback((e: unknown) => setError(e instanceof Error ? e.message : String(e)), []);
  useEffect(() => {
    if (!error) return;
    const timer = setTimeout(() => setError(null), 4000);
    return () => clearTimeout(timer);
  }, [error]);
  const { remove, toast } = useUndoDelete(name, report);
  const pinned = page?.canvas.pins;
  const pins = useMemo(() => {
    const byBlock = new Map<string, Pin[]>();
    for (const pin of pinned ?? []) byBlock.set(pin.blockId, [...(byBlock.get(pin.blockId) ?? []), pin]);
    return byBlock;
  }, [pinned]);
  const context = useMemo<CanvasContextValue>(
    () => ({
      board,
      evidence: NO_EVIDENCE,
      viewer: name,
      readOnly,
      highlightOption: null,
      autoEditId: null,
      clearAutoEdit: ignore,
      updateBlock: (block, patch) => void api.updateBlock(block.id, name, { ...patch, rev: block.rev }).catch(report),
      restoreBlock: async () => false,
      deleteVersions: async () => false,
      openLink: ignore,
      openOverlay: ignore,
      newItems,
      seeItem: onSeeItem,
      resize: ignore,
      setSize: ignore,
      renameGroup: ignore,
      relabelLink: ignore,
      removeItem: (id) => remove([id]),
      perform: (action) => void action(name).catch(report),
      pins,
      draft: null,
      startPin: ignore,
      focusPin: null,
      landedBlock: null,
      thread: null,
      openThread: ignore,
    }),
    [board, name, readOnly, report, remove, pins, newItems, onSeeItem],
  );
  return (
    <CanvasContext.Provider value={context}>
      {children}
      {(error || toast) && (
        <div className="page-canvas-foot">
          {error && (
            <div className="canvas-error" role="alert">
              {error}
            </div>
          )}
          {toast}
        </div>
      )}
    </CanvasContext.Provider>
  );
}
