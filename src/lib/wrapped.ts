import type { Category, Minor, Transaction } from '@/types';
import { addDays, fromISO, monthKey, todayISO } from '@/utils/dates';
import { sumMinor } from '@/utils/money';

/** "Cadence Wrapped": a year-in-review computed from the trailing 12 months. */
export interface Wrapped {
  from: string;
  to: string;
  earned: Minor;
  spent: Minor;
  saved: Minor;
  savingsRate: number; // %
  count: number;
  categoriesUsed: number;
  topCategory: { id: string; name: string; icon: Category['icon']; color: string; amount: Minor; share: number } | null;
  biggest: Transaction | null;
  regular: { title: string; count: number; total: Minor } | null;
  weekdays: { day: string; amount: Minor }[]; // Mon..Sun
  busiestDay: string | null;
  bestMonth: { month: string; net: Minor } | null;
  topMerchants: string[];
  persona: { name: string; line: string };
}

const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export function computeWrapped(txs: Transaction[], categories: Category[], today = todayISO()): Wrapped {
  const from = addDays(today, -364);
  const inYear = txs.filter((t) => t.date >= from && t.date <= today);
  const income = inYear.filter((t) => t.type === 'income');
  const expense = inYear.filter((t) => t.type === 'expense');
  const earned = sumMinor(income.map((t) => t.amount));
  const spent = sumMinor(expense.map((t) => t.amount));
  const saved = earned - spent;
  const savingsRate = earned > 0 ? Math.round((saved * 1000) / earned) / 10 : 0;

  const catMap = new Map(categories.map((c) => [c.id, c]));
  const byCat = new Map<string, Minor>();
  for (const t of expense) if (t.categoryId) byCat.set(t.categoryId, (byCat.get(t.categoryId) ?? 0) + t.amount);
  const top = [...byCat.entries()].sort((a, b) => b[1] - a[1])[0];
  const topCat = top ? catMap.get(top[0]) : undefined;

  const biggest = expense.reduce<Transaction | null>((m, t) => (!m || t.amount > m.amount ? t : m), null);

  const byTitle = new Map<string, { title: string; count: number; total: Minor }>();
  for (const t of expense) {
    const k = t.title.trim().toLowerCase();
    const cur = byTitle.get(k) ?? { title: t.title.trim(), count: 0, total: 0 };
    cur.count++;
    cur.total += t.amount;
    byTitle.set(k, cur);
  }
  const ranked = [...byTitle.values()].sort((a, b) => b.count - a.count || b.total - a.total);
  const regular = ranked[0] && ranked[0].count > 1 ? ranked[0] : null;

  const wd = DAYS.map((day) => ({ day, amount: 0 }));
  for (const t of expense) wd[(fromISO(t.date).getDay() + 6) % 7].amount += t.amount;
  const busiest = spent > 0 ? wd.reduce((m, d) => (d.amount > m.amount ? d : m)) : null;

  const nets = new Map<string, Minor>();
  for (const t of inYear) {
    if (t.type === 'transfer') continue;
    const k = monthKey(t.date);
    nets.set(k, (nets.get(k) ?? 0) + (t.type === 'income' ? t.amount : -t.amount));
  }
  const best = [...nets.entries()].sort((a, b) => b[1] - a[1])[0];

  const topName = (topCat?.name ?? '').toLowerCase();
  const persona =
    earned === 0 && spent === 0
      ? { name: 'The Blank Canvas', line: 'No ledger yet. Every legend starts at zero.' }
      : savingsRate < 0
        ? { name: 'The Main Character', line: 'You spent like the plot depended on it. Next season: a budget arc.' }
        : savingsRate >= 30
          ? { name: 'The Quiet Compounder', line: 'You kept more than most people earn to spend. Future you is screaming thank you.' }
          : /travel|trip|flight/.test(topName)
            ? { name: 'The Jet-Setter', line: 'Passport stamps over everything. The memories are the interest.' }
            : /food|dining|restaurant|grocer/.test(topName)
              ? { name: 'The Taste Curator', line: 'Your money has excellent taste. Literally.' }
              : /shop/.test(topName)
                ? { name: 'The Cart Commander', line: 'Add to cart is a lifestyle and you are thriving in it.' }
                : { name: 'The Steady Strummer', line: 'Bills paid, goals fed, vibes intact. A rhythm worth keeping.' };

  return {
    from,
    to: today,
    earned,
    spent,
    saved,
    savingsRate,
    count: inYear.length,
    categoriesUsed: byCat.size,
    topCategory: top && topCat
      ? { id: topCat.id, name: topCat.name, icon: topCat.icon, color: topCat.color, amount: top[1], share: spent ? Math.round((top[1] * 1000) / spent) / 10 : 0 }
      : null,
    biggest,
    regular,
    weekdays: wd,
    busiestDay: busiest ? busiest.day : null,
    bestMonth: best ? { month: best[0], net: best[1] } : null,
    topMerchants: ranked.slice(0, 10).map((r) => r.title),
    persona,
  };
}
