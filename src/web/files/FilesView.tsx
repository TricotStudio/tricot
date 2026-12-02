// The board's project files, behind the folder icon before the
// Overview: the files of the board's project folder (server/projectFiles.ts),
// to search, read and take onto a Sketchbook page, alone or with an agent.
//
// A title line says which folder, its branch and how many files; under it,
// the files at the left (a search, three filters: all, changed this week, on
// the board, and the folders they are in), the file picked in the middle, and
// beside it where the file is on the board, what an agent is doing in it now
// and its last commit. The file picked is in the address
// (#/b/<board>/files?path=src/index.ts), so Back and links work.
//
// The folder icon is on every board, and the project folder is chosen and
// changed here (ProjectFolderDialog.tsx): *Choose project folder…* when the
// board has none, and, when it has, from the folder's menu, the folder named
// after the title. A folder that changes, from here or by an agent, starts
// the view over.
//
// What is in the folder is shown live: as files change on this computer,
// saved by a person or an agent, made or deleted, committed or checked out,
// the list is read again, quietly, and so is the file open, unless it is
// being edited, and a search inside the files is asked again (live.ts,
// server/projectWatch.ts). The folder's menu reads it again by hand too.
//
// The file's view shows it as it reads: drawn, for a file the board can draw
// (Markdown, a diagram, a table, a picture), else as its text. Its text is
// edited where it is shown, with no mode to switch to (Preview below,
// sourceEditor.tsx): a double-click on the drawing opens the text at that
// line, typing makes a draft (drafts.ts) and ⌘S saves it over the file on
// this computer, only over the version it was typed on, so an edit never
// overwrites what an agent saved since without the person's say. And lines of
// it are asked about where they are, as in a code block's full view (ask.tsx,
// canvas/pairing/linesAsk.tsx): a selection, in the text or drawn, brings up a
// small Ask button beside it, which opens the box that asks the agent the
// head's chip names to change them, or leaves a note on them. The request is
// pinned to those lines of the file's code block on the board's Files
// canvas, made the first time and brought up to the file each time; the
// first starts the pairing session, which serves every file: it is held above
// the file shown (FilesPairing), so it goes on from one file to the next while
// Files is open, and its list holds what it asked about each. The agent
// changes the file itself. What is saved, the block follows too (server: api.ts).
//
// The search at the top of the list finds a file by its name, or, switched to
// Inside files (⌘⇧F from any view), by what is in the files, as an IDE's Find
// in Files does (search.tsx): the lines that match, by file, in the
// place of the tree; a click opens the file at that line, marked
// (#/b/<board>/files?path=src/index.ts&line=12).
//
// The chat bar floating over it asks about the file open here:
// the file says which it is, once its text is read (`onShown`), and not for
// a picture, which has no text to ask about, nor while the list or nothing
// is picked. What is sent starts a thread on the file's block. While a
// pairing session is open in Files, it goes to that session's agent, about
// the file shown.

import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent, type ReactNode, type RefObject } from 'react';
import { codeLines } from '../../core/blocks/code/code';
import type { OpenFile } from '../../core/fileThread';
import { fileBlockOf } from '../../core/fileThread';
import { samePerson } from '../../core/format';
import { hasText, previewOf, type ProjectFile, type ProjectFileText, type ProjectFiles } from '../../core/projectFiles';
import { filesPageOf } from '../../core/scratchPad';
import type { Block, Board, Pin, ScratchPage } from '../../core/types';
import { phaseOf, busyOfPhase, useSteps, stepWords } from '../agents';
import { AskChip, askedPair, openPin, PageCanvas, useLinesAsk, usePairing, type LineSpan, type Pairing } from '../canvas';
import type { ProjectSearchOptions } from '../../core/projectSearch';
import { api, type RequestError } from '../shared/api';
import type { CardKinds } from '../shared/cardKinds';
import { useBoardViews } from '../shared/boardViewsContext';
import { CardAnchor, useCardKinds } from '../shared/cardKindsContext';
import { askToConfirm } from '../shared/confirm';
import { Icon, timeAgo } from '../shared/components';
import { useMenu, useReadOnly, useStoredFlag } from '../shared/hooks';
import { go, linkTo } from '../shared/pages';
import { Stitch } from '../shared/stitch';
import { ProjectFolderDialog } from './ProjectFolderDialog';
import { useDrafts, type Draft } from './drafts';
import { updateBoard } from '../live';
import { useFolderChanges } from './live';
import type { Box } from '../shared/onTop';
import { AskLinesButton, drawnLinesAt, revealLine, roomByLines, sourceButtonAt, sourceLinesAt, useDrawnPick } from './ask';
import { FilePreviewBody, PictureFile } from './preview';
import { SearchResults, useContentSearch } from './search';
import { isPlain, SourceEditor, type Jump } from './sourceEditor';
import { FIND_IN_FILES, FIND_IN_FILES_KEYS, FOLD_PANELS, FOLD_PANELS_KEYS, isAskLines, isFoldPanels, useFindRequest, ASK_LINES } from './shortcut';
import { bestMatches, filesShown, foldersOf, placesOnBoard, treeOf, type FilePlace, type FilesShow, type Folder } from './tree';
import './files.css';

const MOST_ROWS = 1500; // rows the list draws at once; a search narrows the rest
const plural = (n: number, word: string) => `${n.toLocaleString('en-US')} ${word}${n === 1 ? '' : 's'}`;
const nameOf = (file: string) => file.slice(file.lastIndexOf('/') + 1);
type CodeBlock = Extract<Block, { type: 'code' }>;

// The board's project folder, when it has one.
export const projectFolderOf = (board: Board): string | undefined => (board as Board & { folder?: string }).folder;

const STATUS_MARK: Record<NonNullable<ProjectFile['status']>, { mark: string; words: string }> = {
  modified: { mark: 'M', words: 'Changed since the last commit' },
  added: { mark: 'A', words: 'New, added to the next commit' },
  untracked: { mark: 'U', words: "New, git doesn't track it yet" },
  renamed: { mark: 'R', words: 'Renamed since the last commit' },
};

