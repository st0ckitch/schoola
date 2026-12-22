// Long-running work, started from API handlers and run as background jobs.
import type { Brief, EventItem, Idea, Platform, Post, School, User, Visual } from "@/lib/types";
import { CANVASES, type CanvasId, MEDIA_TYPE_LABEL, defaultCanvas } from "@/lib/constants";
import { logActivity } from "./activity";
import { claudeConfigured } from "./ai/anthropic";
import { writeBrief } from "./ai/brief";
import { type PlanFormat, contentLanguage, copyEngine, designVisuals, planIdeas, renderImageVisual, translateCopy, writeCopy } from "./ai/create";
import { nextLook, renderSlides } from "./design/render";
import { type SlideSpec, normalizeSpec } from "./design/spec";
import { geminiConfigured } from "./ai/gemini";
import { analyzeImage, analyzeVideo, extractBrand, learnVoice, readPostScreenshot } from "./ai/understand";
import { all, find, get, insert, list, remove, run, update } from "./db";
import { type JobContext, describeError, startJob } from "./jobs";
import { mediaByIds } from "./media";
import { getSettings } from "./settings";
import { removeStored, storeBuffer } from "./storage";
import { addDays, mapLimit, now, uid } from "./util";
import { FONT_CATALOG } from "@/lib/fonts.generated";

type Actor = Pick<User, "id" | "name"> | null;

// ---- Posts --------------------------------------------------------------------

export interface PostRunOptions {
  target: "all" | "copy" | "visual" | "translate";
  feedback?: string | null;
  platform?: Platform | null;
  slide?: number | null;
  canvas?: CanvasId | null;
}

function canvasOf(visual: Pick<Visual, "width" | "height"> | undefined, fallback: CanvasId): CanvasId {
  if (!visual) return fallback;
  const match = Object.values(CANVASES).find((c) => c.width === visual.width && c.height === visual.height);
  return (match?.id as CanvasId) ?? fallback;
}

function upsertVisual(postId: string, idx: number, values: Partial<Visual> & { path?: string | null }) {
  const existing = get<{ id: string; path: string | null; export_path: string | null }>("SELECT id, path, export_path FROM visuals WHERE post_id = ? AND idx = ?", postId, idx);
  if (existing) {
    if (existing.path && existing.path !== values.path) removeStored(existing.path);
    removeStored(existing.export_path);
    update("visuals", existing.id, { ...values, export_path: null, updated_at: now() });
  } else {
    insert("visuals", { id: uid("vis"), post_id: postId, idx, ...values, created_at: now(), updated_at: now() });
  }
}

function trimVisuals(postId: string, keep: number) {
  for (const extra of all<{ id: string; path: string | null; export_path: string | null }>("SELECT id, path, export_path FROM visuals WHERE post_id = ? AND idx >= ?", postId, keep)) {
    removeStored(extra.path);
    removeStored(extra.export_path);
    remove("visuals", extra.id);
  }
}

