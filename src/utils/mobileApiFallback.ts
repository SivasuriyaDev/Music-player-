import { Capacitor, CapacitorHttp } from '@capacitor/core';
import {
  AUTO_PLAYLIST_DEFINITIONS,
  FALLBACK_SPOTIFY_TAMIL_TRACKS,
  SPOTIFY_TAMIL_DIRECTORY,
} from '../catalog/tamilCatalogData.ts';
import type {
  AutoPlaylistRule,
  DailyEngineSyncStatus,
  Playlist,
  Song,
  SpotifyDirectoryItem,
  SpotifySearchResult,
} from '../types/music.ts';
import {
  assignDistinctPlaylistCovers,
  buildDailyAutoMixes,
  buildNewSongsPlaylist,
  getLocalDateKey,
  scoreTamilTrackFreshness,
} from './dailyPlaylistEngine.ts';
import {
  cleanJioSaavnTitle,
  decryptJioSaavnStreamUrls,
  extractPrimaryArtist,
  isAllowedJioSaavnCdnUrl,
  isGenericPlaylistAlbum,
  parseJioSaavnSearchResults,
  scoreJioSaavnSearchCandidate,
  type JioSaavnSearchCandidate,
} from './jiosaavnCore.ts';
import {
  buildAutoPlaylist,
  classifyTamilMood,
  cleanSpotifyTrackTitle,
  decodeHtmlEntities,
  deduplicateSongs,
  extractSpotifyEmbedFromHtml,
  parseSpotifyPlaylistId,
} from './tamilPlaylistEngine.ts';

const MOBILE_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const FALLBACK_AUTO_CACHE_KEY = 'isaistream_fallback_auto_v1';
const FALLBACK_DIR_CACHE_KEY = 'isaistream_fallback_dir_v1';
const CACHE_TTL_MS = 30 * 60 * 1000;

let MEMORY_LIVE_POOL: { songs: Song[]; expiresAt: number } | null = null;
const MEMORY_JIOSAAVN_AUDIO_CACHE = new Map<
  string,
  {
    found: boolean;
    playbackType?: 'jiosaavn-aac';
    streamUrl?: string;
    durationSec?: number | null;
    audioFormat?: string;
    artwork?: string | null;
  }
>();

