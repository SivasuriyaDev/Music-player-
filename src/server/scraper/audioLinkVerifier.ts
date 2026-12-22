import type { AudioLinkVerificationResult, AudioVerifyStatus } from '../../types/scraper.ts';
import { isPreviewStreamUrl } from '../../utils/tamilPlaylistEngine.ts';
import type { OutboundFetcher } from './engine.ts';
import {
  assertSafeOutboundUrl,
  extractAllowedAudioExtension,
  isPathAllowedByRobotsTxt,
} from './security.ts';

const DEFAULT_USER_AGENT = 'IsaiStream-MetadataEngine/1.0 (+https://isaistream.local)';
const MIN_VALID_AUDIO_BYTES = 32 * 1024; // 32 KB — excludes broken stubs & empty error responses
const CACHE_TTL_MS = 15 * 60 * 1000;
const ROBOTS_CACHE_TTL_MS = 30 * 60 * 1000;

interface CachedVerification {
  result: AudioLinkVerificationResult;
  expiresAt: number;
}

interface CachedRobots {
  content: string;
  expiresAt: number;
}

const VERIFICATION_CACHE = new Map<string, CachedVerification>();
const ROBOTS_CACHE = new Map<string, CachedRobots>();

export interface AudioVerifyOptions {
  fetcher?: OutboundFetcher;
  respectRobotsTxt?: boolean;
  timeoutMs?: number;
  skipDnsCheck?: boolean;
  allowHttp?: boolean;
  forceRefresh?: boolean;
  useCache?: boolean;
  concurrency?: number;
}

export function clearAudioLinkVerifierCache(): void {
  VERIFICATION_CACHE.clear();
  ROBOTS_CACHE.clear();
}

export function formatFileSizeBytes(bytes: number | null | undefined): string | null {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes <= 0) return null;
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  if (bytes >= 1024) {
    return `${Math.round(bytes / 1024)} KB`;
  }
  return `${bytes} B`;
}

export function detectAudioMagicBytes(bytes: Uint8Array): string | null {
  if (!bytes || bytes.length < 4) return null;

  // ID3 tag header (MP3)
  if (bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33) {
    return 'MP3';
  }
  // Raw MP3 MPEG audio frame sync (11 set bits: 0xFF 0xE0..0xFF)
  if (bytes[0] === 0xff && (bytes[1]! & 0xe0) === 0xe0) {
    return 'MP3';
  }
  // FLAC ('fLaC')
  if (
    bytes[0] === 0x66 &&
    bytes[1] === 0x4c &&
    bytes[2] === 0x61 &&
    bytes[3] === 0x43
  ) {
    return 'FLAC';
  }
  // Ogg ('OggS')
  if (
    bytes[0] === 0x4f &&
    bytes[1] === 0x67 &&
    bytes[2] === 0x67 &&
    bytes[3] === 0x53
  ) {
    return 'OGG';
  }
  // WAV ('RIFF' .... 'WAVE')
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x41 &&
    bytes[10] === 0x56 &&
    bytes[11] === 0x45
  ) {
    return 'WAV';
  }
  // ISO BMFF / M4A / AAC ('....ftyp')
  if (
    bytes.length >= 8 &&
    bytes[4] === 0x66 &&
    bytes[5] === 0x74 &&
    bytes[6] === 0x79 &&
    bytes[7] === 0x70
  ) {
    return 'M4A';
  }
  return null;
}

function looksLikeTextOrHtmlPrefix(bytes: Uint8Array): boolean {
  if (!bytes || bytes.length === 0) return false;
  const sample = new TextDecoder('utf-8', { fatal: false })
    .decode(bytes.subarray(0, Math.min(bytes.length, 160)))
    .trimStart()
    .toLowerCase();
  return (
    sample.startsWith('<!doctype') ||
    sample.startsWith('<html') ||
    sample.startsWith('<head') ||
    sample.startsWith('<body') ||
    sample.startsWith('<?xml') ||
    sample.startsWith('{"error"') ||
    sample.startsWith('{"message"')
  );
}

