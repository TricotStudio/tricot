// A launch: a thread whose owner Tricot's terminal starts, as the board tells it (server/sessions.ts launchesFor, said on
// the wire by server/wakes.ts, core/wakeWire.ts), and what the terminal starts that owner as (launchRole): an
// orchestrator, or a pairing session of its own (roles.ts). What each role is stays in the role table (roles.ts
// ROLE_KINDS); this reads it, with who a thread's coordinator is (lineage.ts, whoAnswers.ts), which read the table
// too. The table imports nothing of this but its types, so no module here imports one that imports it back.
//
// Pure, and safe for the page: it reads nothing but what it is given.
import { samePerson } from './format';
import { parentOf } from './lineage';
import { pairingThread, ROLE_KINDS, threadRoleOf, type RoleKind, type RoleName, type SessionRole, type ThreadRole } from './roles';
import { mayWait, talkOf } from './talkKinds';
import type { Actor, Board, Thread, ThreadMessage } from './types';
import { answeringCoordinator, type AgentHereNow } from './whoAnswers';

// A pairing session's launch a terminal held back, and why: as many at work as it runs at once (`busy`), or no free tab
// (`full`).
export interface HeldLaunch {
  thread: string;
  why: 'busy' | 'full';
}

// Whether a terminal has room to start an owner now, as those it runs at work stand (their agent kind, and the role each
// was started as): while fewer of its role and kind are at work than its role runs at once (ROLE_KINDS atOnce), given
// its coordinator's rule (`orchestrators`): an orchestrator while fewer than that are, a pairing session while fewer
// than PAIRINGS_AT_ONCE are, each role counting its own alone.
export function launchRoom(launch: Pick<Launch, 'agent' | 'role' | 'pairing'>, atWork: readonly { kind: string; role: RoleName }[], orchestrators: number): boolean {
  const role = launchedAs(launch);
  const alike = atWork.filter((a) => a.kind === launch.agent && a.role === role.kind).length;
  return alike < role.atOnce(orchestrators);
}

// A role Tricot's terminal starts a session of for a thread: it owns the thread its address names, starts on a rule and
// a brief, and counts how many of it run at once.
export type LaunchedRole = RoleKind & Required<Pick<RoleKind, 'ruleRole' | 'atOnce' | 'brief'>> & { kind: ThreadRole };
const isLaunched = (role: RoleKind | undefined): role is LaunchedRole => role?.ownsThread === 'its' && role.ruleRole !== undefined && role.atOnce !== undefined && role.brief !== undefined;

// The role a launch starts its owner as, as the board says it on the wire to the terminal: the one its `role` names;
// else, from a board too old to name it or a role this terminal doesn't know, by its `pairing`, which older terminals
// read: with one, a pairing session, and any other an orchestrator.
export function launchedAs(launch: Pick<Launch, 'role' | 'pairing'>): LaunchedRole {
  const named: RoleKind | undefined = launch.role !== undefined && Object.hasOwn(ROLE_KINDS, launch.role) ? ROLE_KINDS[launch.role as RoleName] : undefined;
  if (isLaunched(named)) return named;
  return launch.pairing ? ROLE_KINDS.pairing : ROLE_KINDS.orchestrator;
}

// A thread whose owner Tricot's terminal starts, as the board tells it (server/sessions.ts): an orchestrator, or a pairing
// session (`pairing`: who pairs, and the page they pair on, none for the board context). `asked`: a word there waits
// for it (`askedOwner`), so the terminal starts it before the others, past the owners it runs at once. `parent`: the
// coordinator that hears what it tells or asks (whoAnswers.ts answeringCoordinator), its parent while that is on the
// board (core/lineage.ts), or, for a pairing session, which no agent sent work to, the coordinator of its agent kind
// that starts it, else the coordinator seen last, named in its first message; none with no coordinator on the board. `sentBy`: its parent, only when `parent` stands in for
// it, gone from the board, so the first message says so. `role`: the role it starts as, by name (launchedAs), beside
// `pairing`, which older terminals read. `brief` and `resumedBrief`: the first thing it reads, fresh or carrying on its
// earlier session there, as the board words it on the wire (server/wakes.ts), which the terminal says in place of its
// own (launchRole). `at`: when the board asked for it, on the board's clock (server/wakes.ts), which the terminal puts
// on the session's address (`launched`, roles.ts roleUrl): the board knows each connection of the process started for it
// as that one session, which started when the process first connected (roles.ts sessionSince), however often it
// connects again. None from a board too old to say it, whose session
// started when it connected.
export interface Launch {
  thread: string; // its id
  title: string;
  name: string; // the owner's name on the board
  agent: string; // which agent to start, by its id ("claude")
  role?: string;
  pairing?: { person: string; page?: string };
  asked?: true;
  parent?: string;
  sentBy?: string;
  brief?: string;
  resumedBrief?: string;
  at?: number;
}

