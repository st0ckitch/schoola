"use client";

import { Check, CheckCheck, Clapperboard, Copy, Download, Ellipsis, Expand, Eye, FileArchive, ImagePlus, Images, Languages, LoaderCircle, Palette, PenLine, RefreshCw, Ruler, Sparkles, Trash2, Undo2, WandSparkles } from "lucide-react";
import { useRouter } from "next/navigation";
import * as React from "react";
import { toast } from "sonner";
import useSWR from "swr";
import type { EventItem, MediaItem, Platform, Post, PostCopy, Visual } from "@/lib/types";
import { CANVASES, type CanvasId, MEDIA_TYPE_LABEL, PLATFORMS, PLATFORM_LABEL } from "@/lib/constants";
import { api, attempt, copyText, downloadBlob, slugify } from "@/lib/client";
import { cn } from "@/lib/cn";
import { plural, shortDate, timeAgo } from "@/lib/format";
import { FormatPill, PlatformIcon, SchoolTag, StatusPill } from "./brand";
import { useVisualFonts } from "./composer";
import { PhotoChooser } from "./photo-chooser";
import { PostPreview } from "./post-preview";
import { useApp, useRefresh } from "./providers";
import { Button, Confirm, Field, Input, Menu, MenuItem, MenuSeparator, Notice, Pill, Select, Textarea, Tooltip } from "./ui";
import { VisualFrame, type VisualFrameHandle, htmlToPng } from "./visual-frame";

const STEPS = [
  { match: /knowledge|queued|starting/i, label: "Reading the knowledge base" },
  { match: /copy/i, label: "Writing the copy" },
  { match: /design|visual|image/i, label: "Designing the visual" },
];

function Generating({ post, compact }: { post: Post; compact?: boolean }) {
  const steps = post.mode === "copy" ? STEPS.slice(0, 2) : STEPS;
  const current = Math.max(0, steps.findIndex((step) => step.match.test(post.stage ?? "")));
  return (
    <div className={cn("aurora flex flex-col items-center justify-center rounded-[24px] border border-line text-center", compact ? "px-6 py-10" : "min-h-[420px] px-8 py-14")}>
      <span className="mb-5 flex size-12 items-center justify-center rounded-2xl bg-surface shadow-soft">
        <Sparkles className="size-5 animate-pulse text-violet-ink" />
      </span>
      <div className="text-[17px] font-[450] tracking-[-0.01em]">{post.stage ?? "Working on it"}</div>
      <p className="mt-1 text-[13px] text-muted">This usually takes under a minute. You can leave this page; it keeps going.</p>
      <ol className="mt-6 space-y-2 text-left">
        {steps.map((step, index) => (
          <li key={step.label} className={cn("flex items-center gap-2.5 text-[13px]", index < current ? "text-muted" : index === current ? "font-medium text-ink" : "text-faint")}>
            <span className={cn("flex size-5 items-center justify-center rounded-full", index < current ? "bg-lime text-ink" : index === current ? "bg-surface" : "border border-line-strong")}>
              {index < current ? <Check className="size-3" /> : index === current ? <LoaderCircle className="size-3.5 animate-spin" /> : null}
            </span>
            {step.label}
          </li>
        ))}
      </ol>
    </div>
  );
}

