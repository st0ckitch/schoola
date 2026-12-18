// Reads calendar data into plain entries: the iCalendar format behind Google Calendar's iCal
// addresses and "add to calendar" links, and the items the Google Calendar API returns. Repeating
// entries are expanded into their occurrences. This file depends on nothing else in the project.

export type Frequency = "DAILY" | "WEEKLY" | "MONTHLY" | "YEARLY";

/** One entry as written in the calendar, before repeats are expanded. */
export interface RawEntry {
  uid: string;
  title: string;
  description: string | null;
  location: string | null;
  allDay: boolean;
  /** Wall-clock start and end as a UTC-carried timestamp (the UTC fields hold the local values). */
  start: number;
  end: number | null;
  /** The time zone the wall-clock values are in. Null for all-day entries. */
  zone: string | null;
  rrule: Record<string, string> | null;
  exdates: number[];
  /** For a changed occurrence of a series: the wall-clock start it replaces. */
  recurrenceId: number | null;
  cancelled: boolean;
  updated: string | null;
  url: string | null;
}

/** One occurrence, ready to become an event. Dates and times are in the wanted time zone. */
export interface CalendarEntry {
  id: string;
  seriesId: string;
  title: string;
  description: string | null;
  location: string | null;
  startsOn: string;
  endsOn: string | null;
  /** "18:30–20:00", or null for an all-day entry. */
  timeText: string | null;
  frequency: Frequency | null;
  updated: string | null;
  url: string | null;
}

export interface ParsedCalendar {
  name: string | null;
  zone: string | null;
  entries: RawEntry[];
}

const DAY = 86_400_000;
const pad = (n: number, width = 2) => String(n).padStart(width, "0");
const ymd = (carrier: number) => {
  const d = new Date(carrier);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
};
const hm = (carrier: number) => {
  const d = new Date(carrier);
  return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
};

// ---- Time zones ------------------------------------------------------------------

const formatters = new Map<string, Intl.DateTimeFormat>();
function formatter(zone: string): Intl.DateTimeFormat {
  let found = formatters.get(zone);
  if (!found) {
    found = new Intl.DateTimeFormat("en-CA", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });
    formatters.set(zone, found);
  }
  return found;
}

export function validZone(zone: string | null | undefined): string | null {
  if (!zone) return null;
  try {
    formatter(zone);
    return zone;
  } catch {
    return null;
  }
}

/** The wall-clock reading of an instant in a zone, as a UTC-carried timestamp. */
export function toWall(instant: number, zone: string): number {
  const parts: Record<string, number> = {};
  for (const part of formatter(zone).formatToParts(new Date(instant))) if (part.type !== "literal") parts[part.type] = Number(part.value);
  return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
}

/** The instant at which a zone's clocks show the given wall-clock reading. */
export function fromWall(wall: number, zone: string): number {
  let instant = wall - (toWall(wall, zone) - wall);
  // A second pass settles readings that fall next to a clock change.
  instant = wall - (toWall(instant, zone) - instant);
  return instant;
}

// ---- iCalendar text ----------------------------------------------------------------

interface Line {
  name: string;
  params: Record<string, string>;
  value: string;
}

function contentLines(text: string): Line[] {
  const unfolded = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n").replace(/\n[ \t]/g, "");
  const out: Line[] = [];
  for (const raw of unfolded.split("\n")) {
    if (!raw.trim()) continue;
    // The value starts at the first colon that is not inside a quoted parameter.
    let quoted = false;
    let split = -1;
    for (let i = 0; i < raw.length; i++) {
      if (raw[i] === '"') quoted = !quoted;
      else if (raw[i] === ":" && !quoted) {
        split = i;
        break;
      }
    }
    if (split < 0) continue;
    const [name, ...rest] = raw.slice(0, split).split(";");
    const params: Record<string, string> = {};
    for (const item of rest) {
      const eq = item.indexOf("=");
      if (eq > 0) params[item.slice(0, eq).toUpperCase()] = item.slice(eq + 1).replace(/^"|"$/g, "");
    }
    out.push({ name: name.toUpperCase(), params, value: raw.slice(split + 1) });
  }
  return out;
}

