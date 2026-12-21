import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { AppSettings, ProviderStatus, SecretInfo } from "@/lib/types";
import { get, run } from "./db";
import { DATA_DIR, ensureDirs } from "./paths";
import { now, parseJSON } from "./util";

export const DEFAULT_SETTINGS: AppSettings = {
  workspaceName: "Schola",
  timezone: "Asia/Tbilisi",
  models: {
    brain: "claude-opus-5-5",
    planner: "claude-opus-5-5",
    visual: "claude-opus-5-5",
    brief: "claude-opus-5-5",
    vision: "claude-opus-5-5",
    extract: "claude-opus-5-5",
    copyProvider: "gemini",
    copyGemini: "gemini-4-hydrogen",
    copyClaude: "claude-opus-5-5",
    video: "gemini-4-hydrogen",
    visualEngine: "claude",
    image: "gemini-nano-banana-2.1",
  },
  effort: { planner: "high", visual: "high", brief: "high", brain: "medium" },
  planner: { postsPerWeek: 5, defaultPlatforms: ["instagram", "facebook", "linkedin"] },
  drive: { syncMinutes: 30, aiExtract: true, autoAnalyzeImages: false, mirror: true, importEvents: false },
  refusalFallback: true,
};

function readKey<T>(key: string, fallback: T): T {
  const record = get<{ value: string }>("SELECT value FROM settings WHERE key = ?", key);
  return record ? parseJSON<T>(record.value, fallback) : fallback;
}

function writeKey(key: string, value: unknown) {
  run(
    "INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
    key,
    JSON.stringify(value),
    now(),
  );
}

function merge<T>(base: T, patch: unknown): T {
  if (!patch || typeof patch !== "object" || Array.isArray(patch)) return (patch === undefined ? base : (patch as T));
  const out: Record<string, unknown> = { ...(base as Record<string, unknown>) };
  for (const [key, value] of Object.entries(patch as Record<string, unknown>)) {
    const current = out[key];
    out[key] = current && typeof current === "object" && !Array.isArray(current) ? merge(current, value) : value;
  }
  return out as T;
}

export function getSettings(): AppSettings {
  return merge(DEFAULT_SETTINGS, readKey<Partial<AppSettings>>("app", {}));
}

export function patchSettings(patch: Partial<AppSettings>): AppSettings {
  const next = merge(readKey<Partial<AppSettings>>("app", {}), patch);
  writeKey("app", next);
  return getSettings();
}

// ---- Secrets -------------------------------------------------------------
// API keys are encrypted at rest with AES-256-GCM. The key comes from APP_SECRET, or from a
// random key file created next to the database the first time one is needed.

let cachedKey: Buffer | null = null;
function encryptionKey(): Buffer {
  if (cachedKey) return cachedKey;
  const fromEnv = process.env.APP_SECRET;
  if (fromEnv) {
    cachedKey = crypto.createHash("sha256").update(fromEnv).digest();
    return cachedKey;
  }
  ensureDirs();
  const file = path.join(DATA_DIR, ".secret");
  if (!fs.existsSync(file)) fs.writeFileSync(file, crypto.randomBytes(32).toString("hex"), { mode: 0o600 });
  cachedKey = crypto.createHash("sha256").update(fs.readFileSync(file, "utf8").trim()).digest();
  return cachedKey;
}

export function encrypt(plain: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", encryptionKey(), iv);
  const body = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return [iv.toString("base64"), cipher.getAuthTag().toString("base64"), body.toString("base64")].join(".");
}

export function decrypt(payload: string): string | null {
  try {
    const [iv, tag, body] = payload.split(".").map((part) => Buffer.from(part, "base64"));
    const decipher = crypto.createDecipheriv("aes-256-gcm", encryptionKey(), iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(body), decipher.final()]).toString("utf8");
  } catch {
    return null;
  }
}

export type SecretName = "anthropic" | "gemini" | "google_service_account" | "google_oauth_client" | "google_oauth_token" | "google_picker_key";

