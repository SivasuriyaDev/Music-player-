import * as cheerio from 'cheerio';
import type { NormalizedMetadata, ScraperConfig, SelectorRule } from '../../types/scraper.ts';
import { decodeHtmlEntities } from '../../utils/tamilPlaylistEngine.ts';
import {
  parseReleaseYear,
  sanitizeExtractedText,
  sanitizeResolvedAudioUrl,
  sanitizeResolvedUrl,
} from './security.ts';

function getByJsonPath(obj: unknown, pathExpr: string): unknown {
  if (!obj || typeof obj !== 'object' || !pathExpr) return undefined;
  const tokens = pathExpr
    .replace(/\[(\d+)\]/g, '.$1')
    .split('.')
    .filter(Boolean);

  let curr: unknown = obj;
  for (const token of tokens) {
    if (curr === null || curr === undefined || typeof curr !== 'object') return undefined;
    curr = (curr as Record<string, unknown>)[token];
  }
  return curr;
}

function applyRuleTransform(
  rawValue: string | null,
  rule: SelectorRule | undefined,
  baseUrl: string
): string | number | null {
  if (!rawValue) return null;
  let value = decodeHtmlEntities(rawValue);

  if (typeof rule === 'object' && rule.regex) {
    try {
      const m = value.match(new RegExp(rule.regex, 'i'));
      value = m ? (m[1] ?? m[0] ?? '') : '';
    } catch {
      return null;
    }
  }

  const sanitized = sanitizeExtractedText(value);
  if (!sanitized) return null;

  if (typeof rule === 'object') {
    if (rule.transform === 'year') return parseReleaseYear(sanitized);
    if (rule.transform === 'url') return sanitizeResolvedUrl(sanitized, baseUrl);
    if (rule.transform === 'number') {
      const num = Number.parseFloat(sanitized);
      return Number.isFinite(num) ? num : null;
    }
  }
  return sanitized;
}

const URL_ATTR_CANDIDATES = [
  'src',
  'href',
  'data-download',
  'data-download-url',
  'data-file',
  'data-track-url',
  'data-src',
  'data-audio',
  'data-mp3',
  'data-stream',
  'data-url',
  'data-href',
  'data-lazy-src',
] as const;

function readFirstUrlAttr(el: cheerio.Cheerio<any>): string | null {
  for (const attr of URL_ATTR_CANDIDATES) {
    const val = el.attr(attr);
    if (val && val.trim()) return val.trim();
  }
  const nestedSource = el.find('source[src], source[data-src]').first();
  if (nestedSource.length > 0) {
    const srcVal = nestedSource.attr('src') ?? nestedSource.attr('data-src');
    if (srcVal && srcVal.trim()) return srcVal.trim();
  }
  return null;
}

function extractHtmlField(
  $: cheerio.CheerioAPI,
  root: cheerio.Cheerio<any>,
  rule: SelectorRule | undefined,
  baseUrl: string
): string | number | null {
  if (!rule) return null;
  const selectorStr = typeof rule === 'string' ? rule : rule.selector;
  const attrName = typeof rule === 'object' ? rule.attr : undefined;

  // Support "selector@attr" shorthand
  const fullSelector = selectorStr.trim();
  let cssSelector = fullSelector;
  let resolvedAttr = attrName;
  const atIdx = fullSelector.lastIndexOf('@');
  if (!resolvedAttr && atIdx > 0) {
    cssSelector = fullSelector.slice(0, atIdx).trim();
    resolvedAttr = fullSelector.slice(atIdx + 1).trim();
  }

  let matched: cheerio.Cheerio<any>;
  if (!cssSelector) {
    matched = root;
  } else {
    matched = root.find(cssSelector).first();
    if (matched.length === 0) {
      try {
        if (root.is(cssSelector)) {
          matched = root;
        }
      } catch {
        // Ignore invalid CSS pseudo check
      }
    }
  }
  if (matched.length === 0) return null;

  let raw: string | null;
  if (resolvedAttr) {
    raw = matched.attr(resolvedAttr) ?? null;
  } else if (typeof rule === 'object' && rule.transform === 'url') {
    raw = readFirstUrlAttr(matched) ?? (matched.text() || null);
  } else {
    raw = matched.text();
  }
  return applyRuleTransform(raw, rule, baseUrl);
}