const unescapeText = (value: string) => value.replace(/\\([nN,;\\])/g, (_, c: string) => (c === "n" || c === "N" ? "\n" : c));

/** Calendar descriptions often carry HTML from the editor: keep the words, drop the markup. */
export function plainText(value: string | null | undefined): string | null {
  if (!value) return null;
  const text = value
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|h\d)>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return text || null;
}

interface Stamp {
  allDay: boolean;
  wall: number;
  zone: string | null;
}

/** Reads 20261221, 20261221T183000 or 20261221T183000Z, with its TZID when it has one. */
function stamp(value: string, params: Record<string, string>, fallbackZone: string): Stamp | null {
  const match = value.trim().match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/);
  if (!match) return null;
  const [, y, mo, d, h, mi, s, utc] = match;
  if (h === undefined) return { allDay: true, wall: Date.UTC(+y, +mo - 1, +d), zone: null };
  const wall = Date.UTC(+y, +mo - 1, +d, +h, +mi, +(s ?? 0));
  if (utc) return { allDay: false, wall, zone: "UTC" };
  return { allDay: false, wall, zone: validZone(params.TZID) ?? fallbackZone };
}

function durationMs(value: string): number | null {
  const match = value.trim().match(/^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/);
  if (!match) return null;
  const [, sign, w, d, h, m, s] = match;
  const total = (+(w ?? 0) * 7 + +(d ?? 0)) * DAY + +(h ?? 0) * 3_600_000 + +(m ?? 0) * 60_000 + +(s ?? 0) * 1000;
  return sign === "-" ? -total : total;
}

function rule(value: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of value.split(";")) {
    const eq = part.indexOf("=");
    if (eq > 0) out[part.slice(0, eq).toUpperCase()] = part.slice(eq + 1).toUpperCase();
  }
  return out;
}

/** Parses iCalendar text. Times without a zone are read in `fallbackZone`. */
export function parseICS(text: string, fallbackZone: string): ParsedCalendar {
  const lines = contentLines(text);
  if (!lines.some((line) => line.name === "BEGIN" && line.value.trim().toUpperCase() === "VCALENDAR")) throw new Error("This is not calendar data");
  const calendarZone = validZone(lines.find((line) => line.name === "X-WR-TIMEZONE")?.value.trim()) ?? fallbackZone;
  const name = lines.find((line) => line.name === "X-WR-CALNAME")?.value;
  const entries: RawEntry[] = [];
  let current: Line[] | null = null;
  let nested = 0;
  for (const line of lines) {
    if (line.name === "BEGIN") {
      const what = line.value.trim().toUpperCase();
      if (what === "VEVENT" && !current) current = [];
      else if (current) nested++;
      continue;
    }
    if (line.name === "END") {
      const what = line.value.trim().toUpperCase();
      if (current && nested > 0) nested--;
      else if (current && what === "VEVENT") {
        const entry = entryFrom(current, calendarZone);
        if (entry) entries.push(entry);
        current = null;
      }
      continue;
    }
    // Reminders and other blocks inside an event are not part of the event itself.
    if (current && nested === 0) current.push(line);
  }
  return { name: name ? unescapeText(name).trim() || null : null, zone: calendarZone, entries };
}

