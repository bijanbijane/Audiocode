#!/usr/bin/env tsx
/**
 * HAMTA Persian Alignment Evaluation CLI
 *
 * Inspects a gold annotation directory (6-tier Praat TextGrid pairs + manifest JSON)
 * and computes Track A / Track B FA-Bench metrics, or reports NOT_MEASURED honestly
 * when PERSIAN_WORD_ALIGNMENT_GOLD === 0.
 *
 * Usage:
 *   npx tsx scripts/eval-hamta-alignment.ts [--gold-dir <dir>] [--summary-json <path>]
 */

import fs from 'node:fs';
import path from 'node:path';
import {
  evaluateCorpusFaBench,
  parsePraatTextGrid,
  type CorpusClipEvaluationInput,
} from '../src/hamta/HamtaEvaluationHarness.ts';

function readArg(flag: string): string | null {
  const idx = process.argv.indexOf(flag);
  if (idx >= 0 && idx + 1 < process.argv.length) {
    return process.argv[idx + 1];
  }
  return null;
}

function main(): void {
  const datasetSummaryPath =
    readArg('--summary-json') ?? path.resolve('datasets/phase02/dataset_summary_v2.json');
  const goldDir = readArg('--gold-dir');

  let goldCountInManifest = 0;
  if (fs.existsSync(datasetSummaryPath)) {
    const raw = JSON.parse(fs.readFileSync(datasetSummaryPath, 'utf8')) as {
      counts?: { by_stratum?: { PERSIAN_WORD_ALIGNMENT_GOLD?: number } };
    };
    goldCountInManifest = raw.counts?.by_stratum?.PERSIAN_WORD_ALIGNMENT_GOLD ?? 0;
  }

  const clips: CorpusClipEvaluationInput[] = [];

  if (goldDir && fs.existsSync(goldDir)) {
    const files = fs.readdirSync(goldDir).filter((f) => f.endsWith('.ref.TextGrid'));
    for (const refFile of files) {
      const clipId = refFile.replace(/\.ref\.TextGrid$/, '');
      const hypFile = path.join(goldDir, `${clipId}.hyp.TextGrid`);
      const metaFile = path.join(goldDir, `${clipId}.meta.json`);
      if (!fs.existsSync(hypFile) || !fs.existsSync(metaFile)) continue;

      const meta = JSON.parse(fs.readFileSync(metaFile, 'utf8')) as {
        annotatorId?: string;
        durationSec?: number;
      };
      const refGrid = parsePraatTextGrid(
        fs.readFileSync(path.join(goldDir, refFile), 'utf8'),
        meta.durationSec,
      );
      const hypGrid = parsePraatTextGrid(
        fs.readFileSync(hypFile, 'utf8'),
        meta.durationSec,
      );

      if (refGrid.schemaErrors.length > 0 || refGrid.isUnverifiedMachineDraft) {
        continue;
      }

      clips.push({
        clipId,
        refWords: refGrid.wordIntervals,
        hypWords: hypGrid.wordIntervals,
        audioDurationSec: meta.durationSec ?? refGrid.xmax,
        annotatorId: meta.annotatorId,
        isUnverifiedMachineDraft: refGrid.isUnverifiedMachineDraft,
      });
    }
  }

  const report = evaluateCorpusFaBench({
    clips,
    track: 'TRACK_A_REFERENCE',
    provenance: 'HUMAN_VERIFIED_GOLD',
  });

  process.stdout.write(
    JSON.stringify(
      {
        datasetSummaryPath,
        manifestPersianWordAlignmentGoldCount: goldCountInManifest,
        ...report,
      },
      null,
      2,
    ) + '\n',
  );
}

main();
