// Turns slide specs into finished layouts for any canvas, and reads text edited inside a layout
// back into its spec, so the same visual can be re-drawn in every size the networks need.
import sharp from "sharp";
import type { School } from "@/lib/types";
import { imageFile, mediaByIds } from "../media";
import { Canvas, type PhotoInfo } from "./kit";
import { LAYOUT_RENDERERS } from "./layouts";
import { type Look, LOOKS, type SlideSpec, lookIndex, normalizeLook, normalizeSpec, photosOf, withoutHidden } from "./spec";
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

/** The same spec with every photo told which slot it fills, so the drawn image can say so. */
function withSlots(spec: SlideSpec): SlideSpec {
  return {
    ...spec,
    photo: spec.photo ? { ...spec.photo, slot: "photo" } : null,
    gallery: spec.gallery.map((use, i) => ({ ...use, slot: `gallery.${i}` })),
    people: spec.people.map((person, i) => ({ ...person, photo: person.photo ? { ...person.photo, slot: `people.${i}` } : null })),
  };
}

export function renderSlide(input: SlideSpec, options: RenderOptions): string {
  const spec = withSlots(withoutHidden(input));
  const look = spec.look ?? LOOKS[0];
  const theme = themeFor(options.school, options.georgian, look.tone);
  const canvas = new Canvas({
    frame: look.frame,
    nudges: input.nudges,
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
/** Crops set in the editor: the image's offset inside its frame, turned back into focus and zoom. */
function photoCrops(html: string): Map<string, { focus_x: number; focus_y: number; zoom: number }> {
  const out = new Map<string, { focus_x: number; focus_y: number; zoom: number }>();
  const pattern = /<img\b[^>]*\bdata-photo="([^"]+)"[^>]*>/gi;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(html))) {
    const tag = match[0];
    const attr = (name: string) => tag.match(new RegExp(`\\b${name}="([^"]*)"`))?.[1] ?? "";
    const frame = attr("data-frame").match(/^(\d+)x(\d+)$/);
    const style = attr("style");
    // The browser writes "left: -12px" with a space once the style was touched; the server "left:-12px".
    const num = (key: string) => Number(style.match(new RegExp(`(?:^|;)\\s*${key}:\\s*(-?[\\d.]+)px`))?.[1]);
    const left = num("left");
    const top = num("top");
    const rw = num("width");
    const rh = num("height");
    const zoom = Number(attr("data-zoom"));
    if (!frame || ![left, top, rw, rh, zoom].every(Number.isFinite) || rw <= 0 || rh <= 0) continue;
    const w = Number(frame[1]);
    const h = Number(frame[2]);
    // left = w/2 - fx*rw  →  fx = (w/2 - left)/rw
    const focus_x = Math.max(0, Math.min(100, ((w / 2 - left) / rw) * 100));
    const focus_y = Math.max(0, Math.min(100, ((h / 2 - top) / rh) * 100));
    out.set(match[1], { focus_x, focus_y, zoom: Math.max(1, Math.min(3, zoom)) });
  }
  return out;
}

/** Blocks whose wrapper was dragged: the offset from where the layout put it, as canvas fractions. */
function blockMoves(html: string, width: number, height: number): Record<string, { dx: number; dy: number }> {
  const out: Record<string, { dx: number; dy: number }> = {};
  const pattern = /<div\b[^>]*\bdata-block="([^"]+)"[^>]*\bdata-origin="(-?\d+),(-?\d+)"[^>]*\bstyle="([^"]*)"/gi;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(html))) {
    const style = match[4];
    const left = Number(style.match(/(?:^|;)\s*left:\s*(-?[\d.]+)px/)?.[1]);
    const top = Number(style.match(/(?:^|;)\s*top:\s*(-?[\d.]+)px/)?.[1]);
    if (!Number.isFinite(left) || !Number.isFinite(top)) continue;
    const dx = (left - Number(match[2])) / width;
    const dy = (top - Number(match[3])) / height;
    if (Math.abs(dx) > 0.001 || Math.abs(dy) > 0.001) out[match[1]] = { dx, dy };
  }
  return out;
}

export function applyEdits(input: SlideSpec, html: string, context?: { before: string; width: number; height: number }): SlideSpec {
  const spec: SlideSpec = JSON.parse(JSON.stringify(input));
  const slots = slotTexts(html);
  if (context) {
    // Text the marketer removed: a slot the layout showed before that is gone or empty now.
    const hidden = new Set(spec.hidden ?? []);
    for (const slot of slotTexts(context.before).keys()) {
      const now = slots.get(slot);
      if (!now || !now.join("").trim()) hidden.add(slot);
    }
    if (hidden.size) spec.hidden = [...hidden];
    // Blocks the marketer dragged: the drag adds to whatever offset the block already had, since
    // data-origin is where the layout put it before that offset.
    const moves = blockMoves(html, context.width, context.height);
    const nudges: Record<string, { dx: number; dy: number }> = { ...(spec.nudges ?? {}) };
    for (const [name, move] of Object.entries(moves)) {
      const before = spec.nudges?.[name] ?? { dx: 0, dy: 0 };
      const dx = move.dx - before.dx;
      const dy = move.dy - before.dy;
      // data-origin holds the unshifted position, so the measured move already includes the old offset.
      nudges[name] = { dx: before.dx + dx, dy: before.dy + dy };
    }
    for (const name of Object.keys(nudges)) if (html.includes(`data-block="${name}"`) && !(name in moves)) delete nudges[name];
    spec.nudges = Object.keys(nudges).length ? nudges : undefined;
  }
  for (const [slot, crop] of photoCrops(html)) {
    if (slot === "photo" && spec.photo) Object.assign(spec.photo, crop);
    const gallery = slot.match(/^gallery\.(\d+)$/);
    if (gallery && spec.gallery[Number(gallery[1])]) Object.assign(spec.gallery[Number(gallery[1])], crop);
    const person = slot.match(/^people\.(\d+)$/);
    if (person && spec.people[Number(person[1])]?.photo) Object.assign(spec.people[Number(person[1])].photo!, crop);
  }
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
