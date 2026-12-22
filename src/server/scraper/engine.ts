import type { Playlist } from '../../types/music.ts';
import type {
  ExtractedMetadataRecord,
  NormalizedMetadata,
  ScraperConfig,
  ScraperTestResult,
  SongMatchCandidate,
} from '../../types/scraper.ts';
import {
  buildMetadataDedupeKey,
  deduplicateNormalizedMetadata,
  matchMetadataToPlaylists,
} from '../../utils/songMatcher.ts';
import type { ScraperRepository } from '../db/scraperRepository.ts';
import {
  extractAndNormalizeMetadata,
  extractDetailPageLinks,
  extractNextPageUrl,
  extractPageLevelMetadata,
  inspectHtmlExtractionDiagnostics,
  type PageMetadataDefaults,
} from './extractor.ts';
import { assertSafeOutboundUrl, isPathAllowedByRobotsTxt, MAX_SCRAPER_PAGES } from './security.ts';

export interface SearchExecutionOptions {
  startPage?: number;
  maxPages?: number;
}

export type OutboundFetcher = (
  url: string,
  init: RequestInit
) => Promise<{
  status: number;
  ok: boolean;
  headers: { get(name: string): string | null };
  text(): Promise<string>;
  arrayBuffer?: () => Promise<ArrayBuffer>;
}>;

interface CacheEntry {
  items: NormalizedMetadata[];
  pagesFetched: number;
  startPage: number;
  nextStartPage: number | null;
  hasMorePages: boolean;
  expiresAt: number;
}

interface RobotsCacheEntry {
  content: string;
  expiresAt: number;
}

const DEFAULT_USER_AGENT = 'IsaiStream-MetadataEngine/1.0 (+https://isaistream.local)';

class UpstreamHttpError extends Error {
  public readonly status: number;
  public readonly nonRetryable: boolean;

  constructor(
    status: number,
    message: string,
    nonRetryable = false
  ) {
    super(message);
    this.name = 'UpstreamHttpError';
    this.status = status;
    this.nonRetryable = nonRetryable;
  }
}

export class ScraperEngine {
  private readonly responseCache = new Map<string, CacheEntry>();
  private readonly inflightRequests = new Map<string, Promise<NormalizedMetadata[]>>();
  private readonly robotsCache = new Map<string, RobotsCacheEntry>();
  private readonly rateWindowMap = new Map<string, number[]>();
  private readonly sourceQueues = new Map<string, Promise<unknown>>();
  private readonly repo: ScraperRepository;
  private readonly fetcher: OutboundFetcher;
  private readonly options: { skipDnsCheck?: boolean; allowHttp?: boolean };

  constructor(
    repo: ScraperRepository,
    fetcher: OutboundFetcher = (url, init) => fetch(url, init),
    options: { skipDnsCheck?: boolean; allowHttp?: boolean } = {}
  ) {
    this.repo = repo;
    this.fetcher = fetcher;
    this.options = options;
  }

  getOutboundFetcher(): OutboundFetcher {
    return this.fetcher;
  }

  getSecurityOptions(): { skipDnsCheck?: boolean; allowHttp?: boolean } {
    return { ...this.options };
  }

  private enqueueForSource<T>(sourceId: string, task: () => Promise<T>): Promise<T> {
    const prev = this.sourceQueues.get(sourceId) ?? Promise.resolve();
    const run = prev.catch(() => undefined).then(task);
    this.sourceQueues.set(
      sourceId,
      run.catch(() => undefined)
    );
    return run;
  }

  private enforceSourceThrottle(config: ScraperConfig): void {
    const now = Date.now();
    const windowMs = 60_000;
    const maxReq = config.rateLimit.requestsPerMinute;
    const timestamps = (this.rateWindowMap.get(config.id) ?? []).filter((t) => now - t < windowMs);

    if (timestamps.length >= maxReq) {
      throw new Error(`Source rate limit exceeded (${maxReq} req/min) for "${config.name}".`);
    }
    timestamps.push(now);
    this.rateWindowMap.set(config.id, timestamps);
  }

