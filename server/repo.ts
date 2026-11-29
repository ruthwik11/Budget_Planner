/**
 * Row ↔ domain mapping and the read queries. Every query here is scoped by user id; nothing reads
 * another person's rows unless the caller is an admin route that asks for it explicitly.
 */
import type {
  Account, AuditLog, Budget, Category, Debt, Goal, Recurring, SplitGroup, SplitMember, TaxProfile, Transaction, User,
} from '@/types';
import type { Db } from './db';
import { bool } from './http';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Row = Record<string, any>;

const parseJson = <T>(s: string, fallback: T): T => {
  try {
    return JSON.parse(s) as T;
  } catch {
    return fallback;
  }
};

export const toUser = (r: Row): User & { currency: string } => ({
  id: r.id, name: r.name, username: r.username, role: r.role, status: r.status, createdAt: r.created_at, currency: r.currency,
});

export const toAccount = (r: Row): Account => ({
  id: r.id, userId: r.user_id, name: r.name, type: r.type, openingBalance: r.opening_balance, color: r.color,
  ...(bool(r.archived) && { archived: true }),
});

export const toCategory = (r: Row): Category => ({
  id: r.id, userId: r.user_id, name: r.name, kind: r.kind, icon: r.icon, color: r.color,
  ...(bool(r.archived) && { archived: true }),
});

export const toTransaction = (r: Row): Transaction => ({
  id: r.id, userId: r.user_id, type: r.type, title: r.title, amount: r.amount, date: r.date, categoryId: r.category_id ?? null,
  accountId: r.account_id, paymentMethod: r.payment_method, tags: parseJson<string[]>(r.tags, []), createdAt: r.created_at,
  ...(r.to_account_id && { toAccountId: r.to_account_id }),
  ...(r.notes && { notes: r.notes }),
  ...(r.recurring_id && { recurringId: r.recurring_id }),
});

export const toBudget = (r: Row): Budget => ({
  id: r.id, userId: r.user_id, categoryId: r.category_id, period: r.period, limit: r.limit_amount, rollover: bool(r.rollover),
});

export const toRecurring = (r: Row): Recurring => ({
  id: r.id, userId: r.user_id, type: r.type, title: r.title, amount: r.amount, categoryId: r.category_id, accountId: r.account_id,
  paymentMethod: r.payment_method, frequency: r.frequency, interval: r.interval_n, startDate: r.start_date, endDate: r.end_date ?? null,
  lastPosted: r.last_posted ?? null, autoPost: bool(r.auto_post), active: bool(r.active),
});

export const toTax = (r: Row): TaxProfile => ({
  userId: r.user_id, grossOverride: r.gross_override ?? null, sec80C: r.sec80c, sec80D: r.sec80d, sec80CCD1B: r.sec80ccd1b,
  homeLoanInterest: r.home_loan_interest, hraExemption: r.hra_exemption, otherDeductions: r.other_deductions,
});

export const toAudit = (r: Row): AuditLog => ({ id: r.id, at: r.at, action: r.action, actor: r.actor, details: r.details });

// ───────────────────────── aggregates with children ─────────────────────────

function groupBy<T>(rows: Row[], key: string, map: (r: Row) => T) {
  const m = new Map<string, T[]>();
  for (const r of rows) {
    const k = r[key] as string;
    let a = m.get(k);
    if (!a) m.set(k, (a = []));
    a.push(map(r));
  }
  return m;
}

export async function goalsFor(db: Db, userId: string, goalId?: string): Promise<Goal[]> {
  const where = goalId ? 'g.user_id = $u AND g.id = $g' : 'g.user_id = $u';
  const p: Record<string, string> = goalId ? { u: userId, g: goalId } : { u: userId };
  const goals = await db.all<Row>(`SELECT * FROM goals g WHERE ${where} ORDER BY g.seq`, p);
  const contribs = groupBy(
    await db.all<Row>(`SELECT c.* FROM goal_contributions c JOIN goals g ON g.id = c.goal_id WHERE ${where} ORDER BY c.seq`, p),
    'goal_id',
    (c) => ({ id: c.id, date: c.date, amount: c.amount, ...(c.note && { note: c.note }) }),
  );
  return goals.map((g) => ({
    id: g.id, userId: g.user_id, title: g.title, target: g.target, deadline: g.deadline ?? null, color: g.color, icon: g.icon,
    createdAt: g.created_at, contributions: contribs.get(g.id) ?? [],
  }));
}

