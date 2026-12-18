// Small formatting helpers shared by the pages. All calendar dates are plain YYYY-MM-DD strings.

const parse = (date: string) => new Date(`${date}T00:00:00Z`);
const fmt = (date: string, options: Intl.DateTimeFormatOptions) => parse(date).toLocaleDateString("en-GB", { ...options, timeZone: "UTC" });

export const toISO = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
export const todayISO = () => toISO(new Date());

export function addDays(date: string, days: number): string {
  const d = parse(date);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function daysBetween(from: string, to: string): number {
  return Math.round((parse(to).getTime() - parse(from).getTime()) / 86400_000);
}

/** "Mon 21 Dec" */
export const shortDate = (date: string) => fmt(date, { weekday: "short", day: "numeric", month: "short" });
/** "21 Dec" */
export const dayMonth = (date: string) => fmt(date, { day: "numeric", month: "short" });
/** "Monday 21 December 2026" */
export const longDate = (date: string) => fmt(date, { weekday: "long", day: "numeric", month: "long", year: "numeric" });
/** "December 2026" */
export const monthYear = (date: string) => fmt(date, { month: "long", year: "numeric" });
export const weekdayShort = (date: string) => fmt(date, { weekday: "short" });

export function dateRange(start: string | null, end: string | null): string {
  if (!start) return "Date not set";
  if (!end || end === start) return shortDate(start);
  return `${dayMonth(start)} – ${dayMonth(end)}`;
}

/** "Today", "Tomorrow", "In 5 days", "3 days ago" */
export function relativeDay(date: string | null, today = todayISO()): string {
  if (!date) return "";
  const diff = daysBetween(today, date);
  if (diff === 0) return "Today";
  if (diff === 1) return "Tomorrow";
  if (diff === -1) return "Yesterday";
  if (diff > 1 && diff < 14) return `In ${diff} days`;
  if (diff < -1 && diff > -14) return `${-diff} days ago`;
  if (diff >= 14) return `In ${Math.round(diff / 7)} weeks`;
  return `${Math.round(-diff / 7)} weeks ago`;
}

export function timeAgo(iso: string): string {
  const seconds = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (seconds < 45) return "just now";
  if (seconds < 3600) return `${Math.round(seconds / 60)} min ago`;
  if (seconds < 86400) return `${Math.round(seconds / 3600)} h ago`;
  if (seconds < 86400 * 7) return `${Math.round(seconds / 86400)} d ago`;
  return new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
}

export const clockTime = (iso: string) => new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });

export function dayHeading(iso: string): string {
  const date = toISO(new Date(iso));
  const today = todayISO();
  if (date === today) return "Today";
  if (date === addDays(today, -1)) return "Yesterday";
  return fmt(date, { weekday: "long", day: "numeric", month: "long" });
}

export function fileSize(bytes: number | null | undefined): string {
  if (!bytes) return "";
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(bytes < 10 * 1024 * 1024 ? 1 : 0)} MB`;
  return `${(bytes / 1024 / 1024 / 1024).toFixed(1)} GB`;
}

export function clipLength(ms: number | null | undefined): string {
  if (!ms) return "";
  const seconds = Math.round(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

export const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

export function initials(name: string): string {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]!.toUpperCase()).join("") || "?";
}

/** Monday-first weeks covering the month that contains `anchor`. */
export function monthGrid(anchor: string): string[][] {
  const first = `${anchor.slice(0, 7)}-01`;
  const weekday = (parse(first).getUTCDay() + 6) % 7;
  let cursor = addDays(first, -weekday);
  const weeks: string[][] = [];
  do {
    const week: string[] = [];
    for (let i = 0; i < 7; i++) {
      week.push(cursor);
      cursor = addDays(cursor, 1);
    }
    weeks.push(week);
  } while (cursor.slice(0, 7) === anchor.slice(0, 7));
  return weeks;
}

export function addMonths(anchor: string, months: number): string {
  const d = parse(`${anchor.slice(0, 7)}-01`);
  d.setUTCMonth(d.getUTCMonth() + months);
  return d.toISOString().slice(0, 10);
}
