// The canvas (React Flow): the board context and each card's, its blocks, pins
// and pairing. What the other features use of it; the connectors, its plug-ins,
// reach its files (test/webImports.test.ts).
export { CanvasView } from './CanvasView';
export { blockIcon, useWebBlockKinds } from './blocks/registry';
export { BlockPreview, hasPreview } from './blocks/preview';
export type { OverlayProps, ToolsProps, WebBlockKind } from './blocks/kind';
export { useCanvas } from './context';
// The full view's frame, and the pins under it, for a kind of block another feature adds with a full view of its own.
export { BlockPins } from './pairing/blockPins';
export { AskChip, PairingShell } from './pairing/shell';
// Asking about a block's lines from a view that shows them its own way (the Files view's file), its pairing session,
// held above the piece shown so it goes on from one to the next, and its page's canvas as the context they need, with
// nothing of it drawn.
export { useLinesAsk, type LineMark, type LinesAsk, type LinesHost, type LineSpan } from './pairing/linesAsk';
export { usePairing, type Pairing } from './pairing/session';
export type { PartAt } from './pairing/pointing';
export { PageCanvas } from './pageCanvas';
// A block's full view opened over a conversation that shows it (a message in the dock, on Home), and what asks for it.
export { FullViewHost, openFullView, type FullViewRequest } from './fullView';
export { askedPair, focusBlock, openPin } from './focus';
export { coloursOf, highlightLine, type Token } from './highlight';
export { Mermaid } from './blocks/diagram/Mermaid';
export { Code } from './lines';
export { usePageSelection } from './pageSelection';
export { useFullViewAim, type FullViewAim } from './viewAim';
export { besidePins, PinnedFrom } from './pins';
export { ToolbarMenu, type ToolbarMenuApi } from './toolbarMenu';
export { DrawOptions, DrawToolbar, useDrawTools } from './tools';
export { UndoToast, useUndoDelete, useUndoShortcut } from './undo';
