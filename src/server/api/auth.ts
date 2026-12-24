import crypto from "node:crypto";
import type { User } from "@/lib/types";
import { logActivity } from "../activity";
import { clearCookie, createSession, createUser, currentUser, destroySession, hashPassword, sessionCookie, userCount, verifyPassword } from "../auth";
import { all, get, remove, run } from "../db";
import { HttpError, badRequest, notFound, requireString, route } from "../http";
import { patchSettings } from "../settings";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// A small in-memory brake on password guessing.
const attempts = new Map<string, { count: number; reset: number }>();
function throttle(key: string) {
  const entry = attempts.get(key);
  const nowMs = Date.now();
  if (!entry || entry.reset < nowMs) {
    attempts.set(key, { count: 1, reset: nowMs + 10 * 60_000 });
    return;
  }
  entry.count++;
  if (entry.count > 10) throw new HttpError(429, "Too many attempts. Wait a few minutes and try again.");
}

function validPassword(value: unknown): string {
  if (typeof value !== "string" || value.length < 8) throw badRequest("Use a password of at least 8 characters");
  if (value.length > 200) throw badRequest("That password is too long");
  return value;
}

const setupCode = () => process.env.SETUP_CODE?.trim() || null;

route(
  "GET",
  "auth/state",
  ({ req }) => ({ needsSetup: userCount() === 0, setupCodeRequired: userCount() === 0 && !!setupCode(), user: currentUser(req) }),
  { public: true },
);

route(
  "POST",
  "auth/setup",
  async (ctx) => {
    if (userCount() > 0) throw new HttpError(409, "This workspace is already set up. Sign in instead.");
    const body = await ctx.json();
    const expected = setupCode();
    if (expected) {
      throttle(`setup:${ctx.req.headers.get("x-forwarded-for") ?? "local"}`);
      const given = Buffer.from(String(body.code ?? "").trim());
      const wanted = Buffer.from(expected);
      if (given.length !== wanted.length || !crypto.timingSafeEqual(given, wanted)) throw new HttpError(403, "That setup code is not correct");
    }
    const name = requireString(body.name, "Your name", 80);
    const email = requireString(body.email, "Email", 200).toLowerCase();
    if (!EMAIL.test(email)) throw badRequest("Enter a valid email address");
    const user = createUser({ name, email, password: validPassword(body.password), role: "admin" });
    if (typeof body.workspace === "string" && body.workspace.trim()) patchSettings({ workspaceName: body.workspace.trim().slice(0, 40) });
    logActivity({ user, type: "settings.workspace", title: "Workspace created", detail: `${user.name} set up the workspace` });
    return Response.json({ user }, { headers: { "Set-Cookie": sessionCookie(ctx.req, createSession(user.id)) } });
  },
  { public: true },
);

route(
  "POST",
  "auth/login",
  async (ctx) => {
    const body = await ctx.json();
    const email = requireString(body.email, "Email", 200).toLowerCase();
    const password = requireString(body.password, "Password", 200);
    throttle(`${ctx.req.headers.get("x-forwarded-for") ?? "local"}:${email}`);
    const record = get<User & { password_hash: string }>("SELECT * FROM users WHERE email = ?", email);
    if (!record || !verifyPassword(password, record.password_hash)) throw new HttpError(401, "That email and password do not match");
    const { password_hash: _hash, ...user } = record;
    void _hash;
    return Response.json({ user }, { headers: { "Set-Cookie": sessionCookie(ctx.req, createSession(record.id)) } });
  },
  { public: true },
);

route(
  "POST",
  "auth/logout",
  (ctx) => {
    destroySession(ctx.req);
    return Response.json({ ok: true }, { headers: { "Set-Cookie": clearCookie(ctx.req) } });
  },
  { public: true },
);

// ---- Team -----------------------------------------------------------------------

route("GET", "users", () => all<User>("SELECT id, email, name, role, created_at, last_login_at FROM users ORDER BY created_at"), { admin: true });

/** An admin sets a new password for someone who lost theirs; their sessions are ended. */
route(
  "POST",
  "users/:id/password",
  async (ctx) => {
    const target = get<User>("SELECT id, email, name, role, created_at, last_login_at FROM users WHERE id = ?", ctx.params.id);
    if (!target) throw notFound("User not found");
    const body = await ctx.json();
    run("UPDATE users SET password_hash = ? WHERE id = ?", hashPassword(validPassword(body.password)), target.id);
    run("DELETE FROM sessions WHERE user_id = ?", target.id);
    logActivity({ user: ctx.user, type: "settings.team", title: `Reset the password of ${target.name}` });
    return { ok: true };
  },
  { admin: true },
);

route(
  "POST",
  "users",
  async (ctx) => {
    const body = await ctx.json();
    const name = requireString(body.name, "Name", 80);
    const email = requireString(body.email, "Email", 200).toLowerCase();
    if (!EMAIL.test(email)) throw badRequest("Enter a valid email address");
    if (get("SELECT 1 FROM users WHERE email = ?", email)) throw badRequest("Someone with that email already has access");
    const user = createUser({ name, email, password: validPassword(body.password), role: body.role === "admin" ? "admin" : "member" });
    logActivity({ user: ctx.user, type: "settings.team", title: `Added ${user.name} to the team`, detail: user.role === "admin" ? "Admin" : "Member" });
    return user;
  },
  { admin: true },
);

route(
  "DELETE",
  "users/:id",
  (ctx) => {
    if (ctx.params.id === ctx.user.id) throw badRequest("You cannot remove your own account");
    const target = get<User>("SELECT id, name FROM users WHERE id = ?", ctx.params.id);
    if (!target) throw new HttpError(404, "User not found");
    remove("users", ctx.params.id);
    logActivity({ user: ctx.user, type: "settings.team", title: `Removed ${target.name} from the team` });
    return { ok: true };
  },
  { admin: true },
);

route("PATCH", "account", async (ctx) => {
  const body = await ctx.json();
  if (typeof body.name === "string" && body.name.trim()) run("UPDATE users SET name = ? WHERE id = ?", body.name.trim().slice(0, 80), ctx.user.id);
  if (body.password) {
    const record = get<{ password_hash: string }>("SELECT password_hash FROM users WHERE id = ?", ctx.user.id);
    if (!record || !verifyPassword(String(body.current ?? ""), record.password_hash)) throw badRequest("Your current password is not correct");
    run("UPDATE users SET password_hash = ? WHERE id = ?", hashPassword(validPassword(body.password)), ctx.user.id);
  }
  return get<User>("SELECT id, email, name, role, created_at, last_login_at FROM users WHERE id = ?", ctx.user.id);
});
