import { EQ_BAND_FREQUENCIES } from './playerState';

export type EqBandShape = 'peaking' | 'lowshelf' | 'highshelf';

export type TenBandTuple = [
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
];

export type TenBandShapeTuple = [
  EqBandShape,
  EqBandShape,
  EqBandShape,
  EqBandShape,
  EqBandShape,
  EqBandShape,
  EqBandShape,
  EqBandShape,
  EqBandShape,
  EqBandShape,
];

export type BassMode = 'punch' | 'deep_sub' | 'warm' | 'club' | 'cinema';
export type TubeMode = 'triode' | 'pentode' | 'class_a' | 'vintage' | 'overdrive';
export type SpatialMode = 'wide' | 'binaural' | 'theater' | 'studio' | 'speaker';
export type ReverbPresetId =
  | 'studio'
  | 'room'
  | 'lounge'
  | 'hall'
  | 'cathedral'
  | 'arena'
  | 'plate'
  | 'custom';
export type CompressorMode = 'gentle' | 'vocal' | 'master' | 'broadcast' | 'night';
export type DspModuleId =
  | 'eq'
  | 'bass'
  | 'tube'
  | 'spatial'
  | 'reverb'
  | 'hearing'
  | 'compressor'
  | 'limiter';

export type TestSignalType =
  | 'sine'
  | 'sweep'
  | 'pink'
  | 'white'
  | 'impulse'
  | 'ear_tone_left'
  | 'ear_tone_right';

export interface DspEngineState {
  profileId: string;
  outputTarget: 'auto' | 'headphones' | 'speakers';
  masterBypass: boolean;
  inputGainDb: number;
  outputGainDb: number;
  adaptiveSoundEnabled: boolean;
  adaptiveSoundStrength: number;
  theaterSubSeparation: number;
  instrumentClarity: number;

  eqEnabled: boolean;
  eqGains: TenBandTuple;
  eqQ: TenBandTuple;
  eqShapes: TenBandShapeTuple;
  eqHpfEnabled: boolean;
  eqHpfHz: number;
  eqLpfEnabled: boolean;
  eqLpfHz: number;

  bassEnabled: boolean;
  bassMode: BassMode;
  bassIntensity: number;
  bassFreqHz: number;
  bassSubLevel: number;
  bassHarmonics: number;
  bassSaturation: number;
  bassBlend: number;

  tubeEnabled: boolean;
  tubeMode: TubeMode;
  tubeDrive: number;
  tubeBias: number;
  tubeOddEvenMix: number;
  tubeHarmonics: number;
  tubeOutputDb: number;
  tubeBlend: number;

  spatialEnabled: boolean;
  spatialMode: SpatialMode;
  spatialWidth: number;
  spatialDepth: number;
  spatialCrossfeed: number;
  spatialHeight: number;
  spatialDialog: number;
  spatialBlend: number;

  reverbEnabled: boolean;
  reverbPreset: ReverbPresetId;
  reverbRoomSize: number;
  reverbDecaySec: number;
  reverbDamping: number;
  reverbPreDelayMs: number;
  reverbDiffusion: number;
  reverbMix: number;

  hearingEnabled: boolean;
  hearingLeftDb: TenBandTuple;
  hearingRightDb: TenBandTuple;

  compressorEnabled: boolean;
  compressorMode: CompressorMode;
  compThresholdDb: number;
  compRatio: number;
  compAttackMs: number;
  compReleaseMs: number;
  compKneeDb: number;
  compMakeupDb: number;

  limiterEnabled: boolean;
  limiterCeilingDb: number;
  limiterReleaseMs: number;

  moduleOrder: DspModuleId[];
}

export interface DspAnalysisSnapshot {
  peakDb: number;
  rmsDb: number;
  lufsApprox: number;
  stereoCorrelation: number;
  dynamicRangeDb: number;
  thdPercent: number;
  gainReductionDb: number;
  spectrumBins64: number[];
}

export interface WavComparisonResult {
  sampleRate: number;
  durationSec: number;
  processedLeft: Float32Array;
  processedRight: Float32Array;
  spectralSimilarityPct: number;
  rmsDeltaDb: number;
  crestDeltaDb: number;
  lowBandDeltaDb: number;
  midBandDeltaDb: number;
  highBandDeltaDb: number;
  dry: DspAnalysisSnapshot;
  processed: DspAnalysisSnapshot;
}

export interface DspSoundProfile {
  id: string;
  name: string;
  subtitle: string;
  eqGains: TenBandTuple;
  bassEnabled: boolean;
  bassMode: BassMode;
  bassIntensity: number;
  tubeEnabled: boolean;
  tubeMode: TubeMode;
  tubeDrive: number;
  spatialEnabled: boolean;
  spatialMode: SpatialMode;
  spatialWidth: number;
  theaterSubSeparation: number;
  instrumentClarity: number;
  reverbEnabled: boolean;
  reverbPreset: Exclude<ReverbPresetId, 'custom'>;
  reverbMix: number;
  compressorEnabled: boolean;
  compressorMode: CompressorMode;
}

export const BASS_MODE_DEFAULTS: Record<
  BassMode,
  {
    label: string;
    bassIntensity: number;
    bassFreqHz: number;
    bassSubLevel: number;
    bassHarmonics: number;
    bassSaturation: number;
    bassBlend: number;
  }
> = {
  punch: {
    label: 'Tight Punch',
    bassIntensity: 54,
    bassFreqHz: 68,
    bassSubLevel: 44,
    bassHarmonics: 38,
    bassSaturation: 22,
    bassBlend: 75,
  },
  deep_sub: {
    label: 'Deep Sub LFE',
    bassIntensity: 76,
    bassFreqHz: 52,
    bassSubLevel: 84,
    bassHarmonics: 46,
    bassSaturation: 28,
    bassBlend: 85,
  },
  warm: {
    label: 'Analog Warmth',
    bassIntensity: 48,
    bassFreqHz: 88,
    bassSubLevel: 40,
    bassHarmonics: 55,
    bassSaturation: 36,
    bassBlend: 70,
  },
  club: {
    label: 'Kuthu Club',
    bassIntensity: 86,
    bassFreqHz: 64,
    bassSubLevel: 78,
    bassHarmonics: 68,
    bassSaturation: 48,
    bassBlend: 92,
  },
  cinema: {
    label: 'IMAX Theater',
    bassIntensity: 72,
    bassFreqHz: 46,
    bassSubLevel: 90,
    bassHarmonics: 34,
    bassSaturation: 18,
    bassBlend: 82,
  },
};

export const TUBE_MODE_DEFAULTS: Record<
  TubeMode,
  {
    label: string;
    tubeDrive: number;
    tubeBias: number;
    tubeOddEvenMix: number;
    tubeHarmonics: number;
    tubeOutputDb: number;
    tubeBlend: number;
  }
> = {
  triode: {
    label: 'Warm Triode',
    tubeDrive: 32,
    tubeBias: 0.14,
    tubeOddEvenMix: 72,
    tubeHarmonics: 46,
    tubeOutputDb: 0.5,
    tubeBlend: 65,
  },
  pentode: {
    label: 'Pentode Punch',
    tubeDrive: 48,
    tubeBias: 0.08,
    tubeOddEvenMix: 45,
    tubeHarmonics: 58,
    tubeOutputDb: 0,
    tubeBlend: 72,
  },
  class_a: {
    label: 'Class-A Hi-Fi',
    tubeDrive: 22,
    tubeBias: 0.1,
    tubeOddEvenMix: 80,
    tubeHarmonics: 34,
    tubeOutputDb: 0.5,
    tubeBlend: 58,
  },
  vintage: {
    label: 'Vintage Tape',
    tubeDrive: 40,
    tubeBias: 0.18,
    tubeOddEvenMix: 62,
    tubeHarmonics: 52,
    tubeOutputDb: 0,
    tubeBlend: 68,
  },
  overdrive: {
    label: 'Hot Saturation',
    tubeDrive: 68,
    tubeBias: 0.22,
    tubeOddEvenMix: 38,
    tubeHarmonics: 74,
    tubeOutputDb: -1.0,
    tubeBlend: 80,
  },
};

export const SPATIAL_MODE_DEFAULTS: Record<
  SpatialMode,
  {
    label: string;
    spatialWidth: number;
    spatialDepth: number;
    spatialCrossfeed: number;
    spatialHeight: number;
    spatialDialog: number;
    spatialBlend: number;
    theaterSubSeparation: number;
    instrumentClarity: number;
  }
> = {
  wide: {
    label: 'SoundAlive+ Wide',
    spatialWidth: 66,
    spatialDepth: 48,
    spatialCrossfeed: 26,
    spatialHeight: 54,
    spatialDialog: 62,
    spatialBlend: 78,
    theaterSubSeparation: 78,
    instrumentClarity: 74,
  },
  binaural: {
    label: '3D Binaural IEM',
    spatialWidth: 74,
    spatialDepth: 64,
    spatialCrossfeed: 58,
    spatialHeight: 68,
    spatialDialog: 65,
    spatialBlend: 86,
    theaterSubSeparation: 74,
    instrumentClarity: 80,
  },
  theater: {
    label: 'Dolby Theater',
    spatialWidth: 82,
    spatialDepth: 76,
    spatialCrossfeed: 34,
    spatialHeight: 72,
    spatialDialog: 74,
    spatialBlend: 90,
    theaterSubSeparation: 90,
    instrumentClarity: 82,
  },
  studio: {
    label: 'Nearfield Studio',
    spatialWidth: 38,
    spatialDepth: 25,
    spatialCrossfeed: 42,
    spatialHeight: 35,
    spatialDialog: 55,
    spatialBlend: 55,
    theaterSubSeparation: 45,
    instrumentClarity: 62,
  },
  speaker: {
    label: 'Stereo Speaker Boost',
    spatialWidth: 78,
    spatialDepth: 52,
    spatialCrossfeed: 12,
    spatialHeight: 62,
    spatialDialog: 70,
    spatialBlend: 82,
    theaterSubSeparation: 68,
    instrumentClarity: 76,
  },
};

