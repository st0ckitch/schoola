// Puts the events made in the platform into a Google Calendar the team chooses, and keeps each
// entry in step with its event. It uses the same Google connection as Drive.
import type { EventItem, School } from "@/lib/types";
import { find, update } from "./db";
import * as drive from "./drive";
import { getSettings } from "./settings";
import { addDays } from "./util";

const API = `${process.env.SCHOLA_DRIVE_API_BASE || "https://www.googleapis.com"}/calendar/v3`;

export class CalendarError extends Error {
  constructor(
    message: string,
    public status?: number,
  ) {
    super(message);
    this.name = "CalendarError";
  }
}

interface EventRow extends EventItem {
  calendar_id: string | null;
  calendar_event_id: string | null;
}

async function failure(response: Response): Promise<CalendarError> {
  const detail = (await response.json().catch(() => null)) as { error?: { message?: string; errors?: { reason?: string }[]; status?: string } } | null;
  const message = detail?.error?.message ?? response.statusText;
  const reason = `${detail?.error?.errors?.[0]?.reason ?? ""} ${detail?.error?.status ?? ""}`;
  const who = drive.driveIdentity() ?? "the connected account";
  if (response.status === 401) return new CalendarError("The Google sign-in has expired. Connect it again in Settings → Google Drive.", 401);
  if (response.status === 403 && /accessNotConfigured|SERVICE_DISABLED|has not been used|is disabled/i.test(`${reason} ${message}`)) {
    return new CalendarError("The Google Calendar API is switched off for your Google Cloud project. Enable “Google Calendar API” there, wait a minute, then try again.", 403);
  }
  if (response.status === 403 && /insufficient.*scope|ACCESS_TOKEN_SCOPE_INSUFFICIENT|insufficientPermissions/i.test(`${reason} ${message}`)) {
    return new CalendarError("Calendar access was not given when the Google account was connected. Disconnect and connect it again, leaving Calendar ticked on Google's page.", 403);
  }
  if (response.status === 403 || response.status === 404) {
    return new CalendarError(`${who} cannot add events to that calendar. Check that the calendar is the right one, and in Google Calendar share it with that address with “Make changes to events”.`, response.status);
  }
  return new CalendarError(`Google Calendar error (${response.status}): ${message}`, response.status);
}

export async function call(path: string, init: RequestInit = {}): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    const token = await drive.accessToken();
    const response = await fetch(`${API}${path}`, {
      ...init,
      headers: { ...(init.body ? { "Content-Type": "application/json; charset=UTF-8" } : {}), Authorization: `Bearer ${token}` },
    });
    if (response.ok || response.status === 204) return response;
    // Google asks callers that go too fast to slow down and try again.
    const text = response.status === 403 ? await response.clone().text() : "";
    if (attempt < 3 && (response.status === 429 || response.status >= 500 || /rateLimitExceeded/i.test(text))) {
      await new Promise((resolve) => setTimeout(resolve, 1500 * 2 ** attempt));
      continue;
    }
    throw await failure(response);
  }
}

export interface CalendarChoice {
  id: string;
  name: string;
  primary: boolean;
}

/** Calendars the connected Google account can add events to, or (with "reader") can read. */
export async function listCalendars(access: "writer" | "reader" = "writer"): Promise<CalendarChoice[]> {
  const out: CalendarChoice[] = [];
  let pageToken: string | undefined;
  do {
    const query = new URLSearchParams({ minAccessRole: access, maxResults: "250", ...(pageToken ? { pageToken } : {}) });
    const body = (await (await call(`/users/me/calendarList?${query}`)).json()) as { items?: { id: string; summary?: string; summaryOverride?: string; primary?: boolean }[]; nextPageToken?: string };
    for (const item of body.items ?? []) out.push({ id: item.id, name: item.summaryOverride || item.summary || item.id, primary: !!item.primary });
    pageToken = body.nextPageToken;
  } while (pageToken && out.length < 1000);
  return out.sort((a, b) => Number(b.primary) - Number(a.primary) || a.name.localeCompare(b.name));
}

/** Reads "18:30–20:00", "6.30pm" or "10am - 12pm" into 24-hour times. Empty when there is no time. */
export function parseTimes(text: string | null | undefined): { start: string; end: string | null } | null {
  if (!text) return null;
  const found: string[] = [];
  for (const match of text.matchAll(/\b(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm)?\b/gi)) {
    const [, hours, minutes, half] = match;
    // A bare number without minutes or am/pm is not a time ("Year 6").
    if (!minutes && !half) continue;
    let hour = Number(hours);
    if (half?.toLowerCase() === "pm" && hour < 12) hour += 12;
    if (half?.toLowerCase() === "am" && hour === 12) hour = 0;
    if (hour > 23 || Number(minutes ?? 0) > 59) continue;
    found.push(`${String(hour).padStart(2, "0")}:${minutes ?? "00"}`);
    if (found.length === 2) break;
  }
  return found.length ? { start: found[0], end: found[1] ?? null } : null;
}

function plusOneHour(time: string): string {
  const [hour, minute] = time.split(":").map(Number);
  return `${String(Math.min(23, hour + 1)).padStart(2, "0")}:${String(hour + 1 > 23 ? 59 : minute).padStart(2, "0")}`;
}

