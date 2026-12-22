import crypto from 'node:crypto';
import { normalizeTransliteratedText } from '../../utils/songMatcher.ts';
import { cleanSpotifyTrackTitle, isPrivateOrLocalHost } from '../../utils/tamilPlaylistEngine.ts';

export interface GaanaSearchCandidate {
  seokey: string;
  title: string;
  artists: string;
  language: string;
  artwork: string;
}

export interface GaanaTrackDetail {
  seokey: string;
  title: string;
  artists: string;
  album: string;
  language: string;
  durationSec: number | null;
  artwork: string;
  streamUrls: {
    veryHigh: string;
    high: string;
    medium: string;
  };
}

export interface GaanaTrackResolution {
  found: boolean;
  seokey: string | null;
  title: string | null;
  artists: string | null;
  album: string | null;
  durationSec: number | null;
  artwork: string | null;
  masterUrl: string | null;
  proxyStreamUrl: string | null;
  audioFormat: string | null;
  sourceLabel: string | null;
}

export type GaanaFetcher = (
  url: string,
  init?: RequestInit
) => Promise<{
  ok: boolean;
  status: number;
  headers?: Headers;
  text(): Promise<string>;
}>;

const GAANA_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

// Master AES-128-CBC key from GaanaPy (ZingyTomato/GaanaPy api/functions.py)
const GAANA_AES_KEY = Buffer.from('gy1t#b@jl(b$wtme', 'utf8');
const GAANA_BLOCK_SIZE = 16;

const GAANA_CACHE = new Map<string, { result: GaanaTrackResolution; expiresAt: number }>();
const INFLIGHT_GAANA = new Map<string, Promise<GaanaTrackResolution>>();
const GAANA_POSITIVE_TTL_MS = 45 * 60 * 1000;
const GAANA_NEGATIVE_TTL_MS = 3 * 60 * 1000;
const GAANA_WAF_COOLDOWN_MS = 90 * 1000;
let gaanaBlockedUntil = 0;

export function clearGaanaResolverCache(): void {
  GAANA_CACHE.clear();
  INFLIGHT_GAANA.clear();
  gaanaBlockedUntil = 0;
}

/**
 * TypeScript port of GaanaPy's Functions.decryptLink:
 * offset = int(encrypted[0]), iv = encrypted[offset:offset+16],
 * ciphertext = base64(encrypted[offset+16:]), decrypted via AES-128-CBC.
 */
export function decryptGaanaStreamUrl(encryptedData: string): string {
  try {
    const clean = encryptedData.trim();
    if (!clean || clean.length < 20) return '';
    const offset = Number.parseInt(clean[0]!, 10);
    if (!Number.isFinite(offset) || offset < 0 || clean.length <= offset + GAANA_BLOCK_SIZE) {
      return '';
    }
    const ivRaw = clean.slice(offset, offset + GAANA_BLOCK_SIZE);
    const iv = Buffer.from(ivRaw, 'utf8');
    if (iv.length !== GAANA_BLOCK_SIZE) return '';

    const cipherTextB64 = clean.slice(offset + GAANA_BLOCK_SIZE);
    const cipherBytes = Buffer.from(cipherTextB64, 'base64');
    if (cipherBytes.length === 0 || cipherBytes.length % GAANA_BLOCK_SIZE !== 0) {
      return '';
    }

    const decipher = crypto.createDecipheriv('aes-128-cbc', GAANA_AES_KEY, iv);
    decipher.setAutoPadding(false);
    let decrypted = Buffer.concat([decipher.update(cipherBytes), decipher.final()]);

    const padLen = decrypted[decrypted.length - 1] ?? 0;
    if (padLen >= 1 && padLen <= GAANA_BLOCK_SIZE) {
      let validPad = true;
      for (let i = 0; i < padLen; i += 1) {
        if (decrypted[decrypted.length - 1 - i] !== padLen) {
          validPad = false;
          break;
        }
      }
      if (validPad) {
        decrypted = decrypted.subarray(0, decrypted.length - padLen);
      }
    }

    const decoded = decrypted.toString('utf8').replace(/\0+$/g, '').trim();
    return /^https?:\/\//i.test(decoded) ? decoded : '';
  } catch {
    return '';
  }
}

export function isAllowedGaanaCdnUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    if (parsed.username || parsed.password) return false;
    const host = parsed.hostname.toLowerCase();
    if (isPrivateOrLocalHost(host)) return false;
    return (
      host.endsWith('.akamaized.net') ||
      host.endsWith('.akamaihd.net') ||
      host.endsWith('.gaanacdn.com') ||
      host === 'gaana.com' ||
      host.endsWith('.gaana.com')
    );
  } catch {
    return false;
  }
}

export function buildGaanaHlsProxyUrl(rawUrl: string): string {
  return `/api/tamil/gaana-hls?url=${encodeURIComponent(rawUrl)}`;
}

/**
 * Rewrites child playlist (.m3u8) and audio segment (.ts/.aac/.mp4) lines
 * inside an HLS manifest so browsers can play Gaana CDN HLS streams without CORS rejections.
 */
export function rewriteGaanaHlsManifest(manifestText: string, manifestUrl: string): string {
  const lines = manifestText.split(/\r?\n/);
  const rewritten = lines.map((line) => {
    const trimmed = line.trim();
    if (!trimmed) return line;
    if (trimmed.startsWith('#')) {
      return line.replace(/URI="([^"]+)"/gi, (_match, rawUri: string) => {
        try {
          const resolved = new URL(rawUri, manifestUrl).href;
          if (!isAllowedGaanaCdnUrl(resolved)) return `URI="${rawUri}"`;
          return `URI="${buildGaanaHlsProxyUrl(resolved)}"`;
        } catch {
          return `URI="${rawUri}"`;
        }
      });
    }
    try {
      const resolved = new URL(trimmed, manifestUrl).href;
      if (!isAllowedGaanaCdnUrl(resolved)) return line;
      return buildGaanaHlsProxyUrl(resolved);
    } catch {
      return line;
    }
  });
  return rewritten.join('\n');
}

function findTrackObjectInJson(node: unknown, expectedSeokey?: string): Record<string, unknown> | null {
  if (!node || typeof node !== 'object') return null;
  if (Array.isArray(node)) {
    for (const item of node) {
      const found = findTrackObjectInJson(item, expectedSeokey);
      if (found) return found;
    }
    return null;
  }

  const record = node as Record<string, unknown>;
  if (
    typeof record.track_title === 'string' &&
    record.urls &&
    typeof record.urls === 'object' &&
    (!expectedSeokey ||
      !record.seokey ||
      String(record.seokey).toLowerCase() === expectedSeokey.toLowerCase())
  ) {
    return record;
  }

  for (const val of Object.values(record)) {
    if (val && typeof val === 'object') {
      const found = findTrackObjectInJson(val, expectedSeokey);
      if (found) return found;
    }
  }
  return null;
}

function parseRawGaanaTrackRecord(raw: Record<string, unknown>, fallbackSeokey: string): GaanaTrackDetail | null {
  const seokey = typeof raw.seokey === 'string' && raw.seokey ? raw.seokey : fallbackSeokey;
  const title = typeof raw.track_title === 'string' ? raw.track_title.trim() : '';
  if (!seokey || !title) return null;

  const artistList = Array.isArray(raw.artist)
    ? raw.artist
        .map((a) =>
          a && typeof a === 'object' && typeof (a as { name?: unknown }).name === 'string'
            ? (a as { name: string }).name.trim()
            : ''
        )
        .filter(Boolean)
    : [];

  const urls = (raw.urls && typeof raw.urls === 'object' ? raw.urls : {}) as Record<
    string,
    { message?: unknown } | undefined
  >;

  const medMsg = typeof urls.medium?.message === 'string' ? urls.medium.message : '';
  const highMsg = typeof urls.high?.message === 'string' ? urls.high.message : '';
  const autoMsg = typeof urls.auto?.message === 'string' ? urls.auto.message : '';

  const baseFromMed = medMsg ? decryptGaanaStreamUrl(medMsg) : '';
  const baseFromHigh = highMsg ? decryptGaanaStreamUrl(highMsg) : '';
  const baseFromAuto = autoMsg ? decryptGaanaStreamUrl(autoMsg) : '';

  const seedUrl = baseFromHigh || baseFromMed || baseFromAuto;
  if (!seedUrl) return null;

  const veryHigh = seedUrl.replace(/(64|128|320)\.mp4/i, '320.mp4');
  const high = baseFromHigh || seedUrl.replace(/(64|128|320)\.mp4/i, '128.mp4');
  const medium = baseFromMed || seedUrl.replace(/(64|128|320)\.mp4/i, '64.mp4');

  const durRaw = Number.parseInt(String(raw.duration ?? ''), 10);
  const durationSec = Number.isFinite(durRaw) && durRaw > 20 ? durRaw : null;

  const artwork =
    (typeof raw.artwork_large === 'string' && raw.artwork_large) ||
    (typeof raw.artwork_web === 'string' && raw.artwork_web) ||
    (typeof raw.artwork === 'string' && raw.artwork) ||
    '';

  return {
    seokey,
    title,
    artists: artistList.join(', '),
    album: typeof raw.album_title === 'string' ? raw.album_title.trim() : '',
    language: typeof raw.language === 'string' ? raw.language.trim() : '',
    durationSec,
    artwork,
    streamUrls: {
      veryHigh,
      high,
      medium,
    },
  };
}

