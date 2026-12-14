// Several agents in one terminal, one showing at a time, a strip at the
// bottom listing them all, and a key to switch (`tricot claude codex`).
//
// Each agent runs in a pseudo-terminal of its own (pty.ts) the size of the
// terminal less the strip's row, and everything it draws goes into a screen
// Tricot keeps for it (screen.ts), whether it shows or not. The real terminal
// is painted from the screen of the agent showing: on a switch, the rows that
// differ; then as it draws. Hidden agents keep running, and their screens
// stay current, so a switch shows exactly where each one is, colours and all.
//
// The real terminal is set for the agent showing (modes.ts): its keys reach
// that agent alone (keys.ts sorts out the switch key), and a resize reaches
// them all. The mouse is reported in every tab, so a click on the strip
// always switches (T30); what the agent showing asked of the mouse reaches
// it, in its own encoding, and the wheel it didn't ask for scrolls: the
// agent's history in the scroll view (as the switch key then [ opens it,
// left again once the wheel brings it back to the bottom), ↑ ↓ for an agent
// drawing its own screen (as a terminal's alternate scroll sends), and the
// chat in the Tricot tab. A bell or a notification from any agent reaches
// the person; a hidden one that rings "wants you" in the strip (strip.ts),
// which also shows each agent's step from the board (live.ts).
//
// Where no agent asked for the mouse (the Tricot tab, an agent that didn't,
// the scroll view), a drag above the strip selects text, as it does in the
// agents that do their own selecting: the host highlights it as the drag
// goes (reverse video, drawn into the rows it paints), and copies it when the
// button is let go (HostOptions.copy), saying in the strip where it went. A
// double click picks a word, a triple click a line. The selection is of lines
// of the agent's buffer, so it stays on its text as the screen scrolls, and a
// drag held on the top or bottom row of an agent's screen scrolls it as it
// goes. It lasts until the next press, a key, a switch of tab, a resize, or
// (in the Tricot tab) a change in the text under it. What a selection is, and
// what it copies, is selection.ts's; what the Tricot tab means to be copied
// of its rows (leaving out the gutter and padding) is its frame's `copy`.
//
// The keyboard protocols an agent asks for (keyboard.ts) follow it too, so
// Shift+Enter reaches it as itself. The real terminal is asked once,
// at the start, whether it speaks the kitty keyboard protocol. If it does,
// Tricot pushes an entry of its own on the terminal's stack, sets it to the
// flags of the agent showing as it switches, and pops it as it leaves; each
// agent that asks is answered with its own flags. If it doesn't, nothing of
// it is written and the agents' question goes unanswered, as before.
//
// With `tricot` set (the CLI always sets it), the first tab is Tricot's
// own (tricotTab.ts), drawn by Tricot rather than an agent: the board, the
// agents, the requests for permission to answer, the board's activity. It
// shows first; the switch key then 0 comes back to it, and the switch key
// alone goes round every tab, it included. Keys typed there are its own.
// The TRICOT wordmark is at its top, knitted up once as it opens (wordmark.ts):
// the host draws each stitch through its own scheduling, and none is left
// scheduled once the wordmark is whole.
// When a request comes in while an agent shows, the strip's right side says
// for a moment how to answer it. Agents added from the tab start in a tab of
// their own; one stopped from it is hung up, as a closing window would, and
// leaves at once (T19): gone from the strip and the tab's list, those after
// it move up a number, so the digits still pick what shows, and its place
// among the nine is free. One that ends on its own stays, saying so, until its
// owner starts again, which takes its place, or the place is needed (launchOwners).
//
// An agent of a kind Tricot can wake (its registry entry's `wakes`, given
// here as HostedAgent.wakes) ends its turn when it has nothing to do, and the
// host types a line in its prompt when something on the board needs it, at
// its prompt and with the person not typing in its tab (wake.ts). The
// strip says it is asleep meanwhile.
//
// When every agent has ended (and there is no Tricot tab to stay on), or the
// person quits (every agent is closed, as a terminal window closing would),
// the terminal is put back as it was and `done` gives each agent's exit code.
import type { WakeTraits } from '../../core/agents/agent';
import { samePerson } from '../../core/format';
import { DEFAULT_AT_ONCE } from '../../core/agentRules';
import { launchedAs, launchRoom, type HeldLaunch, type Launch } from '../../core/launches';
import type { RoleName } from '../../core/roles';
import type { ThreadStatus } from '../../core/types';
import type { CloseList, WakeReply } from '../../core/wakeWire';
import type { Answers } from './answers';
import { InputRouter, ARM_MS, type HostAction, type SwitchKey } from './keys';
import type { LiveFeed } from './live';
import { modeChanges, PLAIN_MODES, terminalModes } from './modes';
import { NO_MOUSE } from './mouse';
import { spawnPty, type Pty, type PtyHelper } from './pty';
import { AgentScreen, type InputModes, type LineMarker, type TerminalColours } from './screen';
import type { Colours } from './homeView';
import { extend, markRow, onRow, paneAt, samePoint, tabRows, textOf, textUnder, unitAt, type Grain, type Range, type Rows, type Span } from './selection';
import { agentWords, isLight, renderStrip, type AgentNow, type StripEntry, type StripLayout } from './strip';
import { linkAt, type TabFrame } from './tabView';
import { osc52, type CopyOutcome } from '../../platform/clipboard';
import type { ThreadsAccess } from './threadsTab';
import { TricotTab, waitingFrom, type AddChoice } from './tricotTab';
import { Wakes, type WakeLink, type WakesOptions } from './wake';

export interface HostedAgent {
  name: string; // its name on the board, and in the strip
  command: string;
  args: string[];
  env: NodeJS.ProcessEnv;
  cwd: string;
  id?: string; // which of the agents Tricot starts (claude, codex, opencode, gemini, pi, omp)
  runsOn?: string; // the model and thinking level it was started on, in a few words ("Opus high"); none for its own settings
  // How Tricot wakes it, when it was started to be woken (its MCP address
  // says so, core/sessions.ts wakeUrl) rather than to listen.
  wakes?: WakeTraits;
  // Takes away what was made for this session alone (a folder, for some):
  // called when the agent ends, or the host does. Safe to call twice.
  cleanup?: () => void;
  // A thread's owner carrying on its earlier session (core/agents/agent.ts resumes), as the strip says when it starts.
  resumed?: true;
}

// The real terminal: process.stdin and stdout in raw mode (run.ts), or a
// stand-in in tests.
export interface HostTerminal {
  input: NodeJS.EventEmitter; // 'data' with what is typed
  write(text: string): void;
  size(): { cols: number; rows: number };
  onResize(listener: () => void): () => void;
  raw?(on: boolean): void;
}

// The Tricot tab's part: where the board is, answering, and starting more agents.
export interface TricotSetup {
  url: string; // Tricot's address
  title?: string; // the board's
  answers?: Answers;
  threads?: ThreadsAccess; // reading the board's threads, and writing in them, as the person
  wordmark?: 'knit' | 'whole'; // at the tab's top: knitted as it first shows, or whole at once (TRICOT_NO_ANIMATION=1)
  colours?: Colours; // how much colour the terminal draws (COLORTERM, NO_COLOR), for the chat's yarn: the 256 when not said
  open(page?: string): void; // the board, in the browser, or a page on it (an address after #, core/pages.ts)
  openLink?(url: string): void; // a web address clicked in the Tricot tab, in the browser
  // The agents Tricot can start, but those running (by id); and one made
  // ready to start, as the others were, or why it can't be: soon, as it
  // reads what the agent starts on from the board first.
  choices?(running: string[]): AddChoice[];
  make?(id: string): HostedAgent | { problem: string } | Promise<HostedAgent | { problem: string }>;
  // The owner of a thread the board's coordinator sent work to, made ready to
  // start in a tab of its own, as the board asks (core/roles.ts), or why it
  // can't be; and how many such owners of each agent kind run at once here, at most, as its coordinator's rule says.
  launch?(launch: Launch): HostedAgent | { problem: string } | Promise<HostedAgent | { problem: string }>;
  orchestrators?(kind: string): number;
}

