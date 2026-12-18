// Tasks that produce marketing output: the posting plan, post copy and post visuals.
import sharp from "sharp";
import { z } from "zod";
import type { Asset, EventItem, Idea, MediaItem, MediaType, Platform, PostCopy, School } from "@/lib/types";
import { CANVASES, type CanvasId, MEDIA_TYPE_LABEL, PLATFORM_LABEL } from "@/lib/constants";
import { FONT_CATALOG } from "@/lib/fonts.generated";
import { list } from "../db";
import { imageBuffer, mediaByIds } from "../media";
import { uploadPath } from "../paths";
import { getSettings } from "../settings";
import { clip, isISODate, todayIn, weekdayName } from "../util";
import { type Block, claudeJSON, claudeText, imageBlock, textBlock } from "./anthropic";
import { describeMedia, eventBrief, playbookFor, roleFor, schoolKnowledge } from "./context";
import { AIError } from "./errors";
import { type GeminiInput, geminiImage, geminiJSON, geminiModels } from "./gemini";

const platformEnum = z.enum(["instagram", "facebook", "linkedin"]);
const formatEnum = z.enum(["video", "carousel", "static", "story"]);

// ---- Posting plan -----------------------------------------------------------

const Plan = z.object({
  summary: z.string().describe("Two sentences on the logic of this plan, for the marketing team"),
  ideas: z.array(
    z.object({
      event_id: z.string().nullable().describe("Id of the event this post is about, exactly as given in square brackets, or null for a post not tied to an event"),
      title: z.string().describe("Working title, at most 9 words"),
      format: formatEnum,
      phase: z.enum(["teaser", "live", "recap", "evergreen"]),
      platforms: z.array(platformEnum),
      date: z.string().describe("YYYY-MM-DD"),
      time: z.string().describe("HH:MM, 24-hour, local time"),
      hook: z.string().describe("The opening line or first two seconds"),
      concept: z.string().describe("What the post shows and says, two or three sentences"),
      caption_angle: z.string().describe("The angle the caption should take, one sentence"),
      media_ids: z.array(z.string()).describe("Ids of photos or videos on file that this post should use; empty when nothing suitable exists yet"),
      needs_production: z.boolean().describe("True when video has to be filmed or edited by the production team"),
      rationale: z.string().describe("One sentence: why this format on this day"),
    }),
  ),
});
export type PlannedIdea = z.infer<typeof Plan>["ideas"][number];

