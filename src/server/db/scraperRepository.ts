import crypto from 'crypto';
import type { DatabaseSync } from 'node:sqlite';
import type {
  ExtractedMetadataRecord,
  NormalizedMetadata,
  ScraperConfig,
  ScraperJobRecord,
  ScraperLogRecord,
  ScraperSourceStatus,
  ScraperSourceSummary,
  ScraperStatistics,
  SongMatchCandidate,
} from '../../types/scraper';
import { DEFAULT_SCRAPER_CONFIGS } from './seedDefaults';

export class ScraperRepository {
  constructor(private readonly db: DatabaseSync) {}

  seedDefaultsIfEmpty(): void {
    const row = this.db.prepare('SELECT COUNT(*) as cnt FROM scraper_sources').get() as {
      cnt: number;
    };
    if (row.cnt === 0) {
      for (const cfg of DEFAULT_SCRAPER_CONFIGS) {
        this.upsertSource(cfg);
      }
      return;
    }

    // Upgrade pre-existing built-in seed connectors that were created prior to strict audio-only mode
    for (const cfg of DEFAULT_SCRAPER_CONFIGS) {
      const existing = this.getSourceByIdOrSlug(cfg.id);
      if (existing && existing.config.strictAudioOnly === undefined) {
        this.upsertSource({
          ...cfg,
          enabled: existing.id === 'musicbrainz_tamil_metadata' ? false : existing.enabled,
        });
      }
    }
  }

  listSources(): ScraperSourceSummary[] {
    const rows = this.db
      .prepare(
        `SELECT s.*, c.config_json, c.version
         FROM scraper_sources s
         LEFT JOIN scraper_configurations c ON c.id = s.active_config_id
         ORDER BY s.enabled DESC, s.name ASC`
      )
      .all() as Array<{
      id: string;
      slug: string;
      name: string;
      base_url: string;
      status: ScraperSourceStatus;
      enabled: number;
      active_config_id: string | null;
      last_tested_at: string | null;
      last_error: string | null;
      created_at: string;
      updated_at: string;
      config_json: string | null;
      version: string | null;
    }>;

    return rows.map((r) => {
      const parsedConfig = r.config_json
        ? (JSON.parse(r.config_json) as ScraperConfig)
        : ({} as ScraperConfig);
      return {
        id: r.id,
        slug: r.slug,
        name: r.name,
        baseUrl: r.base_url,
        status: r.status,
        enabled: r.enabled === 1,
        version: r.version ?? parsedConfig.version ?? '1.0.0',
        mode: parsedConfig.mode ?? 'json',
        lastTestedAt: r.last_tested_at,
        lastError: r.last_error,
        createdAt: r.created_at,
        updatedAt: r.updated_at,
        config: parsedConfig,
      };
    });
  }

  getSourceByIdOrSlug(idOrSlug: string): ScraperSourceSummary | null {
    const row = this.db
      .prepare(
        `SELECT s.*, c.config_json, c.version
         FROM scraper_sources s
         LEFT JOIN scraper_configurations c ON c.id = s.active_config_id
         WHERE s.id = ? OR s.slug = ?
         LIMIT 1`
      )
      .get(idOrSlug, idOrSlug) as
      | {
          id: string;
          slug: string;
          name: string;
          base_url: string;
          status: ScraperSourceStatus;
          enabled: number;
          active_config_id: string | null;
          last_tested_at: string | null;
          last_error: string | null;
          created_at: string;
          updated_at: string;
          config_json: string | null;
          version: string | null;
        }
      | undefined;

    if (!row) return null;
    const parsedConfig = row.config_json
      ? (JSON.parse(row.config_json) as ScraperConfig)
      : ({} as ScraperConfig);

    return {
      id: row.id,
      slug: row.slug,
      name: row.name,
      baseUrl: row.base_url,
      status: row.status,
      enabled: row.enabled === 1,
      version: row.version ?? parsedConfig.version ?? '1.0.0',
      mode: parsedConfig.mode ?? 'json',
      lastTestedAt: row.last_tested_at,
      lastError: row.last_error,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      config: parsedConfig,
    };
  }

