// Shapes shared by the server API and the client.

export type Platform = "instagram" | "facebook" | "linkedin";
export type MediaType = "video" | "carousel" | "static" | "story";
export type Phase = "teaser" | "live" | "recap" | "evergreen";

export interface User {
  id: string;
  email: string;
  name: string;
  role: "admin" | "member";
  created_at: string;
  last_login_at: string | null;
}

export interface BrandColors {
  primary: string;
  secondary: string;
  accent: string;
  background: string;
  text: string;
}

/** The two languages the schools publish in. */
export type Language = "English" | "Georgian";

export interface School {
  id: string;
  short_name: string;
  name: string;
  /** The school's name in Georgian script. */
  name_local: string | null;
  tagline: string | null;
  about: string | null;
  /** Long-form reference: programmes, campus, accreditations, contacts. Markdown. */
  facts: string | null;
  audience: string | null;
  website: string | null;
  socials: Partial<Record<Platform, string>>;
  hashtags: string[];
  /** Languages the school posts in; the first one is the default for new content. */
  languages: string[];
  colors: BrandColors;
  fonts: { heading: string; body: string };
  brand_summary: string | null;
  /** The style guide learned from the school's post examples. */
  voice_profile: string | null;
  voice_updated_at: string | null;
  drive_folder_id: string | null;
  drive_folder_url: string | null;
  /** True when the platform created the Drive folder itself (connected Google account). */
  drive_folder_owned: boolean;
  /** The Google Calendar this school's events are added to, if any. */
  calendar_id: string | null;
  calendar_name: string | null;
  last_sync_at: string | null;
  last_sync_status: string | null;
  sort: number;
}

export type AssetKind = "logo" | "brandbook" | "font" | "pattern" | "reference" | "other";

export interface Asset {
  id: string;
  school_id: string | null;
  kind: AssetKind;
  label: string | null;
  name: string;
  mime: string;
  size: number;
  width: number | null;
  height: number | null;
  meta: Record<string, unknown>;
  created_at: string;
  url: string;
}

export interface EventItem {
  id: string;
  school_id: string;
  title: string;
  starts_on: string | null;
  ends_on: string | null;
  time_text: string | null;
  location: string | null;
  purpose: string | null;
  description: string | null;
  audience: string | null;
  key_messages: string | null;
  highlight: boolean;
  /** Promoted with paid reach. Only sponsored events get carousels. */
  sponsored: boolean;
  priority: number;
  category: string | null;
  /** Where the event came from: added here, a Drive folder, a calendar, or a newsletter. */
  source: "drive" | "manual" | "calendar" | "newsletter";
  /** For fetched events: the source they came from, and a link to the original entry. */
  import_source_id: string | null;
  external_url: string | null;
  source_name?: string | null;
  drive_folder_id: string | null;
  drive_url: string | null;
  drive_path: string | null;
  drive_doc_text: string | null;
  ai_summary: string | null;
  suggest_highlight: boolean | null;
  suggest_reason: string | null;
  locked: string[];
  archived: boolean;
  created_at: string;
  updated_at: string;
  synced_at: string | null;
  /** The copy of this event in Google Drive: null when there is none. */
  drive_state: DriveState | null;
  drive_error: string | null;
  /** The event's entry in Google Calendar: null when there is none. */
  calendar_state: DriveState | null;
  calendar_error: string | null;
  calendar_url: string | null;
  // computed
  images?: number;
  videos?: number;
  ideas?: number;
  posts?: number;
  cover_id?: string | null;
}

export type DriveState = "pending" | "synced" | "error";

/** A place events are fetched from by themselves. */
export type EventSourceKind = "ical" | "google" | "page";
export interface EventSource {
  id: string;
  school_id: string;
  kind: EventSourceKind;
  name: string;
  /** Where it reads from, in words safe to show: never a secret address. */
  origin: string | null;
  enabled: boolean;
  /** skipRoutine: leave out weekly and daily repeats. sort: let the brain sort new entries. keepInternal: keep entries meant for staff. */
  options: { skipRoutine?: boolean; sort?: boolean; keepInternal?: boolean };
  last_run_at: string | null;
  last_status: "ok" | "error" | null;
  last_error: string | null;
  stats: { found?: number; added?: number; updated?: number; removed?: number; left_out?: number };
  /** Entries the brain judged to be for staff only, and left out. */
  internal: number;
  /** Events in the workspace that came from this source. */
  events: number;
  /** Fetched events that someone deleted by hand, and that are therefore left out. */
  deleted: number;
  created_at: string;
}

