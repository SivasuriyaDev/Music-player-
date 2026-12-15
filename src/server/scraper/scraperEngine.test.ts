import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import express from 'express';
import type { Playlist } from '../../types/music';
import type { ScraperConfig } from '../../types/scraper';
import { readJsonSafe } from '../../utils/safeFetchJson';
import {
  deduplicateNormalizedMetadata,
  matchMetadataToPlaylists,
  normalizeTransliteratedText,
  transliterateTamilToLatin,
} from '../../utils/songMatcher';
import { createDatabase } from '../db/database';
import { ScraperRepository } from '../db/scraperRepository';
import { AdminAuthManager } from './adminAuth';
import { scoreAudioCandidate } from './audioResolver';
import { ScraperEngine, type OutboundFetcher } from './engine';
import { extractAndNormalizeMetadata, inspectHtmlExtractionDiagnostics } from './extractor';
import { syncActiveConnectorsToPlaylists } from './playlistConnectorSync';
import { createScraperRouter } from './router';
import {
  assertSafeOutboundUrl,
  isIpPrivateOrReserved,
  isPathAllowedByRobotsTxt,
  validateScraperConfig,
} from './security';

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
              previewUrl: 'https://audio-ssl.mzstatic.com/itunes-assets/munbe.m4a',
              artistName: 'Shreya Ghoshal',
              collectionName: 'Sillunu Oru Kaadhal',
              releaseDate: '2006-09-08T07:00:00Z',
              artworkUrl100: 'https://is1-ssl.mzstatic.com/image/thumb/munbe.jpg',
              trackViewUrl: 'https://music.apple.com/track/munbe',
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

    // List seeded sources
    const listRes = await fetch(`${base}/api/scrapers`, { headers });
    assert.equal(listRes.status, 200);
    const listData = (await listRes.json()) as { sources: Array<{ id: string }> };
    assert.equal(listData.sources.length, 3);

    // Test source
    const testRes = await fetch(`${base}/api/scrapers/itunes_tamil_metadata/test`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ query: 'Munbe Vaa' }),
    });
    assert.equal(testRes.status, 200);
    const testJson = (await testRes.json()) as { result: { ok: boolean; extractedCount: number } };
    assert.equal(testJson.result.ok, true);
    assert.equal(testJson.result.extractedCount, 1);

    // Search source + match confirmation
    const searchRes = await fetch(`${base}/api/scrapers/itunes_tamil_metadata/search`, {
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

    const logsRes = await fetch(`${base}/api/scrapers/itunes_tamil_metadata/logs`, { headers });
    assert.equal(logsRes.status, 200);
    const logsJson = (await logsRes.json()) as { logs: unknown[] };
    assert.ok(logsJson.logs.length >= 2);
  } finally {
    server.close();
    db.close();
  }
});

test('7. Audio resolver scoring prioritizes exact original matches and rejects missing stream URLs', () => {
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