async function runPost(postId: string, actor: Actor, options: PostRunOptions, job: JobContext) {
  const post = find<Post>("posts", postId);
  if (!post) throw new Error("Post not found");
  const school = find<School>("schools", post.school_id);
  if (!school) throw new Error("School not found");
  const event = find<EventItem>("events", post.event_id) ?? null;
  const idea = find<Idea>("ideas", post.idea_id) ?? null;
  const settings = getSettings();
  const stage = (text: string, progress?: number) => {
    job.stage(text, progress);
    update("posts", postId, { stage: text });
  };

  let copy = post.copy ?? {};
  let title = post.title;
  const models: Record<string, string> = { ...(post.models ?? {}) };
  let copyDone = !!Object.keys(copy.platforms ?? {}).length;
  try {
    if (options.target === "translate") {
      stage(`Translating the copy with ${copyEngine() === "gemini" ? "Gemini" : "Claude"}`, 0.3);
      const done = await translateCopy({ school, copy, language: post.language, title });
      copy = { ...copy, translation: done.translation };
      models.translation = done.model;
      update("posts", postId, { copy, models, status: "draft", stage: null, error: null, updated_at: now() });
      logActivity({ user: actor, school_id: post.school_id, type: "post.revised", entity: "post", entity_id: postId, title: `Translated “${title}” into ${done.translation.language}` });
      return { post_id: postId };
    }
    if (options.target !== "visual") {
      stage(`Writing the copy with ${copyEngine() === "gemini" ? "Gemini" : "Claude"}`, 0.15);
      const revise = !!options.feedback?.trim() && copyDone;
      const written = await writeCopy({
        school,
        event,
        idea,
        mediaType: post.media_type,
        platforms: post.platforms,
        language: post.language,
        direction: post.direction,
        mediaIds: post.media_ids,
        scheduledOn: post.scheduled_on,
        previous: revise ? copy : null,
        feedback: revise ? options.feedback : null,
      });
      // New words make the old translation stale.
      copy = { ...written.copy, translation: null };
      if (!title.trim() || title === "Untitled post") title = written.title || title;
      models.copy = written.model;
      copyDone = true;
      update("posts", postId, { copy, title, models, updated_at: now() });
    }

    if (post.mode === "full" && options.target !== "copy") {
      const existing = list<Visual & { path: string | null }>("visuals", "SELECT * FROM visuals WHERE post_id = ? ORDER BY idx", postId);
      const canvasId = options.canvas ?? canvasOf(existing[0], defaultCanvas(post.media_type));
      const canvas = CANVASES[canvasId];
      const request = {
        school,
        event,
        idea,
        mediaType: post.media_type,
        copy,
        title,
        language: post.language,
        direction: post.direction,
        mediaIds: post.media_ids,
        graphic: !!post.graphic,
        canvas: canvasId,
        scheduledOn: post.scheduled_on,
      };
      const specs = existing.map((visual) => (visual.kind === "html" && visual.spec ? normalizeSpec(visual.spec as Partial<SlideSpec>) : null));
      const drawn = specs.length > 0 && specs.every((spec): spec is SlideSpec => !!spec);

      if (settings.models.visualEngine === "gemini") {
        const total = options.slide != null ? 1 : post.media_type === "carousel" ? Math.max(1, copy.slides?.length ?? 1) : 1;
        let reference: Buffer | null = null;
        for (let i = 0; i < total; i++) {
          const slide = options.slide ?? i;
          stage(total > 1 ? `Generating image ${i + 1} of ${total} with Gemini` : "Generating the image with Gemini", 0.5 + (0.45 * i) / total);
          const image = await renderImageVisual({ ...request, direction: [post.direction, options.feedback].filter(Boolean).join("\n") || null }, slide, slide > 0 ? reference : null);
          if (slide === 0) reference = image.data;
          const stored = await storeBuffer(image.data, "visuals", `visual.${image.mime.split("/")[1] ?? "png"}`, image.mime);
          upsertVisual(postId, slide, { kind: "image", width: canvas.width, height: canvas.height, html: null, spec: null, path: stored.path, note: null });
          models.visual = image.model;
        }
        if (options.slide == null) trimVisuals(postId, total);
      } else {
        const georgian = contentLanguage(post.language, school).primary === "Georgian";
        const draw = (slides: SlideSpec[]) => renderSlides(slides, { school, georgian, width: canvas.width, height: canvas.height, seed: postId });
        if (drawn && options.canvas && !options.feedback?.trim() && options.slide == null) {
          // Another size of the same design needs no new design: the layouts are drawn again.
          stage("Drawing the visual in the new size", 0.7);
          const html = await draw(specs as SlideSpec[]);
          html.forEach((markup, idx) => upsertVisual(postId, idx, { kind: "html", width: canvas.width, height: canvas.height, html: markup, spec: specs[idx], path: null, note: existing[idx]?.note ?? null }));
        } else {
          stage("Designing the visual with Claude", 0.5);
          const revising = drawn && (!!options.feedback?.trim() || options.slide != null);
          const designed = await designVisuals({ ...request, current: revising ? (specs as SlideSpec[]) : undefined, feedback: options.feedback, only: options.slide ?? null });
          stage("Drawing the layouts", 0.9);
          // A revision keeps the post's look; a new design takes the next one in the rotation.
          const look = (revising && (specs as SlideSpec[])[0]?.look) || nextLook(school.id);
          for (const spec of designed.specs) spec.look = look;
          if (options.slide != null && drawn) {
            const next = (specs as SlideSpec[]).slice();
            next[options.slide] = designed.specs[0];
            const html = await draw(next);
            upsertVisual(postId, options.slide, { kind: "html", width: canvas.width, height: canvas.height, html: html[options.slide], spec: next[options.slide], path: null, note: next[options.slide].note || null });
          } else {
            const html = await draw(designed.specs);
            html.forEach((markup, idx) => upsertVisual(postId, idx, { kind: "html", width: canvas.width, height: canvas.height, html: markup, spec: designed.specs[idx], path: null, note: designed.specs[idx].note || null }));
            trimVisuals(postId, designed.specs.length);
          }
          models.visual = designed.model;
        }
      }
    }

    update("posts", postId, { status: "draft", stage: null, error: null, models, updated_at: now() });
    if (idea && idea.status === "scheduled") update("ideas", idea.id, { status: "generated", post_id: postId, updated_at: now() });
    logActivity({
      user: actor,
      school_id: post.school_id,
      type: options.target === "all" && !options.feedback ? "post.generated" : "post.revised",
      entity: "post",
      entity_id: postId,
      title: `${options.target === "all" && !options.feedback ? "Generated" : "Revised"} ${MEDIA_TYPE_LABEL[post.media_type].toLowerCase()} post “${title}”`,
      detail: [event?.title, post.mode === "full" ? "copy and visual" : "copy only", post.platforms.join(", ")].filter(Boolean).join(" · "),
      meta: { models, target: options.target },
    });
    return { post_id: postId };
  } catch (error) {
    const message = describeError(error);
    // Copy that was already written stays usable; only the failed half needs a retry.
    update("posts", postId, {
      status: copyDone ? "draft" : "failed",
      stage: null,
      error: copyDone && options.target !== "copy" ? `The visual could not be generated. ${message}` : message,
      updated_at: now(),
    });
    throw error;
  }
}

