// Building blocks shared by the layouts: text that fits its box, highlight bars that run off the
// edge, white chips, photo frames, logo, watermark and the carousel's swipe cue. Everything is
// positioned in pixels for one canvas; nothing needs a script to lay out.
import { doodleSvg, flagSvg, hasFlag, iconSvg } from "./art";
import { capsText, fitParagraph, textWidth, wrapBalanced, type TextStyle } from "./measure";
import type { PhotoUse } from "./spec";
import { cssStack, type Theme } from "./theme";

export interface PhotoInfo {
  width: number;
  height: number;
  url: (width: number) => string;
}

export type FrameKind = "portrait" | "square" | "vertical" | "landscape";

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface CanvasInput {
  width: number;
  height: number;
  theme: Theme;
  photos: Map<string, PhotoInfo>;
  /** Position in a carousel (0-based) and the number of slides; a single post is 0 of 1. */
  index: number;
  total: number;
  seed: number;
  /** Shape photos are cropped into, where a layout leaves it open. */
  frame?: "circle" | "arch" | "leaf" | "rounded";
  /** Blocks the marketer moved, as fractions of the canvas. */
  nudges?: Record<string, { dx: number; dy: number }>;
}

export type FrameShape = "rect" | "circle" | "arch" | "rounded" | "leaf";

export function frameKind(width: number, height: number): FrameKind {
  const ratio = height / width;
  if (ratio > 1.5) return "vertical";
  if (ratio > 1.1) return "portrait";
  if (ratio > 0.85) return "square";
  return "landscape";
}

export const esc = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const px = (value: number) => `${Math.round(value * 10) / 10}px`;

export class Canvas {
  readonly W: number;
  readonly H: number;
  readonly kind: FrameKind;
  /** Type scale: 1 on a 1080 px wide feed post. */
  readonly u: number;
  /** Side margin, and the band at top and bottom that must stay clear of anything important. */
  readonly mx: number;
  readonly safeTop: number;
  readonly safeBottom: number;
  /**
   * The frame the composition is laid out in. On a story (9:16) it is the band the app's own
   * interface leaves free, about the height of a feed post; backgrounds still run to the edges.
   */
  readonly vt: number;
  readonly vh: number;
  readonly theme: Theme;
  readonly photos: Map<string, PhotoInfo>;
  readonly index: number;
  readonly total: number;
  readonly frame: "circle" | "arch" | "leaf" | "rounded";
  readonly nudges: Record<string, { dx: number; dy: number }>;
  private parts: string[] = [];
  /** Areas already taken, so decorations keep out of them. */
  readonly taken: Rect[] = [];
  private random: () => number;

