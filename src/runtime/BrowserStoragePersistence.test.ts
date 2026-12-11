import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  durabilityGuaranteeFor,
  durabilityLabel,
  probeAndRequestPersistentStorage,
  probeOpfsAvailability,
  type BrowserStoragePersistenceEnv,
} from './BrowserStoragePersistence.ts';

test('durabilityGuaranteeFor: granted → browser_persistent_best_effort', () => {
  assert.equal(
    durabilityGuaranteeFor({ opfsAvailable: true, persistDecision: 'granted' }),
    'browser_persistent_best_effort',
  );
});

test('durabilityGuaranteeFor: denied + OPFS → opfs_session_best_effort', () => {
  assert.equal(
    durabilityGuaranteeFor({ opfsAvailable: true, persistDecision: 'denied' }),
    'opfs_session_best_effort',
  );
});

test('durabilityGuaranteeFor: unavailable without OPFS → none', () => {
  assert.equal(
    durabilityGuaranteeFor({ opfsAvailable: false, persistDecision: 'unavailable' }),
    'none',
  );
});

test('probeOpfsAvailability: unsupported when getDirectory missing', async () => {
  const env: BrowserStoragePersistenceEnv = { navigator: { storage: {} } };
  const probe = await probeOpfsAvailability(env);
  assert.equal(probe.available, false);
  assert.equal(probe.status, 'unsupported');
});

test('probeOpfsAvailability: operational when getDirectory resolves', async () => {
  const env: BrowserStoragePersistenceEnv = {
    navigator: {
      storage: {
        getDirectory: async () => ({}),
      },
    },
  };
  const probe = await probeOpfsAvailability(env);
  assert.equal(probe.available, true);
  assert.equal(probe.status, 'operational');
});

test('probeOpfsAvailability: permission_denied on NotAllowedError', async () => {
  const err = new Error('blocked');
  err.name = 'NotAllowedError';
  const env: BrowserStoragePersistenceEnv = {
    navigator: {
      storage: {
        getDirectory: async () => {
          throw err;
        },
      },
    },
  };
  const probe = await probeOpfsAvailability(env);
  assert.equal(probe.available, false);
  assert.equal(probe.status, 'permission_denied');
});

test('probeAndRequestPersistentStorage: API unavailable is not a silent grant', async () => {
  const outcome = await probeAndRequestPersistentStorage({
    env: { navigator: { storage: {} } },
    opfsAvailable: true,
  });
  assert.equal(outcome.decision, 'unavailable');
  assert.equal(outcome.apiAvailable, false);
  assert.equal(outcome.persistGranted, false);
  assert.equal(outcome.durabilityGuarantee, 'opfs_session_best_effort');
  assert.doesNotMatch(outcome.messageEn, /permanent|forever|absolutely protected/i);
  assert.doesNotMatch(outcome.messageFa, /دائمی مطلق|همیشگی|کاملاً محفوظ/);
});

test('probeAndRequestPersistentStorage: already persisted → granted', async () => {
  const outcome = await probeAndRequestPersistentStorage({
    env: {
      navigator: {
        storage: {
          persisted: async () => true,
          persist: async () => {
            throw new Error('persist should not be called');
          },
        },
      },
    },
    opfsAvailable: true,
  });
  assert.equal(outcome.decision, 'granted');
  assert.equal(outcome.persistGranted, true);
  assert.equal(outcome.alreadyPersisted, true);
});

test('probeAndRequestPersistentStorage: persist() false → denied with OPFS session durability', async () => {
  const outcome = await probeAndRequestPersistentStorage({
    env: {
      navigator: {
        storage: {
          persisted: async () => false,
          persist: async () => false,
        },
      },
    },
    opfsAvailable: true,
  });
  assert.equal(outcome.decision, 'denied');
  assert.equal(outcome.persistGranted, false);
  assert.equal(outcome.durabilityGuarantee, 'opfs_session_best_effort');
  assert.match(outcome.messageEn, /not guaranteed/i);
});

test('probeAndRequestPersistentStorage: persist() throws NotAllowedError → denied', async () => {
  const err = new Error('no');
  err.name = 'NotAllowedError';
  const outcome = await probeAndRequestPersistentStorage({
    env: {
      navigator: {
        storage: {
          persisted: async () => false,
          persist: async () => {
            throw err;
          },
        },
      },
    },
    opfsAvailable: true,
  });
  assert.equal(outcome.decision, 'denied');
  assert.equal(outcome.errorName, 'NotAllowedError');
  assert.equal(outcome.persistGranted, false);
});

test('probeAndRequestPersistentStorage: persist() throws generic → error', async () => {
  const err = new Error('boom');
  err.name = 'TypeError';
  const outcome = await probeAndRequestPersistentStorage({
    env: {
      navigator: {
        storage: {
          persisted: async () => false,
          persist: async () => {
            throw err;
          },
        },
      },
    },
    opfsAvailable: false,
  });
  assert.equal(outcome.decision, 'error');
  assert.equal(outcome.durabilityGuarantee, 'none');
});

test('durabilityLabel never claims absolute permanence', () => {
  for (const g of [
    'browser_persistent_best_effort',
    'opfs_session_best_effort',
    'none',
  ] as const) {
    const fa = durabilityLabel({ locale: 'fa', guarantee: g });
    const en = durabilityLabel({ locale: 'en', guarantee: g });
    assert.doesNotMatch(fa, /همیشگی|دائمی مطلق/);
    assert.doesNotMatch(en, /forever|permanently protected/i);
  }
});
