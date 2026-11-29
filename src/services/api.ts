/**
 * The only module that talks to the server. Web sessions ride on an httpOnly cookie the page can't
 * read; every request carries `X-Requested-With` (the server's CSRF check) and the browser's time
 * zone, so the server posts recurring items on the user's calendar day.
 */
import type {
  Account, AuditLog, Budget, Category, Debt, Goal, Recurring, SplitGroup, TaxProfile, Transaction, User,
} from '@/types';
import type { Backup } from '@/schemas/api';
import type { CurrencyCode } from '@/utils/money';

export type SessionUser = User & { currency: CurrencyCode };

export interface Workspace {
  user: SessionUser;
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

export interface AdminSnapshot {
  users: SessionUser[];
  accounts: Account[];
  categories: Category[];
  transactions: Transaction[];
  audit: AuditLog[];
  policy: { defaults: Record<string, number> };
}

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message);
  }
  /** The field a validation error points at ("title: Required" → "title"), if any. */
  get field() {
    return this.code === 'validation' ? (this.message.match(/^([\w.]+): /)?.[1] ?? null) : null;
  }
  /** The message without its field prefix, for showing under an input. */
  get detail() {
    return this.message.replace(/^[\w.]+: /, '');
  }
}

const BASE = `${(import.meta.env.VITE_API_URL ?? '').replace(/\/$/, '')}/api`;
const TIMEOUT_MS = 20_000;
const timeZone = (() => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch {
    return 'UTC';
  }
})();

/** Called on any 401 from an authenticated endpoint, so the app can drop back to the sign-in screen. */
let onUnauthorized: (() => void) | null = null;
export const setUnauthorizedHandler = (fn: (() => void) | null) => {
  onUnauthorized = fn;
};

