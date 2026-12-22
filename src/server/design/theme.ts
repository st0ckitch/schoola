// The school's look, worked out from its brand kit: colours, the logo made for its brand colour,
// the symbol used as a watermark, and the type for each language.
import type { Asset, School } from "@/lib/types";
import { list } from "../db";
import type { TextStyle } from "./measure";

export interface ThemeAsset {
  id: string;
  url: string;
  /** Width divided by height. */
  ratio: number;
  label: string;
}

export interface Theme {
  /** Canvas colour: the brand's main colour. */
  bg: string;
  /** Text set straight on the canvas. */
  ink: string;
  /** Highlight bars and boxes, and the text on them. */
  bar: string;
  barInk: string;
  /** The brand's light colour: soft bars, light text, circles behind portraits. */
  soft: string;
  softInk: string;
  circle: string;
  accent: string;
  /** Text in the light colour straight on the canvas. */
  light: string;
  logo: ThemeAsset | null;
  symbol: ThemeAsset | null;
  /** Logos other than the school's own (programmes, partners), usable as a corner badge. */
  badges: ThemeAsset[];
  /** The brand's own decorative patterns, used where a photo would otherwise go. */
  patterns: ThemeAsset[];
  georgian: boolean;
  display: TextStyle;
  text: TextStyle;
}

