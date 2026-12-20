// Tasks that turn raw material (folders, photos, videos, brandbooks, old posts) into knowledge.
import fs from "node:fs";
import sharp from "sharp";
import { z } from "zod";
import type { Asset, ImageAnalysis, ReferencePost, School, VideoAnalysis } from "@/lib/types";
import { PLATFORM_LABEL } from "@/lib/constants";
import { find, list, update } from "../db";
import { imageBuffer, materialize, mediaRow } from "../media";
import { uploadPath } from "../paths";
import { getSettings } from "../settings";
import { clip, now, todayIn } from "../util";
import { claudeJSON, claudeText, imageBlock, pdfBlock, textBlock } from "./anthropic";
import { roleFor } from "./context";
import { AIError } from "./errors";
import { geminiDelete, geminiJSON, geminiModels, geminiUpload } from "./gemini";

// ---- Events from Drive folders --------------------------------------------

const EventInfo = z.object({
  title: z.string().describe("Clean event name without dates or folder clutter"),
  starts_on: z.string().nullable().describe("YYYY-MM-DD, or null when unknown"),
  ends_on: z.string().nullable().describe("YYYY-MM-DD for multi-day events, otherwise null"),
  time_text: z.string().nullable().describe("Time of day as written, e.g. 18:00–20:00"),
  location: z.string().nullable(),
  category: z.string().nullable().describe("One or two words: Concert, Sports, Open day, Trip, Academic, Ceremony, Community…"),
  purpose: z.string().nullable().describe("One or two sentences: why the school holds this event"),
  description: z.string().nullable().describe("What happens at the event, 2–5 sentences, only from the notes provided"),
  audience: z.string().nullable(),
  key_messages: z.string().nullable(),
  suggest_highlight: z.boolean().describe("Whether this looks like an event worth a social media campaign"),
  suggest_reason: z.string().describe("One sentence explaining the highlight suggestion"),
});
export type EventInfo = z.infer<typeof EventInfo>;

export async function extractEventInfo(input: {
  school: School;
  folderName: string;
  folderPath: string;
  notes: string;
  fileNames: string[];
  photos: number;
  videos: number;
}): Promise<EventInfo> {
  const settings = getSettings();
  return claudeJSON({
    task: "extract",
    system: roleFor(settings.workspaceName),
    schema: EventInfo,
    maxTokens: 6000,
    effort: "low",
    messages: [
      {
        role: "user",
        content: `A new event folder appeared in the ${input.school.name} (${input.school.short_name}) Google Drive. Read what is there and fill in the event record.

Today is ${todayIn(settings.timezone)}.
Folder name: ${input.folderName}
Folder path: ${input.folderPath}
Files: ${input.photos} photos, ${input.videos} videos${input.fileNames.length ? `\nSome file names: ${input.fileNames.slice(0, 25).join(", ")}` : ""}

Notes found in the folder:
${input.notes.trim() ? clip(input.notes, 9000) : "(no description document in the folder)"}

Use only what the folder name and notes tell you. Leave a field null rather than guess. A date written without a year belongs to the school year around today's date.`,
      },
    ],
  });
}

// ---- Photos ----------------------------------------------------------------

const ImageInfo = z.object({
  description: z.string().describe("Two sentences: what is in the photo and what is happening"),
  subjects: z.array(z.string()).describe("Short tags: who and what is visible"),
  mood: z.string(),
  quality: z.number().describe("1 to 5: sharpness, light, composition, usability on social media"),
  best_for: z.array(z.string()).describe("Where it would work: cover, carousel slide, story, background for text, not recommended"),
  focal_x: z.number().describe("Horizontal position of the main subject, 0 (left) to 100 (right)"),
  focal_y: z.number().describe("Vertical position of the main subject, 0 (top) to 100 (bottom)"),
  identifiable_children: z.boolean().describe("True when a pupil's face is clearly recognisable and prominent"),
  notes: z.string().describe("Anything the team should know: clutter, closed eyes, text in frame, cropping advice. Empty string if nothing"),
});

