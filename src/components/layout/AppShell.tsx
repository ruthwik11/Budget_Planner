import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { reducedMotionNow } from '@/hooks/useMotionPrefs';
import { NavLink, useLocation, useNavigate } from 'react-router';
import { AnimatePresence, LayoutGroup, motion } from 'framer-motion';
import { ArrowUp, ArrowUpRight, Bell, Command, Eye, EyeOff, LogOut, Menu as MenuIcon, Moon, PanelLeftClose, PanelLeftOpen, Plus, Search, Sun, X } from 'lucide-react';
import { ADMIN_NAV, PAGE_TITLES, SETTINGS_ITEM, USER_NAV, navIndex, type NavItem } from './nav';
import { Glyph, Wordmark } from './Wordmark';
import { WordMarquee } from '@/components/fx/Editorial';
import { scrollToElement } from '@/components/animations/Cinematic';
import { Scramble } from '@/components/fx/Scramble';
import { Button, IconButton } from '@/components/ui/Button';
import { HoldButton } from '@/components/ui/HoldButton';
import { Kbd } from '@/components/ui/Controls';
import { useCurrentUser } from '@/hooks/useData';
import { useNotifications } from '@/hooks/useNotifications';
import { useHotkey } from '@/hooks/useMisc';
import { useFinance } from '@/store/finance';
import { usePrefs } from '@/store/prefs';
import { useUI } from '@/store/ui';
import { useSpotlight } from '@/components/fx/Interactions';
import { cn } from '@/utils/cn';
import { EASE } from '@/constants/motion';

function initials(name: string) {
  return name.split(/\s+/).map((n) => n[0]).join('').slice(0, 2).toUpperCase();
}

