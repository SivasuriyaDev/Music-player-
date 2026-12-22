import { normalizeTransliteratedText } from './songMatcher.ts';
import { cleanSpotifyTrackTitle, decodeHtmlEntities, isPrivateOrLocalHost } from './tamilPlaylistEngine.ts';

export interface JioSaavnSearchCandidate {
  id: string;
  title: string;
  album: string;
  artists: string;
  music: string;
  language: string;
  durationSec: number | null;
  artwork: string;
  is320kbps: boolean;
  encryptedMediaUrl: string;
}

export interface JioSaavnTrackResolution {
  found: boolean;
  id: string | null;
  title: string | null;
  artists: string | null;
  album: string | null;
  durationSec: number | null;
  artwork: string | null;
  streamUrl: string | null;
  audioFormat: string | null;
  sourceLabel: string | null;
}

const JIOSAAVN_DES_KEY = new Uint8Array([0x33, 0x38, 0x33, 0x34, 0x36, 0x35, 0x39, 0x31]); // "38346591"

const DES_IP = [
  58, 50, 42, 34, 26, 18, 10, 2,
  60, 52, 44, 36, 28, 20, 12, 4,
  62, 54, 46, 38, 30, 22, 14, 6,
  64, 56, 48, 40, 32, 24, 16, 8,
  57, 49, 41, 33, 25, 17, 9, 1,
  59, 51, 43, 35, 27, 19, 11, 3,
  61, 53, 45, 37, 29, 21, 13, 5,
  63, 55, 47, 39, 31, 23, 15, 7,
];

const DES_FP = [
  40, 8, 48, 16, 56, 24, 64, 32,
  39, 7, 47, 15, 55, 23, 63, 31,
  38, 6, 46, 14, 54, 22, 62, 30,
  37, 5, 45, 13, 53, 21, 61, 29,
  36, 4, 44, 12, 52, 20, 60, 28,
  35, 3, 43, 11, 51, 19, 59, 27,
  34, 2, 42, 10, 50, 18, 58, 26,
  33, 1, 41, 9, 49, 17, 57, 25,
];

const DES_E = [
  32, 1, 2, 3, 4, 5,
  4, 5, 6, 7, 8, 9,
  8, 9, 10, 11, 12, 13,
  12, 13, 14, 15, 16, 17,
  16, 17, 18, 19, 20, 21,
  20, 21, 22, 23, 24, 25,
  24, 25, 26, 27, 28, 29,
  28, 29, 30, 31, 32, 1,
];

const DES_P = [
  16, 7, 20, 21,
  29, 12, 28, 17,
  1, 15, 23, 26,
  5, 18, 31, 10,
  2, 8, 24, 14,
  32, 27, 3, 9,
  19, 13, 30, 6,
  22, 11, 4, 25,
];

const DES_PC1 = [
  57, 49, 41, 33, 25, 17, 9,
  1, 58, 50, 42, 34, 26, 18,
  10, 2, 59, 51, 43, 35, 27,
  19, 11, 3, 60, 52, 44, 36,
  63, 55, 47, 39, 31, 23, 15,
  7, 62, 54, 46, 38, 30, 22,
  14, 6, 61, 53, 45, 37, 29,
  21, 13, 5, 28, 20, 12, 4,
];

const DES_PC2 = [
  14, 17, 11, 24, 1, 5,
  3, 28, 15, 6, 21, 10,
  23, 19, 12, 4, 26, 8,
  16, 7, 27, 20, 13, 2,
  41, 52, 31, 37, 47, 55,
  30, 40, 51, 45, 33, 48,
  44, 49, 39, 56, 34, 53,
  46, 42, 50, 36, 29, 32,
];

const DES_SHIFTS = [1, 1, 2, 2, 2, 2, 2, 2, 1, 2, 2, 2, 2, 2, 2, 1];

