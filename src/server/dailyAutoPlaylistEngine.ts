import fs from 'node:fs';
import path from 'node:path';
import {
  AUTO_PLAYLIST_DEFINITIONS,
  FALLBACK_SPOTIFY_TAMIL_TRACKS,
  SPOTIFY_TAMIL_DIRECTORY,
} from '../catalog/tamilCatalogData.ts';
import type {
  DailyEngineSyncStatus,
  Playlist,
  Song,
  VisitedSpotifyPlaylistSummary,
} from '../types/music.ts';
import {
  buildDailyAutoMixes,
  buildNewSongsPlaylist,
  buildUpdatedSpotifyPlaylists,
  getLocalDateKey,
  scoreTamilTrackFreshness,
  type VisitedSpotifyPlaylistInput,
} from '../utils/dailyPlaylistEngine.ts';
import { buildAutoPlaylist, deduplicateSongs } from '../utils/tamilPlaylistEngine.ts';
import {
  buildSpotifySongRecord,
  extractSpotifyPlaylistViaRepo,
  fetchLiveSpotifyTamilPool,
  inferYearFromPlaylistName,
  searchPublicSpotifyPlaylists,
} from './tamilCatalog.ts';

export interface DailyAutoEnginePayload {
  playlists: Playlist[];
  newSongsPlaylist: Playlist;
  dailyMixes: Playlist[];
  updatedSpotifyPlaylists: Playlist[];
  featuredSongs: Song[];
  engineStatus: DailyEngineSyncStatus;
}

const AUTO_SYNC_INTERVAL_MS = 4 * 60 * 60 * 1000; // Re-visit Spotify every 4 hours or on day rollover
const SPOTIFY_TARGET_DIRECTORY_IDS = [
  'sp-latest-tamil',
  'sp-trending-now-tamil',
  'sp-hot-hits-tamil',
  'sp-radar-tamil-2026',
  'sp-latest-love-tamil',
  'sp-latest-dance-tamil',
  'sp-tamil-indie',
  'sp-rap-91-tamil',
];

let MEMORY_DAILY_SNAPSHOT: DailyAutoEnginePayload | null = null;
let IN_FLIGHT_ENGINE_RUN: Promise<DailyAutoEnginePayload> | null = null;
let SCHEDULER_TIMER: ReturnType<typeof setInterval> | null = null;

function resolveSnapshotPath(): string {
  const configured = process.env.DAILY_PLAYLISTS_PATH?.trim();
  if (configured === ':memory:') return ':memory:';
  return path.resolve(configured || path.join(process.cwd(), 'data', 'daily-playlists-snapshot.json'));
}

function readSnapshotFromDisk(): DailyAutoEnginePayload | null {
  const filePath = resolveSnapshotPath();
  if (filePath === ':memory:') return null;
  try {
    if (!fs.existsSync(filePath)) return null;
    const raw = fs.readFileSync(filePath, 'utf8');
    const parsed = JSON.parse(raw) as DailyAutoEnginePayload;
    if (
      !parsed ||
      !parsed.engineStatus?.dateKey ||
      !parsed.newSongsPlaylist ||
      !Array.isArray(parsed.dailyMixes) ||
      !Array.isArray(parsed.playlists)
    ) {
      return null;
    }
    return {
      ...parsed,
      engineStatus: {
        ...parsed.engineStatus,
        sourceMode: 'cached-snapshot',
      },
    };
  } catch {
    return null;
  }
}

