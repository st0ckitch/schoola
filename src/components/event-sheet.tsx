"use client";

import { CalendarDays, Clapperboard, ExternalLink, FolderSync, Images, ScanEye, Sparkles, Star, Trash2, Upload } from "lucide-react";
import { useRouter } from "next/navigation";
import * as React from "react";
import { toast } from "sonner";
import useSWR from "swr";
import type { EventItem, Job, MediaItem } from "@/lib/types";
import { api, attempt, followJob } from "@/lib/client";
import { dateRange, plural, relativeDay, timeAgo } from "@/lib/format";
import { SchoolTag } from "./brand";
import { MediaLightbox, MediaTile } from "./media";
import { useApp, useRefresh } from "./providers";
import { Button, Confirm, Field, Input, Notice, Pill, Sheet, Skeleton, Switch, Textarea } from "./ui";

const TEXT_FIELDS = ["title", "starts_on", "ends_on", "time_text", "location", "category", "purpose", "description", "audience", "key_messages"] as const;
type TextField = (typeof TEXT_FIELDS)[number];

export function EventSheet({ eventId, onClose }: { eventId: string | null; onClose: () => void }) {
  const router = useRouter();
  const { schoolById } = useApp();
  const refresh = useRefresh();
  const { data, mutate } = useSWR<{ event: EventItem; media: MediaItem[] }>(eventId ? `events/${eventId}` : null);
  const [draft, setDraft] = React.useState<Partial<Record<TextField, string>>>({});
  const [saving, setSaving] = React.useState(false);
  const [busy, setBusy] = React.useState<"analyse" | "upload" | null>(null);
  const [preview, setPreview] = React.useState<MediaItem | null>(null);
  const [confirmDelete, setConfirmDelete] = React.useState(false);
  const fileInput = React.useRef<HTMLInputElement>(null);

  React.useEffect(() => setDraft({}), [eventId]);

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

  const upload = async (files: FileList | null) => {
    if (!event || !files?.length) return;
    setBusy("upload");
    const form = new FormData();
    for (const file of files) form.append("files", file);
    const created = await attempt(() => api<MediaItem[]>(`events/${event.id}/media`, { form }));
    if (created) toast.success(`Uploaded ${plural(created.length, "file")}`);
    if (fileInput.current) fileInput.current.value = "";
    setBusy(null);
    await after();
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
              <Pill tone="outline" icon={event.source === "drive" ? <FolderSync /> : undefined}>
                {event.source === "drive" ? "From Drive" : "Added by hand"}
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
            <div className="flex items-center justify-between gap-4 rounded-[20px] border border-line bg-wash/70 p-4">
              <div className="flex items-start gap-3">
                <span className={`mt-0.5 flex size-9 items-center justify-center rounded-full ${event.highlight ? "bg-lime text-ink" : "bg-ink/[0.05] text-muted"}`}>
                  <Star className="size-4" />
                </span>
                <div>
                  <div className="text-[14px] font-medium">Highlight on social media</div>
                  <p className="mt-0.5 text-[12.5px] leading-snug text-muted">
                    {event.highlight ? "Gets a full arc: teaser, day-of coverage and a video-led recap." : "Off: the planner gives this event one light post at most."}
                  </p>
                </div>
              </div>
              <Switch checked={event.highlight} onCheckedChange={setHighlight} label="Highlight on social media" />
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
              ) : null}
            </section>

            <section>
              <div className="mb-3 flex items-center justify-between gap-3">
                <div>
                  <h3 className="text-[15px] font-medium">Media</h3>
                  <p className="text-[12.5px] text-muted">
                    {plural(media.filter((item) => item.kind === "image").length, "photo")}, {plural(media.filter((item) => item.kind === "video").length, "video")}
                    {media.length ? ` · ${media.length - pending} analysed` : ""}
                  </p>
                </div>
                <div className="flex gap-2">
                  <input ref={fileInput} type="file" multiple accept="image/*,video/*" hidden onChange={(input) => upload(input.target.files)} />
                  <Button size="sm" icon={<Upload />} loading={busy === "upload"} onClick={() => fileInput.current?.click()}>
                    Upload
                  </Button>
                  <Button size="sm" icon={<ScanEye />} loading={busy === "analyse"} disabled={!media.length} onClick={analyse}>
                    {pending ? `Analyse ${pending}` : "Analysed"}
                  </Button>
                </div>
              </div>
              {media.length ? (
                <div className="grid grid-cols-4 gap-2.5 sm:grid-cols-5">
                  {media.map((item) => (
                    <MediaTile key={item.id} item={item} onOpen={() => setPreview(item)} />
                  ))}
                </div>
              ) : (
                <div className="flex flex-col items-center rounded-[20px] border border-dashed border-line-strong px-6 py-10 text-center">
                  <Images className="mb-3 size-5 text-faint" />
                  <p className="text-[13.5px] text-muted">{event.source === "drive" ? "The Drive folder has no photos or videos yet. They appear here after the next sync." : "Upload photos and videos, or keep them in the school's Drive folder."}</p>
                </div>
              )}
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
            void refresh("events", "overview", "knowledge/summary");
            onClose();
          }
        }}
      >
        “{event?.title}” and its uploaded media will be removed from the workspace. Files in Google Drive are not touched{event?.source === "drive" ? ", and the event comes back on the next sync while its folder exists" : ""}.
      </Confirm>
    </>
  );
}
