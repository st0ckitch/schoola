// What Claude decides for each slide: a layout from the school's own post patterns and the words,
// photos and details that go into it. The look itself (type, colour, bars, spacing) is fixed in
// the layouts, so every visual stays on brand.
import { z } from "zod";

export const LAYOUTS = ["announcement", "speaker", "photo", "spotlight", "feature", "list", "statement", "greeting", "closing", "split", "collage", "quote", "date", "poster", "steps", "counter", "ribbon", "podium"] as const;
export type LayoutId = (typeof LAYOUTS)[number];

export const LAYOUT_GUIDE: Record<LayoutId, { use: string; slots: string; photo: "required" | "optional" | "none" }> = {
  announcement: {
    use: "Something people should come to or sign up for: a webinar, open day, workshop, meeting, deadline. The school's standard event post.",
    slots: "eyebrow (the kind of event, e.g. “Webinar:”), headline 2–4 lines with the key phrase on a `bar`, subtitle (one line), chips: date, time and place (at most 3, set on white boxes from the left edge), photo (the speaker or the event's best photo, shown in a circle on a diagonal band), people[0] optional (speaker's name and role beside the photo), cta (e.g. “Register online”), badge optional.",
    photo: "required",
  },
  speaker: {
    use: "A guest, speaker or teacher card, one per person or pair, often as a series (a parents' workshop programme).",
    slots: "chips[0] the date and chips[1] the time (stacked in a white box top-right), headline 1–3 lines: the talk's topic, first line on a `bar`; people: one or two speakers, each with name, role and photo (a circle portrait each).",
    photo: "required",
  },
  photo: {
    use: "A result, recap or piece of news told by one strong photo: a prize, a match, a trip, a performance.",
    slots: "headline 1–3 lines with the key words on a `bar`, photo (full width across the lower part), tag optional (a short label in a white tab at the bottom, such as the competition's name).",
    photo: "required",
  },
  spotlight: {
    use: "One person's success: a university offer (#ACCEPTED), an award, a scholarship.",
    slots: "headline: one short line (e.g. “#ACCEPTED”), subtitle: the institution, body: the programme or detail, chips: the country with its flag, and an amount (e.g. “$128,000 scholarship”) when there is one; people[0]: the student's name and photo (a circle portrait with a name tag); tag: the institution's name for the white box at the bottom.",
    photo: "required",
  },
  feature: {
    use: "A point told with a photo: a highlight, a fact about a programme, an inner slide of a carousel.",
    slots: "headline 1–3 lines with one line on a `bar` or `soft`, body optional (18 words at most), photo (a large circle at the bottom right).",
    photo: "required",
  },
  list: {
    use: "Grouped items: offers received by country, programme highlights, a schedule. Mostly an inner carousel slide.",
    slots: "headline 1–2 lines, groups: 1–4 groups, each with a label, an optional flag and 1–4 items (set in white boxes).",
    photo: "none",
  },
  statement: {
    use: "A number, a fact or a short quote that carries the slide.",
    slots: "stat (a big number or short figure such as “30” or “2nd”), headline 1–3 lines, body optional, photo optional (small circle).",
    photo: "optional",
  },
  greeting: {
    use: "A holiday or celebration greeting: Teacher's Day, Children's Day, New Year, graduation.",
    slots: "headline 1–3 lines with the key words on `soft`, decor “doodles”, photo (an arch at the bottom: the school's own people, never stock), body optional.",
    photo: "required",
  },
  split: {
    use: "A photo-led post with the text beside it: a news item, a programme, an achievement, a cover. A cleaner alternative to photo and feature.",
    slots: "eyebrow optional, headline 2–4 lines with one line on a `bar`, body optional (20 words at most), chips optional (date, place), cta optional, photo (a tall panel down one side).",
    photo: "required",
  },
  collage: {
    use: "A recap with several good photos: a trip, a sports day, a concert, a celebration.",
    slots: "headline 1–3 lines with one line on a `bar`, gallery: two to four different photos (the first is shown largest), tag optional (a short label, such as the event's name).",
    photo: "required",
  },
  quote: {
    use: "Someone's words: a student, a parent, a teacher, an alumnus, a guest.",
    slots: "body: the quote itself, exactly as said or written in the material, 35 words at most (never invented), people[0]: who said it, with role and photo (a portrait), headline optional: a short label line such as “Student voice”.",
    photo: "optional",
  },
  date: {
    use: "Save the date: an event whose date matters most.",
    slots: "stat: the day of the month as digits (e.g. “17”), eyebrow: the month and weekday (e.g. “November · Saturday”), headline 1–3 lines with one `bar`, chips: time and place, cta optional, photo optional.",
    photo: "optional",
  },
  poster: {
    use: "One strong photo that fills the whole post, with the headline on a brand-colour panel at the foot: a trip, a performance, a match, a campaign cover.",
    slots: "headline 1–3 lines with one `bar` or `soft` line, subtitle optional, chips optional (one or two), photo (full bleed; set focus on the subject), cta optional.",
    photo: "required",
  },
  steps: {
    use: "A numbered sequence: how to apply, the stages of a competition, a programme's path, a timeline.",
    slots: "headline 1–2 lines, groups: 2–5 groups, each with a label (the step's name) and items: one short line explaining it (or none); photo optional (a small shape in a corner).",
    photo: "optional",
  },
  counter: {
    use: "Two to four figures that tell the story together: scores, places, funds raised, years, participants.",
    slots: "headline 1–2 lines, groups: 2–4 groups, each with label = the figure (e.g. “43/45”, “100%”, “12 588 ₾”) and items[0] = what it is (four words at most); photo optional.",
    photo: "optional",
  },
  ribbon: {
    use: "A bold announcement where the headline runs across a diagonal band over the photo: a campaign, a deadline, a competition, a big news item.",
    slots: "headline 1–3 short lines (they sit on the band, five words a line at most), eyebrow optional, chips optional (date, deadline), photo (fills the post), cta optional.",
    photo: "required",
  },
  podium: {
    use: "A team, winners or a group of people with names: a competition team, new prefects, award winners, guest speakers.",
    slots: "headline 1–2 lines, people: 2–3 people, each with name, role (a place such as “1st place”, a subject, or a title) and photo; a group photo as photo (optional, shown behind).",
    photo: "required",
  },
  closing: {
    use: "The last slide of a carousel: the takeaway and what to do next.",
    slots: "headline 1–2 lines, cta (required), body: the website or another contact line, photo optional (a strip at the bottom).",
    photo: "optional",
  },
};

