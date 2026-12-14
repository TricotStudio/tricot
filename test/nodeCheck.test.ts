import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { nodeTooOld } from '../src/cli/nodeCheck';
import { NODE_FLOORS, NODE_NEEDS, NODE_RANGE } from '../src/core/nodeFloors';
import { nodeRangeWords, nodeSatisfies } from '../src/core/nodeRange';
import { loads } from './layersKit';

const root = path.join(import.meta.dirname, '..');

describe('The Node.js check before the command', () => {
  it("says in a sentence that a release below its line's floor is too old, and what to do", () => {
    assert.equal(
      nodeTooOld('22.23.4'),
      "Tricot needs Node.js 22.24.0 or a later 22.x, and this is Node.js 22.23.4, which lacks that release's security fixes. Update Node.js (https://nodejs.org, or your version manager), then run tricot again.",
    );
    // Each line asks for its own floor, and the last for anything newer.
    for (const [old, floor] of [['22.12.0', '22.24.0 or a later 22.x'], ['v24.23.0', '24.24.0 or a later 24.x'], ['26.14.0', '26.15.0 or newer']]) {
      assert.ok(nodeTooOld(old)?.startsWith(`Tricot needs Node.js ${floor}, and this is Node.js ${old.replace(/^v/, '')}, which lacks`), old);
    }
  });

  it('names the three choices for a line that has no floor', () => {
    assert.equal(
      nodeTooOld('25.9.0'),
      'Tricot needs Node.js 22.24.0 or a later 22.x, 24.24.0 or a later 24.x, or 26.15.0 or newer, and this is Node.js 25.9.0, which no longer gets security fixes. Install one of those (https://nodejs.org, or your version manager), then run tricot again.',
    );
    for (const odd of ['20.11.1', '23.11.0', 'v18.20.4']) assert.match(nodeTooOld(odd) ?? '', /^Tricot needs Node\.js 22\.24\.0 or a later 22\.x, 24\.24\.0 or a later 24\.x, or 26\.15\.0 or newer, and this is /, odd);
  });

  it('refuses a release below its line, and the lines below 22 and the odd ones', () => {
    for (const no of ['20.11.1', '22.12.0', '22.23.4', 'v22.5.1', '23.11.0', '24.23.0', '25.9.0', '26.14.0', '18.20.4']) assert.ok(nodeTooOld(no), no);
  });

  it("lets each line's floor and anything above it through, and every later line", () => {
    for (const ok of ['22.24.0', '22.30.1', '24.24.0', 'v24.30.0', '26.15.0', '26.20.0', '27.0.0', '30.1.0']) assert.equal(nodeTooOld(ok), undefined, ok);
  });

  it("holds a pre-release to the range, as npm does: one of a floor is under it, and none is a release", () => {
    // A pre-release comes before the release its numbers name, so before every floor.
    for (const [under, line] of [['22.24.0-rc.1', '22.24.0 or a later 22.x'], ['24.24.0-pre', '24.24.0 or a later 24.x'], ['26.15.0-pre', '26.15.0 or newer'], ['v26.15.0-nightly20261214abc', '26.15.0 or newer']]) {
      assert.ok(nodeTooOld(under)?.startsWith(`Tricot needs Node.js ${line}, and this is Node.js ${under.replace(/^v/, '')}, which lacks`), under);
    }
    // Above a floor or on a later line, a pre-release is still in no range that names none.
    for (const pre of ['22.30.0-rc.1', '24.99.0-rc.2', '26.20.0-pre', '27.0.0-rc.1']) assert.match(nodeTooOld(pre) ?? '', /a pre-release, and only a release of one of those counts/, pre);
    // Whatever the check says agrees with the range engines holds.
    for (const version of ['22.24.0', '22.24.0-rc.1', '22.23.9', '24.24.0', '24.30.2-pre', '25.0.0', '26.15.0', '26.15.0-pre', '27.0.0', '27.0.0-rc.1', '16.0.0']) {
      assert.equal(nodeTooOld(version) === undefined, nodeSatisfies(version, NODE_RANGE), version);
    }
  });

  it("asks for the same Node.js as package.json's engines and the lock's", () => {
    const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
    assert.equal(pkg.engines.node, NODE_RANGE);
    const lock = JSON.parse(readFileSync(path.join(root, 'package-lock.json'), 'utf8'));
    assert.equal(lock.packages[''].engines.node, NODE_RANGE);
  });

  it('is all the command loads before it checks, so an old Node reaches the sentence', () => {
    assert.deepEqual(loads('cli/bin.ts'), ['cli/nodeCheck.ts', 'core/nodeFloors.ts', 'core/nodeRange.ts']);
  });
});