export function isNativeMobileRuntime(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

async function fetchExternalText(
  url: string,
  headers: Record<string, string> = {},
  timeoutMs = 10000
): Promise<{ ok: boolean; status: number; text: string }> {
  if (isNativeMobileRuntime()) {
    try {
      const res = await CapacitorHttp.get({
        url,
        headers: {
          'User-Agent': MOBILE_UA,
          ...headers,
        },
        responseType: 'text',
        connectTimeout: timeoutMs,
        readTimeout: timeoutMs,
      });
      const text =
        typeof res.data === 'string'
          ? res.data
          : res.data != null
            ? JSON.stringify(res.data)
            : '';
      return {
        ok: res.status >= 200 && res.status < 300,
        status: res.status,
        text,
      };
    } catch {
      return { ok: false, status: 0, text: '' };
    }
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const res = await fetch(url, {
      headers,
      signal: controller.signal,
    });
    clearTimeout(timer);
    const text = await res.text();
    return { ok: res.ok, status: res.status, text };
  } catch {
    return { ok: false, status: 0, text: '' };
  }
}

export async function fetchNativeBinaryBlob(
  url: string,
  headers: Record<string, string> = {}
): Promise<Blob | null> {
  if (!isNativeMobileRuntime()) return null;
  try {
    const res = await CapacitorHttp.get({
      url,
      headers: {
        'User-Agent': MOBILE_UA,
        ...headers,
      },
      responseType: 'arraybuffer',
      connectTimeout: 20000,
      readTimeout: 30000,
    });
    if (res.status < 200 || res.status >= 300 || typeof res.data !== 'string' || !res.data) {
      return null;
    }
    const cleanB64 = res.data.replace(/\s+/g, '');
    const binary = globalThis.atob(cleanB64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    if (bytes.length < 4096) return null;
    const contentType =
      res.headers?.['content-type'] ||
      res.headers?.['Content-Type'] ||
      'audio/mp4';
    if (contentType.toLowerCase().includes('text/html')) return null;
    return new Blob([bytes], { type: contentType });
  } catch {
    return null;
  }
}

function inferYearFromPlaylistName(name: string): string {
  if (/202[0-6]|latest|hot hits|trending|new music/i.test(name)) return '2025';
  if (/2010s|10s/i.test(name)) return '2016';
  if (/2000s|00s/i.test(name)) return '2006';
  if (/1990s|90s|ilaiyaraaja/i.test(name)) return '1995';
  if (/1980s|80s/i.test(name)) return '1986';
  return '2024';
}

function buildFallbackSpotifySong(params: {
  title: string;
  artist: string;
  album: string;
  composer?: string;
  year?: string;
  durationSec?: number;
  imageUrl?: string;
  spotifyTrackId?: string;
  index: number;
  prefix: string;
}): Song {
  const title = decodeHtmlEntities(params.title).trim();
  const artist = decodeHtmlEntities(params.artist || 'Tamil Artist').trim();
  const album = decodeHtmlEntities(params.album || 'Spotify Tamil').trim();
  const composer = decodeHtmlEntities(params.composer || artist.split(',')[0] || artist).trim();
  const year = params.year || '2024';
  const trackId = params.spotifyTrackId;

  return {
    id: trackId ? `sp_${trackId}` : `sp_${params.prefix}_${params.index}`,
    title,
    artist,
    album,
    composer,
    year,
    durationSec: params.durationSec && params.durationSec > 0 ? params.durationSec : 210,
    language: 'tamil',
    mood: classifyTamilMood({ title, album, artist, composer, year }),
    imageUrl: params.imageUrl || '',
    streamUrl: '',
    spotifyTrackId: trackId,
    spotifyUrl: trackId ? `https://open.spotify.com/track/${trackId}` : undefined,
    sourceType: 'spotify-catalog',
    sourceLabel: 'Full Track Ready',
  };
}

async function fetchLiveSpotifyEmbedClient(spotifyPlaylistId: string): Promise<{
  name: string;
  coverUrl?: string;
  tracks: Array<{ title: string; artist: string; spotifyTrackId?: string; durationSec: number }>;
} | null> {
  if (!isNativeMobileRuntime()) return null;
  const res = await fetchExternalText(
    `https://open.spotify.com/embed/playlist/${encodeURIComponent(spotifyPlaylistId)}`,
    { Accept: 'text/html' },
    9000
  );
  if (!res.ok || !res.text) return null;
  return extractSpotifyEmbedFromHtml(res.text);
}

async function getLiveOrCuratedPool(forceRefresh = false): Promise<Song[]> {
  if (!forceRefresh && MEMORY_LIVE_POOL && MEMORY_LIVE_POOL.expiresAt > Date.now()) {
    return MEMORY_LIVE_POOL.songs;
  }

  const pool: Song[] = [];

  if (isNativeMobileRuntime()) {
    const seedIds = [
      'sp-latest-tamil',
      'sp-trending-now-tamil',
      'sp-hot-hits-tamil',
      'sp-radar-tamil-2026',
      'sp-latest-love-tamil',
      'sp-this-is-anirudh',
      'sp-this-is-rahman',
      'sp-this-is-yuvan',
      'sp-this-is-ilaiyaraaja',
      'sp-this-is-harris',
      'sp-tamil-2000s',
      'sp-tamil-romance',
      'sp-tamil-party-time',
    ];

    const settled = await Promise.allSettled(
      seedIds.map(async (dirId) => {
        const item = SPOTIFY_TAMIL_DIRECTORY.find((d) => d.id === dirId);
        if (!item) return [] as Song[];
        const extracted = await fetchLiveSpotifyEmbedClient(item.spotifyPlaylistId);
        if (!extracted || extracted.tracks.length === 0) return [] as Song[];
        const inferredYear = inferYearFromPlaylistName(item.name);
        const fallbackComposer =
          /anirudh/i.test(item.name)
            ? 'Anirudh Ravichander'
            : /rahman/i.test(item.name)
              ? 'A.R. Rahman'
              : /yuvan/i.test(item.name)
                ? 'Yuvan Shankar Raja'
                : /ilaiyaraaja/i.test(item.name)
                  ? 'Ilaiyaraaja'
                  : undefined;

        return extracted.tracks.slice(0, 35).map((t, idx) =>
          buildFallbackSpotifySong({
            title: t.title,
            artist: t.artist,
            album: item.name,
            composer: fallbackComposer || t.artist.split(',')[0],
            year: inferredYear,
            durationSec: t.durationSec,
            imageUrl: extracted.coverUrl || item.coverUrl || '',
            spotifyTrackId: t.spotifyTrackId,
            index: idx,
            prefix: item.id,
          })
        );
      })
    );

    for (const r of settled) {
      if (r.status === 'fulfilled') {
        pool.push(...r.value);
      }
    }
  }

  const combined = deduplicateSongs([...pool, ...FALLBACK_SPOTIFY_TAMIL_TRACKS]);
  MEMORY_LIVE_POOL = {
    songs: combined,
    expiresAt: Date.now() + 20 * 60 * 1000,
  };
  return combined;
}

export async function fallbackGetAutoPlaylists(refresh = false): Promise<{
  playlists: Playlist[];
  newSongsPlaylist: Playlist;
  dailyMixes: Playlist[];
  updatedSpotifyPlaylists: Playlist[];
  featuredSongs: Song[];
  engineStatus: DailyEngineSyncStatus;
}> {
  const dateKey = getLocalDateKey();
  if (!refresh && typeof window !== 'undefined') {
    try {
      const raw = window.localStorage.getItem(FALLBACK_AUTO_CACHE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as {
          expiresAt?: number;
          dateKey?: string;
          playlists?: Playlist[];
          newSongsPlaylist?: Playlist;
          dailyMixes?: Playlist[];
          updatedSpotifyPlaylists?: Playlist[];
          featuredSongs?: Song[];
          engineStatus?: DailyEngineSyncStatus;
        };
        if (
          parsed.expiresAt &&
          parsed.expiresAt > Date.now() &&
          parsed.dateKey === dateKey &&
          Array.isArray(parsed.playlists) &&
          parsed.playlists.length > 0 &&
          parsed.newSongsPlaylist &&
          Array.isArray(parsed.dailyMixes) &&
          Array.isArray(parsed.featuredSongs) &&
          parsed.featuredSongs.length > 0 &&
          parsed.engineStatus
        ) {
          return {
            playlists: parsed.playlists,
            newSongsPlaylist: parsed.newSongsPlaylist,
            dailyMixes: parsed.dailyMixes,
            updatedSpotifyPlaylists: parsed.updatedSpotifyPlaylists ?? [],
            featuredSongs: parsed.featuredSongs,
            engineStatus: parsed.engineStatus,
          };
        }
      }
    } catch {
      // Ignore cache read error
    }
  }

  const pool = await getLiveOrCuratedPool(refresh);
  const nowIso = new Date().toISOString();
  const freshPool = pool.filter((s) => Number.parseInt(s.year || '0', 10) >= 2024);
  const rawNewSongsPlaylist = buildNewSongsPlaylist({
    dateKey,
    freshSongs: freshPool.length > 0 ? freshPool : pool,
    visitedSourcesCount: isNativeMobileRuntime() ? 5 : 1,
    refreshNonce: refresh ? String(Date.now()) : '0',
    nowIso,
  });
  const rawDailyMixes = buildDailyAutoMixes({
    dateKey,
    freshPool: freshPool.length > 0 ? freshPool : pool,
    catalogPool: pool,
    refreshNonce: refresh ? String(Date.now()) : '0',
    nowIso,
  });
  const distinctDaily = assignDistinctPlaylistCovers([rawNewSongsPlaylist, ...rawDailyMixes]);
  const newSongsPlaylist = distinctDaily[0]!;
  const dailyMixes = distinctDaily.slice(1);
  const classicAuto = AUTO_PLAYLIST_DEFINITIONS.map((def) => {
    const built = buildAutoPlaylist(def, pool);
    if (def.spotifyPlaylistId) {
      built.spotifyPlaylistId = def.spotifyPlaylistId;
      built.spotifyUrl = `https://open.spotify.com/playlist/${def.spotifyPlaylistId}`;
    }
    if (built.songs.length === 0) {
      built.songs = pool.slice(0, 15);
    }
    return built;
  });

  const playlists = [newSongsPlaylist, ...dailyMixes, ...classicAuto];
  const featuredSongs = deduplicateSongs([
    ...newSongsPlaylist.songs,
    ...dailyMixes.flatMap((m) => m.songs.slice(0, 5)),
    ...pool,
  ])
    .sort((a, b) => scoreTamilTrackFreshness(b) - scoreTamilTrackFreshness(a))
    .slice(0, 30);

  const engineStatus: DailyEngineSyncStatus = {
    dateKey,
    lastSyncedAt: nowIso,
    nextAutoSyncAt: new Date(Date.now() + CACHE_TTL_MS).toISOString(),
    spotifyPlaylistsVisited: [],
    newSongsCount: newSongsPlaylist.songs.length,
    updatedPlaylistsCount: 0,
    dailyMixesCount: dailyMixes.length,
    totalUniqueSongs: pool.length,
    sourceMode: isNativeMobileRuntime() ? 'spotify-live' : 'fallback',
  };

  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(
        FALLBACK_AUTO_CACHE_KEY,
        JSON.stringify({
          expiresAt: Date.now() + CACHE_TTL_MS,
          dateKey,
          playlists,
          newSongsPlaylist,
          dailyMixes,
          updatedSpotifyPlaylists: [],
          featuredSongs,
          engineStatus,
        })
      );
    } catch {
      // Ignore quota errors
    }
  }

  return {
    playlists,
    newSongsPlaylist,
    dailyMixes,
    updatedSpotifyPlaylists: [],
    featuredSongs,
    engineStatus,
  };
}

