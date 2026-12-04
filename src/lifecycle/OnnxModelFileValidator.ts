const PROTOBUF_MAX_FIELD_NUMBER = 0x1fffffff;
const VALIDATION_READ_CHUNK_BYTES = 1024 * 1024;

type ProtobufFieldHandler = (
  fieldNumber: number,
  wireType: number,
  valueStart: number,
  valueEnd: number,
  varintValue?: bigint,
) => Promise<void>;

class BlobProtobufReader {
  private offset = 0;
  private cachedChunkStart = -1;
  private cachedChunk = new Uint8Array(0);

  public constructor(private readonly blob: Blob) {}

  public get position(): number {
    return this.offset;
  }

  public async readVarint(messageEnd: number): Promise<bigint> {
    let value = 0n;
    for (let index = 0; index < 10; index++) {
      const byte = await this.readByte(messageEnd);
      if (index === 9 && byte > 1) {
        throw new Error('protobuf varint exceeds the uint64 limit');
      }
      value |= BigInt(byte & 0x7f) << BigInt(index * 7);
      if ((byte & 0x80) === 0) return value;
    }
    throw new Error('protobuf varint is longer than ten bytes');
  }

  public skip(length: number, messageEnd: number): void {
    if (!Number.isSafeInteger(length) || length < 0 || this.offset + length > messageEnd) {
      throw new Error('protobuf field exceeds its enclosing message');
    }
    this.offset += length;
  }

  private async readByte(messageEnd: number): Promise<number> {
    if (this.offset >= messageEnd || this.offset >= this.blob.size) {
      throw new Error('unexpected end of protobuf message');
    }

    const chunkStart =
      Math.floor(this.offset / VALIDATION_READ_CHUNK_BYTES) * VALIDATION_READ_CHUNK_BYTES;
    if (chunkStart !== this.cachedChunkStart) {
      const chunkEnd = Math.min(this.blob.size, chunkStart + VALIDATION_READ_CHUNK_BYTES);
      this.cachedChunk = new Uint8Array(
        await this.blob.slice(chunkStart, chunkEnd).arrayBuffer(),
      );
      this.cachedChunkStart = chunkStart;
    }

    return this.cachedChunk[this.offset++ - this.cachedChunkStart];
  }
}

async function parseProtobufFields(
  reader: BlobProtobufReader,
  messageEnd: number,
  onField: ProtobufFieldHandler,
): Promise<void> {
  while (reader.position < messageEnd) {
    const tag = await reader.readVarint(messageEnd);
    const fieldNumber = Number(tag >> 3n);
    const wireType = Number(tag & 7n);

    if (
      fieldNumber < 1 ||
      fieldNumber > PROTOBUF_MAX_FIELD_NUMBER ||
      wireType === 3 ||
      wireType === 4 ||
      wireType > 5
    ) {
      throw new Error(
        `protobuf contains an invalid field tag or wire type at byte ${reader.position} (tag=${tag}, field=${fieldNumber}, wire=${wireType})`,
      );
    }

    if (wireType === 0) {
      const value = await reader.readVarint(messageEnd);
      await onField(fieldNumber, wireType, reader.position, reader.position, value);
      continue;
    }

    if (wireType === 2) {
      const lengthValue = await reader.readVarint(messageEnd);
      if (lengthValue > BigInt(Number.MAX_SAFE_INTEGER)) {
        throw new Error('protobuf length-delimited field is too large');
      }
      const valueStart = reader.position;
      const valueEnd = valueStart + Number(lengthValue);
      if (!Number.isSafeInteger(valueEnd) || valueEnd > messageEnd) {
        throw new Error('protobuf length-delimited field exceeds its enclosing message');
      }
      await onField(fieldNumber, wireType, valueStart, valueEnd);
      if (reader.position > valueEnd) {
        throw new Error('protobuf nested message exceeded its declared length');
      }
      reader.skip(valueEnd - reader.position, valueEnd);
      continue;
    }

    const fixedLength = wireType === 1 ? 8 : 4;
    await onField(fieldNumber, wireType, reader.position, reader.position);
    reader.skip(fixedLength, messageEnd);
  }

  if (reader.position !== messageEnd) {
    throw new Error('protobuf message ended at an invalid offset');
  }
}

async function parseNodeProto(
  reader: BlobProtobufReader,
  end: number,
): Promise<void> {
  let hasOperatorType = false;
  let hasOutput = false;

  await parseProtobufFields(reader, end, async (field, wire, valueStart, valueEnd) => {
    if (field !== 2 && field !== 4) return;
    if (wire !== 2) {
      throw new Error('ONNX graph node has an invalid string field encoding');
    }
    if (valueEnd > valueStart && field === 2) hasOutput = true;
    if (valueEnd > valueStart && field === 4) hasOperatorType = true;
  });

  if (reader.position !== end || !hasOperatorType || !hasOutput) {
    throw new Error('ONNX graph node must declare an operator type and at least one output');
  }
}

