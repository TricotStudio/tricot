// The Tricot tab: the first tab of `tricot claude codex`, drawn by
// Tricot itself rather than an agent. It starts on chat (threadsTab.ts): the
// stream of every conversation on the board, threads and comments on cards
// alike (chatView.ts), with the line that answers the latest of them under
// it; /threads opens the threads in a panel beside it, a thread picked there
// showing alone in the stream, and /new comes back to the whole stream, its
// line starting a new thread; the mouse's wheel scrolls the chat (the host
// hands each turn on, T30), and a click on a link (underlined) opens it in
// the browser, the header's address the board (T36); any other click above
// the strip does nothing.
// /status shows the board, its agents, requests for permission and activity (tabView.ts), live
// from the board's stream. The following shortcuts act in that status view;
// in chat, their letters are message text. TabKeyReader reads both. The
// TRICOT wordmark (wordmark.ts) is at its top, knitted up once from when the
// tab is first drawn and then whole; any key, or leaving the tab, ends the
// knitting (the key is acted on as it always is), never the wordmark:
//
//   ← →          move the highlight along the request's answers: Allow, Allow for
//                this session (where it is offered) and Deny, which it starts on
//   Enter        answer with the one highlighted: Deny, so a stray Enter never allows
//   y            allow the request picked; while this terminal isn't one of
//                the person's seats, ask to be let in first, as it
//                can't read what the request asks until then
//   s            allow it for the session, where it is offered
//   n            deny it: a reason may be typed first, on one line, for the agent
//   ↑ ↓          pick another, when several wait (the highlight starts on Deny again)
//   o            open the board in the browser
//   t            the chat with the threads' panel open beside it, to read a
//                thread, reply in it, start a new one, set a thread's lens and
//                react to a message (threadsTab.ts); it takes every key while it
//                shows, letters typed on its line included (l sets a lens in the
//                panel, Ctrl+L in a thread, Tab on an empty line chooses a
//                message to react to), and Esc closing the panel comes back to this
//   a            add an agent: any that isn't running, listed one to a row; picking
//                one Tricot can't start says why and how to connect it
//   x            stop one: the agents running, listed one to a row; picked, then
//                asked "Stop it?" with Yes and No (starting on No): ← → move, Enter
//                answers, y and n answer at once, Esc is No, other keys do nothing;
//                it is hung up (SIGHUP) and leaves "Your agents" and the strip at
//                once, those after it moving up a number (T19)
//   ↑ ↓ or k j   in either list, move the highlighted row, wrapping round;
//   Home End     the first or last row; Enter picks the highlighted row, a
//                number 1 to 9 picks at once (the row of that number, or the
//                agent of that number in the stop list), Esc goes back
//   q            quit, as the switch key then q does
//
// In the chat, the tab's own commands (tabCommands.ts), typed alone on its
// line or picked from its "/" list, do what those keys do, and none is sent
// to the board:
//
//   /add         a: the same list, drawn at the chat's foot in place of its
//                keys, with the same keys; an agent picked starts as with a,
//                and Esc goes back to the chat as it was
//   /stop        x: the same list and its "Stop it?" at the chat's foot, the
//                same way; Esc, or No, goes back to the chat
//   /open        o: the board in the browser
//   /quit        q: quits, closing every agent
//   /status      this view; /threads and /new are the chat's (threadsTab.ts)
//
// What they did (the agent stopped, why one can't start, the board opened)
// shows at the chat's foot, above its keys, until the next key or a few
// seconds. Picked on the line of commands that / opens in this view, they
// act here, the list at this view's foot. The answers to a request (y, s,
// n, ← →, Enter) have no command: they answer the request picked here.
//
// A browser or terminal asking to act for the person comes first, when this
// terminal is to answer it (a seat, or any Tricot terminal for the very first
// browser): "A browser wants to act for you (Chrome on macOS, code 4271).
// Allow?" with Yes and No (starting on No): ← → move, Enter answers with the one
// highlighted (so a bare Enter denies), y and n answer at once, Esc leaves it for now.
// It is one box (tabView.ts admissionRows), bordered and in its own colour, so it reads apart
// from the conversation. The status view draws it first and takes those keys before its own
// (/ and Esc included); the chat draws it just above its line, and takes them only while the
// line is empty (threadsTab.ts line): a letter of a message being typed is never an answer,
// and while one is typed the box stays where it is and its keys row says to clear the line
// first (Esc), then y or n, so it doesn't move as the person types. A
// browser this terminal can't answer, as it isn't let in, is told of with no code (the
// stream's `admissions-sealed`): the same box says it can't be answered here, and y asks for
// this terminal to be let in, which then shows the whole question.
//
// An answer goes to the board signed by this terminal's seat (answers.ts):
// the first answer wins, from here or the board, and the other side is told
// who answered. The host (host.ts) does what the tab asks of it: starting
// and stopping agents, opening the browser, quitting.
import { samePerson } from '../../core/format';
import { questionsOf, type Approval, type ApprovalReply, type ApprovalReplyBehavior } from '../../core/approvals';
import { APPROVAL_REASON_LIMIT } from '../../core/approvals';
import type { AdmissionView, SealedAdmissionView } from '../../core/seats';
import type { Answers } from './answers';
import type { Colours } from './homeView';
import { agentDoing, columns, workingNow, type AgentNow, type BoardLive, type Tone } from './strip';
import { TabKeyReader, type TabKey } from './tabKeys';
import { KNIT_MS, wordmarkFits, wordmarkNext, wordmarkRows } from './wordmark';
import type { Look } from './palette';
import { admissionFoot, admissionRows, choicesOf, noteRows, paint, promptRows, renderTab, tabHeader, type ApprovalChoice, type Part, type TabFrame, type TabPrompt, type TabView } from './tabView';
import { ThreadsTab, type ThreadsAccess } from './threadsTab';
import { noticeParts } from './threadsView';
import type { TabCommand } from './tabCommands';

