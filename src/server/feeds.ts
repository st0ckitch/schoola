// Fetches events by itself from the places a school already keeps them: Google Calendars,
// calendar links, and newsletters or pages that list what is coming up. Each place is a "source"
// that belongs to one school and is read again on a schedule.
import crypto from "node:crypto";
import type { EventItem, EventSource, EventSourceKind, Job, School, User } from "@/lib/types";
import { plural } from "@/lib/format";
import { logActivity } from "./activity";
import { type ListedEvent, type SortedEntry, readListedEvents, sortCalendarEntries } from "./ai/understand";
import { CalendarError, call as calendarCall } from "./calendar";
import { all, find, get, insert, list, remove, run, update } from "./db";
import * as drive from "./drive";
import { type CalendarEntry, type GoogleItem, expandEntries, fromGoogleItems, parseICS, validZone } from "./ics";
import { type JobContext, describeError, startJob } from "./jobs";
import { RemoteError, fetchRemote, pageText } from "./remote";
import { decrypt, encrypt, getSettings, providerStatus } from "./settings";
import { tidyEntries } from "./tidy";
import { addDays, clip, now, todayIn, uid } from "./util";

/** How far back and ahead events are fetched, in days. */
const BACK = 30;
const AHEAD = 400;
/** Entries are read from further back than they are kept, so that a break entered day by day keeps its first day (and so its identity) while it lasts. */
const RUN_BACK = 150;
/** Minutes between automatic fetches. Newsletters change rarely and cost a Claude call to read. */
const EVERY: Record<EventSourceKind, number> = { ical: 30, google: 30, page: 360 };
const MB = 1_048_576;

export class SourceError extends Error {}

/** How much work has been done on an event: its photos, ideas, posts and briefs. */
const USED_SQL =
  "SELECT (SELECT COUNT(*) FROM media WHERE event_id = ? AND removed = 0) + (SELECT COUNT(*) FROM ideas WHERE event_id = ?) + (SELECT COUNT(*) FROM posts WHERE event_id = ?) + (SELECT COUNT(*) FROM briefs WHERE event_id = ?) AS n";

interface SourceRow {
  id: string;
  school_id: string;
  kind: EventSourceKind;
  name: string;
  origin: string | null;
  address: string | null;
  calendar_id: string | null;
  options: { skipRoutine?: boolean; sort?: boolean; keepInternal?: boolean };
  enabled: boolean;
  last_run_at: string | null;
  last_status: "ok" | "error" | null;
  last_error: string | null;
  last_mark: string | null;
  stats: EventSource["stats"];
  created_at: string;
}

interface EventRow extends EventItem {
  external_id: string | null;
}

/** One event as a source reports it. */
interface Incoming {
  externalId: string;
  title: string;
  startsOn: string;
  endsOn: string | null;
  timeText: string | null;
  location: string | null;
  description: string | null;
  audience?: string | null;
  url: string | null;
}

export interface FetchResult {
  found: number;
  added: number;
  updated: number;
  removed: number;
  left_out: number;
  /** True when a newsletter page had nothing newer than last time. */
  unchanged?: boolean;
  note?: string;
}

const sha = (text: string) => crypto.createHash("sha1").update(text).digest("hex");
const plain = (title: string) =>
  title
    .toLowerCase()
    .normalize("NFKC")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