// `newItems` and `onSeeItem`: what changed since the viewer last looked, and their looking, as a canvas takes them,
// for the pins on the files' lines (the Files canvas, never drawn: canvas/pageCanvas.tsx).
export function FilesView(props: {
  board: Board;
  name: string;
  file?: string;
  line?: number;
  onShown?: (file: OpenFile | undefined) => void;
  newItems?: ReadonlySet<string>;
  onSeeItem?: (id: string) => void;
}) {
  const { board, name, file: asked, line, onShown, newItems, onSeeItem } = props;
  const folder = projectFolderOf(board);
  // The file shown once its text is read, as its code block names it: the pairing finds its block by it.
  const [openFile, setOpenFile] = useState<OpenFile | undefined>(undefined);
  const shownNow = useCallback(
    (open: OpenFile | undefined) => {
      setOpenFile(open);
      onShown?.(open);
    },
    [onShown],
  );
  const [listing, setListing] = useState<ProjectFiles | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [query, setQuery] = useState('');
  const [show, setShow] = useState<FilesShow>('all');
  // What the search looks for: a file's name, or text inside the files, with its three switches.
  const [inside, setInside] = useState(false);
  const [text, setText] = useState('');
  const [exact, setExact] = useState<Pick<ProjectSearchOptions, 'matchCase' | 'word' | 'regex'>>({});
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set());
  // How often the file open, and the files a search reads, changed on this computer since the view opened.
  const [fileChanged, setFileChanged] = useState(0);
  const [filesChanged, setFilesChanged] = useState(0);
  // What was typed into the files and isn't saved yet, by path (drafts.ts).
  const { drafts, setDraft } = useDrafts(board.id, folder);
  // The project folder is chosen and changed here, where it is used: its dialog,
  // from the empty state or the title line (an archived board keeps its folder).
  const readOnly = useReadOnly();
  const [choosing, setChoosing] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const rows = useRef<HTMLDivElement>(null);
  const find = useRef<HTMLInputElement>(null);
  // ⌘P or ⌘⇧F, from here or any view (shortcut.ts): the search, for a name or inside the files, focused, what was typed selected.
  // Its panels: the file tree and On the board fold away, one at a
  // time or both at once (⌘\), for the file to take the whole width, to
  // read, edit or pair on; remembered on this computer. A ⌘P search shows
  // the tree while it is folded, until a file is opened. Each panel's switch
  // is in its own first line, and on the line it leaves while folded
  // (PanelToggle), so it moves as the panel folds: the focus goes with it.
  const [treeShown, showTree] = useStoredFlag('tricot:files-tree', () => true);
  const [sideShown, showSide] = useStoredFlag('tricot:files-side', () => true);
  const [peek, setPeek] = useState(false);
  const treeOn = treeShown || peek;
  const body = useRef<HTMLDivElement>(null);
  const moved = useRef<string | null>(null);
  const keepFocus = () => {
    moved.current = document.activeElement?.closest('[data-panel]')?.getAttribute('data-panel') ?? null;
  };
  useEffect(() => {
    const panel = moved.current;
    moved.current = null;
    if (panel) body.current?.querySelector<HTMLElement>(`[data-panel="${panel}"]`)?.focus();
  });
  useFindRequest(
    useCallback((kind: 'file' | 'text') => {
      setInside(kind === 'text');
      setPeek(true);
      requestAnimationFrame(() => requestAnimationFrame(() => find.current?.select())); // once the tree is drawn
    }, []),
  );
  useEffect(() => {
    const fold = (e: KeyboardEvent) => {
      if (!isFoldPanels(e)) return;
      e.preventDefault();
      keepFocus();
      const open = !(treeShown || sideShown); // both folded: both back; else both away
      showTree(open);
      showSide(open);
      setPeek(false);
    };
    document.addEventListener('keydown', fold);
    return () => document.removeEventListener('keydown', fold);
  }, [treeShown, sideShown, showTree, showSide]);

  // The list, read from the folder: on opening, from the folder's menu, and,
  // quietly, as the folder changes (live.ts). One read at a time, and one
  // more after it when it was asked for meanwhile; a read of a folder the
  // view no longer shows is dropped.
  const reading = useRef(false);
  const readAgain = useRef(false);
  const showing = useRef({ boardId: board.id, folder });
  showing.current = { boardId: board.id, folder };
  const readList = useCallback((quiet: boolean) => {
    if (reading.current) {
      readAgain.current = true;
      return;
    }
    reading.current = true;
    const asked = showing.current;
    const still = () => showing.current.boardId === asked.boardId && showing.current.folder === asked.folder;
    if (!quiet) {
      setLoading(true);
      setError(null);
    }
    api
      .projectFiles(asked.boardId)
      .then(
        (now) => {
          if (!still()) return;
          setListing(now);
          setError(null);
        },
        (failed: Error) => still() && setError(failed.message),
      )
      .finally(() => {
        reading.current = false;
        if (!quiet) setLoading(false);
        if (!readAgain.current) return;
        readAgain.current = false;
        readList(true);
      });
  }, []);
  const load = useCallback(() => readList(false), [readList]);
  useEffect(() => {
    if (folder) load();
    else setListing(null);
  }, [board.id, folder, load]);
  // A folder changed under the view, here or by an agent: what was searched,
  // filtered, opened and picked was the old folder's, so the view starts over.
  const shownFolder = useRef(folder);
  useEffect(() => {
    if (shownFolder.current === folder) return;
    shownFolder.current = folder;
    setListing(null);
    setQuery('');
    setText('');
    setShow('all');
    setOpened(new Set());
    if (asked) go.files(board.id);
  }, [folder, asked, board.id]);

  // A pin's link names the file as its code block does, from the repository's
  // top, or from home outside one (~/code/app/…): what comes before the folder's
  // own paths comes off, here and to find the file's blocks on the board. A
  // path from home waits for the list, which says the folder's.
  const prefix = !listing ? '' : listing.git ? listing.git.prefix : `${listing.folder.replace(/\/$/, '')}/`;
  const listed = Boolean(asked && listing?.files.some((f) => f.path === asked));
  const file = !asked || listed ? asked : prefix && asked.startsWith(prefix) ? asked.slice(prefix.length) : !listing && asked.startsWith('~/') ? undefined : asked;
  const places = useMemo(() => placesOnBoard(board, prefix), [board, prefix]);
  useEffect(() => {
    if (file) setPeek(false); // a file opened from the search: the tree folds again
  }, [file]);
  // The file picked, in view in the list, once the list is drawn (a link, or Back, can pick one far down).
  useEffect(() => {
    rows.current?.querySelector('.is-picked')?.scrollIntoView({ block: 'nearest' });
  }, [file, listing]);
  useFolderChanges(board.id, folder, (change) => {
    readList(true);
    if (file && (change.many || change.paths.includes(file))) setFileChanged((n) => n + 1);
    if (change.many || change.paths.length > 0) setFilesChanged((n) => n + 1);
  });
  const files = listing?.files ?? [];
  const found = useContentSearch(board.id, { q: text, ...exact }, Boolean(folder) && inside, filesChanged);
  const shown = useMemo(() => filesShown(files, query, show, places), [files, query, show, places]);
  const tree = useMemo(() => treeOf(shown), [shown]);
  const counts = useMemo(() => ({ all: files.length, week: files.filter((f) => f.week).length, board: files.filter((f) => places.has(f.path)).length }), [files, places]);
  // The folders shown open: every one, while a search or a filter narrows
  // the list; else those the person opened, and the picked file's.
  const narrowed = query.trim() !== '' || show !== 'all';
  const isOpen = (path: string) => narrowed || opened.has(path) || (file !== undefined && foldersOf(file).includes(path));
  const toggle = (path: string) => setOpened((now) => {
    const next = new Set(now);
    if (isOpen(path) && !narrowed) {
      next.delete(path);
      // a folder the picked file is in stays open unless closed on its own
      if (file && foldersOf(file).includes(path)) go.files(board.id);
    } else next.add(path);
    return next;
  });

  // The dialog goes back to the button that opened it, when that is still there.
  const folderDialog = choosing && (
    <ProjectFolderDialog
      board={board}
      name={name}
      onClose={() => {
        setChoosing(false);
        opener.current?.focus();
      }}
    />
  );

  if (!folder) {
    return (
      <section className="files" aria-label="Project files">
        <NoFolder board={board} name={name} readOnly={readOnly} opener={opener} onType={() => setChoosing(true)} />
        {folderDialog}
      </section>
    );
  }

  const picked = file ? files.find((f) => f.path === file) : undefined;
  const treeSwitch = (
    <PanelToggle
      panel="files"
      shown={treeOn}
      onToggle={() => {
        keepFocus();
        showTree(!treeOn);
        setPeek(false);
      }}
    />
  );
  const sideSwitch = (
    <PanelToggle
      panel="side"
      shown={sideShown}
      onToggle={() => {
        keepFocus();
        showSide(!sideShown);
      }}
    />
  );
  return (
    <section className="files" aria-label="Project files">
      <header className="files-title">
        <h2>Files</h2>
        <FolderMenu folder={listing?.folder ?? folder} readOnly={readOnly} opener={opener} onChoose={() => setChoosing(true)} onRead={load} />
        <span className="files-where">
          {[
            listing?.git?.branch,
            listing?.git && (listing.git.clean ? 'clean' : 'changes not committed'),
            listing && `${plural(listing.files.length, 'file')}${listing.truncated ? ' (the first ones)' : ''}`,
            loading && 'reading…',
          ]
            .filter(Boolean)
            .join(' · ')}
        </span>
      </header>

      <div className={`files-body${picked || file ? ' has-file' : ''}${treeOn ? '' : ' no-tree'}${sideShown ? '' : ' no-side'}`} ref={body}>
        <aside className="files-list" aria-label="The project's files">
          <div className="files-list-head">
            {treeOn && treeSwitch}
            <div className="pair-modes files-scope" role="group" aria-label="Search">
              <button type="button" className={`pair-mode${inside ? '' : ' is-on'}`} aria-pressed={!inside} onClick={() => setInside(false)} title="Find a file by its name">
                File names
              </button>
              <button type="button" className={`pair-mode${inside ? ' is-on' : ''}`} aria-pressed={inside} aria-keyshortcuts={FIND_IN_FILES_KEYS} onClick={() => setInside(true)} title={`Find text inside the files (${FIND_IN_FILES})`}>
                Inside files
              </button>
            </div>
          </div>
          <label className="files-find">
            <Icon name="search" />
            <input
              type="search"
              value={inside ? text : query}
              placeholder={inside ? 'Search inside the files…' : 'Find a file…'}
              aria-label={inside ? 'Search inside the files' : 'Find a file'}
              data-files-find
              ref={find}
              onChange={(event) => (inside ? setText : setQuery)(event.target.value)}
              onKeyDown={(event) => {
                const typed = inside ? text : query;
                if (event.key === 'Escape' && typed) {
                  event.preventDefault();
                  (inside ? setText : setQuery)('');
                } else if (event.key === 'Enter' && inside) {
                  const first = found.result?.files[0];
                  if (first && !found.searching) go.files(board.id, first.path, first.lines[0].line); // the first match
                } else if (event.key === 'Enter' && shown.length) go.files(board.id, (query.trim() ? bestMatches(shown, query, 1)[0] : shown[0]).path); // the best match
              }}
            />
          </label>
          {inside ? (
            <div className="files-filters" role="group" aria-label="Match">
              {(
                [
                  ['matchCase', 'Match case', 'Only text in the same case'],
                  ['word', 'Whole word', 'Only whole words'],
                  ['regex', 'Regex', 'Read it as a regular expression'],
                ] as const
              ).map(([flag, label, title]) => (
                <button key={flag} className={`files-filter${exact[flag] ? ' is-on' : ''}`} aria-pressed={Boolean(exact[flag])} title={title} onClick={() => setExact({ ...exact, [flag]: !exact[flag] })}>
                  {label}
                </button>
              ))}
            </div>
          ) : (
            <div className="files-filters" role="group" aria-label="Show">
              {(
                [
                  ['all', 'All', counts.all],
                  ['week', 'This week', counts.week],
                  ['board', 'On the board', counts.board],
                ] as const
              ).map(([value, label, count]) => (
                <button key={value} className={`files-filter${show === value ? ' is-on' : ''}`} aria-pressed={show === value} onClick={() => setShow(value)}>
                  {label} <b>{count.toLocaleString('en-US')}</b>
                </button>
              ))}
            </div>
          )}
          {!inside && narrowed && listing && <p className="files-count">{shown.length ? `${plural(shown.length, 'file')} ${query.trim() ? `match “${query.trim()}”` : 'shown'}` : 'No file matches'}</p>}
          <div className="files-rows" role={inside ? 'region' : 'tree'} aria-label={inside ? 'What was found' : 'Folders and files'} ref={rows}>
            {inside ? (
              <SearchResults board={board} query={text} search={found} file={file} line={line} />
            ) : error ? (
              <div className="files-note is-error">
                <p>{error}</p>
                <button className="btn btn-small" onClick={load}>Try again</button>
              </div>
            ) : !listing ? (
              <p className="files-note">Reading {folder}…</p>
            ) : (
              <Rows folder={tree} depth={0} board={board} picked={file} places={places} unsaved={drafts} isOpen={isOpen} toggle={toggle} budget={{ left: MOST_ROWS }} />
            )}
          </div>
        </aside>

        {/* The Files canvas, never drawn, holds the pins on the files' lines (canvas/pageCanvas.tsx), and the pairing session the files share. */}
        <PageCanvas board={board} page={filesPageOf(board)} name={name} newItems={newItems} onSeeItem={onSeeItem}>
          <FilesPairing board={board} name={name} file={file} named={file && openFile?.path === file ? openFile.named : undefined}>
            {(pairing) =>
              file ? (
                <Preview
                  key={file}
                  board={board}
                  name={name}
                  file={file}
                  line={line}
                  listed={picked}
                  places={places.get(file) ?? []}
                  changes={fileChanged}
                  draft={drafts.get(file)}
                  pairing={pairing}
                  onDraft={(next) => setDraft(file, next)}
                  onSaved={load}
                  onShown={shownNow}
                  treeSwitch={treeOn ? undefined : treeSwitch}
                  sideSwitch={sideSwitch}
                  sideShown={sideShown}
                />
              ) : (
                <Lately board={board} files={files} listed={Boolean(listing)} treeSwitch={treeOn ? undefined : treeSwitch} sideSwitch={sideSwitch} />
              )
            }
          </FilesPairing>
        </PageCanvas>
      </div>
      {folderDialog}
    </section>
  );
}

