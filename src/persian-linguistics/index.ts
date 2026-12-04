export type TranscriptLayerKind = 'RAW_ASR' | 'VERBATIM' | 'NORMALIZED' | 'READABLE';

export interface PersianTranscriptToken {
  readonly tokenId: string;
  readonly rawText: string;
  readonly verbatimText: string;
  readonly normalizedText: string;
  readonly readableText: string;
  readonly startCharOffset: number;
  readonly endCharOffset: number;
  readonly sourceStartSample: number | null;
  readonly sourceEndSample: number | null;
}

export interface PersianTranscriptDocument {
  readonly documentId: string;
  readonly version: number;
  readonly rawAsrText: string;
  readonly sampleRate: number;
  readonly tokens: PersianTranscriptToken[];
  readonly createdAtMs: number;
}

export interface PersianAsrCorrectionCandidate {
  readonly candidateId: string;
  readonly sourceTranscriptVersion: number;
  readonly tokenIds: readonly string[];
  readonly originalText: string;
  readonly proposedText: string;
  readonly category: 'ORTHOGRAPHY_READABLE' | 'NUMBER_FORMAT' | 'PUNCTUATION_ONLY';
  readonly evidenceStrength: 'STRONG_EVIDENCE' | 'MODERATE_EVIDENCE' | 'WEAK_EVIDENCE';
  readonly acousticEvidenceAvailable: boolean;
  readonly acousticConfidence: number | null;
  readonly linguisticEvidence: string;
  readonly semanticRisk: 'LOW' | 'MEDIUM' | 'HIGH';
  readonly alignmentImpact: 'NONE' | 'RECALCULATE_REQUIRED';
  readonly epistemicSource: string;
  readonly provenanceModule: string;
  readonly sourceStartSample: number | null;
  readonly sourceEndSample: number | null;
  readonly status: 'PROPOSED' | 'ACCEPTED' | 'REJECTED' | 'REVERTED';
}

export interface OrthographyProposal {
  readonly proposalId: string;
  readonly tokenIds: readonly string[];
  readonly originalText: string;
  readonly proposedText: string;
  readonly confidenceStatus: 'STRONG_EVIDENCE' | 'MODERATE_EVIDENCE';
  readonly linguisticRationale: string;
  readonly alignmentRecalculationNeeded: boolean;
}

export interface SpokenNumberProposal {
  readonly proposalId: string;
  readonly tokenIds: readonly string[];
  readonly originalSpokenText: string;
  readonly formattedDisplayValue: string | null;
  readonly status: 'PARSEABLE_DISPLAY_PROPOSAL' | 'AMBIGUOUS';
  readonly rationale: string;
}

export interface PunctuationProposal {
  readonly proposalId: string;
  readonly afterTokenId: string;
  readonly proposedMark: string;
  readonly confidenceStatus: 'MODERATE_EVIDENCE' | 'WEAK_EVIDENCE';
  readonly pauseDurationMs: number | null;
  readonly rationale: string;
}

function normalizeArabicPersianChars(input: string): string {
  return input
    .replace(/\u064A/g, '\u06CC') // Arabic Yeh -> Persian Yeh
    .replace(/\u0643/g, '\u06A9') // Arabic Kaf -> Persian Keheh
    .replace(/\u06C0/g, '\u0647\u200C\u06CC')
    .replace(/[\u064B-\u0652\u0670]/g, '');
}

const MI_PREFIX_STEMS = [
  'خواهم',
  'خواهی',
  'خواهد',
  'خواهیم',
  'خواهید',
  'خواهند',
  'کنم',
  'کنی',
  'کند',
  'کنیم',
  'کنید',
  'کنند',
  'شود',
  'شوم',
  'شوی',
  'شویم',
  'شوید',
  'شوند',
  'روم',
  'روی',
  'رود',
  'رویم',
  'روید',
  'روند',
  'آید',
  'آیم',
  'گوید',
  'گویم',
  'گویند',
  'دانم',
  'داند',
  'دانند',
  'توانم',
  'تواند',
  'توانند',
  'دارم',
  'داری',
  'دارد',
  'داریم',
  'دارید',
  'دارند',
  'باشم',
  'باشی',
  'باشد',
  'باشیم',
  'باشید',
  'باشند',
  'نویسم',
  'نویسد',
  'خوانم',
  'خواند',
  'گیرم',
  'گیرد',
  'بینم',
  'بیند',
  'سازد',
  'سازم',
  'دهد',
  'دهم',
  'دهند',
  'زد',
  'زنم',
  'زند',
  'کرد',
  'شد',
  'رفت',
  'آمد',
  'گفت',
  'داشت',
];

