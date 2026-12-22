import { BadgeCheck, Play, Shuffle, Sparkles } from 'lucide-react';
import { memo } from 'react';
import type { Playlist, Song } from '../types/music';
import { CoverArt } from './CoverArt';
import { TrackTable } from './TrackTable';

interface ArtistProfileData {
  name: string;
  tracks: Song[];
  albums: Array<{ name: string; year: string; imageUrl: string; trackCount: number }>;
}

interface ArtistViewProps {
  profile: ArtistProfileData | null;
  loading: boolean;
  currentSongId?: string | null;
  isPlaying: boolean;
  likedSongIds: Set<string>;
  isSongDownloaded: (song: Song) => boolean;
  downloadingSongIds: Set<string>;
  onDownloadSong: (song: Song) => void;
  onDeleteOfflineSong: (song: Song) => void;
  onPlaySong: (song: Song, queue: Song[]) => void;
  onPlayPlaylist: (playlist: Playlist, shuffle?: boolean) => void;
  onToggleLike: (song: Song) => void;
  onRequestAddToPlaylist: (song: Song) => void;
  onSaveArtistPlaylist: (name: string, songs: Song[]) => void;
  onSearchAlbum: (albumName: string) => void;
}

export const ArtistView = memo(function ArtistView({
  profile,
  loading,
  currentSongId,
  isPlaying,
  likedSongIds,
  isSongDownloaded,
  downloadingSongIds,
  onDownloadSong,
  onDeleteOfflineSong,
  onPlaySong,
  onPlayPlaylist,
  onToggleLike,
  onRequestAddToPlaylist,
  onSaveArtistPlaylist,
  onSearchAlbum,
}: ArtistViewProps) {
  if (loading || !profile) {
    return (
      <div className="space-y-6 pb-10">
        <div className="h-56 rounded-2xl bg-zinc-900/80 border border-white/[0.06] animate-pulse" />
        <div className="space-y-2">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="h-14 rounded-lg bg-zinc-900/80 border border-white/[0.06] animate-pulse" />
          ))}
        </div>
      </div>
    );
  }

  const artistPlaylist: Playlist = {
    id: `artist-${profile.name}`,
    name: `${profile.name} · Tamil Essentials`,
    description: `Popular Tamil tracks by ${profile.name}`,
    coverUrl: profile.tracks[0]?.imageUrl,
    accentColor: '#1DB954',
    isAuto: true,
    songs: profile.tracks,
    createdAt: new Date().toISOString(),
  };

  return (
    <div className="space-y-8 pb-10">
      {/* Verified Composer Hero Banner */}
      <header className="relative rounded-2xl overflow-hidden border border-white/10 bg-gradient-to-br from-emerald-950/80 via-zinc-900 to-zinc-950 p-5 sm:p-8 flex flex-col items-center text-center sm:text-left sm:flex-row sm:items-end gap-5 sm:gap-6">
        <CoverArt
          src={profile.tracks[0]?.imageUrl}
          alt={profile.name}
          accentColor="#1DB954"
          className="w-32 h-32 sm:w-44 sm:h-44 rounded-full shadow-2xl border-2 border-white/15 shrink-0"
        />
        <div className="flex-1 min-w-0">
          <div className="inline-flex sm:flex items-center gap-1.5 text-xs font-medium text-sky-400">
            <BadgeCheck className="w-4 h-4 fill-sky-500 text-black" />
            <span>Verified Tamil Music Director</span>
          </div>
          <h1 className="mt-2 font-display text-2xl sm:text-5xl font-bold text-white tracking-tight text-balance">
            {profile.name}
          </h1>
          <p className="mt-1.5 sm:mt-2 text-xs text-zinc-400 font-mono-tabular">
            {profile.tracks.length} tracks · {profile.albums.length} soundtracks
          </p>
        </div>
      </header>

      {/* Action Row */}
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          disabled={profile.tracks.length === 0}
          onClick={() => onPlayPlaylist(artistPlaylist, false)}
          className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-[#1DB954] hover:bg-[#1ED760] text-black text-sm font-semibold transition-colors disabled:opacity-40 whitespace-nowrap"
        >
          <Play className="w-4 h-4 fill-current" />
          <span>Play Popular</span>
        </button>
        <button
          type="button"
          disabled={profile.tracks.length === 0}
          onClick={() => onPlayPlaylist(artistPlaylist, true)}
          className="inline-flex items-center gap-2 px-4 py-2.5 rounded-full bg-zinc-900 hover:bg-zinc-800 border border-white/10 text-zinc-200 text-sm font-medium transition-colors disabled:opacity-40 whitespace-nowrap"
        >
          <Shuffle className="w-4 h-4" />
          <span>Shuffle</span>
        </button>
        <button
          type="button"
          disabled={profile.tracks.length === 0}
          onClick={() => onSaveArtistPlaylist(`${profile.name} · Radio`, profile.tracks)}
          className="inline-flex items-center gap-2 px-4 py-2.5 rounded-full bg-zinc-900 hover:bg-zinc-800 border border-white/10 text-emerald-400 text-sm font-medium transition-colors disabled:opacity-40 whitespace-nowrap"
        >
          <Sparkles className="w-4 h-4" />
          <span>Save Artist Radio</span>
        </button>
      </div>

      {/* Popular Tracks */}
      <section className="space-y-3">
        <h2 className="font-display text-xl font-bold text-white">Popular Tamil Tracks</h2>
        <TrackTable
          songs={profile.tracks.slice(0, 15)}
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
        />
      </section>

      {/* Soundtracks & Albums */}
      {profile.albums.length > 0 ? (
        <section className="space-y-3">
          <h2 className="font-display text-xl font-bold text-white">Soundtracks &amp; Albums</h2>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4">
            {profile.albums.map((alb) => (
              <button
                key={alb.name}
                type="button"
                onClick={() => onSearchAlbum(alb.name)}
                className="text-left rounded-xl bg-zinc-900/60 hover:bg-zinc-900 border border-white/[0.06] p-3.5 transition-colors"
              >
                <CoverArt src={alb.imageUrl} alt={alb.name} className="w-full aspect-square rounded-lg mb-3" />
                <p className="text-sm font-semibold text-white truncate">{alb.name}</p>
                <p className="text-xs text-zinc-400 mt-0.5 font-mono-tabular">
                  {alb.year || 'Tamil'} · {alb.trackCount} {alb.trackCount === 1 ? 'track' : 'tracks'}
                </p>
              </button>
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
});
