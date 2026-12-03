export interface ModelArtifactChunk {
  readonly index: number;
  readonly url?: string;
  readonly sha256Hex: string;
  readonly byteLength: number;
}

export interface ChunkedModelManifest {
  readonly modelId: string;
  readonly version: string;
  readonly architecture?: 'FASTCONFORMER_CTC' | 'WHISPER_SEQ2SEQ' | 'ZIPFORMER_TRANSDUCER';
  readonly storageDirectory?: string;
  readonly totalBytes: number;
  readonly chunkSizeBytes?: number;
  readonly sha256Hex?: string;
  readonly license?: string;
  readonly chunks: readonly ModelArtifactChunk[];
}

export interface RangeFetchStream {
  readonly supportsRangeResume: boolean;
  fetchRange(start: number, end: number, signal?: AbortSignal): Promise<Uint8Array>;
}
