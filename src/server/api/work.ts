// Endpoints for the three production tools: Post Ideas, Post Generator and Brief Generator.
import type { Brief, EventItem, Idea, Platform, Post, School, Visual } from "@/lib/types";
import { BRIEF_DELIVERABLES, CANVASES, type CanvasId } from "@/lib/constants";
import { logActivity } from "../activity";
import { contentLanguage, sanitizeVisual } from "../ai/create";
import { applyEdits, nextLook, preparePhotos, renderSlide, renderSlides } from "../design/render";
import { LOOKS, type SlideSpec, lookName, normalizeSpec, photosOf } from "../design/spec";
import { all, find, get, insert, list, remove, update } from "../db";
import { badRequest, notFound, oneOf, requireString, route } from "../http";
import { uploadPath } from "../paths";
import { createPost, startBriefRun, startPlan, startPostRun } from "../pipeline";
import { getSettings } from "../settings";
import { fileResponse, removeStored, storeBuffer } from "../storage";
import { addDays, isISODate, now, pick, todayIn, uid } from "../util";

const FORMATS = ["video", "carousel", "static", "story"] as const;
const PLATFORMS = ["instagram", "facebook", "linkedin"] as const;

function platformList(value: unknown, fallback: Platform[]): Platform[] {
  if (!Array.isArray(value)) return fallback;
  const picked = value.filter((item): item is Platform => PLATFORMS.includes(item as Platform));
  return picked.length ? [...new Set(picked)] : fallback;
}

function idList(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string").slice(0, 60) : [];
}

/** "English", "Georgian" or "Both"; anything else means "use the school's default". */
function languageOrNull(value: unknown): string | null {
  return typeof value === "string" && /^(english|georgian|both)$/i.test(value.trim()) ? value.trim()[0].toUpperCase() + value.trim().slice(1).toLowerCase() : null;
}

function timeOrNull(value: unknown): string | null {
  return typeof value === "string" && /^\d{2}:\d{2}$/.test(value) ? value : null;
}

// ---- Post ideas -------------------------------------------------------------------

const IDEA_SELECT = `SELECT i.*, e.title AS event_title, e.highlight AS event_highlight FROM ideas i LEFT JOIN events e ON e.id = i.event_id`;
const presentIdea = (idea: Idea & { event_highlight?: unknown }): Idea => ({ ...idea, event_highlight: !!idea.event_highlight });

route("GET", "ideas", (ctx) => {
  const where: string[] = [];
  const params: unknown[] = [];
  const school = ctx.query.get("school");
  if (school) {
    where.push("i.school_id = ?");
    params.push(school);
  }
  const status = ctx.query.get("status");
  if (status) {
    const values = status.split(",");
    where.push(`i.status IN (${values.map(() => "?").join(",")})`);
    params.push(...values);
  } else {
    where.push("i.status != 'dismissed'");
  }
  const from = ctx.query.get("from");
  const to = ctx.query.get("to");
  if (isISODate(from)) {
    where.push("i.scheduled_on >= ?");
    params.push(from);
  }
  if (isISODate(to)) {
    where.push("i.scheduled_on <= ?");
    params.push(to);
  }
  if (ctx.query.get("event")) {
    where.push("i.event_id = ?");
    params.push(ctx.query.get("event"));
  }
  return list<Idea>("ideas", `${IDEA_SELECT} ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY i.scheduled_on IS NULL, i.scheduled_on, i.scheduled_time, i.created_at LIMIT 600`, ...params).map(presentIdea);
});

