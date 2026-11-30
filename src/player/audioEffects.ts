import type {
  EqualizerPreset,
  EqualizerSettings,
  ReverbRoom,
  SoundSettings,
} from '../types/index.ts';
import {
  buildEqualPowerCurve,
  clampGain,
  computeSoundDspTargets,
  evaluateEnvelopeGain,
  type GainCurveMode,
  type GainEnvelope,
} from './transitions.ts';

/** ۵ باند فرکانسی استاندارد اکولایزر */
export const EQ_FREQUENCIES = [60, 230, 910, 3600, 14000] as const;
export const EQ_BAND_LABELS = ['60Hz', '230Hz', '910Hz', '3.6kHz', '14kHz'] as const;

/** ۱۰ باند فرکانسی حرفه‌ای اکولایزر (یک اکتاو کامل ISO) */
export const EQ10_FREQUENCIES = [
  31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000,
] as const;
export const EQ10_BAND_LABELS = [
  '31Hz',
  '62Hz',
  '125Hz',
  '250Hz',
  '500Hz',
  '1kHz',
  '2kHz',
  '4kHz',
  '8kHz',
  '16kHz',
] as const;

/** پریست‌های استاندارد ۵ بانده اکولایزر */
export const EQ_PRESETS: Record<EqualizerPreset, { bands: number[]; bassBoost: number }> = {
  flat: { bands: [0, 0, 0, 0, 0], bassBoost: 0 },
  bassBoost: { bands: [6, 4, 1, 0, 0], bassBoost: 8 },
  pop: { bands: [-1, 2, 4, 3, -1], bassBoost: 2 },
  rock: { bands: [5, 3, -1, 3, 5], bassBoost: 4 },
  jazz: { bands: [3, 2, -1, 2, 3], bassBoost: 1 },
  vocal: { bands: [-2, 0, 4, 3, 1], bassBoost: 0 },
  electronic: { bands: [6, 4, 0, 2, 5], bassBoost: 6 },
  custom: { bands: [0, 0, 0, 0, 0], bassBoost: 0 },
};

/** پریست‌های ۱۰ بانده متناظر */
export const EQ10_PRESETS: Record<EqualizerPreset, number[]> = {
  flat: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  bassBoost: [7, 6, 4, 2, 1, 0, 0, 0, 0, 0],
  pop: [-2, -1, 1, 3, 4, 4, 2, 1, -1, -1],
  rock: [5, 4, 2, 1, -1, -1, 2, 4, 5, 5],
  jazz: [4, 3, 1, 2, -1, -1, 0, 2, 3, 4],
  vocal: [-3, -2, -1, 1, 3, 5, 4, 3, 1, 0],
  electronic: [6, 5, 3, 0, -1, 1, 2, 4, 5, 6],
  custom: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
};

/** مقادیر پیش‌فرض اکولایزر */
export const DEFAULT_EQ_SETTINGS: EqualizerSettings = {
  enabled: true,
  preset: 'flat',
  bands: [0, 0, 0, 0, 0],
  bassBoost: 0,
};

/** مقادیر پیش‌فرض تنظیمات جامع صدا */
export const DEFAULT_SOUND_SETTINGS: SoundSettings = {
  crossfadeSeconds: 0,
  fadeOnPlayPause: true,
  gaplessPlayback: true,
  playbackSpeed: 1,
  preservePitch: true,
  reverbRoom: 'off',
  reverbMix: 0.28,
  spatialSurround: 0,
  volumeNormalization: false,
  stereoBalance: 0,
  monoAudio: false,
  preampDb: 0,
  maxVolumeLimit: 100,
  eqMode: '5band',
  bands10: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  outputProfile: 'default',
  profilePresets: {},
  liveVisualizer: true,
};

interface AttachedDeck {
  source: MediaElementAudioSourceNode;
  deckGain: GainNode;
  envelope: GainEnvelope;
}

export interface SetDeckGainOptions {
  startGain?: number;
  curve?: GainCurveMode;
}

/**
 * مدیر افکت‌های صوتی و اکولایزر تحت وب با استفاده از Web Audio API
 * پشتیبانی هم‌زمان از دو دک پخش (برای Crossfade و Gapless)، اکولایزر ۵/۱۰ بانده،
 * نرمال‌سازی صدا با بایپس واقعی، ریورب آکوستیک، صدای سه‌بعدی، مونو متعادل دوکاناله، بالانس استریو و آنالایزر زنده
 */
