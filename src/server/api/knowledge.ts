import type { EventItem, MediaItem, ReferencePost, School } from "@/lib/types";
import { logActivity } from "../activity";
import { all, find, get, insert, list, remove, update } from "../db";
import { HttpError, badRequest, notFound, oneOf, publicOrigin, requireString, route } from "../http";
import { startJob } from "../jobs";
import { mediaForEvent, mediaRow, originalResponse, present, thumbResponse } from "../media";
import { calendarFor, dropCalendarEntry } from "../calendar";
import { rememberDeleted } from "../feeds";
import { mirrorStatus, queueCopy, queueLibraryCopy, queueMissingCopies, trashCopy } from "../mirror";
import { PickError, bringFromDrive, checkPicked, projectNumber } from "../picked";
import { startAnalysis, startExampleReading } from "../pipeline";
import { getSecret, getSettings, oauthClient } from "../settings";
import { dropVariants, fileResponse, guessMime, removeStored, storeBuffer, storeUpload } from "../storage";
import { abortUpload, appendChunk, beginUpload, finishUpload, uploadRow } from "../uploads";
import { uploadPath } from "../paths";
import { MAX_EXAMPLES } from "@/lib/constants";
import { isISODate, now, pick, todayIn, uid } from "../util";

// ---- Events -----------------------------------------------------------------------

const EVENT_FIELDS = ["title", "starts_on", "ends_on", "time_text", "location", "purpose", "description", "audience", "key_messages", "highlight", "sponsored", "priority", "category", "archived"];
const LOCKABLE = ["title", "starts_on", "ends_on", "time_text", "location", "purpose", "description", "audience", "key_messages", "category"];

const EVENT_SELECT = `
  SELECT e.*,
    (SELECT COUNT(*) FROM media m WHERE m.event_id = e.id AND m.removed = 0 AND m.kind = 'image') AS images,
    (SELECT COUNT(*) FROM media m WHERE m.event_id = e.id AND m.removed = 0 AND m.kind = 'video') AS videos,
    (SELECT COUNT(*) FROM ideas i WHERE i.event_id = e.id AND i.status != 'dismissed') AS ideas,
    (SELECT COUNT(*) FROM posts p WHERE p.event_id = e.id) AS posts,
    (SELECT m.id FROM media m WHERE m.event_id = e.id AND m.removed = 0 ORDER BY (m.kind = 'image') DESC, m.name LIMIT 1) AS cover_id,
    (SELECT s.name FROM event_sources s WHERE s.id = e.import_source_id) AS source_name
  FROM events e`;

function cleanDates(patch: Record<string, unknown>) {
  for (const key of ["starts_on", "ends_on"]) {
    if (!(key in patch)) continue;
    const value = patch[key];
    if (value === null || value === "") patch[key] = null;
    else if (!isISODate(value)) throw badRequest("Dates must look like 2026-12-31");
  }
  if (patch.starts_on && patch.ends_on && String(patch.ends_on) < String(patch.starts_on)) throw badRequest("The end date is before the start date");
}

route("GET", "events", (ctx) => {
  const where: string[] = ["e.archived = 0"];
  const params: unknown[] = [];
  const school = ctx.query.get("school");
  if (school) {
    where.push("e.school_id = ?");
    params.push(school);
  }
  const today = todayIn(getSettings().timezone);
  const when = ctx.query.get("when");
  if (when === "upcoming") {
    where.push("(e.starts_on IS NULL OR COALESCE(e.ends_on, e.starts_on) >= ?)");
    params.push(today);
  } else if (when === "past") {
    where.push("COALESCE(e.ends_on, e.starts_on) < ?");
    params.push(today);
  }
  if (ctx.query.get("highlight")) where.push("e.highlight = 1");
  if (ctx.query.get("suggested")) where.push("e.suggest_highlight = 1 AND e.highlight = 0");
  const q = ctx.query.get("q")?.trim();
  if (q) {
    where.push("(e.title LIKE ? OR e.purpose LIKE ? OR e.description LIKE ? OR e.category LIKE ?)");
    const like = `%${q}%`;
    params.push(like, like, like, like);
  }
  const from = ctx.query.get("from");
  const to = ctx.query.get("to");
  if (isISODate(from) && isISODate(to)) {
    where.push("e.starts_on IS NOT NULL AND e.starts_on <= ? AND COALESCE(e.ends_on, e.starts_on) >= ?");
    params.push(to, from);
  }
  const order = when === "past" ? "e.starts_on DESC" : "e.starts_on IS NULL, e.starts_on ASC";
  return list<EventItem>("events", `${EVENT_SELECT} WHERE ${where.join(" AND ")} ORDER BY ${order}, e.created_at DESC LIMIT 400`, ...params);
});

