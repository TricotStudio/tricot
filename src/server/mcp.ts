import { randomUUID } from 'node:crypto';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { ZodType } from 'zod';
import type { AgentRule } from '../core/agentRules';
import { agentOfMcpClient } from '../core/agents/registry';
import { describeIssues } from '../core/schemas';
import type { Actor } from '../core/types';
import type { Store } from '../core/store';
import { blockReader } from './mcp/content';
import type { Hangups } from './mcp/hangups';
import { instructionsFor } from './mcp/instructions';
import { createSession, listensBy, type McpOptions } from './mcp/session';
import { configOf, type Extra } from './mcp/tool';
import { ToolGroups } from './mcp/toolGroups';
import { allTools } from './mcp/tools';
import { roleGroup, seatTools } from './mcp/tools/roles';
import { listenWait } from './mcp/tools/updates';
import { ownedThreadOf, policyOf, ROLE_KINDS, sessionSince, type SessionRole } from '../core/roles';

export { MAX_INSTRUCTIONS } from './mcp/instructions';
export type { McpOptions } from './mcp/session';

// A call the schemas refuse is answered in the words REST uses for the same
// input (core/schemas/issues.ts), not the SDK's: the SDK checks a tool's
// arguments before the handler runs, so this is where its message is set.
// The SDK still returns it as a tool error the agent reads and fixes.
function refuseInOurWords(server: McpServer): void {
  const sdk = server as unknown as { validateToolInput(tool: { inputSchema?: ZodType }, args: unknown, name: string): Promise<unknown> };
  const validate = sdk.validateToolInput.bind(server);
  sdk.validateToolInput = async (tool, args, name) => {
    const checked = tool.inputSchema?.safeParse(args ?? {});
    if (checked && !checked.success) throw new Error(describeIssues(checked.error));
    return validate(tool, args, name);
  };
}

// What the SDK's JSON schemas say that no agent needs, and every session would
// carry with each tool: the schema dialect, and the bounds zod gives every
// whole number (the safe integers), which are no limit an agent would meet.
const SAFE_BOUNDS = new Set([Number.MAX_SAFE_INTEGER, Number.MIN_SAFE_INTEGER]);
export function slimSchema(schema: unknown): unknown {
  if (Array.isArray(schema)) return schema.map(slimSchema);
  if (!schema || typeof schema !== 'object') return schema;
  return Object.fromEntries(
    Object.entries(schema)
      .filter(([key, value]) => key !== '$schema' && !((key === 'minimum' || key === 'maximum') && SAFE_BOUNDS.has(value as number)))
      .map(([key, value]) => [key, key === 'properties' ? Object.fromEntries(Object.entries(value as object).map(([name, field]) => [name, slimSchema(field)])) : slimSchema(value)]),
  );
}

type Handlers = Map<string, (request: unknown, extra: unknown) => Promise<unknown>>;
const handlersOf = (server: McpServer) => (server.server as unknown as { _requestHandlers: Handlers })._requestHandlers;

// The tool list, as the SDK makes it, with each input schema slimmed, and
// any description the session says in its own words (`describe`).
function slimToolList(server: McpServer, describe: (name: string) => string | undefined): void {
  const handlers = handlersOf(server);
  const list = handlers.get('tools/list');
  if (!list) return;
  handlers.set('tools/list', async (request, extra) => {
    const listed = (await list(request, extra)) as { tools: { name: string; description?: string; inputSchema: unknown }[] };
    return { ...listed, tools: listed.tools.map((tool) => ({ ...tool, description: describe(tool.name) ?? tool.description, inputSchema: slimSchema(tool.inputSchema) })) };
  });
}

// The instructions, said in MCP's initialize answer once the client has said
// who it is: a session that sleeps by `tricot listen` is told how it
// idles, as one Tricot's terminal wakes is.
function instructionsByClient(server: McpServer, groups: ToolGroups | undefined, listenAt: string | undefined, woken: string | undefined): void {
  const sdk = server.server as unknown as { _instructions?: string };
  const handlers = handlersOf(server);
  const initialize = handlers.get('initialize');
  if (!initialize) return;
  handlers.set('initialize', async (request, extra) => {
    const client = (request as { params?: { clientInfo?: { name?: string; version?: string } } }).params?.clientInfo;
    sdk._instructions = instructionsFor(groups, Boolean(woken) || listensBy(client, listenAt) !== undefined);
    return initialize(request, extra);
  });
}

