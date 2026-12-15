import {
  Activity,
  AlertTriangle,
  BookOpen,
  Check,
  CheckCircle2,
  Database,
  Download,
  Edit3,
  ExternalLink,
  FileJson,
  Globe,
  KeyRound,
  Link2,
  Loader2,
  LogOut,
  Play,
  Plus,
  Power,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { Playlist, Song } from '../types/music';
import type {
  ExtractedMetadataRecord,
  ScraperConfig,
  ScraperJobRecord,
  ScraperLogRecord,
  ScraperSourceSummary,
  ScraperStatistics,
  ScraperTestResult,
  SongMatchCandidate,
} from '../types/scraper';
import { readJsonSafe } from '../utils/safeFetchJson';
import { sanitizeHttpUrl } from '../utils/tamilPlaylistEngine';
import { CoverArt } from './CoverArt';
import { ScraperConfigEditor } from './ScraperConfigEditor';

interface ScraperDashboardViewProps {
  playlists: Playlist[];
  onConfirmMatchToPlaylist: (
    extracted: ExtractedMetadataRecord,
    candidate: SongMatchCandidate
  ) => void;
  onAddExtractedToPlaylist: (extracted: ExtractedMetadataRecord, playlistId: string) => void;
  onSyncConnectors?: () => void;
  syncingConnectors?: boolean;
}

type DashboardTab = 'sources' | 'search' | 'stats' | 'docs';

const BLANK_CONFIG_TEMPLATE: ScraperConfig = {
  id: 'custom_music_metadata',
  name: 'Custom Music Metadata Source',
  enabled: false,
  version: '1.0.0',
  baseUrl: 'https://api.example.org',
  mode: 'json',
  strictAudioOnly: true,
  audioFormats: ['mp3', 'm4a', 'aac', 'ogg', 'wav', 'flac', 'opus'],
  headers: {
    Accept: 'application/json',
  },
  search: {
    method: 'GET',
    path: '/search',
    queryParameter: 'q',
    pagination: {
      type: 'none',
    },
  },
  extraction: {
    itemsPath: 'results',
    title: 'title',
    audioUrl: {
      selector: 'audioUrl',
      transform: 'url',
    },
    artist: 'artist',
    album: 'album',
    movie: 'movie',
    musicDirector: 'musicDirector',
    lyricist: 'lyricist',
    releaseYear: {
      selector: 'year',
      transform: 'year',
    },
    artwork: {
      selector: 'artwork',
      transform: 'url',
    },
    sourceReference: {
      selector: 'url',
      transform: 'url',
    },
  },
  timeoutMs: 8000,
  retry: {
    maxRetries: 2,
    baseDelayMs: 400,
  },
  cacheTtlMs: 300000,
  rateLimit: {
    requestsPerMinute: 20,
  },
  respectRobotsTxt: true,
  notes: 'Strictly picks entries with valid MP3/audio file URLs. Configure an authorized endpoint and test connectivity before enabling.',
};

export function ScraperDashboardView({
  playlists,
  onConfirmMatchToPlaylist,
  onAddExtractedToPlaylist,
  onSyncConnectors,
  syncingConnectors = false,
}: ScraperDashboardViewProps) {
  // Admin auth state (Bearer token stored strictly in React memory)
  const [authToken, setAuthToken] = useState<string | null>(null);
  const [authChecking, setAuthChecking] = useState(true);
  const [setupRequired, setSetupRequired] = useState(false);
  const [passcodeInput, setPasscodeInput] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);
  const [authSubmitting, setAuthSubmitting] = useState(false);

  // Dashboard tabs & data
  const [activeTab, setActiveTab] = useState<DashboardTab>('sources');
  const [sources, setSources] = useState<ScraperSourceSummary[]>([]);
  const [statistics, setStatistics] = useState<ScraperStatistics | null>(null);
  const [loadingData, setLoadingData] = useState(false);
  const [bannerError, setBannerError] = useState<string | null>(null);
  const [bannerSuccess, setBannerSuccess] = useState<string | null>(null);

  // Source actions & testing
  const [testingSourceId, setTestingSourceId] = useState<string | null>(null);
  const [testResults, setTestResults] = useState<Record<string, ScraperTestResult>>({});
  const [togglingId, setTogglingId] = useState<string | null>(null);

  // In-studio Create / Edit & Import JSON modal
  const [inlineEditorMode, setInlineEditorMode] = useState<'create' | 'edit' | null>(null);
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [editingSourceId, setEditingSourceId] = useState<string | null>(null);
  const [editorInitialConfig, setEditorInitialConfig] = useState<ScraperConfig>(BLANK_CONFIG_TEMPLATE);
  const [configJsonText, setConfigJsonText] = useState('');
  const [validationErrors, setValidationErrors] = useState<string[]>([]);
  const [validationPassed, setValidationPassed] = useState(false);
  const [savingConfig, setSavingConfig] = useState(false);

  // Search & Intelligent Matching
  const [selectedSearchSourceId, setSelectedSearchSourceId] = useState<string>('');
  const [searchQuery, setSearchQuery] = useState('Munbe Vaa');
  const [searchMaxPages, setSearchMaxPages] = useState<number>(3);
  const [searching, setSearching] = useState(false);
  const [loadingMorePages, setLoadingMorePages] = useState(false);
  const [extractedResults, setExtractedResults] = useState<ExtractedMetadataRecord[]>([]);
  const [matchCandidates, setMatchCandidates] = useState<SongMatchCandidate[]>([]);
  const [searchCached, setSearchCached] = useState(false);
  const [searchPagesFetched, setSearchPagesFetched] = useState(0);
  const [searchNextStartPage, setSearchNextStartPage] = useState<number | null>(null);
  const [searchHasMore, setSearchHasMore] = useState(false);
  const [searchDiagnostic, setSearchDiagnostic] = useState<string | null>(null);
  const [targetPlaylistByExtId, setTargetPlaylistByExtId] = useState<Record<string, string>>({});

  // Logs & jobs viewer
  const [selectedLogSourceId, setSelectedLogSourceId] = useState<string>('');
  const [logs, setLogs] = useState<ScraperLogRecord[]>([]);
  const [jobs, setJobs] = useState<ScraperJobRecord[]>([]);
  const [loadingLogs, setLoadingLogs] = useState(false);

  const authHeaders = useCallback(
    (extra?: Record<string, string>): Record<string, string> => ({
      ...(extra ?? {}),
      ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
    }),
    [authToken]
  );

  const checkAuthStatus = useCallback(async () => {
    setAuthChecking(true);
    try {
      const res = await fetch('/api/admin/auth/status', { headers: authHeaders() });
      if (!res.ok) return;
      const data = await readJsonSafe<{
        authenticated: boolean;
        setupRequired: boolean;
      }>(res);
      setSetupRequired(data.setupRequired);
      if (!data.authenticated && authToken) {
        setAuthToken(null);
      }
    } catch {
      // Ignore transient network errors
    } finally {
      setAuthChecking(false);
    }
  }, [authHeaders, authToken]);

  useEffect(() => {
    checkAuthStatus();
  }, [checkAuthStatus]);

  const loadDashboardData = useCallback(async () => {
    if (!authToken) return;
    setLoadingData(true);
    setBannerError(null);
    try {
      const [srcRes, statRes] = await Promise.all([
        fetch('/api/scrapers', { headers: authHeaders() }),
        fetch('/api/scrapers/statistics', { headers: authHeaders() }),
      ]);
      if (srcRes.status === 401 || statRes.status === 401) {
        setAuthToken(null);
        return;
      }
      if (!srcRes.ok || !statRes.ok) {
        throw new Error('Failed to load scraper dashboard data.');
      }
      const srcData = await readJsonSafe<{ sources: ScraperSourceSummary[] }>(srcRes);
      const statData = await readJsonSafe<{ statistics: ScraperStatistics }>(statRes);
      setSources(srcData.sources);
      setStatistics(statData.statistics);

      const firstEnabled = srcData.sources.find((s) => s.enabled) ?? srcData.sources[0];
      if (firstEnabled && !selectedSearchSourceId) {
        setSelectedSearchSourceId(firstEnabled.id);
      }
      if (srcData.sources[0] && !selectedLogSourceId) {
        setSelectedLogSourceId(srcData.sources[0].id);
      }
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'Unable to load scrapers.');
    } finally {
      setLoadingData(false);
    }
  }, [authToken, authHeaders, selectedSearchSourceId, selectedLogSourceId]);

  useEffect(() => {
    if (authToken) {
      loadDashboardData();
    }
  }, [authToken, loadDashboardData]);

  const loadLogsForSource = useCallback(
    async (sourceId: string) => {
      if (!authToken || !sourceId) return;
      setLoadingLogs(true);
      try {
        const res = await fetch(`/api/scrapers/${encodeURIComponent(sourceId)}/logs`, {
          headers: authHeaders(),
        });
        if (!res.ok) return;
        const data = await readJsonSafe<{ logs: ScraperLogRecord[]; jobs: ScraperJobRecord[] }>(
          res
        );
        setLogs(data.logs);
        setJobs(data.jobs);
      } finally {
        setLoadingLogs(false);
      }
    },
    [authToken, authHeaders]
  );

  useEffect(() => {
    if (activeTab === 'stats' && selectedLogSourceId && authToken) {
      loadLogsForSource(selectedLogSourceId);
    }
  }, [activeTab, selectedLogSourceId, authToken, loadLogsForSource]);

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setAuthSubmitting(true);
    try {
      const endpoint = setupRequired ? '/api/admin/auth/setup' : '/api/admin/auth/login';
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ passcode: passcodeInput }),
      });
      const data = await readJsonSafe<{ token?: string; error?: string }>(res);
      if (!res.ok || !data.token) {
        throw new Error(data.error || 'Authentication failed.');
      }
      setAuthToken(data.token);
      setSetupRequired(false);
      setPasscodeInput('');
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setAuthSubmitting(false);
    }
  };

  const handleLogout = async () => {
    try {
      await fetch('/api/admin/auth/logout', {
        method: 'POST',
        headers: authHeaders(),
      });
    } catch {
      // Ignore
    }
    setAuthToken(null);
    setSources([]);
    setStatistics(null);
  };

  const handleToggleEnabled = async (source: ScraperSourceSummary) => {
    setTogglingId(source.id);
    setBannerError(null);
    setBannerSuccess(null);
    try {
      const res = await fetch(`/api/scrapers/${encodeURIComponent(source.id)}`, {
        method: 'PUT',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ enabled: !source.enabled }),
      });
      const data = await readJsonSafe<{ source?: ScraperSourceSummary; error?: string }>(res);
      if (!res.ok || !data.source) {
        throw new Error(data.error || 'Could not update scraper state.');
      }
      setBannerSuccess(
        `${data.source.name} is now ${data.source.enabled ? 'enabled' : 'disabled'}.`
      );
      await loadDashboardData();
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'Failed to toggle source.');
    } finally {
      setTogglingId(null);
    }
  };

  const handleTestSource = async (source: ScraperSourceSummary) => {
    setTestingSourceId(source.id);
    setBannerError(null);
    try {
      const res = await fetch(`/api/scrapers/${encodeURIComponent(source.id)}/test`, {
        method: 'POST',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ query: 'Munbe Vaa' }),
      });
      const data = await readJsonSafe<{ result?: ScraperTestResult; error?: string }>(res);
      if (!res.ok || !data.result) {
        throw new Error(data.error || 'Test failed.');
      }
      setTestResults((prev) => ({ ...prev, [source.id]: data.result! }));
      await loadDashboardData();
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'Connectivity test failed.');
    } finally {
      setTestingSourceId(null);
    }
  };

  const handleDeleteSource = async (source: ScraperSourceSummary) => {
    setBannerError(null);
    setBannerSuccess(null);
    try {
      const res = await fetch(`/api/scrapers/${encodeURIComponent(source.id)}`, {
        method: 'DELETE',
        headers: authHeaders(),
      });
      if (!res.ok) {
        const data = await readJsonSafe<{ error?: string }>(res);
        throw new Error(data.error || 'Failed to delete source.');
      }
      setBannerSuccess(`Deleted connector "${source.name}".`);
      await loadDashboardData();
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'Delete failed.');
    }
  };

  const openCreateEditor = () => {
    setActiveTab('sources');
    setImportModalOpen(false);
    setInlineEditorMode('create');
    setEditingSourceId(null);
    setEditorInitialConfig(structuredClone(BLANK_CONFIG_TEMPLATE));
    setConfigJsonText(JSON.stringify(BLANK_CONFIG_TEMPLATE, null, 2));
    setValidationErrors([]);
    setValidationPassed(false);
  };

  const toggleEditSource = (source: ScraperSourceSummary) => {
    if (inlineEditorMode === 'edit' && editingSourceId === source.id) {
      setInlineEditorMode(null);
      setEditingSourceId(null);
      setValidationErrors([]);
      setValidationPassed(false);
      return;
    }
    setActiveTab('sources');
    setImportModalOpen(false);
    setInlineEditorMode('edit');
    setEditingSourceId(source.id);
    setEditorInitialConfig(structuredClone(source.config));
    setConfigJsonText(JSON.stringify(source.config, null, 2));
    setValidationErrors([]);
    setValidationPassed(false);
  };

  const closeInlineEditor = () => {
    setInlineEditorMode(null);
    setEditingSourceId(null);
    setValidationErrors([]);
    setValidationPassed(false);
  };

  const openImportModal = () => {
    setInlineEditorMode(null);
    setEditingSourceId(null);
    setConfigJsonText(JSON.stringify([BLANK_CONFIG_TEMPLATE], null, 2));
    setValidationErrors([]);
    setValidationPassed(false);
    setImportModalOpen(true);
  };

  const handleValidateConfig = async (jsonOverride?: string) => {
    const rawText = jsonOverride ?? configJsonText;
    if (jsonOverride !== undefined) {
      setConfigJsonText(jsonOverride);
    }
    setValidationErrors([]);
    setValidationPassed(false);
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawText);
    } catch {
      setValidationErrors(['Invalid JSON syntax. Please check commas, quotes, and brackets.']);
      return false;
    }

    if (importModalOpen) {
      const arr = Array.isArray(parsed) ? parsed : [parsed];
      const allErrors: string[] = [];
      for (let i = 0; i < arr.length; i += 1) {
        const res = await fetch('/api/scrapers/validate', {
          method: 'POST',
          headers: authHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({ config: arr[i] }),
        });
        const data = await readJsonSafe<{ valid: boolean; errors?: string[] }>(res);
        if (!data.valid) {
          allErrors.push(`Entry #${i + 1}: ${(data.errors ?? ['Invalid']).join(' ')}`);
        }
      }
      setValidationErrors(allErrors);
      setValidationPassed(allErrors.length === 0);
      return allErrors.length === 0;
    }

    const res = await fetch('/api/scrapers/validate', {
      method: 'POST',
      headers: authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ config: parsed }),
    });
    const data = await readJsonSafe<{ valid: boolean; errors?: string[] }>(res);
    setValidationErrors(data.errors ?? []);
    setValidationPassed(Boolean(data.valid));
    return Boolean(data.valid);
  };

  const handleSaveConfig = async (jsonOverride?: string) => {
    const rawText = jsonOverride ?? configJsonText;
    const isValid = await handleValidateConfig(rawText);
    if (!isValid) return;

    setSavingConfig(true);
    setBannerError(null);
    setBannerSuccess(null);
    try {
      const parsed = JSON.parse(rawText) as unknown;
      if (importModalOpen) {
        const res = await fetch('/api/scrapers/import', {
          method: 'POST',
          headers: authHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({ configs: parsed }),
        });
        const data = await readJsonSafe<{ imported?: ScraperSourceSummary[]; error?: string }>(res);
        if (!res.ok) throw new Error(data.error || 'Import failed.');
        setBannerSuccess(`Imported ${data.imported?.length ?? 1} scraper configuration(s).`);
        setImportModalOpen(false);
      } else if (inlineEditorMode === 'edit' && editingSourceId) {
        const res = await fetch(`/api/scrapers/${encodeURIComponent(editingSourceId)}`, {
          method: 'PUT',
          headers: authHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({ config: parsed }),
        });
        const data = await readJsonSafe<{ source?: ScraperSourceSummary; error?: string }>(res);
        if (!res.ok) throw new Error(data.error || 'Update failed.');
        setBannerSuccess(`Updated "${data.source?.name}".`);
        closeInlineEditor();
      } else {
        const res = await fetch('/api/scrapers', {
          method: 'POST',
          headers: authHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({ config: parsed }),
        });
        const data = await readJsonSafe<{ source?: ScraperSourceSummary; error?: string }>(res);
        if (!res.ok) throw new Error(data.error || 'Create failed.');
        setBannerSuccess(`Added connector "${data.source?.name}".`);
        closeInlineEditor();
      }
      await loadDashboardData();
    } catch (err) {
      setValidationErrors([err instanceof Error ? err.message : 'Save failed.']);
    } finally {
      setSavingConfig(false);
    }
  };

  const handleExportConfigs = (targetSources: ScraperSourceSummary[]) => {
    const payload = targetSources.map((s) => s.config);
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: 'application/json;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download =
      targetSources.length === 1
        ? `${targetSources[0]!.slug}.scraper.json`
        : 'isaistream-scrapers.json';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const executeSearchPages = async (options: { startPage?: number; append?: boolean } = {}) => {
    if (!selectedSearchSourceId || !searchQuery.trim()) return;
    const isAppend = Boolean(options.append);
    if (isAppend) {
      setLoadingMorePages(true);
    } else {
      setSearching(true);
    }
    setBannerError(null);
    try {
      const compactPlaylists = playlists.slice(0, 20).map((pl) => ({
        ...pl,
        songs: pl.songs.slice(0, 60).map((s: Song) => ({
          ...s,
          streamUrl: '',
        })),
      }));
      const res = await fetch(
        `/api/scrapers/${encodeURIComponent(selectedSearchSourceId)}/search`,
        {
          method: 'POST',
          headers: authHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({
            query: searchQuery.trim(),
            playlists: compactPlaylists,
            maxPages: isAppend ? 1 : searchMaxPages,
            ...(options.startPage !== undefined ? { startPage: options.startPage } : {}),
          }),
        }
      );
      const data = await readJsonSafe<{
        cached?: boolean;
        results?: ExtractedMetadataRecord[];
        matches?: SongMatchCandidate[];
        pagesFetched?: number;
        nextStartPage?: number | null;
        hasMorePages?: boolean;
        diagnostic?: string;
        error?: string;
      }>(res);
      if (!res.ok) {
        throw new Error(data.error || 'Metadata search failed.');
      }

      const incomingResults = data.results ?? [];
      const incomingMatches = data.matches ?? [];
      if (isAppend) {
        setExtractedResults((prev) => {
          const seenKeys = new Set(prev.map((r) => r.normalizedKey || r.id));
          return [
            ...prev,
            ...incomingResults.filter((r) => !seenKeys.has(r.normalizedKey || r.id)),
          ];
        });
        setMatchCandidates((prev) => {
          const seenMatchIds = new Set(prev.map((m) => m.matchId || `${m.songId}:${m.playlistId}`));
          return [
            ...prev,
            ...incomingMatches.filter(
              (m) => !seenMatchIds.has(m.matchId || `${m.songId}:${m.playlistId}`)
            ),
          ];
        });
        setSearchPagesFetched((prev) => prev + (data.pagesFetched ?? 1));
      } else {
        setExtractedResults(incomingResults);
        setMatchCandidates(incomingMatches);
        setSearchPagesFetched(data.pagesFetched ?? 1);
      }

      setSearchCached(Boolean(data.cached));
      setSearchNextStartPage(data.nextStartPage ?? null);
      setSearchHasMore(Boolean(data.hasMorePages) && incomingResults.length > 0);
      setSearchDiagnostic(incomingResults.length === 0 ? (data.diagnostic ?? null) : null);
      await loadDashboardData();
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'Scraper search failed.');
    } finally {
      setSearching(false);
      setLoadingMorePages(false);
    }
  };

  const handleRunSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    await executeSearchPages({ append: false });
  };

  const handleMatchDecision = async (
    extracted: ExtractedMetadataRecord,
    candidate: SongMatchCandidate,
    decision: 'confirmed' | 'rejected'
  ) => {
    if (!candidate.matchId) return;
    try {
      const res = await fetch(
        `/api/scrapers/matches/${encodeURIComponent(candidate.matchId)}/confirm`,
        {
          method: 'POST',
          headers: authHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({ status: decision }),
        }
      );
      if (!res.ok) throw new Error('Could not update match decision.');

      setMatchCandidates((prev) =>
        prev.map((m) => (m.matchId === candidate.matchId ? { ...m, status: decision } : m))
      );

      if (decision === 'confirmed') {
        onConfirmMatchToPlaylist(extracted, candidate);
        setBannerSuccess(
          `Confirmed match: linked "${extracted.title}" metadata to "${candidate.songTitle}" in "${candidate.playlistName}".`
        );
      }
      await loadDashboardData();
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'Failed to record decision.');
    }
  };

  const enabledSources = useMemo(() => sources.filter((s) => s.enabled), [sources]);

  // Admin Login / First-Run Setup Gate
  if (authChecking) {
    return (
      <div className="min-h-[60vh] flex items-center justify-center">
        <Loader2 className="w-6 h-6 animate-spin text-[#1DB954]" />
      </div>
    );
  }

  if (!authToken) {
    return (
      <div className="max-w-md mx-auto py-10 px-4">
        <div className="rounded-2xl bg-[#181818] border border-white/10 p-6 sm:p-8 shadow-2xl">
          <div className="w-12 h-12 rounded-xl bg-[#1DB954]/15 border border-[#1DB954]/30 flex items-center justify-center mb-4">
            <KeyRound className="w-6 h-6 text-[#1DB954]" />
          </div>
          <h1 className="font-display text-2xl font-bold text-white">
            {setupRequired ? 'Set Admin Passcode' : 'Scraper Engine Admin'}
          </h1>
          <p className="mt-2 text-xs sm:text-sm text-zinc-400 leading-relaxed">
            {setupRequired
              ? 'Create an initial admin passcode (minimum 6 characters) to manage website connectors, test endpoints, and review playlist matches.'
              : 'Enter your admin passcode to configure connectors, inspect extraction logs, and confirm playlist matches.'}
          </p>

          <form onSubmit={handleAuthSubmit} className="mt-5 space-y-4">
            <div>
              <label htmlFor="scraper-admin-passcode" className="block text-xs font-medium text-zinc-300 mb-1.5">
                {setupRequired ? 'Choose Admin Passcode' : 'Admin Passcode'}
              </label>
              <input
                id="scraper-admin-passcode"
                type="password"
                value={passcodeInput}
                onChange={(e) => setPasscodeInput(e.target.value)}
                placeholder="Enter at least 6 characters"
                className="w-full px-3.5 py-2.5 rounded-lg bg-[#242424] border border-white/10 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-[#1DB954]"
              />
            </div>

            {authError ? <p className="text-xs text-red-400">{authError}</p> : null}

            <button
              type="submit"
              disabled={authSubmitting || passcodeInput.trim().length < 6}
              className="w-full min-h-[44px] rounded-full bg-[#1DB954] hover:bg-[#1ED760] text-black text-sm font-bold transition-colors disabled:opacity-50"
            >
              {authSubmitting
                ? 'Verifying...'
                : setupRequired
                  ? 'Initialize Admin Access'
                  : 'Unlock Scraper Studio'}
            </button>
          </form>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6 pb-10">
      {/* Header */}
      <section className="rounded-2xl bg-gradient-to-br from-[#1DB954]/15 via-[#181818] to-[#181818] border border-white/10 p-5 sm:p-7">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#1DB954]">
              <ShieldCheck className="w-4 h-4" />
              <span>Universal Configurable Metadata Scraper Engine</span>
            </div>
            <h1 className="mt-1.5 font-display text-2xl sm:text-3xl font-bold text-white tracking-tight">
              Scraper Connectors &amp; Song Matching Studio
            </h1>
            <p className="mt-1 text-xs sm:text-sm text-zinc-400 max-w-2xl">
              Manage authorized HTML &amp; JSON music metadata connectors, validate configurations, test <code className="text-zinc-200">robots.txt</code> compliance, and confirm Tamil song matches before updating playlists.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={openCreateEditor}
              className="min-h-[40px] inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#1DB954] hover:bg-[#1ED760] text-black text-xs font-bold transition-colors"
            >
              <Plus className="w-4 h-4" />
              <span>Add Connector</span>
            </button>
            <button
              type="button"
              onClick={openImportModal}
              className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-white/10 hover:bg-white/15 text-white text-xs font-semibold transition-colors"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>Import JSON</span>
            </button>
            {onSyncConnectors ? (
              <button
                type="button"
                disabled={syncingConnectors || enabledSources.length === 0}
                onClick={onSyncConnectors}
                className="min-h-[40px] inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-emerald-500/20 border border-[#1DB954]/40 hover:bg-emerald-500/30 text-[#1DB954] text-xs font-bold transition-colors disabled:opacity-40"
              >
                {syncingConnectors ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="w-3.5 h-3.5" />
                )}
                <span>{syncingConnectors ? 'Syncing...' : 'Sync to Playlists'}</span>
              </button>
            ) : null}
            <button
              type="button"
              onClick={() => handleExportConfigs(sources)}
              disabled={sources.length === 0}
              className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-white/10 hover:bg-white/15 text-white text-xs font-semibold transition-colors disabled:opacity-40"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export All</span>
            </button>
            <button
              type="button"
              onClick={handleLogout}
              title="Lock Scraper Studio"
              aria-label="Lock Scraper Studio"
              className="min-h-[40px] inline-flex items-center gap-1.5 px-3 py-2 rounded-full bg-zinc-900 border border-white/10 text-zinc-300 hover:text-white text-xs font-medium"
            >
              <LogOut className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Sub-navigation Tabs */}
        <div className="mt-5 flex flex-wrap items-center gap-2 border-t border-white/10 pt-4">
          {(
            [
              { id: 'sources', label: `Connectors (${sources.length})`, icon: Globe },
              { id: 'search', label: 'Search & Playlist Matcher', icon: Search },
              { id: 'stats', label: 'Stats & Logs', icon: Activity },
              { id: 'docs', label: 'JSON Config Guide', icon: BookOpen },
            ] as const
          ).map((t) => {
            const Icon = t.icon;
            const active = activeTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setActiveTab(t.id)}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full text-xs font-semibold transition-colors ${
                  active ? 'bg-white text-black' : 'bg-[#242424] text-zinc-300 hover:text-white'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{t.label}</span>
              </button>
            );
          })}
        </div>
      </section>

      {bannerError ? (
        <div className="rounded-xl border border-red-500/30 bg-red-950/40 px-4 py-3 text-xs text-red-200 flex items-center justify-between gap-3">
          <span>{bannerError}</span>
          <button type="button" onClick={() => setBannerError(null)} className="text-red-300 hover:text-white">
            <X className="w-4 h-4" />
          </button>
        </div>
      ) : null}

      {bannerSuccess ? (
        <div className="rounded-xl border border-emerald-500/30 bg-emerald-950/35 px-4 py-3 text-xs text-emerald-200 flex items-center justify-between gap-3">
          <span>{bannerSuccess}</span>
          <button type="button" onClick={() => setBannerSuccess(null)} className="text-emerald-300 hover:text-white">
            <X className="w-4 h-4" />
          </button>
        </div>
      ) : null}

      {/* TAB 1: Connectors */}
      {activeTab === 'sources' ? (
        <div className="space-y-4">
          {inlineEditorMode === 'create' ? (
            <ScraperConfigEditor
              mode="create"
              initialConfig={editorInitialConfig}
              jsonText={configJsonText}
              onJsonTextChange={(next) => {
                setConfigJsonText(next);
                setValidationPassed(false);
              }}
              validationErrors={validationErrors}
              validationPassed={validationPassed}
              saving={savingConfig}
              onValidate={handleValidateConfig}
              onSave={handleSaveConfig}
              onCancel={closeInlineEditor}
            />
          ) : null}

          {loadingData && sources.length === 0 ? (
            <div className="space-y-3">
              {Array.from({ length: 3 }).map((_, i) => (
                <div key={i} className="h-28 rounded-xl bg-[#242424] animate-pulse" />
              ))}
            </div>
          ) : (
            sources.map((src) => {
              const testRes = testResults[src.id];
              const isTesting = testingSourceId === src.id;
              const isToggling = togglingId === src.id;
              const isEditing = inlineEditorMode === 'edit' && editingSourceId === src.id;

              return (
                <div
                  key={src.id}
                  className={`rounded-2xl bg-[#181818] border p-4 sm:p-5 space-y-3 transition-colors ${
                    isEditing ? 'border-[#1DB954]/50' : 'border-white/10'
                  }`}
                >
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="font-display text-base sm:text-lg font-bold text-white truncate">
                          {src.name}
                        </h2>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                            src.enabled
                              ? 'bg-[#1DB954]/20 text-[#1DB954]'
                              : 'bg-zinc-800 text-zinc-400'
                          }`}
                        >
                          {src.enabled ? 'Enabled' : 'Disabled'}
                        </span>
                        <span className="px-2 py-0.5 rounded-md bg-white/10 text-zinc-200 text-[11px] font-mono-tabular uppercase">
                          {src.mode}
                        </span>
                        {src.config.strictAudioOnly !== false ? (
                          <span className="px-2 py-0.5 rounded-md bg-[#1DB954]/15 border border-[#1DB954]/30 text-[#1DB954] text-[11px] font-mono-tabular uppercase">
                            {(src.config.audioFormats?.length === 1 && src.config.audioFormats[0] === 'mp3')
                              ? 'MP3 Only'
                              : 'Audio Only'}
                          </span>
                        ) : null}
                        <span className="text-[11px] text-zinc-500 font-mono-tabular">
                          v{src.version}
                        </span>
                      </div>
                      <p className="text-xs text-zinc-400 font-mono-tabular truncate mt-1">
                        {src.baseUrl}
                        {src.config.search?.path}
                      </p>
                      {src.config.notes ? (
                        <p className="text-xs text-zinc-400 mt-1.5">{src.config.notes}</p>
                      ) : null}
                      {src.lastError ? (
                        <p className="text-xs text-amber-400 mt-1 flex items-center gap-1">
                          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                          <span>{src.lastError}</span>
                        </p>
                      ) : null}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        disabled={isTesting}
                        onClick={() => handleTestSource(src)}
                        className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#242424] hover:bg-[#2f2f2f] text-white text-xs font-semibold transition-colors disabled:opacity-50"
                      >
                        {isTesting ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin text-[#1DB954]" />
                        ) : (
                          <Play className="w-3.5 h-3.5 text-[#1DB954]" />
                        )}
                        <span>Test</span>
                      </button>

                      <button
                        type="button"
                        disabled={isToggling}
                        onClick={() => handleToggleEnabled(src)}
                        className={`min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                          src.enabled
                            ? 'bg-emerald-500/20 text-emerald-300 hover:bg-emerald-500/30'
                            : 'bg-zinc-800 text-zinc-300 hover:text-white'
                        }`}
                      >
                        <Power className="w-3.5 h-3.5" />
                        <span>{src.enabled ? 'Disable' : 'Enable'}</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => toggleEditSource(src)}
                        aria-label={`Edit ${src.name}`}
                        aria-expanded={isEditing}
                        className={`min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                          isEditing
                            ? 'bg-[#1DB954] text-black hover:bg-[#1ED760]'
                            : 'bg-[#242424] hover:bg-[#2f2f2f] text-zinc-200 hover:text-white'
                        }`}
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                        <span>{isEditing ? 'Close Edit' : 'Edit'}</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => handleExportConfigs([src])}
                        aria-label={`Export ${src.name}`}
                        className="p-2 rounded-lg bg-[#242424] hover:bg-[#2f2f2f] text-zinc-300 hover:text-white"
                      >
                        <Download className="w-4 h-4" />
                      </button>

                      <button
                        type="button"
                        onClick={() => handleDeleteSource(src)}
                        aria-label={`Delete ${src.name}`}
                        className="p-2 rounded-lg bg-[#242424] hover:bg-red-950/60 text-zinc-400 hover:text-red-400"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  {testRes ? (
                    <div
                      className={`rounded-xl p-3.5 border text-xs space-y-2 ${
                        testRes.ok
                          ? 'bg-emerald-950/25 border-emerald-500/25 text-emerald-200'
                          : 'bg-red-950/25 border-red-500/25 text-red-200'
                      }`}
                    >
                      <div className="flex flex-wrap items-center gap-3 font-mono-tabular">
                        <span>Status: {testRes.ok ? 'PASS' : 'FAILED'}</span>
                        {testRes.httpStatus ? <span>HTTP {testRes.httpStatus}</span> : null}
                        <span>robots.txt: {testRes.robotsAllowed ? 'Allowed' : 'Disallowed'}</span>
                        <span>Latency: {testRes.latencyMs}ms</span>
                        <span>Sampled: {testRes.extractedCount} records</span>
                      </div>
                      {testRes.error ? <p>{testRes.error}</p> : null}
                      {testRes.diagnostic ? (
                        <p className="text-amber-300 flex items-start gap-1.5 pt-0.5">
                          <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                          <span>{testRes.diagnostic}</span>
                        </p>
                      ) : null}
                      {testRes.sampleResults.length > 0 ? (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                          {testRes.sampleResults.slice(0, 2).map((item, idx) => (
                            <div
                              key={idx}
                              className="rounded-lg bg-black/40 p-2.5 text-zinc-200 border border-white/10 space-y-1"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <p className="font-semibold truncate">{item.title}</p>
                                {item.audioFormat ? (
                                  <span className="px-1.5 py-0.5 rounded bg-[#1DB954]/20 text-[#1DB954] text-[10px] font-mono-tabular shrink-0">
                                    {item.audioFormat}
                                  </span>
                                ) : null}
                              </div>
                              <p className="text-[11px] text-zinc-400 truncate">
                                {item.artist || 'Unknown Artist'} · {item.album || 'No Album'}
                                {item.releaseYear ? ` · ${item.releaseYear}` : ''}
                              </p>
                            </div>
                          ))}
                        </div>
                      ) : null}
                    </div>
                  ) : null}
                  {isEditing ? (
                    <div className="pt-2">
                      <ScraperConfigEditor
                        mode="edit"
                        initialConfig={editorInitialConfig}
                        jsonText={configJsonText}
                        onJsonTextChange={(next) => {
                          setConfigJsonText(next);
                          setValidationPassed(false);
                        }}
                        validationErrors={validationErrors}
                        validationPassed={validationPassed}
                        saving={savingConfig}
                        onValidate={handleValidateConfig}
                        onSave={handleSaveConfig}
                        onCancel={closeInlineEditor}
                      />
                    </div>
                  ) : null}
                </div>
              );
            })
          )}
        </div>
      ) : null}

      {/* TAB 2: Search & Intelligent Matching */}
      {activeTab === 'search' ? (
        <div className="space-y-6">
          <form
            onSubmit={handleRunSearch}
            className="rounded-2xl bg-[#181818] border border-white/10 p-4 sm:p-5 flex flex-col md:flex-row gap-3"
          >
            <div className="md:w-64">
              <label htmlFor="scraper-source-select" className="block text-[11px] text-zinc-400 mb-1">
                Connector Source
              </label>
              <select
                id="scraper-source-select"
                value={selectedSearchSourceId}
                onChange={(e) => setSelectedSearchSourceId(e.target.value)}
                className="w-full min-h-[42px] px-3 py-2 rounded-lg bg-[#242424] border border-white/10 text-xs text-white focus:outline-none focus:border-[#1DB954]"
              >
                {enabledSources.length === 0 ? (
                  <option value="">No enabled sources</option>
                ) : (
                  enabledSources.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))
                )}
              </select>
            </div>

            <div className="flex-1">
              <label htmlFor="scraper-search-query" className="block text-[11px] text-zinc-400 mb-1">
                Tamil Song / Movie / Composer Query
              </label>
              <input
                id="scraper-search-query"
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="e.g. Munbe Vaa, Arabic Kuthu, Anirudh"
                className="w-full min-h-[42px] px-3.5 py-2 rounded-lg bg-[#242424] border border-white/10 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-[#1DB954]"
              />
            </div>

            <div className="md:w-36">
              <label htmlFor="scraper-search-pages" className="block text-[11px] text-zinc-400 mb-1">
                Pages to Fetch
              </label>
              <select
                id="scraper-search-pages"
                value={searchMaxPages}
                onChange={(e) => setSearchMaxPages(Number(e.target.value) || 1)}
                className="w-full min-h-[42px] px-3 py-2 rounded-lg bg-[#242424] border border-white/10 text-xs text-white focus:outline-none focus:border-[#1DB954]"
              >
                <option value={1}>1 Page</option>
                <option value={2}>2 Pages</option>
                <option value={3}>3 Pages</option>
                <option value={5}>5 Pages</option>
              </select>
            </div>

            <div className="flex items-end">
              <button
                type="submit"
                disabled={searching || !selectedSearchSourceId}
                className="w-full md:w-auto min-h-[42px] inline-flex items-center justify-center gap-2 px-5 py-2 rounded-lg bg-[#1DB954] hover:bg-[#1ED760] text-black text-xs font-bold transition-colors disabled:opacity-50 whitespace-nowrap"
              >
                {searching ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
                <span>Extract &amp; Match</span>
              </button>
            </div>
          </form>

          {searchDiagnostic ? (
            <div className="rounded-xl border border-amber-500/30 bg-amber-950/30 px-4 py-3 text-xs text-amber-200 flex items-start gap-2.5">
              <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
              <span>{searchDiagnostic}</span>
            </div>
          ) : null}

          {extractedResults.length > 0 ? (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-display text-lg font-bold text-white">
                  Extracted Normalized Metadata ({extractedResults.length})
                </h2>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="px-2.5 py-1 rounded-full bg-[#1DB954]/15 border border-[#1DB954]/30 text-[11px] text-[#1DB954] font-mono-tabular">
                    {searchPagesFetched} {searchPagesFetched === 1 ? 'page' : 'pages'} fetched
                  </span>
                  {searchCached ? (
                    <span className="px-2.5 py-1 rounded-full bg-white/10 text-[11px] text-zinc-300 font-mono-tabular">
                      Served from TTL cache
                    </span>
                  ) : null}
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {extractedResults.map((ext) => {
                  const extMatches = matchCandidates.filter((m) => m.extractedId === ext.id);
                  const chosenPlaylistId =
                    targetPlaylistByExtId[ext.id] || playlists[0]?.id || '';
                  const safeRef = sanitizeHttpUrl(ext.sourceReference);
                  const safeAudioUrl = sanitizeHttpUrl(ext.audioUrl);

                  return (
                    <div
                      key={ext.id}
                      className="rounded-2xl bg-[#181818] border border-white/10 p-4 space-y-3"
                    >
                      <div className="flex items-start gap-3">
                        <CoverArt
                          src={ext.artwork ?? undefined}
                          alt={ext.title}
                          className="w-16 h-16 rounded-lg shrink-0"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <p className="font-display text-base font-bold text-white truncate">
                              {ext.title}
                            </p>
                            {ext.audioFormat ? (
                              <span className="px-2 py-0.5 rounded bg-[#1DB954]/20 text-[#1DB954] text-[10px] font-mono-tabular font-semibold shrink-0">
                                {ext.audioFormat}
                              </span>
                            ) : null}
                          </div>
                          <p className="text-xs text-zinc-300 truncate mt-0.5">
                            {ext.artist ?? 'Artist: null'}
                          </p>
                          <p className="text-xs text-zinc-400 truncate mt-0.5">
                            Album: {ext.album ?? 'null'} · Movie: {ext.movie ?? 'null'}
                          </p>
                          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-zinc-400 font-mono-tabular">
                            <span>Director: {ext.musicDirector ?? 'null'}</span>
                            <span>Year: {ext.releaseYear ?? 'null'}</span>
                            {safeAudioUrl ? (
                              <a
                                href={safeAudioUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 text-[#1DB954] hover:underline"
                              >
                                <span>Audio File</span>
                                <ExternalLink className="w-3 h-3" />
                              </a>
                            ) : null}
                            {safeRef ? (
                              <a
                                href={safeRef}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 text-zinc-300 hover:underline"
                              >
                                <span>Source</span>
                                <ExternalLink className="w-3 h-3" />
                              </a>
                            ) : null}
                          </div>
                          {safeAudioUrl ? (
                            <audio
                              controls
                              preload="none"
                              src={safeAudioUrl}
                              className="w-full h-8 mt-2"
                            />
                          ) : null}
                        </div>
                      </div>

                      {/* Song Matching Candidates */}
                      {extMatches.length > 0 ? (
                        <div className="space-y-2 pt-2 border-t border-white/10">
                          <p className="text-[11px] font-semibold text-zinc-300">
                            Playlist Match Candidates (Manual confirmation required):
                          </p>
                          {extMatches.map((m) => (
                            <div
                              key={m.matchId}
                              className="rounded-xl bg-[#242424] p-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                            >
                              <div className="min-w-0">
                                <p className="text-xs font-semibold text-white truncate">
                                  {m.songTitle} · <span className="text-zinc-400">{m.playlistName}</span>
                                </p>
                                <p className="text-[11px] text-zinc-400 font-mono-tabular">
                                  Priority P{m.priority} · {Math.round(m.confidence * 100)}% confidence · {m.reason}
                                </p>
                              </div>

                              {m.status === 'confirmed' ? (
                                <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#1DB954] shrink-0">
                                  <CheckCircle2 className="w-3.5 h-3.5" />
                                  <span>Linked</span>
                                </span>
                              ) : m.status === 'rejected' ? (
                                <span className="text-xs text-zinc-500 shrink-0">Rejected</span>
                              ) : (
                                <div className="flex items-center gap-1.5 shrink-0">
                                  <button
                                    type="button"
                                    onClick={() => handleMatchDecision(ext, m, 'confirmed')}
                                    className="px-2.5 py-1 rounded-md bg-[#1DB954] hover:bg-[#1ED760] text-black text-[11px] font-bold"
                                  >
                                    Confirm Link
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleMatchDecision(ext, m, 'rejected')}
                                    className="px-2 py-1 rounded-md bg-white/10 hover:bg-white/15 text-zinc-300 text-[11px]"
                                  >
                                    Dismiss
                                  </button>
                                </div>
                              )}
                            </div>
                          ))}
                        </div>
                      ) : null}

                      {/* Add as New Track to Any Playlist */}
                      {playlists.length > 0 ? (
                        <div className="pt-2 border-t border-white/10 flex items-center gap-2">
                          <select
                            aria-label={`Select playlist for ${ext.title}`}
                            value={chosenPlaylistId}
                            onChange={(e) =>
                              setTargetPlaylistByExtId((prev) => ({
                                ...prev,
                                [ext.id]: e.target.value,
                              }))
                            }
                            className="flex-1 min-w-0 px-2.5 py-1.5 rounded-lg bg-[#242424] border border-white/10 text-xs text-white"
                          >
                            {playlists.map((pl) => (
                              <option key={pl.id} value={pl.id}>
                                {pl.name}
                              </option>
                            ))}
                          </select>
                          <button
                            type="button"
                            onClick={() => {
                              if (chosenPlaylistId) {
                                onAddExtractedToPlaylist(ext, chosenPlaylistId);
                              }
                            }}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-white text-xs font-semibold whitespace-nowrap"
                          >
                            <Link2 className="w-3.5 h-3.5 text-[#1DB954]" />
                            <span>Add to Playlist</span>
                          </button>
                        </div>
                      ) : null}
                    </div>
                  );
                })}
              </div>

              {searchHasMore && searchNextStartPage !== null ? (
                <div className="flex justify-center pt-2">
                  <button
                    type="button"
                    disabled={loadingMorePages}
                    onClick={() =>
                      void executeSearchPages({
                        startPage: searchNextStartPage,
                        append: true,
                      })
                    }
                    className="min-h-[40px] inline-flex items-center gap-2 px-5 py-2 rounded-full bg-[#242424] hover:bg-[#2f2f2f] border border-white/15 text-xs font-semibold text-white transition-colors disabled:opacity-50"
                  >
                    {loadingMorePages ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-[#1DB954]" />
                    ) : (
                      <Plus className="w-3.5 h-3.5 text-[#1DB954]" />
                    )}
                    <span>{loadingMorePages ? 'Loading Next Page...' : 'Load Next Page'}</span>
                  </button>
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}

      {/* TAB 3: Statistics & Logs */}
      {activeTab === 'stats' ? (
        <div className="space-y-6">
          {statistics ? (
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
              <div className="rounded-xl bg-[#181818] border border-white/10 p-4">
                <p className="text-xs text-zinc-400">Active Sources</p>
                <p className="mt-1 font-display text-2xl font-bold text-white font-mono-tabular">
                  {statistics.enabledSources} / {statistics.totalSources}
                </p>
              </div>
              <div className="rounded-xl bg-[#181818] border border-white/10 p-4">
                <p className="text-xs text-zinc-400">Scraper Jobs</p>
                <p className="mt-1 font-display text-2xl font-bold text-white font-mono-tabular">
                  {statistics.completedJobs}{' '}
                  <span className="text-xs font-normal text-zinc-400">
                    ({statistics.failedJobs} failed)
                  </span>
                </p>
              </div>
              <div className="rounded-xl bg-[#181818] border border-white/10 p-4">
                <p className="text-xs text-zinc-400">Extracted Records</p>
                <p className="mt-1 font-display text-2xl font-bold text-[#1DB954] font-mono-tabular">
                  {statistics.totalExtracted}
                </p>
              </div>
              <div className="rounded-xl bg-[#181818] border border-white/10 p-4">
                <p className="text-xs text-zinc-400">Confirmed Matches</p>
                <p className="mt-1 font-display text-2xl font-bold text-white font-mono-tabular">
                  {statistics.totalConfirmedMatches}{' '}
                  <span className="text-xs font-normal text-zinc-400">
                    ({statistics.totalPendingMatches} pending)
                  </span>
                </p>
              </div>
            </div>
          ) : null}

          <div className="rounded-2xl bg-[#181818] border border-white/10 p-4 sm:p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Database className="w-4 h-4 text-[#1DB954]" />
                <h2 className="font-display text-base font-bold text-white">
                  Connector Logs &amp; Jobs
                </h2>
              </div>

              <div className="flex items-center gap-2">
                <select
                  aria-label="Select source for logs"
                  value={selectedLogSourceId}
                  onChange={(e) => setSelectedLogSourceId(e.target.value)}
                  className="px-3 py-1.5 rounded-lg bg-[#242424] border border-white/10 text-xs text-white"
                >
                  {sources.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => selectedLogSourceId && loadLogsForSource(selectedLogSourceId)}
                  className="p-2 rounded-lg bg-[#242424] hover:bg-[#2f2f2f] text-zinc-300"
                  aria-label="Refresh logs"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loadingLogs ? 'animate-spin' : ''}`} />
                </button>
              </div>
            </div>

            {logs.length === 0 ? (
              <p className="text-xs text-zinc-400 py-6 text-center">
                No logs recorded for this connector yet. Run a Test or Search first.
              </p>
            ) : (
              <div className="space-y-2 max-h-80 overflow-y-auto">
                {logs.map((log) => (
                  <div
                    key={log.id}
                    className="rounded-lg bg-[#242424] px-3 py-2 text-xs flex items-start justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <span
                        className={`inline-block px-1.5 py-0.5 rounded text-[10px] font-mono-tabular uppercase mr-2 ${
                          log.level === 'error'
                            ? 'bg-red-500/20 text-red-300'
                            : log.level === 'warn'
                              ? 'bg-amber-500/20 text-amber-300'
                              : 'bg-emerald-500/20 text-emerald-300'
                        }`}
                      >
                        {log.level}
                      </span>
                      <span className="font-mono-tabular text-zinc-400 mr-2">{log.event}</span>
                      <span className="text-zinc-200">{log.message}</span>
                    </div>
                    <span className="text-[11px] text-zinc-500 font-mono-tabular shrink-0">
                      {new Date(log.createdAt).toLocaleTimeString()}
                    </span>
                  </div>
                ))}
              </div>
            )}

            {jobs.length > 0 ? (
              <div className="pt-3 border-t border-white/10">
                <p className="text-xs font-semibold text-zinc-300 mb-2">Recent Jobs</p>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                  {jobs.slice(0, 6).map((j) => (
                    <div key={j.id} className="rounded-lg bg-black/30 p-2.5 text-[11px] font-mono-tabular">
                      <p className="text-white font-semibold">
                        {j.jobType.toUpperCase()} · {j.status}
                      </p>
                      <p className="text-zinc-400 truncate">
                        Query: {j.query || '-'} · {j.resultCount} items · {j.durationMs ?? 0}ms
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}
          </div>
        </div>
      ) : null}

      {/* TAB 4: JSON Configuration Guide */}
      {activeTab === 'docs' ? (
        <section className="rounded-2xl bg-[#181818] border border-white/10 p-5 sm:p-6 space-y-4 text-xs sm:text-sm text-zinc-300">
          <div className="flex items-center gap-2">
            <FileJson className="w-5 h-5 text-[#1DB954]" />
            <h2 className="font-display text-lg font-bold text-white">
              Adding New Connectors via JSON Configuration
            </h2>
          </div>
          <p>
            Every connector is defined declaratively in JSON and validated before activation. Strict audio-only mode (<code className="text-white">strictAudioOnly: true</code>) filters out non-audio links so only validated MP3 and audio files are extracted, while blocking private IP ranges and obeying <code className="text-white">robots.txt</code>.
          </p>
          <pre className="rounded-xl bg-black/60 border border-white/10 p-4 overflow-x-auto text-xs font-mono-tabular text-emerald-300">
{`{
  "id": "tamil_music_metadata",
  "name": "Authorized Tamil MP3 & Audio Source",
  "enabled": false,
  "version": "1.1.0",
  "baseUrl": "https://authorized-domain.example.com",
  "mode": "html",
  "strictAudioOnly": true,
  "audioFormats": ["mp3", "m4a", "aac", "ogg", "wav", "flac", "opus"],
  "search": {
    "method": "GET",
    "path": "/search",
    "queryParameter": "q",
    "pagination": { "type": "page", "param": "page", "startPage": 1, "maxPages": 1 }
  },
  "extraction": {
    "itemSelector": ".track-card",
    "title": ".song-title",
    "audioUrl": { "selector": "a[href$='.mp3'], audio source", "transform": "url" },
    "artist": ".singers",
    "album": ".album-name",
    "movie": ".movie-name",
    "musicDirector": ".music-director",
    "lyricist": ".lyricist",
    "releaseYear": { "selector": ".year", "transform": "year" },
    "artwork": { "selector": "img.cover", "attr": "src", "transform": "url" },
    "sourceReference": { "selector": "a.track-link", "attr": "href", "transform": "url" }
  },
  "timeoutMs": 8000,
  "retry": { "maxRetries": 2, "baseDelayMs": 400 },
  "cacheTtlMs": 300000,
  "rateLimit": { "requestsPerMinute": 15 },
  "respectRobotsTxt": true
}`}
          </pre>
        </section>
      ) : null}

      {/* Import JSON Modal */}
      {importModalOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-xs">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="scraper-import-title"
            className="w-full max-w-2xl rounded-2xl bg-zinc-900 border border-white/15 p-5 sm:p-6 shadow-2xl space-y-4 max-h-[90vh] flex flex-col"
          >
            <div className="flex items-center justify-between">
              <h2 id="scraper-import-title" className="font-display text-lg font-bold text-white">
                Import Scraper JSON Configurations
              </h2>
              <button
                type="button"
                onClick={() => setImportModalOpen(false)}
                className="p-1.5 rounded-lg text-zinc-400 hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <textarea
              aria-label="Scraper JSON configuration"
              value={configJsonText}
              onChange={(e) => {
                setConfigJsonText(e.target.value);
                setValidationPassed(false);
              }}
              rows={16}
              className="w-full flex-1 font-mono-tabular text-xs rounded-xl bg-zinc-950 border border-white/10 p-3.5 text-emerald-200 focus:outline-none focus:border-[#1DB954]"
            />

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

            <div className="flex flex-wrap items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => void handleValidateConfig()}
                className="px-4 py-2 rounded-lg bg-white/10 hover:bg-white/15 text-xs font-semibold text-white"
              >
                Validate JSON
              </button>
              <button
                type="button"
                onClick={() => setImportModalOpen(false)}
                className="px-4 py-2 rounded-lg text-xs font-medium text-zinc-300 hover:text-white"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={savingConfig}
                onClick={() => void handleSaveConfig()}
                className="px-5 py-2 rounded-lg bg-[#1DB954] hover:bg-[#1ED760] text-black text-xs font-bold disabled:opacity-50"
              >
                {savingConfig ? 'Importing...' : 'Import Configurations'}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