  upsertSource(config: ScraperConfig): ScraperSourceSummary {
    const now = new Date().toISOString();
    const existing = this.getSourceByIdOrSlug(config.id);
    const sourceId = existing ? existing.id : config.id;
    const configId = `cfg_${crypto.randomUUID()}`;
    const status: ScraperSourceStatus = config.enabled
      ? config.status === 'error'
        ? 'error'
        : 'active'
      : 'disabled';

    const normalizedConfig: ScraperConfig = {
      ...config,
      id: sourceId,
      status,
    };

    this.db.exec('BEGIN;');
    try {
      if (existing) {
        this.db
          .prepare(
            `UPDATE scraper_sources
             SET name = ?, base_url = ?, status = ?, enabled = ?, updated_at = ?
             WHERE id = ?`
          )
          .run(
            normalizedConfig.name,
            normalizedConfig.baseUrl,
            status,
            normalizedConfig.enabled ? 1 : 0,
            now,
            sourceId
          );

        this.db
          .prepare('UPDATE scraper_configurations SET is_active = 0 WHERE source_id = ?')
          .run(sourceId);
      } else {
        this.db
          .prepare(
            `INSERT INTO scraper_sources
             (id, slug, name, base_url, status, enabled, active_config_id, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            sourceId,
            normalizedConfig.id,
            normalizedConfig.name,
            normalizedConfig.baseUrl,
            status,
            normalizedConfig.enabled ? 1 : 0,
            configId,
            now,
            now
          );
      }

      this.db
        .prepare(
          `INSERT INTO scraper_configurations
           (id, source_id, version, config_json, is_active, created_at)
           VALUES (?, ?, ?, ?, 1, ?)`
        )
        .run(
          configId,
          sourceId,
          normalizedConfig.version,
          JSON.stringify(normalizedConfig),
          now
        );

      this.db
        .prepare('UPDATE scraper_sources SET active_config_id = ?, updated_at = ? WHERE id = ?')
        .run(configId, now, sourceId);

      this.db.exec('COMMIT;');
    } catch (err) {
      this.db.exec('ROLLBACK;');
      throw err;
    }

    return this.getSourceByIdOrSlug(sourceId)!;
  }

  deleteSource(idOrSlug: string): boolean {
    const existing = this.getSourceByIdOrSlug(idOrSlug);
    if (!existing) return false;
    const res = this.db.prepare('DELETE FROM scraper_sources WHERE id = ?').run(existing.id);
    return Number(res.changes) > 0;
  }

  updateSourceHealth(
    sourceId: string,
    params: { testedAt?: string; status?: ScraperSourceStatus; lastError?: string | null }
  ): void {
    const now = new Date().toISOString();
    const current = this.getSourceByIdOrSlug(sourceId);
    if (!current) return;
    this.db
      .prepare(
        `UPDATE scraper_sources
         SET last_tested_at = ?, status = ?, last_error = ?, updated_at = ?
         WHERE id = ?`
      )
      .run(
        params.testedAt ?? current.lastTestedAt,
        params.status ?? current.status,
        params.lastError === undefined ? current.lastError : params.lastError,
        now,
        sourceId
      );
  }

  createJob(params: {
    sourceId: string;
    jobType: 'test' | 'search' | 'connectivity';
    query?: string | null;
  }): ScraperJobRecord {
    const id = `job_${crypto.randomUUID()}`;
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO scraper_jobs
         (id, source_id, job_type, query, status, result_count, created_at)
         VALUES (?, ?, ?, ?, 'running', 0, ?)`
      )
      .run(id, params.sourceId, params.jobType, params.query ?? null, now);

    return {
      id,
      sourceId: params.sourceId,
      jobType: params.jobType,
      query: params.query ?? null,
      status: 'running',
      resultCount: 0,
      durationMs: null,
      errorMessage: null,
      createdAt: now,
      completedAt: null,
    };
  }

  completeJob(
    jobId: string,
    params: { status: 'completed' | 'failed'; resultCount: number; durationMs: number; errorMessage?: string | null }
  ): void {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `UPDATE scraper_jobs
         SET status = ?, result_count = ?, duration_ms = ?, error_message = ?, completed_at = ?
         WHERE id = ?`
      )
      .run(
        params.status,
        params.resultCount,
        Math.max(0, Math.round(params.durationMs)),
        params.errorMessage ?? null,
        now,
        jobId
      );
  }

  addLog(params: {
    sourceId: string;
    jobId?: string | null;
    level: 'info' | 'warn' | 'error';
    event: string;
    message: string;
    details?: Record<string, unknown> | null;
  }): ScraperLogRecord {
    const id = `log_${crypto.randomUUID()}`;
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO scraper_logs
         (id, source_id, job_id, level, event, message, details_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        params.sourceId,
        params.jobId ?? null,
        params.level,
        params.event,
        params.message,
        params.details ? JSON.stringify(params.details) : null,
        now
      );

    return {
      id,
      sourceId: params.sourceId,
      jobId: params.jobId ?? null,
      level: params.level,
      event: params.event,
      message: params.message,
      details: params.details ?? null,
      createdAt: now,
    };
  }

  getLogsForSource(sourceId: string, limit = 50): ScraperLogRecord[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM scraper_logs
         WHERE source_id = ?
         ORDER BY created_at DESC
         LIMIT ?`
      )
      .all(sourceId, Math.min(200, Math.max(1, limit))) as Array<{
      id: string;
      source_id: string;
      job_id: string | null;
      level: 'info' | 'warn' | 'error';
      event: string;
      message: string;
      details_json: string | null;
      created_at: string;
    }>;

    return rows.map((r) => ({
      id: r.id,
      sourceId: r.source_id,
      jobId: r.job_id,
      level: r.level,
      event: r.event,
      message: r.message,
      details: r.details_json ? (JSON.parse(r.details_json) as Record<string, unknown>) : null,
      createdAt: r.created_at,
    }));
  }

  getJobsForSource(sourceId: string, limit = 25): ScraperJobRecord[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM scraper_jobs
         WHERE source_id = ?
         ORDER BY created_at DESC
         LIMIT ?`
      )
      .all(sourceId, Math.min(100, Math.max(1, limit))) as Array<{
      id: string;
      source_id: string;
      job_type: 'test' | 'search' | 'connectivity';
      query: string | null;
      status: 'queued' | 'running' | 'completed' | 'failed';
      result_count: number;
      duration_ms: number | null;
      error_message: string | null;
      created_at: string;
      completed_at: string | null;
    }>;

    return rows.map((r) => ({
      id: r.id,
      sourceId: r.source_id,
      jobType: r.job_type,
      query: r.query,
      status: r.status,
      resultCount: r.result_count,
      durationMs: r.duration_ms,
      errorMessage: r.error_message,
      createdAt: r.created_at,
      completedAt: r.completed_at,
    }));
  }

