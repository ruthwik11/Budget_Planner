import { useEffect, useLayoutEffect, useRef, type ReactNode } from 'react';
import Lenis from 'lenis';
import { motion } from 'framer-motion';
import { useLocation } from 'react-router';
import { gsap, ScrollTrigger } from './gsap';
import { isTouchDevice, useReducedMotion, reducedMotionNow } from '@/hooks/useMotionPrefs';
import { usePrefs } from '@/store/prefs';
import { EASE } from '@/constants/motion';
import { Wordmark } from '@/components/layout/Wordmark';

// ───────────────────────── Preloader ─────────────────────────

/**
 * Boot preloader, once per session: a giant serif counter runs 000 → 100 while the wave glyph
 * draws and a hairline fills; then the stage splits horizontally, the halves sliding apart to
 * reveal the app (or the login screen) underneath.
 */
export function Preloader({ onDone }: { onDone: () => void }) {
  const root = useRef<HTMLDivElement>(null);
  const done = useRef(onDone);
  done.current = onDone;

  useLayoutEffect(() => {
    if (reducedMotionNow()) {
      done.current();
      return;
    }
    // never let the curtain trap the app if frames are throttled (background tab)
    const bail = setTimeout(() => done.current(), 6000);
    const ctx = gsap.context(() => {
      const count = root.current!.querySelectorAll<HTMLElement>('[data-count]');
      const o = { v: 0 };
      const tl = gsap.timeline({ onComplete: () => done.current() });
      tl.from('[data-pre-mark]', { yPercent: 110, duration: 0.8, ease: 'expo.out' })
        .from('[data-pre-meta]', { opacity: 0, y: 10, duration: 0.5, stagger: 0.08 }, 0.15)
        .to(
          o,
          {
            v: 100,
            duration: 1.7,
            ease: 'power2.inOut',
            onUpdate: () => {
              const t = String(Math.round(o.v)).padStart(3, '0');
              count.forEach((el) => (el.textContent = t));
            },
          },
          0.1,
        )
        .fromTo('[data-pre-bar]', { scaleX: 0 }, { scaleX: 1, duration: 1.7, ease: 'power2.inOut' }, 0.1)
        .to('[data-pre-mark], [data-pre-meta]', { yPercent: -120, opacity: 0, duration: 0.45, ease: 'power3.in', stagger: 0.03 }, '+=0.15')
        .to('[data-pre-num]', { yPercent: 30, opacity: 0, duration: 0.5, ease: 'power3.in' }, '<')
        .to('[data-half="top"]', { yPercent: -100, duration: 1, ease: 'expo.inOut' }, '-=0.1')
        .to('[data-half="bottom"]', { yPercent: 100, duration: 1, ease: 'expo.inOut' }, '<');
    }, root);
    return () => {
      clearTimeout(bail);
      ctx.revert();
    };
  }, []);

  // Each half carries a copy of the stage, clipped to its half, so the split cuts through the art.
  const stage = (
    <div className="absolute inset-0 h-dvh">
      <div className="absolute inset-0 grid place-items-center">
        <div className="overflow-hidden pb-2">
          <div data-pre-mark>
            <Wordmark size={64} live />
          </div>
        </div>
      </div>
      <div className="absolute inset-x-6 top-6 flex justify-between font-mono text-[10px] uppercase tracking-[0.2em] text-[#ffebaf]/60 md:inset-x-10 md:top-8">
        <span data-pre-meta>Cadence · ledger</span>
        <span data-pre-meta>money, in rhythm</span>
      </div>
      <div className="absolute inset-x-6 bottom-6 md:inset-x-10 md:bottom-8">
        <div className="mb-4 h-px bg-[#ffebaf]/15">
          <div data-pre-bar className="h-full origin-left bg-[#ffebaf]" />
        </div>
        <div className="flex items-end justify-between">
          <span data-pre-meta className="font-mono text-[10px] uppercase tracking-[0.2em] text-[#ffebaf]/60">
            Loading your ledger
          </span>
          <span data-pre-num className="font-serif text-[clamp(5rem,16vw,13rem)] italic leading-[0.8] tracking-[-0.04em] text-[#ffebaf]">
            <span data-count>000</span>
          </span>
        </div>
      </div>
    </div>
  );

  return (
    <div ref={root} className="pointer-events-none fixed inset-0 z-[200] text-[#ffebaf]" style={{ ['--accent' as string]: '#ffebaf', ['--accent-ink' as string]: '#123f4a' }} aria-hidden>
      <div data-half="top" className="absolute inset-x-0 top-0 h-1/2 overflow-hidden bg-[#123f4a]">
        {stage}
      </div>
      <div data-half="bottom" className="absolute inset-x-0 bottom-0 h-1/2 overflow-hidden bg-[#123f4a]">
        <div className="absolute inset-x-0 bottom-0 h-dvh">{stage}</div>
      </div>
    </div>
  );
}

