// Packages the app for Vercel using the Build Output API (https://vercel.com/docs/build-output-api/v3).
// Run after `vite build`: the web app becomes static files and the API one bundled Node function.
import { build } from 'esbuild';
import { cpSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';

const out = '.vercel/output';
const fn = `${out}/functions/api.func`;
rmSync(out, { recursive: true, force: true }); // only the output folder; .vercel/project.json stays
mkdirSync(fn, { recursive: true });

cpSync('dist', `${out}/static`, { recursive: true });

await build({
  entryPoints: ['server/vercel.ts'],
  outfile: `${fn}/index.mjs`,
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  tsconfig: 'server/tsconfig.json', // resolves the shared `@/…` imports from src/
  // PGlite is the local stand-in for when DATABASE_URL is unset; production always has a URL
  external: ['@electric-sql/pglite'],
  // some bundled CommonJS dependencies call require(); give the ESM bundle one
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
  minify: true,
  sourcemap: false,
  legalComments: 'none',
  logLevel: 'warning',
});

writeFileSync(`${fn}/package.json`, JSON.stringify({ type: 'module' }));
writeFileSync(
  `${fn}/.vc-config.json`,
  JSON.stringify({
    runtime: 'nodejs22.x',
    handler: 'index.mjs',
    launcherType: 'Nodejs',
    shouldAddHelpers: false, // the raw request stream goes to Hono untouched
    maxDuration: 30,
    regions: ['bom1'], // Mumbai, next to the Supabase database (ap-south-1)
  }),
);

writeFileSync(
  `${out}/config.json`,
  JSON.stringify(
    {
      version: 3,
      routes: [
        // hashed build assets never change
        { src: '^/assets/(.*)$', headers: { 'cache-control': 'public, max-age=31536000, immutable' }, continue: true },
        { src: '^/api(/.*)?$', dest: '/api' },
        { handle: 'filesystem' },
        // client-side routes get the app shell
        { src: '^/(.*)$', dest: '/index.html' },
      ],
    },
    null,
    2,
  ),
);

console.log('[vercel-build] wrote', out);