function entryFrom(lines: Line[], zone: string): RawEntry | null {
  const first = (name: string) => lines.find((line) => line.name === name);
  const startLine = first("DTSTART");
  const uid = first("UID")?.value.trim();
  if (!startLine || !uid) return null;
  const start = stamp(startLine.value, startLine.params, zone);
  if (!start) return null;
  let end: number | null = null;
  const endLine = first("DTEND");
  if (endLine) {
    const parsed = stamp(endLine.value, endLine.params, zone);
    if (parsed) end = parsed.zone && start.zone && parsed.zone !== start.zone ? toWall(fromWall(parsed.wall, parsed.zone), start.zone) : parsed.wall;
  } else {
    const length = first("DURATION") ? durationMs(first("DURATION")!.value) : null;
    if (length && length > 0) end = start.wall + length;
  }
  const exdates: number[] = [];
  for (const line of lines.filter((item) => item.name === "EXDATE")) {
    for (const value of line.value.split(",")) {
      const parsed = stamp(value, line.params, zone);
      if (!parsed) continue;
      exdates.push(parsed.zone && start.zone && parsed.zone !== start.zone ? toWall(fromWall(parsed.wall, parsed.zone), start.zone) : parsed.wall);
    }
  }
  let recurrenceId: number | null = null;
  const idLine = first("RECURRENCE-ID");
  if (idLine) {
    const parsed = stamp(idLine.value, idLine.params, zone);
    if (parsed) recurrenceId = parsed.zone && start.zone && parsed.zone !== start.zone ? toWall(fromWall(parsed.wall, parsed.zone), start.zone) : parsed.wall;
  }
  const ruleLine = first("RRULE");
  const modified = first("LAST-MODIFIED")?.value.trim() ?? first("DTSTAMP")?.value.trim() ?? null;
  return {
    uid,
    title: unescapeText(first("SUMMARY")?.value ?? "").trim(),
    description: plainText(unescapeText(first("DESCRIPTION")?.value ?? "")),
    location: unescapeText(first("LOCATION")?.value ?? "").trim() || null,
    allDay: start.allDay,
    start: start.wall,
    end,
    zone: start.zone,
    rrule: ruleLine ? rule(ruleLine.value) : null,
    exdates,
    recurrenceId,
    cancelled: (first("STATUS")?.value ?? "").trim().toUpperCase() === "CANCELLED",
    updated: modified,
    url: first("URL")?.value.trim() || null,
  };
}

// ---- Google Calendar API items -----------------------------------------------------

interface GoogleTime {
  date?: string;
  dateTime?: string;
  timeZone?: string;
}
export interface GoogleItem {
  id: string;
  status?: string;
  summary?: string;
  description?: string;
  location?: string;
  htmlLink?: string;
  updated?: string;
  start?: GoogleTime;
  end?: GoogleTime;
  recurrence?: string[];
  recurringEventId?: string;
  originalStartTime?: GoogleTime;
  extendedProperties?: { private?: Record<string, string> };
}

function googleStamp(time: GoogleTime | undefined, zone: string): Stamp | null {
  if (!time) return null;
  if (time.date) {
    const [y, m, d] = time.date.split("-").map(Number);
    return { allDay: true, wall: Date.UTC(y, m - 1, d), zone: null };
  }
  if (!time.dateTime) return null;
  const instant = Date.parse(time.dateTime);
  if (Number.isNaN(instant)) return null;
  const inZone = validZone(time.timeZone) ?? zone;
  return { allDay: false, wall: toWall(instant, inZone), zone: inZone };
}

