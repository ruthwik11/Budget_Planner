/** Process entry: open the database, serve the API, and shut down cleanly on SIGINT/SIGTERM. */
import { serve } from '@hono/node-server';
import { createApp } from './app';
import { loadConfig } from './config';
import { openDb } from './db';

const cfg = loadConfig();
const db = await openDb({ url: cfg.databaseUrl, dataDir: cfg.pgliteDir });
const { app, dispose } = createApp(db, cfg);

const server = serve({ fetch: app.fetch, port: cfg.port, hostname: cfg.host }, (info) => {
  console.log(`[cadence] API listening on http://${info.address}:${info.port} (db: ${cfg.databaseUrl ? 'postgres' : `pglite ${cfg.pgliteDir}`})`);
});
// Bound how long a slow or stalled client can hold a socket open.
server.setTimeout(30_000);

let closing = false;
function shutdown(signal: string) {
  if (closing) return;
  closing = true;
  console.log(`[cadence] ${signal} received, shutting down…`);
  const force = setTimeout(() => process.exit(1), 10_000);
  force.unref();
  server.close(async () => {
    dispose();
    await db.close().catch(() => undefined);
    process.exit(0);
  });
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
