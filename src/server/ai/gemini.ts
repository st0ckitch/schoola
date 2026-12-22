import { ApiError, GoogleGenAI, type Interactions } from "@google/genai";
import { z } from "zod";
import { getSecret, getSettings } from "../settings";
import { AIError, recordCall } from "./errors";

export type GeminiInput = Interactions.Content;
type ThinkingLevel = "minimal" | "low" | "medium" | "high";

export function geminiConfigured(): boolean {
  return !!getSecret("gemini");
}

function client(): GoogleGenAI {
  const apiKey = getSecret("gemini");
  if (!apiKey) throw new AIError("Gemini is not connected yet. Add your Gemini API key in Settings → AI models.", "gemini");
  const baseUrl = process.env.SCHOLA_GEMINI_BASE_URL;
  return new GoogleGenAI({ apiKey, ...(baseUrl ? { httpOptions: { baseUrl } } : {}) });
}

/** The HTTP status of a failed request, whatever class the client gave the error. */
function statusOf(error: unknown): number | null {
  if (error instanceof ApiError) return error.status;
  const value = error && typeof error === "object" ? (error as { status?: unknown; code?: unknown }) : null;
  const status = typeof value?.status === "number" ? value.status : typeof value?.code === "number" ? value.code : null;
  return status && status >= 100 && status < 600 ? status : null;
}

function translate(error: unknown, model: string): Error {
  if (error instanceof AIError) return error;
  const status = statusOf(error);
  if (status != null && error instanceof Error) {
    const message = error.message;
    if (status === 400 && /API key/i.test(message)) {
      return new AIError("The Gemini API key was rejected. Check it in Settings → AI models.", "gemini", 400);
    }
    if (status === 401 || status === 403) {
      return new AIError("The Gemini API key was rejected or lacks access to this model. Check it in Settings → AI models.", "gemini", status);
    }
    if (status === 404) {
      return new AIError(`The model "${model}" was not found for this Gemini key. Pick another model in Settings → AI models.`, "gemini", 404);
    }
    if (status === 429) return new AIError("Gemini is rate limited or out of quota right now. Try again in a minute.", "gemini", 429);
    if (status >= 500) return new AIError(`Gemini is temporarily unavailable (${model}: ${message.split("\n")[0].slice(0, 120)}). Try again shortly.`, "gemini", status);
    return new AIError(`Gemini could not process this request: ${message}`, "gemini", status);
  }
  if (error instanceof TypeError) return new AIError("Could not reach the Gemini API. Check the server's internet connection and try again.", "gemini");
  return error instanceof Error ? error : new Error(String(error));
}

interface GeminiRequest {
  task: string;
  model: string;
  system?: string;
  input: GeminiInput[] | string;
  maxTokens?: number;
  thinking?: ThinkingLevel;
}

export async function geminiJSON<S extends z.ZodType>(request: GeminiRequest & { schema: S }): Promise<z.infer<S>> {
  const ai = client();
  const started = Date.now();
  const { $schema: _draft, ...schema } = z.toJSONSchema(request.schema) as Record<string, unknown>;
  void _draft;
  const base = {
    model: request.model,
    system_instruction: request.system,
    store: false,
    generation_config: { max_output_tokens: request.maxTokens ?? 16000, thinking_level: request.thinking ?? "medium" },
  } as const;
  try {
    let interaction;
    try {
      interaction = await ai.interactions.create({ ...base, input: request.input, response_format: { type: "text", mime_type: "application/json", schema } });
    } catch (error) {
      // Gemini enforces only a subset of JSON Schema. If it turns this schema down, describe the
      // shape in the prompt instead; the answer is validated below either way.
      if (statusOf(error) !== 400 || !(error instanceof Error) || /API key/i.test(error.message)) throw error;
      const shape = `Return one JSON object that matches this JSON Schema exactly, and nothing else:\n${JSON.stringify(schema)}`;
      const input: GeminiInput[] = typeof request.input === "string" ? [{ type: "text", text: `${request.input}\n\n${shape}` }] : [...request.input, { type: "text", text: shape }];
      interaction = await ai.interactions.create({ ...base, input, response_format: { type: "text", mime_type: "application/json" } });
    }
    recordCall({
      task: request.task,
      provider: "gemini",
      model: request.model,
      input: interaction.usage?.total_input_tokens,
      output: interaction.usage?.total_output_tokens,
      ms: Date.now() - started,
      ok: true,
    });
    const text = interaction.output_text;
    if (!text) throw new AIError("Gemini returned an empty answer. Try again.", "gemini");
    let data: unknown;
    try {
      data = JSON.parse(text.replace(/^```(?:json)?\s*|\s*```$/g, ""));
    } catch {
      throw new AIError("Gemini returned an answer that could not be read. Try again.", "gemini");
    }
    const parsed = request.schema.safeParse(data);
    if (!parsed.success) throw new AIError("Gemini returned an answer in an unexpected shape. Try again.", "gemini");
    return parsed.data;
  } catch (error) {
    const translated = translate(error, request.model);
    if (!(error instanceof AIError)) {
      recordCall({ task: request.task, provider: "gemini", model: request.model, ms: Date.now() - started, ok: false, error: translated.message });
    }
    throw translated;
  }
}