route("POST", "events", async (ctx) => {
  const body = await ctx.json();
  const school = find<School>("schools", body.school_id);
  if (!school) throw badRequest("Choose a school");
  const values = pick(body, EVENT_FIELDS);
  values.title = requireString(body.title, "Event name", 200);
  cleanDates(values);
  const id = uid("evt");
  insert("events", { id, school_id: school.id, ...values, source: "manual", created_at: now(), updated_at: now() });
  logActivity({ user: ctx.user, school_id: school.id, type: "event.created", entity: "event", entity_id: id, title: `Added event “${values.title}”`, detail: [values.starts_on, values.highlight ? "highlighted" : null].filter(Boolean).join(" · ") || null });
  queueCopy(id);
  return list<EventItem>("events", `${EVENT_SELECT} WHERE e.id = ?`, id)[0];
});

route("GET", "events/:id", (ctx) => {
  const event = list<EventItem>("events", `${EVENT_SELECT} WHERE e.id = ?`, ctx.params.id)[0];
  if (!event) throw notFound("Event not found");
  return { event, media: mediaForEvent(event.id) };
});

route("PATCH", "events/:id", async (ctx) => {
  const event = find<EventItem>("events", ctx.params.id);
  if (!event) throw notFound("Event not found");
  const body = await ctx.json();
  const patch = pick(body, EVENT_FIELDS);
  if ("title" in patch) patch.title = requireString(patch.title, "Event name", 200);
  cleanDates(patch);
  // Hand-edited fields of an event that came from Drive, a calendar or a newsletter are locked,
  // so the next fetch does not overwrite them.
  if (event.source !== "manual") {
    const locked = new Set(event.locked ?? []);
    for (const key of Object.keys(patch)) if (LOCKABLE.includes(key)) locked.add(key);
    patch.locked = [...locked];
  }
  if ("sponsored" in patch) patch.sponsored = !!patch.sponsored;
  update("events", event.id, { ...patch, updated_at: now() });
  if ("highlight" in patch && !!patch.highlight !== event.highlight) {
    logActivity({ user: ctx.user, school_id: event.school_id, type: "event.highlight", entity: "event", entity_id: event.id, title: `${patch.highlight ? "Highlighted" : "Removed highlight from"} “${event.title}”` });
  } else if (Object.keys(patch).some((key) => key !== "locked")) {
    logActivity({ user: ctx.user, school_id: event.school_id, type: "event.updated", entity: "event", entity_id: event.id, title: `Updated event “${(patch.title as string) ?? event.title}”`, detail: Object.keys(patch).filter((key) => key !== "locked").join(", ").replace(/_/g, " ") });
  }
  // The Drive copy of an event made here follows its name, date and description.
  if (event.source !== "drive" && Object.keys(patch).some((key) => LOCKABLE.includes(key) || key === "highlight" || key === "archived")) queueCopy(event.id);
  return list<EventItem>("events", `${EVENT_SELECT} WHERE e.id = ?`, event.id)[0];
});

