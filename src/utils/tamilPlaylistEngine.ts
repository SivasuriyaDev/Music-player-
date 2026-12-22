import type { AutoPlaylistRule, CustomMp3Input, Playlist, Song, TamilMood } from '../types/music.ts';

const HTML_ENTITY_MAP: Record<string, string> = {
  '&amp;': '&',
  '&quot;': '"',
  '&#039;': "'",
  '&apos;': "'",
  '&lt;': '<',
  '&gt;': '>',
};

export function decodeHtmlEntities(input: string): string {
  return input.replace(/&(amp|quot|#039|apos|lt|gt);/g, (m) => HTML_ENTITY_MAP[m] ?? m).trim();
}

export function isStrictTamilSong(raw: { language?: string | null; title?: string; album?: string }): boolean {
  const lang = (raw.language ?? '').trim().toLowerCase();
  if (lang === 'tamil') return true;
  if (lang && lang !== 'tamil') return false;
  return false;
}

export function formatDuration(seconds: number): string {
  const safe = Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0;
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

export function formatTotalPlaylistDuration(songs: Song[]): string {
  const totalSec = songs.reduce((acc, s) => acc + (Number.isFinite(s.durationSec) ? Math.max(0, s.durationSec) : 0), 0);
  if (totalSec === 0) return '0 min';
  const totalMins = Math.round(totalSec / 60);
  if (totalMins < 60) return `${Math.max(1, totalMins)} min`;
  const hrs = Math.floor(totalMins / 60);
  const rem = totalMins % 60;
  return rem > 0 ? `${hrs} hr ${rem} min` : `${hrs} hr`;
}

export function classifyTamilMood(input: {
  title: string;
  album?: string;
  artist?: string;
  composer?: string;
  year?: string;
}): TamilMood {
  const text = `${input.title} ${input.album ?? ''} ${input.artist ?? ''} ${input.composer ?? ''}`.toLowerCase();
  const yearNum = Number.parseInt(input.year ?? '0', 10);

  if (/(hukum|badass|bloody|bgm|theme|mass|rolex|neruppu|surviva|vikram title|leo das)/.test(text)) {
    return 'mass';
  }
  if (/(kuthu|dappankuthu|aathichudi|vaathi|arabic|pathala|kaavaalaa|naa ready|whistle|rowdy|verithanam|aaluma|selfie|jimikki|kattu|jorthaale|local|celebration|party|dance)/.test(text)) {
    return 'kuthu';
  }
  if (/(beast|vikram|leo|jailer|master|theri|mersal|kabali|kgf)/.test(text)) {
    return 'mass';
  }
  if (/(kadhal|kaadhal|ennavale|munbe|nenjukkul|vaseegara|uyire|poongatrile|hosanna|anbe|kannathil|poove|mazhai|melody|unplugged|love|nee partha|kannamma|ilaiyaraaja|yuvan|harris)/.test(text)) {
    if (yearNum > 0 && yearNum <= 2010) {
      return 'retro';
    }
    return 'melody';
  }
  if (yearNum > 0 && yearNum <= 2010) {
    return 'retro';
  }
  if (/(kadavul|amman|murugan|vinayagar|sivan|devotional|bakthi)/.test(text)) {
    return 'devotional';
  }
  return 'romantic';
}

export function matchesEra(yearStr: string, era: AutoPlaylistRule['era']): boolean {
  if (!era || era === 'all') return true;
  const year = Number.parseInt(yearStr, 10);
  if (!Number.isFinite(year) || year <= 0) return false;
  switch (era) {
    case 'latest':
      return year >= 2021;
    case '2010s':
      return year >= 2011 && year <= 2020;
    case '2000s':
      return year >= 2000 && year <= 2010;
    case '90s':
      return year < 2000;
    default:
      return true;
  }
}

export function cleanSpotifyTrackTitle(title: string): string {
  return decodeHtmlEntities(title)
    .replace(/\u00a0/g, ' ')
    .replace(/\s*\(from\s+["'“][^)"'”]+["'”]\)/gi, '')
    .replace(/\s*\[from\s+["'“][^\]"'”]+["'”]\]/gi, '')
    .replace(/\s*-\s*from\s+["'“][^"'”]+["'”]/gi, '')
    .replace(/\s*\((?:feat|ft)\.?\s+[^)]+\)/gi, '')
    .replace(/\s*-\s*(?:original motion picture soundtrack|tamil|single|from the .*)$/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeBaseTitle(title: string): string {
  return cleanSpotifyTrackTitle(title)
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

export function deduplicateSongs(songs: Song[]): Song[] {
  const indexByKey = new Map<string, number>();
  const unique: Song[] = [];
  for (const song of songs) {
    const baseTitle = normalizeBaseTitle(song.title);
    const primaryArtist = (song.artist.split(',')[0] ?? song.composer ?? '')
      .toLowerCase()
      .replace(/[^a-z0-9]/g, '');
    const key = `${baseTitle}::${primaryArtist}`;
    const existingIdx = indexByKey.get(key);
    if (existingIdx === undefined) {
      indexByKey.set(key, unique.length);
      unique.push(song);
    } else if (
      /\(from\s+/i.test(unique[existingIdx].title) &&
      !/\(from\s+/i.test(song.title)
    ) {
      unique[existingIdx] = song;
    }
  }
  return unique;
}

export function isGenericPlaylistArtwork(url?: string | null): boolean {
  if (!url || typeof url !== 'string') return true;
  const trimmed = url.trim().toLowerCase();
  if (!trimmed) return true;
  if (trimmed.startsWith('/src/assets/images/')) return true;
  if (trimmed.includes('pickasso.spotifycdn.com/')) return true;
  if (trimmed.includes('mosaic.scdn.co/')) return true;
  if (
    (trimmed.includes('scdn.co/image/') || trimmed.includes('spotifycdn.com/image/')) &&
    /\/ab67706[fc]/i.test(trimmed)
  ) {
    return true;
  }
  return false;
}

export function preferTrackArtwork(
  existingUrl?: string | null,
  candidateUrl?: string | null
): string {
  const existing = sanitizeHttpUrl(existingUrl) || '';
  const candidate = sanitizeHttpUrl(candidateUrl) || '';
  if (candidate && !isGenericPlaylistArtwork(candidate)) {
    if (!existing || isGenericPlaylistArtwork(existing)) {
      return candidate;
    }
  }
  return existing || candidate || '';
}

export function buildAutoPlaylist(
  params: {
    id: string;
    name: string;
    description: string;
    coverUrl?: string;
    accentColor?: string;
    rule: AutoPlaylistRule;
  },
  pool: Song[]
): Playlist {
  const limit = params.rule.limit ?? 25;
  const composerFilter = params.rule.composer?.trim().toLowerCase() ?? '';
  const queryFilter = params.rule.query?.trim().toLowerCase() ?? '';

  const filtered = deduplicateSongs(pool).filter((song) => {
    if (song.language !== 'tamil') return false;
    if (params.rule.mood && params.rule.mood !== 'all' && song.mood !== params.rule.mood) {
      return false;
    }
    if (composerFilter) {
      const haystack = `${song.composer} ${song.artist}`.toLowerCase();
      if (!haystack.includes(composerFilter)) return false;
    }
    if (!matchesEra(song.year, params.rule.era)) {
      return false;
    }
    if (queryFilter) {
      const haystack = `${song.title} ${song.artist} ${song.album} ${song.composer}`.toLowerCase();
      if (!haystack.includes(queryFilter)) return false;
    }
    return true;
  });

  const selectedSongs = filtered.slice(0, limit);

  return {
    id: params.id,
    name: params.name,
    description: params.description,
    coverUrl: params.coverUrl || selectedSongs.find((s) => s.imageUrl)?.imageUrl,
    accentColor: params.accentColor ?? '#1DB954',
    isAuto: true,
    autoRule: params.rule,
    songs: selectedSongs,
    createdAt: new Date().toISOString(),
  };
}

export function isPrivateOrLocalHost(hostname: string): boolean {
  const host = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return true;
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === '0.0.0.0' ||
    host === '::' ||
    host === '::1' ||
    host.startsWith('fe80:') ||
    host.startsWith('fc') ||
    host.startsWith('fd')
  ) {
    return true;
  }

  const ipv4Match = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4Match) {
    const octets = ipv4Match.slice(1).map((n) => Number.parseInt(n, 10));
    if (octets.some((o) => o < 0 || o > 255)) return true;
    const [a, b] = octets;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
  }

  return false;
}

export function isSafeExternalUrl(
  rawUrl: string,
  options: { requireHttps?: boolean } = {}
): boolean {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.username || parsed.password) return false;
    if (options.requireHttps) {
      if (parsed.protocol !== 'https:') return false;
    } else if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return false;
    }
    if (isPrivateOrLocalHost(parsed.hostname)) return false;
    return true;
  } catch {
    return false;
  }
}

export function sanitizeHttpUrl(rawUrl?: string | null): string | undefined {
  if (!rawUrl || typeof rawUrl !== 'string') return undefined;
  const trimmed = rawUrl.trim();
  if (!trimmed) return undefined;
  if (trimmed.startsWith('/')) {
    return trimmed.startsWith('//') ? undefined : trimmed;
  }
  return isSafeExternalUrl(trimmed) ? trimmed : undefined;
}

export function validateMp3SourceInput(input: CustomMp3Input): { valid: boolean; error?: string } {
  const title = input.title.trim();
  const artist = input.artist.trim();
  const url = input.mp3Url.trim();

  if (!title) {
    return { valid: false, error: 'Please enter a Tamil song title.' };
  }
  if (!artist) {
    return { valid: false, error: 'Please enter the artist or music director name.' };
  }
  if (!url) {
    return { valid: false, error: 'Please paste a direct MP3 or audio stream URL.' };
  }
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { valid: false, error: 'Audio URL must start with http:// or https://.' };
    }
    if (parsed.username || parsed.password) {
      return { valid: false, error: 'Audio URL must not contain embedded credentials.' };
    }
    if (isPrivateOrLocalHost(parsed.hostname)) {
      return { valid: false, error: 'Private or local network URLs are not allowed.' };
    }
  } catch {
    return { valid: false, error: 'Please enter a valid audio URL (for example https://.../song.mp3).' };
  }
  return { valid: true };
}

