import { Play, Search, Sparkles, X } from 'lucide-react';
import { memo, useEffect, useState } from 'react';
import type { Song, TamilMood } from '../types/music';
import { formatDuration } from '../utils/tamilPlaylistEngine';
import { CoverArt } from './CoverArt';
import { TrackTable } from './TrackTable';

interface SearchViewProps {
  query: string;
  results: Song[];
  loading: boolean;
  error: string | null;
  currentSongId?: string | null;
  isPlaying: boolean;
  likedSongIds: Set<string>;
  isSongDownloaded: (song: Song) => boolean;
  downloadingSongIds: Set<string>;
  onDownloadSong: (song: Song) => void;
  onDeleteOfflineSong: (song: Song) => void;
  onSearch: (query: string) => void;
  onSelectArtist: (artistName: string) => void;
  onPlaySong: (song: Song, queue: Song[]) => void;
  onToggleLike: (song: Song) => void;
  onRequestAddToPlaylist: (song: Song) => void;
  onCreatePlaylistFromResults: (title: string, songs: Song[]) => void;
}

const COMPOSERS = [
  'Anirudh Ravichander',
  'A.R. Rahman',
  'Yuvan Shankar Raja',
  'Harris Jayaraj',
  'Ilaiyaraaja',
  'G.V. Prakash Kumar',
  'Santhosh Narayanan',
];

const MOOD_FILTERS: Array<{ id: TamilMood | 'all'; label: string }> = [
  { id: 'all', label: 'All Moods' },
  { id: 'kuthu', label: 'Kuthu' },
  { id: 'mass', label: 'Mass' },
  { id: 'melody', label: 'Melody' },
  { id: 'retro', label: 'Retro' },
  { id: 'romantic', label: 'Romantic' },
];

const BROWSE_TILES = [
  { title: 'Kuthu & Dance', query: 'Tamil kuthu dance hits', bg: 'from-orange-500 to-rose-700' },
  { title: 'Tamil Romance', query: 'Tamil romantic melody', bg: 'from-pink-500 to-purple-800' },
  { title: 'Mass & BGM', query: 'Anirudh mass BGM Tamil', bg: 'from-emerald-500 to-teal-900' },
  { title: '90s Evergreen', query: 'Ilaiyaraaja 90s Tamil', bg: 'from-amber-500 to-red-800' },
  { title: '2000s Nostalgia', query: 'Harris Jayaraj Yuvan 2000s', bg: 'from-sky-500 to-indigo-800' },
  { title: 'Tamil Lofi & Chill', query: 'Tamil chill late night melody', bg: 'from-teal-500 to-emerald-900' },
  { title: 'Anirudh Universe', query: 'Anirudh Ravichander Tamil', bg: 'from-lime-500 to-emerald-800' },
  { title: 'A.R. Rahman Gems', query: 'A.R. Rahman Tamil hits', bg: 'from-cyan-500 to-blue-800' },
  { title: 'Yuvan Melodies', query: 'Yuvan Shankar Raja Tamil', bg: 'from-violet-500 to-fuchsia-900' },
  { title: 'Ilaiyaraaja Gold', query: 'Ilaiyaraaja Tamil classics', bg: 'from-rose-500 to-amber-800' },
  { title: 'Harris Melodies', query: 'Harris Jayaraj Tamil', bg: 'from-blue-500 to-teal-800' },
  { title: 'Indie & Folk Tamil', query: 'Santhosh Narayanan Tamil', bg: 'from-yellow-500 to-orange-800' },
];

