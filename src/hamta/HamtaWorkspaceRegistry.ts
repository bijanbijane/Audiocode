/**
 * HAMTA — Real Workspace Gold Corpus Registry & Express HTTP Router
 *
 * Manages on-disk storage in `<workspaceRoot>/data/hamta-gold-corpus/` for:
 *  - Registered real Persian WAV corpus metadata (`registry.json`)
 *  - Uploaded WAV files (`audio/<sampleId>.wav`) without moving user workspace files
 *  - Human annotations & immutable Gold history (`annotations/<sampleId>.json`)
 *  - Executed benchmark runs (`runs/<runId>.json`)
 *  - Real on-disk acoustic model inventory inspection (CTC / Transducer)
 *
 * Strictly preserves SHAHAB vs HAMTA separation and never promotes synthetic fixtures
 * or HAMTA model predictions to `APPROVED_GOLD`.
 */

import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  appendJournal,
  clearCompletedJournal,
  recoverHamtaJournal,
  scanHamtaOrphans,
} from './HamtaCorpusJournal.ts';
import type {
  CtcLogProbEvidence,
  PersianAlignmentEvalCategory,
} from './HamtaAlignmentEngine.ts';
import { decodeAudioBufferToMonoPcm } from './HamtaCtcEvidenceProvider.ts';
import {
  HamtaBenchmarkSuite,
  type BenchmarkDatasetSnapshot,
  type BenchmarkRunSummary,
  type BenchmarkSampleAnnotationRecord,
  type BenchmarkSpeechStyle,
  type BenchmarkStrategyId,
  type BenchmarkTranscriptSource,
  type DatasetChangeLogEntry,
  type DatasetLicenseMetadata,
  type DatasetSplitRole,
} from './HamtaBenchmarkSuite.ts';

export interface WorkspaceCorpusRegistryEntry {
  readonly sampleId: string;
  readonly title: string;
  readonly audioRelativePath: string;
  readonly sourceOrigin: 'WORKSPACE_DISCOVERED' | 'USER_UPLOADED';
  readonly category: PersianAlignmentEvalCategory;
  readonly speechStyle: BenchmarkSpeechStyle;
  readonly language: 'fa' | 'fa-en';
  readonly speakerId: string;
  readonly sessionId: string;
  readonly speakerCount: number;
  readonly sampleRateHz: number;
  readonly channelsSource: number;
  readonly bitDepth: number;
  readonly formatLabel: string;
  readonly durationSec: number;
  readonly audioSha256: string;
  readonly transcriptText: string;
  readonly transcriptSource: BenchmarkTranscriptSource;
  readonly licenseInfo: DatasetLicenseMetadata;
  readonly split: DatasetSplitRole;
  readonly createdAtIso: string;
  readonly updatedAtIso: string;
}

export interface WorkspaceModelInventoryStatus {
  readonly ctcModel: {
    readonly status: 'AVAILABLE_ON_DISK' | 'NOT_AVAILABLE';
    readonly available: boolean;
    readonly modelPath: string | null;
    readonly tokensPath: string | null;
    readonly message: string;
  };
  readonly transducerModel: {
    readonly status: 'AVAILABLE_ON_DISK' | 'MANIFEST_ONLY_NOT_EXECUTABLE' | 'NOT_AVAILABLE';
    readonly available: boolean;
    readonly manifestPresent: boolean;
    readonly tokensPresent: boolean;
    readonly onnxWeightsPresent: boolean;
    readonly modelDir: string | null;
    readonly tokenCount: number;
    readonly message: string;
  };
}

export interface WorkspaceCorpusRegistryManifest {
  readonly schemaVersion: 1;
  readonly datasetId: string;
  readonly datasetName: string;
  readonly datasetVersion: string;
  readonly updatedAtIso: string;
  readonly samples: WorkspaceCorpusRegistryEntry[];
  readonly datasetChangeLog: DatasetChangeLogEntry[];
}

function sha256Hex(buf: Uint8Array): string {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function sanitizeSampleId(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 80);
  return cleaned || `wav_${Date.now()}`;
}

export class HamtaWorkspaceRegistry {
  public readonly workspaceRoot: string;
  public readonly corpusDir: string;
  public readonly audioDir: string;
  public readonly annotationsDir: string;
  public readonly runsDir: string;
  public readonly registryPath: string;

  constructor(params?: { readonly workspaceRoot?: string; readonly corpusDir?: string }) {
    this.workspaceRoot = path.resolve(params?.workspaceRoot ?? process.cwd());
    this.corpusDir = path.resolve(
      params?.corpusDir ?? path.join(this.workspaceRoot, 'data', 'hamta-gold-corpus'),
    );
    this.audioDir = path.join(this.corpusDir, 'audio');
    this.annotationsDir = path.join(this.corpusDir, 'annotations');
    this.runsDir = path.join(this.corpusDir, 'runs');
    this.registryPath = path.join(this.corpusDir, 'registry.json');
    this.ensureDirectories();
  }

  private ensureDirectories(): void {
    fs.mkdirSync(this.corpusDir, { recursive: true });
    fs.mkdirSync(this.audioDir, { recursive: true });
    fs.mkdirSync(this.annotationsDir, { recursive: true });
    fs.mkdirSync(this.runsDir, { recursive: true });
    // AC-09-005: reconcile incomplete register/delete journal after restart.
    void this.recoverAtomicJournal();
  }

  /** AC-09-005: crash recovery for WAV↔Manifest journal. */
  public recoverAtomicJournal(): { readonly recovered: number } {
    const manifest = this.readManifest();
    return recoverHamtaJournal({
      corpusDir: this.corpusDir,
      audioDir: this.audioDir,
      manifestHasSample: (sampleId) => manifest.samples.some((s) => s.sampleId === sampleId),
      removeManifestSample: (sampleId) => {
        const m = this.readManifest();
        const next = {
          ...m,
          samples: m.samples.filter((s) => s.sampleId !== sampleId),
          updatedAtIso: new Date().toISOString(),
        };
        this.writeManifest(next);
      },
    });
  }