  private buildSearchUrl(
    config: ScraperConfig,
    query: string,
    pageOffset?: number,
    overridePagination?: ScraperConfig['search']['pagination']
  ): {
    url: string;
    body?: string;
  } {
    const targetUrl = new URL(config.search.path, config.baseUrl);
    if (config.search.extraParams) {
      for (const [k, v] of Object.entries(config.search.extraParams)) {
        targetUrl.searchParams.set(k, v);
      }
    }

    const pagination = overridePagination ?? config.search.pagination;
    const applyPagParams =
      pagination &&
      pagination.type !== 'none' &&
      pagination.type !== 'next-link' &&
      pagination.param &&
      pageOffset !== undefined;

    if (config.search.method === 'POST') {
      const payload: Record<string, unknown> = {
        ...(config.search.bodyTemplate ?? {}),
        [config.search.queryParameter || 'q']: query,
      };
      if (applyPagParams && pagination?.param) {
        payload[pagination.param] = pageOffset;
        if (pagination.pageSizeParam && pagination.pageSize) {
          payload[pagination.pageSizeParam] = pagination.pageSize;
        }
      }
      return { url: targetUrl.toString(), body: JSON.stringify(payload) };
    }

    if (applyPagParams && pagination?.param) {
      targetUrl.searchParams.set(pagination.param, String(pageOffset));
      if (pagination.pageSizeParam && pagination.pageSize) {
        targetUrl.searchParams.set(pagination.pageSizeParam, String(pagination.pageSize));
      }
    }

    if (config.search.queryParameter === undefined) {
      targetUrl.searchParams.set('q', query);
    } else if (config.search.queryParameter.trim().length > 0) {
      targetUrl.searchParams.set(config.search.queryParameter.trim(), query);
    }
    return { url: targetUrl.toString() };
  }

  private async safeFetchWithRedirects(
    urlString: string,
    config: ScraperConfig,
    init: RequestInit,
    maxRedirects = 3
  ) {
    let currentUrl = urlString;
    for (let hop = 0; hop <= maxRedirects; hop += 1) {
      await assertSafeOutboundUrl(currentUrl, this.options);
      const response = await this.fetcher(currentUrl, {
        ...init,
        redirect: 'manual',
        signal: AbortSignal.timeout(config.timeoutMs),
      });

      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location');
        if (!location) {
          throw new Error(`Redirect (${response.status}) missing Location header.`);
        }
        const resolved = new URL(location, currentUrl).toString();
        await assertSafeOutboundUrl(resolved, this.options);
        currentUrl = resolved;
        continue;
      }

      return response;
    }

