import type { Playlist, Song } from '../../types/music';
import type { ExtractedMetadataRecord, SongMatchCandidate } from '../../types/scraper';
import { classifyTamilMood, cleanSpotifyTrackTitle, sanitizeHttpUrl } from '../../utils/tamilPlaylistEngine';
import type { ScraperRepository } from '../db/scraperRepository';
import { getAutoPlaylists } from '../tamilCatalog';
import type { ScraperEngine } from './engine';

export interface ConnectorPlaylistMatchUpdate {
  playlistId: string;
  songId: string;
  streamUrl: string;
  audioFormat: string | null;
  sourceLabel: string;
  artwork: string | null;
  album: string | null;
  musicDirector: string | null;
  releaseYear: number | null;
  movie: string | null;
  lyricist: string | null;
  sourceReference: string | null;
}

export interface ConnectorSyncReport {
  id: string;
  name: string;
  baseUrl: string;
  ok: boolean;
  extractedCount: number;
  matchedCount: number;
  error: string | null;
}

export interface PlaylistConnectorSyncResult {
  enabledCount: number;
  loadedSongs: Song[];
  matchedUpdates: ConnectorPlaylistMatchUpdate[];
  connectorReports: ConnectorSyncReport[];
}

function extractedToSong(ext: ExtractedMetadataRecord): Song {
  const safeAudio = sanitizeHttpUrl(ext.audioUrl) || '';
  const safeArt = sanitizeHttpUrl(ext.artwork) || '';
  const yearStr = ext.releaseYear ? String(ext.releaseYear) : '';

  return {
    id: `conn_${ext.sourceId}_${ext.id}`,
    title: ext.title,
    artist: ext.artist || 'Tamil Artist',
    album: ext.album || ext.movie || ext.source,
    composer: ext.musicDirector || ext.artist || 'Tamil Cinema',
    year: yearStr,
    durationSec: 210,
    language: 'tamil',
    mood: classifyTamilMood({
      title: ext.title,
      album: ext.album ?? undefined,
      artist: ext.artist ?? undefined,
      composer: ext.musicDirector ?? undefined,
      year: yearStr || undefined,
    }),
    imageUrl: safeArt,
    streamUrl: safeAudio,
    sourceType: safeAudio ? 'custom-audio' : 'spotify-catalog',
    sourceLabel: ext.audioFormat ? `${ext.source} (${ext.audioFormat})` : ext.source,
    bitrateLabel: ext.audioFormat || undefined,
    movie: ext.movie ?? undefined,
    lyricist: ext.lyricist ?? undefined,
    sourceReference: ext.sourceReference ?? undefined,
  };
}

function buildConnectorQueries(
  targetPlaylists: Playlist[],
  playlistId?: string,
  explicitQueries?: string[]
): string[] {
  const seen = new Set<string>();
  const queries: string[] = [];

  const pushQuery = (q: string | undefined) => {
    if (!q) return;
    const clean = cleanSpotifyTrackTitle(q).trim();
    if (clean.length < 2) return;
    const key = clean.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    queries.push(clean);
  };

  if (explicitQueries && explicitQueries.length > 0) {
    for (const q of explicitQueries) pushQuery(q);
  }

  if (playlistId) {
    const targetPl = targetPlaylists.find((p) => p.id === playlistId);
    if (targetPl) {
      for (const song of targetPl.songs.slice(0, 4)) {
        pushQuery(song.title);
        if (queries.length >= 3) break;
      }
    }
  }

  if (queries.length === 0) {
    for (const pl of targetPlaylists) {
      for (const song of pl.songs.slice(0, 2)) {
        pushQuery(song.title);
        if (queries.length >= 3) break;
      }
      if (queries.length >= 3) break;
    }
  }

  for (const fallback of ['Munbe Vaa', 'Arabic Kuthu', 'Vaseegara']) {
    if (queries.length >= 3) break;
    pushQuery(fallback);
  }

  return queries.slice(0, 3);
}

