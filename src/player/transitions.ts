import type { EqualizerSettings, SoundSettings } from '../types/index.ts';

export type GainCurveMode = 'linear' | 'equal-power-in' | 'equal-power-out';

export interface GainEnvelope {
  startTime: number;
  duration: number;
  startGain: number;
  endGain: number;
  curve: GainCurveMode;
}

export interface TransitionWindow {
  mode: 'crossfade' | 'gapless' | 'none';
  wallDuration: number;
  wallRemaining: number;
  effectiveCrossfade: number;
  shouldPreload: boolean;
  shouldTriggerCrossfade: boolean;
  fadeDuration: number;
  shouldScheduleGapless: boolean;
}

export interface SoundDspTargets {
  stereoMatrix: {
    lDirect: number;
    rDirect: number;
    lCross: number;
    rCross: number;
  };
  preampLinear: number;
  bassGainDb: number;
  eq5GainsDb: number[];
  eq10GainsDb: number[];
  reverb: {
    active: boolean;
    cutoffHz: number;
    dryGain: number;
    wetGain: number;
  };
  normalization: {
    enabled: boolean;
    dryBypassGain: number;
    compressedActiveGain: number;
    thresholdDb: number;
    kneeDb: number;
    ratio: number;
    attackSec: number;
    releaseSec: number;
    makeupGain: number;
  };
  balancePan: number;
}

export const clampGain = (gain: number): number =>
  Math.max(0, Math.min(1, Number.isFinite(gain) ? gain : 0));

export const clampNumber = (value: number, min: number, max: number, fallback = min): number =>
  Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : fallback;

export const clampPlaybackSpeed = (speed: number): number =>
  clampNumber(speed || 1, 0.5, 2, 1);

/**
 * محاسبه طول مؤثر Crossfade متناسب با مدت واقعی آهنگ (با در نظر گرفتن سرعت پخش).
 * برای آهنگ‌های کوتاه‌تر از ۲.۵ ثانیه خاموش می‌ماند، و برای آهنگ‌های متوسط به‌جای حذف کامل،
 * به‌صورت هوشمند در بازه ایمن محدود می‌شود تا بیش از نیمی از قطعه هم‌پوشانی نداشته باشد.
 */
export const computeEffectiveCrossfadeSeconds = (
  wallDurationSeconds: number,
  configuredCrossfadeSeconds: number
): number => {
  if (
    !Number.isFinite(wallDurationSeconds) ||
    !Number.isFinite(configuredCrossfadeSeconds) ||
    configuredCrossfadeSeconds <= 0 ||
    wallDurationSeconds <= 2.5
  ) {
    return 0;
  }
  const maxSafeFade = Math.max(0.5, (wallDurationSeconds - 1.2) / 2);
  return Math.min(configuredCrossfadeSeconds, maxSafeFade);
};

/**
 * تصمیم‌گیری دقیق زمان پیش‌بارگذاری، شروع Crossfade یا آماده‌سازی Gapless
 * بر اساس زمان واقعی باقی‌مانده (Wall-clock Remaining) با لحاظ کردن playbackSpeed.
 */
export const computeTransitionWindow = (params: {
  currentTime: number;
  duration: number;
  playbackSpeed: number;
  crossfadeSeconds: number;
  gaplessPlayback: boolean;
}): TransitionWindow => {
  const speed = clampPlaybackSpeed(params.playbackSpeed);
  if (!Number.isFinite(params.duration) || params.duration <= 0) {
    return {
      mode: 'none',
      wallDuration: 0,
      wallRemaining: 0,
      effectiveCrossfade: 0,
      shouldPreload: false,
      shouldTriggerCrossfade: false,
      fadeDuration: 0,
      shouldScheduleGapless: false,
    };
  }

  const safeNow = clampNumber(params.currentTime, 0, params.duration, 0);
  const wallDuration = params.duration / speed;
  const wallRemaining = Math.max(0, (params.duration - safeNow) / speed);
  const configuredCrossfade = Math.max(0, Number.isFinite(params.crossfadeSeconds) ? params.crossfadeSeconds : 0);
  const effectiveCrossfade = computeEffectiveCrossfadeSeconds(wallDuration, configuredCrossfade);

  if (effectiveCrossfade > 0) {
    const preloadLead = Math.max(effectiveCrossfade + 5, 8);
    const shouldPreload = wallRemaining > 0.15 && wallRemaining <= preloadLead;
    const shouldTriggerCrossfade = wallRemaining > 0.15 && wallRemaining <= effectiveCrossfade;
    const fadeDuration = Math.max(0.25, Math.min(effectiveCrossfade, wallRemaining - 0.08));

    return {
      mode: 'crossfade',
      wallDuration,
      wallRemaining,
      effectiveCrossfade,
      shouldPreload,
      shouldTriggerCrossfade,
      fadeDuration,
      shouldScheduleGapless: false,
    };
  }

  if (params.gaplessPlayback && wallDuration > 1.5) {
    return {
      mode: 'gapless',
      wallDuration,
      wallRemaining,
      effectiveCrossfade: 0,
      shouldPreload: wallRemaining > 0.1 && wallRemaining <= 6,
      shouldTriggerCrossfade: false,
      fadeDuration: 0,
      shouldScheduleGapless: wallRemaining > 0.02 && wallRemaining <= 0.35,
    };
  }

  return {
    mode: 'none',
    wallDuration,
    wallRemaining,
    effectiveCrossfade: 0,
    shouldPreload: false,
    shouldTriggerCrossfade: false,
    fadeDuration: 0,
    shouldScheduleGapless: false,
  };
};

