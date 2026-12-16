import {
  AlertCircle,
  Check,
  Code2,
  Plus,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import type {
  ScraperConfig,
  ScraperExtractionConfig,
  SelectorRule,
  SelectorRuleObject,
  SelectorTransform,
} from '../types/scraper';

interface ScraperConfigEditorProps {
  mode: 'create' | 'edit';
  initialConfig: ScraperConfig;
  jsonText: string;
  onJsonTextChange: (nextJson: string) => void;
  validationErrors: string[];
  validationPassed: boolean;
  saving: boolean;
  onValidate: (jsonOverride?: string) => Promise<boolean>;
  onSave: (jsonOverride?: string) => Promise<void>;
  onCancel: () => void;
}

type EditorTab = 'form' | 'json';

const ALL_AUDIO_FORMATS = ['mp3', 'm4a', 'aac', 'ogg', 'wav', 'flac', 'opus'] as const;

const EXTRACTION_FIELDS: Array<{
  key: Exclude<keyof ScraperExtractionConfig, 'itemSelector' | 'itemsPath' | 'detailCrawl'>;
  label: string;
  required?: boolean;
  placeholder: string;
}> = [
  { key: 'title', label: 'Song Title', required: true, placeholder: 'trackName or .song-title' },
  {
    key: 'audioUrl',
    label: 'MP3 / Audio File URL',
    required: true,
    placeholder: 'previewUrl or a[href$=".mp3"]',
  },
  { key: 'artist', label: 'Artist / Singer', placeholder: 'artistName or .singers' },
  { key: 'album', label: 'Album', placeholder: 'collectionName or .album-name' },
  { key: 'movie', label: 'Movie', placeholder: 'movieName or .movie-name' },
  { key: 'musicDirector', label: 'Music Director', placeholder: 'composer or .music-director' },
  { key: 'lyricist', label: 'Lyricist', placeholder: 'lyricist or .lyricist' },
  { key: 'releaseYear', label: 'Release Year', placeholder: 'releaseDate or .year' },
  { key: 'artwork', label: 'Artwork URL', placeholder: 'artworkUrl100 or img.cover' },
  { key: 'sourceReference', label: 'Source Link', placeholder: 'trackViewUrl or a.track-link' },
];

const HTML_EXTRACTION_PRESET: ScraperExtractionConfig = {
  itemSelector: '.track-card, .song-item, article.music-item, li.song, tr.track',
  title: '.song-title, h2, h3, .title, a',
  audioUrl: {
    selector: 'audio, source, a[href*=".mp3"], a[href*=".m4a"], [data-audio], [data-src]',
    transform: 'url',
  },
  artist: '.singers, .artist',
  album: '.album-name, .album',
  movie: '.movie-name, .film',
  musicDirector: '.music-director, .composer',
  lyricist: '.lyricist, .lyrics-by',
  releaseYear: {
    selector: '.release-year, .year',
    transform: 'year',
  },
  artwork: {
    selector: 'img.cover, img.artwork, img',
    attr: 'src',
    transform: 'url',
  },
  sourceReference: {
    selector: 'a.track-link, a',
    attr: 'href',
    transform: 'url',
  },
};

const JSON_DEFAULT_SELECTOR_KEYS = new Set([
  '',
  'title',
  'audiourl',
  'artist',
  'album',
  'movie',
  'musicdirector',
  'lyricist',
  'year',
  'artwork',
  'url',
  'trackname',
  'previewurl',
  'artistname',
  'collectionname',
  'releasedate',
  'artworkurl100',
  'trackviewurl',
]);

function ruleSelectorLower(rule: SelectorRule | undefined): string {
  if (!rule) return '';
  return (typeof rule === 'string' ? rule : rule.selector ?? '').trim().toLowerCase();
}

function buildHtmlExtractionFromDraft(prev: ScraperConfig): ScraperExtractionConfig {
  const ext = prev.extraction ?? ({} as ScraperExtractionConfig);
  const usePresetTitle = JSON_DEFAULT_SELECTOR_KEYS.has(ruleSelectorLower(ext.title));
  const usePresetAudio = JSON_DEFAULT_SELECTOR_KEYS.has(ruleSelectorLower(ext.audioUrl));
  const usePresetArtist = JSON_DEFAULT_SELECTOR_KEYS.has(ruleSelectorLower(ext.artist));
  const usePresetAlbum = JSON_DEFAULT_SELECTOR_KEYS.has(ruleSelectorLower(ext.album));
  const usePresetYear = JSON_DEFAULT_SELECTOR_KEYS.has(ruleSelectorLower(ext.releaseYear));
  const usePresetArtwork = JSON_DEFAULT_SELECTOR_KEYS.has(ruleSelectorLower(ext.artwork));
  const usePresetSource = JSON_DEFAULT_SELECTOR_KEYS.has(ruleSelectorLower(ext.sourceReference));

  return {
    ...ext,
    itemsPath: undefined,
    itemSelector: ext.itemSelector?.trim() || HTML_EXTRACTION_PRESET.itemSelector,
    title: usePresetTitle ? HTML_EXTRACTION_PRESET.title : ext.title,
    audioUrl: usePresetAudio ? HTML_EXTRACTION_PRESET.audioUrl : ext.audioUrl,
    artist: usePresetArtist ? HTML_EXTRACTION_PRESET.artist : ext.artist,
    album: usePresetAlbum ? HTML_EXTRACTION_PRESET.album : ext.album,
    movie: JSON_DEFAULT_SELECTOR_KEYS.has(ruleSelectorLower(ext.movie))
      ? HTML_EXTRACTION_PRESET.movie
      : ext.movie,
    musicDirector: JSON_DEFAULT_SELECTOR_KEYS.has(ruleSelectorLower(ext.musicDirector))
      ? HTML_EXTRACTION_PRESET.musicDirector
      : ext.musicDirector,
    lyricist: JSON_DEFAULT_SELECTOR_KEYS.has(ruleSelectorLower(ext.lyricist))
      ? HTML_EXTRACTION_PRESET.lyricist
      : ext.lyricist,
    releaseYear: usePresetYear ? HTML_EXTRACTION_PRESET.releaseYear : ext.releaseYear,
    artwork: usePresetArtwork ? HTML_EXTRACTION_PRESET.artwork : ext.artwork,
    sourceReference: usePresetSource ? HTML_EXTRACTION_PRESET.sourceReference : ext.sourceReference,
  };
}

function getRuleParts(rule: SelectorRule | undefined): {
  selector: string;
  attr: string;
  transform: '' | SelectorTransform;
  regex?: string;
  joinWith?: string;
} {
  if (!rule) {
    return { selector: '', attr: '', transform: '' };
  }
  if (typeof rule === 'string') {
    return { selector: rule, attr: '', transform: '' };
  }
  return {
    selector: rule.selector ?? '',
    attr: rule.attr ?? '',
    transform: rule.transform ?? '',
    regex: rule.regex,
    joinWith: rule.joinWith,
  };
}

function buildRule(parts: {
  selector: string;
  attr: string;
  transform: '' | SelectorTransform;
  regex?: string;
  joinWith?: string;
}): SelectorRule | undefined {
  const selector = parts.selector;
  const attr = parts.attr.trim();
  const transform = parts.transform;
  const regex = parts.regex?.trim();
  const joinWith = parts.joinWith;

  if (!selector.trim() && !attr && !transform && !regex && !joinWith) {
    return undefined;
  }

  if (!attr && !transform && !regex && joinWith === undefined) {
    return selector;
  }

  const obj: SelectorRuleObject = { selector };
  if (attr) obj.attr = attr;
  if (transform) obj.transform = transform;
  if (regex) obj.regex = regex;
  if (joinWith !== undefined) obj.joinWith = joinWith;
  return obj;
}

export function ScraperConfigEditor({
  mode,
  initialConfig,
  jsonText,
  onJsonTextChange,
  validationErrors,
  validationPassed,
  saving,
  onValidate,
  onSave,
  onCancel,
}: ScraperConfigEditorProps) {
  const [editorTab, setEditorTab] = useState<EditorTab>('form');
  const [draft, setDraft] = useState<ScraperConfig>(() => structuredClone(initialConfig));
  const [jsonParseError, setJsonParseError] = useState<string | null>(null);

  useEffect(() => {
    setDraft(structuredClone(initialConfig));
    setJsonParseError(null);
  }, [initialConfig]);

  const applyDraft = (updater: (prev: ScraperConfig) => ScraperConfig) => {
    const next = updater(draft);
    setDraft(next);
    setJsonParseError(null);
    onJsonTextChange(JSON.stringify(next, null, 2));
  };

  const handleSwitchTab = (nextTab: EditorTab) => {
    if (nextTab === editorTab) return;
    if (nextTab === 'form') {
      try {
        const parsed = JSON.parse(jsonText) as ScraperConfig;
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          setJsonParseError('JSON must be a configuration object before switching to Visual Form.');
          return;
        }
        setDraft(parsed);
        setJsonParseError(null);
        setEditorTab('form');
      } catch {
        setJsonParseError('Fix invalid JSON syntax before switching back to Visual Form.');
      }
      return;
    }

    onJsonTextChange(JSON.stringify(draft, null, 2));
    setJsonParseError(null);
    setEditorTab('json');
  };

  const headerEntries = Object.entries(draft.headers ?? {});
  const extraParamEntries = Object.entries(draft.search?.extraParams ?? {});
  const paginationType = draft.search?.pagination?.type ?? 'none';

  return (
    <div className="rounded-2xl bg-[#141416] border border-[#1DB954]/35 p-4 sm:p-5 space-y-4 shadow-xl">
      {/* Editor Top Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-white/10 pb-3">
        <div>
          <h3 className="font-display text-base sm:text-lg font-bold text-white">
            {mode === 'edit' ? `Edit Connector: ${draft.name || draft.id}` : 'New Scraper Connector'}
          </h3>
          <p className="text-xs text-zinc-400">
            Update endpoint settings, search parameters, CSS/JSON selectors, headers, and rate limits.
          </p>
        </div>

        <div className="flex items-center gap-2 self-start sm:self-auto">
          <div className="inline-flex rounded-lg bg-[#242424] p-0.5 border border-white/10">
            <button
              type="button"
              onClick={() => handleSwitchTab('form')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition-colors ${
                editorTab === 'form' ? 'bg-[#1DB954] text-black' : 'text-zinc-300 hover:text-white'
              }`}
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              <span>Visual Form</span>
            </button>
            <button
              type="button"
              onClick={() => handleSwitchTab('json')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition-colors ${
                editorTab === 'json' ? 'bg-[#1DB954] text-black' : 'text-zinc-300 hover:text-white'
              }`}
            >
              <Code2 className="w-3.5 h-3.5" />
              <span>Raw JSON</span>
            </button>
          </div>

          <button
            type="button"
            onClick={onCancel}
            aria-label="Close editor"
            className="p-2 rounded-lg bg-[#242424] hover:bg-[#2f2f2f] text-zinc-400 hover:text-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {jsonParseError ? (
        <div className="rounded-lg bg-amber-950/40 border border-amber-500/30 px-3 py-2 text-xs text-amber-200 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{jsonParseError}</span>
        </div>
      ) : null}

      {editorTab === 'json' ? (
        <div className="space-y-2">
          <textarea
            aria-label="Scraper JSON configuration"
            value={jsonText}
            onChange={(e) => {
              onJsonTextChange(e.target.value);
              setJsonParseError(null);
            }}
            rows={18}
            className="w-full font-mono-tabular text-xs rounded-xl bg-zinc-950 border border-white/10 p-3.5 text-emerald-200 focus:outline-none focus:border-[#1DB954]"
          />
        </div>
      ) : (
        <div className="space-y-5">
          {/* 1. General & Endpoint Settings */}
          <div className="rounded-xl bg-[#181818] border border-white/10 p-4 space-y-3">
            <h4 className="text-xs font-bold uppercase tracking-wider text-[#1DB954]">
              1. General &amp; Endpoint Settings
            </h4>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div>
                <label className="block text-[11px] text-zinc-400 mb-1">Connector Name *</label>
                <input
                  type="text"
                  value={draft.name}
                  onChange={(e) => applyDraft((prev) => ({ ...prev, name: e.target.value }))}
                  placeholder="Tamil Music Source"
                  className="w-full px-3 py-2 rounded-lg bg-[#242424] border border-white/10 text-xs text-white focus:outline-none focus:border-[#1DB954]"
                />
              </div>

              <div>
                <label className="block text-[11px] text-zinc-400 mb-1">
                  Connector ID {mode === 'edit' ? '(Locked)' : '*'}
                </label>
                <input
                  type="text"
                  value={draft.id}
                  disabled={mode === 'edit'}
                  onChange={(e) => applyDraft((prev) => ({ ...prev, id: e.target.value }))}
                  placeholder="custom_tamil_source"
                  className="w-full px-3 py-2 rounded-lg bg-[#242424] border border-white/10 text-xs font-mono-tabular text-white disabled:opacity-55 focus:outline-none focus:border-[#1DB954]"
                />
              </div>

              <div>
                <label className="block text-[11px] text-zinc-400 mb-1">Parser Mode *</label>
                <select
                  value={draft.mode}
                  onChange={(e) => {
                    const nextMode = e.target.value === 'html' ? 'html' : 'json';
                    applyDraft((prev) => {
                      if (nextMode === 'html') {
                        const nextHeaders = { ...(prev.headers ?? {}) };
                        if (!nextHeaders.Accept || nextHeaders.Accept === 'application/json') {
                          nextHeaders.Accept = 'text/html,application/xhtml+xml';
                        }
                        return {
                          ...prev,
                          mode: 'html',
                          headers: nextHeaders,
                          extraction: buildHtmlExtractionFromDraft(prev),
                        };
                      }
                      const nextHeaders = { ...(prev.headers ?? {}) };
                      if (nextHeaders.Accept === 'text/html,application/xhtml+xml') {
                        nextHeaders.Accept = 'application/json';
                      }
                      return {
                        ...prev,
                        mode: 'json',
                        headers: nextHeaders,
                      };
                    });
                  }}
                  className="w-full px-3 py-2 rounded-lg bg-[#242424] border border-white/10 text-xs text-white focus:outline-none focus:border-[#1DB954]"
                >
                  <option value="json">JSON API</option>
                  <option value="html">HTML (Cheerio CSS)</option>
                </select>
              </div>

              <div>
                <label className="block text-[11px] text-zinc-400 mb-1">Version</label>
                <input
                  type="text"
                  value={draft.version}
                  onChange={(e) => applyDraft((prev) => ({ ...prev, version: e.target.value }))}
                  placeholder="1.0.0"
                  className="w-full px-3 py-2 rounded-lg bg-[#242424] border border-white/10 text-xs font-mono-tabular text-white focus:outline-none focus:border-[#1DB954]"
                />
              </div>
            </div>

            <div>
              <label className="block text-[11px] text-zinc-400 mb-1">Base URL *</label>
              <input
                type="url"
                value={draft.baseUrl}
                onChange={(e) => applyDraft((prev) => ({ ...prev, baseUrl: e.target.value }))}
                placeholder="https://api.example.org"
                className="w-full px-3 py-2 rounded-lg bg-[#242424] border border-white/10 text-xs font-mono-tabular text-white focus:outline-none focus:border-[#1DB954]"
              />
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-3 items-center">
              <div className="lg:col-span-2">
                <label className="block text-[11px] text-zinc-400 mb-1">Notes</label>
                <input
                  type="text"
                  value={draft.notes ?? ''}
                  onChange={(e) =>
                    applyDraft((prev) => ({
                      ...prev,
                      notes: e.target.value || undefined,
                    }))
                  }
                  placeholder="Optional description or authorization notes"
                  className="w-full px-3 py-2 rounded-lg bg-[#242424] border border-white/10 text-xs text-white focus:outline-none focus:border-[#1DB954]"
                />
              </div>

              <div className="flex flex-wrap items-center gap-4 pt-3 lg:pt-4">
                <label className="inline-flex items-center gap-2 text-xs text-zinc-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(draft.enabled)}
                    onChange={(e) =>
                      applyDraft((prev) => ({ ...prev, enabled: e.target.checked }))
                    }
                    className="accent-[#1DB954] w-4 h-4 rounded"
                  />
                  <span>Enabled</span>
                </label>

                <label className="inline-flex items-center gap-2 text-xs text-zinc-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={draft.respectRobotsTxt !== false}
                    onChange={(e) =>
                      applyDraft((prev) => ({ ...prev, respectRobotsTxt: e.target.checked }))
                    }
                    className="accent-[#1DB954] w-4 h-4 rounded"
                  />
                  <span>Respect robots.txt</span>
                </label>
              </div>
            </div>

            {/* Strict MP3 & Audio Filter */}
            <div className="pt-3 border-t border-white/10 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="inline-flex items-center gap-2 text-xs font-semibold text-white cursor-pointer">
                  <input
                    type="checkbox"
                    checked={draft.strictAudioOnly !== false}
                    onChange={(e) =>
                      applyDraft((prev) => ({
                        ...prev,
                        strictAudioOnly: e.target.checked,
                        audioFormats:
                          prev.audioFormats && prev.audioFormats.length > 0
                            ? prev.audioFormats
                            : [...ALL_AUDIO_FORMATS],
                      }))
                    }
                    className="accent-[#1DB954] w-4 h-4 rounded"
                  />
                  <span>Strict MP3 &amp; Audio Files Only (Drop non-audio results)</span>
                </label>

                {draft.strictAudioOnly !== false ? (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        applyDraft((prev) => ({
                          ...prev,
                          strictAudioOnly: true,
                          audioFormats: ['mp3'],
                        }))
                      }
                      className="px-2.5 py-1 rounded-md bg-[#242424] hover:bg-[#2f2f2f] text-[11px] font-semibold text-[#1DB954] border border-white/10"
                    >
                      MP3 Only (.mp3)
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        applyDraft((prev) => ({
                          ...prev,
                          strictAudioOnly: true,
                          audioFormats: [...ALL_AUDIO_FORMATS],
                        }))
                      }
                      className="px-2.5 py-1 rounded-md bg-[#242424] hover:bg-[#2f2f2f] text-[11px] font-semibold text-zinc-200 border border-white/10"
                    >
                      All Audio Formats
                    </button>
                  </div>
                ) : null}
              </div>

              {draft.strictAudioOnly !== false ? (
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] text-zinc-400 mr-1">Allowed Extensions:</span>
                  {ALL_AUDIO_FORMATS.map((ext) => {
                    const activeFormats = draft.audioFormats ?? [...ALL_AUDIO_FORMATS];
                    const selected = activeFormats.includes(ext);
                    return (
                      <button
                        key={ext}
                        type="button"
                        onClick={() => {
                          const next = selected
                            ? activeFormats.filter((f) => f !== ext)
                            : [...activeFormats, ext];
                          if (next.length === 0) return;
                          applyDraft((prev) => ({
                            ...prev,
                            audioFormats: next,
                          }));
                        }}
                        className={`px-2 py-1 rounded-md text-[11px] font-mono-tabular uppercase border transition-colors ${
                          selected
                            ? 'bg-[#1DB954]/20 border-[#1DB954]/50 text-[#1DB954] font-semibold'
                            : 'bg-[#242424] border-white/10 text-zinc-400 hover:text-white'
                        }`}
                      >
                        .{ext}
                      </button>
                    );
                  })}
                </div>
              ) : null}
            </div>
          </div>

          {/* 2. Search & Pagination */}
          <div className="rounded-xl bg-[#181818] border border-white/10 p-4 space-y-3">
            <h4 className="text-xs font-bold uppercase tracking-wider text-[#1DB954]">
              2. Search Endpoint &amp; Pagination
            </h4>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div>
                <label className="block text-[11px] text-zinc-400 mb-1">HTTP Method</label>
                <select
                  value={draft.search?.method ?? 'GET'}
                  onChange={(e) =>
                    applyDraft((prev) => ({
                      ...prev,
                      search: {
                        ...prev.search,
                        method: e.target.value === 'POST' ? 'POST' : 'GET',
                      },
                    }))
                  }
                  className="w-full px-3 py-2 rounded-lg bg-[#242424] border border-white/10 text-xs text-white focus:outline-none focus:border-[#1DB954]"
                >
                  <option value="GET">GET</option>
                  <option value="POST">POST</option>
                </select>
              </div>

              <div>
                <label className="block text-[11px] text-zinc-400 mb-1">Search Path *</label>
                <input
                  type="text"
                  value={draft.search?.path ?? ''}
                  onChange={(e) =>
                    applyDraft((prev) => ({
                      ...prev,
                      search: { ...prev.search, path: e.target.value },
                    }))
                  }
                  placeholder="/search"
                  className="w-full px-3 py-2 rounded-lg bg-[#242424] border border-white/10 text-xs font-mono-tabular text-white focus:outline-none focus:border-[#1DB954]"
                />
              </div>

              <div>
                <label className="block text-[11px] text-zinc-400 mb-1">Query Parameter</label>
                <input
                  type="text"
                  value={draft.search?.queryParameter ?? 'q'}
                  onChange={(e) =>
                    applyDraft((prev) => ({
                      ...prev,
                      search: { ...prev.search, queryParameter: e.target.value },
                    }))
                  }
                  placeholder="q or term"
                  className="w-full px-3 py-2 rounded-lg bg-[#242424] border border-white/10 text-xs font-mono-tabular text-white focus:outline-none focus:border-[#1DB954]"
                />
              </div>

              <div>
                <label className="block text-[11px] text-zinc-400 mb-1">Pagination Type</label>
                <select
                  value={paginationType}
                  onChange={(e) => {
                    const nextType = e.target.value as 'none' | 'page' | 'offset' | 'next-link';
                    applyDraft((prev) => ({
                      ...prev,
                      search: {
                        ...prev.search,
                        pagination:
                          nextType === 'none'
                            ? { type: 'none' }
                            : {
                                param:
                                  prev.search?.pagination?.param ||
                                  (nextType === 'offset' ? 'offset' : 'page'),
                                startPage:
                                  prev.search?.pagination?.startPage ??
                                  (nextType === 'offset' ? 0 : 1),
                                maxPages: prev.search?.pagination?.maxPages ?? 3,
                                pageSize: prev.search?.pagination?.pageSize ?? 20,
                                pageSizeParam: prev.search?.pagination?.pageSizeParam,
                                nextPageSelector:
                                  prev.search?.pagination?.nextPageSelector ||
                                  (nextType === 'next-link'
                                    ? 'a[rel="next"], .pagination a.next'
                                    : undefined),
                                type: nextType,
                              },
                      },
                    }));
                  }}
                  className="w-full px-3 py-2 rounded-lg bg-[#242424] border border-white/10 text-xs text-white focus:outline-none focus:border-[#1DB954]"
                >
                  <option value="none">None</option>
                  <option value="page">Page Number</option>
                  <option value="offset">Offset / Limit</option>
                  <option value="next-link">HTML Next Link</option>
                </select>
              </div>
            </div>

            {paginationType !== 'none' ? (
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3 pt-1">
                {paginationType === 'next-link' ? (
                  <div className="col-span-2 sm:col-span-2 lg:col-span-4">
                    <label className="block text-[11px] text-zinc-400 mb-1">Next Page CSS Selector</label>
                    <input
                      type="text"
                      value={draft.search?.pagination?.nextPageSelector ?? ''}
                      onChange={(e) =>
                        applyDraft((prev) => ({
                          ...prev,
                          search: {
                            ...prev.search,
                            pagination: {
                              ...prev.search?.pagination,
                              type: 'next-link',
                              nextPageSelector: e.target.value,
                            },
                          },
                        }))
                      }
                      placeholder='a[rel="next"], .pagination a.next'
                      className="w-full px-3 py-1.5 rounded-lg bg-[#242424] border border-white/10 text-xs font-mono-tabular text-white"
                    />
                  </div>
                ) : (
                  <>
                    <div>
                      <label className="block text-[11px] text-zinc-400 mb-1">Page / Offset Param</label>
                      <input
                        type="text"
                        value={draft.search?.pagination?.param ?? ''}
                        onChange={(e) =>
                          applyDraft((prev) => ({
                            ...prev,
                            search: {
                              ...prev.search,
                              pagination: {
                                ...prev.search?.pagination,
                                type: paginationType,
                                param: e.target.value,
                              },
                            },
                          }))
                        }
                        placeholder="page or offset"
                        className="w-full px-3 py-1.5 rounded-lg bg-[#242424] border border-white/10 text-xs font-mono-tabular text-white"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-zinc-400 mb-1">Start Page / Offset</label>
                      <input
                        type="number"
                        min={0}
                        value={draft.search?.pagination?.startPage ?? 1}
                        onChange={(e) =>
                          applyDraft((prev) => ({
                            ...prev,
                            search: {
                              ...prev.search,
                              pagination: {
                                ...prev.search?.pagination,
                                type: paginationType,
                                startPage: Number(e.target.value) || 0,
                              },
                            },
                          }))
                        }
                        className="w-full px-3 py-1.5 rounded-lg bg-[#242424] border border-white/10 text-xs font-mono-tabular text-white"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-zinc-400 mb-1">Page Size Param</label>
                      <input
                        type="text"
                        value={draft.search?.pagination?.pageSizeParam ?? ''}
                        onChange={(e) =>
                          applyDraft((prev) => ({
                            ...prev,
                            search: {
                              ...prev.search,
                              pagination: {
                                ...prev.search?.pagination,
                                type: paginationType,
                                pageSizeParam: e.target.value || undefined,
                              },
                            },
                          }))
                        }
                        placeholder="limit (optional)"
                        className="w-full px-3 py-1.5 rounded-lg bg-[#242424] border border-white/10 text-xs font-mono-tabular text-white"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-zinc-400 mb-1">Page Size</label>
                      <input
                        type="number"
                        min={1}
                        max={100}
                        value={draft.search?.pagination?.pageSize ?? 20}
                        onChange={(e) =>
                          applyDraft((prev) => ({
                            ...prev,
                            search: {
                              ...prev.search,
                              pagination: {
                                ...prev.search?.pagination,
                                type: paginationType,
                                pageSize: Math.max(1, Math.min(100, Number(e.target.value) || 20)),
                              },
                            },
                          }))
                        }
                        className="w-full px-3 py-1.5 rounded-lg bg-[#242424] border border-white/10 text-xs font-mono-tabular text-white"
                      />
                    </div>
                  </>
                )}
                <div>
                  <label className="block text-[11px] text-zinc-400 mb-1">Max Pages (1–500)</label>
                  <input
                    type="number"
                    min={1}
                    max={500}
                    value={draft.search?.pagination?.maxPages ?? 1}
                    onChange={(e) =>
                      applyDraft((prev) => ({
                        ...prev,
                        search: {
                          ...prev.search,
                          pagination: {
                            ...prev.search?.pagination,
                            type: paginationType,
                            maxPages: Math.max(1, Math.min(500, Number(e.target.value) || 1)),
                          },
                        },
                      }))
                    }
                    className="w-full px-3 py-1.5 rounded-lg bg-[#242424] border border-white/10 text-xs font-mono-tabular text-white"
                  />
                </div>
              </div>
            ) : null}

            {/* Extra Query Parameters */}
            <div className="pt-2 border-t border-white/10 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-medium text-zinc-300">Extra Query Params</span>
                <button
                  type="button"
                  onClick={() =>
                    applyDraft((prev) => ({
                      ...prev,
                      search: {
                        ...prev.search,
                        extraParams: {
                          ...(prev.search?.extraParams ?? {}),
                          [`param${extraParamEntries.length + 1}`]: '',
                        },
                      },
                    }))
                  }
                  className="inline-flex items-center gap-1 text-[11px] text-[#1DB954] hover:underline"
                >
                  <Plus className="w-3 h-3" />
                  <span>Add Param</span>
                </button>
              </div>
              {extraParamEntries.map(([k, v], idx) => (
                <div key={idx} className="grid grid-cols-[1fr_1fr_auto] gap-2">
                  <input
                    type="text"
                    value={k}
                    onChange={(e) => {
                      const nextKey = e.target.value;
                      applyDraft((prev) => {
                        const entries = Object.entries(prev.search?.extraParams ?? {});
                        entries[idx] = [nextKey, v];
                        return {
                          ...prev,
                          search: {
                            ...prev.search,
                            extraParams: Object.fromEntries(entries),
                          },
                        };
                      });
                    }}
                    placeholder="Key (e.g. media)"
                    className="px-2.5 py-1.5 rounded-lg bg-[#242424] border border-white/10 text-xs font-mono-tabular text-white"
                  />
                  <input
                    type="text"
                    value={v}
                    onChange={(e) => {
                      const nextVal = e.target.value;
                      applyDraft((prev) => {
                        const entries = Object.entries(prev.search?.extraParams ?? {});
                        entries[idx] = [k, nextVal];
                        return {
                          ...prev,
                          search: {
                            ...prev.search,
                            extraParams: Object.fromEntries(entries),
                          },
                        };
                      });
                    }}
                    placeholder="Value (e.g. music)"
                    className="px-2.5 py-1.5 rounded-lg bg-[#242424] border border-white/10 text-xs font-mono-tabular text-white"
                  />
                  <button
                    type="button"
                    aria-label="Remove param"
                    onClick={() =>
                      applyDraft((prev) => {
                        const entries = Object.entries(prev.search?.extraParams ?? {}).filter(
                          (_, i) => i !== idx
                        );
                        return {
                          ...prev,
                          search: {
                            ...prev.search,
                            extraParams: entries.length > 0 ? Object.fromEntries(entries) : undefined,
                          },
                        };
                      })
                    }
                    className="p-1.5 rounded-lg bg-[#242424] hover:bg-red-950/60 text-zinc-400 hover:text-red-400"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </div>

          {/* 3. Extraction Rules */}
          <div className="rounded-xl bg-[#181818] border border-white/10 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="text-xs font-bold uppercase tracking-wider text-[#1DB954]">
                3. Metadata Extraction Selectors ({draft.mode === 'html' ? 'CSS' : 'JSON Path'})
              </h4>
              {draft.mode === 'html' ? (
                <button
                  type="button"
                  onClick={() =>
                    applyDraft((prev) => ({
                      ...prev,
                      extraction: structuredClone(HTML_EXTRACTION_PRESET),
                    }))
                  }
                  className="px-2.5 py-1 rounded-md bg-[#242424] hover:bg-[#2f2f2f] border border-[#1DB954]/30 text-[11px] font-semibold text-[#1DB954]"
                >
                  Load HTML CSS Preset
                </button>
              ) : null}
            </div>

            <div>
              <label className="block text-[11px] text-zinc-400 mb-1">
                {draft.mode === 'html'
                  ? 'Track Card Container Selector (itemSelector)'
                  : 'Results Array Path (itemsPath)'}
              </label>
              <input
                type="text"
                value={
                  draft.mode === 'html'
                    ? draft.extraction?.itemSelector ?? ''
                    : draft.extraction?.itemsPath ?? ''
                }
                onChange={(e) => {
                  const val = e.target.value;
                  applyDraft((prev) => ({
                    ...prev,
                    extraction: {
                      ...prev.extraction,
                      ...(prev.mode === 'html'
                        ? { itemSelector: val || undefined }
                        : { itemsPath: val || undefined }),
                    },
                  }));
                }}
                placeholder={draft.mode === 'html' ? '.track-card' : 'results or recordings'}
                className="w-full px-3 py-2 rounded-lg bg-[#242424] border border-white/10 text-xs font-mono-tabular text-white focus:outline-none focus:border-[#1DB954]"
              />
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
              {EXTRACTION_FIELDS.map((field) => {
                const parts = getRuleParts(draft.extraction?.[field.key]);
                return (
                  <div
                    key={field.key}
                    className="rounded-lg bg-[#202024] border border-white/5 p-2.5 space-y-1.5"
                  >
                    <div className="flex items-center justify-between">
                      <label className="text-[11px] font-semibold text-zinc-200">
                        {field.label} {field.required ? <span className="text-[#1DB954]">*</span> : null}
                      </label>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-[1fr_92px_92px] gap-1.5">
                      <input
                        type="text"
                        value={parts.selector}
                        onChange={(e) => {
                          const nextRule = buildRule({
                            ...parts,
                            selector: e.target.value,
                          });
                          applyDraft((prev) => {
                            const nextExt = { ...prev.extraction };
                            if (nextRule === undefined) {
                              if (field.key === 'title') {
                                nextExt.title = '';
                              } else {
                                delete nextExt[field.key];
                              }
                            } else {
                              nextExt[field.key] = nextRule;
                            }
                            return { ...prev, extraction: nextExt };
                          });
                        }}
                        placeholder={field.placeholder}
                        className="px-2.5 py-1.5 rounded-md bg-[#141416] border border-white/10 text-xs font-mono-tabular text-white focus:outline-none focus:border-[#1DB954]"
                      />
                      <input
                        type="text"
                        value={parts.attr}
                        onChange={(e) => {
                          const nextRule = buildRule({
                            ...parts,
                            attr: e.target.value,
                          });
                          applyDraft((prev) => {
                            const nextExt = { ...prev.extraction };
                            if (nextRule !== undefined) {
                              nextExt[field.key] = nextRule;
                            }
                            return { ...prev, extraction: nextExt };
                          });
                        }}
                        placeholder="attr (src)"
                        aria-label={`${field.label} HTML attribute`}
                        className="px-2 py-1.5 rounded-md bg-[#141416] border border-white/10 text-[11px] font-mono-tabular text-zinc-200 focus:outline-none focus:border-[#1DB954]"
                      />
                      <select
                        value={parts.transform}
                        aria-label={`${field.label} transform`}
                        onChange={(e) => {
                          const nextTransform = e.target.value as '' | SelectorTransform;
                          const nextRule = buildRule({
                            ...parts,
                            transform: nextTransform,
                          });
                          applyDraft((prev) => {
                            const nextExt = { ...prev.extraction };
                            if (nextRule !== undefined) {
                              nextExt[field.key] = nextRule;
                            }
                            return { ...prev, extraction: nextExt };
                          });
                        }}
                        className="px-2 py-1.5 rounded-md bg-[#141416] border border-white/10 text-[11px] text-zinc-200 focus:outline-none focus:border-[#1DB954]"
                      >
                        <option value="">No transform</option>
                        <option value="trim">trim</option>
                        <option value="year">year</option>
                        <option value="url">url</option>
                        <option value="number">number</option>
                      </select>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* 4. Request Headers & Reliability */}
          <div className="rounded-xl bg-[#181818] border border-white/10 p-4 space-y-3">
            <h4 className="text-xs font-bold uppercase tracking-wider text-[#1DB954]">
              4. Request Headers, Timeout, Retries &amp; Rate Limits
            </h4>

            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
              <div>
                <label className="block text-[11px] text-zinc-400 mb-1">Timeout (ms)</label>
                <input
                  type="number"
                  min={1000}
                  max={30000}
                  step={500}
                  value={draft.timeoutMs}
                  onChange={(e) =>
                    applyDraft((prev) => ({
                      ...prev,
                      timeoutMs: Number(e.target.value) || 8000,
                    }))
                  }
                  className="w-full px-3 py-1.5 rounded-lg bg-[#242424] border border-white/10 text-xs font-mono-tabular text-white"
                />
              </div>
              <div>
                <label className="block text-[11px] text-zinc-400 mb-1">Max Retries</label>
                <input
                  type="number"
                  min={0}
                  max={5}
                  value={draft.retry?.maxRetries ?? 2}
                  onChange={(e) =>
                    applyDraft((prev) => ({
                      ...prev,
                      retry: {
                        ...prev.retry,
                        maxRetries: Math.max(0, Math.min(5, Number(e.target.value) || 0)),
                      },
                    }))
                  }
                  className="w-full px-3 py-1.5 rounded-lg bg-[#242424] border border-white/10 text-xs font-mono-tabular text-white"
                />
              </div>
              <div>
                <label className="block text-[11px] text-zinc-400 mb-1">Retry Delay (ms)</label>
                <input
                  type="number"
                  min={100}
                  max={10000}
                  step={100}
                  value={draft.retry?.baseDelayMs ?? 400}
                  onChange={(e) =>
                    applyDraft((prev) => ({
                      ...prev,
                      retry: {
                        ...prev.retry,
                        baseDelayMs: Number(e.target.value) || 400,
                      },
                    }))
                  }
                  className="w-full px-3 py-1.5 rounded-lg bg-[#242424] border border-white/10 text-xs font-mono-tabular text-white"
                />
              </div>
              <div>
                <label className="block text-[11px] text-zinc-400 mb-1">Cache TTL (ms)</label>
                <input
                  type="number"
                  min={0}
                  step={10000}
                  value={draft.cacheTtlMs}
                  onChange={(e) =>
                    applyDraft((prev) => ({
                      ...prev,
                      cacheTtlMs: Math.max(0, Number(e.target.value) || 0),
                    }))
                  }
                  className="w-full px-3 py-1.5 rounded-lg bg-[#242424] border border-white/10 text-xs font-mono-tabular text-white"
                />
              </div>
              <div>
                <label className="block text-[11px] text-zinc-400 mb-1">Req / Minute</label>
                <input
                  type="number"
                  min={1}
                  max={120}
                  value={draft.rateLimit?.requestsPerMinute ?? 20}
                  onChange={(e) =>
                    applyDraft((prev) => ({
                      ...prev,
                      rateLimit: {
                        requestsPerMinute: Math.max(1, Number(e.target.value) || 1),
                      },
                    }))
                  }
                  className="w-full px-3 py-1.5 rounded-lg bg-[#242424] border border-white/10 text-xs font-mono-tabular text-white"
                />
              </div>
            </div>

            <div className="pt-2 border-t border-white/10 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-medium text-zinc-300">Custom HTTP Headers</span>
                <button
                  type="button"
                  onClick={() =>
                    applyDraft((prev) => ({
                      ...prev,
                      headers: {
                        ...(prev.headers ?? {}),
                        [`X-Header-${headerEntries.length + 1}`]: '',
                      },
                    }))
                  }
                  className="inline-flex items-center gap-1 text-[11px] text-[#1DB954] hover:underline"
                >
                  <Plus className="w-3 h-3" />
                  <span>Add Header</span>
                </button>
              </div>
              {headerEntries.map(([k, v], idx) => (
                <div key={idx} className="grid grid-cols-[1fr_1fr_auto] gap-2">
                  <input
                    type="text"
                    value={k}
                    onChange={(e) => {
                      const nextKey = e.target.value;
                      applyDraft((prev) => {
                        const entries = Object.entries(prev.headers ?? {});
                        entries[idx] = [nextKey, v];
                        return { ...prev, headers: Object.fromEntries(entries) };
                      });
                    }}
                    placeholder="Header Name (e.g. Accept)"
                    className="px-2.5 py-1.5 rounded-lg bg-[#242424] border border-white/10 text-xs font-mono-tabular text-white"
                  />
                  <input
                    type="text"
                    value={v}
                    onChange={(e) => {
                      const nextVal = e.target.value;
                      applyDraft((prev) => {
                        const entries = Object.entries(prev.headers ?? {});
                        entries[idx] = [k, nextVal];
                        return { ...prev, headers: Object.fromEntries(entries) };
                      });
                    }}
                    placeholder="Header Value (e.g. application/json)"
                    className="px-2.5 py-1.5 rounded-lg bg-[#242424] border border-white/10 text-xs font-mono-tabular text-white"
                  />
                  <button
                    type="button"
                    aria-label="Remove header"
                    onClick={() =>
                      applyDraft((prev) => {
                        const entries = Object.entries(prev.headers ?? {}).filter(
                          (_, i) => i !== idx
                        );
                        return {
                          ...prev,
                          headers: entries.length > 0 ? Object.fromEntries(entries) : undefined,
                        };
                      })
                    }
                    className="p-1.5 rounded-lg bg-[#242424] hover:bg-red-950/60 text-zinc-400 hover:text-red-400"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Validation Status */}
      {validationErrors.length > 0 ? (
        <div className="rounded-lg bg-red-950/40 border border-red-500/30 p-3 text-xs text-red-200 space-y-1">
          {validationErrors.map((err, idx) => (
            <p key={idx}>• {err}</p>
          ))}
        </div>
      ) : validationPassed ? (
        <div className="rounded-lg bg-emerald-950/35 border border-emerald-500/30 px-3 py-2 text-xs text-emerald-300 flex items-center gap-1.5">
          <Check className="w-4 h-4" />
          <span>Configuration schema &amp; security checks passed.</span>
        </div>
      ) : null}

      {/* Actions */}
      <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-white/10">
        <button
          type="button"
          onClick={() => {
            const latest = editorTab === 'form' ? JSON.stringify(draft, null, 2) : jsonText;
            void onValidate(latest);
          }}
          className="px-4 py-2 rounded-lg bg-white/10 hover:bg-white/15 text-xs font-semibold text-white"
        >
          Validate Config
        </button>
        <button
          type="button"
          onClick={onCancel}
          className="px-4 py-2 rounded-lg text-xs font-medium text-zinc-300 hover:text-white"
        >
          Cancel
        </button>
        <button
          type="button"
          disabled={saving}
          onClick={() => {
            const latest = editorTab === 'form' ? JSON.stringify(draft, null, 2) : jsonText;
            void onSave(latest);
          }}
          className="px-5 py-2 rounded-lg bg-[#1DB954] hover:bg-[#1ED760] text-black text-xs font-bold disabled:opacity-50"
        >
          {saving ? 'Saving...' : mode === 'edit' ? 'Save Changes' : 'Create Connector'}
        </button>
      </div>
    </div>
  );
}
