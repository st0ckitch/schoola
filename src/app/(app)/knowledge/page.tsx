"use client";

import { ExternalLink, FolderSync, Images, Library, Pin, Plus, Search, Sparkles, Star, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import * as React from "react";
import { toast } from "sonner";
import useSWR from "swr";
import { FormatPill, PlatformIcon, SchoolTag } from "@/components/brand";
import { EventSheet } from "@/components/event-sheet";
import { MediaLightbox, MediaTile } from "@/components/media";
import { useApp, useRefresh } from "@/components/providers";
import { PageBody, PageHeader } from "@/components/shell";
import { Button, Card, EmptyState, Field, Input, Markdown, Modal, Notice, Pill, Segmented, Select, Skeleton, TabBar, Textarea, Tooltip } from "@/components/ui";
import type { Asset, EventItem, Job, MediaItem, MediaType, Platform, ReferencePost, School } from "@/lib/types";
import { MEDIA_TYPES, PLATFORMS, PLATFORM_LABEL } from "@/lib/constants";
import { api, attempt, followJob } from "@/lib/client";
import { cn } from "@/lib/cn";
import { dateRange, plural, relativeDay, timeAgo } from "@/lib/format";

type Tab = "events" | "media" | "posts" | "brand";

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
  const [form, setForm] = React.useState({ school_id: "", title: "", starts_on: "", purpose: "", highlight: false });
  const [busy, setBusy] = React.useState(false);
  React.useEffect(() => {
    if (open) setForm({ school_id: current?.id ?? boot.schools[0]?.id ?? "", title: "", starts_on: "", purpose: "", highlight: false });
  }, [open, current, boot.schools]);
  const submit = async () => {
    setBusy(true);
    const created = await attempt(() => api<EventItem>("events", { body: { ...form, starts_on: form.starts_on || null } }));
    setBusy(false);
    if (created) {
      toast.success("Event added");
      onCreated(created);
    }
  };
  return (
    <Modal
      open={open}
      onOpenChange={(value) => !value && onClose()}
      title="Add an event"
      description="For events that do not have a Drive folder yet. You can add media and details afterwards."
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" loading={busy} disabled={!form.title.trim()} onClick={submit}>
            Add event
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="School">
          <Segmented value={form.school_id} onChange={(school_id) => setForm({ ...form, school_id })} options={boot.schools.map((school) => ({ value: school.id, label: school.short_name }))} />
        </Field>
        <Field label="Event name">
          <Input autoFocus value={form.title} onChange={(event) => setForm({ ...form, title: event.target.value })} placeholder="Spring Arts Festival" />
        </Field>
        <Field label="Date">
          <Input type="date" value={form.starts_on} onChange={(event) => setForm({ ...form, starts_on: event.target.value })} />
        </Field>
        <Field label="Purpose" hint="optional">
          <Textarea rows={3} value={form.purpose} onChange={(event) => setForm({ ...form, purpose: event.target.value })} placeholder="Why does the school hold this event?" />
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
  const params = new URLSearchParams(schoolQuery);
  params.set("when", when);
  if (query.trim()) params.set("q", query.trim());
  if (onlyHighlighted) params.set("highlight", "1");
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
          <EmptyState icon={<Library />} title={query || onlyHighlighted ? "No events match" : when === "past" ? "No past events" : "No events yet"}>
            {query || onlyHighlighted ? "Try a different search or clear the filter." : "Link each school's Google Drive folder in Settings and events appear here on their own, with their notes and media. You can also add one by hand."}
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
                    <span className={cn("mt-0.5 block truncate text-[12.5px]", event.purpose ? "text-muted" : "text-faint")}>{event.purpose ?? "No purpose yet. Add one so the brain knows why this matters."}</span>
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
            Photos and videos come in with each event, from its Drive folder or uploaded by hand.
          </EmptyState>
        </Card>
      )}
      <MediaLightbox item={preview} onClose={() => setPreview(null)} />
    </div>
  );
}

// ---- Real posts ---------------------------------------------------------------------------

