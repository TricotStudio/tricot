// The Node.js releases Tricot runs on: for each line it supports, the first
// release with Node's security fixes of December 2026, and the last line open
// to every later one. Odd lines (23, 25) never get fixes, so none is listed,
// and 22 is the lowest because node:sqlite is built into Node 22.13 and newer.
// This one list is where the floor lives: the command's start check
// (cli/nodeCheck.ts) reads it, the words below say it to the person (that
// check, and what stores boards when node:sqlite is missing), and package.json's
// and the lock's `engines` are kept equal to NODE_RANGE by a test. The
// workflows' setup-node ranges (.github/workflows) repeat it by hand, as YAML
// can't import it: the same test holds each to the range, and CI to one job for
// each line. Whether a version is in the range, as npm reads it, is
// core/nodeRange.ts; an update asks it of the range a release carries.
//
// It imports nothing and uses nothing newer than Node 14: bin.ts, which says
// what to do on an old Node instead of a stack trace, is built with it.
export const NODE_FLOORS = ['22.24.0', '24.24.0', '26.15.0'];

// `engines.node` in package.json: ^22.24.0 || ^24.24.0 || >=26.15.0
export const NODE_RANGE = NODE_FLOORS.map((floor, i) => (i === NODE_FLOORS.length - 1 ? '>=' : '^') + floor).join(' || ');

// How each floor reads to a person: "22.24.0 or a later 22.x", and the last
// "26.15.0 or newer".
export const NODE_FLOOR_WORDS = NODE_FLOORS.map((floor, i) => (i === NODE_FLOORS.length - 1 ? `${floor} or newer` : `${floor} or a later ${floor.split('.')[0]}.x`));

// What to tell a person to install, each line with its floor:
// "22.24.0 or a later 22.x, 24.24.0 or a later 24.x, or 26.15.0 or newer".
export const NODE_NEEDS =
  NODE_FLOOR_WORDS.length < 2 ? NODE_FLOOR_WORDS.join('') : `${NODE_FLOOR_WORDS.slice(0, -1).join(', ')}, or ${NODE_FLOOR_WORDS[NODE_FLOOR_WORDS.length - 1]}`;
