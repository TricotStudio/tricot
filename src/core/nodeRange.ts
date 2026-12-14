// Whether a Node.js version is in an `engines.node` range, as npm reads one,
// and a range in words. The command's start check asks it of the floors'
// range (cli/nodeCheck.ts, NODE_RANGE), and an update asks it of the range the
// release to install carries (install/releaseFile.ts), so both say what npm
// would: a pre-release (22.24.0-rc.1, 26.15.0-pre) is in no range that names
// no pre-release, however its numbers compare.
//
// It understands the range forms a package writes for Node.js: alternatives
// (`||`), comparators joined by spaces (`>=22.13 <25`), `^`, `~`, `>=`, `>`,
// `<=`, `<` and `=` before a version, and a partial version (`22`, `22.x`,
// `*`). A range with anything else (a hyphen range, a pre-release in a
// comparator) is one it doesn't judge: `undefined`, never a guess.
//
// It imports nothing and uses nothing newer than Node 14: bin.ts, which says
// what to do on an old Node instead of a stack trace, is built with it.

type Triple = [number, number, number];
type Bound = { op: '>=' | '<'; at: Triple };

// "22.24.0", "v22.24.0-rc.1": its numbers, and whether it is a pre-release.
export function parseNodeVersion(text: string): { n: Triple; pre: boolean } | undefined {
  const match = /^v?(\d+)\.(\d+)\.(\d+)(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?$/.exec(text.trim());
  return match ? { n: [Number(match[1]), Number(match[2]), Number(match[3])], pre: match[4] !== undefined } : undefined;
}

const compare = (a: Triple, b: Triple) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
const NEVER: Bound[] = [{ op: '<', at: [0, 0, 0] }];

// One comparator as the bounds a version must be within (`>=` the lower, `<`
// the upper, each optional); none is any version, undefined a comparator this
// doesn't read.
function bounds(token: string): Bound[] | undefined {
  const match = /^(\^|~|>=|<=|>|<|=)?v?(\d+|[xX*])(?:\.(\d+|[xX*]))?(?:\.(\d+|[xX*]))?$/.exec(token);
  if (!match) return undefined;
  const op = match[1] ?? '=';
  const nums: number[] = []; // up to the first x, * or missing part
  for (const part of match.slice(2)) {
    if (part === undefined || /^[xX*]$/.test(part)) break;
    nums.push(Number(part));
  }
  const [a = 0, b = 0, c = 0] = nums;
  const from: Triple = [a, b, c];
  const n = nums.length;
  // The first version past what the part at `i` names: 22 is below 23.0.0, 22.24 below 22.25.0.
  const past = (i: number): Triple => (i === 0 ? [a + 1, 0, 0] : i === 1 ? [a, b + 1, 0] : [a, b, c + 1]);
  const between = (upper: Triple): Bound[] => [{ op: '>=', at: from }, { op: '<', at: upper }];
  if (n === 0) return op === '>' || op === '<' ? NEVER : [];
  switch (op) {
    case '=':
      return between(past(n - 1));
    case '>=':
      return [{ op: '>=', at: from }];
    case '>':
      return [{ op: '>=', at: past(n - 1) }];
    case '<':
      return [{ op: '<', at: from }];
    case '<=':
      return [{ op: '<', at: past(n - 1) }];
    case '~':
      return between(past(n === 1 ? 0 : 1));
    default: {
      // ^: nothing that changes the first part that isn't 0 (^0.2.3 is below 0.3.0), or the last given part.
      const first = nums.findIndex((x) => x !== 0);
      return between(past(first === -1 ? n - 1 : first));
    }
  }
}

// Whether `version` is in `range`; undefined when the range isn't one this reads.
export function nodeSatisfies(version: string, range: string): boolean | undefined {
  const found = parseNodeVersion(version);
  let any = false;
  for (const alternative of range.split('||')) {
    const tokens = alternative.trim().replace(/(\^|~|[<>]=?|=)\s+/g, '$1').split(/\s+/).filter(Boolean);
    const all = tokens.map(bounds);
    if (all.some((one) => one === undefined)) return undefined;
    const within = (all as Bound[][]).every((one) => one.every((bound) => found !== undefined && (bound.op === '>=' ? compare(found.n, bound.at) >= 0 : compare(found.n, bound.at) < 0)));
    // npm leaves a pre-release out of a range that names none.
    if (found && !found.pre && within) any = true;
  }
  return any;
}

// One alternative of a range as a person reads it: "22.24.0 or a later 22.x" for
// ^22.24.0, "26.15.0 or newer" for >=26.15.0, anything else as written.
function alternativeWords(alternative: string): string {
  const caret = /^\^(\d+)\.\d+\.\d+$/.exec(alternative);
  if (caret) return `${alternative.slice(1)} or a later ${caret[1]}.x`;
  const least = /^>=(\d+\.\d+\.\d+)$/.exec(alternative);
  return least ? `${least[1]} or newer` : alternative;
}

// A range in words: "22.24.0 or a later 22.x, 24.24.0 or a later 24.x, or 26.15.0 or newer".
export function nodeRangeWords(range: string): string {
  const words = range.split('||').map((alternative) => alternativeWords(alternative.trim()));
  return words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')}, or ${words[words.length - 1]}`;
}
