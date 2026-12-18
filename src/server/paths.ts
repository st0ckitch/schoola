import fs from "node:fs";
import path from "node:path";

/** Everything the app persists lives under DATA_DIR: the database, uploads and caches. */
export const DATA_DIR = path.resolve(/*turbopackIgnore: true*/ process.env.DATA_DIR || "./data");
export const UPLOAD_DIR = path.join(DATA_DIR, "uploads");
export const CACHE_DIR = path.join(DATA_DIR, "cache");
export const TMP_DIR = path.join(DATA_DIR, "tmp");

let ensured = false;
export function ensureDirs() {
  if (ensured) return;
  for (const dir of [DATA_DIR, UPLOAD_DIR, CACHE_DIR, TMP_DIR]) fs.mkdirSync(dir, { recursive: true });
  ensured = true;
}

/** Resolves a stored relative path and refuses anything that escapes the uploads folder. */
export function uploadPath(rel: string): string {
  const abs = path.resolve(UPLOAD_DIR, rel);
  if (abs !== UPLOAD_DIR && !abs.startsWith(UPLOAD_DIR + path.sep)) throw new Error("Invalid file path");
  return abs;
}
