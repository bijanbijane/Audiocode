import test from 'node:test';
import assert from 'node:assert/strict';
import {
  HamtaBenchmarkHttpError,
  parseHamtaInventoryPayload,
} from './HamtaBenchmarkHttpGuards';

test('AC-05-006: HAMTA inventory rejects malformed payload', () => {
  assert.throws(() => parseHamtaInventoryPayload(null), HamtaBenchmarkHttpError);
  assert.throws(() => parseHamtaInventoryPayload([]), HamtaBenchmarkHttpError);
  const ok = parseHamtaInventoryPayload({ models: { ctcModel: { status: 'ok', message: 'm' } } });
  assert.ok(ok.models);
});