  public scanOrphans() {
    const manifest = this.readManifest();
    return scanHamtaOrphans({
      audioDir: this.audioDir,
      manifestSampleIds: manifest.samples.map((s) => s.sampleId),
      manifestAudioPaths: manifest.samples.map((s) =>
        path.resolve(this.workspaceRoot, s.audioRelativePath),
      ),
    });
  }

  private readManifest(): WorkspaceCorpusRegistryManifest {
    if (!fs.existsSync(this.registryPath)) {
      const initial: WorkspaceCorpusRegistryManifest = {
        schemaVersion: 1,
        datasetId: 'hamta-persian-gold-corpus',
        datasetName: 'HAMTA Persian Alignment Gold Corpus',
        datasetVersion: '1.0.0',
        updatedAtIso: new Date().toISOString(),
        samples: [],
        datasetChangeLog: [],
      };
      fs.writeFileSync(this.registryPath, JSON.stringify(initial, null, 2) + '\n', 'utf8');
      return initial;
    }
    const raw = fs.readFileSync(this.registryPath, 'utf8');
    return JSON.parse(raw) as WorkspaceCorpusRegistryManifest;
  }

  private writeManifest(manifest: WorkspaceCorpusRegistryManifest): void {
    const tmpPath = `${this.registryPath}.tmp-${process.pid}`;
    fs.writeFileSync(tmpPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
    fs.renameSync(tmpPath, this.registryPath);
  }

  /**
   * Scans workspace for licensed real Persian speech WAVs (excluding synthetic tone renders)
   * and registers them once without moving or modifying the original files.
   */
  public discoverAndSeedLicensedWorkspaceAudio(): WorkspaceCorpusRegistryEntry[] {
    const manifest = this.readManifest();
    const fleursRelPath = 'e2e/fixtures/shahab-fleurs-fa-ir-test.wav';
    const fleursAbs = path.join(this.workspaceRoot, fleursRelPath);

    if (fs.existsSync(fleursAbs)) {
      const already = manifest.samples.some(
        (s) => s.audioRelativePath === fleursRelPath || s.sampleId === 'ws_fleurs_fa_ir_test_2429365418083437624',
      );
      if (!already) {
        const bytes = new Uint8Array(fs.readFileSync(fleursAbs));
        const decoded = decodeAudioBufferToMonoPcm(bytes);
        const durationSec = Number(
          (decoded.samples.length / Math.max(1, decoded.sampleRateHz)).toFixed(4),
        );
        const audioSha256 = sha256Hex(bytes);
        const nowIso = new Date().toISOString();
        const entry: WorkspaceCorpusRegistryEntry = {
          sampleId: 'ws_fleurs_fa_ir_test_2429365418083437624',
          title: 'Google FLEURS fa_ir/test (2429365418083437624)',
          audioRelativePath: fleursRelPath,
          sourceOrigin: 'WORKSPACE_DISCOVERED',
          category: 'CLEAN_STUDIO',
          speechStyle: 'CLEAN_READ',
          language: 'fa',
          speakerId: 'fleurs_fa_test_spk_2429365418083437624',
          sessionId: 'google_fleurs_fa_ir_test',
          speakerCount: 1,
          sampleRateHz: decoded.sampleRateHz,
          channelsSource: decoded.channelsSource,
          bitDepth: decoded.bitDepth,
          formatLabel: decoded.formatLabel,
          durationSec,
          audioSha256,
          transcriptText: 'کشتی گیران همکار نیز به لونا ادای احترام کردند',
          transcriptSource: 'HUMAN_TRANSCRIPTION',
          licenseInfo: {
            licenseName: 'CC BY 4.0 (Google FLEURS)',
            rightsVerified: true,
            attribution: 'Google FLEURS fa_ir/test · 2429365418083437624.wav',
            evaluationAllowed: true,
            modificationAllowed: true,
          },
          split: 'TEST',
          createdAtIso: nowIso,
          updatedAtIso: nowIso,
        };
        manifest.samples.push(entry);
        manifest.datasetChangeLog.push({
          changeId: `chg_${Date.now()}_fleurs`,
          timestampIso: nowIso,
          actorId: 'workspace_scanner',
          action: 'DISCOVERED_WORKSPACE_WAV',
          sampleId: entry.sampleId,
          detail: `Registered licensed workspace Persian WAV (${fleursRelPath}, ${decoded.sampleRateHz}Hz, ${durationSec.toFixed(2)}s)`,
        });
        this.writeManifest({
          ...manifest,
          updatedAtIso: nowIso,
        });
      }
    }

    return this.readManifest().samples;
  }

  public inspectModelsOnDisk(): WorkspaceModelInventoryStatus {
    const modelsRoot = path.join(this.workspaceRoot, 'models');
    const foundOnnx: string[] = [];
    const walkOnnx = (dir: string, depth = 0): void => {
      if (depth > 4 || !fs.existsSync(dir)) return;
      for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, item.name);
        if (item.isDirectory()) {
          walkOnnx(full, depth + 1);
        } else if (item.isFile() && item.name.toLowerCase().endsWith('.onnx')) {
          foundOnnx.push(path.relative(this.workspaceRoot, full));
        }
      }
    };
    walkOnnx(modelsRoot);

    const ctcOnnx = foundOnnx.find((p) => /ctc/i.test(p)) ?? null;
    const transducerDir = path.join(modelsRoot, 'persian-zipformer-transducer', '1.0.0');
    const manifestPresent = fs.existsSync(path.join(transducerDir, 'manifest.json'));
    const tokensPath = path.join(transducerDir, 'tokens.txt');
    const tokensPresent = fs.existsSync(tokensPath);
    const tokenCount = tokensPresent
      ? fs.readFileSync(tokensPath, 'utf8').split(/\r?\n/).filter((l) => l.trim().length > 0).length
      : 0;
    const transducerOnnxPresent = foundOnnx.some((p) => /zipformer|transducer|encoder|decoder|joiner/i.test(p));

