// A path on this computer that a block, or a board's project folder, names (a
// website's folder, a repository's, a code block's file), checked: a full path
// (~/ for the home folder) to something that is there, inside the home folder
// and not the home folder itself, and never in Tricot's own data folder
// (keepOutDataFolder). Each kind adds its own rule about hidden folders, which
// hold keys and settings: outsideKeys refuses every hidden folder of home, as
// blocks do, and outsideSecrets only those that hold secrets, as a board's
// project folder does. Server only: the kinds' server.ts import it, and the
// web build leaves those out.

import { realpathSync, statSync } from 'node:fs';
import path from 'node:path';
import { currentOs, isWindows } from '../../platform/os';
import { osHome } from '../../platform/paths';
import { BoardError } from '../store/errors';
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
  const inside = path.relative(folded(parent), folded(child));
  return !inside.startsWith('..') && !path.isAbsolute(inside);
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
  return inside && !inside.startsWith('..') && !path.isAbsolute(inside) ? fromHome(inside.split(path.sep)) : real;
}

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
  if (!inside || inside.startsWith('..') || path.isAbsolute(inside)) {
    throw new BoardError(`${what} must be inside your home folder (${mine}), and not the home folder itself.`);
  }
  for (const held of dataFolders) {
    if (isWithin(held.real, real)) throw new BoardError(`${what} can't be in Tricot's own data folder (${shownPath(held.real)}): it holds its keys and boards.`);
  }
  return { path: resolved, real, parts: inside.split(path.sep) };
}

// Whether a name is hidden: .ssh, .env.
export const isHidden = (name: string): boolean => name.startsWith('.');

// The path as people read it on a board: from the home folder, ~/code/app.
export const fromHome = (parts: string[]): string => `~/${parts.join('/')}`;

// Refuses what is in a hidden folder directly in the home folder (~/.ssh,
// ~/.config, ~/.aws) or in git's own folder (.git): those hold keys,
// settings and credentials, not code. Deeper hidden folders, a project's own
// (.github, .claude/worktrees), are each kind's to judge. A block's kinds
// (a website, a repository, a code block's file) all ask this; a board's
// project folder asks outsideSecrets.
export function outsideKeys(checked: HomePath, what: string): void {
  if (isHidden(checked.parts[0])) {
    throw new BoardError(`${what} can't be in a hidden folder of your home folder (~/${checked.parts[0]}): those hold keys and settings, not code.`);
  }
  if (checked.parts.includes('.git')) throw new BoardError(`${what} can't be in a .git folder: that is git's own, not the code.`);
  outsideDataFolders(checked, what, false);
}

// Refuses a folder that holds a running server's data folder: what lists or
// serves the folder (a project's Files, a website, a diff of a repository)
// would show its keys and boards. `hiddenKeepsOut`: a hidden folder between
// them keeps it out, as a project's Files and a website leave out what is
// hidden; a diff of a repository shows every file git lists, hidden ones too.
export function outsideDataFolders(checked: HomePath, what: string, hiddenKeepsOut: boolean): void {
  for (const held of dataFolders) {
    if (!isWithin(checked.real, held.real)) continue;
    if (hiddenKeepsOut && path.relative(folded(checked.real), folded(held.real)).split(path.sep).some(isHidden)) continue;
    throw new BoardError(`${what} can't hold Tricot's own data folder (${shownPath(held.real)}): it would show its keys and boards. Choose a folder that doesn't contain it.`);
  }
}

// The hidden folders of the home folder that hold secrets, which a board's
// project folder is never in (names are matched in any case where the system
// does). Any other hidden folder (~/.dotfiles) may be one: a deny list is as
// long as what is known, so a folder of another program's sign-ins goes here.
const SECRET_FOLDERS: ReadonlySet<string> = new Set([
  // Keys.
  '.ssh',
  '.gnupg',
  '.pki',
  // Cloud and cluster credentials; .config holds gcloud's, gh's and most programs' tokens.
  '.aws',
  '.azure',
  '.config',
  '.kube',
  '.docker',
  '.terraform.d',
  '.oci',
  // Password stores, keyrings (.local/share) and browser logins.
  '.password-store',
  '.local',
  '.mozilla',
  // Package managers' credential files.
  '.m2',
  '.gradle',
  '.cargo',
  '.gem',
  // The sign-ins and settings of the agents Tricot starts (settings may hold API keys, and a sign-in is not always a hidden file).
  '.claude',
  '.codex',
  '.copilot',
  '.cursor',
  '.gemini',
  '.grok',
  '.hermes',
  '.omp',
  '.pi',
]);

// Tricot's own data folders (~/.tricot, a development one beside it), running or not.
const TRICOT_FOLDERS = '.tricot';

// What refuses a board's project folder, or a file in it: a path in a hidden
// folder of the home folder that holds secrets (SECRET_FOLDERS, and any named
// for Tricot's data), in git's own folder (.git), or a folder that holds a
// running server's data folder and would list it (a hidden folder between
// them keeps it out of the list). Other hidden folders of home (~/.dotfiles)
// are allowed: what is hidden inside the project folder stays out of its
// Files, whether or not git tracks it, as projectFiles.ts says.
export function outsideSecrets(checked: HomePath, what: string): void {
  const top = checked.parts[0];
  const name = folded(top);
  if (isHidden(top) && SECRET_FOLDERS.has(name)) {
    throw new BoardError(`${what} can't be in ~/${top}: that hidden folder of your home folder holds keys, sign-ins and settings, not code.`);
  }
  if (isHidden(top) && name.startsWith(TRICOT_FOLDERS)) {
    throw new BoardError(`${what} can't be in ~/${top}: a folder named for Tricot is its own data folder, which holds its keys and boards.`);
  }
  if (checked.parts.includes('.git')) throw new BoardError(`${what} can't be in a .git folder: that is git's own, not the code.`);
  outsideDataFolders(checked, what, true);
}