const ENV_FALLBACK: Record<SecretName, string[]> = {
  anthropic: ["SCHOLA_ANTHROPIC_API_KEY", "ANTHROPIC_API_KEY"],
  gemini: ["GEMINI_API_KEY", "GOOGLE_API_KEY"],
  google_service_account: ["GOOGLE_SERVICE_ACCOUNT_JSON"],
  google_oauth_client: [],
  google_oauth_token: [],
  google_picker_key: ["GOOGLE_PICKER_API_KEY"],
};

function fromEnv(name: SecretName): string | null {
  if (name === "google_oauth_client") {
    const id = process.env.GOOGLE_OAUTH_CLIENT_ID?.trim();
    const secret = process.env.GOOGLE_OAUTH_CLIENT_SECRET?.trim();
    return id && secret ? JSON.stringify({ client_id: id, client_secret: secret }) : null;
  }
  for (const key of ENV_FALLBACK[name]) {
    const value = process.env[key]?.trim();
    if (!value) continue;
    // Service account JSON may be provided base64-encoded to survive env var escaping.
    if (name === "google_service_account" && !value.startsWith("{")) {
      try {
        return Buffer.from(value, "base64").toString("utf8");
      } catch {
        continue;
      }
    }
    return value;
  }
  return null;
}

export function getSecret(name: SecretName): string | null {
  const stored = readKey<string | null>(`secret:${name}`, null);
  if (stored) {
    const plain = decrypt(stored);
    if (plain) return plain;
  }
  return fromEnv(name);
}

export function setSecret(name: SecretName, value: string | null) {
  if (value === null || value.trim() === "") run("DELETE FROM settings WHERE key = ?", `secret:${name}`);
  else writeKey(`secret:${name}`, encrypt(value.trim()));
}

export function secretInfo(name: SecretName): SecretInfo {
  const stored = readKey<string | null>(`secret:${name}`, null);
  const plain = stored ? decrypt(stored) : null;
  const value = plain ?? fromEnv(name);
  if (!value) return { set: false, source: null, hint: null };
  const hint = name === "google_service_account" ? null : `…${value.slice(-4)}`;
  return { set: true, source: plain ? "settings" : "env", hint };
}

export function serviceAccount(): { client_email: string; private_key: string } | null {
  const raw = getSecret("google_service_account");
  if (!raw) return null;
  const parsed = parseJSON<{ client_email?: string; private_key?: string } | null>(raw, null);
  if (!parsed?.client_email || !parsed.private_key) return null;
  return { client_email: parsed.client_email, private_key: parsed.private_key };
}

/** The OAuth client (from Google Cloud) that lets a person connect their own Google account. */
export function oauthClient(): { client_id: string; client_secret: string } | null {
  const parsed = parseJSON<{ client_id?: string; client_secret?: string } | null>(getSecret("google_oauth_client"), null);
  return parsed?.client_id && parsed.client_secret ? { client_id: parsed.client_id, client_secret: parsed.client_secret } : null;
}

export interface GoogleConnection {
  refresh_token: string;
  email: string | null;
  /** The permissions the person agreed to on Google's page, space separated. */
  scopes: string;
  connected_at: string;
}

/** The Google account someone connected for saving files to Drive, if any. */
export function googleConnection(): GoogleConnection | null {
  const parsed = parseJSON<Partial<GoogleConnection> | null>(getSecret("google_oauth_token"), null);
  return parsed?.refresh_token ? { refresh_token: parsed.refresh_token, email: parsed.email ?? null, scopes: parsed.scopes ?? "", connected_at: parsed.connected_at ?? "" } : null;
}

export function providerStatus(): ProviderStatus {
  const service = secretInfo("google_service_account");
  const google = googleConnection();
  const clientSet = !!oauthClient();
  // A connection only counts while the client that issued it is still configured.
  const connected = !!google && clientSet;
  return {
    claude: secretInfo("anthropic"),
    gemini: secretInfo("gemini"),
    drive: {
      set: service.set || connected,
      source: connected ? "settings" : service.source,
      hint: null,
      picker: { set: secretInfo("google_picker_key").set, ready: secretInfo("google_picker_key").set && clientSet },
      email: serviceAccount()?.client_email ?? null,
      mode: connected ? "google" : service.set ? "service" : null,
      google: { clientSet, connected, email: connected ? google!.email : null },
      calendar: connected ? google!.scopes.includes("calendar.events") : service.set,
    },
  };
}
