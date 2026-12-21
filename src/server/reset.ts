// Clears chosen parts of the workspace so a team can start again cleanly. Before anything is
// removed, a safety copy of the database and of the affected files is set aside on the same
// disk; the three most recent copies are kept.
import fs from "node:fs";
import path from "node:path";
import type { User } from "@/lib/types";
import { logActivity } from "./activity";
import { db, run, transaction } from "./db";
import { CACHE_DIR, DATA_DIR, TMP_DIR, UPLOAD_DIR } from "./paths";
import { setSecret } from "./settings";

export const RESET_SCOPES = {
  events: "Events and their photos and videos",
  drive: "The Google connection (Drive and Calendar) and everything imported from Drive",
  sources: "The calendars and newsletters events are fetched from",
  generated: "Post ideas, generated posts, visuals and briefs",
  history: "The history log, usage figures and brain conversations",
  examples: "Post examples and the learned style guide",
  brand: "Uploaded brand files (brandbooks, logos, fonts, patterns)",
} as const;
export type ResetScope = keyof typeof RESET_SCOPES;

const BACKUP_DIR = path.join(DATA_DIR, "backups");
const KEEP = 3;

function stamp(): string {
  return new Date().toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 15);
}

/** Moves a folder under uploads into the safety copy (instant: same disk). */
function setAside(rel: string, into: string) {
  const from = path.join(/*turbopackIgnore: true*/ UPLOAD_DIR, rel);
  if (!fs.existsSync(from)) return;
  const to = path.join(/*turbopackIgnore: true*/ into, "uploads", rel);
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.renameSync(from, to);
}

function dirSize(dir: string): number {
  let total = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(/*turbopackIgnore: true*/ dir, entry.name);
    total += entry.isDirectory() ? dirSize(full) : fs.statSync(full).size;
  }
  return total;
}

export function listBackups(): { name: string; created_at: string; bytes: number }[] {
  if (!fs.existsSync(BACKUP_DIR)) return [];
  return fs
    .readdirSync(BACKUP_DIR, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => {
      const dir = path.join(/*turbopackIgnore: true*/ BACKUP_DIR, entry.name);
      return { name: entry.name, created_at: fs.statSync(dir).mtime.toISOString(), bytes: dirSize(dir) };
    })
    .sort((a, b) => b.name.localeCompare(a.name));
}

export function deleteBackups() {
  fs.rmSync(BACKUP_DIR, { recursive: true, force: true });
}

const count = (table: string, where = "") => (db().prepare(`SELECT COUNT(*) AS n FROM ${table} ${where}`).get() as { n: number }).n;

