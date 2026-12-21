import type { AppSettings, Asset, AssetKind, Bootstrap, School } from "@/lib/types";
import { logActivity } from "../activity";
import { listClaudeModels } from "../ai/anthropic";
import { listGeminiModels } from "../ai/gemini";
import crypto from "node:crypto";
import { LANGUAGES } from "@/lib/constants";
import { all, find, get, insert, list, remove, run, update } from "../db";
import * as drive from "../drive";
import { HttpError, badRequest, maintenanceToken, notFound, oneOf, publicOrigin, route, tokenFingerprint } from "../http";
import { activeJobs, describeError, getJob, recentJobs } from "../jobs";
import { listCalendars } from "../calendar";
import { mirrorStatus, queueMissingCopies, queueSchoolCalendar } from "../mirror";
import { uploadPath } from "../paths";
import { startBrandExtraction, startVoiceLearning } from "../pipeline";
import { RESET_SCOPES, type ResetScope, deleteBackups, listBackups, resetData } from "../reset";
import { type SecretName, getSettings, oauthClient, patchSettings, providerStatus, serviceAccount, setSecret } from "../settings";
import { fileResponse, removeStored, storeUpload } from "../storage";
import { startSync } from "../sync";
import { now, parseJSON, pick, uid } from "../util";

type AssetRow = Omit<Asset, "url"> & { path: string };
const presentAsset = ({ path: _path, ...asset }: AssetRow): Asset => {
  void _path;
  return { ...asset, url: `/api/assets/${asset.id}/file` };
};

function schools(): School[] {
  return list<School>("schools", "SELECT * FROM schools ORDER BY sort, id");
}

function primaryLogos(): Record<string, string | null> {
  const out: Record<string, string | null> = {};
  for (const school of schools()) {
    const logo = get<{ id: string }>("SELECT id FROM assets WHERE school_id = ? AND kind = 'logo' ORDER BY sort, created_at LIMIT 1", school.id);
    out[school.id] = logo ? `/api/assets/${logo.id}/file` : null;
  }
  return out;
}

route("GET", "bootstrap", (ctx): Bootstrap => ({ user: ctx.user, schools: schools(), settings: getSettings(), providers: providerStatus(), logos: primaryLogos() }));

// ---- Schools ----------------------------------------------------------------------

const SCHOOL_FIELDS = ["short_name", "name", "name_local", "tagline", "about", "facts", "audience", "website", "socials", "hashtags", "languages", "colors", "fonts", "brand_summary", "voice_profile"];

route("PATCH", "schools/:id", async (ctx) => {
  const school = find<School>("schools", ctx.params.id);
  if (!school) throw notFound("School not found");
  const body = await ctx.json();
  const patch = pick(body, SCHOOL_FIELDS);
  if ("drive_folder_url" in body) {
    if (ctx.user.role !== "admin") throw new HttpError(403, "Only workspace admins can change the Drive folder");
    const value = typeof body.drive_folder_url === "string" ? body.drive_folder_url.trim() : "";
    if (!value) {
      patch.drive_folder_id = null;
      patch.drive_folder_url = null;
      patch.drive_library_id = null;
    } else {
      const id = drive.parseFolderId(value);
      if (!id) throw badRequest("That does not look like a Google Drive folder link");
      patch.drive_folder_id = id;
      patch.drive_folder_url = drive.folderUrl(id);
      patch.drive_library_id = null;
      patch.last_sync_at = null;
      patch.last_sync_status = null;
    }
  }
  let calendarChanged = false;
  if ("calendar_id" in body) {
    if (ctx.user.role !== "admin") throw new HttpError(403, "Only workspace admins can choose the calendar");
    const value = typeof body.calendar_id === "string" ? body.calendar_id.trim().slice(0, 300) : "";
    patch.calendar_id = value || null;
    patch.calendar_name = value && typeof body.calendar_name === "string" ? body.calendar_name.trim().slice(0, 200) || null : null;
    calendarChanged = (school.calendar_id ?? null) !== patch.calendar_id;
  }
  if (typeof patch.name === "string" && !patch.name.trim()) throw badRequest("The school needs a name");
  if ("languages" in patch) {
    // The first language is the default for new content; only the two the schools publish in count.
    const picked = (Array.isArray(patch.languages) ? patch.languages : []).filter((item): item is (typeof LANGUAGES)[number] => LANGUAGES.includes(item as never));
    const first = picked[0] ?? "English";
    patch.languages = [first, ...LANGUAGES.filter((language) => language !== first)];
  }
  if ("hashtags" in patch) {
    patch.hashtags = (Array.isArray(patch.hashtags) ? patch.hashtags : String(patch.hashtags ?? "").split(/[\s,]+/))
      .map((tag) => String(tag).trim())
      .filter(Boolean)
      .map((tag) => (tag.startsWith("#") ? tag : `#${tag}`))
      .slice(0, 20);
  }
  if (typeof patch.voice_profile === "string") patch.voice_profile = patch.voice_profile.trim() || null;
  update("schools", school.id, { ...patch, updated_at: now() });
  // Entries move with the choice: into the new calendar, out of the old one.
  if (calendarChanged) queueSchoolCalendar(school.id);
  const changed = Object.keys(patch).filter((key) => !key.startsWith("last_sync"));
  if (changed.length) {
    logActivity({ user: ctx.user, school_id: school.id, type: "settings.school", entity: "school", entity_id: school.id, title: `Updated the ${school.short_name} profile`, detail: changed.join(", ").replace(/_/g, " ") });
  }
  return find<School>("schools", school.id);
});

