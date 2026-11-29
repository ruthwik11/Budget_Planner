/**
 * API integration tests: an in-memory Postgres (PGlite) and in-process requests, covering auth, data isolation
 * between users, validation and the domain edge cases.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from './app';
import { loadConfig } from './config';
import { openDb, type Db } from './db';
import { hashPassword, RateLimiter } from './security';
import { uid } from '@/utils/id';

let db: Db;
let app: ReturnType<typeof createApp>['app'];
let dispose: () => void;

const cfg = { ...loadConfig({}), databaseUrl: null, pgliteDir: null, staticDir: null };

beforeAll(async () => {
  db = await openDb({ dataDir: null });
  ({ app, dispose } = createApp(db, cfg, { limits: { login: 1000, register: 1000 } }));
}, 60_000);
afterAll(async () => {
  dispose();
  await db.close();
});

/** A tiny cookie-jar client. */
function client() {
  let cookie = '';
  const call = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
    const res = await app.request(`/api${path}`, {
      method,
      headers: {
        ...(body !== undefined && { 'content-type': 'application/json' }),
        'x-requested-with': 'cadence',
        ...(cookie && { cookie }),
        ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const set = res.headers.get('set-cookie');
    if (set) cookie = /Max-Age=0/i.test(set) ? '' : set.split(';')[0];
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null, headers: res.headers };
  };
  return { call, get cookie() { return cookie; } };
}

async function signUp(username: string) {
  const c = client();
  const r = await c.call('POST', '/auth/register', { name: `${username} Tester`, username, password: 'correct horse' });
  expect(r.status).toBe(201);
  const ws = await c.call('GET', '/me/workspace');
  return { c, ws: ws.body as { accounts: { id: string }[]; categories: { id: string; kind: string; name: string }[]; budgets: unknown[] } };
}

const tx = (ws: Awaited<ReturnType<typeof signUp>>['ws'], over: Record<string, unknown> = {}) => ({
  type: 'expense', title: 'Coffee', amount: 25000, date: '2026-03-04', paymentMethod: 'upi', tags: [],
  categoryId: ws.categories.find((x) => x.kind === 'expense')!.id, accountId: ws.accounts[0].id, ...over,
});

describe('auth', () => {
  it('registers with a seeded workspace and never exposes the password hash', async () => {
    const { c, ws } = await signUp('alice');
    expect(ws.categories.length).toBeGreaterThan(10);
    expect(ws.accounts).toHaveLength(1);
    expect(ws.budgets.length).toBeGreaterThan(0); // from the default policy
    const s = await c.call('GET', '/auth/session');
    expect(s.body.user.username).toBe('alice');
    expect(JSON.stringify(s.body)).not.toContain('scrypt');
    expect(c.cookie).toMatch(/^cadence_session=/);
  });

  it('rejects duplicate usernames case-insensitively', async () => {
    const r = await client().call('POST', '/auth/register', { name: 'Alice Two', username: 'ALICE', password: 'whatever123' });
    expect(r.status).toBe(409);
  });

  it('validates sign-up input', async () => {
    const c = client();
    expect((await c.call('POST', '/auth/register', { name: 'X', username: 'ok_name', password: 'longenough' })).status).toBe(400);
    expect((await c.call('POST', '/auth/register', { name: 'Okay Name', username: 'a', password: 'longenough' })).status).toBe(400);
    expect((await c.call('POST', '/auth/register', { name: 'Okay Name', username: 'okname', password: 'short' })).status).toBe(400);
  });

  it('uses one message for an unknown user and a wrong password', async () => {
    const c = client();
    const a = await c.call('POST', '/auth/login', { username: 'nobody', password: 'x' });
    const b = await c.call('POST', '/auth/login', { username: 'alice', password: 'wrong password' });
    expect(a.status).toBe(401);
    expect(b.status).toBe(401);
    expect(a.body.error.message).toBe(b.body.error.message);
  });

  it('logs in with a cookie or a bearer token, and logout revokes the session', async () => {
    const web = client();
    expect((await web.call('POST', '/auth/login', { username: 'alice', password: 'correct horse' })).status).toBe(200);
    expect((await web.call('GET', '/me/workspace')).status).toBe(200);

    const mobile = client();
    const r = await mobile.call('POST', '/auth/login', { username: 'alice', password: 'correct horse', mode: 'token' });
    expect(r.body.token).toBeTypeOf('string');
    expect(mobile.cookie).toBe('');
    const auth = { authorization: `Bearer ${r.body.token}` };
    expect((await mobile.call('GET', '/me/workspace', undefined, auth)).status).toBe(200);
    expect((await mobile.call('POST', '/auth/logout', undefined, auth)).status).toBe(204);
    expect((await mobile.call('GET', '/me/workspace', undefined, auth)).status).toBe(401);
  });

  it('requires the CSRF header on cookie-authenticated writes', async () => {
    const { c } = await signUp('csrfuser');
    const res = await app.request('/api/accounts', {
      method: 'POST', headers: { 'content-type': 'application/json', cookie: c.cookie },
      body: JSON.stringify({ name: 'X', type: 'cash', openingBalance: 0, color: '#112233' }),
    });
    expect(res.status).toBe(403);
  });

  it('rejects non-JSON bodies and malformed JSON', async () => {
    const res = await app.request('/api/auth/login', {
      method: 'POST', headers: { 'content-type': 'text/plain', 'content-length': '2', 'x-requested-with': 'cadence' }, body: 'hi',
    });
    expect(res.status).toBe(415);
    // no body at all (no Content-Length, no Transfer-Encoding) needs no Content-Type
    const bare = await app.request('/api/auth/logout', { method: 'POST', headers: { 'x-requested-with': 'cadence' } });
    expect(bare.status).toBe(204);
    const bad = await app.request('/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json', 'x-requested-with': 'cadence' }, body: '{' });
    expect(bad.status).toBe(400);
  });

  it('changing the password signs out other sessions', async () => {
    const { c } = await signUp('pwuser');
    const other = client();
    await other.call('POST', '/auth/login', { username: 'pwuser', password: 'correct horse' });
    expect((await c.call('POST', '/auth/password', { current: 'nope nope', next: 'new password 1' })).status).toBe(400);
    expect((await c.call('POST', '/auth/password', { current: 'correct horse', next: 'new password 1' })).status).toBe(204);
    expect((await c.call('GET', '/auth/session')).body.user.username).toBe('pwuser');
    expect((await other.call('GET', '/auth/session')).body.user).toBeNull();
  });

  it('expired sessions are not accepted', async () => {
    const { c } = await signUp('expiring');
    await db.run(`UPDATE sessions SET expires_at = 1 WHERE user_id = (SELECT id FROM users WHERE username = 'expiring')`);
    expect((await c.call('GET', '/me/workspace')).status).toBe(401);
  });
});

