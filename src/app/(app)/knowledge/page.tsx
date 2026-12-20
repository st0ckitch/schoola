"use client";

import { CalendarSync, FileUp, FolderSync, Images, Library, Newspaper, Plus, Search, Sparkles, Star, X } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import * as React from "react";
import { toast } from "sonner";
import useSWR from "swr";
import { SchoolTag } from "@/components/brand";
import { EventSheet } from "@/components/event-sheet";
import { MediaLightbox, MediaTile } from "@/components/media";
import { UploadZone } from "@/components/upload";
import { enqueueUploads } from "@/lib/uploads";
import { useApp, useRefresh } from "@/components/providers";
import { PageBody, PageHeader } from "@/components/shell";
import { Button, Card, EmptyState, Field, Input, Markdown, Modal, Notice, Pill, Segmented, Skeleton, TabBar, Textarea, Tooltip } from "@/components/ui";
import type { Asset, EventItem, Job, MediaItem, School } from "@/lib/types";
import { api, attempt, followJob } from "@/lib/client";
import { cn } from "@/lib/cn";
import { dateRange, plural, relativeDay, timeAgo } from "@/lib/format";

type Tab = "events" | "media" | "brand";

interface Summary {
  events: number;
  highlighted: number;
  photos: number;
  videos: number;
  analysed: number;
  posts: number;
  instructions: number;
  assets: number;
}

// ---- Events -------------------------------------------------------------------------------

