export class IngestAbortedError extends Error {
  public readonly code = 'INGEST_ABORTED';

  constructor(message = 'Audio ingestion was aborted by caller or user.') {
    super(message);
    this.name = 'IngestAbortedError';
  }
}

export class IngestTransactionError extends Error {
  public readonly code: string;

  constructor(code = 'INGEST_TRANSACTION_FAILED', message = 'Audio ingest storage transaction failed.') {
    super(message);
    this.name = 'IngestTransactionError';
    this.code = code;
  }
}
