// Whether this Node.js can run Tricot: in the range package.json's `engines`
// holds (core/nodeFloors.ts, the one place that says which): at or above the
// first release of its line that Tricot lists, or on a later line than the
// last one listed, and a release, as npm reads that range. A release below its
// line's floor lacks Node's security fixes, and so does a pre-release of the
// floor (22.24.0-rc.1 comes before 22.24.0); a line with no floor (below 22,
// and the odd ones, 23 and 25) gets none. An older Node would stop at the
// node:sqlite import with a stack trace, so bin.ts asks this first and says
// what to do instead.
import { NODE_FLOOR_WORDS, NODE_FLOORS, NODE_NEEDS, NODE_RANGE } from '../core/nodeFloors';
import { nodeSatisfies } from '../core/nodeRange';

type Version = [number, number, number];

// A version's numbers (each 0 when it isn't one), and whether it is a pre-release.
const parts = (version: string): { n: Version; pre: boolean } => {
  const [core = '', ...tag] = version.replace(/^v/, '').replace(/\+.*$/, '').split('-');
  const [major = 0, minor = 0, patch = 0] = core.split('.').map((n) => Number.parseInt(n, 10) || 0);
  return { n: [major, minor, patch], pre: tag.length > 0 };
};

// Whether `a` comes before the release `b`: a pre-release comes before the release its numbers name.
const before = (a: { n: Version; pre: boolean }, b: Version) => (a.n[0] !== b[0] ? a.n[0] < b[0] : a.n[1] !== b[1] ? a.n[1] < b[1] : a.n[2] !== b[2] ? a.n[2] < b[2] : a.pre);

const HOW = '(https://nodejs.org, or your version manager), then run tricot again.';

// What to tell the person when `version` can't run Tricot; none when it will do.
export function nodeTooOld(version: string): string | undefined {
  if (nodeSatisfies(version, NODE_RANGE)) return undefined;
  const found = parts(version);
  const floors = NODE_FLOORS.map((floor) => parts(floor).n);
  const last = floors[floors.length - 1];
  const at = floors.findIndex((floor) => floor[0] === found.n[0]);
  const floor = floors[at];
  const seen = version.replace(/^v/, '');
  if (floor && before(found, floor)) return `Tricot needs Node.js ${NODE_FLOOR_WORDS[at]}, and this is Node.js ${seen}, which lacks that release's security fixes. Update Node.js ${HOW}`;
  // Past its line's floor, or on a later line, so only because it isn't a release.
  if (found.pre && (floor || (last && found.n[0] > last[0]))) return `Tricot needs Node.js ${NODE_NEEDS}, and this is Node.js ${seen}, a pre-release, and only a release of one of those counts. Install a release ${HOW}`;
  return `Tricot needs Node.js ${NODE_NEEDS}, and this is Node.js ${seen}, which no longer gets security fixes. Install one of those ${HOW}`;
}
