// The strip: one line at the bottom of the terminal, under the agent that
// shows, listing the Tricot tab and every agent with what it is
// doing, and the keys.
//
//   ○ Tricot   ● 1 Claude · waiting for your OK   ○ 2 Codex · Running npm test · 1m 12s     Ctrl+\ 0 to answer
//
// After an agent's name, while the line has room, what it was started on
// when that was set (core/agentRules.ts): `○ 1 Claude · Opus high · Running
// npm test`. It is the first thing to go when the line is narrow.
//
// What an agent is doing comes from Tricot's own live data where there is
// some (the board's stream, live.ts): a request for permission waiting on
// the board (T183) says "waiting for your OK"; its latest step says what it
// is doing ("Running npm test"); its MCP calls say it is listening, or
// asleep: its turn over, for Tricot to wake it (wake.ts), with what a
// wake due waits for when that is the person. Without
// steps (an agent whose live steps are off), the terminal says what it can:
// a hidden agent that rang its bell or sent a notification "wants you", and
// one drawing is "working", else "idle". One that ended says so, with its
// exit code when it isn't 0.
import type { Approval } from '../../core/approvals';
import { stepText } from '../../core/delivery';
import { samePerson, shortDuration } from '../../core/format';
import type { AdmissionView, SealedAdmissionView } from '../../core/seats';
import { phaseOf } from '../../core/stepPhase';
import type { BoardEvent } from '../../core/types';
import type { AgentPresence } from '../../server/presence';
import type { AgentStep } from '../../server/steps';
import { and, ink, INKS, type Colours, type Look } from './palette';

// What the board's stream says now (live.ts).
export interface BoardLive {
  board: string; // the board's id
  steps: AgentStep[];
  approvals: Approval[];
  admissions?: AdmissionView[]; // browsers and terminals asking to act for the person, for this terminal to answer
  sealedAdmissions?: SealedAdmissionView[]; // those it can't answer (it isn't a seat): who asks, and no code
  seated?: boolean; // this terminal reads as one of the person's seats
  presence: AgentPresence[];
  title?: string; // as the latest change named it
  activity?: BoardEvent[]; // its latest events, newest first (the Tricot tab's)
  // Moves each time the board's conversations may have changed (live.ts
  // touchesChat), and when the stream starts again: whoever reads them (the
  // Tricot tab's chat and threads) reads again.
  chatVer?: number;
}

// An agent, as the host knows it.
export interface AgentNow {
  name: string; // its name on the board
  state: 'starting' | 'running' | 'ended';
  exitCode?: number;
  closing?: boolean; // quitting: it was asked to close
  wantsYou?: boolean; // it rang or sent a notification while hidden
  lastOutput?: number; // when it last drew anything, ms
  wake?: WakeView; // one Tricot wakes (wake.ts): whether it is asleep now
}

// What the strip says of an agent Tricot wakes: asleep, its turn over since
// it was last given something to do; what a wake due waits for, when that is
// the person (their typing in its tab, or a line they left unsent there); a
// wake typed into it that started no turn (stuck); and another terminal
// holding its name on the board, so this one never wakes it, and its waits
// wait as any agent's do (refused).
export interface WakeView {
  asleep: boolean;
  holding?: 'typing' | 'draft';
  stuck?: boolean;
  refused?: boolean;
}

const ASLEEP: Record<'none' | 'stuck' | 'refused' | NonNullable<WakeView['holding']>, AgentWords> = {
  none: { words: 'asleep · wakes when needed', tone: 'normal' },
  typing: { words: 'asleep · wakes once you stop typing', tone: 'normal' },
  draft: { words: 'asleep · send or clear your line to wake it', tone: 'alert' },
  stuck: { words: "asleep · a wake didn't start: see its tab", tone: 'alert' },
  refused: { words: 'held by another terminal', tone: 'alert' },
};

export type Tone = 'normal' | 'alert' | 'quiet';

export interface AgentWords {
  words: string;
  tone: Tone;
}

// What it is doing, and for how long when it is a step that runs: the Tricot
// tab puts that at the right of its line, where the strip adds it to the words.
export interface AgentDoing extends AgentWords {
  lasted?: string;
}

