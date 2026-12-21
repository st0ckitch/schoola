import type { Asset, EventItem, Instruction, MediaItem, MediaType, Playbook, ReferencePost, School } from "@/lib/types";
import { MEDIA_TYPE_LABEL, PLATFORM_LABEL } from "@/lib/constants";
import { find, get, list } from "../db";
import { getSettings } from "../settings";
import { addDays, clip, todayIn } from "../util";

/** The stable role prompt every Claude task starts from. */
export function roleFor(workspace: string): string {
  return `You are the marketing brain of ${workspace}, the in-house marketing workspace for two sister schools in Tbilisi, Georgia: British-Georgian Academy (BGA) and British International School of Tbilisi (BIST). You work as strategist, copy chief and art director alongside the schools' marketing team.

How you work:
- The knowledge base that follows is your source of truth: the school profile, brand, the team's house rules, real published posts and the events calendar.
- House rules written by the marketing team are binding. When they conflict with general best practice, the house rules win.
- Never invent facts about the schools, their events, people, dates, numbers or results. If a detail you need is missing, write around it and say what is missing.
- These are schools: protect pupils. Follow the safeguarding rules in the house rules to the letter.
- Write for the people who will read the output: busy marketers and, in the end, parents and pupils. Be specific and plain.`;
}

function bullet(label: string, value: string | null | undefined): string {
  return value && value.trim() ? `- ${label}: ${value.trim()}\n` : "";
}

export function instructionsFor(schoolId: string | null): Instruction[] {
  return list<Instruction>(
    "instructions",
    schoolId
      ? "SELECT * FROM instructions WHERE enabled = 1 AND (scope = 'all' OR scope = ?) ORDER BY sort, created_at, id"
      : "SELECT * FROM instructions WHERE enabled = 1 ORDER BY sort, created_at, id",
    ...(schoolId ? [schoolId] : []),
  );
}

function eventLine(event: EventItem, counts: { images: number; videos: number }): string {
  const date = event.starts_on
    ? event.ends_on && event.ends_on !== event.starts_on
      ? `${event.starts_on} to ${event.ends_on}`
      : event.starts_on
    : "date not set";
  let text = `- [${event.id}] ${date} · ${event.title}${event.category ? ` (${event.category})` : ""}${event.audience ? ` · for ${clip(event.audience, 80)}` : ""}${event.highlight ? " · HIGHLIGHT" : ""}${event.sponsored ? " · SPONSORED" : ""}\n`;
  if (event.purpose) text += `  Purpose: ${clip(event.purpose, 400)}\n`;
  const details = event.description || event.ai_summary;
  if (details) text += `  Details: ${clip(details, 500)}\n`;
  if (event.location || event.time_text) text += `  Where/when: ${[event.location, event.time_text].filter(Boolean).join(", ")}\n`;
  // A date fetched from a calendar with nothing on file yet stays short: there can be many.
  const bare = event.source !== "manual" && event.source !== "drive" && !counts.images && !counts.videos;
  if (!bare) text += `  Media on file: ${counts.images} photos, ${counts.videos} videos\n`;
  return text;
}

export function mediaCounts(eventId: string): { images: number; videos: number } {
  const record = get<{ images: number; videos: number }>(
    "SELECT SUM(kind = 'image') AS images, SUM(kind = 'video') AS videos FROM media WHERE event_id = ? AND removed = 0",
    eventId,
  );
  return { images: record?.images ?? 0, videos: record?.videos ?? 0 };
}

/**
 * Everything the brain knows about one school, as one deterministic block of text.
 * It is sent as a cached system block, so the ordering here must stay stable between calls.
 */