function findFallbackHtmlAudioUrl(
  $: cheerio.CheerioAPI,
  root: cheerio.Cheerio<any>,
  baseUrl: string,
  allowedFormats?: string[]
): { url: string; format: string } | null {
  const candidates = root.find(
    'audio, source, a[download][href], [data-download], [data-download-url], [data-file], [data-track-url], [data-audio], [data-mp3], [data-stream], [data-url], [data-src], a[href]'
  );
  const list = [root, ...candidates.toArray().map((el) => $(el))];
  for (const el of list) {
    for (const attr of URL_ATTR_CANDIDATES) {
      const rawHref = el.attr(attr);
      if (!rawHref) continue;
      const valid = sanitizeResolvedAudioUrl(rawHref, baseUrl, allowedFormats);
      if (valid) return valid;
    }
  }
  return null;
}

function deriveTitleFromAudioUrl(audioUrl: string): string {
  try {
    const pathname = new URL(audioUrl).pathname;
    const filename = pathname.split('/').pop() || '';
    const cleaned = decodeURIComponent(filename)
      .replace(/\.[a-z0-9]{2,5}$/i, '')
      .replace(/[_-]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    return cleaned || 'Audio Track';
  } catch {
    return 'Audio Track';
  }
}

function extractJsonField(
  item: unknown,
  rule: SelectorRule | undefined,
  baseUrl: string
): string | number | null {
  if (!rule) return null;
  const pathExpr = typeof rule === 'string' ? rule : rule.selector;
  const val = getByJsonPath(item, pathExpr);
  if (val === null || val === undefined) return null;

  if (Array.isArray(val)) {
    const joined = val
      .map((v) => (typeof v === 'string' || typeof v === 'number' ? String(v) : ''))
      .filter(Boolean)
      .join(', ');
    return applyRuleTransform(joined || null, rule, baseUrl);
  }

  if (typeof val === 'number') {
    if (typeof rule === 'object' && rule.transform === 'year') {
      return parseReleaseYear(val);
    }
    return String(val);
  }

  if (typeof val === 'string') {
    return applyRuleTransform(val, rule, baseUrl);
  }

  return null;
}

function asNullableString(v: string | number | null): string | null {
  if (v === null || v === undefined) return null;
  const s = String(v).trim();
  return s.length > 0 ? s : null;
}

export interface PageMetadataDefaults {
  album?: string | null;
  movie?: string | null;
  musicDirector?: string | null;
  releaseYear?: number | null;
  artwork?: string | null;
}

export interface DetailPageLinkCandidate {
  url: string;
  label: string;
  contextText: string;
  defaults: PageMetadataDefaults;
}

export function extractDetailPageLinks(
  payload: string,
  config: ScraperConfig,
  currentUrl: string,
  query?: string
): DetailPageLinkCandidate[] {
  const dc = config.extraction.detailCrawl;
  if (config.mode !== 'html' || !dc?.linkSelector) return [];

  const html = typeof payload === 'string' ? payload : String(payload ?? '');
  if (!html.trim()) return [];

  const $ = cheerio.load(html);
  $('script, style, noscript, iframe').remove();

  let baseOrigin: string;
  try {
    baseOrigin = new URL(config.baseUrl).origin;
  } catch {
    return [];
  }

  const seenUrls = new Set<string>();
  const candidates: DetailPageLinkCandidate[] = [];

  $(dc.linkSelector).each((_, elem) => {
    const link = $(elem);
    const rawHref = link.attr('href')?.trim();
    if (!rawHref) return;
    const resolved = sanitizeResolvedUrl(rawHref, currentUrl);
    if (!resolved) return;

    try {
      if (new URL(resolved).origin !== baseOrigin) return;
    } catch {
      return;
    }

    if (seenUrls.has(resolved)) return;
    seenUrls.add(resolved);

    const card = link.closest('li, article, .album-item, .card, .item, tr');
    const scope = card.length > 0 ? card : link.parent();
    const label = sanitizeExtractedText(link.text()) || '';
    const contextText = sanitizeExtractedText(scope.text()) || label;
    const cardMusician = sanitizeExtractedText(
      scope.find('.album-musician, .music-director, .composer').first().text()
    );
    const cardArtworkRaw = scope.find('img').first().attr('src') ?? scope.find('img').first().attr('data-src');
    const cardArtwork = sanitizeResolvedUrl(cardArtworkRaw, currentUrl);
    const cardYear = parseReleaseYear(contextText) ?? parseReleaseYear(resolved);

    candidates.push({
      url: resolved,
      label,
      contextText,
      defaults: {
        album: label || null,
        movie: label || null,
        musicDirector: cardMusician || null,
        releaseYear: cardYear,
        artwork: cardArtwork,
      },
    });
  });

  const cleanQuery = (query ?? '').trim().toLowerCase();
  if (!cleanQuery) return candidates;

  const queryTokens = cleanQuery.split(/\s+/).filter((t) => t.length >= 2);
  if (queryTokens.length === 0) return candidates;

  const scored = candidates.map((cand, index) => {
    const hay = `${cand.label} ${cand.contextText} ${cand.url}`.toLowerCase();
    let score = 0;
    if (hay.includes(cleanQuery)) score += 100;
    for (const token of queryTokens) {
      if (hay.includes(token)) score += 25;
    }
    return { cand, score, index };
  });

  scored.sort((a, b) => b.score - a.score || a.index - b.index);
  return scored.map((entry) => entry.cand);
}

export function extractPageLevelMetadata(
  payload: string,
  config: ScraperConfig
): PageMetadataDefaults {
  const dc = config.extraction.detailCrawl;
  if (config.mode !== 'html' || !dc) return {};

  const html = typeof payload === 'string' ? payload : String(payload ?? '');
  if (!html.trim()) return {};

  const $ = cheerio.load(html);
  $('script, style, noscript, iframe').remove();
  const root = $.root();

  const yearRaw = extractHtmlField($, root, dc.pageReleaseYearSelector, config.baseUrl);
  return {
    album: asNullableString(extractHtmlField($, root, dc.pageAlbumSelector, config.baseUrl)),
    movie: asNullableString(extractHtmlField($, root, dc.pageMovieSelector, config.baseUrl)),
    musicDirector: asNullableString(
      extractHtmlField($, root, dc.pageMusicDirectorSelector, config.baseUrl)
    ),
    releaseYear: typeof yearRaw === 'number' ? yearRaw : parseReleaseYear(yearRaw),
    artwork: asNullableString(extractHtmlField($, root, dc.pageArtworkSelector, config.baseUrl)),
  };
}

export function extractAndNormalizeMetadata(
  payload: string | unknown,
  config: ScraperConfig,
  pageDefaults?: PageMetadataDefaults
): NormalizedMetadata[] {
  const { extraction, baseUrl, mode, name } = config;
  const strictAudioOnly = config.strictAudioOnly !== false;
  const allowedFormats = config.audioFormats;
  const results: NormalizedMetadata[] = [];

  if (mode === 'json') {
    let parsed: unknown = payload;
    if (typeof payload === 'string') {
      const trimmed = payload.trim();
      if (!trimmed) {
        throw new Error('JSON endpoint returned an empty response.');
      }
      if (trimmed.startsWith('<')) {
        throw new Error(
          'Endpoint returned an HTML webpage instead of JSON. Edit this connector and switch Parser Mode to "HTML (Cheerio CSS)" or verify the JSON API URL.'
        );
      }
      try {
        parsed = JSON.parse(trimmed) as unknown;
      } catch {
        throw new Error('Endpoint returned invalid JSON data. Verify the API URL and response format.');
      }
    }
    const rawItems = extraction.itemsPath
      ? getByJsonPath(parsed, extraction.itemsPath)
      : Array.isArray(parsed)
        ? parsed
        : [parsed];

    if (!Array.isArray(rawItems)) return [];

    for (const item of rawItems) {
      const titleVal = asNullableString(extractJsonField(item, extraction.title, baseUrl));
      if (!titleVal) continue;

      const rawAudioVal = asNullableString(extractJsonField(item, extraction.audioUrl, baseUrl));
      const validAudio = sanitizeResolvedAudioUrl(rawAudioVal, baseUrl, allowedFormats);
      if (strictAudioOnly && !validAudio) {
        continue;
      }

      const yearRaw = extractJsonField(item, extraction.releaseYear, baseUrl);
      const releaseYear =
        typeof yearRaw === 'number' ? yearRaw : parseReleaseYear(yearRaw);

      results.push({
        title: titleVal,
        audioUrl: validAudio?.url ?? null,
        audioFormat: validAudio?.format ?? null,
        artist: asNullableString(extractJsonField(item, extraction.artist, baseUrl)),
        album: asNullableString(extractJsonField(item, extraction.album, baseUrl)),
        movie: asNullableString(extractJsonField(item, extraction.movie, baseUrl)),
        musicDirector: asNullableString(extractJsonField(item, extraction.musicDirector, baseUrl)),
        lyricist: asNullableString(extractJsonField(item, extraction.lyricist, baseUrl)),
        releaseYear,
        artwork: asNullableString(extractJsonField(item, extraction.artwork, baseUrl)),
        source: name,
        sourceReference: asNullableString(extractJsonField(item, extraction.sourceReference, baseUrl)),
      });
    }
    return results;
  }

  // HTML extraction mode using Cheerio (safe declarative CSS selectors, no code execution)
  const html = typeof payload === 'string' ? payload : String(payload ?? '');
  const $ = cheerio.load(html);
  $('script, style, noscript, iframe').remove();

  const itemSelector =
    extraction.itemSelector?.trim() ||
    'article, .song-item, .track-item, .track-card, .song-card, .audio-item, .music-item';
  let nodes = $(itemSelector);

  nodes.each((_, elem) => {
    const root = $(elem);
    const titleVal = asNullableString(extractHtmlField($, root, extraction.title, baseUrl));
    if (!titleVal) return;

    const rawAudioVal = asNullableString(extractHtmlField($, root, extraction.audioUrl, baseUrl));
    const validAudio =
      sanitizeResolvedAudioUrl(rawAudioVal, baseUrl, allowedFormats) ??
      findFallbackHtmlAudioUrl($, root, baseUrl, allowedFormats);

    if (strictAudioOnly && !validAudio) {
      return;
    }

    const yearRaw = extractHtmlField($, root, extraction.releaseYear, baseUrl);
    const releaseYear =
      (typeof yearRaw === 'number' ? yearRaw : parseReleaseYear(yearRaw)) ??
      pageDefaults?.releaseYear ??
      null;

    const extractedAlbum =
      asNullableString(extractHtmlField($, root, extraction.album, baseUrl)) ??
      pageDefaults?.album ??
      null;
    const extractedMovie =
      asNullableString(extractHtmlField($, root, extraction.movie, baseUrl)) ??
      pageDefaults?.movie ??
      extractedAlbum;
    const extractedComposer =
      asNullableString(extractHtmlField($, root, extraction.musicDirector, baseUrl)) ??
      pageDefaults?.musicDirector ??
      null;
    const extractedArtwork =
      asNullableString(extractHtmlField($, root, extraction.artwork, baseUrl)) ??
      pageDefaults?.artwork ??
      null;

    results.push({
      title: titleVal,
      audioUrl: validAudio?.url ?? null,
      audioFormat: validAudio?.format ?? null,
      artist: asNullableString(extractHtmlField($, root, extraction.artist, baseUrl)),
      album: extractedAlbum,
      movie: extractedMovie,
      musicDirector: extractedComposer,
      lyricist: asNullableString(extractHtmlField($, root, extraction.lyricist, baseUrl)),
      releaseYear,
      artwork: extractedArtwork,
      source: name,
      sourceReference: asNullableString(extractHtmlField($, root, extraction.sourceReference, baseUrl)),
    });
  });

  // Fallback: if custom/default itemSelector matched 0 containers on the page,
  // scan direct audio elements & .mp3/.m4a/.ogg/.flac links anywhere in the HTML body.
  if (nodes.length === 0 && results.length === 0) {
    const audioSelectors = [
      'audio[src]',
      'audio source[src]',
      'source[src]',
      'a[download][href]',
      '[data-download]',
      '[data-download-url]',
      '[data-file]',
      '[data-track-url]',
      '[data-audio]',
      '[data-mp3]',
      '[data-stream]',
      'a[href*=".mp3"]',
      'a[href*=".m4a"]',
      'a[href*=".ogg"]',
      'a[href*=".flac"]',
      'a[href*=".wav"]',
      'a[href*=".aac"]',
      'a[href*=".opus"]',
    ].join(', ');
    const seenAudioUrls = new Set<string>();
    const directNodes = $(audioSelectors);
    directNodes.each((_, elem) => {
      const el = $(elem);
      const validAudio = findFallbackHtmlAudioUrl($, el, baseUrl, allowedFormats);
      if (!validAudio || seenAudioUrls.has(validAudio.url)) return;
      seenAudioUrls.add(validAudio.url);

      const container = el.closest('li, tr, article, .card, .item, .track, .song, p, div');
      const scope = container.length > 0 ? container : el;
      const explicitTitle = asNullableString(extractHtmlField($, scope, extraction.title, baseUrl));
      const guessedTitle =
        explicitTitle ||
        asNullableString(
          sanitizeExtractedText(
            scope.find('.song-title, .title, h1, h2, h3, h4, strong, b').first().text()
          )
        ) ||
        asNullableString(sanitizeExtractedText(el.text())) ||
        deriveTitleFromAudioUrl(validAudio.url);

      if (!guessedTitle) return;

      const yearRaw = extractHtmlField($, scope, extraction.releaseYear, baseUrl);
      const releaseYear = typeof yearRaw === 'number' ? yearRaw : parseReleaseYear(yearRaw);

      results.push({
        title: guessedTitle,
        audioUrl: validAudio.url,
        audioFormat: validAudio.format,
        artist: asNullableString(extractHtmlField($, scope, extraction.artist, baseUrl)),
        album: asNullableString(extractHtmlField($, scope, extraction.album, baseUrl)),
        movie: asNullableString(extractHtmlField($, scope, extraction.movie, baseUrl)),
        musicDirector: asNullableString(
          extractHtmlField($, scope, extraction.musicDirector, baseUrl)
        ),
        lyricist: asNullableString(extractHtmlField($, scope, extraction.lyricist, baseUrl)),
        releaseYear,
        artwork: asNullableString(extractHtmlField($, scope, extraction.artwork, baseUrl)),
        source: name,
        sourceReference:
          asNullableString(extractHtmlField($, scope, extraction.sourceReference, baseUrl)) ??
          sanitizeResolvedUrl(el.attr('href'), baseUrl),
      });
    });
  }

  return results;
}

const JSON_STYLE_FIELD_NAMES = new Set([
  'trackname',
  'previewurl',
  'artistname',
  'collectionname',
  'releasedate',
  'artworkurl100',
  'trackviewurl',
  'audiourl',
  'results',
]);

export function inspectHtmlExtractionDiagnostics(
  payload: string,
  config: ScraperConfig
): string | null {
  if (config.mode !== 'html') return null;
  const html = typeof payload === 'string' ? payload : String(payload ?? '');
  if (!html.trim()) {
    return 'HTML endpoint returned an empty body.';
  }

  const lower = html.toLowerCase();
  if (
    /cf-browser-verification|just a moment\.\.\.|checking your browser|attention required!\s*\|\s*cloudflare|enable javascript and cookies/i.test(
      lower
    )
  ) {
    return 'Target site returned an anti-bot / JavaScript challenge page instead of song HTML.';
  }

  const $ = cheerio.load(html);
  $('script, style, noscript, iframe').remove();

  const titleRuleStr =
    typeof config.extraction.title === 'string'
      ? config.extraction.title
      : config.extraction.title?.selector ?? '';
  const audioRuleStr =
    typeof config.extraction.audioUrl === 'string'
      ? config.extraction.audioUrl
      : config.extraction.audioUrl?.selector ?? '';

  if (
    JSON_STYLE_FIELD_NAMES.has(titleRuleStr.trim().toLowerCase()) ||
    JSON_STYLE_FIELD_NAMES.has(audioRuleStr.trim().toLowerCase())
  ) {
    return `HTML mode is using JSON field selectors ("${titleRuleStr || audioRuleStr}"). Edit this connector and click "Load HTML CSS Preset" (or update itemSelector, Title, and Audio URL CSS selectors).`;
  }

  const itemSelector =
    config.extraction.itemSelector?.trim() ||
    'article, .song-item, .track-item, .track-card, .song-card, .audio-item, .music-item';
  const nodes = $(itemSelector);
  const directAudioLinks = $(
    'audio[src], audio source[src], source[src], [data-audio], [data-mp3], a[href*=".mp3"], a[href*=".m4a"], a[href*=".ogg"], a[href*=".flac"], a[href*=".wav"]'
  ).length;

  if (nodes.length === 0) {
    if (directAudioLinks === 0) {
      return `0 HTML elements matched container selector "${itemSelector}", and no direct .mp3/audio links were found on this page (the page may only show album/detail page links or require JavaScript rendering).`;
    }
    return `0 HTML elements matched container selector "${itemSelector}". Update itemSelector in the connector editor to match the page's song cards.`;
  }

  let titleCount = 0;
  let audioCount = 0;
  nodes.each((_, elem) => {
    const root = $(elem);
    const titleVal = asNullableString(extractHtmlField($, root, config.extraction.title, config.baseUrl));
    if (titleVal) titleCount += 1;
    const rawAudioVal = asNullableString(
      extractHtmlField($, root, config.extraction.audioUrl, config.baseUrl)
    );
    const validAudio =
      sanitizeResolvedAudioUrl(rawAudioVal, config.baseUrl, config.audioFormats) ??
      findFallbackHtmlAudioUrl($, root, config.baseUrl, config.audioFormats);
    if (validAudio) audioCount += 1;
  });

  if (titleCount === 0) {
    return `Matched ${nodes.length} container(s) for "${itemSelector}", but Title selector "${titleRuleStr}" matched 0 elements. Update the Song Title CSS selector.`;
  }

  if (config.strictAudioOnly !== false && audioCount === 0) {
    return `Matched ${titleCount} song card(s) on the page, but 0 contained a direct .mp3/.m4a/audio file URL — Strict MP3 & Audio Files Only dropped them because this page links to sub-pages instead of direct audio files.`;
  }

  return null;
}

export function extractNextPageUrl(
  payload: string,
  config: ScraperConfig,
  currentUrl: string
): string | null {
  if (config.mode !== 'html') return null;
  const selector =
    config.search.pagination?.nextPageSelector?.trim() ||
    'a[rel="next"], .pagination a.next, a.next-page';

  try {
    const $ = cheerio.load(payload);
    const link = $(selector).first();
    if (link.length === 0) return null;
    const rawHref = link.attr('href')?.trim();
    if (!rawHref) return null;
    const resolved = sanitizeResolvedUrl(rawHref, currentUrl);
    if (!resolved) return null;
    // Enforce same-origin when following pagination links automatically
    const baseOrigin = new URL(config.baseUrl).origin;
    if (new URL(resolved).origin !== baseOrigin) return null;
    return resolved;
  } catch {
    return null;
  }
}