export function fallbackGetSpotifyDirectory(): SpotifyDirectoryItem[] {
  return SPOTIFY_TAMIL_DIRECTORY;
}

async function searchJioSaavnRawCandidates(query: string): Promise<JioSaavnSearchCandidate[]> {
  if (!isNativeMobileRuntime()) return [];
  const url = `https://www.jiosaavn.com/api.php?__call=search.getResults&p=0&_format=json&_marker=0&api_version=4&ctx=web6dot0&n=15&q=${encodeURIComponent(
    query
  )}`;
  const res = await fetchExternalText(
    url,
    {
      Accept: 'application/json',
      Referer: 'https://www.jiosaavn.com/',
    },
    7000
  );
  if (!res.ok || !res.text) return [];
  try {
    return parseJioSaavnSearchResults(res.text);
  } catch {
    return [];
  }
}

export async function fallbackResolveSongAudio(params: {
  title: string;
  artist?: string;
  album?: string;
  forceRefresh?: boolean;
}): Promise<{
  found: boolean;
  playbackType?: 'jiosaavn-aac';
  streamUrl?: string;
  durationSec?: number | null;
  audioFormat?: string;
  artwork?: string | null;
}> {
  const cleanTitle =
    cleanJioSaavnTitle(params.title) ||
    cleanSpotifyTrackTitle(params.title).trim() ||
    params.title.trim();
  const primaryArtist = extractPrimaryArtist(params.artist);
  const fullArtist = params.artist?.trim() ?? '';

  if (!cleanTitle || !isNativeMobileRuntime()) {
    return { found: false };
  }

  const cacheKey = `${cleanTitle.toLowerCase()}::${primaryArtist.toLowerCase()}`;
  if (!params.forceRefresh) {
    const cached = MEMORY_JIOSAAVN_AUDIO_CACHE.get(cacheKey);
    if (cached) return cached;
  }

  const candidateMap = new Map<string, JioSaavnSearchCandidate>();
  const addCandidates = (items: JioSaavnSearchCandidate[]) => {
    for (const c of items) {
      if (!candidateMap.has(c.id)) candidateMap.set(c.id, c);
    }
  };

  const scoreAll = () =>
    Array.from(candidateMap.values())
      .map((cand) => ({
        cand,
        score: scoreJioSaavnSearchCandidate(cand, cleanTitle, fullArtist || primaryArtist, params.album),
      }))
      .filter((entry) => entry.score >= 70)
      .sort((a, b) => b.score - a.score);

  const queries: string[] = [];
  if (primaryArtist && !cleanTitle.toLowerCase().includes(primaryArtist.toLowerCase())) {
    queries.push(`${cleanTitle} ${primaryArtist}`);
  }
  queries.push(cleanTitle);

  let ranked: Array<{ cand: JioSaavnSearchCandidate; score: number }> = [];
  for (const q of queries) {
    addCandidates(await searchJioSaavnRawCandidates(q));
    ranked = scoreAll();
    if (ranked.length > 0) break;
  }

  if (ranked.length === 0 && !isGenericPlaylistAlbum(params.album)) {
    const cleanAlbum = cleanJioSaavnTitle(params.album!);
    if (cleanAlbum && !cleanTitle.toLowerCase().includes(cleanAlbum.toLowerCase())) {
      addCandidates(await searchJioSaavnRawCandidates(`${cleanTitle} ${cleanAlbum}`));
      ranked = scoreAll();
    }
  }

  for (const entry of ranked.slice(0, 3)) {
    const urls = decryptJioSaavnStreamUrls(entry.cand.encryptedMediaUrl, entry.cand.is320kbps);
    const chosen = [
      { url: urls.veryHighQuality, format: '320 kbps AAC' },
      { url: urls.highQuality, format: '160 kbps AAC' },
      { url: urls.mediumQuality, format: '96 kbps AAC' },
    ].find((q) => Boolean(q.url) && isAllowedJioSaavnCdnUrl(q.url));

    if (chosen) {
      const resolved = {
        found: true,
        playbackType: 'jiosaavn-aac' as const,
        streamUrl: chosen.url,
        durationSec: entry.cand.durationSec,
        audioFormat: chosen.format,
        artwork: entry.cand.artwork || null,
      };
      MEMORY_JIOSAAVN_AUDIO_CACHE.set(cacheKey, resolved);
      return resolved;
    }
  }

  const miss = { found: false };
  MEMORY_JIOSAAVN_AUDIO_CACHE.set(cacheKey, miss);
  return miss;
}

