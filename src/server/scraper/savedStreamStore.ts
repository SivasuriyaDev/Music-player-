import fs from 'node:fs';
import path from 'node:path';
import type { Playlist, Song } from '../../types/music.ts';
import { normalizeTransliteratedText } from '../../utils/songMatcher.ts';
import {
  cleanSpotifyTrackTitle,
  isPreviewStreamUrl,
  isPrivateOrLocalHost,
  preferTrackArtwork,
} from '../../utils/tamilPlaylistEngine.ts';
import { isAllowedGaanaCdnUrl } from './gaanaResolver.ts';
import { isAllowedJioSaavnCdnUrl } from './jiosaavnResolver.ts';

export type SavedPlaybackType = 'jiosaavn-aac' | 'gaana-hls' | 'direct-audio';

export interface SavedStreamEntry {
  key: string;
  normalizedTitle: string;
  normalizedArtist: string;
  title: string;
  artist: string;
  album: string;
  playbackType: SavedPlaybackType;
  streamUrl: string;
  isHls: boolean;
  durationSec: number | null;
  audioFormat: string | null;
  sourceLabel: string | null;
  artwork: string | null;
  savedAt: string;
}

const GAANA_TOKEN_TTL_MS = 2 * 60 * 60 * 1000; // 2 hours for Akamai hdnea HLS tokens

function extractPrimaryArtist(artist?: string): string {
  if (!artist) return '';
  return artist.split(/,|&|\bfeat\.?\b|\bft\.?\b|\|/i)[0]?.trim() ?? '';
}

export function buildSavedTrackKeys(title: string, artist?: string): {
  key: string;
  normalizedTitle: string;
  normalizedArtist: string;
} {
  const cleanTitle = cleanSpotifyTrackTitle(title).trim() || title.trim();
  const normalizedTitle = normalizeTransliteratedText(cleanTitle);
  const normalizedArtist = normalizeTransliteratedText(extractPrimaryArtist(artist));
  return {
    key: `${normalizedTitle}::${normalizedArtist}`,
    normalizedTitle,
    normalizedArtist,
  };
}