const NOTE_MS = 6_000;

export interface TabAgent extends AgentNow {
  number: number; // what picks it, from 1
}

// What an agent Tricot knows looks like to the tab's "add".
export interface AddChoice {
  id: string; // claude, codex, opencode, gemini, pi, omp
  name: string; // Claude Code
  note?: string; // why it can't be started now, in a few words ("not installed", "connect it first")
  problem?: string; // and in full, said when it is picked
}

// What the tab asks of the host.
export interface TabHost {
  agents(): TabAgent[];
  live(): BoardLive | undefined;
  now(): number;
  changed(): void; // draw it again
  open(page?: string): void; // the board, in the browser, or a page on it (an address after #, core/pages.ts)
  openLink?(url: string): void; // any other web address, in the browser
  quit(): void;
  choices(): AddChoice[]; // every agent but those running, some with a note on why not now
  add(id: string): string | undefined | Promise<string | undefined>; // starts it in a tab of its own (soon, when it waits on the board); a problem, if it can't
  stop(number: number): void; // hangs it up
}

export interface TricotTabOptions {
  url: string; // Tricot's address
  title?: string; // the board's, until the stream says otherwise
  answers?: Answers; // none: answering from here isn't possible (no board)
  threads?: ThreadsAccess; // none: the board's threads can't be read from here (no board)
  // The wordmark at the top: knitted up as the tab first shows, or whole at once (TRICOT_NO_ANIMATION=1);
  // none: the one-line header alone.
  wordmark?: 'knit' | 'whole';
}

// The number a key picks a row of a list with, 1 to 9: 0 for any other key.
const digitOf = (key: TabKey): number => (key.kind === 'text' && /^[1-9]$/.test(key.text) ? Number(key.text) : 0);

// The requests waiting from these agents, on this board or on none yet, oldest first.
export function waitingFrom(names: string[], live: BoardLive | undefined): Approval[] {
  if (!live) return [];
  return live.approvals.filter((a) => names.some((name) => samePerson(a.agent, name)) && (!a.on || a.on.board === live.board));
}

export class TricotTab {
  private readonly reader = new TabKeyReader();
  private readonly threads: ThreadsTab;
  private prompt: TabPrompt = { kind: 'keys' };
  private addChoices: AddChoice[] = [];
  private stopping: number | undefined; // the agent asked about
  private selectedId: string | undefined;
  private leaning: { id: string; on: ApprovalChoice } | undefined; // the answer highlighted for the request picked
  private admissionLeaning: { id: string; allow: boolean } | undefined; // and for the one asking to act for the person
  private denying: { id: string; reason: string } | undefined;
  private sending: { id: string; behavior: ApprovalReplyBehavior } | undefined;
  private answeredHere = new Set<string>(); // gone from here at once, as the stream catches up
  private note: { text: string; tone: Tone; until: number; chat?: boolean } | undefined; // `chat`: what a command typed in the chat did, shown there too
  private quitting = false;
  private admissionsLater = new Set<string>(); // left for now with Esc
  private admitting: string | undefined; // an answer to one is on its way
  private asking = false; // asking for this terminal to be let in
  private knitting: { since?: number } | undefined; // the wordmark's knitting: since when, once drawn; gone once it has played or been ended

  constructor(
    private readonly host: TabHost,
    private readonly options: TricotTabOptions,
  ) {
    if (options.wordmark === 'knit') this.knitting = {};
    this.threads = new ThreadsTab({
      access: options.threads,
      live: () => host.live(),
      now: () => host.now(),
      changed: () => host.changed(),
      agents: () => host.agents().map((a) => a.name),
      askSeat: () => void this.askSeat(),
      seatWords: () => (this.asking ? `Waiting for you to let this terminal in${options.answers?.seatCode ? `: code ${options.answers.seatCode}` : ''}.` : undefined),
      navigate: (command) => this.navigate(command),
      working: () => workingNow(host.agents(), host.live(), host.now()),
      open: (page) => host.open(page),
    });
    if (options.threads) this.threads.start();
  }

