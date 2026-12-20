"use client";

import { CalendarDays, CalendarPlus, Check, FileText, Link2, MoreHorizontal, Newspaper, Pause, Play, RefreshCw, RotateCcw, Sparkles, Trash2, TriangleAlert, Undo2, Users } from "lucide-react";
import Link from "next/link";
import * as React from "react";
import { toast } from "sonner";
import useSWR from "swr";
import type { EventSource, EventSourceKind, Job, School } from "@/lib/types";
import { api, attempt, followJob } from "@/lib/client";
import { plural, timeAgo } from "@/lib/format";
import { SchoolTag } from "../brand";
import { useApp, useRefresh } from "../providers";
import { Button, Card, Field, Input, Menu, MenuItem, MenuSeparator, Modal, Notice, Pill, SectionTitle, Segmented, Select, Switch } from "../ui";

interface CalendarStats {
  id: string;
  calendar_id: string | null;
  calendar_name: string | null;
  entries: number;
  waiting: number;
  failed: number;
  error: string | null;
  undated: number;
}

interface CalendarChoice {
  id: string;
  name: string;
  primary: boolean;
}

interface DriveStatus {
  calendar: { granted: boolean; schools: CalendarStats[] };
}

interface FetchResult {
  found: number;
  added: number;
  updated: number;
  removed: number;
  left_out: number;
  unchanged?: boolean;
  note?: string;
}

const B = ({ children }: { children: React.ReactNode }) => <span className="font-medium text-ink">{children}</span>;

/** What a finished fetch did, in a sentence. */
function summary(result: FetchResult, name: string): string {
  if (result.unchanged) return `Nothing new in “${name}” since it was last read`;
  const parts = [result.added ? plural(result.added, "new event") : null, result.updated ? `${result.updated} updated` : null, result.removed ? `${result.removed} removed` : null].filter(Boolean);
  return parts.length ? `“${name}”: ${parts.join(", ")}` : `“${name}” is up to date`;
}

/** Which Google Calendar a school's events are put into. */
function CalendarRow({ school, stats, calendars, usable, disabled, onChanged }: { school: School; stats?: CalendarStats; calendars: CalendarChoice[]; usable: boolean; disabled: boolean; onChanged: () => void }) {
  const { refresh } = useApp();
  const [typing, setTyping] = React.useState(false);
  const [value, setValue] = React.useState(school.calendar_id ?? "");
  const [busy, setBusy] = React.useState<"save" | "retry" | null>(null);
  React.useEffect(() => {
    setValue(school.calendar_id ?? "");
    setTyping(false);
  }, [school.calendar_id]);
  const listed = calendars.length > 0;
  const known = calendars.some((calendar) => calendar.id === school.calendar_id);

  const save = async (id: string, name: string | null) => {
    setBusy("save");
    const saved = await attempt(() => api(`schools/${school.id}`, { method: "PATCH", body: { calendar_id: id, calendar_name: name } }));
    setBusy(null);
    if (!saved) return setValue(school.calendar_id ?? "");
    toast.success(id ? `${school.short_name} events now go to ${name ? `“${name}”` : "that calendar"}` : `${school.short_name} events are no longer put in a calendar`);
    refresh();
    onChanged();
  };
  const retry = async () => {
    setBusy("retry");
    await attempt(() => api("drive/copy-missing", { method: "POST" }));
    setBusy(null);
    onChanged();
  };

  return (
    <div className="rounded-[18px] border border-line p-4">
      <div className="mb-2.5 flex min-w-0 items-center gap-2">
        <SchoolTag school={school} />
        <span className="truncate text-[13.5px] font-medium">{school.name}</span>
      </div>
      {listed && !typing ? (
        <Select
          value={value}
          disabled={disabled || !usable || busy === "save"}
          aria-label={`${school.short_name} calendar`}
          onChange={(event) => {
            const id = event.target.value;
            if (id === "__type") return setTyping(true);
            setValue(id);
            void save(id, calendars.find((calendar) => calendar.id === id)?.name ?? null);
          }}
        >
          <option value="">Not put in a calendar</option>
          {school.calendar_id && !known ? <option value={school.calendar_id}>{school.calendar_name ?? school.calendar_id}</option> : null}
          {calendars.map((calendar) => (
            <option key={calendar.id} value={calendar.id}>
              {calendar.name}
              {calendar.primary ? " (your own calendar)" : ""}
            </option>
          ))}
          <option value="__type">Another calendar: paste its ID…</option>
        </Select>
      ) : (
        <div className="flex gap-2">
          <Input value={value} disabled={disabled || !usable} onChange={(event) => setValue(event.target.value)} placeholder="Calendar ID, for example …@group.calendar.google.com" aria-label={`${school.short_name} calendar ID`} />
          {value.trim() !== (school.calendar_id ?? "") ? (
            <Button variant="primary" loading={busy === "save"} disabled={disabled || !usable} onClick={() => save(value.trim(), null)}>
              Save
            </Button>
          ) : listed ? (
            <Button variant="ghost" onClick={() => setTyping(false)}>
              Choose from list
            </Button>
          ) : null}
        </div>
      )}
      {!school.calendar_id || !stats ? null : stats.failed ? (
        <p className="mt-2.5 flex items-start gap-1.5 text-[12.5px] leading-snug text-rose-ink">
          <TriangleAlert className="mt-px size-3.5 shrink-0" />
          <span>
            <span className="font-medium">{plural(stats.failed, "event")} not added.</span> {stats.error}{" "}
            <button onClick={retry} disabled={busy === "retry"} className="font-medium underline underline-offset-2">
              Try again
            </button>
          </span>
        </p>
      ) : stats.waiting ? (
        <p className="mt-2.5 text-[12.5px] leading-snug text-muted">Adding {plural(stats.waiting, "event")}…</p>
      ) : stats.entries || stats.undated ? (
        <p className="mt-2.5 flex items-start gap-1.5 text-[12.5px] leading-snug text-muted">
          {stats.entries ? <Check className="mt-px size-3.5 shrink-0 text-green-ink" /> : null}
          <span>
            {stats.entries ? `${plural(stats.entries, "event")} in the calendar.` : ""}
            {stats.undated ? ` ${plural(stats.undated, "event")} without a date ${stats.undated === 1 ? "is" : "are"} left out until a date is set.` : ""}
          </span>
        </p>
      ) : usable ? (
        <p className="mt-2.5 text-[12.5px] leading-snug text-muted">Events you add for {school.short_name} will appear in this calendar.</p>
      ) : null}
    </div>
  );
}