route("DELETE", "events/:id", (ctx) => {
  const event = find<EventItem>("events", ctx.params.id);
  if (!event) throw notFound("Event not found");
  for (const media of all<{ id: string; path: string | null }>("SELECT id, path FROM media WHERE event_id = ?", event.id)) {
    removeStored(media.path);
    dropVariants(media.id);
  }
  remove("events", event.id);
  // A fetched event that someone deletes stays deleted: the next fetch leaves it out.
  rememberDeleted(event as never);
  // An event whose folder the platform made takes it along (to Drive's bin, where it can be
  // restored); otherwise the next sync would bring the event straight back. Its calendar entry goes too.
  if (event.source !== "drive" && event.drive_folder_id) void trashCopy(event.drive_folder_id);
  void dropCalendarEntry(event as never);
  logActivity({ user: ctx.user, school_id: event.school_id, type: "event.deleted", title: `Deleted event “${event.title}”` });
  return { ok: true };
});

route("POST", "events/:id/copy-to-drive", (ctx) => {
  const event = find<EventItem>("events", ctx.params.id);
  if (!event) throw notFound("Event not found");
  const school = find<School>("schools", event.school_id);
  const copy = mirrorStatus();
  const calendar = school ? calendarFor(school) : { on: false, reason: null };
  if (!copy.on && !calendar.on) throw badRequest(calendar.reason ?? copy.reason ?? "Copying to Drive is off");
  queueCopy(event.id);
  return list<EventItem>("events", `${EVENT_SELECT} WHERE e.id = ?`, event.id)[0];
});

route("POST", "drive/copy-missing", () => ({ queued: queueMissingCopies() }), { admin: true });

// ---- Media ------------------------------------------------------------------------

const MAX_MEDIA_BYTES = 500 * 1024 * 1024;

route("POST", "events/:id/media", async (ctx) => {
  const event = find<EventItem>("events", ctx.params.id);
  if (!event) throw notFound("Event not found");
  const form = await ctx.form();
  const files = form.getAll("files").filter((item): item is File => item instanceof File);
  if (!files.length) throw badRequest("Choose photos or videos to upload");
  const created: MediaItem[] = [];
  for (const file of files) {
    const mime = guessMime(file.name, file.type);
    if (!mime.startsWith("image/") && !mime.startsWith("video/")) throw badRequest(`“${file.name}” is not a photo or video`);
    if (file.size > MAX_MEDIA_BYTES) throw badRequest(`“${file.name}” is larger than 500 MB. Put large footage in the Drive folder instead.`);
    const stored = await storeUpload(file, `media/${event.school_id}`);
    const id = uid("med");
    insert("media", { id, event_id: event.id, school_id: event.school_id, source: "upload", path: stored.path, name: file.name, mime, kind: mime.startsWith("video/") ? "video" : "image", size: stored.size, width: stored.width, height: stored.height, created_at: now() });
    created.push(present(mediaRow(id)!));
  }
  logActivity({ user: ctx.user, school_id: event.school_id, type: "media.uploaded", entity: "event", entity_id: event.id, title: `Uploaded ${created.length} file${created.length === 1 ? "" : "s"} to “${event.title}”` });
  queueCopy(event.id, "files");
  return created;
});

/** What the browser needs to open Google's file picker. The client ID and the key are public by design. */
route("GET", "drive/picker", (ctx) => {
  const client = oauthClient();
  const key = getSecret("google_picker_key");
  const appId = projectNumber(client?.client_id);
  const missing = [!client ? "the Google sign-in client" : null, !key ? "the picker's API key" : null, client && !appId ? "a project number in the client ID" : null].filter(Boolean);
  return { ready: !missing.length, client_id: client?.client_id ?? null, api_key: key, app_id: appId, origin: publicOrigin(ctx.req), missing };
});

