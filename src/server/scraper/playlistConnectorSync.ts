import type { Playlist, Song } from '../../types/music.ts';
import type {
  AudioLinkVerificationResult,
  ExtractedMetadataRecord,
  SongMatchCandidate,
} from '../../types/scraper.ts';
import {
  classifyTamilMood,
  cleanSpotifyTrackTitle,
  isPreviewStreamUrl,
  sanitizeHttpUrl,
} from '../../utils/tamilPlaylistEngine.ts';
import type { ScraperRepository } from '../db/scraperRepository.ts';
import { getAutoPlaylists } from '../tamilCatalog.ts';
import { verifyAudioDownloadLinksBatch } from './audioLinkVerifier.ts';
import type { ScraperEngine } from './engine.ts';

export interface ConnectorPlaylistMatchUpdate {
  playlistId: string;
  songId: string;
  streamUrl: string;
  audioFormat: string | null;
  audioVerified: boolean;
  audioFileSizeLabel: string | null;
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
  queriesRun: number;
  extractedCount: number;
  foundLinksCount: number;
  verifiedLinksCount: number;
  rejectedLinksCount: number;
  robotsBlockedCount: number;
  matchedCount: number;
  error: string | null;
}

export interface PlaylistConnectorSyncResult {
  enabledCount: number;
  searchedQueriesCount: number;
  totalSongsScanned: number;
  foundLinksCount: number;
  verifiedLinksCount: number;
  rejectedLinksCount: number;
  robotsBlockedCount: number;
  loadedSongs: Song[];
  matchedUpdates: ConnectorPlaylistMatchUpdate[];
  syncedPlaylists: Playlist[];
  connectorReports: ConnectorSyncReport[];
}

function buildBitrateLabel(format: string | null | undefined, sizeLabel: string | null | undefined): string | undefined {
  const parts = [format || '', sizeLabel || ''].filter(Boolean);
  return parts.length > 0 ? parts.join(' · ') : undefined;
}

function extractedToSong(
  ext: ExtractedMetadataRecord,
  verification?: AudioLinkVerificationResult
): Song {
  const verifiedUrl =
    verification?.verified && verification.finalUrl
      ? sanitizeHttpUrl(verification.finalUrl) || ''
      : verification?.verified
        ? sanitizeHttpUrl(ext.audioUrl) || ''
        : '';
  const safeAudio = verifiedUrl && !isPreviewStreamUrl(verifiedUrl) ? verifiedUrl : '';
  const safeArt = sanitizeHttpUrl(ext.artwork) || '';
  const yearStr = ext.releaseYear ? String(ext.releaseYear) : '';
  const format = verification?.detectedFormat || ext.audioFormat || null;
  const sizeLabel = verification?.fileSizeLabel || ext.audioFileSizeLabel || null;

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
    sourceLabel: safeAudio
      ? format
        ? `${ext.source} · Verified ${format}`
        : `${ext.source} · Verified`
      : ext.source,
    bitrateLabel: safeAudio ? buildBitrateLabel(format, sizeLabel) : undefined,
    isPreview: false,
    movie: ext.movie ?? undefined,
    lyricist: ext.lyricist ?? undefined,
    sourceReference: ext.sourceReference ?? undefined,
  };
}

/**
 * Collects deduplicated song search queries across the target playlist (if given)
 * and all remaining playlists so multi-source connectors can search every playlist song.
 */