export interface HostOptions {
  agents: HostedAgent[];
  terminal: HostTerminal;
  key: SwitchKey;
  live?: LiveFeed;
  tricot?: TricotSetup;
  // Tells the board which agents this terminal holds to wake, and hears what
  // is due for each (wake.ts). None: nothing is woken, and those started to
  // be woken listen instead, as the board never hears they are held.
  wakes?: WakeLink;
  wakeTiming?: Pick<WakesOptions, 'quietTurnMs' | 'confirmMs' | 'reportMs' | 'retryMs'>; // shorter, in tests
  // Which terminal this is, as the MCP addresses of the agents it wakes name
  // it (core/sessions.ts wakeUrl): their sessions sleep only while it holds them.
  wakeHolder?: string;
  helper?: PtyHelper;
  // The real terminal's colours, for agents that ask, and whether it speaks
  // the kitty keyboard protocol; both asked of it unless the colours are given.
  colours?: TerminalColours;
  kitty?: boolean;
  now?: () => number;
  closeMs?: number; // how long closing agents get before they are let go
  // Copies what a drag selected (src/platform/clipboard.ts); `toTerminal`
  // writes to the real terminal, for OSC 52. None: OSC 52 alone.
  copy?: (text: string, toTerminal: (bytes: string) => void) => Promise<CopyOutcome>;
}

export interface HostOutcome {
  // Each agent's exit code, as named, then those added; none for one still
  // running when the person quit, or stopped from the Tricot tab, which was
  // closed rather than ended on its own.
  exits: (number | undefined)[];
  agents?: { name: string; id?: string }[]; // the same order: those named, then those added
  quit: boolean;
}

export interface HostView {
  visible: number; // the agent showing, from 0; TRICOT_TAB for the Tricot tab
  scrolling: boolean;
  strip: string;
  tab?: string[]; // the Tricot tab, as text, as last drawn
  agents: { name: string; state: AgentNow['state']; exitCode?: number; pid: number; screen: AgentScreen; modes: InputModes }[]; // those in the strip, in its order
  stopped: { name: string; pid: number }[]; // those stopped from the Tricot tab, gone from the strip, closing or closed
}

export interface Host {
  done: Promise<HostOutcome>;
  started: Promise<void>; // the agents are running
  quit(): void;
  redraw(): void; // all of it again (after the terminal was stopped and continued)
  restoreNow(): void; // the terminal as it was, at once: the process is ending
  suspend(): void; // the terminal as it was, for the process to stop (SIGTSTP); redraw() sets it again when it continues
  view(): HostView;
  // The board has heard it holds none of its agents to wake any more (wake.ts),
  // or couldn't be told: for the process to wait on before it ends.
  letGo(): Promise<void>;
}

interface Agent extends AgentNow {
  index: number;
  thread?: string; // the thread it owns, as an orchestrator Tricot started for it
  rangAt?: number; // when it last rang its bell or sent a notification
  endedAt?: number; // when it ended, for the tab that ended longest ago to go first when room is needed
  lastDrawn?: number; // when it last changed its screen above its prompt (screen.ts write), as lastOutput is when it last wrote anything
  drawingSince?: number; // when its latest run of that, without a break of DRAWING_GAP_MS, began
  id?: string;
  runsOn?: string;
  screen: AgentScreen;
  pty?: Pty;
  cleanup?: () => void; // what was made for it alone, taken away when it ends
}

// What a drag, a double click or a triple click picked (selection.ts), in the tab it was made in.
interface Selecting {
  tab: number; // the tab it was made in
  pane: number; // the pane of the Tricot tab the press was in (CopySpan.pane)
  alt: boolean; // an agent drawing its own screen then: its lines are that screen's, not the history's
  grain: Grain; // what the press picked: a cell, a word or a line
  anchor: Range; // that
  range?: Range; // what is picked now: none for a click, or a drag back to where it began
  down: boolean; // the button is still held
  pointer: { column: number; row: number }; // where it is, from 1
  under?: string; // the text under the range when it was picked: in the Tricot tab, the highlight goes when it changes
  marker?: LineMarker; // on the line pressed on, in an agent's history: where that line is as a full history trims its oldest lines
  at: number; // the line the marker was on when the lines held here were last moved to match it
}

export const TRICOT_TAB = -1;
export const MAX_AGENTS = 9; // as many as the switch key's digits pick
const RELAUNCH_MS = 2 * 60_000; // a thread's owner that ended is started again after this, at the soonest
// What sets an owner's done thread back to work, and so starts it again (store/threads.ts): a person's word there, a
// follow-up a coordinator sends on to it, or a coordinator's own steer to an owner that isn't running, as one this
// terminal closed isn't (never a pairing session's: core/roles.ts steerReopens); and on a pairing's page a person's
// request. The strip says it plainly.
const REOPENS = 'a word there starts it again';
// How this terminal closes an owner the board names in each close list of its reply (core/wakeWire.ts), and what it
// says: whether it closes one while its tab shows, and whether it starts it again at once (`again`) rather than
// RELAUNCH_MS later. Its reports name these lists (WakeReport.hears), so the board knows which of its reasons this
// terminal acts on: a list the wire gains is heard here once it has its entry.
const CLOSING: Record<CloseList, { said: string; onShow: boolean; again?: true }> = {
  closes: { said: 'closed: its thread was deleted.', onShow: true },
  quiet: { said: `closed: its thread is done, and ${REOPENS}.`, onShow: false },
  restarts: { said: 'closed to start again: its coordinator restarted it on its thread.', onShow: true, again: true },
};
const COLOUR_WAIT_MS = 500;
const FLASH_MS = 2_500;
const ANSWER_HINT_MS = 5_000;
const SYNC_WAIT_MS = 150; // the most a frame asked to be shown whole is waited for
const FRAME_MS = 8;
const DRAWING_GAP_MS = 750; // a pause this long ends a run of drawing above its prompt (wake.ts: a turn it began on its own)
const WHEEL_LINES = 3; // what a turn of the wheel scrolls the scroll view and the chat by; an agent drawing its own screen gets one ↑ or ↓
const AUTOSCROLL_MS = 50; // a drag held on an agent's top or bottom row scrolls it a row this often
// The Tricot tab reads pastes whole (a reason for a denial), and nothing else.
const TAB_MODES: InputModes = { ...PLAIN_MODES, bracketedPaste: true };

