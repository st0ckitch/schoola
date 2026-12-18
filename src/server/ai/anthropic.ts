import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import type { z } from "zod";
import { getSecret, getSettings } from "../settings";
import { AIError, recordCall } from "./errors";

export type ClaudeTask = "brain" | "planner" | "visual" | "brief" | "vision" | "extract" | "copy";
export type Block = Anthropic.Beta.BetaContentBlockParam;
export type ClaudeMessage = Anthropic.Beta.BetaMessageParam;
type Effort = "low" | "medium" | "high" | "xhigh" | "max";

// Lets Claude hand a request it declines for policy reasons to a substitute model inside the
// same call. Opt-in beta; switched off in Settings → AI models if a workspace does not want it.
const FALLBACK_BETA = "server-side-fallback-2026-07-01";

export function claudeConfigured(): boolean {
  return !!getSecret("anthropic");
}

function client(): Anthropic {
  const apiKey = getSecret("anthropic");
  if (!apiKey) throw new AIError("Claude is not connected yet. Add your Anthropic API key in Settings → AI models.", "claude");
  return new Anthropic({
    apiKey,
    // Set explicitly so an ANTHROPIC_BASE_URL that happens to be in the host environment is ignored.
    baseURL: process.env.SCHOLA_ANTHROPIC_BASE_URL || "https://api.anthropic.com",
    maxRetries: 2,
  });
}

export function claudeModel(task: ClaudeTask): string {
  const models = getSettings().models;
  return task === "copy" ? models.copyClaude : models[task];
}

function effortFor(task: ClaudeTask): Effort {
  const effort = getSettings().effort;
  const value = task === "planner" || task === "visual" || task === "brief" || task === "brain" ? effort[task] : "medium";
  return (["low", "medium", "high", "xhigh", "max"].includes(value) ? value : "medium") as Effort;
}

export interface ClaudeRequest {
  task: ClaudeTask;
  /** Stable role prompt. */
  system: string;
  /** Large, slowly changing knowledge block. Cached between calls. */
  knowledge?: string;
  messages: ClaudeMessage[];
  maxTokens?: number;
  effort?: Effort;
  model?: string;
  signal?: AbortSignal;
}

function translate(error: unknown, model: string): Error {
  if (error instanceof AIError) return error;
  if (error instanceof Anthropic.AuthenticationError) {
    return new AIError("The Anthropic API key was rejected. Check it in Settings → AI models.", "claude", 401);
  }
  if (error instanceof Anthropic.PermissionDeniedError) {
    return new AIError(`This Anthropic API key is not allowed to use ${model}. Pick another model in Settings → AI models.`, "claude", 403);
  }
  if (error instanceof Anthropic.NotFoundError) {
    return new AIError(`The model "${model}" was not found for this API key. Pick another model in Settings → AI models.`, "claude", 404);
  }
  if (error instanceof Anthropic.RateLimitError) {
    return new AIError("Claude is rate limited right now. Wait a minute and try again.", "claude", 429);
  }
  if (error instanceof Anthropic.BadRequestError) {
    return new AIError(`Claude could not process this request: ${error.message}`, "claude", 400);
  }
  if (error instanceof Anthropic.APIConnectionError) {
    return new AIError("Could not reach the Claude API. Check the server's internet connection and try again.", "claude");
  }
  if (error instanceof Anthropic.APIError) {
    const busy = error.status === 529 || error.status === 503;
    return new AIError(busy ? "Claude is overloaded at the moment. Try again shortly." : `Claude returned an error (${error.status ?? "unknown"}): ${error.message}`, "claude", error.status);
  }
  return error instanceof Error ? error : new Error(String(error));
}