export function buildMultiSourcePlaylistQueries(
  targetPlaylists: Playlist[],
  playlistId?: string,
  explicitQueries?: string[],
  maxQueries = 40
): string[] {
  const seen = new Set<string>();
  const queries: string[] = [];
  const cap = Math.min(80, Math.max(1, maxQueries));

  const pushQuery = (q: string | undefined) => {
    if (!q || queries.length >= cap) return;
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
      for (const song of targetPl.songs) {
        if (!song.streamUrl || isPreviewStreamUrl(song.streamUrl)) {
          pushQuery(song.title);
        }
        if (queries.length >= cap) break;
      }
      if (queries.length === 0) {
        for (const song of targetPl.songs) {
          pushQuery(song.title);
          if (queries.length >= cap) break;
        }
      }
    }
  } else {
    const maxLen = Math.max(0, ...targetPlaylists.map((p) => p.songs.length));
    for (let idx = 0; idx < maxLen && queries.length < cap; idx += 1) {
      for (const pl of targetPlaylists) {
        const song = pl.songs[idx];
        if (!song) continue;
        if (!song.streamUrl || isPreviewStreamUrl(song.streamUrl)) {
          pushQuery(song.title);
        }
        if (queries.length >= cap) break;
      }
    }
  }

  if (queries.length === 0) {
    for (const fallback of ['Munbe Vaa', 'Arabic Kuthu', 'Vaseegara']) {
      if (queries.length >= cap) break;
      pushQuery(fallback);
    }
  }

  return queries.slice(0, cap);
}

