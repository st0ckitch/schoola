import crypto from "node:crypto";
import fs from "node:fs";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { serviceAccount } from "./settings";

const API = process.env.SCHOLA_DRIVE_API_BASE || "https://www.googleapis.com";
const TOKEN_URL = process.env.SCHOLA_GOOGLE_TOKEN_URL || "https://oauth2.googleapis.com/token";
const SCOPE = "https://www.googleapis.com/auth/drive.readonly";

export const FOLDER_MIME = "application/vnd.google-apps.folder";
export const GDOC_MIME = "application/vnd.google-apps.document";
const SHORTCUT_MIME = "application/vnd.google-apps.shortcut";

export class DriveError extends Error {
  constructor(
    message: string,
    public status?: number,
  ) {
    super(message);
    this.name = "DriveError";
  }
}

export interface DriveFile {
  id: string;
  name: string;
  mimeType: string;
  size?: string;
  createdTime?: string;
  modifiedTime?: string;
  webViewLink?: string;
  thumbnailLink?: string;
  imageMediaMetadata?: { width?: number; height?: number; rotation?: number; time?: string };
  videoMediaMetadata?: { width?: number; height?: number; durationMillis?: string };
  shortcutDetails?: { targetId?: string; targetMimeType?: string };
}

const FIELDS =
  "id,name,mimeType,size,createdTime,modifiedTime,webViewLink,thumbnailLink,imageMediaMetadata(width,height,rotation,time),videoMediaMetadata(width,height,durationMillis),shortcutDetails(targetId,targetMimeType)";

const b64url = (value: string | Buffer) => Buffer.from(value).toString("base64url");

let cached: { token: string; expires: number; email: string } | null = null;

export function driveConfigured(): boolean {
  return !!serviceAccount();
}

async function accessToken(): Promise<string> {
  const account = serviceAccount();
  if (!account) throw new DriveError("Google Drive is not connected yet. Add a service account in Settings → Knowledge sources.");
  if (cached && cached.email === account.client_email && cached.expires > Date.now() + 60_000) return cached.token;
  const issued = Math.floor(Date.now() / 1000);
  const header = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claim = b64url(
    JSON.stringify({ iss: account.client_email, scope: SCOPE, aud: "https://oauth2.googleapis.com/token", iat: issued, exp: issued + 3600 }),
  );
  let signature: string;
  try {
    signature = crypto.createSign("RSA-SHA256").update(`${header}.${claim}`).sign(account.private_key).toString("base64url");
  } catch {
    throw new DriveError("The service account key could not be read. Paste the full JSON key file again in Settings.");
  }
  const response = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${header}.${claim}.${signature}` }),
  });
  const body = (await response.json().catch(() => ({}))) as { access_token?: string; expires_in?: number; error_description?: string };
  if (!response.ok || !body.access_token) {
    throw new DriveError(`Google rejected the service account: ${body.error_description ?? response.statusText}`, response.status);
  }
  cached = { token: body.access_token, expires: Date.now() + (body.expires_in ?? 3600) * 1000, email: account.client_email };
  return cached.token;
}

async function driveFetch(pathAndQuery: string, init: RequestInit = {}): Promise<Response> {
  const token = await accessToken();
  const response = await fetch(`${API}${pathAndQuery}`, {
    ...init,
    headers: { ...(init.headers as Record<string, string> | undefined), Authorization: `Bearer ${token}` },
  });
  if (response.ok || response.status === 206) return response;
  const detail = (await response.json().catch(() => null)) as { error?: { message?: string } } | null;
  const message = detail?.error?.message ?? response.statusText;
  if (response.status === 404) {
    throw new DriveError("Drive could not find that file or folder. Share it with the service account email shown in Settings, then try again.", 404);
  }
  if (response.status === 403) throw new DriveError(`Drive refused access: ${message}`, 403);
  throw new DriveError(`Drive error (${response.status}): ${message}`, response.status);
}

function resolveShortcut(file: DriveFile): DriveFile {
  if (file.mimeType === SHORTCUT_MIME && file.shortcutDetails?.targetId) {
    return { ...file, id: file.shortcutDetails.targetId, mimeType: file.shortcutDetails.targetMimeType ?? file.mimeType };
  }
  return file;
}

export async function listChildren(folderId: string): Promise<DriveFile[]> {
  const files: DriveFile[] = [];
  let pageToken: string | undefined;
  do {
    const query = new URLSearchParams({
      q: `'${folderId.replace(/'/g, "\\'")}' in parents and trashed = false`,
      fields: `nextPageToken,files(${FIELDS})`,
      pageSize: "500",
      orderBy: "name_natural",
      supportsAllDrives: "true",
      includeItemsFromAllDrives: "true",
    });
    if (pageToken) query.set("pageToken", pageToken);
    const response = await driveFetch(`/drive/v3/files?${query}`);
    const body = (await response.json()) as { files?: DriveFile[]; nextPageToken?: string };
    for (const file of body.files ?? []) files.push(resolveShortcut(file));
    pageToken = body.nextPageToken;
  } while (pageToken && files.length < 5000);
  return files;
}

export async function getFile(id: string): Promise<DriveFile> {
  const response = await driveFetch(`/drive/v3/files/${encodeURIComponent(id)}?${new URLSearchParams({ fields: FIELDS, supportsAllDrives: "true" })}`);
  return resolveShortcut((await response.json()) as DriveFile);
}

/** Google Docs as plain text. */
export async function exportText(id: string): Promise<string> {
  const response = await driveFetch(`/drive/v3/files/${encodeURIComponent(id)}/export?mimeType=text%2Fplain`);
  return await response.text();
}

export function downloadResponse(id: string, range?: string | null): Promise<Response> {
  return driveFetch(`/drive/v3/files/${encodeURIComponent(id)}?alt=media&supportsAllDrives=true`, range ? { headers: { Range: range } } : {});
}

export async function downloadBuffer(id: string): Promise<Buffer> {
  const response = await downloadResponse(id);
  return Buffer.from(await response.arrayBuffer());
}

export async function downloadToFile(id: string, destination: string): Promise<void> {
  const response = await downloadResponse(id);
  if (!response.body) throw new DriveError("Drive returned an empty file");
  await pipeline(Readable.fromWeb(response.body as never), fs.createWriteStream(destination));
}

/** Drive's own preview image for a photo or video. Much cheaper than downloading the original. */
export async function thumbnail(id: string, size: number): Promise<Buffer | null> {
  const file = await getFile(id);
  if (!file.thumbnailLink) return null;
  const url = file.thumbnailLink.replace(/=s\d+(-[a-z0-9-]+)?$/i, `=s${size}`);
  const token = await accessToken();
  const response = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  if (!response.ok) return null;
  return Buffer.from(await response.arrayBuffer());
}

/** Accepts a folder URL in any of Drive's shapes, or a bare id. */
export function parseFolderId(input: string | null | undefined): string | null {
  if (!input) return null;
  const value = input.trim();
  const fromPath = value.match(/\/folders\/([A-Za-z0-9_-]{10,})/);
  if (fromPath) return fromPath[1];
  const fromQuery = value.match(/[?&]id=([A-Za-z0-9_-]{10,})/);
  if (fromQuery) return fromQuery[1];
  return /^[A-Za-z0-9_-]{10,}$/.test(value) ? value : null;
}

export const folderUrl = (id: string) => `https://drive.google.com/drive/folders/${id}`;
