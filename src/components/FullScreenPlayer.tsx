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
import { memo, useCallback, useEffect, useRef, useState } from 'react';
import type { PlayingPlaylistContext, RepeatMode, Song } from '../types/music';
import { usePlaybackClock } from '../utils/playbackClock';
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
  isDownloaded: boolean;
  isDownloading: boolean;
  volume: number;
  muted: boolean;
  audioError?: string | null;
  queue: Song[];
  recentlyPlayed: Song[];
  likedSongIds: Set<string>;
  playingPlaylist?: PlayingPlaylistContext | null;
  isSongDownloaded: (song: Song) => boolean;
  onClose: () => void;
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
  onSelectArtist: (artistName: string) => void;
  onPlaySong: (song: Song, queue: Song[]) => void;
  onRequestAddToPlaylist: (song: Song) => void;
  onOpenPlayingPlaylist?: () => void;
  dspActive?: boolean;
  onOpenAudioStudio?: () => void;
}

export const FullScreenPlayer = memo(function FullScreenPlayer({
  open,
  song,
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
  onClose,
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
  onSelectArtist,
  onPlaySong,
  onRequestAddToPlaylist,
  onOpenPlayingPlaylist,
  dspActive = true,
  onOpenAudioStudio,
}: FullScreenPlayerProps) {
  const [queueExpanded, setQueueExpanded] = useState(false);
  const [queueTab, setQueueTab] = useState<'queue' | 'recent'>('queue');
  const [closingDown, setClosingDown] = useState(false);
  const { currentTime, duration } = usePlaybackClock();

  const rootRef = useRef<HTMLDivElement | null>(null);
  const queueSheetRef = useRef<HTMLDivElement | null>(null);
  const touchStartRef = useRef<{ x: number; y: number; time: number; dragging: boolean; dragY: number } | null>(null);
  const queueTouchStartRef = useRef<{ x: number; y: number; dragY: number } | null>(null);
  const dismissTimerRef = useRef<number | null>(null);

  const triggerDismiss = useCallback(() => {
    if (dismissTimerRef.current !== null) {
      window.clearTimeout(dismissTimerRef.current);
    }
    setClosingDown(true);
    if (rootRef.current) {
      rootRef.current.style.transition = 'transform 170ms cubic-bezier(0.16, 1, 0.3, 1), opacity 170ms ease';
      rootRef.current.style.transform = 'translate3d(0, 100%, 0)';
      rootRef.current.style.opacity = '0';
    }
    dismissTimerRef.current = window.setTimeout(() => {
      dismissTimerRef.current = null;
      setClosingDown(false);
      onClose();
    }, 170);
  }, [onClose]);

  useEffect(() => {
    if (!open) {
      if (dismissTimerRef.current !== null) {
        window.clearTimeout(dismissTimerRef.current);
        dismissTimerRef.current = null;
      }
      setQueueExpanded(false);
      setClosingDown(false);
      touchStartRef.current = null;
      queueTouchStartRef.current = null;
      return;
    }

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (queueExpanded) {
          setQueueExpanded(false);
        } else {
          triggerDismiss();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open, queueExpanded, triggerDismiss]);

  useEffect(() => {
    return () => {
      if (dismissTimerRef.current !== null) {
        window.clearTimeout(dismissTimerRef.current);
      }
    };
  }, []);

  if (!open || !song) return null;

  const hasAudio = Boolean(song.streamUrl) || isDownloaded;
  const effectiveDuration = duration > 0 ? duration : song.durationSec || 0;
  const progressPct =
    effectiveDuration > 0 ? Math.min(100, (currentTime / effectiveDuration) * 100) : 0;

  const currentIdx = queue.findIndex((s) => s.id === song.id);
  const upNextSongs =
    currentIdx >= 0
      ? [...queue.slice(currentIdx + 1), ...queue.slice(0, currentIdx)]
      : queue.filter((s) => s.id !== song.id);
  const nextSong = upNextSongs[0] ?? null;
  const displayList = queueTab === 'queue' ? upNextSongs : recentlyPlayed;

  const resetRootDragVisual = () => {
    if (rootRef.current) {
      rootRef.current.style.transition = 'transform 200ms cubic-bezier(0.16, 1, 0.3, 1), opacity 200ms ease';
      rootRef.current.style.transform = 'translate3d(0, 0, 0)';
      rootRef.current.style.opacity = '1';
    }
  };

  const handleMainTouchStart = (e: React.TouchEvent) => {
    if (queueExpanded || closingDown) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest('input[type="range"]')) return;
    const touch = e.touches[0];
    if (!touch) return;
    touchStartRef.current = { x: touch.clientX, y: touch.clientY, time: Date.now(), dragging: false, dragY: 0 };
  };

  const handleMainTouchMove = (e: React.TouchEvent) => {
    const state = touchStartRef.current;
    if (queueExpanded || closingDown || !state) return;
    const touch = e.touches[0];
    if (!touch) return;
    const dy = touch.clientY - state.y;
    const dx = touch.clientX - state.x;

    if (!state.dragging) {
      if (dy > 10 && dy > Math.abs(dx) * 1.15) {
        state.dragging = true;
        if (rootRef.current) {
          rootRef.current.style.transition = 'none';
        }
      } else {
        return;
      }
    }

    const clampedY = Math.max(0, dy);
    state.dragY = clampedY;
    if (rootRef.current) {
      rootRef.current.style.transform = `translate3d(0, ${clampedY}px, 0)`;
      rootRef.current.style.opacity = String(Math.max(0.35, 1 - clampedY / 520));
    }
  };

  const handleMainTouchEnd = () => {
    const state = touchStartRef.current;
    touchStartRef.current = null;
    if (!state || !state.dragging) return;

    const elapsed = Math.max(1, Date.now() - state.time);
    const velocity = state.dragY / elapsed;

    if (state.dragY > 95 || velocity > 0.5) {
      triggerDismiss();
    } else {
      resetRootDragVisual();
    }
  };

  const resetQueueDragVisual = (expanded: boolean) => {
    if (queueSheetRef.current) {
      queueSheetRef.current.style.transition = 'transform 240ms cubic-bezier(0.16, 1, 0.3, 1)';
      queueSheetRef.current.style.transform = expanded ? 'translate3d(0, 0, 0)' : 'translate3d(0, 100%, 0)';
    }
  };

  const handleQueueHeaderTouchStart = (e: React.TouchEvent) => {
    const touch = e.touches[0];
    if (!touch) return;
    queueTouchStartRef.current = { x: touch.clientX, y: touch.clientY, dragY: 0 };
  };

  const handleQueueHeaderTouchMove = (e: React.TouchEvent) => {
    const state = queueTouchStartRef.current;
    if (!state) return;
    const touch = e.touches[0];
    if (!touch) return;
    const dy = touch.clientY - state.y;
    if (dy > 0) {
      state.dragY = dy;
      if (queueSheetRef.current) {
        queueSheetRef.current.style.transition = 'none';
        queueSheetRef.current.style.transform = `translate3d(0, ${dy}px, 0)`;
      }
    }
  };

  const handleQueueHeaderTouchEnd = () => {
    const state = queueTouchStartRef.current;
    queueTouchStartRef.current = null;
    if (!state) return;
    if (state.dragY > 70) {
      setQueueExpanded(false);
      resetQueueDragVisual(false);
    } else {
      resetQueueDragVisual(true);
    }
  };

  return (
    <div
      ref={rootRef}
      role="dialog"
      aria-modal="true"
      aria-label="Full screen Now Playing player"
      onTouchStart={handleMainTouchStart}
      onTouchMove={handleMainTouchMove}
      onTouchEnd={handleMainTouchEnd}
      onTouchCancel={() => {
        touchStartRef.current = null;
        if (!closingDown) resetRootDragVisual();
      }}
      style={{
        transform: closingDown ? 'translate3d(0, 100%, 0)' : 'translate3d(0, 0, 0)',
        opacity: closingDown ? 0 : 1,
        transition: 'transform 200ms cubic-bezier(0.16, 1, 0.3, 1), opacity 200ms ease',
      }}
      className="fixed inset-0 z-50 h-[100dvh] w-full bg-[#09090B] flex flex-col justify-between overflow-hidden select-none will-change-transform"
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
          className="absolute inset-0 w-full h-full object-cover opacity-30 blur-3xl scale-110 pointer-events-none"
        />
      ) : null}
      <div className="absolute inset-0 bg-gradient-to-b from-black/50 via-[#09090B]/75 to-black/95 pointer-events-none" />

      {/* Top Grab Bar & Minimize Header */}
      <div className="relative z-10 shrink-0 pt-2.5 px-4 sm:px-8 max-w-2xl w-full mx-auto">
        <div className="flex justify-center pb-1.5">
          <button
            type="button"
            onClick={triggerDismiss}
            aria-label="Slide down to minimize player"
            className="w-12 h-2 flex items-center justify-center group"
          >
            <span className="w-10 h-1 rounded-full bg-white/30 group-hover:bg-white/55 transition-colors" />
          </button>
        </div>

        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={triggerDismiss}
            aria-label="Minimize to mini player"
            title="Minimize"
            className="w-11 h-11 -ml-2 rounded-full text-zinc-200 hover:bg-white/10 active:bg-white/15 flex items-center justify-center transition-colors shrink-0"
          >
            <ChevronDown className="w-6 h-6" />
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
                      : 'Tamil Track'}
            </p>
            {playingPlaylist && onOpenPlayingPlaylist ? (
              <button
                type="button"
                onClick={onOpenPlayingPlaylist}
                aria-label={`Open playlist ${playingPlaylist.name}`}
                title={`Go to ${playingPlaylist.name}`}
                className="mt-0.5 inline-flex items-center justify-center gap-1 max-w-full px-2.5 py-0.5 rounded-full bg-white/[0.08] hover:bg-white/[0.16] active:scale-[0.98] text-xs sm:text-sm font-semibold text-white transition-all"
              >
                <ListMusic className="w-3.5 h-3.5 text-[#1DB954] shrink-0" />
                <span className="truncate">{playingPlaylist.name}</span>
                <ChevronRight className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
              </button>
            ) : (
              <p className="text-xs sm:text-sm font-semibold text-white truncate">{song.album}</p>
            )}
          </div>

          <div className="flex items-center shrink-0 -mr-2">
            {onOpenAudioStudio ? (
              <button
                type="button"
                onClick={onOpenAudioStudio}
                aria-label="Open Audio DSP Studio"
                title="Audio DSP Studio"
                className={`w-10 h-10 rounded-full hover:bg-white/10 active:bg-white/15 flex items-center justify-center transition-colors shrink-0 ${
                  dspActive ? 'text-[#1DB954]' : 'text-zinc-200'
                }`}
              >
                <Sliders className="w-5 h-5" />
              </button>
            ) : null}
            <button
              type="button"
              onClick={() => onRequestAddToPlaylist(song)}
              aria-label={`Add ${song.title} to playlist`}
              title="Add to playlist"
              className="w-10 h-10 rounded-full text-zinc-200 hover:bg-white/10 active:bg-white/15 flex items-center justify-center transition-colors shrink-0"
            >
              <ListPlus className="w-5 h-5" />
            </button>
          </div>
        </div>
      </div>

      {/* Main Single-Screen Player Stage (Fits cleanly without scrolling) */}
      <div className="relative z-10 flex-1 min-h-0 flex flex-col justify-evenly px-5 sm:px-8 py-2 max-w-xl w-full mx-auto">
        {/* Centered Responsive Square Artwork */}
        <div className="flex-1 min-h-0 flex items-center justify-center py-1">
          <CoverArt
            src={song.imageUrl}
            alt={song.title}
            className="aspect-square h-full max-h-[min(40dvh,320px)] max-w-[min(78vw,320px)] w-auto rounded-2xl shadow-[0_24px_60px_rgba(0,0,0,0.8)] border border-white/10"
          />
        </div>

        {/* Song Info + Download & Like Buttons */}
        <div className="shrink-0 pt-2">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0 flex-1">
              <h2 className="font-display text-xl sm:text-3xl font-bold text-white truncate tracking-tight">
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
                className="mt-0.5 block max-w-full text-left text-sm sm:text-base text-zinc-300 hover:text-white hover:underline truncate"
              >
                {song.artist}
              </button>
            </div>

            <div className="flex items-center shrink-0">
              <button
                type="button"
                disabled={isDownloading}
                onClick={() => (isDownloaded ? onDeleteOfflineSong(song) : onDownloadSong(song))}
                aria-label={isDownloaded ? 'Delete offline download' : 'Download track offline'}
                title={isDownloaded ? 'Downloaded offline · Tap to delete' : 'Download offline'}
                className={`w-11 h-11 rounded-full flex items-center justify-center transition-colors ${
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
                onClick={() => onToggleLike(song)}
                aria-label={isLiked ? 'Unlike song' : 'Like song'}
                aria-pressed={isLiked}
                className={`w-11 h-11 rounded-full flex items-center justify-center transition-colors ${
                  isLiked ? 'text-[#1DB954]' : 'text-zinc-300 hover:text-white'
                }`}
              >
                <Heart className={`w-5 h-5 ${isLiked ? 'fill-[#1DB954]' : ''}`} />
              </button>
            </div>
          </div>

          {audioError ? (
            <p className="mt-1.5 text-xs text-amber-400 truncate">{audioError}</p>
          ) : null}
        </div>

        {/* Seek Scrubber */}
        <div className="shrink-0 pt-2">
          <input
            type="range"
            aria-label="Seek audio position"
            min={0}
            max={effectiveDuration || 100}
            disabled={!hasAudio}
            value={hasAudio ? Math.min(currentTime, effectiveDuration || 100) : 0}
            onChange={(e) => onSeek(Number(e.target.value))}
            className="player-slider w-full h-1.5 rounded-full disabled:opacity-40"
            style={{
              background: `linear-gradient(to right, #1DB954 ${hasAudio ? progressPct : 0}%, rgba(255,255,255,0.22) ${hasAudio ? progressPct : 0}%)`,
            }}
          />
          <div className="mt-1.5 flex items-center justify-between font-mono-tabular text-[11px] text-zinc-400">
            <span>{formatDuration(hasAudio ? currentTime : 0)}</span>
            <span>{formatDuration(effectiveDuration)}</span>
          </div>
        </div>

        {/* Transport Controls */}
        <div className="shrink-0 flex items-center justify-between max-w-sm w-full mx-auto pt-1">
          <button
            type="button"
            onClick={onToggleShuffle}
            aria-label={isShuffle ? 'Disable shuffle' : 'Enable shuffle'}
            aria-pressed={isShuffle}
            className={`relative w-11 h-11 rounded-full flex items-center justify-center transition-colors ${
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
            className="w-12 h-12 rounded-full text-zinc-100 hover:text-white active:scale-95 flex items-center justify-center transition-transform"
          >
            <SkipBack className="w-7 h-7 fill-current" />
          </button>

          <button
            type="button"
            onClick={onTogglePlay}
            aria-label={isResolving ? 'Loading song' : isPlaying ? 'Pause' : 'Play'}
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
            className="w-12 h-12 rounded-full text-zinc-100 hover:text-white active:scale-95 flex items-center justify-center transition-transform"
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
            className={`relative w-11 h-11 rounded-full flex items-center justify-center transition-colors ${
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

        {/* Desktop Volume Row */}
        <div className="hidden sm:flex shrink-0 items-center justify-center gap-2 pt-1">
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
            className="player-slider w-36 h-1 rounded-full"
            style={{
              background: `linear-gradient(to right, #ffffff ${(muted ? 0 : volume) * 100}%, rgba(255,255,255,0.22) ${(muted ? 0 : volume) * 100}%)`,
            }}
          />
        </div>
      </div>

      {/* Bottom Touch-to-Expand "Up Next" Queue Trigger */}
      <div className="relative z-10 shrink-0 px-4 sm:px-8 pb-4 pb-safe max-w-xl w-full mx-auto">
        <button
          type="button"
          onClick={() => setQueueExpanded(true)}
          aria-expanded={queueExpanded}
          aria-label="Expand Up Next queue"
          className="w-full min-h-[54px] rounded-2xl bg-white/[0.08] hover:bg-white/[0.13] active:scale-[0.99] border border-white/[0.08] px-4 py-2.5 flex items-center justify-between gap-3 transition-all"
        >
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-[#1DB954]/15 text-[#1DB954] flex items-center justify-center shrink-0">
              <ListMusic className="w-4 h-4" />
            </div>
            <div className="min-w-0 text-left">
              <p className="text-xs font-bold text-white flex items-center gap-1.5">
                <span>Up Next</span>
                <span className="font-mono-tabular text-zinc-400 font-medium">
                  · {upNextSongs.length} {upNextSongs.length === 1 ? 'song' : 'songs'}
                </span>
              </p>
              <p className="text-[11px] text-zinc-300 truncate">
                {nextSong ? `${nextSong.title} · ${nextSong.artist}` : 'Tap to view recent tracks'}
              </p>
            </div>
          </div>

          <span className="inline-flex items-center gap-1 text-xs font-semibold text-zinc-200 shrink-0">
            <span>Queue</span>
            <ChevronUp className="w-4 h-4" />
          </span>
        </button>
      </div>

      {/* Expandable Up Next / Recent Queue Sheet */}
      <div
        ref={queueSheetRef}
        aria-hidden={!queueExpanded}
        style={{
          transform: queueExpanded ? 'translate3d(0, 0, 0)' : 'translate3d(0, 100%, 0)',
          transition: 'transform 240ms cubic-bezier(0.16, 1, 0.3, 1)',
        }}
        className={`absolute inset-x-0 bottom-0 top-12 z-30 rounded-t-3xl bg-[#121214]/98 backdrop-blur-2xl border-t border-white/10 flex flex-col overflow-hidden shadow-2xl will-change-transform ${
          queueExpanded ? 'pointer-events-auto' : 'pointer-events-none'
        }`}
      >
        {/* Sheet Drag Header + Current Track Strip + Tabs */}
        <div
          onTouchStart={handleQueueHeaderTouchStart}
          onTouchMove={handleQueueHeaderTouchMove}
          onTouchEnd={handleQueueHeaderTouchEnd}
          onTouchCancel={() => {
            queueTouchStartRef.current = null;
            resetQueueDragVisual(queueExpanded);
          }}
          className="shrink-0 px-4 pt-2.5 pb-3 border-b border-white/[0.08]"
        >
          <div className="flex justify-center pb-2">
            <span className="w-10 h-1 rounded-full bg-white/30" />
          </div>

          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0 flex-1">
              <CoverArt src={song.imageUrl} alt={song.title} className="w-10 h-10 rounded-md shrink-0" />
              <div className="min-w-0">
                <p className="text-[11px] font-medium text-[#1DB954]">Playing Now</p>
                <p className="text-sm font-bold text-white truncate">{song.title}</p>
              </div>
            </div>

            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={onTogglePlay}
                aria-label={isPlaying ? 'Pause' : 'Play'}
                className="w-10 h-10 rounded-full bg-white text-black flex items-center justify-center"
              >
                {isPlaying ? <Pause className="w-4 h-4 fill-current" /> : <Play className="w-4 h-4 fill-current ml-0.5" />}
              </button>
              <button
                type="button"
                onClick={() => setQueueExpanded(false)}
                aria-label="Collapse queue"
                className="w-10 h-10 rounded-full text-zinc-300 hover:bg-white/10 flex items-center justify-center"
              >
                <ChevronDown className="w-5 h-5" />
              </button>
            </div>
          </div>

          <div className="mt-3 flex items-center gap-2">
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
        </div>

        {/* Scrollable Queue List */}
        <div className="flex-1 min-h-0 overflow-y-auto px-3 py-2.5 pb-safe space-y-1">
          {displayList.length === 0 ? (
            <div className="py-16 text-center px-6">
              <p className="text-sm font-medium text-zinc-300">
                {queueTab === 'queue' ? 'No upcoming tracks queued' : 'No recent tracks yet'}
              </p>
              <p className="mt-1 text-xs text-zinc-500">
                Play any playlist or search Tamil songs to load your queue.
              </p>
            </div>
          ) : (
            displayList.map((item, idx) => {
              const isActive = item.id === song.id;
              const itemLiked = likedSongIds.has(item.id);
              const itemDl = isSongDownloaded(item);
              return (
                <div
                  key={`${item.id}-${idx}`}
                  className={`flex items-center gap-2.5 px-2.5 py-2 min-h-[58px] rounded-xl transition-colors ${
                    isActive ? 'bg-white/12' : 'hover:bg-white/[0.06] active:bg-white/10'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => onPlaySong(item, queue.length > 0 ? queue : displayList)}
                    className="flex items-center gap-3 min-w-0 flex-1 text-left"
                  >
                    <CoverArt src={item.imageUrl} alt={item.title} className="w-11 h-11 rounded-md shrink-0" />
                    <div className="min-w-0 flex-1">
                      <p className={`text-sm font-semibold truncate ${isActive ? 'text-[#1DB954]' : 'text-white'}`}>
                        {item.title}
                      </p>
                      <p className="text-xs text-zinc-400 truncate mt-0.5 flex items-center gap-1">
                        {itemDl ? <CheckCircle2 className="w-3 h-3 text-[#1DB954] shrink-0" /> : null}
                        <span className="truncate">{item.artist}</span>
                      </p>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => onToggleLike(item)}
                    aria-label={itemLiked ? `Unlike ${item.title}` : `Like ${item.title}`}
                    className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 ${
                      itemLiked ? 'text-[#1DB954]' : 'text-zinc-400 hover:text-white'
                    }`}
                  >
                    <Heart className={`w-4 h-4 ${itemLiked ? 'fill-[#1DB954]' : ''}`} />
                  </button>

                  <span className="font-mono-tabular text-xs text-zinc-400 w-10 text-right shrink-0">
                    {formatDuration(item.durationSec)}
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