export function generateM3UPlaylist(playlistName: string, songs: Song[]): string {
  const lines = [`#EXTM3U`, `#PLAYLIST:${playlistName}`];
  for (const song of songs) {
    const dur = Math.max(0, Math.round(song.durationSec));
    const entryRef = song.streamUrl || song.spotifyUrl || '';
    if (!entryRef) continue;
    lines.push(`#EXTINF:${dur},${song.artist} - ${song.title}`);
    lines.push(entryRef);
  }
  return lines.join('\n');
}

export function generateSpotifyCopyText(playlist: Playlist): string {
  const header = `${playlist.name} (${playlist.songs.length} Tamil tracks)`;
  const rows = playlist.songs.map(
    (s, i) => `${i + 1}. ${s.title} — ${s.artist} (${s.album}${s.year ? `, ${s.year}` : ''})`
  );
  return [header, ...rows].join('\n');
}

export function parseSpotifyPlaylistId(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;

  const uriMatch = trimmed.match(/^spotify:playlist:([a-zA-Z0-9]+)$/);
  if (uriMatch) return uriMatch[1];

  const urlMatch = trimmed.match(/open\.spotify\.com\/(?:embed\/)?playlist\/([a-zA-Z0-9]+)/i);
  if (urlMatch) return urlMatch[1];

  if (/^[a-zA-Z0-9]{20,24}$/.test(trimmed)) {
    return trimmed;
  }
  return null;
}

