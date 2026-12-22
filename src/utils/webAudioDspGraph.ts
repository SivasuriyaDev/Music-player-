import {
  computeAdaptiveSongEqOffsets,
  createTubeModeCurve,
  type DspEngineState,
} from './dspEngine';
import { EQ_BAND_FREQUENCIES } from './playerState';

function dbToLinear(db: number): number {
  return Math.pow(10, db / 20);
}

function generateStereoReverbImpulse(
  ctx: AudioContext,
  roomSize: number,
  decaySec: number,
  damping: number,
  preDelayMs: number,
  diffusion: number
): AudioBuffer {
  const sr = ctx.sampleRate || 48000;
  const totalSec = Math.max(0.25, Math.min(4.5, decaySec + preDelayMs / 1000));
  const length = Math.max(512, Math.floor(sr * totalSec));
  const buffer = ctx.createBuffer(2, length, sr);
  const preDelaySamples = Math.min(length - 1, Math.floor((preDelayMs / 1000) * sr));
  const roomScale = 0.5 + (roomSize / 100) * 0.8;
  const dampFactor = 0.15 + (damping / 100) * 0.72;
  const diffNorm = 0.35 + (diffusion / 100) * 0.65;

  for (let ch = 0; ch < 2; ch++) {
    const data = buffer.getChannelData(ch);
    let lp = 0;
    let seed = ch === 0 ? 0x243f6a88 : 0x85a308d3;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return (seed / 0xffffffff) * 2 - 1;
    };

    for (let i = preDelaySamples; i < length; i++) {
      const tSec = (i - preDelaySamples) / sr;
      const env = Math.exp((-6.9 * tSec) / Math.max(0.2, decaySec * roomScale));
      const white = rand() * diffNorm;
      lp = lp * dampFactor + white * (1 - dampFactor);
      data[i] = lp * env * 0.55;
    }

    // Add distinct early reflections for spacious hall realism
    const earlyMs = ch === 0 ? [11, 23, 37, 53] : [14, 27, 41, 61];
    for (let idx = 0; idx < earlyMs.length; idx++) {
      const pos = preDelaySamples + Math.floor((earlyMs[idx]! / 1000) * sr);
      if (pos < length) {
        data[pos] = (data[pos] ?? 0) + (0.28 / (idx + 1)) * (ch === 0 ? 1 : -1);
      }
    }
  }
  return buffer;
}

export class WebAudioDspProcessor {
  private ctx: AudioContext | null = null;
  private source: MediaElementAudioSourceNode | null = null;
  private attachedAudio: HTMLAudioElement | null = null;
  private analyser: AnalyserNode | null = null;

  // Master bypass vs wet routing
  private bypassDryGain: GainNode | null = null;
  private wetBusInput: GainNode | null = null;

  // Stage nodes
  private inputGain: GainNode | null = null;
  private hpfFilter: BiquadFilterNode | null = null;
  private lpfFilter: BiquadFilterNode | null = null;
  private eqBands: BiquadFilterNode[] = [];

  // Bass exciter parallel branch
  private bassShelf: BiquadFilterNode | null = null;
  private bassExciterLp: BiquadFilterNode | null = null;
  private bassExciterShaper: WaveShaperNode | null = null;
  private bassExciterGain: GainNode | null = null;

  // Tube stage (parallel wet/dry)
  private tubeDryGain: GainNode | null = null;
  private tubeWetGain: GainNode | null = null;
  private tubeShaper: WaveShaperNode | null = null;
  private tubePostGain: GainNode | null = null;

  // Spatial stage (M/S width + crossfeed + clarity + 205Hz carve)
  private theaterCarveFilter: BiquadFilterNode | null = null;
  private clarityShelfFilter: BiquadFilterNode | null = null;
  private spatialSplitter: ChannelSplitterNode | null = null;
  private spatialMerger: ChannelMergerNode | null = null;
  private msMidL: GainNode | null = null;
  private msMidR: GainNode | null = null;
  private msSideL: GainNode | null = null;
  private msSideR: GainNode | null = null;
  private crossfeedDelayL: DelayNode | null = null;
  private crossfeedDelayR: DelayNode | null = null;
  private crossfeedGainL: GainNode | null = null;
  private crossfeedGainR: GainNode | null = null;
  private spatialDirectL: GainNode | null = null;
  private spatialDirectR: GainNode | null = null;