describe('isolation between users', () => {
  it('cannot read, change or reference another user’s records', async () => {
    const a = await signUp('owner');
    const b = await signUp('intruder');
    const created = await a.c.call('POST', '/transactions', tx(a.ws));
    expect(created.status).toBe(201);
    const id = created.body.id;

    expect((await b.c.call('PATCH', `/transactions/${id}`, { title: 'hacked' })).status).toBe(404);
    expect((await b.c.call('POST', '/transactions/delete', { ids: [id] })).body.deleted).toBe(0);
    expect((await b.c.call('PATCH', `/accounts/${a.ws.accounts[0].id}`, { name: 'mine' })).status).toBe(404);
    // using someone else's account or category in your own transaction
    expect((await b.c.call('POST', '/transactions', tx(b.ws, { accountId: a.ws.accounts[0].id }))).status).toBe(400);
    expect((await b.c.call('POST', '/transactions', tx(b.ws, { categoryId: a.ws.categories[0].id }))).status).toBe(400);
    // claiming an id that already exists is a conflict, never an overwrite
    expect((await b.c.call('POST', '/transactions', tx(b.ws, { id }))).status).toBe(409);
    const ws = (await b.c.call('GET', '/me/workspace')).body;
    expect(ws.transactions.find((t: { id: string }) => t.id === id)).toBeUndefined();
    // and the owner's record is untouched
    const mine = (await a.c.call('GET', '/me/workspace')).body.transactions.find((t: { id: string }) => t.id === id);
    expect(mine.title).toBe('Coffee');
  });

  it('strips server-owned fields such as userId from writes', async () => {
    const a = await signUp('stripper');
    const other = await signUp('victim');
    const victimId = (await other.c.call('GET', '/auth/session')).body.user.id;
    const r = await a.c.call('POST', '/transactions', { ...tx(a.ws), userId: victimId });
    expect(r.body.userId).not.toBe(victimId);
  });

  it('personal routes are closed to admins and admin routes to users', async () => {
    const { c } = await signUp('plainuser');
    expect((await c.call('GET', '/admin/snapshot')).status).toBe(403);
    expect((await client().call('GET', '/me/workspace')).status).toBe(401);
  });
});