export function startPostRun(postId: string, actor: Actor, options: PostRunOptions) {
  const post = find<Post>("posts", postId);
  if (!post) throw new Error("Post not found");
  update("posts", postId, { status: "generating", stage: "Reading the knowledge base", error: null, updated_at: now() });
  return startJob({ type: "post.generate", label: `Generating “${post.title}”`, school_id: post.school_id, entity_id: postId, user: actor }, (job) => runPost(postId, actor, options, job));
}

export interface NewPost {
  school_id: string;
  event_id?: string | null;
  idea_id?: string | null;
  title?: string | null;
  media_type: Post["media_type"];
  mode: Post["mode"];
  platforms: Platform[];
  language?: string | null;
  direction?: string | null;
  media_ids?: string[];
  graphic?: boolean;
  scheduled_on?: string | null;
  scheduled_time?: string | null;
}

export function createPost(input: NewPost, actor: Actor): Post {
  const id = uid("post");
  insert("posts", {
    id,
    school_id: input.school_id,
    event_id: input.event_id ?? null,
    idea_id: input.idea_id ?? null,
    title: input.title?.trim() || "Untitled post",
    media_type: input.media_type,
    mode: input.mode,
    platforms: input.platforms,
    language: input.language ?? null,
    direction: input.direction?.trim() || null,
    media_ids: input.graphic ? [] : (input.media_ids ?? []),
    graphic: !!input.graphic,
    copy: {},
    status: "generating",
    stage: "Queued",
    scheduled_on: input.scheduled_on ?? null,
    scheduled_time: input.scheduled_time ?? null,
    models: {},
    created_by: actor?.id ?? null,
    created_at: now(),
    updated_at: now(),
  });
  if (input.idea_id) update("ideas", input.idea_id, { post_id: id, updated_at: now() });
  startPostRun(id, actor, { target: "all" });
  return find<Post>("posts", id)!;
}

// ---- Ideas --------------------------------------------------------------------

export interface PlanRequest {
  school_id: string;
  from: string;
  to: string;
  event_ids?: string[] | null;
  note?: string | null;
  per_week?: number | null;
  language?: string | null;
  /** Reel, static post or carousel: the marketer's choice for every idea in the plan. */
  format: PlanFormat;
}

