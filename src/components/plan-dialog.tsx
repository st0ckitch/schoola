"use client";

import { Sparkles, Star } from "lucide-react";
import * as React from "react";
import useSWR from "swr";
import type { EventItem, Job } from "@/lib/types";
import { api, attempt, followJob } from "@/lib/client";
import { cn } from "@/lib/cn";
import { addDays, dateRange, plural, todayISO } from "@/lib/format";
import { LanguageChoice, defaultLanguage } from "./idea-sheet";
import { useApp } from "./providers";
import { Button, Field, Input, Modal, Notice, Segmented, Textarea } from "./ui";

interface Props {
  open: boolean;
  onClose: () => void;
  onPlanned: () => void;
  /** Plan around one event only. */
  eventId?: string | null;
}

export function PlanDialog({ open, onClose, onPlanned, eventId }: Props) {
  const { boot, current } = useApp();
  const today = todayISO();
  const [schoolId, setSchoolId] = React.useState("");
  const [weeks, setWeeks] = React.useState<"2" | "4" | "8" | "custom">("4");
  const [from, setFrom] = React.useState(today);
  const [to, setTo] = React.useState(addDays(today, 27));
  const [scope, setScope] = React.useState<"all" | "pick">("all");
  const [picked, setPicked] = React.useState<string[]>([]);
  const [perWeek, setPerWeek] = React.useState(boot.settings.planner.postsPerWeek);
  const [note, setNote] = React.useState("");
  const [language, setLanguage] = React.useState("");
  // The marketer decides the format; nothing is chosen for them.
  const [format, setFormat] = React.useState<"" | "video" | "static" | "carousel">("");
  const [busy, setBusy] = React.useState(false);
  const { data: target } = useSWR<{ event: EventItem }>(open && eventId ? `events/${eventId}` : null);

  React.useEffect(() => {
    if (!open) return;
    setSchoolId(current?.id ?? boot.schools[0]?.id ?? "");
    setWeeks("4");
    setFrom(today);
    setTo(addDays(today, 27));
    setScope("all");
    setPicked([]);
    setNote("");
    setLanguage("");
    setFormat("");
    setPerWeek(boot.settings.planner.postsPerWeek);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Opened from an event: plan around that event, with room for a teaser before and a recap after.
  React.useEffect(() => {
    const event = target?.event;
    if (!open || !event) return;
    setSchoolId(event.school_id);
    setScope("pick");
    setPicked([event.id]);
    if (event.starts_on) {
      const start = addDays(event.starts_on, -7);
      setWeeks("custom");
      setFrom(start < today ? today : start);
      setTo(addDays(event.ends_on ?? event.starts_on, 5) < today ? addDays(today, 7) : addDays(event.ends_on ?? event.starts_on, 5));
    }
  }, [open, target, today]);

  const { data: events } = useSWR<EventItem[]>(open && schoolId ? `events?school=${schoolId}&when=all&from=${addDays(from, -3)}&to=${addDays(to, 10)}` : null);
  const school = boot.schools.find((item) => item.id === schoolId);
  const highlighted = events?.filter((event) => event.highlight).length ?? 0;

  const submit = async () => {
    setBusy(true);
    const job = await attempt(() => api<Job>("ideas/plan", { body: { school_id: schoolId, from, to, event_ids: scope === "pick" ? picked : [], note, per_week: perWeek, language: language || defaultLanguage(school), format } }));
    setBusy(false);
    if (!job) return;
    onClose();
    const finished = await followJob(job, {
      title: `The brain is planning posts for ${school?.short_name ?? "the school"}`,
      done: (result) => {
        const outcome = result.result as { count: number };
        return outcome.count ? `${plural(outcome.count, "post")} scheduled` : "Nothing new to schedule in this window";
      },
    });
    if (finished) onPlanned();
  };

  return (
    <Modal
      open={open}
      onOpenChange={(value) => !value && onClose()}
      title="Plan posts with the brain"
      description="Choose the format, and Claude plans one post per event in it: the angle, the day and the photos to use. Each visual comes in every size the networks need."
      size="lg"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="accent" icon={<Sparkles />} loading={busy} disabled={!schoolId || !format || !boot.providers.claude.set || (scope === "pick" && !picked.length) || to < from} onClick={submit}>
            Plan posts
          </Button>
        </>
      }
    >
      <div className="space-y-5">
        {!boot.providers.claude.set ? <Notice tone="amber">Claude is not connected yet. Add your Anthropic API key in Settings → AI models to plan posts.</Notice> : null}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="School">
            <Segmented className="w-full" value={schoolId} onChange={(value) => { setSchoolId(value); setPicked([]); }} options={boot.schools.map((item) => ({ value: item.id, label: item.short_name }))} />
          </Field>
          <Field label="Posts per week">
            <div className="flex h-10 items-center gap-2">
              {[3, 4, 5, 6, 7].map((count) => (
                <button key={count} type="button" onClick={() => setPerWeek(count)} className={cn("size-10 rounded-full border text-[13.5px] font-medium tabular-nums transition-colors", perWeek === count ? "border-ink bg-ink text-white" : "border-line text-muted hover:border-line-strong hover:text-ink")}>
                  {count}
                </button>
              ))}
            </div>
          </Field>
        </div>
        <Field label="Format" hint={format ? "every idea in this plan is made in this format" : "choose one: the brain does not pick it for you"}>
          <Segmented
            className="w-full"
            value={format}
            onChange={setFormat}
            options={[
              { value: "video", label: "Reel" },
              { value: "static", label: "Static post" },
              { value: "carousel", label: "Carousel" },
            ]}
          />
        </Field>
        <Field label="Period">
          <div className="flex flex-wrap items-center gap-3">
            <Segmented
              value={weeks}
              onChange={(value) => {
                setWeeks(value);
                if (value !== "custom") {
                  setFrom(today);
                  setTo(addDays(today, Number(value) * 7 - 1));
                }
              }}
              options={[
                { value: "2", label: "2 weeks" },
                { value: "4", label: "4 weeks" },
                { value: "8", label: "8 weeks" },
                { value: "custom", label: "Custom" },
              ]}
            />
            <div className="flex items-center gap-2">
              <Input type="date" value={from} min={today} onChange={(event) => { setFrom(event.target.value); setWeeks("custom"); }} className="w-[150px]" />
              <span className="text-faint">to</span>
              <Input type="date" value={to} min={from} onChange={(event) => { setTo(event.target.value); setWeeks("custom"); }} className="w-[150px]" />
            </div>
          </div>
        </Field>
        <Field label="Events to plan around" hint={events ? `${plural(events.length, "event")} in range, ${highlighted} highlighted` : undefined}>
          <Segmented
            value={scope}
            onChange={setScope}
            options={[
              { value: "all", label: "Everything in range" },
              { value: "pick", label: "Choose events" },
            ]}
          />
          {scope === "pick" ? (
            <div className="mt-3 max-h-[188px] space-y-1 overflow-y-auto rounded-2xl border border-line p-1.5">
              {events?.length ? (
                events.map((event) => {
                  const on = picked.includes(event.id);
                  return (
                    <label key={event.id} className={cn("flex cursor-pointer items-center gap-3 rounded-xl px-3 py-2 transition-colors", on ? "bg-ink/[0.05]" : "hover:bg-ink/[0.03]")}>
                      <input type="checkbox" className="size-4 accent-[#0d0d0f]" checked={on} onChange={() => setPicked(on ? picked.filter((id) => id !== event.id) : [...picked, event.id])} />
                      <span className="min-w-0 flex-1 truncate text-[13.5px]">{event.title}</span>
                      {event.highlight ? <Star className="size-3.5 fill-lime-deep text-lime-deep" /> : null}
                      <span className="shrink-0 text-[12px] text-muted">{dateRange(event.starts_on, event.ends_on)}</span>
                    </label>
                  );
                })
              ) : (
                <p className="px-3 py-4 text-center text-[13px] text-muted">No events fall in this period.</p>
              )}
            </div>
          ) : events && !events.length ? (
            <p className="mt-2 text-[12.5px] text-amber-ink">No events fall in this period, so there is little to plan around. Widen the period or add events first.</p>
          ) : null}
        </Field>
        <Field label="Language" hint="The ideas, and the posts made from them, are written in this language">
          <LanguageChoice value={language} school={school} onChange={setLanguage} />
        </Field>
        <Field label="Note for the brain" hint="optional">
          <Textarea rows={3} value={note} onChange={(event) => setNote(event.target.value)} placeholder="Anything specific for this plan? For example: push admissions around the Open Day, and keep the last week of term light." />
        </Field>
      </div>
    </Modal>
  );
}