export async function planIdeas(input: {
  school: School;
  from: string;
  to: string;
  events: EventItem[];
  existing: Idea[];
  note?: string | null;
  perWeek: number;
  platforms: Platform[];
}): Promise<{ summary: string; ideas: PlannedIdea[] }> {
  const settings = getSettings();
  const today = todayIn(settings.timezone);
  const events = input.events.map((event) => eventBrief(event.id, { limit: 24 })).join("\n");
  const existing = input.existing
    .map((idea) => `- ${idea.scheduled_on ?? "unscheduled"} ${idea.scheduled_time ?? ""} · ${MEDIA_TYPE_LABEL[idea.format]} · ${idea.title}${idea.event_id ? ` [${idea.event_id}]` : ""}`)
    .join("\n");

  const result = await claudeJSON({
    task: "planner",
    system: roleFor(settings.workspaceName),
    knowledge: schoolKnowledge(input.school.id),
    schema: Plan,
    maxTokens: 32000,
    messages: [
      {
        role: "user",
        content: `Plan the social media posts for ${input.school.name} from ${input.from} (${weekdayName(input.from)}) to ${input.to} (${weekdayName(input.to)}). Today is ${today} (${weekdayName(today)}), timezone ${settings.timezone}.

How to decide:
- Events marked HIGHLIGHT are campaign moments. Give each a small arc where the dates allow: a teaser before the event, something from the day itself, and a recap within 48 hours after. Events without the mark get one light post at most, and none at all when there is nothing worth saying.
- Video comes first. Reels outperform every other format for these accounts, so choose video whenever footage is on file or can realistically be filmed at the event. When the video still has to be filmed or edited, set needs_production so the team can brief the production crew. Choose a carousel when there are several strong photos or the story has steps; a static image only for announcements, reminders and single-image moments; a story for same-day, informal updates.
- Work from the media actually on file for each event and reference it by id. Never plan a recap built on footage that does not exist yet without setting needs_production.
- At most ${input.perWeek} feed posts in any calendar week, counting what is already scheduled. Never two feed posts on the same day. Stories do not count towards either limit.
- Only schedule within the range, and never before today. Use the posting times in the house rules; where they say nothing, use weekdays around 12:30 or 19:00.
- Default platforms: ${input.platforms.map((p) => PLATFORM_LABEL[p]).join(", ")}. Drop LinkedIn for purely informal content and stories.
- The house rules in the knowledge base override all of the above where they differ.
${input.note?.trim() ? `\nNote from the marketer for this plan:\n${input.note.trim()}\n` : ""}
EVENTS TO PLAN AROUND
${events || "(no events in this window: propose only evergreen posts that the knowledge base supports, or return an empty plan)"}

ALREADY SCHEDULED (do not duplicate)
${existing || "(nothing yet)"}`,
      },
    ],
  });

  const eventIds = new Set(input.events.map((event) => event.id));
  const floor = today > input.from ? today : input.from;
  const ideas = result.ideas
    .filter((idea) => isISODate(idea.date) && idea.date >= floor && idea.date <= input.to)
    .map((idea) => ({
      ...idea,
      event_id: idea.event_id && eventIds.has(idea.event_id) ? idea.event_id : null,
      time: /^\d{2}:\d{2}$/.test(idea.time) ? idea.time : "12:30",
      platforms: idea.platforms.length ? idea.platforms : input.platforms,
    }));
  return { summary: result.summary, ideas };
}

// ---- Copy -------------------------------------------------------------------

const platformCopy = z
  .object({
    caption: z.string().describe("The caption without hashtags"),
    hashtags: z.array(z.string()).describe("Hashtags, each starting with #"),
  })
  .nullable();

const CopyOut = z.object({
  title: z.string(),
  headline: z.string(),
  subheadline: z.string(),
  cta: z.string(),
  slides: z.array(z.object({ title: z.string(), body: z.string() })),
  video: z
    .object({
      hook: z.string(),
      duration: z.string(),
      beats: z.array(z.object({ time: z.string(), visual: z.string(), on_screen_text: z.string(), audio: z.string() })),
      cover_text: z.string(),
      audio_suggestion: z.string(),
    })
    .nullable(),
  instagram: platformCopy,
  facebook: platformCopy,
  linkedin: platformCopy,
  alt_text: z.string(),
});

export interface CopyRequest {
  school: School;
  event: EventItem | null;
  idea: Idea | null;
  mediaType: MediaType;
  platforms: Platform[];
  language: string | null;
  direction: string | null;
  mediaIds: string[];
  scheduledOn?: string | null;
  previous?: PostCopy | null;
  feedback?: string | null;
}

