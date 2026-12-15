import { Clock, HardDrive, Heart, Pause, Play, Plus } from 'lucide-react';
import type { Song } from '../types/music';
import { formatDuration } from '../utils/tamilPlaylistEngine';
import { CoverArt } from './CoverArt';

interface TrackTableProps {
  songs: Song[];
  currentSongId?: string | null;
  isPlaying: boolean;
  likedSongIds: Set<string>;
  onPlaySong: (song: Song, queue: Song[]) => void;
  onToggleLike: (song: Song) => void;
  onRequestAddToPlaylist: (song: Song) => void;
  onSelectArtist?: (artistName: string) => void;
  emptyTitle?: string;
  emptyDescription?: string;
}

export function TrackTable({
  songs,
  currentSongId,
  isPlaying,
  likedSongIds,
  onPlaySong,
  onToggleLike,
  onRequestAddToPlaylist,
  onSelectArtist,
  emptyTitle = 'No Tamil songs found',
  emptyDescription = 'Try searching for a Tamil movie, composer like Anirudh or A.R. Rahman, or switch your mood filter.',
}: TrackTableProps) {
  if (songs.length === 0) {
    return (
      <div className="rounded-xl bg-white/[0.04] px-5 py-10 text-center">
        <p className="font-display text-base sm:text-lg font-semibold text-white">{emptyTitle}</p>
        <p className="mt-1.5 text-xs sm:text-sm text-[#B3B3B3] max-w-md mx-auto">{emptyDescription}</p>
      </div>
    );
  }

  return (
    <div className="w-full">
      {/* Android / Mobile Native Touch Track Rows */}
      <div className="md:hidden divide-y divide-white/[0.04]">
        {songs.map((song) => {
          const isCurrent = currentSongId === song.id;
          const isLiked = likedSongIds.has(song.id);
          const hasLocalAudio = Boolean(song.streamUrl);

          return (
            <div
              key={song.id}
              className={`flex items-center gap-2.5 min-h-[62px] py-1.5 px-1 rounded-lg transition-colors ${
                isCurrent ? 'bg-white/[0.09]' : 'active:bg-white/[0.06]'
              }`}
            >
              <button
                type="button"
                onClick={() => onPlaySong(song, songs)}
                className="flex items-center gap-3 min-w-0 flex-1 text-left py-0.5"
              >
                <div className="relative shrink-0">
                  <CoverArt
                    src={song.imageUrl}
                    alt={`${song.title} album art`}
                    className="w-12 h-12 rounded-md"
                  />
                  {isCurrent && isPlaying ? (
                    <span className="absolute inset-0 rounded-md bg-black/45 flex items-center justify-center">
                      <Pause className="w-4 h-4 text-[#1DB954] fill-[#1DB954]" />
                    </span>
                  ) : null}
                </div>
                <div className="min-w-0 flex-1">
                  <p
                    className={`text-[14px] font-semibold truncate leading-snug ${
                      isCurrent ? 'text-[#1DB954]' : 'text-white'
                    }`}
                  >
                    {song.title}
                  </p>
                  <p className="text-xs text-[#B3B3B3] truncate mt-0.5 flex items-center gap-1.5">
                    {hasLocalAudio ? (
                      <HardDrive className="w-3 h-3 text-[#1DB954] shrink-0" aria-hidden="true" />
                    ) : null}
                    <span className="truncate">
                      {song.artist}
                      {song.bitrateLabel ? ` · ${song.bitrateLabel}` : ''}
                    </span>
                  </p>
                </div>
              </button>

              <div className="flex items-center shrink-0">
                <button
                  type="button"
                  onClick={() => onToggleLike(song)}
                  aria-label={isLiked ? `Remove ${song.title} from Liked Songs` : `Like ${song.title}`}
                  className={`w-11 h-11 rounded-full flex items-center justify-center transition-colors ${
                    isLiked ? 'text-[#1DB954]' : 'text-[#B3B3B3] active:text-white'
                  }`}
                >
                  <Heart className={`w-[18px] h-[18px] ${isLiked ? 'fill-[#1DB954]' : ''}`} />
                </button>
                <button
                  type="button"
                  onClick={() => onRequestAddToPlaylist(song)}
                  aria-label={`Add ${song.title} to playlist`}
                  className="w-11 h-11 rounded-full text-[#B3B3B3] active:text-white flex items-center justify-center transition-colors"
                >
                  <Plus className="w-5 h-5" />
                </button>
              </div>
            </div>
          );
        })}
      </div>

      {/* Desktop Spotify Track Table */}
      <div className="hidden md:block w-full overflow-x-auto">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-white/[0.08] text-xs font-medium text-[#B3B3B3]">
              <th className="py-2.5 pl-3 pr-2 w-10 text-center font-normal">#</th>
              <th className="py-2.5 px-2.5 font-normal">Title</th>
              <th className="py-2.5 px-2.5 font-normal">Album</th>
              <th className="py-2.5 px-2.5 hidden xl:table-cell font-normal">Audio</th>
              <th className="py-2.5 pl-2 pr-4 text-right w-32 font-normal">
                <span className="sr-only">Duration</span>
                <Clock className="w-4 h-4 inline-block text-[#B3B3B3]" />
              </th>
            </tr>
          </thead>
          <tbody>
            {songs.map((song, idx) => {
              const isCurrent = currentSongId === song.id;
              const isLiked = likedSongIds.has(song.id);
              const hasLocalAudio = Boolean(song.streamUrl);

              return (
                <tr
                  key={song.id}
                  onDoubleClick={() => onPlaySong(song, songs)}
                  className={`group rounded-md transition-colors duration-100 ${
                    isCurrent ? 'bg-white/[0.10]' : 'hover:bg-white/[0.07]'
                  }`}
                >
                  <td className="py-2 pl-3 pr-2 text-center w-10 rounded-l-md">
                    <button
                      type="button"
                      onClick={() => onPlaySong(song, songs)}
                      aria-label={isCurrent && isPlaying ? `Pause ${song.title}` : `Play ${song.title}`}
                      className="w-7 h-7 inline-flex items-center justify-center rounded text-white focus-visible:outline-2 focus-visible:outline-[#1DB954]"
                    >
                      {isCurrent && isPlaying ? (
                        <Pause className="w-3.5 h-3.5 text-[#1DB954] fill-[#1DB954]" />
                      ) : (
                        <>
                          <span
                            className={`font-mono-tabular text-sm group-hover:hidden ${
                              isCurrent ? 'text-[#1DB954] font-semibold' : 'text-[#B3B3B3]'
                            }`}
                          >
                            {idx + 1}
                          </span>
                          <Play className="w-3.5 h-3.5 hidden group-hover:inline-block fill-current text-white" />
                        </>
                      )}
                    </button>
                  </td>

                  <td className="py-2 px-2.5 max-w-[290px]">
                    <div className="flex items-center gap-3 min-w-0">
                      <CoverArt
                        src={song.imageUrl}
                        alt={`${song.title} album art`}
                        className="w-10 h-10 rounded shrink-0"
                      />
                      <div className="min-w-0 flex-1">
                        <button
                          type="button"
                          onClick={() => onPlaySong(song, songs)}
                          className={`block w-full text-left text-sm font-medium truncate hover:underline ${
                            isCurrent ? 'text-[#1DB954]' : 'text-white'
                          }`}
                        >
                          {song.title}
                        </button>
                        {onSelectArtist ? (
                          <button
                            type="button"
                            onClick={() =>
                              onSelectArtist(
                                song.composer.split(',')[0]?.trim() ||
                                  song.artist.split(',')[0]?.trim() ||
                                  song.artist
                              )
                            }
                            className="block max-w-full text-left text-xs text-[#B3B3B3] hover:text-white hover:underline truncate mt-0.5"
                          >
                            {song.artist}
                          </button>
                        ) : (
                          <p className="text-xs text-[#B3B3B3] truncate mt-0.5">{song.artist}</p>
                        )}
                      </div>
                    </div>
                  </td>

                  <td className="py-2 px-2.5 max-w-[200px]">
                    <p className="text-sm text-[#B3B3B3] group-hover:text-white truncate transition-colors">
                      {song.album}
                    </p>
                  </td>

                  <td className="py-2 px-2.5 hidden xl:table-cell">
                    <span
                      className={`text-xs whitespace-nowrap font-mono-tabular ${
                        hasLocalAudio ? 'text-[#1DB954] font-medium' : 'text-[#A7A7A7]'
                      }`}
                    >
                      {song.bitrateLabel ? `${song.sourceLabel} · ${song.bitrateLabel}` : song.sourceLabel}
                    </span>
                  </td>

                  <td className="py-2 pl-2 pr-4 text-right whitespace-nowrap rounded-r-md">
                    <div className="inline-flex items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => onToggleLike(song)}
                        aria-label={isLiked ? `Remove ${song.title} from Liked Songs` : `Like ${song.title}`}
                        className={`p-1 rounded transition-opacity focus-visible:outline-2 focus-visible:outline-[#1DB954] ${
                          isLiked
                            ? 'text-[#1DB954] opacity-100'
                            : 'text-[#B3B3B3] hover:text-white opacity-0 group-hover:opacity-100'
                        }`}
                      >
                        <Heart className={`w-4 h-4 ${isLiked ? 'fill-[#1DB954]' : ''}`} />
                      </button>

                      <button
                        type="button"
                        onClick={() => onRequestAddToPlaylist(song)}
                        aria-label={`Add ${song.title} to playlist`}
                        className="p-1 rounded text-[#B3B3B3] hover:text-white opacity-0 group-hover:opacity-100 transition-opacity focus-visible:outline-2 focus-visible:outline-[#1DB954]"
                      >
                        <Plus className="w-4 h-4" />
                      </button>

                      <span className="font-mono-tabular text-xs text-[#B3B3B3] w-10 text-right">
                        {formatDuration(song.durationSec)}
                      </span>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
