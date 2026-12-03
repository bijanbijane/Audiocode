export function shouldCollapseLeftRailByDefault(viewportWidth: number): boolean {
  return viewportWidth < 1280;
}

export function shouldShowStudioWorkbenchChrome(
  isLabMode: boolean,
  activeTab: string,
): boolean;
export function shouldShowStudioWorkbenchChrome(
  appView: 'projects' | 'studio',
  isLabMode: boolean,
  activeTab: string,
): boolean;
export function shouldShowStudioWorkbenchChrome(
  arg1: 'projects' | 'studio' | boolean,
  arg2: boolean | string,
  arg3?: string,
): boolean {
  if (typeof arg1 === 'boolean') {
    const isLabMode = arg1;
    const activeTab = typeof arg2 === 'string' ? arg2 : 'studio';
    return !isLabMode || activeTab === 'studio';
  }
  const appView = arg1;
  const isLabMode = Boolean(arg2);
  const activeTab = arg3 ?? 'studio';
  if (appView !== 'studio') return false;
  if (!isLabMode) return true;
  return activeTab === 'studio';
}

export function getNextRovingTabIndex(
  currentIndex: number,
  key: string,
  itemCount: number,
  isRtl?: boolean,
): number | null;
export function getNextRovingTabIndex(
  currentIndex: number,
  itemCount: number,
  key: string,
  isRtl?: boolean,
  orientation?: 'horizontal' | 'vertical',
): number | null;
export function getNextRovingTabIndex(
  currentIndex: number,
  arg2: string | number,
  arg3: number | string,
  isRtl = true,
  orientation: 'horizontal' | 'vertical' = 'horizontal',
): number | null {
  const itemCount = typeof arg2 === 'number' ? arg2 : (arg3 as number);
  const key = typeof arg2 === 'string' ? arg2 : (arg3 as string);
  if (itemCount <= 0) return null;
  if (key === 'Home') return 0;
  if (key === 'End') return itemCount - 1;
  if (orientation === 'vertical') {
    if (key === 'ArrowDown') return (currentIndex + 1) % itemCount;
    if (key === 'ArrowUp') return (currentIndex - 1 + itemCount) % itemCount;
    return null;
  }
  const forwardKey = isRtl ? 'ArrowLeft' : 'ArrowRight';
  const backwardKey = isRtl ? 'ArrowRight' : 'ArrowLeft';
  if (key === forwardKey || key === 'ArrowDown') {
    return (currentIndex + 1) % itemCount;
  }
  if (key === backwardKey || key === 'ArrowUp') {
    return (currentIndex - 1 + itemCount) % itemCount;
  }
  return null;
}
