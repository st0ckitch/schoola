"use client";

import { CalendarDays, Check, Copy, ExternalLink, FolderSync, Plug, TriangleAlert, UserRound } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import * as React from "react";
import { toast } from "sonner";
import useSWR from "swr";
import type { AppSettings, Job, School } from "@/lib/types";
import { api, attempt, copyText, followJob } from "@/lib/client";
import { plural, timeAgo } from "@/lib/format";
import { SchoolTag } from "../brand";
import { useApp, useRefresh } from "../providers";
import { Button, Card, Field, Input, Notice, Pill, SectionTitle, Segmented, Select, Switch, Textarea } from "../ui";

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

interface DriveStatus {
  mode: "google" | "service" | null;
  redirect_uri: string;
  copy: { on: boolean; reason: string | null };
  schools: { id: string; folder_url: string | null; owned: boolean; waiting: number; failed: number }[];
  calendar: { granted: boolean; schools: CalendarStats[] };
}

interface CalendarChoice {
  id: string;
  name: string;
  primary: boolean;
}

function Steps({ children }: { children: React.ReactNode[] }) {
  return (
    <ol className="space-y-3 text-[13.5px] leading-relaxed text-ink-soft">
      {children.map((step, index) => (
        <li key={index} className="flex gap-3">
          <span className="mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full bg-ink/[0.06] text-[11px] font-semibold">{index + 1}</span>
          <span className="min-w-0">{step}</span>
        </li>
      ))}
    </ol>
  );
}

const B = ({ children }: { children: React.ReactNode }) => <span className="font-medium text-ink">{children}</span>;

/** A school's events folder when a service account is used: the team pastes its link. */
function FolderRow({ school, connected, disabled, importing }: { school: School; connected: boolean; disabled: boolean; importing: boolean }) {
  const { refresh } = useApp();
  const refreshLists = useRefresh();
  const [value, setValue] = React.useState(school.drive_folder_url ?? "");
  const [busy, setBusy] = React.useState<"save" | "sync" | null>(null);
  React.useEffect(() => setValue(school.drive_folder_url ?? ""), [school.drive_folder_url]);
  const changed = value.trim() !== (school.drive_folder_url ?? "");
  const failed = school.last_sync_status?.startsWith("error");

  const save = async () => {
    setBusy("save");
    const saved = await attempt(() => api(`schools/${school.id}`, { method: "PATCH", body: { drive_folder_url: value } }));
    setBusy(null);
    if (saved) {
      toast.success(value.trim() ? `${school.short_name} folder linked` : `${school.short_name} folder unlinked`);
      refresh();
    }
  };
  const sync = async () => {
    setBusy("sync");
    const result = await attempt(() => api<{ jobs: Job[] }>("drive/sync", { body: { school_id: school.id } }));
    if (result?.jobs[0]) {
      await followJob(result.jobs[0], {
        title: `Reading the ${school.short_name} folder`,
        done: (job) => {
          const outcome = job.result as { events_new: number; media_new: number; folders: number };
          return `${plural(outcome.folders, "event folder")} read: ${plural(outcome.events_new, "new event")}, ${plural(outcome.media_new, "new file")}`;
        },
      });
      refresh();
      void refreshLists("events", "media", "overview", "knowledge/summary");
    }
    setBusy(null);
  };

  return (
    <div className="rounded-[18px] border border-line p-4">
      <div className="mb-2.5 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <SchoolTag school={school} />
          <span className="text-[13.5px] font-medium">{school.name}</span>
        </div>
        {importing && school.last_sync_at ? (
          <Pill tone={failed ? "rose" : "green"} icon={failed ? <TriangleAlert /> : <Check />}>
            {failed ? "Last sync failed" : `Synced ${timeAgo(school.last_sync_at)}`}
          </Pill>
        ) : null}
      </div>
      <div className="flex gap-2">
        <Input value={value} disabled={disabled} onChange={(event) => setValue(event.target.value)} placeholder="Paste the Google Drive folder link" aria-label={`${school.short_name} Drive folder link`} />
        {changed ? (
          <Button variant="primary" loading={busy === "save"} disabled={disabled} onClick={save}>
            Save
          </Button>
        ) : importing ? (
          <Button icon={<FolderSync />} loading={busy === "sync"} disabled={disabled || !connected || !school.drive_folder_id} onClick={sync}>
            Sync now
          </Button>
        ) : school.drive_folder_url ? (
          <a href={school.drive_folder_url} target="_blank" rel="noreferrer" className="flex shrink-0 items-center gap-1 px-2 text-[13px] font-medium text-ink-soft hover:text-ink">
            Open <ExternalLink className="size-3.5" />
          </a>
        ) : null}
      </div>
      {importing && school.last_sync_status ? <p className={`mt-2 text-[12.5px] leading-snug ${failed ? "text-rose-ink" : "text-muted"}`}>{school.last_sync_status.replace(/^(ok|error): /, "")}</p> : null}
    </div>
  );
}

