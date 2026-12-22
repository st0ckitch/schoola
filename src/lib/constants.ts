import type { MediaType, Phase, Platform } from "./types";

/** Most post examples the brain keeps per school. */
export const MAX_EXAMPLES = 40;

export const PLATFORMS: { id: Platform; label: string; limit: number; hashtagHint: string }[] = [
  { id: "instagram", label: "Instagram", limit: 2200, hashtagHint: "5–10 hashtags" },
  { id: "facebook", label: "Facebook", limit: 5000, hashtagHint: "0–3 hashtags" },
  { id: "linkedin", label: "LinkedIn", limit: 3000, hashtagHint: "3–5 hashtags" },
];

/** Content languages. "Both" writes the caption in the school's main language, then the other. */
export const LANGUAGES = ["English", "Georgian"] as const;
export const LANGUAGE_CHOICES = [
  { value: "English", label: "English" },
  { value: "Georgian", label: "ქართული" },
  { value: "Both", label: "Both" },
];

export const PLATFORM_LABEL: Record<Platform, string> = {
  instagram: "Instagram",
  facebook: "Facebook",
  linkedin: "LinkedIn",
};

export const MEDIA_TYPES: { id: MediaType; label: string; short: string; hint: string }[] = [
  { id: "video", label: "Reel / Video", short: "Reel", hint: "Short vertical video. Highest reach." },
  { id: "carousel", label: "Carousel", short: "Carousel", hint: "Swipeable set of slides." },
  { id: "static", label: "Static", short: "Static", hint: "One designed image." },
  { id: "story", label: "Story", short: "Story", hint: "Full-screen, 24-hour format." },
];

export const MEDIA_TYPE_LABEL: Record<MediaType, string> = {
  video: "Reel",
  carousel: "Carousel",
  static: "Static",
  story: "Story",
};

export const PHASE_LABEL: Record<Phase, string> = {
  teaser: "Teaser",
  live: "Day of",
  recap: "Recap",
  evergreen: "Evergreen",
};

/** Canvas presets for generated visuals. */
export const CANVASES = {
  portrait: { id: "portrait", label: "Feed 4:5", width: 1080, height: 1350, ratio: "4:5", use: "Instagram and Facebook feed" },
  vertical: { id: "vertical", label: "Story / Reel 9:16", width: 1080, height: 1920, ratio: "9:16", use: "Stories and reel covers" },
  square: { id: "square", label: "Square 1:1", width: 1080, height: 1080, ratio: "1:1", use: "LinkedIn and Facebook" },
  landscape: { id: "landscape", label: "Wide 1.91:1", width: 1200, height: 628, ratio: "16:9", use: "Link posts and LinkedIn" },
} as const;

export type CanvasId = keyof typeof CANVASES;

export function defaultCanvas(mediaType: MediaType): CanvasId {
  return mediaType === "video" || mediaType === "story" ? "vertical" : "portrait";
}

export const INSTRUCTION_TOPICS = [
  "Tone of voice",
  "Content strategy",
  "Platforms",
  "Hashtags",
  "Visual style",
  "Audience",
  "Admissions",
  "Safeguarding",
  "Language",
  "Other",
];

export const BRIEF_DELIVERABLES = [
  { id: "reel", label: "Reel", aspect: "9:16", duration: "20–35 sec" },
  { id: "recap", label: "Event recap film", aspect: "16:9", duration: "60–90 sec" },
  { id: "stories", label: "Story sequence", aspect: "9:16", duration: "4–6 frames" },
  { id: "teaser", label: "Teaser", aspect: "9:16", duration: "10–15 sec" },
  { id: "interview", label: "Interview / testimonial", aspect: "9:16", duration: "30–45 sec" },
];

export const CLAUDE_MODEL_SUGGESTIONS = [
  { id: "claude-opus-5-5", label: "Claude Opus 5.5" },
  { id: "claude-fable-5-2", label: "Claude Fable 5.2" },
  { id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5" },
  { id: "claude-haiku-5-5", label: "Claude Haiku 5.5" },
];

export const GEMINI_TEXT_SUGGESTIONS = [
  { id: "gemini-3.6-flash", label: "Gemini 3.6 Flash (free tier)" },
  { id: "gemini-3.5-flash", label: "Gemini 3.5 Flash (free tier)" },
  { id: "gemini-4-hydrogen", label: "Gemini 4 Hydrogen" },
  { id: "gemini-3.8-flash", label: "Gemini 3.8 Flash" },
];

export const GEMINI_IMAGE_SUGGESTIONS = [{ id: "gemini-nano-banana-2.1", label: "Nano Banana 2.1" }];

export const EFFORT_LEVELS = ["low", "medium", "high", "xhigh"] as const;