// The pairing session of Files (canvas/pairing/session.ts, `on`): one for every
// file, held here above the file shown, so it goes on from one file to the
// next while Files is open, the chip's pick with it, and ends as Files closes
// or the page goes, the line it leaves counting what it asked on every file
// ("Paired 8 min with Claude on the files: 2 requests…"). It pairs on the block of the file shown, which the first
// request about the file makes; a session open goes with each request to its
// file's block. While the file shown has none, it pairs where it is, or, as
// Files opens, on the file last asked about, joining the person's session of
// its own there while it is at work. `named`: the file shown, as its block
// names it, once its text is read.
function FilesPairing({ board, name, file, named, children }: { board: Board; name: string; file?: string; named?: string; children: (pairing: Pairing) => ReactNode }) {
  const page = filesPageOf(board);
  const block = named ? fileBlockOf(board, named) : undefined;
  const made = useCallback(() => (file ? api.projectFileBlock(board.id, name, file).then(({ block }) => block.id) : Promise.reject(new Error('no file is open'))), [board.id, name, file]);
  const rest = useMemo(() => lastAskedOn(page, name), [page, name]);
  const on = useMemo(() => ({ pageId: page?.id ?? null, made, rest, piece: 'files' }), [page?.id, made, rest]);
  const pairing = usePairing(block, name, 'code', { on, join: block && page ? askedPair(page.canvas, block.id) : undefined });
  return <>{children(pairing)}</>;
}

