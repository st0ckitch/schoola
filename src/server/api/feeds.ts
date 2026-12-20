// Where events are fetched from: calendars and newsletters, per school.
import type { School } from "@/lib/types";
import { CalendarError, listCalendars } from "../calendar";
import { find } from "../db";
import * as drive from "../drive";
import { SourceError, createSource, forgetDeleted, listSources, removeSource, sourceById, startFileRead, startSourceRun, updateSource } from "../feeds";
import { badRequest, notFound, oneOf, route } from "../http";
import { describeError } from "../jobs";
import { RemoteError } from "../remote";

/** Problems with an address or a calendar are the person's to fix, so they are told in plain words. */
function explain(error: unknown): never {
  if (error instanceof SourceError || error instanceof RemoteError || error instanceof CalendarError || error instanceof drive.DriveError) throw badRequest(describeError(error));
  throw error;
}

route("GET", "event-sources", (ctx) => listSources(ctx.query.get("school")));

/** Calendars the connected Google account can read, for choosing one to fetch events from. */
route(
  "GET",
  "event-sources/google-calendars",
  async () => {
    if (!drive.driveConfigured()) return { calendars: [], error: "Google is not connected yet." };
    if (!drive.calendarGranted()) return { calendars: [], error: "Calendar access was not given when the Google account was connected." };
    try {
      return { calendars: await listCalendars("reader"), error: null };
    } catch (error) {
      return { calendars: [], error: describeError(error) };
    }
  },
  { admin: true },
);

route(
  "POST",
  "event-sources",
  async (ctx) => {
    const body = await ctx.json();
    const kind = oneOf(body.kind, ["ical", "google", "page"] as const, "Kind of source");
    try {
      const source = await createSource({ school_id: body.school_id, kind, url: typeof body.url === "string" ? body.url : undefined, calendar_id: typeof body.calendar_id === "string" ? body.calendar_id : undefined, name: typeof body.name === "string" ? body.name : undefined, skipRoutine: body.skipRoutine !== false, sort: body.sort !== false }, ctx.user);
      // The first fetch starts straight away, so the events are there when the dialog closes.
      return { source, job: startSourceRun(source.id, ctx.user) };
    } catch (error) {
      explain(error);
    }
  },
  { admin: true },
);

route(
  "PATCH",
  "event-sources/:id",
  async (ctx) => {
    if (!sourceById(ctx.params.id)) throw notFound("Source not found");
    const body = await ctx.json();
    const source = updateSource(ctx.params.id, { name: body.name, enabled: body.enabled, skipRoutine: body.skipRoutine, sort: body.sort, keepInternal: body.keepInternal });
    // A changed rule about what is left out shows its effect at once.
    return { source, job: typeof body.skipRoutine === "boolean" || typeof body.keepInternal === "boolean" || body.enabled === true ? startSourceRun(source.id, ctx.user) : null };
  },
  { admin: true },
);

route(
  "DELETE",
  "event-sources/:id",
  (ctx) => {
    if (!sourceById(ctx.params.id)) throw notFound("Source not found");
    return removeSource(ctx.params.id, ctx.query.get("events") === "remove", ctx.user);
  },
  { admin: true },
);

route("POST", "event-sources/:id/run", (ctx) => {
  if (!sourceById(ctx.params.id)) throw notFound("Source not found");
  try {
    return { job: startSourceRun(ctx.params.id, ctx.user) };
  } catch (error) {
    explain(error);
  }
});

/** Brings back the events of a source that someone deleted by hand. */
route(
  "POST",
  "event-sources/:id/restore",
  (ctx) => {
    if (!sourceById(ctx.params.id)) throw notFound("Source not found");
    forgetDeleted(ctx.params.id);
    return { job: startSourceRun(ctx.params.id, ctx.user) };
  },
  { admin: true },
);

/** A newsletter (PDF) or a picture of a calendar, uploaded by hand: its events are read and added. */
route("POST", "events/read-file", async (ctx) => {
  const form = await ctx.form();
  const school = find<School>("schools", String(form.get("school_id") ?? ""));
  if (!school) throw badRequest("Choose a school");
  const file = form.get("file");
  if (!(file instanceof File) || !file.size) throw badRequest("Choose a file");
  if (file.size > 30 * 1024 * 1024) throw badRequest("That file is larger than 30 MB");
  try {
    return { job: startFileRead(school, { data: Buffer.from(await file.arrayBuffer()), mime: file.type || "application/octet-stream", name: file.name }, ctx.user) };
  } catch (error) {
    explain(error);
  }
});
