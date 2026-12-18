// Reads a school's Google Drive folder and keeps events and their media in step with it.
import mammoth from "mammoth";
import type { EventItem, School, User } from "@/lib/types";
import { logActivity } from "./activity";
import { claudeConfigured } from "./ai/anthropic";
import { extractEventInfo } from "./ai/understand";
import { all, find, get, insert, list, update } from "./db";
import * as drive from "./drive";
import { type JobContext, activeJobs, describeError, startJob } from "./jobs";
import { getSettings } from "./settings";
import { clip, isISODate, now, todayIn, uid } from "./util";

const GROUP_NAME =
  /^(\d{4}([-–/ ]\d{2,4})?|ay ?\d{2,4}.*|(academic|school) year.*|term ?\d.*|(autumn|spring|summer|winter) ?(term)?|semester ?\d*|q[1-4]|events?|archive|past events|upcoming|january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec)$/i;
const BUCKET_NAME =
  /^(photos?|pictures?|pics|images?|img|videos?|footage|clips?|reels?|raw( files)?|edited|edits?|finals?|selects?|selected|best|originals?|exports?|drone|b-?roll|jpe?g|mp4|mov|фото|видео|ფოტო|ფოტოები|ვიდეო|ვიდეოები)$/i;
const DOC_MIMES = new Set([
  drive.GDOC_MIME,
  "text/plain",
  "text/markdown",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
]);
const MAX_DEPTH = 4;

const isFolder = (file: drive.DriveFile) => file.mimeType === drive.FOLDER_MIME;
const isMedia = (file: drive.DriveFile) => file.mimeType.startsWith("image/") || file.mimeType.startsWith("video/");
const isDoc = (file: drive.DriveFile) => DOC_MIMES.has(file.mimeType);

interface EventFolder {
  folder: drive.DriveFile;
  path: string;
  media: drive.DriveFile[];
  docs: drive.DriveFile[];
}

async function collectNested(folderId: string, into: EventFolder, depth: number) {
  if (depth > 3) return;
  for (const child of await drive.listChildren(folderId)) {
    if (isFolder(child)) await collectNested(child.id, into, depth + 1);
    else if (isMedia(child)) into.media.push(child);
    else if (isDoc(child)) into.docs.push(child);
  }
}

/**
 * Decides which folders are events. A folder that holds media or notes is an event; folders named
 * like years, terms or months are treated as groupings and searched; "Photos"/"Videos" style
 * sub-folders belong to their parent event.
 */
async function scan(folder: drive.DriveFile, path: string[], depth: number, out: EventFolder[]) {
  const children = await drive.listChildren(folder.id);
  const folders = children.filter(isFolder);
  const media = children.filter(isMedia);
  const docs = children.filter(isDoc);
  const grouping = depth === 0 || GROUP_NAME.test(folder.name.trim());
  if (!grouping) {
    const bucketsOnly = folders.length > 0 && folders.every((sub) => BUCKET_NAME.test(sub.name.trim()));
    if (media.length || docs.length || bucketsOnly || !folders.length || depth >= MAX_DEPTH) {
      const event: EventFolder = { folder, path: path.join(" / "), media: [...media], docs: [...docs] };
      for (const sub of folders) await collectNested(sub.id, event, 1);
      out.push(event);
      return;
    }
  }
  if (depth >= MAX_DEPTH) return;
  for (const sub of folders) await scan(sub, [...path, sub.name], depth + 1, out);
}

const MONTHS: Record<string, number> = {
  jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4, may: 5, jun: 6, june: 6,
  jul: 7, july: 7, aug: 8, august: 8, sep: 9, sept: 9, september: 9, oct: 10, october: 10, nov: 11, november: 11, dec: 12, december: 12,
};

