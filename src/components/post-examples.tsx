"use client";

import { ClipboardPaste, ExternalLink, ImagePlus, Pin, RotateCw, Sparkles, Trash2, TriangleAlert } from "lucide-react";
import * as React from "react";
import { toast } from "sonner";
import useSWR from "swr";
import type { Job, MediaType, Platform, ReferencePost, School } from "@/lib/types";
import { MAX_EXAMPLES, MEDIA_TYPES, PLATFORMS, PLATFORM_LABEL } from "@/lib/constants";
import { api, attempt, followJob } from "@/lib/client";
import { cn } from "@/lib/cn";
import { plural, timeAgo } from "@/lib/format";
import { FormatPill, PlatformIcon, SchoolTag } from "./brand";
import { useApp } from "./providers";
import { Button, Card, Field, Markdown, Modal, Notice, Pill, Segmented, Select, Spinner, Textarea, Tooltip } from "./ui";

/** Paste one caption, or several separated by a line of dashes. */
function PasteModal({ school, room, open, onClose, onDone }: { school: School; room: number; open: boolean; onClose: () => void; onDone: () => void }) {
  const [platform, setPlatform] = React.useState<Platform>("instagram");
  const [format, setFormat] = React.useState<MediaType | "">("");
  const [text, setText] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  React.useEffect(() => {
    if (open) setText("");
  }, [open]);
  const several = /^\s*-{3,}\s*$/m.test(text);
  const submit = async () => {
    setBusy(true);
    const done = several
      ? await attempt(() => api<{ imported: number; skipped: number }>("reference-posts/import", { body: { school_id: school.id, platform, text } }))
      : await attempt(() => api("reference-posts", { body: { school_id: school.id, platform, media_type: format || null, caption: text } }));
    setBusy(false);
    if (!done) return;
    const result = done as { imported?: number; skipped?: number };
    toast.success(several ? `Added ${plural(result.imported ?? 0, "example")}${result.skipped ? `, ${result.skipped} left out (limit of ${MAX_EXAMPLES})` : ""}` : "Example added");
    onDone();
  };
  return (
    <Modal
      open={open}
      onOpenChange={(value) => !value && onClose()}
      title={`Paste ${school.short_name} posts`}
      description={`Copy the caption of a published post exactly as it appeared, emoji and hashtags included. Room for ${room} more.`}
      size="lg"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" loading={busy} disabled={text.trim().length < 16} onClick={submit}>
            {several ? "Add posts" : "Add post"}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Where it was published">
            <Segmented className="w-full" value={platform} onChange={setPlatform} options={PLATFORMS.map((item) => ({ value: item.id, label: item.label }))} />
          </Field>
          <Field label="Format" hint="optional">
            <Select value={format} onChange={(event) => setFormat(event.target.value as MediaType | "")} disabled={several}>
              <option value="">Not sure</option>
              {MEDIA_TYPES.map((type) => (
                <option key={type.id} value={type.id}>
                  {type.label}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <Field label="Post text" hint="For several posts, put a line with only --- between them">
          <Textarea rows={11} value={text} onChange={(event) => setText(event.target.value)} placeholder={"🎄 ზამთრის კონცერტი უკვე ამ პარასკევს!\n…\n#BGA #WinterConcert"} />
        </Field>
      </div>
    </Modal>
  );
}

function ExampleCard({ post, onChange, onRemove, onRead }: { post: ReferencePost; onChange: (patch: Partial<ReferencePost>) => void; onRemove: () => void; onRead: () => void }) {
  const [editing, setEditing] = React.useState<string | null>(null);
  const [open, setOpen] = React.useState(false);
  const reading = post.status === "reading";
  const long = post.caption.length > 320;
  return (
    <Card className="flex flex-col overflow-hidden p-0">
      {post.image_url ? (
        <a href={post.image_url} target="_blank" rel="noreferrer" className="relative block h-44 shrink-0 overflow-hidden border-b border-line bg-wash" title="Open the screenshot">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={post.image_url} alt="" className="h-full w-full object-cover object-top" loading="lazy" />
          {reading ? (
            <span className="absolute inset-0 flex items-center justify-center gap-2 bg-white/80 text-[13px] font-medium text-ink-soft">
              <Spinner className="size-4" /> The brain is reading it
            </span>
          ) : null}
        </a>
      ) : null}
      <div className="flex min-h-0 flex-1 flex-col p-4">
        <div className="flex items-center gap-2 text-[12.5px] text-muted">
          <span className="flex size-6 items-center justify-center rounded-full bg-ink/[0.05]">
            <PlatformIcon platform={post.platform} className="size-3.5" />
          </span>
          <span className="font-medium text-ink-soft">{PLATFORM_LABEL[post.platform]}</span>
          {post.media_type ? <FormatPill format={post.media_type} /> : null}
          {post.language ? <span className="truncate">{post.language}</span> : null}
          <span className="ml-auto flex shrink-0 items-center">
            <Tooltip label={post.pinned ? "Unpin" : "Pin as a model example: the brain leans on it most"}>
              <button onClick={() => onChange({ pinned: !post.pinned })} aria-label={post.pinned ? "Unpin" : "Pin as a model example"} className={cn("flex size-7 items-center justify-center rounded-full transition-colors hover:bg-ink/[0.05]", post.pinned ? "text-ink" : "text-faint hover:text-ink")}>
                <Pin className={cn("size-3.5", post.pinned && "fill-current")} />
              </button>
            </Tooltip>
            {post.url ? (
              <a href={post.url} target="_blank" rel="noreferrer" aria-label="Open the original post" className="flex size-7 items-center justify-center rounded-full text-faint transition-colors hover:bg-ink/[0.05] hover:text-ink">
                <ExternalLink className="size-3.5" />
              </a>
            ) : null}
            <Tooltip label="Remove">
              <button onClick={onRemove} aria-label="Remove example" className="flex size-7 items-center justify-center rounded-full text-faint transition-colors hover:bg-rose-wash hover:text-rose-ink">
                <Trash2 className="size-3.5" />
              </button>
            </Tooltip>
          </span>
        </div>

        {editing !== null ? (
          <div className="mt-3 space-y-2">
            <Textarea autoGrow rows={5} value={editing} onChange={(event) => setEditing(event.target.value)} placeholder="Type or paste the caption exactly as published" />
            <div className="flex justify-end gap-2">
              <Button size="sm" variant="ghost" onClick={() => setEditing(null)}>
                Cancel
              </Button>
              <Button
                size="sm"
                variant="primary"
                onClick={() => {
                  onChange({ caption: editing.trim() });
                  setEditing(null);
                }}
              >
                Save
              </Button>
            </div>
          </div>
        ) : (
          <>
            {post.caption.trim() ? (
              <p className={cn("mt-3 whitespace-pre-wrap break-words text-[13.5px] leading-relaxed text-ink-soft", !open && long && "line-clamp-6")}>{post.caption}</p>
            ) : reading ? null : (
              <p className="mt-3 text-[13px] text-muted">No caption yet.</p>
            )}
            {post.notes ? <p className="mt-2 text-[12.5px] leading-relaxed text-muted">How it looked: {post.notes}</p> : null}
            {post.status === "failed" || post.error ? (
              <p className="mt-2 flex items-start gap-1.5 text-[12.5px] leading-relaxed text-amber-ink">
                <TriangleAlert className="mt-0.5 size-3.5 shrink-0" />
                <span>{post.error ?? "The screenshot could not be read."}</span>
              </p>
            ) : null}
            {post.status === "unread" ? <p className="mt-2 text-[12.5px] leading-relaxed text-muted">Not read yet: connect Claude in Settings, or type the caption in.</p> : null}
            <div className="mt-auto flex flex-wrap items-center gap-x-3 gap-y-1 pt-3 text-[12.5px]">
              {long && post.caption.trim() ? (
                <button onClick={() => setOpen(!open)} className="font-medium text-ink-soft hover:text-ink">
                  {open ? "Show less" : "Show all"}
                </button>
              ) : null}
              {!reading ? (
                <button onClick={() => setEditing(post.caption)} className="font-medium text-ink-soft hover:text-ink">
                  {post.caption.trim() ? "Edit text" : "Type the caption"}
                </button>
              ) : null}
              {post.image_url && !reading && (post.status !== "ready" || !post.caption.trim()) ? (
                <button onClick={onRead} className="inline-flex items-center gap-1 font-medium text-ink-soft hover:text-ink">
                  <RotateCw className="size-3" /> Read again
                </button>
              ) : null}
              <span className="ml-auto text-faint">{timeAgo(post.created_at)}</span>
            </div>
          </>
        )}
      </div>
    </Card>
  );
}

function StyleGuide({ school, posts }: { school: School; posts: ReferencePost[] }) {
  const { refresh, boot } = useApp();
  const [busy, setBusy] = React.useState(false);
  const [editing, setEditing] = React.useState<string | null>(null);
  const usable = posts.filter((post) => post.status === "ready" && post.caption.trim());
  const newer = school.voice_updated_at ? usable.filter((post) => post.created_at > school.voice_updated_at!).length : 0;
  const learn = async () => {
    setBusy(true);
    const job = await attempt(() => api<Job>(`schools/${school.id}/learn-voice`, { method: "POST" }));
    if (job) await followJob(job, { title: `Studying how ${school.short_name} writes`, done: () => "Style guide updated" });
    setBusy(false);
    refresh();
  };
  const save = async () => {
    const saved = await attempt(() => api(`schools/${school.id}`, { method: "PATCH", body: { voice_profile: editing ?? "" } }));
    if (saved) {
      toast.success("Style guide saved");
      setEditing(null);
      refresh();
    }
  };
  const blocked = !boot.providers.claude.set ? "Connect Claude in Settings first" : usable.length < 3 ? "Add at least three examples with their text first" : null;
  return (
    <Card className="p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-[15px] font-medium">Style guide</h3>
          <p className="mt-1 max-w-[62ch] text-[12.5px] leading-relaxed text-muted">
            What the brain has learned from the examples: voice, structure, copywriting techniques, emoji and hashtags. Every new caption for {school.short_name} follows it.
            {school.voice_updated_at ? ` Written ${timeAgo(school.voice_updated_at)}.` : ""}
          </p>
        </div>
        <div className="flex shrink-0 gap-2">
          {editing === null ? (
            <>
              {school.voice_profile ? (
                <Button size="sm" variant="ghost" onClick={() => setEditing(school.voice_profile ?? "")}>
                  Edit
                </Button>
              ) : null}
              <Tooltip label={blocked}>
                <span>
                  <Button size="sm" variant={newer || !school.voice_profile ? "accent" : undefined} icon={<Sparkles />} loading={busy} disabled={!!blocked} onClick={learn}>
                    {school.voice_profile ? "Learn again" : "Learn the style"}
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
      {newer && school.voice_profile && editing === null ? (
        <Notice tone="amber" className="mt-4">
          {plural(newer, "example")} {newer === 1 ? "was" : "were"} added after this guide was written. Learn again to include {newer === 1 ? "it" : "them"}.
        </Notice>
      ) : null}
      <div className="mt-4">
        {editing !== null ? (
          <Textarea autoGrow rows={10} value={editing} onChange={(event) => setEditing(event.target.value)} />
        ) : school.voice_profile ? (
          <Markdown compact>{school.voice_profile.replace(/([^\n])\n(?!\n)/g, "$1  \n")}</Markdown>
        ) : (
          <p className="rounded-2xl bg-wash px-4 py-3.5 text-[13px] leading-relaxed text-muted">Nothing learned yet. Add a handful of the school&apos;s best published posts below, then let the brain study them.</p>
        )}
      </div>
    </Card>
  );
}

function SchoolExamples({ school }: { school: School }) {
  const { boot } = useApp();
  const { data: posts, mutate } = useSWR<ReferencePost[]>(`reference-posts?school=${school.id}`, {
    refreshInterval: (latest) => (latest?.some((post) => post.status === "reading") ? 2500 : 0),
  });
  const [paste, setPaste] = React.useState(false);
  const [uploading, setUploading] = React.useState(false);
  const [over, setOver] = React.useState(false);
  const input = React.useRef<HTMLInputElement>(null);
  const count = posts?.length ?? 0;
  const room = Math.max(0, MAX_EXAMPLES - count);

  const upload = async (files: File[]) => {
    const images = files.filter((file) => /^image\/(png|jpe?g|webp|gif)$/.test(file.type) || /\.(png|jpe?g|webp)$/i.test(file.name));
    if (!images.length) {
      toast.error("Screenshots must be PNG, JPG or WebP images");
      return;
    }
    if (!room) {
      toast.error(`${school.short_name} already has ${MAX_EXAMPLES} examples. Remove one to add another.`);
      return;
    }
    setUploading(true);
    const form = new FormData();
    form.set("school_id", school.id);
    for (const file of images.slice(0, room)) form.append("files", file);
    const result = await attempt(() => api<{ added: number; skipped: number; job: Job | null }>("reference-posts/screenshots", { form }));
    setUploading(false);
    if (!result) return;
    void mutate();
    const left = result.skipped + Math.max(0, images.length - room);
    toast.success(`Added ${plural(result.added, "screenshot")}${left ? `, ${left} left out (limit of ${MAX_EXAMPLES})` : ""}${result.job ? ". The brain is reading them." : ""}`);
    if (!result.job && !boot.providers.claude.set) toast.message("Connect Claude in Settings to have screenshots read automatically.");
  };

  const change = async (post: ReferencePost, patch: Partial<ReferencePost>) => {
    void mutate(posts?.map((item) => (item.id === post.id ? { ...item, ...patch } : item)), { revalidate: false });
    await attempt(() => api(`reference-posts/${post.id}`, { method: "PATCH", body: patch }));
    void mutate();
  };
  const remove = async (post: ReferencePost) => {
    void mutate(posts?.filter((item) => item.id !== post.id), { revalidate: false });
    await attempt(() => api(`reference-posts/${post.id}`, { method: "DELETE" }));
    void mutate();
  };
  const read = async (post: ReferencePost) => {
    const result = await attempt(() => api<{ job: Job | null }>(`reference-posts/${post.id}/read`, { method: "POST" }));
    if (result && !result.job) toast.error("Claude is not connected yet. Add its key in Settings → AI models.");
    void mutate();
  };

  return (
    <section
      className={cn("rounded-[28px] border p-5 transition-colors sm:p-6", over ? "border-ink bg-ink/[0.02]" : "border-line bg-white")}
      onDragOver={(event) => {
        if (!event.dataTransfer.types.includes("Files")) return;
        event.preventDefault();
        setOver(true);
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node)) setOver(false);
      }}
      onDrop={(event) => {
        event.preventDefault();
        setOver(false);
        void upload([...event.dataTransfer.files]);
      }}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <SchoolTag school={school} />
          <h2 className="text-[18px] font-[450] tracking-[-0.01em]">{school.name}</h2>
          <Pill tone={count >= MAX_EXAMPLES ? "amber" : "neutral"}>
            {count} of {MAX_EXAMPLES}
          </Pill>
        </div>
        <div className="flex gap-2">
          <Button icon={<ClipboardPaste />} disabled={!room} onClick={() => setPaste(true)}>
            Paste text
          </Button>
          <Button variant="primary" icon={<ImagePlus />} loading={uploading} disabled={!room} onClick={() => input.current?.click()}>
            Add screenshots
          </Button>
          <input
            ref={input}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            multiple
            hidden
            aria-label={`Add ${school.short_name} screenshots`}
            onChange={(event) => {
              void upload([...(event.target.files ?? [])]);
              event.target.value = "";
            }}
          />
        </div>
      </div>

      <div className="mt-5">
        <StyleGuide school={school} posts={posts ?? []} />
      </div>

      {posts && !posts.length ? (
        <div className="mt-4 rounded-[20px] border border-dashed border-line-strong px-6 py-10 text-center">
          <p className="text-[15px] font-medium">Show the brain how {school.short_name} really posts</p>
          <p className="mx-auto mt-1.5 max-w-[56ch] text-[13.5px] leading-relaxed text-muted">
            Drop screenshots of published posts here, or paste their text. Up to {MAX_EXAMPLES} per school. The brain reads each caption word for word, notes how the post looked, and learns the copywriting
            techniques, emoji and hashtags from them.
          </p>
        </div>
      ) : (
        <div className="mt-4 grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {(posts ?? []).map((post) => (
            <ExampleCard key={post.id} post={post} onChange={(patch) => change(post, patch)} onRemove={() => remove(post)} onRead={() => read(post)} />
          ))}
        </div>
      )}
      <PasteModal
        school={school}
        room={room}
        open={paste}
        onClose={() => setPaste(false)}
        onDone={() => {
          setPaste(false);
          void mutate();
        }}
      />
    </section>
  );
}

/** The Brain's examples tab: real posts per school and the style guide learned from them. */
export function PostExamples() {
  const { boot, current } = useApp();
  return (
    <div className="space-y-6">
      {(current ? [current] : boot.schools).map((school) => (
        <SchoolExamples key={school.id} school={school} />
      ))}
    </div>
  );
}