async function request<T>(method: string, path: string, body?: unknown, timeoutMs = TIMEOUT_MS): Promise<T> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  let res: Response;
  try {
    res = await fetch(BASE + path, {
      method,
      credentials: 'include',
      signal: ctrl.signal,
      headers: {
        'X-Requested-With': 'cadence',
        'X-Timezone': timeZone,
        ...(body !== undefined && { 'Content-Type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch (e) {
    throw ctrl.signal.aborted
      ? new ApiError(0, 'timeout', 'The server took too long to answer.')
      : new ApiError(0, 'network', 'Can’t reach the server. Check your connection.');
  } finally {
    clearTimeout(timer);
  }
  if (res.status === 204) return undefined as T;
  let json: { error?: { code: string; message: string } } | undefined;
  try {
    json = await res.json();
  } catch {
    json = undefined;
  }
  if (!res.ok) {
    if (res.status === 401 && !path.startsWith('/auth/')) onUnauthorized?.();
    throw new ApiError(res.status, json?.error?.code ?? 'internal', json?.error?.message ?? `Request failed (${res.status}).`);
  }
  return json as T;
}

const get = <T>(p: string) => request<T>('GET', p);
const post = <T>(p: string, b: unknown = {}, timeout?: number) => request<T>('POST', p, b, timeout);
const patch = <T>(p: string, b: unknown) => request<T>('PATCH', p, b);
const put = <T>(p: string, b: unknown) => request<T>('PUT', p, b);
const del = <T = void>(p: string, b?: unknown) => request<T>('DELETE', p, b);
const id = (s: string) => encodeURIComponent(s);

export const api = {
  auth: {
    session: () => get<{ user: SessionUser | null }>('/auth/session'),
    login: (username: string, password: string) => post<{ user: SessionUser }>('/auth/login', { username, password }),
    register: (name: string, username: string, password: string) => post<{ user: SessionUser }>('/auth/register', { name, username, password }),
    logout: () => post<void>('/auth/logout', undefined),
    changePassword: (current: string, next: string) => post<void>('/auth/password', { current, next }),
  },
  me: {
    workspace: () => get<Workspace>('/me/workspace'),
    update: (p: { name?: string; currency?: CurrencyCode }) => patch<{ user: SessionUser }>('/me', p),
    export: () => get<Backup>('/me/export'),
    import: (b: Backup) => post<Workspace>('/me/import', b, 120_000),
    reset: (password: string) => post<Workspace>('/me/reset', { password }),
    remove: (password: string) => del('/me', { password }),
  },
  accounts: {
    create: (a: Partial<Account>) => post<Account>('/accounts', a),
    update: (i: string, p: Partial<Account>) => patch<Account>(`/accounts/${id(i)}`, p),
    remove: (i: string) => del<{ result: 'deleted' | 'archived' }>(`/accounts/${id(i)}`),
  },
  categories: {
    create: (c: Partial<Category>) => post<Category>('/categories', c),
    update: (i: string, p: Partial<Category>) => patch<Category>(`/categories/${id(i)}`, p),
    remove: (i: string) => del<{ result: 'deleted' | 'archived' }>(`/categories/${id(i)}`),
  },
  transactions: {
    create: (t: Partial<Transaction>) => post<Transaction>('/transactions', t),
    bulk: (items: Partial<Transaction>[]) => post<{ items: Transaction[] }>('/transactions/bulk', { items }, 120_000),
    update: (i: string, p: Partial<Transaction>) => patch<Transaction>(`/transactions/${id(i)}`, p),
    remove: (ids: string[]) => post<{ deleted: number }>('/transactions/delete', { ids }),
  },
  budgets: {
    upsert: (b: Partial<Budget>) => put<Budget>('/budgets', b),
    remove: (i: string) => del(`/budgets/${id(i)}`),
  },
  goals: {
    create: (g: Partial<Goal>) => post<Goal>('/goals', g),
    update: (i: string, p: Partial<Goal>) => patch<Goal>(`/goals/${id(i)}`, p),
    remove: (i: string) => del(`/goals/${id(i)}`),
    contribute: (i: string, c: object) => post<Goal>(`/goals/${id(i)}/contributions`, c),
    uncontribute: (i: string, c: string) => del<Goal>(`/goals/${id(i)}/contributions/${id(c)}`),
  },
  recurring: {
    create: (r: Partial<Recurring>) => post<{ recurring: Recurring; transactions: Transaction[] }>('/recurring', r),
    update: (i: string, p: Partial<Recurring>) => patch<Recurring>(`/recurring/${id(i)}`, p),
    remove: (i: string) => del(`/recurring/${id(i)}`),
    post: (i: string, transactionId: string) => post<{ transaction: Transaction; recurring: Recurring }>(`/recurring/${id(i)}/post`, { transactionId }),
    skip: (i: string) => post<Recurring>(`/recurring/${id(i)}/skip`),
  },
  debts: {
    create: (d: Partial<Debt>) => post<Debt>('/debts', d),
    update: (i: string, p: Partial<Debt>) => patch<Debt>(`/debts/${id(i)}`, p),
    remove: (i: string) => del(`/debts/${id(i)}`),
    pay: (i: string, p: object) =>
      post<{ debt: Debt; interest: number; principal: number; category: Category | null; transaction: Transaction | null }>(`/debts/${id(i)}/payments`, p),
    unpay: (i: string, p: string) => del<Debt>(`/debts/${id(i)}/payments/${id(p)}`),
  },
  split: {
    create: (g: Partial<SplitGroup>) => post<SplitGroup>('/split-groups', g),
    remove: (i: string) => del(`/split-groups/${id(i)}`),
    addExpense: (i: string, e: object) => post<SplitGroup>(`/split-groups/${id(i)}/expenses`, e),
    removeExpense: (i: string, e: string) => del<SplitGroup>(`/split-groups/${id(i)}/expenses/${id(e)}`),
    settle: (i: string, s: object) => post<SplitGroup>(`/split-groups/${id(i)}/settlements`, s),
  },
  tax: {
    save: (t: Omit<TaxProfile, 'userId'>) => put<TaxProfile>('/tax-profile', t),
  },
  admin: {
    snapshot: () => get<AdminSnapshot>('/admin/snapshot'),
    createUser: (u: { name: string; username: string; password: string; role: 'user' | 'admin' }) => post<SessionUser>('/admin/users', u),
    setStatus: (i: string, status: 'active' | 'suspended') => patch<SessionUser>(`/admin/users/${id(i)}`, { status }),
    deleteUser: (i: string) => del(`/admin/users/${id(i)}`),
    deleteTransaction: (i: string) => del(`/admin/transactions/${id(i)}`),
    clearAudit: () => del<{ audit: AuditLog[] }>('/admin/audit'),
    setPolicy: (defaults: Record<string, number>) => put<{ defaults: Record<string, number> }>('/admin/policy', { defaults }),
  },
};
