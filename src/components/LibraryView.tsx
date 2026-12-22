import { ArrowDownCircle, Heart, Play, Plus, Trash2 } from 'lucide-react';
import { memo, useState } from 'react';
import type { Playlist, Song } from '../types/music';
import {
  formatOfflineBytes,
  type OfflinePlaylistRecord,
  type OfflineTrackSummary,
} from '../utils/offlineStore';
import { CoverArt } from './CoverArt';
import { TrackTable } from './TrackTable';

export type LibraryFilter = 'all' | 'downloaded' | 'spotify' | 'auto' | 'custom' | 'recent';

interface LibraryViewProps {
  activeFilter?: LibraryFilter;
  onChangeFilter?: (filter: LibraryFilter) => void;
  autoPlaylists: Playlist[];
  customPlaylists: Playlist[];
  likedSongs: Song[];
  recentlyPlayed: Song[];
  offlinePlaylists: OfflinePlaylistRecord[];
  offlineTracks: OfflineTrackSummary[];
  offlineTotalBytes: number;
  downloadedPlaylistIds: Set<string>;
  isSongDownloaded: (song: Song) => boolean;
  downloadingSongIds: Set<string>;
  currentSongId?: string | null;
  isPlaying: boolean;
  likedSongIds: Set<string>;
  onOpenPlaylist: (id: string) => void;
  onPlayPlaylist: (playlist: Playlist) => void;
  onOpenLiked: () => void;
  onPlaySong: (song: Song, queue: Song[]) => void;
  onToggleLike: (song: Song) => void;
  onRequestAddToPlaylist: (song: Song) => void;
  onOpenAutoBuilder: () => void;
  onDownloadSong: (song: Song) => void;
  onDeleteOfflineSong: (song: Song) => void;
  onDeleteOfflinePlaylist: (playlistId: string, name: string) => void;
  onClearAllOffline: () => void;
}

