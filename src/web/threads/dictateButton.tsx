import { useEffect, useRef, type RefObject } from 'react';
import { Icon } from '../shared/components';
import { DICTATION_DOWNLOAD, DICTATION_LANGUAGE, onAMac, type Dictation } from '../shared/dictation';
import { useDismiss } from '../shared/hooks';
import { OnTop, usePlace } from '../shared/onTop';

// The microphone in the chat bar, between who's listening and Send: it dictates
// into the field (shared/dictation.ts keeps the rule: on this computer only,
// where the browser promises it, and in Safari, which can't promise, only
// after the person's one OK that says where the audio may go). It is drawn in
// every browser; where the browser has neither way, the note it opens says so
// and what to use instead. The notes (the ask to download English first, the
// download going on, Safari's ask, the browser with neither way, the one that
// can't do English on this computer, a refusal) are one small popover over it,
// drawn on top (shared/onTop.tsx) so the bar and the dock don't cover it. Each
// says what the person can do, in plain words, never how a browser works; the
// first line is the lead and a second one is quieter (chatBar.css). A refusal
// is announced as it appears; the button keeps one name, "Dictate", and
// `aria-pressed` says whether it listens.

const MAC_DICTATION = 'Your Mac can still type what you say: click in the box, then press 🎤 or choose Edit › Start Dictation.';

export function DictateButton({ dictation, field }: { dictation: Dictation; field: RefObject<HTMLInputElement | null> }) {
  const { listening, busy, note, toggle, download, allow, dismiss } = dictation;
  const root = useRef<HTMLSpanElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const place = usePlace(Boolean(note), button, pop, { side: 'above', align: 'end', gap: 10 });
  // Escape and a press outside put the note away.
  useDismiss(Boolean(note), dismiss, root);
  // Listening, the words go into the field, and Escape and the keys are the field's.
  useEffect(() => {
    if (listening) field.current?.focus();
  }, [listening, field]);
  const asking = note?.kind === 'download' || note?.kind === 'safari';
  // A refusal or an error is announced as it appears, as the bar's own are (chat-error).
  const refusal = note?.kind === 'local' || note?.kind === 'device' || note?.kind === 'error';
  // A press in the note puts it away or changes it, and the button pressed goes with it:
  // focus goes back to the mic (a start that listens moves it to the field, above).
  const fromNote = (act: () => void) => () => {
    act();
    button.current?.focus();
  };
  return (
    <span className="chat-dictate" ref={root}>
      <button
        ref={button}
        type="button"
        className={`chat-mic${listening ? ' is-listening' : ''}${busy ? ' is-busy' : ''}`}
        onClick={toggle}
        aria-label="Dictate"
        aria-pressed={listening}
        aria-busy={busy || undefined}
        aria-haspopup={asking ? 'dialog' : undefined}
        title={listening ? 'Stop dictating' : 'Dictate: talk instead of typing'}
      >
        <Icon name="mic" />
      </button>
      {note && (
        <OnTop from={root}>
          <div
            ref={pop}
            className="dictate-pop"
            style={place}
            role={asking ? 'dialog' : refusal ? 'alert' : 'status'}
            aria-label={note.kind === 'download' ? `Download ${DICTATION_LANGUAGE} for dictation` : note.kind === 'safari' ? 'Use the microphone for dictation' : undefined}
          >
            {note.kind === 'download' && (
              <>
                <p>
                  Talk instead of typing. Your browser first needs to download {DICTATION_LANGUAGE} ({DICTATION_DOWNLOAD}, just once).
                </p>
                <p>What you say stays on this computer.</p>
                <div className="dictate-actions">
                  <button type="button" className="btn btn-primary btn-small" autoFocus onClick={fromNote(download)}>
                    Download
                  </button>
                  <button type="button" className="btn btn-quiet btn-small" onClick={fromNote(dismiss)}>
                    Not now
                  </button>
                </div>
              </>
            )}
            {note.kind === 'safari' && (
              <>
                <p>Talk instead of typing.</p>
                <p>
                  {onAMac()
                    ? "Safari turns what you say into text on your Mac when it can, and sends it to Apple when it can't. macOS will ask once to allow it."
                    : "Safari turns what you say into text on your device when it can, and sends it to Apple when it can't."}
                </p>
                <div className="dictate-actions">
                  <button type="button" className="btn btn-primary btn-small" autoFocus onClick={fromNote(allow)}>
                    Use the mic
                  </button>
                  <button type="button" className="btn btn-quiet btn-small" onClick={fromNote(dismiss)}>
                    Not now
                  </button>
                </div>
              </>
            )}
            {note.kind === 'downloading' && (
              <p>
                {busy
                  ? `Downloading ${DICTATION_LANGUAGE}… The mic turns on as soon as it's done.`
                  : `Your browser is still downloading ${DICTATION_LANGUAGE}. Try the mic again in a minute.`}
              </p>
            )}
            {note.kind === 'local' && (
              <>
                <p>The mic doesn't work in this browser yet.</p>
                <p>{onAMac() ? MAC_DICTATION : 'To talk instead of typing, open Tricot in Chrome or Edge 139 or later, or in Firefox 160 or later.'}</p>
              </>
            )}
            {note.kind === 'device' && (
              <>
                <p>Your browser can't turn English speech into text on this computer, so the mic stays off.</p>
                <p>{onAMac() ? MAC_DICTATION : "Tricot won't send your voice to a server instead."}</p>
              </>
            )}
            {note.kind === 'error' && <p>{note.text}</p>}
          </div>
        </OnTop>
      )}
    </span>
  );
}