route("POST", "ideas", async (ctx) => {
  const body = await ctx.json();
  if (!find("schools", body.school_id)) throw badRequest("Choose a school");
  const settings = getSettings();
  const id = uid("idea");
  insert("ideas", {
    id,
    school_id: body.school_id,
    event_id: body.event_id && find("events", body.event_id) ? body.event_id : null,
    title: requireString(body.title, "Title", 200),
    format: oneOf(body.format, FORMATS, "Format"),
    phase: body.phase ?? null,
    platforms: platformList(body.platforms, settings.planner.defaultPlatforms),
    scheduled_on: isISODate(body.scheduled_on) ? body.scheduled_on : null,
    scheduled_time: timeOrNull(body.scheduled_time),
    hook: body.hook ?? null,
    concept: body.concept ?? null,
    caption_angle: body.caption_angle ?? null,
    media_ids: idList(body.media_ids),
    needs_production: !!body.needs_production,
    language: languageOrNull(body.language),
    status: "scheduled",
    origin: "manual",
    created_by: ctx.user.id,
    created_at: now(),
    updated_at: now(),
  });
  logActivity({ user: ctx.user, school_id: body.school_id, type: "ideas.added", entity: "idea", entity_id: id, title: `Added post idea “${body.title}”`, detail: body.scheduled_on ?? null });
  return presentIdea(list<Idea>("ideas", `${IDEA_SELECT} WHERE i.id = ?`, id)[0]);
});

route("POST", "ideas/plan", async (ctx) => {
  const body = await ctx.json();
  if (!find("schools", body.school_id)) throw badRequest("Choose one school to plan for");
  const today = todayIn(getSettings().timezone);
  const from = isISODate(body.from) ? body.from : today;
  const to = isISODate(body.to) ? body.to : addDays(from, 27);
  if (to < from) throw badRequest("The end of the range is before its start");
  if (addDays(from, 92) < to) throw badRequest("Plan at most three months at a time");
  const format = oneOf(body.format, ["video", "static", "carousel"] as const, "Format");
  return startPlan(
    { school_id: body.school_id, from, to, event_ids: idList(body.event_ids), note: typeof body.note === "string" ? body.note.slice(0, 2000) : null, per_week: Number(body.per_week) || null, language: languageOrNull(body.language), format },
    ctx.user,
  );
});

route("GET", "ideas/:id", (ctx) => {
  const idea = list<Idea>("ideas", `${IDEA_SELECT} WHERE i.id = ?`, ctx.params.id)[0];
  if (!idea) throw notFound("Idea not found");
  return presentIdea(idea);
});

route("PATCH", "ideas/:id", async (ctx) => {
  const idea = find<Idea>("ideas", ctx.params.id);
  if (!idea) throw notFound("Idea not found");
  const body = await ctx.json();
  const patch = pick(body, ["title", "hook", "concept", "caption_angle", "phase", "needs_production", "media_ids"]);
  if ("format" in body) patch.format = oneOf(body.format, FORMATS, "Format");
  if ("status" in body) patch.status = oneOf(body.status, ["scheduled", "generated", "published", "dismissed"] as const, "Status");
  if ("platforms" in body) patch.platforms = platformList(body.platforms, idea.platforms);
  if ("scheduled_on" in body) patch.scheduled_on = isISODate(body.scheduled_on) ? body.scheduled_on : null;
  if ("scheduled_time" in body) patch.scheduled_time = timeOrNull(body.scheduled_time);
  if ("event_id" in body) patch.event_id = body.event_id && find("events", body.event_id) ? body.event_id : null;
  if ("language" in body) patch.language = languageOrNull(body.language);
  update("ideas", idea.id, { ...patch, updated_at: now() });
  // Keep the generated post's slot in step with the plan.
  if (idea.post_id && ("scheduled_on" in patch || "scheduled_time" in patch)) {
    update("posts", idea.post_id, pick(patch, ["scheduled_on", "scheduled_time"]));
  }
  if (patch.status === "dismissed") logActivity({ user: ctx.user, school_id: idea.school_id, type: "ideas.dismissed", title: `Dismissed idea “${idea.title}”` });
  else if ("scheduled_on" in patch && patch.scheduled_on !== idea.scheduled_on) {
    logActivity({ user: ctx.user, school_id: idea.school_id, type: "ideas.rescheduled", entity: "idea", entity_id: idea.id, title: `Moved “${idea.title}” to ${patch.scheduled_on ?? "unscheduled"}` });
  }
  return presentIdea(list<Idea>("ideas", `${IDEA_SELECT} WHERE i.id = ?`, idea.id)[0]);
});