export function startHost(options: HostOptions): Host {
  const t = options.terminal;
  const now = options.now ?? Date.now;
  const key = options.key;
  const closeMs = options.closeMs ?? 2_000;
  const setup = options.tricot;
  let size = t.size();
  const appRows = () => Math.max(1, size.rows - 1);
  const agents: Agent[] = []; // those in the strip, in its order: each one's index is its place
  const all: Agent[] = []; // every agent started, those stopped from the Tricot tab too: as named, then as added
  let visible = setup ? TRICOT_TAB : 0;
  let from = visible; // the tab showing before the first press of the switch key: where its second key acts
  let scroll: { top: number } | undefined;
  let flash: { text: string; until: number; answer?: boolean } | undefined;
  let painted: string[] = [];
  let tabShown: string[] = [];
  let tabLinks: TabFrame['links']; // where the links are in the Tricot tab as shown
  let tabCopy: TabFrame['copy']; // what a selection copies of its rows, as shown
  let selecting: Selecting | undefined;
  let autoTimer: NodeJS.Timeout | undefined; // scrolling a screen as a drag is held at its edge
  let tabDrawn: TabFrame | undefined; // the Tricot tab as last drawn, painted again for a tick that changes nothing in it
  let stripShown = '';
  let cursorShown = '';
  let clearFirst = true;
  let outer: InputModes | undefined;
  let layout: StripLayout | undefined;
  let light = false;
  const colourDrawn: Colours = setup?.colours ?? '256'; // how much colour the terminal draws, for the chat's yarn
  let colours: TerminalColours = {};
  let kitty = false; // the real terminal speaks the kitty keyboard protocol
  let progressShown = false;
  let timer: NodeJS.Timeout | undefined;
  let timerDue = 0; // when it fires, by `now`
  let syncSince = 0;
  let begun = false;
  let suspended = false; // the terminal put back as it was, for the process to stop
  let quitting = false;
  let finished = false;
  const cleanups: (() => void)[] = [];
  let resolveDone!: (outcome: HostOutcome) => void;
  const done = new Promise<HostOutcome>((resolve) => (resolveDone = resolve));
  let pending = ''; // typed while the terminal's colours were asked for
  const seenRequests = new Set<string>();
  const adding = new Set<string>(); // agents being made to add, from the Tricot tab, by id
  const launching = new Map<string, string>(); // owners of threads being made to start: thread id -> agent kind
  const ownerStatus = new Map<string, ThreadStatus>(); // where each orchestrator's thread stands, as the board last said, by name lower-cased
  const launched = new Map<string, number>(); // when each thread's owner was last started here, by thread id
  const taking = new Map<string, Agent>(); // owners being made to start in the tab of their own session that ended: thread id -> that tab
  const roomFor = new Map<string, Agent>(); // owners being made to start that need a place: thread id -> the tab each would give up, once it is made
  const roles = new Map<string, RoleName>(); // the role each thread's owner is started as, an orchestrator or a pairing session of its own (core/roles.ts), by thread id
  const wakes = new Wakes({
    ...options.wakeTiming,
    ...(options.wakes && { link: options.wakes }),
    ...(options.wakeHolder && { holder: options.wakeHolder }),
    live: () => options.live?.now(),
    now,
    changed: () => schedule(),
    launches: (list) => launchOwners(list),
    owners: (reply) => tendOwners(reply),
    hears: Object.keys(CLOSING) as CloseList[],
  });

  const router = new InputRouter({
    key: key.byte,
    tricotTab: Boolean(setup),
    stripRow: () => size.rows,
    scrolling: () => scroll !== undefined,
    mouse: () => {
      const agent = visible === TRICOT_TAB ? undefined : agents[visible];
      if (!agent || agent.state === 'ended') return NO_MOUSE;
      const modes = agent.screen.inputModes;
      return { tracking: modes.mouse, encoding: modes.mouseEncoding };
    },
    emit: (action) => act(action),
    now,
  });

  const tab =
    setup &&
    new TricotTab(
      {
        agents: () => agents.map((agent) => ({ ...agent, number: agent.index + 1 })),
        live: () => options.live?.now(),
        now,
        changed: () => schedule(),
        open: (page) => setup.open(page),
        openLink: (url) => setup.openLink?.(url),
        quit: () => quit(),
        choices: () => setup.choices?.([...agents.filter((a) => a.state !== 'ended' && a.id).map((a) => a.id!), ...adding]) ?? [],
        add: (id) => addAgent(id),
        stop: (number) => stopAgent(number - 1),
      },
      { url: setup.url, title: setup.title, answers: setup.answers, threads: setup.threads, wordmark: setup.wordmark },
    );

  // ---- painting --------------------------------------------------------------------

  // A frame is due in `ms`, unless one is due sooner already: a key never
  // waits for the wordmark's next stitch. The Tricot tab is drawn again for
  // it, unless `keep` (the tick, when the time changes nothing in the tab).
  const schedule = (ms = FRAME_MS, keep = false) => {
    if (!keep) tabDrawn = undefined;
    if (!begun || finished || suspended || (timer && timerDue <= now() + ms)) return;
    clearTimeout(timer);
    timerDue = now() + ms;
    timer = setTimeout(frame, ms);
  };

  function hint(): string {
    const k = key.label;
    const first = setup ? 0 : 1;
    const range = agents.length + (setup ? 1 : 0) > 1 ? `${first}–${agents.length}` : `${first}`;
    // How to answer, only while something waits and the Tricot tab isn't showing.
    const answered = flash?.answer && (visible === TRICOT_TAB || (!waitingFrom(agents.map((a) => a.name), options.live?.now()).length && !options.live?.now()?.admissions?.length && !options.live?.now()?.sealedAdmissions?.length));
    if (flash && flash.until > now() && !answered) return flash.text;
    if (scroll) return `Scrolling ${agents[visible].name}: ↑↓ PgUp PgDn · q back`;
    if (quitting) return 'Closing the agents…';
    if (agents.length === 1 && !setup) return router.armed ? 'then q quit · [ scroll' : `${k} q quit · ${k} [ scroll`;
    if (router.armed) return `then ${range} pick · q quit · [ scroll · ${k} next`;
    // At rest, only the key that matters: pressing it goes on and says the rest, the tabs are clickable, and the chat has /.
    return `${k} next`;
  }

  function strip(): StripLayout {
    const live = options.live?.now();
    const at = now();
    const entries: StripEntry[] = agents.map((agent) => ({ name: agent.name, ended: agent.state === 'ended', number: String(agent.index + 1), ...(agent.runsOn && agent.state !== 'ended' && { runsOn: agent.runsOn }), ...agentWords({ ...agent, wake: wakes.view(agent.name) }, live, at) }));
    if (setup) entries.unshift({ name: 'Tricot', ended: false, number: '', words: '', tone: 'normal' });
    return renderStrip(entries, setup ? visible + 1 : visible, size.cols, hint(), light, colourDrawn);
  }

  function frame(): void {
    clearTimeout(timer);
    timer = undefined;
    if (!begun || finished || suspended) return;
    const agent = visible === TRICOT_TAB ? undefined : agents[visible];
    if (agent && !scroll && agent.screen.synchronizing) {
      syncSince ||= now();
      if (now() - syncSince < SYNC_WAIT_MS) return schedule(16);
    }
    syncSince = 0;
    let out = '';
    if (clearFirst) {
      out += '\x1b[0m\x1b[H\x1b[2J';
      clearFirst = false;
      painted = [];
      stripShown = '';
    }
    const drawn = agent ? undefined : (tabDrawn ??= tab!.render(size.cols, appRows(), light, colourDrawn));
    if (drawn) {
      tabShown = drawn.plain;
      tabLinks = drawn.links;
      tabCopy = drawn.copy;
      // The wordmark knitting: its next stitch, through this same scheduling.
      const next = tab!.nextFrame();
      if (next !== undefined) schedule(next);
    }
    // A selection goes with the text it was over: another screen than it was made on, or in the Tricot tab other words;
    // in a history that trims, the lines it holds move with their text, and it goes with its first line.
    if (selecting && !follow(selecting)) forget();
    if (selecting && (selecting.alt !== (agent?.screen.altScreen ?? false) || (!agent && selecting.range && selecting.under !== textUnder(selectionRows(selecting)!, selecting.range)))) forget();
    const picked = selecting?.range;
    const pickedRows = picked && selectionRows(selecting!);
    const top = agent ? (scroll ? scroll.top : agent.screen.top) : 0;
    // The columns of line `line` that the selection takes in, to draw highlighted.
    const marks = (line: number): Span[] => {
      const rows = picked && line >= picked.from.line && line <= picked.to.line ? pickedRows : undefined;
      const read = rows?.(line);
      return read ? onRow(read, picked!, line) : [];
    };
    for (let y = 0; y < appRows(); y++) {
      const row = drawn
        ? markRow(drawn.rows[y] ?? '\x1b[0m\x1b[K', marks(y))
        : scroll
          ? agent!.screen.historyRow(scroll.top + y, marks(top + y)[0])
          : agent!.screen.row(y, marks(top + y)[0]);
      if (painted[y] !== row) {
        out += `\x1b[${y + 1};1H${row}`;
        painted[y] = row;
      }
    }
    painted.length = appRows();
    layout = strip();
    if (layout.line !== stripShown) {
      out += `\x1b[${size.rows};1H${layout.line}`;
      stripShown = layout.line;
    }
    const wanted = terminalModes(!agent ? TAB_MODES : scroll ? PLAIN_MODES : agent.screen.inputModes);
    const modes = modeChanges(outer, wanted, kitty);
    outer = wanted;
    let cursor: string;
    if (agent) {
      const c = agent.screen.cursor;
      cursor = `\x1b[${c.y + 1};${c.x + 1}H${c.visible && !scroll ? '\x1b[?25h' : ''}`;
    } else {
      // A reason being typed shows the cursor where it goes; otherwise none.
      const c = drawn!.cursor;
      cursor = c ? `\x1b[${c.y + 1};${c.x + 1}H\x1b[?25h` : `\x1b[${appRows()};1H`;
    }
    if (!out && !modes && cursor === cursorShown) return;
    cursorShown = cursor;
    t.write(`\x1b[?2026h\x1b[?25l\x1b[?7l${out}\x1b[?7h${modes}${cursor}\x1b[?2026l`);
  }

  // ---- switching -------------------------------------------------------------------

  // The tabs in the strip's order: the Tricot tab first, when there is one.
  const tabs = (): number[] => [...(setup ? [TRICOT_TAB] : []), ...agents.map((a) => a.index)];

  const nextRunning = (after: number): number => {
    const order = tabs();
    const at = Math.max(0, order.indexOf(after));
    for (let k = 1; k <= order.length; k++) {
      const j = order[(at + k) % order.length];
      if (j === TRICOT_TAB || agents[j].state !== 'ended') return j;
    }
    return after;
  };

  function switchTo(j: number): void {
    if (j === visible || (j !== TRICOT_TAB && !agents[j]) || (j === TRICOT_TAB && !setup)) {
      scroll = undefined;
      schedule();
      return;
    }
    const was = visible === TRICOT_TAB ? undefined : agents[visible];
    if (!was) tab?.endKnitting();
    if (!was) tab?.left(); // its chat out of sight, for when the person was last there
    else if (j === TRICOT_TAB) tab?.back();
    // Focus goes with the switch, for agents that asked to hear of it.
    if (was && was.state !== 'ended' && was.screen.inputModes.focus) was.pty?.write('\x1b[O');
    if (progressShown) {
      t.write('\x1b]9;4;0\x1b\\');
      progressShown = false;
    }
    clearSelection();
    visible = j;
    scroll = undefined;
    const shown = j === TRICOT_TAB ? undefined : agents[j];
    if (shown) {
      shown.wantsYou = false;
      if (shown.state !== 'ended' && shown.screen.inputModes.focus) shown.pty?.write('\x1b[I');
    }
    tabDrawn = undefined;
    frame();
  }

  function say(text: string, ms = FLASH_MS, answer = false): void {
    flash = { text, until: now() + ms, ...(answer && { answer }) };
    schedule();
    setTimeout(() => schedule(), ms + 20).unref?.();
  }

  // ---- selecting -------------------------------------------------------------------

  // The rows of the tab a selection was made in, as a selection reads them.
  function selectionRows(s: Selecting): Rows | undefined {
    if (s.tab === TRICOT_TAB) return tabRows(tabShown, tabCopy, s.pane);
    const screen = agents[s.tab]?.screen;
    return screen && ((line) => screen.rowOf(line, scroll !== undefined));
  }

  // The line a row of the screen showing (from 0) is: the Tricot tab's row, or a line of the agent's buffer, which stays the same text as it scrolls.
  const lineAt = (row: number): number => (visible === TRICOT_TAB ? row : (scroll ? scroll.top : agents[visible].screen.top) + row);

  function forget(): void {
    selecting?.marker?.dispose();
    selecting = undefined;
    stopAutoscroll();
  }

  function clearSelection(): void {
    if (!selecting) return stopAutoscroll();
    forget();
    schedule();
  }

  // Once an agent's history is full, each new line trims the oldest and every line number falls by one: the marker on
  // the line pressed on says by how much, and the lines the selection holds move with it, so it stays on its text.
  // Whether it can: not when that line itself was trimmed off.
  function follow(s: Selecting): boolean {
    if (!s.marker) return true;
    const line = s.marker.line;
    if (line < 0) return false;
    const by = line - s.at;
    if (by) {
      const moved = (r: Range): Range => ({ from: { ...r.from, line: r.from.line + by }, to: { ...r.to, line: r.to.line + by } });
      s.anchor = moved(s.anchor);
      if (s.range) s.range = moved(s.range);
      s.at = line;
    }
    return true;
  }

  // A press picks a cell, a word or a line (a click, a double, a triple), and what was picked before goes.
  function beginSelect(column: number, row: number, clicks: number, showing: Agent | undefined): void {
    clearSelection();
    const grain: Grain = clicks >= 3 ? 'line' : clicks === 2 ? 'word' : 'char';
    const point = { column: column - 1, line: lineAt(row - 1) };
    const s: Selecting = { tab: visible, pane: showing ? 0 : paneAt(tabCopy, column - 1, row - 1), alt: showing?.screen.altScreen ?? false, grain, anchor: { from: point, to: point }, down: true, pointer: { column, row }, at: point.line };
    const rows = selectionRows(s);
    if (!rows) return;
    s.marker = showing && !s.alt ? showing.screen.markLine(point.line) : undefined;
    s.at = s.marker?.line ?? point.line;
    const unit = unitAt(rows, point, grain);
    if (unit) s.anchor = unit;
    if (grain !== 'char' && unit) {
      s.range = unit;
      s.under = textUnder(rows, unit);
    }
    selecting = s;
    schedule();
  }

  // The pointer moved with the button held: everything from the press's unit to the pointer's is picked.
  function dragTo(column: number, row: number): void {
    const s = selecting;
    if (s && !follow(s)) return forget();
    const rows = s?.down ? selectionRows(s) : undefined;
    if (!s || !rows) return;
    s.pointer = { column, row };
    const point = { column: column - 1, line: lineAt(row - 1) };
    const head = unitAt(rows, point, s.grain) ?? { from: point, to: point };
    s.range = s.grain === 'char' && samePoint(s.anchor.from, point) ? undefined : extend(s.anchor, head);
    s.under = s.range && textUnder(rows, s.range);
    schedule();
    autoscroll();
  }

  // The button let go: what is picked is copied, and stays highlighted.
  function endSelect(column: number, row: number): void {
    const s = selecting;
    if (!s?.down) return;
    if (column !== s.pointer.column || row !== s.pointer.row) dragTo(column, row);
    if (selecting !== s) return; // its first line was trimmed off
    s.down = false;
    stopAutoscroll();
    const rows = selectionRows(s);
    const text = s.range && rows ? textOf(rows, s.range) : '';
    if (!text) {
      forget();
      schedule();
      return;
    }
    copy(text);
  }

  // To the clipboard, and the strip says where it went: only a copy a system confirms is "Copied", not OSC 52, which no terminal answers.
  function copy(text: string): void {
    const toTerminal = (bytes: string) => t.write(bytes);
    const size = [...text].length;
    const characters = size === 1 ? '1 character' : `${size} characters`;
    const outcome: Promise<CopyOutcome> = options.copy ? Promise.resolve().then(() => options.copy!(text, toTerminal)) : Promise.resolve().then(() => (toTerminal(osc52(text)), { via: 'terminal' }));
    void outcome.then(
      (done) => (done.via === 'none' ? say(`Not copied: ${done.reason}`, ANSWER_HINT_MS) : say(done.via === 'terminal' ? `Sent ${characters} to the terminal's clipboard` : `Copied ${characters}`)),
      (error: unknown) => say(`Not copied: ${error instanceof Error ? error.message : error}`, ANSWER_HINT_MS),
    );
  }

  // Which way a held drag scrolls its screen: up from the top row, down from the bottom, where it is an agent's own history.
  function edge(): 1 | -1 | 0 {
    const s = selecting;
    const agent = s?.down && s.tab !== TRICOT_TAB ? agents[s.tab] : undefined;
    if (!s || !agent || agent.screen.altScreen) return 0;
    return s.pointer.row <= 1 ? 1 : s.pointer.row >= appRows() ? -1 : 0;
  }

  function stopAutoscroll(): void {
    clearInterval(autoTimer);
    autoTimer = undefined;
  }

  // The pointer stays still while it is held, so no report comes: a timer scrolls a row at a time and takes the pointer's new line in.
  function autoscroll(): void {
    if (!edge()) return stopAutoscroll();
    autoTimer ??= setInterval(() => {
      const way = edge();
      const s = selecting;
      if (!way || !s) return stopAutoscroll();
      const screen = agents[s.tab].screen;
      if (way > 0) {
        if (!scroll && !screen.history) return;
        scroll ??= { top: screen.history }; // into the history, as the wheel goes
        moveScroll(1);
      } else if (scroll) moveScroll(-1);
      dragTo(s.pointer.column, s.pointer.row);
    }, AUTOSCROLL_MS);
    autoTimer.unref?.();
  }

  function moveScroll(lines: number): void {
    if (!scroll) return;
    scroll.top = Math.max(0, Math.min(agents[visible].screen.history, scroll.top - lines));
    schedule();
  }

  // A turn of the wheel the tab showing didn't ask for: the chat scrolls in
  // the Tricot tab, and the scroll view in an agent's, opened by a turn up
  // (when there is history) and left once a turn down reaches its bottom;
  // an agent drawing its own screen gets ↑ or ↓ instead, in the form its
  // cursor keys are set to.
  function wheel(showing: Agent | undefined, up: boolean): void {
    if (!showing) {
      tab?.wheel(up ? WHEEL_LINES : -WHEEL_LINES);
      return;
    }
    if (!scroll && showing.screen.altScreen) {
      if (showing.state !== 'ended') showing.pty?.write(`\x1b${showing.screen.inputModes.cursorKeys ? 'O' : '['}${up ? 'A' : 'B'}`);
      return;
    }
    if (!scroll) {
      if (!up || !showing.screen.history) return;
      scroll = { top: showing.screen.history };
    }
    moveScroll(up ? WHEEL_LINES : -WHEEL_LINES);
    if (!up && scroll.top >= showing.screen.history) scroll = undefined;
  }

  function act(action: HostAction): void {
    if (finished) return;
    const showing = visible === TRICOT_TAB ? undefined : agents[visible];
    // The highlight stays until the next press, key, switch or resize: the wheel scrolls under it, and a click that didn't move follows its release.
    if (action.kind !== 'select' && action.kind !== 'wheel' && action.kind !== 'point') clearSelection();
    switch (action.kind) {
      case 'send':
        if (!showing) tab?.key(action.data);
        else if (showing.state !== 'ended') {
          wakes.typed(showing.name, action.data); // first: its prompt as it stood before these keys
          showing.pty?.write(action.data);
        }
        return;
      case 'next':
        if (!action.again) from = visible; // a run of presses goes back to where it began
        switchTo(nextRunning(visible));
        schedule();
        setTimeout(() => schedule(), ARM_MS + 20).unref?.();
        return;
      case 'pick':
        if (action.index === TRICOT_TAB ? setup : agents[action.index]) switchTo(action.index);
        else say(`There's no agent ${action.index + 1}.`);
        return;
      case 'quit':
        quit();
        return;
      case 'scroll-view': {
        switchTo(from);
        const agent = visible === TRICOT_TAB ? undefined : agents[visible];
        if (!agent) say('The Tricot tab has no history to scroll.');
        else if (agent.screen.altScreen) say(`${agent.name} draws its own screen: scroll inside it.`);
        else {
          scroll = { top: agent.screen.history };
          schedule();
        }
        return;
      }
      case 'click': {
        const hit = layout?.ranges.find((r) => action.column >= r.from && action.column < r.to);
        if (hit) switchTo(setup ? hit.index - 1 : hit.index);
        return;
      }
      case 'wheel':
        wheel(showing, action.up);
        return;
      case 'select':
        if (action.phase === 'press') beginSelect(action.column, action.row, action.clicks, showing);
        else if (action.phase === 'drag') dragTo(action.column, action.row);
        else endSelect(action.column, action.row);
        return;
      case 'point': {
        const url = !showing && !scroll ? linkAt({ rows: [], plain: [], links: tabLinks }, action.column - 1, action.row - 1) : undefined;
        if (url) tab?.link(url);
        return;
      }
      case 'suspend':
        say(`Ctrl+Z does nothing here. ${key.label} then q quits.`);
        return;
      case 'scroll':
        moveScroll(action.lines);
        return;
      case 'scroll-page':
        moveScroll(action.pages * Math.max(1, appRows() - 1));
        return;
      case 'scroll-end':
        moveScroll(action.top ? Infinity : -Infinity);
        return;
      case 'leave-scroll':
        scroll = undefined;
        schedule();
        return;
    }
  }

  // ---- the agents --------------------------------------------------------------------

  // What was made for an agent alone is taken away once.
  function takeAway(agent: Agent): void {
    const cleanup = agent.cleanup;
    agent.cleanup = undefined;
    try {
      cleanup?.();
    } catch {
      // not worth stopping the host for
    }
  }

  // A tab that ended and is given up (its owner's session starts again, or its place is needed): its screen and what held
  // it are let go, and it leaves the final report, which names the agents that ran.
  function retire(agent: Agent): void {
    const at = all.indexOf(agent);
    if (at >= 0) all.splice(at, 1);
    agent.pty?.dispose();
    agent.screen.dispose();
    takeAway(agent);
  }

  function ended(agent: Agent, exitCode: number): void {
    if (agent.state === 'ended') return;
    agent.state = 'ended';
    agent.exitCode = exitCode;
    agent.endedAt = now();
    wakes.remove(agent.name);
    takeAway(agent);
    // With a Tricot tab, it stays, saying so, until the person quits or adds one.
    if (all.every((a) => a.state === 'ended') && (quitting || !setup)) return finish();
    if (agents[visible] === agent && !quitting) switchTo(nextRunning(visible));
    schedule();
  }

  // `takes`: the tab of the same owner's session that ended, where this one opens instead of in a tab beside it.
  function startAgent(spec: HostedAgent, takes?: Agent): Agent {
    const index = takes ? takes.index : agents.length;
    const agent: Agent = { index, name: spec.name, ...(spec.id && { id: spec.id }), ...(spec.runsOn && { runsOn: spec.runsOn }), ...(spec.cleanup && { cleanup: spec.cleanup }), state: 'starting', screen: undefined as unknown as AgentScreen };
    const hidden = () => agents[visible] !== agent;
    const gone = () => !agents.includes(agent); // stopped from the Tricot tab: it no longer reaches the person
    const wants = () => {
      if (!hidden()) return;
      agent.wantsYou = true;
      schedule();
    };
    agent.screen = new AgentScreen(
      size.cols,
      appRows(),
      {
        reply: (data) => agent.pty?.write(data),
        bell: () => {
          agent.rangAt = now();
          if (gone()) return;
          t.write('\x07');
          wants();
        },
        notify: (sequence) => {
          agent.rangAt = now();
          if (gone()) return;
          t.write(sequence);
          wants();
        },
        progress: (sequence) => {
          if (hidden()) return;
          t.write(sequence);
          progressShown = !/^\x1b\]9;4;0/.test(sequence);
        },
        clipboard: (sequence) => {
          if (!hidden()) t.write(sequence);
        },
      },
      colours,
      kitty,
    );
    if (takes) {
      clearSelection(); // the tab shows another screen now
      if (visible === index) scroll = undefined;
      agents[index] = agent;
      retire(takes);
    } else agents.push(agent);
    all.push(agent);
    let pty: Pty;
    try {
      pty = spawnPty(spec.command, spec.args, { cols: size.cols, rows: appRows(), cwd: spec.cwd, env: spec.env, helper: options.helper });
    } catch (error) {
      void agent.screen.write(`Couldn't start ${spec.name}: ${error instanceof Error ? error.message : error}\r\n`);
      agent.state = 'ended';
      agent.exitCode = 127;
      agent.endedAt = now();
      takeAway(agent);
      return agent;
    }
    agent.pty = pty;
    void pty.ready.then(() => {
      if (agent.state === 'starting') agent.state = 'running';
      schedule();
    });
    let told = 0;
    pty.onData((data) => {
      const at = now();
      agent.lastOutput = at;
      void agent.screen.write(data).then((drew) => {
        // Only what it changes above its prompt is drawing for the wake: while a background
        // subagent runs, Claude Code redraws its panel, footer and title under it every second.
        if (drew) {
          if (agent.lastDrawn === undefined || at - agent.lastDrawn > DRAWING_GAP_MS) agent.drawingSince = at;
          agent.lastDrawn = at;
        }
        if (!hidden()) schedule();
        else if (now() - told > 500) {
          told = now();
          schedule(); // its words in the strip: working
        }
      });
    });
    pty.onExit(({ exitCode }) => ended(agent, exitCode));
    if (spec.wakes) {
      wakes.add({
        name: spec.name,
        traits: spec.wakes,
        write: (data) => pty.write(data),
        modes: () => agent.screen.inputModes,
        prompt: () => agent.screen.cursorRow(),
        lastDrawn: () => agent.lastDrawn,
        drawingFor: () => (agent.lastDrawn !== undefined && agent.drawingSince !== undefined && now() - agent.lastDrawn <= DRAWING_GAP_MS ? now() - agent.drawingSince : 0),
        rangAt: () => agent.rangAt,
        running: () => agent.state === 'running' && !agent.closing,
      });
    }
    return agent;
  }

  // From the Tricot tab: another agent, in a tab of its own, shown at once;
  // once it is made, when that waits on the board. One being made is not
  // offered again meanwhile.
  function addAgent(id: string): string | undefined | Promise<string | undefined> {
    if (quitting || finished) return undefined;
    // Full tabs are room only while a tab whose session ended can be given up; it is given up once the new agent is made and
    // is about to open (below), never before: an agent that can't be made leaves that tab as it was.
    const full = `${MAX_AGENTS} agents is as many as ${key.label} and a digit can pick.`;
    if (agents.length + adding.size >= MAX_AGENTS && !spareEnded()) return full;
    const made = setup?.make?.(id);
    if (!made) return "Agents can't be added here.";
    const begin = (ready: HostedAgent | { problem: string }): string | undefined => {
      if ('problem' in ready) return ready.problem;
      if (quitting || finished) {
        ready.cleanup?.(); // quit while it was being made: it never starts
        return undefined;
      }
      if (agents.length >= MAX_AGENTS && !reclaimEnded()) {
        ready.cleanup?.(); // the tab it was to have, given up meanwhile or taken: the tabs are full
        return full;
      }
      const agent = startAgent(ready);
      switchTo(agent.index);
      return undefined;
    };
    if (!('then' in made)) return begin(made);
    adding.add(id);
    return made.then(begin, (error: unknown) => `It didn't start: ${error instanceof Error ? error.message : error}`).finally(() => adding.delete(id));
  }

  // A coordinator sent work to a thread whose owner no session answers for
  // (core/roles.ts): each starts in a tab of its own, behind the one showing,
  // as many at once of each agent kind as the run allows, so each coordinator
  // has its own. One that ended is started again once RELAUNCH_MS have gone,
  // should its thread still be at work, in the tab it ended in, which its new
  // session takes (startAgent); one that can't start says why in the strip.
  //
  // Only an owner at work counts towards those at once: one whose thread waits
  // on people (a question, or their review), or is done, sleeps and costs
  // nothing. A tab whose owner ended holds a place for no start but its own:
  // when the tabs are full, the one that ended longest ago is given up first
  // (reclaimEnded), then the owner whose thread is done and that has been quiet
  // longest closes to make room, each only once the owner that needs the place
  // is made and will open, so a start that fails loses no tab (the tab it would
  // give up is reserved meanwhile, roomFor); one done also closes once it
  // has slept an hour, room or not (tendOwners); a person's word in its thread
  // or a follow-up sent on to it later starts it again, on the session it had
  // where its agent can (setup.launch).
  // One whose work waits for review is never closed so: it
  // commits that work once the person approves it.
  //
  // A pairing session of its own (core/roles.ts) starts the same way, counted
  // apart (launchRoom: each role counts its own): a long build never holds one
  // back, and a person pairing waits for it. One held back whose role a person
  // waits on (ROLE_KINDS `waitedOn`), as many being at work as run at once or
  // the tabs full, is said with the terminal's next view (wake.ts holdBack),
  // and the page tells the person why where they wait.
  //
  // An owner a word waits for in its thread (a person's reply, whatever its
  // thread's status: Launch.asked) starts first, past those at once, though
  // never past the tabs, so what a person said never waits behind work no one
  // wrote in; it counts towards those at once like any other once at work.
  function launchOwners(list: Launch[]): void {
    if (quitting || finished || !setup?.launch) return;
    const atWork = (a: Agent) => a.thread !== undefined && a.state !== 'ended' && !a.closing && (ownerStatus.get(a.name.toLowerCase()) ?? 'working') === 'working';
    const running = (wanted: string) => launching.has(wanted) || list.some((l) => l.thread === wanted && agents.some((a) => a.state !== 'ended' && samePerson(a.name, l.name)));
    const held: HeldLaunch[] = [];
    // A person waits for the owner of a thread whose role they wait on, the one pairing: one held back says so where they wait.
    const waitedFor = (wanted: Launch) => launchedAs(wanted).waitedOn === 'person';
    for (const wanted of list) roles.set(wanted.thread, launchedAs(wanted).kind);
    // One it heard of in no list reads as a launch that says nothing more would.
    const roleOf = (thread: string): RoleName => roles.get(thread) ?? launchedAs({}).kind;
    const order = [...list.filter((l) => l.asked), ...list.filter((l) => !l.asked)];
    for (const [at, wanted] of order.entries()) {
      if (running(wanted.thread)) continue;
      const busy = [...agents.filter(atWork).map((a) => ({ kind: a.id ?? '', role: roleOf(a.thread!) })), ...[...launching].map(([thread, kind]) => ({ kind, role: roleOf(thread) }))];
      if (!wanted.asked && !launchRoom(wanted, busy, setup.orchestrators?.(wanted.agent) ?? DEFAULT_AT_ONCE)) {
        if (waitedFor(wanted)) held.push({ thread: wanted.thread, why: 'busy' });
        continue;
      }
      if (now() - (launched.get(wanted.thread) ?? -Infinity) < RELAUNCH_MS) continue;
      // An owner whose session ended has its tab still: its new session takes that one, so it needs no place of its own.
      const own = endedTabOf(wanted.thread);
      // One that needs a place when the tabs are full reserves the tab it would give up, and gives it up once its agent is made and
      // will open (below), never before: a start that fails loses no tab. A tab reserved goes with that start, so it counts as
      // gone for the next one, and is none for it to give up too.
      const full = !own && agents.length + adding.size + launching.size - taking.size - roomFor.size >= MAX_AGENTS;
      const room = full ? roomTab(list) : undefined;
      if (full && !room) {
        held.push(...order.slice(at).filter((l) => waitedFor(l) && !running(l.thread)).map((l): HeldLaunch => ({ thread: l.thread, why: 'full' })));
        break;
      }
      launched.set(wanted.thread, now());
      launching.set(wanted.thread, wanted.agent);
      if (own) taking.set(wanted.thread, own);
      if (room) roomFor.set(wanted.thread, room);
      void Promise.resolve(setup.launch(wanted))
        .then(
          (ready) => {
            if ('problem' in ready) return say(ready.problem, ANSWER_HINT_MS);
            if (quitting || finished) return ready.cleanup?.();
            const place = taking.get(wanted.thread);
            const took = place && agents.includes(place) && place.state === 'ended' ? place : undefined;
            // Its new tab is the place it was to have: give up the tab reserved for it now, or if that is gone or has changed,
            // whichever makeRoom picks. With none to give up and the tabs full, it doesn't start, and nothing was lost for it.
            roomFor.delete(wanted.thread);
            if (!took && agents.length + adding.size >= MAX_AGENTS && !makeRoom(list)) {
              ready.cleanup?.();
              return say(`${wanted.name} didn't start: ${MAX_AGENTS} agents is as many as ${key.label} and a digit can pick.`, ANSWER_HINT_MS);
            }
            startAgent(ready, took).thread = wanted.thread;
            // Where its thread stood when its session before ended is what the board said then: the new session is at work
            // on it, and until the board's next view says so, it is none to close for room as a done owner (makeRoom).
            ownerStatus.delete(wanted.name.toLowerCase());
            // The tab it ended in is gone with what it showed, so say how it ended.
            const ended = took ? ` ended${took.exitCode ? ` (${took.exitCode})` : ''}, and` : '';
            say(ready.resumed ? `${ready.name}${ended} is back where it left off, owning "${wanted.title}".` : `${ready.name}${ended} started${took ? ' again' : ''}, to own "${wanted.title}".`, ANSWER_HINT_MS);
          },
          (error: unknown) => say(`${wanted.name} didn't start: ${error instanceof Error ? error.message : error}`, ANSWER_HINT_MS),
        )
        .finally(() => {
          launching.delete(wanted.thread);
          taking.delete(wanted.thread);
          roomFor.delete(wanted.thread);
        });
    }
    wakes.holdBack(held);
  }

  // The ended tab of the owner of `thread`, the latest, that no start is taking already: its new session opens there.
  function endedTabOf(thread: string): Agent | undefined {
    const taken = new Set([...taking.values(), ...roomFor.values()]);
    return agents.filter((a) => a.thread === thread && a.state === 'ended' && !a.closing && !taken.has(a)).sort((a, b) => (b.endedAt ?? 0) - (a.endedAt ?? 0))[0];
  }

  // The tab of an owner whose session ended, given up for a start that needs a place: whether there was one. What the
  // ended tab showed goes with it, so it is the one that ended longest ago that goes first, and one of an owner the
  // board still asks for (`list`: its own session takes its tab) last. Never the one showing, which the person may be
  // reading, nor one a start is taking (`taking`) or has reserved (`roomFor`), nor a coordinator's or an agent added from the
  // Tricot tab (no thread).
  function reclaimEnded(list: Launch[] = []): boolean {
    const spare = spareEnded(list);
    if (!spare) return false;
    say(`${spare.name} ended${spare.exitCode ? ` (${spare.exitCode})` : ''}: its tab closed to make room.`, ANSWER_HINT_MS);
    leave(spare);
    retire(spare);
    return true;
  }

  // The tab of an owner whose session ended that reclaimEnded would give up, if any, as it would pick it: nothing changes.
  function spareEnded(list: Launch[] = []): Agent | undefined {
    const taken = new Set([...taking.values(), ...roomFor.values()]);
    const asked = (a: Agent) => list.some((l) => l.thread === a.thread);
    return agents
      .filter((a) => a.thread !== undefined && a.state === 'ended' && !a.closing && !taken.has(a) && a.index !== visible)
      .sort((a, b) => Number(asked(a)) - Number(asked(b)) || (a.endedAt ?? 0) - (b.endedAt ?? 0))[0];
  }

  // The tab a start that needs a place would give up, as makeRoom would pick it, nothing changed: a tab whose session ended
  // (spareEnded), else the tab of the owner whose thread is done and that has been quiet longest (quietestDone).
  function roomTab(list: Launch[] = []): Agent | undefined {
    return spareEnded(list) ?? quietestDone();
  }

  // The owner whose thread is done and that has been quiet longest, never one a start has reserved. An owner at work, waiting
  // on people or in review is none.
  function quietestDone(): Agent | undefined {
    const reserved = new Set(roomFor.values());
    return agents
      .filter((a) => a.thread !== undefined && a.state !== 'ended' && !a.closing && !reserved.has(a) && ownerStatus.get(a.name.toLowerCase()) === 'done')
      .sort((a, b) => (a.lastOutput ?? 0) - (b.lastOutput ?? 0))[0];
  }

  // Room for a new tab, once the agent that is to have it is made and will open: first a tab whose session ended
  // (reclaimEnded), else the tab of the owner whose thread is done and that has been quiet longest, closed: whether there
  // was one. An owner at work, waiting on people or in review is kept. One done that slept an hour is closed without this,
  // as the board says (tendOwners).
  function makeRoom(list: Launch[] = []): boolean {
    if (reclaimEnded(list)) return true;
    const quietest = quietestDone();
    if (!quietest) return false;
    say(`${quietest.name} closed to make room: its thread is done, and ${REOPENS}.`, ANSWER_HINT_MS);
    stopAgent(quietest.index);
    return true;
  }

  // What the board says of the orchestrators this terminal holds, as it decides it (server/sessions.ts): where their
  // threads stand, and those to close, in the close list of each one's reason (CLOSING): their thread deleted and its
  // undo past, or done (asleep for an hour, core/roles.ts QUIET_CLOSE_MS, or closed by their coordinator), or restarted
  // by their coordinator. Only a tab Tricot started to own a thread is ever closed so, and one done not while it shows:
  // it closes on a later report, once the person looks elsewhere. One restarted closes even on show, and is started
  // again as soon as it has had its time to close (closeMs), not RELAUNCH_MS later: the restart waiting on it starts it.
  function tendOwners(reply: WakeReply): void {
    for (const { name, status } of reply.owners ?? []) ownerStatus.set(name.toLowerCase(), status);
    const ownerOf = (name: string) => agents.find((a) => a.thread !== undefined && a.state !== 'ended' && !a.closing && samePerson(a.name, name));
    for (const [list, closing] of Object.entries(CLOSING) as [CloseList, (typeof CLOSING)[CloseList]][]) {
      for (const name of reply[list] ?? []) {
        const owner = ownerOf(name);
        if (!owner || (!closing.onShow && owner.index === visible)) continue;
        ownerStatus.delete(name.toLowerCase());
        if (closing.again) launched.set(owner.thread!, now() - RELAUNCH_MS + closeMs);
        say(`${owner.name} ${closing.said}`, ANSWER_HINT_MS);
        stopAgent(owner.index);
      }
    }
  }

  // From the Tricot tab: hung up, as a closing window would; killed if it
  // is still there a moment later. It leaves the strip at once.
  function stopAgent(index: number): void {
    const agent = agents[index];
    if (!agent || agent.state === 'ended' || agent.closing) return;
    agent.closing = true;
    wakes.remove(agent.name);
    leave(agent);
    agent.pty?.kill('SIGHUP');
    schedule();
    setTimeout(() => {
      if (agent.state !== 'ended') agent.pty?.kill('SIGKILL');
    }, closeMs).unref?.();
  }

  // Out of the strip and its place: those after it move up a number, and
  // the tabs showing and begun from follow the agents they were.
  function leave(agent: Agent): void {
    const at = agents.indexOf(agent);
    if (at < 0) return;
    clearSelection(); // the tabs after it change places
    if (visible === at) switchTo(TRICOT_TAB); // never so: it is stopped from the Tricot tab
    agents.splice(at, 1);
    for (const [place, a] of agents.entries()) a.index = place;
    const moved = (tab: number) => (tab === at ? TRICOT_TAB : tab > at ? tab - 1 : tab);
    visible = moved(visible);
    from = moved(from);
  }

  // A request for permission new since the last look, from one of these
  // agents: while an agent shows, the strip says for a moment how to answer it.
  function newRequests(): void {
    const names = agents.map((a) => a.name);
    const waiting = waitingFrom(names, options.live?.now());
    const fresh = waiting.filter((a) => !seenRequests.has(a.id));
    for (const approval of waiting) seenRequests.add(approval.id);
    // A browser or terminal asking to act for the person, for this terminal to answer; and one it can't answer, as it
    // isn't let in, which the Tricot tab says how to let it in.
    const asking = options.live?.now()?.admissions ?? [];
    const sealed = (options.live?.now()?.sealedAdmissions ?? []).filter((a) => a.kind === 'browser');
    const freshAsking = asking.filter((a) => !seenRequests.has(a.id));
    const freshSealed = sealed.filter((a) => !seenRequests.has(a.id));
    for (const admission of [...asking, ...sealed]) seenRequests.add(admission.id);
    if ((freshAsking.length || freshSealed.length) && setup && visible !== TRICOT_TAB && !quitting) {
      say(freshAsking.length ? `${freshAsking[0].kind === 'terminal' ? 'A terminal' : 'A browser'} wants to act for you: ${key.label} 0 to answer` : `A browser wants to act for you: ${key.label} 0 to see it`, ANSWER_HINT_MS, true);
      return;
    }
    if (fresh.length && setup && visible !== TRICOT_TAB && !quitting) say(`${key.label} 0 to answer`, ANSWER_HINT_MS, true);
  }

  // ---- the real terminal ---------------------------------------------------------------

  // Its colours (OSC 10, 11, 12), for agents that pick a light or dark look
  // from them, and whether it speaks the kitty keyboard protocol (CSI ? u,
  // answered only by one that does); the device attributes asked after them
  // end the wait early in a terminal that doesn't answer the others.
  function askTerminal(): Promise<{ colours: TerminalColours; kitty: boolean }> {
    return new Promise((resolve) => {
      let heard = '';
      const answers = /\x1b\](1[012]);([^\x07\x1b]*)(?:\x07|\x1b\\)|\x1b\[\?(\d+)u|\x1b\[\?[\d;]*c/g;
      const finish = () => {
        clearTimeout(wait);
        t.input.off('data', on);
        const colours: TerminalColours = {};
        let kitty = false;
        for (const m of heard.matchAll(answers)) {
          if (m[1] === '10') colours.foreground = m[2];
          if (m[1] === '11') colours.background = m[2];
          if (m[1] === '12') colours.cursor = m[2];
          if (m[3] !== undefined) kitty = true;
        }
        pending += heard.replace(answers, '');
        resolve({ colours, kitty });
      };
      const on = (data: Buffer) => {
        heard += data.toString('latin1');
        if (/\x1b\[\?[\d;]*c/.test(heard)) finish();
      };
      const wait = setTimeout(finish, COLOUR_WAIT_MS);
      t.input.on('data', on);
      t.write('\x1b]10;?\x1b\\\x1b]11;?\x1b\\\x1b]12;?\x1b\\\x1b[?u\x1b[c');
    });
  }

  // The kitty keyboard's flags go back by popping what Tricot pushed as it began.
  function restoreSequence(): string {
    return `\x1b[?2026l\x1b[0m${progressShown ? '\x1b]9;4;0\x1b\\' : ''}${modeChanges(outer, PLAIN_MODES)}${kitty ? '\x1b[<u' : ''}\x1b[0 q\x1b[?25h\x1b[?7h\x1b[?1049l`;
  }

  function finish(): void {
    if (finished) return;
    finished = true;
    clearTimeout(timer);
    stopAutoscroll();
    void wakes.stop();
    router.dispose();
    for (const cleanup of cleanups.splice(0)) cleanup();
    if (begun) t.write(restoreSequence());
    t.raw?.(false);
    for (const agent of all) {
      agent.pty?.dispose();
      agent.screen.dispose();
      takeAway(agent); // those let go while still there, as well as those that ended
    }
    resolveDone({
      exits: all.map((a) => (a.closing ? undefined : a.exitCode)),
      agents: all.map((a) => ({ name: a.name, ...(a.id && { id: a.id }) })),
      quit: quitting,
    });
  }

  function quit(): void {
    if (quitting || finished) return;
    quitting = true;
    void wakes.stop(); // the board hears at once that none is held to wake
    tab?.closing();
    for (const agent of all) {
      if (agent.state === 'ended') continue;
      agent.closing = true;
      agent.pty?.kill('SIGHUP');
    }
    if (all.every((a) => a.state === 'ended')) return finish();
    schedule();
    // Those still there are let go: their helpers end them (SIGKILL) shortly.
    setTimeout(finish, closeMs).unref?.();
  }

  const onInput = (data: Buffer) => router.feed(data);

  const started = (async () => {
    t.raw?.(true);
    ({ colours, kitty } = options.colours ? { colours: options.colours, kitty: options.kitty ?? false } : await askTerminal());
    if (finished) return;
    light = isLight(colours.background);
    size = t.size();
    // On its own screen, with its own entry on the kitty keyboard's stack, set as each tab shows.
    t.write(`\x1b[?1049h\x1b[H\x1b[2J${kitty ? '\x1b[>0u' : ''}`);
    begun = true;
    for (const spec of options.agents) startAgent(spec);
    t.input.on('data', onInput);
    cleanups.push(() => t.input.off('data', onInput));
    cleanups.push(
      t.onResize(() => {
        size = t.size();
        for (const agent of agents) {
          agent.screen.resize(size.cols, appRows());
          agent.pty?.resize(size.cols, appRows());
        }
        if (scroll) scroll.top = Math.min(scroll.top, agents[visible].screen.history);
        clearSelection();
        clearFirst = true;
        tabDrawn = undefined;
        frame();
      }),
    );
    if (options.live)
      cleanups.push(
        options.live.onChange(() => {
          newRequests();
          wakes.boardChanged();
          schedule();
        }),
      );
    newRequests();
    // Each second, for the times the strip and the tabs say: the Tricot tab is drawn again only when one it shows would change.
    // And each second, an agent whose wake waited may now be at its prompt.
    const tick = setInterval(() => {
      wakes.check();
      schedule(FRAME_MS, visible === TRICOT_TAB && !tab?.due(now()));
    }, 1_000);
    tick.unref?.();
    cleanups.push(() => clearInterval(tick));
    if (pending) router.feed(Buffer.from(pending, 'latin1'));
    pending = '';
    if (!setup && agents.every((a) => a.state === 'ended')) return finish();
    if (visible !== TRICOT_TAB && agents[visible]?.state === 'ended') visible = nextRunning(visible);
    frame();
  })();

  return {
    done,
    started,
    quit,
    redraw() {
      if (finished) return;
      // Back from a stop: on its own screen again, with its own entry on the kitty keyboard's stack.
      if (suspended) t.write(`\x1b[?1049h${kitty ? '\x1b[>0u' : ''}`);
      suspended = false;
      clearFirst = true;
      outer = undefined;
      cursorShown = '';
      tabDrawn = undefined;
      t.raw?.(true);
      frame();
    },
    suspend() {
      if (!begun || finished || suspended) return;
      clearTimeout(timer);
      timer = undefined;
      clearSelection();
      t.write(restoreSequence());
      progressShown = false;
      suspended = true;
      t.raw?.(false);
    },
    restoreNow() {
      if (finished) return;
      stopAutoscroll();
      if (begun) t.write(restoreSequence());
      for (const agent of all) {
        agent.pty?.dispose();
        takeAway(agent);
      }
    },
    letGo: () => wakes.stop(),
    view: () => ({
      visible,
      scrolling: scroll !== undefined,
      strip: layout?.plain ?? '',
      ...(setup && { tab: tabShown }),
      agents: agents.map((a) => ({ name: a.name, state: a.state, exitCode: a.exitCode, pid: a.pty?.pid ?? 0, screen: a.screen, modes: a.screen.inputModes })),
      stopped: all.filter((a) => !agents.includes(a)).map((a) => ({ name: a.name, pid: a.pty?.pid ?? 0 })),
    }),
  };
}
