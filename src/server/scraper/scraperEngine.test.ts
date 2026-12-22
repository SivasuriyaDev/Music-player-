import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import test from 'node:test';
import express from 'express';
import type { Playlist } from '../../types/music.ts';
import type { ScraperConfig } from '../../types/scraper.ts';
import { readJsonSafe } from '../../utils/safeFetchJson.ts';
import {
  deduplicateNormalizedMetadata,
  matchMetadataToPlaylists,
  normalizeTransliteratedText,
  transliterateTamilToLatin,
} from '../../utils/songMatcher.ts';
import { createDatabase } from '../db/database.ts';
import { ScraperRepository } from '../db/scraperRepository.ts';
import { AdminAuthManager } from './adminAuth.ts';
import {
  clearAudioLinkVerifierCache,
  detectAudioMagicBytes,
  formatFileSizeBytes,
  verifyAudioDownloadLink,
} from './audioLinkVerifier.ts';
import {
  clearAudioResolverCache,
  resolvePlaylistBatchAudio,
  resolveTamilSongAudioStream,
  scoreAudioCandidate,
} from './audioResolver.ts';
import { ScraperEngine, type OutboundFetcher } from './engine.ts';
import { extractAndNormalizeMetadata, inspectHtmlExtractionDiagnostics } from './extractor.ts';
import {
  buildGaanaHlsProxyUrl,
  clearGaanaResolverCache,
  decryptGaanaStreamUrl,
  extractGaanaTrackFromHtml,
  isAllowedGaanaCdnUrl,
  rewriteGaanaHlsManifest,
  scoreGaanaSearchCandidate,
  type GaanaFetcher,
} from './gaanaResolver.ts';
import {
  clearJioSaavnResolverCache,
  decryptJioSaavnStreamUrls,
  isAllowedJioSaavnCdnUrl,
  scoreJioSaavnSearchCandidate,
  type JioSaavnFetcher,
} from './jiosaavnResolver.ts';
import { syncActiveConnectorsToPlaylists } from './playlistConnectorSync.ts';
import { createScraperRouter } from './router.ts';
import { SavedStreamStore } from './savedStreamStore.ts';
import {
  assertSafeOutboundUrl,
  isIpPrivateOrReserved,
  isPathAllowedByRobotsTxt,
  validateScraperConfig,
} from './security.ts';

function makeMockHtmlConfig(overrides: Partial<ScraperConfig> = {}): ScraperConfig {
  return {
    id: 'mock_tamil_html',
    name: 'Mock Tamil HTML Source',
    enabled: true,
    version: '1.0.0',
    baseUrl: 'https://music-metadata.example.org',
    mode: 'html',
    strictAudioOnly: true,
    audioFormats: ['mp3', 'm4a', 'aac', 'ogg', 'wav', 'flac', 'opus'],
    search: {
      method: 'GET',
      path: '/search',
      queryParameter: 'q',
      pagination: { type: 'page', param: 'page', startPage: 1, maxPages: 1 },
    },
    extraction: {
      itemSelector: '.track-card',
      title: '.song-title',
      audioUrl: { selector: 'a.audio-dl', attr: 'href', transform: 'url' },
      artist: '.singers',
      album: '.album-name',
      movie: '.movie-name',
      musicDirector: '.composer',
      lyricist: '.lyricist',
      releaseYear: { selector: '.year', transform: 'year' },
      artwork: { selector: 'img.cover', attr: 'src', transform: 'url' },
      sourceReference: { selector: 'a.track-link', attr: 'href', transform: 'url' },
    },
    timeoutMs: 4000,
    retry: { maxRetries: 1, baseDelayMs: 10 },
    cacheTtlMs: 60000,
    rateLimit: { requestsPerMinute: 30 },
    respectRobotsTxt: true,
    ...overrides,
  };
}

const SAMPLE_PLAYLISTS: Playlist[] = [
  {
    id: 'pl-rahman',
    name: 'A.R. Rahman Classics',
    description: 'Evergreen Rahman Tamil hits',
    accentColor: '#1DB954',
    isAuto: true,
    songs: [
      {
        id: 'sp-munbe',
        title: 'Munbe Vaa',
        artist: 'Shreya Ghoshal, Naresh Iyer',
        album: 'Sillunu Oru Kaadhal',
        composer: 'A.R. Rahman',
        year: '2006',
        durationSec: 356,
        language: 'tamil',
        mood: 'melody',
        imageUrl: '',
        streamUrl: '',
        sourceType: 'spotify-catalog',
        sourceLabel: 'Spotify Track',
      },
      {
        id: 'sp-uyire',
        title: 'Uyire Uyire',
        artist: 'Hariharan, K.S. Chithra',
        album: 'Bombay',
        composer: 'A.R. Rahman',
        year: '1995',
        durationSec: 420,
        language: 'tamil',
        mood: 'retro',
        imageUrl: '',
        streamUrl: '',
        sourceType: 'spotify-catalog',
        sourceLabel: 'Spotify Track',
      },
    ],
    createdAt: '2026-01-01T00:00:00.000Z',
  },
];

test('1. Configuration validation accepts valid configs and blocks unsafe patterns/SSRF', () => {
  const valid = validateScraperConfig(makeMockHtmlConfig());
  assert.equal(valid.valid, true);
  assert.ok(valid.config);

  const privateHost = validateScraperConfig(
    makeMockHtmlConfig({ baseUrl: 'http://127.0.0.1:8080' })
  );
  assert.equal(privateHost.valid, false);

  const forbiddenHeader = validateScraperConfig(
    makeMockHtmlConfig({ headers: { Cookie: 'session=abc' } })
  );
  assert.equal(forbiddenHeader.valid, false);

  const codeInjection = validateScraperConfig(
    makeMockHtmlConfig({
      extraction: {
        itemSelector: '.item',
        title: '<script>alert(1)</script>',
      },
    })
  );
  assert.equal(codeInjection.valid, false);
});

test('2. HTML & JSON extraction strictly pick MP3/audio files only and drop non-audio links', () => {
  const html = `
    <div class="track-card">
      <h2 class="song-title"><b>Munbe Vaa</b> <script>evil()</script></h2>
      <span class="singers">Shreya Ghoshal, Naresh Iyer</span>
      <span class="movie-name">Sillunu Oru Kaadhal</span>
      <span class="composer">A.R. Rahman</span>
      <span class="year">Released 2006</span>
      <img class="cover" src="/images/munbe.jpg" />
      <a class="audio-dl" href="/audio/munbe-vaa.mp3?token=1">Download MP3</a>
      <a class="track-link" href="/song/munbe-vaa">View</a>
    </div>
    <div class="track-card">
      <h2 class="song-title">Not An Audio Page</h2>
      <a class="audio-dl" href="/songs/page.html">HTML Page</a>
    </div>
  `;

  const extractedHtml = extractAndNormalizeMetadata(html, makeMockHtmlConfig());
  assert.equal(extractedHtml.length, 1);
  assert.equal(extractedHtml[0]!.title, 'Munbe Vaa');
  assert.equal(extractedHtml[0]!.audioUrl, 'https://music-metadata.example.org/audio/munbe-vaa.mp3?token=1');
  assert.equal(extractedHtml[0]!.audioFormat, 'MP3');
  assert.equal(extractedHtml[0]!.album, null);
  assert.equal(extractedHtml[0]!.lyricist, null);
  assert.equal(extractedHtml[0]!.movie, 'Sillunu Oru Kaadhal');
  assert.equal(extractedHtml[0]!.releaseYear, 2006);
  assert.equal(extractedHtml[0]!.artwork, 'https://music-metadata.example.org/images/munbe.jpg');
  assert.equal(
    extractedHtml[0]!.sourceReference,
    'https://music-metadata.example.org/song/munbe-vaa'
  );

  const jsonConfig: ScraperConfig = {
    ...makeMockHtmlConfig({
      id: 'mock_json',
      name: 'Mock JSON',
      mode: 'json',
      strictAudioOnly: true,
      audioFormats: ['mp3'],
      extraction: {
        itemsPath: 'results',
        title: 'trackName',
        audioUrl: { selector: 'audioUrl', transform: 'url' },
        artist: 'artistName',
        releaseYear: { selector: 'releaseDate', transform: 'year' },
        artwork: { selector: 'artworkUrl', transform: 'url' },
      },
    }),
  };

  const extractedJson = extractAndNormalizeMetadata(
    {
      results: [
        {
          trackName: 'Arabic Kuthu',
          audioUrl: 'https://cdn.example.org/tracks/arabic-kuthu-320.mp3',
          artistName: 'Anirudh Ravichander',
          releaseDate: '2022-02-14T08:00:00Z',
          artworkUrl: 'javascript:alert(1)',
        },
        {
          trackName: 'Preview Only M4A Excluded When MP3 Only',
          audioUrl: 'https://cdn.example.org/tracks/preview.m4a',
          artistName: 'Anirudh Ravichander',
        },
      ],
    },
    jsonConfig
  );
  assert.equal(extractedJson.length, 1);
  assert.equal(extractedJson[0]!.audioUrl, 'https://cdn.example.org/tracks/arabic-kuthu-320.mp3');
  assert.equal(extractedJson[0]!.audioFormat, 'MP3');
  assert.equal(extractedJson[0]!.releaseYear, 2022);
  assert.equal(extractedJson[0]!.artwork, null);
  assert.equal(extractedJson[0]!.album, null);
});

test('3. Tamil Unicode transliteration, duplicate detection, and 5-tier matching work accurately', () => {
  assert.ok(transliterateTamilToLatin('காதல்').includes('kaathal'));
  assert.equal(
    normalizeTransliteratedText('காதல்'),
    normalizeTransliteratedText('Kaadhal')
  );

  const deduped = deduplicateNormalizedMetadata([
    {
      title: 'Munbe Vaa (From "Sillunu Oru Kaadhal")',
      audioUrl: 'https://cdn.example.org/munbe-vaa.mp3',
      audioFormat: 'MP3',
      artist: 'Shreya Ghoshal',
      album: 'Sillunu Oru Kaadhal',
      movie: 'Sillunu Oru Kaadhal',
      musicDirector: 'A.R. Rahman',
      lyricist: null,
      releaseYear: 2006,
      artwork: null,
      source: 'Test',
      sourceReference: null,
    },
    {
      title: 'Munbe Vaa',
      audioUrl: 'https://cdn.example.org/munbe-vaa.mp3',
      audioFormat: 'MP3',
      artist: 'Shreya Ghoshal',
      album: 'Sillunu Oru Kaadhal',
      movie: 'Sillunu Oru Kaadhal',
      musicDirector: 'A.R. Rahman',
      lyricist: null,
      releaseYear: 2006,
      artwork: null,
      source: 'Test',
      sourceReference: null,
    },
  ]);
  assert.equal(deduped.length, 1);

  // Tamil Unicode title matching English transliterated playlist track!
  const tamilMatches = matchMetadataToPlaylists(
    {
      title: 'முன்பே வா',
      audioUrl: 'https://cdn.example.org/munbe-vaa.mp3',
      audioFormat: 'MP3',
      artist: 'Shreya Ghoshal',
      album: 'Sillunu Oru Kaadhal',
      movie: 'Sillunu Oru Kaadhal',
      musicDirector: 'A.R. Rahman',
      lyricist: null,
      releaseYear: 2006,
      artwork: null,
      source: 'Test',
      sourceReference: null,
    },
    SAMPLE_PLAYLISTS
  );
  assert.ok(tamilMatches.length >= 1);
  assert.equal(tamilMatches[0]!.songId, 'sp-munbe');
  assert.ok(tamilMatches[0]!.confidence >= 0.75);
});