export async function syncActiveConnectorsToPlaylists(
  params: {
    playlists?: Playlist[];
    playlistId?: string;
    queries?: string[];
    includeCatalogPlaylists?: boolean;
  },
  deps: { repo: ScraperRepository; engine: ScraperEngine }
): Promise<PlaylistConnectorSyncResult> {
  const enabledSources = deps.repo.listSources().filter((s) => s.enabled);
  if (enabledSources.length === 0) {
    return {
      enabledCount: 0,
      loadedSongs: [],
      matchedUpdates: [],
      connectorReports: [],
    };
  }

  const clientPlaylists = Array.isArray(params.playlists) ? params.playlists.slice(0, 30) : [];
  let combinedPlaylists = clientPlaylists;

  if (params.includeCatalogPlaylists !== false) {
    try {
      const autoData = await getAutoPlaylists(false);
      const seen = new Set(clientPlaylists.map((p) => p.id));
      combinedPlaylists = [
        ...clientPlaylists,
        ...autoData.playlists.filter((p) => !seen.has(p.id)),
      ];
    } catch {
      // Fallback to client playlists only
    }
  }

  const queries = buildConnectorQueries(combinedPlaylists, params.playlistId, params.queries);
  const loadedSongsMap = new Map<string, Song>();
  const matchedUpdateMap = new Map<string, ConnectorPlaylistMatchUpdate>();
  const connectorReports: ConnectorSyncReport[] = [];

  for (const src of enabledSources) {
    let extractedCount = 0;
    let matchedCount = 0;
    let lastError: string | null = null;
    let hadSuccess = false;

    for (const q of queries) {
      try {
        const res = await deps.engine.searchSource(src.id, q, combinedPlaylists);
        hadSuccess = true;
        extractedCount += res.results.length;

        const byExtractedId = new Map<string, ExtractedMetadataRecord>(
          res.results.map((r) => [r.id, r])
        );

        for (const ext of res.results) {
          const song = extractedToSong(ext);
          const dedupeKey = song.streamUrl || `${song.title.toLowerCase()}::${song.artist.toLowerCase()}`;
          if (!loadedSongsMap.has(dedupeKey)) {
            loadedSongsMap.set(dedupeKey, song);
          }
        }

        const autoLinks: SongMatchCandidate[] = res.matches.filter(
          (m) => m.confidence >= 0.72 || m.priority <= 2
        );

        for (const match of autoLinks) {
          if (!match.extractedId) continue;
          const ext = byExtractedId.get(match.extractedId);
          if (!ext) continue;
          const safeAudio = sanitizeHttpUrl(ext.audioUrl);
          if (!safeAudio) continue;

          const updateKey = `${match.playlistId}::${match.songId}`;
          if (!matchedUpdateMap.has(updateKey)) {
            matchedUpdateMap.set(updateKey, {
              playlistId: match.playlistId,
              songId: match.songId,
              streamUrl: safeAudio,
              audioFormat: ext.audioFormat,
              sourceLabel: ext.audioFormat ? `${ext.source} (${ext.audioFormat})` : ext.source,
              artwork: sanitizeHttpUrl(ext.artwork) ?? null,
              album: ext.album,
              musicDirector: ext.musicDirector,
              releaseYear: ext.releaseYear,
              movie: ext.movie,
              lyricist: ext.lyricist,
              sourceReference: ext.sourceReference,
            });
            matchedCount += 1;
          }
        }
      } catch (err) {
        lastError = err instanceof Error ? err.message : 'Connector request failed.';
        // Stop probing further queries on blocking errors (403, robots, rate limit)
        if (/HTTP 40[134]|robots\.txt|rate limit|not permitted|Blocked/i.test(lastError)) {
          break;
        }
      }
    }

    connectorReports.push({
      id: src.id,
      name: src.name,
      baseUrl: src.baseUrl,
      ok: hadSuccess && !lastError,
      extractedCount,
      matchedCount,
      error: hadSuccess ? null : lastError,
    });
  }

  return {
    enabledCount: enabledSources.length,
    loadedSongs: Array.from(loadedSongsMap.values()),
    matchedUpdates: Array.from(matchedUpdateMap.values()),
    connectorReports,
  };
}
