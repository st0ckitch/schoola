"use client";

import { CalendarDays, Plus, Sparkles, Star, Type } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import * as React from "react";
import useSWR from "swr";
import { FormatIcon, FormatPill, PlatformRow, SchoolDot, SchoolTag, StatusPill } from "@/components/brand";
import { Composer, useVisualFonts } from "@/components/composer";
import { PostWorkspace } from "@/components/post-workspace";
import { useApp, useRefresh } from "@/components/providers";
import { RuleEditor } from "@/components/rule-editor";
import { PageBody, PageHeader } from "@/components/shell";
import { Button, Card, EmptyState, Notice, Pill, Segmented, Skeleton, Switch, TabBar } from "@/components/ui";
import { VisualFrame } from "@/components/visual-frame";
import type { Idea, Playbook, Post } from "@/lib/types";
import { MEDIA_TYPES } from "@/lib/constants";
import { api, attempt } from "@/lib/client";
import { cn } from "@/lib/cn";
import { addDays, relativeDay, shortDate, timeAgo, todayISO } from "@/lib/format";

function PostThumb({ post }: { post: Post }) {
  const fonts = useVisualFonts(post.school_id);
  if (!post.cover) {
    return (
      <span className="flex size-11 shrink-0 items-center justify-center rounded-[12px] bg-ink/[0.05] text-muted">
        {post.mode === "copy" ? <Type className="size-4" /> : <FormatIcon format={post.media_type} className="size-4" />}
      </span>
    );
  }
  return (
    <span className="block size-11 shrink-0 overflow-hidden rounded-[11px]">
      <VisualFrame visual={post.cover} fonts={fonts} rounded="rounded-none" />
    </span>
  );
}

function IdeaPreview({ idea, onGenerated }: { idea: Idea; onGenerated: (post: Post) => void }) {
  const router = useRouter();
  const { schoolById, boot } = useApp();
  const [busy, setBusy] = React.useState<"full" | "copy" | null>(null);
  const generate = async (mode: "full" | "copy") => {
    setBusy(mode);
    const post = await attempt(() => api<Post>(`ideas/${idea.id}/post`, { body: { mode } }));
    setBusy(null);
    if (post) onGenerated(post);
  };
  const ready = boot.providers.claude.set || boot.providers.gemini.set;
  return (
    <div className="mx-auto max-w-[720px] pt-4">
      <div className="mb-3 flex flex-wrap items-center gap-1.5">
        <SchoolTag school={schoolById(idea.school_id)} />
        <FormatPill format={idea.format} />
        <StatusPill status={idea.status} />
        {idea.event_title ? (
          <Pill tone={idea.event_highlight ? "lime" : "outline"} icon={idea.event_highlight ? <Star /> : undefined}>
            {idea.event_title}
          </Pill>
        ) : null}
      </div>
      <h2 className="text-[26px] font-[430] leading-tight tracking-[-0.02em]">{idea.title}</h2>
      <p className="mt-2 flex items-center gap-2 text-[13.5px] text-muted">
        <CalendarDays className="size-4" />
        {idea.scheduled_on ? `${shortDate(idea.scheduled_on)}${idea.scheduled_time ? ` at ${idea.scheduled_time}` : ""} · ${relativeDay(idea.scheduled_on)}` : "Not scheduled"}
        <PlatformRow platforms={idea.platforms} className="ml-2" />
      </p>
      <Card className="mt-6 divide-y divide-line">
        {[
          ["Hook", idea.hook],
          ["Concept", idea.concept],
          ["Caption angle", idea.caption_angle],
          ["Why this, why now", idea.rationale],
        ]
          .filter(([, value]) => value)
          .map(([label, value]) => (
            <div key={label} className="grid gap-1 px-5 py-4 sm:grid-cols-[150px_minmax(0,1fr)]">
              <div className="text-[13px] font-medium text-muted">{label}</div>
              <div className="text-[14px] leading-relaxed text-ink-soft">{value}</div>
            </div>
          ))}
      </Card>
      {!ready ? <Notice tone="amber" className="mt-4">Connect Claude and Gemini in Settings → AI models to generate this post.</Notice> : null}
      <div className="mt-6 flex flex-wrap gap-2">
        <Button variant="accent" size="lg" icon={<Sparkles />} loading={busy === "full"} disabled={!ready} onClick={() => generate("full")}>
          Generate copy and visual
        </Button>
        <Button size="lg" icon={<Type />} loading={busy === "copy"} disabled={!ready} onClick={() => generate("copy")}>
          Copy only
        </Button>
        <Button size="lg" variant="ghost" onClick={() => router.push(`/planner?idea=${idea.id}`)}>
          Edit the idea
        </Button>
      </div>
    </div>
  );
}

