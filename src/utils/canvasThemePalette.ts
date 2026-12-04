export interface CanvasThemePalette {
  surface: string;
  surfaceSecondary: string;
  surfaceShell: string;
  border: string;
  borderSubtle: string;
  text: string;
  textMuted: string;
  accentText: string;
  brandSoft: string;
  warning: string;
  danger: string;
  waveBg: string;
  waveSurface: string;
  waveGrid: string;
  waveStroke: string;
  waveStrokeSecondary: string;
  waveSelection: string;
  wavePlayhead: string;
}

export function readCanvasThemePalette(): CanvasThemePalette {
  const isDark =
    typeof document !== 'undefined' && document.documentElement.classList.contains('dark');
  const getVar = (name: string, fallback: string): string => {
    if (typeof window === 'undefined' || typeof document === 'undefined') return fallback;
    const val = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    return val || fallback;
  };

  return {
    surface: getVar('--avp-surface', isDark ? '#16202c' : '#ffffff'),
    surfaceSecondary: getVar('--avp-surface-secondary', isDark ? '#1e2b3b' : '#eef2f6'),
    surfaceShell: getVar('--avp-surface-shell', isDark ? '#131c27' : '#f8fafc'),
    border: getVar('--avp-border', isDark ? '#263445' : '#dce2ea'),
    borderSubtle: getVar('--avp-border-subtle', isDark ? '#1e2b3a' : '#e7ecf2'),
    text: getVar('--avp-text', isDark ? '#edf2f5' : '#172029'),
    textMuted: getVar('--avp-text-muted', isDark ? '#8b9bae' : '#5d6c7c'),
    accentText: getVar('--avp-accent-text', isDark ? '#6de0c4' : '#0f6859'),
    brandSoft: getVar('--avp-brand-soft', isDark ? 'rgba(67,199,167,0.14)' : 'rgba(22,129,111,0.11)'),
    warning: getVar('--avp-warning', isDark ? '#fbbf24' : '#b45309'),
    danger: getVar('--avp-danger', isDark ? '#f87171' : '#c81e1e'),
    waveBg: getVar('--avp-wave-bg', isDark ? '#0f161f' : '#f4f7fa'),
    waveSurface: getVar('--avp-wave-surface', isDark ? '#15202b' : '#ffffff'),
    waveGrid: isDark ? 'rgba(139, 155, 174, 0.14)' : 'rgba(93, 108, 124, 0.14)',
    waveStroke: getVar('--avp-wave-stroke', isDark ? '#43c7a7' : '#16816f'),
    waveStrokeSecondary: getVar('--avp-wave-stroke-secondary', isDark ? '#60a5fa' : '#2563eb'),
    waveSelection: getVar('--avp-wave-selection', isDark ? 'rgba(67,199,167,0.18)' : 'rgba(22,129,111,0.16)'),
    wavePlayhead: isDark ? '#f87171' : '#c81e1e',
  };
}