  private navigate(command: TabCommand): void {
    if (command === 'status') this.threads.hide();
    else if (command === 'threads') this.threads.list();
    else if (command === 'new') this.threads.start(true); // the stream, its line starting a new thread
    else {
      // What o, a, x and q do, where the person was: the chat as it was, or
      // this view when its / opened the line of commands.
      this.threads.closeCommands();
      this.note = undefined; // what was said last gives way, as it does to a key here
      this.act(command);
    }
  }

  // What o, a, x and q do here, and /open, /add, /stop and /quit wherever
  // they are typed: the list asked for shows at the foot of what shows, the
  // chat or this view, and its keys are the same in both.
  private act(command: 'open' | 'add' | 'stop' | 'quit'): void {
    switch (command) {
      case 'open':
        this.host.open();
        return this.say('Opened the board in your browser.', 'normal', true);
      case 'add':
        this.addChoices = this.host.choices();
        this.prompt = { kind: 'add', choices: this.addChoices.map((c) => ({ name: c.name, ...(c.note && { note: c.note }) })), at: Math.max(0, this.addChoices.findIndex((c) => !c.problem)) };
        return;
      case 'stop':
        this.prompt = { kind: 'stop', choices: this.running().map((a) => ({ number: a.number, name: a.name })), at: 0 };
        return;
      case 'quit':
        this.host.quit();
    }
  }

  // The requests the tab shows, oldest first.
  waiting(): Approval[] {
    const names = this.host.agents().map((a) => a.name);
    return waitingFrom(names, this.host.live()).filter((a) => !this.answeredHere.has(a.id));
  }

  get typing(): boolean {
    return this.denying !== undefined || (this.prompt.kind === 'keys' && this.threads.typing);
  }

  // The browser or terminal asking to act for the person that this terminal answers now.
  admission(): AdmissionView | undefined {
    return (this.host.live()?.admissions ?? []).find((a) => !this.admissionsLater.has(a.id));
  }

  // The browsers asking that this terminal can't answer, as it isn't let in: told of with no code. A terminal asking is
  // the person's own keypress (and this terminal's own, when it asks to be let in), so it is not said. Once this
  // terminal is let in its stream comes signed again, with the whole question, so none is said meanwhile.
  private sealedBrowsers(): SealedAdmissionView[] {
    if (this.options.answers?.seated) return [];
    return (this.host.live()?.sealedAdmissions ?? []).filter((a) => a.kind === 'browser' && !this.admissionsLater.has(a.id));
  }

  // What the tab's question of a browser asking to act for the person draws from (tabView.ts admissionRows): the one this
  // terminal answers, else one it can't.
  private asked(): Pick<TabView, 'admission' | 'sealedAdmission' | 'seat'> {
    const admission = this.admission();
    const sealed = admission ? undefined : this.sealedBrowsers()[0];
    const answers = this.options.answers;
    return {
      ...(admission && { admission: { ...admission, allow: this.allowingFor(admission), ...(this.admitting && { sending: true }) } }),
      ...(sealed && { sealedAdmission: sealed }),
      ...(answers && { seat: { seated: answers.seated, ...(answers.seatCode && { code: answers.seatCode }), ...(this.asking && { asking: true }) } }),
    };
  }

  // Whether the question is drawn as a box over the chat's line: the chat shows, nothing else has asked for the foot, and
  // the line is the stream's own, empty or with a message being typed (not a panel, a picker or a message chosen).
  private boxInChat(): boolean {
    return this.threads.showing && !this.quitting && this.prompt.kind === 'keys' && this.threads.line !== 'busy' && Boolean(this.admission() ?? this.sealedBrowsers()[0]);
  }

  // Whether the box takes its keys too: the line is empty. While a message is typed on it the box stays and says how to
  // get to them, and a letter of the message is never an answer.
  private askingInChat(): boolean {
    return this.boxInChat() && this.threads.line === 'free';
  }

  // The answer highlighted for a request: Deny until the arrows move it.
  private choiceFor(approval: Approval): ApprovalChoice {
    const on = this.leaning?.id === approval.id ? this.leaning.on : 'deny';
    return choicesOf(approval).includes(on) ? on : 'deny';
  }

  // Whether Yes is highlighted for an admission: No until the arrows move it.
  private allowingFor(admission: AdmissionView): boolean {
    return this.admissionLeaning?.id === admission.id && this.admissionLeaning.allow;
  }

  closing(): void {
    this.quitting = true;
    this.endKnitting();
  }

  // The tab out of sight, and in sight again: the chat's visit (threadsTab.ts left, back).
  left(): void {
    this.threads.left();
  }

  back(): void {
    this.threads.back();
  }

