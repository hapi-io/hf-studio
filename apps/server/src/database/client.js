import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import * as schema from '../../../../database/schema/index.js';
import { ENV, WORKSPACE_ROOT } from '../config/env.js';
import { ensureStorageDirectories } from '../storage/paths.js';

const MIGRATIONS_DIR = path.join(WORKSPACE_ROOT, 'database', 'migrations');

let sqliteInstance = null;
let drizzleInstance = null;
let initialized = false;

export function getDatabase() {
  if (!sqliteInstance || !drizzleInstance) {
    ensureStorageDirectories();
    fs.mkdirSync(path.dirname(ENV.DB_PATH), { recursive: true });

    sqliteInstance = new Database(ENV.DB_PATH);
    sqliteInstance.pragma('journal_mode = WAL');
    sqliteInstance.pragma('foreign_keys = ON');
    sqliteInstance.pragma('busy_timeout = 5000');
    sqliteInstance.pragma('temp_store = MEMORY');
    sqliteInstance.pragma('cache_size = -16000');

    drizzleInstance = drizzle(sqliteInstance, { schema });
  }

  if (!initialized) {
    migrate(drizzleInstance, { migrationsFolder: MIGRATIONS_DIR });
    initialized = true;
  }

  return {
    sqlite: sqliteInstance,
    db: drizzleInstance,
  };
}

export function getDatabaseDiagnostics() {
  try {
    const { sqlite } = getDatabase();
    const versionRow = sqlite.prepare('SELECT sqlite_version() AS version').get();
    const journalMode = sqlite.pragma('journal_mode', { simple: true });
    const busyTimeout = sqlite.pragma('busy_timeout', { simple: true });
    const tablesRow = sqlite
      .prepare(
        "SELECT COUNT(*) AS count FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name != '__drizzle_migrations'",
      )
      .get();

    let appliedMigrations = 0;
    const migrationsTable = sqlite
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = '__drizzle_migrations'")
      .get();

    if (migrationsTable) {
      const migRow = sqlite
        .prepare('SELECT COUNT(*) AS count FROM "__drizzle_migrations"')
        .get();
      appliedMigrations = migRow?.count ?? 0;
    }

    const docRow = sqlite.prepare('SELECT COUNT(*) AS count FROM documents').get();

    return {
      connected: true,
      sqliteVersion: versionRow?.version ?? null,
      journalMode: typeof journalMode === 'string' ? journalMode : null,
      busyTimeout: Number.isFinite(Number(busyTimeout)) ? Number(busyTimeout) : null,
      appliedMigrations,
      tableCount: tablesRow?.count ?? 0,
      documentCount: docRow?.count ?? 0,
    };
  } catch {
    return {
      connected: false,
      sqliteVersion: null,
      journalMode: null,
      busyTimeout: null,
      appliedMigrations: 0,
      tableCount: 0,
      documentCount: 0,
    };
  }
}

export function closeDatabase() {
  if (sqliteInstance) {
    try {
      sqliteInstance.pragma('wal_checkpoint(PASSIVE)');
    } catch {
      // Ignore checkpoint errors when closing read-only or shutting down
    }
    sqliteInstance.close();
    sqliteInstance = null;
    drizzleInstance = null;
    initialized = false;
  }
}