function parseContentType(raw: string | null): string | null {
  if (!raw) return null;
  const clean = raw.split(';')[0]?.trim().toLowerCase() ?? '';
  return clean || null;
}

function parseTotalLength(headers: { get(name: string): string | null }): number | null {
  const contentRange = headers.get('content-range');
  if (contentRange) {
    const match = contentRange.match(/\/(\d+)\s*$/);
    if (match?.[1]) {
      const total = Number.parseInt(match[1], 10);
      if (Number.isFinite(total) && total > 0) return total;
    }
  }
  const contentLength = headers.get('content-length');
  if (contentLength) {
    const parsed = Number.parseInt(contentLength, 10);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return null;
}

function formatFromContentType(contentType: string | null): string | null {
  if (!contentType) return null;
  if (contentType === 'audio/mpeg' || contentType === 'audio/mp3') return 'MP3';
  if (contentType === 'audio/mp4' || contentType === 'audio/x-m4a' || contentType === 'video/mp4') {
    return 'M4A';
  }
  if (contentType === 'audio/flac' || contentType === 'audio/x-flac') return 'FLAC';
  if (contentType === 'audio/ogg' || contentType === 'application/ogg') return 'OGG';
  if (contentType === 'audio/wav' || contentType === 'audio/x-wav' || contentType === 'audio/wave') {
    return 'WAV';
  }
  if (contentType === 'audio/aac' || contentType === 'audio/aacp') return 'AAC';
  if (contentType === 'audio/opus') return 'OPUS';
  if (contentType.startsWith('audio/')) {
    return contentType.slice('audio/'.length).replace(/^x-/, '').toUpperCase() || 'AUDIO';
  }
  return null;
}

function isRejectedNonAudioContentType(contentType: string | null): boolean {
  if (!contentType) return false;
  return (
    contentType.startsWith('text/') ||
    contentType === 'application/json' ||
    contentType === 'application/xhtml+xml' ||
    contentType === 'application/xml' ||
    contentType === 'application/javascript' ||
    contentType.startsWith('image/')
  );
}

function isAcceptedAudioContentType(contentType: string | null): boolean {
  if (!contentType) return false;
  return (
    contentType.startsWith('audio/') ||
    contentType === 'video/mp4' ||
    contentType === 'application/ogg'
  );
}

function buildResult(
  url: string,
  status: AudioVerifyStatus,
  reason: string,
  partial: Partial<AudioLinkVerificationResult> = {}
): AudioLinkVerificationResult {
  const contentLength = partial.contentLength ?? null;
  return {
    url,
    finalUrl: partial.finalUrl ?? null,
    verified: status === 'verified',
    status,
    httpStatus: partial.httpStatus ?? null,
    contentType: partial.contentType ?? null,
    contentLength,
    fileSizeLabel: formatFileSizeBytes(contentLength),
    detectedFormat: partial.detectedFormat ?? null,
    reason,
    checkedAt: new Date().toISOString(),
  };
}

async function safeFetchManualRedirects(
  startUrl: string,
  init: RequestInit,
  deps: {
    fetcher: OutboundFetcher;
    timeoutMs: number;
    skipDnsCheck?: boolean;
    allowHttp?: boolean;
  },
  maxRedirects = 3
): Promise<{
  response: Awaited<ReturnType<OutboundFetcher>>;
  finalUrl: string;
}> {
  let currentUrl = startUrl;
  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    await assertSafeOutboundUrl(currentUrl, {
      skipDnsCheck: deps.skipDnsCheck,
      allowHttp: deps.allowHttp,
    });

    const response = await deps.fetcher(currentUrl, {
      ...init,
      redirect: 'manual',
      signal: AbortSignal.timeout(deps.timeoutMs),
    });

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      if (!location) {
        throw new Error(`Redirect (${response.status}) missing Location header.`);
      }
      const nextUrl = new URL(location, currentUrl).toString();
      await assertSafeOutboundUrl(nextUrl, {
        skipDnsCheck: deps.skipDnsCheck,
        allowHttp: deps.allowHttp,
      });
      currentUrl = nextUrl;
      continue;
    }

    return { response, finalUrl: currentUrl };
  }

  throw new Error('Exceeded maximum safe redirects (3).');
}

