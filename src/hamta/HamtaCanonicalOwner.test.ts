import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  HAMTA_CANONICAL_ALIGNMENT_OWNER,
  resolveCanonicalAlignmentOwnerModule,
} from './HamtaCanonicalOwner.ts';
import { HamtaAlignmentEngine } from './HamtaAlignmentEngine.ts';
import { ShahabAlignmentEngine } from '../shahab/ShahabAlignmentEngine.ts';

test('AC-02-010: ShahabAlignmentEngine is facade; HamtaAlignmentEngine is canonical', () => {
  assert.equal(HAMTA_CANONICAL_ALIGNMENT_OWNER.canonicalModule.includes('HamtaAlignmentEngine'), true);
  assert.equal(resolveCanonicalAlignmentOwnerModule('src/hamta/HamtaAlignmentEngine.ts'), 'HAMTA');
  assert.equal(
    resolveCanonicalAlignmentOwnerModule('src/shahab/ShahabAlignmentEngine.ts'),
    'SHAHAB_FACADE',
  );
  assert.ok(Object.prototype.isPrototypeOf.call(HamtaAlignmentEngine, ShahabAlignmentEngine) || ShahabAlignmentEngine.prototype instanceof HamtaAlignmentEngine);
  const facade = new ShahabAlignmentEngine(process.cwd());
  assert.ok(facade instanceof HamtaAlignmentEngine);
});
