import {
  ArrowDownCircle,
  CheckCircle2,
  ChevronRight,
  Heart,
  ListMusic,
  Loader2,
  Pause,
  Play,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
  X,
} from 'lucide-react';
import { memo, useState } from 'react';
import type { PlayingPlaylistContext, RepeatMode, Song } from '../types/music';
import { formatDuration } from '../utils/tamilPlaylistEngine';
import { CoverArt } from './CoverArt';

interface RightPanelProps {
  open: boolean;
  currentSong: Song | null;
  isPlaying: boolean;
  isResolving?: boolean;
  isShuffle?: boolean;
  repeatMode?: RepeatMode;
  isDownloaded: boolean;
  isDownloading: boolean;
  queue: Song[];
  recentlyPlayed: Song[];
  likedSongIds: Set<string>;
  playingPlaylist?: PlayingPlaylistContext | null;
  onClose: () => void;
  onTogglePlay?: () => void;
  onNext?: () => void;
  onPrev?: () => void;
  onToggleShuffle?: () => void;
  onCycleRepeat?: () => void;
  onPlaySong: (song: Song, queue: Song[]) => void;
  onToggleLike: (song: Song) => void;
  onDownloadSong: (song: Song) => void;
  onDeleteOfflineSong: (song: Song) => void;
  onSelectArtist: (artistName: string) => void;
  onOpenPlayingPlaylist?: () => void;
}