/** Turns items from the Google Calendar API (asked for without expanding repeats) into raw entries. */
export function fromGoogleItems(items: GoogleItem[], calendarZone: string): RawEntry[] {
  const out: RawEntry[] = [];
  for (const item of items) {
    const cancelled = item.status === "cancelled";
    const start = googleStamp(item.start ?? item.originalStartTime, calendarZone);
    if (!start) continue;
    const zone = start.zone ?? calendarZone;
    const convert = (time: GoogleTime | undefined): number | null => {
      const parsed = googleStamp(time, zone);
      if (!parsed) return null;
      return parsed.zone && start.zone && parsed.zone !== start.zone ? toWall(fromWall(parsed.wall, parsed.zone), start.zone) : parsed.wall;
    };
    let rrule: Record<string, string> | null = null;
    const exdates: number[] = [];
    for (const line of item.recurrence ?? []) {
      const [head, ...rest] = line.split(":");
      const value = rest.join(":");
      const [name, ...params] = head.split(";");
      if (name.toUpperCase() === "RRULE") rrule = rule(value);
      if (name.toUpperCase() === "EXDATE") {
        const map: Record<string, string> = {};
        for (const param of params) {
          const eq = param.indexOf("=");
          if (eq > 0) map[param.slice(0, eq).toUpperCase()] = param.slice(eq + 1);
        }
        for (const piece of value.split(",")) {
          const parsed = stamp(piece, map, zone);
          if (parsed) exdates.push(parsed.zone && start.zone && parsed.zone !== start.zone ? toWall(fromWall(parsed.wall, parsed.zone), start.zone) : parsed.wall);
        }
      }
    }
    out.push({
      uid: item.recurringEventId ?? item.id,
      title: (item.summary ?? "").trim(),
      description: plainText(item.description),
      location: item.location?.trim() || null,
      allDay: start.allDay,
      start: start.wall,
      end: convert(item.end),
      zone: start.zone,
      rrule,
      exdates,
      recurrenceId: item.recurringEventId ? convert(item.originalStartTime) : null,
      cancelled,
      updated: item.updated ?? null,
      url: item.htmlLink ?? null,
    });
  }
  return out;
}

// ---- Repeats -----------------------------------------------------------------------

const WEEKDAYS = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];

function ruleUntil(value: string | undefined, entry: RawEntry): number | null {
  if (!value) return null;
  const parsed = stamp(value, {}, entry.zone ?? "UTC");
  if (!parsed) return null;
  if (parsed.allDay) return parsed.wall + DAY - 1;
  // An UNTIL written in UTC is compared against wall-clock starts in the entry's own zone.
  return parsed.zone === "UTC" && entry.zone && entry.zone !== "UTC" ? toWall(parsed.wall, entry.zone) : parsed.wall;
}

