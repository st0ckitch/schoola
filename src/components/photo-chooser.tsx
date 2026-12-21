"use client";

import { HardDrive, ImageUp, Search } from "lucide-react";
import * as React from "react";
import { toast } from "sonner";
import useSWR, { useSWRConfig } from "swr";
import type { Job, MediaItem } from "@/lib/types";
import { api, attempt, followJob } from "@/lib/client";
import { type PickerConfig, pickFromDrive, pickerLoaded, preparePicker } from "@/lib/drive-picker";
import { plural } from "@/lib/format";
import { enqueueUploads, libraryTarget } from "@/lib/uploads";
import { MediaLightbox, MediaTile } from "./media";
import { useApp } from "./providers";
import { Button, EmptyState, Input, Modal, Notice, Segmented, Skeleton, Tooltip } from "./ui";
import { UploadList } from "./upload";

interface Props {
  open: boolean;
  onClose: () => void;
  schoolId: string;
  /** Uploads and Drive picks go to this event; without one, to the school's photo library. */
  event: { id: string; title: string } | null;
  value: string[];
  max: number;
  /** Whether videos may be chosen too (their stills are used in designs). */
  videos?: boolean;
  title?: string;
  confirmLabel: (count: number) => string;
  onConfirm: (ids: string[]) => void | Promise<void>;
  /** Told when Google's picker opens and closes, so a dialog underneath can step aside while it is open. */
  onSuspend?: (hidden: boolean) => void;
}

/**
 * Where the photos of a post come from: uploaded from the computer, picked from Google Drive, or
 * chosen among the photos already in the workspace.
 */
