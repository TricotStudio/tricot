// A path on this computer that a block, or a board's project folder, names (a
// website's folder, a repository's, a code block's file), checked: a full path
// (~/ for the home folder) to something that is there, inside the home folder
// and not the home folder itself, and never in a Tricot data folder
// (keepOutDataFolder, or one that holds a database or a lock). Each kind adds
// its own rule about hidden folders, which hold keys and settings:
// outsideKeys refuses every hidden folder of home, as blocks do and as an
// agent's request for a project folder does, and outsideSecrets only those
// that hold secrets, as a person's choice of a board's project folder does.
// Server only: the kinds' server.ts import it, and the web build leaves those out.

import { existsSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';
import { lockFile } from '../../platform/lock';
import { currentOs, isWindows } from '../../platform/os';
import { leavesFolder, osHome } from '../../platform/paths';
import { agentKinds } from '../agents/registry';
import { BoardError } from '../store/errors';
import { DATABASE_FILE } from '../store/databaseFile';
import { LIMITS, limited, required } from '../store/validate';

// A path as the disk has it, links followed: the system's own answer, which
// on Windows also spells out short names (C:\Users\RUNNER~1), as git does.
// Throws when there is nothing there.
export function realPath(target: string): string {
  try {
    return realpathSync.native(target);
  } catch {
    return realpathSync(target);
  }
}

// The home folder, as the disk has it (a home reached through a link is followed).
export function homeFolder(): string {
  const folder = osHome();
  try {
    return realPath(folder);
  } catch {
    return path.resolve(folder);
  }
}

export interface HomePath {
  path: string; // as given, ~ expanded and resolved
  real: string; // as the disk has it, links followed
  parts: string[]; // the real path's folders and name, from the home folder
}

// What a block names: "A website's folder", and an example from the home folder ("my-site").
export interface HomeWords {
  what: string;
  noun: 'folder' | 'file';
  example: string;
}

// Whether the system names a file's case as one name (macOS and Windows keep
// the case of a name and still match it in any case).
const caseless = (): boolean => isWindows() || currentOs() === 'darwin';
const folded = (value: string): string => (caseless() ? value.toLowerCase() : value);

// Whether `child` is `parent` or inside it, both as the disk has them.
function isWithin(parent: string, child: string): boolean {
  return !leavesFolder(path.relative(folded(parent), folded(child)));
}

// The folders Tricot keeps its boards and keys in (the lock's secret, the seats,
// the token), one for each server running in this process. Nothing a person or
// an agent names is read from one of them.
const dataFolders = new Set<{ real: string }>();

// A running server's data folder, kept out of every path homePath answers (a
// project folder, a code block's file, a repository, a website) and out of
// any project folder that would list it. Call it where the server starts; it
// answers what undoes it, for where the server closes.
export function keepOutDataFolder(dir: string): () => void {
  let real: string;
  try {
    real = realPath(dir);
  } catch {
    real = path.resolve(dir);
  }
  const held = { real };
  dataFolders.add(held);
  return () => void dataFolders.delete(held);
}

// How a path in the data folder reads, as people read it: from the home folder when it is in it.
function shownPath(real: string): string {
  const inside = path.relative(homeFolder(), real);
  return inside && !leavesFolder(inside) ? fromHome(inside.split(path.sep)) : real;
}

// What says a folder is a Tricot data folder, a server's that is running or not, wherever it is and
// whatever it is called: it holds the database or, while a server runs, its lock.
const isDataFolder = (dir: string): boolean => existsSync(path.join(dir, DATABASE_FILE)) || existsSync(lockFile(dir));

// Whether a folder is a Tricot data folder, or is in one: of a server this process runs, or any that holds a
// database or a lock.
export const isTricotData = (real: string): boolean => [...dataFolders].some((held) => isWithin(held.real, real)) || isDataFolder(real);

const inDataFolder = (what: string, dir: string): BoardError => new BoardError(`${what} can't be in Tricot's own data folder (${shownPath(dir)}): it holds its keys and boards.`);

// The path, checked; throws BoardError saying what's wrong with it.
export function homePath(value: string | undefined, { what, noun, example }: HomeWords): HomePath {
  const typed = limited(required(value, what.replace(/^A /, 'a ')).trim(), LIMITS.url, what);
  const mine = homeFolder();
  const expanded = typed === '~' || typed.startsWith('~/') || typed.startsWith('~\\') ? path.join(osHome(), typed.slice(1)) : typed;
  if (!path.isAbsolute(expanded) || expanded.includes('\0')) {
    throw new BoardError(`${what} is a full path on this computer, such as ${path.join(osHome(), example)} or ~/${example}.`);
  }
  if (expanded.split(/[\\/]/).includes('..')) throw new BoardError(`${what} is a full path without .. in it.`);
  const resolved = path.resolve(expanded);
  let real: string;
  try {
    real = realPath(resolved);
    const stat = statSync(real);
    if (noun === 'folder' ? !stat.isDirectory() : !stat.isFile()) throw new Error(`not a ${noun}`);
  } catch {
    throw new BoardError(`There's no ${noun} at ${resolved} on this computer.`);
  }
  const inside = path.relative(mine, real);
  if (!inside || leavesFolder(inside)) {
    throw new BoardError(`${what} must be inside your home folder (${mine}), and not the home folder itself.`);
  }
  for (const held of dataFolders) {
    if (isWithin(held.real, real)) throw inDataFolder(what, held.real);
  }
  // The data folder of a server that isn't this process's (another Tricot, or one not running) is found by what it
  // holds: this folder, or one it is in.
  const parts = inside.split(path.sep);
  for (let n = noun === 'folder' ? parts.length : parts.length - 1; n >= 1; n--) {
    const dir = path.join(mine, ...parts.slice(0, n));
    if (isDataFolder(dir)) throw inDataFolder(what, dir);
  }
  return { path: resolved, real, parts };
}

// Whether a name is hidden: .ssh, .env.
export const isHidden = (name: string): boolean => name.startsWith('.');

// The path as people read it on a board: from the home folder, ~/code/app.
export const fromHome = (parts: string[]): string => `~/${parts.join('/')}`;

// Refuses what is in a hidden folder directly in the home folder (~/.ssh,
// ~/.config, ~/.aws) or in git's own folder (.git): those hold keys,
// settings and credentials, not code. Deeper hidden folders, a project's own
// (.github, .claude/worktrees), are each kind's to judge. A block's kinds
// (a website, a repository, a code block's file) all ask this, and so does an
// agent's request for a board's project folder (`note`: what it adds to the
// refusal of a hidden folder, saying where a person can choose one). A
// person's choice of a project folder asks outsideSecrets.
export function outsideKeys(checked: HomePath, what: string, note = ''): void {
  if (isHidden(checked.parts[0])) {
    throw new BoardError(`${what} can't be in a hidden folder of your home folder (~/${checked.parts[0]}): those hold keys and settings, not code.${note && ` ${note}`}`);
  }
  if (checked.parts.includes('.git')) throw new BoardError(`${what} can't be in a .git folder: that is git's own, not the code.`);
  outsideDataFolders(checked, what, false);
}

// Refuses a folder that holds a running server's data folder: what lists or
// serves the folder (a project's Files, a website, a diff of a repository)
// would show its keys and boards. `hiddenKeepsOut`: a hidden folder between
// them keeps it out, as a website leaves out what is hidden; a diff of a
// repository shows every file git lists, hidden ones too, and so does a
// project's Files for a hidden file that git tracks.
export function outsideDataFolders(checked: HomePath, what: string, hiddenKeepsOut: boolean): void {
  for (const held of dataFolders) {
    if (!isWithin(checked.real, held.real)) continue;
    if (hiddenKeepsOut && path.relative(folded(checked.real), folded(held.real)).split(path.sep).some(isHidden)) continue;
    throw new BoardError(`${what} can't hold Tricot's own data folder (${shownPath(held.real)}): it would show its keys and boards. Choose a folder that doesn't contain it.`);
  }
}

// The hidden folders of the home folder that hold secrets, which a board's
// project folder is never in when a person chooses it (names are matched in
// any case where the system does). Any other hidden folder (~/.dotfiles) may
// be one: a deny list is as long as what is known, so a folder of another
// program's sign-ins goes here. An agent's request is judged by outsideKeys,
// which refuses every hidden folder, so this is what a person may not choose.
// The coding agents' own folders are not here: see agentFolders.
const SECRET_FOLDERS: ReadonlySet<string> = new Set([
  // Keys, keyrings and password stores.
  '.ssh',
  '.gnupg',
  '.pki',
  '.password-store',
  '.op',
  '.lastpass',
  '.minisign',
  '.step',
  '.putty',
  '.vnc',
  '.secrets',
  '.secret',
  '.private',
  '.credentials',
  // Cloud, cluster and deployment credentials; .config holds gcloud's, gh's and most programs' tokens,
  // .local (.local/share) and .cache (Hugging Face's token) the rest.
  '.aws',
  '.azure',
  '.oci',
  '.aliyun',
  '.bluemix',
  '.config',
  '.local',
  '.cache',
  '.kube',
  '.minikube',
  '.helm',
  '.docker',
  '.lima',
  '.colima',
  '.vagrant.d',
  '.terraform.d',
  '.pulumi',
  '.supabase',
  '.fly',
  '.railway',
  '.wrangler',
  '.cloudflared',
  '.ngrok2',
  '.doppler',
  '.mcp-auth',
  '.mc',
  '.snowsql',
  '.dbt',
  '.pgadmin',
  '.twilio-cli',
  '.circleci',
  '.travis',
  '.jenkins',
  '.jfrog',
  '.acme.sh',
  '.expo',
  '.fastlane',
  '.android',
  '.ollama',
  '.httpie',
  // Package managers' and registries' credentials, and machine learning hubs'.
  '.m2',
  '.gradle',
  '.sbt',
  '.ivy2',
  '.lein',
  '.cargo',
  '.gem',
  '.bundle',
  '.composer',
  '.nuget',
  '.cabal',
  '.pub-cache',
  '.subversion',
  '.huggingface',
  '.kaggle',
  // Browsers' and mail programs' logins, chat and sync clients' sign-ins.
  '.mozilla',
  '.thunderbird',
  '.purple',
  '.irssi',
  '.weechat',
  '.dropbox',
  // Wallets' keys.
  '.bitcoin',
  '.litecoin',
  '.dogecoin',
  '.monero',
  '.bitmonero',
  '.zcash',
  '.ethereum',
  '.electrum',
  '.near-credentials',
]);

// The coding agents that Tricot has no entry for, whose folders hold sign-ins and settings as the others' do (and
// those named for them, namedFor).
const OTHER_AGENT_FOLDERS: readonly string[] = ['.qwen', '.continue', '.windsurf', '.codeium', '.augment'];

// The hidden folders of the home folder that the agents Tricot has an entry for keep their sign-ins and settings in,
// as the registry says them: where their live steps, skill and settings are, in a home folder that has none of
// them (a folder an agent's own variable moves, CLAUDE_CONFIG_DIR and the like, is found by its name: namedFor).
// It asks each agent for the folders it writes in, so a new agent is here with its entry. Found once.
let agentFolderNames: readonly string[] | undefined;
function agentFolders(): readonly string[] {
  if (agentFolderNames) return agentFolderNames;
  const probe = path.join(path.parse(process.cwd()).root, 'tricot-no-home');
  const target = { home: probe, env: {} };
  const names = new Set<string>();
  for (const kind of agentKinds()) {
    const files: (string | undefined)[] = [];
    try {
      files.push(...kind.hooks.status(target, 'user').where, kind.skill?.folder(target), kind.settingsPath?.(target));
    } catch {
      continue; // an agent that can't say where it writes: the others' still hold
    }
    for (const file of files) {
      const top = file ? path.relative(probe, file).split(path.sep)[0] : undefined;
      if (top && isHidden(top) && top !== '.' && top !== '..') names.add(folded(top));
    }
  }
  return (agentFolderNames = [...names]);
}

// Whether a name is an agent's folder's, or that name and then a - . or _ (~/.claude-work, an agent's folder moved by
// its variable, ~/.codex.bak, ~/.claude_2): not any name that starts with it (~/.pixi is not ~/.pi's).
const namedFor = (name: string, folder: string): boolean => name === folder || (name.startsWith(folder) && '-._'.includes(name[folder.length]));

// The folder that holds secrets which a hidden folder of home is (its name, in the case the system matches it in), or
// is named for: one of SECRET_FOLDERS, or an agent's folder or a copy or moved one named for it. None when it holds none.
function secretFolder(name: string): string | undefined {
  return SECRET_FOLDERS.has(name) ? name : [...agentFolders(), ...OTHER_AGENT_FOLDERS].find((folder) => namedFor(name, folder));
}

// Tricot's own data folders (~/.tricot, a development one beside it), running or not.
const TRICOT_FOLDERS = '.tricot';

// What refuses a board's project folder when a person chooses it, or a file in
// it: a path in a hidden folder of the home folder that holds secrets
// (secretFolder, and any named for Tricot's data), in git's own folder (.git),
// or a folder that holds a running server's data folder and would list it,
// whether or not what is hidden between them stays out of the list: git lists
// a hidden file it tracks. Other hidden folders of home (~/.dotfiles) are
// allowed: what is hidden inside the project folder stays out of its Files
// unless git tracks it, as core/projectFiles.ts says. An agent's request is
// asked of outsideKeys instead.
export function outsideSecrets(checked: HomePath, what: string): void {
  const top = checked.parts[0];
  const name = folded(top);
  const kept = isHidden(top) ? secretFolder(name) : undefined;
  if (kept === name) {
    throw new BoardError(`${what} can't be in ~/${top}: that hidden folder of your home folder holds keys, sign-ins and settings, not code.`);
  }
  if (kept) {
    throw new BoardError(`${what} can't be in ~/${top}: it is named for ~/${kept}, where an agent keeps its sign-ins and settings, as a copy of it or one its own variable moved does.`);
  }
  if (isHidden(top) && name.startsWith(TRICOT_FOLDERS)) {
    throw new BoardError(`${what} can't be in ~/${top}: a folder named for Tricot is its own data folder, which holds its keys and boards.`);
  }
  if (checked.parts.includes('.git')) throw new BoardError(`${what} can't be in a .git folder: that is git's own, not the code.`);
  outsideDataFolders(checked, what, false);
}
