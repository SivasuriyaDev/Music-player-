import Hls, { type LoaderCallbacks, type LoaderConfiguration, type LoaderContext } from 'hls.js';
import type { Playlist, Song } from '../types/music.ts';
import { fetchNativeBinaryBlob, isNativeMobileRuntime } from './mobileApiFallback.ts';
import { resolveApiUrl } from './safeFetchJson.ts';

const DB_NAME = 'isaistream_offline_v1';
const DB_VERSION = 1;
const TRACKS_STORE = 'tracks';
const PLAYLISTS_STORE = 'playlists';

export interface OfflineTrackRecord {
  trackKey: string;
  songIds: string[];
  song: Song;
  kind: 'blob' | 'hls';
  mimeType?: string;
  blob?: Blob;
  hlsVariantText?: string;
  hlsSegments?: ArrayBuffer[];
  hlsKeys?: ArrayBuffer[];
  coverBlob?: Blob;
  sizeBytes: number;
  downloadedAt: string;
  pinned: boolean;
  playlistIds: string[];
}

export interface OfflineTrackSummary {
  trackKey: string;
  songIds: string[];
  song: Song;
  kind: 'blob' | 'hls';
  sizeBytes: number;
  downloadedAt: string;
  pinned: boolean;
  playlistIds: string[];
}

export interface OfflinePlaylistRecord {
  playlistId: string;
  playlist: Playlist;
  trackKeys: string[];
  downloadedCount: number;
  totalCount: number;
  sizeBytes: number;
  downloadedAt: string;
}

export interface OfflineSnapshot {
  tracks: OfflineTrackSummary[];
  playlists: OfflinePlaylistRecord[];
  downloadedTrackKeys: Set<string>;
  downloadedSongIds: Set<string>;
  downloadedPlaylistIds: Set<string>;
  totalBytes: number;
}

export interface OfflinePlaybackResult {
  kind: 'blob' | 'hls';
  trackKey: string;
  objectUrl?: string;
  manifestUrl?: string;
  variantText?: string;
  segments?: ArrayBuffer[];
  keys?: ArrayBuffer[];
  coverUrl?: string;
  cleanup: () => void;
}

export interface PlaylistDownloadProgress {
  playlistId: string;
  completed: number;
  total: number;
  succeeded: number;
  currentTitle?: string;
}

export function buildOfflineTrackKey(
  title?: string,
  artist?: string,
  fallbackId?: string
): string {
  const cleanTitle = (title || '')
    .toLowerCase()
    .replace(/\([^)]*\)|\[[^\]]*\]/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
  const primaryArtist =
    (artist || '')
      .split(/,|&|\bfeat\.?\b|\bft\.?\b|\|/i)[0]
      ?.toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim() ?? '';
  if (cleanTitle) return `${cleanTitle}::${primaryArtist}`;
  return fallbackId ? `id::${fallbackId}` : '';
}

export function formatOfflineBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 MB';
  const mb = bytes / (1024 * 1024);
  if (mb < 0.1) {
    return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  }
  if (mb < 100) return `${mb.toFixed(1)} MB`;
  if (mb < 1024) return `${Math.round(mb)} MB`;
  return `${(mb / 1024).toFixed(2)} GB`;
}

function isHlsStream(song: Song): boolean {
  if (!song.streamUrl) return false;
  return (
    Boolean(song.isHls) ||
    song.sourceType === 'gaana-hls' ||
    song.streamUrl.includes('/api/tamil/gaana-hls') ||
    /\.m3u8(\?|$)/i.test(song.streamUrl)
  );
}

let dbPromise: Promise<IDBDatabase> | null = null;

