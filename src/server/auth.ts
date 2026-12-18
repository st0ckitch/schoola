import crypto from "node:crypto";
import type { User } from "@/lib/types";
import { get, insert, run } from "./db";
import { now, uid } from "./util";

const COOKIE = "schola_session";
const SESSION_DAYS = 30;

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, 64);
  return `scrypt$${salt.toString("hex")}$${hash.toString("hex")}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [scheme, saltHex, hashHex] = stored.split("$");
  if (scheme !== "scrypt" || !saltHex || !hashHex) return false;
  const expected = Buffer.from(hashHex, "hex");
  const actual = crypto.scryptSync(password, Buffer.from(saltHex, "hex"), expected.length);
  return crypto.timingSafeEqual(expected, actual);
}

const sha = (value: string) => crypto.createHash("sha256").update(value).digest("hex");

export function createSession(userId: string): string {
  const token = crypto.randomBytes(32).toString("base64url");
  const expires = new Date(Date.now() + SESSION_DAYS * 86400_000).toISOString();
  run("INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)", sha(token), userId, now(), expires);
  run("UPDATE users SET last_login_at = ? WHERE id = ?", now(), userId);
  run("DELETE FROM sessions WHERE expires_at < ?", now());
  return token;
}

function readCookie(req: Request, name: string): string | null {
  const header = req.headers.get("cookie");
  if (!header) return null;
  for (const part of header.split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) return decodeURIComponent(rest.join("="));
  }
  return null;
}

export function currentUser(req: Request): User | null {
  const token = readCookie(req, COOKIE);
  if (!token) return null;
  const user = get<User>(
    `SELECT u.id, u.email, u.name, u.role, u.created_at, u.last_login_at
     FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = ? AND s.expires_at > ?`,
    sha(token),
    now(),
  );
  return user ?? null;
}

export function destroySession(req: Request) {
  const token = readCookie(req, COOKIE);
  if (token) run("DELETE FROM sessions WHERE token_hash = ?", sha(token));
}

function isSecure(req: Request): boolean {
  const forwarded = req.headers.get("x-forwarded-proto");
  if (forwarded) return forwarded.split(",")[0].trim() === "https";
  return new URL(req.url).protocol === "https:";
}

export function sessionCookie(req: Request, token: string): string {
  const parts = [`${COOKIE}=${token}`, "Path=/", "HttpOnly", "SameSite=Lax", `Max-Age=${SESSION_DAYS * 86400}`];
  if (isSecure(req)) parts.push("Secure");
  return parts.join("; ");
}

export function clearCookie(req: Request): string {
  const parts = [`${COOKIE}=`, "Path=/", "HttpOnly", "SameSite=Lax", "Max-Age=0"];
  if (isSecure(req)) parts.push("Secure");
  return parts.join("; ");
}

export function userCount(): number {
  return get<{ n: number }>("SELECT COUNT(*) AS n FROM users")?.n ?? 0;
}

export function createUser(input: { name: string; email: string; password: string; role: "admin" | "member" }): User {
  const id = uid("usr");
  const email = input.email.trim().toLowerCase();
  insert("users", {
    id,
    email,
    name: input.name.trim(),
    password_hash: hashPassword(input.password),
    role: input.role,
    created_at: now(),
  });
  return get<User>("SELECT id, email, name, role, created_at, last_login_at FROM users WHERE id = ?", id)!;
}
