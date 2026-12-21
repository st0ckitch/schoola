// Copies the brand font files used inside generated visuals into /public so they are
// served from the same origin (needed for pixel-exact PNG export), and writes the catalog
// the app reads. `npm run build` runs it every time; `npm run dev` runs it with
// --if-missing, which only does the work when the fonts are not there yet.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const outDir = path.join(root, "public", "brand-fonts");
const SUBSETS = ["latin", "latin-ext", "cyrillic", "cyrillic-ext", "georgian"];

/** @type {{family: string, pkg?: string, local?: string, faces?: {file: string, weight: number, style: string}[], category: string, weights?: number[]}[]} */
const FONTS = [
  { family: "Inter", pkg: "@fontsource-variable/inter", category: "Sans" },
  { family: "Montserrat", pkg: "@fontsource-variable/montserrat", category: "Sans" },
  { family: "Poppins", pkg: "@fontsource/poppins", category: "Sans", weights: [300, 400, 500, 600, 700, 800] },
  { family: "DM Sans", pkg: "@fontsource-variable/dm-sans", category: "Sans" },
  { family: "Manrope", pkg: "@fontsource-variable/manrope", category: "Sans" },
  { family: "Plus Jakarta Sans", pkg: "@fontsource-variable/plus-jakarta-sans", category: "Sans" },
  { family: "Outfit", pkg: "@fontsource-variable/outfit", category: "Sans" },
  { family: "Sora", pkg: "@fontsource-variable/sora", category: "Sans" },
  { family: "Raleway", pkg: "@fontsource-variable/raleway", category: "Sans" },
  { family: "Nunito", pkg: "@fontsource-variable/nunito", category: "Sans" },
  { family: "Work Sans", pkg: "@fontsource-variable/work-sans", category: "Sans" },
  { family: "Open Sans", pkg: "@fontsource-variable/open-sans", category: "Sans" },
  { family: "Roboto", pkg: "@fontsource-variable/roboto", category: "Sans" },
  { family: "Figtree", pkg: "@fontsource-variable/figtree", category: "Sans" },
  { family: "Space Grotesk", pkg: "@fontsource-variable/space-grotesk", category: "Sans" },
  { family: "Urbanist", pkg: "@fontsource-variable/urbanist", category: "Sans" },
  { family: "Lexend", pkg: "@fontsource-variable/lexend", category: "Sans" },
  { family: "Playfair Display", pkg: "@fontsource-variable/playfair-display", category: "Serif" },
  { family: "Lora", pkg: "@fontsource-variable/lora", category: "Serif" },
  { family: "Merriweather", pkg: "@fontsource-variable/merriweather", category: "Serif" },
  { family: "Fraunces", pkg: "@fontsource-variable/fraunces", category: "Serif" },
  { family: "Cormorant", pkg: "@fontsource-variable/cormorant", category: "Serif" },
  { family: "Source Serif 4", pkg: "@fontsource-variable/source-serif-4", category: "Serif" },
  { family: "DM Serif Display", pkg: "@fontsource/dm-serif-display", category: "Serif", weights: [400] },
  { family: "Libre Baskerville", pkg: "@fontsource/libre-baskerville", category: "Serif", weights: [400, 700] },
  { family: "Oswald", pkg: "@fontsource-variable/oswald", category: "Display" },
  { family: "Bebas Neue", pkg: "@fontsource/bebas-neue", category: "Display", weights: [400] },
  { family: "Anton", pkg: "@fontsource/anton", category: "Display", weights: [400] },
  { family: "Noto Sans Georgian", pkg: "@fontsource-variable/noto-sans-georgian", category: "Georgian" },
  { family: "Noto Serif Georgian", pkg: "@fontsource-variable/noto-serif-georgian", category: "Georgian" },
  // The npm package of FiraGO carries Latin only; the official files (vendor/fonts/firago) add its
  // Georgian, including the capital forms that post headlines use.
  {
    family: "FiraGO",
    local: "vendor/fonts/firago",
    category: "Georgian",
    faces: [
      { file: "FiraGO-Regular.woff2", weight: 400, style: "normal" },
      { file: "FiraGO-Medium.woff2", weight: 500, style: "normal" },
      { file: "FiraGO-SemiBold.woff2", weight: 600, style: "normal" },
      { file: "FiraGO-Bold.woff2", weight: 700, style: "normal" },
      { file: "FiraGO-ExtraBold.woff2", weight: 800, style: "normal" },
      { file: "FiraGO-Italic.woff2", weight: 400, style: "italic" },
      { file: "FiraGO-SemiBoldItalic.woff2", weight: 600, style: "italic" },
      { file: "FiraGO-BoldItalic.woff2", weight: 700, style: "italic" },
    ],
  },
];

