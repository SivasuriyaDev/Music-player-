import { createRequire } from 'module';
import type { SpotifyUrlInfoModule } from 'spotify-url-info';
import type { AutoPlaylistRule, Playlist, Song, SpotifyDirectoryItem, SpotifySearchResult } from '../types/music.ts';
import {
  AUTO_PLAYLIST_DEFINITIONS,
  FALLBACK_SPOTIFY_TAMIL_TRACKS,
  SPOTIFY_TAMIL_DIRECTORY,
} from '../catalog/tamilCatalogData.ts';
import {
  buildAutoPlaylist,
  classifyTamilMood,
  decodeHtmlEntities,
  deduplicateSongs,
  extractSpotifyEmbedFromHtml,
  extractSpotifyTrackId,
} from '../utils/tamilPlaylistEngine.ts';

const require = createRequire(import.meta.url);
const createSpotifyUrlInfo = require('spotify-url-info') as SpotifyUrlInfoModule;

const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const { getData: getSpotifyData } = createSpotifyUrlInfo(fetch);

const DIRECTORY_PLAYLIST_CACHE = new Map<string, { playlist: Playlist; expiresAt: number }>();
const SPOTIFY_SEARCH_CACHE = new Map<string, { results: SpotifySearchResult[]; expiresAt: number }>();
let AUTO_PLAYLISTS_CACHE: { playlists: Playlist[]; expiresAt: number } | null = null;
let LIVE_SPOTIFY_POOL_CACHE: { songs: Song[]; expiresAt: number } | null = null;