export function extractGaanaTrackFromHtml(html: string, seokey: string): GaanaTrackDetail | null {
  if (!html || typeof html !== 'string') return null;

  for (const match of html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/gi)) {
    const body = match[1]?.trim();
    if (!body || !body.includes('"track_title"') || !body.includes('"urls"')) continue;
    try {
      const parsed = JSON.parse(body) as unknown;
      const trackRecord = findTrackObjectInJson(parsed, seokey) ?? findTrackObjectInJson(parsed);
      if (trackRecord) {
        const detail = parseRawGaanaTrackRecord(trackRecord, seokey);
        if (detail) return detail;
      }
    } catch {
      // Try next script block
    }
  }
  return null;
}

function extractPrimaryArtist(artist?: string): string {
  if (!artist) return '';
  return artist.split(/,|&|\bfeat\.?\b|\bft\.?\b|\|/i)[0]?.trim() ?? '';
}

function cleanGaanaTitle(title: string): string {
  return cleanSpotifyTrackTitle(title)
    .replace(/\s*\(\s*from\s+[^)]+\)/gi, '')
    .replace(/\s*\[\s*from\s+[^\]]+\]/gi, '')
    .replace(
      /\s*\(\s*(?:tamil|telugu|hindi|malayalam|kannada|original motion picture soundtrack|soundtrack|single|film version)\s*\)/gi,
      ''
    )
    .replace(/\s+/g, ' ')
    .trim();
}

function isGenericPlaylistAlbum(album?: string): boolean {
  if (!album) return true;
  return /\b(spotify|playlist|hot hits|all out|trending|top \d+|best of|essential|mix|hits|kollywood|romance|melody|party|retro|90s|2000s|2010s|tamil songs)\b/i.test(
    album
  );
}

