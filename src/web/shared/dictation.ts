import { useCallback, useEffect, useRef, useState } from 'react';

// Dictation into a field. There are two ways the browser may do it, and the
// page starts neither until it knows which one this is.
//
// On this computer only: the browser's speech recognition sends the audio to
// its maker's servers unless it is told to keep it local (Chrome to Google,
// Edge to Microsoft), so Tricot starts it only when the browser has said it can
// do it on-device for English: `SpeechRecognition.available()` with
// `processLocally`, which Chrome 139 and Firefox 160 have. That is a feature,
// detected as one. It asks at the `dictation` quality, the level for talking
// on and on (the default, `command`, is for short phrases).
//
// Safari's own, after the person's one OK: Safari has no `available` and no
// `processLocally`, so it can't make that promise. WebKit's rule is known,
// though: it recognises on the device when the device can do the language, and
// otherwise sends the audio to Apple. The person is told so once and says yes
// (`allow`), and Tricot remembers it (`tricot:dictation-safari-ok`). Only
// Apple's WebKit gets this (`safariRecognition`); any other browser without
// `available` (older Chrome, Edge, Brave) has no known rule and still gets the
// `local` note, and never starts.
//
// English only in both: whatever the page's language.
//
// It writes into the field through its own `value` and `onValue`: what was
// there when it began stays, the dictated words follow after a space, words
// still being worked out show as they come and are replaced by the final
// ones. It lets go (keeping the field as it is) when the field is changed by
// anyone but it, and `halt` lets go at once, for a send that is about to
// clear the field, so no late result refills it.

export const DICTATION_LANG = 'en-US';
export const DICTATION_LANGUAGE = 'English'; // what the person is told it is
export const DICTATION_DOWNLOAD = 'about 60 MB';

// What the person is told, when something needs saying.
export type DictationNote =
  | { kind: 'download' } // the pack isn't here: asks before it downloads
  | { kind: 'downloading' } // it is being downloaded, by us or already
  | { kind: 'local' } // the browser can't keep the audio on the computer
  | { kind: 'device' } // the browser can, but says this computer can't do English on the device
  | { kind: 'safari' } // Safari's own recognition: asks once, saying where the audio may go
  | { kind: 'error'; text: string };

interface Options {
  langs: string[];
  processLocally: boolean;
  quality: 'command' | 'dictation' | 'conversation'; // `command` when left out
}
type Availability = 'available' | 'downloadable' | 'downloading' | 'unavailable';

// What of the Web Speech API this uses (lib.dom has no stable types for it).
interface Result {
  readonly length: number;
  readonly isFinal: boolean;
  readonly [index: number]: { readonly transcript: string };
}
interface ResultEvent {
  readonly results: { readonly length: number; readonly [index: number]: Result };
}
interface Recognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  processLocally?: boolean; // Safari has none
  onresult: ((event: ResultEvent) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}
interface RecognitionClass {
  new (): Recognition;
  available?: (options: Options) => Promise<Availability>;
  install?: (options: Options) => Promise<boolean>;
}

// The browser's recognition that can promise to keep the audio local, or
// none: it has the static `available` that tells whether the pack is here,
// and a `processLocally` to ask for.
function localRecognition(): RecognitionClass | undefined {
  const w = window as unknown as { SpeechRecognition?: RecognitionClass; webkitSpeechRecognition?: RecognitionClass };
  return [w.SpeechRecognition, w.webkitSpeechRecognition].find((api) => typeof api?.available === 'function' && 'processLocally' in api.prototype);
}

// Apple's WebKit, which can't promise what `localRecognition` needs: it has
// `webkitSpeechRecognition` and no `available`, and no `processLocally`. The
// vendor is read here, and nowhere else, because the engine decides where the
// audio goes and only WebKit's rule is known (on the device when the device can
// do the language, else Apple's servers): another browser with no `available`
// (older Chrome, Edge, Brave) sends it to its maker with no such rule, and
// would pass a check for the missing method alone. They say 'Google Inc.' (all
// of them), '' (Firefox) or their own; WebKit says this on every Apple device.
const APPLE_VENDOR = 'Apple Computer, Inc.';
export function safariRecognition(): RecognitionClass | undefined {
  if (typeof navigator === 'undefined' || navigator.vendor !== APPLE_VENDOR) return undefined;
  const api = (window as unknown as { webkitSpeechRecognition?: RecognitionClass }).webkitSpeechRecognition;
  return typeof api === 'function' && typeof api.available !== 'function' ? api : undefined;
}

// Whether the person has said yes to Safari's recognition, for good where the
// page can keep it (localStorage) and for the page's life where it can't (a
// browser that refuses storage).
const SAFARI_OK_KEY = 'tricot:dictation-safari-ok';
let safariOkHere = false;
function safariOk(): boolean {
  if (safariOkHere) return true;
  try {
    return localStorage.getItem(SAFARI_OK_KEY) === '1';
  } catch {
    return false;
  }
}
function rememberSafariOk(): void {
  safariOkHere = true;
  try {
    localStorage.setItem(SAFARI_OK_KEY, '1');
  } catch {
    // Kept for this page's life, above.
  }
}

