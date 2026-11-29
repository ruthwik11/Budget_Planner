/** Goals, recurring schedules, debts, split groups and the tax profile. */
import { Hono } from 'hono';
import {
  contributionBody, debtBody, debtPatch, debtPaymentBody, goalBody, goalPatch, postRecurringBody, recurringBody, recurringPatch,
  settlementBody, splitExpenseBody, splitGroupBody, taxProfileBody,
} from '@/schemas/api';
import type { Recurring } from '@/types';
import { splitPayment } from '@/lib/debts';
import { validateSplit } from '@/lib/split';
import { CATEGORY_PALETTE } from '@/constants/palette';
import { requireRole } from '../auth';
import type { Db } from '../db';
import { badRequest, body, claimId, conflict, flag, notFound, todayFor, type Env } from '../http';
import { debtsFor, findOwned, goalsFor, groupsFor, toCategory, toRecurring, toTax } from '../repo';
import { insertTx, nextDue, processRecurring } from '../services';

export function planningRoutes(db: Db) {
  const r = new Hono<Env>();
  for (const p of ['/goals', '/recurring', '/debts', '/split-groups', '/tax-profile']) r.use(p, requireRole('user')).use(`${p}/*`, requireRole('user'));
  const me = (c: { get: (k: 'user') => { id: string } }) => c.get('user').id;

  // ───────── goals ─────────
  const goalOr404 = async (u: string, id: string) => {
    const g = (await goalsFor(db, u, id))[0];
    if (!g) throw notFound('Goal');
    return g;
  };

  r.post('/goals', async (c) => {
    const v = await body(c, goalBody);
    const u = me(c);
    const id = await db.tx(async () => {
      const id = await claimId(db, 'goals', 'goal', v.id);
      await db.run(`INSERT INTO goals (id, user_id, title, target, deadline, color, icon, created_at) VALUES ($id,$u,$t,$tg,$d,$c,$i,$ca)`, {
        id, u, t: v.title, tg: v.target, d: v.deadline, c: v.color, i: v.icon, ca: todayFor(c),
      });
      for (const k of v.contributions)
        await db.run(`INSERT INTO goal_contributions (id, goal_id, date, amount, note) VALUES ($id,$g,$d,$a,$n)`, {
          id: await claimId(db, 'goal_contributions', 'ctb', k.id), g: id, d: k.date, a: k.amount, n: k.note ?? null,
        });
      return id;
    });
    return c.json(await goalOr404(u, id), 201);
  });

  r.patch('/goals/:id', async (c) => {
    const v = await body(c, goalPatch);
    const u = me(c);
    const g = { ...(await goalOr404(u, c.req.param('id'))), ...v };
    await db.run(`UPDATE goals SET title=$t, target=$tg, deadline=$d, color=$c, icon=$i WHERE id=$id`, {
      id: g.id, t: g.title, tg: g.target, d: g.deadline, c: g.color, i: g.icon,
    });
    return c.json(await goalOr404(u, g.id));
  });

  r.delete('/goals/:id', async (c) => {
    if (!(await db.run(`DELETE FROM goals WHERE id = $id AND user_id = $u`, { id: c.req.param('id'), u: me(c) })).changes) throw notFound('Goal');
    return c.body(null, 204);
  });

  /** Withdrawals can't take a goal below zero. */
  r.post('/goals/:id/contributions', async (c) => {
    const v = await body(c, contributionBody);
    const u = me(c);
    const g = await goalOr404(u, c.req.param('id'));
    const saved = g.contributions.reduce((s, x) => s + x.amount, 0);
    if (saved + v.amount < 0) throw badRequest('amount: You can’t withdraw more than is saved.');
    await db.run(`INSERT INTO goal_contributions (id, goal_id, date, amount, note) VALUES ($id,$g,$d,$a,$n)`, {
      id: await claimId(db, 'goal_contributions', 'ctb', v.id), g: g.id, d: v.date, a: v.amount, n: v.note ?? null,
    });
    return c.json(await goalOr404(u, g.id), 201);
  });

  r.delete('/goals/:id/contributions/:cid', async (c) => {
    const u = me(c);
    const g = await goalOr404(u, c.req.param('id'));
    if (!(await db.run(`DELETE FROM goal_contributions WHERE id = $id AND goal_id = $g`, { id: c.req.param('cid'), g: g.id })).changes) throw notFound('Contribution');
    return c.json(await goalOr404(u, g.id));
  });

  // ───────── recurring ─────────
  const checkRecurringRefs = async (u: string, x: Pick<Recurring, 'type' | 'categoryId' | 'accountId'>) => {
    const cat = await findOwned.category(db, u, x.categoryId);
    if (!cat) throw badRequest('categoryId: Unknown category.');
    if (cat.kind !== x.type) throw badRequest(`categoryId: “${cat.name}” is an ${cat.kind} category.`);
    if (!await findOwned.account(db, u, x.accountId)) throw badRequest('accountId: Unknown account.');
  };
  const recurringOr404 = async (u: string, id: string) => {
    const row = await findOwned.recurring(db, u, id);
    if (!row) throw notFound('Schedule');
    return toRecurring(row);
  };

  /** Creating a schedule immediately posts whatever is already due; the response carries those transactions. */
  r.post('/recurring', async (c) => {
    const v = await body(c, recurringBody);
    const u = me(c);
    await checkRecurringRefs(u, v);
    const out = await db.tx(async () => {
      const id = await claimId(db, 'recurring', 'rec', v.id);
      await db.run(
        `INSERT INTO recurring (id, user_id, type, title, amount, category_id, account_id, payment_method, frequency, interval_n, start_date, end_date, auto_post, active)
         VALUES ($id,$u,$type,$title,$amount,$cat,$acc,$pm,$f,$i,$s,$e,$ap,$act)`,
        {
          id, u, type: v.type, title: v.title, amount: v.amount, cat: v.categoryId, acc: v.accountId, pm: v.paymentMethod, f: v.frequency,
          i: v.interval, s: v.startDate, e: v.endDate, ap: flag(v.autoPost), act: flag(v.active),
        },
      );
      const posted = await processRecurring(db, u, todayFor(c));
      return { recurring: await recurringOr404(u, id), transactions: posted.transactions };
    });
    return c.json(out, 201);
  });

  r.patch('/recurring/:id', async (c) => {
    const v = await body(c, recurringPatch);
    const u = me(c);
    const x = { ...(await recurringOr404(u, c.req.param('id'))), ...v };
    if (x.endDate && x.endDate < x.startDate) throw badRequest('endDate: End date is before the start date.');
    await checkRecurringRefs(u, x);
    await db.run(
      `UPDATE recurring SET type=$type, title=$title, amount=$amount, category_id=$cat, account_id=$acc, payment_method=$pm, frequency=$f,
         interval_n=$i, start_date=$s, end_date=$e, auto_post=$ap, active=$act WHERE id=$id`,
      {
        id: x.id, type: x.type, title: x.title, amount: x.amount, cat: x.categoryId, acc: x.accountId, pm: x.paymentMethod, f: x.frequency,
        i: x.interval, s: x.startDate, e: x.endDate, ap: flag(x.autoPost), act: flag(x.active),
      },
    );
    return c.json(await recurringOr404(u, x.id));
  });

  /** Posted transactions stay; they just lose the link to the schedule. */
  r.delete('/recurring/:id', async (c) => {
    if (!(await db.run(`DELETE FROM recurring WHERE id = $id AND user_id = $u`, { id: c.req.param('id'), u: me(c) })).changes) throw notFound('Schedule');
    return c.body(null, 204);
  });

  /** Posts the next occurrence now (dated today if it falls in the future). */
  r.post('/recurring/:id/post', async (c) => {
    const v = await body(c, postRecurringBody);
    const u = me(c);
    const out = await db.tx(async () => {
      const x = await recurringOr404(u, c.req.param('id'));
      if (x.endDate && nextDue(x) > x.endDate) throw conflict('This schedule has ended.');
      const date = nextDue(x);
      const today = todayFor(c);
      const transaction = await insertTx(db, u, {
        id: v.transactionId, type: x.type, title: x.title, amount: x.amount, date: date > today ? today : date, categoryId: x.categoryId,
        accountId: x.accountId, paymentMethod: x.paymentMethod, tags: ['recurring'], recurringId: x.id,
      });
      await db.run(`UPDATE recurring SET last_posted = $d WHERE id = $id`, { d: date, id: x.id });
      return { transaction, recurring: await recurringOr404(u, x.id) };
    });
    return c.json(out, 201);
  });

  r.post('/recurring/:id/skip', async (c) => {
    const u = me(c);
    const x = await recurringOr404(u, c.req.param('id'));
    await db.run(`UPDATE recurring SET last_posted = $d WHERE id = $id`, { d: nextDue(x), id: x.id });
    return c.json(await recurringOr404(u, x.id));
  });

  /** Catch-up, e.g. when the app comes back to the foreground on a new day. */
  r.post('/recurring/process', async (c) => c.json(await processRecurring(db, me(c), todayFor(c))));

  // ───────── debts ─────────
  const debtOr404 = async (u: string, id: string) => {
    const d = (await debtsFor(db, u, id))[0];
    if (!d) throw notFound('Debt');
    return d;
  };

  r.post('/debts', async (c) => {
    const v = await body(c, debtBody);
    const u = me(c);
    const id = await claimId(db, 'debts', 'debt', v.id);
    await db.run(
      `INSERT INTO debts (id, user_id, name, lender, kind, original, opening, apr_bps, payment, due_day, start_date, color)
       VALUES ($id,$u,$n,$l,$k,$o,$op,$apr,$p,$dd,$s,$c)`,
      { id, u, n: v.name, l: v.lender, k: v.kind, o: v.original, op: v.opening, apr: v.aprBps, p: v.payment, dd: v.dueDay, s: v.startDate, c: v.color },
    );
    return c.json(await debtOr404(u, id), 201);
  });

  r.patch('/debts/:id', async (c) => {
    const v = await body(c, debtPatch);
    const u = me(c);
    const d = { ...(await debtOr404(u, c.req.param('id'))), ...v };
    await db.run(
      `UPDATE debts SET name=$n, lender=$l, kind=$k, original=$o, opening=$op, apr_bps=$apr, payment=$p, due_day=$dd, start_date=$s, color=$c WHERE id=$id`,
      { id: d.id, n: d.name, l: d.lender, k: d.kind, o: d.original, op: d.opening, apr: d.aprBps, p: d.payment, dd: d.dueDay, s: d.startDate, c: d.color },
    );
    return c.json(await debtOr404(u, d.id));
  });

  r.delete('/debts/:id', async (c) => {
    if (!(await db.run(`DELETE FROM debts WHERE id = $id AND user_id = $u`, { id: c.req.param('id'), u: me(c) })).changes) throw notFound('Debt');
    return c.body(null, 204);
  });

  /**
   * Records a payment, split into interest and principal on the server's view of the balance. With an
   * account, it is also logged as an expense under "Debt payments" (created on first use).
   */
  r.post('/debts/:id/payments', async (c) => {
    const v = await body(c, debtPaymentBody);
    const u = me(c);
    const out = await db.tx(async () => {
      const d = await debtOr404(u, c.req.param('id'));
      if (v.accountId && !await findOwned.account(db, u, v.accountId)) throw badRequest('accountId: Unknown account.');
      const parts = splitPayment(d, v.amount);
      await db.run(`INSERT INTO debt_payments (id, debt_id, date, amount, interest, principal) VALUES ($id,$d,$dt,$a,$i,$p)`, {
        id: await claimId(db, 'debt_payments', 'dp', v.id), d: d.id, dt: v.date, a: v.amount, i: parts.interest, p: parts.principal,
      });
      let category = null;
      let transaction = null;
      if (v.accountId) {
        let cat = await db.get<Record<string, unknown>>(
          `SELECT * FROM categories WHERE user_id = $u AND kind = 'expense' AND name = 'Debt payments' ORDER BY archived, seq LIMIT 1`, { u },
        );
        if (!cat) {
          const cid = await claimId(db, 'categories', 'cat', v.categoryId);
          await db.run(`INSERT INTO categories (id, user_id, name, kind, icon, color) VALUES ($id,$u,'Debt payments','expense','landmark',$c)`, {
            id: cid, u, c: CATEGORY_PALETTE[3],
          });
          cat = (await findOwned.category(db, u, cid))!;
        }
        category = toCategory(cat);
        transaction = await insertTx(db, u, {
          id: v.transactionId, type: 'expense', title: `${d.name} payment`.slice(0, 120), amount: v.amount, date: v.date, categoryId: category.id,
          accountId: v.accountId, paymentMethod: 'bank', tags: ['debt'],
        });
      }
      return { debt: await debtOr404(u, d.id), ...parts, category, transaction };
    });
    return c.json(out, 201);
  });

  r.delete('/debts/:id/payments/:pid', async (c) => {
    const u = me(c);
    const d = await debtOr404(u, c.req.param('id'));
    if (!(await db.run(`DELETE FROM debt_payments WHERE id = $id AND debt_id = $d`, { id: c.req.param('pid'), d: d.id })).changes) throw notFound('Payment');
    return c.json(await debtOr404(u, d.id));
  });

  // ───────── split groups ─────────
  const groupOr404 = async (u: string, id: string) => {
    const g = (await groupsFor(db, u, id))[0];
    if (!g) throw notFound('Group');
    return g;
  };

  r.post('/split-groups', async (c) => {
    const v = await body(c, splitGroupBody);
    const u = me(c);
    const id = await claimId(db, 'split_groups', 'grp', v.id);
    await db.run(`INSERT INTO split_groups (id, user_id, name, icon, color, members, created_at) VALUES ($id,$u,$n,$i,$c,$m,$ca)`, {
      id, u, n: v.name, i: v.icon, c: v.color, m: JSON.stringify(v.members), ca: todayFor(c),
    });
    return c.json(await groupOr404(u, id), 201);
  });

  r.delete('/split-groups/:id', async (c) => {
    if (!(await db.run(`DELETE FROM split_groups WHERE id = $id AND user_id = $u`, { id: c.req.param('id'), u: me(c) })).changes) throw notFound('Group');
    return c.body(null, 204);
  });

  /** Payer and everyone in the split must be members; exact amounts and percentages must add up. */
  r.post('/split-groups/:id/expenses', async (c) => {
    const v = await body(c, splitExpenseBody);
    const u = me(c);
    const g = await groupOr404(u, c.req.param('id'));
    const members = new Set(g.members.map((m) => m.id));
    if (!members.has(v.paidBy)) throw badRequest('paidBy: Not a member of this group.');
    if (Object.keys(v.shares).some((k) => !members.has(k))) throw badRequest('shares: Includes someone outside the group.');
    const err = validateSplit(v);
    if (err) throw badRequest(`shares: ${err}.`);
    await db.run(`INSERT INTO split_expenses (id, group_id, title, amount, date, paid_by, mode, shares) VALUES ($id,$g,$t,$a,$d,$p,$m,$s)`, {
      id: await claimId(db, 'split_expenses', 'se', v.id), g: g.id, t: v.title, a: v.amount, d: v.date, p: v.paidBy, m: v.mode, s: JSON.stringify(v.shares),
    });
    return c.json(await groupOr404(u, g.id), 201);
  });

  r.delete('/split-groups/:id/expenses/:eid', async (c) => {
    const u = me(c);
    const g = await groupOr404(u, c.req.param('id'));
    if (!(await db.run(`DELETE FROM split_expenses WHERE id = $id AND group_id = $g`, { id: c.req.param('eid'), g: g.id })).changes) throw notFound('Expense');
    return c.json(await groupOr404(u, g.id));
  });

  r.post('/split-groups/:id/settlements', async (c) => {
    const v = await body(c, settlementBody);
    const u = me(c);
    const g = await groupOr404(u, c.req.param('id'));
    const members = new Set(g.members.map((m) => m.id));
    if (!members.has(v.from) || !members.has(v.to)) throw badRequest('Both people must be members of this group.');
    await db.run(`INSERT INTO split_settlements (id, group_id, date, from_member, to_member, amount) VALUES ($id,$g,$d,$f,$t,$a)`, {
      id: await claimId(db, 'split_settlements', 'st', v.id), g: g.id, d: v.date, f: v.from, t: v.to, a: v.amount,
    });
    return c.json(await groupOr404(u, g.id), 201);
  });

  // ───────── tax ─────────
  r.put('/tax-profile', async (c) => {
    const v = await body(c, taxProfileBody);
    const u = me(c);
    await db.run(
      `INSERT INTO tax_profiles (user_id, gross_override, sec80c, sec80d, sec80ccd1b, home_loan_interest, hra_exemption, other_deductions)
       VALUES ($u,$g,$a,$b,$c,$d,$e,$f)
       ON CONFLICT(user_id) DO UPDATE SET gross_override=excluded.gross_override, sec80c=excluded.sec80c, sec80d=excluded.sec80d,
         sec80ccd1b=excluded.sec80ccd1b, home_loan_interest=excluded.home_loan_interest, hra_exemption=excluded.hra_exemption,
         other_deductions=excluded.other_deductions`,
      { u, g: v.grossOverride, a: v.sec80C, b: v.sec80D, c: v.sec80CCD1B, d: v.homeLoanInterest, e: v.hraExemption, f: v.otherDeductions },
    );
    return c.json(toTax((await db.get(`SELECT * FROM tax_profiles WHERE user_id = $u`, { u }))!));
  });

  return r;
}

