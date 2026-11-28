import type { Account, Budget, Debt, Transaction } from '@/types';
import { accountBalances, budgetUsage, monthlySeries } from './finance';
import { debtBalance } from './debts';
import { addMonths, endOfMonth, startOfMonth, todayISO } from '@/utils/dates';
import { sumMinor } from '@/utils/money';
import type { Minor } from '@/types';

/**
 * Financial "pulse": a deterministic 0–100 score from four factors worth 25 each.
 * Plain arithmetic on the ledger, no guessing, so the same data always gives the same score.
 *
 *  - Savings rate   (avg of the last 3 complete months; 20%+ earns full marks)
 *  - Budget control (share of monthly budgets currently not over)
 *  - Cushion        (liquid balance ÷ avg monthly spend; 6 months = full marks)
 *  - Debt load      (monthly EMIs ÷ avg monthly income; 0% = full, 50%+ = zero)
 */
export interface HealthFactor {
  id: 'savings' | 'budgets' | 'cushion' | 'debt';
  label: string;
  score: number; // 0–25, one decimal
  detail: string;
  value: number; // the raw measure behind the score (%, months, ratio)
}

export interface Health {
  score: number; // 0–100 integer
  grade: 'Thriving' | 'Steady' | 'Wobbly' | 'Stressed';
  factors: HealthFactor[];
  /** 0 calm … 1 turbulent: drives the orb's surface. */
  turbulence: number;
  avgIncome: Minor;
  avgExpense: Minor;
}

const clamp = (v: number, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v));
const r1 = (n: number) => Math.round(n * 10) / 10;

export function computeHealth(
  input: { txs: Transaction[]; accounts: Account[]; budgets: Budget[]; debts: Debt[] },
  today = todayISO(),
): Health {
  const { txs, accounts, budgets, debts } = input;
  const lastComplete = addMonths(startOfMonth(today), -1, 1);
  const series = monthlySeries(txs, { from: addMonths(lastComplete, -2, 1), to: endOfMonth(lastComplete) });
  const active = series.filter((m) => m.income > 0 || m.expense > 0);
  const n = Math.max(1, active.length);
  const avgIncome = Math.round(sumMinor(active.map((m) => m.income)) / n);
  const avgExpense = Math.round(sumMinor(active.map((m) => m.expense)) / n);

  // 1 · savings rate
  const rate = avgIncome > 0 ? ((avgIncome - avgExpense) / avgIncome) * 100 : 0;
  const savings = r1(25 * clamp(rate / 20));

  // 2 · budget control
  const monthly = budgets.filter((b) => b.period === 'monthly');
  const okShare = monthly.length ? monthly.filter((b) => budgetUsage(b, txs, today).status !== 'over').length / monthly.length : 0.5;
  const budgetScore = r1(25 * okShare);

  // 3 · cushion
  const balances = accountBalances(accounts, txs, today);
  const liquid = sumMinor(
    accounts.filter((a) => !a.archived && (a.type === 'checking' || a.type === 'savings' || a.type === 'cash')).map((a) => Math.max(0, balances.get(a.id) ?? 0)),
  );
  const months = avgExpense > 0 ? liquid / avgExpense : liquid > 0 ? 6 : 0;
  const cushion = r1(25 * clamp(months / 6));

  // 4 · debt load
  const emis = sumMinor(debts.filter((d) => debtBalance(d) > 0).map((d) => d.payment));
  const dtiPct = avgIncome > 0 ? (emis / avgIncome) * 100 : emis > 0 ? 100 : 0;
  const debt = r1(25 * clamp(1 - dtiPct / 50));

  const score = Math.round(savings + budgetScore + cushion + debt);
  const grade: Health['grade'] = score >= 80 ? 'Thriving' : score >= 60 ? 'Steady' : score >= 40 ? 'Wobbly' : 'Stressed';

  return {
    score,
    grade,
    avgIncome,
    avgExpense,
    turbulence: r1(clamp(1 - score / 100)),
    factors: [
      { id: 'savings', label: 'Savings rate', score: savings, value: r1(rate), detail: `${r1(rate)}% of income kept (3-month avg)` },
      {
        id: 'budgets', label: 'Budget control', score: budgetScore, value: r1(okShare * 100),
        detail: monthly.length ? `${Math.round(okShare * monthly.length)} of ${monthly.length} monthly budgets on track` : 'No monthly budgets yet',
      },
      { id: 'cushion', label: 'Cushion', score: cushion, value: r1(months), detail: `${r1(months)} months of spending in cash` },
      { id: 'debt', label: 'Debt load', score: debt, value: r1(dtiPct), detail: emis ? `EMIs take ${r1(dtiPct)}% of income` : 'No active EMIs' },
    ],
  };
}
