import fs from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import sharp from "sharp";
import { CACHE_DIR, UPLOAD_DIR, ensureDirs, uploadPath } from "./paths";
import { uid } from "./util";

const EXT_BY_MIME: Record<string, string> = {
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
  "image/gif": ".gif",
  "image/svg+xml": ".svg",
  "image/heic": ".heic",
  "application/pdf": ".pdf",
  "video/mp4": ".mp4",
  "video/quicktime": ".mov",
  "video/webm": ".webm",
  "font/woff2": ".woff2",
  "font/woff": ".woff",
  "font/ttf": ".ttf",
  "font/otf": ".otf",
};

const MIME_BY_EXT: Record<string, string> = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".heic": "image/heic",
  ".pdf": "application/pdf",
  ".mp4": "video/mp4",
  ".m4v": "video/mp4",
  ".mov": "video/quicktime",
  ".webm": "video/webm",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
};

export function guessMime(name: string, given?: string | null): string {
  if (given && given !== "application/octet-stream") return given;
  return MIME_BY_EXT[path.extname(name).toLowerCase()] ?? "application/octet-stream";
}

export interface StoredFile {
  path: string; // relative to the uploads folder
  size: number;
  mime: string;
  name: string;
  width: number | null;
  height: number | null;
}

export async function storeBuffer(buffer: Buffer, folder: string, name: string, mime: string): Promise<StoredFile> {
  ensureDirs();
  const ext = path.extname(name).toLowerCase() || EXT_BY_MIME[mime] || "";
  const rel = path.join(/*turbopackIgnore: true*/ folder, `${uid("f")}${ext}`);
  const abs = uploadPath(rel);
  await fs.promises.mkdir(path.dirname(abs), { recursive: true });
  await fs.promises.writeFile(abs, buffer);
  let width: number | null = null;
  let height: number | null = null;
  if (mime.startsWith("image/")) {
    try {
      const meta = await sharp(buffer).metadata();
      width = meta.width ?? null;
      height = meta.height ?? null;
      // Respect EXIF rotation so portrait phone photos report portrait dimensions.
      if (meta.orientation && meta.orientation >= 5) [width, height] = [height, width];
    } catch {
      // Not decodable by sharp (e.g. some SVGs). Dimensions stay unknown.
    }
  }
  return { path: rel, size: buffer.length, mime, name, width, height };
}

export async function storeUpload(file: File, folder: string): Promise<StoredFile> {
  const buffer = Buffer.from(await file.arrayBuffer());
  return storeBuffer(buffer, folder, file.name, guessMime(file.name, file.type));
}

export function removeStored(rel: string | null | undefined) {
  if (!rel) return;
  try {
    fs.rmSync(uploadPath(rel), { force: true });
  } catch {
    // Already gone.
  }
}

/** Streams a file from disk, honouring Range requests so videos can seek. */
export function fileResponse(abs: string, mime: string, req: Request, opts: { download?: string; cache?: string } = {}): Response {
  if (!fs.existsSync(abs)) return new Response("Not found", { status: 404 });
  const stat = fs.statSync(abs);
  const headers = new Headers({
    "Content-Type": mime,
    "Accept-Ranges": "bytes",
    "Cache-Control": opts.cache ?? "private, max-age=3600",
    "X-Content-Type-Options": "nosniff",
  });
  // Uploaded SVG and HTML must never run scripts in the app's origin.
  if (mime === "image/svg+xml") headers.set("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; sandbox");
  if (opts.download) headers.set("Content-Disposition", `attachment; filename="${encodeURIComponent(opts.download)}"`);
  const range = req.headers.get("range");
  const match = range?.match(/^bytes=(\d*)-(\d*)$/);
  if (match && stat.size > 0) {
    const start = match[1] ? Number(match[1]) : Math.max(0, stat.size - Number(match[2] || 0));
    const end = match[1] && match[2] ? Math.min(Number(match[2]), stat.size - 1) : stat.size - 1;
    if (start > end || start >= stat.size) {
      headers.set("Content-Range", `bytes */${stat.size}`);
      return new Response(null, { status: 416, headers });
    }
    headers.set("Content-Range", `bytes ${start}-${end}/${stat.size}`);
    headers.set("Content-Length", String(end - start + 1));
    const stream = Readable.toWeb(fs.createReadStream(abs, { start, end })) as unknown as ReadableStream;
    return new Response(stream, { status: 206, headers });
  }
  headers.set("Content-Length", String(stat.size));
  const stream = Readable.toWeb(fs.createReadStream(abs)) as unknown as ReadableStream;
  return new Response(stream, { status: 200, headers });
}

/** Returns the path of a cached JPEG variant no wider or taller than `max`, creating it on first use. */
export async function imageVariant(key: string, max: number, source: () => Promise<Buffer | string>): Promise<string> {
  ensureDirs();
  const dir = path.join(CACHE_DIR, "img");
  const file = path.join(dir, `${key.replace(/[^a-zA-Z0-9_-]/g, "_")}_${max}.jpg`);
  if (fs.existsSync(file)) return file;
  await fs.promises.mkdir(dir, { recursive: true });
  const input = await source();
  const temp = `${file}.${process.pid}.tmp`;
  await sharp(input, { failOn: "none" })
    .rotate()
    .resize({ width: max, height: max, fit: "inside", withoutEnlargement: true })
    .flatten({ background: "#ffffff" })
    .jpeg({ quality: 84, mozjpeg: true })
    .toFile(temp);
  await fs.promises.rename(temp, file);
  return file;
}

export function dropVariants(key: string) {
  const dir = path.join(CACHE_DIR, "img");
  if (!fs.existsSync(dir)) return;
  const prefix = `${key.replace(/[^a-zA-Z0-9_-]/g, "_")}_`;
  for (const name of fs.readdirSync(dir)) if (name.startsWith(prefix)) fs.rmSync(path.join(dir, name), { force: true });
}

export { UPLOAD_DIR };
