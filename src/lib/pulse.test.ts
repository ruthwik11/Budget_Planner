import { describe, expect, it } from 'vitest';
import type { Account, Category, Debt, Transaction } from '@/types';
import { computeHealth } from './health';
import { computeWrapped } from './wrapped';

const R = (rupees: number) => rupees * 100;
let i = 0;
const tx = (p: Partial<Transaction>): Transaction => ({
  id: `t${++i}`, userId: 'u', type: 'expense', title: 'Coffee', amount: R(100), date: '2026-10-10', categoryId: 'food',
  accountId: 'a', paymentMethod: 'card', tags: [], createdAt: i, ...p,
});
const acct: Account = { id: 'a', userId: 'u', name: 'Main', type: 'checking', openingBalance: 0, color: '#000' };
const cats: Category[] = [
  { id: 'food', userId: 'u', name: 'Food & dining', kind: 'expense', icon: 'utensils', color: '#f00' },
  { id: 'sal', userId: 'u', name: 'Salary', kind: 'income', icon: 'briefcase', color: '#0f0' },
];
const months = ['2026-08', '2026-09', '2026-10'];

describe('health score', () => {
  it('rewards a high savings rate, a big cushion and no debt', () => {
    const txs = months.flatMap((m) => [
      tx({ type: 'income', amount: R(100000), date: `${m}-01`, categoryId: 'sal', title: 'Salary' }),
      tx({ amount: R(60000), date: `${m}-15` }),
    ]);
    // ₹120k kept over 3 months against ₹60k/month spend → 2 months cushion
    const h = computeHealth({ txs, accounts: [acct], budgets: [], debts: [] }, '2026-11-20');
    expect(h.avgIncome).toBe(R(100000));
    expect(h.avgExpense).toBe(R(60000));
    expect(h.factors.find((f) => f.id === 'savings')!.score).toBe(25); // 40% ≥ 20%
    expect(h.factors.find((f) => f.id === 'debt')!.score).toBe(25);
    expect(h.factors.find((f) => f.id === 'budgets')!.score).toBe(12.5); // neutral without budgets
    expect(h.factors.find((f) => f.id === 'cushion')!.value).toBe(2);
    expect(h.score).toBe(Math.round(25 + 25 + 12.5 + 25 * (2 / 6)));
  });

  it('penalises heavy EMIs and overspending', () => {
    const txs = months.flatMap((m) => [
      tx({ type: 'income', amount: R(50000), date: `${m}-01`, categoryId: 'sal' }),
      tx({ amount: R(55000), date: `${m}-15` }),
    ]);
    const debts: Debt[] = [{
      id: 'd', userId: 'u', name: 'Car', lender: 'Bank', kind: 'vehicle', original: R(500000), opening: R(400000), aprBps: 900,
      payment: R(25000), dueDay: 5, startDate: '2025-01-01', color: '#000', payments: [],
    }];
    const h = computeHealth({ txs, accounts: [acct], budgets: [], debts }, '2026-11-20');
    expect(h.factors.find((f) => f.id === 'savings')!.score).toBe(0);
    expect(h.factors.find((f) => f.id === 'debt')!.score).toBe(0); // 50% DTI
    expect(h.grade).toBe('Stressed');
    expect(h.turbulence).toBeGreaterThan(0.6);
  });
});

describe('wrapped', () => {
  it('summarises the trailing year', () => {
    const txs = [
      tx({ type: 'income', amount: R(200000), date: '2026-03-01', categoryId: 'sal', title: 'Salary' }),
      tx({ amount: R(300), date: '2026-03-02', title: 'Blue Tokai' }), // Monday
      tx({ amount: R(300), date: '2026-03-09', title: 'blue tokai ' }), // Monday
      tx({ amount: R(50000), date: '2026-04-04', title: 'Laptop', categoryId: null }),
      tx({ amount: R(999), date: '2024-01-01', title: 'Too old' }),
    ];
    const w = computeWrapped(txs, cats, '2026-11-28');
    expect(w.earned).toBe(R(200000));
    expect(w.spent).toBe(R(50600));
    expect(w.savingsRate).toBe(74.7);
    expect(w.biggest?.title).toBe('Laptop');
    expect(w.regular).toEqual({ title: 'Blue Tokai', count: 2, total: R(600) });
    expect(w.topCategory?.name).toBe('Food & dining');
    expect(w.busiestDay).toBe('Sat'); // the laptop
    expect(w.bestMonth?.month).toBe('2026-03');
    expect(w.persona.name).toBe('The Quiet Compounder');
  });
  it('handles an empty ledger', () => {
    const w = computeWrapped([], cats, '2026-11-28');
    expect(w.biggest).toBeNull();
    expect(w.busiestDay).toBeNull();
    expect(w.persona.name).toBe('The Blank Canvas');
  });
});
