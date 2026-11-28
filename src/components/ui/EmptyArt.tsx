import { motion, type SVGMotionProps } from 'framer-motion';

export type ArtKind = 'receipt' | 'jar' | 'chart' | 'calendar' | 'search';

/** Pick an illustration from the empty state's own wording. */
export function artFor(title: string): ArtKind {
  const t = title.toLowerCase();
  if (/goal|saving|contribut|account|debt|group/.test(t)) return 'jar';
  if (/budget|insight|growth|data/.test(t)) return 'chart';
  if (/schedul|recurring|week|upcoming|nothing needs/.test(t)) return 'calendar';
  if (/match|found|search|filter/.test(t)) return 'search';
  return 'receipt';
}

const draw = (i: number): SVGMotionProps<SVGPathElement> => ({
  initial: { pathLength: 0, opacity: 0 },
  whileInView: { pathLength: 1, opacity: 1 },
  viewport: { once: true },
  transition: { pathLength: { duration: 1.1, delay: 0.1 + i * 0.12, ease: [0.65, 0, 0.35, 1] }, opacity: { duration: 0.2, delay: 0.1 + i * 0.12 } },
});

const pop = (delay: number) => ({
  initial: { scale: 0, opacity: 0 },
  whileInView: { scale: 1, opacity: 1 },
  viewport: { once: true },
  transition: { type: 'spring' as const, stiffness: 420, damping: 14, delay },
});

/**
 * Hand-drawn line illustrations for empty states. Strokes draw themselves in when scrolled into
 * view; a single accent shape pops on last. Inherits colour from the surrounding text.
 */
export function EmptyArt({ kind }: { kind: ArtKind }) {
  const S = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const };
  return (
    <svg viewBox="0 0 160 110" className="h-[96px] w-[140px] text-fg-3" aria-hidden>
      {/* ground line common to all */}
      <motion.path d="M 18 98 C 50 96 110 100 142 97" {...S} strokeOpacity={0.4} {...draw(0)} />
      {kind === 'receipt' && (
        <>
          <motion.path d="M 54 14 H 106 V 88 L 99 83 L 92 88 L 85 83 L 78 88 L 71 83 L 64 88 L 57 83 L 54 86 Z" {...S} {...draw(1)} />
          <motion.path d="M 63 30 H 97 M 63 41 H 90 M 63 52 H 94 M 63 66 H 79" {...S} strokeOpacity={0.55} {...draw(2)} />
          <motion.g {...pop(1.2)} style={{ transformOrigin: '116px 70px' }}>
            <circle cx="116" cy="70" r="12" fill="var(--accent)" stroke="currentColor" strokeWidth="1.6" />
            <path d="M 112 70 C 114 64 118 76 120 70" fill="none" stroke="var(--accent-ink)" strokeWidth="1.6" strokeLinecap="round" />
          </motion.g>
        </>
      )}
      {kind === 'jar' && (
        <>
          <motion.path d="M 62 26 H 98 M 64 26 V 34 C 52 40 50 52 50 64 V 86 C 50 92 54 94 60 94 H 100 C 106 94 110 92 110 86 V 64 C 110 52 108 40 96 34 V 26" {...S} {...draw(1)} />
          <motion.path d="M 56 70 C 70 66 90 74 104 68" {...S} strokeOpacity={0.5} {...draw(2)} />
          <motion.g
            initial={{ y: -40, opacity: 0 }}
            whileInView={{ y: 0, opacity: 1 }}
            viewport={{ once: true }}
            transition={{ type: 'spring', stiffness: 260, damping: 11, delay: 1.1 }}
          >
            <ellipse cx="80" cy="12" rx="10" ry="4.5" fill="var(--accent)" stroke="currentColor" strokeWidth="1.6" />
          </motion.g>
        </>
      )}
      {kind === 'chart' && (
        <>
          <motion.path d="M 34 16 V 88 H 130" {...S} {...draw(1)} />
          <motion.path d="M 40 70 C 58 70 62 60 76 62 C 92 64 96 52 110 54 L 124 50" {...S} strokeDasharray="4 5" strokeOpacity={0.6} {...draw(2)} />
          <motion.g {...pop(1.3)} style={{ transformOrigin: '124px 34px' }}>
            <path d="M 124 22 L 127 31 L 136 34 L 127 37 L 124 46 L 121 37 L 112 34 L 121 31 Z" fill="var(--accent)" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
          </motion.g>
        </>
      )}
      {kind === 'calendar' && (
        <>
          <motion.path d="M 46 24 H 114 C 118 24 120 26 120 30 V 86 C 120 90 118 92 114 92 H 46 C 42 92 40 90 40 86 V 30 C 40 26 42 24 46 24 Z M 40 40 H 120" {...S} {...draw(1)} />
          <motion.path d="M 60 16 V 30 M 100 16 V 30" {...S} {...draw(2)} />
          <motion.path d="M 54 54 H 62 M 76 54 H 84 M 98 54 H 106 M 54 72 H 62 M 76 72 H 84" {...S} strokeOpacity={0.5} {...draw(3)} />
          <motion.g {...pop(1.3)} style={{ transformOrigin: '102px 72px' }}>
            <circle cx="102" cy="72" r="7" fill="var(--accent)" stroke="currentColor" strokeWidth="1.6" />
          </motion.g>
        </>
      )}
      {kind === 'search' && (
        <>
          <motion.path d="M 30 40 H 70 M 30 54 H 58 M 30 68 H 64" {...S} strokeOpacity={0.45} strokeDasharray="3 5" {...draw(1)} />
          <motion.path d="M 108 50 m -22 0 a 22 22 0 1 0 44 0 a 22 22 0 1 0 -44 0 M 124 66 L 140 84" {...S} strokeWidth={2} {...draw(2)} />
          <motion.g {...pop(1.3)} style={{ transformOrigin: '108px 50px' }}>
            <circle cx="108" cy="50" r="5" fill="var(--accent)" />
          </motion.g>
        </>
      )}
    </svg>
  );
}
