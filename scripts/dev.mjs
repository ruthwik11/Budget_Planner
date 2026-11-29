// Runs the API (restarting on change) and the Vite dev server together; Ctrl+C stops both.
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

const require = createRequire(import.meta.url);
const tsx = require.resolve('tsx/cli');
// vite doesn't export its bin path, so locate it through its package.json
const vitePkg = require.resolve('vite/package.json');
const vite = join(dirname(vitePkg), require(vitePkg).bin.vite);

// PORT (if a tool sets it) is meant for the page the browser opens, i.e. Vite. The API keeps its own
// port, which Vite's /api proxy points at.
const webPort = process.env.PORT;
const { PORT: _ignored, ...apiEnv } = process.env;

let stopping = false;
const procs = [
  // the API reads .env (DATABASE_URL etc.); variables already set in the environment win
  ['api', ['--env-file-if-exists=.env', tsx, 'watch', '--clear-screen=false', '--tsconfig', 'server/tsconfig.json', 'server/index.ts'], apiEnv],
  ['web', webPort ? [vite, '--port', webPort] : [vite], process.env],
].map(([name, args, env]) => {
  const p = spawn(process.execPath, args, { stdio: ['ignore', 'pipe', 'pipe'], env });
  // forward output line by line with a prefix, so both logs stay readable in one terminal
  const relay = (stream, out) => {
    let buf = '';
    stream.setEncoding('utf8');
    stream.on('data', (chunk) => {
      buf += chunk;
      const lines = buf.split('\n');
      buf = lines.pop();
      for (const l of lines) out.write(`[${name}] ${l}\n`);
    });
    stream.on('end', () => buf && out.write(`[${name}] ${buf}\n`));
  };
  relay(p.stdout, process.stdout);
  relay(p.stderr, process.stderr);
  p.on('exit', (code) => {
    if (stopping) return;
    console.log(`[dev] ${name} exited (${code}); stopping`);
    stop(code ?? 1);
  });
  return p;
});

function stop(code = 0) {
  stopping = true;
  for (const p of procs) if (p.exitCode === null) p.kill();
  setTimeout(() => process.exit(code), 500).unref();
}
process.on('SIGINT', () => stop(0));
process.on('SIGTERM', () => stop(0));
