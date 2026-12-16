import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';

export type NativeMediaActionType =
  | 'play'
  | 'pause'
  | 'toggle'
  | 'next'
  | 'previous'
  | 'stop'
  | 'seekto';

export interface NativeMediaActionEvent {
  action: NativeMediaActionType;
  positionSec?: number;
}

export interface NotificationPermissionResult {
  granted: boolean;
  state: 'granted' | 'denied' | 'prompt';
}

export interface PlaybackMetadataPayload {
  title: string;
  artist: string;
  album: string;
  artworkUrl?: string;
  isPlaying: boolean;
  positionSec: number;
  durationSec: number;
}

interface IsaiMediaPluginInterface {
  getNotificationStatus(): Promise<NotificationPermissionResult>;
  requestNotificationAccess(): Promise<NotificationPermissionResult>;
  updatePlaybackState(payload: PlaybackMetadataPayload): Promise<{ ok: boolean }>;
  clearNotification(): Promise<{ ok: boolean }>;
  addListener(
    eventName: 'mediaAction',
    listenerFunc: (event: NativeMediaActionEvent) => void
  ): Promise<PluginListenerHandle>;
}

const IsaiMediaPlugin = registerPlugin<IsaiMediaPluginInterface>('IsaiMedia');

export function isNativeAndroidApp(): boolean {
  try {
    return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
  } catch {
    return false;
  }
}

export async function checkPlaybackNotificationPermission(): Promise<NotificationPermissionResult> {
  if (isNativeAndroidApp()) {
    try {
      return await IsaiMediaPlugin.getNotificationStatus();
    } catch {
      return { granted: false, state: 'prompt' };
    }
  }

  if (typeof Notification === 'undefined') {
    return { granted: true, state: 'granted' };
  }

  if (Notification.permission === 'granted') {
    return { granted: true, state: 'granted' };
  }
  if (Notification.permission === 'denied') {
    return { granted: false, state: 'denied' };
  }
  return { granted: false, state: 'prompt' };
}

export async function requestPlaybackNotificationPermission(): Promise<NotificationPermissionResult> {
  if (isNativeAndroidApp()) {
    try {
      return await IsaiMediaPlugin.requestNotificationAccess();
    } catch {
      return { granted: false, state: 'prompt' };
    }
  }

  if (typeof Notification === 'undefined') {
    return { granted: true, state: 'granted' };
  }

  if (Notification.permission === 'granted') {
    return { granted: true, state: 'granted' };
  }

  try {
    const result = await Notification.requestPermission();
    if (result === 'granted') {
      return { granted: true, state: 'granted' };
    }
    if (result === 'denied') {
      return { granted: false, state: 'denied' };
    }
    return { granted: false, state: 'prompt' };
  } catch {
    return { granted: false, state: 'prompt' };
  }
}

export async function syncNativePlaybackNotification(payload: PlaybackMetadataPayload): Promise<void> {
  if (!isNativeAndroidApp()) return;
  try {
    await IsaiMediaPlugin.updatePlaybackState(payload);
  } catch {
    // Ignore when native service is unavailable
  }
}

export async function clearNativePlaybackNotification(): Promise<void> {
  if (!isNativeAndroidApp()) return;
  try {
    await IsaiMediaPlugin.clearNotification();
  } catch {
    // Ignore cleanup errors
  }
}

export async function addNativeMediaActionListener(
  handler: (event: NativeMediaActionEvent) => void
): Promise<(() => void) | null> {
  if (!isNativeAndroidApp()) return null;
  try {
    const handle = await IsaiMediaPlugin.addListener('mediaAction', handler);
    return () => {
      void handle.remove();
    };
  } catch {
    return null;
  }
}