export function startPlan(request: PlanRequest, actor: Actor) {
  const school = find<School>("schools", request.school_id);
  if (!school) throw new Error("School not found");
  return startJob({ type: "ideas.plan", label: `Planning posts for ${school.short_name}`, school_id: school.id, user: actor }, async (job) => {
    const settings = getSettings();
    job.stage("Reading events and media", 0.1);
    let events: EventItem[];
    if (request.event_ids?.length) {
      events = list<EventItem>("events", `SELECT * FROM events WHERE school_id = ? AND id IN (${request.event_ids.map(() => "?").join(",")}) ORDER BY starts_on`, school.id, ...request.event_ids);
    } else {
      // Events just outside the window still matter: a recap can fall inside it, and so can a teaser.
      events = list<EventItem>(
        "events",
        "SELECT * FROM events WHERE school_id = ? AND archived = 0 AND starts_on IS NOT NULL AND COALESCE(ends_on, starts_on) >= ? AND starts_on <= ? ORDER BY starts_on LIMIT 40",
        school.id,
        addDays(request.from, -3),
        addDays(request.to, 10),
      );
    }
    const existing = list<Idea>(
      "ideas",
      "SELECT * FROM ideas WHERE school_id = ? AND status != 'dismissed' AND scheduled_on >= ? AND scheduled_on <= ? ORDER BY scheduled_on",
      school.id,
      addDays(request.from, -7),
      addDays(request.to, 7),
    );
    // Events that already have an idea or a post get no other: one event, one post.
    const covered = events.length
      ? all<{ id: string }>(
          `SELECT DISTINCT event_id AS id FROM ideas WHERE status != 'dismissed' AND event_id IN (${events.map(() => "?").join(",")})
           UNION SELECT DISTINCT event_id AS id FROM posts WHERE event_id IN (${events.map(() => "?").join(",")})`,
          ...events.map((event) => event.id),
          ...events.map((event) => event.id),
        ).map((row) => row.id)
      : [];
    job.stage("Claude is building the plan", 0.35);
    const plan = await planIdeas({
      covered,
      school,
      from: request.from,
      to: request.to,
      events,
      existing,
      note: request.note,
      perWeek: request.per_week ?? settings.planner.postsPerWeek,
      platforms: settings.planner.defaultPlatforms,
      language: request.language,
      format: request.format,
    });
    job.stage("Scheduling", 0.9);
    const batch = uid("batch");
    const mediaIds = new Set(all<{ id: string }>("SELECT id FROM media WHERE school_id = ? AND removed = 0", school.id).map((m) => m.id));
    for (const idea of plan.ideas) {
      insert("ideas", {
        id: uid("idea"),
        school_id: school.id,
        event_id: idea.event_id,
        title: idea.title,
        format: idea.format,
        phase: idea.phase,
        platforms: idea.platforms,
        scheduled_on: idea.date,
        scheduled_time: idea.time,
        hook: idea.hook,
        concept: idea.concept,
        caption_angle: idea.caption_angle,
        rationale: idea.rationale,
        media_ids: idea.media_ids.filter((id) => mediaIds.has(id)),
        needs_production: idea.needs_production,
        language: request.language ?? null,
        status: "scheduled",
        origin: "ai",
        batch_id: batch,
        created_by: actor?.id ?? null,
        created_at: now(),
        updated_at: now(),
      });
    }
    const videos = plan.ideas.filter((idea) => idea.format === "video").length;
    logActivity({
      user: actor,
      school_id: school.id,
      type: "ideas.planned",
      entity: "batch",
      entity_id: batch,
      title: `Planned ${plan.ideas.length} post${plan.ideas.length === 1 ? "" : "s"} for ${school.short_name}`,
      detail: `${request.from} to ${request.to} · ${videos} video${videos === 1 ? "" : "s"} · ${plan.summary}`,
      meta: { from: request.from, to: request.to, count: plan.ideas.length },
    });
    return { count: plan.ideas.length, summary: plan.summary, batch };
  });
}

// ---- Briefs -------------------------------------------------------------------