const hex = (value: string | null | undefined, fallback: string) => (value && /^#[0-9a-f]{6}$/i.test(value.trim()) ? value.trim().toUpperCase() : fallback);

function rgb(color: string): [number, number, number] {
  const n = parseInt(color.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function mix(a: string, b: string, t: number): string {
  const [r1, g1, b1] = rgb(a);
  const [r2, g2, b2] = rgb(b);
  const c = (x: number, y: number) => Math.round(x + (y - x) * t).toString(16).padStart(2, "0");
  return `#${c(r1, r2)}${c(g1, g2)}${c(b1, b2)}`.toUpperCase();
}

function luminance(color: string): number {
  const [r, g, b] = rgb(color).map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

/** Lightens a colour towards white until text in `ink` reads on it (WCAG AA, 4.5:1). */
function readableOn(color: string, ink: string): string {
  for (let t = 0; t <= 1; t += 0.05) {
    const candidate = mix(color, "#FFFFFF", t);
    if (contrast(candidate, ink) >= 4.5) return candidate;
  }
  return "#FFFFFF";
}

const describe = (asset: Pick<Asset, "label" | "name">) => `${asset.label ?? ""} ${asset.name}`.toLowerCase();
const SCHOOL_MARK = /\blogo\b|symbol|emblem|crest|wordmark|lockup/;
const PARTNER = /partner|accredit|programme|program\b|award|member|certif|\bib\b|baccalaureate|cambridge|council|federation|olympiad/;

/** How well a logo suits a dark brand background, from what its label says it is made for. */
function darkScore(asset: Pick<Asset, "label" | "name">): number {
  const text = describe(asset);
  // What the label says the logo is made for; the file name never counts as part of that.
  const forPart = (asset.label ?? "").toLowerCase().match(/for ([^·|]+)/)?.[1] ?? "";
  let score = 0;
  if (/dark|navy|blue|black|colou?red|brand/.test(forPart)) score += 4;
  if (/white|light/.test(forPart) && !/dark|navy|blue/.test(forPart)) score -= 6;
  const own = text.replace(/for [^·|]+/, "");
  if (/white|negative|reverse|inverse|knock/.test(own)) score += 2;
  if (/gold/.test(own)) score += 1;
  if (/photo/.test(forPart)) score += 1;
  return score;
}

function themeAsset(asset: Asset): ThemeAsset {
  return { id: asset.id, url: `/api/assets/${asset.id}/file`, ratio: asset.width && asset.height ? asset.width / asset.height : 3, label: asset.label || asset.name };
}

export type Tone = "brand" | "light" | "deep";

/**
 * The school's colours for one tone: "brand" sets everything on the main brand colour (as the
 * school's own posts do), "light" on a pale tint of the brand's light colour with the main colour
 * for type and bars, "deep" on the brand's darkest colour.
 */
export function themeFor(school: School, georgian: boolean, tone: Tone = "brand"): Theme {
  const colors = school.colors ?? ({} as School["colors"]);
  const primary = hex(colors.primary, "#12284C");
  const secondary = hex(colors.secondary, mix(primary, "#FFFFFF", 0.55));
  const accent = hex(colors.accent, secondary);
  const textColour = hex(colors.text, "#14171F");
  const deep = luminance(textColour) < 0.06 && textColour !== primary ? textColour : mix(primary, "#000000", 0.38);
  const bg = tone === "light" ? mix(secondary, "#FFFFFF", 0.86) : tone === "deep" ? deep : primary;
  const darkBg = luminance(bg) < 0.3;
  // Type and bars in the brand's main colour on a light ground; white on a dark one.
  const strong = luminance(primary) < 0.3 ? primary : textColour;
  const ink = darkBg ? "#FFFFFF" : strong;
  const bar = darkBg ? "#FFFFFF" : strong;
  const barInk = darkBg ? bg : "#FFFFFF";
  const soft = darkBg ? readableOn(secondary, bg) : readableOn(mix(secondary, "#FFFFFF", 0.3), strong);
  const light = darkBg ? mix(secondary, "#FFFFFF", 0.45) : strong;

  const assets = list<Asset>("assets", "SELECT * FROM assets WHERE school_id = ? AND kind = 'logo' ORDER BY sort, created_at, id", school.id);
  const own = assets.filter((asset) => SCHOOL_MARK.test(describe(asset)) && !PARTNER.test(describe(asset)));
  const marks = own.length ? own : assets.filter((asset) => !PARTNER.test(describe(asset)));
  const isSymbol = (asset: Asset) => /symbol|emblem|crest|icon|mark only/.test(describe(asset));
  const isGeorgianLogo = (asset: Asset) => /georgian|ქართ/.test(describe(asset));
  const byDark = (pool: Asset[]) => [...pool].sort((a, b) => (darkBg ? darkScore(b) - darkScore(a) : darkScore(a) - darkScore(b)))[0] ?? null;
  // The school's own posts carry the main (English) wordmark in both languages.
  const wordmarks = marks.filter((asset) => !isSymbol(asset));
  const logo = byDark(wordmarks.filter((asset) => !isGeorgianLogo(asset))) ?? byDark(wordmarks);
  const symbols = marks.filter(isSymbol);
  // The watermark is a faint white shape, so a white symbol is preferred whatever its label says.
  const colourWords = (asset: Asset) => describe(asset).replace(/for [^·|]+/g, "");
  const symbol = darkBg ? (symbols.find((asset) => /white/.test(colourWords(asset))) ?? byDark(symbols)) : (symbols.find((asset) => !/white/.test(colourWords(asset))) ?? byDark(symbols));
  const badges = assets.filter((asset) => !marks.includes(asset));
  const patterns = list<Asset>("assets", "SELECT * FROM assets WHERE school_id = ? AND kind = 'pattern' ORDER BY sort, created_at, id", school.id);

  // Georgian is set in FiraGO capitals, as on the school's own posts; Latin text in English posts
  // uses a geometric sans (Montserrat) when the brand face is FiraGO, whose Latin is narrower.
  const brandFace = school.fonts?.heading || "FiraGO";
  const georgianFace = /firago|noto sans georgian/i.test(brandFace) ? brandFace : "FiraGO";
  const latinFace = /firago/i.test(brandFace) ? "Montserrat" : brandFace;
  const stack = georgian ? [georgianFace, "FiraGO", "Noto Sans Georgian"] : [latinFace, georgianFace, "FiraGO", "Noto Sans Georgian"];
  const unique = [...new Set(stack)];
  return {
    bg,
    ink,
    bar,
    barInk,
    soft,
    softInk: darkBg ? bg : strong,
    circle: darkBg ? secondary : mix(secondary, "#FFFFFF", 0.2),
    accent,
    light,
    logo: logo ? themeAsset(logo) : null,
    symbol: symbol ? themeAsset(symbol) : null,
    badges: badges.map(themeAsset),
    patterns: patterns.map(themeAsset),
    georgian,
    display: { stack: unique, weight: 800, caps: true },
    text: { stack: unique, weight: 600 },
  };
}

export function cssStack(style: TextStyle): string {
  return [...style.stack.map((family) => `'${family}'`), "sans-serif"].join(",");
}
