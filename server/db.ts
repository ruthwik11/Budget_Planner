/**
 * Postgres access. Production talks to Supabase (or any Postgres) through `DATABASE_URL`; local
 * development and tests use PGlite, a real Postgres compiled to WebAssembly, so both run the exact
 * same SQL and migrations.
 *
 * Queries use named parameters (`$userId`), translated once per SQL string into Postgres's
 * positional `$1`. Transactions are tracked with AsyncLocalStorage, so any query made inside
 * `db.tx(...)` — however deep in the call stack — runs on the transaction's connection.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import { mkdirSync } from 'node:fs';

export type Param = string | number | boolean | null | undefined;
type Params = Record<string, Param>;

export interface Db {
  get<T>(sql: string, params?: Params): Promise<T | undefined>;
  all<T>(sql: string, params?: Params): Promise<T[]>;
  run(sql: string, params?: Params): Promise<{ changes: number }>;
  /** Runs `fn` atomically; any throw rolls everything back. Nested calls join the outer transaction. */
  tx<T>(fn: () => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

/** Postgres's code for a UNIQUE / PRIMARY KEY violation. */
export const isUniqueViolation = (e: unknown) => (e as { code?: string } | null)?.code === '23505';

// ───────────────────────── named → positional parameters ─────────────────────────

interface Compiled {
  text: string;
  names: string[];
}
/** Keyed by SQL text. All SQL in the codebase is literal, so this cache has a fixed size. */
const compiled = new Map<string, Compiled>();
function compile(sql: string): Compiled {
  let c = compiled.get(sql);
  if (!c) {
    const names: string[] = [];
    // `$name` → `$n`, reusing the same position for a repeated name. Skips `::casts` and `$1` forms.
    const text = sql.replace(/\$([A-Za-z_]\w*)/g, (_, name: string) => {
      let i = names.indexOf(name);
      if (i < 0) i = names.push(name) - 1;
      return `$${i + 1}`;
    });
    c = { text, names };
    compiled.set(sql, c);
  }
  return c;
}
function bind(sql: string, params: Params) {
  const c = compile(sql);
  const values = c.names.map((n) => {
    if (!(n in params)) throw new Error(`Missing SQL parameter $${n}`);
    const v = params[n];
    return v === undefined ? null : v;
  });
  return { text: c.text, values };
}

// ───────────────────────── migrations ─────────────────────────

const MIGRATIONS: string[] = [
  `
  CREATE TABLE users (
    seq           bigint GENERATED ALWAYS AS IDENTITY,
    id            text PRIMARY KEY,
    username      text NOT NULL UNIQUE CHECK (username = lower(username)),
    name          text NOT NULL,
    role          text NOT NULL CHECK (role IN ('user','admin')),
    status        text NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended')),
    password_hash text NOT NULL,
    currency      text NOT NULL DEFAULT 'INR',
    created_at    text NOT NULL
  );

  CREATE TABLE sessions (
    token_hash text PRIMARY KEY,
    user_id    text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at bigint NOT NULL,
    expires_at bigint NOT NULL,
    user_agent text
  );
  CREATE INDEX sessions_user ON sessions(user_id);
  CREATE INDEX sessions_expiry ON sessions(expires_at);

  CREATE TABLE accounts (
    seq             bigint GENERATED ALWAYS AS IDENTITY,
    id              text PRIMARY KEY,
    user_id         text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name            text NOT NULL,
    type            text NOT NULL CHECK (type IN ('checking','savings','credit','cash','investment')),
    opening_balance bigint NOT NULL,
    color           text NOT NULL,
    archived        boolean NOT NULL DEFAULT false
  );
  CREATE INDEX accounts_user ON accounts(user_id, seq);

  CREATE TABLE categories (
    seq      bigint GENERATED ALWAYS AS IDENTITY,
    id       text PRIMARY KEY,
    user_id  text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name     text NOT NULL,
    kind     text NOT NULL CHECK (kind IN ('income','expense')),
    icon     text NOT NULL,
    color    text NOT NULL,
    archived boolean NOT NULL DEFAULT false
  );
  CREATE INDEX categories_user ON categories(user_id, seq);

  CREATE TABLE recurring (
    seq            bigint GENERATED ALWAYS AS IDENTITY,
    id             text PRIMARY KEY,
    user_id        text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    type           text NOT NULL CHECK (type IN ('income','expense')),
    title          text NOT NULL,
    amount         bigint NOT NULL CHECK (amount > 0),
    category_id    text NOT NULL REFERENCES categories(id),
    account_id     text NOT NULL REFERENCES accounts(id),
    payment_method text NOT NULL,
    frequency      text NOT NULL CHECK (frequency IN ('daily','weekly','monthly','yearly')),
    interval_n     integer NOT NULL CHECK (interval_n BETWEEN 1 AND 52),
    start_date     text NOT NULL,
    end_date       text,
    last_posted    text,
    auto_post      boolean NOT NULL,
    active         boolean NOT NULL
  );
  CREATE INDEX recurring_user ON recurring(user_id, seq);
  CREATE INDEX recurring_category ON recurring(category_id);
  CREATE INDEX recurring_account ON recurring(account_id);

  CREATE TABLE transactions (
    id             text PRIMARY KEY,
    user_id        text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    type           text NOT NULL CHECK (type IN ('income','expense','transfer')),
    title          text NOT NULL,
    amount         bigint NOT NULL CHECK (amount > 0),
    date           text NOT NULL,
    category_id    text REFERENCES categories(id),
    account_id     text NOT NULL REFERENCES accounts(id),
    to_account_id  text REFERENCES accounts(id),
    payment_method text NOT NULL,
    tags           text NOT NULL DEFAULT '[]',
    notes          text,
    recurring_id   text REFERENCES recurring(id) ON DELETE SET NULL,
    created_at     bigint NOT NULL
  );
  CREATE INDEX transactions_user_date ON transactions(user_id, date DESC, created_at DESC);
  CREATE INDEX transactions_category ON transactions(category_id);
  CREATE INDEX transactions_account ON transactions(account_id);
  CREATE INDEX transactions_to_account ON transactions(to_account_id);
  CREATE INDEX transactions_recurring ON transactions(recurring_id);

  CREATE TABLE budgets (
    seq          bigint GENERATED ALWAYS AS IDENTITY,
    id           text PRIMARY KEY,
    user_id      text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    category_id  text NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
    period       text NOT NULL CHECK (period IN ('weekly','monthly','yearly')),
    limit_amount bigint NOT NULL CHECK (limit_amount >= 0),
    rollover     boolean NOT NULL,
    UNIQUE (user_id, category_id, period)
  );

  CREATE TABLE goals (
    seq        bigint GENERATED ALWAYS AS IDENTITY,
    id         text PRIMARY KEY,
    user_id    text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title      text NOT NULL,
    target     bigint NOT NULL CHECK (target > 0),
    deadline   text,
    color      text NOT NULL,
    icon       text NOT NULL,
    created_at text NOT NULL
  );
  CREATE INDEX goals_user ON goals(user_id, seq);

  CREATE TABLE goal_contributions (
    seq     bigint GENERATED ALWAYS AS IDENTITY,
    id      text PRIMARY KEY,
    goal_id text NOT NULL REFERENCES goals(id) ON DELETE CASCADE,
    date    text NOT NULL,
    amount  bigint NOT NULL,
    note    text
  );
  CREATE INDEX contributions_goal ON goal_contributions(goal_id, seq);

  CREATE TABLE debts (
    seq        bigint GENERATED ALWAYS AS IDENTITY,
    id         text PRIMARY KEY,
    user_id    text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name       text NOT NULL,
    lender     text NOT NULL,
    kind       text NOT NULL,
    original   bigint NOT NULL CHECK (original >= 0),
    opening    bigint NOT NULL CHECK (opening >= 0),
    apr_bps    integer NOT NULL CHECK (apr_bps BETWEEN 0 AND 10000),
    payment    bigint NOT NULL CHECK (payment > 0),
    due_day    integer NOT NULL CHECK (due_day BETWEEN 1 AND 28),
    start_date text NOT NULL,
    color      text NOT NULL
  );
  CREATE INDEX debts_user ON debts(user_id, seq);

  CREATE TABLE debt_payments (
    seq       bigint GENERATED ALWAYS AS IDENTITY,
    id        text PRIMARY KEY,
    debt_id   text NOT NULL REFERENCES debts(id) ON DELETE CASCADE,
    date      text NOT NULL,
    amount    bigint NOT NULL CHECK (amount > 0),
    interest  bigint NOT NULL CHECK (interest >= 0),
    principal bigint NOT NULL CHECK (principal >= 0)
  );
  CREATE INDEX debt_payments_debt ON debt_payments(debt_id, seq);

  CREATE TABLE split_groups (
    seq        bigint GENERATED ALWAYS AS IDENTITY,
    id         text PRIMARY KEY,
    user_id    text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name       text NOT NULL,
    icon       text NOT NULL,
    color      text NOT NULL,
    members    text NOT NULL,
    created_at text NOT NULL
  );
  CREATE INDEX split_groups_user ON split_groups(user_id, seq);

  CREATE TABLE split_expenses (
    seq      bigint GENERATED ALWAYS AS IDENTITY,
    id       text PRIMARY KEY,
    group_id text NOT NULL REFERENCES split_groups(id) ON DELETE CASCADE,
    title    text NOT NULL,
    amount   bigint NOT NULL CHECK (amount > 0),
    date     text NOT NULL,
    paid_by  text NOT NULL,
    mode     text NOT NULL CHECK (mode IN ('equal','exact','percent')),
    shares   text NOT NULL
  );
  CREATE INDEX split_expenses_group ON split_expenses(group_id, seq);

  CREATE TABLE split_settlements (
    seq         bigint GENERATED ALWAYS AS IDENTITY,
    id          text PRIMARY KEY,
    group_id    text NOT NULL REFERENCES split_groups(id) ON DELETE CASCADE,
    date        text NOT NULL,
    from_member text NOT NULL,
    to_member   text NOT NULL,
    amount      bigint NOT NULL CHECK (amount > 0)
  );
  CREATE INDEX split_settlements_group ON split_settlements(group_id, seq);

  CREATE TABLE tax_profiles (
    user_id            text PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    gross_override     bigint,
    sec80c             bigint NOT NULL,
    sec80d             bigint NOT NULL,
    sec80ccd1b         bigint NOT NULL,
    home_loan_interest bigint NOT NULL,
    hra_exemption      bigint NOT NULL,
    other_deductions   bigint NOT NULL
  );

  CREATE TABLE audit_log (
    seq      bigint GENERATED ALWAYS AS IDENTITY,
    id       text PRIMARY KEY,
    at       bigint NOT NULL,
    actor_id text,
    actor    text NOT NULL,
    action   text NOT NULL,
    details  text NOT NULL
  );
  CREATE INDEX audit_seq ON audit_log(seq);

  CREATE TABLE settings (
    key   text PRIMARY KEY,
    value text NOT NULL
  );

  -- fixed-window rate limits, shared by every API instance (serverless-safe)
  CREATE TABLE rate_limits (
    key      text PRIMARY KEY,
    count    integer NOT NULL,
    reset_at bigint NOT NULL
  );
  CREATE INDEX rate_limits_reset ON rate_limits(reset_at);
  `,
  // Supabase exposes the public schema over its auto-generated REST API. This app only talks to
  // the database through its own server, so lock that door: with RLS on and no policies, the
  // anon/authenticated roles can read or write nothing. (The server's connection bypasses RLS.)
  `
  DO $do$
  DECLARE t text;
  BEGIN
    FOREACH t IN ARRAY ARRAY['users','sessions','accounts','categories','recurring','transactions','budgets','goals',
      'goal_contributions','debts','debt_payments','split_groups','split_expenses','split_settlements','tax_profiles',
      'audit_log','settings','rate_limits','schema_migrations']
    LOOP
      EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    END LOOP;
  END
  $do$;
  `,
];

/** Applies pending migrations, one transaction each. Safe to run on every start. */
async function migrate(exec: (sql: string) => Promise<void>, query: <T>(sql: string) => Promise<T[]>) {
  await exec(`CREATE TABLE IF NOT EXISTS schema_migrations (version integer PRIMARY KEY, applied_at bigint NOT NULL)`);
  const done = new Set((await query<{ version: number }>(`SELECT version FROM schema_migrations`)).map((r) => Number(r.version)));
  for (let v = 1; v <= MIGRATIONS.length; v++) {
    if (done.has(v)) continue;
    try {
      await exec(`BEGIN; ${MIGRATIONS[v - 1]}; INSERT INTO schema_migrations (version, applied_at) VALUES (${v}, ${Date.now()}); COMMIT;`);
    } catch (e) {
      await exec('ROLLBACK').catch(() => undefined);
      // Two instances starting together: if the other one applied this version meanwhile, carry on.
      const now = await query<{ version: number }>(`SELECT version FROM schema_migrations WHERE version = ${v}`);
      if (!now.length) throw e;
    }
  }
}

// ───────────────────────── drivers ─────────────────────────

/** Opens the database: Postgres when a URL is given, otherwise PGlite (a directory, or in memory). */
export async function openDb(opts: { url?: string | null; dataDir?: string | null }): Promise<Db> {
  return opts.url ? openPostgres(opts.url) : openPglite(opts.dataDir ?? null);
}

async function openPostgres(url: string): Promise<Db> {
  const { default: postgres } = await import('postgres');
  const local = /@(localhost|127\.0\.0\.1)(:|\/)/.test(url);
  const sql = postgres(url, {
    // Supabase's transaction pooler (port 6543) doesn't support prepared statements
    prepare: false,
    ssl: local ? false : 'require',
    max: Number(process.env.CADENCE_DB_POOL) || 5,
    idle_timeout: 20, // seconds: idle connections are closed, not hoarded
    connect_timeout: 15,
    onnotice: () => undefined,
    // bigint (int8) columns hold money and timestamps; all fit safely in a JS number (capped at 1e13)
    types: { bigint: { to: 20, from: [20], parse: (x: string) => Number(x), serialize: (x: number) => String(x) } },
  });
  type Runner = typeof sql;
  const als = new AsyncLocalStorage<Runner>();
  const conn = () => als.getStore() ?? sql;
  const query = async <T>(text: string, params: Params = {}) => {
    const b = bind(text, params);
    return (await conn().unsafe(b.text, b.values as never[])) as unknown as T[] & { count: number };
  };

  await migrate(
    async (s) => void (await sql.unsafe(s)),
    async <T>(s: string) => (await sql.unsafe(s)) as unknown as T[],
  );

  return {
    get: async (s, p) => (await query(s, p))[0] as never,
    all: async (s, p) => [...(await query(s, p))] as never,
    run: async (s, p) => ({ changes: (await query(s, p)).count }),
    tx: (fn) => (als.getStore() ? fn() : (sql.begin((t) => als.run(t as unknown as Runner, fn)) as Promise<never>)),
    close: () => sql.end({ timeout: 5 }),
  };
}

async function openPglite(dataDir: string | null): Promise<Db> {
  const { PGlite } = await import('@electric-sql/pglite');
  if (dataDir) mkdirSync(dataDir, { recursive: true });
  // int8 (bigint) holds money and timestamps; all fit safely in a JS number, same as the postgres driver
  const pg = new PGlite(dataDir ?? undefined, { parsers: { 20: (x: string) => Number(x) } });
  await pg.waitReady;
  type Runner = Pick<typeof pg, 'query' | 'exec'>;
  const als = new AsyncLocalStorage<Runner>();
  const conn = (): Runner => als.getStore() ?? pg;
  const query = async (text: string, params: Params = {}) => {
    const b = bind(text, params);
    return conn().query<Record<string, unknown>>(b.text, b.values);
  };

  await migrate(
    async (s) => void (await pg.exec(s)),
    async <T>(s: string) => (await pg.query<T>(s)).rows,
  );

  return {
    get: async (s, p) => (await query(s, p)).rows[0] as never,
    all: async (s, p) => (await query(s, p)).rows as never,
    run: async (s, p) => ({ changes: (await query(s, p)).affectedRows ?? 0 }),
    tx: (fn) => (als.getStore() ? fn() : pg.transaction((t) => als.run(t, fn))),
    close: () => pg.close(),
  };
}