export async function geminiImage(request: {
  task: string;
  model: string;
  input: GeminiInput[] | string;
  aspect: "1:1" | "4:5" | "9:16" | "16:9";
}): Promise<{ data: Buffer; mime: string }> {
  const ai = client();
  const started = Date.now();
  try {
    const interaction = await ai.interactions.create({
      model: request.model,
      input: request.input,
      store: false,
      response_format: { type: "image", aspect_ratio: request.aspect },
    });
    recordCall({
      task: request.task,
      provider: "gemini",
      model: request.model,
      input: interaction.usage?.total_input_tokens,
      output: interaction.usage?.total_output_tokens,
      ms: Date.now() - started,
      ok: true,
    });
    const image = interaction.output_image;
    if (!image?.data) throw new AIError("Gemini did not return an image. Try again or adjust the direction.", "gemini");
    return { data: Buffer.from(image.data, "base64"), mime: image.mime_type ?? "image/png" };
  } catch (error) {
    const translated = translate(error, request.model);
    if (!(error instanceof AIError)) {
      recordCall({ task: request.task, provider: "gemini", model: request.model, ms: Date.now() - started, ok: false, error: translated.message });
    }
    throw translated;
  }
}

/** Uploads a local file to Gemini's Files API and waits until it can be referenced in a prompt. */
export async function geminiUpload(path: string, mimeType: string, displayName: string): Promise<{ uri: string; name: string; mimeType: string }> {
  const ai = client();
  try {
    let file = await ai.files.upload({ file: path, config: { mimeType, displayName: displayName.slice(0, 120) } });
    const deadline = Date.now() + 15 * 60_000;
    while (file.state === "PROCESSING") {
      if (Date.now() > deadline) throw new AIError("Gemini took too long to process the video. Try a shorter clip.", "gemini");
      await new Promise((resolve) => setTimeout(resolve, 4000));
      file = await ai.files.get({ name: file.name! });
    }
    if (file.state === "FAILED" || !file.uri || !file.name) {
      throw new AIError("Gemini could not process this video file. It may be in an unsupported format.", "gemini");
    }
    return { uri: file.uri, name: file.name, mimeType: file.mimeType ?? mimeType };
  } catch (error) {
    throw translate(error, "the Files API");
  }
}

export async function geminiDelete(name: string) {
  try {
    await client().files.delete({ name });
  } catch {
    // Uploaded files expire on their own after 48 hours.
  }
}

export async function listGeminiModels(): Promise<{ id: string; label: string; image: boolean }[]> {
  const ai = client();
  const models: { id: string; label: string; image: boolean }[] = [];
  try {
    const pager = await ai.models.list({ config: { pageSize: 100 } });
    for await (const model of pager) {
      const id = (model.name ?? "").replace(/^models\//, "");
      if (!id || !/^gemini/i.test(id)) continue;
      if (/embedding|tts|live|aqa/i.test(id)) continue;
      models.push({ id, label: model.displayName || id, image: /image|banana/i.test(id) });
      if (models.length >= 200) break;
    }
  } catch (error) {
    throw translate(error, "the model list");
  }
  return models;
}

export function geminiModels() {
  const models = getSettings().models;
  return { copy: models.copyGemini, video: models.video, image: models.image };
}
