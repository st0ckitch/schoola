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
import { type Block, claudeConfigured, claudeJSON, claudeText, imageBlock, textBlock } from "./anthropic";
import { describeMedia, eventBrief, playbookFor, roleFor, schoolKnowledge } from "./context";
import { AIError } from "./errors";
import { type GeminiInput, geminiConfigured, geminiImage, geminiJSON, geminiModels } from "./gemini";

// ---- Language -----------------------------------------------------------------

export interface ContentLanguage {
  /** The language of everything set on the visual, and of a single-language caption. */
  primary: "English" | "Georgian";
  /** Captions carry both languages, the primary one first. */
  both: boolean;
  label: string;
}

/** Works out what "English", "Georgian", "Both" or nothing at all means for a given school. */
export function contentLanguage(requested: string | null | undefined, school: Pick<School, "languages">): ContentLanguage {
  const fallback = /georgian|ქართ/i.test(school.languages?.[0] ?? "") ? "Georgian" : "English";
  const value = (requested ?? "").trim();
  if (/both|bilingual|\+|\//i.test(value)) {
    const other = fallback === "Georgian" ? "English" : "Georgian";
    return { primary: fallback, both: true, label: `${fallback} and ${other}` };
  }
  const primary = /georgian|ქართ/i.test(value) ? "Georgian" : /english/i.test(value) ? "English" : fallback;
  return { primary, both: false, label: primary };
}

const GEORGIAN_CRAFT =
  "Write the Georgian from scratch as a native Georgian copywriter would: natural word order, current everyday vocabulary, no calques from English and no word-for-word translation. Use Georgian script throughout, Georgian quotation marks („ “) and the Georgian way of writing dates. Keep English only for proper names that the school itself writes in English.";

function languageBrief(language: ContentLanguage, school: School): string {
  const names = school.name_local ? ` In Georgian the school is called ${school.name_local}.` : "";
  if (language.both) {
    const other = language.primary === "Georgian" ? "English" : "Georgian";
    return `${language.primary} and ${other}. Write every caption twice in the same post: the ${language.primary} version first, a blank line, then the ${other} version. Each version is written for its own readers, not translated line by line. Hashtags are shared. Everything on the visual itself (headline, slides, call to action, reel text) is in ${language.primary}. ${GEORGIAN_CRAFT}${names}`;
  }
  if (language.primary === "Georgian") return `Georgian (ქართული). Everything the audience reads is in Georgian: captions, headline, slides, call to action and reel text. ${GEORGIAN_CRAFT}${names}`;
  return "English. British spelling. Everything the audience reads is in English.";
}

