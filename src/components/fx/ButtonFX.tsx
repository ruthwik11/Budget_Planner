import { useEffect } from 'react';
import { reducedMotionNow } from '@/hooks/useMotionPrefs';

/**
 * App-wide button physics, applied to *every* interactive control without touching its markup:
 *
 *  1. Cursor glow: a soft light tinted with the button's own text colour follows the pointer
 *     (pointermove writes --bx/--by; the CSS radial-gradient lives in index.css @layer base).
 *  2. Ripple: on press, a ring expands from the exact touch point. It is drawn in a fixed overlay
 *     clipped to the control's rect and border-radius, so no button needs position/overflow
 *     changes and no layout can break. Keyboard activation ripples from the centre.
 *  3. Press: CSS `scale` (an independent transform property, so it composes with any existing
 *     transform) squashes the control while held.
 */
const SEL = 'button, [role="button"], [role="tab"], [role="radio"], [role="option"], [role="menuitem"], a[class*="rounded"]';

function target(e: Event): HTMLElement | null {
  const el = (e.target as Element | null)?.closest?.(SEL) as HTMLElement | null;
  if (!el || el.matches(':disabled, [aria-disabled="true"]') || el.closest('[data-no-fx]')) return null;
  return el;
}

function ripple(el: HTMLElement, x: number, y: number) {
  if (reducedMotionNow()) return;
  const r = el.getBoundingClientRect();
  if (r.width < 8 || r.height < 8) return;
  const cs = getComputedStyle(el);
  const host = document.createElement('span');
  host.setAttribute('aria-hidden', 'true');
  Object.assign(host.style, {
    position: 'fixed',
    left: `${r.left}px`,
    top: `${r.top}px`,
    width: `${r.width}px`,
    height: `${r.height}px`,
    borderRadius: cs.borderRadius,
    overflow: 'hidden',
    pointerEvents: 'none',
    zIndex: '2147483000',
    contain: 'strict',
  } satisfies Partial<CSSStyleDeclaration>);
  const size = Math.hypot(Math.max(x - r.left, r.right - x), Math.max(y - r.top, r.bottom - y)) * 2;
  const dot = document.createElement('span');
  Object.assign(dot.style, {
    position: 'absolute',
    left: `${x - r.left - size / 2}px`,
    top: `${y - r.top - size / 2}px`,
    width: `${size}px`,
    height: `${size}px`,
    borderRadius: '50%',
    background: `radial-gradient(circle, color-mix(in oklab, ${cs.color} 26%, transparent) 0%, color-mix(in oklab, ${cs.color} 14%, transparent) 55%, transparent 70%)`,
  } satisfies Partial<CSSStyleDeclaration>);
  host.appendChild(dot);
  document.body.appendChild(host);
  dot.animate([{ transform: 'scale(0)', opacity: 1 }, { transform: 'scale(1)', opacity: 1, offset: 0.55 }, { transform: 'scale(1.08)', opacity: 0 }], {
    duration: 620,
    easing: 'cubic-bezier(.2,.8,.3,1)',
  }).onfinish = () => host.remove();
}

export function ButtonFX() {
  useEffect(() => {
    let last: HTMLElement | null = null;
    const move = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse') return;
      const el = target(e);
      if (last && last !== el) last.style.removeProperty('--bx');
      last = el;
      if (!el) return;
      const r = el.getBoundingClientRect();
      el.style.setProperty('--bx', `${(e.clientX - r.left).toFixed(0)}px`);
      el.style.setProperty('--by', `${(e.clientY - r.top).toFixed(0)}px`);
    };
    const down = (e: PointerEvent) => {
      if (e.button !== 0) return;
      const el = target(e);
      if (el) ripple(el, e.clientX, e.clientY);
    };
    const click = (e: MouseEvent) => {
      if (e.detail !== 0) return; // pointer clicks already rippled on pointerdown
      const el = target(e);
      if (!el) return;
      const r = el.getBoundingClientRect();
      ripple(el, r.left + r.width / 2, r.top + r.height / 2);
    };
    document.addEventListener('pointermove', move, { passive: true });
    document.addEventListener('pointerdown', down, { passive: true });
    document.addEventListener('click', click, true);
    return () => {
      document.removeEventListener('pointermove', move);
      document.removeEventListener('pointerdown', down);
      document.removeEventListener('click', click, true);
    };
  }, []);
  return null;
}
