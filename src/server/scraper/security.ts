import dns from 'dns/promises';
import net from 'net';
import type { ScraperConfig, SelectorRule } from '../../types/scraper.ts';
import { isPrivateOrLocalHost } from '../../utils/tamilPlaylistEngine.ts';

const FORBIDDEN_HEADER_NAMES = new Set([
  'host',
  'connection',
  'content-length',
  'transfer-encoding',
  'cookie',
  'set-cookie',
  'proxy-authorization',
  'x-forwarded-for',
  'x-real-ip',
]);

const CODE_INJECTION_PATTERNS = [
  /__proto__/i,
  /constructor\s*\(/i,
  /\beval\s*\(/i,
  /\bFunction\s*\(/i,
  /<\s*script/i,
  /javascript:/i,
];

export const DEFAULT_AUDIO_EXTENSIONS = [
  'mp3',
  'm4a',
  'aac',
  'ogg',
  'wav',
  'flac',
  'opus',
] as const;

export const MAX_SCRAPER_PAGES = 500;

const VALID_AUDIO_EXTENSION_SET = new Set<string>(DEFAULT_AUDIO_EXTENSIONS);

function checkStringSafety(value: string, fieldName: string): string | null {
  for (const pattern of CODE_INJECTION_PATTERNS) {
    if (pattern.test(value)) {
      return `Unsafe pattern detected in ${fieldName}.`;
    }
  }
  return null;
}

function validateSelectorRule(rule: SelectorRule | undefined, fieldName: string): string | null {
  if (rule === undefined) return null;
  if (typeof rule === 'string') {
    if (!rule.trim()) return `${fieldName} selector cannot be empty.`;
    if (rule.length > 240) return `${fieldName} selector exceeds max length.`;
    return checkStringSafety(rule, fieldName);
  }
  if (!rule || typeof rule !== 'object' || typeof rule.selector !== 'string' || !rule.selector.trim()) {
    return `${fieldName} selector object must include a non-empty selector string.`;
  }
  if (rule.selector.length > 240) return `${fieldName} selector exceeds max length.`;
  const selCheck = checkStringSafety(rule.selector, fieldName);
  if (selCheck) return selCheck;
  if (rule.regex) {
    if (rule.regex.length > 160) return `${fieldName} regex is too long.`;
    try {
      new RegExp(rule.regex);
    } catch {
      return `${fieldName} contains an invalid regular expression.`;
    }
  }
  return null;
}

export function isIpPrivateOrReserved(ip: string): boolean {
  const clean = ip.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!clean) return true;
  if (net.isIPv4(clean)) {
    const parts = clean.split('.').map((n) => Number.parseInt(n, 10));
    const [a, b] = parts;
    if (a === undefined || b === undefined) return true;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
    return false;
  }
  if (net.isIPv6(clean)) {
    if (clean === '::' || clean === '::1') return true;
    if (clean.startsWith('fe80:') || clean.startsWith('fc') || clean.startsWith('fd')) return true;
    if (clean.startsWith('::ffff:')) {
      return isIpPrivateOrReserved(clean.slice(7));
    }
    return false;
  }
  return true;
}

export function validateScraperConfig(raw: unknown): {
  valid: boolean;
  config?: ScraperConfig;
  errors: string[];
} {
  const errors: string[] = [];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { valid: false, errors: ['Configuration must be a JSON object.'] };
  }

  const obj = raw as Record<string, unknown>;
  const id = typeof obj.id === 'string' ? obj.id.trim() : '';
  const name = typeof obj.name === 'string' ? obj.name.trim() : '';
  const baseUrl = typeof obj.baseUrl === 'string' ? obj.baseUrl.trim() : '';
  const mode = obj.mode === 'html' || obj.mode === 'json' ? obj.mode : null;
  const version = typeof obj.version === 'string' && obj.version.trim() ? obj.version.trim() : '1.0.0';
  const enabled = Boolean(obj.enabled);

  if (!id || !/^[a-z0-9][a-z0-9_-]{1,62}$/i.test(id)) {
    errors.push('id must be 2–63 characters using letters, numbers, underscores, or hyphens.');
  }
  if (!name || name.length > 100) {
    errors.push('name is required (max 100 characters).');
  }
  if (!mode) {
    errors.push('mode must be either "html" or "json".');
  }

  let parsedBaseUrl: URL | null = null;
  try {
    if (!/^https?:\/\//i.test(baseUrl)) {
      errors.push('baseUrl must start with https:// or http:// (check for typos like "https:https://").');
    }
    parsedBaseUrl = new URL(baseUrl);
    if (parsedBaseUrl.protocol !== 'https:' && parsedBaseUrl.protocol !== 'http:') {
      errors.push('baseUrl must use https:// or http://.');
    } else if (!parsedBaseUrl.hostname.includes('.') || /^https?$/i.test(parsedBaseUrl.hostname)) {
      errors.push('baseUrl must contain a valid domain name (for example https://example.com).');
    }
    if (parsedBaseUrl.username || parsedBaseUrl.password) {
      errors.push('baseUrl must not contain embedded credentials.');
    }
    if (isPrivateOrLocalHost(parsedBaseUrl.hostname)) {
      errors.push('baseUrl cannot point to localhost or private network ranges.');
    }
  } catch {
    errors.push('baseUrl must be a valid URL.');
  }

  // Validate headers
  const sanitizedHeaders: Record<string, string> = {};
  if (obj.headers && typeof obj.headers === 'object' && !Array.isArray(obj.headers)) {
    for (const [k, v] of Object.entries(obj.headers as Record<string, unknown>)) {
      const key = k.trim();
      if (!key || typeof v !== 'string') continue;
      if (FORBIDDEN_HEADER_NAMES.has(key.toLowerCase())) {
        errors.push(`Header "${key}" is restricted for security reasons.`);
        continue;
      }
      if (/[\r\n]/.test(key) || /[\r\n]/.test(v)) {
        errors.push(`Header "${key}" contains invalid newline characters.`);
        continue;
      }
      sanitizedHeaders[key] = v.slice(0, 500);
    }
  }

  // Validate search config
  const searchObj = (obj.search && typeof obj.search === 'object' ? obj.search : {}) as Record<string, unknown>;
  const method = searchObj.method === 'POST' ? 'POST' : 'GET';
  const searchPath = typeof searchObj.path === 'string' ? searchObj.path.trim() : '';
  if (!searchPath || !searchPath.startsWith('/')) {
    errors.push('search.path must be a relative path starting with "/".');
  }
  const queryParameter =
    typeof searchObj.queryParameter === 'string'
      ? searchObj.queryParameter.trim()
      : 'q';

  // Validate strict audio-only settings
  const strictAudioOnly = obj.strictAudioOnly !== false;
  let audioFormats: string[] = [...DEFAULT_AUDIO_EXTENSIONS];
  if (obj.audioFormats !== undefined) {
    if (!Array.isArray(obj.audioFormats)) {
      errors.push('audioFormats must be an array of audio extensions (e.g. ["mp3", "m4a"]).');
    } else {
      const normalizedFormats: string[] = [];
      for (const fmt of obj.audioFormats) {
        if (typeof fmt !== 'string') continue;
        const clean = fmt.trim().toLowerCase().replace(/^\./, '');
        if (!clean) continue;
        if (!VALID_AUDIO_EXTENSION_SET.has(clean)) {
          errors.push(
            `Unsupported audio format "${clean}". Allowed formats: ${DEFAULT_AUDIO_EXTENSIONS.join(', ')}.`
          );
          continue;
        }
        if (!normalizedFormats.includes(clean)) {
          normalizedFormats.push(clean);
        }
      }
      if (strictAudioOnly && normalizedFormats.length === 0) {
        errors.push('Select at least one audio extension when strictAudioOnly is enabled.');
      } else if (normalizedFormats.length > 0) {
        audioFormats = normalizedFormats;
      }
    }
  }

  // Validate extraction config
  const extObj = (obj.extraction && typeof obj.extraction === 'object'
    ? obj.extraction
    : {}) as Record<string, unknown>;

  const titleErr = validateSelectorRule(extObj.title as SelectorRule, 'extraction.title');
  if (titleErr) errors.push(titleErr);
  if (strictAudioOnly && mode === 'json' && !extObj.audioUrl) {
    errors.push('extraction.audioUrl selector is required when strictAudioOnly is enabled for JSON sources.');
  }
  for (const field of [
    'audioUrl',
    'artist',
    'album',
    'movie',
    'musicDirector',
    'lyricist',
    'releaseYear',
    'artwork',
    'sourceReference',
  ]) {
    const err = validateSelectorRule(extObj[field] as SelectorRule | undefined, `extraction.${field}`);
    if (err) errors.push(err);
  }

  let sanitizedDetailCrawl: ScraperConfig['extraction']['detailCrawl'];
  if (extObj.detailCrawl !== undefined && extObj.detailCrawl !== null) {
    if (typeof extObj.detailCrawl !== 'object' || Array.isArray(extObj.detailCrawl)) {
      errors.push('extraction.detailCrawl must be an object.');
    } else {
      const dc = extObj.detailCrawl as Record<string, unknown>;
      const linkSelector = typeof dc.linkSelector === 'string' ? dc.linkSelector.trim() : '';
      const linkErr = validateSelectorRule(linkSelector, 'extraction.detailCrawl.linkSelector');
      if (linkErr) errors.push(linkErr);

      for (const pageField of [
        'pageAlbumSelector',
        'pageMovieSelector',
        'pageMusicDirectorSelector',
        'pageReleaseYearSelector',
        'pageArtworkSelector',
      ] as const) {
        const pfErr = validateSelectorRule(
          dc[pageField] as SelectorRule | undefined,
          `extraction.detailCrawl.${pageField}`
        );
        if (pfErr) errors.push(pfErr);
      }

      const maxPages =
        typeof dc.maxPages === 'number' && Number.isFinite(dc.maxPages)
          ? Math.min(6, Math.max(1, Math.round(dc.maxPages)))
          : 4;

      if (!linkErr) {
        sanitizedDetailCrawl = {
          linkSelector,
          maxPages,
          pageAlbumSelector: dc.pageAlbumSelector as SelectorRule | undefined,
          pageMovieSelector: dc.pageMovieSelector as SelectorRule | undefined,
          pageMusicDirectorSelector: dc.pageMusicDirectorSelector as SelectorRule | undefined,
          pageReleaseYearSelector: dc.pageReleaseYearSelector as SelectorRule | undefined,
          pageArtworkSelector: dc.pageArtworkSelector as SelectorRule | undefined,
        };
      }
    }
  }

  const timeoutMs =
    typeof obj.timeoutMs === 'number' && Number.isFinite(obj.timeoutMs)
      ? Math.min(30000, Math.max(1000, Math.round(obj.timeoutMs)))
      : 8000;

  const retryObj = (obj.retry && typeof obj.retry === 'object' ? obj.retry : {}) as Record<string, unknown>;
  const maxRetries =
    typeof retryObj.maxRetries === 'number' && Number.isFinite(retryObj.maxRetries)
      ? Math.min(5, Math.max(0, Math.round(retryObj.maxRetries)))
      : 2;
  const baseDelayMs =
    typeof retryObj.baseDelayMs === 'number' && Number.isFinite(retryObj.baseDelayMs)
      ? Math.min(5000, Math.max(100, Math.round(retryObj.baseDelayMs)))
      : 400;

  const cacheTtlMs =
    typeof obj.cacheTtlMs === 'number' && Number.isFinite(obj.cacheTtlMs)
      ? Math.min(3600000, Math.max(0, Math.round(obj.cacheTtlMs)))
      : 300000;

  const rateObj = (obj.rateLimit && typeof obj.rateLimit === 'object' ? obj.rateLimit : {}) as Record<string, unknown>;
  const requestsPerMinute =
    typeof rateObj.requestsPerMinute === 'number' && Number.isFinite(rateObj.requestsPerMinute)
      ? Math.min(120, Math.max(1, Math.round(rateObj.requestsPerMinute)))
      : 20;

  // Validate pagination config
  const rawPag =
    searchObj.pagination && typeof searchObj.pagination === 'object'
      ? (searchObj.pagination as Record<string, unknown>)
      : null;
  const pagType =
    rawPag?.type === 'page' || rawPag?.type === 'offset' || rawPag?.type === 'next-link'
      ? rawPag.type
      : 'none';
  if (pagType === 'next-link' && rawPag?.nextPageSelector) {
    const nextSelErr = validateSelectorRule(
      String(rawPag.nextPageSelector),
      'search.pagination.nextPageSelector'
    );
    if (nextSelErr) errors.push(nextSelErr);
  }
  const sanitizedPagination: ScraperConfig['search']['pagination'] =
    pagType === 'none'
      ? { type: 'none' }
      : {
          type: pagType,
          param:
            typeof rawPag?.param === 'string' && rawPag.param.trim()
              ? rawPag.param.trim().slice(0, 60)
              : pagType === 'offset'
                ? 'offset'
                : 'page',
          startPage:
            typeof rawPag?.startPage === 'number' && Number.isFinite(rawPag.startPage)
              ? Math.max(0, Math.round(rawPag.startPage))
              : pagType === 'offset'
                ? 0
                : 1,
          pageSizeParam:
            typeof rawPag?.pageSizeParam === 'string' && rawPag.pageSizeParam.trim()
              ? rawPag.pageSizeParam.trim().slice(0, 60)
              : undefined,
          pageSize:
            typeof rawPag?.pageSize === 'number' && Number.isFinite(rawPag.pageSize)
              ? Math.min(100, Math.max(1, Math.round(rawPag.pageSize)))
              : 15,
          maxPages:
            typeof rawPag?.maxPages === 'number' && Number.isFinite(rawPag.maxPages)
              ? Math.min(MAX_SCRAPER_PAGES, Math.max(1, Math.round(rawPag.maxPages)))
              : 1,
          nextPageSelector:
            typeof rawPag?.nextPageSelector === 'string' && rawPag.nextPageSelector.trim()
              ? rawPag.nextPageSelector.trim().slice(0, 200)
              : undefined,
        };

  if (errors.length > 0 || !mode) {
    return { valid: false, errors };
  }

  const config: ScraperConfig = {
    id,
    name,
    enabled,
    status: enabled ? 'active' : 'disabled',
    version,
    baseUrl,
    mode,
    strictAudioOnly,
    audioFormats,
    headers: sanitizedHeaders,
    search: {
      method,
      path: searchPath,
      queryParameter,
      extraParams:
        searchObj.extraParams && typeof searchObj.extraParams === 'object' && !Array.isArray(searchObj.extraParams)
          ? Object.fromEntries(
              Object.entries(searchObj.extraParams as Record<string, unknown>)
                .filter(([, v]) => typeof v === 'string')
                .map(([k, v]) => [k, String(v)])
            )
          : undefined,
      pagination: sanitizedPagination,
    },
    extraction: {
      itemSelector: typeof extObj.itemSelector === 'string' ? extObj.itemSelector : undefined,
      itemsPath: typeof extObj.itemsPath === 'string' ? extObj.itemsPath : undefined,
      title: extObj.title as SelectorRule,
      audioUrl: extObj.audioUrl as SelectorRule | undefined,
      artist: extObj.artist as SelectorRule | undefined,
      album: extObj.album as SelectorRule | undefined,
      movie: extObj.movie as SelectorRule | undefined,
      musicDirector: extObj.musicDirector as SelectorRule | undefined,
      lyricist: extObj.lyricist as SelectorRule | undefined,
      releaseYear: extObj.releaseYear as SelectorRule | undefined,
      artwork: extObj.artwork as SelectorRule | undefined,
      sourceReference: extObj.sourceReference as SelectorRule | undefined,
      ...(sanitizedDetailCrawl ? { detailCrawl: sanitizedDetailCrawl } : {}),
    },
    timeoutMs,
    retry: { maxRetries, baseDelayMs },
    cacheTtlMs,
    rateLimit: { requestsPerMinute },
    respectRobotsTxt: obj.respectRobotsTxt !== false,
    notes: typeof obj.notes === 'string' ? obj.notes.slice(0, 500) : undefined,
  };

  return { valid: true, config, errors: [] };
}

export async function assertSafeOutboundUrl(
  rawUrl: string,
  options: { skipDnsCheck?: boolean; allowHttp?: boolean } = {}
): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('Invalid outbound URL.');
  }

  const allowedProtocols = options.allowHttp ? ['https:', 'http:'] : ['https:'];
  if (!allowedProtocols.includes(parsed.protocol)) {
    throw new Error(`Protocol "${parsed.protocol}" is not permitted for outbound scraper requests.`);
  }
  if (parsed.username || parsed.password) {
    throw new Error('Outbound URL must not contain embedded credentials.');
  }
  if (isPrivateOrLocalHost(parsed.hostname)) {
    throw new Error('Blocked request to localhost or private network address.');
  }

  if (!options.skipDnsCheck) {
    const records = await dns.lookup(parsed.hostname, { all: true });
    if (records.length === 0) {
      throw new Error(`Unable to resolve host "${parsed.hostname}".`);
    }
    for (const rec of records) {
      if (isIpPrivateOrReserved(rec.address)) {
        throw new Error(`Blocked DNS resolution to private IP address for "${parsed.hostname}".`);
      }
    }
  }

  return parsed;
}