function openOfflineDb(): Promise<IDBDatabase> {
  if (typeof indexedDB === 'undefined') {
    return Promise.reject(new Error('Offline storage is unavailable in this browser.'));
  }
  if (dbPromise) return dbPromise;

  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(TRACKS_STORE)) {
        db.createObjectStore(TRACKS_STORE, { keyPath: 'trackKey' });
      }
      if (!db.objectStoreNames.contains(PLAYLISTS_STORE)) {
        db.createObjectStore(PLAYLISTS_STORE, { keyPath: 'playlistId' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => {
      dbPromise = null;
      reject(req.error ?? new Error('Unable to open offline storage.'));
    };
  });

  return dbPromise;
}

function requestToPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed'));
  });
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new Error('Transaction aborted'));
    tx.onerror = () => reject(tx.error ?? new Error('Transaction failed'));
  });
}

async function getTrackByKey(trackKey: string): Promise<OfflineTrackRecord | undefined> {
  const db = await openOfflineDb();
  const tx = db.transaction(TRACKS_STORE, 'readonly');
  const store = tx.objectStore(TRACKS_STORE);
  return requestToPromise(store.get(trackKey));
}

async function findTrackRecord(song: Song): Promise<OfflineTrackRecord | undefined> {
  const trackKey = buildOfflineTrackKey(song.title, song.artist, song.id);
  if (trackKey) {
    const exact = await getTrackByKey(trackKey);
    if (exact) return exact;
  }
  const db = await openOfflineDb();
  const tx = db.transaction(TRACKS_STORE, 'readonly');
  const all = (await requestToPromise(tx.objectStore(TRACKS_STORE).getAll())) as OfflineTrackRecord[];
  return all.find(
    (rec) =>
      rec.songIds.includes(song.id) ||
      rec.song.id === song.id ||
      (rec.trackKey === trackKey && Boolean(trackKey))
  );
}

export async function listOfflineSnapshot(): Promise<OfflineSnapshot> {
  try {
    const db = await openOfflineDb();
    const tx = db.transaction([TRACKS_STORE, PLAYLISTS_STORE], 'readonly');
    const [rawTracks, rawPlaylists] = await Promise.all([
      requestToPromise(tx.objectStore(TRACKS_STORE).getAll()) as Promise<OfflineTrackRecord[]>,
      requestToPromise(tx.objectStore(PLAYLISTS_STORE).getAll()) as Promise<OfflinePlaylistRecord[]>,
    ]);

    const tracks: OfflineTrackSummary[] = rawTracks
      .map((rec) => ({
        trackKey: rec.trackKey,
        songIds: Array.isArray(rec.songIds) ? rec.songIds : [rec.song.id],
        song: rec.song,
        kind: rec.kind,
        sizeBytes: rec.sizeBytes || 0,
        downloadedAt: rec.downloadedAt,
        pinned: Boolean(rec.pinned),
        playlistIds: Array.isArray(rec.playlistIds) ? rec.playlistIds : [],
      }))
      .sort((a, b) => Date.parse(b.downloadedAt) - Date.parse(a.downloadedAt));

    const playlists = [...rawPlaylists].sort(
      (a, b) => Date.parse(b.downloadedAt) - Date.parse(a.downloadedAt)
    );

    const downloadedTrackKeys = new Set<string>();
    const downloadedSongIds = new Set<string>();
    let totalBytes = 0;

    for (const t of tracks) {
      downloadedTrackKeys.add(t.trackKey);
      downloadedSongIds.add(t.song.id);
      for (const sid of t.songIds) downloadedSongIds.add(sid);
      totalBytes += t.sizeBytes;
    }

    const downloadedPlaylistIds = new Set(playlists.map((p) => p.playlistId));

    return {
      tracks,
      playlists,
      downloadedTrackKeys,
      downloadedSongIds,
      downloadedPlaylistIds,
      totalBytes,
    };
  } catch {
    return {
      tracks: [],
      playlists: [],
      downloadedTrackKeys: new Set(),
      downloadedSongIds: new Set(),
      downloadedPlaylistIds: new Set(),
      totalBytes: 0,
    };
  }
}

