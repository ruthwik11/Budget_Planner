/** Accounts, categories, transactions and budgets. All routes act only on the caller's own rows. */
import { Hono } from 'hono';
import {
  accountBody, accountPatch, budgetBody, categoryBody, categoryPatch, idsBody, transactionBody, transactionBulkBody, transactionPatch,
} from '@/schemas/api';
import { audit, requireRole } from '../auth';
import type { Transaction } from '@/types';
import type { Db } from '../db';
import { badRequest, body, claimId, flag, notFound, type Env } from '../http';
import { findOwned, toAccount, toBudget, toCategory } from '../repo';
import { insertTx, updateTx } from '../services';

export function ledgerRoutes(db: Db) {
  const r = new Hono<Env>();
  // guard only this router's paths, so unknown URLs still fall through to the 404 handler
  for (const p of ['/accounts', '/categories', '/transactions', '/budgets']) r.use(p, requireRole('user')).use(`${p}/*`, requireRole('user'));
  const me = (c: { get: (k: 'user') => { id: string } }) => c.get('user').id;

  // ───────── accounts ─────────
  r.post('/accounts', async (c) => {
    const v = await body(c, accountBody);
    const u = me(c);
    const id = await claimId(db, 'accounts', 'acc', v.id);
    await db.run(`INSERT INTO accounts (id, user_id, name, type, opening_balance, color, archived) VALUES ($id,$u,$n,$t,$o,$c,$a)`, {
      id, u, n: v.name, t: v.type, o: v.openingBalance, c: v.color, a: flag(v.archived),
    });
    return c.json(toAccount((await findOwned.account(db, u, id))!), 201);
  });

  r.patch('/accounts/:id', async (c) => {
    const v = await body(c, accountPatch);
    const u = me(c);
    const row = await findOwned.account(db, u, c.req.param('id'));
    if (!row) throw notFound('Account');
    const a = { ...toAccount(row), ...v };
    await db.run(`UPDATE accounts SET name=$n, type=$t, opening_balance=$o, color=$c, archived=$a WHERE id=$id`, {
      id: a.id, n: a.name, t: a.type, o: a.openingBalance, c: a.color, a: flag(a.archived),
    });
    return c.json(toAccount((await findOwned.account(db, u, a.id))!));
  });

  /** An account with history is archived instead, so past transactions and schedules stay intact. */
  r.delete('/accounts/:id', async (c) => {
    const u = me(c);
    const id = c.req.param('id');
    if (!await findOwned.account(db, u, id)) throw notFound('Account');
    const used = await db.get(
      `SELECT 1 FROM transactions WHERE account_id = $id OR to_account_id = $id UNION ALL SELECT 1 FROM recurring WHERE account_id = $id LIMIT 1`,
      { id },
    );
    if (used) {
      await db.run(`UPDATE accounts SET archived = true WHERE id = $id`, { id });
      return c.json({ result: 'archived' as const });
    }
    await db.run(`DELETE FROM accounts WHERE id = $id`, { id });
    return c.json({ result: 'deleted' as const });
  });

  // ───────── categories ─────────
  r.post('/categories', async (c) => {
    const v = await body(c, categoryBody);
    const u = me(c);
    const id = await claimId(db, 'categories', 'cat', v.id);
    await db.run(`INSERT INTO categories (id, user_id, name, kind, icon, color, archived) VALUES ($id,$u,$n,$k,$i,$c,$a)`, {
      id, u, n: v.name, k: v.kind, i: v.icon, c: v.color, a: flag(v.archived),
    });
    return c.json(toCategory((await findOwned.category(db, u, id))!), 201);
  });

  r.patch('/categories/:id', async (c) => {
    const v = await body(c, categoryPatch);
    const u = me(c);
    const row = await findOwned.category(db, u, c.req.param('id'));
    if (!row) throw notFound('Category');
    const x = { ...toCategory(row), ...v };
    await db.run(`UPDATE categories SET name=$n, icon=$i, color=$c, archived=$a WHERE id=$id`, { id: x.id, n: x.name, i: x.icon, c: x.color, a: flag(x.archived) });
    return c.json(toCategory((await findOwned.category(db, u, x.id))!));
  });

  /** A category in use is archived; either way its budgets go, since an archived category can't be budgeted. */
  r.delete('/categories/:id', async (c) => {
    const u = me(c);
    const id = c.req.param('id');
    if (!await findOwned.category(db, u, id)) throw notFound('Category');
    const result = await db.tx(async () => {
      await db.run(`DELETE FROM budgets WHERE category_id = $id`, { id });
      const used = await db.get(`SELECT 1 FROM transactions WHERE category_id = $id UNION ALL SELECT 1 FROM recurring WHERE category_id = $id LIMIT 1`, { id });
      if (used) {
        await db.run(`UPDATE categories SET archived = true WHERE id = $id`, { id });
        return 'archived' as const;
      }
      await db.run(`DELETE FROM categories WHERE id = $id`, { id });
      return 'deleted' as const;
    });
    return c.json({ result });
  });

  // ───────── transactions ─────────
  r.post('/transactions', async (c) => {
    const v = await body(c, transactionBody);
    return c.json(await db.tx(async () => await insertTx(db, me(c), v)), 201);
  });

  /** Many at once (CSV import, undoing a bulk delete). All-or-nothing. */
  r.post('/transactions/bulk', async (c) => {
    const { items } = await body(c, transactionBulkBody);
    const u = me(c);
    const created = await db.tx(async () => {
      const out: Transaction[] = [];
      for (const t of items) out.push(await insertTx(db, u, t)); // one at a time: a transaction is one connection
      return out;
    });
    if (items.length > 1) await audit(db, c.get('user'), 'Import', `Added ${created.length} transactions in bulk.`);
    return c.json({ items: created }, 201);
  });

  r.patch('/transactions/:id', async (c) => {
    const v = await body(c, transactionPatch);
    return c.json(await db.tx(async () => await updateTx(db, me(c), c.req.param('id'), v)));
  });

  /** Bulk delete. Ids that aren't the caller's are ignored rather than revealing whether they exist. */
  r.post('/transactions/delete', async (c) => {
    const { ids } = await body(c, idsBody);
    const u = me(c);
    const deleted = (await db.run(`DELETE FROM transactions WHERE user_id = $u AND id = ANY(string_to_array($ids, ','))`, { u, ids: ids.join(',') })).changes;
    return c.json({ deleted });
  });

  // ───────── budgets ─────────
  /** Create or update. There is at most one budget per category and period; a duplicate updates it. */
  r.put('/budgets', async (c) => {
    const v = await body(c, budgetBody);
    const u = me(c);
    const cat = await findOwned.category(db, u, v.categoryId);
    if (!cat) throw badRequest('categoryId: Unknown category.');
    if (cat.kind !== 'expense') throw badRequest('categoryId: Budgets are for expense categories.');
    const id = await db.tx(async () => {
      const target = v.id ? await findOwned.budget(db, u, v.id) : await db.get<{ id: string }>(
        `SELECT id FROM budgets WHERE user_id = $u AND category_id = $c AND period = $p`, { u, c: v.categoryId, p: v.period },
      );
      if (v.id && !target) throw notFound('Budget');
      if (target) {
        // editing into a slot another budget already holds would break uniqueness: merge into that one
        const clash = await db.get<{ id: string }>(
          `SELECT id FROM budgets WHERE user_id = $u AND category_id = $c AND period = $p AND id <> $id`,
          { u, c: v.categoryId, p: v.period, id: target.id as string },
        );
        if (clash) await db.run(`DELETE FROM budgets WHERE id = $id`, { id: clash.id });
        await db.run(`UPDATE budgets SET category_id=$c, period=$p, limit_amount=$l, rollover=$r WHERE id=$id`, {
          id: target.id as string, c: v.categoryId, p: v.period, l: v.limit, r: flag(v.rollover),
        });
        return target.id as string;
      }
      const nid = await claimId(db, 'budgets', 'bud', undefined);
      await db.run(`INSERT INTO budgets (id, user_id, category_id, period, limit_amount, rollover) VALUES ($id,$u,$c,$p,$l,$r)`, {
        id: nid, u, c: v.categoryId, p: v.period, l: v.limit, r: flag(v.rollover),
      });
      return nid;
    });
    return c.json(toBudget((await findOwned.budget(db, u, id))!));
  });

  r.delete('/budgets/:id', async (c) => {
    const { changes } = await db.run(`DELETE FROM budgets WHERE id = $id AND user_id = $u`, { id: c.req.param('id'), u: me(c) });
    if (!changes) throw notFound('Budget');
    return c.body(null, 204);
  });

  return r;
}
