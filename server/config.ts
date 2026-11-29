/** Runtime configuration, read once from the environment. */
import { resolve } from 'node:path';

const num = (v: string | undefined, fallback: number) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : fallback;
};

export interface Config {
  port: number;
  host: string;
  /** Postgres connection string (Supabase). When unset, an embedded PGlite database is used. */
  databaseUrl: string | null;
  /** PGlite data directory when no DATABASE_URL is set; null keeps it in memory (tests). */
  pgliteDir: string | null;
  production: boolean;
  /** Session lifetime, sliding: every authenticated request extends it. */
  sessionTtlMs: number;
  /** Origins allowed to call the API with credentials besides the server's own. */
  allowedOrigins: string[];
  /** Built frontend served by the API process in production (null → API only). */
  staticDir: string | null;
  /** Mark cookies Secure (HTTPS only). On by default in production. */
  secureCookies: boolean;
  /** Trust X-Forwarded-For from a reverse proxy when rate limiting by address. */
  trustProxy: boolean;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const production = env.NODE_ENV === 'production';
  return {
    port: num(env.PORT, 8787),
    host: env.HOST || (production ? '0.0.0.0' : '127.0.0.1'),
    databaseUrl: env.DATABASE_URL || null,
    pgliteDir: env.CADENCE_PGLITE_DIR || resolve('data', 'pglite'),
    production,
    sessionTtlMs: num(env.CADENCE_SESSION_DAYS, 30) * 86_400_000,
    allowedOrigins: (env.CADENCE_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean),
    staticDir: production ? env.CADENCE_STATIC || resolve('dist') : null,
    secureCookies: env.CADENCE_SECURE_COOKIES ? env.CADENCE_SECURE_COOKIES === 'true' : production,
    trustProxy: env.CADENCE_TRUST_PROXY === 'true',
  };
}
