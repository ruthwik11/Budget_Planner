import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { reducedMotionNow } from '@/hooks/useMotionPrefs';
import { NavLink, useLocation, useNavigate } from 'react-router';
import { AnimatePresence, LayoutGroup, motion } from 'framer-motion';
import { Bell, Command, Eye, EyeOff, LogOut, Menu as MenuIcon, Moon, Plus, Search, Sun, X } from 'lucide-react';
import { ADMIN_NAV, PAGE_TITLES, SETTINGS_ITEM, USER_NAV, type NavItem } from './nav';
import { Wordmark } from './Wordmark';
import { Scramble } from '@/components/fx/Scramble';
import { IconButton } from '@/components/ui/Button';
import { Kbd } from '@/components/ui/Controls';
import { useCurrentUser } from '@/hooks/useData';
import { useNotifications } from '@/hooks/useNotifications';
import { useHotkey } from '@/hooks/useMisc';
import { useFinance } from '@/store/finance';
import { usePrefs } from '@/store/prefs';
import { useUI } from '@/store/ui';
import { useMagnetic } from '@/components/animations/Motion';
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

let sidebarIntroPlayed = false;

function SideLink({
  item, index, onNavigate, hovered, onHover, intro,
}: { item: NavItem; index: number; onNavigate?: () => void; hovered: boolean; onHover: (to: string | null) => void; intro: boolean }) {
  const Icon = item.icon;
  return (
    <motion.div
      initial={intro ? { opacity: 0, x: -18, filter: 'blur(6px)' } : false}
      animate={{ opacity: 1, x: 0, filter: 'blur(0px)' }}
      transition={{ duration: 0.6, delay: 0.15 + index * 0.035, ease: [0.22, 1, 0.36, 1] }}
      onPointerEnter={() => onHover(item.to)}
    >
      <NavLink
        to={item.to}
        end={item.to === '/' || item.to === '/admin'}
        onClick={onNavigate}
        className={({ isActive }) =>
          cn(
            'group relative flex h-9 items-center gap-3 rounded-[9px] px-2.5 text-sm transition-colors duration-200',
            isActive ? 'text-fg' : 'text-fg-3 hover:text-fg',
          )
        }
      >
        {({ isActive }) => (
          <>
            {/* hover ghost glides between items */}
            {hovered && !isActive && (
              <motion.span
                layoutId="nav-hover"
                transition={{ type: 'spring', stiffness: 520, damping: 42 }}
                className="absolute inset-0 rounded-[9px] bg-[color-mix(in_oklab,var(--fg)_5%,transparent)]"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
              />
            )}
            {isActive && (
              <motion.span
                layoutId="nav-active"
                transition={{ type: 'spring', stiffness: 380, damping: 30, mass: 0.9 }}
                className="absolute inset-0 overflow-hidden rounded-[9px] border border-line-strong bg-surface-2 shadow-[0_1px_0_rgb(255_255_255/0.3)_inset,0_6px_16px_-10px_rgb(0_0_0/0.4)]"
              >
                {/* light sweep each time the pill lands */}
                <motion.span
                  key={item.to}
                  className="absolute inset-y-0 w-1/2 bg-[linear-gradient(100deg,transparent,color-mix(in_oklab,var(--accent)_24%,transparent),transparent)]"
                  initial={{ x: '-120%' }}
                  animate={{ x: '320%' }}
                  transition={{ duration: 1.1, ease: [0.22, 1, 0.36, 1], delay: 0.1 }}
                />
                <motion.span
                  className="absolute left-0 top-1/2 h-4 w-[3px] -translate-y-1/2 rounded-r-full bg-accent shadow-[0_0_10px_var(--accent)]"
                  initial={{ scaleY: 0 }}
                  animate={{ scaleY: 1 }}
                  transition={{ type: 'spring', stiffness: 500, damping: 18, delay: 0.12 }}
                />
              </motion.span>
            )}
            <Icon size={16} strokeWidth={isActive ? 2.1 : 1.75} className="nav-icon relative" data-active={isActive} />
            <span className="relative flex-1 truncate transition-transform duration-300 ease-[var(--ease-out-soft)] group-hover:translate-x-0.5">{item.label}</span>
            {item.badge && <span className="nav-badge relative rounded-full px-1.5 py-px font-mono text-[9px] font-semibold uppercase tracking-wider">{item.badge}</span>}
            <span className="relative w-4 translate-x-1 text-right font-mono text-[10px] text-fg-4 opacity-0 transition-[opacity,transform] duration-300 group-hover:translate-x-0 group-hover:opacity-100">
              {String(index).padStart(2, '0')}
            </span>
          </>
        )}
      </NavLink>
    </motion.div>
  );
}

