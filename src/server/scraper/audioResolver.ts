import type { NormalizedMetadata } from '../../types/scraper.ts';
import { normalizeTransliteratedText } from '../../utils/songMatcher.ts';
import { cleanSpotifyTrackTitle, isPreviewStreamUrl } from '../../utils/tamilPlaylistEngine.ts';
import type { ScraperRepository } from '../db/scraperRepository.ts';
import { verifyAudioDownloadLink } from './audioLinkVerifier.ts';
import type { ScraperEngine } from './engine.ts';
import {
  clearGaanaResolverCache,
  searchGaanaFullTrack,
  type GaanaFetcher,
} from './gaanaResolver.ts';
import {
  clearJioSaavnResolverCache,
  searchJioSaavnFullTrack,
  type JioSaavnFetcher,
} from './jiosaavnResolver.ts';
import type { SavedStreamStore } from './savedStreamStore.ts';

export interface ResolvedAudioResult {
  found: boolean;
  verified?: boolean;
  playbackType?: 'direct-audio' | 'gaana-hls' | 'jiosaavn-aac' | null;
  streamUrl: string | null;
  isHls?: boolean;
  durationSec?: number | null;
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
const NEGATIVE_TTL_MS = 10 * 1000;

export function clearAudioResolverCache(): void {
  AUDIO_CACHE.clear();
  INFLIGHT_RESOLUTIONS.clear();
  clearGaanaResolverCache();
  clearJioSaavnResolverCache();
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

export interface AudioResolverDeps {
  repo: ScraperRepository;
  engine: ScraperEngine;
  savedStore?: SavedStreamStore;
  enableGaanaFallback?: boolean;
  gaanaFetcher?: GaanaFetcher;
  skipGaanaHlsVerify?: boolean;
  enableJioSaavnFallback?: boolean;
  jiosaavnFetcher?: JioSaavnFetcher;
  skipJioSaavnCdnVerify?: boolean;
}

/**
 * Multi-source full-track audio resolver.
 * Priority 0: Previously saved link in JSON Link Vault (zero external requests)
 * Priority 1: Verified direct MP3/FLAC links from Scraper Studio connectors & local DB
 * Priority 2 (Primary): JioSaavnPy 320 kbps AAC stream (lowers request rate to Gaana)
 * Priority 3 (Secondary): GaanaPy 320 kbps AAC HLS stream fallback when JioSaavnPy misses a track
 * Explicitly excludes 30-second trial/preview services (such as iTunes preview clips).
 */
export async function resolveTamilSongAudioStream(
  params: { title: string; artist?: string; album?: string; forceRefresh?: boolean },
  deps: AudioResolverDeps
): Promise<ResolvedAudioResult> {
  const cleanTitle = cleanSpotifyTrackTitle(params.title).trim() || params.title.trim();
  const primaryArtist = extractPrimaryArtist(params.artist);
  if (!cleanTitle) {
    return {
      found: false,
      verified: false,
      playbackType: null,
      streamUrl: null,
      isHls: false,
      durationSec: null,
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

  if (params.forceRefresh) {
    deps.savedStore?.deleteSavedStream(cleanTitle, params.artist || primaryArtist);
    AUDIO_CACHE.delete(cacheKey);
  }

  // Priority 0: Instant lookup from Saved JSON Link Vault (no external search needed)
  if (!params.forceRefresh && deps.savedStore) {
    const saved = deps.savedStore.getSavedStream(cleanTitle, params.artist || primaryArtist);
    if (saved) {
      return {
        found: true,
        verified: true,
        playbackType: saved.playbackType,
        streamUrl: saved.streamUrl,
        isHls: saved.isHls,
        durationSec: saved.durationSec,
        audioFormat: saved.audioFormat,
        fileSizeLabel: null,
        sourceLabel: saved.sourceLabel,
        artwork: saved.artwork,
        isPreview: false,
        searchedSources: ['Saved Link Vault'],
      };
    }
  }

  const useCache = !deps.gaanaFetcher && !deps.jiosaavnFetcher && !params.forceRefresh;
  if (useCache) {
    const cached = AUDIO_CACHE.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.result;
    }

    const existingInflight = INFLIGHT_RESOLUTIONS.get(cacheKey);
    if (existingInflight) {
      return existingInflight;
    }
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

    // 2. Live multi-source search across enabled Scraper Studio connectors that support direct audio extraction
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

    // Rank direct MP3/FLAC candidates by title/artist score and verify top unique download links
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
          playbackType: 'direct-audio',
          streamUrl: check.finalUrl || url,
          isHls: false,
          durationSec: null,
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

    // 3. Priority 2 (Primary Streaming): JioSaavnPy 320 kbps AAC
    const allowJioSaavn = deps.enableJioSaavnFallback ?? true;
    if (!resolved && allowJioSaavn) {
      searchedSources.push('JioSaavnPy 320kbps');
      const jiosaavn = await searchJioSaavnFullTrack(
        {
          title: cleanTitle,
          artist: params.artist || primaryArtist,
          album: params.album,
        },
        {
          fetcher: deps.jiosaavnFetcher,
          skipCdnVerify: Boolean(deps.skipJioSaavnCdnVerify),
        }
      );

      if (jiosaavn.found && jiosaavn.streamUrl) {
        resolved = {
          found: true,
          verified: true,
          playbackType: 'jiosaavn-aac',
          streamUrl: jiosaavn.streamUrl,
          isHls: false,
          durationSec: jiosaavn.durationSec,
          audioFormat: jiosaavn.audioFormat || '320 kbps AAC',
          fileSizeLabel: null,
          sourceLabel: jiosaavn.sourceLabel || 'JioSaavnPy · Full Audio',
          artwork: jiosaavn.artwork,
          isPreview: false,
          searchedSources,
        };
      }
    }

    // 4. Priority 3 (Secondary Fallback): GaanaPy 320 kbps AAC HLS when JioSaavnPy misses a track
    const allowGaana = deps.enableGaanaFallback ?? true;
    if (!resolved && allowGaana) {
      searchedSources.push('GaanaPy 320kbps');
      const gaana = await searchGaanaFullTrack(
        {
          title: cleanTitle,
          artist: params.artist || primaryArtist,
          album: params.album,
        },
        {
          fetcher: deps.gaanaFetcher,
          skipHlsVerify: Boolean(deps.skipGaanaHlsVerify),
        }
      );

      if (gaana.found && gaana.proxyStreamUrl) {
        resolved = {
          found: true,
          verified: true,
          playbackType: 'gaana-hls',
          streamUrl: gaana.proxyStreamUrl,
          isHls: true,
          durationSec: gaana.durationSec,
          audioFormat: gaana.audioFormat || '320 kbps AAC',
          fileSizeLabel: null,
          sourceLabel: gaana.sourceLabel || 'GaanaPy · Full Audio',
          artwork: gaana.artwork,
          isPreview: false,
          searchedSources,
        };
      }
    }

    const result: ResolvedAudioResult = resolved ?? {
      found: false,
      verified: false,
      playbackType: null,
      streamUrl: null,
      isHls: false,
      durationSec: null,
      audioFormat: null,
      fileSizeLabel: null,
      sourceLabel: null,
      artwork: null,
      isPreview: false,
      searchedSources,
    };

    if (result.found && result.streamUrl && result.playbackType && deps.savedStore) {
      deps.savedStore.saveResolvedStream({
        title: cleanTitle,
        artist: params.artist || primaryArtist,
        album: params.album,
        playbackType: result.playbackType,
        streamUrl: result.streamUrl,
        isHls: result.isHls,
        durationSec: result.durationSec,
        audioFormat: result.audioFormat,
        sourceLabel: result.sourceLabel,
        artwork: result.artwork,
      });
    }

    if (useCache) {
      AUDIO_CACHE.set(cacheKey, {
        result,
        expiresAt: Date.now() + (result.found ? POSITIVE_TTL_MS : NEGATIVE_TTL_MS),
      });
    }

    return result;
  };

  if (!useCache) {
    return runResolution();
  }

  const promise = runResolution().finally(() => {
    INFLIGHT_RESOLUTIONS.delete(cacheKey);
  });
  INFLIGHT_RESOLUTIONS.set(cacheKey, promise);
  return promise;
}

export async function resolvePlaylistBatchAudio(
  songs: Array<{ id: string; title: string; artist?: string; album?: string }>,
  deps: AudioResolverDeps,
  options: { concurrency?: number; maxSongs?: number } = {}
): Promise<Record<string, ResolvedAudioResult>> {
  const maxSongs = Math.min(60, Math.max(1, options.maxSongs ?? 40));
  const concurrency = Math.min(6, Math.max(1, options.concurrency ?? 4));
  const queue = songs.slice(0, maxSongs);
  const resolved: Record<string, ResolvedAudioResult> = {};

  let cursor = 0;
  const worker = async () => {
    while (cursor < queue.length) {
      const idx = cursor;
      cursor += 1;
      const item = queue[idx];
      if (!item || !item.id || !item.title) continue;
      try {
        resolved[item.id] = await resolveTamilSongAudioStream(
          {
            title: item.title,
            artist: item.artist,
            album: item.album,
          },
          deps
        );
      } catch {
        resolved[item.id] = {
          found: false,
          verified: false,
          playbackType: null,
          streamUrl: null,
          isHls: false,
          durationSec: null,
          audioFormat: null,
          fileSizeLabel: null,
          sourceLabel: null,
          artwork: null,
          isPreview: false,
          searchedSources: [],
        };
      }
    }
  };

  await Promise.all(Array.from({ length: Math.min(concurrency, queue.length) }, () => worker()));
  return resolved;
}
