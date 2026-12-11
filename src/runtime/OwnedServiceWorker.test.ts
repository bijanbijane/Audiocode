import test from 'node:test';
import assert from 'node:assert/strict';
import { isOwnedAudiocodeServiceWorker, unregisterOwnedServiceWorkers } from './OwnedServiceWorker';

test('AC-08-011: only owned /sw.js registrations unregister; foreign retained', async () => {
  const calls: string[] = [];
  const regs = [
    {
      scope: 'http://127.0.0.1:3847/',
      active: { scriptURL: 'http://127.0.0.1:3847/sw.js' },
      unregister: async () => {
        calls.push('owned');
        return true;
      },
    },
    {
      scope: 'http://127.0.0.1:3847/other/',
      active: { scriptURL: 'http://127.0.0.1:3847/foreign-worker.js' },
      unregister: async () => {
        calls.push('foreign');
        return true;
      },
    },
  ];
  assert.equal(isOwnedAudiocodeServiceWorker(regs[0]), true);
  assert.equal(isOwnedAudiocodeServiceWorker(regs[1]), false);
  const result = await unregisterOwnedServiceWorkers(async () => regs);
  assert.equal(result.unregistered, 1);
  assert.equal(result.retained, 1);
  assert.deepEqual(calls, ['owned']);
});
