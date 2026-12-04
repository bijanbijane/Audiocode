import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export interface OnnxValueInfo {
  readonly name: string;
}

export interface OnnxTensorStats {
  readonly name: string;
  readonly dataTypeId: number;
  readonly dims: readonly number[];
  readonly elementCount: number;
  readonly category: 'QUANTIZED_WEIGHT' | 'FLOAT_WEIGHT' | 'NON_PARAM_CONSTANT';
}

export interface OnnxModelInspectionResult {
  readonly filePath: string;
  readonly label: string;
  readonly irVersion: number | null;
  readonly producerName: string | null;
  readonly graphName: string | null;
  readonly inputs: readonly OnnxValueInfo[];
  readonly outputs: readonly OnnxValueInfo[];
  readonly initializerCount: number;
  readonly quantizedWeightElementCount: number;
  readonly floatWeightElementCount: number;
  readonly parameterElementCount: number;
  readonly nonParameterConstantElementCount: number;
  readonly totalInitializerElementCount: number;
  readonly fileByteLength: number;
  readonly fileSha256: string;
}

function readVarint(buf: Uint8Array, pos: { offset: number }): number {
  let result = 0;
  let shift = 0;
  while (pos.offset < buf.byteLength) {
    const byte = buf[pos.offset++];
    if (shift < 32) {
      result += (byte & 0x7f) * Math.pow(2, shift);
    }
    if ((byte & 0x80) === 0) {
      return result;
    }
    shift += 7;
    if (shift > 56) break;
  }
  return result;
}

function skipField(buf: Uint8Array, wireType: number, pos: { offset: number }): void {
  if (wireType === 0) {
    readVarint(buf, pos);
  } else if (wireType === 1) {
    pos.offset += 8;
  } else if (wireType === 2) {
    const len = readVarint(buf, pos);
    pos.offset += len;
  } else if (wireType === 5) {
    pos.offset += 4;
  } else {
    pos.offset = buf.byteLength;
  }
}

const textDecoder = new TextDecoder('utf-8');

function parseValueInfoName(payload: Uint8Array): string {
  const pos = { offset: 0 };
  while (pos.offset < payload.byteLength) {
    const tag = readVarint(payload, pos);
    const fieldNum = tag >>> 3;
    const wireType = tag & 0x7;
    if (fieldNum === 1 && wireType === 2) {
      const len = readVarint(payload, pos);
      const slice = payload.subarray(pos.offset, pos.offset + len);
      pos.offset += len;
      return textDecoder.decode(slice);
    }
    skipField(payload, wireType, pos);
  }
  return '';
}

function classifyTensor(name: string, dataTypeId: number): OnnxTensorStats['category'] {
  const lower = name.toLowerCase();
  const isNonParamByName =
    /(?:^|[._/])(scale|zero_point|zp|quantize_scale|dequantize_scale)$/.test(lower) ||
    lower.endsWith('_scale') ||
    lower.endsWith('_zero_point');

  // INT32=6, INT64=7, STRING=8, BOOL=9, UINT32=12, UINT64=13 are shape/index/mask constants
  const isNonParamByType =
    dataTypeId === 6 ||
    dataTypeId === 7 ||
    dataTypeId === 8 ||
    dataTypeId === 9 ||
    dataTypeId === 12 ||
    dataTypeId === 13;

  if (isNonParamByName || isNonParamByType) {
    return 'NON_PARAM_CONSTANT';
  }

  // UINT8=2, INT8=3, UINT16=4, INT16=5 (including *_quantized matrices)
  if (dataTypeId === 2 || dataTypeId === 3 || dataTypeId === 4 || dataTypeId === 5) {
    return 'QUANTIZED_WEIGHT';
  }

  // FLOAT=1, FLOAT16=10, DOUBLE=11, BFLOAT16=16
  if (dataTypeId === 1 || dataTypeId === 10 || dataTypeId === 11 || dataTypeId === 16) {
    return 'FLOAT_WEIGHT';
  }

  return 'NON_PARAM_CONSTANT';
}

function parseTensorProto(payload: Uint8Array): OnnxTensorStats {
  const pos = { offset: 0 };
  const dims: number[] = [];
  let dataTypeId = 0;
  let name = '';

  while (pos.offset < payload.byteLength) {
    const tag = readVarint(payload, pos);
    const fieldNum = tag >>> 3;
    const wireType = tag & 0x7;
    if (fieldNum === 1) {
      if (wireType === 0) {
        dims.push(readVarint(payload, pos));
      } else if (wireType === 2) {
        const len = readVarint(payload, pos);
        const end = Math.min(payload.byteLength, pos.offset + len);
        while (pos.offset < end) {
          dims.push(readVarint(payload, pos));
        }
      } else {
        skipField(payload, wireType, pos);
      }
    } else if (fieldNum === 2 && wireType === 0) {
      dataTypeId = readVarint(payload, pos);
    } else if (fieldNum === 8 && wireType === 2) {
      const len = readVarint(payload, pos);
      name = textDecoder.decode(payload.subarray(pos.offset, pos.offset + len));
      pos.offset += len;
    } else {
      skipField(payload, wireType, pos);
    }
  }

  const elementCount = dims.length === 0 ? 1 : dims.reduce((acc, d) => acc * Math.max(0, d), 1);
  return {
    name,
    dataTypeId,
    dims,
    elementCount,
    category: classifyTensor(name, dataTypeId),
  };
}