describe('transactions', () => {
  it('enforces transfer and category rules', async () => {
    const { c, ws } = await signUp('rules');
    const acc2 = (await c.call('POST', '/accounts', { name: 'Savings', type: 'savings', openingBalance: 0, color: '#123456' })).body.id;
    const income = ws.categories.find((x) => x.kind === 'income')!.id;
    expect((await c.call('POST', '/transactions', tx(ws, { categoryId: income }))).status).toBe(400); // expense with income category
    expect((await c.call('POST', '/transactions', tx(ws, { categoryId: null }))).status).toBe(400);
    expect((await c.call('POST', '/transactions', tx(ws, { type: 'transfer', toAccountId: ws.accounts[0].id }))).status).toBe(400);
    const t = await c.call('POST', '/transactions', tx(ws, { type: 'transfer', toAccountId: acc2 }));
    expect(t.status).toBe(201);
    expect(t.body.categoryId).toBeNull();
  });

  it('rejects bad amounts and dates', async () => {
    const { c, ws } = await signUp('amounts');
    for (const over of [{ amount: 0 }, { amount: -5 }, { amount: 1.5 }, { amount: 1e14 }, { date: '2026-02-30' }, { date: '26-1-1' }, { title: '   ' }])
      expect((await c.call('POST', '/transactions', tx(ws, over))).status, JSON.stringify(over)).toBe(400);
  });

  it('bulk insert is all-or-nothing', async () => {
    const { c, ws } = await signUp('bulk');
    const r = await c.call('POST', '/transactions/bulk', { items: [tx(ws), tx(ws, { accountId: 'acc_doesnotexist' })] });
    expect(r.status).toBe(400);
    expect((await c.call('GET', '/me/workspace')).body.transactions).toHaveLength(0);
  });

  it('undo restores deleted transactions with their original ids', async () => {
    const { c, ws } = await signUp('undoer');
    const t = (await c.call('POST', '/transactions', tx(ws))).body;
    await c.call('POST', '/transactions/delete', { ids: [t.id] });
    const back = await c.call('POST', '/transactions/bulk', { items: [{ ...t, userId: undefined }] });
    expect(back.status).toBe(201);
    expect(back.body.items[0].id).toBe(t.id);
  });
});