const OPTIONS: Options = { langs: [DICTATION_LANG], processLocally: true, quality: 'dictation' };

async function availability(api: RecognitionClass): Promise<Availability> {
  try {
    const status = await api.available!(OPTIONS);
    return status === 'available' || status === 'downloadable' || status === 'downloading' ? status : 'unavailable';
  } catch {
    return 'unavailable';
  }
}

// Whether this is a Mac, which has Dictation of its own (the 🎤 key, or Edit › Start Dictation).
// An iPad that asks for desktop sites says it is a Mac too, but has a touch screen.
export function onAMac(): boolean {
  return typeof navigator !== 'undefined' && /Mac/.test(navigator.platform) && !(navigator.maxTouchPoints > 1);
}

// What the person is told of a failure says what they can do, never how the
// browser works: the browser's own error code for any other one goes only to
// the console.
const DENIED = "Tricot needs your OK to use the microphone. Allow it in your browser's settings for this site, then try again.";
const DENIED_IN_SAFARI =
  'Safari needs your OK to use the microphone and speech recognition. Allow them for this site in Safari › Settings › Websites, and in System Settings › Privacy & Security, then try again.';
const DICTATION_OFF = 'Turn on Dictation in System Settings › Keyboard, then try again.'; // Safari's recognizer is the Mac's
const NO_MIC = "Tricot can't find a microphone. Connect one and try again.";
const STOPPED = 'Dictation stopped. Try again.';
const COULDNT_START = "Dictation couldn't start. Try again in a moment."; // also when the pack isn't usable after all
const NOT_DOWNLOADED = `${DICTATION_LANGUAGE} didn't finish downloading. Try again in a moment.`;

function say(error: string, inSafari: boolean): string {
  if (error === 'not-allowed') return inSafari ? DENIED_IN_SAFARI : DENIED;
  if (error === 'service-not-allowed' && inSafari) return DICTATION_OFF;
  if (error === 'audio-capture') return NO_MIC;
  console.warn('Dictation stopped, the browser said:', error);
  return STOPPED;
}

// The field with `said` after it, a space between.
function after(base: string, said: string): string {
  if (!said) return base;
  return base && !/\s$/.test(base) ? `${base} ${said}` : base + said;
}

interface Run {
  rec: Recognition;
  base: string; // what the field held before
  wrote: string[]; // what it wrote since the field last showed it, to tell its own writing from an edit
  closing: boolean; // asked to stop, its last words still to come
}

export interface Dictation {
  listening: boolean;
  busy: boolean; // asking the browser, or it is downloading
  note: DictationNote | null;
  toggle: () => void; // the mic: starts, or stops what is listening
  stop: () => void; // stops listening, and takes the last words it has
  halt: () => void; // stops at once and takes no more words: before the field is cleared
  download: () => void; // yes, to the ask; from the press of its button
  allow: () => void; // yes, to Safari's ask; from the press of its button
  dismiss: () => void; // the note, put away
}