route("POST", "schools/:id/learn-voice", (ctx) => startVoiceLearning(ctx.params.id, ctx.user));

// ---- Brand assets -----------------------------------------------------------------

const ASSET_KINDS: AssetKind[] = ["logo", "brandbook", "font", "pattern", "reference", "other"];
const MAX_ASSET_BYTES = 60 * 1024 * 1024;

route("GET", "assets", (ctx) => {
  const where: string[] = [];
  const params: unknown[] = [];
  if (ctx.query.get("school")) {
    where.push("school_id = ?");
    params.push(ctx.query.get("school"));
  }
  if (ctx.query.get("kind")) {
    where.push("kind = ?");
    params.push(ctx.query.get("kind"));
  }
  return list<AssetRow>("assets", `SELECT * FROM assets ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY sort, created_at`, ...params).map(presentAsset);
});

route("POST", "assets", async (ctx) => {
  const form = await ctx.form();
  const file = form.get("file");
  if (!(file instanceof File)) throw badRequest("Choose a file to upload");
  if (file.size > MAX_ASSET_BYTES) throw badRequest("That file is larger than 60 MB");
  const kind = oneOf(form.get("kind"), ASSET_KINDS, "Kind");
  const schoolId = String(form.get("school_id") ?? "");
  const school = find<School>("schools", schoolId);
  if (!school) throw badRequest("Choose a school");
  if (kind === "brandbook" && file.type !== "application/pdf" && !file.name.toLowerCase().endsWith(".pdf")) throw badRequest("Brandbooks must be PDF files");
  if ((kind === "logo" || kind === "pattern") && !/\.(png|svg|jpe?g|webp)$/i.test(file.name)) throw badRequest("Logos and brand graphics must be PNG, SVG, JPG or WebP");
  if (kind === "font" && !/\.(woff2?|ttf|otf)$/i.test(file.name)) throw badRequest("Fonts must be WOFF2, WOFF, TTF or OTF");
  const stored = await storeUpload(file, `brand/${school.id}`);
  const id = uid("ast");
  const label = String(form.get("label") ?? "").trim() || file.name.replace(/\.[^.]+$/, "");
  const sort = Number(form.get("sort"));
  insert("assets", { id, school_id: school.id, kind, label, name: file.name, mime: stored.mime, size: stored.size, path: stored.path, width: stored.width, height: stored.height, meta: {}, sort: Number.isFinite(sort) ? Math.round(sort) : 0, created_by: ctx.user.id, created_at: now() });
  logActivity({ user: ctx.user, school_id: school.id, type: "brand.uploaded", entity: "asset", entity_id: id, title: `Uploaded ${kind} “${label}”`, detail: `${school.short_name} brand kit` });
  return presentAsset(find<AssetRow>("assets", id)!);
});