export class AudioEffectsManager {
  private audioCtx: AudioContext | null = null;
  private decks = new Map<HTMLAudioElement, AttachedDeck>();
  private fallbackGains = new Map<HTMLAudioElement, number>();
  private fallbackTimers = new Map<HTMLAudioElement, ReturnType<typeof setInterval>>();

  private masterBus: GainNode | null = null;
  private stereoRouter: GainNode | null = null;
  private preampNode: GainNode | null = null;
  private bassFilter: BiquadFilterNode | null = null;
  private bandFilters5: BiquadFilterNode[] = [];
  private bandFilters10: BiquadFilterNode[] = [];

  // شبکه ماتریس استریو (هم برای Surround و هم برای جمع متعادل مونو L+R در هر دو کانال)
  private spatialSplitter: ChannelSplitterNode | null = null;
  private spatialMerger: ChannelMergerNode | null = null;
  private lDirectGain: GainNode | null = null;
  private rDirectGain: GainNode | null = null;
  private lCrossGain: GainNode | null = null;
  private rCrossGain: GainNode | null = null;

  // شبکه ریورب (Convolver + Dry/Wet + Warm Lowpass)
  private dryGain: GainNode | null = null;
  private wetGain: GainNode | null = null;
  private reverbToneFilter: BiquadFilterNode | null = null;
  private convolver: ConvolverNode | null = null;
  private reverbBuffers = new Map<ReverbRoom, AudioBuffer>();
  private activeReverbRoom: ReverbRoom = 'off';

  // باس پس از ریورب + بایپس موازی کمپرسور نرمال‌سازی + بالانس استریو + آنالایزر
  private postReverbBus: GainNode | null = null;
  private normBypassGain: GainNode | null = null;
  private normActiveGain: GainNode | null = null;
  private compressor: DynamicsCompressorNode | null = null;
  private normMakeupGain: GainNode | null = null;
  private balancePanner: StereoPannerNode | null = null;
  private analyser: AnalyserNode | null = null;
  private masterVolumeGain: GainNode | null = null;

  private currentMasterVolume = 1;
  private currentEqSettings: EqualizerSettings = { ...DEFAULT_EQ_SETTINGS };
  private currentSoundSettings: SoundSettings = { ...DEFAULT_SOUND_SETTINGS };

