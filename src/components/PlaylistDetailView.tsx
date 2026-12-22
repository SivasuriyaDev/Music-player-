import {
  ArrowDownCircle,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  FileDown,
  Loader2,
  Pause,
  Play,
  RefreshCw,
  Search,
  Shuffle,
  Trash2,
  X,
} from 'lucide-react';
import { memo, useEffect, useState } from 'react';
import type { Playlist, Song } from '../types/music';
import { formatOfflineBytes, type PlaylistDownloadProgress } from '../utils/offlineStore';
import {
  formatTotalPlaylistDuration,
  generateM3UPlaylist,
  generateSpotifyCopyText,
  sanitizeHttpUrl,
} from '../utils/tamilPlaylistEngine';
import { CoverArt } from './CoverArt';
import { TrackTable } from './TrackTable';

interface PlaylistDetailViewProps {
  playlist: Playlist;
  isCustom: boolean;
  currentSongId?: string | null;
  playingPlaylistId?: string | null;
  isPlaying: boolean;
  likedSongIds: Set<string>;
  isPlaylistDownloaded: boolean;
  offlinePlaylistSizeBytes?: number;
  playlistDownloadProgress: PlaylistDownloadProgress | null;
  isSongDownloaded: (song: Song) => boolean;
  downloadingSongIds: Set<string>;
  onDownloadPlaylist: (playlist: Playlist) => void;
  onCancelPlaylistDownload: () => void;
  onDeleteOfflinePlaylist: (playlistId: string, name: string) => void;
  onDownloadSong: (song: Song) => void;
  onDeleteOfflineSong: (song: Song) => void;
  onPlayPlaylist: (playlist: Playlist, shuffle?: boolean) => void;
  onPlaySong: (song: Song, queue: Song[]) => void;
  onToggleLike: (song: Song) => void;
  onRequestAddToPlaylist: (song: Song) => void;
  onSelectArtist?: (artistName: string) => void;
  onDeletePlaylist?: (playlistId: string) => void;
  onRefreshPlaylist?: (playlist: Playlist) => void;
  refreshing?: boolean;
}

