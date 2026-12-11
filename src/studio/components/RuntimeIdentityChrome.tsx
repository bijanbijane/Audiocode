import React, { useState } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';
import type {
  ShahabLocalRuntimeStatusResponse,
  ShahabRuntimeProbeErrorCode,
} from '../../asr-core/ShahabLocalHttpClient';
import type { ShahabBrowserPrepSnapshot } from '../../lifecycle/ShahabBrowserModelBootstrap';
import { ShahabLiveStatusWidget } from '../../components/ShahabLiveStatusWidget';

export interface RuntimeIdentityChromeProps {
  readonly isFa: boolean;
  readonly locale: 'fa' | 'en';
  readonly shahabRuntimeStatus: ShahabLocalRuntimeStatusResponse | null;
  readonly shahabBrowserPrep: ShahabBrowserPrepSnapshot;
  readonly isTranscribingAsr: boolean;
  readonly shahabStatusCheckedOnce: boolean;
  readonly isRefreshingShahabStatus: boolean;
  readonly shahabStatusLastCheckedMs: number | null;
  readonly shahabProbeErrorCode?: ShahabRuntimeProbeErrorCode | null;
  readonly onRefreshShahab: () => void;
}

/**
 * UX-002/003/011/012 — durable runtime identity with explicit path label.
 * Collapsed by default to avoid stacking another full chrome band.
 */
export const RuntimeIdentityChrome: React.FC<RuntimeIdentityChromeProps> = ({
  isFa,
  locale,
  shahabRuntimeStatus,
  shahabBrowserPrep,
  isTranscribingAsr,
  shahabStatusCheckedOnce,
  isRefreshingShahabStatus,
  shahabStatusLastCheckedMs,
  shahabProbeErrorCode = null,
  onRefreshShahab,
}) => {
  const [expanded, setExpanded] = useState(false);
  const httpAvailable = Boolean(shahabRuntimeStatus?.available);
  const runtimeLabel = httpAvailable
    ? isFa
      ? 'HTTP شهاب (محلی)'
      : 'Local SHAHAB HTTP'
    : isFa
      ? 'مرورگر ONNX/WASM (مسیر اصلی وب)'
      : 'Browser ONNX/WASM (primary web path)';

  const readinessOk =
    httpAvailable ||
    shahabBrowserPrep.state === 'READY' ||
    shahabBrowserPrep.state === 'DEGRADED';
  const toneClass = readinessOk
    ? 'border-[var(--avp-success)]/25 bg-[var(--avp-success)]/8 text-[var(--avp-text-secondary)]'
    : 'border-[var(--avp-warning)]/30 bg-[var(--avp-warning)]/10 text-[var(--avp-warning-text)]';

  return (
    <div
      className={`border-b border-[var(--avp-border)] ${toneClass}`}
      data-testid="studio-runtime-identity"
      data-runtime-path={httpAvailable ? 'shahab-http' : 'browser-onnx'}
    >
      <button
        type="button"
        data-testid="btn-toggle-runtime-identity"
        aria-expanded={expanded}
        onClick={() => setExpanded((v) => !v)}
        className="w-full px-3 py-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-start text-[11px] min-h-[36px]"
      >
        <span className="font-semibold text-[var(--avp-text)]">
          {isFa ? 'هویت زمان‌اجرا' : 'Runtime identity'}
        </span>
        <span aria-hidden="true">·</span>
        <span data-testid="asr-runtime-label" className="whitespace-normal break-words">
          {runtimeLabel}
        </span>
        {shahabBrowserPrep.state === 'READY' && shahabBrowserPrep.modelId ? (
          <>
            <span aria-hidden="true">·</span>
            <span className="whitespace-normal break-words text-[var(--avp-text-muted)]">
              {shahabBrowserPrep.modelId}
            </span>
          </>
        ) : null}
        <span className="ms-auto inline-flex items-center gap-1 text-[var(--avp-text-muted)]">
          {expanded ? (
            <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" />
          ) : (
            <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
          )}
          <span>{isFa ? (expanded ? 'بستن جزئیات' : 'جزئیات موتور') : expanded ? 'Hide' : 'Details'}</span>
        </span>
      </button>
      {expanded && (
        <div className="px-3 pb-2">
          <ShahabLiveStatusWidget
            status={shahabRuntimeStatus}
            isTranscribing={isTranscribingAsr}
            hasCheckedOnce={shahabStatusCheckedOnce}
            isRefreshing={isRefreshingShahabStatus}
            lastCheckedAtMs={shahabStatusLastCheckedMs}
            locale={locale}
            probeErrorCode={shahabProbeErrorCode}
            onRefresh={onRefreshShahab}
          />
        </div>
      )}
    </div>
  );
};