  constructor(input: CanvasInput) {
    this.W = input.width;
    this.H = input.height;
    this.kind = frameKind(input.width, input.height);
    this.u = Math.min(this.W / 1080, this.H / 1000);
    this.theme = input.theme;
    this.photos = input.photos;
    this.index = input.index;
    this.total = input.total;
    this.frame = input.frame ?? "circle";
    this.nudges = input.nudges ?? {};
    // 4:5 posts show cropped to 3:4 in the profile grid (about 34 px off each side), so text keeps
    // well inside that. Stories and reels lose the top and bottom to the app's own interface.
    this.mx = this.kind === "landscape" ? 44 : 64 * this.u;
    this.safeTop = this.kind === "vertical" ? 250 : this.kind === "landscape" ? 34 : 54 * this.u;
    this.safeBottom = this.kind === "vertical" ? this.H - 330 : this.kind === "landscape" ? this.H - 34 : this.H - 54 * this.u;
    this.vt = this.kind === "vertical" ? this.safeTop - 54 * this.u : 0;
    this.vh = this.kind === "vertical" ? this.safeBottom + 54 * this.u - this.vt : this.H;
    let state = input.seed >>> 0 || 1;
    this.random = () => {
      state = (state + 0x6d2b79f5) >>> 0;
      let t = state;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  /** Bottom of the layout frame. */
  get vb() {
    return this.vt + this.vh;
  }
  get wide() {
    return this.kind === "landscape";
  }
  /** The wrapper attributes and the shifted position of a block the marketer may move. */
  block(name: string, x: number, y: number): { x: number; y: number; attrs: string } {
    const nudge = this.nudges[name];
    let nx = x;
    let ny = y;
    if (nudge) {
      // A moved block stays on the canvas whatever the size: its origin keeps inside the margins.
      nx = Math.max(this.mx * 0.5, Math.min(this.W - this.mx * 3, x + nudge.dx * this.W));
      ny = Math.max(this.safeTop * 0.5, Math.min(this.safeBottom - 60 * this.u, y + nudge.dy * this.H));
    }
    return { x: nx, y: ny, attrs: ` data-block="${name}" data-origin="${Math.round(x)},${Math.round(y)}"` };
  }
  get first() {
    return this.index === 0;
  }
  get last() {
    return this.index === this.total - 1;
  }
  get carousel() {
    return this.total > 1;
  }
  rand() {
    return this.random();
  }

  add(html: string, rect?: Rect) {
    this.parts.push(html);
    if (rect) this.taken.push(rect);
  }

  html(): string {
    const t = this.theme;
    return `<style>
.cv{position:relative;width:${this.W}px;height:${this.H}px;overflow:hidden;background:${t.bg};color:${t.ink};font-family:${cssStack(t.text)};font-kerning:normal}
.cv .ln{display:table;white-space:nowrap}
.cv .caps{font-feature-settings:"case" 1}
.cv img{display:block;max-width:none}
</style><div class="canvas cv">${this.parts.join("")}</div>`;
  }
}

// ---- Type -----------------------------------------------------------------------------------

export function fontCss(style: TextStyle, size: number): string {
  return `font-family:${cssStack(style)};font-weight:${style.weight};font-style:${style.italic ? "italic" : "normal"};font-size:${px(size)};${style.tracking ? `letter-spacing:${style.tracking}em;` : ""}`;
}

const shown = (text: string, style: TextStyle) => esc(style.caps ? capsText(text) : text);

export interface HeadLine {
  text: string;
  mark: "none" | "bar" | "soft";
}

interface LaidLine extends HeadLine {
  source: number;
}

export interface Block {
  html: string;
  height: number;
  width: number;
  size: number;
}

/** Relative line pitch of display type: bars are 1em tall with a small gap between them. */
const BAR_GAP = 0.1;

/**
 * Headline lines at the largest size that fits: every line keeps its own break, and only a line
 * too long for the box at any allowed size is split (evenly) into two or three.
 */
export function layoutHeadline(lines: HeadLine[], style: TextStyle, width: number, opts: { max: number; min: number; maxHeight: number; maxLines?: number }): { size: number; lines: LaidLine[] } {
  const maxLines = opts.maxLines ?? 6;
  let fallback: { size: number; lines: LaidLine[] } | null = null;
  for (let size = Math.round(opts.max); size >= Math.round(opts.min * 0.7); size -= 2) {
    const pad = size * 0.26;
    const out: LaidLine[] = [];
    let ok = true;
    for (const [source, line] of lines.entries()) {
      const room = line.mark === "none" ? width : width - pad;
      if (textWidth(line.text, size, style) <= room) {
        out.push({ ...line, source });
        continue;
      }
      let parts: string[] | null = null;
      for (let count = 2; count <= 3 && !parts; count++) {
        const tried = wrapBalanced(line.text, size, style, count);
        if (tried.length === count && tried.every((part) => textWidth(part, size, style) <= room)) parts = tried;
      }
      if (!parts) {
        ok = false;
        break;
      }
      for (const part of parts) out.push({ text: part, mark: line.mark, source });
    }
    if (!ok) continue;
    const height = out.length * size + (out.length - 1) * size * BAR_GAP;
    const result = { size, lines: out };
    // Breaking a line the marketer set is a last resort: only below the minimum size is it
    // better than keeping the lines whole at a smaller size.
    const broken = out.length > lines.length;
    if (out.length <= maxLines && height <= opts.maxHeight && (!broken || size < opts.min * 1.12)) return result;
    if (!fallback && out.length <= maxLines && height <= opts.maxHeight) fallback = result;
  }
  return fallback ?? { size: Math.round(opts.min * 0.7), lines: lines.map((line, source) => ({ ...line, source })) };
}

export function headlineHeight(count: number, size: number): number {
  return count * size + Math.max(0, count - 1) * size * BAR_GAP;
}

/**
 * Renders headline lines. Bars run off the left edge of the canvas (or the right, for a right-
 * aligned block), like the school's own posts; plain lines sit on the brand colour.
 */
export function headlineHtml(c: Canvas, laid: { size: number; lines: LaidLine[] }, x: number, y: number, width: number, opts: { style?: TextStyle; align?: "left" | "center" | "right"; bleed?: boolean; slot?: string; color?: string } = {}): Block {
  const style = opts.style ?? c.theme.display;
  const t = c.theme;
  const size = laid.size;
  const align = opts.align ?? "left";
  const slot = opts.slot ?? "h";
  let widest = 0;
  const rows = laid.lines
    .map((line, i) => {
      const w = textWidth(line.text, size, style);
      widest = Math.max(widest, w + (line.mark === "none" ? 0 : size * 0.26));
      const marked = line.mark !== "none";
      const bg = line.mark === "bar" ? t.bar : line.mark === "soft" ? t.soft : null;
      const color = line.mark === "bar" ? t.barInk : line.mark === "soft" ? t.softInk : (opts.color ?? t.ink);
      const padSide = size * 0.24;
      let box = "";
      if (marked) {
        if (align === "left") box = opts.bleed !== false ? `padding:0 ${px(padSide)} 0 ${px(x)};margin-left:${px(-x)};` : `padding:0 ${px(padSide)};margin-left:${px(-padSide)};`;
        else if (align === "right") box = opts.bleed !== false ? `padding:0 ${px(c.W - x - width)} 0 ${px(padSide)};margin-left:auto;margin-right:${px(-(c.W - x - width))};` : `padding:0 ${px(padSide)};margin-left:auto;margin-right:${px(-padSide)};`;
        else box = `padding:0 ${px(padSide)};margin:0 auto;`;
      } else if (align === "center") box = "margin:0 auto;";
      else if (align === "right") box = "margin-left:auto;";
      return `<div class="ln caps" data-slot="${slot}.${line.source}" style="${fontCss(style, size)}height:${px(size)};line-height:${px(size)};color:${color};${bg ? `background:${bg};` : ""}${box}${i ? `margin-top:${px(size * BAR_GAP)};` : ""}">${shown(line.text, style)}</div>`;
    })
    .join("");
  const height = headlineHeight(laid.lines.length, size);
  c.taken.push({ x: align === "right" ? x + width - widest : x, y, w: Math.min(width, widest), h: height });
  const b = c.block(slot === "h" ? "headline" : slot, x, y);
  return { html: `<div${b.attrs} style="position:absolute;left:${px(b.x)};top:${px(b.y)};width:${px(width)}">${rows}</div>`, height, width: widest, size };
}

/** A paragraph broken into lines that fit, at the largest size within the range. */
export function paragraphHtml(c: Canvas, text: string, x: number, y: number, width: number, opts: { style: TextStyle; max: number; min: number; maxLines: number; color?: string; align?: "left" | "center" | "right"; lineHeight?: number; slot: string }): Block {
  const fitted = fitParagraph(opts.style.caps ? capsText(text) : text, opts.style, width, { max: opts.max, min: opts.min, maxLines: opts.maxLines });
  const lh = opts.lineHeight ?? 1.24;
  const rows = fitted.lines
    .map((line) => `<div class="ln${opts.style.caps ? " caps" : ""}" data-slot="${opts.slot}" style="${fontCss(opts.style, fitted.size)}line-height:${px(fitted.size * lh)};${opts.align === "center" ? "margin:0 auto;" : opts.align === "right" ? "margin-left:auto;" : ""}">${esc(line)}</div>`)
    .join("");
  const widest = Math.max(0, ...fitted.lines.map((line) => textWidth(line, fitted.size, opts.style)));
  const height = fitted.lines.length * fitted.size * lh;
  c.taken.push({ x, y, w: widest, h: height });
  const b = c.block(opts.slot, x, y);
  return { html: `<div${b.attrs} style="position:absolute;left:${px(b.x)};top:${px(b.y)};width:${px(width)};color:${opts.color ?? c.theme.ink}">${rows}</div>`, height, width: widest, size: fitted.size };
}

export function paragraphHeight(text: string, width: number, opts: { style: TextStyle; max: number; min: number; maxLines: number; lineHeight?: number }): number {
  const fitted = fitParagraph(opts.style.caps ? capsText(text) : text, opts.style, width, opts);
  return fitted.lines.length * fitted.size * (opts.lineHeight ?? 1.24);
}

// ---- Chips and boxes ------------------------------------------------------------------------

export interface Chip {
  text: string;
  icon: "none" | "date" | "time" | "place" | "flag" | "money";
  flag: string;
}

const chipExtras = (chip: Chip, size: number) => {
  if (chip.icon === "flag" && chip.flag && hasFlag(chip.flag)) return size * 1.3;
  if (chip.icon === "place" || chip.icon === "money") return size * 1.12;
  return 0;
};

function chipInner(c: Canvas, chip: Chip, size: number, style: TextStyle, color: string, slot: string): string {
  const icon = chip.icon === "place" || chip.icon === "money" ? iconSvg(chip.icon, size * 0.86, color) : "";
  const flag = chip.icon === "flag" && chip.flag ? flagSvg(chip.flag, size * 0.7) : "";
  return `${icon}<span class="caps" data-slot="${slot}" style="${fontCss(style, size)}line-height:1;white-space:nowrap">${shown(chip.text, style)}</span>${flag}`;
}

/** The size at which every chip fits the width. */
export function chipSize(chips: Chip[], style: TextStyle, width: number, max: number, min: number): number {
  let size = max;
  for (const chip of chips) {
    const natural = textWidth(chip.text, max, style) + chipExtras(chip, max) + max * 0.62;
    if (natural > width) size = Math.min(size, (max * width) / natural);
  }
  return Math.max(min, Math.floor(size));
}

/** White boxes stacked from a canvas edge, one per chip, as on the school's event posts. */
export function chipStack(c: Canvas, chips: Chip[], x: number, y: number, opts: { size: number; side?: "left" | "right"; style?: TextStyle; gap?: number; slot?: string; box?: string; ink?: string; bleed?: boolean }): Block {
  const style = opts.style ?? { ...c.theme.display, weight: 700 };
  const size = opts.size;
  const h = size * 1.24;
  const gap = opts.gap ?? size * 0.22;
  const side = opts.side ?? "left";
  const box = opts.box ?? c.theme.bar;
  const ink = opts.ink ?? c.theme.barInk;
  let html = "";
  let widest = 0;
  chips.forEach((chip, i) => {
    const top = y + i * (h + gap);
    const textW = textWidth(chip.text, size, style) + chipExtras(chip, size);
    const inner = chipInner(c, chip, size, style, ink, chips.length === 1 && opts.slot && !/\./.test(opts.slot) && opts.slot !== "chip" ? opts.slot : `${opts.slot ?? "chip"}.${i}`);
    const pad = size * 0.34;
    widest = Math.max(widest, textW + pad);
    const bleed = opts.bleed !== false;
    const position =
      side === "left"
        ? `left:${px(bleed ? 0 : x - pad)};padding:0 ${px(pad)} 0 ${px(bleed ? x : pad)};`
        : `right:${px(bleed ? 0 : c.W - x - pad)};padding:0 ${px(bleed ? c.W - x : pad)} 0 ${px(pad)};`;
    html += `<div style="position:absolute;top:${px(top)};${position}height:${px(h)};display:flex;align-items:center;gap:${px(size * 0.26)};background:${box};color:${ink};width:max-content">${inner}</div>`;
    c.taken.push({ x: side === "left" ? 0 : x - textW, y: top, w: textW + x + pad, h });
  });
  const height = chips.length ? chips.length * h + (chips.length - 1) * gap : 0;
  // The whole stack moves as one block: a wrapper the size of the canvas carries the offset.
  const b = c.block(opts.slot && opts.slot !== "chip" ? opts.slot : "chips", 0, 0);
  return { html: html ? `<div${b.attrs} style="position:absolute;left:${px(b.x)};top:${px(b.y)};width:${px(c.W)};height:${px(c.H)};pointer-events:none"><div style="pointer-events:auto;display:contents">${html}</div></div>` : "", height, width: widest, size };
}

export const chipStackHeight = (count: number, size: number, gap?: number) => (count ? count * size * 1.24 + (count - 1) * (gap ?? size * 0.22) : 0);

/** The call to action: underlined italic capitals in a white box from the left edge. */
export function ctaBox(c: Canvas, text: string, x: number, y: number, size: number, maxWidth: number, bleed = true): Block {
  const style: TextStyle = { ...c.theme.display, weight: 800, italic: true };
  let s = size;
  const natural = textWidth(text, s, style);
  if (natural > maxWidth) s = Math.max(size * 0.62, (s * maxWidth) / natural);
  const h = s * 1.7;
  const pad = s * 0.5;
  const w = textWidth(text, s, style);
  c.taken.push({ x: bleed ? 0 : x - pad, y, w: (bleed ? x : pad) + w + pad, h });
  const b = c.block("cta", bleed ? 0 : x - pad, y);
  return {
    html: `<div${b.attrs} style="position:absolute;left:${px(b.x)};top:${px(b.y)};height:${px(h)};padding:0 ${px(pad)} 0 ${px(bleed ? x : pad)};display:flex;align-items:center;background:${c.theme.bar};width:max-content"><span class="caps" data-slot="cta" style="${fontCss(style, s)}line-height:1;color:${c.theme.barInk};text-decoration:underline;text-decoration-thickness:${px(Math.max(2, s * 0.07))};text-underline-offset:${px(s * 0.16)};white-space:nowrap">${shown(text, style)}</span></div>`,
    height: h,
    width: x + w + pad,
    size: s,
  };
}

export const ctaHeight = (size: number) => size * 1.7;

// ---- Pictures -------------------------------------------------------------------------------

/** Places a photo inside a frame: the subject at the centre where the photo allows, never a gap. */
/**
 * The photo inside its frame. The image carries the slot it came from and the frame size, so a
 * marketer can drag and zoom it in the editor and the new crop can be written back to the spec.
 */
export function photoImg(c: Canvas, use: PhotoUse, w: number, h: number): string {
  const info = c.photos.get(use.id);
  if (!info) return "";
  const cover = Math.max(w / info.width, h / info.height);
  const zoom = Math.max(1, Math.min(3, use.zoom || 1));
  const scale = cover * zoom;
  const rw = info.width * scale;
  const rh = info.height * scale;
  const fx = (use.focus_x ?? 50) / 100;
  const fy = (use.focus_y ?? 40) / 100;
  const left = Math.min(0, Math.max(w - rw, w / 2 - fx * rw));
  const top = Math.min(0, Math.max(h - rh, h / 2 - fy * rh));
  const source = rw > 1700 ? 2400 : 1600;
  const slot = use.slot ? ` data-photo="${use.slot}" data-id="${use.id}" data-frame="${Math.round(w)}x${Math.round(h)}" data-zoom="${zoom.toFixed(3)}"` : "";
  return `<img src="${info.url(source)}" alt=""${slot} style="position:absolute;left:${px(left)};top:${px(top)};width:${px(rw)};height:${px(rh)}">`;
}

/** Corner radii for a frame shape of the given size (the brand's circles, arches and leaves). */
export function shapeRadius(shape: FrameShape, w: number, h: number, u: number): string {
  const r = Math.min(w, h) / 2;
  if (shape === "circle") return "50%";
  if (shape === "arch") return `${px(w / 2)} ${px(w / 2)} 0 0`;
  if (shape === "leaf") return `${px(r * 1.6)} 0 ${px(r * 1.6)} 0`;
  if (shape === "rounded") return px(40 * u);
  return "0";
}

/**
 * What a frame shows when there is no photo: the brand's own pattern (its tiles of circles,
 * stars and arches) clipped to the same shape, or, without one, the soft colour with doodles.
 */
export function patternFrame(c: Canvas, rect: Rect, shape: FrameShape = "rect", opts: { ring?: number; ringColor?: string } = {}): string {
  const radius = shapeRadius(shape, rect.w, rect.h, c.u);
  c.taken.push(rect);
  const ring = opts.ring ? `<div style="position:absolute;left:${px(rect.x - opts.ring)};top:${px(rect.y - opts.ring)};width:${px(rect.w + opts.ring * 2)};height:${px(rect.h + opts.ring * 2)};border-radius:${shapeRadius(shape, rect.w + opts.ring * 2, rect.h + opts.ring * 2, c.u)};background:${opts.ringColor ?? c.theme.circle}"></div>` : "";
  const pattern = c.theme.patterns[Math.floor(c.rand() * c.theme.patterns.length)];
  let inner: string;
  if (pattern) {
    // The pattern covers the whole frame, shown a little larger than it so its tiles read big.
    const scale = Math.max(rect.w / pattern.ratio, rect.h) * 1.15;
    const tileH = scale;
    const tileW = scale * pattern.ratio;
    inner = `<img src="${pattern.url}" alt="" style="position:absolute;left:${px((rect.w - tileW) / 2)};top:${px((rect.h - tileH) / 2)};width:${px(tileW)};height:${px(tileH)}">`;
  } else {
    inner = doodles(c, { x: 0, y: 0, w: rect.w, h: rect.h }, Math.max(3, Math.round((rect.w * rect.h) / (160 * c.u * 160 * c.u))), ["star", "sparkle", "flower", "cloud", "sun", "heart", "book", "bulb"]);
  }
  return `${ring}<div style="position:absolute;left:${px(rect.x)};top:${px(rect.y)};width:${px(rect.w)};height:${px(rect.h)};overflow:hidden;border-radius:${radius};background:${c.theme.circle}">${inner}</div>`;
}

export function photoFrame(c: Canvas, use: PhotoUse | null, rect: Rect, opts: { shape?: FrameShape; ring?: number; ringColor?: string } = {}): string {
  if (!use || !c.photos.has(use.id)) return patternFrame(c, rect, opts.shape ?? "rect", opts);
  const shape = opts.shape ?? "rect";
  const radius = shapeRadius(shape, rect.w, rect.h, c.u);
  c.taken.push(rect);
  const ring = opts.ring ? `<div style="position:absolute;left:${px(rect.x - opts.ring)};top:${px(rect.y - opts.ring)};width:${px(rect.w + opts.ring * 2)};height:${px(rect.h + opts.ring * 2)};border-radius:${shapeRadius(shape, rect.w + opts.ring * 2, rect.h + opts.ring * 2, c.u)};background:${opts.ringColor ?? c.theme.circle}"></div>` : "";
  return `${ring}<div style="position:absolute;left:${px(rect.x)};top:${px(rect.y)};width:${px(rect.w)};height:${px(rect.h)};overflow:hidden;border-radius:${radius};background:${c.theme.circle}">${photoImg(c, use, rect.w, rect.h)}</div>`;
}

export function hasPhoto(c: Canvas, use: PhotoUse | null | undefined): use is PhotoUse {
  return !!use && c.photos.has(use.id);
}

export function logoHtml(c: Canvas, x: number, y: number, width: number): { html: string; height: number } {
  const logo = c.theme.logo;
  if (!logo) return { html: "", height: 0 };
  const height = width / logo.ratio;
  c.taken.push({ x, y, w: width, h: height });
  return { html: `<img src="${logo.url}" alt="" style="position:absolute;left:${px(x)};top:${px(y)};width:${px(width)};height:${px(height)}">`, height };
}

/** The logo's size: a fixed share of the width, capped so a tall lockup never dominates. */
export function logoBox(c: Canvas, share: number): { w: number; h: number } {
  const ratio = c.theme.logo?.ratio ?? 3;
  let w = c.W * share;
  const maxH = (c.wide ? 84 : 118) * c.u;
  if (w / ratio > maxH) w = maxH * ratio;
  return { w, h: c.theme.logo ? w / ratio : 0 };
}

/** The school's symbol, large and faint, as the posts' background watermark. */
export function watermark(c: Canvas, x: number, y: number, width: number, opacity = 0.085): string {
  const symbol = c.theme.symbol;
  if (!symbol) return "";
  return `<img src="${symbol.url}" alt="" style="position:absolute;left:${px(x)};top:${px(y)};width:${px(width)};height:${px(width / symbol.ratio)};opacity:${opacity}">`;
}

/** A partner or programme logo on a white ribbon running off the right edge. */
export function badgeHtml(c: Canvas, assetId: string, y: number, height: number): string {
  const badge = c.theme.badges.find((item) => item.id === assetId);
  if (!badge) return "";
  const logoH = height * 0.7;
  const logoW = Math.min(c.W * 0.3, logoH * badge.ratio);
  const pad = height * 0.3;
  c.taken.push({ x: c.W - logoW - pad * 2, y, w: logoW + pad * 2, h: height });
  return `<div style="position:absolute;right:0;top:${px(y)};height:${px(height)};padding:0 ${px(c.mx)} 0 ${px(pad)};display:flex;align-items:center;background:${c.theme.bar}"><img src="${badge.url}" alt="" style="width:${px(logoW)};height:${px(logoW / badge.ratio)};object-fit:contain"></div>`;
}

/** Slide dots and an arrow, so people know to swipe; the last slide has no arrow. */
export function swipeCue(c: Canvas): string {
  // Stories have their own progress bar along the top; the cue is for feed carousels.
  if (!c.carousel || c.kind === "vertical") return "";
  const dot = 11 * c.u;
  const gap = 9 * c.u;
  const dots = Array.from({ length: c.total }, (_, i) => `<span style="width:${px(i === c.index ? dot * 2.4 : dot)};height:${px(dot)};border-radius:${px(dot)};background:${i === c.index ? c.theme.ink : `${c.theme.ink}66`}"></span>`).join("");
  const arrow = c.last ? "" : `<svg viewBox="0 0 24 24" width="${px(dot * 2.4)}" height="${px(dot * 2.4)}" fill="none" stroke="${c.theme.ink}" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12h15M13 6l6 6-6 6"/></svg>`;
  const bottom = c.H - c.safeBottom + 4 * c.u;
  return `<div style="position:absolute;right:${px(c.mx * 0.8)};bottom:${px(Math.max(18 * c.u, bottom * 0.55))};display:flex;align-items:center;gap:${px(gap)};padding:${px(10 * c.u)} ${px(14 * c.u)};border-radius:${px(40 * c.u)};background:${c.theme.bg}d9">${dots}${arrow}</div>`;
}

/** Name on a soft box (or white), centred under a portrait; long names go on two lines. */
export function nameTag(c: Canvas, name: string, cx: number, y: number, opts: { maxWidth: number; size: number; caps?: boolean; tone?: "soft" | "bar"; slot: string; style?: TextStyle }): Block {
  const style: TextStyle = opts.style ?? (opts.caps ? { ...c.theme.display, weight: 800 } : { ...c.theme.text, weight: 500, caps: false });
  let size = opts.size;
  let lines = [name];
  if (textWidth(name, size, style) + size * 0.8 > opts.maxWidth && name.includes(" ")) lines = wrapBalanced(name, size, style, 2);
  for (const line of lines) {
    const w = textWidth(line, size, style) + size * 0.8;
    if (w > opts.maxWidth) size = Math.min(size, (size * opts.maxWidth) / w);
  }
  const bg = opts.tone === "bar" ? c.theme.bar : c.theme.soft;
  const ink = opts.tone === "bar" ? c.theme.barInk : c.theme.softInk;
  const lineH = size * (opts.caps ? 1.12 : 1.3);
  const rows = lines.map((line) => `<div class="ln${opts.caps ? " caps" : ""}" data-slot="${opts.slot}" style="${fontCss(style, size)}line-height:${px(lineH)};margin:0 auto;background:${bg};color:${ink};padding:0 ${px(size * 0.4)}">${shown(line, style)}</div>`).join(opts.caps ? `<div style="height:${px(size * 0.08)}"></div>` : "");
  const height = lines.length * lineH + (opts.caps ? (lines.length - 1) * size * 0.08 : 0);
  const width = Math.max(...lines.map((line) => textWidth(line, size, style))) + size * 0.8;
  c.taken.push({ x: cx - width / 2, y, w: width, h: height });
  const b = c.block(opts.slot, cx - opts.maxWidth / 2, y);
  return { html: `<div${b.attrs} style="position:absolute;left:${px(b.x)};top:${px(b.y)};width:${px(opts.maxWidth)}">${rows}</div>`, height, width, size };
}

/** Scatters line doodles over the free parts of an area, clear of text and photos. */
export function doodles(c: Canvas, area: Rect, count: number, names: string[]): string {
  const placed: Rect[] = [];
  let out = "";
  const colors = [c.theme.ink, c.theme.ink, c.theme.ink, c.theme.accent, c.theme.light];
  for (let i = 0, tries = 0; i < count && tries < count * 40; tries++) {
    const size = (54 + c.rand() * 70) * c.u;
    const x = area.x + c.rand() * Math.max(1, area.w - size);
    const y = area.y + c.rand() * Math.max(1, area.h - size);
    const rect = { x: x - 10 * c.u, y: y - 10 * c.u, w: size + 20 * c.u, h: size + 20 * c.u };
    const clash = [...c.taken, ...placed].some((other) => rect.x < other.x + other.w && rect.x + rect.w > other.x && rect.y < other.y + other.h && rect.y + rect.h > other.y);
    if (clash) continue;
    placed.push(rect);
    const name = names[i % names.length];
    const color = colors[Math.floor(c.rand() * colors.length)];
    out += `<div style="position:absolute;left:${px(x)};top:${px(y)};opacity:.95">${doodleSvg(name, size, color, (c.rand() - 0.5) * 40, 3.6)}</div>`;
    i++;
  }
  return out;
}
