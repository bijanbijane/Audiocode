import React, { useState } from 'react';
import {
  Activity,
  ArrowLeft,
  ArrowRight,
  Cpu,
  FlaskConical,
  GitMerge,
  HardDrive,
  PanelLeftClose,
  PanelLeftOpen,
  ShieldCheck,
  Terminal,
} from 'lucide-react';
import type { WorkspaceTab } from '../components/HeaderNav';

type LabTabId = Exclude<WorkspaceTab, 'studio'>;

interface LabConsoleShellProps {
  activeTab: LabTabId;
  onSelectTab: (tab: LabTabId) => void;
  onNavigateStudio?: () => void;
  locale: 'fa' | 'en';
  children: React.ReactNode;
}

export const LabConsoleShell: React.FC<LabConsoleShellProps> = ({
  activeTab,
  onSelectTab,
  onNavigateStudio,
  locale,
  children,
}) => {
  const isFa = locale === 'fa';
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);

  const groups: Array<{
    id: string;
    label: string;
    items: Array<{ id: LabTabId; label: string; icon: React.ReactNode }>;
  }> = [
    {
      id: 'qualification',
      label: isFa ? 'صلاحیت‌سنجی و ASR' : 'Qualification & ASR',
      items: [
        {
          id: 'shahab',
          label: isFa ? 'موتور شهاب (R&D)' : 'SHAHAB R&D',
          icon: <Activity className="w-4 h-4 shrink-0" aria-hidden="true" />,
        },
        {
          id: 'hamta-benchmark',
          label: isFa ? 'بنچمارک همتا (Alignment)' : 'HAMTA Benchmark',
          icon: <FlaskConical className="w-4 h-4 shrink-0" aria-hidden="true" />,
        },
        {
          id: 'research',
          label: isFa ? 'آزمایشگاه ASR' : 'ASR Research Lab',
          icon: <FlaskConical className="w-4 h-4 shrink-0" aria-hidden="true" />,
        },
      ],
    },
    {
      id: 'infrastructure',
      label: isFa ? 'معماری صدا و حافظه' : 'Audio & Storage',
      items: [
        {
          id: 'graph',
          label: isFa ? 'گراف پردازش DSP' : 'Processing Graph',
          icon: <GitMerge className="w-4 h-4 shrink-0" aria-hidden="true" />,
        },
        {
          id: 'storage',
          label: isFa ? 'کارگزار ذخیره‌سازی' : 'Storage Broker',
          icon: <HardDrive className="w-4 h-4 shrink-0" aria-hidden="true" />,
        },
      ],
    },
    {
      id: 'security-platform',
      label: isFa ? 'امنیت و پلتفرم' : 'Security & Platform',
      items: [
        {
          id: 'security',
          label: isFa ? 'امنیت گفتار' : 'Speech Security',
          icon: <ShieldCheck className="w-4 h-4 shrink-0" aria-hidden="true" />,
        },
        {
          id: 'portal',
          label: isFa ? 'پورتال توسعه‌دهندگان' : 'Developer Portal',
          icon: <Terminal className="w-4 h-4 shrink-0" aria-hidden="true" />,
        },
      ],
    },
  ];

  return (
    <div
      data-testid="lab-console-shell"
      className="flex-1 min-h-0 flex flex-col lg:flex-row bg-[var(--avp-bg)]"
    >
      {/* Mobile/Tablet compact Lab bar (<1024px) with right/left fade cue */}
      <div className="lg:hidden relative border-b border-[var(--avp-border)] bg-[var(--avp-surface-shell)] shrink-0">
        <div className="px-3 py-2 flex items-center gap-2 overflow-x-auto">
          {onNavigateStudio && (
            <button
              type="button"
              data-testid="lab-back-to-studio-mobile"
              onClick={onNavigateStudio}
              className="avp-btn avp-btn-outline avp-btn-sm min-h-[36px] shrink-0 whitespace-nowrap"
            >
              {isFa ? (
                <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
              ) : (
                <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
              )}
              <span>{isFa ? 'استودیو' : 'Studio'}</span>
            </button>
          )}
          {groups.flatMap((g) => g.items).map((item) => {
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                data-testid={`lab-nav-mobile-${item.id}`}
                onClick={() => onSelectTab(item.id)}
                aria-current={active ? 'page' : undefined}
                className={`min-h-[36px] px-2.5 rounded-lg inline-flex items-center gap-1.5 text-xs font-medium whitespace-nowrap cursor-pointer transition-colors shrink-0 ${
                  active
                    ? 'bg-[var(--avp-brand-solid)] text-[var(--avp-on-brand)]'
                    : 'border border-[var(--avp-border)] bg-[var(--avp-surface)] text-[var(--avp-text-secondary)] hover:text-[var(--avp-text)]'
                }`}
              >
                {item.icon}
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 end-0 w-7 bg-gradient-to-l from-[var(--avp-surface-shell)] to-transparent rtl:bg-gradient-to-r"
        />
      </div>

      {/* Persistent Desktop R&D Lab Sidebar (>=1024px) */}
      <aside
        aria-label={isFa ? 'ناوبری آزمایشگاه مهندسی' : 'Engineering Lab Navigation'}
        className={`hidden lg:flex flex-col shrink-0 border-e border-[var(--avp-border)] bg-[var(--avp-surface-shell)] transition-[width] duration-150 ${
          sidebarCollapsed ? 'w-14' : 'w-[220px]'
        }`}
      >
        <div className="h-11 px-3 border-b border-[var(--avp-border)] flex items-center justify-between gap-2">
          {!sidebarCollapsed && (
            <div className="flex items-center gap-1.5 min-w-0">
              <Cpu className="w-4 h-4 text-[var(--avp-brand)] shrink-0" aria-hidden="true" />
              <span className="text-xs font-bold tracking-tight text-[var(--avp-text)] truncate">
                {isFa ? 'کنسول مهندسی R&D' : 'R&D Lab Console'}
              </span>
            </div>
          )}
          <button
            type="button"
            data-testid="btn-toggle-lab-sidebar"
            onClick={() => setSidebarCollapsed((v) => !v)}
            aria-label={
              sidebarCollapsed
                ? isFa
                  ? 'باز کردن نوار کناری آزمایشگاه'
                  : 'Expand lab sidebar'
                : isFa
                  ? 'جمع کردن نوار کناری آزمایشگاه'
                  : 'Collapse lab sidebar'
            }
            className="w-7 h-7 rounded-md text-[var(--avp-text-secondary)] hover:text-[var(--avp-text)] hover:bg-[var(--avp-hover)] inline-flex items-center justify-center cursor-pointer shrink-0"
          >
            {sidebarCollapsed ? (
              <PanelLeftOpen className="w-4 h-4" aria-hidden="true" />
            ) : (
              <PanelLeftClose className="w-4 h-4" aria-hidden="true" />
            )}
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto p-2 space-y-4">
          {groups.map((group) => (
            <div key={group.id} className="space-y-1">
              {!sidebarCollapsed && (
                <div className="px-2.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--avp-text-muted)]">
                  {group.label}
                </div>
              )}
              <div className="space-y-0.5">
                {group.items.map((item) => {
                  const active = activeTab === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      data-testid={`lab-sidebar-${item.id}`}
                      onClick={() => onSelectTab(item.id)}
                      title={sidebarCollapsed ? item.label : undefined}
                      aria-current={active ? 'page' : undefined}
                      className={`w-full min-h-[36px] px-2.5 py-1.5 rounded-lg flex items-center ${
                        sidebarCollapsed ? 'justify-center' : 'justify-start gap-2'
                      } text-xs font-medium transition-colors cursor-pointer ${
                        active
                          ? 'bg-[var(--avp-brand-soft)] text-[var(--avp-accent-text)] font-semibold border border-[var(--avp-brand)]/35'
                          : 'text-[var(--avp-text-secondary)] hover:bg-[var(--avp-hover)] hover:text-[var(--avp-text)] border border-transparent'
                      }`}
                    >
                      {item.icon}
                      {!sidebarCollapsed && <span className="truncate">{item.label}</span>}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>

        {onNavigateStudio && (
          <div className="p-2 border-t border-[var(--avp-border)]">
            <button
              type="button"
              data-testid="lab-back-to-studio"
              onClick={onNavigateStudio}
              title={isFa ? 'بازگشت به استودیو' : 'Back to Studio'}
              className={`w-full min-h-[36px] px-2.5 py-1.5 rounded-lg border border-[var(--avp-border)] bg-[var(--avp-surface)] hover:bg-[var(--avp-hover)] text-xs font-semibold text-[var(--avp-text)] flex items-center ${
                sidebarCollapsed ? 'justify-center' : 'justify-center gap-1.5'
              } cursor-pointer transition-colors`}
            >
              {isFa ? (
                <ArrowRight className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              ) : (
                <ArrowLeft className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              )}
              {!sidebarCollapsed && <span>{isFa ? 'بازگشت به استودیو' : 'Back to Studio'}</span>}
            </button>
          </div>
        )}
      </aside>

      {/* Active Lab Module Viewport */}
      <div className="flex-1 min-w-0 min-h-0 overflow-y-auto">
        <div className="max-w-[1440px] w-full mx-auto px-4 py-4">{children}</div>
      </div>
    </div>
  );
};