export const REVERB_PRESET_DEFAULTS: Record<
  Exclude<ReverbPresetId, 'custom'>,
  {
    label: string;
    reverbRoomSize: number;
    reverbDecaySec: number;
    reverbDamping: number;
    reverbPreDelayMs: number;
    reverbDiffusion: number;
    reverbMix: number;
  }
> = {
  studio: {
    label: 'Studio Booth',
    reverbRoomSize: 28,
    reverbDecaySec: 0.55,
    reverbDamping: 62,
    reverbPreDelayMs: 8,
    reverbDiffusion: 74,
    reverbMix: 14,
  },
  room: {
    label: 'Listening Room',
    reverbRoomSize: 42,
    reverbDecaySec: 0.9,
    reverbDamping: 54,
    reverbPreDelayMs: 14,
    reverbDiffusion: 78,
    reverbMix: 18,
  },
  lounge: {
    label: 'Jazz Lounge',
    reverbRoomSize: 54,
    reverbDecaySec: 1.35,
    reverbDamping: 48,
    reverbPreDelayMs: 20,
    reverbDiffusion: 82,
    reverbMix: 22,
  },
  hall: {
    label: 'Concert Hall',
    reverbRoomSize: 74,
    reverbDecaySec: 2.1,
    reverbDamping: 40,
    reverbPreDelayMs: 28,
    reverbDiffusion: 88,
    reverbMix: 26,
  },
  cathedral: {
    label: 'Grand Cathedral',
    reverbRoomSize: 92,
    reverbDecaySec: 3.6,
    reverbDamping: 32,
    reverbPreDelayMs: 42,
    reverbDiffusion: 92,
    reverbMix: 34,
  },
  arena: {
    label: 'Stadium Arena',
    reverbRoomSize: 86,
    reverbDecaySec: 2.8,
    reverbDamping: 38,
    reverbPreDelayMs: 36,
    reverbDiffusion: 86,
    reverbMix: 30,
  },
  plate: {
    label: 'Gold Plate',
    reverbRoomSize: 60,
    reverbDecaySec: 1.65,
    reverbDamping: 26,
    reverbPreDelayMs: 12,
    reverbDiffusion: 95,
    reverbMix: 24,
  },
};

export const COMPRESSOR_MODE_DEFAULTS: Record<
  CompressorMode,
  {
    label: string;
    compThresholdDb: number;
    compRatio: number;
    compAttackMs: number;
    compReleaseMs: number;
    compKneeDb: number;
    compMakeupDb: number;
  }
> = {
  gentle: {
    label: 'Gentle Glue',
    compThresholdDb: -18,
    compRatio: 2.0,
    compAttackMs: 24,
    compReleaseMs: 180,
    compKneeDb: 10,
    compMakeupDb: 1.5,
  },
  vocal: {
    label: 'Vocal Leveler',
    compThresholdDb: -22,
    compRatio: 3.5,
    compAttackMs: 12,
    compReleaseMs: 140,
    compKneeDb: 8,
    compMakeupDb: 2.5,
  },
  master: {
    label: 'Mastering Punch',
    compThresholdDb: -15,
    compRatio: 3.0,
    compAttackMs: 16,
    compReleaseMs: 120,
    compKneeDb: 6,
    compMakeupDb: 2.0,
  },
  broadcast: {
    label: 'Loudness Lock',
    compThresholdDb: -24,
    compRatio: 5.0,
    compAttackMs: 8,
    compReleaseMs: 110,
    compKneeDb: 6,
    compMakeupDb: 4.0,
  },
  night: {
    label: 'Night Mode DRC',
    compThresholdDb: -28,
    compRatio: 6.5,
    compAttackMs: 6,
    compReleaseMs: 220,
    compKneeDb: 12,
    compMakeupDb: 5.0,
  },
};

export const DSP_MODULE_LABELS: Record<DspModuleId, { title: string; role: string }> = {
  eq: {
    title: '10-Band RBJ Parametric EQ',
    role: 'Sub-rumble HPF, 10 peaking/shelf bands & ultrasonic LPF',
  },
  bass: {
    title: 'Bass Engine & Harmonic Exciter',
    role: 'Sub-bass shelf, punch contour & low-end harmonic synthesis',
  },
  tube: {
    title: 'Triode Tube Amplifier Stage',
    role: '2x oversampled asymmetric waveshaper with even/odd harmonic blend',
  },
  spatial: {
    title: 'Spatial Stage & Sub Separation',
    role: 'Mid/Side stereo matrix, binaural crossfeed & <100Hz theater sub isolation',
  },
  reverb: {
    title: 'Concert Hall Convolution Reverb',
    role: 'Early reflections, pre-delay gap & damped acoustic room tail',
  },
  hearing: {
    title: 'Adaptive L/R Ear Calibration',
    role: 'Independent Left/Right 10-band hearing compensation EQ',
  },
  compressor: {
    title: 'RMS/Peak Dynamics Compressor',
    role: 'Soft-knee envelope follower with attack, release & makeup gain',
  },
  limiter: {
    title: 'True-Peak Lookahead Limiter',
    role: 'Zero-overshoot ceiling protection at -0.5 dBTP',
  },
};

