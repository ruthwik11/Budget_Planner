/**
 * Wire schemas: the shape of every request body the API accepts. Shared by the server (authoritative
 * validation) and the client (backup files are checked before upload). Unknown keys are stripped,
 * so a client can never smuggle `userId` or other server-owned fields into a write.
 */
import { z } from 'zod';
import { cleanText, hex, isoDate } from './index';

/** Integer minor units, capped well inside Number.MAX_SAFE_INTEGER so sums can't overflow. */
const MAX_MINOR = 1e13;
const minor = z.number().int().min(-MAX_MINOR).max(MAX_MINOR);
const positive = minor.positive();
const nonNegative = minor.nonnegative();

/** Client-generated ids (`tx_9f2c…`). Accepting them keeps optimistic UI stable and retries idempotent. */
export const idPattern = /^[a-z]{2,6}_[A-Za-z0-9]{6,40}$/;
export const entityId = z.string().regex(idPattern, 'Invalid id');
/** Ids local to a split group's member list ('me', 'm1'…). */
const memberId = z.string().regex(/^[\w-]{1,64}$/);
const icon = z.string().regex(/^[a-z-]{1,32}$/);
const paymentMethod = z.enum(['card', 'upi', 'bank', 'cash', 'wallet', 'other']);
export const currencyCode = z.enum(['INR', 'USD', 'EUR', 'GBP', 'AED', 'SGD']);

// ───────────────────────── auth & profile ─────────────────────────

export const username = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9_.-]{3,24}$/, '3–24 characters: letters, numbers, . _ -');
export const password = z.string().min(8, 'At least 8 characters').max(128, 'At most 128 characters');
const personName = cleanText(60).pipe(z.string().min(2, 'Enter a full name'));

export const registerBody = z.object({ name: personName, username, password });
// Login doesn't re-validate format rules: a bad username simply fails to match.
export const loginBody = z.object({
  username: z.string().trim().toLowerCase().min(1).max(64),
  password: z.string().min(1).max(128),
  /** 'token' returns a bearer token in the body (mobile); default sets an httpOnly cookie (web). */
  mode: z.enum(['cookie', 'token']).default('cookie'),
});
export const changePasswordBody = z.object({ current: z.string().min(1).max(128), next: password });
export const profileBody = z.object({ name: personName.optional(), currency: currencyCode.optional() });
export const confirmPasswordBody = z.object({ password: z.string().min(1).max(128) });

// ───────────────────────── ledger ─────────────────────────

export const accountBody = z.object({
  id: entityId.optional(),
  name: cleanText(40).pipe(z.string().min(1)),
  type: z.enum(['checking', 'savings', 'credit', 'cash', 'investment']),
  openingBalance: minor,
  color: hex,
  archived: z.boolean().optional(),
});
export const accountPatch = accountBody.omit({ id: true }).partial();

export const categoryBody = z.object({
  id: entityId.optional(),
  name: cleanText(40).pipe(z.string().min(1)),
  kind: z.enum(['income', 'expense']),
  icon,
  color: hex,
  archived: z.boolean().optional(),
});
// A category's kind is fixed once created: flipping it would orphan every transaction filed under it.
export const categoryPatch = categoryBody.omit({ id: true, kind: true }).partial();

const txFields = {
  type: z.enum(['income', 'expense', 'transfer']),
  title: cleanText(120).pipe(z.string().min(1)),
  amount: positive,
  date: isoDate,
  categoryId: entityId.nullable(),
  accountId: entityId,
  toAccountId: entityId.optional(),
  paymentMethod,
  tags: z.array(cleanText(24).pipe(z.string().min(1))).max(12).default([]),
  notes: cleanText(500).optional(),
  recurringId: entityId.optional(),
};
export const transactionBody = z.object({ id: entityId.optional(), createdAt: z.number().int().positive().optional(), ...txFields });
export const transactionPatch = z.object(txFields).partial();
export const transactionBulkBody = z.object({ items: z.array(transactionBody).min(1).max(5000) });
export const idsBody = z.object({ ids: z.array(entityId).min(1).max(5000) });

export const budgetBody = z.object({
  id: entityId.optional(),
  categoryId: entityId,
  period: z.enum(['weekly', 'monthly', 'yearly']),
  limit: nonNegative,
  rollover: z.boolean(),
});

// ───────────────────────── goals ─────────────────────────

export const contributionBody = z.object({
  id: entityId.optional(),
  date: isoDate,
  amount: minor.refine((n) => n !== 0, 'Amount can’t be zero'),
  note: cleanText(120).optional(),
});
export const goalBody = z.object({
  id: entityId.optional(),
  title: cleanText(80).pipe(z.string().min(1)),
  target: positive,
  deadline: isoDate.nullable(),
  color: hex,
  icon,
  contributions: z.array(contributionBody).max(2000).default([]),
});
export const goalPatch = goalBody.omit({ id: true, contributions: true }).partial();

// ───────────────────────── recurring ─────────────────────────