const PERSIAN_DIGIT_WORDS: Record<string, number> = {
  'صفر': 0,
  'یک': 1,
  'دو': 2,
  'سه': 3,
  'چهار': 4,
  'پنج': 5,
  'شش': 6,
  'شیش': 6,
  'هفت': 7,
  'هشت': 8,
  'نه': 9,
  'ده': 10,
  'یازده': 11,
  'دوازده': 12,
  'سیزده': 13,
  'چهارده': 14,
  'پانزده': 15,
  'شانزده': 16,
  'هفده': 17,
  'هجده': 18,
  'نوزده': 19,
  'بیست': 20,
  'سی': 30,
  'چهل': 40,
  'پنجاه': 50,
  'شصت': 60,
  'هفتاد': 70,
  'هشتاد': 80,
  'نود': 90,
  'صد': 100,
  'یکصد': 100,
  'دویست': 200,
  'سیصد': 300,
  'چهارصد': 400,
  'پانصد': 500,
  'ششصد': 600,
  'هفتصد': 700,
  'هشتصد': 800,
  'نهصد': 900,
  'هزار': 1000,
};

function toPersianDigits(num: number | string): string {
  const map = ['۰', '۱', '۲', '۳', '۴', '۵', '۶', '۷', '۸', '۹'];
  return String(num).replace(/\d/g, (d) => map[Number(d)] ?? d);
}

export function createPersianTranscriptDocument(params: {
  readonly documentId: string;
  readonly rawAsrText: string;
  readonly sampleRate: number;
  readonly tokenSampleSpans?: ReadonlyArray<{
    readonly sourceStartSample: number | null;
    readonly sourceEndSample: number | null;
  }>;
}): PersianTranscriptDocument {
  const words = params.rawAsrText.split(/\s+/).filter(Boolean);
  const tokens: PersianTranscriptToken[] = [];
  let cursor = 0;

  words.forEach((raw, idx) => {
    if (idx > 0) cursor += 1;
    const startCharOffset = cursor;
    const endCharOffset = startCharOffset + raw.length;
    cursor = endCharOffset;
    const span = params.tokenSampleSpans?.[idx];
    const normalizedText = normalizeArabicPersianChars(raw);
    tokens.push({
      tokenId: `ling_tok_${idx}`,
      rawText: raw,
      verbatimText: raw,
      normalizedText,
      readableText: normalizedText,
      startCharOffset,
      endCharOffset,
      sourceStartSample: span?.sourceStartSample ?? null,
      sourceEndSample: span?.sourceEndSample ?? null,
    });
  });

  return {
    documentId: params.documentId,
    version: 1,
    rawAsrText: params.rawAsrText,
    sampleRate: params.sampleRate,
    tokens,
    createdAtMs: Date.now(),
  };
}

export function analyzePersianOrthography(doc: PersianTranscriptDocument): OrthographyProposal[] {
  const proposals: OrthographyProposal[] = [];
  const tokens = doc.tokens;

  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    const clean = normalizeArabicPersianChars(tok.readableText);

    // 1. Arabic letter normalization difference
    if (clean !== tok.rawText && clean !== tok.readableText) {
      proposals.push({
        proposalId: `ortho_norm_${i}`,
        tokenIds: [tok.tokenId],
        originalText: tok.readableText,
        proposedText: clean,
        confidenceStatus: 'STRONG_EVIDENCE',
        linguisticRationale: 'تبدیل نویسه‌های عربی (ي/ك) به معادل معیار فارسی (ی/ک) و حذف اعراب غیرضروری.',
        alignmentRecalculationNeeded: false,
      });
    }

    // 2. "می" / "نمی" separated from stem -> join with ZWNJ (نیم‌فاصله)
    if ((clean === 'می' || clean === 'نمی') && i + 1 < tokens.length) {
      const next = normalizeArabicPersianChars(tokens[i + 1].readableText);
      if (MI_PREFIX_STEMS.some((s) => next.startsWith(s))) {
        proposals.push({
          proposalId: `ortho_zwnj_mi_${i}`,
          tokenIds: [tok.tokenId, tokens[i + 1].tokenId],
          originalText: `${tok.readableText} ${tokens[i + 1].readableText}`,
          proposedText: `${clean}\u200C${next}`,
          confidenceStatus: 'STRONG_EVIDENCE',
          linguisticRationale: 'اتصال پیشوند فعلی «می/نمی» به بن فعل با نیم‌فاصله (ZWNJ) طبق شیوه‌نامه فرهنگستان.',
          alignmentRecalculationNeeded: true,
        });
      }
    }

    // 3. Separated plural/aspect suffixes "ها", "های", "تر", "ترین"
    if (
      (clean === 'ها' || clean === 'های' || clean === 'هایی' || clean === 'تر' || clean === 'ترین') &&
      i > 0
    ) {
      const prev = tokens[i - 1];
      if (/^[\u0600-\u06FF]+$/.test(prev.readableText)) {
        proposals.push({
          proposalId: `ortho_suffix_${i}`,
          tokenIds: [prev.tokenId, tok.tokenId],
          originalText: `${prev.readableText} ${tok.readableText}`,
          proposedText: `${normalizeArabicPersianChars(prev.readableText)}\u200C${clean}`,
          confidenceStatus: 'MODERATE_EVIDENCE',
          linguisticRationale: `اتصال پسوند «${clean}» با نیم‌فاصله به واژه قبلی بدون تغییر تلفظ.`,
          alignmentRecalculationNeeded: true,
        });
      }
    }
  }

  return proposals;
}