export function useDictation(value: string, onValue: (value: string) => void): Dictation {
  const [listening, setListening] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<DictationNote | null>(null);
  const now = useRef({ value, onValue });
  now.current = { value, onValue };
  const run = useRef<Run | null>(null);
  // Each start, stop and dismiss makes the ones still waiting on the browser stale.
  const turn = useRef(0);
  const installed = useRef(false);

  const detach = useCallback(() => {
    const r = run.current;
    run.current = null;
    if (!r) return;
    r.rec.onresult = r.rec.onerror = r.rec.onend = null;
    try {
      r.rec.abort();
    } catch {
      // Already over.
    }
  }, []);

  const halt = useCallback(() => {
    turn.current++;
    detach();
    setListening(false);
    setBusy(false);
  }, [detach]);

  const stop = useCallback(() => {
    const r = run.current;
    if (!r || r.closing) return;
    r.closing = true;
    setListening(false);
    try {
      r.rec.stop(); // its last words still arrive, until it ends
    } catch {
      return halt();
    }
    // Ends by itself; if it never does, it is let go.
    setTimeout(() => run.current === r && halt(), 4000);
  }, [halt]);

  // The browser said the pack isn't there as it began: asked again where it
  // stands. Asks to download if it can, unless that was just done.
  const missing = useCallback(async (api: RecognitionClass, mine: number) => {
    const state = await availability(api);
    if (turn.current !== mine) return;
    if (state === 'downloadable' && !installed.current) setNote({ kind: 'download' });
    else if (state === 'unavailable') setNote({ kind: 'device' });
    else if (state === 'downloading') setNote({ kind: 'downloading' });
    else setNote({ kind: 'error', text: COULDNT_START });
  }, []);

  // Starts listening. `inSafari`: Safari's own recognition, which the person has said yes to and
  // which has no `processLocally`; anywhere else it is the on-device kind, never without it.
  const begin = useCallback(
    (api: RecognitionClass, inSafari = false) => {
      detach();
      const rec = new api();
      if (!inSafari) {
        // Always, on every instance: the page's one promise about the audio.
        rec.processLocally = true;
        if (rec.processLocally !== true) return setNote({ kind: 'local' });
      }
      rec.continuous = true;
      rec.interimResults = true;
      rec.lang = DICTATION_LANG;
      const base = now.current.value;
      const r: Run = { rec, base, wrote: [base], closing: false };
      const mine = turn.current;
      run.current = r;
      rec.onresult = (event) => {
        if (run.current !== r) return;
        const said: string[] = [];
        for (let i = 0; i < event.results.length; i++) said.push(event.results[i][0]?.transcript.trim() ?? '');
        const next = after(base, said.filter(Boolean).join(' '));
        if (next === r.wrote[r.wrote.length - 1]) return;
        r.wrote.push(next);
        now.current.onValue(next);
      };
      rec.onerror = (event) => {
        if (run.current !== r) return;
        const error = event.error;
        if (error === 'no-speech' || error === 'aborted') return; // ends on its own, quietly
        // Safari has no `available` to ask: it says what it can do, in a sentence.
        if (!inSafari && (error === 'language-not-supported' || error === 'service-not-allowed')) void missing(api, mine);
        else setNote({ kind: 'error', text: say(error, inSafari) });
      };
      rec.onend = () => {
        if (run.current !== r) return;
        run.current = null;
        setListening(false);
      };
      try {
        rec.start();
      } catch {
        run.current = null;
        return setNote({ kind: 'error', text: COULDNT_START });
      }
      setNote(null);
      setListening(true);
    },
    [detach, missing],
  );

  const toggle = useCallback(() => {
    // Stopping, its last words still to come: a press then would cut them off and start again.
    if (run.current?.closing) return;
    if (run.current) return stop();
    if (busy) return;
    if (note && note.kind !== 'error') return setNote(null); // the mic again puts the note away
    const mine = ++turn.current;
    setNote(null);
    const api = localRecognition();
    if (!api) {
      const safari = safariRecognition();
      if (!safari) return setNote({ kind: 'local' });
      // Safari: asks once, then starts at the press (it has no pack and nothing to wait for).
      return safariOk() ? begin(safari, true) : setNote({ kind: 'safari' });
    }
    setBusy(true);
    void availability(api).then((state) => {
      if (turn.current !== mine) return;
      setBusy(false);
      if (state === 'available') begin(api);
      else if (state === 'downloadable') setNote({ kind: 'download' });
      else if (state === 'downloading') setNote({ kind: 'downloading' });
      else setNote({ kind: 'device' });
    });
  }, [begin, busy, note, stop]);

  // Called from the press of the ask's button: a download needs that press.
  const download = useCallback(() => {
    const api = localRecognition();
    if (!api?.install) return setNote({ kind: 'local' });
    const mine = ++turn.current;
    setNote({ kind: 'downloading' });
    setBusy(true);
    const failed = () => {
      if (turn.current !== mine) return; // put away meanwhile
      setBusy(false);
      setNote({ kind: 'error', text: NOT_DOWNLOADED });
    };
    let done: Promise<boolean>;
    try {
      done = api.install(OPTIONS);
    } catch {
      done = Promise.reject(new Error('install'));
    }
    done.then(async (ok) => {
      if (!ok) return failed();
      installed.current = true;
      // Listens only once the browser says the pack is there to keep it local. Put away meanwhile
      // (Esc, a send), it doesn't start: the pack is there for the next time.
      const state = await availability(api);
      if (turn.current !== mine) return;
      setBusy(false);
      if (state === 'available') begin(api);
      else setNote({ kind: 'error', text: COULDNT_START });
    }, failed);
  }, [begin]);

  // Called from the press of the ask's button: the first start needs that press.
  const allow = useCallback(() => {
    const api = safariRecognition();
    if (!api) return setNote({ kind: 'local' });
    turn.current++;
    rememberSafariOk();
    begin(api, true);
  }, [begin]);

  const dismiss = useCallback(() => {
    if (!run.current) turn.current++;
    setNote(null);
    setBusy(false);
  }, []);

  // The field changed by anyone but us (a key, a paste, a pick from the @
  // list, a thread swapped in): it lets go, and the field stays as it is.
  useEffect(() => {
    const r = run.current;
    if (!r) return;
    const at = r.wrote.lastIndexOf(value);
    if (at === -1) halt();
    else r.wrote = r.wrote.slice(at);
  }, [value, halt]);

  useEffect(() => halt, [halt]);

  return { listening, busy, note, toggle, stop, halt, download, allow, dismiss };
}