export async function fallbackResolvePlaylistBatch(
  songs: Array<{ id: string; title: string; artist?: string; album?: string }>
): Promise<
  Record<
    string,
    {
      found: boolean;
      playbackType?: 'jiosaavn-aac';
      streamUrl?: string;
      durationSec?: number | null;
      audioFormat?: string;
      artwork?: string | null;
    }
  >
> {
  if (!isNativeMobileRuntime() || songs.length === 0) return {};
  const out: Record<string, Awaited<ReturnType<typeof fallbackResolveSongAudio>>> = {};
  const batch = songs.slice(0, 15);
  for (let i = 0; i < batch.length; i += 3) {
    const slice = batch.slice(i, i + 3);
    const settled = await Promise.all(
      slice.map(async (s) => ({
        id: s.id,
        res: await fallbackResolveSongAudio({
          title: s.title,
          artist: s.artist,
          album: s.album,
        }),
      }))
    );
    for (const item of settled) {
      out[item.id] = item.res;
    }
  }
  return out;
}

export async function fallbackSearchTamilSongs(query: string, limit = 24): Promise<Song[]> {
  const clean = query.trim();
  if (!clean) return [];
  const qLower = clean.toLowerCase();

  const localPool = await getLiveOrCuratedPool(false);
  const localMatches = localPool.filter((s) =>
    `${s.title} ${s.artist} ${s.album} ${s.composer} ${s.mood}`.toLowerCase().includes(qLower)
  );

  const liveMatches: Song[] = [];

  if (isNativeMobileRuntime()) {
    const jioCands = await searchJioSaavnRawCandidates(clean);
    for (const c of jioCands) {
      if (c.language && c.language.trim().toLowerCase() !== 'tamil') continue;
      if (c.durationSec !== null && c.durationSec < 45) continue;
      const urls = decryptJioSaavnStreamUrls(c.encryptedMediaUrl, c.is320kbps);
      const streamUrl = urls.veryHighQuality || urls.highQuality || urls.mediumQuality;
      const audioFormat = urls.veryHighQuality
        ? '320 kbps AAC'
        : urls.highQuality
          ? '160 kbps AAC'
          : '96 kbps AAC';
      const validStream = streamUrl && isAllowedJioSaavnCdnUrl(streamUrl) ? streamUrl : '';
      const composer = extractPrimaryArtist(c.music || c.artists) || 'Tamil Artist';
      liveMatches.push({
        id: `js_${c.id}`,
        title: c.title,
        artist: c.artists || c.music || 'Tamil Artist',
        album: c.album || 'Tamil Cinema',
        composer,
        year: '2024',
        durationSec: c.durationSec ?? 210,
        language: 'tamil',
        mood: classifyTamilMood({ title: c.title, album: c.album, artist: c.artists, composer }),
        imageUrl: c.artwork || '',
        streamUrl: validStream,
        sourceType: validStream ? 'jiosaavn-aac' : 'spotify-catalog',
        sourceLabel: validStream ? 'High Quality Audio' : 'Full Track Ready',
        bitrateLabel: validStream ? audioFormat : undefined,
        isPreview: false,
      });
    }
  }

  let combined = deduplicateSongs([...liveMatches, ...localMatches]);

  if (combined.length < 6) {
    const tokens = qLower.split(/\s+/).filter((t) => t.length >= 3);
    if (tokens.length > 0) {
      const partial = localPool.filter((s) => {
        const hay = `${s.title} ${s.artist} ${s.album} ${s.composer}`.toLowerCase();
        return tokens.some((tok) => hay.includes(tok));
      });
      combined = deduplicateSongs([...combined, ...partial]);
    }
  }

  return combined.slice(0, limit);
}

