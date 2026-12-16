import { createRequire } from 'module';
import type { SpotifyUrlInfoModule } from 'spotify-url-info';
import type { AutoPlaylistRule, Playlist, Song, SpotifyDirectoryItem, SpotifySearchResult } from '../types/music';
import {
  buildAutoPlaylist,
  classifyTamilMood,
  decodeHtmlEntities,
  deduplicateSongs,
  extractSpotifyEmbedFromHtml,
  extractSpotifyTrackId,
} from '../utils/tamilPlaylistEngine';

const require = createRequire(import.meta.url);
const createSpotifyUrlInfo = require('spotify-url-info') as SpotifyUrlInfoModule;

const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const { getData: getSpotifyData } = createSpotifyUrlInfo(fetch);

const DIRECTORY_PLAYLIST_CACHE = new Map<string, { playlist: Playlist; expiresAt: number }>();
const SPOTIFY_SEARCH_CACHE = new Map<string, { results: SpotifySearchResult[]; expiresAt: number }>();
let AUTO_PLAYLISTS_CACHE: { playlists: Playlist[]; expiresAt: number } | null = null;
let LIVE_SPOTIFY_POOL_CACHE: { songs: Song[]; expiresAt: number } | null = null;

function buildSpotifySongRecord(params: {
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

function inferYearFromPlaylistName(name: string): string {
  if (/202[0-6]|latest|hot hits|trending|new music/i.test(name)) return '2025';
  if (/2010s|10s/i.test(name)) return '2016';
  if (/2000s|00s/i.test(name)) return '2006';
  if (/1990s|90s|ilaiyaraaja/i.test(name)) return '1995';
  if (/1980s|80s/i.test(name)) return '1986';
  return '2024';
}

async function fetchLiveSpotifyTamilPool(forceRefresh = false): Promise<Song[]> {
  if (!forceRefresh && LIVE_SPOTIFY_POOL_CACHE && LIVE_SPOTIFY_POOL_CACHE.expiresAt > Date.now()) {
    return LIVE_SPOTIFY_POOL_CACHE.songs;
  }

  const seedDirectoryIds = [
    'sp-hot-hits-tamil',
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

  const definitions: Array<{
    id: string;
    name: string;
    description: string;
    coverUrl?: string;
    accentColor: string;
    spotifyPlaylistId?: string;
    rule: AutoPlaylistRule;
  }> = [
    {
      id: 'auto-anirudh-kuthu',
      name: 'Anirudh Mass & Kuthu Mix',
      description: 'Official Spotify Tamil high-energy hits, mass themes, and theatre bangers by Anirudh.',
      coverUrl: '/src/assets/images/tamil_kuthu_cover_1797350805877.jpg',
      accentColor: '#1DB954',
      spotifyPlaylistId: '37i9dQZF1DX6z20IXmBjWI',
      rule: { composer: 'Anirudh', mood: 'all', era: 'all', limit: 30 },
    },
    {
      id: 'auto-rahman-classics',
      name: 'A.R. Rahman Evergreen',
      description: 'Timeless Kollywood soundtracks and nocturnal melodies composed by Isai Puyal.',
      coverUrl: '/src/assets/images/tamil_rahman_cover_1797350806240.jpg',
      accentColor: '#D97706',
      spotifyPlaylistId: '37i9dQZF1DX0XUfTFmNBRM',
      rule: { composer: 'Rahman', mood: 'all', era: 'all', limit: 30 },
    },
    {
      id: 'auto-tamil-melodies',
      name: 'Late Night Tamil Melodies',
      description: 'Rainy-night acoustic ballads and soulful Tamil duets curated by mood.',
      coverUrl: '/src/assets/images/tamil_melody_cover_1797350805742.jpg',
      accentColor: '#0EA5E9',
      spotifyPlaylistId: '37i9dQZF1DX35oMQf8WvWv',
      rule: { mood: 'melody', era: 'all', limit: 30 },
    },
    {
      id: 'auto-2000s-retro',
      name: '2000s Yuvan & Harris Retro',
      description: 'Cassette-era Chennai nostalgia from Yuvan Shankar Raja and Harris Jayaraj.',
      coverUrl: 'https://i.scdn.co/image/ab67706f00000002b53efcbe5f20236adf7a0018',
      accentColor: '#EC4899',
      spotifyPlaylistId: '37i9dQZF1DWTnDuST8OorZ',
      rule: { era: '2000s', mood: 'all', limit: 28 },
    },
    {
      id: 'auto-trending-kollywood',
      name: 'Latest Kollywood Trending',
      description: 'Fresh Tamil chartbusters curated directly from Hot Hits Tamil.',
      coverUrl: '/src/assets/images/tamil_trending_hero_1797350806867.jpg',
      accentColor: '#10B981',
      spotifyPlaylistId: '37i9dQZF1DX1i3hvzHpcQV',
      rule: { era: 'latest', mood: 'all', limit: 32 },
    },
    {
      id: 'auto-ilaiyaraaja-gold',
      name: 'Isaignani Ilaiyaraaja Gold',
      description: 'Evergreen 80s and 90s Tamil cinema masterworks curated from Raaja classics.',
      coverUrl: 'https://pickasso.spotifycdn.com/image/ab67c0de0000deef/dt/v1/img/thisisv3/3m49WVMU4zCkaVEKb8kFW7/en',
      accentColor: '#EAB308',
      spotifyPlaylistId: '37i9dQZF1DZ06evO1WIxRk',
      rule: { composer: 'Ilaiyaraaja', mood: 'all', era: 'all', limit: 25 },
    },
    {
      id: 'auto-kollywood-kuthu-party',
      name: 'Tamil Party & Kuthu Energy',
      description: 'Non-stop Tamil celebration hits, dance numbers, and theatre bangers.',
      coverUrl: 'https://i.scdn.co/image/ab67706f00000002078a7ba93f9c18ee6e852ce6',
      accentColor: '#F43F5E',
      spotifyPlaylistId: '37i9dQZF1DX0nA91dV2ts4',
      rule: { mood: 'kuthu', era: 'all', limit: 28 },
    },
  ];

  const playlists = definitions.map((def) => {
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

const SPOTIFY_TAMIL_DIRECTORY: SpotifyDirectoryItem[] = [
  // === Trending ===
  {
    id: 'sp-hot-hits-tamil',
    name: 'Hot Hits Tamil',
    description: 'The biggest chart-topping Tamil hits streaming right now across Kollywood.',
    category: 'Trending',
    accentColor: '#1DB954',
    coverUrl: 'https://i.scdn.co/image/ab67706f000000023088e22bf5c76310f42aa673',
    spotifyPlaylistId: '37i9dQZF1DX1i3hvzHpcQV',
    searchQuery: 'tamil hit songs 2025 2026',
    estimatedTracks: 50,
    official: true,
  },
  {
    id: 'sp-latest-tamil',
    name: 'Latest Tamil',
    description: 'Brand new Kollywood soundtracks and fresh Tamil releases updated weekly.',
    category: 'Trending',
    accentColor: '#10B981',
    coverUrl: 'https://i.scdn.co/image/ab67706f0000000290b004320b1f85a9ce5ba931',
    spotifyPlaylistId: '37i9dQZF1DWVo4cdnikh7Z',
    searchQuery: 'latest tamil songs 2026',
    estimatedTracks: 100,
    official: true,
  },
  {
    id: 'sp-trending-now-tamil',
    name: 'Trending Now Tamil',
    description: 'Viral and rapidly rising Tamil releases across Chennai and Kollywood.',
    category: 'Trending',
    accentColor: '#22C55E',
    coverUrl: 'https://i.scdn.co/image/ab67706f00000002d6f7cc59110da5a7261db994',
    spotifyPlaylistId: '37i9dQZF1DX4Im4BTs2WMg',
    searchQuery: 'tamil trending 2026',
    estimatedTracks: 50,
    official: true,
  },
  {
    id: 'sp-radar-tamil-2026',
    name: 'Best of RADAR Tamil 2026',
    description: 'Breakthrough Tamil independent artists and new voices spotlighted by Spotify.',
    category: 'Trending',
    accentColor: '#14B8A6',
    coverUrl: 'https://i.scdn.co/image/ab67706f00000002ab6f95fde2ef29e40fcf52b1',
    spotifyPlaylistId: '37i9dQZF1DX50FeI1zgOSW',
    searchQuery: 'tamil indie 2026',
    estimatedTracks: 50,
    official: true,
  },
  {
    id: 'sp-tamil-indie',
    name: 'Tamil Indie',
    description: 'Independent Chennai pop, R&B, and original Tamil non-film releases.',
    category: 'Trending',
    accentColor: '#06B6D4',
    coverUrl: 'https://i.scdn.co/image/ab67706f00000002c159d6ca00342324b45e258a',
    spotifyPlaylistId: '37i9dQZF1DWVPZhZJQP9HE',
    searchQuery: 'tamil indie songs',
    estimatedTracks: 50,
    official: true,
  },
  {
    id: 'sp-rap-91-tamil',
    name: 'RAP 91 Tamil',
    description: 'Tamil hip-hop, Chennai rap cyphers, and street bars.',
    category: 'Trending',
    accentColor: '#F97316',
    coverUrl: 'https://i.scdn.co/image/ab67706f00000002503f8f594646910bb63d3c69',
    spotifyPlaylistId: '37i9dQZF1DXcZdJumtdMCZ',
    searchQuery: 'tamil rap hiphop',
    estimatedTracks: 97,
    official: true,
  },
  {
    id: 'sp-tamil-mix',
    name: 'Tamil Mix',
    description: 'Everyday Tamil favorites blending modern chartbusters and fan classics.',
    category: 'Trending',
    accentColor: '#3B82F6',
    coverUrl: 'https://pickasso.spotifycdn.com/image/ab67c0de0000deef/dt/v1/img/topic/tamil/5VVN3xZw1i2qihfITZlvCZ/en',
    spotifyPlaylistId: '37i9dQZF1EQqwtkirqV8T7',
    searchQuery: 'tamil hits mix',
    estimatedTracks: 50,
    official: true,
  },

  // === Romance & Chill ===
  {
    id: 'sp-tamil-romance',
    name: 'Tamil Romance',
    description: 'Soulful love duets and timeless romantic melodies from Tamil cinema.',
    category: 'Romance & Chill',
    accentColor: '#EC4899',
    coverUrl: 'https://i.scdn.co/image/ab67706f0000000277dd8b100d49f5a8fb296bcd',
    spotifyPlaylistId: '37i9dQZF1DWYfvJNWU1bKi',
    searchQuery: 'tamil love melody songs romantic',
    estimatedTracks: 75,
    official: true,
  },
  {
    id: 'sp-latest-love-tamil',
    name: 'Latest Love Tamil',
    description: 'New-age Tamil romantic ballads and breezy love singles.',
    category: 'Romance & Chill',
    accentColor: '#F43F5E',
    coverUrl: 'https://i.scdn.co/image/ab67706f00000002f0a954b883035b2a66656c77',
    spotifyPlaylistId: '37i9dQZF1DWWWpLwNv0bd2',
    searchQuery: 'latest tamil love songs',
    estimatedTracks: 50,
    official: true,
  },
  {
    id: 'sp-peppy-romance-tamil',
    name: 'Peppy Romance Tamil',
    description: 'Upbeat, feel-good Tamil love tracks to brighten your drive.',
    category: 'Romance & Chill',
    accentColor: '#FB7185',
    coverUrl: 'https://i.scdn.co/image/ab67706f00000002b65e5f319c4d1194f6f41f28',
    spotifyPlaylistId: '37i9dQZF1DXccgHpuP6BCs',
    searchQuery: 'peppy tamil love songs',
    estimatedTracks: 50,
    official: true,
  },
  {
    id: 'sp-kolly-chill-out',
    name: 'Kolly Chill Out',
    description: 'Laid-back Tamil acoustic, breezy vibes, and smooth evening melodies.',
    category: 'Romance & Chill',
    accentColor: '#06B6D4',
    coverUrl: 'https://i.scdn.co/image/ab67706f00000002a104a479668573d87cae38cb',
    spotifyPlaylistId: '37i9dQZF1DWZS4GhkDZq7c',
    searchQuery: 'tamil chill acoustic melody',
    estimatedTracks: 50,
    official: true,
  },
  {
    id: 'sp-lofi-vibe-tamil',
    name: 'LoFi Vibe Tamil',
    description: 'Dreamy late-night Tamil melodies and mellow chill mixes.',
    category: 'Romance & Chill',
    accentColor: '#6366F1',
    coverUrl: 'https://i.scdn.co/image/ab67706f0000000275444ab99d99ca4ff3052646',
    spotifyPlaylistId: '37i9dQZF1DWX5ZkTCLvHmi',
    searchQuery: 'lofi tamil songs',
    estimatedTracks: 75,
    official: true,
  },
  {
    id: 'sp-1am-feels-tamil',
    name: '1 AM Feels Tamil',
    description: 'Midnight headphones Tamil soundtrack for quiet nights.',
    category: 'Romance & Chill',
    accentColor: '#4F46E5',
    coverUrl: 'https://i.scdn.co/image/ab67706f00000002e8bc8993dad2302b78024082',
    spotifyPlaylistId: '37i9dQZF1DX0ZNoUFyfZDY',
    searchQuery: 'tamil midnight melody songs',
    estimatedTracks: 75,
    official: true,
  },
  {
    id: 'sp-sad-melodies-tamil',
    name: 'Sad Melodies Tamil',
    description: 'Heartbreak anthems and emotional Tamil cinema ballads.',
    category: 'Romance & Chill',
    accentColor: '#64748B',
    coverUrl: 'https://i.scdn.co/image/ab67706f00000002fe3deb5b32c40fd3821edc94',
    spotifyPlaylistId: '37i9dQZF1DX3bcfiyW6qms',
    searchQuery: 'sad tamil melody songs',
    estimatedTracks: 50,
    official: true,
  },

  // === Party & BGM ===
  {
    id: 'sp-kollywood-cream',
    name: 'Kollywood Cream',
    description: 'High-energy theatre bangers, mass themes, and viral Tamil kuthu.',
    category: 'Party & BGM',
    accentColor: '#F59E0B',
    coverUrl: 'https://i.scdn.co/image/ab67706f00000002abc1bbcd8004fbe3a8fa8cb8',
    spotifyPlaylistId: '37i9dQZF1DX0TyiNWW7uUQ',
    searchQuery: 'anirudh tamil mass hits jailer leo vikram',
    estimatedTracks: 76,
    official: true,
  },
  {
    id: 'sp-kollywood-themes',
    name: 'Kollywood Themes',
    description: 'Adrenaline-pumping background scores and hero elevation themes.',
    category: 'Party & BGM',
    accentColor: '#EF4444',
    coverUrl: 'https://i.scdn.co/image/ab67706f0000000253e416a8d8ea5458ed7257d2',
    spotifyPlaylistId: '37i9dQZF1DWUptwB9dhZvQ',
    searchQuery: 'tamil bgm theme',
    estimatedTracks: 75,
    official: true,
  },
  {
    id: 'sp-tamil-party-time',
    name: 'Tamil Party Time',
    description: 'Non-stop Tamil kuthu and celebration anthems for weekends.',
    category: 'Party & BGM',
    accentColor: '#E11D48',
    coverUrl: 'https://i.scdn.co/image/ab67706f00000002078a7ba93f9c18ee6e852ce6',
    spotifyPlaylistId: '37i9dQZF1DX0nA91dV2ts4',
    searchQuery: 'tamil party kuthu songs',
    estimatedTracks: 75,
    official: true,
  },
  {
    id: 'sp-latest-dance-tamil',
    name: 'Latest Dance Tamil',
    description: 'Newest Tamil dance-floor bangers and foot-tapping numbers.',
    category: 'Party & BGM',
    accentColor: '#F97316',
    coverUrl: 'https://i.scdn.co/image/ab67706f000000023103f77a490cd64607362bc0',
    spotifyPlaylistId: '37i9dQZF1DX7vl8XKmpwdM',
    searchQuery: 'latest tamil dance songs',
    estimatedTracks: 50,
    official: true,
  },
  {
    id: 'sp-kollywood-workout',
    name: 'Kollywood Workout',
    description: 'High-BPM Tamil mass tracks to power through gym sessions.',
    category: 'Party & BGM',
    accentColor: '#DC2626',
    coverUrl: 'https://i.scdn.co/image/ab67706f00000002611ccb1a5de83b0218745279',
    spotifyPlaylistId: '37i9dQZF1DXcYHCSWjSx6A',
    searchQuery: 'tamil workout mass songs',
    estimatedTracks: 50,
    official: true,
  },
  {
    id: 'sp-00s-dance-tamil',
    name: '00s Dance Tamil',
    description: '2000s Kollywood dance icons — Appadi Podu, Nakka Mukka & more.',
    category: 'Party & BGM',
    accentColor: '#FB923C',
    coverUrl: 'https://i.scdn.co/image/ab67706f0000000277fc043cae2438bcc70df36f',
    spotifyPlaylistId: '37i9dQZF1DWSw34ykYPoaf',
    searchQuery: '2000s tamil dance hits',
    estimatedTracks: 50,
    official: true,
  },
  {
    id: 'sp-90s-dance-tamil',
    name: '90s Dance Tamil',
    description: '90s Kollywood dance classics from Prabhu Deva to Rajinikanth.',
    category: 'Party & BGM',
    accentColor: '#D97706',
    coverUrl: 'https://i.scdn.co/image/ab67706f0000000280e54bd95eb8ff3cfd90d355',
    spotifyPlaylistId: '37i9dQZF1DWVKIEQFt7RL6',
    searchQuery: '90s tamil dance hits',
    estimatedTracks: 50,
    official: true,
  },

  // === Composers & Singers ===
  {
    id: 'sp-this-is-anirudh',
    name: 'This Is Anirudh Ravichander',
    description: 'Rockstar Anirudh’s essential Tamil hits from 3 to Coolie & Leo.',
    category: 'Composers & Singers',
    accentColor: '#1DB954',
    coverUrl: 'https://pickasso.spotifycdn.com/image/ab67c0de0000deef/dt/v1/img/thisisv3/4zCH9qm4R2DADamUHMCa6O/en',
    spotifyPlaylistId: '37i9dQZF1DZ06evO2GbnbB',
    searchQuery: 'Anirudh Ravichander tamil',
    estimatedTracks: 50,
    official: true,
  },
  {
    id: 'sp-romantic-anirudh',
    name: 'Romantic Anirudh',
    description: 'Rockstar Anirudh’s softest Tamil love songs and soulful melodies.',
    category: 'Composers & Singers',
    accentColor: '#10B981',
    coverUrl: 'https://i.scdn.co/image/ab67706f00000002f57d043451ad91b888ddd632',
    spotifyPlaylistId: '37i9dQZF1DX5hlePrkMwGp',
    searchQuery: 'Anirudh Ravichander romantic tamil',
    estimatedTracks: 51,
    official: true,
  },
  {
    id: 'sp-this-is-rahman',
    name: 'This Is A.R. Rahman',
    description: 'Iconic Tamil & classic soundtracks by Mozart of Madras.',
    category: 'Composers & Singers',
    accentColor: '#D97706',
    coverUrl: 'https://pickasso.spotifycdn.com/image/ab67c0de0000deef/dt/v1/img/thisisv3/1mYsTxnqsietFxj1OgoGbG/en',
    spotifyPlaylistId: '37i9dQZF1DZ06evO0KEAbC',
    searchQuery: 'A.R. Rahman tamil hits',
    estimatedTracks: 50,
    official: true,
  },
  {
    id: 'sp-rahman-ruling-90s',
    name: 'Rahman Ruling 90s',
    description: 'Roja, Bombay, Kadhalan, Minsara Kanavu, and 90s A.R. Rahman magic.',
    category: 'Composers & Singers',
    accentColor: '#F59E0B',
    coverUrl: 'https://i.scdn.co/image/ab67706f00000002477e2efc187ff90ccbc100dc',
    spotifyPlaylistId: '37i9dQZF1DX4Cmr6Ex5w24',
    searchQuery: 'A.R. Rahman 90s tamil',
    estimatedTracks: 75,
    official: true,
  },
  {
    id: 'sp-this-is-ilaiyaraaja',
    name: 'This Is Ilaiyaraaja',
    description: 'Isaignani Ilaiyaraaja’s evergreen 80s & 90s Tamil cinema masterworks.',
    category: 'Composers & Singers',
    accentColor: '#EAB308',
    coverUrl: 'https://pickasso.spotifycdn.com/image/ab67c0de0000deef/dt/v1/img/thisisv3/3m49WVMU4zCkaVEKb8kFW7/en',
    spotifyPlaylistId: '37i9dQZF1DZ06evO1WIxRk',
    searchQuery: 'Ilaiyaraaja tamil hits',
    estimatedTracks: 50,
    official: true,
  },
  {
    id: 'sp-this-is-yuvan',
    name: 'This Is Yuvan Shankar Raja',
    description: 'U1’s cult-classic Tamil youth anthems, heartbreak melodies, and mass BGM.',
    category: 'Composers & Singers',
    accentColor: '#8B5CF6',
    coverUrl: 'https://pickasso.spotifycdn.com/image/ab67c0de0000deef/dt/v1/img/thisisv3/6AiX12wXdXFoGJ2vk8zBjy/en',
    spotifyPlaylistId: '37i9dQZF1DZ06evO3TcHDq',
    searchQuery: 'Yuvan Shankar Raja tamil',
    estimatedTracks: 50,
    official: true,
  },
  {
    id: 'sp-this-is-harris',
    name: 'This Is Harris Jayaraj',
    description: 'Silky acoustic guitars and glossy 2000s–2010s Tamil hits by Harris.',
    category: 'Composers & Singers',
    accentColor: '#0EA5E9',
    coverUrl: 'https://pickasso.spotifycdn.com/image/ab67c0de0000deef/dt/v1/img/thisisv3/29aw5YCdIw2FEXYyAJZI8l/en',
    spotifyPlaylistId: '37i9dQZF1DZ06evO1dEqta',
    searchQuery: 'Harris Jayaraj tamil',
    estimatedTracks: 50,
    official: true,
  },
  {
    id: 'sp-romantic-harris',
    name: 'Romantic Harris',
    description: 'Minnale to Vaaranam Aayiram — Harris Jayaraj’s finest love songs.',
    category: 'Composers & Singers',
    accentColor: '#38BDF8',
    coverUrl: 'https://i.scdn.co/image/ab67706f00000002aba87c42ae5908d0eadab5c7',
    spotifyPlaylistId: '37i9dQZF1DX2Umv7BNuLD7',
    searchQuery: 'Harris Jayaraj romantic tamil',
    estimatedTracks: 75,
    official: true,
  },
  {
    id: 'sp-this-is-gv-prakash',
    name: 'This Is G. V. Prakash',
    description: 'Signature melodies and folk hits from G.V. Prakash Kumar.',
    category: 'Composers & Singers',
    accentColor: '#6366F1',
    coverUrl: 'https://pickasso.spotifycdn.com/image/ab67c0de0000deef/dt/v1/img/thisisv3/5VVN3xZw1i2qihfITZlvCZ/en',
    spotifyPlaylistId: '37i9dQZF1DZ06evO3uUCuI',
    searchQuery: 'G.V. Prakash Kumar tamil',
    estimatedTracks: 50,
    official: true,
  },
  {
    id: 'sp-this-is-sana',
    name: 'This Is Santhosh Narayanan',
    description: 'SaNa’s distinctive brass, folk-rock, and indie-infused Tamil soundtracks.',
    category: 'Composers & Singers',
    accentColor: '#F97316',
    coverUrl: 'https://pickasso.spotifycdn.com/image/ab67c0de0000deef/dt/v1/img/thisisv3/5FVBduYaeVBb6JIghza7v6/en',
    spotifyPlaylistId: '37i9dQZF1DZ06evO3lhE0Q',
    searchQuery: 'Santhosh Narayanan tamil',
    estimatedTracks: 50,
    official: true,
  },
  {
    id: 'sp-this-is-imman',
    name: 'This Is D. Imman',
    description: 'Rural melodies, family entertainers, and folk chartbusters by D. Imman.',
    category: 'Composers & Singers',
    accentColor: '#10B981',
    coverUrl: 'https://pickasso.spotifycdn.com/image/ab67c0de0000deef/dt/v1/img/thisisv3/1QcBqYUeQ4Ux3itkdDaFi0/en',
    spotifyPlaylistId: '37i9dQZF1DZ06evO12eTXn',
    searchQuery: 'D. Imman tamil',
    estimatedTracks: 50,
    official: true,
  },
  {
    id: 'sp-vidyasagar-melodies',
    name: 'Vidyasagar Melodies',
    description: 'Soothing late-90s & 2000s Tamil romantic classics by Vidyasagar.',
    category: 'Composers & Singers',
    accentColor: '#0EA5E9',
    coverUrl: 'https://i.scdn.co/image/ab67706f000000021b237c977d605e14611a92f7',
    spotifyPlaylistId: '37i9dQZF1DXcyTXI6gZ9EH',
    searchQuery: 'Vidyasagar tamil melodies',
    estimatedTracks: 50,
    official: true,
  },
  {
    id: 'sp-this-is-hiphop-tamizha',
    name: 'This Is Hiphop Tamizha',
    description: 'Adhi’s Tamil rap anthems, sports hype tracks, and Kollywood hits.',
    category: 'Composers & Singers',
    accentColor: '#EC4899',
    coverUrl: 'https://pickasso.spotifycdn.com/image/ab67c0de0000deef/dt/v1/img/thisisv3/7zFBW2JxM4bgTTKxCRcS8Q/en',
    spotifyPlaylistId: '37i9dQZF1DZ06evO4u84Yc',
    searchQuery: 'Hiphop Tamizha tamil',
    estimatedTracks: 50,
    official: true,
  },
  {
    id: 'sp-this-is-vijay-antony',
    name: 'This Is Vijay Antony',
    description: 'Nakka Mukka to Ussumu Laresey — Vijay Antony’s biggest Tamil hits.',
    category: 'Composers & Singers',
    accentColor: '#F59E0B',
    coverUrl: 'https://pickasso.spotifycdn.com/image/ab67c0de0000deef/dt/v1/img/thisisv3/6CtYzQvENTdGq5LPPsePdV/en',
    spotifyPlaylistId: '37i9dQZF1DZ06evO3Uwe9Y',
    searchQuery: 'Vijay Antony tamil',
    estimatedTracks: 50,
    official: true,
  },
  {
    id: 'sp-this-is-sai-abhyankkar',
    name: 'This Is Sai Abhyankkar',
    description: 'Katchi Sera, Aasa Kooda, and viral Tamil indie-pop sensations.',
    category: 'Composers & Singers',
    accentColor: '#22C55E',
    coverUrl: 'https://pickasso.spotifycdn.com/image/ab67c0de0000deef/dt/v1/img/thisisv3/5jJrJU7VVmxQQLcLAmmxXc/en',
    spotifyPlaylistId: '37i9dQZF1DZ06evO37Vn9O',
    searchQuery: 'Sai Abhyankkar tamil',
    estimatedTracks: 50,
    official: true,
  },
  {
    id: 'sp-deva-radio',
    name: 'Deva Radio',
    description: 'Thenisai Thendral Deva’s iconic 90s gaana, kuthu, and Rajini classics.',
    category: 'Composers & Singers',
    accentColor: '#EF4444',
    coverUrl: 'https://pickasso.spotifycdn.com/image/ab67c0de0000deef/dt/v1/img/radio/artist/1aXtuiimQwgW8Xqztgp4Kf/en',
    spotifyPlaylistId: '37i9dQZF1E4kP120LGqvPt',
    searchQuery: 'Deva tamil hits',
    estimatedTracks: 50,
    official: true,
  },
  {
    id: 'sp-this-is-spb',
    name: 'This Is S. P. Balasubrahmanyam',
    description: 'Legendary playback voice S.P.B.’s evergreen Tamil film songs.',
    category: 'Composers & Singers',
    accentColor: '#EAB308',
    coverUrl: 'https://pickasso.spotifycdn.com/image/ab67c0de0000deef/dt/v1/img/thisisv3/2ae6PxICSOZHvjqiCcgon8/en',
    spotifyPlaylistId: '37i9dQZF1DZ06evO1ei1Qn',
    searchQuery: 'S.P. Balasubrahmanyam tamil',
    estimatedTracks: 50,
    official: true,
  },
  {
    id: 'sp-this-is-sid-sriram',
    name: 'This Is Sid Sriram',
    description: 'Chart-topping Tamil romantic & soulful vocals by Sid Sriram.',
    category: 'Composers & Singers',
    accentColor: '#A855F7',
    coverUrl: 'https://pickasso.spotifycdn.com/image/ab67c0de0000deef/dt/v1/img/thisisv3/7qjJw7ZM2ekDSahLXPjIlN/en',
    spotifyPlaylistId: '37i9dQZF1DZ06evO4ovoG0',
    searchQuery: 'Sid Sriram tamil',
    estimatedTracks: 50,
    official: true,
  },
  {
    id: 'sp-this-is-pradeep-kumar',
    name: 'This Is Pradeep Kumar',
    description: 'Soulful acoustic & haunting Tamil melodies sung by Pradeep Kumar.',
    category: 'Composers & Singers',
    accentColor: '#06B6D4',
    coverUrl: 'https://pickasso.spotifycdn.com/image/ab67c0de0000deef/dt/v1/img/thisisv3/15ClyGUe5g2vllncIC4tp6/en',
    spotifyPlaylistId: '37i9dQZF1DZ06evO0Ad9X8',
    searchQuery: 'Pradeep Kumar tamil',
    estimatedTracks: 50,
    official: true,
  },
  {
    id: 'sp-this-is-haricharan',
    name: 'This Is Haricharan',
    description: 'Thuli Thuli, Unakkena Venum Sollu, and Haricharan’s Tamil hits.',
    category: 'Composers & Singers',
    accentColor: '#14B8A6',
    coverUrl: 'https://pickasso.spotifycdn.com/image/ab67c0de0000deef/dt/v1/img/thisisv3/1QvyquqkuuwUzdszyoKIy4/en',
    spotifyPlaylistId: '37i9dQZF1DZ06evO12qBbA',
    searchQuery: 'Haricharan tamil',
    estimatedTracks: 50,
    official: true,
  },
  {
    id: 'sp-this-is-hariharan',
    name: 'This Is Hariharan',
    description: 'Uyire, Pachai Nirame, and Hariharan’s golden Tamil duets.',
    category: 'Composers & Singers',
    accentColor: '#D97706',
    coverUrl: 'https://pickasso.spotifycdn.com/image/ab67c0de0000deef/dt/v1/img/thisisv3/2NoJ7NuNs9nyj8Thoh1kbu/en',
    spotifyPlaylistId: '37i9dQZF1DZ06evO1BRhFv',
    searchQuery: 'Hariharan tamil',
    estimatedTracks: 50,
    official: true,
  },
  {
    id: 'sp-this-is-karthik',
    name: 'This Is Karthik',
    description: 'Oru Maalai, Ava Enna, and Karthik’s iconic 2000s Tamil vocals.',
    category: 'Composers & Singers',
    accentColor: '#3B82F6',
    coverUrl: 'https://pickasso.spotifycdn.com/image/ab67c0de0000deef/dt/v1/img/thisisv3/0LSPREIgGMZXCuKVel7LVD/en',
    spotifyPlaylistId: '37i9dQZF1DZ06evO0okT41',
    searchQuery: 'Karthik tamil hits',
    estimatedTracks: 50,
    official: true,
  },
  {
    id: 'sp-this-is-dhanush',
    name: 'This Is Dhanush',
    description: 'Why This Kolaveri Di, Rowdy Baby, Megham Karukatha & Dhanush vocals.',
    category: 'Composers & Singers',
    accentColor: '#F43F5E',
    coverUrl: 'https://pickasso.spotifycdn.com/image/ab67c0de0000deef/dt/v1/img/thisisv3/2F3KtUVtrt2GLjcl6pB4cz/en',
    spotifyPlaylistId: '37i9dQZF1DZ06evO1wQgz6',
    searchQuery: 'Dhanush tamil songs',
    estimatedTracks: 50,
    official: true,
  },
  {
    id: 'sp-this-is-vijay',
    name: 'This Is Vijay',
    description: 'Thalapathy Vijay’s vocal & blockbuster Tamil songs from Naa Ready to Selfie Pulla.',
    category: 'Composers & Singers',
    accentColor: '#1DB954',
    coverUrl: 'https://pickasso.spotifycdn.com/image/ab67c0de0000deef/dt/v1/img/thisisv3/1eBHjBxiNA3gyEWEN7oRxM/en',
    spotifyPlaylistId: '37i9dQZF1DZ06evO0FCDUP',
    searchQuery: 'Vijay tamil songs',
    estimatedTracks: 50,
    official: true,
  },

  // === Era (1960s–2010s) ===
  {
    id: 'sp-all-out-10s-tamil',
    name: 'All Out 10s Tamil',
    description: 'The biggest Kollywood chartbusters from 2010 to 2019.',
    category: 'Era',
    accentColor: '#10B981',
    coverUrl: 'https://i.scdn.co/image/ab67706f00000002b7885eba38a1b38d150dca1c',
    spotifyPlaylistId: '37i9dQZF1DXbri690Qnqkm',
    searchQuery: 'tamil 2010s hits',
    estimatedTracks: 75,
    official: true,
  },
  {
    id: 'sp-tamil-2010s-romance',
    name: '10s Romance Tamil',
    description: 'The defining Tamil love songs and soundtracks of the 2010–2019 decade.',
    category: 'Era',
    accentColor: '#14B8A6',
    coverUrl: 'https://i.scdn.co/image/ab67706f00000002dbe8ca4cb63cf36b42d48a4c',
    spotifyPlaylistId: '37i9dQZF1DWVIeFpvRcEQh',
    searchQuery: 'tamil 2010s romance hits',
    estimatedTracks: 75,
    official: true,
  },
  {
    id: 'sp-tamil-2000s',
    name: 'All Out 00s Tamil',
    description: '2000s Kollywood nostalgia — Ghilli, Minnale, Vaaranam Aayiram & more.',
    category: 'Era',
    accentColor: '#F97316',
    coverUrl: 'https://i.scdn.co/image/ab67706f00000002b53efcbe5f20236adf7a0018',
    spotifyPlaylistId: '37i9dQZF1DWTnDuST8OorZ',
    searchQuery: 'tamil 2000s hits',
    estimatedTracks: 100,
    official: true,
  },
  {
    id: 'sp-00s-romance-tamil',
    name: '00s Romance Tamil',
    description: 'Golden era of 2000s Tamil love songs by Harris, Yuvan, and Rahman.',
    category: 'Era',
    accentColor: '#EC4899',
    coverUrl: 'https://i.scdn.co/image/ab67706f000000028d54222dafe9093891f19da0',
    spotifyPlaylistId: '37i9dQZF1DX1UGmKmt2DtZ',
    searchQuery: '2000s tamil romance',
    estimatedTracks: 100,
    official: true,
  },
  {
    id: 'sp-00s-chill-tamil',
    name: '00s Chill Tamil',
    description: 'Relaxed, soulful 2000s Tamil tracks for long drives.',
    category: 'Era',
    accentColor: '#06B6D4',
    coverUrl: 'https://i.scdn.co/image/ab67706f000000021e98b6066f1de75c15bc9158',
    spotifyPlaylistId: '37i9dQZF1DWVSNuGesVjDz',
    searchQuery: '2000s tamil chill',
    estimatedTracks: 50,
    official: true,
  },
  {
    id: 'sp-tamil-90s',
    name: 'All Out 90s Tamil',
    description: 'Golden 1990s Tamil cinema evergreens from Roja to Padayappa.',
    category: 'Era',
    accentColor: '#A855F7',
    coverUrl: 'https://i.scdn.co/image/ab67706f00000002be94cf119771a3d3827f081d',
    spotifyPlaylistId: '37i9dQZF1DWTgirUMN05o2',
    searchQuery: 'tamil 1990s hits',
    estimatedTracks: 75,
    official: true,
  },
  {
    id: 'sp-90s-romance-tamil',
    name: '90s Romance Tamil',
    description: 'Unforgettable 90s Tamil love duets by Rahman, Ilaiyaraaja & Deva.',
    category: 'Era',
    accentColor: '#D946EF',
    coverUrl: 'https://i.scdn.co/image/ab67706f00000002e0f053d88cd2f3f85e05048b',
    spotifyPlaylistId: '37i9dQZF1DWY7EoqMbT7wZ',
    searchQuery: '90s tamil romance',
    estimatedTracks: 75,
    official: true,
  },
  {
    id: 'sp-90s-sad-tamil',
    name: '90s Sad Tamil',
    description: 'Deep 1990s Tamil melancholic melodies and emotional film classics.',
    category: 'Era',
    accentColor: '#64748B',
    coverUrl: 'https://i.scdn.co/image/ab67706f00000002bbd53c2f01701a082226b073',
    spotifyPlaylistId: '37i9dQZF1DWZp7pYV7ceWl',
    searchQuery: '90s tamil sad songs',
    estimatedTracks: 50,
    official: true,
  },
  {
    id: 'sp-all-out-80s-tamil',
    name: 'All Out 80s Tamil',
    description: '80s Tamil cinema hits ruled by Ilaiyaraaja, S.P.B., and S. Janaki.',
    category: 'Era',
    accentColor: '#EAB308',
    coverUrl: 'https://i.scdn.co/image/ab67706f0000000237639fe238b631013341cf5d',
    spotifyPlaylistId: '37i9dQZF1DX99RE1bJcD5N',
    searchQuery: '80s tamil hits',
    estimatedTracks: 75,
    official: true,
  },
  {
    id: 'sp-80s-romance-tamil',
    name: '80s Romance Tamil',
    description: 'Classic 1980s Tamil romantic duets and evergreen Raaja melodies.',
    category: 'Era',
    accentColor: '#F59E0B',
    coverUrl: 'https://i.scdn.co/image/ab67706f00000002ef0b4f2fb0e540a1bd36a99d',
    spotifyPlaylistId: '37i9dQZF1DWUclqJxEYpur',
    searchQuery: '80s tamil romance',
    estimatedTracks: 75,
    official: true,
  },
  {
    id: 'sp-all-out-70s-tamil',
    name: 'All Out 70s Tamil',
    description: '1970s Tamil retro classics from MSV, Ilaiyaraaja, and TMS.',
    category: 'Era',
    accentColor: '#B45309',
    coverUrl: 'https://i.scdn.co/image/ab67706f0000000271956988cf3b694be48b55bd',
    spotifyPlaylistId: '37i9dQZF1DWTxyFwnewdpu',
    searchQuery: '70s tamil hits',
    estimatedTracks: 75,
    official: true,
  },
  {
    id: 'sp-70s-romance-tamil',
    name: '70s Romance Tamil',
    description: 'Timeless 1970s Tamil love songs and vintage cinema harmonies.',
    category: 'Era',
    accentColor: '#D97706',
    coverUrl: 'https://i.scdn.co/image/ab67706f00000002d19eb3c257227e6c3d35dfe5',
    spotifyPlaylistId: '37i9dQZF1DWT0W1NnAoyXJ',
    searchQuery: '70s tamil romance',
    estimatedTracks: 75,
    official: true,
  },
  {
    id: 'sp-all-out-60s-tamil',
    name: 'All Out 60s Tamil',
    description: 'Golden-age 1960s Tamil classics by Viswanathan–Ramamoorthy & P. Susheela.',
    category: 'Era',
    accentColor: '#78716C',
    coverUrl: 'https://i.scdn.co/image/ab67706f000000027d1e5e66397435ec18c4bb57',
    spotifyPlaylistId: '37i9dQZF1DWVeJ1iLJWg8y',
    searchQuery: '60s tamil hits',
    estimatedTracks: 100,
    official: true,
  },

  // === Scaled Official & Mega Tamil Collections (100-track editions, Actor Hits & Travel) ===
  {
    id: 'sp-kollywood-mix-official',
    name: 'Kollywood Mix',
    description: 'Personalized official Spotify Kollywood blend across modern & classic Tamil cinema.',
    category: 'Trending',
    accentColor: '#1DB954',
    coverUrl: 'https://pickasso.spotifycdn.com/image/ab67c0de0000deef/dt/v1/img/topic/kollywood/1mYsTxnqsietFxj1OgoGbG/en',
    spotifyPlaylistId: '37i9dQZF1EQih9S9xjp96J',
    searchQuery: 'kollywood tamil mix',
    estimatedTracks: 50,
    official: true,
  },
  {
    id: 'sp-1000-greatest-tamil',
    name: '1000 Greatest Tamil Songs',
    description: 'Massive 100-track Tamil archive spanning Rahman, Ilaiyaraaja, Yuvan, Harris & Anirudh.',
    category: 'Trending',
    accentColor: '#10B981',
    coverUrl: 'https://mosaic.scdn.co/640/ab67616d00001e0212bf14893955c0b510740976ab67616d00001e025bc2a544f99766b4cab4711aab67616d00001e028f2bdd8fa20dbb3f082c3af9ab67616d00001e02e73033159975344301463178',
    spotifyPlaylistId: '3AVEbLYh75CJYUGF3qBRxx',
    searchQuery: 'greatest tamil songs',
    estimatedTracks: 100,
    official: false,
  },
  {
    id: 'sp-kollywood-hits-100',
    name: 'Kollywood Hits 100',
    description: 'Full 100-track Kollywood crowd favorites from blockbuster Tamil soundtracks.',
    category: 'Trending',
    accentColor: '#22C55E',
    coverUrl: 'https://mosaic.scdn.co/640/ab67616d00001e0212358f3b2a8a1334fac81535ab67616d00001e021d6eb6ff850cbafec58c42a6ab67616d00001e0234decc13a80560dba81f5b93ab67616d00001e0271a3edcc663f621e278a9cb2',
    spotifyPlaylistId: '1mHYQh6ZsrrHXCWjCOT4wt',
    searchQuery: 'kollywood hits tamil',
    estimatedTracks: 100,
    official: false,
  },
  {
    id: 'sp-tamil-hits-2000-2025',
    name: 'Tamil Hits 2000–2025 Mega',
    description: '25 years of iconic Kollywood cinema hits in a massive 100-song marathon playlist.',
    category: 'Era',
    accentColor: '#3B82F6',
    coverUrl: 'https://mosaic.scdn.co/640/ab67616d00001e0274a555ea03b0844b1e1d4513ab67616d00001e027b5fd77735d2fa9cc7e982dfab67616d00001e02b5a21d560ec0de122bd9d4c3ab67616d00001e02d29a8598a39461ddb2a15953',
    spotifyPlaylistId: '0cJFpwIlxFm3NsKboxbQ6a',
    searchQuery: 'tamil hits 2000 2025',
    estimatedTracks: 100,
    official: false,
  },
  {
    id: 'sp-tamil-90s-mega',
    name: 'Tamil 90s Mega Hits',
    description: '74 golden 90s Kollywood bangers & timeless duets in one super-sized playlist.',
    category: 'Era',
    accentColor: '#A855F7',
    coverUrl: 'https://mosaic.scdn.co/640/ab67616d00001e02986f5f5fe5a058a80e4f73c1ab67616d00001e02b2aa9e9104987ff6bef1b8ffab67616d00001e02d318e0dbdd0f173bca43c221ab67616d00001e02d6ace285be6d74f4841446de',
    spotifyPlaylistId: '6AyzuqBGtgLTURmwm07RdL',
    searchQuery: 'tamil 90s mega hit songs',
    estimatedTracks: 74,
    official: false,
  },
  {
    id: 'sp-town-bus-2000s',
    name: 'Town Bus 2000s Vibe',
    description: '100 nostalgic Tamil highway & town-bus hits from the 2000s cassette golden era.',
    category: 'Era',
    accentColor: '#F97316',
    coverUrl: 'https://image-cdn-ak.spotifycdn.com/image/ab67706c0000da841ff734285a2c98387463e820',
    spotifyPlaylistId: '0DYSkUZoLxGj6OXDlyy6Iw',
    searchQuery: 'tamil 2000s town bus travel hits',
    estimatedTracks: 100,
    official: false,
  },
  {
    id: 'sp-long-drive-tamil',
    name: 'Long Drive Tamil',
    description: 'Official Spotify Tamil road-trip soundtrack built for late-night highway drives.',
    category: 'Romance & Chill',
    accentColor: '#0EA5E9',
    coverUrl: 'https://i.scdn.co/image/ab67706f00000002fd880d28fefe3efc10dc5b71',
    spotifyPlaylistId: '37i9dQZF1DWYJURnnDTZLd',
    searchQuery: 'long drive tamil songs',
    estimatedTracks: 50,
    official: true,
  },
  {
    id: 'sp-tamil-road-trippin',
    name: 'Tamil Road Trippin & Travel',
    description: '99 breezy Tamil travel & commute favorites across melodies, pop, and 2000s gems.',
    category: 'Romance & Chill',
    accentColor: '#14B8A6',
    coverUrl: 'https://image-cdn-ak.spotifycdn.com/image/ab67706c0000da849b9e35ea9b2e8314d9e22872',
    spotifyPlaylistId: '2iTap9MUm2ZLaj1f5ey6Qo',
    searchQuery: 'tamil travel songs',
    estimatedTracks: 99,
    official: false,
  },
  {
    id: 'sp-evergreen-tamil-melody',
    name: 'Evergreen Tamil Melody 100',
    description: '100 unforgettable romantic & soothing Tamil film melodies across decades.',
    category: 'Romance & Chill',
    accentColor: '#EC4899',
    coverUrl: 'https://image-cdn-fa.spotifycdn.com/image/ab67706c0000d72cdae72eca05ca675ca62ab192',
    spotifyPlaylistId: '6FLheySEeALHtKK51eQGxU',
    searchQuery: 'evergreen tamil melody',
    estimatedTracks: 100,
    official: false,
  },
  {
    id: 'sp-romantic-yuvan',
    name: 'Romantic Yuvan',
    description: '75 soulful Yuvan Shankar Raja love songs — Paisa Note to Kadhal Valarthen.',
    category: 'Romance & Chill',
    accentColor: '#8B5CF6',
    coverUrl: 'https://i.scdn.co/image/ab67706f000000028e7e9157a74646920745db83',
    spotifyPlaylistId: '37i9dQZF1DX77cyxwVn2PH',
    searchQuery: 'romantic yuvan shankar raja tamil',
    estimatedTracks: 75,
    official: true,
  },
  {
    id: 'sp-romantic-rahman',
    name: 'Romantic Rahman',
    description: '75 A.R. Rahman romantic masterworks from Alaipayuthey to Vinnaithaandi Varuvaayaa.',
    category: 'Romance & Chill',
    accentColor: '#F59E0B',
    coverUrl: 'https://i.scdn.co/image/ab67706f00000002318b7d043d2a08ff6322ba3c',
    spotifyPlaylistId: '37i9dQZF1DX0u8vIGVgue9',
    searchQuery: 'romantic a.r. rahman tamil',
    estimatedTracks: 75,
    official: true,
  },
  {
    id: 'sp-romantic-gv',
    name: 'Romantic GV',
    description: 'G.V. Prakash Kumar’s softest Tamil love melodies — Mayakkam Enna to Raja Rani.',
    category: 'Romance & Chill',
    accentColor: '#6366F1',
    coverUrl: 'https://i.scdn.co/image/ab67706f00000002e5877868b0cd1b6db224217d',
    spotifyPlaylistId: '37i9dQZF1DX9Pb8hBeimdd',
    searchQuery: 'romantic gv prakash tamil',
    estimatedTracks: 50,
    official: true,
  },
  {
    id: 'sp-ilaiyaraaja-top-100',
    name: 'Ilaiyaraaja Top 100 Melodies',
    description: '100 timeless Tamil songs orchestrated by Isaignani Ilaiyaraaja.',
    category: 'Composers & Singers',
    accentColor: '#EAB308',
    coverUrl: 'https://image-cdn-ak.spotifycdn.com/image/ab67706c0000da84eebff560dfd75928d3bb81df',
    spotifyPlaylistId: '6eRlVGulCO7vk5V8eD0igA',
    searchQuery: 'ilaiyaraaja melody tamil',
    estimatedTracks: 100,
    official: false,
  },
  {
    id: 'sp-best-of-ilaiyaraaja',
    name: 'Best Of Ilaiyaraaja Tamil',
    description: '93 classic Ilaiyaraaja soundtracks spanning Thalapathi, Mouna Ragam & Nayakan.',
    category: 'Composers & Singers',
    accentColor: '#CA8A04',
    coverUrl: 'https://image-cdn-ak.spotifycdn.com/image/ab67706c0000da84e1d64fcc5c6164a9842d11c9',
    spotifyPlaylistId: '4cDKsIxnTwq22RyoCixd9M',
    searchQuery: 'best of ilaiyaraaja tamil',
    estimatedTracks: 93,
    official: false,
  },
  {
    id: 'sp-ar-rahman-radio',
    name: 'A.R. Rahman Radio',
    description: 'Official Spotify A.R. Rahman radio mix blending iconic Tamil hits & classic collaborations.',
    category: 'Composers & Singers',
    accentColor: '#D97706',
    coverUrl: 'https://pickasso.spotifycdn.com/image/ab67c0de0000deef/dt/v1/img/radio/artist/1mYsTxnqsietFxj1OgoGbG/en-GB',
    spotifyPlaylistId: '37i9dQZF1E4mZvA09hvuJo',
    searchQuery: 'a.r. rahman tamil radio',
    estimatedTracks: 50,
    official: true,
  },
  {
    id: 'sp-rahman-1990-2010',
    name: 'A.R. Rahman Tamil 1990–2010',
    description: '58 golden-era Rahman Tamil gems from Roja, Gentleman, Mudhalvan & Sillunu Oru Kaadhal.',
    category: 'Era',
    accentColor: '#F59E0B',
    coverUrl: 'https://mosaic.scdn.co/640/ab67616d00001e0211d08632cead4b3c78756af0ab67616d00001e026a7340a826f4daa045c0d5e2ab67616d00001e02adadc60a6482004d0903c6d3ab67616d00001e02c7b9784a3efa92bc48ac03e6',
    spotifyPlaylistId: '0avvWnlEWsLpvmbhFfNP6t',
    searchQuery: 'a.r. rahman tamil 1990 2010',
    estimatedTracks: 58,
    official: false,
  },
  {
    id: 'sp-gv-prakash-100',
    name: 'G.V. Prakash Tamil Hits 100',
    description: '100 hit tracks composed and sung by G.V. Prakash Kumar across Tamil cinema.',
    category: 'Composers & Singers',
    accentColor: '#6366F1',
    coverUrl: 'https://image-cdn-ak.spotifycdn.com/image/ab67706c0000da84086d69845ca124a28cba9354',
    spotifyPlaylistId: '4LlzrioA1KrEfvCzcXRp8p',
    searchQuery: 'gv prakash tamil hits',
    estimatedTracks: 100,
    official: false,
  },
  {
    id: 'sp-this-is-ghibran',
    name: 'This Is Ghibran',
    description: 'Vaagai Sooda Vaa, Uttama Villain, and Ratsasan scores by Ghibran.',
    category: 'Composers & Singers',
    accentColor: '#0284C7',
    coverUrl: 'https://pickasso.spotifycdn.com/image/ab67c0de0000deef/dt/v1/img/thisisv3/3jw2v5ZbSWBinNaECXq8cJ/en',
    spotifyPlaylistId: '37i9dQZF1DZ06evO1VbsW0',
    searchQuery: 'Ghibran tamil',
    estimatedTracks: 50,
    official: true,
  },
  {
    id: 'sp-this-is-sean-roldan',
    name: 'This Is Sean Roldan',
    description: 'Mundasupatti, Power Paandi, and Lover indie-folk Tamil hits by Sean Roldan.',
    category: 'Composers & Singers',
    accentColor: '#10B981',
    coverUrl: 'https://pickasso.spotifycdn.com/image/ab67c0de0000deef/dt/v1/img/thisisv3/3TUNkjIHkcvEy9oeK2D4hU/en',
    spotifyPlaylistId: '37i9dQZF1DZ06evO2h5Kb5',
    searchQuery: 'Sean Roldan tamil',
    estimatedTracks: 50,
    official: true,
  },
  {
    id: 'sp-this-is-sam-cs',
    name: 'This Is Sam C.S.',
    description: 'Vikram Vedha, Kaithi, and RDX adrenaline themes & Tamil soundtracks by Sam C.S.',
    category: 'Composers & Singers',
    accentColor: '#DC2626',
    coverUrl: 'https://pickasso.spotifycdn.com/image/ab67c0de0000deef/dt/v1/img/thisisv3/5VAyiDhBinVfc6RM5RKnLa/en',
    spotifyPlaylistId: '37i9dQZF1DZ06evO3uHQEt',
    searchQuery: 'Sam CS tamil',
    estimatedTracks: 50,
    official: true,
  },
  {
    id: 'sp-this-is-chinmayi',
    name: 'This Is Chinmayi',
    description: 'Sahana, Sara Sara Saara Kaathu, and Chinmayi Sripada’s iconic Tamil vocals.',
    category: 'Composers & Singers',
    accentColor: '#EC4899',
    coverUrl: 'https://pickasso.spotifycdn.com/image/ab67c0de0000deef/dt/v1/img/thisisv3/5UJ2sHO2ELrgW6aXeRLTQQ/en',
    spotifyPlaylistId: '37i9dQZF1DZ06evO3ubycb',
    searchQuery: 'Chinmayi tamil',
    estimatedTracks: 50,
    official: true,
  },
  {
    id: 'sp-this-is-s-janaki',
    name: 'This Is S. Janaki',
    description: 'Legendary Nightingale S. Janaki’s timeless Tamil duets & solo gems.',
    category: 'Composers & Singers',
    accentColor: '#F59E0B',
    coverUrl: 'https://pickasso.spotifycdn.com/image/ab67c0de0000deef/dt/v1/img/thisisv3/5Xpg6PBSUOoho2lI9qLjiu/en',
    spotifyPlaylistId: '37i9dQZF1DZ06evO3vNCZb',
    searchQuery: 'S. Janaki tamil',
    estimatedTracks: 50,
    official: true,
  },
  {
    id: 'sp-this-is-kj-yesudas',
    name: 'This Is K. J. Yesudas',
    description: 'Kanne Kalaimaane to Poove Sempoove — Yesudas’s soulful Tamil classics.',
    category: 'Composers & Singers',
    accentColor: '#0EA5E9',
    coverUrl: 'https://pickasso.spotifycdn.com/image/ab67c0de0000deef/dt/v1/img/thisisv3/2wPsNCwhEGb0KvChZ5DD52/en',
    spotifyPlaylistId: '37i9dQZF1DZ06evO1rT8nB',
    searchQuery: 'K.J. Yesudas tamil',
    estimatedTracks: 50,
    official: true,
  },
  {
    id: 'sp-this-is-anuradha-sriram',
    name: 'This Is Anuradha Sriram',
    description: 'Nalam Nalamariya Aaval to Karuppu Thaan — Anuradha Sriram’s Tamil hits.',
    category: 'Composers & Singers',
    accentColor: '#FB7185',
    coverUrl: 'https://pickasso.spotifycdn.com/image/ab67c0de0000deef/dt/v1/img/thisisv3/5ObQXIcqKtQENK14lQyqiy/en',
    spotifyPlaylistId: '37i9dQZF1DZ06evO3qfUll',
    searchQuery: 'Anuradha Sriram tamil',
    estimatedTracks: 50,
    official: true,
  },
  {
    id: 'sp-suriya-hits',
    name: 'Suriya Hits',
    description: 'Official Spotify Suriya collection — Vaaranam Aayiram, Ghajini, Kaakha Kaakha & Soorarai Pottru.',
    category: 'Party & BGM',
    accentColor: '#F59E0B',
    coverUrl: 'https://i.scdn.co/image/ab67706f0000000249f0d887fd1df0eeeaeb504a',
    spotifyPlaylistId: '37i9dQZF1DWTmcD7B1ArFu',
    searchQuery: 'Suriya tamil hits',
    estimatedTracks: 50,
    official: true,
  },
  {
    id: 'sp-thala-ajith-hits',
    name: 'Thala Ajith Kumar Hits',
    description: 'Official Ajith Kumar blockbusters — Mankatha, Vedalam, Billa, Aarambam & Thunivu.',
    category: 'Party & BGM',
    accentColor: '#EF4444',
    coverUrl: 'https://i.scdn.co/image/ab67706f0000000240b0b29265329f48a68c2244',
    spotifyPlaylistId: '37i9dQZF1DWXllpBUavJCG',
    searchQuery: 'Ajith Kumar tamil hits',
    estimatedTracks: 50,
    official: true,
  },
  {
    id: 'sp-sivakarthikeyan-hits',
    name: 'Sivakarthikeyan Hits',
    description: 'Official SK chartbusters — Doctor, Don, Maaveeran, Amaran & Remo.',
    category: 'Party & BGM',
    accentColor: '#1DB954',
    coverUrl: 'https://i.scdn.co/image/ab67706f0000000290858962d83df8907ac382c7',
    spotifyPlaylistId: '37i9dQZF1DWVuQ2ypZZTJU',
    searchQuery: 'Sivakarthikeyan tamil hits',
    estimatedTracks: 50,
    official: true,
  },
  {
    id: 'sp-dhanush-hits-75',
    name: 'Dhanush Hits 75',
    description: '75 mega hits starring & sung by Dhanush — VIP, Asuran, Thiruchitrambalam & Maari.',
    category: 'Party & BGM',
    accentColor: '#F43F5E',
    coverUrl: 'https://i.scdn.co/image/ab67706f00000002ce28428ac11ad990e2c1a978',
    spotifyPlaylistId: '37i9dQZF1DWVhi2s3UlMiy',
    searchQuery: 'Dhanush tamil hits',
    estimatedTracks: 75,
    official: true,
  },
  {
    id: 'sp-this-is-kamal-haasan',
    name: 'This Is Kamal Haasan',
    description: 'Ulaganayagan Kamal Haasan’s musical masterpieces — Vikram, Hey Ram, Virumaandi & Moondram Pirai.',
    category: 'Composers & Singers',
    accentColor: '#E11D48',
    coverUrl: 'https://pickasso.spotifycdn.com/image/ab67c0de0000deef/dt/v1/img/thisisv3/5asJ8jtjk36r5PW5upyJm6/en',
    spotifyPlaylistId: '37i9dQZF1DZ06evO32lIGd',
    searchQuery: 'Kamal Haasan tamil songs',
    estimatedTracks: 50,
    official: true,
  },
];

export function getSpotifyTamilDirectory(): SpotifyDirectoryItem[] {
  return SPOTIFY_TAMIL_DIRECTORY;
}

async function extractSpotifyPlaylistViaRepo(spotifyId: string): Promise<{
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

const FALLBACK_SPOTIFY_TAMIL_TRACKS: Song[] = [
  {
    id: 'sp_2ch1SJBrQ4Q4j6kGDJfbPz',
    title: 'Veezha Veera',
    artist: 'Sai Abhyankkar, Tippu, Arun Srinivasan',
    album: 'Hot Hits Tamil',
    composer: 'Sai Abhyankkar',
    year: '2025',
    durationSec: 236,
    language: 'tamil',
    mood: 'mass',
    imageUrl: 'https://i.scdn.co/image/ab67706f000000023088e22bf5c76310f42aa673',
    streamUrl: '',
    spotifyTrackId: '2ch1SJBrQ4Q4j6kGDJfbPz',
    spotifyUrl: 'https://open.spotify.com/track/2ch1SJBrQ4Q4j6kGDJfbPz',
    sourceType: 'spotify-catalog',
    sourceLabel: 'Spotify Track',
  },
  {
    id: 'sp_3eYaxbCWJ9gj4OqGVekwgm',
    title: 'One Name',
    artist: 'Anirudh Ravichander, Super Subu',
    album: 'Hot Hits Tamil',
    composer: 'Anirudh Ravichander',
    year: '2025',
    durationSec: 204,
    language: 'tamil',
    mood: 'mass',
    imageUrl: 'https://i.scdn.co/image/ab67706f000000023088e22bf5c76310f42aa673',
    streamUrl: '',
    spotifyTrackId: '3eYaxbCWJ9gj4OqGVekwgm',
    spotifyUrl: 'https://open.spotify.com/track/3eYaxbCWJ9gj4OqGVekwgm',
    sourceType: 'spotify-catalog',
    sourceLabel: 'Spotify Track',
  },
];


