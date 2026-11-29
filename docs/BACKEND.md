# Cadence backend

A small Node API that owns all data. The web app talks only to it. The future mobile app will use the same endpoints with a bearer token.

| | |
|---|---|
| Runtime | Node ≥ 24, TypeScript run through `tsx` |
| HTTP | [Hono](https://hono.dev) on `@hono/node-server` |
| Database | Postgres. [Supabase](https://supabase.com) in production via `postgres` (postgres.js); an embedded [PGlite](https://pglite.dev) when `DATABASE_URL` is unset (local dev and tests) |
| Validation | Zod. The same schemas (`src/schemas/api.ts`) are used by the server and by the client |
| Auth | scrypt password hashes, random session tokens stored only as SHA-256 hashes |

## Running it

```bash
npm run dev                                   # API on :8787 + web on :5180 (Vite proxies /api)
npm run admin:create -- admin "Your Name"     # create or reset an admin (prompts for the password)
npm test                                      # includes the API integration tests (server/app.test.ts)

npm run build && NODE_ENV=production npm start   # one process: API + built web app on $PORT
```

Configuration lives in environment variables; see [`.env.example`](../.env.example). Without `DATABASE_URL` the data goes to an embedded Postgres in `data/pglite` (gitignored). Only one process can open that folder at a time, so stop `npm run dev` before running `admin:create` against it.

### Connecting Supabase

1. Create a project at [supabase.com](https://supabase.com/dashboard). Save the database password it asks for.
2. In the project, click **Connect** and copy the **Transaction pooler** connection string (port `6543`). Replace `[YOUR-PASSWORD]` with the password.
3. Put it in a `.env` file at the repo root as `DATABASE_URL=…`. `.env` is gitignored. Never commit it.
4. Run `npm run dev` (or `npm start`). The tables are created on first start. Migrations are tracked in `schema_migrations` and run once.
5. Create an admin: `npm run admin:create -- admin "Your Name"`.

The connection uses TLS, and prepared statements are off because the transaction pooler doesn't support them. Every table has row-level security turned on with no policies. That shuts Supabase's auto-generated REST API (the `anon` key) out completely. Only this server, connecting as the database owner, can read or write.

**Vercel (current production):** `vercel.json` runs `npm run build`, then `scripts/vercel-build.mjs`. That script writes a [Build Output API](https://vercel.com/docs/build-output-api/v3) bundle: the web app as static files, and the API (`server/vercel.ts`) as one Node function in `bom1`, next to the Supabase database. It serves every `/api/*` path. Set `DATABASE_URL` in the project's Production environment variables. `.vercelignore` keeps `.env` and `data/` out of uploads. Deploy with `npx vercel deploy --prod`.

**Other hosts:** the API is a Node process. Run it anywhere that runs Node, such as Render, Railway, Fly.io or a VPS, with `DATABASE_URL` set. All state lives in Postgres, including rate limits, so you can run several instances. In production the same process serves the built web app, so one service is enough. Set `CADENCE_TRUST_PROXY=true` behind the platform's proxy.

## Layout

```
server/
  index.ts        process entry: config → db → app → listen; graceful shutdown on SIGINT/SIGTERM
  app.ts          assembles middleware and routes (no process concerns, so tests drive it in-process)
  config.ts       environment → typed config
  db.ts           Postgres / PGlite drivers behind one async interface, named params, migrations, transactions
  auth.ts         sessions, auth middleware, role guards, CSRF guard, audit log, janitor
  security.ts     scrypt hashing, tokens, rate limiter (a Postgres table shared by all instances)
  http.ts         HttpError, body parsing/validation, id claiming, per-user "today", client IP
  repo.ts         row ↔ domain mapping and reads, always scoped by user
  services.ts     transaction rules and recurring posting, shared by routes
  defaults.ts     default categories, starting account, budget policy
  routes/         auth · me · ledger (accounts, categories, transactions, budgets) · planning (goals,
                  recurring, debts, split, tax) · admin
  cli/            create-admin
  app.test.ts     integration tests against an in-memory PGlite database
```

Domain math isn't duplicated. The server imports the same pure functions the client uses: `src/lib/finance.ts` (recurrence), `src/lib/debts.ts` (interest/principal split) and `src/lib/split.ts` (share validation).

## Auth

- **Web:** `POST /api/auth/login` sets an `httpOnly`, `SameSite=Lax` cookie (`Secure` in production). Page scripts can never read the token.
- **Mobile:** send `"mode": "token"` to get `{ user, token }`, then call with `Authorization: Bearer <token>`.
- Sessions expire after `CADENCE_SESSION_DAYS` without use. The expiry slides forward, written at most once a day.
- **CSRF:** every cookie-authenticated write must carry `X-Requested-With: cadence`. Browsers can't add that header cross-site without a CORS preflight, and preflights from unknown origins are refused. Bearer requests are exempt.
- **Failed attempts:** a wrong username and a wrong password get the same message, and a username that doesn't exist still costs a full hash check. Logins are limited to 10 per 15 minutes per address and per username. Sign-ups are limited to 5 per hour per address.
- **Status changes:** suspending a user deletes all of their sessions at once. Changing a password signs out every other device.
- **Roles:** `user` owns a personal ledger. `admin` sees and manages every account but has no ledger. The last active admin can't be suspended or deleted, and can't delete themselves.

## Conventions

- JSON in, JSON out. Writes must send `Content-Type: application/json`. Responses are `Cache-Control: no-store`.
- Errors look like `{ "error": { "code", "message", "details"? } }`. Codes: `validation`, `bad_request`, `unauthorized`, `forbidden`, `not_found`, `conflict`, `payload_too_large`, `rate_limited` (with `Retry-After`) and `internal`. Validation messages start with the field (`amount: Amount must be…`). Internal errors never expose SQL or stack traces.
- Money is integer **minor units** (paise or cents), capped at ±10¹³. Dates are real `YYYY-MM-DD` calendar dates.
- **Ids:** the client may send its own (`tx_9f2c4a1b…`, pattern `^[a-z]{2,6}_[A-Za-z0-9]{6,40}$`). This keeps optimistic UI stable and makes retries idempotent. An id that is already taken returns `409`; it never overwrites. If no id is sent, the server generates one.
- **Ownership:** every query is scoped to the caller. Fields like `userId` in a body are stripped. Referencing another user's account or category returns `400`. Another user's record looks the same as one that doesn't exist (`404`).
- **Time zone:** send `X-Timezone: Asia/Kolkata` (IANA). Recurring items then post on the user's calendar day, not the server's. Without it, the server uses UTC.
- **Body size:** 1 MB by default; 25 MB for `/me/import` and `/transactions/bulk`.

## Endpoints

All paths are under `/api`. 🔒 = signed in, 👤 = personal user, 🛡️ = admin.

### Auth
| | |
|---|---|
| `POST /auth/register` `{ name, username, password }` | create a personal account (seeded with default categories, a main account and the policy budgets) and sign in |
| `POST /auth/login` `{ username, password, mode? }` | sign in; `mode: "token"` returns a bearer token |
| `POST /auth/logout` | end this session |
| `GET /auth/session` | `{ user }` or `{ user: null }` |
| 🔒 `POST /auth/password` `{ current, next }` | change password; other sessions are revoked |

### Me
| | |
|---|---|
| 👤 `GET /me/workspace` | everything: user, accounts, categories, transactions, budgets, goals, recurring, debts, splitGroups, taxProfile. Posts due recurring items first |
| 🔒 `PATCH /me` `{ name?, currency? }` | update profile |
| 👤 `GET /me/export` | backup (version 2, no user ids) |
| 👤 `POST /me/import` | replace all data with a backup; ids are re-issued, dangling references are rejected, all or nothing |
| 👤 `POST /me/reset` `{ password }` | erase everything and re-seed defaults |
| 🔒 `DELETE /me` `{ password }` | delete the account and all of its data |

### Ledger (👤)
| | |
|---|---|
| `POST /accounts` · `PATCH /accounts/:id` · `DELETE /accounts/:id` | delete returns `{ result: "deleted" \| "archived" }`. An account used by transactions or schedules is archived instead |
| `POST /categories` · `PATCH /categories/:id` · `DELETE /categories/:id` | `kind` can't change after creation. A category in use is archived. Its budgets are removed either way |
| `POST /transactions` · `PATCH /transactions/:id` | transfers need two different own accounts and no category. Income and expense need an own category of the same kind |
| `POST /transactions/bulk` `{ items }` | up to 5000, all or nothing (CSV import, undo) |
| `POST /transactions/delete` `{ ids }` | `{ deleted }`; ids that aren't yours are ignored |
| `PUT /budgets` `{ id?, categoryId, period, limit, rollover }` | upsert, one budget per category and period; expense categories only |
| `DELETE /budgets/:id` | |

### Planning (👤)
| | |
|---|---|
| `POST /goals` (with optional starting `contributions`) · `PATCH /goals/:id` · `DELETE /goals/:id` | |
| `POST /goals/:id/contributions` `{ date, amount, note? }` · `DELETE /goals/:id/contributions/:cid` | negative amount = withdrawal; can't go below zero |
| `POST /recurring` | returns `{ recurring, transactions }`: anything already due is posted at once |
| `PATCH /recurring/:id` · `DELETE /recurring/:id` | deleting keeps posted transactions and unlinks them |
| `POST /recurring/:id/post` `{ transactionId? }` · `POST /recurring/:id/skip` · `POST /recurring/process` | post the next occurrence now, skip it, or catch up |
| `POST /debts` · `PATCH /debts/:id` · `DELETE /debts/:id` | |
| `POST /debts/:id/payments` `{ amount, date, accountId? }` · `DELETE /debts/:id/payments/:pid` | the server splits interest and principal. With an account, the payment is also logged as an expense under "Debt payments" |
| `POST /split-groups` · `DELETE /split-groups/:id` | at least 2 members with unique ids |
| `POST /split-groups/:id/expenses` · `DELETE /split-groups/:id/expenses/:eid` | payer and shares must be members; exact shares must add up to the amount and percent shares to 10000 bps |
| `POST /split-groups/:id/settlements` | between two different members |
| `PUT /tax-profile` | upsert |

### Admin (🛡️)
| | |
|---|---|
| `GET /admin/snapshot` | users, accounts, categories, transactions, the latest 2000 audit entries, policy |
| `POST /admin/users` `{ name, username, password, role }` | personal users are seeded like a sign-up |
| `PATCH /admin/users/:id` `{ status }` | suspend or activate (not yourself, not the last admin) |
| `DELETE /admin/users/:id` | the account and all of its data |
| `DELETE /admin/transactions/:id` | |
| `DELETE /admin/audit` | clear the audit trail (the clear itself is logged) |
| `PUT /admin/policy` `{ defaults }` | default monthly budgets by category name, for new accounts |

## Resource hygiene

- **Database:** a small connection pool (`CADENCE_DB_POOL`, default 5), with idle connections closed after 20 s. All SQL is literal with bound parameters. Multi-step writes run in one transaction that rolls back on any error. The transaction's connection follows the async call chain, so nested helpers join it. A duplicate key that slips past a check is reported as `409`, not `500`.
- **Timers:** the janitor (expired sessions, expired rate-limit windows, audit capped at 10,000 rows) runs on an `unref`'d interval, never overlaps itself, and is cleared by `dispose()`.
- **Rate limits:** one atomic upsert per attempt in `rate_limits`. Expired windows are deleted by the janitor, so the table stays small.
- **Shutdown:** the server stops accepting connections, finishes in-flight requests, then closes the database. A 10 s watchdog forces exit if that stalls.
- **Sockets:** idle connections time out after 30 s.
- **Client:** every request has a timeout. Responses for a previous session are dropped. Writes are serialised, and after a failure the client resyncs from the server once.
