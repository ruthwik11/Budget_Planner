import { useEffect, useState } from 'react';

/** Reads the live CSS colour tokens so 3D materials follow the light/dark theme. */
export interface ThemeTokens {
  theme: 'light' | 'dark';
  band: string;
  bandDeep: string;
  bandHi: string;
  bandFg: string;
  accent: string;
  fg: string;
  bg: string;
  pos: string;
  neg: string;
  warn: string;
}

function read(): ThemeTokens {
  const s = getComputedStyle(document.documentElement);
  const v = (n: string, d: string) => s.getPropertyValue(n).trim() || d;
  return {
    theme: document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light',
    band: v('--band', '#2c7385'),
    bandDeep: v('--band-deep', '#1f5a69'),
    bandHi: v('--band-hi', '#3e8ea1'),
    bandFg: v('--band-fg', '#ffebaf'),
    accent: v('--accent', '#4c9db0'),
    fg: v('--fg', '#11343d'),
    bg: v('--bg', '#ffebaf'),
    pos: v('--pos', '#23704f'),
    neg: v('--neg', '#b2432b'),
    warn: v('--warn', '#8f5a00'),
  };
}

export function useThemeTokens(): ThemeTokens {
  const [t, setT] = useState(read);
  useEffect(() => {
    const mo = new MutationObserver(() => setT(read()));
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    return () => mo.disconnect();
  }, []);
  return t;
}

/** Brand constants, theme-independent. */
export const VANILLA = '#ffebaf';
export const MOONSTONE = '#4c9db0';
