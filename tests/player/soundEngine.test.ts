import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildEqualPowerCurve,
  computeEffectiveCrossfadeSeconds,
  computeSoundDspTargets,
  computeTransitionWindow,
  evaluateEnvelopeGain,
} from '../../src/player/transitions.ts';
import {
  AudioEffectsManager,
  DEFAULT_EQ_SETTINGS,
  DEFAULT_SOUND_SETTINGS,
} from '../../src/player/audioEffects.ts';

class MockAudioParam {
  public value = 0;
  public calls: Array<{ method: string; args: unknown[] }> = [];

  constructor(initial = 0) {
    this.value = initial;
  }

  setValueAtTime(val: number, time: number) {
    this.calls.push({ method: 'setValueAtTime', args: [val, time] });
  }

  linearRampToValueAtTime(val: number, time: number) {
    this.calls.push({ method: 'linearRampToValueAtTime', args: [val, time] });
  }

  setTargetAtTime(val: number, time: number, tc: number) {
    this.calls.push({ method: 'setTargetAtTime', args: [val, time, tc] });
    this.value = val;
  }

  setValueCurveAtTime(values: Float32Array, time: number, duration: number) {
    this.calls.push({ method: 'setValueCurveAtTime', args: [Array.from(values), time, duration] });
  }

  cancelScheduledValues(time: number) {
    this.calls.push({ method: 'cancelScheduledValues', args: [time] });
  }
}

class MockAudioNode {
  public channelCount = 2;
  public channelCountMode = 'max';
  public channelInterpretation = 'speakers';
  public connections: AudioNode[] = [];

  connect(dest: AudioNode) {
    this.connections.push(dest);
    return dest;
  }
}

class MockGainNode extends MockAudioNode {
  public gain = new MockAudioParam(1);
}

class MockBiquadFilterNode extends MockAudioNode {
  public type = 'peaking';
  public frequency = new MockAudioParam(350);
  public Q = new MockAudioParam(1);
  public gain = new MockAudioParam(0);
}

class MockDynamicsCompressorNode extends MockAudioNode {
  public threshold = new MockAudioParam(0);
  public knee = new MockAudioParam(0);
  public ratio = new MockAudioParam(1);
  public attack = new MockAudioParam(0.003);
  public release = new MockAudioParam(0.25);
}

class MockStereoPannerNode extends MockAudioNode {
  public pan = new MockAudioParam(0);
}

class MockConvolverNode extends MockAudioNode {
  public buffer: unknown = null;
}

class MockAnalyserNode extends MockAudioNode {
  public fftSize = 512;
  public minDecibels = -86;
  public maxDecibels = -18;
  public smoothingTimeConstant = 0.36;
  public frequencyBinCount = 256;

  getByteFrequencyData(arr: Uint8Array) {
    arr.fill(42);
  }
}

class MockAudioContext {
  public currentTime = 10.0;
  public sampleRate = 48000;
  public state: AudioContextState = 'running';
  public destination = new MockAudioNode() as unknown as AudioDestinationNode;

  public gainNodes: MockGainNode[] = [];
  public filterNodes: MockBiquadFilterNode[] = [];
  public pannerNodes: MockStereoPannerNode[] = [];
  public compressorNodes: MockDynamicsCompressorNode[] = [];

  createGain() {
    const n = new MockGainNode();
    this.gainNodes.push(n);
    return n as unknown as GainNode;
  }
  createBiquadFilter() {
    const n = new MockBiquadFilterNode();
    this.filterNodes.push(n);
    return n as unknown as BiquadFilterNode;
  }
  createChannelSplitter() {
    return new MockAudioNode() as unknown as ChannelSplitterNode;
  }
  createChannelMerger() {
    return new MockAudioNode() as unknown as ChannelMergerNode;
  }
  createConvolver() {
    return new MockConvolverNode() as unknown as ConvolverNode;
  }
  createDynamicsCompressor() {
    const n = new MockDynamicsCompressorNode();
    this.compressorNodes.push(n);
    return n as unknown as DynamicsCompressorNode;
  }
  createStereoPanner() {
    const n = new MockStereoPannerNode();
    this.pannerNodes.push(n);
    return n as unknown as StereoPannerNode;
  }
  createAnalyser() {
    return new MockAnalyserNode() as unknown as AnalyserNode;
  }
  createBuffer(_channels: number, length: number, sampleRate: number) {
    const data = [new Float32Array(length), new Float32Array(length)];
    return {
      sampleRate,
      length,
      getChannelData: (ch: number) => data[ch] ?? data[0],
    } as unknown as AudioBuffer;
  }
  createMediaElementSource(_el: HTMLAudioElement) {
    return new MockAudioNode() as unknown as MediaElementAudioSourceNode;
  }
  async resume() {
    this.state = 'running';
  }
}