const DES_SBOX: number[][] = [
  [
    14, 4, 13, 1, 2, 15, 11, 8, 3, 10, 6, 12, 5, 9, 0, 7,
    0, 15, 7, 4, 14, 2, 13, 1, 10, 6, 12, 11, 9, 5, 3, 8,
    4, 1, 14, 8, 13, 6, 2, 11, 15, 12, 9, 7, 3, 10, 5, 0,
    15, 12, 8, 2, 4, 9, 1, 7, 5, 11, 3, 14, 10, 0, 6, 13,
  ],
  [
    15, 1, 8, 14, 6, 11, 3, 4, 9, 7, 2, 13, 12, 0, 5, 10,
    3, 13, 4, 7, 15, 2, 8, 14, 12, 0, 1, 10, 6, 9, 11, 5,
    0, 14, 7, 11, 10, 4, 13, 1, 5, 8, 12, 6, 9, 3, 2, 15,
    13, 8, 10, 1, 3, 15, 4, 2, 11, 6, 7, 12, 0, 5, 14, 9,
  ],
  [
    10, 0, 9, 14, 6, 3, 15, 5, 1, 13, 12, 7, 11, 4, 2, 8,
    13, 7, 0, 9, 3, 4, 6, 10, 2, 8, 5, 14, 12, 11, 15, 1,
    13, 6, 4, 9, 8, 15, 3, 0, 11, 1, 2, 12, 5, 10, 14, 7,
    1, 10, 13, 0, 6, 9, 8, 7, 4, 15, 14, 3, 11, 5, 2, 12,
  ],
  [
    7, 13, 14, 3, 0, 6, 9, 10, 1, 2, 8, 5, 11, 12, 4, 15,
    13, 8, 11, 5, 6, 15, 0, 3, 4, 7, 2, 12, 1, 10, 14, 9,
    10, 6, 9, 0, 12, 11, 7, 13, 15, 1, 3, 14, 5, 2, 8, 4,
    3, 15, 0, 6, 10, 1, 13, 8, 9, 4, 5, 11, 12, 7, 2, 14,
  ],
  [
    2, 12, 4, 1, 7, 10, 11, 6, 8, 5, 3, 15, 13, 0, 14, 9,
    14, 11, 2, 12, 4, 7, 13, 1, 5, 0, 15, 10, 3, 9, 8, 6,
    4, 2, 1, 11, 10, 13, 7, 8, 15, 9, 12, 5, 6, 3, 0, 14,
    11, 8, 12, 7, 1, 14, 2, 13, 6, 15, 0, 9, 10, 4, 5, 3,
  ],
  [
    12, 1, 10, 15, 9, 2, 6, 8, 0, 13, 3, 4, 14, 7, 5, 11,
    10, 15, 4, 2, 7, 12, 9, 5, 6, 1, 13, 14, 0, 11, 3, 8,
    9, 14, 15, 5, 2, 8, 12, 3, 7, 0, 4, 10, 1, 13, 11, 6,
    4, 3, 2, 12, 9, 5, 15, 10, 11, 14, 1, 7, 6, 0, 8, 13,
  ],
  [
    4, 11, 2, 14, 15, 0, 8, 13, 3, 12, 9, 7, 5, 10, 6, 1,
    13, 0, 11, 7, 4, 9, 1, 10, 14, 3, 5, 12, 2, 15, 8, 6,
    1, 4, 11, 13, 12, 3, 7, 14, 10, 15, 6, 8, 0, 5, 9, 2,
    6, 11, 13, 8, 1, 4, 10, 7, 9, 5, 0, 15, 14, 2, 3, 12,
  ],
  [
    13, 2, 8, 4, 6, 15, 11, 1, 10, 9, 3, 14, 5, 0, 12, 7,
    1, 15, 13, 8, 10, 3, 7, 4, 12, 5, 6, 11, 0, 14, 9, 2,
    7, 11, 4, 1, 9, 12, 14, 2, 0, 6, 10, 13, 15, 3, 5, 8,
    2, 1, 14, 7, 4, 10, 8, 13, 15, 12, 9, 0, 3, 5, 6, 11,
  ],
];

function getBit(buf: Uint8Array, oneBasedPos: number): number {
  const zeroBased = oneBasedPos - 1;
  const byteIndex = zeroBased >> 3;
  const bitOffset = 7 - (zeroBased & 7);
  return ((buf[byteIndex] ?? 0) >> bitOffset) & 1;
}

function permuteBits(input: Uint8Array, table: number[]): Uint8Array {
  const out = new Uint8Array(Math.ceil(table.length / 8));
  for (let i = 0; i < table.length; i += 1) {
    const bit = getBit(input, table[i]!);
    if (bit) {
      out[i >> 3] |= 1 << (7 - (i & 7));
    }
  }
  return out;
}

