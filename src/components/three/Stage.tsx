import { Component, createContext, Suspense, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { usePrefs } from '@/store/prefs';
import { useReducedMotion } from '@/hooks/useMotionPrefs';
import { cn } from '@/utils/cn';

/**
 * <Stage> is the only 3D entry point the app imports eagerly, and it never imports three.js.
 * It decides *whether* and *when* a scene may exist:
 *  - capability: WebGL2 present, not a low-memory / data-saver device (or the user forced it on/off)
 *  - proximity:  the scene's chunk is fetched only when the stage nears the viewport
 *  - visibility: scenes read `visible` and stop their render loop when off-screen or the tab is hidden
 *  - failure:    a crashed or lost context drops back to the static fallback
 */

interface StageState {
  visible: boolean;
  reduced: boolean;
  coarse: boolean;
}
const StageCtx = createContext<StageState>({ visible: true, reduced: false, coarse: false });
export const useStage = () => useContext(StageCtx);

let webgl: boolean | null = null;
function hasWebGL2() {
  if (webgl !== null) return webgl;
  try {
    const c = document.createElement('canvas');
    const gl = c.getContext('webgl2');
    webgl = !!gl;
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
  } catch {
    webgl = false;
  }
  return webgl;
}

/** Whether 3D scenes should render on this device, honouring the Settings override. */
export function use3D(): boolean {
  const pref = usePrefs((s) => s.effects3d);
  if (pref === 'off') return false;
  if (typeof window === 'undefined' || !hasWebGL2()) return false;
  if (pref === 'on') return true;
  const nav = navigator as Navigator & { deviceMemory?: number; connection?: { saveData?: boolean } };
  if (nav.connection?.saveData) return false;
  if (nav.deviceMemory !== undefined && nav.deviceMemory < 4) return false;
  if ((nav.hardwareConcurrency ?? 8) < 4) return false;
  return true;
}

class SceneBoundary extends Component<{ fallback: ReactNode; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(e: Error) {
    console.warn('[stage] 3D scene failed, showing fallback:', e.message);
  }
  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

export function Stage({
  children,
  fallback = null,
  className,
  label,
  margin = '200px',
}: {
  children: ReactNode;
  fallback?: ReactNode;
  className?: string;
  /** Accessible description of what the scene shows. Omit for purely decorative scenes. */
  label?: string;
  margin?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const enabled = use3D();
  const reduced = useReducedMotion();
  const [near, setNear] = useState(false);
  const [inView, setInView] = useState(false);
  const [pageVisible, setPageVisible] = useState(() => typeof document === 'undefined' || document.visibilityState === 'visible');
  const [coarse] = useState(() => typeof window !== 'undefined' && matchMedia('(pointer: coarse)').matches);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(
      ([e]) => {
        setInView(e.isIntersecting);
        if (e.isIntersecting) setNear(true);
      },
      { rootMargin: margin },
    );
    io.observe(el);
    const onVis = () => setPageVisible(document.visibilityState === 'visible');
    document.addEventListener('visibilitychange', onVis);
    return () => {
      io.disconnect();
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [margin]);

  const live = enabled && near;
  return (
    <div ref={ref} className={cn(!/\b(absolute|fixed)\b/.test(className ?? '') && 'relative', className)} role={label ? 'img' : undefined} aria-label={label} aria-hidden={label ? undefined : true}>
      {!live && fallback}
      {live && (
        <SceneBoundary fallback={fallback}>
          <Suspense fallback={fallback}>
            <StageCtx.Provider value={{ visible: inView && pageVisible, reduced, coarse }}>{children}</StageCtx.Provider>
          </Suspense>
        </SceneBoundary>
      )}
    </div>
  );
}
