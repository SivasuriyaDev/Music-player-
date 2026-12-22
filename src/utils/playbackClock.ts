import { useSyncExternalStore } from 'react';

export interface PlaybackClockSnapshot {
  currentTime: number;
  duration: number;
}

let clockState: PlaybackClockSnapshot = {
  currentTime: 0,
  duration: 0,
};

const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) {
    listener();
  }
}

export function getPlaybackClock(): PlaybackClockSnapshot {
  return clockState;
}

export function setPlaybackClock(next: Partial<PlaybackClockSnapshot>): void {
  const nextTime =
    typeof next.currentTime === 'number' && Number.isFinite(next.currentTime)
      ? Math.max(0, next.currentTime)
      : clockState.currentTime;
  const nextDuration =
    typeof next.duration === 'number' && Number.isFinite(next.duration)
      ? Math.max(0, next.duration)
      : clockState.duration;

  if (nextTime === clockState.currentTime && nextDuration === clockState.duration) {
    return;
  }

  clockState = {
    currentTime: nextTime,
    duration: nextDuration,
  };
  emit();
}

export function subscribePlaybackClock(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function usePlaybackClock(): PlaybackClockSnapshot {
  return useSyncExternalStore(subscribePlaybackClock, getPlaybackClock, getPlaybackClock);
}