export function schoolKnowledge(schoolId: string): string {
  const school = find<School>("schools", schoolId);
  if (!school) return "";
  const settings = getSettings();
  const today = todayIn(settings.timezone);

  let text = `# KNOWLEDGE BASE: ${school.name} (${school.short_name})\n\n## School\n`;
  text += bullet("Name", `${school.name} (short name ${school.short_name})`);
  text += bullet("Name in Georgian", school.name_local);
  text += bullet("Tagline", school.tagline);
  text += bullet("About", school.about);
  text += bullet("Audience", school.audience);
  text += bullet("Website", school.website);
  const socials = Object.entries(school.socials ?? {}).filter(([, value]) => value);
  if (socials.length) text += bullet("Social accounts", socials.map(([key, value]) => `${PLATFORM_LABEL[key as keyof typeof PLATFORM_LABEL] ?? key}: ${value}`).join("; "));
  if (school.hashtags?.length) text += bullet("The school's own hashtags", school.hashtags.join(" "));
  const languages = school.languages?.length ? school.languages : ["English"];
  text += bullet("Languages", `${languages[0]} by default${languages.length > 1 ? `; also posts in ${languages.slice(1).join(", ")}` : ""}. Each request says which language to write in.`);
  if (school.facts?.trim()) text += `\n### School facts (checked reference: use these, do not embellish them)\n${school.facts.trim()}\n`;

  text += `\n## Brand\n`;
  const colors = school.colors ?? {};
  text += bullet("Colours", Object.entries(colors).filter(([, v]) => v).map(([k, v]) => `${k} ${v}`).join(", "));
  text += bullet("Typefaces", `headings "${school.fonts?.heading ?? "Inter"}", body "${school.fonts?.body ?? "Inter"}"`);
  const logos = list<Asset>("assets", "SELECT * FROM assets WHERE school_id = ? AND kind = 'logo' ORDER BY sort, created_at, id", schoolId);
  if (logos.length) text += bullet("Logos on file", logos.map((logo) => logo.label || logo.name).join("; "));
  if (school.brand_summary) text += `\nBrand guidelines (from the brandbook):\n${school.brand_summary.trim()}\n`;

  if (school.voice_profile) {
    text += `\n## Style guide (learned from the school's own published posts: follow it closely)\n${school.voice_profile.trim()}\n`;
    text += `\nThe guide describes habits seen in a sample of posts, not rules for every case. When the purpose of a post needs something the sample did not show, the purpose wins: an invitation states its date, time and place and gives one clear next step; an admissions or scholarship post says how to apply and by when. The marketing team's house rules always come before the guide.\n`;
  }

  const instructions = instructionsFor(schoolId);
  if (instructions.length) {
    text += `\n## House rules from the marketing team\n`;
    for (const item of instructions) text += `\n### ${item.topic}: ${item.title}\n${item.content.trim()}\n`;
  }

  const posts = list<ReferencePost>(
    "reference_posts",
    "SELECT * FROM reference_posts WHERE school_id = ? AND status = 'ready' AND (TRIM(caption) != '' OR notes IS NOT NULL) ORDER BY pinned DESC, created_at DESC, id LIMIT 20",
    schoolId,
  );
  if (posts.length) {
    text += `\n## Post examples: real posts this school published\nThese show how the school actually writes: its copywriting techniques, rhythm, emoji and hashtag habits. Match them in new posts. Never reuse their wording or their facts.\n`;
    for (const post of posts) {
      const tag = [PLATFORM_LABEL[post.platform] ?? post.platform, post.media_type ? MEDIA_TYPE_LABEL[post.media_type] : null, post.posted_at?.slice(0, 10), post.pinned ? "model example" : null]
        .filter(Boolean)
        .join(" · ");
      text += `\n[${tag}]\n${post.caption.trim() ? clip(post.caption, 1100) : "(caption not available)"}\n`;
      if (post.notes) text += `(How it looked: ${clip(post.notes, 300)})\n`;
    }
  }

  // What is coming up matters most, so it is never crowded out by a long list of past events
  // (calendars that are fetched can hold a great many): the next events first, then the recent ones.
  const upcoming = list<EventItem>(
    "events",
    "SELECT * FROM events WHERE school_id = ? AND archived = 0 AND (starts_on IS NULL OR COALESCE(ends_on, starts_on) >= ?) ORDER BY COALESCE(starts_on, '9999'), id LIMIT 90",
    schoolId,
    today,
  );
  const recent = list<EventItem>(
    "events",
    "SELECT * FROM events WHERE school_id = ? AND archived = 0 AND COALESCE(ends_on, starts_on) < ? AND starts_on >= ? ORDER BY starts_on DESC, id LIMIT 30",
    schoolId,
    today,
    addDays(today, -120),
  ).reverse();
  const events = [...recent, ...upcoming];
  text += `\n## Events calendar\n`;
  if (!events.length) text += "No events are on file yet.\n";
  else text += "A type in brackets such as (Holiday), (Exams) or (Term dates) marks a date to plan around, not an occasion to post about. An entry without a “Media on file” line has no photos or videos yet.\n";
  for (const event of events) text += eventLine(event, mediaCounts(event.id));
  return text;
}

