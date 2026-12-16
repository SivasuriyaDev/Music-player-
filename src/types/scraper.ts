export type ScraperMode = 'html' | 'json';

export type ScraperSourceStatus = 'active' | 'disabled' | 'error' | 'draft';

export type SelectorTransform = 'trim' | 'year' | 'url' | 'number';

export interface SelectorRuleObject {
  selector: string;
  attr?: string;
  regex?: string;
  transform?: SelectorTransform;
  joinWith?: string;
}

export type SelectorRule = string | SelectorRuleObject;

export interface PaginationConfig {
  type: 'none' | 'page' | 'offset' | 'next-link';
  param?: string;
  startPage?: number;
  pageSizeParam?: string;
  pageSize?: number;
  maxPages?: number;
  nextPageSelector?: string;
}

export interface ScraperSearchConfig {
  method: 'GET' | 'POST';
  path: string;
  queryParameter?: string;
  extraParams?: Record<string, string>;
  bodyTemplate?: Record<string, unknown>;
  pagination?: PaginationConfig;
}

export interface DetailCrawlConfig {
  linkSelector: string;
  maxPages?: number;
  pageAlbumSelector?: SelectorRule;
  pageMovieSelector?: SelectorRule;
  pageMusicDirectorSelector?: SelectorRule;
  pageReleaseYearSelector?: SelectorRule;
  pageArtworkSelector?: SelectorRule;
}

export interface ScraperExtractionConfig {
  itemSelector?: string;
  itemsPath?: string;
  title: SelectorRule;
  audioUrl?: SelectorRule;
  artist?: SelectorRule;
  album?: SelectorRule;
  movie?: SelectorRule;
  musicDirector?: SelectorRule;
  lyricist?: SelectorRule;
  releaseYear?: SelectorRule;
  artwork?: SelectorRule;
  sourceReference?: SelectorRule;
  detailCrawl?: DetailCrawlConfig;
}

export interface ScraperConfig {
  id: string;
  name: string;
  enabled: boolean;
  status?: ScraperSourceStatus;
  version: string;
  baseUrl: string;
  mode: ScraperMode;
  strictAudioOnly?: boolean;
  audioFormats?: string[];
  headers?: Record<string, string>;
  search: ScraperSearchConfig;
  extraction: ScraperExtractionConfig;
  timeoutMs: number;
  retry: {
    maxRetries: number;
    baseDelayMs: number;
  };
  cacheTtlMs: number;
  rateLimit: {
    requestsPerMinute: number;
  };
  respectRobotsTxt: boolean;
  notes?: string;
}

export type AudioVerifyStatus =
  | 'verified'
  | 'unreachable'
  | 'invalid_content'
  | 'robots_blocked'
  | 'preview_rejected'
  | 'unsafe_url'
  | 'unverified';

export interface AudioLinkVerificationResult {
  url: string;
  finalUrl: string | null;
  verified: boolean;
  status: AudioVerifyStatus;
  httpStatus: number | null;
  contentType: string | null;
  contentLength: number | null;
  fileSizeLabel: string | null;
  detectedFormat: string | null;
  reason: string;
  checkedAt: string;
}

export interface NormalizedMetadata {
  title: string;
  audioUrl: string | null;
  audioFormat: string | null;
  audioVerified?: boolean;
  audioVerifyStatus?: AudioVerifyStatus | null;
  audioVerifyReason?: string | null;
  audioContentType?: string | null;
  audioFileSize?: number | null;
  audioFileSizeLabel?: string | null;
  audioCheckedAt?: string | null;
  artist: string | null;
  album: string | null;
  movie: string | null;
  musicDirector: string | null;
  lyricist: string | null;
  releaseYear: number | null;
  artwork: string | null;
  source: string;
  sourceReference: string | null;
}

export interface ScraperSourceSummary {
  id: string;
  slug: string;
  name: string;
  baseUrl: string;
  status: ScraperSourceStatus;
  enabled: boolean;
  version: string;
  mode: ScraperMode;
  lastTestedAt: string | null;
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
  config: ScraperConfig;
}

export interface ScraperJobRecord {
  id: string;
  sourceId: string;
  jobType: 'test' | 'search' | 'connectivity';
  query: string | null;
  status: 'queued' | 'running' | 'completed' | 'failed';
  resultCount: number;
  durationMs: number | null;
  errorMessage: string | null;
  createdAt: string;
  completedAt: string | null;
}

export interface ScraperLogRecord {
  id: string;
  sourceId: string;
  jobId: string | null;
  level: 'info' | 'warn' | 'error';
  event: string;
  message: string;
  details: Record<string, unknown> | null;
  createdAt: string;
}

export interface ExtractedMetadataRecord extends NormalizedMetadata {
  id: string;
  sourceId: string;
  jobId: string | null;
  query: string;
  normalizedKey: string;
  createdAt: string;
}

export type MatchPriorityTier = 1 | 2 | 3 | 4 | 5;

export interface SongMatchCandidate {
  matchId?: string;
  extractedId?: string;
  playlistId: string;
  playlistName: string;
  songId: string;
  songTitle: string;
  songArtist: string;
  songAlbum: string;
  priority: MatchPriorityTier;
  reason: string;
  confidence: number;
  needsConfirmation: boolean;
  status: 'pending_confirmation' | 'confirmed' | 'rejected';
}

export interface ScraperTestResult {
  ok: boolean;
  reachable: boolean;
  robotsAllowed: boolean;
  httpStatus: number | null;
  latencyMs: number;
  extractedCount: number;
  sampleResults: NormalizedMetadata[];
  error?: string;
  diagnostic?: string;
}

export interface ScraperStatistics {
  totalSources: number;
  enabledSources: number;
  totalJobs: number;
  completedJobs: number;
  failedJobs: number;
  totalExtracted: number;
  totalConfirmedMatches: number;
  totalPendingMatches: number;
  recentErrors: ScraperLogRecord[];
}
