import fs from 'fs';
import path from 'path';
import { DatabaseSync } from 'node:sqlite';
import { runMigrations } from './migrations.ts';

let singletonDb: DatabaseSync | null = null;

export function resolveDatabasePath(): string {
  const configured = process.env.SCRAPER_DB_PATH?.trim();
  if (configured === ':memory:') return ':memory:';
  const target = configured || path.join(process.cwd(), 'data', 'isaistream.db');
  return path.resolve(target);
}

export function createDatabase(dbPath = resolveDatabasePath()): DatabaseSync {
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }
  const db = new DatabaseSync(dbPath);
  if (dbPath !== ':memory:') {
    db.exec('PRAGMA busy_timeout = 5000;');
    db.exec('PRAGMA journal_mode = WAL;');
  }
  db.exec('PRAGMA foreign_keys = ON;');
  runMigrations(db);
  return db;
}

export function getDatabase(): DatabaseSync {
  if (!singletonDb) {
    singletonDb = createDatabase();
  }
  return singletonDb;
}

export function closeDatabase(): void {
  if (singletonDb) {
    singletonDb.close();
    singletonDb = null;
  }
}