  // Ends the knitting, for good, the wordmark whole from then on: a key, leaving the tab, quitting.
  endKnitting(): void {
    this.knitting = undefined;
  }

  // The wordmark's rows, where the window has room for it (none: the one-line header). It knits
  // from the first time the tab is drawn; a window too small for it then ends the knitting too,
  // so it is whole when the window grows.
  private wordmark(cols: number, rows: number): Part[][] | undefined {
    if (!this.options.wordmark) return undefined;
    if (!wordmarkFits(cols, rows)) {
      this.endKnitting();
      return undefined;
    }
    const knitting = this.knitting;
    if (!knitting) return wordmarkRows();
    const now = this.host.now();
    knitting.since ??= now;
    if (now - knitting.since >= KNIT_MS) this.endKnitting();
    return wordmarkRows(now - knitting.since);
  }

  // How long until the wordmark needs drawing again, in ms: none once it is knitted.
  nextFrame(): number | undefined {
    if (this.knitting?.since === undefined) return undefined;
    return wordmarkNext(this.host.now() - this.knitting.since);
  }

  // ---- what it shows ---------------------------------------------------------------

  // Whether the time alone changes what the tab shows, for the host's tick to
  // draw it again: in chat, only once a time it says would change
  // (threadsTab.ts due), or once what a command said at its foot has had its
  // time; in the status view, each time.
  due(now: number): boolean {
    if (!this.threads.showing || this.quitting) return true;
    const said = this.note?.chat === true && this.note.until <= now;
    if (said) this.note = undefined;
    return said || this.threads.due(now);
  }

  // A link clicked (T36): the header's address opens the board, as /open
  // does (the board's own address, signed in), and a card a message names
  // its page on it; any other, as it is.
  link(url: string): void {
    if (url === this.options.url) this.host.open();
    else if (url.startsWith('#/')) this.host.open(url);
    else this.host.openLink?.(url);
  }

  // `colours`: how much colour the terminal draws, for the chat's yarn (homeView.ts).
  render(cols: number, rows: number, light = false, colours: Colours = '256'): TabFrame {
    const look: Look = { colours, light };
    if (this.threads.showing && !this.quitting) return this.renderChat(cols, rows, look);
    const now = this.host.now();
    const live = this.host.live();
    const waiting = this.settle();
    const selected = Math.max(0, waiting.findIndex((a) => a.id === this.selectedId));
    const showing = waiting[selected];
    const wordmark = this.wordmark(cols, rows);
    return renderTab(
      {
        title: live?.title ?? this.options.title,
        url: this.options.url,
        connected: live !== undefined,
        agents: this.host.agents().map((agent) => ({ number: agent.number, name: agent.name, doing: agentDoing(agent, live, now) })),
        approvals: waiting,
        selected,
        ...(showing && { choice: this.choiceFor(showing) }),
        ...(showing && this.sending?.id === showing.id && { sending: this.sending.behavior }),
        ...(showing && this.denying?.id === showing.id && { reason: this.denying.reason }),
        activity: live?.activity ?? [],
        ...this.asked(),
        prompt: this.prompt,
        ...(this.note && this.note.until > now && { note: { text: this.note.text, tone: this.note.tone } }),
        quitting: this.quitting,
        ...(wordmark && { wordmark }),
        now,
      },
      cols,
      rows,
      look,
    );
  }