export async function fallbackLoadSpotifyDirectoryPlaylist(dirId: string): Promise<Playlist | null> {
  const item = SPOTIFY_TAMIL_DIRECTORY.find((d) => d.id === dirId);
  if (!item) return null;

  if (typeof window !== 'undefined') {
    try {
      const raw = window.localStorage.getItem(`${FALLBACK_DIR_CACHE_KEY}_${dirId}`);
      if (raw) {
        const parsed = JSON.parse(raw) as { expiresAt?: number; playlist?: Playlist };
        if (parsed.expiresAt && parsed.expiresAt > Date.now() && parsed.playlist?.songs?.length) {
          return parsed.playlist;
        }
      }
    } catch {
      // Ignore cache error
    }
  }

  let songs: Song[] = [];
  let resolvedCover = item.coverUrl;

  const extracted = await fetchLiveSpotifyEmbedClient(item.spotifyPlaylistId);
  if (extracted && extracted.tracks.length > 0) {
    if (extracted.coverUrl) resolvedCover = extracted.coverUrl;
    const inferredYear = inferYearFromPlaylistName(item.name);
    songs = deduplicateSongs(
      extracted.tracks.slice(0, 100).map((t, idx) =>
        buildFallbackSpotifySong({
          title: t.title,
          artist: t.artist,
          album: item.name,
          year: inferredYear,
          durationSec: t.durationSec,
          imageUrl: resolvedCover || '',
          spotifyTrackId: t.spotifyTrackId,
          index: idx,
          prefix: item.id,
        })
      )
    );
  }

  if (songs.length === 0) {
    songs = await fallbackSearchTamilSongs(item.searchQuery, 30);
  }
  if (songs.length === 0) {
    songs = FALLBACK_SPOTIFY_TAMIL_TRACKS.slice(0, 20);
  }

  const playlist: Playlist = {
    id: item.id,
    name: item.name,
    description: item.description,
    coverUrl: resolvedCover || songs[0]?.imageUrl,
    accentColor: item.accentColor,
    isAuto: false,
    isSpotifyMatched: true,
    spotifyPlaylistId: item.spotifyPlaylistId,
    spotifyUrl: `https://open.spotify.com/playlist/${item.spotifyPlaylistId}`,
    sourceNote: `${songs.length} tracks · Spotify Tamil Catalog`,
    songs,
    createdAt: new Date().toISOString(),
  };

  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(
        `${FALLBACK_DIR_CACHE_KEY}_${dirId}`,
        JSON.stringify({ expiresAt: Date.now() + CACHE_TTL_MS, playlist })
      );
    } catch {
      // Ignore quota errors
    }
  }

  return playlist;
}

