/** The signed-in person's workspace: bootstrap, profile, export/import, reset and account deletion. */
import { Hono } from 'hono';
import { backupSchema, confirmPasswordBody, profileBody, type Backup } from '@/schemas/api';
import { uid } from '@/utils/id';
import { audit, endSession, requireAuth, requireRole } from '../auth';
import type { Db } from '../db';
import { seedWorkspace } from '../defaults';
import { badRequest, body, flag, HttpError, todayFor, type Env } from '../http';
import { loadWorkspace, toUser } from '../repo';
import { verifyPassword } from '../security';
import { insertTx, processRecurring } from '../services';

/** Removes every record a personal user owns, children before parents. */
async function clearUserData(db: Db, userId: string) {
  const u = { u: userId };
  await db.run(`DELETE FROM transactions WHERE user_id = $u`, u);
  await db.run(`DELETE FROM budgets WHERE user_id = $u`, u);
  await db.run(`DELETE FROM recurring WHERE user_id = $u`, u);
  await db.run(`DELETE FROM goals WHERE user_id = $u`, u);
  await db.run(`DELETE FROM debts WHERE user_id = $u`, u);
  await db.run(`DELETE FROM split_groups WHERE user_id = $u`, u);
  await db.run(`DELETE FROM tax_profiles WHERE user_id = $u`, u);
  await db.run(`DELETE FROM categories WHERE user_id = $u`, u);
  await db.run(`DELETE FROM accounts WHERE user_id = $u`, u);
}

/**
 * Replaces the user's data with a backup. Every id is re-issued, so a backup can be restored into any
 * account (or twice) without colliding with existing rows — including other people's.
 */