const recurringFields = {
  type: z.enum(['income', 'expense']),
  title: cleanText(120).pipe(z.string().min(1)),
  amount: positive,
  categoryId: entityId,
  accountId: entityId,
  paymentMethod,
  frequency: z.enum(['daily', 'weekly', 'monthly', 'yearly']),
  interval: z.number().int().min(1).max(52),
  startDate: isoDate,
  endDate: isoDate.nullable(),
  autoPost: z.boolean(),
  active: z.boolean(),
};
const endAfterStart = (v: { startDate?: string; endDate?: string | null }) => !v.startDate || !v.endDate || v.endDate >= v.startDate;
export const recurringBody = z
  .object({ id: entityId.optional(), ...recurringFields })
  .refine(endAfterStart, { path: ['endDate'], message: 'End date is before the start date' });
export const recurringPatch = z.object(recurringFields).partial().refine(endAfterStart, { path: ['endDate'], message: 'End date is before the start date' });
/** The id the posted transaction should get (optional; generated otherwise). */
export const postRecurringBody = z.object({ transactionId: entityId.optional() });

// ───────────────────────── debts ─────────────────────────

const debtFields = {
  name: cleanText(60).pipe(z.string().min(1)),
  lender: cleanText(60),
  kind: z.enum(['home', 'vehicle', 'education', 'personal', 'credit-card', 'other']),
  original: nonNegative,
  opening: nonNegative,
  aprBps: z.number().int().min(0).max(10000),
  payment: positive,
  dueDay: z.number().int().min(1).max(28),
  startDate: isoDate,
  color: hex,
};
export const debtBody = z.object({ id: entityId.optional(), ...debtFields });
export const debtPatch = z.object(debtFields).partial();
export const debtPaymentBody = z.object({
  id: entityId.optional(),
  amount: positive,
  date: isoDate,
  /** When set, the payment is also logged as an expense from this account. */
  accountId: entityId.optional(),
  transactionId: entityId.optional(),
  /** Id for the "Debt payments" category if the server has to create it. */
  categoryId: entityId.optional(),
});

// ───────────────────────── split ─────────────────────────

export const splitGroupBody = z.object({
  id: entityId.optional(),
  name: cleanText(60).pipe(z.string().min(1)),
  icon,
  color: hex,
  members: z
    .array(z.object({ id: memberId, name: cleanText(40).pipe(z.string().min(1)) }))
    .min(2, 'Add at least one other person')
    .max(30)
    .refine((m) => new Set(m.map((x) => x.id)).size === m.length, 'Member ids must be unique'),
});
export const splitExpenseBody = z.object({
  id: entityId.optional(),
  title: cleanText(80).pipe(z.string().min(1)),
  amount: positive,
  date: isoDate,
  paidBy: memberId,
  mode: z.enum(['equal', 'exact', 'percent']),
  shares: z.record(memberId, z.number().int().nonnegative().max(MAX_MINOR)),
});
export const settlementBody = z
  .object({ id: entityId.optional(), date: isoDate, from: memberId, to: memberId, amount: positive })
  .refine((s) => s.from !== s.to, { path: ['to'], message: 'Can’t settle with yourself' });

// ───────────────────────── tax ─────────────────────────

export const taxProfileBody = z.object({
  grossOverride: nonNegative.nullable(),
  sec80C: nonNegative,
  sec80D: nonNegative,
  sec80CCD1B: nonNegative,
  homeLoanInterest: nonNegative,
  hraExemption: nonNegative,
  otherDeductions: nonNegative,
});

// ───────────────────────── admin ─────────────────────────

export const adminUserBody = registerBody.extend({ role: z.enum(['user', 'admin']) });
export const adminUserPatch = z.object({ status: z.enum(['active', 'suspended']) });
export const policyBody = z.object({
  defaults: z
    .record(cleanText(40).pipe(z.string().min(1)), nonNegative)
    .refine((d) => Object.keys(d).length <= 60, 'At most 60 categories'),
});

// ───────────────────────── backup ─────────────────────────

/** A backup holds one person's records. Ids are remapped on import, so restoring never collides. */
export const backupSchema = z.object({
  app: z.literal('cadence'),
  version: z.literal(2),
  exportedAt: z.string().max(40),
  baseCurrency: currencyCode,
  data: z.object({
    accounts: z.array(accountBody.extend({ id: entityId })).max(2000),
    categories: z.array(categoryBody.extend({ id: entityId })).max(5000),
    transactions: z.array(transactionBody.extend({ id: entityId })).max(100_000),
    budgets: z.array(budgetBody.extend({ id: entityId })).max(5000),
    goals: z.array(goalBody.extend({ id: entityId, createdAt: isoDate })).max(1000),
    recurring: z.array(z.object({ id: entityId, ...recurringFields, lastPosted: isoDate.nullable() })).max(2000),
    debts: z
      .array(
        debtBody.extend({
          id: entityId,
          payments: z.array(z.object({ id: entityId, date: isoDate, amount: positive, interest: nonNegative, principal: nonNegative })).max(2000),
        }),
      )
      .max(500),
    splitGroups: z
      .array(
        splitGroupBody.extend({
          id: entityId,
          createdAt: isoDate,
          expenses: z.array(splitExpenseBody.extend({ id: entityId })).max(5000),
          settlements: z.array(z.object({ id: entityId, date: isoDate, from: memberId, to: memberId, amount: positive })).max(5000),
        }),
      )
      .max(200),
    taxProfile: taxProfileBody.nullable(),
  }),
});
export type Backup = z.infer<typeof backupSchema>;
