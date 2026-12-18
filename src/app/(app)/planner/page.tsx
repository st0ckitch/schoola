"use client";

import { CalendarDays, Check, ChevronLeft, ChevronRight, Clapperboard, LayoutList, Plus, Sparkles, Star } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import * as React from "react";
import { toast } from "sonner";
import useSWR from "swr";
import { FORMAT_COLOR, FORMAT_ORDER, FormatPill, PlatformRow, SchoolDot, SchoolTag, StatusPill } from "@/components/brand";
import { FormatChoice, IdeaSheet, PlatformToggles } from "@/components/idea-sheet";
import { PlanDialog } from "@/components/plan-dialog";
import { useApp, useRefresh } from "@/components/providers";
import { PageBody, PageHeader } from "@/components/shell";
import { Button, Card, EmptyState, Field, Input, Modal, Pill, Segmented, Select, Skeleton, Tooltip } from "@/components/ui";
import type { EventItem, Idea, MediaType, Platform, Post } from "@/lib/types";
import { MEDIA_TYPE_LABEL } from "@/lib/constants";
import { api, attempt } from "@/lib/client";
import { cn } from "@/lib/cn";
import { addDays, addMonths, dayMonth, monthGrid, monthYear, shortDate, todayISO } from "@/lib/format";

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

function IdeaChip({ idea, onOpen, showSchool }: { idea: Idea; onOpen: () => void; showSchool: boolean }) {
  const { schoolById } = useApp();
  return (
    <button
      draggable
      onDragStart={(event) => {
        event.dataTransfer.setData("text/idea", idea.id);
        event.dataTransfer.effectAllowed = "move";
      }}
      onClick={onOpen}
      title={`${MEDIA_TYPE_LABEL[idea.format]} · ${idea.title}`}
      className={cn(
        "group flex h-[26px] w-full cursor-grab items-center gap-1.5 rounded-[9px] border border-line bg-surface pl-1.5 pr-2 text-left text-[12px] leading-none transition-colors hover:border-ink/30 active:cursor-grabbing",
        idea.status === "published" && "opacity-60",
      )}
    >
      <span className="h-3.5 w-[3px] shrink-0 rounded-full" style={{ background: FORMAT_COLOR[idea.format] }} />
      {showSchool ? <SchoolDot school={schoolById(idea.school_id)} size={6} /> : null}
      <span className="shrink-0 tabular-nums text-faint">{idea.scheduled_time ?? ""}</span>
      <span className="min-w-0 flex-1 truncate font-medium text-ink-soft group-hover:text-ink">{idea.title}</span>
      {idea.status === "generated" || idea.status === "published" ? <Check className="size-3 shrink-0 text-green-ink" /> : null}
      {idea.needs_production && idea.status === "scheduled" && !idea.brief_id ? <Clapperboard className="size-3 shrink-0 text-amber-ink" /> : null}
    </button>
  );
}