  // Reverb stage
  private reverbDryGain: GainNode | null = null;
  private reverbWetGain: GainNode | null = null;
  private convolver: ConvolverNode | null = null;
  private lastReverbKey = '';

  // Independent L/R Hearing EQ
  private hearingSplitter: ChannelSplitterNode | null = null;
  private hearingMerger: ChannelMergerNode | null = null;
  private hearingLeftFilters: BiquadFilterNode[] = [];
  private hearingRightFilters: BiquadFilterNode[] = [];

  // Dynamics & Limiter
  private compressor: DynamicsCompressorNode | null = null;
  private compMakeupGain: GainNode | null = null;
  private limiter: DynamicsCompressorNode | null = null;
  private outputGain: GainNode | null = null;

  private lastTubeKey = '';
  private failed = false;
  private keepActive = false;

  public isInitialized(): boolean {
    return Boolean(this.ctx && this.source);
  }

  public getAnalyser(): AnalyserNode | null {
    return this.analyser;
  }

  public setKeepActive(active: boolean): void {
    this.keepActive = active;
    if (active) {
      void this.resumeIfNeeded();
    }
  }

  public async resumeIfNeeded(): Promise<void> {
    if (this.ctx && (this.ctx.state === 'suspended' || (this.ctx.state as string) === 'interrupted')) {
      try {
        await this.ctx.resume();
      } catch {
        // Ignore browser autoplay restriction until user gesture
      }
    }
  }

  public attach(audioEl: HTMLAudioElement, state: DspEngineState, activeMood?: string): boolean {
    if (this.failed) return false;
    if (this.ctx && this.attachedAudio === audioEl) {
      this.applyState(state, activeMood);
      return true;
    }
    if (this.attachedAudio && this.attachedAudio !== audioEl) {
      return false;
    }

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) {
      this.failed = true;
      return false;
    }

