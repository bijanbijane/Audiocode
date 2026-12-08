/**
 * CLI Runner for HAMTA Alignment Evaluation Harness
 *
 * Usage:
 *   npx tsx scripts/eval-hamta-alignment.ts
 *   npx tsx scripts/eval-hamta-alignment.ts --ctc-json path/to/evidence.ctc.json --textgrid path/to/gold.TextGrid
 */

import fs from 'node:fs';
import path from 'node:path';
import {
  buildControlledPersianCtcFixture,
  buildControlledPersianPodcastAudio,
} from '../src/shahab/ShahabSpeechPrepArtifacts.ts';
import {
  compareHamtaStrategies,
  evaluateHamtaComprehensive,
  extractWordsFromTextGrid,
  HamtaAlignmentEngine,
  inspectGoldCorpusStatus,
  parseExternalCtcEvidenceJson,
  parsePraatTextGrid,
  validateGoldWordAnnotations,
} from '../src/hamta/index.ts';

function readArg(flag: string): string | null {
  const idx = process.argv.indexOf(flag);
  if (idx >= 0 && idx + 1 < process.argv.length) {
    return process.argv[idx + 1];
  }
  return null;
}

const textGridArg = readArg('--textgrid');
const ctcJsonArg = readArg('--ctc-json');

const engine = new HamtaAlignmentEngine();

if (textGridArg && ctcJsonArg) {
  const absTg = path.resolve(textGridArg);
  const absJson = path.resolve(ctcJsonArg);
  const tgDoc = parsePraatTextGrid(fs.readFileSync(absTg, 'utf-8'));
  const goldWords = extractWordsFromTextGrid(tgDoc);
  const validation = validateGoldWordAnnotations(goldWords, tgDoc.xmax > 0 ? tgDoc.xmax : undefined);
  if (!validation.valid) {
    console.error(JSON.stringify({ status: 'GOLD_VALIDATION_FAILED', errors: validation.errors }, null, 2));
    process.exit(1);
  }
  const ctcEvidence = parseExternalCtcEvidenceJson(fs.readFileSync(absJson, 'utf-8'));
  const totalSamples = Math.max(
    16_000,
    Math.round(ctcEvidence.logProbsPerFrame.length * ctcEvidence.frameStrideSec * 16_000),
  );
  const transcriptText = goldWords.map((w) => w.word).join(' ');
  const res = engine.submitAlignment({
    audioId: path.basename(absTg),
    audioSamples: new Float32Array(totalSamples),
    sampleRateHz: 16_000,
    transcriptText,
    transcriptRevisionId: 'cli_gold_eval',
    transcriptLayer: 'INDEPENDENT_SCRIPT',
    ctcEvidence,
  });
  const report = evaluateHamtaComprehensive({
    result: res,
    referenceWords: goldWords,
    datasetLabel: path.basename(absTg),
    evaluationSource: 'EXTERNAL_GOLD_TEXTGRID',
  });
  console.log(JSON.stringify({ goldStatus: inspectGoldCorpusStatus(1), report }, null, 2));
} else {
  const ctcFix = buildControlledPersianCtcFixture();
  const podcastAudio = buildControlledPersianPodcastAudio(16_000);
  const comparison = compareHamtaStrategies({
    engine,
    datasetLabel: 'controlled-persian-ctc-synthetic-fixture',
    evaluationSource: 'SYNTHETIC_CONTROLLED_CTC_FIXTURE',
    referenceWords: ctcFix.referenceWords,
    strategies: [
      {
        strategyId: 'ctc-viterbi-logprobs',
        request: {
          audioId: 'eval-ctc-fix',
          audioSamples: ctcFix.pcm,
          sampleRateHz: ctcFix.sampleRateHz,
          transcriptText: ctcFix.transcript,
          transcriptRevisionId: 'eval_ctc_1',
          transcriptLayer: 'VERBATIM',
          ctcEvidence: {
            logProbsPerFrame: ctcFix.logProbsPerFrame,
            frameStrideSec: ctcFix.frameStrideSec,
            blankId: ctcFix.blankId,
            charToVocabId: ctcFix.charToVocabId,
            modelId: 'controlled-ctc-viterbi-eval',
            modelRevision: '1.0.0-synthetic',
          },
        },
      },
      {
        strategyId: 'honest-vad-segment-fallback',
        request: {
          audioId: 'eval-vad-fix',
          audioSamples: podcastAudio.pcm,
          sampleRateHz: podcastAudio.sampleRateHz,
          transcriptText: ctcFix.transcript,
          transcriptRevisionId: 'eval_vad_1',
          transcriptLayer: 'VERBATIM',
        },
      },
    ],
  });

  console.log(
    JSON.stringify(
      {
        capabilities: engine.inspectAlignmentCapabilities(),
        humanGoldStatus: inspectGoldCorpusStatus(0),
        comparison,
      },
      null,
      2,
    ),
  );
}