// One MCP server per connected agent: its tools (mcp/tools/), each wrapped in
// the session's presence, steps and unread notices (mcp/session.ts), and
// measured as the agent gets it (toolCosts.ts). `hangups`: the calls whose
// HTTP connection closed before their answer, when the transport watches for
// them (app.ts). `runsOn`: the model and thinking level Tricot's terminal
// started it on, when it did (core/agentRules.ts runsOnUrl). `woken`: the
// terminal that wakes it, by the word its address names it by (core/sessions.ts wakeUrl), so it is told to end
// its turn when it has nothing to do, and its waits don't wait while the
// terminal holds it (mcp/session.ts). `listenAt`: the board's address as the
// agent's client reached it, when it may sleep by `tricot listen`: it
// does when its client can, and is told so the same way. `role`: a
// coordinator's or an orchestrator's (core/roles.ts), as its address says.
export function createMcpServer(store: Store, getActor: () => Actor, given: McpOptions, hangups?: Hangups, runsOn?: AgentRule, woken?: string, listenAt?: string, role?: SessionRole): McpServer {
  // The thread it owns under a coordinator (core/roles.ts ROLE_KINDS `parent`), an orchestrator's or a pairing session's:
  // its coordinator's steers open its calls' results; and, where its role keeps to that thread's work (`reads`), an
  // orchestrator's, its updates carry what is for it.
  const policy = policyOf(role);
  const owns = policy?.parent ? ownedThreadOf(role) : undefined;
  const ownNews = Boolean(owns && policy?.reads === 'thread');
  // A coordinator's or an orchestrator's session has its role's tools and line besides (mcp/tools/roles.ts), and what
  // it reads of who is on the board, as presence says; and the groups' lines and phrasing are built for what it reads of
  // the board (toolGroups.ts Reader), so a part's parts of its updates keep to its thread as its events do.
  const options = role ? { ...given, groups: (given.groups ?? new ToolGroups()).with(roleGroup(role, given.presence), ownNews ? { reads: 'thread' } : {}) } : given;
  const server = new McpServer(
    { name: 'tricot', version: options.version ?? '0.0.0' },
    { instructions: instructionsFor(options.groups, Boolean(woken)) },
  );
  refuseInOurWords(server);
  instructionsByClient(server, options.groups, listenAt, woken);
  // Connected as soon as its session starts, before it touches any board, so
  // Home can say so on a first run (presence.ts). Each call says so again.
  // Which agent it is (its client's name) and what it runs on are this
  // session's, for its panel: a new session says them again.
  // When it started, which presence keeps and its steers are read by: a restart said after it is for the session
  // started again (sessions.ts, steers.ts). For a session Tricot's terminal started for a launch, as its address says,
  // when that launch's process first connected, so its process connecting again later is still the session it was
  // (presence.ts sessionStart, core/roles.ts sessionSince); for any other, now.
  const startedAt = options.presence?.sessionStart(role, Date.now()) ?? sessionSince(role, Date.now());
  server.server.oninitialized = () => {
    const name = getActor().name;
    options.presence?.connect(name);
    const tool = agentOfMcpClient(server.server.getClientVersion()?.name)?.id;
    options.presence?.started(name, { ...(tool && { tool }), ...(runsOn && { runsOn }), ...(role && { role }), since: startedAt });
    // An agent connected on its own whose name coordinates a board, or did until moments ago, as after its client
    // connected again or Tricot restarted (leads.ts): this session holds the role with it, its tools listed from the
    // start and serving it at once, so they never leave a coordinator that stays one.
    if (!role && !woken && options.presence?.resume(name, holder)) for (const tool of leading) tool.enable();
  };

  // Which agent's client this is decides how long one wait may last (session.ts longestWait).
  const client = () => server.server.getClientVersion();
  // An agent connected on its own takes a board's coordinator role as it listens there, as each agent Tricot's terminal
  // starts is one (core/roles.ts): its coordinator's tools, made with the rest and listed from then on. Its name holds
  // the role, so they serve it in every session of its name (leads.ts), and none takes them away while it stays one.
  const holder = randomUUID();
  const leadsOn = (key: string) => Boolean(options.presence?.coordinates(key, getActor().name));
  let leading: { enable(): void; enabled: boolean }[] = [];
  // Whether it is to be told it coordinates the board now: its name takes the role, or this session lists its tools only now.
  const lead = async (key: string, extra: Extra): Promise<boolean> => {
    const presence = options.presence;
    if (!presence) return false;
    const took = presence.lead(key, getActor().name, holder);
    const listing = leading.some((tool) => !tool.enabled);
    if (listing) {
      for (const tool of leading) tool.enable();
      // On the call's own stream as well, which a client hears though it opened no stream of its own for notices.
      await extra.sendNotification({ method: 'notifications/tools/list_changed' }).catch(() => {});
    }
    return took || listing;
  };
  const session = createSession(store, getActor, options, {
    clientName: () => client()?.name,
    clientVersion: () => client()?.version,
    hangups,
    woken,
    ...(listenAt && { listenAt }),
    ...(!role && !woken && { lead }),
    ...(owns && { owns }),
    ...(ownNews && { ownNews }),
    startedAt,
  });
  // Its connection closed: a listener of its is told its session is gone
  // (server/listeners.ts), a Codex Tricot wakes is let go of (codexWake.ts),
  // and a board it coordinated is left without it, unless another session of
  // its name holds the role, or one starts in a few minutes (leads.ts).
  server.server.onclose = () => {
    session.close();
    options.presence?.unlead(holder);
  };
  const blocks = blockReader(store, options.allowFilePaths);
  const words = (options.groups ?? new ToolGroups()).phrases();
  const register = server.registerTool.bind(server) as (name: string, config: unknown, handler: unknown) => unknown;
  const costs = options.costs;
  for (const tool of allTools({ store, getActor, options, session, blocks, words })) {
    const call = (args: Record<string, unknown>, extra: Extra) =>
      costs ? costs.measure(getActor().name, tool.name, args, () => session.handle(tool, args, extra)) : session.handle(tool, args, extra);
    // The SDK calls a tool that takes no arguments with only its extra.
    const handler = tool.schema ? call : (extra: Extra) => call({}, extra);
    register(tool.name, configOf(tool), handler);
  }
  if (!role && !woken) {
    const context = { store, getActor, options, session, blocks, words };
    // The lead's seat (core/roles.ts ROLE_KINDS), held board by board: its tools follow from it as any role's do.
    leading = seatTools(context, { role: ROLE_KINDS.lead, leads: leadsOn }).map((tool) => {
      const call = (args: Record<string, unknown>, extra: Extra) =>
        costs ? costs.measure(getActor().name, tool.name, args, () => session.handle(tool, args, extra)) : session.handle(tool, args, extra);
      const made = register(tool.name, configOf(tool), call) as { enable(): void; disable(): void; enabled: boolean };
      made.disable();
      return made;
    });
  }
  slimToolList(server, (name) => (name === 'wait_for_updates' && !woken && listensBy(client(), listenAt) ? listenWait(words) : undefined));

  return server;
}