const iso = (y: number, m: number, d: number) => {
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  return `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
};

/** Pulls a date out of a folder name such as "2026-12-20 Winter Concert" or "Winter Concert 20 Dec". */
export function parseFolderName(name: string, pathHint: string, today: string): { title: string; date: string | null } {
  let rest = name.trim();
  let date: string | null = null;
  const take = (pattern: RegExp, build: (m: RegExpMatchArray) => string | null) => {
    if (date) return;
    const match = rest.match(pattern);
    if (!match) return;
    const value = build(match);
    if (!value) return;
    date = value;
    rest = rest.replace(match[0], " ");
  };
  const yearNear = (month: number, day: number): number => {
    const hinted = `${pathHint} ${name}`.match(/\b(20\d{2})\b/);
    if (hinted) return Number(hinted[1]);
    // No year anywhere: pick the occurrence closest to today.
    const year = Number(today.slice(0, 4));
    const candidates = [year - 1, year, year + 1].map((y) => ({ y, distance: Math.abs(new Date(iso(y, month, day) ?? today).getTime() - new Date(today).getTime()) }));
    return candidates.sort((a, b) => a.distance - b.distance)[0].y;
  };
  take(/\b(20\d{2})[-._/](\d{1,2})[-._/](\d{1,2})\b/, (m) => iso(+m[1], +m[2], +m[3]));
  take(/\b(20\d{2})(\d{2})(\d{2})\b/, (m) => iso(+m[1], +m[2], +m[3]));
  take(/\b(\d{1,2})[-._/](\d{1,2})[-._/](20\d{2})\b/, (m) => iso(+m[3], +m[2], +m[1]));
  take(/\b(\d{1,2})[-._/](\d{1,2})[-._/](\d{2})\b/, (m) => iso(2000 + +m[3], +m[2], +m[1]));
  take(/\b(\d{1,2})(?:st|nd|rd|th)?[ ._-]+([a-z]{3,9})\.?,?[ ._-]+(20\d{2})\b/i, (m) => (MONTHS[m[2].toLowerCase()] ? iso(+m[3], MONTHS[m[2].toLowerCase()], +m[1]) : null));
  take(/\b([a-z]{3,9})\.?[ ._-]+(\d{1,2})(?:st|nd|rd|th)?,?[ ._-]+(20\d{2})\b/i, (m) => (MONTHS[m[1].toLowerCase()] ? iso(+m[3], MONTHS[m[1].toLowerCase()], +m[2]) : null));
  take(/\b(\d{1,2})(?:st|nd|rd|th)?[ ._-]+([a-z]{3,9})\b/i, (m) => {
    const month = MONTHS[m[2].toLowerCase()];
    return month ? iso(yearNear(month, +m[1]), month, +m[1]) : null;
  });
  take(/\b([a-z]{3,9})\.?[ ._-]+(\d{1,2})(?:st|nd|rd|th)?\b/i, (m) => {
    const month = MONTHS[m[1].toLowerCase()];
    return month ? iso(yearNear(month, +m[2]), month, +m[2]) : null;
  });
  const title = rest
    .replace(/[_]+/g, " ")
    .replace(/\s{2,}/g, " ")
    .replace(/^[\s\-–—|:,.()]+|[\s\-–—|:,.(]+$/g, "")
    .trim();
  return { title: title || name.trim(), date };
}

async function readNotes(docs: drive.DriveFile[]): Promise<string> {
  const parts: string[] = [];
  for (const doc of docs.slice(0, 4)) {
    try {
      let text = "";
      if (doc.mimeType === drive.GDOC_MIME) text = await drive.exportText(doc.id);
      else if (doc.mimeType.startsWith("text/")) text = (await drive.downloadBuffer(doc.id)).toString("utf8");
      else text = (await mammoth.extractRawText({ buffer: await drive.downloadBuffer(doc.id) })).value;
      text = text.replace(/\uFEFF/g, "").trim();
      if (text) parts.push(`# ${doc.name}\n${clip(text, 12000)}`);
    } catch (error) {
      console.warn(`[sync] could not read ${doc.name}:`, describeError(error));
    }
  }
  return parts.join("\n\n");
}

export interface SyncResult {
  events_new: number;
  events_updated: number;
  media_new: number;
  media_removed: number;
  folders: number;
  warnings: string[];
}