    throw new Error('Exceeded maximum safe redirects.');
  }

  private async checkRobotsCompliance(
    config: ScraperConfig,
    targetPathOrWithSearch: string
  ): Promise<boolean> {
    if (!config.respectRobotsTxt) return true;
    const origin = new URL(config.baseUrl).origin;
    const cached = this.robotsCache.get(origin);
    let robotsText: string | null = cached && cached.expiresAt > Date.now() ? cached.content : null;

    if (robotsText === null) {
      try {
        const robotsUrl = `${origin}/robots.txt`;
        const res = await this.safeFetchWithRedirects(
          robotsUrl,
          config,
          {
            method: 'GET',
            headers: { 'User-Agent': DEFAULT_USER_AGENT },
          },
          2
        );
        robotsText = res.ok ? await res.text() : '';
      } catch {
        robotsText = '';
      }
      this.robotsCache.set(origin, {
        content: robotsText,
        expiresAt: Date.now() + 60 * 60 * 1000,
      });
    }

    if (!robotsText) return true;
    return isPathAllowedByRobotsTxt(robotsText, targetPathOrWithSearch);
  }

  private async extractWithOptionalDetailCrawl(
    bodyText: string,
    config: ScraperConfig,
    sourceUrl: string,
    query: string,
    maxDetailPagesOverride?: number
  ): Promise<NormalizedMetadata[]> {
    const direct = extractAndNormalizeMetadata(bodyText, config);
    if (direct.length > 0 || config.mode !== 'html' || !config.extraction.detailCrawl) {
      return direct;
    }

    const dc = config.extraction.detailCrawl;
    const maxDetailPages = Math.min(
      6,
      Math.max(1, maxDetailPagesOverride ?? dc.maxPages ?? 4)
    );
    const linkCandidates = extractDetailPageLinks(bodyText, config, sourceUrl, query).slice(
      0,
      maxDetailPages
    );

    const collected: NormalizedMetadata[] = [];
    for (const candidate of linkCandidates) {
      try {
        const parsedDetail = new URL(candidate.url);
        const allowed = await this.checkRobotsCompliance(
          config,
          `${parsedDetail.pathname}${parsedDetail.search}`
        );
        if (!allowed) continue;

        const { bodyText: detailHtml } = await this.executeWithRetry(config, candidate.url);
        const pageMeta = extractPageLevelMetadata(detailHtml, config);
        const mergedDefaults: PageMetadataDefaults = {
          album: pageMeta.album ?? candidate.defaults.album ?? null,
          movie: pageMeta.movie ?? candidate.defaults.movie ?? null,
          musicDirector: pageMeta.musicDirector ?? candidate.defaults.musicDirector ?? null,
          releaseYear: pageMeta.releaseYear ?? candidate.defaults.releaseYear ?? null,
          artwork: pageMeta.artwork ?? candidate.defaults.artwork ?? null,
        };
        const tracks = extractAndNormalizeMetadata(detailHtml, config, mergedDefaults);
        collected.push(...tracks);
      } catch {
        // Continue crawling remaining detail pages if a single album page fails
      }
    }

    // If catalog connector has no server-side queryParameter, prioritize query-matching items
    const cleanQuery = query.trim().toLowerCase();
    if (
      config.search.queryParameter === '' &&
      cleanQuery &&
      !/^tamil(\s+20\d{2})?$/i.test(cleanQuery) &&
      collected.length > 0
    ) {
      const tokens = cleanQuery.split(/\s+/).filter((t) => t.length >= 2);
      const scored = collected.map((item, idx) => {
        const hay = `${item.title} ${item.artist ?? ''} ${item.album ?? ''} ${item.movie ?? ''} ${item.musicDirector ?? ''}`.toLowerCase();
        let score = 0;
        if (hay.includes(cleanQuery)) score += 100;
        for (const t of tokens) {
          if (hay.includes(t)) score += 20;
        }
        return { item, score, idx };
      });
      scored.sort((a, b) => b.score - a.score || a.idx - b.idx);
      return scored.map((s) => s.item);
    }

    return collected;
  }

  private async executeWithRetry(
    config: ScraperConfig,
    urlString: string,
    body?: string
  ): Promise<{ status: number; bodyText: string }> {
    const maxRetries = config.retry.maxRetries;
    let lastError: Error | null = null;

    for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
      try {
        const headers: Record<string, string> = {
          'User-Agent': DEFAULT_USER_AGENT,
          ...(config.headers ?? {}),
        };
        if (body && !headers['Content-Type']) {
          headers['Content-Type'] = 'application/json';
        }

        const res = await this.safeFetchWithRedirects(urlString, config, {
          method: config.search.method,
          headers,
          body,
        });

        // Do not retry non-transient auth/forbidden/not-found errors
        if (res.status === 401 || res.status === 403 || res.status === 404) {
          const cfMitigated = res.headers.get('cf-mitigated');
          if (res.status === 403 && cfMitigated) {
            throw new UpstreamHttpError(
              res.status,
              'HTTP 403: Target site enforces anti-bot / Cloudflare challenge and blocks automated requests. Bypassing access controls is not permitted; use an authorized API or local audio files.',
              true
            );
          }
          if (res.status === 403) {
            throw new UpstreamHttpError(
              res.status,
              'HTTP 403: Target server refused automated access (anti-bot protection or authorization required). Use an authorized API or local audio files.',
              true
            );
          }
          throw new UpstreamHttpError(
            res.status,
            `HTTP ${res.status}: Access restricted or endpoint unavailable.`,
            true
          );
        }

        if (res.status === 429 || res.status >= 500) {
          throw new UpstreamHttpError(
            res.status,
            `HTTP ${res.status}: Upstream server error or rate limit.`,
            false
          );
        }

        if (!res.ok) {
          throw new UpstreamHttpError(
            res.status,
            `HTTP ${res.status}: Unexpected response.`,
            res.status >= 400 && res.status < 500
          );
        }

        const bodyText = await res.text();
        return { status: res.status, bodyText };
      } catch (err) {
        lastError = err instanceof Error ? err : new Error(String(err));
        const isNonRetryable =
          (err instanceof UpstreamHttpError && err.nonRetryable) ||
          /HTTP 40[134]|not permitted|Blocked|robots\.txt/i.test(lastError.message);
        if (isNonRetryable || attempt >= maxRetries) {
          throw lastError;
        }
        const delayMs = config.retry.baseDelayMs * 2 ** attempt;
        await new Promise((resolve) => setTimeout(resolve, delayMs));
      }
    }

    throw lastError ?? new Error('Scraper request failed.');
  }

  async testSource(sourceId: string, sampleQuery = 'Munbe Vaa'): Promise<ScraperTestResult> {
    const source = this.repo.getSourceByIdOrSlug(sourceId);
    if (!source) {
      throw new Error('Scraper source not found.');
    }

    const config = source.config;
    const job = this.repo.createJob({
      sourceId: source.id,
      jobType: 'test',
      query: sampleQuery,
    });
    const started = Date.now();

    try {
      const { url, body } = this.buildSearchUrl(config, sampleQuery);
      const parsedTarget = new URL(url);
      await assertSafeOutboundUrl(url, this.options);

      const robotsAllowed = await this.checkRobotsCompliance(
        config,
        `${parsedTarget.pathname}${parsedTarget.search}`
      );
      if (!robotsAllowed) {
        const msg = `Blocked by robots.txt policy for path "${parsedTarget.pathname}${parsedTarget.search}".`;
        const durationMs = Date.now() - started;
        this.repo.completeJob(job.id, { status: 'failed', resultCount: 0, durationMs, errorMessage: msg });
        this.repo.updateSourceHealth(source.id, {
          testedAt: new Date().toISOString(),
          status: 'error',
          lastError: msg,
        });
        this.repo.addLog({
          sourceId: source.id,
          jobId: job.id,
          level: 'warn',
          event: 'robots_blocked',
          message: msg,
        });
        return {
          ok: false,
          reachable: true,
          robotsAllowed: false,
          httpStatus: null,
          latencyMs: durationMs,
          extractedCount: 0,
          sampleResults: [],
          error: msg,
        };
      }

      const { status, bodyText } = await this.executeWithRetry(config, url, body);
      const rawExtracted = await this.extractWithOptionalDetailCrawl(
        bodyText,
        config,
        url,
        sampleQuery,
        2
      );
      const normalized = deduplicateNormalizedMetadata(rawExtracted);
      const htmlDiagnostic =
        normalized.length === 0 ? inspectHtmlExtractionDiagnostics(bodyText, config) : null;
      const durationMs = Date.now() - started;

      this.repo.completeJob(job.id, {
        status: 'completed',
        resultCount: normalized.length,
        durationMs,
      });
      this.repo.updateSourceHealth(source.id, {
        testedAt: new Date().toISOString(),
        status: config.enabled ? 'active' : 'disabled',
        lastError: htmlDiagnostic,
      });
      this.repo.addLog({
        sourceId: source.id,
        jobId: job.id,
        level: htmlDiagnostic ? 'warn' : 'info',
        event: htmlDiagnostic ? 'test_zero_extracted' : 'test_success',
        message: htmlDiagnostic
          ? `Test HTTP ${status} extracted 0 records: ${htmlDiagnostic}`
          : `Test passed: HTTP ${status}, extracted ${normalized.length} normalized records in ${durationMs}ms.`,
      });

      return {
        ok: true,
        reachable: true,
        robotsAllowed: true,
        httpStatus: status,
        latencyMs: durationMs,
        extractedCount: normalized.length,
        sampleResults: normalized.slice(0, 5),
        ...(htmlDiagnostic ? { diagnostic: htmlDiagnostic } : {}),
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Test request failed.';
      const durationMs = Date.now() - started;
      this.repo.completeJob(job.id, {
        status: 'failed',
        resultCount: 0,
        durationMs,
        errorMessage: msg,
      });
      this.repo.updateSourceHealth(source.id, {
        testedAt: new Date().toISOString(),
        status: 'error',
        lastError: msg,
      });
      this.repo.addLog({
        sourceId: source.id,
        jobId: job.id,
        level: 'error',
        event: 'test_failed',
        message: msg,
      });
      const httpStatus = err instanceof UpstreamHttpError ? err.status : null;
      return {
        ok: false,
        reachable: httpStatus !== null,
        robotsAllowed: true,
        httpStatus,
        latencyMs: durationMs,
        extractedCount: 0,
        sampleResults: [],
        error: msg,
      };
    }
  }

  async searchSource(
    sourceId: string,
    query: string,
    playlists: Playlist[] = [],
    searchOptions: SearchExecutionOptions = {}
  ): Promise<{
    jobId: string;
    cached: boolean;
    results: ExtractedMetadataRecord[];
    matches: SongMatchCandidate[];
    pagesFetched: number;
    startPage: number;
    nextStartPage: number | null;
    hasMorePages: boolean;
    diagnostic?: string;
  }> {
    const cleanQuery = query.trim();
    if (!cleanQuery) {
      throw new Error('Search query cannot be empty.');
    }

    const source = this.repo.getSourceByIdOrSlug(sourceId);
    if (!source) {
      throw new Error('Scraper source not found.');
    }
    if (!source.enabled) {
      throw new Error(`Scraper source "${source.name}" is currently disabled.`);
    }

    const config = source.config;
    const rawPag = config.search.pagination;
    const requestedMaxPages =
      typeof searchOptions.maxPages === 'number' && Number.isFinite(searchOptions.maxPages)
        ? Math.min(MAX_SCRAPER_PAGES, Math.max(1, Math.round(searchOptions.maxPages)))
        : undefined;
    const effectiveMaxPages = Math.min(
      MAX_SCRAPER_PAGES,
      Math.max(1, requestedMaxPages ?? rawPag?.maxPages ?? 1)
    );

    const effectivePag: ScraperConfig['search']['pagination'] =
      rawPag && rawPag.type !== 'none'
        ? rawPag
        : effectiveMaxPages > 1 || searchOptions.startPage !== undefined
          ? {
              type: 'page',
              param: 'page',
              startPage: 1,
              maxPages: effectiveMaxPages,
            }
          : { type: 'none' };

    const effectiveStart =
      typeof searchOptions.startPage === 'number' && Number.isFinite(searchOptions.startPage)
        ? Math.max(0, Math.round(searchOptions.startPage))
        : effectivePag.startPage ?? (effectivePag.type === 'offset' ? 0 : 1);

    const cacheKey = `${source.id}::${cleanQuery.toLowerCase()}::p${effectiveStart}x${effectiveMaxPages}`;
    const cached = this.responseCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      const job = this.repo.createJob({ sourceId: source.id, jobType: 'search', query: cleanQuery });
      this.repo.completeJob(job.id, {
        status: 'completed',
        resultCount: cached.items.length,
        durationMs: 1,
      });
      const saved = this.repo.saveExtractedMetadata({
        sourceId: source.id,
        jobId: job.id,
        query: cleanQuery,
        items: cached.items.map((n) => ({
          normalized: n,
          normalizedKey: buildMetadataDedupeKey(n),
        })),
      });
      const matches = this.computeAndStoreMatches(saved, playlists);
      this.repo.addLog({
        sourceId: source.id,
        jobId: job.id,
        level: 'info',
        event: 'cache_hit',
        message: `Served ${saved.length} cached records (${cached.pagesFetched} page(s)) for "${cleanQuery}".`,
      });
      return {
        jobId: job.id,
        cached: true,
        results: saved,
        matches,
        pagesFetched: cached.pagesFetched,
        startPage: cached.startPage,
        nextStartPage: cached.nextStartPage,
        hasMorePages: cached.hasMorePages,
      };
    }

    // Duplicate in-flight request deduplication
    const existingInflight = this.inflightRequests.get(cacheKey);
    if (existingInflight) {
      const items = await existingInflight;
      const job = this.repo.createJob({ sourceId: source.id, jobType: 'search', query: cleanQuery });
      this.repo.completeJob(job.id, { status: 'completed', resultCount: items.length, durationMs: 1 });
      const saved = this.repo.saveExtractedMetadata({
        sourceId: source.id,
        jobId: job.id,
        query: cleanQuery,
        items: items.map((n) => ({ normalized: n, normalizedKey: buildMetadataDedupeKey(n) })),
      });
      const matches = this.computeAndStoreMatches(saved, playlists);
      return {
        jobId: job.id,
        cached: false,
        results: saved,
        matches,
        pagesFetched: effectiveMaxPages,
        startPage: effectiveStart,
        nextStartPage: null,
        hasMorePages: false,
      };
    }

    const job = this.repo.createJob({ sourceId: source.id, jobType: 'search', query: cleanQuery });
    const started = Date.now();
    let pagesFetched = 0;
    let hasMorePages = false;
    let nextStartPage: number | null = null;
    let lastBodyText = '';

    const fetchPromise = this.enqueueForSource(source.id, async () => {
      const allExtracted: NormalizedMetadata[] = [];
      const seenItemKeys = new Set<string>();
      const visitedUrls = new Set<string>();
      let nextFollowUrl: string | null = null;
      const pageSize = effectivePag.pageSize ?? 15;
      const maxBatchDurationMs = effectiveMaxPages > 10 ? 45_000 : 120_000;

      for (let pageIdx = 0; pageIdx < effectiveMaxPages; pageIdx += 1) {
        if (pageIdx > 0 && Date.now() - started >= maxBatchDurationMs) {
          hasMorePages = true;
          nextStartPage =
            effectivePag.type === 'offset'
              ? effectiveStart + pageIdx * pageSize
              : effectivePag.type === 'page'
                ? effectiveStart + pageIdx
                : null;
          break;
        }

        try {
          this.enforceSourceThrottle(config);
        } catch (throttleErr) {
          if (pageIdx === 0) throw throttleErr;
          hasMorePages = true;
          nextStartPage =
            effectivePag.type === 'offset'
              ? effectiveStart + pageIdx * pageSize
              : effectiveStart + pageIdx;
          break;
        }

        let targetUrl: string;
        let targetBody: string | undefined;

        if (effectivePag.type === 'next-link' && pageIdx > 0) {
          if (!nextFollowUrl || visitedUrls.has(nextFollowUrl)) {
            hasMorePages = false;
            break;
          }
          targetUrl = nextFollowUrl;
        } else {
          const pageOffset =
            effectivePag.type === 'offset'
              ? effectiveStart + pageIdx * pageSize
              : effectivePag.type === 'page'
                ? effectiveStart + pageIdx
                : undefined;

          const built = this.buildSearchUrl(config, cleanQuery, pageOffset, effectivePag);
          targetUrl = built.url;
          targetBody = built.body;
        }

        if (visitedUrls.has(targetUrl)) {
          hasMorePages = false;
          break;
        }
        visitedUrls.add(targetUrl);

        const parsedTarget = new URL(targetUrl);
        const robotsAllowed = await this.checkRobotsCompliance(
          config,
          `${parsedTarget.pathname}${parsedTarget.search}`
        );
        if (!robotsAllowed) {
          if (pageIdx === 0) {
            throw new Error(
              `Blocked by robots.txt for "${parsedTarget.pathname}${parsedTarget.search}".`
            );
          }
          hasMorePages = false;
          break;
        }

        const { bodyText } = await this.executeWithRetry(config, targetUrl, targetBody);
        lastBodyText = bodyText;
        const extracted = await this.extractWithOptionalDetailCrawl(
          bodyText,
          config,
          targetUrl,
          cleanQuery
        );
        pagesFetched += 1;

        let newUniqueCount = 0;
        for (const item of extracted) {
          const dedupeKey = buildMetadataDedupeKey(item);
          if (!seenItemKeys.has(dedupeKey)) {
            seenItemKeys.add(dedupeKey);
            newUniqueCount += 1;
          }
        }
        allExtracted.push(...extracted);

        // Stop early when a page returns no results or only repeats items already seen
        if (extracted.length === 0 || (pageIdx > 0 && newUniqueCount === 0)) {
          hasMorePages = false;
          break;
        }

        if (effectivePag.type === 'next-link') {
          nextFollowUrl = extractNextPageUrl(bodyText, config, targetUrl);
          if (!nextFollowUrl || visitedUrls.has(nextFollowUrl)) {
            hasMorePages = false;
            break;
          }
          if (pageIdx === effectiveMaxPages - 1) {
            hasMorePages = true;
            nextStartPage = null;
          }
        } else if (pageIdx === effectiveMaxPages - 1) {
          hasMorePages = effectivePag.type !== 'none';
          nextStartPage =
            effectivePag.type === 'offset'
              ? effectiveStart + pagesFetched * pageSize
              : effectivePag.type === 'page'
                ? effectiveStart + pagesFetched
                : null;
        }
      }

      return deduplicateNormalizedMetadata(allExtracted);
    });

    this.inflightRequests.set(cacheKey, fetchPromise);

    try {
      const items = await fetchPromise;
      const durationMs = Date.now() - started;

      if (config.cacheTtlMs > 0) {
        this.responseCache.set(cacheKey, {
          items,
          pagesFetched,
          startPage: effectiveStart,
          nextStartPage,
          hasMorePages,
          expiresAt: Date.now() + config.cacheTtlMs,
        });
      }

      const htmlDiagnostic =
        items.length === 0 && lastBodyText
          ? inspectHtmlExtractionDiagnostics(lastBodyText, config)
          : null;

      this.repo.completeJob(job.id, {
        status: 'completed',
        resultCount: items.length,
        durationMs,
      });
      this.repo.updateSourceHealth(source.id, {
        testedAt: new Date().toISOString(),
        status: 'active',
        lastError: htmlDiagnostic,
      });
      const saved = this.repo.saveExtractedMetadata({
        sourceId: source.id,
        jobId: job.id,
        query: cleanQuery,
        items: items.map((n) => ({ normalized: n, normalizedKey: buildMetadataDedupeKey(n) })),
      });
      const matches = this.computeAndStoreMatches(saved, playlists);
      this.repo.addLog({
        sourceId: source.id,
        jobId: job.id,
        level: htmlDiagnostic ? 'warn' : 'info',
        event: htmlDiagnostic ? 'search_zero_extracted' : 'search_completed',
        message: htmlDiagnostic
          ? `Search "${cleanQuery}" extracted 0 records: ${htmlDiagnostic}`
          : `Search "${cleanQuery}" fetched ${pagesFetched} page(s), extracted ${saved.length} unique records, and found ${matches.length} playlist match candidates in ${durationMs}ms.`,
      });

      return {
        jobId: job.id,
        cached: false,
        results: saved,
        matches,
        pagesFetched,
        startPage: effectiveStart,
        nextStartPage,
        hasMorePages,
        ...(htmlDiagnostic ? { diagnostic: htmlDiagnostic } : {}),
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Search failed.';
      const durationMs = Date.now() - started;
      this.repo.completeJob(job.id, {
        status: 'failed',
        resultCount: 0,
        durationMs,
        errorMessage: msg,
      });
      this.repo.updateSourceHealth(source.id, {
        status: 'error',
        lastError: msg,
      });
      this.repo.addLog({
        sourceId: source.id,
        jobId: job.id,
        level: 'error',
        event: 'search_failed',
        message: `Search "${cleanQuery}" failed: ${msg}`,
      });
      throw err;
    } finally {
      this.inflightRequests.delete(cacheKey);
    }
  }

  private computeAndStoreMatches(
    savedRecords: ExtractedMetadataRecord[],
    playlists: Playlist[]
  ): SongMatchCandidate[] {
    if (playlists.length === 0 || savedRecords.length === 0) return [];
    const toStore: Array<SongMatchCandidate & { extractedId: string }> = [];
    for (const rec of savedRecords) {
      const candidates = matchMetadataToPlaylists(rec, playlists, {
        extractedId: rec.id,
        maxCandidates: 3,
      });
      for (const c of candidates) {
        toStore.push({ ...c, extractedId: rec.id });
      }
    }
    if (toStore.length === 0) return [];
    return this.repo.saveSongMatches(toStore);
  }
}