function Playbooks() {
  const { school, schoolById } = useApp();
  const { data: playbooks, mutate } = useSWR<Playbook[]>("playbooks");
  const [editing, setEditing] = React.useState<Playbook | "new" | null>(null);
  const [preset, setPreset] = React.useState<string>("video");
  const toggle = async (playbook: Playbook, enabled: boolean) => {
    void mutate(playbooks?.map((item) => (item.id === playbook.id ? { ...item, enabled } : item)), { revalidate: false });
    await attempt(() => api(`playbooks/${playbook.id}`, { method: "PATCH", body: { enabled } }));
    void mutate();
  };
  const visible = (playbooks ?? []).filter((item) => school === "all" || item.scope === "all" || item.scope === school);
  return (
    <div>
      <p className="mb-5 max-w-3xl text-[13.5px] leading-relaxed text-muted">
        One set of generation instructions per media type. Whenever a post is generated, the copywriter and the designer both read the playbook for its format, on top of the house rules in Brain.
      </p>
      {!playbooks ? (
        <Skeleton className="h-64 rounded-[24px]" />
      ) : (
        <div className="grid gap-4 xl:grid-cols-2">
          {MEDIA_TYPES.map((type) => {
            const items = visible.filter((item) => item.media_type === type.id);
            return (
              <Card key={type.id} className="p-5">
                <div className="mb-3 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    <span className="flex size-9 items-center justify-center rounded-full bg-ink/[0.05]">
                      <FormatIcon format={type.id} className="size-4" />
                    </span>
                    <div>
                      <h3 className="text-[15.5px] font-medium">{type.label}</h3>
                      <p className="text-[12.5px] text-muted">{type.hint}</p>
                    </div>
                  </div>
                  <Button
                    size="sm"
                    icon={<Plus />}
                    onClick={() => {
                      setPreset(type.id);
                      setEditing("new");
                    }}
                  >
                    Add
                  </Button>
                </div>
                {items.length ? (
                  <div className="space-y-2">
                    {items.map((playbook) => (
                      <div key={playbook.id} className={cn("group relative rounded-[18px] border border-line p-4 transition-colors hover:border-line-strong", !playbook.enabled && "bg-wash/60")}>
                        <div className="flex items-center gap-2">
                          <button onClick={() => setEditing(playbook)} className="min-w-0 flex-1 text-left before:absolute before:inset-0 before:rounded-[18px]">
                            <span className={cn("block truncate text-[14px] font-medium", !playbook.enabled && "text-muted")}>{playbook.title}</span>
                          </button>
                          {playbook.scope === "all" ? null : <SchoolTag school={schoolById(playbook.scope)} />}
                          <span className="relative z-10">
                            <Switch checked={playbook.enabled} onCheckedChange={(enabled) => toggle(playbook, enabled)} label={`${playbook.title} active`} />
                          </span>
                        </div>
                        <p className={cn("mt-1.5 line-clamp-3 whitespace-pre-line text-[13px] leading-relaxed", playbook.enabled ? "text-muted" : "text-faint")}>{playbook.content}</p>
                        <div className="mt-2 text-[11.5px] text-faint">
                          Edited {timeAgo(playbook.updated_at)}
                          {playbook.updated_by ? ` by ${playbook.updated_by}` : ""}
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="rounded-2xl bg-wash px-4 py-4 text-[13px] text-muted">No playbook for this format. Posts of this type follow the house rules only.</p>
                )}
              </Card>
            );
          })}
        </div>
      )}
      <RuleEditor kind="playbook" target={editing} preset={preset} onClose={() => setEditing(null)} onSaved={() => void mutate()} />
    </div>
  );
}

function StudioPage() {
  const router = useRouter();
  const search = useSearchParams();
  const { school, schoolQuery, schoolById } = useApp();
  const refresh = useRefresh();
  const today = todayISO();
  const tab = search.get("tab") === "playbooks" ? "playbooks" : "workspace";
  const postId = search.get("post");
  const ideaId = search.get("idea");
  const composing = search.get("new") === "1";
  const [list, setList] = React.useState<"scheduled" | "posts">("scheduled");

  const prefix = schoolQuery ? `${schoolQuery}&` : "";
  const { data: ideas } = useSWR<Idea[]>(`ideas?${prefix}status=scheduled&from=${addDays(today, -14)}`);
  const { data: posts } = useSWR<Post[]>(`posts${schoolQuery ? `?${schoolQuery}` : ""}`, { refreshInterval: (latest) => (latest?.some((post) => post.status === "generating") ? 2500 : 0) });
  const { data: allIdeas } = useSWR<Idea[]>(ideaId && !ideas?.some((idea) => idea.id === ideaId) ? "ideas?status=scheduled,generated,published" : null);
  const idea = ideaId ? (ideas?.find((item) => item.id === ideaId) ?? allIdeas?.find((item) => item.id === ideaId) ?? null) : null;

  const go = React.useCallback(
    (params: Record<string, string | null>) => {
      const next = new URLSearchParams(window.location.search);
      for (const [key, value] of Object.entries(params)) {
        if (value === null) next.delete(key);
        else next.set(key, value);
      }
      router.replace(`/studio${next.size ? `?${next}` : ""}`, { scroll: false });
    },
    [router],
  );

  React.useEffect(() => {
    if (postId) setList("posts");
    else if (ideaId) setList("scheduled");
  }, [postId, ideaId]);

  // An idea that already has a post opens that post.
  React.useEffect(() => {
    if (idea?.post_id) go({ idea: null, post: idea.post_id });
  }, [idea, go]);

  const opened = (post: Post) => {
    void refresh("posts", "ideas", "overview");
    go({ post: post.id, idea: null, new: null, event: null });
  };
  const showSchool = school === "all";

  return (
    <>
      <PageHeader
        title="Post Generator"
        actions={
          <Button variant="accent" icon={<Plus />} onClick={() => go({ new: "1", tab: null })}>
            New post
          </Button>
        }
      >
        <TabBar
          className="mt-3"
          value={tab}
          onChange={(value) => go({ tab: value === "workspace" ? null : value })}
          tabs={[
            { id: "workspace", label: "Workspace" },
            { id: "playbooks", label: "Playbooks" },
          ]}
        />
      </PageHeader>

      {tab === "playbooks" ? (
        <PageBody>
          <Playbooks />
        </PageBody>
      ) : (
        <div className="flex min-h-0 flex-1 gap-6 px-8 pb-5 pt-5">
          <aside className="flex w-[264px] shrink-0 flex-col">
            <Segmented
              className="w-full"
              value={list}
              onChange={setList}
              options={[
                { value: "scheduled", label: `Scheduled${ideas ? ` · ${ideas.length}` : ""}` },
                { value: "posts", label: `Posts${posts ? ` · ${posts.length}` : ""}` },
              ]}
            />
            <div className="-mr-2 mt-3 min-h-0 flex-1 space-y-1.5 overflow-y-auto pr-2">
              {list === "scheduled" ? (
                !ideas ? (
                  [0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-[68px] rounded-[18px]" />)
                ) : ideas.length ? (
                  ideas.map((item) => (
                    <button key={item.id} onClick={() => go({ idea: item.id, post: null })} className={cn("flex w-full items-center gap-3 rounded-[18px] border p-3 text-left transition-colors", item.id === ideaId ? "border-ink bg-ink/[0.03]" : "border-line hover:border-line-strong")}>
                      <span className="flex w-11 shrink-0 flex-col items-center rounded-[12px] bg-ink/[0.05] py-1.5 leading-none">
                        <span className="text-[10px] font-medium uppercase text-muted">{item.scheduled_on ? shortDate(item.scheduled_on).split(" ")[2] : "–"}</span>
                        <span className="mt-0.5 text-[16px] font-semibold tabular-nums">{item.scheduled_on ? Number(item.scheduled_on.slice(8)) : "?"}</span>
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[13.5px] font-medium">{item.title}</span>
                        <span className="mt-1 flex items-center gap-1.5">
                          <FormatPill format={item.format} />
                          {showSchool ? <SchoolDot school={schoolById(item.school_id)} /> : null}
                          <span className="truncate text-[11.5px] text-faint">{item.scheduled_on && item.scheduled_on < today ? "Overdue" : relativeDay(item.scheduled_on)}</span>
                        </span>
                      </span>
                    </button>
                  ))
                ) : (
                  <p className="rounded-[18px] bg-wash px-4 py-5 text-[13px] leading-relaxed text-muted">Nothing is waiting. Plan posts in Post Ideas and they queue up here.</p>
                )
              ) : !posts ? (
                [0, 1, 2].map((i) => <Skeleton key={i} className="h-[68px] rounded-[18px]" />)
              ) : posts.length ? (
                posts.map((post) => (
                  <button key={post.id} onClick={() => go({ post: post.id, idea: null })} className={cn("flex w-full items-center gap-3 rounded-[18px] border p-3 text-left transition-colors", post.id === postId ? "border-ink bg-ink/[0.03]" : "border-line hover:border-line-strong")}>
                    <PostThumb post={post} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13.5px] font-medium">{post.title}</span>
                      <span className="mt-1 flex items-center gap-1.5">
                        <StatusPill status={post.status} />
                        {showSchool ? <SchoolDot school={schoolById(post.school_id)} /> : null}
                        <span className="truncate text-[11.5px] text-faint">{timeAgo(post.updated_at)}</span>
                      </span>
                    </span>
                  </button>
                ))
              ) : (
                <p className="rounded-[18px] bg-wash px-4 py-5 text-[13px] leading-relaxed text-muted">No posts yet. Generate one from the queue, or start a new post.</p>
              )}
            </div>
          </aside>

          <div className="min-w-0 flex-1 overflow-y-auto">
            {postId ? (
              <PostWorkspace key={postId} postId={postId} onDeleted={() => go({ post: null })} />
            ) : idea ? (
              <IdeaPreview idea={idea} onGenerated={opened} />
            ) : (
              <EmptyState className="h-full" icon={<Sparkles />} title="Pick something to work on" action={<Button variant="accent" icon={<Plus />} onClick={() => go({ new: "1" })}>New post</Button>}>
                Scheduled ideas wait in the queue on the left. Generate one and it becomes a post: a caption for each platform, and a visual designed from your brand kit and event photos.
              </EmptyState>
            )}
          </div>
        </div>
      )}

      <Composer open={composing} eventId={search.get("event")} onClose={() => go({ new: null, event: null })} onCreated={opened} />
    </>
  );
}

export default function Page() {
  return (
    <React.Suspense>
      <StudioPage />
    </React.Suspense>
  );
}
