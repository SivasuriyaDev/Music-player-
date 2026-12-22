import {
  ArrowDownCircle,
  ChevronRight,
  Disc3,
  ExternalLink,
  ListMusic,
  Loader2,
  Pause,
  Play,
  Radio,
  RefreshCw,
  Sparkles,
} from 'lucide-react';
import { memo, useState } from 'react';
import type {
  DailyEngineSyncStatus,
  PlayingPlaylistContext,
  Playlist,
  Song,
  SpotifyDirectoryItem,
} from '../types/music';
import { formatOfflineBytes } from '../utils/offlineStore';
import { usePlaybackClock } from '../utils/playbackClock';
import { formatDuration, sanitizeHttpUrl } from '../utils/tamilPlaylistEngine';
import { CoverArt } from './CoverArt';
import { TrackTable } from './TrackTable';
import tamilTrendingHero from '../assets/images/tamil_trending_hero_1797350806867.jpg';

export type HomeTab = 'all' | 'playlists' | 'composers' | 'moods';

interface HomeViewProps {
  activeTab?: HomeTab;
  onChangeTab?: (tab: HomeTab) => void;
  autoPlaylists: Playlist[];
  customPlaylists: Playlist[];
  spotifyDirectory: SpotifyDirectoryItem[];
  loadingDirectoryId: string | null;
  featuredSongs: Song[];
  recentlyPlayed: Song[];
  resumeSong?: Song | null;
  isResolvingCurrentSong?: boolean;
  playingPlaylist?: PlayingPlaylistContext | null;
  downloadedTracksCount: number;
  downloadedBytes: number;
  downloadedPlaylistIds: Set<string>;
  isSongDownloaded: (song: Song) => boolean;
  downloadingSongIds: Set<string>;
  loading: boolean;
  currentSongId?: string | null;
  isPlaying: boolean;
  likedSongIds: Set<string>;
  onOpenPlaylist: (playlistId: string) => void;
  onPlayPlaylist: (playlist: Playlist) => void;
  onOpenDirectoryPlaylist: (item: SpotifyDirectoryItem) => void;
  onOpenSpotifyView: () => void;
  onOpenDownloads: () => void;
  onTogglePlayCurrent?: () => void;
  onOpenPlayer?: () => void;
  onOpenPlayingPlaylist?: () => void;
  onDownloadSong: (song: Song) => void;
  onDeleteOfflineSong: (song: Song) => void;
  onSelectArtist: (artistName: string) => void;
  onPlaySong: (song: Song, queue: Song[]) => void;
  onToggleLike: (song: Song) => void;
  onRequestAddToPlaylist: (song: Song) => void;
  onOpenAutoBuilder: () => void;
  onRefreshAutoPlaylists: () => void;
  newSongsPlaylist?: Playlist | null;
  dailyMixes?: Playlist[];
  updatedSpotifyPlaylists?: Playlist[];
  dailyEngineStatus?: DailyEngineSyncStatus | null;
  syncingDailyEngine?: boolean;
  onSyncDailyEngine?: () => void;
}

const MUSIC_DIRECTORS = [
  { name: 'Anirudh Ravichander', role: 'Mass & Chartbusters', gradient: 'from-emerald-500/80 to-zinc-900' },
  { name: 'A.R. Rahman', role: 'Mozart of Madras', gradient: 'from-sky-500/80 to-zinc-900' },
  { name: 'Yuvan Shankar Raja', role: 'U1 Melodies', gradient: 'from-amber-500/80 to-zinc-900' },
  { name: 'Harris Jayaraj', role: 'Breezy Acoustics', gradient: 'from-teal-500/80 to-zinc-900' },
  { name: 'Ilaiyaraaja', role: 'Isaignani Classics', gradient: 'from-rose-500/80 to-zinc-900' },
  { name: 'G.V. Prakash Kumar', role: 'Melody & Folk', gradient: 'from-indigo-500/80 to-zinc-900' },
  { name: 'Santhosh Narayanan', role: 'Indie & Kollywood', gradient: 'from-orange-500/80 to-zinc-900' },
];