route("DELETE", "ideas/:id", (ctx) => {
  remove("ideas", ctx.params.id);
  return { ok: true };
});

/** Turns a scheduled idea into a post and starts generating it. */
route("POST", "ideas/:id/post", async (ctx) => {
  const idea = find<Idea>("ideas", ctx.params.id);
  if (!idea) throw notFound("Idea not found");
  const body = await ctx.json().catch(() => ({}));
  const existing = find<Post>("posts", idea.post_id);
  if (existing) return existing;
  return createPost(
    {
      school_id: idea.school_id,
      event_id: idea.event_id,
      idea_id: idea.id,
      title: idea.title,
      media_type: idea.format,
      mode: body.mode === "copy" ? "copy" : "full",
      platforms: idea.platforms,
      language: languageOrNull(body.language) ?? idea.language,
      direction: typeof body.direction === "string" ? body.direction : null,
      media_ids: idea.media_ids,
      scheduled_on: idea.scheduled_on,
      scheduled_time: idea.scheduled_time,
    },
    ctx.user,
  );
});

// ---- Posts ------------------------------------------------------------------------

type VisualRow = Omit<Visual, "image_url" | "export_url"> & { path: string | null; export_path: string | null };
const presentVisual = ({ path, export_path, ...visual }: VisualRow): Visual => ({
  ...visual,
  image_url: path ? `/api/visuals/${visual.id}/image?v=${encodeURIComponent(visual.updated_at)}` : null,
  export_url: export_path ? `/api/visuals/${visual.id}/export?v=${encodeURIComponent(visual.updated_at)}` : null,
});

function visualsOf(postId: string): Visual[] {
  return list<VisualRow>("visuals", "SELECT * FROM visuals WHERE post_id = ? ORDER BY idx", postId).map(presentVisual);
}

const POST_SELECT = `SELECT p.*, e.title AS event_title FROM posts p LEFT JOIN events e ON e.id = p.event_id`;

route("GET", "posts", (ctx) => {
  const where: string[] = [];
  const params: unknown[] = [];
  const school = ctx.query.get("school");
  if (school) {
    where.push("p.school_id = ?");
    params.push(school);
  }
  const status = ctx.query.get("status");
  if (status) {
    const values = status.split(",");
    where.push(`p.status IN (${values.map(() => "?").join(",")})`);
    params.push(...values);
  }
  const posts = list<Post>("posts", `${POST_SELECT} ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY p.updated_at DESC LIMIT 200`, ...params);
  const covers = new Map<string, Visual>();
  if (posts.length) {
    const rows = list<VisualRow>("visuals", `SELECT * FROM visuals WHERE idx = 0 AND post_id IN (${posts.map(() => "?").join(",")})`, ...posts.map((p) => p.id));
    for (const row of rows) covers.set(row.post_id, presentVisual(row));
  }
  return posts.map((post) => ({ ...post, cover: covers.get(post.id) ?? null }));
});

route("POST", "posts", async (ctx) => {
  const body = await ctx.json();
  if (!find("schools", body.school_id)) throw badRequest("Choose one school for this post");
  const settings = getSettings();
  return createPost(
    {
      school_id: body.school_id,
      event_id: body.event_id && find("events", body.event_id) ? body.event_id : null,
      idea_id: null,
      title: typeof body.title === "string" ? body.title.slice(0, 200) : null,
      media_type: oneOf(body.media_type, FORMATS, "Media type"),
      mode: oneOf(body.mode, ["copy", "full"] as const, "Output"),
      platforms: platformList(body.platforms, settings.planner.defaultPlatforms),
      language: languageOrNull(body.language),
      direction: typeof body.direction === "string" ? body.direction.slice(0, 4000) : null,
      media_ids: idList(body.media_ids),
      graphic: !!body.graphic,
      scheduled_on: isISODate(body.scheduled_on) ? body.scheduled_on : null,
      scheduled_time: timeOrNull(body.scheduled_time),
    },
    ctx.user,
  );
});