/** Photos picked from someone's own Google Drive: copied into an event, or the school's photo library. */
route("POST", "media/from-drive", async (ctx) => {
  const body = await ctx.json();
  const event = body.event_id ? (find<EventItem>("events", body.event_id) ?? null) : null;
  if (body.event_id && !event) throw notFound("Event not found");
  const school = find<School>("schools", event?.school_id ?? body.school_id);
  if (!school) throw badRequest("Choose a school");
  let picked;
  try {
    picked = checkPicked(body.files, body.token);
  } catch (error) {
    if (error instanceof PickError) throw badRequest(error.message);
    throw error;
  }
  const where = event ? `“${event.title}”` : `the ${school.short_name} photo library`;
  const job = startJob({ type: "media.from_drive", label: `Copying ${picked.files.length === 1 ? "a photo" : `${picked.files.length} photos`} from Google Drive`, school_id: school.id, user: ctx.user }, async (work) => {
    work.stage("Copying from Google Drive", 0.1);
    const result = await bringFromDrive({ ...picked, school, event, onProgress: (done) => work.stage(`Copied ${done} of ${picked.files.length}`, 0.1 + (0.85 * done) / picked.files.length) });
    if (result.media.length) {
      logActivity({ user: ctx.user, school_id: school.id, type: "media.uploaded", entity: event ? "event" : undefined, entity_id: event?.id, title: `Copied ${result.media.length === 1 ? "a photo" : `${result.media.length} photos`} from Google Drive to ${where}` });
      if (event) queueCopy(event.id, "files");
      else queueLibraryCopy(school.id);
    }
    if (!result.media.length && result.failed.length) throw new PickError(`Nothing could be copied. ${result.failed[0].name}: ${result.failed[0].error}`);
    return { media: result.media.map((id) => present(mediaRow(id)!)), failed: result.failed };
  });
  return { job };
});

// Large files come in pieces: open an upload, send the pieces in order, then finish it.
route("POST", "uploads", async (ctx) => {
  const body = await ctx.json();
  // To an event, or (without one) to the school's photo library.
  if (!body.event_id) {
    const school = find<School>("schools", body.school_id);
    if (!school) throw badRequest("Choose a school");
    return beginUpload({ event_id: null, school_id: school.id, name: body.name, size: body.size, mime: body.mime, user_id: ctx.user.id });
  }
  const event = find<EventItem>("events", body.event_id);
  if (!event) throw notFound("Event not found");
  return beginUpload({ event_id: event.id, school_id: event.school_id, name: body.name, size: body.size, mime: body.mime, user_id: ctx.user.id });
});

route("PUT", "uploads/:id", async (ctx) => {
  const upload = uploadRow(ctx.params.id);
  if (!upload) throw notFound("This upload is no longer open. Start it again.");
  try {
    return { received: await appendChunk(upload, Number(ctx.query.get("offset")), ctx.req.body) };
  } catch (error) {
    // Tell the browser where to resume from instead of making it guess.
    if (error instanceof HttpError && error.code === "offset") return Response.json({ error: error.message, received: upload.received }, { status: 409 });
    throw error;
  }
});

route("POST", "uploads/:id/complete", async (ctx) => {
  const upload = uploadRow(ctx.params.id);
  if (!upload) throw notFound("This upload is no longer open. Start it again.");
  if (!upload.event_id) {
    const school = find<School>("schools", upload.school_id);
    if (!school) {
      abortUpload(upload);
      throw notFound("The school no longer exists");
    }
    const mediaId = await finishUpload(upload);
    logActivity({ user: ctx.user, school_id: school.id, type: "media.uploaded", title: `Uploaded “${upload.name}” to the ${school.short_name} photo library` });
    queueLibraryCopy(school.id);
    return present(mediaRow(mediaId)!);
  }
  const event = find<EventItem>("events", upload.event_id);
  if (!event) {
    abortUpload(upload);
    throw notFound("The event was deleted while the file was uploading");
  }
  const mediaId = await finishUpload(upload);
  logActivity({ user: ctx.user, school_id: event.school_id, type: "media.uploaded", entity: "event", entity_id: event.id, title: `Uploaded “${upload.name}” to “${event.title}”` });
  queueCopy(event.id, "files");
  return present(mediaRow(mediaId)!);
});

route("DELETE", "uploads/:id", (ctx) => {
  const upload = uploadRow(ctx.params.id);
  if (upload) abortUpload(upload);
  return { ok: true };
});