function generateDesSubkeys(key: Uint8Array): Uint8Array[] {
  const pc1 = permuteBits(key, DES_PC1);
  let c = 0;
  let d = 0;
  for (let i = 0; i < 28; i += 1) {
    c = (c << 1) | getBit(pc1, i + 1);
    d = (d << 1) | getBit(pc1, i + 29);
  }
  const mask28 = (1 << 28) - 1;
  const subkeys: Uint8Array[] = [];

  for (let round = 0; round < 16; round += 1) {
    const shift = DES_SHIFTS[round]!;
    c = ((c << shift) | (c >>> (28 - shift))) & mask28;
    d = ((d << shift) | (d >>> (28 - shift))) & mask28;

    const cd = new Uint8Array(7);
    for (let i = 0; i < 28; i += 1) {
      if ((c >>> (27 - i)) & 1) {
        cd[i >> 3] |= 1 << (7 - (i & 7));
      }
      if ((d >>> (27 - i)) & 1) {
        cd[(i + 28) >> 3] |= 1 << (7 - ((i + 28) & 7));
      }
    }
    subkeys.push(permuteBits(cd, DES_PC2));
  }
  return subkeys;
}

function desFeistel(right: Uint8Array, subkey: Uint8Array): Uint8Array {
  const expanded = permuteBits(right, DES_E);
  for (let i = 0; i < 6; i += 1) {
    expanded[i] ^= subkey[i]!;
  }

  const sOut = new Uint8Array(4);
  for (let box = 0; box < 8; box += 1) {
    const bitBase = box * 6;
    const b0 = getBit(expanded, bitBase + 1);
    const b1 = getBit(expanded, bitBase + 2);
    const b2 = getBit(expanded, bitBase + 3);
    const b3 = getBit(expanded, bitBase + 4);
    const b4 = getBit(expanded, bitBase + 5);
    const b5 = getBit(expanded, bitBase + 6);
    const row = (b0 << 1) | b5;
    const col = (b1 << 3) | (b2 << 2) | (b3 << 1) | b4;
    const val = DES_SBOX[box]![row * 16 + col]!;
    if (box % 2 === 0) {
      sOut[box >> 1] |= val << 4;
    } else {
      sOut[box >> 1] |= val;
    }
  }
  return permuteBits(sOut, DES_P);
}

const DES_SUBKEYS = generateDesSubkeys(JIOSAAVN_DES_KEY);

function decryptDesEcbBlock(block: Uint8Array): Uint8Array {
  const ip = permuteBits(block, DES_IP);
  let left = ip.subarray(0, 4);
  let right = ip.subarray(4, 8);

  for (let round = 15; round >= 0; round -= 1) {
    const f = desFeistel(right, DES_SUBKEYS[round]!);
    const nextRight = new Uint8Array(4);
    for (let i = 0; i < 4; i += 1) {
      nextRight[i] = left[i]! ^ f[i]!;
    }
    left = right;
    right = nextRight;
  }

  const combined = new Uint8Array(8);
  combined.set(right, 0);
  combined.set(left, 4);
  return permuteBits(combined, DES_FP);
}

function decodeBase64ToBytes(base64Str: string): Uint8Array {
  const normalized = base64Str.replace(/\s+/g, '');
  if (typeof globalThis.atob === 'function') {
    const binary = globalThis.atob(normalized);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      out[i] = binary.charCodeAt(i);
    }
    return out;
  }
  if (typeof Buffer !== 'undefined') {
    return new Uint8Array(Buffer.from(normalized, 'base64'));
  }
  throw new Error('Base64 decoder unavailable');
}

const UTF8_DECODER = new TextDecoder('utf-8');

export function decryptJioSaavnStreamUrls(
  encryptedMediaUrl: string,
  is320kbps = true
): {
  lowQuality: string;
  mediumQuality: string;
  highQuality: string;
  veryHighQuality: string;
} {
  const empty = {
    lowQuality: '',
    mediumQuality: '',
    highQuality: '',
    veryHighQuality: '',
  };

  try {
    const clean = encryptedMediaUrl.trim();
    if (!clean || clean.length < 16) return empty;

    const cipherBytes = decodeBase64ToBytes(clean);
    if (cipherBytes.length === 0 || cipherBytes.length % 8 !== 0) {
      return empty;
    }

    const plainBytes = new Uint8Array(cipherBytes.length);
    for (let offset = 0; offset < cipherBytes.length; offset += 8) {
      const decBlock = decryptDesEcbBlock(cipherBytes.subarray(offset, offset + 8));
      plainBytes.set(decBlock, offset);
    }

    let end = plainBytes.length;
    const padLen = plainBytes[plainBytes.length - 1] ?? 0;
    if (padLen >= 1 && padLen <= 8) {
      let validPad = true;
      for (let i = 0; i < padLen; i += 1) {
        if (plainBytes[plainBytes.length - 1 - i] !== padLen) {
          validPad = false;
          break;
        }
      }
      if (validPad) {
        end = plainBytes.length - padLen;
      }
    }

    const decoded = UTF8_DECODER.decode(plainBytes.subarray(0, end))
      .replace(/\0+$/g, '')
      .trim()
      .replace(/^http:\/\//i, 'https://');

    if (!/^https:\/\//i.test(decoded)) {
      return empty;
    }

    return {
      lowQuality: decoded.replace(/_96\.mp4/i, '_48.mp4'),
      mediumQuality: decoded,
      highQuality: decoded.replace(/_96\.mp4/i, '_160.mp4'),
      veryHighQuality: is320kbps ? decoded.replace(/_96\.mp4/i, '_320.mp4') : '',
    };
  } catch {
    return empty;
  }
}

export function isAllowedJioSaavnCdnUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    if (parsed.username || parsed.password) return false;
    const host = parsed.hostname.toLowerCase();
    if (isPrivateOrLocalHost(host)) return false;
    if (host.startsWith('preview.') || /_p\.mp4(\?|$)/i.test(parsed.pathname)) {
      return false;
    }
    return (
      host.endsWith('.saavncdn.com') ||
      host === 'saavncdn.com' ||
      host.endsWith('.jiosaavn.com')
    );
  } catch {
    return false;
  }
}