export const ACTIVE_MS = 2_000; // drew this recently: working

// The agent's requests for permission waiting on this board, or on none yet.
export const waitingFor = (name: string, live: BoardLive | undefined): Approval[] =>
  live ? live.approvals.filter((a) => samePerson(a.agent, name) && (!a.on || a.on.board === live.board)) : [];

// Its latest step still showing, newest first.
function latestStep(name: string, live: BoardLive | undefined, now: number): AgentStep | undefined {
  return live?.steps.filter((s) => samePerson(s.agent, name) && phaseOf(s, now)).sort((a, b) => Date.parse(b.at) - Date.parse(a.at))[0];
}

// One line's words: control characters out, so a step can't move the cursor.
const clean = (text: string) => text.replace(/[\u0000-\u001f\u007f-\u009f]+/g, ' ').trim();

export function agentWords(agent: AgentNow, live: BoardLive | undefined, now: number): AgentWords {
  const { words, tone, lasted } = agentDoing(agent, live, now);
  return { words: lasted ? `${words} · ${lasted}` : words, tone };
}

export function agentDoing(agent: AgentNow, live: BoardLive | undefined, now: number): AgentDoing {
  if (agent.state === 'ended' && agent.closing) return { words: 'stopped', tone: 'quiet' }; // asked to close, as the person quits (one stopped from the Tricot tab has left)
  if (agent.state === 'ended') return { words: agent.exitCode ? `ended (${agent.exitCode})` : 'ended', tone: 'quiet' };
  if (agent.closing) return { words: 'closing', tone: 'quiet' };
  if (waitingFor(agent.name, live).length) return { words: 'waiting for your OK', tone: 'alert' };
  // Asleep, it rings for nothing new: Claude Code's "waiting for your input"
  // a minute into its sleep is that sleep (wake.ts), and the bell rang anyway.
  if (agent.wantsYou && !(agent.wake?.asleep && !agent.wake.stuck)) return { words: 'wants you', tone: 'alert' };
  const step = latestStep(agent.name, live, now);
  if (step && phaseOf(step, now) === 'live') {
    const lasted = step.running && !step.ended ? now - Date.parse(step.at) : 0;
    return { words: clean(stepText(step)), tone: 'normal', ...(lasted >= 1000 && { lasted: shortDuration(lasted) }) };
  }
  const presence = live?.presence.find((p) => samePerson(p.name, agent.name));
  if (agent.wake?.refused) return ASLEEP.refused;
  if (agent.wake ? agent.wake.asleep : presence?.state === 'asleep') return ASLEEP[agent.wake?.stuck ? 'stuck' : (agent.wake?.holding ?? 'none')];
  if (presence?.state === 'listening') return { words: 'listening on the board', tone: 'normal' };
  if (step) return { words: clean(stepText(step)), tone: 'quiet' };
  if (agent.state === 'starting') return { words: 'starting', tone: 'quiet' };
  return agent.lastOutput !== undefined && now - agent.lastOutput < ACTIVE_MS ? { words: 'working', tone: 'normal' } : { words: 'idle', tone: 'quiet' };
}

// Who is working now (T38), for the row above the chat's line: each agent
// this terminal runs that is doing something (a step running or just taken,
// or drawing, without steps), then any other agent on the board with a live
// step, each with its words and, for a step that runs, how long it has.
export interface Working {
  name: string;
  words: string;
  lasted?: string;
}

const IDLE_WORDS = new Set(['listening on the board', 'idle', 'starting', ...Object.values(ASLEEP).map((a) => a.words)]);

export function workingNow(agents: AgentNow[], live: BoardLive | undefined, now: number): Working[] {
  const here = agents
    .filter((agent) => agent.state === 'running' && !agent.closing)
    .flatMap((agent): Working[] => {
      const { words, tone, lasted } = agentDoing(agent, live, now);
      return tone === 'normal' && !IDLE_WORDS.has(words) ? [{ name: clean(agent.name), words, ...(lasted && { lasted }) }] : [];
    });
  const others = new Map<string, Working>();
  for (const step of live?.steps ?? []) {
    if (agents.some((a) => samePerson(a.name, step.agent)) || others.has(step.agent.toLowerCase())) continue;
    const latest = latestStep(step.agent, live, now);
    if (!latest || phaseOf(latest, now) !== 'live' || latest.done) continue; // a turn's end isn't work
    const lasted = latest.running && !latest.ended ? now - Date.parse(latest.at) : 0;
    others.set(step.agent.toLowerCase(), { name: clean(step.agent), words: clean(stepText(latest)), ...(lasted >= 1000 && { lasted: shortDuration(lasted) }) });
  }
  return [...here, ...others.values()];
}