route("PATCH", "assets/:id", async (ctx) => {
  const asset = find<AssetRow>("assets", ctx.params.id);
  if (!asset) throw notFound("File not found");
  const body = await ctx.json();
  if (typeof body.label === "string") update("assets", asset.id, { label: body.label.trim().slice(0, 120) });
  if (Number.isFinite(Number(body.sort))) update("assets", asset.id, { sort: Math.round(Number(body.sort)) });
  return presentAsset(find<AssetRow>("assets", asset.id)!);
});

route("DELETE", "assets/:id", (ctx) => {
  const asset = find<AssetRow>("assets", ctx.params.id);
  if (!asset) throw notFound("File not found");
  removeStored(asset.path);
  remove("assets", asset.id);
  logActivity({ user: ctx.user, school_id: asset.school_id, type: "brand.removed", title: `Removed ${asset.kind} “${asset.label || asset.name}”` });
  return { ok: true };
});

route("GET", "assets/:id/file", (ctx) => {
  const asset = find<AssetRow>("assets", ctx.params.id);
  if (!asset) throw notFound("File not found");
  return fileResponse(uploadPath(asset.path), asset.mime, ctx.req, ctx.query.get("download") ? { download: asset.name } : {});
});

route("POST", "assets/:id/extract-brand", (ctx) => {
  const asset = find<AssetRow>("assets", ctx.params.id);
  if (!asset || asset.kind !== "brandbook") throw notFound("Brandbook not found");
  return startBrandExtraction(asset.id, ctx.user);
});

// ---- Settings ---------------------------------------------------------------------

route("GET", "settings", () => ({ settings: getSettings(), providers: providerStatus() }));

route(
  "PATCH",
  "settings",
  async (ctx) => {
    const body = (await ctx.json()) as Partial<AppSettings>;
    const patch = pick(body as Record<string, unknown>, ["workspaceName", "timezone", "models", "effort", "planner", "drive", "refusalFallback"]) as Partial<AppSettings>;
    if (patch.timezone) {
      try {
        new Intl.DateTimeFormat("en", { timeZone: patch.timezone });
      } catch {
        throw badRequest("Unknown timezone");
      }
    }
    const settings = patchSettings(patch);
    logActivity({ user: ctx.user, type: "settings.updated", title: "Updated workspace settings", detail: Object.keys(patch).join(", ") });
    return { settings, providers: providerStatus() };
  },
  { admin: true },
);

route(
  "POST",
  "settings/secret",
  async (ctx) => {
    const body = await ctx.json();
    const name = oneOf(body.name, ["anthropic", "gemini", "google_service_account", "google_oauth_client", "google_picker_key"] as const, "Secret") as SecretName;
    let value = typeof body.value === "string" ? body.value.trim() : "";
    if (value && name === "google_picker_key" && !/^AIza[0-9A-Za-z_-]{30,}$/.test(value)) throw badRequest("That does not look like a Google API key. It starts with AIza and is about 39 characters long.");
    if (value && name === "google_service_account") {
      const parsed = parseJSON<{ client_email?: string; private_key?: string; type?: string } | null>(value, null);
      if (!parsed?.client_email || !parsed.private_key) throw badRequest("Paste the full service account JSON key file (it contains client_email and private_key)");
    }
    if (name === "google_oauth_client") {
      // Accepts the two values, or the JSON file Google lets you download for the client.
      const parsed = parseJSON<Record<string, unknown> | null>(value, null);
      const source = (parsed?.web ?? parsed?.installed ?? parsed ?? {}) as { client_id?: unknown; client_secret?: unknown };
      const id = String(body.client_id ?? source.client_id ?? "").trim();
      const secret = String(body.client_secret ?? source.client_secret ?? "").trim();
      if (id || secret) {
        if (!/\.apps\.googleusercontent\.com$/.test(id) || secret.length < 8) throw badRequest("Enter the client ID (it ends in .apps.googleusercontent.com) and the client secret from Google Cloud");
        value = JSON.stringify({ client_id: id, client_secret: secret });
      } else {
        value = "";
        // Without its client a sign-in cannot be renewed, so it goes too.
        setSecret("google_oauth_token", null);
      }
    }
    setSecret(name, value || null);
    const label = name === "anthropic" ? "Claude API key" : name === "gemini" ? "Gemini API key" : name === "google_oauth_client" ? "Google sign-in client" : name === "google_picker_key" ? "Google Drive photo picker" : "Google Drive service account";
    logActivity({ user: ctx.user, type: "settings.connection", title: `${value ? "Connected" : "Removed"} ${label}` });
    return { providers: providerStatus() };
  },
  { admin: true },
);

