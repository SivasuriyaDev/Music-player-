import {
  HardDriveUpload,
  Heart,
  Loader2,
  Minimize2,
  Pause,
  Play,
  PlugZap,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { RepeatMode, Song } from '../types/music';
import { formatDuration } from '../utils/tamilPlaylistEngine';
import { CoverArt } from './CoverArt';

interface FullScreenPlayerProps {
  open: boolean;
  song: Song | null;
  isPlaying: boolean;
  isResolving?: boolean;
  isShuffle: boolean;
  repeatMode: RepeatMode;
  isLiked: boolean;
  currentTime: number;
  duration: number;
  volume: number;
  muted: boolean;
  onClose: () => void;
  onTogglePlay: () => void;
  onNext: () => void;
  onPrev: () => void;
  onToggleShuffle: () => void;
  onCycleRepeat: () => void;
  onToggleLike: (song: Song) => void;
  onSeek: (seconds: number) => void;
  onChangeVolume: (volume: number) => void;
  onToggleMute: () => void;
  onSelectArtist: (artistName: string) => void;
  onAttachLocalFile: (song?: Song) => void;
  onScrapeSong?: (song: Song) => void;
}

const BAR_HEIGHTS = [35, 70, 52, 88, 45, 95, 62, 78, 40, 84, 58, 92, 48, 76, 65, 90, 42, 74, 55, 82];

export function FullScreenPlayer({
  open,
  song,
  isPlaying,
  isResolving = false,
  isShuffle,
  repeatMode,
  isLiked,
  currentTime,
  duration,
  volume,
  muted,
  onClose,
  onTogglePlay,
  onNext,
  onPrev,
  onToggleShuffle,
  onCycleRepeat,
  onToggleLike,
  onSeek,
  onChangeVolume,
  onToggleMute,
  onSelectArtist,
  onAttachLocalFile,
  onScrapeSong,
}: FullScreenPlayerProps) {
  if (!open || !song) return null;

  const hasAudio = Boolean(song.streamUrl);
  const effectiveDuration = duration > 0 ? duration : song.durationSec || 0;
  const progressPct = effectiveDuration > 0 ? Math.min(100, (currentTime / effectiveDuration) * 100) : 0;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Full screen Now Playing visualizer"
      className="fixed inset-0 z-50 bg-[#09090B] flex flex-col justify-between p-5 sm:p-10 overflow-y-auto"
    >
      {/* Ambient Blurred Background */}
      {song.imageUrl ? (
        <img
          key={song.imageUrl}
          src={song.imageUrl}
          alt=""
          aria-hidden="true"
          referrerPolicy="no-referrer"
          onError={(e) => {
            e.currentTarget.style.display = 'none';
          }}
          className="fixed inset-0 w-full h-full object-cover opacity-25 blur-3xl scale-110 pointer-events-none"
        />
      ) : null}
      <div className="fixed inset-0 bg-gradient-to-t from-black via-black/75 to-black/50 pointer-events-none" />

      {/* Top Row */}
      <div className="relative z-10 flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs font-medium text-[#1DB954]">
            {hasAudio ? 'Playing Full Track' : isResolving ? 'Loading Full Song...' : 'Tamil Catalog Track'}
          </p>
          <p className="text-sm font-semibold text-white mt-0.5 truncate">{song.album}</p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Exit full screen player"
          className="w-11 h-11 rounded-full bg-white/10 hover:bg-white/20 text-white flex items-center justify-center transition-colors shrink-0"
        >
          <Minimize2 className="w-5 h-5" />
        </button>
      </div>

      {/* Center Art & Animated Audio Visualizer */}
      <div className="relative z-10 flex flex-col items-center text-center my-auto py-6">
        <CoverArt
          src={song.imageUrl}
          alt={song.title}
          className="w-56 h-56 sm:w-64 sm:h-64 rounded-2xl shadow-2xl border border-white/15"
        />
        <h2 className="mt-6 font-display text-2xl sm:text-4xl font-bold text-white max-w-2xl text-balance">
          {song.title}
        </h2>
        <button
          type="button"
          onClick={() => {
            onClose();
            onSelectArtist(
              song.composer.split(',')[0]?.trim() ||
                song.artist.split(',')[0]?.trim() ||
                song.artist
            );
          }}
          className="mt-2 text-sm sm:text-base text-zinc-300 hover:text-[#1DB954] hover:underline"
        >
          {song.artist}
        </button>
        <p className="mt-1 text-xs text-zinc-400 font-mono-tabular">
          {song.bitrateLabel ? `${song.sourceLabel} · ${song.bitrateLabel}` : song.sourceLabel} ·{' '}
          {song.year || 'Tamil'} · {song.mood}
        </p>

        {/* Frequency Visualizer Bars */}
        <div aria-hidden="true" className="mt-6 h-10 flex items-end justify-center gap-1.5">
          {BAR_HEIGHTS.map((h, i) => (
            <span
              key={i}
              className="w-1.5 rounded-full bg-[#1DB954] transition-all duration-300"
              style={{
                height: hasAudio && isPlaying ? `${h}%` : '20%',
                opacity: hasAudio && isPlaying ? 0.85 : 0.3,
                animation:
                  hasAudio && isPlaying
                    ? `pulse ${0.55 + (i % 5) * 0.14}s ease-in-out infinite alternate`
                    : 'none',
              }}
            />
          ))}
        </div>

        {/* Seek Scrubber */}
        <div className="mt-6 w-full max-w-lg flex items-center gap-3">
          <span className="font-mono-tabular text-xs text-zinc-400 w-10 text-right">
            {formatDuration(hasAudio ? currentTime : 0)}
          </span>
          <input
            type="range"
            aria-label="Seek audio position"
            min={0}
            max={effectiveDuration || 100}
            disabled={!hasAudio}
            value={hasAudio ? Math.min(currentTime, effectiveDuration || 100) : 0}
            onChange={(e) => onSeek(Number(e.target.value))}
            className="player-slider flex-1 h-1.5 rounded-full disabled:opacity-40"
            style={{
              background: `linear-gradient(to right, #1DB954 ${hasAudio ? progressPct : 0}%, rgba(255,255,255,0.2) ${hasAudio ? progressPct : 0}%)`,
            }}
          />
          <span className="font-mono-tabular text-xs text-zinc-400 w-10 text-left">
            {formatDuration(effectiveDuration)}
          </span>
        </div>

        {!hasAudio ? (
          <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
            {onScrapeSong ? (
              <button
                type="button"
                onClick={() => onScrapeSong(song)}
                className="min-h-[44px] inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-[#1DB954] hover:bg-[#1ED760] text-black text-xs font-bold transition-colors"
              >
                <PlugZap className="w-4 h-4" />
                <span>Search Multi-Source Scrapers</span>
              </button>
            ) : null}
            <button
              type="button"
              onClick={() => onAttachLocalFile(song)}
              className="min-h-[44px] inline-flex items-center gap-2 px-4 py-2.5 rounded-full bg-white/10 hover:bg-white/20 text-white text-xs font-semibold transition-colors"
            >
              <HardDriveUpload className="w-4 h-4" />
              <span>Attach Local 320kbps MP3</span>
            </button>
          </div>
        ) : null}
      </div>

      {/* Bottom Transport Controls + Volume */}
      <div className="relative z-10 flex flex-col sm:flex-row items-center justify-between gap-4 pb-1 max-w-3xl w-full mx-auto">
        <div className="hidden sm:flex items-center gap-2 w-32">
          <button
            type="button"
            onClick={onToggleMute}
            aria-label={muted ? 'Unmute audio' : 'Mute audio'}
            className="p-2 rounded-full text-zinc-300 hover:text-white"
          >
            {muted || volume === 0 ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
          </button>
          <input
            type="range"
            aria-label="Full screen volume"
            min={0}
            max={1}
            step={0.02}
            value={muted ? 0 : volume}
            onChange={(e) => onChangeVolume(Number(e.target.value))}
            className="player-slider w-20 h-1 rounded-full"
            style={{
              background: `linear-gradient(to right, #ffffff ${(muted ? 0 : volume) * 100}%, rgba(255,255,255,0.2) ${(muted ? 0 : volume) * 100}%)`,
            }}
          />
        </div>

        <div className="flex items-center justify-center gap-4 sm:gap-6">
          <button
            type="button"
            onClick={onToggleShuffle}
            aria-label={isShuffle ? 'Disable shuffle' : 'Enable shuffle'}
            aria-pressed={isShuffle}
            className={`relative w-11 h-11 rounded-full flex items-center justify-center ${
              isShuffle ? 'text-[#1DB954]' : 'text-zinc-300 hover:text-white'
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
            className="w-11 h-11 rounded-full text-zinc-200 hover:text-white flex items-center justify-center"
          >
            <SkipBack className="w-7 h-7 fill-current" />
          </button>
          <button
            type="button"
            onClick={onTogglePlay}
            aria-label={isResolving ? 'Loading full song' : isPlaying ? 'Pause' : 'Play'}
            className="w-14 h-14 rounded-full bg-white hover:scale-105 text-black flex items-center justify-center shadow-xl transition-transform"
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
            className="w-11 h-11 rounded-full text-zinc-200 hover:text-white flex items-center justify-center"
          >
            <SkipForward className="w-7 h-7 fill-current" />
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
            className={`relative w-11 h-11 rounded-full flex items-center justify-center ${
              repeatMode !== 'off' ? 'text-[#1DB954]' : 'text-zinc-300 hover:text-white'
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

        <div className="flex items-center justify-end sm:w-32">
          <button
            type="button"
            onClick={() => onToggleLike(song)}
            aria-label={isLiked ? 'Unlike song' : 'Like song'}
            aria-pressed={isLiked}
            className={`w-11 h-11 rounded-full flex items-center justify-center ${
              isLiked ? 'text-[#1DB954]' : 'text-zinc-300 hover:text-white'
            }`}
          >
            <Heart className={`w-5 h-5 ${isLiked ? 'fill-[#1DB954]' : ''}`} />
          </button>
        </div>
      </div>
    </div>
  );
}
