import type { AppSettings, Asset, AssetKind, Bootstrap, School } from "@/lib/types";
import { logActivity } from "../activity";
import { listClaudeModels } from "../ai/anthropic";
import { listGeminiModels } from "../ai/gemini";
import { all, find, get, insert, list, remove, update } from "../db";
import * as drive from "../drive";
import { HttpError, badRequest, notFound, oneOf, route } from "../http";
import { activeJobs, describeError, getJob, recentJobs } from "../jobs";
import { uploadPath } from "../paths";
import { startBrandExtraction, startVoiceLearning } from "../pipeline";
import { type SecretName, getSettings, patchSettings, providerStatus, serviceAccount, setSecret } from "../settings";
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
    const logo = get<{ id: string }>("SELECT id FROM assets WHERE school_id = ? AND kind = 'logo' ORDER BY created_at LIMIT 1", school.id);
    out[school.id] = logo ? `/api/assets/${logo.id}/file` : null;
  }
  return out;
}

route("GET", "bootstrap", (ctx): Bootstrap => ({ user: ctx.user, schools: schools(), settings: getSettings(), providers: providerStatus(), logos: primaryLogos() }));

// ---- Schools ----------------------------------------------------------------------

const SCHOOL_FIELDS = ["short_name", "name", "tagline", "about", "audience", "website", "socials", "languages", "colors", "fonts", "brand_summary", "voice_profile"];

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
    } else {
      const id = drive.parseFolderId(value);
      if (!id) throw badRequest("That does not look like a Google Drive folder link");
      patch.drive_folder_id = id;
      patch.drive_folder_url = drive.folderUrl(id);
      patch.last_sync_at = null;
      patch.last_sync_status = null;
    }
  }
  if (typeof patch.name === "string" && !patch.name.trim()) throw badRequest("The school needs a name");
  if (Array.isArray(patch.languages) && !patch.languages.length) patch.languages = ["English"];
  update("schools", school.id, { ...patch, updated_at: now() });
  const changed = Object.keys(patch).filter((key) => !key.startsWith("last_sync"));
  if (changed.length) {
    logActivity({ user: ctx.user, school_id: school.id, type: "settings.school", entity: "school", entity_id: school.id, title: `Updated the ${school.short_name} profile`, detail: changed.join(", ").replace(/_/g, " ") });
  }
  return find<School>("schools", school.id);
});

route("POST", "schools/:id/learn-voice", (ctx) => startVoiceLearning(ctx.params.id, ctx.user));

// ---- Brand assets -----------------------------------------------------------------

const ASSET_KINDS: AssetKind[] = ["logo", "brandbook", "font", "reference", "other"];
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
  return list<AssetRow>("assets", `SELECT * FROM assets ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY created_at`, ...params).map(presentAsset);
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
  if (kind === "logo" && !/\.(png|svg|jpe?g|webp)$/i.test(file.name)) throw badRequest("Logos must be PNG, SVG, JPG or WebP");
  if (kind === "font" && !/\.(woff2?|ttf|otf)$/i.test(file.name)) throw badRequest("Fonts must be WOFF2, WOFF, TTF or OTF");
  const stored = await storeUpload(file, `brand/${school.id}`);
  const id = uid("ast");
  const label = String(form.get("label") ?? "").trim() || file.name.replace(/\.[^.]+$/, "");
  insert("assets", { id, school_id: school.id, kind, label, name: file.name, mime: stored.mime, size: stored.size, path: stored.path, width: stored.width, height: stored.height, meta: {}, created_by: ctx.user.id, created_at: now() });
  logActivity({ user: ctx.user, school_id: school.id, type: "brand.uploaded", entity: "asset", entity_id: id, title: `Uploaded ${kind} “${label}”`, detail: `${school.short_name} brand kit` });
  return presentAsset(find<AssetRow>("assets", id)!);
});

route("PATCH", "assets/:id", async (ctx) => {
  const asset = find<AssetRow>("assets", ctx.params.id);
  if (!asset) throw notFound("File not found");
  const body = await ctx.json();
  if (typeof body.label === "string") update("assets", asset.id, { label: body.label.trim().slice(0, 120) });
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
    const name = oneOf(body.name, ["anthropic", "gemini", "google_service_account"] as const, "Secret") as SecretName;
    const value = typeof body.value === "string" ? body.value.trim() : "";
    if (value && name === "google_service_account") {
      const parsed = parseJSON<{ client_email?: string; private_key?: string; type?: string } | null>(value, null);
      if (!parsed?.client_email || !parsed.private_key) throw badRequest("Paste the full service account JSON key file (it contains client_email and private_key)");
    }
    setSecret(name, value || null);
    const label = name === "anthropic" ? "Claude API key" : name === "gemini" ? "Gemini API key" : "Google Drive service account";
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
      const account = serviceAccount();
      if (!account) return { ok: false, message: "No service account is saved yet." };
      const linked = schools().filter((school) => school.drive_folder_id);
      if (!linked.length) {
        return { ok: true, message: "The service account is valid. Add a folder link for each school to finish." };
      }
      const lines: string[] = [];
      let ok = true;
      for (const school of linked) {
        try {
          const children = await drive.listChildren(school.drive_folder_id!);
          lines.push(`${school.short_name}: folder reachable, ${children.length} items inside.`);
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

route("GET", "drive/status", () => ({
  configured: drive.driveConfigured(),
  email: serviceAccount()?.client_email ?? null,
  schools: schools().map((school) => ({ id: school.id, short_name: school.short_name, folder_url: school.drive_folder_url, last_sync_at: school.last_sync_at, last_sync_status: school.last_sync_status })),
  running: activeJobs("drive.sync"),
}));

route("POST", "drive/sync", async (ctx) => {
  const body = await ctx.json();
  if (!drive.driveConfigured()) throw badRequest("Google Drive is not connected yet. Add a service account in Settings → Knowledge sources.");
  const targets = schools().filter((school) => school.drive_folder_id && (!body.school_id || body.school_id === school.id));
  if (!targets.length) throw badRequest("No Drive folder is linked yet. Add a folder link in Settings → Knowledge sources.");
  return { jobs: targets.map((school) => startSync(school.id, ctx.user)) };
});

// ---- Jobs -------------------------------------------------------------------------

route("GET", "jobs", (ctx) => (ctx.query.get("active") ? activeJobs() : recentJobs(30)));
route("GET", "jobs/:id", (ctx) => {
  const job = getJob(ctx.params.id);
  if (!job) throw notFound("Job not found");
  return job;
});