    return {
      ctcModel: {
        status: ctcOnnx ? 'AVAILABLE_ON_DISK' : 'NOT_AVAILABLE',
        available: Boolean(ctcOnnx),
        modelPath: ctcOnnx,
        tokensPath: null,
        message: ctcOnnx
          ? `Found CTC ONNX model on disk: ${ctcOnnx}`
          : 'NOT_AVAILABLE on disk (no CTC .onnx weights bundled; ready for external .onnx + tokens.txt upload).',
      },
      transducerModel: {
        status: transducerOnnxPresent
          ? 'AVAILABLE_ON_DISK'
          : manifestPresent || tokensPresent
            ? 'MANIFEST_ONLY_NOT_EXECUTABLE'
            : 'NOT_AVAILABLE',
        available: transducerOnnxPresent,
        manifestPresent,
        tokensPresent,
        onnxWeightsPresent: transducerOnnxPresent,
        modelDir: manifestPresent ? 'models/persian-zipformer-transducer/1.0.0' : null,
        tokenCount,
        message: transducerOnnxPresent
          ? 'Zipformer Transducer ONNX weights verified on disk.'
          : manifestPresent || tokensPresent
            ? `MANIFEST_ONLY_NOT_EXECUTABLE (manifest.json + ${tokenCount} BPE tokens present; encoder/decoder/joiner .onnx weights absent).`
            : 'Transducer model not found on disk.',
      },
    };
  }

  public getInventory(): {
    readonly corpusDir: string;
    readonly manifest: WorkspaceCorpusRegistryManifest;
    readonly annotationsBySampleId: Record<string, BenchmarkSampleAnnotationRecord>;
    readonly runs: BenchmarkRunSummary[];
    readonly models: WorkspaceModelInventoryStatus;
    readonly corpusSummary: {
      readonly registeredWavCount: number;
      readonly draftCount: number;
      readonly inReviewCount: number;
      readonly rejectedCount: number;
      readonly approvedGoldCount: number;
      readonly noAnnotationCount: number;
      readonly benchmarkRunsCount: number;
    };
  } {
    this.discoverAndSeedLicensedWorkspaceAudio();
    const manifest = this.readManifest();
    const annotationsBySampleId: Record<string, BenchmarkSampleAnnotationRecord> = {};
    for (const sample of manifest.samples) {
      const annFile = path.join(this.annotationsDir, `${sanitizeSampleId(sample.sampleId)}.json`);
      if (fs.existsSync(annFile)) {
        try {
          annotationsBySampleId[sample.sampleId] = JSON.parse(
            fs.readFileSync(annFile, 'utf8'),
          ) as BenchmarkSampleAnnotationRecord;
        } catch {
          // Ignore malformed annotation file
        }
      }
    }

    const runs: BenchmarkRunSummary[] = [];
    if (fs.existsSync(this.runsDir)) {
      const runFiles = fs
        .readdirSync(this.runsDir)
        .filter((f) => f.endsWith('.json'))
        .sort();
      for (const f of runFiles) {
        try {
          runs.push(JSON.parse(fs.readFileSync(path.join(this.runsDir, f), 'utf8')) as BenchmarkRunSummary);
        } catch {
          // Ignore malformed run file
        }
      }
    }

    const corpusSummary = {
      registeredWavCount: manifest.samples.length,
      draftCount: 0,
      inReviewCount: 0,
      rejectedCount: 0,
      approvedGoldCount: 0,
      noAnnotationCount: 0,
      benchmarkRunsCount: runs.length,
    };
    for (const sample of manifest.samples) {
      const ann = annotationsBySampleId[sample.sampleId];
      if (!ann) {
        corpusSummary.noAnnotationCount += 1;
      } else if (ann.reviewState === 'APPROVED_GOLD') {
        corpusSummary.approvedGoldCount += 1;
      } else if (ann.reviewState === 'IN_REVIEW') {
        corpusSummary.inReviewCount += 1;
      } else if (ann.reviewState === 'REJECTED') {
        corpusSummary.rejectedCount += 1;
      } else {
        corpusSummary.draftCount += 1;
      }
    }

    return {
      corpusDir: this.corpusDir,
      manifest,
      annotationsBySampleId,
      runs,
      models: this.inspectModelsOnDisk(),
      corpusSummary,
    };
  }

  public resolveSampleAudioPath(sampleId: string): string {
    const manifest = this.readManifest();
    const found = manifest.samples.find((s) => s.sampleId === sampleId);
    if (!found) {
      throw new Error(`HAMTA_WORKSPACE_SAMPLE_NOT_FOUND:${sampleId}`);
    }
    const resolved = path.resolve(this.workspaceRoot, found.audioRelativePath);
    const corpusResolved = path.resolve(this.corpusDir, found.audioRelativePath);
    const target = fs.existsSync(resolved) ? resolved : corpusResolved;
    const withinWorkspace =
      target.startsWith(this.workspaceRoot + path.sep) || target.startsWith(this.corpusDir + path.sep);
    if (!withinWorkspace || !fs.existsSync(target)) {
      throw new Error(`HAMTA_WORKSPACE_AUDIO_FILE_MISSING:${found.audioRelativePath}`);
    }
    return target;
  }

  public registerUploadedWav(params: {
    readonly filename: string;
    readonly wavBytes: Uint8Array;
    readonly title?: string;
    readonly category?: PersianAlignmentEvalCategory;
    readonly speechStyle?: BenchmarkSpeechStyle;
    readonly speakerId?: string;
    readonly sessionId?: string;
    readonly transcriptText?: string;
    readonly transcriptSource?: BenchmarkTranscriptSource;
    readonly licenseInfo?: Partial<DatasetLicenseMetadata>;
    readonly split?: DatasetSplitRole;
    readonly actorId?: string;
  }): WorkspaceCorpusRegistryEntry {
    const decoded = decodeAudioBufferToMonoPcm(params.wavBytes);
    const durationSec = Number(
      (decoded.samples.length / Math.max(1, decoded.sampleRateHz)).toFixed(4),
    );
    const audioSha256 = sha256Hex(params.wavBytes);
    const baseName = params.filename.replace(/\.wav$/i, '');
    const sampleId = sanitizeSampleId(`${baseName}_${audioSha256.slice(0, 10)}`);
    const wavOutPath = path.join(this.audioDir, `${sampleId}.wav`);
    fs.writeFileSync(wavOutPath, params.wavBytes);
    // AC-09-005: journal WAV_WRITTEN before Manifest commit (crash → orphan cleanup).
    appendJournal(this.corpusDir, {
      op: 'REGISTER',
      sampleId,
      wavPath: wavOutPath,
      stage: 'WAV_WRITTEN',
    });

    const manifest = this.readManifest();
    const nowIso = new Date().toISOString();
    const audioRelativePath = path.relative(this.workspaceRoot, wavOutPath).startsWith('..')
      ? path.relative(this.corpusDir, wavOutPath)
      : path.relative(this.workspaceRoot, wavOutPath);

    const existingIdx = manifest.samples.findIndex((s) => s.sampleId === sampleId);
    const entry: WorkspaceCorpusRegistryEntry = {
      sampleId,
      title: params.title?.trim() || baseName || sampleId,
      audioRelativePath,
      sourceOrigin: 'USER_UPLOADED',
      category: params.category ?? 'CLEAN_STUDIO',
      speechStyle: params.speechStyle ?? 'CLEAN_READ',
      language: 'fa',
      speakerId: params.speakerId?.trim() || `spk_${sampleId}`,
      sessionId: params.sessionId?.trim() || `sess_${sampleId}`,
      speakerCount: 1,
      sampleRateHz: decoded.sampleRateHz,
      channelsSource: decoded.channelsSource,
      bitDepth: decoded.bitDepth,
      formatLabel: decoded.formatLabel,
      durationSec,
      audioSha256,
      transcriptText: params.transcriptText?.trim() ?? '',
      transcriptSource: params.transcriptSource ?? 'HUMAN_TRANSCRIPTION',
      licenseInfo: {
        licenseName: params.licenseInfo?.licenseName?.trim() || 'USER_LOCAL_CORPUS',
        rightsVerified: Boolean(params.licenseInfo?.rightsVerified ?? true),
        attribution: params.licenseInfo?.attribution,
        evaluationAllowed: params.licenseInfo?.evaluationAllowed ?? true,
        modificationAllowed: params.licenseInfo?.modificationAllowed ?? false,
      },
      split: params.split ?? 'UNASSIGNED',
      createdAtIso: existingIdx >= 0 ? manifest.samples[existingIdx].createdAtIso : nowIso,
      updatedAtIso: nowIso,
    };

    if (existingIdx >= 0) {
      manifest.samples[existingIdx] = entry;
    } else {
      manifest.samples.push(entry);
    }

    manifest.datasetChangeLog.push({
      changeId: `chg_${Date.now()}_${sampleId.slice(0, 8)}`,
      timestampIso: nowIso,
      actorId: params.actorId?.trim() || 'dataset_curator',
      action: 'UPLOAD_WAV_SAMPLE',
      sampleId,
      detail: `Registered ${entry.title} (${entry.sampleRateHz}Hz, ${entry.channelsSource}ch, ${entry.durationSec.toFixed(2)}s)`,
    });
    this.writeManifest({
      ...manifest,
      updatedAtIso: nowIso,
    });
    appendJournal(this.corpusDir, {
      op: 'REGISTER',
      sampleId,
      wavPath: wavOutPath,
      stage: 'MANIFEST_COMMITTED',
    });
    clearCompletedJournal(this.corpusDir);
    return entry;
  }

  public updateSampleMetadataAndSplit(
    sampleId: string,
    updates: {
      readonly title?: string;
      readonly transcriptText?: string;
      readonly transcriptSource?: BenchmarkTranscriptSource;
      readonly category?: PersianAlignmentEvalCategory;
      readonly speechStyle?: BenchmarkSpeechStyle;
      readonly speakerId?: string;
      readonly sessionId?: string;
      readonly split?: DatasetSplitRole;
      readonly actorId?: string;
    },
  ): WorkspaceCorpusRegistryEntry {
    const manifest = this.readManifest();
    const idx = manifest.samples.findIndex((s) => s.sampleId === sampleId);
    if (idx < 0) {
      throw new Error(`HAMTA_WORKSPACE_SAMPLE_NOT_FOUND:${sampleId}`);
    }
    const existing = manifest.samples[idx];
    const nextSplit = updates.split ?? existing.split;
    const nextSpeaker = updates.speakerId?.trim() || existing.speakerId;
    const nextSession = updates.sessionId?.trim() || existing.sessionId;
    if (nextSplit !== 'UNASSIGNED') {
      for (const other of manifest.samples) {
        if (other.sampleId === sampleId || other.split === 'UNASSIGNED') continue;
        if (other.split !== nextSplit) {
          if (other.speakerId === nextSpeaker) {
            throw new Error(`HAMTA_BENCHMARK_SPLIT_LEAKAGE_DETECTED:speaker:${nextSpeaker}`);
          }
          if (other.sessionId === nextSession) {
            throw new Error(`HAMTA_BENCHMARK_SPLIT_LEAKAGE_DETECTED:session:${nextSession}`);
          }
          if (other.audioSha256 === existing.audioSha256) {
            throw new Error(`HAMTA_BENCHMARK_SPLIT_LEAKAGE_DETECTED:audio:${existing.audioSha256.slice(0, 10)}`);
          }
        }
      }
    }
    const nowIso = new Date().toISOString();
    const updated: WorkspaceCorpusRegistryEntry = {
      ...existing,
      ...(updates.title?.trim() ? { title: updates.title.trim() } : {}),
      ...(typeof updates.transcriptText === 'string' ? { transcriptText: updates.transcriptText.trim() } : {}),
      ...(updates.transcriptSource ? { transcriptSource: updates.transcriptSource } : {}),
      ...(updates.category ? { category: updates.category } : {}),
      ...(updates.speechStyle ? { speechStyle: updates.speechStyle } : {}),
      speakerId: nextSpeaker,
      sessionId: nextSession,
      split: nextSplit,
      updatedAtIso: nowIso,
    };
    manifest.samples[idx] = updated;
    manifest.datasetChangeLog.push({
      changeId: `chg_${Date.now()}_upd`,
      timestampIso: nowIso,
      actorId: updates.actorId?.trim() || 'dataset_curator',
      action: 'UPDATE_SAMPLE_METADATA',
      sampleId,
      detail: `Updated ${sampleId} (split=${updated.split}, speaker=${updated.speakerId})`,
    });
    this.writeManifest({ ...manifest, updatedAtIso: nowIso });
    return updated;
  }

  public deleteUploadedSample(sampleId: string, actorId = 'dataset_curator'): boolean {
    const manifest = this.readManifest();
    const idx = manifest.samples.findIndex((s) => s.sampleId === sampleId);
    if (idx < 0) return false;
    const removed = manifest.samples[idx];
    const candidateWs = path.resolve(this.workspaceRoot, removed.audioRelativePath);
    const candidateCorpus = path.resolve(this.corpusDir, removed.audioRelativePath);
    const candidate = fs.existsSync(candidateCorpus) ? candidateCorpus : candidateWs;
    const annFile = path.join(this.annotationsDir, `${sanitizeSampleId(sampleId)}.json`);

    // AC-09-005: tombstone before mutating files/manifest.
    appendJournal(this.corpusDir, {
      op: 'DELETE',
      sampleId,
      wavPath: candidate,
      annotationPath: annFile,
      stage: 'TOMBSTONE',
    });

    // Never delete user workspace fixtures outside our managed corpusDir/audio/
    if (removed.sourceOrigin === 'USER_UPLOADED') {
      if (candidate.startsWith(this.audioDir + path.sep) && fs.existsSync(candidate)) {
        fs.unlinkSync(candidate);
      }
    }
    if (fs.existsSync(annFile)) {
      fs.unlinkSync(annFile);
    }
    appendJournal(this.corpusDir, {
      op: 'DELETE',
      sampleId,
      wavPath: candidate,
      annotationPath: annFile,
      stage: 'FILES_REMOVED',
    });

    manifest.samples.splice(idx, 1);
    const nowIso = new Date().toISOString();
    manifest.datasetChangeLog.push({
      changeId: `chg_${Date.now()}_del`,
      timestampIso: nowIso,
      actorId,
      action: 'REMOVE_SAMPLE',
      sampleId,
      detail: `Removed "${removed.title}" from corpus registry`,
    });
    this.writeManifest({ ...manifest, updatedAtIso: nowIso });
    appendJournal(this.corpusDir, {
      op: 'DELETE',
      sampleId,
      stage: 'MANIFEST_COMMITTED',
    });
    clearCompletedJournal(this.corpusDir);
    return true;
  }

  public saveAnnotationRecord(record: BenchmarkSampleAnnotationRecord): BenchmarkSampleAnnotationRecord {
    const manifest = this.readManifest();
    if (!manifest.samples.some((s) => s.sampleId === record.sampleId)) {
      throw new Error(`HAMTA_WORKSPACE_SAMPLE_NOT_FOUND:${record.sampleId}`);
    }
    if (
      record.reviewState === 'APPROVED_GOLD' &&
      (record.source === 'SYNTHETIC_FIXTURE' || record.source === 'HAMTA_MODEL_OUTPUT')
    ) {
      throw new Error(`HAMTA_BENCHMARK_GOLD_APPROVAL_BLOCKED_NON_HUMAN_SOURCE:${record.source}`);
    }
    if (
      record.reviewState === 'APPROVED_GOLD' &&
      record.reviewerId &&
      record.reviewerId === record.primaryAnnotatorId
    ) {
      throw new Error('HAMTA_BENCHMARK_SELF_APPROVAL_FORBIDDEN');
    }

    const annFile = path.join(this.annotationsDir, `${sanitizeSampleId(record.sampleId)}.json`);
    const tmpFile = `${annFile}.tmp-${process.pid}`;
    fs.writeFileSync(tmpFile, JSON.stringify(record, null, 2) + '\n', 'utf8');
    fs.renameSync(tmpFile, annFile);
    return record;
  }

  public saveRunSummary(run: BenchmarkRunSummary): BenchmarkRunSummary {
    const safeId = sanitizeSampleId(run.runId);
    const runFile = path.join(this.runsDir, `${safeId}.json`);
    const tmpFile = `${runFile}.tmp-${process.pid}`;
    fs.writeFileSync(tmpFile, JSON.stringify(run, null, 2) + '\n', 'utf8');
    fs.renameSync(tmpFile, runFile);
    return run;
  }

  public deleteRunSummary(runId: string): boolean {
    const safeId = sanitizeSampleId(runId);
    const runFile = path.join(this.runsDir, `${safeId}.json`);
    if (!fs.existsSync(runFile)) return false;
    fs.unlinkSync(runFile);
    return true;
  }

  public loadIntoSuite(): HamtaBenchmarkSuite {
    const inv = this.getInventory();
    const suite = new HamtaBenchmarkSuite();
    for (const s of inv.manifest.samples) {
      try {
        const audioPath = this.resolveSampleAudioPath(s.sampleId);
        const wavBytes = new Uint8Array(fs.readFileSync(audioPath));
        suite.registerAudioSampleFromWav({
          sampleId: s.sampleId,
          title: s.title,
          category: s.category,
          speechStyle: s.speechStyle,
          language: s.language,
          wavBytes,
          transcriptText: s.transcriptText,
          transcriptSource: s.transcriptSource,
          speakerId: s.speakerId,
          sessionId: s.sessionId,
          speakerCount: s.speakerCount,
          split: s.split,
          licenseInfo: s.licenseInfo,
          actorId: 'workspace_registry_loader',
        });
      } catch {
        // Skip unreadable sample safely
      }
      const ann = inv.annotationsBySampleId[s.sampleId];
      if (ann && suite.getSample(s.sampleId)) {
        suite.restoreAnnotationRecord(ann);
      }
    }
    return suite;
  }

  /**
   * Reads registry + annotations directly from disk (supporting Cursor-edited APPROVED_GOLD files),
   * enforces strict APPROVED_GOLD-only inclusion, runs benchmark strategies, and persists run outputs
   * without overwriting prior runs or fabricating word timing when CTC weights are absent.
   */
  public async executeBenchmarkOnDiskCorpus(options?: {
    readonly splitFilter?: DatasetSplitRole | 'ALL';
    readonly strategies?: readonly BenchmarkStrategyId[];
    readonly snapshotName?: string;
    readonly snapshotVersion?: string;
    readonly ctcEvidenceBySampleId?: Readonly<Record<string, CtcLogProbEvidence>>;
  }): Promise<{
    readonly executed: boolean;
    readonly status: 'NOT_MEASURED_NO_GOLD_CORPUS_ON_DISK' | 'GOLD_CORPUS_PRESENT';
    readonly corpusSummary: ReturnType<HamtaWorkspaceRegistry['getInventory']>['corpusSummary'];
    readonly models: WorkspaceModelInventoryStatus;
    readonly snapshot: BenchmarkDatasetSnapshot;
    readonly run: BenchmarkRunSummary | null;
    readonly reports: {
      readonly json: string;
      readonly csv: string;
      readonly markdown: string;
    } | null;
    readonly message: string;
  }> {
    const inv = this.getInventory();
    const suite = this.loadIntoSuite();

    if (options?.ctcEvidenceBySampleId) {
      for (const [sampleId, ev] of Object.entries(options.ctcEvidenceBySampleId)) {
        if (suite.getSample(sampleId)) {
          suite.attachCtcEvidenceToSample(sampleId, ev, 'Attached CTC log-probs for benchmark execution');
        }
      }
    }

    const snapshot = suite.createDatasetSnapshot({
      name: options?.snapshotName?.trim() || inv.manifest.datasetName || 'HAMTA Persian Gold Corpus',
      version: options?.snapshotVersion?.trim() || inv.manifest.datasetVersion || '1.0.0',
    });

    if (snapshot.approvedGoldCount <= 0) {
      return {
        executed: false,
        status: 'NOT_MEASURED_NO_GOLD_CORPUS_ON_DISK',
        corpusSummary: inv.corpusSummary,
        models: inv.models,
        snapshot,
        run: null,
        reports: null,
        message:
          'No APPROVED_GOLD human annotations found on disk; real Persian alignment accuracy remains NOT_MEASURED.',
      };
    }

    const strategies: readonly BenchmarkStrategyId[] =
      options?.strategies && options.strategies.length > 0
        ? options.strategies
        : ['VAD_SEGMENT_ANCHORED', 'CTC_VITERBI', 'TRANSDUCER_LATTICE'];

    const run = await suite.runBenchmark({
      snapshot,
      splitFilter: options?.splitFilter ?? 'ALL',
      onlyApprovedGold: true,
      strategies,
    });
    this.saveRunSummary(run);

    const updatedSummary = this.getInventory().corpusSummary;
    return {
      executed: true,
      status: 'GOLD_CORPUS_PRESENT',
      corpusSummary: updatedSummary,
      models: inv.models,
      snapshot,
      run,
      reports: {
        json: suite.exportReportJson(run),
        csv: suite.exportReportCsv(run),
        markdown: suite.exportReportMarkdown(run),
      },
      message: `Executed HAMTA benchmark on ${snapshot.approvedGoldCount} APPROVED_GOLD sample(s) across ${strategies.join(', ')}.`,
    };
  }
}