function writeSnapshotToDisk(payload: DailyAutoEnginePayload): void {
  const filePath = resolveSnapshotPath();
  if (filePath === ':memory:') return;
  try {
    const dir = path.dirname(filePath);
    fs.mkdirSync(dir, { recursive: true });
    const tmpPath = `${filePath}.${process.pid}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(payload), 'utf8');
    fs.renameSync(tmpPath, filePath);
  } catch {
    // Non-fatal persistence error
  }
}

function isSnapshotFreshForToday(snapshot: DailyAutoEnginePayload | null): boolean {
  if (!snapshot) return false;
  const todayKey = getLocalDateKey();
  if (snapshot.engineStatus.dateKey !== todayKey) return false;
  const syncedMs = Date.parse(snapshot.engineStatus.lastSyncedAt);
  if (!Number.isFinite(syncedMs)) return false;
  return Date.now() - syncedMs < AUTO_SYNC_INTERVAL_MS;
}

async function visitDirectorySpotifyPlaylist(dirId: string): Promise<VisitedSpotifyPlaylistInput | null> {
  const item = SPOTIFY_TAMIL_DIRECTORY.find((d) => d.id === dirId);
  if (!item) return null;
  try {
    const extracted = await extractSpotifyPlaylistViaRepo(item.spotifyPlaylistId);
    const inferredYear = inferYearFromPlaylistName(item.name);
    const cover = extracted.coverUrl || item.coverUrl || '';
    const songs = deduplicateSongs(
      extracted.tracks.slice(0, 65).map((t, idx) =>
        buildSpotifySongRecord({
          title: t.title,
          artist: t.artist,
          album: item.name,
          year: inferredYear,
          durationSec: t.durationSec,
          imageUrl: cover,
          spotifyTrackId: t.spotifyTrackId,
          index: idx,
          fallbackPrefix: item.id,
        })
      )
    );
    if (songs.length === 0) return null;
    return {
      id: item.id,
      spotifyId: item.spotifyPlaylistId,
      name: item.name,
      description: item.description,
      category: item.category,
      coverUrl: cover,
      accentColor: item.accentColor,
      spotifyUrl: `https://open.spotify.com/playlist/${item.spotifyPlaylistId}`,
      songs,
    };
  } catch {
    return null;
  }
}

async function discoverAndVisitLiveNewTamilSpotifyPlaylists(
  alreadyVisitedSpotifyIds: Set<string>
): Promise<VisitedSpotifyPlaylistInput[]> {
  try {
    const [q1, q2] = await Promise.all([
      searchPublicSpotifyPlaylists('new tamil songs 2026'),
      searchPublicSpotifyPlaylists('latest tamil trending 2026'),
    ]);

    const liveCandidates = [...q1, ...q2].filter(
      (item) =>
        item.source === 'spotify-live' &&
        item.spotifyId &&
        !alreadyVisitedSpotifyIds.has(item.spotifyId) &&
        !/\b(telugu|hindi|bollywood|malayalam|kannada|punjabi|marathi|bhojpuri)\b/i.test(item.name)
    );

    const uniqueLive = new Map<string, (typeof liveCandidates)[number]>();
    for (const c of liveCandidates) {
      if (!uniqueLive.has(c.spotifyId)) {
        uniqueLive.set(c.spotifyId, c);
      }
      if (uniqueLive.size >= 4) break;
    }

    const settled = await Promise.allSettled(
      Array.from(uniqueLive.values()).map(async (item): Promise<VisitedSpotifyPlaylistInput | null> => {
        try {
          const extracted = await extractSpotifyPlaylistViaRepo(item.spotifyId);
          const name = extracted.name || item.name;
          const cover = extracted.coverUrl || item.coverUrl || '';
          const songs = deduplicateSongs(
            extracted.tracks.slice(0, 50).map((t, idx) =>
              buildSpotifySongRecord({
                title: t.title,
                artist: t.artist,
                album: name,
                year: '2026',
                durationSec: t.durationSec,
                imageUrl: cover,
                spotifyTrackId: t.spotifyTrackId,
                index: idx,
                fallbackPrefix: `live_${item.spotifyId.slice(0, 8)}`,
              })
            )
          );
          if (songs.length < 5) return null;
          return {
            id: `live-${item.spotifyId}`,
            spotifyId: item.spotifyId,
            name,
            description: `Discovered live on Spotify ("${name}") with ${songs.length} updated Tamil tracks.`,
            category: 'Live Search',
            coverUrl: cover,
            accentColor: '#1DB954',
            spotifyUrl: item.spotifyUrl,
            songs,
          };
        } catch {
          return null;
        }
      })
    );

    const out: VisitedSpotifyPlaylistInput[] = [];
    for (const res of settled) {
      if (res.status === 'fulfilled' && res.value) {
        out.push(res.value);
      }
    }
    return out;
  } catch {
    return [];
  }
}