function VoiceCard({ school, postCount }: { school: School; postCount: number }) {
  const { refresh } = useApp();
  const [busy, setBusy] = React.useState(false);
  const [editing, setEditing] = React.useState<string | null>(null);
  const learn = async () => {
    setBusy(true);
    const job = await attempt(() => api<Job>(`schools/${school.id}/learn-voice`, { method: "POST" }));
    if (job) await followJob(job, { title: `Studying ${school.short_name}'s real posts`, done: () => "Voice profile updated" });
    setBusy(false);
    refresh();
  };
  const save = async () => {
    const saved = await attempt(() => api(`schools/${school.id}`, { method: "PATCH", body: { voice_profile: editing?.trim() || null } }));
    if (saved) {
      toast.success("Voice profile saved");
      setEditing(null);
      refresh();
    }
  };
  return (
    <Card className="p-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <SchoolTag school={school} />
            <h3 className="text-[15px] font-medium">Voice profile</h3>
          </div>
          <p className="mt-1 text-[12.5px] text-muted">How {school.short_name} actually writes, learned from its real posts. Used in every caption.</p>
        </div>
        <div className="flex shrink-0 gap-2">
          {editing === null ? (
            <>
              {school.voice_profile ? (
                <Button size="sm" variant="ghost" onClick={() => setEditing(school.voice_profile ?? "")}>
                  Edit
                </Button>
              ) : null}
              <Tooltip label={postCount < 3 ? "Add at least three real posts first" : null}>
                <span>
                  <Button size="sm" icon={<Sparkles />} loading={busy} disabled={postCount < 3} onClick={learn}>
                    {school.voice_profile ? "Relearn" : "Learn from posts"}
                  </Button>
                </span>
              </Tooltip>
            </>
          ) : (
            <>
              <Button size="sm" variant="ghost" onClick={() => setEditing(null)}>
                Cancel
              </Button>
              <Button size="sm" variant="primary" onClick={save}>
                Save
              </Button>
            </>
          )}
        </div>
      </div>
      <div className="mt-4">
        {editing !== null ? (
          <Textarea autoGrow rows={8} value={editing} onChange={(event) => setEditing(event.target.value)} />
        ) : school.voice_profile ? (
          <Markdown compact>{school.voice_profile}</Markdown>
        ) : (
          <p className="rounded-2xl bg-wash px-4 py-3.5 text-[13px] leading-relaxed text-muted">Nothing learned yet. Add a handful of the school&apos;s best real posts below, then let the brain study them.</p>
        )}
      </div>
    </Card>
  );
}

