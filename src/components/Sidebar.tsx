import {
  ArrowDownCircle,
  Heart,
  Home,
  Library,
  ListMusic,
  Music2,
  Plus,
  Search,
  Sliders,
  Sparkles,
  X,
} from 'lucide-react';
import { memo, useEffect } from 'react';
import type { ActiveView, Playlist } from '../types/music';
import { formatOfflineBytes } from '../utils/offlineStore';
import { CoverArt } from './CoverArt';
import appLogo from '../assets/images/isaistream_app_logo_1797443898962.jpg';

interface SidebarProps {
  activeView: ActiveView;
  selectedPlaylistId: string | null;
  autoPlaylists: Playlist[];
  customPlaylists: Playlist[];
  likedCount: number;
  downloadedTracksCount: number;
  downloadedBytes: number;
  downloadedPlaylistIds: Set<string>;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  onNavigate: (view: ActiveView, playlistId?: string) => void;
  onOpenDownloads: () => void;
  onOpenAutoBuilder: () => void;
  dspActive?: boolean;
  onOpenAudioStudio?: () => void;
}

export const Sidebar = memo(function Sidebar({
  activeView,
  selectedPlaylistId,
  autoPlaylists,
  customPlaylists,
  likedCount,
  downloadedTracksCount,
  downloadedBytes,
  downloadedPlaylistIds,
  mobileOpen,
  onCloseMobile,
  onNavigate,
  onOpenDownloads,
  onOpenAutoBuilder,
  dspActive = true,
  onOpenAudioStudio,
}: SidebarProps) {
  useEffect(() => {
    if (!mobileOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onCloseMobile();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mobileOpen, onCloseMobile]);

  const navItems: Array<{ id: ActiveView; label: string; icon: typeof Home }> = [
    { id: 'home', label: 'Home', icon: Home },
    { id: 'search', label: 'Search', icon: Search },
    { id: 'spotify', label: 'Spotify Tamil', icon: ListMusic },
    { id: 'player', label: 'Now Playing', icon: Music2 },
  ];

  const renderContent = () => (
    <div className="flex flex-col h-full bg-black text-[#B3B3B3] select-none gap-2">
      {/* Top Spotify Navigation Card */}
      <div className="bg-[#121212] rounded-lg px-3 py-3 space-y-1">
        <div className="flex items-center justify-between px-2 pb-2">
          <button
            type="button"
            onClick={() => {
              onNavigate('home');
              onCloseMobile();
            }}
            className="flex items-center gap-2.5 text-left focus-visible:outline-2 focus-visible:outline-[#1DB954] rounded-md"
          >
            <img
              src={appLogo}
              alt="IsaiStream logo"
              className="w-8 h-8 rounded-lg object-cover shrink-0 shadow ring-1 ring-white/15"
            />
            <span className="font-display text-base font-bold tracking-tight text-white whitespace-nowrap">
              IsaiStream
            </span>
          </button>

          <button
            type="button"
            onClick={onCloseMobile}
            aria-label="Close navigation menu"
            className="lg:hidden p-1.5 rounded-full text-[#B3B3B3] hover:text-white"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <nav aria-label="Main navigation" className="space-y-0.5">
          {navItems.map((item) => {
            const Icon = item.icon;
            const isActive = activeView === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  onNavigate(item.id);
                  onCloseMobile();
                }}
                aria-current={isActive ? 'page' : undefined}
                className={`w-full flex items-center gap-3.5 px-3 py-2 rounded-md text-sm font-semibold transition-colors whitespace-nowrap ${
                  isActive ? 'text-white' : 'text-[#B3B3B3] hover:text-white'
                }`}
              >
                <Icon className={`w-5 h-5 shrink-0 ${isActive ? 'text-white' : ''}`} />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>
      </div>

      {/* Bottom Your Library Card */}
      <div className="flex-1 min-h-0 flex flex-col rounded-lg bg-[#121212] overflow-hidden">
        <div className="flex items-center justify-between px-4 pt-3.5 pb-2.5">
          <button
            type="button"
            onClick={() => {
              onNavigate('library');
              onCloseMobile();
            }}
            className={`flex items-center gap-2.5 text-sm font-bold transition-colors ${
              activeView === 'library' ? 'text-white' : 'text-[#B3B3B3] hover:text-white'
            }`}
          >
            <Library className="w-5 h-5" />
            <span>Your Library</span>
          </button>

          <button
            type="button"
            onClick={() => {
              onOpenAutoBuilder();
              onCloseMobile();
            }}
            aria-label="Create new Tamil playlist"
            title="Create Auto-Playlist"
            className="p-1.5 rounded-full text-[#B3B3B3] hover:text-white hover:bg-[#1F1F1F] transition-colors"
          >
            <Plus className="w-4 h-4" />
          </button>
        </div>

        {/* Compact Quick Action Chips */}
        <div className="px-3 pb-2 flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => {
              onOpenAutoBuilder();
              onCloseMobile();
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#232323] hover:bg-[#2A2A2A] text-white text-xs font-medium transition-colors whitespace-nowrap"
          >
            <Sparkles className="w-3 h-3 text-[#1DB954]" />
            <span>Auto-Mix</span>
          </button>
          <button
            type="button"
            onClick={() => {
              onOpenDownloads();
              onCloseMobile();
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#232323] hover:bg-[#2A2A2A] text-white text-xs font-medium transition-colors whitespace-nowrap"
          >
            <ArrowDownCircle className="w-3 h-3 text-[#1DB954]" />
            <span>Downloads{downloadedTracksCount > 0 ? ` (${downloadedTracksCount})` : ''}</span>
          </button>
          {onOpenAudioStudio ? (
            <button
              type="button"
              onClick={() => {
                onOpenAudioStudio();
                onCloseMobile();
              }}
              aria-label="Open Audio DSP Studio"
              className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#232323] hover:bg-[#2A2A2A] text-white text-xs font-medium transition-colors whitespace-nowrap"
            >
              <Sliders className={`w-3 h-3 ${dspActive ? 'text-[#1DB954]' : 'text-zinc-400'}`} />
              <span>Audio DSP</span>
            </button>
          ) : null}
        </div>

        {/* Scrollable Playlist Entries */}
        <div className="flex-1 overflow-y-auto px-2 py-1 space-y-0.5">
          {/* Liked Songs */}
          <button
            type="button"
            onClick={() => {
              onNavigate('liked');
              onCloseMobile();
            }}
            className={`w-full flex items-center gap-3 p-2 rounded-md text-left transition-colors ${
              activeView === 'liked' ? 'bg-white/[0.12]' : 'hover:bg-white/[0.06]'
            }`}
          >
            <div className="w-11 h-11 rounded bg-gradient-to-br from-[#450AF5] via-[#6C5DF3] to-[#C4EFD9] flex items-center justify-center shrink-0">
              <Heart className="w-4 h-4 text-white fill-white" />
            </div>
            <div className="min-w-0 flex-1">
              <p className={`text-sm font-medium truncate ${activeView === 'liked' ? 'text-[#1DB954]' : 'text-white'}`}>
                Liked Songs
              </p>
              <p className="text-xs text-[#B3B3B3] truncate mt-0.5">
                Playlist · {likedCount} {likedCount === 1 ? 'song' : 'songs'}
              </p>
            </div>
          </button>

          {/* Offline Downloads Shortcut */}
          <button
            type="button"
            onClick={() => {
              onOpenDownloads();
              onCloseMobile();
            }}
            className="w-full flex items-center gap-3 p-2 rounded-md text-left transition-colors hover:bg-white/[0.06]"
          >
            <div className="w-11 h-11 rounded bg-gradient-to-br from-[#1DB954] to-[#0E5E2A] flex items-center justify-center shrink-0">
              <ArrowDownCircle className="w-5 h-5 text-black" />
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium text-white truncate">Offline Downloads</p>
              <p className="text-xs text-[#B3B3B3] truncate mt-0.5">
                {downloadedTracksCount > 0
                  ? `${downloadedTracksCount} ${downloadedTracksCount === 1 ? 'song' : 'songs'} · ${formatOfflineBytes(downloadedBytes)}`
                  : 'Download songs & playlists'}
              </p>
            </div>
          </button>

          {/* User & Imported Spotify Playlists */}
          {customPlaylists.map((pl) => {
            const isSelected = activeView === 'playlist' && selectedPlaylistId === pl.id;
            const isDownloaded = downloadedPlaylistIds.has(pl.id);
            return (
              <button
                key={pl.id}
                type="button"
                onClick={() => {
                  onNavigate('playlist', pl.id);
                  onCloseMobile();
                }}
                className={`w-full flex items-center gap-3 p-2 rounded-md text-left transition-colors ${
                  isSelected ? 'bg-white/[0.12]' : 'hover:bg-white/[0.06]'
                }`}
              >
                <CoverArt
                  src={pl.coverUrl || pl.songs.find((s) => s.imageUrl)?.imageUrl}
                  alt={pl.name}
                  accentColor={pl.accentColor}
                  className="w-11 h-11 rounded"
                />
                <div className="min-w-0 flex-1">
                  <p className={`text-sm font-medium truncate ${isSelected ? 'text-[#1DB954]' : 'text-white'}`}>
                    {pl.name}
                  </p>
                  <p className="text-xs text-[#B3B3B3] truncate mt-0.5 flex items-center gap-1">
                    {isDownloaded ? (
                      <ArrowDownCircle className="w-3 h-3 text-[#1DB954] shrink-0" aria-hidden="true" />
                    ) : null}
                    <span className="truncate">Playlist · {pl.songs.length} songs</span>
                  </p>
                </div>
              </button>
            );
          })}

          {/* Auto Tamil Mixes */}
          {autoPlaylists.map((pl) => {
            const isSelected = activeView === 'playlist' && selectedPlaylistId === pl.id;
            const isDownloaded = downloadedPlaylistIds.has(pl.id);
            return (
              <button
                key={pl.id}
                type="button"
                onClick={() => {
                  onNavigate('playlist', pl.id);
                  onCloseMobile();
                }}
                className={`w-full flex items-center gap-3 p-2 rounded-md text-left transition-colors ${
                  isSelected ? 'bg-white/[0.12]' : 'hover:bg-white/[0.06]'
                }`}
              >
                <CoverArt
                  src={pl.coverUrl || pl.songs.find((s) => s.imageUrl)?.imageUrl}
                  alt={pl.name}
                  accentColor={pl.accentColor}
                  className="w-11 h-11 rounded"
                />
                <div className="min-w-0 flex-1">
                  <p className={`text-sm font-medium truncate ${isSelected ? 'text-[#1DB954]' : 'text-white'}`}>
                    {pl.name}
                  </p>
                  <p className="text-xs text-[#B3B3B3] truncate mt-0.5 flex items-center gap-1">
                    {isDownloaded ? (
                      <ArrowDownCircle className="w-3 h-3 text-[#1DB954] shrink-0" aria-hidden="true" />
                    ) : null}
                    <span className="truncate">Mix · {pl.songs.length} songs</span>
                  </p>
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );

  return (
    <>
      <aside className="hidden lg:block w-[275px] shrink-0 h-full">
        {renderContent()}
      </aside>

      {mobileOpen ? (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-black/75 backdrop-blur-xs"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <aside className="relative z-10 w-[285px] max-w-[85vw] h-full p-2 bg-black shadow-2xl">
            {renderContent()}
          </aside>
        </div>
      ) : null}
    </>
  );
});
