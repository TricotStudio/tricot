import { useCallback, useMemo, useSyncExternalStore } from 'react';
import { IMAGE_TYPES } from '../../core/blocks/image/check';
import { routes, routeUrl } from '../../core/routes';
import { LIMITS } from '../../core/schemas/limits';
import { api } from '../shared/api';
import { Icon } from '../shared/components';

// Pictures a person sends with a message (ThreadMessage.images): a screenshot
// pasted into the chat bar, or a picture dropped on it, uploads at once as an
// asset of the board (POST /api/assets, which makes no block) and waits in
// the bar as a small chip, its ✕ taking it back, while they write. The send
// carries the assets' ids with the words (send.ts), which stay required, and
// the message draws its pictures under its text (MessagePictures), each
// opening the picture whole in a new tab. Only a bar whose send carries them
// is given pictures (chatBar.tsx `pictures`): elsewhere a paste stays the
// field's, so nothing pasted is lost unseen.

// At most this many go with one message, as the server takes.
export const MESSAGE_PICTURES = LIMITS.messageImages;
const MAX_BYTES = 8 * 1024 * 1024; // as the server stores (core/blocks/image/check.ts)
const TYPES: readonly string[] = Object.values(IMAGE_TYPES);

export interface Picture {
  key: string; // what its chip is drawn under
  assetId?: string; // the board's asset, once uploaded: none while it uploads
  preview?: string; // a small copy of the file pasted, drawn in its chip: a data: URL, as the page draws no blob: (server/headers.ts)
}

// A bar's pictures and how to change them. A change is a function of the
// pictures as they are then, as an upload ends after the bar has moved on.
export interface BarPictures {
  list: Picture[];
  change: (update: (current: Picture[]) => Picture[]) => void;
}

// What waits in each bar, by place (the bar's board, where it is drawn and
// its draft's key), for as long as the page is open, as its words are.
const kept = new Map<string, Picture[]>();
const listeners = new Set<() => void>();
const NONE: Picture[] = [];
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

function put(place: string, next: Picture[]): void {
  if (next.length) kept.set(place, next);
  else kept.delete(place);
  for (const listener of listeners) listener();
}

export function usePictures(place: string): BarPictures {
  const list = useSyncExternalStore(subscribe, () => kept.get(place) ?? NONE);
  const change = useCallback((update: (current: Picture[]) => Picture[]) => put(place, update(kept.get(place) ?? NONE)), [place]);
  return useMemo(() => ({ list, change }), [list, change]);
}

// Puts a bar's pictures in place of what it had: a message not sent, back in its bar to edit.
export const putPictures = (place: string, list: Picture[]): void => put(place, list);

// The pictures a message not sent had, as its bar holds them.
export const picturesOf = (ids: readonly string[] | undefined): Picture[] => (ids ?? []).map((assetId) => ({ key: assetId, assetId }));

// What a send carries: the ids of the pictures uploaded, in the order pasted.
export const assetIds = (list: readonly Picture[]): string[] => list.flatMap((p) => (p.assetId ? [p.assetId] : []));

export const uploading = (list: readonly Picture[]): boolean => list.some((p) => !p.assetId);

// The pictures a paste carries, when it is pictures that are meant. A copy
// from a sheet or a document carries a picture of itself beside its words
// and their markup: its words are what's meant, so the field takes them.
export function pastedPictures(data: DataTransfer): File[] {
  const files = [...data.files].filter((f) => f.type.startsWith('image/'));
  if (!files.length) return [];
  if (data.getData('text/plain').trim() && data.types.includes('text/html')) return [];
  return files;
}

export const droppedPictures = (data: DataTransfer): File[] => [...data.files].filter((f) => f.type.startsWith('image/'));

let next = 0;