export async function syncActiveConnectorsToPlaylists(
  params: {
    playlists?: Playlist[];
    playlistId?: string;
    queries?: string[];
    maxQueries?: number;
    includeCatalogPlaylists?: boolean;
  },
  deps: { repo: ScraperRepository; engine: ScraperEngine }
): Promise<PlaylistConnectorSyncResult> {
  const enabledSources = deps.repo
    .listSources()
    .filter((s) => s.enabled && s.id !== 'itunes_tamil_metadata');

  if (enabledSources.length === 0) {
    return {
      enabledCount: 0,
      searchedQueriesCount: 0,
      totalSongsScanned: 0,
      foundLinksCount: 0,
      verifiedLinksCount: 0,
      rejectedLinksCount: 0,
      robotsBlockedCount: 0,
      loadedSongs: [],
      matchedUpdates: [],
      syncedPlaylists: [],
      connectorReports: [],
    };
  }

  const clientPlaylists = Array.isArray(params.playlists) ? params.playlists.slice(0, 40) : [];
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

  const totalSongsScanned = combinedPlaylists.reduce((acc, pl) => acc + pl.songs.length, 0);
  const queries = buildMultiSourcePlaylistQueries(
    combinedPlaylists,
    params.playlistId,
    params.queries,
    params.maxQueries ?? 30
  );

  const loadedSongsMap = new Map<string, Song>();
  const matchedUpdateMap = new Map<string, ConnectorPlaylistMatchUpdate>();
  const syncedPlaylists: Playlist[] = [];
  const connectorReports: ConnectorSyncReport[] = [];

  let totalFoundLinks = 0;
  let totalVerifiedLinks = 0;
  let totalRejectedLinks = 0;
  let totalRobotsBlocked = 0;

  const verifierFetcher = deps.engine.getOutboundFetcher();
  const securityOpts = deps.engine.getSecurityOptions();

  for (const src of enabledSources) {
    let extractedCount = 0;
    let matchedCount = 0;
    let queriesRun = 0;
    let lastError: string | null = null;
    let hadSuccess = false;
    const perSourceSongsMap = new Map<string, Song>();
    const perSourceCheckedUrls = new Map<string, AudioLinkVerificationResult>();

    const isCatalogSource = src.config.search?.queryParameter === '';
    const perSourceLimit = Math.min(
      queries.length,
      Math.max(1, Math.min(src.config.rateLimit?.requestsPerMinute ?? 20, params.maxQueries ?? 30))
    );
    const sourceQueries = isCatalogSource
      ? [params.queries?.[0]?.trim() || 'Tamil 2026']
      : queries.slice(0, perSourceLimit);

    for (const q of sourceQueries) {
      try {
        queriesRun += 1;
        const res = await deps.engine.searchSource(src.id, q, combinedPlaylists);
        hadSuccess = true;
        extractedCount += res.results.length;

        // Collect all discovered download URLs from this search batch and verify before syncing
        const urlsToVerify: string[] = [];
        for (const ext of res.results) {
          const candidateUrl = sanitizeHttpUrl(ext.audioUrl);
          if (candidateUrl && !perSourceCheckedUrls.has(candidateUrl)) {
            urlsToVerify.push(candidateUrl);
          }
        }

        if (urlsToVerify.length > 0) {
          const verifiedMap = await verifyAudioDownloadLinksBatch(urlsToVerify, {
            fetcher: verifierFetcher,
            respectRobotsTxt: src.config.respectRobotsTxt !== false,
            skipDnsCheck: securityOpts.skipDnsCheck,
            allowHttp: securityOpts.allowHttp,
            concurrency: 5,
          });
          for (const [u, vr] of verifiedMap.entries()) {
            perSourceCheckedUrls.set(u, vr);
          }
        }

        const byExtractedId = new Map<string, ExtractedMetadataRecord>();
        for (const ext of res.results) {
          const candidateUrl = sanitizeHttpUrl(ext.audioUrl);
          const verification = candidateUrl ? perSourceCheckedUrls.get(candidateUrl) : undefined;
          if (verification) {
            deps.repo.updateExtractedAudioVerification(ext.id, verification);
            ext.audioVerified = verification.verified;
            ext.audioVerifyStatus = verification.status;
            ext.audioVerifyReason = verification.reason;
            ext.audioContentType = verification.contentType;
            ext.audioFileSize = verification.contentLength;
            ext.audioFileSizeLabel = verification.fileSizeLabel;
            ext.audioCheckedAt = verification.checkedAt;
            if (verification.detectedFormat) {
              ext.audioFormat = verification.detectedFormat;
            }
          }
          byExtractedId.set(ext.id, ext);

          const song = extractedToSong(ext, verification);
          const dedupeKey =
            song.streamUrl ||
            `${song.title.toLowerCase()}::${song.album.toLowerCase()}::${song.artist.toLowerCase()}`;
          if (!loadedSongsMap.has(dedupeKey)) {
            loadedSongsMap.set(dedupeKey, song);
          }
          if (!perSourceSongsMap.has(dedupeKey)) {
            perSourceSongsMap.set(dedupeKey, song);
          }
        }

        const autoLinks: SongMatchCandidate[] = res.matches.filter(
          (m) => m.confidence >= 0.7 || m.priority <= 2
        );

        for (const match of autoLinks) {
          if (!match.extractedId) continue;
          const ext = byExtractedId.get(match.extractedId);
          if (!ext) continue;

          const candidateUrl = sanitizeHttpUrl(ext.audioUrl);
          const verification = candidateUrl ? perSourceCheckedUrls.get(candidateUrl) : undefined;
          // Strictly sync ONLY verified playable audio links as streamUrl
          const verifiedStreamUrl =
            verification?.verified && !isPreviewStreamUrl(verification.finalUrl || candidateUrl || '')
              ? sanitizeHttpUrl(verification.finalUrl || candidateUrl) || ''
              : '';

          // If this record had an unverified/broken/robots-blocked audio URL and no other useful metadata, skip
          const hasUsefulUpdate = Boolean(
            verifiedStreamUrl || ext.artwork || ext.musicDirector || ext.movie || ext.sourceReference
          );
          if (!hasUsefulUpdate) continue;

          const updateKey = `${match.playlistId}::${match.songId}`;
          const existingUpdate = matchedUpdateMap.get(updateKey);
          const format = verification?.detectedFormat || ext.audioFormat || null;
          const sizeLabel = verification?.fileSizeLabel || ext.audioFileSizeLabel || null;

          // Upgrade existing metadata-only match if this source provides a verified playable audio stream
          if (!existingUpdate || (!existingUpdate.streamUrl && verifiedStreamUrl)) {
            matchedUpdateMap.set(updateKey, {
              playlistId: match.playlistId,
              songId: match.songId,
              streamUrl: verifiedStreamUrl || existingUpdate?.streamUrl || '',
              audioFormat: verifiedStreamUrl
                ? format
                : existingUpdate?.audioFormat ?? null,
              audioVerified: Boolean(verifiedStreamUrl || existingUpdate?.audioVerified),
              audioFileSizeLabel: verifiedStreamUrl
                ? sizeLabel
                : existingUpdate?.audioFileSizeLabel ?? null,
              sourceLabel: verifiedStreamUrl
                ? format
                  ? `${ext.source} · Verified ${format}`
                  : `${ext.source} · Verified`
                : existingUpdate?.sourceLabel || ext.source,
              artwork: sanitizeHttpUrl(ext.artwork) ?? existingUpdate?.artwork ?? null,
              album: ext.album ?? existingUpdate?.album ?? null,
              musicDirector: ext.musicDirector ?? existingUpdate?.musicDirector ?? null,
              releaseYear: ext.releaseYear ?? existingUpdate?.releaseYear ?? null,
              movie: ext.movie ?? existingUpdate?.movie ?? null,
              lyricist: ext.lyricist ?? existingUpdate?.lyricist ?? null,
              sourceReference: ext.sourceReference ?? existingUpdate?.sourceReference ?? null,
            });
            if (!existingUpdate) {
              matchedCount += 1;
            }
          }
        }
      } catch (err) {
        lastError = err instanceof Error ? err.message : 'Connector request failed.';
        if (/HTTP 40[134]|robots\.txt|rate limit|not permitted|Blocked/i.test(lastError)) {
          break;
        }
      }
    }

    let srcFoundLinks = 0;
    let srcVerifiedLinks = 0;
    let srcRejectedLinks = 0;
    let srcRobotsBlocked = 0;
    for (const vr of perSourceCheckedUrls.values()) {
      srcFoundLinks += 1;
      if (vr.verified) {
        srcVerifiedLinks += 1;
      } else {
        srcRejectedLinks += 1;
        if (vr.status === 'robots_blocked') {
          srcRobotsBlocked += 1;
        }
      }
    }

    totalFoundLinks += srcFoundLinks;
    totalVerifiedLinks += srcVerifiedLinks;
    totalRejectedLinks += srcRejectedLinks;
    totalRobotsBlocked += srcRobotsBlocked;

    const sourceSongs = Array.from(perSourceSongsMap.values()).slice(0, 500);
    if (sourceSongs.length > 0) {
      const isIsaiMini = src.id === 'isaimini_mobile';
      syncedPlaylists.push({
        id: `connector-${src.id}`,
        name: isIsaiMini ? 'IsaiMini Tamil Songs (2026)' : src.name,
        description: isIsaiMini
          ? 'Synced live from https://www.isaimini.mobile/ via Multi-Source Scraper Studio.'
          : `Synced directly from ${src.baseUrl} (${srcVerifiedLinks} verified playable links) via Scraper Studio.`,
        accentColor: '#1DB954',
        isAuto: false,
        coverUrl: sourceSongs.find((s) => s.imageUrl)?.imageUrl,
        songs: sourceSongs,
        createdAt: new Date().toISOString(),
      });
    }

    connectorReports.push({
      id: src.id,
      name: src.name,
      baseUrl: src.baseUrl,
      ok: hadSuccess && !lastError,
      queriesRun,
      extractedCount,
      foundLinksCount: srcFoundLinks,
      verifiedLinksCount: srcVerifiedLinks,
      rejectedLinksCount: srcRejectedLinks,
      robotsBlockedCount: srcRobotsBlocked,
      matchedCount,
      error: hadSuccess ? null : lastError,
    });
  }

  return {
    enabledCount: enabledSources.length,
    searchedQueriesCount: queries.length,
    totalSongsScanned,
    foundLinksCount: totalFoundLinks,
    verifiedLinksCount: totalVerifiedLinks,
    rejectedLinksCount: totalRejectedLinks,
    robotsBlockedCount: totalRobotsBlocked,
    loadedSongs: Array.from(loadedSongsMap.values()),
    matchedUpdates: Array.from(matchedUpdateMap.values()),
    syncedPlaylists,
    connectorReports,
  };
}