  /** ساخت زنجیره مشترک DSP روی AudioContext */
  private ensureGraph(): boolean {
    if (this.masterBus && this.audioCtx) return true;

    const host = globalThis as unknown as {
      AudioContext?: typeof AudioContext;
      webkitAudioContext?: typeof AudioContext;
    };
    const AudioContextClass = host.AudioContext || host.webkitAudioContext;
    if (!AudioContextClass) return false;

    if (!this.audioCtx) {
      this.audioCtx = new AudioContextClass();
    }
    const ctx = this.audioCtx;

    this.masterBus = ctx.createGain();
    this.stereoRouter = ctx.createGain();
    // تضمین خروجی دوکاناله واقعی قبل از ChannelSplitter تا حتی ترک‌های تک‌کاناله نیز روی هر دو کانال پخش شوند
    this.stereoRouter.channelCount = 2;
    this.stereoRouter.channelCountMode = 'explicit';
    this.stereoRouter.channelInterpretation = 'speakers';

    this.preampNode = ctx.createGain();

    this.bassFilter = ctx.createBiquadFilter();
    this.bassFilter.type = 'lowshelf';
    this.bassFilter.frequency.value = 80;

    this.bandFilters5 = EQ_FREQUENCIES.map((freq, index) => {
      const filter = ctx.createBiquadFilter();
      if (index === 0) filter.type = 'lowshelf';
      else if (index === EQ_FREQUENCIES.length - 1) filter.type = 'highshelf';
      else {
        filter.type = 'peaking';
        filter.Q.value = 1.4;
      }
      filter.frequency.value = freq;
      return filter;
    });

    this.bandFilters10 = EQ10_FREQUENCIES.map((freq, index) => {
      const filter = ctx.createBiquadFilter();
      if (index === 0) filter.type = 'lowshelf';
      else if (index === EQ10_FREQUENCIES.length - 1) filter.type = 'highshelf';
      else {
        filter.type = 'peaking';
        filter.Q.value = 1.41;
      }
      filter.frequency.value = freq;
      return filter;
    });

    // ماتریس استریو
    this.spatialSplitter = ctx.createChannelSplitter(2);
    this.spatialMerger = ctx.createChannelMerger(2);
    this.lDirectGain = ctx.createGain();
    this.rDirectGain = ctx.createGain();
    this.lCrossGain = ctx.createGain();
    this.rCrossGain = ctx.createGain();

    // شبکه ریورب
    this.dryGain = ctx.createGain();
    this.wetGain = ctx.createGain();
    this.reverbToneFilter = ctx.createBiquadFilter();
    this.reverbToneFilter.type = 'lowpass';
    this.reverbToneFilter.frequency.value = 4800;
    this.convolver = ctx.createConvolver();

    // نرمال‌ساز با بایپس موازی شفاف + بالانس + آنالایزر
    this.postReverbBus = ctx.createGain();
    this.normBypassGain = ctx.createGain();
    this.normActiveGain = ctx.createGain();
    this.compressor = ctx.createDynamicsCompressor();
    this.normMakeupGain = ctx.createGain();
    this.balancePanner = ctx.createStereoPanner();
    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 512;
    this.analyser.minDecibels = -86;
    this.analyser.maxDecibels = -18;
    this.analyser.smoothingTimeConstant = 0.36;

    this.masterVolumeGain = ctx.createGain();
    this.masterVolumeGain.gain.value = this.currentMasterVolume;

    // اتصال زنجیره: masterBus -> stereoRouter -> preampNode -> bassFilter -> EQ5 -> EQ10
    let lastNode: AudioNode = this.masterBus;
    lastNode.connect(this.stereoRouter);
    lastNode = this.stereoRouter;

    lastNode.connect(this.preampNode);
    lastNode = this.preampNode;

    lastNode.connect(this.bassFilter);
    lastNode = this.bassFilter;

    for (const f of this.bandFilters5) {
      lastNode.connect(f);
      lastNode = f;
    }
    for (const f of this.bandFilters10) {
      lastNode.connect(f);
      lastNode = f;
    }

    // Spatial / Mono Stereo Matrix:
    // L_out = lDirectGain * L + rCrossGain * R
    // R_out = rDirectGain * R + lCrossGain * L
    lastNode.connect(this.spatialSplitter);
    this.spatialSplitter.connect(this.lDirectGain, 0);
    this.spatialSplitter.connect(this.rCrossGain, 1);
    this.spatialSplitter.connect(this.rDirectGain, 1);
    this.spatialSplitter.connect(this.lCrossGain, 0);

    this.lDirectGain.connect(this.spatialMerger, 0, 0);
    this.rCrossGain.connect(this.spatialMerger, 0, 0);
    this.rDirectGain.connect(this.spatialMerger, 0, 1);
    this.lCrossGain.connect(this.spatialMerger, 0, 1);

    // Dry / Wet Reverb -> postReverbBus
    this.spatialMerger.connect(this.dryGain);
    this.spatialMerger.connect(this.convolver);
    this.convolver.connect(this.reverbToneFilter);
    this.reverbToneFilter.connect(this.wetGain);

    this.dryGain.connect(this.postReverbBus);
    this.wetGain.connect(this.postReverbBus);

    // مسیر موازی Normalization vs Clean Bypass
    this.postReverbBus.connect(this.normBypassGain);
    this.normBypassGain.connect(this.balancePanner);

    this.postReverbBus.connect(this.compressor);
    this.compressor.connect(this.normMakeupGain);
    this.normMakeupGain.connect(this.normActiveGain);
    this.normActiveGain.connect(this.balancePanner);

    this.balancePanner.connect(this.analyser);
    this.analyser.connect(this.masterVolumeGain);
    this.masterVolumeGain.connect(ctx.destination);

    this.syncGraphValues();
    return true;
  }

  /** تولید Impulse Response استریو برای شبیه‌سازی فضای اتاق/سالن/کلیسا */
  private getImpulseBuffer(room: ReverbRoom): AudioBuffer | null {
    if (!this.audioCtx || room === 'off') return null;
    const cached = this.reverbBuffers.get(room);
    if (cached) return cached;

    const sampleRate = this.audioCtx.sampleRate;
    const duration = room === 'studio' ? 0.55 : room === 'hall' ? 1.55 : 2.85;
    const decay = room === 'studio' ? 3.2 : room === 'hall' ? 2.4 : 1.9;
    const length = Math.floor(sampleRate * duration);
    const impulse = this.audioCtx.createBuffer(2, length, sampleRate);

    for (let ch = 0; ch < 2; ch++) {
      const channelData = impulse.getChannelData(ch);
      for (let i = 0; i < length; i++) {
        const progress = i / length;
        const env = Math.pow(1 - progress, decay) * Math.min(1, i / (sampleRate * 0.012));
        channelData[i] = (Math.random() * 2 - 1) * env * 0.55;
      }
    }

    this.reverbBuffers.set(room, impulse);
    return impulse;
  }

