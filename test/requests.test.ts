import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { FIRST_QUESTION, firstGoal, firstRunSender, shortTitle } from '../src/core/firstRun';
import { splitQuestion } from '../src/core/mentions';
import {
  cancelRefusal,
  finishRefusal,
  REQUEST_TEXT_LIMIT,
  requestsDigest,
  requestTitle,
} from '../src/core/requests';
import { LIMITS } from '../src/core/schemas/limits';
import { Store } from '../src/core/store';
import type { Actor, Board, ContextRequest } from '../src/core/types';
import { eventsOf } from './tables';
import { removeScratch } from './platform';

const claude: Actor = { kind: 'agent', name: 'Claude' };
const codex: Actor = { kind: 'agent', name: 'Codex' };
const sam: Actor = { kind: 'human', name: 'Sam' };

describe('Request lifecycle rules', () => {
  const board = { canvas: { groups: [{ id: 'g1', title: 'Modules' }] } } as unknown as Board;
  const request = (patch: Partial<ContextRequest>): ContextRequest => ({
    id: 'r1',
    text: 'Get me an architecture view of the project',
    by: sam,
    at: '2026-10-30T10:00:00.000Z',
    status: 'open',
    ...patch,
  });

  it('lets only the agent who took a request finish it', () => {
    const working = request({ status: 'working', takenBy: claude, groupId: 'g1' });
    assert.equal(finishRefusal(board, working, claude), undefined);
    assert.match(finishRefusal(board, working, codex)!, /Claude took "Modules", so only they finish it/);
    assert.match(finishRefusal(board, working, sam)!, /Only the agent who took a request finishes it/);
    assert.match(finishRefusal(board, request({}), claude)!, /Nobody has taken "Architecture view" yet: take it with take_request/);
    assert.match(finishRefusal(board, request({ status: 'done', takenBy: claude }), claude)!, /already done/);
    assert.match(finishRefusal(board, request({ status: 'cancelled' }), claude)!, /was cancelled, so there's nothing to finish/);
  });

  it('lets only people cancel', () => {
    assert.equal(cancelRefusal(sam), undefined);
    assert.match(cancelRefusal(claude)!, /Only people cancel a request; finish it with finish_request instead/);
  });
});

describe('People asking agents on the board context', () => {
  let dir: string;
  let store: Store;
  let boardId: string;

  const board = () => store.getBoard(boardId);
  const lastSummary = () => eventsOf(store, board()).at(-1)!.summary;

  beforeEach(() => {
    dir = mkdtempSync(path.join(os.tmpdir(), 'tricot-requests-'));
    store = new Store(dir);
    store.load();
    boardId = store.createBoard({ title: 'Tricot' }, sam).id;
  });

  afterEach(async () => {
    await store.flush();
    removeScratch(dir);
  });

  it('takes a request from a person, and shows it to agents until one takes it', () => {
    assert.throws(() => store.askAgents(boardId, '   ', sam), /A request must not be empty/);
    assert.throws(() => store.askAgents(boardId, 'x'.repeat(REQUEST_TEXT_LIMIT + 1), sam), /A request is too long \(max 1000000 characters\)/);
    assert.throws(() => store.askAgents(boardId, 'Diagram it', claude), /Only people ask agents on the board context/);

    const request = store.askAgents(boardId, '  Get me an architecture view\n of the project ', sam);
    assert.equal(request.text, 'Get me an architecture view of the project');
    assert.equal(request.status, 'open');
    assert.deepEqual(request.by, sam);
    assert.deepEqual(board().requests, [request]);
    const event = eventsOf(store, board()).at(-1)!;
    assert.equal(event.type, 'request_asked');
    assert.equal(event.itemId, request.id, 'leads to the board context');
    assert.equal(lastSummary(), 'asked agents: "Get me an architecture view of the project"');
    assert.equal(requestsDigest(board()), undefined, 'a digest that no group says the board context in leaves out what is asked there');
  });
});

// What is drawn from a text a person pastes: its title, the first run's goal, the question of a message that opens with a mention. A
// person may paste a document of any length, so each reads the part it needs, once, and the words that are theirs are kept.
describe('What is drawn from a text a person pastes', () => {
  it('titles a request without the words that only ask, and does not stop on a long run of punctuation', () => {
    assert.equal(requestTitle('Get me an architecture view of the project'), 'Architecture view');
    assert.equal(requestTitle('@Claude Diagram the checkout flow, please!', ['Claude']), 'Diagram the checkout flow');
    assert.equal(requestTitle('Sketch the flow for us, thanks, please.'), 'Flow');
    // A run of commas, a request that is all spaces or all asking: read in one pass over the text, in a blink and not in minutes.
    const started = Date.now();
    assert.equal(requestTitle(`Draw it please${','.repeat(200_000)}`), 'It');
    assert.ok(requestTitle(`${' please'.repeat(50_000)}.`).length <= 60, 'cut to a title');
    assert.ok(shortTitle(`${','.repeat(200_000)}x a pricing page`).length <= 100, 'cut to a title');
    assert.equal(splitQuestion(`Why${','.repeat(200_000)}x @Claude explain`, ['Claude']).question, `Why${','.repeat(200_000)}x`);
    assert.ok(Date.now() - started < 20_000, 'in seconds, not minutes');
  });

  it("gives the first run's project the start of what the person wrote as its goal, and starts the thread with all of it", async () => {
    const made: { title: string; goal: string }[] = [];
    const asked: string[] = [];
    const send = (text: string) =>
      firstRunSender({
        createBoard: async (title, goal) => (made.push({ title, goal }), { id: 'b' }),
        startThread: async (_board, body) => (asked.push(body), 't'),
      })(text);
    // A sentence that fits a goal is the goal as it is, a page of them is cut at the end of a sentence, and one long unbroken run at a
    // word, with an ellipsis, and never between the halves of an emoji.
    const sentences = Array.from({ length: 400 }, (_, n) => `Sentence number ${n} says what the work is for.`).join(' ');
    const words = 'plain words and more of them '.repeat(300);
    const emoji = `${'x'.repeat(LIMITS.goal - 2)}😀 and the rest of it`;
    for (const written of ['A pricing page for the Pro plan.', sentences, words, emoji, 'z'.repeat(5_000)]) await send(written);
    assert.deepEqual(asked, ['A pricing page for the Pro plan.', sentences, words, emoji, 'z'.repeat(5_000)].map((text) => `${text.trim()}\n\n${FIRST_QUESTION}`), 'the message is all of it');
    const goals = made.map((board) => board.goal);
    assert.equal(goals[0], 'A pricing page for the Pro plan.');
    assert.ok(goals.slice(1).every((goal) => goal.length <= LIMITS.goal), 'each fits a goal');
    assert.ok(goals[1].endsWith('for.') && sentences.startsWith(goals[1]) && goals[1].length > LIMITS.goal / 2, 'at the end of a sentence');
    assert.ok(words.startsWith(goals[2].slice(0, -1)) && goals[2].endsWith('…') && words[goals[2].length - 1] === ' ', 'at the end of a word');
    assert.ok(goals[3].endsWith('x…') && !/[\uD800-\uDBFF]/.test(goals[3]), 'with no half an emoji');
    assert.equal(goals[4], `${'z'.repeat(LIMITS.goal - 1)}…`);
    assert.equal(firstGoal(`  ${'y'.repeat(LIMITS.goal)}  `), 'y'.repeat(LIMITS.goal), 'trimmed, and whole when it fits');
  });
});