export function scoreGaanaSearchCandidate(
  cand: GaanaSearchCandidate,
  targetTitle: string,
  targetArtist = '',
  _targetAlbum = ''
): number {
  const cleanTitle = cleanGaanaTitle(targetTitle) || cleanSpotifyTrackTitle(targetTitle).trim() || targetTitle.trim();
  const normTargetTitle = normalizeTransliteratedText(cleanTitle);
  const normCandTitle = normalizeTransliteratedText(cleanGaanaTitle(cand.title));
  const normRawCandTitle = normalizeTransliteratedText(cand.title);

  if (!normTargetTitle || !normCandTitle) return -1;

  // Reject non-Tamil tracks (e.g., Odia/English false positives)
  const langLower = cand.language.trim().toLowerCase();
  if (langLower && langLower !== 'tamil') {
    return -1;
  }

  // Reject covers, mashups, karaoke, unplugged, lo-fi unless explicitly requested
  const targetLower = targetTitle.toLowerCase();
  const candLower = cand.title.toLowerCase();
  const isVariantTarget =
    /\b(lofi|lo-fi|cover|karaoke|instrumental|unplugged|mashup|remix|rendition|slowed|reverb|whistle)\b/i.test(
      targetLower
    );
  const isVariantCand =
    /\b(lofi|lo-fi|cover|karaoke|instrumental|unplugged|mashup|remix|rendition|slowed|reverb|whistle|afropop|piano\s*film)\b/i.test(
      candLower
    );
  if (!isVariantTarget && isVariantCand) {
    return -1;
  }

  let titleScore = 0;
  if (normCandTitle === normTargetTitle || normRawCandTitle === normTargetTitle) {
    titleScore = 70;
  } else if (
    Math.min(normTargetTitle.length, normCandTitle.length) >= 5 &&
    Math.abs(normTargetTitle.length - normCandTitle.length) <= 2 &&
    (normCandTitle.startsWith(normTargetTitle) || normTargetTitle.startsWith(normCandTitle))
  ) {
    // Minor spelling / trailing vowel variations like "Uyire" vs "Uyirey"
    titleScore = 62;
  } else if (
    normTargetTitle.length >= 4 &&
    (normCandTitle.startsWith(`${normTargetTitle} `) ||
      normCandTitle.includes(` ${normTargetTitle}`) ||
      normCandTitle === normTargetTitle)
  ) {
    titleScore = 50;
  } else {
    const targetWords = normTargetTitle.split(' ').filter((w) => w.length >= 2);
    if (targetWords.length === 0) return -1;
    const candWords = new Set(normCandTitle.split(' ').filter((w) => w.length >= 2));
    const overlap = targetWords.filter((w) => candWords.has(w)).length;
    const ratio = overlap / targetWords.length;
    if (ratio < 0.75) return -1;
    titleScore = Math.round(ratio * 42);
  }

  let artistScore = 0;
  const targetArtists = targetArtist
    .split(/,|&|\bfeat\.?\b|\bft\.?\b|\|/i)
    .map((a) => normalizeTransliteratedText(a.trim()))
    .filter((a) => a.length >= 3);
  const normCandArtist = normalizeTransliteratedText(cand.artists);

  if (targetArtists.length > 0 && normCandArtist) {
    const hasArtistMatch = targetArtists.some((ta) => {
      if (normCandArtist.includes(ta) || ta.includes(normCandArtist)) return true;
      const parts = ta.split(' ').filter((w) => w.length >= 4);
      return parts.some((w) => normCandArtist.includes(w));
    });
    if (hasArtistMatch) {
      artistScore = 30;
    } else if (titleScore >= 70 && (normTargetTitle.includes(' ') || normTargetTitle.length >= 9)) {
      // Allow exact multi-word / long Tamil title matches when Gaana credits only the singer vs Spotify crediting the composer
      artistScore = 0;
    } else {
      return -1;
    }
  }

  return titleScore + artistScore + (langLower === 'tamil' ? 10 : 0);
}

async function searchGaanaCatalog(
  query: string,
  fetcher: GaanaFetcher
): Promise<{ candidates: GaanaSearchCandidate[]; blocked: boolean }> {
  try {
    const res = await fetcher(
      `https://gaana.com/apiv2?country=IN&page=0&secType=track&type=search&keyword=${encodeURIComponent(
        query
      )}`,
      {
        method: 'POST',
        body: '',
        headers: {
          'User-Agent': GAANA_UA,
          Accept: 'application/json',
          Origin: 'https://gaana.com',
          Referer: 'https://gaana.com/',
          Cookie: '__ul=Tamil;',
        },
        signal: AbortSignal.timeout(6500),
      }
    );
    if (res.status === 403 || res.status === 429) {
      return { candidates: [], blocked: true };
    }
    if (!res.ok) return { candidates: [], blocked: false };
    const txt = await res.text();
    if (!txt.trim().startsWith('{')) {
      return {
        candidates: [],
        blocked: /access denied|edgesuite\.net/i.test(txt),
      };
    }
    const parsed = JSON.parse(txt) as {
      gr?: Array<{ gd?: Array<Record<string, unknown>> }>;
    };
    const gd = parsed.gr?.[0]?.gd ?? [];
    const out: GaanaSearchCandidate[] = [];
    for (const item of gd) {
      const seokey = typeof item.seo === 'string' ? item.seo.trim() : '';
      const title = typeof item.ti === 'string' ? item.ti.trim() : '';
      if (!seokey || !title) continue;
      out.push({
        seokey,
        title,
        artists: typeof item.sti === 'string' ? item.sti.trim() : '',
        language: typeof item.language === 'string' ? item.language.trim() : '',
        artwork: typeof item.aw === 'string' ? item.aw.trim() : '',
      });
    }
    return { candidates: out, blocked: false };
  } catch {
    return { candidates: [], blocked: false };
  }
}