const entities = (text: string) => text.replace(/&amp;/g, "&").replace(/&#0?38;/g, "&").replace(/&quot;/g, '"');

// ---- Listing ------------------------------------------------------------------------

function present(row: SourceRow): EventSource {
  return {
    id: row.id,
    school_id: row.school_id,
    kind: row.kind,
    name: row.name,
    origin: row.origin,
    enabled: row.enabled,
    options: { skipRoutine: row.options?.skipRoutine !== false, sort: row.options?.sort !== false, keepInternal: row.options?.keepInternal === true },
    last_run_at: row.last_run_at,
    last_status: row.last_status,
    last_error: row.last_error,
    stats: row.stats ?? {},
    events: get<{ n: number }>("SELECT COUNT(*) AS n FROM events WHERE import_source_id = ? AND archived = 0", row.id)?.n ?? 0,
    deleted: get<{ n: number }>("SELECT COUNT(*) AS n FROM event_source_skips WHERE source_id = ? AND reason = 'deleted'", row.id)?.n ?? 0,
    internal: get<{ n: number }>("SELECT COUNT(*) AS n FROM event_source_skips WHERE source_id = ? AND reason = 'internal'", row.id)?.n ?? 0,
    created_at: row.created_at,
  };
}

const rows = (where = "", ...params: unknown[]) => list<SourceRow>("event_sources", `SELECT * FROM event_sources ${where} ORDER BY created_at`, ...params);

export function listSources(schoolId?: string | null): EventSource[] {
  return (schoolId ? rows("WHERE school_id = ?", schoolId) : rows()).map(present);
}

export function sourceById(id: string): EventSource | null {
  const row = find<SourceRow>("event_sources", id);
  return row ? present(row) : null;
}

// ---- Working out what a pasted address is --------------------------------------------

const CALENDAR_ID = /^[^\s@/]+@[\w.-]+\.[a-z]{2,}$/i;
// Where Google serves a public calendar as iCal data. (Development points this at a stand-in.)
const GOOGLE_CALENDAR = process.env.SCHOLA_GCAL_PUBLIC_BASE || "https://calendar.google.com";
const googlePublicFeed = (calendarId: string) => `${GOOGLE_CALENDAR}/calendar/ical/${encodeURIComponent(calendarId)}/public/basic.ics`;

interface Resolved {
  feed: string;
  origin: string;
}

/**
 * Accepts what people actually have to hand: an iCal address (Google's "secret address" or a
 * public one), a link to a Google Calendar, a calendar's ID, or the address of a web page that
 * shows a calendar. Returns the address the events can be read from.
 */
export async function resolveCalendarAddress(input: string): Promise<Resolved> {
  let text = input.trim();
  if (!text) throw new SourceError("Paste the calendar's address first.");
  if (/^webcal:\/\//i.test(text)) text = `https://${text.slice(9)}`;
  if (!/^https?:\/\//i.test(text)) {
    if (CALENDAR_ID.test(text)) return { feed: googlePublicFeed(text), origin: "Google Calendar, public address" };
    text = `https://${text}`;
  }
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    throw new SourceError("That does not look like a web address.");
  }
  const where = `${url.hostname.replace(/^www\./, "")}${url.pathname === "/" ? "" : decodeURI(url.pathname).replace(/\/$/, "")}`;
  if (/(^|\.)calendar\.google\.com$/i.test(url.hostname) || (/(^|\.)google\.com$/i.test(url.hostname) && url.pathname.startsWith("/calendar"))) {
    if (/\/ical\/.+\.ics$/i.test(url.pathname)) return { feed: url.toString(), origin: url.pathname.includes("/private-") ? "Google Calendar, secret address" : "Google Calendar, public address" };
    const fromLink = url.searchParams.get("src") ?? url.searchParams.get("cid");
    if (fromLink) {
      // Links from "Add calendar" carry the calendar's ID in base64.
      const decoded = CALENDAR_ID.test(fromLink) ? fromLink : Buffer.from(fromLink, "base64").toString("utf8");
      if (CALENDAR_ID.test(decoded)) return { feed: googlePublicFeed(decoded), origin: "Google Calendar, public address" };
    }
    throw new SourceError("That Google Calendar link does not say which calendar it is. In Google Calendar, open the calendar's “Settings and sharing”, go to “Integrate calendar” and copy the “Secret address in iCal format”.");
  }
  let fetched;
  try {
    fetched = await fetchRemote(url.toString(), { maxBytes: 20 * MB, accept: "text/calendar, text/html;q=0.9, */*;q=0.5" });
  } catch (error) {
    throw new SourceError(describeError(error));
  }
  // A calendar address can itself be a secret, so only the site's name is shown for it.
  if (fetched.contentType.includes("text/calendar") || /BEGIN:VCALENDAR/i.test(fetched.body.subarray(0, 400).toString("utf8"))) return { feed: fetched.url, origin: `${url.hostname.replace(/^www\./, "")}, calendar address` };
  const html = fetched.body.toString("utf8");
  const embedded = html.match(/calendar\.google\.com\/calendar\/(?:u\/\d+\/)?embed\?[^"'\s<>]+/i);
  if (embedded) {
    const calendarId = new URL(`https://${entities(embedded[0])}`).searchParams.get("src");
    if (calendarId) return { feed: googlePublicFeed(calendarId), origin: `${where} (a Google Calendar shown on that page)` };
  }
  const linked = html.match(/href=["']((?:webcal:|https?:)?[^"']+\.ics(?:\?[^"']*)?)["']/i) ?? html.match(/href=["'](webcal:[^"']+)["']/i);
  if (linked) {
    const address = entities(linked[1]).replace(/^webcal:/i, "https:");
    return { feed: new URL(address, fetched.url).toString(), origin: `${where} (a calendar linked on that page)` };
  }
  throw new SourceError("No calendar was found at that address. If it is a newsletter or a page that lists events as text, add it as “Newsletter or web page” instead.");
}

// ---- Reading each kind of source ------------------------------------------------------

interface Collected {
  incoming: Incoming[];
  routine: number;
  /** Entries left out as routines; events made from them earlier are taken out again. */
  routineIds?: string[];
  calendarName?: string | null;
  mark?: string | null;
  unchanged?: boolean;
  note?: string;
}

function fetchWindow() {
  const today = todayIn(getSettings().timezone);
  return { today, from: addDays(today, -BACK), to: addDays(today, AHEAD), readFrom: addDays(today, -RUN_BACK) };
}

const externalId = (id: string) => id.replace(/@google\.com(?=$|_)/, "");

function fromEntries(entries: CalendarEntry[], skipRoutine: boolean): { incoming: Incoming[]; routine: number; routineIds: string[] } {
  const { from } = fetchWindow();
  const routineIds: string[] = [];
  const occasions: CalendarEntry[] = [];
  for (const entry of entries) {
    if (!entry.title) continue;
    // Entries that repeat every day or week are routines (meetings, clubs), not occasions.
    if (skipRoutine && (entry.frequency === "DAILY" || entry.frequency === "WEEKLY")) {
      if ((entry.endsOn ?? entry.startsOn) >= from) routineIds.push(externalId(entry.id));
      continue;
    }
    occasions.push(entry);
  }
  // A break entered once per day, or a date entered once per programme, becomes one event.
  const incoming = tidyEntries(occasions)
    .filter((entry) => (entry.endsOn ?? entry.startsOn) >= from)
    .map((entry) => ({ externalId: externalId(entry.id), title: entry.title, startsOn: entry.startsOn, endsOn: entry.endsOn, timeText: entry.timeText, location: entry.location, description: entry.description, audience: entry.audience, url: entry.url }));
  return { incoming, routine: routineIds.length, routineIds };
}

async function readCalendarLink(row: SourceRow): Promise<Collected> {
  const address = row.address ? decrypt(row.address) : null;
  if (!address) throw new SourceError("The calendar's address is missing. Remove this source and add it again.");
  const zone = getSettings().timezone;
  let fetched;
  try {
    fetched = await fetchRemote(address, { maxBytes: 25 * MB, accept: "text/calendar, */*;q=0.5" });
  } catch (error) {
    if (error instanceof RemoteError && error.status === 404 && address.startsWith(GOOGLE_CALENDAR) && address.includes("/public/")) {
      throw new SourceError("Google says this calendar is not public. In Google Calendar, open its “Settings and sharing” → “Integrate calendar” and paste the “Secret address in iCal format” instead, or connect Google and choose the calendar by name.");
    }
    throw error;
  }
  let calendar;
  try {
    calendar = parseICS(fetched.body.toString("utf8"), zone);
  } catch {
    throw new SourceError("That address did not return calendar data.");
  }
  const { readFrom, to } = fetchWindow();
  return { ...fromEntries(expandEntries(calendar.entries, { from: readFrom, to }, zone), row.options?.skipRoutine !== false), calendarName: calendar.name };
}

async function readGoogleCalendar(row: SourceRow): Promise<Collected> {
  if (!drive.driveConfigured() || !drive.calendarGranted()) throw new SourceError("Google is not connected with access to Calendar. Connect it in Settings → Google Drive.");
  if (!row.calendar_id) throw new SourceError("The calendar is missing. Remove this source and add it again.");
  const zone = getSettings().timezone;
  const { readFrom: from, to } = fetchWindow();
  const items: GoogleItem[] = [];
  let calendarZone = zone;
  let pageToken: string | undefined;
  try {
    do {
      const query = new URLSearchParams({ singleEvents: "false", showDeleted: "false", maxResults: "2500", timeMin: `${from}T00:00:00Z`, timeMax: `${to}T23:59:59Z`, ...(pageToken ? { pageToken } : {}) });
      const body = (await (await calendarCall(`/calendars/${encodeURIComponent(row.calendar_id)}/events?${query}`)).json()) as { items?: GoogleItem[]; nextPageToken?: string; timeZone?: string };
      calendarZone = validZone(body.timeZone) ?? calendarZone;
      items.push(...(body.items ?? []));
      pageToken = body.nextPageToken;
    } while (pageToken && items.length < 10_000);
  } catch (error) {
    if (error instanceof CalendarError && (error.status === 403 || error.status === 404)) {
      throw new SourceError(`${drive.driveIdentity() ?? "The connected Google account"} cannot read that calendar. In Google Calendar, share it with that address (“See all event details” is enough).`);
    }
    throw error;
  }
  // Entries the platform put into the calendar itself are not brought back in.
  const foreign = items.filter((item) => !item.extendedProperties?.private?.scholaEvent);
  return fromEntries(expandEntries(fromGoogleItems(foreign, calendarZone), { from, to }, zone), row.options?.skipRoutine !== false);
}

/** The date a file's name carries, for choosing the newest of several newsletters. */
function dateInName(address: string): string | null {
  const name = decodeURIComponent(address.split("/").pop() ?? "");
  let match = name.match(/(\d{1,2})[.\-_](\d{1,2})[.\-_](20\d{2})/);
  if (match) return `${match[3]}-${match[2].padStart(2, "0")}-${match[1].padStart(2, "0")}`;
  match = name.match(/(20\d{2})[.\-_](\d{1,2})[.\-_](\d{1,2})/);
  if (match) return `${match[1]}-${match[2].padStart(2, "0")}-${match[3].padStart(2, "0")}`;
  const months = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
  match = name.toLowerCase().match(new RegExp(`(${months.join("|")})[^a-z0-9]*(20\\d{2})`));
  if (match) return `${match[2]}-${String(months.indexOf(match[1]) + 1).padStart(2, "0")}-01`;
  return null;
}

function listedToIncoming(events: ListedEvent[], url: string | null): Incoming[] {
  return events.map((event) => ({
    externalId: sha(`${plain(event.title)}|${event.starts_on}|${plain(event.audience ?? "")}`).slice(0, 24),
    title: event.title,
    startsOn: event.starts_on,
    endsOn: event.ends_on,
    timeText: event.time_text?.trim() || null,
    location: event.location?.trim() || null,
    description: null,
    audience: event.audience?.trim() || null,
    url,
  }));
}

function needClaude() {
  if (!providerStatus().claude.set) throw new SourceError("Claude is not connected, and it is Claude that reads newsletters. Add its key in Settings → AI models.");
}

async function readPage(row: SourceRow, school: School): Promise<Collected> {
  const address = row.address ? decrypt(row.address) : null;
  if (!address) throw new SourceError("The page's address is missing. Remove this source and add it again.");
  const fetched = await fetchRemote(address, { maxBytes: 30 * MB });
  const isPdf = (data: Buffer, type: string) => type.includes("pdf") || data.subarray(0, 5).toString("latin1") === "%PDF-";
  let pdf: Buffer | undefined;
  let text: string | undefined;
  let label = row.name;
  let url = fetched.url;
  let mark: string;
  if (isPdf(fetched.body, fetched.contentType)) {
    pdf = fetched.body;
    mark = sha(fetched.body.toString("latin1"));
  } else {
    const html = fetched.body.toString("utf8");
    const files = [...new Set([...html.matchAll(/href=["']([^"']+\.pdf(?:\?[^"']*)?)["']/gi)].map((match) => new URL(entities(match[1]), fetched.url).toString()))];
    if (files.length) {
      // A page that lists newsletters: read the newest one. Dated names decide; otherwise the first on the page.
      const dated = files.map((file) => ({ file, date: dateInName(file) })).filter((item) => item.date);
      const newest = dated.length === files.length ? dated.sort((a, b) => b.date!.localeCompare(a.date!))[0].file : files[0];
      mark = newest;
      if (mark === row.last_mark) return { incoming: [], routine: 0, unchanged: true, mark };
      const file = await fetchRemote(newest, { maxBytes: 30 * MB });
      if (!isPdf(file.body, file.contentType)) throw new SourceError("The newest file on that page could not be read as a PDF.");
      pdf = file.body;
      url = newest;
      label = decodeURIComponent(newest.split("/").pop() ?? row.name).replace(/\.pdf.*$/i, "").replace(/[-_]+/g, " ");
    } else {
      text = pageText(html);
      if (text.length < 40) throw new SourceError("That page has no readable text. If its content is a picture, upload a screenshot with “Read events from a file” instead.");
      mark = sha(text);
    }
  }
  if (mark === row.last_mark) return { incoming: [], routine: 0, unchanged: true, mark };
  needClaude();
  const read = await readListedEvents({ school, label, pdf, text });
  const { from, to } = fetchWindow();
  const inWindow = listedToIncoming(read.events, url).filter((event) => (event.endsOn ?? event.startsOn) >= from && event.startsOn <= to);
  const older = read.events.length - inWindow.length;
  return { incoming: inWindow, routine: 0, mark, note: older > 0 ? `“${label}” lists ${plural(older, "event")} outside the coming months${read.issued_on ? ` (it is dated ${read.issued_on})` : ""}; those were left out.` : read.events.length ? undefined : `No list of upcoming events was found in “${label}”.` };
}

// ---- Bringing the events in -----------------------------------------------------------

/**
 * Makes the workspace's events match what a source reports. Fields someone edited by hand are
 * kept, events someone deleted stay deleted, and an event that another source or a person already
 * added for the same day under the same name is not added twice.
 */
function bringIn(
  source: { id: string; school_id: string },
  incoming: Incoming[],
  options: { as: "calendar" | "newsletter"; removeMissing: boolean; routineIds?: string[]; judged?: Map<string, SortedEntry>; keepInternal?: boolean },
): Omit<FetchResult, "found"> & { internal: number } {
  const { today, to } = fetchWindow();
  const skipped = new Set(all<{ external_id: string }>("SELECT external_id FROM event_source_skips WHERE source_id = ?", source.id).map((row) => row.external_id));
  const existing = list<EventRow>("events", "SELECT * FROM events WHERE import_source_id = ?", source.id);
  const known = new Map(existing.map((event) => [event.external_id ?? "", event]));
  const elsewhere = new Set(
    all<{ title: string; starts_on: string }>("SELECT title, starts_on FROM events WHERE school_id = ? AND archived = 0 AND starts_on IS NOT NULL AND (import_source_id IS NULL OR import_source_id != ?)", source.school_id, source.id).map((event) => `${event.starts_on}|${plain(event.title)}`),
  );
  // Calendar entries the platform made itself (events added here and put into Google Calendar).
  const own = new Set(all<{ calendar_event_id: string }>("SELECT calendar_event_id FROM events WHERE calendar_event_id IS NOT NULL").map((row) => row.calendar_event_id));
  const seen = new Set<string>();
  let added = 0;
  let updated = 0;
  let removed = 0;
  let leftOut = 0;
  let internal = 0;
  for (const item of incoming) {
    seen.add(item.externalId);
    if (skipped.has(item.externalId) || own.has(item.externalId)) {
      leftOut++;
      continue;
    }
    const current = known.get(item.externalId);
    if (current) {
      const locked = new Set(current.locked ?? []);
      const patch: Record<string, unknown> = {};
      const set = (key: keyof EventItem, value: string | null) => {
        if (!locked.has(key) && ((current[key] as string | null) ?? null) !== (value ?? null)) patch[key] = value ?? null;
      };
      set("title", clip(item.title, 200));
      set("starts_on", item.startsOn);
      set("ends_on", item.endsOn);
      set("time_text", item.timeText);
      set("location", item.location);
      if (item.description !== null || options.as === "calendar") set("description", item.description);
      if (item.audience) set("audience", item.audience);
      // A new link to the same entry (a newer newsletter lists it again) is not a change to the event.
      const link = item.url && current.external_url !== item.url ? { external_url: item.url } : {};
      if (Object.keys(patch).length) {
        update("events", current.id, { ...patch, ...link, updated_at: now(), synced_at: now() });
        updated++;
      } else if (link.external_url) {
        update("events", current.id, link);
      }
      continue;
    }
    if (elsewhere.has(`${item.startsOn}|${plain(item.title)}`)) {
      leftOut++;
      continue;
    }
    const verdict = options.judged?.get(item.externalId);
    // What only staff need is remembered and left out, so it is not judged again next time.
    if (verdict?.kind === "internal" && !options.keepInternal) {
      run("INSERT OR IGNORE INTO event_source_skips (source_id, external_id, title, reason, created_at) VALUES (?, ?, ?, 'internal', ?)", source.id, item.externalId, item.title.slice(0, 200), now());
      internal++;
      continue;
    }
    insert("events", {
      id: uid("evt"),
      school_id: source.school_id,
      title: clip(item.title, 200),
      starts_on: item.startsOn,
      ends_on: item.endsOn,
      time_text: item.timeText,
      location: item.location,
      description: item.description,
      audience: item.audience ?? null,
      category: verdict ? (verdict.kind === "internal" ? "Internal" : verdict.category.trim().slice(0, 40) || null) : null,
      suggest_highlight: verdict ? verdict.kind === "event" && verdict.highlight : null,
      suggest_reason: verdict?.kind === "event" && verdict.highlight ? verdict.reason.trim().slice(0, 300) || null : null,
      source: options.as,
      import_source_id: source.id,
      external_id: item.externalId,
      external_url: item.url,
      created_at: now(),
      updated_at: now(),
      synced_at: now(),
    });
    added++;
  }
  // An event taken out of the calendar before it happens was called off. One that someone has
  // already worked on (photos, ideas, posts, edits) is left for them to decide.
  const routine = new Set(options.routineIds ?? []);
  if (options.removeMissing && (incoming.length || routine.size)) {
    for (const event of existing) {
      if (!event.external_id || seen.has(event.external_id)) continue;
      // Past events stay as a record, except routines that are now being left out altogether.
      if (!routine.has(event.external_id) && (!incoming.length || !event.starts_on || (event.ends_on ?? event.starts_on) < today || event.starts_on > to)) continue;
      const used =
        get<{ n: number }>(
          USED_SQL,
          event.id,
          event.id,
          event.id,
          event.id,
        )?.n ?? 0;
      if (used || event.highlight || (event.locked ?? []).length) continue;
      remove("events", event.id);
      removed++;
    }
  }
  return { added, updated, removed, left_out: leftOut, internal };
}

/** The entries a fetch would add as new events: the ones worth asking the brain about. */
function newcomers(source: { id: string; school_id: string }, incoming: Incoming[]): Incoming[] {
  const skipped = new Set(all<{ external_id: string }>("SELECT external_id FROM event_source_skips WHERE source_id = ?", source.id).map((row) => row.external_id));
  const known = new Set(all<{ external_id: string }>("SELECT external_id FROM events WHERE import_source_id = ? AND external_id IS NOT NULL", source.id).map((row) => row.external_id));
  const own = new Set(all<{ calendar_event_id: string }>("SELECT calendar_event_id FROM events WHERE calendar_event_id IS NOT NULL").map((row) => row.calendar_event_id));
  return incoming.filter((item) => !skipped.has(item.externalId) && !known.has(item.externalId) && !own.has(item.externalId));
}

async function fetchSource(row: SourceRow, job?: JobContext): Promise<FetchResult> {
  const school = find<School>("schools", row.school_id);
  if (!school) throw new SourceError("The school this source belongs to no longer exists.");
  const collected = row.kind === "ical" ? await readCalendarLink(row) : row.kind === "google" ? await readGoogleCalendar(row) : await readPage(row, school);
  if (collected.unchanged) {
    return { found: row.stats?.found ?? 0, added: 0, updated: 0, removed: 0, left_out: 0, unchanged: true };
  }
  // A whole-school calendar also holds what only staff need. The brain sorts what is new: it
  // leaves those entries out, names the type of each event and suggests which deserve a campaign.
  let judged: Map<string, SortedEntry> | undefined;
  let note = collected.note;
  if (row.kind !== "page" && row.options?.sort !== false && providerStatus().claude.set) {
    const fresh = newcomers(row, collected.incoming).slice(0, 600);
    if (fresh.length) {
      job?.stage(`The brain is sorting ${plural(fresh.length, "new entry", "new entries")}`, 0.6);
      try {
        const answers = await sortCalendarEntries({
          school,
          calendar: row.name,
          entries: fresh.map((item, index) => ({ key: `e${index + 1}`, title: item.title, starts_on: item.startsOn, ends_on: item.endsOn, time_text: item.timeText, audience: item.audience ?? null, location: item.location })),
        });
        judged = new Map();
        fresh.forEach((item, index) => {
          const answer = answers.get(`e${index + 1}`);
          if (answer) judged!.set(item.externalId, answer);
        });
      } catch (error) {
        // The events still come in; they are just not sorted this time.
        note = `The brain could not sort the new entries (${describeError(error)}), so all of them were added.`;
      }
    }
  }
  const result = bringIn(row, collected.incoming, { as: row.kind === "page" ? "newsletter" : "calendar", removeMissing: row.kind !== "page", routineIds: collected.routineIds, judged, keepInternal: row.options?.keepInternal === true });
  if (collected.mark !== undefined) update("event_sources", row.id, { last_mark: collected.mark });
  const { internal, ...counts } = result;
  return { found: collected.incoming.length, ...counts, left_out: counts.left_out + collected.routine + internal, note };
}

const g = globalThis as unknown as { __scholaFeeds?: { running: Set<string>; busy: boolean; timer?: NodeJS.Timeout } };
const state = (g.__scholaFeeds ??= { running: new Set<string>(), busy: false });

/** Reads one source now and records how it went. Never throws. */
export async function runSource(id: string, actor: Pick<User, "id" | "name"> | null = null, job?: JobContext): Promise<FetchResult & { error?: string }> {
  const row = find<SourceRow>("event_sources", id);
  if (!row) return { found: 0, added: 0, updated: 0, removed: 0, left_out: 0, error: "This source no longer exists." };
  if (state.running.has(id)) return { found: row.stats?.found ?? 0, added: 0, updated: 0, removed: 0, left_out: 0, note: "It is already being fetched." };
  state.running.add(id);
  try {
    job?.stage(row.kind === "page" ? "Reading the newsletter" : "Reading the calendar", 0.3);
    const result = await fetchSource(row, job);
    update("event_sources", id, { last_run_at: now(), last_status: "ok", last_error: result.note ?? null, stats: result.unchanged ? row.stats : { found: result.found, added: result.added, updated: result.updated, removed: result.removed, left_out: result.left_out }, updated_at: now() });
    if (result.added || result.removed) {
      const parts = [result.added ? plural(result.added, "new event") : null, result.removed ? `${plural(result.removed, "event")} removed` : null].filter(Boolean).join(", ");
      logActivity({ user: actor, school_id: row.school_id, type: "events.fetched", title: `Fetched from “${row.name}”: ${parts}` });
    }
    return result;
  } catch (error) {
    const message = describeError(error);
    console.warn(`[event source] ${row.name}: ${message}`);
    update("event_sources", id, { last_run_at: now(), last_status: "error", last_error: message, updated_at: now() });
    return { found: 0, added: 0, updated: 0, removed: 0, left_out: 0, error: message };
  } finally {
    state.running.delete(id);
  }
}

/** Reads a source in the background and reports progress to the person who asked. */
export function startSourceRun(id: string, user: User | null): Job {
  const row = find<SourceRow>("event_sources", id);
  if (!row) throw new SourceError("This source no longer exists.");
  return startJob({ type: "events.fetch", label: `Fetching “${row.name}”`, school_id: row.school_id, user }, async (job) => {
    const result = await runSource(id, user, job);
    if (result.error) throw new SourceError(result.error);
    return result;
  });
}

// ---- Adding, changing and removing sources ---------------------------------------------

export async function createSource(input: { school_id: string; kind: EventSourceKind; url?: string; calendar_id?: string; name?: string; skipRoutine?: boolean; sort?: boolean }, user: User): Promise<EventSource> {
  const school = find<School>("schools", input.school_id);
  if (!school) throw new SourceError("Choose a school.");
  const existing = rows("WHERE school_id = ?", school.id);
  const base = { id: uid("src"), school_id: school.id, kind: input.kind, options: { skipRoutine: input.skipRoutine !== false, sort: input.sort !== false }, enabled: true, stats: {}, created_by: user.id, created_at: now(), updated_at: now() };
  const named = input.name?.trim().slice(0, 120);
  if (input.kind === "google") {
    const calendarId = input.calendar_id?.trim();
    if (!calendarId) throw new SourceError("Choose a calendar.");
    if (existing.some((row) => row.kind === "google" && row.calendar_id === calendarId)) throw new SourceError(`That calendar is already fetched for ${school.short_name}.`);
    insert("event_sources", { ...base, name: named || calendarId, origin: "Google Calendar, through the connected account", calendar_id: calendarId });
  } else if (input.kind === "ical") {
    const resolved = await resolveCalendarAddress(input.url ?? "");
    if (existing.some((row) => row.kind === "ical" && row.address && decrypt(row.address) === resolved.feed)) throw new SourceError(`That calendar is already fetched for ${school.short_name}.`);
    // Read it once now: a wrong address should be said here, not found out half an hour later.
    const probe: SourceRow = { ...base, name: named || "Calendar", origin: resolved.origin, address: encrypt(resolved.feed), calendar_id: null, last_run_at: null, last_status: null, last_error: null, last_mark: null } as SourceRow;
    const first = await readCalendarLink(probe);
    insert("event_sources", { ...base, name: named || first.calendarName?.slice(0, 120) || `${school.short_name} calendar`, origin: resolved.origin, address: encrypt(resolved.feed) });
  } else {
    let text = (input.url ?? "").trim();
    if (!text) throw new SourceError("Paste the address of the newsletter or page first.");
    if (!/^https?:\/\//i.test(text)) text = `https://${text}`;
    let url: URL;
    try {
      url = new URL(text);
    } catch {
      throw new SourceError("That does not look like a web address.");
    }
    if (existing.some((row) => row.kind === "page" && row.address && decrypt(row.address) === url.toString())) throw new SourceError(`That page is already read for ${school.short_name}.`);
    await fetchRemote(url.toString(), { maxBytes: 30 * MB });
    const where = `${url.hostname.replace(/^www\./, "")}${url.pathname === "/" ? "" : decodeURI(url.pathname).replace(/\/$/, "")}`;
    insert("event_sources", { ...base, name: named || `${school.short_name} newsletter`, origin: where, address: encrypt(url.toString()) });
  }
  const created = sourceById(base.id)!;
  logActivity({ user, school_id: school.id, type: "settings.source", title: `Added “${created.name}” as a source of ${school.short_name} events` });
  return created;
}

export function updateSource(id: string, patch: { name?: string; enabled?: boolean; skipRoutine?: boolean; sort?: boolean; keepInternal?: boolean }): EventSource {
  const row = find<SourceRow>("event_sources", id);
  if (!row) throw new SourceError("This source no longer exists.");
  const next: Record<string, unknown> = { updated_at: now() };
  if (typeof patch.name === "string" && patch.name.trim()) next.name = patch.name.trim().slice(0, 120);
  if (typeof patch.enabled === "boolean") next.enabled = patch.enabled;
  const options = { ...row.options };
  if (typeof patch.skipRoutine === "boolean") options.skipRoutine = patch.skipRoutine;
  if (typeof patch.sort === "boolean") options.sort = patch.sort;
  if (typeof patch.keepInternal === "boolean") {
    options.keepInternal = patch.keepInternal;
    // Keeping them means fetching the ones left out so far.
    if (patch.keepInternal) run("DELETE FROM event_source_skips WHERE source_id = ? AND reason = 'internal'", id);
  }
  next.options = options;
  update("event_sources", id, next);
  return sourceById(id)!;
}

/** Removes a source. Its events stay unless asked otherwise; those someone worked on always stay. */
export function removeSource(id: string, withEvents: boolean, user: User): { removed_events: number } {
  const row = find<SourceRow>("event_sources", id);
  if (!row) return { removed_events: 0 };
  let removedEvents = 0;
  if (withEvents) {
    for (const event of list<EventRow>("events", "SELECT * FROM events WHERE import_source_id = ?", id)) {
      const used = get<{ n: number }>(USED_SQL, event.id, event.id, event.id, event.id)?.n ?? 0;
      if (used || event.highlight) continue;
      remove("events", event.id);
      removedEvents++;
    }
  }
  // What stays is no longer tied to a source: it becomes an ordinary event of the workspace.
  run("UPDATE events SET import_source_id = NULL, external_id = NULL WHERE import_source_id = ?", id);
  run("DELETE FROM event_source_skips WHERE source_id = ?", id);
  remove("event_sources", id);
  logActivity({ user, school_id: row.school_id, type: "settings.source", title: `Removed “${row.name}” as a source of events`, detail: removedEvents ? `${plural(removedEvents, "event")} removed with it` : null });
  return { removed_events: removedEvents };
}

/** Forgets which of a source's events were deleted by hand, so the next fetch brings them back. */
export function forgetDeleted(id: string) {
  run("DELETE FROM event_source_skips WHERE source_id = ? AND reason = 'deleted'", id);
}

/** Remembers that someone deleted a fetched event, so the next fetch does not bring it back. */
export function rememberDeleted(event: { import_source_id?: string | null; external_id?: string | null; title: string }) {
  if (!event.import_source_id || !event.external_id) return;
  run("INSERT OR REPLACE INTO event_source_skips (source_id, external_id, title, reason, created_at) VALUES (?, ?, ?, 'deleted', ?)", event.import_source_id, event.external_id, event.title.slice(0, 200), now());
}

// ---- Events read from a file someone uploads --------------------------------------------

/** Reads a newsletter (PDF) or a picture of a calendar that someone uploaded, and adds its events. */
export function startFileRead(school: School, file: { data: Buffer; mime: string; name: string }, user: User): Job {
  const isPdf = file.mime.includes("pdf") || file.data.subarray(0, 5).toString("latin1") === "%PDF-";
  const imageType = (["image/jpeg", "image/png", "image/webp", "image/gif"] as const).find((type) => type === file.mime);
  if (!isPdf && !imageType) throw new SourceError("Upload a PDF, or a picture (JPG, PNG or WebP) of the calendar or events list.");
  needClaude();
  return startJob({ type: "events.read", label: `Reading “${file.name}”`, school_id: school.id, user }, async (job) => {
    job.stage("Claude is reading the events", 0.3);
    const read = await readListedEvents({ school, label: file.name, pdf: isPdf ? file.data : undefined, image: !isPdf && imageType ? { data: file.data, mime: imageType } : undefined });
    const { from } = fetchWindow();
    const incoming = listedToIncoming(read.events, null).filter((event) => (event.endsOn ?? event.startsOn) >= from);
    // Files share one stand-in source per school, so the same event read from two newsletters is one event.
    const { internal: _internal, ...result } = bringIn({ id: `file:${school.id}`, school_id: school.id }, incoming, { as: "newsletter", removeMissing: false });
    const older = read.events.length - incoming.length;
    if (result.added) logActivity({ user, school_id: school.id, type: "events.fetched", title: `Read “${file.name}”: ${plural(result.added, "new event")}` });
    return { found: read.events.length, ...result, note: read.events.length === 0 ? "No list of dated events was found in that file." : older > 0 ? `${plural(older, "event")} more than a month in the past ${older === 1 ? "was" : "were"} left out.` : undefined } satisfies FetchResult;
  });
}

// ---- The schedule -------------------------------------------------------------------------

/** Starts the clock that reads each source again when it is due. */
export function startFeedClock() {
  if (state.timer) return;
  state.timer = setInterval(() => void tick(), 60_000);
  state.timer.unref?.();
}

async function tick() {
  if (state.busy) return;
  state.busy = true;
  try {
    const due = rows("WHERE enabled = 1").filter((row) => !row.last_run_at || Date.now() - new Date(row.last_run_at).getTime() >= EVERY[row.kind] * 60_000);
    for (const row of due) await runSource(row.id);
  } catch (error) {
    console.error("[event sources]", error);
  } finally {
    state.busy = false;
  }
}
