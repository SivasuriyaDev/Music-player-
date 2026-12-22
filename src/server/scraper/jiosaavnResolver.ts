import {
  cleanJioSaavnTitle,
  decryptJioSaavnStreamUrls,
  extractPrimaryArtist,
  isAllowedJioSaavnCdnUrl,
  isGenericPlaylistAlbum,
  parseJioSaavnSearchResults,
  scoreJioSaavnSearchCandidate,
  type JioSaavnSearchCandidate,
  type JioSaavnTrackResolution,
} from '../../utils/jiosaavnCore.ts';
import { normalizeTransliteratedText } from '../../utils/songMatcher.ts';
import { cleanSpotifyTrackTitle } from '../../utils/tamilPlaylistEngine.ts';

export {
  decryptJioSaavnStreamUrls,
  isAllowedJioSaavnCdnUrl,
  scoreJioSaavnSearchCandidate,
  type JioSaavnSearchCandidate,
  type JioSaavnTrackResolution,
};

export type JioSaavnFetcher = (
  url: string,
  init?: RequestInit
) => Promise<{
  ok: boolean;
  status: number;
  headers?: Headers;
  text(): Promise<string>;
}>;

const JIOSAAVN_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

const JIOSAAVN_CACHE = new Map<string, { result: JioSaavnTrackResolution; expiresAt: number }>();
const INFLIGHT_JIOSAAVN = new Map<string, Promise<JioSaavnTrackResolution>>();
const JIOSAAVN_POSITIVE_TTL_MS = 45 * 60 * 1000;
const JIOSAAVN_NEGATIVE_TTL_MS = 3 * 60 * 1000;

export function clearJioSaavnResolverCache(): void {
  JIOSAAVN_CACHE.clear();
  INFLIGHT_JIOSAAVN.clear();
}

async function searchJioSaavnCatalog(
  query: string,
  fetcher: JioSaavnFetcher
): Promise<JioSaavnSearchCandidate[]> {
  try {
    const url = `https://www.jiosaavn.com/api.php?__call=search.getResults&p=0&_format=json&_marker=0&api_version=4&ctx=web6dot0&n=15&q=${encodeURIComponent(
      query
    )}`;
    const res = await fetcher(url, {
      method: 'GET',
      headers: {
        'User-Agent': JIOSAAVN_UA,
        Accept: 'application/json',
        Referer: 'https://www.jiosaavn.com/',
      },
      signal: AbortSignal.timeout(6500),
    });
    if (!res.ok) return [];
    const txt = await res.text();
    return parseJioSaavnSearchResults(txt);
  } catch {
    return [];
  }
}

async function verifyJioSaavnCdnUrl(
  cand: JioSaavnSearchCandidate,
  fetcher: JioSaavnFetcher,
  skipCdnVerify = false
): Promise<{ streamUrl: string; audioFormat: string } | null> {
  const urls = decryptJioSaavnStreamUrls(cand.encryptedMediaUrl, cand.is320kbps);
  const qualityCandidates: Array<{ url: string; label: string }> = [
    { url: urls.veryHighQuality, label: '320 kbps AAC' },
    { url: urls.highQuality, label: '160 kbps AAC' },
    { url: urls.mediumQuality, label: '96 kbps AAC' },
  ];

  for (const qc of qualityCandidates) {
    if (!qc.url || !isAllowedJioSaavnCdnUrl(qc.url)) continue;
    if (skipCdnVerify) {
      return { streamUrl: qc.url, audioFormat: qc.label };
    }
    try {
      const headRes = await fetcher(qc.url, {
        method: 'HEAD',
        headers: {
          'User-Agent': JIOSAAVN_UA,
        },
        signal: AbortSignal.timeout(5000),
      });
      if (!headRes.ok) continue;
      const contentType = (headRes.headers?.get('content-type') || '').toLowerCase();
      const contentLenRaw = headRes.headers?.get('content-length');
      const contentLen = contentLenRaw ? Number.parseInt(contentLenRaw, 10) : 0;
      if (
        contentType &&
        !contentType.includes('audio') &&
        !contentType.includes('mp4') &&
        !contentType.includes('octet-stream')
      ) {
        continue;
      }
      if (Number.isFinite(contentLen) && contentLen > 0 && contentLen < 100_000) {
        continue;
      }
      return { streamUrl: qc.url, audioFormat: qc.label };
    } catch {
      // Try lower bitrate
    }
  }

  return null;
}