export function useThemeToggle() {
  const theme = usePrefs((s) => s.theme);
  const set = usePrefs((s) => s.set);
  const resolved = theme === 'system' ? (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark') : theme;
  /**
   * Theme switch as a circular reveal (View Transitions API): the new theme grows out of the
   * clicked point, or the top-right corner for keyboard use. Falls back to an instant swap.
   */
  const toggle = (origin?: { clientX: number; clientY: number }) => {
    const next = resolved === 'dark' ? 'light' : 'dark';
    const apply = () => {
      flushSync(() => set({ theme: next }));
      document.documentElement.dataset.theme = next;
    };
    const doc = document as Document & { startViewTransition?: (cb: () => void) => { ready: Promise<void> } };
    if (!doc.startViewTransition || reducedMotionNow()) return apply();
    const x = origin && origin.clientX ? origin.clientX : innerWidth - 80;
    const y = origin && origin.clientY ? origin.clientY : 32;
    const r = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
    doc.startViewTransition(apply).ready.then(() => {
      document.documentElement.animate(
        { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${r}px at ${x}px ${y}px)`] },
        { duration: 750, easing: 'cubic-bezier(.7,0,.2,1)', pseudoElement: '::view-transition-new(root)' },
      );
    }).catch(() => {});
  };
  return { resolved, toggle };
}

// ───────────────────────── sidebar ─────────────────────────

let railIntroPlayed = false;

function isActivePath(to: string, pathname: string) {
  if (to === '/' || to === '/admin') return pathname === to;
  return pathname === to || pathname.startsWith(to + '/');
}

type Tip = { label: string; top: number; left: number } | null;

function RailRow({
  item, index, collapsed, onNavigate, onHover, onTip, intro, delay,
}: {
  item: NavItem;
  index: number;
  collapsed: boolean;
  onNavigate?: () => void;
  onHover: (i: number | null) => void;
  onTip: (t: Tip) => void;
  intro: boolean;
  delay: number;
}) {
  const Icon = item.icon;
  const num = String(index).padStart(2, '0');
  return (
    <motion.div
      initial={intro ? { opacity: 0, y: 10 } : false}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.6, delay, ease: [0.22, 1, 0.36, 1] }}
    >
      <NavLink
        to={item.to}
        end={item.to === '/' || item.to === '/admin'}
        onClick={onNavigate}
        aria-label={collapsed ? item.label : undefined}
        onPointerEnter={(e) => {
          onHover(index);
          if (collapsed) {
            const r = e.currentTarget.getBoundingClientRect();
            onTip({ label: item.label, top: r.top + r.height / 2, left: r.right + 14 });
          }
        }}
        onPointerLeave={() => onTip(null)}
        onFocus={() => onHover(index)}
        className={cn('rail-row', collapsed ? 'mx-auto w-12 justify-center' : 'gap-3 px-3')}
      >
        {({ isActive }) => (
          <>
            <span className="rail-wash" aria-hidden />
            {isActive && (
              <motion.span
                layoutId="rail-active"
                transition={{ type: 'spring', stiffness: 380, damping: 32, mass: 0.9 }}
                className="absolute inset-0 -z-1 rounded-[12px] bg-[var(--rail-fg)] shadow-[0_10px_24px_-12px_rgb(0_0_0/0.55)]"
                aria-hidden
              />
            )}
            {!collapsed && <span className="rail-num w-5 shrink-0">{num}</span>}
            <Icon size={collapsed ? 18 : 16} strokeWidth={isActive ? 2.1 : 1.7} className="shrink-0" />
            {!collapsed && (
              <>
                <span className="rail-label flex-1 truncate text-[13.5px]">{item.label}</span>
                {item.badge && <span className="rail-badge rounded-full px-1.5 py-px font-mono text-[9px] font-semibold uppercase tracking-wider">{item.badge}</span>}
                <ArrowUpRight size={14} className="rail-arrow shrink-0" aria-hidden />
              </>
            )}
            {collapsed && item.badge && <span className="absolute right-1.5 top-1.5 size-1.5 rounded-full bg-[var(--rail-fg)]" aria-hidden />}
          </>
        )}
      </NavLink>
    </motion.div>
  );
}

/**
 * The Rail: a floating deep-moonstone slab laid out like the index of a printed annual report.
 * Rows are numbered; a vanilla slab springs to the current page and its label switches to the serif
 * italic; hovering washes a row in from the left; a giant outlined numeral in the corner rolls to
 * whichever row you are pointing at. Folds down to an icon rail with floating name tags.
 */
function SidebarContent({ onNavigate, collapsible = false }: { onNavigate?: () => void; collapsible?: boolean }) {
  const user = useCurrentUser();
  const logout = useFinance((s) => s.logout);
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const storedCollapsed = usePrefs((s) => s.navCollapsed);
  const setPrefs = usePrefs((s) => s.set);
  const collapsed = collapsible && storedCollapsed;
  const groups = user?.role === 'admin' ? ADMIN_NAV : USER_NAV;
  const settings = user?.role === 'admin' ? { ...SETTINGS_ITEM, to: '/admin/settings' } : SETTINGS_ITEM;
  const [hovered, setHovered] = useState<number | null>(null);
  const [tip, setTip] = useState<Tip>(null);
  const [intro] = useState(() => !railIntroPlayed);
  useEffect(() => {
    railIntroPlayed = true;
  }, []);

  const flat = [...groups.flatMap((g) => g.items), settings];
  const activeIdx = flat.findIndex((it) => isActivePath(it.to, pathname)) + 1;
  const shown = hovered ?? (activeIdx || 1);
  let n = 0;

  return (
    <div className="relative flex h-full flex-col" onPointerLeave={() => setHovered(null)}>
      {/* giant rolling index numeral */}
      {!collapsed && (
        <div className="rail-numeral" aria-hidden>
          <AnimatePresence mode="popLayout" initial={false}>
            <motion.span
              key={shown}
              className="block"
              initial={{ y: '45%', opacity: 0, filter: 'blur(6px)' }}
              animate={{ y: 0, opacity: 1, filter: 'blur(0px)' }}
              exit={{ y: '-45%', opacity: 0, filter: 'blur(6px)' }}
              transition={{ duration: 0.55, ease: [0.22, 1, 0.36, 1] }}
            >
              {String(shown).padStart(2, '0')}
            </motion.span>
          </AnimatePresence>
        </div>
      )}

      <div className={cn('flex h-[68px] shrink-0 items-center', collapsed ? 'justify-center' : 'justify-between pl-5 pr-3')}>
        <NavLink to={user?.role === 'admin' ? '/admin' : '/'} onClick={onNavigate} aria-label="Cadence home">
          {collapsed ? <Glyph size={28} live /> : <Wordmark size={20} live />}
        </NavLink>
        {collapsible && !collapsed && (
          <IconButton label="Collapse sidebar" size="sm" onClick={() => setPrefs({ navCollapsed: true })}>
            <PanelLeftClose size={15} />
          </IconButton>
        )}
      </div>
      {collapsible && collapsed && (
        <div className="-mt-2 mb-1 flex justify-center">
          <IconButton label="Expand sidebar" size="sm" onClick={() => setPrefs({ navCollapsed: false })}>
            <PanelLeftOpen size={15} />
          </IconButton>
        </div>
      )}

      <LayoutGroup id="rail">
        <nav aria-label="Primary" className={cn('flex-1 overflow-y-auto overflow-x-hidden pb-4', collapsed ? 'px-2' : 'px-3')} data-lenis-prevent>
          {groups.map((g, gi) => (
            <div key={g.label} className={cn(gi === 0 ? 'mt-1' : 'mt-5')}>
              {collapsed ? (
                gi > 0 && <div className="mx-auto mb-3 h-px w-8 bg-[var(--rail-line)]" aria-hidden />
              ) : (
                <div className="flex items-center gap-2 px-3 pb-2">
                  <Scramble text={g.label} delay={intro ? 250 + gi * 180 : 0} className="rail-group" />
                  <motion.span
                    aria-hidden
                    className="h-px flex-1 origin-left bg-[var(--rail-line)]"
                    initial={intro ? { scaleX: 0 } : false}
                    animate={{ scaleX: 1 }}
                    transition={{ duration: 1, delay: 0.3 + gi * 0.15, ease: [0.22, 1, 0.36, 1] }}
                  />
                  <span className="rail-group tabular-nums">{String(g.items.length).padStart(2, '0')}</span>
                </div>
              )}
              <div className="flex flex-col gap-0.5">
                {g.items.map((it) => {
                  const i = ++n;
                  return (
                    <RailRow key={it.to} item={it} index={i} collapsed={collapsed} onNavigate={onNavigate} onHover={setHovered} onTip={setTip} intro={intro} delay={0.12 + i * 0.03} />
                  );
                })}
              </div>
            </div>
          ))}
          <div className={cn('mt-5 border-t border-[var(--rail-line)] pt-3', collapsed && 'mx-2')}>
            <RailRow item={settings} index={++n} collapsed={collapsed} onNavigate={onNavigate} onHover={setHovered} onTip={setTip} intro={intro} delay={0.12 + n * 0.03} />
          </div>
        </nav>
      </LayoutGroup>

      {user && (
        <motion.div
          initial={intro ? { opacity: 0, y: 16 } : false}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.7, delay: 0.6, ease: [0.22, 1, 0.36, 1] }}
          className={cn('m-3 flex items-center gap-3 rounded-[16px] border border-[var(--rail-line)] bg-[rgb(255_235_175/0.06)] p-2', collapsed && 'flex-col gap-2 p-1.5')}
        >
          <div className="relative grid size-9 shrink-0 place-items-center rounded-[11px] bg-[var(--rail-fg)] font-serif text-[17px] italic text-[var(--rail-ink)]" title={collapsed ? user.name : undefined}>
            {initials(user.name)}
            <span className="absolute -bottom-0.5 -right-0.5 size-2.5 rounded-full border-2 border-[var(--rail-deep)] bg-pos" aria-hidden />
          </div>
          {!collapsed && (
            <div className="min-w-0 flex-1 leading-tight">
              <div className="truncate text-[13px] font-medium">{user.name}</div>
              <div className="truncate font-mono text-[10px] text-[var(--rail-fg-3)]">{user.role === 'admin' ? `admin · @${user.username}` : `@${user.username}`}</div>
            </div>
          )}
          <HoldButton
            label="Sign out"
            className="text-[var(--rail-fg-2)] hover:text-[var(--rail-fg)]"
            onConfirm={() => {
              logout();
              navigate('/login');
            }}
          >
            <LogOut size={15} />
          </HoldButton>
        </motion.div>
      )}

      {createPortal(
        <AnimatePresence>
          {tip && (
            <motion.div
              key={tip.label}
              className="rail-tip"
              style={{ top: tip.top, left: tip.left, y: '-50%' }}
              initial={{ opacity: 0, x: -8, scale: 0.92 }}
              animate={{ opacity: 1, x: 0, scale: 1 }}
              exit={{ opacity: 0, x: -4, transition: { duration: 0.12 } }}
              transition={{ type: 'spring', stiffness: 600, damping: 30 }}
              aria-hidden
            >
              {tip.label}
            </motion.div>
          )}
        </AnimatePresence>,
        document.body,
      )}
    </div>
  );
}

// ───────────────────────── top bar ─────────────────────────

/** Hide while scrolling down past the fold, return on any scroll up. */
function useHideOnScroll() {
  const [hidden, setHidden] = useState(false);
  const { pathname } = useLocation();
  useEffect(() => setHidden(false), [pathname]);
  useEffect(() => {
    // Clamp to the real scroll range: iOS's elastic bounce past either end would otherwise read as
    // a scroll back the other way and pop the header in and out (a visible flicker on phones).
    const pos = () => Math.min(Math.max(scrollY, 0), Math.max(0, document.documentElement.scrollHeight - innerHeight));
    let last = pos();
    const on = () => {
      const y = pos();
      const d = y - last;
      if (Math.abs(d) < 12) return;
      setHidden(d > 0 && y > 160);
      last = y;
    };
    addEventListener('scroll', on, { passive: true });
    return () => removeEventListener('scroll', on);
  }, []);
  return hidden;
}
function useScrolled() {
  const [s, set] = useState(false);
  useEffect(() => {
    const on = () => set(scrollY > 8);
    on();
    addEventListener('scroll', on, { passive: true });
    return () => removeEventListener('scroll', on);
  }, []);
  return s;
}

function TopBar() {
  const { pathname } = useLocation();
  const user = useCurrentUser();
  const { unread } = useNotifications();
  const setPalette = useUI((s) => s.setPalette);
  const setNotifications = useUI((s) => s.setNotifications);
  const setMobileNav = useUI((s) => s.setMobileNav);
  const openTx = useUI((s) => s.openTxEditor);
  const hide = usePrefs((s) => s.hideAmounts);
  const setPrefs = usePrefs((s) => s.set);
  const { resolved, toggle } = useThemeToggle();
  const title = PAGE_TITLES[pathname] ?? '';
  const idx = navIndex(pathname);
  const hidden = useHideOnScroll();
  const scrolled = useScrolled();

  return (
    <header
      className={cn(
        'no-print sticky top-0 z-40 px-2 pt-2 transition-transform duration-500 ease-[var(--ease-out-quint)] md:px-4 md:pt-3 lg:px-6',
        hidden && '-translate-y-[130%]',
      )}
    >
      <div
        className={cn(
          'mx-auto flex h-14 max-w-[1480px] items-center gap-2 rounded-[20px] border px-2.5 transition-[background-color,border-color,box-shadow] duration-500 md:px-3',
          scrolled
            ? 'border-line-strong bg-[color-mix(in_oklab,var(--surface)_80%,transparent)] shadow-[0_18px_40px_-22px_rgb(0_0_0/0.45)] backdrop-blur-xl'
            : 'border-transparent bg-transparent',
        )}
      >
        <IconButton label="Open navigation" className="md:hidden -ml-2" onClick={() => setMobileNav(true)}>
          <MenuIcon size={18} />
        </IconButton>
        <div className="md:hidden">
          <Wordmark size={17} />
        </div>
        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={title}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.22 }}
            className="hidden items-center gap-2.5 text-sm md:flex"
          >
            <span className="grid h-7 min-w-7 place-items-center rounded-full border border-line-strong px-1.5 font-mono text-[10px] text-fg-3">{idx?.n ?? '··'}</span>
            <span className="text-fg-3">{idx?.group ?? (user?.role === 'admin' ? 'Admin' : 'Workspace')}</span>
            <span className="text-fg-4">/</span>
            <span className="font-serif text-[17px] italic">{title}</span>
          </motion.div>
        </AnimatePresence>

        <div className="ml-auto flex items-center gap-1">
          <button
            onClick={() => setPalette(true)}
            className="group hidden h-9 w-[240px] items-center gap-2 rounded-full border border-line bg-surface-2/70 px-3.5 text-sm text-fg-3 transition-[border-color,color,width] duration-500 ease-[var(--ease-out-quint)] hover:w-[270px] hover:border-line-strong hover:text-fg-2 lg:flex"
          >
            <Search size={15} />
            <span className="flex-1 text-left">Search or jump to…</span>
            <Kbd>
              <Command size={10} />
            </Kbd>
            <Kbd>K</Kbd>
          </button>
          <IconButton label="Search" className="lg:hidden" onClick={() => setPalette(true)}>
            <Search size={17} />
          </IconButton>
          <IconButton label={hide ? 'Show amounts' : 'Hide amounts'} onClick={() => setPrefs({ hideAmounts: !hide })} active={hide}>
            {hide ? <EyeOff size={17} /> : <Eye size={17} />}
          </IconButton>
          <IconButton label={`Switch to ${resolved === 'dark' ? 'light' : 'dark'} theme`} onClick={(e) => toggle(e)}>
            <AnimatePresence mode="wait" initial={false}>
              <motion.span
                key={resolved}
                initial={{ rotate: -90, opacity: 0, scale: 0.6 }}
                animate={{ rotate: 0, opacity: 1, scale: 1 }}
                exit={{ rotate: 90, opacity: 0, scale: 0.6 }}
                transition={{ duration: 0.25, ease: EASE.out }}
              >
                {resolved === 'dark' ? <Sun size={17} /> : <Moon size={17} />}
              </motion.span>
            </AnimatePresence>
          </IconButton>
          {user?.role === 'user' && (
            <IconButton label={`Notifications${unread ? `, ${unread} unread` : ''}`} onClick={() => setNotifications(true)} className="relative">
              <Bell size={17} />
              <AnimatePresence>
                {unread > 0 && (
                  <motion.span
                    initial={{ scale: 0 }}
                    animate={{ scale: 1 }}
                    exit={{ scale: 0 }}
                    transition={{ type: 'spring', stiffness: 600, damping: 18 }}
                    className="absolute right-[3px] top-[3px] grid h-[15px] min-w-[15px] place-items-center rounded-full border-2 border-bg bg-accent px-[3px] text-[8.5px] font-semibold leading-none text-accent-ink num"
                    style={{ animation: 'pulse-dot 2.4s ease-in-out infinite' }}
                  >
                    {unread > 9 ? '9+' : unread}
                  </motion.span>
                )}
              </AnimatePresence>
            </IconButton>
          )}
          {user?.role === 'user' && (
            <Button variant="primary" magnetic onClick={() => openTx()} className="ml-2 pl-2.5 pr-2 max-md:!hidden" icon={<Plus size={16} strokeWidth={2.2} />}>
              New
              <span className="ml-0.5 rounded-[4px] bg-current/15 px-1 font-mono text-[10px]">N</span>
            </Button>
          )}
        </div>
      </div>
    </header>
  );
}

// ───────────────────────── mobile ─────────────────────────

function MobileTabBar() {
  const user = useCurrentUser();
  const openTx = useUI((s) => s.openTxEditor);
  const setMobileNav = useUI((s) => s.setMobileNav);
  const items: NavItem[] =
    user?.role === 'admin'
      ? ADMIN_NAV[0].items.slice(0, 4)
      : [USER_NAV[0].items[0], USER_NAV[0].items[1], USER_NAV[1].items[0], USER_NAV[1].items[1]];
  const left = items.slice(0, 2);
  const right = items.slice(2, 4);
  const Tab = ({ it }: { it: NavItem }) => (
    <NavLink
      to={it.to}
      end={it.to === '/' || it.to === '/admin'}
      className={({ isActive }) => cn('relative flex flex-1 flex-col items-center gap-0.5 pt-2 text-[10.5px] transition-colors', isActive ? 'text-fg' : 'text-fg-3')}
    >
      {({ isActive }) => (
        <>
          {isActive && (
            <motion.span
              layoutId="tab-active"
              transition={{ type: 'spring', stiffness: 420, damping: 30 }}
              className="absolute top-1 h-8 w-12 rounded-[12px] bg-accent-soft"
            >
              <span className="absolute -top-1 left-1/2 h-[3px] w-6 -translate-x-1/2 rounded-full bg-accent shadow-[0_0_8px_var(--accent)]" />
            </motion.span>
          )}
          <span key={String(isActive)} className={cn('relative grid h-7 place-items-center', isActive && 'tab-icon-bounce')}>
            <it.icon size={19} strokeWidth={isActive ? 2.1 : 1.75} />
          </span>
          <span className="relative">{it.short ?? it.label}</span>
        </>
      )}
    </NavLink>
  );
  return (
    <nav
      aria-label="Primary mobile"
      className="no-print fixed inset-x-0 bottom-0 z-40 border-t border-line bg-[color-mix(in_oklab,var(--bg)_88%,transparent)] pb-[env(safe-area-inset-bottom)] backdrop-blur-xl md:hidden"
    >
      <LayoutGroup id="tabs">
        <div className="flex h-[60px] items-stretch">
          {left.map((it) => (
            <Tab key={it.to} it={it} />
          ))}
          {user?.role === 'user' ? (
            <div className="flex flex-1 items-start justify-center">
              <motion.button
                whileTap={{ scale: 0.86, rotate: 90 }}
                transition={{ type: 'spring', stiffness: 500, damping: 18 }}
                onClick={() => openTx()}
                aria-label="New transaction"
                className="-mt-4 grid size-12 place-items-center rounded-[15px] bg-accent text-accent-ink shadow-[0_10px_24px_-8px_color-mix(in_oklab,var(--accent)_60%,transparent),inset_0_1px_0_rgb(255_255_255/0.4)]"
              >
                <Plus size={22} strokeWidth={2.2} />
              </motion.button>
            </div>
          ) : null}
          {right.map((it) => (
            <Tab key={it.to} it={it} />
          ))}
          <button onClick={() => setMobileNav(true)} className="group flex flex-1 flex-col items-center gap-0.5 pt-2 text-[10.5px] text-fg-3">
            <span className="grid h-7 place-items-center transition-transform duration-500 ease-[var(--ease-pop)] group-active:rotate-90">
              <MenuIcon size={19} strokeWidth={1.75} />
            </span>
            More
          </button>
        </div>
      </LayoutGroup>
    </nav>
  );
}

function MobileDrawer() {
  const open = useUI((s) => s.mobileNav);
  const setOpen = useUI((s) => s.setMobileNav);
  const { pathname } = useLocation();
  useEffect(() => setOpen(false), [pathname, setOpen]);
  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [open, setOpen]);
  return (
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-[70] md:hidden" data-lenis-prevent>
          <motion.div className="absolute inset-0 bg-[var(--scrim)]" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={() => setOpen(false)} />
          <motion.aside
            role="dialog"
            aria-modal="true"
            aria-label="Navigation"
            className="rail absolute inset-y-0 left-0 w-[84%] max-w-[320px] rounded-r-[26px] shadow-lg"
            initial={{ x: '-100%' }}
            animate={{ x: 0 }}
            exit={{ x: '-100%' }}
            transition={{ duration: 0.45, ease: EASE.wipe }}
            drag="x"
            dragConstraints={{ left: 0, right: 0 }}
            dragElastic={{ left: 0.5, right: 0 }}
            onDragEnd={(_, i) => (i.offset.x < -80 || i.velocity.x < -500) && setOpen(false)}
          >
            <IconButton label="Close navigation" className="absolute right-3 top-4 z-10" onClick={() => setOpen(false)}>
              <X size={18} />
            </IconButton>
            <SidebarContent onNavigate={() => setOpen(false)} />
          </motion.aside>
        </div>
      )}
    </AnimatePresence>
  );
}

// ───────────────────────── footer ─────────────────────────

/** Closing credits: a giant marquee whose speed follows scroll velocity, and a spinning back-to-top seal. */
function KineticFooter() {
  return (
    <footer className="no-print relative mt-6 overflow-hidden border-t border-line pb-28 pt-6 md:pb-8">
      <WordMarquee words={['money,', 'in rhythm', 'money,', 'in rhythm']} size="giant" />
      <div className="mx-auto mt-4 flex max-w-[1480px] items-center justify-between gap-6 px-4 md:px-6 lg:px-8">
        <div className="space-y-1">
          <p className="font-serif text-[22px] italic leading-none">cadence</p>
          <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-fg-4">Synced to your Cadence server · © {new Date().getFullYear()}</p>
        </div>
        <button
          onClick={() => scrollToElement(document.documentElement, 0)}
          aria-label="Back to top"
          className="seal group relative grid size-[92px] shrink-0 place-items-center rounded-full"
        >
          <svg viewBox="0 0 100 100" className="seal-ring absolute inset-0 size-full" aria-hidden>
            <defs>
              <path id="seal-path" d="M 50 50 m -38 0 a 38 38 0 1 1 76 0 a 38 38 0 1 1 -76 0" />
            </defs>
            <text className="fill-current font-mono text-[9.5px] uppercase tracking-[0.32em]">
              <textPath href="#seal-path">back to top · back to top · </textPath>
            </text>
          </svg>
          <span className="grid size-11 place-items-center rounded-full bg-accent text-accent-ink transition-transform duration-500 ease-[var(--ease-pop)] group-hover:-translate-y-1 group-hover:scale-110">
            <ArrowUp size={18} strokeWidth={2.2} />
          </span>
        </button>
      </div>
    </footer>
  );
}

// ───────────────────────── shell ─────────────────────────

export function AppShell({ children }: { children: ReactNode }) {
  const user = useCurrentUser();
  const openTx = useUI((s) => s.openTxEditor);
  const setPalette = useUI((s) => s.setPalette);
  const navCollapsed = usePrefs((s) => s.navCollapsed);
  useEffect(() => {
    document.documentElement.dataset.rail = navCollapsed ? 'collapsed' : 'open';
  }, [navCollapsed]);
  useHotkey('[', useCallback(() => usePrefs.getState().set({ navCollapsed: !usePrefs.getState().navCollapsed }), []));
  useSpotlight();
  useHotkey('k', useCallback((e: KeyboardEvent) => { e.preventDefault(); setPalette(true); }, [setPalette]), { meta: true, global: true });
  useHotkey('n', useCallback((e: KeyboardEvent) => { if (user?.role === 'user') { e.preventDefault(); openTx(); } }, [openTx, user?.role]));
  useHotkey('/', useCallback((e: KeyboardEvent) => { e.preventDefault(); setPalette(true); }, [setPalette]));

  return (
    <div className="grain relative min-h-dvh">
      <div className="scroll-progress no-print" aria-hidden />
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[300] focus:rounded-md focus:bg-accent focus:px-3 focus:py-2 focus:text-accent-ink">
        Skip to content
      </a>
      <aside className="rail no-print fixed bottom-3 left-3 top-3 z-30 hidden w-[calc(var(--rail-w)-24px)] rounded-[26px] transition-[width] duration-500 ease-[var(--ease-out-quint)] md:block">
        <SidebarContent collapsible />
      </aside>
      <div className="relative transition-[padding] duration-500 ease-[var(--ease-out-quint)] md:pl-[var(--rail-w)]">
        <TopBar />
        <main id="main" tabIndex={-1} className="relative mx-auto w-full max-w-[1480px] px-4 pb-28 pt-5 outline-none md:px-6 md:pb-16 md:pt-7 lg:px-8">
          {children}
        </main>
        <KineticFooter />
      </div>
      <MobileTabBar />
      <MobileDrawer />
    </div>
  );
}
