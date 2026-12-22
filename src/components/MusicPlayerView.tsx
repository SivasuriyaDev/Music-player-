import {
  ArrowDownCircle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Heart,
  ListMusic,
  ListPlus,
  Loader2,
  Maximize2,
  Pause,
  Play,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
  Sliders,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { memo, useState } from 'react';
import type { PlayingPlaylistContext, RepeatMode, Song } from '../types/music';
import { usePlaybackClock } from '../utils/playbackClock';
import { formatDuration } from '../utils/tamilPlaylistEngine';
import { CoverArt } from './CoverArt';
import appLogo from '../assets/images/isaistream_app_logo_1797443898962.jpg';

interface MusicPlayerViewProps {
  currentSong: Song | null;
  isPlaying: boolean;
  isResolving?: boolean;
  isShuffle: boolean;
  repeatMode: RepeatMode;
  isLiked: boolean;
  isDownloaded: boolean;
  isDownloading: boolean;
  volume: number;
  muted: boolean;
  audioError: string | null;
  queue: Song[];
  recentlyPlayed: Song[];
  likedSongIds: Set<string>;
  playingPlaylist?: PlayingPlaylistContext | null;
  isSongDownloaded: (song: Song) => boolean;
  onTogglePlay: () => void;
  onNext: () => void;
  onPrev: () => void;
  onToggleShuffle: () => void;
  onCycleRepeat: () => void;
  onToggleLike: (song: Song) => void;
  onDownloadSong: (song: Song) => void;
  onDeleteOfflineSong: (song: Song) => void;
  onSeek: (seconds: number) => void;
  onChangeVolume: (volume: number) => void;
  onToggleMute: () => void;
  onRequestAddToPlaylist: (song: Song) => void;
  onSelectArtist: (artistName: string) => void;
  onPlaySong: (song: Song, queue: Song[]) => void;
  onOpenFullScreen: () => void;
  onOpenPlayingPlaylist?: () => void;
  onMinimize: () => void;
  onBrowseHome: () => void;
  dspActive?: boolean;
  onOpenAudioStudio?: () => void;
}

export const MusicPlayerView = memo(function MusicPlayerView({
  currentSong,
  isPlaying,
  isResolving = false,
  isShuffle,
  repeatMode,
  isLiked,
  isDownloaded,
  isDownloading,
  volume,
  muted,
  audioError,
  queue,
  recentlyPlayed,
  likedSongIds,
  playingPlaylist,
  isSongDownloaded,
  onTogglePlay,
  onNext,
  onPrev,
  onToggleShuffle,
  onCycleRepeat,
  onToggleLike,
  onDownloadSong,
  onDeleteOfflineSong,
  onSeek,
  onChangeVolume,
  onToggleMute,
  onRequestAddToPlaylist,
  onSelectArtist,
  onPlaySong,
  onOpenFullScreen,
  onOpenPlayingPlaylist,
  onMinimize,
  onBrowseHome,
  dspActive = true,
  onOpenAudioStudio,
}: MusicPlayerViewProps) {
  const [queueExpanded, setQueueExpanded] = useState(false);
  const [queueTab, setQueueTab] = useState<'queue' | 'recent'>('queue');
  const { currentTime, duration } = usePlaybackClock();

  if (!currentSong) {
    return (
      <div className="h-full min-h-[60vh] flex flex-col items-center justify-center text-center px-4">
        <img
          src={appLogo}
          alt="IsaiStream logo"
          className="w-20 h-20 rounded-2xl object-cover shadow-2xl ring-1 ring-white/15 mb-5"
        />
        <h1 className="font-display text-2xl sm:text-3xl font-bold text-white">Now Playing</h1>
        <p className="mt-2 text-sm text-zinc-400 max-w-md">
          Select any Tamil song or playlist to start playing and manage your Up Next queue.
        </p>
        <div className="mt-6">
          <button
            type="button"
            onClick={onBrowseHome}
            className="min-h-[44px] px-6 py-2.5 rounded-full bg-[#1DB954] hover:bg-[#1ED760] text-black text-sm font-bold transition-colors"
          >
            Browse Tamil Music
          </button>
        </div>
      </div>
    );
  }

  const hasAudio = Boolean(currentSong.streamUrl) || isDownloaded;
  const effectiveDuration = duration > 0 ? duration : currentSong.durationSec || 0;
  const progressPct = effectiveDuration > 0 ? Math.min(100, (currentTime / effectiveDuration) * 100) : 0;

  const currentIdx = queue.findIndex((s) => s.id === currentSong.id);
  const upNextSongs =
    currentIdx >= 0
      ? [...queue.slice(currentIdx + 1), ...queue.slice(0, currentIdx)]
      : queue.filter((s) => s.id !== currentSong.id);
  const nextSong = upNextSongs[0] ?? null;
  const displayList = queueTab === 'queue' ? upNextSongs : recentlyPlayed;

  const repeatLabel =
    repeatMode === 'off'
      ? 'Repeat off — tap to repeat playlist'
      : repeatMode === 'all'
      ? 'Repeat all — tap to repeat single track'
      : 'Repeat one — tap to turn repeat off';

  return (
    <div className="relative h-full min-h-0 overflow-hidden rounded-2xl bg-[#181818] flex flex-col justify-between">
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
          className="absolute inset-0 w-full h-full object-cover opacity-25 blur-3xl scale-110 pointer-events-none"
        />
      ) : null}
      <div className="absolute inset-0 bg-gradient-to-b from-black/45 via-[#121212]/80 to-[#121212] pointer-events-none" />

      {/* Top Row: Collapse / Context / Fullscreen */}
      <div className="relative z-10 shrink-0 px-4 sm:px-6 pt-3 pb-1 flex items-center justify-between gap-3 max-w-2xl w-full mx-auto">
        <button
          type="button"
          onClick={onMinimize}
          aria-label="Minimize Now Playing"
          title="Minimize"
          className="w-10 h-10 rounded-full bg-white/10 hover:bg-white/20 text-white flex items-center justify-center transition-colors shrink-0"
        >
          <ChevronDown className="w-5 h-5" />
        </button>

        <div className="min-w-0 flex-1 text-center">
          <p className="text-[11px] font-medium text-[#1DB954] truncate">
            {isDownloaded
              ? 'Playing Offline'
              : playingPlaylist
                ? 'Playing From Playlist'
                : hasAudio
                  ? 'Now Playing'
                  : isResolving
                    ? 'Loading Track...'
                    : 'Ready To Play'}
          </p>
          {playingPlaylist && onOpenPlayingPlaylist ? (
            <button
              type="button"
              onClick={onOpenPlayingPlaylist}
              aria-label={`Open playlist ${playingPlaylist.name}`}
              title={`Open ${playingPlaylist.name}`}
              className="mt-0.5 inline-flex items-center justify-center gap-1 max-w-full px-2.5 py-0.5 rounded-full bg-white/[0.08] hover:bg-white/[0.16] active:scale-[0.98] text-sm font-bold text-white transition-all"
            >
              <ListMusic className="w-3.5 h-3.5 text-[#1DB954] shrink-0" />
              <span className="truncate">{playingPlaylist.name}</span>
              <ChevronRight className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
            </button>
          ) : (
            <p className="text-sm font-bold text-white truncate">{currentSong.album}</p>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {onOpenAudioStudio ? (
            <button
              type="button"
              onClick={onOpenAudioStudio}
              aria-label="Open Audio DSP Studio"
              title="Audio DSP Studio"
              className={`w-10 h-10 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center transition-colors shrink-0 ${
                dspActive ? 'text-[#1DB954]' : 'text-white'
              }`}
            >
              <Sliders className="w-4 h-4" />
            </button>
          ) : null}
          <button
            type="button"
            onClick={onOpenFullScreen}
            aria-label="Open full screen player"
            title="Full screen"
            className="w-10 h-10 rounded-full bg-white/10 hover:bg-white/20 text-white flex items-center justify-center transition-colors shrink-0"
          >
            <Maximize2 className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Main Single-Viewport Stage (No Page Scroll) */}
      <div className="relative z-10 flex-1 min-h-0 flex flex-col justify-evenly px-4 sm:px-8 py-2 max-w-lg w-full mx-auto">
        <div className="flex-1 min-h-0 flex items-center justify-center py-1">
          <CoverArt
            src={currentSong.imageUrl}
            alt={`${currentSong.title} album artwork`}
            className="aspect-square h-full max-h-[min(36dvh,300px)] max-w-[min(74vw,300px)] w-auto rounded-xl shadow-[0_24px_64px_rgba(0,0,0,0.75)]"
          />
        </div>

        {/* Metadata & Quick Actions */}
        <div className="shrink-0 w-full flex items-center justify-between gap-2 text-left pt-1">
          <div className="min-w-0 flex-1">
            <h1 className="font-display text-xl sm:text-2xl font-bold text-white tracking-tight truncate">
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
              disabled={isDownloading}
              onClick={() =>
                isDownloaded ? onDeleteOfflineSong(currentSong) : onDownloadSong(currentSong)
              }
              aria-label={isDownloaded ? `Remove offline download` : `Download ${currentSong.title}`}
              className={`w-10 h-10 rounded-full flex items-center justify-center transition-colors ${
                isDownloaded ? 'text-[#1DB954]' : 'text-zinc-300 hover:text-white'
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
              aria-label={isLiked ? `Unlike ${currentSong.title}` : `Like ${currentSong.title}`}
              aria-pressed={isLiked}
              className={`w-10 h-10 rounded-full flex items-center justify-center transition-colors ${
                isLiked ? 'text-[#1DB954]' : 'text-zinc-300 hover:text-white'
              }`}
            >
              <Heart className={`w-5 h-5 ${isLiked ? 'fill-[#1DB954]' : ''}`} />
            </button>

            <button
              type="button"
              onClick={() => onRequestAddToPlaylist(currentSong)}
              aria-label={`Add ${currentSong.title} to playlist`}
              className="w-10 h-10 rounded-full text-zinc-300 hover:text-white flex items-center justify-center transition-colors"
            >
              <ListPlus className="w-5 h-5" />
            </button>
          </div>
        </div>

        {audioError ? (
          <p className="shrink-0 text-xs text-amber-400 truncate">{audioError}</p>
        ) : null}

        {/* Interactive Seek Scrubber */}
        <div className="shrink-0 w-full space-y-1.5 pt-1">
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

        {/* Transport Controls */}
        <div className="shrink-0 w-full flex items-center justify-between max-w-xs mx-auto pt-1">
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
            aria-label={isResolving ? 'Loading song' : isPlaying ? 'Pause' : 'Play'}
            className="w-14 h-14 sm:w-16 sm:h-16 rounded-full bg-white hover:scale-105 active:scale-95 text-black flex items-center justify-center shadow-xl transition-transform"
          >
            {isResolving ? (
              <Loader2 className="w-6 h-6 animate-spin text-black" />
            ) : hasAudio && isPlaying ? (
              <Pause className="w-6 h-6 fill-current" />
            ) : (
              <Play className="w-6 h-6 fill-current ml-0.5" />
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
            {repeatMode === 'one' ? <Repeat1 className="w-5 h-5" /> : <Repeat className="w-5 h-5" />}
            {repeatMode !== 'off' ? (
              <span
                aria-hidden="true"
                className="absolute bottom-1 left-1/2 -translate-x-1/2 w-1 h-1 rounded-full bg-[#1DB954]"
              />
            ) : null}
          </button>
        </div>

        {/* Desktop Volume Row */}
        <div className="hidden sm:flex shrink-0 items-center justify-center gap-2">
          <button
            type="button"
            onClick={onToggleMute}
            aria-label={muted ? 'Unmute audio' : 'Mute audio'}
            className="p-1.5 text-zinc-400 hover:text-white"
          >
            {muted || volume === 0 ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
          </button>
          <input
            type="range"
            aria-label="Player page volume"
            min={0}
            max={1}
            step={0.02}
            value={muted ? 0 : volume}
            onChange={(e) => onChangeVolume(Number(e.target.value))}
            className="player-slider w-32 h-1 rounded-full"
            style={{
              background: `linear-gradient(to right, #ffffff ${(muted ? 0 : volume) * 100}%, rgba(255,255,255,0.25) ${(muted ? 0 : volume) * 100}%)`,
            }}
          />
        </div>
      </div>

      {/* Bottom Touch-to-Expand "Up Next" Queue Trigger */}
      <div className="relative z-10 shrink-0 px-4 sm:px-8 pb-3 max-w-lg w-full mx-auto">
        <button
          type="button"
          onClick={() => setQueueExpanded(true)}
          aria-expanded={queueExpanded}
          className="w-full min-h-[50px] rounded-2xl bg-white/[0.08] hover:bg-white/[0.12] border border-white/[0.08] px-4 py-2 flex items-center justify-between gap-3 transition-colors"
        >
          <div className="flex items-center gap-3 min-w-0">
            <ListMusic className="w-4 h-4 text-[#1DB954] shrink-0" />
            <div className="min-w-0 text-left">
              <p className="text-xs font-bold text-white">
                Up Next · {upNextSongs.length} {upNextSongs.length === 1 ? 'song' : 'songs'}
              </p>
              <p className="text-[11px] text-zinc-300 truncate">
                {nextSong ? `${nextSong.title} · ${nextSong.artist}` : 'Tap to view recent songs'}
              </p>
            </div>
          </div>
          <span className="inline-flex items-center gap-1 text-xs font-semibold text-zinc-200 shrink-0">
            <span>Queue</span>
            <ChevronUp className="w-4 h-4" />
          </span>
        </button>
      </div>

      {/* Expandable Queue Drawer */}
      <div
        aria-hidden={!queueExpanded}
        style={{
          transform: queueExpanded ? 'translate3d(0, 0, 0)' : 'translate3d(0, 100%, 0)',
          transition: 'transform 220ms cubic-bezier(0.16, 1, 0.3, 1)',
        }}
        className={`absolute inset-x-0 bottom-0 top-12 z-20 rounded-t-3xl bg-[#121214]/98 backdrop-blur-2xl border-t border-white/10 flex flex-col overflow-hidden ${
          queueExpanded ? 'pointer-events-auto' : 'pointer-events-none'
        }`}
      >
        <div className="shrink-0 px-4 py-3 border-b border-white/[0.08] flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setQueueTab('queue')}
              className={`min-h-[36px] px-4 py-1.5 rounded-full text-xs font-semibold transition-colors ${
                queueTab === 'queue'
                  ? 'bg-[#1DB954] text-black'
                  : 'bg-white/10 text-zinc-300 hover:text-white'
              }`}
            >
              Up Next ({upNextSongs.length})
            </button>
            <button
              type="button"
              onClick={() => setQueueTab('recent')}
              className={`min-h-[36px] px-4 py-1.5 rounded-full text-xs font-semibold transition-colors ${
                queueTab === 'recent'
                  ? 'bg-[#1DB954] text-black'
                  : 'bg-white/10 text-zinc-300 hover:text-white'
              }`}
            >
              Recent ({recentlyPlayed.length})
            </button>
          </div>

          <button
            type="button"
            onClick={() => setQueueExpanded(false)}
            aria-label="Collapse queue"
            className="w-10 h-10 rounded-full text-zinc-300 hover:bg-white/10 flex items-center justify-center"
          >
            <ChevronDown className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto p-3 space-y-1">
          {displayList.length === 0 ? (
            <p className="text-xs text-zinc-400 text-center py-12 px-4">
              {queueTab === 'queue'
                ? 'No other tracks queued right now.'
                : 'Songs you listen to will appear here.'}
            </p>
          ) : (
            displayList.map((song, idx) => {
              const isActive = song.id === currentSong.id;
              const songLiked = likedSongIds.has(song.id);
              const songDl = isSongDownloaded(song);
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
                    <CoverArt src={song.imageUrl} alt={song.title} className="w-11 h-11 rounded shrink-0" />
                    <div className="min-w-0 flex-1">
                      <p className={`text-sm font-medium truncate ${isActive ? 'text-[#1DB954]' : 'text-white'}`}>
                        {song.title}
                      </p>
                      <p className="text-xs text-zinc-400 truncate mt-0.5 flex items-center gap-1">
                        {songDl ? <CheckCircle2 className="w-3 h-3 text-[#1DB954] shrink-0" /> : null}
                        <span className="truncate">{song.artist}</span>
                      </p>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => onToggleLike(song)}
                    aria-label={songLiked ? `Unlike ${song.title}` : `Like ${song.title}`}
                    className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 transition-colors ${
                      songLiked ? 'text-[#1DB954]' : 'text-zinc-400 hover:text-white'
                    }`}
                  >
                    <Heart className={`w-4 h-4 ${songLiked ? 'fill-[#1DB954]' : ''}`} />
                  </button>

                  <span className="font-mono-tabular text-xs text-zinc-400 w-10 text-right shrink-0">
                    {formatDuration(song.durationSec)}
                  </span>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
});
