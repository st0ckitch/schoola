// Tasks that produce marketing output: the posting plan, post copy and post visuals.
import sharp from "sharp";
import { z } from "zod";
import type { Asset, EventItem, Idea, MediaItem, MediaType, Platform, PostCopy, School } from "@/lib/types";
import { CANVASES, type CanvasId, MEDIA_TYPE_LABEL, PLATFORM_LABEL } from "@/lib/constants";
import { DesignOut, LAYOUT_GUIDE, LAYOUTS, type SlideSpec, normalizeSpec, photosOf } from "../design/spec";
import { themeFor } from "../design/theme";
import { list } from "../db";
import { imageBuffer, mediaByIds } from "../media";
import { uploadPath } from "../paths";
import { getSettings } from "../settings";
import { clip, isISODate, todayIn, weekdayName } from "../util";
import { type Block, claudeConfigured, claudeJSON, claudeModel, imageBlock, textBlock } from "./anthropic";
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

// ---- Posting plan -----------------------------------------------------------

const Plan = z.object({
  summary: z.string().describe("Two sentences on the logic of this plan, for the marketing team"),
  ideas: z.array(
    z.object({
      event_id: z.string().nullable().describe("Id of the event this post is about, exactly as given in square brackets, or null for a post not tied to an event"),
      title: z.string().describe("Working title, at most 9 words"),
      phase: z.enum(["teaser", "live", "recap", "evergreen"]),
      platforms: z.array(platformEnum),
      date: z.string().describe("YYYY-MM-DD"),
      time: z.string().describe("HH:MM, 24-hour, local time"),
      hook: z.string().describe("The opening line or first two seconds"),
      concept: z.string().describe("What the post shows and says, two or three sentences"),
      caption_angle: z.string().describe("The angle the caption should take, one sentence"),
      media_ids: z.array(z.string()).describe("Ids of photos or videos on file that this post should use; empty when nothing suitable exists yet"),
      needs_production: z.boolean().describe("True when video has to be filmed or edited by the production team"),
      rationale: z.string().describe("One sentence: why this angle on this day"),
    }),
  ),
});
/** The format is the marketer's choice for the whole plan, never the model's. */
export type PlannedIdea = z.infer<typeof Plan>["ideas"][number] & { format: PlanFormat };
export type PlanFormat = "video" | "static" | "carousel";
const FORMAT_BRIEF: Record<PlanFormat, string> = {
  video: "a reel (short vertical video). Plan what to film or cut; set needs_production when the footage still has to be filmed or edited",
  static: "a static post (one designed image built on the event's own photos)",
  carousel: "a carousel (a set of slides built on the event's own photos)",
};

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
  /** The format the marketer chose: every idea in the plan has it. */
  format: PlanFormat;
  /** Events that already have an idea or a post, so they get no other. */
  covered?: string[];
}): Promise<{ summary: string; ideas: PlannedIdea[] }> {
  const settings = getSettings();
  const today = todayIn(settings.timezone);
  const language = contentLanguage(input.language, input.school);
  // Events that already have their one post are not offered again.
  const alreadyCovered = new Set(input.covered ?? []);
  const events = input.events
    .filter((event) => !alreadyCovered.has(event.id))
    .map((event) => eventBrief(event.id, { limit: 24 }))
    .join("\n");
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
- The format is chosen by the marketer: every idea in this plan is ${FORMAT_BRIEF[input.format]}. Do not suggest or weigh other formats; shape each idea for this one.
- One topic, one post. Each event gets exactly one idea. The school posts (and promotes) each piece of content once, so never plan a teaser, a day-of post and a recap for the same event: the story, square and wide versions are made from the same visual. Leave out events that already have an idea or a post (see ALREADY SCHEDULED).
- Choosing the moment, from the dates: for something people should attend or sign up for, post early enough to act, usually three to ten days before; for results, celebrations and recaps, on the day or within 48 hours after. An event whose date is already past can only get a recap (past tense: what happened), dated after it; never an invitation. Events marked HIGHLIGHT come first; events without the mark get a post only when there is something worth saying.
- Every post is built on real pictures of the school. Work from the media actually on file and reference it by id in media_ids; set event_id to the event those pictures come from, also for evergreen ideas. An event with nothing on file yet can still be planned: leave media_ids empty, and the team adds photos (or films the reel) before the post is made.
- At most ${input.perWeek} posts in any calendar week, counting what is already scheduled. Never two posts on the same day.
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

  const byId = new Map(input.events.map((event) => [event.id, event]));
  const floor = today > input.from ? today : input.from;
  const covered = new Set(input.covered ?? []);
  const ideas: PlannedIdea[] = [];
  for (const raw of result.ideas) {
    if (!isISODate(raw.date) || raw.date < floor || raw.date > input.to) continue;
    const event = raw.event_id ? byId.get(raw.event_id) : undefined;
    // One event, one post: a second idea for an event, or one for an event already covered, is dropped.
    if (event && covered.has(event.id)) continue;
    if (event) covered.add(event.id);
    ideas.push({
      ...raw,
      format: input.format,
      needs_production: input.format === "video" ? raw.needs_production : false,
      event_id: event ? event.id : null,
      time: /^\d{2}:\d{2}$/.test(raw.time) ? raw.time : "12:30",
      platforms: raw.platforms.length ? raw.platforms : input.platforms,
    });
  }
  return { summary: result.summary, ideas };
}