export async function analyzeImage(mediaId: string): Promise<ImageAnalysis> {
  const row = mediaRow(mediaId);
  if (!row) throw new Error("Media not found");
  const buffer = await imageBuffer(row, 1280);
  if (!buffer) throw new Error(`Could not load "${row.name}" for analysis`);
  const settings = getSettings();
  const result = await claudeJSON({
    task: "vision",
    system: roleFor(settings.workspaceName),
    schema: ImageInfo,
    maxTokens: 4000,
    effort: "low",
    messages: [
      {
        role: "user",
        content: [
          imageBlock(buffer),
          textBlock(`This photo ("${row.name}") is from a school event. Describe it for the marketing team's media library so they can find and choose photos without opening them. Describe people by role and activity, never by guessing who they are.`),
        ],
      },
    ],
  });
  const analysis: ImageAnalysis = {
    ...result,
    quality: Math.max(1, Math.min(5, Math.round(result.quality))),
    focal_x: Math.max(0, Math.min(100, result.focal_x)),
    focal_y: Math.max(0, Math.min(100, result.focal_y)),
  };
  update("media", mediaId, { analysis: analysis.description, analysis_meta: analysis, analyzed_at: now() });
  return analysis;
}

// ---- Videos ----------------------------------------------------------------

const VideoInfo = z.object({
  summary: z.string().describe("Three or four sentences: what the footage shows"),
  orientation: z.string().describe("vertical, horizontal or square"),
  scenes: z
    .array(
      z.object({
        start: z.string().describe("m:ss"),
        end: z.string().describe("m:ss"),
        description: z.string(),
        shot: z.string().describe("wide, medium, close-up, detail, moving, drone…"),
        quality: z.number().describe("1 to 5"),
        good_for: z.string().describe("hook, b-roll, emotional peak, ending, skip…"),
      }),
    )
    .describe("The footage broken into its distinct shots or moments, in order"),
  best_moments: z.array(z.object({ start: z.string(), end: z.string(), why: z.string() })).describe("The three to six strongest moments for a short social video"),
  speech: z.string().describe("Summary of anything said on camera. Empty string if there is no speech"),
  quotes: z.array(z.object({ time: z.string(), text: z.string(), speaker: z.string() })).describe("Short usable soundbites, verbatim"),
  audio_notes: z.string().describe("Music, crowd noise, wind, whether the original sound is usable"),
  issues: z.array(z.string()).describe("Shaky parts, bad light, focus problems, anything to avoid"),
  suggested_uses: z.array(z.string()),
});

const MAX_VIDEO_BYTES = 2 * 1024 * 1024 * 1024;

export async function analyzeVideo(mediaId: string): Promise<VideoAnalysis> {
  const row = mediaRow(mediaId);
  if (!row) throw new Error("Media not found");
  if (row.size && row.size > MAX_VIDEO_BYTES) {
    throw new AIError(`"${row.name}" is larger than 2 GB, which is more than Gemini can take. Export a smaller proxy file to analyse it.`, "gemini");
  }
  const settings = getSettings();
  const { file, release } = await materialize(row);
  let uploaded: { uri: string; name: string; mimeType: string } | null = null;
  try {
    uploaded = await geminiUpload(file, row.mime, row.name);
    const result = await geminiJSON({
      task: "video",
      model: geminiModels().video,
      schema: VideoInfo,
      maxTokens: 12000,
      thinking: "low",
      system: `You review raw event footage for the marketing team of ${settings.workspaceName}, which serves two schools in Tbilisi. Your notes go straight into a brief for the video editor, so timecodes must be accurate and descriptions concrete. Describe people by role and activity; never guess identities.`,
      input: [
        { type: "video", uri: uploaded.uri, mime_type: uploaded.mimeType },
        { type: "text", text: `Watch this clip ("${row.name}") from start to finish, including the sound, and log it for the editor.` },
      ],
    });
    const analysis: VideoAnalysis = {
      ...result,
      scenes: result.scenes.map((scene) => ({ ...scene, quality: Math.max(1, Math.min(5, Math.round(scene.quality))) })),
    };
    update("media", mediaId, { analysis: analysis.summary, analysis_meta: analysis, analyzed_at: now() });
    return analysis;
  } finally {
    release();
    if (uploaded) void geminiDelete(uploaded.name);
  }
}

// ---- Brandbooks ------------------------------------------------------------

const hex = z.string().nullable().describe("Hex colour such as #0A2540, or null when the brandbook does not say");
const BrandInfo = z.object({
  summary: z
    .string()
    .describe("Working summary of the guidelines in markdown, at most 350 words: logo usage and clear space, colour palette with hex codes and roles, typography, photography and imagery style, layout principles, tone of voice, explicit do's and don'ts"),
  colors: z.object({ primary: hex, secondary: hex, accent: hex, background: hex, text: hex }),
  heading_font: z.string().nullable().describe("Typeface named for headings"),
  body_font: z.string().nullable().describe("Typeface named for body text"),
  tagline: z.string().nullable(),
});
export type BrandInfo = z.infer<typeof BrandInfo>;

