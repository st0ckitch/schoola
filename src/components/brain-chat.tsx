"use client";

import { ArrowUp, MessagesSquare, Plus, Sparkles, Square, Trash2 } from "lucide-react";
import * as React from "react";
import useSWR from "swr";
import type { ChatMessage, ChatThread } from "@/lib/types";
import { api, attempt, errorMessage } from "@/lib/client";
import { cn } from "@/lib/cn";
import { timeAgo } from "@/lib/format";
import { useApp } from "./providers";
import { Button, Markdown, Notice } from "./ui";

interface Turn {
  role: "user" | "assistant";
  content: string;
}

const SUGGESTIONS = [
  "What is coming up that we should highlight?",
  "Which events have video footage on file?",
  "Draft an Instagram caption for the next highlighted event",
  "What are our rules for showing pupils in photos?",
];

export function BrainChat({ threadId, onThread }: { threadId: string | null; onThread: (id: string | null) => void }) {
  const { boot, current } = useApp();
  const { data: threads, mutate: reloadThreads } = useSWR<ChatThread[]>("chat/threads");
  const [turns, setTurns] = React.useState<Turn[]>([]);
  const [input, setInput] = React.useState("");
  const [streaming, setStreaming] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const abort = React.useRef<AbortController | null>(null);
  const loaded = React.useRef<string | null>(null);
  const bottom = React.useRef<HTMLDivElement>(null);

  // Load a conversation when it is opened from the list (not when we just created it by sending).
  React.useEffect(() => {
    if (threadId === loaded.current) return;
    loaded.current = threadId;
    setError(null);
    if (!threadId) {
      setTurns([]);
      return;
    }
    api<{ messages: ChatMessage[] }>(`chat/threads/${threadId}`)
      .then((data) => setTurns(data.messages.map((message) => ({ role: message.role, content: message.content }))))
      .catch(() => onThread(null));
  }, [threadId, onThread]);

  React.useEffect(() => {
    bottom.current?.scrollIntoView({ block: "end" });
  }, [turns]);

  const send = async (text: string) => {
    const content = text.trim();
    if (!content || streaming) return;
    setInput("");
    setError(null);
    setStreaming(true);
    setTurns((current) => [...current, { role: "user", content }, { role: "assistant", content: "" }]);
    const controller = new AbortController();
    abort.current = controller;
    try {
      const response = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content, thread_id: threadId, school_id: current?.id ?? null }),
        signal: controller.signal,
      });
      if (!response.ok || !response.body) {
        const failure = await response.json().catch(() => null);
        throw new Error(failure?.error ?? "The brain could not answer");
      }
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let pending = "";
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        pending += decoder.decode(value, { stream: true });
        const lines = pending.split("\n");
        pending = lines.pop() ?? "";
        for (const line of lines) {
          if (!line.trim()) continue;
          const event = JSON.parse(line) as { t: string; v?: string; id?: string };
          if (event.t === "thread" && event.id) {
            loaded.current = event.id;
            if (event.id !== threadId) onThread(event.id);
          } else if (event.t === "delta" && event.v) {
            const delta = event.v;
            setTurns((current) => current.map((turn, index) => (index === current.length - 1 ? { ...turn, content: turn.content + delta } : turn)));
          } else if (event.t === "error") {
            setError(event.v ?? "The brain could not answer");
          }
        }
      }
    } catch (failure) {
      if (!controller.signal.aborted) setError(errorMessage(failure));
    } finally {
      setStreaming(false);
      abort.current = null;
      setTurns((current) => (current.at(-1)?.role === "assistant" && !current.at(-1)?.content ? current.slice(0, -1) : current));
      void reloadThreads();
    }
  };

  const remove = async (id: string) => {
    await attempt(() => api(`chat/threads/${id}`, { method: "DELETE" }));
    if (id === threadId) onThread(null);
    void reloadThreads();
  };

  const scope = current ? current.short_name : boot.schools.map((school) => school.short_name).join(" and ");
  const empty = !turns.length;

  return (
    <div className="flex h-full min-h-0 gap-5">
      <aside className="hidden w-[232px] shrink-0 flex-col lg:flex">
        <Button icon={<Plus />} onClick={() => onThread(null)} className="w-full justify-start">
          New conversation
        </Button>
        <div className="mt-3 min-h-0 flex-1 space-y-0.5 overflow-y-auto">
          {threads?.map((thread) => (
            <div key={thread.id} className={cn("group flex items-center rounded-2xl pr-1 transition-colors", thread.id === threadId ? "bg-ink/[0.05]" : "hover:bg-ink/[0.03]")}>
              <button onClick={() => onThread(thread.id)} className="min-w-0 flex-1 px-3 py-2 text-left">
                <span className="block truncate text-[13px] font-medium text-ink-soft">{thread.title}</span>
                <span className="block text-[11.5px] text-faint">{timeAgo(thread.updated_at)}</span>
              </button>
              <button onClick={() => remove(thread.id)} aria-label="Delete conversation" className="flex size-7 items-center justify-center rounded-full text-faint opacity-0 transition-opacity hover:text-rose-ink focus:opacity-100 group-hover:opacity-100">
                <Trash2 className="size-3.5" />
              </button>
            </div>
          ))}
          {threads && !threads.length ? <p className="px-3 py-3 text-[12.5px] leading-relaxed text-faint">Your conversations with the brain are kept here.</p> : null}
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col rounded-[24px] border border-line bg-wash/50">
        <div className="min-h-0 flex-1 overflow-y-auto px-6 py-6">
          {empty ? (
            <div className="mx-auto flex h-full max-w-xl flex-col items-center justify-center text-center">
              <span className="aurora mb-5 flex size-14 items-center justify-center rounded-[20px] border border-line">
                <Sparkles className="size-6 text-violet-ink" />
              </span>
              <h2 className="text-[22px] font-[450] tracking-[-0.02em]">Ask the brain</h2>
              <p className="mt-2 text-[14px] leading-relaxed text-muted">It has read the events, the media notes, the house rules, the brand kit and the post examples for {scope}.</p>
              <div className="mt-6 grid w-full gap-2 sm:grid-cols-2">
                {SUGGESTIONS.map((suggestion) => (
                  <button key={suggestion} onClick={() => send(suggestion)} className="rounded-2xl border border-line bg-surface px-4 py-3 text-left text-[13.5px] leading-snug text-ink-soft transition-colors hover:border-line-strong hover:text-ink">
                    {suggestion}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="mx-auto max-w-[760px] space-y-6">
              {turns.map((turn, index) =>
                turn.role === "user" ? (
                  <div key={index} className="flex justify-end">
                    <div className="max-w-[80%] whitespace-pre-wrap rounded-[20px] rounded-br-md bg-ink px-4 py-2.5 text-[14px] leading-relaxed text-white">{turn.content}</div>
                  </div>
                ) : (
                  <div key={index} className="flex gap-3">
                    <span className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full bg-violet-wash text-violet-ink">
                      <Sparkles className="size-3.5" />
                    </span>
                    <div className="min-w-0 flex-1 pt-0.5">
                      {turn.content ? (
                        <Markdown>{turn.content}</Markdown>
                      ) : (
                        <span className="flex items-center gap-1.5 py-1.5" aria-label="Thinking">
                          {[0, 1, 2].map((dot) => (
                            <span key={dot} className="size-1.5 animate-pulse rounded-full bg-violet" style={{ animationDelay: `${dot * 160}ms` }} />
                          ))}
                        </span>
                      )}
                    </div>
                  </div>
                ),
              )}
              {error ? <Notice tone="rose">{error}</Notice> : null}
              <div ref={bottom} />
            </div>
          )}
        </div>

        <form
          onSubmit={(event) => {
            event.preventDefault();
            void send(input);
          }}
          className="p-4 pt-0"
        >
          <div className="mx-auto flex max-w-[760px] items-end gap-2 rounded-[24px] border border-line bg-surface p-2 pl-4 shadow-soft transition-colors focus-within:border-ink/40">
            <textarea
              value={input}
              onChange={(event) => setInput(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.shiftKey) {
                  event.preventDefault();
                  void send(input);
                }
              }}
              rows={1}
              placeholder={`Ask about ${scope}…`}
              className="max-h-40 min-h-[40px] flex-1 resize-none bg-transparent py-2.5 text-[14px] leading-relaxed outline-none placeholder:text-faint"
            />
            {streaming ? (
              <Button variant="soft" size="icon" aria-label="Stop" onClick={() => abort.current?.abort()}>
                <Square className="fill-current" />
              </Button>
            ) : (
              <Button type="submit" variant="primary" size="icon" aria-label="Send" disabled={!input.trim()}>
                <ArrowUp />
              </Button>
            )}
          </div>
          <p className="mx-auto mt-2 flex max-w-[760px] items-center gap-1.5 px-2 text-[11.5px] text-faint">
            <MessagesSquare className="size-3" /> Answers come from the knowledge base for {scope}. Switch school in the sidebar to narrow it.
          </p>
        </form>
      </div>
    </div>
  );
}