export function workspaceKnowledge(): string {
  const schools = list<School>("schools", "SELECT * FROM schools ORDER BY sort, id");
  return schools.map((school) => schoolKnowledge(school.id)).join("\n\n---\n\n");
}

function duration(ms: number | null): string {
  if (!ms) return "";
  const seconds = Math.round(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

export function describeMedia(item: Pick<MediaItem, "id" | "name" | "kind" | "width" | "height" | "duration_ms" | "analysis" | "analysis_meta">): string {
  const size = item.width && item.height ? ` ${item.width}×${item.height}` : "";
  const length = item.kind === "video" && item.duration_ms ? ` ${duration(item.duration_ms)}` : "";
  let line = `- [${item.id}] ${item.kind === "video" ? "VIDEO" : "PHOTO"} "${item.name}"${size}${length}`;
  if (item.analysis) line += `\n  ${clip(item.analysis, 700)}`;
  const meta = item.analysis_meta;
  if (item.kind === "image" && meta?.quality) {
    line += `\n  Quality ${meta.quality}/5${meta.best_for?.length ? `; best for ${meta.best_for.join(", ")}` : ""}${meta.identifiable_children ? "; identifiable pupils: check consent" : ""}`;
  }
  if (item.kind === "video" && meta?.best_moments?.length) {
    line += `\n  Best moments: ${meta.best_moments.slice(0, 6).map((m) => `${m.start}–${m.end} ${m.why}`).join(" | ")}`;
  }
  return line;
}

/** Full detail of one event, including its media inventory, for tasks that work on that event. */
export function eventBrief(eventId: string, options: { media?: boolean; limit?: number } = {}): string {
  const event = find<EventItem>("events", eventId);
  if (!event) return "";
  let text = `EVENT [${event.id}]: ${event.title}${event.highlight ? " (marked HIGHLIGHT by the team)" : ""}${event.sponsored ? " (SPONSORED: its post is promoted with paid reach)" : ""}\n`;
  text += bullet("Dates", [event.starts_on, event.ends_on && event.ends_on !== event.starts_on ? `to ${event.ends_on}` : null].filter(Boolean).join(" ") || "not set");
  text += bullet("Time", event.time_text);
  text += bullet("Location", event.location);
  text += bullet("Type", event.category);
  text += bullet("Purpose", event.purpose);
  text += bullet("Audience", event.audience);
  text += bullet("Key messages", event.key_messages);
  text += bullet("Description", event.description);
  if (event.drive_doc_text && event.drive_doc_text !== event.description) {
    text += `\nNotes from the event folder on Drive:\n${clip(event.drive_doc_text, 4000)}\n`;
  }
  if (options.media !== false) {
    const media = list<MediaItem>("media", "SELECT * FROM media WHERE event_id = ? AND removed = 0 ORDER BY kind DESC, name LIMIT ?", eventId, options.limit ?? 60);
    const counts = mediaCounts(eventId);
    text += `\nMedia on file: ${counts.images} photos, ${counts.videos} videos.\n`;
    if (media.length) text += media.map(describeMedia).join("\n") + "\n";
  }
  return text;
}

export function playbookFor(mediaType: MediaType, schoolId: string): string {
  const items = list<Playbook>(
    "playbooks",
    "SELECT * FROM playbooks WHERE enabled = 1 AND media_type = ? AND (scope = 'all' OR scope = ?) ORDER BY sort, created_at, id",
    mediaType,
    schoolId,
  );
  return items.map((item) => `### ${item.title}\n${item.content.trim()}`).join("\n\n");
}
