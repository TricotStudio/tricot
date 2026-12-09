// Makes the database fixture of one released Tricot (test/fixtures/tricot-<version>.db):
// what that release writes, to be read by this one (test/releasedData.test.ts).
//
//   node scripts/db-fixture.mjs v0.1.3
//   node scripts/db-fixture.mjs v0.1.0 --tree <folder>   a checkout you already have of it
//
// It checks the tag out in a temporary worktree outside this folder, starts
// that version from source on a temporary data folder and a free port (its
// HOME is a temporary folder too, so nothing of yours is read or written),
// makes a small board through its MCP tools (three blocks on its board context where its `add_block`
// takes a `board_id`, else on a Sketchbook page), stops it, and copies the database
// it left. Nothing in ~/.tricot, and no port you use, is touched. The worktree
// and the folders are removed after.
import { execFileSync, spawn } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { createServer } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tag = process.argv[2];
if (!/^v\d+\.\d+\.\d+$/.test(tag ?? '')) {
  console.error('Usage: node scripts/db-fixture.mjs v<version> [--tree <folder>]');
  process.exit(1);
}
// The dependencies the release is run on: this folder's, or the nearest above it.
function modulesAbove(dir) {
  for (let at = dir; ; at = path.dirname(at)) {
    if (existsSync(path.join(at, 'node_modules'))) return path.join(at, 'node_modules');
    if (at === path.dirname(at)) throw new Error('No node_modules: run npm install.');
  }
}
const out = path.join(repo, 'test/fixtures', `tricot-${tag.slice(1)}.db`);

const git = (...args) => execFileSync('git', ['-C', repo, ...args], { stdio: ['ignore', 'pipe', 'inherit'] }).toString();
const freePort = () =>
  new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });

const scratch = mkdtempSync(path.join(os.tmpdir(), 'tricot-fixture-'));
const given = process.argv[3] === '--tree' ? path.resolve(process.argv[4]) : undefined;
const tree = given ?? path.join(scratch, 'tree');
const dataDir = path.join(scratch, 'data');
const home = path.join(scratch, 'home');
mkdirSync(home);
let server;
let client;

try {
  if (!given) git('worktree', 'add', '--detach', tree, tag);
  if (!existsSync(path.join(tree, 'node_modules'))) symlinkSync(modulesAbove(repo), path.join(tree, 'node_modules'));
  const port = await freePort();
  server = spawn(process.execPath, ['--import', 'tsx', 'src/server/index.ts'], {
    cwd: tree,
    env: { ...process.env, HOME: home, USERPROFILE: home, PORT: String(port), HOST: '127.0.0.1', TRICOT_DATA_DIR: dataDir },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const exited = new Promise((resolve) => server.once('exit', resolve));
  await new Promise((resolve, reject) => {
    // "Tricot on …", or "Tricot Canvas on …" for a release that is Canvas.
    server.stdout.on('data', (chunk) => /Tricot (Canvas )?on /.test(String(chunk)) && resolve());
    server.once('exit', (code) => reject(new Error(`${tag} stopped with ${code} before it listened`)));
  });

  const base = `http://127.0.0.1:${port}`;
  client = new Client({ name: 'db-fixture', version: '1.0.0' });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp?agent=Planner`)));
  const call = async (name, args) => {
    const result = await client.callTool({ name, arguments: args });
    const text = result.content[0]?.text ?? '';
    if (result.isError) throw new Error(`${name} failed: ${text}`);
    return text;
  };
  const idOf = (text) => /\[id: ([^\]]+)\]/.exec(text)?.[1] ?? assertNever(text);
  const assertNever = (text) => {
    throw new Error(`No id in: ${text}`);
  };

  await call('create_board', { title: 'Fixture board', goal: 'Check that boards from every release still read' });
  const { boards } = await (await fetch(`${base}/api/boards`)).json().then((json) => (Array.isArray(json) ? { boards: json } : json));
  const boardId = boards.find((b) => b.title === 'Fixture board').id;

  // What the cards of a part add to the board (scripts/db-fixture-cards.mjs, where a tree has one).
  const cards = await import('./db-fixture-cards.mjs').then(
    (module) => module.default,
    (error) => (error?.code === 'ERR_MODULE_NOT_FOUND' ? undefined : Promise.reject(error)),
  );
  const made = await cards?.first({ call, idOf, boardId });

  // Where the blocks go is what the server offers: a Tricot whose `add_block` takes a `board_id` has a board context to
  // put them on (the releases before Canvas, and the full edition while it had one); one that does not (Canvas, and the
  // full edition now that it keeps decisions only) puts them on a Sketchbook page, made here.
  const { tools } = await client.listTools();
  const onPage = !('board_id' in (tools.find((tool) => tool.name === 'add_block')?.inputSchema.properties ?? {}));
  const pageId = onPage ? (/\[page id: ([^\]]+)\]/.exec(await call('add_page', { board_id: boardId, title: 'Fixture page' }))?.[1] ?? assertNever('add_page')) : undefined;
  const where = onPage ? { page_id: pageId } : { board_id: boardId };
  const noteId = idOf(await call('add_block', { ...where, type: 'note', title: 'Notes', text: 'First line\n\nSecond line' }));
  await call('add_block', { ...where, type: 'table', title: 'Table', columns: ['A', 'B'], rows: [['1', '2']] });
  await call('add_block', { ...where, type: 'diagram', title: 'Flow', source: 'flowchart LR\n  A --> B' });
  // A second version of a block: its first is kept in the versions table.
  await call('update_block', { block_id: noteId, rev: 1, text: 'First line\n\nSecond line, reworded' });

  await cards?.then({ call, idOf, boardId, noteId, made });

  await client.close();
  client = undefined;
  server.kill('SIGTERM'); // it saves, and lets go of the database, as it stops
  await exited;
  if (existsSync(path.join(dataDir, 'tricot.db-wal'))) throw new Error('The database was left with a write-ahead log: not saved whole.');
  mkdirSync(path.dirname(out), { recursive: true });
  copyFileSync(path.join(dataDir, 'tricot.db'), out);
  console.log(`Wrote ${path.relative(repo, out)}`);
} finally {
  await client?.close().catch(() => {});
  if (server && server.exitCode === null) server.kill('SIGKILL');
  if (!given) {
    try {
      git('worktree', 'remove', '--force', tree);
    } catch {
      // never added
    }
  }
  rmSync(scratch, { recursive: true, force: true });
}
