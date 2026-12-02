import { useCallback, useMemo, useSyncExternalStore } from 'react';
import { ASSET_ID, IMAGE_TYPES } from '../../core/blocks/image/check';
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
// opening the picture whole in a new tab. A bar whose send can't carry them
// (chatBar.tsx `noPictures`: a posted question, Home's reply to a pairing)
// leaves a pasted or dropped picture out with a note, and shows those already
// waiting faded until a message can carry them, so nothing pasted is lost
// unseen.
//
// A picture taken back before it is sent (its ✕, an unsent message edited
// back into the bar in its place, or one taken out while it still uploads)
// is let go of on the server too (routes.deleteAsset), which removes its file
// unless anything names it. Those waiting in a bar are kept for the tab
// (sessionStorage), as what isn't sent is (conversation/outbox.ts), so a
// reload brings them back to be sent or taken back. A tab closed with
// pictures waiting, or reloaded while one uploads, leaves their files in the
// data folder's assets: nothing else lets go of them.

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

// The pictures a message not sent had, as its bar holds them.
export const picturesOf = (ids: readonly string[] | undefined): Picture[] => (ids ?? []).map((assetId) => ({ key: assetId, assetId }));

// What a send carries: the ids of the pictures uploaded, in the order pasted.
export const assetIds = (list: readonly Picture[]): string[] => list.flatMap((p) => (p.assetId ? [p.assetId] : []));

export const uploading = (list: readonly Picture[]): boolean => list.some((p) => !p.assetId);

// What waits in each bar, by place (the bar's board, where it is drawn and
// its draft's key): the uploaded ones kept for the tab, under this key, by place.
const WAITING = 'tricot:pictures';

function waitingKept(): Map<string, Picture[]> {
  try {
    const saved: unknown = JSON.parse(sessionStorage.getItem(WAITING) ?? '{}');
    if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return new Map();
    return new Map(
      Object.entries(saved).flatMap(([place, ids]: [string, unknown]) => {
        const list = Array.isArray(ids) ? picturesOf(ids.filter((id): id is string => typeof id === 'string' && ASSET_ID.test(id))).slice(0, MESSAGE_PICTURES) : [];
        return list.length ? [[place, list] as const] : [];
      }),
    );
  } catch {
    return new Map(); // no storage here (a test, a private window): kept in memory alone
  }
}

const kept = waitingKept();
const listeners = new Set<() => void>();
const NONE: Picture[] = [];
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

function put(place: string, next: Picture[]): void {
  if (next.length) kept.set(place, next);
  else kept.delete(place);
  try {
    const waiting = Object.fromEntries([...kept].flatMap(([at, list]) => (assetIds(list).length ? [[at, assetIds(list)] as const] : [])));
    if (Object.keys(waiting).length) sessionStorage.setItem(WAITING, JSON.stringify(waiting));
    else sessionStorage.removeItem(WAITING);
  } catch {
    // Not kept for the tab: a reload loses them, and their files stay.
  }
  for (const listener of listeners) listener();
}

export function usePictures(place: string): BarPictures {
  const list = useSyncExternalStore(subscribe, () => kept.get(place) ?? NONE);
  const change = useCallback((update: (current: Picture[]) => Picture[]) => put(place, update(kept.get(place) ?? NONE)), [place]);
  return useMemo(() => ({ list, change }), [list, change]);
}

// Pictures taken back before they were sent: the server lets each file go
// unless anything names it. One it can't reach now stays on disk, as before.
function takeBack(ids: readonly string[]): void {
  for (const assetId of ids) void api.deleteAsset(assetId).catch(() => undefined);
}

// Puts a bar's pictures in place of what it had: a message not sent, back in
// its bar to edit. What it had and no longer holds is taken back: an upload
// still on its way is, as it ends (addPictures).
export function putPictures(place: string, list: Picture[]): void {
  const holds = new Set(assetIds(list));
  const had = assetIds(kept.get(place) ?? NONE);
  put(place, list);
  takeBack(had.filter((assetId) => !holds.has(assetId)));
}

// Takes one picture out of a bar, and back from the server.
function takeOut(pictures: BarPictures, key: string): void {
  let gone: Picture | undefined;
  pictures.change((list) => {
    gone = list.find((p) => p.key === key);
    return list.filter((p) => p.key !== key);
  });
  if (gone?.assetId) takeBack([gone.assetId]);
}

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
      ({ assetId }) => {
        let waiting = false; // not taken back meanwhile: else the upload is taken back too
        to.change((list) => {
          waiting = list.some((p) => p.key === picture.key);
          return waiting ? list.map((p) => (p.key === picture.key ? { ...p, assetId } : p)) : list;
        });
        if (!waiting) takeBack([assetId]);
      },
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
              onClick={() => takeOut(pictures, p.key)}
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