export const PlaylistDetailView = memo(function PlaylistDetailView({
  playlist,
  isCustom,
  currentSongId,
  playingPlaylistId,
  isPlaying,
  likedSongIds,
  isPlaylistDownloaded,
  offlinePlaylistSizeBytes = 0,
  playlistDownloadProgress,
  isSongDownloaded,
  downloadingSongIds,
  onDownloadPlaylist,
  onCancelPlaylistDownload,
  onDeleteOfflinePlaylist,
  onDownloadSong,
  onDeleteOfflineSong,
  onPlayPlaylist,
  onPlaySong,
  onToggleLike,
  onRequestAddToPlaylist,
  onSelectArtist,
  onDeletePlaylist,
  onRefreshPlaylist,
  refreshing = false,
}: PlaylistDetailViewProps) {
  const [copied, setCopied] = useState(false);
  const [filterQuery, setFilterQuery] = useState('');

  useEffect(() => {
    setFilterQuery('');
    setCopied(false);
  }, [playlist.id]);

  const visibleSongs = filterQuery.trim()
    ? playlist.songs.filter((s) =>
        `${s.title} ${s.artist} ${s.album} ${s.composer}`
          .toLowerCase()
          .includes(filterQuery.trim().toLowerCase())
      )
    : playlist.songs;

  const isDownloadingThis = playlistDownloadProgress?.playlistId === playlist.id;
  const isThisPlaylistPlaying =
    isPlaying &&
    Boolean(currentSongId) &&
    (playingPlaylistId ? playingPlaylistId === playlist.id : playlist.songs.some((s) => s.id === currentSongId));

  const handleDownloadM3U = () => {
    const m3u = generateM3UPlaylist(playlist.name, playlist.songs);
    const blob = new Blob([m3u], { type: 'audio/x-mpegurl;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${playlist.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.m3u`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const handleCopyTracklist = async () => {
    const text = generateSpotifyCopyText(playlist);
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Fallback ignored if clipboard blocked
    }
  };

  const dlPercent =
    isDownloadingThis && playlistDownloadProgress.total > 0
      ? Math.round((playlistDownloadProgress.completed / playlistDownloadProgress.total) * 100)
      : 0;

  return (
    <div className="-mx-4 sm:-mx-6 -mt-4 sm:-mt-6 pb-8 sm:pb-10">
      {/* Spotify Mobile Centered Artwork / Desktop Side-by-Side Gradient Hero */}
      <header
        className="px-4 sm:px-6 pt-5 sm:pt-8 pb-5 sm:pb-6 flex flex-col sm:flex-row sm:items-end gap-4 sm:gap-6"
        style={{
          background: `linear-gradient(180deg, ${playlist.accentColor}66 0%, ${playlist.accentColor}26 65%, rgba(18,18,18,0.95) 100%)`,
        }}
      >
        <CoverArt
          src={playlist.coverUrl || playlist.songs.find((s) => s.imageUrl)?.imageUrl}
          alt={playlist.name}
          accentColor={playlist.accentColor}
          className="w-44 h-44 sm:w-52 sm:h-52 mx-auto sm:mx-0 rounded-lg shadow-[0_12px_40px_rgba(0,0,0,0.65)] shrink-0"
        />
        <div className="flex-1 min-w-0">
          <p className="hidden sm:block text-xs font-medium text-white/90">
            {playlist.badgeLabel
              ? playlist.badgeLabel
              : playlist.isSpotifyMatched
                ? 'Public Playlist'
                : playlist.isAuto
                  ? 'Made For You'
                  : 'Playlist'}
          </p>
          <h1 className="sm:mt-2 font-display text-2xl sm:text-5xl font-extrabold text-white tracking-tight text-balance leading-[1.1]">
            {playlist.name}
          </h1>
          <p className="mt-2 sm:mt-3 text-xs sm:text-sm text-white/75 max-w-2xl line-clamp-2">
            {playlist.description}
          </p>
          <div className="mt-2.5 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs sm:text-sm text-white/90">
            <span className="inline-flex items-center gap-1.5 font-bold">
              <span className="w-4 h-4 rounded-full bg-[#1DB954] text-black text-[10px] font-black inline-flex items-center justify-center">
                S
              </span>
              <span>IsaiStream</span>
            </span>
            <span aria-hidden="true" className="text-white/60">·</span>
            <span className="text-white/75 font-mono-tabular">
              {playlist.songs.length} songs, {formatTotalPlaylistDuration(playlist.songs)}
            </span>
            {sanitizeHttpUrl(playlist.spotifyUrl) ? (
              <>
                <span aria-hidden="true" className="text-white/60">·</span>
                <a
                  href={sanitizeHttpUrl(playlist.spotifyUrl)!}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-xs font-semibold text-[#1DB954] hover:underline"
                >
                  <span>Spotify</span>
                  <ExternalLink className="w-3 h-3" />
                </a>
              </>
            ) : null}
            {isPlaylistDownloaded ? (
              <>
                <span aria-hidden="true" className="text-white/60">·</span>
                <span className="inline-flex items-center gap-1 text-[#1DB954] font-semibold">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>
                    Downloaded{offlinePlaylistSizeBytes > 0 ? ` (${formatOfflineBytes(offlinePlaylistSizeBytes)})` : ''}
                  </span>
                </span>
              </>
            ) : null}
          </div>
        </div>
      </header>

      {/* Action Bar & Track List Backdrop */}
      <div
        className="px-4 sm:px-6 pt-4 sm:pt-5 space-y-4"
        style={{
          background: `linear-gradient(180deg, ${playlist.accentColor}1c 0%, rgba(18,18,18,1) 140px)`,
        }}
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center justify-between sm:justify-start gap-2 sm:gap-3 w-full sm:w-auto">
            {/* Secondary actions on left on mobile, right of Play on desktop */}
            <div className="flex items-center gap-1 sm:gap-1.5 order-1 sm:order-2 min-w-0 flex-wrap">
              {isDownloadingThis ? (
                <div className="inline-flex items-center gap-1.5 px-3 min-h-[42px] rounded-full bg-white/10 text-white text-xs font-semibold">
                  <Loader2 className="w-4 h-4 text-[#1DB954] animate-spin shrink-0" />
                  <span className="font-mono-tabular">
                    {playlistDownloadProgress.completed}/{playlistDownloadProgress.total}
                  </span>
                  <button
                    type="button"
                    onClick={onCancelPlaylistDownload}
                    aria-label="Cancel playlist download"
                    className="ml-1 p-1 rounded-full hover:bg-white/15 text-zinc-300 hover:text-white"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              ) : isPlaylistDownloaded ? (
                <button
                  type="button"
                  onClick={() => onDeleteOfflinePlaylist(playlist.id, playlist.name)}
                  aria-label={`Delete offline download for ${playlist.name}`}
                  title="Remove offline download"
                  className="min-h-[42px] inline-flex items-center gap-1.5 px-3 rounded-full bg-[#1DB954]/15 hover:bg-red-500/20 border border-[#1DB954]/40 hover:border-red-400/50 text-[#1DB954] hover:text-red-300 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 group"
                >
                  <CheckCircle2 className="w-4 h-4 shrink-0 group-hover:hidden" />
                  <Trash2 className="w-4 h-4 shrink-0 hidden group-hover:block" />
                  <span className="group-hover:hidden">Downloaded</span>
                  <span className="hidden group-hover:inline">Delete Download</span>
                </button>
              ) : (
                <button
                  type="button"
                  disabled={playlist.songs.length === 0 || Boolean(playlistDownloadProgress)}
                  onClick={() => onDownloadPlaylist(playlist)}
                  aria-label={`Download all tracks in ${playlist.name} for offline play`}
                  title="Download full playlist for offline playback"
                  className="min-h-[42px] inline-flex items-center gap-1.5 px-3.5 rounded-full bg-white/10 hover:bg-white/15 text-white text-xs font-semibold transition-colors whitespace-nowrap shrink-0 disabled:opacity-45"
                >
                  <ArrowDownCircle className="w-4 h-4 text-[#1DB954] shrink-0" />
                  <span>Download</span>
                </button>
              )}

              {playlist.isAuto && onRefreshPlaylist ? (
                <button
                  type="button"
                  onClick={() => onRefreshPlaylist(playlist)}
                  disabled={refreshing}
                  aria-label="Regenerate playlist mix"
                  title="Regenerate Mix"
                  className="w-10 h-10 sm:w-11 sm:h-11 rounded-full text-zinc-300 hover:text-white flex items-center justify-center transition-colors disabled:opacity-50 shrink-0"
                >
                  <RefreshCw className={`w-[18px] h-[18px] sm:w-5 sm:h-5 ${refreshing ? 'animate-spin' : ''}`} />
                </button>
              ) : null}

              <button
                type="button"
                disabled={playlist.songs.length === 0}
                onClick={handleCopyTracklist}
                aria-label={copied ? 'Copied tracklist' : 'Copy tracklist'}
                title={copied ? 'Copied Tracklist' : 'Copy Tracklist'}
                className="w-10 h-10 sm:w-11 sm:h-11 rounded-full text-zinc-300 hover:text-white flex items-center justify-center transition-colors disabled:opacity-40 shrink-0"
              >
                {copied ? <Check className="w-[18px] h-[18px] text-[#1DB954]" /> : <Copy className="w-[18px] h-[18px]" />}
              </button>

              <button
                type="button"
                disabled={playlist.songs.length === 0}
                onClick={handleDownloadM3U}
                aria-label="Export M3U playlist"
                title="Export M3U"
                className="w-10 h-10 sm:w-11 sm:h-11 rounded-full text-zinc-300 hover:text-white flex items-center justify-center transition-colors disabled:opacity-40 shrink-0"
              >
                <FileDown className="w-[18px] h-[18px]" />
              </button>

              {isCustom && onDeletePlaylist ? (
                <button
                  type="button"
                  onClick={() => onDeletePlaylist(playlist.id)}
                  aria-label={`Delete playlist ${playlist.name}`}
                  title="Delete playlist"
                  className="w-10 h-10 sm:w-11 sm:h-11 rounded-full text-zinc-300 hover:text-red-400 flex items-center justify-center transition-colors shrink-0"
                >
                  <Trash2 className="w-[18px] h-[18px]" />
                </button>
              ) : null}
            </div>

            <div className="flex items-center gap-1.5 sm:gap-2 order-2 sm:order-1 shrink-0">
              <button
                type="button"
                disabled={playlist.songs.length === 0}
                onClick={() => onPlayPlaylist(playlist, true)}
                aria-label={`Shuffle play ${playlist.name}`}
                title="Shuffle Play"
                className="w-10 h-10 sm:w-11 sm:h-11 rounded-full text-zinc-300 hover:text-white flex items-center justify-center transition-all disabled:opacity-40 sm:order-2"
              >
                <Shuffle className="w-5 h-5 sm:w-6 sm:h-6" />
              </button>

              <button
                type="button"
                disabled={playlist.songs.length === 0}
                onClick={() => onPlayPlaylist(playlist, false)}
                aria-label={isThisPlaylistPlaying ? `Pause ${playlist.name}` : `Play ${playlist.name}`}
                className="w-12 h-12 sm:w-14 sm:h-14 rounded-full bg-[#1DB954] hover:bg-[#1ED760] hover:scale-105 active:scale-95 text-black flex items-center justify-center shadow-xl transition-all disabled:opacity-40 shrink-0 sm:order-1"
              >
                {isThisPlaylistPlaying ? (
                  <Pause className="w-5 h-5 sm:w-6 sm:h-6 fill-current" />
                ) : (
                  <Play className="w-5 h-5 sm:w-6 sm:h-6 fill-current ml-0.5" />
                )}
              </button>
            </div>
          </div>

          <div className="relative w-full sm:w-56">
            <Search className="w-4 h-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <label htmlFor="playlist-inline-filter" className="sr-only">
              Filter songs in this playlist
            </label>
            <input
              id="playlist-inline-filter"
              type="text"
              value={filterQuery}
              onChange={(e) => setFilterQuery(e.target.value)}
              placeholder="Find in playlist"
              className="w-full pl-9 pr-3 py-2.5 sm:py-1.5 rounded-lg bg-white/[0.08] hover:bg-white/[0.12] border border-transparent focus:border-white/25 text-xs text-white placeholder:text-zinc-400 focus:outline-none transition-colors"
            />
          </div>
        </div>

        {/* Live Offline Download Progress Bar */}
        {isDownloadingThis ? (
          <div className="rounded-xl bg-[#1E1E1E] border border-[#1DB954]/30 px-3.5 py-2.5 space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <span className="text-white font-medium truncate pr-2">
                Downloading for offline{playlistDownloadProgress.currentTitle ? ` · ${playlistDownloadProgress.currentTitle}` : '...'}
              </span>
              <span className="text-[#1DB954] font-mono-tabular shrink-0">{dlPercent}%</span>
            </div>
            <div className="h-1.5 w-full rounded-full bg-white/10 overflow-hidden">
              <div
                className="h-full bg-[#1DB954] transition-[width] duration-200"
                style={{ width: `${dlPercent}%` }}
              />
            </div>
          </div>
        ) : null}

        {/* Clean Spotify Track List */}
        <TrackTable
          songs={visibleSongs}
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
          emptyTitle={filterQuery ? `No matches for "${filterQuery}"` : 'This playlist has no songs yet'}
          emptyDescription="Use Search or Spotify Tamil to find songs and tap + to add them here."
        />
      </div>
    </div>
  );
});
