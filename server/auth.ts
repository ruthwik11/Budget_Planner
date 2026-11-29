/** Sessions, the auth middleware, role guards and the audit trail. */
import type { Context, MiddlewareHandler } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import type { Config } from './config';
import type { Db } from './db';
import { HttpError, type AuthUser, type Env } from './http';
import { toUser } from './repo';
import { hashToken, newToken } from './security';
import { uid } from '@/utils/id';

export const COOKIE = 'cadence_session';
/** Sliding expiry is only written back once a day per session, not on every request. */
const REFRESH_AFTER_MS = 86_400_000;
const AUDIT_KEEP = 10_000;

export async function createSession(c: Context, db: Db, cfg: Config, userId: string, mode: 'cookie' | 'token') {
  const token = newToken();
  const now = Date.now();
  await db.run(`INSERT INTO sessions (token_hash, user_id, created_at, expires_at, user_agent) VALUES ($h, $u, $now, $exp, $ua)`, {
    h: hashToken(token), u: userId, now, exp: now + cfg.sessionTtlMs, ua: (c.req.header('user-agent') ?? '').slice(0, 200),
  });
  if (mode === 'cookie') {
    setCookie(c, COOKIE, token, {
      httpOnly: true, sameSite: 'Lax', secure: cfg.secureCookies, path: '/', maxAge: Math.floor(cfg.sessionTtlMs / 1000),
    });
    return null;
  }
  return token;
}

export async function endSession(c: Context, db: Db, tokenHash: string) {
  await db.run(`DELETE FROM sessions WHERE token_hash = $h`, { h: tokenHash });
  deleteCookie(c, COOKIE, { path: '/' });
}

function readToken(c: Context): string | null {
  const h = c.req.header('authorization');
  if (h?.startsWith('Bearer ')) return h.slice(7).trim() || null;
  return getCookie(c, COOKIE) ?? null;
}

/** Resolves the session (if any) into `c.var.user`. Does not reject anonymous requests. */
export function sessionMiddleware(db: Db, cfg: Config): MiddlewareHandler<Env> {
  return async (c, next) => {
    const token = readToken(c);
    if (token && token.length <= 128) {
      const h = hashToken(token);
      const now = Date.now();
      const row = await db.get<Record<string, unknown>>(
        `SELECT u.*, s.expires_at AS s_exp FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = $h AND s.expires_at > $now`,
        { h, now },
      );
      if (row) {
        if (row.status === 'suspended') {
          await db.run(`DELETE FROM sessions WHERE user_id = $u`, { u: row.id as string });
          deleteCookie(c, COOKIE, { path: '/' });
          throw new HttpError(403, 'forbidden', 'This account is suspended.');
        }
        if ((row.s_exp as number) - now < cfg.sessionTtlMs - REFRESH_AFTER_MS)
          await db.run(`UPDATE sessions SET expires_at = $exp WHERE token_hash = $h`, { exp: now + cfg.sessionTtlMs, h });
        c.set('user', toUser(row));
        c.set('tokenHash', h);
      } else if (getCookie(c, COOKIE)) {
        deleteCookie(c, COOKIE, { path: '/' }); // stale cookie: clear it so the browser stops sending it
      }
    }
    await next();
  };
}

export const requireAuth: MiddlewareHandler<Env> = async (c, next) => {
  if (!c.get('user')) throw new HttpError(401, 'unauthorized', 'Sign in to continue.');
  await next();
};

export const requireRole =
  (role: 'user' | 'admin'): MiddlewareHandler<Env> =>
  async (c, next) => {
    const u = c.get('user');
    if (!u) throw new HttpError(401, 'unauthorized', 'Sign in to continue.');
    if (u.role !== role) throw new HttpError(403, 'forbidden', role === 'admin' ? 'Admins only.' : 'This is for personal workspaces.');
    await next();
  };

/**
 * CSRF defence for cookie sessions. Browsers can't add custom headers to cross-site requests without
 * a CORS preflight (which we refuse for unknown origins), so requiring `X-Requested-With` on every
 * state-changing request blocks forged form posts. Bearer-token clients aren't exposed to CSRF.
 */
export const csrfGuard: MiddlewareHandler<Env> = async (c, next) => {
  const m = c.req.method;
  if (m !== 'GET' && m !== 'HEAD' && m !== 'OPTIONS' && !c.req.header('authorization')?.startsWith('Bearer ')) {
    if (c.req.header('x-requested-with') !== 'cadence') throw new HttpError(403, 'forbidden', 'Missing X-Requested-With header.');
  }
  await next();
};

export async function audit(db: Db, actor: AuthUser | null, action: string, details: string) {
  await db.run(`INSERT INTO audit_log (id, at, actor_id, actor, action, details) VALUES ($id, $at, $aid, $actor, $action, $details)`, {
    id: uid('log'), at: Date.now(), aid: actor?.id ?? null, actor: actor ? `${actor.name} (${actor.role})` : 'System',
    action: action.slice(0, 80), details: details.slice(0, 400),
  });
}

/** Periodic housekeeping: expired sessions and rate windows, and audit rows past the retention cap. */
export function startJanitor(db: Db, everyMs = 15 * 60_000) {
  let running = false;
  const sweep = async () => {
    if (running) return; // a slow database never stacks sweeps
    running = true;
    try {
      const now = Date.now();
      await db.run(`DELETE FROM sessions WHERE expires_at <= $now`, { now });
      await db.run(`DELETE FROM rate_limits WHERE reset_at <= $now`, { now });
      await db.run(`DELETE FROM audit_log WHERE seq <= (SELECT seq FROM audit_log ORDER BY seq DESC LIMIT 1 OFFSET $keep)`, { keep: AUDIT_KEEP });
    } catch (e) {
      console.error('[janitor]', e);
    } finally {
      running = false;
    }
  };
  void sweep();
  const t = setInterval(sweep, everyMs);
  t.unref();
  return () => clearInterval(t);
}