function AddPostsModal({ open, onClose, onDone }: { open: boolean; onClose: () => void; onDone: () => void }) {
  const { boot, current } = useApp();
  const [mode, setMode] = React.useState<"one" | "many">("one");
  const [form, setForm] = React.useState({ school_id: "", platform: "instagram" as Platform, media_type: "" as MediaType | "", caption: "", url: "", posted_at: "" });
  const [busy, setBusy] = React.useState(false);
  React.useEffect(() => {
    if (open) setForm((value) => ({ ...value, school_id: current?.id ?? boot.schools[0]?.id ?? "", caption: "", url: "", posted_at: "" }));
  }, [open, current, boot.schools]);
  const submit = async () => {
    setBusy(true);
    const result =
      mode === "one"
        ? await attempt(() => api("reference-posts", { body: { ...form, media_type: form.media_type || null } }))
        : await attempt(() => api<{ imported: number }>("reference-posts/import", { body: { school_id: form.school_id, platform: form.platform, text: form.caption } }));
    setBusy(false);
    if (result) {
      toast.success(mode === "one" ? "Post added" : `Imported ${(result as { imported: number }).imported} posts`);
      onDone();
    }
  };
  return (
    <Modal
      open={open}
      onOpenChange={(value) => !value && onClose()}
      title="Add real posts"
      description="Paste captions the school has actually published. The brain studies them for style and never copies them."
      size="lg"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" loading={busy} disabled={form.caption.trim().length < 15} onClick={submit}>
            {mode === "one" ? "Add post" : "Import posts"}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Segmented
          value={mode}
          onChange={setMode}
          options={[
            { value: "one", label: "One post" },
            { value: "many", label: "Paste several" },
          ]}
        />
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="School">
            <Select value={form.school_id} onChange={(event) => setForm({ ...form, school_id: event.target.value })}>
              {boot.schools.map((school) => (
                <option key={school.id} value={school.id}>
                  {school.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Platform">
            <Select value={form.platform} onChange={(event) => setForm({ ...form, platform: event.target.value as Platform })}>
              {PLATFORMS.map((platform) => (
                <option key={platform.id} value={platform.id}>
                  {platform.label}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <Field label={mode === "one" ? "Caption" : "Captions"} hint={mode === "many" ? "Separate posts with a line containing only ---" : undefined}>
          <Textarea rows={mode === "one" ? 7 : 12} value={form.caption} onChange={(event) => setForm({ ...form, caption: event.target.value })} placeholder={mode === "one" ? "Paste the caption exactly as it was published, hashtags included." : "First caption…\n---\nSecond caption…\n---\nThird caption…"} />
        </Field>
        {mode === "one" ? (
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Format" hint="optional">
              <Select value={form.media_type} onChange={(event) => setForm({ ...form, media_type: event.target.value as MediaType | "" })}>
                <option value="">Not set</option>
                {MEDIA_TYPES.map((type) => (
                  <option key={type.id} value={type.id}>
                    {type.short}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Published" hint="optional">
              <Input type="date" value={form.posted_at} onChange={(event) => setForm({ ...form, posted_at: event.target.value })} />
            </Field>
            <Field label="Link" hint="optional">
              <Input value={form.url} onChange={(event) => setForm({ ...form, url: event.target.value })} placeholder="https://" />
            </Field>
          </div>
        ) : null}
      </div>
    </Modal>
  );
}

function PostsTab() {
  const { boot, current, schoolQuery, schoolById, school } = useApp();
  const refresh = useRefresh();
  const { data: posts, mutate } = useSWR<ReferencePost[]>(`reference-posts${schoolQuery ? `?${schoolQuery}` : ""}`);
  const [adding, setAdding] = React.useState(false);
  const schools = current ? [current] : boot.schools;
  const update = async (post: ReferencePost, patch: Partial<ReferencePost>) => {
    void mutate(posts?.map((item) => (item.id === post.id ? { ...item, ...patch } : item)), { revalidate: false });
    await attempt(() => api(`reference-posts/${post.id}`, { method: "PATCH", body: patch }));
    void mutate();
  };
  const remove = async (post: ReferencePost) => {
    void mutate(posts?.filter((item) => item.id !== post.id), { revalidate: false });
    await attempt(() => api(`reference-posts/${post.id}`, { method: "DELETE" }));
    void refresh("knowledge/summary");
  };
  return (
    <div className="space-y-5">
      <div className={cn("grid gap-4", schools.length > 1 && "xl:grid-cols-2")}>
        {schools.map((item) => (
          <VoiceCard key={item.id} school={item} postCount={posts?.filter((post) => post.school_id === item.id).length ?? 0} />
        ))}
      </div>
      <div className="flex items-end justify-between gap-4">
        <div>
          <h3 className="text-[17px] font-[450] tracking-[-0.01em]">Real posts</h3>
          <p className="mt-0.5 text-[13px] text-muted">Published captions the brain uses as its style reference. Pin the ones that sound most like the school.</p>
        </div>
        <Button variant="primary" icon={<Plus />} onClick={() => setAdding(true)}>
          Add posts
        </Button>
      </div>
      {!posts ? (
        <Skeleton className="h-40 rounded-[24px]" />
      ) : posts.length ? (
        <div className="grid gap-3 lg:grid-cols-2 2xl:grid-cols-3">
          {posts.map((post) => (
            <Card key={post.id} className="flex flex-col p-5">
              <div className="mb-3 flex items-center gap-2 text-[12.5px] text-muted">
                <span className="flex size-7 items-center justify-center rounded-full bg-ink/[0.05] text-ink-soft">
                  <PlatformIcon platform={post.platform} className="size-3.5" />
                </span>
                <span className="font-medium text-ink-soft">{PLATFORM_LABEL[post.platform]}</span>
                {school === "all" ? <SchoolTag school={schoolById(post.school_id)} /> : null}
                {post.media_type ? <FormatPill format={post.media_type} /> : null}
                <span className="ml-auto flex items-center gap-0.5">
                  <Tooltip label={post.pinned ? "Unpin" : "Pin as a model example"}>
                    <button onClick={() => update(post, { pinned: !post.pinned })} className={cn("flex size-7 items-center justify-center rounded-full transition-colors hover:bg-ink/[0.05]", post.pinned ? "text-ink" : "text-faint")}>
                      <Pin className={cn("size-3.5", post.pinned && "fill-current")} />
                    </button>
                  </Tooltip>
                  {post.url ? (
                    <a href={post.url} target="_blank" rel="noreferrer" className="flex size-7 items-center justify-center rounded-full text-faint transition-colors hover:bg-ink/[0.05] hover:text-ink">
                      <ExternalLink className="size-3.5" />
                    </a>
                  ) : null}
                  <button onClick={() => remove(post)} aria-label="Remove post" className="flex size-7 items-center justify-center rounded-full text-faint transition-colors hover:bg-rose-wash hover:text-rose-ink">
                    <Trash2 className="size-3.5" />
                  </button>
                </span>
              </div>
              <p className="line-clamp-[9] flex-1 whitespace-pre-wrap text-[13.5px] leading-relaxed text-ink-soft">{post.caption}</p>
              <div className="mt-3 text-[12px] text-faint">{post.posted_at ? `Published ${post.posted_at}` : `Added ${timeAgo(post.created_at)}`}</div>
            </Card>
          ))}
        </div>
      ) : (
        <Card>
          <EmptyState icon={<Library />} title="No real posts yet" action={<Button variant="primary" icon={<Plus />} onClick={() => setAdding(true)}>Add posts</Button>}>
            Paste ten or so of each school&apos;s best captions. With them the copy sounds like the school; without them it sounds like any school.
          </EmptyState>
        </Card>
      )}
      <AddPostsModal
        open={adding}
        onClose={() => setAdding(false)}
        onDone={() => {
          setAdding(false);
          void mutate();
          void refresh("knowledge/summary");
        }}
      />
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

  const linked = boot.schools.filter((school) => school.drive_folder_id && (!current || current.id === school.id));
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
            {boot.providers.drive.set && linked.length ? (
              <Tooltip label={lastSync ? `Last synced ${timeAgo(lastSync)}. Drive is checked every ${boot.settings.drive.syncMinutes} minutes.` : "Read the Drive folders now"}>
                <Button icon={<FolderSync />} loading={syncing} onClick={sync}>
                  Sync Drive
                </Button>
              </Tooltip>
            ) : (
              <Link href="/settings?tab=sources">
                <Button icon={<FolderSync />}>Connect Drive</Button>
              </Link>
            )}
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
              [summary.posts, "real posts"],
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
            { id: "posts", label: "Real posts" },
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
        {tab === "posts" ? <PostsTab /> : null}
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
