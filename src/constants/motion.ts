/**
 * Motion tokens. Derived from the TTM analysis (docs/TTM_MOTION_ANALYSIS.md):
 * two speeds — fast UI feedback and slow spatial "settle" — never a muddy middle.
 */
/** CSS / Framer cubic-beziers. */
export const EASE = {
  out: [0.2, 0.8, 0.3, 1] as const, // fast-out soft-land: UI entrances
  outQuint: [0.22, 1, 0.36, 1] as const, // reveals
  inOut: [0.65, 0, 0.35, 1] as const, // state changes
  wipe: [0.76, 0, 0.24, 1] as const, // curtains, panels
  pop: [0.3, 1.4, 0.5, 1] as const, // small overshoot
} as const;
