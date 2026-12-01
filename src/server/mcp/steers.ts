import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import type { Shown } from '../../core/answering';
import type { Store } from '../../core/store';
import { heldFromSession, nextCallAt, nextCallFor } from '../../core/talkKinds';
import { steersNotice } from '../../core/threads';
import type { Actor, Board, BoardEvent } from '../../core/types';

// A coordinator's steers to a thread's owner, as its session delivers them (core/agentTalk.ts, #20): each word of a kind
// delivered with the owner's next call (core/talkKinds.ts `delivery`) that it hasn't seen opens the result of its next
// Tricot call, whatever the call, whole, with who said it and that a person's word in the thread wins over it (#23).
// Once shown it counts as seen: its 👀 on it, kept on the board, so it holds across calls and sessions, and a steer seen
// while at work no longer wakes it (core/concerns.ts, server/wakes.ts). Only a session that owns a thread under a
// coordinator (`owns`, Connection.owns: an orchestrator's or a pairing session's, as its MCP address names it) is
// steered so; any other's calls go as they are.
//
// What the call itself says of a steer it opens with (get_updates, get_board) says only that it has seen it
// (core/threads.ts steeredYou). It is marked seen only once the call has answered, so a wait that ends its turn still
// counts it as new and says to act on it first (mcp/session.ts listen).
//
// A call one of the owner's subagents makes comes through the same session, so a steer it opens counts as seen by the
// owner: nothing in the call says which of them made it.
//
// A restart (core/talkKinds.ts `ends: 'session'`) said after the session started (`startedAt`, core/roles.ts
// sessionSince: when its launch's process first connected, where it has one) is held back from it: it
// is the session the restart closes, which never reads or 👀s it, here or in its board and updates (heldBack), so the
// restart still waits on its owner and the session started again reads it first (server/sessions.ts).
export function steersFirst(store: Store, getActor: () => Actor, owns: string | undefined, told: Shown, startedAt?: number): (call: () => Promise<CallToolResult>) => Promise<CallToolResult> {
  if (!owns) return (call) => call();
  // The steers its owner hasn't seen, and how they read; none once its thread is gone.
  const pending = (): { ids: string[]; notice: string } | undefined => {
    const owner = getActor().name;
    try {
      const { board, thread } = store.getThread(owns);
      const steers = nextCallFor(thread, owner, startedAt);
      return steers.length ? { ids: steers.map((s) => s.id), notice: steersNotice(board, thread, steers, owner) } : undefined;
    } catch {
      return undefined;
    }
  };
  return async (call) => {
    const steers = pending();
    for (const id of steers?.ids ?? []) told.read(id);
    const result = await call();
    if (!steers) return result;
    try {
      store.seeMessages(owns, getActor(), steers.ids);
    } catch {
      // Its thread went while the call ran: shown all the same.
    }
    return { ...result, content: [{ type: 'text' as const, text: steers.notice }, ...result.content] };
  };
}

// The board as a session of `agent` that started at `startedAt` reads it in get_board and its updates, and leaves its
// 👀 on (mcp/backlog.ts seeBoardComments): without the words held back from it (core/talkKinds.ts heldFromSession), a
// restart said after it started. The board itself when none is.
export function heldBack(board: Board, agent: string, startedAt: number | undefined): Board {
  const held = (board.threads ?? []).some((thread) => thread.messages.some((m) => heldFromSession(m, agent, startedAt)));
  if (!held) return board;
  return { ...board, threads: board.threads!.map((thread) => ({ ...thread, messages: thread.messages.filter((m) => !heldFromSession(m, agent, startedAt)) })) };
}

// Whether an event posted a word held back from that session, which its updates leave out and its waits don't end for.
export function postedHeld(event: BoardEvent, board: Board, agent: string, startedAt: number | undefined): boolean {
  const message = startedAt === undefined ? undefined : nextCallAt(event, board);
  return message !== undefined && heldFromSession(message, agent, startedAt);
}