route("GET", "media", (ctx) => {
  const where: string[] = ["m.removed = 0"];
  const params: unknown[] = [];
  for (const [key, column] of [["school", "m.school_id"], ["event", "m.event_id"], ["kind", "m.kind"]] as const) {
    const value = ctx.query.get(key);
    if (value) {
      where.push(`${column} = ?`);
      params.push(value);
    }
  }
  const q = ctx.query.get("q")?.trim();
  if (q) {
    where.push("(m.name LIKE ? OR m.analysis LIKE ?)");
    params.push(`%${q}%`, `%${q}%`);
  }
  const rows = list("media", `SELECT m.* FROM media m WHERE ${where.join(" AND ")} ORDER BY m.created_at DESC, m.name LIMIT 300`, ...params);
  return rows.map(present);
});

route("DELETE", "media/:id", async (ctx) => {
  const row = mediaRow(ctx.params.id);
  if (!row) throw notFound("Media not found");
  if (row.source === "drive") {
    // The file lives in Drive, so it has to go from there too or the next sync brings it back.
    if (!(await trashCopy(row.drive_file_id))) throw badRequest("This file lives in Google Drive and could not be removed from there. Remove it in the Drive folder, then sync again.");
    update("media", row.id, { removed: true });
    dropVariants(row.id);
    return { ok: true };
  }
  if (row.drive_file_id) void trashCopy(row.drive_file_id);
  removeStored(row.path);
  dropVariants(row.id);
  remove("media", row.id);
  return { ok: true };
});

route("GET", "media/:id/thumb", (ctx) => {
  const row = mediaRow(ctx.params.id);
  if (!row) throw notFound("Media not found");
  return thumbResponse(row, ctx.req, Number(ctx.query.get("s")) > 480 ? 960 : 480);
});

route("GET", "media/:id/file", (ctx) => {
  const row = mediaRow(ctx.params.id);
  if (!row) throw notFound("Media not found");
  const width = Number(ctx.query.get("w")) || undefined;
  return originalResponse(row, ctx.req, width);
});

route("POST", "media/analyze", async (ctx) => {
  const body = await ctx.json();
  let ids: string[] = Array.isArray(body.ids) ? body.ids.filter((id: unknown) => typeof id === "string") : [];
  let label = `${ids.length} selected files`;
  let schoolId: string | null = null;
  if (body.event_id) {
    const event = find<EventItem>("events", body.event_id);
    if (!event) throw notFound("Event not found");
    schoolId = event.school_id;
    label = event.title;
    if (!ids.length) {
      ids = all<{ id: string }>(`SELECT id FROM media WHERE event_id = ? AND removed = 0 ${body.force ? "" : "AND analyzed_at IS NULL"} ORDER BY kind, name LIMIT 80`, event.id).map((m) => m.id);
    }
  }
  if (!ids.length) return { job: null, message: "Everything in this event has already been analysed." };
  schoolId ??= mediaRow(ids[0])?.school_id ?? null;
  if (!schoolId) throw notFound("Media not found");
  return { job: startAnalysis(ids, schoolId, ctx.user, label) };
});

// ---- Post examples ----------------------------------------------------------------
// Real published posts the brain studies: pasted text, screenshots, or both. Each school keeps
// its best twenty, which is enough to learn a style from and few enough to read every time.

const PLATFORMS = ["instagram", "facebook", "linkedin"] as const;
const FORMATS = ["video", "carousel", "static", "story"] as const;

type ExampleRow = Omit<ReferencePost, "image_url"> & { image_path: string | null; image_mime: string | null };
const presentExample = ({ image_path, image_mime: _mime, ...post }: ExampleRow): ReferencePost => {
  void _mime;
  return { ...post, image_url: image_path ? `/api/reference-posts/${post.id}/image` : null };
};
const example = (id: string) => find<ExampleRow>("reference_posts", id);
const exampleCount = (schoolId: string) => get<{ n: number }>("SELECT COUNT(*) AS n FROM reference_posts WHERE school_id = ?", schoolId)?.n ?? 0;

