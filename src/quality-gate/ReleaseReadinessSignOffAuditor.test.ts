import test from 'node:test';
import assert from 'node:assert/strict';
import { ReleaseReadinessSignOffAuditor } from './ReleaseReadinessSignOffAuditor';
import {
  MANDATORY_RELEASE_GATE_KEYS,
  buildReleaseReadinessReport,
  type ReleaseGateEvidence,
} from './ReleaseReadinessGate';

test('Section 91: ReleaseReadinessSignOffAuditor blocks checklist-only evidence and any failed criterion', () => {
  const fullPassEvidence = {
    candidateCommitSha: 'c312d0e7881937815284c2e119d9977ea45e0b72',
    artifactSha256: '2f440797c6eb4b6bbf6f8239682a20d3750ce49772d656121f6d1791e63483ba',
    evidenceRefs: ['docs/shahab/SHAHAB_RELEASE_READINESS_DECISION.md'],
    importToExportWorksOfflineWithoutExternalApi: true,
    zeroWaitGroupAAvailableImmediatelyAfterImport: true,
    projectSurvivesTabCloseAndCrashRecovery: true,
    originalSourceAssetByteHashUnchanged: true,
    persianAsrBenchmarkedOnTargetDevices: true,
    postEditSplicesClickFreeAndPreserveEzafe: true,
    smartSuggestionsRequireExplicitUserApproval: true,
    playbackUnderrunsZeroDuringBackgroundAi: true,
    storageAndOpfsLockErrorsZeroUnderStress: true,
    fourWayVersionsAndModelProvenanceTracked: true,
    deviceRamAndDurationLimitsShownTransparently: true,
    gates: {
      functional: true,
      audioQuality: true,
      persianAiAndProsodicQuality: true,
      performance: true,
      memoryDiskAndStability: true,
      storageAndRecovery: true,
      securityAndCrossOriginIsolation: true,
      compatibilityAcrossDesktopAndIos: true,
      regression: true,
      userAcceptance: true,
    },
  };

  const passVerdict = ReleaseReadinessSignOffAuditor.evaluateReleaseSignOff(fullPassEvidence);
  assert.equal(passVerdict.approvedForRelease, false);
  assert.equal(passVerdict.mvpCriteriaPassedCount, 11);
  assert.equal(passVerdict.releaseGatesPassedCount, 10);
  assert.ok(passVerdict.blockingFailures.includes('BLOCKER_EVIDENCE_UNVERIFIED: Existing qualification evidence does not bind this candidate source tree, artifact, or signing qualification.'));

  const failedVerdict = ReleaseReadinessSignOffAuditor.evaluateReleaseSignOff({
    ...fullPassEvidence,
    smartSuggestionsRequireExplicitUserApproval: false,
  });
  assert.equal(failedVerdict.approvedForRelease, false);
  assert.ok(failedVerdict.blockingFailures.some((failure) => failure.includes('MVP-07')));
  assert.ok(failedVerdict.blockingFailures.includes('BLOCKER_EVIDENCE_UNVERIFIED: Existing qualification evidence does not bind this candidate source tree, artifact, or signing qualification.'));
  assert.equal(
    ReleaseReadinessSignOffAuditor.evaluateReleaseSignOff(null as unknown as never)
      .approvedForRelease,
    false,
  );
  assert.equal(
    ReleaseReadinessSignOffAuditor.evaluateReleaseSignOff({
      ...fullPassEvidence,
      gates: { ...fullPassEvidence.gates, functional: 'yes' },
    } as unknown as typeof fullPassEvidence).approvedForRelease,
    false,
  );
  assert.equal(
    ReleaseReadinessSignOffAuditor.evaluateReleaseSignOff({
      ...fullPassEvidence,
      gates: { ...fullPassEvidence.gates, unexpectedGate: true },
    } as unknown as typeof fullPassEvidence).approvedForRelease,
    false,
  );
});

