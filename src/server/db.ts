import Database from "better-sqlite3";
import path from "node:path";
import { DATA_DIR, ensureDirs } from "./paths";
import { seedDefaults, upgradeDefaults } from "./seed";
import { now, parseJSON } from "./util";

type DB = Database.Database;
const g = globalThis as unknown as { __scholaDb?: DB };

const MIGRATIONS: string[] = [
  `
  CREATE TABLE users (
    id TEXT PRIMARY KEY,
    email TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'member',
    created_at TEXT NOT NULL,
    last_login_at TEXT
  );
  CREATE TABLE sessions (
    token_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL
  );
  CREATE TABLE settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE schools (
    id TEXT PRIMARY KEY,
    short_name TEXT NOT NULL,
    name TEXT NOT NULL,
    tagline TEXT,
    about TEXT,
    audience TEXT,
    website TEXT,
    socials TEXT NOT NULL DEFAULT '{}',
    languages TEXT NOT NULL DEFAULT '["English"]',
    colors TEXT NOT NULL DEFAULT '{}',
    fonts TEXT NOT NULL DEFAULT '{}',
    brand_summary TEXT,
    voice_profile TEXT,
    drive_folder_id TEXT,
    drive_folder_url TEXT,
    last_sync_at TEXT,
    last_sync_status TEXT,
    sort INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT
  );
  CREATE TABLE assets (
    id TEXT PRIMARY KEY,
    school_id TEXT,
    kind TEXT NOT NULL,
    label TEXT,
    name TEXT NOT NULL,
    mime TEXT NOT NULL,
    size INTEGER NOT NULL,
    path TEXT NOT NULL,
    width INTEGER,
    height INTEGER,
    meta TEXT NOT NULL DEFAULT '{}',
    created_by TEXT,
    created_at TEXT NOT NULL
  );
  CREATE TABLE events (
    id TEXT PRIMARY KEY,
    school_id TEXT NOT NULL,
    title TEXT NOT NULL,
    starts_on TEXT,
    ends_on TEXT,
    time_text TEXT,
    location TEXT,
    purpose TEXT,
    description TEXT,
    audience TEXT,
    key_messages TEXT,
    highlight INTEGER NOT NULL DEFAULT 0,
    priority INTEGER NOT NULL DEFAULT 2,
    category TEXT,
    source TEXT NOT NULL DEFAULT 'manual',
    drive_folder_id TEXT,
    drive_url TEXT,
    drive_path TEXT,
    drive_doc_text TEXT,
    ai_summary TEXT,
    suggest_highlight INTEGER,
    suggest_reason TEXT,
    locked TEXT NOT NULL DEFAULT '[]',
    archived INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    synced_at TEXT
  );
  CREATE UNIQUE INDEX events_drive_folder ON events(drive_folder_id) WHERE drive_folder_id IS NOT NULL;
  CREATE INDEX events_school_date ON events(school_id, starts_on);
  CREATE TABLE media (
    id TEXT PRIMARY KEY,
    event_id TEXT REFERENCES events(id) ON DELETE CASCADE,
    school_id TEXT NOT NULL,
    source TEXT NOT NULL,
    drive_file_id TEXT,
    path TEXT,
    name TEXT NOT NULL,
    mime TEXT NOT NULL,
    kind TEXT NOT NULL,
    size INTEGER,
    width INTEGER,
    height INTEGER,
    duration_ms INTEGER,
    drive_url TEXT,
    drive_modified TEXT,
    analysis TEXT,
    analysis_meta TEXT,
    analyzed_at TEXT,
    removed INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );
  CREATE UNIQUE INDEX media_drive_file ON media(drive_file_id) WHERE drive_file_id IS NOT NULL;
  CREATE INDEX media_event ON media(event_id);
  CREATE TABLE instructions (
    id TEXT PRIMARY KEY,
    scope TEXT NOT NULL DEFAULT 'all',
    topic TEXT NOT NULL,
    title TEXT NOT NULL,
    content TEXT NOT NULL,
    enabled INTEGER NOT NULL DEFAULT 1,
    sort INTEGER NOT NULL DEFAULT 0,
    updated_by TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE playbooks (
    id TEXT PRIMARY KEY,
    media_type TEXT NOT NULL,
    scope TEXT NOT NULL DEFAULT 'all',
    title TEXT NOT NULL,
    content TEXT NOT NULL,
    enabled INTEGER NOT NULL DEFAULT 1,
    sort INTEGER NOT NULL DEFAULT 0,
    updated_by TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE reference_posts (
    id TEXT PRIMARY KEY,
    school_id TEXT NOT NULL,
    platform TEXT NOT NULL,
    media_type TEXT,
    caption TEXT NOT NULL,
    url TEXT,
    posted_at TEXT,
    metrics TEXT NOT NULL DEFAULT '{}',
    source TEXT NOT NULL DEFAULT 'manual',
    external_id TEXT,
    pinned INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );
  CREATE TABLE ideas (
    id TEXT PRIMARY KEY,
    school_id TEXT NOT NULL,
    event_id TEXT REFERENCES events(id) ON DELETE SET NULL,
    title TEXT NOT NULL,
    format TEXT NOT NULL,
    phase TEXT,
    platforms TEXT NOT NULL DEFAULT '[]',
    scheduled_on TEXT,
    scheduled_time TEXT,
    hook TEXT,
    concept TEXT,
    caption_angle TEXT,
    rationale TEXT,
    media_ids TEXT NOT NULL DEFAULT '[]',
    needs_production INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'scheduled',
    origin TEXT NOT NULL DEFAULT 'ai',
    batch_id TEXT,
    post_id TEXT,
    brief_id TEXT,
    created_by TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX ideas_school_date ON ideas(school_id, scheduled_on);
  CREATE TABLE posts (
    id TEXT PRIMARY KEY,
    school_id TEXT NOT NULL,
    event_id TEXT,
    idea_id TEXT,
    title TEXT NOT NULL,
    media_type TEXT NOT NULL,
    mode TEXT NOT NULL,
    platforms TEXT NOT NULL DEFAULT '[]',
    language TEXT,
    direction TEXT,
    media_ids TEXT NOT NULL DEFAULT '[]',
    copy TEXT NOT NULL DEFAULT '{}',
    status TEXT NOT NULL DEFAULT 'draft',
    stage TEXT,
    error TEXT,
    scheduled_on TEXT,
    scheduled_time TEXT,
    models TEXT NOT NULL DEFAULT '{}',
    created_by TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX posts_school ON posts(school_id, created_at);
  CREATE TABLE visuals (
    id TEXT PRIMARY KEY,
    post_id TEXT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
    idx INTEGER NOT NULL,
    kind TEXT NOT NULL,
    width INTEGER NOT NULL,
    height INTEGER NOT NULL,
    html TEXT,
    path TEXT,
    export_path TEXT,
    note TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX visuals_post ON visuals(post_id, idx);
  CREATE TABLE briefs (
    id TEXT PRIMARY KEY,
    school_id TEXT NOT NULL,
    event_id TEXT,
    idea_id TEXT,
    title TEXT NOT NULL,
    deliverable TEXT,
    specs TEXT NOT NULL DEFAULT '{}',
    wishes TEXT,
    media_ids TEXT NOT NULL DEFAULT '[]',
    content TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'draft',
    stage TEXT,
    error TEXT,
    deadline TEXT,
    models TEXT NOT NULL DEFAULT '{}',
    created_by TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE activity (
    id TEXT PRIMARY KEY,
    at TEXT NOT NULL,
    user_id TEXT,
    user_name TEXT,
    school_id TEXT,
    type TEXT NOT NULL,
    entity TEXT,
    entity_id TEXT,
    title TEXT NOT NULL,
    detail TEXT,
    meta TEXT NOT NULL DEFAULT '{}'
  );
  CREATE INDEX activity_at ON activity(at);
  CREATE TABLE jobs (
    id TEXT PRIMARY KEY,
    type TEXT NOT NULL,
    status TEXT NOT NULL,
    label TEXT,
    stage TEXT,
    progress REAL,
    result TEXT,
    error TEXT,
    school_id TEXT,
    entity_id TEXT,
    created_by TEXT,
    created_at TEXT NOT NULL,
    finished_at TEXT
  );
  CREATE TABLE chat_threads (
    id TEXT PRIMARY KEY,
    school_id TEXT,
    title TEXT NOT NULL,
    created_by TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE chat_messages (
    id TEXT PRIMARY KEY,
    thread_id TEXT NOT NULL REFERENCES chat_threads(id) ON DELETE CASCADE,
    role TEXT NOT NULL,
    content TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE TABLE ai_calls (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    at TEXT NOT NULL,
    task TEXT NOT NULL,
    provider TEXT NOT NULL,
    model TEXT NOT NULL,
    input_tokens INTEGER,
    output_tokens INTEGER,
    cached_tokens INTEGER,
    ms INTEGER,
    ok INTEGER NOT NULL DEFAULT 1,
    error TEXT
  );
  CREATE INDEX ai_calls_at ON ai_calls(at);
  `,
  // 2: richer school profiles, post examples with screenshots, language per idea and brief,
  // uploads in pieces, and the copy of each event in Google Drive.
  `
  ALTER TABLE schools ADD COLUMN name_local TEXT;
  ALTER TABLE schools ADD COLUMN facts TEXT;
  ALTER TABLE schools ADD COLUMN hashtags TEXT NOT NULL DEFAULT '[]';
  ALTER TABLE schools ADD COLUMN voice_updated_at TEXT;
  ALTER TABLE schools ADD COLUMN drive_folder_owned INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE assets ADD COLUMN sort INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE reference_posts ADD COLUMN image_path TEXT;
  ALTER TABLE reference_posts ADD COLUMN image_mime TEXT;
  ALTER TABLE reference_posts ADD COLUMN notes TEXT;
  ALTER TABLE reference_posts ADD COLUMN language TEXT;
  ALTER TABLE reference_posts ADD COLUMN status TEXT NOT NULL DEFAULT 'ready';
  ALTER TABLE reference_posts ADD COLUMN error TEXT;
  ALTER TABLE ideas ADD COLUMN language TEXT;
  ALTER TABLE briefs ADD COLUMN language TEXT;
  ALTER TABLE events ADD COLUMN drive_state TEXT;
  ALTER TABLE events ADD COLUMN drive_error TEXT;
  ALTER TABLE events ADD COLUMN drive_doc_id TEXT;
  ALTER TABLE events ADD COLUMN drive_synced_at TEXT;
  ALTER TABLE media ADD COLUMN drive_state TEXT;
  ALTER TABLE media ADD COLUMN drive_error TEXT;
  CREATE TABLE uploads (
    id TEXT PRIMARY KEY,
    event_id TEXT NOT NULL,
    school_id TEXT NOT NULL,
    name TEXT NOT NULL,
    mime TEXT NOT NULL,
    size INTEGER NOT NULL,
    received INTEGER NOT NULL DEFAULT 0,
    tmp_path TEXT NOT NULL,
    created_by TEXT,
    created_at TEXT NOT NULL
  );
  `,
  // 3: each school's Google Calendar, and the calendar entry of each event made here.
  `
  ALTER TABLE schools ADD COLUMN calendar_id TEXT;
  ALTER TABLE schools ADD COLUMN calendar_name TEXT;
  ALTER TABLE events ADD COLUMN calendar_id TEXT;
  ALTER TABLE events ADD COLUMN calendar_event_id TEXT;
  ALTER TABLE events ADD COLUMN calendar_url TEXT;
  ALTER TABLE events ADD COLUMN calendar_state TEXT;
  ALTER TABLE events ADD COLUMN calendar_error TEXT;
  `,
  // 4: where events are fetched from (calendars, newsletters), and what each event came from.
  `
  CREATE TABLE event_sources (
    id TEXT PRIMARY KEY,
    school_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    name TEXT NOT NULL,
    origin TEXT,
    address TEXT,
    calendar_id TEXT,
    options TEXT NOT NULL DEFAULT '{}',
    enabled INTEGER NOT NULL DEFAULT 1,
    last_run_at TEXT,
    last_status TEXT,
    last_error TEXT,
    last_mark TEXT,
    stats TEXT NOT NULL DEFAULT '{}',
    created_by TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX event_sources_school ON event_sources(school_id);
  CREATE TABLE event_source_skips (
    source_id TEXT NOT NULL,
    external_id TEXT NOT NULL,
    title TEXT,
    reason TEXT NOT NULL DEFAULT 'deleted',
    created_at TEXT NOT NULL,
    PRIMARY KEY (source_id, external_id)
  );
  ALTER TABLE events ADD COLUMN import_source_id TEXT;
  ALTER TABLE events ADD COLUMN external_id TEXT;
  ALTER TABLE events ADD COLUMN external_url TEXT;
  CREATE INDEX events_import ON events(import_source_id, external_id);
  `,
  // 5: photos uploaded for a school without an event (its photo library), and that library's Drive folder.
  `
  CREATE TABLE uploads_next (
    id TEXT PRIMARY KEY,
    event_id TEXT,
    school_id TEXT NOT NULL,
    name TEXT NOT NULL,
    mime TEXT NOT NULL,
    size INTEGER NOT NULL,
    received INTEGER NOT NULL DEFAULT 0,
    tmp_path TEXT NOT NULL,
    created_by TEXT,
    created_at TEXT NOT NULL
  );
  INSERT INTO uploads_next SELECT id, event_id, school_id, name, mime, size, received, tmp_path, created_by, created_at FROM uploads;
  DROP TABLE uploads;
  ALTER TABLE uploads_next RENAME TO uploads;
  ALTER TABLE schools ADD COLUMN drive_library_id TEXT;
  `,
  // 6: visuals keep the layout they were drawn from, so they can be re-drawn in other sizes; events
  // can be marked as sponsored (paid promotion), the only ones that get carousels.
  `
  ALTER TABLE visuals ADD COLUMN spec TEXT;
  ALTER TABLE events ADD COLUMN sponsored INTEGER NOT NULL DEFAULT 0;
  `,
  // 7: graphic posts, designed with no photo.
  `
  ALTER TABLE posts ADD COLUMN graphic INTEGER NOT NULL DEFAULT 0;
  `,
];

