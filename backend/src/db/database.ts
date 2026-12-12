import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Resolve <repo>/backend/data/csms.db regardless of cwd
const DATA_DIR = path.resolve(__dirname, '../../data');
export const DB_PATH = path.join(DATA_DIR, 'csms.db');
const SCHEMA_PATH = path.join(__dirname, 'schema.sql');

fs.mkdirSync(DATA_DIR, { recursive: true });

export const db: Database.Database = new Database(DB_PATH);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

let initialized = false;

export function initDatabase(): Database.Database {
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');

  if (!initialized) {
    const schemaSql = fs.readFileSync(SCHEMA_PATH, 'utf8');
    db.exec(schemaSql);

    // Safe additive column migrations for existing local SQLite databases
    const cols = db
      .prepare('PRAGMA table_info(charging_sessions)')
      .all() as Array<{ name: string }>;
    const existingNames = new Set(cols.map((c) => c.name));
    if (!existingNames.has('voltage_v')) {
      db.exec('ALTER TABLE charging_sessions ADD COLUMN voltage_v REAL;');
    }
    if (!existingNames.has('current_a')) {
      db.exec('ALTER TABLE charging_sessions ADD COLUMN current_a REAL;');
    }
    if (!existingNames.has('last_meter_at')) {
      db.exec('ALTER TABLE charging_sessions ADD COLUMN last_meter_at TEXT;');
    }

    initialized = true;
  }

  return db;
}
