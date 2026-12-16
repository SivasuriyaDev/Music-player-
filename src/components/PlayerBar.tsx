import {
  Disc3,
  HardDriveUpload,
  Heart,
  Loader2,
  Maximize2,
  PanelRight,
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

interface PlayerBarProps {
  currentSong: Song | null;
  isPlaying: boolean;
  isResolving?: boolean;
  isShuffle: boolean;
  repeatMode: RepeatMode;
  isLiked: boolean;
  rightPanelOpen: boolean;
  playerPageActive: boolean;
  currentTime: number;
  duration: number;
  volume: number;
  muted: boolean;
  audioError: string | null;
  onTogglePlay: () => void;
  onNext: () => void;
  onPrev: () => void;
  onToggleShuffle: () => void;
  onCycleRepeat: () => void;
  onToggleLike: (song: Song) => void;
  onSeek: (seconds: number) => void;
  onChangeVolume: (volume: number) => void;
  onToggleMute: () => void;
  onToggleRightPanel: () => void;
  onOpenFullScreen: () => void;
  onOpenPlayerPage: () => void;
  onSelectArtist: (artistName: string) => void;
  onAttachLocalFile: (song?: Song) => void;
  onScrapeSong?: (song: Song) => void;
}

export function PlayerBar({
  currentSong,
  isPlaying,
  isResolving = false,
  isShuffle,
  repeatMode,
  isLiked,
  rightPanelOpen,
  playerPageActive,
  currentTime,
  duration,
  volume,
  muted,
  audioError,
  onTogglePlay,
  onNext,
  onPrev,
  onToggleShuffle,
  onCycleRepeat,
  onToggleLike,
  onSeek,
  onChangeVolume,
  onToggleMute,
  onToggleRightPanel,
  onOpenFullScreen,
  onOpenPlayerPage,
  onSelectArtist,
  onAttachLocalFile,
  onScrapeSong,
}: PlayerBarProps) {
  const hasAudio = Boolean(currentSong?.streamUrl);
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
      {/* Android / Mobile Floating Mini-Player Card (Hidden when already on Now Playing screen) */}
      {currentSong && !playerPageActive ? (
        <div className="lg:hidden shrink-0 px-2 pb-1.5 pt-0.5 bg-gradient-to-t from-black via-black/90 to-transparent z-30">
          <div className="relative rounded-lg bg-[#232323] border border-white/[0.08] shadow-xl overflow-hidden">
            <div className="flex items-center gap-2.5 px-2.5 py-1.5">
              <button
                type="button"
                onClick={onOpenPlayerPage}
                aria-label={`Open Now Playing for ${currentSong.title}`}
                className="flex items-center gap-2.5 min-w-0 flex-1 text-left py-0.5"
              >
                <CoverArt
                  src={currentSong.imageUrl}
                  alt={currentSong.title}
                  className="w-10 h-10 rounded shrink-0"
                />
                <div className="min-w-0 flex-1">
                  <p
                    className={`text-[13px] font-semibold truncate leading-tight ${
                      playerPageActive ? 'text-[#1DB954]' : 'text-white'
                    }`}
                  >
                    {currentSong.title}
                  </p>
                  <p className="text-[11px] text-[#B3B3B3] truncate mt-0.5">
                    {currentSong.artist}
                    {currentSong.bitrateLabel ? ` · ${currentSong.bitrateLabel}` : ''}
                  </p>
                </div>
              </button>

              <div className="flex items-center shrink-0">
                <button
                  type="button"
                  onClick={() => onToggleLike(currentSong)}
                  aria-label={isLiked ? `Unlike ${currentSong.title}` : `Like ${currentSong.title}`}
                  aria-pressed={isLiked}
                  className={`w-11 h-11 rounded-full flex items-center justify-center transition-colors ${
                    isLiked ? 'text-[#1DB954]' : 'text-zinc-300 active:text-white'
                  }`}
                >
                  <Heart className={`w-5 h-5 ${isLiked ? 'fill-[#1DB954]' : ''}`} />
                </button>

                <button
                  type="button"
                  onClick={onTogglePlay}
                  aria-label={isResolving ? 'Loading full song' : isPlaying ? 'Pause' : 'Play'}
                  className="w-11 h-11 rounded-full text-white flex items-center justify-center active:scale-95 transition-transform"
                >
                  {isResolving ? (
                    <Loader2 className="w-5 h-5 animate-spin text-[#1DB954]" />
                  ) : hasAudio && isPlaying ? (
                    <Pause className="w-5 h-5 fill-current" />
                  ) : (
                    <Play className="w-5 h-5 fill-current ml-0.5" />
                  )}
                </button>
              </div>
            </div>

            {/* Thin bottom progress strip inside floating card */}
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
        {/* Left: Cover Art, Title, Artist, Like */}
        <div className="flex items-center gap-3 min-w-0 w-[300px]">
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
                <p className="text-xs text-[#B3B3B3] truncate">Load local 320 kbps audio to play</p>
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
              aria-label={!currentSong ? 'Play' : isResolving ? 'Loading full song' : isPlaying ? 'Pause' : 'Play'}
              title={!currentSong ? 'Play' : isResolving ? 'Loading full song' : isPlaying ? 'Pause' : 'Play'}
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

          {currentSong && !hasAudio ? (
            isResolving ? (
              <div className="flex items-center gap-2 text-[11px] font-medium text-[#1DB954]">
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>Loading full Tamil song...</span>
              </div>
            ) : (
              <div className="flex items-center gap-3">
                {onScrapeSong ? (
                  <button
                    type="button"
                    onClick={() => onScrapeSong(currentSong)}
                    className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#1DB954] hover:text-[#1ED760] transition-colors"
                  >
                    <PlugZap className="w-3.5 h-3.5" />
                    <span>Play Full Song</span>
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={() => onAttachLocalFile(currentSong)}
                  className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[#B3B3B3] hover:text-white transition-colors"
                >
                  <HardDriveUpload className="w-3.5 h-3.5" />
                  <span>Attach Local MP3 ({formatDuration(effectiveDuration)})</span>
                </button>
              </div>
            )
          ) : (
            <div className="w-full flex items-center gap-2">
              <span className="font-mono-tabular text-[11px] text-[#B3B3B3] w-9 text-right">
                {formatDuration(currentTime)}
              </span>
              <input
                type="range"
                aria-label="Seek audio position"
                min={0}
                max={effectiveDuration || 100}
                value={Math.min(currentTime, effectiveDuration || 100)}
                disabled={!currentSong || !hasAudio}
                onChange={(e) => onSeek(Number(e.target.value))}
                className="player-slider flex-1 h-1 rounded-full"
                style={{
                  background: `linear-gradient(to right, #ffffff ${progressPct}%, rgba(255,255,255,0.22) ${progressPct}%)`,
                }}
              />
              <span className="font-mono-tabular text-[11px] text-[#B3B3B3] w-9">
                {formatDuration(effectiveDuration)}
              </span>
            </div>
          )}
        </div>

        {/* Right: Now Playing View, Queue Sidebar Toggle, Volume & Fullscreen */}
        <div className="flex items-center justify-end gap-2 w-[300px]">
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
}