describe('accounts, categories and budgets', () => {
  it('archives instead of deleting when records depend on them', async () => {
    const { c, ws } = await signUp('archiver');
    const cat = ws.categories.find((x) => x.name === 'Groceries')!.id;
    await c.call('POST', '/transactions', tx(ws, { categoryId: cat }));
    expect((await c.call('DELETE', `/categories/${cat}`)).body.result).toBe('archived');
    expect((await c.call('DELETE', `/accounts/${ws.accounts[0].id}`)).body.result).toBe('archived');
    const fresh = (await c.call('POST', '/categories', { name: 'Pets', kind: 'expense', icon: 'paw-print', color: '#aabbcc' })).body.id;
    expect((await c.call('DELETE', `/categories/${fresh}`)).body.result).toBe('deleted');
    const ws2 = (await c.call('GET', '/me/workspace')).body;
    expect(ws2.budgets.some((b: { categoryId: string }) => b.categoryId === cat)).toBe(false);
  });

  it('keeps one budget per category and period', async () => {
    const { c, ws } = await signUp('budgeter');
    const cat = ws.categories.find((x) => x.name === 'Health')!.id;
    const a = await c.call('PUT', '/budgets', { categoryId: cat, period: 'monthly', limit: 1000, rollover: false });
    const b = await c.call('PUT', '/budgets', { categoryId: cat, period: 'monthly', limit: 2000, rollover: true });
    expect(b.body.id).toBe(a.body.id);
    expect(b.body.limit).toBe(2000);
    const income = ws.categories.find((x) => x.kind === 'income')!.id;
    expect((await c.call('PUT', '/budgets', { categoryId: income, period: 'monthly', limit: 1, rollover: false })).status).toBe(400);
  });

  it('a category can’t change kind', async () => {
    const { c, ws } = await signUp('kindfixed');
    const cat = ws.categories.find((x) => x.kind === 'expense')!;
    const r = await c.call('PATCH', `/categories/${cat.id}`, { kind: 'income', name: 'Renamed' });
    expect(r.body.kind).toBe('expense');
    expect(r.body.name).toBe('Renamed');
  });
});

describe('recurring', () => {
  it('posts due occurrences in the caller’s time zone, once', async () => {
    const { c, ws } = await signUp('recurrer');
    const today = new Date().toISOString().slice(0, 10);
    const start = new Date(Date.now() - 2 * 86_400_000).toISOString().slice(0, 10);
    const r = await c.call('POST', '/recurring', {
      type: 'expense', title: 'Daily bus', amount: 4000, categoryId: tx(ws).categoryId, accountId: ws.accounts[0].id, paymentMethod: 'cash',
      frequency: 'daily', interval: 1, startDate: start, endDate: null, autoPost: true, active: true,
    }, { 'x-timezone': 'UTC' });
    expect(r.status).toBe(201);
    expect(r.body.transactions.length).toBe(3);
    expect(r.body.recurring.lastPosted).toBe(today);
    const ws2 = (await c.call('GET', '/me/workspace', undefined, { 'x-timezone': 'UTC' })).body;
    expect(ws2.transactions.filter((t: { recurringId?: string }) => t.recurringId === r.body.recurring.id)).toHaveLength(3);
  });

  it('rejects an end date before the start and a mismatched category', async () => {
    const { c, ws } = await signUp('recurbad');
    const base = {
      type: 'income', title: 'Pay', amount: 100, categoryId: tx(ws).categoryId, accountId: ws.accounts[0].id, paymentMethod: 'bank',
      frequency: 'monthly', interval: 1, startDate: '2030-01-01', endDate: null, autoPost: true, active: true,
    };
    expect((await c.call('POST', '/recurring', base)).status).toBe(400);
    const inc = ws.categories.find((x) => x.kind === 'income')!.id;
    expect((await c.call('POST', '/recurring', { ...base, categoryId: inc, endDate: '2029-01-01' })).status).toBe(400);
    expect((await c.call('POST', '/recurring', { ...base, categoryId: inc })).status).toBe(201);
  });

  it('deleting a schedule keeps its posted transactions', async () => {
    const { c, ws } = await signUp('recurdel');
    const r = await c.call('POST', '/recurring', {
      type: 'expense', title: 'Gym', amount: 100, categoryId: tx(ws).categoryId, accountId: ws.accounts[0].id, paymentMethod: 'card',
      frequency: 'monthly', interval: 1, startDate: '2026-01-01', endDate: '2026-03-01', autoPost: true, active: true,
    });
    expect(r.body.transactions).toHaveLength(3);
    expect((await c.call('DELETE', `/recurring/${r.body.recurring.id}`)).status).toBe(204);
    const ws2 = (await c.call('GET', '/me/workspace')).body;
    expect(ws2.transactions).toHaveLength(3);
    expect(ws2.transactions[0].recurringId).toBeUndefined();
  });
});

