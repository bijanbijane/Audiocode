export type PanelAppView = 'account' | 'admin';

export type AccountPageId =
  | 'overview'
  | 'profile'
  | 'usage'
  | 'subscription'
  | 'devices'
  | 'security'
  | 'notifications'
  | 'integrations'
  | 'support'
  | 'storage'
  | 'workspace'
  | 'shahab-local';

export type AdminPageId =
  | 'login'
  | 'overview'
  | 'users'
  | 'user-detail'
  | 'billing'
  | 'analytics'
  | 'shahab'
  | 'infrastructure'
  | 'security'
  | 'access'
  | 'audit'
  | 'support'
  | 'incidents';

export interface ParsedPanelRoute {
  readonly appView: PanelAppView | null;
  readonly accountPage: AccountPageId | null;
  readonly adminPage: AdminPageId | null;
  readonly resourceId: string | null;
  readonly isPanel: boolean;
}

const ACCOUNT_PAGES: Record<string, AccountPageId> = {
  '': 'overview',
  overview: 'overview',
  profile: 'profile',
  usage: 'usage',
  subscription: 'subscription',
  devices: 'devices',
  security: 'security',
  notifications: 'notifications',
  integrations: 'integrations',
  support: 'support',
  storage: 'storage',
  workspace: 'workspace',
  'shahab-local': 'shahab-local',
};

const ADMIN_PAGES: Record<string, AdminPageId> = {
  '': 'overview',
  login: 'login',
  overview: 'overview',
  users: 'users',
  billing: 'billing',
  analytics: 'analytics',
  shahab: 'shahab',
  infrastructure: 'infrastructure',
  security: 'security',
  access: 'access',
  audit: 'audit',
  support: 'support',
  incidents: 'incidents',
};

function normalizePath(pathname: string): string {
  const trimmed = pathname.trim();
  if (!trimmed || trimmed === '/') return '/';
  return trimmed.endsWith('/') ? trimmed.slice(0, -1) : trimmed;
}

export function parsePanelRoute(locationLike?: {
  pathname?: string;
}): ParsedPanelRoute {
  const rawPath =
    locationLike?.pathname ??
    (typeof window !== 'undefined' ? window.location.pathname : '/');
  const path = normalizePath(rawPath);

  if (path === '/account' || path.startsWith('/account/')) {
    const rest = path === '/account' ? '' : path.slice('/account/'.length);
    const [segment = '', maybeId] = rest.split('/');
    if (segment === 'support' && maybeId) {
      return {
        appView: 'account',
        accountPage: 'support',
        adminPage: null,
        resourceId: decodeURIComponent(maybeId),
        isPanel: true,
      };
    }
    const page = ACCOUNT_PAGES[segment];
    if (!page && segment) {
      return {
        appView: null,
        accountPage: null,
        adminPage: null,
        resourceId: null,
        isPanel: false,
      };
    }
    return {
      appView: 'account',
      accountPage: page ?? 'overview',
      adminPage: null,
      resourceId: null,
      isPanel: true,
    };
  }

  if (path === '/admin' || path.startsWith('/admin/')) {
    const rest = path === '/admin' ? '' : path.slice('/admin/'.length);
    const [segment = '', maybeId] = rest.split('/');
    if (segment === 'users' && maybeId) {
      return {
        appView: 'admin',
        accountPage: null,
        adminPage: 'user-detail',
        resourceId: decodeURIComponent(maybeId),
        isPanel: true,
      };
    }
    if (segment === 'incidents' && maybeId) {
      return {
        appView: 'admin',
        accountPage: null,
        adminPage: 'incidents',
        resourceId: decodeURIComponent(maybeId),
        isPanel: true,
      };
    }
    const page = ADMIN_PAGES[segment];
    if (!page && segment) {
      return {
        appView: null,
        accountPage: null,
        adminPage: null,
        resourceId: null,
        isPanel: false,
      };
    }
    return {
      appView: 'admin',
      accountPage: null,
      adminPage: page ?? 'overview',
      resourceId: null,
      isPanel: true,
    };
  }

  return {
    appView: null,
    accountPage: null,
    adminPage: null,
    resourceId: null,
    isPanel: false,
  };
}

export function accountPath(page: AccountPageId): string {
  return page === 'overview' ? '/account' : `/account/${page}`;
}

export function adminPath(page: AdminPageId, resourceId?: string | null): string {
  if (page === 'overview') return '/admin';
  if (page === 'user-detail' && resourceId) return `/admin/users/${encodeURIComponent(resourceId)}`;
  if (page === 'incidents' && resourceId) return `/admin/incidents/${encodeURIComponent(resourceId)}`;
  if (page === 'users') return '/admin/users';
  return `/admin/${page}`;
}

export const ACCOUNT_NAV: ReadonlyArray<{ id: AccountPageId; fa: string; en: string }> = [
  { id: 'overview', fa: 'نمای کلی', en: 'Overview' },
  { id: 'profile', fa: 'پروفایل', en: 'Profile' },
  { id: 'usage', fa: 'مصرف', en: 'Usage' },
  { id: 'subscription', fa: 'اشتراک', en: 'Subscription' },
  { id: 'devices', fa: 'دستگاه‌ها', en: 'Devices' },
  { id: 'security', fa: 'امنیت', en: 'Security' },
  { id: 'notifications', fa: 'اعلان‌ها', en: 'Notifications' },
  { id: 'integrations', fa: 'یکپارچه‌سازی', en: 'Integrations' },
  { id: 'support', fa: 'پشتیبانی', en: 'Support' },
  { id: 'storage', fa: 'حافظه محلی', en: 'Local storage' },
  { id: 'workspace', fa: 'فضای کاری محلی', en: 'Local workspace' },
  { id: 'shahab-local', fa: 'شهاب محلی', en: 'Local SHAHAB' },
];

export const ADMIN_NAV: ReadonlyArray<{ id: AdminPageId; fa: string; en: string }> = [
  { id: 'overview', fa: 'نمای کلی', en: 'Overview' },
  { id: 'users', fa: 'کاربران', en: 'Users' },
  { id: 'billing', fa: 'صورتحساب', en: 'Billing' },
  { id: 'analytics', fa: 'تحلیل', en: 'Analytics' },
  { id: 'shahab', fa: 'شهاب', en: 'SHAHAB' },
  { id: 'infrastructure', fa: 'زیرساخت', en: 'Infrastructure' },
  { id: 'security', fa: 'امنیت', en: 'Security' },
  { id: 'access', fa: 'دسترسی‌ها', en: 'Access' },
  { id: 'audit', fa: 'ممیزی', en: 'Audit' },
  { id: 'support', fa: 'پشتیبانی', en: 'Support' },
  { id: 'incidents', fa: 'حوادث', en: 'Incidents' },
];