function copyPrompt(request: CopyRequest): string {
  const media = mediaByIds(request.mediaIds);
  const playbook = playbookFor(request.mediaType, request.school.id);
  const wanted = request.platforms.map((p) => PLATFORM_LABEL[p]).join(", ");
  const language = request.language || request.school.languages?.[0] || "English";
  let text = `Write the copy for one social media post for ${request.school.name}.

POST
- Format: ${MEDIA_TYPE_LABEL[request.mediaType]}
- Platforms: ${wanted}. Write a separate caption for each of these, adapted to how that platform reads. Return null for platforms not listed.
- Language: ${language}${/\+|\/|bilingual/i.test(language) ? " (write both versions in each caption, the first language on top, separated by a blank line)" : ""}
${request.scheduledOn ? `- Planned for: ${request.scheduledOn} (${weekdayName(request.scheduledOn)})\n` : ""}
SUBJECT
${request.event ? eventBrief(request.event.id, { media: false }) : "A general post, not tied to a specific event."}
`;
  if (request.idea) {
    text += `\nTHE IDEA\n- Title: ${request.idea.title}\n`;
    if (request.idea.hook) text += `- Hook: ${request.idea.hook}\n`;
    if (request.idea.concept) text += `- Concept: ${request.idea.concept}\n`;
    if (request.idea.caption_angle) text += `- Caption angle: ${request.idea.caption_angle}\n`;
  }
  if (request.direction?.trim()) text += `\nDIRECTION FROM THE MARKETER\n${request.direction.trim()}\n`;
  if (media.length) text += `\nMEDIA CHOSEN FOR THIS POST\n${media.map(describeMedia).join("\n")}\n`;
  else if (request.event && request.mediaType === "video") {
    const footage = list<MediaItem>("media", "SELECT * FROM media WHERE event_id = ? AND removed = 0 AND kind = 'video' ORDER BY name LIMIT 12", request.event.id);
    text += footage.length ? `\nFOOTAGE ON FILE FOR THIS EVENT\n${footage.map(describeMedia).join("\n")}\n` : "\nFOOTAGE ON FILE FOR THIS EVENT\nNone yet: everything in the reel plan still has to be filmed.\n";
  }
  if (playbook) text += `\nFORMAT PLAYBOOK\n${playbook}\n`;
  text += `
WHAT TO RETURN
- title: an internal working title, eight words at most.
- headline: the words that go on the visual itself. Seven words at most, no full stop.
- subheadline: one short supporting line for the visual, or an empty string.
- cta: two to four words for the call to action on the visual, or an empty string.
- slides: ${request.mediaType === "carousel" ? "five to eight slides, each with a title (eight words at most) and a body (22 words at most). Slide 1 is the cover; the last slide is the takeaway with the call to action." : "an empty list (this is not a carousel)."}
- video: ${request.mediaType === "video" ? "the reel plan: hook (the first two seconds), duration, four to seven beats (time range, what we see, on-screen text of six words at most, sound), cover_text of three to five words and an audio suggestion. Build the beats from the footage on file where there is any, citing clip ids and timecodes." : "null (this is not a video)."}
- instagram, facebook, linkedin: the caption without hashtags, and the hashtags as a separate list.
- alt_text: one sentence describing the visual for screen readers.

Use only facts from the knowledge base and the notes above. When something essential is missing (a date, a time, a place), leave it out rather than invent it.`;
  if (request.previous && request.feedback?.trim()) {
    text += `\n\nThis is a revision. The current version is below, followed by what the marketer wants changed. Keep what works and change what was asked.\n\nCURRENT VERSION\n${JSON.stringify(request.previous, null, 2)}\n\nCHANGE REQUEST\n${request.feedback.trim()}`;
  }
  return text;
}

export async function writeCopy(request: CopyRequest): Promise<{ copy: PostCopy; title: string; model: string }> {
  const settings = getSettings();
  const system = roleFor(settings.workspaceName);
  const knowledge = schoolKnowledge(request.school.id);
  const prompt = copyPrompt(request);
  let out: z.infer<typeof CopyOut>;
  let model: string;
  if (settings.models.copyProvider === "claude") {
    model = settings.models.copyClaude;
    out = await claudeJSON({ task: "copy", system, knowledge, schema: CopyOut, maxTokens: 16000, effort: "medium", messages: [{ role: "user", content: prompt }] });
  } else {
    model = geminiModels().copy;
    out = await geminiJSON({ task: "copy", model, system: `${system}\n\n${knowledge}`, input: prompt, schema: CopyOut, maxTokens: 16000, thinking: "medium" });
  }
  const platforms: PostCopy["platforms"] = {};
  for (const platform of request.platforms) {
    const value = out[platform];
    if (!value) continue;
    platforms[platform] = {
      caption: value.caption.trim(),
      hashtags: value.hashtags.map((tag) => (tag.startsWith("#") ? tag : `#${tag}`).replace(/\s+/g, "")).filter((tag) => tag.length > 1),
    };
  }
  const copy: PostCopy = {
    headline: out.headline.trim(),
    subheadline: out.subheadline.trim(),
    cta: out.cta.trim(),
    slides: request.mediaType === "carousel" ? out.slides : [],
    platforms,
    alt_text: out.alt_text.trim(),
    video: request.mediaType === "video" ? out.video : null,
  };
  return { copy, title: out.title.trim(), model };
}