route(
  "POST",
  "settings/test",
  async (ctx) => {
    const body = await ctx.json();
    const provider = oneOf(body.provider, ["claude", "gemini", "drive"] as const, "Provider");
    try {
      if (provider === "claude") {
        const models = await listClaudeModels();
        return { ok: true, message: `Connected. ${models.length} models available.` };
      }
      if (provider === "gemini") {
        const models = await listGeminiModels();
        return { ok: true, message: `Connected. ${models.length} models available.` };
      }
      const mode = drive.driveMode();
      if (!mode) return { ok: false, message: "Google Drive is not connected yet." };
      const linked = schools().filter((school) => school.drive_folder_id);
      if (!linked.length) {
        return {
          ok: true,
          message:
            mode === "google"
              ? "The Google account is connected. A folder for each school is created in its Drive when the first event is added."
              : "The service account is valid. Add a folder link for each school to finish.",
        };
      }
      const lines: string[] = [];
      let ok = true;
      for (const school of linked) {
        try {
          const access = await drive.folderAccess(school.drive_folder_id!);
          const children = await drive.listChildren(school.drive_folder_id!);
          let line = `${school.short_name}: folder “${access.name}” reachable, ${children.length} items inside.`;
          if (!access.canWrite) {
            ok = false;
            line += ` It is shared as view-only, so events cannot be copied into it: give ${drive.driveIdentity()} Editor access.`;
          } else if (mode === "service" && !access.sharedDrive) {
            ok = false;
            line += " It sits in an ordinary My Drive, where Google does not let a service account store files: move it into a shared drive, or connect a Google account instead.";
          } else {
            line += " Events and uploads can be copied into it.";
          }
          lines.push(line);
        } catch (error) {
          ok = false;
          lines.push(`${school.short_name}: ${describeError(error)}`);
        }
      }
      return { ok, message: lines.join(" ") };
    } catch (error) {
      return { ok: false, message: describeError(error) };
    }
  },
  { admin: true },
);

route("GET", "settings/models", async (ctx) => {
  const provider = oneOf(ctx.query.get("provider"), ["claude", "gemini"] as const, "Provider");
  try {
    return { models: provider === "claude" ? await listClaudeModels() : await listGeminiModels() };
  } catch (error) {
    return { models: [], error: describeError(error) };
  }
});

route(
  "GET",
  "settings/usage",
  () => {
    const since = new Date(Date.now() - 30 * 86400_000).toISOString();
    return {
      byModel: all(
        `SELECT provider, model, COUNT(*) AS calls, SUM(COALESCE(input_tokens,0)) AS input_tokens, SUM(COALESCE(output_tokens,0)) AS output_tokens,
                SUM(COALESCE(cached_tokens,0)) AS cached_tokens, SUM(ok = 0) AS failures
         FROM ai_calls WHERE at >= ? GROUP BY provider, model ORDER BY calls DESC`,
        since,
      ),
      byTask: all("SELECT task, COUNT(*) AS calls FROM ai_calls WHERE at >= ? GROUP BY task ORDER BY calls DESC", since),
    };
  },
  { admin: true },
);

// ---- Drive ------------------------------------------------------------------------