  private clearFallbackTimer(audio: HTMLAudioElement) {
    const timer = this.fallbackTimers.get(audio);
    if (timer !== undefined) {
      clearInterval(timer);
      this.fallbackTimers.delete(audio);
    }
  }

  private applyFallbackElementGain(audio: HTMLAudioElement, gain: number) {
    const clamped = clampGain(gain);
    this.fallbackGains.set(audio, clamped);
    audio.volume = clampGain(clamped * this.currentMasterVolume);
  }

  /**
   * اتصال یک المان صوتی (دک A یا B) به زنجیره مشترک افکت‌ها
   */
  public attach(audio: HTMLAudioElement) {
    if (this.decks.has(audio)) return;
    try {
      if (!this.ensureGraph() || !this.audioCtx || !this.masterBus) return;
      this.clearFallbackTimer(audio);
      audio.volume = 1;
      const source = this.audioCtx.createMediaElementSource(audio);
      const deckGain = this.audioCtx.createGain();
      const now = this.audioCtx.currentTime;
      deckGain.gain.value = 1;
      source.connect(deckGain);
      deckGain.connect(this.masterBus);
      this.decks.set(audio, {
        source,
        deckGain,
        envelope: {
          startTime: now,
          duration: 0,
          startGain: 1,
          endGain: 1,
          curve: 'linear',
        },
      });
    } catch (err) {
      console.warn('[AudioEffects] اتصال به Web Audio API ناموفق بود:', err);
    }
  }

  public isDeckAttached(audio: HTMLAudioElement | null): boolean {
    return Boolean(audio && this.decks.has(audio));
  }

  /** تنظیم نرم حجم خروجی اصلی با ضدخش (De-zippering) بدون دستکاری پله‌ای audio.volume */
  public setMasterVolume(volume: number) {
    const clamped = Math.max(0, Math.min(1, Number.isFinite(volume) ? volume : 1));
    this.currentMasterVolume = clamped;
    for (const [audio, gain] of this.fallbackGains.entries()) {
      if (!this.decks.has(audio)) {
        audio.volume = clampGain(gain * clamped);
      }
    }
    if (!this.audioCtx || !this.masterVolumeGain) return;
    const now = this.audioCtx.currentTime;
    this.masterVolumeGain.gain.setTargetAtTime(clamped, now, 0.018);
  }

  /** فعال‌سازی مجدد کانتکست صوتی در صورت معلق شدن توسط مرورگر */
  public async resumeContext(): Promise<void> {
    if (this.audioCtx && this.audioCtx.state === 'suspended') {
      try {
        await this.audioCtx.resume();
      } catch {
        // ignore autoplay suspension until next user gesture
      }
    }
  }

  /** لغو رمپ‌های گین قبلی روی یک دک و تثبیت مقدار لحظه‌ای */
  public cancelDeckFade(audio: HTMLAudioElement) {
    this.clearFallbackTimer(audio);
    const deck = this.decks.get(audio);
    if (!deck || !this.audioCtx) return;
    const now = this.audioCtx.currentTime;
    const heldGain = evaluateEnvelopeGain(deck.envelope, now);
    deck.deckGain.gain.cancelScheduledValues(now);
    deck.deckGain.gain.setValueAtTime(heldGain, now);
    deck.envelope = {
      startTime: now,
      duration: 0,
      startGain: heldGain,
      endGain: heldGain,
      curve: 'linear',
    };
  }

  /** دریافت گین واقعی لحظه‌ای یک دک (با ارزیابی دقیق انولوپ حتی قبل از تیک بعدی رندر Web Audio) */
  public getDeckGainValue(audio: HTMLAudioElement): number {
    const deck = this.decks.get(audio);
    if (!deck) {
      return this.fallbackGains.get(audio) ?? clampGain(audio.volume);
    }
    if (!this.audioCtx) return deck.envelope.endGain;
    return evaluateEnvelopeGain(deck.envelope, this.audioCtx.currentTime);
  }