  // The chat (threadsTab.ts) under the header. What a command typed there
  // did shows at its foot, above its keys (the chat's last row); the list or
  // question /add or /stop asks takes the place of those keys while it has
  // them, as at this view's foot. A window too short for it all loses its top rows first.
  private renderChat(cols: number, rows: number, look: Look): TabFrame {
    const live = this.host.live();
    const header = this.options.wordmark && rows >= 6 ? [...tabHeader({ title: live?.title ?? this.options.title, url: this.options.url, connected: live !== undefined, wordmark: this.wordmark(cols, rows) }, cols, rows - 4), []] : [];
    const { line: notice, keys: noticeKeys } = this.elsewhere(cols);
    const prefix: Part[][] = [...header, ...(notice && this.threads.typing && rows >= 5 ? [[[' '], ...noticeParts(notice, look)]] as Part[][] : [])];
    const said = this.note?.chat && this.note.until > this.host.now() ? noteRows(this.note, cols, look) : [];
    const room = rows - prefix.length - said.length;
    // A browser asking to act for the person, as a box just above the line, at most half the rows it has (its name, its
    // code and its keys always), kept while a message is typed; else the list or question /add or /stop asked, at the foot.
    const box = this.boxInChat() ? admissionFoot(admissionRows(this.asked(), cols, look, this.threads.line === 'typed'), Math.max(4, Math.floor(room / 2))) : undefined;
    const asked = this.prompt.kind === 'keys' ? [] : promptRows({ prompt: this.prompt }, Math.max(2, room), cols);
    const foot = [...said, ...asked].map((parts) => paint(parts, cols));
    const replaced = asked.length ? 1 : 0; // the chat's rows the list or question takes the place of: its keys
    const frame = this.threads.render(cols, Math.max(1, rows - prefix.length - foot.length + replaced), look.light, prefix.length > header.length ? undefined : noticeKeys, look.colours, box);
    const keysAt = frame.rows.length - 1;
    const drawn = prefix.map((parts) => paint(parts, cols));
    const lines = [...drawn.map((row) => row.line), ...frame.rows.slice(0, keysAt), ...foot.map((row) => row.line), ...frame.rows.slice(keysAt + replaced)];
    const plain = [...drawn.map((row) => row.plain), ...frame.plain.slice(0, keysAt), ...foot.map((row) => row.plain), ...frame.plain.slice(keysAt + replaced)];
    const chatLinks = frame.links ?? frame.rows.map(() => []);
    const links = [...drawn.map((row) => row.links), ...chatLinks.slice(0, keysAt), ...foot.map((row) => row.links), ...chatLinks.slice(keysAt + replaced)];
    // What a selection copies goes with its rows: the header's title and address, the chat's, and what a command said at its foot.
    const chatCopy = frame.copy ?? frame.rows.map(() => []);
    const copy = [...drawn.map((row) => row.copy), ...chatCopy.slice(0, keysAt), ...foot.map((row) => row.copy), ...chatCopy.slice(keysAt + replaced)];
    const cut = Math.max(0, lines.length - rows); // a window too short for it all: from the top
    const y = frame.cursor && !asked.length && !this.askingInChat() ? frame.cursor.y + prefix.length + (frame.cursor.y >= keysAt ? foot.length : 0) - cut : -1;
    return { rows: lines.slice(cut), plain: plain.slice(cut), links: links.slice(cut), copy: copy.slice(cut), ...(frame.cursor && y >= 0 && { cursor: { x: frame.cursor.x, y } }) };
  }

  // What waits on the person that the chat doesn't draw whole, for the pointer over it (`line`, while the stream's line has
  // the keys, in as many words as the width takes) or on the threads' last row (`keys`, a few words). The requests are
  // answered in /status. A browser asking to act for the person is drawn as a box over the chat's line, with its keys while the
  // line is empty and how to reach them while a message is typed, so the pointer doesn't name it; where the box isn't drawn (a
  // panel, a picker or a message chosen has the line) the pointer names it (its code, or that this terminal can't answer it)
  // and says to go to /status. Those this terminal can't answer count too.
  private elsewhere(cols: number): { line?: string; keys?: string } {
    const answerable = this.admission();
    const sealed = answerable ? [] : this.sealedBrowsers();
    const first = answerable ?? sealed[0];
    const here = first !== undefined && this.boxInChat(); // drawn whole over the line: not said here
    const others = (this.host.live()?.admissions ?? []).filter((a) => !this.admissionsLater.has(a.id)).length + sealed.length - (here ? 1 : 0);
    const count = this.waiting().length + others;
    if (!count) return {};
    const keys = `${count} waiting for your OK: /status`;
    if (!first || here) return { line: keys, keys };
    const who = answerable ? `${answerable.kind === 'terminal' ? 'terminal' : 'browser'} code ${answerable.code}` : "a browser asks, this terminal can't answer";
    const how = answerable ? '/status answers it' : '/status says how';
    const short = answerable ? who : 'a browser asks';
    const line = [`${count} waiting for your OK · ${who}: ${how}`, `${count} waiting · ${who}: /status`, `${count} waiting · ${short}: /status`].find((text) => columns(text) < cols) ?? keys;
    return { line, keys };
  }

  // The requests now, with the one picked still picked; a reason being typed
  // for one answered meanwhile (on the board) is let go, and says so.
  private settle(): Approval[] {
    const waiting = this.waiting();
    if (this.denying && !waiting.some((a) => a.id === this.denying!.id)) {
      this.denying = undefined;
      this.say('It was answered meanwhile, on the board or in its own terminal.', 'normal');
    }
    if (!waiting.some((a) => a.id === this.selectedId)) this.selectedId = waiting[0]?.id;
    return waiting;
  }

  // What the last key did, shown in this view; `inChat`: what a command or
  // its list did, shown at the chat's foot too while the chat shows. (What
  // else is said here, as of answers and seats, isn't the chat's.)
  private say(text: string, tone: Tone = 'normal', inChat = false): void {
    this.note = { text, tone, until: this.host.now() + NOTE_MS, ...(inChat && this.threads.showing && { chat: true }) };
    this.host.changed();
  }

  // ---- what is typed --------------------------------------------------------------------

  // A turn of the mouse's wheel (the host hands on every one, T30): it
  // scrolls the chat `lines`, up when positive; the status view has nothing to scroll.
  wheel(lines: number): void {
    if (this.quitting || !this.threads.showing) return;
    this.threads.wheel(lines);
    this.host.changed();
  }

