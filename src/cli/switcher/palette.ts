// Tricot's colours in the terminal: the page's palette (brand/README.md,
// web/themes/light.css and dark.css) for a light or a dark background, as
// SGR parameters. One place, so the chat, its foot and the strip read as the
// same product as the board, and NO_COLOR is kept in one place too.
//
// Each colour is the page's, for the terminal's background (`light`, from its
// answer to OSC 11), drawn as given where the terminal draws 24-bit colour
// and as the nearest of the 256 elsewhere. Where it draws none (NO_COLOR)
// there is no colour at all: `ink` says none, and `inkOr` falls back to bold
// or dim, so a look still says what it means.
//
// As on the page, colour means where work stands (the status colours, `tones`)
// or what waits on the person; everything else is ink and its greys.
import type { Rgb } from './strip';

// How much colour the terminal draws: 24-bit, the 256, or none at all (NO_COLOR).
export type Colours = 'true' | '256' | 'none';

export interface Look {
  colours: Colours;
  light: boolean; // the terminal's background is light
}

// A colour for each background: as given, and the nearest of the 256.
type Pair = { light: [Rgb, number]; dark: [Rgb, number] };

// Where work stands: in progress, in review (waiting on a person, a question or their review), to do, done and blocked,
// the page's status markers (styles/base.css --status-*).
export type Tone = 'working' | 'waiting' | 'review' | 'todo' | 'done' | 'blocked';

const IN_REVIEW: Pair = { light: [[0x7a, 0x4f, 0xc9], 98], dark: [[0xa9, 0x88, 0xe6], 141] };
export const TONES: Record<Tone, Pair> = {
  working: { light: [[0x3b, 0x6f, 0xd6], 68], dark: [[0x7a, 0xa2, 0xf0], 111] },
  waiting: IN_REVIEW,
  review: IN_REVIEW,
  todo: { light: [[0x9a, 0x9a, 0x93], 247], dark: [[0x85, 0x85, 0x7f], 244] },
  done: { light: [[0x2f, 0x8a, 0x57], 29], dark: [[0x5c, 0xc0, 0x8a], 78] },
  blocked: { light: [[0xa3, 0x39, 0x2c], 124], dark: [[0xf2, 0x96, 0x8a], 210] },
};

// The rest of the palette, by what each is for.
export type Ink =
  | 'muted' // secondary text: a time, who it went to, a description (--muted)
  | 'rule' // a line drawn across: a divider, a box (the palette's rule)
  | 'brand' // Tricot's own violet, the mark's warp (--brand-warp): the prompt, the chosen row
  | 'alert' // something waiting on the person: a question, a review, an OK (marigold, --open)
  | 'fresh'; // what is new since the person looked (sky)

export const INKS: Record<Ink, Pair> = {
  muted: { light: [[0x5d, 0x58, 0x66], 241], dark: [[0xa6, 0xa6, 0xa0], 248] },
  rule: { light: [[0xcc, 0xc6, 0xbc], 251], dark: [[0x42, 0x42, 0x3e], 238] },
  brand: { light: [[0x7a, 0x4f, 0xc9], 98], dark: [[0xb8, 0xa2, 0xf4], 147] },
  alert: { light: [[0x7a, 0x58, 0x0a], 94], dark: [[0xe3, 0xa8, 0x3e], 179] },
  fresh: { light: [[0x2c, 0x55, 0xad], 25], dark: [[0x9f, 0xb8, 0xef], 111] },
};

// The shade behind what the person writes: the line they type on and, sent, their own messages; a step off the
// terminal's background, from the 256 so it sits near whatever background the terminal has.
const SHADE: Pair = { light: [[0xe4, 0xe0, 0xd8], 253], dark: [[0x3a, 0x3a, 0x3a], 237] };

const fg = ([rgb, n]: [Rgb, number], look: Look) => (look.colours === 'true' ? `38;2;${rgb.join(';')}` : `38;5;${n}`);
const pick = (pair: Pair, look: Look) => pair[look.light ? 'light' : 'dark'];

// A tone's colour as an SGR foreground, or none where the terminal draws none.
export function toneSgr(tone: Tone, look: Look): string | undefined {
  return look.colours === 'none' ? undefined : fg(pick(TONES[tone], look), look);
}

// One of the palette's colours as an SGR foreground, or none where the terminal draws none.
export function ink(name: Ink, look: Look): string | undefined {
  return look.colours === 'none' ? undefined : fg(pick(INKS[name], look), look);
}

// The same, or `instead` (bold, dim) where the terminal draws no colour.
export function inkOr(name: Ink, look: Look, instead: string): string {
  return ink(name, look) ?? instead;
}

// The shade as an SGR background, or none where the terminal draws no colour.
export function shade(look: Look): string | undefined {
  if (look.colours === 'none') return undefined;
  const [rgb, n] = pick(SHADE, look);
  return look.colours === 'true' ? `48;2;${rgb.join(';')}` : `48;5;${n}`;
}

// SGR parameters put together, leaving out the ones not there: and('1', ink('brand', look)).
export const and = (...sgrs: (string | undefined)[]): string | undefined => sgrs.filter(Boolean).join(';') || undefined;
