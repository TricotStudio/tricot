// Whether this Node.js can run Tricot: at or above the first release of its
// line that Tricot lists (core/nodeFloors.ts, the one place that says which),
// or on a later line than the last one listed. A release below its line's
// floor lacks Node's security fixes; a line with no floor (below 22, and the
// odd ones, 23 and 25) gets none. An older Node would stop at the node:sqlite
// import with a stack trace, so bin.ts asks this first and says what to do
// instead.
import { NODE_FLOOR_WORDS, NODE_FLOORS, NODE_NEEDS } from '../core/nodeFloors';

type Version = [number, number, number];

const parts = (version: string): Version => {
  const [major = 0, minor = 0, patch = 0] = version.replace(/^v/, '').split('.').map((n) => Number.parseInt(n, 10) || 0);
  return [major, minor, patch];
};

const before = (a: Version, b: Version) => (a[0] !== b[0] ? a[0] < b[0] : a[1] !== b[1] ? a[1] < b[1] : a[2] < b[2]);

const HOW = '(https://nodejs.org, or your version manager), then run tricot again.';

// What to tell the person when `version` can't run Tricot; none when it will do.
export function nodeTooOld(version: string): string | undefined {
  const found = parts(version);
  const floors = NODE_FLOORS.map(parts);
  const last = floors[floors.length - 1];
  if (last && found[0] > last[0]) return undefined;
  const at = floors.findIndex((floor) => floor[0] === found[0]);
  const floor = floors[at];
  if (floor && !before(found, floor)) return undefined;
  const seen = version.replace(/^v/, '');
  if (floor) return `Tricot needs Node.js ${NODE_FLOOR_WORDS[at]}, and this is Node.js ${seen}, which lacks that release's security fixes. Update Node.js ${HOW}`;
  return `Tricot needs Node.js ${NODE_NEEDS}, and this is Node.js ${seen}, which no longer gets security fixes. Install one of those ${HOW}`;
}