test('Release gate requires exact mandatory coverage and keeps production NO-GO without verifiable candidate evidence', () => {
  const commit = 'c312d0e7881937815284c2e119d9977ea45e0b72';
  const artifact = '2f440797c6eb4b6bbf6f8239682a20d3750ce49772d656121f6d1791e63483ba';
  const allPass = MANDATORY_RELEASE_GATE_KEYS.map((gate) => ({
    gate,
    mandatory: true,
    status: 'PASS',
    summary: 'Verified.',
    details: [],
    evidenceRef: `docs/shahab/evidence-${gate}.json`,
    candidateCommitSha: commit,
    artifactSha256: artifact,
    verifiedAtIso: '2026-12-02T22:47:12.000Z',
  })) satisfies readonly ReleaseGateEvidence[];

  const approved = buildReleaseReadinessReport({
    gates: allPass,
    candidateCommitSha: commit,
    artifactSha256: artifact,
    nowIso: '2026-12-03T00:00:00.000Z',
  });
  assert.equal(approved.productionReady, false);
  assert.equal(approved.technicallyBuildable, true);
  assert.equal(approved.overallDecision, 'NOT_READY_BLOCKED');
  assert.ok(approved.productionBlockers.some((blocker) => blocker.includes('EVIDENCE_UNVERIFIED')));

  const missing = buildReleaseReadinessReport({
    gates: allPass.slice(1),
    candidateCommitSha: commit,
    artifactSha256: artifact,
    nowIso: '2026-12-03T00:00:00.000Z',
  });
  assert.equal(missing.productionReady, false);
  assert.equal(missing.overallDecision, 'NOT_READY_BLOCKED');

  const duplicate = buildReleaseReadinessReport({
    gates: [...allPass, allPass[0]],
    candidateCommitSha: commit,
    artifactSha256: artifact,
    nowIso: '2026-12-03T00:00:00.000Z',
  });
  assert.equal(duplicate.productionReady, false);

  const unknownGate = buildReleaseReadinessReport({
    gates: allPass.map((gate, index) =>
      index === 0 ? { ...gate, gate: 'UNKNOWN_GATE' } : gate,
    ) as unknown as readonly ReleaseGateEvidence[],
    nowIso: '2026-12-03T00:00:00.000Z',
  });
  assert.equal(unknownGate.productionReady, false);
  assert.ok(unknownGate.productionBlockers.some((blocker) => blocker.includes('RELEASE_GATE_LIST')));

  const mismatched = buildReleaseReadinessReport({
    gates: allPass.map((gate, index) => index === 0
      ? { ...gate, candidateCommitSha: 'deadbeef' }
      : gate),
    candidateCommitSha: commit,
    artifactSha256: artifact,
      nowIso: '2026-12-03T00:00:00.000Z',
  });
  assert.equal(mismatched.productionReady, false);

  const futureTimestamp = buildReleaseReadinessReport({
    gates: allPass.map((gate, index) =>
      index === 0 ? { ...gate, verifiedAtIso: '2027-01-01T00:00:00.000Z' } : gate,
    ),
    candidateCommitSha: commit,
    artifactSha256: artifact,
    nowIso: '2026-12-03T00:00:00.000Z',
  });
  assert.equal(futureTimestamp.productionReady, false);
  assert.ok(futureTimestamp.productionBlockers.some((blocker) => blocker.includes('RELEASE_GATE_LIST')));

  const invalidRecords = buildReleaseReadinessReport({
      gates: [
        ...allPass.slice(1),
        { ...allPass[0], status: 'APPROVED' },
      ] as unknown as readonly ReleaseGateEvidence[],
      nowIso: 'not-a-date',
  });
  assert.equal(invalidRecords.productionReady, false);
  assert.equal(invalidRecords.technicallyBuildable, false);
  assert.ok(invalidRecords.productionBlockers.some((blocker) => blocker.includes('RELEASE_GATE_LIST')));
  assert.doesNotThrow(() =>
    buildReleaseReadinessReport({
      gates: null as unknown as readonly ReleaseGateEvidence[],
    }),
  );
});
