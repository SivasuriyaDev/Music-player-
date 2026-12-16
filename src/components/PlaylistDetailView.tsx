import {
  Check,
  Copy,
  Download,
  HardDriveUpload,
  Pause,
  Play,
  PlugZap,
  RefreshCw,
  Search,
  Shuffle,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { useState } from 'react';
import type { Playlist, Song } from '../types/music';
import {
  formatTotalPlaylistDuration,
  generateM3UPlaylist,
  generateSpotifyCopyText,
} from '../utils/tamilPlaylistEngine';
import { CoverArt } from './CoverArt';
import { TrackTable } from './TrackTable';

interface PlaylistDetailViewProps {
  playlist: Playlist;
  isCustom: boolean;
  currentSongId?: string | null;
  isPlaying: boolean;
  likedSongIds: Set<string>;
  onPlayPlaylist: (playlist: Playlist, shuffle?: boolean) => void;
  onPlaySong: (song: Song, queue: Song[]) => void;
  onToggleLike: (song: Song) => void;
  onRequestAddToPlaylist: (song: Song) => void;
  onAttachLocalFile: (song?: Song) => void;
  onSelectArtist?: (artistName: string) => void;
  onDeletePlaylist?: (playlistId: string) => void;
  onRefreshPlaylist?: (playlist: Playlist) => void;
  onSyncConnector?: (playlistId: string) => void;
  onMakeAllPlayable?: (playlist: Playlist) => void;
  refreshing?: boolean;
  syncingConnector?: boolean;
  makingPlayable?: boolean;
}

export function PlaylistDetailView({
  playlist,
  isCustom,
  currentSongId,
  isPlaying,
  likedSongIds,
  onPlayPlaylist,
  onPlaySong,
  onToggleLike,
  onRequestAddToPlaylist,
  onAttachLocalFile,
  onSelectArtist,
  onDeletePlaylist,
  onRefreshPlaylist,
  onSyncConnector,
  onMakeAllPlayable,
  refreshing = false,
  syncingConnector = false,
  makingPlayable = false,
}: PlaylistDetailViewProps) {
  const [copied, setCopied] = useState(false);
  const [filterQuery, setFilterQuery] = useState('');

  const visibleSongs = filterQuery.trim()
    ? playlist.songs.filter((s) =>
        `${s.title} ${s.artist} ${s.album} ${s.composer}`
          .toLowerCase()
          .includes(filterQuery.trim().toLowerCase())
      )
    : playlist.songs;

  const localMatchedCount = playlist.songs.filter((s) => Boolean(s.streamUrl)).length;
  const isThisPlaylistPlaying =
    isPlaying && Boolean(currentSongId) && playlist.songs.some((s) => s.id === currentSongId);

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

  return (
    <div className="-mx-4 sm:-mx-6 -mt-4 sm:-mt-6 pb-8 sm:pb-10">
      {/* Spotify Android Centered Artwork / Desktop Side-by-Side Gradient Hero */}
      <header
        className="px-4 sm:px-6 pt-5 sm:pt-8 pb-5 sm:pb-6 flex flex-col sm:flex-row sm:items-end gap-5 sm:gap-6"
        style={{
          background: `linear-gradient(180deg, ${playlist.accentColor}66 0%, ${playlist.accentColor}26 65%, rgba(18,18,18,0.95) 100%)`,
        }}
      >
        <CoverArt
          src={playlist.coverUrl || playlist.songs.find((s) => s.imageUrl)?.imageUrl}
          alt={playlist.name}
          accentColor={playlist.accentColor}
          className="w-48 h-48 sm:w-52 sm:h-52 mx-auto sm:mx-0 rounded-lg shadow-[0_12px_40px_rgba(0,0,0,0.65)] shrink-0"
        />
        <div className="flex-1 min-w-0">
          <p className="hidden sm:block text-xs font-medium text-white/90">
            {playlist.isSpotifyMatched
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
            {localMatchedCount > 0 || playlist.songs.length > 0 ? (
              <>
                <span aria-hidden="true" className="text-white/60">·</span>
                <span className="text-[#1DB954] font-semibold font-mono-tabular">
                  {makingPlayable
                    ? `Resolving (${localMatchedCount}/${playlist.songs.length} ready)...`
                    : `${localMatchedCount}/${playlist.songs.length} playable`}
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
            <div className="flex items-center gap-0.5 sm:gap-1.5 order-1 sm:order-2 min-w-0 flex-wrap">
              <button
                type="button"
                onClick={() => onAttachLocalFile()}
                aria-label="Match local 320kbps MP3 files"
                title="Load Local 320kbps MP3s"
                className="min-h-[44px] inline-flex items-center gap-1.5 px-2.5 sm:px-3 rounded-full bg-white/10 hover:bg-white/15 text-white text-xs font-semibold transition-colors whitespace-nowrap shrink-0"
              >
                <HardDriveUpload className="w-4 h-4 text-[#1DB954] shrink-0" />
                <span className="hidden xs:inline sm:inline">Match Local</span>
                <span className="sm:hidden">Local</span>
              </button>

              {onMakeAllPlayable && playlist.songs.length > 0 ? (
                <button
                  type="button"
                  disabled={makingPlayable}
                  onClick={() => onMakeAllPlayable(playlist)}
                  aria-label="Make all songs in this playlist playable using JioSaavnPy, GaanaPy, and local sources"
                  title="Resolve full-length JioSaavnPy & GaanaPy 320kbps audio for every track in this playlist"
                  className="min-h-[44px] inline-flex items-center gap-1.5 px-3 rounded-full bg-[#1DB954] hover:bg-[#1ED760] text-black text-xs font-bold transition-colors whitespace-nowrap shrink-0 disabled:opacity-60"
                >
                  <Sparkles className={`w-4 h-4 shrink-0 ${makingPlayable ? 'animate-spin' : ''}`} />
                  <span>{makingPlayable ? 'Making Playable...' : 'Make All Playable'}</span>
                </button>
              ) : null}

              {onSyncConnector ? (
                <button
                  type="button"
                  disabled={syncingConnector}
                  onClick={() => onSyncConnector(playlist.id)}
                  aria-label="Find, verify, and sync audio download links for this playlist"
                  title="Find audio download links across all enabled Scraper Studio sources, verify them, and sync playable songs"
                  className="min-h-[44px] inline-flex items-center gap-1.5 px-2.5 sm:px-3 rounded-full bg-[#1DB954]/20 hover:bg-[#1DB954]/30 border border-[#1DB954]/40 text-white text-xs font-semibold transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
                >
                  <PlugZap className={`w-4 h-4 text-[#1DB954] shrink-0 ${syncingConnector ? 'animate-pulse' : ''}`} />
                  <span>{syncingConnector ? 'Verifying & Syncing...' : 'Find, Verify & Sync'}</span>
                </button>
              ) : null}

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
                <Download className="w-[18px] h-[18px]" />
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

        {/* Clean Spotify Track List */}
        <TrackTable
          songs={visibleSongs}
          currentSongId={currentSongId}
          isPlaying={isPlaying}
          likedSongIds={likedSongIds}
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
}
