import { useEffect, useRef, useState, type ReactNode } from 'react';
import { animate, motion, useMotionValue, useTransform, type AnimationPlaybackControls } from 'framer-motion';
import { reducedMotionNow } from '@/hooks/useMotionPrefs';
import { cn } from '@/utils/cn';

/**
 * Press-and-hold to confirm a consequential action (sign out). A ring draws around the glyph
 * while held; let go early and it springs back. A quick tap shows a "hold" hint instead of firing.
 * Keyboard users confirm with Enter/Space directly, since holding a key is not an accessible gesture.
 */
export function HoldButton({
  label, onConfirm, children, duration = 0.9, className,
}: { label: string; onConfirm: () => void; children: ReactNode; duration?: number; className?: string }) {
  const p = useMotionValue(0);
  const ctrl = useRef<AnimationPlaybackControls | null>(null);
  const [hint, setHint] = useState(false);
  const hintT = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const dash = useTransform(p, (v) => `${v * 100} 100`);
  const fill = useTransform(p, (v) => v * 0.9);

  useEffect(() => () => {
    ctrl.current?.stop();
    clearTimeout(hintT.current);
  }, []);

  const start = () => {
    ctrl.current?.stop();
    ctrl.current = animate(p, 1, {
      duration: reducedMotionNow() ? 0.4 : duration * (1 - p.get()),
      ease: 'linear',
      onComplete: () => {
        ctrl.current = null;
        onConfirm();
      },
    });
  };
  const cancel = () => {
    if (!ctrl.current) return;
    const early = p.get() < 0.25;
    ctrl.current.stop();
    ctrl.current = null;
    animate(p, 0, { type: 'spring', stiffness: 300, damping: 24 });
    if (early) {
      setHint(true);
      clearTimeout(hintT.current);
      hintT.current = setTimeout(() => setHint(false), 1400);
    }
  };

  return (
    <span className="relative inline-grid">
      <button
        type="button"
        aria-label={label}
        title={`Hold to ${label.toLowerCase()}`}
        className={cn('hold-btn grid size-9 place-items-center rounded-full', className)}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          start();
        }}
        onPointerUp={cancel}
        onPointerCancel={cancel}
        onLostPointerCapture={cancel}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onConfirm();
          }
        }}
        onContextMenu={(e) => e.preventDefault()}
      >
        <motion.span className="hold-fill rounded-full" style={{ scale: fill, opacity: fill, transformOrigin: '50% 50%' }} aria-hidden />
        <svg viewBox="0 0 36 36" className="pointer-events-none absolute inset-0 size-full -rotate-90" aria-hidden>
          <circle cx="18" cy="18" r="16.5" fill="none" stroke="currentColor" strokeOpacity="0.18" strokeWidth="1.2" />
          <motion.circle cx="18" cy="18" r="16.5" fill="none" stroke="var(--neg)" strokeWidth="2" strokeLinecap="round" pathLength={100} style={{ strokeDasharray: dash }} />
        </svg>
        <span className="relative">{children}</span>
      </button>
      <motion.span
        role="status"
        aria-live="polite"
        initial={false}
        animate={hint ? { opacity: 1, y: 0, scale: 1 } : { opacity: 0, y: 6, scale: 0.9 }}
        transition={{ type: 'spring', stiffness: 500, damping: 26 }}
        className="pointer-events-none absolute bottom-[calc(100%+8px)] right-0 whitespace-nowrap rounded-[8px] bg-[var(--neg)] px-2 py-1 text-[11px] font-medium text-white shadow-md"
      >
        {hint ? `Hold to ${label.toLowerCase()}` : ''}
      </motion.span>
    </span>
  );
}