route("GET", "drive/status", (ctx) => ({
  configured: drive.driveConfigured(),
  mode: drive.driveMode(),
  email: serviceAccount()?.client_email ?? null,
  google: providerStatus().drive.google,
  /** The address to register in Google Cloud as the sign-in's authorised redirect URI. */
  redirect_uri: `${publicOrigin(ctx.req)}/api/drive/oauth/callback`,
  copy: mirrorStatus(),
  schools: schools().map((school) => ({
    id: school.id,
    short_name: school.short_name,
    folder_url: school.drive_folder_url,
    owned: school.drive_folder_owned,
    last_sync_at: school.last_sync_at,
    last_sync_status: school.last_sync_status,
    waiting: get<{ n: number }>("SELECT COUNT(*) AS n FROM events WHERE school_id = ? AND drive_state = 'pending'", school.id)?.n ?? 0,
    failed: get<{ n: number }>("SELECT COUNT(*) AS n FROM events WHERE school_id = ? AND drive_state = 'error'", school.id)?.n ?? 0,
  })),
  calendar: {
    granted: drive.calendarGranted(),
    schools: schools().map((school) => ({
      id: school.id,
      calendar_id: school.calendar_id,
      calendar_name: school.calendar_name,
      entries: get<{ n: number }>("SELECT COUNT(*) AS n FROM events WHERE school_id = ? AND calendar_state = 'synced'", school.id)?.n ?? 0,
      waiting: get<{ n: number }>("SELECT COUNT(*) AS n FROM events WHERE school_id = ? AND calendar_state = 'pending'", school.id)?.n ?? 0,
      failed: get<{ n: number }>("SELECT COUNT(*) AS n FROM events WHERE school_id = ? AND calendar_state = 'error'", school.id)?.n ?? 0,
      error: get<{ calendar_error: string | null }>("SELECT calendar_error FROM events WHERE school_id = ? AND calendar_state = 'error' ORDER BY updated_at DESC LIMIT 1", school.id)?.calendar_error ?? null,
      undated: get<{ n: number }>("SELECT COUNT(*) AS n FROM events WHERE school_id = ? AND source = 'manual' AND archived = 0 AND starts_on IS NULL", school.id)?.n ?? 0,
    })),
  },
  running: activeJobs("drive.sync"),
}));

/** Calendars the connected Google account can add events to, for choosing one by name. */
route(
  "GET",
  "calendar/list",
  async () => {
    if (!drive.driveConfigured()) return { calendars: [], error: "Google is not connected yet." };
    if (!drive.calendarGranted()) return { calendars: [], error: "Calendar access was not given when the Google account was connected." };
    try {
      return { calendars: await listCalendars(), error: null };
    } catch (error) {
      return { calendars: [], error: describeError(error) };
    }
  },
  { admin: true },
);

// Connecting a Google account: the browser goes to Google, the person agrees, and Google sends
// them back to the callback with a one-time code.
const settingsPage = (req: Request, query: Record<string, string>) => Response.redirect(`${publicOrigin(req)}/settings?${new URLSearchParams({ tab: "sources", ...query })}`, 302);

route(
  "GET",
  "drive/oauth/start",
  (ctx) => {
    if (!oauthClient()) return settingsPage(ctx.req, { google: "failed", reason: "Add the Google sign-in client first." });
    const state = crypto.randomBytes(24).toString("base64url");
    run(
      "INSERT INTO settings (key, value, updated_at) VALUES ('oauth_state', ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
      JSON.stringify({ state, user: ctx.user.id, expires: Date.now() + 15 * 60_000 }),
      now(),
    );
    return Response.redirect(drive.oauthUrl(`${publicOrigin(ctx.req)}/api/drive/oauth/callback`, state), 302);
  },
  { admin: true },
);