export async function extractBrand(asset: Asset & { path: string }, school: School): Promise<BrandInfo> {
  const abs = uploadPath(asset.path);
  const size = fs.statSync(abs).size;
  if (size > 30 * 1024 * 1024) {
    throw new AIError("This PDF is larger than 30 MB, which is more than Claude can read in one go. Compress it or export a lighter version.", "claude");
  }
  const settings = getSettings();
  return claudeJSON({
    task: "extract",
    system: roleFor(settings.workspaceName),
    schema: BrandInfo,
    maxTokens: 12000,
    effort: "medium",
    messages: [
      {
        role: "user",
        content: [
          pdfBlock(await fs.promises.readFile(abs)),
          textBlock(`This is the brandbook of ${school.name} (${school.short_name}). Read all of it, including the visuals, and extract the brand kit our designers and copywriters will work from. Report only what the document states or clearly shows.`),
        ],
      },
    ],
  });
}

// ---- Post examples ---------------------------------------------------------

const ScreenshotInfo = z.object({
  is_post: z.boolean().describe("False when the image is not a screenshot or photo of a published social media post"),
  caption: z
    .string()
    .describe("The post's caption copied character for character in its original language: wording, line breaks, emoji and hashtags. Leave out the interface around it (account name, like and comment counts, 'see more', timestamps, buttons). Empty string when no caption is visible"),
  platform: z.enum(["instagram", "facebook", "linkedin", "unknown"]),
  media_type: z.enum(["video", "carousel", "static", "story", "unknown"]).describe("What kind of post it is, judged from the interface: play button or reel layout, carousel dots, a single image, a story frame"),
  language: z.string().describe("Language or languages of the caption, e.g. Georgian, English, Georgian and English"),
  visual_notes: z.string().describe("Two or three sentences on the picture itself: layout, any words set on the image, colours, photo style, where the logo sits. Empty string when only text is visible"),
});

type ExampleRow = ReferencePost & { image_path: string | null; image_mime: string | null };

/** Reads one screenshot of a published post and fills in its caption and visual notes. */
export async function readPostScreenshot(id: string): Promise<void> {
  const post = find<ExampleRow>("reference_posts", id);
  if (!post?.image_path) throw new Error("Screenshot not found");
  const school = find<School>("schools", post.school_id);
  const settings = getSettings();
  // Large enough for small caption text to stay legible, small enough to send quickly.
  const image = await sharp(uploadPath(post.image_path), { failOn: "none" }).rotate().resize({ width: 1568, height: 1568, fit: "inside", withoutEnlargement: true }).flatten({ background: "#ffffff" }).jpeg({ quality: 88 }).toBuffer();
  const info = await claudeJSON({
    task: "vision",
    system: roleFor(settings.workspaceName),
    schema: ScreenshotInfo,
    maxTokens: 6000,
    effort: "low",
    messages: [
      {
        role: "user",
        content: [
          imageBlock(image),
          textBlock(`This is a screenshot of a post published by ${school?.name ?? "the school"}. The marketing team is giving it to you as an example of how the school really writes and designs its posts. Transcribe the caption exactly as published, in its original language and script (Georgian stays Georgian), and describe the visual.`),
        ],
      },
    ],
  });
  if (!info.is_post && !info.caption.trim()) {
    update("reference_posts", id, { status: "failed", error: "This does not look like a published post. Type the caption in by hand, or remove it." });
    return;
  }
  update("reference_posts", id, {
    caption: info.caption.trim(),
    notes: info.visual_notes.trim() || null,
    language: info.language.trim() || null,
    ...(info.platform !== "unknown" ? { platform: info.platform } : {}),
    ...(info.media_type !== "unknown" ? { media_type: info.media_type } : {}),
    status: "ready",
    error: info.caption.trim() ? null : "No caption was visible in the screenshot. You can type it in.",
  });
}

