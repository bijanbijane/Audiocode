import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  RefreshCw,
  Server,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import {
  DEFAULT_COMPANION_ENDPOINT,
  STANDALONE_COMPANION_ENDPOINT,
  detectCompanionHostCapability,
  normalizeAndValidateCompanionEndpoint,
  runCompanionConnectionDiagnostic,
  type CompanionConnectionReport,
  type CompanionHostCapability,
  type DiagnosticStageStatus,
  type OverallConnectionStatus,
} from '../host-bridge/companion/CompanionDiagnostics';
import type { WorkflowLocale } from '../workflow/StudioWorkflowController';

interface CompanionConnectionDiagnosticProps {
  endpoint: string;
  onChangeEndpoint: (nextEndpoint: string) => void;
  locale?: WorkflowLocale;
  defaultExpanded?: boolean;
  onReportUpdated?: (report: CompanionConnectionReport) => void;
}

function getOverallStatusCopy(
  status: OverallConnectionStatus | 'CHECKING',
  isFa: boolean,
): {
  label: string;
  textClass: string;
  icon: React.ReactNode;
} {
  switch (status) {
    case 'CHECKING':
      return {
        label: isFa ? 'در حال بررسی اتصال...' : 'Checking connection...',
        textClass: 'text-[var(--avp-accent-text)]',
        icon: <RefreshCw className="w-4 h-4 text-[var(--avp-accent)] animate-spin shrink-0" aria-hidden="true" />,
      };
    case 'CONNECTED':
      return {
        label: isFa ? 'متصل و آماده' : 'Connected & Ready',
        textClass: 'text-[var(--avp-success-text)]',
        icon: <CheckCircle2 className="w-4 h-4 text-[var(--avp-success)] shrink-0" aria-hidden="true" />,
      };
    case 'DEGRADED':
      return {
        label: isFa ? 'اتصال ناقص' : 'Degraded',
        textClass: 'text-[var(--avp-warning-text)]',
        icon: <AlertTriangle className="w-4 h-4 text-[var(--avp-warning)] shrink-0" aria-hidden="true" />,
      };
    case 'INVALID_ENDPOINT':
      return {
        label: isFa ? 'نشانی نامعتبر' : 'Invalid Endpoint',
        textClass: 'text-[var(--avp-danger-text)]',
        icon: <XCircle className="w-4 h-4 text-[var(--avp-danger)] shrink-0" aria-hidden="true" />,
      };
    case 'UNREACHABLE':
    default:
      return {
        label: isFa ? 'قطع / در دسترس نیست' : 'Unreachable',
        textClass: 'text-[var(--avp-danger-text)]',
        icon: <XCircle className="w-4 h-4 text-[var(--avp-danger)] shrink-0" aria-hidden="true" />,
      };
  }
}

function getStageStatusMeta(status: DiagnosticStageStatus, isFa: boolean) {
  switch (status) {
    case 'PASS':
      return {
        label: isFa ? 'تایید شد' : 'Pass',
        className: 'text-[var(--avp-success-text)]',
        icon: <CheckCircle2 className="w-3.5 h-3.5 text-[var(--avp-success)] shrink-0" aria-hidden="true" />,
      };
    case 'WARN':
      return {
        label: isFa ? 'هشدار' : 'Warn',
        className: 'text-[var(--avp-warning-text)]',
        icon: <AlertTriangle className="w-3.5 h-3.5 text-[var(--avp-warning)] shrink-0" aria-hidden="true" />,
      };
    case 'FAIL':
    default:
      return {
        label: isFa ? 'ناموفق' : 'Fail',
        className: 'text-[var(--avp-danger-text)]',
        icon: <XCircle className="w-3.5 h-3.5 text-[var(--avp-danger)] shrink-0" aria-hidden="true" />,
      };
  }
}

