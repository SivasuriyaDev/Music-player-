import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { App as CapacitorApp } from '@capacitor/app';
import Hls from 'hls.js';
import {
  ArrowLeft,
  BellRing,
  ChevronLeft,
  ChevronRight,
  Disc3,
  Heart,
  Home,
  Library,
  ListMusic,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import { ArtistView } from './components/ArtistView';
import appLogo from './assets/images/isaistream_app_logo_1797443898962.jpg';
import { AudioStudioModal } from './components/AudioStudioModal';
import { CoverArt } from './components/CoverArt';
import { FullScreenPlayer } from './components/FullScreenPlayer';
import { HomeView, type HomeTab } from './components/HomeView';
import { LibraryView, type LibraryFilter } from './components/LibraryView';
import { AddToPlaylistModal, AutoPlaylistModal } from './components/Modals';
import { MusicPlayerView } from './components/MusicPlayerView';
import { PlayerBar } from './components/PlayerBar';
import { PlaylistDetailView } from './components/PlaylistDetailView';
import { RightPanel } from './components/RightPanel';
import { SearchView } from './components/SearchView';
import { Sidebar } from './components/Sidebar';
import { SpotifyDirectoryView } from './components/SpotifyDirectoryView';
import { TrackTable } from './components/TrackTable';
import type {
  ActiveView,
  DailyEngineSyncStatus,
  PlayingPlaylistContext,
  Playlist,
  RepeatMode,
  Song,
  SpotifyDirectoryItem,
} from './types/music';
import { assignDistinctPlaylistCovers, getLocalDateKey } from './utils/dailyPlaylistEngine';
import {
  sanitizeDspState,
  type DspEngineState,
} from './utils/dspEngine';
import { DSP_STATE_STORAGE_KEY } from './utils/playerState';
import { WebAudioDspProcessor } from './utils/webAudioDspGraph';
import {
  buildOfflineTrackKey,
  clearAllOfflineDownloads,
  createOfflineHlsLoaderClass,
  deleteOfflinePlaylist,
  deleteOfflineTrack,
  downloadPlaylistForOffline,
  downloadSongForOffline,
  getOfflineTrackPlayback,
  listOfflineSnapshot,
  type OfflineSnapshot,
  type PlaylistDownloadProgress,
} from './utils/offlineStore';
import {
  fallbackGenerateAutoPlaylist,
  fallbackGetArtistProfile,
  fallbackGetAutoPlaylists,
  fallbackGetSpotifyDirectory,
  fallbackLoadSpotifyDirectoryPlaylist,
  fallbackResolvePlaylistBatch,
  fallbackResolveSongAudio,
  fallbackSearchTamilSongs,
  isNativeMobileRuntime,
} from './utils/mobileApiFallback';
import { readJsonSafe, resolveApiUrl } from './utils/safeFetchJson';
import {
  addNativeMediaActionListener,
  checkPlaybackNotificationPermission,
  clearNativePlaybackNotification,
  isNativeAndroidApp,
  requestPlaybackNotificationPermission,
  syncNativePlaybackNotification,
} from './utils/nativeMediaBridge';
import { setPlaybackClock } from './utils/playbackClock';
import {
  decidePlaybackErrorAction,
  getUpcomingUnresolvedTracks,
  isDirectCorsSupportedAudioHost,
} from './utils/playbackRecovery';
import {
  formatTotalPlaylistDuration,
  isPreviewStreamUrl,
  preferTrackArtwork,
} from './utils/tamilPlaylistEngine';

const CUSTOM_PLAYLISTS_KEY = 'isaistream_custom_playlists_v1';
const LIKED_SONGS_KEY = 'isaistream_liked_songs_v1';
const RECENT_SONGS_KEY = 'isaistream_recent_songs_v1';
const SAVED_STREAMS_KEY = 'isaistream_saved_streams_v1';
const PLAYBACK_RESUME_KEY = 'isaistream_playback_resume_v1';
const NOTIF_PROMPT_ASKED_KEY = 'isaistream_notif_prompt_asked_v1';
const NOTIF_BANNER_DISMISSED_KEY = 'isaistream_notif_banner_dismissed_v1';

interface PersistedPlaybackState {
  song: Song;
  queue: Song[];
  currentTime: number;
  duration: number;
  playingPlaylist: PlayingPlaylistContext | null;
  updatedAt: string;
}

interface SavedStreamBinding {
  playbackType: 'direct-audio' | 'gaana-hls' | 'jiosaavn-aac';
  streamUrl: string;
  isHls?: boolean;
  durationSec?: number;
  sourceLabel: string;
  bitrateLabel: string;
  imageUrl?: string;
  isPreview?: boolean;
  title?: string;
  artist?: string;
  savedAt?: string;
}

interface ArtistProfileData {
  name: string;
  tracks: Song[];
  albums: Array<{ name: string; year: string; imageUrl: string; trackCount: number }>;
}

interface NavEntry {
  view: ActiveView;
  playlistId: string | null;
  artistName?: string;
  searchQuery?: string;
  scrollTop?: number;
}

function getNavViewKey(entry: Pick<NavEntry, 'view' | 'playlistId' | 'artistName' | 'searchQuery'>): string {
  if (entry.view === 'playlist') return `playlist:${entry.playlistId ?? ''}`;
  if (entry.view === 'artist') return `artist:${entry.artistName ?? ''}`;
  if (entry.view === 'search') return `search:${entry.searchQuery ?? ''}`;
  return entry.view;
}

function pushBrowserHistory(extraState?: Record<string, unknown>): void {
  try {
    window.history.pushState({ isaiApp: true, ...(extraState || {}) }, '');
  } catch {
    // Ignore history restrictions
  }
}

function isStandaloneDisplayMode(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return (
      window.matchMedia?.('(display-mode: standalone)').matches === true ||
      Boolean((window.navigator as Navigator & { standalone?: boolean }).standalone)
    );
  } catch {
    return false;
  }
}

function shuffleSongsFisherYates(songs: Song[]): Song[] {
  const arr = [...songs];
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = arr[i]!;
    arr[i] = arr[j]!;
    arr[j] = tmp;
  }
  return arr;
}

function queuesHaveSameTrackIds(a: Song[], b: Song[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i]?.id !== b[i]?.id) return false;
  }
  return true;
}

function buildClientTrackKey(title?: string, artist?: string): string {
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
  return cleanTitle ? `${cleanTitle}::${primaryArtist}` : '';
}

function isBrokenPlaceholderUrl(url?: string | null): boolean {
  if (!url) return false;
  return /soundhelix\.com|archive\.org\/download\/tamil-mp3-songs_202105/i.test(url);
}

function hasPlayableSource(song?: Song | null): boolean {
  return Boolean(song && song.streamUrl);
}

function isHlsSong(song?: Song | null): boolean {
  if (!song || !song.streamUrl) return false;
  return (
    Boolean(song.isHls) ||
    song.sourceType === 'gaana-hls' ||
    song.streamUrl.includes('/api/tamil/gaana-hls') ||
    /\.m3u8(\?|$)/i.test(song.streamUrl)
  );
}

function resolvePlayableAudioHref(rawUrl: string): { href: string; corsSafe: boolean } {
  const resolved = resolveApiUrl(rawUrl);
  if (
    resolved.startsWith('blob:') ||
    resolved.startsWith('data:') ||
    resolved.startsWith('/') ||
    resolved.includes('/api/tamil/')
  ) {
    return { href: resolved, corsSafe: true };
  }
  try {
    const parsed = new URL(resolved, window.location.origin);
    if (parsed.origin === window.location.origin) {
      return { href: parsed.href, corsSafe: true };
    }
    if (isNativeMobileRuntime()) {
      if (isDirectCorsSupportedAudioHost(parsed.hostname)) {
        return { href: parsed.href, corsSafe: true };
      }
      return { href: resolved, corsSafe: false };
    }
    if (parsed.protocol === 'https:') {
      return {
        href: resolveApiUrl(`/api/tamil/stream-audio?url=${encodeURIComponent(parsed.href)}`),
        corsSafe: true,
      };
    }
  } catch {
    // Fall back to resolved string
  }
  return { href: resolved, corsSafe: false };
}

function stripPreviewStream(song: Song): Song {
  if (!song.streamUrl || (!isPreviewStreamUrl(song.streamUrl) && !isBrokenPlaceholderUrl(song.streamUrl))) {
    return song;
  }
  return {
    ...song,
    streamUrl: '',
    isPreview: false,
    sourceType: 'spotify-catalog',
    sourceLabel: 'Tamil Track',
  };
}