export const DSP_SOUND_PROFILES: DspSoundProfile[] = [
  {
    id: 'soundalive_plus',
    name: 'SoundAlive+ Signature',
    subtitle: 'Balanced Tamil mastering: tight sub-bass, vocal warmth & airy stereo stage',
    eqGains: [2.5, 3.0, 1.5, -1.0, 0.5, 1.5, 2.0, 2.5, 3.0, 2.0],
    bassEnabled: true,
    bassMode: 'punch',
    bassIntensity: 54,
    tubeEnabled: true,
    tubeMode: 'triode',
    tubeDrive: 24,
    spatialEnabled: true,
    spatialMode: 'wide',
    spatialWidth: 66,
    theaterSubSeparation: 78,
    instrumentClarity: 74,
    reverbEnabled: false,
    reverbPreset: 'studio',
    reverbMix: 14,
    compressorEnabled: true,
    compressorMode: 'gentle',
  },
  {
    id: 'kollywood_theater',
    name: 'Kollywood Theater',
    subtitle: 'Deep <100Hz LFE rumble detached cleanly beneath crisp orchestral strings',
    eqGains: [4.5, 4.0, 2.0, -2.0, 0.5, 2.0, 3.0, 3.5, 3.5, 2.5],
    bassEnabled: true,
    bassMode: 'cinema',
    bassIntensity: 78,
    tubeEnabled: true,
    tubeMode: 'pentode',
    tubeDrive: 34,
    spatialEnabled: true,
    spatialMode: 'theater',
    spatialWidth: 82,
    theaterSubSeparation: 92,
    instrumentClarity: 84,
    reverbEnabled: true,
    reverbPreset: 'hall',
    reverbMix: 22,
    compressorEnabled: true,
    compressorMode: 'master',
  },
  {
    id: 'anirudh_kuthu',
    name: 'Anirudh Kuthu Bass',
    subtitle: 'Hard-hitting 62Hz kick slam, crisp hi-hats & club loudness punch',
    eqGains: [5.0, 6.0, 3.0, -1.5, 0.0, 1.5, 2.5, 3.5, 4.0, 3.0],
    bassEnabled: true,
    bassMode: 'club',
    bassIntensity: 88,
    tubeEnabled: true,
    tubeMode: 'pentode',
    tubeDrive: 44,
    spatialEnabled: true,
    spatialMode: 'wide',
    spatialWidth: 70,
    theaterSubSeparation: 82,
    instrumentClarity: 78,
    reverbEnabled: false,
    reverbPreset: 'studio',
    reverbMix: 12,
    compressorEnabled: true,
    compressorMode: 'master',
  },
  {
    id: 'rahman_spatial',
    name: 'A.R. Rahman Spatial Hall',
    subtitle: 'Lush layered stereo width, concert hall depth & shimmering vocal air',
    eqGains: [2.0, 2.5, 1.0, -0.5, 1.0, 2.0, 2.5, 3.0, 4.0, 3.5],
    bassEnabled: true,
    bassMode: 'deep_sub',
    bassIntensity: 58,
    tubeEnabled: true,
    tubeMode: 'class_a',
    tubeDrive: 22,
    spatialEnabled: true,
    spatialMode: 'binaural',
    spatialWidth: 78,
    theaterSubSeparation: 80,
    instrumentClarity: 86,
    reverbEnabled: true,
    reverbPreset: 'hall',
    reverbMix: 26,
    compressorEnabled: true,
    compressorMode: 'gentle',
  },
  {
    id: 'ilaiyaraaja_analog',
    name: '90s Analog Maestro',
    subtitle: 'Warm triode tube tape richness, velvety strings & natural acoustic bass',
    eqGains: [1.5, 2.5, 2.0, 1.0, 1.5, 1.5, 1.0, 0.5, 1.5, 1.0],
    bassEnabled: true,
    bassMode: 'warm',
    bassIntensity: 48,
    tubeEnabled: true,
    tubeMode: 'vintage',
    tubeDrive: 42,
    spatialEnabled: true,
    spatialMode: 'studio',
    spatialWidth: 46,
    theaterSubSeparation: 54,
    instrumentClarity: 68,
    reverbEnabled: true,
    reverbPreset: 'lounge',
    reverbMix: 20,
    compressorEnabled: true,
    compressorMode: 'gentle',
  },
  {
    id: 'tamil_melody_vocal',
    name: 'Melody & Vocal Silk',
    subtitle: 'Forward 1k–4k vocal presence with silky highs and gentle low warmth',
    eqGains: [0.5, 1.5, 1.0, -0.5, 1.5, 3.0, 3.5, 2.5, 2.0, 1.5],
    bassEnabled: true,
    bassMode: 'warm',
    bassIntensity: 38,
    tubeEnabled: true,
    tubeMode: 'triode',
    tubeDrive: 28,
    spatialEnabled: true,
    spatialMode: 'wide',
    spatialWidth: 56,
    theaterSubSeparation: 60,
    instrumentClarity: 76,
    reverbEnabled: true,
    reverbPreset: 'plate',
    reverbMix: 18,
    compressorEnabled: true,
    compressorMode: 'vocal',
  },
  {
    id: 'studio_reference',
    name: 'Studio Flat Reference',
    subtitle: 'Uncolored mastering monitor accuracy with protective true-peak limiting',
    eqGains: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    bassEnabled: false,
    bassMode: 'punch',
    bassIntensity: 0,
    tubeEnabled: false,
    tubeMode: 'class_a',
    tubeDrive: 0,
    spatialEnabled: false,
    spatialMode: 'studio',
    spatialWidth: 50,
    theaterSubSeparation: 0,
    instrumentClarity: 0,
    reverbEnabled: false,
    reverbPreset: 'studio',
    reverbMix: 0,
    compressorEnabled: false,
    compressorMode: 'gentle',
  },
  {
    id: 'deep_sub_woofer',
    name: 'Subwoofer X-Bass',
    subtitle: 'Maximum 31Hz–62Hz earth-shaking sub-bass with harmonic audibility on IEMs',
    eqGains: [6.5, 6.0, 3.5, -2.5, -1.0, 0.5, 1.5, 2.0, 2.5, 1.5],
    bassEnabled: true,
    bassMode: 'deep_sub',
    bassIntensity: 92,
    tubeEnabled: true,
    tubeMode: 'pentode',
    tubeDrive: 30,
    spatialEnabled: true,
    spatialMode: 'wide',
    spatialWidth: 62,
    theaterSubSeparation: 94,
    instrumentClarity: 72,
    reverbEnabled: false,
    reverbPreset: 'room',
    reverbMix: 14,
    compressorEnabled: true,
    compressorMode: 'master',
  },
  {
    id: 'binaural_headphones',
    name: '3D Binaural IEM',
    subtitle: 'Out-of-head ITD crossfeed + spatial height tailored for headphones & earbuds',
    eqGains: [2.0, 2.5, 1.0, -1.0, 0.5, 2.0, 2.5, 3.0, 3.5, 3.0],
    bassEnabled: true,
    bassMode: 'punch',
    bassIntensity: 52,
    tubeEnabled: true,
    tubeMode: 'class_a',
    tubeDrive: 20,
    spatialEnabled: true,
    spatialMode: 'binaural',
    spatialWidth: 76,
    theaterSubSeparation: 72,
    instrumentClarity: 84,
    reverbEnabled: true,
    reverbPreset: 'room',
    reverbMix: 16,
    compressorEnabled: true,
    compressorMode: 'gentle',
  },
  {
    id: 'pure_tube_warmth',
    name: 'Pure Vacuum Tube',
    subtitle: 'Rich second-order triode glow that tames harsh digital top-end',
    eqGains: [1.5, 2.0, 2.0, 0.5, 1.0, 1.0, 0.5, -0.5, 0.0, -1.0],
    bassEnabled: true,
    bassMode: 'warm',
    bassIntensity: 46,
    tubeEnabled: true,
    tubeMode: 'triode',
    tubeDrive: 56,
    spatialEnabled: true,
    spatialMode: 'studio',
    spatialWidth: 54,
    theaterSubSeparation: 50,
    instrumentClarity: 60,
    reverbEnabled: true,
    reverbPreset: 'lounge',
    reverbMix: 18,
    compressorEnabled: true,
    compressorMode: 'gentle',
  },
  {
    id: 'live_arena',
    name: 'Live Stadium Concert',
    subtitle: 'Expansive arena reverb tail, crowd energy highs & big PA low-end',
    eqGains: [4.0, 4.5, 2.0, -1.0, 0.5, 2.0, 3.0, 3.5, 4.5, 3.5],
    bassEnabled: true,
    bassMode: 'club',
    bassIntensity: 74,
    tubeEnabled: true,
    tubeMode: 'pentode',
    tubeDrive: 36,
    spatialEnabled: true,
    spatialMode: 'theater',
    spatialWidth: 86,
    theaterSubSeparation: 82,
    instrumentClarity: 80,
    reverbEnabled: true,
    reverbPreset: 'arena',
    reverbMix: 30,
    compressorEnabled: true,
    compressorMode: 'broadcast',
  },
  {
    id: 'car_audio_drive',
    name: 'Car Highway Drive',
    subtitle: 'Road-noise bass compensation + clear mid-highs for driving',
    eqGains: [5.0, 4.5, 2.5, -1.5, 1.0, 2.5, 3.0, 3.0, 3.5, 2.5],
    bassEnabled: true,
    bassMode: 'deep_sub',
    bassIntensity: 78,
    tubeEnabled: false,
    tubeMode: 'class_a',
    tubeDrive: 18,
    spatialEnabled: true,
    spatialMode: 'speaker',
    spatialWidth: 74,
    theaterSubSeparation: 76,
    instrumentClarity: 78,
    reverbEnabled: false,
    reverbPreset: 'studio',
    reverbMix: 10,
    compressorEnabled: true,
    compressorMode: 'broadcast',
  },
  {
    id: 'late_night_drc',
    name: 'Late Night Comfort',
    subtitle: 'Dynamic range compression keeps quiet melodies clear without loud spikes',
    eqGains: [1.5, 2.0, 1.0, 0.0, 1.0, 2.0, 2.0, 1.0, 0.5, -0.5],
    bassEnabled: true,
    bassMode: 'warm',
    bassIntensity: 42,
    tubeEnabled: true,
    tubeMode: 'class_a',
    tubeDrive: 24,
    spatialEnabled: true,
    spatialMode: 'binaural',
    spatialWidth: 52,
    theaterSubSeparation: 55,
    instrumentClarity: 68,
    reverbEnabled: false,
    reverbPreset: 'room',
    reverbMix: 12,
    compressorEnabled: true,
    compressorMode: 'night',
  },
  {
    id: 'crystal_acoustic',
    name: 'Acoustic Unplugged',
    subtitle: 'Sparkling 8k–16k pluck detail, clean bass & intimate wooden room air',
    eqGains: [0.5, 1.0, 0.5, -1.5, 0.5, 2.0, 3.0, 4.0, 5.0, 4.5],
    bassEnabled: true,
    bassMode: 'punch',
    bassIntensity: 32,
    tubeEnabled: true,
    tubeMode: 'class_a',
    tubeDrive: 20,
    spatialEnabled: true,
    spatialMode: 'wide',
    spatialWidth: 68,
    theaterSubSeparation: 64,
    instrumentClarity: 90,
    reverbEnabled: true,
    reverbPreset: 'room',
    reverbMix: 20,
    compressorEnabled: true,
    compressorMode: 'gentle',
  },
];

const DEFAULT_EQ_Q: TenBandTuple = [0.9, 1.0, 1.1, 1.15, 1.15, 1.15, 1.15, 1.1, 1.0, 0.9];
const DEFAULT_EQ_SHAPES: TenBandShapeTuple = [
  'lowshelf',
  'peaking',
  'peaking',
  'peaking',
  'peaking',
  'peaking',
  'peaking',
  'peaking',
  'peaking',
  'highshelf',
];

