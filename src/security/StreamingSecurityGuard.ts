import crypto from 'node:crypto';
import type {
  StreamingFrameSecurityVerdict,
  StreamingSecurityAdmissionResult,
  StreamingSessionSecurityToken,
} from './SpeechSecurityContracts';

interface ActiveStreamingSession {
  readonly sessionId: string;
  readonly tenantId: string;
  readonly projectId: string;
  readonly principalId: string;
  readonly maxQueueDepth: number;
  queuedCount: number;
  lastSeq: number;
}

export class StreamingSecurityGuard {
  private readonly signingSecret = crypto.randomBytes(32);
  private readonly usedNonces = new Set<string>();
  private readonly sessions = new Map<string, ActiveStreamingSession>();

  private signTokenPayload(payload: Omit<StreamingSessionSecurityToken, 'hmacSignature'>): string {
    return crypto
      .createHmac('sha256', this.signingSecret)
      .update(JSON.stringify(payload), 'utf8')
      .digest('hex');
  }

  public issueSingleUseSessionToken(params: {
    readonly tenantId: string;
    readonly projectId: string;
    readonly principalId: string;
    readonly modelScope?: string;
    readonly ttlMs?: number;
    readonly maxAudioSeconds?: number;
    readonly maxMessagesPerSecond?: number;
  }): StreamingSessionSecurityToken {
    const now = Date.now();
    const base: Omit<StreamingSessionSecurityToken, 'hmacSignature'> = {
      tokenId: `stok_${crypto.randomBytes(8).toString('hex')}`,
      tenantId: params.tenantId,
      projectId: params.projectId,
      principalId: params.principalId,
      modelScope: params.modelScope ?? 'audio:stream',
      issuedAtMs: now,
      expiresAtMs: now + (params.ttlMs ?? 30_000),
      maxAudioSeconds: params.maxAudioSeconds ?? 300,
      maxMessagesPerSecond: params.maxMessagesPerSecond ?? 50,
      singleUseNonce: crypto.randomBytes(12).toString('hex'),
    };
    return {
      ...base,
      hmacSignature: this.signTokenPayload(base),
    };
  }

  public admitStreamingSession(params: {
    readonly token: StreamingSessionSecurityToken;
    readonly connectingPrincipalId: string;
    readonly apiKeyId: string;
    readonly maxQueueDepth?: number;
  }): StreamingSecurityAdmissionResult {
    const { hmacSignature, ...unsigned } = params.token;
    const expectedSig = this.signTokenPayload(unsigned);
    const sigBuf = Buffer.from(hmacSignature, 'utf8');
    const expBuf = Buffer.from(expectedSig, 'utf8');
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      return {
        admitted: false,
        sessionId: null,
        errorCode: 'TOKEN_INVALID_SIGNATURE',
        detail: 'Streaming session token signature verification failed.',
      };
    }

    if (Date.now() > params.token.expiresAtMs) {
      return {
        admitted: false,
        sessionId: null,
        errorCode: 'TOKEN_EXPIRED',
        detail: 'Streaming session token has expired.',
      };
    }

    if (params.token.principalId !== params.connectingPrincipalId) {
      return {
        admitted: false,
        sessionId: null,
        errorCode: 'SESSION_HIJACK_PRINCIPAL_MISMATCH',
        detail: 'Connecting principal does not match bound token principal.',
      };
    }

    if (this.usedNonces.has(params.token.singleUseNonce)) {
      return {
        admitted: false,
        sessionId: null,
        errorCode: 'TOKEN_REPLAY_DETECTED',
        detail: 'Single-use streaming session nonce has already been consumed.',
      };
    }
    this.usedNonces.add(params.token.singleUseNonce);

    const sessionId = `wss_${crypto.randomBytes(8).toString('hex')}`;
    this.sessions.set(sessionId, {
      sessionId,
      tenantId: params.token.tenantId,
      projectId: params.token.projectId,
      principalId: params.connectingPrincipalId,
      maxQueueDepth: Math.max(1, params.maxQueueDepth ?? 32),
      queuedCount: 0,
      lastSeq: 0,
    });

    return {
      admitted: true,
      sessionId,
      errorCode: null,
      detail: 'Streaming session admitted.',
    };
  }

  public validateBinaryAudioFrame(params: {
    readonly sessionId: string;
    readonly principalId: string;
    readonly frameBytes: Uint8Array;
  }): StreamingFrameSecurityVerdict {
    const session = this.sessions.get(params.sessionId);
    if (!session || session.principalId !== params.principalId) {
      return {
        accepted: false,
        backpressureState: 'OVERLOAD_REJECTED',
        sequenceNumber: null,
        rejectCode: 'MALFORMED_ASR1_HEADER',
        detail: 'Unknown or unauthorized streaming session.',
      };
    }

    if (params.frameBytes.byteLength < 12) {
      return {
        accepted: false,
        backpressureState: 'NORMAL',
        sequenceNumber: null,
        rejectCode: 'MALFORMED_ASR1_HEADER',
        detail: 'Binary audio frame shorter than 12-byte ASR1 header.',
      };
    }

    const view = new DataView(params.frameBytes.buffer, params.frameBytes.byteOffset, params.frameBytes.byteLength);
    const seq = view.getUint32(4, true);

    if (session.queuedCount >= session.maxQueueDepth) {
      return {
        accepted: false,
        backpressureState: 'OVERLOAD_REJECTED',
        sequenceNumber: seq,
        rejectCode: 'QUEUE_BACKPRESSURE_OVERLOAD',
        detail: `Session queue reached capacity (${session.maxQueueDepth}); frame explicitly rejected.`,
      };
    }

    session.queuedCount += 1;
    session.lastSeq = seq;
    const warning = session.queuedCount >= Math.max(1, Math.floor(session.maxQueueDepth * 0.8));

    return {
      accepted: true,
      backpressureState: warning ? 'WARNING' : 'NORMAL',
      sequenceNumber: seq,
      rejectCode: null,
      detail: 'Audio frame validated.',
    };
  }

  public closeSession(sessionId: string): void {
    this.sessions.delete(sessionId);
  }
}
