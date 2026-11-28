import { lazy, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router';
import { AnimatePresence, motion } from 'framer-motion';
import { Copy, Pause, Play, RotateCcw, X } from 'lucide-react';
import { gsap } from '@/components/animations/gsap';
import { AnimatedNumber } from '@/components/animations/Motion';
import { Stage } from '@/components/three/Stage';
import { CategoryGlyph } from '@/components/ui/Icon';
import { useCurrentUser, useUserData } from '@/hooks/useData';
import { useMoney } from '@/hooks/useMoney';
import { useReducedMotion } from '@/hooks/useMotionPrefs';
import { useUI } from '@/store/ui';
import { computeWrapped, type Wrapped } from '@/lib/wrapped';
import { formatDate, monthLabel } from '@/utils/dates';
import { cn } from '@/utils/cn';

const VaultScene = lazy(() => import('@/components/three/VaultScene'));

/**
 * Cadence Wrapped: a story-format year in review. Tap right/left (or ← →) to move,
 * hold or press Space to pause, Esc to leave. Each slide has its own colourway and
 * a GSAP entrance; the opener runs a 3D coin storm behind the title.
 */

const DURATION = 6500;

interface Slide {
  id: string;
  bg: string;
  fg: string;
  body: ReactNode;
}

const INK = '#0b2a32';
const VAN = '#ffebaf';
const MOON = '#4c9db0';
const CORAL = '#d9734e';
const DEEP = '#123b45';

function Line({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <span className="block overflow-hidden pb-[0.08em]">
      <span data-w className={cn('block', className)}>{children}</span>
    </span>
  );
}

function Eyebrow({ children }: { children: ReactNode }) {
  return <p data-w className="mb-5 font-mono text-[11px] uppercase tracking-[0.22em] opacity-70">{children}</p>;
}

function useSlides(w: Wrapped, name: string): Slide[] {
  const { fmt } = useMoney();
  const f0 = (n: number) => fmt(n, { decimals: false });
  const big = 'display-serif text-[clamp(3.4rem,13vw,9.5rem)] leading-[0.9]';
  const mid = 'text-[clamp(2rem,6.5vw,4.6rem)] font-medium leading-[0.98] tracking-[-0.045em]';
  const wdMax = Math.max(1, ...w.weekdays.map((d) => d.amount));

  const slides: Slide[] = [
    {
      id: 'intro', bg: INK, fg: VAN,
      body: (
        <>
          <Eyebrow>{formatDate(w.from, 'DD MMM YYYY')} → {formatDate(w.to, 'DD MMM YYYY')}</Eyebrow>
          <h2 className={big}>
            <Line>{name},</Line>
            <Line>this was</Line>
            <Line className="italic text-[#4c9db0]">your year.</Line>
          </h2>
          <p data-w className="mt-8 max-w-sm text-base opacity-80">{w.count} transactions. One rhythm. Let’s run it back.</p>
        </>
      ),
    },
  ];
  if (w.count === 0) {
    slides.push({
      id: 'empty', bg: VAN, fg: INK,
      body: (
        <>
          <Eyebrow>Plot twist</Eyebrow>
          <h2 className={mid}><Line>Nothing logged yet.</Line><Line>Your story starts with one transaction.</Line></h2>
        </>
      ),
    });
    return slides;
  }
  slides.push(
    {
      id: 'earned', bg: VAN, fg: INK,
      body: (
        <>
          <Eyebrow>Money in</Eyebrow>
          <p className={mid}><Line>You brought in</Line></p>
          <p data-w className={cn(big, 'mt-3 break-all')}><AnimatedNumber value={w.earned} format={f0} duration={2.2} delay={0.5} /></p>
          <p data-w className="mt-6 max-w-md text-base opacity-75">That’s {f0(Math.round(w.earned / 12))} a month, on average. Main-character income energy.</p>
        </>
      ),
    },
    {
      id: 'spent', bg: MOON, fg: INK,
      body: (
        <>
          <Eyebrow>Money out</Eyebrow>
          <p className={mid}><Line>And you spent</Line></p>
          <p data-w className={cn(big, 'mt-3 break-all')}><AnimatedNumber value={w.spent} format={f0} duration={2.2} delay={0.5} /></p>
          <div data-w className="mt-8 -mx-6 overflow-hidden md:-mx-16">
            <div className="flex w-max animate-[marquee_22s_linear_infinite] gap-6 whitespace-nowrap text-2xl font-medium tracking-tight opacity-80">
              {[...w.topMerchants, ...w.topMerchants].map((m, i) => (
                <span key={i}>{m} <span className="opacity-40">✦</span></span>
              ))}
            </div>
          </div>
        </>
      ),
    },
  );
  if (w.topCategory) {
    const c = w.topCategory;
    slides.push({
      id: 'top', bg: DEEP, fg: VAN,
      body: (
        <>
          <Eyebrow>Your #1 category</Eyebrow>
          <div data-w className="mb-6 inline-block"><CategoryGlyph icon={c.icon} color={c.color} size={112} className="!rounded-[28px] shadow-2xl" /></div>
          <h2 className={mid}><Line>{c.name}</Line></h2>
          <p data-w className="mt-4 text-[clamp(1.4rem,4vw,2.4rem)] font-medium tracking-tight">{f0(c.amount)} <span className="opacity-60">· {c.share}% of everything</span></p>
          <p data-w className="mt-4 max-w-md opacity-75">Out of {w.categoriesUsed} categories, this one ate first. Every. Single. Month.</p>
        </>
      ),
    });
  }
  if (w.biggest) {
    slides.push({
      id: 'biggest', bg: CORAL, fg: VAN,
      body: (
        <>
          <Eyebrow>Biggest single splurge</Eyebrow>
          <h2 className={mid}><Line>{w.biggest.title}</Line></h2>
          <p data-w className={cn(big, 'mt-4')}>{f0(w.biggest.amount)}</p>
          <p data-w className="mt-6 opacity-85">{formatDate(w.biggest.date, 'DD MMM YYYY')}. No judgement. Okay, a little.</p>
        </>
      ),
    });
  }
  if (w.regular) {
    slides.push({
      id: 'regular', bg: VAN, fg: INK,
      body: (
        <>
          <Eyebrow>Ride or die</Eyebrow>
          <p className={mid}><Line>You went to</Line><Line className="italic text-[#276a7b]">{w.regular.title}</Line></p>
          <p data-w className={cn(big, 'mt-4')}>{w.regular.count}×</p>
          <p data-w className="mt-6 opacity-75">{f0(w.regular.total)} total. They should name a menu item after you.</p>
        </>
      ),
    });
  }
  if (w.busiestDay) {
    slides.push({
      id: 'days', bg: INK, fg: VAN,
      body: (
        <>
          <Eyebrow>Spending by weekday</Eyebrow>
          <h2 className={mid}><Line>{w.busiestDay}days hit</Line><Line>different.</Line></h2>
          <div className="mt-10 flex h-44 items-end gap-2 md:h-56 md:gap-3">
            {w.weekdays.map((d) => (
              <div key={d.day} className="flex flex-1 flex-col items-center gap-2">
                <div
                  data-bar
                  className="w-full origin-bottom rounded-t-[10px]"
                  style={{ height: `${Math.max(4, (d.amount / wdMax) * 100)}%`, background: d.day === w.busiestDay ? MOON : 'rgb(255 235 175 / 0.25)' }}
                  title={`${d.day}: ${f0(d.amount)}`}
                />
                <span className={cn('font-mono text-[11px] uppercase', d.day === w.busiestDay ? 'opacity-100' : 'opacity-60')}>{d.day}</span>
              </div>
            ))}
          </div>
        </>
      ),
    });
  }
  if (w.bestMonth && w.bestMonth.net > 0) {
    slides.push({
      id: 'best', bg: MOON, fg: INK,
      body: (
        <>
          <Eyebrow>Best month</Eyebrow>
          <h2 className={big}><Line>{monthLabel(w.bestMonth.month, 'long')}</Line></h2>
          <p data-w className="mt-6 text-[clamp(1.4rem,4vw,2.4rem)] font-medium tracking-tight">+{f0(w.bestMonth.net)} kept</p>
          <p data-w className="mt-3 max-w-md opacity-75">Whatever you did that month: do it again.</p>
        </>
      ),
    });
  }
  slides.push({
    id: 'persona', bg: DEEP, fg: VAN,
    body: (
      <>
        <Eyebrow>Your money personality</Eyebrow>
        <p className={mid}><Line>You’re</Line></p>
        <h2 className={cn(big, 'mt-2')}><Line className="italic text-[#ffebaf]">{w.persona.name}</Line></h2>
        <p data-w className="mt-6 max-w-lg text-lg opacity-85">{w.persona.line}</p>
        <p data-w className="mt-6 inline-flex rounded-full border border-current/30 px-4 py-1.5 font-mono text-xs uppercase tracking-widest">
          Savings rate {w.savingsRate}%
        </p>
      </>
    ),
  });
  return slides;
}

function Outro({ w, name, onReplay, onClose }: { w: Wrapped; name: string; onReplay: () => void; onClose: () => void }) {
  const { fmt } = useMoney();
  const toast = useUI((s) => s.toast);
  const f0 = (n: number) => fmt(n, { decimals: false });
  const text = [
    `My Cadence Wrapped ✦ ${name}`,
    `In: ${f0(w.earned)}  Out: ${f0(w.spent)}  Kept: ${w.savingsRate}%`,
    w.topCategory ? `#1 category: ${w.topCategory.name}` : '',
    `Personality: ${w.persona.name}`,
  ].filter(Boolean).join('\n');
  return (
    <>
      <Eyebrow>That’s a wrap</Eyebrow>
      <div data-w className="w-full max-w-[420px] rounded-[28px] bg-[#ffebaf] p-6 text-[#0b2a32] shadow-2xl md:p-8">
        <div className="flex items-center justify-between font-mono text-[10px] uppercase tracking-[0.2em] opacity-70">
          <span>Cadence Wrapped</span>
          <span>{w.to.slice(0, 4)}</span>
        </div>
        <p className="display-serif mt-6 text-5xl leading-[0.95]">{w.persona.name}</p>
        <dl className="mt-8 grid grid-cols-2 gap-x-4 gap-y-5 text-sm">
          <div><dt className="font-mono text-[10px] uppercase tracking-widest opacity-60">In</dt><dd className="mt-1 text-lg font-medium num">{f0(w.earned)}</dd></div>
          <div><dt className="font-mono text-[10px] uppercase tracking-widest opacity-60">Out</dt><dd className="mt-1 text-lg font-medium num">{f0(w.spent)}</dd></div>
          <div><dt className="font-mono text-[10px] uppercase tracking-widest opacity-60">Kept</dt><dd className="mt-1 text-lg font-medium num">{w.savingsRate}%</dd></div>
          <div className="min-w-0"><dt className="font-mono text-[10px] uppercase tracking-widest opacity-60">#1 category</dt><dd className="mt-1 truncate text-lg font-medium">{w.topCategory?.name ?? '—'}</dd></div>
        </dl>
        <svg className="mt-8 h-8 w-full" viewBox="0 0 320 32" preserveAspectRatio="none" aria-hidden>
          <path d="M0 22c26 0 34-14 60-14s34 14 60 14 34-14 60-14 34 14 60 14 26-8 80-8" fill="none" stroke="#4c9db0" strokeWidth="3" strokeLinecap="round" />
        </svg>
      </div>
      <div data-w className="mt-8 flex flex-wrap gap-2" onClick={(e) => e.stopPropagation()} onPointerDown={(e) => e.stopPropagation()}>
        <button
          className="inline-flex h-11 items-center gap-2 rounded-full bg-[#ffebaf] px-5 text-sm font-medium text-[#0b2a32] active:scale-95"
          onClick={() => {
            navigator.clipboard?.writeText(text).then(
              () => toast({ tone: 'success', title: 'Copied', body: 'Your Wrapped summary is on the clipboard.' }),
              () => toast({ tone: 'warning', title: 'Couldn’t copy', body: 'Clipboard access was blocked.' }),
            );
          }}
        >
          <Copy size={15} /> Copy summary
        </button>
        <button className="inline-flex h-11 items-center gap-2 rounded-full border border-[#ffebaf]/40 px-5 text-sm active:scale-95" onClick={onReplay}>
          <RotateCcw size={15} /> Replay
        </button>
        <button className="inline-flex h-11 items-center gap-2 rounded-full border border-[#ffebaf]/40 px-5 text-sm active:scale-95" onClick={onClose}>
          Back to Cadence
        </button>
      </div>
    </>
  );
}

export default function WrappedPage() {
  const navigate = useNavigate();
  const user = useCurrentUser();
  const { txs, cats } = useUserData();
  const reduced = useReducedMotion();
  const w = useMemo(() => computeWrapped(txs, cats), [txs, cats]);
  const name = user?.name.split(' ')[0] ?? 'You';
  const story = useSlides(w, name);
  const total = story.length + 1; // + outro
  const [i, setI] = useState(0);
  const [paused, setPaused] = useState(false);
  const [held, setHeld] = useState(false);
  const progress = useRef(0);
  const bars = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const isOutro = i === total - 1;
  const slide = isOutro ? { id: 'outro', bg: INK, fg: VAN } : story[i];

  // leave to where they came from; a direct visit (no in-app history) lands on the overview
  const close = useCallback(() => ((window.history.state?.idx ?? 0) > 0 ? navigate(-1) : navigate('/')), [navigate]);
  const go = useCallback((d: number) => {
    progress.current = 0;
    setI((x) => Math.min(total - 1, Math.max(0, x + d)));
  }, [total]);

  // lock page scroll + focus the dialog
  useEffect(() => {
    const prev = document.documentElement.style.overflow;
    document.documentElement.style.overflow = 'hidden';
    root.current?.focus();
    return () => {
      document.documentElement.style.overflow = prev;
    };
  }, []);

  // story timer (rAF), writes progress straight to the active bar
  useEffect(() => {
    if (isOutro) return;
    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const dt = now - last;
      last = now;
      if (!paused && !held) progress.current += dt / DURATION;
      const bar = bars.current?.children[i]?.firstElementChild as HTMLElement | undefined;
      if (bar) bar.style.transform = `scaleX(${Math.min(1, progress.current)})`;
      if (progress.current >= 1) {
        go(1);
        return;
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [i, paused, held, isOutro, go]);

  // per-slide GSAP entrance
  useLayoutEffect(() => {
    const el = stage.current;
    if (!el || reduced) return;
    const ctx = gsap.context(() => {
      const words = el.querySelectorAll('[data-w]');
      const barsEls = el.querySelectorAll('[data-bar]');
      if (words.length) gsap.from(words, { yPercent: 115, opacity: 0, rotate: 3, duration: 1.1, ease: 'expo.out', stagger: 0.09, delay: 0.15 });
      if (barsEls.length) gsap.from(barsEls, { scaleY: 0, duration: 1.2, ease: 'expo.out', stagger: 0.06, delay: 0.5 });
    }, el);
    return () => ctx.revert();
  }, [i, reduced]);

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') close();
    else if (e.key === 'ArrowRight') go(1);
    else if (e.key === 'ArrowLeft') go(-1);
    else if (e.key === ' ') {
      e.preventDefault();
      setPaused((p) => !p);
    }
  };

  return createPortal(
    <div
      ref={root}
      role="dialog"
      aria-modal="true"
      aria-label="Cadence Wrapped, your year in review"
      tabIndex={-1}
      onKeyDown={onKey}
      data-lenis-prevent
      className="fixed inset-0 z-[95] select-none overflow-hidden outline-none"
      style={{ background: slide.bg, color: slide.fg, transition: 'background-color 700ms cubic-bezier(.7,0,.2,1), color 700ms' }}
    >
      {/* colour wipe between slides */}
      <AnimatePresence initial={false}>
        <motion.div
          key={slide.id + i}
          className="pointer-events-none absolute inset-0"
          style={{ background: slide.bg }}
          initial={{ clipPath: 'circle(0% at 85% 50%)' }}
          animate={{ clipPath: 'circle(150% at 85% 50%)' }}
          transition={{ duration: 0.9, ease: [0.7, 0, 0.2, 1] }}
        />
      </AnimatePresence>

      {(i === 0 || isOutro) && (
        <Stage className={cn('absolute inset-0', isOutro ? 'opacity-40' : 'opacity-90')} margin="0px">
          <VaultScene variant="storm" />
        </Stage>
      )}
      {i === 0 && <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(70%_60%_at_20%_60%,rgb(11_42_50/0.85),transparent)]" aria-hidden />}

      {/* oversized outlined slide numeral: editorial anchor for wide screens */}
      <span key={`n${i}`} aria-hidden className="display-serif pointer-events-none absolute -bottom-[0.12em] right-[3vw] hidden animate-[fade-in_1.2s_ease-out] text-[34vw] leading-none text-transparent opacity-25 lg:block" style={{ WebkitTextStroke: `1.5px ${slide.fg}` }}>
        {String(i + 1).padStart(2, '0')}
      </span>

      {/* progress */}
      <div ref={bars} className="absolute inset-x-4 top-4 z-20 flex gap-1.5 md:inset-x-8 md:top-6" aria-hidden>
        {Array.from({ length: total }, (_, k) => (
          <div key={k} className="h-[3px] flex-1 overflow-hidden rounded-full" style={{ background: 'color-mix(in oklab, currentColor 25%, transparent)' }}>
            <div className="h-full origin-left rounded-full bg-current" style={{ transform: `scaleX(${k < i || (isOutro && k === i) ? 1 : 0})` }} />
          </div>
        ))}
      </div>
      <div className="absolute inset-x-4 top-9 z-20 flex items-center justify-between md:inset-x-8 md:top-11">
        <span className="font-mono text-[11px] uppercase tracking-[0.22em] opacity-70">Cadence Wrapped · {i + 1}/{total}</span>
        <div className="flex gap-1">
          {!isOutro && (
            <button aria-label={paused ? 'Play' : 'Pause'} onClick={() => setPaused((p) => !p)} className="grid size-10 place-items-center rounded-full transition-colors hover:bg-[color-mix(in_oklab,currentColor_12%,transparent)]">
              {paused ? <Play size={18} /> : <Pause size={18} />}
            </button>
          )}
          <button aria-label="Close Wrapped" onClick={close} className="grid size-10 place-items-center rounded-full transition-colors hover:bg-[color-mix(in_oklab,currentColor_12%,transparent)]">
            <X size={20} />
          </button>
        </div>
      </div>

      {/* tap zones: left third = back, rest = next; hold anywhere to pause */}
      {!isOutro && (
        <div
          className="absolute inset-0 z-10 flex"
          onPointerDown={() => setHeld(true)}
          onPointerUp={() => setHeld(false)}
          onPointerLeave={() => setHeld(false)}
        >
          <button aria-label="Previous slide" className="h-full w-1/3 cursor-w-resize" onClick={() => go(-1)} />
          <button aria-label="Next slide" className="h-full flex-1 cursor-e-resize" onClick={() => go(1)} />
        </div>
      )}

      <div ref={stage} key={i} className={cn('relative flex h-full flex-col justify-center px-6 pb-12 pt-24 md:px-16 lg:px-24', isOutro ? 'z-20 items-start' : 'pointer-events-none z-[5]')} aria-live="polite">
        {isOutro ? (
          <Outro w={w} name={name} onReplay={() => { progress.current = 0; setI(0); }} onClose={close} />
        ) : (
          story[i].body
        )}
      </div>
    </div>,
    document.body,
  );
}
