import { DatabaseSync } from 'node:sqlite';
import { existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { DATA_DIR } from './config.js';

const existed = existsSync(join(DATA_DIR, 'app.db'));
export const db = new DatabaseSync(join(DATA_DIR, 'app.db'));

// ---------- safety copies: data/backups/ ----------
const SCHEMA = 3;
const BACKUPS = join(DATA_DIR, 'backups');
const copyTo = (name) => { mkdirSync(BACKUPS, { recursive: true }); const f = join(BACKUPS, name); if (!existsSync(f)) db.exec(`VACUUM INTO '${f.replace(/'/g, "''")}'`); };
const from = existed ? db.prepare('PRAGMA user_version').get().user_version || 1 : SCHEMA;
if (from < SCHEMA) copyTo(`before-upgrade-v${from}-to-v${SCHEMA}.db`); // kept for good
if (existed) {
  copyTo(`daily-${new Date().toISOString().slice(0, 10)}.db`);
  for (const f of readdirSync(BACKUPS).filter((x) => /^daily-.*\.db$/.test(x)).sort().slice(0, -7)) rmSync(join(BACKUPS, f));
}
db.exec(`
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS projects(
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, brief TEXT NOT NULL, lang TEXT NOT NULL DEFAULT 'th',
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS stages(
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE, n INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'not_started', scope TEXT NOT NULL DEFAULT '{}', settings TEXT NOT NULL DEFAULT '{}',
  topics TEXT NOT NULL DEFAULT '[]', plan TEXT, conclusion TEXT NOT NULL DEFAULT '', next_scope TEXT NOT NULL DEFAULT '',
  confirmed_at TEXT, review TEXT NOT NULL DEFAULT '[]', PRIMARY KEY(project_id, n));
CREATE TABLE IF NOT EXISTS runs(
  id INTEGER PRIMARY KEY, project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE, n INTEGER NOT NULL,
  status TEXT NOT NULL, level TEXT NOT NULL, queries TEXT NOT NULL, log TEXT NOT NULL DEFAULT '[]',
  result TEXT, error TEXT, created_at TEXT NOT NULL, finished_at TEXT);
CREATE TABLE IF NOT EXISTS sources(
  id INTEGER PRIMARY KEY, project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  num INTEGER NOT NULL, key TEXT NOT NULL, data TEXT NOT NULL, content TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL,
  UNIQUE(project_id, num), UNIQUE(project_id, key));
CREATE TABLE IF NOT EXISTS run_sources(
  run_id INTEGER NOT NULL REFERENCES runs(id) ON DELETE CASCADE, source_id INTEGER NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
  assessment TEXT, excluded TEXT, PRIMARY KEY(run_id, source_id));
CREATE TABLE IF NOT EXISTS searches(
  id INTEGER PRIMARY KEY, project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE, run_id INTEGER, n INTEGER,
  provider TEXT, query TEXT, lang TEXT, round INTEGER, results INTEGER, error TEXT, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS assessments(
  id INTEGER PRIMARY KEY, project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE, n INTEGER NOT NULL,
  proposal TEXT NOT NULL, result TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS decisions(
  id INTEGER PRIMARY KEY, project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE, n INTEGER,
  kind TEXT NOT NULL, choice TEXT NOT NULL, reason TEXT NOT NULL DEFAULT '', ai_stance TEXT, ai_advice TEXT, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS messages(
  id INTEGER PRIMARY KEY, project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE, n INTEGER NOT NULL,
  role TEXT NOT NULL, content TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS evaluations(
  id INTEGER PRIMARY KEY, project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE, result TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS usage(provider TEXT NOT NULL, period TEXT NOT NULL, used REAL NOT NULL DEFAULT 0, blocked TEXT, PRIMARY KEY(provider, period));
CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS api_cache(key TEXT PRIMARY KEY, value TEXT NOT NULL, created_at TEXT NOT NULL);
`);
// Upgrades only ever add columns; nothing is dropped or rewritten.
function addColumn(table, name, type) {
  if (!db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === name)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${type}`);
}
addColumn('stages', 'active_run', 'INTEGER');
addColumn('runs', 'mode', "TEXT NOT NULL DEFAULT 'new'");
addColumn('runs', 'focus', "TEXT NOT NULL DEFAULT ''");
addColumn('runs', 'base_run', 'INTEGER');
addColumn('stages', 'draft', "TEXT NOT NULL DEFAULT ''"); // conclusion as changed in the conversation, until it is accepted
addColumn('messages', 'meta', "TEXT NOT NULL DEFAULT ''"); // {stance, search, conclusion} of an AI reply
db.exec(`PRAGMA user_version = ${SCHEMA}`);
db.prepare('DELETE FROM api_cache WHERE created_at < ?').run(new Date(Date.now() - 7 * 86400_000).toISOString());
// Work that was running when the process stopped cannot continue by itself.
db.exec(`UPDATE runs SET status='interrupted', error='interrupted' WHERE status='running'`);

const cache = new Map();
const stmt = (sql) => cache.get(sql) || (cache.set(sql, db.prepare(sql)), cache.get(sql));
export const all = (sql, ...a) => stmt(sql).all(...a);
export const get = (sql, ...a) => stmt(sql).get(...a);
export const run = (sql, ...a) => stmt(sql).run(...a);
export const now = () => new Date().toISOString();
export function tx(fn) {
  db.exec('BEGIN');
  try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; }
}
export const getSetting = (k, d) => { const r = get('SELECT value FROM settings WHERE key=?', k); return r ? JSON.parse(r.value) : d; };
export const setSetting = (k, v) => run('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', k, JSON.stringify(v));
