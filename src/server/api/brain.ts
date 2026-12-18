import type { ChatMessage, ChatThread, Instruction, Playbook } from "@/lib/types";
import { logActivity } from "../activity";
import { brainReply } from "../ai/brief";
import { find, get, insert, list, remove, update } from "../db";
import { badRequest, notFound, oneOf, requireString, route } from "../http";
import { describeError } from "../jobs";
import { clip, now, pick, uid } from "../util";

// ---- Instructions (the editable brain) ---------------------------------------------

function validScope(scope: unknown): string {
  if (scope === undefined || scope === null || scope === "all") return "all";
  if (typeof scope === "string" && find("schools", scope)) return scope;
  throw badRequest("Unknown school");
}

route("GET", "instructions", () => list<Instruction>("instructions", "SELECT * FROM instructions ORDER BY sort, created_at"));

route("POST", "instructions", async (ctx) => {
  const body = await ctx.json();
  const id = uid("ins");
  const sort = (get<{ n: number }>("SELECT COALESCE(MAX(sort), 0) + 1 AS n FROM instructions")?.n ?? 0);
  insert("instructions", {
    id,
    scope: validScope(body.scope),
    topic: requireString(body.topic, "Topic", 60),
    title: requireString(body.title, "Title", 140),
    content: requireString(body.content, "Instruction", 20_000),
    enabled: body.enabled !== false,
    sort,
    updated_by: ctx.user.name,
    created_at: now(),
    updated_at: now(),
  });
  logActivity({ user: ctx.user, school_id: body.scope && body.scope !== "all" ? body.scope : null, type: "brain.created", entity: "instruction", entity_id: id, title: `Added instruction “${body.title}”`, detail: body.topic });
  return find<Instruction>("instructions", id);
});

route("PATCH", "instructions/:id", async (ctx) => {
  const current = find<Instruction>("instructions", ctx.params.id);
  if (!current) throw notFound("Instruction not found");
  const body = await ctx.json();
  const patch = pick(body, ["topic", "title", "content", "enabled", "sort"]);
  if ("scope" in body) patch.scope = validScope(body.scope);
  if ("title" in patch) patch.title = requireString(patch.title, "Title", 140);
  if ("content" in patch) patch.content = requireString(patch.content, "Instruction", 20_000);
  update("instructions", current.id, { ...patch, updated_by: ctx.user.name, updated_at: now() });
  const onlyToggle = Object.keys(patch).length === 1 && "enabled" in patch;
  logActivity({
    user: ctx.user,
    type: "brain.updated",
    entity: "instruction",
    entity_id: current.id,
    title: onlyToggle ? `${patch.enabled ? "Switched on" : "Switched off"} instruction “${current.title}”` : `Edited instruction “${(patch.title as string) ?? current.title}”`,
    detail: current.topic,
  });
  return find<Instruction>("instructions", current.id);
});

route("DELETE", "instructions/:id", (ctx) => {
  const current = find<Instruction>("instructions", ctx.params.id);
  if (!current) throw notFound("Instruction not found");
  remove("instructions", current.id);
  logActivity({ user: ctx.user, type: "brain.deleted", title: `Deleted instruction “${current.title}”`, detail: current.topic });
  return { ok: true };
});

// ---- Playbooks (generation instructions per media type) -----------------------------

const FORMATS = ["video", "carousel", "static", "story"] as const;

route("GET", "playbooks", () => list<Playbook>("playbooks", "SELECT * FROM playbooks ORDER BY sort, created_at"));

route("POST", "playbooks", async (ctx) => {
  const body = await ctx.json();
  const id = uid("pbk");
  insert("playbooks", {
    id,
    media_type: oneOf(body.media_type, FORMATS, "Media type"),
    scope: validScope(body.scope),
    title: requireString(body.title, "Title", 140),
    content: requireString(body.content, "Instructions", 20_000),
    enabled: body.enabled !== false,
    sort: get<{ n: number }>("SELECT COALESCE(MAX(sort), 0) + 1 AS n FROM playbooks")?.n ?? 0,
    updated_by: ctx.user.name,
    created_at: now(),
    updated_at: now(),
  });
  logActivity({ user: ctx.user, type: "playbook.created", entity: "playbook", entity_id: id, title: `Added ${body.media_type} playbook “${body.title}”` });
  return find<Playbook>("playbooks", id);
});

