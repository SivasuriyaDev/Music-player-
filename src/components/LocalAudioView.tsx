import { CheckCircle2, FolderOpen, HardDrive, Link2, Music, Plus, Upload } from 'lucide-react';
import { useRef, useState } from 'react';
import type { CustomMp3Input, Playlist, Song } from '../types/music';
import { validateMp3SourceInput } from '../utils/tamilPlaylistEngine';
import { TrackTable } from './TrackTable';

interface LocalAudioViewProps {
  playlists: Playlist[];
  localSongs: Song[];
  matchedCatalogCount: number;
  currentSongId?: string | null;
  isPlaying: boolean;
  likedSongIds: Set<string>;
  onPlaySong: (song: Song, queue: Song[]) => void;
  onToggleLike: (song: Song) => void;
  onRequestAddToPlaylist: (song: Song) => void;
  onAddLocalFiles: (files: FileList, targetPlaylistId?: string) => void;
  onAddCustomMp3: (input: CustomMp3Input) => void;
}

export function LocalAudioView({
  playlists,
  localSongs,
  matchedCatalogCount,
  currentSongId,
  isPlaying,
  likedSongIds,
  onPlaySong,
  onToggleLike,
  onRequestAddToPlaylist,
  onAddLocalFiles,
  onAddCustomMp3,
}: LocalAudioViewProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [dragOver, setDragOver] = useState(false);

  const [title, setTitle] = useState('');
  const [artist, setArtist] = useState('');
  const [album, setAlbum] = useState('');
  const [mp3Url, setMp3Url] = useState('');
  const [targetPlaylistId, setTargetPlaylistId] = useState<string>('');
  const [formError, setFormError] = useState<string | null>(null);
  const [formSuccess, setFormSuccess] = useState<string | null>(null);

  const handleFilesSelected = (files: FileList | null) => {
    if (!files || files.length === 0) return;
    onAddLocalFiles(files, targetPlaylistId || undefined);
    setFormSuccess(
      `Loaded ${files.length} local ${files.length === 1 ? 'track' : 'tracks'} privately in-browser and auto-matched filenames across your Tamil playlists.`
    );
  };

  const handleAddForm = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setFormSuccess(null);

    const payload: CustomMp3Input = {
      title,
      artist,
      album,
      mp3Url,
      targetPlaylistId: targetPlaylistId || playlists[0]?.id,
    };

    const validation = validateMp3SourceInput(payload);
    if (!validation.valid) {
      setFormError(validation.error ?? 'Invalid audio URL');
      return;
    }

    onAddCustomMp3(payload);
    setTitle('');
    setArtist('');
    setAlbum('');
    setMp3Url('');
    setFormSuccess(`Added "${payload.title.trim()}" to your local audio library.`);
  };

  return (
    <div className="space-y-6 sm:space-y-8 pb-8 sm:pb-10">
      {/* Header Banner */}
      <section className="rounded-2xl bg-gradient-to-br from-[#1DB954]/20 via-[#181818] to-[#181818] border border-white/10 p-5 sm:p-8">
        <div className="max-w-3xl">
          <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#1DB954]">
            <HardDrive className="w-4 h-4" />
            <span>320 kbps &amp; Lossless Local Audio · Auto-Playlist Matcher</span>
          </div>
          <h1 className="mt-2 font-display text-2xl sm:text-3xl font-bold text-white tracking-tight">
            Local 320 kbps Audio Studio
          </h1>
          <p className="mt-2 text-xs sm:text-sm text-[#B3B3B3]">
            Select your own 320 kbps MP3, M4A, WAV, or FLAC files from your phone or computer. Filenames automatically match tracks across all 87 Spotify Tamil playlists so they play natively at full original bitrate with zero uploads.
          </p>
        </div>

        {/* Drag & Drop / File Picker Zone */}
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragOver(false);
            handleFilesSelected(e.dataTransfer.files);
          }}
          className={`mt-5 rounded-xl border-2 border-dashed p-5 sm:p-8 text-center transition-colors ${
            dragOver
              ? 'border-[#1DB954] bg-[#1DB954]/10'
              : 'border-white/15 bg-black/30 hover:border-white/30'
          }`}
        >
          <input
            ref={fileInputRef}
            type="file"
            accept="audio/*,.mp3,.m4a,.wav,.flac,.ogg,.aac"
            multiple
            className="hidden"
            onChange={(e) => {
              handleFilesSelected(e.target.files);
              e.target.value = '';
            }}
          />
          <div className="w-12 h-12 rounded-full bg-[#242424] flex items-center justify-center mx-auto mb-3">
            <Upload className="w-5 h-5 text-[#1DB954]" />
          </div>
          <p className="text-sm font-semibold text-white">
            Select your Tamil 320 kbps MP3 / FLAC files
          </p>
          <p className="text-xs text-[#B3B3B3] mt-1">
            MP3, FLAC, WAV, M4A, AAC, OGG · Plays privately on-device
          </p>
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="mt-4 min-h-[44px] inline-flex items-center gap-2 px-6 py-2.5 rounded-full bg-[#1DB954] hover:bg-[#1ED760] text-black text-xs font-bold transition-colors"
          >
            <FolderOpen className="w-4 h-4" />
            <span>Choose Audio Files from Device</span>
          </button>
        </div>

        {localSongs.length > 0 ? (
          <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-zinc-300">
            <span className="inline-flex items-center gap-1.5 text-[#1DB954] font-semibold">
              <CheckCircle2 className="w-4 h-4" />
              <span>{localSongs.length} local tracks loaded</span>
            </span>
            <span className="text-zinc-500">·</span>
            <span className="font-mono-tabular">
              {matchedCatalogCount} Tamil playlist tracks auto-matched
            </span>
          </div>
        ) : null}
      </section>

      {/* Loaded Local Files List */}
      <section className="space-y-3">
        <div>
          <h2 className="font-display text-lg sm:text-xl font-bold text-white flex items-center gap-2">
            <Music className="w-5 h-5 text-[#1DB954]" />
            <span>Your Device Tracks ({localSongs.length})</span>
          </h2>
          <p className="text-xs text-[#B3B3B3] mt-0.5">
            Native HTML5 playback with scrubber, shuffle, repeat, and full-screen visualizer.
          </p>
        </div>

        <TrackTable
          songs={localSongs}
          currentSongId={currentSongId}
          isPlaying={isPlaying}
          likedSongIds={likedSongIds}
          onPlaySong={onPlaySong}
          onToggleLike={onToggleLike}
          onRequestAddToPlaylist={onRequestAddToPlaylist}
          emptyTitle="No local audio files loaded yet"
          emptyDescription="Tap 'Choose Audio Files from Device' above to load your 320 kbps Tamil MP3s or FLAC tracks."
        />
      </section>

      {/* Add User-Owned / Royalty-Free Audio URL */}
      <section className="rounded-2xl bg-[#181818] border border-white/10 p-5 sm:p-6">
        <div className="flex items-center gap-2 mb-1">
          <Link2 className="w-4 h-4 text-[#1DB954]" />
          <h2 className="font-display text-base sm:text-lg font-bold text-white">
            Add Own / Royalty-Free Audio URL
          </h2>
        </div>
        <p className="text-xs text-[#B3B3B3] mb-4">
          Add a direct <code className="text-zinc-200">https://</code> audio link that you own or have rights to stream directly in your browser.
        </p>

        <form onSubmit={handleAddForm} className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          <div>
            <label htmlFor="mp3-title" className="block text-xs font-medium text-zinc-300 mb-1.5">
              Song Title
            </label>
            <input
              id="mp3-title"
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Acoustic Tamil Track"
              className="w-full px-3.5 py-2.5 rounded-lg bg-[#242424] border border-white/10 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-[#1DB954]"
            />
          </div>

          <div>
            <label htmlFor="mp3-artist" className="block text-xs font-medium text-zinc-300 mb-1.5">
              Artist / Composer
            </label>
            <input
              id="mp3-artist"
              type="text"
              value={artist}
              onChange={(e) => setArtist(e.target.value)}
              placeholder="e.g. Independent Artist"
              className="w-full px-3.5 py-2.5 rounded-lg bg-[#242424] border border-white/10 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-[#1DB954]"
            />
          </div>

          <div>
            <label htmlFor="mp3-album" className="block text-xs font-medium text-zinc-300 mb-1.5">
              Album (Optional)
            </label>
            <input
              id="mp3-album"
              type="text"
              value={album}
              onChange={(e) => setAlbum(e.target.value)}
              placeholder="e.g. Indie Release"
              className="w-full px-3.5 py-2.5 rounded-lg bg-[#242424] border border-white/10 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-[#1DB954]"
            />
          </div>

          <div>
            <label htmlFor="mp3-playlist" className="block text-xs font-medium text-zinc-300 mb-1.5">
              Target Playlist (Optional)
            </label>
            <select
              id="mp3-playlist"
              value={targetPlaylistId}
              onChange={(e) => setTargetPlaylistId(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-lg bg-[#242424] border border-white/10 text-sm text-white focus:outline-none focus:border-[#1DB954]"
            >
              <option value="">Create new Custom Playlist</option>
              {playlists.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-2">
            <label htmlFor="mp3-url" className="block text-xs font-medium text-zinc-300 mb-1.5">
              Direct Audio File URL
            </label>
            <div className="flex flex-col sm:flex-row gap-3">
              <input
                id="mp3-url"
                type="url"
                value={mp3Url}
                onChange={(e) => setMp3Url(e.target.value)}
                placeholder="https://your-cdn.example.com/audio.mp3"
                className="flex-1 px-3.5 py-2.5 rounded-lg bg-[#242424] border border-white/10 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-[#1DB954]"
              />
              <button
                type="submit"
                className="min-h-[44px] inline-flex items-center justify-center gap-1.5 px-5 py-2.5 rounded-full bg-white hover:scale-[1.02] text-black text-xs font-bold transition-transform whitespace-nowrap"
              >
                <Plus className="w-4 h-4" />
                <span>Add Audio Track</span>
              </button>
            </div>
          </div>
        </form>

        {formError ? <p className="mt-3 text-xs text-red-400">{formError}</p> : null}
        {formSuccess ? <p className="mt-3 text-xs text-emerald-400">{formSuccess}</p> : null}
      </section>
    </div>
  );
}
