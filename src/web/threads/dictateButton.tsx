import { useEffect, useRef, type RefObject } from 'react';
import { Icon } from '../shared/components';
import { DICTATION_DOWNLOAD, DICTATION_LANGUAGE, onAMac, type Dictation } from '../shared/dictation';
import { useDismiss } from '../shared/hooks';
import { OnTop, usePlace } from '../shared/onTop';

// The microphone in the chat bar, between who's listening and Send: it dictates
// into the field, on this computer only (shared/dictation.ts keeps that
// promise). It is drawn in every browser; where the browser can't keep the
// audio local, the note it opens says so and what to use instead. The notes
// (the ask to download English first, the download going on, the browser that
// can't keep it local, a refusal) are one small popover over it, drawn on top
// (shared/onTop.tsx) so the bar and the dock don't cover it.

export function DictateButton({ dictation, field }: { dictation: Dictation; field: RefObject<HTMLInputElement | null> }) {
  const { listening, busy, note, toggle, download, dismiss } = dictation;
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
  const label = listening ? 'Stop dictating' : 'Dictate';
  return (
    <span className="chat-dictate" ref={root}>
      <button
        ref={button}
        type="button"
        className={`chat-mic${listening ? ' is-listening' : ''}${busy ? ' is-busy' : ''}`}
        onClick={toggle}
        aria-label={label}
        aria-pressed={listening}
        aria-busy={busy || undefined}
        aria-haspopup={note ? 'dialog' : undefined}
        title={label}
      >
        <Icon name="mic" />
      </button>
      {note && (
        <OnTop from={root}>
          <div
            ref={pop}
            className="dictate-pop"
            style={place}
            role={note.kind === 'download' ? 'dialog' : 'status'}
            aria-label={note.kind === 'download' ? `Download ${DICTATION_LANGUAGE} for dictation` : undefined}
          >
            {note.kind === 'download' && (
              <>
                <p>
                  Dictation runs on this computer, so nothing you say leaves it. Your browser needs to download {DICTATION_LANGUAGE} first, {DICTATION_DOWNLOAD}, once.
                </p>
                <div className="dictate-actions">
                  <button type="button" className="btn btn-primary btn-small" autoFocus onClick={download}>
                    Download
                  </button>
                  <button type="button" className="btn btn-quiet btn-small" onClick={dismiss}>
                    Not now
                  </button>
                </div>
              </>
            )}
            {note.kind === 'downloading' && (
              <p>
                {busy
                  ? `Downloading ${DICTATION_LANGUAGE} for dictation, ${DICTATION_DOWNLOAD}, once. Dictation starts when it is done.`
                  : `Your browser is still downloading ${DICTATION_LANGUAGE} for dictation. Try the microphone again in a moment.`}
              </p>
            )}
            {note.kind === 'local' && (
              <>
                <p>This browser would send your voice to its maker's servers to turn it into text, so Tricot doesn't use it.</p>
                <p>{onAMac() ? "Press Fn twice (or 🎤) to use the Mac's own Dictation, which stays on your Mac." : 'Chrome and Firefox can dictate here on this computer.'}</p>
              </>
            )}
            {note.kind === 'error' && <p>{note.text}</p>}
          </div>
        </OnTop>
      )}
    </span>
  );
}