export async function runDailySpotifyPlaylistEngine(options: {
  forceRefresh?: boolean;
  refreshNonce?: string;
} = {}): Promise<DailyAutoEnginePayload> {
  if (!options.forceRefresh) {
    if (isSnapshotFreshForToday(MEMORY_DAILY_SNAPSHOT)) {
      return MEMORY_DAILY_SNAPSHOT!;
    }
    const diskSnap = readSnapshotFromDisk();
    if (isSnapshotFreshForToday(diskSnap)) {
      MEMORY_DAILY_SNAPSHOT = diskSnap;
      return diskSnap!;
    }
  }

  if (IN_FLIGHT_ENGINE_RUN) {
    return IN_FLIGHT_ENGINE_RUN;
  }

  IN_FLIGHT_ENGINE_RUN = (async () => {
    const now = new Date();
    const nowIso = now.toISOString();
    const dateKey = getLocalDateKey(now);
    const nextAutoSyncAt = new Date(now.getTime() + AUTO_SYNC_INTERVAL_MS).toISOString();
    const nonce = options.refreshNonce || (options.forceRefresh ? String(Date.now()) : '0');

    // Stage 1: Visit official Spotify new-release & trending Tamil playlists + general composer pool concurrently
    const [dirSettled, catalogPool] = await Promise.all([
      Promise.allSettled(SPOTIFY_TARGET_DIRECTORY_IDS.map((id) => visitDirectorySpotifyPlaylist(id))),
      fetchLiveSpotifyTamilPool(Boolean(options.forceRefresh)),
    ]);

    const visitedInputs: VisitedSpotifyPlaylistInput[] = [];
    const visitedSpotifyIds = new Set<string>();
    for (const res of dirSettled) {
      if (res.status === 'fulfilled' && res.value) {
        visitedInputs.push(res.value);
        visitedSpotifyIds.add(res.value.spotifyId);
      }
    }

    // Stage 2: Search Spotify live for newly updated 2026 Tamil playlists and visit top hits
    const liveDiscovered = await discoverAndVisitLiveNewTamilSpotifyPlaylists(visitedSpotifyIds);
    for (const item of liveDiscovered) {
      if (!visitedSpotifyIds.has(item.spotifyId)) {
        visitedInputs.push(item);
        visitedSpotifyIds.add(item.spotifyId);
      }
    }

    const freshSongsPool = deduplicateSongs([
      ...visitedInputs.flatMap((v) => v.songs),
      ...catalogPool.filter((s) => Number.parseInt(s.year || '0', 10) >= 2024),
    ]);
    const combinedPool = deduplicateSongs([
      ...freshSongsPool,
      ...catalogPool,
      ...FALLBACK_SPOTIFY_TAMIL_TRACKS,
    ]);

    const newSongsPlaylist = buildNewSongsPlaylist({
      dateKey,
      freshSongs: freshSongsPool.length > 0 ? freshSongsPool : combinedPool,
      visitedSourcesCount: visitedInputs.length,
      refreshNonce: nonce,
      nowIso,
    });

    const dailyMixes = buildDailyAutoMixes({
      dateKey,
      freshPool: freshSongsPool.length > 0 ? freshSongsPool : combinedPool,
      catalogPool: combinedPool,
      refreshNonce: nonce,
      nowIso,
    });

    const updatedSpotifyPlaylists = buildUpdatedSpotifyPlaylists({
      dateKey,
      visitedSources: visitedInputs,
      nowIso,
    });

    const classicAutoPlaylists = AUTO_PLAYLIST_DEFINITIONS.map((def) => {
      const built = buildAutoPlaylist(def, combinedPool);
      if (def.spotifyPlaylistId) {
        built.spotifyPlaylistId = def.spotifyPlaylistId;
        built.spotifyUrl = `https://open.spotify.com/playlist/${def.spotifyPlaylistId}`;
      }
      if (built.songs.length === 0) {
        built.songs = combinedPool.slice(0, 15);
      }
      return built;
    });

    const playlistsMap = new Map<string, Playlist>();
    for (const pl of [
      newSongsPlaylist,
      ...dailyMixes,
      ...updatedSpotifyPlaylists.slice(0, 8),
      ...classicAutoPlaylists,
    ]) {
      if (!playlistsMap.has(pl.id)) {
        playlistsMap.set(pl.id, pl);
      }
    }

    const featuredSongs = deduplicateSongs([
      ...newSongsPlaylist.songs,
      ...dailyMixes.flatMap((m) => m.songs.slice(0, 6)),
      ...combinedPool,
    ])
      .sort((a, b) => scoreTamilTrackFreshness(b) - scoreTamilTrackFreshness(a))
      .slice(0, 30);

    const visitedSummaries: VisitedSpotifyPlaylistSummary[] = visitedInputs.map((v) => ({
      spotifyId: v.spotifyId,
      name: v.name,
      category: v.category,
      trackCount: v.songs.length,
      spotifyUrl: v.spotifyUrl,
      coverUrl: v.coverUrl,
    }));

    const payload: DailyAutoEnginePayload = {
      playlists: Array.from(playlistsMap.values()),
      newSongsPlaylist,
      dailyMixes,
      updatedSpotifyPlaylists,
      featuredSongs,
      engineStatus: {
        dateKey,
        lastSyncedAt: nowIso,
        nextAutoSyncAt,
        spotifyPlaylistsVisited: visitedSummaries,
        newSongsCount: newSongsPlaylist.songs.length,
        updatedPlaylistsCount: updatedSpotifyPlaylists.length,
        dailyMixesCount: dailyMixes.length,
        totalUniqueSongs: combinedPool.length,
        sourceMode: visitedInputs.length > 0 ? 'spotify-live' : 'fallback',
      },
    };

    MEMORY_DAILY_SNAPSHOT = payload;
    writeSnapshotToDisk(payload);
    return payload;
  })();

  try {
    return await IN_FLIGHT_ENGINE_RUN;
  } finally {
    IN_FLIGHT_ENGINE_RUN = null;
  }
}