async function fetchCoverBlobBestEffort(imageUrl?: string): Promise<Blob | undefined> {
  if (!imageUrl || imageUrl.startsWith('blob:') || imageUrl.startsWith('data:')) return undefined;
  try {
    const res = await fetch(imageUrl, { signal: AbortSignal.timeout(6000) });
    if (!res.ok) return undefined;
    const ct = res.headers.get('content-type') || '';
    if (!ct.startsWith('image/')) return undefined;
    const blob = await res.blob();
    if (blob.size === 0 || blob.size > 2 * 1024 * 1024) return undefined;
    return blob;
  } catch {
    return undefined;
  }
}

async function fetchDirectAudioBlob(streamUrl: string, signal?: AbortSignal): Promise<Blob> {
  const tryFetch = async (url: string) => {
    const res = await fetch(url, { signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const ct = (res.headers.get('content-type') || '').toLowerCase();
    if (ct.includes('text/html')) {
      throw new Error('Unexpected HTML response instead of audio');
    }
    const blob = await res.blob();
    if (blob.size < 4096) {
      throw new Error('Downloaded audio file is too small or empty');
    }
    return blob;
  };

  try {
    return await tryFetch(streamUrl);
  } catch (err) {
    if (signal?.aborted) throw err;
    if (/^https:\/\//i.test(streamUrl)) {
      if (isNativeMobileRuntime()) {
        const nativeBlob = await fetchNativeBinaryBlob(streamUrl);
        if (nativeBlob) return nativeBlob;
      }
      const proxyUrl = resolveApiUrl(`/api/tamil/offline-audio?url=${encodeURIComponent(streamUrl)}`);
      return await tryFetch(proxyUrl);
    }
    throw err;
  }
}

function resolveRelativeUrl(rawUri: string, baseHref: string): string {
  return new URL(rawUri, new URL(baseHref, window.location.origin)).href;
}

function pickHighestBandwidthVariantUrl(masterText: string, masterHref: string): string | null {
  const lines = masterText.split(/\r?\n/);
  let bestUrl: string | null = null;
  let bestBw = -1;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]?.trim() || '';
    if (!line.startsWith('#EXT-X-STREAM-INF')) continue;
    const bwMatch = line.match(/BANDWIDTH=(\d+)/i);
    const bw = bwMatch ? Number.parseInt(bwMatch[1]!, 10) : 0;

    let j = i + 1;
    while (j < lines.length) {
      const next = lines[j]?.trim() || '';
      if (next && !next.startsWith('#')) {
        if (bw >= bestBw) {
          bestBw = bw;
          bestUrl = resolveRelativeUrl(next, masterHref);
        }
        break;
      }
      j += 1;
    }
  }
  return bestUrl;
}