export async function searchJioSaavnFullTrack(
  params: { title: string; artist?: string; album?: string },
  options: { fetcher?: JioSaavnFetcher; skipCdnVerify?: boolean } = {}
): Promise<JioSaavnTrackResolution> {
  const cleanTitle =
    cleanJioSaavnTitle(params.title) ||
    cleanSpotifyTrackTitle(params.title).trim() ||
    params.title.trim();
  const primaryArtist = extractPrimaryArtist(params.artist);
  const fullArtist = params.artist?.trim() ?? '';

  const empty: JioSaavnTrackResolution = {
    found: false,
    id: null,
    title: null,
    artists: null,
    album: null,
    durationSec: null,
    artwork: null,
    streamUrl: null,
    audioFormat: null,
    sourceLabel: null,
  };

  if (!cleanTitle) return empty;

  const cacheKey = `${normalizeTransliteratedText(cleanTitle)}::${normalizeTransliteratedText(
    primaryArtist
  )}`;
  const useCache = !options.fetcher;

  if (useCache) {
    const cached = JIOSAAVN_CACHE.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.result;
    }
    const inflight = INFLIGHT_JIOSAAVN.get(cacheKey);
    if (inflight) return inflight;
  }

  const fetcher: JioSaavnFetcher = options.fetcher ?? ((url, init) => fetch(url, init));

  const runSearch = async (): Promise<JioSaavnTrackResolution> => {
    const artistHint = fullArtist || primaryArtist;
    const candidateMap = new Map<string, JioSaavnSearchCandidate>();
    const addCandidates = (items: JioSaavnSearchCandidate[]) => {
      for (const c of items) {
        if (!candidateMap.has(c.id)) {
          candidateMap.set(c.id, c);
        }
      }
    };

    const scoreAll = () =>
      Array.from(candidateMap.values())
        .map((cand) => ({
          cand,
          score: scoreJioSaavnSearchCandidate(cand, cleanTitle, artistHint, params.album),
        }))
        .filter((entry) => entry.score >= 70)
        .sort((a, b) => b.score - a.score);

    const initialQueries: string[] = [];
    if (primaryArtist && !cleanTitle.toLowerCase().includes(primaryArtist.toLowerCase())) {
      initialQueries.push(`${cleanTitle} ${primaryArtist}`);
    }
    initialQueries.push(cleanTitle);

    let ranked: Array<{ cand: JioSaavnSearchCandidate; score: number }> = [];
    for (const q of initialQueries) {
      addCandidates(await searchJioSaavnCatalog(q, fetcher));
      ranked = scoreAll();
      if (ranked.length > 0) break;
    }

    if (ranked.length === 0 && !isGenericPlaylistAlbum(params.album)) {
      const cleanAlbum = cleanJioSaavnTitle(params.album!);
      if (cleanAlbum && !cleanTitle.toLowerCase().includes(cleanAlbum.toLowerCase())) {
        addCandidates(await searchJioSaavnCatalog(`${cleanTitle} ${cleanAlbum}`, fetcher));
        ranked = scoreAll();
      }
    }

    for (const entry of ranked.slice(0, 3)) {
      const verified = await verifyJioSaavnCdnUrl(
        entry.cand,
        fetcher,
        Boolean(options.skipCdnVerify)
      );
      if (verified) {
        const result: JioSaavnTrackResolution = {
          found: true,
          id: entry.cand.id,
          title: entry.cand.title,
          artists: entry.cand.artists || entry.cand.music || null,
          album: entry.cand.album || null,
          durationSec: entry.cand.durationSec,
          artwork: entry.cand.artwork || null,
          streamUrl: verified.streamUrl,
          audioFormat: verified.audioFormat,
          sourceLabel: 'JioSaavnPy · Full Audio',
        };
        if (useCache) {
          JIOSAAVN_CACHE.set(cacheKey, {
            result,
            expiresAt: Date.now() + JIOSAAVN_POSITIVE_TTL_MS,
          });
        }
        return result;
      }
    }

    if (useCache) {
      JIOSAAVN_CACHE.set(cacheKey, {
        result: empty,
        expiresAt: Date.now() + JIOSAAVN_NEGATIVE_TTL_MS,
      });
    }
    return empty;
  };

  if (!useCache) {
    return runSearch();
  }

  const promise = runSearch().finally(() => {
    INFLIGHT_JIOSAAVN.delete(cacheKey);
  });
  INFLIGHT_JIOSAAVN.set(cacheKey, promise);
  return promise;
}