function AddIdeaModal({ date, onClose, onCreated }: { date: string | null; onClose: () => void; onCreated: () => void }) {
  const { boot, current } = useApp();
  const [form, setForm] = React.useState({ school_id: "", title: "", format: "video" as MediaType, scheduled_on: "", scheduled_time: "12:30", event_id: "", platforms: boot.settings.planner.defaultPlatforms as Platform[] });
  const [busy, setBusy] = React.useState(false);
  React.useEffect(() => {
    if (date !== null) setForm((value) => ({ ...value, school_id: current?.id ?? boot.schools[0]?.id ?? "", title: "", scheduled_on: date, event_id: "" }));
  }, [date, current, boot.schools]);
  const { data: events } = useSWR<EventItem[]>(date !== null && form.school_id ? `events?school=${form.school_id}&when=all` : null);
  const submit = async () => {
    setBusy(true);
    const created = await attempt(() => api("ideas", { body: { ...form, event_id: form.event_id || null, scheduled_on: form.scheduled_on || null } }));
    setBusy(false);
    if (created) {
      toast.success("Idea added to the plan");
      onCreated();
    }
  };
  return (
    <Modal
      open={date !== null}
      onOpenChange={(open) => !open && onClose()}
      title="Add a post idea"
      size="lg"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" loading={busy} disabled={!form.title.trim()} onClick={submit}>
            Add to plan
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-[160px_minmax(0,1fr)]">
          <Field label="School">
            <Segmented className="w-full" value={form.school_id} onChange={(school_id) => setForm({ ...form, school_id, event_id: "" })} options={boot.schools.map((school) => ({ value: school.id, label: school.short_name }))} />
          </Field>
          <Field label="Working title">
            <Input value={form.title} onChange={(event) => setForm({ ...form, title: event.target.value })} placeholder="Meet our new Head of Music" />
          </Field>
        </div>
        <Field label="Format">
          <FormatChoice value={form.format} onChange={(format) => setForm({ ...form, format })} />
        </Field>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Date">
            <Input type="date" value={form.scheduled_on} onChange={(event) => setForm({ ...form, scheduled_on: event.target.value })} />
          </Field>
          <Field label="Time">
            <Input type="time" value={form.scheduled_time} onChange={(event) => setForm({ ...form, scheduled_time: event.target.value })} />
          </Field>
          <Field label="Event" hint="optional">
            <Select value={form.event_id} onChange={(event) => setForm({ ...form, event_id: event.target.value })}>
              <option value="">None</option>
              {events?.map((event) => (
                <option key={event.id} value={event.id}>
                  {event.title}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <Field label="Platforms">
          <PlatformToggles value={form.platforms} onChange={(platforms) => setForm({ ...form, platforms })} />
        </Field>
      </div>
    </Modal>
  );
}

function PlannerPage() {
  const router = useRouter();
  const search = useSearchParams();
  const { school, schoolQuery, schoolById, boot } = useApp();
  const refresh = useRefresh();
  const today = todayISO();
  const [anchor, setAnchor] = React.useState(`${today.slice(0, 7)}-01`);
  const [view, setView] = React.useState<"calendar" | "list">("calendar");
  const [adding, setAdding] = React.useState<string | null>(null);
  const [dropTarget, setDropTarget] = React.useState<string | null>(null);
  const [moreDay, setMoreDay] = React.useState<string | null>(null);

  const weeks = React.useMemo(() => monthGrid(anchor), [anchor]);
  const from = weeks[0][0];
  const to = weeks.at(-1)![6];
  const prefix = schoolQuery ? `${schoolQuery}&` : "";
  const ideasKey = view === "calendar" ? `ideas?${prefix}from=${from}&to=${to}` : `ideas?${prefix}from=${addDays(today, -7)}`;
  const { data: ideas, mutate } = useSWR<Idea[]>(ideasKey);
  const { data: events } = useSWR<EventItem[]>(`events?${prefix}when=all&from=${from}&to=${to}`);

  const openId = search.get("idea");
  const planOpen = search.get("plan") === "1";
  const planEvent = search.get("event");
  const { data: openFallback } = useSWR<Idea[]>(openId && !ideas?.some((idea) => idea.id === openId) ? `ideas?status=scheduled,generated,published` : null);
  const openIdea = ideas?.find((idea) => idea.id === openId) ?? openFallback?.find((idea) => idea.id === openId) ?? null;

  const go = (params: Record<string, string | null>) => {
    const next = new URLSearchParams(window.location.search);
    for (const [key, value] of Object.entries(params)) {
      if (value === null) next.delete(key);
      else next.set(key, value);
    }
    router.replace(`/planner${next.size ? `?${next}` : ""}`, { scroll: false });
  };
  const changed = () => {
    void mutate();
    void refresh("ideas", "overview", "events");
  };

  const move = async (id: string, date: string) => {
    const idea = ideas?.find((item) => item.id === id);
    if (!idea || idea.scheduled_on === date) return;
    void mutate(ideas?.map((item) => (item.id === id ? { ...item, scheduled_on: date } : item)), { revalidate: false });
    const saved = await attempt(() => api(`ideas/${id}`, { method: "PATCH", body: { scheduled_on: date } }));
    if (saved) toast.success(`Moved to ${shortDate(date)}`);
    changed();
  };

  const quickGenerate = async (idea: Idea) => {
    const post = await attempt(() => api<Post>(`ideas/${idea.id}/post`, { body: { mode: "full" } }));
    if (post) router.push(`/studio?post=${post.id}`);
  };

  const byDay = React.useMemo(() => {
    const map = new Map<string, Idea[]>();
    for (const idea of ideas ?? []) {
      if (!idea.scheduled_on) continue;
      map.set(idea.scheduled_on, [...(map.get(idea.scheduled_on) ?? []), idea]);
    }
    return map;
  }, [ideas]);
  const eventsOn = (date: string) => (events ?? []).filter((event) => event.starts_on && event.starts_on <= date && (event.ends_on ?? event.starts_on) >= date);
  const showSchool = school === "all";
  const month = anchor.slice(0, 7);

  const listGroups = React.useMemo(() => {
    const groups: { label: string; ideas: Idea[] }[] = [];
    for (const idea of (ideas ?? []).filter((item) => item.scheduled_on)) {
      const date = idea.scheduled_on!;
      const weekday = (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7;
      const monday = addDays(date, -weekday);
      const label = monday <= today && today <= addDays(monday, 6) ? "This week" : `Week of ${dayMonth(monday)}`;
      const last = groups.at(-1);
      if (last?.label === label) last.ideas.push(idea);
      else groups.push({ label, ideas: [idea] });
    }
    return groups;
  }, [ideas, today]);

  return (
    <>
      <PageHeader
        title="Post Ideas"
        subtitle="The posting plan. The brain schedules ideas around your events and chooses the format, with video first. Drag an idea to another day to move it."
        actions={
          <>
            <Button icon={<Plus />} onClick={() => setAdding(today)}>
              Add idea
            </Button>
            <Button variant="accent" icon={<Sparkles />} onClick={() => go({ plan: "1" })}>
              Plan with the brain
            </Button>
          </>
        }
      >
        <div className="mt-5 flex flex-wrap items-center gap-3">
          {view === "calendar" ? (
            <div className="flex items-center gap-1">
              <Button variant="ghost" size="icon-sm" aria-label="Previous month" onClick={() => setAnchor(addMonths(anchor, -1))}>
                <ChevronLeft />
              </Button>
              <span className="w-[150px] text-center text-[15px] font-medium">{monthYear(anchor)}</span>
              <Button variant="ghost" size="icon-sm" aria-label="Next month" onClick={() => setAnchor(addMonths(anchor, 1))}>
                <ChevronRight />
              </Button>
              <Button size="sm" variant="soft" className="ml-1" onClick={() => setAnchor(`${today.slice(0, 7)}-01`)}>
                Today
              </Button>
            </div>
          ) : (
            <span className="text-[15px] font-medium">Everything from last week onwards</span>
          )}
          <div className="ml-auto flex items-center gap-4">
            <div className="hidden items-center gap-3.5 xl:flex">
              {FORMAT_ORDER.map((format) => (
                <span key={format} className="flex items-center gap-1.5 text-[12px] text-muted">
                  <span className="h-3 w-[3px] rounded-full" style={{ background: FORMAT_COLOR[format] }} />
                  {MEDIA_TYPE_LABEL[format]}
                </span>
              ))}
            </div>
            <Segmented
              size="sm"
              value={view}
              onChange={setView}
              options={[
                { value: "calendar", label: "Calendar", icon: <CalendarDays /> },
                { value: "list", label: "List", icon: <LayoutList /> },
              ]}
            />
          </div>
        </div>
      </PageHeader>

      <PageBody className="pt-5">
        {view === "calendar" ? (
          <Card className="overflow-hidden">
            <div className="grid grid-cols-7 border-b border-line bg-wash/60">
              {WEEKDAYS.map((day) => (
                <div key={day} className="px-3 py-2.5 text-[12px] font-medium text-muted">
                  {day}
                </div>
              ))}
            </div>
            {weeks.map((week, index) => (
              <div key={index} className={cn("grid grid-cols-7", index > 0 && "border-t border-line")}>
                {week.map((date, column) => {
                  const dayIdeas = byDay.get(date) ?? [];
                  const dayEvents = eventsOn(date);
                  const outside = date.slice(0, 7) !== month;
                  const past = date < today;
                  return (
                    <div
                      key={date}
                      onDragOver={(event) => {
                        if (event.dataTransfer.types.includes("text/idea")) {
                          event.preventDefault();
                          setDropTarget(date);
                        }
                      }}
                      onDragLeave={() => setDropTarget((current) => (current === date ? null : current))}
                      onDrop={(event) => {
                        event.preventDefault();
                        setDropTarget(null);
                        void move(event.dataTransfer.getData("text/idea"), date);
                      }}
                      className={cn("group/day relative min-h-[128px] p-1.5 transition-colors", column > 0 && "border-l border-line", outside && "bg-wash/50", dropTarget === date && "bg-lime-wash/70")}
                    >
                      <div className="mb-1 flex h-6 items-center justify-between px-1">
                        <span className={cn("flex h-6 min-w-6 items-center justify-center rounded-full px-1.5 text-[12px] tabular-nums", date === today ? "bg-ink font-semibold text-white" : outside || past ? "text-faint" : "font-medium text-ink-soft")}>
                          {Number(date.slice(8)) === 1 ? dayMonth(date) : Number(date.slice(8))}
                        </span>
                        <button onClick={() => setAdding(date)} aria-label={`Add an idea on ${shortDate(date)}`} className="flex size-5 items-center justify-center rounded-full text-faint opacity-0 transition-opacity hover:bg-ink/[0.06] hover:text-ink focus:opacity-100 group-hover/day:opacity-100">
                          <Plus className="size-3.5" />
                        </button>
                      </div>
                      <div className="space-y-1">
                        {dayEvents.map((event) => (
                          <button
                            key={event.id}
                            onClick={() => router.push(`/knowledge?event=${event.id}`)}
                            title={`${event.title}${event.highlight ? " (highlighted)" : ""}`}
                            className={cn("flex h-[22px] w-full items-center gap-1 rounded-[7px] px-1.5 text-left text-[11.5px] font-medium", event.highlight ? "bg-lime text-ink" : "bg-ink/[0.05] text-muted")}
                          >
                            {event.highlight ? <Star className="size-3 shrink-0 fill-current" /> : null}
                            <span className="truncate">{event.title}</span>
                          </button>
                        ))}
                        {dayIdeas.slice(0, 3).map((idea) => (
                          <IdeaChip key={idea.id} idea={idea} showSchool={showSchool} onOpen={() => go({ idea: idea.id })} />
                        ))}
                        {dayIdeas.length > 3 ? (
                          <button onClick={() => setMoreDay(date)} className="px-1.5 text-[11.5px] font-medium text-muted hover:text-ink">
                            +{dayIdeas.length - 3} more
                          </button>
                        ) : null}
                      </div>
                    </div>
                  );
                })}
              </div>
            ))}
          </Card>
        ) : !ideas ? (
          <Skeleton className="h-72 rounded-[24px]" />
        ) : listGroups.length ? (
          <div className="space-y-6">
            {listGroups.map((group) => (
              <section key={group.label}>
                <h3 className="mb-2 px-1 text-[13px] font-medium text-muted">{group.label}</h3>
                <Card className="divide-y divide-line overflow-hidden">
                  {group.ideas.map((idea) => (
                    <div key={idea.id} className="group relative flex items-center gap-4 px-5 py-3 transition-colors hover:bg-wash/70">
                      <button onClick={() => go({ idea: idea.id })} className="flex min-w-0 flex-1 items-center gap-4 text-left before:absolute before:inset-0">
                        <span className="w-[92px] shrink-0">
                          <span className={cn("block text-[13px] font-medium", idea.scheduled_on === today && "text-violet-ink")}>{idea.scheduled_on === today ? "Today" : shortDate(idea.scheduled_on!)}</span>
                          <span className="block text-[12px] tabular-nums text-faint">{idea.scheduled_time ?? ""}</span>
                        </span>
                        <FormatPill format={idea.format} className="w-[86px] shrink-0 justify-center" />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[13.5px] font-medium">{idea.title}</span>
                          <span className="block truncate text-[12.5px] text-muted">{idea.hook || idea.event_title || "Not tied to an event"}</span>
                        </span>
                      </button>
                      {showSchool ? <SchoolTag school={schoolById(idea.school_id)} /> : null}
                      {idea.event_title ? <Pill tone={idea.event_highlight ? "lime" : "outline"} icon={idea.event_highlight ? <Star /> : undefined} className="hidden max-w-[180px] truncate xl:inline-flex">{idea.event_title}</Pill> : null}
                      {idea.needs_production && !idea.brief_id ? (
                        <Tooltip label="Video still has to be filmed or edited">
                          <span>
                            <Pill tone="amber" icon={<Clapperboard />}>
                              Needs brief
                            </Pill>
                          </span>
                        </Tooltip>
                      ) : null}
                      <PlatformRow platforms={idea.platforms} className="hidden lg:inline-flex" />
                      <span className="w-[86px] text-right">
                        <StatusPill status={idea.status} />
                      </span>
                      <span className="relative w-[104px] text-right">
                        {idea.post_id ? (
                          <Button size="sm" onClick={() => router.push(`/studio?post=${idea.post_id}`)}>
                            Open post
                          </Button>
                        ) : (
                          <Button size="sm" variant="soft" icon={<Sparkles />} onClick={() => quickGenerate(idea)} disabled={!boot.providers.claude.set && !boot.providers.gemini.set}>
                            Generate
                          </Button>
                        )}
                      </span>
                    </div>
                  ))}
                </Card>
              </section>
            ))}
          </div>
        ) : (
          <Card>
            <EmptyState icon={<CalendarDays />} title="The plan is empty" action={<Button variant="accent" icon={<Sparkles />} onClick={() => go({ plan: "1" })}>Plan with the brain</Button>}>
              Ask the brain to schedule post ideas around your upcoming events, or add ideas one at a time.
            </EmptyState>
          </Card>
        )}
        {view === "calendar" && ideas && !ideas.length && events && !events.length ? (
          <p className="mt-4 text-center text-[13.5px] text-muted">Nothing in {monthYear(anchor)} yet. Add events in Knowledge Base, then plan posts around them.</p>
        ) : null}
      </PageBody>

      <IdeaSheet idea={openIdea} onClose={() => go({ idea: null })} onChanged={changed} />
      <PlanDialog open={planOpen} eventId={planEvent} onClose={() => go({ plan: null, event: null })} onPlanned={changed} />
      <AddIdeaModal
        date={adding}
        onClose={() => setAdding(null)}
        onCreated={() => {
          setAdding(null);
          changed();
        }}
      />
      <Modal open={!!moreDay} onOpenChange={(open) => !open && setMoreDay(null)} title={moreDay ? shortDate(moreDay) : ""} size="sm">
        <div className="space-y-1.5">
          {(moreDay ? (byDay.get(moreDay) ?? []) : []).map((idea) => (
            <IdeaChip
              key={idea.id}
              idea={idea}
              showSchool={showSchool}
              onOpen={() => {
                setMoreDay(null);
                go({ idea: idea.id });
              }}
            />
          ))}
        </div>
      </Modal>
    </>
  );
}

export default function Page() {
  return (
    <React.Suspense>
      <PlannerPage />
    </React.Suspense>
  );
}