  /**
   * تنظیم یا رمپ نرم گین یک دک (برای Crossfade، Equal-Power و Fade Play/Pause)
   */
  public setDeckGain(
    audio: HTMLAudioElement,
    targetGain: number,
    rampSeconds: number = 0,
    options?: SetDeckGainOptions
  ) {
    const clampedTarget = clampGain(targetGain);
    const duration = Math.max(0, Number.isFinite(rampSeconds) ? rampSeconds : 0);
    const deck = this.decks.get(audio);

    if (!deck || !this.audioCtx) {
      this.clearFallbackTimer(audio);
      const start =
        options?.startGain !== undefined
          ? clampGain(options.startGain)
          : this.fallbackGains.get(audio) ?? clampGain(audio.volume);
      if (duration <= 0.01) {
        this.applyFallbackElementGain(audio, clampedTarget);
        return;
      }
      this.applyFallbackElementGain(audio, start);
      const startedAt = Date.now();
      const durMs = duration * 1000;
      const timer = setInterval(() => {
        const elapsed = Date.now() - startedAt;
        const progress = Math.min(1, elapsed / durMs);
        const curve = options?.curve ?? 'linear';
        const val = evaluateEnvelopeGain(
          { startTime: 0, duration: 1, startGain: start, endGain: clampedTarget, curve },
          progress
        );
        this.applyFallbackElementGain(audio, val);
        if (progress >= 1) {
          this.clearFallbackTimer(audio);
        }
      }, 20);
      this.fallbackTimers.set(audio, timer);
      return;
    }

    const now = this.audioCtx.currentTime;
    const param = deck.deckGain.gain;
    const startGain =
      options?.startGain !== undefined
        ? clampGain(options.startGain)
        : evaluateEnvelopeGain(deck.envelope, now);

    param.cancelScheduledValues(now);

    if (duration <= 0.004) {
      param.setValueAtTime(clampedTarget, now);
      deck.envelope = {
        startTime: now,
        duration: 0,
        startGain: clampedTarget,
        endGain: clampedTarget,
        curve: 'linear',
      };
      return;
    }

    const curveMode: GainCurveMode = options?.curve ?? 'linear';
    param.setValueAtTime(startGain, now);

    if (
      (curveMode === 'equal-power-in' || curveMode === 'equal-power-out') &&
      typeof param.setValueCurveAtTime === 'function'
    ) {
      try {
        const direction = curveMode === 'equal-power-in' ? 'in' : 'out';
        const values = buildEqualPowerCurve(startGain, clampedTarget, direction, 64);
        param.setValueCurveAtTime(values, now, duration);
        deck.envelope = {
          startTime: now,
          duration,
          startGain,
          endGain: clampedTarget,
          curve: curveMode,
        };
        return;
      } catch {
        // Fallback به رمپ خطی در صورت پشتیبانی‌نشدن یا تداخل تایم در وب‌ویو
      }
    }

    param.linearRampToValueAtTime(clampedTarget, now + duration);
    deck.envelope = {
      startTime: now,
      duration,
      startGain,
      endGain: clampedTarget,
      curve: 'linear',
    };
  }

  /**
   * اجرای هم‌زمان Crossfade با منحنی Equal-Power روی دو دک خروجی و ورودی
   */
  public crossfadeDecks(
    outgoing: HTMLAudioElement | null,
    incoming: HTMLAudioElement | null,
    durationSeconds: number
  ) {
    const dur = Math.max(0.05, Number.isFinite(durationSeconds) ? durationSeconds : 0.4);
    if (outgoing) {
      this.setDeckGain(outgoing, 0, dur, { curve: 'equal-power-out' });
    }
    if (incoming) {
      const currentIncoming = this.getDeckGainValue(incoming);
      this.setDeckGain(incoming, 1, dur, {
        startGain: currentIncoming < 0.05 ? currentIncoming : 0.0001,
        curve: 'equal-power-in',
      });
    }
  }

