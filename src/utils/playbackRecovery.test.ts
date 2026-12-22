import test from 'node:test';
import assert from 'node:assert/strict';
import type { Song } from '../types/music';
import {
  decidePlaybackErrorAction,
  getNextQueueIndex,
  getUpcomingUnresolvedTracks,
  isDirectCorsSupportedAudioHost,
  isNearTrackEnd,
} from './playbackRecovery';

function makeSong(id: string, streamUrl = ''): Song {
  return {
    id,
    title: `Song ${id}`,
    artist: 'Anirudh Ravichander',
    album: 'Tamil Hits',
    composer: 'Anirudh Ravichander',
    year: '2026',
    durationSec: 210,
    language: 'tamil',
    mood: 'mass',
    streamUrl,
    imageUrl: 'https://c.saavncdn.com/000/cover.jpg',
    sourceType: 'spotify-catalog',
    sourceLabel: 'Tamil Track',
  };
}

test('isDirectCorsSupportedAudioHost allows verified CORS JioSaavn CDNs and blocks unrelated hosts', () => {
  assert.equal(isDirectCorsSupportedAudioHost('aac.saavncdn.com'), true);
  assert.equal(isDirectCorsSupportedAudioHost('c.saavncdn.com'), true);
  assert.equal(isDirectCorsSupportedAudioHost('evil.example.com'), false);
});

test('getNextQueueIndex wraps around queue cleanly', () => {
  const queue = [makeSong('a'), makeSong('b'), makeSong('c')];
  assert.equal(getNextQueueIndex(queue, 'a'), 1);
  assert.equal(getNextQueueIndex(queue, 'c'), 0);
  assert.equal(getNextQueueIndex(queue, 'missing'), 0);
  assert.equal(getNextQueueIndex([], 'a'), -1);
});

test('getUpcomingUnresolvedTracks picks up to 3 upcoming uncached tracks in order', () => {
  const queue = [
    makeSong('1', 'https://ok/1.mp4'),
    makeSong('2', 'https://ok/2.mp4'),
    makeSong('3', ''),
    makeSong('4', ''),
    makeSong('5', 'https://ok/5.mp4'),
    makeSong('6', ''),
    makeSong('7', ''),
  ];
  const upcoming = getUpcomingUnresolvedTracks(queue, '1', (s) => Boolean(s.streamUrl), 3);
  assert.deepEqual(
    upcoming.map((s) => s.id),
    ['3', '4', '6']
  );
});

test('isNearTrackEnd treats near-EOF network drops as completed playback', () => {
  assert.equal(isNearTrackEnd(208.1, 210), true);
  assert.equal(isNearTrackEnd(45, 210), false);
  assert.equal(isNearTrackEnd(6, 7), false);
});

test('decidePlaybackErrorAction refreshes once, then auto-skips up to bound, and stops at bound', () => {
  assert.equal(
    decidePlaybackErrorAction({
      hasAttemptedStreamRefresh: false,
      consecutiveErrors: 0,
      queueLength: 10,
      currentTimeSec: 208.5,
      durationSec: 210,
      allowSkip: true,
    }),
    'treat-as-ended'
  );

  assert.equal(
    decidePlaybackErrorAction({
      hasAttemptedStreamRefresh: false,
      consecutiveErrors: 0,
      queueLength: 10,
      currentTimeSec: 12,
      durationSec: 210,
      allowSkip: true,
    }),
    'refresh-stream'
  );

  assert.equal(
    decidePlaybackErrorAction({
      hasAttemptedStreamRefresh: true,
      consecutiveErrors: 2,
      queueLength: 10,
      currentTimeSec: 12,
      durationSec: 210,
      allowSkip: true,
    }),
    'skip-next'
  );

  assert.equal(
    decidePlaybackErrorAction({
      hasAttemptedStreamRefresh: true,
      consecutiveErrors: 5,
      queueLength: 10,
      currentTimeSec: 12,
      durationSec: 210,
      allowSkip: true,
    }),
    'stop-error'
  );
});
