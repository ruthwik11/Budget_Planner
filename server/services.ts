/** Domain writes shared by several routes: transactions with reference checks, and recurring posting. */
import type { Recurring, Transaction } from '@/types';
import { dueOccurrences, nextOccurrence } from '@/lib/finance';
import { addDays } from '@/utils/dates';
import type { Db } from './db';
import { badRequest, claimId, notFound } from './http';
import { findOwned, toRecurring, toTransaction } from './repo';

export type TxInput = Omit<Transaction, 'id' | 'userId' | 'createdAt'> & { id?: string; createdAt?: number };

/**
 * Normalises a transaction against the user's own records. Rejects references to anything the user
 * doesn't own (which also covers ids that don't exist), and enforces the type rules: transfers move
 * between two different accounts with no category; income/expense need a category of the same kind.
 */
export async function checkTx(db: Db, userId: string, t: TxInput): Promise<TxInput> {
  if (!await findOwned.account(db, userId, t.accountId)) throw badRequest('accountId: Unknown account.');
  const out: TxInput = { ...t };
  if (t.type === 'transfer') {
    if (!t.toAccountId) throw badRequest('toAccountId: Choose a destination account.');
    if (t.toAccountId === t.accountId) throw badRequest('toAccountId: Must differ from the source account.');
    if (!(await findOwned.account(db, userId, t.toAccountId))) throw badRequest('toAccountId: Unknown account.');
    out.categoryId = null;
  } else {
    if (!t.categoryId) throw badRequest('categoryId: Pick a category.');
    const cat = await findOwned.category(db, userId, t.categoryId);
    if (!cat) throw badRequest('categoryId: Unknown category.');
    if (cat.kind !== t.type) throw badRequest(`categoryId: “${cat.name}” is an ${cat.kind} category.`);
    delete out.toAccountId;
  }
  // a schedule deleted since (e.g. undoing a delete) just unlinks rather than failing
  if (out.recurringId && !(await findOwned.recurring(db, userId, out.recurringId))) delete out.recurringId;
  return out;
}

export async function insertTx(db: Db, userId: string, input: TxInput): Promise<Transaction> {
  const t = await checkTx(db, userId, input);
  const id = await claimId(db, 'transactions', 'tx', t.id);
  await db.run(
    `INSERT INTO transactions (id, user_id, type, title, amount, date, category_id, account_id, to_account_id, payment_method, tags, notes, recurring_id, created_at)
     VALUES ($id, $u, $type, $title, $amount, $date, $cat, $acc, $to, $pm, $tags, $notes, $rec, $created)`,
    {
      id, u: userId, type: t.type, title: t.title, amount: t.amount, date: t.date, cat: t.categoryId, acc: t.accountId,
      to: t.toAccountId ?? null, pm: t.paymentMethod, tags: JSON.stringify(t.tags ?? []), notes: t.notes ?? null,
      rec: t.recurringId ?? null, created: t.createdAt ?? Date.now(),
    },
  );
  return toTransaction((await findOwned.transaction(db, userId, id))!);
}

export async function updateTx(db: Db, userId: string, id: string, patch: Partial<TxInput>): Promise<Transaction> {
  const row = await findOwned.transaction(db, userId, id);
  if (!row) throw notFound('Transaction');
  const merged = await checkTx(db, userId, { ...toTransaction(row), ...patch });
  await db.run(
    `UPDATE transactions SET type=$type, title=$title, amount=$amount, date=$date, category_id=$cat, account_id=$acc, to_account_id=$to,
       payment_method=$pm, tags=$tags, notes=$notes, recurring_id=$rec WHERE id=$id AND user_id=$u`,
    {
      id, u: userId, type: merged.type, title: merged.title, amount: merged.amount, date: merged.date, cat: merged.categoryId,
      acc: merged.accountId, to: merged.toAccountId ?? null, pm: merged.paymentMethod, tags: JSON.stringify(merged.tags ?? []),
      notes: merged.notes ?? null, rec: merged.recurringId ?? null,
    },
  );
  return toTransaction((await findOwned.transaction(db, userId, id))!);
}

/** Materialises every due occurrence of the user's auto-posting schedules up to `today`. */
export function processRecurring(db: Db, userId: string, today: string) {
  return db.tx(async () => {
    const created: Transaction[] = [];
    const updated: Recurring[] = [];
    const rules = await db.all<Record<string, unknown>>(`SELECT * FROM recurring WHERE user_id = $u AND active AND auto_post ORDER BY seq`, { u: userId });
    for (const row of rules) {
      const r = toRecurring(row);
      const due = dueOccurrences(r, today);
      if (!due.length) continue;
      for (const date of due)
        created.push(await insertTx(db, userId, {
          type: r.type, title: r.title, amount: r.amount, date, categoryId: r.categoryId, accountId: r.accountId,
          paymentMethod: r.paymentMethod, tags: ['recurring'], recurringId: r.id,
        }));
      const last = due[due.length - 1];
      await db.run(`UPDATE recurring SET last_posted = $d WHERE id = $id`, { d: last, id: r.id });
      updated.push({ ...r, lastPosted: last });
    }
    return { transactions: created, recurring: updated };
  });
}

/** The next unposted occurrence of a schedule. */
export const nextDue = (r: Recurring) => nextOccurrence(r, r.lastPosted ?? addDays(r.startDate, -1));
