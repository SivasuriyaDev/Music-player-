import type { DatabaseSync } from 'node:sqlite';

export interface Migration {
  id: string;
  description: string;
  sql: string;
}

export const SCRAPER_MIGRATIONS: Migration[] = [
  {
    id: '001_initial_scraper_schema',
    description:
      'Create ScraperSources, ScraperConfigurations, ScraperJobs, ScraperLogs, ExtractedMetadata, SongMatches, and admin_auth tables with indexes and constraints',
    sql: `
      CREATE TABLE IF NOT EXISTS schema_migrations (
        id TEXT PRIMARY KEY,
        description TEXT NOT NULL,
        applied_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS scraper_sources (
        id TEXT PRIMARY KEY,
        slug TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        base_url TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'disabled' CHECK (status IN ('active', 'disabled', 'error', 'draft')),
        enabled INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0, 1)),
        active_config_id TEXT,
        last_tested_at TEXT,
        last_error TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_scraper_sources_slug ON scraper_sources (slug);
      CREATE INDEX IF NOT EXISTS idx_scraper_sources_enabled ON scraper_sources (enabled, status);

      CREATE TABLE IF NOT EXISTS scraper_configurations (
        id TEXT PRIMARY KEY,
        source_id TEXT NOT NULL REFERENCES scraper_sources(id) ON DELETE CASCADE,
        version TEXT NOT NULL,
        config_json TEXT NOT NULL,
        is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_scraper_configs_source_active
        ON scraper_configurations (source_id, is_active, created_at DESC);

      CREATE TABLE IF NOT EXISTS scraper_jobs (
        id TEXT PRIMARY KEY,
        source_id TEXT NOT NULL REFERENCES scraper_sources(id) ON DELETE CASCADE,
        job_type TEXT NOT NULL CHECK (job_type IN ('test', 'search', 'connectivity')),
        query TEXT,
        status TEXT NOT NULL CHECK (status IN ('queued', 'running', 'completed', 'failed')),
        result_count INTEGER NOT NULL DEFAULT 0,
        duration_ms INTEGER,
        error_message TEXT,
        created_at TEXT NOT NULL,
        completed_at TEXT
      );

      CREATE INDEX IF NOT EXISTS idx_scraper_jobs_source_created
        ON scraper_jobs (source_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_scraper_jobs_status
        ON scraper_jobs (status);

      CREATE TABLE IF NOT EXISTS scraper_logs (
        id TEXT PRIMARY KEY,
        source_id TEXT NOT NULL REFERENCES scraper_sources(id) ON DELETE CASCADE,
        job_id TEXT REFERENCES scraper_jobs(id) ON DELETE SET NULL,
        level TEXT NOT NULL CHECK (level IN ('info', 'warn', 'error')),
        event TEXT NOT NULL,
        message TEXT NOT NULL,
        details_json TEXT,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_scraper_logs_source_created
        ON scraper_logs (source_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_scraper_logs_level_created
        ON scraper_logs (level, created_at DESC);

      CREATE TABLE IF NOT EXISTS extracted_metadata (
        id TEXT PRIMARY KEY,
        source_id TEXT NOT NULL REFERENCES scraper_sources(id) ON DELETE CASCADE,
        job_id TEXT REFERENCES scraper_jobs(id) ON DELETE SET NULL,
        query TEXT NOT NULL,
        title TEXT NOT NULL,
        artist TEXT,
        album TEXT,
        movie TEXT,
        music_director TEXT,
        lyricist TEXT,
        release_year INTEGER,
        artwork TEXT,
        source_name TEXT NOT NULL,
        source_reference TEXT,
        normalized_key TEXT NOT NULL,
        raw_json TEXT,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_extracted_metadata_source_created
        ON extracted_metadata (source_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_extracted_metadata_norm_key
        ON extracted_metadata (normalized_key);

      CREATE TABLE IF NOT EXISTS song_matches (
        id TEXT PRIMARY KEY,
        extracted_id TEXT NOT NULL REFERENCES extracted_metadata(id) ON DELETE CASCADE,
        playlist_id TEXT NOT NULL,
        playlist_song_id TEXT NOT NULL,
        playlist_song_title TEXT NOT NULL,
        match_priority INTEGER NOT NULL CHECK (match_priority BETWEEN 1 AND 5),
        match_reason TEXT NOT NULL,
        confidence_score REAL NOT NULL CHECK (confidence_score >= 0 AND confidence_score <= 1),
        status TEXT NOT NULL DEFAULT 'pending_confirmation' CHECK (status IN ('pending_confirmation', 'confirmed', 'rejected')),
        confirmed_at TEXT,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_song_matches_extracted_status
        ON song_matches (extracted_id, status);
      CREATE INDEX IF NOT EXISTS idx_song_matches_playlist
        ON song_matches (playlist_id, playlist_song_id);

      CREATE TABLE IF NOT EXISTS admin_auth (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        passcode_hash TEXT NOT NULL,
        salt TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `,
  },
  {
    id: '002_add_audio_url_to_extracted_metadata',
    description: 'Add audio_url and audio_format columns to extracted_metadata for strict MP3/audio-only extraction',
    sql: `
      ALTER TABLE extracted_metadata ADD COLUMN audio_url TEXT;
      ALTER TABLE extracted_metadata ADD COLUMN audio_format TEXT;
      CREATE INDEX IF NOT EXISTS idx_extracted_metadata_audio_format
        ON extracted_metadata (audio_format);
    `,
  },
  {
    id: '003_add_audio_verification_columns',
    description:
      'Add audio download link verification status, content-type, file size, and timestamp columns to extracted_metadata',
    sql: `
      ALTER TABLE extracted_metadata ADD COLUMN audio_verified INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE extracted_metadata ADD COLUMN audio_verify_status TEXT;
      ALTER TABLE extracted_metadata ADD COLUMN audio_verify_reason TEXT;
      ALTER TABLE extracted_metadata ADD COLUMN audio_content_type TEXT;
      ALTER TABLE extracted_metadata ADD COLUMN audio_file_size INTEGER;
      ALTER TABLE extracted_metadata ADD COLUMN audio_checked_at TEXT;
      CREATE INDEX IF NOT EXISTS idx_extracted_metadata_audio_verified
        ON extracted_metadata (audio_verified, created_at DESC);
    `,
  },
];

export function runMigrations(db: DatabaseSync): string[] {
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      id TEXT PRIMARY KEY,
      description TEXT NOT NULL,
      applied_at TEXT NOT NULL
    );
  `);

  const appliedRows = db.prepare('SELECT id FROM schema_migrations').all() as Array<{ id: string }>;
  const applied = new Set(appliedRows.map((r) => r.id));
  const newlyApplied: string[] = [];

  for (const migration of SCRAPER_MIGRATIONS) {
    if (applied.has(migration.id)) continue;
    db.exec('BEGIN;');
    try {
      db.exec(migration.sql);
      db.prepare(
        'INSERT INTO schema_migrations (id, description, applied_at) VALUES (?, ?, ?)'
      ).run(migration.id, migration.description, new Date().toISOString());
      db.exec('COMMIT;');
      newlyApplied.push(migration.id);
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }
  }

  return newlyApplied;
}
