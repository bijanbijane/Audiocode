import { describe, expect, it } from 'vitest';
import { PlatformControlPlaneService } from '../../platform/PlatformControlPlaneEngine';
import { SpeechModelFactoryService } from '../SpeechModelFactoryService';

describe('Speech Model Factory training preflight', () => {
  it('blocks unavailable GPU training without fabricating progress, weights, or checkpoints', () => {
    const factory = new SpeechModelFactoryService(new PlatformControlPlaneService());
    const experiment = factory.createExperiment({
      tenantId: 'org_training_preflight',
      projectId: 'prj_training_preflight',
      experimentName: 'gpu-unavailable',
      primaryObjective: 'PERSIAN_WER_REDUCTION',
      hypothesis: {
        problemAddressed: 'GPU availability',
        proposedChange: 'Use a GPU resource class',
        expectedMeasurableEffect: 'Block before training when no GPU is detected',
        affectedDatasetSlices: ['overall'],
        possibleNegativeEffects: 'No training output is produced',
        acceptanceCriterion: 'The run remains blocked without artifacts',
      },
      modelFamily: 'qwen3_asr',
      architecture: 'AuT-Qwen3-1.7B-LoRA',
      initializationType: 'PARAMETER_EFFICIENT_FINE_TUNING',
      baseModelVersion: 'Qwen/Qwen3-ASR-1.7B',
      datasetReleaseIds: ['ds_rel_training_preflight'],
      requestedResourceClass: 'GPU_MEDIUM',
      ownerId: 'usr_training_preflight',
    });

    const run = factory.startTrainingRun({
      tenantId: experiment.tenantId,
      experimentId: experiment.experimentId,
      resourceClass: 'GPU_MEDIUM',
    });

    expect(run.status).toBe('BLOCKED');
    expect(run.failureCategory).toBe('GPU_UNAVAILABLE');
    expect(run.preflightPassed).toBe(false);
    expect(run.currentStep).toBe(0);
    expect(run.lossHistory).toEqual([]);
    expect(run.weightsOutputSummary).toBeNull();
    expect(run.telemetry.costCategory).toBe('UNKNOWN');
    expect(factory.listCheckpointsForRun(experiment.tenantId, run.trainingRunId)).toEqual([]);
  });
});