function loadStoredJson<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function loadStoredPlaybackResume(): PersistedPlaybackState | null {
  try {
    const raw = window.localStorage.getItem(PLAYBACK_RESUME_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PersistedPlaybackState> | null;
    if (!parsed || !parsed.song || !parsed.song.id || !parsed.song.title) {
      return null;
    }
    let cleanSong = stripPreviewStream(parsed.song);
    const savedAtMs = parsed.updatedAt ? Date.parse(parsed.updatedAt) : NaN;
    if (
      cleanSong.sourceType === 'gaana-hls' &&
      (!Number.isFinite(savedAtMs) || Date.now() - savedAtMs > 2 * 60 * 60 * 1000)
    ) {
      cleanSong = {
        ...cleanSong,
        streamUrl: '',
        sourceType: 'spotify-catalog',
        sourceLabel: 'Tamil Track',
      };
    }
    const cleanQueue = Array.isArray(parsed.queue)
      ? parsed.queue.slice(0, 60).map(stripPreviewStream)
      : [cleanSong];
    const savedDuration =
      typeof parsed.duration === 'number' && Number.isFinite(parsed.duration) && parsed.duration > 0
        ? parsed.duration
        : cleanSong.durationSec || 0;
    let savedTime =
      typeof parsed.currentTime === 'number' && Number.isFinite(parsed.currentTime) && parsed.currentTime > 0
        ? parsed.currentTime
        : 0;
    if (savedDuration > 5 && savedTime >= savedDuration - 1.5) {
      savedTime = 0;
    }
    const pl =
      parsed.playingPlaylist &&
      typeof parsed.playingPlaylist.id === 'string' &&
      typeof parsed.playingPlaylist.name === 'string'
        ? {
            id: parsed.playingPlaylist.id,
            name: parsed.playingPlaylist.name,
            kind: (parsed.playingPlaylist.kind === 'liked' ? 'liked' : 'playlist') as 'playlist' | 'liked',
          }
        : null;
    return {
      song: cleanSong,
      queue: cleanQueue.length > 0 ? cleanQueue : [cleanSong],
      currentTime: savedTime,
      duration: savedDuration,
      playingPlaylist: pl,
      updatedAt: parsed.updatedAt || new Date().toISOString(),
    };
  } catch {
    return null;
  }
}

const EMPTY_OFFLINE_SNAPSHOT: OfflineSnapshot = {
  tracks: [],
  playlists: [],
  downloadedTrackKeys: new Set(),
  downloadedSongIds: new Set(),
  downloadedPlaylistIds: new Set(),
  totalBytes: 0,
};

export default function App() {
  const [initialResume] = useState<PersistedPlaybackState | null>(() => loadStoredPlaybackResume());

  const [navState, setNavState] = useState<{ entries: NavEntry[]; index: number; token: number }>({
    entries: [{ view: 'home', playlistId: null, scrollTop: 0 }],
    index: 0,
    token: 0,
  });

  const currentNav = navState.entries[navState.index] ?? { view: 'home', playlistId: null };
  const activeView = currentNav.view;
  const selectedPlaylistId = currentNav.playlistId;
  const canGoBack = navState.index > 0;
  const canGoForward = navState.index < navState.entries.length - 1;

  const mainScrollRef = useRef<HTMLElement | null>(null);
  const currentScrollTopRef = useRef(0);
  const viewScrollMapRef = useRef<Map<string, number>>(new Map());
  const pendingScrollRestoreRef = useRef<number | null>(null);
  const scrollToActiveSongRef = useRef(false);
  const navStateRef = useRef(navState);
  navStateRef.current = navState;

  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [homeTab, setHomeTab] = useState<HomeTab>('all');
  const [libraryFilter, setLibraryFilter] = useState<LibraryFilter>('all');

  const [autoPlaylists, setAutoPlaylists] = useState<Playlist[]>([]);
  const [newSongsPlaylist, setNewSongsPlaylist] = useState<Playlist | null>(null);
  const [dailyMixes, setDailyMixes] = useState<Playlist[]>([]);
  const [updatedSpotifyPlaylists, setUpdatedSpotifyPlaylists] = useState<Playlist[]>([]);
  const [dailyEngineStatus, setDailyEngineStatus] = useState<DailyEngineSyncStatus | null>(null);
  const [syncingDailyEngine, setSyncingDailyEngine] = useState(false);
  const [featuredSongs, setFeaturedSongs] = useState<Song[]>([]);
  const [autoLoading, setAutoLoading] = useState(true);
  const [autoError, setAutoError] = useState<string | null>(null);

  // Spotify directory & resolved directory playlists
  const [spotifyDirectory, setSpotifyDirectory] = useState<SpotifyDirectoryItem[]>([]);
  const [directoryPlaylists, setDirectoryPlaylists] = useState<Playlist[]>([]);
  const [loadingDirectoryId, setLoadingDirectoryId] = useState<string | null>(null);

  const [customPlaylists, setCustomPlaylists] = useState<Playlist[]>(() =>
    loadStoredJson<Playlist[]>(CUSTOM_PLAYLISTS_KEY, []).map((pl) => ({
      ...pl,
      songs: Array.isArray(pl.songs) ? pl.songs.map(stripPreviewStream) : [],
    }))
  );
  const [likedSongs, setLikedSongs] = useState<Song[]>(() =>
    loadStoredJson<Song[]>(LIKED_SONGS_KEY, []).map(stripPreviewStream)
  );
  const [recentlyPlayed, setRecentlyPlayed] = useState<Song[]>(() =>
    loadStoredJson<Song[]>(RECENT_SONGS_KEY, []).map(stripPreviewStream)
  );
  const [resolvedAudioBindings, setResolvedAudioBindings] = useState<
    Record<string, SavedStreamBinding>
  >(() => {
    const raw = loadStoredJson<Record<string, SavedStreamBinding>>(SAVED_STREAMS_KEY, {});
    const clean: Record<string, SavedStreamBinding> = {};
    for (const [key, val] of Object.entries(raw)) {
      if (
        !val ||
        !val.streamUrl ||
        val.streamUrl.startsWith('blob:') ||
        isPreviewStreamUrl(val.streamUrl) ||
        isBrokenPlaceholderUrl(val.streamUrl)
      ) {
        continue;
      }
      if (val.playbackType === 'gaana-hls' && val.savedAt) {
        const ageMs = Date.now() - Date.parse(val.savedAt);
        if (!Number.isFinite(ageMs) || ageMs > 2 * 60 * 60 * 1000) continue;
      }
      clean[key] = val;
    }
    return clean;
  });

  // Offline downloads state (IndexedDB-backed)
  const [offlineSnapshot, setOfflineSnapshot] = useState<OfflineSnapshot>(EMPTY_OFFLINE_SNAPSHOT);
  const [downloadingSongIds, setDownloadingSongIds] = useState<Set<string>>(new Set());
  const [playlistDownloadProgress, setPlaylistDownloadProgress] =
    useState<PlaylistDownloadProgress | null>(null);
  const playlistDownloadAbortRef = useRef<AbortController | null>(null);

  const [resolvingSongId, setResolvingSongId] = useState<string | null>(null);
  const resolvingSongIdRef = useRef<string | null>(null);
  resolvingSongIdRef.current = resolvingSongId;
  const playSeqRef = useRef(0);

  // Search state
  const [searchQuery, setSearchQuery] = useState('');
  const [quickSearchInput, setQuickSearchInput] = useState('');
  const [searchResults, setSearchResults] = useState<Song[]>([]);
  const [searchLoading, setSearchLoading] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);

  // Artist profile state
  const [artistProfile, setArtistProfile] = useState<ArtistProfileData | null>(null);
  const [artistLoading, setArtistLoading] = useState(false);

  // Shared Audio Engine (HTML5 <audio> + HLS.js + Offline IndexedDB Blobs/HLS)
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const hlsRef = useRef<Hls | null>(null);
  const offlineCleanupRef = useRef<(() => void) | null>(null);
  const hlsRecoveryAttemptedRef = useRef<Set<string>>(new Set());
  const audioRecoveryAttemptedRef = useRef<Set<string>>(new Set());
  const failedStreamUrlsRef = useRef<Set<string>>(new Set());
  const consecutivePlaybackErrorsRef = useRef(0);
  const recoveringSongIdRef = useRef<string | null>(null);
  const prefetchingIdsRef = useRef<Set<string>>(new Set());
  const lastPrefetchBucketRef = useRef('');
  const bypassOfflineSongIdsRef = useRef<Set<string>>(new Set());
  const [offlineBypassVersion, setOfflineBypassVersion] = useState(0);
  const downloadingIdsRef = useRef<Set<string>>(new Set());
  const originalQueueRef = useRef<Song[]>(initialResume?.queue ?? []);

  const [queue, setQueue] = useState<Song[]>(() => initialResume?.queue ?? []);
  const [currentSong, setCurrentSong] = useState<Song | null>(() => initialResume?.song ?? null);
  const [playingPlaylist, setPlayingPlaylist] = useState<PlayingPlaylistContext | null>(
    () => initialResume?.playingPlaylist ?? null
  );
  const [isPlaying, setIsPlaying] = useState(false);
  const isPlayingRef = useRef(false);
  isPlayingRef.current = isPlaying;
  const [isShuffle, setIsShuffle] = useState(false);
  const [repeatMode, setRepeatMode] = useState<RepeatMode>('off');
  const [volume, setVolume] = useState(0.85);
  const [muted, setMuted] = useState(false);
  const [audioError, setAudioError] = useState<string | null>(null);

  const pendingResumeSeekRef = useRef<{ songId: string; time: number } | null>(
    initialResume && initialResume.currentTime > 0
      ? { songId: initialResume.song.id, time: initialResume.currentTime }
      : null
  );
  const lastResumeWriteAtRef = useRef(0);
  const suppressAudioEventsRef = useRef(false);
  const suppressAudioTimerRef = useRef<number | null>(null);
  const isTransitioningAudioRef = useRef(false);
  const lastPositionSyncAtRef = useRef(0);
  const lastMediaActionRef = useRef<{ key: string; at: number }>({ key: '', at: 0 });

  const runInternalAudioTransition = useCallback((fn: () => void) => {
    suppressAudioEventsRef.current = true;
    if (suppressAudioTimerRef.current !== null) {
      window.clearTimeout(suppressAudioTimerRef.current);
    }
    try {
      fn();
    } finally {
      suppressAudioTimerRef.current = window.setTimeout(() => {
        suppressAudioEventsRef.current = false;
        suppressAudioTimerRef.current = null;
      }, 250);
    }
  }, []);

  const [rightPanelOpen, setRightPanelOpen] = useState(true);
  const [fullScreenOpen, setFullScreenOpen] = useState(false);

  // Modals, Audio DSP Studio & toast
  const [autoBuilderOpen, setAutoBuilderOpen] = useState(false);
  const [audioStudioOpen, setAudioStudioOpen] = useState(false);
  const [dspState, setDspState] = useState<DspEngineState>(() =>
    sanitizeDspState(loadStoredJson<unknown>(DSP_STATE_STORAGE_KEY, null))
  );
  const dspProcessorRef = useRef<WebAudioDspProcessor | null>(null);
  const [activePlaybackAnalyser, setActivePlaybackAnalyser] = useState<AnalyserNode | null>(null);
  const [songToAdd, setSongToAdd] = useState<Song | null>(null);
  const [refreshingPlaylistId, setRefreshingPlaylistId] = useState<string | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [notificationPermission, setNotificationPermission] = useState<'granted' | 'denied' | 'prompt'>('prompt');
  const [notifBannerDismissed, setNotifBannerDismissed] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(NOTIF_BANNER_DISMISSED_KEY) === '1';
    } catch {
      return false;
    }
  });
  const hasAskedNotifSessionRef = useRef(false);

  const mobileMenuOpenRef = useRef(mobileMenuOpen);
  mobileMenuOpenRef.current = mobileMenuOpen;
  const fullScreenOpenRef = useRef(fullScreenOpen);
  fullScreenOpenRef.current = fullScreenOpen;
  const autoBuilderOpenRef = useRef(autoBuilderOpen);
  autoBuilderOpenRef.current = autoBuilderOpen;
  const audioStudioOpenRef = useRef(audioStudioOpen);
  audioStudioOpenRef.current = audioStudioOpen;
  const songToAddRef = useRef(songToAdd);
  songToAddRef.current = songToAdd;
  const lastRootBackAtRef = useRef(0);
  const ignoreNextPopStateRef = useRef(false);
  const toastTimerRef = useRef<number | null>(null);

  const dismissModalHistoryIfNeeded = useCallback(() => {
    if (isNativeAndroidApp()) return;
    try {
      if (window.history.state?.isaiModal === true) {
        ignoreNextPopStateRef.current = true;
        window.history.back();
      }
    } catch {
      // Ignore history restrictions
    }
  }, []);

  const openMobileMenu = useCallback(() => {
    setMobileMenuOpen(true);
    pushBrowserHistory({ isaiModal: true });
  }, []);

  const closeMobileMenu = useCallback(() => {
    setMobileMenuOpen(false);
    dismissModalHistoryIfNeeded();
  }, [dismissModalHistoryIfNeeded]);

  const openFullScreenPlayer = useCallback(() => {
    setFullScreenOpen(true);
    pushBrowserHistory({ isaiModal: true });
  }, []);

  const closeFullScreenPlayer = useCallback(() => {
    setFullScreenOpen(false);
    dismissModalHistoryIfNeeded();
  }, [dismissModalHistoryIfNeeded]);

  const openAutoBuilder = useCallback(() => {
    setAutoBuilderOpen(true);
    pushBrowserHistory({ isaiModal: true });
  }, []);

  const closeAutoBuilder = useCallback(() => {
    setAutoBuilderOpen(false);
    dismissModalHistoryIfNeeded();
  }, [dismissModalHistoryIfNeeded]);

  const openAudioStudio = useCallback(() => {
    setAudioStudioOpen(true);
    pushBrowserHistory({ isaiModal: true });
  }, []);

  const closeAudioStudio = useCallback(() => {
    setAudioStudioOpen(false);
    dismissModalHistoryIfNeeded();
  }, [dismissModalHistoryIfNeeded]);

  const openAddToPlaylistModal = useCallback((song: Song) => {
    setSongToAdd(song);
    pushBrowserHistory({ isaiModal: true });
  }, []);

  const closeAddToPlaylistModal = useCallback(() => {
    setSongToAdd(null);
    dismissModalHistoryIfNeeded();
  }, [dismissModalHistoryIfNeeded]);

  useEffect(() => {
    isPlayingRef.current = isPlaying;
  }, [isPlaying]);

  const showToast = useCallback((msg: string) => {
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    setToastMessage(msg);
    toastTimerRef.current = window.setTimeout(() => {
      toastTimerRef.current = null;
      setToastMessage((prev) => (prev === msg ? null : prev));
    }, 3400);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
      if (suppressAudioTimerRef.current !== null) {
        window.clearTimeout(suppressAudioTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    let timer: number | null = null;
    void checkPlaybackNotificationPermission().then((res) => {
      setNotificationPermission(res.state);
      if (isNativeAndroidApp() && res.state === 'prompt' && !hasAskedNotifSessionRef.current) {
        let alreadyAsked = false;
        try {
          alreadyAsked = window.localStorage.getItem(NOTIF_PROMPT_ASKED_KEY) === '1';
        } catch {
          alreadyAsked = false;
        }
        if (!alreadyAsked) {
          timer = window.setTimeout(() => {
            if (isPlayingRef.current || hasAskedNotifSessionRef.current) return;
            hasAskedNotifSessionRef.current = true;
            try {
              window.localStorage.setItem(NOTIF_PROMPT_ASKED_KEY, '1');
            } catch {
              // Ignore storage restrictions
            }
            void requestPlaybackNotificationPermission().then((nextRes) => {
              setNotificationPermission(nextRes.state);
            });
          }, 700);
        }
      }
    });
    return () => {
      if (timer !== null) {
        window.clearTimeout(timer);
      }
    };
  }, []);

  const dismissNotificationBanner = useCallback(() => {
    setNotifBannerDismissed(true);
    try {
      window.localStorage.setItem(NOTIF_BANNER_DISMISSED_KEY, '1');
    } catch {
      // Ignore storage errors
    }
  }, []);

  const refreshOfflineSnapshot = useCallback(async () => {
    const snap = await listOfflineSnapshot();
    setOfflineSnapshot(snap);
    return snap;
  }, []);

  useEffect(() => {
    void refreshOfflineSnapshot();
  }, [refreshOfflineSnapshot]);

  const isSongDownloaded = useCallback(
    (song?: Song | null): boolean => {
      if (!song) return false;
      if (offlineSnapshot.downloadedSongIds.has(song.id)) return true;
      const tk = buildOfflineTrackKey(song.title, song.artist, song.id);
      return Boolean(tk && offlineSnapshot.downloadedTrackKeys.has(tk));
    },
    [offlineSnapshot]
  );

  const isTrackPlayable = useCallback(
    (song?: Song | null): boolean => {
      if (!song) return false;
      const offlineReady = isSongDownloaded(song) && !bypassOfflineSongIdsRef.current.has(song.id);
      const validOnline =
        Boolean(song.streamUrl) &&
        !isBrokenPlaceholderUrl(song.streamUrl) &&
        !isPreviewStreamUrl(song.streamUrl) &&
        !failedStreamUrlsRef.current.has(song.streamUrl);
      return validOnline || offlineReady;
    },
    [isSongDownloaded]
  );

  const resolveSongsWithCache = useCallback(
    (songs: Song[]): Song[] => {
      return songs.map((song) => {
        const trackKey = buildClientTrackKey(song.title, song.artist);
        const resolved =
          resolvedAudioBindings[song.id] ?? (trackKey ? resolvedAudioBindings[trackKey] : undefined);
        const currentUrlValid =
          Boolean(song.streamUrl) &&
          !isBrokenPlaceholderUrl(song.streamUrl) &&
          !isPreviewStreamUrl(song.streamUrl) &&
          !failedStreamUrlsRef.current.has(song.streamUrl);

        if (currentUrlValid) {
          const upgradedImg = preferTrackArtwork(song.imageUrl, resolved?.imageUrl);
          return upgradedImg !== song.imageUrl ? { ...song, imageUrl: upgradedImg } : song;
        }
        if (!resolved || !resolved.streamUrl || failedStreamUrlsRef.current.has(resolved.streamUrl)) {
          return song.streamUrl ? { ...song, streamUrl: '', isHls: false } : song;
        }
        const isGaana = resolved.playbackType === 'gaana-hls';
        const isJioSaavn = resolved.playbackType === 'jiosaavn-aac';
        return {
          ...song,
          streamUrl: resolved.streamUrl,
          isHls: Boolean(resolved.isHls) || isGaana,
          durationSec:
            resolved.durationSec && resolved.durationSec > 35 ? resolved.durationSec : song.durationSec,
          sourceType: isGaana ? 'gaana-hls' : isJioSaavn ? 'jiosaavn-aac' : 'custom-audio',
          sourceLabel: resolved.sourceLabel,
          bitrateLabel: resolved.bitrateLabel,
          isPreview: false,
          imageUrl: preferTrackArtwork(song.imageUrl, resolved.imageUrl),
        };
      });
    },
    [resolvedAudioBindings]
  );

  const resolveSingleSong = useCallback(
    (song: Song | null): Song | null => {
      if (!song) return null;
      return resolveSongsWithCache([song])[0] ?? song;
    },
    [resolveSongsWithCache]
  );

  const resolvedFeaturedSongs = useMemo(
    () => resolveSongsWithCache(featuredSongs),
    [featuredSongs, resolveSongsWithCache]
  );

  const resolvedNewSongsAndMixes = useMemo(() => {
    const rawNew = newSongsPlaylist
      ? [{ ...newSongsPlaylist, songs: resolveSongsWithCache(newSongsPlaylist.songs) }]
      : [];
    const rawMixes = dailyMixes.map((pl) => ({ ...pl, songs: resolveSongsWithCache(pl.songs) }));
    const combined = assignDistinctPlaylistCovers([...rawNew, ...rawMixes]);
    return {
      newSongs: rawNew.length > 0 ? combined[0]! : null,
      mixes: rawNew.length > 0 ? combined.slice(1) : combined,
    };
  }, [newSongsPlaylist, dailyMixes, resolveSongsWithCache]);

  const resolvedNewSongsPlaylist = resolvedNewSongsAndMixes.newSongs;
  const resolvedDailyMixes = resolvedNewSongsAndMixes.mixes;

  const resolvedAutoPlaylists = useMemo(() => {
    const resolved = autoPlaylists.map((pl) => ({ ...pl, songs: resolveSongsWithCache(pl.songs) }));
    return assignDistinctPlaylistCovers(resolved);
  }, [autoPlaylists, resolveSongsWithCache]);

  const resolvedUpdatedSpotifyPlaylists = useMemo(
    () => updatedSpotifyPlaylists.map((pl) => ({ ...pl, songs: resolveSongsWithCache(pl.songs) })),
    [updatedSpotifyPlaylists, resolveSongsWithCache]
  );

  const resolvedCustomPlaylists = useMemo(
    () => customPlaylists.map((pl) => ({ ...pl, songs: resolveSongsWithCache(pl.songs) })),
    [customPlaylists, resolveSongsWithCache]
  );

  const resolvedDirectoryPlaylists = useMemo(
    () => directoryPlaylists.map((pl) => ({ ...pl, songs: resolveSongsWithCache(pl.songs) })),
    [directoryPlaylists, resolveSongsWithCache]
  );

  const resolvedSearchResults = useMemo(
    () => resolveSongsWithCache(searchResults),
    [searchResults, resolveSongsWithCache]
  );

  const resolvedLikedSongs = useMemo(
    () => resolveSongsWithCache(likedSongs),
    [likedSongs, resolveSongsWithCache]
  );

  const resolvedRecentlyPlayed = useMemo(
    () => resolveSongsWithCache(recentlyPlayed),
    [recentlyPlayed, resolveSongsWithCache]
  );

  const resolvedArtistProfile = useMemo(
    () =>
      artistProfile
        ? { ...artistProfile, tracks: resolveSongsWithCache(artistProfile.tracks) }
        : null,
    [artistProfile, resolveSongsWithCache]
  );

  const resolvedQueue = useMemo(
    () => resolveSongsWithCache(queue),
    [queue, resolveSongsWithCache]
  );

  const resolvedCurrentSong = useMemo(
    () => resolveSingleSong(currentSong),
    [currentSong, resolveSingleSong]
  );

  const recordRecentSong = useCallback((song: Song) => {
    setRecentlyPlayed((prev) => {
      const next = [song, ...prev.filter((s) => s.id !== song.id)].slice(0, 20);
      return next;
    });
  }, []);

  const snapshotCurrentScroll = useCallback(() => {
    if (navStateRef.current.entries[navStateRef.current.index]?.view === 'player') {
      return 0;
    }
    return mainScrollRef.current?.scrollTop ?? currentScrollTopRef.current ?? 0;
  }, []);

  const pushNav = useCallback(
    (entry: NavEntry, options?: { restoreScroll?: boolean; skipBrowserHistory?: boolean }) => {
      const leavingScroll = snapshotCurrentScroll();
      setNavState((prev) => {
        const current = prev.entries[prev.index];
        if (
          current &&
          current.view === entry.view &&
          current.playlistId === entry.playlistId &&
          current.artistName === entry.artistName &&
          current.searchQuery === entry.searchQuery
        ) {
          return prev;
        }
        if (current && current.view !== 'player') {
          viewScrollMapRef.current.set(getNavViewKey(current), leavingScroll);
        }
        const targetKey = getNavViewKey(entry);
        const restoredScroll = options?.restoreScroll
          ? (viewScrollMapRef.current.get(targetKey) ?? 0)
          : (entry.scrollTop ?? 0);
        pendingScrollRestoreRef.current = restoredScroll;

        const updatedPrevEntries = prev.entries.slice(0, prev.index + 1).map((item, idx) =>
          idx === prev.index && item.view !== 'player'
            ? { ...item, scrollTop: leavingScroll }
            : item
        );
        const nextEntries = [...updatedPrevEntries, { ...entry, scrollTop: restoredScroll }].slice(-40);
        return {
          entries: nextEntries,
          index: nextEntries.length - 1,
          token: prev.token + 1,
        };
      });
      if (!options?.skipBrowserHistory) {
        pushBrowserHistory();
      }
    },
    [snapshotCurrentScroll]
  );

  useLayoutEffect(() => {
    if (initialResume) {
      setPlaybackClock({
        currentTime: initialResume.currentTime ?? 0,
        duration: initialResume.duration || initialResume.song.durationSec || 0,
      });
    }
  }, [initialResume]);

  useLayoutEffect(() => {
    if (activeView === 'player') return;
    const container = mainScrollRef.current;
    if (!container) return;

    const targetScroll = pendingScrollRestoreRef.current ?? 0;
    pendingScrollRestoreRef.current = null;
    const shouldScrollToSong = scrollToActiveSongRef.current;
    scrollToActiveSongRef.current = false;

    if (shouldScrollToSong && targetScroll === 0 && resolvedCurrentSongRef.current?.id) {
      const row = container.querySelector(
        `[data-song-id="${CSS.escape(resolvedCurrentSongRef.current.id)}"]`
      ) as HTMLElement | null;
      if (row) {
        row.scrollIntoView({ block: 'center', behavior: 'auto' });
        return;
      }
    }

    container.scrollTo({ top: targetScroll, behavior: 'auto' });
    currentScrollTopRef.current = targetScroll;
    const rafId = window.requestAnimationFrame(() => {
      if (mainScrollRef.current && Math.abs(mainScrollRef.current.scrollTop - targetScroll) > 4) {
        mainScrollRef.current.scrollTop = targetScroll;
      }
    });
    return () => window.cancelAnimationFrame(rafId);
  }, [
    navState.token,
    activeView,
    selectedPlaylistId,
    currentNav.artistName,
    currentNav.searchQuery,
  ]);

  useEffect(() => {
    try {
      window.localStorage.setItem(CUSTOM_PLAYLISTS_KEY, JSON.stringify(customPlaylists));
    } catch {
      // Ignore quota errors
    }
  }, [customPlaylists]);

  useEffect(() => {
    try {
      window.localStorage.setItem(LIKED_SONGS_KEY, JSON.stringify(likedSongs));
    } catch {
      // Ignore quota errors
    }
  }, [likedSongs]);

  useEffect(() => {
    try {
      window.localStorage.setItem(RECENT_SONGS_KEY, JSON.stringify(recentlyPlayed));
    } catch {
      // Ignore quota errors
    }
  }, [recentlyPlayed]);

  useEffect(() => {
    try {
      const entries = Object.entries(resolvedAudioBindings)
        .sort((a, b) => {
          const ta = a[1]?.savedAt ? Date.parse(a[1].savedAt) : 0;
          const tb = b[1]?.savedAt ? Date.parse(b[1].savedAt) : 0;
          return (Number.isFinite(tb) ? tb : 0) - (Number.isFinite(ta) ? ta : 0);
        })
        .slice(0, 800);
      window.localStorage.setItem(SAVED_STREAMS_KEY, JSON.stringify(Object.fromEntries(entries)));
    } catch {
      // Ignore quota errors
    }
  }, [resolvedAudioBindings]);

  const resolvedCurrentSongRef = useRef(resolvedCurrentSong);
  resolvedCurrentSongRef.current = resolvedCurrentSong;
  const dspStateRef = useRef(dspState);
  dspStateRef.current = dspState;

  useEffect(() => {
    try {
      window.localStorage.setItem(DSP_STATE_STORAGE_KEY, JSON.stringify(dspState));
    } catch {
      // Ignore quota errors
    }
    dspProcessorRef.current?.applyState(dspState, resolvedCurrentSongRef.current?.mood);
  }, [dspState]);

  useEffect(() => {
    dspProcessorRef.current?.applyState(dspStateRef.current, resolvedCurrentSong?.mood);
  }, [resolvedCurrentSong?.id, resolvedCurrentSong?.mood]);

  useEffect(() => {
    return () => {
      dspProcessorRef.current?.dispose();
      dspProcessorRef.current = null;
    };
  }, []);

  const ensureDspAttachedAndSynced = useCallback((allowAttach = true) => {
    const audio = audioRef.current;
    if (!audio) return;
    if (!dspProcessorRef.current) {
      dspProcessorRef.current = new WebAudioDspProcessor();
    }
    if (!dspProcessorRef.current.isInitialized()) {
      if (!allowAttach) return;
      const ok = dspProcessorRef.current.attach(
        audio,
        dspStateRef.current,
        resolvedCurrentSongRef.current?.mood
      );
      if (ok) {
        setActivePlaybackAnalyser(dspProcessorRef.current.getAnalyser());
      }
    } else {
      dspProcessorRef.current.applyState(dspStateRef.current, resolvedCurrentSongRef.current?.mood);
    }
    void dspProcessorRef.current.resumeIfNeeded();
  }, []);
  const resolvedQueueRef = useRef(resolvedQueue);
  resolvedQueueRef.current = resolvedQueue;
  const currentTimeRef = useRef(initialResume?.currentTime ?? 0);
  const durationRef = useRef(initialResume?.duration || initialResume?.song.durationSec || 0);
  const playingPlaylistRef = useRef(playingPlaylist);
  playingPlaylistRef.current = playingPlaylist;

  const persistPlaybackSnapshot = useCallback((overrideTime?: number) => {
    const song = resolvedCurrentSongRef.current;
    if (!song) return;
    const nextTime =
      typeof overrideTime === 'number' && Number.isFinite(overrideTime)
        ? Math.max(0, overrideTime)
        : currentTimeRef.current;
    const payload: PersistedPlaybackState = {
      song,
      queue: resolvedQueueRef.current.slice(0, 60),
      currentTime: nextTime,
      duration: durationRef.current || song.durationSec || 0,
      playingPlaylist: playingPlaylistRef.current,
      updatedAt: new Date().toISOString(),
    };
    try {
      window.localStorage.setItem(PLAYBACK_RESUME_KEY, JSON.stringify(payload));
      lastResumeWriteAtRef.current = Date.now();
    } catch {
      // Ignore quota errors
    }
  }, []);

  useEffect(() => {
    persistPlaybackSnapshot();
  }, [resolvedCurrentSong?.id, playingPlaylist?.id, isPlaying, persistPlaybackSnapshot]);

  useEffect(() => {
    const flushResume = () => {
      const liveTime =
        audioRef.current && Number.isFinite(audioRef.current.currentTime) && audioRef.current.currentTime > 0
          ? audioRef.current.currentTime
          : currentTimeRef.current;
      persistPlaybackSnapshot(liveTime);
    };
    const onVisChange = () => {
      if (document.visibilityState === 'hidden') {
        flushResume();
      }
      if (isPlayingRef.current) {
        dspProcessorRef.current?.setKeepActive(true);
        void dspProcessorRef.current?.resumeIfNeeded();
        if (audioRef.current?.ended) {
          handleAudioEndedRef.current();
        }
      }
    };
    document.addEventListener('visibilitychange', onVisChange);
    window.addEventListener('pagehide', flushResume);
    window.addEventListener('beforeunload', flushResume);
    return () => {
      document.removeEventListener('visibilitychange', onVisChange);
      window.removeEventListener('pagehide', flushResume);
      window.removeEventListener('beforeunload', flushResume);
    };
  }, [persistPlaybackSnapshot]);

  const applyPendingResumeSeek = useCallback((audio: HTMLAudioElement) => {
    const pending = pendingResumeSeekRef.current;
    const activeSong = resolvedCurrentSongRef.current;
    if (!pending || !activeSong || pending.songId !== activeSong.id) return;
    if (audio.readyState < 1) return;
    const maxDur =
      Number.isFinite(audio.duration) && audio.duration > 0
        ? audio.duration
        : activeSong.durationSec || pending.time;
    const target = Math.max(0, Math.min(pending.time, Math.max(0, maxDur - 1)));
    try {
      audio.currentTime = target;
      currentTimeRef.current = target;
      setPlaybackClock({ currentTime: target });
      pendingResumeSeekRef.current = null;
    } catch {
      // Retry when canplay fires
    }
  }, []);

  const fetchResolvedAudioForSong = useCallback(async (song: Song, forceRefresh = false) => {
    const buildBindingFromResolution = (data: {
      found?: boolean;
      playbackType?: 'direct-audio' | 'gaana-hls' | 'jiosaavn-aac' | null;
      streamUrl?: string | null;
      isHls?: boolean;
      durationSec?: number | null;
      audioFormat?: string | null;
      artwork?: string | null;
    }): SavedStreamBinding | null => {
      if (!data.found) return null;
      const hasDirectStream =
        Boolean(data.streamUrl) &&
        !isPreviewStreamUrl(data.streamUrl) &&
        !isBrokenPlaceholderUrl(data.streamUrl);
      if (!hasDirectStream) return null;

      const isGaana =
        data.playbackType === 'gaana-hls' ||
        Boolean(data.isHls) ||
        Boolean(data.streamUrl?.includes('/api/tamil/gaana-hls'));
      const isJioSaavn = !isGaana && data.playbackType === 'jiosaavn-aac';
      const resolvedPlaybackType: 'gaana-hls' | 'jiosaavn-aac' | 'direct-audio' = isGaana
        ? 'gaana-hls'
        : isJioSaavn
          ? 'jiosaavn-aac'
          : 'direct-audio';

      return {
        playbackType: resolvedPlaybackType,
        streamUrl: data.streamUrl!,
        isHls: isGaana,
        durationSec: typeof data.durationSec === 'number' ? data.durationSec : undefined,
        sourceLabel: 'High Quality Audio',
        bitrateLabel: data.audioFormat || '320 kbps AAC',
        imageUrl: data.artwork || undefined,
        isPreview: false,
        title: song.title,
        artist: song.artist,
        savedAt: new Date().toISOString(),
      };
    };

    let binding: SavedStreamBinding | null = null;
    try {
      const res = await fetch(resolveApiUrl('/api/tamil/resolve-audio'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: song.title,
          artist: song.artist,
          album: song.album,
          forceRefresh,
        }),
      });
      if (res.ok) {
        const data = await readJsonSafe<{
          found?: boolean;
          playbackType?: 'direct-audio' | 'gaana-hls' | 'jiosaavn-aac' | null;
          streamUrl?: string | null;
          isHls?: boolean;
          durationSec?: number | null;
          audioFormat?: string | null;
          artwork?: string | null;
        }>(res);
        binding = buildBindingFromResolution(data);
      }
    } catch {
      // Fall back to direct mobile resolver below
    }

    if (!binding) {
      try {
        const fbData = await fallbackResolveSongAudio({
          title: song.title,
          artist: song.artist,
          album: song.album,
          forceRefresh,
        });
        binding = buildBindingFromResolution(fbData);
      } catch {
        // Ignore resolver miss
      }
    }

    if (!binding) return { binding: null };

    if (forceRefresh && song.streamUrl && binding.streamUrl !== song.streamUrl) {
      failedStreamUrlsRef.current.add(song.streamUrl);
    }
    failedStreamUrlsRef.current.delete(binding.streamUrl);

    const trackKey = buildClientTrackKey(song.title, song.artist);
    setResolvedAudioBindings((prev) => ({
      ...prev,
      [song.id]: binding,
      ...(trackKey ? { [trackKey]: binding } : {}),
    }));
    return { binding };
  }, []);

  // Sync HTML5 <audio> & HLS.js + Offline IndexedDB Playback Engine
  const currentSongIsOffline =
    isSongDownloaded(resolvedCurrentSong) &&
    Boolean(resolvedCurrentSong && !bypassOfflineSongIdsRef.current.has(resolvedCurrentSong.id));

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio || !resolvedCurrentSong) return;

    let cancelled = false;
    isTransitioningAudioRef.current = true;
    setAudioError(null);
    const pendingResume = pendingResumeSeekRef.current;
    const initialClockTime =
      pendingResume && pendingResume.songId === resolvedCurrentSong.id ? pendingResume.time : 0;
    const initialClockDuration = resolvedCurrentSong.durationSec || 0;
    currentTimeRef.current = initialClockTime;
    durationRef.current = initialClockDuration;
    setPlaybackClock({
      currentTime: initialClockTime,
      duration: initialClockDuration,
    });

    if (hlsRef.current) {
      hlsRef.current.destroy();
      hlsRef.current = null;
    }
    if (offlineCleanupRef.current) {
      offlineCleanupRef.current();
      offlineCleanupRef.current = null;
    }

    const startOnlinePlayback = () => {
      if (cancelled) return;
      if (!resolvedCurrentSong.streamUrl) {
        isTransitioningAudioRef.current = false;
        runInternalAudioTransition(() => {
          audio.pause();
          if (audio.hasAttribute('src')) {
            audio.removeAttribute('src');
            audio.load();
          }
        });
        return;
      }

      const useHls = isHlsSong(resolvedCurrentSong);
      if (useHls && Hls.isSupported()) {
        runInternalAudioTransition(() => {
          audio.pause();
          audio.crossOrigin = 'anonymous';
          if (audio.hasAttribute('src')) {
            audio.removeAttribute('src');
            audio.load();
          }
        });
        const hls = new Hls({
          enableWorker: false,
          startLevel: -1,
          manifestLoadingTimeOut: 15000,
          fragLoadingTimeOut: 15000,
          manifestLoadingMaxRetry: 2,
          fragLoadingMaxRetry: 2,
        });
        const streamHref = resolveApiUrl(resolvedCurrentSong.streamUrl);
        hlsRef.current = hls;
        hls.loadSource(streamHref);
        hls.attachMedia(audio);
        hls.on(Hls.Events.MANIFEST_PARSED, () => {
          if (cancelled) return;
          applyPendingResumeSeek(audio);
          if (isPlayingRef.current) {
            ensureDspAttachedAndSynced(true);
            dspProcessorRef.current?.setKeepActive(true);
            audio
              .play()
              .then(() => {
                if (!cancelled) isTransitioningAudioRef.current = false;
              })
              .catch((err) => {
                if (err?.name === 'AbortError') return;
                isTransitioningAudioRef.current = false;
                if (err?.name === 'NotAllowedError') {
                  setIsPlaying(false);
                  setAudioError('Tap Play to resume audio.');
                } else {
                  void handlePlaybackFailureRef.current(resolvedCurrentSong, 'hls-play-error');
                }
              });
          } else {
            isTransitioningAudioRef.current = false;
          }
        });
        hls.on(Hls.Events.ERROR, (_event, data) => {
          if (!data.fatal || cancelled) return;

          if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
            hls.recoverMediaError();
            return;
          }

          isTransitioningAudioRef.current = false;
          if (resolvedCurrentSong.streamUrl) {
            failedStreamUrlsRef.current.add(resolvedCurrentSong.streamUrl);
          }
          hls.destroy();
          if (hlsRef.current === hls) {
            hlsRef.current = null;
          }

          void handlePlaybackFailureRef.current(resolvedCurrentSong, 'hls-fatal');
        });
        return;
      }

      const { href: streamHref, corsSafe } = resolvePlayableAudioHref(resolvedCurrentSong.streamUrl);
      const targetHref = new URL(streamHref, window.location.origin).href;
      if (audio.src !== targetHref) {
        runInternalAudioTransition(() => {
          if (corsSafe) {
            audio.crossOrigin = 'anonymous';
          } else {
            audio.removeAttribute('crossorigin');
          }
          audio.src = streamHref;
          audio.load();
        });
      }

      if (isPlayingRef.current) {
        ensureDspAttachedAndSynced(corsSafe);
        dspProcessorRef.current?.setKeepActive(true);
        audio
          .play()
          .then(() => {
            if (!cancelled) isTransitioningAudioRef.current = false;
          })
          .catch((err) => {
            if (err?.name === 'AbortError') return;
            isTransitioningAudioRef.current = false;
            if (err?.name === 'NotAllowedError') {
              setIsPlaying(false);
              setAudioError('Tap Play to resume audio.');
            } else {
              void handlePlaybackFailureRef.current(resolvedCurrentSong, 'direct-play-error');
            }
          });
      } else {
        isTransitioningAudioRef.current = false;
      }
    };

    if (!currentSongIsOffline) {
      startOnlinePlayback();
    } else {
      const startOfflinePlayback = async () => {
        const offline = await getOfflineTrackPlayback(resolvedCurrentSong);
        if (cancelled) {
          offline?.cleanup();
          return;
        }

        if (offline) {
          offlineCleanupRef.current = offline.cleanup;

          if (offline.kind === 'blob' && offline.objectUrl) {
            runInternalAudioTransition(() => {
              audio.crossOrigin = 'anonymous';
              audio.src = offline.objectUrl!;
              audio.load();
            });
            if (isPlayingRef.current) {
              ensureDspAttachedAndSynced(true);
              audio
                .play()
                .then(() => {
                  if (!cancelled) isTransitioningAudioRef.current = false;
                })
                .catch((err) => {
                  if (err?.name !== 'AbortError') {
                    isTransitioningAudioRef.current = false;
                  }
                  if (err?.name === 'NotAllowedError') setIsPlaying(false);
                });
            } else {
              isTransitioningAudioRef.current = false;
            }
            return;
          }

          if (
            offline.kind === 'hls' &&
            offline.manifestUrl &&
            offline.variantText &&
            offline.segments &&
            Hls.isSupported()
          ) {
            runInternalAudioTransition(() => {
              audio.pause();
              audio.crossOrigin = 'anonymous';
              if (audio.hasAttribute('src')) {
                audio.removeAttribute('src');
                audio.load();
              }
            });
            const OfflineLoader = createOfflineHlsLoaderClass({
              variantText: offline.variantText,
              segments: offline.segments,
              keys: offline.keys ?? [],
            });
            const hls = new Hls({
              enableWorker: false,
              startLevel: -1,
              loader: OfflineLoader,
            });
            hlsRef.current = hls;
            hls.loadSource(offline.manifestUrl);
            hls.attachMedia(audio);
            hls.on(Hls.Events.MANIFEST_PARSED, () => {
              if (cancelled) return;
              applyPendingResumeSeek(audio);
              if (isPlayingRef.current) {
                ensureDspAttachedAndSynced(true);
                audio
                  .play()
                  .then(() => {
                    if (!cancelled) isTransitioningAudioRef.current = false;
                  })
                  .catch((err) => {
                    if (err?.name !== 'AbortError') {
                      isTransitioningAudioRef.current = false;
                    }
                    if (err?.name === 'NotAllowedError') setIsPlaying(false);
                  });
              } else {
                isTransitioningAudioRef.current = false;
              }
            });
            hls.on(Hls.Events.ERROR, (_event, data) => {
              if (!data.fatal || cancelled) return;
              if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
                hls.recoverMediaError();
                return;
              }
              isTransitioningAudioRef.current = false;
              hls.destroy();
              if (hlsRef.current === hls) hlsRef.current = null;
              bypassOfflineSongIdsRef.current.add(resolvedCurrentSong.id);
              if (resolvedCurrentSong.streamUrl) {
                startOnlinePlayback();
              } else {
                setOfflineBypassVersion((v) => v + 1);
                void handlePlaybackFailureRef.current(resolvedCurrentSong, 'offline-hls-error');
              }
            });
            return;
          }
        }

        startOnlinePlayback();
      };

      void startOfflinePlayback();
    }

    return () => {
      cancelled = true;
      isTransitioningAudioRef.current = false;
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
      if (offlineCleanupRef.current) {
        offlineCleanupRef.current();
        offlineCleanupRef.current = null;
      }
    };
  }, [
    resolvedCurrentSong?.id,
    resolvedCurrentSong?.streamUrl,
    resolvedCurrentSong?.isHls,
    currentSongIsOffline,
    offlineBypassVersion,
    applyPendingResumeSeek,
    runInternalAudioTransition,
  ]);

  useEffect(() => {
    const audio = audioRef.current;
    dspProcessorRef.current?.setKeepActive(isPlaying);
    if (!audio || !resolvedCurrentSong) return;

    if (!resolvedCurrentSong.streamUrl && !currentSongIsOffline) {
      isTransitioningAudioRef.current = false;
      runInternalAudioTransition(() => {
        audio.pause();
      });
      return;
    }

    if (isPlaying) {
      // If startPlayback or HLS.js is actively attaching a new source, let it trigger audio.play()
      if (isTransitioningAudioRef.current) {
        return;
      }
      if (hlsRef.current && audio.readyState === 0) {
        return;
      }
      if (!hlsRef.current && !audio.currentSrc && !audio.src) {
        return;
      }
      const hasCors =
        audio.crossOrigin === 'anonymous' ||
        audio.currentSrc.startsWith('blob:') ||
        audio.currentSrc.startsWith(window.location.origin);
      ensureDspAttachedAndSynced(hasCors);
      audio.play().catch((err) => {
        if (err?.name === 'AbortError') return;
        if (err?.name === 'NotAllowedError') {
          setIsPlaying(false);
          setAudioError('Tap Play to resume audio.');
        } else if (!hlsRef.current) {
          void handlePlaybackFailureRef.current(resolvedCurrentSong, 'resume-error');
        }
      });
    } else {
      isTransitioningAudioRef.current = false;
      runInternalAudioTransition(() => {
        audio.pause();
      });
    }
  }, [isPlaying, resolvedCurrentSong, currentSongIsOffline, runInternalAudioTransition, ensureDspAttachedAndSynced]);

  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.volume = muted ? 0 : volume;
    }
  }, [volume, muted]);

  const syncMediaSessionPosition = useCallback((el: HTMLAudioElement | null) => {
    if (!el || typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    if (typeof navigator.mediaSession.setPositionState !== 'function') return;
    const dur = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : durationRef.current;
    if (!Number.isFinite(dur) || dur <= 0) return;
    const pos = Math.max(0, Math.min(Number.isFinite(el.currentTime) ? el.currentTime : 0, dur));
    try {
      navigator.mediaSession.setPositionState({
        duration: dur,
        playbackRate: Number.isFinite(el.playbackRate) && el.playbackRate > 0 ? el.playbackRate : 1,
        position: pos,
      });
    } catch {
      // Ignore transient position state errors
    }
  }, []);

  const handleSeek = useCallback(
    (nextSec: number) => {
      pendingResumeSeekRef.current = null;
      if ((resolvedCurrentSongRef.current?.streamUrl || isSongDownloaded(resolvedCurrentSongRef.current)) && audioRef.current) {
        audioRef.current.currentTime = nextSec;
        syncMediaSessionPosition(audioRef.current);
      }
      currentTimeRef.current = nextSec;
      setPlaybackClock({ currentTime: nextSec });
      persistPlaybackSnapshot(nextSec);
    },
    [isSongDownloaded, persistPlaybackSnapshot, syncMediaSessionPosition]
  );

  const handleChangeVolume = useCallback((nextVol: number) => {
    setMuted(false);
    setVolume(nextVol);
  }, []);

  const handleToggleMute = useCallback(() => {
    setMuted((m) => !m);
  }, []);

  const handleCycleRepeat = useCallback(() => {
    setRepeatMode((prev) => {
      if (prev === 'off') return 'all';
      if (prev === 'all') return 'one';
      return 'off';
    });
  }, []);

  const applyAutoPayload = useCallback(
    (payload: {
      playlists: Playlist[];
      newSongsPlaylist?: Playlist | null;
      dailyMixes?: Playlist[];
      updatedSpotifyPlaylists?: Playlist[];
      featuredSongs: Song[];
      engineStatus?: DailyEngineSyncStatus | null;
    }) => {
      setAutoPlaylists(payload.playlists);
      setNewSongsPlaylist(payload.newSongsPlaylist ?? null);
      setDailyMixes(Array.isArray(payload.dailyMixes) ? payload.dailyMixes : []);
      setUpdatedSpotifyPlaylists(
        Array.isArray(payload.updatedSpotifyPlaylists) ? payload.updatedSpotifyPlaylists : []
      );
      if (payload.engineStatus !== undefined) {
        setDailyEngineStatus(payload.engineStatus ?? null);
      }
      setFeaturedSongs(payload.featuredSongs);
      setQueue((prev) => (prev.length === 0 ? payload.featuredSongs : prev));
      setCurrentSong((prev) => prev ?? payload.featuredSongs[0] ?? null);
    },
    []
  );

  const fetchAutoPlaylists = useCallback(
    async (refresh = false) => {
      setAutoLoading(true);
      setAutoError(null);
      try {
        const res = await fetch(
          resolveApiUrl(`/api/tamil/playlists/auto${refresh ? '?refresh=1' : ''}`)
        );
        if (!res.ok) throw new Error('Failed to fetch Tamil auto-playlists');
        const data = await readJsonSafe<{
          playlists: Playlist[];
          newSongsPlaylist?: Playlist | null;
          dailyMixes?: Playlist[];
          updatedSpotifyPlaylists?: Playlist[];
          featuredSongs: Song[];
          engineStatus?: DailyEngineSyncStatus | null;
        }>(res);
        if (!Array.isArray(data.playlists) || data.playlists.length === 0) {
          throw new Error('Empty auto-playlists response');
        }
        applyAutoPayload(data);
      } catch {
        try {
          const fbData = await fallbackGetAutoPlaylists(refresh);
          applyAutoPayload(fbData);
        } catch {
          const offlineSnap = await listOfflineSnapshot();
          if (offlineSnap.playlists.length > 0 || offlineSnap.tracks.length > 0) {
            const offlineSongs = offlineSnap.tracks.map((t) => t.song);
            setQueue((prev) => (prev.length === 0 ? offlineSongs : prev));
            setCurrentSong((prev) => prev ?? offlineSongs[0] ?? null);
          } else {
            setAutoError('Unable to load Tamil playlists. Check your connection and retry.');
          }
        }
      } finally {
        setAutoLoading(false);
      }
    },
    [applyAutoPayload]
  );

  const handleSyncDailyEngine = useCallback(async () => {
    if (syncingDailyEngine) return;
    setSyncingDailyEngine(true);
    try {
      let payload: {
        playlists: Playlist[];
        newSongsPlaylist?: Playlist | null;
        dailyMixes?: Playlist[];
        updatedSpotifyPlaylists?: Playlist[];
        featuredSongs: Song[];
        engineStatus?: DailyEngineSyncStatus | null;
      } | null = null;

      try {
        const res = await fetch(resolveApiUrl('/api/tamil/playlists/daily-sync'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
        });
        if (res.ok) {
          payload = await readJsonSafe(res);
        }
      } catch {
        // Fall back to client Spotify engine below
      }

      if (!payload) {
        payload = await fallbackGetAutoPlaylists(true);
      }

      if (payload && Array.isArray(payload.playlists) && payload.playlists.length > 0) {
        applyAutoPayload(payload);
        const visited = payload.engineStatus?.spotifyPlaylistsVisited?.length ?? 0;
        const newCount = payload.newSongsPlaylist?.songs.length ?? 0;
        const mixCount = payload.dailyMixes?.length ?? 0;
        showToast(
          `Synced ${visited} Spotify playlists · ${newCount} new songs & ${mixCount} Daily Mixes ready`
        );
      }
    } catch {
      showToast('Could not reach Spotify right now. Try again shortly.');
    } finally {
      setSyncingDailyEngine(false);
    }
  }, [applyAutoPayload, showToast, syncingDailyEngine]);

  const fetchSpotifyDirectory = useCallback(async () => {
    try {
      const res = await fetch(resolveApiUrl('/api/spotify/directory'));
      if (!res.ok) throw new Error('Directory unavailable');
      const data = await readJsonSafe<{ items?: SpotifyDirectoryItem[] }>(res);
      const items = data.items ?? [];
      setSpotifyDirectory(items.length > 0 ? items : fallbackGetSpotifyDirectory());
    } catch {
      setSpotifyDirectory(fallbackGetSpotifyDirectory());
    }
  }, []);

  const fetchSavedStreamsFromServer = useCallback(async () => {
    try {
      const res = await fetch(resolveApiUrl('/api/tamil/saved-tracks'));
      if (!res.ok) return;
      const data = await readJsonSafe<{
        tracks?: Array<{
          title?: string;
          artist?: string;
          playbackType?: 'direct-audio' | 'gaana-hls' | 'jiosaavn-aac';
          streamUrl?: string;
          isHls?: boolean;
          durationSec?: number | null;
          audioFormat?: string | null;
          artwork?: string | null;
          savedAt?: string;
        }>;
      }>(res);
      const tracks = Array.isArray(data.tracks) ? data.tracks : [];
      if (tracks.length === 0) return;
      setResolvedAudioBindings((prev) => {
        let changed = false;
        const next = { ...prev };
        for (const t of tracks) {
          if (!t.title || !t.streamUrl || isPreviewStreamUrl(t.streamUrl)) continue;
          const tk = buildClientTrackKey(t.title, t.artist);
          if (!tk) continue;
          if (next[tk]) {
            const betterImg = preferTrackArtwork(next[tk].imageUrl, t.artwork);
            if (betterImg && betterImg !== next[tk].imageUrl) {
              next[tk] = { ...next[tk], imageUrl: betterImg };
              changed = true;
            }
            continue;
          }
          const pbType = t.playbackType || 'jiosaavn-aac';
          next[tk] = {
            playbackType: pbType,
            streamUrl: t.streamUrl,
            isHls: Boolean(t.isHls) || pbType === 'gaana-hls',
            durationSec: typeof t.durationSec === 'number' ? t.durationSec : undefined,
            sourceLabel: 'High Quality Audio',
            bitrateLabel: t.audioFormat || '320 kbps AAC',
            imageUrl: t.artwork || undefined,
            isPreview: false,
            title: t.title,
            artist: t.artist,
            savedAt: t.savedAt || new Date().toISOString(),
          };
          changed = true;
        }
        return changed ? next : prev;
      });
    } catch {
      // Non-blocking fallback
    }
  }, []);

  useEffect(() => {
    fetchAutoPlaylists(false);
    fetchSpotifyDirectory();
    void fetchSavedStreamsFromServer();
  }, [fetchAutoPlaylists, fetchSpotifyDirectory, fetchSavedStreamsFromServer]);

  useEffect(() => {
    const checkDateRollover = () => {
      if (document.visibilityState === 'hidden') return;
      if (dailyEngineStatus?.dateKey && dailyEngineStatus.dateKey !== getLocalDateKey()) {
        void fetchAutoPlaylists(true);
      }
    };
    document.addEventListener('visibilitychange', checkDateRollover);
    window.addEventListener('focus', checkDateRollover);
    return () => {
      document.removeEventListener('visibilitychange', checkDateRollover);
      window.removeEventListener('focus', checkDateRollover);
    };
  }, [dailyEngineStatus?.dateKey, fetchAutoPlaylists]);

  const likedSongIds = useMemo(() => new Set(likedSongs.map((s) => s.id)), [likedSongs]);

  const allPlaylists = useMemo(() => {
    const map = new Map<string, Playlist>();
    const combined: Playlist[] = [
      ...resolvedCustomPlaylists,
      ...(resolvedNewSongsPlaylist ? [resolvedNewSongsPlaylist] : []),
      ...resolvedDailyMixes,
      ...resolvedUpdatedSpotifyPlaylists,
      ...resolvedAutoPlaylists,
      ...resolvedDirectoryPlaylists,
    ];
    for (const pl of combined) {
      if (!map.has(pl.id)) {
        map.set(pl.id, pl);
      }
    }
    for (const offPl of offlineSnapshot.playlists) {
      if (!map.has(offPl.playlistId)) {
        map.set(offPl.playlistId, offPl.playlist);
      }
    }
    return Array.from(map.values());
  }, [
    resolvedCustomPlaylists,
    resolvedNewSongsPlaylist,
    resolvedDailyMixes,
    resolvedUpdatedSpotifyPlaylists,
    resolvedAutoPlaylists,
    resolvedDirectoryPlaylists,
    offlineSnapshot.playlists,
  ]);

  const activePlaylist = useMemo(
    () => allPlaylists.find((p) => p.id === selectedPlaylistId) ?? null,
    [allPlaylists, selectedPlaylistId]
  );

  const isCustomActivePlaylist = useMemo(
    () => Boolean(selectedPlaylistId && customPlaylists.some((p) => p.id === selectedPlaylistId)),
    [customPlaylists, selectedPlaylistId]
  );

  const effectivePlayingPlaylist = useMemo<PlayingPlaylistContext | null>(() => {
    if (playingPlaylist) return playingPlaylist;
    if (!resolvedCurrentSong) return null;
    const match = allPlaylists.find((pl) => pl.songs.some((s) => s.id === resolvedCurrentSong.id));
    if (match) {
      return { id: match.id, name: match.name, kind: 'playlist' };
    }
    if (likedSongIds.has(resolvedCurrentSong.id)) {
      return { id: '__liked__', name: 'Liked Songs', kind: 'liked' };
    }
    return null;
  }, [playingPlaylist, resolvedCurrentSong, allPlaylists, likedSongIds]);

  const executeSearch = useCallback(async (clean: string) => {
    setSearchQuery(clean);
    setQuickSearchInput(clean);
    setSearchLoading(true);
    setSearchError(null);
    try {
      const res = await fetch(resolveApiUrl(`/api/tamil/search?q=${encodeURIComponent(clean)}&limit=28`));
      if (!res.ok) throw new Error('Search failed');
      const data = await readJsonSafe<{ songs: Song[] }>(res);
      setSearchResults(data.songs);
    } catch {
      try {
        const fbSongs = await fallbackSearchTamilSongs(clean, 28);
        setSearchResults(fbSongs);
      } catch {
        setSearchError('Could not complete Tamil song search. Please try again.');
      }
    } finally {
      setSearchLoading(false);
    }
  }, []);

  const loadArtistProfile = useCallback(
    async (clean: string) => {
      setArtistLoading(true);
      try {
        const res = await fetch(resolveApiUrl(`/api/tamil/artist?name=${encodeURIComponent(clean)}`));
        if (!res.ok) throw new Error('Artist lookup failed');
        const data = await readJsonSafe<ArtistProfileData>(res);
        setArtistProfile(data);
      } catch {
        try {
          const fbProfile = await fallbackGetArtistProfile(clean);
          setArtistProfile(fbProfile);
        } catch {
          showToast(`Unable to load tracks for ${clean}`);
        }
      } finally {
        setArtistLoading(false);
      }
    },
    [showToast]
  );

  const handleNavigate = useCallback(
    (view: ActiveView, playlistId?: string) => {
      if (view === 'home' && navStateRef.current.entries[navStateRef.current.index]?.view === 'home') {
        mainScrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
        return;
      }
      pushNav({
        view,
        playlistId: view === 'playlist' ? playlistId ?? selectedPlaylistId : null,
      });
    },
    [pushNav, selectedPlaylistId]
  );

  const handleOpenDownloads = useCallback(() => {
    setLibraryFilter('downloaded');
    pushNav({ view: 'library', playlistId: null });
  }, [pushNav]);

  const handleGoBack = useCallback(() => {
    const prev = navStateRef.current;
    if (prev.index <= 0) return;
    const leavingScroll = snapshotCurrentScroll();
    const leavingEntry = prev.entries[prev.index];
    if (leavingEntry && leavingEntry.view !== 'player') {
      viewScrollMapRef.current.set(getNavViewKey(leavingEntry), leavingScroll);
    }

    const target = prev.entries[prev.index - 1];
    const restoredScroll =
      target?.scrollTop ?? (target ? viewScrollMapRef.current.get(getNavViewKey(target)) : 0) ?? 0;
    pendingScrollRestoreRef.current = restoredScroll;

    setNavState((curr) => {
      if (curr.index <= 0) return curr;
      const nextEntries = curr.entries.map((item, idx) =>
        idx === curr.index && item.view !== 'player' ? { ...item, scrollTop: leavingScroll } : item
      );
      return { entries: nextEntries, index: curr.index - 1, token: curr.token + 1 };
    });

    if (target?.view === 'artist' && target.artistName && artistProfile?.name !== target.artistName) {
      loadArtistProfile(target.artistName);
    }
    if (target?.view === 'search' && target.searchQuery && searchQuery !== target.searchQuery) {
      executeSearch(target.searchQuery);
    }
  }, [snapshotCurrentScroll, artistProfile, searchQuery, loadArtistProfile, executeSearch]);

  const handleGoForward = useCallback(() => {
    const prev = navStateRef.current;
    if (prev.index >= prev.entries.length - 1) return;
    const leavingScroll = snapshotCurrentScroll();
    const leavingEntry = prev.entries[prev.index];
    if (leavingEntry && leavingEntry.view !== 'player') {
      viewScrollMapRef.current.set(getNavViewKey(leavingEntry), leavingScroll);
    }

    const target = prev.entries[prev.index + 1];
    const restoredScroll =
      target?.scrollTop ?? (target ? viewScrollMapRef.current.get(getNavViewKey(target)) : 0) ?? 0;
    pendingScrollRestoreRef.current = restoredScroll;

    setNavState((curr) => {
      if (curr.index >= curr.entries.length - 1) return curr;
      const nextEntries = curr.entries.map((item, idx) =>
        idx === curr.index && item.view !== 'player' ? { ...item, scrollTop: leavingScroll } : item
      );
      return { entries: nextEntries, index: curr.index + 1, token: curr.token + 1 };
    });

    if (target?.view === 'artist' && target.artistName && artistProfile?.name !== target.artistName) {
      loadArtistProfile(target.artistName);
    }
    if (target?.view === 'search' && target.searchQuery && searchQuery !== target.searchQuery) {
      executeSearch(target.searchQuery);
    }
  }, [snapshotCurrentScroll, artistProfile, searchQuery, loadArtistProfile, executeSearch]);

  useEffect(() => {
    let disposed = false;

    const armBrowserHistory = (force = false) => {
      if (isNativeAndroidApp()) return;
      try {
        if (force || (!window.history.state?.isaiSentinel && !window.history.state?.isaiApp)) {
          window.history.replaceState({ isaiSentinel: true }, '');
          window.history.pushState({ isaiApp: true }, '');
        }
      } catch {
        // Ignore restricted history APIs
      }
    };

    armBrowserHistory(false);

    // Chrome Android ignores pushState made before user activation; re-arm on first tap/key
    const onFirstUserActivation = () => {
      armBrowserHistory(true);
    };
    window.addEventListener('pointerdown', onFirstUserActivation, { once: true, capture: true });
    window.addEventListener('keydown', onFirstUserActivation, { once: true, capture: true });

    const handleSystemBack = (source: 'popstate' | 'native' | 'cordova') => {
      if (audioStudioOpenRef.current) {
        setAudioStudioOpen(false);
        if (source === 'popstate') pushBrowserHistory();
        return;
      }
      if (songToAddRef.current) {
        setSongToAdd(null);
        if (source === 'popstate') pushBrowserHistory();
        return;
      }
      if (autoBuilderOpenRef.current) {
        setAutoBuilderOpen(false);
        if (source === 'popstate') pushBrowserHistory();
        return;
      }
      if (mobileMenuOpenRef.current) {
        setMobileMenuOpen(false);
        if (source === 'popstate') pushBrowserHistory();
        return;
      }
      if (fullScreenOpenRef.current) {
        setFullScreenOpen(false);
        if (source === 'popstate') pushBrowserHistory();
        return;
      }

      const currNav = navStateRef.current;
      if (currNav.index > 0) {
        handleGoBack();
        if (source === 'popstate') pushBrowserHistory();
        return;
      }

      const currView = currNav.entries[currNav.index]?.view;
      if (currView && currView !== 'home') {
        pushNav({ view: 'home', playlistId: null }, { skipBrowserHistory: true });
        if (source === 'popstate') pushBrowserHistory();
        return;
      }

      if (source !== 'native' && !isNativeAndroidApp() && !isStandaloneDisplayMode()) {
        return;
      }

      const now = Date.now();
      if (now - lastRootBackAtRef.current < 2200) {
        if (source === 'native' || isNativeAndroidApp()) {
          void CapacitorApp.exitApp();
        } else if (source === 'cordova') {
          try {
            window.history.back();
          } catch {
            // Ignore
          }
        }
        return;
      }

      lastRootBackAtRef.current = now;
      showToast('Press back again to exit IsaiStream');
      if (source === 'popstate') {
        pushBrowserHistory();
      }
    };

    const onPopState = () => {
      if (isNativeAndroidApp()) return;
      if (ignoreNextPopStateRef.current) {
        ignoreNextPopStateRef.current = false;
        return;
      }
      handleSystemBack('popstate');
    };

    const onBackButton = (e: Event) => {
      e.preventDefault();
      handleSystemBack(isNativeAndroidApp() ? 'native' : 'cordova');
    };

    window.addEventListener('popstate', onPopState);
    document.addEventListener('backbutton', onBackButton);

    let capBackHandle: { remove: () => Promise<void> } | null = null;
    void CapacitorApp.addListener('backButton', () => {
      handleSystemBack('native');
    })
      .then((handle) => {
        if (disposed) {
          void handle.remove();
        } else {
          capBackHandle = handle;
        }
      })
      .catch(() => {
        // Running in standard web browser without Capacitor native bridge
      });

    return () => {
      disposed = true;
      window.removeEventListener('pointerdown', onFirstUserActivation, { capture: true });
      window.removeEventListener('keydown', onFirstUserActivation, { capture: true });
      window.removeEventListener('popstate', onPopState);
      document.removeEventListener('backbutton', onBackButton);
      if (capBackHandle) {
        void capBackHandle.remove();
      }
    };
  }, [handleGoBack, pushNav, showToast]);

  const prefetchedIdsRef = useRef<Set<string>>(new Set());

  const resolveBatchAudioForSongs = useCallback(
    async (
      songsToResolve: Song[],
      options: { forceRetry?: boolean } = {}
    ): Promise<Song[]> => {
      const pending = songsToResolve.filter((s) => {
        if (hasPlayableSource(s)) return false;
        if (!options.forceRetry && prefetchedIdsRef.current.has(s.id)) return false;
        return true;
      });
      if (pending.length === 0) return songsToResolve;

      for (const s of pending) {
        prefetchedIdsRef.current.add(s.id);
      }

      const nextEntries: Record<string, SavedStreamBinding> = {};

      for (let i = 0; i < pending.length; i += 15) {
        const chunk = pending.slice(i, i + 15);
        let resolvedMap: Record<
          string,
          {
            found?: boolean;
            playbackType?: 'direct-audio' | 'gaana-hls' | 'jiosaavn-aac' | null;
            streamUrl?: string | null;
            isHls?: boolean;
            durationSec?: number | null;
            audioFormat?: string | null;
            artwork?: string | null;
          }
        > = {};

        try {
          const res = await fetch(resolveApiUrl('/api/tamil/playlists/resolve-all'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              songs: chunk.map((s) => ({
                id: s.id,
                title: s.title,
                artist: s.artist,
                album: s.album,
              })),
            }),
          });
          if (res.ok) {
            const data = await readJsonSafe<{ resolved?: typeof resolvedMap }>(res);
            resolvedMap = data.resolved ?? {};
          } else {
            resolvedMap = await fallbackResolvePlaylistBatch(chunk);
          }
        } catch {
          try {
            resolvedMap = await fallbackResolvePlaylistBatch(chunk);
          } catch {
            resolvedMap = {};
          }
        }

        const songLookup = new Map(chunk.map((s) => [s.id, s]));

        for (const [songId, r] of Object.entries(resolvedMap)) {
          if (!r?.found) continue;
          const hasDirect =
            Boolean(r.streamUrl) &&
            !isPreviewStreamUrl(r.streamUrl) &&
            !isBrokenPlaceholderUrl(r.streamUrl);
          if (!hasDirect) continue;

          const isGaana =
            r.playbackType === 'gaana-hls' ||
            Boolean(r.isHls) ||
            Boolean(r.streamUrl?.includes('/api/tamil/gaana-hls'));
          const isJioSaavn = !isGaana && r.playbackType === 'jiosaavn-aac';
          const songMeta = songLookup.get(songId);
          const binding: SavedStreamBinding = {
            playbackType: isGaana ? 'gaana-hls' : isJioSaavn ? 'jiosaavn-aac' : 'direct-audio',
            streamUrl: r.streamUrl!,
            isHls: isGaana,
            durationSec: typeof r.durationSec === 'number' ? r.durationSec : undefined,
            sourceLabel: 'High Quality Audio',
            bitrateLabel: r.audioFormat || '320 kbps AAC',
            imageUrl: r.artwork || undefined,
            isPreview: false,
            title: songMeta?.title,
            artist: songMeta?.artist,
            savedAt: new Date().toISOString(),
          };
          nextEntries[songId] = binding;
          const trackKey = buildClientTrackKey(songMeta?.title, songMeta?.artist);
          if (trackKey) {
            nextEntries[trackKey] = binding;
          }
        }
      }

      if (Object.keys(nextEntries).length > 0) {
        setResolvedAudioBindings((prev) => ({ ...prev, ...nextEntries }));
      }

      return songsToResolve.map((s) => {
        if (hasPlayableSource(s)) return s;
        const tk = buildClientTrackKey(s.title, s.artist);
        const b = nextEntries[s.id] ?? (tk ? nextEntries[tk] : undefined);
        if (!b) return s;
        const isGaana = b.playbackType === 'gaana-hls';
        const isJioSaavn = b.playbackType === 'jiosaavn-aac';
        return {
          ...s,
          streamUrl: b.streamUrl,
          isHls: Boolean(b.isHls) || isGaana,
          durationSec: b.durationSec && b.durationSec > 35 ? b.durationSec : s.durationSec,
          sourceType: isGaana ? 'gaana-hls' : isJioSaavn ? 'jiosaavn-aac' : 'custom-audio',
          sourceLabel: b.sourceLabel,
          bitrateLabel: b.bitrateLabel,
          isPreview: false,
          imageUrl: preferTrackArtwork(s.imageUrl, b.imageUrl),
        };
      });
    },
    []
  );

  // Quietly prefetch streams for opened playlists or opening home mixes
  useEffect(() => {
    if (activeView === 'playlist' && activePlaylist && activePlaylist.songs.length > 0) {
      const unresolved = activePlaylist.songs.filter(
        (s) => !hasPlayableSource(s) && !prefetchedIdsRef.current.has(s.id)
      );
      if (unresolved.length > 0) {
        void resolveBatchAudioForSongs(unresolved);
      }
      return;
    }

    if (activeView === 'home' && resolvedAutoPlaylists.length > 0) {
      const openingTracks = resolvedAutoPlaylists
        .slice(0, 2)
        .flatMap((pl) => pl.songs.slice(0, 6))
        .filter((s) => !hasPlayableSource(s) && !prefetchedIdsRef.current.has(s.id));
      if (openingTracks.length > 0) {
        void resolveBatchAudioForSongs(openingTracks);
      }
    }
  }, [activeView, activePlaylist, resolvedAutoPlaylists, resolveBatchAudioForSongs]);

  const prefetchNextTrack = useCallback(
    (current: Song, songQueue: Song[]) => {
      if (songQueue.length < 2) return;
      const upcoming = getUpcomingUnresolvedTracks(
        songQueue,
        current.id,
        (candidate) => isTrackPlayable(resolveSingleSong(candidate) ?? candidate),
        3
      );
      if (upcoming.length === 0) return;

      void (async () => {
        for (const target of upcoming) {
          if (prefetchingIdsRef.current.has(target.id)) continue;
          const latestResolved = resolveSingleSong(target) ?? target;
          if (isTrackPlayable(latestResolved)) continue;
          prefetchingIdsRef.current.add(target.id);
          try {
            await fetchResolvedAudioForSong(latestResolved);
          } finally {
            prefetchingIdsRef.current.delete(target.id);
          }
        }
      })();
    },
    [resolveSingleSong, isTrackPlayable, fetchResolvedAudioForSong]
  );

  const resolveAndPlaySong = useCallback(
    async (
      song: Song,
      songQueue?: Song[],
      options: { autoAdvanceOnMiss?: boolean; preservePlaying?: boolean } = {}
    ) => {
      const seq = ++playSeqRef.current;
      const effectiveQueue = songQueue && songQueue.length > 0 ? songQueue : [song];
      if (songQueue) {
        setQueue(effectiveQueue);
      }

      const startIdx = Math.max(
        0,
        effectiveQueue.findIndex((s) => s.id === song.id)
      );
      const maxAttempts =
        options.autoAdvanceOnMiss && effectiveQueue.length > 1
          ? Math.min(effectiveQueue.length, 10)
          : 1;

      let activeCandidate = song;

      try {
        for (let offset = 0; offset < maxAttempts; offset += 1) {
          const rawCandidate =
            offset === 0
              ? song
              : effectiveQueue[(startIdx + offset) % effectiveQueue.length] ?? song;
          const candidate = resolveSingleSong(rawCandidate) ?? rawCandidate;
          activeCandidate = candidate;
          if (playSeqRef.current !== seq) return;

          setCurrentSong(candidate);
          if (!options.preservePlaying) {
            setIsPlaying(false);
          }
          setAudioError(null);
          setResolvingSongId(candidate.id);
          recordRecentSong(candidate);

          if (isTrackPlayable(candidate)) {
            setIsPlaying(true);
            prefetchNextTrack(candidate, effectiveQueue);
            return;
          }

          const { binding } = await fetchResolvedAudioForSong(candidate);
          if (playSeqRef.current !== seq) return;

          if (binding) {
            const isGaana = binding.playbackType === 'gaana-hls';
            const isJioSaavn = binding.playbackType === 'jiosaavn-aac';
            const enriched: Song = {
              ...candidate,
              streamUrl: binding.streamUrl,
              isHls: Boolean(binding.isHls) || isGaana,
              durationSec:
                binding.durationSec && binding.durationSec > 35
                  ? binding.durationSec
                  : candidate.durationSec,
              sourceType: isGaana ? 'gaana-hls' : isJioSaavn ? 'jiosaavn-aac' : 'custom-audio',
              sourceLabel: binding.sourceLabel,
              bitrateLabel: binding.bitrateLabel,
              isPreview: false,
              imageUrl: preferTrackArtwork(candidate.imageUrl, binding.imageUrl),
            };
            setCurrentSong(enriched);
            setIsPlaying(true);
            prefetchNextTrack(enriched, effectiveQueue);
            return;
          }
        }

        setIsPlaying(false);
        setAudioError(`Could not stream "${activeCandidate.title}". Please try another track.`);
        showToast(`"${activeCandidate.title}" is currently unavailable.`);
      } finally {
        if (playSeqRef.current === seq) {
          setResolvingSongId(null);
        }
      }
    },
    [resolveSingleSong, isTrackPlayable, fetchResolvedAudioForSong, prefetchNextTrack, recordRecentSong, showToast]
  );

  const ensureNotificationPermission = useCallback(
    async (explicitClick = false) => {
      if (!explicitClick) {
        if (notificationPermission === 'granted' || hasAskedNotifSessionRef.current) {
          return;
        }
        try {
          if (window.localStorage.getItem(NOTIF_PROMPT_ASKED_KEY) === '1') {
            return;
          }
          window.localStorage.setItem(NOTIF_PROMPT_ASKED_KEY, '1');
        } catch {
          // Ignore storage restrictions
        }
        hasAskedNotifSessionRef.current = true;
      }

      const res = await requestPlaybackNotificationPermission();
      setNotificationPermission(res.state);
      if (res.granted) {
        const activeSong = resolvedCurrentSongRef.current;
        if (activeSong) {
          void syncNativePlaybackNotification({
            title: activeSong.title,
            artist: activeSong.artist || 'Tamil Hits',
            album: activeSong.album || playingPlaylistRef.current?.name || 'IsaiStream',
            artworkUrl: activeSong.imageUrl || undefined,
            isPlaying: isPlayingRef.current,
            positionSec: audioRef.current?.currentTime ?? currentTimeRef.current,
            durationSec: durationRef.current || activeSong.durationSec || 0,
          });
        }
        if (explicitClick) {
          showToast('Playback & lock-screen notifications enabled');
        }
      } else if (explicitClick) {
        showToast('Please allow notifications in phone/browser settings for lock-screen controls');
      }
    },
    [notificationPermission, showToast]
  );

  const handleToggleShuffle = useCallback(() => {
    setIsShuffle((prevShuffle) => {
      const nextShuffle = !prevShuffle;
      const curSong = resolvedCurrentSongRef.current;
      const curQueue = resolvedQueueRef.current;

      if (nextShuffle) {
        if (originalQueueRef.current.length === 0 && curQueue.length > 0) {
          originalQueueRef.current = curQueue;
        }
        if (curQueue.length > 1) {
          const others = curSong ? curQueue.filter((s) => s.id !== curSong.id) : curQueue;
          const shuffled = shuffleSongsFisherYates(others);
          const nextQueue = curSong ? [curSong, ...shuffled] : shuffled;
          setQueue(nextQueue);
          if (curSong) {
            prefetchNextTrack(curSong, nextQueue);
          }
        }
      } else if (originalQueueRef.current.length > 0) {
        const restored = resolveSongsWithCache(originalQueueRef.current);
        setQueue(restored);
        if (curSong) {
          prefetchNextTrack(curSong, restored);
        }
      }
      return nextShuffle;
    });
  }, [prefetchNextTrack, resolveSongsWithCache]);

  const handlePlaySong = useCallback(
    (song: Song, songQueue: Song[], sourcePlaylist?: PlayingPlaylistContext | null) => {
      const resolved = resolveSingleSong(song) ?? song;
      const rawNextQueue = songQueue.length > 0 ? songQueue : [resolved];
      consecutivePlaybackErrorsRef.current = 0;
      bypassOfflineSongIdsRef.current.delete(resolved.id);
      hlsRecoveryAttemptedRef.current.delete(resolved.id);
      audioRecoveryAttemptedRef.current.delete(resolved.id);

      if (sourcePlaylist !== undefined) {
        setPlayingPlaylist(sourcePlaylist);
      }

      const activeSong = resolvedCurrentSongRef.current;
      const isSameSong = activeSong?.id === resolved.id;

      if (isSameSong && !audioError && isTrackPlayable(resolved)) {
        if (!queuesHaveSameTrackIds(resolvedQueueRef.current, rawNextQueue)) {
          originalQueueRef.current = rawNextQueue;
          const nextQueue = isShuffle
            ? [resolved, ...shuffleSongsFisherYates(rawNextQueue.filter((s) => s.id !== resolved.id))]
            : rawNextQueue;
          setQueue(nextQueue);
          prefetchNextTrack(resolved, nextQueue);
        }
        setIsPlaying((p) => !p);
        return;
      }

      originalQueueRef.current = rawNextQueue;
      const nextQueue = isShuffle
        ? [resolved, ...shuffleSongsFisherYates(rawNextQueue.filter((s) => s.id !== resolved.id))]
        : rawNextQueue;

      if (!isTrackPlayable(resolved)) {
        if (!isSameSong) {
          pendingResumeSeekRef.current = null;
        }
        void resolveAndPlaySong(resolved, nextQueue, { autoAdvanceOnMiss: true });
        return;
      }

      playSeqRef.current += 1;
      setResolvingSongId(null);
      pendingResumeSeekRef.current = null;
      setAudioError(null);
      setQueue(nextQueue);
      setCurrentSong(resolved);
      setIsPlaying(true);
      recordRecentSong(resolved);
      prefetchNextTrack(resolved, nextQueue);
    },
    [
      audioError,
      isShuffle,
      resolveSingleSong,
      isTrackPlayable,
      resolveAndPlaySong,
      recordRecentSong,
      prefetchNextTrack,
    ]
  );

  const handlePlayPlaylist = useCallback(
    (playlist: Playlist, shuffle = false) => {
      if (playlist.songs.length === 0) return;
      consecutivePlaybackErrorsRef.current = 0;
      const activeSong = resolvedCurrentSongRef.current;
      const samePlaylistContext = playingPlaylistRef.current?.id === playlist.id;
      setPlayingPlaylist({ id: playlist.id, name: playlist.name, kind: 'playlist' });

      if (
        !shuffle &&
        samePlaylistContext &&
        activeSong &&
        !audioError &&
        isTrackPlayable(activeSong) &&
        playlist.songs.some((s) => s.id === activeSong.id)
      ) {
        setIsPlaying((p) => !p);
        return;
      }

      const resolvedSongs = resolveSongsWithCache(playlist.songs);
      originalQueueRef.current = resolvedSongs;
      const list = shuffle ? shuffleSongsFisherYates(resolvedSongs) : resolvedSongs;
      const firstPlayable = list.find(isTrackPlayable);
      const firstTrack = firstPlayable ?? list[0];
      if (!firstTrack) return;
      bypassOfflineSongIdsRef.current.delete(firstTrack.id);
      hlsRecoveryAttemptedRef.current.delete(firstTrack.id);
      audioRecoveryAttemptedRef.current.delete(firstTrack.id);
      setIsShuffle(shuffle);
      pendingResumeSeekRef.current = null;

      if (!isTrackPlayable(firstTrack)) {
        void resolveAndPlaySong(firstTrack, list, { autoAdvanceOnMiss: true });
        return;
      }

      playSeqRef.current += 1;
      setResolvingSongId(null);
      setAudioError(null);
      setQueue(list);
      setCurrentSong(firstTrack);
      setIsPlaying(true);
      recordRecentSong(firstTrack);
      prefetchNextTrack(firstTrack, list);
    },
    [
      audioError,
      isTrackPlayable,
      resolveSongsWithCache,
      resolveAndPlaySong,
      recordRecentSong,
      prefetchNextTrack,
    ]
  );

  const handleNext = useCallback(
    (options?: { fromAutoRecovery?: boolean }) => {
      if (!options?.fromAutoRecovery) {
        consecutivePlaybackErrorsRef.current = 0;
      }
      const curQueue = resolvedQueueRef.current;
      const curSong = resolvedCurrentSongRef.current;
      if (curQueue.length === 0 || !curSong) return;

      if (curQueue.length === 1 && options?.fromAutoRecovery) {
        setIsPlaying(false);
        setAudioError('Playback failed. Tap Play to retry.');
        return;
      }

      const idx = curQueue.findIndex((s) => s.id === curSong.id);
      const nextIdx = idx >= 0 ? (idx + 1) % curQueue.length : 0;
      const rawNextSong = curQueue[nextIdx];
      if (!rawNextSong) return;
      const nextSong = resolveSingleSong(rawNextSong) ?? rawNextSong;

      hlsRecoveryAttemptedRef.current.delete(nextSong.id);
      audioRecoveryAttemptedRef.current.delete(nextSong.id);
      pendingResumeSeekRef.current = null;
      if (!isTrackPlayable(nextSong)) {
        void resolveAndPlaySong(nextSong, curQueue, {
          autoAdvanceOnMiss: true,
          preservePlaying: isPlayingRef.current || Boolean(options?.fromAutoRecovery),
        });
        return;
      }
      playSeqRef.current += 1;
      setResolvingSongId(null);
      setAudioError(null);
      setCurrentSong(nextSong);
      setIsPlaying(true);
      recordRecentSong(nextSong);
      prefetchNextTrack(nextSong, curQueue);
    },
    [resolveSingleSong, isTrackPlayable, resolveAndPlaySong, recordRecentSong, prefetchNextTrack]
  );

  const handlePrev = useCallback(() => {
    consecutivePlaybackErrorsRef.current = 0;
    const curQueue = resolvedQueueRef.current;
    const curSong = resolvedCurrentSongRef.current;
    if (curQueue.length === 0 || !curSong) return;
    const activePos = isTrackPlayable(curSong) ? audioRef.current?.currentTime ?? 0 : 0;
    if (isTrackPlayable(curSong) && activePos > 4) {
      pendingResumeSeekRef.current = null;
      if (audioRef.current) {
        audioRef.current.currentTime = 0;
      }
      currentTimeRef.current = 0;
      setPlaybackClock({ currentTime: 0 });
      return;
    }
    const idx = curQueue.findIndex((s) => s.id === curSong.id);
    const prevIdx = idx > 0 ? idx - 1 : curQueue.length - 1;
    const prevSong = curQueue[prevIdx];
    if (!prevSong) return;

    hlsRecoveryAttemptedRef.current.delete(prevSong.id);
    audioRecoveryAttemptedRef.current.delete(prevSong.id);
    pendingResumeSeekRef.current = null;
    if (!isTrackPlayable(prevSong)) {
      void resolveAndPlaySong(prevSong, curQueue, { preservePlaying: isPlayingRef.current });
      return;
    }
    playSeqRef.current += 1;
    setResolvingSongId(null);
    setAudioError(null);
    setCurrentSong(prevSong);
    setIsPlaying(true);
    recordRecentSong(prevSong);
    prefetchNextTrack(prevSong, curQueue);
  }, [isTrackPlayable, resolveAndPlaySong, recordRecentSong, prefetchNextTrack]);

  const handleTogglePlayCurrent = useCallback(() => {
    consecutivePlaybackErrorsRef.current = 0;
    const curSong = resolvedCurrentSongRef.current;
    const curQueue = resolvedQueueRef.current;
    if (!curSong) return;
    if (audioError) {
      bypassOfflineSongIdsRef.current.delete(curSong.id);
      hlsRecoveryAttemptedRef.current.delete(curSong.id);
      audioRecoveryAttemptedRef.current.delete(curSong.id);
    }
    if (!isTrackPlayable(curSong) || audioError) {
      void resolveAndPlaySong(curSong, curQueue, { autoAdvanceOnMiss: true });
      return;
    }
    if (!isPlayingRef.current && audioRef.current) {
      applyPendingResumeSeek(audioRef.current);
    }
    setIsPlaying((p) => !p);
  }, [audioError, isTrackPlayable, resolveAndPlaySong, applyPendingResumeSeek]);

  const handleAudioEnded = useCallback(() => {
    consecutivePlaybackErrorsRef.current = 0;
    const curSong = resolvedCurrentSongRef.current;
    const curQueue = resolvedQueueRef.current;
    if (repeatMode === 'one') {
      pendingResumeSeekRef.current = null;
      if (isTrackPlayable(curSong) && audioRef.current) {
        audioRef.current.currentTime = 0;
        currentTimeRef.current = 0;
        setPlaybackClock({ currentTime: 0 });
        setIsPlaying(true);
        audioRef.current.play().catch(() => {});
        return;
      }
    }
    if (repeatMode === 'off' && curSong && curQueue.length > 0) {
      const idx = curQueue.findIndex((s) => s.id === curSong.id);
      if (idx === curQueue.length - 1) {
        setIsPlaying(false);
        return;
      }
    }
    handleNext();
  }, [repeatMode, isTrackPlayable, handleNext]);

  const handleAudioEndedRef = useRef(handleAudioEnded);
  handleAudioEndedRef.current = handleAudioEnded;
  const handleNextRef = useRef(handleNext);
  handleNextRef.current = handleNext;
  const handlePrevRef = useRef(handlePrev);
  handlePrevRef.current = handlePrev;
  const handleTogglePlayRef = useRef(handleTogglePlayCurrent);
  handleTogglePlayRef.current = handleTogglePlayCurrent;
  const handleSeekRef = useRef(handleSeek);
  handleSeekRef.current = handleSeek;

  const handlePlaybackFailure = useCallback(
    async (failedSong: Song, _reason: string) => {
      const active = resolvedCurrentSongRef.current;
      if (!active || active.id !== failedSong.id) return;
      if (recoveringSongIdRef.current === failedSong.id) return;

      const el = audioRef.current;
      const curTime = el?.currentTime ?? currentTimeRef.current;
      const rawDur = el && Number.isFinite(el.duration) && el.duration > 0 ? el.duration : 0;
      const dur = rawDur || durationRef.current || failedSong.durationSec || 0;

      const decision = decidePlaybackErrorAction({
        hasAttemptedStreamRefresh:
          audioRecoveryAttemptedRef.current.has(failedSong.id) ||
          hlsRecoveryAttemptedRef.current.has(failedSong.id),
        consecutiveErrors: consecutivePlaybackErrorsRef.current,
        queueLength: resolvedQueueRef.current.length,
        currentTimeSec: curTime,
        durationSec: dur,
        allowSkip: isPlayingRef.current,
      });

      if (decision === 'treat-as-ended') {
        consecutivePlaybackErrorsRef.current = 0;
        setAudioError(null);
        handleAudioEndedRef.current();
        return;
      }

      if (failedSong.streamUrl) {
        failedStreamUrlsRef.current.add(failedSong.streamUrl);
        const tk = buildClientTrackKey(failedSong.title, failedSong.artist);
        setResolvedAudioBindings((prev) => {
          const next = { ...prev };
          let changed = false;
          if (next[failedSong.id]?.streamUrl === failedSong.streamUrl) {
            delete next[failedSong.id];
            changed = true;
          }
          if (tk && next[tk]?.streamUrl === failedSong.streamUrl) {
            delete next[tk];
            changed = true;
          }
          return changed ? next : prev;
        });
      }

      if (decision === 'refresh-stream') {
        recoveringSongIdRef.current = failedSong.id;
        audioRecoveryAttemptedRef.current.add(failedSong.id);
        hlsRecoveryAttemptedRef.current.add(failedSong.id);
        setResolvingSongId(failedSong.id);
        setAudioError('Refreshing audio stream...');

        try {
          const { binding } = await fetchResolvedAudioForSong(failedSong, true);
          if (resolvedCurrentSongRef.current?.id !== failedSong.id) return;

          if (binding?.streamUrl && !failedStreamUrlsRef.current.has(binding.streamUrl)) {
            setCurrentSong((prev) =>
              prev && prev.id === failedSong.id
                ? {
                    ...prev,
                    streamUrl: binding.streamUrl,
                    isHls: Boolean(binding.isHls) || binding.playbackType === 'gaana-hls',
                    sourceType:
                      binding.playbackType === 'gaana-hls'
                        ? 'gaana-hls'
                        : binding.playbackType === 'jiosaavn-aac'
                          ? 'jiosaavn-aac'
                          : 'custom-audio',
                    sourceLabel: binding.sourceLabel,
                    bitrateLabel: binding.bitrateLabel,
                    imageUrl: preferTrackArtwork(prev.imageUrl, binding.imageUrl),
                  }
                : prev
            );
            setAudioError(null);
            setIsPlaying(true);
            return;
          }
        } finally {
          if (recoveringSongIdRef.current === failedSong.id) {
            recoveringSongIdRef.current = null;
          }
          setResolvingSongId((prev) => (prev === failedSong.id ? null : prev));
        }

        const afterRefresh = decidePlaybackErrorAction({
          hasAttemptedStreamRefresh: true,
          consecutiveErrors: consecutivePlaybackErrorsRef.current,
          queueLength: resolvedQueueRef.current.length,
          currentTimeSec: curTime,
          durationSec: dur,
          allowSkip: isPlayingRef.current,
        });
        if (afterRefresh === 'skip-next') {
          consecutivePlaybackErrorsRef.current += 1;
          setAudioError(null);
          showToast(`Skipping unavailable track "${failedSong.title}"`);
          handleNextRef.current({ fromAutoRecovery: true });
          return;
        }
        setIsPlaying(false);
        setAudioError('Playback unavailable right now. Tap Play to retry or select another track.');
        return;
      }

      if (decision === 'skip-next') {
        consecutivePlaybackErrorsRef.current += 1;
        setAudioError(null);
        showToast(`Skipping unavailable track "${failedSong.title}"`);
        handleNextRef.current({ fromAutoRecovery: true });
        return;
      }

      setIsPlaying(false);
      setAudioError('Playback unavailable right now. Tap Play to retry or select another track.');
    },
    [fetchResolvedAudioForSong, showToast]
  );

  const handlePlaybackFailureRef = useRef(handlePlaybackFailure);
  handlePlaybackFailureRef.current = handlePlaybackFailure;

  const shouldRunMediaAction = useCallback((key: string) => {
    const now = Date.now();
    if (lastMediaActionRef.current.key === key && now - lastMediaActionRef.current.at < 180) {
      return false;
    }
    lastMediaActionRef.current = { key, at: now };
    return true;
  }, []);

  // Update lock-screen & Bluetooth/headphone MediaSession + native Android MediaStyle notification
  useEffect(() => {
    if (!resolvedCurrentSong) {
      if (typeof navigator !== 'undefined' && 'mediaSession' in navigator) {
        try {
          navigator.mediaSession.metadata = null;
          navigator.mediaSession.playbackState = 'none';
        } catch {
          // Ignore
        }
      }
      void clearNativePlaybackNotification();
      return;
    }

    const rawArt = resolvedCurrentSong.imageUrl || '/app-icon.png';
    let artUrl = rawArt;
    let fallbackAppIcon = '/app-icon.png';
    try {
      artUrl = new URL(rawArt, window.location.origin).href;
      fallbackAppIcon = new URL('/app-icon.png', window.location.origin).href;
    } catch {
      artUrl = '/app-icon.png';
    }

    if (typeof navigator !== 'undefined' && 'mediaSession' in navigator) {
      const ms = navigator.mediaSession;
      if (typeof MediaMetadata !== 'undefined') {
        try {
          ms.metadata = new MediaMetadata({
            title: resolvedCurrentSong.title,
            artist: resolvedCurrentSong.artist || 'Tamil Hits',
            album: resolvedCurrentSong.album || effectivePlayingPlaylist?.name || 'IsaiStream',
            artwork: [
              { src: artUrl },
              { src: fallbackAppIcon, sizes: '512x512', type: 'image/png' },
            ],
          });
        } catch {
          // Ignore MediaMetadata errors on restricted WebViews
        }
      }

      try {
        ms.playbackState = isPlaying ? 'playing' : 'paused';
      } catch {
        // Ignore
      }
      syncMediaSessionPosition(audioRef.current);
    }

    void syncNativePlaybackNotification({
      title: resolvedCurrentSong.title,
      artist: resolvedCurrentSong.artist || 'Tamil Hits',
      album: resolvedCurrentSong.album || effectivePlayingPlaylist?.name || 'IsaiStream',
      artworkUrl: resolvedCurrentSong.imageUrl || undefined,
      isPlaying,
      positionSec: audioRef.current?.currentTime ?? currentTimeRef.current,
      durationSec: durationRef.current || resolvedCurrentSong.durationSec || 0,
    });
  }, [resolvedCurrentSong, effectivePlayingPlaylist, isPlaying, syncMediaSessionPosition]);

  // Register headphone / Bluetooth / lock-screen notification actions (Web MediaSession + Native Android + HID Keys)
  useEffect(() => {
    let disposed = false;
    const ms =
      typeof navigator !== 'undefined' && 'mediaSession' in navigator
        ? navigator.mediaSession
        : null;

    const registerAction = (
      action: MediaSessionAction,
      handler: MediaSessionActionHandler | null
    ) => {
      if (!ms || typeof ms.setActionHandler !== 'function') return;
      try {
        ms.setActionHandler(action, handler);
      } catch {
        // Some browsers do not support every action type (e.g. 'stop')
      }
    };

    const runPlay = () => {
      if (!shouldRunMediaAction('play')) return;
      if (!isPlayingRef.current) {
        handleTogglePlayRef.current();
      } else {
        audioRef.current?.play().catch(() => {});
      }
    };

    const runPause = () => {
      if (!shouldRunMediaAction('pause')) return;
      if (isPlayingRef.current) {
        setIsPlaying(false);
      } else {
        audioRef.current?.pause();
      }
    };

    const runToggle = () => {
      const actionKey = isPlayingRef.current ? 'pause' : 'play';
      if (!shouldRunMediaAction(actionKey)) return;
      handleTogglePlayRef.current();
    };

    const runPrev = () => {
      if (!shouldRunMediaAction('prev')) return;
      handlePrevRef.current();
    };

    const runNext = () => {
      if (!shouldRunMediaAction('next')) return;
      handleNextRef.current();
    };

    const runStop = () => {
      if (!shouldRunMediaAction('stop')) return;
      setIsPlaying(false);
      handleSeekRef.current(0);
    };

    registerAction('play', runPlay);
    registerAction('pause', runPause);
    registerAction('stop', runStop);
    registerAction('previoustrack', runPrev);
    registerAction('nexttrack', runNext);

    registerAction('seekbackward', (details) => {
      const offset =
        typeof details.seekOffset === 'number' && details.seekOffset > 0 ? details.seekOffset : 10;
      const cur = audioRef.current?.currentTime ?? currentTimeRef.current;
      handleSeekRef.current(Math.max(0, cur - offset));
    });

    registerAction('seekforward', (details) => {
      const offset =
        typeof details.seekOffset === 'number' && details.seekOffset > 0 ? details.seekOffset : 10;
      const cur = audioRef.current?.currentTime ?? currentTimeRef.current;
      const maxDur = durationRef.current || cur + offset;
      handleSeekRef.current(Math.min(maxDur, cur + offset));
    });

    registerAction('seekto', (details) => {
      if (typeof details.seekTime === 'number' && Number.isFinite(details.seekTime)) {
        handleSeekRef.current(Math.max(0, details.seekTime));
      }
    });

    const onMediaKeyDown = (e: KeyboardEvent) => {
      switch (e.key) {
        case 'MediaTrackNext':
          e.preventDefault();
          runNext();
          break;
        case 'MediaTrackPrevious':
          e.preventDefault();
          runPrev();
          break;
        case 'MediaPlayPause':
          e.preventDefault();
          runToggle();
          break;
        case 'MediaPlay':
          e.preventDefault();
          if (!isPlayingRef.current) runPlay();
          break;
        case 'MediaPause':
          e.preventDefault();
          if (isPlayingRef.current) runPause();
          break;
        case 'MediaStop':
          e.preventDefault();
          runStop();
          break;
        default:
          break;
      }
    };

    window.addEventListener('keydown', onMediaKeyDown);

    let removeNativeMediaListener: (() => void) | null = null;
    void addNativeMediaActionListener((evt) => {
      switch (evt.action) {
        case 'play':
          runPlay();
          break;
        case 'pause':
          runPause();
          break;
        case 'toggle':
          runToggle();
          break;
        case 'next':
          runNext();
          break;
        case 'previous':
          runPrev();
          break;
        case 'stop':
          runStop();
          break;
        case 'seekto':
          if (typeof evt.positionSec === 'number' && Number.isFinite(evt.positionSec)) {
            handleSeekRef.current(Math.max(0, evt.positionSec));
          }
          break;
        default:
          break;
      }
    }).then((cleanup) => {
      if (!cleanup) return;
      if (disposed) {
        cleanup();
      } else {
        removeNativeMediaListener = cleanup;
      }
    });

    return () => {
      disposed = true;
      window.removeEventListener('keydown', onMediaKeyDown);
      if (removeNativeMediaListener) {
        removeNativeMediaListener();
      }
      registerAction('play', null);
      registerAction('pause', null);
      registerAction('stop', null);
      registerAction('previoustrack', null);
      registerAction('nexttrack', null);
      registerAction('seekbackward', null);
      registerAction('seekforward', null);
      registerAction('seekto', null);
    };
  }, [shouldRunMediaAction]);

  // Offline Download & Delete Handlers
  const resolveSingleSongForDownload = useCallback(
    async (song: Song): Promise<Song | null> => {
      const cached = resolveSingleSong(song) ?? song;
      if (cached.streamUrl) return cached;
      const { binding } = await fetchResolvedAudioForSong(cached);
      if (!binding?.streamUrl) return null;
      const isGaana = binding.playbackType === 'gaana-hls';
      const isJioSaavn = binding.playbackType === 'jiosaavn-aac';
      return {
        ...cached,
        streamUrl: binding.streamUrl,
        isHls: Boolean(binding.isHls) || isGaana,
        durationSec:
          binding.durationSec && binding.durationSec > 35 ? binding.durationSec : cached.durationSec,
        sourceType: isGaana ? 'gaana-hls' : isJioSaavn ? 'jiosaavn-aac' : 'custom-audio',
        sourceLabel: 'High Quality Audio',
        bitrateLabel: binding.bitrateLabel,
        imageUrl: preferTrackArtwork(cached.imageUrl, binding.imageUrl),
      };
    },
    [resolveSingleSong, fetchResolvedAudioForSong]
  );

  const handleDownloadSong = useCallback(
    async (song: Song) => {
      if (downloadingIdsRef.current.has(song.id)) return;
      downloadingIdsRef.current.add(song.id);
      setDownloadingSongIds((prev) => new Set(prev).add(song.id));
      try {
        const target = resolveSingleSong(song) ?? song;
        await downloadSongForOffline(target, {
          resolveAudio: resolveSingleSongForDownload,
          pinned: true,
        });
        await refreshOfflineSnapshot();
        showToast(`Downloaded "${song.title}" for offline playback`);
      } catch (err) {
        showToast(
          err instanceof Error
            ? err.message
            : `Unable to download "${song.title}" offline right now.`
        );
      } finally {
        downloadingIdsRef.current.delete(song.id);
        setDownloadingSongIds((prev) => {
          const next = new Set(prev);
          next.delete(song.id);
          return next;
        });
      }
    },
    [resolveSingleSong, resolveSingleSongForDownload, refreshOfflineSnapshot, showToast]
  );

  const handleDeleteOfflineSong = useCallback(
    async (song: Song) => {
      try {
        await deleteOfflineTrack(song);
        await refreshOfflineSnapshot();
        showToast(`Deleted offline download for "${song.title}"`);
      } catch {
        showToast(`Could not remove offline download for "${song.title}".`);
      }
    },
    [refreshOfflineSnapshot, showToast]
  );

  const handleDownloadPlaylist = useCallback(
    async (playlist: Playlist) => {
      if (playlistDownloadProgress) return;
      const controller = new AbortController();
      playlistDownloadAbortRef.current = controller;
      try {
        const record = await downloadPlaylistForOffline(playlist, {
          resolveSongsBatch: (songs) => resolveBatchAudioForSongs(songs, { forceRetry: true }),
          resolveSingleSong: resolveSingleSongForDownload,
          signal: controller.signal,
          onProgress: (p) => setPlaylistDownloadProgress(p),
        });
        await refreshOfflineSnapshot();
        showToast(
          `Downloaded "${playlist.name}" (${record.downloadedCount}/${record.totalCount} songs) for offline play`
        );
      } catch (err) {
        if (!controller.signal.aborted) {
          showToast(
            err instanceof Error
              ? err.message
              : `Could not download "${playlist.name}" offline.`
          );
        } else {
          showToast(`Cancelled download for "${playlist.name}"`);
        }
      } finally {
        playlistDownloadAbortRef.current = null;
        setPlaylistDownloadProgress(null);
      }
    },
    [
      playlistDownloadProgress,
      resolveBatchAudioForSongs,
      resolveSingleSongForDownload,
      refreshOfflineSnapshot,
      showToast,
    ]
  );

  const handleCancelPlaylistDownload = useCallback(() => {
    playlistDownloadAbortRef.current?.abort();
  }, []);

  const handleDeleteOfflinePlaylist = useCallback(
    async (playlistId: string, name: string) => {
      try {
        await deleteOfflinePlaylist(playlistId);
        await refreshOfflineSnapshot();
        showToast(`Removed offline download for "${name}"`);
      } catch {
        showToast(`Could not remove offline download for "${name}".`);
      }
    },
    [refreshOfflineSnapshot, showToast]
  );

  const handleClearAllOffline = useCallback(async () => {
    try {
      await clearAllOfflineDownloads();
      await refreshOfflineSnapshot();
      showToast('Deleted all offline downloads');
    } catch {
      showToast('Unable to clear offline downloads.');
    }
  }, [refreshOfflineSnapshot, showToast]);

  const handleToggleLike = useCallback(
    (song: Song) => {
      setLikedSongs((prev) => {
        const exists = prev.some((s) => s.id === song.id);
        if (exists) {
          showToast(`Removed "${song.title}" from Liked Songs`);
          return prev.filter((s) => s.id !== song.id);
        }
        showToast(`Saved "${song.title}" to Liked Songs`);
        return [song, ...prev];
      });
    },
    [showToast]
  );

  const handleSearch = useCallback(
    async (query: string) => {
      const clean = query.trim();
      if (!clean) return;
      pushNav({ view: 'search', playlistId: null, searchQuery: clean });
      await executeSearch(clean);
    },
    [pushNav, executeSearch]
  );

  const handleSelectArtist = useCallback(
    async (artistName: string) => {
      const clean = artistName.trim();
      if (!clean) return;
      pushNav({ view: 'artist', playlistId: null, artistName: clean });
      await loadArtistProfile(clean);
    },
    [pushNav, loadArtistProfile]
  );

  const handleOpenDirectoryPlaylist = useCallback(
    async (item: SpotifyDirectoryItem) => {
      const existing = allPlaylists.find((p) => p.id === item.id);
      if (existing) {
        pushNav({ view: 'playlist', playlistId: existing.id });
        return;
      }

      setLoadingDirectoryId(item.id);
      try {
        let loadedPlaylist: Playlist | null = null;
        try {
          const res = await fetch(resolveApiUrl(`/api/spotify/directory/${encodeURIComponent(item.id)}`));
          if (res.ok) {
            const data = await readJsonSafe<{ playlist: Playlist }>(res);
            loadedPlaylist = data.playlist;
          }
        } catch {
          // Fall back to mobile/client resolver below
        }

        if (!loadedPlaylist) {
          loadedPlaylist = await fallbackLoadSpotifyDirectoryPlaylist(item.id);
        }
        if (!loadedPlaylist) {
          throw new Error('Unable to load Spotify Tamil playlist');
        }

        setDirectoryPlaylists((prev) => [
          loadedPlaylist!,
          ...prev.filter((p) => p.id !== loadedPlaylist!.id),
        ]);
        pushNav({ view: 'playlist', playlistId: loadedPlaylist.id });
        showToast(`Loaded "${loadedPlaylist.name}" (${loadedPlaylist.songs.length} Tamil tracks)`);
      } catch {
        showToast(`Could not load "${item.name}". Please try again.`);
      } finally {
        setLoadingDirectoryId(null);
      }
    },
    [allPlaylists, pushNav, showToast]
  );

  const handleMatchedPlaylist = useCallback(
    (playlist: Playlist, summary: string) => {
      setCustomPlaylists((prev) => [playlist, ...prev.filter((p) => p.id !== playlist.id)]);
      pushNav({ view: 'playlist', playlistId: playlist.id });
      showToast(summary);
    },
    [pushNav, showToast]
  );

  const handleOpenPlayingPlaylist = useCallback(() => {
    if (!effectivePlayingPlaylist) return;
    setFullScreenOpen(false);
    scrollToActiveSongRef.current = true;
    if (effectivePlayingPlaylist.kind === 'liked') {
      pushNav({ view: 'liked', playlistId: null }, { restoreScroll: true });
      return;
    }
    const existing = allPlaylists.find((p) => p.id === effectivePlayingPlaylist.id);
    if (existing) {
      pushNav({ view: 'playlist', playlistId: existing.id }, { restoreScroll: true });
      return;
    }
    const dirItem = spotifyDirectory.find((item) => item.id === effectivePlayingPlaylist.id);
    if (dirItem) {
      void handleOpenDirectoryPlaylist(dirItem);
      return;
    }
    pushNav({ view: 'playlist', playlistId: effectivePlayingPlaylist.id }, { restoreScroll: true });
  }, [effectivePlayingPlaylist, allPlaylists, spotifyDirectory, pushNav, handleOpenDirectoryPlaylist]);

  const handleQuickTopSearch = (e: React.FormEvent) => {
    e.preventDefault();
    if (!quickSearchInput.trim()) {
      handleNavigate('search');
      return;
    }
    handleSearch(quickSearchInput);
  };

  const handleGeneratedPlaylist = (playlist: Playlist) => {
    setCustomPlaylists((prev) => [playlist, ...prev]);
    pushNav({ view: 'playlist', playlistId: playlist.id });
    showToast(`Created "${playlist.name}" (${playlist.songs.length} Tamil songs)`);
  };

  const handleCreatePlaylistFromResults = (title: string, songs: Song[]) => {
    const newPl: Playlist = {
      id: `custom-${Date.now()}`,
      name: title,
      description: `Saved Tamil playlist with ${songs.length} tracks.`,
      coverUrl: songs.find((s) => s.imageUrl)?.imageUrl,
      accentColor: '#1DB954',
      isAuto: false,
      songs,
      createdAt: new Date().toISOString(),
    };
    setCustomPlaylists((prev) => [newPl, ...prev]);
    pushNav({ view: 'playlist', playlistId: newPl.id });
    showToast(`Saved "${newPl.name}" to Your Library`);
  };

  const handleAddSongToPlaylist = (playlistId: string, song: Song) => {
    let added = false;
    setCustomPlaylists((prev) =>
      prev.map((pl) => {
        if (pl.id !== playlistId) return pl;
        if (pl.songs.some((s) => s.id === song.id)) return pl;
        added = true;
        return { ...pl, coverUrl: pl.coverUrl || song.imageUrl || undefined, songs: [...pl.songs, song] };
      })
    );
    if (!added) {
      setAutoPlaylists((prev) =>
        prev.map((pl) => {
          if (pl.id !== playlistId) return pl;
          if (pl.songs.some((s) => s.id === song.id)) return pl;
          added = true;
          return { ...pl, coverUrl: pl.coverUrl || song.imageUrl || undefined, songs: [...pl.songs, song] };
        })
      );
    }
    showToast(`Added "${song.title}" to playlist`);
  };

  const handleCreateNewPlaylistWithSong = (name: string, song: Song) => {
    const newPl: Playlist = {
      id: `custom-${Date.now()}`,
      name,
      description: 'Custom Tamil playlist',
      coverUrl: song.imageUrl || undefined,
      accentColor: '#1DB954',
      isAuto: false,
      songs: [song],
      createdAt: new Date().toISOString(),
    };
    setCustomPlaylists((prev) => [newPl, ...prev]);
    showToast(`Created "${name}" with "${song.title}"`);
  };

  const handleDeletePlaylist = (playlistId: string) => {
    setCustomPlaylists((prev) => prev.filter((p) => p.id !== playlistId));
    pushNav({ view: 'home', playlistId: null });
    showToast('Deleted custom playlist');
  };

  const handleRefreshSinglePlaylist = async (playlist: Playlist) => {
    if (playlist.isDailyMix || !playlist.autoRule) {
      await handleSyncDailyEngine();
      return;
    }
    setRefreshingPlaylistId(playlist.id);
    try {
      let updatedSongs: Song[] | null = null;
      try {
        const res = await fetch(resolveApiUrl('/api/tamil/playlists/generate'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: playlist.name,
            ...playlist.autoRule,
          }),
        });
        if (res.ok) {
          const data = await readJsonSafe<{ playlist: Playlist }>(res);
          updatedSongs = data.playlist.songs;
        }
      } catch {
        // Fall back to client generator below
      }

      if (!updatedSongs) {
        const fb = await fallbackGenerateAutoPlaylist({
          name: playlist.name,
          ...playlist.autoRule,
        });
        updatedSongs = fb.songs;
      }

      setAutoPlaylists((prev) =>
        prev.map((p) => (p.id === playlist.id ? { ...p, songs: updatedSongs! } : p))
      );
      setCustomPlaylists((prev) =>
        prev.map((p) => (p.id === playlist.id ? { ...p, songs: updatedSongs! } : p))
      );
      showToast(`Regenerated "${playlist.name}" (${updatedSongs.length} Tamil tracks)`);
    } catch {
      showToast('Unable to refresh auto-playlist right now.');
    } finally {
      setRefreshingPlaylistId(null);
    }
  };

  const mobileTabs: Array<{ id: ActiveView; label: string; icon: typeof Home }> = [
    { id: 'home', label: 'Home', icon: Home },
    { id: 'search', label: 'Search', icon: Search },
    { id: 'spotify', label: 'Explore', icon: ListMusic },
    { id: 'library', label: 'Library', icon: Library },
  ];

  const isMobileSubView =
    activeView === 'playlist' ||
    activeView === 'artist' ||
    activeView === 'liked' ||
    activeView === 'player';

  const mobileHeaderTitle =
    activeView === 'playlist'
      ? activePlaylist?.name || 'Playlist'
      : activeView === 'artist'
      ? resolvedArtistProfile?.name || 'Artist'
      : activeView === 'liked'
      ? 'Liked Songs'
      : activeView === 'player'
      ? 'Now Playing'
      : activeView === 'search'
      ? 'Search'
      : activeView === 'spotify'
      ? 'Spotify Tamil'
      : activeView === 'library'
      ? 'Your Library'
      : 'IsaiStream';

  const offlineActivePlaylistRecord = activePlaylist
    ? offlineSnapshot.playlists.find((p) => p.playlistId === activePlaylist.id)
    : undefined;

  const handleOpenPlaylistById = useCallback(
    (id: string) => handleNavigate('playlist', id),
    [handleNavigate]
  );
  const handlePlayPlaylistDefault = useCallback(
    (pl: Playlist) => handlePlayPlaylist(pl, false),
    [handlePlayPlaylist]
  );
  const handlePlaySongStandalone = useCallback(
    (song: Song, q: Song[]) => handlePlaySong(song, q, null),
    [handlePlaySong]
  );
  const handlePlaySongInQueue = useCallback(
    (song: Song, q: Song[]) => handlePlaySong(song, q),
    [handlePlaySong]
  );
  const handlePlaySongInActivePlaylist = useCallback(
    (song: Song, q: Song[]) => {
      if (!activePlaylist) {
        handlePlaySong(song, q);
        return;
      }
      handlePlaySong(song, q, {
        id: activePlaylist.id,
        name: activePlaylist.name,
        kind: 'playlist',
      });
    },
    [activePlaylist, handlePlaySong]
  );
  const handlePlaySongFromLiked = useCallback(
    (song: Song, q: Song[]) =>
      handlePlaySong(song, q, {
        id: '__liked__',
        name: 'Liked Songs',
        kind: 'liked',
      }),
    [handlePlaySong]
  );
  const handleDownloadSongStable = useCallback(
    (s: Song) => {
      void handleDownloadSong(s);
    },
    [handleDownloadSong]
  );
  const handleDeleteOfflineSongStable = useCallback(
    (s: Song) => {
      void handleDeleteOfflineSong(s);
    },
    [handleDeleteOfflineSong]
  );
  const handleDownloadPlaylistStable = useCallback(
    (pl: Playlist) => {
      void handleDownloadPlaylist(pl);
    },
    [handleDownloadPlaylist]
  );
  const handleDeleteOfflinePlaylistStable = useCallback(
    (id: string, name: string) => {
      void handleDeleteOfflinePlaylist(id, name);
    },
    [handleDeleteOfflinePlaylist]
  );
  const handleClearAllOfflineStable = useCallback(() => {
    void handleClearAllOffline();
  }, [handleClearAllOffline]);
  const handleOpenSpotifyView = useCallback(() => handleNavigate('spotify'), [handleNavigate]);
  const handleOpenPlayerView = useCallback(() => handleNavigate('player'), [handleNavigate]);
  const handleOpenLikedView = useCallback(() => handleNavigate('liked'), [handleNavigate]);
  const handleOpenHomeView = useCallback(() => handleNavigate('home'), [handleNavigate]);
  const handleRefreshAutoPlaylists = useCallback(() => {
    void fetchAutoPlaylists(true);
  }, [fetchAutoPlaylists]);
  const handleMinimizePlayer = useCallback(
    () => (canGoBack ? handleGoBack() : handleNavigate('home')),
    [canGoBack, handleGoBack, handleNavigate]
  );
  const handleToggleRightPanel = useCallback(() => setRightPanelOpen((o) => !o), []);
  const handleCloseRightPanel = useCallback(() => setRightPanelOpen(false), []);

  return (
    <div className="h-[100dvh] w-screen overflow-hidden flex flex-col bg-black text-white">
      {/* Shared HTML5 Audio Element */}
      <audio
        ref={audioRef}
        playsInline
        preload="auto"
        onTimeUpdate={() => {
          const el = audioRef.current;
          if (!el) return;
          if (
            pendingResumeSeekRef.current &&
            resolvedCurrentSongRef.current &&
            pendingResumeSeekRef.current.songId === resolvedCurrentSongRef.current.id
          ) {
            return;
          }
          currentTimeRef.current = el.currentTime;
          setPlaybackClock({ currentTime: el.currentTime });
          const now = Date.now();
          if (now - lastResumeWriteAtRef.current >= 5000) {
            persistPlaybackSnapshot(el.currentTime);
          }
          if (now - lastPositionSyncAtRef.current >= 1000) {
            lastPositionSyncAtRef.current = now;
            syncMediaSessionPosition(el);
          }
          const activeSong = resolvedCurrentSongRef.current;
          if (
            activeSong &&
            Number.isFinite(el.duration) &&
            el.duration > 15 &&
            el.duration - el.currentTime <= 25
          ) {
            const bucket = `${activeSong.id}:${Math.floor((el.duration - el.currentTime) / 8)}`;
            if (lastPrefetchBucketRef.current !== bucket) {
              lastPrefetchBucketRef.current = bucket;
              prefetchNextTrack(activeSong, resolvedQueueRef.current);
            }
          }
        }}
        onLoadedMetadata={() => {
          const el = audioRef.current;
          if (!el) return;
          if (Number.isFinite(el.duration) && el.duration > 0) {
            durationRef.current = el.duration;
            setPlaybackClock({ duration: el.duration });
          }
          applyPendingResumeSeek(el);
          syncMediaSessionPosition(el);
        }}
        onCanPlay={() => {
          const el = audioRef.current;
          if (!el) return;
          applyPendingResumeSeek(el);
          if (
            !isTransitioningAudioRef.current &&
            isPlayingRef.current &&
            el.paused &&
            !el.ended &&
            !el.error
          ) {
            const hasCors =
              el.crossOrigin === 'anonymous' ||
              el.currentSrc.startsWith('blob:') ||
              el.currentSrc.startsWith(window.location.origin);
            ensureDspAttachedAndSynced(hasCors);
            el.play().catch(() => {});
          }
        }}
        onPlay={() => {
          const el = audioRef.current;
          if (el) {
            if (el.readyState >= 2) {
              isTransitioningAudioRef.current = false;
            }
            applyPendingResumeSeek(el);
            syncMediaSessionPosition(el);
            dspProcessorRef.current?.setKeepActive(true);
            const activeSong = resolvedCurrentSongRef.current;
            if (activeSong) {
              void syncNativePlaybackNotification({
                title: activeSong.title,
                artist: activeSong.artist || 'Tamil Hits',
                album: activeSong.album || playingPlaylistRef.current?.name || 'IsaiStream',
                artworkUrl: activeSong.imageUrl || undefined,
                isPlaying: true,
                positionSec: el.currentTime,
                durationSec: Number.isFinite(el.duration) && el.duration > 0 ? el.duration : durationRef.current,
              });
            }
          }
          if (!suppressAudioEventsRef.current && !isTransitioningAudioRef.current && !isPlayingRef.current) {
            setIsPlaying(true);
          }
        }}
        onPlaying={() => {
          isTransitioningAudioRef.current = false;
          consecutivePlaybackErrorsRef.current = 0;
          setAudioError(null);
          dspProcessorRef.current?.setKeepActive(true);
          const el = audioRef.current;
          if (el) {
            applyPendingResumeSeek(el);
            syncMediaSessionPosition(el);
            const activeSong = resolvedCurrentSongRef.current;
            if (activeSong) {
              void syncNativePlaybackNotification({
                title: activeSong.title,
                artist: activeSong.artist || 'Tamil Hits',
                album: activeSong.album || playingPlaylistRef.current?.name || 'IsaiStream',
                artworkUrl: activeSong.imageUrl || undefined,
                isPlaying: true,
                positionSec: el.currentTime,
                durationSec: Number.isFinite(el.duration) && el.duration > 0 ? el.duration : durationRef.current,
              });
            }
          }
        }}
        onPause={() => {
          const el = audioRef.current;
          const transitioning =
            suppressAudioEventsRef.current ||
            isTransitioningAudioRef.current ||
            Boolean(resolvingSongIdRef.current) ||
            Boolean(recoveringSongIdRef.current);
          if (el) {
            if (!transitioning) {
              persistPlaybackSnapshot(el.currentTime);
            }
            syncMediaSessionPosition(el);
            const activeSong = resolvedCurrentSongRef.current;
            if (activeSong && !transitioning) {
              void syncNativePlaybackNotification({
                title: activeSong.title,
                artist: activeSong.artist || 'Tamil Hits',
                album: activeSong.album || playingPlaylistRef.current?.name || 'IsaiStream',
                artworkUrl: activeSong.imageUrl || undefined,
                isPlaying: false,
                positionSec: el.currentTime,
                durationSec: Number.isFinite(el.duration) && el.duration > 0 ? el.duration : durationRef.current,
              });
            }
          }
          if (
            !transitioning &&
            el &&
            !el.ended &&
            !el.error &&
            el.readyState >= 2 &&
            isPlayingRef.current
          ) {
            setIsPlaying(false);
          }
        }}
        onEnded={handleAudioEnded}
        onError={() => {
          isTransitioningAudioRef.current = false;
          if (hlsRef.current) return;
          const activeSong = resolvedCurrentSongRef.current;
          if (!activeSong) return;

          if (currentSongIsOffline) {
            bypassOfflineSongIdsRef.current.add(activeSong.id);
            setOfflineBypassVersion((v) => v + 1);
            if (!activeSong.streamUrl) {
              void handlePlaybackFailureRef.current(activeSong, 'offline-audio-error');
            }
            return;
          }

          if (activeSong.streamUrl) {
            void handlePlaybackFailureRef.current(activeSong, 'audio-element-error');
          }
        }}
      />

      {/* Main Responsive Workspace Frame */}
      <div className="flex-1 min-h-0 flex p-0 lg:p-2 lg:gap-2 bg-black">
        <Sidebar
          activeView={activeView}
          selectedPlaylistId={selectedPlaylistId}
          autoPlaylists={resolvedAutoPlaylists}
          customPlaylists={resolvedCustomPlaylists}
          likedCount={likedSongs.length}
          downloadedTracksCount={offlineSnapshot.tracks.length}
          downloadedBytes={offlineSnapshot.totalBytes}
          downloadedPlaylistIds={offlineSnapshot.downloadedPlaylistIds}
          mobileOpen={mobileMenuOpen}
          onCloseMobile={closeMobileMenu}
          onNavigate={handleNavigate}
          onOpenDownloads={handleOpenDownloads}
          onOpenAutoBuilder={openAutoBuilder}
          dspActive={!dspState.masterBypass}
          onOpenAudioStudio={openAudioStudio}
        />

        {/* Main Content Viewport */}
        <div className="flex-1 min-w-0 flex flex-col bg-[#121212] lg:rounded-lg overflow-hidden">
          {/* Mobile Native App Top Bar */}
          <header className="lg:hidden h-14 shrink-0 px-3.5 bg-[#121212]/95 backdrop-blur-md flex items-center gap-2.5 z-20 border-b border-white/[0.05]">
            {isMobileSubView ? (
              <>
                <button
                  type="button"
                  onClick={() => (canGoBack ? handleGoBack() : handleNavigate('home'))}
                  aria-label="Go back"
                  className="w-11 h-11 -ml-2 rounded-full text-white active:bg-white/10 flex items-center justify-center shrink-0"
                >
                  <ArrowLeft className="w-5 h-5" />
                </button>
                <p className="font-display text-base font-bold text-white truncate flex-1">
                  {mobileHeaderTitle}
                </p>
                <button
                  type="button"
                  onClick={() => handleNavigate('search')}
                  aria-label="Search Tamil songs"
                  className="w-11 h-11 -mr-1 rounded-full text-zinc-300 active:bg-white/10 flex items-center justify-center shrink-0"
                >
                  <Search className="w-5 h-5" />
                </button>
              </>
            ) : activeView === 'home' ? (
              <>
                <button
                  type="button"
                  onClick={openMobileMenu}
                  aria-label="Open menu drawer"
                  className="w-9 h-9 rounded-xl overflow-hidden flex items-center justify-center shrink-0 shadow ring-1 ring-white/15"
                >
                  <img
                    src={appLogo}
                    alt="IsaiStream"
                    className="w-full h-full object-cover"
                  />
                </button>

                <div
                  className="flex-1 flex items-center gap-1.5 overflow-x-auto no-scrollbar"
                  role="tablist"
                  aria-label="Home feed filter"
                >
                  {(
                    [
                      { id: 'all', label: 'All' },
                      { id: 'playlists', label: 'Playlists' },
                      { id: 'composers', label: 'Composers' },
                      { id: 'moods', label: 'Moods' },
                    ] as const
                  ).map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      aria-selected={homeTab === tab.id}
                      onClick={() => setHomeTab(tab.id)}
                      className={`min-h-[34px] px-3 py-1 rounded-full text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                        homeTab === tab.id
                          ? 'bg-[#1DB954] text-black'
                          : 'bg-[#242424] text-zinc-200 active:bg-[#333]'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>

                <button
                  type="button"
                  onClick={openAutoBuilder}
                  aria-label="Create Auto-Mix playlist"
                  className="w-9 h-9 rounded-full bg-[#242424] text-[#1DB954] active:bg-[#333] flex items-center justify-center shrink-0"
                >
                  <Sparkles className="w-4 h-4" />
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={openMobileMenu}
                  aria-label="Open menu drawer"
                  className="w-9 h-9 rounded-xl overflow-hidden flex items-center justify-center shrink-0 shadow ring-1 ring-white/15"
                >
                  <img
                    src={appLogo}
                    alt="IsaiStream"
                    className="w-full h-full object-cover"
                  />
                </button>
                <p className="font-display text-lg font-bold text-white truncate flex-1">
                  {mobileHeaderTitle}
                </p>
                <button
                  type="button"
                  onClick={openAutoBuilder}
                  aria-label="Create Auto-Mix playlist"
                  className="w-10 h-10 rounded-full bg-[#242424] text-[#1DB954] active:bg-[#333] flex items-center justify-center shrink-0"
                >
                  <Sparkles className="w-4 h-4" />
                </button>
              </>
            )}
          </header>

          {/* Desktop Spotify Top Navigation Bar */}
          <header className="hidden lg:flex h-16 shrink-0 px-6 bg-[#121212]/90 backdrop-blur-md items-center justify-between gap-4 z-20">
            <div className="flex items-center gap-2 min-w-0 flex-1">
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={handleGoBack}
                  disabled={!canGoBack}
                  aria-label="Go back"
                  title="Back"
                  className="w-8 h-8 rounded-full bg-black/70 text-white hover:bg-black flex items-center justify-center disabled:opacity-35 disabled:pointer-events-none transition-colors"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={handleGoForward}
                  disabled={!canGoForward}
                  aria-label="Go forward"
                  title="Forward"
                  className="w-8 h-8 rounded-full bg-black/70 text-white hover:bg-black flex items-center justify-center disabled:opacity-35 disabled:pointer-events-none transition-colors"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>

              <button
                type="button"
                onClick={() => handleNavigate('home')}
                aria-label="Go to Home"
                title="Home"
                className={`flex w-8 h-8 rounded-full items-center justify-center transition-colors shrink-0 ${
                  activeView === 'home'
                    ? 'bg-white text-black'
                    : 'bg-[#1F1F1F] text-[#B3B3B3] hover:text-white hover:bg-[#2A2A2A]'
                }`}
              >
                <Home className="w-4 h-4" />
              </button>

              <form onSubmit={handleQuickTopSearch} className="relative flex-1 max-w-sm">
                <Search className="w-4 h-4 text-[#B3B3B3] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <label htmlFor="topbar-search" className="sr-only">
                  What Tamil song do you want to play?
                </label>
                <input
                  id="topbar-search"
                  type="text"
                  value={quickSearchInput}
                  onChange={(e) => setQuickSearchInput(e.target.value)}
                  placeholder="What do you want to play?"
                  className="w-full pl-10 pr-8 py-2 rounded-full bg-[#242424] hover:bg-[#2A2A2A] border border-transparent focus:border-white/30 text-sm text-white placeholder:text-[#B3B3B3] focus:outline-none transition-colors"
                />
                {quickSearchInput ? (
                  <button
                    type="button"
                    onClick={() => setQuickSearchInput('')}
                    aria-label="Clear search query"
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-0.5 rounded-full text-[#B3B3B3] hover:text-white"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                ) : null}
              </form>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {resolvedCurrentSong ? (
                <button
                  type="button"
                  onClick={() => handleNavigate('player')}
                  aria-label="Open Now Playing view"
                  className={`inline-flex items-center gap-2 pl-1 pr-3 py-1 rounded-full text-xs font-medium transition-colors max-w-[190px] ${
                    activeView === 'player'
                      ? 'bg-[#1DB954] text-black font-semibold'
                      : 'bg-black/60 hover:bg-black text-white'
                  }`}
                >
                  <CoverArt
                    src={resolvedCurrentSong.imageUrl}
                    alt=""
                    className="w-6 h-6 rounded-full shrink-0"
                  />
                  <span className="truncate">{resolvedCurrentSong.title}</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => handleNavigate('player')}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-full bg-black/60 hover:bg-black text-white text-xs font-medium transition-colors"
                >
                  <Disc3 className="w-3.5 h-3.5 text-[#1DB954]" />
                  <span>Now Playing</span>
                </button>
              )}

              <button
                type="button"
                onClick={openAutoBuilder}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-white hover:scale-[1.03] text-black text-xs font-bold transition-transform whitespace-nowrap shrink-0"
              >
                <Sparkles className="w-3.5 h-3.5 text-[#1DB954]" />
                <span>Auto-Playlist</span>
              </button>
            </div>
          </header>

          {/* Main Content (non-scrolling stage when viewing player, scrollable otherwise) */}
          <main
            ref={mainScrollRef}
            onScroll={(e) => {
              if (activeView === 'player') return;
              const st = e.currentTarget.scrollTop;
              currentScrollTopRef.current = st;
              viewScrollMapRef.current.set(getNavViewKey(currentNav), st);
            }}
            className={
              activeView === 'player'
                ? 'flex-1 min-h-0 overflow-hidden px-3 sm:px-6 py-3 sm:py-4'
                : 'flex-1 overflow-y-auto px-4 sm:px-6 pt-4 sm:pt-6'
            }
          >
            {autoError && activeView === 'home' ? (
              <div className="mb-5 rounded-xl border border-amber-500/30 bg-amber-950/30 px-4 py-3 flex items-center justify-between gap-4 text-sm text-amber-200">
                <span>{autoError}</span>
                <button
                  type="button"
                  onClick={() => fetchAutoPlaylists(true)}
                  className="px-3 py-1 rounded-md bg-amber-500/20 hover:bg-amber-500/30 text-xs font-semibold whitespace-nowrap"
                >
                  Retry
                </button>
              </div>
            ) : null}

            {activeView === 'home' && notificationPermission !== 'granted' && !notifBannerDismissed ? (
              <div className="mb-4 rounded-xl border border-[#1DB954]/30 bg-[#1DB954]/10 px-3.5 py-2.5 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <BellRing className="w-4 h-4 text-[#1DB954] shrink-0" />
                  <p className="text-xs text-zinc-200 truncate">
                    Allow notifications for lock-screen player &amp; headphone controls
                  </p>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => void ensureNotificationPermission(true)}
                    className="min-h-[30px] px-3 py-1 rounded-full bg-[#1DB954] hover:bg-[#1ED760] text-black text-xs font-bold whitespace-nowrap"
                  >
                    Allow
                  </button>
                  <button
                    type="button"
                    onClick={dismissNotificationBanner}
                    aria-label="Dismiss notification prompt"
                    className="w-7 h-7 rounded-full text-zinc-400 hover:text-white flex items-center justify-center"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ) : null}

            {activeView === 'home' ? (
              <HomeView
                activeTab={homeTab}
                onChangeTab={setHomeTab}
                autoPlaylists={resolvedAutoPlaylists}
                newSongsPlaylist={resolvedNewSongsPlaylist}
                dailyMixes={resolvedDailyMixes}
                updatedSpotifyPlaylists={resolvedUpdatedSpotifyPlaylists}
                dailyEngineStatus={dailyEngineStatus}
                syncingDailyEngine={syncingDailyEngine}
                customPlaylists={resolvedCustomPlaylists}
                spotifyDirectory={spotifyDirectory}
                loadingDirectoryId={loadingDirectoryId}
                featuredSongs={resolvedFeaturedSongs}
                recentlyPlayed={resolvedRecentlyPlayed}
                resumeSong={resolvedCurrentSong}
                isResolvingCurrentSong={Boolean(
                  resolvedCurrentSong && resolvingSongId === resolvedCurrentSong.id
                )}
                playingPlaylist={effectivePlayingPlaylist}
                downloadedTracksCount={offlineSnapshot.tracks.length}
                downloadedBytes={offlineSnapshot.totalBytes}
                downloadedPlaylistIds={offlineSnapshot.downloadedPlaylistIds}
                isSongDownloaded={isSongDownloaded}
                downloadingSongIds={downloadingSongIds}
                loading={autoLoading}
                currentSongId={resolvedCurrentSong?.id}
                isPlaying={isPlaying}
                likedSongIds={likedSongIds}
                onOpenPlaylist={handleOpenPlaylistById}
                onPlayPlaylist={handlePlayPlaylistDefault}
                onOpenDirectoryPlaylist={handleOpenDirectoryPlaylist}
                onOpenSpotifyView={handleOpenSpotifyView}
                onOpenDownloads={handleOpenDownloads}
                onTogglePlayCurrent={handleTogglePlayCurrent}
                onOpenPlayer={handleOpenPlayerView}
                onOpenPlayingPlaylist={handleOpenPlayingPlaylist}
                onDownloadSong={handleDownloadSongStable}
                onDeleteOfflineSong={handleDeleteOfflineSongStable}
                onSelectArtist={handleSelectArtist}
                onPlaySong={handlePlaySongStandalone}
                onToggleLike={handleToggleLike}
                onRequestAddToPlaylist={openAddToPlaylistModal}
                onOpenAutoBuilder={openAutoBuilder}
                onRefreshAutoPlaylists={handleRefreshAutoPlaylists}
                onSyncDailyEngine={handleSyncDailyEngine}
              />
            ) : null}

            {activeView === 'search' ? (
              <SearchView
                query={searchQuery}
                results={resolvedSearchResults}
                loading={searchLoading}
                error={searchError}
                currentSongId={resolvedCurrentSong?.id}
                isPlaying={isPlaying}
                likedSongIds={likedSongIds}
                isSongDownloaded={isSongDownloaded}
                downloadingSongIds={downloadingSongIds}
                onDownloadSong={handleDownloadSongStable}
                onDeleteOfflineSong={handleDeleteOfflineSongStable}
                onSearch={handleSearch}
                onSelectArtist={handleSelectArtist}
                onPlaySong={handlePlaySongStandalone}
                onToggleLike={handleToggleLike}
                onRequestAddToPlaylist={openAddToPlaylistModal}
                onCreatePlaylistFromResults={handleCreatePlaylistFromResults}
              />
            ) : null}

            {activeView === 'spotify' ? (
              <SpotifyDirectoryView
                directory={spotifyDirectory}
                loadingPlaylistId={loadingDirectoryId}
                dailyEngineStatus={dailyEngineStatus}
                syncingDailyEngine={syncingDailyEngine}
                onSyncDailyEngine={handleSyncDailyEngine}
                onOpenDirectoryPlaylist={handleOpenDirectoryPlaylist}
                onMatchedPlaylist={handleMatchedPlaylist}
              />
            ) : null}

            {activeView === 'player' ? (
              <MusicPlayerView
                currentSong={resolvedCurrentSong}
                isPlaying={isPlaying}
                isResolving={Boolean(resolvedCurrentSong && resolvingSongId === resolvedCurrentSong.id)}
                isShuffle={isShuffle}
                repeatMode={repeatMode}
                isLiked={resolvedCurrentSong ? likedSongIds.has(resolvedCurrentSong.id) : false}
                isDownloaded={currentSongIsOffline}
                isDownloading={Boolean(
                  resolvedCurrentSong && downloadingSongIds.has(resolvedCurrentSong.id)
                )}
                volume={volume}
                muted={muted}
                audioError={audioError}
                queue={resolvedQueue}
                recentlyPlayed={resolvedRecentlyPlayed}
                likedSongIds={likedSongIds}
                playingPlaylist={effectivePlayingPlaylist}
                isSongDownloaded={isSongDownloaded}
                onTogglePlay={handleTogglePlayCurrent}
                onNext={handleNext}
                onPrev={handlePrev}
                onToggleShuffle={handleToggleShuffle}
                onCycleRepeat={handleCycleRepeat}
                onToggleLike={handleToggleLike}
                onDownloadSong={handleDownloadSongStable}
                onDeleteOfflineSong={handleDeleteOfflineSongStable}
                onSeek={handleSeek}
                onChangeVolume={handleChangeVolume}
                onToggleMute={handleToggleMute}
                onRequestAddToPlaylist={openAddToPlaylistModal}
                onSelectArtist={handleSelectArtist}
                onPlaySong={handlePlaySongInQueue}
                onOpenFullScreen={openFullScreenPlayer}
                onOpenPlayingPlaylist={handleOpenPlayingPlaylist}
                onMinimize={handleMinimizePlayer}
                onBrowseHome={handleOpenHomeView}
                dspActive={!dspState.masterBypass}
                onOpenAudioStudio={openAudioStudio}
              />
            ) : null}

            {activeView === 'library' ? (
              <LibraryView
                activeFilter={libraryFilter}
                onChangeFilter={setLibraryFilter}
                autoPlaylists={resolvedAutoPlaylists}
                customPlaylists={resolvedCustomPlaylists}
                likedSongs={resolvedLikedSongs}
                recentlyPlayed={resolvedRecentlyPlayed}
                offlinePlaylists={offlineSnapshot.playlists}
                offlineTracks={offlineSnapshot.tracks}
                offlineTotalBytes={offlineSnapshot.totalBytes}
                downloadedPlaylistIds={offlineSnapshot.downloadedPlaylistIds}
                isSongDownloaded={isSongDownloaded}
                downloadingSongIds={downloadingSongIds}
                currentSongId={resolvedCurrentSong?.id}
                isPlaying={isPlaying}
                likedSongIds={likedSongIds}
                onOpenPlaylist={handleOpenPlaylistById}
                onPlayPlaylist={handlePlayPlaylistDefault}
                onOpenLiked={handleOpenLikedView}
                onPlaySong={handlePlaySongStandalone}
                onToggleLike={handleToggleLike}
                onRequestAddToPlaylist={openAddToPlaylistModal}
                onOpenAutoBuilder={openAutoBuilder}
                onDownloadSong={handleDownloadSongStable}
                onDeleteOfflineSong={handleDeleteOfflineSongStable}
                onDeleteOfflinePlaylist={handleDeleteOfflinePlaylistStable}
                onClearAllOffline={handleClearAllOfflineStable}
              />
            ) : null}

            {activeView === 'artist' ? (
              <ArtistView
                profile={resolvedArtistProfile}
                loading={artistLoading}
                currentSongId={resolvedCurrentSong?.id}
                isPlaying={isPlaying}
                likedSongIds={likedSongIds}
                isSongDownloaded={isSongDownloaded}
                downloadingSongIds={downloadingSongIds}
                onDownloadSong={handleDownloadSongStable}
                onDeleteOfflineSong={handleDeleteOfflineSongStable}
                onPlaySong={handlePlaySongStandalone}
                onPlayPlaylist={handlePlayPlaylist}
                onToggleLike={handleToggleLike}
                onRequestAddToPlaylist={openAddToPlaylistModal}
                onSaveArtistPlaylist={handleCreatePlaylistFromResults}
                onSearchAlbum={handleSearch}
              />
            ) : null}

            {activeView === 'playlist' && activePlaylist ? (
              <PlaylistDetailView
                playlist={activePlaylist}
                isCustom={isCustomActivePlaylist}
                currentSongId={resolvedCurrentSong?.id}
                playingPlaylistId={effectivePlayingPlaylist?.id ?? null}
                isPlaying={isPlaying}
                likedSongIds={likedSongIds}
                isPlaylistDownloaded={offlineSnapshot.downloadedPlaylistIds.has(activePlaylist.id)}
                offlinePlaylistSizeBytes={offlineActivePlaylistRecord?.sizeBytes ?? 0}
                playlistDownloadProgress={playlistDownloadProgress}
                isSongDownloaded={isSongDownloaded}
                downloadingSongIds={downloadingSongIds}
                onDownloadPlaylist={handleDownloadPlaylistStable}
                onCancelPlaylistDownload={handleCancelPlaylistDownload}
                onDeleteOfflinePlaylist={handleDeleteOfflinePlaylistStable}
                onDownloadSong={handleDownloadSongStable}
                onDeleteOfflineSong={handleDeleteOfflineSongStable}
                onPlayPlaylist={handlePlayPlaylist}
                onPlaySong={handlePlaySongInActivePlaylist}
                onToggleLike={handleToggleLike}
                onRequestAddToPlaylist={openAddToPlaylistModal}
                onSelectArtist={handleSelectArtist}
                onDeletePlaylist={handleDeletePlaylist}
                onRefreshPlaylist={handleRefreshSinglePlaylist}
                refreshing={
                  refreshingPlaylistId === activePlaylist.id ||
                  (Boolean(activePlaylist.isDailyMix) && syncingDailyEngine)
                }
              />
            ) : null}

            {activeView === 'liked' ? (
              <div className="-mx-4 sm:-mx-6 -mt-4 sm:-mt-6 pb-8 sm:pb-10">
                <header className="px-4 sm:px-6 pt-6 sm:pt-8 pb-5 sm:pb-6 flex flex-col sm:flex-row sm:items-end gap-5 sm:gap-6 bg-gradient-to-b from-[#5038A0] via-[#2B1D54] to-[#121212]">
                  <div className="w-40 h-40 sm:w-52 sm:h-52 mx-auto sm:mx-0 rounded-lg bg-gradient-to-br from-[#450AF5] via-[#6C5DF3] to-[#C4EFD9] flex items-center justify-center shadow-[0_8px_40px_rgba(0,0,0,0.65)] shrink-0">
                    <Heart className="w-16 h-16 text-white fill-white" />
                  </div>
                  <div>
                    <p className="hidden sm:block text-xs font-medium text-white/90">Playlist</p>
                    <h1 className="sm:mt-2 font-display text-2xl sm:text-5xl font-extrabold text-white tracking-tight">
                      Liked Songs
                    </h1>
                    <div className="mt-2 sm:mt-3 flex items-center gap-1.5 text-xs sm:text-sm text-white/85">
                      <span className="font-bold text-white">IsaiStream</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono-tabular">
                        {resolvedLikedSongs.length} songs, {formatTotalPlaylistDuration(resolvedLikedSongs)}
                      </span>
                    </div>
                  </div>
                </header>

                <div className="px-4 sm:px-6 pt-4">
                  <TrackTable
                    songs={resolvedLikedSongs}
                    currentSongId={resolvedCurrentSong?.id}
                    isPlaying={isPlaying}
                    likedSongIds={likedSongIds}
                    isSongDownloaded={isSongDownloaded}
                    downloadingSongIds={downloadingSongIds}
                    onDownloadSong={handleDownloadSongStable}
                    onDeleteOfflineSong={handleDeleteOfflineSongStable}
                    onPlaySong={handlePlaySongFromLiked}
                    onToggleLike={handleToggleLike}
                    onRequestAddToPlaylist={openAddToPlaylistModal}
                    onSelectArtist={handleSelectArtist}
                    emptyTitle="Songs you like will appear here"
                    emptyDescription="Save songs by tapping the heart icon."
                  />
                </div>
              </div>
            ) : null}
          </main>
        </div>

        {/* Toggleable Right-Side Desktop Spotify Now Playing / Queue / Recent Panel */}
        <RightPanel
          open={rightPanelOpen && activeView !== 'player'}
          currentSong={resolvedCurrentSong}
          isPlaying={isPlaying}
          isShuffle={isShuffle}
          repeatMode={repeatMode}
          isResolving={Boolean(resolvedCurrentSong && resolvingSongId === resolvedCurrentSong.id)}
          isDownloaded={currentSongIsOffline}
          isDownloading={Boolean(
            resolvedCurrentSong && downloadingSongIds.has(resolvedCurrentSong.id)
          )}
          queue={resolvedQueue}
          recentlyPlayed={resolvedRecentlyPlayed}
          likedSongIds={likedSongIds}
          playingPlaylist={effectivePlayingPlaylist}
          onClose={handleCloseRightPanel}
          onTogglePlay={handleTogglePlayCurrent}
          onNext={handleNext}
          onPrev={handlePrev}
          onToggleShuffle={handleToggleShuffle}
          onCycleRepeat={handleCycleRepeat}
          onPlaySong={handlePlaySongInQueue}
          onToggleLike={handleToggleLike}
          onDownloadSong={handleDownloadSongStable}
          onDeleteOfflineSong={handleDeleteOfflineSongStable}
          onSelectArtist={handleSelectArtist}
          onOpenPlayingPlaylist={handleOpenPlayingPlaylist}
        />
      </div>

      {/* Persistent Bottom Player */}
      <PlayerBar
        currentSong={resolvedCurrentSong}
        isPlaying={isPlaying}
        isResolving={Boolean(resolvedCurrentSong && resolvingSongId === resolvedCurrentSong.id)}
        isShuffle={isShuffle}
        repeatMode={repeatMode}
        isLiked={resolvedCurrentSong ? likedSongIds.has(resolvedCurrentSong.id) : false}
        isDownloaded={currentSongIsOffline}
        isDownloading={Boolean(
          resolvedCurrentSong && downloadingSongIds.has(resolvedCurrentSong.id)
        )}
        rightPanelOpen={rightPanelOpen}
        playerPageActive={activeView === 'player'}
        volume={volume}
        muted={muted}
        audioError={audioError}
        onTogglePlay={handleTogglePlayCurrent}
        onNext={handleNext}
        onPrev={handlePrev}
        onToggleShuffle={handleToggleShuffle}
        onCycleRepeat={handleCycleRepeat}
        onToggleLike={handleToggleLike}
        onDownloadSong={handleDownloadSongStable}
        onDeleteOfflineSong={handleDeleteOfflineSongStable}
        onSeek={handleSeek}
        onChangeVolume={handleChangeVolume}
        onToggleMute={handleToggleMute}
        onToggleRightPanel={handleToggleRightPanel}
        onOpenFullScreen={openFullScreenPlayer}
        onOpenPlayerPage={handleOpenPlayerView}
        onSelectArtist={handleSelectArtist}
        dspActive={!dspState.masterBypass}
        onOpenAudioStudio={openAudioStudio}
      />

      {/* Spotify Mobile 4-Tab Bottom Navigation Bar */}
      <nav
        aria-label="Mobile navigation"
        className="lg:hidden h-[58px] pb-safe shrink-0 bg-black/95 border-t border-white/[0.08] grid grid-cols-4 items-center px-2 z-30"
      >
        {mobileTabs.map((tab) => {
          const Icon = tab.icon;
          const isActive = activeView === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => handleNavigate(tab.id)}
              aria-current={isActive ? 'page' : undefined}
              className={`min-h-[48px] flex flex-col items-center justify-center gap-1 rounded-lg transition-colors whitespace-nowrap ${
                isActive ? 'text-white' : 'text-zinc-400 active:text-white'
              }`}
            >
              <Icon className={`w-5 h-5 ${isActive ? 'text-[#1DB954]' : ''}`} />
              <span className={`text-[11px] leading-none ${isActive ? 'font-bold text-white' : 'font-medium'}`}>
                {tab.label}
              </span>
            </button>
          );
        })}
      </nav>

      {/* Full-Screen Visual Player Overlay */}
      <FullScreenPlayer
        open={fullScreenOpen}
        song={resolvedCurrentSong}
        isPlaying={isPlaying}
        isResolving={Boolean(resolvedCurrentSong && resolvingSongId === resolvedCurrentSong.id)}
        isShuffle={isShuffle}
        repeatMode={repeatMode}
        isLiked={resolvedCurrentSong ? likedSongIds.has(resolvedCurrentSong.id) : false}
        isDownloaded={currentSongIsOffline}
        isDownloading={Boolean(
          resolvedCurrentSong && downloadingSongIds.has(resolvedCurrentSong.id)
        )}
        volume={volume}
        muted={muted}
        audioError={audioError}
        queue={resolvedQueue}
        recentlyPlayed={resolvedRecentlyPlayed}
        likedSongIds={likedSongIds}
        playingPlaylist={effectivePlayingPlaylist}
        isSongDownloaded={isSongDownloaded}
        onClose={closeFullScreenPlayer}
        onTogglePlay={handleTogglePlayCurrent}
        onNext={handleNext}
        onPrev={handlePrev}
        onToggleShuffle={handleToggleShuffle}
        onCycleRepeat={handleCycleRepeat}
        onToggleLike={handleToggleLike}
        onDownloadSong={handleDownloadSongStable}
        onDeleteOfflineSong={handleDeleteOfflineSongStable}
        onSeek={handleSeek}
        onChangeVolume={handleChangeVolume}
        onToggleMute={handleToggleMute}
        onSelectArtist={handleSelectArtist}
        onPlaySong={handlePlaySongInQueue}
        onRequestAddToPlaylist={openAddToPlaylistModal}
        onOpenPlayingPlaylist={handleOpenPlayingPlaylist}
        dspActive={!dspState.masterBypass}
        onOpenAudioStudio={openAudioStudio}
      />

      {/* Toast Notification */}
      {toastMessage ? (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-36 lg:bottom-24 left-4 right-4 sm:left-auto sm:right-5 z-50 px-4 py-2.5 rounded-xl bg-zinc-800 border border-white/15 text-xs font-medium text-white shadow-xl text-center sm:text-left"
        >
          {toastMessage}
        </div>
      ) : null}

      {/* Modals */}
      <AudioStudioModal
        isOpen={audioStudioOpen}
        dspState={dspState}
        activePlaybackAnalyser={activePlaybackAnalyser}
        onChangeDspState={setDspState}
        onClose={closeAudioStudio}
      />

      <AutoPlaylistModal
        open={autoBuilderOpen}
        onClose={closeAutoBuilder}
        onGenerated={handleGeneratedPlaylist}
      />

      <AddToPlaylistModal
        song={songToAdd}
        playlists={allPlaylists}
        onClose={closeAddToPlaylistModal}
        onSelectPlaylist={handleAddSongToPlaylist}
        onCreateNewPlaylistWithSong={handleCreateNewPlaylistWithSong}
      />
    </div>
  );
}
