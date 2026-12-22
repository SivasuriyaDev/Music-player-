import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAutoPlaylist,
  buildOfficialFullSongLinks,
  classifyTamilMood,
  cleanSpotifyTrackTitle,
  decodeHtmlEntities,
  detectAudioQualityLabel,
  extractSpotifyEmbedFromHtml,
  extractSpotifyTrackId,
  formatDuration,
  formatTotalPlaylistDuration,
  generateM3UPlaylist,
  isGenericPlaylistArtwork,
  isPreviewStreamUrl,
  isPrivateOrLocalHost,
  isSafeExternalUrl,
  isSongPreviewOnly,
  isStrictTamilSong,
  matchesEra,
  mergeLocalAudioWithCatalog,
  normalizeTrackMatchKey,
  parseSpotifyPlaylistId,
  preferTrackArtwork,
  sanitizeHttpUrl,
  validateMp3SourceInput,
} from './tamilPlaylistEngine.ts';
import type { Song } from '../types/music.ts';

const makeSong = (overrides: Partial<Song> = {}): Song => ({
  id: 's1',
  title: 'Arabic Kuthu',
  artist: 'Anirudh Ravichander, Jonita Gandhi',
  album: 'Beast',
  composer: 'Anirudh Ravichander',
  year: '2022',
  durationSec: 279,
  language: 'tamil',
  mood: 'kuthu',
  imageUrl: '/cover.jpg',
  streamUrl: '',
  spotifyTrackId: '2ch1SJBrQ4Q4j6kGDJfbPz',
  spotifyUrl: 'https://open.spotify.com/track/2ch1SJBrQ4Q4j6kGDJfbPz',
  sourceType: 'spotify-catalog',
  sourceLabel: 'Spotify Track',
  ...overrides,
});

test('isStrictTamilSong accepts only Tamil language tracks', () => {
  assert.equal(isStrictTamilSong({ language: 'tamil' }), true);
  assert.equal(isStrictTamilSong({ language: 'Tamil' }), true);
  assert.equal(isStrictTamilSong({ language: 'hindi' }), false);
  assert.equal(isStrictTamilSong({ language: 'telugu' }), false);
  assert.equal(isStrictTamilSong({ language: '' }), false);
});

test('decodeHtmlEntities decodes API escaped characters cleanly', () => {
  assert.equal(decodeHtmlEntities('A.R. Rahman &amp; Chinmayi &quot;Classic&quot;'), 'A.R. Rahman & Chinmayi "Classic"');
});

test('formatDuration and formatTotalPlaylistDuration render m:ss and summary strings', () => {
  assert.equal(formatDuration(279), '4:39');
  assert.equal(formatDuration(60), '1:00');
  assert.equal(formatDuration(0), '0:00');
  assert.equal(formatTotalPlaylistDuration([makeSong({ durationSec: 240 }), makeSong({ durationSec: 360 })]), '10 min');
  assert.equal(formatTotalPlaylistDuration([]), '0 min');
});

test('classifyTamilMood categorizes kuthu, mass, melody, and retro accurately', () => {
  assert.equal(classifyTamilMood({ title: 'Arabic Kuthu', album: 'Beast', year: '2022' }), 'kuthu');
  assert.equal(classifyTamilMood({ title: 'Hukum', album: 'Jailer', year: '2023' }), 'mass');
  assert.equal(classifyTamilMood({ title: 'Munbe Vaa', album: 'Sillunu Oru Kaadhal', year: '2006' }), 'retro');
  assert.equal(classifyTamilMood({ title: 'Kannamma', album: 'Ispade', year: '2019' }), 'melody');
});

test('matchesEra handles latest, 2010s, 2000s, and 90s eras', () => {
  assert.equal(matchesEra('2024', 'latest'), true);
  assert.equal(matchesEra('2018', '2010s'), true);
  assert.equal(matchesEra('2006', '2000s'), true);
  assert.equal(matchesEra('1995', '90s'), true);
  assert.equal(matchesEra('1995', 'latest'), false);
});