route("GET", "posts/:id", (ctx) => {
  const post = list<Post>("posts", `${POST_SELECT} WHERE p.id = ?`, ctx.params.id)[0];
  if (!post) throw notFound("Post not found");
  return { ...post, visuals: visualsOf(post.id) };
});

route("PATCH", "posts/:id", async (ctx) => {
  const post = find<Post>("posts", ctx.params.id);
  if (!post) throw notFound("Post not found");
  const body = await ctx.json();
  const patch = pick(body, ["title", "copy", "direction"]);
  if ("language" in body) patch.language = languageOrNull(body.language);
  if ("status" in body) patch.status = oneOf(body.status, ["draft", "approved", "published"] as const, "Status");
  if ("mode" in body) patch.mode = oneOf(body.mode, ["copy", "full"] as const, "Output");
  if ("platforms" in body) patch.platforms = platformList(body.platforms, post.platforms);
  if ("scheduled_on" in body) patch.scheduled_on = isISODate(body.scheduled_on) ? body.scheduled_on : null;
  if ("scheduled_time" in body) patch.scheduled_time = timeOrNull(body.scheduled_time);
  if ("media_ids" in body) patch.media_ids = idList(body.media_ids);
  if ("graphic" in body) patch.graphic = !!body.graphic;
  update("posts", post.id, { ...patch, updated_at: now() });
  if (patch.status && patch.status !== post.status) {
    logActivity({ user: ctx.user, school_id: post.school_id, type: `post.${patch.status}`, entity: "post", entity_id: post.id, title: `Marked “${post.title}” as ${patch.status}` });
    if (post.idea_id && patch.status === "published") update("ideas", post.idea_id, { status: "published", updated_at: now() });
  } else if ("copy" in patch) {
    logActivity({ user: ctx.user, school_id: post.school_id, type: "post.edited", entity: "post", entity_id: post.id, title: `Edited the copy of “${post.title}”` });
  }
  const fresh = list<Post>("posts", `${POST_SELECT} WHERE p.id = ?`, post.id)[0];
  return { ...fresh, visuals: visualsOf(post.id) };
});

route("DELETE", "posts/:id", (ctx) => {
  const post = find<Post>("posts", ctx.params.id);
  if (!post) throw notFound("Post not found");
  for (const visual of all<{ path: string | null; export_path: string | null }>("SELECT path, export_path FROM visuals WHERE post_id = ?", post.id)) {
    removeStored(visual.path);
    removeStored(visual.export_path);
  }
  remove("posts", post.id);
  if (post.idea_id) update("ideas", post.idea_id, { status: "scheduled", post_id: null, updated_at: now() });
  logActivity({ user: ctx.user, school_id: post.school_id, type: "post.deleted", title: `Deleted post “${post.title}”` });
  return { ok: true };
});

route("POST", "posts/:id/run", async (ctx) => {
  const post = find<Post>("posts", ctx.params.id);
  if (!post) throw notFound("Post not found");
  if (post.status === "generating") throw badRequest("This post is still being generated");
  const body = await ctx.json();
  const target = oneOf(body.target ?? "all", ["all", "copy", "visual", "translate"] as const, "Target");
  if (target === "translate" && !Object.keys(post.copy?.platforms ?? {}).length) throw badRequest("Write the copy first, then translate it.");
  if (target !== "copy" && target !== "translate" && post.mode === "copy" && body.mode !== "full") throw badRequest("This post is copy only. Switch it to copy and visual first.");
  if (body.mode === "full" && post.mode !== "full") update("posts", post.id, { mode: "full" });
  const canvas = body.canvas ? (oneOf(body.canvas, Object.keys(CANVASES) as CanvasId[], "Size") as CanvasId) : null;
  startPostRun(post.id, ctx.user, {
    target,
    feedback: typeof body.feedback === "string" ? body.feedback.slice(0, 2000) : null,
    platform: body.platform ? oneOf(body.platform, PLATFORMS, "Platform") : null,
    slide: Number.isInteger(body.slide) ? body.slide : null,
    canvas,
  });
  const fresh = list<Post>("posts", `${POST_SELECT} WHERE p.id = ?`, post.id)[0];
  return { ...fresh, visuals: visualsOf(post.id) };
});