const KIND: Record<EventSourceKind, { label: string; icon: React.ReactNode }> = {
  ical: { label: "Calendar link", icon: <Link2 /> },
  google: { label: "Google Calendar", icon: <CalendarDays /> },
  page: { label: "Newsletter or page", icon: <Newspaper /> },
};

/** One place events are fetched from, with what the last fetch did. */
function SourceRow({ source, school, canEdit, onChanged }: { source: EventSource; school?: School; canEdit: boolean; onChanged: () => void }) {
  const refresh = useRefresh();
  const [busy, setBusy] = React.useState(false);
  const [removing, setRemoving] = React.useState(false);
  const failed = source.last_status === "error";

  const follow = async (job: Job | null | undefined) => {
    if (job) await followJob(job, { title: `Fetching “${source.name}”`, done: (finished) => summary(finished.result as FetchResult, source.name) });
    onChanged();
    void refresh("events", "overview", "knowledge/summary");
  };
  const fetchNow = async () => {
    setBusy(true);
    const started = await attempt(() => api<{ job: Job }>(`event-sources/${source.id}/run`, { method: "POST" }));
    await follow(started?.job);
    setBusy(false);
  };
  const change = async (patch: Record<string, unknown>) => {
    const saved = await attempt(() => api<{ job: Job | null }>(`event-sources/${source.id}`, { method: "PATCH", body: patch }));
    if (saved) await follow(saved.job);
  };
  const restore = async () => {
    const started = await attempt(() => api<{ job: Job }>(`event-sources/${source.id}/restore`, { method: "POST" }));
    await follow(started?.job);
  };

  return (
    <div className="flex items-start gap-3 rounded-[18px] border border-line p-4">
      <span className={`mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-full [&_svg]:size-4 ${source.enabled ? "bg-ink/[0.05] text-ink-soft" : "bg-ink/[0.03] text-muted"}`}>{KIND[source.kind].icon}</span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <SchoolTag school={school} />
          <span className="truncate text-[14px] font-medium">{source.name}</span>
          {!source.enabled ? <Pill tone="outline">Paused</Pill> : null}
        </div>
        <div className="mt-0.5 truncate text-[12.5px] text-muted">
          {KIND[source.kind].label}
          {source.origin ? ` · ${source.origin}` : ""}
        </div>
        {failed ? (
          <p className="mt-2 flex items-start gap-1.5 text-[12.5px] leading-snug text-rose-ink">
            <TriangleAlert className="mt-px size-3.5 shrink-0" />
            <span>{source.last_error}</span>
          </p>
        ) : (
          <p className="mt-2 flex items-start gap-1.5 text-[12.5px] leading-snug text-muted">
            {source.last_run_at ? <Check className="mt-px size-3.5 shrink-0 text-green-ink" /> : null}
            <span>
              {source.last_run_at ? `${plural(source.events, "event")} here · checked ${timeAgo(source.last_run_at)}` : "Not fetched yet"}
              {source.internal ? ` · ${plural(source.internal, "entry", "entries")} for staff only left out` : ""}
              {source.deleted ? ` · ${source.deleted} deleted by hand` : ""}
              {source.last_error ? ` · ${source.last_error}` : ""}
            </span>
          </p>
        )}
      </div>
      <Button size="sm" icon={<RefreshCw />} loading={busy} disabled={!source.enabled} onClick={fetchNow}>
        Fetch now
      </Button>
      {canEdit ? (
        <Menu
          trigger={
            <Button size="icon" variant="ghost" aria-label={`More for ${source.name}`}>
              <MoreHorizontal />
            </Button>
          }
        >
          {source.kind !== "page" ? (
            <MenuItem icon={<RotateCcw />} onSelect={() => change({ skipRoutine: !source.options.skipRoutine })}>
              {source.options.skipRoutine ? "Include weekly and daily repeats" : "Leave out weekly and daily repeats"}
            </MenuItem>
          ) : null}
          {source.kind !== "page" && (source.internal || source.options.keepInternal) ? (
            <MenuItem icon={<Users />} onSelect={() => change({ keepInternal: !source.options.keepInternal })}>
              {source.options.keepInternal ? "Leave out entries meant for staff" : `Bring in the ${plural(source.internal, "entry", "entries")} meant for staff`}
            </MenuItem>
          ) : null}
          {source.kind !== "page" ? (
            <MenuItem icon={<Sparkles />} onSelect={() => change({ sort: !source.options.sort })}>
              {source.options.sort ? "Stop the brain sorting new entries" : "Let the brain sort new entries"}
            </MenuItem>
          ) : null}
          {source.deleted ? (
            <MenuItem icon={<Undo2 />} onSelect={restore}>
              Bring back {plural(source.deleted, "deleted event")}
            </MenuItem>
          ) : null}
          <MenuItem icon={source.enabled ? <Pause /> : <Play />} onSelect={() => change({ enabled: !source.enabled })}>
            {source.enabled ? "Pause fetching" : "Resume fetching"}
          </MenuItem>
          <MenuSeparator />
          <MenuItem icon={<Trash2 />} danger onSelect={() => setRemoving(true)}>
            Remove…
          </MenuItem>
        </Menu>
      ) : null}
      <RemoveSource source={removing ? source : null} onClose={() => setRemoving(false)} onDone={onChanged} />
    </div>
  );
}

