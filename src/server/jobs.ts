import type { Job, User } from "@/lib/types";
import { find, insert, list, update } from "./db";
import { now, uid } from "./util";

export interface JobContext {
  id: string;
  /** Updates the human-readable stage shown in the UI. */
  stage(text: string, progress?: number): void;
}

interface StartOptions {
  type: string;
  label: string;
  school_id?: string | null;
  entity_id?: string | null;
  user?: Pick<User, "id"> | null;
}

const g = globalThis as unknown as { __scholaJobs?: Map<string, Promise<unknown>> };
const running = (g.__scholaJobs ??= new Map());

/**
 * Runs long work (Drive sync, media analysis, generation) in the background of this server
 * process and records its progress, so the browser can poll instead of holding a request open.
 */
export function startJob(options: StartOptions, work: (job: JobContext) => Promise<unknown>): Job {
  const id = uid("job");
  insert("jobs", {
    id,
    type: options.type,
    status: "running",
    label: options.label,
    stage: "Starting",
    progress: 0,
    school_id: options.school_id ?? null,
    entity_id: options.entity_id ?? null,
    created_by: options.user?.id ?? null,
    created_at: now(),
  });
  const context: JobContext = {
    id,
    stage(text, progress) {
      update("jobs", id, progress === undefined ? { stage: text } : { stage: text, progress });
    },
  };
  const promise = (async () => {
    try {
      const result = await work(context);
      update("jobs", id, { status: "done", stage: "Done", progress: 1, result: result ?? null, finished_at: now() });
    } catch (error) {
      console.error(`[job ${options.type}]`, error);
      update("jobs", id, { status: "failed", error: describeError(error), finished_at: now() });
    } finally {
      running.delete(id);
    }
  })();
  running.set(id, promise);
  return find<Job>("jobs", id)!;
}

export function getJob(id: string): Job | undefined {
  return find<Job>("jobs", id);
}

export function activeJobs(type?: string): Job[] {
  return type
    ? list<Job>("jobs", "SELECT * FROM jobs WHERE status = 'running' AND type = ? ORDER BY created_at DESC", type)
    : list<Job>("jobs", "SELECT * FROM jobs WHERE status = 'running' ORDER BY created_at DESC");
}

export function recentJobs(limit = 20): Job[] {
  return list<Job>("jobs", "SELECT * FROM jobs ORDER BY created_at DESC LIMIT ?", limit);
}

export function describeError(error: unknown): string {
  if (error instanceof Error) return error.message;
  return typeof error === "string" ? error : "Something went wrong";
}
