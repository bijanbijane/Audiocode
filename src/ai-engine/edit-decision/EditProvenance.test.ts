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

test('deterministicHexHash is stable across repeated calls', () => {
  const first = deterministicHexHash('audiocode|source|revision');
  assert.equal(deterministicHexHash('audiocode|source|revision'), first);
  assert.match(first, /^[a-f0-9]{64}$/);
});