export const LibraryView = memo(function LibraryView({
  activeFilter,
  onChangeFilter,
  autoPlaylists,
  customPlaylists,
  likedSongs,
  recentlyPlayed,
  offlinePlaylists,
  offlineTracks,
  offlineTotalBytes,
  downloadedPlaylistIds,
  isSongDownloaded,
  downloadingSongIds,
  currentSongId,
  isPlaying,
  likedSongIds,
  onOpenPlaylist,
  onPlayPlaylist,
  onOpenLiked,
  onPlaySong,
  onToggleLike,
  onRequestAddToPlaylist,
  onOpenAutoBuilder,
  onDownloadSong,
  onDeleteOfflineSong,
  onDeleteOfflinePlaylist,
  onClearAllOffline,
}: LibraryViewProps) {
  const [internalFilter, setInternalFilter] = useState<LibraryFilter>('all');
  const [confirmClearAll, setConfirmClearAll] = useState(false);

  const filter = activeFilter ?? internalFilter;
  const setFilter = onChangeFilter ?? setInternalFilter;

  const combined = [...customPlaylists, ...autoPlaylists];
  const visiblePlaylists = combined.filter((pl) => {
    if (filter === 'spotify') return Boolean(pl.isSpotifyMatched);
    if (filter === 'auto') return pl.isAuto;
    if (filter === 'custom') return !pl.isAuto && !pl.isSpotifyMatched;
    return true;
  });

  const activeOfflinePlaylistIds = new Set(offlinePlaylists.map((p) => p.playlistId));
  const standaloneOfflineTracks = offlineTracks.filter(
    (t) => t.pinned || !t.playlistIds.some((pid) => activeOfflinePlaylistIds.has(pid))
  );
  const downloadedSongsList: Song[] = standaloneOfflineTracks.map((t) => t.song);
  const totalDownloadedItems = offlinePlaylists.length + standaloneOfflineTracks.length;

  return (
    <div className="space-y-5 sm:space-y-6 pb-8 sm:pb-10">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-white">Your Library</h1>
          <p className="mt-0.5 text-xs sm:text-sm text-zinc-400">
            Playlists, automated mixes, liked songs, and{' '}
            {offlinePlaylists.length > 0 && standaloneOfflineTracks.length === 0
              ? `${offlinePlaylists.length} offline ${offlinePlaylists.length === 1 ? 'playlist' : 'playlists'}`
              : `${standaloneOfflineTracks.length} offline ${standaloneOfflineTracks.length === 1 ? 'track' : 'tracks'}`}
            .
          </p>
        </div>

        <button
          type="button"
          onClick={onOpenAutoBuilder}
          className="min-h-[40px] inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#1DB954] hover:bg-[#1ED760] text-black text-xs font-bold transition-colors whitespace-nowrap"
        >
          <Plus className="w-4 h-4" />
          <span>New Auto-Mix</span>
        </button>
      </div>

      {/* Swipeable Mobile Filter Chips */}
      <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-0.5 -mx-4 px-4 sm:mx-0 sm:px-0">
        {(
          [
            { id: 'all', label: 'All' },
            { id: 'downloaded', label: `Downloaded (${totalDownloadedItems})` },
            { id: 'spotify', label: 'Spotify' },
            { id: 'auto', label: 'Auto-Mixes' },
            { id: 'custom', label: 'Custom' },
            { id: 'recent', label: 'Recent' },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => {
              setConfirmClearAll(false);
              setFilter(tab.id);
            }}
            className={`min-h-[36px] px-3.5 py-1.5 rounded-full text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
              filter === tab.id
                ? 'bg-white text-black'
                : 'bg-[#242424] text-zinc-300 hover:bg-[#2e2e2e]'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {filter === 'downloaded' ? (
        <div className="space-y-6">
          {/* Storage Header & Delete All Inline Control */}
          <div className="rounded-xl bg-[#1C1C1E] border border-white/[0.08] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="w-11 h-11 rounded-lg bg-[#1DB954]/15 flex items-center justify-center shrink-0">
                <ArrowDownCircle className="w-6 h-6 text-[#1DB954]" />
              </div>
              <div>
                <p className="text-sm font-bold text-white">Offline Storage</p>
                <p className="text-xs text-zinc-400 font-mono-tabular">
                  {offlinePlaylists.length} {offlinePlaylists.length === 1 ? 'playlist' : 'playlists'} · {standaloneOfflineTracks.length} {standaloneOfflineTracks.length === 1 ? 'song' : 'songs'} · {formatOfflineBytes(offlineTotalBytes)}
                </p>
              </div>
            </div>

            {standaloneOfflineTracks.length > 0 || offlinePlaylists.length > 0 ? (
              <div className="flex items-center gap-2">
                {confirmClearAll ? (
                  <>
                    <button
                      type="button"
                      onClick={() => setConfirmClearAll(false)}
                      className="min-h-[36px] px-3 py-1.5 rounded-full bg-white/10 text-zinc-200 text-xs font-semibold"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setConfirmClearAll(false);
                        onClearAllOffline();
                      }}
                      className="min-h-[36px] inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-red-500 hover:bg-red-400 text-white text-xs font-bold transition-colors"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Confirm Delete All</span>
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmClearAll(true)}
                    className="min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-white/10 hover:bg-red-500/20 text-zinc-200 hover:text-red-300 text-xs font-semibold transition-colors"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Delete All Downloads</span>
                  </button>
                )}
              </div>
            ) : null}
          </div>

          {/* Downloaded Playlists Section */}
          {offlinePlaylists.length > 0 ? (
            <section className="space-y-3">
              <h2 className="font-display text-lg font-bold text-white">Downloaded Playlists</h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {offlinePlaylists.map((rec) => (
                  <div
                    key={rec.playlistId}
                    className="flex items-center gap-3 rounded-xl bg-zinc-900/75 border border-white/[0.08] p-2.5 sm:p-3"
                  >
                    <button
                      type="button"
                      onClick={() => onOpenPlaylist(rec.playlist.id)}
                      className="flex items-center gap-3 min-w-0 flex-1 text-left"
                    >
                      <CoverArt
                        src={
                          rec.playlist.coverUrl ||
                          rec.playlist.songs.find((s) => s.imageUrl)?.imageUrl
                        }
                        alt={rec.playlist.name}
                        accentColor={rec.playlist.accentColor}
                        className="w-14 h-14 rounded-lg shrink-0"
                      />
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-bold text-white truncate">{rec.playlist.name}</p>
                        <p className="text-xs text-[#1DB954] truncate mt-0.5 font-mono-tabular">
                          {rec.downloadedCount}/{rec.totalCount} songs · {formatOfflineBytes(rec.sizeBytes)}
                        </p>
                      </div>
                    </button>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => onPlayPlaylist(rec.playlist)}
                        aria-label={`Play ${rec.playlist.name} offline`}
                        title="Play playlist offline"
                        className="w-10 h-10 rounded-full bg-[#1DB954] hover:bg-[#1ED760] text-black flex items-center justify-center"
                      >
                        <Play className="w-4 h-4 fill-current ml-0.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteOfflinePlaylist(rec.playlistId, rec.playlist.name)}
                        aria-label={`Delete downloaded playlist ${rec.playlist.name}`}
                        title="Delete playlist download"
                        className="w-10 h-10 rounded-full text-zinc-400 hover:text-red-400 hover:bg-white/5 flex items-center justify-center transition-colors"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          ) : null}

          {/* Downloaded Tracks Section (standalone downloaded songs only; playlist tracks stay inside Downloaded Playlists) */}
          {downloadedSongsList.length > 0 || offlinePlaylists.length === 0 ? (
            <section className="space-y-3">
              <h2 className="font-display text-lg font-bold text-white">Downloaded Songs</h2>
              <TrackTable
                songs={downloadedSongsList}
                currentSongId={currentSongId}
                isPlaying={isPlaying}
                likedSongIds={likedSongIds}
                isSongDownloaded={isSongDownloaded}
                downloadingSongIds={downloadingSongIds}
                deleteOfflineMode={true}
                onDeleteOfflineSong={onDeleteOfflineSong}
                onPlaySong={onPlaySong}
                onToggleLike={onToggleLike}
                onRequestAddToPlaylist={onRequestAddToPlaylist}
                emptyTitle="No offline downloads yet"
                emptyDescription="Tap Download on any playlist or the download icon next to a song to listen offline anytime."
              />
            </section>
          ) : null}
        </div>
      ) : filter === 'recent' ? (
        <TrackTable
          songs={recentlyPlayed}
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
          emptyTitle="No listening history yet"
          emptyDescription="Play any Tamil song from Home or Spotify Playlists to build your history."
        />
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3 sm:gap-4">
          {/* Liked Songs & Offline Downloads Hero Tiles */}
          {filter === 'all' ? (
            <>
              <button
                type="button"
                onClick={onOpenLiked}
                className="col-span-2 sm:col-span-1 lg:col-span-2 rounded-xl bg-gradient-to-br from-[#450AF5]/85 to-[#1c1042] border border-white/15 p-4 sm:p-5 text-left flex flex-col justify-between min-h-[140px] sm:min-h-[180px] hover:border-white/30 transition-colors"
              >
                <div className="w-10 h-10 rounded-full bg-white/15 flex items-center justify-center">
                  <Heart className="w-5 h-5 text-white fill-white" />
                </div>
                <div>
                  <p className="font-display text-lg sm:text-xl font-bold text-white">Liked Tamil Songs</p>
                  <p className="text-xs text-indigo-100/80 mt-0.5 font-mono-tabular">
                    {likedSongs.length} saved tracks
                  </p>
                </div>
              </button>

              <button
                type="button"
                onClick={() => setFilter('downloaded')}
                className="col-span-2 sm:col-span-2 lg:col-span-2 rounded-xl bg-gradient-to-br from-emerald-600/80 to-teal-950 border border-white/15 p-4 sm:p-5 text-left flex flex-col justify-between min-h-[140px] sm:min-h-[180px] hover:border-white/30 transition-colors"
              >
                <div className="w-10 h-10 rounded-full bg-white/15 flex items-center justify-center">
                  <ArrowDownCircle className="w-5 h-5 text-white" />
                </div>
                <div>
                  <p className="font-display text-lg sm:text-xl font-bold text-white">Offline Downloads</p>
                  <p className="text-xs text-emerald-100/85 mt-0.5 font-mono-tabular">
                    {offlinePlaylists.length} {offlinePlaylists.length === 1 ? 'playlist' : 'playlists'} · {standaloneOfflineTracks.length} {standaloneOfflineTracks.length === 1 ? 'song' : 'songs'} · {formatOfflineBytes(offlineTotalBytes)}
                  </p>
                </div>
              </button>
            </>
          ) : null}

          {visiblePlaylists.map((pl) => {
            const isDownloaded = downloadedPlaylistIds.has(pl.id);
            return (
              <div
                key={pl.id}
                className="group rounded-xl bg-zinc-900/60 hover:bg-zinc-900 border border-white/[0.06] p-2.5 sm:p-3.5 transition-colors flex flex-col"
              >
                <div className="relative mb-2.5 sm:mb-3">
                  <button
                    type="button"
                    onClick={() => onOpenPlaylist(pl.id)}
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
                    className="hidden sm:flex absolute right-2 bottom-2 w-10 h-10 rounded-full bg-[#1DB954] text-black items-center justify-center shadow-xl opacity-0 translate-y-1 group-hover:opacity-100 group-hover:translate-y-0 transition-all"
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
                <p className="mt-0.5 text-[11px] sm:text-xs text-zinc-400 font-mono-tabular truncate">
                  {pl.isSpotifyMatched ? 'Spotify Playlist' : pl.isAuto ? 'Auto-Mix' : 'Custom'} · {pl.songs.length} songs
                </p>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
});
