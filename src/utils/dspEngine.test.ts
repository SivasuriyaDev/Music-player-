import test from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzeStereoBuffers,
  applyBassModePreset,
  applyCompressorModePreset,
  applyDspProfile,
  applyReverbPreset,
  applySpatialModePreset,
  applyTubeModePreset,
  compareReferenceVsDsp,
  computeAdaptiveSongEqOffsets,
  computeDspFrequencyResponseCurve,
  createDefaultDspState,
  createTubeModeCurve,
  DSP_SOUND_PROFILES,
  generateTestSignalBuffer,
  parseWavFile,
  processStereoBlockOffline,
  reorderDspModule,
  sanitizeDspState,
} from './dspEngine';

test('default DSP state and 14 sound profiles apply cleanly', () => {
  const def = createDefaultDspState();
  assert.equal(def.profileId, 'soundalive_plus');
  assert.equal(def.eqGains.length, 10);
  assert.equal(def.moduleOrder.length, 8);
  assert.equal(DSP_SOUND_PROFILES.length, 14);

  const theater = applyDspProfile(def, 'kollywood_theater');
  assert.equal(theater.profileId, 'kollywood_theater');
  assert.equal(theater.reverbEnabled, true);
  assert.equal(theater.bassMode, 'cinema');

  const club = applyBassModePreset(def, 'club');
  assert.equal(club.bassMode, 'club');
  assert.equal(club.bassEnabled, true);

  const pentode = applyTubeModePreset(def, 'pentode');
  assert.equal(pentode.tubeMode, 'pentode');

  const binaural = applySpatialModePreset(def, 'binaural');
  assert.equal(binaural.spatialMode, 'binaural');

  const hall = applyReverbPreset(def, 'hall');
  assert.equal(hall.reverbPreset, 'hall');

  const night = applyCompressorModePreset(def, 'night');
  assert.equal(night.compressorMode, 'night');
});

test('module reordering and state sanitization maintain invariants', () => {
  const def = createDefaultDspState();
  const reordered = reorderDspModule(def.moduleOrder, 0, 2);
  assert.equal(reordered[2], 'eq');
  assert.equal(reordered.length, 8);

  const sanitized = sanitizeDspState({
    eqGains: [99, -99, 0, 0, 0, 0, 0, 0, 0, 0],
    moduleOrder: ['limiter'],
  });
  assert.equal(sanitized.eqGains[0], 12);
  assert.equal(sanitized.eqGains[1], -12);
  assert.equal(sanitized.moduleOrder.length, 8);
});

test('tube transfer curve remains bounded within [-1, 1]', () => {
  const curve = createTubeModeCurve('triode', 65, 0.2, 70, 128);
  assert.equal(curve.length, 128);
  for (let i = 0; i < curve.length; i++) {
    assert.ok(curve[i]! >= -1 && curve[i]! <= 1);
  }
});

test('frequency response curve reflects bypass and active EQ', () => {
  const def = createDefaultDspState();
  const active = computeDspFrequencyResponseCurve(def, 48000, 64);
  assert.equal(active.freqsHz.length, 64);
  assert.equal(active.magDb.length, 64);
  assert.ok(active.magDb.some((v) => Math.abs(v) > 0.5));

  const bypassed = computeDspFrequencyResponseCurve({ ...def, masterBypass: true }, 48000, 64);
  assert.ok(bypassed.magDb.every((v) => v === 0));
});

test('test signal generation, WAV parsing, offline processing, and A/B comparison work', () => {
  const sr = 48000;
  const sig = generateTestSignalBuffer('sine', sr, 0.25, 1000, -12);
  assert.equal(sig.left.length, 12000);

  const leftTone = generateTestSignalBuffer('ear_tone_left', sr, 0.1, 1000, -14);
  assert.ok(leftTone.right.every((v) => v === 0));

  const state = createDefaultDspState();
  const proc = processStereoBlockOffline(sig.left, sig.right, sr, state);
  assert.equal(proc.left.length, sig.left.length);
  const snap = analyzeStereoBuffers(proc.left, proc.right, sr, proc.gainReductionDb);
  assert.ok(snap.peakDb <= 0);
  assert.equal(snap.spectrumBins64.length, 64);

  const comp = compareReferenceVsDsp(sig.left, sig.right, sr, state);
  assert.ok(comp.spectralSimilarityPct >= 0 && comp.spectralSimilarityPct <= 100);

  // Build minimal 16-bit PCM WAV buffer and verify parser
  const frames = 256;
  const wavBuf = new ArrayBuffer(44 + frames * 4);
  const view = new DataView(wavBuf);
  const writeStr = (off: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i));
  };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + frames * 4, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 2, true);
  view.setUint32(24, 48000, true);
  view.setUint32(28, 48000 * 4, true);
  view.setUint16(32, 4, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, frames * 4, true);
  view.setInt16(44, 16384, true);
  view.setInt16(46, -16384, true);

  const parsed = parseWavFile(wavBuf);
  assert.ok(parsed);
  assert.equal(parsed.sampleRate, 48000);
  assert.equal(parsed.left.length, frames);
  assert.ok(Math.abs(parsed.left[0]! - 0.5) < 0.01);
  assert.ok(Math.abs(parsed.right[0]! + 0.5) < 0.01);
});

test('adaptive song EQ responds to mood and disables on bypass', () => {
  const def = createDefaultDspState();
  const kuthu = computeAdaptiveSongEqOffsets(def, { mood: 'kuthu' });
  assert.ok(kuthu[1]! > 0);
  const bypassed = computeAdaptiveSongEqOffsets({ ...def, masterBypass: true }, { mood: 'kuthu' });
  assert.ok(bypassed.every((v) => v === 0));
});
