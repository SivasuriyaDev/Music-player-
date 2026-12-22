import type { Playlist, Song } from '../types/music.ts';
import type { MatchPriorityTier, NormalizedMetadata, SongMatchCandidate } from '../types/scraper.ts';
import { isPreviewStreamUrl } from './tamilPlaylistEngine.ts';

const TAMIL_INDEPENDENT_VOWELS: Record<string, string> = {
  '\u0B85': 'a',
  '\u0B86': 'aa',
  '\u0B87': 'i',
  '\u0B88': 'ii',
  '\u0B89': 'u',
  '\u0B8A': 'uu',
  '\u0B8E': 'e',
  '\u0B8F': 'ee',
  '\u0B90': 'ai',
  '\u0B92': 'o',
  '\u0B93': 'oo',
  '\u0B94': 'au',
};

const TAMIL_CONSONANTS: Record<string, string> = {
  '\u0B95': 'k',
  '\u0B99': 'ng',
  '\u0B9A': 'ch',
  '\u0B9C': 'j',
  '\u0B9E': 'nj',
  '\u0B9F': 't',
  '\u0BA3': 'n',
  '\u0BA4': 'th',
  '\u0BA8': 'n',
  '\u0BA9': 'n',
  '\u0BAA': 'p',
  '\u0BAE': 'm',
  '\u0BAF': 'y',
  '\u0BB0': 'r',
  '\u0BB1': 'r',
  '\u0BB2': 'l',
  '\u0BB3': 'l',
  '\u0BB4': 'zh',
  '\u0BB5': 'v',
  '\u0BB6': 'sh',
  '\u0BB7': 'sh',
  '\u0BB8': 's',
  '\u0BB9': 'h',
};

const TAMIL_VOWEL_SIGNS: Record<string, string> = {
  '\u0BBE': 'aa',
  '\u0BBF': 'i',
  '\u0BC0': 'ii',
  '\u0BC1': 'u',
  '\u0BC2': 'uu',
  '\u0BC6': 'e',
  '\u0BC7': 'ee',
  '\u0BC8': 'ai',
  '\u0BCA': 'o',
  '\u0BCB': 'oo',
  '\u0BCC': 'au',
};

const TAMIL_PULLI = '\u0BCD';
const TAMIL_AYTHAM = '\u0B83';

export function normalizeTamilUnicode(input: string): string {
  return input
    .normalize('NFC')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .trim();
}

export function transliterateTamilToLatin(input: string): string {
  const normalized = normalizeTamilUnicode(input);
  let out = '';
  for (let i = 0; i < normalized.length; i += 1) {
    const ch = normalized[i]!;
    if (TAMIL_INDEPENDENT_VOWELS[ch]) {
      out += TAMIL_INDEPENDENT_VOWELS[ch];
      continue;
    }
    if (ch === TAMIL_AYTHAM) {
      out += 'k';
      continue;
    }
    const cons = TAMIL_CONSONANTS[ch];
    if (cons) {
      const next = normalized[i + 1];
      if (next === TAMIL_PULLI) {
        out += cons;
        i += 1;
      } else if (next && TAMIL_VOWEL_SIGNS[next]) {
        out += cons + TAMIL_VOWEL_SIGNS[next];
        i += 1;
      } else {
        out += cons + 'a';
      }
      continue;
    }
    out += ch;
  }
  return out;
}

export function normalizeTransliteratedText(input: string): string {
  const latin = transliterateTamilToLatin(input)
    .toLowerCase()
    .replace(/\s*\(from\s+["'“][^)"'”]+["'”]\)/gi, ' ')
    .replace(/\s*\[from\s+["'“][^\]"'”]+["'”]\]/gi, ' ')
    .replace(/\s*\((?:feat|ft)\.?\s+[^)]+\)/gi, ' ')
    .replace(/\s*-\s*(?:original motion picture soundtrack|tamil|single|from the .*)$/gi, ' ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!latin) return '';

  return latin
    .replace(/aa/g, 'a')
    .replace(/ee/g, 'i')
    .replace(/ii/g, 'i')
    .replace(/oo/g, 'u')
    .replace(/uu/g, 'u')
    .replace(/zh/g, 'l')
    .replace(/th/g, 't')
    .replace(/dh/g, 't')
    .replace(/bh/g, 'b')
    .replace(/kh/g, 'k')
    .replace(/gh/g, 'g')
    .replace(/ph/g, 'p')
    .replace(/sh/g, 's')
    .replace(/ch/g, 'c')
    .replace(/w/g, 'v')
    .replace(/([a-z])\1+/g, '$1');
}