export function getDailyEngineStatus(): DailyEngineSyncStatus | null {
  if (MEMORY_DAILY_SNAPSHOT) {
    return MEMORY_DAILY_SNAPSHOT.engineStatus;
  }
  const disk = readSnapshotFromDisk();
  if (disk) {
    MEMORY_DAILY_SNAPSHOT = disk;
    return disk.engineStatus;
  }
  return null;
}

export function startDailyPlaylistScheduler(): void {
  if (SCHEDULER_TIMER) return;

  // Non-blocking startup warmup if snapshot missing or stale
  const existing = readSnapshotFromDisk();
  if (existing && isSnapshotFreshForToday(existing)) {
    MEMORY_DAILY_SNAPSHOT = existing;
  } else {
    setTimeout(() => {
      void runDailySpotifyPlaylistEngine({ forceRefresh: false }).catch(() => {
        // Ignore background warmup errors; on-demand requests retry
      });
    }, 1500);
  }

  SCHEDULER_TIMER = setInterval(() => {
    const current = MEMORY_DAILY_SNAPSHOT || readSnapshotFromDisk();
    if (!isSnapshotFreshForToday(current)) {
      void runDailySpotifyPlaylistEngine({ forceRefresh: true }).catch(() => {
        // Keep previous snapshot on transient failure
      });
    }
  }, 30 * 60 * 1000);
  SCHEDULER_TIMER.unref?.();
}

export function stopDailyPlaylistScheduler(): void {
  if (SCHEDULER_TIMER) {
    clearInterval(SCHEDULER_TIMER);
    SCHEDULER_TIMER = null;
  }
}
