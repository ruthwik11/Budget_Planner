import { AnimatePresence, motion } from 'framer-motion';
import { CircleAlert, CircleCheck, Info, TriangleAlert, X } from 'lucide-react';
import { useUI } from '@/store/ui';

const ICON = { success: CircleCheck, info: Info, warning: TriangleAlert, danger: CircleAlert };
const STAMP = { success: 'var(--pos)', info: 'var(--moonstone)', warning: 'var(--warn)', danger: 'var(--neg)' };
const WORD = { success: 'done', info: 'note', warning: 'heads up', danger: 'oops' };

/** Stable tilt per toast id, so a sticker keeps its angle while the stack reflows. */
function tilt(id: string) {
  let h = 0;
  for (const c of id) h = (h * 31 + c.charCodeAt(0)) | 0;
  return ((Math.abs(h) % 9) - 4) * 0.7;
}

/**
 * Toasts as stickers: slapped on at an angle with a hard offset shadow and a peeled corner,
 * straightening when hovered and peeling off up-and-away when dismissed.
 */
export function Toaster() {
  const toasts = useUI((s) => s.toasts);
  const dismiss = useUI((s) => s.dismissToast);
  return (
    <div
      aria-live="polite"
      aria-relevant="additions"
      className="pointer-events-none fixed inset-x-3 bottom-[calc(84px+env(safe-area-inset-bottom))] z-[90] flex flex-col items-end gap-3 md:inset-x-auto md:bottom-6 md:right-6"
    >
      <AnimatePresence initial={false}>
        {toasts.map((t) => {
          const I = ICON[t.tone];
          const r = tilt(t.id);
          return (
            <motion.div
              key={t.id}
              layout
              initial={{ opacity: 0, scale: 1.35, rotate: r * 4, y: -10 }}
              animate={{ opacity: 1, scale: 1, rotate: r, y: 0 }}
              exit={{ opacity: 0, rotate: r * 3 + 10, y: -28, x: 30, scale: 0.9, transition: { duration: 0.28, ease: [0.6, 0, 0.8, 0.4] } }}
              whileHover={{ rotate: 0, y: -3, scale: 1.02 }}
              transition={{ type: 'spring', stiffness: 520, damping: 22, mass: 0.8 }}
              role="status"
              className="sticker pointer-events-auto relative flex w-full max-w-[380px] items-start gap-3 rounded-[16px] border-2 border-fg bg-surface p-3 pr-2.5 text-fg"
              style={{ ['--stamp' as string]: STAMP[t.tone] }}
            >
              <span className="grid size-9 shrink-0 -rotate-6 place-items-center rounded-full border-2 border-fg bg-[var(--stamp)] text-white shadow-[2px_2px_0_var(--fg)]">
                <I size={16} strokeWidth={2.4} />
              </span>
              <div className="min-w-0 flex-1 pt-0.5">
                <p className="font-mono text-[9.5px] font-semibold uppercase tracking-[0.2em] text-[var(--stamp)]">{WORD[t.tone]}</p>
                <p className="font-serif text-[19px] leading-[1.1] tracking-[-0.01em]">{t.title}</p>
                {t.body && <p className="mt-1 text-xs text-fg-3">{t.body}</p>}
                {t.action && (
                  <button
                    className="mt-2 rounded-full border-2 border-fg bg-[var(--vanilla)] px-3 py-0.5 text-xs font-semibold text-[#11343d] shadow-[2px_2px_0_var(--fg)] transition-[transform,box-shadow] hover:-translate-x-px hover:-translate-y-px hover:shadow-[3px_3px_0_var(--fg)] active:translate-x-0.5 active:translate-y-0.5 active:shadow-none"
                    onClick={() => {
                      t.action!.run();
                      dismiss(t.id);
                    }}
                  >
                    {t.action.label}
                  </button>
                )}
              </div>
              <button aria-label="Dismiss" onClick={() => dismiss(t.id)} className="grid size-6 shrink-0 place-items-center rounded-full text-fg-3 transition-transform duration-300 hover:rotate-90 hover:text-fg">
                <X size={14} strokeWidth={2.2} />
              </button>
            </motion.div>
          );
        })}
      </AnimatePresence>
    </div>
  );
}
