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
  drive: { syncMinutes: 30, aiExtract: true, autoAnalyzeImages: false },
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

function encrypt(plain: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", encryptionKey(), iv);
  const body = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return [iv.toString("base64"), cipher.getAuthTag().toString("base64"), body.toString("base64")].join(".");
}

function decrypt(payload: string): string | null {
  try {
    const [iv, tag, body] = payload.split(".").map((part) => Buffer.from(part, "base64"));
    const decipher = crypto.createDecipheriv("aes-256-gcm", encryptionKey(), iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(body), decipher.final()]).toString("utf8");
  } catch {
    return null;
  }
}

export type SecretName = "anthropic" | "gemini" | "google_service_account";

const ENV_FALLBACK: Record<SecretName, string[]> = {
  anthropic: ["SCHOLA_ANTHROPIC_API_KEY", "ANTHROPIC_API_KEY"],
  gemini: ["GEMINI_API_KEY", "GOOGLE_API_KEY"],
  google_service_account: ["GOOGLE_SERVICE_ACCOUNT_JSON"],
};

function fromEnv(name: SecretName): string | null {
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

export function providerStatus(): ProviderStatus {
  return {
    claude: secretInfo("anthropic"),
    gemini: secretInfo("gemini"),
    drive: { ...secretInfo("google_service_account"), email: serviceAccount()?.client_email ?? null },
  };
}