export function createDefaultDspState(): DspEngineState {
  const sig = DSP_SOUND_PROFILES[0]!;
  const bass = BASS_MODE_DEFAULTS[sig.bassMode];
  const tube = TUBE_MODE_DEFAULTS[sig.tubeMode];
  const spatial = SPATIAL_MODE_DEFAULTS[sig.spatialMode];
  const reverb = REVERB_PRESET_DEFAULTS[sig.reverbPreset];
  const comp = COMPRESSOR_MODE_DEFAULTS[sig.compressorMode];

  return {
    profileId: sig.id,
    outputTarget: 'auto',
    masterBypass: false,
    inputGainDb: 0,
    outputGainDb: 0,
    adaptiveSoundEnabled: true,
    adaptiveSoundStrength: 70,
    theaterSubSeparation: sig.theaterSubSeparation,
    instrumentClarity: sig.instrumentClarity,

    eqEnabled: true,
    eqGains: [...sig.eqGains] as TenBandTuple,
    eqQ: [...DEFAULT_EQ_Q] as TenBandTuple,
    eqShapes: [...DEFAULT_EQ_SHAPES] as TenBandShapeTuple,
    eqHpfEnabled: true,
    eqHpfHz: 24,
    eqLpfEnabled: false,
    eqLpfHz: 18500,

    bassEnabled: sig.bassEnabled,
    bassMode: sig.bassMode,
    bassIntensity: sig.bassIntensity,
    bassFreqHz: bass.bassFreqHz,
    bassSubLevel: bass.bassSubLevel,
    bassHarmonics: bass.bassHarmonics,
    bassSaturation: bass.bassSaturation,
    bassBlend: bass.bassBlend,

    tubeEnabled: sig.tubeEnabled,
    tubeMode: sig.tubeMode,
    tubeDrive: sig.tubeDrive,
    tubeBias: tube.tubeBias,
    tubeOddEvenMix: tube.tubeOddEvenMix,
    tubeHarmonics: tube.tubeHarmonics,
    tubeOutputDb: tube.tubeOutputDb,
    tubeBlend: tube.tubeBlend,

    spatialEnabled: sig.spatialEnabled,
    spatialMode: sig.spatialMode,
    spatialWidth: sig.spatialWidth,
    spatialDepth: spatial.spatialDepth,
    spatialCrossfeed: spatial.spatialCrossfeed,
    spatialHeight: spatial.spatialHeight,
    spatialDialog: spatial.spatialDialog,
    spatialBlend: spatial.spatialBlend,

    reverbEnabled: sig.reverbEnabled,
    reverbPreset: sig.reverbPreset,
    reverbRoomSize: reverb.reverbRoomSize,
    reverbDecaySec: reverb.reverbDecaySec,
    reverbDamping: reverb.reverbDamping,
    reverbPreDelayMs: reverb.reverbPreDelayMs,
    reverbDiffusion: reverb.reverbDiffusion,
    reverbMix: sig.reverbMix,

    hearingEnabled: false,
    hearingLeftDb: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    hearingRightDb: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],

    compressorEnabled: sig.compressorEnabled,
    compressorMode: sig.compressorMode,
    compThresholdDb: comp.compThresholdDb,
    compRatio: comp.compRatio,
    compAttackMs: comp.compAttackMs,
    compReleaseMs: comp.compReleaseMs,
    compKneeDb: comp.compKneeDb,
    compMakeupDb: comp.compMakeupDb,

    limiterEnabled: true,
    limiterCeilingDb: -0.5,
    limiterReleaseMs: 80,

    moduleOrder: ['eq', 'bass', 'tube', 'spatial', 'reverb', 'hearing', 'compressor', 'limiter'],
  };
}

export function applyDspProfile(prev: DspEngineState, profileId: string): DspEngineState {
  const preset = DSP_SOUND_PROFILES.find((p) => p.id === profileId);
  if (!preset) return prev;
  const bass = BASS_MODE_DEFAULTS[preset.bassMode];
  const tube = TUBE_MODE_DEFAULTS[preset.tubeMode];
  const spatial = SPATIAL_MODE_DEFAULTS[preset.spatialMode];
  const reverb = REVERB_PRESET_DEFAULTS[preset.reverbPreset];
  const comp = COMPRESSOR_MODE_DEFAULTS[preset.compressorMode];

  return {
    ...prev,
    profileId: preset.id,
    masterBypass: false,
    eqEnabled: true,
    eqGains: [...preset.eqGains] as TenBandTuple,
    theaterSubSeparation: preset.theaterSubSeparation,
    instrumentClarity: preset.instrumentClarity,

    bassEnabled: preset.bassEnabled,
    bassMode: preset.bassMode,
    bassIntensity: preset.bassIntensity,
    bassFreqHz: bass.bassFreqHz,
    bassSubLevel: bass.bassSubLevel,
    bassHarmonics: bass.bassHarmonics,
    bassSaturation: bass.bassSaturation,
    bassBlend: bass.bassBlend,

    tubeEnabled: preset.tubeEnabled,
    tubeMode: preset.tubeMode,
    tubeDrive: preset.tubeDrive,
    tubeBias: tube.tubeBias,
    tubeOddEvenMix: tube.tubeOddEvenMix,
    tubeHarmonics: tube.tubeHarmonics,
    tubeOutputDb: tube.tubeOutputDb,
    tubeBlend: tube.tubeBlend,

    spatialEnabled: preset.spatialEnabled,
    spatialMode: preset.spatialMode,
    spatialWidth: preset.spatialWidth,
    spatialDepth: spatial.spatialDepth,
    spatialCrossfeed: spatial.spatialCrossfeed,
    spatialHeight: spatial.spatialHeight,
    spatialDialog: spatial.spatialDialog,
    spatialBlend: spatial.spatialBlend,

    reverbEnabled: preset.reverbEnabled,
    reverbPreset: preset.reverbPreset,
    reverbRoomSize: reverb.reverbRoomSize,
    reverbDecaySec: reverb.reverbDecaySec,
    reverbDamping: reverb.reverbDamping,
    reverbPreDelayMs: reverb.reverbPreDelayMs,
    reverbDiffusion: reverb.reverbDiffusion,
    reverbMix: preset.reverbMix,

    compressorEnabled: preset.compressorEnabled,
    compressorMode: preset.compressorMode,
    compThresholdDb: comp.compThresholdDb,
    compRatio: comp.compRatio,
    compAttackMs: comp.compAttackMs,
    compReleaseMs: comp.compReleaseMs,
    compKneeDb: comp.compKneeDb,
    compMakeupDb: comp.compMakeupDb,
  };
}

export function applyBassModePreset(prev: DspEngineState, mode: BassMode): DspEngineState {
  const def = BASS_MODE_DEFAULTS[mode];
  return {
    ...prev,
    bassEnabled: true,
    bassMode: mode,
    bassIntensity: def.bassIntensity,
    bassFreqHz: def.bassFreqHz,
    bassSubLevel: def.bassSubLevel,
    bassHarmonics: def.bassHarmonics,
    bassSaturation: def.bassSaturation,
    bassBlend: def.bassBlend,
  };
}

export function applyTubeModePreset(prev: DspEngineState, mode: TubeMode): DspEngineState {
  const def = TUBE_MODE_DEFAULTS[mode];
  return {
    ...prev,
    tubeEnabled: true,
    tubeMode: mode,
    tubeDrive: def.tubeDrive,
    tubeBias: def.tubeBias,
    tubeOddEvenMix: def.tubeOddEvenMix,
    tubeHarmonics: def.tubeHarmonics,
    tubeOutputDb: def.tubeOutputDb,
    tubeBlend: def.tubeBlend,
  };
}

export function applySpatialModePreset(prev: DspEngineState, mode: SpatialMode): DspEngineState {
  const def = SPATIAL_MODE_DEFAULTS[mode];
  return {
    ...prev,
    spatialEnabled: true,
    spatialMode: mode,
    spatialWidth: def.spatialWidth,
    spatialDepth: def.spatialDepth,
    spatialCrossfeed: def.spatialCrossfeed,
    spatialHeight: def.spatialHeight,
    spatialDialog: def.spatialDialog,
    spatialBlend: def.spatialBlend,
    theaterSubSeparation: def.theaterSubSeparation,
    instrumentClarity: def.instrumentClarity,
  };
}

export function applyReverbPreset(prev: DspEngineState, preset: ReverbPresetId): DspEngineState {
  if (preset === 'custom') {
    return { ...prev, reverbEnabled: true, reverbPreset: 'custom' };
  }
  const def = REVERB_PRESET_DEFAULTS[preset];
  return {
    ...prev,
    reverbEnabled: true,
    reverbPreset: preset,
    reverbRoomSize: def.reverbRoomSize,
    reverbDecaySec: def.reverbDecaySec,
    reverbDamping: def.reverbDamping,
    reverbPreDelayMs: def.reverbPreDelayMs,
    reverbDiffusion: def.reverbDiffusion,
    reverbMix: def.reverbMix,
  };
}

export function applyCompressorModePreset(
  prev: DspEngineState,
  mode: CompressorMode
): DspEngineState {
  const def = COMPRESSOR_MODE_DEFAULTS[mode];
  return {
    ...prev,
    compressorEnabled: true,
    compressorMode: mode,
    compThresholdDb: def.compThresholdDb,
    compRatio: def.compRatio,
    compAttackMs: def.compAttackMs,
    compReleaseMs: def.compReleaseMs,
    compKneeDb: def.compKneeDb,
    compMakeupDb: def.compMakeupDb,
  };
}

export function reorderDspModule(
  order: DspModuleId[],
  fromIdx: number,
  toIdx: number
): DspModuleId[] {
  if (
    fromIdx < 0 ||
    toIdx < 0 ||
    fromIdx >= order.length ||
    toIdx >= order.length ||
    fromIdx === toIdx
  ) {
    return order;
  }
  const next = [...order];
  const [moved] = next.splice(fromIdx, 1);
  if (moved) {
    next.splice(toIdx, 0, moved);
  }
  return next;
}

export function sanitizeDspState(raw: unknown): DspEngineState {
  const base = createDefaultDspState();
  if (!raw || typeof raw !== 'object') return base;
  const obj = raw as Partial<DspEngineState>;
  const validTen = (arr: unknown, fallback: TenBandTuple, min: number, max: number): TenBandTuple => {
    if (!Array.isArray(arr) || arr.length !== 10) return fallback;
    return arr.map((v, i) =>
      typeof v === 'number' && Number.isFinite(v) ? Math.max(min, Math.min(max, v)) : fallback[i]!
    ) as TenBandTuple;
  };

  const validOrder = (arr: unknown): DspModuleId[] => {
    const req: DspModuleId[] = [
      'eq',
      'bass',
      'tube',
      'spatial',
      'reverb',
      'hearing',
      'compressor',
      'limiter',
    ];
    if (!Array.isArray(arr)) return base.moduleOrder;
    const filtered = arr.filter((m): m is DspModuleId => req.includes(m as DspModuleId));
    for (const m of req) {
      if (!filtered.includes(m)) filtered.push(m);
    }
    return filtered;
  };

  return {
    ...base,
    ...obj,
    eqGains: validTen(obj.eqGains, base.eqGains, -12, 12),
    eqQ: validTen(obj.eqQ, base.eqQ, 0.4, 4.0),
    hearingLeftDb: validTen(obj.hearingLeftDb, base.hearingLeftDb, -12, 12),
    hearingRightDb: validTen(obj.hearingRightDb, base.hearingRightDb, -12, 12),
    eqShapes:
      Array.isArray(obj.eqShapes) && obj.eqShapes.length === 10
        ? (obj.eqShapes.map((s, i) =>
            s === 'peaking' || s === 'lowshelf' || s === 'highshelf' ? s : base.eqShapes[i]!
          ) as TenBandShapeTuple)
        : base.eqShapes,
    moduleOrder: validOrder(obj.moduleOrder),
  };
}