// ---- Visuals ----------------------------------------------------------------

/**
 * Generated layouts are rendered in a script-less sandboxed frame. This pass is a second line of
 * defence and keeps exports self-contained: nothing executable and nothing loaded from outside.
 */
export function sanitizeVisual(html: string): string {
  let out = html.trim().replace(/^```(?:html)?\s*/i, "").replace(/\s*```$/i, "");
  out = out.replace(/<\s*(script|iframe|object|embed|link|meta|base|form|noscript)\b[\s\S]*?(<\/\s*\1\s*>|\/?>)/gi, "");
  out = out.replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, "");
  out = out.replace(/@import[^;]+;/gi, "");
  const allowed = (url: string) => /^(\/api\/|\/brand-fonts\/|data:image\/|#)/i.test(url.trim());
  out = out.replace(/\b(src|href|poster)\s*=\s*("([^"]*)"|'([^']*)')/gi, (match, attr, _q, a, b) => (allowed(a ?? b ?? "") ? match : `${attr}=""`));
  out = out.replace(/url\(\s*(["']?)([^"')]*)\1\s*\)/gi, (match, _q, url) => (allowed(url) ? match : "none"));
  return out;
}

export interface DesignedVisual {
  index: number;
  html: string;
  note: string | null;
}

function parseVisuals(text: string): DesignedVisual[] {
  const visuals: DesignedVisual[] = [];
  const pattern = /<visual\b([^>]*)>([\s\S]*?)<\/visual>/gi;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text))) {
    const note = match[1].match(/note\s*=\s*"([^"]*)"/i)?.[1] ?? null;
    const html = sanitizeVisual(match[2]);
    if (html) visuals.push({ index: visuals.length, html, note });
  }
  if (!visuals.length && /<div[\s>]/i.test(text)) {
    const start = Math.min(...[text.indexOf("<style"), text.indexOf("<div")].filter((i) => i >= 0));
    visuals.push({ index: 0, html: sanitizeVisual(text.slice(start)), note: null });
  }
  return visuals;
}

async function logoBlocks(school: School): Promise<{ blocks: Block[]; lines: string[]; assets: (Asset & { path: string })[] }> {
  const logos = list<Asset & { path: string }>("assets", "SELECT * FROM assets WHERE school_id = ? AND kind = 'logo' ORDER BY created_at, id LIMIT 4", school.id);
  const blocks: Block[] = [];
  const lines: string[] = [];
  for (const logo of logos) {
    try {
      // Checkerboard-free preview on mid-grey so both light and dark logos are visible to the model.
      const png = await sharp(uploadPath(logo.path), { density: 200 })
        .resize({ width: 480, height: 480, fit: "inside", withoutEnlargement: true })
        .flatten({ background: "#9a9a9a" })
        .png()
        .toBuffer();
      blocks.push(textBlock(`LOGO "${logo.label || logo.name}" (shown here on grey so you can judge it):`), imageBlock(png, "image/png"));
      lines.push(`- "${logo.label || logo.name}": /api/assets/${logo.id}/file${logo.width && logo.height ? ` (${logo.width}×${logo.height})` : ""}`);
    } catch {
      // A logo we cannot rasterise is simply left out of the brief.
    }
  }
  return { blocks, lines, assets: logos };
}

export interface DesignRequest {
  school: School;
  event: EventItem | null;
  idea: Idea | null;
  mediaType: MediaType;
  copy: PostCopy;
  title: string;
  language: string | null;
  direction: string | null;
  mediaIds: string[];
  canvas: CanvasId;
  /** Present for revisions: the current layouts and what should change. */
  current?: { html: string }[];
  feedback?: string | null;
  /** Revise or rebuild only this slide (0-based). */
  only?: number | null;
}

