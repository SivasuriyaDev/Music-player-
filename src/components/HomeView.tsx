import { Disc3, HardDriveUpload, ListMusic, Play, RefreshCw, Sparkles } from 'lucide-react';
import { useState } from 'react';
import type { Playlist, Song, SpotifyDirectoryItem } from '../types/music';
import { CoverArt } from './CoverArt';
import { TrackTable } from './TrackTable';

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
  localSongsCount: number;
  loading: boolean;
  currentSongId?: string | null;
  isPlaying: boolean;
  likedSongIds: Set<string>;
  onOpenPlaylist: (playlistId: string) => void;
  onPlayPlaylist: (playlist: Playlist) => void;
  onOpenDirectoryPlaylist: (item: SpotifyDirectoryItem) => void;
  onOpenSpotifyView: () => void;
  onOpenLocalView: () => void;
  onSelectArtist: (artistName: string) => void;
  onPlaySong: (song: Song, queue: Song[]) => void;
  onToggleLike: (song: Song) => void;
  onRequestAddToPlaylist: (song: Song) => void;
  onOpenAutoBuilder: () => void;
  onRefreshAutoPlaylists: () => void;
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

export function HomeView({
  activeTab,
  onChangeTab,
  autoPlaylists,
  customPlaylists,
  spotifyDirectory,
  loadingDirectoryId,
  featuredSongs,
  recentlyPlayed,
  localSongsCount,
  loading,
  currentSongId,
  isPlaying,
  likedSongIds,
  onOpenPlaylist,
  onPlayPlaylist,
  onOpenDirectoryPlaylist,
  onOpenSpotifyView,
  onOpenLocalView,
  onSelectArtist,
  onPlaySong,
  onToggleLike,
  onRequestAddToPlaylist,
  onOpenAutoBuilder,
  onRefreshAutoPlaylists,
}: HomeViewProps) {
  const [internalTab, setInternalTab] = useState<HomeTab>('all');
  const homeTab = activeTab ?? internalTab;
  const setHomeTab = onChangeTab ?? setInternalTab;

  const allPlaylists = [...customPlaylists, ...autoPlaylists];
  const heroPlaylist = autoPlaylists[0];

  const showPlaylists = homeTab === 'all' || homeTab === 'playlists';
  const showComposers = homeTab === 'all' || homeTab === 'composers';
  const showMoods = homeTab === 'all' || homeTab === 'moods';

  return (
    <div className="space-y-6 sm:space-y-8 pb-6 sm:pb-10">
      {/* Desktop Home Category Filter Tabs (Mobile uses sticky Android header chips) */}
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

      {/* Desktop / Tablet Editorial Hero Spotlight (hidden on phones so Android 2-col Jump Back In leads above the fold) */}
      {homeTab === 'all' ? (
        <section className="hidden sm:flex relative rounded-2xl overflow-hidden border border-white/10 bg-zinc-900 min-h-[260px] flex-col justify-end">
          <img
            src="/src/assets/images/tamil_trending_hero_1797350806867.jpg"
            alt="Tamil music studio mixing console"
            referrerPolicy="no-referrer"
            className="absolute inset-0 w-full h-full object-cover"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-[#09090B] via-[#09090B]/75 to-black/30" />

          <div className="relative z-10 p-6 sm:p-8 flex flex-col justify-end">
            <p className="text-xs font-medium text-emerald-400">
              Tamil Songs Only · Spotify Catalog &amp; Local 320 kbps Audio Studio
            </p>
            <h1 className="mt-2 font-display text-3xl sm:text-4xl font-bold text-white tracking-tight max-w-2xl text-balance">
              Kollywood Playlists &amp; High-Bitrate Local Player
            </h1>
            <p className="mt-2 text-sm text-zinc-300 max-w-xl">
              Explore {spotifyDirectory.length || 87} curated Spotify Tamil playlists, build automated composer mixes, and auto-match your device&apos;s 320 kbps MP3 / FLAC library for native playback.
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
                onClick={onOpenLocalView}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-full bg-zinc-900/90 hover:bg-zinc-800 border border-white/15 text-zinc-100 text-sm font-medium transition-colors whitespace-nowrap"
              >
                <HardDriveUpload className="w-4 h-4 text-[#1DB954]" />
                <span>
                  {localSongsCount > 0 ? `Local 320kbps (${localSongsCount})` : 'Load Local 320kbps'}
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

      {/* Spotify Android 2-Column Compact Quick-Play Grid (Above the Fold on Mobile!) */}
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
              {allPlaylists.slice(0, 6).map((pl) => (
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
                      <p className="hidden sm:block text-xs text-zinc-400 truncate font-mono-tabular mt-0.5">
                        {pl.songs.length} Tamil tracks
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
              ))}
            </div>
          )}
        </section>
      ) : null}

      {/* Mobile Compact Local 320kbps Quick Card (Only shown on small phones when no local files loaded yet) */}
      {homeTab === 'all' && localSongsCount === 0 ? (
        <button
          type="button"
          onClick={onOpenLocalView}
          className="sm:hidden w-full flex items-center justify-between gap-3 rounded-xl bg-gradient-to-r from-[#1DB954]/20 via-[#1d2a22] to-[#1e1e1e] border border-[#1DB954]/25 px-3.5 py-3 text-left active:scale-[0.99] transition-transform"
        >
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-lg bg-[#1DB954]/20 flex items-center justify-center shrink-0">
              <HardDriveUpload className="w-5 h-5 text-[#1DB954]" />
            </div>
            <div className="min-w-0">
              <p className="text-[13px] font-bold text-white truncate">Play Local 320 kbps Tamil MP3s</p>
              <p className="text-[11px] text-zinc-300 truncate">
                Auto-matches your phone&apos;s MP3/FLAC files to playlists
              </p>
            </div>
          </div>
          <span className="text-xs font-bold text-[#1DB954] shrink-0">Load</span>
        </button>
      ) : null}

      {/* Spotify Tamil Playlists — Horizontal Swipeable Carousel on Android, Grid on Desktop */}
      {showPlaylists && spotifyDirectory.length > 0 ? (
        <section aria-labelledby="spotify-tamil-preview-heading">
          <div className="flex items-center justify-between gap-3 mb-3 sm:mb-4">
            <div className="min-w-0">
              <h2 id="spotify-tamil-preview-heading" className="font-display text-lg sm:text-xl font-bold text-white truncate">
                Spotify Tamil Playlists
              </h2>
              <p className="hidden sm:block text-xs text-zinc-400 mt-0.5">
                {spotifyDirectory.length} curated Spotify Tamil playlists with instant local 320 kbps matching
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

      {/* Popular Tamil Music Directors — Swipeable Circular Avatars on Android */}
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

      {/* Recently Played Strip — Swipeable on Mobile */}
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

      {/* Auto-Generated Tamil Mixes Shelf — Swipeable on Mobile */}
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
            {autoPlaylists.map((pl) => (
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
            ))}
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
                Tap any track to open Now Playing or play matched local 320 kbps files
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
}