export function inspectOnnxModelBytes(
  bytes: Uint8Array,
  filePath = '<memory>',
  label = path.basename(filePath),
): OnnxModelInspectionResult {
  const pos = { offset: 0 };
  let irVersion: number | null = null;
  let producerName: string | null = null;
  let graphPayload: Uint8Array | null = null;

  while (pos.offset < bytes.byteLength) {
    const tag = readVarint(bytes, pos);
    const fieldNum = tag >>> 3;
    const wireType = tag & 0x7;
    if (fieldNum === 1 && wireType === 0) {
      irVersion = readVarint(bytes, pos);
    } else if (fieldNum === 2 && wireType === 2) {
      const len = readVarint(bytes, pos);
      producerName = textDecoder.decode(bytes.subarray(pos.offset, pos.offset + len));
      pos.offset += len;
    } else if (fieldNum === 7 && wireType === 2) {
      const len = readVarint(bytes, pos);
      graphPayload = bytes.subarray(pos.offset, pos.offset + len);
      pos.offset += len;
    } else {
      skipField(bytes, wireType, pos);
    }
  }

  const inputs: OnnxValueInfo[] = [];
  const outputs: OnnxValueInfo[] = [];
  const initializerNames = new Set<string>();
  let graphName: string | null = null;
  let initializerCount = 0;
  let quantizedWeightElementCount = 0;
  let floatWeightElementCount = 0;
  let nonParameterConstantElementCount = 0;

  if (graphPayload) {
    const gPos = { offset: 0 };
    while (gPos.offset < graphPayload.byteLength) {
      const tag = readVarint(graphPayload, gPos);
      const fieldNum = tag >>> 3;
      const wireType = tag & 0x7;
      if (fieldNum === 2 && wireType === 2) {
        const len = readVarint(graphPayload, gPos);
        graphName = textDecoder.decode(graphPayload.subarray(gPos.offset, gPos.offset + len));
        gPos.offset += len;
      } else if (fieldNum === 5 && wireType === 2) {
        const len = readVarint(graphPayload, gPos);
        const tensorPayload = graphPayload.subarray(gPos.offset, gPos.offset + len);
        gPos.offset += len;
        const stats = parseTensorProto(tensorPayload);
        initializerCount += 1;
        if (stats.name) initializerNames.add(stats.name);
        if (stats.category === 'QUANTIZED_WEIGHT') {
          quantizedWeightElementCount += stats.elementCount;
        } else if (stats.category === 'FLOAT_WEIGHT') {
          floatWeightElementCount += stats.elementCount;
        } else {
          nonParameterConstantElementCount += stats.elementCount;
        }
      } else if (fieldNum === 11 && wireType === 2) {
        const len = readVarint(graphPayload, gPos);
        const infoName = parseValueInfoName(graphPayload.subarray(gPos.offset, gPos.offset + len));
        gPos.offset += len;
        if (infoName) inputs.push({ name: infoName });
      } else if (fieldNum === 12 && wireType === 2) {
        const len = readVarint(graphPayload, gPos);
        const infoName = parseValueInfoName(graphPayload.subarray(gPos.offset, gPos.offset + len));
        gPos.offset += len;
        if (infoName) outputs.push({ name: infoName });
      } else {
        skipField(graphPayload, wireType, gPos);
      }
    }
  }

  // Filter out graph inputs that are actually initializers if both appear
  const activationInputs =
    inputs.length > 0 ? inputs.filter((i) => !initializerNames.has(i.name)) : [];

  const parameterElementCount = quantizedWeightElementCount + floatWeightElementCount;
  const totalInitializerElementCount = parameterElementCount + nonParameterConstantElementCount;

  return {
    filePath,
    label,
    irVersion,
    producerName,
    graphName,
    inputs: activationInputs,
    outputs,
    initializerCount,
    quantizedWeightElementCount,
    floatWeightElementCount,
    parameterElementCount,
    nonParameterConstantElementCount,
    totalInitializerElementCount,
    fileByteLength: bytes.byteLength,
    fileSha256: crypto.createHash('sha256').update(bytes).digest('hex'),
  };
}

export function inspectOnnxModelFile(filePath: string): OnnxModelInspectionResult {
  const resolved = path.resolve(filePath);
  const bytes = fs.readFileSync(resolved);
  return inspectOnnxModelBytes(bytes, resolved, path.basename(resolved));
}
