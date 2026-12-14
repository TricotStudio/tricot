// How a request Tricot refuses before any route reads it is answered: a body past the limit of the parser (413), or one
// that is not JSON (400). Express's own page for these is HTML with the stack, and the paths of the files on this
// computer in it, so each is a sentence in JSON instead (a JSON-RPC error for an agent's call), and its stack goes
// nowhere. The API router's error handler (api.ts) says the same words through `clientRefusal`.

import type { ErrorRequestHandler } from 'express';

// A size in bytes as a person reads it: "15 MB", "16 kB".
function sizeWords(bytes: number): string {
  return bytes >= 1024 * 1024 ? `${Math.round(bytes / (1024 * 1024))} MB` : `${Math.max(1, Math.round(bytes / 1024))} kB`;
}

// What to answer a client's own mistake with (the parser's errors, which carry a status under 500 and say what is
// wrong in a sentence of their own), or none for an error that is Tricot's.
export function clientRefusal(error: unknown): { status: number; message: string } | undefined {
  const { status, type, limit, message } = (error ?? {}) as { status?: unknown; type?: unknown; limit?: unknown; message?: unknown };
  if (typeof status !== 'number' || status < 400 || status >= 500) return undefined;
  if (type === 'entity.too.large') return { status: 413, message: `That is too large: Tricot takes at most ${typeof limit === 'number' ? sizeWords(limit) : 'a few MB'} in one request.` };
  if (type === 'entity.parse.failed') return { status: 400, message: 'That is not valid JSON.' };
  return { status, message: typeof message === 'string' && message ? message : 'That request was refused.' };
}

// An agent's call is answered in JSON-RPC, as the rest of its endpoint is (app.ts).
export function rpcError(message: string) {
  return { jsonrpc: '2.0', error: { code: -32000, message }, id: null };
}

// The last error handler of the app, for what no router's own handler took: the body parser's refusals, which come before
// any route. Anything else it takes is Tricot's, answered as the API's handler answers it.
export const refuseAtTheEdge: ErrorRequestHandler = (error, req, res, next) => {
  if (res.headersSent) return next(error);
  const refusal = clientRefusal(error);
  if (!refusal) console.error(error);
  const status = refusal?.status ?? 500;
  const message = refusal?.message ?? 'Internal error';
  res.status(status).json(req.path === '/mcp' ? rpcError(message) : { error: message });
};
