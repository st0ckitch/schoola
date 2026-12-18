"use client";

import { Check, ExternalLink, Play, ScanEye, Sparkles, TriangleAlert } from "lucide-react";
import * as React from "react";
import useSWR from "swr";
import type { EventItem, MediaItem } from "@/lib/types";
import { cn } from "@/lib/cn";
import { clipLength, fileSize } from "@/lib/format";
import { Button, EmptyState, Modal, Pill, Skeleton } from "./ui";

export function MediaTile({
  item,
  selected,
  onSelect,
  onOpen,
  className,
}: {
  item: MediaItem;
  /** When defined the tile is selectable and shows a check mark. */
  selected?: boolean;
  onSelect?: () => void;
  onOpen?: () => void;
  className?: string;
}) {
  const selectable = selected !== undefined;
  return (
    <div className={cn("group relative aspect-square overflow-hidden rounded-[16px] bg-wash ring-ink transition-shadow", selected && "ring-2 ring-offset-2", className)}>
      <button type="button" onClick={selectable ? onSelect : onOpen} className="block size-full" aria-label={`${selectable ? (selected ? "Deselect" : "Select") : "Open"} ${item.name}`}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={item.thumb} alt={item.analysis ?? item.name} loading="lazy" className="size-full object-cover transition-transform duration-300 group-hover:scale-[1.03]" />
      </button>
      {item.kind === "video" ? (
        <span className="pointer-events-none absolute bottom-2 left-2 flex h-6 items-center gap-1 rounded-full bg-ink/75 px-2 text-[11px] font-medium text-white backdrop-blur">
          <Play className="size-3 fill-current" />
          {clipLength(item.duration_ms) || "Video"}
        </span>
      ) : null}
      {item.analyzed_at ? (
        <span title="Analysed by the brain" className="pointer-events-none absolute right-2 top-2 flex size-6 items-center justify-center rounded-full bg-surface/90 text-violet-ink shadow-sm">
          <Sparkles className="size-3.5" />
        </span>
      ) : null}
      {selectable ? (
        <span className={cn("pointer-events-none absolute left-2 top-2 flex size-6 items-center justify-center rounded-full border transition-colors", selected ? "border-ink bg-ink text-white" : "border-white/80 bg-ink/25 text-transparent")}>
          <Check className="size-3.5" />
        </span>
      ) : null}
      {selectable && onOpen ? (
        <button type="button" onClick={onOpen} aria-label={`Preview ${item.name}`} className="absolute bottom-2 right-2 flex size-7 items-center justify-center rounded-full bg-surface/90 text-ink opacity-0 shadow-sm transition-opacity focus:opacity-100 group-hover:opacity-100">
          <ScanEye className="size-4" />
        </button>
      ) : null}
    </div>
  );
}

