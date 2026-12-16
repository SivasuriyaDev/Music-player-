import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Hls from 'hls.js';
import {
  ArrowLeft,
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
  Playlist,
  RepeatMode,
  Song,
  SpotifyDirectoryItem,
} from './types/music';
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
} from './utils/mobileApiFallback';
import { readJsonSafe, resolveApiUrl } from './utils/safeFetchJson';
import {
  formatTotalPlaylistDuration,
  isPreviewStreamUrl,
  preferTrackArtwork,
} from './utils/tamilPlaylistEngine';

const CUSTOM_PLAYLISTS_KEY = 'isaistream_custom_playlists_v1';
const LIKED_SONGS_KEY = 'isaistream_liked_songs_v1';
const RECENT_SONGS_KEY = 'isaistream_recent_songs_v1';
const SAVED_STREAMS_KEY = 'isaistream_saved_streams_v1';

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

const EMPTY_OFFLINE_SNAPSHOT: OfflineSnapshot = {
  tracks: [],
  playlists: [],
  downloadedTrackKeys: new Set(),
  downloadedSongIds: new Set(),
  downloadedPlaylistIds: new Set(),
  totalBytes: 0,
};

export default function App() {
  const [navState, setNavState] = useState<{ entries: NavEntry[]; index: number }>({
    entries: [{ view: 'home', playlistId: null }],
    index: 0,
  });

  const currentNav = navState.entries[navState.index] ?? { view: 'home', playlistId: null };
  const activeView = currentNav.view;
  const selectedPlaylistId = currentNav.playlistId;
  const canGoBack = navState.index > 0;
  const canGoForward = navState.index < navState.entries.length - 1;

  const mainScrollRef = useRef<HTMLElement | null>(null);

  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [homeTab, setHomeTab] = useState<HomeTab>('all');
  const [libraryFilter, setLibraryFilter] = useState<LibraryFilter>('all');

  const [autoPlaylists, setAutoPlaylists] = useState<Playlist[]>([]);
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

  const [queue, setQueue] = useState<Song[]>([]);
  const [currentSong, setCurrentSong] = useState<Song | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const isPlayingRef = useRef(false);
  const [isShuffle, setIsShuffle] = useState(false);
  const [repeatMode, setRepeatMode] = useState<RepeatMode>('off');
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolume] = useState(0.85);
  const [muted, setMuted] = useState(false);
  const [audioError, setAudioError] = useState<string | null>(null);

  const [rightPanelOpen, setRightPanelOpen] = useState(true);
  const [fullScreenOpen, setFullScreenOpen] = useState(false);

  // Modals & toast
  const [autoBuilderOpen, setAutoBuilderOpen] = useState(false);
  const [songToAdd, setSongToAdd] = useState<Song | null>(null);
  const [refreshingPlaylistId, setRefreshingPlaylistId] = useState<string | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  useEffect(() => {
    isPlayingRef.current = isPlaying;
  }, [isPlaying]);

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
    setTimeout(() => {
      setToastMessage((prev) => (prev === msg ? null : prev));
    }, 3400);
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
      return Boolean(song && (song.streamUrl || isSongDownloaded(song)));
    },
    [isSongDownloaded]
  );

  const resolveSongsWithCache = useCallback(
    (songs: Song[]): Song[] => {
      return songs.map((song) => {
        const trackKey = buildClientTrackKey(song.title, song.artist);
        const resolved =
          resolvedAudioBindings[song.id] ?? (trackKey ? resolvedAudioBindings[trackKey] : undefined);
        if (song.streamUrl && !isBrokenPlaceholderUrl(song.streamUrl)) {
          const upgradedImg = preferTrackArtwork(song.imageUrl, resolved?.imageUrl);
          return upgradedImg !== song.imageUrl ? { ...song, imageUrl: upgradedImg } : song;
        }
        if (!resolved || !resolved.streamUrl) return song;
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

  const resolvedAutoPlaylists = useMemo(
    () => autoPlaylists.map((pl) => ({ ...pl, songs: resolveSongsWithCache(pl.songs) })),
    [autoPlaylists, resolveSongsWithCache]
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

  const pushNav = useCallback((entry: NavEntry) => {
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
      const nextEntries = [...prev.entries.slice(0, prev.index + 1), entry].slice(-40);
      return {
        entries: nextEntries,
        index: nextEntries.length - 1,
      };
    });
  }, []);

  useEffect(() => {
    mainScrollRef.current?.scrollTo({ top: 0 });
  }, [navState.index, activeView, selectedPlaylistId]);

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
      const entries = Object.entries(resolvedAudioBindings).slice(-800);
      window.localStorage.setItem(SAVED_STREAMS_KEY, JSON.stringify(Object.fromEntries(entries)));
    } catch {
      // Ignore quota errors
    }
  }, [resolvedAudioBindings]);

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

    const trackKey = buildClientTrackKey(song.title, song.artist);
    setResolvedAudioBindings((prev) => ({
      ...prev,
      [song.id]: binding,
      ...(trackKey ? { [trackKey]: binding } : {}),
    }));
    return { binding };
  }, []);

  // Sync HTML5 <audio> & HLS.js + Offline IndexedDB Playback Engine
  const currentSongIsOffline = isSongDownloaded(resolvedCurrentSong);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio || !resolvedCurrentSong) return;

    let cancelled = false;
    setAudioError(null);
    setCurrentTime(0);
    setDuration(resolvedCurrentSong.durationSec || 0);

    if (hlsRef.current) {
      hlsRef.current.destroy();
      hlsRef.current = null;
    }
    if (offlineCleanupRef.current) {
      offlineCleanupRef.current();
      offlineCleanupRef.current = null;
    }

    const startPlayback = async () => {
      // 1. Offline IndexedDB storage ALWAYS takes priority (zero network calls!)
      const offline = await getOfflineTrackPlayback(resolvedCurrentSong);
      if (cancelled) {
        offline?.cleanup();
        return;
      }

      if (offline) {
        offlineCleanupRef.current = offline.cleanup;

        if (offline.kind === 'blob' && offline.objectUrl) {
          audio.src = offline.objectUrl;
          audio.load();
          if (isPlayingRef.current) {
            audio.play().catch((err) => {
              if (err?.name === 'NotAllowedError') setIsPlaying(false);
            });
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
          audio.pause();
          if (audio.hasAttribute('src')) {
            audio.removeAttribute('src');
            audio.load();
          }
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
            if (!cancelled && isPlayingRef.current) {
              audio.play().catch((err) => {
                if (err?.name === 'NotAllowedError') setIsPlaying(false);
              });
            }
          });
          hls.on(Hls.Events.ERROR, (_event, data) => {
            if (!data.fatal || cancelled) return;
            if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
              hls.recoverMediaError();
              return;
            }
            hls.destroy();
            if (hlsRef.current === hls) hlsRef.current = null;
            setAudioError('Unable to play cached offline audio for this track.');
          });
          return;
        }
      }

      // 2. Online Streaming Playback
      if (!resolvedCurrentSong.streamUrl) {
        audio.pause();
        if (audio.hasAttribute('src')) {
          audio.removeAttribute('src');
          audio.load();
        }
        return;
      }

      const useHls = isHlsSong(resolvedCurrentSong);
      if (useHls && Hls.isSupported()) {
        audio.pause();
        if (audio.hasAttribute('src')) {
          audio.removeAttribute('src');
          audio.load();
        }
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
          if (!cancelled && isPlayingRef.current) {
            audio.play().catch((err) => {
              if (err?.name === 'NotAllowedError') {
                setIsPlaying(false);
              }
            });
          }
        });
        hls.on(Hls.Events.ERROR, (_event, data) => {
          if (!data.fatal || cancelled) return;

          if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
            hls.recoverMediaError();
            return;
          }

          hls.destroy();
          if (hlsRef.current === hls) {
            hlsRef.current = null;
          }

          // Auto-recover expired Gaana Akamai HMAC tokens once per track
          if (!hlsRecoveryAttemptedRef.current.has(resolvedCurrentSong.id)) {
            hlsRecoveryAttemptedRef.current.add(resolvedCurrentSong.id);
            void fetchResolvedAudioForSong(resolvedCurrentSong, true).then(({ binding }) => {
              if (cancelled || !binding?.streamUrl) {
                setAudioError('Audio stream interrupted. Tap Play to retry.');
                return;
              }
              setCurrentSong((prev) =>
                prev && prev.id === resolvedCurrentSong.id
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
            });
            return;
          }

          setAudioError('Audio stream interrupted. Tap Play to retry or select another track.');
        });
        return;
      }

      const streamHref = resolveApiUrl(resolvedCurrentSong.streamUrl);
      const targetHref = new URL(streamHref, window.location.origin).href;
      if (audio.src !== targetHref) {
        audio.src = streamHref;
        audio.load();
      }

      if (isPlayingRef.current) {
        audio.play().catch((err) => {
          if (err?.name === 'NotAllowedError') {
            setIsPlaying(false);
          }
        });
      }
    };

    void startPlayback();

    return () => {
      cancelled = true;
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
    fetchResolvedAudioForSong,
  ]);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio || !resolvedCurrentSong) return;

    if (!resolvedCurrentSong.streamUrl && !currentSongIsOffline) {
      audio.pause();
      return;
    }

    if (isPlaying) {
      // If HLS.js is actively attaching & hasn't parsed manifest yet, let MANIFEST_PARSED start playback
      if (hlsRef.current && audio.readyState === 0) {
        return;
      }
      audio.play().catch((err) => {
        if (err?.name === 'NotAllowedError') {
          setIsPlaying(false);
        } else if (err?.name !== 'AbortError' && !hlsRef.current) {
          setAudioError('Audio paused or unavailable right now.');
        }
      });
    } else {
      audio.pause();
    }
  }, [isPlaying, resolvedCurrentSong, currentSongIsOffline]);

  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.volume = muted ? 0 : volume;
    }
  }, [volume, muted]);

  const handleSeek = useCallback(
    (nextSec: number) => {
      if ((resolvedCurrentSong?.streamUrl || currentSongIsOffline) && audioRef.current) {
        audioRef.current.currentTime = nextSec;
      }
      setCurrentTime(nextSec);
    },
    [resolvedCurrentSong, currentSongIsOffline]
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

  const fetchAutoPlaylists = useCallback(async (refresh = false) => {
    setAutoLoading(true);
    setAutoError(null);
    try {
      const res = await fetch(resolveApiUrl(`/api/tamil/playlists/auto${refresh ? '?refresh=1' : ''}`));
      if (!res.ok) throw new Error('Failed to fetch Tamil auto-playlists');
      const data = await readJsonSafe<{ playlists: Playlist[]; featuredSongs: Song[] }>(res);
      if (!Array.isArray(data.playlists) || data.playlists.length === 0) {
        throw new Error('Empty auto-playlists response');
      }
      setAutoPlaylists(data.playlists);
      setFeaturedSongs(data.featuredSongs);
      setQueue((prev) => (prev.length === 0 ? data.featuredSongs : prev));
      setCurrentSong((prev) => prev ?? data.featuredSongs[0] ?? null);
    } catch {
      try {
        const fbData = await fallbackGetAutoPlaylists(refresh);
        setAutoPlaylists(fbData.playlists);
        setFeaturedSongs(fbData.featuredSongs);
        setQueue((prev) => (prev.length === 0 ? fbData.featuredSongs : prev));
        setCurrentSong((prev) => prev ?? fbData.featuredSongs[0] ?? null);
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
  }, []);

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

  const likedSongIds = useMemo(() => new Set(likedSongs.map((s) => s.id)), [likedSongs]);

  const allPlaylists = useMemo(() => {
    const map = new Map<string, Playlist>();
    for (const pl of [...resolvedCustomPlaylists, ...resolvedAutoPlaylists, ...resolvedDirectoryPlaylists]) {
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
    if (!canGoBack) return;
    const target = navState.entries[navState.index - 1];
    setNavState((prev) => ({ ...prev, index: Math.max(0, prev.index - 1) }));
    if (target?.view === 'artist' && target.artistName && artistProfile?.name !== target.artistName) {
      loadArtistProfile(target.artistName);
    }
    if (target?.view === 'search' && target.searchQuery && searchQuery !== target.searchQuery) {
      executeSearch(target.searchQuery);
    }
  }, [canGoBack, navState, artistProfile, searchQuery, loadArtistProfile, executeSearch]);

  const handleGoForward = useCallback(() => {
    if (!canGoForward) return;
    const target = navState.entries[navState.index + 1];
    setNavState((prev) => ({
      ...prev,
      index: Math.min(prev.entries.length - 1, prev.index + 1),
    }));
    if (target?.view === 'artist' && target.artistName && artistProfile?.name !== target.artistName) {
      loadArtistProfile(target.artistName);
    }
    if (target?.view === 'search' && target.searchQuery && searchQuery !== target.searchQuery) {
      executeSearch(target.searchQuery);
    }
  }, [canGoForward, navState, artistProfile, searchQuery, loadArtistProfile, executeSearch]);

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
      const idx = songQueue.findIndex((s) => s.id === current.id);
      const nextTrack = idx >= 0 ? songQueue[(idx + 1) % songQueue.length] : songQueue[0];
      if (!nextTrack || nextTrack.id === current.id) return;
      const resolvedNext = resolveSingleSong(nextTrack) ?? nextTrack;
      if (!isTrackPlayable(resolvedNext)) {
        void fetchResolvedAudioForSong(resolvedNext);
      }
    },
    [resolveSingleSong, isTrackPlayable, fetchResolvedAudioForSong]
  );

  const resolveAndPlaySong = useCallback(
    async (
      song: Song,
      songQueue?: Song[],
      options: { autoAdvanceOnMiss?: boolean } = {}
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
          const candidate =
            offset === 0
              ? song
              : effectiveQueue[(startIdx + offset) % effectiveQueue.length] ?? song;
          activeCandidate = candidate;
          if (playSeqRef.current !== seq) return;

          setCurrentSong(candidate);
          setIsPlaying(false);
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

        setAudioError(`Could not stream "${activeCandidate.title}". Please try another track.`);
        showToast(`"${activeCandidate.title}" is currently unavailable.`);
      } finally {
        if (playSeqRef.current === seq) {
          setResolvingSongId(null);
        }
      }
    },
    [isTrackPlayable, fetchResolvedAudioForSong, prefetchNextTrack, recordRecentSong, showToast]
  );

  const handlePlaySong = useCallback(
    (song: Song, songQueue: Song[]) => {
      const resolved = resolveSingleSong(song) ?? song;
      const nextQueue = songQueue.length > 0 ? songQueue : [resolved];

      if (!isTrackPlayable(resolved)) {
        void resolveAndPlaySong(resolved, nextQueue);
        return;
      }

      playSeqRef.current += 1;
      setResolvingSongId(null);
      if (resolvedCurrentSong?.id === resolved.id) {
        setIsPlaying((p) => !p);
        return;
      }
      setQueue(nextQueue);
      setCurrentSong(resolved);
      setIsPlaying(true);
      recordRecentSong(resolved);
      prefetchNextTrack(resolved, nextQueue);
    },
    [resolvedCurrentSong, resolveSingleSong, isTrackPlayable, resolveAndPlaySong, recordRecentSong, prefetchNextTrack]
  );

  const handlePlayPlaylist = useCallback(
    (playlist: Playlist, shuffle = false) => {
      if (playlist.songs.length === 0) return;

      if (
        !shuffle &&
        resolvedCurrentSong &&
        isTrackPlayable(resolvedCurrentSong) &&
        playlist.songs.some((s) => s.id === resolvedCurrentSong.id)
      ) {
        setIsPlaying((p) => !p);
        return;
      }

      const resolvedSongs = resolveSongsWithCache(playlist.songs);
      const list = shuffle
        ? [...resolvedSongs].sort(() => Math.random() - 0.5)
        : resolvedSongs;
      const firstPlayable = list.find(isTrackPlayable);
      const firstTrack = firstPlayable ?? list[0];
      if (!firstTrack) return;
      setIsShuffle(shuffle);

      if (!isTrackPlayable(firstTrack)) {
        void resolveAndPlaySong(firstTrack, list, { autoAdvanceOnMiss: true });
        return;
      }

      playSeqRef.current += 1;
      setResolvingSongId(null);
      setQueue(list);
      setCurrentSong(firstTrack);
      setIsPlaying(true);
      recordRecentSong(firstTrack);
      prefetchNextTrack(firstTrack, list);
    },
    [
      resolvedCurrentSong,
      isTrackPlayable,
      resolveSongsWithCache,
      resolveAndPlaySong,
      recordRecentSong,
      prefetchNextTrack,
    ]
  );

  const handleNext = useCallback(() => {
    if (resolvedQueue.length === 0 || !resolvedCurrentSong) return;
    let nextSong: Song | undefined;
    if (isShuffle && resolvedQueue.length > 1) {
      const playableOthers = resolvedQueue.filter(
        (s) => s.id !== resolvedCurrentSong.id && isTrackPlayable(s)
      );
      const candidates =
        playableOthers.length > 0
          ? playableOthers
          : resolvedQueue.filter((s) => s.id !== resolvedCurrentSong.id);
      nextSong = candidates[Math.floor(Math.random() * candidates.length)];
    } else {
      const idx = resolvedQueue.findIndex((s) => s.id === resolvedCurrentSong.id);
      const nextIdx = idx >= 0 ? (idx + 1) % resolvedQueue.length : 0;
      nextSong = resolvedQueue[nextIdx];
    }
    if (!nextSong) return;
    if (!isTrackPlayable(nextSong)) {
      void resolveAndPlaySong(nextSong, resolvedQueue, { autoAdvanceOnMiss: true });
      return;
    }
    playSeqRef.current += 1;
    setResolvingSongId(null);
    setCurrentSong(nextSong);
    setIsPlaying(true);
    recordRecentSong(nextSong);
    prefetchNextTrack(nextSong, resolvedQueue);
  }, [
    resolvedQueue,
    resolvedCurrentSong,
    isShuffle,
    isTrackPlayable,
    resolveAndPlaySong,
    recordRecentSong,
    prefetchNextTrack,
  ]);

  const handlePrev = useCallback(() => {
    if (resolvedQueue.length === 0 || !resolvedCurrentSong) return;
    const activePos = isTrackPlayable(resolvedCurrentSong) ? audioRef.current?.currentTime ?? 0 : 0;
    if (isTrackPlayable(resolvedCurrentSong) && activePos > 4) {
      if (audioRef.current) {
        audioRef.current.currentTime = 0;
      }
      setCurrentTime(0);
      return;
    }
    const idx = resolvedQueue.findIndex((s) => s.id === resolvedCurrentSong.id);
    const prevIdx = idx > 0 ? idx - 1 : resolvedQueue.length - 1;
    const prevSong = resolvedQueue[prevIdx];
    if (!prevSong) return;
    if (!isTrackPlayable(prevSong)) {
      void resolveAndPlaySong(prevSong, resolvedQueue);
      return;
    }
    playSeqRef.current += 1;
    setResolvingSongId(null);
    setCurrentSong(prevSong);
    setIsPlaying(true);
    recordRecentSong(prevSong);
  }, [resolvedQueue, resolvedCurrentSong, isTrackPlayable, resolveAndPlaySong, recordRecentSong]);

  const handleTogglePlayCurrent = useCallback(() => {
    if (!resolvedCurrentSong) return;
    if (!isTrackPlayable(resolvedCurrentSong)) {
      void resolveAndPlaySong(resolvedCurrentSong, resolvedQueue, { autoAdvanceOnMiss: true });
      return;
    }
    setIsPlaying((p) => !p);
  }, [resolvedCurrentSong, resolvedQueue, isTrackPlayable, resolveAndPlaySong]);

  const handleAudioEnded = useCallback(() => {
    if (repeatMode === 'one') {
      if (isTrackPlayable(resolvedCurrentSong) && audioRef.current) {
        audioRef.current.currentTime = 0;
        audioRef.current.play().catch(() => {});
        return;
      }
    }
    if (repeatMode === 'off' && !isShuffle && resolvedCurrentSong && resolvedQueue.length > 0) {
      const idx = resolvedQueue.findIndex((s) => s.id === resolvedCurrentSong.id);
      if (idx === resolvedQueue.length - 1) {
        setIsPlaying(false);
        return;
      }
    }
    handleNext();
  }, [repeatMode, isShuffle, resolvedCurrentSong, resolvedQueue, isTrackPlayable, handleNext]);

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
      if (downloadingSongIds.has(song.id)) return;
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
        setDownloadingSongIds((prev) => {
          const next = new Set(prev);
          next.delete(song.id);
          return next;
        });
      }
    },
    [downloadingSongIds, resolveSingleSong, resolveSingleSongForDownload, refreshOfflineSnapshot, showToast]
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
    if (!playlist.autoRule) return;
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

  return (
    <div className="h-[100dvh] w-screen overflow-hidden flex flex-col bg-black text-white">
      {/* Shared HTML5 Audio Element */}
      <audio
        ref={audioRef}
        preload="metadata"
        onTimeUpdate={() => {
          if (audioRef.current) setCurrentTime(audioRef.current.currentTime);
        }}
        onLoadedMetadata={() => {
          if (audioRef.current && Number.isFinite(audioRef.current.duration)) {
            setDuration(audioRef.current.duration);
          }
        }}
        onEnded={handleAudioEnded}
        onError={() => {
          if (hlsRef.current || currentSongIsOffline) return;
          if (resolvedCurrentSong && resolvedCurrentSong.streamUrl) {
            setAudioError('Refreshing audio stream...');
            void fetchResolvedAudioForSong(resolvedCurrentSong, true).then(({ binding }) => {
              if (!binding) {
                setAudioError('Playback failed. Please try another track.');
                return;
              }
              if (binding.streamUrl && binding.streamUrl !== resolvedCurrentSong.streamUrl) {
                setCurrentSong((prev) =>
                  prev && prev.id === resolvedCurrentSong.id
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
              } else {
                setAudioError('Playback failed. Please try another track.');
              }
            });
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
          onCloseMobile={() => setMobileMenuOpen(false)}
          onNavigate={handleNavigate}
          onOpenDownloads={handleOpenDownloads}
          onOpenAutoBuilder={() => setAutoBuilderOpen(true)}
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
                  onClick={() => setMobileMenuOpen(true)}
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
                  onClick={() => setAutoBuilderOpen(true)}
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
                  onClick={() => setMobileMenuOpen(true)}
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
                  onClick={() => setAutoBuilderOpen(true)}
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
                onClick={() => setAutoBuilderOpen(true)}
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

            {activeView === 'home' ? (
              <HomeView
                activeTab={homeTab}
                onChangeTab={setHomeTab}
                autoPlaylists={resolvedAutoPlaylists}
                customPlaylists={resolvedCustomPlaylists}
                spotifyDirectory={spotifyDirectory}
                loadingDirectoryId={loadingDirectoryId}
                featuredSongs={resolvedFeaturedSongs}
                recentlyPlayed={resolvedRecentlyPlayed}
                downloadedTracksCount={offlineSnapshot.tracks.length}
                downloadedBytes={offlineSnapshot.totalBytes}
                downloadedPlaylistIds={offlineSnapshot.downloadedPlaylistIds}
                isSongDownloaded={isSongDownloaded}
                downloadingSongIds={downloadingSongIds}
                loading={autoLoading}
                currentSongId={resolvedCurrentSong?.id}
                isPlaying={isPlaying}
                likedSongIds={likedSongIds}
                onOpenPlaylist={(id) => handleNavigate('playlist', id)}
                onPlayPlaylist={(pl) => handlePlayPlaylist(pl, false)}
                onOpenDirectoryPlaylist={handleOpenDirectoryPlaylist}
                onOpenSpotifyView={() => handleNavigate('spotify')}
                onOpenDownloads={handleOpenDownloads}
                onDownloadSong={(s) => void handleDownloadSong(s)}
                onDeleteOfflineSong={(s) => void handleDeleteOfflineSong(s)}
                onSelectArtist={handleSelectArtist}
                onPlaySong={handlePlaySong}
                onToggleLike={handleToggleLike}
                onRequestAddToPlaylist={(s) => setSongToAdd(s)}
                onOpenAutoBuilder={() => setAutoBuilderOpen(true)}
                onRefreshAutoPlaylists={() => fetchAutoPlaylists(true)}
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
                onDownloadSong={(s) => void handleDownloadSong(s)}
                onDeleteOfflineSong={(s) => void handleDeleteOfflineSong(s)}
                onSearch={handleSearch}
                onSelectArtist={handleSelectArtist}
                onPlaySong={handlePlaySong}
                onToggleLike={handleToggleLike}
                onRequestAddToPlaylist={(s) => setSongToAdd(s)}
                onCreatePlaylistFromResults={handleCreatePlaylistFromResults}
              />
            ) : null}

            {activeView === 'spotify' ? (
              <SpotifyDirectoryView
                directory={spotifyDirectory}
                loadingPlaylistId={loadingDirectoryId}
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
                currentTime={currentTime}
                duration={duration}
                volume={volume}
                muted={muted}
                audioError={audioError}
                queue={resolvedQueue}
                recentlyPlayed={resolvedRecentlyPlayed}
                likedSongIds={likedSongIds}
                isSongDownloaded={isSongDownloaded}
                onTogglePlay={handleTogglePlayCurrent}
                onNext={handleNext}
                onPrev={handlePrev}
                onToggleShuffle={() => setIsShuffle((s) => !s)}
                onCycleRepeat={handleCycleRepeat}
                onToggleLike={handleToggleLike}
                onDownloadSong={(s) => void handleDownloadSong(s)}
                onDeleteOfflineSong={(s) => void handleDeleteOfflineSong(s)}
                onSeek={handleSeek}
                onChangeVolume={handleChangeVolume}
                onToggleMute={handleToggleMute}
                onRequestAddToPlaylist={(s) => setSongToAdd(s)}
                onSelectArtist={handleSelectArtist}
                onPlaySong={handlePlaySong}
                onOpenFullScreen={() => setFullScreenOpen(true)}
                onMinimize={() => (canGoBack ? handleGoBack() : handleNavigate('home'))}
                onBrowseHome={() => handleNavigate('home')}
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
                onOpenPlaylist={(id) => handleNavigate('playlist', id)}
                onPlayPlaylist={(pl) => handlePlayPlaylist(pl, false)}
                onOpenLiked={() => handleNavigate('liked')}
                onPlaySong={handlePlaySong}
                onToggleLike={handleToggleLike}
                onRequestAddToPlaylist={(s) => setSongToAdd(s)}
                onOpenAutoBuilder={() => setAutoBuilderOpen(true)}
                onDownloadSong={(s) => void handleDownloadSong(s)}
                onDeleteOfflineSong={(s) => void handleDeleteOfflineSong(s)}
                onDeleteOfflinePlaylist={(id, name) => void handleDeleteOfflinePlaylist(id, name)}
                onClearAllOffline={() => void handleClearAllOffline()}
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
                onDownloadSong={(s) => void handleDownloadSong(s)}
                onDeleteOfflineSong={(s) => void handleDeleteOfflineSong(s)}
                onPlaySong={handlePlaySong}
                onPlayPlaylist={handlePlayPlaylist}
                onToggleLike={handleToggleLike}
                onRequestAddToPlaylist={(s) => setSongToAdd(s)}
                onSaveArtistPlaylist={handleCreatePlaylistFromResults}
                onSearchAlbum={handleSearch}
              />
            ) : null}

            {activeView === 'playlist' && activePlaylist ? (
              <PlaylistDetailView
                playlist={activePlaylist}
                isCustom={isCustomActivePlaylist}
                currentSongId={resolvedCurrentSong?.id}
                isPlaying={isPlaying}
                likedSongIds={likedSongIds}
                isPlaylistDownloaded={offlineSnapshot.downloadedPlaylistIds.has(activePlaylist.id)}
                offlinePlaylistSizeBytes={offlineActivePlaylistRecord?.sizeBytes ?? 0}
                playlistDownloadProgress={playlistDownloadProgress}
                isSongDownloaded={isSongDownloaded}
                downloadingSongIds={downloadingSongIds}
                onDownloadPlaylist={(pl) => void handleDownloadPlaylist(pl)}
                onCancelPlaylistDownload={handleCancelPlaylistDownload}
                onDeleteOfflinePlaylist={(id, name) => void handleDeleteOfflinePlaylist(id, name)}
                onDownloadSong={(s) => void handleDownloadSong(s)}
                onDeleteOfflineSong={(s) => void handleDeleteOfflineSong(s)}
                onPlayPlaylist={handlePlayPlaylist}
                onPlaySong={handlePlaySong}
                onToggleLike={handleToggleLike}
                onRequestAddToPlaylist={(s) => setSongToAdd(s)}
                onSelectArtist={handleSelectArtist}
                onDeletePlaylist={handleDeletePlaylist}
                onRefreshPlaylist={handleRefreshSinglePlaylist}
                refreshing={refreshingPlaylistId === activePlaylist.id}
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
                    onDownloadSong={(s) => void handleDownloadSong(s)}
                    onDeleteOfflineSong={(s) => void handleDeleteOfflineSong(s)}
                    onPlaySong={handlePlaySong}
                    onToggleLike={handleToggleLike}
                    onRequestAddToPlaylist={(s) => setSongToAdd(s)}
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
          isResolving={Boolean(resolvedCurrentSong && resolvingSongId === resolvedCurrentSong.id)}
          isDownloaded={currentSongIsOffline}
          isDownloading={Boolean(
            resolvedCurrentSong && downloadingSongIds.has(resolvedCurrentSong.id)
          )}
          queue={resolvedQueue}
          recentlyPlayed={resolvedRecentlyPlayed}
          likedSongIds={likedSongIds}
          onClose={() => setRightPanelOpen(false)}
          onPlaySong={handlePlaySong}
          onToggleLike={handleToggleLike}
          onDownloadSong={(s) => void handleDownloadSong(s)}
          onDeleteOfflineSong={(s) => void handleDeleteOfflineSong(s)}
          onSelectArtist={handleSelectArtist}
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
        currentTime={currentTime}
        duration={duration}
        volume={volume}
        muted={muted}
        audioError={audioError}
        onTogglePlay={handleTogglePlayCurrent}
        onNext={handleNext}
        onPrev={handlePrev}
        onToggleShuffle={() => setIsShuffle((s) => !s)}
        onCycleRepeat={handleCycleRepeat}
        onToggleLike={handleToggleLike}
        onDownloadSong={(s) => void handleDownloadSong(s)}
        onDeleteOfflineSong={(s) => void handleDeleteOfflineSong(s)}
        onSeek={handleSeek}
        onChangeVolume={handleChangeVolume}
        onToggleMute={handleToggleMute}
        onToggleRightPanel={() => setRightPanelOpen((o) => !o)}
        onOpenFullScreen={() => setFullScreenOpen(true)}
        onOpenPlayerPage={() => handleNavigate('player')}
        onSelectArtist={handleSelectArtist}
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
        currentTime={currentTime}
        duration={duration}
        volume={volume}
        muted={muted}
        audioError={audioError}
        queue={resolvedQueue}
        recentlyPlayed={resolvedRecentlyPlayed}
        likedSongIds={likedSongIds}
        isSongDownloaded={isSongDownloaded}
        onClose={() => setFullScreenOpen(false)}
        onTogglePlay={handleTogglePlayCurrent}
        onNext={handleNext}
        onPrev={handlePrev}
        onToggleShuffle={() => setIsShuffle((s) => !s)}
        onCycleRepeat={handleCycleRepeat}
        onToggleLike={handleToggleLike}
        onDownloadSong={(s) => void handleDownloadSong(s)}
        onDeleteOfflineSong={(s) => void handleDeleteOfflineSong(s)}
        onSeek={handleSeek}
        onChangeVolume={handleChangeVolume}
        onToggleMute={handleToggleMute}
        onSelectArtist={handleSelectArtist}
        onPlaySong={handlePlaySong}
        onRequestAddToPlaylist={(s) => setSongToAdd(s)}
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
      <AutoPlaylistModal
        open={autoBuilderOpen}
        onClose={() => setAutoBuilderOpen(false)}
        onGenerated={handleGeneratedPlaylist}
      />

      <AddToPlaylistModal
        song={songToAdd}
        playlists={allPlaylists}
        onClose={() => setSongToAdd(null)}
        onSelectPlaylist={handleAddSongToPlaylist}
        onCreateNewPlaylistWithSong={handleCreateNewPlaylistWithSong}
      />
    </div>
  );
}
