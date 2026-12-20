// Real school calendars are kept for the people who run the school, not for an events list: a
// holiday is entered once per day, a date that concerns four programmes is entered four times,
// and timetable systems export half-day markers. This turns such entries into one event each.
// It depends only on the calendar reader's types.
import type { CalendarEntry } from "./ics";

export interface TidyEntry extends CalendarEntry {
  /** Who the entry is for, when the calendar says so (a programme, a year group). */
  audience: string | null;
}

const DAY = 86_400_000;
const dayNumber = (date: string) => Math.round(Date.parse(`${date}T00:00:00Z`) / DAY);
const dateOf = (day: number) => new Date(day * DAY).toISOString().slice(0, 10);
const isWeekend = (day: number) => {
  const weekday = new Date(day * DAY).getUTCDay();
  return weekday === 0 || weekday === 6;
};
const plainTitle = (title: string) =>
  title
    .toLowerCase()
    .normalize("NFKC")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

/** Lines that video-meeting tools add to an entry: links, dial-in numbers, PINs. */
const MEETING_LINE = /^(join with google meet|join zoom meeting|join microsoft teams meeting|or dial:|learn more about meet at|meeting id:|passcode:|pin:|one tap mobile|dial by your location)/i;
const ONLY_LINK = /^https?:\/\/\S+$/i;
/** A one-line description that only says who the entry is for, such as "Programme: Secondary". */
const AUDIENCE_TAG = /^(პროგრამა|programme|program|audience|for|year group|year groups|grades?|კლასები|კლასი|section)\s*:\s*(.{1,80})$/iu;
const NO_PLACE = /^(unknown location|tbc|tbd|tba|n\/a|none|-+|\.+)$/i;
const HALF_DAY_HOLIDAY = /^(am|pm)[\s_-]?holiday$/i;

function cleanOne(entry: CalendarEntry): TidyEntry {
  let description = entry.description;
  let audience: string | null = null;
  if (description) {
    // Everything after Google's invitation divider is joining instructions.
    description = description.split(/-::~:~::~/)[0];
    description = description
      .split("\n")
      .filter((line) => !MEETING_LINE.test(line.trim()) && !ONLY_LINK.test(line.trim()))
      .join("\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
    const tag = description.match(AUDIENCE_TAG);
    if (tag && !description.includes("\n")) {
      audience = tag[2].trim();
      description = "";
    }
  }
  const location = entry.location && !NO_PLACE.test(entry.location.trim()) ? entry.location.trim() : null;
  // An entry timed from midnight to midnight is an all-day entry.
  const timeText = entry.timeText && /^00:00–(23:59|00:00)$/.test(entry.timeText) ? null : entry.timeText;
  return { ...entry, title: entry.title.replace(/\s+/g, " ").trim(), description: description || null, location, timeText, audience };
}

const union = (values: (string | null)[], joiner: string): string | null => {
  const seen: string[] = [];
  for (const value of values) {
    for (const part of (value ?? "").split(joiner === ", " ? /,\s*/ : /\n/)) {
      const text = part.trim();
      if (text && !seen.some((item) => item.toLowerCase() === text.toLowerCase())) seen.push(text);
    }
  }
  return seen.length ? seen.join(joiner) : null;
};

const firstId = (entries: TidyEntry[]) => [...entries].sort((a, b) => a.startsOn.localeCompare(b.startsOn) || a.id.localeCompare(b.id))[0].id;

function combine(entries: TidyEntry[], patch: Partial<TidyEntry> = {}): TidyEntry {
  const first = entries[0];
  return {
    ...first,
    id: firstId(entries),
    description: union(entries.map((entry) => entry.description), "\n"),
    audience: union(entries.map((entry) => entry.audience), ", "),
    location: entries.find((entry) => entry.location)?.location ?? null,
    url: entries.find((entry) => entry.url)?.url ?? null,
    updated: entries.map((entry) => entry.updated ?? "").sort().at(-1) || null,
    ...patch,
  };
}

/** Timetable systems mark a day off as a morning marker plus an afternoon marker. */
function pairHalfDays(entries: TidyEntry[]): TidyEntry[] {
  const halves = new Map<string, TidyEntry[]>();
  const rest: TidyEntry[] = [];
  for (const entry of entries) {
    if (HALF_DAY_HOLIDAY.test(entry.title) && !entry.endsOn) {
      const list = halves.get(entry.startsOn) ?? [];
      list.push(entry);
      halves.set(entry.startsOn, list);
    } else rest.push(entry);
  }
  for (const list of halves.values()) {
    const morning = list.some((entry) => /^am/i.test(entry.title));
    const afternoon = list.some((entry) => /^pm/i.test(entry.title));
    if (morning && afternoon) rest.push(combine(list, { title: "School holiday", timeText: null }));
    else rest.push(combine(list, { title: morning ? "School holiday (morning)" : "School holiday (afternoon)" }));
  }
  return rest;
}

/** The same thing entered several times for the same day and time: once per programme or year group. */
function mergeRepeats(entries: TidyEntry[]): TidyEntry[] {
  const groups = new Map<string, TidyEntry[]>();
  for (const entry of entries) {
    const key = `${plainTitle(entry.title)}|${entry.startsOn}|${entry.endsOn ?? ""}|${entry.timeText ?? ""}`;
    const list = groups.get(key) ?? [];
    list.push(entry);
    groups.set(key, list);
  }
  return [...groups.values()].map((list) => (list.length === 1 ? list[0] : combine(list)));
}

/** The same thing entered day after day (a break, an exam period) becomes one entry with a range. */
function joinRuns(entries: TidyEntry[]): TidyEntry[] {
  const groups = new Map<string, TidyEntry[]>();
  for (const entry of entries) {
    const key = `${plainTitle(entry.title)}|${entry.timeText ?? ""}`;
    const list = groups.get(key) ?? [];
    list.push(entry);
    groups.set(key, list);
  }
  const out: TidyEntry[] = [];
  for (const list of groups.values()) {
    list.sort((a, b) => a.startsOn.localeCompare(b.startsOn) || a.id.localeCompare(b.id));
    let run: TidyEntry[] = [];
    let runEnd = 0;
    const close = () => {
      if (!run.length) return;
      const start = run[0].startsOn;
      const end = dateOf(runEnd);
      out.push(run.length === 1 ? run[0] : combine(run, { startsOn: start, endsOn: end > start ? end : null }));
      run = [];
    };
    for (const entry of list) {
      const start = dayNumber(entry.startsOn);
      const end = dayNumber(entry.endsOn ?? entry.startsOn);
      if (run.length) {
        // The next day, or the next school day when only a weekend lies between.
        let touches = start <= runEnd + 1;
        if (!touches && start - runEnd <= 3) {
          touches = true;
          for (let day = runEnd + 1; day < start; day++) if (!isWeekend(day)) touches = false;
        }
        if (!touches) close();
      }
      run.push(entry);
      runEnd = Math.max(runEnd, end);
      if (run.length === 1) runEnd = end;
    }
    close();
  }
  return out;
}

/** Cleans calendar entries and merges the ones that are really one event. */
export function tidyEntries(entries: CalendarEntry[]): TidyEntry[] {
  const cleaned = entries.map(cleanOne).filter((entry) => entry.title);
  return joinRuns(mergeRepeats(pairHalfDays(cleaned))).sort((a, b) => a.startsOn.localeCompare(b.startsOn) || (a.timeText ?? "").localeCompare(b.timeText ?? "") || a.title.localeCompare(b.title));
}
