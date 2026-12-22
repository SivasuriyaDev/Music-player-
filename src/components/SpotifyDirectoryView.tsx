import { ExternalLink, Link2, Loader2, Play, RefreshCw, Search, Sparkles, X } from 'lucide-react';
import { memo, useState } from 'react';
import type {
  DailyEngineSyncStatus,
  Playlist,
  SpotifyDirectoryItem,
  SpotifySearchResult,
} from '../types/music';
import {
  fallbackMatchSpotifyPlaylist,
  fallbackSearchPublicSpotifyPlaylists,
} from '../utils/mobileApiFallback';
import { readJsonSafe, resolveApiUrl } from '../utils/safeFetchJson';
import { sanitizeHttpUrl } from '../utils/tamilPlaylistEngine';
import { CoverArt } from './CoverArt';

interface SpotifyDirectoryViewProps {
  directory: SpotifyDirectoryItem[];
  loadingPlaylistId: string | null;
  dailyEngineStatus?: DailyEngineSyncStatus | null;
  syncingDailyEngine?: boolean;
  onSyncDailyEngine?: () => void;
  onOpenDirectoryPlaylist: (item: SpotifyDirectoryItem) => void;
  onMatchedPlaylist: (playlist: Playlist, summary: string) => void;
}

const CATEGORIES: Array<'All' | SpotifyDirectoryItem['category']> = [
  'All',
  'Trending',
  'Composers & Singers',
  'Romance & Chill',
  'Party & BGM',
  'Era',
];

function isSpotifyUrlOrUri(value: string): boolean {
  const lower = value.trim().toLowerCase();
  return lower.includes('open.spotify.com/') || lower.startsWith('spotify:playlist:');
}