test('4. Security guards block private IPs, insecure protocols, embedded credentials, and respect robots.txt', async () => {
  assert.equal(isIpPrivateOrReserved('127.0.0.1'), true);
  assert.equal(isIpPrivateOrReserved('10.20.30.40'), true);
  assert.equal(isIpPrivateOrReserved('169.254.169.254'), true);
  assert.equal(isIpPrivateOrReserved('8.8.8.8'), false);

  await assert.rejects(
    () =>
      assertSafeOutboundUrl('http://example.com/api', {
        skipDnsCheck: true,
      }),
    /not permitted/
  );

  await assert.rejects(
    () =>
      assertSafeOutboundUrl('https://user:pass@example.com/api', {
        skipDnsCheck: true,
      }),
    /credentials/
  );

  await assert.rejects(
    () =>
      assertSafeOutboundUrl('https://192.168.1.1/admin', {
        skipDnsCheck: true,
      }),
    /private/
  );

  const robots = `
    User-agent: *
    Disallow: /private/
    Allow: /search
  `;
  assert.equal(isPathAllowedByRobotsTxt(robots, '/search'), true);
  assert.equal(isPathAllowedByRobotsTxt(robots, '/private/dump'), false);
});

test('5. ScraperEngine handles caching, retries with backoff, rate limits, and DB persistence', async () => {
  const db = createDatabase(':memory:');
  const repo = new ScraperRepository(db);
  const config = makeMockHtmlConfig({
    rateLimit: { requestsPerMinute: 2 },
  });
  repo.upsertSource(config);

  let searchFetches = 0;
  const mockFetcher: OutboundFetcher = async (url) => {
    if (url.endsWith('/robots.txt')) {
      return {
        status: 200,
        ok: true,
        headers: new Headers(),
        text: async () => 'User-agent: *\nAllow: /',
      };
    }
    searchFetches += 1;
    // Simulate transient 503 on first attempt, succeed on retry
    if (searchFetches === 1) {
      return {
        status: 503,
        ok: false,
        headers: new Headers(),
        text: async () => 'Temporary error',
      };
    }
    return {
      status: 200,
      ok: true,
      headers: new Headers(),
      text: async () => `
        <div class="track-card">
          <span class="song-title">Munbe Vaa</span>
          <a class="audio-dl" href="/audio/munbe-vaa.mp3">MP3</a>
          <span class="singers">Shreya Ghoshal</span>
          <span class="movie-name">Sillunu Oru Kaadhal</span>
          <span class="composer">A.R. Rahman</span>
          <span class="year">2006</span>
        </div>
      `,
    };
  };

  const engine = new ScraperEngine(repo, mockFetcher, { skipDnsCheck: true });

  // First search: fails once (503), retries, succeeds
  const first = await engine.searchSource(config.id, 'Munbe Vaa', SAMPLE_PLAYLISTS);
  assert.equal(first.cached, false);
  assert.equal(first.results.length, 1);
  assert.equal(first.matches.length, 1);
  assert.equal(first.matches[0]!.priority, 1);
  assert.equal(searchFetches, 2);

  // Second identical search hits TTL cache without fetching
  const second = await engine.searchSource(config.id, 'Munbe Vaa', SAMPLE_PLAYLISTS);
  assert.equal(second.cached, true);
  assert.equal(searchFetches, 2);

  // Different query consumes second rate-limit slot, third query triggers rate limit error
  await engine.searchSource(config.id, 'Uyire', SAMPLE_PLAYLISTS);
  await assert.rejects(
    () => engine.searchSource(config.id, 'Roja', SAMPLE_PLAYLISTS),
    /rate limit exceeded/i
  );

  const stats = repo.getStatistics();
  assert.equal(stats.totalSources, 1);
  assert.ok(stats.completedJobs >= 3);
  assert.ok(stats.failedJobs >= 1);
  assert.ok(stats.totalExtracted >= 2);
  db.close();
});

test('6. Scraper REST API enforces admin auth, CRUD, test, search, match confirmation, and stats', async () => {
  const db = createDatabase(':memory:');
  const repo = new ScraperRepository(db);
  repo.seedDefaultsIfEmpty();
  const auth = new AdminAuthManager(repo);

  const mockFetcher: OutboundFetcher = async (url) => {
    if (url.endsWith('/robots.txt')) {
      return { status: 200, ok: true, headers: new Headers(), text: async () => 'User-agent: *\nAllow: /' };
    }
    return {
      status: 200,
      ok: true,
      headers: new Headers(),
      text: async () =>
        JSON.stringify({
          results: [
            {
              trackName: 'Munbe Vaa',
              fullAudioUrl: 'https://full-tamil.example.org/tracks/munbe-vaa-320.mp3',
              artistName: 'Shreya Ghoshal',
              collectionName: 'Sillunu Oru Kaadhal',
              releaseDate: '2006-09-08T07:00:00Z',
              artworkUrl100: 'https://full-tamil.example.org/covers/munbe.jpg',
              trackViewUrl: 'https://full-tamil.example.org/track/munbe',
            },
          ],
        }),
    };
  };

  const engine = new ScraperEngine(repo, mockFetcher, { skipDnsCheck: true });
  const app = express();
  app.use(express.json());
  app.use(
    '/api',
    createScraperRouter({
      repo,
      engine,
      auth,
      rateLimiter: (_req, _res, next) => next(),
      includeCatalogPlaylists: false,
    })
  );

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const base = `http://127.0.0.1:${addr.port}`;

  try {
    // Unauthenticated request rejected
    const unauthRes = await fetch(`${base}/api/scrapers`);
    assert.equal(unauthRes.status, 401);

    // First-run setup claims admin passcode
    const setupRes = await fetch(`${base}/api/admin/auth/setup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ passcode: 'test-admin-123' }),
    });
    assert.equal(setupRes.status, 201);
    const { token } = (await setupRes.json()) as { token: string };
    assert.ok(token);

    // Second setup blocked
    const setupAgain = await fetch(`${base}/api/admin/auth/setup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ passcode: 'another-pass' }),
    });
    assert.equal(setupAgain.status, 400);

    const headers = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    };

    // List seeded sources (IsaiMini enabled by default; iTunes 30s preview disabled by default)
    const listRes = await fetch(`${base}/api/scrapers`, { headers });
    assert.equal(listRes.status, 200);
    const listData = (await listRes.json()) as {
      sources: Array<{ id: string; enabled: boolean }>;
    };
    assert.equal(listData.sources.length, 5);
    assert.equal(
      listData.sources.find((s) => s.id === 'isaimini_mobile')?.enabled,
      true
    );
    assert.equal(
      listData.sources.find((s) => s.id === 'masstamilan_dev')?.enabled,
      true
    );
    assert.equal(
      listData.sources.find((s) => s.id === 'itunes_tamil_metadata')?.enabled,
      false
    );

    // Add an enabled full-audio connector via API
    const createRes = await fetch(`${base}/api/scrapers`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        config: makeMockHtmlConfig({
          id: 'custom_full_json',
          name: 'Custom Full JSON Source',
          mode: 'json',
          baseUrl: 'https://full-tamil.example.org',
          extraction: {
            itemsPath: 'results',
            title: 'trackName',
            audioUrl: { selector: 'fullAudioUrl', transform: 'url' },
            artist: 'artistName',
            album: 'collectionName',
            releaseYear: { selector: 'releaseDate', transform: 'year' },
            artwork: { selector: 'artworkUrl100', transform: 'url' },
            sourceReference: { selector: 'trackViewUrl', transform: 'url' },
          },
        }),
      }),
    });
    assert.equal(createRes.status, 201);

    // Test source
    const testRes = await fetch(`${base}/api/scrapers/custom_full_json/test`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ query: 'Munbe Vaa' }),
    });
    assert.equal(testRes.status, 200);
    const testJson = (await testRes.json()) as { result: { ok: boolean; extractedCount: number } };
    assert.equal(testJson.result.ok, true);
    assert.equal(testJson.result.extractedCount, 1);

    // Search source + match confirmation
    const searchRes = await fetch(`${base}/api/scrapers/custom_full_json/search`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ query: 'Munbe Vaa', playlists: SAMPLE_PLAYLISTS }),
    });
    assert.equal(searchRes.status, 200);
    const searchJson = (await searchRes.json()) as {
      results: Array<{ title: string }>;
      matches: Array<{ matchId: string }>;
    };
    assert.equal(searchJson.results[0]!.title, 'Munbe Vaa');
    assert.ok(searchJson.matches[0]!.matchId);

    const confirmRes = await fetch(
      `${base}/api/scrapers/matches/${encodeURIComponent(searchJson.matches[0]!.matchId)}/confirm`,
      {
        method: 'POST',
        headers,
        body: JSON.stringify({ status: 'confirmed' }),
      }
    );
    assert.equal(confirmRes.status, 200);

    // Statistics & logs
    const statsRes = await fetch(`${base}/api/scrapers/statistics`, { headers });
    assert.equal(statsRes.status, 200);
    const statsJson = (await statsRes.json()) as { statistics: { totalConfirmedMatches: number } };
    assert.equal(statsJson.statistics.totalConfirmedMatches, 1);

    const logsRes = await fetch(`${base}/api/scrapers/custom_full_json/logs`, { headers });
    assert.equal(logsRes.status, 200);
    const logsJson = (await logsRes.json()) as { logs: unknown[] };
    assert.ok(logsJson.logs.length >= 2);
  } finally {
    server.close();
    db.close();
  }
});

test('7. Audio resolver scoring prioritizes exact original full-track matches and strictly rejects 30s trial previews', () => {
  const missingUrlScore = scoreAudioCandidate(
    {
      title: 'Munbe Vaa',
      artist: 'Shreya Ghoshal',
      audioUrl: null,
      audioFormat: null,
    },
    'Munbe Vaa',
    'Shreya Ghoshal'
  );
  assert.equal(missingUrlScore, -1);

  const trialPreviewScore = scoreAudioCandidate(
    {
      title: 'Munbe Vaa',
      artist: 'Shreya Ghoshal',
      audioUrl: 'https://audio-ssl.mzstatic.com/itunes-assets/munbe-30s.m4a',
      audioFormat: 'M4A',
    },
    'Munbe Vaa',
    'Shreya Ghoshal'
  );
  assert.equal(trialPreviewScore, -1);

  const originalMp3Score = scoreAudioCandidate(
    {
      title: 'Munbe Vaa (From "Sillunu Oru Kaadhal")',
      artist: 'Shreya Ghoshal, Naresh Iyer',
      audioUrl: 'https://cdn.example.org/munbe-vaa.mp3',
      audioFormat: 'MP3',
    },
    'Munbe Vaa',
    'Shreya Ghoshal'
  );

  const lofiCoverScore = scoreAudioCandidate(
    {
      title: 'Munbe Vaa (Lofi Remix Cover)',
      artist: 'LoFi Beats',
      audioUrl: 'https://cdn.example.org/munbe-lofi.m4a',
      audioFormat: 'M4A',
    },
    'Munbe Vaa',
    'Shreya Ghoshal'
  );

  assert.ok(originalMp3Score > 90);
  assert.ok(originalMp3Score > lofiCoverScore);
});

