"use client";

import { CalendarDays, CalendarSync, Check, Clapperboard, CloudUpload, ExternalLink, FolderSync, Megaphone, Newspaper, ScanEye, Sparkles, Star, Trash2, TriangleAlert, Upload } from "lucide-react";
import { useRouter } from "next/navigation";
import * as React from "react";
import { toast } from "sonner";
import useSWR from "swr";
import type { EventItem, Job, MediaItem } from "@/lib/types";
import { api, attempt, followJob } from "@/lib/client";
import { dateRange, plural, relativeDay, timeAgo } from "@/lib/format";
import { enqueueUploads, useUploads } from "@/lib/uploads";
import { SchoolTag } from "./brand";
import { MediaLightbox, MediaTile } from "./media";
import { useApp, useRefresh } from "./providers";
import { Button, Confirm, Field, Input, Notice, Pill, Sheet, Skeleton, Spinner, Switch, Textarea } from "./ui";
import { UploadList, UploadZone } from "./upload";

/** Where the event's copy in Google Drive stands. Says nothing when Drive is not in use. */
function DriveCopy({ event, onRetry }: { event: EventItem; onRetry: () => void }) {
  const link = event.drive_url ? (
    <a href={event.drive_url} target="_blank" rel="noreferrer" className="flex shrink-0 items-center gap-1 font-medium text-ink-soft hover:text-ink">
      Open folder <ExternalLink className="size-3.5" />
    </a>
  ) : null;
  if (event.drive_state === "error") {
    return (
      <div className="flex items-start justify-between gap-3 rounded-2xl bg-amber-wash px-4 py-3 text-[12.5px] leading-relaxed text-amber-ink">
        <span className="flex min-w-0 items-start gap-2">
          <TriangleAlert className="mt-0.5 size-3.5 shrink-0" />
          <span>Not copied to Google Drive. {event.drive_error}</span>
        </span>
        <button onClick={onRetry} className="shrink-0 font-medium underline underline-offset-2">
          Try again
        </button>
      </div>
    );
  }
  if (event.drive_state === "pending") {
    return (
      <div className="flex items-center justify-between gap-3 rounded-2xl bg-wash px-4 py-3 text-[12.5px] text-muted">
        <span className="flex items-center gap-2">
          <Spinner className="size-3.5" /> Copying to Google Drive
        </span>
        {link}
      </div>
    );
  }
  if (event.drive_state === "synced") {
    return (
      <div className="flex items-center justify-between gap-3 rounded-2xl bg-wash px-4 py-3 text-[12.5px] text-muted">
        <span className="flex items-center gap-2">
          <Check className="size-3.5 text-green-ink" /> Saved to Google Drive, with its photos and videos
        </span>
        {link}
      </div>
    );
  }
  return null;
}

/** Where the event's entry in Google Calendar stands. Says nothing when no calendar is in use. */
function CalendarEntry({ event, calendar, onRetry }: { event: EventItem; calendar: string | null; onRetry: () => void }) {
  if (event.source !== "manual") return null;
  if (event.calendar_state === "error") {
    return (
      <div className="flex items-start justify-between gap-3 rounded-2xl bg-amber-wash px-4 py-3 text-[12.5px] leading-relaxed text-amber-ink">
        <span className="flex min-w-0 items-start gap-2">
          <TriangleAlert className="mt-0.5 size-3.5 shrink-0" />
          <span>Not added to Google Calendar. {event.calendar_error}</span>
        </span>
        <button onClick={onRetry} className="shrink-0 font-medium underline underline-offset-2">
          Try again
        </button>
      </div>
    );
  }
  if (event.calendar_state === "pending") {
    return (
      <div className="flex items-center gap-2 rounded-2xl bg-wash px-4 py-3 text-[12.5px] text-muted">
        <Spinner className="size-3.5" /> Adding to Google Calendar
      </div>
    );
  }
  if (event.calendar_state === "synced") {
    return (
      <div className="flex items-center justify-between gap-3 rounded-2xl bg-wash px-4 py-3 text-[12.5px] text-muted">
        <span className="flex min-w-0 items-center gap-2">
          <Check className="size-3.5 shrink-0 text-green-ink" />
          <span className="truncate">In Google Calendar{calendar ? `: ${calendar}` : ""}</span>
        </span>
        {event.calendar_url ? (
          <a href={event.calendar_url} target="_blank" rel="noreferrer" className="flex shrink-0 items-center gap-1 font-medium text-ink-soft hover:text-ink">
            Open in Calendar <ExternalLink className="size-3.5" />
          </a>
        ) : null}
      </div>
    );
  }
  if (calendar && !event.starts_on) {
    return <div className="rounded-2xl bg-wash px-4 py-3 text-[12.5px] text-muted">Set a start date and this event is put in Google Calendar ({calendar}).</div>;
  }
  return null;
}