/** Full-size preview of one photo or clip, with what the brain noted about it. */
export function MediaLightbox({ item, onClose }: { item: MediaItem | null; onClose: () => void }) {
  const meta = item?.analysis_meta;
  return (
    <Modal open={!!item} onOpenChange={(open) => !open && onClose()} title={item?.name ?? ""} size="xl">
      {item ? (
        <div className="grid gap-6 md:grid-cols-[minmax(0,1fr)_300px]">
          <div className="flex max-h-[68vh] items-center justify-center overflow-hidden rounded-[20px] bg-ink/[0.04]">
            {item.kind === "video" ? (
              <video key={item.id} src={item.url} poster={`${item.thumb}?s=960`} controls playsInline className="max-h-[68vh] w-auto max-w-full" />
            ) : (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={`${item.url}?w=1600`} alt={item.analysis ?? item.name} className="max-h-[68vh] w-auto max-w-full object-contain" />
            )}
          </div>
          <div className="min-w-0 space-y-4 text-[13.5px]">
            <div className="flex flex-wrap gap-1.5">
              <Pill>{item.kind === "video" ? "Video" : "Photo"}</Pill>
              {item.width && item.height ? <Pill tone="outline">{item.width} × {item.height}</Pill> : null}
              {item.duration_ms ? <Pill tone="outline">{clipLength(item.duration_ms)}</Pill> : null}
              {item.size ? <Pill tone="outline">{fileSize(item.size)}</Pill> : null}
              <Pill tone="outline">{item.source === "drive" ? "Google Drive" : "Uploaded"}</Pill>
            </div>
            {item.analysis ? (
              <div>
                <div className="mb-1.5 flex items-center gap-1.5 text-[12px] font-medium uppercase tracking-[0.06em] text-violet-ink">
                  <Sparkles className="size-3.5" /> What the brain sees
                </div>
                <p className="leading-relaxed text-ink-soft">{item.analysis}</p>
              </div>
            ) : (
              <p className="leading-relaxed text-muted">Not analysed yet. Run “Analyse media” on the event so the brain can describe this file and use it well.</p>
            )}
            {item.kind === "image" && meta?.quality ? (
              <dl className="space-y-2">
                <div className="flex justify-between gap-4">
                  <dt className="text-muted">Quality</dt>
                  <dd className="font-medium">{meta.quality} / 5</dd>
                </div>
                {meta.mood ? (
                  <div className="flex justify-between gap-4">
                    <dt className="text-muted">Mood</dt>
                    <dd className="text-right">{meta.mood}</dd>
                  </div>
                ) : null}
                {meta.best_for?.length ? (
                  <div className="flex justify-between gap-4">
                    <dt className="shrink-0 text-muted">Best for</dt>
                    <dd className="text-right">{meta.best_for.join(", ")}</dd>
                  </div>
                ) : null}
              </dl>
            ) : null}
            {meta?.identifiable_children ? (
              <div className="flex items-start gap-2 rounded-2xl bg-amber-wash/70 p-3 text-[12.5px] leading-snug text-amber-ink">
                <TriangleAlert className="mt-0.5 size-4 shrink-0" />
                A pupil is clearly recognisable here. Check media consent before publishing.
              </div>
            ) : null}
            {meta?.notes ? <p className="text-[12.5px] leading-relaxed text-muted">{meta.notes}</p> : null}
            {item.kind === "video" && meta?.scenes?.length ? (
              <div>
                <div className="mb-2 text-[12px] font-medium uppercase tracking-[0.06em] text-muted">Shot log</div>
                <ul className="space-y-2">
                  {meta.scenes.map((scene, index) => (
                    <li key={index} className="flex gap-3">
                      <span className="w-[76px] shrink-0 font-mono text-[11.5px] tabular-nums text-muted">
                        {scene.start}–{scene.end}
                      </span>
                      <span className="text-[12.5px] leading-snug text-ink-soft">
                        {scene.description} <span className="text-faint">· {scene.good_for}</span>
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            {item.kind === "video" && meta?.issues?.length ? <p className="text-[12.5px] leading-relaxed text-muted">Watch out: {meta.issues.join("; ")}.</p> : null}
            {item.drive_url ? (
              <a href={item.drive_url} target="_blank" rel="noreferrer" className="inline-flex">
                <Button size="sm" icon={<ExternalLink />}>
                  Open in Drive
                </Button>
              </a>
            ) : null}
          </div>
        </div>
      ) : null}
    </Modal>
  );
}

/** Lets the user choose which photos and clips of an event a post or brief should use. */
export function MediaPicker({ eventId, value, onChange, prefer, max = 12 }: { eventId: string | null; value: string[]; onChange: (ids: string[]) => void; prefer?: "video" | "image"; max?: number }) {
  const { data, isLoading } = useSWR<{ event: EventItem; media: MediaItem[] }>(eventId ? `events/${eventId}` : null);
  const [preview, setPreview] = React.useState<MediaItem | null>(null);
  if (!eventId) return <p className="rounded-2xl border border-dashed border-line-strong px-4 py-5 text-center text-[13px] text-muted">Choose an event to pick from its photos and videos.</p>;
  if (isLoading || !data) return <Skeleton className="h-28" />;
  const media = [...data.media].sort((a, b) => (prefer ? Number(b.kind === prefer) - Number(a.kind === prefer) : 0));
  if (!media.length) return <EmptyState className="rounded-2xl border border-dashed border-line-strong py-8" title="No media in this event yet">Add files to the event's Drive folder, or upload them from Knowledge Base.</EmptyState>;
  const toggle = (id: string) => onChange(value.includes(id) ? value.filter((item) => item !== id) : value.length >= max ? value : [...value, id]);
  return (
    <div>
      <div className="grid max-h-[232px] grid-cols-5 gap-2 overflow-y-auto p-1 sm:grid-cols-6">
        {media.map((item) => (
          <MediaTile key={item.id} item={item} selected={value.includes(item.id)} onSelect={() => toggle(item.id)} onOpen={() => setPreview(item)} className="rounded-[12px]" />
        ))}
      </div>
      <div className="mt-2 flex items-center justify-between text-[12px] text-muted">
        <span>{value.length ? `${value.length} selected` : "Nothing selected: the brain picks the best ones itself"}</span>
        {value.length ? (
          <button type="button" onClick={() => onChange([])} className="font-medium text-ink-soft hover:text-ink">
            Clear
          </button>
        ) : null}
      </div>
      <MediaLightbox item={preview} onClose={() => setPreview(null)} />
    </div>
  );
}