// ---- drawing ------------------------------------------------------------------------

export interface StripEntry extends AgentWords {
  name: string;
  ended: boolean;
  number?: string; // what picks it after the switch key: its place from 1 unless given; '' for none (the Tricot tab)
  runsOn?: string; // what it was started on, in a few words ("Opus high"); none for its own settings
}

// Where each agent's label is, for a click: columns from 1, `to` not included.
export interface StripLayout {
  line: string; // exactly `width` columns, with its colours
  plain: string; // the same without them
  ranges: { from: number; to: number; index: number }[];
}

// The strip's looks, as SGR parameters. The bar is a shade off the terminal's
// background (from the 256, light or dark), the words on it are the terminal's
// own, the palette's alert and muted (palette.ts) say what waits and what is
// quiet, and the tab that shows is white on Tricot's violet. Where the
// terminal draws no colour (NO_COLOR) there is no bar and no colour at all:
// the tab that shows is bold and inverse, what waits bold, what is quiet dim.
interface Looks {
  bar?: string;
  shown: string;
  alert: string;
  quiet: string;
  hint: string;
}
function looksOf(look: Look): Looks {
  if (look.colours === 'none') return { shown: '1;7', alert: '1', quiet: '2', hint: '2' };
  const [rgb, n] = INKS.brand.light; // the violet, whatever the background
  const violet = look.colours === 'true' ? `48;2;${rgb.join(';')}` : `48;5;${n}`;
  const white = look.colours === 'true' ? '38;2;255;255;255' : '38;5;231';
  return { bar: look.light ? '48;5;254' : '48;5;236', shown: and('1', white, violet)!, alert: ink('alert', look)!, quiet: ink('muted', look)!, hint: ink('muted', look)! };
}

// Columns one character takes, by its code point: none for a control
// character, a combining accent, a joiner or a variation selector; two for a
// wide one (CJK, most emoji); else one. Its neighbours never change it, so a
// string's columns are its characters' added up, and a line can be measured
// once as it is read (wrapLine, fit) instead of again for each character.
export function columnsOf(code: number): number {
  if (code < 32 || (code >= 0x300 && code < 0x370) || code === 0x200d || (code >= 0xfe00 && code <= 0xfe0f)) return 0;
  return (code >= 0x1100 && code <= 0x115f) || (code >= 0x2e80 && code <= 0xa4cf) || (code >= 0xac00 && code <= 0xd7a3) || (code >= 0xf900 && code <= 0xfaff) || (code >= 0xfe30 && code <= 0xfe4f) || (code >= 0xff00 && code <= 0xff60) || (code >= 0xffe0 && code <= 0xffe6) || (code >= 0x1f300 && code <= 0x1faff) || (code >= 0x20000 && code <= 0x3fffd) ? 2 : 1;
}

// Columns a string takes: wide characters (CJK, most emoji) two.
export function columns(text: string): number {
  let width = 0;
  for (const ch of text) width += columnsOf(ch.codePointAt(0)!);
  return width;
}

// The first `room` columns of a string, with … when cut: read once, the
// columns so far added up, and no further than the room.
export function fit(text: string, room: number): string {
  let used = 0;
  let cut = text.length; // where it is cut to leave a column for the …
  for (let at = 0; at < text.length; ) {
    const code = text.codePointAt(at)!;
    const size = columnsOf(code);
    if (cut === text.length && used + size > room - 1) cut = at;
    used += size;
    if (used > room) break;
    at += code > 0xffff ? 2 : 1;
  }
  if (used <= room) return text;
  if (room <= 0) return '';
  return `${text.slice(0, cut)}…`;
}

