"use client";

import { toast } from "sonner";
import type { Job } from "./types";

export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
    public code?: string,
  ) {
    super(message);
  }
}

interface ApiInit {
  method?: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
  body?: unknown;
  form?: FormData;
  signal?: AbortSignal;
}

/** Calls the workspace API. Paths are relative to /api, e.g. api("events?school=bga"). */
export async function api<T = unknown>(path: string, init: ApiInit = {}): Promise<T> {
  const headers: Record<string, string> = {};
  let body: BodyInit | undefined;
  if (init.form) body = init.form;
  else if (init.body !== undefined) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(init.body);
  }
  const response = await fetch(`/api/${path}`, {
    method: init.method ?? (body ? "POST" : "GET"),
    headers,
    body,
    signal: init.signal,
    credentials: "same-origin",
  });
  const isJson = response.headers.get("content-type")?.includes("json");
  const data = isJson ? await response.json().catch(() => null) : null;
  if (!response.ok) {
    if (response.status === 401 && typeof window !== "undefined" && !/^\/(login|setup)/.test(window.location.pathname)) {
      window.location.href = "/login";
    }
    throw new ApiError(data?.error ?? `Something went wrong (${response.status})`, response.status, data?.code);
  }
  return data as T;
}

export const fetcher = <T,>(key: string) => api<T>(key);

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "Something went wrong";
}

/** Shows an error toast for a failed action and returns undefined, so callers can `await attempt(...)`. */
export async function attempt<T>(work: () => Promise<T>, onError?: (message: string) => void): Promise<T | undefined> {
  try {
    return await work();
  } catch (error) {
    const message = errorMessage(error);
    if (onError) onError(message);
    else toast.error(message);
    return undefined;
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Follows a background job to its end, keeping one toast up to date with its current stage.
 * Resolves with the finished job, or undefined when it failed (the toast already says why).
 */
export async function followJob(job: Job, labels: { title: string; done: (job: Job) => string }): Promise<Job | undefined> {
  const id = toast.loading(labels.title, { description: job.stage ?? undefined });
  let current = job;
  try {
    while (current.status === "running") {
      await sleep(1100);
      current = await api<Job>(`jobs/${job.id}`);
      toast.loading(labels.title, { id, description: current.stage ?? undefined });
    }
    if (current.status === "failed") {
      toast.error(current.error ?? "That did not work", { id, description: undefined, duration: 9000 });
      return undefined;
    }
    toast.success(labels.done(current), { id, description: undefined });
    return current;
  } catch (error) {
    toast.error(errorMessage(error), { id, description: undefined });
    return undefined;
  }
}

export async function copyText(text: string, label = "Copied") {
  try {
    await navigator.clipboard.writeText(text);
    toast.success(label);
  } catch {
    toast.error("Could not copy. Select the text and copy it manually.");
  }
}

export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export function slugify(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "export";
}