export const SearchView = memo(function SearchView({
  query,
  results,
  loading,
  error,
  currentSongId,
  isPlaying,
  likedSongIds,
  isSongDownloaded,
  downloadingSongIds,
  onDownloadSong,
  onDeleteOfflineSong,
  onSearch,
  onSelectArtist,
  onPlaySong,
  onToggleLike,
  onRequestAddToPlaylist,
  onCreatePlaylistFromResults,
}: SearchViewProps) {
  const [inputValue, setInputValue] = useState(query);
  const [moodFilter, setMoodFilter] = useState<TamilMood | 'all'>('all');

  useEffect(() => {
    setInputValue(query);
    setMoodFilter('all');
  }, [query]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!inputValue.trim()) return;
    onSearch(inputValue.trim());
  };

  const filteredResults =
    moodFilter === 'all' ? results : results.filter((s) => s.mood === moodFilter);

  const topResult = filteredResults[0] ?? null;
  const topQuickSongs = filteredResults.slice(0, 4);

  return (
    <div className="space-y-5 sm:space-y-6 pb-8 sm:pb-10">
      <div className="hidden lg:block">
        <h1 className="font-display text-3xl font-bold text-white">Search Tamil Songs</h1>
        <p className="mt-1 text-sm text-zinc-400">
          Search across Tamil movies, albums, and Kollywood music directors.
        </p>
      </div>

      {/* Android-Style Prominent Search Input */}
      <form onSubmit={handleSubmit} className="flex flex-col sm:flex-row gap-2.5 sm:gap-3">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-zinc-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <label htmlFor="tamil-search-input" className="sr-only">
            Search Tamil songs, movies, or music directors
          </label>
          <input
            id="tamil-search-input"
            type="text"
            value={inputValue}
            onChange={(e) => setInputValue(e.target.value)}
            placeholder="Songs, movies, or Tamil composers..."
            className="w-full min-h-[46px] pl-10 pr-10 py-2.5 rounded-xl bg-[#242424] border border-white/10 text-sm text-white placeholder:text-zinc-400 focus:outline-none focus:border-[#1DB954]"
          />
          {inputValue ? (
            <button
              type="button"
              onClick={() => setInputValue('')}
              aria-label="Clear search query"
              className="absolute right-1.5 top-1/2 -translate-y-1/2 w-8 h-8 rounded-full text-zinc-400 hover:text-white flex items-center justify-center"
            >
              <X className="w-4 h-4" />
            </button>
          ) : null}
        </div>
        <button
          type="submit"
          className="min-h-[46px] px-5 py-2.5 rounded-xl bg-[#1DB954] hover:bg-[#1ED760] text-black text-sm font-bold transition-colors whitespace-nowrap"
        >
          Search
        </button>
      </form>

      {/* Quick Composer Swipeable Strip */}
      <div className="space-y-2">
        <p className="text-xs font-medium text-zinc-400">Browse by Tamil Composer</p>
        <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-0.5 -mx-4 px-4 sm:mx-0 sm:px-0 sm:flex-wrap">
          {COMPOSERS.map((composer) => (
            <button
              key={composer}
              type="button"
              onClick={() => {
                setInputValue(composer);
                onSearch(composer);
              }}
              className={`min-h-[36px] shrink-0 px-3.5 py-1.5 rounded-full text-xs font-semibold transition-colors whitespace-nowrap ${
                query.toLowerCase() === composer.toLowerCase()
                  ? 'bg-white text-black'
                  : 'bg-[#242424] text-zinc-200 hover:bg-[#2e2e2e]'
              }`}
            >
              {composer}
            </button>
          ))}
        </div>
      </div>

      {/* Mood Filter + Save Search as Playlist */}
      {results.length > 0 ? (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
          <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-0.5 -mx-4 px-4 sm:mx-0 sm:px-0">
            {MOOD_FILTERS.map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => setMoodFilter(m.id)}
                className={`min-h-[34px] shrink-0 px-3 py-1 rounded-full text-xs font-semibold transition-colors whitespace-nowrap ${
                  moodFilter === m.id
                    ? 'bg-white text-black'
                    : 'bg-[#242424] text-zinc-300 hover:text-white'
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            disabled={filteredResults.length === 0}
            onClick={() =>
              onCreatePlaylistFromResults(
                query ? `${query} · Tamil Auto-Mix` : 'Tamil Search Mix',
                filteredResults
              )
            }
            className="min-h-[38px] inline-flex items-center justify-center gap-1.5 px-4 py-1.5 rounded-full bg-[#242424] hover:bg-[#2e2e2e] text-xs font-semibold text-[#1DB954] transition-colors disabled:opacity-40 whitespace-nowrap"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>Save as Playlist ({filteredResults.length})</span>
          </button>
        </div>
      ) : null}

      {/* Error */}
      {error ? (
        <div className="rounded-xl border border-red-500/30 bg-red-950/30 px-4 py-3 text-sm text-red-200">
          {error}
        </div>
      ) : null}

      {/* Loading / Browse All Grid / Top Result + Table */}
      {loading ? (
        <div className="space-y-2">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="h-14 rounded-lg bg-[#242424] animate-pulse" />
          ))}
        </div>
      ) : !query && results.length === 0 ? (
        <section aria-labelledby="browse-tamil-genres-heading" className="space-y-3.5 pt-1">
          <h2 id="browse-tamil-genres-heading" className="font-display text-lg sm:text-xl font-bold text-white">
            Browse All Tamil Genres
          </h2>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3 sm:gap-4">
            {BROWSE_TILES.map((tile) => (
              <button
                key={tile.title}
                type="button"
                onClick={() => {
                  setInputValue(tile.query);
                  onSearch(tile.query);
                }}
                className={`relative h-24 sm:h-32 rounded-xl bg-gradient-to-br ${tile.bg} p-3.5 sm:p-4 text-left overflow-hidden border border-white/10 hover:scale-[1.02] active:scale-[0.99] transition-transform`}
              >
                <span className="font-display text-[15px] sm:text-lg font-bold text-white block max-w-[140px] leading-tight">
                  {tile.title}
                </span>
                <span
                  aria-hidden="true"
                  className="absolute -right-3 -bottom-3 w-14 h-14 sm:w-16 sm:h-16 rounded-lg bg-black/25 rotate-12 border border-white/15"
                />
              </button>
            ))}
          </div>
        </section>
      ) : (
        <div className="space-y-5">
          {/* Top Result + Quick Songs Split */}
          {topResult ? (
            <div className="grid grid-cols-1 lg:grid-cols-5 gap-4">
              <div className="lg:col-span-2 rounded-xl bg-[#1E1E1E] hover:bg-[#242424] border border-white/[0.07] p-4 sm:p-5 flex flex-col justify-between group transition-colors">
                <p className="text-xs font-medium text-zinc-400 mb-3">Top Result</p>
                <div className="flex items-center gap-4">
                  <CoverArt
                    src={topResult.imageUrl}
                    alt={topResult.title}
                    className="w-20 h-20 sm:w-24 sm:h-24 rounded-xl shadow-xl shrink-0"
                  />
                  <div className="min-w-0 flex-1">
                    <button
                      type="button"
                      onClick={() => onPlaySong(topResult, filteredResults)}
                      className="font-display text-lg sm:text-xl font-bold text-white truncate block max-w-full text-left hover:underline"
                    >
                      {topResult.title}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        onSelectArtist(
                          topResult.composer.split(',')[0]?.trim() ||
                            topResult.artist.split(',')[0]?.trim() ||
                            topResult.artist
                        )
                      }
                      className="text-sm text-zinc-300 hover:text-white hover:underline truncate block max-w-full text-left mt-0.5"
                    >
                      {topResult.artist}
                    </button>
                    <p className="text-xs text-zinc-500 mt-1 font-mono-tabular truncate">
                      {topResult.album} {topResult.year ? `· ${topResult.year}` : ''}
                    </p>
                  </div>
                </div>
                <div className="mt-4 flex justify-end">
                  <button
                    type="button"
                    onClick={() => onPlaySong(topResult, filteredResults)}
                    className="min-h-[40px] inline-flex items-center gap-2 px-4 py-2 rounded-full bg-[#1DB954] hover:bg-[#1ED760] text-black text-xs font-bold transition-colors"
                  >
                    <Play className="w-3.5 h-3.5 fill-current" />
                    <span>Play Top Result</span>
                  </button>
                </div>
              </div>

              <div className="hidden lg:block lg:col-span-3 rounded-xl bg-zinc-900/60 border border-white/10 p-4 space-y-1.5">
                <p className="text-xs font-medium text-zinc-400 px-2 pb-1">Songs</p>
                {topQuickSongs.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => onPlaySong(s, filteredResults)}
                    className="w-full flex items-center gap-3 p-2 rounded-lg hover:bg-white/[0.06] text-left transition-colors"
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
                ))}
              </div>
            </div>
          ) : null}

          <TrackTable
            songs={filteredResults}
            currentSongId={currentSongId}
            isPlaying={isPlaying}
            likedSongIds={likedSongIds}
            isSongDownloaded={isSongDownloaded}
            downloadingSongIds={downloadingSongIds}
            onDownloadSong={onDownloadSong}
            onDeleteOfflineSong={onDeleteOfflineSong}
            onPlaySong={onPlaySong}
            onToggleLike={onToggleLike}
            onRequestAddToPlaylist={onRequestAddToPlaylist}
            onSelectArtist={onSelectArtist}
            emptyTitle={query ? `No Tamil matches for "${query}"` : 'Search for any Tamil song'}
            emptyDescription="Enter a movie title, song name, or pick a Tamil composer above."
          />
        </div>
      )}
    </div>
  );
});