export function analyzePersianSpokenNumbers(doc: PersianTranscriptDocument): SpokenNumberProposal[] {
  const proposals: SpokenNumberProposal[] = [];
  const tokens = doc.tokens;
  let i = 0;

  while (i < tokens.length) {
    const firstWord = normalizeArabicPersianChars(tokens[i].readableText);
    const firstVal = PERSIAN_DIGIT_WORDS[firstWord];
    if (firstVal === undefined) {
      i += 1;
      continue;
    }

    // Group simple contiguous number phrases like "بیست و پنج" or "صد و بیست"
    const matchedIndices: number[] = [i];
    let total = firstVal;
    let j = i + 1;
    while (j < tokens.length) {
      const w = normalizeArabicPersianChars(tokens[j].readableText);
      if (w === 'و' && j + 1 < tokens.length) {
        const nextW = normalizeArabicPersianChars(tokens[j + 1].readableText);
        const nextVal = PERSIAN_DIGIT_WORDS[nextW];
        if (nextVal !== undefined) {
          matchedIndices.push(j, j + 1);
          total += nextVal;
          j += 2;
          continue;
        }
      }
      if (w === 'هزار' && total > 0 && total < 1000) {
        matchedIndices.push(j);
        total *= 1000;
        j += 1;
        continue;
      }
      break;
    }

    if (matchedIndices.length >= 2 || total >= 10) {
      const tokenIds = matchedIndices.map((idx) => tokens[idx].tokenId);
      const originalSpokenText = matchedIndices.map((idx) => tokens[idx].readableText).join(' ');
      proposals.push({
        proposalId: `num_${i}_${j}`,
        tokenIds,
        originalSpokenText,
        formattedDisplayValue: toPersianDigits(total),
        status: 'PARSEABLE_DISPLAY_PROPOSAL',
        rationale: 'تبدیل عدد گفتاری فارسی به نمایش عددی خوانا تنها در لایه نمایش (متن خام تغییر نمی‌کند).',
      });
    }
    i = Math.max(i + 1, j);
  }

  return proposals;
}

export function analyzePersianPunctuationProposals(
  doc: PersianTranscriptDocument,
): PunctuationProposal[] {
  const proposals: PunctuationProposal[] = [];
  const tokens = doc.tokens;
  const sr = Math.max(1, doc.sampleRate || 48000);

  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    if (/[،.؟!؛:]$/.test(tok.readableText)) continue;

    if (i === tokens.length - 1) {
      const isQuestion = tokens.slice(Math.max(0, i - 5)).some((t) =>
        /^(آیا|چرا|چطور|کجا|کی|چه|چند|کدام)$/.test(t.readableText),
      );
      proposals.push({
        proposalId: `punct_end_${i}`,
        afterTokenId: tok.tokenId,
        proposedMark: isQuestion ? '؟' : '.',
        confidenceStatus: 'MODERATE_EVIDENCE',
        pauseDurationMs: null,
        rationale: isQuestion
          ? 'نشانه پرسشی در پایان جمله شناسایی شد.'
          : 'پیشنهاد نقطه پایانی در انتهای بند گفتاری.',
      });
      continue;
    }

    const next = tokens[i + 1];
    if (
      tok.sourceEndSample !== null &&
      next.sourceStartSample !== null &&
      next.sourceStartSample > tok.sourceEndSample
    ) {
      const gapMs = Math.round(((next.sourceStartSample - tok.sourceEndSample) / sr) * 1000);
      if (gapMs >= 550) {
        proposals.push({
          proposalId: `punct_pause_${i}`,
          afterTokenId: tok.tokenId,
          proposedMark: gapMs >= 1100 ? '.' : '،',
          confidenceStatus: gapMs >= 800 ? 'MODERATE_EVIDENCE' : 'WEAK_EVIDENCE',
          pauseDurationMs: gapMs,
          rationale: `مکث آوایی ${gapMs} میلی‌ثانیه پس از این واژه شناسایی شد.`,
        });
      }
    }
  }

  return proposals;
}

