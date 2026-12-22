import type { Playlist, Song } from '../types/music.ts';
import { deduplicateSongs, isGenericPlaylistArtwork } from './tamilPlaylistEngine.ts';

export interface VisitedSpotifyPlaylistInput {
  id: string;
  spotifyId: string;
  name: string;
  description?: string;
  category: string;
  coverUrl?: string;
  accentColor?: string;
  spotifyUrl: string;
  songs: Song[];
}

export function getLocalDateKey(date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function formatReadableDateLabel(dateKey: string): string {
  const match = dateKey.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return dateKey;
  const parsed = new Date(
    Number.parseInt(match[1], 10),
    Number.parseInt(match[2], 10) - 1,
    Number.parseInt(match[3], 10)
  );
  if (Number.isNaN(parsed.getTime())) return dateKey;
  return parsed.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
  });
}

export function hashSeed(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function createMulberry32(seed: number): () => number {
  let t = seed >>> 0;
  return () => {
    t += 0x6d2b79f5;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

export function seededShuffle<T>(items: readonly T[], seedInput: string): T[] {
  const copy = [...items];
  const rand = createMulberry32(hashSeed(seedInput));
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rand() * (i + 1));
    const tmp = copy[i]!;
    copy[i] = copy[j]!;
    copy[j] = tmp;
  }
  return copy;
}

export function scoreTamilTrackFreshness(song: Song): number {
  let score = 0;
  const yearNum = Number.parseInt(song.year || '0', 10);
  if (yearNum >= 2026) score += 60;
  else if (yearNum === 2025) score += 48;
  else if (yearNum >= 2023) score += 28;
  else if (yearNum >= 2021) score += 16;

  const albumAndSource = `${song.album} ${song.sourceLabel} ${song.title}`.toLowerCase();
  if (/latest tamil|new songs|new music|2026/.test(albumAndSource)) score += 36;
  if (/trending now|hot hits|radar tamil|viral/.test(albumAndSource)) score += 28;
  if (/latest love|latest dance|indie|rap 91/.test(albumAndSource)) score += 22;
  if (/2025/.test(albumAndSource)) score += 15;
  if (song.streamUrl) score += 10;
  if (song.spotifyTrackId) score += 6;
  return score;
}

function rankAndPickTracks(
  primaryCandidates: Song[],
  fallbackPool: Song[],
  limit: number,
  seed: string
): Song[] {
  const dedupPrimary = deduplicateSongs(primaryCandidates.filter((s) => s.language === 'tamil'));
  const dedupFallback = deduplicateSongs(fallbackPool.filter((s) => s.language === 'tamil'));

  // Preserve top relevance slightly while rotating daily with seededShuffle in bands
  const head = seededShuffle(dedupPrimary.slice(0, Math.min(dedupPrimary.length, 16)), `${seed}-head`);
  const tail = seededShuffle(dedupPrimary.slice(Math.min(dedupPrimary.length, 16)), `${seed}-tail`);
  const combined = deduplicateSongs([...head, ...tail]);

  if (combined.length >= limit) {
    return combined.slice(0, limit);
  }

  const rotatedFallback = seededShuffle(dedupFallback, `${seed}-fb`);
  return deduplicateSongs([...combined, ...rotatedFallback]).slice(0, limit);
}

export function buildNewSongsPlaylist(params: {
  dateKey: string;
  freshSongs: Song[];
  visitedSourcesCount: number;
  refreshNonce?: string;
  nowIso?: string;
}): Playlist {
  const nowIso = params.nowIso || new Date().toISOString();
  const readableDate = formatReadableDateLabel(params.dateKey);
  const sorted = deduplicateSongs(params.freshSongs.filter((s) => s.language === 'tamil')).sort(
    (a, b) => scoreTamilTrackFreshness(b) - scoreTamilTrackFreshness(a)
  );

  // Keep the newest tracks at the top while gently mixing the top tier daily
  const spotlight = seededShuffle(
    sorted.slice(0, Math.min(12, sorted.length)),
    `${params.dateKey}:newsongs:${params.refreshNonce || '0'}`
  );
  const rest = sorted.slice(Math.min(12, sorted.length));
  const selectedSongs = deduplicateSongs([...spotlight, ...rest]).slice(0, 35);

  return {
    id: 'daily-new-songs-tamil',
    name: `New Tamil Songs · ${readableDate}`,
    description: `Auto-updated today from ${Math.max(1, params.visitedSourcesCount)} live Spotify Tamil new-release & trending playlists.`,
    coverUrl: selectedSongs.find((s) => s.imageUrl)?.imageUrl,
    accentColor: '#1DB954',
    isAuto: true,
    isDailyMix: true,
    dailyDateKey: params.dateKey,
    badgeLabel: 'New Songs Today',
    updatedAt: nowIso,
    sourceNote: `Spotify Live Sync · ${params.dateKey}`,
    autoRule: { mood: 'all', era: 'latest', limit: 35 },
    songs: selectedSongs,
    createdAt: nowIso,
  };
}

export function buildUpdatedSpotifyPlaylists(params: {
  dateKey: string;
  visitedSources: VisitedSpotifyPlaylistInput[];
  nowIso?: string;
}): Playlist[] {
  const nowIso = params.nowIso || new Date().toISOString();
  const seenSpotifyIds = new Set<string>();
  const playlists: Playlist[] = [];

  for (const src of params.visitedSources) {
    if (!src.spotifyId || seenSpotifyIds.has(src.spotifyId)) continue;
    const cleanSongs = deduplicateSongs(src.songs.filter((s) => s.language === 'tamil')).slice(0, 50);
    if (cleanSongs.length === 0) continue;
    seenSpotifyIds.add(src.spotifyId);

    playlists.push({
      id: `daily-sp-${src.spotifyId}`,
      name: src.name,
      description:
        src.description ||
        `Synced live from Spotify (${src.category}) on ${formatReadableDateLabel(params.dateKey)}.`,
      coverUrl: src.coverUrl || cleanSongs.find((s) => s.imageUrl)?.imageUrl,
      accentColor: src.accentColor || '#1DB954',
      isAuto: true,
      isDailyMix: true,
      isSpotifyMatched: true,
      dailyDateKey: params.dateKey,
      badgeLabel: src.category === 'Live Search' ? 'Spotify Updated' : 'Spotify Live',
      updatedAt: nowIso,
      spotifyPlaylistId: src.spotifyId,
      spotifyUrl: src.spotifyUrl,
      sourceNote: `Visited Spotify · ${cleanSongs.length} tracks`,
      songs: cleanSongs,
      createdAt: nowIso,
    });
  }

  return playlists;
}

export function buildDailyAutoMixes(params: {
  dateKey: string;
  freshPool: Song[];
  catalogPool: Song[];
  refreshNonce?: string;
  nowIso?: string;
}): Playlist[] {
  const nowIso = params.nowIso || new Date().toISOString();
  const readableDate = formatReadableDateLabel(params.dateKey);
  const nonce = params.refreshNonce || '0';
  const fullPool = deduplicateSongs([...params.freshPool, ...params.catalogPool]).filter(
    (s) => s.language === 'tamil'
  );

  const freshOrdered = deduplicateSongs(params.freshPool).sort(
    (a, b) => scoreTamilTrackFreshness(b) - scoreTamilTrackFreshness(a)
  );

  const mix1Songs = rankAndPickTracks(
    freshOrdered,
    fullPool,
    30,
    `${params.dateKey}:mix1:${nonce}`
  );

  const mix2Candidates = fullPool.filter((s) => {
    const hay = `${s.title} ${s.artist} ${s.composer} ${s.album}`.toLowerCase();
    return (
      s.mood === 'kuthu' ||
      s.mood === 'mass' ||
      /(anirudh|sai abhyankkar|hiphop tamizha|thaman|kuthu|dance|workout|cream)/.test(hay)
    );
  });
  const mix2Songs = rankAndPickTracks(
    mix2Candidates,
    fullPool,
    28,
    `${params.dateKey}:mix2:${nonce}`
  );

  const mix3Candidates = fullPool.filter((s) => {
    const hay = `${s.title} ${s.artist} ${s.composer} ${s.album}`.toLowerCase();
    return (
      s.mood === 'melody' ||
      s.mood === 'romantic' ||
      /(love|romance|rahman|yuvan|harris|pradeep|sid sriram|melody)/.test(hay)
    );
  });
  const mix3Songs = rankAndPickTracks(
    mix3Candidates,
    fullPool,
    28,
    `${params.dateKey}:mix3:${nonce}`
  );

  const mix4Candidates = fullPool.filter((s) => {
    const hay = `${s.title} ${s.artist} ${s.composer} ${s.album}`.toLowerCase();
    return /(indie|radar|rap|hip|paal dabba|asan|santhosh|sai|viral|trending)/.test(hay);
  });
  const mix4Songs = rankAndPickTracks(
    mix4Candidates.length >= 8 ? mix4Candidates : freshOrdered,
    fullPool,
    26,
    `${params.dateKey}:mix4:${nonce}`
  );

  const mix5Candidates = fullPool.filter((s) => {
    const y = Number.parseInt(s.year || '0', 10);
    const hay = `${s.title} ${s.artist} ${s.composer} ${s.album}`.toLowerCase();
    return (
      (y > 0 && y <= 2012) ||
      s.mood === 'retro' ||
      /(ilaiyaraaja|raaja|2000s|90s|80s|spb|yuvan|harris|deva)/.test(hay)
    );
  });
  const mix5Songs = rankAndPickTracks(
    mix5Candidates,
    fullPool,
    26,
    `${params.dateKey}:mix5:${nonce}`
  );

  const mix6Candidates = fullPool.filter((s) => {
    const hay = `${s.title} ${s.artist} ${s.composer} ${s.album}`.toLowerCase();
    return (
      s.mood === 'melody' ||
      /(chill|lofi|1 am|midnight|sad|acoustic|unplugged|rain|night)/.test(hay)
    );
  });
  const mix6Songs = rankAndPickTracks(
    mix6Candidates,
    fullPool,
    26,
    `${params.dateKey}:mix6:${nonce}`
  );

  const mixes: Playlist[] = [
    {
      id: 'daily-auto-mix-1',
      name: 'Daily Mix 1 · Fresh Kollywood',
      description: `Today's ${readableDate} blend of newly released Tamil songs and trending Spotify chartbusters.`,
      coverUrl: mix1Songs.find((s) => s.imageUrl)?.imageUrl,
      accentColor: '#1DB954',
      isAuto: true,
      isDailyMix: true,
      dailyDateKey: params.dateKey,
      badgeLabel: 'Daily Mix 01',
      updatedAt: nowIso,
      autoRule: { mood: 'all', era: 'latest', limit: 30 },
      songs: mix1Songs,
      createdAt: nowIso,
    },
    {
      id: 'daily-auto-mix-2',
      name: 'Daily Mix 2 · Mass & Kuthu',
      description: `High-energy daily Tamil mix with Anirudh, Sai Abhyankkar, theatre BGMs & dance beats.`,
      coverUrl: mix2Songs.find((s) => s.imageUrl)?.imageUrl,
      accentColor: '#F59E0B',
      isAuto: true,
      isDailyMix: true,
      dailyDateKey: params.dateKey,
      badgeLabel: 'Daily Mix 02',
      updatedAt: nowIso,
      autoRule: { mood: 'kuthu', era: 'all', limit: 28 },
      songs: mix2Songs,
      createdAt: nowIso,
    },
    {
      id: 'daily-auto-mix-3',
      name: 'Daily Mix 3 · Breeze & Romance',
      description: `Fresh Tamil love songs mixed with A.R. Rahman, Harris Jayaraj & Yuvan soulful duets.`,
      coverUrl: mix3Songs.find((s) => s.imageUrl)?.imageUrl,
      accentColor: '#EC4899',
      isAuto: true,
      isDailyMix: true,
      dailyDateKey: params.dateKey,
      badgeLabel: 'Daily Mix 03',
      updatedAt: nowIso,
      autoRule: { mood: 'romantic', era: 'all', limit: 28 },
      songs: mix3Songs,
      createdAt: nowIso,
    },
    {
      id: 'daily-auto-mix-4',
      name: 'Daily Mix 4 · Indie, Rap & Viral',
      description: `Breakthrough RADAR Tamil, Chennai hip-hop & viral social Tamil releases updated for ${readableDate}.`,
      coverUrl: mix4Songs.find((s) => s.imageUrl)?.imageUrl,
      accentColor: '#06B6D4',
      isAuto: true,
      isDailyMix: true,
      dailyDateKey: params.dateKey,
      badgeLabel: 'Daily Mix 04',
      updatedAt: nowIso,
      autoRule: { mood: 'all', era: 'latest', limit: 26 },
      songs: mix4Songs,
      createdAt: nowIso,
    },
    {
      id: 'daily-auto-mix-5',
      name: 'Daily Mix 5 · Golden Era Rewind',
      description: `Daily curated rewind of Ilaiyaraaja, 90s SPB/Rahman gems & 2000s cassette classics.`,
      coverUrl: mix5Songs.find((s) => s.imageUrl)?.imageUrl,
      accentColor: '#EAB308',
      isAuto: true,
      isDailyMix: true,
      dailyDateKey: params.dateKey,
      badgeLabel: 'Daily Mix 05',
      updatedAt: nowIso,
      autoRule: { mood: 'retro', era: '2000s', limit: 26 },
      songs: mix5Songs,
      createdAt: nowIso,
    },
    {
      id: 'daily-auto-mix-6',
      name: 'Daily Mix 6 · Night Chill & LoFi',
      description: `Midnight headphones Tamil soundtrack featuring Kolly Chill Out, 1 AM feels & acoustic vibes.`,
      coverUrl: mix6Songs.find((s) => s.imageUrl)?.imageUrl,
      accentColor: '#6366F1',
      isAuto: true,
      isDailyMix: true,
      dailyDateKey: params.dateKey,
      badgeLabel: 'Daily Mix 06',
      updatedAt: nowIso,
      autoRule: { mood: 'melody', era: 'all', limit: 26 },
      songs: mix6Songs,
      createdAt: nowIso,
    },
  ];

  return assignDistinctPlaylistCovers(mixes);
}

export function assignDistinctPlaylistCovers(playlists: Playlist[]): Playlist[] {
  const usedCovers = new Set<string>();
  return playlists.map((pl) => {
    if (!pl.isDailyMix || pl.isSpotifyMatched) {
      if (pl.coverUrl) {
        usedCovers.add(pl.coverUrl);
      }
      return pl;
    }

    const candidates = pl.songs
      .map((s) => s.imageUrl)
      .filter((url): url is string => Boolean(url && url.trim().length > 0));

    const preferredUnique =
      candidates.find((url) => !isGenericPlaylistArtwork(url) && !usedCovers.has(url)) ||
      candidates.find((url) => !usedCovers.has(url)) ||
      (pl.coverUrl && !isGenericPlaylistArtwork(pl.coverUrl) && !usedCovers.has(pl.coverUrl)
        ? pl.coverUrl
        : undefined) ||
      candidates[0] ||
      pl.coverUrl;

    if (preferredUnique) {
      usedCovers.add(preferredUnique);
      return { ...pl, coverUrl: preferredUnique };
    }
    return pl;
  });
}