export async function fallbackSearchPublicSpotifyPlaylists(
  query: string
): Promise<SpotifySearchResult[]> {
  const clean = query.trim().toLowerCase();
  if (!clean) return [];
  return SPOTIFY_TAMIL_DIRECTORY.filter((item) =>
    `${item.name} ${item.description} ${item.category}`.toLowerCase().includes(clean)
  )
    .slice(0, 16)
    .map((item) => ({
      spotifyId: item.spotifyPlaylistId,
      name: item.name,
      coverUrl: item.coverUrl || '',
      spotifyUrl: `https://open.spotify.com/playlist/${item.spotifyPlaylistId}`,
      source: 'directory' as const,
    }));
}

export async function fallbackMatchSpotifyPlaylist(input: string): Promise<{
  playlist: Playlist;
  matchedCount: number;
  totalExtracted: number;
}> {
  const trimmed = input.trim();
  const spotifyId = parseSpotifyPlaylistId(trimmed);

  if (spotifyId) {
    const extracted = await fetchLiveSpotifyEmbedClient(spotifyId);
    if (extracted && extracted.tracks.length > 0) {
      const inferredYear = inferYearFromPlaylistName(extracted.name);
      const songs = deduplicateSongs(
        extracted.tracks.slice(0, 100).map((t, idx) =>
          buildFallbackSpotifySong({
            title: t.title,
            artist: t.artist,
            album: extracted.name,
            year: inferredYear,
            durationSec: t.durationSec,
            imageUrl: extracted.coverUrl || '',
            spotifyTrackId: t.spotifyTrackId,
            index: idx,
            prefix: spotifyId,
          })
        )
      );
      return {
        playlist: {
          id: `sp-matched-${spotifyId}-${Date.now()}`,
          name: extracted.name,
          description: `${songs.length} Tamil tracks · Spotify Tamil Playlist`,
          coverUrl: extracted.coverUrl,
          accentColor: '#1DB954',
          isAuto: false,
          isSpotifyMatched: true,
          spotifyPlaylistId: spotifyId,
          spotifyUrl: `https://open.spotify.com/playlist/${spotifyId}`,
          sourceNote: `${songs.length} tracks · Spotify Tamil Catalog`,
          songs,
          createdAt: new Date().toISOString(),
        },
        matchedCount: songs.length,
        totalExtracted: extracted.tracks.length,
      };
    }
  }

  const dirMatch = SPOTIFY_TAMIL_DIRECTORY.find(
    (d) =>
      d.name.toLowerCase().includes(trimmed.toLowerCase()) ||
      trimmed.toLowerCase().includes(d.name.toLowerCase())
  );
  if (dirMatch) {
    const loaded = await fallbackLoadSpotifyDirectoryPlaylist(dirMatch.id);
    if (loaded) {
      return {
        playlist: { ...loaded, id: `sp-matched-${Date.now()}` },
        matchedCount: loaded.songs.length,
        totalExtracted: loaded.songs.length,
      };
    }
  }

  const songs = await fallbackSearchTamilSongs(trimmed, 30);
  const finalSongs = songs.length > 0 ? songs : FALLBACK_SPOTIFY_TAMIL_TRACKS.slice(0, 20);
  return {
    playlist: {
      id: `sp-name-${Date.now()}`,
      name: `${trimmed} · Spotify Tamil Mix`,
      description: `Curated Tamil tracks for "${trimmed}".`,
      coverUrl: finalSongs[0]?.imageUrl,
      accentColor: '#1DB954',
      isAuto: false,
      isSpotifyMatched: true,
      sourceNote: `Tamil mix for "${trimmed}"`,
      songs: finalSongs,
      createdAt: new Date().toISOString(),
    },
    matchedCount: finalSongs.length,
    totalExtracted: finalSongs.length,
  };
}

