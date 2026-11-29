/**
 * Client cache of the signed-in person's data. The server is the source of truth.
 *
 * Writes are optimistic: an action updates the cache at once (so the UI stays instant and every
 * action keeps its synchronous signature), then the matching API call runs on a serial queue.
 * Calls run in order, so a write that depends on an earlier one (a category, then a transaction
 * filed under it) never overtakes it. Each response replaces the optimistic record with the server's
 * copy. If a call fails, the user sees why and the cache is reloaded from the server once the queue
 * drains, discarding whatever didn't stick.
 */
import { create } from 'zustand';
import type {
  Account, AppNotification, AuditLog, Budget, BudgetPolicy, Category, Debt, Goal, GoalContribution, Recurring, SplitExpense, SplitGroup,
  SplitSettlement, TaxProfile, Transaction, User,
} from '@/types';
import { splitPayment } from '@/lib/debts';
import { nextOccurrence } from '@/lib/finance';
import { CATEGORY_PALETTE } from '@/constants/palette';
import { idPattern, type Backup } from '@/schemas/api';
import { api, ApiError, setUnauthorizedHandler, type AdminSnapshot, type SessionUser, type Workspace } from '@/services/api';
import { useUI } from '@/store/ui';
import { addDays, todayISO } from '@/utils/dates';
import { uid } from '@/utils/id';
import type { CurrencyCode } from '@/utils/money';

type NewTx = Omit<Transaction, 'id' | 'userId' | 'createdAt'>;
export type AuthResult = { ok: true } | { ok: false; reason: string; field?: string };

/** booting: checking the session · offline: server unreachable at start · anonymous: signed out · ready: data loaded */
export type SyncStatus = 'booting' | 'offline' | 'anonymous' | 'ready';

interface Data {
  users: User[];
  accounts: Account[];
  categories: Category[];
  transactions: Transaction[];
  budgets: Budget[];
  goals: Goal[];
  recurring: Recurring[];
  audit: AuditLog[];
  policy: BudgetPolicy;
  debts: Debt[];
  splitGroups: SplitGroup[];
  taxProfiles: TaxProfile[];
}

export interface FinanceState extends Data {
  status: SyncStatus;
  baseCurrency: CurrencyCode;
  sessionUserId: string | null;
  /** Writes sent but not yet confirmed by the server. */
  pending: number;
  /** Event-style notifications (transaction added etc.), newest first. Kept on this device only. */
  events: AppNotification[];

  // session
  boot: () => Promise<void>;
  login: (username: string, password: string) => Promise<AuthResult>;
  register: (name: string, username: string, password: string) => Promise<AuthResult>;
  logout: () => Promise<void>;
  /** Reloads everything from the server (and catches up recurring items). */
  refresh: () => Promise<void>;

  // transactions
  addTransaction: (t: NewTx) => Transaction;
  updateTransaction: (id: string, patch: Partial<NewTx>) => void;
  deleteTransactions: (ids: string[]) => void;
  restoreTransactions: (txs: Transaction[]) => void;
  importTransactions: (rows: NewTx[]) => number;

  // categories / accounts
  addCategory: (c: Omit<Category, 'id' | 'userId'>) => Category;
  updateCategory: (id: string, patch: Partial<Category>) => void;
  deleteCategory: (id: string) => 'deleted' | 'archived';
  addAccount: (a: Omit<Account, 'id' | 'userId'>) => Account;
  updateAccount: (id: string, patch: Partial<Account>) => void;
  deleteAccount: (id: string) => 'deleted' | 'archived';

  // budgets
  upsertBudget: (b: Omit<Budget, 'id' | 'userId'> & { id?: string }) => void;
  deleteBudget: (id: string) => void;

  // goals
  addGoal: (g: Omit<Goal, 'id' | 'userId' | 'createdAt'>) => Goal;
  updateGoal: (id: string, patch: Partial<Goal>) => void;
  deleteGoal: (id: string) => void;
  contribute: (goalId: string, c: Omit<GoalContribution, 'id'>) => void;
  removeContribution: (goalId: string, contributionId: string) => void;

  // recurring
  addRecurring: (r: Omit<Recurring, 'id' | 'userId' | 'lastPosted'>) => Recurring;
  updateRecurring: (id: string, patch: Partial<Omit<Recurring, 'lastPosted'>>) => void;
  deleteRecurring: (id: string) => void;
  postRecurringNow: (id: string) => void;
  skipRecurring: (id: string) => void;