export function sanitizeExtractedText(raw: string | null | undefined): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const cleaned = raw
    .replace(/<[^>]*>/g, ' ')
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.length > 0 ? cleaned : null;
}

export function parseReleaseYear(raw: string | number | null | undefined): number | null {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) && raw >= 1900 && raw <= 2100 ? Math.round(raw) : null;
  }
  if (typeof raw !== 'string') return null;
  const match = raw.match(/\b(19\d{2}|20\d{2})\b/);
  if (!match) return null;
  const year = Number.parseInt(match[1]!, 10);
  return year >= 1900 && year <= 2100 ? year : null;
}

export function sanitizeResolvedUrl(raw: string | null | undefined, baseUrl: string): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || /^javascript:/i.test(trimmed) || /^data:/i.test(trimmed)) return null;
  try {
    const resolved = new URL(trimmed, baseUrl);
    if (resolved.protocol !== 'https:' && resolved.protocol !== 'http:') return null;
    if (resolved.username || resolved.password) return null;
    if (isPrivateOrLocalHost(resolved.hostname)) return null;
    return resolved.toString();
  } catch {
    return null;
  }
}

export function extractAllowedAudioExtension(
  rawUrl: string | null | undefined,
  allowedFormats?: string[]
): string | null {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  const checkCandidate = (candidatePath: string): string | null => {
    const cleanPath = candidatePath.split(/[?#]/)[0]?.trim().toLowerCase() ?? '';
    const dotIdx = cleanPath.lastIndexOf('.');
    if (dotIdx === -1 || dotIdx === cleanPath.length - 1) return null;
    const ext = cleanPath.slice(dotIdx + 1);
    if (!VALID_AUDIO_EXTENSION_SET.has(ext)) return null;
    if (allowedFormats && allowedFormats.length > 0) {
      const allowedSet = new Set(
        allowedFormats.map((f) => f.trim().toLowerCase().replace(/^\./, ''))
      );
      if (!allowedSet.has(ext)) return null;
    }
    return ext;
  };

  try {
    const parsed = new URL(rawUrl, 'https://placeholder.local');
    const pathExt = checkCandidate(parsed.pathname);
    if (pathExt) return pathExt;

    for (const paramVal of parsed.searchParams.values()) {
      const paramExt = checkCandidate(paramVal);
      if (paramExt) return paramExt;
    }
    return null;
  } catch {
    return null;
  }
}

export function sanitizeResolvedAudioUrl(
  raw: string | null | undefined,
  baseUrl: string,
  allowedFormats?: string[]
): { url: string; format: string } | null {
  const resolved = sanitizeResolvedUrl(raw, baseUrl);
  if (!resolved) return null;
  const ext = extractAllowedAudioExtension(resolved, allowedFormats);
  if (!ext) return null;
  return { url: resolved, format: ext.toUpperCase() };
}

export function isPathAllowedByRobotsTxt(robotsContent: string, targetPath: string): boolean {
  const lines = robotsContent.split(/\r?\n/);
  let inGlobalSection = false;
  const disallows: string[] = [];
  const allows: string[] = [];

  for (const rawLine of lines) {
    const line = rawLine.split('#')[0]?.trim() ?? '';
    if (!line) continue;
    const colonIdx = line.indexOf(':');
    if (colonIdx === -1) continue;
    const directive = line.slice(0, colonIdx).trim().toLowerCase();
    const value = line.slice(colonIdx + 1).trim();

    if (directive === 'user-agent') {
      inGlobalSection = value === '*';
    } else if (inGlobalSection && directive === 'disallow' && value) {
      disallows.push(value);
    } else if (inGlobalSection && directive === 'allow' && value) {
      allows.push(value);
    }
  }

  for (const allowRule of allows) {
    if (targetPath.startsWith(allowRule)) return true;
  }
  for (const disallowRule of disallows) {
    if (disallowRule === '/' || targetPath.startsWith(disallowRule)) {
      return false;
    }
  }
  return true;
}
