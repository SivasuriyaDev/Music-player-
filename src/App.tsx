import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Hls from 'hls.js';
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Disc3,
  HardDrive,
  Heart,
  Home,
  Library,
  ListMusic,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import { ArtistView } from './components/ArtistView';
import { CoverArt } from './components/CoverArt';
import { FullScreenPlayer } from './components/FullScreenPlayer';
import { HomeView, type HomeTab } from './components/HomeView';
import { LibraryView } from './components/LibraryView';
import { LocalAudioView } from './components/LocalAudioView';
import { AddMp3Modal, AddToPlaylistModal, AutoPlaylistModal } from './components/Modals';
import { MusicPlayerView } from './components/MusicPlayerView';
import { PlayerBar } from './components/PlayerBar';
import { PlaylistDetailView } from './components/PlaylistDetailView';
import { RightPanel } from './components/RightPanel';
import { ScraperDashboardView } from './components/ScraperDashboardView';
import { SearchView } from './components/SearchView';
import { Sidebar } from './components/Sidebar';
import { SpotifyDirectoryView } from './components/SpotifyDirectoryView';
import { TrackTable } from './components/TrackTable';
import type {
  ActiveView,
  CustomMp3Input,
  Playlist,
  RepeatMode,
  Song,
  SpotifyDirectoryItem,
} from './types/music';
import type { ExtractedMetadataRecord, SongMatchCandidate } from './types/scraper';
import { readJsonSafe } from './utils/safeFetchJson';
import {
  classifyTamilMood,
  detectAudioQualityLabel,
  formatTotalPlaylistDuration,
  isPreviewStreamUrl,
  mergeLocalAudioWithCatalog,
  preferTrackArtwork,
  sanitizeHttpUrl,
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

function buildClientTrackKey(title?: string, artist?: string): string {
  const cleanTitle = (title || '')
    .toLowerCase()
    .replace(/\([^)]*\)|\[[^\]]*\]/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
  const primaryArtist = (artist || '')
    .split(/,|&|\bfeat\.?\b|\bft\.?\b|\|/i)[0]
    ?.toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim() ?? '';
  return cleanTitle ? `${cleanTitle}::${primaryArtist}` : '';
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

interface ManualAudioBinding {
  streamUrl: string;
  bitrateLabel: string;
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
    song.streamUrl.startsWith('/api/tamil/gaana-hls') ||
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
    sourceLabel: 'Full Track Ready',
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

export default function App() {
  // Real browser-style history stack for Spotify-like < Back and > Forward navigation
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
  const quickFileInputRef = useRef<HTMLInputElement | null>(null);
  const pendingAttachSongRef = useRef<Song | null>(null);

  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [homeTab, setHomeTab] = useState<HomeTab>('all');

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
  const [localSongs, setLocalSongs] = useState<Song[]>([]);
  const [manualBindings, setManualBindings] = useState<Record<string, ManualAudioBinding>>({});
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
      // Expire Gaana HLS bindings older than 2 hours in localStorage so fresh tokens get fetched when needed
      if (val.playbackType === 'gaana-hls' && val.savedAt) {
        const ageMs = Date.now() - Date.parse(val.savedAt);
        if (!Number.isFinite(ageMs) || ageMs > 2 * 60 * 60 * 1000) continue;
      }
      clean[key] = val;
    }
    return clean;
  });
  const [resolvingSongId, setResolvingSongId] = useState<string | null>(null);
  const [makingPlayablePlaylistId, setMakingPlayablePlaylistId] = useState<string | null>(null);
  const playSeqRef = useRef(0);
  const didAutoSyncConnectorsRef = useRef(false);

  // Search state
  const [searchQuery, setSearchQuery] = useState('');
  const [quickSearchInput, setQuickSearchInput] = useState('');
  const [searchResults, setSearchResults] = useState<Song[]>([]);
  const [searchLoading, setSearchLoading] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);

  // Artist profile state
  const [artistProfile, setArtistProfile] = useState<ArtistProfileData | null>(null);
  const [artistLoading, setArtistLoading] = useState(false);

  // Shared Audio Engine (HTML5 <audio> + HLS.js for GaanaPy 320 kbps) & Panels state
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const hlsRef = useRef<Hls | null>(null);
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
  const [addMp3Open, setAddMp3Open] = useState(false);
  const [songToAdd, setSongToAdd] = useState<Song | null>(null);
  const [refreshingPlaylistId, setRefreshingPlaylistId] = useState<string | null>(null);
  const [syncingConnectors, setSyncingConnectors] = useState(false);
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

  // Merge user's local 320kbps/Lossless audio files and auto-resolved full-track streams
  const resolveSongsWithLocal = useCallback(
    (songs: Song[]): Song[] => {
      const merged = localSongs.length > 0 ? mergeLocalAudioWithCatalog(songs, localSongs) : songs;
      return merged.map((song) => {
        const trackKey = buildClientTrackKey(song.title, song.artist);
        const resolved =
          resolvedAudioBindings[song.id] ?? (trackKey ? resolvedAudioBindings[trackKey] : undefined);
        const manual = manualBindings[song.id];
        if (manual) {
          return {
            ...song,
            streamUrl: manual.streamUrl,
            sourceType: 'local-file',
            sourceLabel: 'Local Full Track',
            bitrateLabel: manual.bitrateLabel,
            isPreview: false,
            imageUrl: preferTrackArtwork(song.imageUrl, resolved?.imageUrl),
          };
        }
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
    [localSongs, manualBindings, resolvedAudioBindings]
  );

  const resolveSingleSong = useCallback(
    (song: Song | null): Song | null => {
      if (!song) return null;
      return resolveSongsWithLocal([song])[0] ?? song;
    },
    [resolveSongsWithLocal]
  );

  const resolvedFeaturedSongs = useMemo(
    () => resolveSongsWithLocal(featuredSongs),
    [featuredSongs, resolveSongsWithLocal]
  );

  const resolvedAutoPlaylists = useMemo(
    () => autoPlaylists.map((pl) => ({ ...pl, songs: resolveSongsWithLocal(pl.songs) })),
    [autoPlaylists, resolveSongsWithLocal]
  );

  const resolvedCustomPlaylists = useMemo(
    () => customPlaylists.map((pl) => ({ ...pl, songs: resolveSongsWithLocal(pl.songs) })),
    [customPlaylists, resolveSongsWithLocal]
  );

  const resolvedDirectoryPlaylists = useMemo(
    () => directoryPlaylists.map((pl) => ({ ...pl, songs: resolveSongsWithLocal(pl.songs) })),
    [directoryPlaylists, resolveSongsWithLocal]
  );

  const resolvedSearchResults = useMemo(
    () => resolveSongsWithLocal(searchResults),
    [searchResults, resolveSongsWithLocal]
  );

  const resolvedLikedSongs = useMemo(
    () => resolveSongsWithLocal(likedSongs),
    [likedSongs, resolveSongsWithLocal]
  );

  const resolvedRecentlyPlayed = useMemo(
    () => resolveSongsWithLocal(recentlyPlayed),
    [recentlyPlayed, resolveSongsWithLocal]
  );

  const resolvedArtistProfile = useMemo(
    () =>
      artistProfile
        ? { ...artistProfile, tracks: resolveSongsWithLocal(artistProfile.tracks) }
        : null,
    [artistProfile, resolveSongsWithLocal]
  );

  const resolvedQueue = useMemo(
    () => resolveSongsWithLocal(queue),
    [queue, resolveSongsWithLocal]
  );

  const resolvedCurrentSong = useMemo(
    () => resolveSingleSong(currentSong),
    [currentSong, resolveSingleSong]
  );

  const matchedCatalogCount = useMemo(() => {
    const seen = new Set<string>();
    const pool = [
      ...resolvedFeaturedSongs,
      ...resolvedAutoPlaylists.flatMap((p) => p.songs),
      ...resolvedDirectoryPlaylists.flatMap((p) => p.songs),
      ...resolvedCustomPlaylists.flatMap((p) => p.songs),
    ];
    for (const s of pool) {
      if (s.streamUrl && s.spotifyTrackId) {
        seen.add(s.id);
      }
    }
    return seen.size;
  }, [
    resolvedFeaturedSongs,
    resolvedAutoPlaylists,
    resolvedDirectoryPlaylists,
    resolvedCustomPlaylists,
  ]);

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

  // Scroll main viewport to top on navigation changes
  useEffect(() => {
    mainScrollRef.current?.scrollTo({ top: 0 });
  }, [navState.index, activeView, selectedPlaylistId]);

  // Persist user collections (never store temporary blob URLs in localStorage)
  useEffect(() => {
    try {
      window.localStorage.setItem(CUSTOM_PLAYLISTS_KEY, JSON.stringify(customPlaylists));
    } catch {
      // Ignore storage quota errors
    }
  }, [customPlaylists]);

  useEffect(() => {
    try {
      window.localStorage.setItem(LIKED_SONGS_KEY, JSON.stringify(likedSongs));
    } catch {
      // Ignore storage quota errors
    }
  }, [likedSongs]);

  useEffect(() => {
    try {
      window.localStorage.setItem(RECENT_SONGS_KEY, JSON.stringify(recentlyPlayed));
    } catch {
      // Ignore storage quota errors
    }
  }, [recentlyPlayed]);

  useEffect(() => {
    try {
      const entries = Object.entries(resolvedAudioBindings).slice(-800);
      window.localStorage.setItem(SAVED_STREAMS_KEY, JSON.stringify(Object.fromEntries(entries)));
    } catch {
      // Ignore storage quota errors
    }
  }, [resolvedAudioBindings]);

  // Sync HTML5 <audio> & HLS.js engine with resolvedCurrentSong and isPlaying
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio || !resolvedCurrentSong) return;

    setAudioError(null);
    setCurrentTime(0);
    setDuration(resolvedCurrentSong.durationSec || 0);

    if (hlsRef.current) {
      hlsRef.current.destroy();
      hlsRef.current = null;
    }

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
      });
      hlsRef.current = hls;
      hls.loadSource(resolvedCurrentSong.streamUrl);
      hls.attachMedia(audio);
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        if (isPlayingRef.current) {
          audio.play().catch((err) => {
            if (err?.name === 'NotAllowedError') {
              setIsPlaying(false);
            }
          });
        }
      });
      hls.on(Hls.Events.ERROR, (_event, data) => {
        if (data.fatal) {
          hls.destroy();
          if (hlsRef.current === hls) {
            hlsRef.current = null;
          }
          setAudioError('HLS stream interrupted. Tap Play to retry or select another track.');
        }
      });
      return () => {
        hls.destroy();
        if (hlsRef.current === hls) {
          hlsRef.current = null;
        }
      };
    }

    const targetHref = new URL(resolvedCurrentSong.streamUrl, window.location.origin).href;
    if (audio.src !== targetHref) {
      audio.src = resolvedCurrentSong.streamUrl;
      audio.load();
    }

    if (isPlayingRef.current) {
      audio.play().catch((err) => {
        if (err?.name === 'NotAllowedError') {
          setIsPlaying(false);
        }
      });
    }
    return undefined;
  }, [resolvedCurrentSong?.id, resolvedCurrentSong?.streamUrl, resolvedCurrentSong?.isHls]);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio || !resolvedCurrentSong) return;

    if (!resolvedCurrentSong.streamUrl) {
      audio.pause();
      return;
    }

    if (isPlaying) {
      audio.play().catch((err) => {
        if (err?.name === 'NotAllowedError') {
          setIsPlaying(false);
        } else if (!hlsRef.current) {
          setAudioError('Audio paused or unavailable for this file.');
        }
      });
    } else {
      audio.pause();
    }
  }, [isPlaying, resolvedCurrentSong]);

  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.volume = muted ? 0 : volume;
    }
  }, [volume, muted]);

  const handleSeek = useCallback(
    (nextSec: number) => {
      if (resolvedCurrentSong?.streamUrl && audioRef.current) {
        audioRef.current.currentTime = nextSec;
      }
      setCurrentTime(nextSec);
    },
    [resolvedCurrentSong]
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
      const res = await fetch(`/api/tamil/playlists/auto${refresh ? '?refresh=1' : ''}`);
      if (!res.ok) throw new Error('Failed to fetch Tamil auto-playlists');
      const data = await readJsonSafe<{ playlists: Playlist[]; featuredSongs: Song[] }>(res);
      setAutoPlaylists(data.playlists);
      setFeaturedSongs(data.featuredSongs);
      setQueue((prev) => (prev.length === 0 ? data.featuredSongs : prev));
      setCurrentSong((prev) => prev ?? data.featuredSongs[0] ?? null);
    } catch {
      setAutoError('Unable to load Tamil auto-playlists. Check your connection and retry.');
    } finally {
      setAutoLoading(false);
    }
  }, []);

  const fetchSpotifyDirectory = useCallback(async () => {
    try {
      const res = await fetch('/api/spotify/directory');
      if (!res.ok) return;
      const data = await readJsonSafe<{ items?: SpotifyDirectoryItem[] }>(res);
      setSpotifyDirectory(data.items ?? []);
    } catch {
      // Non-blocking fallback
    }
  }, []);

  const fetchSavedStreamsFromServer = useCallback(async () => {
    try {
      const res = await fetch('/api/tamil/saved-tracks');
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
          sourceLabel?: string | null;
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
            sourceLabel:
              t.sourceLabel ||
              (pbType === 'gaana-hls' ? 'GaanaPy · Full Audio' : 'JioSaavnPy · Full Audio'),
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
    return Array.from(map.values());
  }, [resolvedCustomPlaylists, resolvedAutoPlaylists, resolvedDirectoryPlaylists]);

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
      const res = await fetch(`/api/tamil/search?q=${encodeURIComponent(clean)}&limit=28`);
      if (!res.ok) throw new Error('Search failed');
      const data = await readJsonSafe<{ songs: Song[] }>(res);
      setSearchResults(data.songs);
    } catch {
      setSearchError('Could not complete Tamil song search. Please try again.');
    } finally {
      setSearchLoading(false);
    }
  }, []);

  const loadArtistProfile = useCallback(
    async (clean: string) => {
      setArtistLoading(true);
      try {
        const res = await fetch(`/api/tamil/artist?name=${encodeURIComponent(clean)}`);
        if (!res.ok) throw new Error('Artist lookup failed');
        const data = await readJsonSafe<ArtistProfileData>(res);
        setArtistProfile(data);
      } catch {
        showToast(`Unable to load tracks for ${clean}`);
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

  const fetchResolvedAudioForSong = useCallback(async (song: Song, forceRefresh = false) => {
    try {
      const res = await fetch('/api/tamil/resolve-audio', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: song.title,
          artist: song.artist,
          album: song.album,
          forceRefresh,
        }),
      });
      if (!res.ok) return { binding: null, searchedSources: [] as string[] };
      const data = await readJsonSafe<{
        found?: boolean;
        playbackType?: 'direct-audio' | 'gaana-hls' | 'jiosaavn-aac' | null;
        streamUrl?: string | null;
        isHls?: boolean;
        durationSec?: number | null;
        audioFormat?: string | null;
        sourceLabel?: string | null;
        artwork?: string | null;
        isPreview?: boolean;
        searchedSources?: string[];
      }>(res);
      const searchedSources = Array.isArray(data.searchedSources) ? data.searchedSources : [];
      if (!data.found) {
        return { binding: null, searchedSources };
      }

      const hasDirectStream =
        Boolean(data.streamUrl) &&
        !isPreviewStreamUrl(data.streamUrl) &&
        !isBrokenPlaceholderUrl(data.streamUrl);

      if (!hasDirectStream) {
        return { binding: null, searchedSources };
      }

      const isGaana =
        data.playbackType === 'gaana-hls' ||
        Boolean(data.isHls) ||
        Boolean(data.streamUrl?.startsWith('/api/tamil/gaana-hls'));
      const isJioSaavn = !isGaana && data.playbackType === 'jiosaavn-aac';
      const resolvedPlaybackType: 'gaana-hls' | 'jiosaavn-aac' | 'direct-audio' = isGaana
        ? 'gaana-hls'
        : isJioSaavn
          ? 'jiosaavn-aac'
          : 'direct-audio';

      const binding: SavedStreamBinding = {
        playbackType: resolvedPlaybackType,
        streamUrl: data.streamUrl!,
        isHls: isGaana,
        durationSec: typeof data.durationSec === 'number' ? data.durationSec : undefined,
        sourceLabel:
          data.sourceLabel ||
          (isGaana
            ? 'GaanaPy · Full Audio'
            : isJioSaavn
              ? 'JioSaavnPy · Full Audio'
              : 'Scraper Full Track'),
        bitrateLabel: data.audioFormat || (isGaana || isJioSaavn ? '320 kbps AAC' : 'MP3'),
        imageUrl: data.artwork || undefined,
        isPreview: false,
        title: song.title,
        artist: song.artist,
        savedAt: new Date().toISOString(),
      };

      const trackKey = buildClientTrackKey(song.title, song.artist);
      setResolvedAudioBindings((prev) => ({
        ...prev,
        [song.id]: binding,
        ...(trackKey ? { [trackKey]: binding } : {}),
      }));
      return { binding, searchedSources };
    } catch {
      return { binding: null, searchedSources: [] as string[] };
    }
  }, []);

  const prefetchedIdsRef = useRef<Set<string>>(new Set());

  const resolveBatchAudioForSongs = useCallback(
    async (
      songsToResolve: Song[],
      options: {
        forceRetry?: boolean;
        playlistId?: string;
        playlistName?: string;
        showToastOnComplete?: boolean;
      } = {}
    ) => {
      const pending = songsToResolve.filter((s) => {
        if (hasPlayableSource(s)) return false;
        if (!options.forceRetry && prefetchedIdsRef.current.has(s.id)) return false;
        return true;
      });
      if (pending.length === 0) {
        if (options.showToastOnComplete) {
          showToast(`All ${songsToResolve.length} songs in "${options.playlistName || 'playlist'}" are already playable!`);
        }
        return 0;
      }

      for (const s of pending) {
        prefetchedIdsRef.current.add(s.id);
      }

      if (options.playlistId) {
        setMakingPlayablePlaylistId(options.playlistId);
      }

      let totalResolvedNow = 0;
      let gaanaCount = 0;
      let jiosaavnCount = 0;
      try {
        for (let i = 0; i < pending.length; i += 15) {
          const chunk = pending.slice(i, i + 15);
          const res = await fetch('/api/tamil/playlists/resolve-all', {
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
          if (!res.ok) continue;
          const data = await readJsonSafe<{
            resolved?: Record<
              string,
              {
                found?: boolean;
                playbackType?: 'direct-audio' | 'gaana-hls' | 'jiosaavn-aac' | null;
                streamUrl?: string | null;
                isHls?: boolean;
                durationSec?: number | null;
                audioFormat?: string | null;
                sourceLabel?: string | null;
                artwork?: string | null;
              }
            >;
          }>(res);
          const resolvedMap = data.resolved ?? {};
          const songLookup = new Map(chunk.map((s) => [s.id, s]));
          const nextEntries: Record<string, SavedStreamBinding> = {};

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
              Boolean(r.streamUrl?.startsWith('/api/tamil/gaana-hls'));
            const isJioSaavn = !isGaana && r.playbackType === 'jiosaavn-aac';
            if (isGaana) gaanaCount += 1;
            if (isJioSaavn) jiosaavnCount += 1;
            totalResolvedNow += 1;

            const songMeta = songLookup.get(songId);
            const binding: SavedStreamBinding = {
              playbackType: isGaana ? 'gaana-hls' : isJioSaavn ? 'jiosaavn-aac' : 'direct-audio',
              streamUrl: r.streamUrl!,
              isHls: isGaana,
              durationSec: typeof r.durationSec === 'number' ? r.durationSec : undefined,
              sourceLabel:
                r.sourceLabel ||
                (isGaana
                  ? 'GaanaPy · Full Audio'
                  : isJioSaavn
                    ? 'JioSaavnPy · Full Audio'
                    : 'Scraper Full Track'),
              bitrateLabel: r.audioFormat || (isGaana || isJioSaavn ? '320 kbps AAC' : 'MP3'),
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

          if (Object.keys(nextEntries).length > 0) {
            setResolvedAudioBindings((prev) => ({ ...prev, ...nextEntries }));
          }
        }

        if (options.showToastOnComplete) {
          const breakdown = [
            jiosaavnCount > 0 ? `${jiosaavnCount} JioSaavnPy` : '',
            gaanaCount > 0 ? `${gaanaCount} GaanaPy` : '',
          ]
            .filter(Boolean)
            .join(', ');
          showToast(
            totalResolvedNow > 0
              ? `Ready! Resolved ${totalResolvedNow} tracks${breakdown ? ` (${breakdown})` : ''} in "${options.playlistName || 'playlist'}".`
              : `Finished checking "${options.playlistName || 'playlist'}".`
          );
        }
      } finally {
        if (options.playlistId) {
          setMakingPlayablePlaylistId((prev) => (prev === options.playlistId ? null : prev));
        }
      }
      return totalResolvedNow;
    },
    [showToast]
  );

  const handleMakePlaylistPlayable = useCallback(
    (playlist: Playlist) => {
      void resolveBatchAudioForSongs(playlist.songs, {
        forceRetry: true,
        playlistId: playlist.id,
        playlistName: playlist.name,
        showToastOnComplete: true,
      });
    },
    [resolveBatchAudioForSongs]
  );

  // Progressively resolve ALL songs in the opened playlist (or opening home mix) via GaanaPy + Official Audio
  useEffect(() => {
    if (activeView === 'playlist' && activePlaylist && activePlaylist.songs.length > 0) {
      const unresolved = activePlaylist.songs.filter(
        (s) => !hasPlayableSource(s) && !prefetchedIdsRef.current.has(s.id)
      );
      if (unresolved.length > 0) {
        void resolveBatchAudioForSongs(unresolved, {
          playlistId: activePlaylist.id,
          playlistName: activePlaylist.name,
        });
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
      if (!hasPlayableSource(resolvedNext)) {
        void fetchResolvedAudioForSong(resolvedNext);
      }
    },
    [resolveSingleSong, fetchResolvedAudioForSong]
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

      let lastSearchedSources: string[] = [];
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

          if (hasPlayableSource(candidate)) {
            setIsPlaying(true);
            prefetchNextTrack(candidate, effectiveQueue);
            return;
          }

          const { binding, searchedSources } = await fetchResolvedAudioForSong(candidate);
          if (playSeqRef.current !== seq) return;
          lastSearchedSources = searchedSources;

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
            showToast(`Playing "${enriched.title}" · ${binding.sourceLabel}`);
            prefetchNextTrack(enriched, effectiveQueue);
            return;
          }
        }

        const sourcesNote =
          lastSearchedSources.length > 0
            ? `Searched ${lastSearchedSources.join(', ')}.`
            : 'Try another track or attach a local MP3.';
        setAudioError(`Could not find a full song stream for "${activeCandidate.title}". ${sourcesNote}`);
        showToast(
          `Unavailable on JioSaavnPy & GaanaPy for "${activeCandidate.title}". Attach a local MP3 or pick another track.`
        );
      } finally {
        if (playSeqRef.current === seq) {
          setResolvingSongId(null);
        }
      }
    },
    [fetchResolvedAudioForSong, prefetchNextTrack, recordRecentSong, showToast]
  );

  const handleScrapeSongMultiSource = useCallback(
    (song: Song) => {
      void resolveAndPlaySong(song, resolvedQueue.length > 0 ? resolvedQueue : [song]);
    },
    [resolveAndPlaySong, resolvedQueue]
  );

  const handlePlaySong = useCallback(
    (song: Song, songQueue: Song[]) => {
      const resolved = resolveSingleSong(song) ?? song;
      const nextQueue = songQueue.length > 0 ? songQueue : [resolved];

      if (!hasPlayableSource(resolved)) {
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
    [resolvedCurrentSong, resolveSingleSong, resolveAndPlaySong, recordRecentSong, prefetchNextTrack]
  );

  const handlePlayPlaylist = useCallback(
    (playlist: Playlist, shuffle = false) => {
      if (playlist.songs.length === 0) return;

      if (
        !shuffle &&
        resolvedCurrentSong &&
        hasPlayableSource(resolvedCurrentSong) &&
        playlist.songs.some((s) => s.id === resolvedCurrentSong.id)
      ) {
        setIsPlaying((p) => !p);
        return;
      }

      const resolvedSongs = resolveSongsWithLocal(playlist.songs);
      const list = shuffle
        ? [...resolvedSongs].sort(() => Math.random() - 0.5)
        : resolvedSongs;
      const firstPlayable = list.find(hasPlayableSource);
      const firstTrack = firstPlayable ?? list[0];
      if (!firstTrack) return;
      setIsShuffle(shuffle);

      if (!hasPlayableSource(firstTrack)) {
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
      resolveSongsWithLocal,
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
        (s) => s.id !== resolvedCurrentSong.id && hasPlayableSource(s)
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
    if (!hasPlayableSource(nextSong)) {
      void resolveAndPlaySong(nextSong, resolvedQueue, { autoAdvanceOnMiss: true });
      return;
    }
    playSeqRef.current += 1;
    setResolvingSongId(null);
    setCurrentSong(nextSong);
    setIsPlaying(true);
    recordRecentSong(nextSong);
    prefetchNextTrack(nextSong, resolvedQueue);
  }, [resolvedQueue, resolvedCurrentSong, isShuffle, resolveAndPlaySong, recordRecentSong, prefetchNextTrack]);

  const handlePrev = useCallback(() => {
    if (resolvedQueue.length === 0 || !resolvedCurrentSong) return;
    const activePos = resolvedCurrentSong.streamUrl ? audioRef.current?.currentTime ?? 0 : 0;
    if (hasPlayableSource(resolvedCurrentSong) && activePos > 4) {
      if (resolvedCurrentSong.streamUrl && audioRef.current) {
        audioRef.current.currentTime = 0;
      }
      setCurrentTime(0);
      return;
    }
    const idx = resolvedQueue.findIndex((s) => s.id === resolvedCurrentSong.id);
    const prevIdx = idx > 0 ? idx - 1 : resolvedQueue.length - 1;
    const prevSong = resolvedQueue[prevIdx];
    if (!prevSong) return;
    if (!hasPlayableSource(prevSong)) {
      void resolveAndPlaySong(prevSong, resolvedQueue);
      return;
    }
    playSeqRef.current += 1;
    setResolvingSongId(null);
    setCurrentSong(prevSong);
    setIsPlaying(true);
    recordRecentSong(prevSong);
  }, [resolvedQueue, resolvedCurrentSong, resolveAndPlaySong, recordRecentSong]);

  const handleTogglePlayCurrent = useCallback(() => {
    if (!resolvedCurrentSong) return;
    if (!hasPlayableSource(resolvedCurrentSong)) {
      void resolveAndPlaySong(resolvedCurrentSong, resolvedQueue, { autoAdvanceOnMiss: true });
      return;
    }
    setIsPlaying((p) => !p);
  }, [resolvedCurrentSong, resolvedQueue, resolveAndPlaySong]);

  const handleAudioEnded = useCallback(() => {
    if (repeatMode === 'one') {
      if (resolvedCurrentSong?.streamUrl && audioRef.current) {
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
  }, [repeatMode, isShuffle, resolvedCurrentSong, resolvedQueue, handleNext]);

  const handleToggleLike = useCallback(
    (song: Song) => {
      setLikedSongs((prev) => {
        const exists = prev.some((s) => s.id === song.id);
        if (exists) {
          showToast(`Removed "${song.title}" from Liked Songs`);
          return prev.filter((s) => s.id !== song.id);
        }
        showToast(`Saved "${song.title}" to Liked Tamil Songs`);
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
        const res = await fetch(`/api/spotify/directory/${encodeURIComponent(item.id)}`);
        if (!res.ok) throw new Error('Unable to load Spotify Tamil playlist');
        const data = await readJsonSafe<{ playlist: Playlist }>(res);
        setDirectoryPlaylists((prev) => [data.playlist, ...prev.filter((p) => p.id !== data.playlist.id)]);
        pushNav({ view: 'playlist', playlistId: data.playlist.id });
        showToast(`Loaded "${data.playlist.name}" (${data.playlist.songs.length} Tamil tracks)`);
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

  const handleAddLocalFiles = (files: FileList, targetPlaylistId?: string, bindToSong?: Song | null) => {
    const addedSongs: Song[] = [];
    for (let i = 0; i < files.length; i += 1) {
      const file = files[i];
      if (!file) continue;
      const cleanTitle =
        file.name.replace(/\.[^/.]+$/, '').replace(/[_-]+/g, ' ').trim() || 'Local Audio Track';
      const objectUrl = URL.createObjectURL(file);
      const bitrateLabel = detectAudioQualityLabel(file.name, file.size);
      addedSongs.push({
        id: `local_${Date.now()}_${i}`,
        title: cleanTitle,
        artist: bindToSong && i === 0 ? bindToSong.artist : 'Local Device Audio',
        album: bindToSong && i === 0 ? bindToSong.album : 'Device Library',
        composer: bindToSong && i === 0 ? bindToSong.composer : 'Local Audio',
        year: String(new Date().getFullYear()),
        durationSec: bindToSong && i === 0 ? bindToSong.durationSec : 210,
        language: 'tamil',
        mood: 'melody',
        imageUrl: bindToSong && i === 0 ? bindToSong.imageUrl : '',
        streamUrl: objectUrl,
        sourceType: 'local-file',
        sourceLabel: 'Local Audio',
        bitrateLabel,
      });
    }

    if (addedSongs.length === 0) return;

    setLocalSongs((prev) => [...addedSongs, ...prev]);

    if (bindToSong && addedSongs[0]) {
      const firstAdded = addedSongs[0];
      setManualBindings((prev) => ({
        ...prev,
        [bindToSong.id]: {
          streamUrl: firstAdded.streamUrl,
          bitrateLabel: firstAdded.bitrateLabel ?? '320 kbps',
        },
      }));
      const boundSong: Song = {
        ...bindToSong,
        streamUrl: firstAdded.streamUrl,
        durationSec: firstAdded.durationSec > 35 ? firstAdded.durationSec : bindToSong.durationSec,
        sourceType: 'local-file',
        sourceLabel: 'Local Full Track',
        bitrateLabel: firstAdded.bitrateLabel,
        isPreview: false,
      };
      setCurrentSong(boundSong);
      setIsPlaying(true);
      recordRecentSong(boundSong);
      showToast(`Playing full track "${boundSong.title}" (${firstAdded.bitrateLabel ?? 'Local Audio'})`);
      return;
    }

    if (targetPlaylistId && allPlaylists.some((p) => p.id === targetPlaylistId)) {
      for (const s of addedSongs) {
        handleAddSongToPlaylist(targetPlaylistId, s);
      }
    }

    const first = addedSongs[0];
    setQueue((prev) => [...addedSongs, ...prev.filter((s) => !addedSongs.some((a) => a.id === s.id))]);
    setCurrentSong(first);
    setIsPlaying(true);
    recordRecentSong(first);
    showToast(
      `Loaded ${addedSongs.length} local ${addedSongs.length === 1 ? 'track' : 'tracks'} · Playing "${first.title}"`
    );
  };

  const handleRequestAttachLocalFile = useCallback((forSong?: Song) => {
    pendingAttachSongRef.current = forSong ?? null;
    quickFileInputRef.current?.click();
  }, []);

  const handleAddCustomMp3 = (input: CustomMp3Input) => {
    const safeUrl = sanitizeHttpUrl(input.mp3Url);
    if (!safeUrl) {
      showToast('Please enter a valid public http/https audio URL.');
      return;
    }

    const newSong: Song = {
      id: `custom_${Date.now()}`,
      title: input.title.trim(),
      artist: input.artist.trim(),
      album: input.album?.trim() || 'Custom Audio Library',
      composer: input.artist.trim(),
      year: String(new Date().getFullYear()),
      durationSec: 210,
      language: 'tamil',
      mood: 'melody',
      imageUrl: '',
      streamUrl: safeUrl,
      sourceType: 'custom-audio',
      sourceLabel: 'Custom Audio',
      bitrateLabel: 'Stream',
    };

    setLocalSongs((prev) => [newSong, ...prev]);
    const targetId = input.targetPlaylistId;
    if (targetId && allPlaylists.some((p) => p.id === targetId)) {
      handleAddSongToPlaylist(targetId, newSong);
    } else {
      handleCreateNewPlaylistWithSong(`${newSong.album}`, newSong);
    }
    setCurrentSong(newSong);
    setIsPlaying(true);
    recordRecentSong(newSong);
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
      const res = await fetch('/api/tamil/playlists/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: playlist.name,
          ...playlist.autoRule,
        }),
      });
      if (!res.ok) throw new Error('Refresh failed');
      const data = await readJsonSafe<{ playlist: Playlist }>(res);
      const updatedSongs = data.playlist.songs;
      setAutoPlaylists((prev) =>
        prev.map((p) => (p.id === playlist.id ? { ...p, songs: updatedSongs } : p))
      );
      setCustomPlaylists((prev) =>
        prev.map((p) => (p.id === playlist.id ? { ...p, songs: updatedSongs } : p))
      );
      showToast(`Regenerated "${playlist.name}" (${updatedSongs.length} Tamil tracks)`);
    } catch {
      showToast('Unable to refresh auto-playlist right now.');
    } finally {
      setRefreshingPlaylistId(null);
    }
  };

  const handleConfirmMatchToPlaylist = useCallback(
    (extracted: ExtractedMetadataRecord, candidate: SongMatchCandidate) => {
      const hasFailedVerification =
        Boolean(extracted.audioVerifyStatus) &&
        extracted.audioVerifyStatus !== 'verified' &&
        extracted.audioVerifyStatus !== 'unverified';
      const safeAudio = !hasFailedVerification ? sanitizeHttpUrl(extracted.audioUrl) : null;
      const enrichSong = (song: Song): Song => {
        if (song.id !== candidate.songId) return song;
        return {
          ...song,
          album: extracted.album || song.album,
          composer: extracted.musicDirector || song.composer,
          year: extracted.releaseYear ? String(extracted.releaseYear) : song.year,
          imageUrl: song.imageUrl || sanitizeHttpUrl(extracted.artwork) || '',
          streamUrl: song.streamUrl || safeAudio || '',
          sourceType:
            !song.streamUrl && safeAudio ? 'custom-audio' : song.sourceType,
          sourceLabel:
            !song.streamUrl && safeAudio
              ? extracted.audioVerified
                ? `${extracted.source} · Verified ${extracted.audioFormat || 'Audio'}`
                : extracted.audioFormat
                  ? `${extracted.source} (${extracted.audioFormat})`
                  : extracted.source
              : song.sourceLabel,
          bitrateLabel:
            !song.bitrateLabel && safeAudio
              ? [extracted.audioFormat || '', extracted.audioFileSizeLabel || '']
                  .filter(Boolean)
                  .join(' · ') || undefined
              : song.bitrateLabel,
          movie: extracted.movie || song.movie,
          lyricist: extracted.lyricist || song.lyricist,
          sourceReference: extracted.sourceReference || song.sourceReference,
        };
      };

      setCustomPlaylists((prev) =>
        prev.map((pl) =>
          pl.id === candidate.playlistId
            ? { ...pl, songs: pl.songs.map(enrichSong) }
            : pl
        )
      );
      setAutoPlaylists((prev) =>
        prev.map((pl) =>
          pl.id === candidate.playlistId
            ? { ...pl, songs: pl.songs.map(enrichSong) }
            : pl
        )
      );
      showToast(
        safeAudio
          ? `Confirmed verified audio & metadata link for "${candidate.songTitle}"`
          : `Confirmed metadata link for "${candidate.songTitle}" (unverified audio link skipped)`
      );
    },
    [showToast]
  );

  const handleAddExtractedToPlaylist = useCallback(
    (extracted: ExtractedMetadataRecord, playlistId: string) => {
      const hasFailedVerification =
        Boolean(extracted.audioVerifyStatus) &&
        extracted.audioVerifyStatus !== 'verified' &&
        extracted.audioVerifyStatus !== 'unverified';
      const safeAudio = !hasFailedVerification ? sanitizeHttpUrl(extracted.audioUrl) || '' : '';
      const newSong: Song = {
        id: `ext_${extracted.id}`,
        title: extracted.title,
        artist: extracted.artist || 'Tamil Artist',
        album: extracted.album || extracted.movie || extracted.source,
        composer: extracted.musicDirector || extracted.artist || 'Unknown',
        year: extracted.releaseYear ? String(extracted.releaseYear) : '',
        durationSec: 210,
        language: 'tamil',
        mood: classifyTamilMood({
          title: extracted.title,
          album: extracted.album ?? undefined,
          artist: extracted.artist ?? undefined,
          composer: extracted.musicDirector ?? undefined,
          year: extracted.releaseYear ? String(extracted.releaseYear) : undefined,
        }),
        imageUrl: sanitizeHttpUrl(extracted.artwork) || '',
        streamUrl: safeAudio,
        sourceType: safeAudio ? 'custom-audio' : 'spotify-catalog',
        sourceLabel:
          safeAudio && extracted.audioVerified
            ? `${extracted.source} · Verified ${extracted.audioFormat || 'Audio'}`
            : extracted.audioFormat
              ? `${extracted.source} (${extracted.audioFormat})`
              : extracted.source,
        bitrateLabel: safeAudio
          ? [extracted.audioFormat || '', extracted.audioFileSizeLabel || '']
              .filter(Boolean)
              .join(' · ') || undefined
          : undefined,
        movie: extracted.movie ?? undefined,
        lyricist: extracted.lyricist ?? undefined,
        sourceReference: extracted.sourceReference ?? undefined,
      };
      handleAddSongToPlaylist(playlistId, newSong);
    },
    [handleAddSongToPlaylist]
  );

  const handleSyncConnectorsToPlaylists = useCallback(
    async (targetPlaylistId?: string, silent = false) => {
      setSyncingConnectors(true);
      try {
        const compactPlaylists = allPlaylists.slice(0, 25).map((pl) => ({
          ...pl,
          songs: pl.songs.slice(0, 80).map((s) => ({ ...s, streamUrl: '' })),
        }));
        const res = await fetch('/api/tamil/playlists/sync-connectors', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            playlistId: targetPlaylistId,
            playlists: compactPlaylists,
            maxQueries: silent ? 10 : 40,
          }),
        });
        if (!res.ok) {
          throw new Error('Failed to run multi-source playlist scraper.');
        }
        const data = await readJsonSafe<{
          enabledCount: number;
          searchedQueriesCount?: number;
          totalSongsScanned?: number;
          foundLinksCount?: number;
          verifiedLinksCount?: number;
          rejectedLinksCount?: number;
          robotsBlockedCount?: number;
          loadedSongs: Song[];
          syncedPlaylists?: Playlist[];
          matchedUpdates: Array<{
            playlistId: string;
            songId: string;
            streamUrl: string;
            audioFormat: string | null;
            audioVerified?: boolean;
            audioFileSizeLabel?: string | null;
            sourceLabel: string;
            artwork: string | null;
            album: string | null;
            musicDirector: string | null;
            releaseYear: number | null;
            movie: string | null;
            lyricist: string | null;
            sourceReference: string | null;
          }>;
          connectorReports: Array<{
            id: string;
            name: string;
            ok: boolean;
            extractedCount: number;
            foundLinksCount?: number;
            verifiedLinksCount?: number;
            rejectedLinksCount?: number;
            robotsBlockedCount?: number;
            matchedCount: number;
            queriesRun?: number;
            error: string | null;
          }>;
        }>(res);

        if (data.enabledCount === 0) {
          if (!silent) {
            showToast('No active connector enabled in Scraper Studio.');
          }
          return;
        }

        if (data.matchedUpdates.length > 0) {
          const validUpdates = data.matchedUpdates.filter(
            (u) => !u.streamUrl || (!isPreviewStreamUrl(u.streamUrl) && u.audioVerified !== false)
          );
          const updateByKey = new Map(
            validUpdates.map((u) => [`${u.playlistId}::${u.songId}`, u])
          );
          const applyMatch = (pl: Playlist): Playlist => ({
            ...pl,
            songs: pl.songs.map((song) => {
              const u = updateByKey.get(`${pl.id}::${song.id}`);
              if (!u) return song;
              const nextStreamUrl = song.streamUrl || u.streamUrl;
              const addedStream = !song.streamUrl && Boolean(u.streamUrl);
              const nextBitrate =
                [u.audioFormat || '', u.audioFileSizeLabel || ''].filter(Boolean).join(' · ') ||
                undefined;
              return {
                ...song,
                album: u.album || song.album,
                composer: u.musicDirector || song.composer,
                year: u.releaseYear ? String(u.releaseYear) : song.year,
                imageUrl: preferTrackArtwork(song.imageUrl, u.artwork),
                streamUrl: nextStreamUrl,
                sourceType: addedStream ? 'custom-audio' : song.sourceType,
                sourceLabel: addedStream ? u.sourceLabel : song.sourceLabel,
                bitrateLabel: song.bitrateLabel || nextBitrate,
                isPreview: false,
                movie: u.movie || song.movie,
                lyricist: u.lyricist || song.lyricist,
                sourceReference: u.sourceReference || song.sourceReference,
              };
            }),
          });
          setAutoPlaylists((prev) => prev.map(applyMatch));
          setCustomPlaylists((prev) => prev.map(applyMatch));
          setDirectoryPlaylists((prev) => prev.map(applyMatch));
          setResolvedAudioBindings((prev) => {
            const next = { ...prev };
            for (const u of validUpdates) {
              if (!u.streamUrl) continue;
              next[u.songId] = {
                playbackType: 'direct-audio',
                streamUrl: u.streamUrl,
                sourceLabel: u.sourceLabel,
                bitrateLabel:
                  [u.audioFormat || 'MP3', u.audioFileSizeLabel || '']
                    .filter(Boolean)
                    .join(' · ') || 'MP3',
                imageUrl: u.artwork || undefined,
                isPreview: false,
              };
            }
            return next;
          });
        }

        const syncedConnectorPlaylists = Array.isArray(data.syncedPlaylists)
          ? data.syncedPlaylists
          : [];
        const syncedIds = new Set(syncedConnectorPlaylists.map((p) => p.id));

        if (syncedConnectorPlaylists.length > 0) {
          setCustomPlaylists((prev) => {
            const existingById = new Map(prev.map((p) => [p.id, p]));
            const updatedSynced = syncedConnectorPlaylists.map((incoming) => {
              const existing = existingById.get(incoming.id);
              const existingSongsById = new Map((existing?.songs ?? []).map((s) => [s.id, s]));
              const refreshedSongs = incoming.songs.map((song) => {
                const prevSong = existingSongsById.get(song.id);
                if (
                  prevSong?.streamUrl &&
                  !isPreviewStreamUrl(prevSong.streamUrl) &&
                  !song.streamUrl
                ) {
                  return {
                    ...song,
                    streamUrl: prevSong.streamUrl,
                    sourceType: prevSong.sourceType,
                    sourceLabel: prevSong.sourceLabel,
                    bitrateLabel: prevSong.bitrateLabel,
                    isPreview: false,
                  };
                }
                return song;
              });
              return {
                ...incoming,
                coverUrl: incoming.coverUrl || existing?.coverUrl,
                songs: refreshedSongs,
                createdAt: existing?.createdAt ?? incoming.createdAt,
              };
            });
            return [...updatedSynced, ...prev.filter((p) => !syncedIds.has(p.id))];
          });
        }

        if (data.loadedSongs.length > 0) {
          if (targetPlaylistId && !syncedIds.has(targetPlaylistId)) {
            const mergeIntoTarget = (pl: Playlist): Playlist => {
              if (pl.id !== targetPlaylistId) return pl;
              const existingKeys = new Set(
                pl.songs.map((s) => `${s.title.toLowerCase()}::${s.artist.toLowerCase()}`)
              );
              const additions = data.loadedSongs.filter(
                (s) => !existingKeys.has(`${s.title.toLowerCase()}::${s.artist.toLowerCase()}`)
              );
              return additions.length > 0 ? { ...pl, songs: [...pl.songs, ...additions] } : pl;
            };
            setCustomPlaylists((prev) => prev.map(mergeIntoTarget));
            setAutoPlaylists((prev) => prev.map(mergeIntoTarget));
          } else if (!targetPlaylistId && syncedConnectorPlaylists.length === 0) {
            const connectorPlaylistId = 'connector-loaded-songs';
            setCustomPlaylists((prev) => {
              const existing = prev.find((p) => p.id === connectorPlaylistId);
              const mergedSongs = existing
                ? [
                    ...data.loadedSongs,
                    ...existing.songs.filter(
                      (s) =>
                        !data.loadedSongs.some(
                          (n) =>
                            n.id === s.id ||
                            (n.streamUrl && n.streamUrl === s.streamUrl)
                        )
                    ),
                  ].slice(0, 120)
                : data.loadedSongs;
              const updatedPl: Playlist = {
                id: connectorPlaylistId,
                name: 'Multi-Source Scraped Songs',
                description: 'Full Tamil tracks discovered across all enabled Scraper Studio sources.',
                accentColor: '#1DB954',
                isAuto: false,
                coverUrl: mergedSongs.find((s) => s.imageUrl)?.imageUrl,
                songs: mergedSongs,
                createdAt: existing?.createdAt ?? new Date().toISOString(),
              };
              return [updatedPl, ...prev.filter((p) => p.id !== connectorPlaylistId)];
            });
            if (!silent) {
              pushNav({ view: 'playlist', playlistId: connectorPlaylistId });
            }
          } else if (!targetPlaylistId && !silent && syncedConnectorPlaylists[0]) {
            pushNav({ view: 'playlist', playlistId: syncedConnectorPlaylists[0].id });
          }
        }

        if (!silent) {
          const failed = data.connectorReports.filter((r) => !r.ok && r.error);
          const searchedQueries = data.searchedQueriesCount ?? 0;
          const foundLinks = data.foundLinksCount ?? 0;
          const verifiedLinks = data.verifiedLinksCount ?? 0;
          const robotsBlocked = data.robotsBlockedCount ?? 0;
          const verifySummary =
            foundLinks > 0
              ? `Found ${foundLinks} link(s), verified ${verifiedLinks} playable${
                  robotsBlocked > 0 ? ` (${robotsBlocked} blocked by robots.txt)` : ''
                }`
              : '0 direct download links found (metadata synced)';

          if (syncedConnectorPlaylists.length > 0) {
            const primary = syncedConnectorPlaylists[0]!;
            showToast(
              `${verifySummary} · Synced "${primary.name}" (${primary.songs.length} tracks) & ${data.matchedUpdates.length} playlist matches.`
            );
          } else if (data.loadedSongs.length > 0 || data.matchedUpdates.length > 0) {
            showToast(
              `${verifySummary} · Synced ${data.loadedSongs.length} songs & ${data.matchedUpdates.length} playlist matches.`
            );
          } else if (failed.length > 0) {
            showToast(`${failed[0]!.name}: ${failed[0]!.error}`);
          } else {
            showToast(
              `Searched ${searchedQueries} playlist songs across ${data.enabledCount} source(s) — ${verifySummary}.`
            );
          }
        }
        if (!silent && targetPlaylistId) {
          const targetPl = allPlaylists.find((p) => p.id === targetPlaylistId);
          if (targetPl) {
            await resolveBatchAudioForSongs(targetPl.songs, {
              forceRetry: true,
              playlistId: targetPl.id,
              playlistName: targetPl.name,
              showToastOnComplete: true,
            });
          }
        }
      } catch (err) {
        if (!silent) {
          showToast(err instanceof Error ? err.message : 'Unable to run multi-source scraper.');
        }
      } finally {
        setSyncingConnectors(false);
      }
    },
    [allPlaylists, pushNav, resolveBatchAudioForSongs, showToast]
  );

  useEffect(() => {
    if (autoLoading || autoPlaylists.length === 0 || didAutoSyncConnectorsRef.current) return;
    didAutoSyncConnectorsRef.current = true;
    void handleSyncConnectorsToPlaylists(undefined, true);
  }, [autoLoading, autoPlaylists.length, handleSyncConnectorsToPlaylists]);

  const mobileTabs: Array<{ id: ActiveView; label: string; icon: typeof Home }> = [
    { id: 'home', label: 'Home', icon: Home },
    { id: 'search', label: 'Search', icon: Search },
    { id: 'spotify', label: 'Spotify', icon: ListMusic },
    { id: 'library', label: 'Library', icon: Library },
    { id: 'local', label: 'Local', icon: HardDrive },
  ];

  const isMobileSubView =
    activeView === 'playlist' ||
    activeView === 'artist' ||
    activeView === 'liked' ||
    activeView === 'player' ||
    activeView === 'scrapers';

  const mobileHeaderTitle =
    activeView === 'playlist'
      ? activePlaylist?.name || 'Playlist'
      : activeView === 'artist'
      ? resolvedArtistProfile?.name || 'Artist'
      : activeView === 'liked'
      ? 'Liked Songs'
      : activeView === 'player'
      ? 'Now Playing'
      : activeView === 'scrapers'
      ? 'Scraper Studio'
      : activeView === 'search'
      ? 'Search'
      : activeView === 'spotify'
      ? 'Spotify Tamil'
      : activeView === 'library'
      ? 'Your Library'
      : activeView === 'local'
      ? 'Local 320 kbps'
      : 'IsaiStream';

  return (
    <div className="h-[100dvh] w-screen overflow-hidden flex flex-col bg-black text-white">
      {/* Global Hidden Audio File Picker for One-Tap Local 320kbps Matching */}
      <input
        ref={quickFileInputRef}
        type="file"
        accept="audio/*,.mp3,.m4a,.wav,.flac,.ogg,.aac"
        multiple
        className="hidden"
        onChange={(e) => {
          const files = e.target.files;
          const targetSong = pendingAttachSongRef.current;
          pendingAttachSongRef.current = null;
          if (files && files.length > 0) {
            handleAddLocalFiles(files, undefined, targetSong);
          }
          e.target.value = '';
        }}
      />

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
          if (hlsRef.current) return;
          if (resolvedCurrentSong && resolvedCurrentSong.streamUrl) {
            setAudioError('Direct stream failed. Refreshing JioSaavnPy & GaanaPy full track...');
            void fetchResolvedAudioForSong(resolvedCurrentSong, true).then(({ binding }) => {
              if (!binding) {
                setAudioError('Playback failed. Please attach a local MP3 or try another track.');
                return;
              }
              if (
                binding.streamUrl &&
                binding.streamUrl !== resolvedCurrentSong.streamUrl
              ) {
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
                showToast(`Recovered full track from ${binding.sourceLabel}`);
              } else {
                setAudioError('Playback failed. Please attach a local MP3 or try another track.');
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
          mobileOpen={mobileMenuOpen}
          onCloseMobile={() => setMobileMenuOpen(false)}
          onNavigate={handleNavigate}
          onOpenAutoBuilder={() => setAutoBuilderOpen(true)}
          onOpenAddMp3={() => setAddMp3Open(true)}
        />

        {/* Main Content Viewport */}
        <div className="flex-1 min-w-0 flex flex-col bg-[#121212] lg:rounded-lg overflow-hidden">
          {/* Android / Mobile Native App Top Bar (Clean, Organized, Zero Clutter) */}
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
                  className="w-9 h-9 rounded-full bg-[#1DB954] text-black flex items-center justify-center shrink-0 shadow"
                >
                  <Disc3 className="w-5 h-5" />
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
                      className={`min-h-[34px] px-2.5 py-1 rounded-full text-[11px] font-semibold transition-colors whitespace-nowrap shrink-0 ${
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
                  className="w-9 h-9 rounded-full bg-[#1DB954] text-black flex items-center justify-center shrink-0 shadow"
                >
                  <Disc3 className="w-5 h-5" />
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
              {/* Back & Forward History Controls */}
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

              {/* Home Button */}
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

              {/* Spotify Pill Search Bar */}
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

            {/* Right Quick Controls */}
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

          {/* Scrollable Main Content */}
          <main ref={mainScrollRef} className="flex-1 overflow-y-auto px-4 sm:px-6 pt-4 sm:pt-6">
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
                localSongsCount={localSongs.length}
                loading={autoLoading}
                currentSongId={resolvedCurrentSong?.id}
                isPlaying={isPlaying}
                likedSongIds={likedSongIds}
                onOpenPlaylist={(id) => handleNavigate('playlist', id)}
                onPlayPlaylist={(pl) => handlePlayPlaylist(pl, false)}
                onOpenDirectoryPlaylist={handleOpenDirectoryPlaylist}
                onOpenSpotifyView={() => handleNavigate('spotify')}
                onOpenLocalView={() => handleNavigate('local')}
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
                currentTime={currentTime}
                duration={duration}
                volume={volume}
                muted={muted}
                audioError={audioError}
                queue={resolvedQueue}
                recentlyPlayed={resolvedRecentlyPlayed}
                likedSongIds={likedSongIds}
                onTogglePlay={handleTogglePlayCurrent}
                onNext={handleNext}
                onPrev={handlePrev}
                onToggleShuffle={() => setIsShuffle((s) => !s)}
                onCycleRepeat={handleCycleRepeat}
                onToggleLike={handleToggleLike}
                onSeek={handleSeek}
                onChangeVolume={handleChangeVolume}
                onToggleMute={handleToggleMute}
                onRequestAddToPlaylist={(s) => setSongToAdd(s)}
                onSelectArtist={handleSelectArtist}
                onPlaySong={handlePlaySong}
                onOpenFullScreen={() => setFullScreenOpen(true)}
                onBrowseHome={() => handleNavigate('home')}
                onAttachLocalFile={handleRequestAttachLocalFile}
                onScrapeSong={handleScrapeSongMultiSource}
                onOpenScraperStudio={() => handleNavigate('scrapers')}
              />
            ) : null}

            {activeView === 'library' ? (
              <LibraryView
                autoPlaylists={resolvedAutoPlaylists}
                customPlaylists={resolvedCustomPlaylists}
                likedSongs={resolvedLikedSongs}
                recentlyPlayed={resolvedRecentlyPlayed}
                savedLinksCount={
                  Object.keys(resolvedAudioBindings).filter((k) => k.includes('::')).length
                }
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
                onExportAndroidSync={async () => {
                  try {
                    const res = await fetch('/api/tamil/saved-tracks');
                    const serverData = res.ok
                      ? await readJsonSafe<{
                          tracks?: SavedStreamBinding[];
                          playlists?: Playlist[];
                        }>(res)
                      : {};
                    const tracksMap = new Map<string, SavedStreamBinding>();
                    for (const t of serverData.tracks ?? []) {
                      const tk = buildClientTrackKey(t.title, t.artist);
                      if (tk) tracksMap.set(tk, t);
                    }
                    for (const val of Object.values(resolvedAudioBindings)) {
                      if (!val?.title || !val.streamUrl) continue;
                      const tk = buildClientTrackKey(val.title, val.artist);
                      if (tk && !tracksMap.has(tk)) tracksMap.set(tk, val);
                    }
                    const payload = {
                      version: 1,
                      exportedAt: new Date().toISOString(),
                      tracks: Array.from(tracksMap.values()),
                      customPlaylists: resolvedCustomPlaylists,
                      likedSongs: resolvedLikedSongs,
                    };
                    const blob = new Blob([JSON.stringify(payload, null, 2)], {
                      type: 'application/json;charset=utf-8',
                    });
                    const url = URL.createObjectURL(blob);
                    const a = document.createElement('a');
                    a.href = url;
                    a.download = 'isaistream-android-sync.json';
                    document.body.appendChild(a);
                    a.click();
                    a.remove();
                    URL.revokeObjectURL(url);
                    showToast(
                      `Exported ${payload.tracks.length} saved song links & playlists for Android/backup`
                    );
                  } catch {
                    showToast('Failed to export sync JSON.');
                  }
                }}
                onImportAndroidSync={async (file) => {
                  try {
                    const raw = await file.text();
                    const parsed = JSON.parse(raw) as {
                      tracks?: Array<SavedStreamBinding & { audioFormat?: string; artwork?: string }>;
                      customPlaylists?: Playlist[];
                      likedSongs?: Song[];
                    };
                    const incomingTracks = Array.isArray(parsed.tracks) ? parsed.tracks : [];
                    let importedCount = 0;
                    if (incomingTracks.length > 0) {
                      const syncRes = await fetch('/api/tamil/saved-tracks/import', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ tracks: incomingTracks }),
                      });
                      if (syncRes.ok) {
                        const out = await readJsonSafe<{ imported?: number }>(syncRes);
                        importedCount = out.imported ?? incomingTracks.length;
                      }
                      setResolvedAudioBindings((prev) => {
                        const next = { ...prev };
                        for (const t of incomingTracks) {
                          if (!t?.title || !t?.streamUrl || isPreviewStreamUrl(t.streamUrl)) continue;
                          const tk = buildClientTrackKey(t.title, t.artist);
                          if (!tk) continue;
                          next[tk] = {
                            playbackType: t.playbackType || 'jiosaavn-aac',
                            streamUrl: t.streamUrl,
                            isHls: Boolean(t.isHls) || t.playbackType === 'gaana-hls',
                            durationSec: t.durationSec,
                            sourceLabel: t.sourceLabel || 'Saved Link · Full Audio',
                            bitrateLabel: t.bitrateLabel || t.audioFormat || '320 kbps AAC',
                            imageUrl: t.imageUrl || t.artwork,
                            isPreview: false,
                            title: t.title,
                            artist: t.artist,
                            savedAt: t.savedAt || new Date().toISOString(),
                          };
                        }
                        return next;
                      });
                    }
                    if (Array.isArray(parsed.customPlaylists) && parsed.customPlaylists.length > 0) {
                      setCustomPlaylists((prev) => {
                        const existingIds = new Set(prev.map((p) => p.id));
                        const additions = parsed.customPlaylists!.filter((p) => !existingIds.has(p.id));
                        return [...additions, ...prev];
                      });
                    }
                    if (Array.isArray(parsed.likedSongs) && parsed.likedSongs.length > 0) {
                      setLikedSongs((prev) => {
                        const existingIds = new Set(prev.map((s) => s.id));
                        const additions = parsed.likedSongs!.filter((s) => !existingIds.has(s.id));
                        return [...additions, ...prev];
                      });
                    }
                    showToast(`Synced ${importedCount} saved song links from JSON backup`);
                  } catch {
                    showToast('Invalid sync JSON file.');
                  }
                }}
              />
            ) : null}

            {activeView === 'artist' ? (
              <ArtistView
                profile={resolvedArtistProfile}
                loading={artistLoading}
                currentSongId={resolvedCurrentSong?.id}
                isPlaying={isPlaying}
                likedSongIds={likedSongIds}
                onPlaySong={handlePlaySong}
                onPlayPlaylist={handlePlayPlaylist}
                onToggleLike={handleToggleLike}
                onRequestAddToPlaylist={(s) => setSongToAdd(s)}
                onSaveArtistPlaylist={handleCreatePlaylistFromResults}
                onSearchAlbum={handleSearch}
              />
            ) : null}

            {activeView === 'local' ? (
              <LocalAudioView
                playlists={allPlaylists}
                localSongs={localSongs}
                matchedCatalogCount={matchedCatalogCount}
                currentSongId={resolvedCurrentSong?.id}
                isPlaying={isPlaying}
                likedSongIds={likedSongIds}
                onPlaySong={handlePlaySong}
                onToggleLike={handleToggleLike}
                onRequestAddToPlaylist={(s) => setSongToAdd(s)}
                onAddLocalFiles={(files, targetId) => handleAddLocalFiles(files, targetId)}
                onAddCustomMp3={handleAddCustomMp3}
              />
            ) : null}

            {activeView === 'scrapers' ? (
              <ScraperDashboardView
                playlists={allPlaylists}
                onConfirmMatchToPlaylist={handleConfirmMatchToPlaylist}
                onAddExtractedToPlaylist={handleAddExtractedToPlaylist}
                onSyncConnectors={() => void handleSyncConnectorsToPlaylists(undefined, false)}
                syncingConnectors={syncingConnectors}
              />
            ) : null}

            {activeView === 'playlist' && activePlaylist ? (
              <PlaylistDetailView
                playlist={activePlaylist}
                isCustom={isCustomActivePlaylist}
                currentSongId={resolvedCurrentSong?.id}
                isPlaying={isPlaying}
                likedSongIds={likedSongIds}
                onPlayPlaylist={handlePlayPlaylist}
                onPlaySong={handlePlaySong}
                onToggleLike={handleToggleLike}
                onRequestAddToPlaylist={(s) => setSongToAdd(s)}
                onAttachLocalFile={handleRequestAttachLocalFile}
                onSelectArtist={handleSelectArtist}
                onDeletePlaylist={handleDeletePlaylist}
                onRefreshPlaylist={handleRefreshSinglePlaylist}
                onSyncConnector={(plId) => void handleSyncConnectorsToPlaylists(plId, false)}
                onMakeAllPlayable={handleMakePlaylistPlayable}
                refreshing={refreshingPlaylistId === activePlaylist.id}
                syncingConnector={syncingConnectors}
                makingPlayable={makingPlayablePlaylistId === activePlaylist.id}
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
          queue={resolvedQueue}
          recentlyPlayed={resolvedRecentlyPlayed}
          likedSongIds={likedSongIds}
          onClose={() => setRightPanelOpen(false)}
          onPlaySong={handlePlaySong}
          onToggleLike={handleToggleLike}
          onSelectArtist={handleSelectArtist}
          onAttachLocalFile={handleRequestAttachLocalFile}
          onScrapeSong={handleScrapeSongMultiSource}
          onOpenScraperStudio={() => handleNavigate('scrapers')}
        />
      </div>

      {/* Persistent Bottom Player (Floating Android Mini-Player + Desktop 3-Zone Bar) */}
      <PlayerBar
        currentSong={resolvedCurrentSong}
        isPlaying={isPlaying}
        isResolving={Boolean(resolvedCurrentSong && resolvingSongId === resolvedCurrentSong.id)}
        isShuffle={isShuffle}
        repeatMode={repeatMode}
        isLiked={resolvedCurrentSong ? likedSongIds.has(resolvedCurrentSong.id) : false}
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
        onSeek={handleSeek}
        onChangeVolume={handleChangeVolume}
        onToggleMute={handleToggleMute}
        onToggleRightPanel={() => setRightPanelOpen((o) => !o)}
        onOpenFullScreen={() => setFullScreenOpen(true)}
        onOpenPlayerPage={() => handleNavigate('player')}
        onSelectArtist={handleSelectArtist}
        onAttachLocalFile={handleRequestAttachLocalFile}
        onScrapeSong={handleScrapeSongMultiSource}
      />

      {/* Spotify Android 5-Tab Bottom Navigation Bar */}
      <nav
        aria-label="Mobile navigation"
        className="lg:hidden h-[56px] pb-safe shrink-0 bg-black/95 border-t border-white/[0.08] grid grid-cols-5 items-center px-1 z-30"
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
              <span className={`text-[10px] leading-none ${isActive ? 'font-bold text-white' : 'font-medium'}`}>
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
        currentTime={currentTime}
        duration={duration}
        volume={volume}
        muted={muted}
        onClose={() => setFullScreenOpen(false)}
        onTogglePlay={handleTogglePlayCurrent}
        onNext={handleNext}
        onPrev={handlePrev}
        onToggleShuffle={() => setIsShuffle((s) => !s)}
        onCycleRepeat={handleCycleRepeat}
        onToggleLike={handleToggleLike}
        onSeek={handleSeek}
        onChangeVolume={handleChangeVolume}
        onToggleMute={handleToggleMute}
        onSelectArtist={handleSelectArtist}
        onAttachLocalFile={handleRequestAttachLocalFile}
        onScrapeSong={handleScrapeSongMultiSource}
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

      <AddMp3Modal
        open={addMp3Open}
        playlists={allPlaylists}
        onClose={() => setAddMp3Open(false)}
        onAdd={handleAddCustomMp3}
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
