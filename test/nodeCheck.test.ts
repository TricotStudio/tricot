import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { nodeTooOld } from '../src/cli/nodeCheck';
import { NODE_RANGE } from '../src/core/nodeFloors';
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
    for (const ok of ['22.24.0', '22.30.1', '24.24.0', 'v24.30.0', '26.15.0', '26.20.0', '27.0.0', '30.1.0', '22.24.0-rc.1']) assert.equal(nodeTooOld(ok), undefined, ok);
  });

  it("asks for the same Node.js as package.json's engines and the lock's", () => {
    const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
    assert.equal(pkg.engines.node, NODE_RANGE);
    const lock = JSON.parse(readFileSync(path.join(root, 'package-lock.json'), 'utf8'));
    assert.equal(lock.packages[''].engines.node, NODE_RANGE);
  });

  it('is all the command loads before it checks, so an old Node reaches the sentence', () => {
    assert.deepEqual(loads('cli/bin.ts'), ['cli/nodeCheck.ts', 'core/nodeFloors.ts']);
  });
});