const PhotoUse = z.object({
  id: z.string().describe("Id of one of the photos listed, exactly as given"),
  focus_x: z.number().describe("Where the subject sits across the photo: 0 left edge to 100 right edge. For a person, the centre of the face"),
  focus_y: z.number().describe("Where the subject sits down the photo: 0 top to 100 bottom. For a person, the centre of the face"),
  zoom: z.number().describe("1 shows as much of the photo as the frame allows; up to 3 closes in on a face or a detail"),
});
export type PhotoUse = z.infer<typeof PhotoUse> & {
  /** Where this photo sits in the spec ("photo", "gallery.0", "people.1"); set when rendering. */
  slot?: string;
};

const Line = z.object({
  text: z.string().describe("One line of the headline, as it should break"),
  mark: z.enum(["none", "bar", "soft"]).describe("bar: on a white highlight bar; soft: on a bar in the brand's light colour; none: plain"),
});

const Chip = z.object({
  text: z.string().describe("Short: a date, a time, a place, a country, an amount"),
  icon: z.enum(["none", "date", "time", "place", "flag", "money"]),
  flag: z.string().describe("Two-letter country code when icon is flag (GB, US, IT, HK…), otherwise empty"),
});

const Person = z.object({
  name: z.string(),
  role: z.string().describe("Their role or title, short; empty when not needed"),
  photo: PhotoUse.nullable().describe("A photo of this person from the list, or null"),
});

const Group = z.object({
  label: z.string().describe("The group's heading, e.g. a country"),
  flag: z.string().describe("Two-letter country code for a flag beside the label, or empty"),
  items: z.array(z.string()).describe("1–4 short items"),
});

