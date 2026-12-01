import test from 'node:test';
import assert from 'node:assert/strict';
import { deterministicHexHash } from './EditProvenance';

test('deterministicHexHash returns the standard SHA-256 digest for empty and ASCII input', () => {
  assert.equal(
    deterministicHexHash(''),
    'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
  );
  assert.equal(
    deterministicHexHash('abc'),
    'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
  );
});

test('deterministicHexHash hashes Unicode input as UTF-8', () => {
  assert.equal(
    deterministicHexHash('سلام'),
    'bda1fa48345336618741fd2c4bc02809eb099c49a9b02fb5056401ab6d4dc3e6',
  );
});

test('deterministicHexHash handles SHA-256 block and padding boundaries', () => {
  assert.equal(
    deterministicHexHash('a'.repeat(55)),
    '9f4390f8d30c2dd92ec9f095b65e2b9ae9b0a925a5258e241c9f1e910f734318',
  );
  assert.equal(
    deterministicHexHash('a'.repeat(56)),
    'b35439a4ac6f0948b6d6f9e3c6af0f5f590ce20f1bde7090ef7970686ec6738a',
  );
  assert.equal(
    deterministicHexHash('a'.repeat(64)),
    'ffe054fe7ae0cb6dc65c3af9b61d5209f439851db43d0ba5997337df154668eb',
  );
  assert.equal(
    deterministicHexHash('a'.repeat(1000)),
    '41edece42d63e8d9bf515a9ba6932e1c20cbc9f5a5d134645adb5db1b9737ea3',
  );
});

test('deterministicHexHash is stable across repeated calls', () => {
  const first = deterministicHexHash('audiocode|source|revision');
  assert.equal(deterministicHexHash('audiocode|source|revision'), first);
  assert.match(first, /^[a-f0-9]{64}$/);
});
