"use client";

import { Check, CloudUpload, TriangleAlert, Upload } from "lucide-react";
import * as React from "react";
import { cn } from "@/lib/cn";
import { fileSize } from "@/lib/format";
import { type UploadItem, useUploads } from "@/lib/uploads";
import { Spinner } from "./ui";

/** A drop target for photos and videos that also opens the file picker. */
export function UploadZone({ onFiles, compact, className, children }: { onFiles: (files: File[]) => void; compact?: boolean; className?: string; children?: React.ReactNode }) {
  const input = React.useRef<HTMLInputElement>(null);
  const [over, setOver] = React.useState(false);
  return (
    <div
      role="button"
      tabIndex={0}
      aria-label="Add photos and videos"
      onClick={() => input.current?.click()}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          input.current?.click();
        }
      }}
      onDragOver={(event) => {
        if (!event.dataTransfer.types.includes("Files")) return;
        event.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(event) => {
        event.preventDefault();
        setOver(false);
        onFiles([...event.dataTransfer.files]);
      }}
      className={cn(
        "flex cursor-pointer flex-col items-center justify-center rounded-[20px] border border-dashed text-center transition-colors",
        compact ? "gap-1 px-4 py-5" : "gap-1.5 px-6 py-9",
        over ? "border-ink bg-ink/[0.04]" : "border-line-strong hover:border-ink/40 hover:bg-wash",
        className,
      )}
    >
      <input
        ref={input}
        type="file"
        multiple
        accept="image/*,video/*"
        hidden
        onChange={(event) => {
          onFiles([...(event.target.files ?? [])]);
          event.target.value = "";
        }}
      />
      {children ?? (
        <>
          <Upload className="size-5 text-faint" />
          <p className="text-[13.5px] font-medium text-ink-soft">Drop photos and videos here, or click to choose</p>
          <p className="text-[12.5px] text-muted">Large videos are fine: they upload in pieces and carry on if the connection blips.</p>
        </>
      )}
    </div>
  );
}

function Row({ item }: { item: UploadItem }) {
  const percent = item.size ? Math.min(100, Math.round((item.sent / item.size) * 100)) : 0;
  return (
    <li className="flex items-center gap-3 py-1.5 text-[13px]">
      <span className="flex size-5 shrink-0 items-center justify-center">
        {item.state === "done" ? <Check className="size-4 text-green-ink" /> : item.state === "failed" ? <TriangleAlert className="size-4 text-rose-ink" /> : item.state === "sending" ? <Spinner className="size-4" /> : <CloudUpload className="size-4 text-faint" />}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-ink-soft">{item.name}</span>
        {item.state === "failed" ? (
          <span className="block truncate text-[12px] text-rose-ink">{item.error}</span>
        ) : item.state !== "done" ? (
          <span className="mt-1 block h-1 overflow-hidden rounded-full bg-ink/[0.07]">
            <span className="block h-full rounded-full bg-ink transition-[width] duration-300" style={{ width: `${percent}%` }} />
          </span>
        ) : null}
      </span>
      <span className="shrink-0 text-[12px] tabular-nums text-muted">{item.state === "sending" ? `${percent}%` : item.state === "waiting" ? "Waiting" : fileSize(item.size)}</span>
    </li>
  );
}

/** Progress of the files being uploaded to one event. Renders nothing when there are none. */
export function UploadList({ eventId, className }: { eventId: string; className?: string }) {
  const items = useUploads(eventId);
  if (!items.length) return null;
  const busy = items.filter((item) => item.state === "waiting" || item.state === "sending").length;
  return (
    <div className={cn("rounded-2xl border border-line px-4 py-3", className)} aria-live="polite">
      <div className="mb-1 text-[12.5px] font-medium text-ink-soft">{busy ? `Uploading ${busy} of ${items.length}` : `${items.filter((item) => item.state === "done").length} of ${items.length} uploaded`}</div>
      <ul className="max-h-52 overflow-y-auto">
        {items.map((item) => (
          <Row key={item.id} item={item} />
        ))}
      </ul>
    </div>
  );
}