  // profile & account
  updateProfile: (patch: Pick<User, 'name'>) => void;
  resetData: (password: string) => Promise<AuthResult>;
  importBackup: (b: Backup) => Promise<AuthResult>;
  deleteAccountForever: (password: string) => Promise<AuthResult>;

  // admin
  createUser: (u: Pick<User, 'name' | 'username' | 'role'> & { password: string }) => Promise<AuthResult>;
  toggleUserStatus: (userId: string) => void;
  deleteUser: (userId: string) => void;
  adminDeleteTransaction: (id: string) => void;
  clearAudit: () => void;
  updatePolicy: (defaults: Record<string, number>) => void;

  // debts
  addDebt: (d: Omit<Debt, 'id' | 'userId' | 'payments'>) => Debt;
  updateDebt: (id: string, patch: Partial<Omit<Debt, 'payments'>>) => void;
  deleteDebt: (id: string) => void;
  /** Splits the payment into interest + principal; with an account, also logs it as an expense. */
  payDebt: (id: string, p: { amount: number; date: string; accountId?: string }) => { interest: number; principal: number };
  removeDebtPayment: (debtId: string, paymentId: string) => void;

  // split expenses
  addGroup: (g: Omit<SplitGroup, 'id' | 'userId' | 'expenses' | 'settlements' | 'createdAt'>) => SplitGroup;
  deleteGroup: (id: string) => void;
  addSplitExpense: (groupId: string, e: Omit<SplitExpense, 'id'>) => void;
  deleteSplitExpense: (groupId: string, expenseId: string) => void;
  settle: (groupId: string, s: Omit<SplitSettlement, 'id'>) => void;

  // tax
  saveTaxProfile: (p: Omit<TaxProfile, 'userId'>) => void;

  pushEvent: (n: Omit<AppNotification, 'id' | 'at'>) => void;
}

const EMPTY: Data = {
  users: [], accounts: [], categories: [], transactions: [], budgets: [], goals: [], recurring: [], audit: [],
  policy: { defaults: {} }, debts: [], splitGroups: [], taxProfiles: [],
};

const fromWorkspace = (w: Workspace): Partial<FinanceState> => ({
  ...EMPTY,
  users: [w.user], accounts: w.accounts, categories: w.categories, transactions: w.transactions, budgets: w.budgets, goals: w.goals,
  recurring: w.recurring, debts: w.debts, splitGroups: w.splitGroups, taxProfiles: w.taxProfile ? [w.taxProfile] : [],
  baseCurrency: w.user.currency, sessionUserId: w.user.id,
});

const fromSnapshot = (me: SessionUser, s: AdminSnapshot): Partial<FinanceState> => ({
  ...EMPTY,
  users: s.users, accounts: s.accounts, categories: s.categories, transactions: s.transactions, audit: s.audit, policy: s.policy,
  baseCurrency: me.currency, sessionUserId: me.id,
});

const reason = (e: unknown): AuthResult => {
  if (e instanceof ApiError) return { ok: false, reason: e.detail, field: e.field ?? undefined };
  return { ok: false, reason: 'Something went wrong. Try again.' };
};

/** Replace a record by id (or append it when the optimistic copy is gone). */
const swap = <T extends { id: string }>(list: T[], next: T, matchId = next.id) => {
  let found = false;
  const out = list.map((x) => (x.id === matchId ? ((found = true), next) : x));
  return found ? out : [...out, next];
};
const addMissing = <T extends { id: string }>(list: T[], items: T[]) => {
  const have = new Set(list.map((x) => x.id));
  return [...items.filter((x) => !have.has(x.id)), ...list];
};
const validId = (id: string | undefined, prefix: string) => (id && idPattern.test(id) ? id : uid(prefix));