// The block of a page the person last asked an agent about.
function lastAskedOn(page: ScratchPage | undefined, name: string): string | undefined {
  let last: { blockId: string; at: string } | undefined;
  for (const pin of page?.canvas.pins ?? []) {
    for (const comment of pin.discussion?.thread ?? []) {
      if (comment.ask && comment.author.kind === 'human' && samePerson(comment.author.name, name) && (!last || comment.createdAt > last.at)) last = { blockId: pin.blockId, at: comment.createdAt };
    }
  }
  return last?.blockId;
}

// A board with no project folder: what its Files are for, and the folder
// chosen in the system's own dialog (Finder, Explorer, zenity), set as soon
// as one is picked, as picking it says which. A computer with no such dialog
// (or one that couldn't open) is given the folder dialog to type its path in
// (ProjectFolderDialog.tsx), the reason said above it. Under the button, the
// other way a board gets its folder. An archived board says it takes none
// until it is unarchived. `opener` is the button the folder dialog goes back to.
function NoFolder({ board, name, readOnly, opener, onType }: { board: Board; name: string; readOnly: boolean; opener: RefObject<HTMLButtonElement | null>; onType: () => void }) {
  const [choosing, setChoosing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const choose = async () => {
    setChoosing(true);
    setError(null);
    let folder: string | undefined;
    try {
      ({ folder } = await api.chooseFolder());
    } catch (failed) {
      setError((failed as Error).message);
      setChoosing(false);
      onType();
      return;
    }
    try {
      if (folder) await updateBoard(board.id, name, { folder });
    } catch (failed) {
      setError((failed as Error).message);
    } finally {
      setChoosing(false);
    }
  };
  return (
    <div className="files-empty">
      <Icon name="folder" />
      <h2>No project folder yet</h2>
      {readOnly ? (
        <p>This board is archived. Its project folder can be chosen once it is unarchived.</p>
      ) : (
        <>
          <p>Choose the folder this board is about. Its files show here, to read, edit and pair on with an agent.</p>
          <div className="files-empty-actions">
            <button className="btn btn-primary" ref={opener} onClick={() => void choose()} disabled={choosing}>
              {choosing ? 'Choosing…' : 'Choose folder…'}
            </button>
          </div>
          {error && (
            <p className="files-empty-error" role="alert">
              {error}
            </p>
          )}
          <p className="files-empty-tip">
            A board you make with <code>tricot claude</code> or <code>tricot codex</code> inside a project's folder takes that folder.
          </p>
        </>
      )}
    </div>
  );
}

// The project folder, after the title: the folder the view shows, and its
// menu, to choose another one (or none) and to read it again, which the view
// also does on its own as the folder changes (live.ts). The dialog the menu
// opens goes back to its button (`opener`).
function FolderMenu({ folder, readOnly, opener, onChoose, onRead }: { folder: string; readOnly: boolean; opener: RefObject<HTMLButtonElement | null>; onChoose: () => void; onRead: () => void }) {
  const { open, setOpen, close, root, button, menu, onKeyDown } = useMenu();
  const pick = (action: () => void, refocus: boolean) => () => {
    close(refocus);
    action();
  };
  return (
    <div className="files-folder" ref={root}>
      <button
        ref={(element) => {
          button.current = element;
          opener.current = element;
        }}
        type="button"
        className="files-folder-button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Project folder: ${folder}`}
        title={readOnly ? folder : `${folder} · change the folder, or read it again`}
        onClick={() => setOpen(!open)}
      >
        <Icon name="folder" />
        <span className="files-folder-name">{folder}</span>
        <Icon name="chevron-down" className="files-folder-chevron" />
      </button>
      {open && (
        <div className="menu-panel files-folder-menu" role="menu" aria-label="Project folder" ref={menu} onKeyDown={onKeyDown}>
          {!readOnly && (
            <button type="button" role="menuitem" tabIndex={-1} className="menu-item is-line" onClick={pick(onChoose, false)}>
              Change folder…
            </button>
          )}
          <button type="button" role="menuitem" tabIndex={-1} className="menu-item is-line" onClick={pick(onRead, true)}>
            Read the folder again
          </button>
        </div>
      )}
    </div>
  );
}

// A folder's folders and files, as rows, the open folders' within them.
function Rows(props: {
  folder: Folder;
  depth: number;
  board: Board;
  picked?: string;
  places: ReadonlyMap<string, FilePlace[]>;
  unsaved: ReadonlyMap<string, unknown>; // files with an edit not saved yet
  isOpen: (path: string) => boolean;
  toggle: (path: string) => void;
  budget: { left: number };
}) {
  const { folder, depth, board, picked, places, unsaved, isOpen, toggle, budget } = props;
  const indent = { paddingLeft: 10 + depth * 16 };
  const rows = [];
  for (const inner of folder.folders) {
    if (budget.left-- <= 0) break;
    const open = isOpen(inner.path);
    rows.push(
      <div key={`d:${inner.path}`} role="treeitem" aria-expanded={open}>
        <button className="files-row is-folder" style={indent} onClick={() => toggle(inner.path)}>
          <Icon name="chevron-down" className={open ? 'files-twist is-open' : 'files-twist'} />
          <Icon name="folder" className="files-folder" />
          <span className="files-name">{inner.name}</span>
          <span className="files-n">{inner.count.toLocaleString('en-US')}</span>
        </button>
        {open && (
          <div role="group">
            <Rows {...props} folder={inner} depth={depth + 1} />
          </div>
        )}
      </div>,
    );
  }
  for (const file of folder.files) {
    if (budget.left-- <= 0) break;
    const mark = file.status && STATUS_MARK[file.status];
    rows.push(
      <a
        key={`f:${file.path}`}
        role="treeitem"
        aria-selected={file.path === picked}
        className={`files-row${file.path === picked ? ' is-picked' : ''}`}
        style={{ paddingLeft: 10 + depth * 16 + 15 }}
        href={linkTo.files(board.id, file.path)}
      >
        <Icon name="note" className="files-file" />
        <span className="files-name">{nameOf(file.path)}</span>
        <span className="files-marks">
          {unsaved.has(file.path) && <span className="files-unsaved-dot" title="Edited, not saved yet" />}
          {mark && (
            <span className={`files-status is-${file.status}`} title={mark.words}>
              {mark.mark}
            </span>
          )}
          {places.has(file.path) && <span className="files-onboard" title="On the board" />}
        </span>
      </a>,
    );
  }
  if (depth === 0 && budget.left <= 0) rows.push(<p key="more" className="files-note">More files than fit here: find one by name.</p>);
  return <>{rows}</>;
}

// The switch that folds one of the view's panels away or brings it back:
// the file tree (`files`) or On the board (`side`). It is in its panel's
// first line while the panel shows, and on the line the panel leaves while
// it is folded; ⌘\ folds both. A panel shown: its side of the icon filled,
// in ink; folded: an empty outline.
function PanelToggle({ panel, shown, onToggle }: { panel: 'files' | 'side'; shown: boolean; onToggle: () => void }) {
  const what = panel === 'files' ? 'the files' : 'On the board';
  return (
    <button
      type="button"
      className={`icon-button files-panel${shown ? ' is-on' : ''}`}
      data-panel={panel}
      aria-pressed={shown}
      aria-keyshortcuts={FOLD_PANELS_KEYS}
      onClick={onToggle}
      title={`${shown ? 'Hide' : 'Show'} ${what} (${FOLD_PANELS} for both panels)`}
      aria-label={`${shown ? 'Hide' : 'Show'} ${what}`}
    >
      <Icon name={panel === 'files' ? 'panel-left' : 'panel-right'} />
    </button>
  );
}

// With no file picked: what changed lately, to start from. Its title line
// holds the panels' switches: On the board's at its right, and the files'
// at its left while their tree is folded.
function Lately({ board, files, listed, treeSwitch, sideSwitch }: { board: Board; files: ProjectFile[]; listed: boolean; treeSwitch?: ReactNode; sideSwitch: ReactNode }) {
  const lately = useMemo(
    () =>
      files
        .filter((f) => f.week)
        .sort((a, b) => Number(Boolean(b.status)) - Number(Boolean(a.status)) || Date.parse(b.last?.at ?? '0') - Date.parse(a.last?.at ?? '0'))
        .slice(0, 10),
    [files],
  );
  return (
    <div className="files-lately">
      <div className="files-lately-head">
        {treeSwitch}
        <h3>{listed ? 'Changed lately' : ' '}</h3>
        {sideSwitch}
      </div>
      {listed && !lately.length && <p className="files-note">Nothing changed this week. Pick a file at the left to read it here.</p>}
      <ul>
        {lately.map((file) => (
          <li key={file.path}>
            <a href={linkTo.files(board.id, file.path)}>
              <span className="files-name">{nameOf(file.path)}</span>
              <span className="files-dir">{file.path.slice(0, -nameOf(file.path).length) || './'}</span>
              <span className="files-when">{file.status ? STATUS_MARK[file.status].words : file.last ? `${file.last.by} · ${timeAgo(file.last.at)}` : ''}</span>
            </a>
          </li>
        ))}
      </ul>
      {listed && <p className="files-hint">Pick a file to read it, then open it on a Sketchbook page to work on it, alone or with an agent.</p>}
    </div>
  );
}

// The file picked: its text, what to do with it, and where it is on the board.
// The file picked: drawn, or as its text. A file the board can
// draw opens drawn, its text a switch away, or a double-click away at the line
// of what was double-clicked; any other opens as its text. The text is edited
// where it is shown (sourceEditor.tsx), with no mode to switch to: what is
// typed is a draft (drafts.ts), kept across files and views, until ⌘S saves
// it over the file, and only over the version it was typed on, so a person's
// edit never goes over what an agent saved since without their say. Only a
// file read whole is edited, on a board that isn't archived; its line breaks
// (\n or \r\n) are kept as the file had them.
//
// `changes` counts its changes on this computer: each is read again; under a
// draft, the band says it changed and asks whose to keep.
//
// Its lines are asked about where they are (ask.tsx): selected, in the text
// or drawn, a small button beside them opens the box that asks about them,
// as ⌘⇧↵ does (Ctrl Shift Enter elsewhere); not with a draft, which the agent
// wouldn't see. The head's chip says, and picks, who a request goes to, where
// a selection can ask (not on a picture); the session's (`pairing`, Files',
// FilesPairing) requests are listed beside the text while it has some, and
// the pins on its lines are marked on them (in a drawing, or text too long to
// colour, listed under it).
//
// The panels' switches: the files' first on the head while their tree is
// folded, and On the board's at the right of its heading, or last on the
// head while it is folded.
function Preview(props: {
  board: Board;
  name: string;
  file: string;
  line?: number;
  listed?: ProjectFile;
  places: FilePlace[];
  changes: number;
  draft?: Draft;
  pairing: Pairing;
  onDraft: (next: Draft | null) => void;
  onSaved: () => void;
  onShown?: (file: OpenFile | undefined) => void;
  treeSwitch?: ReactNode;
  sideSwitch: ReactNode;
  sideShown: boolean;
}) {
  const { board, name, file, line, listed, places, changes, draft, pairing, onDraft, onSaved, onShown, treeSwitch, sideSwitch, sideShown } = props;
  const cards = useCardKinds();
  const context = useBoardViews().boardContext()?.name.toLowerCase() ?? 'board';
  const readOnly = useReadOnly();
  const [text, setText] = useState<ProjectFileText | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refused, setRefused] = useState<string | null>(null); // a save that didn't go through, and why
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  // A file the board can draw opens drawn, its text a switch away;
  // a picture that isn't text (all but an SVG) has only its picture.
  const kind = previewOf(file);
  const textual = hasText(file);
  // Opened at a line (from a search inside the files), it shows its text, with the line in view.
  const [shown, setShown] = useState<'preview' | 'source'>(kind && !line ? 'preview' : 'source');
  const [jump, setJump] = useState<Jump | undefined>(undefined);
  const read = useCallback(
    () =>
      (textual ? api.projectFile(board.id, file) : Promise.resolve(null)).then(
        (now) => {
          setText((was) => (was && now && was.hash === now.hash && was.start === now.start ? was : now)); // the same text keeps its lines drawn
          setError(null);
          return now;
        },
        (failed: Error) => {
          setError(failed.message);
          return null;
        },
      ),
    [board.id, file, textual],
  );
  useEffect(() => {
    void read();
  }, [read]);
  const readFor = useRef(changes);
  useEffect(() => {
    if (readFor.current === changes) return;
    readFor.current = changes;
    void read();
  }, [changes, read]);
  // Its text read, the file is the one open: what the chat bar asks about.
  const named = text?.named;
  useEffect(() => {
    if (!named) return;
    onShown?.({ path: file, named });
    return () => onShown?.(undefined);
  }, [file, named, onShown]);
  // A line asked for: the text, not the drawing.
  useEffect(() => {
    if (line) setShown('source');
  }, [line]);
  const steps = useSteps();
  const now = Date.now();
  const inIt = steps.filter((step) => step.text.includes(nameOf(file)) && phaseOf(step, now));

  // Its text as the field holds it, \n between lines, and the breaks it is saved with.
  const onDisk = useMemo(() => (text ? text.text.replace(/\r\n/g, '\n') : ''), [text]);
  const breaks = text?.text.includes('\r\n') ? '\r\n' : '\n';
  const lineCount = useMemo(() => (text ? codeLines(text.text).length : 0), [text]);
  const editable = Boolean(text && text.start === 1 && text.total === undefined) && !readOnly;
  const value = draft?.text ?? onDisk;
  const stale = Boolean(draft && text && draft.base !== text.hash);
  const type = (next: string) => {
    if (!text) return;
    onDraft(next === onDisk && !stale ? null : { text: next, base: draft?.base ?? text.hash });
  };
  const save = async () => {
    if (!text || !draft || busy || !editable) return;
    setBusy(true);
    setRefused(null);
    try {
      const { file: written } = await api.writeProjectFile(board.id, name, file, breaks === '\n' ? draft.text : draft.text.replace(/\n/g, breaks), draft.base);
      setText(written);
      onDraft(null);
      setSaved(true);
      window.setTimeout(() => setSaved(false), 2500);
      onSaved();
    } catch (failed) {
      if ((failed as RequestError).status === 409) void read(); // its newer version: the band says so
      else setRefused(`Not saved: ${(failed as Error).message}`);
    } finally {
      setBusy(false);
    }
  };
  const discard = async () => {
    if (!draft) return;
    if (!(await askToConfirm({ title: `Discard your changes to ${nameOf(file)}?`, detail: "They aren't saved to the file.", confirmLabel: 'Discard', cancelLabel: 'Keep them', danger: true }))) return;
    onDraft(null);
    setRefused(null);
  };
  // The file changed under a draft: go on with the draft (saving then puts it
  // over theirs), or take theirs, first copying the draft to type in again.
  const keepMine = () => {
    if (text && draft) onDraft({ ...draft, base: text.hash });
  };
  const takeTheirs = async (copy: boolean) => {
    if (copy && draft) await navigator.clipboard?.writeText(draft.text).catch(() => undefined);
    onDraft(null);
  };
  // A double-click on the drawing: its text, at the line of what was double-clicked.
  const toSource = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (!textual) return;
    const at = (event.target as Element).closest('[data-source-line]');
    const target = Number(at?.getAttribute('data-source-line')) || 1;
    setShown('source');
    setJump((was) => ({ line: target, n: (was?.n ?? 0) + 1 }));
  };

  // Asking about its lines (ask.tsx, canvas/pairing/linesAsk.tsx): about the
  // file's code block on the Files canvas, once there is one, which the first
  // request makes; the lines as shown are what its pins are found on, marked
  // on them in its coloured text, listed under a drawing or plain text.
  const drawn = Boolean(kind) && shown === 'preview';
  const plain = useMemo(() => isPlain(value), [value]);
  const pane = useRef<HTMLDivElement>(null);
  const filesPage = filesPageOf(board);
  const fileBlock = named ? fileBlockOf(board, named) : undefined;
  const make = useCallback(() => api.projectFileBlock(board.id, name, file).then(({ block }) => block as CodeBlock), [board.id, name, file]);
  // A request of the session's on another file: that file, its thread open by its lines there (canvas/focus.ts).
  const elsewhere = (pin: Pin) => {
    const on = filesPage?.canvas.blocks.find((b) => b.id === pin.blockId);
    if (on?.type !== 'code') return;
    openPin(pin.id);
    go.files(board.id, on.path);
  };
  const asking = useLinesAsk({
    pairing,
    block: fileBlock,
    pageId: filesPage?.id ?? null,
    path: named ?? file,
    name,
    text: value,
    unsaved: Boolean(draft),
    make,
    stage: pane,
    drawsLines: !drawn && !plain,
    where: (span) => (drawn ? drawnLinesAt(pane.current, span) : sourceLinesAt(pane.current, span)),
    reveal: (at) => revealLine(pane.current, at),
    room: drawn ? undefined : (span) => roomByLines(pane.current, span),
    elsewhere,
  });
  const textAsks = asking.asks && textual && Boolean(text);
  // Where a selection can ask: the text, or a drawing that says which lines it was drawn from (not a picture).
  const asks = textAsks && !(drawn && kind === 'image');
  // The lines selected, which the button beside them asks about: while the box
  // is closed, or open about others, to move it there with what was typed.
  const [picked, setPicked] = useState<{ span: LineSpan; at: () => Box | null } | null>(null);
  const pickSource = useCallback((span: LineSpan | null) => setPicked(span && { span, at: () => sourceButtonAt(pane.current, span) }), []);
  useDrawnPick(pane, drawn && asks, value, setPicked);
  useEffect(() => setPicked(null), [drawn]);
  const offered = asks && picked && !(asking.asking && sameLines(asking.asking, picked.span)) ? picked : null;
  const askPicked = () => {
    if (!offered || draft) return;
    asking.ask(offered.span);
    setPicked(null);
  };
  // ⌘⇧↵ in the text, or in the drawing, asks about what is selected there, as the button does.
  const askKey = useRef(askPicked);
  askKey.current = askPicked;
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (!isAskLines(e) || !pane.current?.contains(e.target as Node)) return;
      e.preventDefault();
      askKey.current();
    };
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, []);

  const parts = file.split('/');
  return (
    <>
      <div className="files-preview">
        <div className="files-head">
          {treeSwitch}
          <span className="files-crumbs" title={file}>
            {parts.slice(0, -1).map((part, i) => (
              <span key={i}>{part} / </span>
            ))}
            <b>{parts[parts.length - 1]}</b>
          </span>
          {draft ? (
            <span className="files-actions">
              <span className="files-unsaved" title="Not saved to the file yet: ⌘S saves it">
                Edited
              </span>
              <button className="btn btn-small btn-quiet" onClick={() => void discard()} disabled={busy}>
                Discard
              </button>
              <button className="btn btn-small btn-primary" onClick={() => void save()} disabled={busy || !editable} title="Save it over the file (⌘S)">
                {busy ? 'Saving…' : 'Save'}
              </button>
            </span>
          ) : (
            saved && <span className="files-saved">Saved</span>
          )}
          {textual && kind && (
            <div className="pair-modes files-modes" role="group" aria-label="Show">
              <button type="button" className={`pair-mode${shown === 'preview' ? ' is-on' : ''}`} aria-pressed={shown === 'preview'} onClick={() => setShown('preview')} title={`${PREVIEW_TITLES[kind]}. Double-click it to edit its source there.`}>
                Preview
              </button>
              <button type="button" className={`pair-mode${shown === 'source' ? ' is-on' : ''}`} aria-pressed={shown === 'source'} onClick={() => setShown('source')} title={editable ? 'Its text, to read and edit in place' : 'Its text, line by line'}>
                Source
              </button>
            </div>
          )}
          {asks && (
            <AskChip
              pairing={pairing}
              pairHint={`${drawn ? 'Select some of it to ask the agent to change those lines of the file' : 'Select lines to ask the agent to change them'}, or to leave a note on them: the button beside them, or ${ASK_LINES}, opens the box.`}
            />
          )}
          {!sideShown && sideSwitch}
        </div>
        {stale && (
          <div className="files-band is-conflict" role="alert">
            <span>{nameOf(file)} changed on this computer since you started editing it.</span>
            <button className="btn btn-small" onClick={keepMine} title="Go on with yours: saving puts it over theirs">
              Keep mine
            </button>
            <button className="btn btn-small" onClick={() => void takeTheirs(true)}>
              Copy mine, then take theirs
            </button>
            <button className="btn btn-small" onClick={() => void takeTheirs(false)}>
              Take theirs
            </button>
          </div>
        )}
        {refused && !stale && (
          <div className="files-band is-conflict" role="alert">
            <span>{refused}</span>
            <button className="btn btn-small" onClick={() => setRefused(null)}>
              OK
            </button>
          </div>
        )}
        {pairing.note && (
          <div className="files-band" role="status">
            <span>{pairing.note}</span>
            <button className="btn btn-small" onClick={pairing.dismissNote}>
              OK
            </button>
          </div>
        )}
        <div className="files-main">
          <div className="files-stage">
            <div
              ref={pane}
              className={`files-code${drawn ? ` is-preview is-${kind}` : ' is-source'}`}
              tabIndex={drawn ? 0 : undefined}
              data-pane={drawn || undefined}
              aria-label={drawn ? `${file}, drawn${textual ? '. Double-click to edit its source.' : ''}` : undefined}
              onDoubleClick={drawn ? toSource : undefined}
            >
              {error ? (
                <p className="files-note is-error">{error}</p>
              ) : kind === 'image' && shown === 'preview' ? (
                <PictureFile board={board} file={file} stamp={`${listed?.size ?? ''}-${text?.hash.slice(0, 8) ?? ''}`} />
              ) : !text ? (
                <p className="files-note">Reading {nameOf(file)}…</p>
              ) : kind && kind !== 'image' && shown === 'preview' ? (
                <FilePreviewBody board={board} file={file} kind={kind} text={value} />
              ) : (
                <SourceEditor
                  path={file}
                  value={value}
                  readOnly={!editable}
                  label={editable ? `${file}: edit it here; ⌘S saves it` : `The text of ${file}`}
                  hit={line}
                  jump={jump}
                  marks={asking.marks}
                  onChange={type}
                  onSave={() => void save()}
                  onPick={asks ? pickSource : undefined}
                />
              )}
            </div>
            {asking.strip}
          </div>
          {asking.list}
        </div>
        {offered && <AskLinesButton from={pane} at={offered.at} who={pairing.who} unsaved={Boolean(draft)} onAsk={askPicked} />}
        {asking.popover}
      </div>

      <aside className="files-side" aria-label={`${nameOf(file)} on the board`}>
        <div className="files-side-head">
          <h4>On the board</h4>
          {sideShown && sideSwitch}
        </div>
        {places.length ? (
          places.map((place) => (
            <CardAnchor key={place.blockId} className="files-place" href={placeLink(cards, board, place, file)}>
              <Icon name={place.kind === 'code' ? 'code' : 'details'} />
              <span>
                {place.title}
                <small>{placeWhere(place, context)}</small>
              </span>
            </CardAnchor>
          ))
        ) : (
          <p className="files-note">Not on the board yet.</p>
        )}
        {inIt.length > 0 && (
          <>
            <h4>Now</h4>
            {inIt.map((step) => (
              <p key={step.agent} className="files-now">
                <span className="files-agent">{step.agent[0]}</span>
                <span>
                  {step.agent} · {stepWords(step)}
                </span>
                <Stitch state={busyOfPhase(phaseOf(step, now) ?? 'dim')} />
              </p>
            ))}
          </>
        )}
        <h4>Lately</h4>
        {listed?.status && <p className="files-note">{STATUS_MARK[listed.status].words}.</p>}
        {listed?.last ? (
          <p className="files-note">
            <b>{listed.last.subject}</b>
            <br />
            {listed.last.by} · {timeAgo(listed.last.at)} · {listed.last.commit}
          </p>
        ) : (
          !listed?.status && <p className="files-note">No recent commit changed it.</p>
        )}
        {text?.total || lineCount ? <p className="files-note">{plural(text?.total ?? lineCount, 'line')}</p> : null}
      </aside>
    </>
  );
}