/** Width at which a box of the given aspect ratio fits inside the element, leaving `padding` on every side. */
function useFit(ratio: number, padding = 20): [(element: HTMLDivElement | null) => void, number] {
  const [element, setElement] = React.useState<HTMLDivElement | null>(null);
  const [width, setWidth] = React.useState(0);
  React.useLayoutEffect(() => {
    if (!element) return;
    const update = () => setWidth(Math.max(120, Math.floor(Math.min(element.clientWidth - padding * 2, (element.clientHeight - padding * 2) * ratio))));
    update();
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, [element, ratio, padding]);
  return [setElement, width];
}

function canvasOf(visual: Visual | undefined): CanvasId {
  const match = Object.values(CANVASES).find((canvas) => canvas.width === visual?.width && canvas.height === visual?.height);
  return (match?.id as CanvasId) ?? "portrait";
}

export function PostWorkspace({ postId, onDeleted }: { postId: string; onDeleted: () => void }) {
  const router = useRouter();
  const { schoolById, boot } = useApp();
  const refresh = useRefresh();
  const { data: post, mutate } = useSWR<Post>(`posts/${postId}`, { refreshInterval: (latest) => (latest?.status === "generating" ? 1200 : 0), keepPreviousData: false });
  const fonts = useVisualFonts(post?.school_id);

  const [copy, setCopy] = React.useState<PostCopy>({});
  const [title, setTitle] = React.useState("");
  const [saved, setSaved] = React.useState<"idle" | "saving" | "saved">("idle");
  const dirty = React.useRef(false);
  const [previewing, setPreviewing] = React.useState(false);
  const [selected, setSelected] = React.useState(0);
  const [feedback, setFeedback] = React.useState("");
  const [onlySlide, setOnlySlide] = React.useState(false);
  const [rewrite, setRewrite] = React.useState<string | null>(null);
  const [editing, setEditing] = React.useState(false);
  const [exporting, setExporting] = React.useState(false);
  const [confirmDelete, setConfirmDelete] = React.useState(false);
  const [choosing, setChoosing] = React.useState(false);
  const [restyling, setRestyling] = React.useState(false);
  // The event's own photos, to know whether a visual can be designed without choosing any.
  const { data: eventData } = useSWR<{ event: EventItem; media: MediaItem[] }>(post?.event_id ? `events/${post.event_id}` : null);
  const shown = post?.visuals?.[Math.min(selected, Math.max(0, (post?.visuals?.length ?? 1) - 1))];
  const [stage, fitWidth] = useFit(shown ? shown.width / shown.height : 0.8);
  const mainFrame = React.useRef<VisualFrameHandle>(null);
  const thumbFrames = React.useRef(new Map<string, VisualFrameHandle>());
  const wasGenerating = React.useRef(false);

  // Take the server's version whenever it changes and there are no unsaved local edits.
  React.useEffect(() => {
    if (!post || dirty.current) return;
    setCopy(post.copy ?? {});
    setTitle(post.title);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [post?.id, post?.updated_at]);

  React.useEffect(() => {
    setSelected(0);
    setEditing(false);
    setFeedback("");
    setRewrite(null);
    dirty.current = false;
  }, [postId]);

  React.useEffect(() => {
    if (!post) return;
    if (wasGenerating.current && post.status !== "generating") void refresh("posts", "ideas", "overview", "activity");
    wasGenerating.current = post.status === "generating";
  }, [post, refresh]);

  // Autosave copy and title edits a moment after typing stops.
  React.useEffect(() => {
    if (!dirty.current || !post) return;
    setSaved("saving");
    const timer = setTimeout(async () => {
      const result = await attempt(() => api<Post>(`posts/${post.id}`, { method: "PATCH", body: { copy, title: title.trim() || post.title } }));
      dirty.current = false;
      if (result) {
        setSaved("saved");
        void mutate(result, { revalidate: false });
        void refresh("posts");
      } else setSaved("idle");
    }, 800);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [copy, title]);

  if (!post) return <div className="skeleton h-full min-h-[420px] rounded-[24px]" />;

  const school = schoolById(post.school_id);
  const visuals = post.visuals ?? [];
  const index = Math.min(selected, Math.max(0, visuals.length - 1));
  const visual = visuals[index];
  const generating = post.status === "generating";
  // One caption for every network: shown once, saved under each of them.
  const platformCopy = post.platforms.map((item) => copy.platforms?.[item]).find(Boolean) ?? (copy.platforms ? Object.values(copy.platforms)[0] : undefined);
  const limit = Math.min(...post.platforms.map((item) => PLATFORMS.find((p) => p.id === item)?.limit ?? 2200));
  const strictest = PLATFORM_LABEL[post.platforms.find((item) => (PLATFORMS.find((p) => p.id === item)?.limit ?? 2200) === limit) ?? post.platforms[0] ?? "instagram"];
  const captionLength = (platformCopy?.caption.length ?? 0) + (platformCopy?.hashtags.length ? platformCopy.hashtags.join(" ").length + 2 : 0);
  const translation = copy.translation ?? null;
  const canvas = canvasOf(visual);

  const edit = (changes: Partial<PostCopy>) => {
    dirty.current = true;
    setCopy((current) => ({ ...current, ...changes }));
  };
  const editPlatform = (changes: Partial<{ caption: string; hashtags: string[] }>) => {
    const base = platformCopy ?? { caption: "", hashtags: [] };
    const next = { ...base, ...changes };
    edit({ platforms: Object.fromEntries(post.platforms.map((item) => [item, next])), translation: changes.caption != null ? null : copy.translation });
  };

  const run = async (body: Record<string, unknown>) => {
    if (dirty.current) {
      await api(`posts/${post.id}`, { method: "PATCH", body: { copy, title: title.trim() || post.title } }).catch(() => {});
      dirty.current = false;
    }
    setEditing(false);
    const next = await attempt(() => api<Post>(`posts/${post.id}/run`, { body }));
    if (next) void mutate(next, { revalidate: false });
  };

  const setStatus = async (status: Post["status"]) => {
    const next = await attempt(() => api<Post>(`posts/${post.id}`, { method: "PATCH", body: { status } }));
    if (next) {
      void mutate(next, { revalidate: false });
      void refresh("posts", "ideas", "overview");
      toast.success(status === "approved" ? "Approved" : status === "published" ? "Marked as published" : "Back to draft");
    }
  };

  const saveExport = (item: Visual, blob: Blob, log: boolean) => {
    const form = new FormData();
    form.append("file", blob, "export.png");
    if (!log) form.append("log", "0");
    void api(`visuals/${item.id}/export`, { form }).catch(() => {});
  };

  const render = async (item: Visual, position: number): Promise<Blob> => {
    const handle = position === index ? mainFrame.current : thumbFrames.current.get(item.id);
    if (!handle) throw new Error("The visual is still loading. Try again in a moment.");
    return handle.toPng();
  };

  const download = async () => {
    if (!visual) return;
    setExporting(true);
    const blob = await attempt(() => render(visual, index));
    setExporting(false);
    if (!blob) return;
    downloadBlob(blob, `${slugify(post.title)}${visuals.length > 1 ? `-${index + 1}` : ""}.png`);
    saveExport(visual, blob, true);
  };

  const downloadAll = async () => {
    setExporting(true);
    const done = await attempt(async () => {
      const { default: JSZip } = await import("jszip");
      const zip = new JSZip();
      for (let i = 0; i < visuals.length; i++) {
        const blob = await render(visuals[i], i);
        zip.file(`${slugify(post.title)}-${String(i + 1).padStart(2, "0")}.png`, blob);
        saveExport(visuals[i], blob, i === 0);
      }
      downloadBlob(await zip.generateAsync({ type: "blob" }), `${slugify(post.title)}.zip`);
      return true;
    });
    setExporting(false);
    if (done) toast.success(`Downloaded ${visuals.length} slides`);
  };

  // Visuals drawn from layouts can be drawn again in any size, with no new design.
  const resizable = visuals.length > 0 && visuals.every((item) => item.kind === "html" && !!item.spec);
  const downloadSizes = async () => {
    setExporting(true);
    const done = await attempt(async () => {
      const { default: JSZip } = await import("jszip");
      const zip = new JSZip();
      const name = slugify(post.title);
      for (const size of Object.values(CANVASES)) {
        const drawn = await api<{ width: number; height: number; slides: { idx: number; html: string }[] }>(`posts/${post.id}/render?canvas=${size.id}`);
        const folder = `${drawn.width}x${drawn.height} ${size.use}`;
        for (const slide of drawn.slides) {
          const blob = await htmlToPng(slide.html, { width: drawn.width, height: drawn.height }, fonts);
          zip.file(`${folder}/${name}${drawn.slides.length > 1 ? `-${String(slide.idx + 1).padStart(2, "0")}` : ""}-${size.id}.png`, blob);
        }
      }
      downloadBlob(await zip.generateAsync({ type: "blob" }), `${name}-all-sizes.zip`);
      return true;
    });
    setExporting(false);
    if (done) toast.success(`Downloaded ${Object.keys(CANVASES).length} sizes${visuals.length > 1 ? ` of ${visuals.length} slides` : ""}`);
  };

  const covered = !!(visual?.spec as { cover?: unknown } | null)?.cover;
  const hasPhotoOnVisual = (() => {
    const spec = visual?.spec as { photo?: unknown; gallery?: unknown[]; people?: { photo?: unknown }[] } | null;
    return !!spec && (!!spec.photo || !!spec.gallery?.length || !!spec.people?.some((person) => person.photo));
  })();
  const toggleCover = async () => {
    setRestyling(true);
    const next = await attempt(() => api<Post & { cover: boolean }>(`posts/${post.id}/cover`, { body: visuals.length > 1 ? { slide: index } : {} }));
    setRestyling(false);
    if (!next) return;
    void mutate(next, { revalidate: false });
    void refresh("posts");
    toast.success(next.cover ? "The photo now fills the visual" : "Back to the layout");
  };

  const restyle = async () => {
    setRestyling(true);
    const next = await attempt(() => api<Post & { look: string }>(`posts/${post.id}/restyle`, { body: {} }));
    setRestyling(false);
    if (!next) return;
    void mutate(next, { revalidate: false });
    void refresh("posts");
    toast.success(`New look: ${next.look}`);
  };

  const finishEditing = async () => {
    const html = mainFrame.current?.currentHtml();
    setEditing(false);
    if (!visual || !html || html === visual.html) return;
    const updated = await attempt(() => api<Visual>(`visuals/${visual.id}`, { method: "PATCH", body: { html } }));
    if (updated) {
      toast.success("Changes saved");
      void mutate();
    }
  };

  // Photos the brain can design with: the ones chosen for the post, or the event's own.
  const chosen = post.media_ids ?? [];
  const hasPhotos = chosen.length > 0 || !post.event_id || (eventData ? eventData.media.length > 0 : true);
  const noPhotosError = !!post.error && /no photos or videos yet/i.test(post.error);
  const designWith = async (ids: string[]) => {
    const saved = await attempt(() => api<Post>(`posts/${post.id}`, { method: "PATCH", body: { media_ids: ids } }));
    if (!saved) return;
    setChoosing(false);
    await run({ target: "visual", ...(post.mode === "copy" ? { mode: "full" } : {}) });
  };

  const fullCaption = platformCopy ? `${platformCopy.caption}${platformCopy.hashtags.length ? `\n\n${platformCopy.hashtags.join(" ")}` : ""}` : "";
  const translatedCaption = translation ? `${translation.caption}${platformCopy?.hashtags.length ? `\n\n${platformCopy.hashtags.join(" ")}` : ""}` : "";
  const copyModel = post.models?.copy;
  const visualModel = post.models?.visual;

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* Title row */}
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <input
            value={title}
            disabled={generating}
            onChange={(event) => {
              dirty.current = true;
              setTitle(event.target.value);
            }}
            aria-label="Post title"
            className="w-full truncate bg-transparent text-[21px] font-[450] tracking-[-0.02em] outline-none placeholder:text-faint"
            placeholder="Untitled post"
          />
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
            <SchoolTag school={school} />
            <FormatPill format={post.media_type} />
            <StatusPill status={post.status} />
            {post.event_title ? <Pill tone="outline">{post.event_title}</Pill> : null}
            {post.scheduled_on ? (
              <Pill tone="outline">
                {shortDate(post.scheduled_on)}
                {post.scheduled_time ? ` · ${post.scheduled_time}` : ""}
              </Pill>
            ) : null}
            <span className="ml-1 text-[12px] text-faint">{saved === "saving" ? "Saving…" : saved === "saved" ? "Saved" : `Updated ${timeAgo(post.updated_at)}`}</span>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {post.status === "draft" ? (
            <Button variant="primary" icon={<Check />} disabled={generating} onClick={() => setStatus("approved")}>
              Approve
            </Button>
          ) : post.status === "approved" ? (
            <Button variant="primary" icon={<CheckCheck />} onClick={() => setStatus("published")}>
              Mark as published
            </Button>
          ) : null}
          <Menu
            trigger={
              <Button variant="outline" size="icon" aria-label="More actions">
                <Ellipsis />
              </Button>
            }
          >
            <MenuItem icon={<RefreshCw />} disabled={generating} onSelect={() => run({ target: "all" })}>
              Regenerate everything
            </MenuItem>
            {visual && visual.kind === "html" && visual.spec && ((visual.spec as { hidden?: unknown[] }).hidden?.length || Object.keys((visual.spec as { nudges?: object }).nudges ?? {}).length) ? (
              <MenuItem
                icon={<Undo2 />}
                disabled={generating}
                onSelect={async () => {
                  const updated = await attempt(() => api<Visual>(`visuals/${visual.id}/reset-edits`, { body: {} }));
                  if (updated) {
                    toast.success("Removed text is back and blocks are where the layout put them");
                    void mutate();
                  }
                }}
              >
                Reset text edits on this slide
              </MenuItem>
            ) : null}
            {post.status !== "draft" && !generating ? (
              <MenuItem icon={<Undo2 />} onSelect={() => setStatus("draft")}>
                Back to draft
              </MenuItem>
            ) : null}
            {post.event_id || post.idea_id ? (
              <MenuItem icon={<Clapperboard />} onSelect={() => router.push(`/briefs?new=1${post.idea_id ? `&idea=${post.idea_id}` : `&event=${post.event_id}`}`)}>
                Create production brief
              </MenuItem>
            ) : null}
            <MenuSeparator />
            <MenuItem icon={<Trash2 />} danger onSelect={() => setConfirmDelete(true)}>
              Delete post
            </MenuItem>
          </Menu>
        </div>
      </div>

      {post.error && !generating ? (
        <Notice
          tone="rose"
          className="mb-4"
          action={
            noPhotosError ? (
              <Button size="sm" icon={<Images />} onClick={() => setChoosing(true)}>
                Choose photos
              </Button>
            ) : (
              <Button size="sm" onClick={() => run({ target: Object.keys(post.copy?.platforms ?? {}).length ? "visual" : "all" })}>
                Try again
              </Button>
            )
          }
        >
          {post.error}
        </Notice>
      ) : null}

      <div className="grid min-h-0 flex-1 gap-5 xl:grid-cols-[minmax(0,1fr)_392px]">
        {/* Visual */}
        <section className="flex min-h-0 flex-col">
          {generating && !visuals.length ? (
            <Generating post={post} />
          ) : post.mode === "copy" ? (
            <div className="flex min-h-[360px] flex-1 flex-col items-center justify-center rounded-[24px] border border-dashed border-line-strong px-8 text-center">
              <ImagePlus className="mb-3 size-6 text-faint" />
              <div className="text-[15px] font-medium">Copy only</div>
              <p className="mt-1 max-w-xs text-[13px] leading-relaxed text-muted">This post has captions and no visual. The brain can design one from the same brief.</p>
              <div className="mt-5 flex flex-wrap justify-center gap-2">
                {hasPhotos ? (
                  <Button variant="accent" icon={<Sparkles />} disabled={generating} onClick={() => run({ target: "visual", mode: "full" })}>
                    Design a visual
                  </Button>
                ) : null}
                <Button variant={hasPhotos ? "outline" : "accent"} icon={<Images />} disabled={generating} onClick={() => setChoosing(true)}>
                  {chosen.length ? `Photos (${chosen.length})` : "Choose photos"}
                </Button>
              </div>
            </div>
          ) : visual ? (
            <>
              <div className="mb-3 flex flex-wrap items-center gap-2">
                <Tooltip label={resizable ? "The same design, drawn for another network's size" : "Redesigns the visual for this size"}>
                  <Select value={canvas} disabled={generating} onChange={(event) => run({ target: "visual", canvas: event.target.value })} className="w-[156px] shrink-0" aria-label="Size">
                    {Object.values(CANVASES).map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.label}
                      </option>
                    ))}
                  </Select>
                </Tooltip>
                <span className="hidden text-[12px] tabular-nums text-faint 2xl:inline">
                  {visual.width} × {visual.height}
                </span>
                <div className="ml-auto flex flex-wrap items-center justify-end gap-1.5">
                  {resizable && (hasPhotoOnVisual || covered) ? (
                    <Tooltip label={covered ? "Back to the layout this visual had" : "Show the whole photo: it fills the visual and the words go over it"}>
                      <Button size="sm" icon={covered ? <Undo2 /> : <Expand />} loading={restyling} disabled={generating || editing} onClick={toggleCover}>
                        {covered ? "Back to layout" : "Show more photo"}
                      </Button>
                    </Tooltip>
                  ) : null}
                  {resizable ? (
                    <Tooltip label="Same words and photos in another colour tone and photo shape. Press again for the next one.">
                      <Button size="sm" icon={<Palette />} loading={restyling} disabled={generating || editing} onClick={restyle}>
                        New look
                      </Button>
                    </Tooltip>
                  ) : null}
                  <Tooltip label="Choose the photos the design is built on: upload, Google Drive or the photo library">
                    <Button size="sm" icon={<Images />} disabled={generating || editing} onClick={() => setChoosing(true)}>
                      {chosen.length ? `Photos (${chosen.length})` : "Photos"}
                    </Button>
                  </Tooltip>
                  {visual.kind === "html" ? (
                    editing ? (
                      <Button size="sm" variant="primary" icon={<Check />} onClick={finishEditing}>
                        Done editing
                      </Button>
                    ) : (
                      <Tooltip label="Retype any text, remove a line with its ×, drag a block by its handle (it snaps to the centre and the margins), move a photo or scroll on it to zoom">
                        <Button size="sm" icon={<PenLine />} disabled={generating} onClick={() => setEditing(true)}>
                          Edit
                        </Button>
                      </Tooltip>
                    )
                  ) : null}
                  <Button size="sm" variant="primary" icon={<Download />} loading={exporting} disabled={generating || editing} onClick={download}>
                    PNG
                  </Button>
                  {resizable || visuals.length > 1 ? (
                    <Menu
                      trigger={
                        <Button size="icon-sm" variant="outline" aria-label="More downloads" disabled={generating || editing || exporting}>
                          <FileArchive />
                        </Button>
                      }
                    >
                      {resizable ? (
                        <MenuItem icon={<Ruler />} onSelect={downloadSizes}>
                          All sizes, as a ZIP
                        </MenuItem>
                      ) : null}
                      {visuals.length > 1 ? (
                        <MenuItem icon={<FileArchive />} onSelect={downloadAll}>
                          All slides in this size, as a ZIP
                        </MenuItem>
                      ) : null}
                    </Menu>
                  ) : null}
                </div>
              </div>

              <div ref={stage} data-stage className="relative flex min-h-[300px] flex-1 items-center justify-center overflow-hidden rounded-[24px] border border-line bg-wash/70">
                <div style={{ width: fitWidth || undefined }} className={fitWidth ? "" : "invisible w-40"}>
                  <VisualFrame key={`${visual.id}:${visual.updated_at}`} ref={mainFrame} visual={visual} fonts={fonts} editable={editing} className={cn("shadow-pop", editing && "outline outline-2 outline-offset-4 outline-ink")} />
                </div>
                {generating ? (
                  <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 rounded-[24px] bg-surface/75 backdrop-blur-sm">
                    <LoaderCircle className="size-5 animate-spin text-violet-ink" />
                    <span className="text-[13.5px] font-medium">{post.stage ?? "Working on it"}</span>
                  </div>
                ) : null}
              </div>

              {visuals.length > 1 ? (
                <div className="mt-3 flex gap-2 overflow-x-auto p-0.5 pb-1">
                  {visuals.map((item, position) => (
                    <button key={item.id} onClick={() => { setSelected(position); setEditing(false); }} aria-label={`Slide ${position + 1}`} style={{ width: Math.round(Math.min(64, 78 * (item.width / item.height))) }} className={cn("relative shrink-0 rounded-[11px] p-[3px] transition-shadow", position === index ? "shadow-[0_0_0_2px_#0d0d0f]" : "opacity-80 hover:opacity-100")}>
                      <VisualFrame
                        key={`${item.id}:${item.updated_at}`}
                        ref={(handle) => {
                          if (handle) thumbFrames.current.set(item.id, handle);
                          else thumbFrames.current.delete(item.id);
                        }}
                        visual={item}
                        fonts={fonts}
                        rounded="rounded-[9px]"
                      />
                      <span className="absolute bottom-1.5 right-1.5 rounded-full bg-ink/70 px-1.5 text-[10px] font-medium tabular-nums text-white">{position + 1}</span>
                    </button>
                  ))}
                </div>
              ) : null}

              <form
                onSubmit={(event) => {
                  event.preventDefault();
                  if (!feedback.trim()) return;
                  void run({ target: "visual", feedback, slide: onlySlide && visuals.length > 1 ? index : null });
                  setFeedback("");
                }}
                className="mt-3 flex items-center gap-1.5 rounded-full border border-line bg-surface p-1.5 pl-4 transition-colors focus-within:border-ink/40"
              >
                <WandSparkles className="size-4 shrink-0 text-violet-ink" />
                <input value={feedback} onChange={(event) => setFeedback(event.target.value)} disabled={generating} aria-label="Describe a change to the design" placeholder="Describe a change to the design…" className="min-w-0 flex-1 bg-transparent px-1 text-[13.5px] outline-none placeholder:text-faint" />
                {visuals.length > 1 ? (
                  <Tooltip label={onlySlide ? `Only slide ${index + 1} will be redesigned` : "Every slide will be redesigned"}>
                    <button type="button" role="switch" aria-checked={onlySlide} aria-label={`Change slide ${index + 1} only`} onClick={() => setOnlySlide((value) => !value)} className={cn("h-8 shrink-0 rounded-full px-2.5 text-[12px] font-medium transition-colors", onlySlide ? "bg-ink text-white" : "text-muted hover:bg-ink/[0.05] hover:text-ink")}>
                      {onlySlide ? `Slide ${index + 1} only` : "All slides"}
                    </button>
                  </Tooltip>
                ) : null}
                <Button type="submit" size="sm" variant="soft" disabled={generating || !feedback.trim()}>
                  Redesign
                </Button>
              </form>
            </>
          ) : (
            <div className="flex min-h-[360px] flex-1 flex-col items-center justify-center rounded-[24px] border border-dashed border-line-strong px-8 text-center">
              <ImagePlus className="mb-3 size-6 text-faint" />
              <div className="text-[15px] font-medium">No visual yet</div>
              <p className="mt-1 max-w-sm text-[13px] leading-relaxed text-muted">
                {chosen.length
                  ? `It will be built on the ${plural(chosen.length, "photo")} you chose.`
                  : hasPhotos
                    ? post.event_id
                      ? "The brain picks the event's best photos, or you choose them."
                      : "The brain picks fitting photos from the library, or you choose them."
                    : "This event has no photos yet. Upload some, or pick them from Google Drive."}
              </p>
              <div className="mt-4 flex flex-wrap justify-center gap-2">
                {hasPhotos ? (
                  <Button variant="accent" icon={<Sparkles />} disabled={generating} onClick={() => run({ target: "visual" })}>
                    Design the visual
                  </Button>
                ) : null}
                <Button variant={hasPhotos ? "outline" : "accent"} icon={<Images />} disabled={generating} onClick={() => setChoosing(true)}>
                  {chosen.length ? `Photos (${chosen.length})` : "Choose photos"}
                </Button>
              </div>
            </div>
          )}
        </section>

        {/* Copy */}
        <section className="flex min-h-0 flex-col overflow-y-auto rounded-[24px] border border-line">
          {generating && !Object.keys(copy.platforms ?? {}).length ? (
            <div className="p-4">
              <Generating post={post} compact />
            </div>
          ) : (
            <div className="space-y-5 p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-[13px] text-muted">
                  <span className="font-medium text-ink">Caption</span>
                  <span>·</span>
                  <span className="flex items-center gap-1">
                    {post.platforms.map((item) => (
                      <PlatformIcon key={item} platform={item} className="size-[14px]" />
                    ))}
                  </span>
                  <span>the same on every network</span>
                </div>
                <Button size="sm" icon={<Eye />} disabled={!platformCopy} onClick={() => setPreviewing(true)}>
                  Preview
                </Button>
              </div>

              {platformCopy ? (
                <div>
                  <Textarea autoGrow value={platformCopy.caption} disabled={generating} onChange={(event) => editPlatform({ caption: event.target.value })} aria-label="Caption" className="min-h-[150px] text-[14px]" />
                  <Textarea
                    autoGrow
                    rows={1}
                    value={platformCopy.hashtags.join(" ")}
                    disabled={generating}
                    onChange={(event) => editPlatform({ hashtags: event.target.value.split(/\s+/).filter(Boolean).map((tag) => (tag.startsWith("#") ? tag : `#${tag}`)) })}
                    aria-label="Hashtags"
                    placeholder="#hashtags"
                    className="mt-2 min-h-[40px] text-[13.5px] text-violet-ink"
                  />
                  <div className="mt-2.5 flex items-center justify-between gap-2">
                    <Tooltip label={`${strictest} allows ${limit.toLocaleString()} characters, the least of the networks chosen`}>
                      <span className={cn("text-[12px] tabular-nums", captionLength > limit ? "font-medium text-rose-ink" : "text-faint")}>
                        {captionLength.toLocaleString()} / {limit.toLocaleString()}
                      </span>
                    </Tooltip>
                    <div className="flex gap-1.5">
                      <Button size="sm" variant="ghost" icon={<RefreshCw />} disabled={generating} onClick={() => setRewrite(rewrite === null ? "" : null)}>
                        Rewrite
                      </Button>
                      <Button size="sm" icon={<Copy />} onClick={() => copyText(fullCaption, "Caption copied")}>
                        Copy
                      </Button>
                    </div>
                  </div>
                  {rewrite !== null ? (
                    <form
                      onSubmit={(event) => {
                        event.preventDefault();
                        void run({ target: "copy", feedback: rewrite || "Write a fresh alternative with a different opening line." });
                        setRewrite(null);
                      }}
                      className="mt-2.5 space-y-2 rounded-2xl bg-wash p-3"
                    >
                      <Input data-autofocus autoFocus value={rewrite} onChange={(event) => setRewrite(event.target.value)} placeholder="What should change? Shorter, warmer, mention the time… or leave empty for a fresh take" className="h-9 text-[13px]" />
                      <div className="flex justify-end gap-1.5">
                        <Button size="sm" variant="primary" type="submit">
                          Rewrite
                        </Button>
                      </div>
                    </form>
                  ) : null}

                  <div className="mt-4 rounded-[18px] border border-line">
                    <div className="flex items-center justify-between gap-2 px-4 py-3">
                      <span className="flex items-center gap-2 text-[13.5px] font-medium">
                        <Languages className="size-4" /> {translation ? `${translation.language} version` : "Other language"}
                      </span>
                      <Button size="sm" variant={translation ? "ghost" : "soft"} icon={<Languages />} disabled={generating} onClick={() => run({ target: "translate" })}>
                        {translation ? "Translate again" : /georgian/i.test(post.language ?? school?.languages?.[0] ?? "") || /[ა-ჰ]/.test(platformCopy.caption) ? "Translate to English" : "Translate to Georgian"}
                      </Button>
                    </div>
                    {translation ? (
                      <div className="space-y-2 px-4 pb-4">
                        <Textarea autoGrow value={translation.caption} disabled={generating} onChange={(event) => edit({ translation: { ...translation, caption: event.target.value } })} aria-label={`${translation.language} caption`} className="min-h-[120px] text-[13.5px]" />
                        {translation.headline ? (
                          <p className="text-[12.5px] text-muted">
                            On the visual: <span className="text-ink">{translation.headline}</span>
                            {translation.subheadline ? <> · {translation.subheadline}</> : null}
                            {translation.cta ? <> · {translation.cta}</> : null}
                          </p>
                        ) : null}
                        <div className="flex justify-end gap-1.5">
                          <Button size="sm" icon={<Copy />} onClick={() => copyText(translatedCaption, `${translation.language} caption copied`)}>
                            Copy {translation.language}
                          </Button>
                        </div>
                      </div>
                    ) : (
                      <p className="px-4 pb-3.5 text-[12.5px] text-muted">A version of the caption and the words on the visual in the other language, kept under the original.</p>
                    )}
                  </div>
                </div>
              ) : (
                <div className="rounded-2xl bg-wash px-4 py-6 text-center">
                  <p className="text-[13px] text-muted">No caption yet.</p>
                  <Button size="sm" className="mt-3" disabled={generating} onClick={() => run({ target: "copy" })}>
                    Write it
                  </Button>
                </div>
              )}

              {post.media_type === "video" && copy.video ? (
                <div className="rounded-[18px] border border-line p-4">
                  <div className="mb-3 flex items-center justify-between">
                    <span className="flex items-center gap-2 text-[13.5px] font-medium">
                      <Clapperboard className="size-4" /> Reel plan
                    </span>
                    <span className="text-[12px] text-muted">{copy.video.duration}</span>
                  </div>
                  <p className="text-[13px] leading-relaxed text-ink-soft">
                    <span className="font-medium text-ink">Hook.</span> {copy.video.hook}
                  </p>
                  <ol className="mt-3 space-y-2.5">
                    {copy.video.beats.map((beat, position) => (
                      <li key={position} className="flex gap-3 text-[12.5px] leading-snug">
                        <span className="w-[52px] shrink-0 font-mono text-[11.5px] tabular-nums text-muted">{beat.time}</span>
                        <span className="min-w-0">
                          <span className="text-ink-soft">{beat.visual}</span>
                          {beat.on_screen_text ? <span className="mt-0.5 block font-medium text-ink">“{beat.on_screen_text}”</span> : null}
                          {beat.audio ? <span className="block text-faint">{beat.audio}</span> : null}
                        </span>
                      </li>
                    ))}
                  </ol>
                  {copy.video.audio_suggestion ? <p className="mt-3 text-[12.5px] text-muted">Sound: {copy.video.audio_suggestion}</p> : null}
                  <Button size="sm" className="mt-3.5 w-full" icon={<Clapperboard />} onClick={() => router.push(`/briefs?new=1${post.idea_id ? `&idea=${post.idea_id}` : post.event_id ? `&event=${post.event_id}` : ""}`)}>
                    Create production brief
                  </Button>
                </div>
              ) : null}

              <details className="group rounded-[18px] border border-line" open={post.mode === "full" && post.media_type !== "video"}>
                <summary className="flex cursor-pointer list-none items-center justify-between px-4 py-3 text-[13.5px] font-medium">
                  Text on the visual
                  <span className="text-[12px] font-normal text-faint group-open:hidden">Headline, slides, call to action</span>
                </summary>
                <div className="space-y-3 px-4 pb-4">
                  <Field label="Headline">
                    <Input value={copy.headline ?? ""} disabled={generating} onChange={(event) => edit({ headline: event.target.value })} />
                  </Field>
                  <Field label="Supporting line">
                    <Input value={copy.subheadline ?? ""} disabled={generating} onChange={(event) => edit({ subheadline: event.target.value })} />
                  </Field>
                  <Field label="Call to action">
                    <Input value={copy.cta ?? ""} disabled={generating} onChange={(event) => edit({ cta: event.target.value })} />
                  </Field>
                  {copy.slides?.length ? (
                    <div className="space-y-2">
                      <div className="text-[13px] font-medium text-ink-soft">Slides</div>
                      {copy.slides.map((slide, position) => (
                        <div key={position} className="flex gap-2.5">
                          <span className="mt-2.5 w-4 shrink-0 text-right text-[12px] tabular-nums text-faint">{position + 1}</span>
                          <div className="min-w-0 flex-1 space-y-1.5">
                            <Input value={slide.title} disabled={generating} onChange={(event) => edit({ slides: copy.slides!.map((item, i) => (i === position ? { ...item, title: event.target.value } : item)) })} className="h-9 text-[13px] font-medium" />
                            <Input value={slide.body} disabled={generating} onChange={(event) => edit({ slides: copy.slides!.map((item, i) => (i === position ? { ...item, body: event.target.value } : item)) })} className="h-9 text-[13px]" />
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : null}
                  {post.mode === "full" ? (
                    <Button size="sm" variant="soft" icon={<Sparkles />} disabled={generating} onClick={() => run({ target: "visual" })} className="w-full">
                      Redesign the visual with this text
                    </Button>
                  ) : null}
                </div>
              </details>

              <Field label="Alt text" hint="for screen readers">
                <Textarea autoGrow rows={2} value={copy.alt_text ?? ""} disabled={generating} onChange={(event) => edit({ alt_text: event.target.value })} className="min-h-[60px] text-[13px]" />
              </Field>

              {copyModel || visualModel ? (
                <p className="text-[11.5px] leading-relaxed text-faint">
                  {copyModel ? `Copy by ${copyModel}` : ""}
                  {copyModel && visualModel ? " · " : ""}
                  {visualModel ? `Visual by ${visualModel}` : ""}
                  {boot.settings.models.visualEngine === "claude" && visualModel ? " (designed as a layout, exported as PNG)" : ""}
                </p>
              ) : null}
            </div>
          )}
        </section>
      </div>

      <PostPreview open={previewing} onClose={() => setPreviewing(false)} post={post} school={school} visuals={visuals} fonts={fonts} caption={platformCopy?.caption ?? ""} hashtags={platformCopy?.hashtags ?? []} />

      <PhotoChooser
        open={choosing}
        onClose={() => setChoosing(false)}
        schoolId={post.school_id}
        event={post.event_id ? { id: post.event_id, title: post.event_title ?? "this event" } : null}
        value={chosen}
        max={post.media_type === "carousel" ? 8 : 4}
        videos={post.media_type === "video" || post.media_type === "story"}
        confirmLabel={(count) => (visuals.length ? `Redesign with ${plural(count, "photo")}` : `Design with ${plural(count, "photo")}`)}
        onConfirm={designWith}
      />

      <Confirm
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title="Delete this post?"
        onConfirm={async () => {
          const done = await attempt(() => api(`posts/${post.id}`, { method: "DELETE" }));
          if (done) {
            toast.success("Post deleted");
            void refresh("posts", "ideas", "overview");
            onDeleted();
          }
        }}
      >
        “{post.title}” and its {MEDIA_TYPE_LABEL[post.media_type].toLowerCase()} visuals will be removed. If it came from the plan, the idea goes back to scheduled.
      </Confirm>
    </div>
  );
}