export function cleanJioSaavnTitle(title: string): string {
  return cleanSpotifyTrackTitle(decodeHtmlEntities(title))
    .replace(/\s*\(\s*from\s+[^)]+\)/gi, '')
    .replace(/\s*\[\s*from\s+[^\]]+\]/gi, '')
    .replace(
      /\s*\(\s*(?:tamil|telugu|hindi|malayalam|kannada|original motion picture soundtrack|soundtrack|single|film version)\s*\)/gi,
      ''
    )
    .replace(/\s+/g, ' ')
    .trim();
}

export function extractPrimaryArtist(artist?: string): string {
  if (!artist) return '';
  return artist.split(/,|&|\bfeat\.?\b|\bft\.?\b|\|/i)[0]?.trim() ?? '';
}

export function isGenericPlaylistAlbum(album?: string): boolean {
  if (!album) return true;
  return /\b(spotify|playlist|hot hits|all out|trending|top \d+|best of|essential|mix|hits|kollywood|romance|melody|party|retro|90s|2000s|2010s|tamil songs)\b/i.test(
    album
  );
}

export function scoreJioSaavnSearchCandidate(
  cand: JioSaavnSearchCandidate,
  targetTitle: string,
  targetArtist = '',
  _targetAlbum = ''
): number {
  const cleanTitle =
    cleanJioSaavnTitle(targetTitle) ||
    cleanSpotifyTrackTitle(targetTitle).trim() ||
    targetTitle.trim();
  const normTargetTitle = normalizeTransliteratedText(cleanTitle);
  const normCandTitle = normalizeTransliteratedText(cleanJioSaavnTitle(cand.title));
  const normRawCandTitle = normalizeTransliteratedText(decodeHtmlEntities(cand.title));

  if (!normTargetTitle || !normCandTitle) return -1;

  const langLower = cand.language.trim().toLowerCase();
  if (langLower && langLower !== 'tamil') {
    return -1;
  }

  if (cand.durationSec !== null && cand.durationSec < 45) {
    return -1;
  }

  const targetLower = targetTitle.toLowerCase();
  const candMetaLower = `${cand.title} ${cand.album}`.toLowerCase();
  const isVariantTarget =
    /\b(lofi|lo-fi|cover|karaoke|instrumental|unplugged|mashup|remix|rendition|slowed|reverb|drill|whistle)\b/i.test(
      targetLower
    );
  const isVariantCand =
    /\b(lofi|lo-fi|cover|tribute|karaoke|instrumental|unplugged|mashup|remix|rendition|slowed|reverb|drill|ringtone|afropop|piano\s*film)\b/i.test(
      candMetaLower
    );
  if (!isVariantTarget && isVariantCand) {
    return -1;
  }

  let titleScore = 0;
  if (normCandTitle === normTargetTitle || normRawCandTitle === normTargetTitle) {
    titleScore = 70;
  } else if (
    Math.min(normTargetTitle.length, normCandTitle.length) >= 5 &&
    Math.abs(normTargetTitle.length - normCandTitle.length) <= 2 &&
    (normCandTitle.startsWith(normTargetTitle) || normTargetTitle.startsWith(normCandTitle))
  ) {
    titleScore = 62;
  } else if (
    normTargetTitle.length >= 4 &&
    (normCandTitle.startsWith(`${normTargetTitle} `) ||
      normCandTitle.includes(` ${normTargetTitle}`) ||
      normCandTitle === normTargetTitle)
  ) {
    titleScore = 50;
  } else {
    const targetWords = normTargetTitle.split(' ').filter((w) => w.length >= 2);
    if (targetWords.length === 0) return -1;
    const candWords = new Set(normCandTitle.split(' ').filter((w) => w.length >= 2));
    const overlap = targetWords.filter((w) => candWords.has(w)).length;
    const ratio = overlap / targetWords.length;
    if (ratio < 0.75) return -1;
    titleScore = Math.round(ratio * 42);
  }

  let artistScore = 0;
  const targetArtists = targetArtist
    .split(/,|&|\bfeat\.?\b|\bft\.?\b|\|/i)
    .map((a) => normalizeTransliteratedText(a.trim()))
    .filter((a) => a.length >= 3);
  const combinedCandArtists = [cand.artists, cand.music].filter(Boolean).join(', ');
  const normCandArtist = normalizeTransliteratedText(combinedCandArtists);

  if (targetArtists.length > 0 && normCandArtist) {
    const hasArtistMatch = targetArtists.some((ta) => {
      if (normCandArtist.includes(ta) || ta.includes(normCandArtist)) return true;
      const parts = ta.split(' ').filter((w) => w.length >= 4);
      return parts.some((w) => normCandArtist.includes(w));
    });
    if (hasArtistMatch) {
      artistScore = 30;
    } else if (titleScore >= 70 && (normTargetTitle.includes(' ') || normTargetTitle.length >= 9)) {
      artistScore = 0;
    } else {
      return -1;
    }
  }

  return titleScore + artistScore + (langLower === 'tamil' ? 10 : 0);
}