    try {
      const ctx = new AudioCtx();
      ctx.onstatechange = () => {
        if (
          this.keepActive &&
          (ctx.state === 'suspended' || (ctx.state as string) === 'interrupted')
        ) {
          void ctx.resume().catch(() => {});
        }
      };
      const source = ctx.createMediaElementSource(audioEl);
      this.ctx = ctx;
      this.source = source;
      this.attachedAudio = audioEl;

      const analyser = ctx.createAnalyser();
      analyser.fftSize = 2048;
      analyser.smoothingTimeConstant = 0.72;
      this.analyser = analyser;

      // Master bypass & wet bus
      this.bypassDryGain = ctx.createGain();
      this.wetBusInput = ctx.createGain();

      // Input gain + HPF/LPF + 10-band EQ
      this.inputGain = ctx.createGain();
      this.hpfFilter = ctx.createBiquadFilter();
      this.hpfFilter.type = 'highpass';
      this.lpfFilter = ctx.createBiquadFilter();
      this.lpfFilter.type = 'lowpass';

      this.eqBands = EQ_BAND_FREQUENCIES.map((freq) => {
        const f = ctx.createBiquadFilter();
        f.type = 'peaking';
        f.frequency.value = freq;
        f.Q.value = 1.0;
        f.gain.value = 0;
        return f;
      });

      // Bass shelf + parallel exciter
      this.bassShelf = ctx.createBiquadFilter();
      this.bassShelf.type = 'lowshelf';
      this.bassExciterLp = ctx.createBiquadFilter();
      this.bassExciterLp.type = 'lowpass';
      this.bassExciterShaper = ctx.createWaveShaper();
      this.bassExciterShaper.curve = createTubeModeCurve('pentode', 45, 0.1, 50, 256);
      this.bassExciterGain = ctx.createGain();
      const bassSumming = ctx.createGain();

      // Tube parallel stage
      this.tubeDryGain = ctx.createGain();
      this.tubeWetGain = ctx.createGain();
      this.tubeShaper = ctx.createWaveShaper();
      this.tubeShaper.oversample = '2x';
      this.tubePostGain = ctx.createGain();
      const tubeSumming = ctx.createGain();

      // Spatial filters + M/S width + binaural crossfeed
      this.theaterCarveFilter = ctx.createBiquadFilter();
      this.theaterCarveFilter.type = 'peaking';
      this.theaterCarveFilter.frequency.value = 205;
      this.theaterCarveFilter.Q.value = 1.5;

      this.clarityShelfFilter = ctx.createBiquadFilter();
      this.clarityShelfFilter.type = 'highshelf';
      this.clarityShelfFilter.frequency.value = 6500;

      this.spatialSplitter = ctx.createChannelSplitter(2);
      this.spatialMerger = ctx.createChannelMerger(2);
      this.msMidL = ctx.createGain();
      this.msMidR = ctx.createGain();
      this.msSideL = ctx.createGain();
      this.msSideR = ctx.createGain();
      const midSum = ctx.createGain();
      const sideSum = ctx.createGain();
      const leftOut = ctx.createGain();
      const rightOut = ctx.createGain();
      const rightSideInv = ctx.createGain();
      rightSideInv.gain.value = -1;

      this.crossfeedDelayL = ctx.createDelay(0.02);
      this.crossfeedDelayR = ctx.createDelay(0.02);
      this.crossfeedDelayL.delayTime.value = 0.00028;
      this.crossfeedDelayR.delayTime.value = 0.00028;
      this.crossfeedGainL = ctx.createGain();
      this.crossfeedGainR = ctx.createGain();
      this.spatialDirectL = ctx.createGain();
      this.spatialDirectR = ctx.createGain();

      // Reverb stage
      this.reverbDryGain = ctx.createGain();
      this.reverbWetGain = ctx.createGain();
      this.convolver = ctx.createConvolver();
      const reverbSumming = ctx.createGain();

      // Hearing L/R 10-band banks
      this.hearingSplitter = ctx.createChannelSplitter(2);
      this.hearingMerger = ctx.createChannelMerger(2);
      this.hearingLeftFilters = EQ_BAND_FREQUENCIES.map((freq) => {
        const f = ctx.createBiquadFilter();
        f.type = 'peaking';
        f.frequency.value = freq;
        f.Q.value = 1.15;
        return f;
      });
      this.hearingRightFilters = EQ_BAND_FREQUENCIES.map((freq) => {
        const f = ctx.createBiquadFilter();
        f.type = 'peaking';
        f.frequency.value = freq;
        f.Q.value = 1.15;
        return f;
      });

      // Compressor + Makeup + Limiter + Output Gain
      this.compressor = ctx.createDynamicsCompressor();
      this.compMakeupGain = ctx.createGain();
      this.limiter = ctx.createDynamicsCompressor();
      this.outputGain = ctx.createGain();

      // Wire Dry Bypass Path
      source.connect(this.bypassDryGain);
      this.bypassDryGain.connect(analyser);

      // Wire Wet DSP Chain
      source.connect(this.wetBusInput);
      this.wetBusInput.connect(this.inputGain);
      this.inputGain.connect(this.hpfFilter);
      this.hpfFilter.connect(this.lpfFilter);

      let cursor: AudioNode = this.lpfFilter;
      for (const band of this.eqBands) {
        cursor.connect(band);
        cursor = band;
      }

      // Bass shelf + parallel exciter
      cursor.connect(this.bassShelf);
      this.bassShelf.connect(bassSumming);
      this.bassShelf.connect(this.bassExciterLp);
      this.bassExciterLp.connect(this.bassExciterShaper);
      this.bassExciterShaper.connect(this.bassExciterGain);
      this.bassExciterGain.connect(bassSumming);

      // Tube parallel stage
      bassSumming.connect(this.tubeDryGain);
      this.tubeDryGain.connect(tubeSumming);
      bassSumming.connect(this.tubeShaper);
      this.tubeShaper.connect(this.tubePostGain);
      this.tubePostGain.connect(this.tubeWetGain);
      this.tubeWetGain.connect(tubeSumming);

      // Spatial filters + M/S width + crossfeed
      tubeSumming.connect(this.theaterCarveFilter);
      this.theaterCarveFilter.connect(this.clarityShelfFilter);
      this.clarityShelfFilter.connect(this.spatialSplitter);

      // M = 0.5*(L+R), S = 0.5*(L-R)*width
      this.spatialSplitter.connect(this.msMidL, 0);
      this.spatialSplitter.connect(this.msMidR, 1);
      this.msMidL.connect(midSum);
      this.msMidR.connect(midSum);

      this.spatialSplitter.connect(this.msSideL, 0);
      this.spatialSplitter.connect(this.msSideR, 1);
      this.msSideL.connect(sideSum);
      this.msSideR.connect(sideSum);

      // L = M + S, R = M - S
      midSum.connect(leftOut);
      sideSum.connect(leftOut);
      midSum.connect(rightOut);
      sideSum.connect(rightSideInv);
      rightSideInv.connect(rightOut);

      // Crossfeed
      leftOut.connect(this.spatialDirectL);
      this.spatialDirectL.connect(this.spatialMerger, 0, 0);
      rightOut.connect(this.crossfeedDelayR);
      this.crossfeedDelayR.connect(this.crossfeedGainR);
      this.crossfeedGainR.connect(this.spatialMerger, 0, 0);

      rightOut.connect(this.spatialDirectR);
      this.spatialDirectR.connect(this.spatialMerger, 0, 1);
      leftOut.connect(this.crossfeedDelayL);
      this.crossfeedDelayL.connect(this.crossfeedGainL);
      this.crossfeedGainL.connect(this.spatialMerger, 0, 1);

      // Reverb wet/dry
      this.spatialMerger.connect(this.reverbDryGain);
      this.reverbDryGain.connect(reverbSumming);
      this.spatialMerger.connect(this.convolver);
      this.convolver.connect(this.reverbWetGain);
      this.reverbWetGain.connect(reverbSumming);

      // Hearing L/R EQ
      reverbSumming.connect(this.hearingSplitter);
      let curL: AudioNode = this.hearingSplitter;
      this.hearingLeftFilters.forEach((f, idx) => {
        if (idx === 0) curL.connect(f, 0);
        else curL.connect(f);
        curL = f;
      });
      curL.connect(this.hearingMerger, 0, 0);

      let curR: AudioNode = this.hearingSplitter;
      this.hearingRightFilters.forEach((f, idx) => {
        if (idx === 0) curR.connect(f, 1);
        else curR.connect(f);
        curR = f;
      });
      curR.connect(this.hearingMerger, 0, 1);

      // Dynamics -> Limiter -> Output Gain -> Analyser -> Destination
      this.hearingMerger.connect(this.compressor);
      this.compressor.connect(this.compMakeupGain);
      this.compMakeupGain.connect(this.limiter);
      this.limiter.connect(this.outputGain);
      this.outputGain.connect(analyser);
      analyser.connect(ctx.destination);

      this.applyState(state, activeMood);
      return true;
    } catch {
      this.failed = true;
      return false;
    }
  }

  public applyState(state: DspEngineState, activeMood?: string): void {
    const ctx = this.ctx;
    if (!ctx || !this.source) return;
    const now = ctx.currentTime;
    const tau = 0.025;

    const bypassed = state.masterBypass;
    this.bypassDryGain?.gain.setTargetAtTime(bypassed ? 1 : 0, now, tau);
    this.wetBusInput?.gain.setTargetAtTime(bypassed ? 0 : 1, now, tau);
    if (bypassed) return;

    this.inputGain?.gain.setTargetAtTime(dbToLinear(state.inputGainDb), now, tau);
    this.outputGain?.gain.setTargetAtTime(dbToLinear(state.outputGainDb), now, tau);

    // HPF / LPF
    if (this.hpfFilter) {
      this.hpfFilter.frequency.setTargetAtTime(state.eqEnabled && state.eqHpfEnabled ? state.eqHpfHz : 12, now, tau);
      this.hpfFilter.Q.setTargetAtTime(0.707, now, tau);
    }
    if (this.lpfFilter) {
      this.lpfFilter.frequency.setTargetAtTime(
        state.eqEnabled && state.eqLpfEnabled ? state.eqLpfHz : 22000,
        now,
        tau
      );
      this.lpfFilter.Q.setTargetAtTime(0.707, now, tau);
    }

    // 10-Band EQ + Adaptive Mood Offsets
    const adaptiveOffsets = computeAdaptiveSongEqOffsets(state, activeMood ? { mood: activeMood } : null);
    this.eqBands.forEach((f, idx) => {
      f.type = state.eqShapes[idx] ?? 'peaking';
      f.Q.setTargetAtTime(state.eqQ[idx] ?? 1.0, now, tau);
      const baseGain = state.eqEnabled ? (state.eqGains[idx] ?? 0) : 0;
      const totalGain = Math.max(-14, Math.min(14, baseGain + (adaptiveOffsets[idx] ?? 0)));
      f.gain.setTargetAtTime(totalGain, now, tau);
    });

    // Bass Engine
    if (this.bassShelf && this.bassExciterLp && this.bassExciterGain) {
      const blend = state.bassEnabled ? Math.max(0, Math.min(1, state.bassBlend / 100)) : 0;
      const subGainDb = (state.bassIntensity * 0.055 + state.bassSubLevel * 0.035) * blend;
      this.bassShelf.frequency.setTargetAtTime(state.bassFreqHz, now, tau);
      this.bassShelf.gain.setTargetAtTime(subGainDb, now, tau);
      this.bassExciterLp.frequency.setTargetAtTime(Math.min(180, state.bassFreqHz * 1.8), now, tau);
      const harmGain =
        state.bassEnabled
          ? (state.bassHarmonics / 100) * (state.bassSaturation / 100) * blend * 0.35
          : 0;
      this.bassExciterGain.gain.setTargetAtTime(harmGain, now, tau);
    }

    // Tube Stage
    if (this.tubeShaper && this.tubeDryGain && this.tubeWetGain && this.tubePostGain) {
      const tubeKey = `${state.tubeMode}|${state.tubeDrive}|${state.tubeBias}|${state.tubeOddEvenMix}`;
      if (tubeKey !== this.lastTubeKey) {
        this.lastTubeKey = tubeKey;
        this.tubeShaper.curve = createTubeModeCurve(
          state.tubeMode,
          state.tubeDrive,
          state.tubeBias,
          state.tubeOddEvenMix,
          256
        );
      }
      const wet = state.tubeEnabled ? Math.max(0, Math.min(1, state.tubeBlend / 100)) : 0;
      this.tubeDryGain.gain.setTargetAtTime(1 - wet, now, tau);
      this.tubeWetGain.gain.setTargetAtTime(wet, now, tau);
      this.tubePostGain.gain.setTargetAtTime(dbToLinear(state.tubeOutputDb), now, tau);
    }

    // Spatial Stage + Theater Sub Isolation + Clarity
    if (
      this.theaterCarveFilter &&
      this.clarityShelfFilter &&
      this.msMidL &&
      this.msMidR &&
      this.msSideL &&
      this.msSideR &&
      this.spatialDirectL &&
      this.spatialDirectR &&
      this.crossfeedGainL &&
      this.crossfeedGainR
    ) {
      const spatialActive = state.spatialEnabled;
      const blend = spatialActive ? Math.max(0, Math.min(1, state.spatialBlend / 100)) : 0;
      const subSep = (state.theaterSubSeparation ?? 78) / 100;
      this.theaterCarveFilter.gain.setTargetAtTime(spatialActive ? -2.2 * subSep * blend : 0, now, tau);

      const airGain =
        (((state.instrumentClarity ?? 72) / 100) * 2.4 + (state.spatialHeight / 100) * 1.4) * blend;
      this.clarityShelfFilter.gain.setTargetAtTime(spatialActive ? airGain : 0, now, tau);

      const widthScale = spatialActive ? 1 + ((state.spatialWidth - 50) / 100) * 0.9 * blend : 1;
      this.msMidL.gain.setTargetAtTime(0.5, now, tau);
      this.msMidR.gain.setTargetAtTime(0.5, now, tau);
      this.msSideL.gain.setTargetAtTime(0.5 * widthScale, now, tau);
      this.msSideR.gain.setTargetAtTime(-0.5 * widthScale, now, tau);

      const xfeed = spatialActive ? (state.spatialCrossfeed / 100) * 0.22 * blend : 0;
      this.spatialDirectL.gain.setTargetAtTime(1 - xfeed * 0.5, now, tau);
      this.spatialDirectR.gain.setTargetAtTime(1 - xfeed * 0.5, now, tau);
      this.crossfeedGainL.gain.setTargetAtTime(xfeed, now, tau);
      this.crossfeedGainR.gain.setTargetAtTime(xfeed, now, tau);
    }

    // Reverb
    if (this.convolver && this.reverbDryGain && this.reverbWetGain) {
      if (state.reverbEnabled && state.reverbMix > 0) {
        const revKey = `${state.reverbRoomSize}|${state.reverbDecaySec}|${state.reverbDamping}|${state.reverbPreDelayMs}|${state.reverbDiffusion}`;
        if (revKey !== this.lastReverbKey) {
          this.lastReverbKey = revKey;
          this.convolver.buffer = generateStereoReverbImpulse(
            ctx,
            state.reverbRoomSize,
            state.reverbDecaySec,
            state.reverbDamping,
            state.reverbPreDelayMs,
            state.reverbDiffusion
          );
        }
        const wet = Math.max(0, Math.min(0.65, (state.reverbMix / 100) * 0.65));
        this.reverbDryGain.gain.setTargetAtTime(1 - wet * 0.35, now, tau);
        this.reverbWetGain.gain.setTargetAtTime(wet, now, tau);
      } else {
        this.reverbDryGain.gain.setTargetAtTime(1, now, tau);
        this.reverbWetGain.gain.setTargetAtTime(0, now, tau);
      }
    }

    // Hearing L/R EQ
    this.hearingLeftFilters.forEach((f, idx) => {
      f.gain.setTargetAtTime(state.hearingEnabled ? (state.hearingLeftDb[idx] ?? 0) : 0, now, tau);
    });
    this.hearingRightFilters.forEach((f, idx) => {
      f.gain.setTargetAtTime(state.hearingEnabled ? (state.hearingRightDb[idx] ?? 0) : 0, now, tau);
    });

    // Compressor & Limiter
    if (this.compressor && this.compMakeupGain) {
      if (state.compressorEnabled) {
        this.compressor.threshold.setTargetAtTime(state.compThresholdDb, now, tau);
        this.compressor.ratio.setTargetAtTime(Math.max(1, Math.min(20, state.compRatio)), now, tau);
        this.compressor.knee.setTargetAtTime(state.compKneeDb, now, tau);
        this.compressor.attack.setTargetAtTime(state.compAttackMs / 1000, now, tau);
        this.compressor.release.setTargetAtTime(state.compReleaseMs / 1000, now, tau);
        this.compMakeupGain.gain.setTargetAtTime(dbToLinear(state.compMakeupDb), now, tau);
      } else {
        this.compressor.threshold.setTargetAtTime(0, now, tau);
        this.compressor.ratio.setTargetAtTime(1, now, tau);
        this.compMakeupGain.gain.setTargetAtTime(1, now, tau);
      }
    }

    if (this.limiter) {
      if (state.limiterEnabled) {
        this.limiter.threshold.setTargetAtTime(state.limiterCeilingDb, now, tau);
        this.limiter.ratio.setTargetAtTime(20, now, tau);
        this.limiter.knee.setTargetAtTime(0, now, tau);
        this.limiter.attack.setTargetAtTime(0.001, now, tau);
        this.limiter.release.setTargetAtTime(state.limiterReleaseMs / 1000, now, tau);
      } else {
        this.limiter.threshold.setTargetAtTime(0, now, tau);
        this.limiter.ratio.setTargetAtTime(1, now, tau);
      }
    }
  }

  public dispose(): void {
    try {
      this.ctx?.close().catch(() => {});
    } catch {
      // Ignore close error
    }
    this.ctx = null;
    this.source = null;
    this.analyser = null;
  }
}
