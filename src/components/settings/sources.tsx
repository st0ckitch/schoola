"use client";

import { Check, Copy, FolderSync, Plug, TriangleAlert } from "lucide-react";
import * as React from "react";
import { toast } from "sonner";
import type { AppSettings, Job, School } from "@/lib/types";
import { api, attempt, copyText, followJob } from "@/lib/client";
import { plural, timeAgo } from "@/lib/format";
import { SchoolTag } from "../brand";
import { useApp, useRefresh } from "../providers";
import { Button, Card, Input, Notice, Pill, SectionTitle, Select, Switch, Textarea } from "../ui";

function FolderRow({ school, connected, disabled }: { school: School; connected: boolean; disabled: boolean }) {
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
        {school.last_sync_at ? (
          <Pill tone={failed ? "rose" : "green"} icon={failed ? <TriangleAlert /> : <Check />}>
            {failed ? "Last sync failed" : `Synced ${timeAgo(school.last_sync_at)}`}
          </Pill>
        ) : school.drive_folder_id ? (
          <Pill tone="amber">Not synced yet</Pill>
        ) : null}
      </div>
      <div className="flex gap-2">
        <Input value={value} disabled={disabled} onChange={(event) => setValue(event.target.value)} placeholder="Paste the Google Drive folder link" aria-label={`${school.short_name} Drive folder link`} />
        {changed ? (
          <Button variant="primary" loading={busy === "save"} disabled={disabled} onClick={save}>
            Save
          </Button>
        ) : (
          <Button icon={<FolderSync />} loading={busy === "sync"} disabled={disabled || !connected || !school.drive_folder_id} onClick={sync}>
            Sync now
          </Button>
        )}
      </div>
      {school.last_sync_status ? <p className={`mt-2 text-[12.5px] leading-snug ${failed ? "text-rose-ink" : "text-muted"}`}>{school.last_sync_status.replace(/^(ok|error): /, "")}</p> : null}
    </div>
  );
}