export const SpotifyDirectoryView = memo(function SpotifyDirectoryView({
  directory,
  loadingPlaylistId,
  dailyEngineStatus,
  syncingDailyEngine = false,
  onSyncDailyEngine,
  onOpenDirectoryPlaylist,
  onMatchedPlaylist,
}: SpotifyDirectoryViewProps) {
  const [matcherInput, setMatcherInput] = useState('');
  const [matching, setMatching] = useState(false);
  const [importingId, setImportingId] = useState<string | null>(null);
  const [searchingSpotify, setSearchingSpotify] = useState(false);
  const [liveResults, setLiveResults] = useState<SpotifySearchResult[]>([]);
  const [lastSearchedQuery, setLastSearchedQuery] = useState('');
  const [matchError, setMatchError] = useState<string | null>(null);
  const [category, setCategory] = useState<'All' | SpotifyDirectoryItem['category']>('All');
  const [directoryFilter, setDirectoryFilter] = useState('');

  const isUrlInput = isSpotifyUrlOrUri(matcherInput);

  const runMatchByInput = async (input: string, resultId?: string) => {
    if (resultId) {
      setImportingId(resultId);
    } else {
      setMatching(true);
    }
    setMatchError(null);

    try {
      const res = await fetch(resolveApiUrl('/api/spotify/match'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ input }),
      });
      const data = await readJsonSafe<{
        playlist?: Playlist;
        matchedCount?: number;
        totalExtracted?: number;
        error?: string;
      }>(res);
      if (!res.ok || !data.playlist) {
        throw new Error(data.error || 'Could not load Spotify playlist.');
      }
      const result = data as {
        playlist: Playlist;
        matchedCount: number;
        totalExtracted: number;
      };
      onMatchedPlaylist(
        result.playlist,
        `Loaded ${result.matchedCount} Tamil tracks from "${result.playlist.name}"`
      );
      if (!resultId) {
        setMatcherInput('');
      }
    } catch {
      try {
        const fb = await fallbackMatchSpotifyPlaylist(input);
        onMatchedPlaylist(
          fb.playlist,
          `Loaded ${fb.matchedCount} Tamil tracks from "${fb.playlist.name}"`
        );
        if (!resultId) {
          setMatcherInput('');
        }
      } catch (fallbackErr) {
        setMatchError(
          fallbackErr instanceof Error ? fallbackErr.message : 'Unable to load playlist right now.'
        );
      }
    } finally {
      setMatching(false);
      setImportingId(null);
    }
  };

  const runLiveSpotifySearch = async (query: string) => {
    const clean = query.trim();
    if (!clean) return;
    setSearchingSpotify(true);
    setMatchError(null);
    setLastSearchedQuery(clean);
    try {
      const res = await fetch(resolveApiUrl(`/api/spotify/search?q=${encodeURIComponent(clean)}`));
      const data = await readJsonSafe<{ results?: SpotifySearchResult[]; error?: string }>(res);
      if (!res.ok) {
        throw new Error(data.error || 'Spotify playlist search failed.');
      }
      setLiveResults(data.results ?? []);
      if ((data.results ?? []).length === 0) {
        setMatchError(`No public Spotify playlists found for "${clean}". Try Auto-Build Mix instead.`);
      }
    } catch {
      const fbResults = await fallbackSearchPublicSpotifyPlaylists(clean);
      setLiveResults(fbResults);
      if (fbResults.length === 0) {
        setMatchError(`No Spotify Tamil playlists matched "${clean}". Try Auto-Build Mix instead.`);
      }
    } finally {
      setSearchingSpotify(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = matcherInput.trim();
    if (!clean) {
      setMatchError('Paste a public Spotify playlist URL or enter a Tamil playlist name.');
      return;
    }

    if (isSpotifyUrlOrUri(clean)) {
      await runMatchByInput(clean);
    } else {
      await runLiveSpotifySearch(clean);
    }
  };

  const normalizedDirFilter = directoryFilter.trim().toLowerCase();
  const filteredDirectory = directory.filter((item) => {
    if (category !== 'All' && item.category !== category) return false;
    if (!normalizedDirFilter) return true;
    return `${item.name} ${item.description} ${item.category} ${item.searchQuery}`
      .toLowerCase()
      .includes(normalizedDirFilter);
  });

  return (
    <div className="space-y-6 sm:space-y-8 pb-8 sm:pb-10">
      {/* Header & Live Spotify Playlist Finder */}
      <section className="rounded-2xl bg-gradient-to-br from-emerald-950/55 via-[#181818] to-[#181818] border border-white/10 p-4 sm:p-7">
        <div className="max-w-5xl">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <p className="text-xs font-semibold text-[#1DB954]">
                {directory.length} Curated Spotify Tamil Playlists · Full Audio &amp; Offline Ready
              </p>
              <h1 className="mt-1.5 font-display text-xl sm:text-3xl font-bold text-white tracking-tight text-balance">
                Spotify Tamil Playlist Directory
              </h1>
              <p className="mt-1.5 text-xs sm:text-sm text-zinc-300">
                Open any curated or live-imported Spotify Tamil playlist to stream full tracks or save playlists for offline playback.
              </p>
            </div>
            {onSyncDailyEngine ? (
              <div className="flex flex-col items-start sm:items-end gap-1 shrink-0">
                <button
                  type="button"
                  onClick={onSyncDailyEngine}
                  disabled={syncingDailyEngine}
                  className="min-h-[40px] inline-flex items-center gap-2 px-4 py-2 rounded-full bg-white/10 hover:bg-white/15 border border-white/15 text-xs font-semibold text-white transition-colors disabled:opacity-60 whitespace-nowrap"
                >
                  <RefreshCw className={`w-3.5 h-3.5 text-[#1DB954] ${syncingDailyEngine ? 'animate-spin' : ''}`} />
                  <span>{syncingDailyEngine ? 'Visiting Spotify...' : 'Sync New Songs & Daily Mixes'}</span>
                </button>
                {dailyEngineStatus ? (
                  <p className="text-[11px] text-zinc-400">
                    Visited {dailyEngineStatus.spotifyPlaylistsVisited.length} Spotify lists · {dailyEngineStatus.newSongsCount} new tracks
                  </p>
                ) : null}
              </div>
            ) : null}
          </div>

          <form onSubmit={handleSubmit} className="mt-4 flex flex-col sm:flex-row gap-2.5 sm:gap-3">
            <div className="relative flex-1">
              {isUrlInput ? (
                <Link2 className="w-4 h-4 text-[#1DB954] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              ) : (
                <Search className="w-4 h-4 text-zinc-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              )}
              <label htmlFor="spotify-matcher-input" className="sr-only">
                Search Spotify playlists or paste Spotify playlist link
              </label>
              <input
                id="spotify-matcher-input"
                type="text"
                value={matcherInput}
                onChange={(e) => setMatcherInput(e.target.value)}
                placeholder="Search 'Anirudh', 'Tamil Romance', or paste playlist URL..."
                className="w-full min-h-[44px] pl-10 pr-9 py-2.5 rounded-xl bg-zinc-950 border border-white/15 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-[#1DB954]"
              />
              {matcherInput ? (
                <button
                  type="button"
                  onClick={() => {
                    setMatcherInput('');
                    setLiveResults([]);
                    setLastSearchedQuery('');
                    setMatchError(null);
                  }}
                  aria-label="Clear Spotify search input"
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 w-8 h-8 rounded-full text-zinc-400 hover:text-white flex items-center justify-center"
                >
                  <X className="w-4 h-4" />
                </button>
              ) : null}
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="submit"
                disabled={searchingSpotify || matching}
                className="flex-1 sm:flex-none min-h-[44px] inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-[#1DB954] hover:bg-[#1ED760] text-black text-sm font-bold transition-colors disabled:opacity-50 whitespace-nowrap"
              >
                {searchingSpotify || matching ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>{isUrlInput ? 'Loading...' : 'Finding...'}</span>
                  </>
                ) : isUrlInput ? (
                  <>
                    <Sparkles className="w-4 h-4" />
                    <span>Import Playlist</span>
                  </>
                ) : (
                  <>
                    <Search className="w-4 h-4" />
                    <span>Find Playlists</span>
                  </>
                )}
              </button>

              {!isUrlInput && matcherInput.trim() ? (
                <button
                  type="button"
                  disabled={matching || searchingSpotify}
                  onClick={() => runMatchByInput(matcherInput.trim())}
                  className="min-h-[44px] inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-100 text-sm font-medium transition-colors disabled:opacity-50 whitespace-nowrap"
                  title="Generate a Tamil playlist directly from this title"
                >
                  <Sparkles className="w-4 h-4 text-[#1DB954]" />
                  <span>Auto-Build</span>
                </button>
              ) : null}
            </div>
          </form>

          <div className="mt-3 flex items-center gap-2 overflow-x-auto no-scrollbar pb-0.5 text-xs text-zinc-400">
            <span className="shrink-0">Quick find:</span>
            {['Hot Hits Tamil', 'Ilaiyaraaja Tamil', 'Yuvan Sad Songs', '90s Tamil Romance'].map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => {
                  setMatcherInput(preset);
                  runLiveSpotifySearch(preset);
                }}
                className="shrink-0 px-3 py-1.5 rounded-full bg-white/[0.07] hover:bg-white/12 text-zinc-200 transition-colors whitespace-nowrap"
              >
                {preset}
              </button>
            ))}
          </div>

          {matchError ? <p className="mt-3 text-xs text-red-400">{matchError}</p> : null}
        </div>
      </section>

      {/* Live Spotify Search Results */}
      {(searchingSpotify || liveResults.length > 0) ? (
        <section aria-labelledby="live-spotify-results-heading" className="space-y-4">
          <div className="flex items-center justify-between gap-4">
            <div className="min-w-0">
              <h2 id="live-spotify-results-heading" className="font-display text-lg sm:text-xl font-bold text-white truncate">
                {searchingSpotify
                  ? `Searching playlists for "${lastSearchedQuery}"...`
                  : `Results for "${lastSearchedQuery}"`}
              </h2>
              <p className="text-xs text-zinc-400 mt-0.5">
                Tap Import to open the playlist, play full tracks, or download for offline listening
              </p>
            </div>
            {liveResults.length > 0 ? (
              <button
                type="button"
                onClick={() => {
                  setLiveResults([]);
                  setLastSearchedQuery('');
                }}
                className="text-xs text-zinc-400 hover:text-white transition-colors shrink-0"
              >
                Clear
              </button>
            ) : null}
          </div>

          {searchingSpotify ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 sm:gap-4">
              {Array.from({ length: 6 }).map((_, idx) => (
                <div
                  key={idx}
                  className="rounded-xl bg-zinc-900/70 border border-white/[0.06] p-4 flex items-center gap-3.5 animate-pulse"
                >
                  <div className="w-16 h-16 rounded-lg bg-zinc-800 shrink-0" />
                  <div className="flex-1 space-y-2">
                    <div className="h-4 w-3/4 rounded bg-zinc-800" />
                    <div className="h-3 w-1/2 rounded bg-zinc-800" />
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 2xl:grid-cols-3 gap-3 sm:gap-4">
              {liveResults.map((item) => {
                const isImporting = importingId === item.spotifyId;
                return (
                  <div
                    key={item.spotifyId}
                    className="rounded-xl bg-zinc-900/75 hover:bg-zinc-900 border border-white/[0.08] p-3.5 sm:p-4 flex flex-col justify-between gap-3.5 transition-colors"
                  >
                    <div className="flex items-start gap-3 min-w-0">
                      <CoverArt
                        src={item.coverUrl}
                        alt={item.name}
                        className="w-16 h-16 rounded-lg shrink-0"
                      />
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-semibold text-white line-clamp-2">{item.name}</p>
                        <p className="mt-1 text-xs text-zinc-400">
                          {item.source === 'spotify-live' ? 'Live Spotify Playlist' : 'Curated Tamil Directory'}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-3 pt-2 border-t border-white/[0.06]">
                      {sanitizeHttpUrl(item.spotifyUrl) ? (
                        <a
                          href={sanitizeHttpUrl(item.spotifyUrl)!}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-xs text-zinc-400 hover:text-white transition-colors whitespace-nowrap shrink-0"
                        >
                          <span>Spotify</span>
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      ) : (
                        <span className="text-xs text-zinc-500">Spotify</span>
                      )}
                      <button
                        type="button"
                        disabled={Boolean(importingId)}
                        onClick={() => runMatchByInput(item.spotifyUrl, item.spotifyId)}
                        className="min-h-[36px] inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[#1DB954] hover:bg-[#1ED760] text-black text-xs font-bold transition-colors disabled:opacity-50 whitespace-nowrap shrink-0"
                      >
                        {isImporting ? (
                          <>
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            <span>Loading...</span>
                          </>
                        ) : (
                          <>
                            <Play className="w-3.5 h-3.5 fill-current" />
                            <span>Import</span>
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      ) : null}

      {/* All Spotify Tamil Playlists Directory */}
      <section aria-labelledby="all-spotify-tamil-heading" className="space-y-4">
        <div className="space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
            <div>
              <h2 id="all-spotify-tamil-heading" className="font-display text-lg sm:text-xl font-bold text-white">
                All Tamil Playlists ({filteredDirectory.length})
              </h2>
              <p className="hidden sm:block text-xs text-zinc-400 mt-0.5">
                Tap any playlist to open its full tracklist and listen online or offline
              </p>
            </div>

            <div className="relative w-full sm:w-64">
              <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <label htmlFor="spotify-directory-filter" className="sr-only">
                Filter Spotify Tamil playlists
              </label>
              <input
                id="spotify-directory-filter"
                type="text"
                value={directoryFilter}
                onChange={(e) => setDirectoryFilter(e.target.value)}
                placeholder="Filter by composer, singer, or era..."
                className="w-full min-h-[40px] pl-8 pr-8 py-2 rounded-lg bg-[#242424] border border-white/10 text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:border-[#1DB954]"
              />
              {directoryFilter ? (
                <button
                  type="button"
                  onClick={() => setDirectoryFilter('')}
                  aria-label="Clear playlist filter"
                  className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-zinc-400 hover:text-white"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              ) : null}
            </div>
          </div>

          <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-0.5 -mx-4 px-4 sm:mx-0 sm:px-0">
            {CATEGORIES.map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setCategory(cat)}
                className={`min-h-[36px] px-3.5 py-1.5 rounded-full text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                  category === cat
                    ? 'bg-white text-black'
                    : 'bg-[#242424] text-zinc-300 hover:bg-[#2e2e2e]'
                }`}
              >
                {cat}
              </button>
            ))}
          </div>
        </div>

        {filteredDirectory.length === 0 ? (
          <div className="rounded-xl bg-zinc-900/50 border border-white/[0.06] p-8 text-center">
            <p className="text-sm font-medium text-white">No Tamil playlists matched &ldquo;{directoryFilter}&rdquo;</p>
            <p className="text-xs text-zinc-400 mt-1">
              Clear the filter or search public Spotify playlists above.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3 sm:gap-4">
            {filteredDirectory.map((item) => {
              const isLoading = loadingPlaylistId === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onOpenDirectoryPlaylist(item)}
                  disabled={Boolean(loadingPlaylistId)}
                  className="group text-left rounded-xl bg-zinc-900/70 hover:bg-zinc-900 border border-white/[0.06] p-2.5 sm:p-3.5 transition-colors flex flex-col disabled:opacity-70"
                >
                  <div className="relative mb-2.5 sm:mb-3 w-full">
                    <CoverArt
                      src={item.coverUrl}
                      alt={item.name}
                      accentColor={item.accentColor}
                      className="w-full aspect-square rounded-lg"
                    />
                    <span className="hidden sm:flex absolute right-2 bottom-2 w-10 h-10 rounded-full bg-[#1DB954] text-black items-center justify-center shadow-xl opacity-0 translate-y-1 group-hover:opacity-100 group-hover:translate-y-0 transition-all">
                      {isLoading ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <Play className="w-4 h-4 fill-current ml-0.5" />
                      )}
                    </span>
                  </div>
                  <p className="font-semibold text-[13px] sm:text-sm text-white truncate w-full">{item.name}</p>
                  <p className="mt-0.5 sm:mt-1 text-[11px] sm:text-xs text-zinc-400 line-clamp-2 flex-1">{item.description}</p>
                  <p className="mt-1.5 text-[11px] text-zinc-500 font-mono-tabular truncate w-full">
                    {item.official ? 'Official' : item.category} · {item.estimatedTracks} tracks
                  </p>
                </button>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
});