route(
  "GET",
  "drive/oauth/callback",
  async (ctx) => {
    const saved = parseJSON<{ state?: string; user?: string; expires?: number } | null>(get<{ value: string }>("SELECT value FROM settings WHERE key = 'oauth_state'")?.value, null);
    run("DELETE FROM settings WHERE key = 'oauth_state'");
    const denied = ctx.query.get("error");
    if (denied) return settingsPage(ctx.req, { google: "failed", reason: denied === "access_denied" ? "The sign-in was cancelled." : `Google said: ${denied}` });
    const code = ctx.query.get("code");
    if (!code || !saved?.state || saved.state !== ctx.query.get("state") || saved.user !== ctx.user.id || (saved.expires ?? 0) < Date.now()) {
      return settingsPage(ctx.req, { google: "failed", reason: "That sign-in attempt has expired. Start it again." });
    }
    try {
      const { email } = await drive.oauthConnect(code, `${publicOrigin(ctx.req)}/api/drive/oauth/callback`);
      logActivity({ user: ctx.user, type: "settings.connection", title: `Connected Google Drive${email ? ` as ${email}` : ""}` });
      queueMissingCopies();
      return settingsPage(ctx.req, { google: "connected" });
    } catch (error) {
      return settingsPage(ctx.req, { google: "failed", reason: describeError(error) });
    }
  },
  { admin: true },
);

route(
  "POST",
  "drive/oauth/disconnect",
  async (ctx) => {
    await drive.oauthDisconnect();
    // Folders the platform made in that account are no longer reachable.
    run("UPDATE schools SET drive_folder_id = NULL, drive_folder_url = NULL, drive_folder_owned = 0, drive_library_id = NULL WHERE drive_folder_owned = 1");
    logActivity({ user: ctx.user, type: "settings.connection", title: "Disconnected the Google account" });
    return { providers: providerStatus() };
  },
  { admin: true },
);

// ---- Maintenance access --------------------------------------------------------------

/**
 * Closes the maintenance access: the token in ADMIN_API_TOKEN stops working at once, without a
 * restart. Putting a different token in the variable opens it again.
 */
route(
  "POST",
  "maintenance/close",
  (ctx) => {
    const token = maintenanceToken();
    if (!token) return { closed: true, note: "No maintenance token is set." };
    run(
      "INSERT INTO settings (key, value, updated_at) VALUES ('automation_closed', ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
      JSON.stringify(tokenFingerprint(token)),
      now(),
    );
    logActivity({ user: ctx.user, type: "settings.connection", title: "Closed the maintenance access" });
    return { closed: true };
  },
  { admin: true },
);

// ---- Reset ------------------------------------------------------------------------

route("GET", "workspace/reset", () => ({ scopes: RESET_SCOPES, backups: listBackups() }), { admin: true });

route(
  "POST",
  "workspace/reset",
  async (ctx) => {
    const body = await ctx.json();
    const scopes = (Array.isArray(body.scopes) ? body.scopes : []).filter((scope: unknown): scope is ResetScope => typeof scope === "string" && scope in RESET_SCOPES);
    if (!scopes.length) throw badRequest("Choose what to clear");
    if (body.confirm !== "RESET") throw badRequest("Type RESET to confirm");
    if (activeJobs().length) throw badRequest("Something is still running (a sync or a generation). Wait for it to finish, then reset.");
    return { ...(await resetData(scopes, ctx.user)), providers: providerStatus() };
  },
  { admin: true },
);

route(
  "DELETE",
  "workspace/backups",
  (ctx) => {
    deleteBackups();
    logActivity({ user: ctx.user, type: "settings.reset", title: "Deleted the safety copies of reset data" });
    return { ok: true };
  },
  { admin: true },
);

route("POST", "drive/sync", async (ctx) => {
  const body = await ctx.json();
  if (!drive.driveConfigured()) throw badRequest("Google Drive is not connected yet. Add a service account in Settings → Google Drive.");
  const targets = schools().filter((school) => school.drive_folder_id && (!body.school_id || body.school_id === school.id));
  if (!targets.length) throw badRequest("No Drive folder is linked yet. Add a folder link in Settings → Google Drive.");
  return { jobs: targets.map((school) => startSync(school.id, ctx.user)) };
});

// ---- Jobs -------------------------------------------------------------------------

route("GET", "jobs", (ctx) => (ctx.query.get("active") ? activeJobs() : recentJobs(30)));
route("GET", "jobs/:id", (ctx) => {
  const job = getJob(ctx.params.id);
  if (!job) throw notFound("Job not found");
  return job;
});