test('8. syncActiveConnectorsToPlaylists loads songs, enriches playlists, and reports blocked sources cleanly', async () => {
  const db = createDatabase(':memory:');
  const repo = new ScraperRepository(db);

  repo.upsertSource(
    makeMockHtmlConfig({
      id: 'working_tamil_connector',
      name: 'Working Tamil Connector',
      enabled: true,
      baseUrl: 'https://working-audio.example.org',
      rateLimit: { requestsPerMinute: 30 },
    })
  );

  repo.upsertSource(
    makeMockHtmlConfig({
      id: 'blocked_cf_connector',
      name: 'Blocked Cloudflare Connector',
      enabled: true,
      baseUrl: 'https://cf-blocked.example.org',
      rateLimit: { requestsPerMinute: 30 },
    })
  );

  const mockFetcher: OutboundFetcher = async (url) => {
    if (url.endsWith('/robots.txt')) {
      return { status: 200, ok: true, headers: new Headers(), text: async () => 'User-agent: *\nAllow: /' };
    }
    if (url.includes('cf-blocked.example.org')) {
      return {
        status: 403,
        ok: false,
        headers: new Headers({ 'cf-mitigated': 'challenge' }),
        text: async () => '<html>Cloudflare Challenge</html>',
      };
    }
    if (url.endsWith('.mp3')) {
      return {
        status: 200,
        ok: true,
        headers: new Headers({
          'content-type': 'audio/mpeg',
          'content-length': '5242880',
        }),
        text: async () => '',
      };
    }
    return {
      status: 200,
      ok: true,
      headers: new Headers(),
      text: async () => `
        <div class="track-card">
          <span class="song-title">Munbe Vaa</span>
          <a class="audio-dl" href="/audio/munbe-vaa.mp3">MP3</a>
          <span class="singers">Shreya Ghoshal</span>
          <span class="movie-name">Sillunu Oru Kaadhal</span>
          <span class="composer">A.R. Rahman</span>
          <span class="year">2006</span>
        </div>
      `,
    };
  };

  const engine = new ScraperEngine(repo, mockFetcher, { skipDnsCheck: true });
  const result = await syncActiveConnectorsToPlaylists(
    {
      playlists: SAMPLE_PLAYLISTS,
      queries: ['Munbe Vaa'],
      includeCatalogPlaylists: false,
    },
    { repo, engine }
  );

  assert.equal(result.enabledCount, 2);
  assert.equal(result.loadedSongs.length, 1);
  assert.equal(result.loadedSongs[0]!.streamUrl, 'https://working-audio.example.org/audio/munbe-vaa.mp3');
  assert.equal(result.matchedUpdates.length, 1);
  assert.equal(result.matchedUpdates[0]!.songId, 'sp-munbe');

  const workingReport = result.connectorReports.find((r) => r.id === 'working_tamil_connector');
  const blockedReport = result.connectorReports.find((r) => r.id === 'blocked_cf_connector');
  assert.equal(workingReport?.ok, true);
  assert.equal(blockedReport?.ok, false);
  assert.match(blockedReport?.error ?? '', /Cloudflare|403/i);

  db.close();
});

test('9. Multi-page search fetches sequential pages and HTML next-link chains with deduplication', async () => {
  const db = createDatabase(':memory:');
  const repo = new ScraperRepository(db);

  repo.upsertSource(
    makeMockHtmlConfig({
      id: 'paged_tamil_html',
      name: 'Paged Tamil HTML',
      enabled: true,
      baseUrl: 'https://paged-audio.example.org',
      search: {
        method: 'GET',
        path: '/search',
        queryParameter: 'q',
        pagination: { type: 'page', param: 'page', startPage: 1, maxPages: 3 },
      },
      rateLimit: { requestsPerMinute: 30 },
    })
  );

  repo.upsertSource(
    makeMockHtmlConfig({
      id: 'nextlink_tamil_html',
      name: 'Next-Link Tamil HTML',
      enabled: true,
      baseUrl: 'https://nextlink-audio.example.org',
      search: {
        method: 'GET',
        path: '/search',
        queryParameter: 'q',
        pagination: {
          type: 'next-link',
          nextPageSelector: 'a.next-page',
          maxPages: 3,
        },
      },
      rateLimit: { requestsPerMinute: 30 },
    })
  );

  const mockFetcher: OutboundFetcher = async (url) => {
    if (url.endsWith('/robots.txt')) {
      return { status: 200, ok: true, headers: new Headers(), text: async () => 'User-agent: *\nAllow: /' };
    }
    const parsed = new URL(url);
    const page = parsed.searchParams.get('page') || parsed.searchParams.get('cursor') || '1';

    if (parsed.hostname === 'paged-audio.example.org') {
      if (page === '1') {
        return {
          status: 200,
          ok: true,
          headers: new Headers(),
          text: async () => `
            <div class="track-card">
              <span class="song-title">Munbe Vaa</span>
              <a class="audio-dl" href="/audio/munbe.mp3">MP3</a>
              <span class="singers">Shreya Ghoshal</span>
            </div>
          `,
        };
      }
      if (page === '2') {
        return {
          status: 200,
          ok: true,
          headers: new Headers(),
          text: async () => `
            <div class="track-card">
              <span class="song-title">Uyire Uyire</span>
              <a class="audio-dl" href="/audio/uyire.mp3">MP3</a>
              <span class="singers">Hariharan</span>
            </div>
          `,
        };
      }
      return {
        status: 200,
        ok: true,
        headers: new Headers(),
        text: async () => `<div class="empty">No more results</div>`,
      };
    }

    if (page === '1') {
      return {
        status: 200,
        ok: true,
        headers: new Headers(),
        text: async () => `
          <div class="track-card">
            <span class="song-title">Track Page 1</span>
            <a class="audio-dl" href="/audio/p1.mp3">MP3</a>
          </div>
          <a class="next-page" href="/search?q=Tamil&cursor=2">Next</a>
        `,
      };
    }
    return {
      status: 200,
      ok: true,
      headers: new Headers(),
      text: async () => `
        <div class="track-card">
          <span class="song-title">Track Page 2</span>
          <a class="audio-dl" href="/audio/p2.mp3">MP3</a>
        </div>
      `,
    };
  };

  const engine = new ScraperEngine(repo, mockFetcher, { skipDnsCheck: true });

  // Page 1..2 fetched with explicit runtime maxPages=2, leaves page 3 available via nextStartPage
  const pagedRes = await engine.searchSource('paged_tamil_html', 'Rahman', SAMPLE_PLAYLISTS, {
    startPage: 1,
    maxPages: 2,
  });
  assert.equal(pagedRes.pagesFetched, 2);
  assert.equal(pagedRes.results.length, 2);
  assert.equal(pagedRes.hasMorePages, true);
  assert.equal(pagedRes.nextStartPage, 3);

  // Page 3 returns empty so stops gracefully
  const page3Res = await engine.searchSource('paged_tamil_html', 'Rahman', SAMPLE_PLAYLISTS, {
    startPage: 3,
    maxPages: 1,
  });
  assert.equal(page3Res.results.length, 0);
  assert.equal(page3Res.hasMorePages, false);

  // HTML next-link chain follows /search?q=Tamil&cursor=2 automatically and stops when no next link
  const nextLinkRes = await engine.searchSource('nextlink_tamil_html', 'Tamil', SAMPLE_PLAYLISTS, {
    maxPages: 3,
  });
  assert.equal(nextLinkRes.pagesFetched, 2);
  assert.equal(nextLinkRes.results.length, 2);
  assert.equal(nextLinkRes.hasMorePages, false);

  db.close();
});

test('10. JSON extractor and readJsonSafe surface readable errors instead of raw Unexpected token < when HTML is returned', async () => {
  const jsonConfig = makeMockHtmlConfig({
    id: 'html_mistake_json',
    name: 'HTML Mistake JSON',
    mode: 'json',
    extraction: {
      itemsPath: 'results',
      title: 'title',
      audioUrl: { selector: 'audioUrl', transform: 'url' },
    },
  });

  assert.throws(
    () =>
      extractAndNormalizeMetadata(
        '<!DOCTYPE html><html><head><title>TamilMP3</title></head><body>Hi</body></html>',
        jsonConfig
      ),
    (err: unknown) => {
      assert.ok(err instanceof Error);
      assert.match(err.message, /HTML webpage instead of JSON/i);
      assert.doesNotMatch(err.message, /Unexpected token/);
      return true;
    }
  );

  await assert.rejects(
    () =>
      readJsonSafe(
        new Response('<!DOCTYPE html><html><body>502 Bad Gateway</body></html>', { status: 502 })
      ),
    (err: unknown) => {
      assert.ok(err instanceof Error);
      assert.match(err.message, /HTML page instead of JSON.*502/i);
      assert.doesNotMatch(err.message, /Unexpected token/);
      return true;
    }
  );
});

test('11. HTML extractor handles nested <source>, data-audio, query-param MP3s, direct audio fallback, and diagnostics', () => {
  const htmlWithAudioAndData = `
    <ul class="song-list">
      <li>
        <h3>Vaseegara</h3>
        <audio controls><source src="/media/vaseegara.mp3" type="audio/mpeg" /></audio>
      </li>
      <li>
        <div class="meta" data-audio="/stream.php?file=kaathal.m4a">
          <strong>Kaathal Anukkal</strong>
        </div>
      </li>
    </ul>
  `;

  // Even when itemSelector (.track-card) misses <li>, direct audio fallback still picks both tracks
  const extracted = extractAndNormalizeMetadata(
    htmlWithAudioAndData,
    makeMockHtmlConfig({
      extraction: {
        itemSelector: '.track-card',
        title: 'trackName',
        audioUrl: { selector: 'previewUrl', transform: 'url' },
      },
    })
  );
  assert.equal(extracted.length, 2);
  assert.equal(extracted[0]!.title, 'Vaseegara');
  assert.equal(extracted[0]!.audioUrl, 'https://music-metadata.example.org/media/vaseegara.mp3');
  assert.equal(extracted[1]!.title, 'Kaathal Anukkal');
  assert.equal(extracted[1]!.audioFormat, 'M4A');

  // Diagnostic explains when JSON field names are left on an HTML connector with no direct audio links
  const pageWithOnlySubpages = `
    <div class="song-row"><a href="/song/munbe-vaa">Munbe Vaa</a></div>
  `;
  const jsonFieldDiag = inspectHtmlExtractionDiagnostics(
    pageWithOnlySubpages,
    makeMockHtmlConfig({
      extraction: {
        itemSelector: '.song-row',
        title: 'trackName',
        audioUrl: { selector: 'previewUrl', transform: 'url' },
      },
    })
  );
  assert.match(jsonFieldDiag ?? '', /JSON field selectors/i);

  // Diagnostic explains when strictAudioOnly drops cards linking only to HTML sub-pages
  const strictAudioDiag = inspectHtmlExtractionDiagnostics(
    pageWithOnlySubpages,
    makeMockHtmlConfig({
      extraction: {
        itemSelector: '.song-row',
        title: 'a',
        audioUrl: { selector: 'a', attr: 'href', transform: 'url' },
      },
    })
  );
  assert.match(strictAudioDiag ?? '', /Strict MP3 & Audio Files Only/i);
});