const HomeResumeCard = memo(function HomeResumeCard({
  resumeSong,
  isPlaying,
  isResolvingCurrentSong = false,
  playingPlaylist = null,
  onOpenPlayer,
  onOpenPlayingPlaylist,
  onTogglePlayCurrent,
}: {
  resumeSong: Song;
  isPlaying: boolean;
  isResolvingCurrentSong?: boolean;
  playingPlaylist?: PlayingPlaylistContext | null;
  onOpenPlayer?: () => void;
  onOpenPlayingPlaylist?: () => void;
  onTogglePlayCurrent?: () => void;
}) {
  const { currentTime: resumeTime, duration: resumeDuration } = usePlaybackClock();
  const effectiveResumeDuration =
    resumeDuration > 0 ? resumeDuration : resumeSong.durationSec || 0;
  const resumeProgressPct =
    effectiveResumeDuration > 0
      ? Math.min(100, (resumeTime / effectiveResumeDuration) * 100)
      : 0;

  return (
    <section
      aria-labelledby="home-now-playing-heading"
      className="rounded-2xl bg-gradient-to-r from-[#1DB954]/15 via-[#1c1c20] to-[#18181b] border border-white/10 p-3 sm:p-4 shadow-lg"
    >
      <div className="flex items-center justify-between gap-2 mb-2">
        <div className="flex items-center gap-2 min-w-0">
          <span
            className={`w-2 h-2 rounded-full shrink-0 ${
              isPlaying ? 'bg-[#1DB954] animate-pulse' : 'bg-emerald-400'
            }`}
            aria-hidden="true"
          />
          <h2
            id="home-now-playing-heading"
            className="text-xs font-bold uppercase tracking-wider text-[#1DB954] truncate"
          >
            {isPlaying ? 'Now Playing' : resumeTime > 0 ? 'Now Playing · Resume' : 'Now Playing'}
          </h2>
        </div>

        {playingPlaylist && onOpenPlayingPlaylist ? (
          <button
            type="button"
            onClick={onOpenPlayingPlaylist}
            className="inline-flex items-center gap-1 max-w-[180px] sm:max-w-[240px] px-2.5 py-0.5 rounded-full bg-white/[0.08] hover:bg-white/[0.15] text-[11px] font-semibold text-zinc-200 transition-colors shrink-0"
          >
            <ListMusic className="w-3 h-3 text-[#1DB954] shrink-0" />
            <span className="truncate">{playingPlaylist.name}</span>
            <ChevronRight className="w-3 h-3 text-zinc-400 shrink-0" />
          </button>
        ) : null}
      </div>

      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={onOpenPlayer}
          aria-label={`Open Now Playing for ${resumeSong.title}`}
          className="flex items-center gap-3 min-w-0 flex-1 text-left group"
        >
          <CoverArt
            src={resumeSong.imageUrl}
            alt={resumeSong.title}
            className="w-12 h-12 sm:w-14 sm:h-14 rounded-xl shrink-0 shadow-md group-hover:scale-[1.02] transition-transform"
          />
          <div className="min-w-0 flex-1">
            <p className="font-display text-sm sm:text-base font-bold text-white truncate group-hover:underline">
              {resumeSong.title}
            </p>
            <p className="text-xs text-zinc-300 truncate mt-0.5">{resumeSong.artist}</p>
            <p className="font-mono-tabular text-[11px] text-zinc-400 mt-0.5">
              {formatDuration(resumeTime)} / {formatDuration(effectiveResumeDuration)}
            </p>
          </div>
        </button>

        <div className="flex items-center gap-2 shrink-0">
          {onTogglePlayCurrent ? (
            <button
              type="button"
              onClick={onTogglePlayCurrent}
              aria-label={
                isResolvingCurrentSong
                  ? 'Loading song'
                  : isPlaying
                    ? `Pause ${resumeSong.title}`
                    : resumeTime > 0
                      ? `Resume ${resumeSong.title} from ${formatDuration(resumeTime)}`
                      : `Play ${resumeSong.title}`
              }
              className="min-h-[38px] px-3.5 rounded-full bg-[#1DB954] hover:bg-[#1ED760] active:scale-95 text-black text-xs font-bold inline-flex items-center gap-1.5 shadow-lg transition-transform"
            >
              {isResolvingCurrentSong ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : isPlaying ? (
                <>
                  <Pause className="w-3.5 h-3.5 fill-current" />
                  <span>Pause</span>
                </>
              ) : (
                <>
                  <Play className="w-3.5 h-3.5 fill-current ml-0.5" />
                  <span>{resumeTime > 0 ? 'Resume' : 'Play'}</span>
                </>
              )}
            </button>
          ) : null}

          <button
            type="button"
            onClick={onOpenPlayer}
            aria-label="Open Now Playing screen"
            className="hidden sm:inline-flex items-center gap-1 px-3 py-2 rounded-full bg-white/[0.08] hover:bg-white/[0.15] text-xs font-semibold text-zinc-200 transition-colors"
          >
            <span>Player</span>
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      <div aria-hidden="true" className="mt-2.5 h-1 rounded-full bg-white/15 overflow-hidden">
        <div
          className="h-full bg-[#1DB954] rounded-full transition-[width] duration-200"
          style={{ width: `${resumeProgressPct}%` }}
        />
      </div>
    </section>
  );
});