export function extractSpotifyTrackId(uriOrUrl?: string | null): string | undefined {
  if (!uriOrUrl) return undefined;
  const trimmed = uriOrUrl.trim();
  const uriMatch = trimmed.match(/^spotify:track:([a-zA-Z0-9]+)$/);
  if (uriMatch) return uriMatch[1];
  const urlMatch = trimmed.match(/open\.spotify\.com\/(?:embed\/)?track\/([a-zA-Z0-9]+)/i);
  if (urlMatch) return urlMatch[1];
  if (/^[a-zA-Z0-9]{20,24}$/.test(trimmed)) return trimmed;
  return undefined;
}

export interface SpotifyExtractedTrack {
  title: string;
  artist: string;
  spotifyTrackId?: string;
  durationSec: number;
}

export interface SpotifyExtractedPlaylist {
  name: string;
  coverUrl?: string;
  tracks: SpotifyExtractedTrack[];
}

export function extractSpotifyEmbedFromHtml(html: string): SpotifyExtractedPlaylist | null {
  const match = html.match(/<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/);
  if (!match) return null;
  try {
    const parsed = JSON.parse(match[1]) as {
      props?: {
        pageProps?: {
          state?: {
            data?: {
              entity?: {
                name?: string;
                title?: string;
                coverArt?: { sources?: Array<{ url?: string }> };
                trackList?: Array<{
                  uri?: string;
                  title?: string;
                  subtitle?: string;
                  duration?: number;
                }>;
              };
            };
          };
        };
      };
    };
    const entity = parsed.props?.pageProps?.state?.data?.entity;
    if (!entity || !Array.isArray(entity.trackList)) return null;

    const name = decodeHtmlEntities(entity.name || entity.title || 'Spotify Tamil Playlist');
    const coverUrl = entity.coverArt?.sources?.[0]?.url;
    const tracks: SpotifyExtractedTrack[] = entity.trackList
      .map((t) => ({
        title: decodeHtmlEntities(t.title ?? '').replace(/\u00a0/g, ' ').trim(),
        artist: decodeHtmlEntities(t.subtitle ?? '').replace(/\u00a0/g, ' ').trim(),
        spotifyTrackId: extractSpotifyTrackId(t.uri),
        durationSec:
          typeof t.duration === 'number' && Number.isFinite(t.duration) && t.duration > 0
            ? Math.round(t.duration / 1000)
            : 210,
      }))
      .filter((t) => Boolean(t.title));

    return { name, coverUrl, tracks };
  } catch {
    return null;
  }
}

