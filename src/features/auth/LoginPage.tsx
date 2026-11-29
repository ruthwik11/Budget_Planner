import { lazy, useLayoutEffect, useRef, useState } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router';
import { AnimatePresence, motion } from 'framer-motion';
import { ArrowRight, Eye, EyeOff, Loader2 } from 'lucide-react';
import { gsap } from '@/components/animations/gsap';
import { SplitReveal } from '@/components/animations/Motion';
import { Glyph, Wordmark } from '@/components/layout/Wordmark';
import { LiquidCanvas } from '@/components/fx/LiquidCanvas';
import { KineticTitle } from '@/components/fx/Editorial';
import { Stage } from '@/components/three/Stage';

const VaultScene = lazy(() => import('@/components/three/VaultScene'));
import { CategoryGlyph } from '@/components/ui/Icon';
import { Input } from '@/components/ui/Field';
import { useFinance } from '@/store/finance';
import { useCurrentUser } from '@/hooks/useData';
import { useUI } from '@/store/ui';
import { reducedMotionNow } from '@/hooks/useMotionPrefs';
import { CATEGORY_PALETTE } from '@/constants/palette';
import { EASE } from '@/constants/motion';
import type { IconName } from '@/types';

const ORBIT: IconName[] = ['home', 'utensils', 'plane', 'briefcase', 'piggy-bank', 'car', 'film', 'heart-pulse', 'laptop', 'shopping-bag', 'zap', 'gift'];

/**
 * Orbit ring — translation of TTM's polar card ring (§2.4). Glyphs sit on a circle
 * computed each frame from {turn, r}; the entrance tweens both together with expo.out
 * over 2.6s so the ring unwinds *and* expands. Afterwards it drifts slowly, and the
 * pointer tilts the whole ring in 3D.
 */
function OrbitRing() {
  const root = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    const items = [...el.querySelectorAll<HTMLElement>('[data-orbit]')];
    const state = { turn: reducedMotionNow() ? 0 : -1.4, r: reducedMotionNow() ? 1 : 0.15, drift: 0 };
    const place = () => {
      const R = Math.min(el.clientWidth, el.clientHeight) * 0.42 * state.r;
      items.forEach((it, i) => {
        const a = (i / items.length) * Math.PI * 2 + state.turn * Math.PI * 2 + state.drift;
        gsap.set(it, { x: Math.cos(a) * R, y: Math.sin(a) * R * 0.92, xPercent: -50, yPercent: -50 });
      });
    };
    place();
    const ctx = gsap.context(() => {
      if (reducedMotionNow()) return;
      gsap.to(state, { turn: 0, r: 1, duration: 2.6, ease: 'expo.out', delay: 0.35, onUpdate: place });
      gsap.from(items, { opacity: 0, scale: 0.4, duration: 1.2, ease: 'expo.out', stagger: 0.05, delay: 0.35 });
      gsap.to(state, { drift: Math.PI * 2, duration: 120, ease: 'none', repeat: -1, onUpdate: place, delay: 2.8 });
      const tiltX = gsap.quickTo(el, 'rotationX', { duration: 1, ease: 'power3.out' });
      const tiltY = gsap.quickTo(el, 'rotationY', { duration: 1, ease: 'power3.out' });
      const move = (e: PointerEvent) => {
        tiltY(((e.clientX / innerWidth) - 0.5) * 14);
        tiltX(-((e.clientY / innerHeight) - 0.5) * 14);
      };
      window.addEventListener('pointermove', move);
      return () => window.removeEventListener('pointermove', move);
    }, el);
    const ro = new ResizeObserver(place);
    ro.observe(el);
    return () => {
      ctx.revert();
      ro.disconnect();
    };
  }, []);
  return (
    <div className="absolute inset-0 [perspective:900px]" aria-hidden>
      <div ref={root} className="absolute inset-0 [transform-style:preserve-3d]">
        <div className="absolute left-1/2 top-1/2 size-[84%] -translate-x-1/2 -translate-y-1/2 rounded-full border border-dashed border-line" />
        <div className="absolute left-1/2 top-1/2 size-[56%] -translate-x-1/2 -translate-y-1/2 rounded-full border border-line" />
        {ORBIT.map((ic, i) => (
          <div key={ic} data-orbit className="absolute left-1/2 top-1/2">
            <CategoryGlyph icon={ic} color={CATEGORY_PALETTE[i % CATEGORY_PALETTE.length]} size={i % 3 === 0 ? 44 : 36} className="shadow-md backdrop-blur" />
          </div>
        ))}
      </div>
    </div>
  );
}

type Mode = 'signin' | 'signup';

