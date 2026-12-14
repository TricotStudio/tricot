import { useCallback, useEffect, useRef, useState } from 'react';

// Dictation into a field, on this computer only. The browser's speech
// recognition sends the audio to its maker's servers unless it is told to
// keep it local (Chrome to Google, Edge to Microsoft, Safari to Apple), so
// nothing here starts recognising until the browser has said it can do it
// on-device for English: `SpeechRecognition.available()` with
// `processLocally`, which Chrome 139 and Firefox 160 have. Without that
// static method (Safari, Edge, Brave) there is no promise to rely on, and
// the answer is `local`: the browser can't keep it local. Features are
// detected, never the browser by its name. English only: the one pack a
// person downloads, whatever the page's language.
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
  | { kind: 'error'; text: string };

interface Options {
  langs: string[];
  processLocally: boolean;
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
  processLocally: boolean;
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

const OPTIONS: Options = { langs: [DICTATION_LANG], processLocally: true };

async function availability(api: RecognitionClass): Promise<Availability> {
  try {
    const status = await api.available!(OPTIONS);
    return status === 'available' || status === 'downloadable' || status === 'downloading' ? status : 'unavailable';
  } catch {
    return 'unavailable';
  }
}

// Whether this is a Mac, which has Dictation of its own (Fn twice).
export function onAMac(): boolean {
  return typeof navigator !== 'undefined' && /Mac/.test(navigator.platform);
}

const DENIED = "Tricot can't use the microphone. Allow it for this page in your browser's site settings, then try again.";
const PACK = "The browser couldn't use the English pack on this computer. Try again in a moment.";

function say(error: string): string {
  if (error === 'not-allowed') return DENIED;
  if (error === 'audio-capture') return 'No microphone was found on this computer.';
  return `Dictation stopped (the browser said: ${error}). Try again in a moment.`;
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
    else if (state === 'unavailable') setNote({ kind: 'local' });
    else if (state === 'downloading') setNote({ kind: 'downloading' });
    else setNote({ kind: 'error', text: PACK });
  }, []);

  const begin = useCallback(
    (api: RecognitionClass) => {
      detach();
      const rec = new api();
      // Always, on every instance: the page's one promise about the audio.
      rec.processLocally = true;
      if (rec.processLocally !== true) return setNote({ kind: 'local' });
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
        if (error === 'language-not-supported' || error === 'service-not-allowed') void missing(api, mine);
        else setNote({ kind: 'error', text: say(error) });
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
        return setNote({ kind: 'error', text: "Dictation couldn't start. Try again in a moment." });
      }
      setNote(null);
      setListening(true);
    },
    [detach, missing],
  );

  const toggle = useCallback(() => {
    if (run.current && !run.current.closing) return stop();
    if (busy) return;
    if (note && note.kind !== 'error') return setNote(null); // the mic again puts the note away
    const mine = ++turn.current;
    setNote(null);
    const api = localRecognition();
    if (!api) return setNote({ kind: 'local' });
    setBusy(true);
    void availability(api).then((state) => {
      if (turn.current !== mine) return;
      setBusy(false);
      if (state === 'available') begin(api);
      else if (state === 'downloadable') setNote({ kind: 'download' });
      else if (state === 'downloading') setNote({ kind: 'downloading' });
      else setNote({ kind: 'local' });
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
      setNote({ kind: 'error', text: "The browser couldn't download English for dictation. Try again in a moment." });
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
      else setNote({ kind: 'error', text: PACK });
    }, failed);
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

  return { listening, busy, note, toggle, stop, halt, download, dismiss };
}
