import express, { type Request, type Response, type Router } from 'express';
import type { Playlist } from '../../types/music';
import type { ScraperRepository } from '../db/scraperRepository';
import { getAutoPlaylists } from '../tamilCatalog';
import type { AdminAuthManager } from './adminAuth';
import type { ScraperEngine } from './engine';
import { validateScraperConfig } from './security';

function sanitizeParam(raw: unknown, maxLen = 120): string {
  if (typeof raw !== 'string') return '';
  return raw.replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, maxLen);
}

export function createScraperRouter(deps: {
  repo: ScraperRepository;
  engine: ScraperEngine;
  auth: AdminAuthManager;
  rateLimiter: express.RequestHandler;
  includeCatalogPlaylists?: boolean;
}): Router {
  const router = express.Router();
  const { repo, engine, auth, rateLimiter } = deps;
  const includeCatalog = deps.includeCatalogPlaylists !== false;

  // Admin auth endpoints
  router.get('/admin/auth/status', (req: Request, res: Response) => {
    const token = auth.extractBearerToken(req);
    res.json({
      authenticated: auth.verifyToken(token),
      setupRequired: auth.isSetupRequired(),
      envConfigured: auth.isEnvPasscodeConfigured(),
    });
  });

  router.post('/admin/auth/setup', rateLimiter, (req: Request, res: Response) => {
    const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode : '';
    const result = auth.claimInitialPasscode(passcode);
    if (!result.ok) {
      return res.status(400).json({ error: result.error });
    }
    const session = auth.issueToken();
    return res.status(201).json(session);
  });

  router.post('/admin/auth/login', rateLimiter, (req: Request, res: Response) => {
    if (auth.isSetupRequired()) {
      return res.status(409).json({ error: 'Initial admin passcode setup is required first.' });
    }
    const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode : '';
    if (!auth.verifyPasscode(passcode)) {
      return res.status(401).json({ error: 'Invalid admin passcode.' });
    }
    const session = auth.issueToken();
    return res.json(session);
  });

  router.post('/admin/auth/logout', (req: Request, res: Response) => {
    const token = auth.extractBearerToken(req);
    auth.revokeToken(token);
    return res.json({ ok: true });
  });

  // Protected scraper engine endpoints
  router.get('/scrapers', auth.requireAdmin, (_req: Request, res: Response) => {
    const sources = repo.listSources();
    res.json({ sources });
  });

  router.get('/scrapers/statistics', auth.requireAdmin, (_req: Request, res: Response) => {
    const statistics = repo.getStatistics();
    res.json({ statistics });
  });

  router.post('/scrapers/validate', auth.requireAdmin, (req: Request, res: Response) => {
    const validation = validateScraperConfig(req.body?.config ?? req.body);
    if (!validation.valid) {
      return res.status(400).json({ valid: false, errors: validation.errors });
    }
    return res.json({ valid: true, config: validation.config, errors: [] });
  });

  router.post('/scrapers/import', auth.requireAdmin, rateLimiter, (req: Request, res: Response) => {
    const rawPayload = req.body?.configs ?? req.body;
    const list = Array.isArray(rawPayload) ? rawPayload : [rawPayload];
    if (list.length === 0 || list.length > 25) {
      return res.status(400).json({ error: 'Provide between 1 and 25 scraper configurations.' });
    }

    const imported = [];
    for (let i = 0; i < list.length; i += 1) {
      const check = validateScraperConfig(list[i]);
      if (!check.valid || !check.config) {
        return res.status(400).json({
          error: `Invalid config at index ${i}: ${check.errors.join(' ')}`,
          errors: check.errors,
        });
      }
      const saved = repo.upsertSource(check.config);
      repo.addLog({
        sourceId: saved.id,
        level: 'info',
        event: 'config_imported',
        message: `Imported configuration v${saved.version} for "${saved.name}".`,
      });
      imported.push(saved);
    }

    return res.status(201).json({ imported });
  });

  router.post('/scrapers', auth.requireAdmin, rateLimiter, (req: Request, res: Response) => {
    const check = validateScraperConfig(req.body?.config ?? req.body);
    if (!check.valid || !check.config) {
      return res.status(400).json({ error: check.errors[0] || 'Invalid scraper configuration.', errors: check.errors });
    }
    if (repo.getSourceByIdOrSlug(check.config.id)) {
      return res.status(409).json({ error: `Scraper source "${check.config.id}" already exists.` });
    }
    const created = repo.upsertSource(check.config);
    repo.addLog({
      sourceId: created.id,
      level: 'info',
      event: 'source_created',
      message: `Created scraper source "${created.name}" (${created.mode}).`,
    });
    return res.status(201).json({ source: created });
  });

  router.put('/scrapers/:id', auth.requireAdmin, rateLimiter, (req: Request, res: Response) => {
    const id = sanitizeParam(req.params.id, 80);
    const existing = repo.getSourceByIdOrSlug(id);
    if (!existing) {
      return res.status(404).json({ error: 'Scraper source not found.' });
    }

    const rawBody = req.body?.config ?? req.body;
    const merged = {
      ...existing.config,
      ...(typeof rawBody === 'object' && rawBody ? rawBody : {}),
      id: existing.id,
    };
    const check = validateScraperConfig(merged);
    if (!check.valid || !check.config) {
      return res.status(400).json({ error: check.errors[0] || 'Invalid configuration.', errors: check.errors });
    }

    const updated = repo.upsertSource(check.config);
    repo.addLog({
      sourceId: updated.id,
      level: 'info',
      event: 'source_updated',
      message: `Updated configuration (${updated.enabled ? 'enabled' : 'disabled'}) v${updated.version}.`,
    });
    return res.json({ source: updated });
  });

  router.delete('/scrapers/:id', auth.requireAdmin, (req: Request, res: Response) => {
    const id = sanitizeParam(req.params.id, 80);
    const deleted = repo.deleteSource(id);
    if (!deleted) {
      return res.status(404).json({ error: 'Scraper source not found.' });
    }
    return res.json({ ok: true, id });
  });

  router.post('/scrapers/:id/test', auth.requireAdmin, rateLimiter, async (req: Request, res: Response) => {
    const id = sanitizeParam(req.params.id, 80);
    const existing = repo.getSourceByIdOrSlug(id);
    if (!existing) {
      return res.status(404).json({ error: 'Scraper source not found.' });
    }
    const sampleQuery = sanitizeParam(req.body?.query, 120) || 'Munbe Vaa';
    const result = await engine.testSource(existing.id, sampleQuery);
    return res.json({ result });
  });

  router.post('/scrapers/:id/search', auth.requireAdmin, rateLimiter, async (req: Request, res: Response) => {
    const id = sanitizeParam(req.params.id, 80);
    const existing = repo.getSourceByIdOrSlug(id);
    if (!existing) {
      return res.status(404).json({ error: 'Scraper source not found.' });
    }

    const query = sanitizeParam(req.body?.query, 160);
    if (!query) {
      return res.status(400).json({ error: 'Search query is required.' });
    }

    const clientPlaylists = Array.isArray(req.body?.playlists)
      ? (req.body.playlists as Playlist[]).slice(0, 30)
      : [];

    let combinedPlaylists = clientPlaylists;
    if (includeCatalog) {
      try {
        const autoData = await getAutoPlaylists(false);
        const seen = new Set(clientPlaylists.map((p) => p.id));
        combinedPlaylists = [
          ...clientPlaylists,
          ...autoData.playlists.filter((p) => !seen.has(p.id)),
        ];
      } catch {
        // Use client playlists alone if Spotify auto-pool is temporarily unavailable
      }
    }

    const startPage =
      typeof req.body?.startPage === 'number' && Number.isFinite(req.body.startPage)
        ? Math.max(0, Math.round(req.body.startPage))
        : undefined;
    const maxPages =
      typeof req.body?.maxPages === 'number' && Number.isFinite(req.body.maxPages)
        ? Math.min(10, Math.max(1, Math.round(req.body.maxPages)))
        : undefined;

    try {
      const searchRes = await engine.searchSource(existing.id, query, combinedPlaylists, {
        startPage,
        maxPages,
      });
      return res.json(searchRes);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Search execution failed.';
      const status = msg.includes('rate limit') ? 429 : msg.includes('disabled') ? 409 : 422;
      return res.status(status).json({ error: msg });
    }
  });

  router.get('/scrapers/:id/logs', auth.requireAdmin, (req: Request, res: Response) => {
    const id = sanitizeParam(req.params.id, 80);
    const existing = repo.getSourceByIdOrSlug(id);
    if (!existing) {
      return res.status(404).json({ error: 'Scraper source not found.' });
    }
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 40));
    const logs = repo.getLogsForSource(existing.id, limit);
    const jobs = repo.getJobsForSource(existing.id, 20);
    return res.json({ logs, jobs });
  });

  router.post('/scrapers/matches/:matchId/confirm', auth.requireAdmin, (req: Request, res: Response) => {
    const matchId = sanitizeParam(req.params.matchId, 80);
    const decision = req.body?.status === 'rejected' ? 'rejected' : 'confirmed';
    const updated = repo.updateSongMatchStatus(matchId, decision);
    if (!updated) {
      return res.status(404).json({ error: 'Song match record not found.' });
    }
    return res.json({ ok: true, matchId, status: decision });
  });

  return router;
}