export function startBriefRun(briefId: string, actor: Actor, feedback?: string | null) {
  const brief = find<Brief>("briefs", briefId);
  if (!brief) throw new Error("Brief not found");
  update("briefs", briefId, { status: "generating", stage: "Preparing", error: null, updated_at: now() });
  return startJob({ type: "brief.generate", label: `Writing brief “${brief.title}”`, school_id: brief.school_id, entity_id: briefId, user: actor }, async (job) => {
    const stage = (text: string, progress?: number) => {
      job.stage(text, progress);
      update("briefs", briefId, { stage: text });
    };
    const previous = brief.content;
    try {
      const school = find<School>("schools", brief.school_id);
      if (!school) throw new Error("School not found");
      const media = mediaByIds(brief.media_ids);
      const warnings: string[] = [];

      // The brief is only as good as what we know about the footage, so review it first.
      const videos = media.filter((item) => item.kind === "video" && !item.analysis);
      if (videos.length && geminiConfigured()) {
        for (let i = 0; i < videos.length; i++) {
          stage(`Watching footage ${i + 1} of ${videos.length}: ${videos[i].name}`, 0.05 + (0.4 * i) / videos.length);
          try {
            await analyzeVideo(videos[i].id);
          } catch (error) {
            warnings.push(`${videos[i].name}: ${describeError(error)}`);
          }
        }
      } else if (videos.length) {
        warnings.push("Gemini is not connected, so the video files were not watched. The brief is based on file names and the event notes only.");
      }

      stage("Claude is writing the brief", 0.5);
      let text = "";
      let lastSave = 0;
      const result = await writeBrief(
        { brief: find<Brief>("briefs", briefId)!, school, event: find<EventItem>("events", brief.event_id) ?? null, idea: find<Idea>("ideas", brief.idea_id) ?? null, feedback },
        (delta) => {
          text += delta;
          // Save as it streams so the page can show the brief being written.
          if (Date.now() - lastSave > 600) {
            lastSave = Date.now();
            update("briefs", briefId, { content: text });
          }
        },
      );
      const models = { ...(brief.models ?? {}), brief: result.model };
      update("briefs", briefId, {
        content: result.text.trim(),
        status: "draft",
        stage: null,
        error: warnings.length ? warnings.join(" ") : result.truncated ? "The brief was cut off before the end. Ask for a revision to finish it." : null,
        models,
        updated_at: now(),
      });
      if (brief.idea_id) update("ideas", brief.idea_id, { brief_id: briefId, updated_at: now() });
      logActivity({
        user: actor,
        school_id: brief.school_id,
        type: feedback ? "brief.revised" : "brief.generated",
        entity: "brief",
        entity_id: briefId,
        title: `${feedback ? "Revised" : "Wrote"} production brief “${brief.title}”`,
        detail: `${media.filter((m) => m.kind === "video").length} videos and ${media.filter((m) => m.kind === "image").length} photos reviewed`,
      });
      return { brief_id: briefId };
    } catch (error) {
      update("briefs", briefId, { status: previous.trim() ? "draft" : "failed", content: previous, stage: null, error: describeError(error), updated_at: now() });
      throw error;
    }
  });
}

// ---- Media analysis -------------------------------------------------------------

export function startAnalysis(mediaIds: string[], schoolId: string, actor: Actor, label: string) {
  return startJob({ type: "media.analyze", label, school_id: schoolId, user: actor }, async (job) => {
    const rows = mediaByIds(mediaIds);
    const images = rows.filter((row) => row.kind === "image");
    const videos = rows.filter((row) => row.kind === "video");
    const failures: string[] = [];
    let done = 0;
    const total = rows.length || 1;
    const tick = (name: string) => job.stage(`Looking at ${name} (${done + 1} of ${rows.length})`, done / total);

    if (images.length && !claudeConfigured()) failures.push("Photos were skipped: Claude is not connected.");
    else {
      await mapLimit(images, 3, async (row) => {
        tick(row.name);
        try {
          await analyzeImage(row.id);
        } catch (error) {
          failures.push(`${row.name}: ${describeError(error)}`);
        }
        done++;
      });
    }
    if (videos.length && !geminiConfigured()) failures.push("Videos were skipped: Gemini is not connected.");
    else {
      for (const row of videos) {
        tick(row.name);
        try {
          await analyzeVideo(row.id);
        } catch (error) {
          failures.push(`${row.name}: ${describeError(error)}`);
        }
        done++;
      }
    }
    const analysed = rows.length - failures.length;
    if (analysed > 0) {
      logActivity({
        user: actor,
        school_id: schoolId,
        type: "media.analysed",
        entity: "media",
        title: `Analysed ${analysed} media file${analysed === 1 ? "" : "s"}`,
        detail: label,
      });
    }
    if (failures.length && analysed <= 0) throw new Error(failures[0]);
    return { analysed, failures };
  });
}

// ---- Brand kit ------------------------------------------------------------------