export function isValidSavedStreamUrl(rawUrl: string | null | undefined, playbackType?: string | null): boolean {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  const trimmed = rawUrl.trim();
  if (!trimmed || isPreviewStreamUrl(trimmed)) return false;

  if (trimmed.startsWith('/api/tamil/gaana-hls?url=')) {
    try {
      const inner = new URL(trimmed, 'http://localhost').searchParams.get('url');
      return Boolean(inner && isAllowedGaanaCdnUrl(inner));
    } catch {
      return false;
    }
  }

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return false;
    if (parsed.username || parsed.password) return false;
    if (isPrivateOrLocalHost(parsed.hostname)) return false;
    if (playbackType === 'gaana-hls' && !isAllowedGaanaCdnUrl(trimmed)) {
      return false;
    }
    if (playbackType === 'jiosaavn-aac' && !isAllowedJioSaavnCdnUrl(trimmed)) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export function resolveSavedStreamsFilePath(overridePath?: string): string {
  const configured = overridePath?.trim() || process.env.SAVED_STREAMS_PATH?.trim();
  if (configured === ':memory:') return ':memory:';
  const target = configured || path.join(process.cwd(), 'data', 'saved-streams.json');
  return path.resolve(target);
}

export class SavedStreamStore {
  private readonly filePath: string;
  private readonly entries = new Map<string, SavedStreamEntry>();
  private readonly byTitle = new Map<string, SavedStreamEntry[]>();
  private flushTimer: ReturnType<typeof setTimeout> | null = null;
  private updatedAt: string | null = null;

  constructor(filePath?: string) {
    this.filePath = resolveSavedStreamsFilePath(filePath);
    this.loadFromDisk();
  }

  private indexEntry(entry: SavedStreamEntry): void {
    this.entries.set(entry.key, entry);
    const list = this.byTitle.get(entry.normalizedTitle) ?? [];
    const idx = list.findIndex((item) => item.key === entry.key);
    if (idx >= 0) {
      list[idx] = entry;
    } else {
      list.push(entry);
    }
    this.byTitle.set(entry.normalizedTitle, list);
  }

  private removeFromIndex(key: string): void {
    const existing = this.entries.get(key);
    if (!existing) return;
    this.entries.delete(key);
    const list = this.byTitle.get(existing.normalizedTitle);
    if (list) {
      const filtered = list.filter((item) => item.key !== key);
      if (filtered.length > 0) {
        this.byTitle.set(existing.normalizedTitle, filtered);
      } else {
        this.byTitle.delete(existing.normalizedTitle);
      }
    }
  }

  private loadFromDisk(): void {
    if (this.filePath === ':memory:') return;
    try {
      if (!fs.existsSync(this.filePath)) return;
      const raw = fs.readFileSync(this.filePath, 'utf8');
      const parsed = JSON.parse(raw) as {
        updatedAt?: string;
        tracks?: SavedStreamEntry[];
      };
      if (!Array.isArray(parsed.tracks)) return;
      for (const item of parsed.tracks) {
        if (
          !item ||
          typeof item.title !== 'string' ||
          typeof item.streamUrl !== 'string' ||
          !isValidSavedStreamUrl(item.streamUrl, item.playbackType)
        ) {
          continue;
        }
        const keys = buildSavedTrackKeys(item.title, item.artist);
        if (!keys.normalizedTitle) continue;
        this.indexEntry({
          key: keys.key,
          normalizedTitle: keys.normalizedTitle,
          normalizedArtist: keys.normalizedArtist,
          title: item.title,
          artist: item.artist || 'Tamil Artist',
          album: item.album || '',
          playbackType: item.playbackType || 'jiosaavn-aac',
          streamUrl: item.streamUrl,
          isHls: Boolean(item.isHls) || item.playbackType === 'gaana-hls',
          durationSec: typeof item.durationSec === 'number' ? item.durationSec : null,
          audioFormat: item.audioFormat ?? null,
          sourceLabel: item.sourceLabel ?? null,
          artwork: item.artwork ?? null,
          savedAt: item.savedAt || new Date().toISOString(),
        });
      }
      this.updatedAt = parsed.updatedAt ?? null;
    } catch {
      // Corrupt or unreadable JSON starts cleanly without crashing the server
    }
  }

  flushNow(): void {
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
    if (this.filePath === ':memory:') return;
    try {
      const dir = path.dirname(this.filePath);
      fs.mkdirSync(dir, { recursive: true });
      const payload = JSON.stringify(
        {
          version: 1,
          updatedAt: this.updatedAt ?? new Date().toISOString(),
          count: this.entries.size,
          tracks: Array.from(this.entries.values()),
        },
        null,
        2
      );
      const tmpPath = `${this.filePath}.tmp`;
      fs.writeFileSync(tmpPath, payload, 'utf8');
      fs.renameSync(tmpPath, this.filePath);
    } catch {
      // Ignore disk write failure on read-only environments
    }
  }

  private scheduleFlush(): void {
    if (this.filePath === ':memory:') return;
    if (this.flushTimer) return;
    this.flushTimer = setTimeout(() => {
      this.flushNow();
    }, 250);
    if (typeof this.flushTimer.unref === 'function') {
      this.flushTimer.unref();
    }
  }

  private isFresh(entry: SavedStreamEntry): boolean {
    if (!isValidSavedStreamUrl(entry.streamUrl, entry.playbackType)) return false;
    if (entry.playbackType === 'gaana-hls') {
      const savedMs = Date.parse(entry.savedAt);
      if (!Number.isFinite(savedMs)) return false;
      return Date.now() - savedMs < GAANA_TOKEN_TTL_MS;
    }
    // JioSaavnPy static CDN URLs and verified direct MP3/FLAC URLs stay valid across sessions
    return true;
  }

  getSavedStream(title: string, artist?: string): SavedStreamEntry | null {
    const { key, normalizedTitle, normalizedArtist } = buildSavedTrackKeys(title, artist);
    if (!normalizedTitle) return null;

    const exact = this.entries.get(key);
    if (exact && this.isFresh(exact)) {
      return exact;
    }

    const candidates = this.byTitle.get(normalizedTitle);
    if (!candidates || candidates.length === 0) return null;

    for (const cand of candidates) {
      if (!this.isFresh(cand)) continue;
      if (!normalizedArtist || !cand.normalizedArtist) {
        return cand;
      }
      if (
        cand.normalizedArtist === normalizedArtist ||
        cand.normalizedArtist.includes(normalizedArtist) ||
        normalizedArtist.includes(cand.normalizedArtist)
      ) {
        return cand;
      }
    }
    return null;
  }

  saveResolvedStream(input: {
    title: string;
    artist?: string;
    album?: string;
    playbackType: SavedPlaybackType;
    streamUrl: string;
    isHls?: boolean;
    durationSec?: number | null;
    audioFormat?: string | null;
    sourceLabel?: string | null;
    artwork?: string | null;
  }): SavedStreamEntry | null {
    if (!isValidSavedStreamUrl(input.streamUrl, input.playbackType)) {
      return null;
    }
    const keys = buildSavedTrackKeys(input.title, input.artist);
    if (!keys.normalizedTitle) return null;

    const now = new Date().toISOString();
    const entry: SavedStreamEntry = {
      key: keys.key,
      normalizedTitle: keys.normalizedTitle,
      normalizedArtist: keys.normalizedArtist,
      title: input.title.trim(),
      artist: (input.artist || 'Tamil Artist').trim(),
      album: (input.album || '').trim(),
      playbackType: input.playbackType,
      streamUrl: input.streamUrl.trim(),
      isHls: Boolean(input.isHls) || input.playbackType === 'gaana-hls',
      durationSec: typeof input.durationSec === 'number' && input.durationSec > 0 ? input.durationSec : null,
      audioFormat: input.audioFormat ?? null,
      sourceLabel: input.sourceLabel ?? null,
      artwork: input.artwork ?? null,
      savedAt: now,
    };

    this.indexEntry(entry);
    this.updatedAt = now;
    this.scheduleFlush();
    return entry;
  }

  deleteSavedStream(title: string, artist?: string): boolean {
    const { key, normalizedTitle, normalizedArtist } = buildSavedTrackKeys(title, artist);
    let removed = false;
    if (this.entries.has(key)) {
      this.removeFromIndex(key);
      removed = true;
    }
    const candidates = this.byTitle.get(normalizedTitle) ?? [];
    for (const cand of [...candidates]) {
      if (
        !normalizedArtist ||
        cand.normalizedArtist === normalizedArtist ||
        cand.normalizedArtist.includes(normalizedArtist)
      ) {
        this.removeFromIndex(cand.key);
        removed = true;
      }
    }
    if (removed) {
      this.updatedAt = new Date().toISOString();
      this.scheduleFlush();
    }
    return removed;
  }

  hydrateSongs(songs: Song[]): Song[] {
    if (this.entries.size === 0 || songs.length === 0) return songs;
    return songs.map((song) => {
      const saved = this.getSavedStream(song.title, song.artist);
      if (!saved) return song;
      const upgradedArtwork = preferTrackArtwork(song.imageUrl, saved.artwork);
      if (song.streamUrl && !isPreviewStreamUrl(song.streamUrl)) {
        return upgradedArtwork !== song.imageUrl
          ? { ...song, imageUrl: upgradedArtwork }
          : song;
      }
      return {
        ...song,
        streamUrl: saved.streamUrl,
        isHls: saved.isHls,
        durationSec:
          saved.durationSec && saved.durationSec > 35 ? saved.durationSec : song.durationSec,
        sourceType:
          saved.playbackType === 'gaana-hls'
            ? 'gaana-hls'
            : saved.playbackType === 'jiosaavn-aac'
              ? 'jiosaavn-aac'
              : 'custom-audio',
        sourceLabel: saved.sourceLabel || 'Saved Link · Full Audio',
        bitrateLabel: saved.audioFormat || (saved.playbackType === 'direct-audio' ? 'MP3' : '320 kbps AAC'),
        isPreview: false,
        imageUrl: upgradedArtwork,
      };
    });
  }

  hydratePlaylists(playlists: Playlist[]): Playlist[] {
    return playlists.map((pl) => ({
      ...pl,
      songs: this.hydrateSongs(pl.songs),
    }));
  }

  listSavedStreams(limit = 1000): SavedStreamEntry[] {
    const all = Array.from(this.entries.values()).filter((entry) => this.isFresh(entry));
    all.sort((a, b) => Date.parse(b.savedAt) - Date.parse(a.savedAt));
    return all.slice(0, Math.max(1, limit));
  }

  importStreams(rawEntries: unknown[]): { imported: number; skipped: number } {
    let imported = 0;
    let skipped = 0;
    for (const raw of rawEntries.slice(0, 2000)) {
      if (!raw || typeof raw !== 'object') {
        skipped += 1;
        continue;
      }
      const item = raw as Record<string, unknown>;
      const title = typeof item.title === 'string' ? item.title.trim().slice(0, 180) : '';
      const artist = typeof item.artist === 'string' ? item.artist.trim().slice(0, 180) : '';
      const album = typeof item.album === 'string' ? item.album.trim().slice(0, 180) : '';
      const streamUrl = typeof item.streamUrl === 'string' ? item.streamUrl.trim().slice(0, 600) : '';
      const rawType = typeof item.playbackType === 'string' ? item.playbackType : 'jiosaavn-aac';
      const playbackType: SavedPlaybackType =
        rawType === 'gaana-hls' || rawType === 'direct-audio' || rawType === 'jiosaavn-aac'
          ? rawType
          : 'jiosaavn-aac';

      if (!title || !isValidSavedStreamUrl(streamUrl, playbackType)) {
        skipped += 1;
        continue;
      }

      const saved = this.saveResolvedStream({
        title,
        artist,
        album,
        playbackType,
        streamUrl,
        isHls: playbackType === 'gaana-hls',
        durationSec: typeof item.durationSec === 'number' ? item.durationSec : null,
        audioFormat: typeof item.audioFormat === 'string' ? item.audioFormat.slice(0, 40) : null,
        sourceLabel: typeof item.sourceLabel === 'string' ? item.sourceLabel.slice(0, 80) : null,
        artwork:
          typeof item.artwork === 'string' && /^https:\/\//i.test(item.artwork)
            ? item.artwork.slice(0, 500)
            : null,
      });
      if (saved) imported += 1;
      else skipped += 1;
    }
    return { imported, skipped };
  }

  getStats(): { count: number; updatedAt: string | null } {
    return {
      count: this.entries.size,
      updatedAt: this.updatedAt,
    };
  }

  clear(): void {
    this.entries.clear();
    this.byTitle.clear();
    this.updatedAt = null;
    this.flushNow();
  }
}
