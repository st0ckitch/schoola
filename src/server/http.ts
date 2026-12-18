import crypto from "node:crypto";
import type { User } from "@/lib/types";
import { currentUser } from "./auth";
import { get } from "./db";
import { describeError } from "./jobs";

export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
    public code?: string,
  ) {
    super(message);
  }
}

export const badRequest = (message: string) => new HttpError(400, message);
export const notFound = (what = "Not found") => new HttpError(404, what);

export interface Ctx {
  req: Request;
  url: URL;
  params: Record<string, string>;
  query: URLSearchParams;
  user: User;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  json<T = any>(): Promise<T>;
  form(): Promise<FormData>;
}

type Handler = (ctx: Ctx) => unknown | Promise<unknown>;
interface RouteOptions {
  /** Reachable without a session (login, setup). */
  public?: boolean;
  /** Only workspace admins. */
  admin?: boolean;
}
interface Route {
  method: string;
  pattern: RegExp;
  keys: string[];
  handler: Handler;
  options: RouteOptions;
}

/** The maintenance token in use, if one is set. */
export function maintenanceToken(): string | null {
  const token = process.env.ADMIN_API_TOKEN?.trim();
  return token && token.length >= 32 ? token : null;
}

export const tokenFingerprint = (token: string) => crypto.createHash("sha256").update(token).digest("hex");

/**
 * Lets a script act as an admin: `Authorization: Bearer <ADMIN_API_TOKEN>`. Off unless the
 * variable is set to at least 32 characters. Meant for one-off maintenance: close it afterwards
 * (POST maintenance/close stops that token at once, without a restart) and unset the variable.
 */
function automationUser(req: Request): User | null {
  const expected = maintenanceToken();
  if (!expected) return null;
  const header = req.headers.get("authorization");
  if (!header?.startsWith("Bearer ")) return null;
  const given = Buffer.from(header.slice(7).trim());
  const wanted = Buffer.from(expected);
  if (given.length !== wanted.length || !crypto.timingSafeEqual(given, wanted)) return null;
  // A token that was closed from inside the workspace stays closed, whatever the variable says.
  const closed = get<{ value: string }>("SELECT value FROM settings WHERE key = 'automation_closed'")?.value;
  if (closed && closed === JSON.stringify(tokenFingerprint(expected))) return null;
  return { id: "automation", email: "automation@workspace", name: "Automation", role: "admin", created_at: "", last_login_at: null };
}

/** The address people reach this server at, as seen through any proxy in front of it. */
export function publicOrigin(req: Request): string {
  const proto = req.headers.get("x-forwarded-proto")?.split(",")[0].trim() || new URL(req.url).protocol.replace(":", "");
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host") ?? new URL(req.url).host;
  return `${proto}://${host}`;
}

const g = globalThis as unknown as { __scholaRoutes?: Route[] };
const routes: Route[] = (g.__scholaRoutes ??= []);

function compile(path: string): { pattern: RegExp; keys: string[] } {
  const keys: string[] = [];
  const source = path
    .split("/")
    .filter(Boolean)
    .map((segment) => {
      if (segment.startsWith(":")) {
        keys.push(segment.slice(1));
        return "([^/]+)";
      }
      return segment.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    })
    .join("/");
  return { pattern: new RegExp(`^${source}$`), keys };
}

export function route(method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE", path: string, handler: Handler, options: RouteOptions = {}) {
  const { pattern, keys } = compile(path);
  // Re-registration happens on dev hot reload: replace instead of stacking duplicates.
  const index = routes.findIndex((r) => r.method === method && r.pattern.source === pattern.source);
  const entry: Route = { method, pattern, keys, handler, options };
  if (index >= 0) routes[index] = entry;
  else routes.push(entry);
}

function errorResponse(error: unknown): Response {
  if (error instanceof HttpError) {
    return Response.json({ error: error.message, code: error.code }, { status: error.status });
  }
  console.error("[api]", error);
  return Response.json({ error: describeError(error) }, { status: 500 });
}

export async function dispatch(req: Request, segments: string[]): Promise<Response> {
  const path = segments.join("/");
  const url = new URL(req.url);
  try {
    let methodMismatch = false;
    for (const candidate of routes) {
      const match = candidate.pattern.exec(path);
      if (!match) continue;
      if (candidate.method !== req.method) {
        methodMismatch = true;
        continue;
      }
      const user = currentUser(req) ?? automationUser(req);
      if (!candidate.options.public && !user) throw new HttpError(401, "Please sign in", "unauthenticated");
      if (candidate.options.admin && user?.role !== "admin") throw new HttpError(403, "Only workspace admins can do this");
      // Remembered so background work (calendar entries) can link back to the workspace.
      if (user) (globalThis as unknown as { __scholaOrigin?: string }).__scholaOrigin = publicOrigin(req);
      // State-changing requests must come from our own pages.
      if (req.method !== "GET") {
        const origin = req.headers.get("origin");
        const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
        if (origin && host && new URL(origin).host !== host) throw new HttpError(403, "Cross-site request blocked");
      }
      const params: Record<string, string> = {};
      candidate.keys.forEach((key, i) => (params[key] = decodeURIComponent(match[i + 1])));
      const ctx: Ctx = {
        req,
        url,
        params,
        query: url.searchParams,
        user: user as User,
        async json() {
          try {
            return await req.json();
          } catch {
            throw badRequest("Request body must be JSON");
          }
        },
        form: () => req.formData(),
      };
      const result = await candidate.handler(ctx);
      if (result instanceof Response) return result;
      return Response.json(result ?? { ok: true }, { headers: { "Cache-Control": "no-store" } });
    }
    throw new HttpError(methodMismatch ? 405 : 404, methodMismatch ? "Method not allowed" : "Not found");
  } catch (error) {
    return errorResponse(error);
  }
}

export function requireString(value: unknown, label: string, max = 5000): string {
  if (typeof value !== "string" || !value.trim()) throw badRequest(`${label} is required`);
  if (value.length > max) throw badRequest(`${label} is too long`);
  return value.trim();
}

export function oneOf<T extends string>(value: unknown, allowed: readonly T[], label: string): T {
  if (typeof value !== "string" || !allowed.includes(value as T)) throw badRequest(`${label} must be one of: ${allowed.join(", ")}`);
  return value as T;
}