export default function LoginPage() {
  const login = useFinance((s) => s.login);
  const register = useFinance((s) => s.register);
  const current = useCurrentUser();
  const toast = useUI((s) => s.toast);
  const navigate = useNavigate();
  const location = useLocation();
  const [mode, setMode] = useState<Mode>('signin');
  const [name, setName] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ field?: string; message: string } | null>(null);

  const from = (location.state as { from?: string } | null)?.from;
  if (current && !busy) return <Navigate to={current.role === 'admin' ? '/admin' : '/'} replace />;

  const switchMode = (m: Mode) => {
    setMode(m);
    setError(null);
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    // light client-side checks; the server validates everything again
    if (mode === 'signup' && name.trim().length < 2) return setError({ field: 'name', message: 'Enter your full name.' });
    if (!username.trim()) return setError({ field: 'username', message: 'Enter your username.' });
    if (mode === 'signup' && !/^[a-z0-9_.-]{3,24}$/i.test(username.trim()))
      return setError({ field: 'username', message: '3–24 characters: letters, numbers, . _ -' });
    if (!password) return setError({ field: 'password', message: 'Enter your password.' });
    if (mode === 'signup' && password.length < 8) return setError({ field: 'password', message: 'Use at least 8 characters.' });

    setBusy(true);
    setError(null);
    const res = mode === 'signin' ? await login(username, password) : await register(name, username, password);
    if (!res.ok) {
      setBusy(false);
      setError({ field: res.field, message: res.reason });
      return;
    }
    const u = useFinance.getState().users.find((x) => x.id === useFinance.getState().sessionUserId)!;
    navigate(u.role === 'admin' ? '/admin' : from && !from.startsWith('/admin') && from !== '/login' ? from : '/', { replace: true });
    toast({
      tone: 'success',
      title: mode === 'signup' ? `Welcome to Cadence, ${u.name.split(' ')[0]}` : `Welcome back, ${u.name.split(' ')[0]}`,
      body: u.role === 'admin' ? 'Admin workspace.' : mode === 'signup' ? 'Your workspace is ready. Add your first transaction.' : 'Your ledger is up to date.',
    });
  };

  const err = (f: string) => (error?.field === f ? error.message : null);
  const general = error && !['name', 'username', 'password'].includes(error.field ?? '') ? error.message : null;

  return (
    <div className="grain relative grid min-h-dvh lg:grid-cols-[1.15fr_1fr]">
      {/* brand side */}
      <section className="on-band relative isolate hidden overflow-hidden bg-band lg:block">
        {/* 3D vault (WebGL) with the 2D liquid + orbit ring as the fallback on low-end devices */}
        <Stage
          className="absolute inset-0 -z-10"
          margin="0px"
          fallback={
            <>
              <LiquidCanvas />
              <div className="absolute inset-x-10 bottom-[230px] top-20">
                <OrbitRing />
                <div className="absolute inset-0 grid place-items-center">
                  <div className="flex flex-col items-center text-center">
                    <motion.div
                      initial={{ opacity: 0, scale: 0.6, rotate: -20, filter: 'blur(8px)' }}
                      animate={{ opacity: 1, scale: 1, rotate: 0, filter: 'blur(0px)' }}
                      transition={{ duration: 1.4, delay: 0.9, ease: EASE.outQuint }}
                    >
                      <Glyph size={72} />
                    </motion.div>
                    <SplitReveal as="p" type="chars" delay={1.3} stagger={0.02} className="label-mono mt-4">
                      every category, one rhythm
                    </SplitReveal>
                  </div>
                </div>
              </div>
            </>
          }
        >
          <motion.div className="absolute inset-0" initial={{ opacity: 0, scale: 1.08 }} animate={{ opacity: 1, scale: 1 }} transition={{ duration: 1.8, ease: EASE.outQuint }}>
            <VaultScene />
          </motion.div>
        </Stage>
        <div className="pointer-events-none absolute inset-0 -z-10 bg-[linear-gradient(0deg,var(--band-deep)_0%,transparent_45%)]" aria-hidden />
        <div className="absolute left-10 top-8 z-10">
          <Wordmark size={20} />
        </div>
        <motion.p initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 1.6, duration: 1 }} className="label-mono absolute right-10 top-9 z-10 hidden xl:block">
          tap the coin
        </motion.p>
        <div className="pointer-events-none absolute bottom-10 left-10 z-10 max-w-md">
          <KineticTitle delay={0.4} className="text-[clamp(4.2rem,7vw,7rem)]">Money, in rhythm.</KineticTitle>
          <motion.p initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 1, duration: 0.8 }} className="mt-5 max-w-sm text-[0.95rem] text-fg-2">
            Budgets that breathe with your month. Goals that show their pace. A ledger you can actually read.
          </motion.p>
        </div>
      </section>

      {/* access side */}
      <section className="relative flex items-center justify-center px-5 py-12">
        <div className="absolute left-5 top-6 lg:hidden">
          <Wordmark size={19} />
        </div>
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.9, delay: 0.2, ease: EASE.outQuint }}
          className="w-full max-w-[400px]"
        >
          {/* compact brand band for tablets/phones, where the orbit panel is hidden */}
          <div className="relative mb-8 overflow-hidden rounded-[18px] bg-accent p-5 text-accent-ink lg:hidden">
            <div className="flex items-center gap-3">
              <motion.div initial={{ rotate: -20, scale: 0.7, opacity: 0 }} animate={{ rotate: 0, scale: 1, opacity: 1 }} transition={{ duration: 1, delay: 0.3, ease: EASE.outQuint }}>
                <svg width="40" height="40" viewBox="0 0 32 32" aria-hidden>
                  <rect width="32" height="32" rx="8.5" fill="var(--accent-ink)" />
                  <path d="M7.5 20.5c2.6 0 3.4-9 6-9s3.4 9 6 9 2.6-5 5-5" fill="none" stroke="var(--accent)" strokeWidth="2.6" strokeLinecap="round" />
                </svg>
              </motion.div>
              <SplitReveal as="p" delay={0.4} className="text-[1.6rem] font-medium leading-none tracking-[-0.04em]">
                Money, in rhythm.
              </SplitReveal>
            </div>
            <div className="mt-5 flex gap-2" aria-hidden>
              {ORBIT.slice(0, 7).map((ic, i) => (
                <motion.span key={ic} initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.6 + i * 0.06, duration: 0.6, ease: EASE.outQuint }} className="grid size-9 place-items-center rounded-[10px] bg-[color-mix(in_oklab,var(--accent-ink)_12%,transparent)]">
                  <CategoryGlyph icon={ic} color="var(--accent-ink)" size={26} className="!bg-transparent !shadow-none" />
                </motion.span>
              ))}
            </div>
          </div>
          <p className="label-mono">{mode === 'signin' ? 'Sign in' : 'Create an account'}</p>
          <h2 className="mt-2 text-[1.9rem] font-medium leading-tight tracking-[-0.035em]">
            {mode === 'signin' ? (
              <>Open your <span className="serif italic text-accent-fg">workspace</span></>
            ) : (
              <>Start your <span className="serif italic text-accent-fg">ledger</span></>
            )}
          </h2>

          <form onSubmit={submit} className="mt-7 flex flex-col gap-4" noValidate>
            <AnimatePresence initial={false}>
              {mode === 'signup' && (
                <motion.div key="name" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }} className="overflow-hidden">
                  <AuthField id="name" label="Full name" error={err('name')}>
                    <Input id="name" value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" maxLength={60} aria-invalid={!!err('name')} />
                  </AuthField>
                </motion.div>
              )}
            </AnimatePresence>
            <AuthField id="username" label="Username" error={err('username')}>
              <Input
                id="username"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                autoComplete="username"
                autoCapitalize="none"
                spellCheck={false}
                maxLength={24}
                aria-invalid={!!err('username')}
              />
            </AuthField>
            <AuthField id="password" label="Password" error={err('password')} hint={mode === 'signup' ? 'At least 8 characters.' : undefined}>
              <div className="relative">
                <Input
                  id="password"
                  type={show ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete={mode === 'signin' ? 'current-password' : 'new-password'}
                  maxLength={128}
                  className="pr-10"
                  aria-invalid={!!err('password')}
                />
                <button
                  type="button"
                  onClick={() => setShow((v) => !v)}
                  aria-label={show ? 'Hide password' : 'Show password'}
                  className="absolute right-1.5 top-1/2 grid size-7 -translate-y-1/2 place-items-center rounded-full text-fg-3 hover:text-fg"
                >
                  {show ? <EyeOff size={15} /> : <Eye size={15} />}
                </button>
              </div>
            </AuthField>
            {general && (
              <motion.p role="alert" initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} className="rounded-[10px] bg-neg-soft px-3 py-2 text-xs text-neg">
                {general}
              </motion.p>
            )}
            <button
              type="submit"
              disabled={busy}
              className="group mt-1 flex h-11 items-center justify-center gap-2 rounded-full bg-accent px-5 text-sm font-medium text-accent-ink transition-transform active:scale-[0.98] disabled:opacity-70"
            >
              {busy ? <Loader2 size={16} className="animate-spin" /> : null}
              {mode === 'signin' ? 'Sign in' : 'Create account'}
              {!busy && <ArrowRight size={15} className="transition-transform duration-300 group-hover:translate-x-1" />}
            </button>
          </form>

          <p className="mt-6 text-center text-sm text-fg-3">
            {mode === 'signin' ? 'New to Cadence?' : 'Already have an account?'}{' '}
            <button type="button" onClick={() => switchMode(mode === 'signin' ? 'signup' : 'signin')} className="font-medium text-accent-fg underline-offset-4 hover:underline">
              {mode === 'signin' ? 'Create an account' : 'Sign in'}
            </button>
          </p>
        </motion.div>
      </section>
    </div>
  );
}

function AuthField({ id, label, error, hint, children }: { id: string; label: string; error: string | null; hint?: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-medium">{label}</label>
      {children}
      {error ? (
        <p role="alert" className="text-xs text-neg">{error}</p>
      ) : (
        hint && <p className="text-xs text-fg-4">{hint}</p>
      )}
    </div>
  );
}
