// Keeps a copy in Google Drive of every event made in the platform: one folder per event, with
// the uploaded photos and videos and a short brief. The platform stays the place of work; Drive
// is the shared archive.
import type { EventItem, School } from "@/lib/types";
import { logActivity } from "./activity";
import { all, find, list, update } from "./db";
import * as drive from "./drive";
import { describeError } from "./jobs";
import { uploadPath } from "./paths";
import { getSettings } from "./settings";
import { now } from "./util";

interface EventRow extends EventItem {
  drive_doc_id: string | null;
  drive_synced_at: string | null;
}

interface MediaRow {
  id: string;
  name: string;
  mime: string;
  kind: "image" | "video";
  path: string | null;
  drive_file_id: string | null;
}

/** Whether copies are being made at all, and why not when they are not. */
export function mirrorStatus(): { on: boolean; reason: string | null } {
  if (!getSettings().drive.mirror) return { on: false, reason: "Copying to Drive is switched off in Settings." };
  if (!drive.driveConfigured()) return { on: false, reason: "Google Drive is not connected." };
  return { on: true, reason: null };
}

const escape = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

function folderName(event: Pick<EventItem, "title" | "starts_on">): string {
  return [event.starts_on, event.title].filter(Boolean).join(" ");
}

function briefHtml(event: EventItem, school: School): string {
  const row = (label: string, value: string | null | undefined) => (value?.trim() ? `<p><b>${label}:</b> ${escape(value.trim()).replace(/\n/g, "<br>")}</p>` : "");
  const dates = [event.starts_on, event.ends_on && event.ends_on !== event.starts_on ? `to ${event.ends_on}` : null].filter(Boolean).join(" ");
  return `<html><body>
<h1>${escape(event.title)}</h1>
<p>${escape(school.name)}${event.highlight ? " · highlighted for social media" : ""}</p>
${row("Date", dates)}${row("Time", event.time_text)}${row("Location", event.location)}${row("Type", event.category)}
${row("Purpose", event.purpose)}${row("Audience", event.audience)}${row("Key messages", event.key_messages)}${row("Description", event.description)}
<p style="color:#888">Written by the marketing workspace. Edit the event there; this page is rewritten when it changes.</p>
</body></html>`;
}

/** The school's events folder in Drive. A connected Google account gets one made for it. */
async function rootFolder(school: School): Promise<string> {
  if (drive.driveMode() !== "google") {
    if (school.drive_folder_id) return school.drive_folder_id;
    throw new drive.DriveError(`No Drive folder is linked for ${school.short_name} yet. Add its link in Settings → Google Drive.`, 400, "missing");
  }
  // A signed-in Google account can only reach folders the platform made itself, so a link
  // pasted for a service account is of no use to it: it gets a folder of its own.
  if (school.drive_folder_id && school.drive_folder_owned) return school.drive_folder_id;
  const folder = await drive.createFolder(null, `${getSettings().workspaceName} · ${school.short_name} events`);
  update("schools", school.id, { drive_folder_id: folder.id, drive_folder_url: folder.webViewLink ?? drive.folderUrl(folder.id), drive_folder_owned: true });
  return folder.id;
}

async function copyEvent(eventId: string, secondTry = false): Promise<void> {
  try {
    await copyEventOnce(eventId);
  } catch (error) {
    const event = find<EventRow>("events", eventId);
    // The event's folder has gone (deleted in Drive, or made under another connection): an event
    // made here simply gets a new one.
    if (!secondTry && event?.source === "manual" && event.drive_folder_id && error instanceof drive.DriveError && error.reason === "missing") {
      update("events", eventId, { drive_folder_id: null, drive_url: null, drive_doc_id: null, drive_synced_at: null });
      for (const item of all<{ id: string }>("SELECT id FROM media WHERE event_id = ? AND source = 'upload'", eventId)) update("media", item.id, { drive_file_id: null, drive_url: null });
      return copyEvent(eventId, true);
    }
    throw error;
  }
}