route("PATCH", "visuals/:id", async (ctx) => {
  const visual = find<VisualRow>("visuals", ctx.params.id);
  if (!visual) throw notFound("Visual not found");
  const body = await ctx.json();
  if (typeof body.html !== "string" || visual.kind !== "html") throw badRequest("Nothing to update");
  removeStored(visual.export_path);
  const post = find<Post>("posts", visual.post_id);
  const school = post ? find<School>("schools", post.school_id) : undefined;
  if (visual.spec && post && school) {
    // A layout keeps its design: the typed words go into its spec and it is drawn again, so the
    // text fits and every other size of the visual gets the same words.
    const spec = applyEdits(normalizeSpec(visual.spec as Partial<SlideSpec>), body.html.slice(0, 400_000), { before: visual.html ?? "", width: visual.width, height: visual.height });
    const all = list<VisualRow>("visuals", "SELECT * FROM visuals WHERE post_id = ? ORDER BY idx", post.id);
    const georgian = contentLanguage(post.language, school).primary === "Georgian";
    const photos = await preparePhotos(photosOf(spec));
    const html = renderSlide(spec, { school, georgian, width: visual.width, height: visual.height, photos, index: visual.idx, total: all.length, seed: post.id });
    update("visuals", visual.id, { html, spec, export_path: null, updated_at: now() });
  } else {
    update("visuals", visual.id, { html: sanitizeVisual(body.html.slice(0, 400_000)), export_path: null, updated_at: now() });
  }
  return presentVisual(find<VisualRow>("visuals", visual.id)!);
});

/**
 * The post's visual drawn for another canvas, without saving: used to export the same design in
 * every size the networks need.
 */
route("GET", "posts/:id/render", async (ctx) => {
  const post = find<Post>("posts", ctx.params.id);
  if (!post) throw notFound("Post not found");
  const school = find<School>("schools", post.school_id);
  if (!school) throw notFound("School not found");
  const canvasId = oneOf(ctx.query.get("canvas") ?? "portrait", Object.keys(CANVASES) as CanvasId[], "Size") as CanvasId;
  const canvas = CANVASES[canvasId];
  const rows = list<VisualRow>("visuals", "SELECT * FROM visuals WHERE post_id = ? ORDER BY idx", post.id);
  if (!rows.length || rows.some((row) => !row.spec)) throw badRequest("This visual was not built from layouts, so it has only its own size. Redesign it to get every size.");
  const specs = rows.map((row) => normalizeSpec(row.spec as Partial<SlideSpec>));
  const georgian = contentLanguage(post.language, school).primary === "Georgian";
  const html = await renderSlides(specs, { school, georgian, width: canvas.width, height: canvas.height, seed: post.id });
  return { canvas: canvasId, width: canvas.width, height: canvas.height, slides: html.map((markup, idx) => ({ idx, html: markup })) };
});