const TEXT_FIELDS = ["title", "starts_on", "ends_on", "time_text", "location", "category", "purpose", "description", "audience", "key_messages"] as const;
type TextField = (typeof TEXT_FIELDS)[number];

export function EventSheet({ eventId, onClose }: { eventId: string | null; onClose: () => void }) {
  const router = useRouter();
  const { schoolById } = useApp();
  const refresh = useRefresh();
  const uploads = useUploads(eventId);
  const uploading = uploads.some((item) => item.state === "waiting" || item.state === "sending");
  // Once an event is deleted its panel stops asking the server about it.
  const [gone, setGone] = React.useState<string | null>(null);
  const { data, mutate } = useSWR<{ event: EventItem; media: MediaItem[] }>(eventId && eventId !== gone ? `events/${eventId}` : null, {
    // Keep watching while files are on their way to the server or to Drive.
    refreshInterval: (latest) => (uploading || latest?.event.drive_state === "pending" || latest?.event.calendar_state === "pending" ? 3000 : 0),
  });
  const [draft, setDraft] = React.useState<Partial<Record<TextField, string>>>({});
  const [saving, setSaving] = React.useState(false);
  const [busy, setBusy] = React.useState<"analyse" | null>(null);
  const [preview, setPreview] = React.useState<MediaItem | null>(null);
  const [confirmDelete, setConfirmDelete] = React.useState(false);
  const fileInput = React.useRef<HTMLInputElement>(null);

  React.useEffect(() => setDraft({}), [eventId]);
  // The lists are reloaded only after the panel has let go of the deleted event.
  React.useEffect(() => {
    if (gone) void refresh("events", "overview", "knowledge/summary");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gone]);

  const event = data?.event;
  const media = data?.media ?? [];
  const dirty = Object.keys(draft).length > 0;
  const value = (key: TextField) => draft[key] ?? ((event?.[key] as string | null) ?? "");
  const set = (key: TextField) => (input: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    const next = input.target.value;
    setDraft((current) => {
      const copy = { ...current };
      if (next === ((event?.[key] as string | null) ?? "")) delete copy[key];
      else copy[key] = next;
      return copy;
    });
  };
  const after = async () => {
    await mutate();
    void refresh("events", "overview", "knowledge/summary");
  };

  const save = async () => {
    if (!event) return;
    setSaving(true);
    const body = Object.fromEntries(Object.entries(draft).map(([key, text]) => [key, text === "" && key !== "title" ? null : text]));
    const saved = await attempt(() => api(`events/${event.id}`, { method: "PATCH", body }));
    setSaving(false);
    if (saved) {
      setDraft({});
      toast.success("Event saved");
      await after();
    }
  };

  const setHighlight = async (highlight: boolean) => {
    if (!event) return;
    void mutate({ event: { ...event, highlight }, media }, { revalidate: false });
    await attempt(() => api(`events/${event.id}`, { method: "PATCH", body: { highlight } }));
    await after();
  };

  const setSponsored = async (sponsored: boolean) => {
    if (!event) return;
    void mutate({ event: { ...event, sponsored }, media }, { revalidate: false });
    await attempt(() => api(`events/${event.id}`, { method: "PATCH", body: { sponsored } }));
    await after();
  };

  const analyse = async () => {
    if (!event) return;
    setBusy("analyse");
    const result = await attempt(() => api<{ job: Job | null; message?: string }>("media/analyze", { body: { event_id: event.id } }));
    if (result?.job) {
      await followJob(result.job, {
        title: "The brain is looking at the media",
        done: (job) => {
          const outcome = job.result as { analysed: number; failures: string[] };
          return outcome.failures.length ? `Analysed ${outcome.analysed}. ${outcome.failures[0]}` : `Analysed ${plural(outcome.analysed, "file")}`;
        },
      });
      await after();
    } else if (result?.message) toast.info(result.message);
    setBusy(null);
  };

  const upload = (files: File[]) => {
    if (!event || !files.length) return;
    enqueueUploads(event.id, event.title, files);
  };

  const retryCopy = async () => {
    if (!event) return;
    await attempt(() => api(`events/${event.id}/copy-to-drive`, { method: "POST" }));
    await mutate();
  };

  const school = schoolById(event?.school_id);
  const pending = media.filter((item) => !item.analyzed_at).length;

  return (
    <>
      <Sheet
        open={!!eventId}
        onOpenChange={(open) => !open && onClose()}
        width={720}
        title={event?.title ?? "Event"}
        eyebrow={
          event ? (
            <>
              <SchoolTag school={school} />
              <Pill tone="outline" icon={<CalendarDays />}>
                {dateRange(event.starts_on, event.ends_on)}
                {event.starts_on ? ` · ${relativeDay(event.starts_on)}` : ""}
              </Pill>
              <Pill tone="outline" icon={event.source === "drive" ? <FolderSync /> : event.source === "calendar" ? <CalendarSync /> : event.source === "newsletter" ? <Newspaper /> : event.drive_state === "synced" ? <CloudUpload /> : undefined}>
                {event.source === "drive"
                  ? "From Drive"
                  : event.source === "calendar"
                    ? `From ${event.source_name ?? "a calendar"}`
                    : event.source === "newsletter"
                      ? `From ${event.source_name ?? "a newsletter"}`
                      : event.drive_state === "synced"
                        ? "Added here · saved to Drive"
                        : "Added here"}
              </Pill>
            </>
          ) : null
        }
        footer={
          event ? (
            <>
              <Button variant="ghost" size="icon" aria-label="Delete event" onClick={() => setConfirmDelete(true)} className="text-muted hover:text-rose-ink">
                <Trash2 />
              </Button>
              <div className="flex flex-wrap items-center justify-end gap-2">
                {dirty ? (
                  <>
                    <Button variant="ghost" onClick={() => setDraft({})}>
                      Discard
                    </Button>
                    <Button variant="primary" loading={saving} onClick={save}>
                      Save changes
                    </Button>
                  </>
                ) : (
                  <>
                    <Button icon={<Clapperboard />} onClick={() => router.push(`/briefs?new=1&event=${event.id}`)}>
                      Brief
                    </Button>
                    <Button icon={<Sparkles />} onClick={() => router.push(`/studio?new=1&event=${event.id}`)}>
                      New post
                    </Button>
                    <Button variant="accent" icon={<CalendarDays />} onClick={() => router.push(`/planner?plan=1&event=${event.id}`)}>
                      Plan posts
                    </Button>
                  </>
                )}
              </div>
            </>
          ) : null
        }
      >
        {!event ? (
          <div className="space-y-4">
            <Skeleton className="h-20" />
            <Skeleton className="h-40" />
            <Skeleton className="h-52" />
          </div>
        ) : (
          <div className="space-y-7">
            <div className="divide-y divide-line rounded-[20px] border border-line bg-wash/70">
              <div className="flex items-center justify-between gap-4 p-4">
                <div className="flex items-start gap-3">
                  <span className={`mt-0.5 flex size-9 items-center justify-center rounded-full ${event.highlight ? "bg-lime text-ink" : "bg-ink/[0.05] text-muted"}`}>
                    <Star className="size-4" />
                  </span>
                  <div>
                    <div className="text-[14px] font-medium">Highlight on social media</div>
                    <p className="mt-0.5 text-[12.5px] leading-snug text-muted">
                      {event.highlight ? "Comes first in the plan, with a reel wherever footage allows. Still one post: one event, one visual." : "Off: the planner gives it a post only when there is something worth saying."}
                    </p>
                  </div>
                </div>
                <Switch checked={event.highlight} onCheckedChange={setHighlight} label="Highlight on social media" />
              </div>
              <div className="flex items-center justify-between gap-4 p-4">
                <div className="flex items-start gap-3">
                  <span className={`mt-0.5 flex size-9 items-center justify-center rounded-full ${event.sponsored ? "bg-lime text-ink" : "bg-ink/[0.05] text-muted"}`}>
                    <Megaphone className="size-4" />
                  </span>
                  <div>
                    <div className="text-[14px] font-medium">Sponsored</div>
                    <p className="mt-0.5 text-[12.5px] leading-snug text-muted">
                      {event.sponsored ? "Its post is promoted with paid reach, so it can be a carousel." : "Off: a reel or a static post. Carousels are only for sponsored events."}
                    </p>
                  </div>
                </div>
                <Switch checked={!!event.sponsored} onCheckedChange={setSponsored} label="Sponsored" />
              </div>
            </div>

            {!event.highlight && event.suggest_highlight && event.suggest_reason ? (
              <Notice tone="violet" icon={<Sparkles />} action={<Button size="sm" onClick={() => setHighlight(true)}>Highlight</Button>}>
                <span className="font-medium">The brain suggests highlighting this.</span> {event.suggest_reason}
              </Notice>
            ) : null}

            <section className="space-y-4">
              <Field label="Event name">
                <Input value={value("title")} onChange={set("title")} />
              </Field>
              <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
                <Field label="Starts">
                  <Input type="date" value={value("starts_on")} onChange={set("starts_on")} />
                </Field>
                <Field label="Ends" hint="optional">
                  <Input type="date" value={value("ends_on")} onChange={set("ends_on")} />
                </Field>
                <Field label="Time">
                  <Input value={value("time_text")} onChange={set("time_text")} placeholder="18:30–20:00" />
                </Field>
                <Field label="Type">
                  <Input value={value("category")} onChange={set("category")} placeholder="Concert" />
                </Field>
              </div>
              <Field label="Purpose" hint="Why the school holds it">
                <Textarea autoGrow rows={2} value={value("purpose")} onChange={set("purpose")} placeholder="What is this event for? The brain uses this to decide the angle of every post." />
              </Field>
              <Field label="What happens">
                <Textarea autoGrow rows={3} value={value("description")} onChange={set("description")} placeholder="Who takes part, what the audience will see, anything worth showing." />
              </Field>
              <div className="grid gap-4 md:grid-cols-2">
                <Field label="Location">
                  <Input value={value("location")} onChange={set("location")} />
                </Field>
                <Field label="Audience">
                  <Input value={value("audience")} onChange={set("audience")} placeholder="Parents, prospective families…" />
                </Field>
              </div>
              <Field label="Key messages">
                <Textarea autoGrow rows={2} value={value("key_messages")} onChange={set("key_messages")} placeholder="The two or three things every post about this event should get across." />
              </Field>
              {event.source === "drive" ? (
                <div className="flex items-center justify-between gap-3 rounded-2xl bg-wash px-4 py-3 text-[12.5px] text-muted">
                  <span className="min-w-0 truncate">
                    Synced from Drive{event.drive_path ? `: ${event.drive_path}` : ""}
                    {event.synced_at ? ` · ${timeAgo(event.synced_at)}` : ""}
                    {event.locked.length ? ". Fields you edit here are kept on the next sync." : ""}
                  </span>
                  {event.drive_url ? (
                    <a href={event.drive_url} target="_blank" rel="noreferrer" className="flex shrink-0 items-center gap-1 font-medium text-ink-soft hover:text-ink">
                      Open folder <ExternalLink className="size-3.5" />
                    </a>
                  ) : null}
                </div>
              ) : event.source === "calendar" || event.source === "newsletter" ? (
                <>
                  <div className="flex items-center justify-between gap-3 rounded-2xl bg-wash px-4 py-3 text-[12.5px] leading-relaxed text-muted">
                    <span className="min-w-0">
                      {event.import_source_id && event.source_name ? `Fetched from “${event.source_name}” and kept up to date.` : event.source === "calendar" ? "Fetched from a calendar." : "Read from a newsletter."}{" "}
                      {event.locked.length ? "What you changed here is kept." : "What you change here is kept; if you delete it, it is not fetched again."}
                    </span>
                    {event.external_url ? (
                      <a href={event.external_url} target="_blank" rel="noreferrer" className="flex shrink-0 items-center gap-1 font-medium text-ink-soft hover:text-ink">
                        {event.source === "calendar" ? "Open in calendar" : "Open newsletter"} <ExternalLink className="size-3.5" />
                      </a>
                    ) : null}
                  </div>
                  <DriveCopy event={event} onRetry={retryCopy} />
                </>
              ) : (
                <DriveCopy event={event} onRetry={retryCopy} />
              )}
              <CalendarEntry event={event} calendar={school?.calendar_id ? (school.calendar_name ?? "the school's calendar") : null} onRetry={retryCopy} />
            </section>

            <section
              onDragOver={(dragged) => {
                if (dragged.dataTransfer.types.includes("Files")) dragged.preventDefault();
              }}
              onDrop={(dropped) => {
                dropped.preventDefault();
                upload([...dropped.dataTransfer.files]);
              }}
            >
              <div className="mb-3 flex items-center justify-between gap-3">
                <div>
                  <h3 className="text-[15px] font-medium">Media</h3>
                  <p className="text-[12.5px] text-muted">
                    {plural(media.filter((item) => item.kind === "image").length, "photo")}, {plural(media.filter((item) => item.kind === "video").length, "video")}
                    {media.length ? ` · ${media.length - pending} analysed` : ""}
                  </p>
                </div>
                <div className="flex gap-2">
                  <input
                    ref={fileInput}
                    type="file"
                    multiple
                    accept="image/*,video/*"
                    hidden
                    aria-label="Add photos and videos"
                    onChange={(input) => {
                      upload([...(input.target.files ?? [])]);
                      input.target.value = "";
                    }}
                  />
                  <Button size="sm" icon={<Upload />} onClick={() => fileInput.current?.click()}>
                    Add photos and videos
                  </Button>
                  <Button size="sm" icon={<ScanEye />} loading={busy === "analyse"} disabled={!media.length} onClick={analyse}>
                    {pending ? `Analyse ${pending}` : "Analysed"}
                  </Button>
                </div>
              </div>
              <UploadList eventId={event.id} className="mb-3" />
              {media.length ? (
                <div className="grid grid-cols-4 gap-2.5 sm:grid-cols-5">
                  {media.map((item) => (
                    <MediaTile key={item.id} item={item} onOpen={() => setPreview(item)} />
                  ))}
                </div>
              ) : uploads.length ? null : (
                <UploadZone onFiles={upload} />
              )}
              {media.length ? <p className="mt-2.5 text-[12.5px] text-muted">Posts about this event are always built on these pictures. Drop more files anywhere on this panel to add them.</p> : null}
            </section>
          </div>
        )}
      </Sheet>
      <MediaLightbox item={preview} onClose={() => setPreview(null)} />
      <Confirm
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title="Delete this event?"
        onConfirm={async () => {
          if (!event) return;
          const done = await attempt(() => api(`events/${event.id}`, { method: "DELETE" }));
          if (done) {
            toast.success("Event deleted");
            setGone(event.id);
            onClose();
          }
        }}
      >
        “{event?.title}” and its uploaded media will be removed from the workspace.{" "}
        {event?.source === "drive"
          ? "Its files in Google Drive are not touched, and the event comes back on the next sync while its folder exists."
          : event?.drive_folder_id
            ? "Its folder in Google Drive moves to Drive's bin, where it can be restored for 30 days."
            : ""}
        {event?.import_source_id ? " It will not be fetched again; nothing changes in the calendar or newsletter it came from." : ""}
      </Confirm>
    </>
  );
}