async function checkTargetRobotsAllowed(
  targetUrl: URL,
  deps: {
    fetcher: OutboundFetcher;
    timeoutMs: number;
    skipDnsCheck?: boolean;
    allowHttp?: boolean;
    useCache: boolean;
  }
): Promise<boolean> {
  const origin = targetUrl.origin;
  let robotsText: string | null = null;

  if (deps.useCache) {
    const cached = ROBOTS_CACHE.get(origin);
    if (cached && cached.expiresAt > Date.now()) {
      robotsText = cached.content;
    }
  }

  if (robotsText === null) {
    try {
      const { response } = await safeFetchManualRedirects(
        `${origin}/robots.txt`,
        {
          method: 'GET',
          headers: { 'User-Agent': DEFAULT_USER_AGENT },
        },
        deps,
        2
      );
      robotsText = response.ok ? await response.text() : '';
    } catch {
      robotsText = '';
    }
    if (deps.useCache) {
      ROBOTS_CACHE.set(origin, {
        content: robotsText,
        expiresAt: Date.now() + ROBOTS_CACHE_TTL_MS,
      });
    }
  }

  if (!robotsText) return true;
  return isPathAllowedByRobotsTxt(robotsText, `${targetUrl.pathname}${targetUrl.search}`);
}

/**
 * Verifies that a discovered audio download URL is safe, robots.txt-compliant,
 * reachable (HTTP 200/206), not a 30s trial preview, and serves a real playable audio file.
 */
