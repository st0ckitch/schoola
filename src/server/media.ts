import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type { MediaItem } from "@/lib/types";
import { find, list } from "./db";
import * as drive from "./drive";
import { CACHE_DIR, TMP_DIR, ensureDirs, uploadPath } from "./paths";
import { fileResponse, imageVariant } from "./storage";
import { uid } from "./util";

interface MediaRow extends Omit<MediaItem, "thumb" | "url"> {
  drive_file_id: string | null;
  path: string | null;
  removed: boolean;
}

export function present(row: MediaRow): MediaItem {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { drive_file_id, path: _path, removed, ...rest } = row;
  return { ...rest, thumb: `/api/media/${row.id}/thumb`, url: `/api/media/${row.id}/file` };
}

export function mediaRow(id: string): MediaRow | undefined {
  return find<MediaRow>("media", id);
}

export function mediaForEvent(eventId: string): MediaItem[] {
  return list<MediaRow>("media", "SELECT * FROM media WHERE event_id = ? AND removed = 0 ORDER BY kind, name", eventId).map(present);
}

export function mediaByIds(ids: string[]): MediaRow[] {
  if (!ids.length) return [];
  const rows = list<MediaRow>("media", `SELECT * FROM media WHERE id IN (${ids.map(() => "?").join(",")}) AND removed = 0`, ...ids);
  const byId = new Map(rows.map((r) => [r.id, r]));
  return ids.map((id) => byId.get(id)).filter((r): r is MediaRow => !!r);
}


let ffmpegChecked: boolean | null = null;
export function hasFfmpeg(): boolean {
  if (ffmpegChecked === null) {
    try {
      ffmpegChecked = spawnSync(/*turbopackIgnore: true*/ process.env.FFMPEG_PATH || "ffmpeg", ["-version"], { stdio: "ignore" }).status === 0;
    } catch {
      ffmpegChecked = false;
    }
  }
  return ffmpegChecked;
}

function grabFrame(videoPath: string, output: string): Promise<boolean> {
  return new Promise((resolve) => {
    const child = spawn(
      /*turbopackIgnore: true*/ process.env.FFMPEG_PATH || "ffmpeg",
      ["-y", "-ss", "1", "-i", videoPath, "-frames:v", "1", "-vf", "scale='min(960,iw)':-2", "-q:v", "3", output],
      { stdio: "ignore" },
    );
    const timer = setTimeout(() => child.kill("SIGKILL"), 30_000);
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve(code === 0 && fs.existsSync(output));
    });
    child.on("error", () => {
      clearTimeout(timer);
      resolve(false);
    });
  });
}

/** A still frame for a locally uploaded video, cached on disk. Null when ffmpeg is unavailable. */
async function localVideoPoster(row: MediaRow): Promise<string | null> {
  if (!row.path || !hasFfmpeg()) return null;
  ensureDirs();
  const dir = path.join(CACHE_DIR, "poster");
  const file = path.join(dir, `${row.id}.jpg`);
  if (fs.existsSync(file)) return file;
  await fs.promises.mkdir(dir, { recursive: true });
  return (await grabFrame(uploadPath(row.path), file)) ? file : null;
}

/**
 * Path to a cached JPEG of this media item no larger than `max` pixels on its long side.
 * Images are resized from the original; videos use a poster frame.
 */
export async function imageFile(row: MediaRow, max: number): Promise<string | null> {
  try {
    if (row.kind === "image") {
      if (row.source === "upload" && row.path) {
        const abs = uploadPath(row.path);
        return await imageVariant(row.id, max, async () => abs);
      }
      if (row.drive_file_id) {
        const fileId = row.drive_file_id;
        return await imageVariant(row.id, max, async () => {
          // Drive's preview is enough for thumbnails; larger sizes need the original.
          if (max <= 640) {
            const preview = await drive.thumbnail(fileId, 800);
            if (preview) return preview;
          }
          return drive.downloadBuffer(fileId);
        });
      }
      return null;
    }
    if (row.source === "upload") {
      const poster = await localVideoPoster(row);
      return poster ? await imageVariant(`${row.id}_poster`, max, async () => poster) : null;
    }
    if (row.drive_file_id) {
      const fileId = row.drive_file_id;
      return await imageVariant(`${row.id}_poster`, max, async () => {
        const preview = await drive.thumbnail(fileId, 1280);
        if (!preview) throw new Error("No preview available");
        return preview;
      });
    }
  } catch (error) {
    console.warn(`[media] could not prepare image for ${row.id}:`, error instanceof Error ? error.message : error);
  }
  return null;
}

export async function imageBuffer(row: MediaRow, max: number): Promise<Buffer | null> {
  const file = await imageFile(row, max);
  return file ? fs.promises.readFile(/*turbopackIgnore: true*/ file) : null;
}

const PLACEHOLDER = (label: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 300"><rect width="400" height="300" fill="#f3f3f1"/><g fill="none" stroke="#a3a3a8" stroke-width="2"><rect x="150" y="105" width="100" height="70" rx="12"/><path d="M190 125l26 15-26 15z" fill="#a3a3a8" stroke="none"/></g><text x="200" y="212" text-anchor="middle" font-family="system-ui,sans-serif" font-size="13" fill="#77777c">${label}</text></svg>`;

export async function thumbResponse(row: MediaRow, req: Request, size = 480): Promise<Response> {
  const file = await imageFile(row, size);
  if (file) return fileResponse(file, "image/jpeg", req, { cache: "private, max-age=86400" });
  return new Response(PLACEHOLDER(row.kind === "video" ? "Video" : "Preview unavailable"), {
    headers: { "Content-Type": "image/svg+xml", "Cache-Control": "private, max-age=300" },
  });
}

/** Serves the media itself: a resized JPEG when `width` is given, otherwise the original bytes. */
export async function originalResponse(row: MediaRow, req: Request, width?: number): Promise<Response> {
  if (width) {
    const file = await imageFile(row, Math.min(Math.max(width, 64), 2400));
    if (file) return fileResponse(file, "image/jpeg", req, { cache: "private, max-age=86400" });
    return new Response("Preview unavailable", { status: 404 });
  }
  if (row.source === "upload" && row.path) return fileResponse(uploadPath(row.path), row.mime, req);
  if (row.drive_file_id) {
    const upstream = await drive.downloadResponse(row.drive_file_id, req.headers.get("range"));
    const headers = new Headers({ "Content-Type": row.mime, "Accept-Ranges": "bytes", "Cache-Control": "private, max-age=3600" });
    for (const name of ["content-length", "content-range"]) {
      const value = upstream.headers.get(name);
      if (value) headers.set(name, value);
    }
    return new Response(upstream.body, { status: upstream.status, headers });
  }
  return new Response("Not found", { status: 404 });
}

/** Makes the original file available on local disk (for upload to Gemini). Call `release` when done. */
export async function materialize(row: MediaRow): Promise<{ file: string; release: () => void }> {
  if (row.source === "upload" && row.path) return { file: uploadPath(row.path), release: () => {} };
  if (!row.drive_file_id) throw new Error("This media item has no file");
  ensureDirs();
  const file = path.join(/*turbopackIgnore: true*/ TMP_DIR, `${uid("dl")}${path.extname(row.name) || ".bin"}`);
  await drive.downloadToFile(row.drive_file_id, file);
  return { file, release: () => fs.rmSync(file, { force: true }) };
}
