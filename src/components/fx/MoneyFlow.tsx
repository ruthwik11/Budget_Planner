import { useEffect, useMemo, useRef, useState } from 'react';
import { reducedMotionNow } from '@/hooks/useMotionPrefs';
import { cn } from '@/utils/cn';
import { useThemeTokens } from '@/components/three/useThemeTokens';

/**
 * Money River: a three-column Sankey (sources → you → destinations) drawn on a 2D canvas,
 * with particles streaming along each ribbon. Particle density follows the amount, so the
 * fattest flows visibly carry the most money. Labels are real DOM text (selectable,
 * screen-reader friendly); the canvas is decorative. Pauses off-screen; under reduced
 * motion it draws the ribbons once with no particles.
 */
export interface FlowNode {
  id: string;
  label: string;
  amount: number; // minor units, positive
  color: string;
  value: string; // formatted
}

interface Layout {
  y: number;
  h: number;
}

const PAD = 10;
const NODE_W = 10;

function stack(nodes: FlowNode[], height: number, total: number): Layout[] {
  const gaps = PAD * Math.max(0, nodes.length - 1);
  const usable = Math.max(10, height - gaps);
  let y = 0;
  return nodes.map((n) => {
    const h = Math.max(3, (n.amount / Math.max(1, total)) * usable);
    const l = { y, h };
    y += h + PAD;
    return l;
  });
}

/** Push label centres apart so two-line labels never overlap, keeping them inside [0, H]. */
function relax(ys: number[], min: number, H: number): number[] {
  const out = [...ys];
  for (let i = 1; i < out.length; i++) if (out[i] - out[i - 1] < min) out[i] = out[i - 1] + min;
  const over = out.length ? out[out.length - 1] - (H - min / 2) : 0;
  if (over > 0) for (let i = out.length - 1; i >= 0; i--) {
    out[i] -= over;
    if (i > 0 && out[i] - out[i - 1] >= min) break;
  }
  for (let i = out.length - 2; i >= 0; i--) if (out[i + 1] - out[i] < min) out[i] = out[i + 1] - min;
  return out.map((y) => Math.max(min / 2, y));
}

interface Ribbon {
  x0: number; y0: number; x1: number; y1: number; w: number; color: string; weight: number;
}

