"use client";

import { Clapperboard, History as HistoryIcon, Images, Search, Type } from "lucide-react";
import Link from "next/link";
import * as React from "react";
import useSWR from "swr";
import useSWRInfinite from "swr/infinite";
import { ActivityRow } from "@/components/activity";
import { FormatIcon, FormatPill, SchoolTag, StatusPill } from "@/components/brand";
import { useVisualFonts } from "@/components/composer";
import { useApp } from "@/components/providers";
import { PageBody, PageHeader } from "@/components/shell";
import { Button, Card, EmptyState, Input, Segmented, Skeleton } from "@/components/ui";
import { VisualFrame } from "@/components/visual-frame";
import type { ActivityItem, Brief, Post } from "@/lib/types";
import { fetcher } from "@/lib/client";
import { cn } from "@/lib/cn";
import { dayHeading, timeAgo } from "@/lib/format";

const FILTERS: { id: string; label: string; areas: string | null }[] = [
  { id: "all", label: "Everything", areas: null },
  { id: "posts", label: "Posts", areas: "post" },
  { id: "ideas", label: "Post ideas", areas: "ideas" },
  { id: "briefs", label: "Briefs", areas: "brief" },
  { id: "knowledge", label: "Events and media", areas: "event,media,drive,knowledge" },
  { id: "brain", label: "Brain and playbooks", areas: "brain,playbook" },
  { id: "brand", label: "Brand", areas: "brand" },
  { id: "settings", label: "Settings", areas: "settings" },
];
const PAGE = 60;

function Timeline() {
  const { schoolQuery } = useApp();
  const [filter, setFilter] = React.useState("all");
  const [query, setQuery] = React.useState("");
  const [search, setSearch] = React.useState("");
  React.useEffect(() => {
    const timer = setTimeout(() => setSearch(query.trim()), 250);
    return () => clearTimeout(timer);
  }, [query]);

  const areas = FILTERS.find((item) => item.id === filter)?.areas;
  const { data, size, setSize, isLoading, isValidating } = useSWRInfinite<ActivityItem[]>(
    (index, previous) => {
      if (previous && previous.length < PAGE) return null;
      const params = new URLSearchParams(schoolQuery);
      params.set("limit", String(PAGE));
      if (areas) params.set("area", areas);
      if (search) params.set("q", search);
      if (index > 0 && previous?.length) params.set("before", previous.at(-1)!.at);
      return `activity?${params}`;
    },
    fetcher,
    { revalidateFirstPage: true },
  );
  const items = data?.flat() ?? [];
  const more = !!data && data.at(-1)?.length === PAGE;
  const days: { heading: string; items: ActivityItem[] }[] = [];
  for (const item of items) {
    const heading = dayHeading(item.at);
    if (days.at(-1)?.heading === heading) days.at(-1)!.items.push(item);
    else days.push({ heading, items: [item] });
  }

  return (
    <div>
      <div className="mb-5 flex flex-wrap items-center gap-2">
        {FILTERS.map((item) => (
          <button
            key={item.id}
            onClick={() => setFilter(item.id)}
            aria-pressed={filter === item.id}
            className={cn("h-[34px] rounded-full px-3.5 text-[13px] font-medium transition-colors", filter === item.id ? "bg-ink text-white" : "bg-ink/[0.04] text-muted hover:text-ink")}
          >
            {item.label}
          </button>
        ))}
        <div className="relative ml-auto w-full max-w-[280px]">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-faint" />
          <Input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search the history" className="h-[38px] rounded-full pl-10" />
        </div>
      </div>

      {isLoading ? (
        <div className="space-y-2">
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <Skeleton key={i} className="h-14 rounded-2xl" />
          ))}
        </div>
      ) : days.length ? (
        <div className="space-y-7">
          {days.map((day) => (
            <section key={day.heading}>
              <h2 className="mb-1.5 flex items-center gap-3 px-2.5 text-[13px] font-medium text-muted">
                {day.heading}
                <span className="h-px flex-1 bg-line" />
                <span className="text-[12px] font-normal tabular-nums text-faint">{day.items.length}</span>
              </h2>
              <div>
                {day.items.map((item) => (
                  <ActivityRow key={item.id} item={item} />
                ))}
              </div>
            </section>
          ))}
          {more ? (
            <div className="flex justify-center">
              <Button loading={isValidating} onClick={() => setSize(size + 1)}>
                Show earlier activity
              </Button>
            </div>
          ) : null}
        </div>
      ) : (
        <Card>
          <EmptyState icon={<HistoryIcon />} title={search || filter !== "all" ? "Nothing matches" : "Nothing has happened yet"}>
            {search || filter !== "all" ? "Try a different filter or search." : "Every sync, plan, post, brief and edit the team makes is recorded here."}
          </EmptyState>
        </Card>
      )}
    </div>
  );
}