export function assessSemanticChangeRisk(params: {
  readonly originalText: string;
  readonly proposedText: string;
  readonly category: PersianAsrCorrectionCandidate['category'];
}): 'LOW' | 'MEDIUM' | 'HIGH' {
  if (params.category === 'PUNCTUATION_ONLY' || params.category === 'ORTHOGRAPHY_READABLE') {
    return 'LOW';
  }
  if (params.category === 'NUMBER_FORMAT') {
    return 'LOW';
  }
  return params.originalText === params.proposedText ? 'LOW' : 'MEDIUM';
}

export function renderTranscriptLayerText(
  doc: PersianTranscriptDocument,
  layer: TranscriptLayerKind,
): string {
  if (layer === 'RAW_ASR') {
    return doc.rawAsrText;
  }
  return doc.tokens
    .map((tok) => {
      switch (layer) {
        case 'VERBATIM':
          return tok.verbatimText;
        case 'NORMALIZED':
          return tok.normalizedText;
        case 'READABLE':
        default:
          return tok.readableText;
      }
    })
    .filter(Boolean)
    .join(' ');
}

interface AppliedCandidateHistoryEntry {
  readonly candidateId: string;
  readonly previousTokens: PersianTranscriptToken[];
}

export class TranscriptTransformationEngine {
  private history: AppliedCandidateHistoryEntry[] = [];

  public clearHistory(): void {
    this.history = [];
  }

  public applyAcceptedCandidate(params: {
    readonly document: PersianTranscriptDocument;
    readonly candidate: PersianAsrCorrectionCandidate;
    readonly allowWeakOrUnknownRiskExplicitly?: boolean;
  }): {
    readonly applied: boolean;
    readonly rejectionReason?: string;
    readonly document: PersianTranscriptDocument;
    readonly updatedCandidate: PersianAsrCorrectionCandidate;
  } {
    const { document, candidate, allowWeakOrUnknownRiskExplicitly = false } = params;
    if (
      !allowWeakOrUnknownRiskExplicitly &&
      (candidate.semanticRisk === 'HIGH' || candidate.evidenceStrength === 'WEAK_EVIDENCE')
    ) {
      return {
        applied: false,
        rejectionReason: 'Candidate has weak evidence or high semantic risk and requires explicit approval.',
        document,
        updatedCandidate: candidate,
      };
    }

    if (candidate.tokenIds.length === 0) {
      return {
        applied: false,
        rejectionReason: 'Candidate targets no transcript tokens.',
        document,
        updatedCandidate: candidate,
      };
    }

    this.history.push({
      candidateId: candidate.candidateId,
      previousTokens: document.tokens.map((t) => ({ ...t })),
    });

    const targetIds = new Set(candidate.tokenIds);
    let insertedProposed = false;
    const nextTokens = document.tokens.map((tok) => {
      if (!targetIds.has(tok.tokenId)) return tok;
      if (candidate.category === 'PUNCTUATION_ONLY') {
        return {
          ...tok,
          readableText: `${tok.readableText}${candidate.proposedText}`,
        };
      }
      if (!insertedProposed) {
        insertedProposed = true;
        return {
          ...tok,
          readableText: candidate.proposedText,
        };
      }
      // For multi-token merges (e.g. "می خواهم" -> "می‌خواهم"), collapse subsequent token readableText
      return {
        ...tok,
        readableText: '',
      };
    });

    const nextDoc: PersianTranscriptDocument = {
      ...document,
      version: document.version + 1,
      tokens: nextTokens,
    };

    return {
      applied: true,
      document: nextDoc,
      updatedCandidate: {
        ...candidate,
        status: 'ACCEPTED',
      },
    };
  }

  public revertCandidateById(
    document: PersianTranscriptDocument,
    candidateId: string,
  ): {
    readonly reverted: boolean;
    readonly document: PersianTranscriptDocument;
    readonly restoredTokens: PersianTranscriptToken[];
  } {
    const idx = this.history.findIndex((h) => h.candidateId === candidateId);
    if (idx < 0) {
      return {
        reverted: false,
        document,
        restoredTokens: [],
      };
    }
    const entry = this.history[idx];
    this.history.splice(idx, 1);

    const restoredTokens = entry.previousTokens.map((t) => ({ ...t }));
    return {
      reverted: true,
      document: {
        ...document,
        version: document.version + 1,
        tokens: restoredTokens,
      },
      restoredTokens,
    };
  }
}
