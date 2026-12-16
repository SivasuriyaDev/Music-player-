import { Download, Heart, Play, Plus, Upload } from 'lucide-react';
import { useRef, useState } from 'react';
import type { Playlist, Song } from '../types/music';
import { CoverArt } from './CoverArt';
import { TrackTable } from './TrackTable';

interface LibraryViewProps {
  autoPlaylists: Playlist[];
  customPlaylists: Playlist[];
  likedSongs: Song[];
  recentlyPlayed: Song[];
  savedLinksCount?: number;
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
  onExportAndroidSync?: () => void;
  onImportAndroidSync?: (file: File) => void;
}

export function LibraryView({
  autoPlaylists,
  customPlaylists,
  likedSongs,
  recentlyPlayed,
  savedLinksCount = 0,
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
  onExportAndroidSync,
  onImportAndroidSync,
}: LibraryViewProps) {
  const [filter, setFilter] = useState<'all' | 'spotify' | 'auto' | 'custom' | 'recent'>('all');
  const syncInputRef = useRef<HTMLInputElement | null>(null);

  const combined = [...customPlaylists, ...autoPlaylists];
  const visiblePlaylists = combined.filter((pl) => {
    if (filter === 'spotify') return Boolean(pl.isSpotifyMatched);
    if (filter === 'auto') return pl.isAuto;
    if (filter === 'custom') return !pl.isAuto && !pl.isSpotifyMatched;
    return true;
  });

  return (
    <div className="space-y-5 sm:space-y-6 pb-8 sm:pb-10">
      <input
        ref={syncInputRef}
        type="file"
        accept="application/json,.json"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file && onImportAndroidSync) {
            onImportAndroidSync(file);
          }
          e.target.value = '';
        }}
      />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-white">Your Library</h1>
          <p className="mt-0.5 text-xs sm:text-sm text-zinc-400">
            Saved Tamil playlists, automated mixes, liked songs, and {savedLinksCount > 0 ? `${savedLinksCount} cached playable links` : 'history'}.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {onExportAndroidSync ? (
            <button
              type="button"
              onClick={onExportAndroidSync}
              title="Download saved playable links & playlists as JSON for Android app or backup"
              className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-white/10 hover:bg-white/15 text-white text-xs font-semibold transition-colors whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5 text-[#1DB954]" />
              <span>Export JSON</span>
            </button>
          ) : null}
          {onImportAndroidSync ? (
            <button
              type="button"
              onClick={() => syncInputRef.current?.click()}
              title="Import saved links & playlists from JSON backup"
              className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-white/10 hover:bg-white/15 text-white text-xs font-semibold transition-colors whitespace-nowrap"
            >
              <Upload className="w-3.5 h-3.5 text-[#1DB954]" />
              <span>Import JSON</span>
            </button>
          ) : null}
          <button
            type="button"
            onClick={onOpenAutoBuilder}
            className="min-h-[40px] inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#1DB954] hover:bg-[#1ED760] text-black text-xs font-bold transition-colors whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            <span>New Auto-Mix</span>
          </button>
        </div>
      </div>

      {/* Swipeable Mobile Filter Chips */}
      <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-0.5 -mx-4 px-4 sm:mx-0 sm:px-0">
        {(
          [
            { id: 'all', label: 'All Playlists' },
            { id: 'spotify', label: 'Spotify' },
            { id: 'auto', label: 'Auto-Mixes' },
            { id: 'custom', label: 'Custom' },
            { id: 'recent', label: 'Recent' },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setFilter(tab.id)}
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

      {filter === 'recent' ? (
        <TrackTable
          songs={recentlyPlayed}
          currentSongId={currentSongId}
          isPlaying={isPlaying}
          likedSongIds={likedSongIds}
          onPlaySong={onPlaySong}
          onToggleLike={onToggleLike}
          onRequestAddToPlaylist={onRequestAddToPlaylist}
          emptyTitle="No listening history yet"
          emptyDescription="Play any Tamil song from Home or Spotify Playlists to build your history."
        />
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3 sm:gap-4">
          {/* Liked Songs Hero Tile */}
          {filter === 'all' ? (
            <button
              type="button"
              onClick={onOpenLiked}
              className="col-span-2 rounded-xl bg-gradient-to-br from-emerald-600/80 to-teal-950 border border-white/15 p-4 sm:p-5 text-left flex flex-col justify-between min-h-[150px] sm:min-h-[190px] hover:border-white/30 transition-colors"
            >
              <div className="w-10 h-10 rounded-full bg-white/15 flex items-center justify-center">
                <Heart className="w-5 h-5 text-white fill-white" />
              </div>
              <div>
                <p className="font-display text-lg sm:text-xl font-bold text-white">Liked Tamil Songs</p>
                <p className="text-xs text-emerald-100/80 mt-0.5 font-mono-tabular">
                  {likedSongs.length} saved Tamil tracks
                </p>
              </div>
            </button>
          ) : null}

          {visiblePlaylists.map((pl) => (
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
          ))}
        </div>
      )}
    </div>
  );
}