/** Studies the school's post examples and writes the style guide every new caption follows. */
export async function learnVoice(schoolId: string): Promise<string> {
  const school = find<School>("schools", schoolId);
  if (!school) throw new Error("School not found");
  const posts = list<ReferencePost>(
    "reference_posts",
    "SELECT * FROM reference_posts WHERE school_id = ? AND status = 'ready' AND TRIM(caption) != '' ORDER BY pinned DESC, created_at DESC LIMIT 40",
    schoolId,
  );
  if (posts.length < 3) throw new AIError("Add at least three post examples with their text first, so there is enough to learn the style from.", "claude");
  const settings = getSettings();
  const corpus = posts
    .map((post, index) => {
      const tag = [PLATFORM_LABEL[post.platform] ?? post.platform, post.media_type, post.posted_at?.slice(0, 10), post.pinned ? "marked as a model example" : null].filter(Boolean).join(", ");
      return `--- Example ${index + 1} (${tag}) ---\n${clip(post.caption, 2400)}${post.notes ? `\n[How it looked: ${clip(post.notes, 400)}]` : ""}`;
    })
    .join("\n\n");
  const { text } = await claudeText({
    task: "extract",
    system: roleFor(settings.workspaceName),
    maxTokens: 8000,
    effort: "medium",
    messages: [
      {
        role: "user",
        content: `Below are ${posts.length} real posts published by ${school.name} (${school.short_name}). Study how they are written and produce the style guide a copywriter will follow to write new posts that are indistinguishable from these.

Write it as short labelled sections in markdown, describing only what the examples actually show:

**Voice** – personality and attitude in two or three lines.
**How posts open** – the kinds of first line used, with two short patterns quoted from the examples.
**Structure and length** – the usual shape of a caption: how many paragraphs, sentence length, line breaks, lists.
**Copywriting techniques** – the devices that recur: questions, direct address, storytelling, numbers, quotes, repetition, contrasts, how achievements and people are presented.
**Vocabulary** – words and set phrases the school keeps using, and words it avoids.
**Emoji** – which ones, how many per post, where they sit (start of line, end of sentence, as bullets), and when none are used.
**Hashtags** – the hashtags that recur word for word, how many per post, where they are placed, and how they change by platform.
**Calls to action** – how posts end and what they ask the reader to do.
**Language** – which language each kind of post is written in, how Georgian and English are combined when both appear, and how names, dates and times are written.
**Visual habits** – only if the examples include notes on how posts looked: text on images, layouts, colours.
**Never** – three things this account never does.

Quote short fragments from the examples as evidence, in their original language. Stay under 450 words.

These examples are a sample, not the whole account. Describe the habits they show without turning gaps into bans: under **Never**, list only what the school plainly avoids on purpose, and do not forbid something just because these few posts had no occasion for it (a registration link in an invitation, a deadline in an admissions post, a question to the reader). Where a kind of post is missing from the sample (announcements and invitations, admissions and scholarships, another platform), say so in one line under the section it concerns instead of ruling on it. When a note says the line breaks were lost, do not describe line breaks.

${corpus}`,
      },
    ],
  });
  const profile = text.trim();
  update("schools", schoolId, { voice_profile: profile, voice_updated_at: now(), updated_at: now() });
  return profile;
}

// ---- Events listed in a newsletter, a web page or a screenshot ---------------------

const ListedEvents = z.object({
  issued_on: z.string().nullable().describe("The date of the newsletter or page itself as YYYY-MM-DD, or null when it carries none"),
  events: z.array(
    z.object({
      title: z.string().describe("The event's name as written, without its date"),
      starts_on: z.string().describe("YYYY-MM-DD"),
      ends_on: z.string().nullable().describe("YYYY-MM-DD when the entry runs over several days, otherwise null"),
      time_text: z.string().nullable().describe("Time of day in 24-hour form such as 15:40–17:20, or null when none is given"),
      location: z.string().nullable().describe("Where it takes place, as written"),
      audience: z.string().nullable().describe("Who it is for when the listing says so: a year group, parents, the whole school"),
    }),
  ),
});
export type ListedEvent = z.infer<typeof ListedEvents>["events"][number];

/**
 * Reads the list of upcoming events out of a newsletter (PDF), a web page (text) or a picture of
 * a calendar. Returns only what the document itself lists.
 */
