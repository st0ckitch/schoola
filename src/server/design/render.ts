// Turns slide specs into finished layouts for any canvas, and reads text edited inside a layout
// back into its spec, so the same visual can be re-drawn in every size the networks need.
import sharp from "sharp";
import type { School } from "@/lib/types";
import { imageFile, mediaByIds } from "../media";
import { Canvas, type PhotoInfo } from "./kit";
import { LAYOUT_RENDERERS } from "./layouts";
import { type Look, LOOKS, type SlideSpec, lookIndex, normalizeLook, normalizeSpec, photosOf } from "./spec";
import { list } from "../db";
import { themeFor } from "./theme";

const sizes = new Map<string, { width: number; height: number }>();

/** Pixel size of each photo as served (EXIF rotation applied), for exact cropping. */
export async function preparePhotos(ids: string[]): Promise<Map<string, PhotoInfo>> {
  const out = new Map<string, PhotoInfo>();
  const rows = mediaByIds([...new Set(ids)]);
  await Promise.all(
    rows.map(async (row) => {
      let size = sizes.get(row.id);
      if (!size) {
        const file = await imageFile(row, 1600);
        if (!file) return;
        const meta = await sharp(file).metadata().catch(() => null);
        if (!meta?.width || !meta.height) return;
        size = { width: meta.width, height: meta.height };
        if (sizes.size > 5000) sizes.clear();
        sizes.set(row.id, size);
      }
      out.set(row.id, { ...size, url: (width) => `/api/media/${row.id}/file?w=${width}` });
    }),
  );
  return out;
}

export interface RenderOptions {
  school: School;
  georgian: boolean;
  width: number;
  height: number;
  photos: Map<string, PhotoInfo>;
  index: number;
  total: number;
  seed?: string;
}

function hash(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
}

export function renderSlide(spec: SlideSpec, options: RenderOptions): string {
  const look = spec.look ?? LOOKS[0];
  const theme = themeFor(options.school, options.georgian, look.tone);
  const canvas = new Canvas({
    frame: look.frame,
    width: options.width,
    height: options.height,
    theme,
    photos: options.photos,
    index: options.index,
    total: options.total,
    seed: hash(`${options.seed ?? ""}:${options.index}:${spec.layout}`),
  });
  if (spec.cover) LAYOUT_RENDERERS.poster(canvas, { ...spec, layout: "poster", photo: spec.photo ?? spec.gallery[0] ?? spec.people.find((person) => person.photo)?.photo ?? null });
  else LAYOUT_RENDERERS[spec.layout](canvas, spec);
  return canvas.html();
}

/** Renders every slide of a post for one canvas. */
export async function renderSlides(specs: SlideSpec[], options: Omit<RenderOptions, "photos" | "index" | "total">): Promise<string[]> {
  const photos = await preparePhotos(specs.flatMap(photosOf));
  return specs.map((spec, index) => renderSlide(spec, { ...options, photos, index, total: specs.length }));
}

const decode = (text: string) =>
  text
    .replace(/<[^>]*>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&");

/** The text of every element marked with a slot, in document order. */
function slotTexts(html: string): Map<string, string[]> {
  const out = new Map<string, string[]>();
  const pattern = /<([a-z0-9]+)\b[^>]*\bdata-slot="([^"]+)"[^>]*>([\s\S]*?)<\/\1>/gi;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(html))) {
    const list = out.get(match[2]) ?? [];
    list.push(decode(match[3]));
    out.set(match[2], list);
  }
  return out;
}

const joined = (parts: string[] | undefined) => (parts ? parts.join(" ").replace(/[ \t]+/g, " ").trim() : null);

/**
 * Takes the words a marketer typed into a layout and writes them into the spec. A headline line
 * that was given a line break becomes two lines with the same highlight.
 */
export function applyEdits(input: SlideSpec, html: string): SlideSpec {
  const spec: SlideSpec = JSON.parse(JSON.stringify(input));
  const slots = slotTexts(html);
  const headline: SlideSpec["headline"] = [];
  spec.headline.forEach((line, i) => {
    const text = slots.has(`h.${i}`) ? slots.get(`h.${i}`)!.join(" ") : line.text;
    for (const part of text.split(/\n+/)) if (part.trim()) headline.push({ text: part.replace(/\s+/g, " ").trim(), mark: line.mark });
  });
  spec.headline = headline;
  const single = (key: keyof Pick<SlideSpec, "eyebrow" | "subtitle" | "body" | "stat" | "cta" | "tag">, slot: string) => {
    const value = joined(slots.get(slot));
    if (value != null) spec[key] = value.replace(/\s*\n\s*/g, " ");
  };
  single("eyebrow", "eyebrow");
  single("subtitle", "subtitle");
  single("body", "body");
  single("stat", "stat");
  single("cta", "cta");
  single("tag", "tag");
  spec.chips = spec.chips.map((chip, i) => ({ ...chip, text: joined(slots.get(`chip.${i}`))?.replace(/\s*\n\s*/g, " ") ?? chip.text }));
  // Two speakers with the same role show it once, under both: an edit to it is for both.
  const sharedRole = spec.people.length === 2 && spec.people[0].role && spec.people[0].role.toLowerCase() === spec.people[1].role.toLowerCase() && !slots.has("prole.1");
  spec.people = spec.people.map((person, i) => ({
    ...person,
    name: joined(slots.get(`pname.${i}`))?.replace(/\s*\n\s*/g, " ") ?? person.name,
    role: joined(slots.get(`prole.${sharedRole ? 0 : i}`))?.replace(/\s*\n\s*/g, " ") ?? person.role,
  }));
  spec.groups = spec.groups.map((group, g) => ({
    ...group,
    label: joined(slots.get(`glabel.${g}`)) ?? group.label,
    items: group.items.map((item, i) => joined(slots.get(`gitem.${g}.${i}`)) ?? item),
  }));
  return normalizeSpec(spec);
}

export { normalizeSpec, photosOf };

/**
 * The look for a new design: the one after the look of the school's latest visual, so posts in a
 * row differ in colour and photo shape. With `after`, simply the next one after that look.
 */
export function nextLook(schoolId: string, after?: Look | null): Look {
  let current = after ?? null;
  if (!current) {
    const latest = list<{ spec: { look?: unknown } | null }>(
      "visuals",
      "SELECT v.spec FROM visuals v JOIN posts p ON p.id = v.post_id WHERE p.school_id = ? AND v.spec IS NOT NULL ORDER BY v.updated_at DESC LIMIT 1",
      schoolId,
    )[0];
    current = normalizeLook(latest?.spec?.look) ?? null;
  }
  const at = lookIndex(current);
  return LOOKS[at < 0 ? 0 : (at + 1) % LOOKS.length];
}