/** Draws the post again in the next look (colour tone and photo shape): same words, no new design. */
route("POST", "posts/:id/restyle", async (ctx) => {
  const post = find<Post>("posts", ctx.params.id);
  if (!post) throw notFound("Post not found");
  if (post.status === "generating") throw badRequest("This post is still being generated");
  const school = find<School>("schools", post.school_id);
  if (!school) throw notFound("School not found");
  const rows = list<VisualRow>("visuals", "SELECT * FROM visuals WHERE post_id = ? ORDER BY idx", post.id);
  if (!rows.length || rows.some((row) => !row.spec)) throw badRequest("This visual was not built from layouts. Redesign it first to get new looks.");
  const specs = rows.map((row) => normalizeSpec(row.spec as Partial<SlideSpec>));
  const look = nextLook(school.id, specs[0].look ?? LOOKS[0]);
  for (const spec of specs) spec.look = look;
  const georgian = contentLanguage(post.language, school).primary === "Georgian";
  const html = await renderSlides(specs, { school, georgian, width: rows[0].width, height: rows[0].height, seed: post.id });
  rows.forEach((row, i) => {
    removeStored(row.export_path);
    update("visuals", row.id, { html: html[i], spec: specs[i], export_path: null, updated_at: now() });
  });
  update("posts", post.id, { updated_at: now() });
  const fresh = list<Post>("posts", `${POST_SELECT} WHERE p.id = ?`, post.id)[0];
  return { ...fresh, look: lookName(look), visuals: visualsOf(post.id) };
});

/**
 * Shows more of the photo: the post is drawn again as a full-photo cover, the words over the foot
 * of the picture; calling it again goes back to the layout it had.
 */
route("POST", "posts/:id/cover", async (ctx) => {
  const post = find<Post>("posts", ctx.params.id);
  if (!post) throw notFound("Post not found");
  if (post.status === "generating") throw badRequest("This post is still being generated");
  const school = find<School>("schools", post.school_id);
  if (!school) throw notFound("School not found");
  const rows = list<VisualRow>("visuals", "SELECT * FROM visuals WHERE post_id = ? ORDER BY idx", post.id);
  if (!rows.length || rows.some((row) => !row.spec)) throw badRequest("This visual was not built from layouts. Redesign it first.");
  const specs = rows.map((row) => normalizeSpec(row.spec as Partial<SlideSpec>));
  const body = await ctx.json().catch(() => ({}));
  const only = Number.isInteger(body.slide) ? (body.slide as number) : null;
  let changed = 0;
  specs.forEach((spec, i) => {
    if (only != null && i !== only) return;
    if (spec.cover) {
      spec.layout = spec.cover.from;
      delete spec.cover;
      changed++;
    } else if (photosOf(spec).length) {
      spec.cover = { from: spec.layout };
      changed++;
    }
  });
  if (!changed) throw badRequest("This visual has no photo to show more of. Choose a photo first.");
  const georgian = contentLanguage(post.language, school).primary === "Georgian";
  const html = await renderSlides(specs, { school, georgian, width: rows[0].width, height: rows[0].height, seed: post.id });
  rows.forEach((row, i) => {
    removeStored(row.export_path);
    update("visuals", row.id, { html: html[i], spec: specs[i], export_path: null, updated_at: now() });
  });
  update("posts", post.id, { updated_at: now() });
  const fresh = list<Post>("posts", `${POST_SELECT} WHERE p.id = ?`, post.id)[0];
  return { ...fresh, cover: !!specs[only ?? 0]?.cover, visuals: visualsOf(post.id) };
});

/** Brings back the text the marketer removed and puts moved blocks back where the layout had them. */
route("POST", "visuals/:id/reset-edits", async (ctx) => {
  const visual = find<VisualRow>("visuals", ctx.params.id);
  if (!visual || !visual.spec) throw notFound("Visual not found");
  const post = find<Post>("posts", visual.post_id);
  const school = post ? find<School>("schools", post.school_id) : undefined;
  if (!post || !school) throw notFound("Post not found");
  const spec = normalizeSpec(visual.spec as Partial<SlideSpec>);
  delete spec.hidden;
  delete spec.nudges;
  const all = list<VisualRow>("visuals", "SELECT * FROM visuals WHERE post_id = ? ORDER BY idx", post.id);
  const georgian = contentLanguage(post.language, school).primary === "Georgian";
  const photos = await preparePhotos(photosOf(spec));
  const html = renderSlide(spec, { school, georgian, width: visual.width, height: visual.height, photos, index: visual.idx, total: all.length, seed: post.id });
  removeStored(visual.export_path);
  update("visuals", visual.id, { html, spec, export_path: null, updated_at: now() });
  return presentVisual(find<VisualRow>("visuals", visual.id)!);
});