function AddEventModal({ open, onClose, onCreated }: { open: boolean; onClose: () => void; onCreated: (event: EventItem) => void }) {
  const { boot, current } = useApp();
  const empty = { school_id: "", title: "", starts_on: "", ends_on: "", time_text: "", location: "", category: "", purpose: "", description: "", highlight: false };
  const [form, setForm] = React.useState(empty);
  const [files, setFiles] = React.useState<File[]>([]);
  const [busy, setBusy] = React.useState(false);
  const refreshLists = useRefresh();
  const listing = React.useRef<HTMLInputElement>(null);
  // A newsletter or a picture of a calendar: the brain reads the events out of it.
  const readFile = async (file: File | undefined) => {
    if (!file) return;
    const body = new FormData();
    body.set("school_id", form.school_id);
    body.set("file", file);
    const started = await attempt(() => api<{ job: Job }>("events/read-file", { form: body }));
    if (!started) return;
    onClose();
    await followJob(started.job, {
      title: `Reading “${file.name}”`,
      done: (job) => {
        const result = job.result as { found: number; added: number; updated: number; left_out: number; note?: string };
        if (!result.found) return result.note ?? "No dated events were found in that file";
        return `${plural(result.added, "event")} added${result.updated ? `, ${result.updated} updated` : ""}${result.left_out ? `, ${result.left_out} already there or left out` : ""}`;
      },
    });
    void refreshLists("events", "overview", "knowledge/summary");
  };
  React.useEffect(() => {
    if (!open) return;
    setForm({ ...empty, school_id: current?.id ?? boot.schools[0]?.id ?? "" });
    setFiles([]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, current, boot.schools]);
  const drive = boot.providers.drive.set && boot.settings.drive.mirror;
  const chosen = boot.schools.find((school) => school.id === form.school_id);
  const inCalendar = boot.providers.drive.set && boot.providers.drive.calendar && chosen?.calendar_id ? chosen : null;
  const add = (picked: File[]) => setFiles((existing) => [...existing, ...picked.filter((file) => !existing.some((item) => item.name === file.name && item.size === file.size))]);
  const submit = async () => {
    setBusy(true);
    const body = Object.fromEntries(Object.entries(form).map(([key, value]) => [key, value === "" ? null : value]));
    const created = await attempt(() => api<EventItem>("events", { body }));
    setBusy(false);
    if (!created) return;
    // The files carry on uploading in the background; the event opens straight away.
    if (files.length) enqueueUploads(created.id, created.title, files);
    else toast.success("Event added");
    onCreated(created);
  };
  const photos = files.filter((file) => !file.type.startsWith("video/")).length;
  return (
    <Modal
      open={open}
      onOpenChange={(value) => !value && onClose()}
      title="Add an event"
      description={`${drive ? "Describe the event and add its photos and videos. A folder for it is made in Google Drive and everything is copied there for you." : "Describe the event and add its photos and videos. You can add more, and fill in details, afterwards."}${inCalendar ? ` It is also put in Google Calendar${inCalendar.calendar_name ? ` (${inCalendar.calendar_name})` : ""}.` : ""}`}
      size="lg"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" loading={busy} disabled={!form.title.trim()} onClick={submit}>
            {files.length ? `Add event and upload ${plural(files.length, "file")}` : "Add event"}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="flex items-center justify-between gap-4 rounded-2xl bg-wash px-4 py-3">
          <span className="flex min-w-0 items-start gap-2.5 text-[13px] leading-snug text-ink-soft">
            <Newspaper className="mt-0.5 size-4 shrink-0" />
            <span>
              Have a newsletter or a screenshot of a calendar? The brain reads the dated events out of it and adds them for {boot.schools.find((school) => school.id === form.school_id)?.short_name ?? "the school"}.
            </span>
          </span>
          <input ref={listing} type="file" hidden accept="application/pdf,image/png,image/jpeg,image/webp" aria-label="Read events from a file" onChange={(event) => { void readFile(event.target.files?.[0]); event.target.value = ""; }} />
          <Button size="sm" icon={<FileUp />} disabled={!boot.providers.claude.set} onClick={() => listing.current?.click()}>
            Read events from a file
          </Button>
        </div>
        <div className="grid gap-4 sm:grid-cols-[170px_minmax(0,1fr)]">
          <Field label="School">
            <Segmented className="w-full" value={form.school_id} onChange={(school_id) => setForm({ ...form, school_id })} options={boot.schools.map((school) => ({ value: school.id, label: school.short_name }))} />
          </Field>
          <Field label="Event name">
            <Input autoFocus value={form.title} onChange={(event) => setForm({ ...form, title: event.target.value })} placeholder="Spring Arts Festival" />
          </Field>
        </div>
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
          <Field label="Date">
            <Input type="date" value={form.starts_on} onChange={(event) => setForm({ ...form, starts_on: event.target.value })} />
          </Field>
          <Field label="Until" hint="optional">
            <Input type="date" value={form.ends_on} min={form.starts_on || undefined} onChange={(event) => setForm({ ...form, ends_on: event.target.value })} />
          </Field>
          <Field label="Time" hint="optional">
            <Input value={form.time_text} onChange={(event) => setForm({ ...form, time_text: event.target.value })} placeholder="18:30–20:00" />
          </Field>
          <Field label="Type" hint="optional">
            <Input value={form.category} onChange={(event) => setForm({ ...form, category: event.target.value })} placeholder="Concert" />
          </Field>
        </div>
        <Field label="Purpose" hint="Why the school holds it">
          <Textarea autoGrow rows={2} value={form.purpose} onChange={(event) => setForm({ ...form, purpose: event.target.value })} placeholder="The brain uses this to decide the angle of every post." />
        </Field>
        <Field label="What happens" hint="optional">
          <Textarea autoGrow rows={2} value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} placeholder="Who takes part, what the audience will see, anything worth showing." />
        </Field>
        <Field label="Location" hint="optional">
          <Input value={form.location} onChange={(event) => setForm({ ...form, location: event.target.value })} />
        </Field>
        <Field label="Photos and videos" hint="Posts about this event are built on these">
          <UploadZone compact onFiles={add}>
            {files.length ? (
              <>
                <p className="text-[13.5px] font-medium text-ink-soft">
                  {plural(photos, "photo")}, {plural(files.length - photos, "video")} ready to upload
                </p>
                <p className="text-[12.5px] text-muted">Drop more, or click to add. They upload once the event is added.</p>
              </>
            ) : undefined}
          </UploadZone>
          {files.length ? (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {files.slice(0, 12).map((file) => (
                <span key={`${file.name}-${file.size}`} className="inline-flex h-7 max-w-[220px] items-center gap-1.5 rounded-full bg-ink/[0.05] pl-3 pr-1.5 text-[12.5px] text-ink-soft">
                  <span className="truncate">{file.name}</span>
                  <button type="button" aria-label={`Remove ${file.name}`} onClick={() => setFiles(files.filter((item) => item !== file))} className="flex size-5 shrink-0 items-center justify-center rounded-full text-muted hover:bg-ink/[0.08] hover:text-ink">
                    <X className="size-3" />
                  </button>
                </span>
              ))}
              {files.length > 12 ? <span className="inline-flex h-7 items-center px-2 text-[12.5px] text-muted">and {files.length - 12} more</span> : null}
            </div>
          ) : null}
        </Field>
        <label className="flex cursor-pointer items-center gap-3 rounded-2xl border border-line p-3.5">
          <input type="checkbox" className="size-4 accent-[#0d0d0f]" checked={form.highlight} onChange={(event) => setForm({ ...form, highlight: event.target.checked })} />
          <span>
            <span className="block text-[13.5px] font-medium">Highlight on social media</span>
            <span className="block text-[12.5px] text-muted">The planner builds a full campaign around highlighted events.</span>
          </span>
        </label>
      </div>
    </Modal>
  );
}

