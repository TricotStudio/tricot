import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it, mock } from 'node:test';
import { useBoardCards } from '../src/core/cards';
import { atOnce, cleanRule, roleRule, ruleKeyOf, subagentWords } from '../src/core/agentRules';
import { findAgent } from '../src/core/agents/registry';
import { answersForYou, commentsForYou } from '../src/core/bell';
import { askedOn, conversationWaitingOn, inConversation, threadGroups, threadOpensOn, threadsWaitingOn, threadView, waitingAt, waitsOnYou } from '../src/core/threadList';
import { eventPlace } from '../src/core/eventPlace';
import { concernsAgent } from '../src/core/concerns';
import { deliveryOf, newRepliesTo } from '../src/core/delivery';
import { saidMark } from '../src/core/agentTalk';
import { childrenOf, parentOf, peersOf, peopleAbove, sentOnBy } from '../src/core/lineage';
import { ownerNews } from '../src/core/ownerNews';
import { QUOTE_LIMIT, whole } from '../src/core/answering';
import { clip } from '../src/core/format';
import { openWorkDigest, pictureLines, STEER_RULE, threadEventLine, threadWaiting } from '../src/core/threads';
import { saidTo, stillAsks, TALK_KINDS, talkOf } from '../src/core/talkKinds';
import { threadChat } from '../src/core/chatStream';
import { answeringCoordinator, coordinatorOf, maySay, whoAnswers } from '../src/core/whoAnswers';
import { doorNote } from '../src/core/doors';
import type { Told } from '../src/core/words';
import { askedOwner, launchedAs, launchesOn, launchRole, launchRoom } from '../src/core/launches';
import { CLOSE_AFTER_DELETE_MS, CLOSE_SUMMARY_LIMIT, CLOSE_WAIT_MS, closeStands, closeSummaryOf, handsOut, LEAD_WORDS, PAIRINGS_AT_ONCE, pairingName, pairingThread, QUIET_CLOSE_MS, ROLE_KINDS, roleOf, roleUrl, sessionSince, type RoleKind } from '../src/core/roles';
import { wakes as wakesSchema } from '../src/core/schemas';
import { CLOSE_LISTS, hearsOf } from '../src/core/wakeWire';
import { pictureWhere } from '../src/server/mcp/session';
import { seatTools, steerOwner } from '../src/server/mcp/tools/roles';
import type { ToolContext } from '../src/server/mcp/tools/context';
import { PAIRING_IDLE_MS, type PairingSession } from '../src/core/pairing';
import { DONE_WAIT_MS, PAIRING_LEAVE_MS, PairingSessions } from '../src/server/pairing';
import { Leads, leadsFile, RESUME_MS } from '../src/server/leads';
import { Presence, type AgentPresence } from '../src/server/presence';
import { heldBy } from '../src/server/wakes';
import { closeTakenBack, closeWrapUp, closesWaiting, ownerStanding, WrapUps, type WrapUp } from '../src/server/sessions';
import { Steps, type StepInput } from '../src/server/steps';
import { Store } from '../src/core/store';
import { liveAgents, liveState, liveWords, reachedByAny } from '../src/core/liveAgents';
import { answeredWords, askedWhileWaiting, homeRelays, homeRows, homeSaid, ownedThreads, relayStack, relayWords, repliable, threadTone, verdictWords, type Relay } from '../src/core/homeConversation';
import { choosable, homeStream } from '../src/cli/switcher/homeStream';
import { Line } from '../src/cli/switcher/threadsLine';
import { bodyRows } from '../src/cli/switcher/chatMarkdown';
import { carriesOn, homeLines, REVIEW_HINT, rhythm, type Colours, type Look } from '../src/cli/switcher/homeView';
import { ink } from '../src/cli/switcher/palette';
import type { Part } from '../src/cli/switcher/tabView';
import { AgentScreen } from '../src/cli/switcher/screen';
import { ThreadsTab } from '../src/cli/switcher/threadsTab';
import { spacingFor } from '../src/cli/switcher/threadsView';
import { boardKey, type Actor, type Board, type BoardEvent, type Thread, type ThreadMessage } from '../src/core/types';
import { askableCards } from './madeUpAsked';
import { removeScratch, WINDOWS } from './platform';
import { threadsServer, type ThreadsServer, type ToolResult } from './threadsServer';
import type { Client } from '@modelcontextprotocol/sdk/client/index.js';
import type { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { ToolListChangedNotificationSchema } from '@modelcontextprotocol/sdk/types.js';

// A picture, as a person pastes one into a chat bar to send with their message.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

// The kinds of card these tests' boards hold, as a part registers them (core/cards.ts): made up, as nothing here is a part's.
before(() => {
  useBoardCards(askableCards());
});

// Two agents and a person talking in threads, over MCP and REST.
describe('Threads over MCP and REST', () => {
  let server: ThreadsServer;
  let store: Store;
  const { callText, request } = {
    callText: (...args: Parameters<ThreadsServer['callText']>) => server.callText(...args),
    request: (...args: Parameters<ThreadsServer['request']>) => server.request(...args),
  };

  before(async () => {
    server = await threadsServer();
    store = server.store;
  });

  after(async () => {
    await server.stop();
  });

  it('lets a person start a thread over REST and an agent hear it, read it and reply', async () => {
    const boardId = (await request('POST', '/boards', { actor: 'Sam', title: 'Desktop app' })).json.id as string;
    await callText('Claude', 'get_board', { board_id: boardId });
    const since = store.getBoard(boardId).seq;
    const started = await request('POST', `/boards/${boardId}/threads`, { actor: 'Sam', body: 'Can we bundle Pi in the app?' });
    assert.equal(started.status, 201);
    const threadId = started.json.id as string;
    assert.equal(started.json.title, 'Can we bundle Pi in the app?');

    const heard = await callText('Claude', 'wait_for_updates', { board_id: boardId, since, timeout_seconds: 1 });
    const anyAgent = `For any agent: the first to reply answers, with reply_in_thread(thread_id: ${threadId}).`;
    assert.ok(heard.includes(`Sam (human) started thread "Can we bundle Pi in the app?" [thread id: ${threadId}]: "Can we bundle Pi in the app?". ${anyAgent}`), heard);
    assert.ok(!heard.includes('Sam wrote in thread'), 'what waits on an agent leaves out what the update above gave');

    const read = await callText('Claude', 'get_thread', { thread_id: threadId });
    assert.match(read, new RegExp(`^# Thread "Can we bundle Pi in the app\\?" \\[thread id: ${threadId}\\]\\nStarted by Sam \\(human\\)`));
    assert.match(read, /It waits on an agent: the first to reply answers, with reply_in_thread/);
    assert.match(read, /## Messages \(1\)\n- Sam \(human\) at \S+ \[message id: \w+\]: Can we bundle Pi in the app\?/);

    const replied = await callText('Claude', 'reply_in_thread', { thread_id: threadId, body: 'Yes: Pi is MIT. Logins are the catch; posted #1.' });
    assert.match(replied, /^Replied in thread "Can we bundle Pi in the app\?" \(2 messages\)\. People see it in the thread\./);
    assert.doesNotMatch(await callText('Codex', 'get_board', { board_id: boardId }), /Sam wrote in thread/, 'answered by the first to reply');

    const listed = await request('GET', `/boards/${boardId}/threads`);
    assert.equal(listed.json.length, 1);
    const got = await request('GET', `/threads/${threadId}`);
    assert.deepEqual(got.json.messages.map((m: { author: Actor }) => m.author.name), ['Sam', 'Claude']);
    const posted = await request('POST', `/threads/${threadId}/messages`, { actor: 'Sam', body: '@Codex can you check the licence too?' });
    assert.equal(posted.status, 200);
    assert.deepEqual(posted.json.messages.at(-1).mentions, ['Codex']);
    assert.equal((await request('GET', '/threads/nope')).status, 404);
    assert.equal((await request('POST', '/threads/nope/messages', { actor: 'Sam', body: 'Hi' })).status, 404);
    assert.equal((await request('POST', `/boards/${boardId}/threads`, { actor: 'Sam', body: ' ' })).status, 400);

    // Pictures a person pasted into the chat bar: each uploaded first (routes.uploadAsset), the message carries their ids,
    // and an agent reads each as a file it can open, on a line under the message.
    const [shot, menu] = [store.saveAsset(PNG), store.saveAsset(PNG)];
    const file = store.assetPath(shot)!;
    assert.ok(path.isAbsolute(file) && existsSync(file), file);
    // Only an id shaped as an upload's is a file to open: no other text a message holds becomes a path, in the data
    // folder or out of it, whatever says where pictures are.
    for (const id of ['..', '../../lock.json', '.', '', 'notes.txt']) assert.equal(store.assetPath(id), undefined, id);
    assert.deepEqual(pictureLines({ id: 'm', images: ['..', shot, '../x.png'] }, (id) => `/anywhere/${id}`), [`  Image: /anywhere/${shot}`]);
    // A board on the network may have agents on other computers, which have no such file: they are told its address too.
    assert.equal(pictureWhere(store, { allowFilePaths: true, address: 'http://127.0.0.1:4545' })(shot), file);
    assert.equal(pictureWhere(store, { allowFilePaths: false, address: 'http://10.0.0.5:4545' })(shot), `${file} (from another computer: http://10.0.0.5:4545/api/assets/${shot}, with your Tricot token)`);
    const sinceShot = store.getBoard(boardId).seq;
    const withShot = await request('POST', `/boards/${boardId}/threads`, { actor: 'Sam', body: 'The dialog looks off', images: [shot] });
    assert.equal(withShot.status, 201);
    const shotThread = withShot.json.id as string;
    assert.deepEqual(withShot.json.messages[0].images, [shot]);
    const heardShot = await callText('Claude', 'wait_for_updates', { board_id: boardId, since: sinceShot, timeout_seconds: 1 });
    assert.ok(heardShot.includes(`[thread id: ${shotThread}]: "The dialog looks off". For any agent: the first to reply answers, with reply_in_thread(thread_id: ${shotThread}).\n  Image: ${file}`), heardShot);
    const readShot = await callText('Claude', 'get_thread', { thread_id: shotThread });
    assert.match(readShot, /\[message id: \w+\]: The dialog looks off\n {2}Image: (.+)\n/);
    assert.equal(/\]: The dialog looks off\n {2}Image: (.+)/.exec(readShot)![1], file);
    const both = await request('POST', `/threads/${shotThread}/messages`, { actor: 'Sam', body: 'And the menu', images: [menu, shot] });
    assert.equal(both.status, 200);
    assert.deepEqual(both.json.messages.at(-1).images, [menu, shot], 'in the order pasted');
    // An agent that meets the first only as what came before the latest still reads where its picture is.
    const fresh = await callText('Codex', 'get_board', { board_id: boardId });
    assert.ok(fresh.includes(`: "The dialog looks off"\n    Image: ${file}`), fresh);
    // Refused, and nothing posted: an id no upload saved, one that isn't an asset's, and more than a message carries.
    const unknown = await request('POST', `/threads/${shotThread}/messages`, { actor: 'Sam', body: 'This one', images: ['aaaaaaaaaaaa.png'] });
    assert.equal(unknown.status, 400);
    assert.match(unknown.json.error, /^No picture "aaaaaaaaaaaa\.png" was uploaded here/);
    assert.equal((await request('POST', `/boards/${boardId}/threads`, { actor: 'Sam', body: 'Look', images: ['../../lock.json'] })).status, 400);
    assert.equal((await request('POST', `/threads/${shotThread}/messages`, { actor: 'Sam', body: 'All', images: Array(7).fill(shot) })).status, 400);
    assert.equal(store.getThread(shotThread).thread.messages.length, 2);

    // A doc pasted in is kept whole, far past what a message once held. An agent's update quotes the first QUOTE_LIMIT
    // characters of it and says where the rest is (core/answering.ts), where a message at the limit reads as it always did.
    const doc = Array.from({ length: 2_000 }, (_, n) => `Line ${n} of a pasted doc.`).join('\n');
    const sinceDoc = store.getBoard(boardId).seq;
    const pasted = await request('POST', `/boards/${boardId}/threads`, { actor: 'Sam', body: doc });
    assert.deepEqual([pasted.status, pasted.json.messages[0].body.length], [201, doc.length]);
    const heardDoc = await callText('Claude', 'wait_for_updates', { board_id: boardId, since: sinceDoc, timeout_seconds: 1 });
    assert.ok(heardDoc.includes(`: ${whole(doc, 'get_thread')}. For any agent`), 'the update quotes it cut');
    assert.match(heardDoc, /\(cut here: 20,000 of \d\d,\d{3} characters; the text goes on, and is read in full with get_thread\)\./);
    assert.ok(!heardDoc.includes(`Line ${doc.split('\n').length - 1} of a pasted doc`), 'and not what follows the cut');
    assert.equal(whole('x'.repeat(QUOTE_LIMIT)), `"${'x'.repeat(QUOTE_LIMIT)}"`, 'a message at the limit is quoted whole, with no pointer');
    assert.ok((await callText('Claude', 'get_thread', { thread_id: pasted.json.id })).includes(`Line ${doc.split('\n').length - 1} of a pasted doc.`), 'get_thread gives all of it');

    // A message of nothing but mentions is read once and not once for each: 120,000 of them, a megabyte, are titled, posted and
    // quoted to an agent as the words after them, where reading the rest of the text for every mention took minutes
    // (core/mentions.ts leadingMentions). The bound is generous: this takes well under a second.
    const flood = `${'@Claude '.repeat(120_000)}then look at the dialog`;
    const sinceFlood = store.getBoard(boardId).seq;
    const startedFlood = Date.now();
    const flooded = await request('POST', `/boards/${boardId}/threads`, { actor: 'Sam', body: flood });
    assert.deepEqual([flooded.status, flooded.json.title], [201, 'Then look at the dialog']);
    const heardFlood = await callText('Claude', 'wait_for_updates', { board_id: boardId, since: sinceFlood, timeout_seconds: 1 });
    assert.ok(heardFlood.includes(': "then look at the dialog"'), 'the words after the mentions');
    assert.ok(!heardFlood.includes('@Claude @Claude'), 'and not the mentions');
    assert.ok(Date.now() - startedFlood < 20_000, 'in seconds, not minutes');

    // A text held to a limit is never cut between the two halves of an emoji, which a plain slice leaves as half a character:
    // a line the terminal takes, a summary, and any text clipped.
    const half = (text: string) => /[\uD800-\uDBFF]$/.test(text);
    const emoji = closeSummaryOf({ body: `${'x'.repeat(CLOSE_SUMMARY_LIMIT - 2)}😀 and the rest` });
    assert.deepEqual([half(emoji.slice(0, -1)), emoji.length], [false, CLOSE_SUMMARY_LIMIT - 1]);
    assert.equal(clip(`${'x'.repeat(498)}😀${'y'.repeat(50)}`, 500), `${'x'.repeat(498)}…`);
    const typed = new Line(5);
    typed.set('abcd😀');
    assert.deepEqual([typed.text, typed.cursor], ['abcd', 4]);
  });

  // An agent shows on the board as what it is, though its address borrowed another agent's name (core/agents/registry.ts
  // sessionAgentName), and a thread a person starts over a page goes to the page's agent only while it is on the board, as
  // the chat bar names it (core/whoAnswers.ts).
  it("names an agent by its own client when its address borrowed another's, and sends a page's thread to who is on the board", async () => {
    const boardId = (await request('POST', '/boards', { actor: 'Sam', title: 'Work laptop' })).json.id as string;
    const pageBy = async (client: Client, title: string) => {
      const made = (await client.callTool({ name: 'add_page', arguments: { board_id: boardId, title } })) as ToolResult;
      return store.getPage(/\[page id: (\w+)\]/.exec(made.content[0].text)![1]).page;
    };
    const omp = { name: 'omp-coding-agent', version: '18.0.0' };
    const page = await pageBy(await server.connect('agent=Claude', omp), 'Sign-up flow');
    assert.equal(page.agent?.name, 'OMP', "OMP through Claude Code's entry shows as OMP");
    assert.equal((await pageBy(await server.connect('agent=Reviewer', omp), 'Review')).agent?.name, 'Reviewer', 'a name of its own is kept');
    const over = (await request('POST', `/boards/${boardId}/threads`, { actor: 'Sam', body: 'Shorter?', pageId: page.id })).json as Thread;
    assert.equal(over.lens?.agent, 'OMP', "the page's agent, on the board");
    const gone = store.addPage(boardId, 'Old notes', { kind: 'agent', name: 'Gone' });
    const overGone = (await request('POST', `/boards/${boardId}/threads`, { actor: 'Sam', body: 'Still right?', pageId: gone.id })).json as Thread;
    assert.equal(overGone.lens?.agent, undefined, "not the page's agent once it has gone: an agent on the board takes it");
  });

  // core/roles.ts: the coordinator takes the chat bar's threads and sends work on; the thread's owner hears what is said
  // there, says where its work stands, and the coordinator hears when it is done.
  it("lets a coordinator take the chat bar's threads and send work on to a thread an orchestrator owns", async () => {
    const boardId = (await request('POST', '/boards', { actor: 'Sam', title: 'Shop' })).json.id as string;
    const said = async (client: Client, name: string, args: Record<string, unknown>) => {
      const result = (await client.callTool({ name, arguments: args })) as ToolResult;
      assert.ok(!result.isError, `${name} failed: ${result.content[0]?.text}`);
      return result.content.map((c) => c.text).join('\n');
    };
    const coordinator = await server.connect('agent=Router&role=coordinator');
    await said(coordinator, 'get_board', { board_id: boardId });
    await callText('Claude', 'get_board', { board_id: boardId });
    const asked = (await request('POST', `/boards/${boardId}/threads`, { actor: 'Sam', body: 'Fix sign-in on mobile.', door: 'canvas' })).json as Thread;
    assert.equal(asked.owner, 'Router', "a thread a person starts from a chat bar is the coordinator's");
    const named = (await request('POST', `/boards/${boardId}/threads`, { actor: 'Sam', body: '@Claude what is this page?', door: 'canvas' })).json as Thread;
    assert.equal(named.owner, undefined, 'one that @-mentions an agent is for that agent');
    // Each agent Tricot starts coordinates: one @-mentioned takes the thread, and one that mentions none goes to the one seen last.
    const second = await server.connect('agent=Cody&role=coordinator');
    await said(second, 'get_board', { board_id: boardId });
    const toCody = (await request('POST', `/boards/${boardId}/threads`, { actor: 'Sam', body: '@Cody shorten the welcome email.', door: 'canvas' })).json as Thread;
    assert.equal(toCody.owner, 'Cody');
    await said(coordinator, 'get_board', { board_id: boardId });
    const toLast = (await request('POST', `/boards/${boardId}/threads`, { actor: 'Sam', body: 'Rename the board.', door: 'canvas' })).json as Thread;
    assert.equal(toLast.owner, 'Router', 'the coordinator seen last');
    assert.ok((await said(coordinator, 'get_thread', { thread_id: toLast.id })).includes(`It's yours as the board's coordinator: answer a question here, but send anything that is work on with route_to_thread(thread_id: ${toLast.id})`), "told so of its own quick question");

    const message = asked.messages[0].id;
    const started = await said(coordinator, 'route_to_thread', { thread_id: asked.id, message_id: message, title: 'Sign-in on mobile', brief: 'The button hides under the keyboard.', agent: 'claude' });
    const work = store.getBoard(boardId).threads!.find((t) => t.title === 'Sign-in on mobile')!;
    assert.deepEqual([work.owner, work.status, work.launch], ['Claude · Sign-in on mobile', 'working', 'claude']);
    assert.match(started, /^Started thread "Sign-in on mobile" \[thread id: \S+\] for Claude · Sign-in on mobile, whom Tricot starts/);
    assert.equal(work.messages[0].body, 'Sam asked in "Fix sign-in on mobile.":\n\n> Fix sign-in on mobile.\n\nThe button hides under the keyboard.');
    assert.deepEqual(store.getThread(asked.id).thread.messages.at(-1)!.sent, { threadId: work.id, messageId: message }, 'where it was asked, the coordinator says where it went');
    assert.deepEqual(launchesOn(store.getBoard(boardId), () => false), [{ thread: work.id, title: work.title, name: work.owner, agent: 'claude', role: 'orchestrator' }], 'new work its owner never came to waits its turn: no word waits for it yet');
    assert.deepEqual(launchesOn(store.getBoard(boardId), (name) => name === work.owner), [], 'none while its owner is on the board');
    // Started again on the session it had for the thread, where its agent keeps one, it is told only to answer what is new.
    assert.equal(
      launchRole(launchesOn(store.getBoard(boardId), () => false)[0], undefined, true).message,
      `Tricot restarted, and you are still the owner of the Tricot thread "Sign-in on mobile" [thread id: ${work.id}]: read it with get_thread, and answer what is new there.`,
    );
    // The board asks a terminal holding a coordinator of the owner's kind, and no other, to start it (server/wakes.ts):
    // Router is a Claude in one terminal, Cody a Codex in another; a terminal that holds no coordinator starts none.
    const presence = new Presence(() => {});
    const key = boardKey(store.getBoard(boardId));
    presence.started('Router', { tool: 'claude', role: { kind: 'coordinator' } });
    presence.started('Cody', { tool: 'codex', role: { kind: 'coordinator' } });
    presence.seen(key, 'Router');
    presence.seen(key, 'Cody');
    const holding = (holder: string, name: string, now = Date.now()) => heldBy(store, presence, store.getBoard(boardId), holder, [{ name, asleep: true, at: Date.now() }], [], now);
    assert.deepEqual(holding('terminal-one', 'Router').launches?.map((l) => l.name), [work.owner], "the Claude coordinator's terminal starts a Claude owner");
    // Its first message names its coordinator: Router, its parent, which sent it the work, though Cody was seen since
    // (#21, #27).
    const launched = holding('terminal-one', 'Router').launches![0];
    assert.equal(launched.parent, 'Router');
    assert.match(launchRole(launched).message, /end with set_thread_status\. Your coordinator is Router, the agent that sent you this work: tell it findings other work needs with tell_coordinator, and ask it what people needn't answer with ask_coordinator\.$/);
    assert.match(launchRole(launched, undefined, true).message, /answer what is new there\. Your coordinator is Router, the agent that sent you this work\.$/);
    // On the wire (core/wakeWire.ts), a launch names the role it starts as beside `pairing`, which older terminals read,
    // and carries the board's words for what its owner reads first, fresh or carrying on, which the terminal says in place
    // of its own: a change to them reaches owners before their terminal updates. It says when the board asked for it,
    // which the terminal puts on its session's address beside its role. From an older board, with none of these, or
    // naming a role the terminal can't start, it starts as `pairing` says, in the terminal's own words, its session's
    // start when it connects.
    assert.deepEqual([launched.role, launched.brief, launched.resumedBrief], ['orchestrator', launchRole(launched).message, launchRole(launched, undefined, true).message]);
    const stamped = holding('terminal-one', 'Router', 1_700_000_000_000).launches![0];
    assert.deepEqual([stamped.at, launchRole(stamped).role], [1_700_000_000_000, { kind: 'orchestrator', thread: work.id, launched: 1_700_000_000_000 }]);
    const worded = { ...launched, brief: 'Read the thread first.', resumedBrief: 'Read what is new.' };
    assert.deepEqual([launchRole(worded, 'Run your scouts on haiku.').message, launchRole(worded, undefined, true).message], ['Read the thread first. Run your scouts on haiku.', 'Read what is new.']);
    const { role: _role, brief: _brief, resumedBrief: _resumed, at: _at, ...older } = launched;
    assert.deepEqual(launchRole(older), { ...launchRole(launched), role: { kind: 'orchestrator', thread: work.id } }, "an older board's launch starts the same, in the terminal's own words");
    const pairs = { person: 'Sam', page: 'pg_1' };
    assert.deepEqual(
      [launchedAs({ role: 'pairing' }), launchedAs({ role: 'chef', pairing: pairs }), launchedAs({ role: 'coordinator' }), launchedAs({ pairing: pairs })].map((role) => role.kind),
      ['pairing', 'pairing', 'orchestrator', 'pairing'],
    );
    assert.equal(holding('terminal-two', 'Cody').launches, undefined, "the Codex coordinator's terminal leaves it alone");
    assert.equal(holding('terminal-three', 'Claude').launches, undefined, 'a terminal that holds no coordinator starts none');
    presence.close();
    const twice = (await coordinator.callTool({ name: 'route_to_thread', arguments: { thread_id: asked.id, message_id: message, to_thread_id: named.id } })) as ToolResult;
    assert.match(twice.content[0].text, /was sent on already, to thread "Sign-in on mobile"/);
    // Until a session of its owner's name is on the board, the coordinator's open work marks it not running and says
    // what to do with it (#29); once it is, the open work reads as before (below).
    assert.equal(
      (await said(coordinator, 'get_board', { board_id: boardId })).split('\n\n').find((part) => part.startsWith('## Open work')),
      [
        '## Open work (1)',
        "The work handed out and not done: each owner's open asks first, then the latest tells and steers. Answer an open ask with steer_thread. A thread marked not running has no session of its owner on the board: close it with close_thread if its work is over, or restart it with restart_thread.",
        `- thread "Sign-in on mobile" [thread id: ${work.id}] · Claude · Sign-in on mobile, at work · not running`,
      ].join('\n'),
    );

    // Its owner hears a person's plain message there, and another agent's; no one else does.
    const owner = await server.connect(`agent=${encodeURIComponent(work.owner!)}&role=orchestrator&thread=${work.id}`);
    await said(owner, 'get_thread', { thread_id: work.id });
    const latest = () => store.eventsSince(boardId, store.getBoard(boardId).seq - 1).at(-1)!;
    await request('POST', `/threads/${work.id}/messages`, { actor: 'Sam', body: 'Tablets too.' });
    const reply = latest();
    assert.equal(concernsAgent(reply, store.getBoard(boardId), work.owner!), true);
    assert.equal(concernsAgent(reply, store.getBoard(boardId), 'Codex'), false);

    // Its owner tells the coordinator a finding or asks it a question, and the coordinator steers it (#18, #20;
    // core/agentTalk.ts): each is kept in the owner's thread, marked, for the one agent it is said to, which it wakes,
    // and counts towards the loop guard (#22). The fifth in a row is held: it wakes no one and the work waits on Sam,
    // whose word sets it back to work and lets the talk carry on.
    const ownerAgent: Actor = { kind: 'agent', name: work.owner! };
    const router: Actor = { kind: 'agent', name: 'Router' };
    const mark = (by: Actor, body: string, said: 'tell' | 'ask' | 'steer', files?: string[]) =>
      store.postMarked(work.id, body, by, { said, for: by === router ? work.owner! : 'Router', ...(files && { files }) }).messages.at(-1)!;
    const wakesRouter = (since: number) => {
      const wakes = new Presence(() => {});
      const due = heldBy(store, wakes, store.getBoard(boardId), 'terminal-one', [{ name: 'Router', asleep: true, at: Date.now(), since }], []).agents[0]?.due;
      wakes.close();
      return due;
    };
    const beforeTell = store.getBoard(boardId).seq;
    const told = mark(ownerAgent, 'The button sits under a fixed footer.', 'tell', ['src/footer.css', ' src/signin.tsx ', 'src/footer.css']);
    assert.deepEqual([told.said, told.mentions, told.files, told.held], ['tell', ['Router'], ['src/footer.css', 'src/signin.tsx'], undefined], 'a tell is for the coordinator, and keeps the files it touches');
    assert.deepEqual([concernsAgent(latest(), store.getBoard(boardId), 'Router'), concernsAgent(latest(), store.getBoard(boardId), 'Codex'), latest().summary], [true, false, 'told Router in thread "Sign-in on mobile": "The button sits under a fixed footer."']);
    assert.equal(wakesRouter(beforeTell), latest().seq, 'it wakes the coordinator');
    assert.throws(() => store.postMarked(work.id, 'Over to you.', router, { said: 'tell', for: 'Codex' }), /only its owner makes a tell there/);
    assert.throws(() => store.postMarked(work.id, 'Which footer?', ownerAgent, { said: 'ask', for: 'Router', files: ['src/footer.css'] }), /Only a tell names the files it touches/);
    assert.throws(() => store.postMarked(work.id, 'Try the footer.', router, { said: 'steer', for: 'Codex' }), /is Claude · Sign-in on mobile's: a steer there is for its owner\./);
    assert.throws(() => store.postMarked(work.id, 'Over here.', ownerAgent, { said: 'shout' as 'tell', for: 'Router' }), /A marked message is a tell, an ask, a steer, a close or a restart, not "shout"\./);
    const steered = mark(router, 'Check small phones first.', 'steer');
    assert.deepEqual([steered.said, steered.mentions, concernsAgent(latest(), store.getBoard(boardId), work.owner!)], ['steer', [work.owner], true], 'a steer is for the owner');
    mark(ownerAgent, 'Is the footer meant to stay fixed?', 'ask');
    mark(router, 'Yes: it holds the checkout total.', 'steer');
    const beforeHeld = store.getBoard(boardId).seq;
    const held = mark(ownerAgent, 'Then the button moves above it.', 'tell');
    assert.equal(held.held, 5, 'the fifth message between agents in a row since Sam wrote is held');
    const heldEvents = store.eventsSince(boardId, beforeHeld);
    assert.deepEqual(heldEvents.map((e) => [e.type, Boolean(e.held)]), [['thread_replied', true], ['thread_status_changed', false]]);
    assert.equal(store.getThread(work.id).thread.status, 'needs-you', 'the work waits on Sam');
    assert.deepEqual([concernsAgent(heldEvents[0], store.getBoard(boardId), 'Router'), wakesRouter(beforeHeld)], [false, undefined], 'and wakes no one');
    await request('POST', `/threads/${work.id}/messages`, { actor: 'Sam', body: 'Fine by me, go on.' });
    assert.equal(store.getThread(work.id).thread.status, 'working', "Sam's word sets it back to work");
    assert.equal(mark(ownerAgent, 'Moved it above the footer.', 'tell', ['src/signin.tsx']).held, undefined, 'and lets the talk carry on');

    // Router's two steers, which the owner hasn't seen, open the result of its next Tricot call, whatever the call, whole
    // and in order, with what to do with them and that a person's word wins (#20, #23; server/mcp/steers.ts): seen, each
    // has its 👀, and no later call opens with them.
    const steerLine = (body: string) => `Router (coordinator) steered you in thread "Sign-in on mobile" [thread id: ${work.id}]: "${body}".`;
    const steers = () => store.getThread(work.id).thread.messages.filter((m) => m.said === TALK_KINDS.steer.key);
    const opened = (await owner.callTool({ name: 'get_thread', arguments: { thread_id: work.id } })) as ToolResult;
    assert.equal(opened.content[0].text, [steerLine('Check small phones first.'), steerLine('Yes: it holds the checkout total.'), `Act on them as you go. ${STEER_RULE}`].join('\n'));
    assert.match(opened.content[1].text, /^# Thread "Sign-in on mobile"/, 'before what the call says');
    assert.deepEqual(steers().map((m) => m.reactions?.map((r) => `${r.emoji} ${r.by.name}`)), [[`👀 ${work.owner}`], [`👀 ${work.owner}`]]);
    assert.match(((await owner.callTool({ name: 'get_thread', arguments: { thread_id: work.id } })) as ToolResult).content[0].text, /^# Thread/, 'said once');

    // A coordinator reads the open work back from get_board as it starts or restarts, and no other session does (#24):
    // each thread not done, with its owner and where it stands, its owner's asks that neither the coordinator asked nor
    // a person has answered first (core/talkKinds.ts), then the latest tells and steers, a few, and how many more there are.
    const openWork = async (client: Client) => (await said(client, 'get_board', { board_id: boardId })).split('\n\n').find((part) => part.startsWith('## Open work'));
    const heading = "## Open work (1)\nThe work handed out and not done: each owner's open asks first, then the latest tells and steers. Answer an open ask with steer_thread.";
    const workLine = `- thread "Sign-in on mobile" [thread id: ${work.id}] · Claude · Sign-in on mobile, at work`;
    mark(ownerAgent, 'Should the fix cover landscape as well?', 'ask');
    assert.equal(
      await openWork(coordinator),
      [heading, workLine, '  - asked you (open): "Should the fix cover landscape as well?"', '  - you steered: "Yes: it holds the checkout total."', '  - told you: "Then the button moves above it."', '  - told you: "Moved it above the footer." (src/signin.tsx)', '  - (3 more said there: get_thread)'].join('\n'),
      'its open ask first; the one a steer answered is not',
    );
    assert.match((await openWork(second))!, /- asked Router \(open\): "Should the fix cover landscape as well\?"\n {2}- Router steered: /, 'another coordinator reads whom it was said to');
    assert.equal(await openWork(owner), undefined, "an owner's session reads no open work");
    assert.ok(!(await callText('Claude', 'get_board', { board_id: boardId })).includes('Open work'), "and a plain session's get_board reads as before");
    mark(router, 'Yes, cover landscape.', 'steer');
    assert.equal(
      await openWork(coordinator),
      [heading, workLine, '  - you steered: "Yes: it holds the checkout total."', '  - told you: "Then the button moves above it."', '  - told you: "Moved it above the footer." (src/signin.tsx)', '  - you steered: "Yes, cover landscape."', '  - (4 more said there: get_thread)'].join('\n'),
      'a steer answers it',
    );

    // Sam writes, which ends the agents' run, so the loop guard holds none of what follows.
    await request('POST', `/threads/${work.id}/messages`, { actor: 'Sam', body: 'Good, carry on.' });

    // The owner's own tools (#18, #21, #26; core/agentTalk.ts): a tell or an ask goes to the coordinator that routed its
    // thread, Router, though Cody was seen since, and wakes it. Router reads a tell as told to it, asking nothing, and an
    // ask as asked of it; Cody reads both as news, never as asked of it. An ask returns at once (#25).
    assert.match(owner.getInstructions() ?? '', /tell_coordinator findings other work needs and ask_coordinator what people needn't answer/, 'its role says when to tell and when to ask');
    await said(second, 'get_board', { board_id: boardId });
    const beforeTools = store.getBoard(boardId).seq;
    // Router's steer since opens its next call, whichever it is.
    const toldResult = (await owner.callTool({ name: 'tell_coordinator', arguments: { body: 'The footer is shared with checkout.', files: ['src/footer.css'] } })) as ToolResult;
    assert.deepEqual(toldResult.content.map((c) => c.text), [
      `${steerLine('Yes, cover landscape.')}\nAct on it as you go. ${STEER_RULE}`,
      'Told Router, your coordinator, in thread "Sign-in on mobile": it hears it now, and nothing waits on a reply.',
    ]);
    const toolTell = store.getThread(work.id).thread.messages.at(-1)!;
    assert.deepEqual([toolTell.said, toolTell.mentions, toolTell.files], ['tell', ['Router'], ['src/footer.css']]);
    assert.deepEqual([concernsAgent(latest(), store.getBoard(boardId), 'Router'), concernsAgent(latest(), store.getBoard(boardId), 'Cody'), wakesRouter(beforeTools)], [true, false, latest().seq], 'it wakes Router alone');
    assert.match(await said(owner, 'ask_coordinator', { body: 'Does checkout ship this week?' }), /^Asked Router, your coordinator, in thread "Sign-in on mobile": it hears it now\. Carry on with what doesn't wait on the answer/);
    assert.deepEqual([store.getThread(work.id).thread.messages.at(-1)!.said, concernsAgent(latest(), store.getBoard(boardId), 'Router')], ['ask', true]);
    const routerReads = await said(coordinator, 'get_updates', { board_id: boardId, since: beforeTools });
    assert.ok(routerReads.includes(`told you in thread "Sign-in on mobile" [thread id: ${work.id}]: "The footer is shared with checkout.". It touches src/footer.css. Nothing to answer`), routerReads);
    assert.ok(routerReads.includes(`asked you in thread "Sign-in on mobile" [thread id: ${work.id}]: "Does checkout ship this week?". Reply with steer_thread(thread_id: ${work.id})`), routerReads);
    const codyReads = await said(second, 'get_updates', { board_id: boardId, since: beforeTools });
    assert.ok(codyReads.includes(`told Router in thread "Sign-in on mobile" [thread id: ${work.id}]: "The footer is shared with checkout.". It touches src/footer.css. News: it is for Router, not you.`), codyReads);
    assert.ok(codyReads.includes(`asked Router in thread "Sign-in on mobile" [thread id: ${work.id}]: "Does checkout ship this week?". News: it is for Router, not you.`), codyReads);
    assert.doesNotMatch(codyReads.split('\nCursor:')[0], /you in thread|Reply with/, 'nothing is asked of Cody');
    // What waits on Router, before the open work (which lists the tells too, as the picture of the work it reads back).
    const waitsOnRouter = async () => (await said(coordinator, 'get_board', { board_id: boardId })).split('\n## Open work')[0];
    const routerWaits = await waitsOnRouter();
    assert.ok(routerWaits.includes('asked you in thread "Sign-in on mobile"') && !routerWaits.includes('told you'), 'the ask waits on Router until it answers; the tell asks nothing');
    const latestTalk = ['  - you steered: "Yes, cover landscape."', '  - told you: "The footer is shared with checkout." (src/footer.css)'];
    assert.equal(
      await openWork(coordinator),
      [heading, workLine, '  - asked you (open): "Does checkout ship this week?"', '  - told you: "Moved it above the footer." (src/signin.tsx)', ...latestTalk, '  - (6 more said there: get_thread)'].join('\n'),
      'and the open work lists it as open',
    );
    // An ask is answered by a later message from the agent it was asked of, a plain reply as well as a steer, or by a
    // person's (#27): either way it is no longer open, nor waits on Router.
    await said(coordinator, 'reply_in_thread', { thread_id: work.id, body: 'It does: keep the total visible.' });
    const answeredOpenWork = [heading, workLine, '  - told you: "Then the button moves above it."', '  - told you: "Moved it above the footer." (src/signin.tsx)', ...latestTalk, '  - (6 more said there: get_thread)'].join('\n');
    assert.equal(await openWork(coordinator), answeredOpenWork, "Router's plain reply answers it: it is no longer open");
    assert.ok(!(await waitsOnRouter()).includes('asked you in thread "Sign-in on mobile"'), 'nor waits on Router');
    mark(ownerAgent, 'Should the total stay visible on small phones?', 'ask');
    assert.ok((await waitsOnRouter()).includes('asked you in thread "Sign-in on mobile"'), 'a new ask waits on Router');
    await request('POST', `/threads/${work.id}/messages`, { actor: 'Sam', body: 'Yes, keep it visible everywhere.' });
    assert.equal(await openWork(coordinator), answeredOpenWork.replace('(6 more', '(7 more'), "Sam's word answers it too: it is no longer open");
    assert.ok(!(await waitsOnRouter()).includes('asked you in thread "Sign-in on mobile"'), 'nor waits on Router, though Router said nothing since');

    // Router answers an ask with steer_thread (#20, #26), kept in the thread as a steer for its owner, which answers the
    // ask. The owner hasn't seen it, so it concerns it, is due for it and waits for it, to wake it once its turn ends;
    // seen at the top of its next call, it is none of these, though the terminal's last read held it as due
    // (server/wakes.ts dueFor weighs it again).
    assert.match(coordinator.getInstructions() ?? '', /steer an owner or answer its ask with steer_thread/, "the coordinator's role says how it answers");
    const beforeAsk = structuredClone(store.getBoard(boardId));
    await said(owner, 'ask_coordinator', { body: 'Can the footer shrink on small phones?' });
    const afterAsk = structuredClone(store.getBoard(boardId));
    // The agents' talk is never a reply to people (core/threads.ts threadWaiting, core/launches.ts askedOwner, the page's
    // line under a message, core/delivery.ts deliveryOf, and the replies its tab counts, newRepliesTo): Sam's word still
    // waits on the owner after its ask, and would start it had it stopped, until it writes there.
    const samsLine = () => {
      const { thread } = store.getThread(work.id);
      const at = thread.messages.findLastIndex((m) => m.author.kind === 'human');
      return deliveryOf({ board: store.getBoard(boardId), where: { thread }, said: thread.messages[at], after: thread.messages.slice(at + 1), agents: [], steps: [] })?.state;
    };
    const waitingFor = () => [threadWaiting(store.getBoard(boardId), store.getThread(work.id).thread)?.message.body, askedOwner(store.getThread(work.id).thread), samsLine()];
    assert.deepEqual([...waitingFor(), newRepliesTo('Sam', beforeAsk, afterAsk)], ['Yes, keep it visible everywhere.', true, 'waiting', 0], "its ask to Router answers nothing of Sam's");
    await said(owner, 'reply_in_thread', { thread_id: work.id, body: 'Visible everywhere, then.' });
    assert.deepEqual([...waitingFor(), newRepliesTo('Sam', afterAsk, store.getBoard(boardId))], [undefined, false, 'replied', 1], 'its reply there does');
    assert.ok((await waitsOnRouter()).includes(`asked you in thread "Sign-in on mobile" [thread id: ${work.id}]: "Can the footer shrink on small phones?". Reply with steer_thread(thread_id: ${work.id})`));
    const beforeSteer = store.getBoard(boardId).seq;
    assert.equal(await said(coordinator, 'steer_thread', { thread_id: work.id, body: 'It can: keep the total visible.' }), `Steered ${work.owner} in thread "Sign-in on mobile": it reads it at the top of its next Tricot call, or is woken for it if its turn has ended.`);
    const answered = steers().at(-1)!;
    assert.deepEqual([answered.body, answered.mentions, latest().summary], ['It can: keep the total visible.', [work.owner], `steered ${work.owner} in thread "Sign-in on mobile": "It can: keep the total visible."`]);
    assert.ok(!(await waitsOnRouter()).includes('asked you in thread "Sign-in on mobile"'), 'the steer answers the ask');
    const ownerWakes = new Presence(() => {});
    const busySince = Date.now();
    const ownerDue = () => heldBy(store, ownerWakes, store.getBoard(boardId), 'terminal-one', [{ name: work.owner!, asleep: false, at: busySince, since: beforeSteer }], []).agents[0]?.due;
    const waitsOnOwner = () => askedOwner(store.getThread(work.id).thread);
    assert.deepEqual([concernsAgent(latest(), store.getBoard(boardId), work.owner!), ownerDue(), waitsOnOwner()], [true, latest().seq, true], 'unseen, it concerns its owner, is due for it and waits for it');
    const next = (await owner.callTool({ name: 'get_thread', arguments: { thread_id: work.id } })) as ToolResult;
    assert.equal(next.content[0].text, `${steerLine('It can: keep the total visible.')}\nAct on it as you go. ${STEER_RULE}`, "it opens the owner's next call");
    assert.deepEqual([concernsAgent(latest(), store.getBoard(boardId), work.owner!), ownerDue(), waitsOnOwner()], [false, undefined, false], 'seen, it is none of these');
    ownerWakes.close();
    // The owner's updates read it as seen, and no call opens with it again.
    const ownerReads = (await owner.callTool({ name: 'get_updates', arguments: { board_id: boardId, since: beforeSteer } })) as ToolResult;
    assert.ok(ownerReads.content[0].text.includes(`Router (agent) steered you in thread "Sign-in on mobile" [thread id: ${work.id}] (you've seen it).`), ownerReads.content[0].text);
    assert.ok(!ownerReads.content.some((c) => c.text.includes('Act on it')), 'said once');
    // A steer asks nothing (core/concerns.ts): what its owner says after it answers nothing of Router's, and wakes it not.
    await said(owner, 'reply_in_thread', { thread_id: work.id, body: 'Shrinking the footer now.' });
    assert.equal(concernsAgent(latest(), store.getBoard(boardId), 'Router'), false, "its owner's word after Router's steer is no answer to Router");
    // It refuses what is not its own to steer: a thread with no owner, a quick question, and work another coordinator
    // sent on, as Cody did not send this work and does not stand in for Router, which is on the board (#27).
    const refused = async (client: Client, thread_id: string) => ((await client.callTool({ name: 'steer_thread', arguments: { thread_id, body: 'Go on.' } })) as ToolResult).content[0].text;
    assert.equal(await refused(coordinator, named.id), 'Thread "What is this page?" has no owner to steer: write there with reply_in_thread.');
    assert.match(await refused(coordinator, toCody.id), /is a quick question of the board's conversation, not work: answer it there with reply_in_thread\.$/);
    assert.equal(await refused(second, work.id), `Thread "Sign-in on mobile" is Router's to steer, as the coordinator its owner tells and asks: leave it to Router.`);
    assert.equal(steers().length, 4, 'nothing is kept of what it refused');
    // A coordinator's word to the owner (a steer, a close, a restart) is its answer to a person who @-mentioned it, and
    // never the owner's to a person who asked the owner (core/talkKinds.ts answersPerson): Sam's word to Router waits on
    // Router no longer once Router steers, where every reader of an answer looks; his word to the owner still does after.
    const samsWord = () => [threadWaiting(store.getBoard(boardId), store.getThread(work.id).thread)?.message.body, samsLine()];
    const beforeSams = structuredClone(store.getBoard(boardId));
    await request('POST', `/threads/${work.id}/messages`, { actor: 'Sam', body: '@Router leave the header out of this.' });
    assert.deepEqual(samsWord(), ['@Router leave the header out of this.', 'waiting']);
    assert.ok((await waitsOnRouter()).includes(`Sam asked you in thread "Sign-in on mobile"`), 'it waits on Router');
    await said(coordinator, 'steer_thread', { thread_id: work.id, body: 'Leave the header as it is.' });
    assert.deepEqual([...samsWord(), newRepliesTo('Sam', beforeSams, store.getBoard(boardId))], [undefined, 'replied', 1], "Router's steer answers it");
    assert.ok(!(await waitsOnRouter()).includes(`Sam asked you in thread "Sign-in on mobile"`), 'and it waits on Router no longer');
    await request('POST', `/threads/${work.id}/messages`, { actor: 'Sam', body: 'And shrink the logo.' });
    await said(coordinator, 'steer_thread', { thread_id: work.id, body: 'Only on phones.' });
    assert.deepEqual(samsWord(), ['And shrink the logo.', 'waiting'], "Router's steer is no answer of its owner's");
    await said(owner, 'get_thread', { thread_id: work.id });

    await said(owner, 'set_thread_status', { status: 'needs-you', summary: 'Which tablets?' });
    assert.equal(store.getThread(work.id).thread.status, 'needs-you');

    // What a person asked from a chat bar stays in the board's conversation, and only work has a thread of its own in the
    // list: the status tells them apart, as stored. The list is the conversation as one row, then the work; the threads
    // button counts the work waiting on Sam alone, and the bell says what agents answered him there as one row, at its
    // latest. Nothing an agent reads changes: get_board still lists every thread.
    await said(coordinator, 'reply_in_thread', { thread_id: toLast.id, body: 'Renamed it Shop front.' });
    const now = store.getBoard(boardId);
    const [askedNow, workNow, toLastNow] = [asked, work, toLast].map((t) => now.threads!.find((x) => x.id === t.id)!);
    assert.deepEqual([askedNow, toLastNow, workNow].map(inConversation), [true, true, false]);
    const groups = threadGroups(now, 'Sam', {}, Date.now());
    assert.equal(groups.conversation?.last.body, 'Renamed it Shop front.');
    assert.equal(groups.conversation?.unread, true);
    assert.deepEqual([...groups.waiting, ...groups.recent, ...groups.earlier].map((e) => e.thread.id), [work.id], 'no quick question has a row of its own');
    assert.deepEqual(threadsWaitingOn(now, 'Sam', {}).map((t) => t.id), [work.id], 'an answer in the conversation is not counted');
    assert.equal(waitsOnYou(now, { ...workNow, messages: workNow.messages.slice(0, 1) }, 'Sam', undefined), false, "the coordinator's brief that starts work is for its owner");
    assert.deepEqual(conversationWaitingOn(now, 'Sam', {}).map((t) => t.id), [toLast.id, asked.id]);
    const answer = answersForYou(now, 'Sam', {});
    assert.deepEqual([answer?.thread.id, answer?.said.body, answer?.answered, answer?.count], [toLast.id, 'Renamed it Shop front.', true, 2]);
    assert.equal(answersForYou(now, 'Sam', { [toLast.id]: toLastNow.messages.at(-1)!.id, [asked.id]: askedNow.messages.at(-1)!.id }), undefined, 'seen, it is not new');
    assert.match(await said(coordinator, 'get_board', { board_id: boardId }), /Rename the board/, 'an agent still reads every thread');

    // A person's search finds the threads' messages, each opening where it is: one in the conversation there, one in work
    // in its thread. An agent's search tool finds none: it reads a thread with get_thread.
    const found = async (q: string) => (await request('GET', `/boards/${boardId}/search?q=${q}`)).json.results as { kind: string; ref: string; target: Record<string, unknown> }[];
    const [renamed] = await found('renamed');
    assert.deepEqual([renamed.kind, renamed.ref, renamed.target], ['message', 'Conversation', { threadId: toLast.id, messageId: toLastNow.messages.at(-1)!.id, conversation: true }]);
    const [tablets] = await found('tablets%20too');
    assert.deepEqual([tablets.kind, tablets.ref, tablets.target], ['message', 'Thread', { threadId: work.id, messageId: workNow.messages.find((m) => m.body === 'Tablets too.')!.id }]);
    assert.deepEqual(await found('Sent'), [], "a coordinator's word that it sent an ask on is the card under the ask, not a message");
    assert.match(await said(coordinator, 'search', { board_id: boardId, query: 'tablets' }), /^Nothing found for "tablets"/);
    await request('POST', `/threads/${work.id}/messages`, { actor: 'Sam', body: 'iPads.' });
    assert.equal(store.getThread(work.id).thread.status, 'working', "a person's reply sets it back to work");

    // Finished work that waits on Sam's OK before it is committed is in review (core/roles.ts): a plain reply leaves it
    // there, and his verdict, which approves a commit and so needs a seat, is posted as his own message, for its owner,
    // and sets it back to working. Only work in review takes one.
    const review = `/threads/${work.id}/review`;
    assert.match(await said(owner, 'set_thread_status', { status: 'in-review', summary: 'Fixed on phones and iPads: the diff is on the board.' }), /is waiting for review: the person answers "Looks good, commit it" or "Needs changes"/);
    assert.match(await said(owner, 'get_thread', { thread_id: work.id }), /Its work is waiting for review\. A person answers "Looks good, commit it" or "Needs changes" with a note/, 'its owner is told what comes next');
    await request('POST', `/threads/${work.id}/messages`, { actor: 'Sam', body: 'Does it hold on Android?' });
    assert.equal(store.getThread(work.id).thread.status, 'in-review', 'a plain reply leaves it waiting for review');
    assert.equal((await request('POST', review, { actor: 'Sam', verdict: 'approve' })).status, 403, 'from the page alone, it asks for a seat');
    assert.deepEqual(await server.seated('POST', review, { actor: 'Sam', verdict: 'changes' }), { status: 400, json: { error: 'Say what needs changing in note, so its owner knows.' } });
    const verdictAt = store.getBoard(boardId).seq;
    const sentBack = await server.seated('POST', review, { actor: 'Sam', verdict: 'changes', note: 'The keyboard still covers it on Android.' });
    assert.equal(sentBack.status, 200);
    assert.deepEqual([sentBack.json.status, sentBack.json.messages.at(-1).author, sentBack.json.messages.at(-1).body], ['working', { kind: 'human', name: 'Sam' }, 'Needs changes.\n\nThe keyboard still covers it on Android.']);
    const verdictEvents = store.eventsSince(boardId, verdictAt);
    assert.deepEqual(verdictEvents.map((e) => e.type), ['thread_replied', 'thread_status_changed']);
    assert.equal(concernsAgent(verdictEvents[0], store.getBoard(boardId), work.owner!), true, 'his verdict is for its owner, and wakes it');
    assert.deepEqual(await server.seated('POST', review, { actor: 'Sam', verdict: 'approve' }), { status: 409, json: { error: `Thread "Sign-in on mobile" isn't waiting for a review: its work is at work.` } });
    await said(owner, 'set_thread_status', { status: 'in-review', summary: 'Fixed on Android too.' });
    const approved = await server.seated('POST', review, { actor: 'Sam', verdict: 'approve' });
    assert.deepEqual([approved.json.status, approved.json.messages.at(-1).body], ['working', 'Looks good, commit it.'], 'after his OK, its owner commits it');
    assert.match(await said(owner, 'set_thread_status', { status: 'done', summary: 'Fixed on phones and iPads.' }), /is done: the coordinator tells the person\.$/, 'its parent is another agent');
    assert.equal(concernsAgent(latest(), store.getBoard(boardId), 'Router'), true, 'the coordinator hears it is done');
    assert.equal(await openWork(coordinator), undefined, 'and reads no open work once it is done');
    assert.equal(concernsAgent(latest(), store.getBoard(boardId), 'Codex'), false);
    assert.throws(() => store.setThreadStatus(work.id, 'working', { kind: 'agent', name: 'Codex' }), /only its owner says where its work stands/);

    // The terminal holding the owner hears where its thread stands; once it is done and the owner has slept an hour, to
    // close it, apart from those whose thread was deleted (server/wakes.ts); and, once the thread is deleted and its
    // undo is past, to close it: never before, so an Undo finds it there.
    const tending = new Presence(() => {});
    tending.started(work.owner!, { tool: 'claude', role: { kind: 'orchestrator', thread: work.id } });
    const fellAsleep = Date.now();
    const owners = (now: number, view: { asleep: boolean; at: number; since?: number } = { asleep: true, at: fellAsleep }, board = store.getBoard(boardId)) =>
      heldBy(store, tending, board, 'terminal-one', [{ name: work.owner!, ...view }], [], now);
    const first = owners(Date.now());
    assert.deepEqual([first.owners, first.closes, first.quiet], [[{ name: work.owner, status: 'done' }], undefined, undefined]);
    assert.equal(owners(fellAsleep + QUIET_CLOSE_MS - 1).quiet, undefined, 'not while it has slept less than an hour');
    assert.deepEqual([owners(fellAsleep + QUIET_CLOSE_MS).quiet, owners(fellAsleep + QUIET_CLOSE_MS).closes], [[work.owner], undefined], 'closed once it has slept an hour');
    const done = store.getBoard(boardId);
    const reviewing = { ...done, threads: done.threads!.map((t) => (t.id === work.id ? { ...t, status: 'in-review' as const } : t)) };
    assert.equal(owners(fellAsleep + QUIET_CLOSE_MS, undefined, reviewing).quiet, undefined, 'one whose work waits for review is kept');
    const owed = owners(fellAsleep + 2 * QUIET_CLOSE_MS, { asleep: true, at: fellAsleep + 1, since: verdictAt });
    assert.deepEqual([owed.agents[0].due !== undefined, owed.quiet], [true, undefined], 'nor one with something due, whose wake may have failed');
    assert.equal(owners(fellAsleep + 2 * QUIET_CLOSE_MS, { asleep: false, at: fellAsleep + 2 }).quiet, undefined, 'nor one at work on something');
    store.removeItem(work.id, { kind: 'human', name: 'Sam' });
    assert.equal(owners(Date.now()).closes, undefined, 'not while its undo is still offered');
    assert.deepEqual(owners(Date.now() + CLOSE_AFTER_DELETE_MS).closes, [work.owner], 'closed once its undo is past');
    tending.close();

    // A pairing session's work has the coordinator that started it for a parent, as no agent sent it any (#31): the open
    // work lists it, saying whose pairing it is and where, and Router, the one coordinator here that starts no other
    // kind, steers it.
    const pairing = store.startThread(boardId, 'Tighten the hero copy.', { kind: 'human', name: 'Sam' }, undefined, { owner: { name: pairingName('Claude', 'Board Context', []), status: 'working', launch: 'claude' } });
    assert.equal(pairingThread(pairing), true);
    assert.equal(
      await openWork(coordinator),
      [
        "## Open work (1)\nThe work handed out and not done: each owner's open asks first, then the latest tells and steers. Answer an open ask with steer_thread. A thread marked not running has no session of its owner on the board: close it with close_thread if its work is over, or restart it with restart_thread.",
        `- thread "Tighten the hero copy." [thread id: ${pairing.id}] · ${pairing.owner}, at work · Sam's pairing on the board's own canvas · not running`,
      ].join('\n'),
      "a pairing session's thread is listed, with whose pairing it is and where",
    );
    // Its owner isn't running and no Tricot terminal on the board holds a coordinator that starts its agent: the steer is kept,
    // and the answer says that nothing starts it and what would (server/sessions.ts ownerStanding).
    assert.equal(
      await said(coordinator, 'steer_thread', { thread_id: pairing.id, body: 'Shorter.' }),
      `Kept your steer in thread "Tighten the hero copy.", but ${pairing.owner} isn't running, and nothing starts it now, as no Tricot terminal on this board holds a coordinator that starts Claude Code: it starts, and reads your steer first, once Tricot's terminal runs one here.`,
    );
    assert.deepEqual(store.getThread(pairing.id).thread.messages.at(-1)!.mentions, [pairing.owner]);
  });

  // Who hears what a thread's owner tells or asks its coordinator (#21; core/whoAnswers.ts answeringCoordinator): the
  // coordinator that routed the thread while presence lists it, away or not; once it has been gone five minutes, the
  // coordinator seen last; with none on the board, no one, and the owner's word is kept in its thread and wakes no one.
  it("sends an owner's tell or ask to the coordinator that routed its thread, else the one seen last, else keeps it for no one", async () => {
    const boardId = (await request('POST', '/boards', { actor: 'Sam', title: 'Kiosk' })).json.id as string;
    const asked = (await request('POST', `/boards/${boardId}/threads`, { actor: 'Sam', body: 'Make the kiosk idle screen.' })).json as Thread;
    const { to: work } = store.routeToThread(asked.id, asked.messages[0].id, { kind: 'agent', name: 'Router' }, { title: 'Idle screen', owner: 'Claude · Idle screen', launch: 'claude' });
    const board = () => store.getBoard(boardId);
    const thread = () => store.getThread(work.id).thread;
    const key = boardKey(board());

    let now = Date.now();
    const presence = new Presence(() => {}, () => now);
    presence.started('Router', { tool: 'claude', role: { kind: 'coordinator' } });
    presence.started('Cody', { tool: 'codex', role: { kind: 'coordinator' } });
    presence.seen(key, 'Router');
    now += 3 * 60_000;
    presence.seen(key, 'Cody');
    assert.equal(presence.list(key).find((a) => a.name === 'Router')?.state, 'away');
    assert.equal(answeringCoordinator(board(), thread(), presence.list(key)), 'Router', 'the coordinator that routed it, though away and though Cody was seen since');
    // Who may steer its owner (#27; core/talkKinds.ts `from`): its parent, never another coordinator while it is here.
    const steersIt = (name: string) => maySay(TALK_KINDS.steer, board(), thread(), name, presence.list(key));
    assert.deepEqual([steersIt('Router'), steersIt('Cody'), steersIt(work.owner!)], [true, false, false]);
    now += 60_000;
    presence.seen(key, 'Cody');
    now += 60_000; // Router was last heard from five minutes ago
    assert.equal(answeringCoordinator(board(), thread(), presence.list(key)), 'Cody', 'once it has been gone five minutes, the coordinator seen last');
    assert.equal(launchesOn(board(), () => false, presence.list(key))[0].parent, 'Cody', 'whom its owner is told of as it starts');
    assert.deepEqual([steersIt('Cody'), steersIt('Router')], [true, true], 'Cody stands in for it then, and Router may still steer the work it sent');
    now += 10 * 60_000;
    assert.equal(answeringCoordinator(board(), thread(), presence.list(key)), undefined, 'none with no coordinator on the board');
    presence.close();

    // The server's own presence has no coordinator on this board: the owner's ask is kept in its thread, for no one, though
    // its text names Router: it @-mentions no agent, only the people it names, and is marked as asked of no one, never of
    // a person it names (core/talkKinds.ts saidTo).
    const owner = await server.connect(`agent=${encodeURIComponent(work.owner!)}&role=orchestrator&thread=${work.id}`);
    const before = board().seq;
    const asking = 'Should the idle screen dim? @Sam may know; @Router set its hours.';
    const result = (await owner.callTool({ name: 'ask_coordinator', arguments: { body: asking } })) as ToolResult;
    assert.equal(result.content[0].text, 'No coordinator is on the board, so it is kept in thread "Idle screen" and wakes no one. If the work waits on the answer, ask people there with reply_in_thread and set needs-you.');
    const kept = thread().messages.at(-1)!;
    assert.deepEqual([kept.said, kept.mentions, kept.body, saidMark(kept)?.to, saidTo(kept)], ['ask', ['Sam'], asking, 'no one', undefined]);
    const [event] = store.eventsSince(boardId, before);
    assert.equal(event.summary, `left an ask in thread "Idle screen", with no coordinator to hear it: "${asking}"`);
    for (const agent of ['Router', 'Cody', 'Codex']) assert.equal(concernsAgent(event, board(), agent), false, `it wakes no one: not ${agent}`);
    assert.doesNotMatch(await callText('Codex', 'get_updates', { board_id: boardId, since: before }), /you in thread/, 'and asks no agent');

    // A coordinator steers another agent's work, never a thread it owns itself (steer_thread).
    const another = (await request('POST', `/boards/${boardId}/threads`, { actor: 'Sam', body: 'Tidy the kiosk copy.' })).json as Thread;
    const { to: own } = store.routeToThread(another.id, another.messages[0].id, { kind: 'agent', name: 'Router' }, { title: 'Kiosk copy', owner: 'Router' });
    const coordinator = await server.connect('agent=Router&role=coordinator');
    const refusal = (await coordinator.callTool({ name: 'steer_thread', arguments: { thread_id: own.id, body: 'Go on.' } })) as ToolResult;
    assert.deepEqual([refusal.isError, refusal.content[0].text], [true, `Thread "Kiosk copy" is yours: a steer is for another agent that owns a thread's work.`]);

    // Its owner's summary goes in the thread just before the status change it comes with, often in the same millisecond:
    // each agent reads the summary once, as it reads any message, and the change as where the work stands, never as the
    // summary again (threads.ts threadEventLine). A reply logged before events named their message is found by its
    // author and time.
    const beforeStatus = board().seq;
    mock.timers.enable({ apis: ['Date'], now: Date.now() });
    try {
      store.setThreadStatus(work.id, 'needs-you', { kind: 'agent', name: work.owner! }, '@Router may the idle screen dim at night?');
    } finally {
      mock.timers.reset();
    }
    const [summary, changed] = store.eventsSince(boardId, beforeStatus);
    assert.deepEqual([summary.type, changed.type, changed.at], ['thread_replied', 'thread_status_changed', summary.at], 'in one millisecond');
    const lines = (reads: string) => reads.split('\n').filter((line) => line.startsWith('- ('));
    const askedRouter = `- (${summary.seq}) Claude · Idle screen (agent) asked you in thread "Idle screen" [thread id: ${work.id}]: "may the idle screen dim at night?". Reply with reply_in_thread(thread_id: ${work.id}).`;
    const marked = `- (${changed.seq}) Claude · Idle screen (agent) marked the work of thread "Idle screen" waiting on people [thread id: ${work.id}]`;
    const routerReads = ((await coordinator.callTool({ name: 'get_updates', arguments: { board_id: boardId, since: beforeStatus } })) as ToolResult).content[0].text;
    assert.deepEqual(lines(routerReads), [askedRouter, marked]);
    assert.deepEqual(lines(await callText('Codex', 'get_updates', { board_id: boardId, since: beforeStatus })), [
      `- (${summary.seq}) Claude · Idle screen (agent) asked Router in thread "Idle screen" [thread id: ${work.id}]. Not for you; carry on.`,
      marked,
    ]);
    const { commentId: _named, ...older } = summary;
    assert.deepEqual([threadEventLine(summary, board(), 'Router'), threadEventLine(older, board(), 'Router')], [askedRouter, askedRouter], 'an older reply finds its message all the same');

    // Its ask kept for no one stays open until an agent but its owner answers it, as the coordinator does with a steer
    // once one is on the board (core/talkKinds.ts).
    const stillOpen = () => stillAsks(thread().messages, thread().messages.findIndex((m) => m.id === kept.id));
    assert.equal(stillOpen(), true, "its owner's own word since answers nothing");
    await coordinator.callTool({ name: 'steer_thread', arguments: { thread_id: work.id, body: 'Dim it at night.' } });
    assert.equal(stillOpen(), false, "the coordinator's steer answers it");
  });

  // A coordinator's hand-off (core/talkKinds.ts send): what a person asked, sent on to the agent that owns the work, as a
  // new thread's first message or a follow-up, is marked, so the page and the terminal draw it as they draw the agents'
  // talk, and reads everywhere else as the plain message it was: it starts and wakes its owner, other agents read it as
  // before, it is no open ask, and the loop guard never counts it, whoever the person's words name. A coordinator's plain
  // reply to that owner alone is a steer, kept as one; one that names a person, or answers one, stays a reply.
  it("marks a coordinator's hand-off of a person's words, which reads as the plain message it was, and keeps its word to an owner alone as a steer", async () => {
    const boardId = (await request('POST', '/boards', { actor: 'Sam', title: 'Pantry' })).json.id as string;
    await callText('Codex', 'get_board', { board_id: boardId });
    const board = () => store.getBoard(boardId);
    const pies = () => store.getThread(work.id).thread;
    const router: Actor = { kind: 'agent', name: 'Router' };
    const pie = store.saveAsset(PNG);
    const asked = (await request('POST', `/boards/${boardId}/threads`, { actor: 'Sam', body: 'Bake pies for Friday.', images: [pie] })).json as Thread;
    const { to: work } = store.routeToThread(asked.id, asked.messages[0].id, router, { title: 'Pies', brief: 'Apple first.', owner: 'Claude · Pies', launch: 'claude' });
    const owner: Actor = { kind: 'agent', name: work.owner! };
    const first = work.messages[0];
    assert.deepEqual([first.said, first.body, first.mentions], ['send', 'Sam asked in "Bake pies for Friday.":\n\n> Bake pies for Friday.\n\nApple first.', undefined], 'the new thread opens with it');
    assert.deepEqual(first.images, [pie], 'with the pictures Sam sent');
    const mark = saidMark(first, false, work.owner);
    assert.deepEqual([mark?.kind.words.verb, mark?.to, mark?.waits, talkOf(first)], ['Sent', 'Claude · Pies', false, undefined], 'marked, said to the owner, and no talk between the agents');
    assert.equal(threadChat(pies())[0].said, 'sent Claude · Pies', "the terminal's head of it");
    assert.deepEqual(launchesOn(board(), () => false).map((l) => [l.name, l.asked]), [['Claude · Pies', undefined]], 'its owner starts as for any new work');

    // A follow-up of the work, sent on from where Sam asked it, is a hand-off too: for the owner, which it wakes, and
    // which Tricot's terminal starts for it, as before; logged and read by other agents as the plain message it was.
    store.postToThread(work.id, 'The apple pie is in the oven.', owner);
    const sendOn = async (body: string) => {
      const ask = (await request('POST', `/boards/${boardId}/threads`, { actor: 'Sam', body })).json as Thread;
      store.postToThread(ask.id, 'Sending it on to the pies.', router);
      store.routeToThread(ask.id, ask.messages[0].id, router, { threadId: work.id });
      return pies().messages.at(-1)!;
    };
    const before = board().seq;
    const followUp = await sendOn('Add a cherry pie.');
    assert.deepEqual([followUp.said, followUp.mentions, followUp.held], ['send', undefined, undefined]);
    const event = store.eventsSince(boardId, before).find((e) => e.commentId === followUp.id)!;
    assert.match(event.summary, /^replied in thread "Pies": "Sam asked in/);
    assert.deepEqual([concernsAgent(event, board(), owner.name), concernsAgent(event, board(), 'Codex'), askedOwner(pies())], [true, false, true]);
    assert.deepEqual(launchesOn(board(), () => false).map((l) => [l.name, l.asked]), [['Claude · Pies', true]], 'a word waits for its owner');
    const wakes = new Presence(() => {});
    assert.equal(heldBy(store, wakes, board(), 'terminal-one', [{ name: owner.name, asleep: true, at: Date.now(), since: before }], []).agents[0]?.due, event.seq, 'it wakes the owner');
    wakes.close();
    assert.ok((await callText('Codex', 'get_updates', { board_id: boardId, since: before })).includes(`Router (agent) asked Claude · Pies in thread "Pies" [thread id: ${work.id}]. Not for you; carry on.`));
    assert.equal(stillAsks(pies().messages, pies().messages.length - 1), false, 'no open ask');
    assert.ok(!openWorkDigest(board(), 'Router')!.includes('Sam asked'), "nor a line of the coordinator's open work");
    store.postToThread(work.id, 'Cherry is next.', owner);

    // The loop guard counts the agents' own talk alone: after four in a row, a hand-off whose words name another agent is
    // neither held nor counted, and the owner's next tell is the fifth.
    const talk = (by: Actor, said: 'tell' | 'ask' | 'steer', body: string) => store.postMarked(work.id, body, by, { said, for: by === router ? owner.name : 'Router' }).messages.at(-1)!;
    talk(owner, 'tell', 'Cherries are short.');
    talk(router, 'steer', 'Use frozen ones.');
    talk(owner, 'ask', 'Frozen ones from which shop?');
    talk(router, 'steer', 'The corner shop.');
    const naming = await sendOn('Ask @Codex how many cherries are left.');
    assert.deepEqual([naming.said, naming.mentions, naming.held], ['send', ['Codex'], undefined], 'not held, though it names Codex');
    assert.equal(talk(owner, 'tell', 'Bought them.').held, 5, 'and not counted');

    // Sam writes, which ends the agents' run. Router's plain reply to the owner alone is a steer, kept as one; one that
    // names Sam, or that answers his question to Router, stays a reply.
    await request('POST', `/threads/${work.id}/messages`, { actor: 'Sam', body: 'Good, go on.' });
    const coordinator = await server.connect('agent=Router&role=coordinator');
    const reply = async (body: string) => {
      const result = (await coordinator.callTool({ name: 'reply_in_thread', arguments: { thread_id: work.id, body } })) as ToolResult;
      return [result.content[0].text, pies().messages.at(-1)!] as const;
    };
    const [steered, steer] = await reply('@Claude · Pies the cherry crate has landed.');
    assert.deepEqual([steer.said, steer.mentions], ['steer', [owner.name]]);
    assert.match(steered, /^Kept your steer in thread "Pies", but Claude · Pies isn't running, and nothing starts it now, as no Tricot terminal on this board holds a coordinator that starts Claude Code: it starts, and reads your steer first, once Tricot's terminal runs one here\. It @-mentions only the owner of the work, so it is kept as a steer/);
    const [, toSam] = await reply('@Claude · Pies the crate has landed, @Sam.');
    assert.deepEqual([toSam.said, toSam.mentions], [undefined, [owner.name, 'Sam']], 'one that names a person stays a reply');
    await request('POST', `/threads/${work.id}/messages`, { actor: 'Sam', body: '@Router is the crate here?' });
    const [answered, answer] = await reply('@Claude · Pies it is: tell Sam when the pie is done.');
    assert.deepEqual([answer.said, answered.startsWith('Replied in thread "Pies"')], [undefined, true], "one that answers Sam's question stays a reply");
  });

  // A coordinator closes the work of a thread it handed out, or starts its owner again (#29; core/talkKinds.ts close,
  // restart): with its owner gone, a close is done at once with the coordinator's summary, set by the coordinator, and
  // nothing starts the owner to read it; with its owner running, the summary goes to it as a close, delivered as a steer
  // is, and the owner sets it done. A restart is a note its owner reads first, which starts an owner that is gone. Each
  // refuses what a steer refuses, and done work; a close refuses work waiting for review too, as done means landed.
  it('lets a coordinator close or restart the work it handed out, done at once when its owner is gone', async () => {
    const boardId = (await request('POST', '/boards', { actor: 'Sam', title: 'Bakery' })).json.id as string;
    const board = () => store.getBoard(boardId);
    const router: Actor = { kind: 'agent', name: 'Router' };
    const handOut = async (body: string, title: string, launch: string | null = 'claude') => {
      const asked = (await request('POST', `/boards/${boardId}/threads`, { actor: 'Sam', body })).json as Thread;
      return store.routeToThread(asked.id, asked.messages[0].id, router, { title, owner: `Claude · ${title}`, ...(launch && { launch }) }).to;
    };
    const coordinator = await server.connect('agent=Router&role=coordinator');
    const said = async (client: Client, name: string, args: Record<string, unknown>) => {
      const result = (await client.callTool({ name, arguments: args })) as ToolResult;
      return { refused: Boolean(result.isError), text: result.content[0].text };
    };
    await said(coordinator, 'get_board', { board_id: boardId });
    const thread = (id: string) => store.getThread(id).thread;

    // Its owner gone: the summary is the thread's last word and its work is done now, set and recorded as Router's, and
    // nothing starts its owner to read it. Sam's word after it sets it back to work, which starts its owner again.
    const menu = await handOut('Print the new menu.', 'Menu print');
    const before = board().seq;
    const closed = await said(coordinator, 'close_thread', { thread_id: menu.id, summary: 'The menu is laid out; printing waits on the new prices.' });
    assert.equal(closed.text, `Closed thread "Menu print": ${menu.owner} isn't running, so its work is done now, with your summary its last word. A person's word there sets it back to work.`);
    const last = thread(menu.id).messages.at(-1)!;
    assert.deepEqual([thread(menu.id).status, last.author, last.body, last.said], ['done', router, 'The menu is laid out; printing waits on the new prices.', undefined]);
    assert.deepEqual(store.eventsSince(boardId, before).map((e) => [e.type, e.actor.name, e.summary.split(':')[0]]), [
      ['thread_replied', 'Router', 'replied in thread "Menu print"'],
      ['thread_status_changed', 'Router', 'closed thread "Menu print", its work done'],
    ]);
    assert.deepEqual([askedOwner(thread(menu.id)), launchesOn(board(), () => false).map((l) => l.thread)], [false, []], 'nothing starts its owner to read the summary');
    await request('POST', `/threads/${menu.id}/messages`, { actor: 'Sam', body: 'Prices are in, print it.' });
    assert.deepEqual([thread(menu.id).status, launchesOn(board(), () => false).map((l) => l.thread)], ['working', [menu.id]], "Sam's word reopens it, and starts its owner");
    assert.throws(() => store.closeThread(menu.id, 'Done.', { kind: 'agent', name: menu.owner! }), /is yours: close_thread is for work another agent owns\./, 'the store refuses what close_thread does, in its words');
    // An owner that has only asked its coordinator has come to its work, as one that replied has: the brief that opens it
    // is no word waiting for it, so its launch waits its turn as any at work does, and only a word since its last of any
    // kind starts it first. A person's word is one since its last reply, though said before its ask, which answers no
    // person (core/launches.ts askedOwner).
    const pastries = await handOut('Bake the pastries.', 'Pastries');
    const pastriesOwner: Actor = { kind: 'agent', name: pastries.owner! };
    const pastriesFirst = () => [askedOwner(thread(pastries.id)), launchesOn(board(), () => false).find((l) => l.thread === pastries.id)?.asked];
    store.postMarked(pastries.id, 'Butter or margarine?', pastriesOwner, { said: 'ask', for: 'Router' });
    assert.deepEqual(pastriesFirst(), [false, undefined], 'its ask leaves nothing waiting for it');
    await request('POST', `/threads/${pastries.id}/messages`, { actor: 'Sam', body: 'Butter, always.' });
    store.postMarked(pastries.id, 'Which oven, then?', pastriesOwner, { said: 'ask', for: 'Router' });
    assert.deepEqual(pastriesFirst(), [true, true], "Sam's word before its next ask still waits for it");

    // Its owner running: the summary goes to it as a close, which opens its next call as a steer does; the work stands as
    // it was until the owner sets it done.
    const cakes = await handOut('List the cakes for the weekend.', 'Weekend cakes');
    const owner = await server.connect(`agent=${encodeURIComponent(cakes.owner!)}&role=orchestrator&thread=${cakes.id}`);
    await said(owner, 'reply_in_thread', { thread_id: cakes.id, body: 'Listing Saturday first.' });
    const asked = await said(coordinator, 'close_thread', { thread_id: cakes.id, summary: 'Saturday is listed; Sunday is not.' });
    assert.equal(
      asked.text,
      `Asked ${cakes.owner} to wrap up thread "Weekend cakes": it reads it at the top of its next Tricot call, or is woken for it if its turn has ended, then stops its subagents and sets the thread done. If it hasn't within 3 minutes, Tricot sets it done with your summary.`,
    );
    const close = thread(cakes.id).messages.at(-1)!;
    const closeBody = "Wrap this thread up now: stop your subagents, then set it done with set_thread_status, with a summary of what landed and what didn't. If it isn't done within 3 minutes, Tricot sets it done with my summary:\n\nSaturday is listed; Sunday is not.";
    assert.deepEqual([close.said, close.mentions, close.body, thread(cakes.id).status], ['close', [cakes.owner], closeBody, 'working']);
    assert.equal(close.summary, 'Saturday is listed; Sunday is not.', 'it keeps the summary apart, to set the thread done with it');
    assert.ok(openWorkDigest(board(), 'Router')!.includes('  - you stopped: "Saturday is listed; Sunday is not."'), "Router's open work quotes the summary");
    assert.equal(askedOwner(thread(cakes.id)), true, 'unseen, it waits on its owner');
    const opened = (await owner.callTool({ name: 'get_thread', arguments: { thread_id: cakes.id } })) as ToolResult;
    assert.equal(opened.content[0].text, `Router (coordinator) stopped you in thread "Weekend cakes" [thread id: ${cakes.id}]: ${whole(closeBody)}.\nAct on it as you go. ${STEER_RULE}`);
    assert.equal(askedOwner(thread(cakes.id)), false, 'seen, it waits on it no longer');
    assert.match((await said(owner, 'set_thread_status', { status: 'done', summary: 'Saturday is listed. Sunday needs the baker.' })).text, /is done/);
    assert.equal(thread(cakes.id).status, 'done');
    // Done after its coordinator's close, its owner's session closes at once (server/sessions.ts `closed`), in the
    // reply's quiet list, which an older terminal reads too, with no quiet hour first.
    const tending = new Presence(() => {});
    tending.started(cakes.owner!, { tool: 'claude', role: { kind: 'orchestrator', thread: cakes.id } });
    const tended = heldBy(store, tending, board(), 'terminal-one', [{ name: cakes.owner!, asleep: false, at: Date.now() }], []);
    assert.deepEqual([tended.quiet, tended.closes, tended.restarts], [[cakes.owner], undefined, undefined]);
    tending.close();

    // An owner that doesn't wrap up: Tricot sets the thread done with the summary, as Router, CLOSE_WAIT_MS after the
    // close, read from what the board stored, as a server that restarted finds it (sessions.ts closesWaiting). Each
    // wrap-up reads the thread again as it comes due: one whose owner set it done, or where a person wrote after the
    // close, is left alone.
    const pies = await handOut('Bake the pies.', 'Pies');
    const piesOwner = await server.connect(`agent=${encodeURIComponent(pies.owner!)}&role=orchestrator&thread=${pies.id}`);
    await said(piesOwner, 'reply_in_thread', { thread_id: pies.id, body: 'Apple first.' });
    await said(coordinator, 'close_thread', { thread_id: pies.id, summary: 'Apple pies are baked; cherry is not.' });
    const piesClose = thread(pies.id).messages.at(-1)!;
    let clock = Date.parse(piesClose.at);
    const restartedServer = new WrapUps(store, () => clock);
    restartedServer.adopt(closesWaiting);
    clock += CLOSE_WAIT_MS - 1;
    restartedServer.sweep();
    assert.equal(thread(pies.id).status, 'working', 'not before its owner has had its time');
    clock += 1;
    const beforeFallback = board().seq;
    restartedServer.sweep();
    const fallback = thread(pies.id).messages.at(-1)!;
    assert.deepEqual([thread(pies.id).status, fallback.author, fallback.body, fallback.said], ['done', router, 'Apple pies are baked; cherry is not.', undefined]);
    assert.deepEqual(store.eventsSince(boardId, beforeFallback).map((e) => [e.type, e.actor.name]), [['thread_replied', 'Router'], ['thread_status_changed', 'Router']]);
    restartedServer.stop();
    // The summary it posts as Router is marked as the close's own (`closing`), no later word of Router's that takes the
    // close back (core/roles.ts closeStands): done so, its owner's session closes at once too, not after its quiet hour.
    assert.equal(fallback.closing, true);
    const piesTending = new Presence(() => {});
    piesTending.started(pies.owner!, { tool: 'claude', role: { kind: 'orchestrator', thread: pies.id } });
    assert.deepEqual(heldBy(store, piesTending, board(), 'terminal-one', [{ name: pies.owner!, asleep: false, at: Date.now() }], []).quiet, [pies.owner], 'the close still stands');
    piesTending.close();
    const scones = await handOut('Bake scones.', 'Scones');
    const sconesOwner = await server.connect(`agent=${encodeURIComponent(scones.owner!)}&role=orchestrator&thread=${scones.id}`);
    await said(sconesOwner, 'reply_in_thread', { thread_id: scones.id, body: 'Mixing the dough.' });
    await said(coordinator, 'close_thread', { thread_id: scones.id, summary: 'No scones this week.' });
    const sconesClose = thread(scones.id).messages.at(-1)!;
    await request('POST', `/threads/${scones.id}/messages`, { actor: 'Sam', body: 'We do need scones, keep going.' });
    const late = new WrapUps(store, () => Date.now() + CLOSE_WAIT_MS);
    late.adopt(closesWaiting);
    late.wrapUp(closeWrapUp(scones.id, sconesClose));
    late.wrapUp(closeWrapUp(cakes.id, close));
    late.sweep();
    late.stop();
    assert.deepEqual([thread(scones.id).status, thread(scones.id).messages.at(-1)!.body], ['working', 'We do need scones, keep going.'], "Sam's word after the close wins");
    assert.equal(thread(cakes.id).messages.at(-1)!.body, 'Saturday is listed. Sunday needs the baker.', 'and the summary its owner set it done with stays its last word');
    // Work that went on after a close is no longer the close's to end, restart or not (Store.closeWaiting): a follow-up
    // Router sends on into the thread closed and then done, which quotes Sam there and sets it working again with no
    // person's word after the close; and Router's own steer after a close.
    const sunday = (await request('POST', `/boards/${boardId}/threads`, { actor: 'Sam', body: "Add Sunday's cakes too." })).json as Thread;
    await said(coordinator, 'reply_in_thread', { thread_id: sunday.id, body: 'I will send it on to the weekend cakes.' });
    await said(coordinator, 'route_to_thread', { thread_id: sunday.id, message_id: sunday.messages[0].id, to_thread_id: cakes.id });
    assert.deepEqual([thread(cakes.id).status, thread(cakes.id).messages.at(-1)!.author, store.closeWaiting(cakes.id)], ['working', router, undefined]);
    const muffins = await handOut('Bake muffins.', 'Muffins');
    const muffinsOwner = await server.connect(`agent=${encodeURIComponent(muffins.owner!)}&role=orchestrator&thread=${muffins.id}`);
    await said(muffinsOwner, 'reply_in_thread', { thread_id: muffins.id, body: 'Blueberry first.' });
    await said(coordinator, 'close_thread', { thread_id: muffins.id, summary: 'No muffins this week.' });
    const muffinsClose = thread(muffins.id).messages.at(-1)!;
    assert.equal(store.closeWaiting(muffins.id)?.id, muffinsClose.id, 'until then the close stands');
    await said(coordinator, 'steer_thread', { thread_id: muffins.id, body: 'Finish the blueberry batch after all.' });
    const goneOn = new WrapUps(store, () => Date.now() + CLOSE_WAIT_MS);
    goneOn.adopt(closesWaiting);
    goneOn.wrapUp(closeWrapUp(cakes.id, close));
    goneOn.wrapUp(closeWrapUp(muffins.id, muffinsClose));
    goneOn.sweep();
    goneOn.stop();
    assert.deepEqual([thread(cakes.id).status, thread(muffins.id).status], ['working', 'working'], 'neither is set done');
    // The close no longer stands for its owner's session either (core/roles.ts closeStands, one rule for both): done
    // after that steer, it is kept for its quiet hour, not closed at once.
    await said(muffinsOwner, 'set_thread_status', { status: 'done', summary: 'The blueberry batch is baked.' });
    const keeping = new Presence(() => {});
    keeping.started(muffins.owner!, { tool: 'claude', role: { kind: 'orchestrator', thread: muffins.id } });
    assert.equal(heldBy(store, keeping, board(), 'terminal-one', [{ name: muffins.owner!, asleep: false, at: Date.now() }], []).quiet, undefined);
    keeping.close();
    // A close the loop guard held still stands: the needs-you it set as it held it is its own, and Tricot sets the work
    // done once its owner has had its time to, unless a person writes there first.
    const bagels = await handOut('Bake bagels.', 'Bagels');
    const bagelsOwner: Actor = { kind: 'agent', name: bagels.owner! };
    const bagelsSession = await server.connect(`agent=${encodeURIComponent(bagels.owner!)}&role=orchestrator&thread=${bagels.id}`);
    await said(bagelsSession, 'reply_in_thread', { thread_id: bagels.id, body: 'Proving the dough.' });
    for (const turn of [1, 2]) {
      store.postMarked(bagels.id, `Batch ${turn} is proving.`, bagelsOwner, { said: 'tell', for: 'Router' });
      store.postMarked(bagels.id, `Bake batch ${turn} hot.`, router, { said: 'steer', for: bagels.owner! });
    }
    const heldClose = await said(coordinator, 'close_thread', { thread_id: bagels.id, summary: 'Two batches are baked.' });
    assert.equal(heldClose.text, `Kept in thread "Bagels", but agents have gone back and forth there 5 times since a person last wrote, so it wakes no one and the work waits on people: Tricot sets it done with your summary in 3 minutes, unless a person writes there first.`);
    const bagelsClose = thread(bagels.id).messages.at(-1)!;
    assert.deepEqual([bagelsClose.held, thread(bagels.id).status, store.closeWaiting(bagels.id)?.id], [5, 'needs-you', bagelsClose.id]);
    const heldOn = new WrapUps(store, () => Date.parse(bagelsClose.at) + CLOSE_WAIT_MS);
    heldOn.adopt(closesWaiting);
    heldOn.sweep();
    heldOn.stop();
    assert.deepEqual([thread(bagels.id).status, thread(bagels.id).messages.at(-1)!.body], ['done', 'Two batches are baked.']);
    // An owner that answers a close by asking people, as it sets the work waiting on them, leaves it to their answer, which
    // the guard's hold above never is: Tricot doesn't set it done meanwhile (core/roles.ts closeAnswered).
    const lemon = await handOut('Bake lemon tarts.', 'Lemon tarts');
    const lemonOwner = await server.connect(`agent=${encodeURIComponent(lemon.owner!)}&role=orchestrator&thread=${lemon.id}`);
    await said(lemonOwner, 'reply_in_thread', { thread_id: lemon.id, body: 'Lemon first.' });
    await said(coordinator, 'close_thread', { thread_id: lemon.id, summary: 'No tarts this week.' });
    const lemonClose = thread(lemon.id).messages.at(-1)!;
    await said(lemonOwner, 'set_thread_status', { status: 'needs-you', summary: '@Sam the lemon tarts are half baked: shall I keep them for Monday?' });
    const askingSam = new WrapUps(store, () => Date.parse(lemonClose.at) + CLOSE_WAIT_MS);
    askingSam.adopt(closesWaiting);
    askingSam.wrapUp(closeWrapUp(lemon.id, lemonClose));
    askingSam.sweep();
    askingSam.stop();
    assert.deepEqual([thread(lemon.id).status, store.closeWaiting(lemon.id)], ['needs-you', undefined], 'its owner asked Sam');
    // A close stored before it kept its summary apart is set done with what its words ask ahead of it leave, or else its
    // whole text, held to the summary's limit (core/roles.ts closeSummaryOf).
    const buns = await handOut('Bake buns.', 'Buns');
    const bunsOwner = await server.connect(`agent=${encodeURIComponent(buns.owner!)}&role=orchestrator&thread=${buns.id}`);
    await said(bunsOwner, 'reply_in_thread', { thread_id: buns.id, body: 'Proving the dough.' });
    await said(coordinator, 'close_thread', { thread_id: buns.id, summary: 'The buns are proving; none are baked.' });
    const bunsClose = thread(buns.id).messages.at(-1)!;
    delete bunsClose.summary;
    const older = new WrapUps(store, () => Date.parse(bunsClose.at) + CLOSE_WAIT_MS);
    older.adopt(closesWaiting);
    older.sweep();
    older.stop();
    assert.deepEqual([thread(buns.id).status, thread(buns.id).messages.at(-1)!.body], ['done', 'The buns are proving; none are baked.']);
    const unworded = closeSummaryOf({ body: `Stop here. ${'Nothing more. '.repeat(80_000)}` });
    assert.deepEqual([unworded.length, unworded.startsWith('Stop here. Nothing more.')], [CLOSE_SUMMARY_LIMIT, true]);
    // A source takes back its own wrap-ups alone, by thread: the close's, as its owner sets the thread done or in review.
    const fired: string[] = [];
    const spied = (wrapUp: WrapUp, name: string): WrapUp => ({ ...wrapUp, at: 0, done: () => void fired.push(name) });
    const takes = new WrapUps(store, () => 1);
    takes.wrapUp(spied({ thread: 'th_a', by: 'pairing', at: 0, done: () => {} }, "pairing's"));
    takes.wrapUp(spied(closeWrapUp('th_b', piesClose), "a close's"));
    takes.wrapUp(spied(closeWrapUp('th_c', piesClose), 'a close taken back'));
    closeTakenBack(takes, 'th_a');
    takes.takeBack('th_b', 'pairing');
    closeTakenBack(takes, 'th_c');
    takes.sweep();
    takes.stop();
    assert.deepEqual(fired, ["pairing's", "a close's"]);
    // A thread waits on one of each source at once, as a pairing session's on its pairing's end and on its coordinator's
    // close (#31): neither takes the other's place or takes it back, and the first due goes first; each sets the thread
    // done only while it isn't already, so the other then does nothing.
    const due = (name: string, by: string, at: number): WrapUp => ({ thread: 'th_d', by, at, done: () => void fired.push(name) });
    const both = new WrapUps(store, () => 1);
    both.wrapUp(due('the close', 'close', 1));
    both.wrapUp(due("the pairing's end", 'pairing', 0));
    both.sweep();
    both.wrapUp(due('a close taken back', 'close', 1));
    both.wrapUp(due("a pairing's end that stands", 'pairing', 1));
    closeTakenBack(both, 'th_d');
    both.sweep();
    both.stop();
    assert.deepEqual(fired.slice(2), ["the pairing's end", 'the close', "a pairing's end that stands"]);

    // A restart's note: with its owner gone it starts it, ahead of other work, and the work stands as it was; with its
    // owner running, the terminal is to close that session and start it again. The owner reads the note first.
    const bread = await handOut('Bake a rye loaf.', 'Rye loaf');
    store.setThreadStatus(bread.id, 'needs-you', { kind: 'agent', name: bread.owner! }, 'Which flour?');
    const started = await said(coordinator, 'restart_thread', { thread_id: bread.id, note: 'Use the stone-ground flour, and carry on.' });
    assert.equal(started.text, `Kept your note in thread "Rye loaf", but ${bread.owner} isn't running, and nothing starts it now, as no Tricot terminal on this board holds a coordinator that starts Claude Code: it starts, and reads your note first, once Tricot's terminal runs one here.`);
    const note = thread(bread.id).messages.at(-1)!;
    assert.deepEqual([note.said, note.mentions, note.body, thread(bread.id).status], ['restart', [bread.owner], 'Use the stone-ground flour, and carry on.', 'needs-you']);
    assert.deepEqual(launchesOn(board(), () => false).filter((l) => l.thread === bread.id).map((l) => l.asked), [true], 'the note waiting on it starts its owner first');
    const restarted = await server.connect(`agent=${encodeURIComponent(bread.owner!)}&role=orchestrator&thread=${bread.id}`);
    const first = (await restarted.callTool({ name: 'get_thread', arguments: { thread_id: bread.id } })) as ToolResult;
    assert.equal(first.content[0].text, `Router (coordinator) restarted you in thread "Rye loaf" [thread id: ${bread.id}]: "Use the stone-ground flour, and carry on.".\nAct on it as you go. ${STEER_RULE}`);
    await said(restarted, 'set_thread_status', { status: 'in-review', summary: 'The loaf is baked: photos on the board.' });
    // Running in a session no Tricot terminal holds, as this one connected by hand, it isn't Tricot's to restart: the
    // restart is refused with what to do instead, and nothing is kept. One a terminal holds is closed and started again.
    assert.deepEqual(await said(coordinator, 'restart_thread', { thread_id: bread.id, note: 'Check the crust first.' }), {
      refused: true,
      text: `Tricot can't restart ${bread.owner}: it runs in a session no Tricot terminal holds, as one connected by hand, and Tricot can't restart a session it didn't start. Steer it in thread "Rye loaf" with steer_thread instead, or ask the person who runs that session to quit it: restart_thread then starts ${bread.owner} again on the same thread, with your note to read first.`,
    });
    assert.equal(thread(bread.id).messages.at(-1)!.said, undefined, 'nothing is kept of it');
    // The process Tricot's terminal started for a launch of its owner, which first connected before the restart below.
    const tick = () => new Promise((resolve) => setTimeout(resolve, 5));
    const reconnecting = roleUrl(`mcp?agent=${encodeURIComponent(bread.owner!)}`, launchRole({ thread: bread.id, title: 'Rye loaf', name: bread.owner!, agent: 'claude', at: Date.now() }).role).split('?')[1];
    await server.connect(reconnecting);
    await tick();
    const holding = new Presence(() => {});
    holding.started(bread.owner!, { tool: 'claude', role: { kind: 'orchestrator', thread: bread.id } });
    heldBy(store, holding, board(), 'terminal-one', [{ name: bread.owner!, asleep: false, at: Date.now() }], [], Date.now(), CLOSE_LISTS);
    const heldRestart = seatTools({ store, getActor: () => router, options: { presence: holding } } as unknown as ToolContext, { role: ROLE_KINDS.coordinator }).find((t) => t.name === 'restart_thread')!;
    assert.equal(
      ((await heldRestart.handler({ thread_id: bread.id, note: 'Check the crust first.' }, {} as never)) as ToolResult).content[0].text,
      `Restarting ${bread.owner} on thread "Rye loaf": Tricot closes its session and starts it again on the same thread, carrying on where its agent can, and it reads your note at the top of its first Tricot call.`,
    );
    holding.close();
    assert.equal(thread(bread.id).status, 'in-review', 'work in review may be restarted, and stays in review');
    // The session that started before the restart never reads it, nor leaves its eyes on it: it is held back from its
    // calls, the thread as it reads it, its board and its updates, so the restart still waits on its owner, which the
    // session started again reads.
    const crust = thread(bread.id).messages.at(-1)!;
    const readBy = (client: Client) =>
      Promise.all(
        [
          ['get_thread', { thread_id: bread.id }],
          ['get_board', { board_id: boardId }],
          ['get_updates', { board_id: boardId, since: board().seq - 1 }],
        ].map(async ([name, args]) => ((await client.callTool({ name: name as string, arguments: args as Record<string, unknown> })) as ToolResult).content.map((c) => c.text).join('\n')),
      );
    const read = await readBy(restarted);
    assert.match(read[0], /^# Thread "Rye loaf"/);
    assert.deepEqual(read.map((text) => text.includes('Check the crust first.')), [false, false, false], 'neither the thread, its board nor its updates say it');
    assert.equal(thread(bread.id).messages.at(-1)!.reactions, undefined);
    // The process of the session it closes, connecting again (its client started its MCP session again), is still that
    // session: its address carries the launch it was started for, and the board keeps when that launch's process first
    // connected, its start (server/presence.ts sessionStart), so the restart is held back from it too. An address claims
    // no launch later than its session connected, and one that isn't a time is left out, as for a session no launch started.
    const reconnected = await readBy(await server.connect(reconnecting));
    assert.deepEqual([/^# Thread "Rye loaf"/.test(reconnected[0]), ...reconnected.map((text) => text.includes('Check the crust first.'))], [true, false, false, false]);
    assert.equal(thread(bread.id).messages.at(-1)!.reactions, undefined, 'nor does it leave its eyes on it');
    const claimed = (launched: string) => sessionSince(roleOf({ role: 'orchestrator', thread: bread.id, launched }), 1_000);
    assert.deepEqual([claimed('500'), claimed('5000'), claimed('soon')], [500, 1_000, 1_000]);
    // Nor is it due for that session, so its terminal never wakes it for a word its updates leave out; it is for the
    // session started again, which is woken for it.
    const crustSeq = store.eventsSince(boardId, 0).find((e) => e.commentId === crust.id)!.seq;
    const waking = new Presence(() => {});
    const dueFor = (since: number) => {
      waking.started(bread.owner!, { tool: 'claude', role: { kind: 'orchestrator', thread: bread.id }, since });
      return heldBy(store, waking, board(), 'terminal-one', [{ name: bread.owner!, asleep: true, since: crustSeq - 1, at: 1 }], [], Date.now(), CLOSE_LISTS).agents[0].due;
    };
    assert.deepEqual([dueFor(Date.parse(crust.at) - 1), dueFor(Date.parse(crust.at) + 1)], [undefined, crustSeq]);
    waking.close();
    // The terminal holding it hears to close it, even on show, in a list an older terminal leaves alone, and again
    // until it has; once it let it go, its owner no longer answers, so the restart waiting on it starts it again at once.
    // The tab started again is never closed for that restart: neither before its session starts nor after.
    // A Tricot that restarted before its terminal heard didn't see that process first connect: the process, connecting
    // again to it, started when the board asked for its launch, before the restart, so it is still closed.
    const restarting = new Presence(() => {});
    const key = boardKey(board());
    const breadOwner = (since: number) => restarting.started(bread.owner!, { tool: 'claude', role: { kind: 'orchestrator', thread: bread.id }, since });
    const view = (views: { name: string; asleep: boolean; at: number }[], gone: string[] = []) => heldBy(store, restarting, board(), 'terminal-one', views, gone);
    const held = [{ name: bread.owner!, asleep: false, at: Date.now() }];
    breadOwner(restarting.sessionStart(roleOf(Object.fromEntries(new URLSearchParams(reconnecting))), Date.now()));
    const told = view(held);
    assert.deepEqual([told.restarts, told.closes, told.quiet], [[bread.owner], undefined, undefined]);
    assert.deepEqual(view(held).restarts, [bread.owner], 'said again until it closes');
    const eyed = { ...board(), threads: board().threads!.map((t) => (t.id !== bread.id ? t : { ...t, messages: t.messages.map((m) => (m.id !== crust.id ? m : { ...m, reactions: [{ emoji: '👀' as const, by: { kind: 'agent' as const, name: bread.owner! }, at: new Date().toISOString() }] })) })) };
    assert.deepEqual(heldBy(store, restarting, eyed, 'terminal-one', held, []).restarts, [bread.owner], 'whatever eyes are on it: only a session started after it sees it');
    const startsNow = () => launchesOn(board(), (name) => restarting.answers(key, name)).filter((l) => l.thread === bread.id).map((l) => l.asked);
    assert.deepEqual(startsNow(), [], 'not started while it runs');
    view([], [bread.owner!]);
    assert.deepEqual([restarting.answers(key, bread.owner!), startsNow()], [false, [true]], 'let go of, it is started again first');
    assert.equal(view(held).restarts, undefined, 'the tab started again, before its session starts');
    breadOwner(Date.parse(crust.at) + 1);
    assert.equal(view(held).restarts, undefined, 'and once it has');
    restarting.close();
    const again = await server.connect(`agent=${encodeURIComponent(bread.owner!)}&role=orchestrator&thread=${bread.id}`);
    assert.equal(
      ((await again.callTool({ name: 'get_thread', arguments: { thread_id: bread.id } })) as ToolResult).content[0].text,
      `Router (coordinator) restarted you in thread "Rye loaf" [thread id: ${bread.id}]: "Check the crust first.".\nAct on it as you go. ${STEER_RULE}`,
      'the session started again reads it first',
    );
    // A restart said while its owner is starting again, after the board asked for its launch and before its process
    // first connected (its tab started again after it crashed), is for that session: it started as its process first
    // connected, so it reads the note first and is never closed for it. That process connecting again later is still
    // that session, so a restart said after its first connection is held back from it, and closes it.
    const sourdough = await handOut('Feed the sourdough starter.', 'Sourdough');
    const starting = new Presence(() => {});
    await tick();
    const relaunch = launchRole({ thread: sourdough.id, title: 'Sourdough', name: sourdough.owner!, agent: 'claude', at: Date.now() }).role;
    const relaunched = roleUrl(`mcp?agent=${encodeURIComponent(sourdough.owner!)}`, relaunch).split('?')[1];
    await tick();
    assert.match((await said(coordinator, 'restart_thread', { thread_id: sourdough.id, note: 'Feed it rye flour.' })).text, /^Kept your note .* isn't running/);
    const fresh = await server.connect(relaunched);
    assert.match(((await fresh.callTool({ name: 'get_thread', arguments: { thread_id: sourdough.id } })) as ToolResult).content[0].text, /^Router \(coordinator\) restarted you in thread "Sourdough" \[thread id: \S+\]: "Feed it rye flour\."/, 'it reads the note first');
    const sourdoughOwner = (connected: number) => {
      starting.started(sourdough.owner!, { tool: 'claude', role: relaunch, since: starting.sessionStart(relaunch, connected) });
      return heldBy(store, starting, board(), 'terminal-one', [{ name: sourdough.owner!, asleep: false, at: Date.now() }], [], Date.now(), CLOSE_LISTS).restarts;
    };
    assert.equal(sourdoughOwner(Date.now()), undefined, 'and is never closed for it');
    await tick();
    const startingRestart = seatTools({ store, getActor: () => router, options: { presence: starting } } as unknown as ToolContext, { role: ROLE_KINDS.coordinator }).find((t) => t.name === 'restart_thread')!;
    await startingRestart.handler({ thread_id: sourdough.id, note: 'Feed it twice today.' }, {} as never);
    assert.deepEqual(sourdoughOwner(Date.now()), [sourdough.owner], 'connecting again, it is still the session a later restart closes');
    const rejoined = ((await (await server.connect(relaunched)).callTool({ name: 'get_thread', arguments: { thread_id: sourdough.id } })) as ToolResult).content[0].text;
    assert.deepEqual([/^# Thread "Sourdough"/.test(rejoined), rejoined.includes('Feed it twice today.')], [true, false]);
    starting.close();

    // What each refuses, and keeps nothing of: a thread with no owner, a quick question, its own, one another
    // coordinator speaks for, done work, work in review (for a close), and an owner Tricot doesn't start (for a
    // restart). A summary or a note is needed. A pairing session's is its coordinator's to restart, as a pairing on the
    // same page, and to close (#31).
    const refusals = async (client: Client, thread_id: string) =>
      [(await said(client, 'close_thread', { thread_id, summary: 'Stop here.' })).text, (await said(client, 'restart_thread', { thread_id, note: 'Go again.' })).text];
    const noOwner = (await request('POST', `/boards/${boardId}/threads`, { actor: 'Sam', body: 'What time do we open?' })).json as Thread;
    assert.deepEqual(await refusals(coordinator, noOwner.id), [
      'Thread "What time do we open?" has no owner, so it has no work to close: write there with reply_in_thread.',
      'Thread "What time do we open?" has no owner to restart: write there with reply_in_thread.',
    ]);
    const quick = (await request('POST', `/boards/${boardId}/threads`, { actor: 'Sam', body: 'Are we open on Monday?', door: 'canvas' })).json as Thread;
    assert.equal(quick.owner, 'Router');
    for (const text of await refusals(coordinator, quick.id)) assert.match(text, /is a quick question of the board's conversation, not work: answer it there with reply_in_thread\.$/);
    const flour = (await request('POST', `/boards/${boardId}/threads`, { actor: 'Sam', body: 'Order flour.' })).json as Thread;
    const own = store.routeToThread(flour.id, flour.messages[0].id, router, { title: 'Flour order', owner: 'Router' }).to;
    assert.deepEqual(await refusals(coordinator, own.id), ['Thread "Flour order" is yours: close_thread is for work another agent owns.', 'Thread "Flour order" is yours: restart_thread is for work another agent owns.']);
    const signs = store.addPage(boardId, 'Shop sign', { kind: 'human', name: 'Sam' });
    const pairing = store.startThread(boardId, 'Warmer colours.', { kind: 'human', name: 'Sam' }, undefined, { pageId: signs.id, owner: { name: pairingName('Claude', 'Shop sign', []), status: 'working', launch: 'claude' } });
    assert.equal(
      (await said(coordinator, 'restart_thread', { thread_id: pairing.id, note: 'Try the warm palette.' })).text,
      `Kept your note in thread "Warmer colours.", but ${pairing.owner} isn't running, and nothing starts it now, as no Tricot terminal on this board holds a coordinator that starts Claude Code: it starts, and reads your note first, once Tricot's terminal runs one here.`,
    );
    const pairingAgain = launchesOn(board(), () => false).find((l) => l.thread === pairing.id)!;
    assert.deepEqual([pairingAgain.pairing, launchRole(pairingAgain).role], [{ person: 'Sam', page: signs.id }, { kind: 'pairing', thread: pairing.id }], 'started again as a pairing on the same page');
    assert.equal(
      (await said(coordinator, 'close_thread', { thread_id: pairing.id, summary: 'The colours are warmer.' })).text,
      `Closed thread "Warmer colours.": ${pairing.owner} isn't running, so its work is done now, with your summary its last word. A person's word there sets it back to work.`,
    );
    const other = await server.connect('agent=Cody&role=coordinator');
    await said(other, 'get_board', { board_id: boardId });
    const tarts = await handOut('Price the tarts.', 'Tart prices');
    assert.deepEqual(await refusals(other, tarts.id), [
      `Thread "Tart prices" is Router's to close, as the coordinator its owner tells and asks: leave it to Router.`,
      `Thread "Tart prices" is Router's to restart, as the coordinator its owner tells and asks: leave it to Router.`,
    ]);
    assert.deepEqual(await refusals(coordinator, pies.id), ['Thread "Pies" is done already.', `Thread "Pies" is done: its work goes on with a follow-up sent on with route_to_thread, or a steer (steer_thread) to an owner that isn't running, which Tricot starts again.`]);
    assert.equal((await said(coordinator, 'close_thread', { thread_id: bread.id, summary: 'Stop here.' })).text, `Thread "Rye loaf" waits for a person's review, and done means landed: ask them in the thread to review it rather than close it.`);
    assert.throws(() => store.closeThread(bread.id, 'Stop here.', router), /waits for a person's review/);
    const byHand = await handOut('Sweep the shop.', 'Shop sweep', null);
    assert.equal((await said(coordinator, 'restart_thread', { thread_id: byHand.id, note: 'Go again.' })).text, `${byHand.owner} isn't an agent Tricot starts, so it can't start it again: steer it in thread "Shop sweep" with steer_thread.`);
    assert.equal((await said(coordinator, 'close_thread', { thread_id: tarts.id, summary: ' ' })).refused, true, 'a summary is needed');
    assert.deepEqual(
      [noOwner, quick, own, tarts, byHand].map((t) => thread(t.id).messages.some((m) => m.said === 'close' || m.said === 'restart')),
      [false, false, false, false, false],
      'nothing is kept of what it refused',
    );

    // Where a word to an owner that isn't running goes (server/sessions.ts ownerStanding): a terminal that holds a coordinator of
    // its agent kind starts it, and the answer says so, and that it reads the word first; with none, or for an owner connected by
    // hand, nothing does, and the answer says what would. A coordinator's own steer (steer_thread) to done work whose owner isn't
    // running, and that Tricot starts again, is kept and sets the work back to working, as a person's follow-up sent on does,
    // which starts its owner; where nothing would start it, a plain reply kept as a steer, or a pairing session's, it is kept and
    // the work stays done.
    const coordinators = (held: boolean) => {
      const presence = new Presence(() => {});
      presence.started('Router', { tool: 'claude', role: { kind: 'coordinator' } });
      presence.seen(boardKey(board()), 'Router');
      const terminal = () => heldBy(store, presence, board(), 'terminal-one', [{ name: 'Router', asleep: true, at: Date.now() }], []);
      if (held) terminal();
      const tool = (name: string) => seatTools({ store, getActor: () => router, options: { presence } } as unknown as ToolContext, { role: ROLE_KINDS.coordinator }).find((t) => t.name === name)!;
      return { presence, terminal, call: (name: string, args: Record<string, unknown>) => tool(name).handler(args, {} as never) as Promise<ToolResult> };
    };
    const [without, withTerminal] = [coordinators(false), coordinators(true)];
    const words = async (c: ReturnType<typeof coordinators>, name: string, args: Record<string, unknown>) => (await c.call(name, args)).content[0].text;
    const noTerminal = (kept: string) => `nothing starts it now, as no Tricot terminal on this board holds a coordinator that starts Claude Code: it starts, and reads ${kept} first, once Tricot's terminal runs one here`;
    const jam = await handOut('Boil the jam.', 'Jam');
    const standing = (c: ReturnType<typeof coordinators>, t: Thread) => ownerStanding(c.presence, board(), thread(t.id) as Thread & { owner: string });
    assert.deepEqual([standing(without, jam), standing(withTerminal, jam), standing(withTerminal, byHand)], [{ is: 'stays', why: 'no-terminal' }, { is: 'starts' }, { is: 'stays', why: 'by-hand' }]);
    assert.equal(await words(without, 'steer_thread', { thread_id: jam.id, body: 'Use plums.' }), `Kept your steer in thread "Jam", but ${jam.owner} isn't running, and ${noTerminal('your steer')}.`);
    assert.equal(
      await words(withTerminal, 'steer_thread', { thread_id: jam.id, body: 'Plums, not figs.' }),
      `Steered ${jam.owner} in thread "Jam", though it isn't running: Tricot starts it again, and it reads your steer at the top of its first Tricot call.`,
    );
    const jamLaunch = withTerminal.terminal().launches?.find((l) => l.thread === jam.id);
    assert.deepEqual([jamLaunch?.name, jamLaunch?.asked], [jam.owner, undefined], "the terminal holding the coordinator is told to start its owner, and it reads the steer first when it asks (a word waits on it)");
    assert.equal(
      await words(withTerminal, 'steer_thread', { thread_id: byHand.id, body: 'Sweep the back too.' }),
      `Kept your steer in thread "Shop sweep", but ${byHand.owner} isn't running, and Tricot doesn't start it, as it isn't an agent Tricot starts: it reads your steer once the person who runs it starts it.`,
    );
    const fudge = await handOut('Stir the fudge.', 'Fudge');
    assert.equal(
      await words(withTerminal, 'restart_thread', { thread_id: fudge.id, note: 'Stir twice.' }),
      `Starting ${fudge.owner} again on thread "Fudge": it isn't running, so Tricot starts it, carrying on where its agent can, and it reads your note at the top of its first Tricot call.`,
    );
    // Done work whose owner isn't running keeps a steer, and is set back to working with it, in one change the log records as
    // Router's, when it is Router's own steer (steer_thread) and a terminal holding its coordinator starts the owner again,
    // which the terminal is told to, and it reads the steer first.
    // Whatever sets a thread's work back to working tells those who listen (store.onReopened), which is what pairing's end waits on.
    const reopenedIds: string[] = [];
    const stopListening = store.onReopened((reopened) => reopenedIds.push(reopened.id));
    const granola = await handOut('Make the granola.', 'Granola');
    const granolaOwner: Actor = { kind: 'agent', name: granola.owner! };
    store.setThreadStatus(granola.id, 'done', granolaOwner, 'The granola is made.');
    const beforeSteer = board().seq;
    assert.equal(
      await words(withTerminal, 'steer_thread', { thread_id: granola.id, body: 'And a nut-free one.' }),
      `Steered ${granola.owner} in thread "Granola" and set its work back to working: ${granola.owner} isn't running, so Tricot starts it again, and it reads your steer at the top of its first Tricot call.`,
    );
    const nutFree = thread(granola.id).messages.at(-1)!;
    assert.deepEqual([thread(granola.id).status, nutFree.said, nutFree.body, nutFree.held], ['working', 'steer', 'And a nut-free one.', undefined]);
    assert.deepEqual(store.eventsSince(boardId, beforeSteer).map((e) => [e.type, e.actor.name]), [['thread_replied', 'Router'], ['thread_status_changed', 'Router']]);
    const steerLaunch = withTerminal.terminal().launches?.find((l) => l.thread === granola.id);
    assert.deepEqual([steerLaunch?.name, steerLaunch && launchRole(steerLaunch).role.kind], [granola.owner, 'orchestrator']);
    // A plain reply kept as a steer ("@Owner thanks") is no steer of the coordinator's own: the work stays done, nothing starts
    // its owner for it, and the answer says what would, here with no terminal holding a coordinator (the server's own presence)
    // and with one.
    store.setThreadStatus(granola.id, 'done', granolaOwner, 'The nut-free granola is made.');
    const startsAgain = `Steer it with steer_thread to set the work back to working where Tricot starts it again.`;
    const viaReply = await said(coordinator, 'reply_in_thread', { thread_id: granola.id, body: `@${granola.owner} thanks.` });
    assert.deepEqual(viaReply, {
      refused: false,
      text: `Kept it in thread "Granola" for ${granola.owner}, which isn't running: its work is done, so nothing starts it to read it. ${startsAgain} It @-mentions only the owner of the work, so it is kept as a steer: steer with steer_thread.`,
    });
    assert.deepEqual([thread(granola.id).status, thread(granola.id).messages.at(-1)!.said], ['done', 'steer']);
    const thanked = steerOwner(store, withTerminal.presence, router, granola.id, `@${granola.owner} thanks again.`, granola.owner!);
    assert.equal(thanked.answer, `Kept it in thread "Granola" for ${granola.owner}, which isn't running: its work is done, so nothing starts it to read it. ${startsAgain}`);
    assert.deepEqual([thread(granola.id).status, launchesOn(board(), () => false).some((l) => l.thread === granola.id), withTerminal.presence.unreadSteers.all().length], ['done', false, 0]);
    // Where nothing would start the owner (no terminal holds a coordinator of its agent, or it isn't an agent Tricot starts), a
    // steer is kept and the work stays done: leaving it working would leave it with no one on it.
    assert.equal(
      await words(without, 'steer_thread', { thread_id: granola.id, body: 'And the oat one.' }),
      `Kept your steer in thread "Granola" and left its work done, but ${granola.owner} isn't running, and nothing starts it now, as no Tricot terminal on this board holds a coordinator that starts Claude Code: its work stays done until a steer of yours, once Tricot's terminal runs one here, sets it back to working and starts it, and it reads both steers first.`,
    );
    store.setThreadStatus(byHand.id, 'done', { kind: 'agent', name: byHand.owner! }, 'The shop is swept.');
    assert.equal(
      await words(withTerminal, 'steer_thread', { thread_id: byHand.id, body: 'And the windows.' }),
      `Kept your steer in thread "Shop sweep" and left its work done, but ${byHand.owner} isn't running, and Tricot doesn't start it, as it isn't an agent Tricot starts: it reads your steer once the person who runs it starts it.`,
    );
    assert.deepEqual([thread(granola.id).status, thread(byHand.id).status], ['done', 'done']);
    // A pairing session's done work (closed above) is never set back by a steer, though a terminal holds its coordinator: its
    // pairing ends when its person leaves the page, so one started so would never end, and nothing starts it; its person's
    // next request on the page starts it again, and it reads the steer then.
    const owned: Actor = { kind: 'agent', name: pairing.owner! };
    assert.equal(thread(pairing.id).status, 'done');
    const beforePairing = board().seq;
    assert.equal(
      await words(withTerminal, 'steer_thread', { thread_id: pairing.id, body: 'And greener.' }),
      `Kept your steer in thread "Warmer colours.", and its work stays done: ${pairing.owner} isn't running, and a steer doesn't set a pairing session's work back to working, as its pairing ends when its person leaves the page. Its person's next request on the page starts it again, and it reads your steer first.`,
    );
    assert.deepEqual([thread(pairing.id).status, thread(pairing.id).messages.at(-1)!.said, store.eventsSince(boardId, beforePairing).map((e) => e.type)], ['done', 'steer', ['thread_replied']]);
    assert.equal(withTerminal.terminal().launches?.some((l) => l.thread === pairing.id) ?? false, false, 'nothing starts it for the steer');
    const pairedReply = await said(coordinator, 'reply_in_thread', { thread_id: pairing.id, body: `@${pairing.owner} and the sign post.` });
    assert.match(pairedReply.text, /^Kept your steer in thread "Warmer colours\.", and its work stays done: .* Its person's next request on the page starts it again, and it reads your steer first\. It @-mentions only the owner of the work, so it is kept as a steer: steer with steer_thread\.$/);
    assert.equal(thread(pairing.id).status, 'done');
    // One the loop guard held wakes no one and reopens nothing: the work waits on people.
    const pretzels = await handOut('Bake pretzels.', 'Pretzels');
    const pretzelsOwner: Actor = { kind: 'agent', name: pretzels.owner! };
    for (const turn of [1, 2]) {
      store.postMarked(pretzels.id, `Batch ${turn} is in.`, pretzelsOwner, { said: 'tell', for: 'Router' });
      store.postMarked(pretzels.id, `Bake batch ${turn} hot.`, router, { said: 'steer', for: pretzels.owner! });
    }
    store.setThreadStatus(pretzels.id, 'done', pretzelsOwner);
    const beforeHeld = board().seq;
    assert.equal(
      await words(withTerminal, 'steer_thread', { thread_id: pretzels.id, body: 'Bake batch 3 hot.' }),
      `Kept in thread "Pretzels", but agents have gone back and forth there 5 times since a person last wrote, so it wakes no one and the work waits on people.`,
    );
    assert.deepEqual([thread(pretzels.id).messages.at(-1)!.held, thread(pretzels.id).status], [5, 'needs-you']);
    assert.deepEqual(
      store.eventsSince(boardId, beforeHeld).map((e) => [e.type, e.summary.includes('waiting on people')]),
      [['thread_replied', false], ['thread_status_changed', true]],
      'the hold is the only status change: it never went back to working',
    );
    // One whose owner still runs (Pies, whose session is connected) keeps its steer as it always did, and the work stays done.
    assert.equal(thread(pies.id).status, 'done');
    const beforePies = board().seq;
    assert.equal(
      (await said(coordinator, 'steer_thread', { thread_id: pies.id, body: 'One more thing.' })).text,
      `Steered ${pies.owner} in thread "Pies": it reads it at the top of its next Tricot call, or is woken for it if its turn has ended.`,
    );
    assert.equal(thread(pies.id).status, 'done');
    assert.deepEqual(store.eventsSince(boardId, beforePies).map((e) => e.type), ['thread_replied']);
    // A close that stood is taken back by the steer that reopens the work, as by any other word of the coordinator's there, so
    // no wrap-up of it sets the work done again, nor does its owner's tab close for it.
    const crumpets = await handOut('Bake crumpets.', 'Crumpets');
    const crumpetsOwner: Actor = { kind: 'agent', name: crumpets.owner! };
    const crumpetsClose = store.postMarked(crumpets.id, 'Wrap up: the crumpets are baked.', router, { said: 'close', for: crumpets.owner!, summary: 'The crumpets are baked.' }).messages.at(-1)!;
    store.setThreadStatus(crumpets.id, 'done', crumpetsOwner, 'The crumpets are baked.');
    assert.deepEqual([thread(crumpets.id).status, closeStands(thread(crumpets.id))?.id], ['done', crumpetsClose.id]);
    assert.match(await words(withTerminal, 'steer_thread', { thread_id: crumpets.id, body: 'Bake six more.' }), /^Steered Claude · Crumpets in thread "Crumpets" and set its work back to working: /);
    assert.deepEqual([thread(crumpets.id).status, closeStands(thread(crumpets.id)), store.closeWaiting(crumpets.id), store.closesAsked().some((c) => c.thread.id === crumpets.id)], ['working', undefined, undefined, false]);
    const afterClose = new WrapUps(store, () => Date.parse(crumpetsClose.at) + 10 * CLOSE_WAIT_MS);
    afterClose.adopt(closesWaiting);
    afterClose.wrapUp(closeWrapUp(crumpets.id, crumpetsClose));
    afterClose.sweep();
    afterClose.stop();
    assert.deepEqual([thread(crumpets.id).status, thread(crumpets.id).messages.at(-1)!.body], ['working', 'Bake six more.']);
    // A steer to done work whose owner runs is kept, and the work stays done; but if its session ends before it reads it, the work
    // would be left done with a steer no one reads. The board waits on such a steer (presence.unreadSteers, in memory) and, once
    // the terminal says the owner is gone and Tricot can start it, sets the work back to working then, as Router's change, so
    // the terminal starts it to read the steer first (sessions.ts reopenUnreadSteers). One the owner read first, a plain reply
    // kept as a steer, and a pairing session's are never waited on.
    const doughKey = boardKey(board());
    const owners = new Map<string, Actor>();
    const runs = async (title: string, body: string, launch: string | null = 'claude') => {
      const made = await handOut(body, title, launch);
      owners.set(made.id, { kind: 'agent', name: made.owner! });
      withTerminal.presence.started(made.owner!, { tool: 'claude', role: { kind: 'orchestrator', thread: made.id } });
      withTerminal.presence.seen(doughKey, made.owner!);
      store.setThreadStatus(made.id, 'done', owners.get(made.id)!, `${title} is done.`);
      return made;
    };
    const report = (views: string[], gone: string[] = []) =>
      heldBy(store, withTerminal.presence, board(), 'terminal-one', views.map((name) => ({ name, asleep: true, at: Date.now() })), gone);
    const waiting = () => withTerminal.presence.unreadSteers.all().map((s) => s.thread);
    const dough = await runs('Dough', 'Knead the dough.');
    const loaf = await runs('Loaf', 'Shape the loaf.');
    const roll = await runs('Roll', 'Roll the pastry.');
    const [doughOwner, loafOwner, rollOwner] = [dough, loaf, roll].map((t) => t.owner!);
    report(['Router', doughOwner, loafOwner, rollOwner]);
    const runningWords = (title: string, owner: string) => `Steered ${owner} in thread "${title}": it reads it at the top of its next Tricot call, or is woken for it if its turn has ended.`;
    for (const [made, title] of [[dough, 'Dough'], [loaf, 'Loaf']] as const) assert.equal(await words(withTerminal, 'steer_thread', { thread_id: made.id, body: 'Use the cold water.' }), runningWords(title, made.owner!));
    assert.deepEqual([thread(dough.id).status, thread(loaf.id).status, waiting()], ['done', 'done', [dough.id, loaf.id]], 'the steers stay unread, the work done');
    // Another reply of Router's, kept as a steer in all but name, is none to wait on.
    steerOwner(store, withTerminal.presence, router, roll.id, `@${rollOwner} thanks.`, rollOwner);
    assert.deepEqual(waiting(), [dough.id, loaf.id]);
    // Loaf's owner reads its steer, as its next call opens with it (mcp/steers.ts): the work stays done, and it is waited on no more.
    store.seeMessages(loaf.id, owners.get(loaf.id)!, [thread(loaf.id).messages.at(-1)!.id]);
    // The owners run on in the terminal's next view: nothing changes.
    assert.equal(report(['Router', doughOwner, loafOwner, rollOwner]).launches?.some((l) => l.thread === dough.id) ?? false, false);
    assert.deepEqual([thread(dough.id).status, waiting()], ['done', [dough.id]], "and Loaf's steer, read, is let go of");
    // Dough's session ends before it reads its steer, and the terminal lets it go: the same report sets the work back to working
    // and tells the terminal to start its owner, which reads the steer first.
    const beforeEnd = board().seq;
    const gone = report(['Router', loafOwner, rollOwner], [doughOwner]);
    assert.deepEqual([thread(dough.id).status, waiting()], ['working', []]);
    const reopenedFor = store.eventsSince(boardId, beforeEnd).filter((e) => e.type === 'thread_status_changed');
    assert.deepEqual(reopenedFor.map((e) => [e.actor.name, e.summary]), [['Router', `set the work of thread "Dough" back to work with its steer to ${doughOwner}, whose session ended before it read it`]]);
    const doughLaunch = gone.launches?.find((l) => l.thread === dough.id);
    assert.deepEqual([doughLaunch?.name, doughLaunch?.asked], [doughOwner, true], 'started again, a word waiting for it');
    // Loaf's, whose steer it read, stays done when it ends; nothing starts it.
    const loafGone = report(['Router', rollOwner], [loafOwner]);
    assert.deepEqual([thread(loaf.id).status, loafGone.launches?.some((l) => l.thread === loaf.id) ?? false], ['done', false]);
    // A pairing session's done work isn't waited on either, as no steer sets it back to working.
    const pairingRuns = coordinators(true);
    pairingRuns.presence.started(pairing.owner!, { tool: 'claude', role: { kind: 'pairing', thread: pairing.id } });
    pairingRuns.presence.seen(doughKey, pairing.owner!);
    assert.equal(thread(pairing.id).status, 'done');
    assert.match(await words(pairingRuns, 'steer_thread', { thread_id: pairing.id, body: 'And the shop door.' }), /^Steered /);
    assert.deepEqual(pairingRuns.presence.unreadSteers.all(), []);
    // A person's follow-up sent on to it sets it working, and says what becomes of it: with a terminal holding the coordinator,
    // Tricot starts its owner again, which the terminal is told to as a pairing on the same page; without one, nothing does.
    const followUp = async (c: ReturnType<typeof coordinators>, body: string) => {
      const asked = (await request('POST', `/boards/${boardId}/threads`, { actor: 'Sam', body })).json as Thread;
      store.postToThread(asked.id, 'Sending it on to the shop sign.', router);
      return words(c, 'route_to_thread', { thread_id: asked.id, message_id: asked.messages[0].id, to_thread_id: pairing.id });
    };
    const sent = `Sent it to thread "Warmer colours." [thread id: ${pairing.id}], which ${pairing.owner} owns: `;
    store.setThreadStatus(pairing.id, 'done', owned, 'The shop door is greener too.');
    assert.equal(thread(pairing.id).status, 'done');
    assert.ok((await followUp(withTerminal, 'Is the shop sign greener yet?')).startsWith(`${sent}it isn't running, so Tricot starts it again to read it. You said where it went`));
    assert.equal(thread(pairing.id).status, 'working');
    const sentLaunch = withTerminal.terminal().launches?.find((l) => l.thread === pairing.id);
    assert.deepEqual([sentLaunch?.pairing, sentLaunch && launchRole(sentLaunch).role.kind], [{ person: 'Sam', page: signs.id }, 'pairing']);
    assert.ok((await followUp(without, 'And the sign post?')).startsWith(`${sent}it isn't running, and ${noTerminal('this')}. You said where it went`));
    // An owner that runs hears it now, as it always did.
    const piesAsk = (await request('POST', `/boards/${boardId}/threads`, { actor: 'Sam', body: 'Is the apple pie cooling?' })).json as Thread;
    store.postToThread(piesAsk.id, 'Sending it on to the pies.', router);
    const heard = await said(coordinator, 'route_to_thread', { thread_id: piesAsk.id, message_id: piesAsk.messages[0].id, to_thread_id: pies.id });
    assert.ok(heard.text.startsWith(`Sent it to thread "Pies" [thread id: ${pies.id}], which ${pies.owner} owns: it hears it now. You said where it went`), heard.text);
    // Each of them told those who listen: a steer that set the work back to working, the board setting it back for a steer its
    // owner never read, and a follow-up sent on (to the pairing session and to Pies, whose owner runs); never work that stayed done.
    stopListening();
    assert.deepEqual([granola, crumpets, dough, pairing, pies, loaf, byHand].map((t) => reopenedIds.includes(t.id)), [true, true, true, true, true, false, false]);
  });

  // A terminal's report names the close lists it acts on (core/wakeWire.ts `hears`), and a report that names none is
  // 0.0.7's, which leaves a restart alone: an update restarts the board but not a terminal already running. The board
  // keeps what each terminal hears with the owners it holds, and restart_thread tells the coordinator plainly when the
  // terminal holding a running owner won't hear it, and what to do. Both sides read what the other leaves out as its
  // older version would mean it, so either may be the newer.
  it("keeps which close lists each terminal acts on, and says when a running owner's terminal won't hear a restart", async () => {
    const boardId = (await request('POST', '/boards', { actor: 'Sam', title: 'Dairy' })).json.id as string;
    const board = () => store.getBoard(boardId);
    const router: Actor = { kind: 'agent', name: 'Router' };
    const handOut = async (body: string, title: string) => {
      const asked = (await request('POST', `/boards/${boardId}/threads`, { actor: 'Sam', body })).json as Thread;
      return store.routeToThread(asked.id, asked.messages[0].id, router, { title, owner: `Claude · ${title}`, launch: 'claude' }).to;
    };
    const butter = await handOut('Churn the butter.', 'Butter');
    const cheese = await handOut('Age the cheese.', 'Cheese');
    const presence = new Presence(() => {});
    const key = boardKey(board());
    for (const work of [butter, cheese]) presence.started(work.owner!, { tool: 'claude', role: { kind: 'orchestrator', thread: work.id }, since: Date.now() - 60_000 });
    const report = (holder: string, owner: string, hears?: readonly string[]) => heldBy(store, presence, board(), holder, [{ name: owner, asleep: false, at: Date.now() }], [], Date.now(), hearsOf({ hears }));

    // What a report says it hears, as the board's schema reads it: any word, a newer terminal's list this board doesn't
    // know passed over rather than refused, and none from an older terminal, which hears 0.0.7's lists; and a field the
    // schema doesn't know is dropped, so a newer terminal's report still reaches an older board.
    const parsed = wakesSchema.parse({ holder: 'terminal-new', agents: [], hears: [...CLOSE_LISTS, 'pauses'], later: true });
    assert.deepEqual([hearsOf(parsed), hearsOf({}), 'later' in parsed], [[...CLOSE_LISTS], ['closes', 'quiet'], false]);
    report('terminal-old', butter.owner!);
    report('terminal-new', cheese.owner!, [...CLOSE_LISTS, 'pauses']);
    assert.deepEqual([presence.sleepers.held(key, butter.owner!)?.hears, presence.sleepers.held(key, cheese.owner!)?.hears], [['closes', 'quiet'], [...CLOSE_LISTS]]);

    const coordinator = seatTools({ store, getActor: () => router, options: { presence } } as unknown as ToolContext, { role: ROLE_KINDS.coordinator });
    const restart = async (thread_id: string, note: string) => ((await coordinator.find((t) => t.name === 'restart_thread')!.handler({ thread_id, note }, {} as never)) as ToolResult).content[0].text;
    assert.equal(
      await restart(butter.id, 'Use the cold cream.'),
      `Kept your note in thread "Butter", but ${butter.owner} isn't restarted: the Tricot terminal it runs in is older than this Tricot (an update restarts Tricot, not a terminal already running) and doesn't close a session for a restart, so its session runs on and never reads your note. Ask the person to quit that terminal's tricot command and run it again: ${butter.owner} then starts again on the same thread, carrying on where its agent can, and it reads your note at the top of its first Tricot call.`,
    );
    assert.equal(
      await restart(cheese.id, 'Turn the wheels first.'),
      `Restarting ${cheese.owner} on thread "Cheese": Tricot closes its session and starts it again on the same thread, carrying on where its agent can, and it reads your note at the top of its first Tricot call.`,
    );
    assert.deepEqual([report('terminal-old', butter.owner!).restarts, report('terminal-new', cheese.owner!, CLOSE_LISTS).restarts], [[butter.owner], [cheese.owner]], 'the reply names both, and only the newer terminal acts on it');

    // A running owner no terminal holds, that Tricot's terminal started for a launch (its address says so): one of an
    // agent the terminal wakes is held from the terminal's next report, a few seconds after it started, so the restart
    // closes it then; one of an agent it doesn't wake it never holds, so the note is kept for its next start, and the
    // coordinator is told how. One connected by hand is refused, as above.
    const cream = await handOut('Whip the cream.', 'Cream');
    const yogurtAsk = (await request('POST', `/boards/${boardId}/threads`, { actor: 'Sam', body: 'Set the yogurt.' })).json as Thread;
    const yogurt = store.routeToThread(yogurtAsk.id, yogurtAsk.messages[0].id, router, { title: 'Yogurt', owner: 'Gemini · Yogurt', launch: 'gemini' }).to;
    for (const [work, tool] of [[cream, 'claude'], [yogurt, 'gemini']] as const) {
      presence.started(work.owner!, { tool, role: { kind: 'orchestrator', thread: work.id, launched: Date.now() - 60_000 }, since: Date.now() - 60_000 });
      presence.seen(key, work.owner!);
    }
    assert.equal(
      await restart(cream.id, 'Whip it stiff.'),
      `Restarting ${cream.owner} on thread "Cream": Tricot closes its session and starts it again on the same thread, carrying on where its agent can, and it reads your note at the top of its first Tricot call.`,
    );
    assert.deepEqual(report('terminal-new', cream.owner!, CLOSE_LISTS).restarts, [cream.owner], 'closed once its terminal reports it');
    assert.equal(
      await restart(yogurt.id, 'Use whole milk.'),
      `Kept your note in thread "Yogurt", but Gemini · Yogurt isn't restarted: Tricot's terminal started it, but closes only the agents it wakes, and Gemini CLI isn't one, so its session runs on and never reads your note. Ask the person to quit Gemini · Yogurt in its tab of Tricot's terminal: Tricot then starts it again on the same thread, carrying on where its agent can, and it reads your note at the top of its first Tricot call.`,
    );
    assert.deepEqual(['Cream', 'Yogurt'].map((title) => board().threads!.find((t) => t.title === title)!.messages.at(-1)!.said), ['restart', 'restart']);
    presence.close();
  });

  // Where a thread sits (#19, #21, #27, #31; core/lineage.ts), read from the threads as they are: its parent is the agent
  // that sent it its work, else the agent that started it, and a pairing session's the coordinator that started it; an agent's children are the work it sent on; a thread's peers, the rest of its parent's and the pairing
  // sessions'; the people above it, who asked and wrote there.
  it("works out a thread's parent, children, peers and people above from the threads, with two coordinators on the board", () => {
    const sam: Actor = { kind: 'human', name: 'Sam' };
    const ana: Actor = { kind: 'human', name: 'Ana' };
    const router: Actor = { kind: 'agent', name: 'Router' };
    const cody: Actor = { kind: 'agent', name: 'Cody' };
    const boardId = store.createBoard({ title: 'Lineage' }, sam).id;
    const ask = (body: string, by = sam) => store.startThread(boardId, body, by);
    const send = (asked: Thread, by: Actor, title: string, owner: string) => store.routeToThread(asked.id, asked.messages[0].id, by, { title, owner, launch: 'claude' }).to;
    const searchAsk = ask('Build the search page.');
    const search = send(searchAsk, router, 'Search page', 'Claude · Search page');
    const filters = send(ask('Add filters to it.'), router, 'Filters', 'Claude · Filters');
    const footer = send(ask('Fix the footer.', ana), cody, 'Footer', 'Claude · Footer');
    // Sam follows the search page up where he asked it, and Cody sends that on: Router stays its parent.
    const followUp = store.postToThread(searchAsk.id, 'And make it fast.', sam).messages.at(-1)!;
    store.routeToThread(searchAsk.id, followUp.id, cody, { threadId: search.id });
    const planned = store.startThread(boardId, 'Plan the release.', router);
    const pairing = store.startThread(boardId, 'Tighten the hero copy.', sam, undefined, { owner: { name: pairingName('Claude', 'Board Context', []), status: 'working', launch: 'claude' } });
    const board = () => store.getBoard(boardId);
    const ids = (threads: Thread[]) => threads.map((t) => t.id);

    assert.deepEqual(
      [search, footer, planned, pairing, searchAsk].map((t) => parentOf(board(), t)),
      [{ kind: 'agent', name: 'Router' }, { kind: 'agent', name: 'Cody' }, { kind: 'agent', name: 'Router' }, { kind: 'coordinator' }, undefined],
      "the agent that sent it its work, the agent that started it, the board's coordinator, and none for a person's question",
    );
    assert.deepEqual(sentOnBy(board(), search), ['Router', 'Cody'], 'the first to send it on is its parent');
    assert.deepEqual([ids(childrenOf(board(), 'Router')), ids(childrenOf(board(), 'cody')), ids(childrenOf(board(), 'Sam'))], [[search.id, filters.id], [footer.id], []], 'the work each sent on, never a thread with no status');
    assert.deepEqual(
      [ids(peersOf(board(), search)), ids(peersOf(board(), footer)), ids(peersOf(board(), pairing))],
      [[filters.id, pairing.id], [pairing.id], [search.id, filters.id, footer.id]],
      "a pairing session's thread is a peer of every coordinator's work, and it of theirs",
    );
    store.postToThread(search.id, 'Keep the old URLs working.', ana);
    assert.deepEqual([peopleAbove(board(), board().threads!.find((t) => t.id === search.id)!), peopleAbove(board(), footer), peopleAbove(board(), pairing)], [['Sam', 'Ana'], ['Ana'], ['Sam']], 'who asked what was sent on, then who wrote there');

    // What follows from it: the open work is the threads that have a parent, a pairing session's too, with whose pairing
    // it is; a pairing session's owner tells and asks the coordinator that started it, else the one seen last, which alone
    // steers it; and done work
    // wakes the agent that sent it on and whoever sent a follow-up on to it, a pairing's no coordinator.
    assert.match(openWorkDigest(board())!, /^## Open work \(4\)/);
    // An owner no session answers for on the board now is marked not running, and only then does the how line say what
    // to do with one (#29): with every owner running, it reads as with no one to ask. Only work the reader may close and
    // restart is marked (core/whoAnswers.ts maySay): its own, and a pairing it answers; another coordinator's is left to it.
    const here = [router, cody].map((a, at) => ({ name: a.name, state: 'listening' as const, coordinator: true as const, lastSeen: new Date(Date.now() - at * 1000).toISOString() }));
    const running = (...names: string[]) => (name: string) => names.includes(name);
    assert.equal(openWorkDigest(board(), 'Router', running(search.owner!, filters.owner!, footer.owner!, pairing.owner!), here), openWorkDigest(board(), 'Router'), 'owners that run read as before');
    const stopped = (viewer: string) => openWorkDigest(board(), viewer, running(search.owner!), here)!.split('\n');
    assert.equal(
      stopped('Router')[1],
      "The work handed out and not done: each owner's open asks first, then the latest tells and steers. Answer an open ask with steer_thread. A thread marked not running has no session of its owner on the board: close it with close_thread if its work is over, or restart it with restart_thread.",
    );
    assert.deepEqual(
      stopped('Router').filter((line) => line.startsWith('- ')).sort(),
      [
        `- thread "Filters" [thread id: ${filters.id}] · Claude · Filters, at work · not running`,
        `- thread "Footer" [thread id: ${footer.id}] · Claude · Footer, at work`,
        `- thread "Search page" [thread id: ${search.id}] · Claude · Search page, at work`,
        `- thread "Tighten the hero copy." [thread id: ${pairing.id}] · ${pairing.owner}, at work · Sam's pairing on the board's own canvas · not running`,
      ],
      "the line of the thread whose owner doesn't run ends so",
    );
    assert.deepEqual(
      stopped('Cody').filter((line) => line.endsWith('· not running')),
      [`- thread "Footer" [thread id: ${footer.id}] · Claude · Footer, at work · not running`],
      "Cody's open work marks its own alone",
    );
    assert.deepEqual([answeringCoordinator(board(), footer, here), answeringCoordinator(board(), pairing, here), answeringCoordinator(board(), pairing, here.slice(1))], ['Cody', 'Router', 'Cody']);
    assert.deepEqual(['Router', 'Cody', pairing.owner!].map((name) => maySay(TALK_KINDS.steer, board(), pairing, name, here)), [true, false, false], 'with none of its kind here, the coordinator seen last steers a pairing, and no other agent');
    assert.deepEqual(
      launchesOn(board(), () => false, here).map((l) => [l.name, l.parent, l.sentBy]),
      [['Claude · Search page', 'Router', undefined], ['Claude · Filters', 'Router', undefined], ['Claude · Footer', 'Cody', undefined], [pairing.owner, 'Router', undefined]],
      'each owner Tricot starts is told of its parent; a pairing session, with no coordinator of its kind here, of the one seen last, standing in for no one',
    );
    // With Router gone, Cody stands in for it, and the owners Router sent work to are told so.
    const standIn = launchesOn(board(), () => false, here.slice(1)).find((l) => l.thread === search.id)!;
    assert.deepEqual([standIn.parent, standIn.sentBy], ['Cody', 'Router']);
    assert.match(launchRole(standIn).message, /end with set_thread_status\. Your coordinator is Cody, standing in for Router, who sent you this work: tell it findings/);
    assert.match(launchRole(standIn, undefined, true).message, /answer what is new there\. Your coordinator is Cody, standing in for Router, who sent you this work\.$/);
    assert.equal(launchesOn(board(), () => false, here.slice(1)).find((l) => l.thread === footer.id)!.sentBy, undefined, 'none for its own parent');
    store.setThreadStatus(search.id, 'done', { kind: 'agent', name: search.owner! });
    const done = store.eventsSince(boardId, board().seq - 1).at(-1)!;
    assert.deepEqual(['Router', 'Cody', 'Codex'].map((agent) => concernsAgent(done, board(), agent)), [true, true, false]);
    store.setThreadStatus(pairing.id, 'done', { kind: 'agent', name: pairing.owner! }, 'The hero copy is tighter.');
    const paired = store.eventsSince(boardId, board().seq - 1).at(-1)!;
    assert.deepEqual(['Router', 'Cody'].map((agent) => concernsAgent(paired, board(), agent)), [false, false], "a pairing's done is its person's to read on Home");
  });

  // #19, #32 (core/ownerNews.ts): a thread's owner reads in its updates what is about its thread, what concerns it alone
  // (never a person's message for any agent, which neither reaches nor wakes it), and a tell of one of its peers (the other owners its parent sent work to, and the pairing sessions, core/lineage.ts) that
  // meets its work: it shares a topic with it (its thread's, which route_to_thread gave, or one its own tells named), or
  // names a file its work touches (one its own tells name, or one its steps changed, in a turn that ended too) or one in
  // the folder of such a file, when that folder is two levels deep or more: neither the repository's top nor a folder at
  // the top (test/) is shared. A tell from a thread another coordinator sent on is left out,
  // though it names one of its files. The rest is counted, and the Unread count of its tool results agrees. A plain
  // session reads every event, as it did, and a tell wakes no owner it is not for. The teller hears who reads it by its
  // topics, and the board's topics when it names a new one; the coordinator's open work names each thread's.
  it("carries a thread owner's updates only what is for it, and its peers' tells on its topics, files and folders", async () => {
    const boardId = (await request('POST', '/boards', { actor: 'Sam', title: 'Checkout' })).json.id as string;
    const router: Actor = { kind: 'agent', name: 'Router' };
    const route = async (body: string, title: string, topics: string[], by = router) => {
      const asked = (await request('POST', `/boards/${boardId}/threads`, { actor: 'Sam', body })).json as Thread;
      return store.routeToThread(asked.id, asked.messages[0].id, by, { title, owner: `Claude · ${title}`, launch: 'claude', topics }).to;
    };
    const footer = await route('Fix the footer on phones.', 'Footer', [' Footer ', 'Small \n Screens', 'footer']);
    assert.deepEqual(footer.topics, ['footer', 'small screens'], 'on one line, in lower case and once');
    const cart = await route('Show the cart total.', 'Cart', ['cart']);
    const header = await route('Pin the header.', 'Header', ['footer'], { kind: 'agent', name: 'Cody' });
    assert.deepEqual(peersOf(store.getBoard(boardId), footer).map((t) => t.id), [cart.id], 'Router sent Cart on too; Cody sent Header');
    const [footerOwner, cartOwner, headerOwner] = [footer, cart, header].map((t): Actor => ({ kind: 'agent', name: t.owner! }));
    const owner = await server.connect(`agent=${encodeURIComponent(footer.owner!)}&role=orchestrator&thread=${footer.id}`);
    const read = async (name: string, args: Record<string, unknown>) => ((await owner.callTool({ name, arguments: args })) as ToolResult).content.map((c) => c.text).join('\n');
    await read('get_thread', { thread_id: footer.id });
    await callText('Codex', 'get_thread', { thread_id: footer.id });
    // Its work touches footer.css and package.json, which its own tell names with the topic layout, and grid.tsx and
    // threads.test.ts, which its steps changed in a turn that has ended.
    store.postMarked(footer.id, 'The footer is fixed to the viewport.', footerOwner, { said: 'tell', for: 'Router', files: ['src/footer/footer.css', 'package.json'], topics: ['Layout'] });
    const step = (input: Record<string, unknown>) => request('POST', `/agents/${encodeURIComponent(footer.owner!)}/steps`, { session: 's1', thread: footer.id, ...input });
    assert.equal((await step({ text: 'Editing src/layout/grid.tsx', files: ['src/layout/grid.tsx', 'test/threads.test.ts'] })).status, 201);
    await step({ text: 'Done for now', done: true });
    await step({ text: 'Reading src/footer/footer.css' });
    const tell = (body: string, files: string[], topics?: string[]) => store.postMarked(cart.id, body, cartOwner, { said: 'tell', for: 'Router', files, ...(topics && { topics }) });
    const elsewhere = (body: string) => store.postMarked(header.id, body, headerOwner, { said: 'tell', for: 'Cody', files: ['src/footer/footer.css'], topics: ['footer'] });
    assert.throws(() => store.postMarked(cart.id, 'Which total?', cartOwner, { said: 'ask', for: 'Router', topics: ['cart'] }), /Only a tell names its topics: leave them out of an ask\.$/);
    assert.throws(() => tell('Six of them.', [], ['a', 'b', 'c', 'd', 'e', 'f']), /Name at most 5 topics at once\.$/);
    // A person's pairing session has the coordinator that started it for a parent, which only presence tells (#31): a
    // peer of every thread a coordinator sent work to.
    const pairing = store.startThread(boardId, 'Tidy the footer copy.', { kind: 'human', name: 'Sam' }, undefined, { owner: { name: pairingName('Claude', 'Footer', []), status: 'working', launch: 'claude' } });
    assert.deepEqual(peersOf(store.getBoard(boardId), footer).map((t) => t.id), [cart.id, pairing.id]);
    const since = store.getBoard(boardId).seq;
    store.postToThread(cart.id, 'Reading the cart totals.', cartOwner);
    await request('POST', `/threads/${cart.id}/messages`, { actor: 'Sam', body: 'Totals in euros.' });
    const pair = (body: string, files: string[], topics?: string[]) => store.postMarked(pairing.id, body, { kind: 'agent', name: pairing.owner! }, { said: 'tell', for: 'Router', files, ...(topics && { topics }) });
    tell('The total sits under the footer.', ['src/cart/total.ts', ' src/footer/footer.css ']);
    elsewhere('The header overlaps the footer.');
    pair('The footer copy is shorter.', ['src/footer/footer.css']);
    tell('Only the cart changes.', ['src/cart/total.ts'], ['cart']);
    tell('The readme says so.', ['README.md']);
    // A person's word there keeps the owners' run of talk under the loop guard's limit.
    await request('POST', `/threads/${cart.id}/messages`, { actor: 'Sam', body: 'Round them down.' });
    tell('The layout grid gains a row.', ['src/layout/grid.tsx']);
    tell('The other tests pass.', ['test/other.test.ts']);
    pair('The footer links get an icon.', ['src/footer/icon.svg']);
    pair('Totals wrap on small screens.', [], ['Small Screens']);
    pair('The grid takes the layout tokens.', [], ['layout']);
    await request('POST', `/threads/${footer.id}/messages`, { actor: 'Sam', body: 'Tablets too.' });
    store.postMarked(footer.id, 'Check small phones first.', router, { said: 'steer', for: footer.owner! });
    await request('POST', `/boards/${boardId}/threads`, { actor: 'Sam', body: 'Can someone check the logo?' });
    for (const body of ['The total sits under the footer.', 'Totals wrap on small screens.']) {
      const shared = store.eventsSince(boardId, since).find((e) => e.summary.includes(body))!;
      assert.equal(concernsAgent(shared, store.getBoard(boardId), footer.owner!), false, `a tell on its files or topics never wakes it: it reads it when it next looks: ${body}`);
    }
    const logo = store.eventsSince(boardId, since).at(-1)!;
    assert.deepEqual([concernsAgent(logo, store.getBoard(boardId), footer.owner!), concernsAgent(logo, store.getBoard(boardId), footer.owner!, { reads: 'thread' })], [true, false], 'a message for any agent concerns an agent that reads the whole board, and not one that reads its thread');

    const owned = await read('get_updates', { board_id: boardId, since });
    const plain = await callText('Codex', 'get_updates', { board_id: boardId, since });
    assert.ok(owned.includes(`told Router in thread "Cart" [thread id: ${cart.id}]: "The total sits under the footer.". It touches src/cart/total.ts and src/footer/footer.css. News: it is for Router, not you.`), owned);
    assert.ok(owned.includes(`told Router in thread "Tidy the footer copy." [thread id: ${pairing.id}]: "Totals wrap on small screens.". It's about small screens. News: it is for Router, not you.`), 'a topic of its thread, and no file');
    assert.ok(owned.includes(`"The grid takes the layout tokens.". It's about layout. News:`), 'a topic its own tell named');
    assert.ok(owned.includes('"The layout grid gains a row.". It touches src/layout/grid.tsx.'), 'a file its steps changed, in a turn that ended');
    assert.ok(owned.includes('"The footer links get an icon.". It touches src/footer/icon.svg.'), 'a file in a folder its work touches, two levels deep');
    assert.ok(owned.includes(`told Router in thread "Tidy the footer copy." [thread id: ${pairing.id}]: "The footer copy is shorter.". It touches src/footer/footer.css.`), "a pairing session's tell on one of its files");
    for (const kept of ['Tablets too.', 'Check small phones first.']) assert.ok(owned.includes(kept), `about its thread: ${kept}`);
    assert.ok(!owned.includes('Can someone check the logo?') && plain.includes('Can someone check the logo?'), "a person's message for any agent is the board's, not its owner's: neither its event nor what waits on agents names it");
    for (const left of ['Reading the cart totals.', 'Sam (human) asked Claude · Cart in thread "Cart"', 'Only the cart changes.', 'The readme says so.', 'The other tests pass.', 'The header overlaps the footer.']) {
      assert.ok(!owned.includes(left) && plain.includes(left), `another thread's chatter, a peer's tell on no topic, file or folder of its own (the repository's top, and test/ at the top, are none), and a tell from outside its peers: ${left}`);
    }
    assert.match(owned, /\nCursor: \d+\n8 other events on the board left out: get_board or get_thread reads them\.(\n|$)/);
    assert.doesNotMatch(plain, /left out/, 'a plain session reads every event');

    // Its tool results count only what it reads.
    store.postToThread(cart.id, 'Still on the totals.', cartOwner);
    elsewhere('The header grows on tablets.');
    assert.doesNotMatch(await read('get_thread', { thread_id: footer.id }), /Unread on this board/);
    assert.match(await read('get_updates', { board_id: boardId, since: store.getBoard(boardId).seq - 2 }), /^No new activity for you\. Cursor: \d+\n2 other events on the board left out: get_board or get_thread reads them\./);
    tell('The cart moves above the footer.', ['src/footer/footer.css']);
    assert.match(await read('get_thread', { thread_id: footer.id }), /Unread on this board: 1 update from others since you last checked \(latest: Claude · Cart told Router in thread "Cart"/);
    assert.match(await callText('Codex', 'get_thread', { thread_id: footer.id }), /Unread on this board: 3 updates from others/);

    // The topics are said where they are reused: in the thread, in the open work, and to a teller, who hears who reads
    // its tell by them and, for a topic new to the board, the board's.
    assert.match(await read('get_thread', { thread_id: footer.id }), /\nTopics of its work: footer, small screens, layout\.\n/);
    assert.ok(openWorkDigest(store.getBoard(boardId))!.includes(`\n- thread "Footer" [thread id: ${footer.id}] · ${footer.owner}, at work · topics: footer, small screens, layout\n`));
    const cartSession = await server.connect(`agent=${encodeURIComponent(cart.owner!)}&role=orchestrator&thread=${cart.id}`);
    const toldResult = ((await cartSession.callTool({ name: 'tell_coordinator', arguments: { body: 'The footer moves up.', topics: ['Footer', 'checkout'] } })) as ToolResult).content[0].text;
    const [, inUse] = toldResult.match(/ By its topics, Claude · Footer reads it too\. checkout is new to the board, whose topics are (.+): reuse those where they fit\.$/) ?? [];
    assert.deepEqual(inUse?.split(', ').sort(), ['cart', 'footer', 'layout', 'small screens'], toldResult);
    // A message sent on to a thread of the board adds to its topics.
    const followUp = (await request('POST', `/boards/${boardId}/threads`, { actor: 'Sam', body: 'And the totals in the footer?' })).json as Thread;
    store.routeToThread(followUp.id, followUp.messages[0].id, router, { threadId: cart.id, topics: ['Checkout', 'cart'] });
    assert.deepEqual(store.getThread(cart.id).thread.topics, ['cart', 'checkout']);

    // Files compare as paths: a step's, as the hook sends it, with Windows' separators or clipped to its first 80
    // characters, meets a tell that names the file whole, with a leading ./ or not; a clipped one is no folder of its own.
    const deep = `src/checkout/${'payment-method-selection/'.repeat(3)}card-form.tsx`;
    const findings = store.getBoard(boardId).seq;
    tell('The card form loses focus.', [deep]);
    tell('The total rounds down.', ['./src/checkout.ts']);
    tell('The method list scrolls.', [`${deep.slice(0, 63)}index.ts`]);
    const kept = (worked: string[]) => ownerNews(store.eventsSince(boardId, findings), store.getBoard(boardId), { name: footer.owner!, thread: footer.id, worked }).kept.map((e) => store.getThread(cart.id).thread.messages.find((m) => m.id === e.commentId)?.body);
    assert.deepEqual(kept([]), [], 'before its steps touch them');
    assert.deepEqual(kept(['src\\checkout.ts', `${deep.replace(/\//g, '\\').slice(0, 79)}…`]), ['The card form loses focus.', 'The total rounds down.']);
  });

  // core/roles.ts: a pairing session of its own, one for a page (a Sketchbook page, Files, or the board context). Pairing
  // as a new session names it after the page, none another holds; the person's request on any of its blocks, once kept,
  // makes its thread, and a note or a refused comment makes none; the terminal holding the coordinator is told to start
  // it with the pairing role and its brief, apart from the orchestrators' cap; moving between its pieces goes on in it;
  // leaving the page tells it alone to set its thread done, which is its one Done line; a reply from Home on its page
  // starts it again, and Tricot sets it done when its agent doesn't.
  it('starts a pairing session of its own for a page on the first request, tells it when the pairing there ends, and starts it again from a reply', async () => {
    const sam: Actor = { kind: 'human', name: 'Sam' };
    const boardId = (await request('POST', '/boards', { actor: 'Sam', title: 'Pairing' })).json.id as string;
    const coordinator = await server.connect('agent=Router&role=coordinator');
    await coordinator.callTool({ name: 'get_board', arguments: { board_id: boardId } });
    const page = store.addPage(boardId, 'Mood board', sam);
    const code = (path: string) => store.addBlock({ pageId: page.id }, { content: { type: 'code', path, text: 'let a = 1;\nlet b = 2;' } }, sam);
    const block = code('src/cart.ts');
    const second = code('src/total.ts');
    const started = await request('POST', '/pairing', { actor: 'Sam', blockId: block.id, part: 'code', launch: 'claude' });
    const session = started.json as PairingSession;
    assert.deepEqual([started.status, session.agent, session.launch], [201, 'Claude · Pair Mood board', 'claude'], 'named after the page');
    const onSecond = (await request('POST', '/pairing', { actor: 'Sam', blockId: second.id, part: 'code', launch: 'claude' })).json as PairingSession;
    assert.equal(onSecond.agent, session.agent, 'another piece of the page is the same session');
    const other = (await request('POST', '/pairing', { actor: 'Pat', blockId: block.id, part: 'code', launch: 'claude' })).json as PairingSession;
    assert.equal(other.agent, 'Claude · Pair Mood board 2', "another person's, not up yet either, takes a name of its own");
    // A session of its own is offered first where a terminal can start one; else an agent of the board's, never the
    // coordinator unless picked (core/whoAnswers.ts): with only the coordinator here, none until the person picks.
    const here = [{ name: 'Router', state: 'listening' as const, coordinator: true as const }, { name: 'Codex', state: 'asleep' as const }];
    assert.deepEqual(
      [whoAnswers({ agents: here, pick: true }), whoAnswers({ agents: here.slice(0, 1), pick: true }), whoAnswers({ agents: here.slice(0, 1), pick: true, coordinator: 'Router' }), whoAnswers({ agents: here.slice(0, 1), picked: 'Router', pick: true })],
      ['Codex', null, null, 'Router'],
    );

    // A note, or a comment the board refuses, makes no thread: a request to it on any piece of the page, once kept, does.
    const pinOn = (on: string, path: string, line: number, body: string, ask = true) => request('POST', `/canvas/blocks/${on}/pins/comment`, { actor: 'Sam', part: { kind: 'line', file: path, line }, body, ask });
    assert.equal((await pinOn(block.id, 'src/cart.ts', 1, 'Check this later.', false)).status, 201);
    assert.equal((await pinOn(block.id, 'src/cart.ts', 99, `@${session.agent} Rename it.`)).status, 400);
    assert.equal(store.pairingThread(block.id, 'Sam'), undefined, 'a note and a refused request make none');
    const asked = await pinOn(block.id, 'src/cart.ts', 2, `@${session.agent} Call it total.`);
    const thread = store.pairingThread(block.id, 'Sam')!;
    assert.deepEqual(
      [thread.owner, thread.status, thread.launch, thread.title, thread.blockIds, thread.pageId, thread.startedBy.name, thread.messages.map((m) => m.body)],
      ['Claude · Pair Mood board', 'working', 'claude', 'Pair Mood board', undefined, page.id, 'Sam', ['Call it total.']],
      'about the page, and no block of it',
    );
    assert.deepEqual(asked.json.comment.mentions, ['Claude · Pair Mood board'], 'the request @-mentions it before it is up: its name is reserved');
    await pinOn(second.id, 'src/total.ts', 1, `@${session.agent} And here?`);
    assert.deepEqual([store.pairingThread(second.id, 'Sam')?.id, (store.getBoard(boardId).threads ?? []).filter((t) => pairingThread(t)).length], [thread.id, 1], "a request on another piece goes to the page's one session");
    const pin = asked.json.pin as { id: string };

    // The terminal holding the coordinator starts it as a pairing session, told what to do, and no subagents; it counts
    // pairing sessions apart from the orchestrators, and says when it holds one back.
    const presence = new Presence(() => {});
    presence.started('Router', { tool: 'claude', role: { kind: 'coordinator' } });
    presence.seen(boardKey(store.getBoard(boardId)), 'Router');
    const launches = heldBy(store, presence, store.getBoard(boardId), 'terminal-one', [{ name: 'Router', asleep: true, at: Date.now() }], []).launches ?? [];
    const launch = launches.find((l) => l.thread === thread.id)!;
    assert.deepEqual([launch.pairing, launch.asked, launch.parent], [{ person: 'Sam', page: page.id }, undefined, 'Router'], 'its first request waits its turn, as new work does, and the coordinator that starts it is its parent (#31)');
    assert.match(launchRole(launch, undefined, true).message, new RegExp(`^Tricot restarted, and you are still the owner of the Tricot thread "Pair Mood board" \\[thread id: ${thread.id}\\], pairing with Sam: read it with get_thread, catch up with get_canvas\\(page_id: ${page.id}\\).* Your coordinator is Router, which started you\\.$`));
    const { role, message } = launchRole(launch, 'Run your scouts on haiku.');
    assert.deepEqual(role, { kind: 'pairing', thread: thread.id, launched: launch.at });
    assert.ok(message.startsWith(`Sam is pairing with you on one page of the board [page id: ${page.id}], and you own its Tricot thread "Pair Mood board" [thread id: ${thread.id}].`), message);
    assert.match(message, /pins on any of its blocks or files: act on a small one yourself, right away; hand a big one .*to a background agent of your own, so nothing queues\..*reply on each request's pin yourself.*Keep to that page\./s);
    assert.ok(
      message.endsWith(
        " Your coordinator is Router, which started you: tell it findings other work needs, naming the files they touch, with tell_coordinator, and ask it what Sam needn't answer with ask_coordinator. Where its steer and Sam's word disagree, follow Sam. Run your scouts on haiku.",
      ),
      'told of its coordinator, over whose steer its person wins, and what its background agents run on, as an orchestrator is',
    );
    assert.deepEqual(roleOf(Object.fromEntries(new URL(roleUrl('http://127.0.0.1/mcp?agent=A', role)).searchParams)), role);
    const builds = Array.from({ length: 3 }, () => ({ kind: 'claude', role: 'orchestrator' as const }));
    assert.deepEqual(
      [launchRoom(launch, builds, 3), launchRoom({ agent: 'claude' }, builds, 3), launchRoom(launch, Array.from({ length: PAIRINGS_AT_ONCE }, () => ({ kind: 'claude', role: 'pairing' as const })), 3)],
      [true, false, false],
      'three builds at work hold back a fourth, never a pairing; as many pairings as run at once hold one back',
    );
    presence.holdBack(boardKey(store.getBoard(boardId)), 'terminal-one', [{ thread: thread.id, why: 'busy' }]);
    assert.deepEqual(presence.list(boardKey(store.getBoard(boardId))).find((a) => a.name === 'Router')?.holds, [{ thread: thread.id, why: 'busy' }], 'its coordinator says what its terminal holds back, for the page');
    // With a Codex coordinator too, in a terminal of its own and seen since, the Claude pairing's coordinator is still
    // the one that started it, of its kind (#31; sessions.ts launchesFor): its tell and ask go to Router, and Router alone
    // steers, closes and restarts it.
    const key = boardKey(store.getBoard(boardId));
    presence.started('Cody', { tool: 'codex', role: { kind: 'coordinator' } });
    presence.seen(key, 'Cody');
    const codexTerminal = heldBy(store, presence, store.getBoard(boardId), 'terminal-two', [{ name: 'Cody', asleep: true, at: Date.now() }], []);
    assert.equal(codexTerminal.launches?.some((l) => l.thread === thread.id) ?? false, false, "Cody's terminal doesn't start it");
    assert.deepEqual([coordinatorOf(presence.list(key)), answeringCoordinator(store.getBoard(boardId), thread, presence.list(key))], ['Cody', 'Router']);
    for (const kind of [TALK_KINDS.steer, TALK_KINDS.close, TALK_KINDS.restart]) {
      assert.deepEqual(['Router', 'Cody'].map((name) => maySay(kind, store.getBoard(boardId), thread, name, presence.list(key))), [true, false], `${kind.words.a} is Router's`);
    }
    const pairingSeat = seatTools({ store, getActor: () => ({ kind: 'agent', name: thread.owner! }), options: { presence } } as unknown as ToolContext, { role: ROLE_KINDS.pairing, thread: thread.id });
    const talk = async (name: string) => ((await pairingSeat.find((t) => t.name === name)!.handler({ body: 'Does checkout use the total?' }, {} as never)) as ToolResult).content[0].text;
    assert.equal(await talk('tell_coordinator'), 'Told Router, your coordinator, in thread "Pair Mood board": it hears it now, and nothing waits on a reply.');
    assert.match(await talk('ask_coordinator'), /^Asked Router, your coordinator, in thread "Pair Mood board": it hears it now\./);
    assert.deepEqual(store.getThread(thread.id).thread.messages.slice(-2).map((m) => [m.said, m.mentions]), [['tell', ['Router']], ['ask', ['Router']]]);
    presence.close();

    // Up, it is told it pairs, and answers on the pin.
    const pairer = await server.connect(`agent=${encodeURIComponent(thread.owner!)}&role=pairing&thread=${thread.id}`);
    assert.match(pairer.getInstructions() ?? '', /^This session pairs with one person on one page and owns its thread/);
    await pairer.callTool({ name: 'comment', arguments: { pin_id: pin.id, body: 'Renamed it total.' } });
    const stepped = await request('POST', `/agents/${encodeURIComponent(thread.owner!)}/steps`, { text: 'Editing total.ts', session: 's-pair', worker: 'w1', running: true, at: Date.now() });
    assert.equal(stepped.json.thread, thread.id, "its background agent's step goes to its thread, which the pins of its page show (pinLine.tsx)");

    // Its coordinator closes it while Sam is still on the page (#31): the running session is asked to wrap up, at the top
    // of its next call, as any owner is; Sam's next request on the page is his word that the pairing goes on, so the close
    // no longer ends it, and nothing sets it done for it.
    const closing = (await coordinator.callTool({ name: 'close_thread', arguments: { thread_id: thread.id, summary: 'The total is renamed.' } })) as ToolResult;
    assert.match(closing.content[0].text, new RegExp(`^Asked ${thread.owner} to wrap up thread "Pair Mood board"`));
    const wrapping = (await pairer.callTool({ name: 'get_thread', arguments: { thread_id: thread.id } })) as ToolResult;
    assert.match(wrapping.content[0].text, /^Router \(coordinator\) stopped you in thread "Pair Mood board"/, 'it reads the close first');
    assert.equal(store.closeWaiting(thread.id)?.said, 'close');
    const sinceClose = store.getBoard(boardId).seq;
    await pinOn(block.id, 'src/cart.ts', 2, `@${session.agent} Rename the rest too.`);
    assert.deepEqual([store.closeWaiting(thread.id), store.getThread(thread.id).thread.status], [undefined, 'working'], "Sam's request takes the close back");
    assert.deepEqual(store.eventsSince(boardId, sinceClose).map((e) => e.type), ['comment_added'], 'though the thread keeps nothing of it');
    // Asking on the page is Sam's word in its thread for the loop guard too (core/homePairing.ts guardedTalk), though the
    // thread keeps nothing of it: the fifth word in a row between agents since he last asked is held, and waits on him;
    // his next request ends the run, so their talk carries on while he pairs.
    const owner: Actor = { kind: 'agent', name: thread.owner! };
    for (const word of ['Rename the rest first.', 'Keep the old names as aliases.']) {
      store.postMarked(thread.id, word, { kind: 'agent', name: 'Router' }, { said: 'steer', for: thread.owner! });
      store.postMarked(thread.id, 'On it.', owner, { said: 'tell', for: 'Router' });
    }
    const held = store.postMarked(thread.id, 'Rename the tests too.', { kind: 'agent', name: 'Router' }, { said: 'steer', for: thread.owner! });
    assert.deepEqual([held.messages.at(-1)!.held, held.status], [5, 'needs-you']);
    await pinOn(second.id, 'src/total.ts', 1, `@${session.agent} Then the totals here.`);
    const after = store.postMarked(thread.id, 'Renamed the rest.', owner, { said: 'tell', for: 'Router' });
    assert.deepEqual([after.messages.at(-1)!.held, after.status], [undefined, 'working'], 'his request sets it back to work and ends the run');

    // The pairing on the page goes on from piece to piece; once the person has left it, its agent alone is told to set its
    // thread done. A reply from Home on the page starts it again, and Tricot sets it done when its agent doesn't.
    let now = Date.now();
    const pairs = new PairingSessions(store, () => now);
    const reserved = store.reservedAgents;
    store.reservedAgents = (key) => [...reserved(key), ...pairs.reserved(key)];
    const ended = () => store.eventsSince(boardId, 0).filter((e) => e.type === 'pairing_ended');
    try {
      const before = ended().length;
      const one = pairs.start({ blockId: block.id, part: 'code', person: 'Sam', launch: 'claude' });
      const two = pairs.start({ blockId: second.id, part: 'code', person: 'Sam', launch: 'claude' });
      assert.deepEqual([one.agent, two.agent], [thread.owner, thread.owner]);
      pairs.end(one.id, 'Sam');
      now += PAIRING_LEAVE_MS * 2;
      pairs.sweep();
      assert.equal(ended().length, before, 'closing one piece while another is open goes on');
      pairs.end(two.id, 'Sam');
      now += PAIRING_LEAVE_MS - 1;
      pairs.sweep();
      const back = pairs.start({ blockId: block.id, part: 'code', person: 'Sam', launch: 'claude' });
      pairs.end(back.id, 'Sam');
      now += PAIRING_LEAVE_MS - 1;
      pairs.sweep();
      assert.equal(ended().length, before, 'nor does coming back to it a moment later');
      now += 2;
      pairs.sweep();
      const told = ended().at(-1)!;
      assert.equal(ended().length, before + 1, 'leaving the page ends it, once');
      assert.ok(told.summary.includes(`on the Sketchbook page "Mood board"`) && told.summary.includes(`The pairing ended: set thread "Pair Mood board" [thread id: ${thread.id}] done with a summary of what changed`), told.summary);
      assert.deepEqual([concernsAgent(told, store.getBoard(boardId), thread.owner!), concernsAgent(told, store.getBoard(boardId), 'Router')], [true, false], 'its agent alone hears it: the coordinator stays clean');
      const bare = (await pairer.callTool({ name: 'set_thread_status', arguments: { status: 'done' } })) as ToolResult;
      assert.ok(bare.isError && /Pass summary with done/.test(bare.content[0].text), 'done says what changed: it is its Done line');
      const doneBy = (await pairer.callTool({ name: 'set_thread_status', arguments: { status: 'done', summary: 'cart.ts now says total.' } })) as ToolResult;
      assert.ok(!doneBy.isError, doneBy.content[0]?.text);
      assert.equal(concernsAgent(told, store.getBoard(boardId), thread.owner!), false, 'its thread done, the end concerns it no more');
      const doneRelays = () => homeRelays(store.getBoard(boardId), 'Sam', [], new Set(), () => []).filter((r) => r.thread?.id === thread.id);
      assert.deepEqual(doneRelays().map((r) => [r.kind, r.body]), [['done', 'cart.ts now says total.']], 'its one Done line, its own summary');
      const said = homeSaid(store.getBoard(boardId), [], ownedThreads(store.getBoard(boardId)), (t) => t.messages, (m) => m, (m) => m);
      assert.deepEqual(said.filter((s) => s.thread.id === thread.id), [], 'what was asked in it is on its pins, not an ask on Home');
      const card = homeRelays(store.getBoard(boardId), 'Sam', [], new Set(), () => []).find((r) => r.pairing);
      assert.deepEqual([card?.pairing?.thread, card?.tone], [thread.id, 'done'], "its pin's card is stitched to its strand, in its colour");

      // An ordinary pairing's end, with an agent of the board's, concerns no one.
      pairs.end(pairs.start({ blockId: block.id, part: 'code', person: 'Sam', agent: 'Router' }).id, 'Sam');
      const ordinary = ended().at(-1)!;
      assert.deepEqual([ordinary.itemId === thread.id, concernsAgent(ordinary, store.getBoard(boardId), 'Router')], [false, false]);

      const reply = store.commentOnPin(pin.id, `@${thread.owner} And the docs?`, sam);
      pairs.requestedOnPin(pin.id, 'Sam', reply.comment);
      assert.equal(store.getThread(thread.id).thread.status, 'working', 'back at work: the terminal starts it again');
      now += PAIRING_IDLE_MS + 1;
      pairs.sweep();
      pairs.end(pairs.start({ blockId: block.id, part: 'code', person: 'Sam', agent: 'Router' }).id, 'Sam');
      now += PAIRING_LEAVE_MS;
      pairs.sweep();
      now += DONE_WAIT_MS - 1;
      pairs.sweep();
      assert.equal(store.getThread(thread.id).thread.status, 'working', 'its agent has a few minutes to say what changed, pairing with another meanwhile or not');
      now += 2;
      pairs.sweep();
      assert.equal(store.getThread(thread.id).thread.status, 'done');
      assert.equal(launchesOn(store.getBoard(boardId), () => false).some((l) => l.thread === thread.id), false, "the summary Tricot closed it with, as Sam's, starts no owner");
      assert.deepEqual(doneRelays().map((r) => [r.kind, r.body.startsWith('Paired')]), [['done', true]], "one Done line: Tricot's summary");
      // Work set back to working by anything but a request on the page is not the end that was waited on: a pairing ended and its
      // wrap-up armed, its agent says done itself, and Sam writes in its thread within DONE_WAIT_MS (as a verdict or a follow-up sent
      // on would): the wrap-up then sets nothing done, under work that goes on, though it comes due.
      const footer = store.commentOnPin(pin.id, `@${thread.owner} Anything for the footer?`, sam);
      pairs.requestedOnPin(pin.id, 'Sam', footer.comment);
      assert.equal(store.getThread(thread.id).thread.status, 'working');
      now += PAIRING_IDLE_MS + 1;
      pairs.sweep();
      now += PAIRING_LEAVE_MS;
      pairs.sweep();
      store.setThreadStatus(thread.id, 'done', owner, 'The footer is fine as it is.');
      await request('POST', `/threads/${thread.id}/messages`, { actor: 'Sam', body: 'Thanks. One more thing in the footer.' });
      assert.equal(store.getThread(thread.id).thread.status, 'working', "Sam's word sets it back to working");
      now += DONE_WAIT_MS + 1;
      pairs.sweep();
      assert.equal(store.getThread(thread.id).thread.status, 'working', 'the wrap-up armed before it is gone: nothing sets it done again');
      // A coordinator's steer to done pairing work sets nothing back to working, whoever runs it (core/roles.ts steerReopens), so
      // no session starts with no one on the page, which nothing would end.
      store.setThreadStatus(thread.id, 'done', owner, 'The footer is done.');
      store.postMarked(thread.id, 'Tidy the footer once more.', { kind: 'agent', name: 'Router' }, { said: 'steer', for: thread.owner! });
      assert.deepEqual([store.getThread(thread.id).thread.status, launchesOn(store.getBoard(boardId), () => false).some((l) => l.thread === thread.id)], ['done', false]);
      const codex = pairs.start({ blockId: second.id, part: 'code', person: 'Sam', launch: 'codex' });
      assert.equal(codex.agent, 'Codex · Pair Mood board', 'another kind is another session');
      const again = store.pinComment(second.id, { kind: 'line', file: 'src/total.ts', line: 2 }, `@${codex.agent} Add a test.`, sam, { ask: true });
      pairs.requested(second.id, 'Sam', again.comment);
      const theirs = store.pairingThread(block.id, 'Sam', { owner: codex.agent })!;
      assert.deepEqual([theirs.id !== thread.id, theirs.launch, store.getThread(thread.id).thread.status], [true, 'codex', 'done'], 'with a thread of its own, of its kind');
    } finally {
      store.reservedAgents = reserved;
      pairs.stop();
    }
  });

  // What marks a pairing session's thread is its shape: a thread of older data that has it in part (a quick question its
  // coordinator marked before that was refused) is none, and a session's name reads whole in an @-mention and an address.
  it("tells a pairing session's thread by its shape, never one of older data, and names it safely", () => {
    const sam: Actor = { kind: 'human', name: 'Sam' };
    const thread = (more: Partial<Thread>) => ({ id: 't1', title: 'Pair Mood board', startedBy: sam, startedAt: '', updatedAt: '', messages: [], pageId: 'p1', status: 'working', ...more }) as Thread;
    assert.deepEqual(
      [
        pairingThread(thread({ owner: 'Claude · Pair Mood board', launch: 'claude' })),
        pairingThread(thread({ owner: 'Claude · Pair board context', launch: 'claude', pageId: undefined })),
        pairingThread(thread({ owner: 'Claude', status: 'done', blockIds: ['b1'] })),
        pairingThread(thread({ owner: 'Claude · Pair Mood board' })),
        pairingThread(thread({ owner: 'Claude · Pair Mood board', launch: 'claude', blockIds: ['b1'] })),
        pairingThread(thread({ owner: 'Claude · Sign-in flow', launch: 'claude' })),
        pairingThread(thread({ owner: 'Claude · Pair Mood board', launch: 'claude', startedBy: { kind: 'agent', name: 'Router' } })),
      ],
      [true, true, false, false, false, false, false],
    );
    const name = pairingName('Claude', `${'x'.repeat(35)}😀 end`, []);
    assert.doesNotThrow(() => encodeURIComponent(name), 'no half of a character is left to break its address');
    assert.ok(Array.from(name).length <= 50, name);
    assert.equal(pairingName('Claude', 'a@b.c: x/y & z?', []), 'Claude · Pair a b.c x y z');
    assert.equal(pairingName('Claude', 'Files', ['Claude · Pair Files']), 'Claude · Pair Files 2');
  });

  // Where a click on what waits lands (core/eventPlace.ts NeedTarget, which the page and Studio's needs share): the
  // message that asks the viewer, else the latest, and a pairing session's thread on the page it is about, which it
  // names beside the tab threadView says, as a page open from before reads that tab alone.
  it("lands a thread's need on the message waiting, and a pairing session's thread on its own page", () => {
    const sam: Actor = { kind: 'human', name: 'Sam' };
    const claude: Actor = { kind: 'agent', name: 'Claude' };
    const said = (id: string, author: Actor, mentions?: string[]) => ({ id, author, body: id, at: '', ...(mentions && { mentions }) }) as ThreadMessage;
    const work = { id: 't1', title: 'Import', startedBy: sam, startedAt: '', updatedAt: '', owner: 'Claude', status: 'working', messages: [said('m1', sam), said('m2', claude, ['Sam']), said('m3', claude)] } as Thread;
    assert.deepEqual([waitingAt(work, 'Sam', 'm1')?.id, waitingAt(work, 'Sam', 'm2')?.id], ['m2', 'm3'], 'the unseen ask, else the latest');
    const pairing = (pageId?: string) => ({ ...work, id: `on-${pageId}`, owner: 'Claude · Pair Mood board', launch: 'claude', pageId }) as Thread;
    const board = { pages: [{ id: 'p1', title: 'Mood board' }, { id: 'p2', title: 'Files', files: true }], threads: [work] } as Board;
    assert.deepEqual(
      [threadOpensOn(board, pairing('p1')), threadOpensOn(board, pairing('p2')), threadOpensOn(board, pairing()), threadOpensOn(board, { ...work, pageId: 'p1' })],
      [
        { view: threadView(work), page: { kind: 'sketchbook', id: 'p1' } },
        { view: threadView(work), page: { kind: 'files' } },
        { view: threadView(work), page: { kind: 'context' } },
        { view: threadView(work) },
      ],
    );
    const event = { type: 'thread_message', itemId: 't1', commentId: 'm2', actor: claude } as unknown as BoardEvent;
    assert.deepEqual(eventPlace(board, event), { kind: 'thread', id: 't1', view: threadView(work), at: 'm2' });
  });

  // An agent connected on its own (core/roles.ts) has no terminal to start owners in: it takes the coordinator's role on
  // a board as it sleeps there by `tricot listen`, as each agent Tricot's terminal starts has it, is told so, lists the
  // role's tools from then on, and owns what it sends on; the chat bar's threads go to the one @-mentioned, else to the
  // one seen last; and the role goes with its session.
  it('makes each agent connected on its own a coordinator as it listens, owning the work it sends on', async () => {
    const boardId = (await request('POST', '/boards', { actor: 'Sam', title: 'On its own' })).json.id as string;
    const claudeCode = (version: string) => ({ name: 'claude-code', version });
    const said = async (client: Client, name: string, args: Record<string, unknown>) => {
      const result = (await client.callTool({ name, arguments: args })) as ToolResult;
      assert.ok(!result.isError, `${name} failed: ${result.content[0]?.text}`);
      return result.content.map((c) => c.text).join('\n');
    };
    const listed = async (client: Client) => (await client.listTools()).tools.map((t) => t.name);
    const lead = await server.connect('agent=Lead', claudeCode('2.1.300'));
    assert.ok(!(await listed(lead)).includes('route_to_thread'), 'not before it listens');
    const changed = new Promise<void>((resolve) => lead.setNotificationHandler(ToolListChangedNotificationSchema, () => resolve()));
    const waited = await said(lead, 'wait_for_updates', { board_id: boardId, since: store.getBoard(boardId).seq });
    assert.ok(waited.includes(LEAD_WORDS), 'told it coordinates');
    await changed;
    assert.deepEqual((await listed(lead)).filter((name) => ['route_to_thread', 'set_thread_status'].includes(name)), ['route_to_thread', 'set_thread_status']);
    // A wait after another call, as an agent's next turn makes it (one at once is a spin, which waits).
    const again = async (client: Client) => {
      await said(client, 'get_board', { board_id: boardId });
      return said(client, 'wait_for_updates', { board_id: boardId, since: store.getBoard(boardId).seq, seconds: 1 });
    };
    assert.ok(!(await again(lead)).includes(LEAD_WORDS), 'told once');

    const other = await server.connect('agent=Other', claudeCode('2.1.300'));
    assert.ok((await said(other, 'wait_for_updates', { board_id: boardId, since: store.getBoard(boardId).seq })).includes(LEAD_WORDS), 'each that listens coordinates');
    assert.ok((await listed(other)).includes('route_to_thread'));
    const plain = (await request('POST', `/boards/${boardId}/threads`, { actor: 'Sam', body: 'Tidy the header.', door: 'canvas' })).json as Thread;
    assert.equal(plain.owner, 'Other', 'one that @-mentions none goes to the coordinator seen last');

    const asked = (await request('POST', `/boards/${boardId}/threads`, { actor: 'Sam', body: '@Lead make the footer sticky.', door: 'canvas' })).json as Thread;
    assert.equal(asked.owner, 'Lead', 'one that @-mentions a coordinator is its');
    const started = await said(lead, 'route_to_thread', { thread_id: asked.id, message_id: asked.messages[0].id, title: 'Sticky footer' });
    const work = store.getBoard(boardId).threads!.find((t) => t.title === 'Sticky footer')!;
    assert.deepEqual([work.owner, work.status, work.launch], ['Lead', 'working', undefined], 'its own, with no agent to start');
    assert.match(started, /which you own, its work at work\. .* Hand its work now to a background agent of your own/);
    assert.deepEqual(launchesOn(store.getBoard(boardId), () => false), [], 'no terminal starts anything for it');
    await said(lead, 'set_thread_status', { thread_id: work.id, status: 'needs-you', summary: 'Sticky on phones too?' });
    assert.equal(store.getThread(work.id).thread.status, 'needs-you');
    // A follow-up from the chat bar, alone in its thread, moves to the thread it follows up as Sam's, which takes it back
    // to work, and the thread it was asked in goes.
    const followUp = (await request('POST', `/boards/${boardId}/threads`, { actor: 'Sam', body: '@Lead is it sticky on tablets too?', door: 'canvas' })).json as Thread;
    const moved = await said(lead, 'route_to_thread', { thread_id: followUp.id, message_id: followUp.messages[0].id, to_thread_id: work.id });
    assert.match(moved, /^Moved their message into thread "Sticky footer" \[thread id: \S+\], which you own: .* so it is gone/);
    assert.ok(!store.getBoard(boardId).threads!.some((t) => t.id === followUp.id), 'the thread it was asked in is gone');
    const landed = store.getThread(work.id).thread;
    assert.deepEqual([landed.messages.at(-1)!.author.name, landed.messages.at(-1)!.body, landed.messages.at(-1)!.movedFrom, landed.status], ['Sam', '@Lead is it sticky on tablets too?', followUp.id, 'working']);
    // Over a page a coordinator made, the chat bar's thread is that coordinator's.
    const page = /\[page id: (\w+)\]/.exec(await said(lead, 'add_page', { board_id: boardId, title: 'Footer ideas' }))![1];
    const overPage = (await request('POST', `/boards/${boardId}/threads`, { actor: 'Sam', body: 'Which footer reads best?', pageId: page })).json as Thread;
    assert.equal(overPage.owner, 'Lead', "its page's agent, a coordinator");
    const loose = (await request('POST', `/boards/${boardId}/threads`, { actor: 'Sam', body: 'A note to self.' })).json as Thread;
    const refused = (await lead.callTool({ name: 'set_thread_status', arguments: { thread_id: loose.id, status: 'done' } })) as ToolResult;
    assert.match(refused.content[0].text, /has no owner/, 'only for a thread it owns');

    // A quick question it owns is the conversation's. What it is told of one, with the ask and in the thread, says to
    // answer a question there and send work on before anyone starts on it, in place of how to make what it asks for;
    // another agent reads the thread's aim as before. Its status is never set: that would make it work nothing sent on.
    const since = store.getBoard(boardId).seq;
    const ask = (await request('POST', `/boards/${boardId}/threads`, { actor: 'Sam', body: '@Lead can the footer fade in?', door: 'threads' })).json as Thread;
    const yours = `It's yours as the board's coordinator: answer a question here, but send anything that is work on with route_to_thread(thread_id: ${ask.id}) before anyone starts on it, to the thread it belongs to or to a new one.`;
    assert.ok((await said(lead, 'get_updates', { board_id: boardId, since })).includes(`It was started from the threads list. ${yours}`), 'with the ask');
    assert.ok((await said(lead, 'get_thread', { thread_id: ask.id })).includes(`It was started from the threads list. ${yours}`), 'in the thread');
    const asOther = await said(other, 'get_thread', { thread_id: ask.id });
    assert.ok(asOther.includes("so it's open-ended: talk it through") && !asOther.includes("It's yours as the board's coordinator"), 'another agent reads it as before');
    // A part's door keeps the card it aims at for the coordinator too, with the routing after it.
    const memos = { line: (id: string, vars: Record<string, string>) => (id === 'door.place.memos' ? 'the Memos tab' : id === 'door.memos' ? `${vars.from}, so the aim is a memo.` : undefined) } as unknown as Told;
    const viaMemos = { ...ask, door: 'memos' } as unknown as Thread;
    assert.equal(doorNote(viaMemos, undefined, memos, 'Lead'), `It was started from the Memos tab, so the aim is a memo. ${yours}`, "a part's door keeps its aim");
    assert.equal(doorNote(viaMemos, undefined, memos, 'Sam'), 'It was started from the Memos tab, so the aim is a memo.', 'and reads as before to anyone else');
    const overPageRead = await said(lead, 'get_thread', { thread_id: overPage.id });
    assert.ok(overPageRead.includes(`so it's about that page: read it with get_canvas(page_id: ${page}). It's yours as the board's coordinator`) && !overPageRead.includes('add_block(page_id'), 'over a page too');
    const quick = (await lead.callTool({ name: 'set_thread_status', arguments: { thread_id: ask.id, status: 'done', summary: 'It fades in now.' } })) as ToolResult;
    assert.ok(quick.isError);
    assert.equal(
      quick.content[0].text,
      `Thread "${store.getThread(ask.id).thread.title}" is a quick question in the board's conversation, so it has no status to set: work goes in a thread of its own. Send Sam's message on with route_to_thread first (thread_id: ${ask.id}, message_id: ${ask.messages[0].id}, and a title for new work), then say where the work stands in the thread it goes to.`,
    );
    assert.deepEqual([store.getThread(ask.id).thread.status, store.getThread(ask.id).thread.messages.length], [undefined, 1], 'still a quick question, with no summary posted');

    // Its name holds the role: a second session of it, as when its client connects again, lists the role's tools from the
    // start and serves the role at once, and keeps it when the first ends.
    const reconnected = await server.connect('agent=Lead', claudeCode('2.1.300'));
    assert.deepEqual((await listed(reconnected)).filter((name) => ['route_to_thread', 'set_thread_status'].includes(name)), ['route_to_thread', 'set_thread_status'], 'listed from the start');
    assert.match(await said(reconnected, 'set_thread_status', { thread_id: work.id, status: 'done', summary: 'Sticky on every screen.' }), /is done\.$/, 'its parent is itself, which tells the person');
    await (lead.transport as StreamableHTTPClientTransport).terminateSession(); // its first session ends
    await lead.close();
    assert.equal(((await request('POST', `/boards/${boardId}/threads`, { actor: 'Sam', body: '@Lead and the footer links?', door: 'canvas' })).json as Thread).owner, 'Lead', 'kept by its other session');

    await (reconnected.transport as StreamableHTTPClientTransport).terminateSession(); // its last session ends
    await reconnected.close();
    const after = (await request('POST', `/boards/${boardId}/threads`, { actor: 'Sam', body: '@Lead and the header?', door: 'canvas' })).json as Thread;
    assert.equal(after.owner, undefined, 'its role went with its last session');
    assert.equal(((await request('POST', `/boards/${boardId}/threads`, { actor: 'Sam', body: 'And the logo?', door: 'canvas' })).json as Thread).owner, 'Other', 'the other keeps its own');
    assert.ok(!(await again(other)).includes(LEAD_WORDS), 'told once');
    // A session of its name that starts soon after takes the role back, its tools listed from the start (server/leads.ts).
    const back = await server.connect('agent=Lead', claudeCode('2.1.300'));
    assert.ok((await listed(back)).includes('route_to_thread'), 'taken back');
    assert.equal(((await request('POST', `/boards/${boardId}/threads`, { actor: 'Sam', body: '@Lead and the favicon?', door: 'canvas' })).json as Thread).owner, 'Lead');
  });

  // Tricot restarting ends every session at once: as it stops it keeps who coordinates which board, and a session of that
  // name that starts soon after takes the role back; a later one, or one after a stop that kept nothing, does not.
  it("carries a coordinator's role over a restart, for a few minutes", () => {
    const dataDir = mkdtempSync(path.join(os.tmpdir(), 'tricot-leads-'));
    try {
      let now = Date.now();
      const stopping = new Leads({ dataDir, now: () => now });
      stopping.take('board-a', 'Lead', 'session-1');
      stopping.carryOut();
      if (!WINDOWS) assert.equal(statSync(leadsFile(dataDir)).mode & 0o777, 0o600, 'private to the person, as the rest of the data folder is');
      now += 30_000;
      const started = new Leads({ dataDir, now: () => now });
      assert.equal(existsSync(leadsFile(dataDir)), false, 'read once');
      assert.equal(started.holds('board-a', 'Lead'), false, 'no one coordinates until a session of its name starts');
      assert.equal(started.resume('Other', 'session-2'), false);
      assert.equal(started.resume('Lead', 'session-3'), true);
      assert.equal(started.holds('board-a', 'Lead'), true);
      started.carryOut();
      now += RESUME_MS + 1_000;
      assert.equal(new Leads({ dataDir, now: () => now }).resume('Lead', 'session-4'), false, 'too long after the stop');
    } finally {
      removeScratch(dataDir);
    }
  });
});

// What the bell lists besides threads (core/bell.ts): a reply to a person's comment, but not one that @-mentions other people.
// core/agentWork.ts, the peek: what an agent session is working on, kept beside its steps and past them, and what the
// step route takes of it.
describe('What an agent is working on', () => {
  let server: ThreadsServer;
  before(async () => {
    server = await threadsServer();
  });
  after(async () => {
    await server.stop();
  });

  it('keeps its plan, the files it and its helpers changed this turn, and its last steps, and starts a turn with no file', async () => {
    const { store, request } = server;
    const boardId = (await request('POST', '/boards', { actor: 'Sam', title: 'Peek' })).json.id as string;
    const thread = (await request('POST', `/boards/${boardId}/threads`, { actor: 'Sam', body: 'Keep the button above the keyboard.' })).json as Thread;
    const steps = new Steps(store, undefined);
    try {
      let at = Date.now();
      const step = (input: StepInput) => steps.record('Claude', { session: 's1', thread: thread.id, at: (at += 10), ...input });
      step({ text: 'Updating its to-do list', tool: 'c1', plan: { set: [{ text: 'Find it', status: 'done' }, { text: 'Fix it', status: 'now' }] } });
      step({ text: 'Editing src/a.ts', worker: 'w1', role: 'Explore', files: ['src/a.ts'], thread: undefined }); // naming nothing of its own: where its session is
      step({ text: 'Updating its to-do list', tool: 'c2', plan: { add: 'Test it' } });
      step({ text: 'Updating its to-do list', tool: 'c3', plan: { update: { id: '2', status: 'done' } } });
      step({ text: 'Running npm test', running: true, tool: 't1' });
      step({ text: 'Ran npm test', ended: true, tool: 't1', ms: 4100 });

      const [work] = steps.work(boardKey(store.getBoard(boardId)));
      assert.equal(work.agent, 'Claude');
      assert.equal(work.thread, thread.id);
      assert.deepEqual(work.plan, [{ text: 'Find it', status: 'done' }, { text: 'Fix it', status: 'done' }, { text: 'Test it', status: 'next' }], 'whole, an item added, an item checked off: none lost in a row');
      assert.deepEqual(work.files, ['src/a.ts'], "a helper's file is its session's");
      assert.deepEqual(work.trail.map((t) => [t.text, t.role, t.ms]).slice(-2), [['Updating its to-do list', undefined, undefined], ['Ran npm test', undefined, 4100]], "a step that lasted shows its end in its start's place");
      assert.ok(work.trail.some((t) => t.role === 'Explore'));

      // A subagent handed a thread of its own (core/roles.ts), which it named, has work of its own there.
      const other = (await request('POST', `/boards/${boardId}/threads`, { actor: 'Sam', body: 'And the footer.' })).json as Thread;
      step({ text: 'Reading the thread', worker: 'w2', thread: other.id });
      step({ text: 'Updating its to-do list', worker: 'w2', tool: 'c4', thread: undefined, plan: { set: [{ text: 'Move the footer', status: 'now' }] } });
      step({ text: 'Editing src/footer.ts', worker: 'w2', thread: undefined, files: ['src/footer.ts'] });
      const handed = steps.work(boardKey(store.getBoard(boardId))).find((w) => w.thread === other.id)!;
      assert.deepEqual([handed.plan, handed.files], [[{ text: 'Move the footer', status: 'now' }], ['src/footer.ts']]);
      assert.deepEqual(steps.work(boardKey(store.getBoard(boardId))).find((w) => w.thread === thread.id)!.files, ['src/a.ts'], "and its session's stays its own");

      step({ text: 'Finished its turn', done: true });
      step({ text: 'Reading src/b.ts' });
      const next = steps.work(boardKey(store.getBoard(boardId))).find((w) => w.thread === thread.id)!;
      assert.deepEqual(next.files, [], 'a new turn has changed no file yet');
      assert.equal(next.plan?.length, 3, 'its plan stays');
    } finally {
      steps.close();
    }
  });

  it('takes a plan and files with a step, and refuses a list longer than it keeps', async () => {
    const { request } = server;
    const boardId = (await request('POST', '/boards', { actor: 'Sam', title: 'Peek route' })).json.id as string;
    const thread = (await request('POST', `/boards/${boardId}/threads`, { actor: 'Sam', body: 'Hello.' })).json as Thread;
    const items = (n: number) => Array.from({ length: n }, (_, i) => ({ text: `Item ${i + 1}`, status: 'next' }));
    const sent = await request('POST', '/agents/Claude/steps', { text: 'Updating its to-do list', session: 's9', thread: thread.id, plan: { set: items(30) }, files: ['a.ts'] });
    assert.equal(sent.status, 201);
    const refused = await request('POST', '/agents/Claude/steps', { text: 'Updating its to-do list', session: 's9', thread: thread.id, plan: { set: items(31) } });
    assert.equal(refused.status, 400);
  });
});

// core/agentRules.ts: a role's model, set beside the agent's own, over it for those Tricot starts and told to an
// orchestrator for the subagents it runs.
describe('The model of each role', () => {
  it("starts a coordinator and an orchestrator on their role's rule over the agent's, and tells its scouts' and workers'", () => {
    assert.deepEqual(ruleKeyOf('claude:coordinator'), { agent: 'claude', role: 'coordinator' });
    assert.deepEqual(ruleKeyOf('claude'), { agent: 'claude' });
    assert.equal(ruleKeyOf('claude:chef'), undefined);
    const rules = { claude: { model: 'opus', effort: 'high' }, 'claude:orchestrator': { model: 'sonnet' }, 'claude:scout': { model: 'haiku' } };
    assert.deepEqual(roleRule(rules, 'claude', 'coordinator'), { model: 'opus', effort: 'high' }, "none set: the agent's own");
    assert.deepEqual(roleRule(rules, 'claude', 'orchestrator'), { model: 'sonnet', effort: 'high' }, 'its own over the agent\'s, one value at a time');
    assert.deepEqual(roleRule(rules, 'claude', 'worker'), {}, "a subagent's none set: the orchestrator's choice");
    assert.equal(subagentWords(rules, 'claude'), 'The person asks you to run your scouts on haiku: start each subagent so.');
    assert.equal(subagentWords({ claude: { model: 'opus' } }, 'claude'), undefined);
    // How many agents a coordinator runs at once is its rule's, from 1 to 8; none, or one out of range, is the default 3.
    assert.equal(atOnce({ 'claude:coordinator': { orchestrators: 5 } }, 'claude'), 5);
    assert.equal(atOnce({}, 'claude'), 3);
    assert.deepEqual([cleanRule({ orchestrators: 9 }), cleanRule({ orchestrators: 2.5 }), cleanRule({ orchestrators: null })], [{}, {}, {}]);
  });

  // A role is a policy in one table (core/roles.ts ROLE_KINDS), and a session's tools follow from where it sits
  // (server/mcp/tools/roles.ts seatTools): owning a thread gives set_thread_status, a coordinator for its thread's parent
  // (the agent that sent it its work, or the one that started it, #31) tell_coordinator and ask_coordinator, routing
  // route_to_thread, and handing work out to owners of its own steer_thread, close_thread and restart_thread.
  // The lead has the rules of both a coordinator and an owner: it routes, owns what it routes, and so steers no one.
  it("gives each role the tools its policy calls for, from where its session sits", () => {
    const toolsOf = (role: RoleKind) => seatTools({} as ToolContext, { role, thread: 'th_1', leads: () => true });
    const names = (role: RoleKind) => toolsOf(role).map((tool) => tool.name);
    assert.deepEqual(Object.fromEntries(Object.values<RoleKind>(ROLE_KINDS).map((role) => [role.kind, names(role)])), {
      coordinator: ['route_to_thread', 'steer_thread', 'close_thread', 'restart_thread'],
      orchestrator: ['set_thread_status', 'tell_coordinator', 'ask_coordinator'],
      pairing: ['set_thread_status', 'tell_coordinator', 'ask_coordinator'],
      lead: ['route_to_thread', 'set_thread_status'],
    });
    for (const role of Object.values<RoleKind>(ROLE_KINDS)) {
      const has = (tool: string) => names(role).includes(tool);
      const given = [has('set_thread_status'), has('tell_coordinator') && has('ask_coordinator'), has('route_to_thread'), has('steer_thread') && has('close_thread') && has('restart_thread')];
      assert.deepEqual(given, [role.ownsThread !== undefined, role.parent !== undefined, role.mayRoute, handsOut(role)], `${role.kind}'s tools follow from its policy`);
    }
    // One tool each, the lead's variant its data: it names the thread it owns, and no agent to start.
    const args = (role: RoleKind, tool: string) => Object.keys(toolsOf(role).find((t) => t.name === tool)!.schema!);
    assert.deepEqual(args(ROLE_KINDS.lead, 'set_thread_status'), ['thread_id', 'status', 'summary']);
    assert.deepEqual(args(ROLE_KINDS.orchestrator, 'set_thread_status'), ['status', 'summary']);
    assert.deepEqual([args(ROLE_KINDS.coordinator, 'route_to_thread').at(-1), args(ROLE_KINDS.lead, 'route_to_thread').at(-1)], ['agent', 'brief']);
  });

  // Every place that asks a policy question of a role asks the table (core/roles.ts policyOf, handsOut, threadRoleOf,
  // and core/launches.ts launchedAs, which reads it for a launch) and never compares its name (AGENTS.md, Role of a
  // session): no code outside the table and what reads it for a launch tests a role's `kind`, takes one of its entries by
  // identity, or switches on one.
  it("asks the table a policy question, and compares no role's name outside it", () => {
    const src = path.resolve(import.meta.dirname, '../src');
    const compares = [
      /\b(?:role|\w+Role)\??\.kind\s*[!=]==?/,
      /[!=]==?\s*[\w$.?]*\b(?:role|\w+Role)\??\.kind\b/,
      /[!=]==?\s*ROLE_KINDS\b|ROLE_KINDS\.\w+(?:\.kind)?\s*[!=]==?/,
      /switch\s*\(\s*[\w$.?]*\b(?:role|\w+Role)\??\.kind\s*\)/,
    ];
    const found = (readdirSync(src, { recursive: true, encoding: 'utf8' }) as string[])
      .map((file) => file.split(path.sep).join('/'))
      .filter((file) => /\.tsx?$/.test(file) && !['core/roles.ts', 'core/launches.ts'].includes(file))
      .flatMap((file) => readFileSync(path.join(src, file), 'utf8').split('\n').flatMap((line, at) => (compares.some((re) => re.test(line)) ? [`src/${file}:${at + 1}: ${line.trim()}`] : [])));
    assert.deepEqual(found, [], "ask ROLE_KINDS the policy question (a field of RoleKind, or a function beside it in core/roles.ts or core/launches.ts) rather than compare a role's name");
  });

  // The registry's resume trait (core/agents/agent.ts): Claude Code's session for a thread's owner is named by the
  // thread and the folder, started on that id while it has kept none, and resumed once it keeps its transcript.
  it("starts a thread's owner again on the session it had there, where its agent keeps one", () => {
    const home = mkdtempSync(path.join(os.tmpdir(), 'tricot-resume-'));
    try {
      const claude = findAgent('claude')!.resumes!;
      const owner = { thread: 'k3x9q2mf', folder: '/Users/sam/work/my_app' };
      const target = { home, env: {} };
      const [id] = claude.session(owner, target).args.slice(1);
      assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/, 'a UUID, which is all --session-id takes');
      assert.deepEqual(claude.session(owner, target), { args: ['--session-id', id], resumed: false }, 'the same each time, started on it while none is kept');
      assert.notEqual(claude.session({ ...owner, folder: '/Users/sam/work/other' }, target).args[1], id, 'another folder, another session');
      const kept = path.join(home, '.claude', 'projects', '-Users-sam-work-my-app');
      mkdirSync(kept, { recursive: true });
      writeFileSync(path.join(kept, `${id}.jsonl`), '');
      assert.deepEqual(claude.session(owner, target), { args: ['--resume', id], resumed: true }, 'kept under its folder, named as Claude Code names it');
      assert.equal(claude.session(owner, { home, env: { CLAUDE_CONFIG_DIR: path.join(home, 'elsewhere') } }).resumed, false, 'in the folder CLAUDE_CONFIG_DIR moves');
      const linked = path.join(home, 'elsewhere', 'projects', '-private-Users-sam-work-my-app');
      mkdirSync(linked, { recursive: true });
      writeFileSync(path.join(linked, `${id}.jsonl`), '');
      assert.equal(claude.session(owner, { home, env: { CLAUDE_CONFIG_DIR: path.join(home, 'elsewhere') } }).resumed, true, 'or under another name, as for a folder reached through a link');
      assert.equal(findAgent('codex')!.resumes, undefined, 'an agent with no such trait starts afresh, as ever');
    } finally {
      removeScratch(home);
    }
  });
});

describe("The bell's comments", () => {
  it("lists a reply to the viewer's comment and a mention of them, and leaves out a reply that @-mentions someone else", () => {
    const sam: Actor = { kind: 'human', name: 'Sam' };
    const pat: Actor = { kind: 'human', name: 'Pat' };
    const claude: Actor = { kind: 'agent', name: 'Claude' };
    const dir = mkdtempSync(path.join(os.tmpdir(), 'tricot-bell-'));
    const store = new Store(dir);
    try {
      store.load();
      const board = store.createBoard({ title: 'Shop', goal: 'Cards' }, sam);
      store.addPage(board.id, 'Checkout', pat);
      const page = store.getBoard(board.id).pages![0];
      const block = store.addBlock({ pageId: page.id }, { title: 'Steps', content: { type: 'note', text: 'Cart, address, pay.' } }, sam);
      const { pin } = store.pinComment(block.id, { kind: 'text', quote: 'address' }, 'Which address?', sam);
      const listed = (...bodies: string[]) => {
        const since = store.getBoard(board.id).seq;
        for (const body of bodies) store.commentOnPin(pin.id, body, claude);
        const now = store.getBoard(board.id);
        return commentsForYou(now, store.events(board.id, { since }).reverse(), 'Sam', {}).map((c) => `${c.why}: ${c.said.body}`);
      };
      assert.deepEqual(listed('@Pat can you answer this?'), []);
      assert.deepEqual(listed('The billing one.'), ['reply: The billing one.']);
      assert.deepEqual(listed('@Sam and @Pat, the billing one.'), ['mention: @Sam and @Pat, the billing one.']);
    } finally {
      removeScratch(dir);
    }
  });
});

// Home's conversation (core/homeConversation.ts), which the page's Home and the terminal's chat both show: a quick question
// and its answer, an ask sent on with the card that leads to its thread, and what of that work needs the person; and the
// Tricot tab's chat drawing it (cli/switcher/homeStream.ts, homeView.ts), with the yarn at its left.
describe("Home's conversation", () => {
  it('holds the quick questions and their answers, a card for each ask sent on and the relays of the work, in the page and the terminal alike', async () => {
    const sam: Actor = { kind: 'human', name: 'Sam' };
    const router: Actor = { kind: 'agent', name: 'Router' };
    const owner: Actor = { kind: 'agent', name: 'Claude · Sign-in on mobile' };
    const tick = () => new Promise((resolve) => setTimeout(resolve, 3));
    const dir = mkdtempSync(path.join(os.tmpdir(), 'tricot-home-'));
    const store = new Store(dir);
    try {
      store.load();
      const board = store.createBoard({ title: 'Shop' }, sam);
      const quick = store.startThread(board.id, "What's left before the release?", sam, null, { door: 'threads' });
      await tick();
      store.postToThread(quick.id, 'The sign-in fix, then the changelog.', router);
      await tick();
      const shot = store.saveAsset(PNG);
      const ask = store.startThread(board.id, 'Fix sign-in on mobile.', sam, null, { door: 'threads', images: [shot] });
      await tick();
      store.postToThread(ask.id, 'Sending it to Claude.', router);
      await tick();
      const { to: work } = store.routeToThread(ask.id, ask.messages[0].id, router, { title: 'Sign-in on mobile', owner: owner.name, launch: 'claude' });
      await tick();
      const question = store.postToThread(work.id, 'Which tablets: iPads alone, or Android too?', owner).messages.at(-1)!;
      store.setThreadStatus(work.id, 'needs-you', owner);
      const now = store.getBoard(board.id);
      const onBoard = [{ name: 'Router', state: 'listening' }, { name: owner.name, state: 'working' }];

      // What was said, but the coordinator's word that it sent the ask on, which is the card under the ask; and the relay.
      const said = homeSaid(now, now.threads!.filter(inConversation), ownedThreads(now), (t) => t.messages, (m) => m, (m) => m);
      assert.deepEqual(
        said.map((s) => [s.message.body, s.sentOn.map((t) => t.title)]),
        [["What's left before the release?", []], ['The sign-in fix, then the changelog.', []], ['Fix sign-in on mobile.', ['Sign-in on mobile']], ['Sending it to Claude.', []]],
      );
      const relays = homeRelays(now, 'Sam', onBoard, new Set(), () => []);
      assert.deepEqual(relays.map((r) => [r.kind, r.key, r.needsYou, r.tone, relayWords(r)]), [['question', question.id, true, 'waiting', 'Claude asks you']]);
      assert.deepEqual(askedWhileWaiting(relays), [question.id], 'remembered, as it says nothing of it once its thread moves on');
      const later = { ...now, threads: now.threads!.map((t) => (t.id === work.id ? { ...t, status: 'working' as const } : t)) };
      assert.deepEqual(
        homeRelays(later, 'Sam', onBoard, new Set(), () => []).map((r) => [r.kind, r.key, r.needsYou, relayWords(r)]),
        [['reply', question.id, false, 'Claude replied']],
        "moved on, the thread no longer asks: a question not remembered is its owner's latest word, relayed as a reply that needs no one",
      );
      assert.deepEqual(homeRelays(later, 'Sam', onBoard, new Set([question.id]), () => []).map((r) => r.kind), ['question'], 'but one remembered stays a question');
      const rows = homeRows(said, relays, 'Sam', { since: said[1].message.at, arrived: Date.now() }, Date.now());
      assert.deepEqual(rows.map((row) => row.kind), ['day', 'said', 'said', 'said', 'since', 'said', 'relay'], "since then, from the first that isn't Sam's own");
      const atWork = later.threads.find((t) => t.id === work.id)!;
      const sentOn = { ...atWork, messages: atWork.messages.slice(0, 1) }; // the coordinator's ask alone: its owner hasn't come
      assert.deepEqual(
        [threadTone(atWork, onBoard), threadTone(atWork, []), threadTone(sentOn, onBoard), threadTone(sentOn, [{ name: owner.name, state: 'away' }]), threadTone(sentOn, [])],
        ['working', 'working', 'working', 'todo', 'todo'],
        'at work once its owner has written in it, though presence no longer sees it as its subagents build; sent on, at work only while its owner is on the board',
      );

      // The terminal draws it: the card knits the work's strand off the conversation's, and the question stitches into it.
      const tab = new ThreadsTab({
        access: { me: 'Sam', read: async () => ({ ok: true, board: store.getBoard(board.id) }), skills: async () => [], send: {} as never, pictureAt: (assetId) => `/data/assets/${assetId}` },
        live: () => ({ board: board.id, steps: [], approvals: [], presence: onBoard.map((p) => ({ ...p, lastSeen: new Date().toISOString() }) as AgentPresence), chatVer: 1 }),
        now: () => Date.now(),
        changed: () => {},
        agents: () => [],
        askSeat: () => {},
        seatWords: () => undefined,
      });
      tab.start();
      tab.render(100, 24, false);
      await tick();
      const drawn = (cols: number, colours?: Colours) => tab.render(cols, 24, false, undefined, colours).plain.map((row) => row.trimEnd());
      const wide = drawn(100);
      const card = wide.find((row) => row.includes('↳ Sign-in on mobile · sent on to Claude  ■ Needs you'));
      assert.match(card ?? '', /^ ├─╮ /, 'the work knits off where the ask was sent on');
      assert.match(wide.find((row) => row.includes('Claude asks you')) ?? '', /^ │ • {3}■ Sign-in on mobile · Claude asks you · /);
      assert.ok(wide.some((row) => row.endsWith('Which tablets: iPads alone, or Android too?')));
      assert.equal(wide.filter((row) => row.endsWith(`Image: /data/assets/${shot}`)).length, 1, 'the picture Sam sent with the ask, as a file to open');
      assert.ok(!wide.some((row) => row.includes('Sent to "')), "the coordinator's word is the card, not a message");
      assert.ok(wide.some((row) => row.includes('to Sign-in on mobile, the latest')), 'what is typed answers the question, in its thread');
      assert.match(drawn(50).find((row) => row.includes('↳')) ?? '', /^ ├╴ /, 'a narrow window keeps a column of marks');
      // The keys scroll through the rows as drawn: in a short window the feed's spare rows are dropped from what shows,
      // and from what ↓ counts, alike. Every ↓ moves the view until the latest shows again.
      const shortView = () => tab.render(100, 16, false).plain.join('\n');
      shortView();
      for (let n = 0; n < 3; n++) tab.key({ kind: 'pageup' });
      let view = shortView();
      assert.match(view, /newer below/, 'scrolled up');
      const stuck: number[] = [];
      for (let n = 1; n <= 60 && /newer below/.test(view); n++) {
        tab.key({ kind: 'down' });
        const next = shortView();
        if (next === view) stuck.push(n);
        view = next;
      }
      assert.deepEqual([stuck, /newer below/.test(view)], [[], false], 'each ↓ moves the view, to the latest');
      // The foot is spaced: the prompt two columns in, a blank row over the keys; a short window keeps the line before any spacing.
      assert.ok(wide.some((row) => row.startsWith('  › ')), 'the line starts two columns in');
      assert.equal(wide[wide.findIndex((row) => row.startsWith('  Enter ')) - 1], '', 'a blank row between the band and the keys');
      const short = tab.render(100, 9, false).plain.map((row) => row.trimEnd());
      assert.ok(short.some((row) => row.startsWith('  › ')) && short.some((row) => row.startsWith('  Enter ')), 'a short window keeps the line and the keys');
      assert.equal(short[short.findIndex((row) => row.startsWith('  Enter ')) - 1].trim() === '', false, 'and loses the blank row before the keys');
      assert.deepEqual([0, 1, 2, 4, 5].map((spare) => Object.values(spacingFor(spare, true)).filter(Boolean).length), [0, 1, 2, 3, 4], 'the spacing goes in order: over the stream, over the band, its padding, over the keys');
      assert.deepEqual(spacingFor(3, false), { above: true, worked: false, pad: true, keys: false }, 'with no working row there is no blank for it');
      assert.match(drawn(100, 'none').find((row) => row.includes('-> Sign-in on mobile')) ?? '', /^ \+-\. /, 'and no colour, plain characters');
      // Tab chooses the latest (the question), then each one before (the coordinator's answer, the card under the ask);
      // Enter opens the card's thread, as the panel picks one.
      for (let n = 0; n < 3; n++) tab.key({ kind: 'tab' });
      assert.match(drawn(100).find((row) => row.includes('↳')) ?? '', /❯ +↳ Sign-in on mobile/);
      tab.key({ kind: 'enter' });
      assert.equal(drawn(100)[0], '  Only Sign-in on mobile · Esc for everything');
      assert.ok(drawn(100).some((row) => row === `    Image: /data/assets/${shot}`), 'and under the ask the coordinator sent on, in its thread');

      // Work waiting for Sam's review (core/roles.ts) is relayed as a review: its owner's summary, needing him, in the
      // in-review colour, and its owner is not started meanwhile. A plain reply leaves it waiting; his verdict, read
      // from his message's words with nothing else stored, folds it, as approved or sent back, once the thread moves on.
      await tick();
      store.postToThread(work.id, 'iPads alone.', sam);
      await tick();
      store.setThreadStatus(work.id, 'in-review', owner, 'Fixed on phones and iPads: the diff is on the board.');
      const summary = store.getThread(work.id).thread.messages.at(-1)!;
      const reviews = () => homeRelays(store.getBoard(board.id), 'Sam', onBoard, new Set(), () => []).filter((r) => r.kind === 'review');
      const [waiting] = reviews();
      assert.deepEqual([waiting.key, waiting.at, waiting.body, waiting.tone, waiting.needsYou, relayWords(waiting), waiting.verdict], [summary.id, summary.at, summary.body, 'review', true, 'Waits for your review', undefined]);
      assert.equal(launchesOn(store.getBoard(board.id), () => false).length, 0, 'its owner is not started while its work waits for review');
      const stream = (at: number) => homeStream({ board: store.getBoard(board.id), me: 'Sam', onBoard, asked: new Set(), visit: { since: null, arrived: at }, now: at });
      const reviewLines = () => {
        const item = stream(Date.now()).items.find((i) => i.home?.kind === 'relay' && i.home.relay.kind === 'review')!;
        return homeLines(item, { width: 100, me: 'Sam', sending: false, selected: false, look: { colours: 'none', light: false } }).map((parts) => parts.map(([text]) => text).join('').trimEnd());
      };
      // The feed's rhythm (homeView.ts rhythm): a blank row parts the items, but not a card from the ask it was sent on with,
      // and the messages of one author within five minutes, in one conversation, are one turn, the later with no head.
      const items = stream(Date.now()).items;
      const under = items.findIndex((i) => i.home?.kind === 'sent');
      assert.deepEqual([rhythm(items[under - 1], items[under], items[under + 1], true).gap, rhythm(items[under], items[under + 1], items[under + 2], true).gap, rhythm(items[under], items[under + 1], items[under + 2], false).gap], [false, true, false], 'a blank row before each item, but the card under its ask, and none where the window has no room');
      const [first] = items;
      const again = (minutes: number) => ({ ...first, key: 'again', before: undefined, home: { kind: 'said' as const, inWork: false }, at: new Date(Date.parse(first.at) + minutes * 60_000).toISOString() });
      assert.deepEqual([carriesOn(first, again(1)), carriesOn(first, again(6)), carriesOn(items[1], again(1))], [true, false, false], 'one turn within five minutes of the same author, not after, nor of another');
      assert.deepEqual([carriesOn(first, again(1), new Set(['again'])), rhythm(first, again(1), undefined, true, false, new Set(['again'])).follows], [false, false], 'a message still on its way carries on no turn: its head is where "sending…" shows');
      assert.deepEqual([rhythm(first, again(1), undefined, true).gap, rhythm(first, again(1), undefined, true, true).gap, rhythm(first, again(1), undefined, false, true).gap], [false, true, false], 'a later message of a turn has no blank row before it, but a bubble does, so two of different widths do not touch, and none where the window has no room');
      const lines = reviewLines();
      assert.match(lines[0], /Sign-in on mobile · Waits for your review · /, 'the terminal says the work waits for review');
      assert.ok(lines.includes(`  | ${REVIEW_HINT}`), 'and where to give the verdict, as a reply there is a plain one, under a bar as the rest of the card is');
      await tick();
      store.postToThread(work.id, 'Does it hold on Android?', sam);
      assert.deepEqual([store.getThread(work.id).thread.status, reviews()[0].needsYou], ['in-review', true], 'a plain reply leaves it waiting for review');
      assert.deepEqual(launchesOn(store.getBoard(board.id), () => false).map((l) => [l.thread, l.asked]), [[work.id, true]], 'but its owner, if it is gone, is started for it, ahead of the others');
      assert.deepEqual(launchesOn(store.getBoard(board.id), () => true), [], 'and none while it answers');
      assert.throws(() => store.reviewThread(work.id, 'changes', sam), /Say what needs changing in note/);
      await tick();
      store.reviewThread(work.id, 'changes', sam, 'The keyboard still covers it on Android.');
      const [sentBack] = reviews();
      assert.deepEqual([sentBack.key, sentBack.needsYou, sentBack.tone, relayWords(sentBack), verdictWords(sentBack, 'Sam')], [summary.id, false, 'working', 'Sent back', 'You sent it back: “The keyboard still covers it on Android.”']);
      assert.deepEqual(launchesOn(store.getBoard(board.id), () => false).map((l) => l.thread), [work.id], 'back at work, its owner is started again if it is gone');
      assert.match(reviewLines().at(-1)!, /^ {2}\| You sent it back: “The keyboard still covers it on Android\.”$/);
      await tick();
      store.setThreadStatus(work.id, 'in-review', owner, 'Fixed on Android too.');
      await tick();
      store.reviewThread(work.id, 'approve', sam);
      await tick();
      store.setThreadStatus(work.id, 'done', owner, 'Committed: fixed on phones and tablets.');
      const settled = homeRelays(store.getBoard(board.id), 'Sam', onBoard, new Set([question.id]), () => []).filter((r) => r.thread?.id === work.id);
      assert.deepEqual(
        settled.map((r) => [r.kind, r.needsYou, r.verdict ? verdictWords(r, 'Sam') : relayWords(r)]),
        [['question', false, 'Answered'], ['review', false, 'You sent it back: “The keyboard still covers it on Android.”'], ['review', false, 'You approved it'], ['done', false, 'Done']],
      );
      assert.deepEqual(relayStack(settled).answered.map((r) => r.kind), ['review', 'review', 'question'], 'answered, a review is among what was answered');
      assert.throws(() => store.reviewThread(work.id, 'approve', sam), /isn't waiting for a review: its work is done/);

      // An agent's message is drawn as the Markdown it is (cli/switcher/chatMarkdown.ts), never with its markers: a list
      // hangs under its text, code sits behind a bar, a span that wraps keeps its look, and a link cut onto two rows is a
      // link on each, to the whole of it. Where the terminal draws no colour, it sends none.
      const address = 'https://example.org/a/very/long/path/that/wraps/onto/rows';
      const markdown = [
        '## Plan',
        '',
        'Use **bold**, *italic* and `code`; snake_case and 2 * 3 stay as written.',
        '- first item, long enough that it has to wrap onto a second row',
        '  - nested',
        '1. numbered',
        '```ts',
        'const answer = compute(a, b, c, d);',
        '```',
        '> quoted',
        'A **bold phrase long enough that it needs a second row to finish itself**.',
        `See [the docs](https://example.com/docs/guide) and ${address}.`,
      ].join('\n');
      await tick();
      store.postToThread(quick.id, markdown, router);
      const message = stream(Date.now()).items.find((i) => i.body === markdown)!;
      const drawnAs = (look: Look) => homeLines(message, { width: 44, me: 'Sam', sending: false, selected: false, look }).slice(1);
      const colour: Look = { colours: '256', light: false };
      const text = (placed: Part[][]) => placed.map((parts) => parts.map(([t]) => t).join(''));
      const placed = drawnAs(colour);
      const plain = text(placed);
      assert.ok(!plain.some((row) => /\*\*|`|^\s*##|\]\(/.test(row)), 'no marker is on screen');
      assert.ok(plain.some((row) => row.includes('snake_case')) && plain.some((row) => row.includes('2 * 3 stay')), 'a word with an underscore and a lone * are as written');
      const at = (start: string) => plain.findIndex((row) => row.trimStart().startsWith(start));
      const indentOf = (row: string) => row.length - row.trimStart().length;
      const item = at('• first item');
      assert.deepEqual([indentOf(plain[item + 1]), plain[item + 1].trimStart().startsWith('•')], [indentOf(plain[item]) + 2, false], 'the rest of an item hangs under its text');
      assert.equal(indentOf(plain[at('• nested')]), indentOf(plain[item]) + 2, 'a nested item keeps its indent');
      assert.ok(at('1. numbered') > item, 'a number stays');
      const code = placed[at('│ const answer')];
      assert.deepEqual([code[1][0], code[1][1]], ['│ ', ink('rule', colour)], 'a code row is a bar in the rule colour');
      assert.equal(code[2][1], undefined, 'and the code in ink');
      assert.ok(plain.every((row) => !row.includes('```')), 'the fence is gone');
      const italic = placed.flat().find(([t]) => t === 'italic')!;
      assert.equal(italic[1], '3', 'italic is italic');
      const bold = placed.filter((parts) => parts.some(([t, sgr]) => sgr === '1' && /needs|second|finish|itself|bold phrase/.test(t)));
      assert.ok(bold.length >= 2, 'a bold span that wraps is bold on each row');
      const linked = placed.map((parts) => parts.filter(([, , url]) => url === address).map(([t]) => t).join(''));
      assert.ok(linked.filter(Boolean).length >= 2 && linked.join('') === address, 'an address cut onto two rows is a link on each, to the whole of it');
      assert.ok(placed.flat().some(([t, , url]) => t === 'the docs' && url === 'https://example.com/docs/guide'), '[text](url) shows its text as a link');
      assert.ok(!placed.flat().some(([t]) => t.includes('[') || t.includes('](')), 'and not its brackets');
      const none = drawnAs({ colours: 'none', light: false });
      assert.ok(!none.flat().some(([, sgr]) => /(^|;)[34]8;/.test(sgr ?? '')), 'with no colour, none is sent');
      assert.ok(text(none).some((row) => row.includes('`code`')) && text(none).some((row) => row.trimStart().startsWith('| const answer')), 'and code keeps its backticks, a bar its plain character');
      const shaded = bodyRows('A `code` span and **bold**.', 40, colour, undefined, { onShade: true }).flat();
      assert.ok(!shaded.some(([, sgr]) => /(^|;)48;/.test(sgr ?? '')) && shaded.some(([t, sgr]) => t === 'code' && sgr === '1'), 'on the shade, code is bold and takes no background');
      for (const room of [1, 3, 7]) assert.doesNotThrow(() => bodyRows('> > > quoted\n  > an indented quote\n    indented text\n    ```\n    code\n    ```', room, colour), `a stream ${room} columns wide, whose quote's bars are wider than it, draws and does not throw`);
    } finally {
      removeScratch(dir);
    }
  });
  it("relays the latest word of a thread an agent owns, when its owner said it: one card, which gives way to a question, a review or done, and folds once a person answers", async () => {
    const sam: Actor = { kind: 'human', name: 'Sam' };
    const router: Actor = { kind: 'agent', name: 'Router' };
    const owner: Actor = { kind: 'agent', name: 'Claude · Search' };
    const codex: Actor = { kind: 'agent', name: 'Codex' };
    const tick = () => new Promise((resolve) => setTimeout(resolve, 3));
    const dir = mkdtempSync(path.join(os.tmpdir(), 'tricot-reply-'));
    const store = new Store(dir);
    try {
      store.load();
      const board = store.createBoard({ title: 'Shop' }, sam);
      const ask = store.startThread(board.id, 'Make search find tags.', sam, null, { door: 'threads' });
      await tick();
      store.postToThread(ask.id, 'Sending it on.', router);
      await tick();
      const { to: work } = store.routeToThread(ask.id, ask.messages[0].id, router, { title: 'Search finds tags', owner: owner.name, launch: 'claude' });
      const onBoard = [{ name: router.name, state: 'listening' }, { name: owner.name, state: 'working' }];
      const relays = (asked: ReadonlySet<string> = new Set(), sending: { body: string }[] = []) =>
        homeRelays(store.getBoard(board.id), 'Sam', onBoard, asked, () => sending).filter((r) => r.thread?.id === work.id);
      const say = async (body: string, by: Actor) => {
        await tick();
        return store.postToThread(work.id, body, by).messages.at(-1)!;
      };
      const words = (rs: Relay[]) => rs.map((r) => [r.kind, r.key, r.earlier, r.needsYou, relayWords(r)]);
      const lines = (width: number) => {
        const stream = homeStream({ board: store.getBoard(board.id), me: 'Sam', onBoard, asked: new Set(), visit: { since: null, arrived: Date.now() }, now: Date.now() });
        const item = stream.items.find((i) => i.home?.kind === 'relay' && i.home.relay.thread?.id === work.id)!;
        return homeLines(item, { width, me: 'Sam', sending: false, selected: false, look: { colours: 'none', light: false } }).map((parts) => parts.map(([text]) => text).join('').trimEnd());
      };

      assert.deepEqual(relays(), [], "the coordinator's brief is never a reply");
      await say('Tags are indexed apart from titles, which is why search misses them.', owner);
      const latest = await say('Indexing tags with the titles finds them. '.repeat(6).trim(), owner);
      const [reply] = relays();
      assert.deepEqual(words([reply]), [['reply', latest.id, 1, false, 'Claude replied']], "the owner's latest word alone, with how many of its words before it Home left in the thread");
      assert.deepEqual([reply.at, reply.body, reply.tone, repliable(reply)], [latest.at, latest.body, 'working', true], 'at when it was said, in the colour of where its thread stands, and Reply answers it');
      const drawn = lines(100);
      assert.match(drawn[0], /^ {2}Search finds tags · Claude replied · .+ · 1 earlier in the thread$/, 'the terminal says whose word it is and how many came before');
      assert.deepEqual([drawn.length, drawn[2].endsWith('…')], [3, true], 'and two lines of it at most, the thread holding the rest');

      await say('I can review the migration once it is up.', codex);
      assert.deepEqual(relays(), [], "another agent's message is never a reply, and the owner's before it is no longer the thread's latest word");
      const newer = await say('The migration is written.', owner);
      assert.deepEqual(words(relays()), [['reply', newer.id, 2, false, 'Claude replied']], "the owner's newer word is the one card, its earlier ones counted, the other agent's not");
      // What its owner tells or asks the coordinator, and the coordinator's steer, are their talk, which stays in the
      // thread (core/agentTalk.ts): none is a reply, nor moves the owner's latest word to Sam down.
      const mark = async (body: string, by: Actor, said: 'tell' | 'ask' | 'steer') => {
        await tick();
        return store.postMarked(work.id, body, by, { said, for: by === router ? owner.name : router.name }).messages.at(-1)!;
      };
      await mark('The migration touches the search index.', owner, 'tell');
      await mark('Keep the old index until the flag is on.', router, 'steer');
      assert.deepEqual(words(relays()), [['reply', newer.id, 2, false, 'Claude replied']], 'the tell and the steer are not relayed, nor counted');

      assert.deepEqual(relays(new Set(), [{ body: 'Ship it behind a flag.' }]).map((r) => r.answer), [{ by: 'Sam', body: 'Ship it behind a flag.' }], 'what the viewer is sending answers it at once');
      await say('Ship it behind a flag.', sam);
      const [folded] = relays();
      assert.deepEqual(
        [folded.key, folded.needsYou, relayWords(folded), answeredWords(folded, 'Sam'), repliable(folded)],
        [newer.id, false, 'At work', 'You answered: “Ship it behind a flag.”', false],
        'a person writing in the thread after it answers it: it folds, its thread at work still',
      );
      assert.deepEqual(lines(100).slice(1), ['  | You answered: “Ship it behind a flag.”'], 'and the terminal folds it as an answered question');

      // One the loop guard holds leaves the work waiting on Sam, and is relayed as its question until he writes.
      for (const [body, by, said] of [['Which flag?', owner, 'ask'], ['search_tags.', router, 'steer'], ['It is in.', owner, 'tell'], ['Try it on staff.', router, 'steer']] as const) await mark(body, by, said);
      const held = await mark('Staff alone, or everyone after a week?', owner, 'ask');
      assert.deepEqual([held.held, store.getThread(work.id).thread.status], [5, 'needs-you']);
      assert.deepEqual(words(relays()), [['question', held.id, undefined, true, 'Claude asks you']], 'held, it is the question that waits on Sam');
      await say('Staff alone for now.', sam);
      assert.equal(store.getThread(work.id).thread.status, 'working');
      assert.deepEqual(relays(new Set([held.id])).map((r) => [r.kind, r.key, r.needsYou, r.answer?.by]), [['question', held.id, false, 'Sam']], 'his word answers it');

      const question = await say('Flag on for everyone, or for staff first?', owner);
      store.setThreadStatus(work.id, 'needs-you', owner);
      assert.deepEqual(words(relays()), [['question', question.id, undefined, true, 'Claude asks you']], 'a question takes its place');
      await say('Staff first.', sam);
      await tick();
      store.setThreadStatus(work.id, 'in-review', owner, 'Search finds tags, behind a flag for staff.');
      const asked = new Set([question.id]);
      assert.deepEqual(relays(asked).map((r) => r.kind), ['question', 'review'], 'so does a review');
      await tick();
      store.reviewThread(work.id, 'approve', sam);
      await tick();
      store.setThreadStatus(work.id, 'done', owner, 'Committed: search finds tags for staff.');
      const settled = relays(asked);
      assert.deepEqual(settled.map((r) => r.kind), ['question', 'review', 'done'], 'and done: no reply is left, so done is said once');

      // Away, a thread's latest word is a group of the stack between what needs the viewer and what was answered or done.
      const stack = relayStack([folded, reply, ...settled]);
      assert.deepEqual(
        [stack.needs, stack.replied, stack.answered, stack.done].map((group) => group.map((r) => r.key)),
        [[], [reply.key], [settled[1].key, question.id, folded.key], [settled[2].key]],
        'a reply no one answered is Replied, one answered is among what was answered',
      );
    } finally {
      removeScratch(dir);
    }
  });
  it("relays the latest word of each pairing session the viewer had, one card a pin on one strand a page, which folds once a person answers there and is answered on its pin, addressed to its agent", async () => {
    const sam: Actor = { kind: 'human', name: 'Sam' };
    const claude: Actor = { kind: 'agent', name: 'Claude' };
    const tick = () => new Promise((resolve) => setTimeout(resolve, 3));
    const dir = mkdtempSync(path.join(os.tmpdir(), 'tricot-pairing-'));
    const store = new Store(dir);
    const pairs = new PairingSessions(store);
    store.reservedAgents = (key) => pairs.reserved(key);
    try {
      store.load();
      const board = store.createBoard({ title: 'Shop' }, sam);
      const page = store.addPage(board.id, 'Mood board', sam);
      // Claude showed the code, so the board knows it and a comment @-mentions it.
      const block = store.addBlock({ pageId: page.id }, { content: { type: 'code', path: 'src/cart.ts', text: 'let a = 1;\nlet b = 2;\nlet c = 3;' } }, claude);
      const second = store.addBlock({ pageId: page.id }, { content: { type: 'code', path: 'src/total.ts', text: 'let t = 0;' } }, claude);
      let onBoardNow = () => [] as { name: string; state: string }[];
      const pairings = (name = 'Sam') => homeRelays(store.getBoard(board.id), name, onBoardNow(), new Set(), () => []).filter((r) => r.pairing);

      // A pin's thread with an agent of the board's, @-mentioned and answering, is no pairing session: it stays on its pin.
      const { pin: old } = store.pinComment(block.id, { kind: 'line', file: 'src/cart.ts', line: 3 }, '@Claude Is this used?', sam, { ask: true });
      await tick();
      store.commentOnPin(old.id, 'Not any more.', claude);
      assert.deepEqual(pairings(), [], 'what the board had before sessions of their own brings nothing back');

      const session = pairs.start({ blockId: block.id, part: 'code', person: 'Sam', launch: 'claude' });
      const agent: Actor = { kind: 'agent', name: session.agent };
      const asked = store.pinComment(block.id, { kind: 'line', file: 'src/cart.ts', line: 2 }, `@${session.agent} Call it total.`, sam, { ask: true });
      pairs.requested(block.id, 'Sam', asked.comment);
      const thread = store.pairingThread(block.id, 'Sam')!;
      assert.deepEqual(pairings(), [], 'asked, and not answered yet: nothing comes back');
      await tick();
      store.commentOnPin(asked.pin.id, 'Renamed.', agent);
      await tick();
      const latest = store.commentOnPin(asked.pin.id, 'Renamed it, and the test that read it.', agent).comment;
      onBoardNow = () => [{ name: session.agent, state: 'listening' }];
      const [reply] = pairings();
      assert.deepEqual(
        [reply.kind, reply.key, reply.at, reply.title, reply.by, reply.earlier, reply.needsYou, reply.tone, relayWords(reply), repliable(reply)],
        ['reply', latest.id, latest.createdAt, 'Mood board · cart.ts', session.agent, 1, false, 'working', 'Claude replied', true],
        "its agent's latest word on the pin, led by the page and the piece, its words before it counted, in its session's colour, and needing no one",
      );
      assert.deepEqual(reply.pairing, { pinId: asked.pin.id, blockId: block.id, pageId: page.id, agent: session.agent, part: 'line 2', thread: thread.id }, 'Reply answers on its pin, addressed to its agent');
      assert.deepEqual(pairings('Pat'), [], "another person's pairing is theirs");

      // Another piece of the page: its own card, on the same session's strand.
      pairs.start({ blockId: second.id, part: 'code', person: 'Sam', launch: 'claude' });
      const there = store.pinComment(second.id, { kind: 'line', file: 'src/total.ts', line: 1 }, `@${session.agent} Start it at 1?`, sam, { ask: true });
      pairs.requested(second.id, 'Sam', there.comment);
      await tick();
      store.commentOnPin(there.pin.id, 'It starts at 1 now.', agent);
      assert.deepEqual(
        pairings().map((r) => [r.title, r.pairing?.thread]),
        [
          ['Mood board · cart.ts', thread.id],
          ['Mood board · total.ts', thread.id],
        ],
        'one card a pin, both on the one strand of the session of the page',
      );

      // The session's end leaves its summary in the activity, never on a pin, so it is never relayed.
      pairs.end(session.id, 'Sam');
      assert.deepEqual(pairings().map((r) => r.key).includes(latest.id), true, 'the summary is not among them');

      await tick();
      const answer = store.commentOnPin(asked.pin.id, `@${session.agent} Thanks. And the docs?`, sam);
      pairs.requestedOnPin(asked.pin.id, 'Sam', answer.comment);
      const folded = pairings().find((r) => r.key === latest.id)!;
      assert.deepEqual(
        [folded.tone, relayWords(folded), answeredWords(folded, 'Sam'), repliable(folded)],
        ['working', 'With Claude', 'You answered: “Thanks. And the docs?”', false],
        'a person writing on the pin after it answers it: it folds, with its agent again',
      );

      // A file paired on in Files: by its name, in Files, its session Files'.
      const file = store.syncFileBlock(board.id, { path: 'src/web/app.css', text: 'a {}\nb {}' }, sam);
      const onFile = pairs.start({ blockId: file.block.id, part: 'code', person: 'Sam', launch: 'claude' });
      assert.equal(onFile.agent, 'Claude · Pair Files');
      const fileAsk = store.pinComment(file.block.id, { kind: 'line', file: 'src/web/app.css', line: 1 }, `@${onFile.agent} Darker links?`, sam, { ask: true });
      pairs.requested(file.block.id, 'Sam', fileAsk.comment);
      await tick();
      store.commentOnPin(fileAsk.pin.id, 'Darker in both themes, or only in light?', { kind: 'agent', name: onFile.agent });
      onBoardNow = () => [{ name: session.agent, state: 'listening' }, { name: onFile.agent, state: 'listening' }];
      const filed = pairings().find((r) => r.pairing?.pinId === fileAsk.pin.id)!;
      assert.deepEqual([filed.title, filed.pairing?.file, filed.pairing?.pageId, filed.tone], ['app.css in Files', 'src/web/app.css', file.pageId, 'working']);
      assert.equal(relayStack(pairings()).head, '2 pairings moved while you were away', 'pairings counted by session');
      assert.deepEqual(askedOn({ pageId: file.pageId, blockIds: [file.block.id] }, store.getBoard(board.id)), { pageId: file.pageId, file: 'src/web/app.css' }, 'an ask over a file opens the file');
      assert.deepEqual(askedOn({ pageId: page.id, blockIds: [block.id] }, store.getBoard(board.id)), { pageId: page.id }, 'over a page, the page');
      assert.equal(askedOn({ pageId: 'gone' }, store.getBoard(board.id)), undefined, 'a page gone keeps the plain tag');

      // The terminal: the same row, answered on its pin, addressed to its agent.
      const now = store.getBoard(board.id);
      const stream = homeStream({ board: now, me: 'Sam', onBoard: onBoardNow(), asked: new Set(), visit: { since: null, arrived: Date.now() }, now: Date.now() });
      const item = stream.items.find((i) => i.home?.kind === 'relay' && i.home.relay.pairing?.pinId === fileAsk.pin.id)!;
      const filesTitle = now.pages!.find((p) => p.id === file.pageId)!.title;
      assert.deepEqual(item.place, { kind: 'board', pin: { id: fileAsk.pin.id, quote: 'line 1' }, page: { id: file.pageId, title: filesTitle, files: true }, to: onFile.agent });
      assert.ok(choosable(item, 'Sam'), 'Tab chooses it, to answer on its pin');
      const drawn = homeLines(item, { width: 100, me: 'Sam', sending: false, selected: false, look: { colours: 'none', light: false } }).map((parts) => parts.map(([text]) => text).join('').trimEnd());
      assert.match(drawn[0], /^ {2}app\.css in Files · Claude replied · .+$/);
      assert.deepEqual(drawn.slice(1), ['  | Darker in both themes, or only in light?']);
    } finally {
      pairs.stop();
      removeScratch(dir);
    }
  });
  it("says who is on a board by the work they own: the coordinator, the threads at work and who a message for any agent reaches", () => {
    const at = (n: number) => new Date(Date.UTC(2026, 0, 1, 0, n)).toISOString();
    const thread = (id: string, owner: string, status: Thread['status'], n: number) => ({ id, owner, status, updatedAt: at(n), messages: [] }) as unknown as Thread;
    const here = (name: string, state: AgentPresence['state'], coordinator?: true) => ({ name, state, lastSeen: at(9), ...(coordinator && { coordinator }) }) as AgentPresence;
    const board = { threads: [thread('a', 'Claude · Sign-in', 'working', 1), thread('b', 'Claude · Search', 'working', 2), thread('c', 'Claude · Docs', 'done', 3), thread('d', 'Claude · Cache', 'needs-you', 4)] };
    const claude = here('Claude', 'listening', true);
    const present = [claude, here('Claude · Sign-in', 'working'), here('Claude · Docs', 'asleep'), here('Claude · Cache', 'asleep')];

    const live = liveAgents(present, board);
    assert.equal(live.lead?.name, 'Claude');
    assert.deepEqual([live.atWork.map((t) => [t.thread.id, t.owner?.name]), live.needsYou.map((t) => t.thread.id), live.others], [[['b', undefined], ['a', 'Claude · Sign-in']], ['d'], []], 'an owner is its thread, never an agent; one not started has no owner yet; done work is in no group, nor its owner, which is among the agents present alone');
    assert.deepEqual(live.present.map((a) => a.name), present.map((a) => a.name));
    const finished = liveAgents([here('Claude · Docs', 'asleep')], { threads: [thread('c', 'Claude · Docs', 'done', 3)] });
    assert.deepEqual([finished.lead, finished.atWork, finished.needsYou, finished.others], [undefined, [], [], []], 'an agent whose only work is done leads nothing and is no other agent: the card says no agent is at work');
    assert.equal(liveWords(finished), '1 agent');
    const wrapping = liveAgents([here('Claude · Docs', 'working'), here('Pi', 'listening'), here('Claude · Old', 'away')], { threads: [thread('c', 'Claude · Docs', 'done', 3), thread('e', 'Pi', 'done', 5), thread('f', 'Claude · Old', 'done', 6)] });
    assert.deepEqual([wrapping.lead, wrapping.atWork, wrapping.needsYou, wrapping.others.map((a) => a.name)], [undefined, [], [], ['Claude · Docs', 'Pi']], 'an agent whose only work is done is another agent while it still works or listens, so the card shows what the dot follows; its done work stays off');
    assert.equal(liveWords(wrapping), '2 agents');
    const alone = liveAgents([here('Claude · Docs', 'working')], { threads: [thread('c', 'Claude · Docs', 'done', 3)] });
    assert.deepEqual([alone.others.map((a) => a.name), liveState(alone), liveWords(alone)], [['Claude · Docs'], 'working', '1 agent'], 'the dot says working, and the card has its row');
    assert.equal(liveWords(live), 'Claude · listening · 2 at work');
    assert.equal(liveWords(liveAgents([claude, here('Claude · Docs', 'asleep')], { threads: [thread('c', 'Claude · Docs', 'done', 3)] })), 'Claude · listening');
    assert.equal(liveWords(liveAgents([here('Pi', 'working')], { threads: [] })), 'Pi · working', 'one agent alone, as before');
    assert.equal(liveWords(liveAgents([here('Pi', 'working'), here('Codex', 'asleep')], { threads: [] })), '2 agents');
    assert.equal(liveWords(liveAgents([here('Pi', 'working'), here('Codex', 'asleep')], { threads: [thread('a', 'Claude', 'working', 1)] })), '2 agents · 1 at work');
    assert.equal(liveWords(liveAgents([], board)), '2 at work', 'none but work');
    assert.equal(liveWords(liveAgents([], { threads: [] })), 'No agents');

    assert.deepEqual(reachedByAny(present).map((a) => a.name), ['Claude'], 'a new message starts a thread its coordinator owns: only it is woken');
    const peers = [here('Pi', 'asleep'), here('Codex', 'listening'), here('Claude · Sign-in', 'working'), here('Gone', 'away')];
    assert.deepEqual(reachedByAny(peers).map((a) => a.name), ['Pi', 'Codex', 'Claude · Sign-in'], 'with no coordinator every agent that is not away, owners of work included');
  });
});

describe("What counts as an agent's drawing, for waking it (cli/switcher/screen.ts write)", () => {
  it('counts what changes from the top of the screen to its prompt, and not its footer, panel or title', async () => {
    const screen = new AgentScreen(40, 10);
    const lower = (row: number, text: string) => `\x1b7\x1b[${row};1H\x1b[K${text}\x1b8`;
    assert.equal(await screen.write('\x1b[2J\x1b[1;1Hanswer\x1b[6;1H> \x1b[7;1Hfooter\x1b[6;3H'), true, 'its first screen');
    const quiet = [lower(7, 'footer: 2 background tasks'), lower(9, 'subagent 24s'), '\x1b]0;◐ title\x07', '\x1b[?25l\x1b[?25h', '\x1b[0m'];
    for (const chunk of quiet) assert.equal(await screen.write(chunk), false, `${JSON.stringify(chunk)} changes nothing above its prompt`);
    assert.equal(await screen.write('\x1b7\x1b[3;1Hthinking 1s\x1b8'), true, 'a line above the prompt');
    assert.equal(await screen.write('\x1b[6;3Hhi'), true, 'its prompt row');
    for (let i = 0; i < 14; i++) assert.equal(await screen.write('\x1b[10;1Hsame\r\n'), true, 'a screen that scrolls, though the lines it shows are the same');
  });
});