/** Copywriting goes to the engine chosen in Settings, or to the other one when only that one is connected. */
export function copyEngine(): "gemini" | "claude" {
  const wanted = getSettings().models.copyProvider;
  if (wanted === "gemini" && !geminiConfigured() && claudeConfigured()) return "claude";
  if (wanted === "claude" && !claudeConfigured() && geminiConfigured()) return "gemini";
  return wanted;
}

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
  language?: string | null;
}): Promise<{ summary: string; ideas: PlannedIdea[] }> {
  const settings = getSettings();
  const today = todayIn(settings.timezone);
  const language = contentLanguage(input.language, input.school);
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
- Every post is built on real pictures of the school. Work from the media actually on file and reference it by id in media_ids; set event_id to the event those pictures come from, also for evergreen ideas. Do not propose a post for which no photos or videos are on file, unless it is a video that still has to be filmed (then set needs_production). Never plan a recap built on footage that does not exist yet without setting needs_production.
- At most ${input.perWeek} feed posts in any calendar week, counting what is already scheduled. Never two feed posts on the same day. Stories do not count towards either limit.
- Only schedule within the range, and never before today. Use the posting times in the house rules; where they say nothing, use weekdays around 12:30 or 19:00.
- Default platforms: ${input.platforms.map((p) => PLATFORM_LABEL[p]).join(", ")}. Drop LinkedIn for purely informal content and stories.
- The house rules in the knowledge base override all of the above where they differ.
- Language: the posts in this plan will be published in ${language.label}. Write each idea's title, hook, concept and caption angle in ${language.primary}${language.primary === "Georgian" ? ` (${GEORGIAN_CRAFT})` : ""}. The summary and the rationale stay in English.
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
  const language = contentLanguage(request.language, request.school);
  let text = `Write the copy for one social media post for ${request.school.name}.

POST
- Format: ${MEDIA_TYPE_LABEL[request.mediaType]}
- Platforms: ${wanted}. Write a separate caption for each of these, adapted to how that platform reads. Return null for platforms not listed.
- Language: ${languageBrief(language, request.school)}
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
HOW IT SHOULD SOUND
Write it the way this school writes. The style guide and the post examples in the knowledge base are your model for structure, rhythm, copywriting techniques, emoji and hashtags: follow their habits (which emoji, how many, where; which hashtags recur and where they sit) rather than generic social media practice. Where there are no examples yet, follow the house rules.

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
  if (copyEngine() === "claude") {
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
  const logos = list<Asset & { path: string }>("assets", "SELECT * FROM assets WHERE school_id = ? AND kind = 'logo' ORDER BY sort, created_at, id LIMIT 8", school.id);
  const blocks: Block[] = [];
  const lines: string[] = [];
  for (const logo of logos) {
    try {
      // Checkerboard-free preview on mid-grey so both light and dark logos are visible to the model.
      const png = await sharp(uploadPath(logo.path), { density: 150 })
        .resize({ width: 360, height: 360, fit: "inside", withoutEnlargement: true })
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

/** The brand's own decorative graphics (patterns), which a layout may use as bands or backgrounds. */
async function patternBlocks(school: School): Promise<{ blocks: Block[]; lines: string[] }> {
  const patterns = list<Asset & { path: string }>("assets", "SELECT * FROM assets WHERE school_id = ? AND kind = 'pattern' ORDER BY sort, created_at, id LIMIT 3", school.id);
  const blocks: Block[] = [];
  const lines: string[] = [];
  for (const pattern of patterns) {
    try {
      const png = await sharp(uploadPath(pattern.path), { density: 110 }).resize({ width: 420, height: 420, fit: "inside", withoutEnlargement: true }).flatten({ background: "#ffffff" }).png().toBuffer();
      blocks.push(textBlock(`BRAND GRAPHIC "${pattern.label || pattern.name}":`), imageBlock(png, "image/png"));
      lines.push(`- "${pattern.label || pattern.name}": /api/assets/${pattern.id}/file${pattern.width && pattern.height ? ` (${pattern.width}×${pattern.height}, vector)` : ""}`);
    } catch {
      // Left out when it cannot be shown.
    }
  }
  return { blocks, lines };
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
  /** Set on the single corrective pass for a layout that came back without a photo. */
  corrective?: boolean;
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
/**
 * Picks the photos a design is built on: the marketer's selection first, then the best of what
 * the event has, so there is always real material from the event itself to work with.
 */
export function pickDesignMedia(request: { mediaIds: string[]; event: EventItem | null; mediaType: MediaType; school?: Pick<School, "id">; hint?: string | null }): string[] {
  const limit = request.mediaType === "carousel" ? 8 : 4;
  const chosen = request.mediaIds.slice(0, limit);
  if (chosen.length >= limit) return chosen;
  if (!request.event) {
    // A post that belongs to no event still shows the school's real pictures: the ones whose
    // description or event best matches what the post is about, then simply the best ones.
    if (!request.school) return chosen;
    const words = new Set((request.hint ?? "").toLowerCase().match(/[\p{L}]{4,}/gu) ?? []);
    const library = list<{ id: string; name: string; analysis: string | null; analysis_meta: { quality?: number } | null; event_title: string | null }>(
      "media",
      `SELECT m.id, m.name, m.analysis, m.analysis_meta, e.title AS event_title FROM media m LEFT JOIN events e ON e.id = m.event_id
       WHERE m.school_id = ? AND m.removed = 0 AND m.kind = 'image' ORDER BY m.created_at DESC LIMIT 800`,
      request.school.id,
    ).filter((row) => !chosen.includes(row.id));
    const scored = library.map((row, order) => {
      const text = `${row.event_title ?? ""} ${row.analysis ?? ""} ${row.name}`.toLowerCase();
      let matches = 0;
      for (const word of words) if (text.includes(word)) matches++;
      return { id: row.id, score: matches * 2500 + (row.analysis_meta?.quality ?? 3) * 1000 - order };
    });
    return [...chosen, ...scored.sort((a, b) => b.score - a.score).map((row) => row.id)].slice(0, limit);
  }
  const rows = list<{ id: string; kind: string; analysis_meta: { quality?: number } | null }>(
    "media",
    "SELECT id, kind, analysis_meta FROM media WHERE event_id = ? AND removed = 0 ORDER BY name LIMIT 400",
    request.event.id,
  ).filter((row) => !chosen.includes(row.id));
  // Photos first; stills from the event's videos only when there are not enough photos.
  const ranked = (kind: string) =>
    rows
      .filter((row) => row.kind === kind)
      .map((row, order) => ({ id: row.id, score: (row.analysis_meta?.quality ?? 3) * 1000 - order }))
      .sort((a, b) => b.score - a.score)
      .map((row) => row.id);
  return [...chosen, ...ranked("image"), ...ranked("video")].slice(0, limit);
}

/** True when a layout actually shows one of the photos it was given. */
function usesPhoto(html: string, mediaIds: string[]): boolean {
  return mediaIds.some((id) => html.includes(`/api/media/${id}/file`));
}

const NO_PHOTOS = (event: EventItem) =>
  new AIError(`“${event.title}” has no photos or videos yet, and every visual is built on real pictures. Press “Choose photos” to upload some, pick them from Google Drive or from the photo library, then design the visual.`, "claude");

export async function designVisuals(request: DesignRequest, onVisual?: (visual: DesignedVisual) => void): Promise<{ visuals: DesignedVisual[]; model: string }> {
  const settings = getSettings();
  const canvas = CANVASES[request.canvas];
  const count = slideCount(request);
  const hint = [request.title, request.copy.headline, request.idea?.hook, request.idea?.concept, request.direction].filter(Boolean).join(" ");
  const media = mediaByIds(pickDesignMedia({ ...request, hint }));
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
  // Posts about an event are always built on that event's own pictures.
  const photoIds = photoLines.map((line) => line.slice(2, line.indexOf(":")));
  if (request.event && !photoIds.length) throw NO_PHOTOS(request.event);
  const logos = await logoBlocks(request.school);
  content.push(...logos.blocks);
  const patterns = await patternBlocks(request.school);
  content.push(...patterns.blocks);

  const fonts = request.school.fonts ?? { heading: "Inter", body: "Inter" };
  const language = contentLanguage(request.language, request.school);
  const georgian = language.primary === "Georgian";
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
Language of the text: ${language.primary}. Use these words as given; you may break lines and drop a supporting line that does not fit, but do not rewrite or translate the message.

WHAT IT IS FOR
${request.event ? eventBrief(request.event.id, { media: false }) : "A general post, not tied to a specific event."}${request.idea?.concept ? `\nIdea: ${request.idea.concept}` : ""}${request.direction?.trim() ? `\nDirection from the marketer: ${request.direction.trim()}` : ""}

BRAND KIT
- Colours: ${colors || "not set: use a restrained palette of near-black, white and one accent"}
- Typefaces: headings '${fonts.heading}', body '${fonts.body}'. They are already loaded; use these exact family names with a generic fallback.${georgian ? " For Georgian text add 'Noto Sans Georgian' as the next fallback." : ""}
- Other loaded families you may use sparingly if the brand guidelines call for them: ${available.join(", ")}.
- Logos:
${logos.lines.length ? logos.lines.join("\n") : "  none on file: leave the logo out and set the school's short name in type instead, small."}
  Use one logo, small, in the same corner on every slide. Choose the version made for what sits behind it (its name says which background it is for)${georgian ? "; prefer the Georgian version of the logo when there is one" : ""}. Never recolour, stretch, crop or redraw a logo.
${patterns.lines.length ? `- Brand graphics (the school's own patterns; optional, as a band, corner or panel background, never over a face):\n${patterns.lines.join("\n")}\n` : ""}- Follow the brand guidelines in the knowledge base, including the school's own social post layouts, wherever they are described.

PHOTOS
${
  photoLines.length
    ? `These are real photographs from ${request.event ? "the event" : "the school's own events"}, attached above in this order. Reference them by the URL given.\n${photoLines.join("\n")}\n${count > 1 ? "Every slide" : "The design"} must be built on one of these photographs, shown large (at least half of the canvas, full-bleed or cropped into a brand shape). Never deliver a text-only ${count > 1 ? "slide" : "design"}, never invent or imply imagery that is not in these photos, and use a different photo on each slide for as long as they last.`
    : "The school has no photographs on file yet. Make a typographic design on brand colours and brand graphics; do not use placeholder image boxes."
}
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

  // A layout that came back without any of the photos gets one corrective pass.
  if (photoIds.length && !request.corrective) {
    for (const visual of visuals) {
      if (usesPhoto(visual.html, photoIds)) continue;
      const only = request.only ?? visual.index;
      const current: { html: string }[] = [];
      current[only] = { html: visual.html };
      try {
        const fixed = await designVisuals({
          ...request,
          current,
          only,
          corrective: true,
          feedback: `${request.feedback?.trim() ? `${request.feedback.trim()}\n` : ""}This layout does not show any of the event's photographs. Rebuild it around one of the photos listed, shown large, keeping the same words and the same design system.`,
        });
        if (fixed.visuals[0] && usesPhoto(fixed.visuals[0].html, photoIds)) {
          visual.html = fixed.visuals[0].html;
          visual.note = fixed.visuals[0].note;
          onVisual?.(visual);
        }
      } catch {
        // The first version stands if the correction fails.
      }
    }
  }
  return { visuals, model: result.model };
}

// ---- Visuals with Gemini image generation (alternative engine) ---------------

export async function renderImageVisual(request: DesignRequest, slide: number, styleReference: Buffer | null): Promise<{ data: Buffer; mime: string; model: string }> {
  const canvas = CANVASES[request.canvas];
  const model = geminiModels().image;
  const media = mediaByIds(pickDesignMedia({ ...request, hint: [request.title, request.copy.headline, request.idea?.concept, request.direction].filter(Boolean).join(" ") }));
  const input: GeminiInput[] = [];
  const total = request.mediaType === "carousel" ? Math.max(1, request.copy.slides?.length ?? 1) : 1;
  const photo = media.length ? media[Math.min(slide, media.length - 1)] : null;
  let hasPhoto = false;
  if (photo) {
    const buffer = await imageBuffer(photo, 1600);
    if (buffer) {
      hasPhoto = true;
      input.push({ type: "text", text: "Photo to build the design around (keep the people and scene exactly as they are; do not add, remove or redraw anyone):" }, { type: "image", data: buffer.toString("base64"), mime_type: "image/jpeg" });
    }
  }
  if (request.event && !hasPhoto) throw NO_PHOTOS(request.event);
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

