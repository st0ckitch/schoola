// Measures text exactly as the browser will set it, using the same font files the post visuals
// load. Layouts are rendered in a frame that runs no scripts, so every line break and font size
// is decided here, on the server.
import fs from "node:fs";
import path from "node:path";
import * as fontkit from "fontkit";
import { FONT_CATALOG } from "@/lib/fonts.generated";

type FkFont = fontkit.Font;

interface Face {
  family: string;
  weightMin: number;
  weightMax: number;
  italic: boolean;
  file: string;
  ranges: [number, number][] | null;
  variable: boolean;
}

export interface TextStyle {
  /** Font families in order of preference, as in CSS. */
  stack: string[];
  weight: number;
  italic?: boolean;
  /** Capitals: Latin letters upper-cased, and the `case` feature on (Georgian capital forms). */
  caps?: boolean;
  /** Letter spacing in em. */
  tracking?: number;
}

const PUBLIC_DIR = path.join(/*turbopackIgnore: true*/ process.cwd(), "public");
let faces: Face[] | null = null;
const fonts = new Map<string, FkFont | null>();
const widths = new Map<string, number>();

function parseRanges(value: string | undefined): [number, number][] | null {
  if (!value) return null;
  const out: [number, number][] = [];
  for (const part of value.split(",")) {
    const match = part.trim().match(/^U\+([0-9A-F?]+)(?:-([0-9A-F]+))?$/i);
    if (!match) continue;
    const low = parseInt(match[1].replace(/\?/g, "0"), 16);
    const high = match[2] ? parseInt(match[2], 16) : parseInt(match[1].replace(/\?/g, "F"), 16);
    out.push([low, high]);
  }
  return out.length ? out : null;
}