function RemoveSource({ source, onClose, onDone }: { source: EventSource | null; onClose: () => void; onDone: () => void }) {
  const refresh = useRefresh();
  const [withEvents, setWithEvents] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  React.useEffect(() => setWithEvents(false), [source?.id]);
  const remove = async () => {
    if (!source) return;
    setBusy(true);
    const done = await attempt(() => api<{ removed_events: number }>(`event-sources/${source.id}${withEvents ? "?events=remove" : ""}`, { method: "DELETE" }));
    setBusy(false);
    if (!done) return;
    toast.success(withEvents ? `Removed, with ${plural(done.removed_events, "event")}` : "Removed. Its events stay.");
    onDone();
    void refresh("events", "overview", "knowledge/summary");
    onClose();
  };
  return (
    <Modal
      open={!!source}
      onOpenChange={(open) => !open && onClose()}
      title="Stop fetching from this source?"
      size="sm"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" loading={busy} onClick={remove}>
            Remove
          </Button>
        </>
      }
    >
      <p className="text-[13.5px] leading-relaxed text-ink-soft">
        “{source?.name}” will no longer be read. Nothing changes in the calendar or newsletter itself.
      </p>
      <label className="mt-4 flex items-start gap-3 rounded-2xl bg-wash p-3.5 text-[13.5px]">
        <input type="checkbox" className="mt-0.5 size-4 accent-ink" checked={withEvents} onChange={(event) => setWithEvents(event.target.checked)} />
        <span>
          Also remove the {plural(source?.events ?? 0, "event")} it brought in
          <span className="block text-[12.5px] text-muted">Events with photos, ideas or posts, and highlighted events, are always kept.</span>
        </span>
      </label>
    </Modal>
  );
}