async function fetchHlsPackageForOffline(
  manifestUrl: string,
  trackKey: string,
  signal?: AbortSignal
): Promise<{
  variantText: string;
  segments: ArrayBuffer[];
  keys: ArrayBuffer[];
  sizeBytes: number;
}> {
  const resolvedManifestUrl = resolveApiUrl(manifestUrl);
  const masterRes = await fetch(resolvedManifestUrl, { signal });
  if (!masterRes.ok) {
    throw new Error(`HLS playlist error (${masterRes.status})`);
  }
  const masterText = await masterRes.text();
  if (!masterText.includes('#EXTM3U')) {
    throw new Error('Invalid audio stream playlist.');
  }

  let variantText = masterText;
  let variantHref = resolveRelativeUrl(resolvedManifestUrl, window.location.origin);

  const variantUrl = pickHighestBandwidthVariantUrl(masterText, variantHref);
  if (variantUrl) {
    const vRes = await fetch(variantUrl, { signal });
    if (!vRes.ok) {
      throw new Error(`HLS stream unavailable (${vRes.status})`);
    }
    variantText = await vRes.text();
    variantHref = variantUrl;
  }

  const encodedKey = encodeURIComponent(trackKey);
  const keyTasks: Array<{ index: number; url: string }> = [];
  const segTasks: Array<{ index: number; url: string }> = [];
  const lines = variantText.split(/\r?\n/);

  const rewrittenLines = lines.map((line) => {
    const trimmed = line.trim();
    if (!trimmed) return line;
    if (trimmed.startsWith('#')) {
      return line.replace(/URI="([^"]+)"/gi, (_m, rawUri: string) => {
        const resolved = resolveRelativeUrl(rawUri, variantHref);
        const idx = keyTasks.length;
        keyTasks.push({ index: idx, url: resolved });
        return `URI="offline-hls://${encodedKey}/key/${idx}"`;
      });
    }
    const resolved = resolveRelativeUrl(trimmed, variantHref);
    const idx = segTasks.length;
    segTasks.push({ index: idx, url: resolved });
    return `offline-hls://${encodedKey}/seg/${idx}`;
  });

  if (segTasks.length === 0) {
    throw new Error('No playable segments found in audio stream.');
  }

  const keys: ArrayBuffer[] = new Array(keyTasks.length);
  for (const kt of keyTasks) {
    const res = await fetch(kt.url, { signal });
    if (!res.ok) throw new Error(`Failed to fetch stream key (${res.status})`);
    keys[kt.index] = await res.arrayBuffer();
  }

  const segments: ArrayBuffer[] = new Array(segTasks.length);
  let cursor = 0;
  let totalBytes = keys.reduce((acc, k) => acc + k.byteLength, 0);
  const workerCount = Math.min(4, segTasks.length);

  await Promise.all(
    Array.from({ length: workerCount }).map(async () => {
      while (cursor < segTasks.length) {
        if (signal?.aborted) throw new Error('Download cancelled');
        const task = segTasks[cursor++];
        if (!task) break;
        const res = await fetch(task.url, { signal });
        if (!res.ok) {
          throw new Error(`Segment download failed (${res.status})`);
        }
        const ct = (res.headers.get('content-type') || '').toLowerCase();
        if (ct.includes('text/html')) {
          throw new Error('Unexpected CDN HTML response while caching segment');
        }
        const buf = await res.arrayBuffer();
        segments[task.index] = buf;
        totalBytes += buf.byteLength;
      }
    })
  );

  return {
    variantText: rewrittenLines.join('\n'),
    segments,
    keys,
    sizeBytes: totalBytes,
  };
}

async function saveTrackRecord(record: OfflineTrackRecord): Promise<void> {
  const db = await openOfflineDb();
  const tx = db.transaction(TRACKS_STORE, 'readwrite');
  tx.objectStore(TRACKS_STORE).put(record);
  await txDone(tx);
}