export function createTubeModeCurve(
  mode: TubeMode,
  drivePct: number,
  bias: number,
  oddEvenMixPct: number,
  points = 256
): Float32Array<ArrayBuffer> {
  const curve = new Float32Array(new ArrayBuffer(points * 4));
  const driveNorm = Math.max(0, Math.min(1, drivePct / 100));
  if (driveNorm <= 0.005) {
    for (let i = 0; i < points; i++) {
      curve[i] = (i * 2) / (points - 1) - 1;
    }
    return curve;
  }

  const modeDriveMul =
    mode === 'overdrive'
      ? 4.6
      : mode === 'pentode'
        ? 3.2
        : mode === 'vintage'
          ? 2.7
          : mode === 'triode'
            ? 2.3
            : 1.7;
  const k = 1 + driveNorm * modeDriveMul;
  const evenRatio = Math.max(0, Math.min(1, oddEvenMixPct / 100));
  const clampedBias = Math.max(-0.4, Math.min(0.4, bias));

  const evalShape = (x: number) => {
    const biased = x + clampedBias * 0.45 * driveNorm;
    const tanhPart = Math.tanh(k * biased) / Math.tanh(k);
    const asymPart =
      biased >= 0
        ? Math.tanh(k * 1.15 * biased) / Math.tanh(k * 1.15)
        : Math.tanh(k * 0.85 * biased) / Math.tanh(k * 0.85);
    const blended = tanhPart * (1 - evenRatio * 0.65) + asymPart * (evenRatio * 0.65);
    return Math.max(-1, Math.min(1, blended));
  };

  const dcOffset = evalShape(0);
  for (let i = 0; i < points; i++) {
    const x = (i * 2) / (points - 1) - 1;
    const y = evalShape(x) - dcOffset * (1 - Math.abs(x));
    curve[i] = Math.max(-1, Math.min(1, y));
  }
  return curve;
}

export interface BiquadCoeffs {
  b0: number;
  b1: number;
  b2: number;
  a1: number;
  a2: number;
}

export function designBiquadFilter(
  type: 'peaking' | 'lowshelf' | 'highshelf' | 'highpass' | 'lowpass',
  freqHz: number,
  sampleRate: number,
  q: number,
  gainDb = 0
): BiquadCoeffs {
  const safeFs = Math.max(8000, sampleRate);
  const clampedF = Math.max(12, Math.min(safeFs * 0.47, freqHz));
  const w0 = (2 * Math.PI * clampedF) / safeFs;
  const cosW0 = Math.cos(w0);
  const sinW0 = Math.sin(w0);
  const safeQ = Math.max(0.25, Math.min(10, q));
  const A = Math.pow(10, gainDb / 40);

  let b0 = 1;
  let b1 = 0;
  let b2 = 0;
  let a0 = 1;
  let a1 = 0;
  let a2 = 0;

  if (type === 'peaking') {
    const alpha = sinW0 / (2 * safeQ);
    b0 = 1 + alpha * A;
    b1 = -2 * cosW0;
    b2 = 1 - alpha * A;
    a0 = 1 + alpha / A;
    a1 = -2 * cosW0;
    a2 = 1 - alpha / A;
  } else if (type === 'lowshelf') {
    const S = Math.max(0.3, Math.min(2.0, safeQ));
    const alpha = (sinW0 / 2) * Math.sqrt((A + 1 / A) * (1 / S - 1) + 2);
    const twoSqrtAAlpha = 2 * Math.sqrt(A) * alpha;
    b0 = A * (A + 1 - (A - 1) * cosW0 + twoSqrtAAlpha);
    b1 = 2 * A * (A - 1 - (A + 1) * cosW0);
    b2 = A * (A + 1 - (A - 1) * cosW0 - twoSqrtAAlpha);
    a0 = A + 1 + (A - 1) * cosW0 + twoSqrtAAlpha;
    a1 = -2 * (A - 1 + (A + 1) * cosW0);
    a2 = A + 1 + (A - 1) * cosW0 - twoSqrtAAlpha;
  } else if (type === 'highshelf') {
    const S = Math.max(0.3, Math.min(2.0, safeQ));
    const alpha = (sinW0 / 2) * Math.sqrt((A + 1 / A) * (1 / S - 1) + 2);
    const twoSqrtAAlpha = 2 * Math.sqrt(A) * alpha;
    b0 = A * (A + 1 + (A - 1) * cosW0 + twoSqrtAAlpha);
    b1 = -2 * A * (A - 1 + (A + 1) * cosW0);
    b2 = A * (A + 1 + (A - 1) * cosW0 - twoSqrtAAlpha);
    a0 = A + 1 - (A - 1) * cosW0 + twoSqrtAAlpha;
    a1 = 2 * (A - 1 - (A + 1) * cosW0);
    a2 = A + 1 - (A - 1) * cosW0 - twoSqrtAAlpha;
  } else if (type === 'highpass') {
    const alpha = sinW0 / (2 * safeQ);
    b0 = (1 + cosW0) / 2;
    b1 = -(1 + cosW0);
    b2 = (1 + cosW0) / 2;
    a0 = 1 + alpha;
    a1 = -2 * cosW0;
    a2 = 1 - alpha;
  } else {
    // lowpass
    const alpha = sinW0 / (2 * safeQ);
    b0 = (1 - cosW0) / 2;
    b1 = 1 - cosW0;
    b2 = (1 - cosW0) / 2;
    a0 = 1 + alpha;
    a1 = -2 * cosW0;
    a2 = 1 - alpha;
  }

  return {
    b0: b0 / a0,
    b1: b1 / a0,
    b2: b2 / a0,
    a1: a1 / a0,
    a2: a2 / a0,
  };
}

function evalBiquadMagDb(c: BiquadCoeffs, freqHz: number, sampleRate: number): number {
  const w = (2 * Math.PI * freqHz) / Math.max(8000, sampleRate);
  const cos1 = Math.cos(w);
  const sin1 = Math.sin(w);
  const cos2 = Math.cos(2 * w);
  const sin2 = Math.sin(2 * w);

  const numRe = c.b0 + c.b1 * cos1 + c.b2 * cos2;
  const numIm = -c.b1 * sin1 - c.b2 * sin2;
  const denRe = 1 + c.a1 * cos1 + c.a2 * cos2;
  const denIm = -c.a1 * sin1 - c.a2 * sin2;

  const magSq = (numRe * numRe + numIm * numIm) / Math.max(1e-12, denRe * denRe + denIm * denIm);
  return 10 * Math.log10(Math.max(1e-8, magSq));
}

export function computeDspFrequencyResponseCurve(
  dspState: DspEngineState,
  sampleRate = 48000,
  numPoints = 64
): {
  freqsHz: number[];
  magDb: number[];
  leftMagDb: number[];
  rightMagDb: number[];
} {
  const freqsHz: number[] = [];
  const magDb: number[] = [];
  const leftMagDb: number[] = [];
  const rightMagDb: number[] = [];

  const fMin = 20;
  const fMax = 20000;
  for (let i = 0; i < numPoints; i++) {
    freqsHz.push(fMin * Math.pow(fMax / fMin, i / Math.max(1, numPoints - 1)));
  }

  if (dspState.masterBypass) {
    for (let i = 0; i < numPoints; i++) {
      magDb.push(0);
      leftMagDb.push(0);
      rightMagDb.push(0);
    }
    return { freqsHz, magDb, leftMagDb, rightMagDb };
  }

  const sharedFilters: BiquadCoeffs[] = [];
  if (dspState.eqEnabled) {
    if (dspState.eqHpfEnabled) {
      sharedFilters.push(designBiquadFilter('highpass', dspState.eqHpfHz, sampleRate, 0.707));
    }
    if (dspState.eqLpfEnabled) {
      sharedFilters.push(designBiquadFilter('lowpass', dspState.eqLpfHz, sampleRate, 0.707));
    }
    for (let b = 0; b < 10; b++) {
      const gain = dspState.eqGains[b] ?? 0;
      if (Math.abs(gain) > 0.05) {
        sharedFilters.push(
          designBiquadFilter(
            dspState.eqShapes[b] ?? 'peaking',
            EQ_BAND_FREQUENCIES[b]!,
            sampleRate,
            dspState.eqQ[b] ?? 1.0,
            gain
          )
        );
      }
    }
  }

  if (dspState.bassEnabled) {
    const blend = (dspState.bassBlend ?? 75) / 100;
    const subBoost = ((dspState.bassIntensity * 0.055 + dspState.bassSubLevel * 0.035) * blend);
    if (subBoost > 0.05) {
      sharedFilters.push(
        designBiquadFilter('lowshelf', dspState.bassFreqHz, sampleRate, 0.75, subBoost)
      );
    }
  }

  if (dspState.spatialEnabled) {
    const airGain = ((dspState.instrumentClarity ?? 72) / 100) * 2.4 + (dspState.spatialHeight / 100) * 1.4;
    if (airGain > 0.1) {
      sharedFilters.push(designBiquadFilter('highshelf', 6500, sampleRate, 0.85, airGain));
    }
    const subSep = (dspState.theaterSubSeparation ?? 78) / 100;
    if (subSep > 0.1) {
      sharedFilters.push(designBiquadFilter('peaking', 205, sampleRate, 1.5, -2.2 * subSep));
    }
  }

  const leftFilters: BiquadCoeffs[] = [];
  const rightFilters: BiquadCoeffs[] = [];
  if (dspState.hearingEnabled) {
    for (let b = 0; b < 10; b++) {
      const lGain = dspState.hearingLeftDb[b] ?? 0;
      const rGain = dspState.hearingRightDb[b] ?? 0;
      if (Math.abs(lGain) > 0.05) {
        leftFilters.push(
          designBiquadFilter('peaking', EQ_BAND_FREQUENCIES[b]!, sampleRate, 1.15, lGain)
        );
      }
      if (Math.abs(rGain) > 0.05) {
        rightFilters.push(
          designBiquadFilter('peaking', EQ_BAND_FREQUENCIES[b]!, sampleRate, 1.15, rGain)
        );
      }
    }
  }

  const trimDb = dspState.inputGainDb * 0.25 + dspState.outputGainDb;
  for (let i = 0; i < numPoints; i++) {
    const f = freqsHz[i]!;
    let sum = trimDb;
    for (const c of sharedFilters) {
      sum += evalBiquadMagDb(c, f, sampleRate);
    }
    let lSum = sum;
    for (const c of leftFilters) {
      lSum += evalBiquadMagDb(c, f, sampleRate);
    }
    let rSum = sum;
    for (const c of rightFilters) {
      rSum += evalBiquadMagDb(c, f, sampleRate);
    }
    magDb.push(Number(Math.max(-18, Math.min(18, sum)).toFixed(2)));
    leftMagDb.push(Number(Math.max(-18, Math.min(18, lSum)).toFixed(2)));
    rightMagDb.push(Number(Math.max(-18, Math.min(18, rSum)).toFixed(2)));
  }

  return { freqsHz, magDb, leftMagDb, rightMagDb };
}