export function buildMetadataDedupeKey(meta: NormalizedMetadata): string {
  const titleKey = normalizeTransliteratedText(meta.title).replace(/\s+/g, '');
  const artistKey = normalizeTransliteratedText((meta.artist ?? '').split(',')[0] ?? '').replace(/\s+/g, '');
  const movieKey = normalizeTransliteratedText(meta.movie ?? meta.album ?? '').replace(/\s+/g, '');
  return `${titleKey}::${artistKey || movieKey}`;
}

function audioPreferenceRank(item: NormalizedMetadata): number {
  if (!item.audioUrl) return 0;
  if (isPreviewStreamUrl(item.audioUrl)) return 1;
  return item.audioFormat === 'FLAC' || item.audioFormat === 'WAV'
    ? 4
    : item.audioFormat === 'MP3'
      ? 3
      : 2;
}

export function deduplicateNormalizedMetadata(items: NormalizedMetadata[]): NormalizedMetadata[] {
  const indexByKey = new Map<string, number>();
  const out: NormalizedMetadata[] = [];
  for (const item of items) {
    if (!item.title.trim()) continue;
    const key = buildMetadataDedupeKey(item);
    const existingIdx = indexByKey.get(key);
    if (existingIdx !== undefined) {
      const existing = out[existingIdx]!;
      if (audioPreferenceRank(item) > audioPreferenceRank(existing)) {
        out[existingIdx] = {
          ...existing,
          ...item,
          album: item.album || existing.album,
          movie: item.movie || existing.movie,
          musicDirector: item.musicDirector || existing.musicDirector,
          lyricist: item.lyricist || existing.lyricist,
          releaseYear: item.releaseYear ?? existing.releaseYear,
          artwork: item.artwork || existing.artwork,
          sourceReference: item.sourceReference || existing.sourceReference,
        };
      }
      continue;
    }
    indexByKey.set(key, out.length);
    out.push(item);
  }
  return out;
}

function levenshteinSimilarity(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const maxLen = Math.max(a.length, b.length);
  if (maxLen === 0) return 1;

  const prev = new Array<number>(b.length + 1);
  const curr = new Array<number>(b.length + 1);
  for (let j = 0; j <= b.length; j += 1) prev[j] = j;

  for (let i = 1; i <= a.length; i += 1) {
    curr[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j]! + 1, curr[j - 1]! + 1, prev[j - 1]! + cost);
    }
    for (let j = 0; j <= b.length; j += 1) prev[j] = curr[j]!;
  }

  return Math.max(0, 1 - prev[b.length]! / maxLen);
}

function tokenJaccard(a: string, b: string): number {
  const setA = new Set(a.split(/\s+/).filter(Boolean));
  const setB = new Set(b.split(/\s+/).filter(Boolean));
  if (setA.size === 0 || setB.size === 0) return 0;
  let intersection = 0;
  for (const t of setA) {
    if (setB.has(t)) intersection += 1;
  }
  return intersection / (setA.size + setB.size - intersection);
}

function computeFieldSimilarity(a: string | null | undefined, b: string | null | undefined): number {
  const normA = normalizeTransliteratedText(a ?? '');
  const normB = normalizeTransliteratedText(b ?? '');
  if (!normA || !normB) return 0;
  if (normA === normB) return 1;
  if (normA.includes(normB) || normB.includes(normA)) {
    const ratio = Math.min(normA.length, normB.length) / Math.max(normA.length, normB.length);
    if (ratio >= 0.5) return Math.max(0.84, ratio);
  }
  return Math.max(levenshteinSimilarity(normA, normB), tokenJaccard(normA, normB));
}