export async function readListedEvents(input: { school: School; label: string; pdf?: Buffer; image?: { data: Buffer; mime: "image/jpeg" | "image/png" | "image/webp" | "image/gif" }; text?: string }): Promise<{ issued_on: string | null; events: ListedEvent[] }> {
  const settings = getSettings();
  const what = input.pdf ? "a newsletter or document" : input.image ? "a picture of a calendar or of a list of events" : "the text of a web page";
  const instructions = `This is ${what} from ${input.school.name} (${input.school.short_name}): “${input.label}”. The marketing team wants the events it announces put into their events list.

Find the dated list of what is coming up: usually a table or a calendar headed “Upcoming events”, “Dates for your diary”, “Calendar” or similar. Return every entry in it.

Rules:
- Return only entries from the dated list of what is coming up. Leave out articles about things that already happened, menus, awards, staff lists and contact details.
- A date written without a year belongs to the school year around the document's own date. If the document carries no date, use the school year around today, ${todayIn(settings.timezone)}.
- A range such as “9th – 13th Week” runs from its first day to its last day.
- One entry per row. When the same event is listed on separate days for different groups, keep the entries separate and give the group as the audience.
- Write times in 24-hour form. Keep names in the language they are written in.
- Do not add anything that is not in the document. Return an empty list when it has no list of dated events.`;
  const content = input.pdf ? [pdfBlock(input.pdf), textBlock(instructions)] : input.image ? [imageBlock(input.image.data, input.image.mime), textBlock(instructions)] : [textBlock(`${instructions}\n\nThe page:\n${clip(input.text ?? "", 60_000)}`)];
  const found = await claudeJSON({ task: input.text ? "extract" : "vision", system: roleFor(settings.workspaceName), schema: ListedEvents, maxTokens: 12_000, effort: "low", messages: [{ role: "user", content }] });
  const isDate = (value: string | null) => !!value && /^\d{4}-\d{2}-\d{2}$/.test(value);
  return {
    issued_on: isDate(found.issued_on) ? found.issued_on : null,
    events: found.events.filter((event) => event.title.trim() && isDate(event.starts_on)).map((event) => ({ ...event, title: event.title.trim(), ends_on: isDate(event.ends_on) && event.ends_on! > event.starts_on ? event.ends_on : null })),
  };
}

// ---- Sorting what a calendar holds ---------------------------------------------------

const SortedEntries = z.object({
  sorted: z.array(
    z.object({
      key: z.string().describe("The entry's key exactly as given, e.g. e12"),
      kind: z.enum(["event", "date", "internal"]),
      category: z.string().describe("One or two words in English: Holiday, Exams, Trip, Show, Concert, Sports, Competition, Fair, Assembly, Parents, Ceremony, Celebration, Community, Admin"),
      highlight: z.boolean().describe("True only for the few events that deserve a social media campaign"),
      reason: z.string().describe("When highlight is true, one short sentence saying why. Otherwise an empty string"),
    }),
  ),
});
export type SortedEntry = z.infer<typeof SortedEntries>["sorted"][number];

/**
 * A school calendar is kept for everyone who runs the school. This sorts its entries for the
 * marketing team: which are events, which are just dates to know, and which only concern staff.
 */
export async function sortCalendarEntries(input: { school: School; calendar: string; entries: { key: string; title: string; starts_on: string; ends_on: string | null; time_text: string | null; audience: string | null; location: string | null }[] }): Promise<Map<string, SortedEntry>> {
  const settings = getSettings();
  const out = new Map<string, SortedEntry>();
  for (let start = 0; start < input.entries.length; start += 120) {
    const batch = input.entries.slice(start, start + 120);
    const lines = batch.map((entry) => `[${entry.key}] ${entry.starts_on}${entry.ends_on ? ` to ${entry.ends_on}` : ""}${entry.time_text ? ` ${entry.time_text}` : ""} · ${clip(entry.title, 160)}${entry.audience ? ` · for ${clip(entry.audience, 80)}` : ""}${entry.location ? ` · at ${clip(entry.location, 60)}` : ""}`);
    const found = await claudeJSON({
      task: "extract",
      system: roleFor(settings.workspaceName),
      schema: SortedEntries,
      maxTokens: 16_000,
      effort: "low",
      messages: [
        {
          role: "user",
          content: `These entries were fetched from “${input.calendar}”, a calendar of ${input.school.name} (${input.school.short_name}). The marketing team plans the school's social media from them. Sort each entry.

kind:
- "event": something pupils, families or visitors take part in, or that the school would be glad to show: shows and concerts, trips, sports days and matches, fairs, competitions, festivals and themed days, celebrations, themed assemblies, open days, graduations.
- "date": a date families need to know that is not an occasion in itself: holidays and breaks, the start or end of a term, exam periods, report days, parent meetings.
- "internal": something only staff need: duty rotas, lesson observations, deadlines for teachers, entering or downloading data, meetings of staff, tests of the calendar, and entries that are fragments or too unclear to tell.

category: one or two words in English.
highlight: true only for events that deserve a campaign: a show, a graduation, a big competition, a festival, an open day. About one entry in eight at most; never a "date" or an "internal" entry.
reason: for highlights, one short sentence on why it is worth a campaign. Otherwise an empty string.

Judge from the title, dates and audience alone, and add nothing that is not there. Titles may be in Georgian or in English. Return one result per entry, with its key.

Entries:
${lines.join("\n")}`,
        },
      ],
    });
    for (const item of found.sorted) if (batch.some((entry) => entry.key === item.key)) out.set(item.key, item);
  }
  return out;
}