async function copyEventOnce(eventId: string): Promise<void> {
  const event = find<EventRow>("events", eventId);
  if (!event) return;
  const school = find<School>("schools", event.school_id);
  if (!school) return;
  const root = await rootFolder(school);

  // Events that came from Drive already have their folder there; only uploads are added to it.
  let folderId = event.drive_folder_id;
  const ours = event.source === "manual";
  if (!folderId) {
    const folder = await drive.createFolder(root, folderName(event));
    folderId = folder.id;
    update("events", event.id, { drive_folder_id: folder.id, drive_url: folder.webViewLink ?? drive.folderUrl(folder.id) });
  } else if (ours && event.drive_synced_at && event.updated_at > event.drive_synced_at) {
    // Keep the folder's name in step with the event's name and date.
    await drive.renameFile(folderId, folderName(event));
  }

  if (ours && (!event.drive_doc_id || !event.drive_synced_at || event.updated_at > event.drive_synced_at)) {
    const doc = await drive.writeDoc(folderId, "Event brief", briefHtml(event, school), event.drive_doc_id);
    if (doc.id !== event.drive_doc_id) update("events", event.id, { drive_doc_id: doc.id });
  }

  const waiting = all<MediaRow>("SELECT id, name, mime, kind, path, drive_file_id FROM media WHERE event_id = ? AND source = 'upload' AND drive_file_id IS NULL AND removed = 0 AND path IS NOT NULL ORDER BY created_at", event.id);
  const buckets: Record<string, string> = {};
  let failed: string | null = null;
  for (const item of waiting) {
    try {
      const bucket = item.kind === "video" ? "Videos" : "Photos";
      buckets[bucket] ??= (await drive.ensureFolder(folderId, bucket)).id;
      const file = await drive.uploadFile(buckets[bucket], item.name, item.mime, uploadPath(item.path!));
      update("media", item.id, { drive_file_id: file.id, drive_url: file.webViewLink ?? null, drive_state: "synced", drive_error: null });
    } catch (error) {
      update("media", item.id, { drive_state: "error", drive_error: describeError(error) });
      failed = describeError(error);
      // A refusal for one file is a refusal for all of them: stop rather than repeat it.
      if (error instanceof drive.DriveError && error.reason) throw error;
    }
  }
  update("events", event.id, failed ? { drive_state: "error", drive_error: `Some files were not copied: ${failed}` } : { drive_state: "synced", drive_error: null, drive_synced_at: now() });
}

// One event at a time, in the order they were asked for; asking twice while it waits is harmless.
const g = globalThis as unknown as { __scholaMirror?: { queue: string[]; busy: boolean } };
const state = (g.__scholaMirror ??= { queue: [], busy: false });

async function drain() {
  if (state.busy) return;
  state.busy = true;
  try {
    while (state.queue.length) {
      const eventId = state.queue.shift()!;
      try {
        await copyEvent(eventId);
      } catch (error) {
        const message = describeError(error);
        console.warn(`[drive copy] ${eventId}: ${message}`);
        update("events", eventId, { drive_state: "error", drive_error: message });
        failPending(eventId, message);
        const event = find<EventItem>("events", eventId);
        if (event) logActivity({ school_id: event.school_id, type: "drive.copy_failed", entity: "event", entity_id: eventId, title: `Could not copy “${event.title}” to Google Drive`, detail: message });
      }
    }
  } finally {
    state.busy = false;
  }
}

function failPending(eventId: string, message: string) {
  for (const item of all<{ id: string }>("SELECT id FROM media WHERE event_id = ? AND drive_state = 'pending'", eventId)) {
    update("media", item.id, { drive_state: "error", drive_error: message });
  }
}

/** Asks for an event (and any files not yet copied) to be brought up to date in Drive. */
export function queueCopy(eventId: string) {
  if (!mirrorStatus().on) return;
  const event = find<EventItem>("events", eventId);
  if (!event) return;
  update("events", eventId, { drive_state: "pending", drive_error: null });
  for (const item of all<{ id: string }>("SELECT id FROM media WHERE event_id = ? AND source = 'upload' AND drive_file_id IS NULL AND removed = 0", eventId)) {
    update("media", item.id, { drive_state: "pending", drive_error: null });
  }
  if (!state.queue.includes(eventId)) state.queue.push(eventId);
  void drain();
}

/** Picks up everything that never made it across: after a restart, or once Drive is connected. */
export function queueMissingCopies(): number {
  if (!mirrorStatus().on) return 0;
  const events = list<EventItem>(
    "events",
    `SELECT e.* FROM events e WHERE e.archived = 0 AND (
       (e.source = 'manual' AND (e.drive_folder_id IS NULL OR e.drive_state IN ('pending', 'error')))
       OR EXISTS (SELECT 1 FROM media m WHERE m.event_id = e.id AND m.source = 'upload' AND m.drive_file_id IS NULL AND m.removed = 0)
     ) ORDER BY e.created_at LIMIT 500`,
  );
  for (const event of events) queueCopy(event.id);
  return events.length;
}

/** Moves a file's Drive copy to the bin. Returns false when Drive would not do it. */
export async function trashCopy(driveFileId: string | null | undefined): Promise<boolean> {
  if (!driveFileId || !drive.driveConfigured()) return false;
  try {
    await drive.trashFile(driveFileId);
    return true;
  } catch (error) {
    console.warn("[drive copy] could not bin", driveFileId, describeError(error));
    return false;
  }
}