const slugify = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const subsetOf = (file, id) => {
  if (!file.startsWith(`${id}-`)) return null;
  const m = file.slice(id.length + 1).match(/^(.+)-(wght|\d{3})-(normal|italic)\.woff2$/);
  return m ? m[1] : null;
};

if (process.argv.includes("--if-missing") && fs.existsSync(outDir) && fs.readdirSync(outDir).length > 0) {
  process.exit(0);
}

fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(outDir, { recursive: true });
fs.mkdirSync(path.join(root, "src", "lib"), { recursive: true });

const catalog = [];
for (const font of FONTS) {
  if (font.local) {
    // Fonts kept in the repository: every face is copied as it is, with no unicode-range, since
    // each file covers every script the family supports.
    const slug = slugify(font.family);
    const blocks = [];
    fs.mkdirSync(path.join(outDir, slug), { recursive: true });
    for (const face of font.faces ?? []) {
      const src = path.join(root, font.local, face.file);
      if (!fs.existsSync(src)) continue;
      fs.copyFileSync(src, path.join(outDir, slug, face.file));
      blocks.push(`@font-face {\n  font-family: '${font.family}';\n  font-style: ${face.style};\n  font-display: swap;\n  font-weight: ${face.weight};\n  src: url(/brand-fonts/${slug}/${face.file}) format('woff2');\n}`);
    }
    if (!blocks.length) {
      console.warn(`[fonts] ${font.local} has no font files, skipping ${font.family}`);
      continue;
    }
    fs.writeFileSync(path.join(outDir, `${slug}.css`), blocks.join("\n") + "\n");
    catalog.push({ family: font.family, slug, category: font.category, css: `/brand-fonts/${slug}.css`, georgian: true, cyrillic: true });
    continue;
  }
  const pkgDir = path.join(root, "node_modules", font.pkg);
  if (!fs.existsSync(pkgDir)) {
    console.warn(`[fonts] ${font.pkg} is not installed, skipping ${font.family}`);
    continue;
  }
  const slug = slugify(font.family);
  const cssFiles = font.weights ? font.weights.map((w) => `${w}.css`) : ["wght.css"];
  const blocks = [];
  const subsets = new Set();
  for (const cssFile of cssFiles) {
    const cssPath = path.join(pkgDir, cssFile);
    if (!fs.existsSync(cssPath)) continue;
    const css = fs.readFileSync(cssPath, "utf8");
    for (const block of css.match(/@font-face\s*{[^}]*}/g) ?? []) {
      const fileMatch = block.match(/url\(\.\/files\/([^)]+\.woff2)\)/);
      if (!fileMatch) continue;
      const file = fileMatch[1];
      const subset = subsetOf(file, font.pkg.split("/")[1]);
      if (!subset || !SUBSETS.includes(subset)) continue;
      const src = path.join(pkgDir, "files", file);
      if (!fs.existsSync(src)) continue;
      fs.mkdirSync(path.join(outDir, slug), { recursive: true });
      fs.copyFileSync(src, path.join(outDir, slug, file));
      subsets.add(subset);
      const format = font.weights ? "woff2" : "woff2-variations";
      blocks.push(
        block
          .replace(/font-family:\s*'[^']+'/, `font-family: '${font.family}'`)
          .replace(/src:[^;]+;/, `src: url(/brand-fonts/${slug}/${file}) format('${format}');`),
      );
    }
  }
  if (!blocks.length) continue;
  fs.writeFileSync(path.join(outDir, `${slug}.css`), blocks.join("\n") + "\n");
  catalog.push({
    family: font.family,
    slug,
    category: font.category,
    css: `/brand-fonts/${slug}.css`,
    georgian: subsets.has("georgian"),
    cyrillic: subsets.has("cyrillic"),
  });
}

const ts = `// Generated by scripts/build-fonts.mjs. Do not edit by hand.
export interface CatalogFont {
  family: string;
  slug: string;
  category: string;
  css: string;
  georgian: boolean;
  cyrillic: boolean;
}

export const FONT_CATALOG: CatalogFont[] = ${JSON.stringify(catalog, null, 2)};
`;
fs.writeFileSync(path.join(root, "src", "lib", "fonts.generated.ts"), ts);
console.log(`[fonts] ${catalog.length} families ready in public/brand-fonts`);