function slideCount(request: DesignRequest): number {
  if (request.only != null) return 1;
  if (request.mediaType === "carousel") return Math.max(3, Math.min(10, request.copy.slides?.length || 6));
  return 1;
}

function textForVisual(request: DesignRequest): string {
  const { copy } = request;
  if (request.mediaType === "carousel" && copy.slides?.length) {
    const slides = request.only != null ? [{ ...copy.slides[request.only], n: request.only + 1 }] : copy.slides.map((slide, i) => ({ ...slide, n: i + 1 }));
    return slides.map((slide) => `Slide ${slide.n}: "${slide.title}"${slide.body ? `, then: "${slide.body}"` : ""}`).join("\n") + (copy.cta ? `\nCall to action on the last slide: "${copy.cta}"` : "");
  }
  if (request.mediaType === "video") {
    return `Cover title: "${copy.video?.cover_text || copy.headline || request.title}"${copy.subheadline ? `\nSupporting line (optional): "${copy.subheadline}"` : ""}`;
  }
  return [`Headline: "${copy.headline || request.title}"`, copy.subheadline ? `Supporting line: "${copy.subheadline}"` : null, copy.cta ? `Call to action: "${copy.cta}"` : null].filter(Boolean).join("\n");
}

/** Picks photos for a design: the marketer's selection, or the best of what the event has. */
export function pickDesignMedia(request: { mediaIds: string[]; event: EventItem | null; mediaType: MediaType }): string[] {
  const limit = request.mediaType === "carousel" ? 8 : 4;
  if (request.mediaIds.length) return request.mediaIds.slice(0, limit);
  if (!request.event) return [];
  const rows = list<{ id: string; kind: string; analysis_meta: { quality?: number } | null }>(
    "media",
    "SELECT id, kind, analysis_meta FROM media WHERE event_id = ? AND removed = 0 ORDER BY name LIMIT 200",
    request.event.id,
  );
  const images = rows.filter((row) => row.kind === "image");
  const pool = images.length ? images : rows;
  return pool
    .map((row, order) => ({ id: row.id, score: (row.analysis_meta?.quality ?? 3) * 1000 - order }))
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((row) => row.id);
}