export async function verifyAudioDownloadLink(
  rawUrl: string,
  options: AudioVerifyOptions = {}
): Promise<AudioLinkVerificationResult> {
  const trimmed = typeof rawUrl === 'string' ? rawUrl.trim() : '';
  if (!trimmed) {
    return buildResult(trimmed, 'unsafe_url', 'Audio URL is empty.');
  }

  if (isPreviewStreamUrl(trimmed)) {
    return buildResult(
      trimmed,
      'preview_rejected',
      'Rejected 30-second preview/trial clip URL.'
    );
  }

  const respectRobotsTxt = options.respectRobotsTxt !== false;
  const useCache = options.useCache ?? !options.fetcher;
  const cacheKey = `${respectRobotsTxt ? 'r1' : 'r0'}::${trimmed}`;

  if (useCache && !options.forceRefresh) {
    const cached = VERIFICATION_CACHE.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.result;
    }
  }

  const timeoutMs = Math.min(12_000, Math.max(1500, options.timeoutMs ?? 5500));
  const fetcher: OutboundFetcher =
    options.fetcher ?? ((url, init) => fetch(url, init));

  const saveAndReturn = (res: AudioLinkVerificationResult): AudioLinkVerificationResult => {
    if (useCache) {
      VERIFICATION_CACHE.set(cacheKey, {
        result: res,
        expiresAt: Date.now() + CACHE_TTL_MS,
      });
    }
    return res;
  };

  let parsedInitial: URL;
  try {
    parsedInitial = await assertSafeOutboundUrl(trimmed, {
      skipDnsCheck: options.skipDnsCheck,
      allowHttp: options.allowHttp,
    });
  } catch (err) {
    return saveAndReturn(
      buildResult(
        trimmed,
        'unsafe_url',
        err instanceof Error ? err.message : 'Audio URL failed outbound safety validation.'
      )
    );
  }

  const netDeps = {
    fetcher,
    timeoutMs,
    skipDnsCheck: options.skipDnsCheck,
    allowHttp: options.allowHttp,
    useCache,
  };

  if (respectRobotsTxt) {
    const allowed = await checkTargetRobotsAllowed(parsedInitial, netDeps);
    if (!allowed) {
      return saveAndReturn(
        buildResult(
          trimmed,
          'robots_blocked',
          `Blocked by robots.txt policy for "${parsedInitial.pathname}".`
        )
      );
    }
  }

  let finalUrl = trimmed;
  let httpStatus: number | null = null;
  let contentType: string | null = null;
  let contentLength: number | null = null;
  let sniffedBytes: Uint8Array | null = null;

  try {
    // 1. Lightweight HEAD probe first
    const headResult = await safeFetchManualRedirects(
      trimmed,
      {
        method: 'HEAD',
        headers: {
          'User-Agent': DEFAULT_USER_AGENT,
          Accept: 'audio/*, application/octet-stream;q=0.9, */*;q=0.1',
        },
      },
      netDeps,
      3
    );

    finalUrl = headResult.finalUrl;
    httpStatus = headResult.response.status;
    contentType = parseContentType(headResult.response.headers.get('content-type'));
    contentLength = parseTotalLength(headResult.response.headers);

    // Check robots.txt on final redirect destination if redirected to a different path/origin
    if (respectRobotsTxt && finalUrl !== trimmed) {
      const parsedFinal = new URL(finalUrl);
      const finalAllowed = await checkTargetRobotsAllowed(parsedFinal, netDeps);
      if (!finalAllowed) {
        return saveAndReturn(
          buildResult(
            trimmed,
            'robots_blocked',
            `Redirect target "${parsedFinal.pathname}" is blocked by robots.txt policy.`,
            { finalUrl, httpStatus }
          )
        );
      }
    }

    if (isPreviewStreamUrl(finalUrl)) {
      return saveAndReturn(
        buildResult(
          trimmed,
          'preview_rejected',
          'Redirected to a 30-second preview/trial audio stream.',
          { finalUrl, httpStatus }
        )
      );
    }

    const needsRangeFallback =
      httpStatus === 405 ||
      httpStatus === 501 ||
      httpStatus === 403 ||
      ((httpStatus === 200 || httpStatus === 206) &&
        !isAcceptedAudioContentType(contentType) &&
        !isRejectedNonAudioContentType(contentType));

    // 2. Fallback to small Range GET (first 1 KB) when HEAD is unsupported or Content-Type is generic
    if (needsRangeFallback) {
      const rangeResult = await safeFetchManualRedirects(
        finalUrl,
        {
          method: 'GET',
          headers: {
            'User-Agent': DEFAULT_USER_AGENT,
            Range: 'bytes=0-1023',
            Accept: 'audio/*, application/octet-stream;q=0.9, */*;q=0.1',
          },
        },
        netDeps,
        3
      );

      finalUrl = rangeResult.finalUrl;
      httpStatus = rangeResult.response.status;
      contentType =
        parseContentType(rangeResult.response.headers.get('content-type')) ?? contentType;
      contentLength = parseTotalLength(rangeResult.response.headers) ?? contentLength;

      if (httpStatus === 200 || httpStatus === 206) {
        if (typeof rangeResult.response.arrayBuffer === 'function') {
          const buf = await rangeResult.response.arrayBuffer();
          sniffedBytes = new Uint8Array(buf.slice(0, 1024));
        } else {
          const textSample = await rangeResult.response.text();
          sniffedBytes = new TextEncoder().encode(textSample.slice(0, 1024));
        }
      }
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Network error verifying audio link.';
    const isUnsafe = /Blocked|not permitted|credentials|private|Invalid outbound/i.test(message);
    return saveAndReturn(
      buildResult(trimmed, isUnsafe ? 'unsafe_url' : 'unreachable', message, {
        finalUrl,
        httpStatus,
      })
    );
  }

  if (httpStatus !== 200 && httpStatus !== 206) {
    return saveAndReturn(
      buildResult(
        trimmed,
        'unreachable',
        `Download link returned HTTP ${httpStatus ?? 'error'} instead of a playable audio file.`,
        { finalUrl, httpStatus, contentType, contentLength }
      )
    );
  }

  if (isRejectedNonAudioContentType(contentType)) {
    return saveAndReturn(
      buildResult(
        trimmed,
        'invalid_content',
        `Link returned "${contentType}" instead of a direct audio file.`,
        { finalUrl, httpStatus, contentType, contentLength }
      )
    );
  }

  if (sniffedBytes && looksLikeTextOrHtmlPrefix(sniffedBytes)) {
    return saveAndReturn(
      buildResult(
        trimmed,
        'invalid_content',
        'Download link served an HTML/text page instead of binary audio data.',
        { finalUrl, httpStatus, contentType, contentLength }
      )
    );
  }

  if (contentLength !== null && contentLength > 0 && contentLength < MIN_VALID_AUDIO_BYTES) {
    return saveAndReturn(
      buildResult(
        trimmed,
        'invalid_content',
        `Audio file is too small (${formatFileSizeBytes(contentLength)}) to be a full playable song.`,
        { finalUrl, httpStatus, contentType, contentLength }
      )
    );
  }

  const magicFormat = sniffedBytes ? detectAudioMagicBytes(sniffedBytes) : null;
  const headerFormat = formatFromContentType(contentType);
  const urlExt = extractAllowedAudioExtension(finalUrl) ?? extractAllowedAudioExtension(trimmed);
  const detectedFormat = magicFormat ?? headerFormat ?? (urlExt ? urlExt.toUpperCase() : null);

  const isBinaryAudio =
    isAcceptedAudioContentType(contentType) ||
    Boolean(magicFormat) ||
    ((contentType === 'application/octet-stream' || contentType === 'binary/octet-stream') &&
      Boolean(urlExt));

  if (!isBinaryAudio) {
    return saveAndReturn(
      buildResult(
        trimmed,
        'invalid_content',
        `Could not confirm audio file signature (Content-Type: ${contentType ?? 'unknown'}).`,
        { finalUrl, httpStatus, contentType, contentLength, detectedFormat }
      )
    );
  }

  const sizeLabel = formatFileSizeBytes(contentLength);
  return saveAndReturn(
    buildResult(
      trimmed,
      'verified',
      `Verified playable ${detectedFormat ?? 'AUDIO'}${sizeLabel ? ` (${sizeLabel})` : ''} via HTTP ${httpStatus}.`,
      {
        finalUrl,
        httpStatus,
        contentType,
        contentLength,
        detectedFormat,
      }
    )
  );
}

/**
 * Verifies a batch of audio download links with bounded concurrency (default 5).
 */
export async function verifyAudioDownloadLinksBatch(
  urls: string[],
  options: AudioVerifyOptions = {}
): Promise<Map<string, AudioLinkVerificationResult>> {
  const uniqueUrls = Array.from(
    new Set(urls.map((u) => (typeof u === 'string' ? u.trim() : '')).filter(Boolean))
  );
  const results = new Map<string, AudioLinkVerificationResult>();
  if (uniqueUrls.length === 0) return results;

  const concurrency = Math.min(8, Math.max(1, options.concurrency ?? 5));
  let cursor = 0;

  const worker = async () => {
    while (cursor < uniqueUrls.length) {
      const idx = cursor;
      cursor += 1;
      const targetUrl = uniqueUrls[idx];
      if (!targetUrl) continue;
      const verification = await verifyAudioDownloadLink(targetUrl, options);
      results.set(targetUrl, verification);
    }
  };

  await Promise.all(
    Array.from({ length: Math.min(concurrency, uniqueUrls.length) }, () => worker())
  );

  return results;
}