test('12. IsaiMini catalog connector respects robots.txt, crawls album detail pages, and syncs a dedicated playlist', async () => {
  const db = createDatabase(':memory:');
  const repo = new ScraperRepository(db);
  repo.seedDefaultsIfEmpty();

  const isaimini = repo.getSourceByIdOrSlug('isaimini_mobile');
  assert.ok(isaimini, 'isaimini_mobile should be seeded by default');
  assert.equal(isaimini.enabled, true);
  assert.equal(isaimini.baseUrl, 'https://www.isaimini.mobile');
  assert.equal(isaimini.config.search.pagination?.maxPages, 500);

  const clampedCheck = validateScraperConfig({
    ...isaimini.config,
    search: {
      ...isaimini.config.search,
      pagination: { type: 'page', param: 'page', startPage: 1, maxPages: 999 },
    },
  });
  assert.equal(clampedCheck.valid, true);
  assert.equal(clampedCheck.config?.search.pagination?.maxPages, 500);

  const configCheck = validateScraperConfig(isaimini.config);
  assert.equal(configCheck.valid, true, configCheck.errors.join('; '));

  const isaiminiRobots = `
    User-agent: *
    Disallow: /play/
    Disallow: /download/
    Disallow: /admin/
    Disallow: /search.php?q=
  `;
  assert.equal(isPathAllowedByRobotsTxt(isaiminiRobots, '/tamil-songs-2026/'), true);
  assert.equal(isPathAllowedByRobotsTxt(isaiminiRobots, '/jana-nayagan-2026-songs/'), true);
  assert.equal(isPathAllowedByRobotsTxt(isaiminiRobots, '/search.php?q=Munbe'), false);
  assert.equal(isPathAllowedByRobotsTxt(isaiminiRobots, '/play/hash/104814/1/'), false);
  assert.equal(isPathAllowedByRobotsTxt(isaiminiRobots, '/download/hash/104814/1/'), false);

  const itunes = repo.getSourceByIdOrSlug('itunes_tamil_metadata');
  if (itunes) {
    repo.upsertSource({ ...itunes.config, enabled: false });
  }

  const fetchedUrls: string[] = [];
  const mockFetcher: OutboundFetcher = async (url) => {
    fetchedUrls.push(url);
    if (url.endsWith('/robots.txt')) {
      return { status: 200, ok: true, headers: new Headers(), text: async () => isaiminiRobots };
    }
    if (url.includes('/tamil-songs-2026/')) {
      return {
        status: 200,
        ok: true,
        headers: new Headers(),
        text: async () => `
          <ul class="album-list">
            <li class="album-item">
              <div class="album-cover"><img src="/uploads/album-jpg/jana-nayagan-movie-poster.jpg" /></div>
              <div class="album-details">
                <h2 class="album-title"><a href="/jana-nayagan-2026-songs/">Jana Nayagan</a></h2>
                <p class="album-musician">Anirudh Ravichander</p>
              </div>
            </li>
            <li class="album-item">
              <div class="album-details">
                <h2 class="album-title"><a href="/download/blocked-link/">Should Skip Robots Disallow</a></h2>
              </div>
            </li>
            <li class="album-item">
              <div class="album-details">
                <h2 class="album-title"><a href="https://evil.example.net/offsite/">Should Skip Offsite</a></h2>
              </div>
            </li>
          </ul>
        `,
      };
    }
    if (url.includes('/jana-nayagan-2026-songs/')) {
      return {
        status: 200,
        ok: true,
        headers: new Headers(),
        text: async () => `
          <ol class="breadcrumb">
            <li class="breadcrumb-item active"><span>Jana Nayagan</span></li>
          </ol>
          <div class="movie-info">
            <img src="/uploads/album-jpg/jana-nayagan-movie-poster.jpg" />
            <fieldset class="album-info">
              <div class="details"><strong>Music Director:</strong> <span>Anirudh Ravichander</span></div>
              <div class="details"><strong>Album Year:</strong> <a href="/tamil-songs-2026/"><span>2026</span></a></div>
            </fieldset>
          </div>
          <div class="song-list" id="trackid-1">
            <div class="songname">
              <span class="track-number">1</span>
              <h2><a href="/uravu-mp3-download/">Uravu</a></h2>
            </div>
            <div class="downloadinfo">
              <button class="playbutton" data-title="Uravu" data-artist="Anirudh Ravichander, Madhushree" data-album="Jana Nayagan" data-art="/uploads/album-jpg/jana-nayagan-movie-poster.jpg">Play</button>
            </div>
          </div>
          <div class="song-list" id="trackid-2">
            <div class="songname">
              <span class="track-number">2</span>
              <h2><a href="/ulla-olicha-uyire-tamil-song-download/">Ulla Olicha Uyire</a></h2>
            </div>
            <div class="downloadinfo">
              <button class="playbutton" data-title="Ulla Olicha Uyire" data-artist="Anirudh Ravichander, Vivek" data-album="Jana Nayagan" data-art="/uploads/album-jpg/jana-nayagan-movie-poster.jpg">Play</button>
            </div>
          </div>
        `,
      };
    }
    return { status: 404, ok: false, headers: new Headers(), text: async () => 'Not found' };
  };

  const engine = new ScraperEngine(repo, mockFetcher, { skipDnsCheck: true });

  const testRes = await engine.testSource('isaimini_mobile', 'Jana Nayagan');
  assert.equal(testRes.ok, true);
  assert.equal(testRes.robotsAllowed, true);
  assert.equal(testRes.extractedCount, 2);
  assert.equal(testRes.sampleResults[0]!.title, 'Uravu');
  assert.equal(testRes.sampleResults[0]!.musicDirector, 'Anirudh Ravichander');
  assert.equal(testRes.sampleResults[0]!.releaseYear, 2026);
  assert.equal(
    testRes.sampleResults[0]!.artwork,
    'https://www.isaimini.mobile/uploads/album-jpg/jana-nayagan-movie-poster.jpg'
  );

  assert.equal(fetchedUrls.some((u) => u.includes('/download/')), false);
  assert.equal(fetchedUrls.some((u) => u.includes('evil.example.net')), false);

  const syncRes = await syncActiveConnectorsToPlaylists(
    { playlists: SAMPLE_PLAYLISTS, includeCatalogPlaylists: false },
    { repo, engine }
  );
  // Even with maxPages=500, repeated catalog page 2 stops automatically instead of looping 500 times
  const catalogFetches = fetchedUrls.filter((u) => u.includes('/tamil-songs-2026/'));
  assert.ok(catalogFetches.length <= 4, `Expected early duplicate stop, got ${catalogFetches.length} fetches`);
  assert.equal(syncRes.syncedPlaylists.length, 1);
  assert.equal(syncRes.syncedPlaylists[0]!.id, 'connector-isaimini_mobile');
  assert.equal(syncRes.syncedPlaylists[0]!.name, 'IsaiMini Tamil Songs (2026)');
  assert.equal(syncRes.syncedPlaylists[0]!.songs.length, 2);
  assert.equal(syncRes.syncedPlaylists[0]!.songs[0]!.title, 'Uravu');
  assert.equal(syncRes.syncedPlaylists[0]!.songs[0]!.composer, 'Anirudh Ravichander');

  db.close();
});

