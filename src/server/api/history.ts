import type { EventItem, Idea } from "@/lib/types";
import { listActivity } from "../activity";
import { all, get, list } from "../db";
import { route } from "../http";
import { getSettings } from "../settings";
import { addDays, todayIn, weekdayName } from "../util";

route("GET", "activity", (ctx) =>
  listActivity({
    school: ctx.query.get("school"),
    area: ctx.query.get("area"),
    q: ctx.query.get("q"),
    before: ctx.query.get("before"),
    limit: Number(ctx.query.get("limit")) || 60,
  }),
);

/** Everything the home screen shows, in one round trip. */
route("GET", "overview", (ctx) => {
  const school = ctx.query.get("school");
  const today = todayIn(getSettings().timezone);
  const and = school ? "AND school_id = ?" : "";
  const params = school ? [school] : [];
  const count = (sql: string, ...extra: unknown[]) => get<{ n: number }>(sql, ...extra, ...params)?.n ?? 0;

  const horizon = addDays(today, 13);
  const ideas = list<Idea>(
    "ideas",
    `SELECT i.*, e.title AS event_title FROM ideas i LEFT JOIN events e ON e.id = i.event_id
     WHERE i.status != 'dismissed' AND i.scheduled_on >= ? AND i.scheduled_on <= ? ${school ? "AND i.school_id = ?" : ""}
     ORDER BY i.scheduled_on, i.scheduled_time`,
    today,
    horizon,
    ...params,
  );
  const days = Array.from({ length: 14 }, (_, index) => {
    const date = addDays(today, index);
    const onDay = ideas.filter((idea) => idea.scheduled_on === date);
    return {
      date,
      total: onDay.length,
      video: onDay.filter((idea) => idea.format === "video").length,
      carousel: onDay.filter((idea) => idea.format === "carousel").length,
      static: onDay.filter((idea) => idea.format === "static").length,
      story: onDay.filter((idea) => idea.format === "story").length,
    };
  });

  const mix = all<{ format: string; n: number }>(
    `SELECT format, COUNT(*) AS n FROM ideas WHERE status != 'dismissed' AND scheduled_on >= ? AND scheduled_on <= ? ${and} GROUP BY format`,
    addDays(today, -30),
    addDays(today, 30),
    ...params,
  );

  const upcoming = list<EventItem>(
    "events",
    `SELECT e.*,
       (SELECT COUNT(*) FROM media m WHERE m.event_id = e.id AND m.removed = 0 AND m.kind = 'image') AS images,
       (SELECT COUNT(*) FROM media m WHERE m.event_id = e.id AND m.removed = 0 AND m.kind = 'video') AS videos,
       (SELECT COUNT(*) FROM ideas i WHERE i.event_id = e.id AND i.status != 'dismissed') AS ideas,
       (SELECT m.id FROM media m WHERE m.event_id = e.id AND m.removed = 0 ORDER BY (m.kind = 'image') DESC, m.name LIMIT 1) AS cover_id
     FROM events e WHERE e.archived = 0 AND COALESCE(e.ends_on, e.starts_on) >= ? ${school ? "AND e.school_id = ?" : ""}
     ORDER BY e.starts_on LIMIT 6`,
    today,
    ...params,
  );

  const attention: { kind: string; title: string; detail: string; href: string }[] = [];
  const unplanned = list<EventItem>(
    "events",
    `SELECT e.* FROM events e WHERE e.archived = 0 AND e.highlight = 1 AND COALESCE(e.ends_on, e.starts_on) >= ? ${school ? "AND e.school_id = ?" : ""}
       AND NOT EXISTS (SELECT 1 FROM ideas i WHERE i.event_id = e.id AND i.status != 'dismissed') ORDER BY e.starts_on LIMIT 4`,
    addDays(today, -2),
    ...params,
  );
  for (const event of unplanned) attention.push({ kind: "plan", title: event.title, detail: "Highlighted, but nothing is planned yet", href: `/planner?event=${event.id}` });
  const due = ideas.filter((idea) => idea.status === "scheduled" && idea.scheduled_on! <= addDays(today, 2)).slice(0, 4);
  for (const idea of due) attention.push({ kind: "generate", title: idea.title, detail: `Goes out ${idea.scheduled_on === today ? "today" : idea.scheduled_on === addDays(today, 1) ? "tomorrow" : `on ${weekdayName(idea.scheduled_on!)}`}, not generated yet`, href: `/studio?idea=${idea.id}` });
  const production = ideas.filter((idea) => idea.needs_production && !idea.brief_id && idea.status === "scheduled").slice(0, 3);
  for (const idea of production) attention.push({ kind: "brief", title: idea.title, detail: "Needs video production, no brief yet", href: `/briefs?idea=${idea.id}` });
  const suggested = count(`SELECT COUNT(*) AS n FROM events WHERE archived = 0 AND highlight = 0 AND suggest_highlight = 1 AND COALESCE(ends_on, starts_on) >= ? ${and}`, today);
  if (suggested) attention.push({ kind: "review", title: `${suggested} event${suggested === 1 ? "" : "s"} worth a look`, detail: "The brain suggests highlighting them", href: "/knowledge" });

  return {
    today,
    stats: {
      events: count(`SELECT COUNT(*) AS n FROM events WHERE archived = 0 AND COALESCE(ends_on, starts_on) >= ? ${and}`, today),
      highlighted: count(`SELECT COUNT(*) AS n FROM events WHERE archived = 0 AND highlight = 1 AND COALESCE(ends_on, starts_on) >= ? ${and}`, today),
      scheduled: count(`SELECT COUNT(*) AS n FROM ideas WHERE status IN ('scheduled','generated') AND scheduled_on >= ? AND scheduled_on <= ? ${and}`, today, addDays(today, 6)),
      toGenerate: count(`SELECT COUNT(*) AS n FROM ideas WHERE status = 'scheduled' AND scheduled_on >= ? ${and}`, today),
      drafts: count(`SELECT COUNT(*) AS n FROM posts WHERE status = 'draft' ${and}`),
      approved: count(`SELECT COUNT(*) AS n FROM posts WHERE status = 'approved' ${and}`),
      briefs: count(`SELECT COUNT(*) AS n FROM briefs WHERE status IN ('draft','generating') ${and}`),
      media: count(`SELECT COUNT(*) AS n FROM media WHERE removed = 0 ${and}`),
    },
    days,
    mix,
    upcoming,
    next: ideas.slice(0, 6),
    attention: attention.slice(0, 6),
    recent: listActivity({ school, limit: 7 }),
  };
});
