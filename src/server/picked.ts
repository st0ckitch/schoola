// Photos someone picks from their own Google Drive while making a post. They choose the files in
// Google's picker, signed in as themselves; the browser passes the file IDs and the short-lived
// access token the picker gave it, and the files are copied into the platform. The token is used
// for these downloads only and is never stored.
import fs from "node:fs";
import path from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { EventItem, School } from "@/lib/types";
import { TMP_DIR, ensureDirs } from "./paths";
import { guessMime } from "./storage";
import { MAX_UPLOAD_BYTES, storeMediaFile } from "./uploads";
import { uid } from "./util";

const API = process.env.SCHOLA_DRIVE_API_BASE || "https://www.googleapis.com";
const FILE_ID = /^[\w-]{10,200}$/;
const MAX_FILES = 30;

export interface PickedFile {
  id: string;
  name: string;
  mimeType: string;
}

export class PickError extends Error {}

/** Checks what the browser sent before anything is fetched. */
export function checkPicked(files: unknown, token: unknown): { files: PickedFile[]; token: string } {
  if (typeof token !== "string" || token.length < 20 || token.length > 4096 || /\s/.test(token)) throw new PickError("The Google sign-in did not come through. Choose the photos again.");
  if (!Array.isArray(files) || !files.length) throw new PickError("Choose at least one photo.");
  if (files.length > MAX_FILES) throw new PickError(`Choose at most ${MAX_FILES} photos at a time.`);
  const out: PickedFile[] = [];
  for (const item of files as Record<string, unknown>[]) {
    const id = String(item?.id ?? "");
    if (!FILE_ID.test(id)) throw new PickError("One of the chosen files could not be identified. Choose the photos again.");
    const name = path.basename(String(item?.name ?? "").trim()).slice(0, 240) || `${id}.jpg`;
    const mimeType = guessMime(name, typeof item?.mimeType === "string" ? item.mimeType : null);
    if (!mimeType.startsWith("image/") && !mimeType.startsWith("video/")) throw new PickError(`“${name}” is not a photo or video.`);
    out.push({ id, name, mimeType });
  }
  return { files: out, token };
}

/** Downloads one picked file with the person's own token and files it in the platform. */
async function bringOne(file: PickedFile, token: string, target: { school: School; event: EventItem | null }): Promise<string> {
  let response: Response;
  try {
    response = await fetch(`${API}/drive/v3/files/${encodeURIComponent(file.id)}?alt=media&supportsAllDrives=true`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(10 * 60_000),
    });
  } catch {
    throw new PickError("Google Drive could not be reached.");
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    if (response.status === 401) throw new PickError("The Google sign-in has expired. Choose the photos again.");
    if (response.status === 403 || response.status === 404) throw new PickError("Google did not let the platform read it. Choose it again in the picker.");
    throw new PickError(`Google Drive answered with an error (${response.status}).`);
  }
  const declared = Number(response.headers.get("content-length") ?? 0);
  if (declared > MAX_UPLOAD_BYTES) {
    await response.body?.cancel().catch(() => {});
    throw new PickError("It is larger than 4 GB.");
  }
  ensureDirs();
  const tmp = path.join(TMP_DIR, `${uid("pick")}.part`);
  let size = 0;
  const count = new Transform({
    transform(chunk: Buffer, _encoding, done) {
      size += chunk.length;
      if (size > MAX_UPLOAD_BYTES) done(new PickError("It is larger than 4 GB."));
      else done(null, chunk);
    },
  });
  try {
    if (!response.body) throw new PickError("Google Drive sent an empty file.");
    await pipeline(Readable.fromWeb(response.body as never), count, fs.createWriteStream(tmp));
    if (!size) throw new PickError("Google Drive sent an empty file.");
    // What Google says the file is beats what the picker said.
    const type = (response.headers.get("content-type") ?? "").split(";")[0].trim();
    const mime = type.startsWith("image/") || type.startsWith("video/") ? type : file.mimeType;
    return await storeMediaFile({
      tmpPath: tmp,
      name: file.name,
      mime,
      size,
      school_id: target.school.id,
      event_id: target.event?.id ?? null,
    });
  } catch (error) {
    fs.rmSync(tmp, { force: true });
    throw error;
  }
}

/** Copies the picked files in, one after another. Files that fail are reported, not fatal. */
export async function bringFromDrive(input: { files: PickedFile[]; token: string; school: School; event: EventItem | null; onProgress?: (done: number) => void }): Promise<{ media: string[]; failed: { name: string; error: string }[] }> {
  const media: string[] = [];
  const failed: { name: string; error: string }[] = [];
  for (const [index, file] of input.files.entries()) {
    try {
      media.push(
        await bringOne(file, input.token, {
          school: input.school,
          event: input.event,
        }),
      );
    } catch (error) {
      failed.push({
        name: file.name,
        error: error instanceof Error ? error.message : "It could not be copied.",
      });
    }
    input.onProgress?.(index + 1);
  }
  return { media, failed };
}

/** The project number Google's picker needs: the digits a web client's ID starts with. */
export function projectNumber(clientId: string | null | undefined): string | null {
  return clientId?.match(/^(\d{6,})-/)?.[1] ?? null;
}
