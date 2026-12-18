"use client";

import { Brain, Plus } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import * as React from "react";
import useSWR from "swr";
import { BrainChat } from "@/components/brain-chat";
import { PostExamples } from "@/components/post-examples";
import { SchoolTag } from "@/components/brand";
import { useApp } from "@/components/providers";
import { RuleEditor } from "@/components/rule-editor";
import { PageBody, PageHeader } from "@/components/shell";
import { Button, Card, EmptyState, Pill, Skeleton, Switch, TabBar } from "@/components/ui";
import type { Instruction } from "@/lib/types";
import { api, attempt } from "@/lib/client";
import { cn } from "@/lib/cn";
import { timeAgo } from "@/lib/format";

function Instructions() {
  const { school, schoolById } = useApp();
  const { data: rules, mutate } = useSWR<Instruction[]>("instructions");
  const [topic, setTopic] = React.useState<string | null>(null);
  const [editing, setEditing] = React.useState<Instruction | "new" | null>(null);

  const visible = (rules ?? []).filter((rule) => school === "all" || rule.scope === "all" || rule.scope === school);
  const topics = [...new Set(visible.map((rule) => rule.topic))];
  const shown = topic ? visible.filter((rule) => rule.topic === topic) : visible;
  const active = visible.filter((rule) => rule.enabled).length;

  const toggle = async (rule: Instruction, enabled: boolean) => {
    void mutate(rules?.map((item) => (item.id === rule.id ? { ...item, enabled } : item)), { revalidate: false });
    await attempt(() => api(`instructions/${rule.id}`, { method: "PATCH", body: { enabled } }));
    void mutate();
  };

  return (
    <div className="flex gap-8">
      <aside className="hidden w-[200px] shrink-0 lg:block">
        <div className="sticky top-0 space-y-0.5">
          <div className="mb-2 px-3 text-[11px] font-medium uppercase tracking-[0.08em] text-faint">Topics</div>
          {[{ name: null as string | null, count: visible.length }, ...topics.map((name) => ({ name, count: visible.filter((rule) => rule.topic === name).length }))].map((item) => (
            <button
              key={item.name ?? "all"}
              onClick={() => setTopic(item.name)}
              className={cn("flex h-9 w-full items-center justify-between rounded-full px-3 text-[13.5px] transition-colors", topic === item.name ? "bg-ink/[0.06] font-medium text-ink" : "text-ink-soft hover:bg-ink/[0.03]")}
            >
              <span className="truncate">{item.name ?? "All topics"}</span>
              <span className="text-[12px] tabular-nums text-faint">{item.count}</span>
            </button>
          ))}
        </div>
      </aside>

      <div className="min-w-0 flex-1">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <p className="text-[13.5px] text-muted">
            <span className="font-medium text-ink">{active} active</span> of {visible.length}. The brain reads every active instruction before it plans, writes or designs anything.
          </p>
          <Button variant="primary" icon={<Plus />} onClick={() => setEditing("new")}>
            New instruction
          </Button>
        </div>
        {!rules ? (
          <div className="grid gap-3 xl:grid-cols-2">
            {[0, 1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-44 rounded-[24px]" />
            ))}
          </div>
        ) : shown.length ? (
          <div className="grid gap-3 xl:grid-cols-2">
            {shown.map((rule) => (
              <Card key={rule.id} className={cn("group relative flex flex-col p-5 transition-colors hover:border-line-strong", !rule.enabled && "bg-wash/60")}>
                <div className="mb-2.5 flex items-center gap-2">
                  <Pill tone="violet">{rule.topic}</Pill>
                  {rule.scope === "all" ? <Pill tone="outline">Both schools</Pill> : <SchoolTag school={schoolById(rule.scope)} />}
                  <span className="relative z-10 ml-auto">
                    <Switch checked={rule.enabled} onCheckedChange={(enabled) => toggle(rule, enabled)} label={`${rule.title} active`} />
                  </span>
                </div>
                <button onClick={() => setEditing(rule)} className="text-left before:absolute before:inset-0 before:rounded-[24px]">
                  <h3 className={cn("text-[15.5px] font-medium tracking-[-0.01em]", !rule.enabled && "text-muted")}>{rule.title}</h3>
                </button>
                <p className={cn("mt-1.5 line-clamp-4 flex-1 whitespace-pre-line text-[13.5px] leading-relaxed", rule.enabled ? "text-muted" : "text-faint")}>{rule.content}</p>
                <div className="mt-3.5 text-[12px] text-faint">
                  Edited {timeAgo(rule.updated_at)}
                  {rule.updated_by ? ` by ${rule.updated_by}` : ""}
                </div>
              </Card>
            ))}
          </div>
        ) : (
          <Card>
            <EmptyState icon={<Brain />} title="No instructions here yet" action={<Button variant="primary" icon={<Plus />} onClick={() => setEditing("new")}>New instruction</Button>}>
              Write down how the team wants things done. Tone, hashtags, platforms, what never to post.
            </EmptyState>
          </Card>
        )}
      </div>
      <RuleEditor kind="instruction" target={editing} preset={topic ?? undefined} topics={topics} onClose={() => setEditing(null)} onSaved={() => void mutate()} />
    </div>
  );
}

function BrainPage() {
  const router = useRouter();
  const search = useSearchParams();
  const tab = search.get("tab") === "ask" ? "ask" : search.get("tab") === "examples" ? "examples" : "rules";
  const thread = search.get("thread");
  const go = React.useCallback(
    (params: Record<string, string | null>) => {
      const next = new URLSearchParams(window.location.search);
      for (const [key, value] of Object.entries(params)) {
        if (value === null) next.delete(key);
        else next.set(key, value);
      }
      router.replace(`/brain${next.size ? `?${next}` : ""}`, { scroll: false });
    },
    [router],
  );
  const setThread = React.useCallback((id: string | null) => go({ thread: id, tab: "ask" }), [go]);

  return (
    <>
      <PageHeader title="Brain" subtitle="What the brain is told and what it is shown: your instructions in plain language, and real posts it learns each school's style from.">
        <TabBar
          className="mt-5"
          value={tab}
          onChange={(value) => go({ tab: value === "rules" ? null : value, thread: null })}
          tabs={[
            { id: "rules", label: "Instructions" },
            { id: "examples", label: "Post examples" },
            { id: "ask", label: "Ask the brain" },
          ]}
        />
      </PageHeader>
      {tab === "rules" ? (
        <PageBody>
          <Instructions />
        </PageBody>
      ) : tab === "examples" ? (
        <PageBody>
          <PostExamples />
        </PageBody>
      ) : (
        <div className="min-h-0 flex-1 px-8 pb-6 pt-6">
          <BrainChat threadId={thread} onThread={setThread} />
        </div>
      )}
    </>
  );
}

export default function Page() {
  return (
    <React.Suspense>
      <BrainPage />
    </React.Suspense>
  );
}