// ───────────────────────── Smooth scroll ─────────────────────────

let activeLenis: Lenis | null = null;

/** Scroll to an element through Lenis when it's running (native smooth scroll is overridden by it). */
export function scrollToElement(el: HTMLElement | null, offset = -96) {
  if (!el) return;
  if (activeLenis) activeLenis.scrollTo(el, { offset, duration: 1.2 });
  else window.scrollTo({ top: el.getBoundingClientRect().top + window.scrollY + offset, behavior: reducedMotionNow() ? 'auto' : 'smooth' });
}

/** Lenis with TTM's tuning (1.2s, expo-out), driven by GSAP's ticker so ScrollTrigger stays in sync. */
export function SmoothScroll() {
  const enabled = usePrefs((s) => s.smoothScroll);
  const reduced = useReducedMotion();
  const { pathname } = useLocation();
  const lenisRef = useRef<Lenis | null>(null);

  useEffect(() => {
    if (!enabled || reduced) return;
    const lenis = new Lenis({
      duration: 1.2,
      easing: (t) => Math.min(1, 1.001 - Math.pow(2, -10 * t)),
      smoothWheel: true,
      syncTouch: false,
    });
    lenisRef.current = lenis;
    activeLenis = lenis;
    lenis.on('scroll', ScrollTrigger.update);
    const tick = (time: number) => lenis.raf(time * 1000);
    gsap.ticker.add(tick);
    gsap.ticker.lagSmoothing(0);
    return () => {
      gsap.ticker.remove(tick);
      lenis.destroy();
      lenisRef.current = null;
      if (activeLenis === lenis) activeLenis = null;
    };
  }, [enabled, reduced]);

  useEffect(() => {
    if (lenisRef.current) lenisRef.current.scrollTo(0, { immediate: true });
    else window.scrollTo(0, 0);
    // Layouts change per route, so trigger positions need recomputing. With motion on, PageTransition
    // refreshes once its entry settles; refreshing mid-animation too made content jump on phones.
    if (!reduced) return;
    const t = setTimeout(() => ScrollTrigger.refresh(), 120);
    return () => clearTimeout(t);
  }, [pathname, reduced]);

  return null;
}

// ───────────────────────── Page transition ─────────────────────────

/**
 * Route content enters by rising 14px out of a soft blur; exit is quicker and quieter.
 * Phones skip the blur: a filter over the whole page (3D canvases included) flashes on mobile GPUs.
 * The filter is cleared once the entry settles, so no page ever keeps a filtered ancestor.
 */
const TOUCH = isTouchDevice();
export function PageTransition({ children }: { children: ReactNode }) {
  const reduced = useReducedMotion();
  if (reduced) return <>{children}</>;
  return (
    <motion.div
      initial={TOUCH ? { opacity: 0, y: 10 } : { opacity: 0, y: 14, filter: 'blur(5px)' }}
      animate={
        TOUCH
          ? { opacity: 1, y: 0, transition: { duration: 0.35, ease: EASE.outQuint }, transitionEnd: { transform: 'none' } }
          : { opacity: 1, y: 0, filter: 'blur(0px)', transition: { duration: 0.5, ease: EASE.outQuint }, transitionEnd: { filter: 'none', transform: 'none' } }
      }
      exit={TOUCH ? { opacity: 0, transition: { duration: 0.2 } } : { opacity: 0, y: -6, filter: 'blur(3px)', transition: { duration: 0.34, ease: EASE.inOut } }}
      onAnimationComplete={() => ScrollTrigger.refresh()}
    >
      {children}
    </motion.div>
  );
}
