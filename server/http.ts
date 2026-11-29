/** HTTP error type, request-body parsing and small shared helpers for route handlers. */
import type { Context } from 'hono';
import { getConnInfo } from '@hono/node-server/conninfo';
import type { ZodType, ZodTypeDef } from 'zod';
import type { Db } from './db';
import type { User } from '@/types';
import { uid } from '@/utils/id';

export type ErrorCode =
  | 'bad_request' | 'validation' | 'unauthorized' | 'forbidden' | 'not_found' | 'conflict'
  | 'payload_too_large' | 'rate_limited' | 'internal';

export class HttpError extends Error {
  constructor(
    public status: 400 | 401 | 403 | 404 | 409 | 413 | 415 | 429 | 500,
    public code: ErrorCode,
    message: string,
    public details?: unknown,
  ) {
    super(message);
  }
}

export const notFound = (what = 'Record') => new HttpError(404, 'not_found', `${what} not found.`);
export const conflict = (msg: string) => new HttpError(409, 'conflict', msg);
export const badRequest = (msg: string, details?: unknown) => new HttpError(400, 'validation', msg, details);

/** Parses and validates a JSON body; a malformed or invalid body is a 400 with field-level issues. */
export async function body<T>(c: Context, schema: ZodType<T, ZodTypeDef, unknown>): Promise<T> {
  let json: unknown;
  try {
    json = await c.req.json();
  } catch {
    throw new HttpError(400, 'bad_request', 'Request body must be valid JSON.');
  }
  const r = schema.safeParse(json);
  if (!r.success) {
    const issues = r.error.issues.slice(0, 10).map((i) => ({ path: i.path.join('.'), message: i.message }));
    throw badRequest(issues[0] ? `${issues[0].path || 'body'}: ${issues[0].message}` : 'Invalid request.', issues);
  }
  return r.data;
}

/** The signed-in user, set by the auth middleware. */
export type AuthUser = User & { currency: string };
export type Env = { Variables: { user: AuthUser; tokenHash: string; db: Db } };

/** Uses the client's id when it is free; a taken id is a conflict, never an overwrite. */
export async function claimId(db: Db, table: string, prefix: string, wanted?: string): Promise<string> {
  if (!wanted) return uid(prefix);
  // table names come from code, never from input. (A race past this check still fails on the
  // primary key, which the error handler also reports as 409.)
  if (await db.get(`SELECT 1 FROM ${table} WHERE id = $id`, { id: wanted })) throw conflict('That id is already in use.');
  return wanted;
}

/**
 * "Today" in the caller's time zone (X-Timezone header, IANA name), so recurring items post on the
 * user's calendar day rather than the server's. Falls back to UTC when absent or invalid.
 */
export function todayFor(c: Context): string {
  const tz = c.req.header('x-timezone');
  if (tz && tz.length <= 64) {
    try {
      return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    } catch {
      /* unknown zone → UTC */
    }
  }
  return new Date().toISOString().slice(0, 10);
}

export const bool = (v: unknown) => v === true;
export const flag = (b: boolean | undefined) => b === true;

/**
 * The caller's address for rate limiting. Behind a reverse proxy (CADENCE_TRUST_PROXY=true) it is the
 * right-most X-Forwarded-For entry — the one the proxy appended — since anything left of it is
 * client-supplied and spoofable. Otherwise it is the socket's peer address.
 */
export function clientIp(c: Context, trustProxy: boolean): string {
  if (trustProxy) {
    const xff = c.req.header('x-forwarded-for');
    const last = xff?.split(',').pop()?.trim();
    if (last) return last.slice(0, 64);
  }
  try {
    return getConnInfo(c).remote.address ?? 'unknown';
  } catch {
    return 'unknown'; // no socket (in-process test requests)
  }
}