test('computeEffectiveCrossfadeSeconds adapts cleanly to medium tracks without silently disabling', () => {
  assert.equal(computeEffectiveCrossfadeSeconds(200, 10), 10);
  assert.equal(computeEffectiveCrossfadeSeconds(20, 12), 9.4);
  assert.equal(computeEffectiveCrossfadeSeconds(5, 12), 1.9);
  assert.equal(computeEffectiveCrossfadeSeconds(2.2, 5), 0);
  assert.equal(computeEffectiveCrossfadeSeconds(180, 0), 0);
});

test('computeTransitionWindow scales timings accurately with playbackSpeed', () => {
  // At 2.0x speed, 10 track-seconds remaining = 5 wall-clock seconds remaining
  const fastWin = computeTransitionWindow({
    currentTime: 90,
    duration: 100,
    playbackSpeed: 2.0,
    crossfadeSeconds: 6,
    gaplessPlayback: true,
  });
  assert.equal(fastWin.mode, 'crossfade');
  assert.equal(fastWin.wallDuration, 50);
  assert.equal(fastWin.wallRemaining, 5);
  assert.equal(fastWin.shouldPreload, true);
  assert.equal(fastWin.shouldTriggerCrossfade, true);
  assert.ok(fastWin.fadeDuration < 5 && fastWin.fadeDuration > 4.5);

  // At 0.5x speed, 10 track-seconds remaining = 20 wall-clock seconds remaining (not yet in 6s crossfade)
  const slowWin = computeTransitionWindow({
    currentTime: 90,
    duration: 100,
    playbackSpeed: 0.5,
    crossfadeSeconds: 6,
    gaplessPlayback: true,
  });
  assert.equal(slowWin.mode, 'crossfade');
  assert.equal(slowWin.wallRemaining, 20);
  assert.equal(slowWin.shouldPreload, false);
  assert.equal(slowWin.shouldTriggerCrossfade, false);

  // Gapless mode triggers preload <= 6s and tight handoff <= 0.35s
  const gaplessWin = computeTransitionWindow({
    currentTime: 99.8,
    duration: 100,
    playbackSpeed: 1,
    crossfadeSeconds: 0,
    gaplessPlayback: true,
  });
  assert.equal(gaplessWin.mode, 'gapless');
  assert.equal(gaplessWin.shouldPreload, true);
  assert.equal(gaplessWin.shouldScheduleGapless, true);
});

test('buildEqualPowerCurve maintains constant total acoustic energy during crossfade', () => {
  const fadeIn = buildEqualPowerCurve(0, 1, 'in', 65);
  const fadeOut = buildEqualPowerCurve(1, 0, 'out', 65);

  assert.equal(fadeIn[0], 0);
  assert.equal(fadeIn[64], 1);
  assert.equal(fadeOut[0], 1);
  assert.equal(fadeOut[64], 0);

  for (let i = 0; i < 65; i++) {
    const power = fadeIn[i] * fadeIn[i] + fadeOut[i] * fadeOut[i];
    assert.ok(Math.abs(power - 1) < 0.01, `Expected constant power ~1 at step ${i}, got ${power}`);
  }
});

test('evaluateEnvelopeGain immediately reflects zero reset before audio thread tick', () => {
  const env = {
    startTime: 10,
    duration: 0,
    startGain: 0.0001,
    endGain: 0.0001,
    curve: 'linear' as const,
  };
  assert.equal(evaluateEnvelopeGain(env, 10), 0.0001);
  assert.equal(evaluateEnvelopeGain(env, 10.0005), 0.0001);

  const rampEnv = {
    startTime: 10,
    duration: 2,
    startGain: 0,
    endGain: 1,
    curve: 'linear' as const,
  };
  assert.equal(evaluateEnvelopeGain(rampEnv, 11), 0.5);
});

