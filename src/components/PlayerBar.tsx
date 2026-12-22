import {
  ArrowDownCircle,
  CheckCircle2,
  Disc3,
  Heart,
  Loader2,
  Maximize2,
  PanelRight,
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
import { memo } from 'react';
import type { RepeatMode, Song } from '../types/music';
import { usePlaybackClock } from '../utils/playbackClock';
import { formatDuration } from '../utils/tamilPlaylistEngine';
import { CoverArt } from './CoverArt';

interface PlayerBarProps {
  currentSong: Song | null;
  isPlaying: boolean;
  isResolving?: boolean;
  isShuffle: boolean;
  repeatMode: RepeatMode;
  isLiked: boolean;
  isDownloaded: boolean;
  isDownloading: boolean;
  rightPanelOpen: boolean;
  playerPageActive: boolean;
  volume: number;
  muted: boolean;
  audioError: string | null;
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
  onToggleRightPanel: () => void;
  onOpenFullScreen: () => void;
  onOpenPlayerPage: () => void;
  onSelectArtist: (artistName: string) => void;
  dspActive?: boolean;
  onOpenAudioStudio?: () => void;
}

export const PlayerBar = memo(function PlayerBar({
  currentSong,
  isPlaying,
  isResolving = false,
  isShuffle,
  repeatMode,
  isLiked,
  isDownloaded,
  isDownloading,
  rightPanelOpen,
  playerPageActive,
  volume,
  muted,
  audioError,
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
  onToggleRightPanel,
  onOpenFullScreen,
  onOpenPlayerPage,
  onSelectArtist,
  dspActive = true,
  onOpenAudioStudio,
}: PlayerBarProps) {
  const { currentTime, duration } = usePlaybackClock();
  const hasAudio = Boolean(currentSong?.streamUrl) || isDownloaded;
  const effectiveDuration = duration > 0 ? duration : currentSong?.durationSec || 0;
  const progressPct =
    hasAudio && effectiveDuration > 0 ? Math.min(100, (currentTime / effectiveDuration) * 100) : 0;

  const repeatAriaLabel =
    repeatMode === 'off'
      ? 'Enable repeat playlist'
      : repeatMode === 'all'
      ? 'Repeat single song'
      : 'Turn repeat off';

  return (
    <>
      {/* Mobile Floating Mini-Player Card (Tap/Swipe Up to Expand, Swipe Left/Right for Next/Prev) */}
      {currentSong && !playerPageActive ? (
        <div className="lg:hidden shrink-0 px-2 pb-1.5 pt-0.5 bg-gradient-to-t from-black via-black/95 to-transparent z-30">
          <div
            onTouchStart={(e) => {
              const t = e.touches[0];
              if (t) {
                e.currentTarget.dataset.touchX = String(t.clientX);
                e.currentTarget.dataset.touchY = String(t.clientY);
              }
            }}
            onTouchEnd={(e) => {
              const startX = Number(e.currentTarget.dataset.touchX || '0');
              const startY = Number(e.currentTarget.dataset.touchY || '0');
              const endX = e.changedTouches[0]?.clientX ?? startX;
              const endY = e.changedTouches[0]?.clientY ?? startY;
              delete e.currentTarget.dataset.touchX;
              delete e.currentTarget.dataset.touchY;
              const dx = endX - startX;
              const dy = startY - endY;
              if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.2) {
                if (dx < 0) {
                  onNext();
                } else {
                  onPrev();
                }
                return;
              }
              if (dy > 32) {
                onOpenFullScreen();
              }
            }}
            onTouchCancel={(e) => {
              delete e.currentTarget.dataset.touchX;
              delete e.currentTarget.dataset.touchY;
            }}
            className="relative rounded-xl bg-[#242426] border border-white/[0.08] shadow-2xl overflow-hidden"
          >
            <div className="flex items-center gap-2 px-2.5 pt-2 pb-1">
              <button
                type="button"
                onClick={onOpenFullScreen}
                aria-label={`Expand full Now Playing screen for ${currentSong.title}`}
                className="flex items-center gap-2.5 min-w-0 flex-1 text-left"
              >
                <CoverArt
                  src={currentSong.imageUrl}
                  alt={currentSong.title}
                  className="w-9 h-9 rounded-md shrink-0"
                />
                <div className="min-w-0 flex-1">
                  <p className="text-[13px] font-semibold text-white truncate leading-tight">
                    {currentSong.title}
                  </p>
                  <p className="text-[11px] text-[#B3B3B3] truncate mt-0.5 flex items-center gap-1">
                    {isDownloaded ? (
                      <ArrowDownCircle className="w-3 h-3 text-[#1DB954] shrink-0" />
                    ) : null}
                    <span className="truncate">{currentSong.artist}</span>
                  </p>
                </div>
              </button>

              <div className="flex items-center shrink-0">
                {onOpenAudioStudio ? (
                  <button
                    type="button"
                    onClick={onOpenAudioStudio}
                    aria-label="Open Audio DSP Studio"
                    title="Audio DSP Studio"
                    className={`w-8 h-8 rounded-full flex items-center justify-center transition-colors ${
                      dspActive ? 'text-[#1DB954]' : 'text-zinc-300 active:text-white'
                    }`}
                  >
                    <Sliders className="w-4 h-4" />
                  </button>
                ) : null}

                <button
                  type="button"
                  disabled={isDownloading}
                  onClick={() =>
                    isDownloaded ? onDeleteOfflineSong(currentSong) : onDownloadSong(currentSong)
                  }
                  aria-label={isDownloaded ? `Remove offline download` : `Download ${currentSong.title} offline`}
                  className={`w-8 h-8 rounded-full flex items-center justify-center transition-colors ${
                    isDownloaded ? 'text-[#1DB954]' : 'text-zinc-300 active:text-white'
                  }`}
                >
                  {isDownloading ? (
                    <Loader2 className="w-4 h-4 animate-spin text-[#1DB954]" />
                  ) : isDownloaded ? (
                    <CheckCircle2 className="w-4 h-4" />
                  ) : (
                    <ArrowDownCircle className="w-4 h-4" />
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => onToggleLike(currentSong)}
                  aria-label={isLiked ? `Unlike ${currentSong.title}` : `Like ${currentSong.title}`}
                  aria-pressed={isLiked}
                  className={`w-8 h-8 rounded-full flex items-center justify-center transition-colors ${
                    isLiked ? 'text-[#1DB954]' : 'text-zinc-300 active:text-white'
                  }`}
                >
                  <Heart className={`w-4 h-4 ${isLiked ? 'fill-[#1DB954]' : ''}`} />
                </button>
              </div>
            </div>

            {/* Compact Mini-Player Transport Controls: Shuffle, Previous, Play/Pause, Next, Repeat */}
            <div className="flex items-center justify-between px-3 pb-1.5 pt-0.5">
              <button
                type="button"
                onClick={onToggleShuffle}
                aria-label={isShuffle ? 'Disable shuffle' : 'Enable shuffle'}
                aria-pressed={isShuffle}
                className={`relative w-8 h-8 rounded-full flex items-center justify-center transition-colors ${
                  isShuffle ? 'text-[#1DB954]' : 'text-zinc-400 active:text-white'
                }`}
              >
                <Shuffle className="w-3.5 h-3.5" />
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
                className="w-8 h-8 rounded-full text-zinc-200 active:text-white flex items-center justify-center active:scale-95 transition-transform"
              >
                <SkipBack className="w-4 h-4 fill-current" />
              </button>

              <button
                type="button"
                onClick={onTogglePlay}
                aria-label={isResolving ? 'Loading track' : isPlaying ? 'Pause' : 'Play'}
                className="w-8 h-8 rounded-full bg-white text-black flex items-center justify-center active:scale-95 transition-transform shadow"
              >
                {isResolving ? (
                  <Loader2 className="w-4 h-4 animate-spin text-black" />
                ) : hasAudio && isPlaying ? (
                  <Pause className="w-4 h-4 fill-current" />
                ) : (
                  <Play className="w-4 h-4 fill-current ml-0.5" />
                )}
              </button>

              <button
                type="button"
                onClick={onNext}
                aria-label="Next song"
                className="w-8 h-8 rounded-full text-zinc-200 active:text-white flex items-center justify-center active:scale-95 transition-transform"
              >
                <SkipForward className="w-4 h-4 fill-current" />
              </button>

              <button
                type="button"
                onClick={onCycleRepeat}
                aria-label={repeatAriaLabel}
                aria-pressed={repeatMode !== 'off'}
                className={`relative w-8 h-8 rounded-full flex items-center justify-center transition-colors ${
                  repeatMode !== 'off' ? 'text-[#1DB954]' : 'text-zinc-400 active:text-white'
                }`}
              >
                {repeatMode === 'one' ? (
                  <Repeat1 className="w-3.5 h-3.5" />
                ) : (
                  <Repeat className="w-3.5 h-3.5" />
                )}
                {repeatMode !== 'off' ? (
                  <span
                    aria-hidden="true"
                    className="absolute bottom-0.5 left-1/2 -translate-x-1/2 w-1 h-1 rounded-full bg-[#1DB954]"
                  />
                ) : null}
              </button>
            </div>

            <div aria-hidden="true" className="h-[2px] w-full bg-white/15">
              <div
                className="h-full bg-[#1DB954] transition-[width] duration-150"
                style={{ width: `${progressPct}%` }}
              />
            </div>
          </div>
        </div>
      ) : null}

      {/* Desktop 3-Zone Spotify Player Bar */}
      <footer className="hidden lg:flex relative h-[84px] shrink-0 bg-black px-4 items-center justify-between gap-4 z-30">
        {/* Left: Cover Art, Title, Artist, Like & Offline */}
        <div className="flex items-center gap-3 min-w-0 w-[320px]">
          {currentSong ? (
            <>
              <button
                type="button"
                onClick={onOpenPlayerPage}
                aria-label={`Open Now Playing view for ${currentSong.title}`}
                title="Open Now Playing View"
                className={`shrink-0 rounded overflow-hidden transition-transform hover:scale-[1.03] focus-visible:outline-2 focus-visible:outline-[#1DB954] ${
                  playerPageActive ? 'ring-2 ring-[#1DB954]' : ''
                }`}
              >
                <CoverArt
                  src={currentSong.imageUrl}
                  alt={currentSong.title}
                  className="w-14 h-14 rounded"
                />
              </button>

              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5 min-w-0">
                  <button
                    type="button"
                    onClick={onOpenPlayerPage}
                    className={`block min-w-0 text-left text-sm font-medium truncate hover:underline ${
                      playerPageActive ? 'text-[#1DB954]' : 'text-white'
                    }`}
                  >
                    {currentSong.title}
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    onSelectArtist(
                      currentSong.composer.split(',')[0]?.trim() ||
                        currentSong.artist.split(',')[0]?.trim() ||
                        currentSong.artist
                    )
                  }
                  className="block max-w-full text-left text-xs text-[#B3B3B3] hover:text-white hover:underline truncate mt-0.5"
                >
                  {currentSong.artist}
                </button>
                {audioError && hasAudio ? (
                  <p className="text-[11px] text-amber-400 truncate mt-0.5">{audioError}</p>
                ) : null}
              </div>

              <button
                type="button"
                disabled={isDownloading}
                onClick={() =>
                  isDownloaded ? onDeleteOfflineSong(currentSong) : onDownloadSong(currentSong)
                }
                aria-label={isDownloaded ? 'Remove offline download' : 'Download track offline'}
                title={isDownloaded ? 'Downloaded offline (click to delete)' : 'Download offline'}
                className={`p-1.5 rounded-full transition-colors shrink-0 ${
                  isDownloaded ? 'text-[#1DB954]' : 'text-[#B3B3B3] hover:text-white'
                }`}
              >
                {isDownloading ? (
                  <Loader2 className="w-4 h-4 animate-spin text-[#1DB954]" />
                ) : isDownloaded ? (
                  <CheckCircle2 className="w-4 h-4" />
                ) : (
                  <ArrowDownCircle className="w-4 h-4" />
                )}
              </button>

              <button
                type="button"
                onClick={() => onToggleLike(currentSong)}
                aria-label={isLiked ? `Unlike ${currentSong.title}` : `Like ${currentSong.title}`}
                aria-pressed={isLiked}
                className={`p-1.5 rounded-full transition-colors shrink-0 ${
                  isLiked ? 'text-[#1DB954]' : 'text-[#B3B3B3] hover:text-white'
                }`}
              >
                <Heart className={`w-4 h-4 ${isLiked ? 'fill-[#1DB954]' : ''}`} />
              </button>
            </>
          ) : (
            <div className="flex items-center gap-3 text-[#B3B3B3]">
              <div className="w-14 h-14 rounded bg-[#282828] shrink-0" />
              <div className="min-w-0">
                <p className="text-sm font-medium text-white truncate">Select a Tamil song</p>
                <p className="text-xs text-[#B3B3B3] truncate">Tap any track to play or save offline</p>
              </div>
            </div>
          )}
        </div>

        {/* Center: Transport Controls + Scrubber */}
        <div className="flex-1 max-w-[600px] flex flex-col items-center gap-1.5">
          <div className="flex items-center gap-4">
            <button
              type="button"
              onClick={onToggleShuffle}
              aria-label={isShuffle ? 'Disable shuffle' : 'Enable shuffle'}
              aria-pressed={isShuffle}
              title={isShuffle ? 'Shuffle On' : 'Shuffle Off'}
              className={`relative p-1.5 rounded-full transition-colors inline-flex ${
                isShuffle ? 'text-[#1DB954]' : 'text-[#B3B3B3] hover:text-white'
              }`}
            >
              <Shuffle className="w-4 h-4" />
              {isShuffle ? (
                <span
                  aria-hidden="true"
                  className="absolute bottom-0 left-1/2 -translate-x-1/2 w-1 h-1 rounded-full bg-[#1DB954]"
                />
              ) : null}
            </button>

            <button
              type="button"
              onClick={onPrev}
              disabled={!currentSong}
              aria-label="Previous song"
              className="p-1.5 rounded-full text-[#B3B3B3] hover:text-white disabled:opacity-35 transition-colors inline-flex"
            >
              <SkipBack className="w-4 h-4 fill-current" />
            </button>

            <button
              type="button"
              onClick={onTogglePlay}
              disabled={!currentSong}
              aria-label={!currentSong ? 'Play' : isResolving ? 'Loading song' : isPlaying ? 'Pause' : 'Play'}
              title={!currentSong ? 'Play' : isResolving ? 'Loading song' : isPlaying ? 'Pause' : 'Play'}
              className="w-8 h-8 rounded-full bg-white hover:scale-105 active:scale-95 text-black flex items-center justify-center disabled:opacity-35 transition-transform"
            >
              {isResolving ? (
                <Loader2 className="w-4 h-4 animate-spin text-black" />
              ) : hasAudio && isPlaying ? (
                <Pause className="w-4 h-4 fill-current" />
              ) : (
                <Play className="w-4 h-4 fill-current ml-0.5" />
              )}
            </button>

            <button
              type="button"
              onClick={onNext}
              disabled={!currentSong}
              aria-label="Next song"
              className="p-1.5 rounded-full text-[#B3B3B3] hover:text-white disabled:opacity-35 transition-colors"
            >
              <SkipForward className="w-4 h-4 fill-current" />
            </button>

            <button
              type="button"
              onClick={onCycleRepeat}
              aria-label={repeatAriaLabel}
              aria-pressed={repeatMode !== 'off'}
              title={
                repeatMode === 'off'
                  ? 'Repeat Off'
                  : repeatMode === 'all'
                  ? 'Repeat All'
                  : 'Repeat One'
              }
              className={`relative p-1.5 rounded-full transition-colors inline-flex ${
                repeatMode !== 'off' ? 'text-[#1DB954]' : 'text-[#B3B3B3] hover:text-white'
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
                  className="absolute bottom-0 left-1/2 -translate-x-1/2 w-1 h-1 rounded-full bg-[#1DB954]"
                />
              ) : null}
            </button>
          </div>

          <div className="w-full flex items-center gap-2">
            <span className="font-mono-tabular text-[11px] text-[#B3B3B3] w-9 text-right">
              {formatDuration(hasAudio ? currentTime : 0)}
            </span>
            <input
              type="range"
              aria-label="Seek audio position"
              min={0}
              max={effectiveDuration || 100}
              value={hasAudio ? Math.min(currentTime, effectiveDuration || 100) : 0}
              disabled={!currentSong || !hasAudio}
              onChange={(e) => onSeek(Number(e.target.value))}
              className="player-slider flex-1 h-1 rounded-full disabled:opacity-45"
              style={{
                background: `linear-gradient(to right, #ffffff ${progressPct}%, rgba(255,255,255,0.22) ${progressPct}%)`,
              }}
            />
            <span className="font-mono-tabular text-[11px] text-[#B3B3B3] w-9">
              {formatDuration(effectiveDuration)}
            </span>
          </div>
        </div>

        {/* Right: Audio DSP Studio, Now Playing View, Queue Sidebar Toggle, Volume & Fullscreen */}
        <div className="flex items-center justify-end gap-2 w-[320px]">
          {onOpenAudioStudio ? (
            <button
              type="button"
              onClick={onOpenAudioStudio}
              aria-label="Open Audio DSP Studio"
              title={dspActive ? 'Audio DSP Studio (Active)' : 'Audio DSP Studio (Bypassed)'}
              className={`relative p-1.5 rounded-full transition-colors ${
                dspActive ? 'text-[#1DB954] hover:text-[#1ED760]' : 'text-[#B3B3B3] hover:text-white'
              }`}
            >
              <Sliders className="w-4 h-4" />
              {dspActive ? (
                <span
                  aria-hidden="true"
                  className="absolute bottom-0 left-1/2 -translate-x-1/2 w-1 h-1 rounded-full bg-[#1DB954]"
                />
              ) : null}
            </button>
          ) : null}

          <button
            type="button"
            onClick={onOpenPlayerPage}
            disabled={!currentSong}
            aria-label="Open Now Playing view"
            aria-pressed={playerPageActive}
            title="Now Playing View"
            className={`p-1.5 rounded-full transition-colors disabled:opacity-35 ${
              playerPageActive ? 'text-[#1DB954]' : 'text-[#B3B3B3] hover:text-white'
            }`}
          >
            <Disc3 className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={onToggleRightPanel}
            aria-label={rightPanelOpen ? 'Hide Now Playing panel' : 'Show Now Playing panel'}
            aria-pressed={rightPanelOpen}
            title="Now Playing & Queue"
            className={`hidden xl:inline-flex p-1.5 rounded-full transition-colors ${
              rightPanelOpen ? 'text-[#1DB954]' : 'text-[#B3B3B3] hover:text-white'
            }`}
          >
            <PanelRight className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={onToggleMute}
            aria-label={muted ? 'Unmute audio' : 'Mute audio'}
            className="p-1.5 rounded-full text-[#B3B3B3] hover:text-white transition-colors"
          >
            {muted || volume === 0 ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
          </button>

          <input
            type="range"
            aria-label="Audio volume"
            min={0}
            max={1}
            step={0.02}
            value={muted ? 0 : volume}
            onChange={(e) => onChangeVolume(Number(e.target.value))}
            className="player-slider w-24 h-1 rounded-full"
            style={{
              background: `linear-gradient(to right, #ffffff ${(muted ? 0 : volume) * 100}%, rgba(255,255,255,0.22) ${(muted ? 0 : volume) * 100}%)`,
            }}
          />

          <button
            type="button"
            onClick={onOpenFullScreen}
            disabled={!currentSong}
            aria-label="Open full screen visual player"
            title="Full Screen"
            className="p-1.5 rounded-full text-[#B3B3B3] hover:text-white disabled:opacity-35 transition-colors"
          >
            <Maximize2 className="w-4 h-4" />
          </button>
        </div>
      </footer>
    </>
  );
});
