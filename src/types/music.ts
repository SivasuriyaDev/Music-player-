export type TamilMood = 'kuthu' | 'melody' | 'romantic' | 'retro' | 'mass' | 'devotional';

export type SongSourceType =
  | 'spotify-catalog'
  | 'local-file'
  | 'custom-audio'
  | 'gaana-hls'
  | 'jiosaavn-aac';

export interface Song {
  id: string;
  title: string;
  artist: string;
  album: string;
  composer: string;
  year: string;
  durationSec: number;
  language: 'tamil';
  mood: TamilMood;
  imageUrl: string;
  streamUrl: string;
  isHls?: boolean;
  spotifyTrackId?: string;
  spotifyUrl?: string;
  sourceType: SongSourceType;
  sourceLabel: string;
  bitrateLabel?: string;
  isPreview?: boolean;
  playCount?: number;
  movie?: string;
  lyricist?: string;
  sourceReference?: string;
}

export interface AutoPlaylistRule {
  mood?: TamilMood | 'all';
  composer?: string;
  era?: 'all' | 'latest' | '2010s' | '2000s' | '90s';
  query?: string;
  limit?: number;
}

export interface Playlist {
  id: string;
  name: string;
  description: string;
  coverUrl?: string;
  accentColor: string;
  isAuto: boolean;
  isDailyMix?: boolean;
  dailyDateKey?: string;
  badgeLabel?: string;
  updatedAt?: string;
  isSpotifyMatched?: boolean;
  spotifyPlaylistId?: string;
  spotifyUrl?: string;
  sourceNote?: string;
  autoRule?: AutoPlaylistRule;
  songs: Song[];
  createdAt: string;
}

export interface VisitedSpotifyPlaylistSummary {
  spotifyId: string;
  name: string;
  category: string;
  trackCount: number;
  spotifyUrl: string;
  coverUrl?: string;
}

export interface DailyEngineSyncStatus {
  dateKey: string;
  lastSyncedAt: string;
  nextAutoSyncAt: string;
  spotifyPlaylistsVisited: VisitedSpotifyPlaylistSummary[];
  newSongsCount: number;
  updatedPlaylistsCount: number;
  dailyMixesCount: number;
  totalUniqueSongs: number;
  sourceMode: 'spotify-live' | 'cached-snapshot' | 'fallback';
}

export type SpotifyDirectoryCategory =
  | 'Trending'
  | 'Composers & Singers'
  | 'Romance & Chill'
  | 'Party & BGM'
  | 'Era';

export interface SpotifyDirectoryItem {
  id: string;
  name: string;
  description: string;
  category: SpotifyDirectoryCategory;
  accentColor: string;
  coverUrl?: string;
  spotifyPlaylistId: string;
  searchQuery: string;
  estimatedTracks: number;
  official?: boolean;
}

export type RepeatMode = 'off' | 'all' | 'one';

export interface SpotifySearchResult {
  spotifyId: string;
  name: string;
  coverUrl: string;
  spotifyUrl: string;
  source: 'spotify-live' | 'directory';
}

export type ActiveView =
  | 'home'
  | 'search'
  | 'spotify'
  | 'player'
  | 'playlist'
  | 'liked'
  | 'library'
  | 'artist';

export interface CustomMp3Input {
  title: string;
  artist: string;
  album?: string;
  mp3Url: string;
  targetPlaylistId?: string;
}

export interface PlayingPlaylistContext {
  id: string;
  name: string;
  kind: 'playlist' | 'liked';
}

