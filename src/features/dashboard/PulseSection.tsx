import { lazy, useMemo } from 'react';
import { Link } from 'react-router';
import { motion } from 'framer-motion';
import { ArrowUpRight, Sparkles } from 'lucide-react';
import { Stage } from '@/components/three/Stage';
import { AnimatedNumber } from '@/components/animations/Motion';
import { useUserData } from '@/hooks/useData';
import { useFinance } from '@/store/finance';
import { computeHealth } from '@/lib/health';
import { cn } from '@/utils/cn';

const PulseOrbScene = lazy(() => import('@/components/three/PulseOrbScene'));

const COPY: Record<string, string> = {
  Thriving: 'Calm surface, deep reserves. Your money is doing its job quietly.',
  Steady: 'Mostly smooth water. One or two factors could use a nudge.',
  Wobbly: 'Some chop on the surface. The factors below show where it comes from.',
  Stressed: 'The orb is boiling. Start with the lowest factor below; small fixes compound.',
};

/** CSS-only orb used before the 3D chunk loads, or when 3D is off. */
function OrbFallback({ turbulence }: { turbulence: number }) {
  return (
    <div className="absolute inset-0 grid place-items-center">
      <div
        className="aspect-square w-[62%] max-w-[260px] animate-[pulse-orb_6s_ease-in-out_infinite] rounded-full"
        style={{
          background: `radial-gradient(circle at 35% 30%, var(--vanilla), var(--moonstone) 55%, color-mix(in oklab, var(--moonstone) ${60 - turbulence * 30}%, var(--neg)) 100%)`,
          boxShadow: '0 30px 80px -20px rgb(76 157 176 / 0.6), inset -20px -30px 60px rgb(0 0 0 / 0.18)',
        }}
      />
    </div>
  );
}

export function PulseSection() {
  const { txs, accts, buds, userId } = useUserData();
  const allDebts = useFinance((s) => s.debts);
  const h = useMemo(() => computeHealth({ txs, accounts: accts, budgets: buds, debts: allDebts.filter((d) => d.userId === userId) }), [txs, accts, buds, allDebts, userId]);
  const scores = h.factors.map((f) => f.score);
  const weakest = [...h.factors].sort((a, b) => a.score - b.score)[0];

  return (
    <section aria-labelledby="pulse-title" className="panel mb-4 grid overflow-hidden lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]">
      <div className="relative min-h-[300px] border-b border-line md:min-h-[380px] lg:border-b-0 lg:border-r">
        <div className="pointer-events-none absolute inset-0 [background:radial-gradient(60%_60%_at_50%_50%,var(--accent-soft),transparent_70%)]" aria-hidden />
        <Stage className="absolute inset-0" fallback={<OrbFallback turbulence={h.turbulence} />} label={`Pulse orb: score ${h.score} of 100, ${h.grade}. Surface turbulence reflects financial stress.`}>
          <PulseOrbScene turbulence={h.turbulence} scores={scores} />
        </Stage>
        <div className="pointer-events-none absolute inset-0 grid place-items-center">
          <div className="flex flex-col items-center mix-blend-normal">
            <span className="display-serif text-[4.6rem] leading-none text-[#0b2a32] drop-shadow-[0_2px_12px_rgb(255_235_175/0.6)] md:text-[5.6rem]">
              <AnimatedNumber value={h.score} format={(n) => String(Math.round(n))} duration={1.8} delay={0.4} />
            </span>
          </div>
        </div>
        <span className="label-mono absolute left-5 top-5">Pulse · live</span>
        <span className="absolute bottom-4 left-5 text-2xs text-fg-4">Touch the orb</span>
      </div>

      <div className="flex flex-col gap-6 p-5 md:p-8">
        <div>
          <p className="label-mono">Financial pulse</p>
          <h2 id="pulse-title" className="mt-2 text-[2rem] font-medium leading-[1.05] tracking-[-0.04em] md:text-[2.6rem]">
            You’re <span className="serif italic text-accent-fg">{h.grade.toLowerCase()}</span>.
          </h2>
          <p className="mt-2 max-w-md text-sm text-fg-3">{COPY[h.grade]}</p>
        </div>

        <ul className="grid gap-4 sm:grid-cols-2">
          {h.factors.map((f, i) => (
            <li key={f.id} className="min-w-0">
              <div className="flex items-baseline justify-between gap-2 text-sm">
                <span className={cn('font-medium', f.id === weakest.id && f.score < 20 && 'text-warn')}>{f.label}</span>
                <span className="num text-xs text-fg-3">
                  {f.score.toFixed(1)}<span className="text-fg-4">/25</span>
                </span>
              </div>
              <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-surface-3">
                <motion.div
                  className="h-full rounded-full bg-accent"
                  initial={{ width: 0 }}
                  whileInView={{ width: `${(f.score / 25) * 100}%` }}
                  viewport={{ once: true }}
                  transition={{ duration: 1.2, delay: 0.2 + i * 0.1, ease: [0.22, 1, 0.36, 1] }}
                />
              </div>
              <p className="mt-1 truncate text-2xs text-fg-4" title={f.detail}>{f.detail}</p>
            </li>
          ))}
        </ul>

        <div className="mt-auto flex flex-wrap items-center gap-2 border-t border-line pt-4">
          <Link to="/wrapped" data-cursor="Play" className="group inline-flex h-9 items-center gap-2 rounded-full bg-accent px-4 text-sm font-medium text-accent-ink transition-transform active:scale-95">
            <Sparkles size={14} /> Play your Cadence Wrapped
            <ArrowUpRight size={14} className="transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5" />
          </Link>
          <Link to="/what-if" className="inline-flex h-9 items-center rounded-full border border-line-strong px-4 text-sm text-fg-2 transition-colors hover:text-fg">
            Simulate a fix
          </Link>
        </div>
      </div>
    </section>
  );
}
