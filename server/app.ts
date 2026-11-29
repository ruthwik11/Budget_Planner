/** Assembles the API. Kept free of process-level concerns (ports, signals) so tests can drive it in-process. */
import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { cors } from 'hono/cors';
import { secureHeaders } from 'hono/secure-headers';
import { serveStatic } from '@hono/node-server/serve-static';
import { readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { csrfGuard, sessionMiddleware, startJanitor } from './auth';
import type { Config } from './config';
import { isUniqueViolation, type Db } from './db';
import { HttpError, type Env } from './http';
import { adminRoutes } from './routes/admin';
import { authRoutes } from './routes/auth';
import { ledgerRoutes } from './routes/ledger';
import { meRoutes } from './routes/me';
import { planningRoutes } from './routes/planning';
import { RateLimiter } from './security';

const MB = 1024 * 1024;

export interface AppOptions {
  /** Attempts per window: logins per 15 min (per address and per username), sign-ups per hour per address. */
  limits?: { login: number; register: number };
}

export function createApp(db: Db, cfg: Config, opts: AppOptions = {}) {
  const limits = opts.limits ?? { login: 10, register: 5 };
  const limiters = {
    login: new RateLimiter(db, 'login', limits.login, 15 * 60_000),
    register: new RateLimiter(db, 'register', limits.register, 60 * 60_000),
  };
  const stopJanitor = startJanitor(db);

  const app = new Hono<Env>();

  app.onError((err, c) => {
    if (err instanceof HttpError) {
      if (err.status === 429) c.header('Retry-After', String(err.message.match(/(\d+)s/)?.[1] ?? 60));
      return c.json({ error: { code: err.code, message: err.message, ...(err.details !== undefined && { details: err.details }) } }, err.status);
    }
    // a race past an existence check that the database's unique index caught
    if (isUniqueViolation(err)) return c.json({ error: { code: 'conflict', message: 'That already exists.' } }, 409);
    // Never leak internals (SQL, stack traces) to clients; log them server-side instead.
    console.error(`[api] ${c.req.method} ${c.req.path}`, err);
    return c.json({ error: { code: 'internal', message: 'Something went wrong on our side.' } }, 500);
  });

  app.use('*', secureHeaders({ crossOriginResourcePolicy: 'same-origin', referrerPolicy: 'strict-origin-when-cross-origin' }));

  const api = new Hono<Env>();
  api.use('*', async (c, next) => {
    await next();
    c.header('Cache-Control', 'no-store'); // personal data must never sit in shared caches
  });
  if (cfg.allowedOrigins.length)
    api.use('*', cors({ origin: cfg.allowedOrigins, credentials: true, allowHeaders: ['Content-Type', 'Authorization', 'X-Requested-With', 'X-Timezone'] }));
  api.use('*', async (c, next) => {
    const big = c.req.path.endsWith('/me/import') || c.req.path.endsWith('/transactions/bulk');
    return bodyLimit({
      maxSize: big ? 25 * MB : 1 * MB,
      onError: () => {
        throw new HttpError(413, 'payload_too_large', `Request body is too large (limit ${big ? 25 : 1} MB).`);
      },
    })(c, next);
  });
  api.use('*', async (c, next) => {
    const m = c.req.method;
    // HTTP/1.1 framing decides whether there is a body: Transfer-Encoding, or a Content-Length above 0.
    // Without either there is none (e.g. sign-out), whatever stream object the server adapter creates.
    const hasBody = c.req.header('transfer-encoding') !== undefined || Number(c.req.header('content-length') ?? 0) > 0;
    if ((m === 'POST' || m === 'PUT' || m === 'PATCH' || m === 'DELETE') && hasBody && !c.req.header('content-type')?.includes('application/json'))
      throw new HttpError(415, 'bad_request', 'Send JSON (Content-Type: application/json).');
    await next();
  });
  api.use('*', csrfGuard);
  api.use('*', sessionMiddleware(db, cfg));

  api.get('/health', (c) => c.json({ ok: true }));
  api.route('/auth', authRoutes(db, cfg, limiters));
  api.route('/me', meRoutes(db));
  api.route('/admin', adminRoutes(db));
  api.route('/', ledgerRoutes(db));
  api.route('/', planningRoutes(db));
  // Unknown API paths are a JSON 404 — never the SPA's index.html (sub-app notFound handlers don't
  // fire once mounted, so this is registered on the root, ahead of the static fallback).
  const apiNotFound = (c: Context) => c.json({ error: { code: 'not_found', message: 'No such endpoint.' } }, 404);
  app.route('/api', api);
  app.all('/api/*', apiNotFound);
  app.all('/api', apiNotFound);
  app.notFound((c) => c.text('Not found', 404));

  if (cfg.staticDir) {
    const root = relative(process.cwd(), cfg.staticDir) || '.';
    const indexHtml = readFileSync(join(cfg.staticDir, 'index.html'), 'utf8');
    // hashed build assets can be cached forever; everything else revalidates
    app.use('/assets/*', async (c, next) => {
      await next();
      if (c.res.ok) c.header('Cache-Control', 'public, max-age=31536000, immutable');
    });
    app.use('*', serveStatic({ root }));
    app.get('*', (c) => c.html(indexHtml)); // SPA fallback for client-side routes
  }

  return {
    app,
    dispose() {
      stopJanitor();
    },
  };
}
