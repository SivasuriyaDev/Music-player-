import { HardDriveUpload, Heart, ListMusic, Play, PlugZap, SlidersHorizontal, X } from 'lucide-react';
import { useState } from 'react';
import type { Song } from '../types/music';
import { formatDuration } from '../utils/tamilPlaylistEngine';
import { CoverArt } from './CoverArt';

interface RightPanelProps {
  open: boolean;
  currentSong: Song | null;
  isPlaying: boolean;
  isResolving?: boolean;
  queue: Song[];
  recentlyPlayed: Song[];
  likedSongIds: Set<string>;
  onClose: () => void;
  onPlaySong: (song: Song, queue: Song[]) => void;
  onToggleLike: (song: Song) => void;
  onSelectArtist: (artistName: string) => void;
  onAttachLocalFile: (song?: Song) => void;
  onScrapeSong?: (song: Song) => void;
  onOpenScraperStudio?: () => void;
}

export function RightPanel({
  open,
  currentSong,
  isResolving = false,
  queue,
  recentlyPlayed,
  likedSongIds,
  onClose,
  onPlaySong,
  onToggleLike,
  onSelectArtist,
  onAttachLocalFile,
  onScrapeSong,
  onOpenScraperStudio,
}: RightPanelProps) {
  const [tab, setTab] = useState<'now' | 'queue' | 'recent'>('now');

  if (!open) return null;

  const currentIdx = currentSong ? queue.findIndex((s) => s.id === currentSong.id) : -1;
  const upNext = currentIdx >= 0 ? queue.slice(currentIdx + 1, currentIdx + 20) : queue.slice(0, 20);
  const nextSong = upNext[0] ?? null;
  const primaryComposer =
    currentSong?.composer.split(',')[0]?.trim() || currentSong?.artist.split(',')[0]?.trim() || '';
  const hasAudio = Boolean(currentSong?.streamUrl);

  return (
    <aside
      aria-label="Now Playing and Queue"
      className="hidden xl:flex flex-col w-[320px] shrink-0 h-full bg-[#121212] lg:rounded-lg overflow-hidden"
    >
      {/* Panel Header */}
      <div className="px-4 py-3.5 flex items-center justify-between gap-2 shrink-0">
        {tab === 'now' ? (
          <p className="text-sm font-bold text-white truncate">
            {currentSong ? currentSong.album : 'Now Playing'}
          </p>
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

              <div className="flex items-center justify-between gap-3 pt-1">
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

              {!hasAudio ? (
                <div className="rounded-lg bg-[#242424] border border-white/[0.06] p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-[#1DB954]">
                      {isResolving ? 'Loading Full Track...' : 'Full Track Player'}
                    </span>
                  </div>
                  <p className="text-xs text-zinc-300 leading-relaxed">
                    {isResolving
                      ? `Fetching JioSaavnPy & GaanaPy 320 kbps Tamil audio for "${currentSong.title}"...`
                      : 'Tap Play Full Song to stream via JioSaavnPy & GaanaPy 320 kbps, or attach your local 320 kbps MP3/FLAC file.'}
                  </p>
                  {onScrapeSong ? (
                    <button
                      type="button"
                      disabled={isResolving}
                      onClick={() => onScrapeSong(currentSong)}
                      className="w-full inline-flex items-center justify-center gap-2 px-3.5 py-2 rounded-full bg-[#1DB954] hover:bg-[#1ED760] disabled:opacity-60 text-black text-xs font-bold transition-colors"
                    >
                      <PlugZap className="w-3.5 h-3.5" />
                      <span>{isResolving ? 'Loading...' : 'Play Full Song'}</span>
                    </button>
                  ) : null}
                  <div className="grid grid-cols-2 gap-2 pt-0.5">
                    <button
                      type="button"
                      onClick={() => onAttachLocalFile(currentSong)}
                      className="inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-full bg-white/10 hover:bg-white/15 text-white text-[11px] font-semibold transition-colors"
                    >
                      <HardDriveUpload className="w-3 h-3" />
                      <span>Local MP3</span>
                    </button>
                    {onOpenScraperStudio ? (
                      <button
                        type="button"
                        onClick={onOpenScraperStudio}
                        className="inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-full bg-white/10 hover:bg-white/15 text-white text-[11px] font-semibold transition-colors"
                      >
                        <SlidersHorizontal className="w-3 h-3" />
                        <span>Connectors</span>
                      </button>
                    ) : null}
                  </div>
                </div>
              ) : null}

              {/* Credits Card */}
              <div className="rounded-lg bg-[#242424] p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-sm font-bold text-white">Credits</p>
                  <span className="text-xs text-zinc-400 font-mono-tabular truncate">
                    {currentSong.bitrateLabel
                      ? `${currentSong.sourceLabel} · ${currentSong.bitrateLabel}`
                      : currentSong.sourceLabel}
                  </span>
                </div>

                <div className="space-y-2.5 text-sm">
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <button
                        type="button"
                        onClick={() => primaryComposer && onSelectArtist(primaryComposer)}
                        className="text-sm font-semibold text-white hover:underline truncate block text-left"
                      >
                        {currentSong.composer}
                      </button>
                      <p className="text-xs text-zinc-400">Music Director</p>
                    </div>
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
}