  key(data: Buffer): void {
    this.endKnitting();
    for (const key of this.reader.read(data)) {
      // Keys typed fast come in one read: each is a key of its own, as what it does may change what the next does.
      if (key.kind === 'text') {
        const burst = [...key.text].length > 1; // several at once: typed on, or pasted, not a key pressed to answer
        for (const ch of key.text) this.one({ kind: 'text', text: ch }, burst);
      } else this.one(key);
    }
    this.host.changed();
  }

  private one(key: TabKey, burst = false): void {
    if (this.quitting) return;
    // A list or question asked has the keys, at the foot of the chat or of this view.
    switch (this.prompt.kind) {
      case 'add':
        return this.addKey(this.prompt, key);
      case 'stop':
        return this.stopKey(this.prompt, key);
      case 'confirm-stop':
        return this.confirmKey(this.prompt, key);
    }
    if (this.threads.showing) {
      if (this.note?.chat) this.note = undefined; // what a command said there gives way to the next key
      // A browser asking to act for the person takes its keys ahead of the chat's, while the line is empty.
      if (this.askingInChat() && !(burst && key.kind === 'text') && this.admissionKey(key, true)) return;
      return this.threads.key(key);
    }
    if (this.denying) return this.reasonKey(key);
    // The question's keys come before / and Esc, so Esc leaves it for now, as its hint says, and the next Esc goes to the chat.
    if (this.admissionKey(key)) return;
    if (this.options.threads) {
      if (key.kind === 'text' && key.text === '/') return this.threads.commands(true);
      if (key.kind === 'escape') return this.threads.chat();
    }
    const waiting = this.settle();
    const picked = waiting.find((a) => a.id === this.selectedId);
    if (key.kind === 'up' || key.kind === 'down') {
      if (waiting.length < 2) return;
      const at = waiting.findIndex((a) => a.id === this.selectedId);
      const next = (at + (key.kind === 'up' ? -1 : 1) + waiting.length) % waiting.length;
      this.selectedId = waiting[next].id;
      this.leaning = undefined;
      return;
    }
    if (picked && !picked.sealed && !this.sending && (key.kind === 'left' || key.kind === 'right' || key.kind === 'enter')) {
      this.note = undefined;
      const offered = choicesOf(picked);
      const at = offered.indexOf(this.choiceFor(picked));
      if (key.kind === 'enter') return this.decide(picked, offered[at]);
      this.leaning = { id: picked.id, on: offered[(at + (key.kind === 'left' ? -1 : 1) + offered.length) % offered.length] };
      return;
    }
    if (key.kind === 'interrupt') return this.say('Ctrl+C does nothing here: q quits, and closes every agent.');
    if (key.kind !== 'text') return;
    this.note = undefined; // what the last key did gives way to what this one does
    for (const ch of key.text) {
      switch (ch) {
        case 'y':
        case 's':
          if (!picked) return this.say('Nothing is waiting for your OK.');
          if (picked.sealed) {
            if (ch === 's') return this.say('Let this terminal answer for you first: y asks.');
            void this.askSeat();
            return;
          }
          return this.decide(picked, ch === 's' ? 'session' : 'allow');
        case 'l':
          if (!picked || picked.sealed || !questionsOf(picked)) return this.say('Only a question can be left to the terminal.');
          return this.decide(picked, 'terminal');
        case 'n':
          if (!picked) return this.say('Nothing is waiting for your OK.');
          if (picked.sealed) return this.say('Let this terminal answer for you first: y asks.');
          return this.decide(picked, 'deny');
        case 'o':
          return this.act('open');
        case 't':
          this.threads.list();
          return;
        case 'a':
          return this.act('add');
        case 'x':
          return this.act('stop');
        case 'q':
          return this.act('quit');
      }
    }
  }

  // Answers the request with one of its choices: a denial opens the line for its reason first.
  private decide(picked: Approval, choice: ApprovalChoice): void {
    if (choice === 'deny') {
      if (!this.sending) this.denying = { id: picked.id, reason: '' };
      return;
    }
    if (questionsOf(picked) && (choice === 'allow' || choice === 'session')) return this.say(`${picked.agent} asks you a question: answer it on the board, or press l to leave it to its terminal, n to deny it.`);
    if (choice === 'terminal') return void this.answer(picked, { behavior: 'terminal' });
    if (choice === 'session' && !picked.forSession?.length) return this.say('"Allow for this session" isn\'t offered for this one: y allows it once.');
    void this.answer(picked, { behavior: 'allow', ...(choice === 'session' && { session: true }) });
  }

  private running(): TabAgent[] {
    return this.host.agents().filter((a) => a.state !== 'ended' && !a.closing);
  }