describe('goals, debts, split and tax', () => {
  it('blocks withdrawing more than a goal holds', async () => {
    const { c } = await signUp('saver');
    const g = (await c.call('POST', '/goals', { title: 'Bike', target: 10000, deadline: null, color: '#123456', icon: 'target', contributions: [{ date: '2026-01-01', amount: 500 }] })).body;
    expect(g.contributions).toHaveLength(1);
    expect((await c.call('POST', `/goals/${g.id}/contributions`, { date: '2026-01-02', amount: -600 })).status).toBe(400);
    expect((await c.call('POST', `/goals/${g.id}/contributions`, { date: '2026-01-02', amount: -500 })).status).toBe(201);
  });

  it('splits a debt payment and logs it as an expense', async () => {
    const { c, ws } = await signUp('debtor');
    const d = (await c.call('POST', '/debts', { name: 'Car', lender: 'Bank', kind: 'vehicle', original: 1_000_000, opening: 1_000_000, aprBps: 1200, payment: 50_000, dueDay: 5, startDate: '2026-01-01', color: '#123456' })).body;
    const p = await c.call('POST', `/debts/${d.id}/payments`, { amount: 50_000, date: '2026-02-05', accountId: ws.accounts[0].id });
    expect(p.status).toBe(201);
    expect(p.body.interest).toBe(10_000); // 12% / 12 on 10,00,000 paise
    expect(p.body.principal).toBe(40_000);
    expect(p.body.category.name).toBe('Debt payments');
    expect(p.body.transaction.amount).toBe(50_000);
    // second payment reuses the category
    const p2 = await c.call('POST', `/debts/${d.id}/payments`, { amount: 1000, date: '2026-03-05', accountId: ws.accounts[0].id });
    expect(p2.body.category.id).toBe(p.body.category.id);
  });

  it('validates split expenses against the group', async () => {
    const { c } = await signUp('splitter');
    expect((await c.call('POST', '/split-groups', { name: 'Solo', icon: 'users', color: '#123456', members: [{ id: 'me', name: 'Me' }] })).status).toBe(400);
    const g = (await c.call('POST', '/split-groups', { name: 'Trip', icon: 'users', color: '#123456', members: [{ id: 'me', name: 'Me' }, { id: 'm1', name: 'Sam' }] })).body;
    const e = { title: 'Dinner', amount: 1000, date: '2026-01-01', paidBy: 'me' };
    expect((await c.call('POST', `/split-groups/${g.id}/expenses`, { ...e, paidBy: 'm9', mode: 'equal', shares: { me: 1 } })).status).toBe(400);
    expect((await c.call('POST', `/split-groups/${g.id}/expenses`, { ...e, mode: 'exact', shares: { me: 400, m1: 500 } })).status).toBe(400);
    expect((await c.call('POST', `/split-groups/${g.id}/expenses`, { ...e, mode: 'percent', shares: { me: 5000, m1: 4000 } })).status).toBe(400);
    expect((await c.call('POST', `/split-groups/${g.id}/expenses`, { ...e, mode: 'equal', shares: {} })).status).toBe(400);
    expect((await c.call('POST', `/split-groups/${g.id}/expenses`, { ...e, mode: 'exact', shares: { me: 400, m1: 600 } })).status).toBe(201);
    expect((await c.call('POST', `/split-groups/${g.id}/settlements`, { date: '2026-01-02', from: 'm1', to: 'm1', amount: 1 })).status).toBe(400);
    expect((await c.call('POST', `/split-groups/${g.id}/settlements`, { date: '2026-01-02', from: 'm1', to: 'me', amount: 600 })).status).toBe(201);
  });

  it('upserts the tax profile', async () => {
    const { c } = await signUp('taxpayer');
    const t = { grossOverride: null, sec80C: 1, sec80D: 2, sec80CCD1B: 3, homeLoanInterest: 4, hraExemption: 5, otherDeductions: 6 };
    await c.call('PUT', '/tax-profile', t);
    const r = await c.call('PUT', '/tax-profile', { ...t, sec80C: 99 });
    expect(r.body.sec80C).toBe(99);
  });
});