export async function resetData(scopes: ResetScope[], actor: Pick<User, "id" | "name">): Promise<{ backup: string; removed: Record<string, number> }> {
  const wanted = new Set(scopes);
  const name = stamp();
  const dir = path.join(/*turbopackIgnore: true*/ BACKUP_DIR, name);
  fs.mkdirSync(dir, { recursive: true });
  await db().backup(path.join(/*turbopackIgnore: true*/ dir, "schola.db"));

  const removed: Record<string, number> = {};
  transaction(() => {
    if (wanted.has("events")) {
      removed.events = count("events");
      removed.media = count("media");
      run("DELETE FROM media");
      run("DELETE FROM events");
      run("DELETE FROM uploads");
      // A clean slate also forgets which fetched events were deleted by hand.
      run("DELETE FROM event_source_skips");
      run("UPDATE posts SET event_id = NULL, media_ids = '[]'");
      run("UPDATE briefs SET event_id = NULL, media_ids = '[]'");
      run("UPDATE ideas SET media_ids = '[]'");
    }
    if (wanted.has("drive")) {
      if (!wanted.has("events")) {
        removed.events = count("events", "WHERE source = 'drive'");
        removed.media = count("media", "WHERE source = 'drive'");
        run("DELETE FROM media WHERE source = 'drive'");
        run("DELETE FROM events WHERE source = 'drive'");
        // Events made here stay, without their Drive copy.
        run("UPDATE events SET drive_folder_id = NULL, drive_url = NULL, drive_path = NULL, drive_doc_id = NULL, drive_doc_text = NULL, drive_state = NULL, drive_error = NULL, drive_synced_at = NULL, synced_at = NULL");
        run("UPDATE media SET drive_file_id = NULL, drive_url = NULL, drive_state = NULL, drive_error = NULL");
      }
      run("UPDATE schools SET drive_folder_id = NULL, drive_folder_url = NULL, drive_folder_owned = 0, drive_library_id = NULL, last_sync_at = NULL, last_sync_status = NULL, calendar_id = NULL, calendar_name = NULL");
      // Entries already in Google Calendar stay there; the workspace just lets go of them.
      run("UPDATE events SET calendar_id = NULL, calendar_event_id = NULL, calendar_url = NULL, calendar_state = NULL, calendar_error = NULL");
    }
    if (wanted.has("sources")) {
      removed.sources = count("event_sources");
      // Events already fetched stay, as ordinary events of the workspace.
      run("UPDATE events SET import_source_id = NULL, external_id = NULL WHERE import_source_id IS NOT NULL");
      run("DELETE FROM event_sources");
      run("DELETE FROM event_source_skips");
    }
    if (wanted.has("generated")) {
      removed.posts = count("posts");
      removed.ideas = count("ideas");
      removed.briefs = count("briefs");
      run("DELETE FROM visuals");
      run("DELETE FROM posts");
      run("DELETE FROM briefs");
      run("DELETE FROM ideas");
    }
    if (wanted.has("history")) {
      removed.history = count("activity");
      run("DELETE FROM activity");
      run("DELETE FROM jobs WHERE status != 'running'");
      run("DELETE FROM ai_calls");
      run("DELETE FROM chat_messages");
      run("DELETE FROM chat_threads");
    }
    if (wanted.has("examples")) {
      removed.examples = count("reference_posts");
      run("DELETE FROM reference_posts");
      run("UPDATE schools SET voice_profile = NULL, voice_updated_at = NULL");
    }
    if (wanted.has("brand")) {
      removed.brand_files = count("assets");
      run("DELETE FROM assets");
    }
  });

  // Files follow their records: set aside rather than deleted, so the safety copy is complete.
  if (wanted.has("events")) {
    setAside("media", dir);
    fs.rmSync(path.join(CACHE_DIR, "img"), { recursive: true, force: true });
    fs.rmSync(path.join(CACHE_DIR, "poster"), { recursive: true, force: true });
    for (const file of fs.existsSync(TMP_DIR) ? fs.readdirSync(TMP_DIR) : []) if (file.endsWith(".part")) fs.rmSync(path.join(TMP_DIR, file), { force: true });
  } else if (wanted.has("drive")) {
    fs.rmSync(path.join(CACHE_DIR, "img"), { recursive: true, force: true });
    fs.rmSync(path.join(CACHE_DIR, "poster"), { recursive: true, force: true });
  }
  if (wanted.has("drive")) {
    setSecret("google_service_account", null);
    setSecret("google_oauth_token", null);
  }
  if (wanted.has("generated")) {
    setAside("visuals", dir);
    setAside("exports", dir);
  }
  if (wanted.has("examples")) setAside("examples", dir);
  if (wanted.has("brand")) setAside("brand", dir);

  // Keep only the most recent safety copies.
  for (const old of listBackups().slice(KEEP)) fs.rmSync(path.join(/*turbopackIgnore: true*/ BACKUP_DIR, old.name), { recursive: true, force: true });

  logActivity({
    user: actor,
    type: "settings.reset",
    title: "Reset workspace data",
    detail: scopes.map((scope) => RESET_SCOPES[scope]).join("; "),
    meta: { scopes, removed, backup: name },
  });
  return { backup: name, removed };
}
