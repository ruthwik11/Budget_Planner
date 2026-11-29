/** Sign-up, sign-in, sign-out, session lookup and password change. */
import { Hono, type Context } from 'hono';
import { changePasswordBody, loginBody, registerBody } from '@/schemas/api';
import { uid } from '@/utils/id';
import { audit, createSession, endSession, requireAuth } from '../auth';
import type { Config } from '../config';
import { isUniqueViolation, type Db } from '../db';
import { seedWorkspace } from '../defaults';
import { body, clientIp, conflict, HttpError, todayFor, type Env } from '../http';
import { toUser } from '../repo';
import { dummyHash, hashPassword, RateLimiter, verifyPassword } from '../security';

export function authRoutes(db: Db, cfg: Config, limiters: { login: RateLimiter; register: RateLimiter }) {
  const r = new Hono<Env>();
  const ip = (c: Context) => clientIp(c, cfg.trustProxy);

  r.post('/register', async (c) => {
    const wait = await limiters.register.hit(ip(c));
    if (wait) throw new HttpError(429, 'rate_limited', `Too many sign-ups. Try again in ${wait}s.`);
    const v = await body(c, registerBody);
    if (await db.get(`SELECT 1 FROM users WHERE username = $u`, { u: v.username })) throw conflict('That username is taken.');
    const hash = await hashPassword(v.password);
    const id = uid('usr');
    try {
      await db.tx(async () => {
        await db.run(`INSERT INTO users (id, username, name, role, password_hash, created_at) VALUES ($id, $un, $n, 'user', $h, $d)`, {
          id, un: v.username, n: v.name, h: hash, d: todayFor(c),
        });
        await seedWorkspace(db, id);
      });
    } catch (e) {
      // two sign-ups racing for one username: the UNIQUE index decides
      if (isUniqueViolation(e)) throw conflict('That username is taken.');
      throw e;
    }
    const user = toUser((await db.get(`SELECT * FROM users WHERE id = $id`, { id }))!);
    await audit(db, user, 'Sign up', `${user.username} created a personal workspace.`);
    await createSession(c, db, cfg, id, 'cookie');
    return c.json({ user }, 201);
  });

  r.post('/login', async (c) => {
    const v = await body(c, loginBody);
    // limit per address and per account, so one attacker can't lock out a user from elsewhere for long
    // and one address can't spray many accounts
    const wait = Math.max(await limiters.login.hit(`ip:${ip(c)}`), await limiters.login.hit(`u:${v.username}`));
    if (wait) throw new HttpError(429, 'rate_limited', `Too many attempts. Try again in ${wait}s.`);
    const row = await db.get<Record<string, unknown>>(`SELECT * FROM users WHERE username = $u`, { u: v.username });
    const ok = await verifyPassword(v.password, (row?.password_hash as string) ?? (await dummyHash()));
    if (!row || !ok) throw new HttpError(401, 'unauthorized', 'Wrong username or password.');
    if (row.status === 'suspended') throw new HttpError(403, 'forbidden', 'This account is suspended. Contact your administrator.');
    await limiters.login.reset(`u:${v.username}`);
    const user = toUser(row);
    const token = await createSession(c, db, cfg, user.id, v.mode);
    await audit(db, user, 'Sign in', `${user.username} signed in${v.mode === 'token' ? ' (token)' : ''}.`);
    return c.json(token ? { user, token } : { user });
  });

  r.post('/logout', async (c) => {
    const user = c.get('user');
    if (user) {
      await endSession(c, db, c.get('tokenHash'));
      await audit(db, user, 'Sign out', `${user.username} signed out.`);
    }
    return c.body(null, 204);
  });

  r.get('/session', async (c) => c.json({ user: c.get('user') ?? null }));

  r.post('/password', requireAuth, async (c) => {
    const user = c.get('user');
    const v = await body(c, changePasswordBody);
    const wait = await limiters.login.hit(`pw:${user.id}`);
    if (wait) throw new HttpError(429, 'rate_limited', `Too many attempts. Try again in ${wait}s.`);
    const row = (await db.get<{ password_hash: string }>(`SELECT password_hash FROM users WHERE id = $id`, { id: user.id }))!;
    if (!(await verifyPassword(v.current, row.password_hash))) throw new HttpError(400, 'validation', 'current: Current password is wrong.');
    const hash = await hashPassword(v.next);
    await db.tx(async () => {
      await db.run(`UPDATE users SET password_hash = $h WHERE id = $id`, { h: hash, id: user.id });
      // sign out every other device; keep this one
      await db.run(`DELETE FROM sessions WHERE user_id = $u AND token_hash <> $t`, { u: user.id, t: c.get('tokenHash') });
    });
    await audit(db, user, 'Password changed', `${user.username} changed their password; other sessions were signed out.`);
    return c.body(null, 204);
  });

  return r;
}