export async function downloadSongForOffline(
  song: Song,
  options: {
    resolveAudio?: (song: Song) => Promise<Song | null>;
    pinned?: boolean;
    playlistId?: string;
    signal?: AbortSignal;
  } = {}
): Promise<OfflineTrackSummary> {
  let targetSong = song;
  if (!targetSong.streamUrl && options.resolveAudio) {
    const resolved = await options.resolveAudio(targetSong);
    if (resolved) targetSong = resolved;
  }
  if (!targetSong.streamUrl) {
    throw new Error(`No stream available to download "${song.title}".`);
  }

  const trackKey =
    buildOfflineTrackKey(targetSong.title, targetSong.artist, targetSong.id) || `id::${targetSong.id}`;
  const existing = await getTrackByKey(trackKey);

  if (existing && (existing.blob || (existing.hlsSegments && existing.hlsSegments.length > 0))) {
    const nextSongIds = Array.from(new Set([...(existing.songIds || []), song.id, targetSong.id]));
    const nextPlaylistIds = options.playlistId
      ? Array.from(new Set([...(existing.playlistIds || []), options.playlistId]))
      : existing.playlistIds || [];
    const nextPinned = existing.pinned || options.pinned !== false;

    const updated: OfflineTrackRecord = {
      ...existing,
      songIds: nextSongIds,
      playlistIds: nextPlaylistIds,
      pinned: nextPinned,
    };
    await saveTrackRecord(updated);
    return {
      trackKey: updated.trackKey,
      songIds: updated.songIds,
      song: updated.song,
      kind: updated.kind,
      sizeBytes: updated.sizeBytes,
      downloadedAt: updated.downloadedAt,
      pinned: updated.pinned,
      playlistIds: updated.playlistIds,
    };
  }

  const coverBlobPromise = fetchCoverBlobBestEffort(targetSong.imageUrl);
  const nowIso = new Date().toISOString();
  const cleanSong: Song = {
    ...targetSong,
    sourceLabel: 'Offline Ready',
  };

  let record: OfflineTrackRecord;
  if (isHlsStream(targetSong)) {
    const pkg = await fetchHlsPackageForOffline(targetSong.streamUrl, trackKey, options.signal);
    const coverBlob = await coverBlobPromise;
    record = {
      trackKey,
      songIds: Array.from(new Set([song.id, targetSong.id])),
      song: cleanSong,
      kind: 'hls',
      hlsVariantText: pkg.variantText,
      hlsSegments: pkg.segments,
      hlsKeys: pkg.keys,
      coverBlob,
      sizeBytes: pkg.sizeBytes + (coverBlob?.size ?? 0),
      downloadedAt: nowIso,
      pinned: options.pinned !== false,
      playlistIds: options.playlistId ? [options.playlistId] : [],
    };
  } else {
    const blob = await fetchDirectAudioBlob(targetSong.streamUrl, options.signal);
    const coverBlob = await coverBlobPromise;
    record = {
      trackKey,
      songIds: Array.from(new Set([song.id, targetSong.id])),
      song: cleanSong,
      kind: 'blob',
      mimeType: blob.type || 'audio/mp4',
      blob,
      coverBlob,
      sizeBytes: blob.size + (coverBlob?.size ?? 0),
      downloadedAt: nowIso,
      pinned: options.pinned !== false,
      playlistIds: options.playlistId ? [options.playlistId] : [],
    };
  }

  await saveTrackRecord(record);
  return {
    trackKey: record.trackKey,
    songIds: record.songIds,
    song: record.song,
    kind: record.kind,
    sizeBytes: record.sizeBytes,
    downloadedAt: record.downloadedAt,
    pinned: record.pinned,
    playlistIds: record.playlistIds,
  };
}

