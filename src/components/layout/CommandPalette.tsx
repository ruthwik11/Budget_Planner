import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router';
import { AnimatePresence, motion } from 'framer-motion';
import { ArrowUpRight, Moon, Plus, Search, X } from 'lucide-react';
import { useUI } from '@/store/ui';
import { useCurrentUser, useUserData } from '@/hooks/useData';
import { useMoney } from '@/hooks/useMoney';
import { useDebounced } from '@/hooks/useMisc';
import { ADMIN_NAV, SETTINGS_ITEM, USER_NAV } from './nav';
import { useThemeToggle } from './AppShell';
import { CategoryGlyph } from '@/components/ui/Icon';
import { cn } from '@/utils/cn';
import { formatDate } from '@/utils/dates';
import { EASE } from '@/constants/motion';

interface Cmd {
  id: string;
  group: string;
  label: string;
  hint?: string;
  icon: React.ReactNode;
  run: () => void;
}

/** ⌘K — jump anywhere, run actions, search transactions (debounced). */
export function CommandPalette() {
  const open = useUI((s) => s.palette);
  const setOpen = useUI((s) => s.setPalette);
  const openTx = useUI((s) => s.openTxEditor);
  const openDetail = useUI((s) => s.openTxDetail);
  const navigate = useNavigate();
  const user = useCurrentUser();
  const { txs, catMap } = useUserData();
  const { fmt } = useMoney();
  const { toggle } = useThemeToggle();
  const [q, setQ] = useState('');
  const dq = useDebounced(q, 120);
  const [idx, setIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (open) {
      setQ('');
      setIdx(0);
      setTimeout(() => inputRef.current?.focus(), 30);
    }
  }, [open]);

  const cmds = useMemo<Cmd[]>(() => {
    const close = () => setOpen(false);
    const nav = (user?.role === 'admin' ? ADMIN_NAV : USER_NAV).flatMap((g) => g.items).concat(SETTINGS_ITEM);
    const base: Cmd[] = [
      ...(user?.role === 'user'
        ? [
            { id: 'new-exp', group: 'Actions', label: 'New expense', hint: 'N', icon: <Plus size={15} />, run: () => { close(); openTx({ draft: { type: 'expense' } }); } },
            { id: 'new-inc', group: 'Actions', label: 'New income', icon: <Plus size={15} />, run: () => { close(); openTx({ draft: { type: 'income' } }); } },
            { id: 'new-xfer', group: 'Actions', label: 'New transfer', icon: <Plus size={15} />, run: () => { close(); openTx({ draft: { type: 'transfer' } }); } },
          ]
        : []),
      { id: 'theme', group: 'Actions', label: 'Toggle theme', icon: <Moon size={15} />, run: () => { toggle(); close(); } },
      ...nav.map((n) => ({ id: n.to, group: 'Go to', label: n.label, icon: <n.icon size={15} />, run: () => { close(); navigate(n.to); } })),
    ];
    const s = dq.trim().toLowerCase();
    if (!s) return base;
    const matchesBase = base.filter((c) => c.label.toLowerCase().includes(s));
    const txHits =
      user?.role === 'user'
        ? txs
            .filter((t) => t.title.toLowerCase().includes(s) || (t.categoryId && catMap.get(t.categoryId)?.name.toLowerCase().includes(s)) || t.tags.some((g) => g.includes(s)))
            .slice(0, 8)
            .map<Cmd>((t) => {
              const c = t.categoryId ? catMap.get(t.categoryId) : undefined;
              return {
                id: t.id, group: 'Transactions', label: t.title,
                hint: `${formatDate(t.date, 'DD MMM YYYY')} · ${t.type === 'income' ? '+' : t.type === 'expense' ? '−' : ''}${fmt(t.amount)}`,
                icon: <CategoryGlyph icon={c?.icon ?? 'wallet'} color={c?.color ?? 'var(--info)'} size={22} />,
                run: () => { close(); openDetail(t.id); },
              };
            })
        : [];
    return [...matchesBase, ...txHits];
  }, [dq, txs, catMap, fmt, user?.role, navigate, openTx, openDetail, setOpen, toggle]);

  useEffect(() => setIdx(0), [dq]);
  useEffect(() => {
    listRef.current?.querySelector(`[data-i="${idx}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [idx]);

  const groups = cmds.reduce<Record<string, (Cmd & { i: number })[]>>((g, c, i) => {
    (g[c.group] ??= []).push({ ...c, i });
    return g;
  }, {});

  const sel = cmds[idx];

  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div
          role="dialog"
          aria-modal="true"
          aria-label="Command palette"
          data-lenis-prevent
          className="rail fixed inset-0 z-[85] flex flex-col !rounded-none !border-0"
          initial={{ clipPath: 'circle(0% at 88% 3%)' }}
          animate={{ clipPath: 'circle(150% at 88% 3%)', transition: { duration: 0.7, ease: [0.7, 0, 0.2, 1] } }}
          exit={{ clipPath: 'circle(0% at 88% 3%)', transition: { duration: 0.45, ease: [0.7, 0, 0.3, 1] } }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') setOpen(false);
            if (e.key === 'ArrowDown') { e.preventDefault(); setIdx((i) => Math.min(cmds.length - 1, i + 1)); }
            if (e.key === 'ArrowUp') { e.preventDefault(); setIdx((i) => Math.max(0, i - 1)); }
            if (e.key === 'Enter') { e.preventDefault(); cmds[idx]?.run(); }
            if (e.key === 'Tab') e.preventDefault();
          }}
        >
          <div className="mx-auto flex w-full max-w-[1180px] flex-1 flex-col overflow-hidden px-5 pt-5 md:px-10 md:pt-8">
            <div className="flex items-center justify-between">
              <span className="rail-group">Search · Jump · Do</span>
              <button
                onClick={() => setOpen(false)}
                className="group flex items-center gap-2 rounded-full border border-[var(--rail-line)] py-1 pl-3 pr-1 text-xs text-[var(--rail-fg-2)] transition-colors hover:border-[var(--rail-fg)] hover:text-[var(--rail-fg)]"
              >
                Close
                <span className="grid size-6 place-items-center rounded-full bg-[rgb(255_235_175/0.1)] transition-transform duration-500 ease-[var(--ease-pop)] group-hover:rotate-90">
                  <X size={13} />
                </span>
              </button>
            </div>

            <motion.div
              className="mt-6 flex items-center gap-4 border-b border-[var(--rail-line)] pb-3 md:mt-10"
              initial={{ y: 30, opacity: 0 }}
              animate={{ y: 0, opacity: 1, transition: { delay: 0.25, duration: 0.6, ease: EASE.outQuint } }}
            >
              <Search className="size-7 shrink-0 text-[var(--rail-fg-3)] md:size-10" strokeWidth={1.4} />
              <input
                ref={inputRef}
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Where to?"
                aria-label="Search transactions, pages and actions"
                role="combobox"
                aria-expanded
                aria-controls="cmd-list"
                aria-activedescendant={cmds[idx] ? `cmd-${idx}` : undefined}
                className="min-w-0 flex-1 bg-transparent font-serif text-[clamp(2.4rem,7vw,5.5rem)] leading-[1.05] tracking-[-0.02em] text-[var(--rail-fg)] outline-none placeholder:italic placeholder:text-[var(--rail-fg-3)]"
              />
              <span className="hidden font-mono text-xs text-[var(--rail-fg-3)] md:block">{cmds.length} results</span>
            </motion.div>

            <div className="mt-4 grid min-h-0 flex-1 gap-8 lg:grid-cols-[1fr_340px]">
              <div ref={listRef} id="cmd-list" role="listbox" className="min-h-0 overflow-y-auto pb-6 [scrollbar-width:none]">
                {cmds.length === 0 && <p className="py-16 font-serif text-3xl italic text-[var(--rail-fg-2)]">Nothing matches “{q}”.</p>}
                {Object.entries(groups).map(([g, items]) => (
                  <div key={g} className="mt-4 first:mt-0">
                    <div className="rail-group mb-1 flex items-center gap-3">
                      {g}
                      <span className="h-px flex-1 bg-[var(--rail-line)]" />
                      {String(items.length).padStart(2, '0')}
                    </div>
                    {items.map((c, k) => (
                      <motion.button
                        key={c.id}
                        id={`cmd-${c.i}`}
                        data-i={c.i}
                        role="option"
                        aria-selected={idx === c.i}
                        onMouseMove={() => setIdx(c.i)}
                        onClick={c.run}
                        initial={{ opacity: 0, y: 14 }}
                        animate={{ opacity: 1, y: 0, transition: { delay: 0.3 + Math.min(k, 8) * 0.03, duration: 0.5, ease: EASE.outQuint } }}
                        className={cn(
                          'relative flex w-full items-center gap-4 border-b border-[var(--rail-line)] py-2.5 text-left transition-colors md:py-3',
                          idx === c.i ? 'text-[var(--rail-fg)]' : 'text-[var(--rail-fg-2)]',
                        )}
                      >
                        <span className="w-6 shrink-0 font-mono text-[10px] text-[var(--rail-fg-3)]">{String(c.i + 1).padStart(2, '0')}</span>
                        <span className="shrink-0 opacity-80">{c.icon}</span>
                        <span
                          className={cn(
                            'flex-1 truncate text-lg transition-[transform,font-style] duration-300 ease-[var(--ease-out-quint)] md:text-2xl',
                            idx === c.i && 'translate-x-2 font-serif italic',
                          )}
                        >
                          {c.label}
                        </span>
                        {c.hint && <span className="hidden shrink-0 font-mono text-xs text-[var(--rail-fg-3)] sm:block">{c.hint}</span>}
                        <ArrowUpRight size={18} className={cn('shrink-0 transition-[opacity,transform] duration-300', idx === c.i ? 'opacity-100' : '-translate-x-2 opacity-0')} />
                      </motion.button>
                    ))}
                  </div>
                ))}
              </div>

              {/* preview of the highlighted result */}
              <aside className="hidden flex-col justify-between rounded-[22px] border border-[var(--rail-line)] bg-[rgb(255_235_175/0.05)] p-6 lg:flex" aria-hidden>
                <AnimatePresence mode="wait" initial={false}>
                  {sel && (
                    <motion.div
                      key={sel.id}
                      initial={{ opacity: 0, y: 16, filter: 'blur(6px)' }}
                      animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
                      exit={{ opacity: 0, y: -10, filter: 'blur(4px)' }}
                      transition={{ duration: 0.3, ease: EASE.outQuint }}
                    >
                      <span className="rail-group">{sel.group}</span>
                      <div className="mt-6 grid size-16 place-items-center rounded-[18px] bg-[var(--rail-fg)] text-[var(--rail-ink)] [&_svg]:size-7">{sel.icon}</div>
                      <p className="mt-6 font-serif text-[2.6rem] leading-[1] tracking-[-0.02em]">{sel.label}</p>
                      {sel.hint && <p className="mt-3 font-mono text-xs text-[var(--rail-fg-2)]">{sel.hint}</p>}
                    </motion.div>
                  )}
                </AnimatePresence>
                <div className="font-serif text-[7rem] italic leading-[0.8] tracking-[-0.05em] [-webkit-text-fill-color:transparent] [-webkit-text-stroke:1px_rgb(255_235_175/0.25)]">
                  {String(idx + 1).padStart(2, '0')}
                </div>
              </aside>
            </div>
          </div>

          <div className="border-t border-[var(--rail-line)]">
            <div className="mx-auto flex max-w-[1180px] items-center gap-5 px-5 py-3 font-mono text-[10px] uppercase tracking-[0.16em] text-[var(--rail-fg-3)] md:px-10">
              <span>↑ ↓ move</span>
              <span>↵ open</span>
              <span>esc close</span>
              <span className="ml-auto hidden sm:block">Cadence · money, in rhythm</span>
            </div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}