export async function fallbackGetArtistProfile(artistName: string): Promise<{
  name: string;
  tracks: Song[];
  albums: Array<{ name: string; year: string; imageUrl: string; trackCount: number }>;
}> {
  const cleanName = artistName.trim() || 'Anirudh Ravichander';
  const tracks = await fallbackSearchTamilSongs(cleanName, 30);
  const finalTracks =
    tracks.length > 0 ? tracks : FALLBACK_SPOTIFY_TAMIL_TRACKS.slice(0, 15);

  const albumMap = new Map<
    string,
    { name: string; year: string; imageUrl: string; trackCount: number }
  >();
  for (const t of finalTracks) {
    const key = t.album.toLowerCase();
    const existing = albumMap.get(key);
    if (!existing) {
      albumMap.set(key, {
        name: t.album,
        year: t.year,
        imageUrl: t.imageUrl,
        trackCount: 1,
      });
    } else {
      existing.trackCount += 1;
    }
  }

  return {
    name: cleanName,
    tracks: finalTracks,
    albums: Array.from(albumMap.values()).slice(0, 8),
  };
}

export async function fallbackGenerateAutoPlaylist(params: {
  name?: string;
  mood?: AutoPlaylistRule['mood'];
  composer?: string;
  era?: AutoPlaylistRule['era'];
  query?: string;
  limit?: number;
}): Promise<Playlist> {
  const searchTerms = [params.query, params.composer].filter(Boolean).join(' ').trim();
  const [liveResults, pool] = await Promise.all([
    searchTerms ? fallbackSearchTamilSongs(searchTerms, 35) : Promise.resolve([]),
    getLiveOrCuratedPool(false),
  ]);

  const combined = deduplicateSongs([...liveResults, ...pool]);
  const composerLabel = params.composer?.trim() || 'All Composers';
  const moodLabel = params.mood && params.mood !== 'all' ? params.mood : 'All Moods';
  const rule: AutoPlaylistRule = {
    mood: params.mood ?? 'all',
    composer: params.composer?.trim() || undefined,
    era: params.era ?? 'all',
    query: params.query?.trim() || undefined,
    limit: params.limit ?? 25,
  };

  let playlist = buildAutoPlaylist(
    {
      id: `custom-auto-${Date.now()}`,
      name: params.name?.trim() || `${composerLabel} · ${moodLabel} Tamil Mix`,
      description: `Curated Tamil playlist (${composerLabel}, ${moodLabel}${params.era && params.era !== 'all' ? `, ${params.era}` : ''}).`,
      accentColor: '#1DB954',
      rule,
    },
    combined
  );

  if (playlist.songs.length === 0) {
    playlist = {
      ...playlist,
      songs: (liveResults.length > 0 ? liveResults : combined).slice(0, rule.limit ?? 25),
    };
  }

  return playlist;
}