function SidebarContent({ onNavigate }: { onNavigate?: () => void }) {
  const user = useCurrentUser();
  const logout = useFinance((s) => s.logout);
  const navigate = useNavigate();
  const groups = user?.role === 'admin' ? ADMIN_NAV : USER_NAV;
  const [hovered, setHovered] = useState<string | null>(null);
  const [intro] = useState(() => !sidebarIntroPlayed);
  useEffect(() => {
    sidebarIntroPlayed = true;
  }, []);
  let n = 0;
  const settings = user?.role === 'admin' ? { ...SETTINGS_ITEM, to: '/admin/settings' } : SETTINGS_ITEM;
  return (
    <div
      data-sidebar
      className="relative isolate flex h-full flex-col"
      onPointerMove={(e) => {
        const r = e.currentTarget.getBoundingClientRect();
        e.currentTarget.style.setProperty('--sx', `${e.clientX - r.left}px`);
        e.currentTarget.style.setProperty('--sy', `${e.clientY - r.top}px`);
      }}
    >
      <div className="sidebar-aurora" aria-hidden />
      <div className="sidebar-spot" aria-hidden />
      <div className="flex h-16 items-center px-4">
        <NavLink to={user?.role === 'admin' ? '/admin' : '/'} onClick={onNavigate} aria-label="Cadence home">
          <Wordmark size={19} live />
        </NavLink>
      </div>
      <LayoutGroup id="sidebar">
        <nav aria-label="Primary" className="flex-1 overflow-y-auto px-3 pb-4" onPointerLeave={() => setHovered(null)}>
          {groups.map((g, gi) => (
            <div key={g.label} className="mt-4 first:mt-1">
              <div className="flex items-center gap-2 px-2.5 pb-1.5">
                <Scramble text={g.label} delay={intro ? 250 + gi * 180 : 0} className="label-mono" />
                <motion.span
                  aria-hidden
                  className="h-px flex-1 origin-left bg-line"
                  initial={intro ? { scaleX: 0 } : false}
                  animate={{ scaleX: 1 }}
                  transition={{ duration: 1, delay: 0.3 + gi * 0.15, ease: [0.22, 1, 0.36, 1] }}
                />
              </div>
              <div className="flex flex-col gap-0.5">
                {g.items.map((it) => {
                  const i = ++n;
                  return <SideLink key={it.to} item={it} index={i} onNavigate={onNavigate} hovered={hovered === it.to} onHover={setHovered} intro={intro} />;
                })}
              </div>
            </div>
          ))}
          <div className="mt-4 border-t border-line pt-3">
            <SideLink item={settings} index={++n} onNavigate={onNavigate} hovered={hovered === settings.to} onHover={setHovered} intro={intro} />
          </div>
        </nav>
      </LayoutGroup>
      {user && (
        <motion.div
          initial={intro ? { opacity: 0, y: 16 } : false}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.7, delay: 0.7, ease: [0.22, 1, 0.36, 1] }}
          className="group/user m-3 flex items-center gap-3 rounded-[12px] border border-line bg-surface-2/60 p-2.5 backdrop-blur-sm transition-[border-color,box-shadow] duration-300 hover:border-line-strong hover:shadow-md"
        >
          <div className="avatar-ring relative grid size-9 shrink-0 place-items-center rounded-[10px] p-[2px]">
            <div className="grid size-full place-items-center rounded-[8px] bg-surface-3 text-xs font-semibold text-fg-2 transition-transform duration-500 ease-[var(--ease-pop)] group-hover/user:scale-95">
              {initials(user.name)}
            </div>
            <span className="live-dot absolute -bottom-0.5 -right-0.5 size-2.5 rounded-full border-2 border-[var(--bg-sunken)] bg-pos" aria-hidden />
          </div>
          <div className="min-w-0 flex-1">
            <div className="truncate text-sm font-medium">{user.name}</div>
            <div className="truncate text-2xs text-fg-3">{user.role === 'admin' ? 'Admin · demo mode' : `@${user.username}`}</div>
          </div>
          <IconButton
            label="Sign out"
            size="sm"
            tone="danger"
            onClick={() => {
              logout();
              navigate('/login');
            }}
          >
            <LogOut size={15} />
          </IconButton>
        </motion.div>
      )}
    </div>
  );
}

