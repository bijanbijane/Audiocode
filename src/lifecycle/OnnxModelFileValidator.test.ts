import assert from 'node:assert/strict';
import test from 'node:test';
import { buildRealFastConformerContractOnnxModelBytes } from '../asr-core/ModelQualificationPipeline';
import { validateOnnxModelBlob } from './OnnxModelFileValidator';

function varint(value: number): number[] {
  const bytes: number[] = [];
  let current = value >>> 0;
  while (current >= 0x80) {
    bytes.push((current & 0x7f) | 0x80);
    current >>>= 7;
  }
  bytes.push(current);
  return bytes;
}

function bytesField(field: number, value: readonly number[]): number[] {
  return [...varint((field << 3) | 2), ...varint(value.length), ...value];
}

function stringField(field: number, value: string): number[] {
  return bytesField(field, Array.from(new TextEncoder().encode(value)));
}

function intField(field: number, value: number): number[] {
  return [...varint(field << 3), ...varint(value)];
}

function blobFromBytes(bytes: Uint8Array): Blob {
  const buffer = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(buffer).set(bytes);
  return new Blob([buffer]);
}

function minimalOnnxModel(): Uint8Array {
  const node = [
    ...stringField(1, 'input'),
    ...stringField(2, 'output'),
    ...stringField(3, 'identity'),
    ...stringField(4, 'Identity'),
  ];
  const tensorType = bytesField(1, intField(1, 1));
  const valueInfo = [
    ...stringField(1, 'tensor'),
    ...bytesField(2, tensorType),
  ];
  const graph = [
    ...bytesField(1, node),
    ...stringField(2, 'valid_test_graph'),
    ...bytesField(11, valueInfo),
    ...bytesField(12, valueInfo),
  ];
  const opsetImport = intField(2, 13);
  return new Uint8Array([
    ...intField(1, 8),
    ...bytesField(8, opsetImport),
    ...bytesField(7, graph),
  ]);
}

test('rejects plain-text files even when their filename ends in .onnx', async () => {
  const plainText = new Blob([
    'This is a plain text test fixture, not an ONNX model.',
  ]);
  assert.equal(plainText.size, 53, 'fixture must match the reported 53-byte input');

  await assert.rejects(
    () => validateOnnxModelBlob(plainText),
    /not a valid ONNX ModelProto/i,
  );
});

test('accepts a structurally valid ONNX ModelProto without creating an inference session', async () => {
  await assert.doesNotReject(() => validateOnnxModelBlob(blobFromBytes(minimalOnnxModel())));
});

test('rejects truncated protobuf messages and models without a graph', async () => {
  await assert.rejects(
    () => validateOnnxModelBlob(blobFromBytes(new Uint8Array([0x08, 0x80]))),
    /not a valid ONNX ModelProto/i,
  );

  await assert.rejects(
    () => validateOnnxModelBlob(blobFromBytes(new Uint8Array([0x08, 0x08, 0x42, 0x02, 0x10, 0x0d]))),
    /missing required graph/i,
  );
});

test('rejects malformed graph nodes without a non-empty operator type and output', async () => {
  const malformedNode = [...stringField(3, 'missing-op-and-output')];
  const graph = [
    ...bytesField(1, malformedNode),
    ...bytesField(12, stringField(1, 'output')),
  ];
  const opsetImport = intField(2, 13);
  const model = new Uint8Array([
    ...intField(1, 8),
    ...bytesField(8, opsetImport),
    ...bytesField(7, graph),
  ]);

  await assert.rejects(
    () => validateOnnxModelBlob(blobFromBytes(model)),
    /graph node/i,
  );
});

test('accepts the repository real ONNX Runtime conformance fixture', async () => {
  const modelBytes = buildRealFastConformerContractOnnxModelBytes();
  await assert.doesNotReject(() => validateOnnxModelBlob(blobFromBytes(modelBytes)));
});

test('skips large ONNX metadata in bounded windows and validates the graph after it', async () => {
  const node = [
    ...stringField(1, 'input'),
    ...stringField(2, 'output'),
    ...stringField(4, 'Identity'),
  ];
  const valueInfo = [
    ...stringField(1, 'tensor'),
    ...bytesField(2, bytesField(1, intField(1, 1))),
  ];
  const graph = [
    ...bytesField(1, node),
    ...bytesField(11, valueInfo),
    ...bytesField(12, valueInfo),
  ];
  const metadata = new Uint8Array(1024 * 1024 + 64);
  const modelPrefix = new Uint8Array([
    ...intField(1, 8),
    ...bytesField(8, intField(2, 13)),
    ...varint((6 << 3) | 2),
    ...varint(metadata.byteLength),
  ]);
  const graphSuffix = new Uint8Array(bytesField(7, graph));

  await assert.doesNotReject(
    () => validateOnnxModelBlob(
      new Blob([blobFromBytes(modelPrefix), blobFromBytes(metadata), blobFromBytes(graphSuffix)]),
    ),
  );
});

test('accepts graphs backed by sparse initializers without dense initializers', async () => {
  const sparseInitializer = bytesField(1, bytesField(1, intField(1, 1)));
  const valueInfo = [
    ...stringField(1, 'sparse_output'),
    ...bytesField(2, bytesField(1, intField(1, 1))),
  ];
  const graph = [
    ...stringField(2, 'sparse_initializer_graph'),
    ...bytesField(15, sparseInitializer),
    ...bytesField(12, valueInfo),
  ];
  const model = new Uint8Array([
    ...intField(1, 8),
    ...bytesField(7, graph),
  ]);

  await assert.doesNotReject(() => validateOnnxModelBlob(blobFromBytes(model)));
});