export async function debtsFor(db: Db, userId: string, debtId?: string): Promise<Debt[]> {
  const where = debtId ? 'd.user_id = $u AND d.id = $d' : 'd.user_id = $u';
  const p: Record<string, string> = debtId ? { u: userId, d: debtId } : { u: userId };
  const debts = await db.all<Row>(`SELECT * FROM debts d WHERE ${where} ORDER BY d.seq`, p);
  const payments = groupBy(
    await db.all<Row>(`SELECT x.* FROM debt_payments x JOIN debts d ON d.id = x.debt_id WHERE ${where} ORDER BY x.seq`, p),
    'debt_id',
    (x) => ({ id: x.id, date: x.date, amount: x.amount, interest: x.interest, principal: x.principal }),
  );
  return debts.map((d) => ({
    id: d.id, userId: d.user_id, name: d.name, lender: d.lender, kind: d.kind, original: d.original, opening: d.opening,
    aprBps: d.apr_bps, payment: d.payment, dueDay: d.due_day, startDate: d.start_date, color: d.color, payments: payments.get(d.id) ?? [],
  }));
}

export async function groupsFor(db: Db, userId: string, groupId?: string): Promise<SplitGroup[]> {
  const where = groupId ? 'g.user_id = $u AND g.id = $g' : 'g.user_id = $u';
  const p: Record<string, string> = groupId ? { u: userId, g: groupId } : { u: userId };
  const groups = await db.all<Row>(`SELECT * FROM split_groups g WHERE ${where} ORDER BY g.seq`, p);
  // newest first, matching how the client prepends
  const expenses = groupBy(
    await db.all<Row>(`SELECT e.* FROM split_expenses e JOIN split_groups g ON g.id = e.group_id WHERE ${where} ORDER BY e.seq DESC`, p),
    'group_id',
    (e) => ({ id: e.id, title: e.title, amount: e.amount, date: e.date, paidBy: e.paid_by, mode: e.mode, shares: parseJson<Record<string, number>>(e.shares, {}) }),
  );
  const settlements = groupBy(
    await db.all<Row>(`SELECT s.* FROM split_settlements s JOIN split_groups g ON g.id = s.group_id WHERE ${where} ORDER BY s.seq DESC`, p),
    'group_id',
    (s) => ({ id: s.id, date: s.date, from: s.from_member, to: s.to_member, amount: s.amount }),
  );
  return groups.map((g) => ({
    id: g.id, userId: g.user_id, name: g.name, icon: g.icon, color: g.color, members: parseJson<SplitMember[]>(g.members, []),
    createdAt: g.created_at, expenses: expenses.get(g.id) ?? [], settlements: settlements.get(g.id) ?? [],
  }));
}

// ───────────────────────── single-row lookups (ownership checks) ─────────────────────────

export const findOwned = {
  account: (db: Db, u: string, id: string) => db.get<Row>(`SELECT * FROM accounts WHERE id = $id AND user_id = $u`, { id, u }),
  category: (db: Db, u: string, id: string) => db.get<Row>(`SELECT * FROM categories WHERE id = $id AND user_id = $u`, { id, u }),
  transaction: (db: Db, u: string, id: string) => db.get<Row>(`SELECT * FROM transactions WHERE id = $id AND user_id = $u`, { id, u }),
  recurring: (db: Db, u: string, id: string) => db.get<Row>(`SELECT * FROM recurring WHERE id = $id AND user_id = $u`, { id, u }),
  budget: (db: Db, u: string, id: string) => db.get<Row>(`SELECT * FROM budgets WHERE id = $id AND user_id = $u`, { id, u }),
};

// ───────────────────────── the whole workspace ─────────────────────────

export interface Workspace {
  user: User & { currency: string };
  accounts: Account[];
  categories: Category[];
  transactions: Transaction[];
  budgets: Budget[];
  goals: Goal[];
  recurring: Recurring[];
  debts: Debt[];
  splitGroups: SplitGroup[];
  taxProfile: TaxProfile | null;
}

export async function loadWorkspace(db: Db, user: User & { currency: string }): Promise<Workspace> {
  const u = { u: user.id };
  const tax = await db.get<Row>(`SELECT * FROM tax_profiles WHERE user_id = $u`, u);
  return {
    user,
    accounts: (await db.all<Row>(`SELECT * FROM accounts WHERE user_id = $u ORDER BY seq`, u)).map(toAccount),
    categories: (await db.all<Row>(`SELECT * FROM categories WHERE user_id = $u ORDER BY seq`, u)).map(toCategory),
    transactions: (await db.all<Row>(`SELECT * FROM transactions WHERE user_id = $u ORDER BY date DESC, created_at DESC`, u)).map(toTransaction),
    budgets: (await db.all<Row>(`SELECT * FROM budgets WHERE user_id = $u ORDER BY seq`, u)).map(toBudget),
    goals: await goalsFor(db, user.id),
    recurring: (await db.all<Row>(`SELECT * FROM recurring WHERE user_id = $u ORDER BY seq`, u)).map(toRecurring),
    debts: await debtsFor(db, user.id),
    splitGroups: await groupsFor(db, user.id),
    taxProfile: tax ? toTax(tax) : null,
  };
}