export interface ImageAnalysis {
  description: string;
  subjects: string[];
  mood: string;
  quality: number;
  best_for: string[];
  focal_x: number;
  focal_y: number;
  identifiable_children: boolean;
  notes: string;
}

export interface VideoAnalysis {
  summary: string;
  orientation: string;
  scenes: { start: string; end: string; description: string; shot: string; quality: number; good_for: string }[];
  best_moments: { start: string; end: string; why: string }[];
  speech: string;
  quotes: { time: string; text: string; speaker: string }[];
  audio_notes: string;
  issues: string[];
  suggested_uses: string[];
}

export interface MediaItem {
  id: string;
  event_id: string | null;
  school_id: string;
  source: "drive" | "upload";
  name: string;
  mime: string;
  kind: "image" | "video";
  size: number | null;
  width: number | null;
  height: number | null;
  duration_ms: number | null;
  drive_url: string | null;
  drive_state: DriveState | null;
  drive_error: string | null;
  analysis: string | null;
  analysis_meta: Partial<ImageAnalysis & VideoAnalysis> | null;
  analyzed_at: string | null;
  created_at: string;
  thumb: string;
  url: string;
}

export interface Instruction {
  id: string;
  scope: string; // "all" or a school id
  topic: string;
  title: string;
  content: string;
  enabled: boolean;
  sort: number;
  updated_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface Playbook {
  id: string;
  media_type: MediaType;
  scope: string;
  title: string;
  content: string;
  enabled: boolean;
  sort: number;
  updated_by: string | null;
  created_at: string;
  updated_at: string;
}

/** A real published post the brain studies: pasted text, a screenshot, or both. */
export interface ReferencePost {
  id: string;
  school_id: string;
  platform: Platform;
  media_type: MediaType | null;
  caption: string;
  url: string | null;
  posted_at: string | null;
  metrics: { likes?: number; comments?: number; shares?: number; views?: number };
  source: "manual" | "screenshot" | "meta";
  pinned: boolean;
  /** What the brain noticed in the screenshot: layout, text on the image, visual style. */
  notes: string | null;
  language: string | null;
  /** "reading" while the screenshot is being read, "unread" when it still needs reading. */
  status: "ready" | "reading" | "unread" | "failed";
  error: string | null;
  image_url: string | null;
  created_at: string;
}

export type IdeaStatus = "scheduled" | "generated" | "published" | "dismissed";

export interface Idea {
  id: string;
  school_id: string;
  event_id: string | null;
  title: string;
  format: MediaType;
  phase: Phase | null;
  platforms: Platform[];
  scheduled_on: string | null;
  scheduled_time: string | null;
  hook: string | null;
  concept: string | null;
  caption_angle: string | null;
  rationale: string | null;
  media_ids: string[];
  needs_production: boolean;
  language: string | null;
  status: IdeaStatus;
  origin: "ai" | "manual";
  batch_id: string | null;
  post_id: string | null;
  brief_id: string | null;
  created_at: string;
  updated_at: string;
  event_title?: string | null;
  event_highlight?: boolean;
}

export interface PlatformCopy {
  caption: string;
  hashtags: string[];
}

export interface VideoPlan {
  hook: string;
  duration: string;
  beats: { time: string; visual: string; on_screen_text: string; audio: string }[];
  cover_text: string;
  audio_suggestion: string;
}

export interface PostCopy {
  headline?: string;
  subheadline?: string;
  cta?: string;
  slides?: { title: string; body: string }[];
  /** The one caption of the post, stored under each network it goes to (the same text on all). */
  platforms?: Partial<Record<Platform, PlatformCopy>>;
  /** The caption and the words on the visual in the other language, written on request. */
  translation?: { language: string; caption: string; headline: string; subheadline: string; cta: string; slides: { title: string; body: string }[] } | null;
  alt_text?: string;
  video?: VideoPlan | null;
}

export type PostStatus = "generating" | "draft" | "approved" | "published" | "failed";

export interface Visual {
  id: string;
  post_id: string;
  idx: number;
  kind: "html" | "image";
  width: number;
  height: number;
  html: string | null;
  /** The layout and words the visual is drawn from; present for visuals built from layouts. */
  spec: Record<string, unknown> | null;
  image_url: string | null;
  export_url: string | null;
  note: string | null;
  updated_at: string;
}

export interface Post {
  id: string;
  school_id: string;
  event_id: string | null;
  idea_id: string | null;
  title: string;
  media_type: MediaType;
  mode: "copy" | "full";
  platforms: Platform[];
  language: string | null;
  direction: string | null;
  media_ids: string[];
  /** Designed with no photo: brand colour, shapes and patterns only. */
  graphic: boolean;
  copy: PostCopy;
  status: PostStatus;
  stage: string | null;
  error: string | null;
  scheduled_on: string | null;
  scheduled_time: string | null;
  models: Record<string, string>;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  visuals?: Visual[];
  event_title?: string | null;
  cover?: Visual | null;
}

export interface BriefSpecs {
  format?: string;
  aspect?: string;
  duration?: string;
  platforms?: Platform[];
}

export interface Brief {
  id: string;
  school_id: string;
  event_id: string | null;
  idea_id: string | null;
  title: string;
  deliverable: string | null;
  specs: BriefSpecs;
  wishes: string | null;
  language: string | null;
  media_ids: string[];
  content: string;
  status: "generating" | "draft" | "final" | "failed";
  stage: string | null;
  error: string | null;
  deadline: string | null;
  models: Record<string, string>;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  event_title?: string | null;
}

export interface ActivityItem {
  id: string;
  at: string;
  user_id: string | null;
  user_name: string | null;
  school_id: string | null;
  type: string;
  entity: string | null;
  entity_id: string | null;
  title: string;
  detail: string | null;
  meta: Record<string, unknown>;
}

export interface Job {
  id: string;
  type: string;
  status: "running" | "done" | "failed";
  label: string | null;
  stage: string | null;
  progress: number | null;
  result: unknown;
  error: string | null;
  school_id: string | null;
  entity_id: string | null;
  created_at: string;
  finished_at: string | null;
}

export interface ModelSettings {
  brain: string;
  planner: string;
  visual: string;
  brief: string;
  vision: string;
  extract: string;
  copyProvider: "gemini" | "claude";
  copyGemini: string;
  copyClaude: string;
  video: string;
  visualEngine: "claude" | "gemini";
  image: string;
}

export interface AppSettings {
  workspaceName: string;
  timezone: string;
  models: ModelSettings;
  effort: { planner: string; visual: string; brief: string; brain: string };
  planner: { postsPerWeek: number; defaultPlatforms: Platform[] };
  drive: {
    syncMinutes: number;
    aiExtract: boolean;
    autoAnalyzeImages: boolean;
    /** Copy events and uploads made in the platform into the linked Drive folder. */
    mirror: boolean;
    /** Bring in events and files that appear in the linked Drive folder. */
    importEvents: boolean;
  };
  refusalFallback: boolean;
}

export interface SecretInfo {
  set: boolean;
  source: "settings" | "env" | null;
  hint: string | null;
}

export interface ProviderStatus {
  claude: SecretInfo;
  gemini: SecretInfo;
  /** `set` is true when either kind of Drive connection exists. */
  drive: SecretInfo & {
    /** Service account email, when one is saved. */
    email: string | null;
    /** Which connection is used: a signed-in Google account wins over a service account. */
    mode: "google" | "service" | null;
    google: { clientSet: boolean; connected: boolean; email: string | null };
    /** Whether the connection in use is allowed to add events to Google Calendar. */
    calendar: boolean;
    /** Picking photos from Google Drive: its API key is saved, and with the sign-in client it is ready. */
    picker: { set: boolean; ready: boolean };
  };
}

export interface Bootstrap {
  user: User;
  schools: School[];
  settings: AppSettings;
  providers: ProviderStatus;
  logos: Record<string, string | null>;
}

export interface ChatThread {
  id: string;
  school_id: string | null;
  title: string;
  created_at: string;
  updated_at: string;
}

export interface ChatMessage {
  id: string;
  thread_id: string;
  role: "user" | "assistant";
  content: string;
  created_at: string;
}