interface ParsedGraphSummary {
  readonly nodeCount: number;
  readonly inputCount: number;
  readonly initializerCount: number;
  readonly outputCount: number;
}

async function parseGraphProto(
  reader: BlobProtobufReader,
  start: number,
  end: number,
): Promise<ParsedGraphSummary> {
  let nodeCount = 0;
  let inputCount = 0;
  let initializerCount = 0;
  let outputCount = 0;

  await parseProtobufFields(reader, end, async (field, wire, valueStart, valueEnd) => {
    if (field !== 1 && field !== 5 && field !== 11 && field !== 12 && field !== 15) return;
    if (wire !== 2) {
      throw new Error('ONNX graph contains a field with an invalid message encoding');
    }
    if (field === 1) {
      await parseNodeProto(reader, valueEnd);
      nodeCount++;
    } else {
      if (valueEnd <= valueStart) {
        throw new Error('ONNX graph input/output metadata cannot be empty');
      }
      if (field === 5 || field === 15) initializerCount++;
      if (field === 11) inputCount++;
      if (field === 12) outputCount++;
    }
  });

  if (reader.position !== end || end <= start) {
    throw new Error('ONNX graph message is empty or malformed');
  }
  if (outputCount === 0 || (nodeCount === 0 && inputCount === 0 && initializerCount === 0)) {
    throw new Error('ONNX graph must contain an output and a node, input, or initializer');
  }

  return { nodeCount, inputCount, initializerCount, outputCount };
}

async function parseOpsetImport(
  reader: BlobProtobufReader,
  start: number,
  end: number,
): Promise<void> {
  let version: bigint | null = null;
  await parseProtobufFields(reader, end, async (field, wire, _valueStart, _valueEnd, value) => {
    if (field !== 2) return;
    if (wire !== 0 || value === undefined) {
      throw new Error('ONNX opset import has an invalid version field');
    }
    version = value;
  });
  if (reader.position !== end || end <= start || version === null || version <= 0n) {
    throw new Error('ONNX opset import is missing a valid version');
  }
}

async function parseModelProto(blob: Blob): Promise<void> {
  const reader = new BlobProtobufReader(blob);
  const modelEnd = blob.size;
  let irVersion: bigint | null = null;
  let opsetImportCount = 0;
  const graphSummaries: ParsedGraphSummary[] = [];

  await parseProtobufFields(reader, modelEnd, async (field, wire, valueStart, valueEnd, value) => {
    if (field === 1) {
      if (wire !== 0 || value === undefined || value <= 0n) {
        throw new Error('ONNX ModelProto has an invalid ir_version');
      }
      irVersion = value;
      return;
    }
    if (field === 8) {
      if (wire !== 2) throw new Error('ONNX ModelProto has an invalid opset_import field');
      await parseOpsetImport(reader, valueStart, valueEnd);
      opsetImportCount++;
      return;
    }
    if (field === 7) {
      if (wire !== 2) throw new Error('ONNX ModelProto has an invalid graph field');
      if (graphSummaries.length > 0) {
        throw new Error('ONNX ModelProto contains multiple graph fields');
      }
      graphSummaries.push(await parseGraphProto(reader, valueStart, valueEnd));
    }
  });

  if (reader.position !== modelEnd) {
    throw new Error('ONNX ModelProto contains trailing or malformed bytes');
  }
  if (irVersion === null) {
    throw new Error('ONNX ModelProto is missing ir_version');
  }
  const graphSummary = graphSummaries[0];
  if (!graphSummary) {
    throw new Error('ONNX ModelProto is missing required graph');
  }
  if (graphSummary.nodeCount > 0 && opsetImportCount === 0) {
    throw new Error('ONNX ModelProto with graph nodes is missing opset_import');
  }
}

/**
 * Validates the ONNX ModelProto protobuf envelope and its graph/node structure without
 * assembling the model in memory or creating an ONNX Runtime session. Reads at most one
 * 1 MiB window at a time, so large local models retain the import path's bounded-memory
 * behavior. Runtime/operator compatibility remains the runtime loader's responsibility.
 */
export async function validateOnnxModelBlob(blob: Blob): Promise<void> {
  if (!(blob instanceof Blob) || blob.size === 0) {
    throw new Error('File is not a valid ONNX ModelProto: file is empty or unreadable.');
  }

  try {
    await parseModelProto(blob);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`File is not a valid ONNX ModelProto: ${reason}`);
  }
}