export function SourcesSettings() {
  const { boot, refresh, isAdmin } = useApp();
  const [key, setKey] = React.useState("");
  const [busy, setBusy] = React.useState<"save" | "test" | "remove" | null>(null);
  const [replacing, setReplacing] = React.useState(false);
  const drive = boot.providers.drive;

  const saveKey = async (value: string | null) => {
    setBusy(value ? "save" : "remove");
    const saved = await attempt(() => api("settings/secret", { body: { name: "google_service_account", value } }));
    setBusy(null);
    if (saved) {
      setKey("");
      setReplacing(false);
      toast.success(value ? "Google Drive connected" : "Google Drive disconnected");
      refresh();
    }
  };
  const test = async () => {
    setBusy("test");
    const result = await attempt(() => api<{ ok: boolean; message: string }>("settings/test", { body: { provider: "drive" } }));
    setBusy(null);
    if (result) (result.ok ? toast.success : toast.error)(result.message, { duration: 8000 });
  };
  const update = async (patch: Partial<AppSettings["drive"]>) => {
    const saved = await attempt(() => api("settings", { method: "PATCH", body: { drive: { ...boot.settings.drive, ...patch } } }));
    if (saved) refresh();
  };

  return (
    <div className="space-y-5">
      {!isAdmin ? <Notice tone="amber">Only workspace admins can change knowledge sources.</Notice> : null}
      <Card className="p-6">
        <SectionTitle
          title="Google Drive"
          hint="The brain reads each school's events folder: every sub-folder becomes an event, with its notes, photos and videos."
          action={drive.set ? <Pill tone="green" icon={<Check />}>Connected</Pill> : <Pill tone="outline">Not connected</Pill>}
        />

        {drive.set && !replacing ? (
          <div className="mt-5 flex flex-wrap items-center gap-3 rounded-[18px] bg-wash p-4">
            <span className="flex size-10 items-center justify-center rounded-full bg-surface text-green-ink shadow-soft">
              <Plug className="size-[18px]" />
            </span>
            <div className="min-w-0 flex-1">
              <div className="text-[12.5px] text-muted">Share each events folder with this address, as Viewer</div>
              <div className="truncate font-mono text-[13px]">{drive.email}</div>
            </div>
            <Button size="sm" icon={<Copy />} onClick={() => copyText(drive.email ?? "", "Address copied")}>
              Copy
            </Button>
            <Button size="sm" loading={busy === "test"} onClick={test}>
              Test
            </Button>
            {isAdmin && drive.source === "settings" ? (
              <>
                <Button size="sm" variant="ghost" onClick={() => setReplacing(true)}>
                  Replace key
                </Button>
                <Button size="sm" variant="ghost" loading={busy === "remove"} onClick={() => saveKey(null)} className="text-rose-ink">
                  Disconnect
                </Button>
              </>
            ) : null}
            {drive.source === "env" ? <span className="text-[12px] text-faint">Set through the server environment</span> : null}
          </div>
        ) : (
          <div className="mt-5 grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
            <ol className="space-y-3 text-[13.5px] leading-relaxed text-ink-soft">
              {[
                <>In <span className="font-medium text-ink">Google Cloud Console</span>, create a project and enable the <span className="font-medium text-ink">Google Drive API</span>.</>,
                <>Under <span className="font-medium text-ink">IAM → Service accounts</span>, create a service account. It needs no roles.</>,
                <>Open it, go to <span className="font-medium text-ink">Keys → Add key → JSON</span>, and download the file.</>,
                <>Paste the whole file here. The key is stored encrypted and only ever read by this server.</>,
                <>Share each school&apos;s events folder with the service account&apos;s address, as <span className="font-medium text-ink">Viewer</span>.</>,
              ].map((step, index) => (
                <li key={index} className="flex gap-3">
                  <span className="mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full bg-ink/[0.06] text-[11px] font-semibold">{index + 1}</span>
                  <span>{step}</span>
                </li>
              ))}
            </ol>
            <div>
              <Textarea rows={8} value={key} disabled={!isAdmin} onChange={(event) => setKey(event.target.value)} placeholder={'{\n  "type": "service_account",\n  "client_email": "…@….iam.gserviceaccount.com",\n  "private_key": "-----BEGIN PRIVATE KEY-----…"\n}'} className="font-mono text-[12px]" aria-label="Service account JSON key" />
              <div className="mt-2 flex justify-end gap-2">
                {replacing ? (
                  <Button variant="ghost" onClick={() => setReplacing(false)}>
                    Cancel
                  </Button>
                ) : null}
                <Button variant="primary" loading={busy === "save"} disabled={!isAdmin || key.trim().length < 50} onClick={() => saveKey(key)}>
                  Connect Drive
                </Button>
              </div>
            </div>
          </div>
        )}

        <div className="mt-6">
          <h3 className="mb-3 text-[14px] font-medium">Events folder for each school</h3>
          <div className="grid gap-3 lg:grid-cols-2">
            {boot.schools.map((school) => (
              <FolderRow key={school.id} school={school} connected={drive.set} disabled={!isAdmin} />
            ))}
          </div>
        </div>

        <div className="mt-6 rounded-[18px] bg-wash p-5">
          <h3 className="text-[14px] font-medium">How to arrange the folder</h3>
          <div className="mt-3 grid gap-5 md:grid-cols-[260px_minmax(0,1fr)]">
            <pre className="rounded-2xl border border-line bg-surface p-4 font-mono text-[12px] leading-relaxed text-ink-soft">
              {`BGA Events/\n├─ 2026-12-21 Winter Concert/\n│  ├─ Event brief   (Google Doc)\n│  ├─ Photos/\n│  └─ Videos/\n└─ 2027-01-09 Basketball Finals/\n   └─ …`}
            </pre>
            <ul className="space-y-2 text-[13.5px] leading-relaxed text-ink-soft">
              <li>One sub-folder per event. Put the date in its name and the brain picks it up.</li>
              <li>A Google Doc or text file inside becomes the event&apos;s notes: what it is, why it matters, what to film.</li>
              <li>Photos and videos anywhere inside the event folder become its media. Sub-folders like “Photos” and “Videos” are fine.</li>
              <li>Folders named after a year, term or month are treated as groupings and searched for events inside.</li>
              <li>New folders and files appear in Knowledge Base on the next sync. Fields you edit by hand are never overwritten.</li>
            </ul>
          </div>
        </div>
      </Card>

      <Card className="divide-y divide-line">
        <div className="flex items-center justify-between gap-6 px-6 py-4">
          <div>
            <div className="text-[14px] font-medium">Check Drive automatically</div>
            <div className="text-[12.5px] text-muted">How often the server looks for new folders and files.</div>
          </div>
          <Select value={String(boot.settings.drive.syncMinutes)} disabled={!isAdmin} onChange={(event) => update({ syncMinutes: Number(event.target.value) })} className="w-[180px]">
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
            <div className="text-[12.5px] text-muted">Turns the notes in each folder into a clean title, date, purpose and description, and suggests which events to highlight.</div>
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
      </Card>
    </div>
  );
}