function roomFor(schoolId: string, wanted: number): number {
  const room = MAX_EXAMPLES - exampleCount(schoolId);
  if (room <= 0) throw badRequest(`This school already has ${MAX_EXAMPLES} examples, which is the most the brain keeps. Remove one to add another.`);
  return Math.min(room, wanted);
}

route("GET", "reference-posts", (ctx) => {
  const school = ctx.query.get("school");
  return list<ExampleRow>(
    "reference_posts",
    `SELECT * FROM reference_posts ${school ? "WHERE school_id = ?" : ""} ORDER BY pinned DESC, created_at DESC LIMIT 300`,
    ...(school ? [school] : []),
  ).map(presentExample);
});

route("POST", "reference-posts", async (ctx) => {
  const body = await ctx.json();
  if (!find("schools", body.school_id)) throw badRequest("Choose a school");
  roomFor(body.school_id, 1);
  const id = uid("ref");
  insert("reference_posts", {
    id,
    school_id: body.school_id,
    platform: oneOf(body.platform, PLATFORMS, "Platform"),
    media_type: body.media_type ? oneOf(body.media_type, FORMATS, "Format") : null,
    caption: requireString(body.caption, "Caption", 8000),
    url: typeof body.url === "string" && body.url.trim() ? body.url.trim().slice(0, 500) : null,
    posted_at: isISODate(body.posted_at) ? body.posted_at : null,
    metrics: body.metrics && typeof body.metrics === "object" ? body.metrics : {},
    source: "manual",
    pinned: !!body.pinned,
    status: "ready",
    created_at: now(),
  });
  logActivity({ user: ctx.user, school_id: body.school_id, type: "knowledge.post", entity: "reference_post", entity_id: id, title: "Added a post example" });
  return presentExample(example(id)!);
});

/** Bulk paste: posts separated by a line containing only --- (or by two blank lines). */
route("POST", "reference-posts/import", async (ctx) => {
  const body = await ctx.json();
  if (!find("schools", body.school_id)) throw badRequest("Choose a school");
  const platform = oneOf(body.platform, PLATFORMS, "Platform");
  const text = requireString(body.text, "Posts", 200_000);
  const chunks = (/^\s*-{3,}\s*$/m.test(text) ? text.split(/^\s*-{3,}\s*$/m) : text.split(/\n\s*\n\s*\n+/)).map((chunk) => chunk.trim()).filter((chunk) => chunk.length > 15);
  if (!chunks.length) throw badRequest("No posts were found in the text");
  const take = roomFor(body.school_id, chunks.length);
  for (const caption of chunks.slice(0, take)) {
    insert("reference_posts", { id: uid("ref"), school_id: body.school_id, platform, caption: caption.slice(0, 8000), metrics: {}, source: "manual", pinned: false, status: "ready", created_at: now() });
  }
  logActivity({ user: ctx.user, school_id: body.school_id, type: "knowledge.post", title: `Added ${take} post example${take === 1 ? "" : "s"}` });
  return { imported: take, skipped: chunks.length - take };
});

