import type { EventItem, MediaItem, ReferencePost, School } from "@/lib/types";
import { logActivity } from "../activity";
import { all, find, get, insert, list, remove, update } from "../db";
import { badRequest, notFound, oneOf, requireString, route } from "../http";
import { mediaForEvent, mediaRow, originalResponse, present, thumbResponse } from "../media";
import { startAnalysis } from "../pipeline";
import { getSettings } from "../settings";
import { dropVariants, guessMime, removeStored, storeUpload } from "../storage";
import { isISODate, now, pick, todayIn, uid } from "../util";

// ---- Events -----------------------------------------------------------------------

const EVENT_FIELDS = ["title", "starts_on", "ends_on", "time_text", "location", "purpose", "description", "audience", "key_messages", "highlight", "priority", "category", "archived"];
const LOCKABLE = ["title", "starts_on", "ends_on", "time_text", "location", "purpose", "description", "audience", "key_messages", "category"];

const EVENT_SELECT = `
  SELECT e.*,
    (SELECT COUNT(*) FROM media m WHERE m.event_id = e.id AND m.removed = 0 AND m.kind = 'image') AS images,
    (SELECT COUNT(*) FROM media m WHERE m.event_id = e.id AND m.removed = 0 AND m.kind = 'video') AS videos,
    (SELECT COUNT(*) FROM ideas i WHERE i.event_id = e.id AND i.status != 'dismissed') AS ideas,
    (SELECT COUNT(*) FROM posts p WHERE p.event_id = e.id) AS posts,
    (SELECT m.id FROM media m WHERE m.event_id = e.id AND m.removed = 0 ORDER BY (m.kind = 'image') DESC, m.name LIMIT 1) AS cover_id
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
  // Hand-edited fields of a Drive event are locked so the next sync does not overwrite them.
  if (event.source === "drive") {
    const locked = new Set(event.locked ?? []);
    for (const key of Object.keys(patch)) if (LOCKABLE.includes(key)) locked.add(key);
    patch.locked = [...locked];
  }
  update("events", event.id, { ...patch, updated_at: now() });
  if ("highlight" in patch && !!patch.highlight !== event.highlight) {
    logActivity({ user: ctx.user, school_id: event.school_id, type: "event.highlight", entity: "event", entity_id: event.id, title: `${patch.highlight ? "Highlighted" : "Removed highlight from"} “${event.title}”` });
  } else if (Object.keys(patch).some((key) => key !== "locked")) {
    logActivity({ user: ctx.user, school_id: event.school_id, type: "event.updated", entity: "event", entity_id: event.id, title: `Updated event “${(patch.title as string) ?? event.title}”`, detail: Object.keys(patch).filter((key) => key !== "locked").join(", ").replace(/_/g, " ") });
  }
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
  logActivity({ user: ctx.user, school_id: event.school_id, type: "event.deleted", title: `Deleted event “${event.title}”` });
  return { ok: true };
});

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
  return created;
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

route("DELETE", "media/:id", (ctx) => {
  const row = mediaRow(ctx.params.id);
  if (!row) throw notFound("Media not found");
  if (row.source === "drive") {
    // Drive stays the source of truth: hide it here; it returns if the file is still in the folder on the next sync.
    throw badRequest("This file lives in Google Drive. Remove it from the Drive folder and sync again.");
  }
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

// ---- Real posts -------------------------------------------------------------------

const PLATFORMS = ["instagram", "facebook", "linkedin"] as const;
const FORMATS = ["video", "carousel", "static", "story"] as const;

route("GET", "reference-posts", (ctx) => {
  const school = ctx.query.get("school");
  return list<ReferencePost>(
    "reference_posts",
    `SELECT * FROM reference_posts ${school ? "WHERE school_id = ?" : ""} ORDER BY pinned DESC, COALESCE(posted_at, created_at) DESC LIMIT 300`,
    ...(school ? [school] : []),
  );
});

route("POST", "reference-posts", async (ctx) => {
  const body = await ctx.json();
  if (!find("schools", body.school_id)) throw badRequest("Choose a school");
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
    created_at: now(),
  });
  logActivity({ user: ctx.user, school_id: body.school_id, type: "knowledge.post", entity: "reference_post", entity_id: id, title: "Added a real post to the style library" });
  return find<ReferencePost>("reference_posts", id);
});

/** Bulk paste: posts separated by a line containing only --- (or by two blank lines). */
route("POST", "reference-posts/import", async (ctx) => {
  const body = await ctx.json();
  if (!find("schools", body.school_id)) throw badRequest("Choose a school");
  const platform = oneOf(body.platform, PLATFORMS, "Platform");
  const text = requireString(body.text, "Posts", 200_000);
  const chunks = (/^\s*-{3,}\s*$/m.test(text) ? text.split(/^\s*-{3,}\s*$/m) : text.split(/\n\s*\n\s*\n+/)).map((chunk) => chunk.trim()).filter((chunk) => chunk.length > 15);
  if (!chunks.length) throw badRequest("No posts were found in the text");
  for (const caption of chunks.slice(0, 200)) {
    insert("reference_posts", { id: uid("ref"), school_id: body.school_id, platform, caption: caption.slice(0, 8000), metrics: {}, source: "manual", pinned: false, created_at: now() });
  }
  logActivity({ user: ctx.user, school_id: body.school_id, type: "knowledge.post", title: `Imported ${Math.min(chunks.length, 200)} real posts into the style library` });
  return { imported: Math.min(chunks.length, 200) };
});

route("PATCH", "reference-posts/:id", async (ctx) => {
  if (!find("reference_posts", ctx.params.id)) throw notFound("Post not found");
  const body = await ctx.json();
  const patch = pick(body, ["caption", "url", "pinned", "posted_at", "metrics"]);
  if ("platform" in body) patch.platform = oneOf(body.platform, PLATFORMS, "Platform");
  if ("media_type" in body) patch.media_type = body.media_type ? oneOf(body.media_type, FORMATS, "Format") : null;
  update("reference_posts", ctx.params.id, patch);
  return find<ReferencePost>("reference_posts", ctx.params.id);
});

route("DELETE", "reference-posts/:id", (ctx) => {
  remove("reference_posts", ctx.params.id);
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

