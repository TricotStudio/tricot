import './landed.css';

// Where a click from elsewhere lands (an item of what needs the viewer, a
// notification, the Feed): the message, block or part it is about is brought
// into view and marked for a moment (`is-landed`, landed.css), every time it
// is asked, even when it was on screen already, so the eye knows where to go.
// A view that draws the mark from its own state (a canvas's block) puts the
// same class on it and takes it off at LANDED_MS.

export const LANDED_CLASS = 'is-landed';
// How long the mark lasts: the animation's length in landed.css.
export const LANDED_MS = 3200;

const still = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

// Brings an element into view (unless `scroll` is false) and marks it, the mark started again if it was already on.
export function markLanded(element: HTMLElement, options: { scroll?: boolean } = {}): void {
  if (options.scroll !== false) element.scrollIntoView({ behavior: still() ? 'auto' : 'smooth', block: 'center', inline: 'nearest' });
  element.classList.remove(LANDED_CLASS);
  void element.offsetWidth; // restarts the animation
  element.classList.add(LANDED_CLASS);
  const done = (event: AnimationEvent) => {
    if (event.target !== element || event.animationName !== 'landed') return;
    element.classList.remove(LANDED_CLASS);
    element.removeEventListener('animationend', done);
  };
  element.addEventListener('animationend', done);
}
