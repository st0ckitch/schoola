"use client";

import { ArrowRight, ArrowUpRight, CalendarDays, Check, Clapperboard, Images, Sparkles, Star, Video } from "lucide-react";
import Link from "next/link";
import useSWR from "swr";
import { ActivityRow } from "@/components/activity";
import { FormatPill, PlatformRow, SchoolTag, StatusPill } from "@/components/brand";
import { FormatMix, RhythmChart, type RhythmDay } from "@/components/charts";
import { useApp } from "@/components/providers";
import { PageBody, PageHeader } from "@/components/shell";
import { Button, Card, EmptyState, Pill, SectionTitle, Skeleton } from "@/components/ui";
import type { ActivityItem, EventItem, Idea, MediaType } from "@/lib/types";
import { cn } from "@/lib/cn";
import { dateRange, longDate, relativeDay, shortDate } from "@/lib/format";

interface Overview {
  today: string;
  stats: { events: number; highlighted: number; scheduled: number; toGenerate: number; drafts: number; approved: number; briefs: number; media: number };
  days: RhythmDay[];
  mix: { format: MediaType; n: number }[];
  upcoming: EventItem[];
  next: Idea[];
  attention: { kind: string; title: string; detail: string; href: string }[];
  recent: ActivityItem[];
}

function StatTile({ label, value, note, href }: { label: string; value: number | undefined; note?: React.ReactNode; href: string }) {
  return (
    <Link href={href} className="group rounded-[24px] border border-line bg-surface px-5 py-4 transition-colors hover:border-line-strong">
      <div className="flex items-center justify-between text-[13px] text-muted">
        {label}
        <ArrowUpRight className="size-4 text-faint opacity-0 transition-opacity group-hover:opacity-100" />
      </div>
      <div className="mt-2 flex items-end gap-2.5">
        {value === undefined ? <Skeleton className="h-9 w-14" /> : <span className="text-[34px] font-[450] leading-none tracking-[-0.03em]">{value}</span>}
        {note ? <span className="pb-0.5">{note}</span> : null}
      </div>
    </Link>
  );
}

function GettingStarted({ data }: { data: Overview }) {
  const { boot } = useApp();
  const steps = [
    { done: boot.providers.claude.set && boot.providers.gemini.set, title: "Connect Claude and Gemini", detail: "Paste your API keys so the brain can think and write.", href: "/settings?tab=models" },
    { done: data.stats.events > 0 || data.stats.media > 0, title: "Bring in your events", detail: "Link the Google Drive folders, or add an event by hand.", href: boot.providers.drive.set ? "/knowledge" : "/settings?tab=sources" },
    { done: Object.values(boot.logos).some(Boolean), title: "Add the brand kit", detail: "Upload logos and the brandbook for each school.", href: "/settings?tab=brand" },
    { done: data.stats.highlighted > 0, title: "Choose what to highlight", detail: "Mark the events that deserve a campaign.", href: "/knowledge" },
    { done: data.stats.scheduled + data.stats.toGenerate + data.stats.drafts > 0, title: "Plan your first posts", detail: "Let the brain schedule ideas around your events.", href: "/planner" },
  ];
  const remaining = steps.filter((step) => !step.done).length;
  if (!remaining) return null;
  return (
    <Card className="aurora mb-5 overflow-hidden p-[1px]">
      <div className="rounded-[23px] bg-surface/85 p-6 backdrop-blur">
        <SectionTitle title="Finish setting up" hint={`${steps.length - remaining} of ${steps.length} done. Each step makes the brain's output noticeably better.`} />
        <div className="mt-5 grid gap-2.5 md:grid-cols-2 xl:grid-cols-5">
          {steps.map((step, index) => (
            <Link key={step.title} href={step.href} className={cn("group flex flex-col rounded-[18px] border p-4 transition-colors", step.done ? "border-line bg-wash/60" : "border-line bg-surface hover:border-ink/25")}>
              <span className={cn("mb-3 flex size-6 items-center justify-center rounded-full text-[11px] font-semibold", step.done ? "bg-lime text-ink" : "border border-line-strong text-muted")}>
                {step.done ? <Check className="size-3.5" /> : index + 1}
              </span>
              <span className={cn("text-[13.5px] font-medium", step.done ? "text-muted line-through decoration-line-strong" : "text-ink")}>{step.title}</span>
              <span className="mt-1 text-[12.5px] leading-snug text-muted">{step.detail}</span>
            </Link>
          ))}
        </div>
      </div>
    </Card>
  );
}

const ATTENTION_ICON: Record<string, React.ComponentType<{ className?: string }>> = { plan: CalendarDays, generate: Sparkles, brief: Clapperboard, review: Star };