// `colours`: how much colour the terminal draws, as the Tricot tab's are (the 256 when not said).
export function renderStrip(entries: StripEntry[], visible: number, width: number, hint: string, light = false, colours: Colours = '256'): StripLayout {
  const look = looksOf({ colours, light });
  const on = (...sgrs: (string | undefined)[]) => `\x1b[0${and(...sgrs) ? `;${and(...sgrs)}` : ''}m`; // an escape that starts afresh with these
  const mark = (entry: StripEntry, at: number) => (entry.ended ? '✕' : at === visible ? '●' : '○');
  // As much as fits: every agent's words and what it runs on (while the keys
  // fit beside them too: it gives way before they do), then its words alone,
  // then those of the agent showing and any wanting you, then names alone;
  // each label cut to share what is left.
  const label = (entry: StripEntry, at: number, detail: 'runs' | 'all' | 'some' | 'none') => {
    const say = detail === 'runs' || detail === 'all' || (detail === 'some' && (at === visible || entry.tone === 'alert'));
    const number = entry.number ?? String(at + 1);
    const runs = detail === 'runs' && entry.runsOn ? ` · ${entry.runsOn}` : '';
    return ` ${mark(entry, at)} ${number ? `${number} ` : ''}${entry.name}${runs}${say && entry.words ? ` · ${entry.words}` : ''} `;
  };
  const total = (labels: string[]) => labels.reduce((sum, l) => sum + columns(l), 0) + labels.length - 1;
  let labels = entries.map((e, at) => label(e, at, 'runs'));
  if (total(labels) + columns(hint) + 2 > width) labels = entries.map((e, at) => label(e, at, 'all'));
  for (const detail of ['some', 'none'] as const) if (total(labels) > width) labels = entries.map((e, at) => label(e, at, detail));
  if (total(labels) > width) {
    const share = Math.max(4, Math.floor((width - entries.length + 1) / entries.length));
    labels = labels.map((l) => fit(l, share));
  }
  let line = on(look.bar);
  let plain = '';
  const ranges: StripLayout['ranges'] = [];
  for (const [at, text] of labels.entries()) {
    const room = width - columns(plain);
    if (room <= 0) break;
    const shown = fit(text, room);
    const entry = entries[at];
    const style = at === visible ? look.shown : entry.tone === 'alert' ? look.alert : entry.tone === 'quiet' || entry.ended ? look.quiet : undefined;
    ranges.push({ from: columns(plain) + 1, to: columns(plain) + 1 + columns(shown), index: at });
    line += `${on(look.bar, style)}${shown}${on(look.bar)}`;
    plain += shown;
    if (columns(plain) < width && at < labels.length - 1) {
      line += ' ';
      plain += ' ';
    }
  }
  // The keys at the right, with a space either side, when they fit.
  const left = width - columns(plain);
  const fits = left >= columns(hint) + 2;
  const pad = ' '.repeat(fits ? left - columns(hint) - 1 : Math.max(0, left));
  line += fits ? `${pad}${on(look.bar, look.hint)}${hint} ` : pad;
  plain += fits ? `${pad}${hint} ` : pad;
  return { line: `${line}\x1b[0m`, plain, ranges };
}

// A colour as red, green and blue, each from 0 to 255.
export type Rgb = [r: number, g: number, b: number];

// The terminal's background as it answered OSC 11 ("rgb:ffff/ffff/ffff",
// "#fdf6e3"), or nothing when it didn't say.
export function rgbOf(background: string | undefined): Rgb | undefined {
  if (!background) return undefined;
  const rgb = /^rgba?:([0-9a-f]+)\/([0-9a-f]+)\/([0-9a-f]+)/i.exec(background);
  const hex = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(background);
  const parts = rgb ? rgb.slice(1, 4).map((p) => (parseInt(p, 16) / (16 ** p.length - 1)) * 255) : hex ? hex.slice(1, 4).map((p) => parseInt(p, 16)) : undefined;
  return parts && (parts as Rgb);
}

// Whether the terminal's background, as it answered OSC 11, is light.
export function isLight(background: string | undefined): boolean {
  const rgb = rgbOf(background);
  if (!rgb) return false;
  const [r, g, b] = rgb.map((c) => c / 255);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.5;
}