export function MoneyFlow({ sources, sinks, center, className, height = 340 }: {
  sources: FlowNode[];
  sinks: FlowNode[];
  center: { label: string; value: string };
  className?: string;
  height?: number;
}) {
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [w, setW] = useState(0);
  const theme = useThemeTokens().theme;

  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(e.contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const totalIn = sources.reduce((a, n) => a + n.amount, 0);
  const totalOut = sinks.reduce((a, n) => a + n.amount, 0);
  const total = Math.max(totalIn, totalOut, 1);
  const H = height;
  const labelW = w < 560 ? 92 : 150;
  const xL = labelW;
  const xR = w - labelW;
  const xC = w / 2;

  const geo = useMemo(() => {
    if (!w) return null;
    const L = stack(sources, H * (totalIn / total), total);
    const R = stack(sinks, H * (totalOut / total), total);
    const offL = (H - (L.at(-1) ? L.at(-1)!.y + L.at(-1)!.h : 0)) / 2;
    const offR = (H - (R.at(-1) ? R.at(-1)!.y + R.at(-1)!.h : 0)) / 2;
    const cH = Math.max(8, (Math.max(totalIn, totalOut) / total) * (H - PAD * 4));
    const cY = (H - cH) / 2;
    const ribbons: Ribbon[] = [];
    let cin = cY + (cH - (totalIn / total) * (H - PAD * 4)) / 2;
    sources.forEach((n, i) => {
      const h = L[i].h;
      const hc = (n.amount / total) * (H - PAD * 4);
      ribbons.push({ x0: xL + NODE_W, y0: offL + L[i].y + h / 2, x1: xC - NODE_W / 2, y1: cin + hc / 2, w: Math.min(h, hc), color: n.color, weight: n.amount });
      cin += hc;
    });
    let cout = cY + (cH - (totalOut / total) * (H - PAD * 4)) / 2;
    sinks.forEach((n, i) => {
      const h = R[i].h;
      const hc = (n.amount / total) * (H - PAD * 4);
      ribbons.push({ x0: xC + NODE_W / 2, y0: cout + hc / 2, x1: xR - NODE_W, y1: offR + R[i].y + h / 2, w: Math.min(h, hc), color: n.color, weight: n.amount });
      cout += hc;
    });
    const labL = relax(L.map((l) => offL + l.y + l.h / 2), 30, H);
    const labR = relax(R.map((l) => offR + l.y + l.h / 2), 30, H);
    return { L, R, offL, offR, cY, cH, ribbons, labL, labR };
  }, [w, H, sources, sinks, totalIn, totalOut, total, xL, xR, xC]);

  useEffect(() => {
    const c = canvas.current;
    if (!c || !geo || !w) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    c.width = w * dpr;
    c.height = H * dpr;
    const ctx = c.getContext('2d')!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const cs = getComputedStyle(c);
    const fg = cs.getPropertyValue('--fg').trim() || '#11343d';
    // additive glow reads on the dark theme; on cream it washes out, so draw normally there
    const dark = theme === 'dark';

    const bez = (r: Ribbon, t: number) => {
      const mx = (r.x0 + r.x1) / 2;
      const u = 1 - t;
      const x = u * u * u * r.x0 + 3 * u * u * t * mx + 3 * u * t * t * mx + t * t * t * r.x1;
      const y = u * u * u * r.y0 + 3 * u * u * t * r.y0 + 3 * u * t * t * r.y1 + t * t * t * r.y1;
      return [x, y] as const;
    };

    // particles: count per ribbon ∝ weight
    const maxW = Math.max(...geo.ribbons.map((r) => r.weight), 1);
    const parts = geo.ribbons.flatMap((r, ri) =>
      Array.from({ length: Math.max(2, Math.round((r.weight / maxW) * 46)) }, () => ({
        ri, t: Math.random(), off: (Math.random() - 0.5) * 0.8, v: 0.12 + Math.random() * 0.16, s: 0.8 + Math.random() * 1.6,
      })),
    );

    const drawStatic = () => {
      ctx.clearRect(0, 0, w, H);
      for (const r of geo.ribbons) {
        const mx = (r.x0 + r.x1) / 2;
        ctx.beginPath();
        ctx.moveTo(r.x0, r.y0);
        ctx.bezierCurveTo(mx, r.y0, mx, r.y1, r.x1, r.y1);
        ctx.strokeStyle = r.color;
        ctx.globalAlpha = dark ? 0.22 : 0.3;
        ctx.lineWidth = Math.max(1.5, r.w);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
      // nodes
      ctx.fillStyle = fg;
      sources.forEach((n, i) => {
        ctx.fillStyle = n.color;
        ctx.fillRect(xL, geo.offL + geo.L[i].y, NODE_W, geo.L[i].h);
      });
      sinks.forEach((n, i) => {
        ctx.fillStyle = n.color;
        ctx.fillRect(xR - NODE_W, geo.offR + geo.R[i].y, NODE_W, geo.R[i].h);
      });
      ctx.fillStyle = fg;
      ctx.globalAlpha = 0.9;
      ctx.beginPath();
      ctx.roundRect(xC - NODE_W / 2, geo.cY, NODE_W, geo.cH, 4);
      ctx.fill();
      ctx.globalAlpha = 1;
    };

    if (reducedMotionNow()) {
      drawStatic();
      return;
    }

    let raf = 0;
    let last = performance.now();
    let running = true;
    const io = new IntersectionObserver(([e]) => {
      running = e.isIntersecting;
      if (running) {
        last = performance.now();
        raf = requestAnimationFrame(frame);
      }
    });
    io.observe(c);

    function frame(now: number) {
      if (!running) return;
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      drawStatic();
      ctx.globalCompositeOperation = dark ? 'lighter' : 'source-over';
      for (const p of parts) {
        const r = geo!.ribbons[p.ri];
        p.t += p.v * dt;
        if (p.t > 1) p.t -= 1;
        const [x, y] = bez(r, p.t);
        const a = Math.sin(p.t * Math.PI);
        ctx.globalAlpha = 0.85 * a;
        ctx.fillStyle = r.color;
        ctx.beginPath();
        ctx.arc(x, y + p.off * r.w, p.s, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = 1;
      raf = requestAnimationFrame(frame);
    }
    raf = requestAnimationFrame(frame);
    return () => {
      running = false;
      cancelAnimationFrame(raf);
      io.disconnect();
    };
  }, [geo, w, H, sources, sinks, xL, xR, xC, theme]);

  return (
    <div className={cn('relative w-full', className)} style={{ height: H + 40 }}>
      <div className="pointer-events-none absolute left-1/2 top-0 -translate-x-1/2 text-center">
        <div className="label-mono">{center.label}</div>
        <div className="text-sm font-medium num">{center.value}</div>
      </div>
      <div ref={wrap} className="absolute inset-x-0 bottom-0" style={{ height: H }}>
        <canvas ref={canvas} className="absolute inset-0 size-full" aria-hidden />
        {geo && (
          <>
            <ul className="absolute inset-y-0 left-0" style={{ width: labelW - 8 }} aria-label="Money in">
              {sources.map((n, i) => (
                <li key={n.id} className="absolute right-0 flex flex-col items-end text-right" style={{ top: geo.labL[i], transform: 'translateY(-50%)' }}>
                  <span className="max-w-full truncate text-xs text-fg-2">{n.label}</span>
                  <span className="text-2xs text-fg-4 num">{n.value}</span>
                </li>
              ))}
            </ul>
            <ul className="absolute inset-y-0 right-0" style={{ width: labelW - 8 }} aria-label="Money out">
              {sinks.map((n, i) => (
                <li key={n.id} className="absolute left-0 flex max-w-full flex-col" style={{ top: geo.labR[i], transform: 'translateY(-50%)' }}>
                  <span className="max-w-full truncate text-xs text-fg-2">{n.label}</span>
                  <span className="text-2xs text-fg-4 num">{n.value}</span>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </div>
  );
}
