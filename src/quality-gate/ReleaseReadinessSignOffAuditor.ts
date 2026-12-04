export interface MvpAndReleaseChecklistEvidence {
  readonly candidateCommitSha?: string;
  readonly artifactSha256?: string;
  readonly evidenceRefs?: readonly string[];
  // معیارهای ۱۱گانه موفقیت MVP (بخش ۶۱ سند نسخه ۱.۲)
  readonly importToExportWorksOfflineWithoutExternalApi: boolean;
  readonly zeroWaitGroupAAvailableImmediatelyAfterImport: boolean;
  readonly projectSurvivesTabCloseAndCrashRecovery: boolean;
  readonly originalSourceAssetByteHashUnchanged: boolean;
  readonly persianAsrBenchmarkedOnTargetDevices: boolean;
  readonly postEditSplicesClickFreeAndPreserveEzafe: boolean;
  readonly smartSuggestionsRequireExplicitUserApproval: boolean;
  readonly playbackUnderrunsZeroDuringBackgroundAi: boolean;
  readonly storageAndOpfsLockErrorsZeroUnderStress: boolean;
  readonly fourWayVersionsAndModelProvenanceTracked: boolean;
  readonly deviceRamAndDurationLimitsShownTransparently: boolean;

  // وضعیت عبور از ۱۰ دروازه کیفیت انتشار (بخش ۶۵ سند نسخه ۱.۲)
  readonly gates: {
    readonly functional: boolean;
    readonly audioQuality: boolean;
    readonly persianAiAndProsodicQuality: boolean;
    readonly performance: boolean;
    readonly memoryDiskAndStability: boolean;
    readonly storageAndRecovery: boolean;
    readonly securityAndCrossOriginIsolation: boolean;
    readonly compatibilityAcrossDesktopAndIos: boolean;
    readonly regression: boolean;
    readonly userAcceptance: boolean;
  };
}