export default function OverviewPage() {
  const { boot, current, school, schoolById, schoolQuery } = useApp();
  const { data } = useSWR<Overview>(`overview${schoolQuery ? `?${schoolQuery}` : ""}`);
  const hour = new Date().getHours();
  const greeting = hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
  const firstName = boot.user.name.split(" ")[0];
  const planned = data ? data.mix.reduce((sum, part) => sum + part.n, 0) : 0;
  const videoShare = data && planned ? Math.round(((data.mix.find((part) => part.format === "video")?.n ?? 0) / planned) * 100) : 0;

  return (
    <>
      <PageHeader
        title={`${greeting}, ${firstName}`}
        subtitle={data ? `${longDate(data.today)} · ${current ? current.name : boot.schools.map((item) => item.short_name).join(" and ")}` : " "}
        actions={
          <>
            <Link href="/studio?new=1">
              <Button variant="outline" icon={<Sparkles />}>
                New post
              </Button>
            </Link>
            <Link href="/planner?plan=1">
              <Button variant="accent" icon={<CalendarDays />}>
                Plan posts
              </Button>
            </Link>
          </>
        }
      />
      <PageBody>
        {data ? <GettingStarted data={data} /> : null}

        <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
          <StatTile label="Upcoming events" value={data?.stats.events} href="/knowledge" note={data?.stats.highlighted ? <Pill tone="lime" icon={<Star />}>{data.stats.highlighted} highlighted</Pill> : null} />
          <StatTile label="Scheduled this week" value={data?.stats.scheduled} href="/planner" note={<span className="text-[12.5px] text-faint">next 7 days</span>} />
          <StatTile label="Waiting to be generated" value={data?.stats.toGenerate} href="/studio" />
          <StatTile label="Drafts to review" value={data?.stats.drafts} href="/studio" note={data?.stats.approved ? <Pill tone="green">{data.stats.approved} approved</Pill> : null} />
        </div>

        <div className="mt-4 grid gap-4 xl:grid-cols-3">
          <Card className="p-6 xl:col-span-2">
            <SectionTitle title="Posting rhythm" hint="Posts scheduled per day over the next two weeks" />
            <div className="mt-5">{data ? <RhythmChart days={data.days} today={data.today} /> : <Skeleton className="h-[236px]" />}</div>
          </Card>
          <Card className="flex flex-col p-6">
            <SectionTitle title="Format mix" hint="Everything planned, 30 days either side of today" />
            <div className="mt-4 flex items-end gap-2">
              <span className="text-[44px] font-[450] leading-none tracking-[-0.03em]">{data ? `${videoShare}%` : "–"}</span>
              <span className="flex items-center gap-1.5 pb-1.5 text-[13px] text-muted">
                <Video className="size-4" />
                of posts are video
              </span>
            </div>
            <div className="mt-4 flex-1">{data ? <FormatMix mix={data.mix} /> : <Skeleton className="h-16" />}</div>
          </Card>
        </div>

        <div className="mt-4 grid gap-4 xl:grid-cols-3">
          <Card className="p-6 xl:col-span-2">
            <SectionTitle
              title="Up next"
              hint="The next posts on the schedule"
              action={
                <Link href="/planner" className="flex items-center gap-1 text-[13px] font-medium text-ink-soft hover:text-ink">
                  Open the plan <ArrowRight className="size-3.5" />
                </Link>
              }
            />
            <div className="mt-3">
              {!data ? (
                <Skeleton className="h-40" />
              ) : data.next.length ? (
                <div className="divide-y divide-line">
                  {data.next.map((idea) => (
                    <Link key={idea.id} href={idea.post_id ? `/studio?post=${idea.post_id}` : `/studio?idea=${idea.id}`} className="group flex items-center gap-4 py-3">
                      <div className="w-[92px] shrink-0">
                        <div className="text-[13px] font-medium">{idea.scheduled_on ? shortDate(idea.scheduled_on) : "Unscheduled"}</div>
                        <div className="text-[12px] tabular-nums text-faint">{idea.scheduled_time ?? ""}</div>
                      </div>
                      <FormatPill format={idea.format} className="w-[84px] shrink-0 justify-center" />
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-[13.5px] font-medium">{idea.title}</div>
                        <div className="truncate text-[12.5px] text-muted">{idea.event_title ?? "Not tied to an event"}</div>
                      </div>
                      {school === "all" ? <SchoolTag school={schoolById(idea.school_id)} /> : null}
                      <PlatformRow platforms={idea.platforms} className="hidden md:inline-flex" />
                      <span className="w-[84px] shrink-0 text-right">
                        <StatusPill status={idea.status} />
                      </span>
                    </Link>
                  ))}
                </div>
              ) : (
                <EmptyState icon={<CalendarDays />} title="Nothing scheduled yet" action={<Link href="/planner?plan=1"><Button variant="accent">Plan posts</Button></Link>}>
                  Ask the brain to plan posts around your events and they will line up here.
                </EmptyState>
              )}
            </div>
          </Card>

          <Card className="p-6">
            <SectionTitle title="Needs attention" />
            <div className="mt-3 space-y-1">
              {!data ? (
                <Skeleton className="h-32" />
              ) : data.attention.length ? (
                data.attention.map((item, index) => {
                  const Icon = ATTENTION_ICON[item.kind] ?? Star;
                  return (
                    <Link key={index} href={item.href} className="group flex items-start gap-3 rounded-2xl p-2.5 transition-colors hover:bg-ink/[0.03]">
                      <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-full bg-amber-wash text-amber-ink">
                        <Icon className="size-4" />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[13.5px] font-medium">{item.title}</span>
                        <span className="block text-[12.5px] leading-snug text-muted">{item.detail}</span>
                      </span>
                      <ArrowRight className="mt-2 size-4 shrink-0 text-faint transition-transform group-hover:translate-x-0.5" />
                    </Link>
                  );
                })
              ) : (
                <p className="py-6 text-[13.5px] leading-relaxed text-muted">All clear. Highlighted events are planned and nothing is overdue.</p>
              )}
            </div>
          </Card>
        </div>

        <div className="mt-4 grid gap-4 xl:grid-cols-3">
          <Card className="p-6 xl:col-span-2">
            <SectionTitle
              title="Upcoming events"
              action={
                <Link href="/knowledge" className="flex items-center gap-1 text-[13px] font-medium text-ink-soft hover:text-ink">
                  Knowledge Base <ArrowRight className="size-3.5" />
                </Link>
              }
            />
            <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {!data
                ? [0, 1, 2].map((i) => <Skeleton key={i} className="h-40" />)
                : data.upcoming.length
                  ? data.upcoming.slice(0, 6).map((event) => (
                      <Link key={event.id} href={`/knowledge?event=${event.id}`} className="group overflow-hidden rounded-[18px] border border-line transition-colors hover:border-line-strong">
                        <div className="relative h-24 bg-wash">
                          {event.cover_id ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img src={`/api/media/${event.cover_id}/thumb`} alt="" className="size-full object-cover" loading="lazy" />
                          ) : (
                            <div className="flex size-full items-center justify-center text-faint">
                              <Images className="size-5" />
                            </div>
                          )}
                          {event.highlight ? (
                            <span className="absolute left-2.5 top-2.5">
                              <Pill tone="lime" icon={<Star />} className="bg-lime text-ink">
                                Highlight
                              </Pill>
                            </span>
                          ) : null}
                        </div>
                        <div className="p-3.5">
                          <div className="flex items-center gap-2 text-[12px] text-muted">
                            {dateRange(event.starts_on, event.ends_on)}
                            <span className="text-faint">·</span>
                            {relativeDay(event.starts_on, data.today)}
                          </div>
                          <div className="mt-1 truncate text-[14px] font-medium">{event.title}</div>
                          <div className="mt-2 flex items-center gap-3 text-[12px] text-muted">
                            {school === "all" ? <SchoolTag school={schoolById(event.school_id)} /> : null}
                            <span>{event.images ?? 0} photos</span>
                            <span>{event.videos ?? 0} videos</span>
                          </div>
                        </div>
                      </Link>
                    ))
                  : (
                      <div className="col-span-full">
                        <EmptyState icon={<Star />} title="No upcoming events" action={<Link href="/knowledge"><Button>Open Knowledge Base</Button></Link>}>
                          Events arrive from the Google Drive folders, or you can add them by hand.
                        </EmptyState>
                      </div>
                    )}
            </div>
          </Card>

          <Card className="p-6">
            <SectionTitle
              title="Recent activity"
              action={
                <Link href="/history" className="flex items-center gap-1 text-[13px] font-medium text-ink-soft hover:text-ink">
                  History <ArrowRight className="size-3.5" />
                </Link>
              }
            />
            <div className="-mx-2.5 mt-3">
              {!data ? <Skeleton className="mx-2.5 h-48" /> : data.recent.length ? data.recent.map((item) => <ActivityRow key={item.id} item={item} dense />) : <p className="px-2.5 py-6 text-[13.5px] text-muted">Everything the team does will be listed here.</p>}
            </div>
          </Card>
        </div>
      </PageBody>
    </>
  );
}
