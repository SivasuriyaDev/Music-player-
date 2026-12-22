import type { Song } from '../types/music';

export type PlaybackErrorDecision =
  | 'treat-as-ended'
  | 'refresh-stream'
  | 'skip-next'
  | 'stop-error';

export function isDirectCorsSupportedAudioHost(hostname: string): boolean {
  const host = hostname.trim().toLowerCase();
  return (
    host === 'saavncdn.com' ||
    host.endsWith('.saavncdn.com') ||
    host === 'jiosaavn.com' ||
    host.endsWith('.jiosaavn.com')
  );
}

export function getNextQueueIndex(queue: readonly Song[], currentSongId?: string | null): number {
  if (queue.length === 0) return -1;
  if (!currentSongId) return 0;
  const idx = queue.findIndex((s) => s.id === currentSongId);
  return idx >= 0 ? (idx + 1) % queue.length : 0;
}

export function getUpcomingUnresolvedTracks(
  queue: readonly Song[],
  currentSongId: string | null | undefined,
  isPlayable: (song: Song) => boolean,
  count = 3
): Song[] {
  if (queue.length === 0 || count <= 0) return [];
  const startIdx = currentSongId ? queue.findIndex((s) => s.id === currentSongId) : -1;
  const baseIdx = startIdx >= 0 ? startIdx : 0;
  const maxScan = Math.min(queue.length - 1, Math.max(count * 2, count));
  const results: Song[] = [];
  const seen = new Set<string>();

  for (let step = 1; step <= maxScan && results.length < count; step += 1) {
    const candidate = queue[(baseIdx + step) % queue.length];
    if (!candidate || candidate.id === currentSongId || seen.has(candidate.id)) continue;
    seen.add(candidate.id);
    if (!isPlayable(candidate)) {
      results.push(candidate);
    }
  }
  return results;
}

export function isNearTrackEnd(currentTimeSec: number, durationSec: number): boolean {
  if (!Number.isFinite(currentTimeSec) || !Number.isFinite(durationSec)) return false;
  if (durationSec <= 10) return false;
  return currentTimeSec >= Math.max(0, durationSec - 2.5);
}

export function decidePlaybackErrorAction(params: {
  hasAttemptedStreamRefresh: boolean;
  consecutiveErrors: number;
  queueLength: number;
  currentTimeSec: number;
  durationSec: number;
  allowSkip: boolean;
}): PlaybackErrorDecision {
  if (isNearTrackEnd(params.currentTimeSec, params.durationSec)) {
    return 'treat-as-ended';
  }
  if (!params.hasAttemptedStreamRefresh) {
    return 'refresh-stream';
  }
  const maxAutoSkips = Math.min(Math.max(params.queueLength - 1, 0), 5);
  if (params.allowSkip && maxAutoSkips > 0 && params.consecutiveErrors < maxAutoSkips) {
    return 'skip-next';
  }
  return 'stop-error';
}