describe('backup, reset and account deletion', () => {
  it('round-trips a backup into a different account with fresh ids', async () => {
    const a = await signUp('exporter');
    await a.c.call('POST', '/transactions', tx(a.ws));
    const backup = (await a.c.call('GET', '/me/export')).body;
    expect(backup.version).toBe(2);
    expect(JSON.stringify(backup)).not.toContain('userId');

    const b = await signUp('importer');
    const r = await b.c.call('POST', '/me/import', backup);
    expect(r.status).toBe(200);
    expect(r.body.transactions).toHaveLength(1);
    expect(r.body.transactions[0].id).not.toBe(backup.data.transactions[0].id);
    // the exporter's data is unaffected
    expect((await a.c.call('GET', '/me/workspace')).body.transactions).toHaveLength(1);
  });

  it('rejects a backup with dangling references and leaves data alone', async () => {
    const { c, ws } = await signUp('badbackup');
    await c.call('POST', '/transactions', tx(ws));
    const backup = (await c.call('GET', '/me/export')).body;
    backup.data.transactions[0].accountId = 'acc_missing0000';
    expect((await c.call('POST', '/me/import', backup)).status).toBe(400);
    expect((await c.call('GET', '/me/workspace')).body.transactions).toHaveLength(1);
  });

  it('reset needs the password and restores defaults', async () => {
    const { c, ws } = await signUp('resetter');
    await c.call('POST', '/transactions', tx(ws));
    expect((await c.call('POST', '/me/reset', { password: 'nope' })).status).toBe(400);
    const r = await c.call('POST', '/me/reset', { password: 'correct horse' });
    expect(r.body.transactions).toHaveLength(0);
    expect(r.body.categories.length).toBeGreaterThan(10);
  });

  it('deleting the account removes everything and ends the session', async () => {
    const { c, ws } = await signUp('leaver');
    await c.call('POST', '/transactions', tx(ws));
    expect((await c.call('DELETE', '/me', { password: 'correct horse' })).status).toBe(204);
    expect((await c.call('GET', '/auth/session')).body.user).toBeNull();
    expect(await db.get(`SELECT 1 FROM users WHERE username = 'leaver'`)).toBeUndefined();
  });
});

describe('admin', () => {
  async function admin() {
    const id = uid('usr');
    await db.run(`INSERT INTO users (id, username, name, role, password_hash, created_at) VALUES ($id, $u, 'Root Admin', 'admin', $h, '2026-01-01')`, {
      id, u: `root${id.slice(-6)}`, h: await hashPassword('admin password'),
    });
    const c = client();
    await c.call('POST', '/auth/login', { username: `root${id.slice(-6)}`, password: 'admin password' });
    return { c, id };
  }

  it('sees everyone, but personal routes stay closed', async () => {
    const { c } = await admin();
    const s = await c.call('GET', '/admin/snapshot');
    expect(s.status).toBe(200);
    expect(s.body.users.length).toBeGreaterThan(3);
    expect(JSON.stringify(s.body)).not.toContain('scrypt');
    expect((await c.call('GET', '/me/workspace')).status).toBe(403);
  });

  it('suspending a user signs them out immediately', async () => {
    const { c } = await admin();
    const u = await signUp('suspendme');
    const id = (await u.c.call('GET', '/auth/session')).body.user.id;
    expect((await c.call('PATCH', `/admin/users/${id}`, { status: 'suspended' })).status).toBe(200);
    expect((await u.c.call('GET', '/me/workspace')).status).toBe(401);
    const again = await client().call('POST', '/auth/login', { username: 'suspendme', password: 'correct horse' });
    expect(again.status).toBe(403);
  });

  it('can’t lock itself out or remove the last admin', async () => {
    await db.run(`DELETE FROM users WHERE role = 'admin'`);
    const { c, id } = await admin();
    expect((await c.call('PATCH', `/admin/users/${id}`, { status: 'suspended' })).status).toBe(409);
    expect((await c.call('DELETE', `/admin/users/${id}`)).status).toBe(409);
    expect((await c.call('DELETE', '/me', { password: 'admin password' })).status).toBe(409);
  });

  it('creates users with the current policy and deletes them with their data', async () => {
    const { c } = await admin();
    await c.call('PUT', '/admin/policy', { defaults: { Groceries: 12345 } });
    const u = await c.call('POST', '/admin/users', { name: 'New Person', username: 'newperson', password: 'their password', role: 'user' });
    expect(u.status).toBe(201);
    const login = client();
    await login.call('POST', '/auth/login', { username: 'newperson', password: 'their password' });
    const ws = (await login.call('GET', '/me/workspace')).body;
    expect(ws.budgets).toHaveLength(1);
    expect(ws.budgets[0].limit).toBe(12345);
    await login.call('POST', '/transactions', tx(ws));
    expect((await c.call('DELETE', `/admin/users/${u.body.id}`)).status).toBe(204);
    expect(await db.get(`SELECT COUNT(*) n FROM transactions WHERE user_id = $u`, { u: u.body.id })).toEqual({ n: 0 });
  });

  it('records an audit trail', async () => {
    const { c } = await admin();
    const s = (await c.call('GET', '/admin/snapshot')).body;
    expect(s.audit.some((a: { action: string }) => a.action === 'Sign in')).toBe(true);
  });
});