function slugifyGaanaSegment(value: string): string {
  return value
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/['’"]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

async function fetchGaanaDetailAndVerifyHls(
  seokey: string,
  fetcher: GaanaFetcher,
  skipHlsVerify = false,
  preferSsrFirst = false
): Promise<{ detail: GaanaTrackDetail; masterUrl: string; audioFormat: string } | null> {
  let detail: GaanaTrackDetail | null = null;

  const trySsrPage = async (): Promise<GaanaTrackDetail | null> => {
    try {
      const pageRes = await fetcher(
        `https://gaana.com/song/${encodeURIComponent(seokey)}`,
        {
          method: 'GET',
          headers: {
            'User-Agent': GAANA_UA,
            Accept: 'text/html,application/xhtml+xml',
            Cookie: '__ul=Tamil;',
          },
          signal: AbortSignal.timeout(7000),
        }
      );
      if (!pageRes.ok) return null;
      const html = await pageRes.text();
      return extractGaanaTrackFromHtml(html, seokey);
    } catch {
      return null;
    }
  };

  const trySongDetailApi = async (): Promise<GaanaTrackDetail | null> => {
    try {
      const apiRes = await fetcher(
        `https://gaana.com/apiv2?type=songDetail&seokey=${encodeURIComponent(seokey)}`,
        {
          method: 'POST',
          body: '',
          headers: {
            'User-Agent': GAANA_UA,
            Accept: 'application/json',
            Origin: 'https://gaana.com',
            Referer: `https://gaana.com/song/${encodeURIComponent(seokey)}`,
            Cookie: '__ul=Tamil;',
          },
          signal: AbortSignal.timeout(5000),
        }
      );
      if (apiRes.ok) {
        const rawText = await apiRes.text();
        if (rawText.trim().startsWith('{')) {
          const json = JSON.parse(rawText) as { tracks?: Array<Record<string, unknown>> };
          const firstTrack = json.tracks?.[0];
          if (firstTrack) {
            return parseRawGaanaTrackRecord(firstTrack, seokey);
          }
        }
      }
    } catch {
      // Fall back to SSR song page extraction
    }
    return null;
  };

  if (preferSsrFirst) {
    detail = await trySsrPage();
    if (!detail) {
      detail = await trySongDetailApi();
    }
  } else {
    detail = await trySongDetailApi();
    if (!detail) {
      detail = await trySsrPage();
    }
  }

  if (!detail) return null;
  if (detail.language && detail.language.toLowerCase() !== 'tamil') {
    return null;
  }

  const qualityCandidates: Array<{ url: string; label: string }> = [
    { url: detail.streamUrls.veryHigh, label: '320 kbps AAC' },
    { url: detail.streamUrls.high, label: '128 kbps AAC' },
    { url: detail.streamUrls.medium, label: '64 kbps AAC' },
  ];

  for (const qc of qualityCandidates) {
    if (!qc.url || !isAllowedGaanaCdnUrl(qc.url)) continue;
    if (skipHlsVerify) {
      return { detail, masterUrl: qc.url, audioFormat: qc.label };
    }
    try {
      const hlsRes = await fetcher(qc.url, {
        method: 'GET',
        headers: {
          'User-Agent': GAANA_UA,
          Origin: 'https://gaana.com',
          Referer: 'https://gaana.com/',
        },
        signal: AbortSignal.timeout(5000),
      });
      if (!hlsRes.ok) continue;
      const manifest = await hlsRes.text();
      if (!manifest.includes('#EXTM3U')) continue;
      // Ensure non-encrypted playable HLS stream (skip if DRM/AES key present)
      if (/#EXT-X-KEY:/i.test(manifest)) continue;
      return { detail, masterUrl: qc.url, audioFormat: qc.label };
    } catch {
      // Try next bitrate
    }
  }

  return null;
}

export async function searchGaanaFullTrack(
  params: { title: string; artist?: string; album?: string },
  options: { fetcher?: GaanaFetcher; skipHlsVerify?: boolean } = {}
): Promise<GaanaTrackResolution> {
  const cleanTitle = cleanGaanaTitle(params.title) || cleanSpotifyTrackTitle(params.title).trim() || params.title.trim();
  const primaryArtist = extractPrimaryArtist(params.artist);
  const fullArtist = params.artist?.trim() ?? '';

  const emptyResult: GaanaTrackResolution = {
    found: false,
    seokey: null,
    title: null,
    artists: null,
    album: null,
    durationSec: null,
    artwork: null,
    masterUrl: null,
    proxyStreamUrl: null,
    audioFormat: null,
    sourceLabel: null,
  };

  if (!cleanTitle) {
    return emptyResult;
  }

  const cacheKey = `${normalizeTransliteratedText(cleanTitle)}::${normalizeTransliteratedText(
    primaryArtist
  )}`;
  const useCache = !options.fetcher;

  if (useCache) {
    if (Date.now() < gaanaBlockedUntil) {
      return emptyResult;
    }
    const cached = GAANA_CACHE.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.result;
    }
    const inflight = INFLIGHT_GAANA.get(cacheKey);
    if (inflight) return inflight;
  }

  const fetcher: GaanaFetcher = options.fetcher ?? ((url, init) => fetch(url, init));

  const runSearch = async (): Promise<GaanaTrackResolution> => {
    const artistHint = fullArtist || primaryArtist;
    const candidateMap = new Map<string, GaanaSearchCandidate>();
    const addCandidates = (items: GaanaSearchCandidate[]) => {
      for (const c of items) {
        if (!candidateMap.has(c.seokey)) {
          candidateMap.set(c.seokey, c);
        }
      }
    };

    const scoreAll = () =>
      Array.from(candidateMap.values())
        .map((cand) => ({
          cand,
          score: scoreGaanaSearchCandidate(cand, cleanTitle, artistHint, params.album),
        }))
        .filter((entry) => entry.score >= 70)
        .sort((a, b) => b.score - a.score);

    // Query 1: Clean Tamil track title
    const firstSearch = await searchGaanaCatalog(cleanTitle, fetcher);
    if (firstSearch.blocked) {
      if (useCache) {
        gaanaBlockedUntil = Date.now() + GAANA_WAF_COOLDOWN_MS;
      }
      return emptyResult;
    }
    addCandidates(firstSearch.candidates);
    let ranked = scoreAll();

    // Query 2: If top results missed the Tamil track (e.g., crowded by Hindi/Telugu hits), query with artist or album/Tamil hint
    if (ranked.length === 0) {
      const secondaryQueries: string[] = [];
      if (primaryArtist && !cleanTitle.toLowerCase().includes(primaryArtist.toLowerCase())) {
        secondaryQueries.push(`${cleanTitle} ${primaryArtist}`);
      }
      if (!isGenericPlaylistAlbum(params.album)) {
        const cleanAlbum = cleanGaanaTitle(params.album!);
        if (cleanAlbum && !cleanTitle.toLowerCase().includes(cleanAlbum.toLowerCase())) {
          secondaryQueries.push(`${cleanTitle} ${cleanAlbum}`);
        }
      }
      if (secondaryQueries.length === 0 && cleanTitle.split(' ').length <= 3) {
        secondaryQueries.push(`${cleanTitle} tamil`);
      }

      for (const sq of secondaryQueries.slice(0, 2)) {
        const retrySearch = await searchGaanaCatalog(sq, fetcher);
        if (retrySearch.blocked) {
          if (useCache) {
            gaanaBlockedUntil = Date.now() + GAANA_WAF_COOLDOWN_MS;
          }
          return emptyResult;
        }
        addCandidates(retrySearch.candidates);
        ranked = scoreAll();
        if (ranked.length > 0) break;
      }
    }

    for (const entry of ranked.slice(0, 3)) {
      const verified = await fetchGaanaDetailAndVerifyHls(
        entry.cand.seokey,
        fetcher,
        Boolean(options.skipHlsVerify),
        useCache
      );
      if (verified) {
        const result: GaanaTrackResolution = {
          found: true,
          seokey: verified.detail.seokey,
          title: verified.detail.title,
          artists: verified.detail.artists || entry.cand.artists,
          album: verified.detail.album || null,
          durationSec: verified.detail.durationSec,
          artwork: verified.detail.artwork || entry.cand.artwork || null,
          masterUrl: verified.masterUrl,
          proxyStreamUrl: buildGaanaHlsProxyUrl(verified.masterUrl),
          audioFormat: verified.audioFormat,
          sourceLabel: 'GaanaPy · Full Audio',
        };
        if (useCache) {
          GAANA_CACHE.set(cacheKey, {
            result,
            expiresAt: Date.now() + GAANA_POSITIVE_TTL_MS,
          });
        }
        return result;
      }
    }

    // Fallback: Direct Gaana SSR song slug probe (resolves Tamil tracks missed by Gaana's noisy apiv2 search)
    const titleSlug = slugifyGaanaSegment(cleanTitle);
    const albumSlug =
      params.album && !isGenericPlaylistAlbum(params.album)
        ? slugifyGaanaSegment(cleanGaanaTitle(params.album))
        : '';
    const slugCandidates = Array.from(
      new Set(
        [
          albumSlug && titleSlug ? `${titleSlug}-from-${albumSlug}` : '',
          titleSlug || '',
          albumSlug && titleSlug ? `${titleSlug}-${albumSlug}` : '',
          titleSlug ? `${titleSlug}-tamil` : '',
        ].filter(Boolean)
      )
    );

    if (slugCandidates.length > 0) {
      const probeResults = await Promise.allSettled(
        slugCandidates.map((slug) =>
          fetchGaanaDetailAndVerifyHls(slug, fetcher, Boolean(options.skipHlsVerify), true)
        )
      );
      for (const outcome of probeResults) {
        if (outcome.status !== 'fulfilled' || !outcome.value) continue;
        const verified = outcome.value;
        const candScore = scoreGaanaSearchCandidate(
          {
            seokey: verified.detail.seokey,
            title: verified.detail.title,
            artists: verified.detail.artists,
            language: verified.detail.language || 'Tamil',
            artwork: verified.detail.artwork,
          },
          cleanTitle,
          artistHint,
          params.album
        );
        if (candScore < 70) continue;

        const result: GaanaTrackResolution = {
          found: true,
          seokey: verified.detail.seokey,
          title: verified.detail.title,
          artists: verified.detail.artists || artistHint || null,
          album: verified.detail.album || null,
          durationSec: verified.detail.durationSec,
          artwork: verified.detail.artwork || null,
          masterUrl: verified.masterUrl,
          proxyStreamUrl: buildGaanaHlsProxyUrl(verified.masterUrl),
          audioFormat: verified.audioFormat,
          sourceLabel: 'GaanaPy · Full Audio',
        };
        if (useCache) {
          GAANA_CACHE.set(cacheKey, {
            result,
            expiresAt: Date.now() + GAANA_POSITIVE_TTL_MS,
          });
        }
        return result;
      }
    }

    const empty: GaanaTrackResolution = {
      found: false,
      seokey: null,
      title: null,
      artists: null,
      album: null,
      durationSec: null,
      artwork: null,
      masterUrl: null,
      proxyStreamUrl: null,
      audioFormat: null,
      sourceLabel: null,
    };
    if (useCache) {
      GAANA_CACHE.set(cacheKey, {
        result: empty,
        expiresAt: Date.now() + GAANA_NEGATIVE_TTL_MS,
      });
    }
    return empty;
  };

  if (!useCache) {
    return runSearch();
  }

  const promise = runSearch().finally(() => {
    INFLIGHT_GAANA.delete(cacheKey);
  });
  INFLIGHT_GAANA.set(cacheKey, promise);
  return promise;
}
