import express, { type Request, type Response, type Router } from 'express';
import type { Playlist } from '../../types/music.ts';
import type {
  AudioLinkVerificationResult,
  ExtractedMetadataRecord,
} from '../../types/scraper.ts';
import { sanitizeHttpUrl } from '../../utils/tamilPlaylistEngine.ts';
import type { ScraperRepository } from '../db/scraperRepository.ts';
import { getAutoPlaylists } from '../tamilCatalog.ts';
import type { AdminAuthManager } from './adminAuth.ts';
import { verifyAudioDownloadLinksBatch } from './audioLinkVerifier.ts';
import type { ScraperEngine } from './engine.ts';
import { MAX_SCRAPER_PAGES, validateScraperConfig } from './security.ts';

function sanitizeParam(raw: unknown, maxLen = 120): string {
  if (typeof raw !== 'string') return '';
  return raw.replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, maxLen);
}

async function verifyAndEnrichExtractedRecords(
  records: ExtractedMetadataRecord[],
  deps: {
    repo: ScraperRepository;
    engine: ScraperEngine;
    respectRobotsTxt?: boolean;
    maxToVerify?: number;
  }
): Promise<{
  records: ExtractedMetadataRecord[];
  verificationSummary: {
    foundLinks: number;
    verifiedLinks: number;
    rejectedLinks: number;
    robotsBlocked: number;
  };
}> {
  const maxToVerify = Math.min(30, Math.max(1, deps.maxToVerify ?? 20));
  const uniqueUrls: string[] = [];
  const seen = new Set<string>();

  for (const rec of records) {
    const clean = sanitizeHttpUrl(rec.audioUrl);
    if (clean && !seen.has(clean)) {
      seen.add(clean);
      uniqueUrls.push(clean);
      if (uniqueUrls.length >= maxToVerify) break;
    }
  }

  if (uniqueUrls.length === 0) {
    return {
      records,
      verificationSummary: {
        foundLinks: 0,
        verifiedLinks: 0,
        rejectedLinks: 0,
        robotsBlocked: 0,
      },
    };
  }

  const securityOpts = deps.engine.getSecurityOptions();
  const verifiedMap = await verifyAudioDownloadLinksBatch(uniqueUrls, {
    fetcher: deps.engine.getOutboundFetcher(),
    respectRobotsTxt: deps.respectRobotsTxt !== false,
    skipDnsCheck: securityOpts.skipDnsCheck,
    allowHttp: securityOpts.allowHttp,
    concurrency: 5,
  });

  for (const rec of records) {
    const clean = sanitizeHttpUrl(rec.audioUrl);
    if (!clean) continue;
    const check = verifiedMap.get(clean);
    if (!check) continue;

    deps.repo.updateExtractedAudioVerification(rec.id, check);
    rec.audioVerified = check.verified;
    rec.audioVerifyStatus = check.status;
    rec.audioVerifyReason = check.reason;
    rec.audioContentType = check.contentType;
    rec.audioFileSize = check.contentLength;
    rec.audioFileSizeLabel = check.fileSizeLabel;
    rec.audioCheckedAt = check.checkedAt;
    if (check.detectedFormat) {
      rec.audioFormat = check.detectedFormat;
    }
  }

  let verifiedLinks = 0;
  let rejectedLinks = 0;
  let robotsBlocked = 0;
  for (const vr of verifiedMap.values()) {
    if (vr.verified) {
      verifiedLinks += 1;
    } else {
      rejectedLinks += 1;
      if (vr.status === 'robots_blocked') {
        robotsBlocked += 1;
      }
    }
  }

  return {
    records,
    verificationSummary: {
      foundLinks: verifiedMap.size,
      verifiedLinks,
      rejectedLinks,
      robotsBlocked,
    },
  };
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

  router.post('/scrapers/verify-links', auth.requireAdmin, rateLimiter, async (req: Request, res: Response) => {
    const rawUrls = Array.isArray(req.body?.urls)
      ? (req.body.urls as unknown[])
          .filter((u): u is string => typeof u === 'string' && u.trim().length > 0)
          .map((u) => u.trim())
          .slice(0, 30)
      : [];
    const rawExtractedIds = Array.isArray(req.body?.extractedIds)
      ? (req.body.extractedIds as unknown[])
          .filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
          .map((id) => id.trim())
          .slice(0, 30)
      : [];

    if (rawUrls.length === 0 && rawExtractedIds.length === 0) {
      return res.status(400).json({ error: 'Provide at least one URL or extractedIds array to verify.' });
    }

    const extractedRecords = rawExtractedIds.length > 0 ? repo.getExtractedByIds(rawExtractedIds) : [];
    const urlsToCheck = new Set<string>(rawUrls);
    for (const rec of extractedRecords) {
      if (rec.audioUrl) urlsToCheck.add(rec.audioUrl.trim());
    }

    const respectRobotsTxt = req.body?.respectRobotsTxt !== false;
    const forceRefresh = req.body?.forceRefresh === true;
    const securityOpts = engine.getSecurityOptions();

    const verifiedMap = await verifyAudioDownloadLinksBatch(Array.from(urlsToCheck).slice(0, 30), {
      fetcher: engine.getOutboundFetcher(),
      respectRobotsTxt,
      forceRefresh,
      skipDnsCheck: securityOpts.skipDnsCheck,
      allowHttp: securityOpts.allowHttp,
      concurrency: 5,
    });

    const updatedExtractedIds: string[] = [];
    for (const rec of extractedRecords) {
      if (!rec.audioUrl) continue;
      const check = verifiedMap.get(rec.audioUrl.trim());
      if (check) {
        if (repo.updateExtractedAudioVerification(rec.id, check)) {
          updatedExtractedIds.push(rec.id);
        }
      }
    }

    const results: Array<AudioLinkVerificationResult & { extractedId?: string }> = [];
    const matchedRecordByUrl = new Map<string, string>();
    for (const rec of extractedRecords) {
      if (rec.audioUrl) matchedRecordByUrl.set(rec.audioUrl.trim(), rec.id);
    }

    let verified = 0;
    let rejected = 0;
    let robotsBlocked = 0;
    for (const [u, vr] of verifiedMap.entries()) {
      if (vr.verified) {
        verified += 1;
      } else {
        rejected += 1;
        if (vr.status === 'robots_blocked') robotsBlocked += 1;
      }
      const extractedId = matchedRecordByUrl.get(u);
      results.push(extractedId ? { ...vr, extractedId } : vr);
    }

    return res.json({
      results,
      updatedExtractedIds,
      summary: {
        total: results.length,
        verified,
        rejected,
        robotsBlocked,
      },
    });
  });

  router.post('/scrapers/search-all', auth.requireAdmin, rateLimiter, async (req: Request, res: Response) => {
    const query = sanitizeParam(req.body?.query, 160);
    const scrapeAllPlaylists = req.body?.scrapeAllPlaylists === true;
    const playlistId = sanitizeParam(req.body?.playlistId, 100) || undefined;

    if (!query && !scrapeAllPlaylists) {
      return res.status(400).json({ error: 'Provide a search query or set scrapeAllPlaylists: true.' });
    }

    const enabledSources = repo
      .listSources()
      .filter((s) => s.enabled && s.id !== 'itunes_tamil_metadata');

    if (enabledSources.length === 0) {
      return res.status(409).json({ error: 'No enabled scraper connectors available. Enable at least one connector first.' });
    }

    const clientPlaylists = Array.isArray(req.body?.playlists)
      ? (req.body.playlists as Playlist[]).slice(0, 40)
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
        // Use client playlists alone if catalog pool is unavailable
      }
    }

    const startPage =
      typeof req.body?.startPage === 'number' && Number.isFinite(req.body.startPage)
        ? Math.max(0, Math.round(req.body.startPage))
        : undefined;
    const maxPages =
      typeof req.body?.maxPages === 'number' && Number.isFinite(req.body.maxPages)
        ? Math.min(MAX_SCRAPER_PAGES, Math.max(1, Math.round(req.body.maxPages)))
        : 1;

    const queryList: string[] = [];
    if (scrapeAllPlaylists) {
      const seenQ = new Set<string>();
      const targetPls = playlistId
        ? combinedPlaylists.filter((p) => p.id === playlistId)
        : combinedPlaylists;
      const maxLen = Math.max(0, ...targetPls.map((p) => p.songs.length));
      for (let idx = 0; idx < maxLen && queryList.length < 25; idx += 1) {
        for (const pl of targetPls) {
          const s = pl.songs[idx];
          if (!s?.title) continue;
          const clean = s.title.trim();
          const key = clean.toLowerCase();
          if (clean.length >= 2 && !seenQ.has(key)) {
            seenQ.add(key);
            queryList.push(clean);
          }
          if (queryList.length >= 25) break;
        }
      }
    } else if (query) {
      queryList.push(query);
    }

    if (queryList.length === 0) {
      queryList.push('Tamil 2026');
    }

    const allResultsMap = new Map<string, Awaited<ReturnType<ScraperEngine['searchSource']>>['results'][number]>();
    const allMatchesMap = new Map<string, Awaited<ReturnType<ScraperEngine['searchSource']>>['matches'][number]>();
    const sourceReports: Array<{
      id: string;
      name: string;
      ok: boolean;
      extractedCount: number;
      matchedCount: number;
      pagesFetched: number;
      error: string | null;
    }> = [];
    let totalPagesFetched = 0;

    await Promise.all(
      enabledSources.map(async (src) => {
        const isCatalogSource = src.config.search?.queryParameter === '';
        const queriesForSource = isCatalogSource ? [queryList[0]!] : queryList;
        let srcExtracted = 0;
        let srcMatched = 0;
        let srcPages = 0;
        let srcError: string | null = null;
        let hadOk = false;

        for (const q of queriesForSource) {
          try {
            const out = await engine.searchSource(src.id, q, combinedPlaylists, {
              startPage,
              maxPages: scrapeAllPlaylists && !isCatalogSource ? 1 : maxPages,
            });
            hadOk = true;
            srcExtracted += out.results.length;
            srcMatched += out.matches.length;
            srcPages += out.pagesFetched;
            totalPagesFetched += out.pagesFetched;

            for (const r of out.results) {
              const key = `${src.id}::${r.normalizedKey || r.id}`;
              if (!allResultsMap.has(key)) {
                allResultsMap.set(key, r);
              }
            }
            for (const m of out.matches) {
              const key = `${m.extractedId || ''}::${m.playlistId}::${m.songId}`;
              if (!allMatchesMap.has(key)) {
                allMatchesMap.set(key, m);
              }
            }
          } catch (err) {
            srcError = err instanceof Error ? err.message : 'Search failed.';
            if (/HTTP 40[134]|robots\.txt|rate limit|not permitted|Blocked/i.test(srcError)) {
              break;
            }
          }
        }

        sourceReports.push({
          id: src.id,
          name: src.name,
          ok: hadOk,
          extractedCount: srcExtracted,
          matchedCount: srcMatched,
          pagesFetched: srcPages,
          error: hadOk ? null : srcError,
        });
      })
    );

    const shouldVerifyLinks = req.body?.verifyLinks !== false;
    const mergedResults = Array.from(allResultsMap.values());
    const { records: finalResults, verificationSummary } = shouldVerifyLinks
      ? await verifyAndEnrichExtractedRecords(mergedResults, {
          repo,
          engine,
          respectRobotsTxt: true,
          maxToVerify: 25,
        })
      : {
          records: mergedResults,
          verificationSummary: {
            foundLinks: 0,
            verifiedLinks: 0,
            rejectedLinks: 0,
            robotsBlocked: 0,
          },
        };

    return res.json({
      multiSource: true,
      queriesSearched: queryList.length,
      sourcesSearched: enabledSources.length,
      sourceReports,
      verificationSummary,
      cached: false,
      results: finalResults,
      matches: Array.from(allMatchesMap.values()),
      pagesFetched: totalPagesFetched,
      startPage: startPage ?? 1,
      nextStartPage: null,
      hasMorePages: false,
    });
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
        ? Math.min(MAX_SCRAPER_PAGES, Math.max(1, Math.round(req.body.maxPages)))
        : undefined;

    try {
      const searchRes = await engine.searchSource(existing.id, query, combinedPlaylists, {
        startPage,
        maxPages,
      });
      const shouldVerifyLinks = req.body?.verifyLinks !== false;
      if (!shouldVerifyLinks) {
        return res.json(searchRes);
      }
      const { records: verifiedResults, verificationSummary } =
        await verifyAndEnrichExtractedRecords(searchRes.results, {
          repo,
          engine,
          respectRobotsTxt: existing.config.respectRobotsTxt !== false,
          maxToVerify: 20,
        });
      return res.json({
        ...searchRes,
        results: verifiedResults,
        verificationSummary,
      });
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