export async function downloadPlaylistForOffline(
  playlist: Playlist,
  options: {
    resolveSongsBatch?: (songs: Song[]) => Promise<Song[]>;
    resolveSingleSong?: (song: Song) => Promise<Song | null>;
    onProgress?: (progress: PlaylistDownloadProgress) => void;
    signal?: AbortSignal;
  } = {}
): Promise<OfflinePlaylistRecord> {
  let songs = playlist.songs;
  if (songs.some((s) => !s.streamUrl) && options.resolveSongsBatch) {
    songs = await options.resolveSongsBatch(songs);
  }

  const total = songs.length;
  let completed = 0;
  let succeeded = 0;
  let totalBytes = 0;
  const trackKeys: string[] = [];

  options.onProgress?.({
    playlistId: playlist.id,
    completed: 0,
    total,
    succeeded: 0,
    currentTitle: songs[0]?.title,
  });

  let cursor = 0;
  const concurrency = 2;

  await Promise.all(
    Array.from({ length: Math.min(concurrency, Math.max(1, total)) }).map(async () => {
      while (cursor < songs.length) {
        if (options.signal?.aborted) break;
        const song = songs[cursor++];
        if (!song) break;
        try {
          const saved = await downloadSongForOffline(song, {
            resolveAudio: options.resolveSingleSong,
            pinned: false,
            playlistId: playlist.id,
            signal: options.signal,
          });
          trackKeys.push(saved.trackKey);
          succeeded += 1;
          totalBytes += saved.sizeBytes;
        } catch {
          // Continue remaining tracks cleanly if an individual track fails
        } finally {
          completed += 1;
          options.onProgress?.({
            playlistId: playlist.id,
            completed,
            total,
            succeeded,
            currentTitle: song.title,
          });
        }
      }
    })
  );

  if (options.signal?.aborted) {
    throw new Error('Playlist download cancelled.');
  }
  if (succeeded === 0 && total > 0) {
    throw new Error(`Could not download tracks in "${playlist.name}".`);
  }

  const uniqueKeys = Array.from(new Set(trackKeys));
  const record: OfflinePlaylistRecord = {
    playlistId: playlist.id,
    playlist: {
      ...playlist,
      songs,
    },
    trackKeys: uniqueKeys,
    downloadedCount: uniqueKeys.length,
    totalCount: total,
    sizeBytes: totalBytes,
    downloadedAt: new Date().toISOString(),
  };

  const db = await openOfflineDb();
  const tx = db.transaction(PLAYLISTS_STORE, 'readwrite');
  tx.objectStore(PLAYLISTS_STORE).put(record);
  await txDone(tx);

  return record;
}

export async function getOfflineTrackPlayback(song: Song): Promise<OfflinePlaybackResult | null> {
  try {
    const rec = await findTrackRecord(song);
    if (!rec) return null;

    const coverUrl = rec.coverBlob ? URL.createObjectURL(rec.coverBlob) : undefined;
    if (rec.kind === 'blob' && rec.blob) {
      const objectUrl = URL.createObjectURL(rec.blob);
      return {
        kind: 'blob',
        trackKey: rec.trackKey,
        objectUrl,
        coverUrl,
        cleanup: () => {
          URL.revokeObjectURL(objectUrl);
          if (coverUrl) URL.revokeObjectURL(coverUrl);
        },
      };
    }

    if (rec.kind === 'hls' && rec.hlsVariantText && rec.hlsSegments) {
      const encodedKey = encodeURIComponent(rec.trackKey);
      return {
        kind: 'hls',
        trackKey: rec.trackKey,
        manifestUrl: `offline-hls://${encodedKey}/playlist.m3u8`,
        variantText: rec.hlsVariantText,
        segments: rec.hlsSegments,
        keys: rec.hlsKeys ?? [],
        coverUrl,
        cleanup: () => {
          if (coverUrl) URL.revokeObjectURL(coverUrl);
        },
      };
    }

    return null;
  } catch {
    return null;
  }
}

export function createOfflineHlsLoaderClass(playback: {
  variantText: string;
  segments: ArrayBuffer[];
  keys: ArrayBuffer[];
}) {
  const BaseLoader = Hls.DefaultConfig.loader;
  return class OfflineHlsLoader extends BaseLoader {
    override load(
      context: LoaderContext,
      config: LoaderConfiguration,
      callbacks: LoaderCallbacks<LoaderContext>
    ): void {
      const url = context.url || '';
      if (!url.startsWith('offline-hls://')) {
        super.load(context, config, callbacks);
        return;
      }

      this.context = context;
      queueMicrotask(() => {
        if (this.stats.aborted) return;
        const now = performance.now();
        this.stats.loading = { start: now, first: now, end: now };

        if (url.endsWith('/playlist.m3u8')) {
          const text = playback.variantText;
          this.stats.loaded = text.length;
          this.stats.total = text.length;
          callbacks.onSuccess({ url, data: text }, this.stats, context, null);
          return;
        }

        const segMatch = url.match(/\/seg\/(\d+)$/);
        if (segMatch) {
          const idx = Number.parseInt(segMatch[1]!, 10);
          const buf = playback.segments[idx];
          if (!buf) {
            callbacks.onError({ code: 404, text: 'Offline segment missing' }, context, null, this.stats);
            return;
          }
          const copy = buf.slice(0);
          this.stats.loaded = copy.byteLength;
          this.stats.total = copy.byteLength;
          callbacks.onSuccess({ url, data: copy }, this.stats, context, null);
          return;
        }

        const keyMatch = url.match(/\/key\/(\d+)$/);
        if (keyMatch) {
          const idx = Number.parseInt(keyMatch[1]!, 10);
          const buf = playback.keys[idx];
          if (!buf) {
            callbacks.onError({ code: 404, text: 'Offline key missing' }, context, null, this.stats);
            return;
          }
          const copy = buf.slice(0);
          this.stats.loaded = copy.byteLength;
          this.stats.total = copy.byteLength;
          callbacks.onSuccess({ url, data: copy }, this.stats, context, null);
          return;
        }

        callbacks.onError({ code: 404, text: 'Unknown offline resource' }, context, null, this.stats);
      });
    }
  };
}