/** Every @font-face of the catalog, read from the CSS files the visuals load. */
function allFaces(): Face[] {
  if (faces) return faces;
  faces = [];
  for (const font of FONT_CATALOG) {
    const cssFile = path.join(PUBLIC_DIR, font.css.replace(/^\//, ""));
    let css = "";
    try {
      css = fs.readFileSync(cssFile, "utf8");
    } catch {
      continue;
    }
    for (const block of css.match(/@font-face\s*{[^}]*}/g) ?? []) {
      const url = block.match(/url\(([^)]+)\)/)?.[1]?.replace(/["']/g, "");
      if (!url) continue;
      const weight = block.match(/font-weight:\s*(\d+)(?:\s+(\d+))?/);
      faces.push({
        family: font.family,
        weightMin: weight ? Number(weight[1]) : 400,
        weightMax: weight ? Number(weight[2] ?? weight[1]) : 400,
        italic: /font-style:\s*italic/.test(block),
        file: path.join(PUBLIC_DIR, url.replace(/^\//, "")),
        ranges: parseRanges(block.match(/unicode-range:\s*([^;]+);/)?.[1]),
        variable: /woff2-variations/.test(block) || (weight?.[2] != null && weight[2] !== weight[1]),
      });
    }
  }
  return faces;
}

function openFont(file: string): FkFont | null {
  if (fonts.has(file)) return fonts.get(file)!;
  let font: FkFont | null = null;
  try {
    const opened = fontkit.create(fs.readFileSync(/*turbopackIgnore: true*/ file));
    font = "fonts" in opened ? opened.fonts[0] : opened;
  } catch {
    font = null;
  }
  fonts.set(file, font);
  return font;
}

function instance(face: Face, weight: number): FkFont | null {
  const base = openFont(face.file);
  if (!base || !face.variable) return base;
  const key = `${face.file}@${weight}`;
  if (fonts.has(key)) return fonts.get(key)!;
  let varied: FkFont | null = base;
  try {
    varied = base.getVariation({ wght: Math.max(face.weightMin, Math.min(face.weightMax, weight)) });
  } catch {
    varied = base;
  }
  fonts.set(key, varied);
  return varied;
}

const covers = (face: Face, code: number) => !face.ranges || face.ranges.some(([low, high]) => code >= low && code <= high);

/** Distance in the order CSS uses to pick the nearest weight. */
function weightDistance(face: Face, wanted: number): number {
  if (wanted >= face.weightMin && wanted <= face.weightMax) return 0;
  const nearest = wanted < face.weightMin ? face.weightMin : face.weightMax;
  if (wanted > 500) return nearest > wanted ? nearest - wanted : 1000 + (wanted - nearest);
  if (wanted < 400) return nearest < wanted ? wanted - nearest : 1000 + (nearest - wanted);
  return Math.abs(nearest - wanted);
}

/** The face the browser would use for this character, or null when no family in the stack has it. */
function faceFor(code: number, style: TextStyle): { face: Face; font: FkFont } | null {
  for (const family of style.stack) {
    const candidates = allFaces().filter((face) => face.family === family && covers(face, code));
    if (!candidates.length) continue;
    const italic = candidates.filter((face) => face.italic === !!style.italic);
    const pool = italic.length ? italic : candidates;
    const face = [...pool].sort((a, b) => weightDistance(a, style.weight) - weightDistance(b, style.weight))[0];
    const font = instance(face, style.weight);
    if (font?.hasGlyphForCodePoint(code)) return { face, font };
  }
  return null;
}

const GEORGIAN = /[\u10A0-\u10FF\u1C90-\u1CBF\u2D00-\u2D2F]/;

/** What a capitals line actually shows: Latin upper-cased, Georgian left to the `case` feature. */
export function capsText(text: string): string {
  let out = "";
  for (const char of text) out += GEORGIAN.test(char) ? char : char.toUpperCase();
  return out;
}

export function hasGeorgian(text: string): boolean {
  return GEORGIAN.test(text);
}

/** Width in px of one line of text at the given size. */
export function textWidth(text: string, size: number, style: TextStyle): number {
  const shown = style.caps ? capsText(text) : text;
  const key = `${style.stack.join(",")}|${style.weight}|${style.italic ? 1 : 0}|${style.caps ? 1 : 0}|${shown}`;
  let units = widths.get(key);
  if (units == null) {
    // Runs of characters that share a font, each shaped on its own, as the browser falls back.
    const runs: { font: FkFont | null; text: string }[] = [];
    for (const char of shown) {
      const font = faceFor(char.codePointAt(0)!, style)?.font ?? null;
      const last = runs[runs.length - 1];
      if (last && last.font === font) last.text += char;
      else runs.push({ font, text: char });
    }
    const features = style.caps ? ["case"] : [];
    units = 0;
    for (const run of runs) {
      if (!run.font) {
        units += [...run.text].length * 0.58;
        continue;
      }
      const laid = run.font.layout(run.text, features);
      units += laid.positions.reduce((sum, position) => sum + position.xAdvance, 0) / run.font.unitsPerEm;
    }
    if (widths.size > 20_000) widths.clear();
    widths.set(key, units);
  }
  const letters = [...shown].length;
  return units * size + (style.tracking ?? 0) * size * letters;
}

const words = (text: string) => text.split(/\s+/).filter(Boolean);

/** Greedy line breaking. A single word wider than the line keeps a line of its own. */
export function wrapGreedy(text: string, size: number, style: TextStyle, width: number): string[] {
  const lines: string[] = [];
  let line = "";
  for (const word of words(text)) {
    const next = line ? `${line} ${word}` : word;
    if (line && textWidth(next, size, style) > width) {
      lines.push(line);
      line = word;
    } else line = next;
  }
  if (line) lines.push(line);
  return lines;
}

/**
 * Breaks text into exactly `count` lines (or fewer when there are fewer words), choosing the
 * breaks that make the longest line as short as possible, so the lines read as a balanced block.
 */
export function wrapBalanced(text: string, size: number, style: TextStyle, count: number): string[] {
  const list = words(text);
  if (count <= 1 || list.length <= 1) return [list.join(" ")];
  const n = list.length;
  const lines = Math.min(count, n);
  const span = (i: number, j: number) => textWidth(list.slice(i, j).join(" "), size, style);
  // best[k][i]: smallest possible longest line when words i.. are set in k lines.
  const best: number[][] = Array.from({ length: lines + 1 }, () => new Array(n + 1).fill(Infinity));
  const cut: number[][] = Array.from({ length: lines + 1 }, () => new Array(n + 1).fill(n));
  for (let i = 0; i < n; i++) best[1][i] = span(i, n);
  for (let k = 2; k <= lines; k++) {
    for (let i = 0; i <= n - k; i++) {
      for (let j = i + 1; j <= n - k + 1; j++) {
        const value = Math.max(span(i, j), best[k - 1][j]);
        if (value < best[k][i]) {
          best[k][i] = value;
          cut[k][i] = j;
        }
      }
    }
  }
  const out: string[] = [];
  let i = 0;
  for (let k = lines; k >= 1; k--) {
    const j = k === 1 ? n : cut[k][i];
    out.push(list.slice(i, j).join(" "));
    i = j;
  }
  return out;
}

/** The largest size, between `min` and `max`, at which every line fits the width unbroken. */
export function sizeToFit(lines: string[], style: TextStyle, width: number, max: number, min: number): number {
  let size = max;
  for (const line of lines) {
    const at = textWidth(line, max, style);
    if (at > width) size = Math.min(size, (max * width) / at);
  }
  return Math.max(min, Math.floor(size));
}

/** Largest size at which a paragraph wraps into at most `maxLines` lines of the given width. */
export function fitParagraph(text: string, style: TextStyle, width: number, opts: { max: number; min: number; maxLines: number }): { size: number; lines: string[] } {
  for (let size = opts.max; size >= opts.min; size -= 1) {
    const lines = wrapGreedy(text, size, style, width);
    if (lines.length <= opts.maxLines && lines.every((line) => textWidth(line, size, style) <= width)) {
      // Even out the lines at this size so the block does not end on a lonely word.
      const balanced = lines.length > 1 ? wrapBalanced(text, size, style, lines.length) : lines;
      return { size, lines: balanced.every((line) => textWidth(line, size, style) <= width) ? balanced : lines };
    }
  }
  const size = opts.min;
  return { size, lines: wrapGreedy(text, size, style, width) };
}