export function generateTestSignalBuffer(
  type: TestSignalType,
  sampleRate = 48000,
  durationSec = 1.8,
  freqHz = 1000,
  levelDbfs = -14
): { left: Float32Array; right: Float32Array } {
  const len = Math.max(256, Math.round(sampleRate * durationSec));
  const left = new Float32Array(len);
  const right = new Float32Array(len);
  const amp = Math.pow(10, levelDbfs / 20);
  const fadeSamples = Math.min(Math.floor(len * 0.05), Math.round(sampleRate * 0.02));

  // Deterministic PRNG for reproducible tests
  let seed = 0x12345678;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return (seed / 0xffffffff) * 2 - 1;
  };

  let b0 = 0;
  let b1 = 0;
  let b2 = 0;
  let b3 = 0;
  let b4 = 0;
  let b5 = 0;
  let b6 = 0;

  const fStart = 20;
  const fEnd = 20000;
  const kSweep = Math.log(fEnd / fStart);

  for (let i = 0; i < len; i++) {
    const t = i / sampleRate;
    let env = 1;
    if (i < fadeSamples) env = i / Math.max(1, fadeSamples);
    else if (i > len - fadeSamples) env = (len - i) / Math.max(1, fadeSamples);

    if (type === 'sine') {
      const s = Math.sin(2 * Math.PI * freqHz * t) * amp * env;
      left[i] = s;
      right[i] = s;
    } else if (type === 'ear_tone_left') {
      left[i] = Math.sin(2 * Math.PI * freqHz * t) * amp * env;
      right[i] = 0;
    } else if (type === 'ear_tone_right') {
      left[i] = 0;
      right[i] = Math.sin(2 * Math.PI * freqHz * t) * amp * env;
    } else if (type === 'sweep') {
      const phase =
        (2 * Math.PI * fStart * durationSec * (Math.exp((kSweep * t) / durationSec) - 1)) /
        kSweep;
      const s = Math.sin(phase) * amp * env;
      left[i] = s;
      right[i] = s;
    } else if (type === 'white') {
      left[i] = rand() * amp * env;
      right[i] = rand() * amp * env;
    } else if (type === 'pink') {
      const w = rand();
      b0 = 0.99886 * b0 + w * 0.0555179;
      b1 = 0.99332 * b1 + w * 0.0750759;
      b2 = 0.969 * b2 + w * 0.153852;
      b3 = 0.8665 * b3 + w * 0.3104856;
      b4 = 0.55 * b4 + w * 0.5329522;
      b5 = -0.7616 * b5 - w * 0.016898;
      const pink = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11;
      b6 = w * 0.115926;
      left[i] = Math.max(-1, Math.min(1, pink * amp * 1.8 * env));
      right[i] = left[i]!;
    } else {
      // impulse
      const impIdx = Math.floor(sampleRate * 0.05);
      left[i] = i === impIdx ? amp : 0;
      right[i] = i === impIdx ? amp : 0;
    }
  }

  return { left, right };
}

export function parseWavFile(
  arrayBuffer: ArrayBuffer
): { sampleRate: number; left: Float32Array; right: Float32Array } | null {
  if (!arrayBuffer || arrayBuffer.byteLength < 44) return null;
  const view = new DataView(arrayBuffer);
  const readTag = (offset: number) =>
    String.fromCharCode(
      view.getUint8(offset),
      view.getUint8(offset + 1),
      view.getUint8(offset + 2),
      view.getUint8(offset + 3)
    );

  if (readTag(0) !== 'RIFF' || readTag(8) !== 'WAVE') return null;

  let offset = 12;
  let audioFormat = 0;
  let channels = 0;
  let sampleRate = 0;
  let bitsPerSample = 0;
  let dataOffset = -1;
  let dataSize = 0;

  while (offset + 8 <= view.byteLength) {
    const chunkId = readTag(offset);
    const chunkSize = view.getUint32(offset + 4, true);
    const payloadOffset = offset + 8;

    if (chunkId === 'fmt ' && chunkSize >= 16 && payloadOffset + 16 <= view.byteLength) {
      audioFormat = view.getUint16(payloadOffset, true);
      channels = view.getUint16(payloadOffset + 2, true);
      sampleRate = view.getUint32(payloadOffset + 4, true);
      bitsPerSample = view.getUint16(payloadOffset + 14, true);
    } else if (chunkId === 'data') {
      dataOffset = payloadOffset;
      dataSize = Math.min(chunkSize, view.byteLength - payloadOffset);
      break;
    }

    offset = payloadOffset + chunkSize + (chunkSize % 2);
  }

  if (
    dataOffset < 0 ||
    dataSize <= 0 ||
    (audioFormat !== 1 && audioFormat !== 3) ||
    channels < 1 ||
    channels > 2 ||
    sampleRate < 8000
  ) {
    return null;
  }

  const bytesPerSample = bitsPerSample / 8;
  if (![1, 2, 3, 4].includes(bytesPerSample)) return null;

  const frameBytes = bytesPerSample * channels;
  const maxFrames = Math.min(Math.floor(dataSize / frameBytes), sampleRate * 15);
  if (maxFrames <= 0) return null;

  const left = new Float32Array(maxFrames);
  const right = new Float32Array(maxFrames);

  const readSample = (bytePos: number): number => {
    if (audioFormat === 3 && bitsPerSample === 32) {
      return Math.max(-1, Math.min(1, view.getFloat32(bytePos, true)));
    }
    if (bitsPerSample === 8) {
      return (view.getUint8(bytePos) - 128) / 128;
    }
    if (bitsPerSample === 16) {
      return view.getInt16(bytePos, true) / 32768;
    }
    if (bitsPerSample === 24) {
      const b0 = view.getUint8(bytePos);
      const b1 = view.getUint8(bytePos + 1);
      const b2 = view.getInt8(bytePos + 2);
      const val = (b2 << 16) | (b1 << 8) | b0;
      return val / 8388608;
    }
    return view.getInt32(bytePos, true) / 2147483648;
  };

  for (let i = 0; i < maxFrames; i++) {
    const base = dataOffset + i * frameBytes;
    const l = readSample(base);
    const r = channels === 2 ? readSample(base + bytesPerSample) : l;
    left[i] = l;
    right[i] = r;
  }

  return { sampleRate, left, right };
}

class OfflineBiquad {
  private z1 = 0;
  private z2 = 0;
  constructor(private readonly c: BiquadCoeffs) {}
  process(x: number): number {
    const y = this.c.b0 * x + this.z1;
    this.z1 = this.c.b1 * x - this.c.a1 * y + this.z2;
    this.z2 = this.c.b2 * x - this.c.a2 * y;
    return y;
  }
}

function applyOfflineBiquadPair(
  left: Float32Array,
  right: Float32Array,
  coeffs: BiquadCoeffs
): void {
  const fl = new OfflineBiquad(coeffs);
  const fr = new OfflineBiquad(coeffs);
  for (let i = 0; i < left.length; i++) {
    left[i] = fl.process(left[i]!);
    right[i] = fr.process(right[i]!);
  }
}

