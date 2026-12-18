import type { ActivityItem, User } from "@/lib/types";
import { insert, list } from "./db";
import { now, uid } from "./util";

export interface ActivityInput {
  user?: Pick<User, "id" | "name"> | null;
  school_id?: string | null;
  type: string; // "<area>.<verb>", e.g. post.generated, drive.synced
  entity?: string | null;
  entity_id?: string | null;
  title: string;
  detail?: string | null;
  meta?: Record<string, unknown>;
}

/** Appends one line to the history. Never throws: logging must not break the action it records. */
export function logActivity(input: ActivityInput) {
  try {
    insert("activity", {
      id: uid("act"),
      at: now(),
      user_id: input.user?.id ?? null,
      user_name: input.user?.name ?? "System",
      school_id: input.school_id ?? null,
      type: input.type,
      entity: input.entity ?? null,
      entity_id: input.entity_id ?? null,
      title: input.title,
      detail: input.detail ?? null,
      meta: input.meta ?? {},
    });
  } catch (error) {
    console.error("[activity] could not record", input.type, error);
  }
}

export function listActivity(filter: { school?: string | null; area?: string | null; q?: string | null; before?: string | null; limit?: number }): ActivityItem[] {
  const where: string[] = [];
  const params: unknown[] = [];
  if (filter.school) {
    where.push("(school_id = ? OR school_id IS NULL)");
    params.push(filter.school);
  }
  if (filter.area) {
    const areas = filter.area.split(",").filter(Boolean);
    where.push(`(${areas.map(() => "type LIKE ?").join(" OR ")})`);
    for (const area of areas) params.push(`${area}.%`);
  }
  if (filter.q) {
    where.push("(title LIKE ? OR detail LIKE ? OR user_name LIKE ?)");
    const like = `%${filter.q}%`;
    params.push(like, like, like);
  }
  if (filter.before) {
    where.push("at < ?");
    params.push(filter.before);
  }
  const sql = `SELECT * FROM activity ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY at DESC LIMIT ?`;
  return list<ActivityItem>("activity", sql, ...params, Math.min(filter.limit ?? 60, 200));
}