/** The first real sentence of a brief: skips headings, tables and notes. */
function briefExcerpt(markdown: string): string {
  const line = markdown.split("\n").find((text) => {
    const trimmed = text.trim();
    return trimmed.length > 40 && !/^[#|>\-*\d]/.test(trimmed);
  });
  return (line ?? "").replace(/\*\*/g, "").trim().slice(0, 200);
}

function PostCard({ post }: { post: Post }) {
  const { schoolById, school } = useApp();
  const fonts = useVisualFonts(post.school_id);
  return (
    <Link href={`/studio?post=${post.id}`} className="group block">
      <div className="flex aspect-[4/5] items-center overflow-hidden rounded-[18px] border border-line bg-wash transition-colors group-hover:border-line-strong">
        {post.cover ? (
          <div className={post.cover.height / post.cover.width > 1.25 ? "w-full self-start" : "w-full"}>
            <VisualFrame visual={post.cover} fonts={fonts} rounded="rounded-none" />
          </div>
        ) : (
          <div className="flex size-full flex-col items-center justify-center gap-2 text-faint">
            {post.mode === "copy" ? <Type className="size-6" /> : <FormatIcon format={post.media_type} className="size-6" />}
            <span className="text-[12px]">{post.mode === "copy" ? "Copy only" : "No visual"}</span>
          </div>
        )}
      </div>
      <div className="mt-2.5 px-0.5">
        <div className="truncate text-[13.5px] font-medium">{post.title}</div>
        <div className="mt-1 flex flex-wrap items-center gap-1.5">
          <FormatPill format={post.media_type} />
          <StatusPill status={post.status} />
          {school === "all" ? <SchoolTag school={schoolById(post.school_id)} /> : null}
        </div>
        <div className="mt-1 text-[12px] text-faint">{timeAgo(post.updated_at)}</div>
      </div>
    </Link>
  );
}

function Library() {
  const { schoolQuery, schoolById, school } = useApp();
  const suffix = schoolQuery ? `?${schoolQuery}` : "";
  const { data: posts } = useSWR<Post[]>(`posts${suffix}`);
  const { data: briefs } = useSWR<Brief[]>(`briefs${suffix}`);
  if (!posts || !briefs) {
    return (
      <div className="grid grid-cols-2 gap-5 md:grid-cols-4 xl:grid-cols-6">
        {Array.from({ length: 6 }, (_, i) => (
          <Skeleton key={i} className="aspect-[4/5] rounded-[18px]" />
        ))}
      </div>
    );
  }
  if (!posts.length && !briefs.length) {
    return (
      <Card>
        <EmptyState icon={<Images />} title="Nothing generated yet">
          Posts and briefs made in the workspace collect here, newest first.
        </EmptyState>
      </Card>
    );
  }
  return (
    <div className="space-y-9">
      {posts.length ? (
        <section>
          <h2 className="mb-4 text-[17px] font-[450] tracking-[-0.01em]">
            Posts <span className="text-faint">{posts.length}</span>
          </h2>
          <div className="grid grid-cols-2 gap-x-5 gap-y-7 md:grid-cols-4 xl:grid-cols-6">
            {posts.map((post) => (
              <PostCard key={post.id} post={post} />
            ))}
          </div>
        </section>
      ) : null}
      {briefs.length ? (
        <section>
          <h2 className="mb-4 text-[17px] font-[450] tracking-[-0.01em]">
            Briefs <span className="text-faint">{briefs.length}</span>
          </h2>
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {briefs.map((brief) => (
              <Link key={brief.id} href={`/briefs?brief=${brief.id}`} className="flex items-start gap-3 rounded-[18px] border border-line p-4 transition-colors hover:border-line-strong">
                <span className="flex size-10 shrink-0 items-center justify-center rounded-[12px] bg-amber-wash text-amber-ink">
                  <Clapperboard className="size-[18px]" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[14px] font-medium">{brief.title}</span>
                  <span className="mt-1 flex flex-wrap items-center gap-1.5">
                    <StatusPill status={brief.status} />
                    {school === "all" ? <SchoolTag school={schoolById(brief.school_id)} /> : null}
                    <span className="text-[12px] text-faint">{timeAgo(brief.updated_at)}</span>
                  </span>
                  <span className="mt-2 line-clamp-2 block text-[12.5px] leading-snug text-muted">{briefExcerpt(brief.content)}</span>
                </span>
              </Link>
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
}

export default function HistoryPage() {
  const [view, setView] = React.useState<"activity" | "library">("activity");
  return (
    <>
      <PageHeader
        title="History"
        subtitle="A record of everything made and changed in the workspace: who did what, when, and a way back to each item."
        actions={
          <Segmented
            value={view}
            onChange={setView}
            options={[
              { value: "activity", label: "Activity", icon: <HistoryIcon /> },
              { value: "library", label: "Generated work", icon: <Images /> },
            ]}
          />
        }
      />
      <PageBody>{view === "activity" ? <Timeline /> : <Library />}</PageBody>
    </>
  );
}