export function PhotoChooser({ open, onClose, schoolId, event, value, max, videos, title, confirmLabel, onConfirm, onSuspend }: Props) {
  const { boot, isAdmin } = useApp();
  const { mutate } = useSWRConfig();
  const school = boot.schools.find((item) => item.id === schoolId);
  const target = event ? event.id : libraryTarget(schoolId);
  const where = event ? event.title : `the ${school?.short_name ?? "school"} photo library`;
  const [picked, setPicked] = React.useState<string[]>(value);
  const [scope, setScope] = React.useState<"event" | "all">(event ? "event" : "all");
  const [query, setQuery] = React.useState("");
  const [hidden, setHidden] = React.useState(false);
  const [copying, setCopying] = React.useState(0);
  const [busy, setBusy] = React.useState(false);
  const [preview, setPreview] = React.useState<MediaItem | null>(null);
  const [pickerState, setPickerState] = React.useState<"idle" | "loading" | "ready" | "failed">("idle");
  const fileInput = React.useRef<HTMLInputElement>(null);

  React.useEffect(() => {
    if (!open) return;
    setPicked(value);
    setScope(event ? "event" : "all");
    setQuery("");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const { data: config } = useSWR<PickerConfig>(open ? "drive/picker" : null, {
    revalidateOnFocus: false,
  });
  // Google's scripts are loaded as soon as the window opens, so the sign-in can open from the click.
  React.useEffect(() => {
    if (!open || !config?.ready) return;
    if (pickerLoaded()) return setPickerState("ready");
    setPickerState("loading");
    preparePicker()
      .then(() => setPickerState("ready"))
      .catch(() => setPickerState("failed"));
  }, [open, config?.ready]);

  const key = open ? `media?school=${schoolId}${scope === "event" && event ? `&event=${event.id}` : ""}${query.trim() ? `&q=${encodeURIComponent(query.trim())}` : ""}` : null;
  const { data: found, isLoading } = useSWR<MediaItem[]>(key);
  const media = (found ?? []).filter((item) => videos || item.kind === "image");
  const reload = () => void mutate((name) => typeof name === "string" && name.startsWith(`media?school=${schoolId}`));

  const add = (ids: string[]) => setPicked((current) => [...current, ...ids.filter((id) => !current.includes(id))].slice(0, Math.max(max, current.length)));
  const toggle = (id: string) => setPicked((current) => (current.includes(id) ? current.filter((item) => item !== id) : current.length >= max ? current : [...current, id]));

  const upload = (files: File[]) => {
    if (!files.length) return;
    enqueueUploads(target, where, files, {
      onUploaded: (item) => {
        if (videos || item.kind === "image") add([item.id]);
        reload();
      },
    });
  };

  const fromDrive = () => {
    if (!config?.ready) return;
    // Google's picker cannot be used while a dialog covers the page, so this one steps aside.
    setHidden(true);
    onSuspend?.(true);
    const back = () => {
      // A dialog underneath comes back first, so that this one opens on top of it again (and is
      // the one that keyboard and screen-reader users are in).
      onSuspend?.(false);
      if (onSuspend) setTimeout(() => setHidden(false), 80);
      else setHidden(false);
    };
    pickFromDrive(config, {
      max: Math.max(1, max - picked.length) || max,
      videos,
    })
      .then(async (result) => {
        back();
        if (!result?.files.length) return;
        setCopying(result.files.length);
        const started = await attempt(() =>
          api<{ job: Job }>("media/from-drive", {
            body: {
              event_id: event?.id ?? null,
              school_id: schoolId,
              token: result.token,
              files: result.files,
            },
          }),
        );
        if (!started) return setCopying(0);
        const finished = await followJob(started.job, {
          title: `Copying ${plural(result.files.length, "file")} from Google Drive`,
          done: (job) => {
            const outcome = job.result as {
              media: MediaItem[];
              failed: { name: string; error: string }[];
            };
            return outcome.failed.length
              ? `${plural(outcome.media.length, "file")} copied; ${outcome.failed.length} could not be: ${outcome.failed[0].name}, ${outcome.failed[0].error}`
              : `${plural(outcome.media.length, "file")} copied from Google Drive`;
          },
        });
        setCopying(0);
        const outcome = finished?.result as { media: MediaItem[] } | undefined;
        if (outcome?.media.length) add(outcome.media.filter((item) => videos || item.kind === "image").map((item) => item.id));
        reload();
        void mutate((name) => typeof name === "string" && (name.startsWith("events") || name.startsWith("knowledge/summary")));
      })
      .catch((error: unknown) => {
        back();
        toast.error(error instanceof Error ? error.message : "Google Drive could not be opened");
      });
  };

  const confirm = async () => {
    setBusy(true);
    await onConfirm(picked);
    setBusy(false);
  };

  const driveHint = !config ? "Checking…" : config.ready ? (pickerState === "failed" ? "Google's picker could not be loaded" : null) : isAdmin ? "Set it up in Settings → Google Drive" : "An admin can switch it on in Settings → Google Drive";

  return (
    <>
      <Modal
        open={open && !hidden}
        onOpenChange={(next) => !next && onClose()}
        title={title ?? "Photos for this post"}
        description="Visuals are built on real pictures. Upload them from your computer, pick them from Google Drive, or choose from the photos already here."
        size="xl"
        footer={
          <>
            <span className="mr-auto text-[12.5px] text-muted">
              {picked.length ? `${picked.length} of ${max} chosen` : `Choose up to ${max}`}
              {picked.length ? (
                <button type="button" onClick={() => setPicked([])} className="ml-2 font-medium text-ink-soft hover:text-ink">
                  Clear
                </button>
              ) : null}
            </span>
            <Button variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button variant="primary" loading={busy} disabled={!picked.length || copying > 0} onClick={confirm}>
              {confirmLabel(picked.length)}
            </Button>
          </>
        }
      >
        <div
          className="space-y-5"
          onDragOver={(dragged) => {
            if (dragged.dataTransfer.types.includes("Files")) dragged.preventDefault();
          }}
          onDrop={(dropped) => {
            dropped.preventDefault();
            upload([...dropped.dataTransfer.files]);
          }}
        >
          <div className="grid gap-3 sm:grid-cols-2">
            <input
              ref={fileInput}
              type="file"
              multiple
              hidden
              accept={videos ? "image/*,video/*" : "image/*"}
              aria-label="Upload photos from your computer"
              onChange={(input) => {
                upload([...(input.target.files ?? [])]);
                input.target.value = "";
              }}
            />
            <button type="button" onClick={() => fileInput.current?.click()} className="flex items-center gap-3.5 rounded-[20px] border border-line p-4 text-left transition-colors hover:border-line-strong hover:bg-wash/60">
              <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-ink/[0.05] text-ink-soft">
                <ImageUp className="size-[18px]" />
              </span>
              <span className="min-w-0">
                <span className="block text-[14px] font-medium">Upload from your computer</span>
                <span className="block truncate text-[12.5px] text-muted">Or drop files anywhere here. They are added to {event ? `“${event.title}”` : where}.</span>
              </span>
            </button>
            <Tooltip label={driveHint}>
              <button
                type="button"
                onClick={fromDrive}
                disabled={!config?.ready || pickerState !== "ready" || copying > 0}
                className="flex items-center gap-3.5 rounded-[20px] border border-line p-4 text-left transition-colors enabled:hover:border-line-strong enabled:hover:bg-wash/60 disabled:opacity-55"
              >
                <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-ink/[0.05] text-ink-soft">
                  <HardDrive className="size-[18px]" />
                </span>
                <span className="min-w-0">
                  <span className="block text-[14px] font-medium">Pick from Google Drive</span>
                  <span className="block truncate text-[12.5px] text-muted">{driveHint ?? (pickerState === "loading" ? "Loading Google's picker…" : "Your own Drive and shared drives. Copies are added here.")}</span>
                </span>
              </button>
            </Tooltip>
          </div>

          <UploadList eventId={target} />
          {copying ? <Notice>Copying {plural(copying, "file")} from Google Drive…</Notice> : null}

          <div>
            <div className="mb-3 flex flex-wrap items-center gap-3">
              <h3 className="text-[14px] font-medium">Photos already here</h3>
              {event ? (
                <Segmented
                  size="sm"
                  value={scope}
                  onChange={setScope}
                  options={[
                    { value: "event", label: "This event" },
                    {
                      value: "all",
                      label: `All ${school?.short_name ?? ""} photos`,
                    },
                  ]}
                />
              ) : null}
              {scope === "all" ? (
                <div className="relative ml-auto w-full max-w-[240px]">
                  <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-faint" />
                  <Input value={query} onChange={(input) => setQuery(input.target.value)} placeholder="Search photos" className="h-[34px] rounded-full pl-9 text-[13px]" aria-label="Search photos" />
                </div>
              ) : null}
            </div>
            {isLoading && !found ? (
              <Skeleton className="h-40" />
            ) : media.length ? (
              <div className="grid max-h-[330px] grid-cols-4 gap-2.5 overflow-y-auto p-1 sm:grid-cols-6">
                {media.map((item) => (
                  <MediaTile key={item.id} item={item} selected={picked.includes(item.id)} onSelect={() => toggle(item.id)} onOpen={() => setPreview(item)} className="rounded-[14px]" />
                ))}
              </div>
            ) : (
              <EmptyState className="rounded-[20px] border border-dashed border-line-strong py-8" title={query ? "No photos match" : scope === "event" ? "No photos in this event yet" : "No photos here yet"}>
                {query ? "Try other words, or clear the search." : "Upload some, or pick them from Google Drive, above."}
              </EmptyState>
            )}
          </div>
        </div>
      </Modal>
      <MediaLightbox item={preview} onClose={() => setPreview(null)} />
    </>
  );
}