export function buildSpotifySongRecord(params: {
  title: string;
  artist: string;
  album: string;
  composer?: string;
  year?: string;
  durationSec?: number;
  imageUrl?: string;
  spotifyTrackId?: string;
  index: number;
  fallbackPrefix: string;
}): Song {
  const title = decodeHtmlEntities(params.title).trim();
  const artist = decodeHtmlEntities(params.artist || 'Tamil Artist').trim();
  const album = decodeHtmlEntities(params.album || 'Spotify Tamil').trim();
  const composer = decodeHtmlEntities(params.composer || artist.split(',')[0] || artist).trim();
  const year = params.year || '';
  const trackId = params.spotifyTrackId;

  return {
    id: trackId ? `sp_${trackId}` : `sp_${params.fallbackPrefix}_${params.index}`,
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

export function inferYearFromPlaylistName(name: string): string {
  if (/2026|latest|new songs|new music|trending now|radar/i.test(name)) return '2026';
  if (/202[0-5]|hot hits/i.test(name)) return '2025';
  if (/2010s|10s/i.test(name)) return '2016';
  if (/2000s|00s/i.test(name)) return '2006';
  if (/1990s|90s|ilaiyaraaja/i.test(name)) return '1995';
  if (/1980s|80s/i.test(name)) return '1986';
  return '2024';
}

export async function fetchLiveSpotifyTamilPool(forceRefresh = false): Promise<Song[]> {
  if (!forceRefresh && LIVE_SPOTIFY_POOL_CACHE && LIVE_SPOTIFY_POOL_CACHE.expiresAt > Date.now()) {
    return LIVE_SPOTIFY_POOL_CACHE.songs;
  }

  const seedDirectoryIds = [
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
    'sp-tamil-party-time',
    'sp-tamil-romance',
  ];

  const loaded = await Promise.allSettled(
    seedDirectoryIds.map(async (dirId) => {
      const item = SPOTIFY_TAMIL_DIRECTORY.find((d) => d.id === dirId);
      if (!item) return [] as Song[];
      const extracted = await extractSpotifyPlaylistViaRepo(item.spotifyPlaylistId);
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

      return extracted.tracks.slice(0, 40).map((t, idx) =>
        buildSpotifySongRecord({
          title: t.title,
          artist: t.artist,
          album: item.name,
          composer: fallbackComposer || t.artist.split(',')[0],
          year: inferredYear,
          durationSec: t.durationSec,
          imageUrl: extracted.coverUrl || item.coverUrl || '',
          spotifyTrackId: t.spotifyTrackId,
          index: idx,
          fallbackPrefix: item.id,
        })
      );
    })
  );

  const pool: Song[] = [];
  for (const res of loaded) {
    if (res.status === 'fulfilled') {
      pool.push(...res.value);
    }
  }

  // Include any already-cached directory playlists for richer instant search coverage
  for (const entry of DIRECTORY_PLAYLIST_CACHE.values()) {
    if (entry.expiresAt > Date.now()) {
      pool.push(...entry.playlist.songs);
    }
  }

  const deduped = deduplicateSongs(pool.length > 0 ? pool : FALLBACK_SPOTIFY_TAMIL_TRACKS);
  LIVE_SPOTIFY_POOL_CACHE = {
    songs: deduped,
    expiresAt: Date.now() + 20 * 60 * 1000,
  };
  return deduped;
}

export async function searchTamilSongs(query: string, limit = 24): Promise<Song[]> {
  const cleanQuery = query.trim();
  if (!cleanQuery) return [];

  const qLower = cleanQuery.toLowerCase();
  const pool = await fetchLiveSpotifyTamilPool();

  // Direct match inside cached Official Spotify Tamil pool
  let matches = pool.filter((s) =>
    `${s.title} ${s.artist} ${s.album} ${s.composer} ${s.mood}`.toLowerCase().includes(qLower)
  );

  // If sparse, also pull tracks from a matching directory Spotify playlist dynamically
  if (matches.length < Math.min(10, limit)) {
    const dirHit = SPOTIFY_TAMIL_DIRECTORY.find((d) =>
      `${d.name} ${d.description} ${d.searchQuery}`.toLowerCase().includes(qLower)
    );
    if (dirHit) {
      const pl = await loadSpotifyDirectoryPlaylist(dirHit.id);
      if (pl) {
        matches = deduplicateSongs([...matches, ...pl.songs]);
      }
    }
  }

  // Partial word matching if exact phrase yielded few tracks
  if (matches.length < 6) {
    const tokens = qLower.split(/\s+/).filter((t) => t.length >= 3);
    if (tokens.length > 0) {
      const partial = pool.filter((s) => {
        const hay = `${s.title} ${s.artist} ${s.album} ${s.composer}`.toLowerCase();
        return tokens.some((tok) => hay.includes(tok));
      });
      matches = deduplicateSongs([...matches, ...partial]);
    }
  }

  return matches.slice(0, limit);
}

export async function getAutoPlaylists(forceRefresh = false): Promise<{
  playlists: Playlist[];
  featuredSongs: Song[];
}> {
  if (!forceRefresh && AUTO_PLAYLISTS_CACHE && AUTO_PLAYLISTS_CACHE.expiresAt > Date.now()) {
    return {
      playlists: AUTO_PLAYLISTS_CACHE.playlists,
      featuredSongs: AUTO_PLAYLISTS_CACHE.playlists.flatMap((p) => p.songs).slice(0, 24),
    };
  }

  const pool = await fetchLiveSpotifyTamilPool(forceRefresh);

  const playlists = AUTO_PLAYLIST_DEFINITIONS.map((def) => {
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

  AUTO_PLAYLISTS_CACHE = {
    playlists,
    expiresAt: Date.now() + 15 * 60 * 1000,
  };

  return {
    playlists,
    featuredSongs: deduplicateSongs(playlists.flatMap((p) => p.songs)).slice(0, 24),
  };
}

export async function generateCustomAutoPlaylist(params: {
  name?: string;
  mood?: AutoPlaylistRule['mood'];
  composer?: string;
  era?: AutoPlaylistRule['era'];
  query?: string;
  limit?: number;
}): Promise<Playlist> {
  const searchTerms = [params.query, params.composer].filter(Boolean).join(' ').trim();
  const [liveResults, pool] = await Promise.all([
    searchTerms ? searchTamilSongs(searchTerms, 40) : Promise.resolve([]),
    fetchLiveSpotifyTamilPool(),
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

  if (playlist.songs.length === 0 && liveResults.length > 0) {
    playlist = {
      ...playlist,
      songs: liveResults.slice(0, rule.limit ?? 25),
    };
  }

  return playlist;
}

export function getSpotifyTamilDirectory(): SpotifyDirectoryItem[] {
  return SPOTIFY_TAMIL_DIRECTORY;
}

export async function extractSpotifyPlaylistViaRepo(spotifyId: string): Promise<{
  name: string;
  coverUrl?: string;
  tracks: Array<{ title: string; artist: string; spotifyTrackId?: string; durationSec: number }>;
}> {
  const spotifyUrl = `https://open.spotify.com/playlist/${spotifyId}`;
  try {
    const data = (await getSpotifyData(spotifyUrl)) as {
      name?: string;
      title?: string;
      coverArt?: { sources?: Array<{ url?: string }> };
      trackList?: Array<{ uri?: string; title?: string; subtitle?: string; duration?: number }>;
    };
    const tracks = (data?.trackList ?? [])
      .map((t) => ({
        title: (t.title ?? '').replace(/\u00a0/g, ' ').trim(),
        artist: (t.subtitle ?? '').replace(/\u00a0/g, ' ').trim(),
        spotifyTrackId: extractSpotifyTrackId(t.uri),
        durationSec:
          typeof t.duration === 'number' && Number.isFinite(t.duration) && t.duration > 0
            ? Math.round(t.duration / 1000)
            : 210,
      }))
      .filter((t) => Boolean(t.title));
    if (tracks.length > 0) {
      return {
        name: (data.name || data.title || 'Spotify Tamil Playlist').replace(/\u00a0/g, ' ').trim(),
        coverUrl: data.coverArt?.sources?.[0]?.url,
        tracks,
      };
    }
  } catch {
    // Fall back to direct embed HTML parsing below
  }

  const embedUrl = `https://open.spotify.com/embed/playlist/${spotifyId}`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 9000);
  const res = await fetch(embedUrl, {
    headers: { 'User-Agent': USER_AGENT, Accept: 'text/html' },
    signal: controller.signal,
  });
  clearTimeout(timeout);
  if (!res.ok) {
    throw new Error('Could not read that Spotify playlist. Make sure it is a public playlist link.');
  }
  const html = await res.text();
  const extracted = extractSpotifyEmbedFromHtml(html);
  if (!extracted || extracted.tracks.length === 0) {
    throw new Error('No tracks found in that Spotify playlist link.');
  }
  return extracted;
}

export async function searchPublicSpotifyPlaylists(query: string): Promise<SpotifySearchResult[]> {
  const clean = query.trim();
  if (!clean) return [];

  const cacheKey = clean.toLowerCase();
  const cached = SPOTIFY_SEARCH_CACHE.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.results;
  }

  const results: SpotifySearchResult[] = [];
  const seenIds = new Set<string>();

  for (const item of SPOTIFY_TAMIL_DIRECTORY) {
    if (`${item.name} ${item.description} ${item.category}`.toLowerCase().includes(cacheKey)) {
      seenIds.add(item.spotifyPlaylistId);
      results.push({
        spotifyId: item.spotifyPlaylistId,
        name: item.name,
        coverUrl: item.coverUrl || '',
        spotifyUrl: `https://open.spotify.com/playlist/${item.spotifyPlaylistId}`,
        source: 'directory',
      });
    }
  }

  try {
    const searchPhrase = /tamil|kollywood/i.test(clean) ? clean : `${clean} tamil`;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 18000);
    const res = await fetch(
      `https://r.jina.ai/https://open.spotify.com/search/${encodeURIComponent(searchPhrase)}/playlists`,
      { headers: { 'User-Agent': USER_AGENT }, signal: controller.signal }
    );
    clearTimeout(timeout);
    if (res.ok) {
      const text = await res.text();
      const foundIds: string[] = [];
      for (const m of text.matchAll(/open\.spotify\.com\/playlist\/([a-zA-Z0-9]{22})/g)) {
        const id = m[1];
        if (!seenIds.has(id)) {
          seenIds.add(id);
          foundIds.push(id);
          if (foundIds.length >= 16) break;
        }
      }

      const oembedResults = await Promise.all(
        foundIds.map(async (id): Promise<SpotifySearchResult | null> => {
          try {
            const oe = await fetch(
              `https://open.spotify.com/oembed?url=${encodeURIComponent(`https://open.spotify.com/playlist/${id}`)}`
            );
            if (!oe.ok) return null;
            const oeRaw = (await oe.text()).trim();
            if (!oeRaw || oeRaw.startsWith('<')) return null;
            const d = JSON.parse(oeRaw) as { title?: string; thumbnail_url?: string };
            if (!d.title) return null;
            if (
              /\b(telugu|hindi|bollywood|malayalam|kannada|punjabi|bhojpuri|marathi|tollywood|mollywood)\b/i.test(
                d.title
              ) &&
              !/\btamil\b/i.test(d.title)
            ) {
              return null;
            }
            return {
              spotifyId: id,
              name: d.title,
              coverUrl: d.thumbnail_url || '',
              spotifyUrl: `https://open.spotify.com/playlist/${id}`,
              source: 'spotify-live',
            };
          } catch {
            return null;
          }
        })
      );

      for (const item of oembedResults) {
        if (item) results.push(item);
      }
    }
  } catch {
    // Return directory results on transient network error
  }

  const hasLiveResults = results.some((r) => r.source === 'spotify-live');
  SPOTIFY_SEARCH_CACHE.set(cacheKey, {
    results: results.slice(0, 16),
    expiresAt: Date.now() + (hasLiveResults ? 10 * 60 * 1000 : 30 * 1000),
  });

  return results.slice(0, 16);
}

export async function loadSpotifyDirectoryPlaylist(directoryId: string): Promise<Playlist | null> {
  const cached = DIRECTORY_PLAYLIST_CACHE.get(directoryId);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.playlist;
  }

  const item = SPOTIFY_TAMIL_DIRECTORY.find((d) => d.id === directoryId);
  if (!item) return null;

  let songs: Song[] = [];
  let resolvedCover = item.coverUrl;
  let sourceNote = 'Spotify Tamil Playlist';

  try {
    const extracted = await extractSpotifyPlaylistViaRepo(item.spotifyPlaylistId);
    if (extracted.coverUrl) resolvedCover = extracted.coverUrl;
    const inferredYear = inferYearFromPlaylistName(item.name);
    songs = deduplicateSongs(
      extracted.tracks.slice(0, 100).map((t, idx) =>
        buildSpotifySongRecord({
          title: t.title,
          artist: t.artist,
          album: item.name,
          year: inferredYear,
          durationSec: t.durationSec,
          imageUrl: resolvedCover || '',
          spotifyTrackId: t.spotifyTrackId,
          index: idx,
          fallbackPrefix: item.id,
        })
      )
    );
    sourceNote = `${songs.length} tracks · Spotify Tamil Catalog`;
  } catch {
    songs = await searchTamilSongs(item.searchQuery, 40);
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
    sourceNote,
    songs,
    createdAt: new Date().toISOString(),
  };

  DIRECTORY_PLAYLIST_CACHE.set(directoryId, {
    playlist,
    expiresAt: Date.now() + 20 * 60 * 1000,
  });

  return playlist;
}

export async function matchSpotifyPlaylistFromInput(input: string): Promise<{
  playlist: Playlist;
  matchedCount: number;
  totalExtracted: number;
  unmatchedTracks: Array<{ title: string; artist: string }>;
  mode: 'spotify-url' | 'playlist-name';
}> {
  const trimmed = input.trim();
  const { parseSpotifyPlaylistId } = await import('../utils/tamilPlaylistEngine');
  const spotifyId = parseSpotifyPlaylistId(trimmed);

  // Case 1: Spotify URL / URI / ID
  if (spotifyId) {
    const extracted = await extractSpotifyPlaylistViaRepo(spotifyId);
    const inferredYear = inferYearFromPlaylistName(extracted.name);
    const songs = deduplicateSongs(
      extracted.tracks.slice(0, 100).map((t, idx) =>
        buildSpotifySongRecord({
          title: t.title,
          artist: t.artist,
          album: extracted.name,
          year: inferredYear,
          durationSec: t.durationSec,
          imageUrl: extracted.coverUrl || '',
          spotifyTrackId: t.spotifyTrackId,
          index: idx,
          fallbackPrefix: spotifyId,
        })
      )
    );

    const playlist: Playlist = {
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
    };

    return {
      playlist,
      matchedCount: songs.length,
      totalExtracted: extracted.tracks.length,
      unmatchedTracks: [],
      mode: 'spotify-url',
    };
  }

  // Case 2: Playlist keyword -> directory or live Spotify search
  const dirMatch = SPOTIFY_TAMIL_DIRECTORY.find(
    (d) =>
      d.name.toLowerCase().includes(trimmed.toLowerCase()) ||
      trimmed.toLowerCase().includes(d.name.toLowerCase())
  );
  if (dirMatch) {
    const loaded = await loadSpotifyDirectoryPlaylist(dirMatch.id);
    if (loaded) {
      return {
        playlist: { ...loaded, id: `sp-matched-${Date.now()}` },
        matchedCount: loaded.songs.length,
        totalExtracted: loaded.songs.length,
        unmatchedTracks: [],
        mode: 'playlist-name',
      };
    }
  }

  const liveFound = await searchPublicSpotifyPlaylists(trimmed);
  const firstSpotify = liveFound[0];
  if (firstSpotify?.spotifyId) {
    try {
      const extracted = await extractSpotifyPlaylistViaRepo(firstSpotify.spotifyId);
      const inferredYear = inferYearFromPlaylistName(extracted.name || firstSpotify.name);
      const songs = deduplicateSongs(
        extracted.tracks.slice(0, 100).map((t, idx) =>
          buildSpotifySongRecord({
            title: t.title,
            artist: t.artist,
            album: extracted.name || firstSpotify.name,
            year: inferredYear,
            durationSec: t.durationSec,
            imageUrl: extracted.coverUrl || firstSpotify.coverUrl || '',
            spotifyTrackId: t.spotifyTrackId,
            index: idx,
            fallbackPrefix: firstSpotify.spotifyId,
          })
        )
      );
      if (songs.length > 0) {
        return {
          playlist: {
            id: `sp-matched-${firstSpotify.spotifyId}-${Date.now()}`,
            name: extracted.name || firstSpotify.name,
            description: `${songs.length} Tamil tracks · Spotify Tamil Playlist`,
            coverUrl: extracted.coverUrl || firstSpotify.coverUrl,
            accentColor: '#1DB954',
            isAuto: false,
            isSpotifyMatched: true,
            spotifyPlaylistId: firstSpotify.spotifyId,
            spotifyUrl: firstSpotify.spotifyUrl,
            sourceNote: `${songs.length} tracks · Spotify Tamil Catalog`,
            songs,
            createdAt: new Date().toISOString(),
          },
          matchedCount: songs.length,
          totalExtracted: extracted.tracks.length,
          unmatchedTracks: [],
          mode: 'playlist-name',
        };
      }
    } catch {
      // Fall back to Spotify pool search below
    }
  }

  const songs = await searchTamilSongs(trimmed, 40);
  return {
    playlist: {
      id: `sp-name-${Date.now()}`,
      name: `${trimmed} · Spotify Tamil Mix`,
      description: `Curated Tamil tracks for "${trimmed}" from Spotify Tamil playlists.`,
      coverUrl: songs[0]?.imageUrl,
      accentColor: '#1DB954',
      isAuto: false,
      isSpotifyMatched: true,
      sourceNote: `Spotify playlist search "${trimmed}"`,
      songs,
      createdAt: new Date().toISOString(),
    },
    matchedCount: songs.length,
    totalExtracted: songs.length,
    unmatchedTracks: [],
    mode: 'playlist-name',
  };
}

export async function getTamilArtistProfile(artistName: string): Promise<{
  name: string;
  tracks: Song[];
  albums: Array<{ name: string; year: string; imageUrl: string; trackCount: number }>;
}> {
  const cleanName = artistName.trim() || 'Anirudh Ravichander';
  const tracks = await searchTamilSongs(cleanName, 30);

  const albumMap = new Map<string, { name: string; year: string; imageUrl: string; trackCount: number }>();
  for (const t of tracks) {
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
    tracks,
    albums: Array.from(albumMap.values()).slice(0, 8),
  };
}