/**
 * محاسبه مقدار گین واقعی یک دک در لحظه `timeSeconds` با در نظر گرفتن انولوپ زمان‌بندی‌شده
 * تا تغییر سریع گین (قبل از تیک بعدی رندر Web Audio) باعث پرش یا لغو Fade-in نشود.
 */
export const evaluateEnvelopeGain = (envelope: GainEnvelope, timeSeconds: number): number => {
  if (!Number.isFinite(timeSeconds) || timeSeconds <= envelope.startTime) {
    return clampGain(envelope.startGain);
  }
  if (envelope.duration <= 0 || timeSeconds >= envelope.startTime + envelope.duration) {
    return clampGain(envelope.endGain);
  }
  const progress = Math.max(0, Math.min(1, (timeSeconds - envelope.startTime) / envelope.duration));
  const delta = envelope.endGain - envelope.startGain;

  let weight: number;
  if (envelope.curve === 'equal-power-in') {
    weight = Math.sin(progress * Math.PI * 0.5);
  } else if (envelope.curve === 'equal-power-out') {
    weight = 1 - Math.cos(progress * Math.PI * 0.5);
  } else {
    weight = progress;
  }

  return clampGain(envelope.startGain + delta * weight);
};

/**
 * ساخت منحنی Equal-Power (سینوس/کسینوس) برای Crossfade بدون افت صدا در میانه انتقال.
 */
export const buildEqualPowerCurve = (
  fromGain: number,
  toGain: number,
  direction: 'in' | 'out',
  steps = 64
): Float32Array<ArrayBuffer> => {
  const count = Math.max(2, Math.floor(steps));
  const curve = new Float32Array(count);
  const start = clampGain(fromGain);
  const end = clampGain(toGain);

  for (let i = 0; i < count; i++) {
    const t = i / (count - 1);
    const weight =
      direction === 'in'
        ? Math.sin(t * Math.PI * 0.5)
        : 1 - Math.cos(t * Math.PI * 0.5);
    curve[i] = clampGain(start + (end - start) * weight);
  }
  curve[0] = start;
  curve[count - 1] = end;
  return curve;
};

/**
 * محاسبه تمام مقادیر هدف زنجیره DSP صدا (Mono، Surround، Pre-Amp، EQ، Reverb، Normalization، Balance)
 */
export const computeSoundDspTargets = (
  eq: EqualizerSettings,
  snd: SoundSettings
): SoundDspTargets => {
  const mono = Boolean(snd.monoAudio);

  // در حالت مونو هر دو کانال چپ و راست دقیقاً مجموع متعادل (0.5L + 0.5R) دریافت می‌کنند
  // تا کانال راست به هیچ وجه قطع نشود.
  let stereoMatrix: SoundDspTargets['stereoMatrix'];
  if (mono) {
    stereoMatrix = {
      lDirect: 0.5,
      rDirect: 0.5,
      lCross: 0.5,
      rCross: 0.5,
    };
  } else {
    const w = (clampNumber(snd.spatialSurround, 0, 100, 0) / 100) * 0.45;
    const headroomNorm = w > 0 ? 1 / (1 + w * 0.25) : 1;
    stereoMatrix = {
      lDirect: (1 + w) * headroomNorm,
      rDirect: (1 + w) * headroomNorm,
      lCross: -w * headroomNorm,
      rCross: -w * headroomNorm,
    };
  }

  const preampDb = clampNumber(snd.preampDb, -12, 12, 0);
  const preampLinear = Math.pow(10, preampDb / 20);
  const bassGainDb = eq.enabled ? clampNumber(eq.bassBoost, 0, 12, 0) : 0;

  const use10 = snd.eqMode === '10band';
  const eq5GainsDb = Array.from({ length: 5 }, (_, idx) =>
    eq.enabled && !use10 ? clampNumber(eq.bands[idx] ?? 0, -12, 12, 0) : 0
  );
  const eq10GainsDb = Array.from({ length: 10 }, (_, idx) =>
    eq.enabled && use10 ? clampNumber(snd.bands10[idx] ?? 0, -12, 12, 0) : 0
  );

  const rawMix = clampNumber(snd.reverbMix, 0, 1, 0);
  const reverbActive = snd.reverbRoom !== 'off' && rawMix > 0;
  const cutoffHz =
    snd.reverbRoom === 'studio' ? 7200 : snd.reverbRoom === 'hall' ? 4600 : 3100;

  const normEnabled = Boolean(snd.volumeNormalization);

  return {
    stereoMatrix,
    preampLinear,
    bassGainDb,
    eq5GainsDb,
    eq10GainsDb,
    reverb: {
      active: reverbActive,
      cutoffHz,
      dryGain: reverbActive ? 1 - rawMix * 0.32 : 1,
      wetGain: reverbActive ? rawMix * 0.72 : 0,
    },
    normalization: normEnabled
      ? {
          enabled: true,
          dryBypassGain: 0,
          compressedActiveGain: 1,
          thresholdDb: -18,
          kneeDb: 16,
          ratio: 3.5,
          attackSec: 0.008,
          releaseSec: 0.22,
          makeupGain: 1.65,
        }
      : {
          enabled: false,
          dryBypassGain: 1,
          compressedActiveGain: 0,
          thresholdDb: 0,
          kneeDb: 0,
          ratio: 1,
          attackSec: 0.008,
          releaseSec: 0.22,
          makeupGain: 1,
        },
    balancePan: mono ? 0 : clampNumber(snd.stereoBalance, -1, 1, 0),
  };
};