async function importBackup(db: Db, userId: string, b: Backup['data']) {
  const ids = new Map<string, string>();
  const remap = (old: string, prefix: string) => {
    const n = uid(prefix);
    ids.set(old, n);
    return n;
  };
  const ref = (old: string, what: string) => {
    const n = ids.get(old);
    if (!n) throw badRequest(`Backup references a missing ${what} (${old}).`);
    return n;
  };
  await clearUserData(db, userId);
  for (const a of b.accounts)
    await db.run(`INSERT INTO accounts (id, user_id, name, type, opening_balance, color, archived) VALUES ($id,$u,$n,$t,$o,$c,$ar)`, {
      id: remap(a.id, 'acc'), u: userId, n: a.name, t: a.type, o: a.openingBalance, c: a.color, ar: flag(a.archived),
    });
  for (const c of b.categories)
    await db.run(`INSERT INTO categories (id, user_id, name, kind, icon, color, archived) VALUES ($id,$u,$n,$k,$i,$c,$ar)`, {
      id: remap(c.id, 'cat'), u: userId, n: c.name, k: c.kind, i: c.icon, c: c.color, ar: flag(c.archived),
    });
  for (const r of b.recurring)
    await db.run(
      `INSERT INTO recurring (id, user_id, type, title, amount, category_id, account_id, payment_method, frequency, interval_n, start_date, end_date, last_posted, auto_post, active)
       VALUES ($id,$u,$type,$title,$amount,$cat,$acc,$pm,$f,$i,$s,$e,$lp,$ap,$act)`,
      {
        id: remap(r.id, 'rec'), u: userId, type: r.type, title: r.title, amount: r.amount, cat: ref(r.categoryId, 'category'),
        acc: ref(r.accountId, 'account'), pm: r.paymentMethod, f: r.frequency, i: r.interval, s: r.startDate, e: r.endDate,
        lp: r.lastPosted, ap: flag(r.autoPost), act: flag(r.active),
      },
    );
  for (const t of b.transactions)
    await insertTx(db, userId, {
      ...t, id: undefined, accountId: ref(t.accountId, 'account'), toAccountId: t.toAccountId ? ref(t.toAccountId, 'account') : undefined,
      categoryId: t.categoryId ? ref(t.categoryId, 'category') : null, recurringId: t.recurringId ? ids.get(t.recurringId) : undefined,
    });
  const seenBudget = new Set<string>();
  for (const x of b.budgets) {
    const cat = ref(x.categoryId, 'category');
    if (seenBudget.has(`${cat}:${x.period}`)) continue; // one budget per category and period
    seenBudget.add(`${cat}:${x.period}`);
    await db.run(`INSERT INTO budgets (id, user_id, category_id, period, limit_amount, rollover) VALUES ($id,$u,$c,$p,$l,$r)`, {
      id: uid('bud'), u: userId, c: cat, p: x.period, l: x.limit, r: flag(x.rollover),
    });
  }
  for (const g of b.goals) {
    const gid = uid('goal');
    await db.run(`INSERT INTO goals (id, user_id, title, target, deadline, color, icon, created_at) VALUES ($id,$u,$t,$tg,$d,$c,$i,$ca)`, {
      id: gid, u: userId, t: g.title, tg: g.target, d: g.deadline, c: g.color, i: g.icon, ca: g.createdAt,
    });
    for (const k of g.contributions)
      await db.run(`INSERT INTO goal_contributions (id, goal_id, date, amount, note) VALUES ($id,$g,$d,$a,$n)`, {
        id: uid('ctb'), g: gid, d: k.date, a: k.amount, n: k.note ?? null,
      });
  }
  for (const d of b.debts) {
    const did = uid('debt');
    await db.run(
      `INSERT INTO debts (id, user_id, name, lender, kind, original, opening, apr_bps, payment, due_day, start_date, color)
       VALUES ($id,$u,$n,$l,$k,$o,$op,$apr,$p,$dd,$s,$c)`,
      { id: did, u: userId, n: d.name, l: d.lender, k: d.kind, o: d.original, op: d.opening, apr: d.aprBps, p: d.payment, dd: d.dueDay, s: d.startDate, c: d.color },
    );
    for (const p of d.payments)
      await db.run(`INSERT INTO debt_payments (id, debt_id, date, amount, interest, principal) VALUES ($id,$d,$dt,$a,$i,$p)`, {
        id: uid('dp'), d: did, dt: p.date, a: p.amount, i: p.interest, p: p.principal,
      });
  }
  for (const g of b.splitGroups) {
    const gid = uid('grp');
    await db.run(`INSERT INTO split_groups (id, user_id, name, icon, color, members, created_at) VALUES ($id,$u,$n,$i,$c,$m,$ca)`, {
      id: gid, u: userId, n: g.name, i: g.icon, c: g.color, m: JSON.stringify(g.members), ca: g.createdAt,
    });
    // stored oldest first so that reading newest-first restores the original order
    for (const e of [...g.expenses].reverse())
      await db.run(`INSERT INTO split_expenses (id, group_id, title, amount, date, paid_by, mode, shares) VALUES ($id,$g,$t,$a,$d,$p,$m,$s)`, {
        id: uid('se'), g: gid, t: e.title, a: e.amount, d: e.date, p: e.paidBy, m: e.mode, s: JSON.stringify(e.shares),
      });
    for (const s of [...g.settlements].reverse())
      await db.run(`INSERT INTO split_settlements (id, group_id, date, from_member, to_member, amount) VALUES ($id,$g,$d,$f,$t,$a)`, {
        id: uid('st'), g: gid, d: s.date, f: s.from, t: s.to, a: s.amount,
      });
  }
  if (b.taxProfile) {
    const t = b.taxProfile;
    await db.run(
      `INSERT INTO tax_profiles (user_id, gross_override, sec80c, sec80d, sec80ccd1b, home_loan_interest, hra_exemption, other_deductions)
       VALUES ($u,$g,$a,$b,$c,$d,$e,$f)`,
      { u: userId, g: t.grossOverride, a: t.sec80C, b: t.sec80D, c: t.sec80CCD1B, d: t.homeLoanInterest, e: t.hraExemption, f: t.otherDeductions },
    );
  }
}