export const SlideSpec = z.object({
  layout: z.enum(LAYOUTS),
  eyebrow: z.string().describe("Small italic label above the headline, or empty"),
  headline: z.array(Line).describe("1–4 lines"),
  subtitle: z.string().describe("One supporting line, or empty"),
  body: z.string().describe("A short sentence where the layout has room for one, or empty"),
  stat: z.string().describe("A big figure for the statement layout, or empty"),
  chips: z.array(Chip),
  people: z.array(Person).describe("At most three; two for a speaker card"),
  photo: PhotoUse.nullable(),
  gallery: z.array(PhotoUse).describe("For the collage layout: two to four photos, largest first; otherwise empty"),
  groups: z.array(Group),
  cta: z.string().describe("Call to action, two to four words, or empty"),
  badge: z.string().describe("Id of a partner or programme logo for the top-right corner, from the list, or empty"),
  tag: z.string().describe("Short label for the white tab or box the layout has, or empty"),
  decor: z.enum(["none", "doodles"]),
  note: z.string().describe("One line for the marketer on why this layout and photo"),
});
/**
 * The look a post is drawn in: a colour tone and the shape photos are cropped into. Chosen by the
 * system so that posts in a row look different, the same for every slide of a post.
 */
export const TONES = ["brand", "light", "deep"] as const;
export const FRAMES = ["circle", "arch", "leaf", "rounded"] as const;
export interface Look {
  tone: (typeof TONES)[number];
  frame: (typeof FRAMES)[number];
}
/** The order looks rotate in: each step changes both the tone and the frame. */
export const LOOKS: Look[] = [
  { tone: "brand", frame: "circle" },
  { tone: "light", frame: "arch" },
  { tone: "deep", frame: "leaf" },
  { tone: "brand", frame: "rounded" },
  { tone: "light", frame: "circle" },
  { tone: "deep", frame: "arch" },
  { tone: "brand", frame: "leaf" },
  { tone: "light", frame: "rounded" },
  { tone: "deep", frame: "circle" },
  { tone: "brand", frame: "arch" },
  { tone: "light", frame: "leaf" },
  { tone: "deep", frame: "rounded" },
];
export const lookName = (look: Look) => `${look.tone === "brand" ? "Brand blue" : look.tone === "light" ? "Light" : "Deep"} · ${look.frame}`;
export const lookIndex = (look: Look | null | undefined) => (look ? LOOKS.findIndex((item) => item.tone === look.tone && item.frame === look.frame) : -1);

export type SlideSpec = Omit<z.infer<typeof SlideSpec>, "photo" | "gallery" | "people"> & {
  photo: PhotoUse | null;
  gallery: PhotoUse[];
  people: (Omit<z.infer<typeof Person>, "photo"> & { photo: PhotoUse | null })[];
  look?: Look;
  /** Drawn as a full-photo cover: the photo fills the canvas, the words sit over its foot. Keeps the layout to go back to. */
  cover?: { from: LayoutId };
  /** Text the marketer removed in the editor, by slot ("subtitle", "h.1", "chip.0", "cta"...). */
  hidden?: string[];
  /** Blocks the marketer moved in the editor: offsets as fractions of the canvas, by block name. */
  nudges?: Record<string, { dx: number; dy: number }>;
};

export const DesignOut = z.object({ slides: z.array(SlideSpec) });

const clamp = (value: number, low: number, high: number, fallback: number) => (Number.isFinite(value) ? Math.max(low, Math.min(high, value)) : fallback);

/** Fills gaps and clamps numbers so a spec from any source renders safely. */
export function normalizeLook(value: unknown): Look | undefined {
  const look = value as Partial<Look> | null | undefined;
  if (!look || !(TONES as readonly string[]).includes(look.tone ?? "") || !(FRAMES as readonly string[]).includes(look.frame ?? "")) return undefined;
  return { tone: look.tone!, frame: look.frame! };
}

