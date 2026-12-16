import type { NormalizedMetadata } from '../../types/scraper';
import { normalizeTransliteratedText } from '../../utils/songMatcher';
import { cleanSpotifyTrackTitle, isPreviewStreamUrl } from '../../utils/tamilPlaylistEngine';
import type { ScraperRepository } from '../db/scraperRepository';
import { verifyAudioDownloadLink } from './audioLinkVerifier';
import type { ScraperEngine } from './engine';

export interface ResolvedAudioResult {
  found: boolean;
  verified?: boolean;
  streamUrl: string | null;
  audioFormat: string | null;
  fileSizeLabel?: string | null;
  sourceLabel: string | null;
  artwork: string | null;
  isPreview: boolean;
  searchedSources: string[];
}

interface CacheEntry {
  result: ResolvedAudioResult;
  expiresAt: number;
}

const AUDIO_CACHE = new Map<string, CacheEntry>();
const INFLIGHT_RESOLUTIONS = new Map<string, Promise<ResolvedAudioResult>>();
const POSITIVE_TTL_MS = 30 * 60 * 1000;
const NEGATIVE_TTL_MS = 60 * 1000;

export function clearAudioResolverCache(): void {
  AUDIO_CACHE.clear();
  INFLIGHT_RESOLUTIONS.clear();
}

function extractPrimaryArtist(artist?: string): string {
  if (!artist) return '';
  return (
    artist
      .split(/,|&|\bfeat\.?\b|\bft\.?\b|\|/i)[0]
      ?.trim() ?? ''
  );
}

export function scoreAudioCandidate(
  candidate: {
    title: string;
    artist: string | null;
    audioUrl: string | null;
    audioFormat: string | null;
    audioVerified?: boolean;
  },
  targetTitle: string,
  targetArtist: string
): number {
  if (!candidate.audioUrl) return -1;
  // Never pick 30-second trial preview streams
  if (isPreviewStreamUrl(candidate.audioUrl)) return -1;

  const normTargetTitle = normalizeTransliteratedText(cleanSpotifyTrackTitle(targetTitle));
  const normCandTitle = normalizeTransliteratedText(cleanSpotifyTrackTitle(candidate.title));
  const normRawCandTitle = normalizeTransliteratedText(candidate.title);
  const normTargetArtist = normalizeTransliteratedText(extractPrimaryArtist(targetArtist));
  const normCandArtist = normalizeTransliteratedText(candidate.artist || '');

  if (!normCandTitle) return -1;

  let score = 0;
  if (normCandTitle === normTargetTitle || normRawCandTitle === normTargetTitle) {
    score += 70;
  } else if (
    normTargetTitle.length >= 3 &&
    (normCandTitle.includes(normTargetTitle) || normTargetTitle.includes(normCandTitle))
  ) {
    score += 42;
  } else {
    const targetWords = normTargetTitle.split(' ').filter((w) => w.length >= 2);
    const candWords = new Set(normCandTitle.split(' ').filter((w) => w.length >= 2));
    if (targetWords.length > 0) {
      const overlap = targetWords.filter((w) => candWords.has(w)).length;
      score += Math.round((overlap / targetWords.length) * 35);
    }
  }

  if (normTargetArtist && normCandArtist) {
    if (
      normCandArtist.includes(normTargetArtist) ||
      normTargetArtist.includes(normCandArtist)
    ) {
      score += 30;
    } else {
      const artistWords = normTargetArtist.split(' ').filter((w) => w.length >= 3);
      if (artistWords.some((w) => normCandArtist.includes(w))) {
        score += 18;
      }
    }
  }

  // Prefer original recordings over covers/lofi/karaoke unless the requested track itself is one
  const isTargetVariant = /\b(lofi|lo-fi|cover|karaoke|instrumental|ringtone|remix|slowed)\b/i.test(
    targetTitle
  );
  const isCandVariant = /\b(lofi|lo-fi|cover|karaoke|instrumental|ringtone|remix|slowed)\b/i.test(
    candidate.title
  );
  if (!isTargetVariant && isCandVariant) {
    score -= 22;
  }

  if (candidate.audioVerified) {
    score += 12;
  }

  if (candidate.audioFormat === 'FLAC' || candidate.audioFormat === 'WAV') {
    score += 8;
  } else if (candidate.audioFormat === 'MP3') {
    score += 6;
  }

  return score;
}

/**
 * Multi-source full-track audio resolver.
 * Searches all enabled Scraper Studio connectors and previously scraped full-audio records,
 * then verifies download links before returning a playable stream URL.
 * Explicitly excludes 30-second trial/preview services (such as iTunes preview clips).
 */