/** A school's folder when a Google account is connected: the platform makes and owns it. */
function OwnedFolder({ school }: { school: School }) {
  return (
    <div className="flex items-center justify-between gap-3 rounded-[18px] border border-line p-4">
      <div className="flex min-w-0 items-center gap-2">
        <SchoolTag school={school} />
        <span className="truncate text-[13.5px] text-ink-soft">{school.drive_folder_url ? "Events folder in your Drive" : "Its folder is made in your Drive when the first event is added"}</span>
      </div>
      {school.drive_folder_url ? (
        <a href={school.drive_folder_url} target="_blank" rel="noreferrer" className="flex shrink-0 items-center gap-1 text-[13px] font-medium text-ink-soft hover:text-ink">
          Open <ExternalLink className="size-3.5" />
        </a>
      ) : null}
    </div>
  );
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

export function SourcesSettings() {
  const { boot, refresh, isAdmin } = useApp();
  const router = useRouter();
  const search = useSearchParams();
  const drive = boot.providers.drive;
  const { data: status, mutate: reload } = useSWR<DriveStatus>("drive/status", {
    // Keep counting while events are on their way to Drive or to the calendar.
    refreshInterval: (latest) => (latest && [...latest.schools, ...latest.calendar.schools].some((school) => school.waiting) ? 3000 : 0),
  });
  const calendarReady = !!drive.mode && drive.calendar;
  const { data: calendarList, mutate: reloadCalendars } = useSWR<{ calendars: CalendarChoice[]; error: string | null }>(isAdmin && calendarReady ? "calendar/list" : null, { revalidateOnFocus: false });
  const [method, setMethod] = React.useState<"google" | "service">(drive.mode ?? "google");
  const [key, setKey] = React.useState("");
  const [client, setClient] = React.useState({ id: "", secret: "" });
  const [busy, setBusy] = React.useState<string | null>(null);
  const [replacing, setReplacing] = React.useState<"key" | "client" | null>(null);
  React.useEffect(() => {
    if (drive.mode) setMethod(drive.mode);
  }, [drive.mode]);

  // Coming back from Google's sign-in page.
  React.useEffect(() => {
    const outcome = search.get("google");
    if (!outcome) return;
    if (outcome === "connected") toast.success("Google account connected. Events and uploads are now copied to its Drive.");
    else toast.error(search.get("reason") ?? "The Google sign-in did not complete.", { duration: 10000 });
    const next = new URLSearchParams(window.location.search);
    next.delete("google");
    next.delete("reason");
    router.replace(`/settings?${next}`, { scroll: false });
    refresh();
    void reload();
    void reloadCalendars();
  }, [search, router, refresh, reload, reloadCalendars]);

  const saveSecret = async (name: string, body: Record<string, unknown>, done: string, mark: string) => {
    setBusy(mark);
    const saved = await attempt(() => api("settings/secret", { body: { name, ...body } }));
    setBusy(null);
    if (saved) {
      setKey("");
      setClient({ id: "", secret: "" });
      setReplacing(null);
      toast.success(done);
      refresh();
      void reload();
    }
  };
  const disconnectGoogle = async () => {
    setBusy("google-off");
    const done = await attempt(() => api("drive/oauth/disconnect", { method: "POST" }));
    setBusy(null);
    if (done) {
      toast.success("Google account disconnected");
      refresh();
      void reload();
    }
  };
  const test = async () => {
    setBusy("test");
    const result = await attempt(() => api<{ ok: boolean; message: string }>("settings/test", { body: { provider: "drive" } }));
    setBusy(null);
    if (result) (result.ok ? toast.success : toast.error)(result.message, { duration: 12000 });
  };
  const update = async (patch: Partial<AppSettings["drive"]>) => {
    const saved = await attempt(() => api("settings", { method: "PATCH", body: { drive: { ...boot.settings.drive, ...patch } } }));
    if (saved) {
      refresh();
      void reload();
    }
  };
  const copyMissing = async () => {
    setBusy("missing");
    const result = await attempt(() => api<{ queued: number }>("drive/copy-missing", { method: "POST" }));
    setBusy(null);
    if (result) toast.success(result.queued ? `Copying ${plural(result.queued, "event")} to Drive` : "Everything is already in Drive");
    void reload();
  };

  const waiting = status?.schools.reduce((sum, school) => sum + school.waiting, 0) ?? 0;
  const failed = status?.schools.reduce((sum, school) => sum + school.failed, 0) ?? 0;
  const redirect = status?.redirect_uri ?? "";

  return (
    <div className="space-y-5">
      {!isAdmin ? <Notice tone="amber">Only workspace admins can change the Drive connection.</Notice> : null}
      <Card className="p-6">
        <SectionTitle
          title="Google Drive"
          hint="Add events and upload their photos and videos here in the platform. Each event gets its own folder in Google Drive, and everything you upload is copied into it for you."
          action={
            drive.mode === "google" ? (
              <Pill tone="green" icon={<Check />}>
                Connected as {drive.google.email ?? "a Google account"}
              </Pill>
            ) : drive.mode === "service" ? (
              <Pill tone="green" icon={<Check />}>
                Connected with a service account
              </Pill>
            ) : (
              <Pill tone="outline">Not connected</Pill>
            )
          }
        />

        <div className="mt-5 max-w-[460px]">
          <Segmented
            className="w-full"
            value={method}
            onChange={setMethod}
            options={[
              { value: "google", label: "Google account" },
              { value: "service", label: "Service account" },
            ]}
          />
        </div>
        <p className="mt-2 text-[12.5px] leading-relaxed text-muted">
          {method === "google"
            ? "Best for an ordinary Drive, including a personal Gmail. You sign in once; the platform can only see the folders and files it creates itself."
            : "For a folder that lives in a shared drive. Google does not let a service account store files in an ordinary My Drive folder."}
        </p>

        {method === "google" ? (
          drive.google.connected ? (
            <div className="mt-5 flex flex-wrap items-center gap-3 rounded-[18px] bg-wash p-4">
              <span className="flex size-10 items-center justify-center rounded-full bg-surface text-green-ink shadow-soft">
                <UserRound className="size-[18px]" />
              </span>
              <div className="min-w-0 flex-1">
                <div className="text-[12.5px] text-muted">Events and uploads are saved to this account&apos;s Drive</div>
                <div className="truncate font-mono text-[13px]">{drive.google.email ?? "Google account"}</div>
              </div>
              <Button size="sm" loading={busy === "test"} onClick={test}>
                Test
              </Button>
              {isAdmin ? (
                <Button size="sm" variant="ghost" loading={busy === "google-off"} onClick={disconnectGoogle} className="text-rose-ink">
                  Disconnect
                </Button>
              ) : null}
            </div>
          ) : (
            <div className="mt-5 grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
              <Steps>
                {[
                  <>
                    In <B>Google Cloud Console</B>, create a project and enable the <B>Google Drive API</B> and the <B>Google Calendar API</B>.
                  </>,
                  <>
                    Under <B>Google Auth Platform → Audience</B>, choose <B>Internal</B> if the school uses Google Workspace: nothing more is needed. Otherwise choose External and <B>publish the app</B>; left in testing, Google ends the sign-in after seven days.
                  </>,
                  <>
                    Under <B>Clients → Create client</B>, choose <B>Web application</B> and add this as an authorised redirect URI:
                    <span className="mt-1.5 flex items-center gap-2">
                      <code className="min-w-0 flex-1 truncate rounded-lg bg-ink/[0.05] px-2 py-1 font-mono text-[12px]">{redirect || "…"}</code>
                      <Button size="sm" icon={<Copy />} disabled={!redirect} onClick={() => copyText(redirect, "Address copied")}>
                        Copy
                      </Button>
                    </span>
                  </>,
                  <>Paste the client ID and client secret here and save them. They are stored encrypted.</>,
                  <>
                    Press <B>Connect Google account</B> and agree. It asks for two things: the files this platform creates in Drive, and adding events to your calendars. With an External app Google first shows a &ldquo;not verified&rdquo; page: choose Advanced, then continue.
                  </>,
                ]}
              </Steps>
              <div className="space-y-3">
                {drive.google.clientSet && replacing !== "client" ? (
                  <div className="flex items-center justify-between gap-3 rounded-[18px] bg-wash p-4">
                    <span className="flex items-center gap-2 text-[13.5px]">
                      <Check className="size-4 text-green-ink" /> Sign-in client saved
                    </span>
                    {isAdmin ? (
                      <span className="flex gap-1">
                        <Button size="sm" variant="ghost" onClick={() => setReplacing("client")}>
                          Replace
                        </Button>
                        <Button size="sm" variant="ghost" loading={busy === "client-off"} className="text-rose-ink" onClick={() => saveSecret("google_oauth_client", { value: "" }, "Sign-in client removed", "client-off")}>
                          Remove
                        </Button>
                      </span>
                    ) : null}
                  </div>
                ) : (
                  <>
                    <Field label="Client ID">
                      <Input value={client.id} disabled={!isAdmin} onChange={(event) => setClient({ ...client, id: event.target.value })} placeholder="…apps.googleusercontent.com" autoComplete="off" />
                    </Field>
                    <Field label="Client secret">
                      <Input type="password" value={client.secret} disabled={!isAdmin} onChange={(event) => setClient({ ...client, secret: event.target.value })} autoComplete="new-password" />
                    </Field>
                    <div className="flex justify-end gap-2">
                      {replacing === "client" ? (
                        <Button variant="ghost" onClick={() => setReplacing(null)}>
                          Cancel
                        </Button>
                      ) : null}
                      <Button loading={busy === "client"} disabled={!isAdmin || !client.id.trim() || !client.secret.trim()} onClick={() => saveSecret("google_oauth_client", { client_id: client.id, client_secret: client.secret }, "Sign-in client saved", "client")}>
                        Save client
                      </Button>
                    </div>
                  </>
                )}
                <Button
                  variant="primary"
                  className="w-full"
                  icon={<Plug />}
                  disabled={!isAdmin || !drive.google.clientSet}
                  onClick={() => {
                    window.location.href = "/api/drive/oauth/start";
                  }}
                >
                  Connect Google account
                </Button>
              </div>
            </div>
          )
        ) : drive.email && replacing !== "key" ? (
          <div className="mt-5 flex flex-wrap items-center gap-3 rounded-[18px] bg-wash p-4">
            <span className="flex size-10 items-center justify-center rounded-full bg-surface text-green-ink shadow-soft">
              <Plug className="size-[18px]" />
            </span>
            <div className="min-w-0 flex-1">
              <div className="text-[12.5px] text-muted">Add this address to the shared drive as Content manager</div>
              <div className="truncate font-mono text-[13px]">{drive.email}</div>
            </div>
            <Button size="sm" icon={<Copy />} onClick={() => copyText(drive.email ?? "", "Address copied")}>
              Copy
            </Button>
            <Button size="sm" loading={busy === "test"} onClick={test}>
              Test
            </Button>
            {isAdmin ? (
              <>
                <Button size="sm" variant="ghost" onClick={() => setReplacing("key")}>
                  Replace key
                </Button>
                <Button size="sm" variant="ghost" loading={busy === "key-off"} onClick={() => saveSecret("google_service_account", { value: "" }, "Service account removed", "key-off")} className="text-rose-ink">
                  Disconnect
                </Button>
              </>
            ) : null}
          </div>
        ) : (
          <div className="mt-5 grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
            <Steps>
              {[
                <>
                  In <B>Google Cloud Console</B>, create a project and enable the <B>Google Drive API</B> and the <B>Google Calendar API</B>.
                </>,
                <>
                  Under <B>IAM → Service accounts</B>, create a service account. It needs no roles.
                </>,
                <>
                  Open it, go to <B>Keys → Add key → JSON</B>, download the file and paste all of it here.
                </>,
                <>
                  In Google Drive, put each school&apos;s events folder in a <B>shared drive</B> and add the service account&apos;s address to that drive as <B>Content manager</B>.
                </>,
                <>Paste each folder&apos;s link below.</>,
              ]}
            </Steps>
            <div>
              <Textarea rows={8} value={key} disabled={!isAdmin} onChange={(event) => setKey(event.target.value)} placeholder={'{\n  "type": "service_account",\n  "client_email": "…@….iam.gserviceaccount.com",\n  "private_key": "-----BEGIN PRIVATE KEY-----…"\n}'} className="font-mono text-[12px]" aria-label="Service account JSON key" />
              <div className="mt-2 flex justify-end gap-2">
                {replacing === "key" ? (
                  <Button variant="ghost" onClick={() => setReplacing(null)}>
                    Cancel
                  </Button>
                ) : null}
                <Button variant="primary" loading={busy === "key"} disabled={!isAdmin || key.trim().length < 50} onClick={() => saveSecret("google_service_account", { value: key }, "Service account connected", "key")}>
                  Connect Drive
                </Button>
              </div>
            </div>
          </div>
        )}

        {drive.mode === "google" && method === "service" && drive.email ? (
          <Notice className="mt-4">The connected Google account is used for copying. The service account is kept, and takes over if the Google account is disconnected.</Notice>
        ) : null}

        {drive.mode ? (
          <div className="mt-6">
            <h3 className="mb-3 text-[14px] font-medium">Events folder for each school</h3>
            <div className="grid gap-3 lg:grid-cols-2">
              {boot.schools.map((school) => (drive.mode === "google" ? <OwnedFolder key={school.id} school={school} /> : <FolderRow key={school.id} school={school} connected={drive.set} disabled={!isAdmin} importing={boot.settings.drive.importEvents} />))}
            </div>
          </div>
        ) : null}

        {failed ? (
          <Notice tone="amber" className="mt-4" action={<Button size="sm" loading={busy === "missing"} onClick={copyMissing}>Try again</Button>}>
            {plural(failed, "event")} could not be copied to Drive. Open one in the Knowledge Base to see why, or press Test above.
          </Notice>
        ) : waiting ? (
          <Notice className="mt-4">Copying {plural(waiting, "event")} to Drive…</Notice>
        ) : null}

        <div className="mt-6 rounded-[18px] bg-wash p-5">
          <h3 className="text-[14px] font-medium">How it works</h3>
          <div className="mt-3 grid gap-5 md:grid-cols-[260px_minmax(0,1fr)]">
            <pre className="rounded-2xl border border-line bg-surface p-4 font-mono text-[12px] leading-relaxed text-ink-soft">{`BGA events/\n├─ 2026-12-21 Winter Concert/\n│  ├─ Event brief   (Google Doc)\n│  ├─ Photos/\n│  └─ Videos/\n└─ 2027-01-09 Basketball Finals/\n   └─ …`}</pre>
            <ul className="space-y-2 text-[13.5px] leading-relaxed text-ink-soft">
              <li>
                Add an event in <B>Knowledge Base → Add event</B> and drop in its photos and videos. That is all there is to do.
              </li>
              <li>The platform makes a folder for the event in Drive, named with its date, writes a short brief into it, and copies every file you upload.</li>
              <li>Add more files to the event later and they are copied too. Rename the event and its folder follows.</li>
              <li>Deleting an event moves its Drive folder to Drive&apos;s bin, where it can be restored for 30 days.</li>
              {drive.mode !== "google" && boot.settings.drive.importEvents ? <li>Folders and files that someone adds straight into the Drive folder also appear here on the next sync.</li> : null}
            </ul>
          </div>
        </div>
      </Card>

      <Card className="p-6">
        <SectionTitle
          title="Google Calendar"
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
          <Notice className="mt-4">Connect Google above first. The calendar uses the same connection as Drive.</Notice>
        ) : !drive.calendar ? (
          <Notice tone="amber" className="mt-4">
            Calendar access was not given when this Google account was connected. Disconnect it above and connect again, leaving the Calendar boxes ticked on Google&apos;s page.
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

      <Card className="divide-y divide-line">
        <div className="flex items-center justify-between gap-6 px-6 py-4">
          <div>
            <div className="text-[14px] font-medium">Copy events and uploads to Drive</div>
            <div className="text-[12.5px] text-muted">Every event added here, and every photo and video uploaded to it, is saved to Google Drive as well.</div>
          </div>
          <div className="flex items-center gap-3">
            {boot.settings.drive.mirror && drive.set && isAdmin ? (
              <Button size="sm" variant="ghost" loading={busy === "missing"} onClick={copyMissing}>
                Copy anything missing
              </Button>
            ) : null}
            <Switch checked={boot.settings.drive.mirror} disabled={!isAdmin} onCheckedChange={(mirror) => update({ mirror })} label="Copy events and uploads to Drive" />
          </div>
        </div>
        {drive.mode !== "google" ? (
          <>
            <div className="flex items-center justify-between gap-6 px-6 py-4">
              <div>
                <div className="text-[14px] font-medium">Bring in what appears in the Drive folder</div>
                <div className="text-[12.5px] text-muted">Event folders and files that someone adds directly in Drive show up here. Turn it off to work from the platform only.</div>
              </div>
              <Switch checked={boot.settings.drive.importEvents} disabled={!isAdmin} onCheckedChange={(importEvents) => update({ importEvents })} label="Bring in what appears in the Drive folder" />
            </div>
            {boot.settings.drive.importEvents ? (
              <>
                <div className="flex items-center justify-between gap-6 px-6 py-4">
                  <div>
                    <div className="text-[14px] font-medium">Check Drive automatically</div>
                    <div className="text-[12.5px] text-muted">How often the server looks for new folders and files.</div>
                  </div>
                  <Select value={String(boot.settings.drive.syncMinutes)} disabled={!isAdmin} onChange={(event) => update({ syncMinutes: Number(event.target.value) })} className="w-[180px]" aria-label="Check Drive automatically">
                    <option value="15">Every 15 minutes</option>
                    <option value="30">Every 30 minutes</option>
                    <option value="60">Every hour</option>
                    <option value="360">Every 6 hours</option>
                    <option value="0">Only when I press Sync</option>
                  </Select>
                </div>
                <div className="flex items-center justify-between gap-6 px-6 py-4">
                  <div>
                    <div className="text-[14px] font-medium">Let Claude read event notes</div>
                    <div className="text-[12.5px] text-muted">For folders made in Drive: turns their notes into a clean title, date, purpose and description, and suggests which events to highlight.</div>
                  </div>
                  <Switch checked={boot.settings.drive.aiExtract} disabled={!isAdmin} onCheckedChange={(aiExtract) => update({ aiExtract })} label="Let Claude read event notes" />
                </div>
                <div className="flex items-center justify-between gap-6 px-6 py-4">
                  <div>
                    <div className="text-[14px] font-medium">Describe new photos as they arrive</div>
                    <div className="text-[12.5px] text-muted">Claude looks at up to 40 new photos per sync so they are searchable and well chosen. Uses API credit; off by default.</div>
                  </div>
                  <Switch checked={boot.settings.drive.autoAnalyzeImages} disabled={!isAdmin} onCheckedChange={(autoAnalyzeImages) => update({ autoAnalyzeImages })} label="Describe new photos as they arrive" />
                </div>
              </>
            ) : null}
          </>
        ) : null}
      </Card>
    </div>
  );
}