export async function designVisuals(request: DesignRequest, onVisual?: (visual: DesignedVisual) => void): Promise<{ visuals: DesignedVisual[]; model: string }> {
  const settings = getSettings();
  const canvas = CANVASES[request.canvas];
  const count = slideCount(request);
  const media = mediaByIds(pickDesignMedia(request));
  const content: Block[] = [];
  const photoLines: string[] = [];
  for (const item of media) {
    const buffer = await imageBuffer(item, 1024);
    if (!buffer) continue;
    const meta = item.analysis_meta;
    const focal = meta?.focal_x != null && meta?.focal_y != null ? ` · subject at ${Math.round(meta.focal_x)}% ${Math.round(meta.focal_y)}%` : "";
    content.push(textBlock(`PHOTO ${item.id}${item.kind === "video" ? " (still from a video)" : ""}:`), imageBlock(buffer));
    photoLines.push(`- ${item.id}: /api/media/${item.id}/file?w=1600${item.width && item.height ? ` (${item.width}×${item.height})` : ""}${focal}${item.analysis ? ` · ${clip(item.analysis, 220)}` : ""}`);
  }
  const logos = await logoBlocks(request.school);
  content.push(...logos.blocks);

  const fonts = request.school.fonts ?? { heading: "Inter", body: "Inter" };
  const georgian = /georgian|ქართ/i.test(`${request.language ?? ""} ${(request.school.languages ?? []).join(" ")}`);
  const available = FONT_CATALOG.map((font) => font.family);
  const vertical = canvas.height / canvas.width > 1.6;
  const what =
    request.mediaType === "carousel"
      ? request.only != null
        ? `slide ${request.only + 1} of a carousel`
        : `a ${count}-slide carousel`
      : request.mediaType === "video"
        ? "the cover image of a reel"
        : request.mediaType === "story"
          ? "a story frame"
          : "a static post";
  const playbook = playbookFor(request.mediaType, request.school.id);
  const colors = Object.entries(request.school.colors ?? {})
    .filter(([, value]) => value)
    .map(([key, value]) => `${key} ${value}`)
    .join(", ");

  let prompt = `Design ${what} for ${request.school.name}. Canvas: ${canvas.width} × ${canvas.height} px (${canvas.ratio}).

WHAT IT SAYS
${textForVisual(request)}
Language of the text: ${request.language || request.school.languages?.[0] || "English"}. Use these words as given; you may break lines and drop a supporting line that does not fit, but do not rewrite the message.

WHAT IT IS FOR
${request.event ? eventBrief(request.event.id, { media: false }) : "A general post, not tied to a specific event."}${request.idea?.concept ? `\nIdea: ${request.idea.concept}` : ""}${request.direction?.trim() ? `\nDirection from the marketer: ${request.direction.trim()}` : ""}

BRAND KIT
- Colours: ${colors || "not set: use a restrained palette of near-black, white and one accent"}
- Typefaces: headings '${fonts.heading}', body '${fonts.body}'. They are already loaded; use these exact family names with a generic fallback.${georgian ? " For Georgian text add 'Noto Sans Georgian' as the next fallback." : ""}
- Other loaded families you may use sparingly if the brand guidelines call for them: ${available.join(", ")}.
- Logos:
${logos.lines.length ? logos.lines.join("\n") : "  none on file: leave the logo out and set the school's short name in type instead, small."}
  Use one logo, small, in the same corner on every slide. Choose the version that contrasts with what sits behind it. Never recolour, stretch, crop or redraw a logo.

PHOTOS YOU CAN USE
${photoLines.length ? `Attached above in this order. Reference them by the URL given.\n${photoLines.join("\n")}` : "None are available. Make a typographic design on brand colours; do not use placeholder image boxes."}
${playbook ? `\nFORMAT PLAYBOOK\n${playbook}\n` : ""}
HOW TO DELIVER
- Return ${count === 1 ? "one block" : `${count} blocks`} of the form <visual index="N" note="one line on the design choice">…</visual> and nothing outside ${count === 1 ? "it" : "them"}.
- Inside each block: one <style> element, then a single root <div class="canvas">. The root is exactly ${canvas.width}px × ${canvas.height}px with position: relative and overflow: hidden. Size everything in px for this canvas; each block is rendered on its own and exported as a PNG at exactly this size.
- Plain HTML and CSS only. No scripts, no external files, no URLs other than the photo and logo URLs listed here, no emoji, no placeholder boxes, no dummy text.
- Photos go in <img> elements with object-fit: cover and an object-position that keeps the subject in frame. Put a gradient or solid panel behind text so every word is easy to read; never run text across a face.
- All text stays real text. For this canvas: headlines ${vertical ? "84–130" : "68–112"}px, supporting text at least ${vertical ? 38 : 32}px, nothing important within 64px of an edge.${vertical ? " Keep text and logo out of the top 250px and bottom 340px, which the app interface covers." : ""}
- Do not use backdrop-filter or CSS filter effects; they are lost on export.

THE BAR
The work of a senior brand designer at a leading independent school: one clear focal point, confident type hierarchy, generous space, photography carrying the emotion, colour used sparingly and on purpose.${count > 1 ? " The slides are one system: same grid, margins, type scale and logo position throughout, with slide 1 as the cover and a small progress marker on each slide." : ""}`;

  if (request.current?.length && (request.feedback?.trim() || request.only != null)) {
    const shown = request.only != null ? [request.current[request.only]].filter(Boolean) : request.current;
    prompt += `\n\nThis is a revision. The current layout${shown.length > 1 ? "s are" : " is"} below. ${request.feedback?.trim() ? `Change request from the marketer: ${request.feedback.trim()}` : "Rebuild it for the canvas above, keeping the same design."}\nKeep everything that was not asked to change.\n\n${shown.map((visual, i) => `<current index="${request.only != null ? request.only + 1 : i + 1}">\n${visual.html}\n</current>`).join("\n\n")}`;
  }
  content.push(textBlock(prompt));

  let buffer = "";
  let emitted = 0;
  const result = await claudeText(
    {
      task: "visual",
      system: roleFor(settings.workspaceName),
      knowledge: schoolKnowledge(request.school.id),
      maxTokens: 64000,
      messages: [{ role: "user", content }],
    },
    (delta) => {
      if (!onVisual) return;
      buffer += delta;
      // Hand each slide over as soon as its closing tag arrives, so the UI fills in progressively.
      const done = parseVisuals(buffer.slice(0, buffer.lastIndexOf("</visual>") + 9));
      while (emitted < done.length) onVisual(done[emitted++]);
    },
  );
  const visuals = parseVisuals(result.text);
  if (!visuals.length) throw new AIError("Claude did not return a usable layout. Try again, or add more direction.", "claude");
  if (onVisual) while (emitted < visuals.length) onVisual(visuals[emitted++]);
  return { visuals, model: result.model };
}

