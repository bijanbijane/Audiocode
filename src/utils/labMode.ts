export function isLabModeEnabled(search = '', pathname = ''): boolean {
  const s = search || (typeof window !== 'undefined' ? window.location.search : '');
  const p = pathname || (typeof window !== 'undefined' ? window.location.pathname : '');
  try {
    const params = new URLSearchParams(s);
    if (params.get('lab') === '1' || params.get('lab') === 'true') return true;
  } catch {
    // ignore
  }
  return p.startsWith('/lab');
}