// Whether a word in a thread an agent owns waits for its owner: a message after the owner's own last one that is for
// it, as delivery.ts meantFor reads one (a person's or another agent's, such as a coordinator sending a person's
// follow-up on, that @-mentions nobody or the owner, and that the loop guard didn't hold), once the owner has come to
// the thread: it wrote there, or its work waits on people or for review. Its tell or ask to its coordinator
// (talkKinds.ts) answers no person, so a person's word since its last reply waits for it too, though said before that
// tell or ask; the thread's opening, the work itself, which it came to, never does. A coordinator's steer it has seen, at
// the top of a call's result, waits for it no longer (talkKinds.ts mayWait). New work its owner never came to waits its
// turn instead, as does a pairing session's first request. Done work waits for no one: a person's word, a follow-up
// sent on to it, or a coordinator's own steer (steer_thread) to an owner that isn't running, where Tricot starts it,
// sets it back to work (store/threads.ts postToThread), so what is left after its owner there is the summary it was
// closed with; a steer to one that runs is read at the top of its next call and leaves the work done, unless its session
// ends before it reads it, which sets the work back to work then (server/sessions.ts reopenUnreadSteers).
export function askedOwner(thread: Pick<Thread, 'owner' | 'status' | 'messages'>): boolean {
  const owner = thread.owner;
  if (!owner || !thread.status || thread.status === 'done') return false;
  const isOwner = (author: Actor) => author.kind === 'agent' && samePerson(author.name, owner);
  const said = thread.messages.findLastIndex((m) => isOwner(m.author));
  if (thread.status === 'working' && said < 0) return false;
  const replied = thread.messages.findLastIndex((m) => isOwner(m.author) && !talkOf(m));
  const after = (m: ThreadMessage, i: number) => i > said || (i > replied && i > 0 && m.author.kind === 'human');
  return thread.messages.some(
    (m, i) => after(m, i) && !isOwner(m.author) && !m.held && mayWait(thread.messages, i, owner) && (!m.mentions?.length || m.mentions.some((name) => samePerson(name, owner))),
  );
}

// The threads of a board whose owner no one answers for (`answering`: none of its name on the board), with an agent
// to start: those at work, and those where a word waits for their owner (`askedOwner`), whatever their status, so a
// person's plain reply to work in review, which leaves it waiting there, still reaches its owner. Their status stays as
// it is: only a person's reply to work waiting on them or done, or their verdict on a review, sets it back to work.
// `present`: the board's agents now, as presence lists them, which name the coordinator its owner tells and asks.
export function launchesOn(board: Board, answering: (name: string) => boolean, present: readonly AgentHereNow[] = []): Launch[] {
  return (board.threads ?? []).flatMap((thread) => {
    if (!thread.owner || !thread.launch || answering(thread.owner)) return [];
    const asked = askedOwner(thread);
    if (thread.status !== 'working' && !asked) return [];
    const paired = pairingThread(thread);
    const role = threadRoleOf(thread) ?? ROLE_KINDS.orchestrator;
    const parent = answeringCoordinator(board, thread, present);
    const sent = parentOf(board, thread);
    const sentBy = parent && sent?.kind === 'agent' && !samePerson(sent.name, parent) && !samePerson(sent.name, thread.owner) ? sent.name : undefined;
    return [
      {
        thread: thread.id,
        title: thread.title,
        name: thread.owner,
        agent: thread.launch,
        role: role.kind,
        ...(paired && { pairing: { person: thread.startedBy.name, ...(thread.pageId && { page: thread.pageId }) } }),
        ...(asked && { asked: true as const }),
        ...(parent && { parent }),
        ...(sentBy && { sentBy }),
      },
    ];
  });
}

// What Tricot's terminal starts an owner as (cli/severalAgents.ts): its role on its address, with when the board asked
// for it (`launched`, from the launch's `at`), and the first thing it reads, with what its background agents run on
// (`subagents`, as the person's rule says), for an orchestrator and a pairing session alike. One carrying on its earlier
// session (`resumed`) reads its role's brief for that (roles.ts resumedMessage) in place of its first. The board's
// words for either, when the launch carries them, come first; a board too old to send them leaves the terminal's own.
export function launchRole(launch: Launch, subagents?: string, resumed = false): { role: SessionRole; message: string } {
  const role = launchedAs(launch);
  const message = (resumed ? launch.resumedBrief : launch.brief) ?? role.brief(launch, resumed);
  return { role: { kind: role.kind, thread: launch.thread, ...(launch.at !== undefined && { launched: launch.at }) }, message: subagents ? `${message} ${subagents}` : message };
}