test('buildAutoPlaylist filters by composer, mood, era, and deduplicates', () => {
  const pool: Song[] = [
    makeSong({ id: '1', title: 'Arabic Kuthu (From "Beast")', album: 'Arabic Kuthu - Single', composer: 'Anirudh Ravichander', mood: 'kuthu', year: '2022' }),
    makeSong({ id: '1b', title: 'Arabic Kuthu', album: 'Beast', composer: 'Anirudh Ravichander', mood: 'kuthu', year: '2022' }),
    makeSong({ id: '2', title: 'Munbe Vaa', album: 'Sillunu Oru Kaadhal', composer: 'A.R. Rahman', mood: 'retro', year: '2006' }),
    makeSong({ id: '3', title: 'Hukum', album: 'Jailer', composer: 'Anirudh Ravichander', mood: 'mass', year: '2023' }),
  ];

  const kuthuMix = buildAutoPlaylist(
    {
      id: 'auto-1',
      name: 'Anirudh Kuthu',
      description: 'High energy Tamil kuthu',
      rule: { composer: 'Anirudh', mood: 'kuthu', era: 'latest', limit: 10 },
    },
    pool
  );
  assert.equal(kuthuMix.songs.length, 1);
  assert.equal(kuthuMix.songs[0].title, 'Arabic Kuthu');

  const arrMix = buildAutoPlaylist(
    {
      id: 'auto-2',
      name: 'Rahman 2000s',
      description: 'Retro Rahman',
      rule: { composer: 'Rahman', era: '2000s', limit: 10 },
    },
    pool
  );
  assert.equal(arrMix.songs.length, 1);
  assert.equal(arrMix.songs[0].title, 'Munbe Vaa');
});

test('validateMp3SourceInput enforces required fields and valid http/https URLs', () => {
  assert.equal(validateMp3SourceInput({ title: '', artist: 'Anirudh', mp3Url: 'https://example.com/a.mp3' }).valid, false);
  assert.equal(validateMp3SourceInput({ title: 'Leo', artist: '', mp3Url: 'https://example.com/a.mp3' }).valid, false);
  assert.equal(validateMp3SourceInput({ title: 'Leo', artist: 'Anirudh', mp3Url: 'ftp://bad.url/a.mp3' }).valid, false);
  assert.equal(validateMp3SourceInput({ title: 'Leo', artist: 'Anirudh', mp3Url: 'not-a-url' }).valid, false);
  assert.equal(validateMp3SourceInput({ title: 'Naa Ready', artist: 'Anirudh', mp3Url: 'https://cdn.example.com/naaready.mp3' }).valid, true);
});

test('generateM3UPlaylist outputs valid EXTM3U entries', () => {
  const m3u = generateM3UPlaylist('Tamil Hits', [makeSong({ streamUrl: 'https://cdn.example.com/arabic.mp3' })]);
  assert.ok(m3u.startsWith('#EXTM3U'));
  assert.ok(m3u.includes('#EXTINF:279,Anirudh Ravichander, Jonita Gandhi - Arabic Kuthu'));
  assert.ok(m3u.includes('https://cdn.example.com/arabic.mp3'));
});

test('parseSpotifyPlaylistId and extractSpotifyTrackId parse URLs, URIs, and bare IDs cleanly', () => {
  assert.equal(
    parseSpotifyPlaylistId('https://open.spotify.com/playlist/37i9dQZF1DX6GwdWRQMQpq?si=abc'),
    '37i9dQZF1DX6GwdWRQMQpq'
  );
  assert.equal(
    parseSpotifyPlaylistId('spotify:playlist:37i9dQZF1DX6GwdWRQMQpq'),
    '37i9dQZF1DX6GwdWRQMQpq'
  );
  assert.equal(parseSpotifyPlaylistId('37i9dQZF1DX6GwdWRQMQpq'), '37i9dQZF1DX6GwdWRQMQpq');
  assert.equal(parseSpotifyPlaylistId('not a playlist'), null);

  assert.equal(extractSpotifyTrackId('spotify:track:2ch1SJBrQ4Q4j6kGDJfbPz'), '2ch1SJBrQ4Q4j6kGDJfbPz');
  assert.equal(
    extractSpotifyTrackId('https://open.spotify.com/track/537AO3ZOLuiqf2B8UvR3Um?si=123'),
    '537AO3ZOLuiqf2B8UvR3Um'
  );
});

test('extractSpotifyEmbedFromHtml extracts playlist name, track IDs, durations, and artists', () => {
  const html = `<html><body><script id="__NEXT_DATA__" type="application/json">${JSON.stringify({
    props: {
      pageProps: {
        state: {
          data: {
            entity: {
              name: 'Hot Hits Tamil',
              coverArt: { sources: [{ url: 'https://i.scdn.co/image/test' }] },
              trackList: [
                {
                  uri: 'spotify:track:2ch1SJBrQ4Q4j6kGDJfbPz',
                  title: 'Arabic Kuthu',
                  subtitle: 'Anirudh Ravichander',
                  duration: 279000,
                },
                {
                  uri: 'spotify:track:537AO3ZOLuiqf2B8UvR3Um',
                  title: 'Munbe Vaa',
                  subtitle: 'A.R. Rahman &amp; Shreya Ghoshal',
                  duration: 356000,
                },
              ],
            },
          },
        },
      },
    },
  })}</script></body></html>`;

  const extracted = extractSpotifyEmbedFromHtml(html);
  assert.ok(extracted);
  assert.equal(extracted.name, 'Hot Hits Tamil');
  assert.equal(extracted.tracks.length, 2);
  assert.equal(extracted.tracks[0].spotifyTrackId, '2ch1SJBrQ4Q4j6kGDJfbPz');
  assert.equal(extracted.tracks[0].durationSec, 279);
  assert.equal(extracted.tracks[1].artist, 'A.R. Rahman & Shreya Ghoshal');
});

