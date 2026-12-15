import express, { type NextFunction, type Request, type Response } from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';
import { getDatabase } from './src/server/db/database';
import { ScraperRepository } from './src/server/db/scraperRepository';
import { AdminAuthManager } from './src/server/scraper/adminAuth';
import { resolveTamilSongAudioStream } from './src/server/scraper/audioResolver';
import { ScraperEngine } from './src/server/scraper/engine';
import { syncActiveConnectorsToPlaylists } from './src/server/scraper/playlistConnectorSync';
import { createScraperRouter } from './src/server/scraper/router';
import {
  generateCustomAutoPlaylist,
  getAutoPlaylists,
  getSpotifyTamilDirectory,
  getTamilArtistProfile,
  loadSpotifyDirectoryPlaylist,
  matchSpotifyPlaylistFromInput,
  searchPublicSpotifyPlaylists,
  searchTamilSongs,
} from './src/server/tamilCatalog';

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

async function startServer() {
  const app = express();
  const PORT = Number(process.env.PORT || 3000);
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
        "img-src 'self' data: https:",
        "media-src 'self' https: blob:",
        "frame-src 'none'",
        connectSrc,
        "object-src 'none'",
        "base-uri 'self'",
      ].join('; ')
    );
    next();
  });

  const apiLimiter = createRateLimiter({ windowMs: 60 * 1000, max: 60 });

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
      return res.json({ songs });
    } catch (err) {
      console.error('Search error:', err);
      return res.status(500).json({ error: 'Failed to search Tamil songs.' });
    }
  });

  // Fetch auto-curated Tamil playlists sourced from Spotify official playlists
  app.get('/api/tamil/playlists/auto', apiLimiter, async (req, res) => {
    try {
      const refresh = req.query.refresh === '1';
      const data = await getAutoPlaylists(refresh);
      return res.json(data);
    } catch (err) {
      console.error('Auto-playlist error:', err);
      return res.status(500).json({ error: 'Failed to load auto-playlists.' });
    }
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
      return res.json({ playlist });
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
      return res.json({ playlist });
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
      return res.json(result);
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
      return res.json(profile);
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
  const playLimiter = createRateLimiter({ windowMs: 60 * 1000, max: 120 });

  // Resolve a playable official audio stream (M4A/MP3) for any Tamil catalog track on demand
  app.post('/api/tamil/resolve-audio', playLimiter, async (req, res) => {
    try {
      const title = sanitizeQueryParam(req.body?.title, 180);
      const artist = sanitizeQueryParam(req.body?.artist, 180);
      const album = sanitizeQueryParam(req.body?.album, 180);
      if (!title) {
        return res.status(400).json({ error: 'Song title is required.' });
      }
      const result = await resolveTamilSongAudioStream(
        { title, artist: artist || undefined, album: album || undefined },
        { repo: scraperRepo, engine: scraperEngine }
      );
      return res.json(result);
    } catch (err) {
      console.error('Audio resolve error:', err);
      return res.status(500).json({ error: 'Failed to resolve playable audio stream.' });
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

      const result = await syncActiveConnectorsToPlaylists(
        {
          playlistId,
          playlists: clientPlaylists,
          queries,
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

  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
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

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`IsaiStream server running on http://localhost:${PORT}`);
  });
}

startServer();