export function evaluateSongMatch(
  meta: NormalizedMetadata,
  song: Song
): { priority: MatchPriorityTier; confidence: number; reason: string; needsConfirmation: boolean } | null {
  const rawExactMetaTitle = normalizeTamilUnicode(meta.title).toLowerCase();
  const rawExactSongTitle = normalizeTamilUnicode(song.title).toLowerCase();
  const normMetaTitle = normalizeTransliteratedText(meta.title);
  const normSongTitle = normalizeTransliteratedText(song.title);

  if (!normMetaTitle || !normSongTitle) return null;

  const titleSim = computeFieldSimilarity(meta.title, song.title);
  const movieSim = Math.max(
    computeFieldSimilarity(meta.movie, song.movie ?? song.album),
    computeFieldSimilarity(meta.album, song.album)
  );
  const singerSim = computeFieldSimilarity(meta.artist, song.artist);
  const directorSim = computeFieldSimilarity(meta.musicDirector ?? meta.artist, song.composer);

  // Priority 1: Exact song title
  if (rawExactMetaTitle === rawExactSongTitle || normMetaTitle === normSongTitle) {
    const bonus = Math.min(0.02, (movieSim + singerSim) * 0.01);
    const confidence = Number(Math.min(1, 0.98 + bonus).toFixed(2));
    return {
      priority: 1,
      confidence,
      reason: 'Exact song title match',
      needsConfirmation: false,
    };
  }

  // Priority 2: Song title + movie name
  if (titleSim >= 0.72 && movieSim >= 0.65) {
    const confidence = Number(Math.min(0.97, 0.88 + titleSim * 0.05 + movieSim * 0.04).toFixed(2));
    return {
      priority: 2,
      confidence,
      reason: 'Song title + movie/album match',
      needsConfirmation: confidence < 0.9,
    };
  }

  // Priority 3: Song title + singer
  if (titleSim >= 0.72 && singerSim >= 0.65) {
    const confidence = Number(Math.min(0.92, 0.82 + titleSim * 0.05 + singerSim * 0.05).toFixed(2));
    return {
      priority: 3,
      confidence,
      reason: 'Song title + singer match',
      needsConfirmation: confidence < 0.88,
    };
  }

  // Priority 4: Song title + music director
  if (titleSim >= 0.72 && directorSim >= 0.65) {
    const confidence = Number(Math.min(0.87, 0.77 + titleSim * 0.05 + directorSim * 0.05).toFixed(2));
    return {
      priority: 4,
      confidence,
      reason: 'Song title + music director match',
      needsConfirmation: true,
    };
  }

  // Priority 5: Normalized title similarity
  if (titleSim >= 0.58) {
    const confidence = Number(Math.min(0.82, titleSim * 0.9).toFixed(2));
    return {
      priority: 5,
      confidence,
      reason: 'Normalized title similarity',
      needsConfirmation: true,
    };
  }

  return null;
}

export function matchMetadataToPlaylists(
  meta: NormalizedMetadata,
  playlists: Playlist[],
  options: { maxCandidates?: number; extractedId?: string } = {}
): SongMatchCandidate[] {
  const maxCandidates = options.maxCandidates ?? 5;
  const candidates: SongMatchCandidate[] = [];
  const seenSongPairs = new Set<string>();

  for (const pl of playlists) {
    for (const song of pl.songs) {
      const pairKey = `${pl.id}::${song.id}`;
      if (seenSongPairs.has(pairKey)) continue;
      const evaluation = evaluateSongMatch(meta, song);
      if (!evaluation) continue;
      seenSongPairs.add(pairKey);
      candidates.push({
        extractedId: options.extractedId,
        playlistId: pl.id,
        playlistName: pl.name,
        songId: song.id,
        songTitle: song.title,
        songArtist: song.artist,
        songAlbum: song.album,
        priority: evaluation.priority,
        reason: evaluation.reason,
        confidence: evaluation.confidence,
        needsConfirmation: evaluation.needsConfirmation,
        status: 'pending_confirmation',
      });
    }
  }

  candidates.sort((a, b) => {
    if (a.priority !== b.priority) return a.priority - b.priority;
    return b.confidence - a.confidence;
  });

  return candidates.slice(0, maxCandidates);
}