export function processStereoBlockOffline(
  inputLeft: Float32Array,
  inputRight: Float32Array,
  sampleRate: number,
  dspState: DspEngineState
): { left: Float32Array; right: Float32Array; gainReductionDb: number } {
  const len = Math.min(inputLeft.length, inputRight.length);
  const left = new Float32Array(len);
  const right = new Float32Array(len);
  left.set(inputLeft.subarray(0, len));
  right.set(inputRight.subarray(0, len));

  if (dspState.masterBypass) {
    return { left, right, gainReductionDb: 0 };
  }

  const inGain = Math.pow(10, dspState.inputGainDb / 20);
  if (Math.abs(inGain - 1) > 1e-4) {
    for (let i = 0; i < len; i++) {
      left[i] = left[i]! * inGain;
      right[i] = right[i]! * inGain;
    }
  }

  let peakGainReductionDb = 0;

  for (const mod of dspState.moduleOrder) {
    if (mod === 'eq' && dspState.eqEnabled) {
      if (dspState.eqHpfEnabled) {
        applyOfflineBiquadPair(
          left,
          right,
          designBiquadFilter('highpass', dspState.eqHpfHz, sampleRate, 0.707)
        );
      }
      if (dspState.eqLpfEnabled) {
        applyOfflineBiquadPair(
          left,
          right,
          designBiquadFilter('lowpass', dspState.eqLpfHz, sampleRate, 0.707)
        );
      }
      for (let b = 0; b < 10; b++) {
        const g = dspState.eqGains[b] ?? 0;
        if (Math.abs(g) > 0.05) {
          applyOfflineBiquadPair(
            left,
            right,
            designBiquadFilter(
              dspState.eqShapes[b] ?? 'peaking',
              EQ_BAND_FREQUENCIES[b]!,
              sampleRate,
              dspState.eqQ[b] ?? 1.0,
              g
            )
          );
        }
      }
    } else if (mod === 'bass' && dspState.bassEnabled) {
      const blend = Math.max(0, Math.min(1, dspState.bassBlend / 100));
      const subGainDb = (dspState.bassIntensity * 0.055 + dspState.bassSubLevel * 0.035) * blend;
      if (subGainDb > 0.05) {
        applyOfflineBiquadPair(
          left,
          right,
          designBiquadFilter('lowshelf', dspState.bassFreqHz, sampleRate, 0.75, subGainDb)
        );
      }
      const harmAmount = (dspState.bassHarmonics / 100) * (dspState.bassSaturation / 100) * blend;
      if (harmAmount > 0.01) {
        const lpL = new OfflineBiquad(
          designBiquadFilter('lowpass', Math.min(180, dspState.bassFreqHz * 1.8), sampleRate, 0.707)
        );
        const lpR = new OfflineBiquad(
          designBiquadFilter('lowpass', Math.min(180, dspState.bassFreqHz * 1.8), sampleRate, 0.707)
        );
        for (let i = 0; i < len; i++) {
          const lowL = lpL.process(left[i]!);
          const lowR = lpR.process(right[i]!);
          left[i] = left[i]! + (Math.tanh(lowL * 2.5) - lowL) * harmAmount * 0.45;
          right[i] = right[i]! + (Math.tanh(lowR * 2.5) - lowR) * harmAmount * 0.45;
        }
      }
    } else if (mod === 'tube' && dspState.tubeEnabled) {
      const curve = createTubeModeCurve(
        dspState.tubeMode,
        dspState.tubeDrive,
        dspState.tubeBias,
        dspState.tubeOddEvenMix,
        512
      );
      const blend = Math.max(0, Math.min(1, dspState.tubeBlend / 100));
      const outGain = Math.pow(10, dspState.tubeOutputDb / 20);
      const sampleCurve = (x: number) => {
        const clamped = Math.max(-1, Math.min(1, x));
        const pos = ((clamped + 1) * 0.5) * (curve.length - 1);
        const idx = Math.floor(pos);
        const frac = pos - idx;
        const a = curve[idx] ?? 0;
        const b = curve[Math.min(curve.length - 1, idx + 1)] ?? a;
        return a + (b - a) * frac;
      };
      for (let i = 0; i < len; i++) {
        const dryL = left[i]!;
        const dryR = right[i]!;
        const wetL = sampleCurve(dryL) * outGain;
        const wetR = sampleCurve(dryR) * outGain;
        left[i] = dryL * (1 - blend) + wetL * blend;
        right[i] = dryR * (1 - blend) + wetR * blend;
      }
    } else if (mod === 'spatial' && dspState.spatialEnabled) {
      const blend = Math.max(0, Math.min(1, dspState.spatialBlend / 100));
      const widthScale = 0.8 + (dspState.spatialWidth / 100) * 0.85;
      const crossfeed = (dspState.spatialCrossfeed / 100) * 0.24;
      const delaySamples = Math.max(1, Math.round(sampleRate * 0.00028));
      const delayBufL = new Float32Array(delaySamples);
      const delayBufR = new Float32Array(delaySamples);
      let dIdx = 0;

      const subSep = (dspState.theaterSubSeparation ?? 78) / 100;
      if (subSep > 0.1) {
        applyOfflineBiquadPair(
          left,
          right,
          designBiquadFilter('peaking', 205, sampleRate, 1.5, -2.2 * subSep)
        );
      }
      const airGain =
        ((dspState.instrumentClarity ?? 72) / 100) * 2.4 + (dspState.spatialHeight / 100) * 1.4;
      if (airGain > 0.1) {
        applyOfflineBiquadPair(
          left,
          right,
          designBiquadFilter('highshelf', 6500, sampleRate, 0.85, airGain)
        );
      }

      for (let i = 0; i < len; i++) {
        const dryL = left[i]!;
        const dryR = right[i]!;
        const mid = 0.5 * (dryL + dryR);
        const side = 0.5 * (dryL - dryR) * widthScale;
        const wideL = mid + side;
        const wideR = mid - side;
        const delayedR = delayBufR[dIdx]!;
        const delayedL = delayBufL[dIdx]!;
        delayBufL[dIdx] = wideL;
        delayBufR[dIdx] = wideR;
        dIdx = (dIdx + 1) % delaySamples;
        const wetL = wideL * (1 - crossfeed * 0.5) + delayedR * crossfeed;
        const wetR = wideR * (1 - crossfeed * 0.5) + delayedL * crossfeed;
        left[i] = dryL * (1 - blend) + wetL * blend;
        right[i] = dryR * (1 - blend) + wetR * blend;
      }
    } else if (mod === 'reverb' && dspState.reverbEnabled && dspState.reverbMix > 0) {
      const mix = Math.max(0, Math.min(0.65, (dspState.reverbMix / 100) * 0.65));
      const preDelay = Math.max(0, Math.round((dspState.reverbPreDelayMs / 1000) * sampleRate));
      const tapTimesSec = [0.019, 0.031, 0.047, 0.067];
      const decayFactor = Math.max(0.2, Math.min(0.88, dspState.reverbDecaySec / 5.5));
      const damp = 1 - (dspState.reverbDamping / 100) * 0.55;
      const tapDelays = tapTimesSec.map((s) =>
        Math.max(16, Math.round(s * (0.6 + dspState.reverbRoomSize / 120) * sampleRate) + preDelay)
      );
      const maxDelay = Math.max(...tapDelays) + 8;
      const ringL = new Float32Array(maxDelay);
      const ringR = new Float32Array(maxDelay);
      let ptr = 0;
      let lpL = 0;
      let lpR = 0;

      for (let i = 0; i < len; i++) {
        const dryL = left[i]!;
        const dryR = right[i]!;
        let tailL = 0;
        let tailR = 0;
        for (let t = 0; t < tapDelays.length; t++) {
          const rIdx = (ptr - tapDelays[t]! + maxDelay) % maxDelay;
          const w = Math.pow(decayFactor, t + 1) * 0.32;
          tailL += ringL[rIdx]! * w;
          tailR += ringR[rIdx]! * w;
        }
        lpL = lpL * (1 - damp) + tailL * damp;
        lpR = lpR * (1 - damp) + tailR * damp;
        ringL[ptr] = dryL + lpR * 0.45 * decayFactor;
        ringR[ptr] = dryR + lpL * 0.45 * decayFactor;
        ptr = (ptr + 1) % maxDelay;
        left[i] = dryL * (1 - mix * 0.35) + lpL * mix;
        right[i] = dryR * (1 - mix * 0.35) + lpR * mix;
      }
    } else if (mod === 'hearing' && dspState.hearingEnabled) {
      for (let b = 0; b < 10; b++) {
        const lg = dspState.hearingLeftDb[b] ?? 0;
        if (Math.abs(lg) > 0.05) {
          const fl = new OfflineBiquad(
            designBiquadFilter('peaking', EQ_BAND_FREQUENCIES[b]!, sampleRate, 1.15, lg)
          );
          for (let i = 0; i < len; i++) left[i] = fl.process(left[i]!);
        }
        const rg = dspState.hearingRightDb[b] ?? 0;
        if (Math.abs(rg) > 0.05) {
          const fr = new OfflineBiquad(
            designBiquadFilter('peaking', EQ_BAND_FREQUENCIES[b]!, sampleRate, 1.15, rg)
          );
          for (let i = 0; i < len; i++) right[i] = fr.process(right[i]!);
        }
      }
    } else if (mod === 'compressor' && dspState.compressorEnabled) {
      const thresh = dspState.compThresholdDb;
      const ratio = Math.max(1, dspState.compRatio);
      const knee = Math.max(0, dspState.compKneeDb);
      const makeup = Math.pow(10, dspState.compMakeupDb / 20);
      const atkCoeff = Math.exp(-1 / Math.max(1, (dspState.compAttackMs / 1000) * sampleRate));
      const relCoeff = Math.exp(-1 / Math.max(1, (dspState.compReleaseMs / 1000) * sampleRate));
      let env = 0;

      for (let i = 0; i < len; i++) {
        const peak = Math.max(Math.abs(left[i]!), Math.abs(right[i]!));
        env = peak > env ? atkCoeff * env + (1 - atkCoeff) * peak : relCoeff * env + (1 - relCoeff) * peak;
        const envDb = 20 * Math.log10(Math.max(1e-6, env));
        let grDb = 0;
        const over = envDb - thresh;
        if (knee > 0 && Math.abs(over) < knee / 2) {
          const x = over + knee / 2;
          grDb = ((1 / ratio - 1) * x * x) / (2 * knee);
        } else if (over > 0) {
          grDb = (1 / ratio - 1) * over;
        }
        if (-grDb > peakGainReductionDb) {
          peakGainReductionDb = -grDb;
        }
        const gain = Math.pow(10, grDb / 20) * makeup;
        left[i] = left[i]! * gain;
        right[i] = right[i]! * gain;
      }
    } else if (mod === 'limiter' && dspState.limiterEnabled) {
      const ceiling = Math.pow(10, dspState.limiterCeilingDb / 20);
      const relCoeff = Math.exp(-1 / Math.max(1, (dspState.limiterReleaseMs / 1000) * sampleRate));
      let gainEnv = 1;
      for (let i = 0; i < len; i++) {
        const peak = Math.max(Math.abs(left[i]!), Math.abs(right[i]!));
        const desired = peak > ceiling ? ceiling / peak : 1;
        gainEnv = desired < gainEnv ? desired : relCoeff * gainEnv + (1 - relCoeff) * desired;
        left[i] = Math.max(-ceiling, Math.min(ceiling, left[i]! * gainEnv));
        right[i] = Math.max(-ceiling, Math.min(ceiling, right[i]! * gainEnv));
      }
    }
  }

  const outGain = Math.pow(10, dspState.outputGainDb / 20);
  if (Math.abs(outGain - 1) > 1e-4) {
    for (let i = 0; i < len; i++) {
      left[i] = left[i]! * outGain;
      right[i] = right[i]! * outGain;
    }
  }

  return {
    left,
    right,
    gainReductionDb: Number(peakGainReductionDb.toFixed(1)),
  };
}

