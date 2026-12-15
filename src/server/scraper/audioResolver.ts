import type { NormalizedMetadata } from '../../types/scraper';
import { normalizeTransliteratedText } from '../../utils/songMatcher';
import { cleanSpotifyTrackTitle } from '../../utils/tamilPlaylistEngine';
import type { ScraperRepository } from '../db/scraperRepository';
import type { ScraperEngine } from './engine';
import { sanitizeResolvedAudioUrl, sanitizeResolvedUrl } from './security';

export interface ResolvedAudioResult {
  found: boolean;
  streamUrl: string | null;
  audioFormat: string | null;
  sourceLabel: string | null;
  artwork: string | null;
}

interface CacheEntry {
  result: ResolvedAudioResult;
  expiresAt: number;
}

const AUDIO_CACHE = new Map<string, CacheEntry>();
const INFLIGHT_RESOLUTIONS = new Map<string, Promise<ResolvedAudioResult>>();
const POSITIVE_TTL_MS = 30 * 60 * 1000;
const NEGATIVE_TTL_MS = 3 * 60 * 1000;

interface ItunesTrackItem {
  trackName?: string;
  artistName?: string;
  collectionName?: string;
  previewUrl?: string;
  artworkUrl100?: string;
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
  },
  targetTitle: string,
  targetArtist: string
): number {
  if (!candidate.audioUrl) return -1;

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

  if (candidate.audioFormat === 'MP3') {
    score += 6;
  }

  return score;
}

async function queryOfficialItunesAudio(
  query: string,
  country: 'IN' | 'US' = 'IN'
): Promise<NormalizedMetadata[]> {
  const url = new URL('https://itunes.apple.com/search');
  url.searchParams.set('term', query);
  url.searchParams.set('media', 'music');
  url.searchParams.set('entity', 'song');
  url.searchParams.set('country', country);
  url.searchParams.set('limit', '10');

  const res = await fetch(url.toString(), {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(5500),
  });
  if (!res.ok) return [];

  const rawText = (await res.text()).trim();
  if (!rawText || rawText.startsWith('<')) return [];

  let data: { results?: ItunesTrackItem[] };
  try {
    data = JSON.parse(rawText) as { results?: ItunesTrackItem[] };
  } catch {
    return [];
  }
  if (!Array.isArray(data.results)) return [];

  const items: NormalizedMetadata[] = [];
  for (const row of data.results) {
    if (!row.trackName || !row.previewUrl) continue;
    const validAudio = sanitizeResolvedAudioUrl(row.previewUrl, 'https://itunes.apple.com');
    if (!validAudio) continue;

    items.push({
      title: row.trackName,
      audioUrl: validAudio.url,
      audioFormat: validAudio.format,
      artist: row.artistName ?? null,
      album: row.collectionName ?? null,
      movie: null,
      musicDirector: null,
      lyricist: null,
      releaseYear: null,
      artwork: sanitizeResolvedUrl(row.artworkUrl100 ?? null, 'https://itunes.apple.com'),
      source: 'iTunes Tamil Audio API',
      sourceReference: null,
    });
  }
  return items;
}

export async function resolveTamilSongAudioStream(
  params: { title: string; artist?: string; album?: string },
  deps: { repo: ScraperRepository; engine: ScraperEngine }
): Promise<ResolvedAudioResult> {
  const cleanTitle = cleanSpotifyTrackTitle(params.title).trim() || params.title.trim();
  const primaryArtist = extractPrimaryArtist(params.artist);
  if (!cleanTitle) {
    return {
      found: false,
      streamUrl: null,
      audioFormat: null,
      sourceLabel: null,
      artwork: null,
    };
  }

  const cacheKey = `${normalizeTransliteratedText(cleanTitle)}::${normalizeTransliteratedText(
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

    // 1. Check enabled custom audio-only connectors first (beyond iTunes)
    const enabledSources = deps.repo
      .listSources()
      .filter((s) => s.enabled && s.id !== 'itunes_tamil_metadata');

    for (const src of enabledSources.slice(0, 2)) {
      try {
        const res = await deps.engine.searchSource(src.id, queryWithArtist);
        for (const item of res.results) {
          if (item.audioUrl) candidates.push(item);
        }
      } catch {
        // Continue to next source
      }
    }

    // 2. Query official iTunes Audio API (IN store with artist, then title-only fallback)
    if (candidates.length === 0) {
      try {
        const primaryHits = await queryOfficialItunesAudio(queryWithArtist, 'IN');
        candidates.push(...primaryHits);
      } catch {
        // Ignore transient network errors
      }
    }

    if (candidates.length === 0 && primaryArtist) {
      try {
        const titleOnlyHits = await queryOfficialItunesAudio(cleanTitle, 'IN');
        candidates.push(...titleOnlyHits);
      } catch {
        // Ignore transient network errors
      }
    }

    let best: NormalizedMetadata | null = null;
    let bestScore = -1;
    for (const cand of candidates) {
      const score = scoreAudioCandidate(cand, cleanTitle, primaryArtist);
      if (score > bestScore) {
        bestScore = score;
        best = cand;
      }
    }

    const result: ResolvedAudioResult =
      best && best.audioUrl && bestScore >= 25
        ? {
            found: true,
            streamUrl: best.audioUrl,
            audioFormat: best.audioFormat ?? 'M4A',
            sourceLabel: `${best.source}${best.audioFormat ? ` (${best.audioFormat})` : ''}`,
            artwork: best.artwork,
          }
        : {
            found: false,
            streamUrl: null,
            audioFormat: null,
            sourceLabel: null,
            artwork: null,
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