export function meRoutes(db: Db) {
  const r = new Hono<Env>();
  r.use('*', requireAuth);

  /** Everything the app needs on start. Catches up due recurring items first (in the user's time zone). */
  r.get('/workspace', requireRole('user'), async (c) => {
    await processRecurring(db, c.get('user').id, todayFor(c));
    return c.json(await loadWorkspace(db, c.get('user')));
  });

  r.patch('/', async (c) => {
    const user = c.get('user');
    const v = await body(c, profileBody);
    if (v.name !== undefined) await db.run(`UPDATE users SET name = $n WHERE id = $id`, { n: v.name, id: user.id });
    if (v.currency !== undefined) await db.run(`UPDATE users SET currency = $c WHERE id = $id`, { c: v.currency, id: user.id });
    if (v.name !== undefined && v.name !== user.name) await audit(db, user, 'Profile updated', `Display name changed to “${v.name}”.`);
    return c.json({ user: toUser((await db.get(`SELECT * FROM users WHERE id = $id`, { id: user.id }))!) });
  });

  r.get('/export', requireRole('user'), async (c) => {
    const ws = await loadWorkspace(db, c.get('user'));
    const strip = <T extends { userId?: string }>(x: T) => {
      const { userId: _, ...rest } = x;
      return rest;
    };
    const backup = {
      app: 'cadence', version: 2, exportedAt: new Date().toISOString(), baseCurrency: ws.user.currency,
      data: {
        accounts: ws.accounts.map(strip), categories: ws.categories.map(strip), transactions: ws.transactions.map(strip),
        budgets: ws.budgets.map(strip), goals: ws.goals.map(strip), recurring: ws.recurring.map(strip), debts: ws.debts.map(strip),
        splitGroups: ws.splitGroups.map(strip), taxProfile: ws.taxProfile ? strip(ws.taxProfile) : null,
      },
    };
    return c.json(backup);
  });

  r.post('/import', requireRole('user'), async (c) => {
    const user = c.get('user');
    const b = await body(c, backupSchema);
    await db.tx(async () => {
      await importBackup(db, user.id, b.data);
      await db.run(`UPDATE users SET currency = $c WHERE id = $id`, { c: b.baseCurrency, id: user.id });
    });
    await audit(db, user, 'Backup restored', `Restored a backup exported ${b.exportedAt} (${b.data.transactions.length} transactions).`);
    return c.json(await loadWorkspace(db, toUser((await db.get(`SELECT * FROM users WHERE id = $id`, { id: user.id }))!)));
  });

  /** Erases the user's records and starts them over with the default categories and account. */
  r.post('/reset', requireRole('user'), async (c) => {
    const user = c.get('user');
    const v = await body(c, confirmPasswordBody);
    const row = (await db.get<{ password_hash: string }>(`SELECT password_hash FROM users WHERE id = $id`, { id: user.id }))!;
    if (!(await verifyPassword(v.password, row.password_hash))) throw new HttpError(400, 'validation', 'password: Password is wrong.');
    await db.tx(async () => {
      await clearUserData(db, user.id);
      await seedWorkspace(db, user.id);
    });
    await audit(db, user, 'Data erased', `${user.username} erased their data and started fresh.`);
    return c.json(await loadWorkspace(db, user));
  });

  /** Deletes the account itself. The last active admin can't delete themselves. */
  r.delete('/', async (c) => {
    const user = c.get('user');
    const v = await body(c, confirmPasswordBody);
    const row = (await db.get<{ password_hash: string }>(`SELECT password_hash FROM users WHERE id = $id`, { id: user.id }))!;
    if (!(await verifyPassword(v.password, row.password_hash))) throw new HttpError(400, 'validation', 'password: Password is wrong.');
    if (user.role === 'admin') {
      const { n } = (await db.get<{ n: number }>(`SELECT COUNT(*) n FROM users WHERE role = 'admin' AND status = 'active' AND id <> $id`, { id: user.id }))!;
      if (!n) throw new HttpError(409, 'conflict', 'You are the only active admin. Make someone else an admin first.');
    }
    await db.tx(async () => {
      await clearUserData(db, user.id);
      await db.run(`DELETE FROM users WHERE id = $id`, { id: user.id }); // sessions cascade
    });
    await endSession(c, db, c.get('tokenHash'));
    await audit(db, null, 'Account deleted', `${user.username} deleted their own account.`);
    return c.body(null, 204);
  });

  return r;
}