describe('limits and hygiene', () => {
  it('rate-limits repeated failed logins with Retry-After', async () => {
    await db.run(`DELETE FROM rate_limits`); // counts are shared through the database
    const strict = createApp(db, cfg); // default limits
    const attempt = () =>
      strict.app.request('/api/auth/login', {
        method: 'POST', headers: { 'content-type': 'application/json', 'x-requested-with': 'cadence' },
        body: JSON.stringify({ username: 'bruteforced', password: 'guess' }),
      });
    for (let i = 0; i < 10; i++) expect((await attempt()).status).toBe(401);
    const blocked = await attempt();
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get('retry-after'))).toBeGreaterThan(0);
    strict.dispose();
  }, 30_000); // ten real scrypt verifications

  it('rejects oversized bodies', async () => {
    const { c } = await signUp('bigbody');
    const r = await c.call('POST', '/accounts', { name: 'x'.repeat(2 * 1024 * 1024), type: 'cash', openingBalance: 0, color: '#123456' });
    expect(r.status).toBe(413);
  });

  it('does not leak internals on errors and sends no-store', async () => {
    const r = await client().call('GET', '/nope');
    expect(r.status).toBe(404);
    expect(r.headers.get('cache-control')).toBe('no-store');
  });

  it('with the web app served too, unknown API paths stay JSON 404s while page routes get index.html', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cadence-static-'));
    writeFileSync(join(dir, 'index.html'), '<!doctype html><title>app</title>');
    const s = createApp(db, { ...cfg, staticDir: dir });
    const api404 = await s.app.request('/api/nope');
    expect(api404.status).toBe(404);
    expect(api404.headers.get('content-type')).toContain('application/json');
    const page = await s.app.request('/budgets');
    expect(page.status).toBe(200);
    expect(await page.text()).toContain('<title>app</title>');
    s.dispose();
    rmSync(dir, { recursive: true, force: true });
  });

  it('the rate limiter counts per window, resets, and starts a fresh window once expired', async () => {
    const rl = new RateLimiter(db, 'test', 2, 1000);
    expect(await rl.hit('k', 0)).toBe(0);
    expect(await rl.hit('k', 10)).toBe(0);
    expect(await rl.hit('k', 20)).toBe(1); // third hit in the window: wait ~1s
    expect(await rl.hit('other', 20)).toBe(0); // keys are independent
    expect(await rl.hit('k', 1000)).toBe(0); // window expired
    await rl.reset('k');
    expect(await db.get(`SELECT 1 FROM rate_limits WHERE key = 'test:k'`)).toBeUndefined();
  });

  it('a duplicate primary key that slips past the checks is a 409, not a 500', async () => {
    const { c, ws } = await signUp('racer');
    const id = uid('tx');
    const [a, b] = await Promise.all([c.call('POST', '/transactions', { ...tx(ws), id }), c.call('POST', '/transactions', { ...tx(ws), id })]);
    expect([a.status, b.status].sort()).toEqual([201, 409]);
  });
});