export function normalizeSpec(input: Partial<SlideSpec> & { layout?: string }): SlideSpec {
  const photo = (use: PhotoUse | null | undefined): PhotoUse | null =>
    use && typeof use.id === "string" && use.id ? { id: use.id, focus_x: clamp(use.focus_x, 0, 100, 50), focus_y: clamp(use.focus_y, 0, 100, 40), zoom: clamp(use.zoom, 1, 3, 1) } : null;
  const text = (value: unknown, max = 400) => (typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "");
  const layout = (LAYOUTS as readonly string[]).includes(input.layout ?? "") ? (input.layout as LayoutId) : "photo";
  return {
    layout,
    eyebrow: text(input.eyebrow, 80),
    headline: (Array.isArray(input.headline) ? input.headline : [])
      .map((line) => ({ text: text(line?.text, 120), mark: line?.mark === "bar" || line?.mark === "soft" ? line.mark : ("none" as const) }))
      .filter((line) => line.text)
      .slice(0, 6),
    subtitle: text(input.subtitle, 160),
    body: text(input.body, 320),
    stat: text(input.stat, 16),
    chips: (Array.isArray(input.chips) ? input.chips : [])
      .map((chip) => ({ text: text(chip?.text, 60), icon: (["none", "date", "time", "place", "flag", "money"] as const).includes(chip?.icon as never) ? chip.icon : ("none" as const), flag: text(chip?.flag, 2).toUpperCase() }))
      .filter((chip) => chip.text)
      .slice(0, 4),
    people: (Array.isArray(input.people) ? input.people : [])
      .map((person) => ({ name: text(person?.name, 60), role: text(person?.role, 120), photo: photo(person?.photo) }))
      .filter((person) => person.name || person.photo)
      .slice(0, 3),
    photo: photo(input.photo),
    gallery: (Array.isArray(input.gallery) ? input.gallery : []).map((use) => photo(use)).filter((use): use is PhotoUse => !!use).slice(0, 4),
    groups: (Array.isArray(input.groups) ? input.groups : [])
      .map((group) => ({ label: text(group?.label, 40), flag: text(group?.flag, 2).toUpperCase(), items: (Array.isArray(group?.items) ? group.items : []).map((item) => text(item, 60)).filter(Boolean).slice(0, 4) }))
      .filter((group) => group.label || group.items.length)
      .slice(0, 4),
    cta: text(input.cta, 60),
    badge: text(input.badge, 80),
    tag: text(input.tag, 60),
    decor: input.decor === "doodles" ? "doodles" : "none",
    note: text(input.note, 240),
    ...(normalizeLook(input.look) ? { look: normalizeLook(input.look) } : {}),
    ...(input.cover && (LAYOUTS as readonly string[]).includes(input.cover.from) ? { cover: { from: input.cover.from } } : {}),
    ...(Array.isArray(input.hidden) && input.hidden.length ? { hidden: [...new Set(input.hidden.filter((slot): slot is string => typeof slot === "string" && /^[\w.]{1,40}$/.test(slot)))].slice(0, 40) } : {}),
    ...(input.nudges && typeof input.nudges === "object"
      ? {
          nudges: Object.fromEntries(
            Object.entries(input.nudges)
              .filter(([key, value]) => /^[\w.]{1,40}$/.test(key) && value && Number.isFinite(value.dx) && Number.isFinite(value.dy) && (Math.abs(value.dx) > 0.001 || Math.abs(value.dy) > 0.001))
              .slice(0, 40)
              .map(([key, value]) => [key, { dx: Math.max(-1, Math.min(1, value.dx)), dy: Math.max(-1, Math.min(1, value.dy)) }]),
          ),
        }
      : {}),
  };
}

/** The slide with the removed text taken out, so layouts never draw it and the rest closes up. */
export function withoutHidden(spec: SlideSpec): SlideSpec {
  const hidden = new Set(spec.hidden ?? []);
  if (!hidden.size) return spec;
  const out: SlideSpec = JSON.parse(JSON.stringify(spec));
  out.headline = out.headline.filter((_, i) => !hidden.has(`h.${i}`));
  if (hidden.has("eyebrow")) out.eyebrow = "";
  if (hidden.has("subtitle")) out.subtitle = "";
  if (hidden.has("body")) out.body = "";
  if (hidden.has("stat")) out.stat = "";
  if (hidden.has("cta")) out.cta = "";
  if (hidden.has("tag")) out.tag = "";
  out.chips = out.chips.filter((_, i) => !hidden.has(`chip.${i}`));
  out.people = out.people.map((person, i) => ({ ...person, name: hidden.has(`pname.${i}`) ? "" : person.name, role: hidden.has(`prole.${i}`) ? "" : person.role }));
  out.groups = out.groups.map((group, g) => ({ ...group, label: hidden.has(`glabel.${g}`) ? "" : group.label, items: group.items.filter((_, i) => !hidden.has(`gitem.${g}.${i}`)) })).filter((group) => group.label || group.items.length);
  return out;
}

/** Every photo a slide shows. */
export function photosOf(spec: SlideSpec): string[] {
  return [spec.photo?.id, ...spec.gallery.map((use) => use.id), ...spec.people.map((person) => person.photo?.id)].filter((id): id is string => !!id);
}