function matchFont(name: string | null): string | null {
  if (!name) return null;
  const wanted = name.toLowerCase().replace(/[^a-z0-9]/g, "");
  const hit = FONT_CATALOG.find((font) => font.family.toLowerCase().replace(/[^a-z0-9]/g, "") === wanted) ?? FONT_CATALOG.find((font) => wanted.includes(font.family.toLowerCase().replace(/[^a-z0-9]/g, "")));
  return hit?.family ?? null;
}

export function startBrandExtraction(assetId: string, actor: Actor) {
  const asset = find<{ id: string; school_id: string; name: string; path: string; mime: string } & Record<string, unknown>>("assets", assetId);
  if (!asset) throw new Error("File not found");
  const school = find<School>("schools", asset.school_id);
  if (!school) throw new Error("School not found");
  return startJob({ type: "brand.extract", label: `Reading the ${school.short_name} brandbook`, school_id: school.id, entity_id: assetId, user: actor }, async (job) => {
    job.stage("Claude is reading the brandbook", 0.3);
    const brand = await extractBrand(asset as never, school);
    const colors = { ...school.colors };
    for (const [key, value] of Object.entries(brand.colors)) {
      if (value && /^#[0-9a-f]{6}$/i.test(value)) (colors as Record<string, string>)[key] = value.toUpperCase();
    }
    const fonts = { ...school.fonts };
    const heading = matchFont(brand.heading_font);
    const body = matchFont(brand.body_font);
    if (heading) fonts.heading = heading;
    if (body) fonts.body = body;
    const unmatched = [brand.heading_font && !heading ? brand.heading_font : null, brand.body_font && !body ? brand.body_font : null].filter(Boolean);
    update("schools", school.id, {
      brand_summary: brand.summary.trim(),
      colors,
      fonts,
      tagline: school.tagline || brand.tagline,
      updated_at: now(),
    });
    run("UPDATE assets SET meta = json_set(meta, '$.extracted_at', ?) WHERE id = ?", now(), assetId);
    logActivity({
      user: actor,
      school_id: school.id,
      type: "brand.extracted",
      entity: "asset",
      entity_id: assetId,
      title: `Read the ${school.short_name} brandbook`,
      detail: `Updated the brand summary, colours${heading || body ? " and typefaces" : ""} from “${asset.name}”`,
    });
    return { unmatched_fonts: unmatched };
  });
}

/** Reads screenshots of published posts one by one, so each shows up as soon as it is done. */
export function startExampleReading(ids: string[], schoolId: string, actor: Actor) {
  const school = find<School>("schools", schoolId);
  if (!claudeConfigured()) {
    // Without Claude the screenshots are kept; their text can be typed in or read later.
    return null;
  }
  for (const id of ids) update("reference_posts", id, { status: "reading", error: null });
  return startJob({ type: "examples.read", label: `Reading ${ids.length} post screenshot${ids.length === 1 ? "" : "s"}`, school_id: schoolId, user: actor }, async (job) => {
    let done = 0;
    const failures: string[] = [];
    await mapLimit(ids, 2, async (id) => {
      job.stage(`Reading screenshot ${done + 1} of ${ids.length}`, done / ids.length);
      try {
        await readPostScreenshot(id);
      } catch (error) {
        failures.push(describeError(error));
        update("reference_posts", id, { status: "failed", error: describeError(error) });
      }
      done++;
    });
    if (failures.length === ids.length) throw new Error(failures[0]);
    logActivity({ user: actor, school_id: schoolId, type: "knowledge.post", title: `Read ${ids.length - failures.length} post screenshot${ids.length - failures.length === 1 ? "" : "s"} for ${school?.short_name ?? "the school"}` });
    return { read: ids.length - failures.length, failed: failures.length };
  });
}

export function startVoiceLearning(schoolId: string, actor: Actor) {
  const school = find<School>("schools", schoolId);
  if (!school) throw new Error("School not found");
  return startJob({ type: "voice.learn", label: `Learning the ${school.short_name} voice`, school_id: schoolId, user: actor }, async (job) => {
    job.stage("Claude is studying the post examples", 0.4);
    await learnVoice(schoolId);
    logActivity({ user: actor, school_id: schoolId, type: "brand.voice", entity: "school", entity_id: schoolId, title: `Learned the ${school.short_name} writing style from its post examples` });
    return { ok: true };
  });
}