export async function deleteOfflineTrack(trackKeyOrSong: string | Song): Promise<void> {
  const trackKey =
    typeof trackKeyOrSong === 'string'
      ? trackKeyOrSong
      : buildOfflineTrackKey(trackKeyOrSong.title, trackKeyOrSong.artist, trackKeyOrSong.id);
  if (!trackKey) return;

  const db = await openOfflineDb();
  const tx = db.transaction([TRACKS_STORE, PLAYLISTS_STORE], 'readwrite');
  const tracksStore = tx.objectStore(TRACKS_STORE);
  const playlistsStore = tx.objectStore(PLAYLISTS_STORE);

  const rec = (await requestToPromise(tracksStore.get(trackKey))) as OfflineTrackRecord | undefined;
  const removedSize = rec?.sizeBytes || 0;
  tracksStore.delete(trackKey);

  const allPlaylists = (await requestToPromise(playlistsStore.getAll())) as OfflinePlaylistRecord[];
  for (const pl of allPlaylists) {
    if (!pl.trackKeys.includes(trackKey)) continue;
    const nextKeys = pl.trackKeys.filter((k) => k !== trackKey);
    if (nextKeys.length === 0) {
      playlistsStore.delete(pl.playlistId);
    } else {
      playlistsStore.put({
        ...pl,
        trackKeys: nextKeys,
        downloadedCount: nextKeys.length,
        sizeBytes: Math.max(0, pl.sizeBytes - removedSize),
      });
    }
  }

  await txDone(tx);
}

export async function deleteOfflinePlaylist(playlistId: string): Promise<void> {
  const db = await openOfflineDb();
  const tx = db.transaction([TRACKS_STORE, PLAYLISTS_STORE], 'readwrite');
  const tracksStore = tx.objectStore(TRACKS_STORE);
  const playlistsStore = tx.objectStore(PLAYLISTS_STORE);

  playlistsStore.delete(playlistId);

  const allTracks = (await requestToPromise(tracksStore.getAll())) as OfflineTrackRecord[];
  for (const rec of allTracks) {
    if (!rec.playlistIds?.includes(playlistId)) continue;
    const remainingPlaylists = rec.playlistIds.filter((id) => id !== playlistId);
    if (!rec.pinned && remainingPlaylists.length === 0) {
      tracksStore.delete(rec.trackKey);
    } else {
      tracksStore.put({
        ...rec,
        playlistIds: remainingPlaylists,
      });
    }
  }

  await txDone(tx);
}

export async function clearAllOfflineDownloads(): Promise<void> {
  const db = await openOfflineDb();
  const tx = db.transaction([TRACKS_STORE, PLAYLISTS_STORE], 'readwrite');
  tx.objectStore(TRACKS_STORE).clear();
  tx.objectStore(PLAYLISTS_STORE).clear();
  await txDone(tx);
}
