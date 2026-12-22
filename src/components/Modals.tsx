import { Plus, Sparkles, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { AutoPlaylistRule, Playlist, Song } from '../types/music';
import { fallbackGenerateAutoPlaylist } from '../utils/mobileApiFallback';
import { readJsonSafe, resolveApiUrl } from '../utils/safeFetchJson';

interface AutoPlaylistModalProps {
  open: boolean;
  onClose: () => void;
  onGenerated: (playlist: Playlist) => void;
}

export function AutoPlaylistModal({ open, onClose, onGenerated }: AutoPlaylistModalProps) {
  const [name, setName] = useState('');
  const [composer, setComposer] = useState('Anirudh Ravichander');
  const [mood, setMood] = useState<AutoPlaylistRule['mood']>('all');
  const [era, setEra] = useState<AutoPlaylistRule['era']>('all');
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(25);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      setError(null);
      return;
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !loading) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, loading, onClose]);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    const payload = {
      name: name.trim() || undefined,
      composer: composer === 'Any' ? undefined : composer,
      mood,
      era,
      query: query.trim() || undefined,
      limit,
    };
    try {
      const res = await fetch(resolveApiUrl('/api/tamil/playlists/generate'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!res.ok) throw new Error('Failed to generate Tamil auto-playlist.');
      const data = await readJsonSafe<{ playlist: Playlist }>(res);
      onGenerated(data.playlist);
      setName('');
      setQuery('');
      onClose();
    } catch {
      try {
        const playlist = await fallbackGenerateAutoPlaylist(payload);
        onGenerated(playlist);
        setName('');
        setQuery('');
        onClose();
      } catch {
        setError('Could not generate auto-playlist right now. Please try again.');
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      onClick={(e) => {
        if (e.target === e.currentTarget && !loading) {
          onClose();
        }
      }}
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-xs"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="auto-builder-title"
        className="w-full max-w-md rounded-2xl bg-zinc-900 border border-white/15 p-6 shadow-2xl"
      >
        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center gap-2">
            <Sparkles className="w-5 h-5 text-[#1DB954]" />
            <h2 id="auto-builder-title" className="font-display text-lg font-bold text-white">
              Create Tamil Auto-Playlist
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close auto-playlist builder"
            className="p-1.5 rounded-lg text-zinc-400 hover:text-white"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label htmlFor="auto-pl-name" className="block text-xs font-medium text-zinc-300 mb-1">
              Playlist Name (Optional)
            </label>
            <input
              id="auto-pl-name"
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Night Drive Tamil Mix"
              className="w-full px-3 py-2 rounded-lg bg-zinc-950 border border-white/10 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-[#1DB954]"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="auto-pl-composer" className="block text-xs font-medium text-zinc-300 mb-1">
                Music Director
              </label>
              <select
                id="auto-pl-composer"
                value={composer}
                onChange={(e) => setComposer(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-zinc-950 border border-white/10 text-sm text-white focus:outline-none focus:border-[#1DB954]"
              >
                <option value="Any">All Tamil Composers</option>
                <option value="Anirudh">Anirudh Ravichander</option>
                <option value="Rahman">A.R. Rahman</option>
                <option value="Yuvan">Yuvan Shankar Raja</option>
                <option value="Harris">Harris Jayaraj</option>
                <option value="Ilaiyaraaja">Ilaiyaraaja</option>
                <option value="Prakash">G.V. Prakash Kumar</option>
                <option value="Santhosh">Santhosh Narayanan</option>
              </select>
            </div>

            <div>
              <label htmlFor="auto-pl-mood" className="block text-xs font-medium text-zinc-300 mb-1">
                Mood
              </label>
              <select
                id="auto-pl-mood"
                value={mood}
                onChange={(e) => setMood(e.target.value as AutoPlaylistRule['mood'])}
                className="w-full px-3 py-2 rounded-lg bg-zinc-950 border border-white/10 text-sm text-white focus:outline-none focus:border-[#1DB954]"
              >
                <option value="all">All Moods</option>
                <option value="kuthu">Kuthu &amp; Dance</option>
                <option value="mass">Mass &amp; BGM</option>
                <option value="melody">Melody</option>
                <option value="romantic">Romantic</option>
                <option value="retro">Retro</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="auto-pl-era" className="block text-xs font-medium text-zinc-300 mb-1">
                Era
              </label>
              <select
                id="auto-pl-era"
                value={era}
                onChange={(e) => setEra(e.target.value as AutoPlaylistRule['era'])}
                className="w-full px-3 py-2 rounded-lg bg-zinc-950 border border-white/10 text-sm text-white focus:outline-none focus:border-[#1DB954]"
              >
                <option value="all">All Eras</option>
                <option value="latest">Latest (2021–2026)</option>
                <option value="2010s">2010s Hits</option>
                <option value="2000s">2000s Nostalgia</option>
                <option value="90s">90s Classics</option>
              </select>
            </div>

            <div>
              <label htmlFor="auto-pl-limit" className="block text-xs font-medium text-zinc-300 mb-1">
                Track Count
              </label>
              <select
                id="auto-pl-limit"
                value={limit}
                onChange={(e) => setLimit(Number(e.target.value))}
                className="w-full px-3 py-2 rounded-lg bg-zinc-950 border border-white/10 text-sm text-white focus:outline-none focus:border-[#1DB954]"
              >
                <option value={15}>15 Songs</option>
                <option value={25}>25 Songs</option>
                <option value={30}>30 Songs</option>
                <option value={40}>40 Songs</option>
              </select>
            </div>
          </div>

          <div>
            <label htmlFor="auto-pl-query" className="block text-xs font-medium text-zinc-300 mb-1">
              Keyword / Actor / Movie (Optional)
            </label>
            <input
              id="auto-pl-query"
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="e.g. Vijay, Sivakarthikeyan, Rain"
              className="w-full px-3 py-2 rounded-lg bg-zinc-950 border border-white/10 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-[#1DB954]"
            />
          </div>

          {error ? <p className="text-xs text-red-400">{error}</p> : null}

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-lg text-sm font-medium text-zinc-300 hover:text-white"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={loading}
              className="px-5 py-2 rounded-lg bg-[#1DB954] hover:bg-[#1ED760] text-black text-sm font-semibold transition-colors disabled:opacity-50"
            >
              {loading ? 'Generating...' : 'Generate Tamil Playlist'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

interface AddToPlaylistModalProps {
  song: Song | null;
  playlists: Playlist[];
  onClose: () => void;
  onSelectPlaylist: (playlistId: string, song: Song) => void;
  onCreateNewPlaylistWithSong: (name: string, song: Song) => void;
}

export function AddToPlaylistModal({
  song,
  playlists,
  onClose,
  onSelectPlaylist,
  onCreateNewPlaylistWithSong,
}: AddToPlaylistModalProps) {
  const [newName, setNewName] = useState('');

  useEffect(() => {
    setNewName('');
    if (!song) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [song, onClose]);

  if (!song) return null;

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    onCreateNewPlaylistWithSong(newName.trim(), song);
    setNewName('');
    onClose();
  };

  return (
    <div
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-xs"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="add-to-pl-title"
        className="w-full max-w-sm rounded-2xl bg-zinc-900 border border-white/15 p-5 shadow-2xl"
      >
        <div className="flex items-center justify-between mb-3">
          <h2 id="add-to-pl-title" className="font-display text-base font-bold text-white truncate pr-2">
            Add &ldquo;{song.title}&rdquo; to Playlist
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close playlist picker"
            className="p-1 rounded-lg text-zinc-400 hover:text-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="max-h-56 overflow-y-auto space-y-1.5 mb-4">
          {playlists.map((pl) => (
            <button
              key={pl.id}
              type="button"
              onClick={() => {
                onSelectPlaylist(pl.id, song);
                onClose();
              }}
              className="w-full flex items-center justify-between px-3 py-2.5 rounded-lg bg-zinc-950/70 hover:bg-zinc-800 border border-white/[0.06] text-left transition-colors"
            >
              <span className="text-sm font-medium text-white truncate">{pl.name}</span>
              <span className="text-xs text-zinc-400 font-mono-tabular shrink-0 ml-2">
                {pl.songs.length} songs
              </span>
            </button>
          ))}
        </div>

        <form onSubmit={handleCreate} className="pt-3 border-t border-white/10 flex gap-2">
          <label htmlFor="quick-new-pl-name" className="sr-only">
            New playlist name
          </label>
          <input
            id="quick-new-pl-name"
            type="text"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="New playlist name..."
            className="flex-1 px-3 py-2 rounded-lg bg-zinc-950 border border-white/10 text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:border-[#1DB954]"
          />
          <button
            type="submit"
            disabled={!newName.trim()}
            className="inline-flex items-center gap-1 px-3 py-2 rounded-lg bg-[#1DB954] hover:bg-[#1ED760] text-black text-xs font-semibold disabled:opacity-40 whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Create</span>
          </button>
        </form>
      </div>
    </div>
  );
}
