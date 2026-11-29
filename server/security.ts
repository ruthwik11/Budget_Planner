/** Password hashing, session tokens and the shared rate limiter. */
import { createHash, randomBytes, scrypt, timingSafeEqual, type ScryptOptions } from 'node:crypto';
import type { Db } from './db';

const scryptAsync = (pw: string, salt: Buffer, len: number, opts: ScryptOptions) =>
  new Promise<Buffer>((res, rej) => scrypt(pw, salt, len, opts, (err, key) => (err ? rej(err) : res(key))));

// One of OWASP's equivalent scrypt settings (N=2^14, r=8, p=5). It trades memory for parallel passes:
// 16 MiB per hash instead of 128 MiB, so a burst of logins can't exhaust a small server's RAM.
const PARAMS = { N: 2 ** 14, r: 8, p: 5, maxmem: 32 * 1024 * 1024 };
const KEYLEN = 32;

/** `scrypt$N$r$p$salt$hash`, all base64url. Parameters travel with the hash so they can be raised later. */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await scryptAsync(password.normalize('NFKC'), salt, KEYLEN, PARAMS);
  return ['scrypt', PARAMS.N, PARAMS.r, PARAMS.p, salt.toString('base64url'), key.toString('base64url')].join('$');
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const [, N, r, p, saltB64, keyB64] = parts;
  const expected = Buffer.from(keyB64, 'base64url');
  const key = await scryptAsync(password.normalize('NFKC'), Buffer.from(saltB64, 'base64url'), expected.length, {
    N: Number(N), r: Number(r), p: Number(p), maxmem: PARAMS.maxmem,
  });
  return key.length === expected.length && timingSafeEqual(key, expected);
}

/** Verified against when a username doesn't exist, so a miss costs the same time as a wrong password. */
let dummy: Promise<string> | null = null;
export const dummyHash = () => (dummy ??= hashPassword(randomBytes(12).toString('hex')));

export const newToken = () => randomBytes(32).toString('base64url');
/** Only the hash of a session token is stored: a leaked database cannot be replayed as live sessions. */
export const hashToken = (token: string) => createHash('sha256').update(token).digest('base64url');

/**
 * Fixed-window limiter stored in Postgres, so every API instance (including serverless ones) shares
 * the same counts. One atomic upsert per hit; the janitor deletes expired windows.
 */
export class RateLimiter {
  constructor(
    private db: Db,
    private scope: string,
    private limit: number,
    private windowMs: number,
  ) {}

  /** Records a hit; returns seconds until retry when over the limit, else 0. */
  async hit(key: string, now = Date.now()): Promise<number> {
    const row = await this.db.get<{ count: number; reset_at: number }>(
      `INSERT INTO rate_limits (key, count, reset_at) VALUES ($k, 1, $reset)
       ON CONFLICT (key) DO UPDATE SET
         count    = CASE WHEN rate_limits.reset_at <= $now THEN 1 ELSE rate_limits.count + 1 END,
         reset_at = CASE WHEN rate_limits.reset_at <= $now THEN excluded.reset_at ELSE rate_limits.reset_at END
       RETURNING count, reset_at`,
      { k: `${this.scope}:${key}`.slice(0, 200), reset: now + this.windowMs, now },
    );
    return row && row.count > this.limit ? Math.max(1, Math.ceil((row.reset_at - now) / 1000)) : 0;
  }

  async reset(key: string) {
    await this.db.run(`DELETE FROM rate_limits WHERE key = $k`, { k: `${this.scope}:${key}`.slice(0, 200) });
  }
}
