import { useCallback, useEffect, useRef, useState } from 'react';
import { reducedMotionNow } from '@/hooks/useMotionPrefs';

const GLYPHS = '₹$€£¥%#*+=<>/\\|01';

/**
 * Decode effect: characters resolve left-to-right out of random currency/symbol glyphs.
 * Plays on mount (after `delay` ms) and again whenever `trigger` changes or the text is hovered.
 * The real text is always exposed to assistive tech via aria-label.
 */
export function Scramble({ text, delay = 0, className, trigger }: { text: string; delay?: number; className?: string; trigger?: unknown }) {
  const [out, setOut] = useState(text);
  const raf = useRef(0);
  const done = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const play = useCallback(() => {
    if (reducedMotionNow()) return setOut(text);
    cancelAnimationFrame(raf.current);
    clearTimeout(done.current);
    const start = performance.now();
    const dur = 380 + text.length * 32;
    // guarantee the real text lands even if frames are throttled (background tab, busy main thread)
    done.current = setTimeout(() => {
      cancelAnimationFrame(raf.current);
      setOut(text);
    }, dur + 80);
    const tick = (now: number) => {
      const p = Math.min(1, (now - start) / dur);
      const solved = Math.floor(p * text.length);
      setOut(
        text
          .split('')
          .map((c, i) => (i < solved || c === ' ' ? c : GLYPHS[(Math.random() * GLYPHS.length) | 0]))
          .join(''),
      );
      if (p < 1) raf.current = requestAnimationFrame(tick);
    };
    raf.current = requestAnimationFrame(tick);
  }, [text]);

  useEffect(() => {
    const t = setTimeout(play, delay);
    return () => {
      clearTimeout(t);
      clearTimeout(done.current);
      cancelAnimationFrame(raf.current);
    };
  }, [play, delay, trigger]);

  return (
    <span className={className} aria-label={text} onPointerEnter={play}>
      <span aria-hidden>{out}</span>
    </span>
  );
}