// A release's own `engines.node` is judged by the same code, so it says what npm would.
describe('An engines.node range', () => {
  it('holds a version as npm does: alternatives, comparators, ^, ~, partial versions, and no pre-release', () => {
    const cases: [string, string, boolean][] = [
      ['22.24.0', '^22.24.0 || ^24.24.0 || >=26.15.0', true],
      ['22.23.4', '^22.24.0 || ^24.24.0 || >=26.15.0', false],
      ['23.9.0', '^22.24.0 || ^24.24.0 || >=26.15.0', false],
      ['24.30.0', '^22.24.0 || ^24.24.0 || >=26.15.0', true],
      ['26.14.9', '^22.24.0 || ^24.24.0 || >=26.15.0', false],
      ['40.0.0', '^22.24.0 || ^24.24.0 || >=26.15.0', true],
      ['22.30.0', '^22.24.0', true],
      ['23.0.0', '^22.24.0', false],
      ['0.2.5', '^0.2.3', true],
      ['0.3.0', '^0.2.3', false],
      ['0.0.4', '^0.0.3', false],
      ['22.24.9', '~22.24.0', true],
      ['22.25.0', '~22.24.0', false],
      ['22.3.0', '22', true],
      ['23.0.0', '22.x', false],
      ['9.9.9', '*', true],
      ['9.9.9', '', true],
      ['22.13.0', '>=22.13.0 <25', true],
      ['25.0.0', '>=22.13.0 <25', false],
      ['25.0.0', '>= 22.13.0 < 25', false],
      ['22.13.0', '>22.13.0', false],
      ['22.13.9', '>22.13', false],
      ['22.14.0', '>22.13', true],
      ['22.13.9', '<=22.13', true],
      ['22.14.0', '<=22.13', false],
      ['22.13.0', '=22.13.0', true],
      ['22.13.1', '22.13.0', false],
      ['v22.13.0', '22.13.0', true],
      // A pre-release is in no range that names none, whatever its numbers.
      ['22.24.0-rc.1', '^22.24.0', false],
      ['22.30.0-rc.1', '^22.24.0', false],
      ['27.0.0-pre', '>=26.15.0', false],
      ['9.9.9-x', '*', false],
    ];
    for (const [version, range, held] of cases) assert.equal(nodeSatisfies(version, range), held, `${version} in ${range}`);
  });

  it("doesn't judge a range it doesn't read, and a version that isn't one is in none", () => {
    for (const range of ['22.0.0 - 24.0.0', '>=22.0.0-0', 'lts/*', '^22.24.0 || not a range', '>=a.b.c']) assert.equal(nodeSatisfies('22.24.0', range), undefined, range);
    assert.equal(nodeSatisfies('twenty-two', '^22.24.0'), false);
    assert.equal(nodeSatisfies('', '*'), false);
  });

  it("says a range in words, the floors' as the check does", () => {
    assert.equal(nodeRangeWords(NODE_RANGE), NODE_NEEDS);
    assert.equal(nodeRangeWords('^24.30.0 || >=26.20.1'), '24.30.0 or a later 24.x, or 26.20.1 or newer');
    assert.equal(nodeRangeWords('>=22.13.0 <25'), '>=22.13.0 <25', 'as written, for a range it has no words for');
  });
});

// YAML can't import NODE_FLOORS, so each workflow repeats a floor by hand: the
// Node.js a job sets up is one the command runs on, and CI tests every line.
describe('The workflows', () => {
  const dir = path.join(root, '.github', 'workflows');
  const workflows = readdirSync(dir).filter((name) => /\.ya?ml$/.test(name));
  const named = (name: string) =>
    [...readFileSync(path.join(dir, name), 'utf8').matchAll(/^\s*(?:-\s+)?node-version:\s*['"]?([^'"\s#]+)['"]?/gm)].map((match) => match[1]).filter((version) => !version.includes('${{'));

  it("set up only a Node.js the command runs on: every node-version's lowest release is in the floors' range", () => {
    const all = workflows.flatMap((name) => named(name).map((version) => ({ name, version })));
    assert.ok(all.length >= 4, 'reads the node-version lines of every workflow');
    for (const { name, version } of all) {
      const lowest = /^[\^~>=v]*(\d+\.\d+\.\d+)$/.exec(version)?.[1];
      assert.ok(lowest, `${name}: node-version ${version} is a range this reads: ^<major>.<minor>.<patch>, never a line alone`);
      assert.equal(nodeSatisfies(lowest, NODE_RANGE), true, `${name}: node-version ${version} starts below a floor in src/core/nodeFloors.ts`);
    }
  });

  it('test every line at its floor', () => {
    const ci = named('ci.yml');
    for (const floor of NODE_FLOORS) assert.ok(ci.includes(`^${floor}`), `ci.yml has no job on ^${floor}`);
    const lines = new Set(NODE_FLOORS.map((floor) => floor.split('.')[0]));
    const matrix = /^\s*node:\s*\[([^\]]*)\]/m.exec(readFileSync(path.join(dir, 'ci.yml'), 'utf8'))?.[1].split(',').map((line) => line.replace(/['"\s]/g, ''));
    assert.deepEqual(new Set(matrix), lines, "ci.yml's matrix runs one job for each line of NODE_FLOORS");
  });
});
