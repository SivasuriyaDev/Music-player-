import http from 'http';
import { Readable } from 'stream';
import type { ReadableStream as NodeReadableStream } from 'stream/web';
import express, { type NextFunction, type Request, type Response } from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer as createViteServer, type ViteDevServer } from 'vite';
import { closeDatabase, getDatabase } from './src/server/db/database.ts';
import { ScraperRepository } from './src/server/db/scraperRepository.ts';
import { AdminAuthManager } from './src/server/scraper/adminAuth.ts';
import { resolvePlaylistBatchAudio, resolveTamilSongAudioStream } from './src/server/scraper/audioResolver.ts';
import { ScraperEngine } from './src/server/scraper/engine.ts';
import { isAllowedGaanaCdnUrl, rewriteGaanaHlsManifest } from './src/server/scraper/gaanaResolver.ts';
import { syncActiveConnectorsToPlaylists } from './src/server/scraper/playlistConnectorSync.ts';
import { createScraperRouter } from './src/server/scraper/router.ts';
import { SavedStreamStore } from './src/server/scraper/savedStreamStore.ts';
import {
  getDailyEngineStatus,
  runDailySpotifyPlaylistEngine,
  startDailyPlaylistScheduler,
  stopDailyPlaylistScheduler,
} from './src/server/dailyAutoPlaylistEngine.ts';
import { assignDistinctPlaylistCovers } from './src/utils/dailyPlaylistEngine.ts';
import {
  generateCustomAutoPlaylist,
  getSpotifyTamilDirectory,
  getTamilArtistProfile,
  loadSpotifyDirectoryPlaylist,
  matchSpotifyPlaylistFromInput,
  searchPublicSpotifyPlaylists,
  searchTamilSongs,
} from './src/server/tamilCatalog.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function createRateLimiter(options: { windowMs: number; max: number }) {
  const hits = new Map<string, { count: number; resetAt: number }>();

  return (req: Request, res: Response, next: NextFunction) => {
    const now = Date.now();
    if (hits.size > 2000) {
      for (const [key, entry] of hits.entries()) {
        if (entry.resetAt <= now) hits.delete(key);
      }
    }

    const clientIp =
      (typeof req.headers['x-forwarded-for'] === 'string'
        ? req.headers['x-forwarded-for'].split(',')[0]?.trim()
        : undefined) ||
      req.ip ||
      'unknown';

    const existing = hits.get(clientIp);
    if (!existing || existing.resetAt <= now) {
      hits.set(clientIp, { count: 1, resetAt: now + options.windowMs });
      return next();
    }

    if (existing.count >= options.max) {
      const retryAfterSec = Math.max(1, Math.ceil((existing.resetAt - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      return res.status(429).json({ error: 'Too many requests. Please slow down and try again shortly.' });
    }

    existing.count += 1;
    return next();
  };
}

function sanitizeQueryParam(raw: unknown, maxLen = 200): string {
  if (typeof raw !== 'string') return '';
  return raw.replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, maxLen);
}

function resolveServerBind(): { port: number; host: string } {
  const args = process.argv.slice(2);
  let cliPort: number | null = null;
  let cliHost: string | null = null;

  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if ((arg === '--port' || arg === '-p') && args[i + 1]) {
      const parsed = Number.parseInt(args[i + 1]!, 10);
      if (Number.isFinite(parsed) && parsed > 0) cliPort = parsed;
      i += 1;
    } else if (arg?.startsWith('--port=')) {
      const parsed = Number.parseInt(arg.slice('--port='.length), 10);
      if (Number.isFinite(parsed) && parsed > 0) cliPort = parsed;
    } else if (arg === '--host' && args[i + 1]) {
      cliHost = args[i + 1]!;
      i += 1;
    } else if (arg?.startsWith('--host=')) {
      cliHost = arg.slice('--host='.length);
    }
  }

  const envPort = Number.parseInt(process.env.PORT || '', 10);
  const port = cliPort ?? (Number.isFinite(envPort) && envPort > 0 ? envPort : 3000);
  const host = cliHost && cliHost !== 'true' ? cliHost : '0.0.0.0';
  return { port, host };
}

