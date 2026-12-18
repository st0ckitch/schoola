import crypto from "node:crypto";
import fs from "node:fs";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { googleConnection, oauthClient, serviceAccount, setSecret } from "./settings";
import { now } from "./util";

const API = process.env.SCHOLA_DRIVE_API_BASE || "https://www.googleapis.com";
const TOKEN_URL = process.env.SCHOLA_GOOGLE_TOKEN_URL || "https://oauth2.googleapis.com/token";
const AUTH_URL = process.env.SCHOLA_GOOGLE_AUTH_URL || "https://accounts.google.com/o/oauth2/v2/auth";
// A service account only ever reaches what is shared with it, so it asks for full Drive access
// to read the linked folder and write into it. A signed-in Google account is asked for the
// narrowest scope there is: files and folders this app created itself.
// Both also ask to add events to calendars, and the Google account to list its calendars so
// one can be picked by name. A person may untick those on Google's page; Drive still works.
const CALENDAR_EVENTS = "https://www.googleapis.com/auth/calendar.events";
const SCOPE_SERVICE = `https://www.googleapis.com/auth/drive ${CALENDAR_EVENTS}`;
const SCOPE_GOOGLE = `https://www.googleapis.com/auth/drive.file ${CALENDAR_EVENTS} https://www.googleapis.com/auth/calendar.calendarlist.readonly`;

export const FOLDER_MIME = "application/vnd.google-apps.folder";
export const GDOC_MIME = "application/vnd.google-apps.document";
const SHORTCUT_MIME = "application/vnd.google-apps.shortcut";

export class DriveError extends Error {
  constructor(
    message: string,
    public status?: number,
    /** "quota": Google will not let this account store files here. "permission": view-only access. */
    public reason?: "quota" | "permission" | "auth" | "missing",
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

let cached: { token: string; expires: number; key: string } | null = null;

export type DriveMode = "google" | "service";

/** A connected Google account wins over a service account when both are present. */
export function driveMode(): DriveMode | null {
  if (googleConnection() && oauthClient()) return "google";
  return serviceAccount() ? "service" : null;
}

export function driveConfigured(): boolean {
  return driveMode() !== null;
}

/** The address that owns what the platform writes: shown to people in messages. */
export function driveIdentity(): string | null {
  return driveMode() === "google" ? googleConnection()?.email ?? "the connected Google account" : serviceAccount()?.client_email ?? null;
}

async function googleToken(): Promise<string> {
  const connection = googleConnection();
  const client = oauthClient();
  if (!connection || !client) throw new DriveError("No Google account is connected. Connect one in Settings → Google Drive.", 401, "auth");
  const key = `google:${connection.refresh_token.slice(-12)}`;
  if (cached && cached.key === key && cached.expires > Date.now() + 60_000) return cached.token;
  const response = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: connection.refresh_token, client_id: client.client_id, client_secret: client.client_secret }),
  });
  const body = (await response.json().catch(() => ({}))) as { access_token?: string; expires_in?: number; error?: string; error_description?: string };
  if (!response.ok || !body.access_token) {
    if (body.error === "invalid_grant") {
      throw new DriveError("The Google sign-in has expired or was withdrawn. Connect the Google account again in Settings → Google Drive.", 401, "auth");
    }
    throw new DriveError(`Google would not renew the sign-in: ${body.error_description ?? body.error ?? response.statusText}`, response.status, "auth");
  }
  cached = { token: body.access_token, expires: Date.now() + (body.expires_in ?? 3600) * 1000, key };
  return cached.token;
}

/** Whether the current connection may write to Google Calendar. */
export function calendarGranted(): boolean {
  const mode = driveMode();
  if (mode === "service") return true;
  if (mode === "google") return (googleConnection()?.scopes ?? "").includes(CALENDAR_EVENTS);
  return false;
}