test('computeSoundDspTargets calculates balanced dual-channel mono and all DSP parameters', () => {
  const monoTargets = computeSoundDspTargets(DEFAULT_EQ_SETTINGS, {
    ...DEFAULT_SOUND_SETTINGS,
    monoAudio: true,
    spatialSurround: 100,
    stereoBalance: -0.8,
  });
  // Both left and right receive 0.5L + 0.5R, pan is centered
  assert.deepEqual(monoTargets.stereoMatrix, {
    lDirect: 0.5,
    rDirect: 0.5,
    lCross: 0.5,
    rCross: 0.5,
  });
  assert.equal(monoTargets.balancePan, 0);

  const stereoWide = computeSoundDspTargets(
    { ...DEFAULT_EQ_SETTINGS, enabled: true, bands: [2, -1, 0, 3, 4], bassBoost: 6 },
    {
      ...DEFAULT_SOUND_SETTINGS,
      eqMode: '5band',
      spatialSurround: 100,
      preampDb: 6,
      volumeNormalization: true,
      reverbRoom: 'hall',
      reverbMix: 0.5,
      stereoBalance: 0.4,
    }
  );
  assert.ok(stereoWide.stereoMatrix.lDirect > 1);
  assert.ok(stereoWide.stereoMatrix.lCross < 0);
  assert.ok(Math.abs(stereoWide.preampLinear - 1.99526) < 0.01);
  assert.equal(stereoWide.bassGainDb, 6);
  assert.deepEqual(stereoWide.eq5GainsDb, [2, -1, 0, 3, 4]);
  assert.deepEqual(stereoWide.eq10GainsDb, [0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  assert.equal(stereoWide.reverb.active, true);
  assert.equal(stereoWide.reverb.cutoffHz, 4600);
  assert.equal(stereoWide.normalization.dryBypassGain, 0);
  assert.equal(stereoWide.normalization.compressedActiveGain, 1);
  assert.equal(stereoWide.balancePan, 0.4);

  const offNorm = computeSoundDspTargets(
    { ...DEFAULT_EQ_SETTINGS, enabled: false, bands: [5, 5, 5, 5, 5], bassBoost: 8 },
    { ...DEFAULT_SOUND_SETTINGS, volumeNormalization: false, reverbRoom: 'off' }
  );
  assert.equal(offNorm.bassGainDb, 0);
  assert.deepEqual(offNorm.eq5GainsDb, [0, 0, 0, 0, 0]);
  assert.equal(offNorm.normalization.dryBypassGain, 1);
  assert.equal(offNorm.normalization.compressedActiveGain, 0);
  assert.equal(offNorm.reverb.wetGain, 0);
  assert.equal(offNorm.reverb.dryGain, 1);
});

test('AudioEffectsManager preserves start gain on immediate play fade-in and runs equal-power crossfade', () => {
  const prevAudioCtx = (globalThis as Record<string, unknown>).AudioContext;
  const mockCtx = new MockAudioContext();
  (globalThis as Record<string, unknown>).AudioContext = function AudioContextCtor() {
    return mockCtx;
  };

  try {
    const manager = new AudioEffectsManager();
    const deckA = { volume: 1 } as unknown as HTMLAudioElement;
    const deckB = { volume: 1 } as unknown as HTMLAudioElement;

    manager.attach(deckA);
    manager.attach(deckB);
    assert.equal(manager.isDeckAttached(deckA), true);
    assert.equal(manager.isDeckAttached(deckB), true);

    // Rapid fade-in sequence (like audio.play().then(() => setDeckGain(...)) before next audio quantum)
    manager.setDeckGain(deckB, 0.0001, 0);
    assert.equal(manager.getDeckGainValue(deckB), 0.0001);

    manager.setDeckGain(deckB, 1, 0.2);
    // Find deckB's GainNode calls — the very last setValueAtTime anchor MUST be 0.0001, not stale 1!
    const deckBGainNode = mockCtx.gainNodes.find((g) =>
      g.gain.calls.some((c) => c.method === 'linearRampToValueAtTime')
    );
    assert.ok(deckBGainNode, 'Expected linearRampToValueAtTime on deckB');
    const lastSetValue = [...deckBGainNode.gain.calls]
      .reverse()
      .find((c) => c.method === 'setValueAtTime');
    assert.equal(lastSetValue?.args[0], 0.0001);

    // Crossfade equal-power check
    manager.setDeckGain(deckA, 1, 0);
    manager.setDeckGain(deckB, 0.0001, 0);
    manager.crossfadeDecks(deckA, deckB, 6);

    const curveCalls = mockCtx.gainNodes.flatMap((g) =>
      g.gain.calls.filter((c) => c.method === 'setValueCurveAtTime')
    );
    assert.equal(curveCalls.length, 2, 'Expected both outgoing and incoming decks to schedule equal-power curves');

    // Mono mode must keep stereoRouter at channelCount=2 so right channel is never silenced
    manager.applySoundSettings({ ...DEFAULT_SOUND_SETTINGS, monoAudio: true });
    const stereoRouter = mockCtx.gainNodes[1];
    assert.equal(stereoRouter.channelCount, 2);
    assert.equal(stereoRouter.channelCountMode, 'explicit');
  } finally {
    (globalThis as Record<string, unknown>).AudioContext = prevAudioCtx;
  }
});

test('AudioEffectsManager falls back to element volume when Web Audio is unavailable', () => {
  const prevAudioCtx = (globalThis as Record<string, unknown>).AudioContext;
  const prevWebkitAudioCtx = (globalThis as Record<string, unknown>).webkitAudioContext;
  delete (globalThis as Record<string, unknown>).AudioContext;
  delete (globalThis as Record<string, unknown>).webkitAudioContext;

  try {
    const manager = new AudioEffectsManager();
    const deck = { volume: 1 } as unknown as HTMLAudioElement;
    manager.attach(deck);
    assert.equal(manager.isDeckAttached(deck), false);

    manager.setMasterVolume(0.5);
    manager.setDeckGain(deck, 0.4, 0);
    assert.equal(deck.volume, 0.2);
    assert.equal(manager.getDeckGainValue(deck), 0.4);
  } finally {
    (globalThis as Record<string, unknown>).AudioContext = prevAudioCtx;
    (globalThis as Record<string, unknown>).webkitAudioContext = prevWebkitAudioCtx;
  }
});