async function call(
  request: ClaudeRequest,
  format: Anthropic.Beta.BetaJSONOutputFormat | undefined,
  onText?: (delta: string) => void,
): Promise<Anthropic.Beta.BetaMessage> {
  const anthropic = client();
  const model = request.model ?? claudeModel(request.task);
  const effort = request.effort ?? effortFor(request.task);
  const system: Anthropic.Beta.BetaTextBlockParam[] = [{ type: "text", text: request.system }];
  if (request.knowledge) system.push({ type: "text", text: request.knowledge, cache_control: { type: "ephemeral" } });

  // Most models take the full request. If one rejects it, retry without the optional parts
  // (first the beta fallback, then the effort setting) rather than fail the whole task.
  const variants: { fallback: boolean; effort: boolean }[] = [];
  if (getSettings().refusalFallback) variants.push({ fallback: true, effort: true });
  variants.push({ fallback: false, effort: true }, { fallback: false, effort: false });

  const started = Date.now();
  let streamed = false;
  let lastError: unknown;
  for (const variant of variants) {
    try {
      const outputConfig: Anthropic.Beta.BetaOutputConfig = {};
      if (variant.effort) outputConfig.effort = effort;
      if (format) outputConfig.format = format;
      const stream = anthropic.beta.messages.stream(
        {
          model,
          max_tokens: request.maxTokens ?? 32000,
          system,
          messages: request.messages,
          ...(Object.keys(outputConfig).length ? { output_config: outputConfig } : {}),
          ...(variant.fallback ? { betas: [FALLBACK_BETA], fallbacks: "default" as const } : {}),
        },
        { signal: request.signal },
      );
      if (onText) {
        stream.on("text", (delta) => {
          streamed = true;
          onText(delta);
        });
      }
      const message = await stream.finalMessage();
      recordCall({
        task: request.task,
        provider: "claude",
        model: message.model || model,
        input: message.usage.input_tokens + (message.usage.cache_read_input_tokens ?? 0) + (message.usage.cache_creation_input_tokens ?? 0),
        output: message.usage.output_tokens,
        cached: message.usage.cache_read_input_tokens ?? 0,
        ms: Date.now() - started,
        ok: true,
      });
      if (message.stop_reason === "refusal") {
        const why = message.stop_details && "explanation" in message.stop_details ? message.stop_details.explanation : null;
        throw new AIError(`Claude declined this request${why ? `: ${why}` : "."} Rephrase it and try again.`, "claude");
      }
      return message;
    } catch (error) {
      lastError = error;
      if (error instanceof Anthropic.BadRequestError && !streamed) continue;
      break;
    }
  }
  const translated = translate(lastError, model);
  recordCall({ task: request.task, provider: "claude", model, ms: Date.now() - started, ok: false, error: translated.message });
  throw translated;
}

function textOf(message: Anthropic.Beta.BetaMessage): string {
  let text = "";
  for (const block of message.content) if (block.type === "text") text += block.text;
  return text;
}

/** Free-form text. `onText` receives deltas as they stream in. */
export async function claudeText(request: ClaudeRequest, onText?: (delta: string) => void): Promise<{ text: string; truncated: boolean; model: string }> {
  const message = await call(request, undefined, onText);
  return { text: textOf(message), truncated: message.stop_reason === "max_tokens", model: message.model };
}

/** Schema-constrained JSON, validated before it is returned. */
export async function claudeJSON<S extends z.ZodType>(request: ClaudeRequest & { schema: S }): Promise<z.infer<S>> {
  const message = await call(request, betaZodOutputFormat(request.schema));
  if (message.stop_reason === "max_tokens") {
    throw new AIError("Claude's answer was cut off before it finished. Try again, or ask for less in one go.", "claude");
  }
  let data: unknown;
  try {
    data = JSON.parse(textOf(message));
  } catch {
    throw new AIError("Claude returned an answer that could not be read. Try again.", "claude");
  }
  const parsed = request.schema.safeParse(data);
  if (!parsed.success) throw new AIError("Claude returned an answer in an unexpected shape. Try again.", "claude");
  return parsed.data;
}

export function imageBlock(data: Buffer, mediaType: "image/jpeg" | "image/png" | "image/webp" | "image/gif" = "image/jpeg"): Block {
  return { type: "image", source: { type: "base64", media_type: mediaType, data: data.toString("base64") } };
}

export function pdfBlock(data: Buffer): Block {
  return { type: "document", source: { type: "base64", media_type: "application/pdf", data: data.toString("base64") } };
}

export const textBlock = (text: string): Block => ({ type: "text", text });

export async function listClaudeModels(): Promise<{ id: string; label: string }[]> {
  const anthropic = client();
  const models: { id: string; label: string }[] = [];
  try {
    for await (const model of anthropic.models.list({ limit: 100 })) {
      models.push({ id: model.id, label: model.display_name || model.id });
      if (models.length >= 200) break;
    }
  } catch (error) {
    throw translate(error, "the model list");
  }
  return models;
}
