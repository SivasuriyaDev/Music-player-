import test from 'node:test';
import assert from 'node:assert/strict';
import type { Song } from '../types/music.ts';
import {
  assignDistinctPlaylistCovers,
  buildDailyAutoMixes,
  buildNewSongsPlaylist,
  buildUpdatedSpotifyPlaylists,
  getLocalDateKey,
  scoreTamilTrackFreshness,
  seededShuffle,
} from './dailyPlaylistEngine.ts';

function makeSong(overrides: Partial<Song> & { id: string; title: string }): Song {
  return {
    artist: 'Anirudh Ravichander',
    album: 'Hot Hits Tamil',
    composer: 'Anirudh Ravichander',
    year: '2025',
    durationSec: 210,
    language: 'tamil',
    mood: 'mass',
    imageUrl: 'https://i.scdn.co/image/sample',
    streamUrl: '',
    sourceType: 'spotify-catalog',
    sourceLabel: 'Spotify Tamil',
    ...overrides,
  };
}

test('getLocalDateKey returns YYYY-MM-DD format', () => {
  const key = getLocalDateKey(new Date('2026-12-22T07:30:00Z'));
  assert.match(key, /^\d{4}-\d{2}-\d{2}$/);
});

test('seededShuffle is deterministic for the same date and rotates across dates', () => {
  const input = Array.from({ length: 12 }, (_, i) => `track-${i}`);
  const day1a = seededShuffle(input, '2026-12-22:mix1');
  const day1b = seededShuffle(input, '2026-12-22:mix1');
  const day2 = seededShuffle(input, '2026-12-23:mix1');

  assert.deepEqual(day1a, day1b);
  assert.notDeepEqual(day1a, day2);
  assert.equal(day1a.length, input.length);
});

test('buildNewSongsPlaylist prioritizes latest 2026 tracks and deduplicates', () => {
  const oldTrack = makeSong({
    id: 'old-1',
    title: 'Retro Classic',
    album: '90s Ilaiyaraaja',
    composer: 'Ilaiyaraaja',
    year: '1994',
    mood: 'retro',
  });
  const newTrack = makeSong({
    id: 'new-1',
    title: 'Love Birds',
    album: 'Latest Tamil',
    artist: 'Hiphop Tamizha',
    year: '2026',
    spotifyTrackId: 'abc123',
  });
  const dupNewTrack = makeSong({
    id: 'new-2',
    title: 'Love Birds (From "Purushan")',
    album: 'Trending Now Tamil',
    artist: 'Hiphop Tamizha',
    year: '2026',
  });

  assert.ok(scoreTamilTrackFreshness(newTrack) > scoreTamilTrackFreshness(oldTrack));

  const playlist = buildNewSongsPlaylist({
    dateKey: '2026-12-22',
    freshSongs: [oldTrack, newTrack, dupNewTrack],
    visitedSourcesCount: 6,
  });

  assert.equal(playlist.id, 'daily-new-songs-tamil');
  assert.equal(playlist.isAuto, true);
  assert.equal(playlist.isDailyMix, true);
  assert.equal(playlist.dailyDateKey, '2026-12-22');
  assert.equal(playlist.songs.length, 2);
});

test('buildUpdatedSpotifyPlaylists builds unique updated Spotify playlists', () => {
  const s1 = makeSong({ id: 'sp-1', title: 'Aeroplane', album: 'Latest Tamil', year: '2026' });
  const s2 = makeSong({ id: 'sp-2', title: 'Veezha Veera', album: 'Trending Now Tamil', year: '2026' });

  const updated = buildUpdatedSpotifyPlaylists({
    dateKey: '2026-12-22',
    visitedSources: [
      {
        id: 'sp-latest-tamil',
        spotifyId: '37i9dQZF1DWVo4cdnikh7Z',
        name: 'Latest Tamil',
        category: 'Trending',
        spotifyUrl: 'https://open.spotify.com/playlist/37i9dQZF1DWVo4cdnikh7Z',
        songs: [s1],
      },
      {
        id: 'dup-latest',
        spotifyId: '37i9dQZF1DWVo4cdnikh7Z',
        name: 'Latest Tamil Duplicate',
        category: 'Trending',
        spotifyUrl: 'https://open.spotify.com/playlist/37i9dQZF1DWVo4cdnikh7Z',
        songs: [s2],
      },
    ],
  });

  assert.equal(updated.length, 1);
  assert.equal(updated[0]!.isSpotifyMatched, true);
  assert.equal(updated[0]!.isDailyMix, true);
  assert.equal(updated[0]!.dailyDateKey, '2026-12-22');
});

test('buildDailyAutoMixes generates 6 non-empty daily rotating mixes', () => {
  const samplePool: Song[] = [
    makeSong({ id: 's1', title: 'Hukum', mood: 'mass', year: '2023', composer: 'Anirudh Ravichander' }),
    makeSong({ id: 's2', title: 'Arabic Kuthu', mood: 'kuthu', year: '2022', composer: 'Anirudh Ravichander' }),
    makeSong({ id: 's3', title: 'Munbe Vaa', mood: 'melody', year: '2006', composer: 'A.R. Rahman', artist: 'A.R. Rahman' }),
    makeSong({ id: 's4', title: 'Katchi Sera', mood: 'romantic', year: '2024', composer: 'Sai Abhyankkar', artist: 'Sai Abhyankkar', album: 'Tamil Indie' }),
    makeSong({ id: 's5', title: 'Thendral Vanthu', mood: 'retro', year: '1995', composer: 'Ilaiyaraaja', artist: 'Ilaiyaraaja' }),
    makeSong({ id: 's6', title: 'Vennilave', mood: 'melody', year: '2025', album: 'Kolly Chill Out', composer: 'Yuvan Shankar Raja', artist: 'Yuvan Shankar Raja' }),
  ];

  const mixes = buildDailyAutoMixes({
    dateKey: '2026-12-22',
    freshPool: samplePool.slice(0, 4),
    catalogPool: samplePool,
  });

  assert.equal(mixes.length, 6);
  for (const mix of mixes) {
    assert.equal(mix.isAuto, true);
    assert.equal(mix.isDailyMix, true);
    assert.equal(mix.dailyDateKey, '2026-12-22');
    assert.ok(mix.songs.length > 0, `${mix.name} should not be empty`);
  }
});

test('assignDistinctPlaylistCovers picks unique non-generic track covers across daily mixes', () => {
  const genericBanner = 'https://i.scdn.co/image/ab67706f00000002feedface';
  const songsPool = [
    makeSong({ id: 't1', title: 'Track 1', imageUrl: genericBanner }),
    makeSong({ id: 't2', title: 'Track 2', imageUrl: 'https://c.saavncdn.com/cover-a.jpg' }),
    makeSong({ id: 't3', title: 'Track 3', imageUrl: 'https://c.saavncdn.com/cover-b.jpg' }),
    makeSong({ id: 't4', title: 'Track 4', imageUrl: 'https://c.saavncdn.com/cover-c.jpg' }),
  ];

  const p1 = buildNewSongsPlaylist({
    dateKey: '2026-12-22',
    freshSongs: songsPool,
    visitedSourcesCount: 2,
  });
  const mixes = buildDailyAutoMixes({
    dateKey: '2026-12-22',
    freshPool: songsPool,
    catalogPool: songsPool,
  }).slice(0, 2);

  const distinct = assignDistinctPlaylistCovers([p1, ...mixes]);
  const covers = distinct.map((p) => p.coverUrl);
  assert.equal(new Set(covers).size, 3);
  for (const cover of covers) {
    assert.notEqual(cover, genericBanner);
  }
});