export function normalizeTrackMatchKey(input: string): string {
  return cleanSpotifyTrackTitle(input)
    .replace(/\.(mp3|m4a|flac|wav|ogg|aac)$/i, '')
    .replace(/^\s*\d{1,3}[\s._-]+/, '')
    .replace(/\b(320\s*kbps|256\s*kbps|192\s*kbps|128\s*kbps|kbps|hq|hd|flac|mp3|vbr|cbr|lossless|tamil|song|audio|full|video|lyric|lyrics|official)\b/gi, ' ')
    .replace(/[-_]+/g, ' ')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function detectAudioQualityLabel(
  fileName: string,
  sizeBytes?: number,
  durationSec?: number
): string {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.flac') || lower.endsWith('.wav')) return 'Lossless';
  if (/320\s*k/i.test(lower)) return '320 kbps';
  if (/256\s*k/i.test(lower)) return '256 kbps';
  if (/192\s*k/i.test(lower)) return '192 kbps';
  if (/128\s*k/i.test(lower)) return '128 kbps';

  if (sizeBytes && durationSec && durationSec >= 20) {
    const kbps = Math.round((sizeBytes * 8) / (durationSec * 1000));
    if (kbps >= 290) return '320 kbps';
    if (kbps >= 220) return '256 kbps';
    if (kbps >= 165) return '192 kbps';
    if (kbps >= 96) return '128 kbps';
  }
  return 'Local Audio';
}

export function findMatchingLocalSong(song: Song, localSongs: Song[]): Song | null {
  if (localSongs.length === 0) return null;
  const targetKey = normalizeTrackMatchKey(song.title);
  if (!targetKey || targetKey.length < 3) return null;

  for (const local of localSongs) {
    if (!local.streamUrl) continue;
    const localKey = normalizeTrackMatchKey(local.title);
    if (!localKey) continue;
    if (localKey === targetKey) return local;
  }

  for (const local of localSongs) {
    if (!local.streamUrl) continue;
    const localKey = normalizeTrackMatchKey(local.title);
    if (localKey.length >= 4 && (localKey.includes(targetKey) || targetKey.includes(localKey))) {
      return local;
    }
  }
  return null;
}

export function isPreviewStreamUrl(url?: string | null): boolean {
  if (!url || typeof url !== 'string') return false;
  const trimmed = url.trim().toLowerCase();
  if (!trimmed || trimmed.startsWith('blob:') || trimmed.startsWith('/api/')) return false;
  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname;
    if (
      host === 'p.scdn.co' ||
      host.endsWith('.mzstatic.com') ||
      host === 'itunes.apple.com' ||
      host === 'preview.saavncdn.com' ||
      parsed.pathname.includes('/mzaf_') ||
      parsed.pathname.endsWith('_p.mp4')
    ) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export function isSongPreviewOnly(song: Song | null | undefined): boolean {
  if (!song || !song.streamUrl) return false;
  if (song.sourceType === 'local-file') return false;
  if (song.isPreview === true) return true;
  return isPreviewStreamUrl(song.streamUrl);
}

export function buildOfficialFullSongLinks(song: Song): {
  spotifyUrl: string;
} {
  const cleanTitle = cleanSpotifyTrackTitle(song.title) || song.title;
  const primaryArtist = song.artist.split(/,|&|\bfeat\.?/i)[0]?.trim() || song.composer || '';
  const query = [cleanTitle, primaryArtist, 'Tamil song'].filter(Boolean).join(' ').trim();
  const safeSpotify = sanitizeHttpUrl(song.spotifyUrl);

  return {
    spotifyUrl: safeSpotify || `https://open.spotify.com/search/${encodeURIComponent(query)}`,
  };
}

export function mergeLocalAudioWithCatalog(catalogSongs: Song[], localSongs: Song[]): Song[] {
  if (localSongs.length === 0) return catalogSongs;
  return catalogSongs.map((song) => {
    // Never overwrite an already-attached full-length stream, but ALWAYS upgrade 30s previews to full local files
    if (song.streamUrl && !isSongPreviewOnly(song)) return song;
    const matched = findMatchingLocalSong(song, localSongs);
    if (!matched) return song;
    return {
      ...song,
      streamUrl: matched.streamUrl,
      durationSec: matched.durationSec > 35 ? matched.durationSec : song.durationSec,
      sourceType: matched.sourceType,
      sourceLabel: matched.bitrateLabel ? `Local Full · ${matched.bitrateLabel}` : 'Local Full Track',
      bitrateLabel: matched.bitrateLabel,
      isPreview: false,
    };
  });
}

