import { run } from "../db";

/** An AI failure with a message that is safe and useful to show to the marketing team. */
export class AIError extends Error {
  constructor(
    message: string,
    public provider: "claude" | "gemini",
    public status?: number,
  ) {
    super(message);
    this.name = "AIError";
  }
}

/** Keeps a light ledger of model calls so admins can see usage in Settings. */
export function recordCall(entry: {
  task: string;
  provider: "claude" | "gemini";
  model: string;
  input?: number | null;
  output?: number | null;
  cached?: number | null;
  ms: number;
  ok: boolean;
  error?: string;
}) {
  try {
    run(
      "INSERT INTO ai_calls (at, task, provider, model, input_tokens, output_tokens, cached_tokens, ms, ok, error) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      new Date().toISOString(),
      entry.task,
      entry.provider,
      entry.model,
      entry.input ?? null,
      entry.output ?? null,
      entry.cached ?? null,
      entry.ms,
      entry.ok ? 1 : 0,
      entry.error?.slice(0, 500) ?? null,
    );
  } catch {
    // The ledger is best-effort.
  }
}
