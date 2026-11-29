import { useMemo } from 'react';
import { useFinance } from '@/store/finance';

/** Admin works across every account, so it reads the whole snapshot instead of user-scoped hooks. */
export function useAllData() {
  const users = useFinance((s) => s.users);
  const transactions = useFinance((s) => s.transactions);
  const categories = useFinance((s) => s.categories);
  const accounts = useFinance((s) => s.accounts);
  const audit = useFinance((s) => s.audit);
  const userMap = useMemo(() => new Map(users.map((u) => [u.id, u])), [users]);
  const catMap = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);
  const acctMap = useMemo(() => new Map(accounts.map((a) => [a.id, a])), [accounts]);
  return { users, transactions, categories, accounts, audit, userMap, catMap, acctMap };
}

export const initials = (name: string) => name.split(/\s+/).map((n) => n[0]).join('').slice(0, 2).toUpperCase();