/** A current access token for the connection in use, for Google APIs beyond Drive. */
export async function accessToken(): Promise<string> {
  if (driveMode() === "google") return googleToken();
  const account = serviceAccount();
  if (!account) throw new DriveError("Google Drive is not connected yet. Connect it in Settings → Google Drive.", 401, "auth");
  const key = `service:${account.client_email}`;
  if (cached && cached.key === key && cached.expires > Date.now() + 60_000) return cached.token;
  const issued = Math.floor(Date.now() / 1000);
  const header = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claim = b64url(
    JSON.stringify({ iss: account.client_email, scope: SCOPE_SERVICE, aud: "https://oauth2.googleapis.com/token", iat: issued, exp: issued + 3600 }),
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
  cached = { token: body.access_token, expires: Date.now() + (body.expires_in ?? 3600) * 1000, key };
  return cached.token;
}

/** Turns a failed Drive response into a message the marketing team can act on. */
async function failure(response: Response): Promise<DriveError> {
  const detail = (await response.json().catch(() => null)) as { error?: { message?: string; errors?: { reason?: string }[] } } | null;
  const message = detail?.error?.message ?? response.statusText;
  const reason = detail?.error?.errors?.[0]?.reason ?? "";
  const google = driveMode() === "google";
  if (response.status === 401) {
    return new DriveError(google ? "The Google sign-in has expired. Connect the Google account again in Settings → Google Drive." : "Google rejected the service account. Paste its key again in Settings → Google Drive.", 401, "auth");
  }
  if (response.status === 404) {
    return new DriveError(
      google
        ? "Drive could not find that file or folder. A connected Google account can only reach the folders this platform created itself."
        : "Drive could not find that file or folder. Share it with the service account email shown in Settings, then try again.",
      404,
      "missing",
    );
  }
  if (response.status === 403 && (reason === "storageQuotaExceeded" || /storage quota/i.test(message))) {
    return new DriveError(
      google
        ? "That Google account has no storage left. Free up space in Drive, then try again."
        : "Google does not let a service account keep files in an ordinary Drive folder. Move the events folder into a shared drive and add the service account to it as Content manager, or connect a Google account instead (Settings → Google Drive).",
      403,
      "quota",
    );
  }
  if (response.status === 403 && /insufficient|permission|not have|cannot|read.?only/i.test(`${reason} ${message}`)) {
    return new DriveError(
      google ? `Drive refused the change: ${message}` : `The Drive folder is shared as view-only. Give ${serviceAccount()?.client_email ?? "the service account"} Editor access (Content manager in a shared drive).`,
      403,
      "permission",
    );
  }
  if (response.status === 403) return new DriveError(`Drive refused access: ${message}`, 403);
  return new DriveError(`Drive error (${response.status}): ${message}`, response.status);
}

async function driveFetch(pathAndQuery: string, init: RequestInit = {}): Promise<Response> {
  const token = await accessToken();
  const response = await fetch(pathAndQuery.startsWith("http") ? pathAndQuery : `${API}${pathAndQuery}`, {
    ...init,
    headers: { ...(init.headers as Record<string, string> | undefined), Authorization: `Bearer ${token}` },
  });
  if (response.ok || response.status === 206 || response.status === 308) return response;
  throw await failure(response);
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

// ---- Writing -----------------------------------------------------------------------

const json = (body: unknown): RequestInit => ({ method: "POST", headers: { "Content-Type": "application/json; charset=UTF-8" }, body: JSON.stringify(body) });
const WRITE_QUERY = new URLSearchParams({ supportsAllDrives: "true", fields: FIELDS }).toString();

/** What the connection may do in a folder, and whether the folder sits in a shared drive. */
export async function folderAccess(id: string): Promise<{ name: string; canWrite: boolean; sharedDrive: boolean }> {
  const query = new URLSearchParams({ fields: "id,name,driveId,capabilities(canAddChildren)", supportsAllDrives: "true" });
  const response = await driveFetch(`/drive/v3/files/${encodeURIComponent(id)}?${query}`);
  const body = (await response.json()) as { name?: string; driveId?: string; capabilities?: { canAddChildren?: boolean } };
  return { name: body.name ?? "", canWrite: !!body.capabilities?.canAddChildren, sharedDrive: !!body.driveId };
}

/** Pass `null` as the parent to create the folder at the top of the connected account's Drive. */
export async function createFolder(parentId: string | null, name: string): Promise<DriveFile> {
  const response = await driveFetch(`/drive/v3/files?${WRITE_QUERY}`, json({ name: cleanName(name), mimeType: FOLDER_MIME, ...(parentId ? { parents: [parentId] } : {}) }));
  return (await response.json()) as DriveFile;
}

export async function findFolder(parentId: string, name: string): Promise<DriveFile | null> {
  const escaped = cleanName(name).replace(/\\/g, "\\\\").replace(/'/g, "\\'");
  const query = new URLSearchParams({
    q: `'${parentId}' in parents and name = '${escaped}' and mimeType = '${FOLDER_MIME}' and trashed = false`,
    fields: `files(${FIELDS})`,
    pageSize: "5",
    supportsAllDrives: "true",
    includeItemsFromAllDrives: "true",
  });
  const response = await driveFetch(`/drive/v3/files?${query}`);
  return ((await response.json()) as { files?: DriveFile[] }).files?.[0] ?? null;
}

export async function ensureFolder(parentId: string, name: string): Promise<DriveFile> {
  return (await findFolder(parentId, name)) ?? (await createFolder(parentId, name));
}

export async function renameFile(id: string, name: string): Promise<void> {
  await driveFetch(`/drive/v3/files/${encodeURIComponent(id)}?supportsAllDrives=true`, { ...json({ name: cleanName(name) }), method: "PATCH" });
}

/** Moves a file or folder to Drive's bin, where it can be restored for 30 days. */
export async function trashFile(id: string): Promise<void> {
  await driveFetch(`/drive/v3/files/${encodeURIComponent(id)}?supportsAllDrives=true`, { ...json({ trashed: true }), method: "PATCH" });
}

/** Drive refuses a few characters in names and trims very long ones badly, so tidy first. */
export function cleanName(name: string): string {
  return name.replace(/[\u0000-\u001f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 180) || "Untitled";
}

const CHUNK = 8 * 1024 * 1024; // must be a multiple of 256 KB

/** Uploads a local file in pieces, so large videos neither sit in memory nor depend on one long request. */
export async function uploadFile(parentId: string, name: string, mime: string, filePath: string, onProgress?: (sent: number, total: number) => void): Promise<DriveFile> {
  const total = (await fs.promises.stat(filePath)).size;
  const start = await driveFetch(`/upload/drive/v3/files?uploadType=resumable&${WRITE_QUERY}`, {
    method: "POST",
    headers: { "Content-Type": "application/json; charset=UTF-8", "X-Upload-Content-Type": mime, "X-Upload-Content-Length": String(total) },
    body: JSON.stringify({ name: cleanName(name), parents: [parentId] }),
  });
  const session = start.headers.get("location");
  if (!session) throw new DriveError("Drive did not open an upload session. Try again.");
  if (total === 0) {
    const response = await driveFetch(session, { method: "PUT", headers: { "Content-Length": "0" } });
    return (await response.json()) as DriveFile;
  }
  const handle = await fs.promises.open(filePath, "r");
  try {
    let sent = 0;
    while (sent < total) {
      const length = Math.min(CHUNK, total - sent);
      const buffer = Buffer.alloc(length);
      await handle.read(buffer, 0, length, sent);
      let attempt = 0;
      for (;;) {
        try {
          const response = await driveFetch(session, {
            method: "PUT",
            headers: { "Content-Length": String(length), "Content-Range": `bytes ${sent}-${sent + length - 1}/${total}` },
            body: buffer,
          });
          sent += length;
          onProgress?.(sent, total);
          if (response.status !== 308) return (await response.json()) as DriveFile;
          break;
        } catch (error) {
          // Hiccups on a long upload are normal; a refusal is not worth repeating.
          if (error instanceof DriveError && error.status && error.status < 500 && error.status !== 429) throw error;
          if (++attempt > 3) throw error;
          await new Promise((resolve) => setTimeout(resolve, 1500 * attempt));
        }
      }
    }
  } finally {
    await handle.close();
  }
  throw new DriveError("Drive did not confirm the upload. Try again.");
}

/** Creates (or rewrites) a Google Doc from simple HTML. */
export async function writeDoc(parentId: string, name: string, html: string, existingId?: string | null): Promise<DriveFile> {
  if (existingId) {
    try {
      const response = await driveFetch(`/upload/drive/v3/files/${encodeURIComponent(existingId)}?uploadType=media&${WRITE_QUERY}`, {
        method: "PATCH",
        headers: { "Content-Type": "text/html; charset=UTF-8" },
        body: html,
      });
      return (await response.json()) as DriveFile;
    } catch (error) {
      if (!(error instanceof DriveError) || error.status !== 404) throw error;
      // The document was deleted in Drive: write a new one below.
    }
  }
  const boundary = `schola${crypto.randomBytes(8).toString("hex")}`;
  const body = [
    `--${boundary}`,
    "Content-Type: application/json; charset=UTF-8",
    "",
    JSON.stringify({ name: cleanName(name), mimeType: GDOC_MIME, parents: [parentId] }),
    `--${boundary}`,
    "Content-Type: text/html; charset=UTF-8",
    "",
    html,
    `--${boundary}--`,
    "",
  ].join("\r\n");
  const response = await driveFetch(`/upload/drive/v3/files?uploadType=multipart&${WRITE_QUERY}`, {
    method: "POST",
    headers: { "Content-Type": `multipart/related; boundary=${boundary}` },
    body,
  });
  return (await response.json()) as DriveFile;
}

// ---- Connecting a Google account -----------------------------------------------------

export function oauthUrl(redirectUri: string, state: string): string {
  const client = oauthClient();
  if (!client) throw new DriveError("Add the Google sign-in client first (Settings → Google Drive).", 400, "auth");
  const query = new URLSearchParams({
    client_id: client.client_id,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: SCOPE_GOOGLE,
    access_type: "offline",
    // Always ask again, so Google hands back a long-lived token even on a second connection.
    prompt: "consent",
    include_granted_scopes: "false",
    state,
  });
  return `${AUTH_URL}?${query}`;
}

/** Finishes the sign-in: swaps the one-time code for a long-lived token and stores it encrypted. */
export async function oauthConnect(code: string, redirectUri: string): Promise<{ email: string | null }> {
  const client = oauthClient();
  if (!client) throw new DriveError("Add the Google sign-in client first (Settings → Google Drive).", 400, "auth");
  const response = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "authorization_code", code, client_id: client.client_id, client_secret: client.client_secret, redirect_uri: redirectUri }),
  });
  const body = (await response.json().catch(() => ({}))) as { access_token?: string; refresh_token?: string; expires_in?: number; scope?: string; error?: string; error_description?: string };
  if (!response.ok || !body.access_token) {
    throw new DriveError(`Google did not complete the sign-in: ${body.error_description ?? body.error ?? response.statusText}`, response.status, "auth");
  }
  if (body.scope && !body.scope.includes("drive.file")) {
    throw new DriveError("Drive access was not ticked on Google's page, so nothing could be saved there. Connect again and leave Drive ticked.", 400, "auth");
  }
  if (!body.refresh_token) {
    throw new DriveError("Google did not return a long-lived sign-in. Remove this app under myaccount.google.com → Security → Third-party access, then connect again.", 400, "auth");
  }
  let email: string | null = null;
  try {
    const about = await fetch(`${API}/drive/v3/about?fields=user(emailAddress)`, { headers: { Authorization: `Bearer ${body.access_token}` } });
    email = ((await about.json()) as { user?: { emailAddress?: string } }).user?.emailAddress ?? null;
  } catch {
    // The address is only for display.
  }
  setSecret("google_oauth_token", JSON.stringify({ refresh_token: body.refresh_token, email, scopes: body.scope ?? SCOPE_GOOGLE, connected_at: now() }));
  cached = null;
  return { email };
}

export async function oauthDisconnect(): Promise<void> {
  const connection = googleConnection();
  setSecret("google_oauth_token", null);
  cached = null;
  if (!connection) return;
  try {
    await fetch(`${TOKEN_URL.replace(/\/token$/, "/revoke")}?token=${encodeURIComponent(connection.refresh_token)}`, { method: "POST" });
  } catch {
    // Local removal is what matters; the person can also revoke access in their Google account.
  }
}