/** The wall-clock starts of a repeating entry that fall before `to`. */
function occurrences(entry: RawEntry, to: number): number[] {
  const r = entry.rrule!;
  const freq = r.FREQ as Frequency;
  if (!["DAILY", "WEEKLY", "MONTHLY", "YEARLY"].includes(freq)) return [entry.start];
  const interval = Math.max(1, Number(r.INTERVAL) || 1);
  const count = r.COUNT ? Number(r.COUNT) : Infinity;
  const until = ruleUntil(r.UNTIL, entry) ?? Infinity;
  const limit = Math.min(to, until);
  const startDate = new Date(entry.start);
  const timeOfDay = entry.start - Date.UTC(startDate.getUTCFullYear(), startDate.getUTCMonth(), startDate.getUTCDate());
  const byDay = r.BYDAY ? r.BYDAY.split(",").map((item) => item.trim()) : [];
  const out: number[] = [];
  const push = (wall: number) => {
    if (wall < entry.start) return true;
    if (wall > limit || out.length >= count) return false;
    out.push(wall);
    return out.length < count;
  };
  const at = (y: number, m: number, d: number) => Date.UTC(y, m, d) + timeOfDay;
  let guard = 0;

  if (freq === "DAILY") {
    const allowed = byDay.length ? new Set(byDay.map((item) => WEEKDAYS.indexOf(item.slice(-2)))) : null;
    for (let wall = entry.start; guard++ < 4000; wall += interval * DAY) {
      if (wall > limit) break;
      if (allowed && !allowed.has(new Date(wall).getUTCDay())) continue;
      if (!push(wall)) break;
    }
  } else if (freq === "WEEKLY") {
    const days = (byDay.length ? byDay.map((item) => WEEKDAYS.indexOf(item.slice(-2))) : [startDate.getUTCDay()]).filter((day) => day >= 0);
    const weekStart = Math.max(0, WEEKDAYS.indexOf(r.WKST ?? "MO"));
    // The first day of the week that holds the first occurrence.
    const base = Date.UTC(startDate.getUTCFullYear(), startDate.getUTCMonth(), startDate.getUTCDate()) - ((startDate.getUTCDay() - weekStart + 7) % 7) * DAY;
    outer: for (let week = base; guard++ < 2000; week += interval * 7 * DAY) {
      if (week > limit) break;
      const inWeek = days.map((day) => week + ((day - weekStart + 7) % 7) * DAY + timeOfDay).sort((a, b) => a - b);
      for (const wall of inWeek) {
        if (wall > limit) break outer;
        if (!push(wall)) break outer;
      }
    }
  } else if (freq === "MONTHLY") {
    const monthDays = r.BYMONTHDAY ? r.BYMONTHDAY.split(",").map(Number).filter((n) => n) : [];
    for (let i = 0; guard++ < 1200; i += interval) {
      const first = new Date(Date.UTC(startDate.getUTCFullYear(), startDate.getUTCMonth() + i, 1));
      if (first.getTime() > limit) break;
      const y = first.getUTCFullYear();
      const m = first.getUTCMonth();
      const daysInMonth = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
      let dates: number[] = [];
      if (byDay.length) {
        // "2TU" is the second Tuesday, "-1FR" the last Friday, "MO" every Monday.
        for (const item of byDay) {
          const weekday = WEEKDAYS.indexOf(item.slice(-2));
          const ordinal = Number(item.slice(0, -2)) || 0;
          const matching: number[] = [];
          for (let d = 1; d <= daysInMonth; d++) if (new Date(Date.UTC(y, m, d)).getUTCDay() === weekday) matching.push(d);
          if (!ordinal) dates.push(...matching);
          else if (ordinal > 0 && matching[ordinal - 1]) dates.push(matching[ordinal - 1]);
          else if (ordinal < 0 && matching[matching.length + ordinal]) dates.push(matching[matching.length + ordinal]);
        }
        if (r.BYSETPOS) {
          const sorted = [...new Set(dates)].sort((a, b) => a - b);
          const position = Number(r.BYSETPOS);
          const picked = position > 0 ? sorted[position - 1] : sorted[sorted.length + position];
          dates = picked ? [picked] : [];
        }
      } else if (monthDays.length) {
        dates = monthDays.map((d) => (d > 0 ? d : daysInMonth + d + 1)).filter((d) => d >= 1 && d <= daysInMonth);
      } else if (startDate.getUTCDate() <= daysInMonth) {
        dates = [startDate.getUTCDate()];
      }
      let stop = false;
      for (const d of [...new Set(dates)].sort((a, b) => a - b)) {
        const wall = at(y, m, d);
        if (wall > limit) {
          stop = true;
          break;
        }
        if (!push(wall)) {
          stop = true;
          break;
        }
      }
      if (stop) break;
    }
  } else {
    const months = r.BYMONTH ? r.BYMONTH.split(",").map((n) => Number(n) - 1) : [startDate.getUTCMonth()];
    const day = r.BYMONTHDAY ? Number(r.BYMONTHDAY.split(",")[0]) : startDate.getUTCDate();
    outer: for (let i = 0; guard++ < 200; i += interval) {
      const y = startDate.getUTCFullYear() + i;
      if (Date.UTC(y, 0, 1) > limit) break;
      for (const m of [...months].sort((a, b) => a - b)) {
        // 29 February only exists in leap years.
        if (day > new Date(Date.UTC(y, m + 1, 0)).getUTCDate()) continue;
        const wall = at(y, m, day);
        if (wall > limit) break outer;
        if (!push(wall)) break outer;
      }
    }
  }
  return out;
}