export interface HamtaHttpRouterOptions {
  readonly onAudit?: (event: {
    readonly action: string;
    readonly method: string;
    readonly path: string;
    readonly ownerId?: string;
    readonly sampleId?: string;
    readonly runId?: string;
    readonly statusCode: number;
  }) => void;
}

function isSafeHamtaResourceId(raw: string): boolean {
  if (!raw || raw.length > 128) return false;
  if (raw.includes('..') || raw.includes('/') || raw.includes('\\') || raw.includes('\0')) return false;
  return /^[a-zA-Z0-9._-]+$/.test(raw);
}

export function createHamtaBenchmarkHttpRouter(
  registry: HamtaWorkspaceRegistry,
  options: HamtaHttpRouterOptions = {},
): express.Router {
  const router = express.Router();
  /** sampleId / runId → owning principal ownerId from TrustedAuthContext */
  const resourceOwners = new Map<string, string>();

  const audit = (
    req: express.Request,
    res: express.Response,
    action: string,
    extra?: { sampleId?: string; runId?: string },
  ) => {
    options.onAudit?.({
      action,
      method: req.method,
      path: req.originalUrl || req.path,
      ownerId: res.locals.avapardazAuth?.ownerId,
      sampleId: extra?.sampleId,
      runId: extra?.runId,
      statusCode: res.statusCode,
    });
  };

  const requireOwner = (res: express.Response): string | null => {
    const ownerId = res.locals.avapardazAuth?.ownerId;
    return typeof ownerId === 'string' && ownerId.trim().length > 0 ? ownerId : null;
  };

  const denyIfForeign = (
    res: express.Response,
    resourceKey: string,
  ): boolean => {
    const ownerId = requireOwner(res);
    if (!ownerId) {
      res.status(401).json({ error: 'AUTH_REQUIRED', message: 'Trusted auth context required.' });
      return true;
    }
    const existing = resourceOwners.get(resourceKey);
    if (existing && existing !== ownerId) {
      res.status(403).json({ error: 'HAMTA_CROSS_TENANT_DENIED', message: 'Cross-tenant access denied.' });
      return true;
    }
    return false;
  };

  router.use((req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  router.get('/inventory', (req, res) => {
    try {
      const ownerId = requireOwner(res);
      if (!ownerId) {
        res.status(401).json({ error: 'AUTH_REQUIRED', message: 'Trusted auth context required.' });
        return;
      }
      const inv = registry.getInventory();
      res.setHeader('Cache-Control', 'no-store');
      res.json(inv);
    } catch (err) {
      res.status(500).json({
        error: 'HAMTA_INVENTORY_ERROR',
        message: err instanceof Error ? err.message : String(err),
      });
    }
  });

  router.get('/audio/:sampleId', (req, res) => {
    try {
      const sampleId = String(req.params.sampleId || '').trim();
      if (!isSafeHamtaResourceId(sampleId)) {
        res.status(400).json({ error: 'HAMTA_INVALID_SAMPLE_ID', message: 'Invalid sample id.' });
        return;
      }
      if (denyIfForeign(res, `sample:${sampleId}`)) return;
      const filePath = registry.resolveSampleAudioPath(sampleId);
      res.setHeader('Content-Type', 'audio/wav');
      res.setHeader('Cache-Control', 'no-store');
      res.sendFile(filePath);
    } catch (err) {
      res.status(404).json({
        error: 'HAMTA_AUDIO_NOT_FOUND',
        message: err instanceof Error ? err.message : String(err),
      });
    }
  });

  router.post('/samples/upload', (req, res) => {
    try {
      const ownerId = requireOwner(res);
      if (!ownerId) {
        res.status(401).json({ error: 'AUTH_REQUIRED', message: 'Trusted auth context required.' });
        return;
      }
      const body = (req.body ?? {}) as Record<string, unknown>;
      const wavBase64 = typeof body.wavBase64 === 'string' ? body.wavBase64.trim() : '';
      const filename = typeof body.filename === 'string' ? body.filename.trim() : 'sample.wav';
      if (!wavBase64) {
        res.status(400).json({ error: 'MISSING_WAV_BASE64', message: 'wavBase64 is required.' });
        return;
      }
      // Oversized base64 body guard (~15 MiB decoded ceiling already limited by express.json 16mb;
      // reject obviously huge payloads early).
      if (wavBase64.length > 20 * 1024 * 1024) {
        res.status(413).json({ error: 'HAMTA_UPLOAD_TOO_LARGE', message: 'Upload exceeds size quota.' });
        return;
      }
      const wavBytes = new Uint8Array(Buffer.from(wavBase64, 'base64'));
      const entry = registry.registerUploadedWav({
        filename,
        wavBytes,
        title: typeof body.title === 'string' ? body.title : undefined,
        category: typeof body.category === 'string'
          ? (body.category as PersianAlignmentEvalCategory)
          : undefined,
        speechStyle: typeof body.speechStyle === 'string'
          ? (body.speechStyle as BenchmarkSpeechStyle)
          : undefined,
        speakerId: typeof body.speakerId === 'string' ? body.speakerId : undefined,
        sessionId: typeof body.sessionId === 'string' ? body.sessionId : undefined,
        transcriptText: typeof body.transcriptText === 'string' ? body.transcriptText : undefined,
        transcriptSource: typeof body.transcriptSource === 'string'
          ? (body.transcriptSource as BenchmarkTranscriptSource)
          : undefined,
        licenseInfo:
          typeof body.licenseInfo === 'object' && body.licenseInfo !== null
            ? (body.licenseInfo as Partial<DatasetLicenseMetadata>)
            : undefined,
        split: typeof body.split === 'string' ? (body.split as DatasetSplitRole) : undefined,
        actorId: ownerId,
      });
      resourceOwners.set(`sample:${entry.sampleId}`, ownerId);
      res.status(201).json({ sample: entry });
      audit(req, res, 'HAMTA_SAMPLE_UPLOAD', { sampleId: entry.sampleId });
    } catch (err) {
      res.status(400).json({
        error: 'HAMTA_UPLOAD_FAILED',
        message: err instanceof Error ? err.message : String(err),
      });
    }
  });

  router.patch('/samples/:sampleId', (req, res) => {
    try {
      const sampleId = String(req.params.sampleId || '').trim();
      if (!isSafeHamtaResourceId(sampleId)) {
        res.status(400).json({ error: 'HAMTA_INVALID_SAMPLE_ID', message: 'Invalid sample id.' });
        return;
      }
      if (denyIfForeign(res, `sample:${sampleId}`)) return;
      const ownerId = requireOwner(res)!;
      const body = (req.body ?? {}) as Record<string, unknown>;
      const updated = registry.updateSampleMetadataAndSplit(sampleId, {
        title: typeof body.title === 'string' ? body.title : undefined,
        transcriptText: typeof body.transcriptText === 'string' ? body.transcriptText : undefined,
        transcriptSource: typeof body.transcriptSource === 'string'
          ? (body.transcriptSource as BenchmarkTranscriptSource)
          : undefined,
        category: typeof body.category === 'string'
          ? (body.category as PersianAlignmentEvalCategory)
          : undefined,
        speechStyle: typeof body.speechStyle === 'string'
          ? (body.speechStyle as BenchmarkSpeechStyle)
          : undefined,
        speakerId: typeof body.speakerId === 'string' ? body.speakerId : undefined,
        sessionId: typeof body.sessionId === 'string' ? body.sessionId : undefined,
        split: typeof body.split === 'string' ? (body.split as DatasetSplitRole) : undefined,
        actorId: ownerId,
      });
      resourceOwners.set(`sample:${sampleId}`, ownerId);
      res.json({ sample: updated });
      audit(req, res, 'HAMTA_SAMPLE_PATCH', { sampleId });
    } catch (err) {
      res.status(400).json({
        error: 'HAMTA_UPDATE_SAMPLE_FAILED',
        message: err instanceof Error ? err.message : String(err),
      });
    }
  });

  router.delete('/samples/:sampleId', (req, res) => {
    const sampleId = String(req.params.sampleId || '').trim();
    if (!isSafeHamtaResourceId(sampleId)) {
      res.status(400).json({ error: 'HAMTA_INVALID_SAMPLE_ID', message: 'Invalid sample id.' });
      return;
    }
    if (denyIfForeign(res, `sample:${sampleId}`)) return;
    const removed = registry.deleteUploadedSample(sampleId);
    if (!removed) {
      res.status(404).json({ error: 'HAMTA_SAMPLE_NOT_FOUND', message: 'Sample not found.' });
      return;
    }
    resourceOwners.delete(`sample:${sampleId}`);
    res.json({ deleted: true, sampleId });
    audit(req, res, 'HAMTA_SAMPLE_DELETE', { sampleId });
  });

  router.put('/annotations/:sampleId', (req, res) => {
    try {
      const sampleId = String(req.params.sampleId || '').trim();
      if (!isSafeHamtaResourceId(sampleId)) {
        res.status(400).json({ error: 'HAMTA_INVALID_SAMPLE_ID', message: 'Invalid sample id.' });
        return;
      }
      if (denyIfForeign(res, `sample:${sampleId}`)) return;
      const body = req.body as BenchmarkSampleAnnotationRecord | undefined;
      if (!body || body.sampleId !== sampleId) {
        res.status(400).json({ error: 'INVALID_ANNOTATION_PAYLOAD', message: 'sampleId mismatch.' });
        return;
      }
      const saved = registry.saveAnnotationRecord(body);
      res.json({ annotation: saved });
      audit(req, res, 'HAMTA_ANNOTATION_PUT', { sampleId });
    } catch (err) {
      res.status(400).json({
        error: 'HAMTA_ANNOTATION_SAVE_FAILED',
        message: err instanceof Error ? err.message : String(err),
      });
    }
  });

  router.post('/runs', (req, res) => {
    try {
      const ownerId = requireOwner(res);
      if (!ownerId) {
        res.status(401).json({ error: 'AUTH_REQUIRED', message: 'Trusted auth context required.' });
        return;
      }
      const body = req.body as BenchmarkRunSummary | undefined;
      if (!body || typeof body.runId !== 'string' || !body.runId.trim()) {
        res.status(400).json({ error: 'INVALID_RUN_PAYLOAD', message: 'runId is required.' });
        return;
      }
      if (!isSafeHamtaResourceId(body.runId.trim())) {
        res.status(400).json({ error: 'HAMTA_INVALID_RUN_ID', message: 'Invalid run id.' });
        return;
      }
      const saved = registry.saveRunSummary(body);
      resourceOwners.set(`run:${saved.runId}`, ownerId);
      res.status(201).json({ run: saved });
      audit(req, res, 'HAMTA_RUN_SAVE', { runId: saved.runId });
    } catch (err) {
      res.status(400).json({
        error: 'HAMTA_RUN_SAVE_FAILED',
        message: err instanceof Error ? err.message : String(err),
      });
    }
  });

  router.delete('/runs/:runId', (req, res) => {
    const runId = String(req.params.runId || '').trim();
    if (!isSafeHamtaResourceId(runId)) {
      res.status(400).json({ error: 'HAMTA_INVALID_RUN_ID', message: 'Invalid run id.' });
      return;
    }
    if (denyIfForeign(res, `run:${runId}`)) return;
    const deleted = registry.deleteRunSummary(runId);
    if (!deleted) {
      res.status(404).json({ error: 'HAMTA_RUN_NOT_FOUND', message: 'Benchmark run not found.' });
      return;
    }
    resourceOwners.delete(`run:${runId}`);
    res.json({ deleted: true, runId });
    audit(req, res, 'HAMTA_RUN_DELETE', { runId });
  });

  router.post('/execute', async (req, res) => {
    try {
      const ownerId = requireOwner(res);
      if (!ownerId) {
        res.status(401).json({ error: 'AUTH_REQUIRED', message: 'Trusted auth context required.' });
        return;
      }
      const body = (req.body ?? {}) as Record<string, unknown>;
      const splitFilter =
        typeof body.splitFilter === 'string'
          ? (body.splitFilter as DatasetSplitRole | 'ALL')
          : 'ALL';
      const strategies = Array.isArray(body.strategies)
        ? body.strategies.filter((s): s is BenchmarkStrategyId => typeof s === 'string')
        : undefined;
      const snapshotName = typeof body.snapshotName === 'string' ? body.snapshotName : undefined;
      const snapshotVersion =
        typeof body.snapshotVersion === 'string' ? body.snapshotVersion : undefined;

      const outcome = await registry.executeBenchmarkOnDiskCorpus({
        splitFilter,
        strategies,
        snapshotName,
        snapshotVersion,
      });
      res.status(200).json(outcome);
      audit(req, res, 'HAMTA_EXECUTE');
    } catch (err) {
      res.status(400).json({
        error: 'HAMTA_BENCHMARK_EXECUTE_FAILED',
        message: err instanceof Error ? err.message : String(err),
      });
    }
  });

  return router;
}
