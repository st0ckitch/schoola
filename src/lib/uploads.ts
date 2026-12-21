"use client";

// Photos and videos are sent to the server in pieces, a couple of files at a time. The queue
// lives outside React so uploads keep going while you move around the workspace.
import * as React from "react";
import { toast } from "sonner";
import { mutate } from "swr";
import { ApiError, api } from "./client";
import type { MediaItem } from "./types";

export interface UploadItem {
  id: string;
  /** Where the file goes: an event's id, or libraryTarget(school) for a school's photo library. */
  eventId: string;
  eventTitle: string;
  name: string;
  size: number;
  sent: number;
  state: "waiting" | "sending" | "done" | "failed";
  error?: string;
}

interface Entry extends UploadItem {
  file: File | null;
  onUploaded?: (media: MediaItem) => void;
}

const LIBRARY = "library:";
/** The upload target for a school's photo library: photos that belong to no event. */
export const libraryTarget = (schoolId: string) => `${LIBRARY}${schoolId}`;

const PARALLEL = 2;
let entries: Entry[] = [];
let snapshot: UploadItem[] = [];
let active = 0;
const listeners = new Set<() => void>();

function publish() {
  snapshot = entries.map(({ file: _file, ...item }) => {
    void _file;
    return item;
  });
  for (const listener of listeners) listener();
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Sends one file to an event (or a photo library) in pieces, resuming from where the server says it got to. */
async function send(target: string, file: File, onProgress: (sent: number) => void): Promise<MediaItem> {
  const where = target.startsWith(LIBRARY) ? { school_id: target.slice(LIBRARY.length) } : { event_id: target };
  const opened = await api<{ id: string; chunk: number }>("uploads", { body: { ...where, name: file.name, size: file.size, mime: file.type } });
  try {
    let offset = 0;
    while (offset < file.size) {
      let tries = 0;
      for (;;) {
        let response: Response | null = null;
        try {
          response = await fetch(`/api/uploads/${opened.id}?offset=${offset}`, {
            method: "PUT",
            body: file.slice(offset, offset + opened.chunk),
            headers: { "Content-Type": "application/octet-stream" },
            credentials: "same-origin",
          });
        } catch {
          // The network dropped: try the same piece again below.
        }
        const data = response ? ((await response.json().catch(() => null)) as { received?: number; error?: string } | null) : null;
        if (response?.ok && typeof data?.received === "number") {
          offset = data.received;
          break;
        }
        if (response?.status === 409 && typeof data?.received === "number") {
          offset = data.received;
          break;
        }
        if (response && response.status >= 400 && response.status < 500 && response.status !== 408 && response.status !== 429) {
          throw new ApiError(data?.error ?? `The upload was refused (${response.status})`, response.status);
        }
        if (++tries > 5) throw new ApiError("The connection kept dropping. Check it and try again.", 0);
        await wait(1500 * tries);
      }
      onProgress(offset);
    }
    return await api<MediaItem>(`uploads/${opened.id}/complete`, { method: "POST" });
  } catch (error) {
    void fetch(`/api/uploads/${opened.id}`, { method: "DELETE", credentials: "same-origin" }).catch(() => {});
    throw error;
  }
}

function refreshEvent(eventId: string) {
  void mutate((key) => typeof key === "string" && (key.startsWith(`events/${eventId}`) || key.startsWith("events?") || key === "events" || key.startsWith("media") || key.startsWith("knowledge/summary") || key.startsWith("overview")));
}

function pump() {
  while (active < PARALLEL) {
    const next = entries.find((entry) => entry.state === "waiting");
    if (!next?.file) return;
    next.state = "sending";
    active++;
    publish();
    const file = next.file;
    let last = 0;
    void send(next.eventId, file, (sent) => {
      next.sent = sent;
      // Redraw a few times a second at most.
      if (Date.now() - last > 250) {
        last = Date.now();
        publish();
      }
    })
      .then((media) => {
        next.state = "done";
        next.sent = next.size;
        try {
          next.onUploaded?.(media);
        } catch {
          // A closed dialog no longer cares; the file is uploaded either way.
        }
      })
      .catch((error: unknown) => {
        next.state = "failed";
        next.error = error instanceof Error ? error.message : "Upload failed";
      })
      .finally(() => {
        next.file = null;
        active--;
        publish();
        refreshEvent(next.eventId);
        const mine = entries.filter((entry) => entry.eventId === next.eventId);
        if (mine.every((entry) => entry.state === "done" || entry.state === "failed")) {
          const done = mine.filter((entry) => entry.state === "done").length;
          const failed = mine.length - done;
          const where = next.eventId.startsWith(LIBRARY) ? next.eventTitle : `“${next.eventTitle}”`;
          if (failed) toast.error(`${failed} file${failed === 1 ? "" : "s"} could not be uploaded to ${where}`);
          else toast.success(`Uploaded ${done} file${done === 1 ? "" : "s"} to ${where}`);
        }
        pump();
      });
  }
}

const MEDIA = /^(image|video)\//;
const BY_NAME = /\.(jpe?g|png|webp|gif|heic|heif|mp4|mov|m4v|webm)$/i;

/**
 * Adds photos and videos to the queue for an event, or for a school's photo library (see
 * libraryTarget). `onUploaded` hears about each file once it is in. Returns how many were accepted.
 */
export function enqueueUploads(eventId: string, eventTitle: string, files: File[], options: { onUploaded?: (media: MediaItem) => void } = {}): number {
  const accepted = files.filter((file) => MEDIA.test(file.type) || BY_NAME.test(file.name));
  if (accepted.length < files.length) toast.error(`${files.length - accepted.length} file${files.length - accepted.length === 1 ? " is" : "s are"} not a photo or video and ${files.length - accepted.length === 1 ? "was" : "were"} left out`);
  if (!accepted.length) return 0;
  // A new batch for an event replaces the finished rows of its earlier batches.
  entries = entries.filter((entry) => entry.eventId !== eventId || entry.state === "waiting" || entry.state === "sending");
  for (const file of accepted) {
    entries.push({ id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, eventId, eventTitle, name: file.name, size: file.size, sent: 0, state: "waiting", file, onUploaded: options.onUploaded });
  }
  publish();
  pump();
  return accepted.length;
}

export function clearFinishedUploads(eventId: string) {
  entries = entries.filter((entry) => entry.eventId !== eventId || entry.state === "waiting" || entry.state === "sending");
  publish();
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
const EMPTY: UploadItem[] = [];

/** Uploads in the queue, for one event or for the whole workspace. */
export function useUploads(eventId?: string | null): UploadItem[] {
  const all = React.useSyncExternalStore(subscribe, () => snapshot, () => EMPTY);
  return React.useMemo(() => (eventId ? all.filter((item) => item.eventId === eventId) : all), [all, eventId]);
}

if (typeof window !== "undefined") {
  window.addEventListener("beforeunload", (event) => {
    if (entries.some((entry) => entry.state === "waiting" || entry.state === "sending")) event.preventDefault();
  });
}