// ---- Copy -------------------------------------------------------------------

/** Gemini models on the free tier that write natural Georgian, tried in this order when the chosen one is busy. */
const GEMINI_COPY_FALLBACKS = ["gemini-3.6-flash", "gemini-3.5-flash", "gemini-3.5-flash-lite"];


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
  caption: z.string().describe("The one caption of the post, without hashtags; the same text goes to every network"),
  hashtags: z.array(z.string()).describe("Hashtags, each starting with #"),
  alt_text: z.string(),
});

/** The copy in the other language, keeping every fact, name, figure and the school's tone. */
const TranslationOut = z.object({
  caption: z.string().describe("The caption in the target language, hashtags left out"),
  headline: z.string(),
  subheadline: z.string(),
  cta: z.string(),
  slides: z.array(z.object({ title: z.string(), body: z.string() })),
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

/**
 * Where the post stands in time relative to its event: the copy of a past event looks back on it
 * and the copy of a coming one invites people to it. Decided from the dates, never guessed.
 */
export function timing(event: EventItem | null, postedOn: string | null | undefined, today: string): { when: "before" | "during" | "after" | "unknown"; brief: string } {
  const posting = postedOn && isISODate(postedOn) ? postedOn : today;
  const start = event?.starts_on ?? null;
  const end = event?.ends_on ?? start;
  if (!event || !start) return { when: "unknown", brief: `The post goes out on ${posting} (${weekdayName(posting)}).` };
  if (posting < start) {
    const days = Math.round((Date.parse(start) - Date.parse(posting)) / 86400000);
    return { when: "before", brief: `The post goes out on ${posting} (${weekdayName(posting)}), ${days} day${days === 1 ? "" : "s"} BEFORE the event (${start}). The event has not happened yet: write an invitation or announcement in the future tense, with the date, time and place and what to do (register, come, apply). Never describe it as if it had taken place.` };
  }
  if (end && posting > end) {
    const days = Math.round((Date.parse(posting) - Date.parse(end)) / 86400000);
    return { when: "after", brief: `The post goes out on ${posting} (${weekdayName(posting)}), ${days} day${days === 1 ? "" : "s"} AFTER the event (${start}${end !== start ? ` to ${end}` : ""}). The event has already happened: write a recap in the past tense (what took place, who took part, what came of it, thanks). Do not invite people to it, do not give the time as if it were still to come, and do not call for registration.` };
  }
  return { when: "during", brief: `The post goes out on ${posting} (${weekdayName(posting)}), while the event is on (${start}${end !== start ? ` to ${end}` : ""}). Write it as happening now (today, this week), in the present tense.` };
}

function copyPrompt(request: CopyRequest): string {
  const media = mediaByIds(request.mediaIds);
  const playbook = playbookFor(request.mediaType, request.school.id);
  const wanted = request.platforms.map((p) => PLATFORM_LABEL[p]).join(", ");
  const language = contentLanguage(request.language, request.school);
  const today = todayIn(getSettings().timezone);
  const when = timing(request.event, request.scheduledOn, today);
  let text = `Write the copy for one social media post for ${request.school.name}.

POST
- Format: ${MEDIA_TYPE_LABEL[request.mediaType]}
- Platforms: ${wanted}. One caption goes to all of them, word for word, so write it to read well everywhere: clear first line, short paragraphs, emoji and hashtags the way the school uses them.
- Language: ${languageBrief(language, request.school)}
- Today is ${today} (${weekdayName(today)}). ${when.brief}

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
- caption: the one caption, without hashtags. hashtags: the hashtags as a separate list.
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
  let out!: z.infer<typeof CopyOut>;
  let model!: string;
  const withClaude = async () => {
    model = settings.models.copyClaude;
    out = await claudeJSON({ task: "copy", system, knowledge, schema: CopyOut, maxTokens: 16000, effort: "medium", messages: [{ role: "user", content: prompt }] });
  };
  if (copyEngine() === "claude") await withClaude();
  else {
    // Gemini's free tier turns requests away when a model is busy or its daily quota is spent.
    // The copy then comes from the next free model, and from Claude when none answers.
    const chosen = geminiModels().copy;
    const candidates = [chosen, ...GEMINI_COPY_FALLBACKS.filter((id) => id !== chosen)];
    let lastError: unknown = null;
    model = chosen;
    for (const candidate of candidates) {
      try {
        out = await geminiJSON({ task: "copy", model: candidate, system: `${system}\n\n${knowledge}`, input: prompt, schema: CopyOut, maxTokens: 16000, thinking: "medium" });
        model = candidate;
        lastError = null;
        break;
      } catch (error) {
        lastError = error;
        const status = error instanceof AIError ? error.status : undefined;
        if (!(status === 429 || status === 404 || (status != null && status >= 500))) throw error;
      }
    }
    if (lastError) {
      if (!claudeConfigured()) throw lastError;
      console.warn(`[copy] Gemini unavailable (${lastError instanceof Error ? lastError.message : lastError}); writing with Claude instead`);
      await withClaude();
    }
  }
  // The same caption on every network the post goes to.
  const platforms: PostCopy["platforms"] = {};
  const caption = { caption: out.caption.trim(), hashtags: out.hashtags.map((tag) => (tag.startsWith("#") ? tag : `#${tag}`).replace(/\s+/g, "")).filter((tag) => tag.length > 1) };
  for (const platform of request.platforms) platforms[platform] = { ...caption };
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

/** Writes the copy in the other language (Georgian ↔ English), as a native copywriter would. */
export async function translateCopy(input: { school: School; copy: PostCopy; language: string | null; title: string }): Promise<{ translation: NonNullable<PostCopy["translation"]>; model: string }> {
  const settings = getSettings();
  const from = contentLanguage(input.language, input.school).primary;
  const to = from === "Georgian" ? "English" : "Georgian";
  const caption = input.copy.platforms ? Object.values(input.copy.platforms)[0]?.caption ?? "" : "";
  const prompt = `Write this post's copy in ${to}. It was written in ${from} for ${input.school.name}.

Keep every fact, name, figure, date and link exactly; keep the structure (lines, emoji, paragraph breaks) and the school's tone. Write it as a ${to} copywriter would, not word for word.${to === "Georgian" ? ` ${GEORGIAN_CRAFT}` : " British spelling."} Proper names the school writes in English stay in English.

CAPTION (without hashtags)
${caption}

WORDS ON THE VISUAL
- headline: ${input.copy.headline ?? ""}
- subheadline: ${input.copy.subheadline ?? ""}
- cta: ${input.copy.cta ?? ""}
${input.copy.slides?.length ? `- slides:\n${input.copy.slides.map((slide, i) => `  ${i + 1}. ${slide.title} — ${slide.body}`).join("\n")}` : "- slides: none"}

Return the caption and the words on the visual in ${to}; keep the headline to seven words and the cta to four. Return as many slides as given, in the same order.`;
  const system = roleFor(settings.workspaceName);
  const knowledge = schoolKnowledge(input.school.id);
  let out: z.infer<typeof TranslationOut> | null = null;
  let model = "";
  if (copyEngine() === "gemini") {
    for (const candidate of [geminiModels().copy, ...GEMINI_COPY_FALLBACKS.filter((id) => id !== geminiModels().copy)]) {
      try {
        out = await geminiJSON({ task: "copy", model: candidate, system: `${system}\n\n${knowledge}`, input: prompt, schema: TranslationOut, maxTokens: 8000, thinking: "medium" });
        model = candidate;
        break;
      } catch (error) {
        const status = error instanceof AIError ? error.status : undefined;
        if (!(status === 429 || status === 404 || (status != null && status >= 500))) throw error;
        if (!claudeConfigured()) throw error;
      }
    }
  }
  if (!out) {
    model = settings.models.copyClaude;
    out = await claudeJSON({ task: "copy", system, knowledge, schema: TranslationOut, maxTokens: 8000, effort: "medium", messages: [{ role: "user", content: prompt }] });
  }
  return { translation: { language: to, caption: out.caption.trim(), headline: out.headline.trim(), subheadline: out.subheadline.trim(), cta: out.cta.trim(), slides: out.slides }, model };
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
  /** A graphic post: designed on brand colour, shapes and patterns, with no photo. */
  graphic?: boolean;
  canvas: CanvasId;
  scheduledOn?: string | null;
  /** Present for revisions: the current slides and what should change. */
  current?: SlideSpec[];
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

const NO_PHOTOS = (event: EventItem) =>
  new AIError(`“${event.title}” has no photos or videos yet, and every visual is built on real pictures. Press “Choose photos” to upload some, pick them from Google Drive or from the photo library, then design the visual.`, "claude");

/** What we know about the best practice of each format, applied by every layout decision. */
const DESIGN_RULES = `RULES (the school's own post style, and what performs on Instagram, Facebook and LinkedIn)
- The headline is the hook: it must make sense in under two seconds on a phone. Seven words or fewer where possible, 1–4 lines. Break lines where a reader would pause, and put the single most important phrase on a \`bar\` line (white bar). At most one \`bar\` and one \`soft\` line per headline; the rest plain.
- Dates, times and places go into chips, never into the headline: “17 November”, “12:00–13:00”, “BGA campus”. Use the formats the school uses in its own posts.
- eyebrow: the kind of post in one or two words with a colon (“Webinar:”), only where it helps.
- subtitle: one short supporting line. body: a sentence only where the layout has room.
- People: names and roles exactly as in the event details or the photo descriptions; never invent a name, a role, a figure or a quote. When no name is known, leave people out.
- Real photos only. Choose the photo that shows people and emotion over buildings and empty rooms, and the sharpest one when they compete. A photo the marketer chose for the post (marked CHOSEN) must appear on the visual: pick a layout that shows it.
- For every photo used, set focus_x and focus_y on the subject (the centre of the face for a portrait) and zoom: about 1.8–2.6 to fill a circle with one face, 1–1.3 for a group or a scene.
- cta: only when there is something to do (register, book a visit, follow the link). Two to four words.
- Text is always set on the brand colour, never over the photo, so it stays readable; the layouts take care of this, so put words only in the slots.`;

export async function designVisuals(request: DesignRequest): Promise<{ specs: SlideSpec[]; model: string }> {
  const settings = getSettings();
  const count = slideCount(request);
  const hint = [request.title, request.copy.headline, request.idea?.hook, request.idea?.concept, request.direction].filter(Boolean).join(" ");
  const media = request.graphic ? [] : mediaByIds(pickDesignMedia({ ...request, hint }));
  const content: Block[] = [];
  const photoLines: string[] = [];
  const photoIds: string[] = [];
  for (const item of media) {
    const buffer = await imageBuffer(item, 1024);
    if (!buffer) continue;
    const meta = item.analysis_meta;
    const focal = meta?.focal_x != null && meta?.focal_y != null ? ` · main subject at ${Math.round(meta.focal_x)}% across, ${Math.round(meta.focal_y)}% down` : "";
    content.push(textBlock(`PHOTO ${item.id}${item.kind === "video" ? " (still from a video)" : ""}:`), imageBlock(buffer));
    photoLines.push(`- ${item.id}${request.mediaIds.includes(item.id) ? " · CHOSEN by the marketer" : ""}${item.width && item.height ? ` (${item.width}×${item.height})` : ""}${focal}${item.analysis ? ` · ${clip(item.analysis, 260)}` : ""}`);
    photoIds.push(item.id);
  }
  // Posts about an event are always built on that event's own pictures, unless they are graphic.
  if (!request.graphic) {
    if (request.event && !photoIds.length) throw NO_PHOTOS(request.event);
    if (!photoIds.length) throw new AIError("There are no photos to build this visual on yet. Press “Choose photos” to upload some or pick them from the photo library, or make it a graphic post.", "claude");
  }

  const language = contentLanguage(request.language, request.school);
  const georgian = language.primary === "Georgian";
  const theme = themeFor(request.school, georgian);
  const what = request.mediaType === "carousel" ? (request.only != null ? `slide ${request.only + 1} of a ${request.current?.length ?? count}-slide carousel` : `a ${count}-slide carousel`) : request.mediaType === "video" ? "the cover of a reel" : request.mediaType === "story" ? "a story frame" : "a static post";
  const offered = request.graphic ? LAYOUTS.filter((id) => LAYOUT_GUIDE[id].photo !== "required") : LAYOUTS;
  const layoutList = offered.map((id) => `- ${id}: ${LAYOUT_GUIDE[id].use} Slots: ${LAYOUT_GUIDE[id].slots}${LAYOUT_GUIDE[id].photo === "required" ? " A photo is required." : request.graphic ? " (drawn without a photo: the brand's shapes and patterns take its place)" : ""}`).join("\n");
  const playbook = playbookFor(request.mediaType, request.school.id);
  // The layouts the school's latest posts used, so a new one can differ where another fits as well.
  const recent = list<{ spec: { layout?: string } | null }>(
    "visuals",
    "SELECT v.spec FROM visuals v JOIN posts p ON p.id = v.post_id WHERE p.school_id = ? AND v.idx = 0 AND v.spec IS NOT NULL ORDER BY v.updated_at DESC LIMIT 8",
    request.school.id,
  )
    .map((row) => row.spec?.layout)
    .filter(Boolean);

  let prompt = `Lay out ${what} for ${request.school.name}. For each slide, choose one layout from the school's own post patterns below and fill in its slots. The system draws the layouts in the school's brand (brand-colour canvas, heavy capitals, highlight bars running off the edge, white chips, circular portraits, the logo top left); you decide what goes where, which photo, and how it is cropped. The same design is then exported in every size the networks need (4:5 feed, 9:16 story, 1:1 and 1.91:1), so do not design for one size.

WHAT IT SAYS
${textForVisual(request)}
Language of everything on the visual: ${language.primary}. Use these words as given: you may break the headline into lines, choose the phrase for the highlight bar, shorten to fit and move dates, times and places into chips, but do not invent, translate or add facts.${georgian ? " Write Georgian in ordinary Georgian letters (mkhedruli), not in capitals: the layouts set Georgian headlines in capital forms themselves." : ""}

WHAT IT IS FOR
${request.event ? eventBrief(request.event.id, { media: false }) : "A general post, not tied to a specific event."}${request.idea?.concept ? `\nIdea: ${request.idea.concept}` : ""}${request.direction?.trim() ? `\nDirection from the marketer: ${request.direction.trim()}` : ""}
${timing(request.event, request.scheduledOn, todayIn(settings.timezone)).brief}${request.event && timing(request.event, request.scheduledOn, todayIn(settings.timezone)).when === "after" ? " So: no call to action to register or attend, and the date chip (if any) reads as the date it took place; photo, collage, counter, podium, quote and statement suit a recap." : ""}

LAYOUTS
${layoutList}

${
  request.graphic
    ? "GRAPHIC POST\nThis post is designed with no photo: set photo to null everywhere and leave people's photos null. The layouts fill the space with the brand's shapes, patterns and doodles. Put the weight on the words, figures, dates and chips."
    : `PHOTOS (attached above, in this order; refer to them by id)\n${photoLines.join("\n")}\nEvery slide shows one of these photos, except list slides and, optionally, the closing, quote and date slides. Use a different photo on each slide for as long as they last.`
}

VARIETY
The school wants its feed to look varied, not the same post every time. ${recent.length ? `Its latest posts used these layouts, newest first: ${recent.join(", ")}. ` : ""}Choose the layout that serves this post best; where two fit about equally, take the one used less recently. Colour and photo shapes vary on their own.
${theme.badges.length ? `\nPARTNER AND PROGRAMME LOGOS (for badge)\n${theme.badges.map((badge) => `- ${badge.id}: ${badge.label}`).join("\n")}\nUse one only when the post is about that programme or partner.\n` : ""}
${DESIGN_RULES}
${
  request.mediaType === "carousel" && request.only == null
    ? `- This is a carousel of ${count} slides. Slide 1 is the cover and must work on its own in the feed and on the profile grid: announcement, photo, spotlight or feature. Slides 2 to ${count - 1} make one point each (feature, speaker, list, statement or photo), each leaving people wanting the next. Slide ${count} is closing, with the call to action. Keep the same voice and rhythm across slides.`
    : request.mediaType === "video"
      ? "- This is a reel cover: one slide, usually photo or announcement, with the cover title as the headline. It shows cropped to 3:4 on the profile grid, so keep it bold and simple."
      : "- One slide."
}
${playbook ? `\nFORMAT PLAYBOOK (the house rules for this format)\n${playbook}\n` : ""}
Return exactly ${count} slide${count === 1 ? "" : "s"}.`;

  if (request.current?.length && (request.feedback?.trim() || request.only != null)) {
    const shown = request.only != null ? [request.current[request.only]].filter(Boolean) : request.current;
    prompt += `\n\nThis is a revision. The current slide${shown.length > 1 ? "s are" : " is"} below as JSON. ${request.feedback?.trim() ? `Change request from the marketer: ${request.feedback.trim()}` : "Rebuild it, keeping the same design."}\nKeep everything that was not asked to change.\n\n${JSON.stringify(shown, null, 1)}`;
  }
  content.push(textBlock(prompt));

  const result = await claudeJSON({
    task: "visual",
    system: roleFor(settings.workspaceName),
    knowledge: schoolKnowledge(request.school.id),
    schema: DesignOut,
    maxTokens: 16000,
    messages: [{ role: "user", content }],
  });
  const known = new Set(photoIds);
  const unused = [...photoIds];
  const specs = result.slides.slice(0, count).map((raw) => {
    const spec = normalizeSpec(raw);
    if (request.graphic) {
      spec.photo = null;
      spec.gallery = [];
      spec.people = spec.people.map((person) => ({ ...person, photo: null }));
      if (LAYOUT_GUIDE[spec.layout].photo === "required") spec.layout = spec.layout === "collage" || spec.layout === "poster" || spec.layout === "ribbon" ? "statement" : spec.layout === "podium" || spec.layout === "speaker" ? "list" : "announcement";
    }
    // Only photos we actually prepared, and every layout that needs a picture gets one.
    if (spec.photo && !known.has(spec.photo.id)) spec.photo = null;
    spec.gallery = spec.gallery.filter((use) => known.has(use.id));
    spec.people = spec.people.map((person) => ({ ...person, photo: person.photo && known.has(person.photo.id) ? person.photo : null }));
    for (const id of photosOf(spec)) {
      const at = unused.indexOf(id);
      if (at >= 0) unused.splice(at, 1);
    }
    if (spec.badge && !theme.badges.some((badge) => badge.id === spec.badge)) spec.badge = "";
    return spec;
  });
  // Photos the marketer chose are always on the visual: the first slide without one gets the
  // first of them (a layout with an optional photo then shows it), and so on while they last.
  const chosen = request.graphic ? [] : request.mediaIds.filter((id) => known.has(id));
  const unplaced = chosen.filter((id) => !specs.some((spec) => photosOf(spec).includes(id)));
  for (const spec of specs) {
    if (request.graphic) break;
    const needs = LAYOUT_GUIDE[spec.layout].photo === "required" || (LAYOUT_GUIDE[spec.layout].photo === "optional" && unplaced.length > 0);
    if (needs && !photosOf(spec).length) {
      const id = unplaced.shift() ?? unused.shift() ?? photoIds[0];
      const meta = media.find((item) => item.id === id)?.analysis_meta;
      spec.photo = { id, focus_x: meta?.focal_x ?? 50, focus_y: meta?.focal_y ?? 40, zoom: 1 };
    }
  }
  if (!specs.length) throw new AIError("Claude did not return a usable layout. Try again, or add more direction.", "claude");
  return { specs, model: claudeModel("visual") };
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

