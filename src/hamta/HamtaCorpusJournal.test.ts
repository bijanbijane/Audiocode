import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  appendJournal,
  clearCompletedJournal,
  recoverHamtaJournal,
  scanHamtaOrphans,
  writeJournal,
} from './HamtaCorpusJournal';

function tmpCorpus(): { root: string; audio: string } {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hamta-aud09-'));
  const audio = path.join(root, 'audio');
  fs.mkdirSync(audio, { recursive: true });
  return { root, audio };
}

test('AC-09-005: fail after WAV write before Manifest → recovery removes orphan WAV', () => {
  const { root, audio } = tmpCorpus();
  const wavPath = path.join(audio, 'sample_a.wav');
  fs.writeFileSync(wavPath, Buffer.from('RIFF'));
  appendJournal(root, {
    op: 'REGISTER',
    sampleId: 'sample_a',
    wavPath,
    stage: 'WAV_WRITTEN',
  });
  // Crash: no manifest commit
  const recovered = recoverHamtaJournal({
    corpusDir: root,
    audioDir: audio,
    manifestHasSample: () => false,
    removeManifestSample: () => {},
  });
  assert.equal(recovered.recovered, 1);
  assert.equal(fs.existsSync(wavPath), false);
});

test('AC-09-005: fail after file delete before Manifest → recovery drops dangling manifest', () => {
  const { root, audio } = tmpCorpus();
  const wavPath = path.join(audio, 'sample_b.wav');
  // File already deleted; journal says FILES_REMOVED
  appendJournal(root, {
    op: 'DELETE',
    sampleId: 'sample_b',
    wavPath,
    stage: 'FILES_REMOVED',
  });
  const remaining = new Set(['sample_b']);
  recoverHamtaJournal({
    corpusDir: root,
    audioDir: audio,
    manifestHasSample: (id) => remaining.has(id),
    removeManifestSample: (id) => {
      remaining.delete(id);
    },
  });
  assert.equal(remaining.has('sample_b'), false);
});

test('AC-09-005: annotation delete fault + orphan scan', () => {
  const { root, audio } = tmpCorpus();
  const wavPath = path.join(audio, 'orphan.wav');
  fs.writeFileSync(wavPath, Buffer.from('RIFF'));
  const ann = path.join(root, 'annotations');
  fs.mkdirSync(ann, { recursive: true });
  const annPath = path.join(ann, 'sample_c.json');
  fs.writeFileSync(annPath, '{}');
  writeJournal(root, {
    entries: [
      {
        op: 'DELETE',
        sampleId: 'sample_c',
        wavPath,
        annotationPath: annPath,
        stage: 'TOMBSTONE',
      },
    ],
  });
  // Simulate crash mid annotation delete: leave annotation, then recover
  recoverHamtaJournal({
    corpusDir: root,
    audioDir: audio,
    manifestHasSample: () => true,
    removeManifestSample: () => {},
  });
  assert.equal(fs.existsSync(annPath), false);

  fs.writeFileSync(path.join(audio, 'ghost.wav'), Buffer.from('RIFF'));
  const scan = scanHamtaOrphans({
    audioDir: audio,
    manifestSampleIds: [],
    manifestAudioPaths: [],
  });
  assert.ok(scan.orphanWavPaths.some((p) => p.endsWith('ghost.wav')));
  clearCompletedJournal(root);
});
