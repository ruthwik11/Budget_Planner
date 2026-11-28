import { useEffect, useState } from 'react';
import { animate, motion, useMotionValue, useTransform } from 'framer-motion';
import { useReducedMotion } from '@/hooks/useMotionPrefs';

// Both shapes use identical, fully explicit commands so the path morph interpolates cleanly.
const WAVE = 'M 7.5 20.5 C 10.1 20.5 10.9 11.5 13.5 11.5 C 16.1 11.5 16.9 20.5 19.5 20.5 C 22.1 20.5 22.1 15.5 24.5 15.5';
const WAVE_FLIP = 'M 7.5 15.5 C 10.1 15.5 10.9 20.5 13.5 20.5 C 16.1 20.5 16.9 11.5 19.5 11.5 C 22.1 11.5 22.1 20.5 24.5 20.5';
const NUM = /-?\d+(\.\d+)?/g;
const A = WAVE.match(NUM)!.map(Number);
const B = WAVE_FLIP.match(NUM)!.map(Number);
/** Interpolate the two same-structure paths number by number (t: 0 → WAVE, 1 → WAVE_FLIP). */
function morph(t: number) {
  let i = 0;
  return WAVE.replace(NUM, () => {
    const v = A[i] + (B[i] - A[i]) * t;
    i++;
    return v.toFixed(2);
  });
}

/**
 * Cadence wordmark: a hand-drawn cash-flow wave glyph + lowercase name.
 * `live` animates it: the wave draws itself on mount, then breathes between two shapes
 * (morphing the SVG path), and speeds up on hover.
 */
export function Glyph({ size = 26, live = false, hot = false }: { size?: number; live?: boolean; hot?: boolean }) {
  const reduced = useReducedMotion();
  const animated = live && !reduced;
  const t = useMotionValue(0);
  const d = useTransform(t, morph);
  useEffect(() => {
    if (!animated) return;
    const c = animate(t, [0, 1, 0], { duration: hot ? 1.1 : 4.5, repeat: Infinity, ease: 'easeInOut', delay: hot ? 0 : 1.4 });
    return () => c.stop();
  }, [animated, hot, t]);
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden className="shrink-0 overflow-visible">
      <motion.rect
        width="32"
        height="32"
        rx="8.5"
        fill="var(--accent)"
        initial={animated ? { scale: 0.6, rotate: -25, opacity: 0 } : false}
        animate={{ scale: hot ? 1.08 : 1, rotate: hot ? -6 : 0, opacity: 1 }}
        transition={{ type: 'spring', stiffness: 300, damping: 14 }}
        style={{ transformOrigin: '16px 16px' }}
      />
      <motion.path
        d={animated ? d : WAVE}
        fill="none"
        stroke="var(--accent-ink)"
        strokeWidth="2.6"
        strokeLinecap="round"
        initial={animated ? { pathLength: 0 } : false}
        animate={{ pathLength: 1 }}
        transition={animated ? { duration: 1.2, delay: 0.2, ease: [0.65, 0, 0.35, 1] } : undefined}
      />
    </svg>
  );
}

export function Wordmark({ size = 22, live = false }: { size?: number; live?: boolean }) {
  const [hot, setHot] = useState(false);
  const letters = 'cadence'.split('');
  return (
    <span
      className="inline-flex items-center gap-[0.4em] font-medium tracking-[-0.04em]"
      style={{ fontSize: size }}
      onPointerEnter={() => setHot(true)}
      onPointerLeave={() => setHot(false)}
    >
      <Glyph size={size * 1.15} live={live} hot={hot} />
      {live ? (
        <span className="inline-flex" aria-label="cadence">
          {letters.map((l, i) => (
            <motion.span
              key={i}
              aria-hidden
              className="inline-block"
              initial={{ y: '110%', opacity: 0 }}
              animate={{ y: hot ? [0, -3, 0] : 0, opacity: 1 }}
              transition={hot ? { duration: 0.45, delay: i * 0.035, ease: [0.3, 1.4, 0.5, 1] } : { duration: 0.7, delay: 0.3 + i * 0.04, ease: [0.22, 1, 0.36, 1] }}
            >
              {l}
            </motion.span>
          ))}
        </span>
      ) : (
        'cadence'
      )}
    </span>
  );
}