async function startServer() {
  const app = express();
  const httpServer = http.createServer(app);
  const { port: PORT, host: HOST } = resolveServerBind();
  const isProd = process.env.NODE_ENV === 'production';

  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '256kb' }));

  // Strict security headers (zero embedded third-party frames)
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
    const scriptSrc = isProd
      ? "script-src 'self'"
      : "script-src 'self' 'unsafe-inline' 'unsafe-eval'";
    const connectSrc = isProd
      ? "connect-src 'self' https:"
      : "connect-src 'self' ws: wss: https:";
    res.setHeader(
      'Content-Security-Policy',
      [
        "default-src 'self'",
        scriptSrc,
        "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
        "font-src 'self' https://fonts.gstatic.com data:",
        "img-src 'self' data: blob: https:",
        "media-src 'self' https: blob:",
        "frame-src 'self'",
        connectSrc,
        "object-src 'none'",
        "base-uri 'self'",
      ].join('; ')
    );
    next();
  });

  app.use('/api', (req, res, next) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, HEAD, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, Range');
    res.setHeader('Access-Control-Expose-Headers', 'Content-Length, Content-Range, Accept-Ranges');
    if (req.method === 'OPTIONS') {
      return res.status(204).end();
    }
    return next();
  });

  const apiLimiter = createRateLimiter({ windowMs: 60 * 1000, max: 60 });
  const savedStreamStore = new SavedStreamStore();

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'IsaiStream Official Spotify & Local Audio API' });
  });

  // Search Tamil songs across cached official Spotify Tamil playlists
  app.get('/api/tamil/search', apiLimiter, async (req, res) => {
    try {
      const q = sanitizeQueryParam(req.query.q, 180);
      const limit = Math.min(40, Math.max(1, Number(req.query.limit) || 24));
      if (!q) {
        return res.json({ songs: [] });
      }
      const songs = await searchTamilSongs(q, limit);
      return res.json({ songs: savedStreamStore.hydrateSongs(songs) });
    } catch (err) {
      console.error('Search error:', err);
      return res.status(500).json({ error: 'Failed to search Tamil songs.' });
    }
  });

  const hydrateDailyPayload = (data: Awaited<ReturnType<typeof runDailySpotifyPlaylistEngine>>) => {
    const hydratedNew = savedStreamStore.hydratePlaylists([data.newSongsPlaylist])[0]!;
    const hydratedMixes = savedStreamStore.hydratePlaylists(data.dailyMixes);
    const distinctDaily = assignDistinctPlaylistCovers([hydratedNew, ...hydratedMixes]);
    const finalNew = distinctDaily[0]!;
    const finalMixes = distinctDaily.slice(1);
    const dailyById = new Map(distinctDaily.map((pl) => [pl.id, pl]));
    const hydratedPlaylists = savedStreamStore
      .hydratePlaylists(data.playlists)
      .map((pl) => dailyById.get(pl.id) ?? pl);

    return {
      playlists: hydratedPlaylists,
      newSongsPlaylist: finalNew,
      dailyMixes: finalMixes,
      updatedSpotifyPlaylists: savedStreamStore.hydratePlaylists(data.updatedSpotifyPlaylists),
      featuredSongs: savedStreamStore.hydrateSongs(data.featuredSongs),
      engineStatus: data.engineStatus,
    };
  };

  // Fetch auto-curated Tamil playlists, Daily Auto Mixes & New Tamil Songs synced from Spotify
  app.get('/api/tamil/playlists/auto', apiLimiter, async (req, res) => {
    try {
      const refresh = req.query.refresh === '1';
      const data = await runDailySpotifyPlaylistEngine({ forceRefresh: refresh });
      return res.json(hydrateDailyPayload(data));
    } catch (err) {
      console.error('Auto-playlist error:', err);
      return res.status(500).json({ error: 'Failed to load auto-playlists.' });
    }
  });

  // Trigger an explicit live Spotify visit & Daily Auto-Playlist creation run
  app.post('/api/tamil/playlists/daily-sync', apiLimiter, async (_req, res) => {
    try {
      const data = await runDailySpotifyPlaylistEngine({
        forceRefresh: true,
        refreshNonce: String(Date.now()),
      });
      return res.json(hydrateDailyPayload(data));
    } catch (err) {
      console.error('Daily Spotify sync error:', err);
      return res.status(500).json({ error: 'Failed to sync daily playlists from Spotify.' });
    }
  });

  // Read current Daily Auto-Playlist Engine status
  app.get('/api/tamil/playlists/engine-status', (_req, res) => {
    return res.json({ engineStatus: getDailyEngineStatus() });
  });

  // Generate a custom Tamil auto-playlist from mood/composer/era rules
  app.post('/api/tamil/playlists/generate', apiLimiter, async (req, res) => {
    try {
      const { name, mood, composer, era, query, limit } = req.body ?? {};
      const playlist = await generateCustomAutoPlaylist({
        name: sanitizeQueryParam(name, 80) || undefined,
        mood: typeof mood === 'string' ? (mood as never) : 'all',
        composer: sanitizeQueryParam(composer, 80) || undefined,
        era: typeof era === 'string' ? (era as never) : 'all',
        query: sanitizeQueryParam(query, 120) || undefined,
        limit:
          typeof limit === 'number' && Number.isFinite(limit)
            ? Math.min(40, Math.max(5, Math.floor(limit)))
            : 25,
      });
      return res.json({
        playlist: {
          ...playlist,
          songs: savedStreamStore.hydrateSongs(playlist.songs),
        },
      });
    } catch (err) {
      console.error('Custom auto-playlist error:', err);
      return res.status(500).json({ error: 'Failed to generate auto-playlist.' });
    }
  });

  // Spotify Tamil Playlists Directory (87 curated playlists)
  app.get('/api/spotify/directory', (_req, res) => {
    return res.json({ items: getSpotifyTamilDirectory() });
  });

  // Live Spotify Playlist Finder (by keyword)
  app.get('/api/spotify/search', apiLimiter, async (req, res) => {
    try {
      const q = sanitizeQueryParam(req.query.q, 150);
      if (!q) {
        return res.json({ results: [] });
      }
      const results = await searchPublicSpotifyPlaylists(q);
      return res.json({ results });
    } catch (err) {
      console.error('Spotify search error:', err);
      return res.status(500).json({ error: 'Failed to search public Spotify playlists.' });
    }
  });

  app.get('/api/spotify/directory/:id', apiLimiter, async (req, res) => {
    try {
      const dirId = sanitizeQueryParam(req.params.id, 80);
      if (!/^[a-z0-9-]+$/i.test(dirId)) {
        return res.status(400).json({ error: 'Invalid playlist identifier.' });
      }
      const playlist = await loadSpotifyDirectoryPlaylist(dirId);
      if (!playlist) {
        return res.status(404).json({ error: 'Spotify Tamil playlist not found.' });
      }
      return res.json({
        playlist: {
          ...playlist,
          songs: savedStreamStore.hydrateSongs(playlist.songs),
        },
      });
    } catch (err) {
      console.error('Directory load error:', err);
      return res.status(500).json({ error: 'Failed to load Spotify Tamil playlist.' });
    }
  });

  // Load any public Spotify playlist URL or search term into the Tamil catalog
  app.post('/api/spotify/match', apiLimiter, async (req, res) => {
    try {
      const input = sanitizeQueryParam(req.body?.input, 300);
      if (!input) {
        return res.status(400).json({ error: 'Please paste a Spotify playlist link or enter a playlist name.' });
      }
      const result = await matchSpotifyPlaylistFromInput(input);
      return res.json({
        ...result,
        playlist: {
          ...result.playlist,
          songs: savedStreamStore.hydrateSongs(result.playlist.songs),
        },
      });
    } catch (err) {
      const message =
        err instanceof Error && err.message.length < 160
          ? err.message
          : 'Failed to load Spotify playlist.';
      console.error('Spotify load error:', err);
      return res.status(422).json({ error: message });
    }
  });

  // Artist / Music Director profile
  app.get('/api/tamil/artist', apiLimiter, async (req, res) => {
    try {
      const name = sanitizeQueryParam(req.query.name, 100) || 'Anirudh Ravichander';
      const profile = await getTamilArtistProfile(name);
      return res.json({
        ...profile,
        tracks: savedStreamStore.hydrateSongs(profile.tracks),
      });
    } catch (err) {
      console.error('Artist profile error:', err);
      return res.status(500).json({ error: 'Failed to load artist profile.' });
    }
  });

  // Universal Configurable Scraper Engine API
  const db = getDatabase();
  const scraperRepo = new ScraperRepository(db);
  scraperRepo.seedDefaultsIfEmpty();
  const scraperAuth = new AdminAuthManager(scraperRepo);
  const scraperEngine = new ScraperEngine(scraperRepo);
  const scraperLimiter = createRateLimiter({ windowMs: 60 * 1000, max: 45 });
  const playLimiter = createRateLimiter({ windowMs: 60 * 1000, max: 240 });

  // Safe SSRF-guarded HLS manifest & AAC/TS segment proxy for Gaana 320 kbps audio
  app.all('/api/tamil/gaana-hls', async (req, res) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      return res.status(405).json({ error: 'Method not allowed.' });
    }
    const rawUrl = typeof req.query.url === 'string' ? req.query.url.trim() : '';
    if (!rawUrl || !isAllowedGaanaCdnUrl(rawUrl)) {
      return res.status(403).json({ error: 'Only verified Gaana CDN HLS streams are allowed.' });
    }

    try {
      const reqHeaders: Record<string, string> = {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        Origin: 'https://gaana.com',
        Referer: 'https://gaana.com/',
      };
      if (typeof req.headers.range === 'string' && req.headers.range) {
        reqHeaders.Range = req.headers.range;
      }

      const connectCtrl = new AbortController();
      const connectTimer = setTimeout(() => connectCtrl.abort(), 12000);
      let upstream: globalThis.Response;
      try {
        upstream = await fetch(rawUrl, {
          method: req.method === 'HEAD' ? 'HEAD' : 'GET',
          headers: reqHeaders,
          signal: connectCtrl.signal,
        });
      } finally {
        clearTimeout(connectTimer);
      }

      if (!upstream.ok && upstream.status !== 206) {
        return res.status(upstream.status).json({ error: 'Upstream Gaana CDN stream unavailable.' });
      }

      const contentType = upstream.headers.get('content-type') || '';
      const isManifest =
        contentType.toLowerCase().includes('mpegurl') ||
        /\.m3u8(\?|$)/i.test(rawUrl);

      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Accept-Ranges', 'bytes');

      if (isManifest) {
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
        if (req.method === 'HEAD') {
          return res.status(200).end();
        }
        const manifestText = await upstream.text();
        if (!manifestText.includes('#EXTM3U')) {
          return res.status(502).json({ error: 'Invalid HLS playlist returned by CDN.' });
        }
        const rewritten = rewriteGaanaHlsManifest(manifestText, upstream.url || rawUrl);
        return res.status(200).send(rewritten);
      }

      res.setHeader('Cache-Control', 'private, max-age=300');
      const contentRange = upstream.headers.get('content-range');
      if (contentRange) {
        res.setHeader('Content-Range', contentRange);
      }
      res.setHeader('Content-Type', contentType || 'video/MP2T');
      if (req.method === 'HEAD') {
        const len = upstream.headers.get('content-length');
        if (len) res.setHeader('Content-Length', len);
        return res.status(upstream.status).end();
      }

      const bytes = Buffer.from(await upstream.arrayBuffer());
      res.setHeader('Content-Length', String(bytes.length));
      return res.status(upstream.status === 206 ? 206 : 200).send(bytes);
    } catch (err) {
      console.error('Gaana HLS proxy error:', err);
      return res.status(502).json({ error: 'Failed to stream audio segment from CDN.' });
    }
  });

  // Safe SSRF-guarded Range-capable CORS audio streaming proxy for Web Audio DSP & AnalyserNode
  app.all('/api/tamil/stream-audio', async (req, res) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      return res.status(405).json({ error: 'Method not allowed.' });
    }
    const rawUrl = typeof req.query.url === 'string' ? req.query.url.trim() : '';
    try {
      const parsed = new URL(rawUrl);
      if (parsed.protocol !== 'https:' || parsed.username || parsed.password) {
        return res.status(400).json({ error: 'Invalid audio URL.' });
      }
      const host = parsed.hostname.toLowerCase();
      if (
        host === 'localhost' ||
        host === '127.0.0.1' ||
        host === '::1' ||
        host.endsWith('.local') ||
        /^10\.|^192\.168\.|^172\.(1[6-9]|2\d|3[01])\.|^169\.254\./.test(host)
      ) {
        return res.status(403).json({ error: 'Private network addresses are blocked.' });
      }

      const reqHeaders: Record<string, string> = {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
      };
      if (typeof req.headers.range === 'string' && req.headers.range) {
        reqHeaders.Range = req.headers.range;
      }

      const connectCtrl = new AbortController();
      const connectTimer = setTimeout(() => connectCtrl.abort(), 15000);
      let upstream: globalThis.Response;
      try {
        upstream = await fetch(parsed.href, {
          method: req.method === 'HEAD' ? 'HEAD' : 'GET',
          headers: reqHeaders,
          signal: connectCtrl.signal,
        });
      } finally {
        clearTimeout(connectTimer);
      }
      if (!upstream.ok && upstream.status !== 206) {
        return res.status(upstream.status).json({ error: 'Failed to stream remote audio.' });
      }

      const ct = upstream.headers.get('content-type') || 'audio/mp4';
      if (!/(audio|mp4|mpeg|aac|ogg|flac|octet-stream|video\/mp2t)/i.test(ct)) {
        return res.status(415).json({ error: 'Unsupported media type.' });
      }

      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Accept-Ranges', upstream.headers.get('accept-ranges') || 'bytes');
      res.setHeader('Content-Type', ct);
      const cl = upstream.headers.get('content-length');
      if (cl) res.setHeader('Content-Length', cl);
      const cr = upstream.headers.get('content-range');
      if (cr) res.setHeader('Content-Range', cr);
      res.setHeader('Cache-Control', 'private, max-age=600');

      if (req.method === 'HEAD' || !upstream.body) {
        return res.status(upstream.status === 206 ? 206 : 200).end();
      }

      res.status(upstream.status === 206 ? 206 : 200);
      const nodeStream = Readable.fromWeb(upstream.body as unknown as NodeReadableStream);
      nodeStream.on('error', () => {
        if (!res.headersSent) {
          res.status(502).end();
        } else {
          res.destroy();
        }
      });
      res.on('close', () => {
        if (!res.writableEnded) {
          nodeStream.destroy();
        }
      });
      nodeStream.pipe(res);
      return;
    } catch {
      if (!res.headersSent) {
        return res.status(502).json({ error: 'Unable to stream audio file.' });
      }
      return;
    }
  });

  // Safe SSRF-guarded audio download proxy for browser offline caching when CDN lacks CORS headers
  app.get('/api/tamil/offline-audio', async (req, res) => {
    const rawUrl = typeof req.query.url === 'string' ? req.query.url.trim() : '';
    try {
      const parsed = new URL(rawUrl);
      if (parsed.protocol !== 'https:' || parsed.username || parsed.password) {
        return res.status(400).json({ error: 'Invalid audio URL.' });
      }
      const host = parsed.hostname.toLowerCase();
      if (
        host === 'localhost' ||
        host === '127.0.0.1' ||
        host === '::1' ||
        host.endsWith('.local') ||
        /^10\.|^192\.168\.|^172\.(1[6-9]|2\d|3[01])\.|^169\.254\./.test(host)
      ) {
        return res.status(403).json({ error: 'Private network addresses are blocked.' });
      }
      const upstream = await fetch(parsed.href, {
        method: 'GET',
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        },
        signal: AbortSignal.timeout(25000),
      });
      if (!upstream.ok) {
        return res.status(upstream.status).json({ error: 'Failed to fetch audio file.' });
      }
      const ct = upstream.headers.get('content-type') || 'audio/mp4';
      if (!/(audio|mp4|mpeg|aac|ogg|flac|octet-stream)/i.test(ct)) {
        return res.status(415).json({ error: 'Unsupported media type for offline download.' });
      }
      const bytes = Buffer.from(await upstream.arrayBuffer());
      if (bytes.length > 45 * 1024 * 1024) {
        return res.status(413).json({ error: 'Audio file too large for offline cache.' });
      }
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Content-Type', ct);
      res.setHeader('Content-Length', String(bytes.length));
      return res.status(200).send(bytes);
    } catch {
      return res.status(502).json({ error: 'Unable to download audio file.' });
    }
  });

  // Portable JSON sync endpoints for Web & Android apps (zero SQL, pre-resolved stream URLs)
  app.get('/api/tamil/saved-tracks', apiLimiter, async (_req, res) => {
    try {
      const tracks = savedStreamStore.listSavedStreams(1000);
      const stats = savedStreamStore.getStats();
      const auto = await runDailySpotifyPlaylistEngine({ forceRefresh: false });
      return res.json({
        version: 1,
        count: stats.count,
        updatedAt: stats.updatedAt,
        tracks,
        playlists: savedStreamStore.hydratePlaylists(auto.playlists),
      });
    } catch (err) {
      console.error('Saved tracks export error:', err);
      return res.status(500).json({ error: 'Failed to export saved tracks.' });
    }
  });

  app.post('/api/tamil/saved-tracks/import', apiLimiter, (req, res) => {
    try {
      const rawTracks = Array.isArray(req.body?.tracks) ? req.body.tracks : [];
      if (rawTracks.length === 0) {
        return res.status(400).json({ error: 'No valid tracks provided in import payload.' });
      }
      const outcome = savedStreamStore.importStreams(rawTracks);
      savedStreamStore.flushNow();
      return res.json({
        ...outcome,
        ...savedStreamStore.getStats(),
      });
    } catch (err) {
      console.error('Saved tracks import error:', err);
      return res.status(500).json({ error: 'Failed to import saved tracks.' });
    }
  });

  // Resolve a playable official audio stream (M4A/MP3/GaanaPy HLS/JioSaavnPy AAC) for any Tamil catalog track on demand
  app.post('/api/tamil/resolve-audio', playLimiter, async (req, res) => {
    try {
      const title = sanitizeQueryParam(req.body?.title, 180);
      const artist = sanitizeQueryParam(req.body?.artist, 180);
      const album = sanitizeQueryParam(req.body?.album, 180);
      const forceRefresh = Boolean(req.body?.forceRefresh);
      if (!title) {
        return res.status(400).json({ error: 'Song title is required.' });
      }
      const result = await resolveTamilSongAudioStream(
        { title, artist: artist || undefined, album: album || undefined, forceRefresh },
        { repo: scraperRepo, engine: scraperEngine, savedStore: savedStreamStore }
      );
      return res.json(result);
    } catch (err) {
      console.error('Audio resolve error:', err);
      return res.status(500).json({ error: 'Failed to resolve playable audio stream.' });
    }
  });

  // Batch-resolve all tracks in a playlist so every song becomes immediately playable
  app.post('/api/tamil/playlists/resolve-all', playLimiter, async (req, res) => {
    try {
      const rawSongs = Array.isArray(req.body?.songs) ? req.body.songs : [];
      const sanitizedSongs = rawSongs
        .slice(0, 40)
        .map((s: unknown) => {
          const item = (s && typeof s === 'object' ? s : {}) as Record<string, unknown>;
          return {
            id: sanitizeQueryParam(item.id, 120),
            title: sanitizeQueryParam(item.title, 180),
            artist: sanitizeQueryParam(item.artist, 180) || undefined,
            album: sanitizeQueryParam(item.album, 180) || undefined,
          };
        })
        .filter((s: { id: string; title: string }) => Boolean(s.id && s.title));

      if (sanitizedSongs.length === 0) {
        return res.json({ resolved: {} });
      }

      const resolved = await resolvePlaylistBatchAudio(
        sanitizedSongs,
        { repo: scraperRepo, engine: scraperEngine, savedStore: savedStreamStore },
        { concurrency: 4, maxSongs: 40 }
      );
      return res.json({ resolved });
    } catch (err) {
      console.error('Batch playlist resolve error:', err);
      return res.status(500).json({ error: 'Failed to resolve playlist audio tracks.' });
    }
  });

  // Sync active Scraper Studio connectors directly with playlists and return matched/loaded songs
  app.post('/api/tamil/playlists/sync-connectors', scraperLimiter, async (req, res) => {
    try {
      const playlistId = sanitizeQueryParam(req.body?.playlistId, 100) || undefined;
      const clientPlaylists = Array.isArray(req.body?.playlists) ? req.body.playlists : [];
      const queries = Array.isArray(req.body?.queries)
        ? req.body.queries
            .filter((q: unknown): q is string => typeof q === 'string')
            .map((q: string) => sanitizeQueryParam(q, 140))
            .filter(Boolean)
            .slice(0, 5)
        : undefined;

      const maxQueries =
        typeof req.body?.maxQueries === 'number' && Number.isFinite(req.body.maxQueries)
          ? Math.min(80, Math.max(1, Math.round(req.body.maxQueries)))
          : undefined;

      const result = await syncActiveConnectorsToPlaylists(
        {
          playlistId,
          playlists: clientPlaylists,
          queries,
          maxQueries,
          includeCatalogPlaylists: true,
        },
        { repo: scraperRepo, engine: scraperEngine }
      );
      return res.json(result);
    } catch (err) {
      console.error('Connector playlist sync error:', err);
      return res.status(500).json({ error: 'Failed to sync active connectors with playlists.' });
    }
  });

  app.use(
    '/api',
    createScraperRouter({
      repo: scraperRepo,
      engine: scraperEngine,
      auth: scraperAuth,
      rateLimiter: scraperLimiter,
      includeCatalogPlaylists: true,
    })
  );

  app.all('/api/*', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  let vite: ViteDevServer | null = null;
  if (!isProd) {
    const hmrDisabled = process.env.DISABLE_HMR === 'true';
    vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: hmrDisabled ? false : { server: httpServer },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  await new Promise<void>((resolve, reject) => {
    httpServer.once('error', reject);
    httpServer.listen(PORT, HOST, () => {
      httpServer.off('error', reject);
      console.log(`IsaiStream server running on http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}`);
      startDailyPlaylistScheduler();
      resolve();
    });
  });

  const shutdown = (signal: string) => {
    console.log(`Received ${signal}, shutting down IsaiStream server...`);
    stopDailyPlaylistScheduler();
    const forceExitTimer = setTimeout(() => process.exit(0), 3000);
    forceExitTimer.unref();
    void (async () => {
      try {
        if (vite) await vite.close();
      } catch {
        // Ignore Vite close error during shutdown
      }
      httpServer.close(() => {
        try {
          savedStreamStore.flushNow();
        } catch {
          // Ignore saved stream flush error during shutdown
        }
        try {
          closeDatabase();
        } catch {
          // Ignore DB close error during shutdown
        }
        process.exit(0);
      });
    })();
  };

  process.once('SIGTERM', () => shutdown('SIGTERM'));
  process.once('SIGINT', () => shutdown('SIGINT'));
}

startServer().catch((err) => {
  console.error('Failed to start IsaiStream server:', err);
  process.exit(1);
});
