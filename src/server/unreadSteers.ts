// The steers a coordinator sent to the owner of done work while its session still answered (server/mcp/tools/roles.ts
// steerOwner), which that session hasn't read yet: kept in memory alone, like presence, for what runs out with the
// minutes it covers. A session that ends before it reads one leaves it lost: the work is done, so nothing starts its
// owner again to read it. The board hears an owner is gone with its terminal's next report (wakes.ts heldBy), and
// reopens the work then if Tricot can start its owner (sessions.ts reopenUnreadSteers). What a steer was said as (the
// coordinator's own word with steer_thread, never a plain reply kept as one) is why it is here at all, and the stored
// thread says whether it was read (its owner's 👀 on it, core/talkKinds.ts seenBy), so nothing here persists.
import type { Actor } from '../core/types';

// How long a steer is waited on: a session that ended a moment ago is reported gone within seconds, and a terminal that
// crashed is let go of within minutes. A steer left longer than that is no word to an owner that just ended.
export const UNREAD_STEER_MS = 10 * 60_000;
const MAX_UNREAD = 200;

// One steer: its thread, the message in it, the owner it is for, and the coordinator that said it (who the work's
// reopening is logged as), when the board kept it.
export interface UnreadSteer {
  thread: string;
  message: string;
  owner: string;
  by: Actor;
  at: number;
}

export class UnreadSteers {
  private steers = new Map<string, UnreadSteer>(); // by message id, oldest first

  constructor(private readonly now: () => number = Date.now) {}

  // A steer kept for an owner that hasn't read it.
  add(steer: Omit<UnreadSteer, 'at'>): void {
    this.steers.delete(steer.message);
    this.steers.set(steer.message, { ...steer, at: this.now() });
    this.prune();
  }

  // Those still waited on, oldest first.
  all(): UnreadSteer[] {
    this.prune();
    return [...this.steers.values()];
  }

  // Waited on no more: it was read, the work moved on, or its owner was started.
  drop(message: string): void {
    this.steers.delete(message);
  }

  private prune(): void {
    const now = this.now();
    for (const [message, steer] of this.steers) if (now - steer.at > UNREAD_STEER_MS) this.steers.delete(message);
    while (this.steers.size > MAX_UNREAD) this.steers.delete(this.steers.keys().next().value!);
  }
}