export function parseJioSaavnSearchResults(rawJson: string): JioSaavnSearchCandidate[] {
  if (!rawJson || !rawJson.trim().startsWith('{')) return [];
  const parsed = JSON.parse(rawJson) as {
    results?: Array<Record<string, unknown>>;
  };
  const results = Array.isArray(parsed.results) ? parsed.results : [];
  const out: JioSaavnSearchCandidate[] = [];

  for (const item of results) {
    const id = typeof item.id === 'string' ? item.id.trim() : '';
    const titleRaw = typeof item.title === 'string' ? item.title.trim() : '';
    if (!id || !titleRaw) continue;

    const more = (item.more_info && typeof item.more_info === 'object'
      ? item.more_info
      : {}) as Record<string, unknown>;
    const enc =
      typeof more.encrypted_media_url === 'string' ? more.encrypted_media_url.trim() : '';
    if (!enc) continue;

    const artistMap = (more.artistMap && typeof more.artistMap === 'object'
      ? more.artistMap
      : {}) as Record<string, unknown>;
    const primaryArtistsRaw = Array.isArray(artistMap.primary_artists)
      ? artistMap.primary_artists
          .map((a) =>
            a && typeof a === 'object' && typeof (a as { name?: unknown }).name === 'string'
              ? decodeHtmlEntities((a as { name: string }).name.trim())
              : ''
          )
          .filter(Boolean)
      : [];
    const singersRaw = Array.isArray(artistMap.singers)
      ? artistMap.singers
          .map((a) =>
            a && typeof a === 'object' && typeof (a as { name?: unknown }).name === 'string'
              ? decodeHtmlEntities((a as { name: string }).name.trim())
              : ''
          )
          .filter(Boolean)
      : [];

    const artists = Array.from(new Set([...primaryArtistsRaw, ...singersRaw])).join(', ');
    const music = typeof more.music === 'string' ? decodeHtmlEntities(more.music.trim()) : '';
    const durRaw = Number.parseInt(String(more.duration ?? ''), 10);
    const durationSec = Number.isFinite(durRaw) && durRaw > 0 ? durRaw : null;
    const is320 = String(more['320kbps'] ?? '').toLowerCase() === 'true';
    const rawImage = typeof item.image === 'string' ? item.image.trim() : '';
    const artwork = rawImage.replace(/150x150/g, '500x500').replace(/^http:\/\//i, 'https://');

    out.push({
      id,
      title: decodeHtmlEntities(titleRaw),
      album: typeof more.album === 'string' ? decodeHtmlEntities(more.album.trim()) : '',
      artists,
      music,
      language: typeof item.language === 'string' ? item.language.trim() : '',
      durationSec,
      artwork,
      is320kbps: is320,
      encryptedMediaUrl: enc,
    });
  }

  return out;
}
