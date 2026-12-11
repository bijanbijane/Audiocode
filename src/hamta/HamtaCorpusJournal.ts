/**
 * AC-09-005: Journal/staging/tombstone for HAMTA WAV↔Manifest atomicity + orphan scan.
 */

import fs from 'node:fs';
import path from 'node:path';

export type HamtaJournalOp =
  | {
      readonly op: 'REGISTER';
      readonly sampleId: string;
      readonly wavPath: string;
      readonly stage: 'WAV_WRITTEN' | 'MANIFEST_COMMITTED' | 'ABORTED';
    }
  | {
      readonly op: 'DELETE';
      readonly sampleId: string;
      readonly wavPath?: string;
      readonly annotationPath?: string;
      readonly stage: 'TOMBSTONE' | 'FILES_REMOVED' | 'MANIFEST_COMMITTED' | 'ABORTED';
    };

export interface HamtaJournalState {
  readonly entries: HamtaJournalOp[];
}

export function journalPathFor(corpusDir: string): string {
  return path.join(corpusDir, '.hamta-journal.json');
}

export function readJournal(corpusDir: string): HamtaJournalState {
  const p = journalPathFor(corpusDir);
  if (!fs.existsSync(p)) return { entries: [] };
  return JSON.parse(fs.readFileSync(p, 'utf8')) as HamtaJournalState;
}

export function writeJournal(corpusDir: string, state: HamtaJournalState): void {
  const p = journalPathFor(corpusDir);
  const tmp = `${p}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2) + '\n', 'utf8');
  fs.renameSync(tmp, p);
}

export function appendJournal(corpusDir: string, entry: HamtaJournalOp): void {
  const state = readJournal(corpusDir);
  writeJournal(corpusDir, { entries: [...state.entries, entry] });
}

export function clearCompletedJournal(corpusDir: string): void {
  writeJournal(corpusDir, { entries: [] });
}

export interface OrphanScanResult {
  readonly orphanWavPaths: string[];
  readonly danglingManifestSampleIds: string[];
}

export function scanHamtaOrphans(params: {
  readonly audioDir: string;
  readonly manifestSampleIds: readonly string[];
  readonly manifestAudioPaths: readonly string[];
}): OrphanScanResult {
  const orphanWavPaths: string[] = [];
  if (fs.existsSync(params.audioDir)) {
    for (const name of fs.readdirSync(params.audioDir)) {
      if (!name.endsWith('.wav')) continue;
      const full = path.join(params.audioDir, name);
      const sampleId = name.replace(/\.wav$/i, '');
      const listed =
        params.manifestSampleIds.includes(sampleId) ||
        params.manifestAudioPaths.some((p) => p.endsWith(name) || p.includes(sampleId));
      if (!listed) orphanWavPaths.push(full);
    }
  }
  const danglingManifestSampleIds: string[] = [];
  for (let i = 0; i < params.manifestSampleIds.length; i++) {
    const id = params.manifestSampleIds[i];
    const audioRel = params.manifestAudioPaths[i];
    const candidates = [
      path.join(params.audioDir, `${id}.wav`),
      audioRel,
    ];
    if (!candidates.some((c) => c && fs.existsSync(c))) {
      danglingManifestSampleIds.push(id);
    }
  }
  return { orphanWavPaths, danglingManifestSampleIds };
}

/**
 * Crash recovery: incomplete REGISTER (WAV without manifest) → delete orphan WAV.
 * Incomplete DELETE (files gone / tombstone without manifest) → ensure manifest lacks sample.
 */
export function recoverHamtaJournal(params: {
  readonly corpusDir: string;
  readonly audioDir: string;
  readonly removeManifestSample: (sampleId: string) => void;
  readonly manifestHasSample: (sampleId: string) => boolean;
}): { readonly recovered: number } {
  const state = readJournal(params.corpusDir);
  let recovered = 0;
  for (const entry of state.entries) {
    if (entry.op === 'REGISTER' && entry.stage === 'WAV_WRITTEN') {
      if (!params.manifestHasSample(entry.sampleId) && fs.existsSync(entry.wavPath)) {
        fs.unlinkSync(entry.wavPath);
        recovered += 1;
      }
    }
    if (entry.op === 'DELETE' && (entry.stage === 'TOMBSTONE' || entry.stage === 'FILES_REMOVED')) {
      if (params.manifestHasSample(entry.sampleId)) {
        params.removeManifestSample(entry.sampleId);
        recovered += 1;
      }
      if (entry.wavPath && fs.existsSync(entry.wavPath)) {
        fs.unlinkSync(entry.wavPath);
      }
      if (entry.annotationPath && fs.existsSync(entry.annotationPath)) {
        fs.unlinkSync(entry.annotationPath);
      }
    }
  }
  clearCompletedJournal(params.corpusDir);
  return { recovered };
}