export const useFinance = create<FinanceState>()((set, get) => {
  // ── write-through queue ──
  let queue: Promise<unknown> = Promise.resolve();
  /** Bumped whenever the session changes, so late responses for a previous session are dropped. */
  let epoch = 0;
  let resyncNeeded = false;

  /** Runs `call` after every earlier write; applies `ok` to the cache only if the session is unchanged. */
  function sync<T>(call: () => Promise<T>, ok?: (r: T) => void) {
    const mine = epoch;
    set((s) => ({ pending: s.pending + 1 }));
    queue = queue
      .then(async () => {
        if (mine !== epoch) return;
        const r = await call();
        if (mine === epoch) ok?.(r);
      })
      .catch((e: unknown) => {
        if (mine !== epoch) return;
        if (e instanceof ApiError && e.status === 401) return; // handled by the unauthorized hook
        resyncNeeded = true;
        useUI.getState().toast({
          tone: 'danger',
          title: e instanceof ApiError && e.status === 0 ? 'Not saved — offline' : 'Couldn’t save that',
          body: e instanceof ApiError ? e.detail : 'Unexpected error.',
        });
      })
      .finally(() => {
        set((s) => ({ pending: Math.max(0, s.pending - 1) }));
        if (get().pending === 0 && resyncNeeded && mine === epoch) {
          resyncNeeded = false;
          void get().refresh();
        }
      });
  }

  const me = () => get().users.find((u) => u.id === get().sessionUserId) ?? null;
  const myId = () => {
    const id = get().sessionUserId;
    if (!id) throw new Error('No active session');
    return id;
  };

  async function load(user: SessionUser) {
    const data = user.role === 'admin' ? fromSnapshot(user, await api.admin.snapshot()) : fromWorkspace(await api.me.workspace());
    set({ ...data, status: 'ready' });
  }

  function signedOut() {
    epoch++;
    resyncNeeded = false;
    set({ ...EMPTY, sessionUserId: null, status: 'anonymous', events: [], pending: 0 });
  }

  async function enter(user: SessionUser): Promise<AuthResult> {
    epoch++;
    set({ events: [] });
    try {
      await load(user);
      return { ok: true };
    } catch (e) {
      signedOut();
      return reason(e);
    }
  }

  return {
    ...EMPTY,
    status: 'booting',
    baseCurrency: 'INR',
    sessionUserId: null,
    pending: 0,
    events: [],

    async boot() {
      set({ status: 'booting' });
      try {
        const { user } = await api.auth.session();
        if (!user) return signedOut();
        const r = await enter(user);
        if (!r.ok && get().status === 'anonymous') set({ status: 'offline' });
      } catch {
        set({ status: 'offline' });
      }
    },
    async login(username, password) {
      try {
        const { user } = await api.auth.login(username, password);
        return await enter(user);
      } catch (e) {
        return reason(e);
      }
    },
    async register(name, username, password) {
      try {
        const { user } = await api.auth.register(name, username, password);
        return await enter(user);
      } catch (e) {
        return reason(e);
      }
    },
    async logout() {
      const drain = queue; // let queued writes land before the session goes
      signedOut();
      await drain.catch(() => undefined);
      await api.auth.logout().catch(() => undefined);
    },
    async refresh() {
      const u = me();
      if (!u || get().status !== 'ready') return;
      const mine = epoch;
      try {
        const data = u.role === 'admin' ? fromSnapshot(u as SessionUser, await api.admin.snapshot()) : fromWorkspace(await api.me.workspace());
        // a write queued meanwhile would be clobbered by the older snapshot; reload after it instead
        if (mine !== epoch) return;
        if (get().pending > 0) {
          resyncNeeded = true;
          return;
        }
        set(data);
      } catch {
        /* offline or signed out: keep the cache; the unauthorized hook handles 401 */
      }
    },

    // ───────── transactions ─────────
    addTransaction(t) {
      const tx: Transaction = { ...t, id: uid('tx'), userId: myId(), createdAt: Date.now() };
      set((s) => ({ transactions: [tx, ...s.transactions] }));
      sync(() => api.transactions.create(tx), (r) => set((s) => ({ transactions: swap(s.transactions, r) })));
      return tx;
    },
    updateTransaction(id, patch) {
      set((s) => ({ transactions: s.transactions.map((t) => (t.id === id ? { ...t, ...patch } : t)) }));
      // undefined fields are dropped by JSON; send explicit clears for optional ones the editor can empty
      const body = { ...patch, ...('notes' in patch && patch.notes === undefined && { notes: '' }) };
      sync(() => api.transactions.update(id, body), (r) => set((s) => ({ transactions: swap(s.transactions, r) })));
    },
    deleteTransactions(ids) {
      if (!ids.length) return;
      const gone = new Set(ids);
      set((s) => ({ transactions: s.transactions.filter((t) => !gone.has(t.id)) }));
      for (let i = 0; i < ids.length; i += 5000) {
        const chunk = ids.slice(i, i + 5000);
        sync(() => api.transactions.remove(chunk));
      }
    },
    restoreTransactions(txs) {
      if (!txs.length) return;
      set((s) => ({ transactions: addMissing(s.transactions, txs) }));
      sync(() => api.transactions.bulk(txs), (r) => set((s) => ({ transactions: r.items.reduce((l, t) => swap(l, t), s.transactions) })));
    },
    importTransactions(rows) {
      const userId = myId();
      const now = Date.now();
      const txs = rows.map((r, i) => ({ ...r, id: uid('tx'), userId, createdAt: now + i }));
      if (!txs.length) return 0;
      set((s) => ({ transactions: [...txs, ...s.transactions] }));
      for (let i = 0; i < txs.length; i += 5000) {
        const chunk = txs.slice(i, i + 5000);
        sync(() => api.transactions.bulk(chunk), (r) => set((s) => ({ transactions: r.items.reduce((l, t) => swap(l, t), s.transactions) })));
      }
      return txs.length;
    },

    // ───────── categories & accounts ─────────
    addCategory(c) {
      const cat: Category = { ...c, id: uid('cat'), userId: myId() };
      set((s) => ({ categories: [...s.categories, cat] }));
      sync(() => api.categories.create(cat), (r) => set((s) => ({ categories: swap(s.categories, r) })));
      return cat;
    },
    updateCategory(id, patch) {
      set((s) => ({ categories: s.categories.map((c) => (c.id === id ? { ...c, ...patch } : c)) }));
      sync(() => api.categories.update(id, patch), (r) => set((s) => ({ categories: swap(s.categories, r) })));
    },
    deleteCategory(id) {
      const s = get();
      const used = s.transactions.some((t) => t.categoryId === id) || s.recurring.some((r) => r.categoryId === id);
      set((st) => ({
        budgets: st.budgets.filter((b) => b.categoryId !== id),
        categories: used ? st.categories.map((c) => (c.id === id ? { ...c, archived: true } : c)) : st.categories.filter((c) => c.id !== id),
      }));
      const local = used ? 'archived' : 'deleted';
      sync(() => api.categories.remove(id), (r) => {
        if (r.result !== local) void get().refresh();
      });
      return local;
    },
    addAccount(a) {
      const acc: Account = { ...a, id: uid('acc'), userId: myId() };
      set((s) => ({ accounts: [...s.accounts, acc] }));
      sync(() => api.accounts.create(acc), (r) => set((s) => ({ accounts: swap(s.accounts, r) })));
      return acc;
    },
    updateAccount(id, patch) {
      set((s) => ({ accounts: s.accounts.map((a) => (a.id === id ? { ...a, ...patch } : a)) }));
      sync(() => api.accounts.update(id, patch), (r) => set((s) => ({ accounts: swap(s.accounts, r) })));
    },
    deleteAccount(id) {
      const s = get();
      const used = s.transactions.some((t) => t.accountId === id || t.toAccountId === id) || s.recurring.some((r) => r.accountId === id);
      set((st) => ({ accounts: used ? st.accounts.map((a) => (a.id === id ? { ...a, archived: true } : a)) : st.accounts.filter((a) => a.id !== id) }));
      const local = used ? 'archived' : 'deleted';
      sync(() => api.accounts.remove(id), (r) => {
        if (r.result !== local) void get().refresh();
      });
      return local;
    },

    // ───────── budgets ─────────
    upsertBudget(b) {
      const userId = myId();
      // one budget per category + period: editing into an occupied slot merges into it, as the server does
      const target = b.id ? get().budgets.find((x) => x.id === b.id) : undefined;
      const existing = target ?? get().budgets.find((x) => x.categoryId === b.categoryId && x.period === b.period);
      const local: Budget = { ...b, id: existing?.id ?? uid('bud'), userId };
      set((s) => ({
        budgets: [
          ...s.budgets.filter((x) => x.id !== local.id && !(x.categoryId === local.categoryId && x.period === local.period)),
          local,
        ],
      }));
      sync(() => api.budgets.upsert({ ...b, id: existing?.id }), (r) =>
        set((s) => ({ budgets: [...s.budgets.filter((x) => x.id !== local.id && x.id !== r.id && !(x.categoryId === r.categoryId && x.period === r.period)), r] })),
      );
    },
    deleteBudget(id) {
      set((s) => ({ budgets: s.budgets.filter((b) => b.id !== id) }));
      sync(() => api.budgets.remove(id));
    },

    // ───────── goals ─────────
    addGoal(g) {
      const goal: Goal = {
        ...g, id: uid('goal'), userId: myId(), createdAt: todayISO(),
        contributions: g.contributions.map((c) => ({ ...c, id: validId(c.id, 'ctb') })),
      };
      set((s) => ({ goals: [...s.goals, goal] }));
      sync(() => api.goals.create(goal), (r) => set((s) => ({ goals: swap(s.goals, r) })));
      return goal;
    },
    updateGoal(id, patch) {
      set((s) => ({ goals: s.goals.map((g) => (g.id === id ? { ...g, ...patch } : g)) }));
      sync(() => api.goals.update(id, patch), (r) => set((s) => ({ goals: swap(s.goals, r) })));
    },
    deleteGoal(id) {
      set((s) => ({ goals: s.goals.filter((g) => g.id !== id) }));
      sync(() => api.goals.remove(id));
    },
    contribute(goalId, c) {
      const ctb = { ...c, id: uid('ctb') };
      set((s) => ({ goals: s.goals.map((g) => (g.id === goalId ? { ...g, contributions: [...g.contributions, ctb] } : g)) }));
      sync(() => api.goals.contribute(goalId, ctb), (r) => set((s) => ({ goals: swap(s.goals, r) })));
    },
    removeContribution(goalId, cid) {
      set((s) => ({ goals: s.goals.map((g) => (g.id === goalId ? { ...g, contributions: g.contributions.filter((c) => c.id !== cid) } : g)) }));
      sync(() => api.goals.uncontribute(goalId, cid), (r) => set((s) => ({ goals: swap(s.goals, r) })));
    },

    // ───────── recurring ─────────
    addRecurring(r) {
      const rec: Recurring = { ...r, id: uid('rec'), userId: myId(), lastPosted: null };
      set((s) => ({ recurring: [...s.recurring, rec] }));
      // the server posts anything already due and returns those transactions
      sync(() => api.recurring.create(rec), (res) =>
        set((s) => ({ recurring: swap(s.recurring, res.recurring), transactions: addMissing(s.transactions, res.transactions) })),
      );
      return rec;
    },
    updateRecurring(id, patch) {
      set((s) => ({ recurring: s.recurring.map((r) => (r.id === id ? { ...r, ...patch } : r)) }));
      sync(() => api.recurring.update(id, patch), (r) => set((s) => ({ recurring: swap(s.recurring, r) })));
    },
    deleteRecurring(id) {
      set((s) => ({
        recurring: s.recurring.filter((r) => r.id !== id),
        // posted transactions stay, unlinked — mirrors the server
        transactions: s.transactions.map((t) => (t.recurringId === id ? (({ recurringId: _, ...rest }) => rest)(t) : t)),
      }));
      sync(() => api.recurring.remove(id));
    },
    postRecurringNow(id) {
      const r = get().recurring.find((x) => x.id === id);
      if (!r) return;
      const date = nextOccurrence(r, r.lastPosted ?? addDays(r.startDate, -1));
      if (r.endDate && date > r.endDate) return;
      const tx: Transaction = {
        id: uid('tx'), userId: myId(), type: r.type, title: r.title, amount: r.amount, date: date > todayISO() ? todayISO() : date,
        categoryId: r.categoryId, accountId: r.accountId, paymentMethod: r.paymentMethod, tags: ['recurring'], recurringId: r.id, createdAt: Date.now(),
      };
      set((s) => ({ transactions: [tx, ...s.transactions], recurring: s.recurring.map((x) => (x.id === id ? { ...x, lastPosted: date } : x)) }));
      sync(() => api.recurring.post(id, tx.id), (res) =>
        set((s) => ({ transactions: swap(s.transactions, res.transaction), recurring: swap(s.recurring, res.recurring) })),
      );
    },
    skipRecurring(id) {
      const r = get().recurring.find((x) => x.id === id);
      if (!r) return;
      const date = nextOccurrence(r, r.lastPosted ?? addDays(r.startDate, -1));
      set((s) => ({ recurring: s.recurring.map((x) => (x.id === id ? { ...x, lastPosted: date } : x)) }));
      sync(() => api.recurring.skip(id), (res) => set((s) => ({ recurring: swap(s.recurring, res) })));
    },

    // ───────── profile & account ─────────
    updateProfile(patch) {
      const id = myId();
      set((s) => ({ users: s.users.map((u) => (u.id === id ? { ...u, ...patch } : u)) }));
      sync(() => api.me.update(patch), (r) => set((s) => ({ users: swap(s.users, r.user) })));
    },
    async resetData(password) {
      try {
        await queue.catch(() => undefined);
        set(fromWorkspace(await api.me.reset(password)));
        return { ok: true };
      } catch (e) {
        return reason(e);
      }
    },
    async importBackup(b) {
      try {
        await queue.catch(() => undefined);
        set(fromWorkspace(await api.me.import(b)));
        return { ok: true };
      } catch (e) {
        return reason(e);
      }
    },
    async deleteAccountForever(password) {
      try {
        await queue.catch(() => undefined);
        await api.me.remove(password);
        signedOut();
        return { ok: true };
      } catch (e) {
        return reason(e);
      }
    },

    // ───────── admin ─────────
    async createUser(u) {
      try {
        await queue.catch(() => undefined);
        const user = await api.admin.createUser(u);
        set((s) => ({ users: swap(s.users, user) }));
        void get().refresh(); // picks up the new account's seeded records and the audit entry
        return { ok: true };
      } catch (e) {
        return reason(e);
      }
    },
    toggleUserStatus(userId) {
      const u = get().users.find((x) => x.id === userId);
      if (!u) return;
      const status = u.status === 'active' ? 'suspended' : 'active';
      set((s) => ({ users: s.users.map((x) => (x.id === userId ? { ...x, status } : x)) }));
      sync(() => api.admin.setStatus(userId, status), () => void get().refresh());
    },
    deleteUser(userId) {
      if (userId === get().sessionUserId) return;
      set((s) => {
        const keep = <T extends { userId: string }>(a: T[]) => a.filter((x) => x.userId !== userId);
        return { users: s.users.filter((x) => x.id !== userId), transactions: keep(s.transactions), accounts: keep(s.accounts), categories: keep(s.categories) };
      });
      sync(() => api.admin.deleteUser(userId), () => void get().refresh());
    },
    adminDeleteTransaction(id) {
      set((s) => ({ transactions: s.transactions.filter((t) => t.id !== id) }));
      sync(() => api.admin.deleteTransaction(id), () => void get().refresh());
    },
    clearAudit() {
      set({ audit: [] });
      sync(() => api.admin.clearAudit(), (r) => set({ audit: r.audit }));
    },
    updatePolicy(defaults) {
      set({ policy: { defaults } });
      sync(() => api.admin.setPolicy(defaults), (r) => {
        set({ policy: r });
        void get().refresh();
      });
    },

    // ───────── debts ─────────
    addDebt(d) {
      const debt: Debt = { ...d, id: uid('debt'), userId: myId(), payments: [] };
      set((s) => ({ debts: [...s.debts, debt] }));
      sync(() => api.debts.create(debt), (r) => set((s) => ({ debts: swap(s.debts, r) })));
      return debt;
    },
    updateDebt(id, patch) {
      set((s) => ({ debts: s.debts.map((d) => (d.id === id ? { ...d, ...patch } : d)) }));
      sync(() => api.debts.update(id, patch), (r) => set((s) => ({ debts: swap(s.debts, r) })));
    },
    deleteDebt(id) {
      set((s) => ({ debts: s.debts.filter((d) => d.id !== id) }));
      sync(() => api.debts.remove(id));
    },
    payDebt(id, p) {
      const d = get().debts.find((x) => x.id === id);
      if (!d) return { interest: 0, principal: 0 };
      const parts = splitPayment(d, p.amount);
      const paymentId = uid('dp');
      set((s) => ({ debts: s.debts.map((x) => (x.id === id ? { ...x, payments: [...x.payments, { id: paymentId, date: p.date, amount: p.amount, ...parts }] } : x)) }));
      let txId: string | undefined;
      let catId: string | undefined;
      if (p.accountId) {
        // log it in the ledger under "Debt payments" (the server creates the category on first use)
        let cat = get().categories.find((c) => c.kind === 'expense' && c.name === 'Debt payments');
        if (!cat) {
          cat = { id: uid('cat'), userId: d.userId, name: 'Debt payments', kind: 'expense', icon: 'landmark', color: CATEGORY_PALETTE[3] };
          set((s) => ({ categories: [...s.categories, cat!] }));
          catId = cat.id;
        }
        const tx: Transaction = {
          id: uid('tx'), userId: d.userId, type: 'expense', title: `${d.name} payment`, amount: p.amount, date: p.date, categoryId: cat.id,
          accountId: p.accountId, paymentMethod: 'bank', tags: ['debt'], createdAt: Date.now(),
        };
        txId = tx.id;
        set((s) => ({ transactions: [tx, ...s.transactions] }));
      }
      sync(() => api.debts.pay(id, { id: paymentId, ...p, transactionId: txId, categoryId: catId }), (r) =>
        set((s) => ({
          debts: swap(s.debts, r.debt),
          categories: r.category ? swap(s.categories, r.category, catId ?? r.category.id) : s.categories,
          transactions: r.transaction ? swap(s.transactions, r.transaction) : s.transactions,
        })),
      );
      return parts;
    },
    removeDebtPayment(debtId, paymentId) {
      set((s) => ({ debts: s.debts.map((d) => (d.id === debtId ? { ...d, payments: d.payments.filter((p) => p.id !== paymentId) } : d)) }));
      sync(() => api.debts.unpay(debtId, paymentId), (r) => set((s) => ({ debts: swap(s.debts, r) })));
    },

    // ───────── split groups ─────────
    addGroup(g) {
      const grp: SplitGroup = { ...g, id: uid('grp'), userId: myId(), expenses: [], settlements: [], createdAt: todayISO() };
      set((s) => ({ splitGroups: [...s.splitGroups, grp] }));
      sync(() => api.split.create(grp), (r) => set((s) => ({ splitGroups: swap(s.splitGroups, r) })));
      return grp;
    },
    deleteGroup(id) {
      set((s) => ({ splitGroups: s.splitGroups.filter((g) => g.id !== id) }));
      sync(() => api.split.remove(id));
    },
    addSplitExpense(groupId, e) {
      const exp = { ...e, id: uid('se') };
      set((s) => ({ splitGroups: s.splitGroups.map((g) => (g.id === groupId ? { ...g, expenses: [exp, ...g.expenses] } : g)) }));
      sync(() => api.split.addExpense(groupId, exp), (r) => set((s) => ({ splitGroups: swap(s.splitGroups, r) })));
    },
    deleteSplitExpense(groupId, expenseId) {
      set((s) => ({ splitGroups: s.splitGroups.map((g) => (g.id === groupId ? { ...g, expenses: g.expenses.filter((e) => e.id !== expenseId) } : g)) }));
      sync(() => api.split.removeExpense(groupId, expenseId), (r) => set((s) => ({ splitGroups: swap(s.splitGroups, r) })));
    },
    settle(groupId, st) {
      const settlement = { ...st, id: uid('st') };
      set((s) => ({ splitGroups: s.splitGroups.map((g) => (g.id === groupId ? { ...g, settlements: [settlement, ...g.settlements] } : g)) }));
      sync(() => api.split.settle(groupId, settlement), (r) => set((s) => ({ splitGroups: swap(s.splitGroups, r) })));
    },

    // ───────── tax ─────────
    saveTaxProfile(p) {
      const userId = myId();
      set((s) => ({ taxProfiles: [...s.taxProfiles.filter((t) => t.userId !== userId), { ...p, userId }] }));
      sync(() => api.tax.save(p), (r) => set((s) => ({ taxProfiles: [...s.taxProfiles.filter((t) => t.userId !== userId), r] })));
    },

    pushEvent(n) {
      set((s) => ({ events: [{ ...n, id: uid('evt'), at: Date.now() }, ...s.events].slice(0, 50) }));
    },
  };
});

// An expired or revoked session anywhere drops the app back to the sign-in screen.
setUnauthorizedHandler(() => {
  const s = useFinance.getState();
  if (s.status !== 'ready') return;
  void s.logout();
  useUI.getState().toast({ tone: 'warning', title: 'Signed out', body: 'Your session ended. Sign in again to continue.' });
});

// Coming back to the tab after a while: pick up changes from other devices and newly due recurring items.
const STALE_MS = 60_000;
let lastFocusRefresh = Date.now();
if (typeof document !== 'undefined')
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible' || Date.now() - lastFocusRefresh < STALE_MS) return;
    lastFocusRefresh = Date.now();
    void useFinance.getState().refresh();
  });