function getStageTitle(id: CompanionConnectionReport['stages'][number]['id'], isFa: boolean): React.ReactNode {
  switch (id) {
    case 'ENDPOINT_POLICY':
      return isFa ? '۱. سیاست محلی نشانی' : '1. Local Endpoint Policy';
    case 'HEALTH_PROBE':
      return isFa ? (
        <>
          ۲. سلامت سرویس (<bdi dir="ltr" className="font-mono">/health</bdi>)
        </>
      ) : (
        '2. Service Health (/health)'
      );
    case 'HANDSHAKE_AND_IPC':
      return isFa ? '۳. نشست امن و IPC' : '3. Handshake & IPC';
  }
}

export const CompanionConnectionDiagnostic: React.FC<CompanionConnectionDiagnosticProps> = ({
  endpoint,
  onChangeEndpoint,
  locale = 'fa',
  defaultExpanded = true,
  onReportUpdated,
}) => {
  const isFa = locale === 'fa';
  const inputId = useId();
  const [draftEndpoint, setDraftEndpoint] = useState<string>(endpoint);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [isChecking, setIsChecking] = useState<boolean>(false);
  const [report, setReport] = useState<CompanionConnectionReport | null>(null);
  const [isExpanded, setIsExpanded] = useState<boolean>(defaultExpanded);
  const [hostCapability] = useState<CompanionHostCapability>(() => detectCompanionHostCapability());
  const abortRef = useRef<AbortController | null>(null);
  const onReportUpdatedRef = useRef(onReportUpdated);
  onReportUpdatedRef.current = onReportUpdated;
  const companionUnsupportedOnHost =
    !hostCapability.sameOriginCompanionSupported && !hostCapability.loopbackCompanionSupported;

  useEffect(() => {
    setDraftEndpoint(endpoint);
  }, [endpoint]);

  const executeProbe = useCallback(async (targetEndpoint: string) => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setIsChecking(true);
    try {
      const nextReport = await runCompanionConnectionDiagnostic({
        endpoint: targetEndpoint,
        signal: controller.signal,
      });
      if (!controller.signal.aborted) {
        setReport(nextReport);
        onReportUpdatedRef.current?.(nextReport);
      }
    } finally {
      if (!controller.signal.aborted) {
        setIsChecking(false);
      }
    }
  }, []);

  // Run an initial live probe only when this host can support Companion (AUDIT-001).
  useEffect(() => {
    if (companionUnsupportedOnHost) {
      setIsChecking(false);
      setReport(null);
      return;
    }
    void executeProbe(endpoint);
    return () => {
      abortRef.current?.abort();
    };
  }, [endpoint, executeProbe, companionUnsupportedOnHost]);

  const handleSubmitEndpoint = (e: React.FormEvent) => {
    e.preventDefault();
    if (companionUnsupportedOnHost) {
      setValidationError(isFa ? hostCapability.summaryFa : hostCapability.summaryEn);
      return;
    }
    const check = normalizeAndValidateCompanionEndpoint(draftEndpoint);
    if (!check.valid) {
      setValidationError(isFa ? check.errorMessageFa : check.errorMessageEn);
      void executeProbe(draftEndpoint);
      return;
    }
    setValidationError(null);
    setDraftEndpoint(check.normalizedEndpoint);
    if (check.normalizedEndpoint !== endpoint) {
      onChangeEndpoint(check.normalizedEndpoint);
    } else {
      void executeProbe(check.normalizedEndpoint);
    }
  };

  const handleSelectPreset = (presetUrl: string) => {
    if (companionUnsupportedOnHost) {
      setValidationError(isFa ? hostCapability.summaryFa : hostCapability.summaryEn);
      return;
    }
    setValidationError(null);
    setDraftEndpoint(presetUrl);
    if (presetUrl !== endpoint) {
      onChangeEndpoint(presetUrl);
    } else {
      void executeProbe(presetUrl);
    }
  };

  const effectiveStatus: OverallConnectionStatus | 'CHECKING' = companionUnsupportedOnHost
    ? 'INVALID_ENDPOINT'
    : isChecking
      ? 'CHECKING'
      : (report?.overallStatus ?? 'CHECKING');
  const statusMeta = companionUnsupportedOnHost
    ? {
        label: isFa ? 'این میزبان پشتیبانی نمی‌کند' : 'Unsupported on this host',
        textClass: 'text-[var(--avp-warning-text)]',
        icon: <AlertTriangle className="w-4 h-4 text-[var(--avp-warning)] shrink-0" aria-hidden="true" />,
      }
    : getOverallStatusCopy(effectiveStatus, isFa);

  const formattedCheckedTime = report
    ? new Date(report.checkedAtIso).toLocaleTimeString(isFa ? 'fa-IR' : 'en-US', {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      })
    : null;

  return (
    <section
      dir={isFa ? 'rtl' : 'ltr'}
      data-testid="companion-connection-diagnostic"
      data-connection-status={effectiveStatus}
      aria-label={isFa ? 'عیب‌یابی اتصال سرویس محلی Companion' : 'Local Companion Connection Diagnostics'}
      className="border border-[var(--avp-border)] bg-[var(--avp-surface)] rounded-lg"
    >
      {/* Compact Top Summary Header */}
      <div className="px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 min-w-0">
          <div className="flex items-center gap-2 min-w-0">
            <Server className="w-4 h-4 text-[var(--avp-text-secondary)] shrink-0" aria-hidden="true" />
            <h2 className="text-sm font-semibold text-[var(--avp-text)] whitespace-nowrap">
              {isFa ? 'عیب‌یابی اتصال سرویس محلی Companion' : 'Local Companion Connection Diagnostic'}
            </h2>
          </div>

          <span className="h-3.5 w-px bg-[var(--avp-border)] hidden sm:inline-block" aria-hidden="true" />

          <div
            role="status"
            aria-live="polite"
            data-testid="companion-diagnostic-status"
            className={`inline-flex items-center gap-1.5 text-xs font-semibold ${statusMeta.textClass}`}
          >
            {statusMeta.icon}
            <span>{statusMeta.label}</span>
          </div>

          <span className="text-[var(--avp-text-subtle)] hidden sm:inline" aria-hidden="true">·</span>

          <span
            dir="ltr"
            data-testid="companion-configured-endpoint"
            className="font-mono text-xs text-[var(--avp-text-secondary)] truncate max-w-[260px]"
            title={endpoint}
          >
            {endpoint}
          </span>

          {report && (
            <>
              <span className="text-[var(--avp-text-subtle)] hidden md:inline" aria-hidden="true">·</span>
              <span
                dir="ltr"
                data-testid="companion-diagnostic-latency"
                className="font-mono tabular-nums text-xs text-[var(--avp-text-muted)]"
              >
                {report.totalLatencyMs} ms
              </span>
            </>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            data-testid="btn-companion-retest"
            onClick={() => void executeProbe(endpoint)}
            disabled={isChecking || companionUnsupportedOnHost}
            className="avp-btn avp-btn-sm avp-btn-outline text-xs font-semibold"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isChecking ? 'animate-spin' : ''}`} aria-hidden="true" />
            <span>{isFa ? 'بررسی مجدد اتصال' : 'Test Connection'}</span>
          </button>

          <button
            type="button"
            data-testid="btn-companion-toggle-details"
            aria-expanded={isExpanded}
            onClick={() => setIsExpanded((v) => !v)}
            className="avp-btn avp-btn-sm avp-btn-ghost border border-[var(--avp-border)] text-xs"
          >
            <span>{isExpanded ? (isFa ? 'بستن جزئیات' : 'Hide Details') : (isFa ? 'جزئیات و نشانی' : 'Endpoint & Details')}</span>
            {isExpanded ? (
              <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
            )}
          </button>
        </div>
      </div>

      {companionUnsupportedOnHost && (
        <div
          role="status"
          data-testid="companion-host-unsupported-banner"
          data-host-class={hostCapability.hostClass}
          className="mx-4 mb-3 px-3 py-2 rounded-md border border-[var(--avp-warning)]/40 bg-[var(--avp-warning-soft)] text-xs text-[var(--avp-warning-text)]"
        >
          {isFa ? hostCapability.summaryFa : hostCapability.summaryEn}
        </div>
      )}

      {/* Expandable Diagnostic Body */}
      {isExpanded && (
        <div className="border-t border-[var(--avp-border)] px-4 py-3.5 space-y-4">
          {/* Endpoint Configuration Form */}
          <form
            onSubmit={handleSubmitEndpoint}
            noValidate
            className="flex flex-col lg:flex-row lg:items-end gap-3"
          >
            <div className="flex-1 min-w-0 space-y-1">
              <label
                htmlFor={inputId}
                className="block text-xs font-medium text-[var(--avp-text-secondary)]"
              >
                {isFa
                  ? 'نشانی پیکربندی‌شده API سرویس محلی Companion'
                  : 'Configured Companion Web Service API Endpoint'}
              </label>
              <input
                id={inputId}
                data-testid="input-companion-endpoint"
                type="text"
                dir="ltr"
                value={draftEndpoint}
                onChange={(e) => {
                  setDraftEndpoint(e.target.value);
                  if (validationError) setValidationError(null);
                }}
                placeholder="/api/v2/companion"
                aria-invalid={Boolean(validationError)}
                className="avp-input w-full px-3 py-2 text-xs font-mono"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="submit"
                data-testid="btn-companion-save-test"
                disabled={isChecking}
                className="avp-btn avp-btn-primary text-xs font-semibold"
              >
                {isFa ? 'ذخیره و بررسی' : 'Save & Probe'}
              </button>

              {hostCapability.sameOriginCompanionSupported && (
                <button
                  type="button"
                  data-testid="btn-companion-preset-same-origin"
                  onClick={() => handleSelectPreset(DEFAULT_COMPANION_ENDPOINT)}
                  className={`avp-btn text-xs transition-colors ${
                    endpoint === DEFAULT_COMPANION_ENDPOINT
                      ? 'border-[var(--avp-success)]/60 bg-[var(--avp-success-soft)] text-[var(--avp-success-text)]'
                      : 'avp-btn-outline'
                  }`}
                >
                  {isFa ? (
                    <>
                      میزبان فعلی (<bdi dir="ltr" className="font-mono">/api/v2/companion</bdi>)
                    </>
                  ) : (
                    'Same-Origin (/api/v2/companion)'
                  )}
                </button>
              )}

              <button
                type="button"
                data-testid="btn-companion-preset-standalone"
                onClick={() => handleSelectPreset(STANDALONE_COMPANION_ENDPOINT)}
                disabled={companionUnsupportedOnHost}
                className={`avp-btn text-xs transition-colors ${
                  endpoint === STANDALONE_COMPANION_ENDPOINT
                    ? 'border-[var(--avp-success)]/60 bg-[var(--avp-success-soft)] text-[var(--avp-success-text)]'
                    : 'avp-btn-outline'
                }`}
              >
                {isFa ? (
                  <>
                    دسکتاپ محلی (<bdi dir="ltr" className="font-mono">127.0.0.1:47291</bdi>)
                  </>
                ) : (
                  'Local Daemon (127.0.0.1:47291)'
                )}
              </button>
            </div>
          </form>

          {validationError && (
            <div
              role="alert"
              data-testid="companion-endpoint-validation-error"
              className="px-3 py-2 rounded-md border border-[var(--avp-danger)]/40 bg-[var(--avp-danger-soft)] text-xs text-[var(--avp-danger-text)] flex items-center gap-2"
            >
              <XCircle className="w-4 h-4 text-[var(--avp-danger)] shrink-0" aria-hidden="true" />
              <span>{validationError}</span>
            </div>
          )}

          {/* 3-Stage Diagnostic Breakdown (clean hairline-divided grid, no nested card shadows) */}
          {report && (
            <div className="space-y-3">
              <div
                data-testid="companion-diagnostic-stages"
                className={`grid grid-cols-1 ${
                  report.stages.length >= 3
                    ? 'md:grid-cols-3'
                    : report.stages.length === 2
                      ? 'md:grid-cols-2'
                      : 'md:grid-cols-1'
                } divide-y md:divide-y-0 md:divide-x ${isFa ? 'md:divide-x-reverse' : ''} divide-[var(--avp-border)] border border-[var(--avp-border)] rounded-md bg-[var(--avp-bg-subtle)]`}
              >
                {report.stages.map((stage) => {
                  const stageMeta = getStageStatusMeta(stage.status, isFa);
                  return (
                    <div
                      key={stage.id}
                      data-testid={`companion-stage-${stage.id}`}
                      className="p-3 space-y-1.5"
                    >
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-semibold text-[var(--avp-text)]">
                          {getStageTitle(stage.id, isFa)}
                        </span>
                        <span className={`inline-flex items-center gap-1 font-semibold whitespace-nowrap ${stageMeta.className}`}>
                          {stageMeta.icon}
                          <span>{stageMeta.label}</span>
                        </span>
                      </div>

                      <p className="text-xs text-[var(--avp-text-secondary)] leading-relaxed">
                        {isFa ? stage.summaryFa : stage.summaryEn}
                      </p>

                      <div className="flex items-center justify-between gap-2 text-[11px] font-mono tabular-nums text-[var(--avp-text-muted)] pt-0.5">
                        <span dir="ltr" className="truncate" title={stage.detail ?? undefined}>
                          {stage.detail ?? '—'}
                        </span>
                        {stage.latencyMs !== null && (
                          <span dir="ltr" className="shrink-0">
                            {stage.latencyMs} ms
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Clean Unboxed Runtime & Privacy Proof Metadata Row */}
              {report.health && (
                <div
                  data-testid="companion-runtime-metadata"
                  className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[var(--avp-text-secondary)]"
                >
                  <span className="inline-flex items-center gap-1.5 text-[var(--avp-text)] font-medium">
                    <Activity className="w-3.5 h-3.5 text-[var(--avp-success)]" aria-hidden="true" />
                    <span dir="ltr" className="font-mono">
                      {report.health.runtime.runtimeName}
                    </span>
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>
                    {report.health.runtime.activeModelId ? (
                      <>
                        {isFa ? 'مدل فعال:' : 'Active model:'}{' '}
                        <bdi dir="ltr" className="font-mono text-[var(--avp-text)]">
                          {report.health.runtime.activeModelId}
                        </bdi>
                      </>
                    ) : report.health.runtime.installedModels.length > 0 ? (
                      <>
                        {isFa ? 'مدل‌های محلی آماده:' : 'Local models ready:'}{' '}
                        <span className="font-mono tabular-nums text-[var(--avp-text)]">
                          {report.health.runtime.installedModels.length}
                        </span>
                      </>
                    ) : (
                      isFa ? 'مدل محلی نصب نشده' : 'No local model installed'
                    )}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span dir="ltr" className="font-mono tabular-nums">
                    {report.health.runtime.cpuThreads} threads
                  </span>
                  <span aria-hidden="true">·</span>
                  <span dir="ltr" className="font-mono tabular-nums">
                    {report.health.runtime.processRssMb} MB RSS
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="inline-flex items-center gap-1 text-[var(--avp-success-text)]">
                    <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>
                      {report.health.offlineOnlyEnforced
                        ? isFa
                          ? 'آفلاین کامل (بدون ارسال ابری)'
                          : 'Offline-Only Enforced'
                        : isFa
                          ? 'حالت ترکیبی'
                          : 'Hybrid Mode'}
                    </span>
                  </span>
                  {formattedCheckedTime && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums text-[var(--avp-text-muted)]">
                        {isFa ? `آخرین بررسی: ${formattedCheckedTime}` : `Checked: ${formattedCheckedTime}`}
                      </span>
                    </>
                  )}
                </div>
              )}

              {/* Actionable Remediation Notice when not healthy */}
              {(report.remediationFa || report.remediationEn) && (
                <div
                  role="note"
                  data-testid="companion-remediation-note"
                  className="px-3 py-2 rounded-md border border-[var(--avp-warning)]/35 bg-[var(--avp-warning-soft)] text-xs text-[var(--avp-warning-text)]"
                >
                  {isFa ? report.remediationFa : report.remediationEn}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
};