export async function syncSchool(schoolId: string, job?: JobContext, user?: Pick<User, "id" | "name"> | null): Promise<SyncResult> {
  const school = find<School>("schools", schoolId);
  if (!school) throw new Error("School not found");
  if (!school.drive_folder_id) throw new drive.DriveError(`No Drive folder is set for ${school.short_name}. Add one in Settings → Google Drive.`);
  const settings = getSettings();
  const today = todayIn(settings.timezone);
  const result: SyncResult = { events_new: 0, events_updated: 0, media_new: 0, media_removed: 0, folders: 0, warnings: [] };
  const newImages: string[] = [];

  try {
    job?.stage(`Reading the ${school.short_name} folder`, 0.05);
    const root = await drive.getFile(school.drive_folder_id);
    const found: EventFolder[] = [];
    await scan(root, [], 0, found);
    result.folders = found.length;
    const useAI = settings.drive.aiExtract && claudeConfigured();

    for (let index = 0; index < found.length; index++) {
      const item = found[index];
      job?.stage(`${item.folder.name} (${index + 1} of ${found.length})`, 0.1 + (0.85 * index) / Math.max(1, found.length));
      const existing = get<{ id: string }>("SELECT id FROM events WHERE drive_folder_id = ?", item.folder.id);
      const current = existing ? find<EventItem>("events", existing.id)! : null;
      const parsed = parseFolderName(item.folder.name, item.path, today);
      const photos = item.media.filter((file) => file.mimeType.startsWith("image/")).length;
      const videos = item.media.length - photos;
      // An event made in the platform is described there; its own brief in the folder is not news.
      const madeHere = current?.source === "manual";
      const ownDoc = (current as (EventItem & { drive_doc_id?: string | null }) | null)?.drive_doc_id;
      const notes = await readNotes(item.docs.filter((doc) => doc.id !== ownDoc));
      const notesChanged = !current || (current.drive_doc_text ?? "") !== notes;

      let info: Awaited<ReturnType<typeof extractEventInfo>> | null = null;
      if (useAI && notesChanged && !madeHere && (notes || !current)) {
        try {
          info = await extractEventInfo({
            school,
            folderName: item.folder.name,
            folderPath: item.path,
            notes,
            fileNames: item.media.map((file) => file.name),
            photos,
            videos,
          });
        } catch (error) {
          result.warnings.push(`${item.folder.name}: ${describeError(error)}`);
        }
      }

      const fresh: Record<string, unknown> = {
        title: info?.title?.trim() || parsed.title,
        starts_on: isISODate(info?.starts_on) ? info!.starts_on : parsed.date,
        ends_on: isISODate(info?.ends_on) ? info!.ends_on : null,
        time_text: info?.time_text ?? null,
        location: info?.location ?? null,
        category: info?.category ?? null,
        purpose: info?.purpose ?? null,
        description: info?.description ?? (notes ? clip(notes.replace(/^# .*\n/gm, ""), 1200) : null),
        audience: info?.audience ?? null,
        key_messages: info?.key_messages ?? null,
      };
      const always = {
        drive_url: item.folder.webViewLink ?? drive.folderUrl(item.folder.id),
        drive_path: item.path,
        drive_doc_text: notes || null,
        synced_at: now(),
      };

      let eventId: string;
      if (!current) {
        eventId = uid("evt");
        insert("events", {
          id: eventId,
          school_id: schoolId,
          ...fresh,
          ...always,
          source: "drive",
          drive_folder_id: item.folder.id,
          suggest_highlight: info ? info.suggest_highlight : null,
          suggest_reason: info?.suggest_reason ?? null,
          created_at: now(),
          updated_at: now(),
        });
        result.events_new++;
      } else {
        eventId = current.id;
        const patch: Record<string, unknown> = { ...always };
        if (notesChanged && !madeHere) {
          // Fields the team edited by hand are theirs; everything else follows the folder.
          for (const [key, value] of Object.entries(fresh)) {
            if (current.locked.includes(key)) continue;
            if (value == null && (current as unknown as Record<string, unknown>)[key] != null && !info) continue;
            patch[key] = value;
          }
          if (info) {
            patch.suggest_highlight = info.suggest_highlight;
            patch.suggest_reason = info.suggest_reason;
          }
          patch.updated_at = now();
          result.events_updated++;
        }
        update("events", eventId, patch);
      }

      const known = new Map(all<{ id: string; drive_file_id: string; removed: number }>("SELECT id, drive_file_id, removed FROM media WHERE event_id = ? AND source = 'drive'", eventId).map((m) => [m.drive_file_id, m]));
      const seen = new Set<string>();
      for (const file of item.media.slice(0, 3000)) {
        if (seen.has(file.id)) continue;
        seen.add(file.id);
        const video = file.mimeType.startsWith("video/");
        const meta = video ? file.videoMediaMetadata : file.imageMediaMetadata;
        const rotated = !video && (file.imageMediaMetadata?.rotation ?? 0) % 2 === 1;
        const values = {
          name: file.name,
          mime: file.mimeType,
          kind: video ? "video" : "image",
          size: file.size ? Number(file.size) : null,
          width: (rotated ? meta?.height : meta?.width) ?? null,
          height: (rotated ? meta?.width : meta?.height) ?? null,
          duration_ms: video && file.videoMediaMetadata?.durationMillis ? Number(file.videoMediaMetadata.durationMillis) : null,
          drive_url: file.webViewLink ?? null,
          drive_modified: file.modifiedTime ?? null,
          removed: false,
        };
        const match = known.get(file.id);
        if (match) {
          update("media", match.id, values);
        } else {
          // The same Drive file can only be attached once; skip it if another event already has it.
          const elsewhere = get<{ id: string }>("SELECT id FROM media WHERE drive_file_id = ?", file.id);
          if (elsewhere) continue;
          const mediaId = uid("med");
          insert("media", { id: mediaId, event_id: eventId, school_id: schoolId, source: "drive", drive_file_id: file.id, ...values, created_at: now() });
          if (!video) newImages.push(mediaId);
          result.media_new++;
        }
      }
      for (const [fileId, record] of known) {
        if (!seen.has(fileId) && !record.removed) {
          update("media", record.id, { removed: true });
          result.media_removed++;
        }
      }
    }

    // Optionally have new photos described straight away, so they are searchable and well used.
    if (settings.drive.autoAnalyzeImages && claudeConfigured() && newImages.length) {
      const { startAnalysis } = await import("./pipeline");
      startAnalysis(newImages.slice(0, 40), schoolId, null, `New photos from the ${school.short_name} Drive folder`);
    }

    const status = `${result.folders} event folder${result.folders === 1 ? "" : "s"} · ${result.events_new} new · ${result.media_new} new files`;
    update("schools", schoolId, { last_sync_at: now(), last_sync_status: `ok: ${status}` });
    if (result.events_new || result.media_new || result.media_removed || result.events_updated || user) {
      logActivity({
        user,
        school_id: schoolId,
        type: "drive.synced",
        entity: "school",
        entity_id: schoolId,
        title: `Synced ${school.short_name} with Google Drive`,
        detail: `${result.events_new} new event${result.events_new === 1 ? "" : "s"}, ${result.events_updated} updated, ${result.media_new} new media file${result.media_new === 1 ? "" : "s"}${result.media_removed ? `, ${result.media_removed} removed` : ""}`,
        meta: { ...result },
      });
    }
    return result;
  } catch (error) {
    update("schools", schoolId, { last_sync_at: now(), last_sync_status: `error: ${describeError(error)}` });
    throw error;
  }
}

export function startSync(schoolId: string, user?: Pick<User, "id" | "name"> | null) {
  const running = activeJobs("drive.sync").find((job) => job.school_id === schoolId);
  if (running) return running;
  const school = find<School>("schools", schoolId);
  return startJob({ type: "drive.sync", label: `Syncing ${school?.short_name ?? "school"} with Drive`, school_id: schoolId, user }, (job) => syncSchool(schoolId, job, user));
}

// ---- Background schedule -----------------------------------------------------

const g = globalThis as unknown as { __scholaScheduler?: NodeJS.Timeout };

/** Checks once a minute whether any school is due for its automatic Drive sync. */
export function startScheduler() {
  if (g.__scholaScheduler) return;
  g.__scholaScheduler = setInterval(() => {
    try {
      if (!drive.driveConfigured()) return;
      const settings = getSettings();
      const minutes = settings.drive.syncMinutes;
      if (!settings.drive.importEvents || !minutes || minutes <= 0) return;
      // A folder the platform made for itself only ever holds what the platform put there.
      const schools = list<School>("schools", "SELECT * FROM schools WHERE drive_folder_id IS NOT NULL AND drive_folder_owned = 0");
      for (const school of schools) {
        const last = school.last_sync_at ? new Date(school.last_sync_at).getTime() : 0;
        if (Date.now() - last >= minutes * 60_000) startSync(school.id, null);
      }
    } catch (error) {
      console.error("[scheduler]", error);
    }
  }, 60_000);
  g.__scholaScheduler.unref?.();
}

