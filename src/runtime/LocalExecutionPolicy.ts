export const AVAPARDAZ_LOCAL_EXECUTION_POLICY = {
  localOnlyEnforced: true,
  allowCloudAsrFallback: false,
  requireIntegrityVerifiedWeights: true,
} as const;

export class LocalAsrPolicyError extends Error {
  public readonly code: string;
  public constructor(code: string, message: string) {
    super(message);
    this.name = 'LocalAsrPolicyError';
    this.code = code;
  }
}

export interface LocalAsrReadinessAssessment {
  ready: boolean;
  code: string;
  titleFa: string;
  messageFa: string;
  reasonEn: string;
}

export function evaluateLocalAsrExecutionReadiness(params: {
  hasInstalledModelWeights: boolean;
  hasVerifiedInferenceEngine: boolean;
  requestedCloudMode?: boolean;
}): LocalAsrReadinessAssessment {
  if (params.requestedCloudMode) {
    return {
      ready: false,
      code: 'CLOUD_ASR_BLOCKED_BY_LOCAL_POLICY',
      titleFa: 'پردازش ابری غیرفعال است (حالت ۱۰۰٪ محلی)',
      messageFa:
        'طبق سیاست محرمانگی آواپرداز، ارسال صدا به سرور ابری غیرفعال است. لطفاً به حالت اجرای محلی (LOCAL) بازگردید.',
      reasonEn: 'Cloud ASR is disabled by AVAPARDAZ local-only privacy policy.',
    };
  }
  if (!params.hasVerifiedInferenceEngine) {
    return {
      ready: false,
      code: 'RUNTIME_UNAVAILABLE',
      titleFa: 'موتور استنتاج محلی آماده نیست',
      messageFa: 'موتور محلی ONNX یا سرویس Companion در دسترس نیست.',
      reasonEn: 'Local ASR inference engine is unavailable.',
    };
  }
  if (!params.hasInstalledModelWeights) {
    return {
      ready: false,
      code: 'MODEL_NOT_INSTALLED',
      titleFa: 'مدل گفتار فارسی نصب نشده است',
      messageFa: 'برای تبدیل صوت به متن به‌صورت آفلاین، ابتدا مدل محلی را نصب یا متصل کنید.',
      reasonEn: 'No verified local ASR model weights installed.',
    };
  }
  return {
    ready: true,
    code: 'READY',
    titleFa: 'آماده پردازش محلی',
    messageFa: 'موتور محلی و وزن‌های تأییدشده آماده هستند.',
    reasonEn: 'Local ASR runtime and model weights are ready.',
  };
}
