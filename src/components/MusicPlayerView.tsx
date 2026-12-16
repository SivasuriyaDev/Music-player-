import {
  Disc3,
  HardDriveUpload,
  Heart,
  ListPlus,
  Loader2,
  Maximize2,
  Pause,
  Play,
  PlugZap,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { useState } from 'react';
import type { RepeatMode, Song } from '../types/music';
import { formatDuration } from '../utils/tamilPlaylistEngine';
import { CoverArt } from './CoverArt';

interface MusicPlayerViewProps {
  currentSong: Song | null;
  isPlaying: boolean;
  isResolving?: boolean;
  isShuffle: boolean;
  repeatMode: RepeatMode;
  isLiked: boolean;
  currentTime: number;
  duration: number;
  volume: number;
  muted: boolean;
  audioError: string | null;
  queue: Song[];
  recentlyPlayed: Song[];
  likedSongIds: Set<string>;
  onTogglePlay: () => void;
  onNext: () => void;
  onPrev: () => void;
  onToggleShuffle: () => void;
  onCycleRepeat: () => void;
  onToggleLike: (song: Song) => void;
  onSeek: (seconds: number) => void;
  onChangeVolume: (volume: number) => void;
  onToggleMute: () => void;
  onRequestAddToPlaylist: (song: Song) => void;
  onSelectArtist: (artistName: string) => void;
  onPlaySong: (song: Song, queue: Song[]) => void;
  onOpenFullScreen: () => void;
  onBrowseHome: () => void;
  onAttachLocalFile: (song?: Song) => void;
  onScrapeSong?: (song: Song) => void;
  onOpenScraperStudio?: () => void;
}

export function MusicPlayerView({
  currentSong,
  isPlaying,
  isResolving = false,
  isShuffle,
  repeatMode,
  isLiked,
  currentTime,
  duration,
  volume,
  muted,
  audioError,
  queue,
  recentlyPlayed,
  likedSongIds,
  onTogglePlay,
  onNext,
  onPrev,
  onToggleShuffle,
  onCycleRepeat,
  onToggleLike,
  onSeek,
  onChangeVolume,
  onToggleMute,
  onRequestAddToPlaylist,
  onSelectArtist,
  onPlaySong,
  onOpenFullScreen,
  onBrowseHome,
  onAttachLocalFile,
  onScrapeSong,
  onOpenScraperStudio,
}: MusicPlayerViewProps) {
  const [queueTab, setQueueTab] = useState<'queue' | 'recent'>('queue');

  if (!currentSong) {
    return (
      <div className="min-h-[65vh] flex flex-col items-center justify-center text-center px-4 pb-12">
        <div className="w-20 h-20 rounded-full bg-[#242424] flex items-center justify-center mb-5">
          <Disc3 className="w-10 h-10 text-[#1DB954]" />
        </div>
        <h1 className="font-display text-2xl sm:text-3xl font-bold text-white">
          Now Playing
        </h1>
        <p className="mt-2 text-sm text-zinc-400 max-w-md">
          Select any Tamil song, Spotify playlist, or local 320 kbps audio file to open the Now Playing stage and live queue.
        </p>
        <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
          <button
            type="button"
            onClick={onBrowseHome}
            className="min-h-[44px] px-6 py-2.5 rounded-full bg-white hover:scale-105 text-black text-sm font-bold transition-transform"
          >
            Browse Home
          </button>
          <button
            type="button"
            onClick={() => onAttachLocalFile()}
            className="min-h-[44px] inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-[#1DB954] hover:bg-[#1ED760] text-black text-sm font-bold transition-colors"
          >
            <HardDriveUpload className="w-4 h-4" />
            <span>Load Local 320kbps MP3</span>
          </button>
        </div>
      </div>
    );
  }

  const hasAudio = Boolean(currentSong.streamUrl);
  const effectiveDuration = duration > 0 ? duration : currentSong.durationSec || 0;
  const progressPct = effectiveDuration > 0 ? Math.min(100, (currentTime / effectiveDuration) * 100) : 0;

  const currentIdx = queue.findIndex((s) => s.id === currentSong.id);
  const upNextSongs =
    currentIdx >= 0
      ? [...queue.slice(currentIdx + 1), ...queue.slice(0, currentIdx)]
      : queue.filter((s) => s.id !== currentSong.id);

  const displayList = queueTab === 'queue' ? upNextSongs : recentlyPlayed;

  const repeatLabel =
    repeatMode === 'off'
      ? 'Repeat off — tap to repeat playlist'
      : repeatMode === 'all'
      ? 'Repeat all — tap to repeat single track'
      : 'Repeat one — tap to turn repeat off';

  return (
    <div className="pb-6 sm:pb-10 space-y-5 sm:space-y-6">
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 sm:gap-6 items-start">
        {/* Android & Desktop Spotify Now Playing Stage */}
        <section
          aria-label="Music player stage"
          className="xl:col-span-7 relative overflow-hidden rounded-2xl bg-[#181818] px-4 py-5 sm:p-8"
        >
          {currentSong.imageUrl ? (
            <img
              key={currentSong.imageUrl}
              src={currentSong.imageUrl}
              alt=""
              aria-hidden="true"
              referrerPolicy="no-referrer"
              onError={(e) => {
                e.currentTarget.style.display = 'none';
              }}
              className="absolute inset-0 w-full h-full object-cover opacity-30 blur-3xl scale-110 pointer-events-none"
            />
          ) : null}
          <div className="absolute inset-0 bg-gradient-to-b from-black/40 via-[#121212]/80 to-[#121212] pointer-events-none" />

          <div className="relative z-10 flex flex-col items-center text-center max-w-md mx-auto">
            {/* Context Header */}
            <div className="w-full flex items-center justify-between gap-3 mb-5">
              <div className="text-left min-w-0">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                  {hasAudio ? 'Playing Full Track' : isResolving ? 'Loading Full Song...' : 'Ready To Play'}
                </p>
                <p className="text-sm font-bold text-white truncate">{currentSong.album}</p>
              </div>
              <button
                type="button"
                onClick={onOpenFullScreen}
                aria-label="Open full screen player"
                title="Full screen"
                className="w-11 h-11 rounded-full bg-white/10 hover:bg-white/20 text-white flex items-center justify-center transition-colors shrink-0"
              >
                <Maximize2 className="w-4 h-4" />
              </button>
            </div>

            {/* Album Artwork */}
            <CoverArt
              src={currentSong.imageUrl}
              alt={`${currentSong.title} album artwork`}
              className="w-64 h-64 sm:w-72 sm:h-72 rounded-xl shadow-[0_24px_64px_rgba(0,0,0,0.75)]"
            />

            {/* Song Metadata + Like & Add */}
            <div className="mt-6 w-full flex items-center justify-between gap-3 text-left">
              <div className="min-w-0 flex-1">
                <h1 className="font-display text-xl sm:text-3xl font-bold text-white tracking-tight truncate">
                  {currentSong.title}
                </h1>
                <button
                  type="button"
                  onClick={() =>
                    onSelectArtist(
                      currentSong.composer.split(',')[0]?.trim() ||
                        currentSong.artist.split(',')[0]?.trim() ||
                        currentSong.artist
                    )
                  }
                  className="mt-0.5 block text-sm font-medium text-zinc-300 hover:text-white hover:underline text-left truncate max-w-full"
                >
                  {currentSong.artist}
                </button>
              </div>

              <div className="flex items-center shrink-0">
                <button
                  type="button"
                  onClick={() => onToggleLike(currentSong)}
                  aria-label={isLiked ? `Unlike ${currentSong.title}` : `Like ${currentSong.title}`}
                  aria-pressed={isLiked}
                  className={`w-11 h-11 rounded-full flex items-center justify-center transition-colors ${
                    isLiked ? 'text-[#1DB954]' : 'text-zinc-300 hover:text-white'
                  }`}
                >
                  <Heart className={`w-5 h-5 ${isLiked ? 'fill-[#1DB954]' : ''}`} />
                </button>
                <button
                  type="button"
                  onClick={() => onRequestAddToPlaylist(currentSong)}
                  aria-label={`Add ${currentSong.title} to playlist`}
                  title="Add to playlist"
                  className="w-11 h-11 rounded-full text-zinc-300 hover:text-white flex items-center justify-center transition-colors"
                >
                  <ListPlus className="w-5 h-5" />
                </button>
              </div>
            </div>

            {audioError ? (
              <p className="mt-3 w-full text-left text-xs text-amber-400">{audioError}</p>
            ) : null}

            {/* Interactive Seek Scrubber */}
            <div className="mt-5 w-full space-y-2">
              <input
                type="range"
                aria-label="Seek song position"
                min={0}
                max={effectiveDuration || 100}
                disabled={!hasAudio}
                value={hasAudio ? Math.min(currentTime, effectiveDuration || 100) : 0}
                onChange={(e) => onSeek(Number(e.target.value))}
                className="player-slider w-full h-1.5 rounded-full disabled:opacity-45"
                style={{
                  background: `linear-gradient(to right, #1DB954 ${hasAudio ? progressPct : 0}%, rgba(255,255,255,0.25) ${hasAudio ? progressPct : 0}%)`,
                }}
              />
              <div className="flex items-center justify-between text-xs text-zinc-400 font-mono-tabular">
                <span>{formatDuration(hasAudio ? currentTime : 0)}</span>
                <span>{formatDuration(effectiveDuration)}</span>
              </div>
            </div>

            {/* Transport Controls (Touch-Friendly >= 44px) */}
            <div className="mt-3 w-full flex items-center justify-between max-w-xs">
              <button
                type="button"
                onClick={onToggleShuffle}
                aria-label={isShuffle ? 'Disable shuffle' : 'Enable shuffle'}
                aria-pressed={isShuffle}
                className={`relative w-11 h-11 rounded-full flex items-center justify-center transition-colors ${
                  isShuffle ? 'text-[#1DB954]' : 'text-zinc-400 hover:text-white'
                }`}
              >
                <Shuffle className="w-5 h-5" />
                {isShuffle ? (
                  <span
                    aria-hidden="true"
                    className="absolute bottom-1 left-1/2 -translate-x-1/2 w-1 h-1 rounded-full bg-[#1DB954]"
                  />
                ) : null}
              </button>

              <button
                type="button"
                onClick={onPrev}
                aria-label="Previous song"
                className="w-11 h-11 rounded-full text-zinc-200 hover:text-white flex items-center justify-center transition-colors"
              >
                <SkipBack className="w-6 h-6 fill-current" />
              </button>

              <button
                type="button"
                onClick={onTogglePlay}
                aria-label={isResolving ? 'Loading full song' : isPlaying ? 'Pause' : 'Play'}
                className="w-16 h-16 rounded-full bg-white hover:scale-105 active:scale-95 text-black flex items-center justify-center shadow-xl transition-transform"
              >
                {isResolving ? (
                  <Loader2 className="w-7 h-7 animate-spin text-black" />
                ) : hasAudio && isPlaying ? (
                  <Pause className="w-7 h-7 fill-current" />
                ) : (
                  <Play className="w-7 h-7 fill-current ml-0.5" />
                )}
              </button>

              <button
                type="button"
                onClick={onNext}
                aria-label="Next song"
                className="w-11 h-11 rounded-full text-zinc-200 hover:text-white flex items-center justify-center transition-colors"
              >
                <SkipForward className="w-6 h-6 fill-current" />
              </button>

              <button
                type="button"
                onClick={onCycleRepeat}
                aria-label={repeatLabel}
                aria-pressed={repeatMode !== 'off'}
                className={`relative w-11 h-11 rounded-full flex items-center justify-center transition-colors ${
                  repeatMode !== 'off' ? 'text-[#1DB954]' : 'text-zinc-400 hover:text-white'
                }`}
              >
                {repeatMode === 'one' ? (
                  <Repeat1 className="w-5 h-5" />
                ) : (
                  <Repeat className="w-5 h-5" />
                )}
                {repeatMode !== 'off' ? (
                  <span
                    aria-hidden="true"
                    className="absolute bottom-1 left-1/2 -translate-x-1/2 w-1 h-1 rounded-full bg-[#1DB954]"
                  />
                ) : null}
              </button>
            </div>

            {/* Multi-Source Scraper & Local Audio Bar */}
            {!hasAudio ? (
              <div className="mt-5 w-full rounded-xl bg-white/[0.06] border border-white/[0.08] p-3.5 space-y-2.5 text-left">
                <p className="text-xs text-zinc-300 leading-relaxed">
                  Fetch JioSaavnPy &amp; GaanaPy 320 kbps audio or search enabled Scraper Studio connectors, or attach your local 320 kbps MP3/FLAC file.
                </p>
                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                  {onScrapeSong ? (
                    <button
                      type="button"
                      onClick={() => onScrapeSong(currentSong)}
                      className="min-h-[42px] flex-1 inline-flex items-center justify-center gap-2 px-4 py-2 rounded-full bg-[#1DB954] hover:bg-[#1ED760] text-black text-xs font-bold transition-colors"
                    >
                      <PlugZap className="w-4 h-4 shrink-0" />
                      <span>Search Multi-Source</span>
                    </button>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => onAttachLocalFile(currentSong)}
                    className="min-h-[42px] inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-full bg-white/10 hover:bg-white/15 text-white text-xs font-semibold transition-colors"
                  >
                    <HardDriveUpload className="w-3.5 h-3.5" />
                    <span>Load Local MP3</span>
                  </button>
                  {onOpenScraperStudio ? (
                    <button
                      type="button"
                      onClick={onOpenScraperStudio}
                      className="min-h-[42px] inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-full bg-white/10 hover:bg-white/15 text-white text-xs font-semibold transition-colors"
                    >
                      <SlidersHorizontal className="w-3.5 h-3.5" />
                      <span>Scraper Studio</span>
                    </button>
                  ) : null}
                </div>
              </div>
            ) : (
              <div className="mt-6 pt-4 w-full flex items-center justify-between gap-4 border-t border-white/[0.06]">
                <div className="hidden sm:flex items-center gap-2">
                  <button
                    type="button"
                    onClick={onToggleMute}
                    aria-label={muted ? 'Unmute audio' : 'Mute audio'}
                    className="p-1.5 text-zinc-400 hover:text-white"
                  >
                    {muted || volume === 0 ? (
                      <VolumeX className="w-4 h-4" />
                    ) : (
                      <Volume2 className="w-4 h-4" />
                    )}
                  </button>
                  <input
                    type="range"
                    aria-label="Player page volume"
                    min={0}
                    max={1}
                    step={0.02}
                    value={muted ? 0 : volume}
                    onChange={(e) => onChangeVolume(Number(e.target.value))}
                    className="player-slider w-28 h-1 rounded-full"
                    style={{
                      background: `linear-gradient(to right, #ffffff ${(muted ? 0 : volume) * 100}%, rgba(255,255,255,0.25) ${(muted ? 0 : volume) * 100}%)`,
                    }}
                  />
                </div>

                <span className="text-xs text-[#1DB954] font-semibold font-mono-tabular">
                  {currentSong.bitrateLabel
                    ? `${currentSong.sourceLabel} · ${currentSong.bitrateLabel}`
                    : currentSong.sourceLabel}
                </span>

                {onOpenScraperStudio ? (
                  <button
                    type="button"
                    onClick={onOpenScraperStudio}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-zinc-300 hover:text-white"
                  >
                    <SlidersHorizontal className="w-3.5 h-3.5" />
                    <span>Scraper Studio</span>
                  </button>
                ) : null}
              </div>
            )}
          </div>
        </section>

        {/* Up Next Queue & Recently Played List */}
        <section
          aria-label="Up next queue"
          className="xl:col-span-5 rounded-2xl bg-[#181818] flex flex-col overflow-hidden"
        >
          <div className="px-4 py-3 border-b border-white/[0.06] flex items-center gap-2">
            <button
              type="button"
              onClick={() => setQueueTab('queue')}
              className={`min-h-[36px] px-4 py-1.5 rounded-full text-xs font-semibold transition-colors ${
                queueTab === 'queue' ? 'bg-white text-black' : 'bg-white/10 text-zinc-300 hover:text-white'
              }`}
            >
              Up Next ({upNextSongs.length})
            </button>
            <button
              type="button"
              onClick={() => setQueueTab('recent')}
              className={`min-h-[36px] px-4 py-1.5 rounded-full text-xs font-semibold transition-colors ${
                queueTab === 'recent' ? 'bg-white text-black' : 'bg-white/10 text-zinc-300 hover:text-white'
              }`}
            >
              Recent ({recentlyPlayed.length})
            </button>
          </div>

          <div className="max-h-[480px] xl:max-h-[540px] overflow-y-auto p-2.5 sm:p-3 space-y-1">
            {displayList.length === 0 ? (
              <p className="text-xs text-zinc-400 text-center py-10 px-4">
                {queueTab === 'queue'
                  ? 'No other tracks queued right now. Open any Tamil playlist to load your queue.'
                  : 'Songs you listen to will appear here.'}
              </p>
            ) : (
              displayList.map((song, idx) => {
                const isActive = song.id === currentSong.id;
                const songLiked = likedSongIds.has(song.id);
                return (
                  <div
                    key={`${song.id}-${idx}`}
                    className={`group flex items-center gap-2.5 px-2 py-1.5 min-h-[56px] rounded-lg transition-colors ${
                      isActive ? 'bg-white/10' : 'hover:bg-white/[0.07]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => onPlaySong(song, queue.length > 0 ? queue : displayList)}
                      className="flex items-center gap-3 min-w-0 flex-1 text-left"
                    >
                      <CoverArt
                        src={song.imageUrl}
                        alt={song.title}
                        className="w-11 h-11 rounded shrink-0"
                      />
                      <div className="min-w-0 flex-1">
                        <p
                          className={`text-sm font-medium truncate ${
                            isActive ? 'text-[#1DB954]' : 'text-white'
                          }`}
                        >
                          {song.title}
                        </p>
                        <p className="text-xs text-zinc-400 truncate mt-0.5">
                          {song.artist}
                          {song.bitrateLabel ? ` · ${song.bitrateLabel}` : ''}
                        </p>
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => onToggleLike(song)}
                      aria-label={songLiked ? `Unlike ${song.title}` : `Like ${song.title}`}
                      className={`w-11 h-11 rounded-full flex items-center justify-center shrink-0 transition-colors ${
                        songLiked
                          ? 'text-[#1DB954]'
                          : 'text-zinc-400 sm:opacity-0 sm:group-hover:opacity-100 hover:text-white'
                      }`}
                    >
                      <Heart className={`w-4 h-4 ${songLiked ? 'fill-[#1DB954]' : ''}`} />
                    </button>

                    <span className="hidden sm:inline font-mono-tabular text-xs text-zinc-400 w-10 text-right shrink-0">
                      {formatDuration(song.durationSec)}
                    </span>
                  </div>
                );
              })
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