/** Draws layouts from specs as given, for previews and for checking the layouts themselves. */
route("POST", "design/preview", async (ctx) => {
  const body = await ctx.json();
  const school = find<School>("schools", requireString(body.school_id, "School"));
  if (!school) throw notFound("School not found");
  const canvasId = oneOf(body.canvas ?? "portrait", Object.keys(CANVASES) as CanvasId[], "Size") as CanvasId;
  const canvas = CANVASES[canvasId];
  const specs = (Array.isArray(body.specs) ? body.specs : []).slice(0, 12).map((spec: Partial<SlideSpec>) => normalizeSpec(spec));
  if (!specs.length) throw badRequest("No slides to draw");
  const georgian = contentLanguage(typeof body.language === "string" ? body.language : null, school).primary === "Georgian";
  const html = await renderSlides(specs, { school, georgian, width: canvas.width, height: canvas.height, seed: typeof body.seed === "string" ? body.seed : "preview" });
  return { canvas: canvasId, width: canvas.width, height: canvas.height, slides: html.map((markup, idx) => ({ idx, html: markup, spec: specs[idx] })) };
});

route("GET", "visuals/:id/image", (ctx) => {
  const visual = find<VisualRow>("visuals", ctx.params.id);
  if (!visual?.path) throw notFound("Image not found");
  return fileResponse(uploadPath(visual.path), /\.jpe?g$/i.test(visual.path) ? "image/jpeg" : "image/png", ctx.req);
});

route("GET", "visuals/:id/export", (ctx) => {
  const visual = find<VisualRow>("visuals", ctx.params.id);
  if (!visual?.export_path) throw notFound("No export yet");
  return fileResponse(uploadPath(visual.export_path), "image/png", ctx.req);
});

/** The browser renders a layout to PNG and hands the file back so it lands in the history. */
route("POST", "visuals/:id/export", async (ctx) => {
  const visual = find<VisualRow>("visuals", ctx.params.id);
  if (!visual) throw notFound("Visual not found");
  const form = await ctx.form();
  const file = form.get("file");
  if (!(file instanceof File) || file.size > 40 * 1024 * 1024) throw badRequest("Export failed");
  const stored = await storeBuffer(Buffer.from(await file.arrayBuffer()), "exports", "export.png", "image/png");
  removeStored(visual.export_path);
  update("visuals", visual.id, { export_path: stored.path });
  const post = find<Post>("posts", visual.post_id);
  const recent = post ? get<{ at: string }>("SELECT at FROM activity WHERE type = 'post.exported' AND entity_id = ? ORDER BY at DESC LIMIT 1", post.id) : undefined;
  const quiet = recent && Date.now() - new Date(recent.at).getTime() < 10 * 60_000;
  if (post && form.get("log") !== "0" && !quiet) {
    logActivity({ user: ctx.user, school_id: post.school_id, type: "post.exported", entity: "post", entity_id: post.id, title: `Exported visual from “${post.title}”`, meta: { visual_id: visual.id } });
  }
  return presentVisual(find<VisualRow>("visuals", visual.id)!);
});

// ---- Briefs -----------------------------------------------------------------------

const BRIEF_SELECT = `SELECT b.*, e.title AS event_title FROM briefs b LEFT JOIN events e ON e.id = b.event_id`;

route("GET", "briefs", (ctx) => {
  const school = ctx.query.get("school");
  return list<Brief>("briefs", `${BRIEF_SELECT} ${school ? "WHERE b.school_id = ?" : ""} ORDER BY b.updated_at DESC LIMIT 200`, ...(school ? [school] : []));
});