  saveExtractedMetadata(params: {
    sourceId: string;
    jobId: string | null;
    query: string;
    items: Array<{ normalized: NormalizedMetadata; normalizedKey: string }>;
  }): ExtractedMetadataRecord[] {
    const now = new Date().toISOString();
    const stmt = this.db.prepare(
      `INSERT INTO extracted_metadata
       (id, source_id, job_id, query, title, audio_url, audio_format, artist, album, movie, music_director, lyricist, release_year, artwork, source_name, source_reference, normalized_key, raw_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );

    const saved: ExtractedMetadataRecord[] = [];
    this.db.exec('BEGIN;');
    try {
      for (const entry of params.items) {
        const id = `ext_${crypto.randomUUID()}`;
        const n = entry.normalized;
        stmt.run(
          id,
          params.sourceId,
          params.jobId,
          params.query,
          n.title,
          n.audioUrl,
          n.audioFormat,
          n.artist,
          n.album,
          n.movie,
          n.musicDirector,
          n.lyricist,
          n.releaseYear,
          n.artwork,
          n.source,
          n.sourceReference,
          entry.normalizedKey,
          JSON.stringify(n),
          now
        );
        saved.push({
          ...n,
          id,
          sourceId: params.sourceId,
          jobId: params.jobId,
          query: params.query,
          normalizedKey: entry.normalizedKey,
          createdAt: now,
        });
      }
      this.db.exec('COMMIT;');
    } catch (err) {
      this.db.exec('ROLLBACK;');
      throw err;
    }

    return saved;
  }

  saveSongMatches(candidates: Array<SongMatchCandidate & { extractedId: string }>): SongMatchCandidate[] {
    const now = new Date().toISOString();
    const stmt = this.db.prepare(
      `INSERT INTO song_matches
       (id, extracted_id, playlist_id, playlist_song_id, playlist_song_title, match_priority, match_reason, confidence_score, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );

    const saved: SongMatchCandidate[] = [];
    this.db.exec('BEGIN;');
    try {
      for (const c of candidates) {
        const matchId = `m_${crypto.randomUUID()}`;
        stmt.run(
          matchId,
          c.extractedId,
          c.playlistId,
          c.songId,
          c.songTitle,
          c.priority,
          c.reason,
          c.confidence,
          c.status,
          now
        );
        saved.push({ ...c, matchId });
      }
      this.db.exec('COMMIT;');
    } catch (err) {
      this.db.exec('ROLLBACK;');
      throw err;
    }
    return saved;
  }

  updateSongMatchStatus(
    matchId: string,
    status: 'confirmed' | 'rejected'
  ): boolean {
    const now = status === 'confirmed' ? new Date().toISOString() : null;
    const res = this.db
      .prepare('UPDATE song_matches SET status = ?, confirmed_at = ? WHERE id = ?')
      .run(status, now, matchId);
    return Number(res.changes) > 0;
  }

  getStatistics(): ScraperStatistics {
    const srcCounts = this.db
      .prepare(
        `SELECT COUNT(*) as total, SUM(CASE WHEN enabled = 1 THEN 1 ELSE 0 END) as enabled_cnt FROM scraper_sources`
      )
      .get() as { total: number; enabled_cnt: number | null };

    const jobCounts = this.db
      .prepare(
        `SELECT
           COUNT(*) as total,
           SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) as completed_cnt,
           SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) as failed_cnt
         FROM scraper_jobs`
      )
      .get() as { total: number; completed_cnt: number | null; failed_cnt: number | null };

    const extCount = this.db
      .prepare('SELECT COUNT(*) as total FROM extracted_metadata')
      .get() as { total: number };

    const matchCounts = this.db
      .prepare(
        `SELECT
           SUM(CASE WHEN status = 'confirmed' THEN 1 ELSE 0 END) as confirmed_cnt,
           SUM(CASE WHEN status = 'pending_confirmation' THEN 1 ELSE 0 END) as pending_cnt
         FROM song_matches`
      )
      .get() as { confirmed_cnt: number | null; pending_cnt: number | null };

    const recentErrorsRows = this.db
      .prepare(
        `SELECT * FROM scraper_logs
         WHERE level = 'error'
         ORDER BY created_at DESC
         LIMIT 15`
      )
      .all() as Array<{
      id: string;
      source_id: string;
      job_id: string | null;
      level: 'info' | 'warn' | 'error';
      event: string;
      message: string;
      details_json: string | null;
      created_at: string;
    }>;

    return {
      totalSources: srcCounts.total ?? 0,
      enabledSources: srcCounts.enabled_cnt ?? 0,
      totalJobs: jobCounts.total ?? 0,
      completedJobs: jobCounts.completed_cnt ?? 0,
      failedJobs: jobCounts.failed_cnt ?? 0,
      totalExtracted: extCount.total ?? 0,
      totalConfirmedMatches: matchCounts.confirmed_cnt ?? 0,
      totalPendingMatches: matchCounts.pending_cnt ?? 0,
      recentErrors: recentErrorsRows.map((r) => ({
        id: r.id,
        sourceId: r.source_id,
        jobId: r.job_id,
        level: r.level,
        event: r.event,
        message: r.message,
        details: r.details_json ? (JSON.parse(r.details_json) as Record<string, unknown>) : null,
        createdAt: r.created_at,
      })),
    };
  }

  getAdminPasscodeRecord(): { passcodeHash: string; salt: string } | null {
    const row = this.db
      .prepare('SELECT passcode_hash, salt FROM admin_auth WHERE id = 1')
      .get() as { passcode_hash: string; salt: string } | undefined;
    if (!row) return null;
    return { passcodeHash: row.passcode_hash, salt: row.salt };
  }

  claimAdminPasscodeAtomically(passcodeHash: string, salt: string): boolean {
    const now = new Date().toISOString();
    const res = this.db
      .prepare(
        `INSERT OR IGNORE INTO admin_auth (id, passcode_hash, salt, created_at, updated_at)
         VALUES (1, ?, ?, ?, ?)`
      )
      .run(passcodeHash, salt, now, now);
    return Number(res.changes) > 0;
  }
}
