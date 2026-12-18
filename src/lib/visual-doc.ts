import { FONT_CATALOG } from "./fonts.generated";

export interface VisualFonts {
  /** Font families the school uses (always loaded). */
  families: string[];
  /** Uploaded brand fonts: family name and the URL of the font file. */
  custom?: { family: string; url: string }[];
}

/**
 * Wraps a generated layout in a complete HTML document: brand fonts, a fixed-size body and
 * nothing else. The document is shown in a sandboxed frame that cannot run scripts.
 */
export function buildVisualDocument(html: string, size: { width: number; height: number }, fonts: VisualFonts): string {
  const wanted = new Set(fonts.families);
  for (const font of FONT_CATALOG) if (html.includes(font.family)) wanted.add(font.family);
  if (/[\u10A0-\u10FF\u1C90-\u1CBF]/.test(html)) wanted.add("Noto Sans Georgian");
  const links = FONT_CATALOG.filter((font) => wanted.has(font.family))
    .map((font) => `<link rel="stylesheet" href="${font.css}">`)
    .join("");
  const faces = (fonts.custom ?? []).map((font) => `@font-face{font-family:'${font.family.replace(/['\\]/g, "")}';src:url(${font.url});font-display:block}`).join("");
  return `<!doctype html><html><head><meta charset="utf-8">${links}<style>${faces}
*,*::before,*::after{box-sizing:border-box}
html,body{margin:0;padding:0;background:#fff}
body{width:${size.width}px;height:${size.height}px;overflow:hidden;-webkit-font-smoothing:antialiased;text-rendering:geometricPrecision}
img{display:block;max-width:none}
</style></head><body>${html}</body></html>`;
}
