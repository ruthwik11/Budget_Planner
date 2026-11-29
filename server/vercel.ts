/**
 * Vercel serverless entry. scripts/vercel-build.mjs bundles this into one function that answers
 * every /api request; Vercel's CDN serves the built web app. All state is in Postgres (including rate
 * limits), so any number of instances can run. The database is opened once per instance and reused.
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import { getRequestListener } from '@hono/node-server';
import { createApp } from './app';
import { loadConfig } from './config';
import { openDb } from './db';

// Each instance holds few connections; Supabase's transaction pooler does the real pooling.
process.env.CADENCE_DB_POOL ??= '2';

const cfg = {
  ...loadConfig(),
  staticDir: null, // the CDN serves the web app
  trustProxy: true, // Vercel sets X-Forwarded-For to the real client address
  secureCookies: true, // always HTTPS
};

type Listener = ReturnType<typeof getRequestListener>;
let ready: Promise<Listener> | null = null;

function init(): Promise<Listener> {
  if (!cfg.databaseUrl) return Promise.reject(new Error('DATABASE_URL is not set for this deployment.'));
  return openDb({ url: cfg.databaseUrl }).then((db) => getRequestListener(createApp(db, cfg).app.fetch));
}

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  try {
    ready ??= init();
    const listen = await ready;
    await listen(req, res);
  } catch (e) {
    ready = null; // a failed start (database unreachable) is retried on the next request
    console.error('[cadence] startup failed', e);
    if (!res.headersSent) {
      res.writeHead(503, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      res.end(JSON.stringify({ error: { code: 'unavailable', message: 'The server is starting up or can’t reach its database. Try again shortly.' } }));
    }
  }
}