test('13. Multi-source scraper searches all playlist songs across multiple connectors without 30s trials', async () => {
  clearAudioResolverCache();
  const db = createDatabase(':memory:');
  const repo = new ScraperRepository(db);
  const auth = new AdminAuthManager(repo);

  repo.upsertSource(
    makeMockHtmlConfig({
      id: 'source_alpha',
      name: 'Source Alpha MP3',
      enabled: true,
      baseUrl: 'https://alpha-audio.example.org',
      rateLimit: { requestsPerMinute: 60 },
    })
  );

  repo.upsertSource(
    makeMockHtmlConfig({
      id: 'source_beta',
      name: 'Source Beta MP3',
      enabled: true,
      baseUrl: 'https://beta-audio.example.org',
      rateLimit: { requestsPerMinute: 60 },
    })
  );

  const mockFetcher: OutboundFetcher = async (url) => {
    if (url.endsWith('/robots.txt')) {
      return { status: 200, ok: true, headers: new Headers(), text: async () => 'User-agent: *\nAllow: /' };
    }
    if (url.endsWith('.mp3')) {
      return {
        status: 200,
        ok: true,
        headers: new Headers({
          'content-type': 'audio/mpeg',
          'content-length': '6291456',
        }),
        text: async () => '',
      };
    }
    const parsed = new URL(url);
    const q = (parsed.searchParams.get('q') || '').toLowerCase();

    if (parsed.hostname === 'alpha-audio.example.org' && q.includes('munbe')) {
      return {
        status: 200,
        ok: true,
        headers: new Headers(),
        text: async () => `
          <div class="track-card">
            <span class="song-title">Munbe Vaa</span>
            <a class="audio-dl" href="/full/munbe-vaa-320.mp3">MP3</a>
            <span class="singers">Shreya Ghoshal, Naresh Iyer</span>
            <span class="album-name">Sillunu Oru Kaadhal</span>
            <span class="composer">A.R. Rahman</span>
            <span class="year">2006</span>
          </div>
        `,
      };
    }

    if (parsed.hostname === 'beta-audio.example.org' && q.includes('uyire')) {
      return {
        status: 200,
        ok: true,
        headers: new Headers(),
        text: async () => `
          <div class="track-card">
            <span class="song-title">Uyire Uyire</span>
            <a class="audio-dl" href="https://audio-ssl.mzstatic.com/itunes-assets/uyire-30s.m4a">30s Preview Trap</a>
            <span class="singers">Hariharan, K.S. Chithra</span>
          </div>
          <div class="track-card">
            <span class="song-title">Uyire Uyire</span>
            <a class="audio-dl" href="/full/uyire-full-320.mp3">Full MP3</a>
            <span class="singers">Hariharan, K.S. Chithra</span>
            <span class="album-name">Bombay</span>
            <span class="composer">A.R. Rahman</span>
            <span class="year">1995</span>
          </div>
        `,
      };
    }

    return { status: 200, ok: true, headers: new Headers(), text: async () => '<div class="empty"></div>' };
  };

  const engine = new ScraperEngine(repo, mockFetcher, { skipDnsCheck: true });

  // 1) Multi-source full-track audio resolver picks full MP3 from Source Beta & rejects 30s preview trap
  const resolvedUyire = await resolveTamilSongAudioStream(
    { title: 'Uyire Uyire', artist: 'Hariharan', album: 'Bombay' },
    { repo, engine }
  );
  assert.equal(resolvedUyire.found, true);
  assert.equal(resolvedUyire.verified, true);
  assert.equal(resolvedUyire.isPreview, false);
  assert.equal(resolvedUyire.streamUrl, 'https://beta-audio.example.org/full/uyire-full-320.mp3');
  assert.ok(resolvedUyire.searchedSources.includes('Source Alpha MP3'));
  assert.ok(resolvedUyire.searchedSources.includes('Source Beta MP3'));

  // 2) Multi-source playlist sync searches ALL songs in SAMPLE_PLAYLISTS across BOTH connectors
  const syncRes = await syncActiveConnectorsToPlaylists(
    {
      playlists: SAMPLE_PLAYLISTS,
      includeCatalogPlaylists: false,
      maxQueries: 20,
    },
    { repo, engine }
  );
  assert.equal(syncRes.enabledCount, 2);
  assert.ok(syncRes.searchedQueriesCount >= 2);
  assert.ok(syncRes.verifiedLinksCount >= 2);
  const matchedSongIds = new Set(syncRes.matchedUpdates.map((m) => m.songId));
  assert.ok(matchedSongIds.has('sp-munbe'), 'Should match Munbe Vaa from Source Alpha');
  assert.ok(matchedSongIds.has('sp-uyire'), 'Should match Uyire Uyire from Source Beta');
  assert.equal(
    syncRes.matchedUpdates.some((m) => m.streamUrl.includes('mzstatic.com')),
    false,
    'Must never attach 30s Apple iTunes trial streams'
  );

  // 3) POST /api/scrapers/search-all searches all playlists across both sources
  const app = express();
  app.use(express.json());
  app.use(
    '/api',
    createScraperRouter({
      repo,
      engine,
      auth,
      rateLimiter: (_req, _res, next) => next(),
      includeCatalogPlaylists: false,
    })
  );
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const base = `http://127.0.0.1:${addr.port}`;

  try {
    const setupRes = await fetch(`${base}/api/admin/auth/setup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ passcode: 'multi-source-123' }),
    });
    const { token } = (await setupRes.json()) as { token: string };
    const searchAllRes = await fetch(`${base}/api/scrapers/search-all`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        scrapeAllPlaylists: true,
        playlists: SAMPLE_PLAYLISTS,
      }),
    });
    assert.equal(searchAllRes.status, 200);
    const searchAllData = (await searchAllRes.json()) as {
      multiSource: boolean;
      sourcesSearched: number;
      queriesSearched: number;
      verificationSummary: { foundLinks: number; verifiedLinks: number };
      results: Array<{ title: string; audioVerified?: boolean }>;
      matches: Array<{ songId: string }>;
      sourceReports: Array<{ id: string; ok: boolean }>;
    };
    assert.equal(searchAllData.multiSource, true);
    assert.equal(searchAllData.sourcesSearched, 2);
    assert.equal(searchAllData.queriesSearched, 2);
    assert.equal(searchAllData.sourceReports.length, 2);
    assert.ok(searchAllData.verificationSummary.verifiedLinks >= 2);
    assert.ok(searchAllData.matches.some((m) => m.songId === 'sp-munbe'));
    assert.ok(searchAllData.matches.some((m) => m.songId === 'sp-uyire'));
  } finally {
    server.close();
    db.close();
  }
});

test('14. Audio link verifier finds download links, validates HEAD/Range audio, blocks HTML/SSRF/robots, and syncs only verified links', async () => {
  clearAudioLinkVerifierCache();
  clearAudioResolverCache();

  // Unit checks for file size formatting & audio magic bytes
  assert.equal(formatFileSizeBytes(5242880), '5.0 MB');
  assert.equal(formatFileSizeBytes(65536), '64 KB');
  assert.equal(detectAudioMagicBytes(new Uint8Array([0x49, 0x44, 0x33, 0x03])), 'MP3');
  assert.equal(detectAudioMagicBytes(new Uint8Array([0x66, 0x4c, 0x61, 0x43])), 'FLAC');
  assert.equal(detectAudioMagicBytes(new Uint8Array([0x3c, 0x68, 0x74, 0x6d])), null);

  const mockVerifierFetcher: OutboundFetcher = async (url, init) => {
    const method = (init.method || 'GET').toUpperCase();
    if (url.endsWith('/robots.txt')) {
      return {
        status: 200,
        ok: true,
        headers: new Headers(),
        text: async () => 'User-agent: *\nDisallow: /restricted-download/\n',
      };
    }
    if (url.endsWith('/good-head.mp3')) {
      return {
        status: 200,
        ok: true,
        headers: new Headers({
          'content-type': 'audio/mpeg',
          'content-length': '7340032',
        }),
        text: async () => '',
      };
    }
    if (url.endsWith('/range-only.mp3')) {
      if (method === 'HEAD') {
        return { status: 405, ok: false, headers: new Headers(), text: async () => '' };
      }
      const id3Bytes = new Uint8Array([0x49, 0x44, 0x33, 0x03, 0x00, 0x00, 0x00, 0x00]);
      return {
        status: 206,
        ok: true,
        headers: new Headers({
          'content-type': 'application/octet-stream',
          'content-range': 'bytes 0-1023/4194304',
        }),
        text: async () => 'ID3',
        arrayBuffer: async () => id3Bytes.buffer,
      };
    }
    if (url.endsWith('/fake-html.mp3')) {
      return {
        status: 200,
        ok: true,
        headers: new Headers({
          'content-type': 'text/html; charset=utf-8',
          'content-length': '18000',
        }),
        text: async () => '<!DOCTYPE html><html><body>Download Expired</body></html>',
      };
    }
    if (url.endsWith('/ssrf-redirect.mp3')) {
      return {
        status: 302,
        ok: false,
        headers: new Headers({ location: 'http://127.0.0.1/internal.mp3' }),
        text: async () => '',
      };
    }
    if (url.includes('/search')) {
      return {
        status: 200,
        ok: true,
        headers: new Headers(),
        text: async () => `
          <div class="track-card">
            <span class="song-title">Munbe Vaa</span>
            <button data-download="/good-head.mp3">Download MP3</button>
            <span class="singers">Shreya Ghoshal, Naresh Iyer</span>
            <span class="album-name">Sillunu Oru Kaadhal</span>
            <span class="composer">A.R. Rahman</span>
            <span class="year">2006</span>
          </div>
          <div class="track-card">
            <span class="song-title">Uyire Uyire</span>
            <a download href="/fake-html.mp3">Broken Link</a>
            <span class="singers">Hariharan, K.S. Chithra</span>
            <span class="album-name">Bombay</span>
            <span class="composer">A.R. Rahman</span>
            <span class="year">1995</span>
          </div>
          <div class="track-card">
            <span class="song-title">Robots Blocked Song</span>
            <a download href="/restricted-download/blocked.mp3">Restricted</a>
            <span class="singers">S.P.B.</span>
          </div>
        `,
      };
    }
    return { status: 404, ok: false, headers: new Headers(), text: async () => 'Not Found' };
  };

  // Direct verifier checks
  const okHead = await verifyAudioDownloadLink('https://verify-audio.example.org/good-head.mp3', {
    fetcher: mockVerifierFetcher,
    skipDnsCheck: true,
  });
  assert.equal(okHead.verified, true);
  assert.equal(okHead.status, 'verified');
  assert.equal(okHead.fileSizeLabel, '7.0 MB');
  assert.equal(okHead.detectedFormat, 'MP3');

  const okRange = await verifyAudioDownloadLink('https://verify-audio.example.org/range-only.mp3', {
    fetcher: mockVerifierFetcher,
    skipDnsCheck: true,
  });
  assert.equal(okRange.verified, true);
  assert.equal(okRange.status, 'verified');
  assert.equal(okRange.fileSizeLabel, '4.0 MB');
  assert.equal(okRange.detectedFormat, 'MP3');

  const badHtml = await verifyAudioDownloadLink('https://verify-audio.example.org/fake-html.mp3', {
    fetcher: mockVerifierFetcher,
    skipDnsCheck: true,
  });
  assert.equal(badHtml.verified, false);
  assert.equal(badHtml.status, 'invalid_content');

  const badSsrf = await verifyAudioDownloadLink(
    'https://verify-audio.example.org/ssrf-redirect.mp3',
    { fetcher: mockVerifierFetcher, skipDnsCheck: true }
  );
  assert.equal(badSsrf.verified, false);
  assert.equal(badSsrf.status, 'unsafe_url');

  const badRobots = await verifyAudioDownloadLink(
    'https://verify-audio.example.org/restricted-download/blocked.mp3',
    { fetcher: mockVerifierFetcher, skipDnsCheck: true, respectRobotsTxt: true }
  );
  assert.equal(badRobots.verified, false);
  assert.equal(badRobots.status, 'robots_blocked');

  // Verify-before-sync end-to-end check
  const db = createDatabase(':memory:');
  const repo = new ScraperRepository(db);
  const auth = new AdminAuthManager(repo);
  repo.upsertSource(
    makeMockHtmlConfig({
      id: 'verify_sync_source',
      name: 'Verify Sync Source',
      enabled: true,
      baseUrl: 'https://verify-audio.example.org',
      extraction: {
        itemSelector: '.track-card',
        title: '.song-title',
        audioUrl: { selector: '[data-download], a[download]', transform: 'url' },
        artist: '.singers',
        album: '.album-name',
        musicDirector: '.composer',
        releaseYear: { selector: '.year', transform: 'year' },
      },
      rateLimit: { requestsPerMinute: 60 },
    })
  );

  const engine = new ScraperEngine(repo, mockVerifierFetcher, { skipDnsCheck: true });
  const syncRes = await syncActiveConnectorsToPlaylists(
    {
      playlists: SAMPLE_PLAYLISTS,
      queries: ['Munbe Vaa'],
      includeCatalogPlaylists: false,
    },
    { repo, engine }
  );

  assert.equal(syncRes.foundLinksCount, 3);
  assert.equal(syncRes.verifiedLinksCount, 1);
  assert.equal(syncRes.rejectedLinksCount, 2);
  assert.equal(syncRes.robotsBlockedCount, 1);

  const munbeSong = syncRes.loadedSongs.find((s) => s.title === 'Munbe Vaa');
  const uyireSong = syncRes.loadedSongs.find((s) => s.title === 'Uyire Uyire');
  const blockedSong = syncRes.loadedSongs.find((s) => s.title === 'Robots Blocked Song');

  assert.equal(munbeSong?.streamUrl, 'https://verify-audio.example.org/good-head.mp3');
  assert.equal(munbeSong?.bitrateLabel, 'MP3 · 7.0 MB');
  assert.equal(uyireSong?.streamUrl, '', 'Broken HTML link must NOT be synced as playable streamUrl');
  assert.equal(blockedSong?.streamUrl, '', 'robots.txt blocked link must NOT be synced as streamUrl');

  const munbeMatch = syncRes.matchedUpdates.find((m) => m.songId === 'sp-munbe');
  const uyireMatch = syncRes.matchedUpdates.find((m) => m.songId === 'sp-uyire');
  assert.equal(munbeMatch?.streamUrl, 'https://verify-audio.example.org/good-head.mp3');
  assert.equal(munbeMatch?.audioVerified, true);
  assert.equal(uyireMatch?.streamUrl ?? '', '');

  // Test POST /api/scrapers/verify-links endpoint
  const app = express();
  app.use(express.json());
  app.use(
    '/api',
    createScraperRouter({
      repo,
      engine,
      auth,
      rateLimiter: (_req, _res, next) => next(),
      includeCatalogPlaylists: false,
    })
  );
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const base = `http://127.0.0.1:${addr.port}`;

  try {
    const setupRes = await fetch(`${base}/api/admin/auth/setup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ passcode: 'verify-pass-123' }),
    });
    const { token } = (await setupRes.json()) as { token: string };

    // Unauthenticated verify-links rejected
    const unauth = await fetch(`${base}/api/scrapers/verify-links`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ urls: ['https://verify-audio.example.org/good-head.mp3'] }),
    });
    assert.equal(unauth.status, 401);

    const verifyRes = await fetch(`${base}/api/scrapers/verify-links`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        urls: [
          'https://verify-audio.example.org/good-head.mp3',
          'https://verify-audio.example.org/fake-html.mp3',
          'https://verify-audio.example.org/restricted-download/blocked.mp3',
        ],
      }),
    });
    assert.equal(verifyRes.status, 200);
    const verifyData = (await verifyRes.json()) as {
      summary: { total: number; verified: number; rejected: number; robotsBlocked: number };
    };
    assert.equal(verifyData.summary.total, 3);
    assert.equal(verifyData.summary.verified, 1);
    assert.equal(verifyData.summary.rejected, 2);
    assert.equal(verifyData.summary.robotsBlocked, 1);
  } finally {
    server.close();
    db.close();
  }
});

test('15. GaanaPy handles (Tamil)/(From) suffixes, trailing vowel variants, and artist-hint fallback without YouTube', async () => {
  clearAudioResolverCache();
  clearGaanaResolverCache();

  // Matches "(Tamil)" and "(From ...)" suffixes cleanly and handles trailing vowel diffs ("Uyire" vs "Uyirey")
  assert.ok(
    scoreGaanaSearchCandidate(
      {
        seokey: 'uyirey-from-amaran-tamil',
        title: 'Uyirey (From "Amaran") (Tamil)',
        artists: 'G.V. Prakash Kumar, Nakul Abhyankar',
        language: 'Tamil',
        artwork: '',
      },
      'Uyire',
      'Nakul Abhyankar'
    ) >= 90
  );

  // Allows exact multi-word Tamil title match even if Spotify lists composer vs Gaana crediting singer
  assert.ok(
    scoreGaanaSearchCandidate(
      {
        seokey: 'new-york-nagaram',
        title: 'New York Nagaram',
        artists: 'A. R. Rahman',
        language: 'Tamil',
        artwork: '',
      },
      'New York Nagaram',
      'Vijay Prakash'
    ) >= 70
  );

  // Secondary artist-hint query rescues tracks crowded out of first search page
  const seenQueries: string[] = [];
  const db = createDatabase(':memory:');
  const repo = new ScraperRepository(db);
  const emptyFetcher: OutboundFetcher = async () => ({
    status: 200,
    ok: true,
    headers: new Headers(),
    text: async () => '<html><body></body></html>',
  });
  const engine = new ScraperEngine(repo, emptyFetcher, { skipDnsCheck: true });

  const mockGaanaArtistRetryFetcher: GaanaFetcher = async (url) => {
    const decoded = decodeURIComponent(url);
    if (decoded.includes('type=search')) {
      const kwMatch = decoded.match(/keyword=([^&]+)/);
      const kw = kwMatch?.[1] ?? '';
      seenQueries.push(kw);
      if (kw === 'Kanimaa') {
        return {
          ok: true,
          status: 200,
          text: async () =>
            JSON.stringify({
              gr: [{ gd: [{ seo: 'kanimaa-hindi', ti: 'Kya Khoob', sti: 'Kanchan', language: 'Hindi' }] }],
            }),
        };
      }
      if (kw.includes('Santhosh Narayanan')) {
        return {
          ok: true,
          status: 200,
          text: async () =>
            JSON.stringify({
              gr: [
                {
                  gd: [
                    {
                      seo: 'kanimaa-from-retro',
                      ti: 'Kanimaa (From "Retro")',
                      sti: 'Santhosh Narayanan',
                      language: 'Tamil',
                      aw: 'https://a10.gaanacdn.com/images/kanimaa.jpg',
                    },
                  ],
                },
              ],
            }),
        };
      }
    }
    if (decoded.includes('type=songDetail')) {
      return { ok: false, status: 403, text: async () => '' };
    }
    if (decoded.includes('gaana.com/song/kanimaa-from-retro')) {
      const key = Buffer.from('gy1t#b@jl(b$wtme', 'utf8');
      const ivStr = '0123456789abcdef';
      const cipher = crypto.createCipheriv('aes-128-cbc', key, Buffer.from(ivStr, 'utf8'));
      const enc = Buffer.concat([
        cipher.update('https://vodhls-vh.akamaihd.net/i/kanimaa/128.mp4/master.m3u8', 'utf8'),
        cipher.final(),
      ]);
      const msg = `4xyz${ivStr}${enc.toString('base64')}`;
      return {
        ok: true,
        status: 200,
        text: async () =>
          `<html><script type="application/json">${JSON.stringify({
            props: {
              pageProps: {
                track: {
                  seokey: 'kanimaa-from-retro',
                  track_title: 'Kanimaa (From "Retro")',
                  album_title: 'Retro',
                  language: 'Tamil',
                  duration: '245',
                  artist: [{ name: 'Santhosh Narayanan' }],
                  urls: { high: { message: msg } },
                },
              },
            },
          })}</script></html>`,
      };
    }
    return { ok: false, status: 404, text: async () => '' };
  };

  const resolved = await resolveTamilSongAudioStream(
    { title: 'Kanimaa', artist: 'Santhosh Narayanan', album: 'Hot Hits Tamil' },
    {
      repo,
      engine,
      gaanaFetcher: mockGaanaArtistRetryFetcher,
      skipGaanaHlsVerify: true,
      enableJioSaavnFallback: false,
    }
  );

  assert.equal(resolved.found, true);
  assert.equal(resolved.playbackType, 'gaana-hls');
  assert.equal(resolved.isHls, true);
  assert.ok(seenQueries.some((q) => q.includes('Santhosh Narayanan')));
  assert.equal(
    resolved.searchedSources.some((s) => /youtube/i.test(s)),
    false
  );

  db.close();
});

function encryptSampleGaanaUrl(plainUrl: string): string {
  const key = Buffer.from('gy1t#b@jl(b$wtme', 'utf8');
  const ivStr = '0123456789abcdef';
  const cipher = crypto.createCipheriv('aes-128-cbc', key, Buffer.from(ivStr, 'utf8'));
  const encrypted = Buffer.concat([cipher.update(plainUrl, 'utf8'), cipher.final()]);
  // Offset = 4 -> '4' + 3 padding chars + 16-char IV + base64 ciphertext
  return `4xyz${ivStr}${encrypted.toString('base64')}`;
}

test('16. GaanaPy resolver decrypts AES-128-CBC HLS streams, enforces SSRF/Tamil scoring, rewrites manifests, and batch-resolves playlists', async () => {
  clearAudioResolverCache();
  clearGaanaResolverCache();

  // 1. AES-128-CBC GaanaPy decryption
  const rawHlsUrl = 'https://vodhls-vh.akamaihd.net/i/songs/19/1234/1234_64.mp4/master.m3u8?hdnea=abc';
  const encryptedToken = encryptSampleGaanaUrl(rawHlsUrl);
  assert.equal(decryptGaanaStreamUrl(encryptedToken), rawHlsUrl);
  assert.equal(decryptGaanaStreamUrl('invalid-short'), '');

  // 2. CDN host allowlist blocks private/SSRF targets and non-Gaana domains
  assert.equal(isAllowedGaanaCdnUrl(rawHlsUrl), true);
  assert.equal(
    isAllowedGaanaCdnUrl('https://stream-cdn.gaanacdn.com/hls/munbe/320.mp4/master.m3u8'),
    true
  );
  assert.equal(isAllowedGaanaCdnUrl('http://127.0.0.1:3000/secret.m3u8'), false);
  assert.equal(isAllowedGaanaCdnUrl('https://169.254.169.254/latest/meta-data/'), false);
  assert.equal(isAllowedGaanaCdnUrl('https://evil.example.com/track.m3u8'), false);

  // 3. Manifest rewriting proxies segments/sub-playlists via /api/tamil/gaana-hls
  const masterManifest = [
    '#EXTM3U',
    '#EXT-X-STREAM-INF:BANDWIDTH=320000',
    'index_0_a.m3u8?sd=1',
    '#EXT-X-MEDIA:TYPE=AUDIO,URI="https://vodhls-vh.akamaihd.net/i/songs/audio.m3u8"',
  ].join('\n');
  const rewritten = rewriteGaanaHlsManifest(masterManifest, rawHlsUrl);
  assert.match(rewritten, /\/api\/tamil\/gaana-hls\?url=https%3A%2F%2Fvodhls-vh\.akamaihd\.net/);
  assert.equal(
    rewritten.includes(
      buildGaanaHlsProxyUrl('https://vodhls-vh.akamaihd.net/i/songs/19/1234/1234_64.mp4/index_0_a.m3u8?sd=1')
    ),
    true
  );

  // 4. Tamil search scoring strictly filters non-Tamil, covers, and wrong artists
  assert.equal(
    scoreGaanaSearchCandidate(
      { seokey: 'arabic-kuthu-odia', title: 'Arabic Kuthu', artists: 'Odia Singer', language: 'Odia', artwork: '' },
      'Arabic Kuthu',
      'Anirudh Ravichander'
    ),
    -1
  );
  assert.equal(
    scoreGaanaSearchCandidate(
      { seokey: 'munbe-lofi', title: 'Munbe Vaa (Lo-Fi Cover)', artists: 'Naresh Iyer', language: 'Tamil', artwork: '' },
      'Munbe Vaa',
      'Naresh Iyer'
    ),
    -1
  );
  const tamilScore = scoreGaanaSearchCandidate(
    { seokey: 'munbe-vaa', title: 'Munbe Vaa', artists: 'Naresh Iyer, Shreya Ghoshal', language: 'Tamil', artwork: '' },
    'Munbe Vaa',
    'Shreya Ghoshal, Naresh Iyer'
  );
  assert.ok(tamilScore >= 100);

  // 5. SSR HTML fallback extraction when songDetail API returns 403
  const mockSsrHtml = `<html><body><script type="application/json">${JSON.stringify({
    props: {
      pageProps: {
        track: {
          seokey: 'munbe-vaa',
          track_title: 'Munbe Vaa',
          album_title: 'Sillunu Oru Kaadhal',
          language: 'Tamil',
          duration: '357',
          artwork_large: 'https://a10.gaanacdn.com/images/munbe.jpg',
          artist: [{ name: 'Naresh Iyer' }, { name: 'Shreya Ghoshal' }],
          urls: {
            medium: { message: encryptSampleGaanaUrl('https://vodhls-vh.akamaihd.net/i/munbe/64.mp4/master.m3u8') },
            high: { message: encryptSampleGaanaUrl('https://vodhls-vh.akamaihd.net/i/munbe/128.mp4/master.m3u8') },
          },
        },
      },
    },
  })}</script></body></html>`;

  const extractedSsr = extractGaanaTrackFromHtml(mockSsrHtml, 'munbe-vaa');
  assert.ok(extractedSsr);
  assert.equal(
    extractedSsr.streamUrls.veryHigh,
    'https://vodhls-vh.akamaihd.net/i/munbe/320.mp4/master.m3u8'
  );
  assert.equal(extractedSsr.durationSec, 357);

  // 6. End-to-end mixed playlist batch resolution: Munbe Vaa -> GaanaPy 320kbps HLS, unavailable track -> found: false (zero YouTube)
  const db = createDatabase(':memory:');
  const repo = new ScraperRepository(db);
  const emptyFetcher: OutboundFetcher = async () => ({
    status: 200,
    ok: true,
    headers: new Headers(),
    text: async () => '<html><body></body></html>',
  });
  const engine = new ScraperEngine(repo, emptyFetcher, { skipDnsCheck: true });

  const mockGaanaFetcher: GaanaFetcher = async (url) => {
    if (url.includes('type=search') && decodeURIComponent(url).toLowerCase().includes('munbe')) {
      return {
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            gr: [
              {
                gd: [
                  {
                    seo: 'munbe-vaa',
                    ti: 'Munbe Vaa',
                    sti: 'Naresh Iyer, Shreya Ghoshal',
                    language: 'Tamil',
                    aw: 'https://a10.gaanacdn.com/images/munbe.jpg',
                  },
                ],
              },
            ],
          }),
      };
    }
    if (url.includes('type=search')) {
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ gr: [{ gd: [] }] }),
      };
    }
    if (url.includes('type=songDetail')) {
      return { ok: false, status: 403, text: async () => '{"status":0}' };
    }
    if (url.includes('gaana.com/song/munbe-vaa')) {
      return { ok: true, status: 200, text: async () => mockSsrHtml };
    }
    if (url.includes('320.mp4/master.m3u8')) {
      return {
        ok: true,
        status: 200,
        text: async () => '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=320000\nseg.m3u8\n',
      };
    }
    return { ok: false, status: 404, text: async () => '' };
  };

  const batch = await resolvePlaylistBatchAudio(
    [
      { id: 's1', title: 'Munbe Vaa', artist: 'Naresh Iyer, Shreya Ghoshal', album: 'Sillunu Oru Kaadhal' },
      { id: 's2', title: 'Unavailable Song', artist: 'Tamil Artist', album: 'Spotify Playlist' },
    ],
    {
      repo,
      engine,
      gaanaFetcher: mockGaanaFetcher,
      enableJioSaavnFallback: false,
    },
    { concurrency: 2, maxSongs: 10 }
  );

  assert.equal(batch.s1?.found, true);
  assert.equal(batch.s1?.playbackType, 'gaana-hls');
  assert.equal(batch.s1?.isHls, true);
  assert.equal(batch.s1?.audioFormat, '320 kbps AAC');
  assert.match(batch.s1?.streamUrl ?? '', /^\/api\/tamil\/gaana-hls\?url=/);

  assert.equal(batch.s2?.found, false);
  assert.equal(batch.s2?.playbackType, null);
  assert.equal(batch.s2?.streamUrl, null);

  db.close();
});

test('17. JioSaavnPy runs as primary 320 kbps AAC source, minimizes GaanaPy queries, and GaanaPy handles secondary misses with WAF circuit-breaker', async () => {
  clearAudioResolverCache();
  clearGaanaResolverCache();
  clearJioSaavnResolverCache();

  // 1. Verified DES-ECB decryption vector matching ZingyTomato/JiosaavnPy (key "38346591")
  const sampleEnc =
    'ID2ieOjCrwfgWvL5sXl4B1ImC5QfbsDy97Othj7aiAOupa67EguJs+Q4+4Fgu850t+/BZOnJqzDzWPLdOsUy2hw7tS9a8Gtq';
  const urls = decryptJioSaavnStreamUrls(sampleEnc, true);
  assert.equal(
    urls.mediumQuality,
    'https://aac.saavncdn.com/595/86c6a67ff7120d287cb4484ea020f488_96.mp4'
  );
  assert.equal(
    urls.highQuality,
    'https://aac.saavncdn.com/595/86c6a67ff7120d287cb4484ea020f488_160.mp4'
  );
  assert.equal(
    urls.veryHighQuality,
    'https://aac.saavncdn.com/595/86c6a67ff7120d287cb4484ea020f488_320.mp4'
  );
  assert.equal(decryptJioSaavnStreamUrls('bad-short', true).mediumQuality, '');

  // 2. Allowlist permits Akamai JioSaavn full-track CDN but blocks preview/private/SSRF URLs
  assert.equal(isAllowedJioSaavnCdnUrl(urls.veryHighQuality), true);
  assert.equal(
    isAllowedJioSaavnCdnUrl('https://preview.saavncdn.com/595/sample_96_p.mp4'),
    false
  );
  assert.equal(
    isAllowedJioSaavnCdnUrl('https://aac.saavncdn.com/595/sample_96_p.mp4'),
    false
  );
  assert.equal(isAllowedJioSaavnCdnUrl('http://127.0.0.1:3000/track.mp4'), false);
  assert.equal(isAllowedJioSaavnCdnUrl('https://169.254.169.254/latest/meta-data/'), false);

  // 3. Strictly rejects covers, non-Tamil versions, and short ringtones
  assert.equal(
    scoreJioSaavnSearchCandidate(
      {
        id: 'cover1',
        title: 'One Name (Cover Version)',
        album: 'One Name (Cover Version)',
        artists: 'Some Cover Artist',
        music: 'Anirudh Ravichander',
        language: 'tamil',
        durationSec: 180,
        artwork: '',
        is320kbps: true,
        encryptedMediaUrl: sampleEnc,
      },
      'One Name',
      'Anirudh Ravichander'
    ),
    -1
  );
  assert.equal(
    scoreJioSaavnSearchCandidate(
      {
        id: 'te1',
        title: 'One Name (From &quot;Jailer 2&quot;)',
        album: 'One Name',
        artists: 'Anirudh Ravichander',
        music: 'Anirudh Ravichander',
        language: 'telugu',
        durationSec: 204,
        artwork: '',
        is320kbps: true,
        encryptedMediaUrl: sampleEnc,
      },
      'One Name',
      'Anirudh Ravichander'
    ),
    -1
  );
  const tamilScore = scoreJioSaavnSearchCandidate(
    {
      id: 'ta1',
      title: 'One Name (From &quot;Jailer 2&quot;)',
      album: 'One Name (From &quot;Jailer 2&quot;)',
      artists: 'Anirudh Ravichander, Super Subu',
      music: 'Anirudh Ravichander',
      language: 'tamil',
      durationSec: 204,
      artwork: '',
      is320kbps: true,
      encryptedMediaUrl: sampleEnc,
    },
    'One Name',
    'Anirudh Ravichander, Super Subu'
  );
  assert.ok(tamilScore >= 100);

  // 4. End-to-end priority check:
  //    - 'One Name' resolves on Primary JioSaavnPy WITHOUT hitting GaanaPy (keeping Gaana search load low)
  //    - 'Munbe Vaa' misses JioSaavnPy -> falls back to Secondary GaanaPy 320kbps HLS
  //    - 'Missing Everywhere' misses both -> found: false (zero YouTube)
  const db = createDatabase(':memory:');
  const repo = new ScraperRepository(db);
  const emptyFetcher: OutboundFetcher = async () => ({
    status: 200,
    ok: true,
    headers: new Headers(),
    text: async () => '<html><body></body></html>',
  });
  const engine = new ScraperEngine(repo, emptyFetcher, { skipDnsCheck: true });

  const gaanaQueriesCalled: string[] = [];
  const mockSecondaryGaanaFetcher: GaanaFetcher = async (url) => {
    gaanaQueriesCalled.push(url);
    if (url.includes('type=search') && decodeURIComponent(url).toLowerCase().includes('munbe')) {
      return {
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            gr: [
              {
                gd: [
                  {
                    seo: 'munbe-vaa',
                    ti: 'Munbe Vaa',
                    sti: 'Naresh Iyer, Shreya Ghoshal',
                    language: 'Tamil',
                    aw: 'https://a10.gaanacdn.com/images/munbe.jpg',
                  },
                ],
              },
            ],
          }),
      };
    }
    if (url.includes('type=songDetail')) {
      return {
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            tracks: [
              {
                seokey: 'munbe-vaa',
                track_title: 'Munbe Vaa',
                album_title: 'Sillunu Oru Kaadhal',
                language: 'Tamil',
                duration: '357',
                artwork_large: 'https://a10.gaanacdn.com/images/munbe.jpg',
                artist: [{ name: 'Naresh Iyer' }, { name: 'Shreya Ghoshal' }],
                urls: {
                  high: {
                    message: encryptSampleGaanaUrl(
                      'https://vodhls-vh.akamaihd.net/i/munbe/320.mp4/master.m3u8'
                    ),
                  },
                },
              },
            ],
          }),
      };
    }
    if (url.includes('320.mp4/master.m3u8')) {
      return {
        ok: true,
        status: 200,
        text: async () => '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=320000\nseg.m3u8\n',
      };
    }
    return {
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ gr: [{ gd: [] }] }),
    };
  };

  const mockJioSaavnFetcher: JioSaavnFetcher = async (url, init) => {
    if (url.includes('search.getResults')) {
      const q = decodeURIComponent(url);
      if (q.toLowerCase().includes('one name')) {
        return {
          ok: true,
          status: 200,
          text: async () =>
            JSON.stringify({
              results: [
                {
                  id: 'MR9vBb1t',
                  title: 'One Name (From &quot;Jailer 2&quot;)',
                  language: 'tamil',
                  image: 'https://c.saavncdn.com/111/One-Name-150x150.jpg',
                  more_info: {
                    album: 'Jailer 2',
                    duration: '204',
                    '320kbps': 'true',
                    music: 'Anirudh Ravichander, Super Subu',
                    encrypted_media_url: sampleEnc,
                    artistMap: {
                      primary_artists: [{ name: 'Anirudh Ravichander' }, { name: 'Super Subu' }],
                      singers: [],
                    },
                  },
                },
              ],
            }),
        };
      }
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ results: [] }),
      };
    }
    if (init?.method === 'HEAD' && url.includes('_320.mp4')) {
      return {
        ok: true,
        status: 200,
        headers: new Headers({
          'content-type': 'audio/mp4',
          'content-length': '8123456',
        }),
        text: async () => '',
      };
    }
    return { ok: false, status: 404, text: async () => '' };
  };

  const batch = await resolvePlaylistBatchAudio(
    [
      { id: 't1', title: 'One Name', artist: 'Anirudh Ravichander, Super Subu', album: 'Hot Hits Tamil' },
      { id: 't2', title: 'Munbe Vaa', artist: 'Naresh Iyer, Shreya Ghoshal', album: 'Sillunu Oru Kaadhal' },
      { id: 't3', title: 'Missing Everywhere', artist: 'Unknown Artist', album: 'Unknown Album' },
    ],
    {
      repo,
      engine,
      gaanaFetcher: mockSecondaryGaanaFetcher,
      jiosaavnFetcher: mockJioSaavnFetcher,
    },
    { concurrency: 1, maxSongs: 10 }
  );

  // t1 resolved on Primary JioSaavnPy without ever querying GaanaPy
  assert.equal(batch.t1?.found, true);
  assert.equal(batch.t1?.playbackType, 'jiosaavn-aac');
  assert.equal(batch.t1?.isHls, false);
  assert.equal(batch.t1?.audioFormat, '320 kbps AAC');
  assert.equal(batch.t1?.sourceLabel, 'JioSaavnPy · Full Audio');
  assert.equal(
    batch.t1?.streamUrl,
    'https://aac.saavncdn.com/595/86c6a67ff7120d287cb4484ea020f488_320.mp4'
  );
  assert.deepEqual(batch.t1?.searchedSources, ['JioSaavnPy 320kbps']);
  assert.equal(
    gaanaQueriesCalled.some((u) => decodeURIComponent(u).toLowerCase().includes('one name')),
    false
  );

  // t2 missed JioSaavnPy -> rescued by Secondary GaanaPy
  assert.equal(batch.t2?.found, true);
  assert.equal(batch.t2?.playbackType, 'gaana-hls');
  assert.equal(batch.t2?.isHls, true);
  assert.deepEqual(batch.t2?.searchedSources, ['JioSaavnPy 320kbps', 'GaanaPy 320kbps']);

  // t3 missed both -> honest found: false
  assert.equal(batch.t3?.found, false);
  assert.equal(batch.t3?.playbackType, null);
  assert.equal(batch.t3?.streamUrl, null);
  assert.deepEqual(batch.t3?.searchedSources, ['JioSaavnPy 320kbps', 'GaanaPy 320kbps']);

  // 5. Verify HTTP 403 WAF Access Denied on Secondary GaanaPy stops retries immediately after JioSaavnPy misses
  let blockedGaanaCallCount = 0;
  const mock403GaanaFetcher: GaanaFetcher = async () => {
    blockedGaanaCallCount += 1;
    return {
      ok: false,
      status: 403,
      text: async () => '<HTML><TITLE>Access Denied</TITLE></HTML>',
    };
  };
  const missedEverywhereWithWaf = await resolveTamilSongAudioStream(
    { title: 'Gaana Only Missing', artist: 'Unknown Tamil Artist', album: 'Album' },
    {
      repo,
      engine,
      gaanaFetcher: mock403GaanaFetcher,
      jiosaavnFetcher: mockJioSaavnFetcher,
    }
  );
  assert.equal(blockedGaanaCallCount, 1);
  assert.equal(missedEverywhereWithWaf.found, false);
  assert.deepEqual(missedEverywhereWithWaf.searchedSources, ['JioSaavnPy 320kbps', 'GaanaPy 320kbps']);

  db.close();
});

test('18. SavedStreamStore persists resolved JSON links, skips repeat external searches, hydrates playlists, and validates Android sync imports', async () => {
  clearAudioResolverCache();
  clearGaanaResolverCache();
  clearJioSaavnResolverCache();

  const db = createDatabase(':memory:');
  const repo = new ScraperRepository(db);
  const emptyFetcher: OutboundFetcher = async () => ({
    status: 200,
    ok: true,
    headers: new Headers(),
    text: async () => '<html><body></body></html>',
  });
  const engine = new ScraperEngine(repo, emptyFetcher, { skipDnsCheck: true });
  const savedStore = new SavedStreamStore(':memory:');

  const sampleEnc =
    'ID2ieOjCrwfgWvL5sXl4B1ImC5QfbsDy97Othj7aiAOupa67EguJs+Q4+4Fgu850t+/BZOnJqzDzWPLdOsUy2hw7tS9a8Gtq';
  let jiosaavnLookupCount = 0;

  const countingJioFetcher: JioSaavnFetcher = async (url, init) => {
    if (url.includes('search.getResults')) {
      jiosaavnLookupCount += 1;
      return {
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            results: [
              {
                id: 'MR9vBb1t',
                title: 'One Name (From &quot;Jailer 2&quot;)',
                language: 'tamil',
                image: 'https://c.saavncdn.com/111/One-Name-150x150.jpg',
                more_info: {
                  album: 'Jailer 2',
                  duration: '204',
                  '320kbps': 'true',
                  music: 'Anirudh Ravichander, Super Subu',
                  encrypted_media_url: sampleEnc,
                  artistMap: {
                    primary_artists: [{ name: 'Anirudh Ravichander' }, { name: 'Super Subu' }],
                    singers: [],
                  },
                },
              },
            ],
          }),
      };
    }
    if (init?.method === 'HEAD' && url.includes('_320.mp4')) {
      return {
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'audio/mp4', 'content-length': '8123456' }),
        text: async () => '',
      };
    }
    return { ok: false, status: 404, text: async () => '' };
  };

  // First lookup resolves via JioSaavnPy and saves to JSON vault
  const first = await resolveTamilSongAudioStream(
    { title: 'One Name', artist: 'Anirudh Ravichander, Super Subu', album: 'Jailer 2' },
    { repo, engine, savedStore, jiosaavnFetcher: countingJioFetcher, enableGaanaFallback: false }
  );
  assert.equal(first.found, true);
  assert.equal(first.playbackType, 'jiosaavn-aac');
  assert.equal(jiosaavnLookupCount, 1);

  // Second lookup reuses Saved Link Vault immediately with ZERO external searches
  const second = await resolveTamilSongAudioStream(
    { title: 'One Name', artist: 'Anirudh Ravichander' },
    { repo, engine, savedStore, jiosaavnFetcher: countingJioFetcher, enableGaanaFallback: false }
  );
  assert.equal(second.found, true);
  assert.deepEqual(second.searchedSources, ['Saved Link Vault']);
  assert.equal(jiosaavnLookupCount, 1);

  // forceRefresh invalidates stale entry and queries source again
  const refreshed = await resolveTamilSongAudioStream(
    { title: 'One Name', artist: 'Anirudh Ravichander', forceRefresh: true },
    { repo, engine, savedStore, jiosaavnFetcher: countingJioFetcher, enableGaanaFallback: false }
  );
  assert.equal(refreshed.found, true);
  assert.equal(jiosaavnLookupCount, 2);

  // Playlist hydration pre-attaches saved link onto catalog songs
  const hydrated = savedStore.hydrateSongs([
    {
      id: 'sp_onename',
      title: 'One Name',
      artist: 'Anirudh Ravichander',
      album: 'Hot Hits Tamil',
      composer: 'Anirudh Ravichander',
      year: '2025',
      durationSec: 204,
      language: 'tamil',
      mood: 'mass',
      imageUrl: '',
      streamUrl: '',
      sourceType: 'spotify-catalog',
      sourceLabel: 'Full Track Ready',
    },
  ]);
  assert.equal(hydrated[0]?.sourceType, 'jiosaavn-aac');
  assert.equal(
    hydrated[0]?.streamUrl,
    'https://aac.saavncdn.com/595/86c6a67ff7120d287cb4484ea020f488_320.mp4'
  );

  // Android JSON import rejects private SSRF URLs and 30s preview clips while keeping valid HTTPS streams
  const importStats = savedStore.importStreams([
    {
      title: 'Valid Imported Track',
      artist: 'A.R. Rahman',
      playbackType: 'jiosaavn-aac',
      streamUrl: 'https://aac.saavncdn.com/595/valid_320.mp4',
      audioFormat: '320 kbps AAC',
    },
    {
      title: 'Blocked Preview Clip',
      artist: 'A.R. Rahman',
      playbackType: 'jiosaavn-aac',
      streamUrl: 'https://preview.saavncdn.com/595/sample_96_p.mp4',
    },
    {
      title: 'Blocked Private SSRF',
      artist: 'Attacker',
      playbackType: 'direct-audio',
      streamUrl: 'https://127.0.0.1/internal.mp3',
    },
  ]);
  assert.equal(importStats.imported, 1);
  assert.equal(importStats.skipped, 2);
  assert.ok(savedStore.getSavedStream('Valid Imported Track', 'A.R. Rahman'));
  assert.equal(savedStore.getSavedStream('Blocked Preview Clip', 'A.R. Rahman'), null);
  assert.equal(savedStore.getSavedStream('Blocked Private SSRF', 'Attacker'), null);

  // Artwork hydration upgrades generic Spotify playlist cover (ab67706f...) both when unhydrated and when streamUrl is already set
  const genericPlaylistBanner = 'https://i.scdn.co/image/ab67706f00000002d062a00b3847';
  const realAlbumBanner = 'https://c.saavncdn.com/111/One-Name-500x500.jpg';
  savedStore.saveResolvedStream({
    title: 'One Name',
    artist: 'Anirudh Ravichander',
    playbackType: 'jiosaavn-aac',
    streamUrl: 'https://aac.saavncdn.com/595/86c6a67ff7120d287cb4484ea020f488_320.mp4',
    artwork: realAlbumBanner,
  });

  const hydratedFromGeneric = savedStore.hydrateSongs([
    {
      id: 'sp_onename_generic',
      title: 'One Name',
      artist: 'Anirudh Ravichander',
      album: 'Hot Hits Tamil',
      composer: 'Anirudh Ravichander',
      year: '2025',
      durationSec: 204,
      language: 'tamil',
      mood: 'mass',
      imageUrl: genericPlaylistBanner,
      streamUrl: '',
      sourceType: 'spotify-catalog',
      sourceLabel: 'Spotify Track',
    },
    {
      id: 'sp_onename_already_streamed',
      title: 'One Name',
      artist: 'Anirudh Ravichander',
      album: 'Hot Hits Tamil',
      composer: 'Anirudh Ravichander',
      year: '2025',
      durationSec: 204,
      language: 'tamil',
      mood: 'mass',
      imageUrl: genericPlaylistBanner,
      streamUrl: 'https://aac.saavncdn.com/595/86c6a67ff7120d287cb4484ea020f488_320.mp4',
      sourceType: 'jiosaavn-aac',
      sourceLabel: 'JioSaavnPy · Full Audio',
    },
  ]);

  assert.equal(hydratedFromGeneric[0]?.imageUrl, realAlbumBanner);
  assert.equal(hydratedFromGeneric[1]?.imageUrl, realAlbumBanner);

  db.close();
});