// ───────────────────────── top bar ─────────────────────────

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
  const magnet = useMagnetic<HTMLButtonElement>(0.2);
  const title = PAGE_TITLES[pathname] ?? '';

  return (
    <header className="no-print sticky top-0 z-40 border-b border-line bg-[color-mix(in_oklab,var(--bg)_82%,transparent)] backdrop-blur-xl">
      <div className="flex h-14 items-center gap-2 px-4 md:h-16 md:px-6 lg:px-8">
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
            className="hidden items-center gap-2 text-sm md:flex"
          >
            <span className="text-fg-3">{user?.role === 'admin' ? 'Admin' : 'Workspace'}</span>
            <span className="text-fg-4">/</span>
            <span className="font-medium">{title}</span>
          </motion.div>
        </AnimatePresence>

        <div className="ml-auto flex items-center gap-1">
          <button
            onClick={() => setPalette(true)}
            className="hidden h-9 w-[260px] items-center gap-2 rounded-[9px] border border-line bg-surface-2/70 px-3 text-sm text-fg-3 transition-colors hover:border-line-strong hover:text-fg-2 lg:flex"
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
            <button
              ref={magnet}
              onClick={() => openTx()}
              className="ml-2 hidden h-9 items-center gap-1.5 rounded-[9px] bg-accent pl-2.5 pr-3.5 text-sm font-medium text-accent-ink shadow-[inset_0_1px_0_rgb(255_255_255/0.35)] transition-[filter] hover:brightness-105 active:scale-95 md:flex"
            >
              <Plus size={16} strokeWidth={2.2} /> New
              <span className="ml-1 rounded-[4px] bg-accent-ink/10 px-1 font-mono text-[10px]">N</span>
            </button>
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
                className="fab-breathe -mt-4 grid size-12 place-items-center rounded-[15px] bg-accent text-accent-ink"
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
            className="absolute inset-y-0 left-0 w-[84%] max-w-[320px] border-r border-line-strong bg-surface shadow-lg"
            initial={{ x: '-100%' }}
            animate={{ x: 0 }}
            exit={{ x: '-100%' }}
            transition={{ duration: 0.45, ease: EASE.wipe }}
            drag="x"
            dragConstraints={{ left: 0, right: 0 }}
            dragElastic={{ left: 0.5, right: 0 }}
            onDragEnd={(_, i) => (i.offset.x < -80 || i.velocity.x < -500) && setOpen(false)}
          >
            <IconButton label="Close navigation" className="absolute right-3 top-3.5 z-10" onClick={() => setOpen(false)}>
              <X size={18} />
            </IconButton>
            <SidebarContent onNavigate={() => setOpen(false)} />
          </motion.aside>
        </div>
      )}
    </AnimatePresence>
  );
}

// ───────────────────────── shell ─────────────────────────

export function AppShell({ children }: { children: ReactNode }) {
  const user = useCurrentUser();
  const openTx = useUI((s) => s.openTxEditor);
  const setPalette = useUI((s) => s.setPalette);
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
      <aside className="no-print fixed inset-y-0 left-0 z-30 hidden w-[232px] border-r border-line bg-sunken/60 md:block">
        <SidebarContent />
      </aside>
      <div className="relative md:pl-[232px]">
        <TopBar />
        <main id="main" tabIndex={-1} className="relative mx-auto w-full max-w-[1480px] px-4 pb-28 pt-5 outline-none md:px-6 md:pb-16 md:pt-7 lg:px-8">
          {children}
        </main>
      </div>
      <MobileTabBar />
      <MobileDrawer />
    </div>
  );
}
