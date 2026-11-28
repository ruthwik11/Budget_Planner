import { forwardRef, useCallback, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { motion, type HTMLMotionProps } from 'framer-motion';
import { useMagnetic } from '@/components/animations/Motion';
import { cn } from '@/utils/cn';

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'outline';
type Size = 'sm' | 'md' | 'lg';

const base =
  'btn relative inline-flex select-none items-center justify-center gap-2 whitespace-nowrap font-medium transition-[background-color,color,border-color,box-shadow] duration-200 ease-[var(--ease-out-soft)] disabled:opacity-40 disabled:pointer-events-none';

const variants: Record<Variant, string> = {
  primary:
    'btn-primary bg-accent text-accent-ink shadow-[inset_0_1px_0_rgb(255_255_255/0.35),0_1px_2px_rgb(0_0_0/0.3)] hover:shadow-[inset_0_1px_0_rgb(255_255_255/0.4),0_10px_24px_-10px_color-mix(in_oklab,var(--accent)_75%,transparent)]',
  secondary: 'bg-surface-3 text-fg border border-line hover:border-line-strong hover:shadow-sm',
  outline: 'border border-line-strong text-fg hover:border-[var(--accent-line)]',
  ghost: 'text-fg-2 hover:text-fg',
  danger: 'bg-neg-soft text-neg border border-[color-mix(in_oklab,var(--neg)_30%,transparent)] hover:bg-[color-mix(in_oklab,var(--neg)_18%,transparent)]',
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

/** Text labels roll up to an identical copy on hover (the duplicate is hidden from assistive tech). */
function Label({ children }: { children: ReactNode }) {
  if (typeof children !== 'string' && typeof children !== 'number') return <>{children}</>;
  return (
    <span className="btn-label">
      <span>{children}</span>
      <span aria-hidden>{children}</span>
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

/**
 * Hover: label roll, icon spring, cursor glow (global), and on primary a rotating light halo
 * plus a sheen sweep. Press: CSS scale squash + ripple from the touch point (global ButtonFX).
 */
export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'secondary', size = 'md', icon, iconRight, className, children, type = 'button', magnetic, ...rest },
  ref,
) {
  const pull = magnetic ?? (variant === 'primary' && size === 'lg');
  const mag = useMagnetic<HTMLButtonElement>(pull ? 0.18 : 0);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const setRef = useCallback(mergeRefs(ref, mag), [ref]);
  return (
    <motion.button ref={setRef} type={type} className={cn(base, variants[variant], sizes[size], className)} {...rest}>
      {icon && <span className="btn-icon btn-icon-l">{icon}</span>}
      <Label>{children}</Label>
      {iconRight && <span className="btn-icon btn-icon-r">{iconRight}</span>}
    </motion.button>
  );
});

/** Icon button: a blob morphs in behind the glyph on hover and the glyph wiggles. */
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
        'iconbtn inline-grid shrink-0 place-items-center rounded-[8px] text-fg-3 transition-colors duration-150',
        size === 'sm' ? 'size-7' : 'size-9',
        tone === 'danger' ? 'hover:text-neg' : 'hover:text-fg',
        active && 'bg-surface-2 text-fg',
        className,
      )}
      {...rest}
    >
      <span className="iconbtn-blob" aria-hidden />
      {children}
    </button>
  );
});