test('cleanSpotifyTrackTitle strips Spotify movie/feature suffixes without altering core song title', () => {
  assert.equal(cleanSpotifyTrackTitle('Radhimaa - From "Think Indie"'), 'Radhimaa');
  assert.equal(cleanSpotifyTrackTitle('Veezha Veera (From "O.M: Operation Mole")'), 'Veezha Veera');
  assert.equal(cleanSpotifyTrackTitle('Kanmani Anbodu (feat. Janaki) - Tamil'), 'Kanmani Anbodu');
});

test('security helpers block private IPs, localhost, credentials, and javascript URLs', () => {
  assert.equal(isPrivateOrLocalHost('localhost'), true);
  assert.equal(isPrivateOrLocalHost('127.0.0.1'), true);
  assert.equal(isPrivateOrLocalHost('10.0.0.5'), true);
  assert.equal(isPrivateOrLocalHost('192.168.1.25'), true);
  assert.equal(isPrivateOrLocalHost('172.16.0.1'), true);
  assert.equal(isPrivateOrLocalHost('169.254.169.254'), true);
  assert.equal(isPrivateOrLocalHost('open.spotify.com'), false);

  assert.equal(isSafeExternalUrl('https://open.spotify.com/playlist/37i9dQZF1DX1i3hvzHpcQV'), true);
  assert.equal(isSafeExternalUrl('javascript:alert(1)'), false);
  assert.equal(isSafeExternalUrl('http://127.0.0.1:3000/api/health'), false);
  assert.equal(isSafeExternalUrl('https://user:pass@example.com/a.mp3'), false);

  assert.equal(sanitizeHttpUrl('javascript:alert(1)'), undefined);
  assert.equal(sanitizeHttpUrl('//evil.example.com/a.mp3'), undefined);
  assert.equal(sanitizeHttpUrl('https://i.scdn.co/image/test'), 'https://i.scdn.co/image/test');

  assert.equal(
    validateMp3SourceInput({ title: 'Leo', artist: 'Anirudh', mp3Url: 'http://127.0.0.1/secret.mp3' }).valid,
    false
  );
  assert.equal(
    validateMp3SourceInput({ title: 'Leo', artist: 'Anirudh', mp3Url: 'http://192.168.1.1/a.mp3' }).valid,
    false
  );
});

test('normalizeTrackMatchKey and detectAudioQualityLabel handle 320kbps local filenames', () => {
  assert.equal(normalizeTrackMatchKey('01 - Vaseegara (320kbps).mp3'), 'vaseegara');
  assert.equal(normalizeTrackMatchKey('Arabic_Kuthu-From-Beast-320kbps-Tamil.mp3'), 'arabic kuthu from beast');
  assert.equal(detectAudioQualityLabel('Munbe Vaa 320kbps.mp3'), '320 kbps');
  assert.equal(detectAudioQualityLabel('Vaseegara.flac'), 'Lossless');
  assert.equal(detectAudioQualityLabel('track.mp3', 10_000_000, 250), '320 kbps');
});

test('mergeLocalAudioWithCatalog links matching local 320kbps files to catalog songs', () => {
  const catalog: Song[] = [
    makeSong({ id: 'sp-1', title: 'Vaseegara', streamUrl: '', sourceType: 'spotify-catalog', sourceLabel: 'Spotify Track' }),
    makeSong({ id: 'sp-2', title: 'Munbe Vaa', streamUrl: '', sourceType: 'spotify-catalog', sourceLabel: 'Spotify Track' }),
  ];
  const localFiles: Song[] = [
    makeSong({
      id: 'loc-1',
      title: '04 - Vaseegara 320kbps',
      streamUrl: 'blob:http://localhost:3000/vaseegara',
      sourceType: 'local-file',
      sourceLabel: 'Local · 320 kbps',
      bitrateLabel: '320 kbps',
    }),
  ];

  const merged = mergeLocalAudioWithCatalog(catalog, localFiles);
  assert.equal(merged[0].streamUrl, 'blob:http://localhost:3000/vaseegara');
  assert.equal(merged[0].sourceType, 'local-file');
  assert.equal(merged[0].sourceLabel, 'Local Full · 320 kbps');
  assert.equal(merged[0].isPreview, false);
  assert.equal(merged[1].streamUrl, '');
  assert.equal(merged[1].sourceType, 'spotify-catalog');
});