  private reasonKey(key: TabKey): void {
    const denying = this.denying!;
    switch (key.kind) {
      case 'text':
      case 'paste': {
        const text = key.text.replace(/[\r\n\t]+/g, ' ').replace(/[\u0000-\u001f\u007f-\u009f]/g, '');
        denying.reason = [...(denying.reason + text)].slice(0, APPROVAL_REASON_LIMIT).join('');
        return;
      }
      case 'backspace':
        denying.reason = [...denying.reason].slice(0, -1).join('');
        return;
      case 'clear':
        denying.reason = '';
        return;
      case 'escape':
      case 'interrupt':
        this.denying = undefined;
        return;
      case 'enter': {
        const approval = this.settle().find((a) => a.id === denying.id);
        this.denying = undefined;
        if (approval) void this.answer(approval, { behavior: 'deny', ...(denying.reason.trim() && { reason: denying.reason.trim() }) });
        return;
      }
    }
  }

  // What a key does in a list: moves the highlight (↑ ↓ or k j, wrapping; Home
  // and End), gives the row Enter picks, or says to leave the list (Esc,
  // Ctrl+C). Any other key does nothing, so a slip leaves the list as it was.
  private listKey(list: { choices: unknown[]; at: number }, key: TabKey): number | 'cancel' | undefined {
    const count = list.choices.length;
    if (!count) return 'cancel'; // nothing to pick: any key goes back
    const text = key.kind === 'text' ? key.text : '';
    if (key.kind === 'up' || text === 'k') list.at = (list.at - 1 + count) % count;
    else if (key.kind === 'down' || text === 'j') list.at = (list.at + 1) % count;
    else if (key.kind === 'home') list.at = 0;
    else if (key.kind === 'end') list.at = count - 1;
    else if (key.kind === 'enter') return list.at;
    else if (key.kind === 'escape' || key.kind === 'interrupt') return 'cancel';
    return undefined;
  }

  private addKey(prompt: Extract<TabPrompt, { kind: 'add' }>, key: TabKey): void {
    const digit = digitOf(key);
    const row = digit && prompt.choices.length ? digit - 1 : this.listKey(prompt, key);
    if (row === 'cancel') this.prompt = { kind: 'keys' };
    const choice = typeof row === 'number' ? this.addChoices[row] : undefined;
    if (!choice) return;
    this.prompt = { kind: 'keys' };
    if (choice.problem) return this.say(choice.problem, 'alert', true);
    const inChat = this.threads.showing; // where it was picked: what is known later is said there
    const problem = this.host.add(choice.id);
    if (typeof problem === 'object') void problem.then((later) => later && this.say(later, 'alert', inChat));
    else if (problem) this.say(problem, 'alert', true);
  }

  private stopKey(prompt: Extract<TabPrompt, { kind: 'stop' }>, key: TabKey): void {
    const digit = digitOf(key);
    const row = digit && prompt.choices.length ? prompt.choices.findIndex((c) => c.number === digit) : this.listKey(prompt, key);
    if (row === 'cancel') this.prompt = { kind: 'keys' };
    const picked = typeof row === 'number' ? prompt.choices[row] : undefined;
    if (!picked) return;
    this.prompt = { kind: 'keys' };
    const agent = this.running().find((a) => a.number === picked.number);
    if (!agent) return;
    this.stopping = agent.number;
    this.prompt = { kind: 'confirm-stop', name: agent.name, yes: false };
  }

  // ← → move between Yes and No, Enter answers with the one highlighted, y and n
  // answer at once, Esc is No; any other key does nothing, so a slip leaves the question as it was.
  private confirmKey(prompt: Extract<TabPrompt, { kind: 'confirm-stop' }>, key: TabKey): void {
    const text = key.kind === 'text' ? key.text.toLowerCase() : '';
    if (key.kind === 'left' || key.kind === 'right') {
      prompt.yes = !prompt.yes;
      return;
    }
    const yes = text === 'y' || (key.kind === 'enter' && prompt.yes);
    const no = text === 'n' || (key.kind === 'enter' && !prompt.yes) || key.kind === 'escape' || key.kind === 'interrupt';
    if (!yes && !no) return;
    this.prompt = { kind: 'keys' };
    const agent = this.running().find((a) => a.number === this.stopping);
    this.stopping = undefined;
    if (!agent) return;
    if (yes) {
      this.host.stop(agent.number);
      this.say(`Stopped ${agent.name}.`, 'normal', true);
    } else this.say(`${agent.name} keeps running.`, 'normal', true);
  }

  // ---- letting in ----------------------------------------------------------------------