route("POST", "briefs", async (ctx) => {
  const body = await ctx.json();
  if (!find("schools", body.school_id)) throw badRequest("Choose one school for this brief");
  const event = find<EventItem>("events", body.event_id) ?? null;
  const idea = find<Idea>("ideas", body.idea_id) ?? null;
  const deliverable = BRIEF_DELIVERABLES.find((item) => item.id === body.deliverable) ?? BRIEF_DELIVERABLES[0];
  const id = uid("brf");
  const title = (typeof body.title === "string" && body.title.trim()) || `${event?.title ?? idea?.title ?? "Untitled"}: ${deliverable.label}`;
  insert("briefs", {
    id,
    school_id: body.school_id,
    event_id: event?.id ?? null,
    idea_id: idea?.id ?? null,
    title: title.slice(0, 200),
    deliverable: deliverable.id,
    specs: {
      aspect: typeof body.specs?.aspect === "string" ? body.specs.aspect : deliverable.aspect,
      duration: typeof body.specs?.duration === "string" ? body.specs.duration : deliverable.duration,
      platforms: platformList(body.specs?.platforms, ["instagram", "facebook"]),
    },
    wishes: typeof body.wishes === "string" ? body.wishes.slice(0, 8000) : null,
    language: languageOrNull(body.language),
    media_ids: idList(body.media_ids),
    content: "",
    status: "generating",
    stage: "Queued",
    deadline: isISODate(body.deadline) ? body.deadline : null,
    models: {},
    created_by: ctx.user.id,
    created_at: now(),
    updated_at: now(),
  });
  startBriefRun(id, ctx.user);
  return list<Brief>("briefs", `${BRIEF_SELECT} WHERE b.id = ?`, id)[0];
});

route("GET", "briefs/:id", (ctx) => {
  const brief = list<Brief>("briefs", `${BRIEF_SELECT} WHERE b.id = ?`, ctx.params.id)[0];
  if (!brief) throw notFound("Brief not found");
  return brief;
});

route("PATCH", "briefs/:id", async (ctx) => {
  const brief = find<Brief>("briefs", ctx.params.id);
  if (!brief) throw notFound("Brief not found");
  const body = await ctx.json();
  const patch = pick(body, ["title", "content", "wishes"]);
  if ("language" in body) patch.language = languageOrNull(body.language);
  if ("status" in body) patch.status = oneOf(body.status, ["draft", "final"] as const, "Status");
  if ("deadline" in body) patch.deadline = isISODate(body.deadline) ? body.deadline : null;
  update("briefs", brief.id, { ...patch, updated_at: now() });
  if (patch.status && patch.status !== brief.status) {
    logActivity({ user: ctx.user, school_id: brief.school_id, type: "brief.status", entity: "brief", entity_id: brief.id, title: `Marked brief “${brief.title}” as ${patch.status}` });
  } else if ("content" in patch) {
    logActivity({ user: ctx.user, school_id: brief.school_id, type: "brief.edited", entity: "brief", entity_id: brief.id, title: `Edited brief “${brief.title}”` });
  }
  return list<Brief>("briefs", `${BRIEF_SELECT} WHERE b.id = ?`, brief.id)[0];
});

route("POST", "briefs/:id/run", async (ctx) => {
  const brief = find<Brief>("briefs", ctx.params.id);
  if (!brief) throw notFound("Brief not found");
  if (brief.status === "generating") throw badRequest("This brief is still being written");
  const body = await ctx.json();
  startBriefRun(brief.id, ctx.user, typeof body.feedback === "string" ? body.feedback.slice(0, 3000) : null);
  return list<Brief>("briefs", `${BRIEF_SELECT} WHERE b.id = ?`, brief.id)[0];
});

route("DELETE", "briefs/:id", (ctx) => {
  const brief = find<Brief>("briefs", ctx.params.id);
  if (!brief) throw notFound("Brief not found");
  remove("briefs", brief.id);
  if (brief.idea_id) update("ideas", brief.idea_id, { brief_id: null, updated_at: now() });
  logActivity({ user: ctx.user, school_id: brief.school_id, type: "brief.deleted", title: `Deleted brief “${brief.title}”` });
  return { ok: true };
});

