import { useSyncExternalStore } from 'react';
import { usePrefs } from '@/store/prefs';

const q = typeof window !== 'undefined' ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
const subscribe = (cb: () => void) => {
  q?.addEventListener('change', cb);
  return () => q?.removeEventListener('change', cb);
};

/** True when motion should be reduced — OS setting or in-app override. */
export function useReducedMotion(): boolean {
  const sys = useSyncExternalStore(subscribe, () => !!q?.matches, () => false);
  const pref = usePrefs((s) => s.reduceMotion);
  return pref === 'on' ? true : pref === 'off' ? false : sys;
}

/**
 * Touch-first device (phone, tablet). These scroll on the compositor thread, so scroll-linked JS
 * effects (parallax scrubs) visibly jitter, and animated `filter` over large areas flashes.
 */
export const isTouchDevice = (): boolean => typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches;

/** Non-hook check for imperative code (GSAP callbacks). */
export function reducedMotionNow(): boolean {
  const pref = usePrefs.getState().reduceMotion;
  return pref === 'on' ? true : pref === 'off' ? false : !!q?.matches;
}