  /** همگام‌سازی تمام پارامترهای گراف صوتی با استیت فعلی */
  private syncGraphValues() {
    if (!this.audioCtx) return;
    const now = this.audioCtx.currentTime;
    const targets = computeSoundDspTargets(this.currentEqSettings, this.currentSoundSettings);

    // 1. Pre-Amp
    if (this.preampNode) {
      this.preampNode.gain.setTargetAtTime(targets.preampLinear, now, 0.02);
    }

    // 2. Bass Boost & 5-band / 10-band EQ
    if (this.bassFilter) {
      this.bassFilter.gain.setTargetAtTime(targets.bassGainDb, now, 0.02);
    }

    this.bandFilters5.forEach((filter, idx) => {
      filter.gain.setTargetAtTime(targets.eq5GainsDb[idx] ?? 0, now, 0.02);
    });
    this.bandFilters10.forEach((filter, idx) => {
      filter.gain.setTargetAtTime(targets.eq10GainsDb[idx] ?? 0, now, 0.02);
    });

    // 3. Stereo Matrix (Spatial Surround / Balanced Dual-Channel Mono)
    if (
      this.lDirectGain &&
      this.rDirectGain &&
      this.lCrossGain &&
      this.rCrossGain
    ) {
      this.lDirectGain.gain.setTargetAtTime(targets.stereoMatrix.lDirect, now, 0.025);
      this.rDirectGain.gain.setTargetAtTime(targets.stereoMatrix.rDirect, now, 0.025);
      this.lCrossGain.gain.setTargetAtTime(targets.stereoMatrix.lCross, now, 0.025);
      this.rCrossGain.gain.setTargetAtTime(targets.stereoMatrix.rCross, now, 0.025);
    }

    // 4. Reverb Room & Mix
    if (this.convolver && this.dryGain && this.wetGain && this.reverbToneFilter) {
      if (this.currentSoundSettings.reverbRoom !== this.activeReverbRoom) {
        this.activeReverbRoom = this.currentSoundSettings.reverbRoom;
        if (this.currentSoundSettings.reverbRoom !== 'off') {
          this.convolver.buffer = this.getImpulseBuffer(this.currentSoundSettings.reverbRoom);
        }
      }
      this.reverbToneFilter.frequency.setTargetAtTime(targets.reverb.cutoffHz, now, 0.03);
      this.dryGain.gain.setTargetAtTime(targets.reverb.dryGain, now, 0.025);
      this.wetGain.gain.setTargetAtTime(targets.reverb.wetGain, now, 0.025);
    }

    // 5. Volume Normalization with True Dry Bypass
    if (this.compressor && this.normMakeupGain && this.normBypassGain && this.normActiveGain) {
      this.compressor.threshold.setTargetAtTime(targets.normalization.thresholdDb, now, 0.03);
      this.compressor.knee.setTargetAtTime(targets.normalization.kneeDb, now, 0.03);
      this.compressor.ratio.setTargetAtTime(targets.normalization.ratio, now, 0.03);
      this.compressor.attack.setTargetAtTime(targets.normalization.attackSec, now, 0.03);
      this.compressor.release.setTargetAtTime(targets.normalization.releaseSec, now, 0.03);
      this.normMakeupGain.gain.setTargetAtTime(targets.normalization.makeupGain, now, 0.03);
      this.normBypassGain.gain.setTargetAtTime(targets.normalization.dryBypassGain, now, 0.02);
      this.normActiveGain.gain.setTargetAtTime(targets.normalization.compressedActiveGain, now, 0.02);
    }

    // 6. Stereo Balance
    if (this.balancePanner) {
      this.balancePanner.pan.setTargetAtTime(targets.balancePan, now, 0.02);
    }
  }

  /** اعمال تنظیمات اکولایزر */
  public applySettings(newSettings: EqualizerSettings) {
    this.currentEqSettings = { ...newSettings };
    this.syncGraphValues();
  }

  /** اعمال تنظیمات جامع صدا */
  public applySoundSettings(newSettings: SoundSettings) {
    this.currentSoundSettings = { ...newSettings };
    this.syncGraphValues();
  }

  /** دریافت داده فرکانسی لحظه‌ای برای Visualizer زنده */
  public getFrequencyData(target: Uint8Array<ArrayBuffer>): boolean {
    if (!this.analyser || !this.audioCtx || this.audioCtx.state !== 'running') {
      return false;
    }
    this.analyser.getByteFrequencyData(target);
    return true;
  }

  /** دریافت تعداد باین‌های آنالایزر */
  public getFrequencyBinCount(): number {
    return this.analyser ? this.analyser.frequencyBinCount : 256;
  }

  public getSettings(): EqualizerSettings {
    return this.currentEqSettings;
  }

  public getSoundSettings(): SoundSettings {
    return this.currentSoundSettings;
  }
}

export const audioEffects = new AudioEffectsManager();