function shape(entry: RawEntry, start: number, id: string, zone: string, frequency: Frequency | null, extra?: Partial<RawEntry>): CalendarEntry | null {
  const source = { ...entry, ...extra };
  const length = entry.end !== null && entry.end > entry.start ? entry.end - entry.start : 0;
  const end = extra?.end !== undefined ? extra.end : length ? start + length : null;
  if (source.allDay) {
    // An all-day entry ends on the day after its last day.
    const last = end !== null && end - DAY > start ? end - DAY : start;
    return { id, seriesId: entry.uid, title: source.title, description: source.description, location: source.location, startsOn: ymd(start), endsOn: last > start ? ymd(last) : null, timeText: null, frequency, updated: source.updated, url: source.url };
  }
  const from = toWall(fromWall(start, source.zone ?? zone), zone);
  const until = end !== null && end > start ? toWall(fromWall(end, source.zone ?? zone), zone) : null;
  // An entry that ends at midnight belongs to the day it started on.
  const lastDay = until !== null ? ymd(until - 60_000) : ymd(from);
  return {
    id,
    seriesId: entry.uid,
    title: source.title,
    description: source.description,
    location: source.location,
    startsOn: ymd(from),
    endsOn: lastDay > ymd(from) ? lastDay : null,
    timeText: until !== null ? `${hm(from)}–${hm(until)}` : hm(from),
    frequency,
    updated: source.updated,
    url: source.url,
  };
}

/**
 * Every occurrence that starts inside the window, in the wanted time zone. `from` and `to` are
 * dates (YYYY-MM-DD). Cancelled entries and removed occurrences are left out.
 */
export function expandEntries(entries: RawEntry[], window: { from: string; to: string }, zone: string): CalendarEntry[] {
  const fromWallClock = Date.parse(`${window.from}T00:00:00Z`);
  const toWallClock = Date.parse(`${window.to}T23:59:59Z`);
  const changed = new Map<string, RawEntry>();
  for (const entry of entries) if (entry.recurrenceId !== null) changed.set(`${entry.uid}|${entry.recurrenceId}`, entry);
  const out: CalendarEntry[] = [];
  const inWindow = (item: CalendarEntry) => item.startsOn <= window.to && (item.endsOn ?? item.startsOn) >= window.from;
  for (const entry of entries) {
    if (entry.recurrenceId !== null) continue;
    if (!entry.rrule) {
      if (entry.cancelled) continue;
      const item = shape(entry, entry.start, entry.uid, zone, null);
      if (item && inWindow(item)) out.push(item);
      continue;
    }
    const frequency = (["DAILY", "WEEKLY", "MONTHLY", "YEARLY"].includes(entry.rrule.FREQ) ? entry.rrule.FREQ : null) as Frequency | null;
    if (entry.cancelled) continue;
    const skip = new Set(entry.exdates);
    // A day's slack on each side covers entries whose zone differs from the wanted one.
    for (const start of occurrences(entry, toWallClock + DAY)) {
      if (start < fromWallClock - 32 * DAY) continue;
      if (skip.has(start)) continue;
      const stampId = entry.allDay ? ymd(start).replace(/-/g, "") : `${ymd(start).replace(/-/g, "")}T${hm(start).replace(":", "")}`;
      const id = `${entry.uid}_${stampId}`;
      const override = changed.get(`${entry.uid}|${start}`);
      if (override?.cancelled) continue;
      const item = override
        ? shape(entry, override.start, id, zone, frequency, { title: override.title || entry.title, description: override.description ?? entry.description, location: override.location ?? entry.location, end: override.end, allDay: override.allDay, zone: override.zone, updated: override.updated, url: override.url ?? entry.url })
        : shape(entry, start, id, zone, frequency);
      if (item && inWindow(item)) out.push(item);
    }
  }
  // Changed occurrences whose series is not in the data (the API can return them alone).
  const seriesSeen = new Set(entries.filter((entry) => entry.recurrenceId === null).map((entry) => entry.uid));
  for (const entry of entries) {
    if (entry.recurrenceId === null || entry.cancelled || seriesSeen.has(entry.uid)) continue;
    const stampId = entry.allDay ? ymd(entry.recurrenceId).replace(/-/g, "") : `${ymd(entry.recurrenceId).replace(/-/g, "")}T${hm(entry.recurrenceId).replace(":", "")}`;
    const item = shape(entry, entry.start, `${entry.uid}_${stampId}`, zone, "WEEKLY");
    if (item && inWindow(item)) out.push(item);
  }
  return out.sort((a, b) => a.startsOn.localeCompare(b.startsOn) || (a.timeText ?? "").localeCompare(b.timeText ?? ""));
}
