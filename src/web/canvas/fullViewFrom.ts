import { createContext, useContext, type MouseEvent } from 'react';

// Where a block's full view was opened from, when that was not its canvas: a
// message in a conversation (fullView.tsx). The view's top bar (pairing/shell.tsx)
// shows a "Go to page" chip then, which takes the person to the Sketchbook page
// that holds the block. On a canvas, which has no such context, it has none.
export interface FullViewFrom {
  where: string; // the page, in words: "Sketchbook page “Mood board”"
  href: string; // its address, so a modified click opens it in a new tab
  go(event: MouseEvent<HTMLAnchorElement>): void; // a plain click: close the view and show the block on the page
}

export const FullViewFromContext = createContext<FullViewFrom | null>(null);

export const useFullViewFrom = (): FullViewFrom | null => useContext(FullViewFromContext);