test('30s iTunes preview detection and automatic upgrade when a full local MP3 is attached', () => {
  const previewUrl =
    'https://audio-ssl.mzstatic.com/itunes-assets/AudioPreview221/v4/11/22/33/mzaf_123456.plus.aac.p.m4a';
  assert.equal(isPreviewStreamUrl(previewUrl), true);
  assert.equal(isPreviewStreamUrl('blob:http://localhost:3000/full-song'), false);
  assert.equal(isPreviewStreamUrl('https://my-media.example.org/songs/munbe-vaa.mp3'), false);

  const previewSong = makeSong({
    id: 'sp-preview',
    title: 'Munbe Vaa',
    durationSec: 30,
    streamUrl: previewUrl,
    sourceType: 'custom-audio',
    sourceLabel: '30s Preview (M4A)',
    isPreview: true,
  });
  assert.equal(isSongPreviewOnly(previewSong), true);

  const fullLocal = makeSong({
    id: 'loc-full',
    title: 'Munbe Vaa (320kbps)',
    durationSec: 356,
    streamUrl: 'blob:http://localhost:3000/munbe-vaa-full',
    sourceType: 'local-file',
    sourceLabel: 'Local · 320 kbps',
    bitrateLabel: '320 kbps',
    isPreview: false,
  });

  // Full local track MUST override existing 30s preview stream
  const upgraded = mergeLocalAudioWithCatalog([previewSong], [fullLocal]);
  assert.equal(upgraded[0].streamUrl, 'blob:http://localhost:3000/munbe-vaa-full');
  assert.equal(upgraded[0].durationSec, 356);
  assert.equal(upgraded[0].isPreview, false);
  assert.equal(isSongPreviewOnly(upgraded[0]), false);

  // Official track link is a safe HTTPS Spotify link
  const links = buildOfficialFullSongLinks(previewSong);
  assert.ok(links.spotifyUrl.startsWith('https://open.spotify.com/'));
});

test('isGenericPlaylistArtwork and preferTrackArtwork upgrade generic playlist banners to per-track art', () => {
  assert.equal(isGenericPlaylistArtwork(''), true);
  assert.equal(isGenericPlaylistArtwork(null), true);
  assert.equal(isGenericPlaylistArtwork('/src/assets/images/hottamilhits.png'), true);
  assert.equal(isGenericPlaylistArtwork('https://pickasso.spotifycdn.com/image/ab67706c0000da841234'), true);
  assert.equal(isGenericPlaylistArtwork('https://mosaic.scdn.co/640/ab67616d00001e02'), true);
  assert.equal(isGenericPlaylistArtwork('https://i.scdn.co/image/ab67706f00000002d062a00b3847'), true);
  assert.equal(isGenericPlaylistArtwork('https://i.scdn.co/image/ab67706c0000da84abcd1234'), true);
  assert.equal(isGenericPlaylistArtwork('https://c.saavncdn.com/111/One-Name-500x500.jpg'), false);
  assert.equal(isGenericPlaylistArtwork('https://i.scdn.co/image/ab67616d0000b273realalbum'), false);

  const saavnTrackArt = 'https://c.saavncdn.com/111/One-Name-500x500.jpg';
  const genericSpotifyBanner = 'https://i.scdn.co/image/ab67706f00000002d062a00b3847';
  const realSpotifyAlbumArt = 'https://i.scdn.co/image/ab67616d0000b273realalbum';

  // Generic/empty artwork upgrades to real per-track artwork
  assert.equal(preferTrackArtwork('', saavnTrackArt), saavnTrackArt);
  assert.equal(preferTrackArtwork(genericSpotifyBanner, saavnTrackArt), saavnTrackArt);

  // Existing real per-track artwork is preserved over empty or generic candidate
  assert.equal(preferTrackArtwork(realSpotifyAlbumArt, ''), realSpotifyAlbumArt);
  assert.equal(preferTrackArtwork(realSpotifyAlbumArt, genericSpotifyBanner), realSpotifyAlbumArt);
  assert.equal(preferTrackArtwork(realSpotifyAlbumArt, saavnTrackArt), realSpotifyAlbumArt);

  // buildAutoPlaylist falls back to first selected song imageUrl when coverUrl is omitted
  const autoMix = buildAutoPlaylist(
    {
      id: 'auto-cover-fallback',
      name: 'Auto Fallback',
      description: 'Uses first song artwork',
      rule: { composer: 'Anirudh', limit: 5 },
    },
    [
      makeSong({
        id: 'track-art-1',
        title: 'One Name',
        composer: 'Anirudh Ravichander',
        imageUrl: saavnTrackArt,
      }),
    ]
  );
  assert.equal(autoMix.coverUrl, saavnTrackArt);
});