/** Which columns hold JSON and which hold booleans, per table. */
const SPEC: Record<string, { json?: string[]; bool?: string[] }> = {
  users: {},
  schools: { json: ["socials", "languages", "colors", "fonts", "hashtags"], bool: ["drive_folder_owned"] },
  assets: { json: ["meta"] },
  events: { json: ["locked"], bool: ["highlight", "archived", "suggest_highlight", "sponsored"] },
  media: { json: ["analysis_meta"], bool: ["removed"] },
  instructions: { bool: ["enabled"] },
  playbooks: { bool: ["enabled"] },
  reference_posts: { json: ["metrics"], bool: ["pinned"] },
  ideas: { json: ["platforms", "media_ids"], bool: ["needs_production"] },
  posts: { json: ["platforms", "media_ids", "copy", "models"], bool: ["graphic"] },
  visuals: { json: ["spec"] },
  briefs: { json: ["specs", "media_ids", "models"] },
  activity: { json: ["meta"] },
  jobs: { json: ["result"] },
  chat_threads: {},
  chat_messages: {},
  uploads: {},
  event_sources: { json: ["options", "stats"], bool: ["enabled"] },
  event_source_skips: {},
};

function migrate(d: DB) {
  const current = d.pragma("user_version", { simple: true }) as number;
  for (let i = current; i < MIGRATIONS.length; i++) {
    d.transaction(() => {
      d.exec(MIGRATIONS[i]);
      d.pragma(`user_version = ${i + 1}`);
    })();
  }
}