function AddSource({ open, onClose, onAdded }: { open: boolean; onClose: () => void; onAdded: () => void }) {
  const { boot, current } = useApp();
  const refresh = useRefresh();
  const google = boot.providers.drive;
  const googleReady = !!google.mode && google.calendar;
  const [schoolId, setSchoolId] = React.useState("");
  const [kind, setKind] = React.useState<EventSourceKind>("ical");
  const [url, setUrl] = React.useState("");
  const [calendarId, setCalendarId] = React.useState("");
  const [skipRoutine, setSkipRoutine] = React.useState(true);
  const [sort, setSort] = React.useState(true);
  const [busy, setBusy] = React.useState(false);
  const [problem, setProblem] = React.useState<string | null>(null);
  const brain = boot.providers.claude.set;
  const { data: calendars } = useSWR<{ calendars: CalendarChoice[]; error: string | null }>(open && kind === "google" && googleReady ? "event-sources/google-calendars" : null, { revalidateOnFocus: false });
  React.useEffect(() => {
    if (!open) return;
    setSchoolId(current?.id ?? boot.schools[0]?.id ?? "");
    setKind("ical");
    setUrl("");
    setCalendarId("");
    setSkipRoutine(true);
    setSort(true);
    setProblem(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  React.useEffect(() => setProblem(null), [kind, url, calendarId, schoolId]);

  const ready = !!schoolId && (kind === "google" ? !!calendarId : url.trim().length > 3);
  const submit = async () => {
    setBusy(true);
    setProblem(null);
    const chosen = calendars?.calendars.find((item) => item.id === calendarId);
    const created = await attempt(
      () => api<{ source: EventSource; job: Job }>("event-sources", { body: kind === "google" ? { school_id: schoolId, kind, calendar_id: calendarId, name: chosen?.name, skipRoutine, sort: sort && brain } : { school_id: schoolId, kind, url, skipRoutine, sort: sort && brain } }),
      setProblem,
    );
    setBusy(false);
    if (!created) return;
    onAdded();
    onClose();
    await followJob(created.job, { title: `Fetching “${created.source.name}”`, done: (finished) => summary(finished.result as FetchResult, created.source.name) });
    onAdded();
    void refresh("events", "overview", "knowledge/summary");
  };

  return (
    <Modal
      open={open}
      onOpenChange={(value) => !value && onClose()}
      title="Fetch events from…"
      description="Add each calendar or newsletter once. From then on its events appear in the Knowledge Base by themselves and stay up to date."
      size="lg"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" loading={busy} disabled={!ready} onClick={submit}>
            {busy ? "Checking…" : "Add and fetch"}
          </Button>
        </>
      }
    >
      <div className="space-y-5">
        <div className="flex flex-wrap items-end gap-5">
          <Field label="School">
            <Segmented value={schoolId} onChange={setSchoolId} options={boot.schools.map((school) => ({ value: school.id, label: school.short_name }))} />
          </Field>
          <Field label="Where from">
            <Segmented
              value={kind}
              onChange={setKind}
              options={[
                { value: "ical", label: "Calendar link" },
                { value: "google", label: "Google Calendar" },
                { value: "page", label: "Newsletter or page" },
              ]}
            />
          </Field>
        </div>

        {kind === "ical" ? (
          <>
            <Field label="Calendar address">
              <Input value={url} onChange={(event) => setUrl(event.target.value)} placeholder="bist.ge/calendar  ·  or a Google Calendar address" autoFocus onKeyDown={(event) => event.key === "Enter" && ready && !busy && submit()} />
            </Field>
            <div className="rounded-2xl bg-wash p-4 text-[13px] leading-relaxed text-ink-soft">
              Any of these works:
              <ul className="mt-1.5 list-disc space-y-1 pl-5">
                <li>
                  the address of a <B>web page that shows the calendar</B>, such as the calendar page of the school&apos;s website;
                </li>
                <li>
                  a Google Calendar&apos;s <B>Secret address in iCal format</B>: in Google Calendar open the calendar&apos;s <B>Settings and sharing</B>, go to <B>Integrate calendar</B> and copy it. This is the way for a calendar only your team can see;
                </li>
                <li>
                  a public calendar&apos;s address or its <B>Calendar ID</B>.
                </li>
              </ul>
              No Google connection is needed for any of them.
            </div>
          </>
        ) : null}

        {kind === "google" ? (
          googleReady ? (
            <Field label="Calendar" hint={calendars?.error ?? undefined}>
              <Select value={calendarId} onChange={(event) => setCalendarId(event.target.value)} aria-label="Calendar">
                <option value="">{calendars ? "Choose a calendar" : "Loading your calendars…"}</option>
                {(calendars?.calendars ?? []).map((calendar) => (
                  <option key={calendar.id} value={calendar.id}>
                    {calendar.name}
                    {calendar.primary ? " (your own calendar)" : ""}
                  </option>
                ))}
              </Select>
            </Field>
          ) : (
            <Notice
              action={
                <Link href="/settings?tab=sources">
                  <Button size="sm">Connect Google</Button>
                </Link>
              }
            >
              {google.mode ? "Calendar access was not given when Google was connected." : "Choosing a calendar by name needs a connected Google account."} A <B>calendar link</B> does the same job without any connection.
            </Notice>
          )
        ) : null}

        {kind === "page" ? (
          <>
            <Field label="Address of the newsletter page">
              <Input value={url} onChange={(event) => setUrl(event.target.value)} placeholder="bist.ge/newsletter" autoFocus onKeyDown={(event) => event.key === "Enter" && ready && !busy && submit()} />
            </Field>
            <div className="rounded-2xl bg-wash p-4 text-[13px] leading-relaxed text-ink-soft">
              Give the page where newsletters are published, one newsletter (a PDF), or a page that lists upcoming events. Claude reads the <B>list of upcoming events</B> in the newest newsletter and adds them; when a new newsletter appears it is read too. Each one read uses a little of your Claude credit.
              {!boot.providers.claude.set ? <span className="mt-1.5 block text-amber-ink">Claude is not connected yet: add its key in Settings → AI models first.</span> : null}
            </div>
          </>
        ) : null}

        {kind !== "page" ? (
          <div className="divide-y divide-line rounded-2xl border border-line">
            <div className="flex items-center justify-between gap-6 px-4 py-3">
              <div>
                <div className="text-[13.5px] font-medium">Let the brain sort the entries</div>
                <div className="text-[12.5px] text-muted">
                  {brain
                    ? "It leaves out what only staff need (duty rotas, report deadlines), names the type of each event and suggests which ones deserve a campaign. Uses a little Claude credit when new entries appear."
                    : "Needs Claude: add its key in Settings → AI models. Until then every entry is brought in as it is."}
                </div>
              </div>
              <Switch checked={sort && brain} disabled={!brain} onCheckedChange={setSort} label="Let the brain sort the entries" />
            </div>
            <div className="flex items-center justify-between gap-6 px-4 py-3">
              <div>
                <div className="text-[13.5px] font-medium">Leave out weekly and daily repeats</div>
                <div className="text-[12.5px] text-muted">Meetings and clubs that repeat every week are routines, not events. Monthly and yearly entries are kept.</div>
              </div>
              <Switch checked={skipRoutine} onCheckedChange={setSkipRoutine} label="Leave out weekly and daily repeats" />
            </div>
          </div>
        ) : null}

        {problem ? <Notice tone="rose">{problem}</Notice> : null}
      </div>
    </Modal>
  );
}

/** The calendars and newsletters events are fetched from. */
function SourcesCard() {
  const { boot, isAdmin } = useApp();
  const { data: sources, mutate } = useSWR<EventSource[]>("event-sources", { refreshInterval: 60_000 });
  const [adding, setAdding] = React.useState(false);
  return (
    <Card className="p-6">
      <SectionTitle
        title="Events fetched for you"
        hint="Events that already live in a calendar or in the school newsletter are fetched by themselves, every half hour for calendars, and kept up to date. A break entered day by day, or a date entered once per programme, becomes one event. What you change or delete here stays as you left it."
        action={
          isAdmin ? (
            <Button variant="primary" icon={<CalendarPlus />} onClick={() => setAdding(true)}>
              Add a source
            </Button>
          ) : null
        }
      />
      <div className="mt-5 space-y-3">
        {!sources ? null : sources.length ? (
          sources.map((source) => <SourceRow key={source.id} source={source} school={boot.schools.find((school) => school.id === source.school_id)} canEdit={isAdmin} onChanged={() => void mutate()} />)
        ) : (
          <div className="rounded-[18px] border border-dashed border-line px-5 py-8 text-center">
            <div className="mx-auto flex size-10 items-center justify-center rounded-full bg-ink/[0.05] text-ink-soft">
              <CalendarDays className="size-[18px]" />
            </div>
            <div className="mt-3 text-[14px] font-medium">Nothing is fetched yet</div>
            <p className="mx-auto mt-1 max-w-[520px] text-[13px] leading-relaxed text-muted">
              Add the school&apos;s calendar and your team&apos;s Google Calendar, and their events arrive here without anyone typing them in. Pasting the address of the page that shows the calendar is enough.
            </p>
          </div>
        )}
      </div>
      <p className="mt-4 flex items-start gap-2 text-[12.5px] leading-relaxed text-muted">
        <FileText className="mt-0.5 size-3.5 shrink-0" />
        <span>
          Have a newsletter as a file, or a screenshot of a calendar? In <B>Knowledge Base → Add event</B> choose <B>Read events from a file</B>.
        </span>
      </p>
      <AddSource open={adding} onClose={() => setAdding(false)} onAdded={() => void mutate()} />
    </Card>
  );
}

/** Which Google Calendar each school's own events are put into. */
function PushCard() {
  const { boot, isAdmin } = useApp();
  const drive = boot.providers.drive;
  const { data: status, mutate: reload } = useSWR<DriveStatus>("drive/status", {
    refreshInterval: (latest) => (latest?.calendar.schools.some((school) => school.waiting) ? 3000 : 0),
  });
  const calendarReady = !!drive.mode && drive.calendar;
  const { data: calendarList } = useSWR<{ calendars: CalendarChoice[]; error: string | null }>(isAdmin && calendarReady ? "calendar/list" : null, { revalidateOnFocus: false });
  return (
  <Card className="p-6">
    <SectionTitle
      title="Put your events into Google Calendar"
      hint="Events you add in the platform are put into the calendar you choose here. Change an event and its calendar entry follows; delete it and the entry is removed."
      action={
        boot.schools.some((school) => school.calendar_id) && calendarReady ? (
          <Pill tone="green" icon={<CalendarDays />}>
            On
          </Pill>
        ) : (
          <Pill tone="outline">Off</Pill>
        )
      }
    />
    {!drive.mode ? (
      <Notice className="mt-4" action={<Link href="/settings?tab=sources"><Button size="sm">Connect Google</Button></Link>}>
        Writing into a calendar needs the Google connection, the same one Drive uses. Fetching events from a calendar, above, does not.
      </Notice>
    ) : !drive.calendar ? (
      <Notice tone="amber" className="mt-4">
        Calendar access was not given when this Google account was connected. Disconnect it in Settings → Google Drive and connect again, leaving the Calendar boxes ticked on Google&apos;s page.
      </Notice>
    ) : drive.mode === "service" ? (
      <Notice className="mt-4">
        In Google Calendar, open the calendar&apos;s <B>Settings and sharing</B> and add <span className="font-mono text-[12.5px]">{drive.email}</span> under <B>Share with specific people</B> with <B>Make changes to events</B>. Then copy the <B>Calendar ID</B> from
        the &ldquo;Integrate calendar&rdquo; section of that page and paste it here.
      </Notice>
    ) : calendarList?.error ? (
      <Notice tone="amber" className="mt-4">
        The list of calendars could not be read. {calendarList.error} You can still paste a calendar ID below.
      </Notice>
    ) : null}
    <div className="mt-4 grid gap-3 lg:grid-cols-2">
      {boot.schools.map((school) => (
        <CalendarRow
          key={school.id}
          school={school}
          stats={status?.calendar.schools.find((item) => item.id === school.id)}
          calendars={calendarReady ? (calendarList?.calendars ?? []) : []}
          usable={calendarReady}
          disabled={!isAdmin}
          onChanged={() => void reload()}
        />
      ))}
    </div>
    <p className="mt-3 text-[12.5px] leading-relaxed text-muted">
      Only events added here are put in the calendar, as all-day entries unless the event has a time such as 18:30–20:00. Choosing another calendar moves the entries to it; choosing none takes them out again. Anyone who can see that calendar sees the events.
    </p>
  </Card>
  );
}

export function CalendarsSettings() {
  const { isAdmin } = useApp();
  return (
    <div className="space-y-5">
      {!isAdmin ? <Notice tone="amber">Only workspace admins can add or change calendars. You can fetch a source now at any time.</Notice> : null}
      <SourcesCard />
      <PushCard />
    </div>
  );
}