  // ← → move between Yes and No, Enter answers with the one highlighted (No
  // to begin with), y and n answer at once, Esc leaves it for now (it still
  // shows on the board); the tab's other keys do what they always do. For a
  // browser this terminal can't answer, y asks for this terminal to be let in
  // and Esc leaves it for now; the rest are the view's own. In the chat (`inChat`)
  // only a lower-case y or n answers, so the first letter of a sentence isn't one,
  // nor are letters that come several at once (`one`'s `burst`).
  private admissionKey(key: TabKey, inChat = false): boolean {
    const answerable = this.admission();
    const sealed = answerable ? undefined : this.sealedBrowsers()[0];
    const asking = answerable ?? sealed;
    if (!asking) return false;
    if (this.admitting) return true;
    if (key.kind === 'escape') {
      this.admissionsLater.add(asking.id);
      this.say(answerable ? 'Left for now: it waits on the board until it lapses.' : 'Left for now: it waits on the board until it lapses, and this terminal still can\'t answer it.', 'normal', true);
      return true;
    }
    const text = key.kind === 'text' ? (inChat ? key.text : key.text.toLowerCase()) : '';
    if (!answerable) {
      if (text !== 'y') return false;
      void this.askSeat();
      return true;
    }
    if (key.kind === 'left' || key.kind === 'right') {
      this.admissionLeaning = { id: answerable.id, allow: !this.allowingFor(answerable) };
      return true;
    }
    if (key.kind !== 'enter' && text !== 'y' && text !== 'n') return false;
    void this.admit(answerable, key.kind === 'enter' ? this.allowingFor(answerable) : text === 'y');
    return true;
  }

  // Sends the answer. The question is gone from here once it worked, or once the board says it is gone (it lapsed, or
  // was answered meanwhile); any other refusal leaves it shown, with why, to answer again, and one that says this
  // terminal isn't let in asks for it to be, as answering a request does.
  private async admit(admission: AdmissionView, allow: boolean): Promise<void> {
    if (!this.options.answers) return this.say('Answering from here needs the board, which this terminal is not connected to.', 'alert', true);
    this.admitting = admission.id;
    this.host.changed();
    const outcome = await this.options.answers.admit(admission.id, allow);
    this.admitting = undefined;
    const what = admission.kind === 'terminal' ? 'That terminal' : admission.label;
    if (outcome.ok || outcome.gone) {
      this.admissionsLater.add(admission.id); // gone from here at once, as the stream catches up
      setTimeout(() => this.admissionsLater.delete(admission.id), 300_000).unref?.();
    }
    if (outcome.ok) this.say(allow ? `${what} acts for you now.` : `Denied: ${what} doesn't act for you.`, allow ? 'normal' : 'alert', true);
    else if (outcome.gone) this.say(outcome.error, 'normal', true);
    else {
      this.say(outcome.error, 'alert', true);
      if (outcome.needsSeat) void this.askSeat();
    }
  }

  // Asks for this terminal to be let in, so it can read and answer what agents ask.
  private async askSeat(): Promise<void> {
    const answers = this.options.answers;
    if (!answers) return this.say('Answering from here needs the board, which this terminal is not connected to: answer on the board.', 'alert', true);
    if (this.asking) return;
    this.asking = true;
    this.host.changed();
    const asked = await answers.askSeat();
    if (!asked.ok) {
      this.asking = false;
      return this.say(asked.error, 'alert', true);
    }
    this.host.changed();
    const end = await answers.seatEnded();
    this.asking = false;
    if (end === 'admitted') this.say('This terminal answers for you now, until it closes.', 'normal', true);
    else if (end === 'denied') this.say('That was denied in the browser: this terminal still can\'t answer.', 'alert', true);
    else if (end === 'expired') this.say('Nobody allowed it in time: y asks again.', 'alert', true);
    else this.host.changed();
  }

  // ---- answering ----------------------------------------------------------------------

  private async answer(approval: Approval, reply: ApprovalReply): Promise<void> {
    if (this.sending) return;
    if (!this.options.answers) return this.say('Answering from here needs the board, which this terminal is not connected to: answer on the board.', 'alert');
    this.sending = { id: approval.id, behavior: reply.behavior };
    this.host.changed();
    const outcome = await this.options.answers.answer(approval.id, reply);
    this.sending = undefined;
    const who = approval.agent;
    if (!outcome.ok && outcome.needsSeat) {
      this.say(outcome.error, 'alert');
      void this.askSeat();
      return;
    }
    if (outcome.ok) {
      this.answeredHere.add(approval.id);
      const done =
        reply.behavior === 'deny'
          ? `Denied: ${who} ${reply.reason ? 'reads your reason' : 'is told you said no'}.`
          : reply.behavior === 'terminal'
            ? `Left to the terminal: ${who} asks there.`
            : reply.session
              ? `Allowed for this session: ${who} goes ahead.`
              : `Allowed: ${who} goes ahead.`;
      this.say(done);
    } else {
      if (outcome.gone) this.answeredHere.add(approval.id);
      this.say(outcome.gone ? outcome.error : `Your answer to ${who} didn't go through: ${outcome.error}`, outcome.gone ? 'normal' : 'alert');
    }
    // Forgotten after a while: an id is never shown twice, and the set stays small.
    setTimeout(() => this.answeredHere.delete(approval.id), 120_000).unref?.();
  }
}
