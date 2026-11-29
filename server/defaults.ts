/** What a brand-new personal workspace starts with: categories, one account and the admin's budget policy. */
import type { CategoryKind, IconName } from '@/types';
import { CATEGORY_PALETTE } from '@/constants/palette';
import { uid } from '@/utils/id';
import type { Db } from './db';

const DEFAULT_CATEGORIES: [name: string, kind: CategoryKind, icon: IconName][] = [
  ['Housing', 'expense', 'home'],
  ['Groceries', 'expense', 'shopping-bag'],
  ['Dining out', 'expense', 'utensils'],
  ['Transport', 'expense', 'car'],
  ['Utilities', 'expense', 'zap'],
  ['Health', 'expense', 'heart-pulse'],
  ['Entertainment', 'expense', 'film'],
  ['Shopping', 'expense', 'shirt'],
  ['Subscriptions', 'expense', 'wifi'],
  ['Travel', 'expense', 'plane'],
  ['Education', 'expense', 'graduation-cap'],
  ['Gifts', 'expense', 'gift'],
  ['Salary', 'income', 'briefcase'],
  ['Freelance', 'income', 'laptop'],
  ['Business', 'income', 'building'],
  ['Investments', 'income', 'trending-up'],
  ['Other income', 'income', 'coins'],
];

/** Starting budget policy (minor units) until an admin changes it. */
const DEFAULT_POLICY: Record<string, number> = {
  Housing: 3_000_000, Groceries: 1_500_000, 'Dining out': 1_400_000, Transport: 1_000_000,
  Utilities: 500_000, Entertainment: 600_000, Shopping: 1_200_000, Subscriptions: 250_000,
};

export async function getPolicy(db: Db): Promise<Record<string, number>> {
  const row = await db.get<{ value: string }>(`SELECT value FROM settings WHERE key = 'policy'`);
  if (!row) return { ...DEFAULT_POLICY };
  try {
    return JSON.parse(row.value) as Record<string, number>;
  } catch {
    return { ...DEFAULT_POLICY };
  }
}

export async function setPolicy(db: Db, defaults: Record<string, number>) {
  await db.run(`INSERT INTO settings (key, value) VALUES ('policy', $v) ON CONFLICT (key) DO UPDATE SET value = excluded.value`, {
    v: JSON.stringify(defaults),
  });
}

/** Seeds default categories, a main account and policy budgets for a personal user. Call inside a transaction. */
export async function seedWorkspace(db: Db, userId: string) {
  let e = 0;
  let i = 0;
  const byName = new Map<string, string>();
  for (const [name, kind, icon] of DEFAULT_CATEGORIES) {
    const id = uid('cat');
    const color = kind === 'expense' ? CATEGORY_PALETTE[e++ % CATEGORY_PALETTE.length] : CATEGORY_PALETTE[(i++ * 3 + 4) % CATEGORY_PALETTE.length];
    await db.run(`INSERT INTO categories (id, user_id, name, kind, icon, color) VALUES ($id, $u, $name, $kind, $icon, $color)`, {
      id, u: userId, name, kind, icon, color,
    });
    if (kind === 'expense') byName.set(name.toLowerCase(), id);
  }
  await db.run(`INSERT INTO accounts (id, user_id, name, type, opening_balance, color) VALUES ($id, $u, 'Main account', 'checking', 0, '#4c9db0')`, {
    id: uid('acc'), u: userId,
  });
  for (const [name, limit] of Object.entries(await getPolicy(db))) {
    const cat = byName.get(name.toLowerCase());
    if (cat)
      await db.run(`INSERT INTO budgets (id, user_id, category_id, period, limit_amount, rollover) VALUES ($id, $u, $c, 'monthly', $l, false)`, {
        id: uid('bud'), u: userId, c: cat, l: limit,
      });
  }
}
