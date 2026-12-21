// Photos and videos arrive from the browser in pieces, so a large video never has to fit in
// memory or in a single request. Each piece is written straight to a temporary file.
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import sharp from "sharp";
import { all, find, insert, remove, run, update } from "./db";
import { HttpError, badRequest } from "./http";
import { hasFfmpeg } from "./media";
import { TMP_DIR, UPLOAD_DIR, ensureDirs } from "./paths";
import { guessMime } from "./storage";
import { now, uid } from "./util";

export const UPLOAD_CHUNK = 8 * 1024 * 1024;
export const MAX_UPLOAD_BYTES = 4 * 1024 * 1024 * 1024;

interface UploadRow {
  id: string;
  /** Null for a photo added to the school's photo library rather than to an event. */
  event_id: string | null;
  school_id: string;
  name: string;
  mime: string;
  size: number;
  received: number;
  tmp_path: string;
  created_by: string | null;
  created_at: string;
}

export function beginUpload(input: { event_id: string | null; school_id: string; name: unknown; size: unknown; mime: unknown; user_id: string }) {
  const name = typeof input.name === "string" ? path.basename(input.name.trim()).slice(0, 240) : "";
  const size = Number(input.size);
  if (!name) throw badRequest("The file needs a name");
  if (!Number.isFinite(size) || size <= 0) throw badRequest(`“${name}” is empty`);
  if (size > MAX_UPLOAD_BYTES) throw badRequest(`“${name}” is larger than 4 GB. Export a smaller version of the video.`);
  const mime = guessMime(name, typeof input.mime === "string" ? input.mime : null);
  if (!mime.startsWith("image/") && !mime.startsWith("video/")) throw badRequest(`“${name}” is not a photo or video`);
  ensureDirs();
  const id = uid("up");
  const tmp = path.join(TMP_DIR, `${id}.part`);
  fs.writeFileSync(tmp, "");
  insert("uploads", { id, event_id: input.event_id, school_id: input.school_id, name, mime, size, received: 0, tmp_path: tmp, created_by: input.user_id, created_at: now() });
  return { id, chunk: UPLOAD_CHUNK, received: 0 };
}

export function uploadRow(id: string): UploadRow | undefined {
  return find<UploadRow>("uploads", id);
}

/** Writes one piece at its offset. Sending the same piece twice is harmless. */
export async function appendChunk(upload: UploadRow, offset: number, body: ReadableStream<Uint8Array> | null): Promise<number> {
  if (!Number.isInteger(offset) || offset < 0 || offset > upload.received) {
    throw new HttpError(409, `Expected the piece starting at byte ${upload.received}`, "offset");
  }
  if (!body) throw badRequest("The piece is empty");
  const room = upload.size - offset;
  let written = 0;
  const guard = new Transform({
    transform(chunk: Buffer, _encoding, done) {
      written += chunk.length;
      if (written > room || written > UPLOAD_CHUNK * 2) done(new HttpError(400, "The piece is larger than announced"));
      else done(null, chunk);
    },
  });
  await pipeline(Readable.fromWeb(body as never), guard, fs.createWriteStream(upload.tmp_path, { flags: "r+", start: offset }));
  const received = Math.max(upload.received, offset + written);
  update("uploads", upload.id, { received });
  return received;
}

export function abortUpload(upload: UploadRow) {
  fs.rmSync(upload.tmp_path, { force: true });
  remove("uploads", upload.id);
}

function probeVideo(file: string): Promise<{ width: number | null; height: number | null; duration_ms: number | null }> {
  const empty = { width: null, height: null, duration_ms: null };
  if (!hasFfmpeg()) return Promise.resolve(empty);
  return new Promise((resolve) => {
    const probe = (process.env.FFMPEG_PATH || "ffmpeg").replace(/ffmpeg(\.exe)?$/i, "ffprobe$1");
    const child = spawn(/*turbopackIgnore: true*/ probe, ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height:stream_side_data=rotation:stream_tags=rotate:format=duration", "-of", "json", file]);
    let out = "";
    const timer = setTimeout(() => child.kill("SIGKILL"), 20_000);
    child.stdout.on("data", (chunk) => (out += chunk));
    child.on("error", () => {
      clearTimeout(timer);
      resolve(empty);
    });
    child.on("close", () => {
      clearTimeout(timer);
      try {
        const data = JSON.parse(out) as { streams?: { width?: number; height?: number; tags?: { rotate?: string }; side_data_list?: { rotation?: number }[] }[]; format?: { duration?: string } };
        const stream = data.streams?.[0];
        const rotation = Math.abs(Number(stream?.tags?.rotate ?? stream?.side_data_list?.find((item) => item.rotation != null)?.rotation ?? 0));
        const sideways = rotation === 90 || rotation === 270;
        const duration = Number(data.format?.duration);
        resolve({
          width: (sideways ? stream?.height : stream?.width) ?? null,
          height: (sideways ? stream?.width : stream?.height) ?? null,
          duration_ms: Number.isFinite(duration) && duration > 0 ? Math.round(duration * 1000) : null,
        });
      } catch {
        resolve(empty);
      }
    });
  });
}

/** Moves a fully received file into the media library and returns the new media id. */
export async function finishUpload(upload: UploadRow): Promise<string> {
  if (upload.received !== upload.size) throw new HttpError(409, `Only ${upload.received} of ${upload.size} bytes have arrived`, "incomplete");
  const id = await storeMediaFile({ tmpPath: upload.tmp_path, name: upload.name, mime: upload.mime, size: upload.size, school_id: upload.school_id, event_id: upload.event_id });
  remove("uploads", upload.id);
  return id;
}

/** Files a photo or video that has fully arrived in a temporary file, and returns its media id. */
export async function storeMediaFile(input: { tmpPath: string; name: string; mime: string; size: number; school_id: string; event_id: string | null }): Promise<string> {
  const ext = path.extname(input.name).toLowerCase();
  const rel = path.join(/*turbopackIgnore: true*/ "media", input.school_id, `${uid("f")}${ext}`);
  const abs = path.join(/*turbopackIgnore: true*/ UPLOAD_DIR, rel);
  await fs.promises.mkdir(path.dirname(abs), { recursive: true });
  await fs.promises.rename(input.tmpPath, abs);
  const video = input.mime.startsWith("video/");
  let width: number | null = null;
  let height: number | null = null;
  let duration: number | null = null;
  if (video) {
    ({ width, height, duration_ms: duration } = await probeVideo(abs));
  } else {
    try {
      const meta = await sharp(abs).metadata();
      width = meta.width ?? null;
      height = meta.height ?? null;
      if (meta.orientation && meta.orientation >= 5) [width, height] = [height, width];
    } catch {
      // Not every image format can be measured here; the file is kept either way.
    }
  }
  const id = uid("med");
  insert("media", { id, event_id: input.event_id, school_id: input.school_id, source: "upload", path: rel, name: input.name, mime: input.mime, kind: video ? "video" : "image", size: input.size, width, height, duration_ms: duration, created_at: now() });
  return id;
}

/** Unfinished uploads older than a day are leftovers from closed tabs. */
export function clearStaleUploads() {
  const cutoff = new Date(Date.now() - 24 * 3600_000).toISOString();
  for (const row of all<{ id: string; tmp_path: string }>("SELECT id, tmp_path FROM uploads WHERE created_at < ?", cutoff)) {
    fs.rmSync(row.tmp_path, { force: true });
  }
  run("DELETE FROM uploads WHERE created_at < ?", cutoff);
}