/** Anything still marked as running belonged to a process that is gone. */
function recoverInterrupted(d: DB) {
  const t = now();
  const message = "Interrupted by a server restart. Run it again.";
  d.prepare("UPDATE jobs SET status='failed', error=?, finished_at=? WHERE status='running'").run(message, t);
  d.prepare("UPDATE posts SET status='failed', error=?, stage=NULL, updated_at=? WHERE status='generating'").run(message, t);
  d.prepare("UPDATE briefs SET status='failed', error=?, stage=NULL, updated_at=? WHERE status='generating'").run(message, t);
}

export function db(): DB {
  if (!g.__scholaDb) {
    ensureDirs();
    const d = new Database(path.join(DATA_DIR, "schola.db"));
    d.pragma("journal_mode = WAL");
    d.pragma("foreign_keys = ON");
    d.pragma("busy_timeout = 5000");
    migrate(d);
    seedDefaults(d);
    upgradeDefaults(d);
    recoverInterrupted(d);
    g.__scholaDb = d;
  }
  return g.__scholaDb;
}

const SAFE = /^[a-z_]+$/;

function encode(table: string, data: Record<string, unknown>): Record<string, unknown> {
  const spec = SPEC[table] ?? {};
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(data)) {
    if (value === undefined) continue;
    if (!SAFE.test(key)) throw new Error(`Invalid column name: ${key}`);
    if (spec.json?.includes(key)) out[key] = value === null ? null : JSON.stringify(value);
    else if (spec.bool?.includes(key)) out[key] = value ? 1 : 0;
    else out[key] = value;
  }
  return out;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function decode<T = any>(table: string, record: any): T {
  if (!record) return record;
  const spec = SPEC[table] ?? {};
  const out = { ...record };
  for (const key of spec.json ?? []) if (key in out) out[key] = parseJSON(out[key], null);
  for (const key of spec.bool ?? []) if (key in out) out[key] = !!out[key];
  return out as T;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function all<T = any>(sql: string, ...params: unknown[]): T[] {
  return db().prepare(sql).all(...params) as T[];
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function get<T = any>(sql: string, ...params: unknown[]): T | undefined {
  return db().prepare(sql).get(...params) as T | undefined;
}

export function run(sql: string, ...params: unknown[]) {
  return db().prepare(sql).run(...params);
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function list<T = any>(table: string, sql: string, ...params: unknown[]): T[] {
  return all(sql, ...params).map((r) => decode<T>(table, r));
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function find<T = any>(table: string, id: string | null | undefined): T | undefined {
  if (!id) return undefined;
  const record = get(`SELECT * FROM ${table} WHERE id = ?`, id);
  return record ? decode<T>(table, record) : undefined;
}

export function insert(table: string, data: Record<string, unknown>) {
  const record = encode(table, data);
  const keys = Object.keys(record);
  db()
    .prepare(`INSERT INTO ${table} (${keys.join(", ")}) VALUES (${keys.map(() => "?").join(", ")})`)
    .run(...keys.map((k) => record[k]));
}

export function update(table: string, id: string, patch: Record<string, unknown>) {
  const record = encode(table, patch);
  const keys = Object.keys(record);
  if (!keys.length) return;
  db()
    .prepare(`UPDATE ${table} SET ${keys.map((k) => `${k} = ?`).join(", ")} WHERE id = ?`)
    .run(...keys.map((k) => record[k]), id);
}

export function remove(table: string, id: string) {
  db().prepare(`DELETE FROM ${table} WHERE id = ?`).run(id);
}

export function transaction<T>(fn: () => T): T {
  return db().transaction(fn)();
}