// ---- Visuals with Gemini image generation (alternative engine) ---------------

export async function renderImageVisual(request: DesignRequest, slide: number, styleReference: Buffer | null): Promise<{ data: Buffer; mime: string; model: string }> {
  const canvas = CANVASES[request.canvas];
  const model = geminiModels().image;
  const media = mediaByIds(pickDesignMedia(request));
  const input: GeminiInput[] = [];
  const total = request.mediaType === "carousel" ? Math.max(1, request.copy.slides?.length ?? 1) : 1;
  const photo = media.length ? media[Math.min(slide, media.length - 1)] : null;
  if (photo) {
    const buffer = await imageBuffer(photo, 1600);
    if (buffer) input.push({ type: "text", text: "Photo to build the design around (keep the people and scene exactly as they are):" }, { type: "image", data: buffer.toString("base64"), mime_type: "image/jpeg" });
  }
  const logos = list<Asset & { path: string }>("assets", "SELECT * FROM assets WHERE school_id = ? AND kind = 'logo' ORDER BY created_at, id LIMIT 1", request.school.id);
  if (logos[0]) {
    try {
      const png = await sharp(uploadPath(logos[0].path), { density: 200 }).resize({ width: 600, height: 600, fit: "inside", withoutEnlargement: true }).png().toBuffer();
      input.push({ type: "text", text: "School logo (reproduce it exactly, small, in a corner):" }, { type: "image", data: png.toString("base64"), mime_type: "image/png" });
    } catch {
      // Skip a logo that cannot be rasterised.
    }
  }
  if (styleReference) {
    input.push({ type: "text", text: "First slide of this carousel. Match its layout system, colours and typography:" }, { type: "image", data: styleReference.toString("base64"), mime_type: "image/png" });
  }
  const single = { ...request, only: request.mediaType === "carousel" ? slide : null };
  const colors = Object.entries(request.school.colors ?? {})
    .filter(([, value]) => value)
    .map(([key, value]) => `${key} ${value}`)
    .join(", ");
  input.push({
    type: "text",
    text: `Create a finished social media graphic for ${request.school.name}: ${request.mediaType === "carousel" ? `slide ${slide + 1} of ${total} of a carousel` : MEDIA_TYPE_LABEL[request.mediaType].toLowerCase()}, aspect ratio ${canvas.ratio}.

Text to set on the image, spelled exactly:
${textForVisual(single)}

Brand colours: ${colors || "near-black, white and one accent"}. Typography: clean, modern, in the spirit of ${request.school.fonts?.heading ?? "a geometric sans-serif"}.
${request.direction?.trim() ? `Direction: ${request.direction.trim()}\n` : ""}Style: the work of a senior brand designer at a leading independent school. One focal point, generous margins, strong type hierarchy, the photograph doing the emotional work. No extra text, no watermarks, no invented logos.`,
  });
  const image = await geminiImage({ task: "image", model, input, aspect: canvas.ratio as "1:1" | "4:5" | "9:16" | "16:9" });
  return { ...image, model };
}