// When an existing entry is changed, Google merges what is sent into what is there; a field has to
// be sent as null to clear it. That matters when an event moves between all-day and timed.
function entry(event: EventItem, school: School, link: string | null, changing: boolean) {
  const clear = changing ? null : undefined;
  const timeZone = getSettings().timezone;
  const lastDay = event.ends_on && event.ends_on > event.starts_on! ? event.ends_on : event.starts_on!;
  const times = parseTimes(event.time_text);
  // "22:00–01:00" on a single day ends on the next morning.
  const overnight = !!times?.end && lastDay === event.starts_on && times.end <= times.start;
  const when = times
    ? {
        start: { dateTime: `${event.starts_on}T${times.start}:00`, timeZone, date: clear },
        end: { dateTime: `${overnight ? addDays(lastDay, 1) : lastDay}T${times.end ?? plusOneHour(times.start)}:00`, timeZone, date: clear },
      }
    : // All-day entries end on the day after their last day.
      { start: { date: event.starts_on, dateTime: clear, timeZone: clear }, end: { date: addDays(lastDay, 1), dateTime: clear, timeZone: clear } };
  const lines = [
    school.name,
    event.purpose ? `Purpose: ${event.purpose}` : null,
    event.description,
    event.audience ? `Audience: ${event.audience}` : null,
    event.key_messages ? `Key messages: ${event.key_messages}` : null,
    event.highlight ? "Highlighted for social media." : null,
    link ? `Open in ${getSettings().workspaceName}: ${link}` : null,
  ].filter(Boolean);
  return {
    // Also brings back an entry that someone deleted in Google Calendar.
    status: "confirmed",
    summary: event.title,
    location: event.location ?? "",
    description: lines.join("\n\n"),
    ...when,
    ...(link ? { source: { title: getSettings().workspaceName, url: link } } : {}),
    extendedProperties: { private: { scholaEvent: event.id, scholaSchool: school.id } },
  };
}

/** Whether events of this school go to a calendar at all, and why not when they do not. */
export function calendarFor(school: Pick<School, "calendar_id">): { on: boolean; reason: string | null } {
  if (!school.calendar_id) return { on: false, reason: null };
  if (!drive.driveConfigured()) return { on: false, reason: "Google is not connected." };
  if (!drive.calendarGranted()) return { on: false, reason: "Calendar access was not given when the Google account was connected." };
  return { on: true, reason: null };
}

async function remove(calendarId: string, entryId: string) {
  try {
    await call(`/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(entryId)}`, { method: "DELETE" });
  } catch (error) {
    // Already gone from the calendar is as good as removed.
    if (!(error instanceof CalendarError) || (error.status !== 404 && error.status !== 410)) throw error;
  }
}

/** Creates, updates or removes the calendar entry so it matches the event as it is now. */
export async function syncCalendarEntry(eventId: string, origin: string | null): Promise<void> {
  const event = find<EventRow>("events", eventId);
  if (!event) return;
  const school = find<School>("schools", event.school_id);
  if (!school) return;
  // Without a connection that may use Calendar nothing can be changed in Google: entries stay as they are.
  if (!drive.driveConfigured() || !drive.calendarGranted()) {
    if (event.calendar_state === "pending") update("events", event.id, { calendar_state: event.calendar_event_id ? "synced" : null });
    return;
  }
  const wanted = !!school.calendar_id && event.source === "manual" && !event.archived && !!event.starts_on;

  // An entry in a calendar that is no longer the school's, or for an event that lost its date, goes.
  if (event.calendar_event_id && event.calendar_id && (!wanted || event.calendar_id !== school.calendar_id)) {
    await remove(event.calendar_id, event.calendar_event_id);
    update("events", event.id, { calendar_event_id: null, calendar_id: null, calendar_url: null, calendar_state: null, calendar_error: null });
    event.calendar_event_id = null;
    event.calendar_state = null;
    event.calendar_error = null;
  }
  if (!wanted) {
    // Nothing to keep in a calendar: an earlier "waiting" or "failed" note no longer applies.
    if (event.calendar_state || event.calendar_error) update("events", event.id, { calendar_state: null, calendar_error: null });
    return;
  }

  const link = origin ? `${origin}/knowledge?event=${event.id}` : null;
  const calendar = encodeURIComponent(school.calendar_id!);
  let saved: { id: string; htmlLink?: string } | null = null;
  if (event.calendar_event_id) {
    try {
      const body = JSON.stringify(entry(event, school, link, true));
      saved = (await (await call(`/calendars/${calendar}/events/${encodeURIComponent(event.calendar_event_id)}`, { method: "PATCH", body })).json()) as { id: string; htmlLink?: string };
    } catch (error) {
      // Someone deleted the entry in Google Calendar: put it back.
      if (!(error instanceof CalendarError) || (error.status !== 404 && error.status !== 410)) throw error;
    }
  }
  saved ??= (await (await call(`/calendars/${calendar}/events`, { method: "POST", body: JSON.stringify(entry(event, school, link, false)) })).json()) as { id: string; htmlLink?: string };
  update("events", event.id, { calendar_event_id: saved.id, calendar_id: school.calendar_id, calendar_url: saved.htmlLink ?? null, calendar_state: "synced", calendar_error: null });
}

/** Takes an event's entry out of the calendar. Never throws: used while the event is being deleted. */
export async function dropCalendarEntry(event: { calendar_id?: string | null; calendar_event_id?: string | null }): Promise<void> {
  if (!event.calendar_id || !event.calendar_event_id || !drive.driveConfigured()) return;
  try {
    await remove(event.calendar_id, event.calendar_event_id);
  } catch (error) {
    console.warn("[calendar] could not remove an entry:", error instanceof Error ? error.message : error);
  }
}
