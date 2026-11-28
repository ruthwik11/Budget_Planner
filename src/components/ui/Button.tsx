import { forwardRef, useCallback, type ButtonHTMLAttributes, type PointerEvent, type ReactNode } from 'react';
import { motion, type HTMLMotionProps } from 'framer-motion';
import { useMagnetic } from '@/components/animations/Motion';
import { cn } from '@/utils/cn';

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'outline';
type Size = 'sm' | 'md' | 'lg';

const base =
  'btn relative inline-flex select-none items-center justify-center gap-2 whitespace-nowrap font-medium transition-[background-color,color,border-color,box-shadow] duration-200 ease-[var(--ease-out-soft)] disabled:opacity-40 disabled:pointer-events-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent-line)]';

const variants: Record<Variant, string> = {
  primary: 'btn-primary bg-accent text-accent-ink shadow-[inset_0_1px_0_rgb(255_255_255/0.35),0_1px_2px_rgb(0_0_0/0.25)]',
  secondary: 'btn-secondary bg-surface-3 text-fg border border-line',
  outline: 'btn-outline border border-line-strong text-fg hover:border-[var(--accent-line)]',
  ghost: 'btn-ghost text-fg-2 hover:text-fg',
  danger: 'btn-danger bg-neg-soft text-neg border border-[color-mix(in_oklab,var(--neg)_30%,transparent)]',
};
const sizes: Record<Size, string> = {
  sm: 'h-8 px-3 text-sm rounded-[8px]',
  md: 'h-9 px-3.5 text-sm rounded-[9px]',
  lg: 'h-11 px-5 text-base rounded-[11px]',
};

export interface ButtonProps extends Omit<HTMLMotionProps<'button'>, 'children'> {
  variant?: Variant;
  size?: Size;
  icon?: ReactNode;
  iconRight?: ReactNode;
  children?: ReactNode;
  /** Magnetic pull toward the cursor. Defaults on for large primary buttons. */
  magnetic?: boolean;
}

/** Outline buttons roll their letters one at a time; the copy rides on a text-shadow. */
function RollText({ text }: { text: string }) {
  return (
    <span className="btn-roll" aria-label={text}>
      {text.split('').map((c, i) => (
        <span key={i} aria-hidden style={{ '--i': i } as React.CSSProperties}>
          {c}
        </span>
      ))}
    </span>
  );
}

function mergeRefs<T>(...refs: (React.Ref<T> | undefined)[]) {
  return (node: T | null) => {
    for (const r of refs) {
      if (typeof r === 'function') r(node);
      else if (r) (r as React.MutableRefObject<T | null>).current = node;
    }
  };
}

/** Primary flood: the ink circle grows from where the pointer entered and shrinks toward where it left. */
function aimFlood(e: PointerEvent<HTMLButtonElement>) {
  const el = e.currentTarget;
  const r = el.getBoundingClientRect();
  const x = e.clientX - r.left;
  const y = e.clientY - r.top;
  const d = 2 * Math.hypot(Math.max(x, r.width - x), Math.max(y, r.height - y)) + 4;
  el.style.setProperty('--fx', `${x}px`);
  el.style.setProperty('--fy', `${y}px`);
  el.style.setProperty('--fd', `${d}px`);
}

/**
 * Every variant has its own personality:
 * primary = ink flood from the cursor, secondary = self-drawing outline, ghost = underline sweep,
 * outline = letter roll, danger = hazard stripes.
 */
export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'secondary', size = 'md', icon, iconRight, className, children, type = 'button', magnetic, onPointerEnter, onPointerLeave, ...rest },
  ref,
) {
  const pull = magnetic ?? (variant === 'primary' && size === 'lg');
  const mag = useMagnetic<HTMLButtonElement>(pull ? 0.18 : 0);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const setRef = useCallback(mergeRefs(ref, mag), [ref]);
  const isText = typeof children === 'string' || typeof children === 'number';
  const label =
    variant === 'outline' && isText ? (
      <RollText text={String(children)} />
    ) : variant === 'ghost' && isText ? (
      <span className="btn-text">{children}</span>
    ) : (
      children
    );
  return (
    <motion.button
      ref={setRef}
      type={type}
      className={cn(base, variants[variant], sizes[size], className)}
      onPointerEnter={(e) => {
        if (variant === 'primary') aimFlood(e);
        onPointerEnter?.(e);
      }}
      onPointerLeave={(e) => {
        if (variant === 'primary') aimFlood(e);
        onPointerLeave?.(e);
      }}
      {...rest}
    >
      {variant === 'primary' && <span className="btn-flood" aria-hidden />}
      <span className="btn-content">
        {icon && <span className="btn-icon btn-icon-l">{icon}</span>}
        {label}
        {iconRight && <span className="btn-icon btn-icon-r">{iconRight}</span>}
      </span>
    </motion.button>
  );
});

/** Icon button: a hairline ring closes around the glyph on hover. */
export const IconButton = forwardRef<
  HTMLButtonElement,
  ButtonHTMLAttributes<HTMLButtonElement> & { label: string; size?: 'sm' | 'md'; tone?: 'default' | 'danger'; active?: boolean }
>(function IconButton({ label, className, children, size = 'md', tone = 'default', active, type = 'button', ...rest }, ref) {
  return (
    <button
      ref={ref}
      type={type}
      aria-label={label}
      title={label}
      data-tone={tone}
      className={cn(
        'iconbtn inline-grid shrink-0 place-items-center rounded-full text-fg-3 transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-[var(--accent-line)]',
        size === 'sm' ? 'size-7' : 'size-9',
        tone === 'danger' ? 'hover:text-neg' : 'hover:text-fg',
        active && 'bg-surface-2 text-fg',
        className,
      )}
      {...rest}
    >
      {children}
    </button>
  );
});