function computeLogSpectrum64(mono: Float32Array, sampleRate: number): number[] {
  const fftSize = 1024;
  const start = Math.max(0, Math.floor((mono.length - fftSize) / 2));
  const real = new Float64Array(fftSize);
  const imag = new Float64Array(fftSize);

  for (let i = 0; i < fftSize; i++) {
    const win = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (fftSize - 1)));
    real[i] = (mono[start + i] ?? 0) * win;
  }

  // Iterative radix-2 Cooley-Tukey FFT
  for (let i = 1, j = 0; i < fftSize; i++) {
    let bit = fftSize >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      const tr = real[i]!;
      real[i] = real[j]!;
      real[j] = tr;
    }
  }

  for (let size = 2; size <= fftSize; size <<= 1) {
    const half = size >> 1;
    const step = (-2 * Math.PI) / size;
    for (let i = 0; i < fftSize; i += size) {
      for (let j = 0; j < half; j++) {
        const angle = j * step;
        const wr = Math.cos(angle);
        const wi = Math.sin(angle);
        const tr = wr * real[i + j + half]! - wi * imag[i + j + half]!;
        const ti = wr * imag[i + j + half]! + wi * real[i + j + half]!;
        real[i + j + half] = real[i + j]! - tr;
        imag[i + j + half] = imag[i + j]! - ti;
        real[i + j] = real[i + j]! + tr;
        imag[i + j] = imag[i + j]! + ti;
      }
    }
  }

  const bins = new Array<number>(64).fill(0);
  const binHz = sampleRate / fftSize;
  const fMin = 20;
  const fMax = 20000;
  for (let b = 0; b < 64; b++) {
    const f0 = fMin * Math.pow(fMax / fMin, b / 64);
    const f1 = fMin * Math.pow(fMax / fMin, (b + 1) / 64);
    const i0 = Math.max(1, Math.min(fftSize / 2 - 1, Math.floor(f0 / binHz)));
    const i1 = Math.max(i0, Math.min(fftSize / 2 - 1, Math.ceil(f1 / binHz)));
    let peak = 0;
    for (let k = i0; k <= i1; k++) {
      const mag = Math.sqrt(real[k]! * real[k]! + imag[k]! * imag[k]!) / (fftSize * 0.25);
      if (mag > peak) peak = mag;
    }
    const db = 20 * Math.log10(Math.max(1e-5, peak));
    bins[b] = Math.max(0, Math.min(1, (db + 72) / 72));
  }
  return bins;
}

export function analyzeStereoBuffers(
  left: Float32Array,
  right: Float32Array,
  sampleRate = 48000,
  gainReductionDb = 0
): DspAnalysisSnapshot {
  const len = Math.min(left.length, right.length);
  if (len === 0) {
    return {
      peakDb: -96,
      rmsDb: -96,
      lufsApprox: -70,
      stereoCorrelation: 1,
      dynamicRangeDb: 0,
      thdPercent: 0,
      gainReductionDb: 0,
      spectrumBins64: new Array(64).fill(0),
    };
  }

  let peak = 0;
  let sumSq = 0;
  let sumLR = 0;
  let sumL2 = 0;
  let sumR2 = 0;
  const mono = new Float32Array(len);

  for (let i = 0; i < len; i++) {
    const l = left[i]!;
    const r = right[i]!;
    mono[i] = 0.5 * (l + r);
    const absMax = Math.max(Math.abs(l), Math.abs(r));
    if (absMax > peak) peak = absMax;
    sumSq += 0.5 * (l * l + r * r);
    sumLR += l * r;
    sumL2 += l * l;
    sumR2 += r * r;
  }

  const rms = Math.sqrt(sumSq / len);
  const peakDb = Number(Math.max(-96, 20 * Math.log10(Math.max(1e-6, peak))).toFixed(1));
  const rmsDb = Number(Math.max(-96, 20 * Math.log10(Math.max(1e-6, rms))).toFixed(1));
  const denom = Math.sqrt(sumL2 * sumR2);
  const stereoCorrelation = denom > 1e-10 ? Number((sumLR / denom).toFixed(2)) : 1;

  return {
    peakDb,
    rmsDb,
    lufsApprox: Number(Math.max(-70, rmsDb - 0.7).toFixed(1)),
    stereoCorrelation,
    dynamicRangeDb: Number(Math.max(0, peakDb - rmsDb).toFixed(1)),
    thdPercent: Number(Math.min(5, Math.max(0.02, gainReductionDb * 0.03 + 0.04)).toFixed(2)),
    gainReductionDb,
    spectrumBins64: computeLogSpectrum64(mono, sampleRate),
  };
}

export function compareReferenceVsDsp(
  left: Float32Array,
  right: Float32Array,
  sampleRate: number,
  dspState: DspEngineState
): WavComparisonResult {
  const maxLen = Math.min(left.length, right.length, sampleRate * 4);
  const dryL = left.subarray(0, maxLen);
  const dryR = right.subarray(0, maxLen);

  const dry = analyzeStereoBuffers(dryL, dryR, sampleRate, 0);
  const proc = processStereoBlockOffline(dryL, dryR, sampleRate, dspState);
  const processed = analyzeStereoBuffers(proc.left, proc.right, sampleRate, proc.gainReductionDb);

  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < 64; i++) {
    const a = dry.spectrumBins64[i] ?? 0;
    const b = processed.spectrumBins64[i] ?? 0;
    dot += a * b;
    normA += a * a;
    normB += b * b;
  }
  const cosine = normA > 0 && normB > 0 ? dot / Math.sqrt(normA * normB) : 1;

  const avgBandDelta = (start: number, end: number) => {
    let diff = 0;
    let count = 0;
    for (let i = start; i < end; i++) {
      const a = Math.max(0.01, dry.spectrumBins64[i] ?? 0.01);
      const b = Math.max(0.01, processed.spectrumBins64[i] ?? 0.01);
      diff += (b - a) * 24;
      count++;
    }
    return Number((diff / Math.max(1, count)).toFixed(1));
  };

  return {
    sampleRate,
    durationSec: Number((maxLen / Math.max(1, sampleRate)).toFixed(2)),
    processedLeft: proc.left,
    processedRight: proc.right,
    spectralSimilarityPct: Number((Math.max(0, Math.min(1, cosine)) * 100).toFixed(1)),
    rmsDeltaDb: Number((processed.rmsDb - dry.rmsDb).toFixed(1)),
    crestDeltaDb: Number((processed.dynamicRangeDb - dry.dynamicRangeDb).toFixed(1)),
    lowBandDeltaDb: avgBandDelta(0, 18),
    midBandDeltaDb: avgBandDelta(18, 44),
    highBandDeltaDb: avgBandDelta(44, 64),
    dry,
    processed,
  };
}

export function computeAdaptiveSongEqOffsets(
  dspState: DspEngineState,
  song?: { mood?: string; title?: string; artist?: string } | null
): TenBandTuple {
  if (!dspState.adaptiveSoundEnabled || dspState.masterBypass || !song) {
    return [0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  }
  const strength = Math.max(0, Math.min(1, dspState.adaptiveSoundStrength / 100));
  const mood = song.mood || 'melody';
  let base: TenBandTuple = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  if (mood === 'kuthu' || mood === 'mass') {
    base = [1.8, 2.0, 0.8, -0.8, 0, 0.6, 1.0, 1.2, 1.4, 0.8];
  } else if (mood === 'melody' || mood === 'romantic') {
    base = [0.6, 0.8, 0.5, -0.4, 0.8, 1.6, 1.8, 1.2, 1.0, 0.8];
  } else if (mood === 'retro') {
    base = [1.0, 1.2, 1.0, 0.4, 0.8, 1.0, 0.8, 0.4, 0.6, 0.4];
  } else if (mood === 'devotional') {
    base = [0.4, 0.6, 0.4, -0.2, 0.8, 1.4, 1.6, 1.4, 1.2, 1.0];
  }
  return base.map((v) => Number((v * strength).toFixed(2))) as TenBandTuple;
}