route("PATCH", "playbooks/:id", async (ctx) => {
  const current = find<Playbook>("playbooks", ctx.params.id);
  if (!current) throw notFound("Playbook not found");
  const body = await ctx.json();
  const patch = pick(body, ["title", "content", "enabled", "sort"]);
  if ("scope" in body) patch.scope = validScope(body.scope);
  if ("media_type" in body) patch.media_type = oneOf(body.media_type, FORMATS, "Media type");
  if ("content" in patch) patch.content = requireString(patch.content, "Instructions", 20_000);
  update("playbooks", current.id, { ...patch, updated_by: ctx.user.name, updated_at: now() });
  logActivity({ user: ctx.user, type: "playbook.updated", entity: "playbook", entity_id: current.id, title: `Edited playbook “${(patch.title as string) ?? current.title}”` });
  return find<Playbook>("playbooks", current.id);
});

route("DELETE", "playbooks/:id", (ctx) => {
  const current = find<Playbook>("playbooks", ctx.params.id);
  if (!current) throw notFound("Playbook not found");
  remove("playbooks", current.id);
  logActivity({ user: ctx.user, type: "playbook.deleted", title: `Deleted playbook “${current.title}”` });
  return { ok: true };
});

// ---- Ask the brain ---------------------------------------------------------------

route("GET", "chat/threads", (ctx) => list<ChatThread>("chat_threads", "SELECT * FROM chat_threads WHERE created_by = ? ORDER BY updated_at DESC LIMIT 40", ctx.user.id));

route("GET", "chat/threads/:id", (ctx) => {
  const thread = find<ChatThread & { created_by: string }>("chat_threads", ctx.params.id);
  if (!thread || thread.created_by !== ctx.user.id) throw notFound("Conversation not found");
  return { thread, messages: list<ChatMessage>("chat_messages", "SELECT * FROM chat_messages WHERE thread_id = ? ORDER BY created_at, rowid", thread.id) };
});

route("DELETE", "chat/threads/:id", (ctx) => {
  const thread = find<ChatThread & { created_by: string }>("chat_threads", ctx.params.id);
  if (!thread || thread.created_by !== ctx.user.id) throw notFound("Conversation not found");
  remove("chat_threads", thread.id);
  return { ok: true };
});

/**
 * Sends a message and streams the answer back as newline-delimited JSON:
 * {"t":"thread","id"} once, then {"t":"delta","v"} chunks, then {"t":"done"} or {"t":"error","v"}.
 */
route("POST", "chat", async (ctx) => {
  const body = await ctx.json();
  const content = requireString(body.content, "Message", 12_000);
  const schoolId = body.school_id && find("schools", body.school_id) ? (body.school_id as string) : null;
  let threadId = typeof body.thread_id === "string" ? body.thread_id : null;
  if (threadId) {
    const thread = find<ChatThread & { created_by: string }>("chat_threads", threadId);
    if (!thread || thread.created_by !== ctx.user.id) throw notFound("Conversation not found");
  } else {
    threadId = uid("chat");
    insert("chat_threads", { id: threadId, school_id: schoolId, title: clip(content.replace(/\s+/g, " "), 60), created_by: ctx.user.id, created_at: now(), updated_at: now() });
    logActivity({ user: ctx.user, school_id: schoolId, type: "brain.asked", entity: "chat", entity_id: threadId, title: "Asked the brain", detail: clip(content.replace(/\s+/g, " "), 140) });
  }
  insert("chat_messages", { id: uid("msg"), thread_id: threadId, role: "user", content, created_at: now() });
  const history = list<ChatMessage>("chat_messages", "SELECT * FROM chat_messages WHERE thread_id = ? ORDER BY created_at, rowid", threadId);

  const encoder = new TextEncoder();
  const abort = new AbortController();
  const thread = threadId;
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let open = true;
      const send = (payload: Record<string, unknown>) => {
        if (!open) return;
        try {
          controller.enqueue(encoder.encode(`${JSON.stringify(payload)}\n`));
        } catch {
          open = false;
        }
      };
      send({ t: "thread", id: thread });
      let text = "";
      try {
        const reply = await brainReply({
          schoolId,
          history,
          signal: abort.signal,
          onText: (delta) => {
            text += delta;
            send({ t: "delta", v: delta });
          },
        });
        insert("chat_messages", { id: uid("msg"), thread_id: thread, role: "assistant", content: reply.text || text, created_at: now() });
        update("chat_threads", thread, { updated_at: now() });
        send({ t: "done" });
      } catch (error) {
        // Keep whatever arrived before the failure so the conversation stays coherent.
        if (text.trim()) insert("chat_messages", { id: uid("msg"), thread_id: thread, role: "assistant", content: text, created_at: now() });
        send({ t: "error", v: describeError(error) });
      } finally {
        open = false;
        try {
          controller.close();
        } catch {
          // Already closed by the client.
        }
      }
    },
    cancel() {
      abort.abort();
    },
  });
  return new Response(stream, { headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store", "X-Accel-Buffering": "no" } });
});