export const RightPanel = memo(function RightPanel({
  open,
  currentSong,
  isPlaying,
  isResolving = false,
  isShuffle = false,
  repeatMode = 'off',
  isDownloaded,
  isDownloading,
  queue,
  recentlyPlayed,
  likedSongIds,
  playingPlaylist,
  onClose,
  onTogglePlay,
  onNext,
  onPrev,
  onToggleShuffle,
  onCycleRepeat,
  onPlaySong,
  onToggleLike,
  onDownloadSong,
  onDeleteOfflineSong,
  onSelectArtist,
  onOpenPlayingPlaylist,
}: RightPanelProps) {
  const [tab, setTab] = useState<'now' | 'queue' | 'recent'>('now');

  if (!open) return null;

  const currentIdx = currentSong ? queue.findIndex((s) => s.id === currentSong.id) : -1;
  const upNext = currentIdx >= 0 ? queue.slice(currentIdx + 1, currentIdx + 20) : queue.slice(0, 20);
  const nextSong = upNext[0] ?? null;
  const primaryComposer =
    currentSong?.composer.split(',')[0]?.trim() || currentSong?.artist.split(',')[0]?.trim() || '';

  return (
    <aside
      aria-label="Now Playing and Queue"
      className="hidden xl:flex flex-col w-[320px] shrink-0 h-full bg-[#121212] lg:rounded-lg overflow-hidden"
    >
      {/* Panel Header */}
      <div className="px-4 py-3.5 flex items-center justify-between gap-2 shrink-0">
        {tab === 'now' ? (
          playingPlaylist && onOpenPlayingPlaylist ? (
            <button
              type="button"
              onClick={onOpenPlayingPlaylist}
              title={`Open playlist ${playingPlaylist.name}`}
              className="inline-flex items-center gap-1 min-w-0 text-sm font-bold text-white hover:text-[#1DB954] transition-colors"
            >
              <span className="truncate">{playingPlaylist.name}</span>
              <ChevronRight className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
            </button>
          ) : (
            <p className="text-sm font-bold text-white truncate">
              {currentSong ? currentSong.album : 'Now Playing'}
            </p>
          )
        ) : (
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setTab('queue')}
              className={`px-2.5 py-1 rounded-full text-xs font-semibold transition-colors ${
                tab === 'queue' ? 'bg-white text-black' : 'bg-white/10 text-zinc-300 hover:text-white'
              }`}
            >
              Queue
            </button>
            <button
              type="button"
              onClick={() => setTab('recent')}
              className={`px-2.5 py-1 rounded-full text-xs font-semibold transition-colors ${
                tab === 'recent' ? 'bg-white text-black' : 'bg-white/10 text-zinc-300 hover:text-white'
              }`}
            >
              Recent
            </button>
          </div>
        )}

        <div className="flex items-center gap-1 shrink-0">
          {tab === 'now' ? (
            <button
              type="button"
              onClick={() => setTab('queue')}
              aria-label="Open queue tab"
              title="Queue"
              className="p-1.5 rounded-full text-zinc-400 hover:text-white hover:bg-white/10 transition-colors"
            >
              <ListMusic className="w-4 h-4" />
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setTab('now')}
              className="px-2 py-1 text-xs font-semibold text-zinc-400 hover:text-white"
            >
              Now Playing
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Now Playing panel"
            className="p-1.5 rounded-full text-zinc-400 hover:text-white hover:bg-white/10 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Body */}
      <div className="flex-1 overflow-y-auto px-4 pb-44 space-y-4">
        {tab === 'now' ? (
          currentSong ? (
            <>
              <CoverArt
                src={currentSong.imageUrl}
                alt={currentSong.title}
                className="w-full aspect-square rounded-lg shadow-xl"
              />

              <div className="flex items-center justify-between gap-2 pt-1">
                <div className="min-w-0 flex-1">
                  <p className="font-display text-xl font-bold text-white truncate">
                    {currentSong.title}
                  </p>
                  <button
                    type="button"
                    onClick={() => primaryComposer && onSelectArtist(primaryComposer)}
                    className="text-sm text-zinc-400 hover:text-white hover:underline truncate block text-left mt-0.5"
                  >
                    {currentSong.artist}
                  </button>
                </div>
                <button
                  type="button"
                  disabled={isDownloading}
                  onClick={() =>
                    isDownloaded ? onDeleteOfflineSong(currentSong) : onDownloadSong(currentSong)
                  }
                  aria-label={isDownloaded ? 'Delete offline download' : 'Download track offline'}
                  title={isDownloaded ? 'Downloaded offline (click to delete)' : 'Download offline'}
                  className={`p-1.5 rounded-full shrink-0 transition-colors ${
                    isDownloaded ? 'text-[#1DB954]' : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  {isDownloading ? (
                    <Loader2 className="w-5 h-5 animate-spin text-[#1DB954]" />
                  ) : isDownloaded ? (
                    <CheckCircle2 className="w-5 h-5" />
                  ) : (
                    <ArrowDownCircle className="w-5 h-5" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => onToggleLike(currentSong)}
                  aria-label={likedSongIds.has(currentSong.id) ? 'Unlike track' : 'Like track'}
                  className={`p-1.5 rounded-full shrink-0 transition-colors ${
                    likedSongIds.has(currentSong.id)
                      ? 'text-[#1DB954]'
                      : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  <Heart
                    className={`w-5 h-5 ${likedSongIds.has(currentSong.id) ? 'fill-[#1DB954]' : ''}`}
                  />
                </button>
              </div>

              {/* Transport Controls in Now Playing Panel */}
              <div className="rounded-lg bg-[#242424] px-3 py-2.5 flex items-center justify-between gap-1">
                <button
                  type="button"
                  onClick={onToggleShuffle}
                  aria-label={isShuffle ? 'Disable shuffle' : 'Enable shuffle'}
                  aria-pressed={isShuffle}
                  title={isShuffle ? 'Shuffle On' : 'Shuffle Off'}
                  className={`relative p-2 rounded-full transition-colors ${
                    isShuffle ? 'text-[#1DB954]' : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  <Shuffle className="w-4 h-4" />
                  {isShuffle ? (
                    <span
                      aria-hidden="true"
                      className="absolute bottom-0.5 left-1/2 -translate-x-1/2 w-1 h-1 rounded-full bg-[#1DB954]"
                    />
                  ) : null}
                </button>

                <button
                  type="button"
                  onClick={onPrev}
                  aria-label="Previous song"
                  title="Previous"
                  className="p-2 rounded-full text-zinc-200 hover:text-white transition-colors"
                >
                  <SkipBack className="w-4 h-4 fill-current" />
                </button>

                <button
                  type="button"
                  onClick={onTogglePlay}
                  aria-label={isResolving ? 'Loading song' : isPlaying ? 'Pause' : 'Play'}
                  className="w-9 h-9 rounded-full bg-white hover:scale-105 active:scale-95 text-black flex items-center justify-center transition-transform"
                >
                  {isResolving ? (
                    <Loader2 className="w-4 h-4 animate-spin text-black" />
                  ) : isPlaying ? (
                    <Pause className="w-4 h-4 fill-current" />
                  ) : (
                    <Play className="w-4 h-4 fill-current ml-0.5" />
                  )}
                </button>

                <button
                  type="button"
                  onClick={onNext}
                  aria-label="Next song"
                  title="Next"
                  className="p-2 rounded-full text-zinc-200 hover:text-white transition-colors"
                >
                  <SkipForward className="w-4 h-4 fill-current" />
                </button>

                <button
                  type="button"
                  onClick={onCycleRepeat}
                  aria-label={
                    repeatMode === 'off'
                      ? 'Enable repeat'
                      : repeatMode === 'all'
                        ? 'Repeat one song'
                        : 'Disable repeat'
                  }
                  aria-pressed={repeatMode !== 'off'}
                  title={
                    repeatMode === 'off'
                      ? 'Repeat Off'
                      : repeatMode === 'all'
                        ? 'Repeat All'
                        : 'Repeat One'
                  }
                  className={`relative p-2 rounded-full transition-colors ${
                    repeatMode !== 'off' ? 'text-[#1DB954]' : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  {repeatMode === 'one' ? (
                    <Repeat1 className="w-4 h-4" />
                  ) : (
                    <Repeat className="w-4 h-4" />
                  )}
                  {repeatMode !== 'off' ? (
                    <span
                      aria-hidden="true"
                      className="absolute bottom-0.5 left-1/2 -translate-x-1/2 w-1 h-1 rounded-full bg-[#1DB954]"
                    />
                  ) : null}
                </button>
              </div>

              {/* Credits Card */}
              <div className="rounded-lg bg-[#242424] p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-sm font-bold text-white">Credits</p>
                  {isDownloaded ? (
                    <span className="text-xs font-semibold text-[#1DB954]">Offline Ready</span>
                  ) : null}
                </div>

                <div className="space-y-2.5 text-sm">
                  <div>
                    <button
                      type="button"
                      onClick={() => primaryComposer && onSelectArtist(primaryComposer)}
                      className="text-sm font-semibold text-white hover:underline truncate block text-left"
                    >
                      {currentSong.composer}
                    </button>
                    <p className="text-xs text-zinc-400">Music Director</p>
                  </div>

                  <div>
                    <p className="text-sm font-semibold text-white truncate">{currentSong.album}</p>
                    <p className="text-xs text-zinc-400">
                      Album {currentSong.year ? `· ${currentSong.year}` : ''}
                    </p>
                  </div>
                </div>
              </div>

              {/* Next In Queue Card */}
              {nextSong ? (
                <div className="rounded-lg bg-[#242424] p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <p className="text-sm font-bold text-white">Next in queue</p>
                    <button
                      type="button"
                      onClick={() => setTab('queue')}
                      className="text-xs font-bold text-zinc-400 hover:text-white hover:underline"
                    >
                      Open queue
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={() => onPlaySong(nextSong, queue)}
                    className="group w-full flex items-center gap-3 p-1.5 -mx-1.5 rounded-md hover:bg-white/10 text-left transition-colors"
                  >
                    <div className="relative shrink-0">
                      <CoverArt src={nextSong.imageUrl} alt={nextSong.title} className="w-11 h-11 rounded" />
                      <Play className="w-4 h-4 text-white fill-white absolute inset-0 m-auto opacity-0 group-hover:opacity-100" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium text-white truncate">{nextSong.title}</p>
                      <p className="text-xs text-zinc-400 truncate">{nextSong.artist}</p>
                    </div>
                  </button>
                </div>
              ) : null}
            </>
          ) : (
            <div className="py-12 text-center text-sm text-zinc-400">
              Select any Tamil track to view artwork, credits, and queue.
            </div>
          )
        ) : null}

        {tab === 'queue' ? (
          <div className="space-y-2">
            {currentSong ? (
              <div className="mb-3">
                <p className="text-xs font-bold text-zinc-400 mb-1.5">Now playing</p>
                <div className="flex items-center gap-3 p-2 rounded-md bg-white/[0.08]">
                  <CoverArt src={currentSong.imageUrl} alt={currentSong.title} className="w-10 h-10 rounded" />
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium text-[#1DB954] truncate">{currentSong.title}</p>
                    <p className="text-xs text-zinc-400 truncate">{currentSong.artist}</p>
                  </div>
                </div>
              </div>
            ) : null}

            <p className="text-xs font-bold text-zinc-400">Next up ({upNext.length})</p>
            {upNext.length === 0 ? (
              <p className="text-xs text-zinc-500 py-8 text-center">
                Queue is empty. Play any playlist to load tracks.
              </p>
            ) : (
              upNext.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => onPlaySong(s, queue)}
                  className="group w-full flex items-center gap-2.5 p-1.5 rounded-md hover:bg-white/[0.07] text-left transition-colors"
                >
                  <div className="relative shrink-0">
                    <CoverArt src={s.imageUrl} alt={s.title} className="w-10 h-10 rounded" />
                    <Play className="w-3.5 h-3.5 text-white fill-white absolute inset-0 m-auto opacity-0 group-hover:opacity-100" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium text-white truncate">{s.title}</p>
                    <p className="text-xs text-zinc-400 truncate">{s.artist}</p>
                  </div>
                  <span className="text-xs text-zinc-400 font-mono-tabular">
                    {formatDuration(s.durationSec)}
                  </span>
                </button>
              ))
            )}
          </div>
        ) : null}

        {tab === 'recent' ? (
          <div className="space-y-1.5">
            <p className="text-xs font-bold text-zinc-400 mb-2">Recently played</p>
            {recentlyPlayed.length === 0 ? (
              <p className="text-xs text-zinc-500 py-8 text-center">
                Songs you play will appear here for quick replay.
              </p>
            ) : (
              recentlyPlayed.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => onPlaySong(s, recentlyPlayed)}
                  className="w-full flex items-center gap-2.5 p-1.5 rounded-md hover:bg-white/[0.07] text-left transition-colors"
                >
                  <CoverArt src={s.imageUrl} alt={s.title} className="w-10 h-10 rounded" />
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium text-white truncate">{s.title}</p>
                    <p className="text-xs text-zinc-400 truncate">{s.artist}</p>
                  </div>
                  <span className="text-xs text-zinc-400 font-mono-tabular">
                    {formatDuration(s.durationSec)}
                  </span>
                </button>
              ))
            )}
          </div>
        ) : null}
      </div>
    </aside>
  );
});