// A chip's picture: the file cut to a square, as its chip shows it, twice the chip's size for sharp screens.
const THUMB = 72;
async function thumbnail(file: Blob): Promise<string | undefined> {
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.max(THUMB / bitmap.width, THUMB / bitmap.height);
    const canvas = document.createElement('canvas');
    canvas.width = THUMB;
    canvas.height = THUMB;
    const w = bitmap.width * scale;
    const h = bitmap.height * scale;
    canvas.getContext('2d')?.drawImage(bitmap, (THUMB - w) / 2, (THUMB - h) / 2, w, h);
    bitmap.close();
    return canvas.toDataURL('image/png');
  } catch {
    return undefined; // drawn from the board once uploaded
  }
}

// Puts each picture in the bar and uploads it; `say` tells the person what
// was left out and why, in a sentence, and null clears it.
export function addPictures(files: File[], to: BarPictures, say: (words: string | null) => void): void {
  const room = Math.max(0, MESSAGE_PICTURES - to.list.length);
  const kinds = files.filter((f) => TYPES.includes(f.type));
  const fits = kinds.slice(0, room).filter((f) => f.size <= MAX_BYTES);
  const left = [
    kinds.length < files.length && 'Only PNG, JPEG, GIF and WebP pictures can go with a message.',
    kinds.length > room && `At most ${MESSAGE_PICTURES} pictures go with one message.`,
    kinds.slice(0, room).length > fits.length && 'A picture over 8 MB is too big to send.',
  ].filter(Boolean);
  say(left.length ? left.join(' ') : null);
  for (const file of fits) {
    const picture: Picture = { key: `picture-${Date.now().toString(36)}-${next++}` };
    to.change((list) => [...list, picture]);
    void thumbnail(file).then((preview) => preview && to.change((list) => list.map((p) => (p.key === picture.key ? { ...p, preview } : p))));
    api.uploadImage(file).then(
      ({ assetId }) => to.change((list) => list.map((p) => (p.key === picture.key ? { ...p, assetId } : p))),
      (e: unknown) => {
        let waiting = false; // not taken back meanwhile
        to.change((list) => {
          waiting = list.some((p) => p.key === picture.key);
          return waiting ? list.filter((p) => p.key !== picture.key) : list;
        });
        if (waiting) say(`A picture didn't upload, so it was left out: ${e instanceof Error ? e.message : String(e)}`);
      },
    );
  }
}

const pictureUrl = (assetId: string) => routeUrl(routes.asset, { id: assetId });

// The pictures waiting in a bar: each a small thumbnail, dimmed while it
// uploads, with its ✕.
export function PictureChips({ pictures }: { pictures: BarPictures }) {
  if (!pictures.list.length) return null;
  const count = pictures.list.length;
  return (
    <span className="chat-pictures" role="list" aria-label={`${count} picture${count === 1 ? '' : 's'} to send`}>
      {pictures.list.map((p, i) => {
        const up = !p.assetId;
        return (
          <span key={p.key} role="listitem" className={`chat-picture${up ? ' is-uploading' : ''}`} title={up ? 'Uploading…' : 'Goes with your message'} aria-busy={up}>
            {p.preview || p.assetId ? <img src={p.preview ?? pictureUrl(p.assetId!)} alt={`Picture ${i + 1}${up ? ', uploading' : ''}`} draggable={false} /> : <span className="chat-picture-blank" />}
            <button
              type="button"
              className="chat-picture-remove"
              onClick={() => pictures.change((list) => list.filter((x) => x.key !== p.key))}
              aria-label={`Take out picture ${i + 1}`}
              title="Take it out"
            >
              <Icon name="x" />
            </button>
          </span>
        );
      })}
    </span>
  );
}

// A message's pictures, under its text: thumbnails that keep their shape,
// each opening the picture whole in a new tab.
export function MessagePictures({ ids }: { ids: readonly string[] | undefined }) {
  if (!ids?.length) return null;
  return (
    <span className="message-pictures">
      {ids.map((id, i) => (
        <a key={`${id}:${i}`} className="message-picture" href={pictureUrl(id)} target="_blank" rel="noreferrer" title="Open the picture in a new tab">
          <img src={pictureUrl(id)} alt={`Picture ${i + 1} of ${ids.length}`} loading="lazy" decoding="async" draggable={false} />
        </a>
      ))}
    </span>
  );
}