export const HomeView = memo(function HomeView({
  activeTab,
  onChangeTab,
  autoPlaylists,
  customPlaylists,
  spotifyDirectory,
  loadingDirectoryId,
  featuredSongs,
  recentlyPlayed,
  resumeSong = null,
  isResolvingCurrentSong = false,
  playingPlaylist = null,
  downloadedTracksCount,
  downloadedBytes,
  downloadedPlaylistIds,
  isSongDownloaded,
  downloadingSongIds,
  loading,
  currentSongId,
  isPlaying,
  likedSongIds,
  onOpenPlaylist,
  onPlayPlaylist,
  onOpenDirectoryPlaylist,
  onOpenSpotifyView,
  onOpenDownloads,
  onTogglePlayCurrent,
  onOpenPlayer,
  onOpenPlayingPlaylist,
  onDownloadSong,
  onDeleteOfflineSong,
  onSelectArtist,
  onPlaySong,
  onToggleLike,
  onRequestAddToPlaylist,
  onOpenAutoBuilder,
  onRefreshAutoPlaylists,
  newSongsPlaylist = null,
  dailyMixes = [],
  updatedSpotifyPlaylists = [],
  dailyEngineStatus = null,
  syncingDailyEngine = false,
  onSyncDailyEngine,
}: HomeViewProps) {
  const [internalTab, setInternalTab] = useState<HomeTab>('all');
  const [visitedSourcesOpen, setVisitedSourcesOpen] = useState(false);
  const homeTab = activeTab ?? internalTab;
  const setHomeTab = onChangeTab ?? setInternalTab;

  const allPlaylists = [...customPlaylists, ...autoPlaylists];
  const heroPlaylist = newSongsPlaylist || autoPlaylists[0];
  const dailyShowcasePlaylists = [
    ...(newSongsPlaylist ? [newSongsPlaylist] : []),
    ...dailyMixes,
  ];
  const classicAutoPlaylists = autoPlaylists.filter((pl) => !pl.isDailyMix);

  const showPlaylists = homeTab === 'all' || homeTab === 'playlists';
  const showComposers = homeTab === 'all' || homeTab === 'composers';
  const showMoods = homeTab === 'all' || homeTab === 'moods';

  return (
    <div className="space-y-5 sm:space-y-8 pb-6 sm:pb-10">
      {/* Desktop Home Category Filter Tabs */}
      <div
        className="hidden lg:flex flex-wrap items-center gap-2"
        role="tablist"
        aria-label="Home feed filter"
      >
        {(
          [
            { id: 'all', label: 'All' },
            { id: 'playlists', label: 'Playlists' },
            { id: 'composers', label: 'Composers' },
            { id: 'moods', label: 'Moods & Tracks' },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={homeTab === tab.id}
            onClick={() => setHomeTab(tab.id)}
            className={`px-3.5 py-1.5 rounded-full text-xs font-semibold transition-colors whitespace-nowrap ${
              homeTab === tab.id
                ? 'bg-white text-black'
                : 'bg-[#242424] text-zinc-200 hover:bg-[#2e2e2e]'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Desktop / Tablet Editorial Hero Spotlight */}
      {homeTab === 'all' ? (
        <section className="hidden sm:flex relative rounded-2xl overflow-hidden border border-white/10 bg-zinc-900 min-h-[250px] flex-col justify-end">
          <img
            src={tamilTrendingHero}
            alt="Tamil music studio mixing console"
            referrerPolicy="no-referrer"
            className="absolute inset-0 w-full h-full object-cover"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-[#09090B] via-[#09090B]/75 to-black/30" />

          <div className="relative z-10 p-6 sm:p-8 flex flex-col justify-end">
            <p className="text-xs font-medium text-emerald-400">
              Tamil Songs Only · Stream &amp; Offline Playlists
            </p>
            <h1 className="mt-2 font-display text-3xl sm:text-4xl font-bold text-white tracking-tight max-w-2xl text-balance">
              Kollywood Playlists &amp; Offline Listening
            </h1>
            <p className="mt-2 text-sm text-zinc-300 max-w-xl">
              Explore {spotifyDirectory.length || 87} curated Tamil playlists, build automated composer mixes, and save full playlists offline for uninterrupted playback anywhere.
            </p>
            <div className="mt-5 flex flex-wrap items-center gap-3">
              {heroPlaylist ? (
                <button
                  type="button"
                  onClick={() => onPlayPlaylist(heroPlaylist)}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-[#1DB954] hover:bg-[#1ED760] text-black text-sm font-semibold transition-colors whitespace-nowrap"
                >
                  <Play className="w-4 h-4 fill-current" />
                  <span>Play Tamil Mix</span>
                </button>
              ) : null}
              <button
                type="button"
                onClick={onOpenSpotifyView}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-full bg-white/10 hover:bg-white/15 border border-white/15 text-white text-sm font-medium transition-colors whitespace-nowrap"
              >
                <ListMusic className="w-4 h-4 text-[#1DB954]" />
                <span>Spotify Tamil ({spotifyDirectory.length || 87})</span>
              </button>
              <button
                type="button"
                onClick={onOpenDownloads}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-full bg-zinc-900/90 hover:bg-zinc-800 border border-white/15 text-zinc-100 text-sm font-medium transition-colors whitespace-nowrap"
              >
                <ArrowDownCircle className="w-4 h-4 text-[#1DB954]" />
                <span>
                  {downloadedTracksCount > 0
                    ? `Offline (${downloadedTracksCount})`
                    : 'Offline Downloads'}
                </span>
              </button>
              <button
                type="button"
                onClick={onOpenAutoBuilder}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-full bg-zinc-900/90 hover:bg-zinc-800 border border-white/15 text-zinc-100 text-sm font-medium transition-colors whitespace-nowrap"
              >
                <Sparkles className="w-4 h-4 text-[#1DB954]" />
                <span>Auto-Mix</span>
              </button>
            </div>
          </div>
        </section>
      ) : null}

      {/* Now Playing / Resume Playback Card (persists across app close/reopen) */}
      {homeTab === 'all' && resumeSong ? (
        <HomeResumeCard
          resumeSong={resumeSong}
          isPlaying={isPlaying}
          isResolvingCurrentSong={isResolvingCurrentSong}
          playingPlaylist={playingPlaylist}
          onOpenPlayer={onOpenPlayer}
          onOpenPlayingPlaylist={onOpenPlayingPlaylist}
          onTogglePlayCurrent={onTogglePlayCurrent}
        />
      ) : null}

      {/* Mobile & Desktop 2-Column Compact Quick-Play Grid */}
      {showPlaylists ? (
        <section aria-labelledby="quick-mixes-heading">
          <div className="flex items-center justify-between mb-3 sm:mb-4">
            <h2 id="quick-mixes-heading" className="font-display text-lg sm:text-xl font-bold text-white">
              Jump Back In
            </h2>
            <button
              type="button"
              onClick={onRefreshAutoPlaylists}
              disabled={loading}
              aria-label="Refresh auto mixes"
              className="inline-flex items-center gap-1.5 min-h-[36px] px-3 py-1.5 rounded-full text-xs font-medium text-zinc-300 hover:text-white bg-[#242424] hover:bg-[#2e2e2e] transition-colors disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span className="hidden sm:inline">Refresh Mixes</span>
              <span className="sm:hidden">Refresh</span>
            </button>
          </div>

          {loading && allPlaylists.length === 0 ? (
            <div className="grid grid-cols-2 xl:grid-cols-3 gap-2 sm:gap-3">
              {Array.from({ length: 6 }).map((_, i) => (
                <div key={i} className="h-14 sm:h-16 rounded-md bg-[#242424] animate-pulse" />
              ))}
            </div>
          ) : (
            <div className="grid grid-cols-2 xl:grid-cols-3 gap-2 sm:gap-3">
              {allPlaylists.slice(0, 6).map((pl) => {
                const isDownloaded = downloadedPlaylistIds.has(pl.id);
                return (
                  <div
                    key={pl.id}
                    className="group flex items-center justify-between rounded-md bg-[#242424] hover:bg-[#2e2e2e] active:bg-[#333] overflow-hidden transition-colors h-14 sm:h-16"
                  >
                    <button
                      type="button"
                      onClick={() => onOpenPlaylist(pl.id)}
                      className="flex items-center gap-2.5 sm:gap-3 flex-1 min-w-0 h-full text-left pr-2 focus-visible:outline-2 focus-visible:outline-[#1DB954]"
                    >
                      <CoverArt
                        src={pl.coverUrl || pl.songs.find((s) => s.imageUrl)?.imageUrl}
                        alt={pl.name}
                        accentColor={pl.accentColor}
                        className="w-14 h-14 sm:w-16 sm:h-16 rounded-none shrink-0"
                      />
                      <div className="min-w-0 py-1">
                        <p className="text-[12px] sm:text-sm font-bold text-white line-clamp-2 sm:truncate leading-tight">
                          {pl.name}
                        </p>
                        <p className="hidden sm:flex items-center gap-1 text-xs text-zinc-400 truncate font-mono-tabular mt-0.5">
                          {isDownloaded ? (
                            <ArrowDownCircle className="w-3 h-3 text-[#1DB954] shrink-0" />
                          ) : null}
                          <span>{pl.songs.length} Tamil tracks</span>
                        </p>
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => onPlayPlaylist(pl)}
                      aria-label={`Play ${pl.name}`}
                      className="hidden sm:flex mr-3 w-10 h-10 rounded-full bg-[#1DB954] hover:bg-[#1ED760] text-black items-center justify-center shadow-lg opacity-0 group-hover:opacity-100 transition-opacity shrink-0"
                    >
                      <Play className="w-4 h-4 fill-current ml-0.5" />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      ) : null}

      {/* Daily Auto Mixes & New Tamil Songs (Live Spotify Visit Engine) */}
      {showPlaylists && (dailyShowcasePlaylists.length > 0 || onSyncDailyEngine) ? (
        <section aria-labelledby="daily-auto-mix-heading" className="space-y-3 sm:space-y-4">
          <div className="rounded-2xl border border-[#1DB954]/20 bg-gradient-to-r from-[#1DB954]/12 via-[#18181B] to-[#141416] p-3.5 sm:p-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <Radio className="w-4 h-4 text-[#1DB954] shrink-0" />
                  <h2 id="daily-auto-mix-heading" className="font-display text-base sm:text-xl font-bold text-white truncate">
                    Daily Auto Mixes &amp; New Tamil Songs
                  </h2>
                </div>
                <p className="mt-1 text-xs text-zinc-300">
                  {dailyEngineStatus
                    ? `Visited ${dailyEngineStatus.spotifyPlaylistsVisited.length} Spotify playlists · ${dailyEngineStatus.newSongsCount} new releases · ${dailyEngineStatus.dailyMixesCount} daily mixes (${dailyEngineStatus.dateKey})`
                    : 'Automatically visits Spotify to build New Songs & rotating Daily Tamil Mixes'}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {dailyEngineStatus && dailyEngineStatus.spotifyPlaylistsVisited.length > 0 ? (
                  <button
                    type="button"
                    aria-expanded={visitedSourcesOpen}
                    onClick={() => setVisitedSourcesOpen((o) => !o)}
                    className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white/[0.08] hover:bg-white/[0.14] text-xs font-semibold text-zinc-200 transition-colors whitespace-nowrap"
                  >
                    <span>Visited ({dailyEngineStatus.spotifyPlaylistsVisited.length})</span>
                  </button>
                ) : null}
                {onSyncDailyEngine ? (
                  <button
                    type="button"
                    onClick={onSyncDailyEngine}
                    disabled={syncingDailyEngine || loading}
                    aria-label="Visit Spotify and sync daily mixes"
                    className="min-h-[36px] inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full bg-[#1DB954] hover:bg-[#1ED760] text-black text-xs font-bold transition-colors disabled:opacity-55 whitespace-nowrap"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${syncingDailyEngine ? 'animate-spin' : ''}`} />
                    <span>{syncingDailyEngine ? 'Visiting Spotify...' : 'Sync Spotify Daily'}</span>
                  </button>
                ) : null}
              </div>
            </div>

            {visitedSourcesOpen && dailyEngineStatus?.spotifyPlaylistsVisited.length ? (
              <div className="mt-3 pt-3 border-t border-white/10 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                {dailyEngineStatus.spotifyPlaylistsVisited.map((src) => {
                  const safeUrl = sanitizeHttpUrl(src.spotifyUrl);
                  return (
                    <div
                      key={src.spotifyId}
                      className="flex items-center justify-between gap-2 rounded-lg bg-black/35 border border-white/[0.06] px-2.5 py-2"
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-white truncate">{src.name}</p>
                        <p className="text-[11px] text-zinc-400 truncate">
                          {src.category} · {src.trackCount} tracks
                        </p>
                      </div>
                      {safeUrl ? (
                        <a
                          href={safeUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          aria-label={`Open ${src.name} on Spotify`}
                          className="p-1.5 rounded-full text-zinc-400 hover:text-[#1DB954] transition-colors shrink-0"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                        </a>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            ) : null}
          </div>

          {dailyShowcasePlaylists.length > 0 ? (
            <div className="flex overflow-x-auto snap-x snap-mandatory gap-3 -mx-4 px-4 pb-1 no-scrollbar sm:mx-0 sm:px-0 sm:pb-0 sm:grid sm:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-7 sm:gap-3.5">
              {dailyShowcasePlaylists.map((pl) => {
                const isNewSongs = pl.id === 'daily-new-songs-tamil';
                const isDownloaded = downloadedPlaylistIds.has(pl.id);
                return (
                  <div
                    key={pl.id}
                    className={`group w-[144px] shrink-0 snap-start sm:w-auto rounded-lg sm:rounded-xl sm:p-3 transition-colors flex flex-col ${
                      isNewSongs
                        ? 'sm:bg-[#1DB954]/10 sm:hover:bg-[#1DB954]/15 sm:border sm:border-[#1DB954]/35'
                        : 'sm:bg-zinc-900/70 sm:hover:bg-zinc-900 sm:border sm:border-white/[0.06]'
                    }`}
                  >
                    <div className="relative mb-2 sm:mb-2.5">
                      <button
                        type="button"
                        onClick={() => onOpenPlaylist(pl.id)}
                        aria-label={`Open ${pl.name}`}
                        className="block w-full text-left"
                      >
                        <CoverArt
                          src={pl.coverUrl || pl.songs.find((s) => s.imageUrl)?.imageUrl}
                          alt={pl.name}
                          accentColor={pl.accentColor}
                          className="w-full aspect-square rounded-lg"
                        />
                      </button>
                      {pl.badgeLabel ? (
                        <span
                          className={`absolute left-2 top-2 px-2 py-0.5 rounded-full text-[10px] font-bold tracking-wide shadow ${
                            isNewSongs
                              ? 'bg-[#1DB954] text-black'
                              : 'bg-black/80 text-white border border-white/15'
                          }`}
                        >
                          {pl.badgeLabel}
                        </span>
                      ) : null}
                      {isDownloaded ? (
                        <span
                          title="Downloaded offline"
                          className="absolute left-2 bottom-2 w-6 h-6 rounded-full bg-black/75 text-[#1DB954] flex items-center justify-center"
                        >
                          <ArrowDownCircle className="w-4 h-4" />
                        </span>
                      ) : null}
                      <button
                        type="button"
                        onClick={() => onPlayPlaylist(pl)}
                        aria-label={`Play ${pl.name}`}
                        className="hidden sm:flex absolute right-2 bottom-2 w-9 h-9 rounded-full bg-[#1DB954] hover:bg-[#1ED760] text-black items-center justify-center shadow-xl opacity-0 translate-y-1 group-hover:opacity-100 group-hover:translate-y-0 transition-all"
                      >
                        <Play className="w-4 h-4 fill-current ml-0.5" />
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={() => onOpenPlaylist(pl.id)}
                      className="text-left font-semibold text-[13px] sm:text-sm text-white truncate hover:underline"
                    >
                      {pl.name}
                    </button>
                    <p className="mt-0.5 text-[11px] text-zinc-400 line-clamp-2 flex-1">
                      {pl.description}
                    </p>
                    <p className="mt-1 text-[11px] text-zinc-500 font-mono-tabular">
                      {pl.songs.length} Tamil songs
                    </p>
                  </div>
                );
              })}
            </div>
          ) : null}
        </section>
      ) : null}

      {/* New & Updated Spotify Tamil Playlists (Auto-pulled by visiting Spotify) */}
      {showPlaylists && updatedSpotifyPlaylists.length > 0 ? (
        <section aria-labelledby="updated-spotify-heading">
          <div className="flex items-center justify-between gap-3 mb-3 sm:mb-4">
            <div className="min-w-0">
              <h2 id="updated-spotify-heading" className="font-display text-lg sm:text-xl font-bold text-white truncate">
                New &amp; Updated on Spotify Tamil
              </h2>
              <p className="hidden sm:block text-xs text-zinc-400 mt-0.5">
                Freshly synced Tamil playlists discovered from Spotify today
              </p>
            </div>
            <button
              type="button"
              onClick={onOpenSpotifyView}
              className="min-h-[36px] inline-flex items-center text-xs font-bold text-zinc-300 hover:text-white whitespace-nowrap shrink-0"
            >
              Browse Spotify
            </button>
          </div>

          <div className="flex overflow-x-auto snap-x snap-mandatory gap-3 -mx-4 px-4 pb-1 no-scrollbar sm:mx-0 sm:px-0 sm:pb-0 sm:grid sm:grid-cols-3 lg:grid-cols-5 sm:gap-4">
            {updatedSpotifyPlaylists.slice(0, 10).map((pl) => (
              <div
                key={pl.id}
                className="group w-[142px] shrink-0 snap-start sm:w-auto rounded-lg sm:rounded-xl sm:bg-zinc-900/60 sm:hover:bg-zinc-900 sm:border sm:border-white/[0.06] sm:p-3.5 transition-colors flex flex-col"
              >
                <div className="relative mb-2 sm:mb-3">
                  <button
                    type="button"
                    onClick={() => onOpenPlaylist(pl.id)}
                    aria-label={`Open ${pl.name}`}
                    className="block w-full text-left"
                  >
                    <CoverArt
                      src={pl.coverUrl || pl.songs.find((s) => s.imageUrl)?.imageUrl}
                      alt={pl.name}
                      accentColor={pl.accentColor}
                      className="w-full aspect-square rounded-lg"
                    />
                  </button>
                  {pl.badgeLabel ? (
                    <span className="absolute left-2 top-2 px-2 py-0.5 rounded-full bg-black/80 border border-white/15 text-[10px] font-bold text-[#1DB954]">
                      {pl.badgeLabel}
                    </span>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => onPlayPlaylist(pl)}
                    aria-label={`Play ${pl.name}`}
                    className="hidden sm:flex absolute right-2 bottom-2 w-10 h-10 rounded-full bg-[#1DB954] hover:bg-[#1ED760] text-black items-center justify-center shadow-xl opacity-0 translate-y-1 group-hover:opacity-100 group-hover:translate-y-0 transition-all"
                  >
                    <Play className="w-4 h-4 fill-current ml-0.5" />
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => onOpenPlaylist(pl.id)}
                  className="text-left font-semibold text-[13px] sm:text-sm text-white truncate hover:underline"
                >
                  {pl.name}
                </button>
                <p className="mt-0.5 text-[11px] sm:text-xs text-zinc-400 line-clamp-2 flex-1">
                  {pl.description}
                </p>
              </div>
            ))}
          </div>
        </section>
      ) : null}

      {/* Mobile Compact Offline Downloads Banner (shown on mobile when offline downloads exist) */}
      {homeTab === 'all' && downloadedTracksCount > 0 ? (
        <button
          type="button"
          onClick={onOpenDownloads}
          className="sm:hidden w-full flex items-center justify-between gap-3 rounded-xl bg-gradient-to-r from-[#1DB954]/20 via-[#1a261f] to-[#1e1e1e] border border-[#1DB954]/25 px-3.5 py-3 text-left active:scale-[0.99] transition-transform"
        >
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-lg bg-[#1DB954]/20 flex items-center justify-center shrink-0">
              <ArrowDownCircle className="w-5 h-5 text-[#1DB954]" />
            </div>
            <div className="min-w-0">
              <p className="text-[13px] font-bold text-white truncate">Offline Music Ready</p>
              <p className="text-[11px] text-zinc-300 truncate">
                {downloadedTracksCount} {downloadedTracksCount === 1 ? 'song' : 'songs'} · {formatOfflineBytes(downloadedBytes)}
              </p>
            </div>
          </div>
          <span className="text-xs font-bold text-[#1DB954] shrink-0">Open</span>
        </button>
      ) : null}

      {/* Spotify Tamil Playlists — Horizontal Swipeable Carousel on Mobile, Grid on Desktop */}
      {showPlaylists && spotifyDirectory.length > 0 ? (
        <section aria-labelledby="spotify-tamil-preview-heading">
          <div className="flex items-center justify-between gap-3 mb-3 sm:mb-4">
            <div className="min-w-0">
              <h2 id="spotify-tamil-preview-heading" className="font-display text-lg sm:text-xl font-bold text-white truncate">
                Spotify Tamil Playlists
              </h2>
              <p className="hidden sm:block text-xs text-zinc-400 mt-0.5">
                {spotifyDirectory.length} curated Tamil playlists ready to stream or save offline
              </p>
            </div>
            <button
              type="button"
              onClick={onOpenSpotifyView}
              className="min-h-[36px] inline-flex items-center text-xs font-bold text-zinc-300 hover:text-white whitespace-nowrap shrink-0"
            >
              See all ({spotifyDirectory.length})
            </button>
          </div>

          <div className="flex overflow-x-auto snap-x snap-mandatory gap-3 -mx-4 px-4 pb-1 no-scrollbar sm:mx-0 sm:px-0 sm:pb-0 sm:grid sm:grid-cols-3 lg:grid-cols-5 sm:gap-4">
            {spotifyDirectory.slice(0, 10).map((item) => {
              const isBusy = loadingDirectoryId === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onOpenDirectoryPlaylist(item)}
                  disabled={Boolean(loadingDirectoryId)}
                  className="group w-[142px] shrink-0 snap-start sm:w-auto text-left rounded-lg sm:rounded-xl sm:bg-zinc-900/60 sm:hover:bg-zinc-900 sm:border sm:border-white/[0.06] sm:p-3.5 transition-colors flex flex-col disabled:opacity-65"
                >
                  <div className="relative mb-2 sm:mb-3 w-full">
                    <CoverArt
                      src={item.coverUrl}
                      alt={item.name}
                      accentColor={item.accentColor}
                      className="w-full aspect-square rounded-lg"
                    />
                    <span
                      className={`hidden sm:flex absolute right-2 bottom-2 w-10 h-10 rounded-full bg-[#1DB954] text-black items-center justify-center shadow-xl transition-all ${
                        isBusy
                          ? 'opacity-100 translate-y-0'
                          : 'opacity-0 translate-y-1 group-hover:opacity-100 group-hover:translate-y-0'
                      }`}
                    >
                      <Play className={`w-4 h-4 fill-current ml-0.5 ${isBusy ? 'animate-pulse' : ''}`} />
                    </span>
                  </div>
                  <p className="font-semibold text-[13px] sm:text-sm text-white truncate w-full">
                    {item.name}
                  </p>
                  <p className="mt-0.5 sm:mt-1 text-[11px] sm:text-xs text-zinc-400 line-clamp-2 flex-1">
                    {item.description}
                  </p>
                </button>
              );
            })}
          </div>
        </section>
      ) : null}

      {/* Popular Tamil Music Directors */}
      {showComposers ? (
        <section aria-labelledby="popular-composers-heading">
          <div className="mb-3 sm:mb-4">
            <h2 id="popular-composers-heading" className="font-display text-lg sm:text-xl font-bold text-white">
              Popular Music Directors
            </h2>
            <p className="hidden sm:block text-xs text-zinc-400 mt-0.5">
              Open any composer&apos;s Tamil discography and top soundtracks
            </p>
          </div>

          <div className="flex overflow-x-auto snap-x snap-mandatory gap-3.5 -mx-4 px-4 pb-1 no-scrollbar sm:mx-0 sm:px-0 sm:pb-0 sm:grid sm:grid-cols-4 lg:grid-cols-7 sm:gap-3">
            {MUSIC_DIRECTORS.map((artist) => (
              <button
                key={artist.name}
                type="button"
                onClick={() => onSelectArtist(artist.name)}
                className="group w-[96px] shrink-0 snap-start sm:w-auto rounded-xl sm:bg-zinc-900/50 sm:hover:bg-zinc-900 sm:border sm:border-white/[0.06] sm:p-3.5 text-center transition-colors flex flex-col items-center"
              >
                <div
                  className={`w-20 h-20 rounded-full bg-gradient-to-br ${artist.gradient} border border-white/15 flex items-center justify-center shadow-lg mb-2 sm:mb-3 group-hover:scale-105 transition-transform`}
                >
                  <Disc3 className="w-8 h-8 text-white/90" />
                </div>
                <p className="text-xs font-semibold text-white truncate w-full">{artist.name}</p>
                <p className="text-[11px] text-zinc-400 truncate w-full mt-0.5">{artist.role}</p>
              </button>
            ))}
          </div>
        </section>
      ) : null}

      {/* Recently Played Strip */}
      {homeTab === 'all' && recentlyPlayed.length > 0 ? (
        <section aria-labelledby="recently-played-heading">
          <div className="mb-3 sm:mb-4">
            <h2 id="recently-played-heading" className="font-display text-lg sm:text-xl font-bold text-white">
              Recently Played
            </h2>
          </div>
          <div className="flex overflow-x-auto snap-x snap-mandatory gap-3 -mx-4 px-4 pb-1 no-scrollbar sm:mx-0 sm:px-0 sm:pb-0 sm:grid sm:grid-cols-3 lg:grid-cols-5 sm:gap-4">
            {recentlyPlayed.slice(0, 6).map((song) => (
              <button
                key={song.id}
                type="button"
                onClick={() => onPlaySong(song, recentlyPlayed)}
                className="group w-[132px] shrink-0 snap-start sm:w-auto text-left rounded-lg sm:rounded-xl sm:bg-zinc-900/60 sm:hover:bg-zinc-900 sm:border sm:border-white/[0.06] sm:p-3 transition-colors"
              >
                <div className="relative mb-2">
                  <CoverArt src={song.imageUrl} alt={song.title} className="w-full aspect-square rounded-lg" />
                  <span className="hidden sm:flex absolute right-2 bottom-2 w-9 h-9 rounded-full bg-[#1DB954] text-black items-center justify-center shadow-xl opacity-0 group-hover:opacity-100 transition-opacity">
                    <Play className="w-4 h-4 fill-current ml-0.5" />
                  </span>
                </div>
                <p className="text-[13px] sm:text-sm font-semibold text-white truncate">{song.title}</p>
                <p className="text-[11px] sm:text-xs text-zinc-400 truncate mt-0.5">{song.artist}</p>
              </button>
            ))}
          </div>
        </section>
      ) : null}

      {/* Auto-Generated Tamil Mixes Shelf */}
      {showPlaylists ? (
        <section aria-labelledby="auto-playlists-heading">
          <div className="flex items-center justify-between mb-3 sm:mb-4">
            <div>
              <h2 id="auto-playlists-heading" className="font-display text-lg sm:text-xl font-bold text-white">
                Made For You
              </h2>
              <p className="hidden sm:block text-xs text-zinc-400 mt-0.5">
                Auto-generated Tamil playlists by composer, mood, and Kollywood era
              </p>
            </div>
            <button
              type="button"
              onClick={onOpenAutoBuilder}
              className="sm:hidden min-h-[36px] inline-flex items-center gap-1 text-xs font-bold text-[#1DB954]"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>New Mix</span>
            </button>
          </div>

          <div className="flex overflow-x-auto snap-x snap-mandatory gap-3 -mx-4 px-4 pb-1 no-scrollbar sm:mx-0 sm:px-0 sm:pb-0 sm:grid sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 sm:gap-4">
            {(classicAutoPlaylists.length > 0 ? classicAutoPlaylists : autoPlaylists).map((pl) => {
              const isDownloaded = downloadedPlaylistIds.has(pl.id);
              return (
                <div
                  key={pl.id}
                  className="group w-[142px] shrink-0 snap-start sm:w-auto rounded-lg sm:rounded-xl sm:bg-zinc-900/60 sm:hover:bg-zinc-900 sm:border sm:border-white/[0.06] sm:p-3.5 transition-colors flex flex-col"
                >
                  <div className="relative mb-2 sm:mb-3">
                    <button
                      type="button"
                      onClick={() => onOpenPlaylist(pl.id)}
                      aria-label={`Open ${pl.name}`}
                      className="block w-full text-left"
                    >
                      <CoverArt
                        src={pl.coverUrl || pl.songs.find((s) => s.imageUrl)?.imageUrl}
                        alt={pl.name}
                        accentColor={pl.accentColor}
                        className="w-full aspect-square rounded-lg"
                      />
                    </button>
                    {isDownloaded ? (
                      <span
                        title="Downloaded offline"
                        className="absolute left-2 bottom-2 w-6 h-6 rounded-full bg-black/75 text-[#1DB954] flex items-center justify-center"
                      >
                        <ArrowDownCircle className="w-4 h-4" />
                      </span>
                    ) : null}
                    <button
                      type="button"
                      onClick={() => onPlayPlaylist(pl)}
                      aria-label={`Play ${pl.name}`}
                      className="hidden sm:flex absolute right-2 bottom-2 w-10 h-10 rounded-full bg-[#1DB954] hover:bg-[#1ED760] text-black items-center justify-center shadow-xl opacity-0 translate-y-1 group-hover:opacity-100 group-hover:translate-y-0 transition-all"
                    >
                      <Play className="w-4 h-4 fill-current ml-0.5" />
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => onOpenPlaylist(pl.id)}
                    className="text-left font-semibold text-[13px] sm:text-sm text-white truncate hover:underline"
                  >
                    {pl.name}
                  </button>
                  <p className="mt-0.5 sm:mt-1 text-[11px] sm:text-xs text-zinc-400 line-clamp-2 flex-1">
                    {pl.description}
                  </p>
                </div>
              );
            })}
          </div>
        </section>
      ) : null}

      {/* Trending Tamil Songs */}
      {showMoods ? (
        <section aria-labelledby="trending-tamil-heading">
          <div className="flex items-center justify-between mb-3">
            <div>
              <h2 id="trending-tamil-heading" className="font-display text-lg sm:text-xl font-bold text-white">
                Tamil Top Tracks
              </h2>
              <p className="hidden sm:block text-xs text-zinc-400 mt-0.5">
                Tap any track to play or save it offline
              </p>
            </div>
          </div>

          {loading && featuredSongs.length === 0 ? (
            <div className="space-y-2">
              {Array.from({ length: 6 }).map((_, i) => (
                <div key={i} className="h-14 rounded-lg bg-[#242424] animate-pulse" />
              ))}
            </div>
          ) : (
            <TrackTable
              songs={featuredSongs.slice(0, 12)}
              currentSongId={currentSongId}
              isPlaying={isPlaying}
              likedSongIds={likedSongIds}
              isSongDownloaded={isSongDownloaded}
              downloadingSongIds={downloadingSongIds}
              onDownloadSong={onDownloadSong}
              onDeleteOfflineSong={onDeleteOfflineSong}
              onPlaySong={onPlaySong}
              onToggleLike={onToggleLike}
              onRequestAddToPlaylist={onRequestAddToPlaylist}
              onSelectArtist={onSelectArtist}
            />
          )}
        </section>
      ) : null}
    </div>
  );
});