export async function resolveTamilSongAudioStream(
  params: { title: string; artist?: string; album?: string },
  deps: { repo: ScraperRepository; engine: ScraperEngine }
): Promise<ResolvedAudioResult> {
  const cleanTitle = cleanSpotifyTrackTitle(params.title).trim() || params.title.trim();
  const primaryArtist = extractPrimaryArtist(params.artist);
  if (!cleanTitle) {
    return {
      found: false,
      verified: false,
      streamUrl: null,
      audioFormat: null,
      fileSizeLabel: null,
      sourceLabel: null,
      artwork: null,
      isPreview: false,
      searchedSources: [],
    };
  }

  const enabledSources = deps.repo
    .listSources()
    .filter((s) => s.enabled && s.id !== 'itunes_tamil_metadata');

  const sourceFingerprint = enabledSources.map((s) => s.id).sort().join(',');
  const cacheKey = `${sourceFingerprint}::${normalizeTransliteratedText(cleanTitle)}::${normalizeTransliteratedText(
    primaryArtist
  )}`;

  const cached = AUDIO_CACHE.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.result;
  }

  const existingInflight = INFLIGHT_RESOLUTIONS.get(cacheKey);
  if (existingInflight) {
    return existingInflight;
  }

  const runResolution = async (): Promise<ResolvedAudioResult> => {
    const queryWithArtist = [cleanTitle, primaryArtist].filter(Boolean).join(' ');
    const candidates: NormalizedMetadata[] = [];
    const searchedSources: string[] = [];

    // 1. Check previously scraped full-length audio records across all enabled connectors in SQLite
    const storedCandidates = deps.repo
      .findStoredAudioCandidates(cleanTitle, 30)
      .filter((c) => c.audioUrl && !isPreviewStreamUrl(c.audioUrl));
    candidates.push(...storedCandidates);

    // 2. Live multi-source search across all enabled Scraper Studio connectors that support audio/search
    const liveSources = enabledSources.filter(
      (s) => s.config.search?.queryParameter !== '' || Boolean(s.config.extraction?.audioUrl)
    );

    if (liveSources.length > 0) {
      const settled = await Promise.allSettled(
        liveSources.slice(0, 8).map(async (src) => {
          searchedSources.push(src.name);
          const res = await deps.engine.searchSource(src.id, queryWithArtist, [], { maxPages: 1 });
          return res.results.filter((item) => item.audioUrl && !isPreviewStreamUrl(item.audioUrl));
        })
      );

      for (const outcome of settled) {
        if (outcome.status === 'fulfilled') {
          candidates.push(...outcome.value);
        }
      }
    } else {
      for (const src of enabledSources) {
        searchedSources.push(src.name);
      }
    }

    // Rank candidates by title/artist score and verify top unique download links
    const ranked = candidates
      .map((cand) => ({
        cand,
        score: scoreAudioCandidate(cand, cleanTitle, primaryArtist),
      }))
      .filter((entry) => entry.score >= 25 && Boolean(entry.cand.audioUrl))
      .sort((a, b) => b.score - a.score);

    const seenUrls = new Set<string>();
    const verifierFetcher = deps.engine.getOutboundFetcher();
    const securityOpts = deps.engine.getSecurityOptions();

    let resolved: ResolvedAudioResult | null = null;
    let verifiedAttempts = 0;

    for (const entry of ranked) {
      const url = entry.cand.audioUrl;
      if (!url || seenUrls.has(url)) continue;
      seenUrls.add(url);
      verifiedAttempts += 1;
      if (verifiedAttempts > 5) break;

      const check = await verifyAudioDownloadLink(url, {
        fetcher: verifierFetcher,
        respectRobotsTxt: true,
        skipDnsCheck: securityOpts.skipDnsCheck,
        allowHttp: securityOpts.allowHttp,
      });

      if (check.verified) {
        const format = check.detectedFormat ?? entry.cand.audioFormat ?? 'MP3';
        resolved = {
          found: true,
          verified: true,
          streamUrl: check.finalUrl || url,
          audioFormat: format,
          fileSizeLabel: check.fileSizeLabel,
          sourceLabel: `${entry.cand.source} · Verified ${format}`,
          artwork: entry.cand.artwork,
          isPreview: false,
          searchedSources,
        };
        break;
      }
    }

    const result: ResolvedAudioResult = resolved ?? {
      found: false,
      verified: false,
      streamUrl: null,
      audioFormat: null,
      fileSizeLabel: null,
      sourceLabel: null,
      artwork: null,
      isPreview: false,
      searchedSources,
    };

    AUDIO_CACHE.set(cacheKey, {
      result,
      expiresAt: Date.now() + (result.found ? POSITIVE_TTL_MS : NEGATIVE_TTL_MS),
    });

    return result;
  };

  const promise = runResolution().finally(() => {
    INFLIGHT_RESOLUTIONS.delete(cacheKey);
  });
  INFLIGHT_RESOLUTIONS.set(cacheKey, promise);
  return promise;
}