function EventsTab({ onOpen }: { onOpen: (id: string) => void }) {
  const { school, schoolQuery, schoolById } = useApp();
  const refresh = useRefresh();
  const [when, setWhen] = React.useState<"upcoming" | "past" | "all">("upcoming");
  const [query, setQuery] = React.useState("");
  const [onlyHighlighted, setOnlyHighlighted] = React.useState(false);
  const [onlySuggested, setOnlySuggested] = React.useState(false);
  const params = new URLSearchParams(schoolQuery);
  params.set("when", when);
  if (query.trim()) params.set("q", query.trim());
  if (onlyHighlighted) params.set("highlight", "1");
  if (onlySuggested) params.set("suggested", "1");
  const key = `events?${params}`;
  const { data: events, mutate } = useSWR<EventItem[]>(key);

  const toggle = async (event: EventItem) => {
    const next = !event.highlight;
    void mutate(events?.map((item) => (item.id === event.id ? { ...item, highlight: next } : item)), { revalidate: false });
    await attempt(() => api(`events/${event.id}`, { method: "PATCH", body: { highlight: next } }));
    void refresh("events", "overview", "knowledge/summary");
  };

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <Segmented
          size="sm"
          value={when}
          onChange={setWhen}
          options={[
            { value: "upcoming", label: "Upcoming" },
            { value: "past", label: "Past" },
            { value: "all", label: "All" },
          ]}
        />
        <button
          onClick={() => setOnlyHighlighted((value) => !value)}
          aria-pressed={onlyHighlighted}
          className={cn("inline-flex h-[34px] items-center gap-1.5 rounded-full border px-3 text-[12.5px] font-medium transition-colors", onlyHighlighted ? "border-transparent bg-lime text-ink" : "border-line text-muted hover:text-ink")}
        >
          <Star className="size-3.5" /> Highlighted
        </button>
        <button
          onClick={() => setOnlySuggested((value) => !value)}
          aria-pressed={onlySuggested}
          title="Events the brain suggests highlighting"
          className={cn("inline-flex h-[34px] items-center gap-1.5 rounded-full border px-3 text-[12.5px] font-medium transition-colors", onlySuggested ? "border-transparent bg-violet-wash text-violet-ink" : "border-line text-muted hover:text-ink")}
        >
          <Sparkles className="size-3.5" /> Suggested
        </button>
        <div className="relative ml-auto w-full max-w-[260px]">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-faint" />
          <Input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search events" className="h-[38px] rounded-full pl-10" />
        </div>
      </div>

      {!events ? (
        <div className="space-y-2">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-[76px] rounded-[20px]" />
          ))}
        </div>
      ) : !events.length ? (
        <Card>
          <EmptyState icon={<Library />} title={query || onlyHighlighted || onlySuggested ? "No events match" : when === "past" ? "No past events" : "No events yet"}>
            {query || onlyHighlighted || onlySuggested ? "Try a different search or clear the filter." : "Add your first event and drop in its photos and videos, or let the platform fetch events from the school calendar in Settings → Calendars. The brain plans and writes posts from what is here."}
          </EmptyState>
        </Card>
      ) : (
        <Card className="overflow-hidden">
          <div className="hidden grid-cols-[minmax(0,1fr)_150px_150px_88px_150px] gap-4 border-b border-line px-5 py-3 text-[12px] font-medium text-muted lg:grid">
            <span>Event</span>
            <span>When</span>
            <span>Media</span>
            <span>Planned</span>
            <span className="text-right">Social media</span>
          </div>
          <ul className="divide-y divide-line">
            {events.map((event) => (
              <li key={event.id} className="group relative grid grid-cols-[minmax(0,1fr)_auto] items-center gap-4 px-5 py-3.5 transition-colors hover:bg-wash/70 lg:grid-cols-[minmax(0,1fr)_150px_150px_88px_150px]">
                <button onClick={() => onOpen(event.id)} className="flex min-w-0 items-center gap-3.5 text-left before:absolute before:inset-0">
                  <span className="relative size-[52px] shrink-0 overflow-hidden rounded-[14px] bg-wash">
                    {event.cover_id ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={`/api/media/${event.cover_id}/thumb`} alt="" loading="lazy" className="size-full object-cover" />
                    ) : (
                      <span className="flex size-full items-center justify-center text-faint">
                        <Images className="size-4" />
                      </span>
                    )}
                  </span>
                  <span className="min-w-0">
                    <span className="flex items-center gap-2">
                      <span className="truncate text-[14px] font-medium">{event.title}</span>
                      {school === "all" ? <SchoolTag school={schoolById(event.school_id)} /> : null}
                      {event.category ? <Pill className="hidden xl:inline-flex">{event.category}</Pill> : null}
                    </span>
                    <span className={cn("mt-0.5 block truncate text-[12.5px]", event.purpose ? "text-muted" : "text-faint")}>
                      {event.purpose ??
                        (event.source === "calendar" || event.source === "newsletter"
                          ? [event.time_text, event.location, event.audience, event.source_name ? `from ${event.source_name}` : event.source === "calendar" ? "from a calendar" : "from a newsletter"].filter(Boolean).join(" · ")
                          : "No purpose yet. Add one so the brain knows why this matters.")}
                    </span>
                  </span>
                </button>
                <span className="hidden lg:block">
                  <span className="block text-[13px]">{dateRange(event.starts_on, event.ends_on)}</span>
                  <span className="block text-[12px] text-faint">{relativeDay(event.starts_on)}</span>
                </span>
                <span className="hidden text-[13px] text-muted lg:block">
                  {event.images || event.videos ? (
                    <>
                      {plural(event.images ?? 0, "photo")}
                      <span className="text-faint"> · </span>
                      {plural(event.videos ?? 0, "video")}
                    </>
                  ) : (
                    <span className="text-faint">No media</span>
                  )}
                </span>
                <span className="hidden text-[13px] tabular-nums text-muted lg:block">{event.ideas ? plural(event.ideas, "post") : <span className="text-faint">–</span>}</span>
                <span className="relative flex justify-end">
                  {event.highlight ? (
                    <button onClick={() => toggle(event)} className="inline-flex h-8 items-center gap-1.5 rounded-full bg-lime px-3 text-[12.5px] font-medium text-ink transition-colors hover:bg-lime-deep">
                      <Star className="size-3.5 fill-current" /> Highlighted
                    </button>
                  ) : (
                    <Tooltip label={event.suggest_highlight ? `The brain suggests highlighting this. ${event.suggest_reason ?? ""}` : null}>
                      <button onClick={() => toggle(event)} className={cn("inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-[12.5px] font-medium transition-colors", event.suggest_highlight ? "border-violet/30 bg-violet-wash text-violet-ink hover:bg-violet-wash/60" : "border-line text-muted hover:border-line-strong hover:text-ink")}>
                        {event.suggest_highlight ? <Sparkles className="size-3.5" /> : <Star className="size-3.5" />}
                        {event.suggest_highlight ? "Suggested" : "Highlight"}
                      </button>
                    </Tooltip>
                  )}
                </span>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}

// ---- Media --------------------------------------------------------------------------------

function MediaTab() {
  const { schoolQuery } = useApp();
  const [kind, setKind] = React.useState<"all" | "image" | "video">("all");
  const [query, setQuery] = React.useState("");
  const [preview, setPreview] = React.useState<MediaItem | null>(null);
  const params = new URLSearchParams(schoolQuery);
  if (kind !== "all") params.set("kind", kind);
  if (query.trim()) params.set("q", query.trim());
  const { data: media } = useSWR<MediaItem[]>(`media?${params}`);
  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <Segmented
          size="sm"
          value={kind}
          onChange={setKind}
          options={[
            { value: "all", label: "Everything" },
            { value: "image", label: "Photos" },
            { value: "video", label: "Videos" },
          ]}
        />
        <div className="relative ml-auto w-full max-w-[300px]">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-faint" />
          <Input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search by file name or what is in it" className="h-[38px] rounded-full pl-10" />
        </div>
      </div>
      {!media ? (
        <div className="grid grid-cols-4 gap-3 md:grid-cols-6 xl:grid-cols-8">
          {Array.from({ length: 16 }, (_, i) => (
            <Skeleton key={i} className="aspect-square rounded-[16px]" />
          ))}
        </div>
      ) : media.length ? (
        <div className="grid grid-cols-4 gap-3 md:grid-cols-6 xl:grid-cols-8">
          {media.map((item) => (
            <MediaTile key={item.id} item={item} onOpen={() => setPreview(item)} />
          ))}
        </div>
      ) : (
        <Card>
          <EmptyState icon={<Images />} title="No media found">
            Photos and videos come in with each event: add them when you add the event, or open an event and drop them in.
          </EmptyState>
        </Card>
      )}
      <MediaLightbox item={preview} onClose={() => setPreview(null)} />
    </div>
  );
}

// ---- Brand --------------------------------------------------------------------------------

function BrandCard({ school }: { school: School }) {
  const { data: assets } = useSWR<Asset[]>(`assets?school=${school.id}`);
  const logos = assets?.filter((asset) => asset.kind === "logo") ?? [];
  const books = assets?.filter((asset) => asset.kind === "brandbook") ?? [];
  return (
    <Card className="p-6">
      <div className="flex items-start justify-between gap-4">
        <div>
          <SchoolTag school={school} />
          <h3 className="mt-2 text-[19px] font-[450] tracking-[-0.015em]">{school.name}</h3>
          {school.tagline ? <p className="mt-0.5 text-[13.5px] text-muted">{school.tagline}</p> : null}
        </div>
        <Link href={`/settings?tab=brand&school=${school.id}`}>
          <Button size="sm">Edit brand kit</Button>
        </Link>
      </div>
      <div className="mt-5 grid gap-6 md:grid-cols-2">
        <div>
          <div className="mb-2 text-[12px] font-medium uppercase tracking-[0.06em] text-muted">Colours</div>
          <div className="flex gap-2">
            {Object.entries(school.colors).map(([name, value]) => (
              <Tooltip key={name} label={`${name} ${value}`}>
                <span className="block h-12 flex-1 rounded-[12px] border border-line" style={{ background: value }} />
              </Tooltip>
            ))}
          </div>
          <div className="mb-2 mt-5 text-[12px] font-medium uppercase tracking-[0.06em] text-muted">Typefaces</div>
          <link rel="stylesheet" href={`/brand-fonts/${school.fonts.heading.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.css`} />
          <link rel="stylesheet" href={`/brand-fonts/${school.fonts.body.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.css`} />
          <div className="rounded-2xl border border-line p-4">
            <div className="text-[26px] leading-tight" style={{ fontFamily: `'${school.fonts.heading}', sans-serif`, fontWeight: 700 }}>
              {school.fonts.heading}
            </div>
            <div className="mt-1 text-[14px] text-muted" style={{ fontFamily: `'${school.fonts.body}', sans-serif` }}>
              {school.fonts.body} for body text. The quick brown fox jumps over the lazy dog.
            </div>
          </div>
          <div className="mb-2 mt-5 text-[12px] font-medium uppercase tracking-[0.06em] text-muted">Logos and brandbooks</div>
          {logos.length || books.length ? (
            <div className="flex flex-wrap gap-2">
              {logos.map((logo) => (
                <span key={logo.id} className="flex h-16 w-24 items-center justify-center rounded-[14px] border border-line bg-[repeating-conic-gradient(#f4f4f1_0_25%,#fff_0_50%)] bg-[length:14px_14px] p-2">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={logo.url} alt={logo.label ?? logo.name} className="max-h-full max-w-full object-contain" />
                </span>
              ))}
              {books.map((book) => (
                <a key={book.id} href={book.url} target="_blank" rel="noreferrer" className="flex h-16 items-center gap-2 rounded-[14px] border border-line px-3.5 text-[12.5px] text-ink-soft hover:border-line-strong">
                  <Library className="size-4 text-muted" />
                  <span className="max-w-[140px] truncate">{book.label ?? book.name}</span>
                </a>
              ))}
            </div>
          ) : (
            <p className="rounded-2xl bg-wash px-4 py-3 text-[13px] text-muted">No logo or brandbook uploaded yet.</p>
          )}
        </div>
        <div>
          <div className="mb-2 text-[12px] font-medium uppercase tracking-[0.06em] text-muted">Guidelines the brain follows</div>
          {school.brand_summary ? <Markdown compact>{school.brand_summary}</Markdown> : <p className="rounded-2xl bg-wash px-4 py-3 text-[13px] leading-relaxed text-muted">Upload the brandbook in Settings and let Claude read it. The summary appears here and steers every visual.</p>}
        </div>
      </div>
    </Card>
  );
}

// ---- Page ---------------------------------------------------------------------------------

function KnowledgePage() {
  const router = useRouter();
  const search = useSearchParams();
  const { boot, current, schoolQuery } = useApp();
  const refresh = useRefresh();
  const tab = (search.get("tab") as Tab) || "events";
  const openEvent = search.get("event");
  const { data: summary } = useSWR<Summary>(`knowledge/summary${schoolQuery ? `?${schoolQuery}` : ""}`);
  const [adding, setAdding] = React.useState(false);
  const [syncing, setSyncing] = React.useState(false);

  const go = (params: Record<string, string | null>) => {
    const next = new URLSearchParams(search.toString());
    for (const [key, value] of Object.entries(params)) {
      if (value === null) next.delete(key);
      else next.set(key, value);
    }
    router.replace(`/knowledge${next.size ? `?${next}` : ""}`, { scroll: false });
  };

  // Reading folders in from Drive only applies to folders the team linked, and only while that is switched on.
  const importing = boot.providers.drive.set && boot.settings.drive.importEvents && boot.providers.drive.mode !== "google";
  const linked = importing ? boot.schools.filter((school) => school.drive_folder_id && !school.drive_folder_owned && (!current || current.id === school.id)) : [];
  const lastSync = linked.map((school) => school.last_sync_at).filter(Boolean).sort().at(-1);
  const syncError = linked.find((school) => school.last_sync_status?.startsWith("error"));

  const sync = async () => {
    setSyncing(true);
    const result = await attempt(() => api<{ jobs: Job[] }>("drive/sync", { body: current ? { school_id: current.id } : {} }));
    if (result) {
      await Promise.all(
        result.jobs.map((job) =>
          followJob(job, {
            title: job.label ?? "Syncing with Drive",
            done: (finished) => {
              const outcome = finished.result as { events_new: number; media_new: number; folders: number };
              return outcome.events_new || outcome.media_new ? `${plural(outcome.events_new, "new event")}, ${plural(outcome.media_new, "new file")}` : `Up to date: ${plural(outcome.folders, "event folder")}`;
            },
          }),
        ),
      );
      boot && refresh("events", "media", "overview", "knowledge/summary", "bootstrap");
    }
    setSyncing(false);
  };

  return (
    <>
      <PageHeader
        title="Knowledge Base"
        subtitle="Everything the brain knows about the schools: events and why they matter, the media on file, how the schools really write, and the brand."
        actions={
          <>
            {linked.length ? (
              <Tooltip label={lastSync ? `Last synced ${timeAgo(lastSync)}. Drive is checked every ${boot.settings.drive.syncMinutes} minutes.` : "Read the Drive folders now"}>
                <Button icon={<FolderSync />} loading={syncing} onClick={sync}>
                  Sync Drive
                </Button>
              </Tooltip>
            ) : !boot.providers.drive.set ? (
              <Link href="/settings?tab=sources">
                <Button icon={<FolderSync />}>Connect Drive</Button>
              </Link>
            ) : null}
            <Button variant="primary" icon={<Plus />} onClick={() => setAdding(true)}>
              Add event
            </Button>
          </>
        }
      >
        <div className="mt-5 flex flex-wrap gap-2">
          {summary ? (
            [
              [summary.events, "events"],
              [summary.highlighted, "highlighted"],
              [summary.photos, "photos"],
              [summary.videos, "videos"],
              [summary.analysed, "analysed"],
              [summary.posts, "post examples"],
              [summary.instructions, "house rules"],
            ].map(([count, label]) => (
              <span key={label as string} className="inline-flex h-8 items-center gap-1.5 rounded-full bg-ink/[0.04] px-3 text-[12.5px] text-muted">
                <span className="font-semibold tabular-nums text-ink">{count}</span>
                {label}
              </span>
            ))
          ) : (
            <Skeleton className="h-8 w-[520px] rounded-full" />
          )}
        </div>
        <TabBar
          className="mt-5"
          value={tab}
          onChange={(value) => go({ tab: value === "events" ? null : value })}
          tabs={[
            { id: "events", label: "Events" },
            { id: "media", label: "Media" },
            { id: "brand", label: "Brand kit" },
          ]}
        />
      </PageHeader>
      <PageBody>
        {syncError ? (
          <Notice tone="rose" className="mb-4" action={<Link href="/settings?tab=sources"><Button size="sm">Open settings</Button></Link>}>
            The last Drive sync for {syncError.short_name} failed. {syncError.last_sync_status?.replace(/^error: /, "")}
          </Notice>
        ) : null}
        {tab === "events" ? <EventsTab onOpen={(id) => go({ event: id })} /> : null}
        {tab === "media" ? <MediaTab /> : null}
        {tab === "brand" ? <div className="space-y-4">{(current ? [current] : boot.schools).map((school) => <BrandCard key={school.id} school={school} />)}</div> : null}
      </PageBody>
      <EventSheet eventId={openEvent} onClose={() => go({ event: null })} />
      <AddEventModal
        open={adding}
        onClose={() => setAdding(false)}
        onCreated={(event) => {
          setAdding(false);
          void refresh("events", "overview", "knowledge/summary");
          go({ event: event.id, tab: null });
        }}
      />
    </>
  );
}

export default function Page() {
  return (
    <React.Suspense>
      <KnowledgePage />
    </React.Suspense>
  );
}