/** Screenshots of published posts. The brain reads each one: the caption word for word, and how the post looks. */
route("POST", "reference-posts/screenshots", async (ctx) => {
  const form = await ctx.form();
  const schoolId = String(form.get("school_id") ?? "");
  if (!find("schools", schoolId)) throw badRequest("Choose a school");
  const platformValue = form.get("platform");
  const platform = platformValue ? oneOf(platformValue, PLATFORMS, "Platform") : "instagram";
  const files = form.getAll("files").filter((item): item is File => item instanceof File);
  if (!files.length) throw badRequest("Choose one or more screenshots");
  const take = roomFor(schoolId, files.length);
  const ids: string[] = [];
  for (const file of files.slice(0, take)) {
    const mime = guessMime(file.name, file.type);
    if (!/^image\/(png|jpe?g|webp|gif)$/.test(mime)) throw badRequest(`“${file.name}” is not a PNG, JPG or WebP image`);
    if (file.size > 15 * 1024 * 1024) throw badRequest(`“${file.name}” is larger than 15 MB`);
    const stored = await storeBuffer(Buffer.from(await file.arrayBuffer()), `examples/${schoolId}`, file.name, mime);
    const id = uid("ref");
    insert("reference_posts", { id, school_id: schoolId, platform, caption: "", metrics: {}, source: "screenshot", pinned: false, image_path: stored.path, image_mime: mime, status: "unread", created_at: now() });
    ids.push(id);
  }
  logActivity({ user: ctx.user, school_id: schoolId, type: "knowledge.post", title: `Added ${ids.length} post screenshot${ids.length === 1 ? "" : "s"} as examples` });
  return { added: ids.length, skipped: files.length - take, job: startExampleReading(ids, schoolId, ctx.user) };
});

route("POST", "reference-posts/:id/read", (ctx) => {
  const post = example(ctx.params.id);
  if (!post?.image_path) throw notFound("Screenshot not found");
  return { job: startExampleReading([post.id], post.school_id, ctx.user) };
});

route("GET", "reference-posts/:id/image", (ctx) => {
  const post = example(ctx.params.id);
  if (!post?.image_path) throw notFound("Screenshot not found");
  return fileResponse(uploadPath(post.image_path), post.image_mime ?? "image/png", ctx.req);
});

route("PATCH", "reference-posts/:id", async (ctx) => {
  const post = example(ctx.params.id);
  if (!post) throw notFound("Post not found");
  const body = await ctx.json();
  const patch = pick(body, ["caption", "url", "pinned", "posted_at", "metrics", "notes"]);
  if ("platform" in body) patch.platform = oneOf(body.platform, PLATFORMS, "Platform");
  if ("media_type" in body) patch.media_type = body.media_type ? oneOf(body.media_type, FORMATS, "Format") : null;
  // A caption typed by hand makes a screenshot usable even when it could not be read.
  if (typeof patch.caption === "string" && patch.caption.trim() && post.status !== "ready") {
    patch.status = "ready";
    patch.error = null;
  }
  update("reference_posts", post.id, patch);
  return presentExample(example(post.id)!);
});

route("DELETE", "reference-posts/:id", (ctx) => {
  const post = example(ctx.params.id);
  if (post) {
    removeStored(post.image_path);
    remove("reference_posts", post.id);
  }
  return { ok: true };
});

route("GET", "knowledge/summary", (ctx) => {
  const school = ctx.query.get("school");
  const filter = school ? "WHERE school_id = ?" : "";
  const and = school ? "AND school_id = ?" : "";
  const params = school ? [school] : [];
  const count = (sql: string) => get<{ n: number }>(sql, ...params)?.n ?? 0;
  return {
    events: count(`SELECT COUNT(*) AS n FROM events WHERE archived = 0 ${and}`),
    highlighted: count(`SELECT COUNT(*) AS n FROM events WHERE archived = 0 AND highlight = 1 ${and}`),
    photos: count(`SELECT COUNT(*) AS n FROM media WHERE removed = 0 AND kind = 'image' ${and}`),
    videos: count(`SELECT COUNT(*) AS n FROM media WHERE removed = 0 AND kind = 'video' ${and}`),
    analysed: count(`SELECT COUNT(*) AS n FROM media WHERE removed = 0 AND analyzed_at IS NOT NULL ${and}`),
    posts: count(`SELECT COUNT(*) AS n FROM reference_posts ${filter}`),
    instructions: get<{ n: number }>(school ? "SELECT COUNT(*) AS n FROM instructions WHERE enabled = 1 AND (scope = 'all' OR scope = ?)" : "SELECT COUNT(*) AS n FROM instructions WHERE enabled = 1", ...params)?.n ?? 0,
    assets: count(`SELECT COUNT(*) AS n FROM assets ${filter}`),
  };
});