export interface ReleaseSignOffVerdict {
  readonly approvedForRelease: boolean;
  readonly mvpCriteriaPassedCount: number;
  readonly releaseGatesPassedCount: number;
  readonly blockingFailures: string[];
  readonly generatedAtIso: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export class ReleaseReadinessSignOffAuditor {
  /**
   * ارزیابی نهایی تمام ۱۱ معیار MVP (بخش ۶۱) و ۱۰ دروازه انتشار (بخش ۶۵)
   * شکست حتی یک مورد بحرانی مانع انتشار می‌شود.
   */
  public static evaluateReleaseSignOff(
    evidence: MvpAndReleaseChecklistEvidence,
  ): ReleaseSignOffVerdict {
    const blockingFailures: string[] = [];
    if (!isRecord(evidence)) {
      return {
        approvedForRelease: false,
        mvpCriteriaPassedCount: 0,
        releaseGatesPassedCount: 0,
        blockingFailures: ['BLOCKER_MALFORMED_EVIDENCE: Expected an evidence object.'],
        generatedAtIso: new Date().toISOString(),
      };
    }
    const values = evidence as unknown as Record<string, unknown>;

    const mvpChecks: [string, boolean][] = [
      [
        'MVP-01: گردش کامل Import تا Export بدون API خارجی',
        values.importToExportWorksOfflineWithoutExternalApi === true,
      ],
      [
        'MVP-02: دسترسی فوری به قابلیت‌های گروه A در ثانیه صفر',
        values.zeroWaitGroupAAvailableImmediatelyAfterImport === true,
      ],
      [
        'MVP-03: بازیابی کامل پروژه پس از بسته شدن تب/کرش',
        values.projectSurvivesTabCloseAndCrashRecovery === true,
      ],
      [
        'MVP-04: حفظ بدون تغییر فایل صوتی اصلی مبدأ',
        values.originalSourceAssetByteHashUnchanged === true,
      ],
      [
        'MVP-05: بنچمارک ASR فارسی روی دستگاه‌های هدف',
        values.persianAsrBenchmarkedOnTargetDevices === true,
      ],
      [
        'MVP-06: برش‌های بدون کلیک صوتی و حفاظت از کسره اضافه',
        values.postEditSplicesClickFreeAndPreserveEzafe === true,
      ],
      [
        'MVP-07: عدم اعمال خودکار پیشنهادها بدون تایید کاربر',
        values.smartSuggestionsRequireExplicitUserApproval === true,
      ],
      [
        'MVP-08: پخش بدون وقفه (Zero Underrun) همزمان با پردازش پس‌زمینه',
        values.playbackUnderrunsZeroDuringBackgroundAi === true,
      ],
      [
        'MVP-09: صفر بودن خطای قفل فایل OPFS در تست استرس',
        values.storageAndOpfsLockErrorsZeroUnderStress === true,
      ],
      [
        'MVP-10: ردیابی کامل چهار نسخه پروژه و منشأ مدل‌ها',
        values.fourWayVersionsAndModelProvenanceTracked === true,
      ],
      [
        'MVP-11: شفاف‌سازی محدودیت‌های واقعی سخت‌افزار و حافظه',
        values.deviceRamAndDurationLimitsShownTransparently === true,
      ],
    ];

    let mvpPassed = 0;
    for (const [label, ok] of mvpChecks) {
      if (ok) {
        mvpPassed++;
      } else {
        blockingFailures.push(`BLOCKER_${label}`);
      }
    }
    const mvpFieldNames = [
      'importToExportWorksOfflineWithoutExternalApi',
      'zeroWaitGroupAAvailableImmediatelyAfterImport',
      'projectSurvivesTabCloseAndCrashRecovery',
      'originalSourceAssetByteHashUnchanged',
      'persianAsrBenchmarkedOnTargetDevices',
      'postEditSplicesClickFreeAndPreserveEzafe',
      'smartSuggestionsRequireExplicitUserApproval',
      'playbackUnderrunsZeroDuringBackgroundAi',
      'storageAndOpfsLockErrorsZeroUnderStress',
      'fourWayVersionsAndModelProvenanceTracked',
      'deviceRamAndDurationLimitsShownTransparently',
    ];
    if (mvpFieldNames.some((field) => typeof values[field] !== 'boolean')) {
      blockingFailures.push('BLOCKER_MALFORMED_EVIDENCE: MVP criteria must be booleans.');
    }

    const expectedGateNames = [
      'functional',
      'audioQuality',
      'persianAiAndProsodicQuality',
      'performance',
      'memoryDiskAndStability',
      'storageAndRecovery',
      'securityAndCrossOriginIsolation',
      'compatibilityAcrossDesktopAndIos',
      'regression',
      'userAcceptance',
    ];
    const rawGates = values.gates;
    const validGateObject = isRecord(rawGates);
    const gateEntries = validGateObject
      ? Object.entries(rawGates)
      : [];
    if (
      !validGateObject ||
      Object.keys(rawGates).length !== expectedGateNames.length ||
      expectedGateNames.some((gate) => typeof rawGates[gate] !== 'boolean') ||
      Object.keys(rawGates).some((gate) => !expectedGateNames.includes(gate))
    ) {
      blockingFailures.push('BLOCKER_MALFORMED_EVIDENCE: Release gates must contain exactly the known boolean criteria.');
    }
    let gatesPassed = 0;
    for (const [gateName, ok] of gateEntries) {
      if (ok === true && expectedGateNames.includes(gateName)) {
        gatesPassed++;
      } else {
        blockingFailures.push(`GATE_FAILED_${gateName.toUpperCase()}`);
      }
    }

    if (
      typeof values.candidateCommitSha !== 'string' ||
      !/^[0-9a-f]{40}$/i.test(values.candidateCommitSha) ||
      typeof values.artifactSha256 !== 'string' ||
      !/^[0-9a-f]{64}$/i.test(values.artifactSha256) ||
      !Array.isArray(values.evidenceRefs) ||
      values.evidenceRefs.length === 0 ||
      values.evidenceRefs.some((ref) => typeof ref !== 'string' || ref.trim().length === 0)
    ) {
      blockingFailures.push('BLOCKER_RELEASE_METADATA: Candidate commit, artifact SHA-256, and evidence references are mandatory.');
    }
    blockingFailures.push(
      'BLOCKER_EVIDENCE_UNVERIFIED: Existing qualification evidence does not bind this candidate source tree, artifact, or signing qualification.',
    );

    return {
      approvedForRelease: blockingFailures.length === 0,
      mvpCriteriaPassedCount: mvpPassed,
      releaseGatesPassedCount: gatesPassed,
      blockingFailures,
      generatedAtIso: new Date().toISOString(),
    };
  }
}