const sameLines = (a: LineSpan, b: LineSpan) => a.line === b.line && (a.last ?? a.line) === (b.last ?? b.line);

// What Preview draws a file as, by its kind.
const PREVIEW_TITLES = {
  markdown: 'As it reads, as a note does',
  mermaid: 'The diagram, as a diagram block draws it',
  table: 'As a table',
  image: 'The picture',
};

// Where a block that shows the file is, as a link to it: the Files canvas's is this file, whose lines are asked about here.
// A card's canvas is where the kind of card registered for it says (none, no link).
function placeLink(cards: CardKinds, board: Board, place: FilePlace, file: string): string | undefined {
  const on = place.on;
  if ('files' in on) return linkTo.files(board.id, file);
  if ('pageId' in on) return linkTo.page(board.id, on.pageId);
  if ('taskId' in on) return cards.byId('task', board.id, on.taskId)?.href;
  if ('decisionId' in on) return cards.byId('decision', board.id, on.decisionId)?.href;
  return linkTo.context(board.id);
}
// `context` is what the board's own canvas is called, in running words.
function placeWhere(place: FilePlace, context: string): string {
  const on = place.on;
  const what = place.kind === 'code' ? 'Code block' : 'Diff';
  if ('files' in on) return 'What was asked about its lines, here';
  if ('pageId' in on) return `${what} on “${on.title}”`;
  if ('taskId' in on) return `${what} on T${on.number} ${on.title}`;
  if ('decisionId' in on) return `${what} on #${on.number} ${on.title}`;
  return `${what} on the ${context}`;
}
