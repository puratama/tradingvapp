import type { IconSize } from './Icon';

/** Component class recipes — the only place raw utility strings for UI shell live. */

export const FOCUS = 'focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent/50 focus-visible:ring-offset-1 focus-visible:ring-offset-surface';

export const BTN_BASE = `inline-flex shrink-0 items-center justify-center gap-1 rounded font-medium transition-colors ${FOCUS} disabled:pointer-events-none disabled:opacity-40`;

export const BTN_VARIANT = {
  /** Neutral toolbar/action button. */
  ghost: 'text-faint hover:bg-surface-2 hover:text-muted',
  /** Toggle in its active state. */
  selected: 'bg-accent/15 text-accent border border-accent/20',
  primary: 'bg-accent text-white hover:bg-accent-strong',
  outline: 'border border-line text-faint hover:border-line-strong hover:text-muted',
} as const;

export const BTN_SIZE = {
  sm: 'h-6 px-2 text-[10px] font-medium tracking-wide',
  md: 'h-7 px-2.5 text-[11px] font-medium',
  lg: 'h-8 px-3 text-xs',
  icon: 'h-6 w-6',
} as const;

export type ButtonVariant = keyof typeof BTN_VARIANT;
export type ButtonSize = keyof typeof BTN_SIZE;

const SIZE_PX: Record<ButtonSize, 11 | 12 | 13> = { sm: 11, md: 12, lg: 13, icon: 12 };

export function buttonClass(variant: ButtonVariant = 'ghost', size: ButtonSize = 'md', extra = ''): string {
  return `${BTN_BASE} ${BTN_VARIANT[variant]} ${BTN_SIZE[size]} ${extra}`;
}

export function buttonIconSize(size: ButtonSize): IconSize {
  return SIZE_PX[size];
}


/** Section heading: 10px, weight 500, muted, uppercase tracking. */
export const SECTION_TITLE = 'text-2xs font-medium uppercase tracking-[0.1em] text-faint';


/** Monospace figure typography. */
export const NUM = 'num tabular-nums';
